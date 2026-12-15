// supabase/functions/send-email/index.ts
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

async function rateLimitOrReject(
  adminClient: SupabaseClient,
  userId: string,
): Promise<{ allowed: boolean; remaining: number; reset_at: string }> {
  const { data, error } = await adminClient.rpc("check_and_increment_rate_limit", {
    p_key: `user:${userId}:send-email`,
    p_limit: 30,
    p_window_seconds: 60,
  });
  if (error) throw error;

  const result = Array.isArray(data) && data.length === 1 ? data[0] : data;
  if (!result || typeof result.allowed !== "boolean" ||
      !Number.isInteger(result.remaining) || result.remaining < 0 ||
      typeof result.reset_at !== "string" || !Number.isFinite(Date.parse(result.reset_at))) {
    throw new Error("Invalid rate limit response");
  }
  return { allowed: result.allowed, remaining: result.remaining, reset_at: result.reset_at };
}

// CORS headers (keep permissive for now; tighten to your domain when ready)
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Attachment = {
  filename: string;
  content: string; // base64-encoded
  type?: string; // mime type (optional)
};

type RequestBody = {
  to: string;
  subject: string;
  html: string;
  type?: "receipt" | "pagare" | "other" | "comprobante" | "prestacion";
  related_id?: string;
  attachments?: Attachment[];
};

const EMAIL_REGEX = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10MB
const MAX_ATTACHMENTS = 5;
const BCC_EMAIL = "secretariaadministrativa@winterhillenlinea.cl";

class BodyTooLargeError extends Error {}

async function readJsonBody(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new SyntaxError("Empty body");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new BodyTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return JSON.parse(text);
}

function base64ByteLength(b64: string): number {
  // Approximate: 3/4 of length minus padding
  const len = b64.length;
  let padding = 0;
  if (b64.endsWith("==")) padding = 2;
  else if (b64.endsWith("=")) padding = 1;
  return Math.floor((len * 3) / 4) - padding;
}

async function getAuthUser(req: Request, supabaseUrl: string, anonKey: string) {
  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data, error } = await authClient.auth.getUser();
  if (error) {
    if (error.status && error.status >= 400 && error.status < 500) return null;
    throw error;
  }
  return data.user ?? null;
}

const STAFF_ROLES = new Set(["admin", "asist"]);

async function ownsEnrollmentRecord(
  adminClient: SupabaseClient,
  table: "enrollments" | "enrollment_documents",
  id: string,
  userId: string,
): Promise<boolean> {
  let enrollmentId = id;
  if (table === "enrollment_documents") {
    const { data: document, error } = await adminClient
      .from("enrollment_documents").select("enrollment_id").eq("id", id).maybeSingle();
    if (error) throw error;
    enrollmentId = document?.enrollment_id;
    if (!enrollmentId) return false;
  }

  const { data: enrollment, error: enrollmentError } = await adminClient
    .from("enrollments").select("guardian_id").eq("id", enrollmentId).maybeSingle();
  if (enrollmentError) throw enrollmentError;
  if (!enrollment?.guardian_id) return false;

  const { data: guardian, error: guardianError } = await adminClient
    .from("guardians").select("owner_id").eq("id", enrollment.guardian_id).maybeSingle();
  if (guardianError) throw guardianError;
  return guardian?.owner_id === userId;
}

async function authorizeEmail(
  adminClient: SupabaseClient,
  userId: string,
  body: RequestBody,
): Promise<{ status?: number; error?: string } | null> {
  const { data: profile, error: profileError } = await adminClient
    .from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profileError) throw profileError;
  const isStaff = STAFF_ROLES.has(String(profile?.role ?? "").trim().toLowerCase());

  const { data: recipient, error: recipientError } = await adminClient
    .from("guardians").select("id, owner_id").ilike("email", body.to).limit(1).maybeSingle();
  if (recipientError) throw recipientError;
  if (!recipient) {
    return { status: 403, error: "El correo del destinatario no está registrado como apoderado. Revise y actualice el correo en la ficha del apoderado." };
  }
  if (!isStaff && recipient.owner_id !== userId) {
    return { status: 403, error: "No tiene permisos para enviar correos a este destinatario. Verifique el correo del apoderado o contacte a la administración." };
  }

  if (!isStaff) {
    for (const attachment of body.attachments ?? []) {
      if ((attachment.type ?? "application/pdf") !== "application/pdf") {
        return { status: 403, error: "Solo se permiten archivos adjuntos en formato PDF. Intente nuevamente sin adjuntos." };
      }
    }
  }

  if (body.related_id && !isStaff) {
    const { data: fee, error: feeError } = await adminClient
      .from("fee").select("owner_id").eq("id", body.related_id).maybeSingle();
    if (feeError) throw feeError;
    const ownsFee = fee?.owner_id === userId;
    const ownsRecord = ownsFee
      || await ownsEnrollmentRecord(adminClient, "enrollments", body.related_id, userId)
      || await ownsEnrollmentRecord(adminClient, "enrollment_documents", body.related_id, userId);
    if (!ownsRecord) {
      return { status: 403, error: "No tiene permisos para enviar este correo con el registro seleccionado. Recargue la página e intente nuevamente." };
    }
  }

  return null;
}

async function sendViaResend(from: string, payload: RequestBody, apiKey: string) {
  const url = "https://api.resend.com/emails";
  const body: any = {
    from,
    to: payload.to,
    subject: payload.subject,
    html: payload.html,
  };

  // BCC for receipts and contracts
  const t = (payload.type || "").toLowerCase();
  if (["receipt", "pagare", "comprobante", "prestacion"].includes(t)) {
    body.bcc = BCC_EMAIL;
  }

  if (payload.attachments && payload.attachments.length > 0) {
    body.attachments = payload.attachments.map((a) => ({
      filename: a.filename,
      content: a.content,
      ...(a.type ? { contentType: a.type } : {}),
    }));
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.message || data?.error || `Provider error ${res.status}`;
    throw new Error(String(msg));
  }
  return { id: data?.id as string | undefined };
}

async function sendViaMailtrap(from: string, payload: RequestBody, apiKey: string) {
  // Mailtrap Email Sending API
  // Docs: https://api-docs.mailtrap.io/
  const url = "https://send.api.mailtrap.io/api/send";
  
  // Extract email and name from "Name <email@domain.com>" format
  const emailMatch = from.match(/<(.+?)>/);
  const email = emailMatch ? emailMatch[1] : from;
  const namePart = emailMatch ? from.replace(/<.+?>/, '').trim() : '';
  
  const body: any = {
    from: { 
      email,
      ...(namePart ? { name: namePart } : {})
    },
    to: [{ email: payload.to }],
    subject: payload.subject,
    html: payload.html,
  };

  // BCC for receipts and contracts
  const t = (payload.type || "").toLowerCase();
  if (["receipt", "pagare", "comprobante", "prestacion"].includes(t)) {
    body.bcc = [{ email: BCC_EMAIL }];
  }

  if (payload.attachments && payload.attachments.length > 0) {
    body.attachments = payload.attachments.map((a) => ({
      filename: a.filename,
      content: a.content, // base64
      type: a.type || undefined,
      disposition: "attachment",
    }));
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.message || data?.error || `Provider error ${res.status}`;
    throw new Error(String(msg));
  }
  // Mailtrap typically returns message_ids array
  const id = (data?.message_ids && Array.isArray(data.message_ids) && data.message_ids[0]) || data?.id;
  return { id: id as string | undefined };
}

Deno.serve(async (req: Request) => {
  // CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Método no permitido." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 405,
    });
  }

  let body: RequestBody;
  try {
    body = await readJsonBody(req) as RequestBody;
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return new Response(JSON.stringify({ error: tooLarge ? "El correo es demasiado grande (máximo 16 MB). Reduzca el tamaño del archivo adjunto e intente nuevamente." : "Los datos del correo no son válidos. Recargue la página e intente nuevamente." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: tooLarge ? 413 : 400,
    });
  }

  if (!body?.to || typeof body.to !== "string" || !EMAIL_REGEX.test(body.to)) {
    return new Response(JSON.stringify({ error: "El correo del destinatario no es válido. Revise y actualice el correo del apoderado." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
  if (!body?.subject || typeof body.subject !== "string") {
    return new Response(JSON.stringify({ error: "No se pudo preparar el correo: falta el asunto. Recargue la página e intente nuevamente." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
  if (!body?.html || typeof body.html !== "string") {
    return new Response(JSON.stringify({ error: "No se pudo preparar el correo: falta el contenido. Recargue la página e intente nuevamente." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
  if (body.type !== undefined &&
      !["receipt", "pagare", "other", "comprobante", "prestacion"].includes(body.type)) {
    return new Response(JSON.stringify({ error: "El tipo de correo no es válido. Recargue la página e intente nuevamente." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
  if (body.related_id !== undefined && typeof body.related_id !== "string") {
    return new Response(JSON.stringify({ error: "La referencia del correo no es válida. Recargue la página e intente nuevamente." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }

  // Validate attachments
  if (body.attachments !== undefined && !Array.isArray(body.attachments)) {
    return new Response(JSON.stringify({ error: "Los archivos adjuntos no son válidos. Intente nuevamente sin adjuntos." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
  if (body.attachments && body.attachments.length > MAX_ATTACHMENTS) {
    return new Response(JSON.stringify({ error: `El correo tiene demasiados archivos adjuntos (máximo ${MAX_ATTACHMENTS}). Intente nuevamente con menos archivos.` }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
  if (body.attachments && body.attachments.length > 0) {
    for (const attachment of body.attachments) {
      if (!attachment || typeof attachment.filename !== "string" ||
          !attachment.filename.trim() || /[\x00-\x1f\x7f]/.test(attachment.filename) ||
          typeof attachment.content !== "string" || attachment.content.length === 0 ||
          attachment.content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(attachment.content) ||
          (attachment.type !== undefined &&
            (typeof attachment.type !== "string" || /[\x00-\x1f\x7f]/.test(attachment.type)))) {
        return new Response(JSON.stringify({ error: "Uno de los archivos adjuntos no es válido. Intente nuevamente sin adjuntos o contacte a la administración." }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 400,
        });
      }
    }
    const totalBytes = body.attachments.reduce((acc, a) => acc + base64ByteLength(a.content || ""), 0);
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      return new Response(JSON.stringify({ error: "Los archivos adjuntos superan el tamaño máximo permitido (10 MB). Reduzca su tamaño e intente nuevamente." }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 400,
      });
    }
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const provider = (Deno.env.get("EMAIL_PROVIDER") || "mailtrap").toLowerCase();
  const apiKey = Deno.env.get("EMAIL_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");

  console.log("Configuration check:", {
    hasSupabaseUrl: !!supabaseUrl,
    hasAnonKey: !!supabaseAnonKey,
    hasServiceKey: !!supabaseServiceKey,
    provider,
    hasApiKey: !!apiKey,
    from: from ? `${from.substring(0, 10)}...` : 'NOT SET',
  });

  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
    return new Response(JSON.stringify({ error: "El servicio de correo no está disponible en este momento. Intente más tarde o contacte a la administración." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
  if (!apiKey || !from) {
    return new Response(JSON.stringify({ error: "El servicio de correo no está configurado. Contacte a la administración del colegio." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }

  const adminClient: SupabaseClient = createClient(supabaseUrl, supabaseServiceKey);

  let user;
  try {
    user = await getAuthUser(req, supabaseUrl, supabaseAnonKey);
  } catch (error) {
    console.error("Could not verify email sender", error);
    return new Response(JSON.stringify({ error: "No se pudo verificar su sesión. Intente nuevamente en unos minutos; si persiste, vuelva a iniciar sesión." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 503,
    });
  }
  if (!user) {
    return new Response(JSON.stringify({ error: "Su sesión expiró. Vuelva a iniciar sesión e intente nuevamente." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 401,
    });
  }

  let rl;
  try {
    rl = await rateLimitOrReject(adminClient, user.id);
  } catch (error) {
    console.error("Could not enforce email rate limit", error);
    return new Response(JSON.stringify({ error: "El servicio de correo no está disponible en este momento. Intente nuevamente en unos minutos." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 503,
    });
  }
  if (!rl.allowed) {
    const resetSeconds = Math.max(0, Math.ceil((new Date(rl.reset_at).getTime() - Date.now()) / 1000));
    return new Response(JSON.stringify({ error: "Ha enviado demasiados correos en poco tiempo. Espere unos minutos e intente nuevamente." }), {
      status: 429,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
        "Retry-After": String(resetSeconds),
        "RateLimit-Limit": "30",
        "RateLimit-Remaining": String(rl.remaining),
        "RateLimit-Reset": String(Math.floor(new Date(rl.reset_at).getTime() / 1000)),
      },
    });
  }
  const userId = user.id;

  try {
    const denied = await authorizeEmail(adminClient, userId, body);
    if (denied) {
      return new Response(JSON.stringify({ error: denied.error }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: denied.status,
      });
    }
  } catch (error) {
    console.error("Could not authorize email", error);
    return new Response(JSON.stringify({ error: "No se pudo verificar el permiso para enviar el correo. Intente nuevamente en unos minutos." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 503,
    });
  }

  let providerMessageId: string | undefined;
  let status: "sent" | "failed" = "sent";
  let errorMsg: string | null = null;

  console.log(`Attempting to send email via ${provider} to ${body.to}`);

  try {
    if (provider === "resend") {
      const res = await sendViaResend(from, body, apiKey);
      providerMessageId = res.id;
      console.log(`Email sent via Resend, ID: ${providerMessageId}`);
    } else if (provider === "mailtrap") {
      const res = await sendViaMailtrap(from, body, apiKey);
      providerMessageId = res.id;
      console.log(`Email sent via Mailtrap, ID: ${providerMessageId}`);
    } else {
      throw new Error(`Unsupported EMAIL_PROVIDER: ${provider}`);
    }
  } catch (err: any) {
    status = "failed";
    errorMsg = String(err?.message ?? err);
    console.error(`Email send failed: ${errorMsg}`);
  }

  // Log outcome (service role bypasses RLS)
  // Don't fail the request if logging fails
  try {
    // Map incoming type to valid DB type for logging
    let dbType = "other";
    const t = (body.type || "").toLowerCase();
    if (t === "receipt" || t === "comprobante") dbType = "receipt";
    else if (t === "pagare" || t === "prestacion") dbType = "pagare";

    const { error: logError } = await adminClient.from("email_logs").insert({
      type: dbType,
      to_email: body.to,
      related_id: body.related_id ?? null,
      user_id: userId,
      provider_message_id: providerMessageId ?? null,
      status,
      error: errorMsg,
    });
    if (logError) console.error("Failed to log email:", logError);
  } catch (logError: any) {
    console.error("Failed to log email:", logError);
    // Continue anyway - logging shouldn't break email sending
  }

  if (status === "failed") {
    return new Response(JSON.stringify({ error: "No se pudo enviar el correo: el servicio de correo rechazó el envío. Intente nuevamente en unos minutos; si el problema persiste, contacte a la administración." }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 502,
    });
  }

  return new Response(
    JSON.stringify({ id: providerMessageId, status: "sent" }),
    { headers: { ...corsHeaders, "Content-Type": "application/json",
      "RateLimit-Limit": "30",
      "RateLimit-Remaining": String(rl.remaining),
      "RateLimit-Reset": String(Math.floor(new Date(rl.reset_at).getTime() / 1000))
    }, status: 200 }
  );
});

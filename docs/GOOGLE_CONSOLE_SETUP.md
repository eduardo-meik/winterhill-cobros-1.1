# Google Cloud Console: registrar la app OAuth (Google Auth Platform)

Guía para el proyecto Supabase `yeotpplgerfpxviqazrn`, usado en `https://gestion.colegiowinterhill.cl` y en local (`http://localhost:5173`).

> La "API de Google+" ya no existe y no se necesita; ignórala si aparece en guías antiguas.

## 1. Wizard "Registrar una app para APIs o 'Iniciar sesión con Google' (OAuth)"

En [Google Auth Platform](https://console.cloud.google.com/auth/overview) del proyecto de Google Cloud que corresponda:

| Campo | Valor |
| --- | --- |
| Nombre de la app | `Winterhill Cobros` |
| Correo de asistencia del usuario | correo del administrador |
| Público (Audience) | **Externo** (los apoderados usan cuentas Gmail personales; "Interno" solo sirve para cuentas del mismo Google Workspace) |
| Información de contacto | correo del administrador |

Dominios autorizados (si el wizard los pide): `colegiowinterhill.cl` y `supabase.co`.

## 2. Acceso a datos (Data Access)

Agregar permisos `userinfo.email` y `userinfo.profile` (es lo que Supabase pide para obtener email y nombre; `openid` se incluye solo). Guardar.

## 3. Crear el cliente OAuth

Clientes → Crear cliente → Tipo de aplicación: **Aplicación web**. Nombre: `Winterhill Cobros Web`.

- Orígenes de JavaScript autorizados:
  - `https://gestion.colegiowinterhill.cl`
  - `http://localhost:5173`
- URI de redireccionamiento autorizados:
  - `https://yeotpplgerfpxviqazrn.supabase.co/auth/v1/callback` (el único obligatorio: Google devuelve el login a Supabase, y Supabase lo redirige a `/auth/callback` de la app)

Crear y copiar **ID de cliente** y **Secreto de cliente**. El secreto no va en el repo ni en variables `VITE_*`: va solo en Supabase.

## 4. Pegar las credenciales en Supabase

Supabase Dashboard (proyecto `yeotpplgerfpxviqazrn`) → Authentication → Sign In / Providers → Google:

- Habilitar, pegar Client ID y Client Secret, guardar.

Authentication → URL Configuration:

- Site URL: `https://gestion.colegiowinterhill.cl`
- Redirect URLs: `https://gestion.colegiowinterhill.cl/auth/callback`, `http://localhost:5173/auth/callback`, `http://localhost:5174/auth/callback`

## 5. Actualizar `VITE_GOOGLE_CLIENT_ID`

Si el cliente es nuevo, reemplazar el valor anterior (`14877592509-...`) en `.env`, `.env.local` y en Vercel (Settings → Environment Variables, Production y Preview), luego redeploy.

La app solo usa esta variable para mostrar u ocultar el botón; el login real lo hace Supabase con el cliente que tiene configurado.

## 6. Publicar

Si la audiencia queda en "Pruebas", solo pueden entrar los usuarios de prueba (máx. 100). Para apoderados reales: Audiencia → "Publicar app". Con solo `email` y `profile` no requiere verificación de Google.

## Probar

`npm run dev` → `/login` → "Continuar con Google" → debe volver a `/auth/callback` con sesión iniciada.

En desarrollo local `VITE_SITE_URL` debe ser `http://localhost:5173` para volver a local; si apunta a producción, la sesión termina en producción.

## Referencia: configuración actual

- Supabase usa el cliente OAuth `461081887924-...` (configurado en el dashboard); el login por protocolo ya responde y Google acepta el redirect URI.
- El `VITE_GOOGLE_CLIENT_ID` del repo (`14877592509-...`) es distinto y solo actúa como interruptor del botón.

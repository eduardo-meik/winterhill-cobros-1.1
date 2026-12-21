import { createClient } from '@supabase/supabase-js';
import toast from 'react-hot-toast';
import { friendlyError } from '../utils/friendlyError';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string;
const siteUrl = import.meta.env.VITE_SITE_URL as string;

// Debug environment variables in development
if (import.meta.env.DEV) {
  console.log('🔧 Environment Variables Check:');
  console.log('VITE_SUPABASE_URL:', supabaseUrl ? '✅ Set' : '❌ Missing');
  console.log('VITE_SUPABASE_ANON_KEY:', supabaseAnonKey ? '✅ Set' : '❌ Missing');
  console.log('VITE_GOOGLE_CLIENT_ID:', googleClientId ? '✅ Set' : '❌ Missing');
  console.log('VITE_SITE_URL:', siteUrl ? `✅ ${siteUrl}` : '❌ Missing');
  console.log('Window Origin:', window.location.origin);
}

if (!supabaseUrl || !supabaseAnonKey) {
  const errorMsg = 'Error de configuración: Variables de entorno de Supabase no encontradas';
  console.error('Missing Supabase environment variables:', {
    VITE_SUPABASE_URL: !!supabaseUrl,
    VITE_SUPABASE_ANON_KEY: !!supabaseAnonKey,
    VITE_GOOGLE_CLIENT_ID: !!googleClientId,
    VITE_SITE_URL: !!siteUrl
  });
  toast.error(errorMsg);
}

if (!googleClientId) {
  console.warn('⚠️ Google Client ID not found - Google OAuth will not work');
}

export const supabase = createClient(
  supabaseUrl || '',
  supabaseAnonKey || '',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
      storage: window.localStorage,
      storageKey: 'supabase.auth.token'
    }
  }
);

// Use the configured site URL or fallback to window.location.origin
export const authRedirectUrl = (path: string) => `${siteUrl || window.location.origin}${path}`;

// Add Google Auth helper functions
export const signInWithGoogle = async () => {
  if (!googleClientId) {
    const errorMsg = 'Google OAuth no está configurado. Verifique las variables de entorno.';
    toast.error(errorMsg);
    throw new Error(errorMsg);
  }

  try {
    const callbackUrl = authRedirectUrl('/auth/callback');

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: callbackUrl,
        queryParams: {
          access_type: 'offline',
          prompt: 'consent',
        },
      }
    });

    if (error) {
      throw error;
    }

    return data;
  } catch (error) {
    toast.error(friendlyError(error, 'No se pudo iniciar sesión con Google. Verifique su conexión e intente nuevamente, o use el inicio de sesión con correo y contraseña.'));
    throw error;
  }
};

// Clear invalid sessions
export const clearInvalidSession = async () => {
  try {
    await supabase.auth.signOut();
    // Clear local storage
    localStorage.removeItem('supabase.auth.token');
    window.location.reload();
  } catch (error) {
    console.error('Error clearing session:', error);
  }
};

// Add error handler function
export const handleSupabaseError = (error: any) => {
  if (error?.message === 'Failed to fetch') {
    toast.error('No se pudo conectar con el servidor. Verifique su conexión a internet e intente nuevamente.');
    return;
  }
  
  if (error?.message?.includes('JWT') || error?.message?.includes('Invalid Refresh Token')) {
    toast.error('Su sesión expiró. Vuelva a iniciar sesión para continuar.');
    clearInvalidSession();
    return;
  }

  if (import.meta.env.DEV) console.error('Supabase error:', error);
  toast.error(friendlyError(error, 'No se pudo completar la operación por un problema del servidor. Intente nuevamente en unos minutos.'));
};
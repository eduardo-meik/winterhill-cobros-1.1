import '@testing-library/jest-dom';

// Tests replace `import.meta.env` with `process.env`, so provide the Vite
// variables the app expects instead of failing on client creation.
process.env.VITE_SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.VITE_SUPABASE_ANON_KEY ||= 'test-anon-key';
process.env.VITE_SITE_URL ||= 'http://localhost:3000';

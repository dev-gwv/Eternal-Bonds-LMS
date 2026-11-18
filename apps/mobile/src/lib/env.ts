/**
 * Public build-time configuration. Expo inlines `process.env.EXPO_PUBLIC_*`
 * at bundle time, so each one has to be referenced by its full name.
 */
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  apiUrl: (process.env.EXPO_PUBLIC_API_URL ?? 'https://eternal-bonds-api.dev-d9b.workers.dev').replace(/\/$/, ''),
  webUrl: (process.env.EXPO_PUBLIC_WEB_URL ?? 'https://eternal-bonds.vercel.app').replace(/\/$/, ''),
};

export const authConfigured = Boolean(env.supabaseUrl && env.supabaseAnonKey);

import { createClient, type Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { AppState, Platform } from 'react-native';

import { env } from './env';
import { secureStorage } from './secure-storage';

/**
 * Supabase owns the session; the API only ever sees the access token as a
 * Bearer header. PKCE means every email link and OAuth redirect comes back
 * with a one-time `?code=` that only this install (which holds the verifier)
 * can exchange — a link forwarded to someone else is useless.
 */
export const supabase = createClient(env.supabaseUrl || 'https://invalid.local', env.supabaseAnonKey || 'missing', {
  auth: {
    storage: secureStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

// Refresh only while the app is on screen (Supabase's guidance for RN).
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

export const MIN_PASSWORD_LENGTH = 8;

/**
 * Where Supabase sends people back to. In a store/dev build this is
 * `eternalbonds://auth/callback`; in Expo Go it is `exp://<lan-ip>:8081/--/auth/callback`.
 * Both patterns must be in Supabase → Authentication → URL Configuration.
 */
export const authRedirectUrl = (next?: 'reset') =>
  Linking.createURL('auth/callback', next ? { queryParams: { next } } : undefined);

export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export const signInWithPassword = (email: string, password: string) =>
  supabase.auth.signInWithPassword({ email: email.trim(), password });

export const sendMagicLink = (email: string) =>
  supabase.auth.signInWithOtp({
    email: email.trim(),
    // Members are invited/paid on the web; the app never creates accounts.
    options: { emailRedirectTo: authRedirectUrl(), shouldCreateUser: false },
  });

export const sendPasswordReset = (email: string) =>
  supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: authRedirectUrl('reset') });

export const updatePassword = (password: string) => supabase.auth.updateUser({ password });

export const signOut = () => supabase.auth.signOut();

const handledCodes = new Set<string>();

/**
 * Reads `code` (PKCE) or `access_token`/`refresh_token` (implicit, from an
 * older email template) out of a redirect URL and turns it into a session.
 */
export async function sessionFromUrl(url: string): Promise<{ session: Session | null; error: string | null }> {
  const parsed = new URL(url.replace(/^exp(s)?:\/\//, 'https://'));
  const params = new URLSearchParams(parsed.search);
  new URLSearchParams(parsed.hash.replace(/^#/, '')).forEach((v, k) => params.set(k, v));

  const error = params.get('error_description') ?? params.get('error');
  if (error) return { session: null, error };

  const code = params.get('code');
  if (code) {
    // The same redirect can arrive twice (auth session result + app link).
    // A code is single-use, so the second exchange would report a bogus error.
    if (handledCodes.has(code)) return { session: (await supabase.auth.getSession()).data.session, error: null };
    handledCodes.add(code);
    const { data, error: e } = await supabase.auth.exchangeCodeForSession(code);
    return { session: data.session, error: e?.message ?? null };
  }
  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token');
  if (access_token && refresh_token) {
    const { data, error: e } = await supabase.auth.setSession({ access_token, refresh_token });
    return { session: data.session, error: e?.message ?? null };
  }
  return { session: null, error: null };
}

WebBrowser.maybeCompleteAuthSession();

/** Google through Supabase, in an in-app browser tab that returns to us. */
export async function signInWithGoogle(): Promise<{ error: string | null }> {
  const redirectTo = authRedirectUrl();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error || !data.url) return { error: error?.message ?? 'Could not start Google sign-in' };
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return { error: null }; // cancelled
  const { error: e } = await sessionFromUrl(result.url);
  return { error: e };
}

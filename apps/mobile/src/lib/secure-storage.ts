import * as SecureStore from 'expo-secure-store';

/**
 * supabase-js storage backed by the Keychain (iOS) / Keystore (Android).
 *
 * A Supabase session (access + refresh token + user) is usually over the
 * ~2 KB a single SecureStore value is guaranteed to hold, so values are split
 * into chunks: `key` holds the chunk count and `key.0…n` the pieces.
 */
const CHUNK = 1800;
const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');

export const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    const k = safe(key);
    const count = await SecureStore.getItemAsync(k);
    if (count === null) return null;
    const n = Number(count);
    if (!Number.isInteger(n) || n < 0) return null;
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
      const part = await SecureStore.getItemAsync(`${k}.${i}`);
      if (part === null) return null; // half-written: treat as signed out
      parts.push(part);
    }
    return parts.join('');
  },
  async setItem(key: string, value: string): Promise<void> {
    const k = safe(key);
    await secureStorage.removeItem(key);
    const n = Math.ceil(value.length / CHUNK);
    for (let i = 0; i < n; i++) {
      await SecureStore.setItemAsync(`${k}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK));
    }
    await SecureStore.setItemAsync(k, String(n));
  },
  async removeItem(key: string): Promise<void> {
    const k = safe(key);
    const count = Number((await SecureStore.getItemAsync(k)) ?? 0);
    await SecureStore.deleteItemAsync(k);
    for (let i = 0; i < count; i++) await SecureStore.deleteItemAsync(`${k}.${i}`);
  },
};

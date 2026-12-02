/**
 * The app's name, in one place.
 *
 * To change the name, set VITE_APP_NAME at
 * build time (in .env before `bun run deploy:web`) or change
 * the fallback below — every logo, title and sign-in heading reads from here.
 */
const raw = (import.meta.env.VITE_APP_NAME as string | undefined)?.trim();

export const APP_NAME = raw && raw.length > 0 ? raw : 'Eternal Bonds';

/** The letter inside the logo tile. */
export const APP_INITIAL = APP_NAME.charAt(0).toUpperCase();

/** Safe for file names: "Eternal Bonds" → "eternal-bonds". */
export const APP_SLUG = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

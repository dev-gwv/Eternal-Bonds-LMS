import type { Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';

import { env } from './env';

/**
 * Notifications and search results carry *web* paths ("/courses/abc",
 * "/learn/course/lesson"). This turns one into the matching app screen, or
 * null when the app has no such screen (then it opens on the website).
 */
export function appHref(path: string | null | undefined): Href | null {
  if (!path) return null;
  const clean = path.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0] ?? '';
  const seg = clean.split('/').filter(Boolean);
  const [a, b, c] = seg;
  if (seg.length === 0) return '/';
  if (a === 'courses' && b) return { pathname: '/course/[slug]', params: { slug: b } };
  if (a === 'courses') return '/courses';
  if (a === 'learn' && b && c) return { pathname: '/lesson/[course]/[lesson]', params: { course: b, lesson: c } };
  if (a === 'learn' && b) return { pathname: '/course/[slug]', params: { slug: b } };
  if (a === 'packages' && b) return { pathname: '/package/[slug]', params: { slug: b } };
  if (a === 'packages') return '/packages';
  if (a === 'community') return '/community';
  if (a === 'events' || a === 'workshops') return '/events';
  if (a === 'library') return '/library';
  if (a === 'notifications') return '/notifications';
  if (a === 'members' && b === 'me') return '/profile';
  if (a === 'account') return '/profile';
  if (a === 'settings' || a === 'membership') return '/settings';
  return null;
}

export const openOnWeb = (path = '/') => WebBrowser.openBrowserAsync(`${env.webUrl}${path.startsWith('/') ? path : `/${path}`}`);

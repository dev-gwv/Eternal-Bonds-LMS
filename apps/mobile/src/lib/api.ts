import {
  Channel,
  ClubEvent,
  Comment,
  Course,
  CourseDetail,
  DeletionState,
  Dashboard,
  LessonResource,
  LibraryCategory,
  LibraryItem,
  LikeState,
  Member,
  MembershipState,
  NotificationFeed,
  NotificationPrefs,
  Package,
  PackageDetail,
  PlaybackTicket,
  Post,
  Workshop,
  type CreateComment,
  type CreatePost,
  type ProgressUpdate,
  type RegisterPushToken,
} from '@ipc/contracts';
import { Platform } from 'react-native';
import { z } from 'zod';

import { env } from './env';
import { accessToken } from './supabase';

/**
 * The same contract as the web client (apps/web/src/shared/api.ts): plain
 * fetch, Bearer token, no cookies, every response parsed with the shared zod
 * schema so a shape change fails loudly here instead of rendering a blank card.
 */
const CLIENT = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

async function headers(extra?: Record<string, string>) {
  const token = await accessToken();
  return {
    accept: 'application/json',
    'x-client': CLIENT,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function fail(res: Response): Promise<never> {
  const p = (await res.json().catch(() => null)) as { title?: string; detail?: string } | null;
  throw new ApiError(p?.detail ?? p?.title ?? `${res.status} ${res.statusText}`, res.status);
}

async function get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(`${env.apiUrl}${path}`, { headers: await headers() });
  if (!res.ok) await fail(res);
  return schema.parse(await res.json());
}

async function send<T>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  schema?: z.ZodType<T>,
): Promise<T> {
  const res = await fetch(`${env.apiUrl}${path}`, {
    method,
    headers: await headers({ 'content-type': 'application/json', 'idempotency-key': uuid() }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) await fail(res);
  if (res.status === 204) return undefined as T;
  const json: unknown = await res.json().catch(() => undefined);
  return schema ? schema.parse(json) : (json as T);
}

const list = <T,>(item: z.ZodType<T>) => z.object({ items: z.array(item) });
const items = <T,>(r: { items: T[] }) => r.items;

export const api = {
  me: () => get('/v1/me', Member),
  dashboard: () => get('/v1/me/dashboard', Dashboard),

  courses: () => get('/v1/courses', list(Course)).then(items),
  course: (slug: string) => get(`/v1/courses/${encodeURIComponent(slug)}`, CourseDetail),
  playback: (lessonId: string) => get(`/v1/lessons/${lessonId}/playback`, PlaybackTicket),
  saveProgress: (lessonId: string, input: ProgressUpdate) =>
    send<{ lessonId: string; completed: boolean; courseProgress: number }>(
      'PUT',
      `/v1/lessons/${lessonId}/progress`,
      input,
    ),
  reportLessonDuration: (lessonId: string, seconds: number) =>
    send('POST', `/v1/lessons/${lessonId}/duration`, { seconds }),
  lessonResources: (lessonId: string) =>
    get(`/v1/learning/lessons/${lessonId}/resources`, list(LessonResource)).then(items),

  channels: () => get('/v1/community/channels', list(Channel)).then(items),
  posts: (channel?: string) =>
    get(`/v1/community/posts${channel ? `?channel=${encodeURIComponent(channel)}` : ''}`, list(Post)).then(items),
  createPost: (input: CreatePost) => send('POST', '/v1/community/posts', input, Post),
  likePost: (postId: string, liked: boolean) =>
    send(liked ? 'POST' : 'DELETE', `/v1/community/posts/${postId}/like`, undefined, LikeState),
  comments: (postId: string) => get(`/v1/community/posts/${postId}/comments`, list(Comment)).then(items),
  addComment: (postId: string, input: CreateComment) =>
    send('POST', `/v1/community/posts/${postId}/comments`, input, Comment),

  events: () => get('/v1/events', list(ClubEvent)).then(items),
  rsvpEvent: (id: string, rsvpd: boolean) => send(rsvpd ? 'POST' : 'DELETE', `/v1/events/${id}/rsvp`),
  workshops: (scope: 'upcoming' | 'completed' = 'upcoming') =>
    get(`/v1/workshops?scope=${scope}`, list(Workshop)).then(items),
  setRegistration: (workshopId: string, registered: boolean) =>
    send<{ registered: boolean }>(registered ? 'POST' : 'DELETE', `/v1/workshops/${workshopId}/registration`),

  libraryCategories: () => get('/v1/library/categories', list(LibraryCategory)).then(items),
  libraryItems: (category?: string) =>
    get(`/v1/library/items${category ? `?category=${encodeURIComponent(category)}` : ''}`, list(LibraryItem)).then(
      items,
    ),
  openLibraryItem: (id: string) =>
    send<{ ok: boolean }>('POST', `/v1/library/items/${id}/open`).catch(() => ({ ok: false })),

  notifications: () => get('/v1/me/notifications', NotificationFeed),
  markNotificationsRead: (id?: string) =>
    send<{ unread: number }>('POST', `/v1/me/notifications/read${id ? `?id=${id}` : ''}`),
  prefs: () => get('/v1/me/prefs', NotificationPrefs),
  updatePrefs: (patch: Partial<NotificationPrefs>) => send('PATCH', '/v1/me/prefs', patch, NotificationPrefs),
  registerPushToken: (input: RegisterPushToken) =>
    send<{ registered: boolean }>('POST', '/v1/me/push-tokens', input),
  revokePushToken: (token: string) => send<void>('DELETE', '/v1/me/push-tokens', { token }),

  updateProfile: (input: { fullName: string; city: string | null }) =>
    send<{ fullName: string; city: string | null }>('PATCH', '/v1/me', input),
  membership: () => get('/v1/billing/membership', MembershipState),
  /* Packages, read-only: the app never shows prices or a way to buy. */
  packages: () => get('/v1/packages', list(Package)).then(items),
  package: (slug: string) => get(`/v1/packages/${encodeURIComponent(slug)}`, PackageDetail),
  packagesForCourse: (slug: string) =>
    get(
      `/v1/packages/for-course/${encodeURIComponent(slug)}`,
      list(z.object({ slug: z.string(), title: z.string() })),
    ).then(items),

  // Apple 5.1.1(v): account deletion must be reachable inside the app.
  deletionState: () => get('/v1/me/deletion', DeletionState),
  scheduleDeletion: (reason?: string) =>
    send('POST', '/v1/me/deletion', { confirm: 'DELETE', reason }, DeletionState),
  cancelDeletion: () => send('DELETE', '/v1/me/deletion', undefined, DeletionState),
};

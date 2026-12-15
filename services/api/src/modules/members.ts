import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { AddMemberInput, CheckEmailsInput, GiveCoursesInput, GrantTier, ImportMembersInput, SetRole, SetSuspended } from '@ipc/contracts';
import type { AppEnv } from '../context.ts';
import { problem } from '../lib/problem.ts';
import { addMember, existingEmails, getMember, grantTier, importMembers, listMembers, memberAccessLink, setRole, setSuspended } from '../members.ts';
import { requireAdmin } from '../middleware/auth.ts';
import { giveCourses, memberAccess, revokeCourseGrant } from '../course-grants.ts';

/**
 * The members console, mounted under /v1/admin/members.
 *
 * Behind `requireAdmin`, and every query underneath also runs under RLS as the
 * calling admin — the same two locks the authoring routes use, for the same
 * reason: this surface can see every member's email and progress.
 */
const invalid = (result: { success: boolean; error?: z.ZodError }, c: never) => {
  if (result.success) return undefined;
  const first = result.error?.issues[0];
  return problem(c as never, 422, 'That does not look right',
    first ? `${first.path.join('.') || 'body'}: ${first.message}` : undefined);
};

export const membersRoutes = new Hono<AppEnv>()
  .use('*', requireAdmin)

  .get('/', async (c) => {
    const q = c.req.query('q');
    const risk = c.req.query('risk');
    const tier = c.req.query('tier');
    const suspended = c.req.query('suspended');
    return c.json(
      await listMembers(c.env, c.get('userId') ?? '', {
        q: q || undefined,
        risk: risk && risk !== 'all' ? risk : undefined,
        tier: tier && tier !== 'all' ? tier : undefined,
        suspended: suspended === undefined ? undefined : suspended === 'true',
        cursor: c.req.query('cursor') || undefined,
        limit: Number(c.req.query('limit')) || undefined,
      }),
    );
  })

  .post('/', zValidator('json', AddMemberInput, invalid as never), async (c) =>
    c.json(await addMember(c.env, c.get('userId') ?? '', c.req.valid('json')), 201),
  )

  .post('/import', zValidator('json', ImportMembersInput, invalid as never), async (c) =>
    c.json(await importMembers(c.env, c.get('userId') ?? '', c.req.valid('json'))),
  )

  .post('/import/check', zValidator('json', CheckEmailsInput, invalid as never), async (c) =>
    c.json(await existingEmails(c.env, c.req.valid('json').emails)),
  )

  .post('/:id/access-link', async (c) => c.json(await memberAccessLink(c.env, c.req.param('id'))))

  // Packages and single courses a member holds; courses given one at a time.
  // `/course-grants/...` comes before `/:id` so it is never read as a member id.
  .delete('/course-grants/:grantId', async (c) => {
    await revokeCourseGrant(c.env, c.get('userId') ?? '', c.req.param('grantId'));
    return c.body(null, 204);
  })
  .get('/:id/access', async (c) => c.json(await memberAccess(c.env, c.get('userId') ?? '', c.req.param('id'))))
  .post('/:id/courses', zValidator('json', GiveCoursesInput, invalid as never), async (c) =>
    c.json(await giveCourses(c.env, c.get('userId') ?? '', c.req.param('id'), c.req.valid('json')), 201),
  )

  .get('/:id', async (c) => c.json(await getMember(c.env, c.get('userId') ?? '', c.req.param('id'))))

  .post('/:id/tier', zValidator('json', GrantTier, invalid as never), async (c) => {
    await grantTier(c.env, c.get('userId') ?? '', c.req.param('id'), c.req.valid('json'));
    return c.json(await getMember(c.env, c.get('userId') ?? '', c.req.param('id')));
  })

  .post('/:id/suspension', zValidator('json', SetSuspended, invalid as never), async (c) => {
    await setSuspended(c.env, c.get('userId') ?? '', c.req.param('id'), c.req.valid('json'));
    return c.json(await getMember(c.env, c.get('userId') ?? '', c.req.param('id')));
  })

  /* Promoting somebody. The guards are in `setRole` rather than here, because
     the last-admin check has to be part of the update statement and not a
     read-then-write in a handler. */
  .post('/:id/role', zValidator('json', SetRole, invalid as never), async (c) => {
    await setRole(c.env, c.get('userId') ?? '', c.req.param('id'), c.req.valid('json'));
    return c.json(await getMember(c.env, c.get('userId') ?? '', c.req.param('id')));
  });

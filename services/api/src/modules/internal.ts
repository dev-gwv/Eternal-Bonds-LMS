import { Hono } from 'hono';
import { JOBS, createMailer, jobByKind, readEnv, runJob, testEmail } from '@ipc/worker';
import type { AppEnv } from '../context.ts';
import { problem } from '../lib/problem.ts';
import { getDb } from '../repo.ts';

/**
 * Scheduling as an HTTP endpoint, guarded by a shared secret.
 *
 * This is what keeps the deployment portable: a cron container running curl, a
 * Cloudflare Cron Trigger, a systemd timer or Supabase's pg_cron all drive the
 * same jobs, and none of them requires a `scheduled()` handler in application
 * code (docs/portability-contract.md §5).
 *
 * The long-running worker process does not need this route — it has its own
 * loop. This exists so a deployment without a always-on process still works.
 */
export const internalRoutes = new Hono<AppEnv>()
  .use('*', async (c, next) => {
    const auth = c.req.header('authorization');
    const expected = `Bearer ${c.env.CRON_SECRET}`;
    // Constant-time-ish: compare only after a length check, and never echo it.
    if (!auth || auth.length !== expected.length || auth !== expected) {
      return problem(c, 401, 'Not authorised', 'This endpoint requires the cron secret.');
    }
    await next();
  })
  .get('/cron', (c) =>
    c.json({
      jobs: JOBS.map((j) => ({ kind: j.kind, everySeconds: j.everySeconds ?? null, description: j.description })),
    }),
  )
  .post('/cron/:job', async (c) => {
    const kind = c.req.param('job');
    if (!jobByKind.has(kind)) return problem(c, 404, 'Unknown job', `No job named "${kind}"`);

    const db = getDb(c.env);
    if (!db) {
      return problem(
        c,
        503,
        'No database',
        'DATABASE_URL is empty, so there is nothing to roll up. The API is serving seed data.',
      );
    }

    const outcome = await runJob(db, kind);
    return c.json(outcome, outcome.ok ? 200 : 500);
  })
  /**
   * Sends one test email with the live mail settings, so a new SMTP or Resend
   * setup can be proven without waiting for a real notification:
   *   curl -X POST -H "Authorization: Bearer <CRON_SECRET>" \
   *     -H "content-type: application/json" -d '{"to":"you@example.com"}' \
   *     https://api.<domain>/internal/test-email
   */
  .post('/test-email', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { to?: unknown };
    const to = typeof body.to === 'string' ? body.to.trim() : '';
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) return problem(c, 400, 'Bad address', 'Send {"to": "name@domain"}.');
    const mailer = createMailer(readEnv({ ...c.env }));
    try {
      const sent = await mailer.send(testEmail(to, c.env.APP_URL));
      return c.json({ ok: true, via: mailer.name, id: sent.id });
    } catch (error) {
      return c.json({ ok: false, via: mailer.name, error: error instanceof Error ? error.message : String(error) }, 502);
    }
  });

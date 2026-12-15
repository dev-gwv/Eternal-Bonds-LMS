import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { z } from 'zod';
import { ResolveSaleInput } from '@ipc/contracts';
import type { AppEnv } from '../context.ts';
import { problem } from '../lib/problem.ts';
import { requireAdmin } from '../middleware/auth.ts';
import { listSales, markSaleLinkSent, resolveSale } from '../sales.ts';

/** Members → Online sales, mounted under /v1/admin/sales. See sales.ts. */
const invalid = (result: { success: boolean; error?: z.ZodError }, c: never) => {
  if (result.success) return undefined;
  const first = result.error?.issues[0];
  return problem(c as never, 422, 'That does not look right',
    first ? `${first.path.join('.') || 'body'}: ${first.message}` : undefined);
};

export const salesRoutes = new Hono<AppEnv>()
  .use('*', requireAdmin)
  .get('/', async (c) => c.json({ items: await listSales(c.env) }))
  .post('/:id/resolve', zValidator('json', ResolveSaleInput, invalid as never), async (c) => {
    await resolveSale(c.env, c.get('userId') ?? '', c.req.param('id'), c.req.valid('json'));
    return c.body(null, 204);
  })
  .post('/:id/sent', async (c) => {
    await markSaleLinkSent(c.env, c.req.param('id'));
    return c.body(null, 204);
  });

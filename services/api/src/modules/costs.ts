import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { z } from 'zod';
import { CostSettingsInput, ExpenseInput } from '@ipc/contracts';
import type { AppEnv } from '../context.ts';
import { createExpense, deleteExpense, getCosts, saveCostSettings, updateExpense } from '../costs.ts';
import { problem } from '../lib/problem.ts';
import { requireAdmin } from '../middleware/auth.ts';

/** Studio → Costs, mounted under /v1/admin/costs. See costs.ts. */
const invalid = (result: { success: boolean; error?: z.ZodError }, c: never) => {
  if (result.success) return undefined;
  const first = result.error?.issues[0];
  return problem(c as never, 422, 'That does not look right',
    first ? `${first.path.join('.') || 'body'}: ${first.message}` : undefined);
};
const who = (c: { get: (k: 'userId') => string | null }) => c.get('userId') ?? '';

export const costsRoutes = new Hono<AppEnv>()
  .use('*', requireAdmin)
  .get('/', async (c) =>
    c.json(await getCosts(c.env, who(c), { month: c.req.query('month'), refresh: c.req.query('refresh') === '1' })),
  )
  .post('/expenses', zValidator('json', ExpenseInput, invalid as never), async (c) => {
    await createExpense(c.env, who(c), c.req.valid('json'));
    return c.body(null, 204);
  })
  .put('/expenses/:id', zValidator('json', ExpenseInput, invalid as never), async (c) => {
    await updateExpense(c.env, who(c), c.req.param('id'), c.req.valid('json'));
    return c.body(null, 204);
  })
  .delete('/expenses/:id', async (c) => {
    await deleteExpense(c.env, who(c), c.req.param('id'));
    return c.body(null, 204);
  })
  .put('/settings', zValidator('json', CostSettingsInput, invalid as never), async (c) => {
    await saveCostSettings(c.env, who(c), c.req.valid('json'));
    return c.body(null, 204);
  });

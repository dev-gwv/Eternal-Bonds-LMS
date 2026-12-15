import { sql } from 'drizzle-orm';
import { withUser } from '@ipc/db';
import type {
  AddMemberInput,
  CheckEmailsResult,
  ImportMembersInput,
  ImportMembersResult,
  AdminMemberDetail,
  AdminMemberPage,
  GrantTier,
  MemberAccessLink,
  MemberRisk,
  SetRole,
  SetSuspended,
} from '@ipc/contracts';
import type { Env } from './env.ts';
import { HttpError } from './lib/problem.ts';
import { getDb } from './repo.ts';
import { grantPackage } from './packages.ts';

/**
 * The members console.
 *
 * The club has hundreds of members and, before this, no way to look at one of
 * them — the directory is member-facing and deliberately shows only what
 * members opt into. Running the club meant running SQL.
 *
 * The organising idea is **risk**: one word per member so a roster of several
 * hundred can be triaged without opening any of them. With a single author
 * running everything, the scarce resource is his attention, and the console's
 * job is to point it at the twenty people worth a message rather than the
 * eight hundred who are fine.
 */

const initials = (name: string) =>
  name.split(' ').map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();

function requireDb(env: Env) {
  const db = getDb(env);
  if (!db) throw new HttpError(503, 'The members console needs a database');
  return db;
}

/**
 * How a member is classified, in SQL so the roster can filter and count on it
 * without loading every row.
 *
 *   never_started — enrolled in nothing, or never opened a lesson
 *   active        — did something in the last 7 days
 *   idle          — 8–21 days
 *   stalled       — started a course, nothing for 22–60 days
 *   dormant       — nothing for over 60 days
 *
 * "Stalled" is the one that earns its keep: someone mid-course who stopped is
 * the most recoverable member there is, and the least visible without this.
 */
const RISK_SQL = sql`
  case
    when not exists (select 1 from lesson_progress lp where lp.user_id = u.id) then 'never_started'
    when act.last_at is null then 'never_started'
    when act.last_at > now() - interval '7 days'  then 'active'
    when act.last_at > now() - interval '21 days' then 'idle'
    when act.last_at > now() - interval '60 days' then 'stalled'
    else 'dormant'
  end`;

/** Last time this member did anything we record, from any of the three sources. */
const LAST_ACTIVITY = sql`
  left join lateral (
    select greatest(
      (select max(lp.updated_at) from lesson_progress lp where lp.user_id = u.id),
      (select max(ae.occurred_at) from activity_events ae where ae.user_id = u.id),
      u.last_seen_at
    ) as last_at
  ) act on true`;

export async function listMembers(
  env: Env,
  adminId: string,
  opts: { q?: string; risk?: string; tier?: string; suspended?: boolean; cursor?: string; limit?: number },
): Promise<AdminMemberPage> {
  const db = requireDb(env);
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 100);

  return withUser(db, adminId, async (tx) => {
    // `%` and `_` are LIKE wildcards; someone searching for "100%" should not
    // match everyone.
    const pattern = opts.q?.trim() ? `%${opts.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;

    const rows = await tx.execute<Record<string, unknown>>(sql`
      select
        u.id, u.member_code, u.full_name, u.email, u.phone, u.city, u.avatar_url,
        u.role::text as role, u.is_suspended, u.created_at, u.last_seen_at,
        public.current_tier(u.id)::text as tier,
        coalesce(ms.xp, 0)::int as xp,
        coalesce(ms.lessons_completed, 0)::int as lessons_completed,
        coalesce(st.current_days, 0)::int as streak_days,
        (select count(*)::int from enrollments e where e.user_id = u.id) as courses_enrolled,
        (select count(*)::int from enrollments e where e.user_id = u.id and e.completed_at is not null) as courses_completed,
        act.last_at,
        extract(day from (now() - act.last_at))::int as idle_days,
        ${RISK_SQL} as risk
      from public.users u
      left join member_stats ms on ms.user_id = u.id
      left join streaks st on st.user_id = u.id
      ${LAST_ACTIVITY}
      where true
        ${pattern ? sql`and (u.full_name ilike ${pattern} or u.email ilike ${pattern} or u.member_code ilike ${pattern} or u.city ilike ${pattern})` : sql``}
        ${opts.tier ? sql`and public.current_tier(u.id)::text = ${opts.tier}` : sql``}
        ${opts.suspended === undefined ? sql`` : sql`and u.is_suspended = ${opts.suspended}`}
        ${opts.risk ? sql`and ${RISK_SQL} = ${opts.risk}` : sql``}
        ${opts.cursor ? sql`and u.created_at < ${opts.cursor}::timestamptz` : sql``}
      order by u.created_at desc
      limit ${limit + 1}
    `);

    const page = [...rows];
    // One extra row is the cursor probe: if it came back there is another page.
    const hasMore = page.length > limit;
    if (hasMore) page.pop();

    const [totals] = await tx.execute<Record<string, number>>(sql`
      select
        count(*)::int as all,
        count(*) filter (where r.risk = 'active')::int as active,
        count(*) filter (where r.risk = 'idle')::int as idle,
        count(*) filter (where r.risk = 'stalled')::int as stalled,
        count(*) filter (where r.risk = 'dormant')::int as dormant,
        count(*) filter (where r.risk = 'never_started')::int as never_started,
        count(*) filter (where r.suspended)::int as suspended
      from (
        select ${RISK_SQL} as risk, u.is_suspended as suspended
        from public.users u ${LAST_ACTIVITY}
      ) r
    `);

    return {
      items: page.map((r) => toMember(r)),
      nextCursor: hasMore ? new Date(page[page.length - 1]!.created_at as string).toISOString() : null,
      totals: {
        all: Number(totals?.all ?? 0),
        active: Number(totals?.active ?? 0),
        idle: Number(totals?.idle ?? 0),
        stalled: Number(totals?.stalled ?? 0),
        dormant: Number(totals?.dormant ?? 0),
        neverStarted: Number(totals?.never_started ?? 0),
        suspended: Number(totals?.suspended ?? 0),
      },
    };
  });
}

function toMember(r: Record<string, unknown>) {
  const name = String(r.full_name ?? 'Member');
  return {
    id: String(r.id),
    memberCode: String(r.member_code ?? ''),
    fullName: name,
    initials: initials(name),
    email: (r.email as string) ?? null,
    phone: (r.phone as string) ?? null,
    city: (r.city as string) ?? null,
    avatarUrl: (r.avatar_url as string) ?? null,
    tier: (r.tier ?? 'free') as AdminMemberPage['items'][number]['tier'],
    role: (r.role ?? 'member') as AdminMemberPage['items'][number]['role'],
    suspended: Boolean(r.is_suspended),
    joinedAt: new Date(r.created_at as string).toISOString(),
    lastSeenAt: r.last_at ? new Date(r.last_at as string).toISOString() : null,
    xp: Number(r.xp ?? 0),
    lessonsCompleted: Number(r.lessons_completed ?? 0),
    coursesEnrolled: Number(r.courses_enrolled ?? 0),
    coursesCompleted: Number(r.courses_completed ?? 0),
    streakDays: Number(r.streak_days ?? 0),
    risk: (r.risk ?? 'never_started') as MemberRisk,
    idleDays: r.idle_days === null || r.idle_days === undefined ? null : Number(r.idle_days),
  };
}

/** One learner, in enough detail to decide what to say to them. */
export async function getMember(env: Env, adminId: string, memberId: string): Promise<AdminMemberDetail> {
  const db = requireDb(env);

  return withUser(db, adminId, async (tx) => {
    const [row] = await tx.execute<Record<string, unknown>>(sql`
      select
        u.id, u.member_code, u.full_name, u.email, u.phone, u.city, u.avatar_url,
        u.role::text as role, u.is_suspended, u.created_at, u.last_seen_at,
        public.current_tier(u.id)::text as tier,
        coalesce(ms.xp, 0)::int as xp,
        coalesce(ms.lessons_completed, 0)::int as lessons_completed,
        coalesce(st.current_days, 0)::int as streak_days,
        (select count(*)::int from enrollments e where e.user_id = u.id) as courses_enrolled,
        (select count(*)::int from enrollments e where e.user_id = u.id and e.completed_at is not null) as courses_completed,
        (select mp.bio_md from member_profiles mp where mp.user_id = u.id) as bio,
        act.last_at,
        extract(day from (now() - act.last_at))::int as idle_days,
        ${RISK_SQL} as risk
      from public.users u
      left join member_stats ms on ms.user_id = u.id
      left join streaks st on st.user_id = u.id
      ${LAST_ACTIVITY}
      where u.id = ${memberId}::uuid
    `);
    if (!row) throw new HttpError(404, 'Member not found');

    const courses = await tx.execute<Record<string, unknown>>(sql`
      select
        c.id as course_id, c.title, c.slug, e.enrolled_at, e.completed_at,
        (select count(*)::int from modules m join lessons l on l.module_id = m.id where m.course_id = c.id) as lessons_total,
        (select count(*)::int from modules m join lessons l on l.module_id = m.id
          join lesson_progress lp on lp.lesson_id = l.id
          where m.course_id = c.id and lp.user_id = e.user_id and lp.is_completed) as lessons_done,
        (select l.title from lessons l where l.id = e.last_lesson_id) as last_lesson_title,
        (select max(lp.updated_at) from modules m join lessons l on l.module_id = m.id
          join lesson_progress lp on lp.lesson_id = l.id
          where m.course_id = c.id and lp.user_id = e.user_id) as last_activity_at
      from enrollments e join courses c on c.id = e.course_id
      where e.user_id = ${memberId}::uuid
      order by e.enrolled_at desc
    `);

    // One readable line per thing they did, newest first. Capped because this
    // is a timeline to glance at, not an export.
    const timeline = await tx.execute<{ kind: string; at: string; summary: string }>(sql`
      select kind, occurred_at::text as at,
             case
               when kind = 'lesson.completed' then 'Finished a lesson'
               when kind = 'post.created'     then 'Posted in the community'
               when kind = 'comment.created'  then 'Commented on a post'
               when kind = 'workshop.registered' then 'Registered for a workshop'
               else replace(kind, '.', ' ')
             end as summary
      from activity_events
      where user_id = ${memberId}::uuid
      order by occurred_at desc
      limit 40
    `);

    const memberships = await tx.execute<Record<string, unknown>>(sql`
      select tier::text as tier, status::text as status, source, started_at, expires_at
      from memberships where user_id = ${memberId}::uuid order by started_at desc
    `);

    return {
      ...toMember(row),
      bio: (row.bio as string) ?? null,
      courses: courses.map((c) => {
        const total = Number(c.lessons_total ?? 0);
        const done = Number(c.lessons_done ?? 0);
        return {
          courseId: String(c.course_id),
          title: String(c.title),
          slug: String(c.slug),
          enrolledAt: new Date(c.enrolled_at as string).toISOString(),
          completedAt: c.completed_at ? new Date(c.completed_at as string).toISOString() : null,
          lessonsTotal: total,
          lessonsDone: done,
          progress: total === 0 ? 0 : Math.round((done / total) * 100),
          lastLessonTitle: (c.last_lesson_title as string) ?? null,
          lastActivityAt: c.last_activity_at ? new Date(c.last_activity_at as string).toISOString() : null,
        };
      }),
      timeline: timeline.map((t) => ({ kind: t.kind, at: new Date(t.at).toISOString(), summary: t.summary })),
      memberships: memberships.map((m) => ({
        tier: m.tier as AdminMemberDetail['tier'],
        status: String(m.status),
        source: String(m.source),
        startedAt: new Date(m.started_at as string).toISOString(),
        expiresAt: m.expires_at ? new Date(m.expires_at as string).toISOString() : null,
      })),
    };
  });
}

/* ── The two writes ────────────────────────────────────────────────────────
   Both go through the service role, because both are things a member must not
   be able to do to themselves, and both write an audit row in the same
   statement — an action without a record of who did it and why is exactly the
   thing an audit log exists to prevent. */

export async function grantTier(
  env: Env,
  adminId: string,
  memberId: string,
  input: GrantTier,
): Promise<void> {
  const db = requireDb(env);

  const [exists] = await db.execute<{ id: string }>(
    sql`select id from public.users where id = ${memberId}::uuid`,
  );
  if (!exists) throw new HttpError(404, 'Member not found');

  await db.execute(sql`
    insert into public.memberships (user_id, tier, status, source, started_at, expires_at)
    values (
      ${memberId}::uuid, ${input.tier}::public.tier, 'active', 'admin-grant', now(),
      ${input.months === null ? null : sql`now() + (${String(input.months)} || ' months')::interval`}
    )
  `);

  await db.execute(sql`
    insert into public.audit_log (actor_id, action, target_type, target_id, meta)
    values (${adminId}::uuid, 'member.tier_granted', 'user', ${memberId}::uuid,
            ${JSON.stringify({ tier: input.tier, months: input.months, reason: input.reason })}::jsonb)
  `);
}

/**
 * Promoting somebody, or taking it back.
 *
 * Until now this could only be done with a SQL console, which meant either the
 * club waits for a developer or a developer keeps production credentials to
 * hand. Neither is a good answer for "make my co-founder an admin".
 *
 * Three guards, and the third is the one that matters:
 *
 * **Not yourself.** Not because self-promotion is possible — you already have
 * to be an admin to reach this — but because self-*demotion* is one misclick
 * from locking yourself out of the console you are standing in.
 *
 * **The target must exist**, so a stale page reports a missing member rather
 * than silently updating nothing.
 *
 * **Never the last admin.** A club with zero admins cannot appoint one: every
 * route that could is behind `requireAdmin`, and every policy that could is
 * behind `is_admin()`. The only way back is a SQL console, which is precisely
 * the thing this function exists to avoid needing. Counted in the same
 * statement as the update so two admins demoting each other at once cannot
 * both pass the check.
 */
export async function setRole(
  env: Env,
  adminId: string,
  memberId: string,
  input: SetRole,
): Promise<void> {
  const db = requireDb(env);

  if (memberId === adminId) {
    throw new HttpError(
      409,
      'You cannot change your own role',
      'Ask another admin to do it — this is what stops somebody locking themselves out.',
    );
  }

  const [target] = await db.execute<{ role: string }>(
    sql`select role::text as role from public.users where id = ${memberId}::uuid`,
  );
  if (!target) throw new HttpError(404, 'Member not found');
  if (target.role === input.role) return;

  const [updated] = await db.execute<{ id: string }>(sql`
    update public.users set role = ${input.role}::public.role
    where id = ${memberId}::uuid
      -- Demoting an admin is allowed only while another one remains. Evaluated
      -- inside the update, so the count and the write are one atomic step.
      and (
        ${input.role} = 'admin'
        or role <> 'admin'
        or (select count(*) from public.users where role = 'admin' and not is_suspended) > 1
      )
    returning id
  `);

  if (!updated) {
    throw new HttpError(
      409,
      'That is the only admin left',
      'Promote somebody else first. A club with no admins cannot appoint one without a database console.',
    );
  }

  await db.execute(sql`
    insert into public.audit_log (actor_id, action, target_type, target_id, meta)
    values (${adminId}::uuid, 'member.role_changed', 'user', ${memberId}::uuid,
            ${JSON.stringify({ from: target.role, to: input.role, reason: input.reason })}::jsonb)
  `);
}

export async function setSuspended(
  env: Env,
  adminId: string,
  memberId: string,
  input: SetSuspended,
): Promise<void> {
  const db = requireDb(env);

  // An admin suspending themselves would lock the club out of its own console.
  if (memberId === adminId && input.suspended) {
    throw new HttpError(409, 'You cannot suspend your own account');
  }

  const [row] = await db.execute<{ role: string }>(
    sql`select role::text as role from public.users where id = ${memberId}::uuid`,
  );
  if (!row) throw new HttpError(404, 'Member not found');
  if (row.role === 'admin' && input.suspended) {
    throw new HttpError(409, 'Demote this admin before suspending them');
  }

  await db.execute(sql`
    update public.users set is_suspended = ${input.suspended} where id = ${memberId}::uuid
  `);
  await db.execute(sql`
    insert into public.audit_log (actor_id, action, target_type, target_id, meta)
    values (${adminId}::uuid, ${input.suspended ? 'member.suspended' : 'member.unsuspended'},
            'user', ${memberId}::uuid, ${JSON.stringify({ reason: input.reason })}::jsonb)
  `);
}

/* ── Adding a member by hand ───────────────────────────────────────────────
   The admin types a name and an email; the account is made with no password,
   and the admin gets a one-time link to send (WhatsApp, email, anything). The
   link signs the member in and the app asks them to choose a password — the
   same screen as "Forgot password". Nothing depends on email being set up. */

async function authAdmin<T>(env: Env, path: string, body: unknown): Promise<T> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new HttpError(503, 'Accounts cannot be created here', 'The server is missing its Supabase keys.');
  }
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/admin/${path}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = String(json.error_code ?? json.code ?? '');
    if (code === 'email_exists' || code === 'user_already_exists') {
      throw new HttpError(409, 'That email already has an account', 'Search for it in Members and change their access there.');
    }
    console.error(JSON.stringify({ at: 'auth-admin', path, status: res.status, body: json }));
    throw new HttpError(502, 'The account could not be created', String(json.msg ?? json.message ?? res.statusText));
  }
  return json as T;
}

export async function setPasswordLink(env: Env, email: string): Promise<string> {
  const out = await authAdmin<{ action_link?: string; properties?: { action_link?: string } }>(env, 'generate_link', {
    type: 'recovery',
    email,
    redirect_to: `${env.APP_URL.replace(/\/$/, '')}/?reset-password=1`,
  });
  const link = out.action_link ?? out.properties?.action_link;
  if (!link) throw new HttpError(502, 'The link could not be made');
  return link;
}

/**
 * Creates an account (no password) and gives it the access asked for, or —
 * when `allowExisting` — adds that access to the account the email already
 * has. One path for Add member, the CSV import and payment-link sales, so all
 * three behave the same.
 */
export async function provisionMember(
  env: Env,
  adminId: string | null,
  input: { fullName: string; email: string; tier: AddMemberInput['tier']; months: number | null; packageId: string | null; phone?: string | null },
  opts: { allowExisting: boolean; note: string; source?: 'manual' | 'razorpay' },
): Promise<{ memberId: string; created: boolean; changed: boolean }> {
  const db = requireDb(env);
  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim() || email.split('@')[0]!;
  const [existing] = await db.execute<{ id: string }>(sql`select id from public.users where lower(email) = ${email} limit 1`);
  if (existing && !opts.allowExisting) {
    throw new HttpError(409, 'That email already has an account', 'Search for it in Members and change their access there.');
  }

  let memberId = existing?.id;
  const created = !memberId;
  if (!memberId) {
    const made = await authAdmin<{ id?: string; user?: { id?: string } }>(env, 'users', {
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName, ...(input.phone ? { phone: input.phone } : {}) },
    });
    memberId = made.id ?? made.user?.id;
    if (!memberId) throw new HttpError(502, 'The account could not be created');
    // The signup trigger has made the profile and a free membership by now.
    await db.execute(sql`
      update public.users set full_name = ${fullName}, phone = coalesce(phone, ${input.phone ?? null})
      where id = ${memberId}::uuid
    `);
  }

  let changed = created;
  if (input.tier !== 'free') {
    if (adminId) {
      await grantTier(env, adminId, memberId, { tier: input.tier, months: input.months, reason: opts.note });
    } else {
      await db.execute(sql`
        insert into public.memberships (user_id, tier, status, source, started_at, expires_at)
        values (${memberId}::uuid, ${input.tier}::public.tier, 'active', 'admin-grant', now(),
                ${input.months === null ? null : sql`now() + (${String(input.months)} || ' months')::interval`})
      `);
    }
    changed = true;
  }
  if (input.packageId) {
    if (adminId) {
      await grantPackage(env, adminId, input.packageId, { member: memberId, note: opts.note });
    } else {
      // No admin behind a webhook: grant as the database owner, recorded as a Razorpay sale.
      await db.execute(sql`
        select public.grant_package(${memberId}::uuid, ${input.packageId}::uuid, ${opts.source ?? 'razorpay'}, null, null, ${opts.note})
      `);
    }
    changed = true;
  }
  if (changed) {
    await db.execute(sql`
      insert into public.audit_log (actor_id, action, target_type, target_id, meta)
      values (${adminId}::uuid, ${created ? 'member.added' : 'member.access_added'}, 'user', ${memberId}::uuid,
              ${JSON.stringify({ tier: input.tier, packageId: input.packageId, note: opts.note })}::jsonb)
    `);
  }
  return { memberId, created, changed };
}

export async function addMember(env: Env, adminId: string, input: AddMemberInput): Promise<MemberAccessLink> {
  const { memberId } = await provisionMember(env, adminId, input, { allowExisting: false, note: 'Added by an admin' });
  const email = input.email.trim().toLowerCase();
  return { memberId, email, fullName: input.fullName.trim(), phone: input.phone ?? null, link: await setPasswordLink(env, email) };
}

/**
 * The CSV import, one batch at a time. Each row stands alone: one bad row is
 * reported and the rest carry on. No links here — they expire in about an
 * hour, so the screen makes them when the admin is ready to send.
 */
export async function importMembers(env: Env, adminId: string, input: ImportMembersInput): Promise<ImportMembersResult> {
  const results: ImportMembersResult['results'] = [];
  for (const row of input.rows) {
    const email = row.email.trim().toLowerCase();
    try {
      const r = await provisionMember(env, adminId, row, { allowExisting: true, note: 'Imported from a CSV' });
      results.push({
        email,
        fullName: row.fullName.trim(),
        status: r.created ? 'created' : r.changed ? 'updated' : 'unchanged',
        memberId: r.memberId,
        error: null,
      });
    } catch (error) {
      results.push({
        email,
        fullName: row.fullName.trim(),
        status: 'failed',
        memberId: null,
        error: error instanceof HttpError ? (error.detail ?? error.title) : String(error).slice(0, 200),
      });
    }
  }
  return { results };
}

export async function existingEmails(env: Env, emails: string[]): Promise<CheckEmailsResult> {
  const db = requireDb(env);
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (wanted.length === 0) return { existing: [] };
  const rows = await db.execute<{ email: string }>(sql`
    select lower(email) as email from public.users
    where lower(email) in (${sql.join(wanted.map((e) => sql`${e}`), sql`, `)})
  `);
  return { existing: rows.map((r) => r.email) };
}

/** A fresh set-password link for someone who already has an account. */
export async function memberAccessLink(env: Env, memberId: string): Promise<MemberAccessLink> {
  const db = requireDb(env);
  const [m] = await db.execute<{ email: string | null; full_name: string | null; phone: string | null; role: string }>(
    sql`select email, full_name, phone, role from public.users where id = ${memberId}::uuid`,
  );
  if (!m) throw new HttpError(404, 'Member not found');
  // A sign-in link is the whole account. Admins reset their own password from
  // the sign-in page; nobody hands out a link that opens Studio.
  if (m.role === 'admin') throw new HttpError(403, 'Admins sign in themselves', 'Use "Forgot password?" on the sign-in page.');
  if (!m.email) throw new HttpError(409, 'This member has no email', 'They signed up another way.');
  return { memberId, email: m.email, fullName: m.full_name ?? m.email, phone: m.phone, link: await setPasswordLink(env, m.email) };
}

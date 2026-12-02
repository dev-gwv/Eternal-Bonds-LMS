import { sql } from 'drizzle-orm';
import { withUser } from '@ipc/db';
import type { CourseGrant, GiveCoursesInput, MemberAccess } from '@ipc/contracts';
import type { Env } from './env.ts';
import { HttpError } from './lib/problem.ts';
import { listGrants } from './packages.ts';
import { getDb } from './repo.ts';

/**
 * Single courses given to a member, outside any package — "she has Silver,
 * also give her these two". Like package grants, access is not decided here:
 * `public.owns_course_package()` reads these rows, so every course gate opens.
 */

const requireDb = (env: Env) => {
  const db = getDb(env);
  if (!db) throw new HttpError(503, 'Needs a database');
  return db;
};

type Row = {
  id: string; course_id: string; course_title: string; note: string | null;
  granted_at: string; expires_at: string | null; revoked_at: string | null;
};

const toGrant = (r: Row): CourseGrant => ({
  id: r.id,
  courseId: r.course_id,
  courseTitle: r.course_title,
  note: r.note,
  grantedAt: new Date(r.granted_at).toISOString(),
  expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
  revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
});

/** Packages and single courses for one member, live ones first. */
export async function memberAccess(env: Env, adminId: string, memberId: string): Promise<MemberAccess> {
  const db = requireDb(env);
  const packages = await listGrants(env, adminId, { memberId });
  const courses = await withUser(db, adminId, (tx) =>
    tx.execute<Row>(sql`
      select g.id, g.course_id, c.title as course_title, g.note, g.granted_at, g.expires_at, g.revoked_at
      from course_grants g join courses c on c.id = g.course_id
      where g.user_id = ${memberId}::uuid
      order by g.revoked_at nulls first, g.granted_at desc
      limit 200
    `),
  );
  return { packages, courses: courses.map(toGrant) };
}

/** Gives each course, or extends a live grant of it. */
export async function giveCourses(env: Env, adminId: string, memberId: string, input: GiveCoursesInput): Promise<MemberAccess> {
  const db = requireDb(env);
  const ids = [...new Set(input.courseIds)];
  await withUser(db, adminId, async (tx) => {
    const [member] = await tx.execute<{ id: string }>(sql`select id from users where id = ${memberId}::uuid`);
    if (!member) throw new HttpError(404, 'Member not found');
    const found = await tx.execute<{ id: string }>(sql`
      select id from courses where id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    `);
    if (found.length !== ids.length) throw new HttpError(404, 'One of those courses no longer exists');

    const ends = input.months === null ? null : sql`(${String(input.months)} || ' months')::interval`;
    for (const courseId of ids) {
      const [live] = await tx.execute<{ id: string; expires_at: string | null }>(sql`
        select id, expires_at from course_grants
        where user_id = ${memberId}::uuid and course_id = ${courseId}::uuid and revoked_at is null
        for update
      `);
      if (!live) {
        await tx.execute(sql`
          insert into course_grants (user_id, course_id, granted_by, note, expires_at)
          values (${memberId}::uuid, ${courseId}::uuid, ${adminId}::uuid, ${input.note},
                  ${ends === null ? null : sql`now() + ${ends}`})
        `);
      } else if (live.expires_at !== null) {
        // Extending from the later of now and the current end never loses days;
        // "for good" turns a dated grant into an open one.
        await tx.execute(sql`
          update course_grants
          set expires_at = ${ends === null ? null : sql`greatest(expires_at, now()) + ${ends}`},
              note = coalesce(${input.note}, note)
          where id = ${live.id}::uuid
        `);
      }
    }
    await tx.execute(sql`
      insert into public.audit_log (actor_id, action, target_type, target_id, meta)
      values (${adminId}::uuid, 'member.courses_given', 'user', ${memberId}::uuid,
              ${JSON.stringify({ courseIds: ids, months: input.months, note: input.note })}::jsonb)
    `);
  });
  return memberAccess(env, adminId, memberId);
}

export async function revokeCourseGrant(env: Env, adminId: string, grantId: string): Promise<void> {
  const db = requireDb(env);
  await withUser(db, adminId, async (tx) => {
    const rows = await tx.execute<{ user_id: string; course_id: string }>(sql`
      update course_grants set revoked_at = now()
      where id = ${grantId}::uuid and revoked_at is null
      returning user_id, course_id
    `);
    if (rows.length === 0) throw new HttpError(404, 'That access was already removed');
    await tx.execute(sql`
      insert into public.audit_log (actor_id, action, target_type, target_id, meta)
      values (${adminId}::uuid, 'member.course_removed', 'user', ${rows[0]!.user_id}::uuid,
              ${JSON.stringify({ courseId: rows[0]!.course_id })}::jsonb)
    `);
  });
}

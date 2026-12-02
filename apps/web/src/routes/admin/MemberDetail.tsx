import { tierLabel } from '../../shared/format.ts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import type { AdminMemberDetail, MemberAccess, MemberAccessLink, Tier } from '@ipc/contracts';
import { AccessLinkCard } from './AddMember.tsx';
import { useToast } from '../../shared/ui/Toast.tsx';
import { RoleForm } from './RoleForm.tsx';
import { adminApi } from '../../shared/admin-api.ts';
import { relativeTime } from '../../shared/api.ts';
import { PageHeader, Page } from '../../shared/layout/AppShell.tsx';
import { Avatar, Card, Chip, EmptyState, Icon } from '../../shared/ui/primitives.tsx';
import { Skeleton } from '../../shared/ui/Skeleton.tsx';
import { ConfirmButton, ErrorNote, Field, Select, Toolbar } from './studio-ui.tsx';

/**
 * One learner, in enough detail to decide what to say to them.
 *
 * The course list is the point: which course, how far in, and when they last
 * touched it. "Stopped at lesson 4 of 22, six weeks ago" is a message you can
 * write; "inactive member" is not.
 */

const TIERS: readonly Tier[] = ['free', 'silver', 'diamond', 'franchisee'] as const;

function CourseRow({ c }: { c: AdminMemberDetail['courses'][number] }) {
  const done = c.completedAt !== null;
  return (
    <div className="card-row" style={{ gap: 12 }}>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ fontSize: 12, fontWeight: 500 }}>{c.title}</span>
        <span style={{ fontSize: 10 }} className="dim">
          {done
            ? `Finished ${relativeTime(c.completedAt!)} ago`
            : c.lastLessonTitle
              ? `Last on “${c.lastLessonTitle}”${c.lastActivityAt ? ` · ${relativeTime(c.lastActivityAt)} ago` : ''}`
              : 'Enrolled, not started'}
        </span>
      </span>

      <span style={{ width: 150, maxWidth: '38vw', display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1, height: 5, borderRadius: 999, background: 'var(--track)' }}>
          <span
            style={{
              display: 'block',
              width: `${c.progress}%`,
              height: '100%',
              borderRadius: 999,
              background: done ? 'var(--green)' : 'var(--pink)',
            }}
          />
        </span>
        <span style={{ fontSize: 10, width: 30, textAlign: 'right' }} className="num dim">
          {c.progress}%
        </span>
      </span>

      <span style={{ width: 70, textAlign: 'right', fontSize: 10 }} className="dim hide-sm">
        {c.lessonsDone}/{c.lessonsTotal}
      </span>
      {done && <Chip tone="green">Done</Chip>}
    </div>
  );
}

function TierForm({ member, onDone }: { member: AdminMemberDetail; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [tier, setTier] = useState<Tier>(member.tier);
  const [months, setMonths] = useState('12');
  const [reason, setReason] = useState('');

  const grant = useMutation({
    mutationFn: () =>
      adminApi.grantTier(member.id, {
        tier,
        months: months === 'forever' ? null : Number(months),
        reason: reason.trim(),
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(['admin', 'member', member.id], next);
      queryClient.invalidateQueries({ queryKey: ['admin', 'members'] });
      onDone();
    },
  });

  return (
    <Card title="Grant a tier by hand">
      <ErrorNote error={grant.error} />
      <span style={{ fontSize: 11, lineHeight: 1.55 }} className="muted">
        For a member who paid outside the app, a founding member, or a comp. Payments made through
        checkout grant themselves — you should not need this for those.
      </span>
      <div className="field-row">
        <Field label="Tier">
          <Select value={tier} options={TIERS} onChange={setTier} />
        </Field>
        <Field label="For how long">
          <Select
            value={months}
            options={[
              { value: '1', label: '1 month' },
              { value: '3', label: '3 months' },
              { value: '6', label: '6 months' },
              { value: '12', label: '12 months' },
              { value: '24', label: '24 months' },
              { value: 'forever', label: 'No end date' },
            ]}
            onChange={setMonths}
          />
        </Field>
      </div>
      <Field label="Why (recorded in the audit log)">
        <input
          value={reason}
          placeholder="Paid by bank transfer on 12 Sep"
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <Toolbar>
        <button
          type="button"
          className="btn btn-pink"
          disabled={reason.trim().length < 3 || grant.isPending}
          onClick={() => grant.mutate()}
        >
          {grant.isPending ? 'Granting…' : 'Grant tier'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </Toolbar>
    </Card>
  );
}

/** Give a package from the member's page — the same grant as on the package. */
function GivePackageForm({ member, onDone }: { member: AdminMemberDetail; onDone: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const packages = useQuery({ queryKey: ['admin', 'packages'], queryFn: adminApi.packages });
  const [packageId, setPackageId] = useState('');
  const [note, setNote] = useState('');
  const give = useMutation({
    mutationFn: () => adminApi.grantPackage(packageId, { member: member.id, note: note.trim() || null }),
    onSuccess: (g) => {
      toast.show(`${g.packageTitle} given to ${member.fullName}`);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'package-grants'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'member-access', member.id] });
      onDone();
    },
  });
  return (
    <Card title="Give a package">
      <p className="muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.55 }}>
        For a member who paid through a payment link, UPI or cash. Every course in the package opens for them at once.
      </p>
      <ErrorNote error={give.error} />
      <div className="field-row">
        <Field label="Package">
          <select value={packageId} onChange={(e) => setPackageId(e.target.value)}>
            <option value="">Choose a package</option>
            {packages.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.isPublished ? '' : ' (draft)'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note (optional)">
          <input value={note} placeholder="Paid via Razorpay link, 1 Dec" onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <Toolbar>
        <button type="button" className="btn btn-pink" disabled={!packageId || give.isPending} onClick={() => give.mutate()}>
          {give.isPending ? 'Giving…' : 'Give package'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </Toolbar>
    </Card>
  );
}

const ACCESS_LENGTHS = [
  { value: 'forever', label: 'No end date' },
  { value: '1', label: '1 month' },
  { value: '3', label: '3 months' },
  { value: '6', label: '6 months' },
  { value: '12', label: '12 months' },
  { value: '24', label: '24 months' },
];

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });

/**
 * Give one or more single courses — "she has the Silver package, also give
 * her these two". Courses she was already given on their own are ticked.
 */
function GiveCourseForm({
  member,
  access,
  onDone,
}: {
  member: AdminMemberDetail;
  access: MemberAccess | undefined;
  onDone: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const courses = useQuery({ queryKey: ['admin', 'courses'], queryFn: adminApi.courses });
  const [picked, setPicked] = useState<string[]>([]);
  const [months, setMonths] = useState('forever');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');
  const has = new Set((access?.courses ?? []).filter((g) => !g.revokedAt).map((g) => g.courseId));

  const give = useMutation({
    mutationFn: () =>
      adminApi.giveCourses(member.id, {
        courseIds: picked,
        months: months === 'forever' ? null : Number(months),
        note: note.trim() || null,
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(['admin', 'member-access', member.id], next);
      toast.show(`${picked.length} course${picked.length === 1 ? '' : 's'} given to ${member.fullName}`);
      onDone();
    },
  });

  const list = (courses.data ?? []).filter((c) => c.title.toLowerCase().includes(filter.trim().toLowerCase()));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Card title="Give courses">
      <p className="muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.55 }}>
        Opens single courses for {member.fullName}, on top of any package or membership they already have.
      </p>
      <ErrorNote error={give.error ?? courses.error} />
      <input value={filter} placeholder="Search courses" aria-label="Search courses" onChange={(e) => setFilter(e.target.value)} />
      <div className="give-course-list">
        {courses.isPending && <Skeleton height={80} radius={10} />}
        {list.map((c) => {
          const already = has.has(c.id);
          return (
            <label key={c.id} className={`give-course-item${already ? ' is-owned' : ''}`}>
              <input type="checkbox" checked={already || picked.includes(c.id)} disabled={already} onChange={() => toggle(c.id)} />
              <span style={{ flex: 1, minWidth: 0 }}>
                {c.title}
                {!c.isPublished && <span className="dim"> (draft)</span>}
              </span>
              {already && <Chip tone="green">Has it</Chip>}
            </label>
          );
        })}
        {courses.data && list.length === 0 && (
          <span className="dim" style={{ fontSize: 12 }}>
            No course matches.
          </span>
        )}
      </div>
      <div className="field-row">
        <Field label="For how long">
          <Select value={months} options={ACCESS_LENGTHS} onChange={setMonths} />
        </Field>
        <Field label="Note (optional)">
          <input value={note} placeholder="Bonus with Silver package" onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <Toolbar>
        <button type="button" className="btn btn-pink" disabled={picked.length === 0 || give.isPending} onClick={() => give.mutate()}>
          {give.isPending ? 'Giving…' : picked.length > 1 ? `Give ${picked.length} courses` : 'Give course'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </Toolbar>
    </Card>
  );
}

/** What they can open beyond their membership: packages and single courses. */
function AccessCard({ memberId, access, error }: { memberId: string; access: MemberAccess | undefined; error: unknown }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['admin', 'member-access', memberId] });
  const removePackage = useMutation({
    mutationFn: (grantId: string) => adminApi.revokePackageGrant(grantId),
    onSuccess: () => {
      toast.show('Package removed');
      refresh();
    },
  });
  const removeCourse = useMutation({
    mutationFn: (grantId: string) => adminApi.revokeCourseGrant(grantId),
    onSuccess: () => {
      toast.show('Course removed');
      refresh();
    },
  });
  const live = (g: { revokedAt: string | null; expiresAt: string | null }) =>
    !g.revokedAt && (!g.expiresAt || new Date(g.expiresAt) > new Date());
  const packages = (access?.packages ?? []).filter(live);
  const courses = (access?.courses ?? []).filter(live);

  return (
    <Card title="Packages & courses">
      <ErrorNote error={error ?? removePackage.error ?? removeCourse.error} />
      {access && packages.length === 0 && courses.length === 0 && (
        <span className="dim" style={{ fontSize: 11.5 }}>
          Nothing given yet. Use Give package or Give course above.
        </span>
      )}
      {packages.map((g) => (
        <div key={g.id} className="access-row">
          <Icon name="package" size={13} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <b>{g.packageTitle}</b>
            <span className="dim">
              Package · {g.expiresAt ? `until ${shortDate(g.expiresAt)}` : 'no end date'}
              {g.source === 'razorpay' ? ' · paid online' : ''}
            </span>
          </span>
          <ConfirmButton label="Remove" confirmLabel="Really remove" disabled={removePackage.isPending} onConfirm={() => removePackage.mutate(g.id)} />
        </div>
      ))}
      {courses.map((g) => (
        <div key={g.id} className="access-row">
          <Icon name="courses" size={13} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <b>{g.courseTitle}</b>
            <span className="dim">
              Course · {g.expiresAt ? `until ${shortDate(g.expiresAt)}` : 'no end date'}
              {g.note ? ` · ${g.note}` : ''}
            </span>
          </span>
          <ConfirmButton label="Remove" confirmLabel="Really remove" disabled={removeCourse.isPending} onConfirm={() => removeCourse.mutate(g.id)} />
        </div>
      ))}
    </Card>
  );
}

export function MemberDetailPage() {
  const { id } = useParams({ from: '/admin/members/$id' });
  const queryClient = useQueryClient();
  const [granting, setGranting] = useState(false);
  const [roleOpen, setRoleOpen] = useState(false);
  const [givingPackage, setGivingPackage] = useState(false);
  const [givingCourse, setGivingCourse] = useState(false);
  const access = useQuery({ queryKey: ['admin', 'member-access', id], queryFn: () => adminApi.memberAccess(id) });
  const [accessLink, setAccessLink] = useState<MemberAccessLink | null>(null);
  const makeLink = useMutation({
    mutationFn: () => adminApi.memberAccessLink(id),
    onSuccess: setAccessLink,
  });

  const member = useQuery({ queryKey: ['admin', 'member', id], queryFn: () => adminApi.member(id) });

  const suspend = useMutation({
    mutationFn: (suspended: boolean) =>
      adminApi.setSuspended(id, {
        suspended,
        reason: suspended ? 'Suspended from the members console' : 'Reinstated from the members console',
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(['admin', 'member', id], next);
      queryClient.invalidateQueries({ queryKey: ['admin', 'members'] });
    },
  });

  if (member.isPending) {
    return (
      <Page>
        <Skeleton width={220} height={22} />
        <Skeleton height={120} radius={14} />
        <Skeleton height={200} radius={14} />
      </Page>
    );
  }
  if (member.error || !member.data) {
    return (
      <Page>
        <ErrorNote error={member.error ?? new Error('Member not found')} />
      </Page>
    );
  }

  const m = member.data;

  return (
    <Page>
      <PageHeader
        title={m.fullName}
        back="/admin/members"
        crumbs={[{ label: 'Studio', to: '/admin' }, { label: 'Members', to: '/admin/members' }, { label: m.fullName }]}
        actions={
          <Toolbar>
            <button type="button" className="btn btn-soft" onClick={() => setGranting((g) => !g)}>
              <Icon name="edit" size={13} />
              Grant tier
            </button>
            <button type="button" className="btn btn-soft" onClick={() => setGivingPackage((g) => !g)}>
              <Icon name="package" size={13} />
              Give package
            </button>
            <button type="button" className="btn btn-soft" onClick={() => setGivingCourse((g) => !g)}>
              <Icon name="courses" size={13} />
              Give course
            </button>
            <button
              type="button"
              className="btn btn-soft"
              disabled={makeLink.isPending}
              title="A one-time link that signs them in and asks them to choose a password"
              onClick={() => makeLink.mutate()}
            >
              <Icon name="link" size={13} />
              {makeLink.isPending ? 'Making link…' : 'Sign-in link'}
            </button>
            {/* The only way to make somebody an admin without a SQL console. */}
            <button type="button" className="btn btn-soft" onClick={() => setRoleOpen((r) => !r)}>
              <Icon name="people" size={13} />
              Role
            </button>
            {m.suspended ? (
              <button
                type="button"
                className="btn btn-green"
                disabled={suspend.isPending}
                onClick={() => suspend.mutate(false)}
              >
                Reinstate
              </button>
            ) : (
              <ConfirmButton
                label="Suspend"
                confirmLabel="Really suspend"
                disabled={suspend.isPending || m.role === 'admin'}
                onConfirm={() => suspend.mutate(true)}
              />
            )}
          </Toolbar>
        }
      />

      <ErrorNote error={suspend.error ?? makeLink.error} />
      {accessLink && (
        <AccessLinkCard title="Sign-in link" link={accessLink} onClose={() => setAccessLink(null)} />
      )}
      {givingPackage && <GivePackageForm member={m} onDone={() => setGivingPackage(false)} />}
      {givingCourse && <GiveCourseForm member={m} access={access.data} onDone={() => setGivingCourse(false)} />}
      {granting && <TierForm member={m} onDone={() => setGranting(false)} />}
      {roleOpen && <RoleForm member={m} onDone={() => setRoleOpen(false)} />}

      <div className="content">
        <div className="col col-main">
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <Avatar initials={m.initials} size={52} tone={m.suspended ? 'grey' : 'blue'} />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{m.fullName}</span>
                  <Chip tone="pink">{tierLabel(m.tier)}</Chip>
                  {m.role !== 'member' && <Chip tone="blue">{m.role}</Chip>}
                  {m.suspended && <Chip tone="pink">Suspended</Chip>}
                </span>
                <span style={{ fontSize: 11 }} className="muted">
                  {m.memberCode} · joined {relativeTime(m.joinedAt)} ago
                  {m.lastSeenAt ? ` · last active ${relativeTime(m.lastSeenAt)} ago` : ' · never active'}
                </span>
                <span style={{ fontSize: 11 }} className="dim">
                  {[m.email, m.phone, m.city].filter(Boolean).join(' · ') || 'No contact details on file'}
                </span>
              </div>
            </div>
            {m.bio && (
              <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6 }} className="muted">
                {m.bio}
              </p>
            )}
          </Card>

          <span className="section-label">Courses</span>
          {m.courses.length === 0 ? (
            <Card>
              <EmptyState
                icon="courses"
                title="Not enrolled in anything"
                hint="They joined but have not started a course. Worth a nudge."
              />
            </Card>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {m.courses.map((c) => <CourseRow key={c.courseId} c={c} />)}
            </div>
          )}
        </div>

        <div className="col rail">
          <Card title="At a glance">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {[
                ['XP', m.xp.toLocaleString('en-IN')],
                ['Lessons', String(m.lessonsCompleted)],
                ['Streak', `${m.streakDays}d`],
                ['Courses', `${m.coursesCompleted}/${m.coursesEnrolled}`],
              ].map(([label, value]) => (
                <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <span style={{ fontSize: 10 }} className="dim">{label}</span>
                  <span className="metric num">{value}</span>
                </div>
              ))}
            </div>
          </Card>

          <AccessCard memberId={m.id} access={access.data} error={access.error} />

          <Card title="Membership history">
            {m.memberships.map((ms, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                <Chip tone={ms.status === 'active' ? 'green' : undefined}>{tierLabel(ms.tier)}</Chip>
                <span className="dim" style={{ flex: 1 }}>
                  {ms.source} · {new Date(ms.startedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                </span>
                <span className="dim">
                  {ms.expiresAt
                    ? new Date(ms.expiresAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })
                    : 'no end'}
                </span>
              </div>
            ))}
          </Card>

          <Card title="Recent activity" style={{ flex: 1 }}>
            {m.timeline.length === 0 ? (
              <EmptyState icon="clock" title="Nothing recorded yet" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {m.timeline.slice(0, 15).map((t, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 11 }}>
                    <span style={{ flex: 1 }}>{t.summary}</span>
                    <span style={{ fontSize: 10 }} className="dim">{relativeTime(t.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </Page>
  );
}

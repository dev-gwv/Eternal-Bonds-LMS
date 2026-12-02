import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import type { MemberAccessLink } from '@ipc/contracts';
import { adminApi } from '../../shared/admin-api.ts';
import { tierLabel } from '../../shared/format.ts';
import { Card, Icon } from '../../shared/ui/primitives.tsx';
import { useToast } from '../../shared/ui/Toast.tsx';
import { ErrorNote, Field, Toolbar, fieldErrors } from './studio-ui.tsx';

/**
 * Adding a member by hand: the admin makes the account, picks what it opens,
 * and gets a one-time link to send on WhatsApp. The member opens it and
 * chooses a password — no email setup needed, no password ever passed around.
 */

const TIERS = ['free', 'silver', 'diamond', 'franchisee'] as const;
type TierKey = (typeof TIERS)[number];

const MONTHS = [
  { value: '1', label: '1 month' },
  { value: '3', label: '3 months' },
  { value: '6', label: '6 months' },
  { value: '12', label: '1 year' },
  { value: '24', label: '2 years' },
  { value: '', label: 'No end date' },
];

export function AddMemberCard({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const packages = useQuery({ queryKey: ['admin', 'packages'], queryFn: adminApi.packages });
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [tier, setTier] = useState<TierKey>('free');
  const [months, setMonths] = useState('12');
  const [packageId, setPackageId] = useState('');
  const [phone, setPhone] = useState('');
  const [result, setResult] = useState<MemberAccessLink | null>(null);

  const add = useMutation({
    mutationFn: () =>
      adminApi.addMember({
        fullName: fullName.trim(),
        email: email.trim(),
        tier,
        months: months === '' ? null : Number(months),
        packageId: packageId || null,
        phone: normalisePhone(phone),
      }),
    onSuccess: (r) => {
      setResult(r);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'members'] });
    },
  });
  const errors = fieldErrors(add.error);

  if (result) {
    return (
      <AccessLinkCard
        title="Member added"
        link={result}
        onClose={onDone}
        extra={
          <Toolbar>
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => {
                setResult(null);
                setFullName('');
                setEmail('');
                setPhone('');
                add.reset();
              }}
            >
              <Icon name="plus" size={13} />
              Add another
            </button>
            <Link className="btn btn-ghost" to="/admin/members/$id" params={{ id: result.memberId }}>
              Open their profile
            </Link>
          </Toolbar>
        }
      />
    );
  }

  const ready = fullName.trim().length >= 2 && /\S+@\S+\.\S+/.test(email.trim());
  return (
    <Card title="Add a member">
      <p className="muted" style={{ fontSize: 12.5, margin: '0 0 4px', lineHeight: 1.55 }}>
        Creates their account and gives you a link to send them. They open it, choose a password, and they are in — with
        the access you pick here.
      </p>
      {errors.rest && <ErrorNote error={new Error(errors.rest)} />}
      <div className="field-row">
        <Field label="Full name" error={errors.of('fullName')}>
          <input autoFocus value={fullName} placeholder="Dr. Priya Sharma" onChange={(e) => setFullName(e.target.value)} />
        </Field>
        <Field label="Email" error={errors.of('email')}>
          <input
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            placeholder="priya@example.com"
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="WhatsApp number (optional)" error={errors.of('phone')}>
          <input
            inputMode="tel"
            value={phone}
            placeholder="98765 43210"
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
      </div>
      <div className="field-row">
        <Field label="Membership">
          <select value={tier} onChange={(e) => setTier(e.target.value as TierKey)}>
            {TIERS.map((t) => (
              <option key={t} value={t}>
                {tierLabel(t)}
              </option>
            ))}
          </select>
        </Field>
        {tier !== 'free' && (
          <Field label="For">
            <select value={months} onChange={(e) => setMonths(e.target.value)}>
              {MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Give a package (optional)">
          <select value={packageId} onChange={(e) => setPackageId(e.target.value)}>
            <option value="">No package</option>
            {packages.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.isPublished ? '' : ' (draft)'}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Toolbar>
        <button type="button" className="btn btn-pink" disabled={!ready || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? 'Creating…' : 'Create account'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </Toolbar>
    </Card>
  );
}

/** Digits only, Indian numbers get 91 in front. Null when empty. */
export function normalisePhone(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, '').replace(/^0+/, '');
  if (!digits) return null;
  return digits.length === 10 ? `91${digits}` : digits;
}

/** Opens their WhatsApp chat when the number is known, otherwise WhatsApp's contact picker. */
export function whatsAppUrl(phone: string | null | undefined, message: string) {
  return `https://wa.me/${phone ? phone.replace(/[^\d]/g, '') : ''}?text=${encodeURIComponent(message)}`;
}

/** The message sent with a set-password link. */
export function accessMessage(link: { fullName: string; email: string; link: string }) {
  const site = window.location.origin.replace(/^https?:\/\//, '');
  return (
    `Hi ${link.fullName.split(' ')[0]}, your account on ${site} is ready.\n\n` +
    `Open this link to choose your password and sign in:\n${link.link}\n\n` +
    `After that, sign in any time at ${window.location.origin} with ${link.email}.`
  );
}

/** Shows a set-password link with one-tap copy and a ready WhatsApp message. */
export function AccessLinkCard({
  title,
  link,
  onClose,
  extra,
}: {
  title: string;
  link: MemberAccessLink;
  onClose: () => void;
  extra?: React.ReactNode;
}) {
  const toast = useToast();
  const message = accessMessage(link);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show(`${what} copied`);
    } catch {
      toast.show('Copy failed — select the link and copy it by hand');
    }
  };
  return (
    <Card title={title} action={<button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>}>
      <p style={{ fontSize: 13, margin: 0, lineHeight: 1.55 }}>
        Send this link to <b>{link.fullName}</b> ({link.email}). It signs them in and asks them to choose a password.
      </p>
      <input readOnly value={link.link} onFocus={(e) => e.currentTarget.select()} aria-label="Set-password link" />
      <Toolbar>
        <button type="button" className="btn btn-pink" onClick={() => void copy(message, 'Message')}>
          Copy WhatsApp message
        </button>
        <button type="button" className="btn btn-soft" onClick={() => void copy(link.link, 'Link')}>
          Copy link only
        </button>
        <a
          className="btn btn-soft"
          href={whatsAppUrl(link.phone, message)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open in WhatsApp
        </a>
      </Toolbar>
      <p className="dim" style={{ fontSize: 11.5, margin: 0, lineHeight: 1.5 }}>
        The link works once and expires after about an hour. If it has expired, open their profile and make a new one.
      </p>
      {extra}
    </Card>
  );
}

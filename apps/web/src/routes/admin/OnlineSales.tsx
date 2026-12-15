import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { LinkSale } from '@ipc/contracts';
import { adminApi } from '../../shared/admin-api.ts';
import { relativeTime } from '../../shared/api.ts';
import { Card, Chip } from '../../shared/ui/primitives.tsx';
import { useToast } from '../../shared/ui/Toast.tsx';
import { rupees } from '../Membership.tsx';
import { accessMessage, whatsAppUrl } from './AddMember.tsx';
import { ErrorNote } from './studio-ui.tsx';

/**
 * Members → Online sales: everyone who paid through a Razorpay payment link
 * or page. Most arrive finished — account made, package given — and only need
 * their sign-in link sent. The rest say what they are waiting for, with the
 * one control that finishes them.
 */
export function OnlineSalesCard() {
  const sales = useQuery({ queryKey: ['admin', 'sales'], queryFn: adminApi.sales, refetchInterval: 60_000 });
  if (!sales.data || sales.data.length === 0) return null;
  const waiting = sales.data.filter((s) => s.status !== 'done').length;
  const unsent = sales.data.filter((s) => s.status === 'done' && s.memberCreated && !s.linkSentAt).length;
  return (
    <Card
      title="Online sales"
      action={
        <span style={{ display: 'flex', gap: 6 }}>
          {waiting > 0 && <Chip tone="pink">{waiting} need you</Chip>}
          {unsent > 0 && <Chip tone="yellow">{unsent} sign-in link{unsent === 1 ? '' : 's'} to send</Chip>}
        </span>
      }
    >
      <p className="muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.55 }}>
        People who paid through your Razorpay links. When the payment matches a package, their account and package are
        set up automatically — just send them their sign-in link.
      </p>
      <ErrorNote error={sales.error} />
      <div className="sales-list">
        {sales.data.map((s) => (
          <SaleRow key={s.id} sale={s} />
        ))}
      </div>
    </Card>
  );
}

function SaleRow({ sale }: { sale: LinkSale }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const packages = useQuery({ queryKey: ['admin', 'packages'], queryFn: adminApi.packages, enabled: sale.status === 'needs_package' });
  const [packageId, setPackageId] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'sales'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'members'] });
  };

  const resolve = useMutation({
    mutationFn: (body: { packageId?: string; email?: string; acceptAmount?: boolean }) =>
      adminApi.resolveSale(sale.id, { packageId: body.packageId ?? null, email: body.email ?? null, acceptAmount: body.acceptAmount ?? false }),
    onSuccess: () => {
      toast.show('Done — account and package are set up');
      refresh();
    },
  });

  const send = async (how: 'whatsapp' | 'copy') => {
    if (!sale.memberId) return;
    const win = how === 'whatsapp' ? window.open('about:blank', '_blank') : null;
    setBusy(true);
    try {
      const l = await adminApi.memberAccessLink(sale.memberId);
      const msg = accessMessage(l);
      if (how === 'whatsapp' && win) win.location.href = whatsAppUrl(l.phone ?? sale.phone, msg);
      else {
        await navigator.clipboard.writeText(msg);
        toast.show('Message copied');
      }
      await adminApi.markSaleSent(sale.id);
      refresh();
    } catch (e) {
      win?.close();
      toast.show(e instanceof Error ? e.message : 'Could not make the link');
    } finally {
      setBusy(false);
    }
  };

  const who = sale.name || sale.email || sale.phone || 'Unknown buyer';
  return (
    <div className={`sale-row is-${sale.status}`}>
      <div className="sale-main">
        <div className="sale-who">
          <b>{who}</b>
          <span className="dim">
            {[sale.name ? sale.email : null, sale.phone ? `+${sale.phone}` : null].filter(Boolean).join(' · ') || ' '}
          </span>
        </div>
        <div className="sale-what">
          <span className="num" style={{ fontWeight: 700 }}>{rupees(sale.amountPaise)}</span>
          <span className="dim">
            {sale.packageTitle ?? 'Package not known'} · {relativeTime(sale.createdAt)}
          </span>
        </div>
        <div className="sale-status">
          {sale.status === 'done' ? (
            <>
              <Chip tone="green">Access given</Chip>
              {sale.memberCreated ? <Chip>New account</Chip> : <Chip>Existing member</Chip>}
            </>
          ) : (
            <Chip tone="pink">Needs you</Chip>
          )}
        </div>
      </div>

      {sale.status === 'done' && (
        <div className="sale-actions">
          {sale.linkSentAt ? (
            <span className="dim">Sign-in link sent {relativeTime(sale.linkSentAt)}</span>
          ) : sale.memberCreated ? (
            <span className="dim">Send them their sign-in link:</span>
          ) : (
            /* No link for an existing account. The buyer types the email and
               phone on Razorpay's page, so anyone could pay with a member's
               email and their own WhatsApp number and be sent that member's
               sign-in link. Existing members already have a way in. */
            <span className="dim">Added to their existing account — they sign in as usual.</span>
          )}
          {sale.memberCreated && (
            <>
              <button type="button" className="btn btn-pink" disabled={busy} onClick={() => void send('whatsapp')}>
                {busy ? 'Making link…' : 'WhatsApp'}
              </button>
              <button type="button" className="btn btn-soft" disabled={busy} onClick={() => void send('copy')}>
                Copy message
              </button>
            </>
          )}
        </div>
      )}

      {sale.status !== 'done' && (
        <div className="sale-actions">
          <span className="sale-why">{sale.error}</span>
          {sale.status === 'needs_package' && (
            <>
              <select aria-label="Package they paid for" value={packageId} onChange={(e) => setPackageId(e.target.value)}>
                <option value="">Which package was this?</option>
                {packages.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} · {rupees(p.pricePaise)}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-pink" disabled={!packageId || resolve.isPending} onClick={() => resolve.mutate({ packageId })}>
                Give access
              </button>
            </>
          )}
          {sale.status === 'needs_email' && (
            <>
              <input type="email" aria-label="Buyer's email" placeholder="Their email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button type="button" className="btn btn-pink" disabled={!/\S+@\S+\.\S+/.test(email) || resolve.isPending} onClick={() => resolve.mutate({ email })}>
                Give access
              </button>
            </>
          )}
          {sale.status === 'needs_review' && (
            <button type="button" className="btn btn-pink" disabled={resolve.isPending} onClick={() => resolve.mutate({ acceptAmount: true })}>
              Give access anyway
            </button>
          )}
        </div>
      )}
      <ErrorNote error={resolve.error} />
    </div>
  );
}

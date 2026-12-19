import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { Plan, Subscription } from '../../lib/types';
import { formatCents } from '../../lib/types';
import { Badge, btnCls, btnGhostCls, Card, Spinner } from '../../components/ui';

export default function SubscriptionPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [stripeEnabled, setStripeEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      api<{ plans: Plan[]; stripeEnabled: boolean }>('/subscriptions/plans'),
      api<{ subscriptions: Subscription[] }>('/subscriptions'),
    ]);
    if (p.success && p.data) { setPlans(p.data.plans); setStripeEnabled(p.data.stripeEnabled); }
    if (s.success && s.data) setSubs(s.data.subscriptions);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const checkout = async (planId: string) => {
    setError(null);
    const res = await api<{ checkoutUrl: string }>('/subscriptions/checkout', {
      method: 'POST', body: JSON.stringify({ planId }),
    });
    if (res.success && res.data?.checkoutUrl) window.location.href = res.data.checkoutUrl;
    else setError(res.error?.message ?? 'Checkout failed');
  };

  const portal = async () => {
    const res = await api<{ portalUrl: string }>('/subscriptions/portal', { method: 'POST' });
    if (res.success && res.data?.portalUrl) window.location.href = res.data.portalUrl;
    else setError(res.error?.message ?? 'Portal unavailable');
  };

  const cancel = async (id: string) => {
    if (!confirm('Cancel subscription at period end?')) return;
    const res = await api(`/subscriptions/${id}/cancel`, { method: 'POST' });
    if (!res.success) setError(res.error?.message ?? 'Cancel failed');
    load();
  };

  if (loading) return <Spinner />;

  const activePlanIds = new Set(subs.filter((s) => ['ACTIVE', 'PAST_DUE'].includes(s.status)).map((s) => s.planId));

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <h2 className="text-lg font-semibold">Subscription</h2>
      {error && <p className="text-red-400 text-sm">{error}</p>}
      {!stripeEnabled && <p className="text-xs text-amber-300">Stripe is in mock mode.</p>}

      {subs.length > 0 && (
        <Card className="space-y-2">
          <h3 className="text-sm font-semibold">Current subscriptions</h3>
          {subs.map((s) => (
            <div key={s.id} className="flex items-center justify-between text-sm">
              <div className="flex items-center gap-2">
                <span>{s.planName ?? s.planId}</span>
                <Badge status={s.status} />
                {s.cancelAtPeriodEnd && <span className="text-xs text-amber-300">ends {s.currentPeriodEnd ? new Date(s.currentPeriodEnd).toLocaleDateString() : ''}</span>}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-400 text-xs">
                  {s.washesUsedThisPeriod}/{s.monthlyWashQuota ?? '?'} washes
                </span>
                {['ACTIVE', 'PAST_DUE'].includes(s.status) && !s.cancelAtPeriodEnd && (
                  <button onClick={() => cancel(s.id)} className={`${btnGhostCls} text-red-300`}>Cancel</button>
                )}
              </div>
            </div>
          ))}
          <button onClick={portal} className={`${btnGhostCls} mt-2`}>Manage in Stripe portal</button>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {plans.map((p) => {
          const owned = activePlanIds.has(p.id);
          return (
            <Card key={p.id} className="flex flex-col">
              <h3 className="font-semibold">{p.name}</h3>
              <p className="text-2xl font-bold mt-1">{formatCents(p.monthlyPriceCents)}<span className="text-sm text-slate-400 font-normal">/mo</span></p>
              <p className="text-sm text-slate-400 mt-1">{p.monthlyWashQuota} washes per month</p>
              <button
                className={`${btnCls} mt-4`} disabled={owned}
                onClick={() => checkout(p.id)}
              >
                {owned ? 'Subscribed' : 'Subscribe'}
              </button>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

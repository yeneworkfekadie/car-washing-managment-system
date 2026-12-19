import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { Analytics, Bay } from '../../lib/types';
import { formatCents } from '../../lib/types';
import { Badge, btnGhostCls, Card, Spinner } from '../../components/ui';

export default function DashboardPage() {
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [bays, setBays] = useState<Bay[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([api<Analytics>('/admin/analytics'), api<Bay[]>('/bays')]);
    if (a.success && a.data) setAnalytics(a.data);
    if (b.success && b.data) setBays(b.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const setBayStatus = async (bayId: string, status: string) => {
    const res = await api(`/bays/${bayId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
    if (!res.success) alert(res.error?.message ?? 'Update failed');
    load();
  };

  if (loading) return <Spinner />;
  if (!analytics) return <p className="text-red-400">Failed to load analytics (manager role required).</p>;

  const cards = [
    ['Bookings today', String(analytics.throughput.bookingsToday)],
    ['This week', String(analytics.throughput.bookingsThisWeek)],
    ['Washes completed (30d)', String(analytics.throughput.washesCompleted30d)],
    ['Avg turnaround', analytics.avgTurnaroundMinutes != null ? `${analytics.avgTurnaroundMinutes} min` : '—'],
    ['Revenue (30d)', formatCents(analytics.revenue.last30dCents)],
    ['MRR', formatCents(analytics.subscriptions.mrrCents)],
    ['Active subs', String(analytics.subscriptions.active)],
    ['Churn (30d)', `${(analytics.subscriptions.churnRate30d * 100).toFixed(1)}%`],
  ];

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Operations dashboard</h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {cards.map(([label, value]) => (
          <Card key={label}>
            <div className="text-xs text-slate-400">{label}</div>
            <div className="text-xl font-bold mt-1">{value}</div>
          </Card>
        ))}
      </div>

      <Card>
        <h3 className="text-sm font-semibold mb-3">Bays</h3>
        <div className="space-y-2">
          {bays.map((bay) => (
            <div key={bay.id} className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium">{bay.name}</span>
                <Badge status={bay.status} />
              </div>
              <div className="flex gap-1">
                {bay.status !== 'AVAILABLE' && (
                  <button onClick={() => setBayStatus(bay.id, 'AVAILABLE')} className={btnGhostCls}>Available</button>
                )}
                {bay.status !== 'OCCUPIED' && (
                  <button onClick={() => setBayStatus(bay.id, 'OCCUPIED')} className={btnGhostCls}>Occupied</button>
                )}
                {bay.status !== 'MAINTENANCE' && (
                  <button onClick={() => setBayStatus(bay.id, 'MAINTENANCE')} className={`${btnGhostCls} text-red-300`}>Maintenance</button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

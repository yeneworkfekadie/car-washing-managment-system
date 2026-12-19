import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { Booking, BookingDetail, Service, Vehicle } from '../../lib/types';
import { formatCents } from '../../lib/types';
import { Badge, btnGhostCls, Card, Spinner } from '../../components/ui';

const STATUS_FILTERS = ['ALL', 'CREATED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'EXPIRED'] as const;

export default function BookingsPage() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [details, setDetails] = useState<Record<string, BookingDetail>>({});
  const [services, setServices] = useState<Record<string, Service>>({});
  const [vehicles, setVehicles] = useState<Record<string, Vehicle>>({});
  const [filter, setFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [bRes, sRes, vRes] = await Promise.all([
      api<Booking[]>(`/bookings?limit=50${filter !== 'ALL' ? `&status=${filter}` : ''}`),
      api<Service[]>('/services'),
      api<Vehicle[]>('/vehicles'),
    ]);
    if (bRes.success && bRes.data) {
      const list = bRes.data;
      setBookings(list);
      const det: Record<string, BookingDetail> = {};
      await Promise.all(list.slice(0, 20).map(async (b) => {
        const d = await api<BookingDetail>(`/bookings/${b.id}`);
        if (d.success && d.data) det[b.id] = d.data;
      }));
      setDetails(det);
    } else {
      setError(bRes.error?.message ?? 'Failed to load bookings');
    }
    if (sRes.success && sRes.data) setServices(Object.fromEntries(sRes.data.map((s) => [s.id, s])));
    if (vRes.success && vRes.data) setVehicles(Object.fromEntries(vRes.data.map((v) => [v.id, v])));
    setLoading(false);
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  const cancel = async (id: string) => {
    if (!confirm('Cancel this booking? Refund rules apply (100% ≥2h before, 50% <2h).')) return;
    const res = await api(`/bookings/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Cancelled by customer' }),
    });
    if (!res.success) alert(res.error?.message ?? 'Cancel failed');
    load();
  };

  if (loading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold">My bookings</h2>
        <div className="flex gap-1 flex-wrap">
          {STATUS_FILTERS.map((s) => (
            <button key={s} onClick={() => setFilter(s)}
              className={`px-2 py-1 rounded text-xs ${filter === s ? 'bg-sky-600' : 'bg-slate-800 hover:bg-slate-700'}`}>
              {s.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-red-400 text-sm">{error}</p>}
      {bookings.length === 0 && <Card><p className="text-slate-400 text-sm">No bookings found.</p></Card>}
      {bookings.map((b) => {
        const d = details[b.id];
        const veh = vehicles[b.vehicleId];
        const svc = services[b.serviceId] ?? d?.service;
        const cancellable = ['CREATED', 'CONFIRMED', 'CHECKED_IN'].includes(b.status);
        return (
          <Card key={b.id} className="flex items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-medium">{svc?.name ?? 'Service'}</span>
                <Badge status={b.status} />
                {b.isWalkIn && <span className="text-xs text-slate-500">walk-in</span>}
              </div>
              <p className="text-sm text-slate-400 mt-1">
                {veh ? `${veh.licensePlate} · ${veh.sizeCategory}` : 'Vehicle'}
                {b.scheduledTime ? ` · ${new Date(b.scheduledTime).toLocaleString()}` : ' · ASAP (walk-in)'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {formatCents(b.totalAmountCents)}
                {b.holdExpiresAt && b.status === 'CREATED'
                  ? ` · hold expires ${new Date(b.holdExpiresAt).toLocaleTimeString()}` : ''}
                {d?.payment ? ` · payment ${String(d.payment.status)}` : ''}
              </p>
            </div>
            {cancellable && (
              <button onClick={() => cancel(b.id)} className={`${btnGhostCls} text-red-300 hover:bg-red-900/40`}>
                Cancel
              </button>
            )}
          </Card>
        );
      })}
    </div>
  );
}

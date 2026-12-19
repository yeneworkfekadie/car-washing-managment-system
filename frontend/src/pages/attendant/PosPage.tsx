import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useWebSocket, type WsEvent } from '../../lib/ws';
import { enqueueAction, flushQueue, pendingCount, type QueuedAction } from '../../lib/offline';
import type { Bay, Booking, BookingDetail, QueueItem, Service, Vehicle } from '../../lib/types';
import { formatCents } from '../../lib/types';
import { Badge, btnCls, btnGhostCls, Card, Field, inputCls, Spinner } from '../../components/ui';

/** Run a mutation; on network failure enqueue it for offline replay. */
async function mutate(path: string, method: string, body?: unknown): Promise<{ ok: boolean; queued?: boolean; error?: string }> {
  try {
    const res = await api(path, { method, body: body ? JSON.stringify(body) : undefined });
    if (res.success) return { ok: true };
    return { ok: false, error: res.error?.message ?? 'Request failed' };
  } catch {
    await enqueueAction(path, method, body);
    return { ok: false, queued: true };
  }
}

async function sendQueued(a: QueuedAction): Promise<boolean> {
  try {
    const res = await api(a.path, { method: a.method, body: a.body ? JSON.stringify(a.body) : undefined });
    return res.success;
  } catch {
    return false;
  }
}

const NEXT_ACTIONS: Record<string, { to: string; label: string }[]> = {
  CHECKED_IN: [{ to: 'IN_PROGRESS', label: 'Start wash' }],
  IN_PROGRESS: [{ to: 'COMPLETED', label: 'Complete' }],
  COMPLETED: [{ to: 'CLOSED', label: 'Close ticket' }],
};

export default function PosPage() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [bays, setBays] = useState<Bay[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [details, setDetails] = useState<Record<string, BookingDetail>>({});
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [showIntake, setShowIntake] = useState(false);
  const [loading, setLoading] = useState(true);
  const [intakeForm, setIntakeForm] = useState({ vehicleId: '', serviceId: '', notes: '' });
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const say = (msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };

  const refreshPending = useCallback(() => pendingCount().then(setPending).catch(() => {}), []);

  const load = useCallback(async () => {
    const [b, q, baysRes, s, v] = await Promise.all([
      api<Booking[]>('/bookings?limit=100'),
      api<QueueItem[]>('/operations/queue'),
      api<Bay[]>('/bays'),
      api<Service[]>('/services'),
      api<Vehicle[]>('/vehicles'),
    ]);
    if (b.success && b.data) setBookings(b.data);
    if (q.success && q.data) setQueue(q.data);
    if (baysRes.success && baysRes.data) setBays(baysRes.data);
    if (s.success && s.data) setServices(s.data);
    if (v.success && v.data) setVehicles(v.data);
    setLoading(false);
  }, []);

  useEffect(() => { load(); refreshPending(); }, [load, refreshPending]);

  // Live updates via WebSocket
  useWebSocket((e: WsEvent) => {
    if (['queue.updated', 'bay.status_changed', 'booking.status_changed', 'booking.reassigned'].includes(e.type)) {
      load();
    }
  });

  // Offline queue: flush when back online
  useEffect(() => {
    const onOnline = async () => {
      setOnline(true);
      const remaining = await flushQueue(sendQueued);
      setPending(remaining);
      if (remaining === 0) { say('Offline actions synced'); load(); }
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [load]);

  const transition = async (bookingId: string, status: string) => {
    const r = await mutate(`/bookings/${bookingId}/status`, 'PATCH', { status });
    if (r.ok) load();
    else if (r.queued) { say('Offline — action queued'); refreshPending(); }
    else say(r.error ?? 'Transition failed');
  };

  const setBayStatus = async (bayId: string, status: string) => {
    const r = await mutate(`/bays/${bayId}/status`, 'PATCH', { status });
    if (r.ok) load();
    else if (r.queued) { say('Offline — action queued'); refreshPending(); }
    else say(r.error ?? 'Bay update failed');
  };

  const intake = async () => {
    const r = await mutate('/operations/walk-ins', 'POST', {
      vehicleId: intakeForm.vehicleId,
      serviceId: intakeForm.serviceId,
      notes: intakeForm.notes || undefined,
    });
    if (r.ok) {
      setShowIntake(false);
      setIntakeForm({ vehicleId: '', serviceId: '', notes: '' });
      say('Walk-in checked in');
      load();
    } else if (r.queued) { say('Offline — intake queued'); setShowIntake(false); refreshPending(); }
    else say(r.error ?? 'Intake failed');
  };

  if (loading) return <Spinner />;

  const active = bookings.filter((b) => ['IN_PROGRESS', 'CONFIRMED'].includes(b.status));
  const done = bookings.filter((b) => ['COMPLETED', 'CLOSED'].includes(b.status))
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')).slice(0, 10);

  const bookingCard = (b: Booking) => {
    const veh = vehicles.find((v) => v.id === b.vehicleId);
    const svc = services.find((s) => s.id === b.serviceId);
    const q = queue.find((x) => x.bookingId === b.id);
    return (
      <Card key={b.id} className="mb-2">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium text-sm">{veh?.licensePlate ?? 'Vehicle'}</div>
            <div className="text-xs text-slate-400">{svc?.name ?? ''} · {formatCents(b.totalAmountCents)}</div>
            {q && <div className="text-xs text-sky-400">Queue #{q.position} · ~{q.estimatedWaitMinutes}min</div>}
            {b.notes && <div className="text-xs text-slate-500 mt-0.5">{b.notes}</div>}
          </div>
          <Badge status={b.status} />
        </div>
        <div className="flex gap-1 mt-2">
          {(NEXT_ACTIONS[b.status] ?? []).map((a) => (
            <button key={a.to} onClick={() => transition(b.id, a.to)} className={btnCls}>{a.label}</button>
          ))}
        </div>
      </Card>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-lg font-semibold">Wash floor</h2>
        <div className="flex items-center gap-2">
          <span className={`text-xs px-2 py-1 rounded ${online ? 'bg-emerald-900/50 text-emerald-300' : 'bg-red-900/50 text-red-300'}`}>
            {online ? 'Online' : 'Offline'}
          </span>
          {pending > 0 && (
            <span className="text-xs px-2 py-1 rounded bg-amber-900/50 text-amber-300">{pending} queued</span>
          )}
          <button onClick={() => setShowIntake(true)} className={btnCls}>+ Walk-in</button>
        </div>
      </div>

      {toast && <div className="bg-sky-900/50 border border-sky-700 text-sky-200 text-sm rounded px-3 py-2">{toast}</div>}

      {/* Bays strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {bays.map((bay) => (
          <Card key={bay.id} className="text-center">
            <div className="text-sm font-medium">{bay.name}</div>
            <Badge status={bay.status} />
            <div className="flex justify-center gap-1 mt-2">
              {bay.status === 'AVAILABLE' && (
                <button onClick={() => setBayStatus(bay.id, 'MAINTENANCE')} className={btnGhostCls}>Maintenance</button>
              )}
              {bay.status === 'MAINTENANCE' && (
                <button onClick={() => setBayStatus(bay.id, 'AVAILABLE')} className={btnGhostCls}>Reopen</button>
              )}
            </div>
          </Card>
        ))}
      </div>

      {/* 3-column Kanban */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-400 mb-2">Queue ({queue.length})</h3>
          {queue.map((q) => (
            <Card key={q.bookingId} className="mb-2">
              <div className="text-sm font-medium">#{q.position} · {q.licensePlate ?? 'Vehicle'}</div>
              <div className="text-xs text-slate-400">{q.serviceName} · ~{q.estimatedWaitMinutes}min wait</div>
            </Card>
          ))}
          {queue.length === 0 && <p className="text-xs text-slate-600">Queue empty</p>}
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-400 mb-2">In progress ({active.length})</h3>
          {active.map(bookingCard)}
          {active.length === 0 && <p className="text-xs text-slate-600">Nothing in progress</p>}
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-400 mb-2">Completed</h3>
          {done.map(bookingCard)}
          {done.length === 0 && <p className="text-xs text-slate-600">No completed tickets</p>}
        </div>
      </div>

      {/* Walk-in intake modal */}
      {showIntake && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={() => setShowIntake(false)}>
          <Card className="w-full max-w-sm space-y-3" >
            <div onClick={(e) => e.stopPropagation()}>
              <h3 className="font-semibold mb-3">Walk-in intake</h3>
              <Field label="Vehicle">
                <select className={inputCls} value={intakeForm.vehicleId}
                  onChange={(e) => setIntakeForm({ ...intakeForm, vehicleId: e.target.value })}>
                  <option value="">Select…</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>{v.licensePlate} · {v.sizeCategory}</option>
                  ))}
                </select>
              </Field>
              <div className="mt-3">
                <Field label="Service">
                  <select className={inputCls} value={intakeForm.serviceId}
                    onChange={(e) => setIntakeForm({ ...intakeForm, serviceId: e.target.value })}>
                    <option value="">Select…</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} — {formatCents(s.basePriceCents)}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="mt-3">
                <Field label="Notes">
                  <input className={inputCls} value={intakeForm.notes}
                    onChange={(e) => setIntakeForm({ ...intakeForm, notes: e.target.value })} />
                </Field>
              </div>
              <div className="flex gap-2 mt-4">
                <button onClick={intake} disabled={!intakeForm.vehicleId || !intakeForm.serviceId} className={btnCls}>Check in</button>
                <button onClick={() => setShowIntake(false)} className={btnGhostCls}>Cancel</button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

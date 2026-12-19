import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import type { AddOn, Booking, Service, Vehicle } from '../../lib/types';
import { formatCents } from '../../lib/types';
import { Badge, btnCls, Card, Field, inputCls, Spinner } from '../../components/ui';

const MULTIPLIER: Record<string, number> = { SEDAN: 1.0, SUV: 1.25, TRUCK_VAN: 1.5 };
const TAX_RATE = 0.08;

interface CreatedBooking {
  bookingId: string;
  status: string;
  totalAmountCents: number;
  holdExpiresAt: string;
  stripeCheckoutUrl: string;
  stripeEnabled: boolean;
}

export default function NewBookingPage({ onDone }: { onDone: () => void }) {
  const [services, setServices] = useState<Service[]>([]);
  const [addOns, setAddOns] = useState<AddOn[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [serviceId, setServiceId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [slot, setSlot] = useState('');
  const [selectedAddOns, setSelectedAddOns] = useState<Set<string>>(new Set());
  const [availability, setAvailability] = useState<{ availableBays?: number; totalBays?: number } | null>(null);
  const [result, setResult] = useState<CreatedBooking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const [s, a, v] = await Promise.all([
        api<Service[]>('/services'), api<AddOn[]>('/add-ons'), api<Vehicle[]>('/vehicles'),
      ]);
      if (s.success && s.data) setServices(s.data);
      if (a.success && a.data) setAddOns(a.data);
      if (v.success && v.data) {
        setVehicles(v.data);
        const primary = v.data.find((x) => x.isPrimary) ?? v.data[0];
        if (primary) setVehicleId(primary.id);
      }
      setLoading(false);
    })();
  }, []);

  const service = services.find((s) => s.id === serviceId);
  const vehicle = vehicles.find((v) => v.id === vehicleId);

  const subtotal = useMemo(() => {
    if (!service || !vehicle) return 0;
    const base = service.basePriceCents * (MULTIPLIER[vehicle.sizeCategory] ?? 1);
    const addons = addOns.filter((a) => selectedAddOns.has(a.id)).reduce((s, a) => s + a.priceCents, 0);
    return Math.round(base) + addons;
  }, [service, vehicle, addOns, selectedAddOns]);
  const total = Math.round(subtotal * (1 + TAX_RATE));

  useEffect(() => {
    if (!slot) { setAvailability(null); return; }
    const t = setTimeout(async () => {
      const res = await api<{ availableBays: number; totalBays: number }>(
        `/bookings/availability?slotTime=${encodeURIComponent(new Date(slot).toISOString())}`
      );
      if (res.success && res.data) setAvailability(res.data as { availableBays: number; totalBays: number });
    }, 400);
    return () => clearTimeout(t);
  }, [slot]);

  const toggleAddOn = (id: string) => {
    setSelectedAddOns((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    setBusy(true); setError(null);
    const res = await api<CreatedBooking>('/bookings', {
      method: 'POST',
      body: JSON.stringify({
        vehicleId, serviceId,
        addOnIds: [...selectedAddOns],
        slotTime: new Date(slot).toISOString(),
      }),
    });
    setBusy(false);
    if (res.success && res.data) setResult(res.data);
    else setError(res.error?.message ?? 'Booking failed');
  };

  if (loading) return <Spinner />;

  if (result) {
    return (
      <Card className="max-w-lg mx-auto space-y-4">
        <h2 className="text-lg font-semibold">Booking created</h2>
        <p className="text-sm text-slate-400">
          Status <Badge status={result.status} /> · Total {formatCents(result.totalAmountCents)} ·
          Hold expires {new Date(result.holdExpiresAt).toLocaleTimeString()}
        </p>
        {!result.stripeEnabled && (
          <p className="text-xs text-amber-300">Stripe is in mock mode — checkout URL is a local stub.</p>
        )}
        <div className="flex gap-2">
          <a href={result.stripeCheckoutUrl} className={btnCls}>Proceed to checkout</a>
          <button onClick={onDone} className="px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded text-sm">Done</button>
        </div>
      </Card>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <h2 className="text-lg font-semibold">New booking</h2>
      {error && <p className="text-red-400 text-sm">{error}</p>}

      <Card className="space-y-4">
        <Field label="Service">
          <select className={inputCls} value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">Select a service…</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>{s.name} — {formatCents(s.basePriceCents)} · {s.durationMinutes}min</option>
            ))}
          </select>
        </Field>

        <Field label="Vehicle">
          <select className={inputCls} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            {vehicles.length === 0 && <option value="">No vehicles — add one first</option>}
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.licensePlate} · {v.sizeCategory}{v.isPrimary ? ' (primary)' : ''}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Date & time">
          <input type="datetime-local" className={inputCls} value={slot} onChange={(e) => setSlot(e.target.value)} />
          {availability && (
            <p className="text-xs mt-1 text-slate-400">
              {availability.availableBays ?? '?'}/{availability.totalBays ?? '?'} bays free at this slot
            </p>
          )}
        </Field>
      </Card>

      <Card>
        <h3 className="text-sm font-semibold mb-2">Add-ons</h3>
        <div className="grid grid-cols-2 gap-2">
          {addOns.map((a) => (
            <button key={a.id} type="button" onClick={() => toggleAddOn(a.id)}
              className={`text-left px-3 py-2 rounded border text-sm transition ${
                selectedAddOns.has(a.id) ? 'border-sky-500 bg-sky-900/30' : 'border-slate-700 bg-slate-950 hover:border-slate-600'
              }`}>
              <div className="flex justify-between">
                <span>{a.name}</span>
                <span className="text-slate-400">+{formatCents(a.priceCents)}</span>
              </div>
              {a.durationMinutes ? <div className="text-xs text-slate-500">+{a.durationMinutes} min</div> : null}
            </button>
          ))}
        </div>
      </Card>

      <Card className="flex items-center justify-between">
        <div className="text-sm text-slate-400">
          {service && vehicle && (
            <span>{service.name} · {vehicle.sizeCategory} multiplier ×{MULTIPLIER[vehicle.sizeCategory]}</span>
          )}
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold">{formatCents(total)}</div>
          <div className="text-xs text-slate-500">incl. 8% tax</div>
        </div>
      </Card>

      <button
        className={`${btnCls} w-full py-3`}
        disabled={!serviceId || !vehicleId || !slot || busy || (availability?.availableBays ?? 1) === 0}
        onClick={submit}
      >
        {busy ? 'Reserving bay…' : 'Book & pay'}
      </button>
    </div>
  );
}

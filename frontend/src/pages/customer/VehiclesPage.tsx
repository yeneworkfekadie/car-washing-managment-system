import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { Vehicle, VehicleSize } from '../../lib/types';
import { Badge, btnCls, btnGhostCls, Card, Field, inputCls, Spinner } from '../../components/ui';

const SIZES: VehicleSize[] = ['SEDAN', 'SUV', 'TRUCK_VAN'];

const empty = { make: '', model: '', year: '', color: '', licensePlate: '', sizeCategory: 'SEDAN' as VehicleSize, isPrimary: false };

export default function VehiclesPage() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api<Vehicle[]>('/vehicles');
    if (res.success && res.data) setVehicles(res.data);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const body = {
      make: form.make || undefined,
      model: form.model || undefined,
      year: form.year ? Number(form.year) : undefined,
      color: form.color || undefined,
      licensePlate: form.licensePlate,
      sizeCategory: form.sizeCategory,
      isPrimary: form.isPrimary,
    };
    const res = editing
      ? await api(`/vehicles/${editing}`, { method: 'PATCH', body: JSON.stringify(body) })
      : await api('/vehicles', { method: 'POST', body: JSON.stringify(body) });
    if (!res.success) { setError(res.error?.message ?? 'Save failed'); return; }
    setForm(empty); setEditing(null); load();
  };

  const edit = (v: Vehicle) => {
    setEditing(v.id);
    setForm({
      make: v.make ?? '', model: v.model ?? '', year: v.year?.toString() ?? '',
      color: v.color ?? '', licensePlate: v.licensePlate,
      sizeCategory: v.sizeCategory, isPrimary: v.isPrimary,
    });
  };

  const remove = async (id: string) => {
    if (!confirm('Delete this vehicle?')) return;
    await api(`/vehicles/${id}`, { method: 'DELETE' });
    load();
  };

  if (loading) return <Spinner />;

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <h2 className="text-lg font-semibold">My vehicles</h2>
      {error && <p className="text-red-400 text-sm">{error}</p>}
      {vehicles.map((v) => (
        <Card key={v.id} className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-medium">{v.licensePlate}</span>
              <Badge status={v.sizeCategory} />
              {v.isPrimary && <span className="text-xs text-sky-400">primary</span>}
            </div>
            <p className="text-sm text-slate-400">
              {[v.year, v.make, v.model, v.color].filter(Boolean).join(' · ') || '—'}
            </p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => edit(v)} className={btnGhostCls}>Edit</button>
            <button onClick={() => remove(v.id)} className={`${btnGhostCls} text-red-300 hover:bg-red-900/40`}>Delete</button>
          </div>
        </Card>
      ))}

      <Card>
        <h3 className="text-sm font-semibold mb-3">{editing ? 'Edit vehicle' : 'Add vehicle'}</h3>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label="License plate *">
            <input className={inputCls} value={form.licensePlate} required
              onChange={(e) => setForm({ ...form, licensePlate: e.target.value })} placeholder="ABC-1234" />
          </Field>
          <Field label="Size category">
            <select className={inputCls} value={form.sizeCategory}
              onChange={(e) => setForm({ ...form, sizeCategory: e.target.value as VehicleSize })}>
              {SIZES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
            </select>
          </Field>
          <Field label="Make"><input className={inputCls} value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} /></Field>
          <Field label="Model"><input className={inputCls} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} /></Field>
          <Field label="Year"><input className={inputCls} type="number" value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} /></Field>
          <Field label="Color"><input className={inputCls} value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={form.isPrimary} onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })} />
            Primary vehicle
          </label>
          <div className="col-span-2 flex gap-2">
            <button type="submit" className={btnCls}>{editing ? 'Save changes' : 'Add vehicle'}</button>
            {editing && <button type="button" onClick={() => { setEditing(null); setForm(empty); }} className={btnGhostCls}>Cancel</button>}
          </div>
        </form>
      </Card>
    </div>
  );
}

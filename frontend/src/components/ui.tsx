import type { ReactNode } from 'react';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`bg-slate-900 border border-slate-800 rounded-xl p-4 ${className}`}>
      {children}
    </div>
  );
}

const STATUS_COLORS: Record<string, string> = {
  AVAILABLE: 'bg-emerald-900/50 text-emerald-300',
  OCCUPIED: 'bg-amber-900/50 text-amber-300',
  MAINTENANCE: 'bg-red-900/50 text-red-300',
  CREATED: 'bg-slate-700 text-slate-300',
  CONFIRMED: 'bg-sky-900/50 text-sky-300',
  CHECKED_IN: 'bg-indigo-900/50 text-indigo-300',
  IN_PROGRESS: 'bg-amber-900/50 text-amber-300',
  COMPLETED: 'bg-emerald-900/50 text-emerald-300',
  CLOSED: 'bg-slate-700 text-slate-400',
  CANCELLED: 'bg-red-900/50 text-red-300',
  NO_SHOW: 'bg-red-900/50 text-red-300',
  EXPIRED: 'bg-slate-700 text-slate-400',
  ACTIVE: 'bg-emerald-900/50 text-emerald-300',
  PAST_DUE: 'bg-amber-900/50 text-amber-300',
  UNPAID: 'bg-slate-700 text-slate-300',
};

export function Badge({ status }: { status: string }) {
  return (
    <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[status] ?? 'bg-slate-700 text-slate-300'}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function Spinner() {
  return <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-sky-400 mx-auto my-8" />;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs text-slate-400 mb-1">{label}</span>
      {children}
    </label>
  );
}

export const inputCls =
  'w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded text-sm focus:outline-none focus:border-sky-500';

export const btnCls =
  'px-4 py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 rounded text-sm font-medium transition';

export const btnGhostCls =
  'px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded text-xs transition';

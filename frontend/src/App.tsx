import { useState } from 'react';
import { AuthProvider, useAuth } from './lib/auth';
import Login from './pages/Login';
import BookingsPage from './pages/customer/BookingsPage';
import NewBookingPage from './pages/customer/NewBookingPage';
import VehiclesPage from './pages/customer/VehiclesPage';
import SubscriptionPage from './pages/customer/SubscriptionPage';
import PosPage from './pages/attendant/PosPage';
import DashboardPage from './pages/manager/DashboardPage';
import { Spinner } from './components/ui';
import type { UserRole } from './lib/types';

type View = 'bookings' | 'new' | 'vehicles' | 'subscription' | 'pos' | 'dashboard';

const NAV: Record<UserRole, { view: View; label: string }[]> = {
  CUSTOMER: [
    { view: 'bookings', label: 'My bookings' },
    { view: 'new', label: 'New booking' },
    { view: 'vehicles', label: 'Vehicles' },
    { view: 'subscription', label: 'Subscription' },
  ],
  ATTENDANT: [{ view: 'pos', label: 'Wash floor' }],
  MANAGER: [
    { view: 'dashboard', label: 'Dashboard' },
    { view: 'pos', label: 'Wash floor' },
  ],
  ADMIN: [
    { view: 'dashboard', label: 'Dashboard' },
    { view: 'pos', label: 'Wash floor' },
  ],
};

function Shell() {
  const { user, loading, logout } = useAuth();
  const [view, setView] = useState<View | null>(null);

  if (loading) {
    return <div className="min-h-screen bg-slate-950 flex items-center justify-center"><Spinner /></div>;
  }
  if (!user) return <Login />;

  const nav = NAV[user.role] ?? NAV.CUSTOMER;
  const active = view ?? nav[0].view;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 px-6 py-3 flex items-center justify-between sticky top-0 bg-slate-950/95 backdrop-blur z-40">
        <div className="flex items-center gap-6">
          <span className="font-bold tracking-tight">CWMS</span>
          <nav className="flex gap-1">
            {nav.map((n) => (
              <button
                key={n.view}
                onClick={() => setView(n.view)}
                className={`px-3 py-1.5 rounded text-sm ${active === n.view ? 'bg-sky-600' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'}`}
              >
                {n.label}
              </button>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-slate-400">
            {user.name} <span className="text-sky-400">({user.role})</span>
          </span>
          <button onClick={logout} className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded text-xs">
            Log out
          </button>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 py-6">
        {active === 'bookings' && <BookingsPage />}
        {active === 'new' && <NewBookingPage onDone={() => setView('bookings')} />}
        {active === 'vehicles' && <VehiclesPage />}
        {active === 'subscription' && <SubscriptionPage />}
        {active === 'pos' && <PosPage />}
        {active === 'dashboard' && <DashboardPage />}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

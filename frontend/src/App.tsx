import { useEffect, useState } from 'react';
import { api, setToken } from './lib/api';

interface Health {
  status: string;
  database: string;
  redis: string;
}

interface Session {
  accessToken: string;
  user: { id: string; name: string; email: string; role: string };
}

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState('customer@cwms.local');
  const [password, setPassword] = useState('password123');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/health')
      .then((r) => r.json())
      .then((env) => setHealth(env.data))
      .catch(() => setHealth(null));
  }, []);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await api<Session>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (res.success && res.data) {
      setToken(res.data.accessToken);
      setSession(res.data);
    } else {
      setError(res.error?.message ?? 'Login failed');
    }
  };

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' });
    setToken(null);
    setSession(null);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight">CWMS</h1>
        <div className="flex items-center gap-3 text-sm">
          {health && (
            <span
              className={`px-2 py-1 rounded ${
                health.status === 'ok' ? 'bg-emerald-900/50 text-emerald-300' : 'bg-red-900/50 text-red-300'
              }`}
            >
              API {health.status} · db {health.database} · redis {health.redis}
            </span>
          )}
          {session ? (
            <>
              <span className="text-slate-400">
                {session.user.name} <span className="text-sky-400">({session.user.role})</span>
              </span>
              <button onClick={logout} className="px-3 py-1.5 bg-slate-800 rounded hover:bg-slate-700">
                Log out
              </button>
            </>
          ) : null}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-10">
        {session ? (
          <section className="bg-slate-900 border border-slate-800 rounded-xl p-6">
            <h2 className="text-lg font-semibold mb-2">Signed in</h2>
            <p className="text-slate-400 text-sm">
              Role-gated portals (Customer booking, Attendant POS, Manager console) are built in
              Milestone 6. Your access token is stored and sent as a Bearer header.
            </p>
            <pre className="mt-4 text-xs bg-slate-950 rounded p-3 overflow-auto">
              {JSON.stringify({ sub: session.user.id, role: session.user.role }, null, 2)}
            </pre>
          </section>
        ) : (
          <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 max-w-sm mx-auto">
            <h2 className="text-lg font-semibold mb-4">Sign in</h2>
            <form onSubmit={login} className="space-y-3">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded"
                required
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded"
                required
              />
              {error && <p className="text-red-400 text-sm">{error}</p>}
              <button
                type="submit"
                className="w-full py-2 bg-sky-600 hover:bg-sky-500 rounded font-medium"
              >
                Sign in
              </button>
            </form>
            <p className="mt-4 text-xs text-slate-500">
              Demo: customer@cwms.local / password123
            </p>
          </section>
        )}
      </main>
    </div>
  );
}

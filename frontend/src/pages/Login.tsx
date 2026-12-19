import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { btnCls, Field, inputCls } from '../components/ui';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('customer@cwms.local');
  const [password, setPassword] = useState('password123');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await login(email, password);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-4">
      <form onSubmit={submit} className="bg-slate-900 border border-slate-800 rounded-xl p-8 w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">CWMS</h1>
          <p className="text-sm text-slate-400 mt-1">Car Wash Management System — sign in</p>
        </div>
        <Field label="Email">
          <input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="Password">
          <input type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {error && <p className="text-red-400 text-sm">{error}</p>}
        <button type="submit" disabled={busy} className={`${btnCls} w-full`}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="text-xs text-slate-500">
          Demo accounts (password <code>password123</code>): admin@, manager@, attendant@, customer@cwms.local
        </p>
      </form>
    </div>
  );
}

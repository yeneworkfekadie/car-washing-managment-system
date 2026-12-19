// Thin API client for /api/v1/* — attaches bearer token, refreshes on 401.
const TOKEN_KEY = 'cwms_access_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: { code: string; message: string; details?: unknown };
  meta?: { timestamp: string; requestId: string };
}

let refreshing: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) return false;
      const env = (await res.json()) as ApiEnvelope<{ accessToken: string }>;
      if (env.success && env.data?.accessToken) {
        setToken(env.data.accessToken);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      setTimeout(() => { refreshing = null; }, 0);
    }
  })();
  return refreshing;
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<ApiEnvelope<T>> {
  const doFetch = () => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>),
    };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(`/api/v1${path}`, { ...options, headers, credentials: 'include' });
  };

  let res = await doFetch();
  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (await tryRefresh()) res = await doFetch();
  }
  return res.json() as Promise<ApiEnvelope<T>>;
}

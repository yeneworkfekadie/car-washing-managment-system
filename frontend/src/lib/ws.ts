import { useEffect, useRef, useState } from 'react';
import { getToken } from './api';

export interface WsEvent {
  type: string;
  payload?: unknown;
}

/**
 * Authenticated WebSocket client for /ws?token=<jwt>.
 * Auto-reconnects with backoff; exposes last event + connection state.
 */
export function useWebSocket(onEvent?: (e: WsEvent) => void) {
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<WsEvent | null>(null);
  const cbRef = useRef(onEvent);
  cbRef.current = onEvent;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout>;

    const connect = () => {
      const token = getToken();
      if (!token || closed) return;
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
      ws.onopen = () => { setConnected(true); retry = 0; };
      ws.onmessage = (m) => {
        try {
          const e = JSON.parse(m.data as string) as WsEvent;
          setLastEvent(e);
          cbRef.current?.(e);
        } catch { /* ignore non-JSON frames */ }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) {
          const delay = Math.min(15000, 1000 * 2 ** retry++);
          timer = setTimeout(connect, delay);
        }
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, []);

  return { connected, lastEvent };
}

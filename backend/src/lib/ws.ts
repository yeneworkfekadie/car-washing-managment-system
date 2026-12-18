import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { Redis } from 'ioredis';
import { verifyAccessToken } from './jwt.js';
import { config } from '../config.js';

/**
 * Authenticated WebSocket broker.
 *  - Clients connect to wss://host/ws?token=<JWT>
 *  - Events are published on Redis channel 'cwms:events' so multiple API
 *    instances fan out to their local sockets.
 *  - 30s heartbeat ping; stale sockets are terminated.
 */

const CHANNEL = 'cwms:events';
const HEARTBEAT_MS = 30_000;

export interface WsEvent {
  type: string;
  payload: unknown;
  at: string;
}

let wss: WebSocketServer | null = null;
let subscriber: Redis | null = null;
let heartbeat: NodeJS.Timeout | null = null;
const clients = new Set<WebSocket>();

function redisConnection() {
  const url = new URL(config.redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: url.password || undefined,
    maxRetriesPerRequest: null as null,
  };
}

/** Publish an event to all connected clients (via Redis pub/sub). */
export async function broadcastEvent(type: string, payload: unknown): Promise<void> {
  const msg: WsEvent = { type, payload, at: new Date().toISOString() };
  const pub = new Redis(redisConnection());
  try {
    await pub.publish(CHANNEL, JSON.stringify(msg));
  } finally {
    pub.disconnect();
  }
}

export function attachWebSocketServer(httpServer: Server, path = '/ws') {
  if (wss) return;

  wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== path) {
      socket.destroy();
      return;
    }
    const token = url.searchParams.get('token');
    try {
      if (!token) throw new Error('missing token');
      verifyAccessToken(token);
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss!.handleUpgrade(req, socket, head, (ws) => {
      wss!.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
    ws.send(JSON.stringify({ type: 'connected', at: new Date().toISOString() }));
  });

  // Redis subscriber -> local fan-out
  subscriber = new Redis(redisConnection());
  subscriber.subscribe(CHANNEL).catch((err) => console.error('[ws] subscribe failed:', err.message));
  subscriber.on('message', (_channel, message) => {
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  });

  // 30s heartbeat
  heartbeat = setInterval(() => {
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.ping();
      else clients.delete(client);
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  console.log(`[ws] WebSocket server attached at ${path} (${clients.size} clients)`);
}

export async function closeWebSockets() {
  if (heartbeat) clearInterval(heartbeat);
  for (const c of clients) c.terminate();
  clients.clear();
  await subscriber?.quit().catch(() => {});
  wss?.close();
}

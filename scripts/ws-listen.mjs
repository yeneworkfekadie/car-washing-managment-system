// Dev helper: listen to CWMS WebSocket events for N seconds.
// Usage: node scripts/ws-listen.mjs <jwt> [seconds]
import WebSocket from 'ws';

const token = process.argv[2];
const seconds = Number(process.argv[3] ?? 10);
if (!token) {
  console.error('usage: node scripts/ws-listen.mjs <jwt> [seconds]');
  process.exit(1);
}

const ws = new WebSocket(`ws://localhost:4000/ws?token=${token}`);
ws.on('open', () => console.log('[ws] connected'));
ws.on('message', (data) => console.log('[ws] event:', data.toString()));
ws.on('close', () => { console.log('[ws] closed'); process.exit(0); });
ws.on('error', (err) => { console.error('[ws] error:', err.message); process.exit(1); });
ws.on('ping', () => console.log('[ws] ping'));
ws.on('pong', () => console.log('[ws] pong'));

setTimeout(() => { ws.close(); process.exit(0); }, seconds * 1000);

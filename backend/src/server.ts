import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { config } from './config.js';
import { pool } from './db.js';
import { redis } from './redis.js';
import { ok, errorHandler } from './lib/envelope.js';
import { authRoutes } from './routes/auth.js';
import { vehicleRoutes } from './routes/vehicles.js';
import { bookingRoutes } from './routes/bookings.js';
import { catalogRoutes } from './routes/catalog.js';
import { webhookRoutes } from './routes/webhooks.js';
import { bayRoutes } from './routes/bays.js';
import { operationsRoutes } from './routes/operations.js';
import { subscriptionRoutes } from './routes/subscriptions.js';
import { adminRoutes } from './routes/admin.js';
import { initWorkers, closeWorkers } from './workers/index.js';
import { attachWebSocketServer, closeWebSockets } from './lib/ws.js';

const app = Fastify({
  logger: { level: config.env === 'production' ? 'info' : 'debug' },
  genReqId: () => crypto.randomUUID(),
  trustProxy: true,
});

app.setErrorHandler(errorHandler);
await app.register(cookie);

app.get('/health', async (_req, reply) => {
  const checks: Record<string, string> = { status: 'ok' };
  try {
    await pool.query('SELECT 1');
    checks.database = 'up';
  } catch {
    checks.database = 'down';
  }
  try {
    await redis.connect().catch(() => {});
    checks.redis = (await redis.ping()) === 'PONG' ? 'up' : 'down';
  } catch {
    checks.redis = 'down';
  }
  const healthy = checks.database === 'up' && checks.redis === 'up';
  return ok(reply, checks, healthy ? 200 : 503);
});

await app.register(
  async (api) => {
    await api.register(authRoutes, { prefix: '/auth' });
    await api.register(vehicleRoutes, { prefix: '/vehicles' });
    await api.register(bookingRoutes, { prefix: '/bookings' });
    await api.register(bayRoutes, { prefix: '/bays' });
    await api.register(operationsRoutes, { prefix: '/operations' });
    await api.register(subscriptionRoutes, { prefix: '/subscriptions' });
    await api.register(adminRoutes, { prefix: '/admin' });
    await api.register(catalogRoutes); // /services, /add-ons
    // Stripe webhook needs raw body — encapsulated context with string parser
    await api.register(webhookRoutes, { prefix: '/webhooks' });
    // Later milestones: /checkout, /bays, /subscriptions, /admin/*, /ws
  },
  { prefix: '/api/v1' }
);

const start = async () => {
  try {
    await initWorkers();
    await app.listen({ port: config.port, host: '0.0.0.0' });
    attachWebSocketServer(app.server, '/ws');
    app.log.info(`CWMS API listening on http://localhost:${config.port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

const shutdown = async () => {
  await closeWebSockets().catch(() => {});
  await closeWorkers().catch(() => {});
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start();

export { app };

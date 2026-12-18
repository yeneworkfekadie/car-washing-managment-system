import Fastify from 'fastify';
import { config } from './config.js';
import { pool } from './db.js';
import { redis } from './redis.js';
import { ok, errorHandler } from './lib/envelope.js';

const app = Fastify({
  logger: { level: config.env === 'production' ? 'info' : 'debug' },
  genReqId: () => crypto.randomUUID(),
});

app.setErrorHandler(errorHandler);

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

// API routes are registered under /api/v1 (added in later milestones)

const start = async () => {
  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
    app.log.info(`CWMS API listening on http://localhost:${config.port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();

export { app };

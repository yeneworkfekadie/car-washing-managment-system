import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load repo-root .env for local dev
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing required env var: ${name}`);
  return v;
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  apiPublicUrl: process.env.API_PUBLIC_URL ?? 'http://localhost:4000',
  webPublicUrl: process.env.WEB_PUBLIC_URL ?? 'http://localhost:5173',
  databaseUrl: required('DATABASE_URL', 'postgres://cwms:cwms_dev_password@localhost:5434/cwms'),
  redisUrl: required('REDIS_URL', 'redis://localhost:6380'),
  jwtSecret: required('JWT_SECRET', 'dev-only-insecure-secret-change-me'),
  jwtAccessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 7),
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  taxRate: Number(process.env.TAX_RATE_BASIS_POINTS ?? 800) / 10000,
  twilio: {
    sid: process.env.TWILIO_ACCOUNT_SID ?? '',
    token: process.env.TWILIO_AUTH_TOKEN ?? '',
    from: process.env.TWILIO_FROM_NUMBER ?? '',
  },
  sendgrid: {
    apiKey: process.env.SENDGRID_API_KEY ?? '',
    from: process.env.SENDGRID_FROM_EMAIL ?? 'noreply@example.com',
  },
} as const;

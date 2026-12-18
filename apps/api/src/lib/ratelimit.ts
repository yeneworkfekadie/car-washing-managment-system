// Token-bucket rate limiter backed by Redis (atomic Lua script).
import type { FastifyReply, FastifyRequest } from 'fastify';
import { redis } from '../redis.js';
import { fail } from './envelope.js';

const LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_sec = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then
  tokens = capacity
  ts = now
end

tokens = math.min(capacity, tokens + (now - ts) * refill_per_sec)
ts = now

local allowed = 0
local retry_after = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry_after = math.ceil((1 - tokens) / refill_per_sec)
end

redis.call('HMSET', key, 'tokens', tokens, 'ts', ts)
redis.call('EXPIRE', key, ttl)
return {allowed, retry_after}
`;

export interface RateLimitOptions {
  name: string;
  limit: number; // requests per window
  windowSeconds?: number; // default 60
  keyBy?: 'ip' | 'user';
}

export function rateLimit(opts: RateLimitOptions) {
  const windowSeconds = opts.windowSeconds ?? 60;
  return async (request: FastifyRequest, reply: FastifyReply) => {
    await redis.connect().catch(() => {});
    const ip = request.ip;
    const key = `rl:${opts.name}:${opts.keyBy === 'user' ? (request.user?.sub ?? ip) : ip}`;
    const now = Date.now() / 1000;
    const result = (await redis.eval(LUA, 1, key, opts.limit, opts.limit / windowSeconds, now, windowSeconds * 2)) as [
      number,
      number,
    ];
    const [allowed, retryAfter] = result;
    reply.header('X-RateLimit-Limit', String(opts.limit));
    reply.header('X-RateLimit-Remaining', String(Math.max(0, allowed === 1 ? opts.limit - 1 : 0)));
    if (allowed !== 1) {
      reply.header('Retry-After', String(retryAfter));
      return fail(reply, 429, 'RATE_LIMIT_EXCEEDED', 'Too many requests', { retryAfter });
    }
  };
}

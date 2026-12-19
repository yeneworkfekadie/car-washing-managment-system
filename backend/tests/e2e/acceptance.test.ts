/**
 * E2E acceptance tests TC-01/02/03 against a running CWMS stack.
 *
 * Prerequisites:
 *   docker compose up -d && npm run db:migrate && npm run db:seed
 *   API listening on API_URL (default http://localhost:4000)
 *
 * Run: npm run test:e2e   (from repo root or backend workspace)
 */
import { describe, it, expect, beforeAll } from 'vitest';
import Stripe from 'stripe';

const API = process.env.API_URL ?? 'http://localhost:4000';
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_cwms_dev_secret';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code: string; message: string };
}

async function req<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {}
): Promise<{ status: number; env: Envelope<T>; retryAfter?: number }> {
  // Retry on 429 honoring Retry-After (rate limits are per-IP in dev).
  for (let attempt = 0; attempt < 12; attempt++) {
    const res = await fetch(`${API}/api/v1${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') ?? 7);
      await new Promise((r) => setTimeout(r, Math.min(wait, 15) * 1000));
      continue;
    }
    return {
      status: res.status,
      env: (await res.json()) as Envelope<T>,
      retryAfter: res.status === 429 ? Number(res.headers.get('retry-after') ?? 0) : undefined,
    };
  }
  throw new Error(`Rate limited persistently on ${path}`);
}

async function login(email: string): Promise<string> {
  const { env } = await req<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email, password: 'password123' },
  });
  if (!env.success || !env.data) throw new Error(`login failed for ${email}: ${env.error?.message}`);
  return env.data.accessToken;
}

// Per-run jitter (0–7.5h in 30-min steps) so reruns don't collide with
// bookings still inside their 15-min payment hold.
const RUN_JITTER = Math.floor(Math.random() * 16) * 30 * 60_000;

/**
 * Find a 30-min-aligned future slot with at least `minFree` bays available.
 * Probes the availability endpoint so stale CREATED bookings from earlier
 * runs can't cause spurious SLOT_CONFLICTs. extraHours biases the search
 * window so different tests don't share slots.
 */
async function findOpenSlot(minFree: number, extraHours = 0): Promise<{ slot: string; free: number }> {
  for (let h = 26 + extraHours; h < 26 + extraHours + 72; h += 2) {
    const base = Date.now() + h * 3600_000 + RUN_JITTER;
    const slot = new Date(Math.ceil(base / (30 * 60_000)) * 30 * 60_000).toISOString();
    const res = await req<{ availableBays: number; totalBays: number }>(
      `/bookings/availability?slotTime=${encodeURIComponent(slot)}`,
      { token: customerToken }
    );
    const d = res.env.data;
    if (d && d.totalBays > 0 && d.availableBays >= minFree) {
      return { slot, free: d.availableBays };
    }
  }
  throw new Error(`no slot with >=${minFree} free bays found`);
}

interface Service { id: string; name: string; basePriceCents: number }
interface AddOn { id: string; name: string; priceCents: number }
interface Vehicle { id: string; licensePlate: string; sizeCategory: string }
interface Booking { id: string; status: string; bayId: string | null; totalAmountCents: number | null }
interface Bay { id: string; name: string; status: string }

let customerToken = '';
let attendantToken = '';
let services: Service[] = [];
let addOns: AddOn[] = [];
let vehicles: Vehicle[] = [];
let operationalBayCount = 0;

async function svc(name: string): Promise<Service> {
  const s = services.find((x) => x.name === name);
  if (!s) throw new Error(`service ${name} not seeded`);
  return s;
}
async function addon(name: string): Promise<AddOn> {
  const a = addOns.find((x) => x.name === name);
  if (!a) throw new Error(`add-on ${name} not seeded`);
  return a;
}

beforeAll(async () => {
  // Sanity: API must be reachable
  const health = await fetch(`${API}/health`).then((r) => r.json()).catch(() => null);
  expect(health?.data?.database).toBe('up');

  customerToken = await login('customer@cwms.local');
  attendantToken = await login('attendant@cwms.local');

  const [s, a, v, bays] = await Promise.all([
    req<Service[]>('/services'),
    req<AddOn[]>('/add-ons'),
    req<Vehicle[]>('/vehicles', { token: customerToken }),
    req<Bay[]>('/bays', { token: attendantToken }),
  ]);
  services = s.env.data ?? [];
  addOns = a.env.data ?? [];
  vehicles = v.env.data ?? [];
  operationalBayCount = (bays.env.data ?? []).filter((b) => b.status !== 'MAINTENANCE').length;
  expect(services.length).toBeGreaterThan(0);
  expect(vehicles.length).toBeGreaterThan(0);
  expect(operationalBayCount).toBeGreaterThan(0);
});

describe('TC-01: concurrent booking — slot contention', () => {
  it('N parallel bookings for one slot succeed only up to free bay count', async () => {
    const service = await svc('Express Wash');
    // Require every operational bay free so the race outcome is deterministic
    const { slot: slotTime, free } = await findOpenSlot(operationalBayCount);
    const vehicleId = vehicles[0].id;
    const expectedCreated = Math.min(6, free);

    // 6 racers vs 4 bays
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        req<{ bookingId: string; bayId: string | null; stripeCheckoutUrl: string }>('/bookings', {
          method: 'POST',
          token: customerToken,
          body: { vehicleId, serviceId: service.id, addOnIds: [], slotTime },
        })
      )
    );

    const created = results.filter((r) => r.status === 201 && r.env.success);
    const conflicts = results.filter((r) => r.status === 409 || r.env.error?.code === 'SLOT_CONFLICT');

    expect(created.length + conflicts.length).toBe(6);
    expect(created.length).toBe(expectedCreated);
    expect(conflicts.length).toBe(6 - created.length);
    // Every created booking must hold a distinct bay
    const bayIds = created.map((r) => r.env.data!.bayId);
    expect(new Set(bayIds).size).toBe(created.length);
  }, 120_000);
});

describe('TC-02: pricing engine', () => {
  it('Deluxe + SUV + Ceramic Sealant + 8% tax = 8370 cents', async () => {
    // Ensure an SUV vehicle exists for the customer
    let suv = vehicles.find((v) => v.sizeCategory === 'SUV');
    if (!suv) {
      const res = await req<Vehicle>('/vehicles', {
        method: 'POST',
        token: customerToken,
        body: { licensePlate: `TST${Date.now().toString(36).toUpperCase().slice(-5)}`, sizeCategory: 'SUV' },
      });
      expect(res.env.success).toBe(true);
      suv = res.env.data!;
      vehicles.push(suv);
    }

    const deluxe = await svc('Deluxe Wash');
    const sealant = await addon('Ceramic Sealant');

    const res = await req<{
      bookingId: string; totalAmountCents: number; stripeCheckoutUrl: string;
    }>('/bookings', {
      method: 'POST',
      token: customerToken,
      body: {
        vehicleId: suv.id,
        serviceId: deluxe.id,
        addOnIds: [sealant.id],
        slotTime: (await findOpenSlot(1, 2)).slot,
      },
    });
    expect(res.status).toBe(201);
    expect(res.env.data!.totalAmountCents).toBe(8370);
  }, 60_000);
});

describe('TC-03: booking lifecycle', () => {
  it('create → webhook confirm → check-in → in-progress → completed → bay released', async () => {
    const express = await svc('Express Wash');
    // SEDAN ⇒ ×1.0 multiplier ⇒ 2000¢ + 8% tax = 2160¢
    let sedan = vehicles.find((v) => v.sizeCategory === 'SEDAN');
    if (!sedan) {
      const res = await req<Vehicle>('/vehicles', {
        method: 'POST',
        token: customerToken,
        body: { licensePlate: `SED${Date.now().toString(36).toUpperCase().slice(-5)}`, sizeCategory: 'SEDAN' },
      });
      expect(res.env.success).toBe(true);
      sedan = res.env.data!;
      vehicles.push(sedan);
    }
    const { slot: slotTime } = await findOpenSlot(1, 4);

    const created = await req<{
      bookingId: string; totalAmountCents: number; stripeCheckoutUrl: string;
    }>('/bookings', {
      method: 'POST',
      token: customerToken,
      body: { vehicleId: sedan.id, serviceId: express.id, addOnIds: [], slotTime },
    });
    expect(created.status).toBe(201);
    const bookingId = created.env.data!.bookingId;
    expect(created.env.data!.totalAmountCents).toBe(2160); // 2000 + 8%

    // Simulate Stripe checkout.session.completed (signed)
    const stripe = new Stripe('sk_test_dummy');
    const payload = JSON.stringify({
      id: `evt_tc03_${Date.now()}`,
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: `cs_tc03_${Date.now()}`,
          object: 'checkout.session',
          client_reference_id: bookingId,
          payment_intent: `pi_tc03_${Date.now()}`,
          amount_total: 2160,
          payment_status: 'paid',
        },
      },
    });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const hook = await fetch(`${API}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
      body: payload,
    });
    expect(hook.status).toBe(200);

    // Status progression as staff
    for (const status of ['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED']) {
      const r = await req(`/bookings/${bookingId}/status`, {
        method: 'PATCH',
        token: attendantToken,
        body: { status },
      });
      expect(r.env.success, `transition to ${status}: ${r.env.error?.message}`).toBe(true);
    }

    const detail = await req<Booking & { bayId: string | null }>(`/bookings/${bookingId}`, { token: customerToken });
    expect(detail.env.data!.status).toBe('COMPLETED');
    expect(detail.env.data!.bayId).toBeTruthy();

    // Bay must be released back to AVAILABLE
    const baysRes = await req<Bay[]>('/bays', { token: attendantToken });
    const bay = baysRes.env.data!.find((b) => b.id === detail.env.data!.bayId);
    expect(bay?.status).toBe('AVAILABLE');
  }, 90_000);
});

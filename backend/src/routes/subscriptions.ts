import type { FastifyInstance } from 'fastify';
import { subscriptionCheckoutSchema } from '@cwms/shared';
import { query } from '../db.js';
import { config } from '../config.js';
import { ok, fail } from '../lib/envelope.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../lib/validate.js';
import { rateLimit } from '../lib/ratelimit.js';
import { getPlan, SUBSCRIPTION_PLANS } from '../lib/plans.js';
import {
  createSubscriptionCheckoutSession,
  createBillingPortalSession,
  cancelStripeSubscription,
  ensureStripeCustomer,
  stripeEnabled,
} from '../lib/stripe.js';
import { auditLog } from '../lib/audit.js';

interface SubscriptionRow {
  id: string;
  user_id: string;
  vehicle_id: string | null;
  plan_id: string | null;
  status: string;
  monthly_wash_quota: number | null;
  washes_used_this_period: number;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  created_at: Date;
}

const SUB_COLS = `id, user_id, vehicle_id, plan_id, status, monthly_wash_quota,
  washes_used_this_period, current_period_end, cancel_at_period_end, created_at`;

function toDto(row: SubscriptionRow) {
  const plan = row.plan_id ? getPlan(row.plan_id) : null;
  return {
    id: row.id,
    userId: row.user_id,
    vehicleId: row.vehicle_id,
    planId: row.plan_id,
    status: row.status,
    monthlyWashQuota: row.monthly_wash_quota,
    washesUsedThisPeriod: row.washes_used_this_period,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    createdAt: row.created_at,
    planName: plan?.name ?? null,
    monthlyPriceCents: plan?.monthlyPriceCents ?? null,
  };
}

export async function subscriptionRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);
  app.addHook('preHandler', rateLimit({ name: 'subscriptions', limit: 20, windowSeconds: 60, keyBy: 'ip' }));

  /** GET /plans — subscription plan catalog. */
  app.get('/plans', async (_request, reply) => {
    return ok(reply, { plans: SUBSCRIPTION_PLANS, stripeEnabled });
  });

  /** POST /checkout — start Stripe subscription checkout. */
  app.post('/checkout', { preValidation: validateBody(subscriptionCheckoutSchema) }, async (request, reply) => {
    const user = request.user!;
    const { planId, vehicleId } = request.body as { planId: string; vehicleId?: string };
    const plan = getPlan(planId);
    if (!plan) return fail(reply, 400, 'VALIDATION_ERROR', `Unknown plan: ${planId}`);

    if (vehicleId) {
      const { rows } = await query<{ id: string }>(
        `SELECT id FROM vehicles WHERE id = $1 AND user_id = $2`,
        [vehicleId, user.sub]
      );
      if (!rows[0]) return fail(reply, 404, 'NOT_FOUND', 'Vehicle not found');
    }

    // Block duplicate active subscriptions for the same plan
    const { rows: existing } = await query<{ id: string }>(
      `SELECT id FROM subscriptions
       WHERE user_id = $1 AND plan_id = $2 AND status IN ('ACTIVE','PAST_DUE')`,
      [user.sub, planId]
    );
    if (existing[0]) {
      return fail(reply, 409, 'SUBSCRIPTION_EXISTS', 'An active subscription for this plan already exists');
    }

    const customerId = await ensureStripeCustomer(user.sub, user.email);
    await query(
      `UPDATE users SET stripe_customer_id = $2 WHERE id = $1 AND stripe_customer_id IS NULL`,
      [user.sub, customerId]
    );

    const session = await createSubscriptionCheckoutSession({
      userId: user.sub,
      vehicleId: vehicleId ?? null,
      planId: plan.id,
      customerEmail: user.email,
      amountCents: plan.monthlyPriceCents,
      planName: plan.name,
      successUrl: `${config.webPublicUrl}/account/subscription?status=success`,
      cancelUrl: `${config.webPublicUrl}/account/subscription?status=cancelled`,
    });

    return ok(reply, { checkoutUrl: session.url, sessionId: session.id, planId: plan.id }, 201);
  });

  /** GET / — list my subscriptions. */
  app.get('/', async (request, reply) => {
    const { rows } = await query<SubscriptionRow>(
      `SELECT ${SUB_COLS} FROM subscriptions WHERE user_id = $1 ORDER BY created_at DESC`,
      [request.user!.sub]
    );
    return ok(reply, { subscriptions: rows.map(toDto) });
  });

  /** POST /portal — Stripe Customer Portal session. */
  app.post('/portal', async (request, reply) => {
    const user = request.user!;
    const { rows } = await query<{ stripe_customer_id: string | null }>(
      `SELECT stripe_customer_id FROM users WHERE id = $1`,
      [user.sub]
    );
    let customerId = rows[0]?.stripe_customer_id;
    if (!customerId) {
      customerId = await ensureStripeCustomer(user.sub, user.email);
      await query(`UPDATE users SET stripe_customer_id = $2 WHERE id = $1`, [user.sub, customerId]);
    }
    const portalUrl = await createBillingPortalSession(customerId);
    return ok(reply, { portalUrl });
  });

  /** POST /:id/cancel — cancel at period end. */
  app.post('/:id/cancel', async (request, reply) => {
    const user = request.user!;
    const { id } = request.params as { id: string };
    const { rows } = await query<SubscriptionRow & { stripe_subscription_id: string | null }>(
      `SELECT ${SUB_COLS}, stripe_subscription_id FROM subscriptions WHERE id = $1 AND user_id = $2`,
      [id, user.sub]
    );
    const sub = rows[0];
    if (!sub) return fail(reply, 404, 'NOT_FOUND', 'Subscription not found');
    if (sub.status === 'CANCELED') return ok(reply, { subscription: toDto(sub) });

    if (sub.stripe_subscription_id) {
      await cancelStripeSubscription(sub.stripe_subscription_id);
    }
    const { rows: updated } = await query<SubscriptionRow>(
      `UPDATE subscriptions SET cancel_at_period_end = true, status = 'CANCELED'
       WHERE id = $1 RETURNING ${SUB_COLS}`,
      [id]
    );
    await auditLog({
      actorUserId: user.sub,
      action: 'SUBSCRIPTION_CANCEL',
      entityType: 'subscription',
      entityId: id,
      ipAddress: request.ip,
      changes: { planId: sub.plan_id },
    });
    return ok(reply, { subscription: toDto(updated[0]) });
  });
}

import type { FastifyInstance } from 'fastify';
import type Stripe from 'stripe';
import { withTransaction, query } from '../db.js';
import { ok, fail } from '../lib/envelope.js';
import { constructWebhookEvent } from '../lib/stripe.js';
import { scheduleNoShowCheck } from '../workers/index.js';
import { enqueueEmail, enqueueSms } from '../workers/notifications.js';
import { auditLog } from '../lib/audit.js';

/**
 * POST /api/v1/webhooks/stripe — raw-body HMAC verification + DB-level
 * idempotency via processed_webhook_events (PK conflict => 200, no side effects).
 * Registered in its own encapsulated context so the JSON parser returns the
 * raw string for signature verification.
 */
export async function webhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    done(null, body);
  });

  app.post('/stripe', async (request, reply) => {
    const rawBody = request.body as string;
    const signature = request.headers['stripe-signature'] as string | undefined;

    let event: Stripe.Event;
    try {
      event = constructWebhookEvent(rawBody, signature);
    } catch (err) {
      const e = err as { code?: string; message?: string };
      return fail(reply, 400, e.code ?? 'WEBHOOK_SIGNATURE_INVALID', e.message ?? 'Invalid webhook');
    }

    const result = await withTransaction(async (client) => {
      // Idempotency: first writer wins; duplicates return early with zero side effects
      const ins = await client.query(
        `INSERT INTO processed_webhook_events (event_id, event_type) VALUES ($1, $2)
         ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
        [event.id, event.type]
      );
      if (ins.rows.length === 0) return { duplicate: true as const };

      switch (event.type) {
        case 'checkout.session.completed':
          return handleCheckoutCompleted(client, event.data.object as Stripe.Checkout.Session);
        case 'checkout.session.expired':
          return handleCheckoutExpired(client, event.data.object as Stripe.Checkout.Session);
        case 'payment_intent.payment_failed':
          return handlePaymentFailed(client, event.data.object as Stripe.PaymentIntent);
        case 'charge.refunded':
          return handleChargeRefunded(client, event.data.object as Stripe.Charge);
        case 'charge.dispute.created':
          return handleDispute(client, event.data.object as Stripe.Dispute);
        default:
          // invoice.*, customer.subscription.* handled in Milestone 5
          return { handled: false as const, type: event.type };
      }
    });

    if ('duplicate' in result && result.duplicate) {
      return ok(reply, { received: true, duplicate: true });
    }
    return ok(reply, { received: true, ...result });
  });
}

async function handleCheckoutCompleted(
  client: import('pg').PoolClient,
  session: Stripe.Checkout.Session
) {
  const bookingId = session.client_reference_id;
  if (!bookingId) return { handled: false, reason: 'no client_reference_id' };

  const { rows } = await client.query<{ id: string; status: string; scheduled_time: Date | null }>(
    `UPDATE bookings SET status = 'CONFIRMED'
     WHERE id = $1 AND status = 'CREATED'
     RETURNING id, status, scheduled_time`,
    [bookingId]
  );
  const booking = rows[0];
  if (!booking) return { handled: false, reason: 'booking not in CREATED state' };

  const paymentIntentId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent?.id ?? null;

  await client.query(
    `UPDATE payments
     SET stripe_checkout_session_id = $2, stripe_payment_intent_id = $3,
         status = 'PAID', amount_cents = COALESCE($4, amount_cents)
     WHERE booking_id = $1`,
    [bookingId, session.id, paymentIntentId, session.amount_total ?? null]
  );

  await auditLog(
    {
      action: 'BOOKING_CONFIRMED',
      entityType: 'booking',
      entityId: bookingId,
      changes: { stripeSessionId: session.id, paymentIntentId },
    },
    client
  );

  // Post-commit side effects: no-show check + customer notification
  if (booking.scheduled_time) {
    setImmediate(() => scheduleNoShowCheck(bookingId, booking.scheduled_time!).catch(() => {}));
  }
  setImmediate(async () => {
    try {
      const { rows } = await query<{ email: string; name: string; phone: string | null; service_name: string }>(
        `SELECT u.email, u.name, u.phone, s.name AS service_name
         FROM bookings b
         JOIN users u ON u.id = b.user_id
         JOIN services s ON s.id = b.service_id
         WHERE b.id = $1`,
        [bookingId]
      );
      const c = rows[0];
      if (!c) return;
      const when = booking.scheduled_time
        ? new Date(booking.scheduled_time).toUTCString()
        : 'walk-in';
      const text = `Hi ${c.name}, your ${c.service_name} booking is confirmed for ${when}. See you soon!`;
      await enqueueEmail(c.email, 'Booking confirmed — CWMS', text);
      if (c.phone) await enqueueSms(c.phone, text);
    } catch (err) {
      console.error('[webhook] notification enqueue failed:', (err as Error).message);
    }
  });
  return { handled: true, bookingId };
}

async function handleCheckoutExpired(
  client: import('pg').PoolClient,
  session: Stripe.Checkout.Session
) {
  const bookingId = session.client_reference_id;
  if (!bookingId) return { handled: false };
  const { rowCount } = await client.query(
    `UPDATE bookings SET status = 'EXPIRED' WHERE id = $1 AND status = 'CREATED'`,
    [bookingId]
  );
  return { handled: (rowCount ?? 0) > 0, bookingId };
}

async function handlePaymentFailed(
  client: import('pg').PoolClient,
  pi: Stripe.PaymentIntent
) {
  const failureCode = pi.last_payment_error?.code ?? null;
  const { rowCount } = await client.query(
    `UPDATE payments SET status = 'PAYMENT_FAILED', failure_code = $2
     WHERE stripe_payment_intent_id = $1`,
    [pi.id, failureCode]
  );
  return { handled: (rowCount ?? 0) > 0, paymentIntentId: pi.id };
}

async function handleChargeRefunded(client: import('pg').PoolClient, charge: Stripe.Charge) {
  const piId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!piId) return { handled: false };
  const amountRefunded = charge.amount_refunded ?? 0;
  const { rows } = await client.query<{ amount_cents: number }>(
    `SELECT amount_cents FROM payments WHERE stripe_payment_intent_id = $1`,
    [piId]
  );
  const payment = rows[0];
  if (!payment) return { handled: false };
  const status = amountRefunded >= payment.amount_cents ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
  await client.query(
    `UPDATE payments SET refund_amount_cents = $2, status = $3 WHERE stripe_payment_intent_id = $1`,
    [piId, amountRefunded, status]
  );
  return { handled: true, paymentIntentId: piId, refundAmountCents: amountRefunded };
}

async function handleDispute(client: import('pg').PoolClient, dispute: Stripe.Dispute) {
  await auditLog(
    {
      action: 'STRIPE_DISPUTE_CREATED',
      entityType: 'payment',
      entityId: dispute.id,
      changes: { dispute, charge: dispute.charge },
    },
    client
  );
  return { handled: true, disputeId: dispute.id };
}

import Stripe from 'stripe';
import { config } from '../config.js';

/**
 * Stripe wrapper. When STRIPE_SECRET_KEY is absent we run in mock mode:
 * checkout sessions return a local mock URL and webhooks accept unsigned
 * JSON (dev only). Set STRIPE_WEBHOOK_SECRET to exercise real HMAC
 * verification — tests can sign payloads with the SDK's test helper.
 */

const isPlaceholder = (v: string) => !v || v.includes('xxx');
export const stripeEnabled = !isPlaceholder(config.stripeSecretKey);
export const webhookVerificationEnabled = !isPlaceholder(config.stripeWebhookSecret);

export const stripe = stripeEnabled ? new Stripe(config.stripeSecretKey) : null;
// Separate client for webhook HMAC verification — constructEvent is local
// and needs no valid API key.
const webhookStripe = webhookVerificationEnabled ? new Stripe('sk_test_webhook_only') : null;

export class WebhookSignatureError extends Error {
  code = 'WEBHOOK_SIGNATURE_INVALID';
  statusCode = 400;
}

export interface CheckoutSessionParams {
  bookingId: string;
  userId: string;
  vehicleId: string;
  customerEmail: string;
  amountCents: number;
  description: string;
  lineItems: { name: string; unitAmountCents: number; quantity?: number }[];
  allowPromotionCodes?: boolean;
}

export interface CheckoutSessionResult {
  id: string;
  url: string;
}

export async function createBookingCheckoutSession(
  p: CheckoutSessionParams
): Promise<CheckoutSessionResult> {
  if (!stripe) {
    const id = `cs_mock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const url = `${config.webPublicUrl}/checkout/mock?session_id=${id}&booking_id=${p.bookingId}`;
    return { id, url };
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: p.customerEmail,
    client_reference_id: p.bookingId,
    metadata: { booking_id: p.bookingId, user_id: p.userId, vehicle_id: p.vehicleId },
    allow_promotion_codes: p.allowPromotionCodes ?? true,
    line_items: p.lineItems.map((li) => ({
      quantity: li.quantity ?? 1,
      price_data: {
        currency: 'usd',
        unit_amount: li.unitAmountCents,
        product_data: { name: li.name },
      },
    })),
    success_url: `${config.webPublicUrl}/booking/${p.bookingId}?status=success`,
    cancel_url: `${config.webPublicUrl}/booking/${p.bookingId}?status=cancelled`,
  });
  return { id: session.id, url: session.url ?? '' };
}

/** Verify + parse a webhook payload. Throws WebhookSignatureError on bad sig. */
export function constructWebhookEvent(
  rawBody: string,
  signature: string | undefined
): Stripe.Event {
  if (webhookVerificationEnabled && webhookStripe) {
    if (!signature) throw new WebhookSignatureError('Missing Stripe-Signature header');
    try {
      return webhookStripe.webhooks.constructEvent(rawBody, signature, config.stripeWebhookSecret);
    } catch {
      throw new WebhookSignatureError('Webhook signature verification failed');
    }
  }
  // Dev/mock mode: no signature to verify
  try {
    return JSON.parse(rawBody) as Stripe.Event;
  } catch {
    throw new WebhookSignatureError('Invalid webhook payload');
  }
}

export async function createRefund(params: {
  paymentIntentId: string;
  amountCents?: number;
  reason?: string;
}): Promise<{ id: string; amountCents: number }> {
  if (!stripe) {
    return { id: `re_mock_${Date.now().toString(36)}`, amountCents: params.amountCents ?? 0 };
  }
  const refund = await stripe.refunds.create({
    payment_intent: params.paymentIntentId,
    amount: params.amountCents,
    reason: 'requested_by_customer',
  });
  return { id: refund.id, amountCents: refund.amount ?? 0 };
}

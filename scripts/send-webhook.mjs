// Dev helper: send a signed Stripe webhook event to the local API.
// Usage: node scripts/send-webhook.mjs <eventType> <bookingId> [sessionId]
import Stripe from 'stripe';

const stripe = new Stripe('sk_test_dummy');
const [,, eventType = 'checkout.session.completed', bookingId, sessionId = 'cs_mock_test'] = process.argv;

const event = {
  id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  object: 'event',
  type: eventType,
  data: {
    object: {
      id: sessionId,
      object: 'checkout.session',
      client_reference_id: bookingId,
      payment_intent: `pi_${Date.now()}`,
      amount_total: 2160,
      payment_status: 'paid',
    },
  },
};

const payload = JSON.stringify(event);
const signature = stripe.webhooks.generateTestHeaderString({
  payload,
  secret: process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_cwms_dev_secret',
});

const res = await fetch('http://localhost:4000/api/v1/webhooks/stripe', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
  body: payload,
});
console.log(res.status, await res.text());

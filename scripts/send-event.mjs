// Dev helper: send an arbitrary signed Stripe webhook event to the local API.
// Usage: node scripts/send-event.mjs <path-to-event.json>
// The JSON file must contain { "type": "...", "data": { "object": {...} } }.
// Optional top-level "id" is honored; one is generated otherwise.
import { readFileSync } from 'node:fs';
import Stripe from 'stripe';

const stripe = new Stripe('sk_test_dummy');
const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/send-event.mjs <event.json>');
  process.exit(1);
}

const partial = JSON.parse(readFileSync(file, 'utf8'));
const event = {
  id: partial.id ?? `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  object: 'event',
  livemode: false,
  ...partial,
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

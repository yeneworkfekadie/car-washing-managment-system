# Car Wash Management System (CWMS)

An enterprise-grade, web-based **Car Wash Management System** engineered for conflict-free online scheduling, PCI-DSS SAQ A payment & subscription orchestration via Stripe, and real-time on-site wash bay operations.

### Key Capabilities
- **Atomic Slot Booking:** PostgreSQL advisory locks + 15-minute checkout holds prevent double-booking under high concurrency.
- **Dynamic Pricing Engine:** Integer-cent pricing with vehicle category multipliers (`Sedan`, `SUV`, `Truck/Van`), add-ons, promo codes, and tax calculation.
- **Stripe Payments & Memberships:** Hosted Stripe Checkout, idempotent webhook processing, automated dunning recovery, and Stripe Customer Portal.
- **Real-Time Attendant POS:** WebSocket-synced 3-column Kanban board (`Waiting`, `In Progress`, `Ready for Pickup`) with IndexedDB offline resilience and walk-in FIFO wait estimation.
- **Automated Operations:** BullMQ background workers for abandoned-hold expiration, no-show grace-period enforcement, and SMS/email notifications.

-- CWMS initial schema (SRS-CWMS-2026-V2.0) — migration 001
BEGIN;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'CUSTOMER'
        CHECK (role IN ('CUSTOMER','ATTENDANT','MANAGER','ADMIN')),
    phone VARCHAR(30),
    verified BOOLEAN NOT NULL DEFAULT false,
    verification_code_hash VARCHAR(255),
    verification_expires_at TIMESTAMPTZ,
    stripe_customer_id VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(255) UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS vehicles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    make VARCHAR(50),
    model VARCHAR(50),
    year INT,
    color VARCHAR(30),
    license_plate VARCHAR(20) NOT NULL,
    size_category VARCHAR(20) NOT NULL
        CHECK (size_category IN ('SEDAN','SUV','TRUCK_VAN')),
    is_primary BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vehicles_user_id ON vehicles(user_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_license_plate ON vehicles(license_plate);

-- Enforce unique active plates across accounts
CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicles_active_plate
    ON vehicles(upper(regexp_replace(license_plate, '[^A-Za-z0-9]', '', 'g')));

-- Max 10 vehicles per customer
CREATE OR REPLACE FUNCTION enforce_vehicle_limit() RETURNS TRIGGER AS $$
BEGIN
    IF (SELECT COUNT(*) FROM vehicles WHERE user_id = NEW.user_id) >= 10 THEN
        RAISE EXCEPTION 'VEHICLE_LIMIT_EXCEEDED';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_vehicle_limit ON vehicles;
CREATE TRIGGER trg_vehicle_limit
    BEFORE INSERT ON vehicles
    FOR EACH ROW EXECUTE FUNCTION enforce_vehicle_limit();

CREATE TABLE IF NOT EXISTS services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    description TEXT,
    base_price_cents INT NOT NULL CHECK (base_price_cents >= 0),
    duration_minutes INT NOT NULL CHECK (duration_minutes > 0),
    stripe_product_id VARCHAR(100) UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS add_ons (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    price_cents INT NOT NULL CHECK (price_cents >= 0),
    duration_minutes INT NOT NULL DEFAULT 0,
    stripe_product_id VARCHAR(100) UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bays (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bay_number INT UNIQUE NOT NULL,
    name VARCHAR(50),
    status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE'
        CHECK (status IN ('AVAILABLE','OCCUPIED','MAINTENANCE')),
    current_booking_id UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    vehicle_id UUID NOT NULL REFERENCES vehicles(id),
    service_id UUID NOT NULL REFERENCES services(id),
    bay_id UUID REFERENCES bays(id),
    status VARCHAR(20) NOT NULL DEFAULT 'CREATED'
        CHECK (status IN ('CREATED','CONFIRMED','CHECKED_IN','IN_PROGRESS',
                          'COMPLETED','CLOSED','CANCELLED','NO_SHOW','EXPIRED')),
    scheduled_time TIMESTAMPTZ,
    hold_expires_at TIMESTAMPTZ,
    is_walk_in BOOLEAN NOT NULL DEFAULT false,
    staging_stall_id VARCHAR(30),
    total_amount_cents INT CHECK (total_amount_cents >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bookings_bay_time_status
    ON bookings(bay_id, scheduled_time, status);
CREATE INDEX IF NOT EXISTS idx_bookings_hold_expires
    ON bookings(hold_expires_at) WHERE status = 'CREATED';
CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings(user_id);

CREATE TABLE IF NOT EXISTS booking_add_ons (
    booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    add_on_id UUID NOT NULL REFERENCES add_ons(id),
    price_at_booking_cents INT NOT NULL,
    PRIMARY KEY (booking_id, add_on_id)
);

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES bookings(id),
    stripe_checkout_session_id VARCHAR(255),
    stripe_payment_intent_id VARCHAR(255) UNIQUE,
    amount_cents INT NOT NULL CHECK (amount_cents > 0),
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    status VARCHAR(30) NOT NULL,
    refund_amount_cents INT NOT NULL DEFAULT 0,
    failure_code VARCHAR(100),
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_payment_intent
    ON payments(stripe_payment_intent_id);
CREATE INDEX IF NOT EXISTS idx_payments_booking_id ON payments(booking_id);

CREATE TABLE IF NOT EXISTS subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    vehicle_id UUID REFERENCES vehicles(id),
    stripe_customer_id VARCHAR(255),
    stripe_subscription_id VARCHAR(255) UNIQUE,
    plan_id VARCHAR(100),
    status VARCHAR(30) NOT NULL
        CHECK (status IN ('ACTIVE','PAST_DUE','CANCELED','UNPAID')),
    monthly_wash_quota INT,
    washes_used_this_period INT NOT NULL DEFAULT 0,
    current_period_end TIMESTAMPTZ,
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_stripe_sub
    ON subscriptions(stripe_subscription_id);

CREATE TABLE IF NOT EXISTS processed_webhook_events (
    event_id VARCHAR(255) PRIMARY KEY,
    event_type VARCHAR(100),
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_user_id UUID REFERENCES users(id),
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(50),
    entity_id UUID,
    ip_address VARCHAR(45),
    changes_json JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
    ON audit_logs(action, created_at);

COMMIT;

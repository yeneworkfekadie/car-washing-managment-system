-- Add turnaround-time tracking columns to bookings (Milestone 5 analytics).
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

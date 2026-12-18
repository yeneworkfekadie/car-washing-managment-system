import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from '../config.js';
import { query, withTransaction } from '../db.js';
import { assertBookingTransition } from '@cwms/shared';
import type { BookingStatus } from '@cwms/shared';
import './notifications.js'; // starts the notification worker on import

/**
 * BullMQ workers:
 *  - expire-holds: every 60s, expire CREATED bookings past hold_expires_at
 *  - no-show: delayed job per CONFIRMED booking at scheduled_time + 15min
 *  - no-show-sweep: every 10min backstop for missed delayed jobs
 */

function redisOpts() {
  const url = new URL(config.redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: url.password || undefined,
    maxRetriesPerRequest: null as null,
  };
}

export const bookingQueue = new Queue('bookings', { connection: redisOpts() });

const expireWorker = new Worker(
  'bookings',
  async (job) => {
    if (job.name === 'expire-holds') {
      const { rows } = await query<{ id: string }>(
        `UPDATE bookings SET status = 'EXPIRED'
         WHERE status = 'CREATED' AND hold_expires_at < NOW()
         RETURNING id`
      );
      if (rows.length > 0) console.log(`[worker] expired ${rows.length} held bookings`);
      return rows.length;
    }
    if (job.name === 'no-show') {
      const { bookingId } = job.data as { bookingId: string };
      return markNoShowIfConfirmed(bookingId);
    }
    if (job.name === 'no-show-sweep') {
      const { rows } = await query<{ id: string; scheduled_time: Date }>(
        `SELECT id, scheduled_time FROM bookings
         WHERE status = 'CONFIRMED'
           AND scheduled_time + interval '15 minutes' < NOW()`
      );
      for (const b of rows) await markNoShowIfConfirmed(b.id);
      return rows.length;
    }
  },
  { connection: redisOpts(), concurrency: 5 }
);

async function markNoShowIfConfirmed(bookingId: string) {
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ status: BookingStatus }>(
      `SELECT status FROM bookings WHERE id = $1 FOR UPDATE`,
      [bookingId]
    );
    const booking = rows[0];
    if (!booking || booking.status !== 'CONFIRMED') return false;
    assertBookingTransition('CONFIRMED', 'NO_SHOW');
    await client.query(`UPDATE bookings SET status = 'NO_SHOW' WHERE id = $1`, [bookingId]);
    return true;
  });
}

/** Schedule a no-show check at scheduled_time + 15min for a booking. */
export async function scheduleNoShowCheck(bookingId: string, scheduledTime: Date) {
  const runAt = scheduledTime.getTime() + 15 * 60_000;
  const delay = Math.max(0, runAt - Date.now());
  await bookingQueue.add(
    'no-show',
    { bookingId },
    { jobId: `no-show-${bookingId}`, delay }
  );
}

let repeatablesRegistered = false;

export async function initWorkers() {
  if (repeatablesRegistered) return;
  repeatablesRegistered = true;

  await bookingQueue.add('expire-holds', {}, { repeat: { every: 60_000 }, jobId: 'expire-holds-repeater' });
  await bookingQueue.add('no-show-sweep', {}, { repeat: { every: 10 * 60_000 }, jobId: 'no-show-sweep-repeater' });

  expireWorker.on('failed', (job, err) => {
    console.error(`[worker] job ${job?.name} failed:`, err.message);
  });
  console.log('[workers] booking queue workers started');
}

export async function closeWorkers() {
  const { closeNotificationWorker } = await import('./notifications.js');
  await expireWorker.close();
  await bookingQueue.close();
  await closeNotificationWorker();
}

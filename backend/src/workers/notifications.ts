import { Queue, Worker } from 'bullmq';
import { config } from '../config.js';
import { sendEmail, sendSms } from '../lib/notifications.js';

/**
 * Async notification dispatch (BullMQ). Jobs:
 *  - { channel: 'email', to, subject, text }
 *  - { channel: 'sms', to, text }
 * Provider adapters (SendGrid/Twilio) activate when credentials exist;
 * otherwise the console adapter logs them (local dev).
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

export const notificationQueue = new Queue('notifications', { connection: redisOpts() });

const worker = new Worker(
  'notifications',
  async (job) => {
    const data = job.data as
      | { channel: 'email'; to: string; subject: string; text: string }
      | { channel: 'sms'; to: string; text: string };
    if (data.channel === 'email') {
      await sendEmail(data.to, data.subject, data.text);
    } else {
      await sendSms(data.to, data.text);
    }
    return { sent: true, channel: data.channel };
  },
  { connection: redisOpts(), concurrency: 5 }
);

worker.on('failed', (job, err) => {
  console.error(`[notify] job ${job?.name} failed:`, err.message);
});

export function enqueueEmail(to: string, subject: string, text: string) {
  return notificationQueue.add('email', { channel: 'email', to, subject, text });
}

export function enqueueSms(to: string, text: string) {
  return notificationQueue.add('sms', { channel: 'sms', to, text });
}

export async function closeNotificationWorker() {
  await worker.close();
  await notificationQueue.close();
}

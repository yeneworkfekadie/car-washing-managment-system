import { config } from '../config.js';

/**
 * Notification adapters. Console adapter is used when provider credentials
 * are absent (local dev). Milestone 4 replaces dispatch with BullMQ workers
 * for Twilio SMS / SendGrid Email.
 */

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (config.sendgrid.apiKey) {
    // TODO(M4): dispatch via BullMQ -> SendGrid
    console.log(`[email:sendgrid] to=${to} subject=${subject}`);
    return;
  }
  console.log(`[email:console] to=${to} subject=${subject}\n${text}`);
}

export async function sendSms(to: string, text: string): Promise<void> {
  if (config.twilio.sid && config.twilio.token) {
    // TODO(M4): dispatch via BullMQ -> Twilio
    console.log(`[sms:twilio] to=${to} body=${text}`);
    return;
  }
  console.log(`[sms:console] to=${to} body=${text}`);
}

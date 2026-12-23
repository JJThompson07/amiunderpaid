/**
 * The one Resend sender every server email goes through (billing emails, auth emails), so there's
 * a single place that holds the key and turns Resend's error result into a throw.
 */
import { Resend } from 'resend';

export type EmailMessage = {
  subject: string;
  html: string;
  text: string;
  /** Where replies go, when not the sender (the credit receipt sends replies to support). */
  replyTo?: string;
};

/** Sends one email; Resend dedupes on `idempotencyKey` for 24 hours. */
export type SendEmail = (
  message: EmailMessage & { from: string; to: string },
  idempotencyKey: string
) => Promise<void>;

/** Sends with the private Resend key, or null when there's none (nothing can be sent). */
export const resendSender = (apiKey: string | undefined): SendEmail | null => {
  if (!apiKey) {
    return null;
  }
  const resend = new Resend(apiKey);
  return async (message, idempotencyKey) => {
    const { error } = await resend.emails.send(message, { idempotencyKey });
    if (error) {
      throw new Error(`Email failed: ${error.name} ${error.message}`);
    }
  };
};

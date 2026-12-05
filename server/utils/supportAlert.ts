import { Resend } from 'resend';
import { redactCredentials } from '../../shared/utils/sanitize';

const ALERT_TO = 'support@amiunderpaid.com';
const ALERT_FROM = 'alerts@amiunderpaid.com';

/** Sends an alert to support; resolves either way. */
export type AlertSender = (subject: string, text: string) => Promise<void>;

/**
 * An alert to support through Resend. It never throws: with no key, or when sending fails, the
 * alert goes to the log instead, so it's never lost and never fails the request that raised it.
 */
export const supportAlert =
  (apiKey: string | undefined): AlertSender =>
  async (subject, text) => {
    if (!apiKey) {
      // eslint-disable-next-line no-console -- no key, so the log is the only place this shows
      console.error(`${subject} (no Resend key, alert not sent)\n${text}`);
      return;
    }
    try {
      const { error } = await new Resend(apiKey).emails.send({
        from: ALERT_FROM,
        to: ALERT_TO,
        subject,
        text
      });
      if (error) {
        throw new Error(error.message);
      }
    } catch (error) {
      const reason = redactCredentials(error instanceof Error ? error.message : String(error));
      // eslint-disable-next-line no-console -- the alert is lost, so the log has to carry it
      console.error(`${subject} (alert failed: ${reason})\n${text}`);
    }
  };

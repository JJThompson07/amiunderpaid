import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resendSender } from '../resend';

const { mockEmailsSend, resendKeys } = vi.hoisted(() => ({
  mockEmailsSend: vi.fn(),
  resendKeys: [] as string[]
}));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mockEmailsSend };
    constructor(key: string) {
      resendKeys.push(key);
    }
  }
}));

const message = { subject: 'S', html: 'H', text: 'T', from: 'A <a@b.test>', to: 'c@d.test' };

describe('resendSender', () => {
  beforeEach(() => {
    mockEmailsSend.mockReset();
    resendKeys.length = 0;
  });

  it('is null without a key', () => {
    expect(resendSender(undefined)).toBeNull();
    expect(resendSender('')).toBeNull();
    expect(resendKeys).toEqual([]);
  });

  it('sends with the key and the idempotency key', async () => {
    const send = resendSender('re_123')!;
    mockEmailsSend.mockResolvedValueOnce({ data: { id: 'e1' }, error: null });
    await send(message, 'k1');
    expect(resendKeys).toEqual(['re_123']);
    expect(mockEmailsSend).toHaveBeenCalledWith(message, { idempotencyKey: 'k1' });
  });

  it("throws on Resend's error result", async () => {
    const send = resendSender('re_123')!;
    mockEmailsSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', message: 'domain not verified' }
    });
    await expect(send(message, 'k2')).rejects.toThrow('validation_error domain not verified');
  });

  it('passes a reply-to address through to Resend', async () => {
    const send = resendSender('re_123')!;
    mockEmailsSend.mockResolvedValueOnce({ data: { id: 'e2' }, error: null });
    await send({ ...message, replyTo: 'support@amiunderpaid.com' }, 'k3');
    expect(mockEmailsSend).toHaveBeenCalledWith(
      { ...message, replyTo: 'support@amiunderpaid.com' },
      { idempotencyKey: 'k3' }
    );
  });
});

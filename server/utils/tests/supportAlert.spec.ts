import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function () {
    return { emails: { send } };
  })
}));

const { supportAlert } = await import('../supportAlert');

const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('supportAlert', () => {
  it('emails support', async () => {
    send.mockResolvedValue({ data: { id: 'e1' }, error: null });
    await supportAlert('re_key')('Subject', 'Body');
    expect(send).toHaveBeenCalledWith({
      from: 'alerts@amiunderpaid.com',
      to: 'support@amiunderpaid.com',
      subject: 'Subject',
      text: 'Body'
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('logs the alert when Resend answers with an error, instead of throwing', async () => {
    send.mockResolvedValue({ data: null, error: { message: 'domain not verified' } });
    await expect(supportAlert('re_key')('Subject', 'Body')).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('domain not verified'));
  });

  it('logs the alert when sending throws', async () => {
    send.mockRejectedValue(new Error('network down'));
    await supportAlert('re_key')('Subject', 'Body');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('network down'));
  });

  it('logs the alert when there is no key', async () => {
    await supportAlert(undefined)('Subject', 'Body');
    expect(send).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('no Resend key'));
  });

  it('redacts a key that a failed send echoes back', async () => {
    send.mockRejectedValue(new Error('GET https://api.example.com/x?api_key=secret123 failed'));
    await supportAlert('re_key')('Subject', 'Body');
    expect(String(error.mock.calls[0]?.[0])).not.toContain('secret123');
  });
});

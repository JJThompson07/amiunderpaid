import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildShareImageModel,
  renderShareImageBlob,
  SHARE_IMAGE_HEIGHT,
  SHARE_IMAGE_WIDTH,
  shareOrDownloadImage
} from '../shareImage';

const t = (key: string, named: Record<string, string | number> = {}): string =>
  `${key}${JSON.stringify(named)}`;

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'canShare');
});

describe('buildShareImageModel', () => {
  it('is anonymous unless "Show my name" is ticked', () => {
    const model = buildShareImageModel({ total: 77 }, false, 'Sam', t);
    expect(model).toMatchObject({
      width: SHARE_IMAGE_WIDTH,
      height: SHARE_IMAGE_HEIGHT,
      headline: 'account.reports.share.image-anonymous{}',
      total: 77
    });
    expect(JSON.stringify(model)).not.toContain('Sam');
  });

  it('uses the display name when shown, and stays anonymous without one', () => {
    expect(buildShareImageModel({ total: 77 }, true, 'Sam', t).headline).toBe(
      'account.reports.share.image-named{"name":"Sam"}'
    );
    expect(buildShareImageModel({ total: 77 }, true, null, t).headline).toBe(
      'account.reports.share.image-anonymous{}'
    );
  });
});

/** A 2D context that accepts every call and measures every text as 100px. */
const fakeContext = (): object =>
  new Proxy(
    { measureText: (): { width: number } => ({ width: 100 }) },
    {
      get: (target, key): unknown =>
        key in target ? target[key as keyof typeof target] : (): undefined => undefined,
      set: (): boolean => true
    }
  );

describe('renderShareImageBlob', () => {
  const model = buildShareImageModel({ total: 77 }, false, null, t);

  it('draws on a 1200×630 canvas and gives back a PNG', async () => {
    const context = fakeContext();
    const canvas = {
      width: 0,
      height: 0,
      getContext: (): object => context,
      toBlob: (done: (blob: Blob | null) => void, type: string): void =>
        done(new Blob(['png'], { type }))
    };
    vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLElement);
    const blob = await renderShareImageBlob(model);
    expect(blob.type).toBe('image/png');
    expect([canvas.width, canvas.height]).toEqual([1200, 630]);
  });

  it('fails when the browser has no canvas or no image', async () => {
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      getContext: (): null => null
    } as unknown as HTMLElement);
    await expect(renderShareImageBlob(model)).rejects.toThrow('no canvas');
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      getContext: (): object => fakeContext(),
      toBlob: (done: (blob: Blob | null) => void): void => done(null)
    } as unknown as HTMLElement);
    await expect(renderShareImageBlob(model)).rejects.toThrow('no image');
  });
});

describe('shareOrDownloadImage', () => {
  const blob = new Blob(['png'], { type: 'image/png' });

  it('uses the share sheet when it takes files', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share, canShare: () => true });
    const download = vi.fn();
    await expect(shareOrDownloadImage(blob, 'cv-score.png', 'My CV', download)).resolves.toBe(
      'shared'
    );
    expect(share).toHaveBeenCalledWith({ files: [expect.any(File)], title: 'My CV' });
    expect(download).not.toHaveBeenCalled();
  });

  it('treats backing out of the share sheet as no error', async () => {
    Object.assign(navigator, {
      share: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' })),
      canShare: () => true
    });
    await expect(shareOrDownloadImage(blob, 'a.png', 'x', vi.fn())).resolves.toBe('cancelled');
  });

  it('passes on any other share failure', async () => {
    Object.assign(navigator, {
      share: vi.fn().mockRejectedValue(new Error('denied')),
      canShare: () => true
    });
    await expect(shareOrDownloadImage(blob, 'a.png', 'x', vi.fn())).rejects.toThrow('denied');
  });

  it('downloads when the browser cannot share files', async () => {
    const download = vi.fn();
    Object.assign(navigator, { share: vi.fn(), canShare: () => false });
    await expect(shareOrDownloadImage(blob, 'a.png', 'x', download)).resolves.toBe('downloaded');
    Reflect.deleteProperty(navigator, 'share');
    await expect(shareOrDownloadImage(new Blob(['x']), 'b.png', 'x', download)).resolves.toBe(
      'downloaded'
    );
    expect(download).toHaveBeenCalledTimes(2);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPathShareImageModel,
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

describe('the Define Your Path share image (openspec paths-gaps-and-report)', () => {
  const PATH = {
    startTitle: 'Programmers',
    path: { steps: [{ title: 'Analysts' }, { title: 'Engineers' }], label: 'good' as const },
    endNationalPay: 52000,
    showPay: true
  };
  const pay = (amount: number): string => `£${String(amount)}`;

  it('shows the route by official names, the rating and the national end pay', () => {
    expect(buildPathShareImageModel(PATH, false, 'Sam', pay, t)).toEqual({
      kind: 'path',
      width: 1200,
      height: 630,
      brand: 'account.reports.brand{}',
      headline: 'account.reports.share.path-image-anonymous{}',
      route: ['Programmers', 'Analysts', 'Engineers'],
      label: 'account.paths.rating.good{}',
      endPay: 'account.reports.share.path-image-pay{"pay":"£52000"}',
      empty: null,
      footer: 'account.reports.share.path-image-footer{}'
    });
  });

  it('leaves the pay off when unticked or unknown, names them only when asked', () => {
    expect(
      buildPathShareImageModel({ ...PATH, showPay: false }, true, 'Sam', pay, t)
    ).toMatchObject({
      endPay: null,
      headline: 'account.reports.share.path-image-named{"name":"Sam"}'
    });
    expect(
      buildPathShareImageModel({ ...PATH, endNationalPay: null }, true, null, pay, t)
    ).toMatchObject({
      endPay: null,
      headline: 'account.reports.share.path-image-anonymous{}'
    });
  });

  it('never carries a dive plan, even when one is passed in (openspec paths-dive)', () => {
    const withPlan = {
      ...PATH,
      chosenPlan: {
        plan: { totalTime: 'Private time', moves: [{ actions: [{ summary: 'Secret' }] }] },
        // how much of it is planned is private too (openspec paths-dive-length)
        plannedMoves: 1,
        totalMoves: 3
      },
      keptPlans: { x: { plan: { totalTime: 'Kept' } } }
    };
    const model = buildPathShareImageModel(withPlan, false, null, pay, t);
    expect(model).toEqual(buildPathShareImageModel(PATH, false, null, pay, t));
    expect(JSON.stringify(model)).not.toMatch(/Private|Secret|Kept|actions|watchOuts|Moves/);
  });

  it('never carries a comparison, even when one is passed in (openspec paths-compare)', () => {
    const withComparison = {
      ...PATH,
      paidKeptKeys: ['x'],
      comparisons: [
        {
          compareId: 'c',
          result: { verdictHeadline: 'Private verdict', pathA: { tradeOffs: ['Secret'] } }
        }
      ]
    };
    const model = buildPathShareImageModel(withComparison, false, null, pay, t);
    expect(model).toEqual(buildPathShareImageModel(PATH, false, null, pay, t));
    expect(JSON.stringify(model)).not.toMatch(/Private|Secret|compareId|verdict|tradeOffs/);
  });

  it('says so when no path is chosen', () => {
    expect(buildPathShareImageModel({ ...PATH, path: null }, false, null, pay, t)).toMatchObject({
      route: [],
      label: null,
      endPay: null,
      empty: 'account.reports.share.path-image-empty{}'
    });
  });

  it.each([
    ['a route', buildPathShareImageModel(PATH, false, null, pay, t)],
    ['no pay', buildPathShareImageModel({ ...PATH, showPay: false }, false, null, pay, t)],
    ['no path', buildPathShareImageModel({ ...PATH, path: null }, false, null, pay, t)]
  ])('draws %s on the canvas', async (_name, model) => {
    vi.spyOn(document, 'createElement').mockReturnValue({
      width: 0,
      height: 0,
      getContext: (): object => fakeContext(),
      toBlob: (done: (blob: Blob | null) => void, type: string): void =>
        done(new Blob(['png'], { type }))
    } as unknown as HTMLElement);
    await expect(renderShareImageBlob(model)).resolves.toBeInstanceOf(Blob);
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

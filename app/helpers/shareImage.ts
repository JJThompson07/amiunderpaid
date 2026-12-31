// The share image (openspec report-framework, design 4): a 1200×630 card with the headline, the
// score and the brand, drawn in the browser so nothing about it reaches our server. It never
// carries the PDF name: only the display name, and only when "Show my name" is ticked.
// A Define Your Path card (openspec paths-gaps-and-report) shows the chosen route by official job
// names, its rating and, when "Show typical end pay" is ticked, the end job's national typical
// pay: never their job title, their own pay or the work area's figure.
import type { Translate } from '~~/shared/utils/cvScoreMessages';
import type { PathRatingLabel } from '~~/shared/utils/skills';

export const SHARE_IMAGE_WIDTH = 1200;
export const SHARE_IMAGE_HEIGHT = 630;

type ShareImageBase = {
  width: number;
  height: number;
  brand: string;
  headline: string;
  footer: string;
};

export type ScoreShareImageModel = ShareImageBase & {
  kind: 'score';
  total: number;
  outOf: string;
};

export type PathShareImageModel = ShareImageBase & {
  kind: 'path';
  /** The start job, then each step, by official names. */
  route: string[];
  label: string | null;
  /** "Typical end pay £52,000", or null when unticked or there's no figure. */
  endPay: string | null;
  /** Said instead of a route when no path is chosen. */
  empty: string | null;
};

export type ShareImageModel = ScoreShareImageModel | PathShareImageModel;

/** What the CV score's share image says. */
export const buildShareImageModel = (
  report: { total: number },
  showName: boolean,
  displayName: string | null,
  t: Translate
): ScoreShareImageModel => ({
  kind: 'score',
  width: SHARE_IMAGE_WIDTH,
  height: SHARE_IMAGE_HEIGHT,
  brand: t('account.reports.brand'),
  headline:
    showName && displayName
      ? t('account.reports.share.image-named', { name: displayName })
      : t('account.reports.share.image-anonymous'),
  total: report.total,
  outOf: t('account.reports.share.image-out-of'),
  footer: t('account.reports.share.image-footer')
});

/** What a Define Your Path share image says: what the public link shows, and nothing more. */
export const buildPathShareImageModel = (
  input: {
    startTitle: string;
    path: { steps: readonly { title: string }[]; label: PathRatingLabel } | null;
    endNationalPay: number | null;
    showPay: boolean;
  },
  showName: boolean,
  displayName: string | null,
  formatPay: (amount: number) => string,
  t: Translate
): PathShareImageModel => ({
  kind: 'path',
  width: SHARE_IMAGE_WIDTH,
  height: SHARE_IMAGE_HEIGHT,
  brand: t('account.reports.brand'),
  headline:
    showName && displayName
      ? t('account.reports.share.path-image-named', { name: displayName })
      : t('account.reports.share.path-image-anonymous'),
  route: input.path ? [input.startTitle, ...input.path.steps.map((step) => step.title)] : [],
  label: input.path ? t(`account.paths.rating.${input.path.label}`) : null,
  endPay:
    input.showPay && input.path && input.endNationalPay !== null
      ? t('account.reports.share.path-image-pay', { pay: formatPay(input.endNationalPay) })
      : null,
  empty: input.path ? null : t('account.reports.share.path-image-empty'),
  footer: t('account.reports.share.path-image-footer')
});

const BRAND = { dark: '#146b71', mid: '#14868d', light: '#cef9f6', accent: '#1cabb0' };

/** The image as a PNG, drawn with Canvas 2D. */
export const renderShareImageBlob = (model: ShareImageModel): Promise<Blob> => {
  const canvas = document.createElement('canvas');
  canvas.width = model.width;
  canvas.height = model.height;
  const context = canvas.getContext('2d');
  if (!context) {
    return Promise.reject(new Error('no canvas'));
  }
  context.fillStyle = BRAND.dark;
  context.fillRect(0, 0, model.width, model.height);
  context.fillStyle = BRAND.mid;
  context.beginPath();
  context.arc(model.width - 120, 80, 260, 0, Math.PI * 2);
  context.fill();

  context.fillStyle = '#ffffff';
  context.textBaseline = 'top';
  context.font = `700 40px ${FONT}`;
  context.fillText(model.brand, 80, 70);

  context.fillStyle = BRAND.light;
  context.font = `600 56px ${FONT}`;
  context.fillText(model.headline, 80, 190, model.width - 160);

  if (model.kind === 'path') {
    drawPath(context, model);
  } else {
    drawScore(context, model);
  }

  context.fillStyle = BRAND.accent;
  context.fillRect(0, model.height - 90, model.width, 90);
  context.fillStyle = '#ffffff';
  context.font = `600 32px ${FONT}`;
  context.fillText(model.footer, 80, model.height - 64, model.width - 160);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no image'))), 'image/png')
  );
};

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

const drawScore = (context: CanvasRenderingContext2D, model: ScoreShareImageModel): void => {
  context.font = `800 200px ${FONT}`;
  const score = String(model.total);
  context.fillText(score, 72, 260);
  const scoreWidth = context.measureText(score).width;
  context.fillStyle = BRAND.light;
  context.font = `600 64px ${FONT}`;
  context.fillText(model.outOf, 72 + scoreWidth + 24, 390);
};

/** The route as up to four lines, an arrow before each move, then the rating and the pay. */
const drawPath = (context: CanvasRenderingContext2D, model: PathShareImageModel): void => {
  const width = model.width - 160;
  context.fillStyle = '#ffffff';
  if (model.empty) {
    context.font = `600 44px ${FONT}`;
    context.fillText(model.empty, 80, 290, width);
    return;
  }
  context.font = `700 40px ${FONT}`;
  model.route.slice(0, 4).forEach((title, index) => {
    context.fillText(index === 0 ? title : `→ ${title}`, 80, 270 + index * 52, width);
  });
  context.fillStyle = BRAND.light;
  context.font = `600 34px ${FONT}`;
  const extras = [model.label, model.endPay].filter(Boolean).join('  ·  ');
  context.fillText(extras, 80, 270 + Math.min(model.route.length, 4) * 52 + 12, width);
};

/** The phone's share sheet when it can take a file, else a download. 'cancelled' if they backed out. */
export const shareOrDownloadImage = async (
  blob: Blob,
  filename: string,
  title: string,
  download: (blob: Blob, filename: string) => void
): Promise<'shared' | 'downloaded' | 'cancelled'> => {
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') {
        return 'cancelled';
      }
      throw error;
    }
  }
  download(blob, filename);
  return 'downloaded';
};

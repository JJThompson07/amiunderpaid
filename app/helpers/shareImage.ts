// The share image (openspec report-framework, design 4): a 1200×630 card with the headline, the
// score and the brand, drawn in the browser so nothing about it reaches our server. It never
// carries the PDF name: only the display name, and only when "Show my name" is ticked.
import type { Translate } from '~~/shared/utils/cvScoreMessages';

export const SHARE_IMAGE_WIDTH = 1200;
export const SHARE_IMAGE_HEIGHT = 630;

export type ShareImageModel = {
  width: number;
  height: number;
  brand: string;
  headline: string;
  total: number;
  outOf: string;
  footer: string;
};

/** What the share image says. */
export const buildShareImageModel = (
  report: { total: number },
  showName: boolean,
  displayName: string | null,
  t: Translate
): ShareImageModel => ({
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
  context.font = '700 40px system-ui, -apple-system, "Segoe UI", sans-serif';
  context.fillText(model.brand, 80, 70);

  context.fillStyle = BRAND.light;
  context.font = '600 56px system-ui, -apple-system, "Segoe UI", sans-serif';
  context.fillText(model.headline, 80, 190, model.width - 160);

  context.fillStyle = '#ffffff';
  context.font = '800 200px system-ui, -apple-system, "Segoe UI", sans-serif';
  const score = String(model.total);
  context.fillText(score, 72, 260);
  const scoreWidth = context.measureText(score).width;
  context.fillStyle = BRAND.light;
  context.font = '600 64px system-ui, -apple-system, "Segoe UI", sans-serif';
  context.fillText(model.outOf, 72 + scoreWidth + 24, 390);

  context.fillStyle = BRAND.accent;
  context.fillRect(0, model.height - 90, model.width, 90);
  context.fillStyle = '#ffffff';
  context.font = '600 32px system-ui, -apple-system, "Segoe UI", sans-serif';
  context.fillText(model.footer, 80, model.height - 64, model.width - 160);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no image'))), 'image/png')
  );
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

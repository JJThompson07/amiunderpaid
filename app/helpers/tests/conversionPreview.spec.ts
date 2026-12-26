import { describe, expect, it } from 'vitest';
import { conversionPreviewParams } from '../conversionPreview';

describe('conversionPreviewParams', () => {
  it('formats each amount in its own currency, the rate to 4 places and the date in UTC', () => {
    expect(
      conversionPreviewParams(
        { amount: 95000, currency: 'USD' },
        { amount: 74803, currency: 'GBP' },
        { usdPerGbp: 1.27, date: '2026-12-24' },
        'en-GB'
      )
    ).toEqual({
      paid: '$95,000',
      home: '£74,803',
      rateLine: '$1 = £0.7874',
      date: '24 Dec 2026'
    });
  });

  it('works the other way round, with the date in the page locale', () => {
    expect(
      conversionPreviewParams(
        { amount: 50000, currency: 'GBP' },
        { amount: 63500, currency: 'USD' },
        { usdPerGbp: 1.27, date: '2026-12-24' },
        'en-US'
      )
    ).toEqual({ paid: '£50,000', home: '$63,500', rateLine: '£1 = $1.2700', date: 'Dec 24, 2026' });
  });
});

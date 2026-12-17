/**
 * JSON schemas sent as `output_config.format`, so every model returns the same shape. Structured
 * outputs need `additionalProperties: false` on every object; every property is required, and
 * optional values are nullable instead.
 */

type Schema = Record<string, unknown>;

const string = { type: 'string' } as const;
const nullableString = { type: ['string', 'null'] } as const;

const object = (properties: Record<string, unknown>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
});

// The CV schema is 2b's production schema; the harness tests the same one.
export { CV_SCHEMA } from '../../shared/utils/cvRead';

export const ADVERT_SCHEMA: Schema = object({
  level: { type: 'string', enum: ['Junior', 'Intermediate', 'Senior', 'Veteran'] },
  requirements: {
    type: 'array',
    items: object({
      text: string,
      type: { type: 'string', enum: ['required', 'desirable'] },
      isCertification: { type: 'boolean' }
    })
  }
});

export const MATCH_SCHEMA: Schema = object({
  checks: {
    type: 'array',
    items: object({
      id: string,
      verdict: { type: 'string', enum: ['met', 'possible', 'not_met'] },
      evidence: nullableString
    })
  }
});

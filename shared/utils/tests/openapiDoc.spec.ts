import { describe, expect, it } from 'vitest';
import openapi from '../../../public/benchmarkmyrole-openapi.json';
import { describeSchema, exampleCurl, flattenOperations, resolveRef } from '../openapiDoc';

const doc = openapi as unknown as Record<string, unknown>;

describe('resolveRef', () => {
  it('follows a local reference and passes anything else through', () => {
    expect(resolveRef(doc, { $ref: '#/components/headers/Retry-After' })).toMatchObject({
      schema: { type: 'integer' }
    });
    expect(resolveRef(doc, { type: 'string' })).toEqual({ type: 'string' });
    expect(resolveRef(doc, { $ref: 'https://elsewhere/x' })).toEqual({
      $ref: 'https://elsewhere/x'
    });
    expect(resolveRef(doc, { $ref: '#/nowhere/at/all' })).toEqual({});
    expect(resolveRef(doc, null)).toEqual({});
  });
});

describe('describeSchema', () => {
  it.each([
    [{ type: 'string', maxLength: 100 }, 'string ≤ 100 chars'],
    [{ type: 'number', maximum: 10 }, 'number ≤ 10'],
    [{ type: 'string', pattern: '^\\d{4}$' }, 'string /^\\d{4}$/'],
    [{ type: 'boolean', default: false }, 'boolean = false'],
    [{ type: 'string', enum: ['ruk', 'scotland'] }, 'ruk | scotland'],
    [{ type: ['number', 'null'] }, 'number'],
    [{}, 'any']
  ])('%o → %s', (schema, label) => {
    expect(describeSchema(schema)).toBe(label);
  });
});

describe('exampleCurl', () => {
  it('fills path parameters and required query parameters from their examples', () => {
    expect(
      exampleCurl('https://api.example.com', '/v1/geo/{location}/economics', [
        {
          name: 'location',
          in: 'path',
          required: true,
          type: '',
          description: '',
          example: 'CV34 4AB'
        },
        { name: 'q', in: 'query', required: true, type: '', description: '', example: 'a&b' },
        { name: 'opt', in: 'query', required: false, type: '', description: '', example: 'x' },
        {
          name: 'shown',
          in: 'query',
          required: false,
          type: '',
          description: '',
          example: 'y',
          inExample: true
        },
        { name: 'none', in: 'query', required: true, type: '', description: '', example: null }
      ])
    ).toBe(
      'curl "https://api.example.com/v1/geo/CV34%204AB/economics?q=a%26b&shown=y" \\\n  -H "Authorization: Bearer $BMR_API_KEY"'
    );
  });
});

describe('flattenOperations', () => {
  const operations = flattenOperations(doc);

  it('lists every documented operation', () => {
    expect(operations.map((op) => `${op.method} ${op.path}`)).toEqual([
      'GET /v1/benchmark',
      'GET /v1/roles/search',
      'GET /v1/geo/{location}/economics'
    ]);
  });

  it("flattens the benchmark operation's parameters, responses and examples", () => {
    const benchmark = operations[0]!;
    expect(benchmark.id).toBe('getBenchmark');
    expect(benchmark.parameters.find((p) => p.name === 'location')).toEqual({
      name: 'location',
      in: 'query',
      required: true,
      type: 'string ≤ 100 chars',
      description: 'UK place name, outcode or full postcode.',
      example: 'M1',
      inExample: false
    });
    expect(benchmark.parameters.find((p) => p.name === 'tax_region')?.type).toBe('ruk | scotland');
    expect(benchmark.responses.find((r) => r.status === '422')?.codes).toEqual([
      'unsupported_country',
      'role_unresolved'
    ]);
    expect(benchmark.responses.find((r) => r.status === '429')?.codes).toEqual([
      'rate_limited',
      'quota_exceeded'
    ]);
    // role (one of role/soc is needed) and salary (for the score) aren't required, but go in
    expect(benchmark.exampleRequest).toContain(
      'https://api.benchmarkmyrole.com/v1/benchmark?role=software%20developer&location=M1&salary=52000'
    );
    expect(JSON.parse(benchmark.exampleResponse!)).toHaveProperty('data.role.soc', '2134');
  });

  it('copes with a minimal or malformed document', () => {
    expect(flattenOperations({})).toEqual([]);
    expect(
      flattenOperations({
        paths: { '/x': { post: { responses: { 204: { description: 'Nothing' } } } } }
      })
    ).toEqual([
      {
        id: 'post-/x',
        method: 'POST',
        path: '/x',
        summary: '',
        description: '',
        parameters: [],
        responses: [{ status: '204', description: 'Nothing', codes: [] }],
        exampleRequest: 'curl "/x" \\\n  -H "Authorization: Bearer $BMR_API_KEY"',
        exampleResponse: null
      }
    ]);
  });
});

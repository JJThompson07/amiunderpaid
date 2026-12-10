import { describe, expect, it } from 'vitest';
import openapi from '../../../public/benchmarkmyrole-openapi.json';
import {
  describeSchema,
  exampleCurl,
  flattenOperations,
  resolveRef,
  responseFields
} from '../openapiDoc';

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
        fields: [],
        exampleRequest: 'curl "/x" \\\n  -H "Authorization: Bearer $BMR_API_KEY"',
        exampleResponse: null
      }
    ]);
  });
});

describe('responseFields', () => {
  const operations = flattenOperations(doc);

  it("keys the benchmark response's fields by dotted path, with nullable types", () => {
    const fields = operations[0]!.fields;
    expect(fields.find((f) => f.name === 'data.pay.regional.p25')).toEqual({
      name: 'data.pay.regional.p25',
      type: 'number | null',
      description: expect.stringContaining('25th percentile')
    });
    expect(fields.find((f) => f.name === 'data.pay.national')?.type).toBe('object | null');
    expect(fields.find((f) => f.name === 'data.pay.regionalBasis')?.type).toBe(
      'regional | regional-estimated | regional-parent | national'
    );
    expect(fields.map((f) => f.name)).toContain('data.takeHome.bands[].rate');
    expect(fields.map((f) => f.name)).toContain('meta.sources[].url');
    // the envelope's own data/meta have no description, so no row of their own
    expect(fields.map((f) => f.name)).not.toContain('data');
  });

  // The docs page and the playground show this key: a new response field must say what it means
  it.each(operations.map((operation) => [operation.path, operation]))(
    'describes every field of the %s response',
    (_path, operation) => {
      const success = resolveRef(
        doc,
        (doc.paths as Record<string, Record<string, { responses: Record<string, unknown> }>>)[
          operation.path
        ]!.get!.responses['200']
      );
      const schema = (success.content as Record<string, { schema: unknown }>)['application/json']!
        .schema;
      const leaves: string[] = [];
      const walk = (node: unknown, prefix: string): void => {
        const resolved = resolveRef(doc, node);
        const options = (resolved.oneOf ?? resolved.anyOf) as unknown[] | undefined;
        const value = options
          ? resolveRef(
              doc,
              options.find((o) => resolveRef(doc, o).type !== 'null')
            )
          : resolved;
        const properties = (value.type === 'array' ? resolveRef(doc, value.items) : value)
          .properties as Record<string, unknown> | undefined;
        if (!properties) {
          leaves.push(prefix.replace(/(\[\])?\.$/, ''));
          return;
        }
        for (const [key, child] of Object.entries(properties)) {
          const childValue = resolveRef(doc, child);
          walk(child, `${prefix}${key}${childValue.type === 'array' ? '[]' : ''}.`);
        }
      };
      walk(schema, '');
      const described = new Set(
        operation.fields.map((f) => f.name.replace(/\[\]$/, '').replace(/\[\]\./g, '[].'))
      );
      const missing = leaves
        .map((leaf) => leaf.replace(/\[\]$/, ''))
        .filter((leaf) => !described.has(leaf));
      expect(missing).toEqual([]);
    }
  );

  it('follows a 200 response given as a reference', () => {
    const [operation] = flattenOperations({
      components: {
        responses: {
          Ok: {
            description: 'OK',
            content: {
              'application/json': {
                schema: { properties: { id: { type: 'string', description: 'Id.' } } },
                example: { id: 'x' }
              }
            }
          }
        }
      },
      paths: { '/x': { get: { responses: { 200: { $ref: '#/components/responses/Ok' } } } } }
    });
    expect(operation!.fields).toEqual([{ name: 'id', type: 'string', description: 'Id.' }]);
    expect(operation!.exampleResponse).toContain('"id": "x"');
  });

  it('unwraps a nullable reference, follows array items and stops at a cycle', () => {
    const cyclic = {
      components: {
        schemas: {
          Node: {
            type: 'object',
            properties: { next: { $ref: '#/components/schemas/Node', description: 'Next.' } }
          },
          Item: { type: 'object', properties: { id: { type: 'string', description: 'Id.' } } }
        }
      }
    };
    expect(
      responseFields(cyclic, {
        properties: {
          item: {
            oneOf: [{ $ref: '#/components/schemas/Item' }, { type: 'null' }],
            description: 'An item.'
          },
          list: {
            type: 'array',
            description: 'Items.',
            items: { $ref: '#/components/schemas/Item' }
          },
          bare: { type: 'string' }
        }
      })
    ).toEqual([
      { name: 'item', type: 'object | null', description: 'An item.' },
      { name: 'item.id', type: 'string', description: 'Id.' },
      { name: 'list', type: 'array', description: 'Items.' },
      { name: 'list[].id', type: 'string', description: 'Id.' }
    ]);
    // a self-referencing schema stops at the depth cap instead of recursing forever
    expect(responseFields(cyclic, { $ref: '#/components/schemas/Node' }).length).toBe(9);
    expect(responseFields(cyclic, undefined)).toEqual([]);
  });
});

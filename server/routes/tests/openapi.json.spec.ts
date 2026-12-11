import { readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import openapi from '../../../public/benchmarkmyrole-openapi.json';
import { API_VERSION, ERROR_STATUS } from '../../utils/api/envelope';

const setResponseHeader = vi.fn();
vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal('setResponseHeader', setResponseHeader);

const { default: handler } = await import('../openapi.json.get');

describe('GET /openapi.json', () => {
  it('returns the OpenAPI 3.1 document with a short public cache', () => {
    const event = {} as H3Event;
    const body = handler(event) as { openapi: string; servers: { url: string }[] };
    expect(body.openapi).toBe('3.1.0');
    expect(body.servers[0]?.url).toBe('https://api.benchmarkmyrole.com');
    expect(setResponseHeader).toHaveBeenCalledWith(event, 'Cache-Control', 'public, max-age=300');
  });
});

describe('the OpenAPI document', () => {
  type Doc = { paths: Record<string, Record<string, unknown>> } & Record<string, unknown>;
  const doc = openapi as unknown as Doc;

  // server/routes/v1/geo/[location]/economics.get.ts → "get /v1/geo/{location}/economics"
  const routeOperations = (): string[] => {
    // vitest runs from the repo root
    const root = join(process.cwd(), 'server/routes/v1');
    return readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(get|post|put|patch|delete)\.ts$/.test(file) && !file.includes('tests'))
      .map((file) => {
        const [, path, method] = /^(.*)\.(\w+)\.ts$/.exec(file.split(sep).join('/'))!;
        return `${method} /v1/${path!.replace(/\[(\w+)\]/g, '{$1}')}`;
      })
      .sort();
  };

  const documentedOperations = (): string[] =>
    Object.entries(doc.paths)
      .flatMap(([path, operations]) => Object.keys(operations).map((method) => `${method} ${path}`))
      .sort();

  it('documents exactly the routes under server/routes/v1', () => {
    expect(routeOperations().length).toBeGreaterThan(0);
    expect(documentedOperations()).toEqual(routeOperations());
  });

  it('resolves every $ref', () => {
    const refs = JSON.stringify(doc).match(/"\$ref":"#\/[^"]+"/g) ?? [];
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      const target = ref
        .slice('"$ref":"#/'.length, -1)
        .split('/')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown> | undefined)?.[part],
          doc
        );
      expect(target, ref).toBeDefined();
    }
  });

  it('documents every error code the API can return', () => {
    const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;
    const error = schemas.Error as {
      properties: { error: { properties: { code: { enum: string[] } } } };
    };
    expect([...error.properties.error.properties.code.enum].sort()).toEqual(
      Object.keys(ERROR_STATUS).sort()
    );
  });

  it('carries the API version and the bearer key scheme', () => {
    expect((doc.info as { version: string }).version).toBe(API_VERSION);
    expect(doc.security).toEqual([{ apiKey: [] }]);
  });
});

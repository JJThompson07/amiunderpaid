// Flattens the BenchmarkMyRole OpenAPI 3.1 document (public/benchmarkmyrole-openapi.json) into the
// rows the docs page renders (openspec api-keys-metering-billing, task 7.4). Only what that
// document uses is supported: local `$ref`s, path/query parameters and JSON examples.

type Json = Record<string, unknown>;

export type DocParameter = {
  name: string;
  in: string;
  required: boolean;
  type: string;
  description: string;
  example: string | null;
  /** An optional parameter the example request includes anyway (`x-in-example`). */
  inExample?: boolean;
};

export type DocResponse = { status: string; description: string; codes: string[] };

/** One row of a response's field key: its dotted path (`[]` marks an array item), type and meaning. */
export type DocField = { name: string; type: string; description: string };

export type DocOperation = {
  id: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  parameters: DocParameter[];
  responses: DocResponse[];
  /** The 200 response's fields that the document describes, in schema order. */
  fields: DocField[];
  exampleRequest: string;
  exampleResponse: string | null;
};

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

const asObject = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Follow a local `#/…` reference; anything else is returned unchanged. */
export const resolveRef = (doc: Json, node: unknown): Json => {
  const ref = asObject(node).$ref;
  if (typeof ref !== 'string' || !ref.startsWith('#/')) {
    return asObject(node);
  }
  return asObject(
    ref
      .slice(2)
      .split('/')
      .reduce<unknown>((current, part) => asObject(current)[part], doc)
  );
};

/** A short type label: `string`, `number ≤ 10000000`, `ruk | scotland`, `boolean = false`. */
export const describeSchema = (schema: Json): string => {
  if (Array.isArray(schema.enum)) {
    return schema.enum.map(String).join(' | ');
  }
  const type = Array.isArray(schema.type)
    ? schema.type.filter((part) => part !== 'null').join(' | ')
    : text(schema.type) || 'any';
  const extra = [
    typeof schema.maxLength === 'number' ? `≤ ${schema.maxLength} chars` : '',
    typeof schema.maximum === 'number' ? `≤ ${schema.maximum}` : '',
    typeof schema.pattern === 'string' ? `/${schema.pattern}/` : '',
    schema.default !== undefined ? `= ${String(schema.default)}` : ''
  ].filter(Boolean);
  return [type, ...extra].join(' ');
};

const toParameter = (doc: Json, raw: unknown): DocParameter => {
  const parameter = resolveRef(doc, raw);
  const schema = resolveRef(doc, parameter.schema);
  const example = parameter.example ?? schema.example;
  return {
    name: text(parameter.name),
    in: text(parameter.in),
    required: parameter.required === true,
    type: describeSchema(schema),
    description: text(parameter.description),
    example: example === undefined ? null : String(example),
    inExample: parameter['x-in-example'] === true
  };
};

// The error codes a response can carry, from its example(s)
const responseCodes = (content: Json): string[] => {
  const json = asObject(content['application/json']);
  const examples = [
    json.example,
    ...Object.values(asObject(json.examples)).map((example) => asObject(example).value)
  ];
  return examples
    .map((example) => text(asObject(asObject(example).error).code))
    .filter((code, i, all) => code && all.indexOf(code) === i);
};

const MAX_FIELD_DEPTH = 8;

// A `oneOf`/`anyOf` of one schema and `null` (how the document writes a nullable `$ref`)
const unwrapNullable = (doc: Json, schema: Json): { schema: Json; nullable: boolean } => {
  const options = (schema.oneOf ?? schema.anyOf) as unknown[] | undefined;
  if (!Array.isArray(options)) {
    return { schema, nullable: false };
  }
  const branches = options.map((option) => resolveRef(doc, option));
  const value = branches.filter((branch) => branch.type !== 'null');
  return value.length === 1
    ? { schema: value[0]!, nullable: value.length < branches.length }
    : { schema, nullable: false };
};

/**
 * Every field of a response schema that has a description, as dotted paths (`data.pay.national.p25`,
 * `meta.sources[].url`). A field without one, like the envelope's `data`, gives no row of its own,
 * but its children still do.
 */
export const responseFields = (doc: Json, schema: unknown, prefix = '', depth = 0): DocField[] => {
  if (depth > MAX_FIELD_DEPTH) {
    return [];
  }
  return Object.entries(asObject(resolveRef(doc, schema).properties)).flatMap(([key, raw]) => {
    const wrapper = asObject(raw);
    const { schema: field, nullable } = unwrapNullable(doc, resolveRef(doc, wrapper));
    const name = `${prefix}${key}`;
    const description = text(wrapper.description) || text(field.description);
    const isArray =
      field.type === 'array' || (Array.isArray(field.type) && field.type.includes('array'));
    const label = isArray ? 'array' : describeSchema(field);
    const orNull = nullable || (Array.isArray(field.type) && field.type.includes('null'));
    const row: DocField[] = description
      ? [{ name, type: orNull ? `${label} | null` : label, description }]
      : [];
    const children = isArray
      ? responseFields(doc, field.items, `${name}[].`, depth + 1)
      : responseFields(doc, field, `${name}.`, depth + 1);
    return [...row, ...children];
  });
};

/**
 * A curl command for the operation, filling path parameters and the required query parameters from
 * their examples, plus any optional one marked `x-in-example` (e.g. /v1/benchmark needs role or
 * soc, neither of them required on its own).
 */
export const exampleCurl = (baseUrl: string, path: string, parameters: DocParameter[]): string => {
  let url = path;
  const query: string[] = [];
  for (const parameter of parameters) {
    if (parameter.example === null) {
      continue;
    }
    if (parameter.in === 'path') {
      url = url.replace(`{${parameter.name}}`, encodeURIComponent(parameter.example));
    } else if (parameter.in === 'query' && (parameter.required || parameter.inExample)) {
      query.push(`${parameter.name}=${encodeURIComponent(parameter.example)}`);
    }
  }
  const full = `${baseUrl}${url}${query.length ? `?${query.join('&')}` : ''}`;
  return `curl "${full}" \\\n  -H "Authorization: Bearer $BMR_API_KEY"`;
};

/** Every operation in the document, in path order, ready to render. */
export const flattenOperations = (doc: Json): DocOperation[] => {
  const baseUrl = text(asObject((doc.servers as unknown[] | undefined)?.[0]).url);
  return Object.entries(asObject(doc.paths)).flatMap(([path, rawItem]) => {
    const item = asObject(rawItem);
    return METHODS.filter((method) => item[method]).map((method) => {
      const operation = asObject(item[method]);
      const parameters = ((operation.parameters as unknown[] | undefined) ?? []).map((raw) =>
        toParameter(doc, raw)
      );
      const responses = Object.entries(asObject(operation.responses)).map(([status, raw]) => {
        const response = resolveRef(doc, raw);
        return {
          status,
          description: text(response.description),
          codes: responseCodes(asObject(response.content))
        };
      });
      const success = asObject(resolveRef(doc, asObject(operation.responses)['200']).content);
      const example = asObject(success['application/json']).example;
      const fields = responseFields(doc, asObject(success['application/json']).schema);
      return {
        id: text(operation.operationId) || `${method}-${path}`,
        method: method.toUpperCase(),
        path,
        summary: text(operation.summary),
        description: text(operation.description),
        parameters,
        responses,
        fields,
        exampleRequest: exampleCurl(baseUrl, path, parameters),
        exampleResponse: example === undefined ? null : JSON.stringify(example, null, 2)
      };
    });
  });
};

/**
 * Local text embeddings for the semantic title join. The model runs on this machine through
 * transformers.js (ONNX): no API calls and nothing about the data leaves the laptop. The first run
 * downloads the public model files from Hugging Face into transformers.js's own cache.
 *
 * Embeddings are cached in scripts/career-map/results (gitignored), keyed by model, so a rerun
 * only embeds texts it hasn't seen.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from '@huggingface/transformers';
import type { Vector } from './map';

/** BAAI's bge-small-en-v1.5 (MIT licence), 384 dimensions, 8-bit quantised for speed. */
export const EMBEDDING_MODEL = 'Xenova/bge-small-en-v1.5';
const BATCH = 512;

const cachePaths = (dir: string): { keys: string; vectors: string } => {
  const slug = EMBEDDING_MODEL.replace(/[^a-z0-9]+/gi, '-');
  return {
    keys: join(dir, `embeddings-${slug}.json`),
    vectors: join(dir, `embeddings-${slug}.bin`)
  };
};

const readCache = (dir: string): Map<string, Vector> => {
  const paths = cachePaths(dir);
  const cache = new Map<string, Vector>();
  if (!existsSync(paths.keys) || !existsSync(paths.vectors)) {
    return cache;
  }
  const keys = JSON.parse(readFileSync(paths.keys, 'utf8')) as { dims: number; texts: string[] };
  const bytes = readFileSync(paths.vectors);
  if (
    !Number.isInteger(keys.dims) ||
    keys.dims <= 0 ||
    bytes.byteLength !== keys.texts.length * keys.dims * 4
  ) {
    throw new Error(`The embedding cache in ${dir} is incomplete: delete its embeddings-* files`);
  }
  const all = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  keys.texts.forEach((text, index) =>
    cache.set(text, all.slice(index * keys.dims, (index + 1) * keys.dims))
  );
  return cache;
};

const writeCache = (dir: string, cache: Map<string, Vector>): void => {
  const paths = cachePaths(dir);
  const texts = [...cache.keys()];
  const first = texts[0];
  const dims = first === undefined ? 0 : (cache.get(first)?.length ?? 0);
  const all = new Float32Array(texts.length * dims);
  texts.forEach((text, index) => all.set(cache.get(text) as Vector, index * dims));
  mkdirSync(dir, { recursive: true });
  writeFileSync(paths.keys, JSON.stringify({ model: EMBEDDING_MODEL, dims, texts }));
  writeFileSync(paths.vectors, Buffer.from(all.buffer));
};

/** Unit-length embeddings for every text, from the cache where possible. */
export const embedTexts = async (
  texts: string[],
  cacheDir: string
): Promise<Map<string, Vector>> => {
  const cache = readCache(cacheDir);
  const missing = [...new Set(texts)].filter((text) => !cache.has(text));
  if (missing.length > 0) {
    const extract = await pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8' });
    for (let start = 0; start < missing.length; start += BATCH) {
      const batch = missing.slice(start, start + BATCH);
      const output = await extract(batch, { pooling: 'mean', normalize: true });
      const rows = output.tolist() as number[][];
      batch.forEach((text, index) => {
        const row = rows[index];
        if (!row) {
          throw new Error(`The model returned no embedding for "${text}"`);
        }
        cache.set(text, Float32Array.from(row));
      });
      process.stdout.write(
        `\rEmbedded ${String(start + batch.length)} of ${String(missing.length)}`
      );
    }
    process.stdout.write('\n');
    writeCache(cacheDir, cache);
  }
  return new Map(texts.map((text) => [text, cache.get(text) as Vector]));
};

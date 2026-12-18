import { mkdtempSync, readdirSync, rmSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { extract, pipeline } = vi.hoisted(() => {
  const extract = vi.fn((texts: string[]) =>
    Promise.resolve({ tolist: () => texts.map((text) => [text.length, 1]) })
  );
  return { extract, pipeline: vi.fn(() => Promise.resolve(extract)) };
});
vi.mock('@huggingface/transformers', () => ({ pipeline }));
vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

const { EMBEDDING_MODEL, embedTexts } = await import('../embed');

describe('embedTexts', () => {
  const dirs: string[] = [];
  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'career-map-'));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
    vi.clearAllMocks();
  });

  it('embeds each distinct text once with the local model, then reuses the cache', async () => {
    const dir = tempDir();
    const first = await embedTexts(['ab', 'abc', 'ab'], dir);
    expect(pipeline).toHaveBeenCalledWith('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8' });
    expect(extract).toHaveBeenCalledWith(['ab', 'abc'], { pooling: 'mean', normalize: true });
    expect([...first.get('abc')!]).toEqual([3, 1]);

    const second = await embedTexts(['abc', 'abcd'], dir);
    expect(extract).toHaveBeenLastCalledWith(['abcd'], { pooling: 'mean', normalize: true });
    expect([...second.get('abc')!]).toEqual([3, 1]);
    expect([...second.get('abcd')!]).toEqual([4, 1]);
  });

  it('fails loudly when the model returns fewer rows than texts', async () => {
    extract.mockResolvedValueOnce({ tolist: () => [[1, 1]] });
    await expect(embedTexts(['a', 'b'], tempDir())).rejects.toThrow(
      'The model returned no embedding for "b"'
    );
  });

  it('refuses a cache whose vectors file doesn’t match its keys', async () => {
    const dir = tempDir();
    await embedTexts(['ab', 'abc'], dir);
    const vectors = readdirSync(dir).find((file) => file.endsWith('.bin'))!;
    truncateSync(join(dir, vectors), 8);
    await expect(embedTexts(['ab'], dir)).rejects.toThrow('The embedding cache in');
  });

  it('embeds in batches of 512', async () => {
    const texts = Array.from({ length: 513 }, (_, index) => `t${String(index)}`);
    const vectors = await embedTexts(texts, tempDir());
    expect(extract).toHaveBeenCalledTimes(2);
    expect(extract.mock.calls[1]?.[0]).toEqual(['t512']);
    expect(vectors.size).toBe(513);
  });

  it('skips the model when every text is cached', async () => {
    const dir = tempDir();
    await embedTexts(['ab'], dir);
    pipeline.mockClear();
    expect([...(await embedTexts(['ab'], dir)).get('ab')!]).toEqual([2, 1]);
    expect(pipeline).not.toHaveBeenCalled();
  });
});

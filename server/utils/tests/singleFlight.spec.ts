import { describe, expect, it, vi } from 'vitest';
import { singleFlight } from '../singleFlight';

const deferred = <T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
} => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('singleFlight', () => {
  it('shares one in-flight call between concurrent callers of the same key', async () => {
    const call = deferred<number>();
    const fn = vi.fn(() => call.promise);

    const a = singleFlight('k', fn);
    const b = singleFlight('k', fn);
    call.resolve(42);

    await expect(Promise.all([a, b])).resolves.toEqual([42, 42]);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('calls again once the previous call has resolved', async () => {
    const fn = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);

    expect(await singleFlight('k', fn)).toBe(1);
    expect(await singleFlight('k', fn)).toBe(2);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('shares a rejection, then lets the next caller retry', async () => {
    const call = deferred<number>();
    const failing = vi.fn(() => call.promise);

    const a = singleFlight('k', failing);
    const b = singleFlight('k', failing);
    call.reject(new Error('provider down'));

    await expect(a).rejects.toThrow('provider down');
    await expect(b).rejects.toThrow('provider down');
    expect(failing).toHaveBeenCalledTimes(1);
    await expect(singleFlight('k', () => Promise.resolve(7))).resolves.toBe(7);
  });

  it('keeps different keys independent', async () => {
    const first = deferred<string>();
    const fnA = vi.fn(() => first.promise);
    const fnB = vi.fn().mockResolvedValue('b');

    const a = singleFlight('a', fnA);
    await expect(singleFlight('b', fnB)).resolves.toBe('b');
    first.resolve('a');

    await expect(a).resolves.toBe('a');
    expect(fnA).toHaveBeenCalledTimes(1);
    expect(fnB).toHaveBeenCalledTimes(1);
  });
});

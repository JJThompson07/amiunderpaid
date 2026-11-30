// Per-instance request coalescing (openspec reed-percentiles-and-geo-cascade, design D1): callers
// asking for the same key while a call is in flight share its promise, so concurrent requests for
// one live search cost one provider search. The entry is dropped when the promise settles, so a
// failure is never cached and the next caller tries again.
const inFlight = new Map<string, Promise<unknown>>();

export const singleFlight = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) {
    return pending;
  }
  const promise = fn().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
};

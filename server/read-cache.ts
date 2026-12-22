type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

const entries = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

export function readCached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const hit = entries.get(key) as CacheEntry<T> | undefined;
  if (hit && hit.expiresAt > now) return Promise.resolve(hit.value);
  if (hit) entries.delete(key);

  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) return pending;

  const promise = loader()
    .then((value) => {
      entries.set(key, { value, expiresAt: Date.now() + ttlMs });
      return value;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, promise);
  return promise;
}

export function invalidateReadCache(ownerId: string): void {
  for (const key of entries.keys()) {
    if (key.startsWith(`${ownerId}:`) || key === ownerId) entries.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (key.startsWith(`${ownerId}:`) || key === ownerId) inFlight.delete(key);
  }
}

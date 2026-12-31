export function createLiteratureRateLimiter({
  clock = () => Date.now(),
  limit = 30,
  maxBuckets = 10_000,
  windowMs = 60_000
} = {}) {
  if (typeof clock !== "function") throw new TypeError("clock must be a function");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("limit must be a positive integer");
  if (!Number.isSafeInteger(maxBuckets) || maxBuckets < 1) throw new TypeError("maxBuckets must be a positive integer");
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new TypeError("windowMs must be positive");

  const buckets = new Map();
  let lastSweepAt = null;

  function pruneExpired(now) {
    const cutoff = now - windowMs;
    for (const [key, timestamps] of buckets) {
      const active = timestamps.filter((timestamp) => timestamp > cutoff);
      if (active.length === 0) {
        buckets.delete(key);
      } else if (active.length !== timestamps.length) {
        buckets.set(key, active);
      }
    }
    lastSweepAt = now;
  }

  function touchBucket(key, timestamps) {
    buckets.delete(key);
    buckets.set(key, timestamps);
  }

  return Object.freeze({
    get size() {
      return buckets.size;
    },
    tryConsume(operation, userId) {
      const now = clock();
      if (buckets.size === 0) {
        lastSweepAt = now;
      } else if (now - lastSweepAt >= windowMs || now < lastSweepAt) {
        pruneExpired(now);
      }
      const key = JSON.stringify([String(operation), String(userId)]);
      const active = (buckets.get(key) ?? []).filter((timestamp) => timestamp > now - windowMs);
      if (active.length >= limit) {
        touchBucket(key, active);
        return false;
      }
      if (!buckets.has(key) && buckets.size >= maxBuckets) {
        pruneExpired(now);
        while (buckets.size >= maxBuckets) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey === undefined) break;
          buckets.delete(oldestKey);
        }
      }
      active.push(now);
      touchBucket(key, active);
      return true;
    }
  });
}

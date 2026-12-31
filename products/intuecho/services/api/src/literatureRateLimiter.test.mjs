import assert from "node:assert/strict";
import test from "node:test";
import { createLiteratureRateLimiter } from "./literatureRateLimiter.mjs";

test("limits each literature operation independently per user and resets expired buckets", () => {
  let now = 1_000;
  const limiter = createLiteratureRateLimiter({
    clock: () => now,
    limit: 30,
    windowMs: 60_000
  });

  for (let call = 0; call < 30; call += 1) {
    assert.equal(limiter.tryConsume("resolve", "user-1"), true);
  }
  assert.equal(limiter.tryConsume("resolve", "user-1"), false);
  assert.equal(limiter.tryConsume("confirm", "user-1"), true);
  assert.equal(limiter.tryConsume("resolve", "user-2"), true);

  now += 60_000;
  assert.equal(limiter.tryConsume("resolve", "user-1"), true);
});

test("reclaims expired user buckets instead of growing unboundedly", () => {
  let now = 1_000;
  const limiter = createLiteratureRateLimiter({
    clock: () => now,
    limit: 5,
    windowMs: 60_000
  });

  for (let index = 0; index < 100; index += 1) {
    assert.equal(limiter.tryConsume("resolve", `user-${index}`), true);
  }
  assert.equal(limiter.size, 100);

  now += 60_000;
  assert.equal(limiter.tryConsume("resolve", "user-fresh"), true);
  assert.equal(limiter.size, 1);
});

test("enforces maxBuckets by reclaiming expired entries first and then evicting the oldest bucket", () => {
  assert.throws(() => createLiteratureRateLimiter({ maxBuckets: 0 }), TypeError);
  assert.throws(() => createLiteratureRateLimiter({ maxBuckets: -1 }), TypeError);
  assert.throws(() => createLiteratureRateLimiter({ maxBuckets: 1.5 }), TypeError);

  let now = 1_000;
  const limiter = createLiteratureRateLimiter({
    clock: () => now,
    limit: 2,
    maxBuckets: 3,
    windowMs: 60_000
  });

  assert.equal(limiter.tryConsume("resolve", "u1"), true);
  assert.equal(limiter.tryConsume("resolve", "u2"), true);
  assert.equal(limiter.tryConsume("resolve", "u3"), true);
  assert.equal(limiter.size, 3);

  // Refresh u1 to hit its limit so u2 becomes the oldest untouched bucket.
  assert.equal(limiter.tryConsume("resolve", "u1"), true);
  assert.equal(limiter.tryConsume("resolve", "u1"), false);

  assert.equal(limiter.tryConsume("resolve", "u4"), true);
  assert.equal(limiter.size, 3);
  assert.equal(limiter.tryConsume("resolve", "u1"), false);

  now += 60_000;
  assert.equal(limiter.tryConsume("resolve", "u5"), true);
  assert.equal(limiter.size, 1);
});

test("isolates composite keys containing colons and stays safe across clock step-backs", () => {
  let now = 10_000;
  const limiter = createLiteratureRateLimiter({
    clock: () => now,
    limit: 1,
    windowMs: 60_000
  });

  assert.equal(limiter.tryConsume("a:b", "c"), true);
  assert.equal(limiter.tryConsume("a:b", "c"), false);
  assert.equal(limiter.tryConsume("a", "b:c"), true);
  assert.equal(limiter.tryConsume("resolve", "service:actor"), true);
  assert.equal(limiter.tryConsume("resolve:service", "actor"), true);

  // Clock steps backward: existing bucket stays enforced and later expires normally.
  now = 5_000;
  assert.equal(limiter.tryConsume("a:b", "c"), false);

  now = 70_000;
  assert.equal(limiter.tryConsume("a:b", "c"), true);
  assert.equal(limiter.size, 1);
});

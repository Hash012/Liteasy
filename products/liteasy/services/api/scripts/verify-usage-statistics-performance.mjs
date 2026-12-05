import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import pg from "pg";
import { CloudUsageStatistics } from "../src/cloudUsageStatistics.mjs";
import { migratePostgres } from "../src/migrations.mjs";

const connectionString = process.env.LITEASY_MODEL_TEST_DATABASE_URL;
const url = new URL(connectionString);
assert.match(url.hostname, /^(localhost|127\.0\.0\.1|\[::1\])$/);
assert.match(url.pathname, /_test$/);
assert.equal(url.search, "");
const schema = `usage_perf_${randomUUID().replaceAll("-", "")}`;
const owner = new pg.Pool({ connectionString });
const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},public` });
const plans = new Set();
try {
  await owner.query(`CREATE SCHEMA ${schema}`);
  await migratePostgres(pool);
  await pool.query(`
    INSERT INTO cloud_model_directory_snapshot(synced_at) VALUES (now());
    INSERT INTO cloud_model_directory_accounts(subject_id, display_name, registered_at)
      SELECT 'account-' || i, 'Reader ' || i, now() - interval '400 days' FROM generate_series(1, 100000) i;
    INSERT INTO cloud_model_user_days(subject_id, usage_day, input_tokens, output_tokens)
      SELECT 'account-' || i, (now() AT TIME ZONE 'Asia/Shanghai')::date - (j - 1),
        (i * j) % 130000, 7 FROM generate_series(1, 100000) i CROSS JOIN generate_series(1, 10) j;
    INSERT INTO cloud_model_user_totals
      SELECT subject_id, sum(total_tokens) FROM cloud_model_user_days GROUP BY subject_id;
    INSERT INTO cloud_model_platform_days(usage_day, input_tokens, output_tokens)
      SELECT usage_day, sum(input_tokens), sum(output_tokens) FROM cloud_model_user_days GROUP BY usage_day;
    UPDATE cloud_model_statistics SET started_at = now() - interval '400 days';
    ANALYZE cloud_model_directory_accounts;
    ANALYZE cloud_model_user_days;
    ANALYZE cloud_model_user_totals;
    ANALYZE cloud_model_platform_days;
  `);
  for (const sql of [
    "SELECT * FROM cloud_model_user_days WHERE usage_day = (now() AT TIME ZONE 'Asia/Shanghai')::date AND total_tokens > 0 ORDER BY total_tokens DESC, subject_id LIMIT 11",
    "SELECT * FROM cloud_model_user_days WHERE subject_id = 'account-1' AND usage_day >= current_date - 30",
    "SELECT * FROM cloud_model_user_totals ORDER BY total_tokens DESC, subject_id LIMIT 11"
  ]) {
    const { rows } = await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
    const collect = (node) => {
      if (node["Index Name"]) plans.add(node["Index Name"]);
      for (const child of node.Plans ?? []) collect(child);
    };
    collect(rows[0]["QUERY PLAN"][0].Plan);
  }
  assert.ok(plans.has("cloud_model_user_days_rank"));
  assert.ok(plans.has("cloud_model_user_days_pkey"));
  assert.ok(plans.has("cloud_model_user_totals_rank"));
  const stats = new CloudUsageStatistics(pool, null, { enabled: true });
  const samples = {};
  for (const [name, kind, query] of [
    ["platformTrend", "trend", { days: "30" }],
    ["userTrend", "trend", { days: "30", subject: "account-1" }],
    ["ranking", "ranking", {}],
    ["days", "days", { sort: "highest" }],
    ["totalPage", "users", { sort: "highest" }],
    ["dailyPage", "users", { sort: "dailyHighest" }],
    ["deepTotalPage", "users", { sort: "highest", page: "5000" }]
  ]) {
    const elapsed = [];
    for (let i = 0; i < 25; i++) {
      const start = performance.now();
      const result = await stats.query(kind, new URLSearchParams(query));
      elapsed.push(performance.now() - start);
      assert.ok(result.rows.length > 0);
    }
    elapsed.sort((a, b) => a - b);
    samples[name] = Math.round(elapsed[Math.ceil(elapsed.length * .95) - 1] * 10) / 10;
  }
  console.log(JSON.stringify({ users: 100_000, userDays: 1_000_000, samplesPerQuery: 25, p95Ms: samples, indexes: [...plans] }));
  assert.ok(Object.values(samples).every((ms) => ms < 500), "Usage query p95 exceeded 500 ms");
} finally {
  await pool.end();
  try { await owner.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } finally { await owner.end(); }
}

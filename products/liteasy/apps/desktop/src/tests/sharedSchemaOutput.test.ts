// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { writeSharedSchema } from "../../scripts/write-shared-schema";

test("local preflight compares shared schemas without rewriting, replacing or restoring them", ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), "liteasy-schema-"));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "sample.schema.json");
  const generate = () => writeSharedSchema(file, { type: "object" });
  vi.stubEnv("LITEASY_CHECK_SHARED_SCHEMAS", undefined);
  generate();
  expect(readFileSync(file, "utf8")).toBe('{\n  "type": "object"\n}\n');

  vi.stubEnv("LITEASY_CHECK_SHARED_SCHEMAS", "1");
  utimesSync(file, 1000, 1000);
  const modified = statSync(file).mtimeMs;
  generate();
  expect(statSync(file).mtimeMs).toBe(modified);

  writeFileSync(file, "unsaved changes");
  expect(generate).toThrow("sample.schema.json");
  expect(readFileSync(file, "utf8")).toBe("unsaved changes");
  unlinkSync(file);
  expect(generate).toThrow("sample.schema.json");
  expect(existsSync(file)).toBe(false);
});

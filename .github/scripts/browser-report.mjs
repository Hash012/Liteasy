export function* browserEntries(suite) {
  for (const spec of suite.specs ?? []) {
    const file = (spec.file ?? suite.file).replaceAll("\\", "/");
    if (!spec.id || !spec.tests?.length) throw new Error("Invalid browser spec " + file);
    for (const test of spec.tests) {
      yield { file, key: JSON.stringify([file, spec.id, test.projectId]), ok: spec.ok, test };
    }
  }
  for (const child of suite.suites ?? []) yield* browserEntries(child);
}

export function browserCases(report, expected = [], discovery = false) {
  const cases = new Set(), files = new Set();
  for (const { file, key, ok, test } of browserEntries(report)) {
    if (!ok) throw new Error("Invalid browser spec " + file);
    files.add(file);
    if (cases.has(key)) throw new Error("Duplicate browser test " + key);
    if (!discovery && (test.status !== "expected" || test.expectedStatus !== "passed" ||
        test.results?.length !== 1 || test.results[0].status !== "passed" ||
        (test.results[0].retry ?? 0) !== 0)) throw new Error("Browser test did not pass " + key);
    cases.add(key);
  }
  const stats = report.stats;
  if (!cases.size || report.errors?.length || (!discovery &&
      (stats?.expected !== cases.size || stats.unexpected || stats.skipped || stats.flaky))) throw new Error("Browser tests missing, skipped or unstable");
  for (const file of expected) {
    if (!files.has(file.replace(/^src\/tests\/browser\//, ""))) throw new Error("Missing browser spec " + file);
  }
  if (expected.length && files.size !== expected.length) throw new Error("Unexpected browser selection");
  return [...cases].sort();
}

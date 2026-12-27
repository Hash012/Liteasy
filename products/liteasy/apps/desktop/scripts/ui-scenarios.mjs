// Expected observations are independent of Playwright discovery and source diffs.
import { readFileSync } from "node:fs";

const quick = "quickAsk.browser.spec.ts";
const shared = "src/app/shared/ui/productPrimitives.tsx";
export const scenarios = [
  ...[320, 448, 768, 1440].flatMap(width => ["light", "dark", "forced"].map(theme => ({
    rule: "primary-action", surface: "quick-ask", host: width < 560 ? "sheet" : "popover",
    environment: width + "x800/" + theme, state: "ready",
    source: "src/app/features/pdf/QuickAskSurface.tsx", spec: quick,
    title: "quick ask " + width + "px " + theme + " keeps primary action and keyboard accessible",
    trigger: "选中 PDF 文字并打开速问", assertion: "主操作在视口中，窄窗为对话框",
  }))),
  ...[320, 400, 520].map(width => ({
    rule: "focus-return", surface: "context-actions", host: "list", environment: width + "px/light",
    state: "closed", source: shared, spec: "progressiveDisclosure.browser.spec.ts",
    title: "context actions preserve geometry and portal focus at " + width + "px",
    trigger: "条目更多操作 → Enter → Escape", assertion: "焦点返回当前条目操作",
  })),
  {
    rule: "focus-return", surface: "context-actions", host: "nested-list", environment: "1280x720/light",
    state: "closed", source: shared, spec: "controlReviewV2.browser.spec.ts",
    title: "nested owners, portal focus, required submission, section drafts and local errors",
    trigger: "内层一 → Enter → Escape", assertion: "焦点返回内层按钮且相邻操作保持隐藏",
  },
];
export const scenarioKey = item => [item.rule, item.surface, item.host, item.state, item.environment].join("/");
export const scenarioSpecs = [...new Set(scenarios.map(item => item.spec))];

function* entries(suite) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests) yield { file: (spec.file ?? suite.file).replaceAll("\\", "/"), title: spec.title, test };
  }
  for (const child of suite.suites ?? []) yield* entries(child);
}
function isPng(file) {
  if (!file) return false;
  const bytes = readFileSync(file);
  return bytes.length > 32 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
    && bytes.subarray(-8).toString("hex") === "49454e44ae426082";
}

export function observations(report, expected = scenarios, image = isPng) {
  const tests = [...entries(report)];
  const seen = new Set();
  return expected.map(item => {
    const key = scenarioKey(item);
    if (seen.has(key)) throw new Error("Duplicate UI scenario " + key);
    seen.add(key);
    const matches = tests.filter(test => test.file === item.spec && test.title === item.title);
    if (!matches.length) return { ...item, key, status: "missing" };
    if (matches.length !== 1) return { ...item, key, status: "duplicate" };
    const { test } = matches[0];
    const result = test.results?.[0];
    const steps = result?.steps?.filter(step => step.title === key && !step.error) ?? [];
    const images = result?.attachments?.filter(file => file.name === key && file.contentType === "image/png") ?? [];
    const passed = test.status === "expected" && test.expectedStatus === "passed" &&
      test.results.length === 1 && result.status === "passed" && result.retry === 0 &&
      steps.length === 1 && images.length === 1 && image(images[0].path);
    return { ...item, key, status: passed ? "passed" : "failed", screenshot: images[0]?.path };
  });
}

// Discovery is complete before sharding. On a shard, verify each executed case.
// The existing CI aggregator enforces equality of the union of shard IDs and discovery.
export function requireScenarios(report, selected, phase) {
  const tests = [...entries(report)];
  const expected = scenarios.filter(item => selected.includes("src/tests/browser/" + item.spec));
  for (const item of expected) {
    const hits = tests.filter(test => test.file === item.spec && test.title === item.title);
    if (phase === "shard" && !hits.length) continue;
    if (hits.length !== 1 || (phase !== "discovery" && observations(report, [item])[0].status !== "passed")) {
      throw new Error("Missing or invalid UI observation " + scenarioKey(item) + " in " + item.spec);
    }
  }
}

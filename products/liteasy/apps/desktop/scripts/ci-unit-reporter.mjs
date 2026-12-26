import { appendFileSync } from "node:fs";
import { relative } from "node:path";

// Capture collection before each module executes, independently of the final
// JSON report. A second full Vitest collection would re-import every test file.
export default class DesktopUnitReporter {
  onTestModuleCollected(module) {
    const file = relative(process.cwd(), module.moduleId).replaceAll("\\", "/");
    const cases = Array.from(module.children.allTests(), test => {
      const titles = [test.name];
      for (let suite = test.parent; suite.type !== "module"; suite = suite.parent) titles.unshift(suite.name);
      return [file, titles.join(" ")];
    });
    appendFileSync(process.env.LITEASY_CI_COLLECTION, JSON.stringify(cases) + "\n");
  }
}

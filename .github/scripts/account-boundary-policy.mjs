import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { postgresCases } from "./account-postgres-cases.mjs";

const clients = ["desktop", "admin", "mobile"];
const authorityInputs = [
  "products/liteasy/services/api/", "products/liteasy/packages/shared/", "platform/identity-service/",
  "deployment/local/", ".github/scripts/account-", ".github/scripts/run-account-", ".github/workflows/account-cloud-community"
];
const desktopBoundary = /(?:account|session|auth|identity|cloud|community|forum|publication|organization|transfer|provenance|source|resourceReference|operation|(?<!work)space|permission|personalCenter|capability|policy|agent|local-mcp|workflow|features\/objects\/|device-?control|deviceExecutor|inbox)/i;
const clientBoundary = /(?:account|adminWorkspace|access|api\.|auth|audit|cloud|device|forum|identity|inbox|organization|permission|provider|quota|session|sync|tasks?|useAdminPage|runtimeConfig|^src\/types\.ts$|(?:^|\/)App(?:Shell)?\.tsx)/i;
const config = /(?:package(?:-lock)?\.json|\.nvmrc|tsconfig|vitest)/;

// Paths are data, never shell fragments. The caller supplies the complete candidate diff.
export function requiredAccountSuites(paths, { all = false } = {}) {
  const chosen = new Set();
  let services = all;
  if (all) clients.forEach((client) => chosen.add(client));
  for (const file of paths) {
    if (authorityInputs.some((prefix) => file.startsWith(prefix)) ||
        (file.startsWith("products/intuecho/") && !file.startsWith("products/intuecho/apps/web/")) ||
        file === "products/liteasy/apps/desktop/.nvmrc") {
      services = true;
      clients.forEach((client) => chosen.add(client));
      continue;
    }
    if (/^products\/liteasy\/packages\/(?:device-control\/|reading-core\/src\/annotationPublication\.)/.test(file)) {
      services = true;
      chosen.add("desktop");
    }
    const match = /^products\/liteasy\/apps\/(desktop|admin|mobile)\/(.*)$/.exec(file);
    if (!match) continue;
    const [, client, relative] = match;
    if (client !== "desktop") chosen.add(client);
    // The admin preview imports renderers, their types and transitive dependencies.
    if (client === "desktop" && /^(?:src\/app\/features\/visualization\/|package(?:-lock)?\.json$)/.test(relative)) chosen.add("admin");
    if (/\.(?:css|svg|png|webp|ico)$/i.test(relative)) continue;
    if (config.test(relative) || (client === "desktop" ? desktopBoundary : clientBoundary).test(relative)) {
      services = true;
      chosen.add(client);
    }
  }
  return { services, clients: clients.filter((client) => chosen.has(client)) };
}

export function assertAccountGate(policy, results, reports, checkout) {
  const selected = policy.clients;
  if (typeof policy.services !== "boolean" || !Array.isArray(selected) || (!policy.services && !selected.length) ||
      new Set(selected).size !== selected.length || selected.some((client) => !clients.includes(client))) {
    throw new Error("Invalid or empty account plan");
  }
  for (const [job, needed] of [["isolated-services", policy.services], ["client-contracts", selected.length > 0]]) {
    const status = results?.[job]?.result;
    if (needed ? status !== "success" : !["success", "skipped"].includes(status)) {
      throw new Error(`Required account boundary job did not succeed: ${job}`);
    }
  }
  const suites = [...selected];
  if (policy.services) suites.push("services-unit", "services-postgres", "postgres-cases");
  for (const suite of suites) {
    const report = reports[suite];
    if (report?.suite !== suite || report.status !== "pass" || report.dirtyDiffHash ||
        report.testedCommit !== checkout.commit || report.tree !== checkout.tree) {
      throw new Error(`Missing or mismatched account report: ${suite}`);
    }
    if (suite !== "postgres-cases" && (!Array.isArray(report.results) || !report.results.length ||
        report.results.some((step) => step.status !== "pass" || step.exitCode !== 0))) {
      throw new Error(`Incomplete command report: ${suite}`);
    }
    if (clients.includes(suite) && !report.results.some((step) => Number.isSafeInteger(step.passed) && step.passed > 0)) {
      throw new Error(`No tests executed in client report: ${suite}`);
    }
    if (suite === "postgres-cases" && (!Array.isArray(report.passed) ||
        report.passed.length !== Object.keys(postgresCases).length || !Object.keys(postgresCases).every((id) => report.passed.includes(id)))) {
      throw new Error("Missing required PostgreSQL case report");
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] !== "--gate") throw new Error("Expected --gate");
  const policy = { services: JSON.parse(process.env.ACCOUNT_SERVICES), clients: JSON.parse(process.env.ACCOUNT_CLIENTS) };
  const reports = {};
  for (const suite of [...clients, "services-unit", "services-postgres", "postgres-cases"]) {
    const file = path.join(process.env.REPORTS, `${suite}.json`);
    try {
      reports[suite] = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const rev = (ref) => execFileSync("git", ["rev-parse", ref], { encoding: "utf8" }).trim();
  assertAccountGate(policy, JSON.parse(process.env.CI_RESULTS), reports, { commit: rev("HEAD"), tree: rev("HEAD^{tree}") });
}

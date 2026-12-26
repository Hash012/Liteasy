import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { root } from "./repository.mjs";

const agents = path.join(root, ".agents");
const read = file => readFileSync(path.join(agents, file), "utf8");
const registry = JSON.parse(read("skills.lock.json"));
const skills = [...registry.local_skills, ...registry.skills];

test("the catalog and registry expose each installed skill once under its real name", () => {
  const folders = readdirSync(path.join(agents, "skills"), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name);
  const catalog = read("CATALOG.md");
  const listed = [...catalog.matchAll(/\]\(skills\/([^/]+)\/SKILL\.md\)/g)].map(match => match[1]);
  assert.deepEqual(skills.map(skill => skill.name).sort(), folders.sort());
  assert.deepEqual(listed.sort(), folders);
  for (const skill of skills) {
    assert.equal(skill.path, "skills/" + skill.name);
    const header = read(skill.path + "/SKILL.md").match(/^---\r?\n([\s\S]+?)\r?\n---\r?\n/);
    assert.ok(header, skill.name);
    assert.equal(header[1].match(/^name:\s*(\S+)/m)?.[1], skill.name);
    assert.match(header[1], /^description: +\S/m, skill.name);
  }
});

test("curated skills identify a pinned source, its license and any local adaptation", () => {
  const notices = read("THIRD_PARTY_NOTICES.md");
  for (const skill of registry.skills) {
    const source = registry.sources[skill.source];
    assert.ok(source, skill.name);
    assert.match(source.commit, /^[0-9a-f]{40}$/);
    assert.ok(notices.includes(source.repository + "/tree/" + source.commit), skill.name);
    assert.ok(read(source.license).trim() && notices.includes(source.license), skill.name);
    assert.equal(path.posix.basename(skill.upstream_path), skill.name);
    if (skill.changes) assert.ok(notices.includes(skill.name), skill.name);
  }
});

test("repository instructions, skill resources and script docs have no dangling local links", () => {
  const files = readdirSync(agents, { recursive: true }).filter(file => file.endsWith(".md"));
  for (const file of ["../AGENTS.md", "../development/scripts/README.md", ...files]) {
    const markdown = read(file).replace(/```[\s\S]*?```/g, "");
    for (const [, link] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|mailto:|#)/.test(link)) continue;
      const target = path.resolve(agents, path.dirname(file), decodeURIComponent(link.split("#")[0]));
      assert.ok(existsSync(target), file + " -> " + link);
    }
  }
});

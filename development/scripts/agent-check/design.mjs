import { createRequire } from "node:module";
import path from "node:path";
import { loadTypeScript } from "../../../products/liteasy/apps/desktop/scripts/ui-control-scanner.mjs";
import { desktop, root } from "./repository.mjs";

const ts = loadTypeScript(root);
const requireDesktop = createRequire(path.join(root, desktop, "package.json"));
const postcss = createRequire(requireDesktop.resolve("vite/package.json"))("postcss");
const otherIcons = /^(?:lucide(?:-react)?|react-icons|@heroicons|@fortawesome|@phosphor-icons|@tabler\/icons-react|@mui\/icons-material|@ant-design\/icons)(?:\/|$)/;
const buttons = new Set(["button", "Button", "ActionButton", "IconAction", "ToggleButton", "ToolbarButton", "MenuButton"]);
const emoji = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u;

function attribute(tag, name) {
  const attr = tag.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText() === name);
  if (!attr) return "";
  if (!attr.initializer) return "true";
  const value = ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer;
  if (!value) return "";
  if (ts.isStringLiteralLike(value)) return value.text.trim();
  return /^(?:null|undefined|false)$/.test(value.getText()) ? "" : value.getText();
}

function inspectSource(file, text, report) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const aliases = new Map();
  function warn(node, rule, message) {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart());
    report(rule, line + 1, node.getText().replace(/\s+/g, " "), message, character + 1);
  }
  function inspectModule(node, specifier) {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    const module = specifier.text;
    if (file.includes("/src/app/features/") && module.startsWith(".")) {
      const target = path.posix.join(path.posix.dirname(file), module);
      const layout = desktop + "/src/app/layout";
      if (target === layout || target.startsWith(layout + "/")) {
        warn(node, "feature-layout", "feature 不能导入布局层。请由 controller 协调，或把公用接口放到 shared。");
      }
    }
    if (otherIcons.test(module)) {
      warn(node, "icon-library", "桌面图标请使用 @fluentui/react-icons，避免混入另一套图标。");
    }
  }
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const imports = statement.importClause?.namedBindings;
    if (imports && ts.isNamedImports(imports)) {
      for (const item of imports.elements) aliases.set(item.name.text, item.propertyName?.text ?? item.name.text);
    }
  }
  function name(tag) {
    const local = tag.tagName.getText().split(".").at(-1);
    return aliases.get(local) ?? local;
  }
  const primaryGroups = new Set();
  function inspect(tag) {
    const type = name(tag);
    const has = key => attribute(tag, key);
    if (tag.attributes.properties.some(ts.isJsxSpreadAttribute)) return;
    const click = has("onClick");
    if (["div", "span", "li"].includes(type) && click &&
        !/=>\s*\{?\s*\w+\.stopPropagation\(\)\s*;?\s*\}?$/.test(click) &&
        (!has("tabIndex") || (!has("onKeyDown") && !has("onKeyUp")))) {
      warn(tag, "pointer-only", "点击区域可能无法用键盘操作。优先使用 ActionButton，并验证 Tab、Enter 和空格键。");
    }
    if (!buttons.has(type)) return;
    const element = ts.isJsxOpeningElement(tag) ? tag.parent : tag;
    if (has("appearance") === "primary" && (ts.isJsxElement(element.parent) || ts.isJsxFragment(element.parent))) {
      if (primaryGroups.has(element.parent)) {
        warn(tag, "primary-actions", "同组有多个主按钮。检查是否只有一个主任务，或将同等重要的操作改成相同的次级样式。");
      }
      primaryGroups.add(element.parent);
    }
    const children = (element.children ?? []).filter(child =>
      !(ts.isJsxText(child) && !child.text.trim()) && !(ts.isJsxExpression(child) && !child.expression));
    const iconChild = child => (ts.isJsxSelfClosingElement(child) && /(?:Regular|Filled|Icon|^svg)$/.test(name(child))) ||
      (ts.isJsxElement(child) && name(child.openingElement) === "svg");
    const emojiChild = child => ts.isJsxText(child) && emoji.test(child.text);
    if (children.some(emojiChild) || emoji.test(has("icon"))) {
      warn(tag, "emoji-icon", "按钮中发现 emoji，请用 Fluent 图标表达操作。");
    }
    const iconOnly = type === "IconAction" || (!has("children") &&
      (has("icon") || children.length) && children.every(child =>
        iconChild(child) || (emojiChild(child) && !/[\p{L}\p{N}]/u.test(child.text))));
    if (!iconOnly) return;
    const parent = ts.isJsxElement(element.parent) ? element.parent.openingElement : null;
    const tooltip = parent && name(parent) === "Tooltip" && attribute(parent, "content");
    const labeled = type === "IconAction" ? has("label") :
      has("aria-label") || has("aria-labelledby") || (tooltip && attribute(parent, "relationship") === "label");
    const hint = type === "IconAction" ? has("label") : tooltip || has("title");
    if (!labeled || !hint) {
      const missing = [!labeled && "可访问名称", !hint && "悬浮提示"].filter(Boolean).join("和");
      warn(tag, "icon-action", "图标按钮缺少" + missing + "。可复用 IconAction 并提供非空 label。");
    }
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) inspectModule(node, node.moduleSpecifier);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) inspectModule(node, node.arguments[0]);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) inspectModule(node, node.argument.literal);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) inspect(node);
    if (ts.isJsxText(node) && !/\/features\/(?:help|onboarding)\//.test(file) &&
        /(?:\bTODO\b|\bWIP\b|开发中|尚未实现|占位文案|点击此处以)/i.test(node.text)) {
      warn(node, "ui-copy", "检查这段常驻文案。移除开发状态或重复操作说明，保留必要的输入要求和错误恢复指引。");
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function inspectCss(file, text, report) {
  const tree = postcss.parse(text, { from: file });
  tree.walkDecls(decl => {
    const { prop, value, parent } = decl;
    const selector = parent.selector ?? "";
    const key = [selector, prop, value].join(" ");
    if (prop === "border-radius" && /^\d+(?:\.\d+)?px$/.test(value) &&
        /(?:panel|dialog|surface|drawer|card|popover)\b[^\s>+~]*(?:,|$)/i.test(selector) && parseFloat(value) > 8) {
      report("panel-radius", decl.source.start.line, key, "面板圆角超过 8px，请核对 Fluent 2 的 4–8px 基线和现有样式变量。");
    }
    if (/^outline(?:-style|-width)?$/.test(prop) && /^(?:0(?:px)?|none)$/.test(value) &&
        /:focus\b/.test(selector) && !parent.nodes.some(node =>
          /^(box-shadow|border(?:-color)?)$/.test(node.prop) && !/^(none|0|transparent)$/.test(node.value))) {
      report("focus-visible", decl.source.start.line, key, "焦点轮廓被移除，请用键盘确认仍有清晰可见的焦点指示。");
    }
  });
}

// Compare occurrences instead of line numbers. Removing a surrounding Tooltip can
// introduce a finding on a button whose own line never changed.
export function reviewDesign(file, text, before = "") {
  const inspect = file.endsWith(".css") ? inspectCss : inspectSource;
  const previous = new Map();
  const findings = [];
  if (before) inspect(file, before, (rule, line, anchor, message) => {
    const key = rule + "\0" + anchor + "\0" + message;
    previous.set(key, (previous.get(key) ?? 0) + 1);
  });
  inspect(file, text, (rule, line, anchor, message, column) => {
    const key = rule + "\0" + anchor + "\0" + message;
    if (previous.get(key)) previous.set(key, previous.get(key) - 1);
    else findings.push({ severity: rule === "feature-layout" ? "error" : "warning", rule, file, line, column, message });
  });
  return findings;
}

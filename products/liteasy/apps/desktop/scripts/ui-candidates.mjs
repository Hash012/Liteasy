import ts from "typescript";
import { posix } from "node:path";

// Keep each use, including unknown wrappers. An import alone never earns a pass.
export function controlUses(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = new Map(), uses = [], occurrences = new Map();
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node) || !node.importClause) continue;
    const from = node.moduleSpecifier.text, bindings = node.importClause.namedBindings;
    if (node.importClause.name) imports.set(node.importClause.name.text, { from, name: "default" });
    if (bindings && ts.isNamespaceImport(bindings)) imports.set(bindings.name.text, { from, name: "*" });
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) imports.set(item.name.text, { from, name: (item.propertyName ?? item.name).text });
    }
  }
  function visit(node, owner = "module", parent = "") {
    if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name) owner = node.name.getText(source);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) || ts.isCallExpression(node)) {
      const call = ts.isCallExpression(node);
      const tag = (call ? node.expression : node.tagName).getText(source);
      const [base, member] = tag.split(".");
      const binding = imports.get(base);
      const name = binding?.name === "*" ? member : binding?.name ?? tag;
      const native = /^(button|input|textarea|select|a|details|form|summary)$/.test(tag);
      const interactive = !call && node.attributes.properties.some(attr =>
        ts.isJsxAttribute(attr) && /^(onClick|onKeyDown|onPointerDown|role|tabIndex)$/.test(attr.name.getText(source)));
      if (call ? name === "createPortal" : native || interactive || /^[A-Z]/.test(tag) || member) {
        const from = binding?.from ?? "";
        const target = from.startsWith(".") ? posix.join(posix.dirname(file), from) : from;
        const rule = /Portal|Dialog|Popover|Drawer|Overlay|Menu/.test(name) ? "overlay"
          : native || interactive || /Button|Action|Trigger/.test(name) ? "primary-action" : "review";
        const key = [file, owner, parent, tag].join("#");
        const index = (occurrences.get(key) ?? 0) + 1;
        occurrences.set(key, index);
        uses.push({ id: key + "#" + index, rule, owner, tag, name, target, parent,
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
      }
    }
    const next = ts.isJsxElement(node) ? node.openingElement.tagName.getText(source) : parent;
    ts.forEachChild(node, child => visit(child, owner, next));
  }
  visit(source);
  return uses;
}

export function registryEntries(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const rows = [];
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const fields = Object.fromEntries(node.properties.filter(ts.isPropertyAssignment).map(prop =>
        [prop.name.getText(source), prop.initializer]));
      if (fields.id && ts.isStringLiteral(fields.id) && (fields.allowedRegions || fields.category)) {
        const allowed = fields.allowedRegions?.getText(source);
        rows.push({ id: file + "#" + fields.id.text, file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          host: allowed ? "dock" : "settings", regions: allowed === "sideToolRegions" ? ["left", "main", "right", "bottom"]
            : allowed?.match(/left|main|right|bottom/g), trigger: (allowed ? "打开面板 " : "设置 → ") + fields.id.text });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return rows;
}

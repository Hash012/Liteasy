// Older saved results mix unwrapped TeX with delimited expressions and prose.
const mathDelimiters = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g;
const proseBoundary = /([\p{Script=Han}，。；：！？、]+)/gu;

export function variableMathParts(value: string) {
  const parts: { text: string; math: boolean }[] = [];
  for (const [index, part] of value.split(mathDelimiters).entries()) {
    if (!part) continue;
    if (index % 2) {
      const width = part.startsWith("$") && !part.startsWith("$$") ? 1 : 2;
      parts.push({ text: part.slice(width, -width).trim(), math: true });
      continue;
    }
    const fragments = part.includes("\\text{") ? [part] : part.split(proseBoundary);
    for (const text of fragments) {
      if (!text) continue;
      const math = /[\\_^=×±≤≥]|^[A-Za-z]\(.+\)$/.test(text.trim());
      parts.push({ text, math });
    }
  }
  return parts;
}

/** Source limit for one authored-artifact request. Prompt/schema and output are
 * accounted for by the model gateway's task context guard; this is the legacy
 * hard character ceiling retained as a per-request safety bound. */
export const artifactSourceRequestLimit = 180_000;

export type ArtifactSourceSegment = { index: number; total: number; text: string; heading?: string };

function isHeading(line: string) {
  const value = line.trim();
  return value.length > 0 && value.length <= 120 && (/^#{1,6}\s/.test(value) || /^第[一二三四五六七八九十百\d]+[章节篇部分]/.test(value) ||
    /^\d+(?:\.\d+){0,4}[.、\s]+\S/.test(value) || (!/[。！？；:：]$/.test(value) && value.split(/\s+/).length <= 10 && value.length <= 64));
}

/** Split at heading/paragraph boundaries, preserving every source character. */
export function segmentArtifactSource(source: string, limit = artifactSourceRequestLimit): ArtifactSourceSegment[] {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("分段预算必须是正整数。");
  if (!source.length) return [{ index: 0, total: 1, text: source }];
  const lines = source.split(/(?<=\n)/);
  const sections: { heading?: string; text: string }[] = [];
  let heading: string | undefined;
  let section = "";
  for (const line of lines) {
    if (isHeading(line) && section.trim()) {
      sections.push({ heading, text: section });
      section = "";
    }
    if (isHeading(line)) heading = line.trim();
    section += line;
  }
  if (section) sections.push({ heading, text: section });
  const chunks: { heading?: string; text: string }[] = [];
  let chunk = "";
  let chunkHeading: string | undefined;
  const flush = () => { if (chunk) chunks.push({ heading: chunkHeading, text: chunk }); chunk = ""; };
  for (const part of sections) {
    const units = part.text.match(/[^\n]+(?:\n(?!\n)[^\n]+)*\n*|\n+/g) ?? [part.text];
    for (const unit of units) {
      if (unit.length > limit) {
        flush();
        for (let offset = 0; offset < unit.length;) {
          let end = Math.min(unit.length, offset + limit);
          if (end < unit.length && /[\uDC00-\uDFFF]/.test(unit[end])) end -= 1;
          if (end <= offset) end = Math.min(unit.length, offset + limit);
          chunks.push({ heading: part.heading, text: unit.slice(offset, end) });
          offset = end;
        }
      } else if (chunk.length + unit.length > limit) {
        flush(); chunkHeading = part.heading; chunk = unit;
      } else {
        if (!chunk) chunkHeading = part.heading;
        chunk += unit;
      }
    }
  }
  flush();
  return chunks.map(({ heading, text }, index) => ({ index: index + 1, total: chunks.length, heading, text }));
}

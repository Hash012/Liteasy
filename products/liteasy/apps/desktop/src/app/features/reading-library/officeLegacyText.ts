import { compoundStreams, invalidOffice, viewOf, wideText } from "./officeCompound";
import { readingFileLimits } from "./readingArchive";

const narrow = new TextDecoder("windows-1252");

/** Word 97–2003. Follow the active piece table, excluding old edits and other stories. */
export function wordBody(bytes: Uint8Array) {
  const stream = compoundStreams(bytes);
  const word = stream("WordDocument");
  const fib = viewOf(word);
  const flags = fib.getUint16(10, true);
  if (fib.getUint16(0, true) !== 0xa5ec || flags & 0x8100) invalidOffice();
  const chars = fib.getUint32(76, true);
  if (chars > readingFileLimits.textBytes) invalidOffice();
  const data = stream(flags & 0x200 ? "1Table" : "0Table");
  const table = viewOf(data);
  let cursor = fib.getUint32(418, true);
  const end = cursor + fib.getUint32(422, true);
  if (end > data.length) invalidOffice();
  while (data[cursor] === 1 && cursor < end) cursor += 3 + table.getUint16(cursor + 1, true);
  if (data[cursor] !== 2) invalidOffice();
  const size = table.getUint32(cursor + 1, true);
  cursor += 5;
  const pieces = (size - 4) / 12;
  if (!Number.isInteger(pieces) || pieces < 1 || pieces > 100_000 || cursor + size > end) invalidOffice();
  let previous = 0;
  const text: string[] = [];
  for (let i = 0; i < pieces && previous < chars; i++) {
    const start = table.getUint32(cursor + i * 4, true);
    const stop = Math.min(chars, table.getUint32(cursor + (i + 1) * 4, true));
    if (start !== previous || stop < start) invalidOffice();
    const location = table.getUint32(cursor + (pieces + 1) * 4 + i * 8 + 2, true);
    const compressed = Boolean(location & 0x40000000);
    const offset = (location & 0x3fffffff) / (compressed ? 2 : 1);
    const limit = offset + (stop - start) * (compressed ? 1 : 2);
    if (!Number.isInteger(offset) || limit > word.length) invalidOffice();
    const part = word.subarray(offset, limit);
    text.push(compressed ? narrow.decode(part) : wideText(part));
    previous = stop;
  }
  if (previous !== chars) invalidOffice();
  return text.join("").replace(/\x13[^\x14\x15]*[\x14\x15]/g, "").replace(/[\r\v]/g, "\n").replace(/\x07/g, "\t").replace(/[\x00-\x08\x0c-\x1f]/g, "");
}

type RecordHeader = { type: number; version: number; instance: number; body: number; end: number };

/** Use the newest persisted version of each slide. Ignore masters, notes, and embedded files. */
export function presentationSlides(bytes: Uint8Array) {
  const stream = compoundStreams(bytes);
  const current = viewOf(stream("Current User"));
  if (current.getUint32(12, true) !== 0xe391c05f) invalidOffice();
  const data = stream("PowerPoint Document");
  const view = viewOf(data);
  const uint = (position: number) => view.getUint32(position, true);
  let remaining = 250_000;
  function record(offset: number, limit = data.length): RecordHeader {
    const header = uint(offset);
    const body = offset + 8;
    const end = body + uint(offset + 4);
    if (end > limit || --remaining < 0) invalidOffice();
    return { type: header >>> 16, instance: (header >>> 4) & 4095, version: header & 15, body, end };
  }
  function* children(parent: RecordHeader) {
    for (let pos = parent.body; pos < parent.end;) {
      const child = record(pos, parent.end);
      yield child;
      pos = child.end;
    }
  }
  const offsets = new Map<number, number>();
  let edit = current.getUint32(16, true);
  let documentId: number | undefined;
  let visits = 0;
  while (edit) {
    const revision = record(edit);
    if (revision.type !== 4085 || revision.end - revision.body < 28) invalidOffice();
    documentId ??= uint(revision.body + 16);
    const directory = record(uint(revision.body + 12));
    if (![6001, 6002].includes(directory.type)) invalidOffice();
    for (let i = directory.body; i < directory.end;) {
      const entry = uint(i);
      const base = entry & 0xfffff;
      const count = entry >>> 20;
      i += 4;
      if (!count || i + count * 4 > directory.end || (visits += count) > 100_000) invalidOffice();
      for (let n = 0; n < count; n++, i += 4) if (!offsets.has(base + n)) offsets.set(base + n, uint(i));
    }
    const earlier = uint(revision.body + 8);
    if (earlier >= edit) invalidOffice();
    edit = earlier;
  }
  const persisted = (id: number) => record(offsets.get(id) ?? invalidOffice());
  const root = persisted(documentId ?? invalidOffice());
  if (root.type !== 1000) invalidOffice();
  const list = Array.from(children(root)).find(row => row.type === 4080 && row.instance === 0);
  if (!list) invalidOffice();
  let total = 0;
  const slides: string[][] = [];
  const collect = (row: RecordHeader, depth: number) => {
    if (depth > 24) invalidOffice();
    if (row.type === 4000 || row.type === 4008) {
      total += row.end - row.body;
      if (total > readingFileLimits.textBytes || !slides.length) invalidOffice();
      const chunk = data.subarray(row.body, row.end);
      slides[slides.length - 1].push((row.type === 4000 ? wideText(chunk) : narrow.decode(chunk)).replace(/[\r\v]/g, "\n"));
    } else if (row.version === 15 || row.type === 0xf00d) {
      for (const item of children(row)) collect(item, depth + 1);
    }
  };
  for (const child of children(list)) {
    if (child.type === 1011) {
      const slide = persisted(uint(child.body));
      if (slide.type !== 1006 || slides.length >= readingFileLimits.chapters) invalidOffice();
      slides.push([]);
      collect(slide, 0);
    } else if (child.type === 4000 || child.type === 4008) collect(child, 0);
  }
  return slides.map(lines => lines.join("\n"));
}

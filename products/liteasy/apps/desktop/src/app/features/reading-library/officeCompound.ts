/** Read only the streams requested by the Word/PowerPoint text adapters. */
export function invalidOffice(): never {
  throw new Error("文档已损坏、加密或使用不支持的 Office 格式。请另存为未加密的 DOCX 或 PPTX。");
}

export const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
export const wideText = (bytes: Uint8Array) => new TextDecoder("utf-16le").decode(bytes);

export function compoundStreams(bytes: Uint8Array) {
  const header = viewOf(bytes);
  const signature = [208, 207, 17, 224, 161, 177, 26, 225];
  if (bytes.length < 512 || !signature.every((byte, index) => bytes[index] === byte)) invalidOffice();
  const blockSize = 2 ** header.getUint16(30, true);
  if (![512, 4096].includes(blockSize) || header.getUint16(32, true) !== 6 || header.getUint16(28, true) !== 0xfffe) invalidOffice();
  const blocks = Math.floor(bytes.length / blockSize) - 1;
  const block = (index: number) => {
    if (index < 0 || index >= blocks) invalidOffice();
    return bytes.subarray((index + 1) * blockSize, (index + 2) * blockSize);
  };
  const fatPages: number[] = [];
  const fatCount = header.getUint32(44, true);
  if (!fatCount || fatCount > blocks) invalidOffice();
  const addPages = (view: DataView, from: number, end: number) => {
    for (let pos = from; pos < end && fatPages.length < fatCount; pos += 4) {
      const sector = view.getInt32(pos, true);
      if (sector >= 0) fatPages.push(sector);
    }
  };
  addPages(header, 76, 512);
  const visited = new Set<number>();
  let extra = header.getInt32(68, true);
  while (extra >= 0 && fatPages.length < fatCount) {
    if (visited.has(extra)) invalidOffice();
    visited.add(extra);
    const page = viewOf(block(extra));
    addPages(page, 0, blockSize - 4);
    extra = page.getInt32(blockSize - 4, true);
  }
  if (fatPages.length !== fatCount) invalidOffice();
  const next = (sector: number) => {
    const page = Math.floor(sector * 4 / blockSize);
    if (page >= fatPages.length) invalidOffice();
    return viewOf(block(fatPages[page])).getInt32(sector * 4 % blockSize, true);
  };
  // Verify each chain and its declared size before allocating the result.
  function chain(first: number, size?: number, mini?: { pool: Uint8Array; fat: DataView }) {
    const unit = mini ? 64 : blockSize;
    const indexes = new Set<number>();
    let index = first;
    while (index !== -2) {
      if (index < 0 || indexes.has(index) || index >= (mini ? mini.pool.length / unit : blocks)) invalidOffice();
      indexes.add(index);
      if (size !== undefined && (indexes.size - 1) * unit >= size) invalidOffice();
      index = mini ? mini.fat.getInt32(index * 4, true) : next(index);
    }
    const length = size ?? indexes.size * unit;
    if (length > indexes.size * unit || length > bytes.length) invalidOffice();
    const data = new Uint8Array(length);
    let position = 0;
    for (const id of indexes) {
      const chunk = mini ? mini.pool.subarray(id * unit, (id + 1) * unit) : block(id);
      if (chunk.length !== unit) invalidOffice();
      data.set(chunk.subarray(0, length - position), position);
      position += unit;
    }
    return data;
  }
  const directory = chain(header.getInt32(48, true));
  const entries = viewOf(directory);
  if (directory[66] !== 5) invalidOffice();
  const stream = (offset: number, mini?: { pool: Uint8Array; fat: DataView }) => {
    if (entries.getUint32(offset + 124, true) !== 0) invalidOffice();
    const size = entries.getUint32(offset + 120, true);
    return size ? chain(entries.getInt32(offset + 116, true), size, size < 4096 ? mini : undefined) : new Uint8Array();
  };
  const pool = stream(0);
  const miniCount = header.getUint32(64, true);
  const fat = viewOf(miniCount ? chain(header.getInt32(60, true), miniCount * blockSize) : new Uint8Array());
  const names = new Map<string, number>();
  // Traverse only the root's sibling tree. Embedded objects have their own child trees.
  const queue = [entries.getInt32(76, true)];
  const seen = new Set<number>();
  while (queue.length) {
    const id = queue.pop()!;
    if (id === -1) continue;
    const start = id * 128;
    if (start < 0 || start + 128 > directory.length || seen.has(id)) invalidOffice();
    seen.add(id);
    queue.push(entries.getInt32(start + 68, true), entries.getInt32(start + 72, true));
    if (directory[start + 66] !== 2) continue;
    const length = entries.getUint16(start + 64, true);
    if (length < 2 || length > 64 || length % 2) invalidOffice();
    const name = wideText(directory.subarray(start, start + length - 2));
    if (names.has(name)) invalidOffice();
    names.set(name, start);
  }
  return (name: string) => stream(names.get(name) ?? invalidOffice(), { pool, fat });
}

import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { beforeEach, expect, test, vi } from "vitest";
import { createObjectStorage } from "../app/features/objects/objectStorage";
import { parseReadingFile } from "../app/features/reading-library/parseReadingFile";
import { createReadingLibraryRepository } from "../app/features/reading-library/readingLibraryRepository";
import { readingResourceCapabilities } from "../app/features/reading-library/readingResourceCapabilities";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
const fixture = (name: string) => new Uint8Array(readFileSync("../../../../development/test-data/office-reader/" + name));

test.each(["short.doc", "short.docx", "demo.ppt", "demo.pptx"])("imports and reopens %s with searchable text and intact original bytes", async (name) => {
  const bytes = fixture(name);
  const file = await parseReadingFile({ name: name.toUpperCase(), bytes });
  expect(file.format).toBe(name.split(".")[1]);
  if (name.startsWith("short")) {
    expect(file.chapters[0].plainText).toContain("材料与方法");
    expect(file.chapters[0].plainText).toContain("Read only results");
  } else {
    expect(file.chapters.map(c => c.plainText.trim())).toEqual(["Field study", "结果 2"]);
    expect(file.toc[1].chapterId).toBe(file.chapters[1].id);
  }
  const scope = crypto.randomUUID();
  const storage = createObjectStorage(scope, () => scope);
  const { entry } = await createReadingLibraryRepository(storage, scope).importFile(name, bytes, file);
  const reopened = await createReadingLibraryRepository(storage, scope).readFile(entry.id);
  expect(reopened.bytes).toEqual(bytes);
  const capabilities = readingResourceCapabilities({ ...entry, canExport: true }).operations;
  expect(capabilities.search).toEqual({ available: true, mode: "body" });
  expect(capabilities.edit.available).toBe(false);
  expect(capabilities.export.available).toBe(true);
});

test("uses presentation relationship order and never follows an external slide", async () => {
  const deck = (external: boolean) => zipSync({
    "ppt/presentation.xml": strToU8('<presentation xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sldId r:id="two"/><sldId r:id="one"/></presentation>'),
    "ppt/_rels/presentation.xml.rels": strToU8('<rels><Relationship Id="one" Type="a/slide" Target="slides/slide1.xml"/><Relationship Id="two" Type="a/slide" Target="' + (external ? "https://example.org/slide" : "slides/slide2.xml") + '"/></rels>'),
    "ppt/slides/slide1.xml": strToU8("<sld><p><t>1</t></p></sld>"),
    "ppt/slides/slide2.xml": strToU8("<sld><p><t>2</t></p></sld>")
  });
  expect((await parseReadingFile({ name: "a.pptx", bytes: deck(false) })).chapters.map(c => c.content)).toEqual(["2", "1"]);
  await expect(parseReadingFile({ name: "a.pptx", bytes: deck(true) })).rejects.toThrow("Office");
});

test("rejects malformed compound streams, unsafe XML, and empty content", async () => {
  const corrupt = fixture("short.doc");
  new DataView(corrupt.buffer).setUint32(48, 0xffffffff, true);
  await expect(parseReadingFile({ name: "bad.doc", bytes: corrupt })).rejects.toThrow("Office");
  await expect(parseReadingFile({ name: "bad.ppt", bytes: fixture("demo.ppt").slice(0, 600) })).rejects.toThrow("Office");
  for (const xml of ["<!DOCTYPE doc><document/>", "<document><p/></document>"]) {
    await expect(parseReadingFile({ name: "bad.docx", bytes: zipSync({ "word/document.xml": strToU8(xml) }) })).rejects.toThrow();
  }
});

// Archive layouts of the recall corpus (`zip`, `docx`): the planted case is
// a line of a text file INSIDE a stored zip. gitleaks opens such files with
// `--max-archive-depth`; a docx is staged as `.docx.zip` (see
// packages/detectors gitleaks-stage-names). Pure and deterministic.

import type { CaseSpec, FileLayout } from "./recall-bank.fixture.js";
import { FORMATS } from "./recall-bank.fixture.js";
import { renderCase } from "./recall-render.js";
import type { ZipEntry } from "./recall-zip.js";
import { zipStore } from "./recall-zip.js";

export type ArchiveLayout = Extract<FileLayout, "zip" | "docx">;

export const isArchiveLayout = (
  layout: FileLayout | undefined,
): layout is ArchiveLayout => layout === "zip" || layout === "docx";

/** No XML namespace: the corpus must not name a real host. */
const CONTENT_TYPES = "<Types/>";

const entryOf = (name: string, lines: readonly string[]): ZipEntry => ({
  name,
  data: Buffer.from(`${lines.join("\n")}\n`, "utf8"),
});

/** The archive plus the 0-based index, inside the inner file, of the first
 * line of the planted case. */
export const archiveOf = (
  layout: ArchiveLayout,
  item: CaseSpec,
  value: string,
): {
  readonly bytes: Buffer;
  readonly first: number;
  readonly last: number;
} => {
  const rendered = renderCase(FORMATS.env, item, value);
  if (layout === "zip") {
    return {
      bytes: zipStore([entryOf("inner/notes.txt", rendered.lines)]),
      first: rendered.first,
      last: rendered.last,
    };
  }
  const head = ['<?xml version="1.0" encoding="UTF-8"?>', "<w:document>"];
  return {
    bytes: zipStore([
      entryOf("[Content_Types].xml", [CONTENT_TYPES]),
      entryOf("word/document.xml", [
        ...head,
        ...rendered.lines.map((line) => `<w:t>${line}</w:t>`),
        "</w:document>",
      ]),
    ]),
    first: head.length + rendered.first,
    last: head.length + rendered.last,
  };
};

import {
  AGW_AUTH_REJECTED_REASON,
  AGW_AUTH_WHAT,
  AGW_AUTH_WHY,
  listSafeDiagnosticCodes,
} from "@codescan/core";
import { FileDrawer } from "@codescan/viewer";
import { render } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { hasErrorWords } from "../../../../viewer/src/model/error-words.js";
import { FileHeader } from "../../components/inspector/file/file-header.js";
import { errorCodeMatchesStream, errorStreamOf, errorWordsFor } from "./error-words.js";

const coversAllowlist = (): void => {
  const codes = listSafeDiagnosticCodes();
  expect(codes.length).toBeGreaterThan(70);
  codes.forEach((code) => {
    expect(hasErrorWords(code), code).toBe(true);
    const words = errorWordsFor(code);
    expect(words.what.length, code).toBeGreaterThan(0);
    expect(words.why.length, code).toBeGreaterThan(0);
    expect(words.fix.length, code).toBeGreaterThan(0);
  });
};

const wordsWindowCodes = (): void => {
  const exceeded = errorWordsFor("pi-context-exceeded");
  expect(`${exceeded.what} ${exceeded.why}`).toContain("context window");
  expect(exceeded.fix).toContain("piWindowTokens");
  const windowed = errorWordsFor("pi-windowed");
  expect(`${windowed.what} ${windowed.why}`).toContain("windows");
  expect(windowed.fix).toContain("Nothing to do");
};

const wordsAgwAuth = (): void => {
  const words = errorWordsFor("agw-auth");
  expect(`${words.what} ${words.why} ${words.fix}`).toContain(
    "may have been removed or the key expired",
  );
  expect(`${words.what} ${words.why} ${words.fix}`).not.toContain("key missing");
};

const matchesRejectionPhrase = (): void => {
  const words = errorWordsFor("agw-auth");
  expect(words.what).toBe(AGW_AUTH_WHAT);
  expect(words.why).toBe(AGW_AUTH_WHY);
  expect(`Anonymization gateway ${words.what} — ${words.why}`).toBe(AGW_AUTH_REJECTED_REASON);
};

const wordsIncompleteArchive = (): void => {
  const code = "oss-gitleaks-incomplete";
  expect(hasErrorWords(code)).toBe(true);
  const words = errorWordsFor(code);
  expect(words.what).toContain("archive scan");
  expect(words.why).toContain("archive contents");
  expect(words.fix).toContain("retry");
  expect(words.scope).toBe("transient");
};

const fallsBackSafely = (): void => {
  expect(hasErrorWords("nope-not-real")).toBe(false);
  const words = errorWordsFor("nope-not-real");
  expect(words.what).toContain("nope-not-real");
  expect(words.scope).toBe("internal");
};

const matchesStreams = (): void => {
  expect(errorCodeMatchesStream("agw-auth", "agw")).toBe(true);
  expect(errorCodeMatchesStream("agw-auth", "pi")).toBe(false);
  expect(errorCodeMatchesStream("pi-timeout", "pi")).toBe(true);
  expect(errorCodeMatchesStream("file-read-failed", "pi")).toBe(true);
  expect(errorCodeMatchesStream("detector-unhandled", "agw")).toBe(true);
  expect(errorCodeMatchesStream("nope-not-real", "agw")).toBe(false);
};

const blamesCodeStream = (): void => {
  expect(errorStreamOf({ pi: "error", agw: "error" }, "agw-auth")).toBe("agw");
  expect(errorStreamOf({ agw: "error", pi: "error" }, "pi-timeout")).toBe("pi");
  expect(errorStreamOf({ pi: "error" }, "agw-auth")).toBe("pi");
  expect(errorStreamOf({ oss: "checked" }, "agw-auth")).toBe("tool");
};

describe("errorWordsFor", () => {
  it("covers every code from the allowlist", coversAllowlist);
  it(
    "words the window codes: context overflow as a file-size limit, windowing as a note",
    wordsWindowCodes,
  );
  it("words agw-auth as removed access, never as a missing key", wordsAgwAuth);
  it("matches the shared stream-check rejection phrase", matchesRejectionPhrase);
  it(
    "explains incomplete archive checks without claiming the archive was scanned",
    wordsIncompleteArchive,
  );
  it("falls back to safe text for an unknown code", fallsBackSafely);
  it("matches codes to their own stream, families to any stream", matchesStreams);
  it("blames the code's stream instead of the first error", blamesCodeStream);
});

const subjects = [
  ["agw-", "Anonymization gateway"],
  ["pi-", "Pi"],
  ["oss-gitleaks-", "Gitleaks"],
  ["oss-fio-", "FIO"],
  ["oss-", "OSS"],
  ["custom-", "The custom tool"],
  ["detector-", "A detector"],
] as const;

const renderHeader = (code: string) =>
  render(
    createElement(FileHeader, {
      path: "sample.ts",
      row: {
        sha256: "",
        path: "sample.ts",
        verdict: "error",
        errorCode: code,
        streams: { pi: "error" },
      },
    }),
  );

it.each(listSafeDiagnosticCodes())(
  "renders the same explanation in the portable report for %s",
  (code) => {
    const view = render(
      createElement(FileDrawer, {
        file: { path: "sample.ts", verdict: "error", findingIds: [], code },
        findings: [],
        excerptMode: "masked",
        onClose: () => undefined,
      }),
    );
    const words = errorWordsFor(code);
    const subject = subjects.find(([prefix]) => code.startsWith(prefix))?.[1] ?? "The scanner";
    const sentence = `${subject} ${words.what} — ${words.why}. ${words.fix}`;
    expect(view.container.textContent).toContain(sentence);
    const header = renderHeader(code);
    expect(header.container.textContent).toContain(sentence);
    header.unmount();
    expect(view.container.textContent).toContain(words.why);
    expect(view.container.textContent).toContain(words.fix);
    view.unmount();
  },
);

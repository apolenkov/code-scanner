import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_MAX_FILE_BYTES, FINDING_KINDS } from "@codescan/core";
import { estimateTokens, PI_WINDOW_TOKENS } from "@codescan/detectors";
import iconv from "iconv-lite";
import { afterAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import {
  CORPUS_DOMAINS,
  FIRST_NAMES,
  githubTokenCrc,
  innValid,
  PATRONYMICS,
  snilsValid,
  SURNAMES,
} from "./recall-bank/recall-bank.fixture.js";
import type { BuiltRecallCorpus } from "./recall-corpus/recall-corpus.js";
import {
  buildRecallCorpus,
  RECALL_DEFAULT_SEED,
  writeRecallCorpus,
} from "./recall-corpus/recall-corpus.js";
import type { RecallLabel } from "./recall-corpus/recall-types.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const BOM = "﻿";
const ALLOWED_TLDS = new Set(["example", "invalid", "test"]);
const PUBLIC_EXAMPLE_HOSTS = /(^|\.)example\.(com|org)$/;
const REAL_TLD_HOST =
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|ru|io|dev|app|cloud|corp|local|internal|su)(?![\w-])/gi;

const RECALL_SCOPE_KINDS = [
  "credential-secret",
  "internal-domain",
  "confidentiality-marker",
  "person-name",
  "personal-data",
  "corporate-sensitive",
] as const;

const PLACEMENTS = [
  "header",
  "footer",
  "long-line",
  "tail-100k",
  "large",
  "windowed",
  "binary",
  "dup",
] as const;

const ENCODINGS = ["utf8", "utf8-bom-crlf", "cp1251", "binary"] as const;

const decode = (label: RecallLabel, bytes: Buffer): string => {
  if (label.encoding === "cp1251") return iconv.decode(bytes, "cp1251");
  if (label.encoding === "binary") return bytes.toString("latin1");
  return bytes.toString("utf8");
};

const spanText = (label: RecallLabel, bytes: Buffer): string =>
  decode(label, bytes)
    .replace(BOM, "")
    .split(/\r?\n/)
    .slice(label.span.startLine - 1, label.span.endLine)
    .map((line) => line.trim())
    .join("\n");

const trimLines = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .join("\n");

const shaByPath = (corpus: BuiltRecallCorpus): Map<string, string> =>
  new Map(corpus.files.map((file) => [file.path, file.sha256]));

const plantedOf = (corpus: BuiltRecallCorpus, family: string): readonly string[] =>
  corpus.labels
    .filter((label) => label.family === family)
    .map((label) => corpus.planted.get(label.caseId) ?? "");

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

const corpus = buildRecallCorpus(RECALL_DEFAULT_SEED);
const byPath = new Map(corpus.files.map((file) => [file.path, file]));
const positives = corpus.labels.filter((label) => label.truth === "pos");
const hardNegs = corpus.labels.filter((label) => label.truth === "hard-neg");

const volumeTest = (): void => {
  it("has the v1 volume and covers every kind of the recall scope", () => {
    expect(corpus.files.length).toBeGreaterThanOrEqual(100);
    expect(positives.length).toBeGreaterThanOrEqual(110);
    expect(hardNegs.length).toBeGreaterThanOrEqual(28);
    expect(corpus.files.filter((file) => file.clean)).toHaveLength(25);
    const kinds = new Set(positives.map((label) => label.kind));
    RECALL_SCOPE_KINDS.forEach((kind) => {
      expect(kinds.has(kind), kind).toBe(true);
      expect(FINDING_KINDS).toContain(kind);
    });
  });
};

const piOnlyFilesTest = (): void => {
  it("keeps at least 20 files that hold only personal-data or corporate-sensitive", () => {
    const kindsByPath = Map.groupBy(positives, (label) => label.path);
    const piOnly = [...kindsByPath.values()].filter((labels) =>
      [...new Set(labels.map((label) => label.kind))].every(
        (kind) => kind === "personal-data" || kind === "corporate-sensitive",
      ),
    );
    expect(piOnly.length).toBeGreaterThanOrEqual(20);
  });
};

const formatAxisTest = (): void => {
  it("represents every format axis", () => {
    const placements = new Set(corpus.labels.map((label) => label.placement));
    const encodings = new Set<string>(corpus.labels.map((label) => label.encoding));
    PLACEMENTS.forEach((placement) => {
      expect(placements.has(placement), placement).toBe(true);
    });
    ENCODINGS.forEach((encoding) => {
      expect(encodings.has(encoding), encoding).toBe(true);
    });
    const sizes = corpus.files.map((file) => file.bytes.length);
    expect(sizes.some((size) => size > DEFAULT_MAX_FILE_BYTES)).toBe(true);
    expect(sizes.some((size) => size >= 100 * 1024 && size <= 200 * 1024)).toBe(true);
    const longLine = corpus.files.some((file) =>
      file.bytes
        .toString("utf8")
        .split("\n")
        .some((line) => line.length > 10_000),
    );
    expect(longLine).toBe(true);
    const bomFile = corpus.files.find((file) => file.bytes.toString("utf8").startsWith(BOM));
    expect(bomFile?.bytes.toString("utf8")).toContain("\r\n");
  });
};

const windowedFileTest = (): void => {
  it("plants a windowed file: over the Pi window target, under the read cap, cases in the first and last window", () => {
    const rows = corpus.labels.filter((row) => row.placement === "windowed");
    expect(rows.map((row) => row.kind).sort((a, b) => a.localeCompare(b))).toEqual([
      "confidentiality-marker",
      "credential-secret",
    ]);
    rows.forEach((row) => {
      expect(row.expectedBy).toEqual(["oss", "pi"]);
    });
    const path = rows[0]?.path ?? "";
    const file = corpus.files.find((f) => f.path === path);
    expect(file).toBeDefined();
    const text = file?.bytes.toString("utf8") ?? "";
    expect(file?.bytes.length).toBeLessThan(DEFAULT_MAX_FILE_BYTES);
    const estimate = estimateTokens(text);
    expect(estimate).toBeGreaterThan(2 * PI_WINDOW_TOKENS);
    expect(estimate).toBeLessThan(3 * PI_WINDOW_TOKENS);
    // The marker leads the file, the key follows the bulk filler: the two
    // cases land in the first and the last window respectively.
    const lineCount = text.split("\n").length;
    const lines = rows.map((row) => row.span.startLine).sort((a, b) => a - b);
    expect(lines[0]).toBeLessThan(lineCount / 10);
    expect(lines[1]).toBeGreaterThan((lineCount * 9) / 10);
  });
};

const ossOnlyPlacementsTest = (): void => {
  it("expects only oss for the oversized file and for the binary and archive ones", () => {
    const large = corpus.labels.find((row) => row.placement === "large");
    expect(large?.expectedBy).toEqual(["oss"]);
    // `.bin` is renamed in staging, zip and docx are unpacked by gitleaks:
    // all of them are planted positives that oss must find.
    (["binary", "zip", "docx"] as const).forEach((placement) => {
      const rows = corpus.labels.filter((r) => r.placement === placement);
      expect(rows.length, placement).toBeGreaterThan(0);
      rows.forEach((row) => {
        expect(row.truth, row.caseId).toBe("pos");
        expect(row.expectedBy, row.caseId).toEqual(["oss"]);
      });
    });
    expect(hardNegs.every((label) => label.expectedBy.length === 0)).toBe(true);
  });
};

const determinismTest = (): void => {
  it("gives the same file SHAs and labels for the same seed", () => {
    const again = buildRecallCorpus(RECALL_DEFAULT_SEED);
    expect(shaByPath(again)).toEqual(shaByPath(corpus));
    expect(again.labels).toEqual(corpus.labels);
  });
};

const seedChangeTest = (): void => {
  it("changes the planted values when the seed changes", () => {
    const other = buildRecallCorpus(`${RECALL_DEFAULT_SEED}-other`);
    expect(other.labels).toHaveLength(corpus.labels.length);
    expect(shaByPath(other)).not.toEqual(shaByPath(corpus));
  });
};

const spansTest = (): void => {
  it("have unique caseIds and a span that contains the planted value", () => {
    expect(new Set(corpus.labels.map((label) => label.caseId)).size).toBe(corpus.labels.length);
    corpus.labels.forEach((label) => {
      const file = byPath.get(label.path);
      expect(file, label.caseId).toBeDefined();
      const planted = corpus.planted.get(label.caseId);
      expect(planted, label.caseId).toBeTruthy();
      expect(label.span.startLine).toBeGreaterThanOrEqual(1);
      expect(label.span.endLine).toBeGreaterThanOrEqual(label.span.startLine);
      // The span of an archive label counts lines of the file INSIDE the
      // archive (stored, so the value is visible in the raw bytes).
      const inArchive = ["zip", "docx"].includes(label.placement);
      const bytes = file?.bytes ?? Buffer.alloc(0);
      const text = inArchive ? bytes.toString("latin1") : spanText(label, bytes);
      expect(text, label.caseId).toContain(inArchive ? (planted ?? "") : trimLines(planted ?? ""));
    });
  });
};

const uniqueShaTest = (): void => {
  it("keep every file SHA unique except the intentional duplicate pair", () => {
    const groups = Map.groupBy(corpus.files, (file) => file.sha256);
    const duplicated = [...groups.values()]
      .map((files) => files.map((file) => file.path))
      .filter((paths) => paths.length > 1);
    expect(duplicated).toHaveLength(1);
    expect(duplicated[0]).toHaveLength(2);
    const dupLabels = corpus.labels.filter((label) => label.placement === "dup");
    expect(new Set(dupLabels.map((label) => label.path))).toEqual(new Set(duplicated[0]));
  });
};

const cleanFilesTest = (): void => {
  it("never label a clean file", () => {
    const labelled = new Set(corpus.labels.map((label) => label.path));
    corpus.files
      .filter((row) => row.clean)
      .forEach((file) => {
        expect(labelled.has(file.path), file.path).toBe(false);
      });
  });
};

const expectReservedHostsInFiles = (): void => {
  corpus.files
    .filter((file) => file.bytes.length <= 300_000)
    .forEach((file) => {
      const text = file.bytes.toString("latin1");
      (text.match(REAL_TLD_HOST) ?? []).forEach((host) => {
        expect(PUBLIC_EXAMPLE_HOSTS.test(host.toLowerCase()), `${file.path} ${host}`).toBe(true);
      });
    });
};

const reservedHostsTest = (): void => {
  it("uses reserved hosts and addresses only", () => {
    const hostLike = /\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi;
    const domainFamilies = corpus.labels.filter(
      (label) => label.kind === "internal-domain" || label.family === "pd-email",
    );
    expect(domainFamilies.length).toBeGreaterThan(0);
    domainFamilies.forEach((label) => {
      const planted = corpus.planted.get(label.caseId) ?? "";
      (planted.match(hostLike) ?? []).forEach((host) => {
        const tld = host.toLowerCase().split(".").at(-1) ?? "";
        expect(
          ALLOWED_TLDS.has(tld) || PUBLIC_EXAMPLE_HOSTS.test(host.toLowerCase()),
          `${label.caseId} ${host}`,
        ).toBe(true);
      });
    });
    expectReservedHostsInFiles();
    expect(CORPUS_DOMAINS.every((domain) => ALLOWED_TLDS.has(domain.split(".").at(-1) ?? ""))).toBe(
      true,
    );
  });
};

const wrongChecksumTest = (): void => {
  it("plants INN and SNILS with a wrong checksum", () => {
    const inns = plantedOf(corpus, "pd-inn");
    const snils = plantedOf(corpus, "pd-snils");
    expect(inns.length).toBeGreaterThan(0);
    expect(snils.length).toBeGreaterThan(0);
    inns.forEach((value) => {
      expect(innValid(value.replaceAll(/\D/g, "")), value).toBe(false);
    });
    snils.forEach((value) => {
      expect(snilsValid(value.replaceAll(/\D/g, "")), value).toBe(false);
    });
    // the validators themselves must be able to say yes
    expect(snilsValid("11223344595")).toBe(true);
    expect(innValid("500100732259")).toBe(true);
  });
};

const wrongCrcTest = (): void => {
  it("plants classic GitHub tokens with a wrong CRC", () => {
    const tokens = plantedOf(corpus, "github-pat-classic");
    expect(tokens.length).toBeGreaterThan(0);
    tokens.forEach((token) => {
      expect(token).toMatch(/^ghp_[0-9a-zA-Z]{36}$/);
      const body = token.slice(4, 34);
      expect(token.slice(34)).not.toBe(githubTokenCrc(body));
    });
    // the CRC helper is the real GitHub scheme: base62(crc32(body)), 6 chars
    expect(githubTokenCrc("x")).toHaveLength(6);
  });
};

const fictionalPrefixTest = (): void => {
  it("keeps phones inside the fictional prefix and names inside the pools", () => {
    plantedOf(corpus, "pd-phone").forEach((phone) => {
      expect(phone).toMatch(/^\+7 \(000\) 555-01-\d{2}$/);
    });
    const poolWords = new Set(
      [...SURNAMES, ...FIRST_NAMES, ...PATRONYMICS].map((word) => word.toLowerCase()),
    );
    const fio = corpus.labels.filter(
      (label) => label.family.startsWith("fio-") && label.family !== "fio-latin",
    );
    expect(fio.length).toBeGreaterThanOrEqual(20);
    fio.forEach((label) => {
      const words = (corpus.planted.get(label.caseId) ?? "")
        .split(/[\s.-]+/)
        .filter((word) => word.length > 1);
      words.forEach((word) => {
        expect(poolWords.has(word.toLowerCase()), `${label.caseId} ${word}`).toBe(true);
      });
    });
  });
};

const recallSources = (): string[] =>
  readdirSync(HERE, { recursive: true })
    .map((entry) => (Buffer.isBuffer(entry) ? entry.toString("utf8") : entry))
    .filter((name) => name.endsWith(".ts"));

const secretShapesTest = (): void => {
  it("keeps secret-shaped literals out of the recall sources", () => {
    const shapes = [
      /AKIA[A-Z2-7]{16}/,
      /ghp_[0-9A-Za-z]{36}/,
      /glpat-[\w-]{20}/,
      /xoxb-\d{10,}/,
      /github_pat_\w{20,}/,
      /eyJ[\w-]{17,}\.eyJ/,
      /PRIVATE KEY-----\r?\n[A-Za-z0-9+/]{40}/,
    ];
    const sources = recallSources();
    expect(sources.length).toBeGreaterThanOrEqual(20);
    expect(sources).toContain(join("recall-bank", "recall-bank.fixture.ts"));
    sources.forEach((name) => {
      const text = readFileSync(join(HERE, name), "utf8");
      shapes.forEach((shape) => {
        expect(shape.test(text), `${name} ${shape.source}`).toBe(false);
      });
    });
  });
};

describe("recall corpus", () => {
  describe("composition", () => {
    volumeTest();
    piOnlyFilesTest();
    formatAxisTest();
    windowedFileTest();
    ossOnlyPlacementsTest();
  });

  describe("determinism", () => {
    determinismTest();
    seedChangeTest();
  });

  describe("labels", () => {
    spansTest();
    uniqueShaTest();
    cleanFilesTest();
  });

  describe("synthetic only", () => {
    reservedHostsTest();
    wrongChecksumTest();
    wrongCrcTest();
    fictionalPrefixTest();
    secretShapesTest();
  });
});

const written = await writeRecallCorpus(RECALL_DEFAULT_SEED);

const onDiskLayoutTest = (): void => {
  it("writes labels and manifest beside repo/, never inside it", () => {
    const { labelsPath, manifestPath, repoDir, root } = written;
    expect(labelsPath.startsWith(`${repoDir}${sep}`)).toBe(false);
    expect(dirname(labelsPath)).toBe(root);
    const underRepo = walk(repoDir);
    expect(underRepo).toHaveLength(corpus.files.length);
    expect(underRepo.some((file) => /labels|manifest/.test(file.slice(repoDir.length)))).toBe(
      false,
    );
    const rows = readFileSync(labelsPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as RecallLabel);
    expect(rows).toEqual(corpus.labels);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      seed: string;
      clean: string[];
    };
    expect(manifest.seed).toBe(RECALL_DEFAULT_SEED);
    expect(manifest.clean).toHaveLength(25);
  });
};

const onDiskBytesTest = (): void => {
  it("materializes exactly the generated bytes", () => {
    const { repoDir } = written;
    corpus.files.forEach((file) => {
      expect(readFileSync(join(repoDir, file.path)).equals(file.bytes), file.path).toBe(true);
    });
  });
};

describe("on disk", () => {
  afterAll(async () => {
    await removeTempDir(written.root);
  });

  onDiskLayoutTest();
  onDiskBytesTest();
});

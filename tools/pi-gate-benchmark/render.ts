/// <reference types="node" />

// Language rendering for the synthetic Pi-gate benchmark corpus: one
// neutral line grammar (`key = "value"`, `# comment`) mapped onto six
// language shapes plus a small skeleton, so every file reads like code.

export type CorpusLanguage = "ts" | "py" | "go" | "sh" | "yaml" | "tf";

export const CORPUS_LANGUAGES = [
  "ts",
  "py",
  "go",
  "sh",
  "yaml",
  "tf",
] as const satisfies readonly CorpusLanguage[];

export const LANGUAGE_EXTENSIONS: Readonly<Record<CorpusLanguage, string>> = {
  ts: "ts",
  py: "py",
  go: "go",
  sh: "sh",
  yaml: "yaml",
  tf: "tf",
};

export const LANGUAGE_DIRECTORIES: Readonly<Record<CorpusLanguage, string>> = {
  ts: "ts",
  py: "py",
  go: "go",
  sh: "sh",
  yaml: "k8s",
  tf: "tf",
};

/** Length of the ` # ` separator between a value and its trailing note. */
const NOTE_SEPARATOR_LENGTH = 3;

interface NeutralLine {
  readonly kind: "assign" | "comment";
  readonly key: string;
  readonly value: string;
  readonly note: string;
  readonly text: string;
}

const asComment = (text: string): NeutralLine => ({
  kind: "comment",
  key: "",
  value: "",
  note: "",
  text,
});

/** Split one neutral line; anything unparseable becomes a comment so the
 * renderer never drops content. */
const parseNeutral = (line: string): NeutralLine => {
  const trimmed = line.trim();
  if (trimmed.startsWith("#") || !trimmed.includes("=")) {
    return asComment(trimmed);
  }
  const cut = trimmed.indexOf("=");
  const key = trimmed.slice(0, cut).trim();
  let value = trimmed.slice(cut + 1).trim();
  const noteCut = value.indexOf(" # ");
  const note =
    noteCut === -1 ? "" : value.slice(noteCut + NOTE_SEPARATOR_LENGTH).trim();
  if (noteCut !== -1) value = value.slice(0, noteCut).trim();
  if (key === "" || value === "") return asComment(trimmed);
  return { kind: "assign", key, value, note, text: trimmed };
};

const commentFor = (language: CorpusLanguage, text: string): string => {
  const body = text.startsWith("#") ? text.slice(1).trim() : text;
  return language === "ts" || language === "go" ? `// ${body}` : `# ${body}`;
};

/** One neutral line in language syntax. */
const renderLine = (language: CorpusLanguage, line: string): string => {
  const parsed = parseNeutral(line);
  if (parsed.kind === "comment") return commentFor(language, parsed.text);
  const suffix =
    parsed.note === "" ? "" : ` ${commentFor(language, parsed.note)}`;
  const { key, value } = parsed;
  switch (language) {
    case "ts":
      return `  ${key}: ${value},${suffix}`;
    case "py":
      return `${key} = ${value}${suffix}`;
    case "go":
      return `  ${key} = ${value}${suffix}`;
    case "sh":
      return `${key}=${value}${suffix}`;
    case "yaml":
      return `    ${key}: ${value}${suffix}`;
    case "tf":
      return `  ${key} = ${value}${suffix}`;
  }
};

const renderTs = (benchmarkId: string, body: readonly string[]): string =>
  [
    `// benchmark-id: ${benchmarkId}`,
    `export const serviceConfig = {`,
    ...body,
    `};`,
    ``,
    `export function describe(): string {`,
    `  return Object.keys(serviceConfig).join(",");`,
    `}`,
    ``,
  ].join("\n");

const renderPy = (benchmarkId: string, body: readonly string[]): string =>
  [
    `# benchmark-id: ${benchmarkId}`,
    `"""Service settings (benchmark fixture)."""`,
    ``,
    ...body,
    ``,
    `def describe():`,
    `    return sorted(globals().keys())`,
    ``,
  ].join("\n");

const renderGo = (benchmarkId: string, body: readonly string[]): string =>
  [
    `// benchmark-id: ${benchmarkId}`,
    `package config`,
    ``,
    `var (`,
    ...body,
    `)`,
    ``,
    `func Describe() []string {`,
    `  return []string{"config"}`,
    `}`,
    ``,
  ].join("\n");

const renderSh = (benchmarkId: string, body: readonly string[]): string =>
  [
    `#!/bin/sh`,
    `# benchmark-id: ${benchmarkId}`,
    `# Service environment (benchmark fixture).`,
    ...body,
    `describe() {`,
    `  echo "service environment loaded"`,
    `}`,
    ``,
  ].join("\n");

const renderYaml = (benchmarkId: string, body: readonly string[]): string =>
  [
    `# benchmark-id: ${benchmarkId}`,
    `apiVersion: v1`,
    `kind: ConfigMap`,
    `metadata:`,
    `  name: benchmark-service`,
    `data:`,
    ...body,
    ``,
  ].join("\n");

const renderTf = (benchmarkId: string, body: readonly string[]): string =>
  [
    `# benchmark-id: ${benchmarkId}`,
    `locals {`,
    ...body,
    `}`,
    ``,
    `output "benchmark_describe" {`,
    `  value = "service settings loaded"`,
    `}`,
    ``,
  ].join("\n");

/** Full file text: header id comment, skeleton, rendered body lines. */
export const renderFile = (
  language: CorpusLanguage,
  benchmarkId: string,
  body: readonly string[],
): string => {
  const rendered = body.map((line) => renderLine(language, line));
  switch (language) {
    case "ts":
      return renderTs(benchmarkId, rendered);
    case "py":
      return renderPy(benchmarkId, rendered);
    case "go":
      return renderGo(benchmarkId, rendered);
    case "sh":
      return renderSh(benchmarkId, rendered);
    case "yaml":
      return renderYaml(benchmarkId, rendered);
    case "tf":
      return renderTf(benchmarkId, rendered);
  }
};

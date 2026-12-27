// Gitleaks returns the validated adjacent marker run as a single Secret.
// Split it into original line spans, without logging any report text.
import type { GitleaksReportEntry } from "./gitleaks-report.js";

const newlines = (text: string): number => text.split("\n").length - 1;

interface MarkerSpan {
  readonly excerpt: string;
  readonly startLine: number;
  readonly endLine: number;
}

const markerEntry = (entry: GitleaksReportEntry, span: MarkerSpan): GitleaksReportEntry => ({
  RuleID: entry.RuleID,
  File: entry.File,
  Secret: span.excerpt,
  Match: span.excerpt,
  StartLine: span.startLine,
  EndLine: span.endLine,
});

export const splitMarkerEntry = (
  entry: GitleaksReportEntry,
  matcher: RegExp | undefined,
): readonly GitleaksReportEntry[] => {
  const text = entry.Secret;
  if (
    matcher === undefined ||
    entry.RuleID !== "corp-confidentiality-marker" ||
    text === undefined
  ) {
    return [entry];
  }
  let line = entry.StartLine;
  let previous = 0;
  const entries: GitleaksReportEntry[] = [];
  for (const match of text.matchAll(matcher)) {
    const excerpt = match[0];
    line += newlines(text.slice(previous, match.index));
    const endLine = line + newlines(excerpt);
    entries.push(markerEntry(entry, { excerpt, startLine: line, endLine }));
    line = endLine;
    previous = match.index + excerpt.length;
  }
  return entries.length === 0 ? [entry] : entries;
};

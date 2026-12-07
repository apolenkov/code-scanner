import type { Finding, FindingKind, MaskEdge } from "@codescan/core";
import { DEFAULT_MASK_EDGE, isMaskEdge } from "@codescan/core";

import {
  findingItemsByPath,
  KIND_ORDER,
  KIND_STEPS,
  KIND_TITLES,
  mdInline,
} from "./remediation.js";

/** Generates fix-request.md (spec fix-request): a self-contained task for
 * any remediation agent — context, the masked finding list, per-kind steps
 * and the required verification workflow. Same masking contract as
 * remediation-plan: NO plaintext values regardless of --reveal — excerpts
 * arrive raw for reveal runs and are re-masked inside findingItemsByPath. */

const HEADER = "# Remediation request — DLP findings";

const TASK_INTRO = [
  "You are a remediation agent working in the repository named above. A",
  "DLP scan (code-scanner) produced the findings listed below — fix every",
  "one of them in the working tree.",
];

/** The shape of a masked excerpt at each width, shown to the agent. */
const MASK_SHAPE: Readonly<Record<MaskEdge, string>> = {
  0: "… [N]",
  1: "a…z [N]",
  2: "ab…yz [N]",
};

const LENGTH_SUFFIX = / \[\d+\]$/u;

/** A dashboard export rebuilds the request from the history, which keeps
 * the masked excerpts but not the width they were masked at. A masked
 * excerpt `head…tail [N]` shows its width itself: the code points before
 * the ellipsis. A scan has one width, so the first such excerpt tells; no
 * long value (all are a bare `…`) means the default. */
const widthOfMasked = (findings: readonly Finding[]): MaskEdge => {
  for (const { excerpt } of findings) {
    const suffix = LENGTH_SUFFIX.exec(excerpt);
    const parts =
      suffix === null ? [] : excerpt.slice(0, suffix.index).split("…");
    const head = Array.from(parts[0] ?? "").length;
    if (
      parts.length === 2 &&
      isMaskEdge(head) &&
      Array.from(parts[1] ?? "").length === head
    ) {
      return head;
    }
  }
  return DEFAULT_MASK_EDGE;
};

const boundaries = (maskEdge: MaskEdge): readonly string[] => [
  "## Boundaries",
  "",
  `- Excerpts are masked (\`${MASK_SHAPE[maskEdge]}\`): they are locators, not values.`,
  "  Open the file at the given `path:line` to see the real value.",
  "- Never print, log, commit or transmit the finding values themselves.",
  "  The required `git diff` below is the only exception: removed lines",
  "  there legitimately show the old value. Do not reproduce the values",
  "  anywhere else.",
  "- Modify only the listed files (plus configuration they directly need).",
  "  Do not commit report artifacts (`code-scanner-report-*`, `findings.db`)",
  "  or any findings data.",
  "- Do not weaken scanner rules, detectors or tests to make a finding go",
  "  away.",
];

const WORKFLOW = [
  "## Required workflow",
  "",
  "1. Fix every checkbox item above using the steps of its kind.",
  "2. Show `git diff` for every file you touched.",
  "3. Run the checks applicable to this repository (lint, typecheck,",
  "   tests) and include their output.",
  "4. Re-scan the changed files with code-scanner (`code-scanner scan`",
  "   on this repository) if it is available in your environment, and",
  "   confirm the listed finding ids are gone; otherwise describe how",
  "   each fix was verified.",
];

const EXPECTED_OUTPUT = [
  "## Expected output",
  "",
  "- The list of fixed finding ids.",
  "- The `git diff` of touched files.",
  "- The check commands that ran and their results.",
  "- Ids left unresolved, with the reason for each.",
];

const sectionFor = (
  kind: FindingKind,
  findings: readonly Finding[],
  reveal: boolean,
  maskEdge?: MaskEdge,
): string => {
  const steps = KIND_STEPS[kind].map((step) => `  - ${step}`).join("\n");
  const items = findingItemsByPath(findings, reveal, maskEdge);
  return `### ${KIND_TITLES[kind]} (\`${kind}\`) — ${findings.length}\n\nSteps:\n${steps}\n${items}\n`;
};

/** fix-request.md body. Deterministic: the content depends only on the
 * findings and the target — no timestamps. */
export const renderFixRequest = (
  findings: readonly Finding[],
  target: string,
  reveal: boolean,
  maskEdge?: MaskEdge,
): string => {
  const intro = [
    HEADER,
    "",
    `Repository scanned: ${mdInline(target)}`,
    `Total findings: ${findings.length}`,
    "",
  ];
  if (findings.length === 0) {
    return `${intro.join("\n")}The scan reported no findings — there is nothing to remediate.\n`;
  }
  const byKind = Map.groupBy(findings, (finding) => finding.kind);
  const sections = KIND_ORDER.filter((kind) => byKind.has(kind)).map((kind) =>
    /* v8 ignore next -- kinds are filtered by `has` first: the lookup
       always hits, so the fallback is unreachable */
    sectionFor(kind, byKind.get(kind) ?? [], reveal, maskEdge),
  );
  return [
    ...intro,
    ...TASK_INTRO,
    "",
    ...boundaries(
      maskEdge ?? (reveal ? DEFAULT_MASK_EDGE : widthOfMasked(findings)),
    ),
    "",
    "## Findings",
    "",
    sections.join("\n"),
    "",
    ...WORKFLOW,
    "",
    ...EXPECTED_OUTPUT,
    "",
  ].join("\n");
};

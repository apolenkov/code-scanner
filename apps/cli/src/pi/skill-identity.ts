// Skill-bound Pi route identity (spec detector-pi-agent-limits): the cache key and
// the resume fingerprint must change when a skill the run reads changes.

import { readFileSync } from "node:fs";

import { isPinnedIdentity, sha256Hex } from "@codescan/core";
import { piBatchSkillPath, piSkillPath } from "@codescan/detectors";

const SKILL_DIGEST_HEX = 12;
const MAX_IDENTITY_CHARS = 128;
const HASHED_PIN_HEX = 64;

/** The skill texts one run reads: the per-file skill, plus the batch skill
 * when batching is on. */
export const piSkillTexts = (batch: boolean): readonly string[] =>
  [piSkillPath(), ...(batch ? [piBatchSkillPath()] : [])].map((path) => readFileSync(path, "utf8"));

/** `<pin>+skill.<digest>` — kept inside the 128-char safe identity: a pin
 * too long for the suffix is replaced by its own digest, which stays
 * deterministic and distinct per pin. A mutable alias (`latest`, `unknown`)
 * stays as it is: a suffix would make it look pinned and let the run reuse
 * results. */
export const skillBoundFingerprint = (pin: string, skillTexts: readonly string[]): string => {
  if (!isPinnedIdentity(pin)) return pin;
  const suffix = `+skill.${sha256Hex(JSON.stringify(skillTexts)).slice(0, SKILL_DIGEST_HEX)}`;
  const base =
    pin.length + suffix.length <= MAX_IDENTITY_CHARS
      ? pin
      : `h.${sha256Hex(pin).slice(0, HASHED_PIN_HEX)}`;
  return `${base}${suffix}`;
};

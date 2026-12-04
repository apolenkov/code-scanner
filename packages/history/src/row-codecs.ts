// Generic SQLite column codecs; malformed columns, enums, and JSON fail
// at the boundary. The table-specific decoders built on these primitives
// live in history-rows.ts and history-run-rows.ts.

import type { SQLOutputValue } from "node:sqlite";

export type Row = Record<string, SQLOutputValue>;

export const column = (row: Row, name: string): SQLOutputValue => {
  const value = row[name];
  if (value === undefined) {
    throw new Error(`history: row is missing column ${name}`);
  }
  return value;
};

export const asString = (value: SQLOutputValue, ctx: string): string => {
  if (typeof value !== "string") {
    throw new TypeError(`history: ${ctx} is not a string`);
  }
  return value;
};

export const asInt = (value: SQLOutputValue, ctx: string): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new TypeError(`history: ${ctx} is not a safe integer`);
  }
  return value;
};

export const optString = (
  value: SQLOutputValue,
  ctx: string,
): string | undefined => (value === null ? undefined : asString(value, ctx));

export const optInt = (
  value: SQLOutputValue,
  ctx: string,
): number | undefined => (value === null ? undefined : asInt(value, ctx));

export const parseJson = (raw: string, ctx: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`history: ${ctx} holds invalid JSON`);
  }
};

export const asStringList = (
  value: unknown,
  ctx: string,
): readonly string[] => {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    throw new Error(`history: ${ctx} is not a string array`);
  }
  return value;
};

/** Narrows a stored string to a supported enum member. */
export const oneOf = <T extends string>(
  value: string,
  allowed: readonly T[],
  ctx: string,
): T => {
  const hit = allowed.find((candidate) => candidate === value);
  if (hit === undefined) {
    throw new Error(
      `history: ${ctx} holds unexpected ${JSON.stringify(value)}`,
    );
  }
  return hit;
};

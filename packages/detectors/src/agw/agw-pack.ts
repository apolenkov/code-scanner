// Packing of many small files into one AGW request (spec
// detector-remote-agw-batching "packing of small files"). Members are joined by a
// blank-line + marker separator; AGW was verified live not to glue an
// entity across it. Offsets are UTF-16 code units in the packed text.
// Anything that cannot be attributed to exactly one member (an entity
// crossing or lying in a separator, an unpositioned entity) makes the
// caller rescan the members one by one — never a guess.

import type { PositionedEntity } from "./agw-position.js";

const AGW_PACK_SEPARATOR = "\n\n---\n\n";

export interface PackMember {
  /** Caller's index of the member. */
  readonly index: number;
  /** Member text range [start, end) inside the packed text. */
  readonly start: number;
  readonly end: number;
}

export interface PackedRequest {
  readonly text: string;
  readonly members: readonly PackMember[];
}

interface OpenRequest {
  parts: string[];
  members: PackMember[];
  length: number;
}

const seal = (open: OpenRequest): PackedRequest => ({
  text: open.parts.join(AGW_PACK_SEPARATOR),
  members: open.members,
});

/** Greedy in-order packing: a member joins the open request while the
 * packed text stays within `limit` UTF-16 units. Deterministic — the
 * result depends only on the ordered texts. Each text must fit `limit`. */
export const packTexts = (
  items: readonly { readonly index: number; readonly text: string }[],
  limit: number,
): readonly PackedRequest[] => {
  const sealed: PackedRequest[] = [];
  const open: OpenRequest = { parts: [], members: [], length: 0 };
  const flush = (): void => {
    if (open.parts.length > 0) sealed.push(seal(open));
    open.parts = [];
    open.members = [];
    open.length = 0;
  };
  for (const { index, text } of items) {
    const gap = open.parts.length === 0 ? 0 : AGW_PACK_SEPARATOR.length;
    if (open.length + gap + text.length > limit) flush();
    const start =
      open.parts.length === 0 ? 0 : open.length + AGW_PACK_SEPARATOR.length;
    open.parts.push(text);
    open.members.push({ index, start, end: start + text.length });
    open.length = start + text.length;
  }
  flush();
  return sealed;
};

/** Entities per member with offsets rebased to the member text, plus the
 * members that must be rescanned one by one because an entity touches
 * them without lying inside a single member (it crosses the separator).
 * An entity lying wholly inside the separator belongs to no file and is
 * dropped. */
interface PackSplit {
  readonly byMember: ReadonlyMap<number, readonly PositionedEntity[]>;
  readonly rescan: ReadonlySet<number>;
}

/** Undefined when an entity has no position at all: it cannot be
 * attributed to any file, so the whole request must be rescanned. */
export const splitPackedEntities = (
  request: PackedRequest,
  entities: readonly PositionedEntity[],
): PackSplit | undefined => {
  const byMember = new Map<number, PositionedEntity[]>(
    request.members.map((member) => [member.index, []]),
  );
  const rescan = new Set<number>();
  for (const entity of entities) {
    const { offset } = entity;
    if (offset === undefined) return undefined;
    const end = offset + entity.length;
    const touched = request.members.filter(
      (member) => member.start < end && offset < member.end,
    );
    const [only] = touched;
    if (
      only !== undefined &&
      touched.length === 1 &&
      offset >= only.start &&
      end <= only.end
    ) {
      byMember
        .get(only.index)
        ?.push({ ...entity, offset: offset - only.start });
    } else {
      for (const member of touched) rescan.add(member.index);
    }
  }
  return { byMember, rescan };
};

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

interface PackState {
  readonly sealed: PackedRequest[];
  readonly open: OpenRequest;
}

const emptyOpen = (): OpenRequest => ({ parts: [], members: [], length: 0 });

const seal = (open: OpenRequest): PackedRequest => ({
  text: open.parts.join(AGW_PACK_SEPARATOR),
  members: open.members,
});

const flush = (state: PackState): void => {
  if (state.open.parts.length === 0) return;
  state.sealed.push(seal(state.open));
  state.open.parts = [];
  state.open.members = [];
  state.open.length = 0;
};

const addPackedItem = (
  state: PackState,
  item: { readonly index: number; readonly text: string },
  limit: number,
): void => {
  const gap = state.open.parts.length === 0 ? 0 : AGW_PACK_SEPARATOR.length;
  if (state.open.length + gap + item.text.length > limit) flush(state);
  const start = state.open.parts.length === 0 ? 0 : state.open.length + AGW_PACK_SEPARATOR.length;
  state.open.parts.push(item.text);
  state.open.members.push({ index: item.index, start, end: start + item.text.length });
  state.open.length = start + item.text.length;
};

/** Greedy in-order packing: a member joins the open request while the
 * packed text stays within `limit` UTF-16 units. Deterministic — the
 * result depends only on the ordered texts. Each text must fit `limit`. */
export const packTexts = (
  items: readonly { readonly index: number; readonly text: string }[],
  limit: number,
): readonly PackedRequest[] => {
  const state: PackState = { sealed: [], open: emptyOpen() };
  items.forEach((item) => {
    addPackedItem(state, item, limit);
  });
  flush(state);
  return state.sealed;
};

/** Entities per member with offsets rebased to the member text, plus the
 * members that must be rescanned one by one because an entity touches
 * them without lying inside a single member (it crosses the separator).
 * An entity lying wholly inside the separator belongs to no file and is
 * dropped. */
export interface PackSplit {
  readonly byMember: ReadonlyMap<number, readonly PositionedEntity[]>;
  readonly rescan: ReadonlySet<number>;
}

interface MutablePackSplit {
  readonly byMember: Map<number, PositionedEntity[]>;
  readonly rescan: Set<number>;
}

const placeEntity = (
  split: MutablePackSplit,
  request: PackedRequest,
  entity: PositionedEntity,
): boolean => {
  const { offset } = entity;
  if (offset === undefined) {
    return false;
  }
  const end = offset + entity.length;
  const touched = request.members.filter((member) => member.start < end && offset < member.end);
  const [only] = touched;
  if (only !== undefined && touched.length === 1 && offset >= only.start && end <= only.end) {
    split.byMember.get(only.index)?.push({ ...entity, offset: offset - only.start });
    return true;
  }
  touched.forEach((member) => {
    split.rescan.add(member.index);
  });
  return true;
};

/** Undefined when an entity has no position at all: it cannot be
 * attributed to any file, so the whole request must be rescanned. */
export const splitPackedEntities = (
  request: PackedRequest,
  entities: readonly PositionedEntity[],
): PackSplit | undefined => {
  const split: MutablePackSplit = {
    byMember: new Map(request.members.map((member) => [member.index, []])),
    rescan: new Set<number>(),
  };
  const complete = entities.reduce((ok, entity) => {
    if (!ok) {
      return false;
    }
    return placeEntity(split, request, entity);
  }, true);
  return complete ? split : undefined;
};

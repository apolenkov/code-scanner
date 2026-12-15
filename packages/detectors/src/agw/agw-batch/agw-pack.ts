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
  readonly parts: readonly string[];
  readonly members: readonly PackMember[];
  readonly length: number;
}

interface PackState {
  readonly sealed: readonly PackedRequest[];
  readonly open: OpenRequest;
}

const EMPTY_OPEN: OpenRequest = { parts: [], members: [], length: 0 };

const seal = (open: OpenRequest): PackedRequest => ({
  text: open.parts.join(AGW_PACK_SEPARATOR),
  members: open.members,
});

const flushOpen = (state: PackState): PackState =>
  state.open.parts.length === 0
    ? state
    : { sealed: [...state.sealed, seal(state.open)], open: EMPTY_OPEN };

const addPackedItem = (
  state: PackState,
  item: { readonly index: number; readonly text: string },
  limit: number,
): PackState => {
  const gap = state.open.parts.length === 0 ? 0 : AGW_PACK_SEPARATOR.length;
  const withRoom = state.open.length + gap + item.text.length > limit ? flushOpen(state) : state;
  const start =
    withRoom.open.parts.length === 0 ? 0 : withRoom.open.length + AGW_PACK_SEPARATOR.length;
  const open: OpenRequest = {
    parts: [...withRoom.open.parts, item.text],
    members: [
      ...withRoom.open.members,
      { index: item.index, start, end: start + item.text.length },
    ],
    length: start + item.text.length,
  };
  return { sealed: withRoom.sealed, open };
};

/** Greedy in-order packing: a member joins the open request while the
 * packed text stays within `limit` UTF-16 units. Deterministic — the
 * result depends only on the ordered texts. Each text must fit `limit`. */
export const packTexts = (
  items: readonly { readonly index: number; readonly text: string }[],
  limit: number,
): readonly PackedRequest[] => {
  const packed = items.reduce<PackState>((state, item) => addPackedItem(state, item, limit), {
    sealed: [],
    open: EMPTY_OPEN,
  });
  return flushOpen(packed).sealed;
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

interface AddEntityInput {
  readonly state: PackSplit;
  readonly member: PackMember;
  readonly entity: PositionedEntity;
  readonly offset: number;
}

const addEntity = ({ state, member, entity, offset }: AddEntityInput): PackSplit => {
  const list = state.byMember.get(member.index) ?? [];
  const byMember = new Map([
    ...state.byMember.entries(),
    [member.index, [...list, { ...entity, offset: offset - member.start }]] as const,
  ]);
  return { byMember, rescan: state.rescan };
};

/** Undefined when an entity has no position at all: it cannot be
 * attributed to any file, so the whole request must be rescanned. */
export const splitPackedEntities = (
  request: PackedRequest,
  entities: readonly PositionedEntity[],
): PackSplit | undefined => {
  const empty: PackSplit = {
    byMember: new Map(request.members.map((member) => [member.index, []])),
    rescan: new Set<number>(),
  };
  const final = entities.reduce<PackSplit | undefined>((state, entity) => {
    if (state === undefined) {
      return undefined;
    }
    const { offset } = entity;
    if (offset === undefined) {
      return undefined;
    }
    const end = offset + entity.length;
    const touched = request.members.filter((member) => member.start < end && offset < member.end);
    const [only] = touched;
    if (only !== undefined && touched.length === 1 && offset >= only.start && end <= only.end) {
      return addEntity({ state, member: only, entity, offset });
    }
    const rescan = new Set([...state.rescan, ...touched.map((member) => member.index)]);
    return { byMember: state.byMember, rescan };
  }, empty);
  return final;
};

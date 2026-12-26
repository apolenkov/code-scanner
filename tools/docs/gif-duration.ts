// Read GIF's graphic control delays without decoding or introducing another tool.
const HEADER_SIZE = 13;
const SIGNATURE_SIZE = 6;
const GLOBAL_PACKED_OFFSET = 10;
const IMAGE_PACKED_OFFSET = 9;
const IMAGE_DESCRIPTOR_SIZE = 10;
const GRAPHIC_CONTROL = 0xf9;
const EXTENSION = 0x21;
const IMAGE = 0x2c;
const TRAILER = 0x3b;
const COLOR_TABLE_FLAG = 0x80;
const COLOR_COUNT_MASK = 7;
const RGB_BYTES = 3;
const GRAPHIC_CONTROL_SIZE = 4;
const DELAY_OFFSET = 2;
const DELAY_UNIT_MS = 10;

const colorTableBytes = (packed: number): number =>
  packed & COLOR_TABLE_FLAG ? RGB_BYTES * 2 ** ((packed & COLOR_COUNT_MASK) + 1) : 0;

const skipBlocks = (bytes: Buffer, start: number): number => {
  let offset = start;
  let size = bytes.readUInt8(offset);
  while (size !== 0) {
    offset += size + 1;
    size = bytes.readUInt8(offset);
  }
  return offset + 1;
};

interface FrameState {
  readonly offset: number;
  readonly elapsed: number;
  readonly delay: number;
}

const extension = (bytes: Buffer, state: FrameState): FrameState => {
  const label = state.offset + 1;
  const size = label + 1;
  if (bytes.readUInt8(label) !== GRAPHIC_CONTROL) {
    return { ...state, offset: skipBlocks(bytes, size) };
  }
  if (bytes.readUInt8(size) !== GRAPHIC_CONTROL_SIZE) throw new Error("invalid GIF delay");
  return {
    ...state,
    offset: skipBlocks(bytes, size),
    delay: bytes.readUInt16LE(size + DELAY_OFFSET),
  };
};

const image = (bytes: Buffer, state: FrameState): FrameState => {
  const packed = bytes.readUInt8(state.offset + IMAGE_PACKED_OFFSET);
  const start = state.offset + IMAGE_DESCRIPTOR_SIZE + colorTableBytes(packed) + 1;
  return { offset: skipBlocks(bytes, start), elapsed: state.elapsed + state.delay, delay: 0 };
};

const next = (bytes: Buffer, state: FrameState, marker: number): FrameState => {
  if (marker === EXTENSION) return extension(bytes, state);
  if (marker === IMAGE) return image(bytes, state);
  throw new Error("invalid GIF block");
};

/** Duration of a single animation cycle, as encoded by the image frame delays. */
export const gifDurationMs = (bytes: Buffer): number => {
  if (!/^GIF8[79]a$/u.test(bytes.toString("ascii", 0, SIGNATURE_SIZE))) {
    throw new Error("invalid GIF header");
  }
  const offset = HEADER_SIZE + colorTableBytes(bytes.readUInt8(GLOBAL_PACKED_OFFSET));
  let state: FrameState = { offset, elapsed: 0, delay: 0 };
  let marker = bytes.readUInt8(state.offset);
  while (marker !== TRAILER) {
    state = next(bytes, state, marker);
    marker = bytes.readUInt8(state.offset);
  }
  return state.elapsed * DELAY_UNIT_MS;
};

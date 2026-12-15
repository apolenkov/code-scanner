// Bounded read of an opened descriptor: never buffers more than the cap.

const READ_CHUNK_BYTES = 65_536;

/** Minimal read surface of a file handle (structurally a Node FileHandle). */
export interface CappedReader {
  read(
    buffer: Buffer,
    offset: number,
    length: number,
    position: number | null,
  ): Promise<{ readonly bytesRead: number }>;
}

interface ReadState {
  readonly total: number;
  readonly chunks: readonly Buffer[];
}

const readNextChunk = async (
  reader: CappedReader,
  cap: number,
  state: ReadState,
): Promise<readonly Buffer[]> => {
  if (state.total >= cap) {
    return state.chunks;
  }
  const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, cap - state.total));
  const { bytesRead } = await reader.read(chunk, 0, chunk.length, null);
  if (bytesRead === 0) {
    return state.chunks;
  }
  return readNextChunk(reader, cap, {
    total: state.total + bytesRead,
    chunks: [...state.chunks, chunk.subarray(0, bytesRead)],
  });
};

/** Reads at most `cap` bytes: pass maxFileBytes + 1 — the extra byte proves
 * the file outgrew the limit without buffering the rest of it. */
export const readCapped = async (reader: CappedReader, cap: number): Promise<Buffer> => {
  const chunks = await readNextChunk(reader, cap, { total: 0, chunks: [] });
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  return Buffer.concat(chunks, total);
};

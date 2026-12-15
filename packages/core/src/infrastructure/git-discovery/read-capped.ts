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
  total: number;
  readonly chunks: Buffer[];
}

const readNextChunk = async (
  reader: CappedReader,
  cap: number,
  state: ReadState,
): Promise<void> => {
  if (state.total >= cap) {
    return;
  }
  const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, cap - state.total));
  const { bytesRead } = await reader.read(chunk, 0, chunk.length, null);
  if (bytesRead === 0) {
    return;
  }
  state.chunks.push(chunk.subarray(0, bytesRead));
  state.total += bytesRead;
  await readNextChunk(reader, cap, state);
};

/** Reads at most `cap` bytes: pass maxFileBytes + 1 — the extra byte proves
 * the file outgrew the limit without buffering the rest of it. */
export const readCapped = async (reader: CappedReader, cap: number): Promise<Buffer> => {
  const state: ReadState = { total: 0, chunks: [] };
  await readNextChunk(reader, cap, state);
  return Buffer.concat(state.chunks, state.total);
};

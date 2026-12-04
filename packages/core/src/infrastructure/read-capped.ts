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

/** Reads at most `cap` bytes: pass maxFileBytes + 1 — the extra byte proves
 * the file outgrew the limit without buffering the rest of it. */
export const readCapped = async (
  reader: CappedReader,
  cap: number,
): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  const state = { total: 0 };
  while (state.total < cap) {
    const chunk = Buffer.allocUnsafe(
      Math.min(READ_CHUNK_BYTES, cap - state.total),
    );
    const { bytesRead } = await reader.read(chunk, 0, chunk.length, null);
    if (bytesRead === 0) {
      break;
    }
    chunks.push(chunk.subarray(0, bytesRead));
    state.total += bytesRead;
  }
  return Buffer.concat(chunks, state.total);
};

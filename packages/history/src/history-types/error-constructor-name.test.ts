import { describe, expect, it } from "vitest";

import { HistoryOwnershipError, ScanQueueError } from "../index.js";

describe("history error constructors", () => {
  it("keeps constructor.name equal to the error type name", () => {
    const ownership = new HistoryOwnershipError();
    expect(ownership.constructor.name).toBe("HistoryOwnershipError");
    expect(ownership).toBeInstanceOf(HistoryOwnershipError);
    expect(ownership.name).toBe("HistoryOwnershipError");
    const queue = new ScanQueueError("queue-full");
    expect(queue.constructor.name).toBe("ScanQueueError");
    expect(queue).toBeInstanceOf(ScanQueueError);
    expect(queue.name).toBe("ScanQueueError");
    expect(queue.code).toBe("queue-full");
  });
});

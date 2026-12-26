import { createMutableArray, type MutableArray } from "../../../state/mutable-collections.js";
import { createStateCell, updateCell } from "../../../state/state-cell.js";
import type { UiRunManager } from "../../../test-utils/ui/ui-run-manager-runtime.fixture.js";
import type { UiProgressEvent } from "../../contract/dto.js";

/** Each read advances the injected clock past the 30 s shutdown window. */
export const advancingClock = (start: number, step: number): (() => number) => {
  const now = createStateCell(start);
  return () => {
    const tick = now.get();
    updateCell(now, (currentValue) => currentValue + step);
    return tick;
  };
};

export const subscribeToProgress = (
  manager: UiRunManager,
  scanId: string,
): { readonly events: MutableArray<UiProgressEvent>; readonly unsubscribe: () => void } => {
  const events = createMutableArray<UiProgressEvent>();
  const unsubscribe = manager.subscribe(scanId, (event) => events.push(event));
  return { events, unsubscribe };
};

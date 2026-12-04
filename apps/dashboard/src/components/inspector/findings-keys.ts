/** Scoped findings-list keys: j/k move between finding summaries, c
 * shows the focused card's context, Escape hides it again. The handler
 * runs on the list container only, so the catalog's document-level `g`
 * map never sees these keystrokes. */

const CARD_SELECTOR = "[data-finding-card]";
const SUMMARY_SELECTOR = "summary[data-finding-summary]";
const CONTEXT_BUTTON_SELECTOR = "button[data-context-button]";
const EXPANDED_BUTTON_SELECTOR =
  'button[data-context-button][aria-expanded="true"]';
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

const findingSummaries = (container: HTMLElement): readonly HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>(SUMMARY_SELECTOR),
];

const focusedSummary = (target: Element): HTMLElement | null => {
  if (target instanceof HTMLElement && target.matches(SUMMARY_SELECTOR)) {
    return target;
  }
  const card = target.closest(CARD_SELECTOR);
  return card?.querySelector<HTMLElement>(SUMMARY_SELECTOR) ?? null;
};

const focusSummary = (
  container: HTMLElement,
  target: Element,
  step: number,
): boolean => {
  const summaries = findingSummaries(container);
  const focused = focusedSummary(target);
  const at = focused === null ? -1 : summaries.indexOf(focused);
  const next = summaries[(at + step + summaries.length) % summaries.length];
  if (next === undefined) {
    return false;
  }
  next.focus();
  for (const candidate of summaries) {
    candidate.tabIndex = candidate === next ? 0 : -1;
  }
  return true;
};

const pressButton = (
  container: HTMLElement,
  target: Element,
  selector: string,
): HTMLButtonElement | null => {
  const card =
    target.closest(CARD_SELECTOR) ?? container.querySelector(CARD_SELECTOR);
  return card?.querySelector<HTMLButtonElement>(selector) ?? null;
};

const showContext = (container: HTMLElement, target: Element): boolean => {
  const card = target.closest(CARD_SELECTOR);
  if (card instanceof HTMLDetailsElement && !card.open) {
    return false;
  }
  const button = pressButton(container, target, CONTEXT_BUTTON_SELECTOR);
  if (button === null) {
    return false;
  }
  button.click();
  return true;
};

const hideContext = (container: HTMLElement, target: Element): boolean => {
  const button = pressButton(container, target, EXPANDED_BUTTON_SELECTOR);
  if (button === null) {
    return false;
  }
  button.click();
  button.focus();
  return true;
};

const isPlainKey = (event: KeyboardEvent): boolean =>
  !event.defaultPrevented &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.altKey &&
  !event.isComposing;

const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.closest(EDITABLE_SELECTOR) !== null;

const KEY_ACTIONS: Readonly<Record<string, typeof showContext>> = {
  j: (container, target) => focusSummary(container, target, 1),
  k: (container, target) => focusSummary(container, target, -1),
  c: showContext,
  Escape: hideContext,
};

/** Container key handler (native listener): handles one key, else ignores. */
export const handleFindingsKeyDown = (
  container: HTMLElement,
  event: KeyboardEvent,
): void => {
  if (!isPlainKey(event) || isEditableTarget(event.target)) {
    return;
  }
  if (!(event.target instanceof Element)) {
    return;
  }
  const handled = KEY_ACTIONS[event.key]?.(container, event.target) ?? false;
  if (handled) {
    event.preventDefault();
    event.stopPropagation();
  }
};

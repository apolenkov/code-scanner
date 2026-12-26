import { useEffect, useEffectEvent, useRef } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),details > summary:first-of-type,[tabindex]:not([tabindex="-1"])';

const focusableItems = (frame: HTMLElement): readonly HTMLElement[] => {
  const closed = [...frame.querySelectorAll("details:not([open])")];
  return [...frame.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (item) =>
      item.closest("[hidden],[inert]") === null &&
      closed.every(
        (details) =>
          !details.contains(item) ||
          details.querySelector(":scope > summary")?.contains(item) === true,
      ),
  );
};

const nextTabIndex = (index: number, length: number, backwards: boolean): number => {
  if (backwards) {
    return index <= 0 ? length - 1 : index - 1;
  }
  return (index + 1) % length;
};

const trapTab = (event: KeyboardEvent, frame: HTMLElement): void => {
  event.preventDefault();
  const items = focusableItems(frame);
  if (items.length === 0) return;
  const index = items.findIndex((item) => item === document.activeElement);
  const next = nextTabIndex(index, items.length, event.shiftKey);
  items[next]?.focus();
};

interface InertBackground {
  readonly element: Element;
  readonly inert: string | null;
}

const inertBackgroundOf = (frame: HTMLElement | null): readonly InertBackground[] =>
  [...document.body.children]
    .filter((element) => !element.contains(frame))
    .map((element) => ({ element, inert: element.getAttribute("inert") }));

const makeInert = (background: readonly InertBackground[]): void => {
  background.forEach(({ element }) => {
    element.setAttribute("inert", "");
  });
};

const restoreInert = (background: readonly InertBackground[]): void => {
  background.forEach(({ element, inert }) => {
    if (inert === null) element.removeAttribute("inert");
    else element.setAttribute("inert", inert);
  });
};

const modalKeyDown = (
  event: KeyboardEvent,
  frame: HTMLElement | null,
  onEscape: () => void,
): void => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    onEscape();
    return;
  }
  if (event.key === "Tab" && frame !== null) {
    trapTab(event, frame);
  }
};

const useModalBehavior = (onClose: () => void) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(() => {
    onClose();
  });

  useEffect(() => {
    const opener = document.activeElement;
    const frame = frameRef.current;
    const background = inertBackgroundOf(frame);
    makeInert(background);
    if (frame !== null && !frame.contains(document.activeElement)) {
      (focusableItems(frame)[0] ?? frame).focus();
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      modalKeyDown(event, frame, close);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      restoreInert(background);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return frameRef;
};

/** Modal dialog chrome: focus enters on open (unless a child already took
 * it), Tab is trapped, Escape closes from anywhere, focus returns to the
 * opener on close, and the backdrop does not chain scrolling. */
export const ModalFrame = ({
  label,
  onClose,
  children,
}: {
  readonly label: string;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}): React.ReactPortal => {
  const frameRef = useModalBehavior(onClose);

  return createPortal(
    <div
      ref={frameRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto overscroll-contain wrap-anywhere bg-bg/80 pt-3 sm:pt-24 [&_:focus]:outline-2 [&_:focus]:outline-offset-2 [&_:focus]:outline-(--focus)"
    >
      {children}
    </div>,
    document.body,
  );
};

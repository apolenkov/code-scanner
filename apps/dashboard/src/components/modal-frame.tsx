import { useEffect, useRef } from "react";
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

const trapTab = (event: KeyboardEvent, frame: HTMLElement): void => {
  event.preventDefault();
  const items = focusableItems(frame);
  if (items.length === 0) return;
  const index = items.findIndex((item) => item === document.activeElement);
  const next = event.shiftKey
    ? index <= 0
      ? items.length - 1
      : index - 1
    : (index + 1) % items.length;
  items[next]?.focus();
};

const useModalBehavior = (onClose: () => void) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement;
    const frame = frameRef.current;
    const background = [...document.body.children]
      .filter((element) => !element.contains(frame))
      .map((element) => ({ element, inert: element.getAttribute("inert") }));
    for (const { element } of background) element.setAttribute("inert", "");
    if (frame !== null && !frame.contains(document.activeElement)) {
      (focusableItems(frame)[0] ?? frame).focus();
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      } else if (event.key === "Tab" && frame !== null) trapTab(event, frame);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      for (const { element, inert } of background) {
        if (inert === null) element.removeAttribute("inert");
        else element.setAttribute("inert", inert);
      }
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
}) => {
  const frameRef = useModalBehavior(onClose);

  return createPortal(
    <div
      ref={frameRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto overscroll-contain wrap-anywhere bg-bg/80 pt-24 [&_:focus]:outline-2 [&_:focus]:outline-offset-2 [&_:focus]:outline-(--focus)"
    >
      {children}
    </div>,
    document.body,
  );
};

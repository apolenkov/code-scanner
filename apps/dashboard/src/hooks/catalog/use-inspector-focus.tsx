// Transient keyboard focus transfer; the URL continues to select only files.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

interface FocusRequest {
  readonly path: string;
  readonly findingId: string;
  readonly opener: HTMLButtonElement;
}

interface InspectorFocus {
  readonly request: FocusRequest | null;
  readonly begin: (request: FocusRequest) => void;
  readonly claim: (request: FocusRequest) => boolean;
  readonly cancel: () => void;
  readonly closing: () => void;
}

const FocusContext = createContext<InspectorFocus | null>(null);

export const useInspectorFocus = (): InspectorFocus | null => useContext(FocusContext);

const inInspector = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.closest('[aria-label="Inspector"],[role="dialog"][aria-label^="Inspector:"]') !== null;

const treeRowFor = (path: string): HTMLElement | undefined => {
  const rows = [...document.querySelectorAll<HTMLElement>('[role="treeitem"][data-path]')];
  return (
    rows.find((row) => row.dataset.path === path) ??
    rows.find((row) => row.tabIndex === 0) ??
    document.querySelector<HTMLElement>('input[aria-label="Filter files"]') ??
    undefined
  );
};

const restoreToOpener = (current: FocusRequest | null, path: string): void => {
  if (current?.opener.isConnected === true) current.opener.focus();
  else treeRowFor(path)?.focus();
};

const useInspectorFocusTracking = () => {
  const inside = useRef(false);
  useEffect(() => {
    const handleFocus = (event: FocusEvent): void => {
      inside.current = inInspector(event.target);
    };
    document.addEventListener("focusin", handleFocus);
    return () => {
      document.removeEventListener("focusin", handleFocus);
    };
  }, []);
  return inside;
};

const useRestoreInspectorFocus = (
  selected: string | null,
  activeRef: React.RefObject<FocusRequest | null>,
  cancel: () => void,
) => {
  const previous = useRef(selected);
  const insideRef = useInspectorFocusTracking();
  useEffect(() => {
    const path = previous.current;
    previous.current = selected;
    if (path === null || selected === path) return;
    const current = activeRef.current;
    if (selected !== null && current?.path === selected) return;
    cancel();
    if (selected !== null) return;
    if (insideRef.current || inInspector(document.activeElement)) restoreToOpener(current, path);
    insideRef.current = false;
  }, [selected, activeRef, cancel, insideRef]);
  return useCallback(() => {
    insideRef.current = true;
  }, [insideRef]);
};

interface ScopeProps {
  readonly selected: string | null;
  readonly children: React.ReactNode;
}

export const InspectorFocusScope = ({ selected, children }: ScopeProps): React.JSX.Element => {
  const [request, setRequest] = useState<FocusRequest | null>(null);
  const active = useRef<FocusRequest | null>(null);
  const claimed = useRef<FocusRequest | null>(null);
  const begin = useCallback((next: FocusRequest): void => {
    active.current = next;
    setRequest(next);
  }, []);
  const cancel = useCallback((): void => {
    active.current = null;
  }, []);
  const claim = useCallback((next: FocusRequest): boolean => {
    if (active.current !== next || claimed.current === next) return false;
    claimed.current = next;
    return true;
  }, []);
  const closing = useRestoreInspectorFocus(selected, active, cancel);
  const value = useMemo(
    () => ({ request, begin, cancel, claim, closing }),
    [request, begin, cancel, claim, closing],
  );
  return <FocusContext value={value}>{children}</FocusContext>;
};

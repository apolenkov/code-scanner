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
}

const FocusContext = createContext<InspectorFocus | null>(null);

export const useInspectorFocus = (): InspectorFocus | null => useContext(FocusContext);

const useRestoreInspectorFocus = (
  selected: string | null,
  activeRef: React.RefObject<FocusRequest | null>,
  cancel: () => void,
): void => {
  useEffect(() => {
    const current = activeRef.current;
    if (current === null || selected === current.path) return;
    cancel();
    if (selected === null && current.opener.isConnected) current.opener.focus();
  }, [selected, activeRef, cancel]);
};

export const InspectorFocusScope = ({
  selected,
  children,
}: {
  readonly selected: string | null;
  readonly children: React.ReactNode;
}): React.JSX.Element => {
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
  useRestoreInspectorFocus(selected, active, cancel);
  const value = useMemo(() => ({ request, begin, cancel, claim }), [request, begin, cancel, claim]);
  return <FocusContext value={value}>{children}</FocusContext>;
};

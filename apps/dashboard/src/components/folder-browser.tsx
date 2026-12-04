import { useRef, useState } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import { BrowserBody } from "./folder-browser-body.js";
import { BrowserControls, PasteField } from "./folder-controls.js";
import { ModalFrame } from "./modal-frame.js";

/** Home-root folder browser. Directory changes reset the active row while
 * preserving focus only when navigation started in the focused list. */

const useNavigationFocus = (onGo: (path: string | null) => void) => {
  const container = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const onContainerReady = (element: HTMLDivElement | null): void => {
    container.current = element;
  };
  const onListNavigate = (path: string | null): void => {
    const focused = document.activeElement;
    const role = focused?.getAttribute("role");
    pending.current =
      focused !== null &&
      container.current?.contains(focused) === true &&
      (role === "option" || role === "listbox");
    onGo(path);
  };
  const onFocusReady = (element: HTMLElement | null): void => {
    if (element === null || !pending.current) return;
    pending.current = false;
    if (document.activeElement === document.body) element.focus();
  };
  const onFocusCapture = (): void => {
    pending.current = false;
  };
  return { onContainerReady, onListNavigate, onFocusReady, onFocusCapture };
};

interface FolderBrowserProps {
  readonly api: DashboardApi;
  readonly initialPath: string | null;
  readonly recentTargets: readonly string[];
  readonly onSelect: (path: string) => void;
  readonly onClose: () => void;
}

export const FolderBrowser = (props: FolderBrowserProps) => {
  const [dir, setDir] = useState<string | null>(props.initialPath);
  const [hidden, setHidden] = useState(false);
  const { onContainerReady, onFocusCapture, onListNavigate, onFocusReady } =
    useNavigationFocus(setDir);
  return (
    <ModalFrame label="Choose a folder" onClose={props.onClose}>
      <div
        ref={onContainerReady}
        onFocusCapture={onFocusCapture}
        className="w-[480px] max-w-[90vw] space-y-3 border border-control bg-bg p-4 shadow-lg"
      >
        <h2 className="text-sm text-ink">Choose a folder</h2>
        <BrowserControls
          hidden={hidden}
          onToggleHidden={setHidden}
          recentTargets={props.recentTargets}
          onGo={setDir}
        />
        <BrowserBody
          key={dir ?? "~"}
          api={props.api}
          initialPath={props.initialPath}
          dir={dir}
          hidden={hidden}
          onNavigate={setDir}
          onListNavigate={onListNavigate}
          onFocusReady={onFocusReady}
          onSelect={props.onSelect}
          onClose={props.onClose}
        />
        <PasteField onGo={setDir} />
      </div>
    </ModalFrame>
  );
};

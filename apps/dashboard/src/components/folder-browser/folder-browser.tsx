import { useState } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { ModalFrame } from "../live-region/modal-frame.js";
import { BrowserBody } from "./folder-browser-body.js";
import { BrowserControls, PasteField } from "./folder-controls.js";

/** Home-root folder browser. Directory changes reset the active row while
 * preserving focus only when navigation started in the focused list. */

const useNavigationFocus = (onGo: (path: string | null) => void) => {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [pending, setPending] = useState(false);
  const onContainerReady = (element: HTMLDivElement | null): void => {
    setContainer(element);
  };
  const onListNavigate = (path: string | null): void => {
    const focused = document.activeElement;
    const role = focused?.getAttribute("role");
    const fromList =
      focused !== null &&
      container?.contains(focused) === true &&
      (role === "option" || role === "listbox");
    setPending(fromList);
    onGo(path);
  };
  const onFocusReady = (element: HTMLElement | null): void => {
    if (element === null || !pending) return;
    setPending(false);
    if (document.activeElement === document.body) element.focus();
  };
  const onFocusCapture = (): void => {
    setPending(false);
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

interface DialogFrameProps {
  readonly onContainerReady: (element: HTMLDivElement | null) => void;
  readonly onFocusCapture: () => void;
  readonly controls: React.ComponentProps<typeof BrowserControls>;
  readonly children: React.ReactNode;
}

const DialogFrame = ({
  onContainerReady,
  onFocusCapture,
  controls,
  children,
}: DialogFrameProps) => (
  <div
    ref={onContainerReady}
    onFocusCapture={onFocusCapture}
    className="w-[480px] max-w-[90vw] space-y-3 border border-control bg-bg p-4 shadow-lg"
  >
    <h2 className="text-sm text-ink">Choose a folder</h2>
    <BrowserControls {...controls} />
    {children}
  </div>
);

interface ControlsInput {
  readonly hidden: boolean;
  readonly onToggleHidden: (hidden: boolean) => void;
  readonly recentTargets: readonly string[];
  readonly onGo: (path: string | null) => void;
}

const controlsOf = (input: ControlsInput): React.ComponentProps<typeof BrowserControls> => ({
  hidden: input.hidden,
  onToggleHidden: input.onToggleHidden,
  recentTargets: input.recentTargets,
  onGo: input.onGo,
});

interface BodyInput {
  readonly props: FolderBrowserProps;
  readonly dir: string | null;
  readonly hidden: boolean;
  readonly setDir: (path: string | null) => void;
  readonly onListNavigate: (path: string | null) => void;
  readonly onFocusReady: (element: HTMLElement | null) => void;
}

const bodyPropsOf = (input: BodyInput): React.ComponentProps<typeof BrowserBody> => ({
  api: input.props.api,
  initialPath: input.props.initialPath,
  dir: input.dir,
  hidden: input.hidden,
  onNavigate: input.setDir,
  onListNavigate: input.onListNavigate,
  onFocusReady: input.onFocusReady,
  onSelect: input.props.onSelect,
  onClose: input.props.onClose,
});

const BrowserDialogBody = (props: FolderBrowserProps) => {
  const [dir, setDir] = useState<string | null>(props.initialPath);
  const [hidden, setHidden] = useState(false);
  const { onContainerReady, onFocusCapture, onListNavigate, onFocusReady } =
    useNavigationFocus(setDir);
  const controls = controlsOf({
    hidden,
    onToggleHidden: setHidden,
    recentTargets: props.recentTargets,
    onGo: setDir,
  });
  const body = bodyPropsOf({ props, dir, hidden, setDir, onListNavigate, onFocusReady });
  return (
    <DialogFrame
      onContainerReady={onContainerReady}
      onFocusCapture={onFocusCapture}
      controls={controls}
    >
      <BrowserBody key={dir ?? "~"} {...body} />
      <PasteField onGo={setDir} />
    </DialogFrame>
  );
};

export const FolderBrowser = (props: FolderBrowserProps): React.JSX.Element => (
  <ModalFrame label="Choose a folder" onClose={props.onClose}>
    <BrowserDialogBody {...props} />
  </ModalFrame>
);

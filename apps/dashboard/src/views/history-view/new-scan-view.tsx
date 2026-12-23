import { useEffect, useRef, useState } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { BusySlotNotice } from "../../components/add-stream/busy-slot-notice.js";
import { DeadlinePicker } from "../../components/copy-path/deadline-picker.js";
import { PinHint } from "../../components/live-region/pin-hint.js";
import { QueuedCard, UndoBar } from "../../components/queue-section/queued-card.js";
import { TargetPicker } from "../../components/target-picker/target-picker.js";
import { useScanForm } from "../../hooks/use-scan-detail/use-scan-form.js";
import type { NavMode } from "../../hooks/use-type-ahead/use-url-state.js";
import type { UrlState } from "../../model/tools-summary/url-state.js";
import { BrowserDialog } from "./new-scan-browser-dialog.js";
import { FormHeader, ResumeDriftNotice, RevealOption, SubmitButton } from "./new-scan-parts.js";
import { StreamPicker } from "./new-scan-stream-picker.js";

type ScanForm = ReturnType<typeof useScanForm>;

const BUSY_SLOT_CODE = "scan-already-running";

const SubmitError = ({
  api,
  form,
  setUrl,
}: {
  readonly api: DashboardApi;
  readonly form: ScanForm;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (form.error !== null) ref.current?.focus();
  }, [form.error]);
  if (form.error?.field !== null) return null;
  if (form.error.code === BUSY_SLOT_CODE) {
    return <BusySlotNotice api={api} setUrl={setUrl} />;
  }
  return (
    <div ref={ref} tabIndex={-1} role="alert" className="space-y-1">
      <p className="text-sm text-sev-high">{form.error.message}</p>
      {(form.error.issues?.length ?? 0) > 0 && (
        <ul className="list-disc pl-5 text-xs text-ink-2">
          {form.error.issues?.map((issue) => <li key={issue}>{issue}</li>) ?? null}
        </ul>
      )}
      <p className="text-xs text-ink-2">Checks run again on Start</p>
    </div>
  );
};

interface ScanFormBodyProps {
  readonly api: DashboardApi;
  readonly form: ScanForm;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
  readonly onBrowse: () => void;
}

const FormActions = ({ api, form, url, setUrl }: Omit<ScanFormBodyProps, "onBrowse">) => (
  <>
    {url.resume !== null && form.drift.drifted && (
      <ResumeDriftNotice checked={form.drift.acknowledged} onChange={form.setDriftAcknowledged} />
    )}
    <RevealOption checked={form.reveal} onChange={form.setReveal} />
    <SubmitError api={api} form={form} setUrl={setUrl} />
    <SubmitButton busy={form.busy} blocked={form.submitBlocked} />
  </>
);

const TargetField = ({ form, url, setUrl, onBrowse }: Omit<ScanFormBodyProps, "api">) => (
  <TargetPicker
    error={form.error}
    path={url.path}
    recentTargets={form.recentTargets}
    onChange={(path) => {
      form.clearError();
      setUrl({ path }, "replace");
    }}
    onBrowse={onBrowse}
  />
);

const ScanFormBody = ({ api, form, url, setUrl, onBrowse }: ScanFormBodyProps) => (
  <form
    className="space-y-5 py-4"
    noValidate
    onSubmit={(event) => {
      event.preventDefault();
      if (!form.submitBlocked) void form.submit();
    }}
  >
    <TargetField form={form} url={url} setUrl={setUrl} onBrowse={onBrowse} />
    <StreamPicker form={form} value={form.selection} onChange={form.updateSelection} />
    <PinHint streams={form.selection.streams} />
    <DeadlinePicker
      value={url.deadline}
      onChange={(deadline) => {
        form.clearError();
        setUrl({ deadline }, "replace");
      }}
    />
    <FormActions api={api} form={form} url={url} setUrl={setUrl} />
  </form>
);

const ScanArea = ({ api, form, url, setUrl, onBrowse }: ScanFormBodyProps) => {
  if (form.loadingResume) {
    return <p className="py-5 text-sm text-ink-2">loading scan…</p>;
  }
  if (form.queued !== null) {
    return (
      <>
        <QueuedCard
          position={form.queued.position}
          onCancel={() => {
            form.clearError();
            void form.cancelQueued();
          }}
        />
        {form.error !== null && (
          <p role="alert" className="py-3 text-xs text-sev-high">
            {form.error.message}. Cancel again to retry.
          </p>
        )}
      </>
    );
  }
  return <ScanFormBody api={api} form={form} url={url} setUrl={setUrl} onBrowse={onBrowse} />;
};

const FormNotices = ({ form }: { readonly form: ScanForm }) => (
  <>
    {form.loadError !== undefined && (
      <p role="alert" className="py-3 text-xs text-sev-high">
        {form.loadError}
      </p>
    )}
    {form.undoAvailable && <UndoBar onUndo={form.undoCancel} />}
  </>
);

interface NewScanViewProps {
  readonly api: DashboardApi;
  readonly url: UrlState;
  readonly setUrl: (patch: Partial<UrlState>, mode: NavMode) => void;
}

export const NewScanView = (props: NewScanViewProps): React.JSX.Element => {
  const { api, url, setUrl } = props;
  const form = useScanForm({ api, url, setUrl });
  const [browserOpen, setBrowserOpen] = useState(false);
  const openBrowser = (): void => {
    setBrowserOpen(true);
  };
  return (
    <section aria-label="new scan" className="max-w-2xl py-5">
      <FormHeader
        resuming={url.resume !== null}
        onCancel={() => {
          setUrl({ view: "history", resume: null }, "push");
        }}
      />
      <FormNotices form={form} />
      <ScanArea api={api} form={form} url={url} setUrl={setUrl} onBrowse={openBrowser} />
      <BrowserDialog
        api={api}
        url={url}
        recentTargets={form.recentTargets}
        open={browserOpen}
        setUrl={setUrl}
        onClose={() => {
          setBrowserOpen(false);
        }}
      />
    </section>
  );
};

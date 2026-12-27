import type { StreamOption } from "../../api/types.js";
import type { StreamSelection } from "../../components/scan-options/stream-checkboxes.js";
import { StreamCheckboxes } from "../../components/scan-options/stream-checkboxes.js";
import type { useScanForm } from "../../hooks/scan-form/use-scan-form.js";
import { availableOssTools } from "../../model/scan/scan-request.js";

/** Leading characters of a scan id shown in notes. */
const SHORT_ID_LENGTH = 8;

type ScanForm = ReturnType<typeof useScanForm>;

const ossToolsOf = (options: readonly StreamOption[]): readonly string[] => {
  const oss = options.find((option) => option.id === "oss");
  return availableOssTools(oss);
};

const piAvailable = (options: readonly StreamOption[]): boolean =>
  options.find((option) => option.id === "pi")?.preflight?.ok !== false;

const applyLocal = (form: ScanForm, options: readonly StreamOption[]): void => {
  form.updateSelection({
    streams: ["oss"],
    ossTools: [...ossToolsOf(options)],
  });
};

const applyOssPi = (form: ScanForm, options: readonly StreamOption[]): void => {
  form.updateSelection({
    streams: piAvailable(options) ? ["oss", "pi"] : ["oss"],
    ossTools: [...ossToolsOf(options)],
  });
};

const PRESET_BUTTON =
  "rounded-[2px] border border-rule px-2 py-1 text-xs text-ink-2 hover:bg-surface";

const RecheckButton = ({ form }: { readonly form: ScanForm }) => (
  <button
    type="button"
    className="ml-auto px-1 text-xs text-ink-2 underline underline-offset-2"
    aria-disabled={form.streamOptions.loading}
    onClick={() => {
      if (form.streamOptions.loading) return;
      form.clearError();
      form.streamOptions.reloadFresh();
    }}
  >
    Re-check
  </button>
);

const PresetBar = ({ form }: { readonly form: ScanForm }) => {
  const options = form.streamOptions.data?.options ?? [];
  return (
    <div className="flex flex-wrap gap-2 pb-2">
      <button
        type="button"
        className={PRESET_BUTTON}
        disabled={form.streamOptions.loading}
        onClick={() => {
          applyLocal(form, options);
        }}
      >
        Local only (oss)
      </button>
      <button
        type="button"
        className={PRESET_BUTTON}
        disabled={form.streamOptions.loading}
        onClick={() => {
          applyOssPi(form, options);
        }}
      >
        oss + Pi
      </button>
      <RecheckButton form={form} />
    </div>
  );
};

/** The stored AGW rejection is a fallback only: the live check owns the
 * truth, and an unknown verdict keeps the last-scan warning. */
const showAgwFallback = (form: ScanForm): boolean => {
  if (form.agwAuthFailure === undefined) return false;
  const state = form.streamOptions.data?.options.find((option) => option.id === "agw")?.preflight
    ?.state;
  return state === undefined || state === "unknown";
};

const StreamNotes = ({ form }: { readonly form: ScanForm }) => (
  <>
    {form.deselected.length > 0 && (
      <p className="text-xs text-ink-2">deselected: unavailable — {form.deselected.join(", ")}</p>
    )}
    {showAgwFallback(form) && form.agwAuthFailure !== undefined && (
      <p role="note" className="text-xs text-sev-medium">
        Anonymization gateway rejected the credentials in scan #
        {form.agwAuthFailure.scanId.slice(0, SHORT_ID_LENGTH)} (
        {new Date(form.agwAuthFailure.at).toLocaleDateString()}) — it stays off until you turn it
        on.
      </p>
    )}
    {form.submitNote !== undefined && <p className="text-xs text-ink-2">{form.submitNote}</p>}
  </>
);

export const StreamPicker = ({
  form,
  value,
  onChange,
}: {
  readonly form: ScanForm;
  readonly value: StreamSelection;
  readonly onChange: (selection: StreamSelection) => void;
}): React.JSX.Element => {
  return (
    <div className="space-y-2" aria-live="polite">
      <PresetBar form={form} />
      {form.streamOptions.loading ? (
        <p aria-busy="true" className="text-xs text-ink-2">
          Checking tools…
        </p>
      ) : (
        <>
          <StreamCheckboxes
            options={form.streamOptions.data?.options ?? []}
            value={value}
            onChange={onChange}
          />
          <StreamNotes form={form} />
        </>
      )}
    </div>
  );
};

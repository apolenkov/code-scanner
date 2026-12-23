import { useState } from "react";

/** Browser chrome that needs no listing: the hidden toggle, recent
 * targets, and the paste-a-path field. */

const RecentSelect = ({
  recentTargets,
  onGo,
}: {
  readonly recentTargets: readonly string[];
  readonly onGo: (path: string) => void;
}) =>
  recentTargets.length === 0 ? null : (
    <label className="flex items-center gap-1 text-xs text-ink-2">
      Recent
      <select
        aria-label="Recent folders"
        value=""
        onChange={(event) => {
          if (event.target.value !== "") {
            onGo(event.target.value);
          }
        }}
        className="max-w-48 rounded-[2px] border border-control bg-surface px-1 py-0.5 text-xs text-ink"
      >
        <option value="">▾</option>
        {recentTargets.map((target) => (
          <option key={target} value={target}>
            {target}
          </option>
        ))}
      </select>
    </label>
  );

export const PasteField = ({
  onGo,
}: {
  readonly onGo: (path: string) => void;
}): React.JSX.Element => {
  const [pasted, setPasted] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (pasted.trim() !== "") {
          onGo(pasted.trim());
        }
      }}
    >
      <input
        type="text"
        aria-label="or paste a path"
        placeholder="or paste a path"
        autoComplete="off"
        spellCheck={false}
        value={pasted}
        onChange={(event) => {
          setPasted(event.target.value);
        }}
        className="w-full rounded-[2px] border border-control bg-surface px-2 py-1 text-xs text-ink"
      />
    </form>
  );
};

export const BrowserControls = ({
  hidden,
  onToggleHidden,
  recentTargets,
  onGo,
}: {
  readonly hidden: boolean;
  readonly onToggleHidden: (hidden: boolean) => void;
  readonly recentTargets: readonly string[];
  readonly onGo: (path: string) => void;
}): React.JSX.Element => (
  <div className="flex flex-wrap items-center gap-3">
    <label className="flex items-center gap-1 text-xs text-ink-2">
      <input
        type="checkbox"
        checked={hidden}
        onChange={(event) => {
          onToggleHidden(event.target.checked);
        }}
      />
      Show hidden
    </label>
    <RecentSelect recentTargets={recentTargets} onGo={onGo} />
  </div>
);

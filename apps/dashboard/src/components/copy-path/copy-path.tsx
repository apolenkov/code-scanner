/** Copy-path button for scan rows and headers. Never throws: missing
 * clipboard support degrades to a no-op so history stays usable. */

/** The one clipboard write in the dashboard. Never throws: the API is
 * missing outside secure contexts and a denial must not break the view, so the
 * outcome is returned for callers that want to announce it. */
export const writeClipboard = async (
  text: string,
): Promise<"copied" | "unavailable" | "failed"> => {
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (clipboard === undefined) {
    return "unavailable";
  }
  try {
    await clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
};

const copyText = async (text: string): Promise<void> => {
  await writeClipboard(text);
};

export const CopyPath = ({
  path,
  label = "Copy path",
}: {
  readonly path: string;
  readonly label?: string;
}): React.JSX.Element => (
  <button
    type="button"
    title={label}
    aria-label={`${label}: ${path}`}
    onClick={() => void copyText(path)}
    className="min-h-6 shrink-0 rounded-[2px] border border-control sm:border-transparent px-1.5 py-0.5 font-mono text-xs text-ink-2 hover:bg-surface hover:text-ink"
  >
    Copy path
  </button>
);

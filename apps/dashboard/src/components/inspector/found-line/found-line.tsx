/** Found line with an optional loaded value: mask before load, value on a
 * unique match, mask plus a hint when the value is not isolated. Short
 * values stay fully hidden. The value lives only in the passed prop —
 * no storage, URL, or logs here. */

import type { ViewerFinding } from "@codescan/viewer";

import { maskLengthOf } from "../../../model/file-adapter/finding-explain.js";

const SHORT_VALUE_LIMIT = 8;

const isShort = (excerpt: string): boolean => {
  const length = maskLengthOf(excerpt);
  return length === null || length <= SHORT_VALUE_LIMIT;
};

const Masked = ({ finding }: { readonly finding: ViewerFinding }) => {
  const length = maskLengthOf(finding.excerpt);
  if (length === null || length <= SHORT_VALUE_LIMIT) {
    return (
      <span>
        <code>{finding.excerpt}</code> · short value, fully hidden
      </span>
    );
  }
  return (
    <span>
      <code>{finding.excerpt}</code> · {length} characters
    </span>
  );
};

const ValueLine = ({ value }: { readonly value: string }) => (
  <p className="mt-1 text-xs">
    <span className="text-ink-2">Found </span>
    <code className="wrap-anywhere">{value}</code>{" "}
    <span className="text-ink-2">· read from your repository, not stored</span>
  </p>
);

const MaskedLine = ({
  finding,
  loaded,
}: {
  readonly finding: ViewerFinding;
  readonly loaded: boolean;
}) => (
  <p className="mt-1 text-xs">
    <span className="text-ink-2">Found </span>
    <Masked finding={finding} />
    {loaded && (
      <span className="text-ink-2"> · exact value not isolated — see the highlighted line</span>
    )}
  </p>
);

export const FoundLine = ({
  finding,
  value,
  loaded,
}: {
  readonly finding: ViewerFinding;
  readonly value: string | null;
  readonly loaded: boolean;
}): React.JSX.Element => {
  if (isShort(finding.excerpt)) {
    return <MaskedLine finding={finding} loaded={false} />;
  }
  if (loaded && value !== null) {
    return <ValueLine value={value} />;
  }
  return <MaskedLine finding={finding} loaded={loaded} />;
};

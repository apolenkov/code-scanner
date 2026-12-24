/** File-line window for one finding: numbered lines, the hit line
 * marked by stripe + glyph + `aria-current` (never colour alone).
 * Line numbers are `aria-hidden` and unselectable, so copying skips them.
 * No `dangerouslySetInnerHTML` — React escapes every line. */

import { useEffect, useState } from "react";

import { type ApiError, isApiError } from "../../../api/http-api/http-api.js";
import type { ContextLine, ContextResponse } from "../../../api/types.js";
import {
  contextErrorCopy,
  type ContextWhere,
} from "../../../model/finding-context/context-errors.js";
import { findMaskWindow } from "../../../model/finding-context/context-window.js";

/** Delay before the skeleton replaces the button label (no flicker). */
const SKELETON_DELAY_MS = 150;
const SKELETON_ROWS = 7;

const windowOf = (line: ContextLine, excerpt: string) => {
  const hit = findMaskWindow(excerpt, line.text);
  if (hit === null) {
    return null;
  }
  const points = Array.from(line.text);
  return {
    before: points.slice(0, hit.start).join(""),
    mark: points.slice(hit.start, hit.end).join(""),
    after: points.slice(hit.end).join(""),
  };
};

const CodeText = ({ line, excerpt }: { readonly line: ContextLine; readonly excerpt: string }) => {
  const window = windowOf(line, excerpt);
  return (
    <code className="min-w-0 flex-1 text-ink wrap-anywhere">
      {window === null ? (
        line.text
      ) : (
        <>
          {window.before}
          <mark className="bg-transparent font-semibold underline decoration-2 underline-offset-2">
            {window.mark}
          </mark>
          {window.after}
        </>
      )}
      {line.truncated && <em className="text-ink-2"> … (line truncated)</em>}
    </code>
  );
};

const CodeLine = ({
  line,
  excerpt,
  current,
}: {
  readonly line: ContextLine;
  readonly excerpt: string;
  readonly current: boolean;
}) => (
  <li
    {...(current ? { "aria-current": "true" } : {})}
    className={`flex min-w-0 gap-2 px-2 py-0.5 ${
      current ? "border-l-[3px] border-ink bg-code-hit" : ""
    }`}
  >
    <span className="sr-only">{`line ${String(line.n)}`}</span>
    {current && (
      <>
        <span aria-hidden="true" className="select-none">
          ▶
        </span>
        <span className="sr-only">finding line</span>
      </>
    )}
    <span aria-hidden="true" className="w-[3ch] shrink-0 text-right text-ink-2 select-none">
      {line.n}
    </span>
    <CodeText line={line} excerpt={excerpt} />
  </li>
);

const ContextSkeleton = () => {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, SKELETON_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);
  if (!visible) {
    return null;
  }
  return (
    <div aria-hidden="true" className="space-y-1 py-1">
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <div key={index} className="h-4 rounded-sm bg-code-bg motion-safe:animate-pulse" />
      ))}
    </div>
  );
};

interface ContextErrorProps {
  readonly error: ApiError | Error;
  readonly where: ContextWhere;
  readonly onRetry: () => void;
}

const ContextError = ({ error, where, onRetry }: ContextErrorProps) => {
  const copy = isApiError(error)
    ? contextErrorCopy(error, where)
    : {
        headline: `Context could not be loaded for ${where.path}:${String(where.line)}. Try again later`,
        refused: false,
        retryable: false,
      };
  return (
    <div role="status" className="border border-rule px-2 py-1 text-xs">
      <p className="text-ink">{copy.headline}</p>
      {copy.retryable && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 min-h-8 rounded-[2px] border border-control px-2 py-0.5 text-xs text-ink hover:bg-surface"
        >
          Try again
        </button>
      )}
    </div>
  );
};

const CodeLines = ({
  response,
  excerpt,
}: {
  readonly response: ContextResponse;
  readonly excerpt: string;
}) => (
  <ol translate="no" className="py-1 font-mono text-xs leading-5 whitespace-pre-wrap [tab-size:4]">
    {response.lines.map((line) => (
      <CodeLine key={line.n} line={line} excerpt={excerpt} current={line.n === response.hitLine} />
    ))}
  </ol>
);

interface ContextBlockProps {
  readonly path: string;
  readonly excerpt: string;
  readonly response: ContextResponse | undefined;
  readonly status: "loading" | "loaded" | "error";
  readonly error: ApiError | Error | undefined;
  readonly where: ContextWhere;
  readonly onRetry: () => void;
}

export const ContextBlock = ({
  path,
  excerpt,
  response,
  status,
  error,
  where,
  onRetry,
}: ContextBlockProps): React.JSX.Element => {
  if (status === "error" && error !== undefined) {
    return <ContextError error={error} where={where} onRetry={onRetry} />;
  }
  if (status === "loading" || response === undefined) {
    return <ContextSkeleton />;
  }
  const first = response.lines[0]?.n ?? response.hit.start;
  const last = response.lines[response.lines.length - 1]?.n ?? response.hit.end;
  return (
    <figure
      role="group"
      aria-label={`${path} lines ${String(first)} to ${String(last)}`}
      className="overflow-hidden rounded-sm border border-rule bg-code-bg"
    >
      <CodeLines response={response} excerpt={excerpt} />
      <figcaption className="border-t border-rule px-2 py-1 text-xs text-ink-2">
        This line is read from your repository and is not stored
      </figcaption>
    </figure>
  );
};

// Public entry point that exports the portable viewer components and model.
export { FileDrawer } from "./files/file-drawer.js";
export { FilesTable } from "./files/files-table.js";
export type { SelectSpec } from "./findings/filters.js";
export { FilterBar, FilterSelect, FindingSortSelect, selectField } from "./findings/filters.js";
export type { ExcerptMode } from "./findings/finding/finding-details.js";
export { excerptModeOf } from "./findings/finding/finding-details.js";
export {
  detectorStreamLabel,
  findingCountLabel,
  findingEngineLabel,
  findingKindLabel,
  piStatusLabel,
  streamTag,
} from "./findings/finding/finding-labels.js";
export { FindingsTable } from "./findings/findings-table.js";
export { displayPath, pathPrefixes } from "./model/display-path.js";
export {
  errorSentence,
  errorSubject,
  type ErrorWords,
  errorWordsFor,
} from "./model/error-words.js";
export * from "./model/model.js";
export { isSafePiReason, piReasonLabel } from "./model/pi-reason.js";
export { isSafePiReviewReason, piReviewReasonLabel } from "./model/pi-reason.js";
export { App } from "./report/app.js";
export { CatalogSummary } from "./report/catalog-summary.js";
export { EngineCoverage, StreamTag } from "./report/engine-coverage.js";
export { SeverityBadge, VerdictBadge } from "./report/severity-badge.js";

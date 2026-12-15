// Public entry point that exports the portable viewer components and model.
export { App } from "./analysis-evidence/app.js";
export { CatalogSummary } from "./analysis-evidence/catalog-summary.js";
export { EngineCoverage, StreamTag } from "./analysis-evidence/engine-coverage.js";
export { FilesTable } from "./analysis-evidence/files-table.js";
export type { SelectSpec } from "./analysis-evidence/filters.js";
export {
  FilterBar,
  FilterSelect,
  FindingSortSelect,
  selectField,
} from "./analysis-evidence/filters.js";
export { FileDrawer } from "./file-drawer.js";
export type { ExcerptMode } from "./finding-details/finding-details.js";
export { excerptModeOf } from "./finding-details/finding-details.js";
export {
  detectorStreamLabel,
  findingCountLabel,
  findingEngineLabel,
  findingKindLabel,
  piStatusLabel,
  streamTag,
} from "./finding-details/finding-labels.js";
export { FindingsTable } from "./finding-details/findings-table.js";
export * from "./model/model.js";
export { isSafePiReason, piReasonLabel } from "./model/pi-reason.js";
export { isSafePiReviewReason, piReviewReasonLabel } from "./model/pi-reason.js";
export { SeverityBadge, VerdictBadge } from "./model/severity-badge.js";

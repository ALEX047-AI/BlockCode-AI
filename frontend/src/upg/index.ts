/** Публичный API UPG для студий. */
export { useProjectGraph, useAnalyzeProject, summarizeGraph, findNode, edgesOf, searchNodes, breadcrumb } from './graph';
export type { GraphSummary } from './graph';
export { selectEntity, getSelection, subscribeSelection, useSelection, useSelectionStore } from './selection';
export type { UpgSelection } from './selection';
export {
  reveal,
  registerProjection,
  useRevealTarget,
  useRevealHighlight,
  hasProjectionHandler,
  availability,
  defaultAvailability,
  flashElement,
  goBack,
  goForward,
  setRevealNavigator,
  useRevealStore,
  projectionPath,
  prefersReducedMotion,
  HIGHLIGHT_MS,
} from './reveal';
export type { ProjectionHandler, RevealContext, Availability, RevealResult, Highlight, HistoryEntry } from './reveal';
export { RevealMenu, useRevealItems, PROJECTIONS } from './RevealMenu';

// Public surface of the web side of `sync`: Settings → Sources. The shell mounts it; nothing else here is imported from outside.
export { SourcesPanel } from './SourcesPanel.js';
export type { SourcesApi, SourcesPanelProps } from './SourcesPanel.js';
export { ADO_SOURCE, GITHUB_SOURCE, NOW as FIXTURE_NOW, UNREACHABLE_SOURCE, fakeSourcesApi } from './sources-fixtures.js';
export { SyncChip } from './SyncChip.js';
export type { SyncApi, SyncChipProps } from './SyncChip.js';
export { chipView } from './chip-state.js';
export { browserLive } from './live.js';
export type { LiveSubscribe } from './live.js';
export { SyncBanner } from './SyncBanner.js';
export type { SyncBannerProps } from './SyncBanner.js';
export { noticeFor } from './notice-state.js';
export type { NoticeView } from './notice-state.js';

/** Клиентская модель согласования блоков и кода (Block ⇄ Code Sync). */
export * from './api';
export * from './model';
export { fileVersion } from './hash';
export { changedLines, diffLines, mergeBoth, splitLines } from './lineDiff';
export { keepAsCodeBlocks } from './keepCodeBlock';
export { useSyncStore, type FileSyncInfo } from './store';
export { setRevealHint, getRevealHint, clearRevealHint, type RevealHint } from './revealHints';

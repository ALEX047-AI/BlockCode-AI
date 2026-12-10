/**
 * Дерево файлов Code Studio: построение из FileMeta[] + пустые папки сессии (backend хранит только файлы,
 * папка существует, пока в ней есть файл — пустая папка живёт в памяти до создания первого файла),
 * иконки по типу, планы переименования/удаления папок, проверка имён.
 */
import { File, FileCode, FileCog, FileJson, FileText, FileType, Folder, Globe, Image, Palette, type LucideIcon } from 'lucide-react';
import type { FileMeta } from '../../api/types';

export interface FileTreeNode {
  id: string;
  name: string;
  path: string;
  dir: boolean;
  children?: FileTreeNode[];
  meta?: FileMeta;
}

export const DIR_PREFIX = 'dir:';

export function fileIcon(path: string): LucideIcon {
  const name = path.split('/').pop()?.toLowerCase() ?? '';
  const ext = name.includes('.') ? name.split('.').pop() ?? '' : '';
  if (['py', 'pyi', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'sh'].includes(ext)) return FileCode;
  if (['json', 'jsonc'].includes(ext)) return FileJson;
  if (['html', 'htm', 'xml'].includes(ext)) return Globe;
  if (['css', 'scss', 'less'].includes(ext)) return Palette;
  if (['md', 'txt', 'rst'].includes(ext)) return FileText;
  if (['toml', 'ini', 'cfg', 'conf', 'yaml', 'yml', 'env', 'lock'].includes(ext) || name.startsWith('.') || name === 'dockerfile') return FileCog;
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico'].includes(ext)) return Image;
  if (['ttf', 'woff', 'woff2'].includes(ext)) return FileType;
  return File;
}

export function folderIcon(): LucideIcon {
  return Folder;
}

export function parentDir(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** Проверка имени файла/папки (правила путей backend: без .., без управляющих символов, ≤ 240). Возвращает ключ ошибки или null. */
export function validateName(name: string, fullPath: string, existing: Set<string>): string | null {
  const n = name.trim();
  if (!n) return 'empty';
  if (n.includes('/') || n.includes('\\')) return 'slash';
  if (n === '.' || n === '..') return 'dots';
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(n)) return 'control';
  if (fullPath.length > 240) return 'tooLong';
  if (existing.has(fullPath)) return 'exists';
  return null;
}

export function buildFileTree(files: FileMeta[], virtualDirs: string[] = []): FileTreeNode[] {
  interface Dir { node: FileTreeNode; dirs: Map<string, Dir>; files: FileTreeNode[] }
  const root: Dir = { node: { id: DIR_PREFIX, name: '', path: '', dir: true }, dirs: new Map(), files: [] };
  const ensureDir = (path: string): Dir => {
    let cur = root;
    if (!path) return cur;
    const parts = path.split('/');
    parts.forEach((part, i) => {
      const p = parts.slice(0, i + 1).join('/');
      let next = cur.dirs.get(part);
      if (!next) {
        next = { node: { id: DIR_PREFIX + p, name: part, path: p, dir: true }, dirs: new Map(), files: [] };
        cur.dirs.set(part, next);
      }
      cur = next;
    });
    return cur;
  };
  for (const d of virtualDirs) ensureDir(d);
  for (const f of files) {
    const dir = ensureDir(parentDir(f.path));
    dir.files.push({ id: f.path, name: f.path.split('/').pop() ?? f.path, path: f.path, dir: false, meta: f });
  }
  const toNodes = (d: Dir): FileTreeNode[] => [
    ...[...d.dirs.values()].sort((a, b) => a.node.name.localeCompare(b.node.name)).map((sub) => ({ ...sub.node, children: toNodes(sub) })),
    ...d.files.sort((a, b) => a.name.localeCompare(b.name)),
  ];
  return toNodes(root);
}

/** Все файлы внутри папки (рекурсивно). */
export function filesUnder(files: FileMeta[], dir: string): FileMeta[] {
  const prefix = `${dir}/`;
  return files.filter((f) => f.path.startsWith(prefix));
}

/** План переименования: файл — одна пара, папка — пары для всех вложенных файлов. */
export function renamePlan(files: FileMeta[], from: string, to: string, isDir: boolean): [string, string][] {
  if (!isDir) return [[from, to]];
  return filesUnder(files, from).map((f) => [f.path, to + f.path.slice(from.length)]);
}

/** Пустые папки, которые остаются после удаления/переименования (виртуальные пути). */
export function remapVirtualDirs(dirs: string[], from: string, to: string | null): string[] {
  return dirs
    .map((d) => (d === from || d.startsWith(`${from}/`) ? (to === null ? null : to + d.slice(from.length)) : d))
    .filter((d): d is string => d !== null);
}

/** Пустые папки, в которых уже появились файлы, больше не нужно помнить. */
export function pruneVirtualDirs(dirs: string[], files: FileMeta[]): string[] {
  return dirs.filter((d) => !files.some((f) => f.path.startsWith(`${d}/`)));
}

export function ancestorsOf(path: string): string[] {
  const parts = path.split('/');
  return parts.slice(0, -1).map((_, i) => DIR_PREFIX + parts.slice(0, i + 1).join('/'));
}

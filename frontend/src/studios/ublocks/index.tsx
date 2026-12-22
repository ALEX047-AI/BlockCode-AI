/**
 * Block Studio (маршрут /p/:pid/blocks): универсальные блоки для любого поддержанного языка. Блоки — это
 * код файла: слева палитра, в центре блоки, справа код. Правка с любой стороны сразу видна на другой,
 * кнопка «Показать как код» плавно превращает блоки в текст программы и обратно.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bot, ChevronsDownUp, LayoutGrid, Search, ChevronsUpDown, Code2, PanelLeftClose, PanelLeftOpen, Redo2, Save, Undo2, Blocks as BlocksIcon,
} from 'lucide-react';
import { Banner, Button, ContextMenu, EmptyState, IconButton, SegmentedControl, Select, SkeletonRows, useContextMenu, type MenuEntry } from '../../ds';
import type { StudioProps } from '../../shell/StudioWorkspace';
import { useFiles } from '../../api/hooks';
import { useProjectStore } from '../../state/project';
import { useCommand } from '../../shell/commands';
import { askAi } from '../../shell/events';
import { reveal, findNode, useProjectGraph, useRevealTarget } from '../../upg';
import { BlockEditor } from '../../ub/editor/BlockEditor';
import { useUbDocument } from '../../ub/editor/useDocument';
import { registerUbI18n } from '../../ub/i18n';
import { langForPath } from '../../ub/languages';
import { blockAtLine, blockLines, headline, walk, type UBlock, type UDocument } from '../../ub/model';
import {
  blockAtPath, duplicateBlock, indentBlock, insertBlock, locate, newStatement, outdentBlock, pathOf, removeBlock, shiftBlock, type BlockPath,
} from '../../ub/edit';
import { expandSnippet, type Snippet } from '../../ub/snippets';
import { saveFile } from '../code/fileOps';
import { useUbStudio, type UbView } from './store';
import { Palette } from './Palette';
import { ProjectSearch, useProjectIndex } from './ProjectSearch';
import { findDefinitions } from '../../ub/project';
import { MakeBlockDialog, RenameDialog } from './CustomBlocks';
import { identifiersIn, renameInCode } from '../../ub/rename';
import { useCustomBlocks } from '../../ub/customStore';
import { AI_PACK } from '../../ub/packs/ai';
import { agentSchemeFromDoc, hasAgentScheme } from '../../ub/packs/agentScheme';
import { wfApi } from '../agents/api';
import { toast } from '../../state/notifications';
import { CodePane } from './CodePane';
import './studio.css';

registerUbI18n();

/** Последний активный файл проекта, который уже открывался в блоках (живёт дольше самой студии). */
let seenActive: string | null = null;

export default function UbStudio({ pid }: StudioProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const files = useFiles(pid);
  const graph = useProjectGraph(pid).data?.graph ?? null;
  const activeFile = useProjectStore((s) => s.activeFile);
  const { path, setPath, view, setView, palette, setPalette, asCode, setAsCode } = useUbStudio();
  const dirty = useProjectStore((s) => s.openFiles.find((f) => f.path === path)?.dirty ?? false);
  const collapsedList = useUbStudio((s) => (path ? s.collapsed[path] : undefined));
  const setCollapsed = useUbStudio((s) => s.setCollapsed);

  /* ------------------------------------------------------------ выбор файла */

  const codeFiles = useMemo(
    () => (files.data ?? []).filter((f) => langForPath(f.path)).map((f) => f.path).sort(),
    [files.data],
  );
  // Ссылка вида /p/:pid/blocks?f=<путь> открывает файл (один раз на ссылку; дальше файл выбирают в списке).
  const [params] = useSearchParams();
  const fromUrl = params.get('f');
  const appliedUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!files.data) return;
    if (fromUrl && fromUrl !== appliedUrl.current && codeFiles.includes(fromUrl)) {
      appliedUrl.current = fromUrl;
      setPath(fromUrl);
      return;
    }
    // Файл, открытый в другом разделе (Код, дерево проекта), открывается и здесь: код и блоки — об одном файле.
    if (activeFile && activeFile !== seenActive && codeFiles.includes(activeFile)) {
      seenActive = activeFile;
      if (activeFile !== path) setPath(activeFile);
      return;
    }
    if (path && codeFiles.includes(path)) return;
    const preferred = activeFile && langForPath(activeFile) ? activeFile : null;
    setPath(preferred ?? codeFiles.find((p) => /(^|\/)main\.\w+$/.test(p)) ?? codeFiles[0] ?? null);
  }, [files.data, codeFiles, path, activeFile, setPath, fromUrl]);

  const navigate = useNavigate();
  const userDefs = useCustomBlocks((st) => st.defs);
  const customDefs = useMemo(() => [...AI_PACK, ...userDefs], [userDefs]);
  const ub = useUbDocument(pid, path, customDefs);
  const doc = ub.doc;

  /* ------------------------------------------------------ проект целиком */

  const ix = useProjectIndex(pid, files.data);
  const positions = useUbStudio((st) => st.positions);
  const setCardPos = useUbStudio((st) => st.setCardPos);
  const resetCards = useUbStudio((st) => st.resetCards);
  const cardsKey = path ? `${pid}/${path}` : null;
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // Переход к строке файла: выполняется, когда документ нужного файла разобран.
  const [jump, setJump] = useState<{ path: string; line: number } | null>(null);
  const openAt = useCallback(
    (file: string, line: number) => {
      setJump({ path: file, line });
      if (file !== path) setPath(file);
    },
    [path, setPath],
  );
  useEffect(() => {
    if (!jump || !doc || jump.path !== path) return;
    const b = blockAtLine(doc, jump.line);
    setSelPath(b ? pathOf(doc, b.id) : null);
    setJump(null);
  }, [jump, doc, path]);
  const gotoDefinition = useCallback(
    async (name: string) => {
      const idx = await ix.ready();
      const all = findDefinitions(idx, name);
      // Сначала определения на языке текущего файла.
      const same = all.filter((d) => langForPath(d.file)?.id === doc?.lang);
      const defs = same.length ? same : all;
      if (defs.length === 1) openAt(defs[0].file, defs[0].line);
      else if (defs.length > 1) {
        setSearchQuery(name);
        setSearchOpen(true);
      } else toast.info(t('bcUb:project.notFound', { name }));
    },
    [ix, openAt, t, doc?.lang],
  );

  /* --------------------------------------------------------- выделение */

  const [selPath, setSelPath] = useState<BlockPath | null>(null);
  // Правка после вставки начинается, когда вставленный блок уже разобран (ревизия документа выросла).
  const [pendingEdit, setPendingEdit] = useState<{ path: BlockPath; start: number; end: number; after: number } | null>(null);
  const editRequest = pendingEdit && ub.revision > pendingEdit.after ? pendingEdit : null;
  const setEditRequest = (r: { path: BlockPath; start: number; end: number } | null, immediate = false) =>
    setPendingEdit(r ? { ...r, after: immediate ? -1 : ub.revision } : null);
  useEffect(() => setSelPath(null), [path]);
  const selected = useMemo(() => (doc && selPath ? blockAtPath(doc, selPath) : null), [doc, selPath]);
  const selRange = useMemo(() => (doc && selected ? blockLines(doc, selected) : null), [doc, selected]);

  const onSelect = useCallback((id: string | null) => setSelPath(id && doc ? pathOf(doc, id) : null), [doc]);
  const change = useCallback(
    (next: UDocument, select?: BlockPath | null) => {
      ub.write(next);
      if (select !== undefined) setSelPath(select);
    },
    [ub],
  );

  const collapsed = useMemo(() => new Set(collapsedList ?? []), [collapsedList]);
  const toggleCollapse = useCallback(
    (key: string, open?: boolean) => {
      if (!path) return;
      const next = new Set(collapsed);
      const isOpen = !next.has(key);
      if ((open ?? !isOpen) === true) next.delete(key);
      else next.add(key);
      setCollapsed(path, [...next]);
    },
    [collapsed, path, setCollapsed],
  );
  const collapseAll = (on: boolean) => {
    if (!path || !doc) return;
    if (!on) return setCollapsed(path, []);
    const keys: string[] = [];
    for (const { block } of walk(doc.root)) {
      if (block.parts.some((p) => typeof p !== 'string')) {
        const p = pathOf(doc, block.id);
        if (p) keys.push(p.join('.'));
      }
    }
    setCollapsed(path, keys);
  };

  /* ------------------------------------------------------------- вставка */

  const insertSnippet = (s: Snippet) => {
    if (!doc) return;
    const { text, start, end } = expandSnippet(s, doc.indentUnit);
    insertText(text, s.kind, { start, end });
  };
  const insertText = (text: string, kind: Snippet['kind'], edit?: { start: number; end: number }) => {
    if (!doc) return;
    const block = newStatement(text, kind);
    let next: UDocument;
    if (selected) {
      const at = locate(doc, selected.id);
      if (!at) return;
      next = insertBlock(doc, at.bodyId, at.index + 1, block);
    } else next = insertBlock(doc, doc.root.id, doc.root.blocks.length, block);
    const p = pathOf(next, block.id);
    change(next, p);
    if (p && edit) setEditRequest({ path: p, ...edit });
  };

  /* ---------------------------------------------------------- свои блоки */

  const [makeFrom, setMakeFrom] = useState<string | null>(null);
  const [renameNames, setRenameNames] = useState<string[] | null>(null);
  const renameAll = (from: string, to: string) => {
    if (!doc) return;
    const r = renameInCode(doc.source, doc.lang, from, to);
    if (r.count) ub.writeText(r.code);
    else toast.info(t('bcUb:rename.none', { name: from }));
  };
  const codeOfBlock = (b: UBlock): string => {
    if (!doc || !b.origin) return b.parts.filter((x): x is string => typeof x === 'string').join('\n');
    const ind = b.origin.indent;
    return doc.source
      .slice(b.origin.start, b.origin.end)
      .split('\n')
      .map((l, i) => (i > 0 && l.startsWith(ind) ? l.slice(ind.length) : l))
      .join('\n');
  };

  /* ------------------------------------------------------- контекстное меню */

  const menu = useContextMenu();
  const menuBlock = doc && menu.state ? [...walk(doc.root)].find((w) => w.block.id === menu.state?.target)?.block ?? null : null;
  const act = (fn: (d: UDocument, id: string) => UDocument | null) => () => {
    if (!doc || !menuBlock) return;
    try {
      const next = fn(doc, menuBlock.id);
      if (next) change(next, pathOf(next, menuBlock.id));
    } catch {
      /* блок исчез после повторного разбора */
    }
  };
  const nodeForLine = (line: number) =>
    graph?.nodes.find((n) => n.file === path && n.range && n.range.line <= line && line <= (n.range.end_line ?? n.range.line) && n.kind !== 'Module' && n.kind !== 'File') ?? null;
  const menuItems: MenuEntry[] = menuBlock
    ? [
        { id: 'edit', label: t('bcUb:menu.edit'), kbd: 'Enter', onSelect: () => {
          const p = doc ? pathOf(doc, menuBlock.id) : null;
          const first = menuBlock.parts[0];
          if (p && typeof first === 'string') setEditRequest({ path: p, start: first.length, end: first.length }, true);
        } },
        { id: 'dup', label: t('bcUb:menu.duplicate'), kbd: 'Ctrl+D', onSelect: act((d, id) => duplicateBlock(d, id)) },
        { id: 'up', label: t('bcUb:menu.moveUp'), kbd: 'Alt+↑', onSelect: act((d, id) => shiftBlock(d, id, -1)) },
        { id: 'down', label: t('bcUb:menu.moveDown'), kbd: 'Alt+↓', onSelect: act((d, id) => shiftBlock(d, id, 1)) },
        { id: 'in', label: t('bcUb:menu.indent'), kbd: 'Tab', onSelect: act((d, id) => indentBlock(d, id)) },
        { id: 'out', label: t('bcUb:menu.outdent'), kbd: 'Shift+Tab', onSelect: act((d, id) => outdentBlock(d, id)) },
        { separator: true, id: 's1' },
        { id: 'code', label: t('bcUb:menu.showCode'), onSelect: () => {
          setView('split');
          setSelPath(doc ? pathOf(doc, menuBlock.id) : null);
        } },
        { id: 'map', label: t('bcUb:menu.showMap'), onSelect: () => {
          const r = doc ? blockLines(doc, menuBlock) : null;
          const node = r ? nodeForLine(r.line) : null;
          if (node) void reveal(node.id, 'map');
        }, disabled: !graph },
        { id: 'explain', label: t('bcUb:menu.explain'), onSelect: () => askAi(headline(menuBlock)) },
        { id: 'rename', label: t('bcUb:menu.rename'), onSelect: () => setRenameNames(doc ? identifiersIn(headline(menuBlock), doc.lang) : []) },
        { id: 'make', label: t('bcUb:menu.makeBlock'), onSelect: () => setMakeFrom(codeOfBlock(menuBlock)) },
        { separator: true, id: 's2' },
        { id: 'del', label: t('bcUb:menu.delete'), kbd: 'Delete', danger: true, onSelect: act((d, id) => removeBlock(d, id).doc) },
      ]
    : [];

  /* ------------------------------------------------------------ команды */

  useCommand({
    id: 'blocks.searchProject', title: 'bcUb:project.title', titleKey: true, category: 'Blocks', keybinding: 'Ctrl+Shift+F',
    run: () => setSearchOpen(true),
  });
  useCommand({
    id: 'blocks.save', title: 'bcUb:studio.save', titleKey: true, category: 'Blocks', keybinding: 'Ctrl+S',
    when: () => !!path, run: () => { if (path) void saveFile(pid, path, qc); },
  });

  // Переход из других студий: сущность графа → файл и блок по строке.
  useRevealTarget('blocks', {
    canReveal: (_id, { node }) => (node ? (node.file && langForPath(node.file) ? true : 'reveal.reason.noCode') : true),
    reveal: (entityId) => {
      const node = findNode(graph, entityId);
      if (!node?.file) return null;
      setPath(node.file);
      const line = node.range?.line ?? 1;
      // Блок выделяется после разбора файла.
      setTimeout(() => {
        const d = useUbStudioDoc.current;
        const b = d ? blockAtLine(d, line) : null;
        if (d && b) setSelPath(pathOf(d, b.id));
      }, 150);
      return null;
    },
  });
  useUbStudioDoc.current = doc;

  /* ------------------------------------------------------------- вывод */

  const stats = useMemo(() => {
    if (!doc) return null;
    let blocks = 0;
    let errors = 0;
    for (const { block } of walk(doc.root)) {
      blocks += 1;
      if (block.error) errors += 1;
    }
    return { blocks, errors, lines: doc.source.split('\n').length };
  }, [doc]);

  const viewOptions: { value: UbView; label: string }[] = [
    { value: 'blocks', label: t('bcUb:studio.viewBlocks') },
    { value: 'split', label: t('bcUb:studio.viewSplit') },
    { value: 'canvas', label: t('bcUb:studio.viewCanvas') },
  ];

  let body: ReactNode;
  if (files.isLoading) body = <div className="ubs-pad"><SkeletonRows rows={6} /></div>;
  else if (!codeFiles.length)
    body = <EmptyState icon={BlocksIcon} title={t('bcUb:studio.noFiles')} description={t('bcUb:studio.noFilesDesc')} />;
  else if (ub.status === 'unsupported')
    body = <EmptyState icon={BlocksIcon} title={t('bcUb:studio.unsupported')} description={t('bcUb:studio.unsupportedDesc')} />;
  else if (ub.status === 'error')
    body = (
      <div className="ubs-pad">
        <Banner kind="err" title={t('bcUb:studio.parseFailed')} actions={<Button size="sm" onClick={ub.retry}>{t('bcUb:studio.retry')}</Button>}>
          {ub.error}
        </Banner>
      </div>
    );
  else if (!doc) body = <div className="ubs-pad" aria-busy><SkeletonRows rows={6} /><span className="ubs-hint">{t('bcUb:studio.loading')}</span></div>;
  else
    body = (
      <div className={`ubs-main${view === 'split' ? ' is-split' : ''}`}>
        {searchOpen ? (
          <ProjectSearch ix={ix} query={searchQuery} onQuery={setSearchQuery} onOpen={openAt} />
        ) : palette && <Palette lang={doc.lang} indentUnit={doc.indentUnit} onInsert={insertSnippet} onInsertCode={(code) => insertText(code, 'custom')} />}
        <div className={`ubs-blocks${view === 'canvas' ? ' is-canvas' : ''}`} data-testid="ub-blocks">
          <BlockEditor
            doc={doc}
            selected={selected?.id ?? null}
            onSelect={onSelect}
            onChange={change}
            onUndo={ub.undo}
            onRedo={ub.redo}
            asCode={asCode}
            collapsed={collapsed}
            onToggleCollapse={toggleCollapse}
            onContextMenu={(e: MouseEvent, id: string) => menu.openAt(e, id)}
            editRequest={editRequest}
            onEditRequestDone={() => setEditRequest(null)}
            onGotoDefinition={(name) => void gotoDefinition(name)}
            layout={view === 'canvas' ? 'canvas' : 'document'}
            positions={cardsKey ? positions[cardsKey] : undefined}
            onMoveCard={(key, pos) => cardsKey && setCardPos(cardsKey, key, pos)}
          />
        </div>
        {view === 'split' && path && (
          <CodePane
            pid={pid}
            path={path}
            range={selRange}
            revision={ub.revision}
            onCursorLine={(line) => {
              const b = blockAtLine(doc, line);
              setSelPath(b ? pathOf(doc, b.id) : null);
            }}
          />
        )}
      </div>
    );

  return (
    <div className="ubs" data-testid="ub-studio">
      <div className="ubs-bar" role="toolbar" aria-label={t('bcUb:studio.convert')}>
        <IconButton
          icon={palette && !searchOpen ? PanelLeftClose : PanelLeftOpen}
          label={palette && !searchOpen ? t('bcUb:palette.hide') : t('bcUb:palette.show')}
          onClick={() => {
            if (searchOpen) {
              setSearchOpen(false);
              setPalette(true);
            } else setPalette(!palette);
          }}
        />
        <IconButton
          icon={Search}
          label={`${t('bcUb:project.title')} (Ctrl+Shift+F)`}
          aria-pressed={searchOpen}
          onClick={() => setSearchOpen(!searchOpen)}
          data-testid="ub-project-search-toggle"
        />
        {codeFiles.length > 0 && (
          <div className="ubs-file">
            <Select
              aria-label={t('bcUb:studio.file')}
              value={path}
              searchable={codeFiles.length > 8}
              options={codeFiles.map((p) => ({ value: p, label: p, hint: langForPath(p)?.label }))}
              onChange={(p) => setPath(p)}
            />
          </div>
        )}
        <span className="ubs-sep" />
        <Button
          size="sm"
          variant={asCode ? 'primary' : 'secondary'}
          icon={asCode ? BlocksIcon : Code2}
          onClick={() => setAsCode(!asCode)}
          data-testid="ub-convert"
          aria-pressed={asCode}
        >
          {asCode ? t('bcUb:studio.toBlocks') : t('bcUb:studio.toCode')}
        </Button>
        <SegmentedControl<UbView> label={t('bcUb:studio.view')} value={view} options={viewOptions} onChange={setView} />
        <span className="ubs-grow" />
        {doc && path && hasAgentScheme(doc) && (
          <Button
            size="sm"
            icon={Bot}
            data-testid="ub-agent-scheme"
            onClick={async () => {
              try {
                const wf = await wfApi.importJson(pid, agentSchemeFromDoc(doc, path));
                await qc.invalidateQueries({ queryKey: ['agents', pid, 'workflows'] });
                navigate(`/p/${encodeURIComponent(pid)}/agents?w=${encodeURIComponent(wf.id)}`);
              } catch (e) {
                toast.err(t('bcUb:ai.schemeFailed'), { message: e instanceof Error ? e.message : String(e) });
              }
            }}
          >
            {t('bcUb:ai.toScheme')}
          </Button>
        )}
        {stats && (
          <span className="ubs-stats">
            {t('bcUb:studio.stats', { blocks: stats.blocks, lines: stats.lines })}
            {stats.errors > 0 && <span className="ubs-err"> · {t('bcUb:studio.errors', { count: stats.errors })}</span>}
          </span>
        )}
        {view === 'canvas' && (
          <IconButton icon={LayoutGrid} label={t('bcUb:canvas.reset')} onClick={() => cardsKey && resetCards(cardsKey)} disabled={!doc} />
        )}
        <IconButton icon={ChevronsDownUp} label={t('bcUb:studio.collapseAll')} onClick={() => collapseAll(true)} disabled={!doc} />
        <IconButton icon={ChevronsUpDown} label={t('bcUb:studio.expandAll')} onClick={() => collapseAll(false)} disabled={!doc} />
        <IconButton icon={Undo2} label={`${t('bcUb:studio.undo')} (Ctrl+Z)`} onClick={ub.undo} disabled={!doc} />
        <IconButton icon={Redo2} label={`${t('bcUb:studio.redo')} (Ctrl+Y)`} onClick={ub.redo} disabled={!doc} />
        <Button
          size="sm"
          variant={dirty ? 'primary' : 'ghost'}
          icon={Save}
          onClick={() => path && void saveFile(pid, path, qc)}
          disabled={!path}
          data-testid="ub-save"
        >
          {dirty ? t('bcUb:studio.save') : t('bcUb:studio.saved')}
        </Button>
      </div>
      {body}
      <ContextMenu state={menu.state} items={menuItems} onClose={menu.close} label={t('bcUb:menu.label')} />
      {doc && <MakeBlockDialog code={makeFrom} lang={doc.lang} onClose={() => setMakeFrom(null)} />}
      <RenameDialog names={renameNames} onClose={() => setRenameNames(null)} onRename={renameAll} />
    </div>
  );
}

/** Последний документ студии (для отложенного выделения при переходе из другой студии). */
const useUbStudioDoc: { current: UDocument | null } = { current: null };

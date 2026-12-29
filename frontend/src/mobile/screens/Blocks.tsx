/**
 * Блоки на телефоне: тот же редактор универсальных блоков, что и в Block Studio (10 языков, свои блоки,
 * набор «ИИ и агенты»). Блоки — это код файла: правка блоков сразу пишет код, «Как код» показывает
 * сам текст. Перетаскивание на сенсорном экране заменено панелью действий выделенного блока
 * (выше/ниже, вложить/вынести, копия, удалить); новый блок — из палитры в нижнем листе.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowUp, Blocks as BlocksIcon, Code2, Copy, FileCode, IndentDecrease, IndentIncrease, Pencil, Plus, Redo2, Save, Trash2, Undo2,
} from 'lucide-react';
import { Banner, Button, EmptyState, IconButton, SkeletonRows } from '../../ds';
import { useFiles } from '../../api/hooks';
import { BlockEditor } from '../../ub/editor/BlockEditor';
import { useUbDocument } from '../../ub/editor/useDocument';
import { registerUbI18n } from '../../ub/i18n';
import { langForPath } from '../../ub/languages';
import { walk, type UDocument } from '../../ub/model';
import {
  blockAtPath, duplicateBlock, indentBlock, insertBlock, locate, newStatement, outdentBlock, pathOf, removeBlock, shiftBlock, type BlockPath,
} from '../../ub/edit';
import { expandSnippet, type Snippet } from '../../ub/snippets';
import { useCustomBlocks } from '../../ub/customStore';
import { AI_PACK } from '../../ub/packs/ai';
import { getModel, getSaved } from '../../editor/models';
import { saveFile } from '../../studios/code/fileOps';
import { Palette } from '../../studios/ublocks/Palette';
import '../../studios/ublocks/studio.css';
import { useMt } from '../i18n';
import { AppBar, ListRow, MSheet, SectionTitle } from '../ui';

registerUbI18n();

export default function BlocksScreen({ pid }: { pid: string }) {
  const [params] = useSearchParams();
  const path = params.get('f');
  if (!path) return <PickFile pid={pid} />;
  return <BlocksForFile key={path} pid={pid} path={path} />;
}

function PickFile({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const files = useFiles(pid);
  const code = (files.data ?? []).filter((f) => langForPath(f.path));
  return (
    <div className="bc-m-screen">
      <AppBar title={mt('blocks.title')} subtitle={pid} onBack={() => navigate(`/?p=${encodeURIComponent(pid)}`)} />
      <div className="bc-m-scroll" data-m-scroll>
        <SectionTitle>{mt('blocks.pickFile')}</SectionTitle>
        {files.isLoading && <div className="bc-m-pad"><SkeletonRows rows={6} height={32} /></div>}
        {!files.isLoading && code.length === 0 && <EmptyState icon={BlocksIcon} title={mt('blocks.noFiles')} />}
        {code.map((f) => (
          <ListRow
            key={f.path}
            icon={FileCode}
            title={<span className="bc-mono">{f.path}</span>}
            subtitle={langForPath(f.path)?.label}
            chevron
            onTap={() => navigate(`?f=${encodeURIComponent(f.path)}`)}
          />
        ))}
      </div>
    </div>
  );
}

function BlocksForFile({ pid, path }: { pid: string; path: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const userDefs = useCustomBlocks((st) => st.defs);
  const customDefs = useMemo(() => [...AI_PACK, ...userDefs], [userDefs]);
  const ub = useUbDocument(pid, path, customDefs);
  const doc = ub.doc;
  const [selPath, setSelPath] = useState<BlockPath | null>(null);
  const [asCode, setAsCode] = useState(false);
  const [palette, setPalette] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [pendingEdit, setPendingEdit] = useState<{ path: BlockPath; start: number; end: number; after: number } | null>(null);
  const editRequest = pendingEdit && ub.revision > pendingEdit.after ? pendingEdit : null;

  const selected = useMemo(() => (doc && selPath ? blockAtPath(doc, selPath) : null), [doc, selPath]);
  // Несохранённые правки: текст модели отличается от сохранённого на сервере.
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const model = getModel(pid, path);
    const saved = getSaved(pid, path);
    setDirty(!!model && !!saved && model.getValue() !== saved.content);
  }, [pid, path, ub.revision]);

  const change = useCallback(
    (next: UDocument, select?: BlockPath | null) => {
      ub.write(next);
      if (select !== undefined) setSelPath(select);
    },
    [ub],
  );
  const act = (fn: (d: UDocument, id: string) => UDocument | null) => {
    if (!doc || !selected) return;
    try {
      const next = fn(doc, selected.id);
      if (next) change(next, pathOf(next, selected.id));
    } catch {
      /* блок исчез после повторного разбора */
    }
  };
  const insertText = (text: string, kind: Snippet['kind'], edit?: { start: number; end: number }) => {
    if (!doc) return;
    const block = newStatement(text, kind);
    let next: UDocument;
    const at = selected ? locate(doc, selected.id) : null;
    if (at) next = insertBlock(doc, at.bodyId, at.index + 1, block);
    else next = insertBlock(doc, doc.root.id, doc.root.blocks.length, block);
    const p = pathOf(next, block.id);
    change(next, p);
    if (p && edit) setPendingEdit({ path: p, ...edit, after: ub.revision });
    setPalette(false);
  };
  const save = async () => {
    await saveFile(pid, path, qc);
    setDirty(false);
  };

  const stats = useMemo(() => {
    if (!doc) return null;
    let blocks = 0;
    for (const _ of walk(doc.root)) blocks += 1;
    return { blocks, lines: doc.source.split('\n').length };
  }, [doc]);
  const name = path.split('/').pop() ?? path;

  let body;
  if (ub.status === 'unsupported') body = <EmptyState icon={BlocksIcon} title={mt('blocks.unsupported')} />;
  else if (ub.status === 'error')
    body = (
      <div className="bc-m-pad">
        <Banner kind="err" title={mt('blocks.loadFailed')} actions={<Button size="sm" onClick={ub.retry}>{mt('blocks.retry')}</Button>}>
          {ub.error}
        </Banner>
      </div>
    );
  else if (!doc) body = <div className="bc-m-pad" aria-busy><SkeletonRows rows={8} height={32} /></div>;
  else
    body = (
      <div className="bc-m-ub" data-testid="m-ub-blocks">
        <BlockEditor
          doc={doc}
          selected={selected?.id ?? null}
          onSelect={(id) => setSelPath(id ? pathOf(doc, id) : null)}
          onChange={change}
          onUndo={ub.undo}
          onRedo={ub.redo}
          asCode={asCode}
          collapsed={collapsed}
          onToggleCollapse={(key, open) => {
            const next = new Set(collapsed);
            const isOpen = !next.has(key);
            if ((open ?? !isOpen) === true) next.delete(key);
            else next.add(key);
            setCollapsed(next);
          }}
          editRequest={editRequest}
          onEditRequestDone={() => setPendingEdit(null)}
        />
      </div>
    );

  return (
    <div className="bc-m-screen">
      <AppBar
        title={name}
        subtitle={dirty ? mt('blocks.unsaved') : stats ? mt('blocks.stats', stats) : langForPath(path)?.label}
        onBack={() => navigate(`/p/${encodeURIComponent(pid)}/blocks`)}
        actions={
          <>
            <IconButton icon={Undo2} label={mt('blocks.undo')} onClick={ub.undo} disabled={!doc} className="bc-m-touch" tooltip={false} />
            <IconButton icon={Redo2} label={mt('blocks.redo')} onClick={ub.redo} disabled={!doc} className="bc-m-touch" tooltip={false} />
          </>
        }
      />
      <div className="bc-m-scroll" data-m-scroll>{body}</div>
      {doc && selected && (
        <div className="bc-m-ub-actions" role="toolbar" aria-label={mt('blocks.actions')} data-testid="m-ub-actions">
          <IconButton icon={Pencil} label={mt('blocks.edit')} className="bc-m-touch" tooltip={false} onClick={() => {
            const first = selected.parts[0];
            if (selPath && typeof first === 'string') setPendingEdit({ path: selPath, start: first.length, end: first.length, after: -1 });
          }} />
          <IconButton icon={ArrowUp} label={mt('blocks.moveUp')} className="bc-m-touch" tooltip={false} onClick={() => act((d, id) => shiftBlock(d, id, -1))} />
          <IconButton icon={ArrowDown} label={mt('blocks.moveDown')} className="bc-m-touch" tooltip={false} onClick={() => act((d, id) => shiftBlock(d, id, 1))} />
          <IconButton icon={IndentIncrease} label={mt('blocks.indent')} className="bc-m-touch" tooltip={false} onClick={() => act((d, id) => indentBlock(d, id))} />
          <IconButton icon={IndentDecrease} label={mt('blocks.outdent')} className="bc-m-touch" tooltip={false} onClick={() => act((d, id) => outdentBlock(d, id))} />
          <IconButton icon={Copy} label={mt('blocks.duplicate')} className="bc-m-touch" tooltip={false} onClick={() => act((d, id) => duplicateBlock(d, id))} />
          <IconButton icon={Trash2} label={mt('blocks.delete')} className="bc-m-touch" tooltip={false} onClick={() => act((d, id) => removeBlock(d, id).doc)} data-testid="m-ub-delete" />
        </div>
      )}
      <div className="bc-m-actions">
        <Button icon={Plus} onClick={() => setPalette(true)} disabled={!doc} data-testid="m-ub-add">{mt('blocks.add')}</Button>
        <Button icon={asCode ? BlocksIcon : Code2} variant={asCode ? 'primary' : 'secondary'} onClick={() => setAsCode(!asCode)} disabled={!doc} aria-pressed={asCode}>
          {asCode ? mt('blocks.asBlocks') : mt('blocks.asCode')}
        </Button>
        <Button icon={Save} variant={dirty ? 'primary' : 'ghost'} onClick={() => void save()} disabled={!doc} data-testid="m-ub-save">
          {dirty ? mt('blocks.save') : mt('blocks.saved')}
        </Button>
      </div>
      <MSheet open={palette && !!doc} onClose={() => setPalette(false)} title={mt('blocks.palette')} data-testid="m-ub-palette">
        <p className="bc-m-hint">{mt('blocks.paletteHint')}</p>
        {doc && (
          <div className="bc-m-ub-palette">
            <Palette
              lang={doc.lang}
              indentUnit={doc.indentUnit}
              onInsert={(s) => {
                const { text, start, end } = expandSnippet(s, doc.indentUnit);
                insertText(text, s.kind, { start, end });
              }}
              onInsertCode={(code) => insertText(code, 'custom')}
            />
          </div>
        )}
      </MSheet>
    </div>
  );
}

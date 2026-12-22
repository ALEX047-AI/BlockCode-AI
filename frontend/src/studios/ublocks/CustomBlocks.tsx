/**
 * Свои блоки в студии: создание из выделенного кода, раздел палитры, экспорт и импорт пакета.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Trash2, Upload } from 'lucide-react';
import { Button, Dialog, IconButton, Input, TextArea } from '../../ds';
import { fillTemplate, makePack, parsePack, placeholders, suggestTemplate, type CustomBlockDef } from '../../ub/custom';
import { useCustomBlocks } from '../../ub/customStore';
import { DND_SNIPPET } from '../../ub/editor/BlockEditor';

function newDefId(): string {
  return `cb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Окно «Сделать блоком»: имя и шаблон с местами подстановки `{{имя}}`. */
export function MakeBlockDialog({ code, lang, onClose }: { code: string | null; lang: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const mark = i18n.language?.startsWith('en') ? '{{name}}' : '{{имя}}';
  const add = useCustomBlocks((s) => s.add);
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');
  useEffect(() => {
    if (code !== null) {
      setName('');
      setTemplate(suggestTemplate(code, lang));
    }
  }, [code, lang]);
  const names = placeholders(template);
  const ok = name.trim() && template.trim();
  const save = () => {
    if (!ok) return;
    add({ id: newDefId(), name: name.trim(), lang, template });
    onClose();
  };
  return (
    <Dialog
      open={code !== null}
      onClose={onClose}
      title={t('bcUb:custom.makeTitle')}
      description={t('bcUb:custom.makeDesc', { mark })}
      width={560}
      footer={
        <>
          <Button onClick={onClose}>{t('bcUb:custom.cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={!ok} data-testid="ub-custom-save">
            {t('bcUb:custom.save')}
          </Button>
        </>
      }
    >
      <Input sans label={t('bcUb:custom.name')} value={name} onChange={(e) => setName(e.target.value)} data-testid="ub-custom-name" autoFocus />
      <TextArea
        label={t('bcUb:custom.template')}
        hint={names.length ? t('bcUb:custom.fields', { list: names.join(', ') }) : t('bcUb:custom.noFields', { mark })}
        rows={Math.min(12, Math.max(3, template.split('\n').length + 1))}
        className="ubs-mono"
        value={template}
        onChange={(e) => setTemplate(e.target.value)}
        data-testid="ub-custom-template"
      />
    </Dialog>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Раздел палитры «Свои блоки» для языка файла. */
export function CustomPalette({ lang, needle, onInsert }: { lang: string; needle: string; onInsert: (code: string) => void }) {
  const { t } = useTranslation();
  const { defs, remove, importDefs } = useCustomBlocks();
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const mine = useMemo(
    () => defs.filter((d) => d.lang === lang && (!needle || d.name.toLowerCase().includes(needle) || d.template.toLowerCase().includes(needle))),
    [defs, lang, needle],
  );
  // Вставка: места подстановки заполняются своими именами — блок сразу узнаётся и показывает поля.
  const codeOf = (d: CustomBlockDef) => fillTemplate(d.template, Object.fromEntries(placeholders(d.template).map((n) => [n, n])));

  return (
    <section className="ubs-custom" aria-label={t('bcUb:custom.title')}>
      <div className="ubs-custom-head">
        <span className="ubs-custom-title">{t('bcUb:custom.title')}</span>
        <IconButton
          icon={Download}
          size="sm"
          label={t('bcUb:custom.export')}
          disabled={!defs.length}
          onClick={() => download('blocks.bcblocks.json', JSON.stringify(makePack(t('bcUb:custom.title'), defs), null, 2))}
        />
        <IconButton icon={Upload} size="sm" label={t('bcUb:custom.import')} onClick={() => file.current?.click()} />
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="ub-custom-import"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const n = importDefs(parsePack(await f.text()).blocks);
              setNote(t('bcUb:custom.imported', { count: n }));
            } catch {
              setNote(t('bcUb:custom.importFailed'));
            }
          }}
        />
      </div>
      {note && <div className="ubs-pal-none" role="status">{note}</div>}
      {mine.length === 0 ? (
        <div className="ubs-pal-none">{t('bcUb:custom.empty')}</div>
      ) : (
        mine.map((d) => (
          <div key={d.id} className="ubs-custom-row" role="listitem">
            <button
              type="button"
              className="ubs-pal-item ub-k-custom"
              draggable
              title={t('bcUb:palette.hint')}
              data-testid={`ub-custom-${d.name}`}
              onDragStart={(e) => {
                e.dataTransfer.setData(DND_SNIPPET, codeOf(d));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => onInsert(codeOf(d))}
            >
              <span className="ubs-pal-label">{d.name}</span>
              <code className="ubs-pal-code">{d.template.split('\n')[0]}</code>
            </button>
            <IconButton icon={Trash2} size="sm" label={t('bcUb:custom.remove')} onClick={() => remove(d.id)} />
          </div>
        ))
      )}
    </section>
  );
}

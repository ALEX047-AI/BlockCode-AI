/** Диалоги Hub: создание, переименование, дублирование, удаление (с вводом id), проблемы импорта. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, FolderPlus, Pencil, Trash2 } from 'lucide-react';
import { Banner, Button, Dialog, Input, Select, TextArea } from '../../ds';
import { useCreateProject, useDeleteProject, useDuplicateProject, usePatchProject, useTemplates } from '../../api/hooks';
import type { Project, ProjectSummary } from '../../api/types';
import { toast } from '../../state/notifications';
import { errorText } from './actions';
import { templateText } from './format';

/* ---------------------------------------------------------------- создание */

export interface CreateProjectDialogProps {
  open: boolean;
  onClose: () => void;
  initialTemplate?: string | null;
  onCreated: (p: Project) => void;
}

export function CreateProjectDialog({ open, onClose, initialTemplate, onCreated }: CreateProjectDialogProps) {
  const { t } = useTranslation();
  const templates = useTemplates();
  const create = useCreateProject();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState<string>(initialTemplate ?? 'empty_python');
  const [touched, setTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const reset = create.reset;

  useEffect(() => {
    if (!open) return;
    setTemplate(initialTemplate ?? 'empty_python');
    const tpl = templates.data?.find((x) => x.id === initialTemplate);
    setName(tpl && tpl.id !== 'empty_python' ? templateText(tpl, t).name : '');
    setDescription('');
    setTouched(false);
    reset();
    // templates.data — только для имени по умолчанию при открытии
  }, [open, initialTemplate, reset]);

  const nameError = touched && !name.trim() ? t('hub.create.nameRequired') : undefined;
  const selected = templates.data?.find((x) => x.id === template);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!name.trim()) {
      nameRef.current?.focus();
      return;
    }
    try {
      const p = await create.mutateAsync({ name: name.trim(), template_id: template, description: description.trim() || undefined });
      toast.ok(t('hub.create.done', { name: p.name }), { message: p.id });
      onCreated(p);
    } catch {
      /* ошибка показана в диалоге */
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('hub.create.title')}
      width={520}
      dismissible={!create.isPending}
      initialFocus={nameRef}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={FolderPlus} loading={create.isPending} onClick={() => void submit()} data-testid="create-submit">
            {t('hub.create.submit')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="bc-hub-form">
        <Input ref={nameRef} sans label={t('hub.create.name')} value={name} onChange={(e) => setName(e.target.value)} error={nameError} maxLength={120} data-testid="create-name" />
        <Select
          label={t('hub.create.template')}
          value={template}
          searchable
          options={(templates.data ?? []).map((x) => ({ value: x.id, label: templateText(x, t).name, hint: t('hub.templates.files', { count: x.files }) }))}
          onChange={setTemplate}
          hint={selected ? templateText(selected, t).description : undefined}
          error={templates.error ? t('hub.templates.failed') : undefined}
        />
        <TextArea label={t('hub.create.description')} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
        {create.error && <Banner kind="err" title={t('hub.create.failed')}>{errorText(create.error)}</Banner>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/* ------------------------------------------------------------ переименование */

export function RenameProjectDialog({ project, onClose }: { project: ProjectSummary | null; onClose: () => void }) {
  const { t } = useTranslation();
  const patch = usePatchProject();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const reset = patch.reset;
  useEffect(() => {
    if (!project) return;
    setName(project.name);
    setDescription(project.description);
    reset();
  }, [project, reset]);
  if (!project) return null;
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) return;
    try {
      await patch.mutateAsync({ pid: project.id, input: { name: name.trim(), description, base_revision: project.revision } });
      toast.ok(t('hub.rename.done'));
      onClose();
    } catch {
      /* ошибка в диалоге */
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('hub.rename.title')}
      initialFocus={ref}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" icon={Pencil} loading={patch.isPending} disabledReason={name.trim() ? undefined : t('hub.create.nameRequired')} onClick={() => void submit()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="bc-hub-form">
        <Input ref={ref} sans label={t('hub.create.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        <TextArea label={t('hub.create.description')} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
        <p className="bc-faint" style={{ margin: 0 }}>{t('hub.rename.idKept', { id: project.id })}</p>
        {patch.error && (
          <Banner kind="err" title={t('hub.rename.failed')}>
            {errorText(patch.error)}
          </Banner>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/* -------------------------------------------------------------- дублирование */

export function DuplicateProjectDialog({ project, onClose, onDone }: { project: ProjectSummary | null; onClose: () => void; onDone: (p: Project) => void }) {
  const { t } = useTranslation();
  const dup = useDuplicateProject();
  const [name, setName] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const reset = dup.reset;
  useEffect(() => {
    if (!project) return;
    setName(t('hub.duplicate.defaultName', { name: project.name }));
    reset();
  }, [project, reset, t]);
  if (!project) return null;
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) return;
    try {
      const p = await dup.mutateAsync({ pid: project.id, name: name.trim() });
      toast.ok(t('hub.duplicate.done', { name: p.name }), { message: p.id });
      onDone(p);
    } catch {
      /* ошибка в диалоге */
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('hub.duplicate.title')}
      initialFocus={ref}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" icon={Copy} loading={dup.isPending} onClick={() => void submit()}>
            {t('hub.actions.duplicate')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="bc-hub-form">
        <Input ref={ref} sans label={t('hub.create.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        {dup.error && <Banner kind="err" title={t('hub.duplicate.failed')}>{errorText(dup.error)}</Banner>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ удаление */

export function DeleteProjectDialog({ project, onClose, onDeleted }: { project: ProjectSummary | null; onClose: () => void; onDeleted: (pid: string) => void }) {
  const { t } = useTranslation();
  const del = useDeleteProject();
  const [confirm, setConfirm] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const reset = del.reset;
  useEffect(() => {
    setConfirm('');
    reset();
  }, [project, reset]);
  if (!project) return null;
  const matches = confirm === project.id;
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!matches) return;
    try {
      await del.mutateAsync({ pid: project.id, confirm });
      toast.ok(t('hub.delete.done', { name: project.name }));
      onDeleted(project.id);
    } catch {
      /* ошибка в диалоге */
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('hub.delete.title', { name: project.name })}
      description={t('hub.delete.desc')}
      initialFocus={ref}
      dismissible={!del.isPending}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={del.isPending}>{t('common.cancel')}</Button>
          <Button
            variant="danger"
            icon={Trash2}
            loading={del.isPending}
            disabledReason={matches ? undefined : t('hub.delete.typeId')}
            onClick={() => void submit()}
            data-testid="delete-submit"
          >
            {t('hub.delete.submit')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="bc-hub-form">
        <Input
          ref={ref}
          label={t('hub.delete.confirmLabel', { id: project.id })}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={project.id}
          data-testid="delete-confirm"
        />
        {del.error && <Banner kind="err" title={t('hub.delete.failed')}>{errorText(del.error)}</Banner>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/* ----------------------------------------------------------- проблемы импорта */

export function ImportProblemsDialog({ state, onClose, onRetry }: { state: { file: string; message: string; problems: string[] } | null; onClose: () => void; onRetry: () => void }) {
  const { t } = useTranslation();
  if (!state) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('hub.import.failedTitle', { file: state.file })}
      description={state.message}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
          <Button variant="primary" onClick={onRetry}>{t('hub.import.chooseOther')}</Button>
        </>
      }
    >
      {state.problems.length > 0 ? (
        <>
          <div className="bc-label">{t('hub.import.problems', { count: state.problems.length })}</div>
          <ul className="bc-hub-problems" data-testid="import-problems">
            {state.problems.map((p, i) => (
              <li key={i} className="bc-mono">{p}</li>
            ))}
          </ul>
        </>
      ) : null}
    </Dialog>
  );
}

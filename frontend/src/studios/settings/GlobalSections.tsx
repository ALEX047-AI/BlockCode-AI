/**
 * Глобальные настройки (Set-Global, Set-Sections): внешний вид, язык, редактор, горячие клавиши,
 * компоновка, AI-подключения (только сводка + кнопка AICM), приватность, диагностика.
 * Изменения применяются сразу; UI-стор синхронизируется с /api/v2/settings.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, RefreshCw, Sparkles } from 'lucide-react';
import { Banner, Button, Input, Kbd, NumberInput, OptionCardGroup, SegmentedControl, Select, SkeletonRows, StatusDot, Switch } from '../../ds';
import { useAiProfiles, useAiStatus } from '../../api/hooks';
import { useBackendStore, useRetryHealth } from '../../api/health';
import type { Density, ThemeSetting, UiLanguage } from '../../api/types';
import { useUiStore } from '../../state/ui';
import { toast } from '../../state/notifications';
import { useCommandsStore } from '../../shell/commands';
import { formatCombo } from '../../shell/hotkeys';
import { openAiConnectionManager } from '../../shell/events';
import { statusTone } from '../../shell/AiChip';
import { ThemePreview } from '../onboarding/ThemePreview';
import { errorText } from '../hub/actions';
import { SettingRow, SettingSection } from './SettingRow';
// Только поле version: импорт всего package.json включал бы список зависимостей в production-сборку.
import { version as frontendVersion } from '../../../package.json';

export function AppearanceSection() {
  const { t } = useTranslation();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const density = useUiStore((s) => s.density);
  const setDensity = useUiStore((s) => s.setDensity);
  const uiFontSize = useUiStore((s) => s.uiFontSize);
  const setUiFontSize = useUiStore((s) => s.setUiFontSize);
  const markAi = useUiStore((s) => s.markAi);
  const setMarkAi = useUiStore((s) => s.setMarkAi);
  return (
    <SettingSection id="appearance" title={t('settings.sections.appearance')}>
      <SettingRow label={t('settings.appearance.theme')} description={t('settings.appearance.themeDesc')} wide>
        <OptionCardGroup<ThemeSetting>
          label={t('settings.appearance.theme')}
          value={theme}
          onChange={setTheme}
          columns={3}
          options={(['dark', 'light', 'system'] as const).map((v) => ({ value: v, title: t(`settings.theme.${v}`), children: <ThemePreview theme={v} /> }))}
        />
      </SettingRow>
      <SettingRow label={t('settings.appearance.density')} description={t('settings.appearance.densityDesc')}>
        <SegmentedControl<Density>
          label={t('settings.appearance.density')}
          value={density}
          onChange={setDensity}
          options={[
            { value: 'compact', label: t('settings.density.compact') },
            { value: 'standard', label: t('settings.density.standard') },
            { value: 'comfortable', label: t('settings.density.comfortable') },
          ]}
        />
      </SettingRow>
      <SettingRow label={t('settings.appearance.fontSize')} description={t('settings.appearance.fontSizeDesc')}>
        <SegmentedControl<string>
          label={t('settings.appearance.fontSize')}
          value={String(uiFontSize)}
          onChange={(v) => setUiFontSize(Number(v))}
          options={['12', '13', '14', '15'].map((v) => ({ value: v, label: v }))}
        />
      </SettingRow>
      <SettingRow label={t('settings.appearance.markAi')} description={t('settings.appearance.markAiDesc')}>
        <Switch checked={markAi} onChange={setMarkAi} aria-label={t('settings.appearance.markAi')} />
      </SettingRow>
      <SettingRow label={t('settings.appearance.motion')} description={t('settings.appearance.motionDesc')}>
        <span className="bc-muted">{t('settings.appearance.motionSystem')}</span>
      </SettingRow>
    </SettingSection>
  );
}

export function LayoutSection() {
  const { t } = useTranslation();
  const layouts = useUiStore((s) => s.layouts);
  const reset = useUiStore((s) => s.resetLayouts);
  const saved = Object.keys(layouts);
  return (
    <SettingSection id="layout" title={t('settings.sections.layout')}>
      <SettingRow
        label={t('settings.layout.title')}
        description={saved.length > 0 ? t('settings.layout.saved', { list: saved.map((s) => t(`studio.${s}`)).join(', ') }) : t('settings.layout.none')}
      >
        <Button
          icon={LayoutDashboard}
          onClick={() => {
            reset();
            toast.ok(t('settings.layout.resetDone'));
          }}
          data-testid="reset-layouts"
        >
          {t('settings.layout.reset')}
        </Button>
      </SettingRow>
    </SettingSection>
  );
}

export function LanguageSection() {
  const { t } = useTranslation();
  const language = useUiStore((s) => s.language);
  const setLanguage = useUiStore((s) => s.setLanguage);
  return (
    <SettingSection id="language" title={t('settings.sections.language')}>
      <SettingRow label={t('settings.language.ui')} description={t('settings.language.uiDesc')}>
        <div style={{ width: 200 }}>
          <Select<UiLanguage>
            aria-label={t('settings.language.ui')}
            value={language}
            onChange={setLanguage}
            options={[
              { value: 'ru', label: 'Русский' },
              { value: 'en', label: 'English' },
            ]}
          />
        </div>
      </SettingRow>
      <SettingRow label={t('settings.language.ai')} description={t('settings.language.aiDesc')}>
        <span className="bc-muted">{t('settings.language.aiValue')}</span>
      </SettingRow>
    </SettingSection>
  );
}

export function EditorSection() {
  const { t } = useTranslation();
  const editor = useUiStore((s) => s.editor);
  const setEditor = useUiStore((s) => s.setEditor);
  return (
    <SettingSection id="editor" title={t('settings.sections.editor')}>
      <SettingRow label={t('settings.editor.fontSize')} description={t('settings.editor.fontSizeDesc')}>
        <div style={{ width: 96 }}>
          <NumberInput aria-label={t('settings.editor.fontSize')} value={editor.font_size} min={10} max={24} onChange={(v) => v !== null && setEditor({ font_size: v })} />
        </div>
      </SettingRow>
      <SettingRow label={t('settings.editor.tabSize')}>
        <SegmentedControl<string>
          label={t('settings.editor.tabSize')}
          value={String(editor.tab_size)}
          onChange={(v) => setEditor({ tab_size: Number(v) })}
          options={['2', '4', '8'].map((v) => ({ value: v, label: t('settings.editor.spaces', { n: v }) }))}
        />
      </SettingRow>
      <SettingRow label={t('settings.editor.wordWrap')}>
        <Switch checked={editor.word_wrap} onChange={(v) => setEditor({ word_wrap: v })} aria-label={t('settings.editor.wordWrap')} />
      </SettingRow>
      <SettingRow label={t('settings.editor.minimap')}>
        <Switch checked={editor.minimap} onChange={(v) => setEditor({ minimap: v })} aria-label={t('settings.editor.minimap')} />
      </SettingRow>
    </SettingSection>
  );
}

export function KeysSection() {
  const { t } = useTranslation();
  const commands = useCommandsStore((s) => s.commands);
  const [filter, setFilter] = useState('');
  const list = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return Object.values(commands)
      .filter((c) => !!c.keybinding)
      .map((c) => ({ id: c.id, title: c.titleKey ? t(c.title) : c.title, kbd: formatCombo(c.keybinding as string) }))
      .filter((c) => !q || c.title.toLowerCase().includes(q) || c.kbd.toLowerCase().includes(q))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [commands, filter, t]);
  return (
    <SettingSection id="keys" title={t('settings.sections.keys')} description={t('settings.keys.desc')}>
      <Input search sans size="sm" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('settings.keys.filter')} aria-label={t('settings.keys.filter')} />
      <table className="bc-set-keys" aria-label={t('settings.sections.keys')}>
        <tbody>
          {list.map((c) => (
            <tr key={c.id}>
              <td>{c.title}</td>
              <td>
                <Kbd>{c.kbd}</Kbd>
              </td>
            </tr>
          ))}
          {list.length === 0 && (
            <tr>
              <td className="bc-faint" colSpan={2}>
                {t('settings.keys.none')}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </SettingSection>
  );
}

export function AiSummarySection() {
  const { t } = useTranslation();
  const status = useAiStatus();
  const profiles = useAiProfiles();
  const st = status.data;
  const active = st?.profile ?? null;
  return (
    <SettingSection id="ai" title={t('settings.sections.ai')} description={t('settings.ai.desc')}>
      {(status.isLoading || profiles.isLoading) && <SkeletonRows rows={3} />}
      {(status.error || profiles.error) && (
        <Banner kind="warn" title={t('settings.ai.unavailable')}>
          {errorText(status.error ?? profiles.error)}
        </Banner>
      )}
      {st && (
        <>
          <SettingRow label={t('settings.ai.state')}>
            <StatusDot status={st.enabled ? statusTone(st.status) : 'fg3'}>
              {st.enabled ? t(`ai.status.${st.status}`) : t('settings.ai.disabled')}
            </StatusDot>
          </SettingRow>
          <SettingRow label={t('settings.ai.active')}>
            {active ? (
              <span>
                {active.name} · <span className="bc-mono">{active.provider}</span> · <span className="bc-mono">{active.default_model || '—'}</span>
              </span>
            ) : (
              <span className="bc-muted">{t('settings.ai.noActive')}</span>
            )}
          </SettingRow>
        </>
      )}
      {profiles.data && (
        <SettingRow label={t('settings.ai.profiles')}>
          <span className="bc-mono">{profiles.data.length}</span>
        </SettingRow>
      )}
      <div>
        <Button variant="ai" icon={Sparkles} onClick={() => openAiConnectionManager()} data-testid="open-aicm">
          {t('settings.ai.openManager')}
        </Button>
      </div>
    </SettingSection>
  );
}

export function PrivacySection() {
  const { t } = useTranslation();
  return (
    <SettingSection id="privacy" title={t('settings.sections.privacy')}>
      <SettingRow label={t('settings.privacy.telemetry')} description={t('settings.privacy.telemetryDesc')}>
        <Switch checked={false} onChange={() => undefined} disabled aria-label={t('settings.privacy.telemetry')} />
      </SettingRow>
      <SettingRow label={t('settings.privacy.keys')} description={t('settings.privacy.keysDesc')}>
        <span className="bc-muted">{t('settings.privacy.keysValue')}</span>
      </SettingRow>
    </SettingSection>
  );
}

export function DiagnosticsSection() {
  const { t } = useTranslation();
  const backend = useBackendStore();
  const retry = useRetryHealth();
  const p = backend.payload;
  const rows: [string, string][] = [
    [t('settings.diag.frontend'), frontendVersion],
    [t('settings.diag.backend'), p ? `${p.service} ${p.version}` : '—'],
    [t('settings.diag.api'), p?.api_version ?? '—'],
    [t('settings.diag.python'), p?.python ?? '—'],
    [t('settings.diag.dataDir'), p ? (p.data_dir_writable ? t('settings.diag.writable') : t('settings.diag.readonly')) : '—'],
    [t('settings.diag.checked'), backend.checkedAt ? new Date(backend.checkedAt).toLocaleTimeString() : '—'],
  ];
  return (
    <SettingSection id="diagnostics" title={t('settings.sections.diagnostics')}>
      <SettingRow label={t('settings.diag.health')}>
        <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
          {backend.state === 'online' ? (
            <StatusDot status="ok">{t('status.backendOnline')}</StatusDot>
          ) : backend.state === 'offline' ? (
            <StatusDot status="err">{t('status.backendOffline')}</StatusDot>
          ) : (
            <StatusDot status="fg3">{t('status.backendChecking')}</StatusDot>
          )}
          <Button size="sm" icon={RefreshCw} onClick={retry}>
            {t('settings.diag.recheck')}
          </Button>
        </span>
      </SettingRow>
      {backend.state === 'offline' && backend.lastError && <Banner kind="err">{backend.lastError}</Banner>}
      <dl className="bc-set-dl" data-testid="diagnostics">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="bc-mono">{v}</dd>
          </div>
        ))}
      </dl>
    </SettingSection>
  );
}

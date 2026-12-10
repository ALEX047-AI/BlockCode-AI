/** Вкладка «Подключение»: тип подключения и честное место назначения данных, ключ, хранилище, адрес, модель. */
import { useEffect, useState } from 'react';
import { KeyRound, LockOpen, Trash2 } from 'lucide-react';
import { Banner, Button, ConnKindBadge, Field, Input, Note, OptionCardGroup, SecretInput, Select, Spinner } from '../../ds';
import { useAiT } from '../i18n';
import type { AiProfileX, ProviderInfoX } from '../aiApi';
import {
  computeKind,
  destinationOf,
  headersToText,
  insecureHttp,
  keyHidden,
  keyRequired,
  parseHeaders,
  providerTitle,
  PROVIDER_ORDER,
  type FormErrors,
  type ProfileForm,
} from './model';
import { keyVault, MIN_PASSWORD_LENGTH, webCryptoAvailable } from './keyVault';
import type { AiProviderX, KeyStorageX } from '../aiApi';

export interface ConnectionTabProps {
  form: ProfileForm;
  onChange: (f: ProfileForm) => void;
  onProvider: (p: AiProviderX) => void;
  providers: ProviderInfoX[];
  saved: AiProfileX | null;
  apiKey: string;
  onApiKey: (v: string) => void;
  keyPassword: string;
  onKeyPassword: (v: string) => void;
  errors: FormErrors;
  /** Ключ отклонён проверкой (401) — подсветить поле. */
  keyRejected: boolean;
  onDeleteKey: () => void;
  onUnlock: (password: string) => Promise<void>;
  busy: boolean;
}

export function ConnectionTab(props: ConnectionTabProps) {
  const { form, onChange, providers, saved, errors } = props;
  const tr = useAiT();
  const kind = computeKind(form.provider, form.base_url);
  const needKey = keyRequired(form.provider, providers);
  const hidden = keyHidden(form.provider);
  const info = providers.find((p) => p.provider === form.provider);
  const [headersText, setHeadersText] = useState(headersToText(form.custom?.headers));
  const [headersError, setHeadersError] = useState<string | null>(null);
  const [hasVault, setHasVault] = useState(false);
  const [unlockPw, setUnlockPw] = useState('');
  const [unlockErr, setUnlockErr] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const cryptoOk = webCryptoAvailable();

  useEffect(() => setHeadersText(headersToText(form.custom?.headers)), [saved?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true;
    if (saved?.key_storage === 'browser_encrypted') void keyVault.has(saved.id).then((h) => alive && setHasVault(h));
    else setHasVault(false);
    return () => {
      alive = false;
    };
  }, [saved?.id, saved?.key_storage, saved?.has_key]);

  const set = <K extends keyof ProfileForm>(k: K, v: ProfileForm[K]) => onChange({ ...form, [k]: v });

  const keyStorageOptions: { value: KeyStorageX | 'os_keychain'; title: string; description: string; disabled?: boolean }[] = [
    { value: 'session', title: tr('conn.storage.session'), description: tr('conn.storage.sessionDesc') },
    {
      value: 'browser_encrypted',
      title: tr('conn.storage.browser'),
      description: cryptoOk ? tr('conn.storage.browserDesc') : tr('conn.storage.browserUnavailable'),
      disabled: !cryptoOk,
    },
    { value: 'server_secret', title: tr('conn.storage.server'), description: tr('conn.storage.serverDesc') },
    { value: 'os_keychain', title: tr('conn.storage.os'), description: tr('conn.storage.osDesc'), disabled: true },
  ];

  const unlock = async () => {
    setUnlocking(true);
    setUnlockErr(null);
    try {
      await props.onUnlock(unlockPw);
      setUnlockPw('');
    } catch (e) {
      setUnlockErr(e instanceof Error && e.message === 'wrong_password' ? tr('conn.unlock.wrong') : tr('conn.unlock.failed'));
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="ai-form" data-testid="aicm-tab-connection">
      <section className={`ai-kind ai-kind--${kind}`} aria-label={tr('conn.kindTitle')} data-testid="aicm-kind">
        <div className="ai-row ai-row--between">
          <ConnKindBadge kind={kind} />
          <span className="ai-mono ai-muted">{destinationOf(kind, form.base_url)}</span>
        </div>
        <p className="ai-kind__route">
          <span>{tr('conn.route.browser')}</span>
          <span aria-hidden="true">→</span>
          <span>{tr('conn.route.backend')}</span>
          <span aria-hidden="true">→</span>
          <span>{tr(`conn.route.${kind}`)}</span>
        </p>
        <p className="ai-small">{tr(`conn.kindDesc.${kind}`)}</p>
        {kind === 'local' && <p className="ai-small" data-testid="aicm-local-note">{tr('conn.localBackendNote')}</p>}
        {saved?.is_test && <Note tone="warn">{tr('conn.testProvider')}</Note>}
      </section>

      {insecureHttp(kind, form.base_url) && (
        <Banner kind="warn" title={tr('conn.httpWarnTitle')}>
          {tr('conn.httpWarn')}
        </Banner>
      )}
      {(saved?.warnings ?? []).filter((w) => !/http/i.test(w) || !insecureHttp(kind, form.base_url)).map((w) => (
        <Banner key={w} kind="warn">
          {w}
        </Banner>
      ))}

      <div className="ai-grid2">
        <Input id="aicm-field-name" label={tr('conn.name')} value={form.name} sans onChange={(e) => set('name', e.target.value)} error={errors.name ? tr('err.required') : undefined} maxLength={80} />
        <Select<AiProviderX>
          id="aicm-field-provider"
          label={tr('conn.provider')}
          value={form.provider}
          options={PROVIDER_ORDER.filter((p) => p !== 'test' || providers.some((x) => x.provider === 'test')).map((p) => ({
            value: p,
            label: providerTitle(p, providers) + (p === 'test' ? ` · ${tr('conn.testTag')}` : ''),
          }))}
          onChange={props.onProvider}
        />
      </div>

      {hidden ? (
        <Note>{form.provider === 'ollama' ? tr('conn.noKeyOllama') : tr('conn.noKeyTest')}</Note>
      ) : (
        <>
          <div className="ai-key">
            <SecretInput
              id="aicm-field-api_key"
              label={needKey ? tr('conn.apiKey') : tr('conn.apiKeyOptional')}
              value={props.apiKey}
              onChange={props.onApiKey}
              placeholder={saved?.has_key ? tr('conn.keyStored') : needKey ? 'sk-…' : tr('conn.keyOptionalPh')}
              error={props.keyRejected ? tr('conn.keyRejected') : errors.api_key ? tr('conn.keyRequired') : undefined}
              hint={tr('conn.keyHint')}
              data-testid="aicm-api-key"
            />
            <div className="ai-row">
              {saved?.has_key && (
                <span className="ai-small" data-testid="aicm-key-stored">
                  <KeyRound size={12} aria-hidden="true" /> {tr('conn.keyStoredOn', { where: tr(`conn.storage.short.${saved.key_storage}`) })}
                </span>
              )}
              {saved?.has_key && (
                <Button size="sm" variant="ghost" icon={Trash2} onClick={props.onDeleteKey} disabled={props.busy}>
                  {tr('conn.deleteKey')}
                </Button>
              )}
              {info?.docs_url && needKey && (
                <a className="ai-link ai-small" href={info.docs_url} target="_blank" rel="noreferrer noopener">
                  {tr('conn.whereKey')} ↗
                </a>
              )}
              {!needKey && <span className="ai-small ai-muted">{tr('conn.keyOptionalNote')}</span>}
            </div>
          </div>

          <OptionCardGroup<KeyStorageX | 'os_keychain'>
            label={tr('conn.storage.title')}
            value={form.key_storage}
            onChange={(v) => v !== 'os_keychain' && set('key_storage', v)}
            columns={2}
            options={keyStorageOptions.map((o) => ({ value: o.value, title: o.title, description: o.description, disabled: o.disabled }))}
          />

          {form.key_storage === 'browser_encrypted' && props.apiKey && (
            <SecretInput
              id="aicm-field-key_password"
              label={tr('conn.vaultPassword')}
              value={props.keyPassword}
              onChange={props.onKeyPassword}
              allowPaste={false}
              hint={tr('conn.vaultPasswordHint', { n: MIN_PASSWORD_LENGTH })}
              error={errors.key_password ? tr('conn.vaultPasswordRequired', { n: MIN_PASSWORD_LENGTH }) : undefined}
              data-testid="aicm-key-password"
            />
          )}
          {saved?.key_storage === 'browser_encrypted' && !saved.has_key && hasVault && !props.apiKey && (
            <div className="ai-unlock" data-testid="aicm-unlock">
              <SecretInput label={tr('conn.unlock.label')} value={unlockPw} onChange={setUnlockPw} allowPaste={false} error={unlockErr ?? undefined} />
              <Button size="sm" icon={LockOpen} onClick={() => void unlock()} disabled={unlockPw.length < MIN_PASSWORD_LENGTH} loading={unlocking}>
                {tr('conn.unlock.action')}
              </Button>
            </div>
          )}
          {form.key_storage === 'server_secret' && <Note>{tr('conn.storage.serverNote')}</Note>}
        </>
      )}

      <Input
        id="aicm-field-base_url"
        label={tr('conn.baseUrl')}
        value={form.base_url}
        onChange={(e) => onChange({ ...form, base_url: e.target.value, kind: computeKind(form.provider, e.target.value) })}
        placeholder={info?.default_base_url || 'https://llm.example.org/v1'}
        error={errors.base_url ? tr(`err.url.${errors.base_url}`) : undefined}
        hint={info?.default_base_url ? tr('conn.baseUrlDefault', { url: info.default_base_url }) : tr('conn.baseUrlCustom')}
      />

      <div className="ai-grid2">
        <Input id="aicm-field-default_model" label={tr('conn.defaultModel')} value={form.default_model} onChange={(e) => set('default_model', e.target.value)} placeholder="provider/model" hint={tr('conn.defaultModelHint')} />
        <Select<'ui' | 'ru' | 'en'>
          id="aicm-field-language"
          label={tr('conn.language')}
          value={form.language}
          onChange={(v) => set('language', v)}
          options={[
            { value: 'ui', label: tr('conn.lang.ui') },
            { value: 'ru', label: tr('conn.lang.ru') },
            { value: 'en', label: tr('conn.lang.en') },
          ]}
        />
      </div>

      {form.provider === 'custom' && (
        <fieldset className="ai-fieldset">
          <legend>{tr('conn.custom.title')}</legend>
          <div className="ai-grid2">
            <Field label={tr('conn.custom.format')}>
              <span className="bc-input ai-static">OpenAI Chat Completions</span>
            </Field>
            <Input
              id="aicm-field-auth_header"
              label={tr('conn.custom.authHeader')}
              value={form.custom?.auth_header ?? ''}
              onChange={(e) => onChange({ ...form, custom: { request_format: 'openai_chat', headers: form.custom?.headers ?? {}, auth_header: e.target.value } })}
              placeholder="Authorization"
              hint={tr('conn.custom.authHint')}
              error={errors.auth_header ? tr('err.header') : undefined}
            />
          </div>
          <Input
            id="aicm-field-headers"
            label={tr('conn.custom.headers')}
            value={headersText}
            onChange={(e) => {
              setHeadersText(e.target.value);
              const r = parseHeaders(e.target.value);
              setHeadersError(r.error);
              if (!r.error) onChange({ ...form, custom: { request_format: 'openai_chat', auth_header: form.custom?.auth_header, headers: r.headers } });
            }}
            placeholder="X-Team: blockcode; X-Region: eu"
            error={headersError ? tr(`err.headers.${headersError}`) : undefined}
            hint={tr('conn.custom.headersHint')}
          />
        </fieldset>
      )}
      {props.busy && <Spinner size={14} label={tr('common.saving')} />}
    </div>
  );
}

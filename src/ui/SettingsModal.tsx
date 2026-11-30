import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudSun,
  Database,
  Download,
  Eye,
  EyeOff,
  Github,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../state/store';
import {
  AppSettingsSchema,
  saveSettings,
  setSecret,
  type AppSettings,
  type ProviderId,
  type SecretId,
} from '../core/storage/keystore';
import { storageEstimate } from '../core/storage/opfs';
import { MODEL_OPTIONS, PROVIDER_LABELS } from '../agent/providers';
import { WeatherImportPanel } from './WeatherImportPanel';

type Tab = 'ai' | 'github' | 'import' | 'data';

const PROVIDERS: ProviderId[] = ['openai', 'anthropic', 'google'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 }).format(value)} ${units[unit]}`;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
      {children}
    </div>
  );
}

const inputClass =
  'w-full rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[12px] text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-cyan-400/40 focus:bg-white/[0.04]';

export function SettingsModal() {
  const open = useStore((state) => state.settingsOpen);
  const openSettings = useStore((state) => state.openSettings);
  const settings = useStore((state) => state.settings);
  const setStoreSettings = useStore((state) => state.setSettings);
  const presence = useStore((state) => state.secretPresence);
  const refreshSecretPresence = useStore((state) => state.refreshSecretPresence);
  const addToast = useStore((state) => state.addToast);
  const sync = useStore((state) => state.sync);
  const runSync = useStore((state) => state.runSync);
  const dbState = useStore((state) => state.dbState);
  const demoLoading = useStore((state) => state.demoLoading);
  const loadDemoData = useStore((state) => state.loadDemoData);
  const exportLoading = useStore((state) => state.exportLoading);
  const exportData = useStore((state) => state.exportData);
  const dataBusy = useStore((state) => state.dataBusy);
  const removeDemoData = useStore((state) => state.removeDemoData);
  const deleteAllEvents = useStore((state) => state.deleteAllEvents);
  const importJsonl = useStore((state) => state.importJsonl);

  const [tab, setTab] = useState<Tab>('ai');
  const [confirmingData, setConfirmingData] = useState<'demo' | 'all' | null>(null);
  const jsonlInputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [apiKeys, setApiKeys] = useState<Record<ProviderId, string>>({
    openai: '',
    anthropic: '',
    google: '',
  });
  const [githubToken, setGithubToken] = useState('');
  const [clearKeys, setClearKeys] = useState<Record<SecretId, boolean>>({
    openai: false,
    anthropic: false,
    google: false,
    github: false,
  });
  const [showKey, setShowKey] = useState(false);
  const [showGithubToken, setShowGithubToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [storage, setStorage] = useState<{ usage: number; quota: number; persisted: boolean } | null>(
    null,
  );

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setApiKeys({ openai: '', anthropic: '', google: '' });
    setGithubToken('');
    setClearKeys({ openai: false, anthropic: false, google: false, github: false });
    setShowKey(false);
    setShowGithubToken(false);
    setStorage(null);
    setConfirmingData(null);
    void storageEstimate()
      .then(setStorage)
      .catch(() => setStorage({ usage: 0, quota: 0, persisted: false }));
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') openSettings(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, openSettings]);

  if (!open) return null;

  const provider = draft.activeProvider;
  const modelOptions = MODEL_OPTIONS[provider];
  const currentModelKnown = modelOptions.some((option) => option.id === draft.models[provider]);

  const updateDraft = (update: Partial<AppSettings>) => {
    setDraft((current) => ({ ...current, ...update }));
  };

  const updateGithub = (update: Partial<AppSettings['github']>) => {
    setDraft((current) => ({ ...current, github: { ...current.github, ...update } }));
  };

  const saveAll = async (silent = false): Promise<boolean> => {
    const parsed = AppSettingsSchema.safeParse(draft);
    if (!parsed.success) {
      addToast('error', parsed.error.issues[0]?.message ?? 'Inställningarna är ogiltiga.');
      return false;
    }
    setSaving(true);
    try {
      await saveSettings(parsed.data);
      for (const id of PROVIDERS) {
        if (clearKeys[id]) {
          await setSecret(id, null);
        } else if (apiKeys[id].trim() !== '') {
          await setSecret(id, apiKeys[id]);
        }
      }
      if (clearKeys.github) {
        await setSecret('github', null);
      } else if (githubToken.trim() !== '') {
        await setSecret('github', githubToken);
      }
      setStoreSettings(parsed.data);
      setDraft(parsed.data);
      setApiKeys({ openai: '', anthropic: '', google: '' });
      setGithubToken('');
      setClearKeys({ openai: false, anthropic: false, google: false, github: false });
      await refreshSecretPresence();
      if (!silent) addToast('success', 'Inställningarna sparades lokalt.');
      return true;
    } catch (error) {
      addToast(
        'error',
        `Kunde inte spara: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveAndSync = async () => {
    const ok = await saveAll(true);
    if (!ok) return;
    addToast('info', 'Inställningar sparade. Startar synk…');
    await runSync();
  };

  const hasGithubToken =
    (!clearKeys.github && presence.github) || githubToken.trim() !== '';
  const githubReady = Boolean(
    hasGithubToken && draft.github.owner.trim() && draft.github.repo.trim(),
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) openSettings(false);
      }}
    >
      <div
        className="flex max-h-[min(90dvh,46rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0a1120] shadow-2xl shadow-black/60 animate-fade-up"
        role="dialog"
        aria-modal="true"
        aria-label="Inställningar"
      >
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-xl bg-white/[0.04] text-slate-300 ring-1 ring-white/[0.06]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Inställningar</h2>
              <p className="text-[10px] text-slate-500">
                Lokal-först · nycklar lämnar aldrig webbläsaren utom till vald tjänst
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openSettings(false)}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
            aria-label="Stäng inställningar"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/[0.06] px-4 pt-2">
          {[
            { id: 'ai' as const, label: 'AI & nycklar', icon: KeyRound },
            { id: 'github' as const, label: 'GitHub-synk', icon: Github },
            { id: 'import' as const, label: 'API-data', icon: CloudSun },
            { id: 'data' as const, label: 'Data', icon: Database },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2 text-[11px] font-medium transition ${
                tab === id
                  ? 'border-cyan-400 text-cyan-200'
                  : 'border-transparent text-slate-500 hover:text-slate-300'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {tab === 'ai' && (
            <div className="space-y-5">
              <section>
                <FieldLabel>Leverantör</FieldLabel>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {PROVIDERS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateDraft({ activeProvider: id })}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${
                        provider === id
                          ? 'border-cyan-400/35 bg-cyan-400/[0.08] text-slate-100'
                          : 'border-white/[0.07] bg-white/[0.02] text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                      }`}
                    >
                      <span className="text-[12px] font-medium">{PROVIDER_LABELS[id]}</span>
                      {presence[id] ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-slate-600" />
                      )}
                    </button>
                  ))}
                </div>
              </section>

              <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <FieldLabel>API-nyckel · {PROVIDER_LABELS[provider]}</FieldLabel>
                    <p className="text-[10px] text-slate-500">
                      {presence[provider]
                        ? 'En nyckel är sparad lokalt. Skriv en ny för att ersätta den.'
                        : 'Ingen nyckel sparad. BYOK – du betalar leverantören direkt.'}
                    </p>
                  </div>
                  {presence[provider] && !clearKeys[provider] && (
                    <button
                      type="button"
                      onClick={() =>
                        setClearKeys((current) => ({ ...current, [provider]: true }))
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      Ta bort
                    </button>
                  )}
                  {clearKeys[provider] && (
                    <button
                      type="button"
                      onClick={() =>
                        setClearKeys((current) => ({ ...current, [provider]: false }))
                      }
                      className="shrink-0 rounded-lg px-1.5 py-1 text-[10px] text-amber-300 transition hover:bg-amber-400/10"
                    >
                      Ångra borttagning
                    </button>
                  )}
                </div>
                <div className="relative mt-2.5">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKeys[provider]}
                    onChange={(event) => {
                      const value = event.target.value;
                      setApiKeys((current) => ({ ...current, [provider]: value }));
                      if (value.trim() !== '') {
                        setClearKeys((current) => ({ ...current, [provider]: false }));
                      }
                    }}
                    placeholder={
                      presence[provider] ? '•••••••••••• (sparad)' : 'Klistra in din API-nyckel'
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className={`${inputClass} pr-10 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((value) => !value)}
                    className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-slate-500 transition hover:bg-white/[0.06] hover:text-slate-300"
                    aria-label={showKey ? 'Dölj nyckel' : 'Visa nyckel'}
                  >
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {provider === 'anthropic' && (
                  <p className="mt-1.5 text-[9px] leading-relaxed text-slate-500">
                    Anthropic-anrop skickar headern{' '}
                    <code className="rounded bg-black/30 px-1">anthropic-dangerous-direct-browser-access</code>{' '}
                    eftersom appen är helt klientbaserad.
                  </p>
                )}
              </section>

              <section>
                <FieldLabel>Modell</FieldLabel>
                <select
                  value={draft.models[provider]}
                  onChange={(event) =>
                    updateDraft({
                      models: { ...draft.models, [provider]: event.target.value },
                    })
                  }
                  className={inputClass}
                >
                  {!currentModelKnown && (
                    <option value={draft.models[provider]}>{draft.models[provider]} (anpassad)</option>
                  )}
                  {modelOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label} · {option.id}
                    </option>
                  ))}
                </select>
              </section>

              <div className="flex items-start gap-2 rounded-xl border border-cyan-400/15 bg-cyan-400/[0.04] p-3 text-[10px] leading-relaxed text-cyan-100/70">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                <p>
                  API-nycklar och GitHub-token sparas endast i IndexedDB (
                  <code className="rounded bg-black/25 px-1">datakalender-keystore</code>) och skrivs
                  aldrig till OPFS, JSONL eller GitHub.
                </p>
              </div>
            </div>
          )}

          {tab === 'github' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label>
                    <FieldLabel>Ägare</FieldLabel>
                    <input
                      value={draft.github.owner}
                      onChange={(event) => updateGithub({ owner: event.target.value })}
                      placeholder="ditt-användarnamn"
                      className={inputClass}
                      spellCheck={false}
                    />
                  </label>
                  <label>
                    <FieldLabel>Repo</FieldLabel>
                    <input
                      value={draft.github.repo}
                      onChange={(event) => updateGithub({ repo: event.target.value })}
                      placeholder="kalender-data"
                      className={inputClass}
                      spellCheck={false}
                    />
                  </label>
                  <label>
                    <FieldLabel>Branch</FieldLabel>
                    <input
                      value={draft.github.branch}
                      onChange={(event) => updateGithub({ branch: event.target.value })}
                      placeholder="main"
                      className={inputClass}
                      spellCheck={false}
                    />
                  </label>
                  <label>
                    <FieldLabel>Path-prefix</FieldLabel>
                    <input
                      value={draft.github.pathPrefix}
                      onChange={(event) => updateGithub({ pathPrefix: event.target.value })}
                      placeholder="datakalender"
                      className={inputClass}
                      spellCheck={false}
                    />
                  </label>
                </div>
                <p className="mt-2 text-[9px] leading-relaxed text-slate-500">
                  Filer skrivs till{' '}
                  <code className="rounded bg-black/25 px-1">
                    {draft.github.pathPrefix.trim() || 'datakalender'}/data/year=YYYY/month=MM/events.jsonl
                  </code>
                  . Varje synk skapar en commit med tydligt meddelande.
                </p>
              </div>

              <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <FieldLabel>Personal Access Token</FieldLabel>
                    <p className="text-[10px] text-slate-500">
                      Fine-grained PAT med Contents: Read and write för repot.
                    </p>
                  </div>
                  {presence.github && !clearKeys.github && (
                    <button
                      type="button"
                      onClick={() => setClearKeys((current) => ({ ...current, github: true }))}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      Ta bort
                    </button>
                  )}
                  {clearKeys.github && (
                    <button
                      type="button"
                      onClick={() => setClearKeys((current) => ({ ...current, github: false }))}
                      className="shrink-0 rounded-lg px-1.5 py-1 text-[10px] text-amber-300 transition hover:bg-amber-400/10"
                    >
                      Ångra borttagning
                    </button>
                  )}
                </div>
                <div className="relative mt-2.5">
                  <input
                    type={showGithubToken ? 'text' : 'password'}
                    value={githubToken}
                    onChange={(event) => {
                      const value = event.target.value;
                      setGithubToken(value);
                      if (value.trim() !== '') {
                        setClearKeys((current) => ({ ...current, github: false }));
                      }
                    }}
                    placeholder={presence.github ? '•••••••••••• (sparad)' : 'github_pat_…'}
                    autoComplete="off"
                    spellCheck={false}
                    className={`${inputClass} pr-10 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowGithubToken((value) => !value)}
                    className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-slate-500 transition hover:bg-white/[0.06] hover:text-slate-300"
                    aria-label={showGithubToken ? 'Dölj token' : 'Visa token'}
                  >
                    {showGithubToken ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </section>

              <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3">
                <div>
                  <div className="text-[12px] font-medium text-slate-200">Auto-synk efter ändringar</div>
                  <div className="text-[10px] text-slate-500">
                    Pusha agentens och dina egna ändringar direkt med commit-meddelande.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draft.github.autoSync}
                  onChange={(event) => updateGithub({ autoSync: event.target.checked })}
                  className="h-4 w-4 accent-cyan-400"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void saveAndSync()}
                  disabled={sync.status === 'syncing' || !githubReady}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-2 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {sync.status === 'syncing' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Spara & synka nu
                </button>
                {sync.message && (
                  <span
                    className={`flex items-start gap-1.5 text-[10px] leading-relaxed ${
                      sync.status === 'error' ? 'text-rose-300' : 'text-slate-400'
                    }`}
                  >
                    {sync.status === 'error' ? (
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-300" />
                    )}
                    {sync.message}
                  </span>
                )}
              </div>
              <p className="text-[9px] leading-relaxed text-slate-500">
                Vid konflikt hämtas fjärrfilen, raderna slås ihop per händelse-id (senaste
                <code className="mx-1 rounded bg-black/25 px-1">updated_at</code> vinner) och pushas
                igen. Borttagningar sparas som tombstones så att de inte återuppstår.
              </p>
            </div>
          )}

          {tab === 'import' && <WeatherImportPanel />}

          {tab === 'data' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: 'Händelser', value: dbState.eventCount.toString() },
                  { label: 'Partitioner', value: dbState.partitionCount.toString() },
                  { label: 'Mätvärden', value: dbState.metricKeys.length.toString() },
                  { label: 'Ogiltiga rader', value: dbState.invalidLines.toString() },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5"
                  >
                    <div className="text-[9px] uppercase tracking-[0.16em] text-slate-500">
                      {stat.label}
                    </div>
                    <div className="mt-0.5 text-lg font-semibold text-slate-100">{stat.value}</div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Webbläsarlagring (OPFS)</span>
                  <span className="text-slate-300">
                    {storage
                      ? `${formatBytes(storage.usage)}${storage.quota > 0 ? ` av ${formatBytes(storage.quota)}` : ''}`
                      : '…'}
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-violet-400"
                    style={{
                      width: `${
                        storage && storage.quota > 0
                          ? Math.min(100, (storage.usage / storage.quota) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-slate-500">
                  <span>{storage?.persisted ? 'Persistent lagring ✓' : 'Lagring kan rensas av webbläsaren'}</span>
                  <span>·</span>
                  <span>All data ligger i JSONL-filer i OPFS</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void loadDemoData()}
                  disabled={demoLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-60"
                >
                  {demoLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                  )}
                  Ladda exempeldata
                </button>
                <button
                  type="button"
                  onClick={() => void exportData()}
                  disabled={exportLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-60"
                >
                  {exportLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  Exportera JSONL
                </button>
                <button
                  type="button"
                  onClick={() => jsonlInputRef.current?.click()}
                  disabled={dataBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-60"
                >
                  {dataBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  Importera JSONL
                </button>
                <input
                  ref={jsonlInputRef}
                  type="file"
                  accept=".jsonl,.ndjson,.json,application/x-ndjson,application/json"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (!file) return;
                    void file
                      .text()
                      .then((text) => importJsonl(text))
                      .catch(() => addToast('error', 'Kunde inte läsa filen.'));
                  }}
                />
                <button
                  type="button"
                  onClick={() => void runSync('sync: manuell synk')}
                  disabled={sync.status === 'syncing'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-60"
                >
                  {sync.status === 'syncing' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  Synka nu
                </button>
              </div>

              <div className="rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-[10px] leading-relaxed text-amber-100/70">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-amber-200">
                  <Database className="h-3.5 w-3.5" />
                  Lokal-först
                </div>
                All data skrivs först till OPFS och är tillgänglig offline. GitHub är en valfri
                spegel/backup. Rensa webbplatsdata i webbläsaren tar bort kalendern lokalt – synka
                först om du vill ha en kopia.
              </div>

              <div className="rounded-xl border border-rose-400/15 bg-rose-500/[0.04] p-3.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-rose-200">
                  <Trash2 className="h-3.5 w-3.5" />
                  Ta bort data
                </div>
                <p className="mb-2.5 text-[10px] leading-relaxed text-rose-100/60">
                  Borttagningar sparas som tombstones och synkas till GitHub, så de återuppstår
                  inte vid nästa synk. Exempeldata känns igen på taggen{' '}
                  <code className="rounded bg-black/25 px-1">exempeldata</code> eller på
                  exempelmallarnas signatur.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (confirmingData !== 'demo') {
                        setConfirmingData('demo');
                        return;
                      }
                      void removeDemoData().finally(() => setConfirmingData(null));
                    }}
                    disabled={dataBusy}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium transition disabled:opacity-60 ${
                      confirmingData === 'demo'
                        ? 'border-rose-400/40 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                        : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-rose-400/25 hover:bg-rose-500/10 hover:text-rose-200'
                    }`}
                    title={
                      confirmingData === 'demo'
                        ? 'Klicka igen för att ta bort exempeldata'
                        : 'Ta bort alla händelser som skapades av exempelgeneratorn'
                    }
                  >
                    {dataBusy && confirmingData === 'demo' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {confirmingData === 'demo' ? 'Säker? Klicka igen' : 'Ta bort exempeldata'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirmingData !== 'all') {
                        setConfirmingData('all');
                        return;
                      }
                      void deleteAllEvents().finally(() => setConfirmingData(null));
                    }}
                    disabled={dataBusy}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium transition disabled:opacity-60 ${
                      confirmingData === 'all'
                        ? 'border-rose-400/50 bg-rose-500/30 text-rose-50 hover:bg-rose-500/40'
                        : 'border-rose-400/20 bg-rose-500/[0.06] text-rose-200 hover:bg-rose-500/15'
                    }`}
                    title={
                      confirmingData === 'all'
                        ? 'Klicka igen för att radera hela kalendern'
                        : 'Radera alla händelser, inklusive egna'
                    }
                  >
                    {dataBusy && confirmingData === 'all' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    {confirmingData === 'all' ? 'Säker? Klicka igen' : 'Radera all data'}
                  </button>
                  {confirmingData && (
                    <button
                      type="button"
                      onClick={() => setConfirmingData(null)}
                      className="rounded-lg px-2 py-2 text-[10px] text-slate-400 transition hover:bg-white/[0.05] hover:text-slate-200"
                    >
                      Avbryt
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3">
          <div className="text-[9px] text-slate-600">
            Datakalender {dbState.partitionCount} partitioner · DuckDB-Wasm
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openSettings(false)}
              className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.06]"
            >
              Stäng
            </button>
            <button
              type="button"
              onClick={() => void saveAll()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3.5 py-2 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Spara
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

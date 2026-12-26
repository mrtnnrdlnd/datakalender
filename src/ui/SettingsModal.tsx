import React, { useEffect, useId, useState } from 'react';
import { Database, Save, RefreshCw, Settings, Trash2, Zap } from 'lucide-react';
import { AppConfig, DEFAULT_MODELS, DataConnection, ReasoningLevel } from '../domain';
import { hostOf } from '../core/externalData';
import { REASONING_LABELS } from '../core/reasoning';
import { getAppKernel } from '../state/kernel';
import { useAppStore } from '../state/store';
import { SideDrawer } from './SideDrawer';
import { useFlashMessage } from './useFlashMessage';

export const SettingsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const [form, setForm] = useState<AppConfig>({
    provider: 'openai',
    apiKey: '',
    model: DEFAULT_MODELS.openai,
    reasoning: 'auto',
    githubToken: '',
    githubOwner: '',
    githubRepo: '',
    githubBranch: 'main',
  });
  const [feedback, flashFeedback] = useFlashMessage<{ ok: boolean; text: string }>();
  const [connectionTest, setConnectionTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [connections, setConnections] = useState<DataConnection[]>([]);
  const [busyConnectionId, setBusyConnectionId] = useState<string | null>(null);
  const loadDemoData = useAppStore((s) => s.loadDemoData);
  const reloadAtoms = useAppStore((s) => s.reloadAtoms);
  const formId = useId();
  const idFor = (field: string) => `${formId}-${field}`;
  const kernel = getAppKernel();
  const providers = kernel.config.listProviders();

  useEffect(() => {
    if (!open) return;
    let active = true;
    void kernel.config.getConfig().then((cfg) => {
      if (active && cfg) setForm((prev) => ({ ...prev, ...cfg }));
    });
    void kernel.connections.list().then((list) => {
      if (active) setConnections(list);
    });
    return () => {
      active = false;
    };
  }, [open, kernel]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await kernel.config.saveConfig(form);
      flashFeedback({ ok: true, text: 'Inställningar sparade.' }, 2500);
    } catch (err) {
      flashFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Kunde inte spara inställningar.',
      });
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setConnectionTest(null);
    try {
      const result = await kernel.config.testProvider(form);
      setConnectionTest({ ok: result.ok, text: result.message });
    } catch (err) {
      setConnectionTest({
        ok: false,
        text: err instanceof Error ? err.message : 'Testet misslyckades.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSeed = async () => {
    const ok = await loadDemoData();
    const message = useAppStore.getState().statusMessage;
    flashFeedback(
      {
        ok,
        text: message ?? (ok ? 'Demodata inlagd!' : 'Kunde inte ladda demodata.'),
      },
      2500
    );
  };

  const handleClearDemo = async () => {
    try {
      const removed = await kernel.atoms.deleteDemoAtoms();
      await reloadAtoms();
      flashFeedback(
        {
          ok: true,
          text: removed > 0 ? `${removed} demoposter borttagna.` : 'Det fanns inga demoposter.',
        },
        2500
      );
    } catch (err) {
      flashFeedback(
        {
          ok: false,
          text: err instanceof Error ? err.message : 'Kunde inte ta bort demodata.',
        },
        2500
      );
    }
  };

  const reloadConnections = async () => setConnections(await kernel.connections.list());

  const handleRunConnection = async (connection: DataConnection) => {
    setBusyConnectionId(connection.id);
    try {
      const result = await kernel.connections.run(connection);
      await reloadAtoms();
      flashFeedback(
        {
          ok: result.ok,
          text: result.ok
            ? `${connection.name}: ${result.count} rader uppdaterade${
                result.removed ? `, ${result.removed} borttagna` : ''
              }`
            : `${connection.name}: ${result.message ?? 'körningen misslyckades'}`,
        },
        3500
      );
    } catch (err) {
      flashFeedback(
        {
          ok: false,
          text: err instanceof Error ? err.message : 'Kunde inte köra kopplingen.',
        },
        3500
      );
    } finally {
      setBusyConnectionId(null);
      await reloadConnections();
    }
  };

  const handleRunAllConnections = async () => {
    setBusyConnectionId('all');
    let written = 0;
    let removed = 0;
    let failed = 0;
    try {
      for (const connection of connections) {
        const result = await kernel.connections.run(connection);
        if (result.ok) {
          written += result.count ?? 0;
          removed += result.removed ?? 0;
        } else failed += 1;
      }
      await reloadAtoms();
      flashFeedback(
        {
          ok: failed === 0,
          text: `${written} rader uppdaterade${
            removed > 0 ? `, ${removed} borttagna` : ''
          }${failed > 0 ? `, ${failed} koppling(ar) misslyckades` : ''}`,
        },
        3500
      );
    } finally {
      setBusyConnectionId(null);
      await reloadConnections();
    }
  };

  const handleDeleteConnection = async (connection: DataConnection) => {
    await kernel.connections.delete(connection.id);
    await reloadConnections();
  };

  const handleToggleConnection = async (connection: DataConnection) => {
    await kernel.connections.setEnabled(connection.id, !connection.enabled);
    await reloadConnections();
  };

  return (
    <SideDrawer
      open={open}
      side="right"
      title="Inställningar"
      icon={<Settings className="h-4 w-4 text-sky-400" />}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          {feedback && (
            <p
              className={`whitespace-pre-line text-xs ${
                feedback.ok ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {feedback.text}
            </p>
          )}
          <button
            type="submit"
            form={formId}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Spara inställningar</span>
          </button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSave} className="space-y-5 text-sm">
        <section className="space-y-3">
          <h3 className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            LLM-agent
          </h3>

          <div>
            <label htmlFor={idFor('provider')} className="mb-1 block text-[11px] text-zinc-400">
              LLM-leverantör
            </label>
            <select
              id={idFor('provider')}
              value={form.provider}
              onChange={(e) => {
                const provider = e.target.value as AppConfig['provider'];
                // Byt bara modell om fältet står på en känd standardmodell, så att
                // en egen modellbeteckning inte skrivs över.
                const isDefault = Object.values(DEFAULT_MODELS).includes(form.model);
                setForm({
                  ...form,
                  provider,
                  model: isDefault ? DEFAULT_MODELS[provider] : form.model,
                });
              }}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            >
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={idFor('api-key')} className="mb-1 block text-[11px] text-zinc-400">
              API-nyckel (BYOK)
            </label>
            <input
              id={idFor('api-key')}
              type="password"
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              placeholder="sk-..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            />
          </div>

          <div>
            <label htmlFor={idFor('model')} className="mb-1 block text-[11px] text-zinc-400">
              Modell
            </label>
            <input
              id={idFor('model')}
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
              placeholder={DEFAULT_MODELS[form.provider]}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            />
            <p className="mt-1 text-[11px] text-zinc-500">
              DeepSeek använder OpenAI-kompatibelt API (<code>deepseek-chat</code> eller{' '}
              <code>deepseek-reasoner</code>). Agenten kan även hämta extern data från API:er —
              väder, aktier eller annat — med verktyget <code>fetch_url</code>.
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing || !form.apiKey.trim()}
                className="flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
              >
                <Zap className={`h-3.5 w-3.5 ${testing ? 'animate-pulse text-sky-300' : ''}`} />
                <span>{testing ? 'Testar…' : 'Testa anslutning'}</span>
              </button>
              <span className="text-[11px] text-zinc-500">
                Kontrollerar nätverk, nyckel och modellnamn.
              </span>
            </div>

            {connectionTest && (
              <p
                className={`mt-1 whitespace-pre-line text-[11px] ${
                  connectionTest.ok ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {connectionTest.text}
              </p>
            )}
          </div>

          <div>
            <label htmlFor={idFor('reasoning')} className="mb-1 block text-[11px] text-zinc-400">
              Resonemangsnivå
            </label>
            <select
              id={idFor('reasoning')}
              value={form.reasoning ?? 'auto'}
              onChange={(e) => setForm({ ...form, reasoning: e.target.value as ReasoningLevel })}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            >
              {Object.entries(REASONING_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-zinc-500">
              {form.provider === 'deepseek'
                ? 'DeepSeek styr resonemang med modellvalet: deepseek-reasoner resonerar alltid, deepseek-chat gör det inte. Nivåerna ovan påverkar inte DeepSeek.'
                : 'Ingen stänger av resonemang där modellen tillåter det (Claude 3.7/4 och Gemini Flash). OpenAI:s resonemangsmodeller (o-serien/GPT-5) och Gemini Pro kan inte stängas av – välj då en modell utan resonemang, t.ex. gpt-4o. Automatisk lämnar valet till leverantören.'}
            </p>
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <h3 className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            GitHub-synk
          </h3>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor={idFor('github-owner')}
                className="mb-1 block text-[11px] text-zinc-400"
              >
                Ägare
              </label>
              <input
                id={idFor('github-owner')}
                value={form.githubOwner ?? ''}
                onChange={(e) => setForm({ ...form, githubOwner: e.target.value })}
                placeholder="användarnamn"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
              />
            </div>
            <div>
              <label
                htmlFor={idFor('github-repo')}
                className="mb-1 block text-[11px] text-zinc-400"
              >
                Repo
              </label>
              <input
                id={idFor('github-repo')}
                value={form.githubRepo ?? ''}
                onChange={(e) => setForm({ ...form, githubRepo: e.target.value })}
                placeholder="min-datakalender"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={idFor('github-token')}
              className="mb-1 block text-[11px] text-zinc-400"
            >
              Personal Access Token
            </label>
            <input
              id={idFor('github-token')}
              type="password"
              value={form.githubToken ?? ''}
              onChange={(e) => setForm({ ...form, githubToken: e.target.value })}
              placeholder="ghp_..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            />
          </div>
        </section>

        <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Datakopplingar
            </h3>
            <button
              type="button"
              onClick={handleRunAllConnections}
              disabled={connections.length === 0 || busyConnectionId !== null}
              className="flex items-center gap-1 rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              <RefreshCw
                className={`h-3 w-3 ${busyConnectionId === 'all' ? 'animate-spin' : ''}`}
              />
              <span>Uppdatera alla</span>
            </button>
          </div>

          {connections.length === 0 ? (
            <p className="text-[11px] text-zinc-500">
              Inga kopplingar än. Be agenten sätta upp en, t.ex. ”sätt upp en koppling mot
              Open-Meteo för dygnstemperatur i Stockholm som uppdateras varje timme” eller
              ”prenumerera på kalendern på den här ICS-länken”.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {connections.map((connection) => (
                <li
                  key={connection.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p
                        className="truncate text-xs font-medium text-zinc-100"
                        title={connection.url}
                      >
                        {connection.name}
                      </p>
                      <p className="truncate text-[11px] text-zinc-500">
                        {busyConnectionId === connection.id ? (
                          <span className="text-sky-300">
                            Hämtar från {hostOf(connection.url)}…
                          </span>
                        ) : (
                          <>
                            {kernel.plugins.connectors.get(connection.kind)?.label ??
                              connection.kind}{' '}
                            · {connection.stream} · {hostOf(connection.url)} ·{' '}
                            {connection.intervalMinutes > 0
                              ? `var ${connection.intervalMinutes} min`
                              : 'manuell'}
                            {connection.lastRunAt
                              ? ` · senast ${new Date(connection.lastRunAt).toLocaleString(
                                  'sv-SE',
                                  { dateStyle: 'short', timeStyle: 'short' }
                                )}`
                              : ''}
                          </>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleToggleConnection(connection)}
                        title={connection.enabled ? 'Pausa kopplingen' : 'Aktivera kopplingen'}
                        className={`rounded-lg border px-1.5 py-0.5 text-[10px] font-medium ${
                          connection.enabled
                            ? 'border-emerald-500/40 text-emerald-300'
                            : 'border-zinc-700 text-zinc-500'
                        }`}
                      >
                        {connection.enabled ? 'På' : 'Av'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRunConnection(connection)}
                        disabled={busyConnectionId !== null}
                        title="Uppdatera nu"
                        className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            busyConnectionId === connection.id ? 'animate-spin' : ''
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteConnection(connection)}
                        title="Ta bort kopplingen"
                        className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {connection.lastError && (
                    <p className="mt-1 whitespace-pre-line rounded-lg bg-red-500/10 px-2 py-1 text-[11px] text-red-300">
                      {connection.lastError}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            Demodata
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleSeed}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <Database className="h-3.5 w-3.5" />
              <span>Ladda demo</span>
            </button>

            <button
              type="button"
              onClick={handleClearDemo}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Ta bort demo</span>
            </button>
          </div>
        </section>
      </form>
    </SideDrawer>
  );
};

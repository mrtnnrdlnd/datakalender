import React, { useEffect, useMemo, useState } from 'react';
import { X, Database, Save, RefreshCw, Trash2, Plus, Zap } from 'lucide-react';
import { AppConfig, CalendarColumnUnit, DEFAULT_MODELS, DataConnection } from '../core/schema';
import { getConfig, saveConfig } from '../core/storage';
import { deleteDemoAtoms } from '../core/demoActions';
import { testProviderConnection } from '../core/providers';
import {
  deleteConnection,
  getConnections,
  runConnection,
  setConnectionEnabled,
} from '../core/connections';
import { toggleViewStream } from '../core/viewContext';
import { useAppStore } from '../state/store';

export const SettingsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const [form, setForm] = useState<AppConfig>({
    provider: 'openai',
    apiKey: '',
    model: DEFAULT_MODELS.openai,
    githubToken: '',
    githubOwner: '',
    githubRepo: '',
    githubBranch: 'main',
  });
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [connectionTest, setConnectionTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [connections, setConnections] = useState<DataConnection[]>([]);
  const [busyConnectionId, setBusyConnectionId] = useState<string | null>(null);
  const loadDemoData = useAppStore((s) => s.loadDemoData);
  const reloadAtoms = useAppStore((s) => s.reloadAtoms);
  const calendar = useAppStore((s) => s.calendar);
  const setCalendar = useAppStore((s) => s.setCalendar);
  const views = useAppStore((s) => s.views);
  const activeViewId = useAppStore((s) => s.activeViewId);
  const activateView = useAppStore((s) => s.activateView);
  const createView = useAppStore((s) => s.createView);
  const renameView = useAppStore((s) => s.renameView);
  const deleteView = useAppStore((s) => s.deleteView);
  const setViewStreams = useAppStore((s) => s.setViewStreams);
  const allAtoms = useAppStore((s) => s.atoms);
  const [streamDraft, setStreamDraft] = useState('');

  const activeView = views.find((view) => view.id === activeViewId);
  const availableStreams = useMemo(() => {
    const counts = new Map<string, number>();
    for (const atom of allAtoms) counts.set(atom.stream, (counts.get(atom.stream) ?? 0) + 1);
    // Ta med vyns egna streams även om de saknar poster än.
    for (const stream of activeView?.streams ?? []) {
      if (!counts.has(stream)) counts.set(stream, 0);
    }
    return [...counts.entries()]
      .map(([stream, count]) => ({ stream, count }))
      .sort((a, b) => a.stream.localeCompare(b.stream, 'sv'));
  }, [allAtoms, activeView?.streams]);

  useEffect(() => {
    if (!open) return;
    getConfig().then((cfg) => {
      if (cfg) setForm((prev) => ({ ...prev, ...cfg }));
    });
    getConnections().then(setConnections);
  }, [open]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveConfig(form);
      setFeedback({ ok: true, text: 'Inställningar sparade.' });
      setTimeout(() => setFeedback(null), 2500);
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Kunde inte spara inställningar.',
      });
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setConnectionTest(null);
    try {
      const result = await testProviderConnection(form);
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
    setFeedback({
      ok,
      text: message ?? (ok ? 'Demodata inlagd!' : 'Kunde inte ladda demodata.'),
    });
    setTimeout(() => setFeedback(null), 2500);
  };

  const handleClearDemo = async () => {
    try {
      const removed = await deleteDemoAtoms();
      await reloadAtoms();
      setFeedback({
        ok: true,
        text: removed > 0 ? `${removed} demoposter borttagna.` : 'Det fanns inga demoposter.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Kunde inte ta bort demodata.',
      });
    }
    setTimeout(() => setFeedback(null), 2500);
  };

  const reloadConnections = async () => setConnections(await getConnections());

  const handleRunConnection = async (connection: DataConnection) => {
    setBusyConnectionId(connection.id);
    try {
      const result = await runConnection(connection);
      await reloadAtoms();
      setFeedback({
        ok: result.ok,
        text: result.ok
          ? `${connection.name}: ${result.count} rader uppdaterade${
              result.removed ? `, ${result.removed} borttagna` : ''
            }`
          : `${connection.name}: ${result.message ?? 'körningen misslyckades'}`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Kunde inte köra kopplingen.',
      });
    } finally {
      setBusyConnectionId(null);
      await reloadConnections();
      setTimeout(() => setFeedback(null), 3500);
    }
  };

  const handleRunAllConnections = async () => {
    setBusyConnectionId('all');
    let written = 0;
    let removed = 0;
    let failed = 0;
    try {
      for (const connection of connections) {
        const result = await runConnection(connection);
        if (result.ok) {
          written += result.count ?? 0;
          removed += result.removed ?? 0;
        } else failed += 1;
      }
      await reloadAtoms();
      setFeedback({
        ok: failed === 0,
        text: `${written} rader uppdaterade${
          removed > 0 ? `, ${removed} borttagna` : ''
        }${failed > 0 ? `, ${failed} koppling(ar) misslyckades` : ''}`,
      });
    } finally {
      setBusyConnectionId(null);
      await reloadConnections();
      setTimeout(() => setFeedback(null), 3500);
    }
  };

  const handleDeleteConnection = async (connection: DataConnection) => {
    await deleteConnection(connection.id);
    await reloadConnections();
  };

  const handleToggleConnection = async (connection: DataConnection) => {
    await setConnectionEnabled(connection.id, !connection.enabled);
    await reloadConnections();
  };

  const toggleStream = (stream: string) => {
    if (!activeView) return;
    // Första valet i en oskopad vy sätter filtret till just den streamen.
    if (activeView.streams.length === 0) {
      setViewStreams(activeView.id, [stream]);
      return;
    }
    setViewStreams(activeView.id, toggleViewStream(activeView.streams, stream));
  };

  const addStream = () => {
    const stream = streamDraft.trim();
    if (!activeView || !stream) return;
    setViewStreams(activeView.id, [...activeView.streams, stream]);
    setStreamDraft('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-zinc-100">Inställningar</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-3 text-sm">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">LLM-leverantör</label>
            <select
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
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic (Claude)</option>
              <option value="google">Google (Gemini)</option>
              <option value="deepseek">DeepSeek</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">API-nyckel (BYOK)</label>
            <input
              type="password"
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              placeholder="sk-..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Modell</label>
            <input
              value={form.model}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
              placeholder={DEFAULT_MODELS[form.provider]}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            />
            <p className="mt-1 text-[11px] text-zinc-500">
              DeepSeek använder OpenAI-kompatibelt API (<code>deepseek-chat</code> eller{' '}
              <code>deepseek-reasoner</code>). Agenten kan även hämta extern data från API:er — väder,
              aktier eller annat — med verktyget <code>fetch_url</code>.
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
            <label className="block text-xs text-zinc-400 mb-1">Kalenderkolumn</label>
            <select
              value={calendar.columnUnit}
              onChange={(e) =>
                setCalendar({ columnUnit: e.target.value as CalendarColumnUnit })
              }
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            >
              <option value="week">Vecka – 7 dygnsringar</option>
              <option value="day">Dag – 1 ring per dygn</option>
              <option value="hour">Timme – 1 ring per timme</option>
            </select>
            <p className="mt-1 text-[11px] text-zinc-500">
              Utzoomad visar hjulet alltid ett helt år; kolumnenheten styr detaljnivån när du zoomar in.
            </p>
          </div>

          <hr className="border-zinc-800 my-2" />

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs text-zinc-400">Vyer</span>
              <button
                type="button"
                onClick={() => createView()}
                className="flex items-center gap-1 rounded-lg border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
              >
                <Plus className="h-3 w-3" />
                <span>Ny vy</span>
              </button>
            </div>

            <ul className="space-y-1.5">
              {views.map((view) => (
                <li
                  key={view.id}
                  className="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-2 py-1.5"
                >
                  <input
                    defaultValue={view.name}
                    onBlur={(e) => renameView(view.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                    className="min-w-0 flex-1 bg-transparent text-xs text-zinc-100 outline-none"
                  />
                  <span className="shrink-0 text-[10px] text-zinc-500">
                    {view.streams.length} streams · {view.layers.length} lager
                  </span>
                  <button
                    type="button"
                    onClick={() => activateView(view.id)}
                    disabled={view.id === activeViewId}
                    className="shrink-0 rounded-lg border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:border-emerald-500/40 disabled:text-emerald-300"
                  >
                    {view.id === activeViewId ? 'Aktiv' : 'Öppna'}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteView(view.id)}
                    disabled={views.length <= 1}
                    title="Ta bort vyn"
                    className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-[11px] text-zinc-500">
              Vyns streams styr vilka data hjulet visar och vad agenten utgår från — även streams
              som inte ritas. Tomt filter visar all data.
            </p>

            {activeView && (
              <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-2">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] text-zinc-400">
                    Data i ”{activeView.name}”
                  </span>
                  <button
                    type="button"
                    onClick={() => setViewStreams(activeView.id, [])}
                    disabled={activeView.streams.length === 0}
                    className="shrink-0 rounded-lg border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    Visa all data
                  </button>
                </div>

                {availableStreams.length > 0 ? (
                  <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
                    {availableStreams.map(({ stream, count }) => {
                      const checked = activeView.streams.includes(stream);
                      return (
                        <button
                          key={stream}
                          type="button"
                          onClick={() => toggleStream(stream)}
                          title={`${count} poster`}
                          className={`rounded-full border px-2 py-0.5 text-[11px] ${
                            checked
                              ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                              : 'border-zinc-700 text-zinc-400 hover:bg-zinc-800'
                          }`}
                        >
                          {stream}
                          <span className="ml-1 opacity-60">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-zinc-500">Inga streams i datan än.</p>
                )}

                <input
                  value={streamDraft}
                  onChange={(e) => setStreamDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    addStream();
                  }}
                  placeholder="Lägg till stream…"
                  className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
                />
                <p className="mt-1 text-[10px] text-zinc-500">
                  {activeView.streams.length === 0
                    ? 'Tomt filter visar all data. Klicka på en stream för att filtrera.'
                    : `Visar ${activeView.streams.length} stream(s). Klicka på en stream för att ta bort den.`}
                </p>
              </div>
            )}
          </div>

          <hr className="border-zinc-800 my-2" />

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">GitHub Ägare</label>
              <input
                value={form.githubOwner ?? ''}
                onChange={(e) => setForm({ ...form, githubOwner: e.target.value })}
                placeholder="användarnamn"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">GitHub Repo</label>
              <input
                value={form.githubRepo ?? ''}
                onChange={(e) => setForm({ ...form, githubRepo: e.target.value })}
                placeholder="min-datakalender"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">GitHub Personal Access Token</label>
            <input
              type="password"
              value={form.githubToken ?? ''}
              onChange={(e) => setForm({ ...form, githubToken: e.target.value })}
              placeholder="ghp_..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            />
          </div>

          <hr className="border-zinc-800 my-2" />

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs text-zinc-400">Datakopplingar</span>
              <button
                type="button"
                onClick={handleRunAllConnections}
                disabled={connections.length === 0 || busyConnectionId !== null}
                className="flex items-center gap-1 rounded-lg border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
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
                    className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-zinc-100">
                          {connection.name}
                        </p>
                        <p className="truncate text-[11px] text-zinc-500">
                          {connection.kind === 'ics' ? 'kalender' : 'API'} · {connection.stream} ·{' '}
                          {connection.intervalMinutes > 0
                            ? `var ${connection.intervalMinutes} min`
                            : 'manuell'}
                          {connection.lastRunAt
                            ? ` · senast ${new Date(connection.lastRunAt).toLocaleString('sv-SE', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}`
                            : ''}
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
                          className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {connection.lastError && (
                      <p className="mt-1 text-[11px] text-red-400">{connection.lastError}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {feedback && (
            <p className={`text-xs ${feedback.ok ? 'text-emerald-400' : 'text-red-400'}`}>
              {feedback.text}
            </p>
          )}

          <div className="flex items-center justify-between pt-2 gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSeed}
                className="flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <Database className="h-3.5 w-3.5" />
                <span>Ladda demodata</span>
              </button>

              <button
                type="button"
                onClick={handleClearDemo}
                className="flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Ta bort demodata</span>
              </button>
            </div>

            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Spara</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

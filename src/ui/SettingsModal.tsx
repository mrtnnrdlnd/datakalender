import React, { useEffect, useState } from 'react';
import { X, Database, Save } from 'lucide-react';
import { AppConfig, CalendarColumnUnit } from '../core/schema';
import { getConfig, saveConfig } from '../core/storage';
import { useAppStore } from '../state/store';

export const SettingsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const [form, setForm] = useState<AppConfig>({
    provider: 'openai',
    apiKey: '',
    model: 'gpt-4o',
    githubToken: '',
    githubOwner: '',
    githubRepo: '',
    githubBranch: 'main',
  });
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const loadDemoData = useAppStore((s) => s.loadDemoData);
  const calendar = useAppStore((s) => s.calendar);
  const setCalendar = useAppStore((s) => s.setCalendar);

  useEffect(() => {
    if (!open) return;
    getConfig().then((cfg) => {
      if (cfg) setForm((prev) => ({ ...prev, ...cfg }));
    });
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

  const handleSeed = async () => {
    const ok = await loadDemoData();
    const message = useAppStore.getState().statusMessage;
    setFeedback({
      ok,
      text: message ?? (ok ? 'Demodata inlagd!' : 'Kunde inte ladda demodata.'),
    });
    setTimeout(() => setFeedback(null), 2500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl">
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
              onChange={(e) =>
                setForm({ ...form, provider: e.target.value as AppConfig['provider'] })
              }
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic (Claude)</option>
              <option value="google">Google (Gemini)</option>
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
              placeholder="gpt-4o / claude-sonnet-4-20250514 / gemini-2.5-pro"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100"
            />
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

          {feedback && (
            <p className={`text-xs ${feedback.ok ? 'text-emerald-400' : 'text-red-400'}`}>
              {feedback.text}
            </p>
          )}

          <div className="flex items-center justify-between pt-2 gap-2">
            <button
              type="button"
              onClick={handleSeed}
              className="flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <Database className="h-3.5 w-3.5" />
              <span>Ladda demodata</span>
            </button>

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

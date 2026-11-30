import React, { useState } from 'react';
import { CoreMessage } from 'ai';
import { MessageSquare, Send, ChevronDown, Loader2 } from 'lucide-react';
import { runAgentTurn } from '../core/agent';
import { useAppStore } from '../state/store';
import { PlotChart } from '../viz/PlotChart';

interface UiMessage {
  role: 'user' | 'assistant';
  text: string;
}

export const ChatDrawer: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<CoreMessage[]>([]);
  const [messages, setMessages] = useState<UiMessage[]>([
    {
      role: 'assistant',
      text: 'Fråga mig om din kalenderdata, be mig logga nya händelser eller visa grafer och årshjulsvyer.',
    },
  ]);

  const reloadAtoms = useAppStore((s) => s.reloadAtoms);
  const applyViewSpec = useAppStore((s) => s.applyViewSpec);
  const activateViewByName = useAppStore((s) => s.activateViewByName);
  const createView = useAppStore((s) => s.createView);
  const activePlotSpec = useAppStore((s) => s.activePlotSpec);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || loading) return;

    setInput('');
    setLoading(true);
    const nextHistory: CoreMessage[] = [...history, { role: 'user', content: prompt }];
    setMessages((m) => [...m, { role: 'user', text: prompt }]);

    try {
      const state = useAppStore.getState();
      const activeView = state.views.find((view) => view.id === state.activeViewId);

      const result = await runAgentTurn(nextHistory, {
        view: activeView
          ? {
              name: activeView.name,
              streams: activeView.streams,
              layers: state.layers,
              calendar: state.calendar,
              zoom: state.camera.zoom,
              centerTime: state.centerTime,
              focusStart: activeView.focusStart,
              focusEnd: activeView.focusEnd,
            }
          : undefined,
        viewNames: state.views.map((view) => view.name),
        onDataChanged: reloadAtoms,
        onViewChange: applyViewSpec,
        onSwitchView: activateViewByName,
        onCreateView: createView,
      });
      const replyText = result.text || 'Klart.';
      setHistory([...nextHistory, ...result.response.messages]);
      setMessages((m) => [...m, { role: 'assistant', text: replyText }]);
    } catch (err) {
      setMessages((m) => [
        ...m,
        {
          role: 'assistant',
          text: `Fel: ${err instanceof Error ? err.message : 'Kunde inte nå LLM-agenten'}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-30 flex items-center gap-2 rounded-full bg-sky-500 px-4 py-3 text-sm font-semibold text-zinc-950 shadow-lg hover:bg-sky-400"
        style={{
          bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.25rem)',
          right: 'calc(env(safe-area-inset-right, 0px) + 1.25rem)',
        }}
      >
        <MessageSquare className="h-4 w-4" />
        <span>Agent</span>
      </button>
    );
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 flex max-h-[75vh] flex-col rounded-t-2xl border-t border-zinc-800 bg-zinc-950/95 shadow-2xl backdrop-blur">
      <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
        <span className="text-sm font-semibold text-zinc-100">Kalender-agent (BYOK)</span>
        <button
          onClick={() => setOpen(false)}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap ${
              m.role === 'user'
                ? 'ml-auto bg-sky-500 text-zinc-950 font-medium'
                : 'bg-zinc-900 text-zinc-200 border border-zinc-800'
            }`}
          >
            {m.text}
          </div>
        ))}
        {activePlotSpec && <PlotChart spec={activePlotSpec} />}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Analyserar i DuckDB...</span>
          </div>
        )}
      </div>

      <form
        onSubmit={handleSend}
        className="flex items-center gap-2 border-t border-zinc-800 p-3"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.75rem)' }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="T.ex. Summera träning per månad..."
          className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-xl bg-sky-500 p-2.5 text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { MessageSquare, Send, ChevronDown, Loader2 } from 'lucide-react';
import {
  appendAssistantMessage,
  appendUserMessage,
  ChatSession,
  createChatSession,
} from '../core/chatSession';
import { getAppKernel } from '../state/kernel';
import { useAppStore } from '../state/store';
import { viewportStore } from '../state/viewportStore';

export const ChatDrawer: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sessions, setSessions] = useState<Record<string, ChatSession>>({});
  const [busyViewId, setBusyViewId] = useState<string | null>(null);

  const activeViewId = useAppStore((s) => s.activeViewId);
  const activeViewName = useAppStore(
    (s) => s.views.find((view) => view.id === s.activeViewId)?.name ?? 'Vy'
  );
  const editMode = useAppStore((s) => s.editMode);

  const reloadAtoms = useAppStore((s) => s.reloadAtoms);
  const applyViewSpec = useAppStore((s) => s.applyViewSpec);
  const activateViewByName = useAppStore((s) => s.activateViewByName);
  const createView = useAppStore((s) => s.createView);

  // Varje vy har sin egen chatt: historiken som skickas till modellen är bara
  // den här vyns, så samtal i andra vyer läcker inte in i kontexten. Medan ett
  // svar pågår stannar chatten kvar i vyn som frågan ställdes i.
  const displayViewId = busyViewId ?? activeViewId;
  const displayViewName = useAppStore(
    (s) => s.views.find((view) => view.id === displayViewId)?.name ?? activeViewName
  );
  const session = sessions[displayViewId] ?? createChatSession();
  const busy = busyViewId !== null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || busy) return;

    const state = useAppStore.getState();
    const viewId = state.activeViewId;
    const asked = appendUserMessage(sessions[viewId] ?? createChatSession(), prompt);

    setInput('');
    setSessions((prev) => ({
      ...prev,
      [viewId]: appendUserMessage(prev[viewId] ?? createChatSession(), prompt),
    }));
    setBusyViewId(viewId);

    try {
      const activeView = state.views.find((view) => view.id === viewId);
      const viewport = viewportStore.getSnapshot();

      const result = await getAppKernel().agent.runTurn(asked.history, {
        view: activeView
          ? {
              name: activeView.name,
              streams: activeView.streams,
              layers: state.layers,
              calendar: state.calendar,
              zoom: viewport.camera.zoom,
              centerTime: viewport.centerTime,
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
      setSessions((prev) => ({
        ...prev,
        [viewId]: appendAssistantMessage(
          prev[viewId] ?? asked,
          result.response.messages,
          replyText
        ),
      }));
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Kunde inte nå LLM-agenten.';
      setSessions((prev) => ({
        ...prev,
        [viewId]: appendAssistantMessage(prev[viewId] ?? asked, [], text),
      }));
    } finally {
      setBusyViewId(null);
    }
  };

  // I reglageläget tar sliders längs nederkanten över platsen; agenten göms.
  useEffect(() => {
    if (editMode) setOpen(false);
  }, [editMode]);

  if (editMode) return null;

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
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-sm font-semibold text-zinc-100">Kalender-agent</span>
          <span className="truncate rounded-full border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400">
            {displayViewName}
          </span>
        </div>
        <button
          onClick={() => setOpen(false)}
          className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {session.messages.map((m, idx) => (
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
        {busyViewId === displayViewId && (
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
          disabled={busy}
          className="rounded-xl bg-sky-500 p-2.5 text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
};

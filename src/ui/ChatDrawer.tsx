import { useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  CircleDashed,
  Loader2,
  Send,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useStore } from '../state/store';
import { PROVIDER_LABELS } from '../agent/providers';
import { localDayKey } from '../core/calendar';
import { PlotChart } from '../viz/PlotChart';
import type { PlotChartSpec, PlotRow } from '../viz/gog/schema';

const TOOL_LABELS: Record<string, string> = {
  query_events: 'Söker händelser',
  aggregate_metric: 'Aggregerar mätvärde',
  find_gaps: 'Letar luckor',
  create_events: 'Förbereder skapande',
  update_events: 'Förbereder ändring',
  delete_events: 'Förbereder borttagning',
  focus_view: 'Flyttar och zoomar vyn',
};

const SUGGESTIONS = [
  'Visa hela året som ett årshjul.',
  'Sammanfatta mina senaste 30 dagar.',
  'Var har jag luckor i schemat den här veckan?',
  'Skapa ett fokuspass imorgon kl. 09–10.',
];

const OVERVIEW_SPEC: PlotChartSpec = {
  kind: 'area',
  x: 'datum',
  y: 'antal',
  color: '#22d3ee',
  title: 'Händelser i vyn, 21 dagar',
  yLabel: 'antal',
  height: 132,
};

function buildOverviewData(
  events: readonly { startMs: number }[],
  centerMs: number,
): PlotRow[] {
  const counts = new Map<string, number>();
  for (const event of events) {
    const key = localDayKey(new Date(event.startMs));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const end = new Date(centerMs);
  end.setHours(0, 0, 0, 0);
  return Array.from({ length: 21 }, (_, index) => {
    const date = new Date(end);
    date.setDate(end.getDate() - (20 - index));
    return { datum: date, antal: counts.get(localDayKey(date)) ?? 0 };
  });
}

function ChatOverview() {
  const events = useStore((state) => state.timelineEvents);
  const centerMs = useStore((state) => state.centerMs);
  const data = useMemo(() => buildOverviewData(events, centerMs), [events, centerMs]);
  return (
    <div className="mb-3 rounded-xl border border-white/[0.06] bg-white/[0.025] px-2 pb-1 pt-2">
      <PlotChart
        spec={OVERVIEW_SPEC}
        data={data}
        emptyLabel="Inga händelser i den aktuella vyn."
      />
    </div>
  );
}

function safeJson(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2);
    return text.length > 1600 ? `${text.slice(0, 1600)}\n…` : text;
  } catch {
    return String(value);
  }
}

function PendingMutations() {
  const allPending = useStore((state) => state.pendingMutations);
  const pending = allPending.filter(
    (item) => item.status === 'pending' || item.status === 'applying' || item.status === 'failed',
  );
  const confirmMutation = useStore((state) => state.confirmMutation);
  const cancelMutation = useStore((state) => state.cancelMutation);

  if (pending.length === 0) return null;

  return (
    <div className="space-y-2 border-t border-white/[0.06] bg-amber-400/[0.03] px-3 py-3">
      <div className="flex items-center gap-1.5 px-0.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-300/90">
        <AlertTriangle className="h-3 w-3" />
        Väntar på bekräftelse
      </div>
      {pending.map((item) => {
        const applying = item.status === 'applying';
        const failed = item.status === 'failed';
        return (
          <div
            key={item.id}
            className={`rounded-xl border p-3 animate-fade-up ${
              failed
                ? 'border-rose-400/25 bg-rose-950/30'
                : 'border-amber-400/20 bg-amber-400/[0.06]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-[12px] font-semibold text-amber-100">{item.title}</div>
              <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                {item.affected}
              </span>
            </div>
            <ul className="mt-1.5 max-h-28 space-y-1 overflow-y-auto text-[11px] leading-relaxed text-amber-100/70">
              {item.lines.map((line, index) => (
                <li key={`${item.id}-${index}`} className="flex gap-1.5">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-300/60" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            {item.notes.length > 0 && (
              <div className="mt-1.5 space-y-0.5 text-[10px] text-amber-200/60">
                {item.notes.map((note, index) => (
                  <div key={`${item.id}-note-${index}`}>{note}</div>
                ))}
              </div>
            )}
            {failed && item.error && (
              <div className="mt-1.5 text-[10px] text-rose-300">{item.error}</div>
            )}
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void confirmMutation(item.id)}
                disabled={applying || failed}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-400 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {applying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {applying ? 'Sparar…' : 'Bekräfta'}
              </button>
              <button
                type="button"
                onClick={() => cancelMutation(item.id)}
                disabled={applying}
                className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.07] disabled:opacity-50"
              >
                Avbryt
              </button>
            </div>
          </div>
        );
      })}
      <p className="px-0.5 text-[9px] leading-relaxed text-amber-200/40">
        Inget sparas förrän du bekräftar. Agenten kan inte verkställa ändringar själv.
      </p>
    </div>
  );
}

function ToolCallRow({
  name,
  status,
  input,
  output,
}: {
  name: string;
  status: 'running' | 'done' | 'error';
  input: unknown;
  output?: unknown;
}) {
  return (
    <details className="group rounded-lg border border-white/[0.06] bg-white/[0.025] text-[11px]">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 text-slate-400 transition hover:text-slate-200">
        {status === 'running' ? (
          <Loader2 className="h-3 w-3 animate-spin text-cyan-300" />
        ) : status === 'error' ? (
          <AlertTriangle className="h-3 w-3 text-rose-300" />
        ) : (
          <CheckCircle2 className="h-3 w-3 text-emerald-300" />
        )}
        <Wrench className="h-3 w-3 text-slate-500" />
        <span className="flex-1 truncate">{TOOL_LABELS[name] ?? name}</span>
        <span className="text-[9px] uppercase tracking-wider text-slate-600">
          {status === 'running' ? 'körs' : status === 'error' ? 'fel' : 'klar'}
        </span>
      </summary>
      <div className="space-y-1 border-t border-white/[0.05] px-2 py-1.5">
        <div className="text-[9px] uppercase tracking-wider text-slate-600">Indata</div>
        <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-slate-500">
          {safeJson(input)}
        </pre>
        {output !== undefined && (
          <>
            <div className="pt-1 text-[9px] uppercase tracking-wider text-slate-600">Resultat</div>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-slate-500">
              {safeJson(output)}
            </pre>
          </>
        )}
      </div>
    </details>
  );
}

export function ChatDrawer() {
  const open = useStore((state) => state.chatOpen);
  const toggleChat = useStore((state) => state.toggleChat);
  const messages = useStore((state) => state.chatMessages);
  const busy = useStore((state) => state.chatBusy);
  const draft = useStore((state) => state.chatDraft);
  const setDraft = useStore((state) => state.setChatDraft);
  const send = useStore((state) => state.sendChatMessage);
  const settings = useStore((state) => state.settings);
  const presence = useStore((state) => state.secretPresence);
  const openSettings = useStore((state) => state.openSettings);
  const addToast = useStore((state) => state.addToast);

  const scrollRef = useRef<HTMLDivElement>(null);

  const provider = settings.activeProvider;
  const hasKey = presence[provider];
  const model = settings.models[provider];

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const nearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight < 160;
    if (nearBottom) container.scrollTop = container.scrollHeight;
  }, [messages, busy]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') toggleChat(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, toggleChat]);

  if (!open) return null;

  const submit = () => {
    const value = draft.trim();
    if (!value || busy) return;
    if (!hasKey) {
      openSettings(true);
      addToast('info', 'Lägg till en API-nyckel i Inställningar först.');
      return;
    }
    void send(value);
  };

  const useSuggestion = (prompt: string) => {
    if (!hasKey) {
      setDraft(prompt);
      openSettings(true);
      addToast('info', 'Lägg till en API-nyckel för att använda agenten.');
      return;
    }
    void send(prompt);
  };

  return (
    <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[27rem] flex-col border-l border-white/[0.07] bg-[#080e1b]/97 shadow-2xl shadow-black/50 backdrop-blur-2xl animate-slide-in">
      <header className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-violet-400/25 to-cyan-400/20 text-cyan-200 ring-1 ring-white/10">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="text-[13px] font-semibold text-slate-100">Kalenderagenten</div>
            <button
              type="button"
              onClick={() => openSettings(true)}
              className="text-[10px] text-slate-500 transition hover:text-slate-300"
              title="Byt leverantör eller modell"
            >
              {PROVIDER_LABELS[provider]} · {model}
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => toggleChat(false)}
          className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
          aria-label="Stäng chatten"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <ChatOverview />
        {messages.length === 0 ? (
          <div className="flex h-full flex-col justify-center">
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.025] p-5">
              <div className="mb-1 text-sm font-semibold text-slate-100">
                Fråga om din kalender
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Agenten kan läsa data, hitta luckor, styra tidslinjen och årshjulet samt
                förbereda ändringar. Alla ändringar kräver din bekräftelse.
              </p>
              <div className="mt-4 flex flex-col gap-1.5">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => useSuggestion(suggestion)}
                    className="flex items-center gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 text-left text-[11px] text-slate-400 transition hover:border-cyan-400/20 hover:bg-cyan-400/[0.05] hover:text-slate-200"
                  >
                    <ArrowUp className="h-3 w-3 shrink-0 rotate-45 text-cyan-300/70" />
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={message.role === 'user' ? 'flex flex-col items-end' : 'flex flex-col items-stretch'}
              >
                {message.role === 'user' ? (
                  <div className="max-w-[88%] rounded-2xl rounded-br-md border border-cyan-400/20 bg-cyan-400/[0.12] px-3 py-2 text-[13px] leading-relaxed text-cyan-50">
                    {message.content}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {message.toolCalls.length > 0 && (
                      <div className="space-y-1">
                        {message.toolCalls.map((toolCall) => (
                          <ToolCallRow
                            key={toolCall.toolCallId}
                            name={toolCall.name}
                            status={toolCall.status}
                            input={toolCall.input}
                            output={toolCall.output}
                          />
                        ))}
                      </div>
                    )}
                    {message.content.trim() !== '' && (
                      <div
                        className={`whitespace-pre-wrap text-[13px] leading-relaxed ${
                          message.error ? 'text-rose-200' : 'text-slate-300'
                        }`}
                      >
                        {message.content}
                      </div>
                    )}
                    {message.streaming && message.content.trim() === '' && (
                      <div className="flex items-center gap-1.5 py-1 text-slate-500">
                        <CircleDashed className="h-3.5 w-3.5 animate-spin text-cyan-300" />
                        <span className="text-[11px]">Tänker…</span>
                      </div>
                    )}
                    {message.streaming && message.content.trim() !== '' && (
                      <span className="inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-cyan-300/70 align-middle" />
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <PendingMutations />

      {!hasKey && (
        <div className="border-t border-white/[0.06] bg-amber-400/[0.05] px-4 py-2.5">
          <div className="flex items-start gap-2 text-[11px] leading-relaxed text-amber-100/80">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
            <div>
              Ingen API-nyckel för {PROVIDER_LABELS[provider]}.{' '}
              <button
                type="button"
                onClick={() => openSettings(true)}
                className="font-semibold text-amber-200 underline decoration-amber-300/40 underline-offset-2 hover:text-amber-100"
              >
                Öppna Inställningar
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="border-t border-white/[0.06] p-3">
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] focus-within:border-cyan-400/30">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            rows={2}
            placeholder={hasKey ? 'Fråga om kalendern… (Enter skickar)' : 'Lägg till en API-nyckel först'}
            className="block w-full resize-none bg-transparent px-3 py-2.5 text-[13px] leading-relaxed text-slate-100 outline-none placeholder:text-slate-600"
          />
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2">
            <span className="truncate text-[9px] text-slate-600">
              Nycklar sparas endast i IndexedDB · dry-run krävs för ändringar
            </span>
            <button
              type="button"
              onClick={submit}
              disabled={busy || draft.trim() === '' || !hasKey}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-cyan-400 px-2.5 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              Skicka
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

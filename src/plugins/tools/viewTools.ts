import { z } from 'zod';
import { ViewSpecSchema, type ViewSpec } from '../../domain';
import type { AgentToolPlugin } from './types';

export const setViewTool: AgentToolPlugin<ViewSpec> = {
  name: 'set_view',
  description:
    'Styr den aktiva vyn: årshjulets spår i yttre GoG-bandet (tracks), kalenderläge (columnSpan/columnSpanByZoom, span, unrollStart/unrollEnd, breakAngle/breakAngleByZoom/breakGap, cameraAngleByZoom), datumcellernas färg (wheel.calendar.color), zoom, fokus och vyns datakontext (streams). Varje spår följer Observable Plot:s kanaler mark/x/y/color/facet, plus yTrack, stream, aggregate, yMin/yMax, unit, showLabels och showAxis. color kan även vara en färgskala { type: threshold|linear, domain, range }. transform styr beräknade kurvor: { type: response, halfLife/timeConstant, absorption } och { type: trend, method: linear|polynomial|loess|movingAverage }. Marktyper: line, area, step, point, bar, boxplot, errorbar, band, heatmap, text, interval, rule. tracks ersätter vyns lager, så skicka med alla spår som ska finnas kvar.',
  parameters: ViewSpecSchema,
  promptRules: [
    'Visualisera alltid i årshjulets yttre GoG-band med set_view — rita aldrig grafer som bilder, tabeller eller ASCII i chatten.',
    `wheel.tracks följer Observable Plot:s kanaler: [{ id, mark, x, y, color, facet, stream, yTrack, … }]. mark: line | area | step | point | bar | boxplot | errorbar | band | heatmap | text | interval | rule.`,
    `x är tiden ('start' standard eller 'end'); y är metric i Atom.values (t.ex. 'temp_c'); color är '#hex', en kanal ('stream'/'tags.<namn>'/metric) eller en färgskala { type:'threshold'|'linear', domain, range }; facet ('stream'/'tags.<namn>') ger en rad per grupp från yTrack (0 = innerst).`,
    `Mark-specifika kanaler: y1/y2 för errorbar/band, text för text (fält eller mall med {value}, {stream}, {x}), boxplot använder råvärden och heatmap färgar per värde. aggregate: 'sum'|'mean'|'min'|'max'|'count'|'none'.`,
    `transform: { type:'response', halfLife:'5h', absorption:'15m' } (koffein/CTL/ATL) eller { type:'trend', method:'linear'|'polynomial'|'loess'|'movingAverage' }.`,
    `wheel.calendar styr columnSpan ('7d','24h','45m','30s'), columnSpanByZoom, span ('1y','1w','1d'), unrollStart/unrollEnd, breakAngle/breakAngleByZoom/breakGap, cameraAngleByZoom och datumcellernas färg (wheel.calendar.color, eller null för automatik).`,
    'wheel.tracks ersätter vyns lager — skicka med alla spår som ska finnas kvar. Utelämnade fält behålls.',
  ],
  async execute(spec, ctx) {
    ctx.onViewChange?.(spec);
    return { status: 'updated', applied: spec };
  },
};

const SwitchViewParams = z.object({
  name: z.string().describe('Vyns namn, som i listan över sparade vyer.'),
});

export const switchViewTool: AgentToolPlugin<z.infer<typeof SwitchViewParams>> = {
  name: 'switch_view',
  description:
    'Byter aktiv vy i appen. Använd när användaren vill arbeta i en annan sparad vy.',
  parameters: SwitchViewParams,
  promptRules: [
    'Vyer: appen har flera vyer och din kontext är den aktiva vyn. Bara poster från vyns streams visas (tomt filter = ingen data). Använd set_view med streams för att ändra vyns data, switch_view för att byta vy och create_view för att skapa en ny vy som ärver datan.',
  ],
  async execute({ name }, ctx) {
    if (!ctx.onSwitchView) return { ok: false, error: 'Vybyte är inte tillgängligt.' };
    const switched = ctx.onSwitchView(name);
    return switched
      ? { ok: true, view: name }
      : { ok: false, error: `Ingen vy heter "${name}".` };
  },
};

const CreateViewParams = z.object({
  name: z.string().describe('Namn på den nya vyn, t.ex. "Träning – punkter".'),
});

export const createViewTool: AgentToolPlugin<z.infer<typeof CreateViewParams>> = {
  name: 'create_view',
  description:
    'Skapar en ny vy som ärver den aktiva vyns data (streams) och inställningar, och gör den aktiv. Använd för att visa samma data på ett annat sätt, och ställ sedan in presentationen med set_view.',
  parameters: CreateViewParams,
  async execute({ name }, ctx) {
    if (!ctx.onCreateView) return { ok: false, error: 'Vyhantering är inte tillgänglig.' };
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: 'Vyn behöver ett namn.' };
    ctx.onCreateView(trimmed);
    return {
      ok: true,
      view: trimmed,
      instruction:
        'Vyn är aktiv och ärver datan. Använd set_view för att ställa in lager, kalenderläge, zoom och graf.',
    };
  },
};

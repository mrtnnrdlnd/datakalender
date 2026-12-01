import { CalendarSpec, GogLayer } from '../../core/schema';
import { getBendingGeometry, projectPoint, viewCenterX, WheelCamera } from '../projection';
import { CellLabel, drawCellLabels, drawCurvedText } from './canvasText';
import { traceRoundedCell } from './cells';
import { MONTHS_SV, computeWheelLabelLayout, isoWeekNumber } from './labels';
import { drawLegends, LegendSpec } from './legends';
import { renderGogLayers } from './renderGog';
import { startOfColumnUtc } from './time';
import type { RenderedHitBox } from './types';
import type { WheelData } from './wheelData';

export interface RenderWheelOptions {
  ctx: CanvasRenderingContext2D;
  data: WheelData;
  layers: GogLayer[];
  calendar: CalendarSpec;
  centerTime: number;
  width: number;
  height: number;
  camera: WheelCamera;
  selectedAtomId: string | null;
}

export function renderBendingWheel(opts: RenderWheelOptions): RenderedHitBox[] {
  const { ctx, data, layers, calendar, centerTime, width, height, camera, selectedAtomId } = opts;
  const hitBoxes: RenderedHitBox[] = [];

  ctx.clearRect(0, 0, width, height);

  const geom = getBendingGeometry(width, height, camera, calendar);
  const { calThickness, plotThickness, curvature, columnMs, cellMs, rings, columnWidth } = geom;
  const ringStep = calThickness / rings;
  const legends: LegendSpec[] = [];

  // Kameran sitter på vald vinkel runt hjulet: kalenderbandets mitt flyttas
  // till kamerans sida och hela vyn roterar, så veckorna pekar i hjulets
  // tangentriktning (90° = nedåt).
  ctx.save();
  if (geom.cameraRotation !== 0) {
    ctx.translate(geom.viewAnchor.sx, geom.viewAnchor.sy);
    ctx.rotate(geom.cameraRotation);
    ctx.translate(-geom.viewCenter.sx, -geom.viewCenter.sy);
  }

  // Färger och träffytor utgår från alla aktiviteter (förberäknat per dataändring)
  const colorAtomsByCell = data.cellAtoms;
  const cellColors = data.cellColors;

  // Kameravinkeln panorerar också tiden: celler och spår hämtas kring vyens mitt.
  const viewCenter = viewCenterX(geom);
  const viewCenterTime = centerTime + (viewCenter / columnWidth) * columnMs;
  const centerColumnMs = startOfColumnUtc(viewCenterTime, calendar.columnUnit);
  const maxHalfColumns = Math.floor(geom.columnsAround / 2);
  const halfColumns =
    curvature > 0.85
      ? maxHalfColumns
      : Math.min(maxHalfColumns, Math.ceil(width / columnWidth / 2) + 3);
  const nowMs = Date.now();
  const todayKey = String(Math.floor(nowMs / cellMs));
  const todayColumnMs = startOfColumnUtc(nowMs, calendar.columnUnit);
  const todayRingIndex = Math.min(
    rings - 1,
    Math.max(0, Math.floor((nowMs - todayColumnMs) / cellMs))
  );

  // 1. Koncentriskt/horisontellt rutnät i den gemensamma grafytaan
  ctx.save();
  ctx.strokeStyle = 'rgba(160, 160, 165, 0.12)';
  ctx.lineWidth = 1;
  const gridRings = 4;
  for (let g = 1; g <= gridRings; g++) {
    const gy = calThickness + (plotThickness / gridRings) * g;
    if (!geom.isPolar) {
      ctx.beginPath();
      ctx.moveTo(0, geom.Yc - gy);
      ctx.lineTo(width, geom.Yc - gy);
      ctx.stroke();
    } else {
      const halfArc = Math.PI * curvature;
      ctx.beginPath();
      ctx.arc(
        geom.cx,
        geom.cy,
        geom.R + gy,
        -Math.PI / 2 + geom.rotation - halfArc,
        -Math.PI / 2 + geom.rotation + halfArc
      );
      ctx.stroke();
    }
  }

  // 2. Tidskolumner × ringar med rundade datumceller och luftmellanrum
  // Jämnt mellanrum runt varje ruta ger kvadratiska celler som ligger tätt
  const gapX = Math.min(2.5, columnWidth * 0.08);
  const gapY = Math.min(2.5, ringStep * 0.08);
  const cellWidth = Math.max(0.01, columnWidth - gapX);
  const cellHeight = Math.max(0.01, ringStep - gapY);
  const cellCornerRadius = Math.max(
    0,
    Math.min(7, Math.min(cellWidth, cellHeight) * 0.28)
  );
  const fontSize = Math.max(6, Math.min(13, Math.min(cellWidth, cellHeight) * 0.5));
  // Vid årsöversikt kan tim-/dygnsceller bli mindre än en bildpunkt: rita då
  // kalenderbandet som en sammanhängande ring istället för tusentals osynliga rutor.
  const drawCells = Math.min(cellWidth, cellHeight) >= 0.75;

  if (!drawCells) {
    ctx.save();
    ctx.strokeStyle = 'rgba(10, 10, 11, 0.82)';
    ctx.lineWidth = Math.max(2, calThickness);
    if (geom.isPolar) {
      const halfArc = Math.PI * curvature;
      ctx.beginPath();
      ctx.arc(
        geom.cx,
        geom.cy,
        geom.R + calThickness * 0.5,
        -Math.PI / 2 + geom.rotation - halfArc,
        -Math.PI / 2 + geom.rotation + halfArc
      );
    } else {
      const y = geom.Yc - calThickness * 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Etiketterna innanför bandet har kortare båge ju djupare de sitter, så smala
  // kolumner gör veckosiffror och månadsnamn oläsliga. Layouten avgör om
  // veckosiffrorna får plats och hur långt månadsnamnen behöver flyttas ut.
  const labels = computeWheelLabelLayout({
    columnWidth,
    radius: geom.R,
    zoom: camera.zoom,
    weekNumberSpanColumns:
      calendar.columnUnit === 'week' ? 1 : calendar.columnUnit === 'day' ? 7 : 7 * 24,
    measure: (text, fontPx) => {
      ctx.font = `600 ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
      return ctx.measureText(text).width;
    }
  });

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let c = -halfColumns; c < halfColumns; c++) {
    const columnStartMs = centerColumnMs + c * columnMs;
    const x0 = ((columnStartMs - centerTime) / columnMs) * columnWidth;
    const x1 = x0 + columnWidth;
    const xMid = (x0 + x1) * 0.5;
    const columnDate = new Date(columnStartMs);
    const columnWeekday = (columnDate.getUTCDay() + 6) % 7;
    const showWeekNumber =
      calendar.columnUnit === 'week' ||
      (columnWeekday === 0 &&
        (calendar.columnUnit !== 'hour' || columnDate.getUTCHours() === 0));

    if (showWeekNumber && labels.weekAlpha > 0.02) {
      ctx.font = `600 ${labels.weekFont}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(161, 161, 170, 0.75)';
      ctx.globalAlpha = labels.weekAlpha;
      drawCurvedText(ctx, String(isoWeekNumber(columnStartMs)), xMid, labels.weekY, geom);
      ctx.globalAlpha = 1;
    }

    if (Math.abs(c) % 2 === 0) {
      const p0 = projectPoint(x0, calThickness, geom);
      const p1 = projectPoint(x0, calThickness + plotThickness, geom);
      ctx.strokeStyle = 'rgba(160, 160, 165, 0.10)';
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(160, 160, 165, 0.16)';
    ctx.lineWidth = 0.85;

    const cellLabels: CellLabel[] = [];

    for (let ringIndex = 0; ringIndex < rings; ringIndex++) {
      const ring = rings - 1 - ringIndex;
      const cellStartMs = columnStartMs + ringIndex * cellMs;
      const cellDate = new Date(cellStartMs);
      const cellKey = String(Math.floor(cellStartMs / cellMs));
      const cellAtoms = colorAtomsByCell.get(cellKey) ?? [];

      const yMid = (ring + 0.5) * ringStep;
      const cxMid = xMid;
      const y0 = yMid - cellHeight * 0.5;
      const y1 = yMid + cellHeight * 0.5;
      const cx0 = cxMid - cellWidth * 0.5;
      const cx1 = cxMid + cellWidth * 0.5;

      const isToday = cellKey === todayKey;
      const hasEvents = cellAtoms.length > 0;
      const isSelected = cellAtoms.some((a) => a.id === selectedAtomId);
      const cellColor = cellColors.get(cellKey);

      let cellFill = 'rgba(24, 24, 27, 0.9)';
      let cellText = 'rgba(161, 161, 170, 0.7)';
      if (calendar.columnUnit === 'week' && ringIndex === 6) {
        cellText = 'rgba(248, 113, 113, 0.88)';
      }

      if (isToday) {
        cellFill = '#fafafa';
        cellText = '#09090b';
      } else if (isSelected) {
        cellFill = '#bae6fd';
        cellText = '#09090b';
      } else if (hasEvents && cellColor) {
        cellFill = cellColor.color;
        cellText = cellColor.textColor;
      }

      ctx.fillStyle = cellFill;

      if (drawCells) {
        traceRoundedCell(ctx, cx0, cx1, y0, y1, cellCornerRadius, geom);
        ctx.fill();
        ctx.stroke();
      }

      if (drawCells && Math.min(cellWidth, cellHeight) >= 6) {
        const text =
          calendar.columnUnit === 'hour'
            ? String(cellDate.getUTCHours()).padStart(2, '0')
            : String(cellDate.getUTCDate());

        cellLabels.push({
          text,
          y: yMid,
          color: cellText,
          bold: isToday || hasEvents,
        });
      }

      // Månadsetikett innanför/under kalenderbandet (årtal visas stabilt i toppanelen)
      const isMonthStart =
        cellDate.getUTCDate() === 1 &&
        (calendar.columnUnit !== 'hour' || cellDate.getUTCHours() === 0);
      if (isMonthStart) {
        const m = cellDate.getUTCMonth();
        ctx.font = `600 ${labels.monthFont}px ui-sans-serif, system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(212, 212, 216, 0.82)';
        drawCurvedText(ctx, MONTHS_SV[m], xMid, labels.monthY, geom);

        if (m === 0) {
          const yearFont = Math.max(9, Math.min(14, 10 * Math.sqrt(camera.zoom)));
          ctx.font = `700 ${yearFont}px ui-sans-serif, system-ui, sans-serif`;
          ctx.fillStyle = 'rgba(228, 228, 231, 0.9)';
          drawCurvedText(
            ctx,
            String(cellDate.getUTCFullYear()),
            xMid,
            labels.yearY,
            geom
          );
        }
      }

      // Alla synliga celler är klickbara: en tom cell öppnar snabbregistrering
      // och en cell med poster väljer posten.
      if (drawCells) {
        hitBoxes.push({
          atom: cellAtoms[0] ?? null,
          atoms: cellAtoms,
          cellStartMs,
          cellEndMs: cellStartMs + cellMs,
          x0: cx0,
          x1: cx1,
          y0,
          y1,
        });
      }
    }

    drawCellLabels(ctx, cellLabels, xMid, geom, fontSize);
  }

  hitBoxes.push(
    ...renderGogLayers({
      ctx,
      data,
      layers,
      geom,
      centerTime,
      centerColumnMs,
      viewCenterTime,
      halfColumns,
      legendSink: legends,
    })
  );

  // 4. Streckad cyan-markör för aktuell tid. Bara när "nu" ligger i det spann
  // hjulet visar: annars viker vinkeln runt cirkeln och markören hamnar på måfå
  // — syns tydligast när hjulet är roterat till ett annat år.
  const todayX =
    ((todayColumnMs - centerTime) / columnMs) * columnWidth +
    ((todayRingIndex + 0.5) / rings) * calThickness;
  const nowInView = Math.abs(todayX - viewCenter) <= halfColumns * columnWidth;

  if (nowInView) {
    // Börja strax utanför månadsnamnen så att markören inte skär genom dem när
    // de flyttat ut mot bandet.
    const cursorInnerY = Math.max(-20, labels.monthY + labels.monthFont * 0.5 + 2);
    const cursorInner = projectPoint(todayX, cursorInnerY, geom);
    const cursorOuter = projectPoint(todayX, calThickness + plotThickness, geom);

    ctx.save();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.75)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cursorInner.sx, cursorInner.sy);
    ctx.lineTo(cursorOuter.sx, cursorOuter.sy);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
  ctx.restore();
  drawLegends(ctx, legends);
  return hitBoxes;
}

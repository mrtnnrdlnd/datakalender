import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export type DrawerSide = 'left' | 'right';

export interface SwipeEvaluation {
  /** Förskjutning i pixlar i stängningsriktningen (0 = helt öppen). */
  offsetPx: number;
  shouldClose: boolean;
}

const DRAG_LOCK_PX = 8;
const DISMISS_RATIO = 0.28;
const DISMISS_MIN_PX = 84;
const DISMISS_VELOCITY_PX_PER_MS = 0.45;
const TRANSITION_MS = 220;
const INTERACTIVE_DRAG_IGNORE = 'input, textarea, select, option';

/** Beräknar låst förskjutning längs stängningsriktningen och om svepet ska stänga panelen. */
export function evaluateDrawerSwipe(
  side: DrawerSide,
  deltaX: number,
  width: number,
  velocityPxPerMs: number
): SwipeEvaluation {
  const rawOffset = side === 'left' ? Math.min(0, deltaX) : Math.max(0, deltaX);
  const absOffset = Math.abs(rawOffset);
  const directionalVelocity = side === 'left' ? -velocityPxPerMs : velocityPxPerMs;
  const distanceThreshold = Math.min(DISMISS_MIN_PX, Math.max(48, width * DISMISS_RATIO));
  const shouldClose =
    absOffset >= Math.max(distanceThreshold, width * DISMISS_RATIO) ||
    (absOffset >= 24 && directionalVelocity >= DISMISS_VELOCITY_PX_PER_MS);

  return { offsetPx: rawOffset, shouldClose };
}

export interface SideDrawerProps {
  open: boolean;
  side: DrawerSide;
  title: string;
  icon: React.ReactNode;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Gemensam sidopanel för Vyer och Inställningar: öppnas från vänster eller höger,
 * följer fingret/pekaren 1:1 när man sveper bort den och stängs på backdrop eller Escape.
 */
export const SideDrawer: React.FC<SideDrawerProps> = ({
  open,
  side,
  title,
  icon,
  onClose,
  footer,
  children,
}) => {
  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const panelRef = useRef<HTMLElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragState = useRef<{
    active: boolean;
    locked: 'horizontal' | 'vertical' | null;
    pointerId: number | null;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    velocity: number;
  }>({
    active: false,
    locked: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
  });

  // Hantera mount/unmount så att både öppning och stängning animeras mjukt.
  useEffect(() => {
    if (open) {
      setRendered(true);
      setDragOffset(0);
      setDragging(false);
      let frame2 = 0;
      const frame1 = requestAnimationFrame(() => {
        frame2 = requestAnimationFrame(() => setEntered(true));
      });
      return () => {
        cancelAnimationFrame(frame1);
        cancelAnimationFrame(frame2);
      };
    }

    setEntered(false);
    setDragging(false);
    setDragOffset(0);
    const timer = window.setTimeout(() => setRendered(false), TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Escape stänger panelen.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Icke-passiva touch-lyssnare för att svepa bort panelen utan att webbläsaren tar över gesten.
  useEffect(() => {
    const container = containerRef.current;
    if (!rendered || !container) return;

    const beginDrag = (x: number, y: number, target: EventTarget | null) => {
      if (target instanceof Element && target.closest(INTERACTIVE_DRAG_IGNORE)) {
        dragState.current.active = false;
        return;
      }
      const now = performance.now();
      dragState.current = {
        active: true,
        locked: null,
        pointerId: null,
        startX: x,
        startY: y,
        lastX: x,
        lastTime: now,
        velocity: 0,
      };
    };

    const moveDrag = (x: number, y: number, preventDefault: () => void) => {
      const state = dragState.current;
      if (!state.active) return;

      const dx = x - state.startX;
      const dy = y - state.startY;

      if (state.locked === null) {
        if (Math.abs(dx) < DRAG_LOCK_PX && Math.abs(dy) < DRAG_LOCK_PX) return;
        const movingDismissWay = side === 'left' ? dx < 0 : dx > 0;
        if (Math.abs(dx) > Math.abs(dy) * 1.1 && movingDismissWay) {
          state.locked = 'horizontal';
          setDragging(true);
        } else {
          state.locked = 'vertical';
          state.active = false;
          return;
        }
      }

      if (state.locked === 'horizontal') {
        preventDefault();
        const now = performance.now();
        const dt = Math.max(1, now - state.lastTime);
        state.velocity = (x - state.lastX) / dt;
        state.lastX = x;
        state.lastTime = now;

        const width = panelRef.current?.offsetWidth ?? 360;
        const { offsetPx } = evaluateDrawerSwipe(side, dx, width, state.velocity);
        setDragOffset(offsetPx);
      }
    };

    const finishDrag = () => {
      const state = dragState.current;
      if (!state.active) return;
      const wasHorizontal = state.locked === 'horizontal';
      const dx = state.lastX - state.startX;
      const velocity = state.velocity;
      state.active = false;
      state.locked = null;
      setDragging(false);

      if (!wasHorizontal) return;
      const width = panelRef.current?.offsetWidth ?? 360;
      const { shouldClose } = evaluateDrawerSwipe(side, dx, width, velocity);
      if (shouldClose) {
        onClose();
      } else {
        setDragOffset(0);
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      beginDrag(touch.clientX, touch.clientY, event.target);
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      moveDrag(touch.clientX, touch.clientY, () => {
        if (event.cancelable) event.preventDefault();
      });
    };

    const onTouchEnd = () => finishDrag();

    // Även mus/penna-drag i stängningsriktningen (på desktop eller stylus).
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.button !== 0) return;
      beginDrag(event.clientX, event.clientY, event.target);
      if (dragState.current.active) {
        dragState.current.pointerId = event.pointerId;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || dragState.current.pointerId !== event.pointerId) return;
      moveDrag(event.clientX, event.clientY, () => {
        event.preventDefault();
      });
    };

    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || dragState.current.pointerId !== event.pointerId) return;
      dragState.current.pointerId = null;
      finishDrag();
    };

    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true });
    container.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    return () => {
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchEnd);
      container.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [rendered, side, onClose]);

  if (!rendered) return null;

  const panelWidth = panelRef.current?.offsetWidth ?? 360;
  const dragProgress = Math.min(1, Math.abs(dragOffset) / Math.max(1, panelWidth));
  const scrimOpacity = entered ? Math.max(0, 1 - dragProgress * 0.85) : 0;

  const closedTransform = side === 'left' ? 'translate3d(-100%, 0, 0)' : 'translate3d(100%, 0, 0)';
  const transform = !entered
    ? closedTransform
    : dragOffset !== 0
      ? `translate3d(${dragOffset}px, 0, 0)`
      : 'translate3d(0, 0, 0)';

  const sidePositionClass =
    side === 'left' ? 'left-0 border-r border-zinc-800' : 'right-0 border-l border-zinc-800';
  const safeSidePadding =
    side === 'left'
      ? { paddingLeft: 'env(safe-area-inset-left, 0px)' }
      : { paddingRight: 'env(safe-area-inset-right, 0px)' };

  return (
    <div ref={containerRef} className="fixed inset-0 z-50 touch-pan-y">
      <div
        role="presentation"
        onClick={onClose}
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm ${
          dragging ? '' : 'transition-opacity duration-200 ease-out'
        }`}
        style={{ opacity: scrimOpacity }}
      />

      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`absolute inset-y-0 flex w-[min(23rem,92vw)] flex-col bg-zinc-950 shadow-2xl overscroll-contain ${sidePositionClass} ${
          dragging ? '' : 'transition-transform duration-200 ease-out'
        }`}
        style={{
          transform,
          paddingTop: 'env(safe-area-inset-top, 0px)',
          ...safeSidePadding,
        }}
      >
        {/* Diskret svep-indikator på panelens fria kant. */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 h-10 w-1 rounded-full bg-zinc-700/60 ${
            side === 'left' ? 'right-1.5' : 'left-1.5'
          }`}
        />

        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2">
            {icon}
            <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            title="Stäng"
            aria-label="Stäng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-3"
          style={{
            paddingBottom: footer ? '1rem' : 'calc(env(safe-area-inset-bottom, 0px) + 1rem)',
          }}
        >
          {children}
        </div>

        {footer && (
          <div
            className="border-t border-zinc-800 bg-zinc-950/95 px-4 py-3"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.75rem)' }}
          >
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
};

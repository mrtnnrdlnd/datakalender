import { useEffect } from 'react';

const EDGE_GUARD_PX = 24;
const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label';

function canScrollHorizontally(target: EventTarget | null, deltaX: number): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.documentElement) {
    if (node.scrollWidth > node.clientWidth + 1) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        if (deltaX < 0 && node.scrollLeft > 0) return true;
        if (deltaX > 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Inaktiverar webbläsarens standardgester för bakåt/framåt (kantsvep på mobil/iOS Safari
 * samt horisontell tvåfingerssvep på styrplatta) utan att störa vertikal skroll eller knappar.
 */
export function useDisableHistorySwipe(): void {
  useEffect(() => {
    let startX = 0;
    let startY = 0;
    let trackingTouch = false;

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        trackingTouch = false;
        return;
      }
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      trackingTouch = true;

      const nearEdge =
        touch.clientX <= EDGE_GUARD_PX || touch.clientX >= window.innerWidth - EDGE_GUARD_PX;
      const isInteractive =
        event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR) !== null;

      // På iOS Safari måste kantsvep stoppas redan i touchstart (annars tar Safari över gesten).
      if (nearEdge && !isInteractive && event.cancelable) {
        event.preventDefault();
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!trackingTouch || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 6) {
        if (!canScrollHorizontally(event.target, -dx) && event.cancelable) {
          event.preventDefault();
        }
      }
    };

    const onTouchEnd = () => {
      trackingTouch = false;
    };

    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || Math.abs(event.deltaX) === 0) {
        return;
      }
      if (!canScrollHorizontally(event.target, event.deltaX) && event.cancelable) {
        event.preventDefault();
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);
}

import { describe, expect, it } from 'vitest';
import { evaluateDrawerSwipe } from '../SideDrawer';

describe('evaluateDrawerSwipe', () => {
  it('tillåter enbart stängningsriktningen för vänster- och högerpaneler', () => {
    // Vänsterpanel: svep åt höger (positivt) kläms till 0, svep åt vänster (negativt) följer med.
    expect(evaluateDrawerSwipe('left', 60, 360, 0.2)).toEqual({ offsetPx: 0, shouldClose: false });
    expect(evaluateDrawerSwipe('left', -50, 360, -0.1)).toEqual({
      offsetPx: -50,
      shouldClose: false,
    });

    // Högerpanel: svep åt vänster (negativt) kläms till 0, svep åt höger (positivt) följer med.
    expect(evaluateDrawerSwipe('right', -60, 360, -0.2)).toEqual({
      offsetPx: 0,
      shouldClose: false,
    });
    expect(evaluateDrawerSwipe('right', 50, 360, 0.1)).toEqual({
      offsetPx: 50,
      shouldClose: false,
    });
  });

  it('stänger panelen vid tillräcklig distans eller snabbt svep', () => {
    expect(evaluateDrawerSwipe('left', -120, 360, -0.1).shouldClose).toBe(true);
    expect(evaluateDrawerSwipe('right', 120, 360, 0.1).shouldClose).toBe(true);

    // Kort men snabbt svep ska också stänga.
    expect(evaluateDrawerSwipe('left', -36, 360, -0.6).shouldClose).toBe(true);
    expect(evaluateDrawerSwipe('right', 36, 360, 0.6).shouldClose).toBe(true);
  });
});

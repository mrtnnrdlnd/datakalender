import { describe, expect, it, vi } from 'vitest';
import { createViewportStore } from '../viewportStore';

describe('viewportStore (60fps-kanal utanför React)', () => {
  it('notifierar lyssnare enbart vid verkliga ändringar och slår ihop patchar atomärt', () => {
    const store = createViewportStore({
      centerTime: 1000,
      camera: { zoom: 1 },
      isMoving: false,
    });

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    // No-op uppdateringar ska inte trigga lyssnare.
    store.setCenterTime(1000);
    store.setCamera({ zoom: 1 });
    store.setMoving(false);
    expect(listener).not.toHaveBeenCalled();

    // En atomär patch triggar en enda notifiering.
    store.patch({ centerTime: 2500, camera: { zoom: 2.2 }, isMoving: true });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({
      centerTime: 2500,
      camera: { zoom: 2.2 },
      isMoving: true,
    });

    unsubscribe();
    store.setCenterTime(3000);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

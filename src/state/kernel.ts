import { getAppKernel } from '../bootstrap/createBrowserKernel';
import type { AppKernel } from '../application/kernel';

/**
 * Tillståndslagrets fasad till applikationskärnan.
 * UI-komponenter hämtar tjänster härifrån i stället för att importera adaptrar eller core-I/O direkt.
 */
export function useKernel(): AppKernel {
  return getAppKernel();
}

export { getAppKernel };

import { getAppKernel } from '../bootstrap/createBrowserKernel';

export const demoAtomCount = (): Promise<number> => getAppKernel().atoms.demoAtomCount();
export const deleteDemoAtoms = (): Promise<number> => getAppKernel().atoms.deleteDemoAtoms();

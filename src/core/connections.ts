import { getAppKernel } from '../bootstrap/createBrowserKernel';
import type { DataConnection, SaveConnectionInput } from '../domain';

export {
  slugifyConnectionId,
  type ConnectionRefreshSummary,
  type ConnectionRunResult,
} from '../application/connectionService';

export const getConnections = (): Promise<DataConnection[]> => getAppKernel().connections.list();
export const upsertConnection = (input: SaveConnectionInput): Promise<DataConnection> =>
  getAppKernel().connections.upsert(input);
export const deleteConnection = (id: string): Promise<boolean> =>
  getAppKernel().connections.delete(id);
export const setConnectionEnabled = (id: string, enabled: boolean): Promise<void> =>
  getAppKernel().connections.setEnabled(id, enabled);
export const runConnection = (connection: DataConnection, limit = 1000) =>
  getAppKernel().connections.run(connection, limit);
export const refreshDueConnections = (now: number = Date.now()) =>
  getAppKernel().connections.refreshDue(now);

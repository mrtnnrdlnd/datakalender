import type { Atom, ConnectionKind, DataConnection } from '../../domain';
import type { HttpClientPort } from '../../ports';

export interface ConnectorLoadContext {
  http: HttpClientPort;
  limit: number;
  nowIso: string;
}

export type ConnectorLoadResult =
  | { ok: true; atoms: Atom[]; truncated?: boolean }
  | { ok: false; message: string };

/** Kontrakt för en datakopplings-plugin (t.ex. JSON-API, ICS-kalender, framtida CSV/RSS). */
export interface ConnectorPlugin {
  readonly kind: ConnectionKind;
  readonly label: string;
  /** Kort bruksanvisning som injiceras i agentens systemprompt. */
  readonly promptGuide: string;
  load(connection: DataConnection, ctx: ConnectorLoadContext): Promise<ConnectorLoadResult>;
}

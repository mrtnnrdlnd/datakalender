import type { FetchUrlInput } from '../domain';

/** Sammanfattning av ett API-svar, nedkortad så att den ryms i en LLM-kontext. */
export interface PayloadSummary {
  format: 'json' | 'text';
  total?: number;
  preview?: unknown;
  truncated?: boolean;
  text?: string;
  error?: string;
  keys?: string[];
}

export type ExternalDataResult =
  | ({ ok: true; status: number; url: string; contentType: string } & PayloadSummary)
  | { ok: false; status?: number; url: string; error: string; hint?: string };

export type TextFetchResult =
  | { ok: true; status: number; url: string; contentType: string; text: string }
  | { ok: false; status?: number; url: string; error: string; hint?: string };

/** HTTP-klient för externa API:er och kalenderprenumerationer. */
export interface HttpClientPort {
  fetchJson(input: FetchUrlInput): Promise<ExternalDataResult>;
  fetchText(input: { url: string; headers?: Record<string, string> }): Promise<TextFetchResult>;
}

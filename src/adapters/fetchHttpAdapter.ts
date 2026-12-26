import type { HttpClientPort } from '../ports';
import { fetchExternalData, fetchExternalText } from '../core/externalData';

export function createFetchHttpAdapter(): HttpClientPort {
  return {
    fetchJson: (input) => fetchExternalData(input),
    fetchText: (input) => fetchExternalText(input),
  };
}

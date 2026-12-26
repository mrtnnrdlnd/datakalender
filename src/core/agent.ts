import type { CoreMessage } from 'ai';
import { getAppKernel } from '../bootstrap/createBrowserKernel';
import type { AgentTurnOptions, AgentViewContext } from '../application/agentService';

export type { AgentTurnOptions, AgentViewContext };

export function runAgentTurn(messages: CoreMessage[], options: AgentTurnOptions = {}) {
  return getAppKernel().agent.runTurn(messages, options);
}

import { registerAgentRunnerSettings } from '../sections/agent-runner/index.js';
import type { Registration } from './context.js';

/** The agent runner's settings keys. */
export const agentRunnerSettings: Registration = (ctx) => {
  registerAgentRunnerSettings(ctx.settingKeys);
};

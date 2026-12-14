import { createAgent, createConsoleTelemetry, PostgrestKnowledgeRepository, type Agent } from '@keight/agent';
import { secrets } from './secrets';

// The one agent instance of this worker. Null when no LLM key is configured:
// generation runs then fail with a clear error and the knowledge librarian
// is skipped, as before the agent module existed.
export const agent: Agent | null = secrets.llm.apiKey
  ? createAgent(
      { llm: secrets.llm },
      {
        knowledge: new PostgrestKnowledgeRepository({
          supabaseUrl: secrets.supabaseUrl,
          serviceRoleKey: secrets.supabaseServiceRoleKey,
        }),
        // One JSON line per span in the Fly logs (timings, tokens, outcomes;
        // never prompts or code). Swap for Laminar once that adapter exists.
        telemetry: createConsoleTelemetry(),
      },
    )
  : null;

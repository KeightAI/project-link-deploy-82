import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import type { RepoAnalysis, RequiredPackages } from '@/types/chat';
import { edgeFunctionErrorMessage } from './awsConnections';

// Chat generations run on the worker (agent/): start-agent-run queues one,
// and the agent_runs row carries its progress and result. Shapes mirror
// agent/src/types.ts.

export type AgentProgressEvent = { at: string } & (
  | { type: 'generating'; attempt: number }
  | { type: 'checking'; attempt: number }
  | { type: 'waiting_for_capacity'; attempt: number }
  | { type: 'check_failed'; attempt: number; stage: 'parse' | 'static' | 'validator'; error: string }
);

export interface AgentRunResult {
  message: string;
  sstConfig: string;
  suggestedChanges: string;
  requiredPackages: RequiredPackages;
  validation: {
    status: 'passed' | 'failed' | 'skipped';
    attempts: number;
    lastError?: string;
  };
}

export interface StartGenerationRequest {
  conversationHistory: { role: string; content: string }[];
  userMessage: string;
  selectedServices: string[];
  repo: { name: string; url: string; branch?: string };
  repoAnalysis: RepoAnalysis | null;
}

interface AgentRunRow {
  status: 'pending' | 'running' | 'completed' | 'failed';
  progress: AgentProgressEvent[] | null;
  result: AgentRunResult | null;
  error: string | null;
}

const POLL_INTERVAL_MS = 2000;
// A run is up to 3 generations plus 3 validations, and can queue behind a
// deploy for the validation step.
const SLOW_AFTER_MS = 3 * 60 * 1000;
const GIVE_UP_AFTER_MS = 20 * 60 * 1000;

// agent_runs is missing from the generated Supabase types until the
// migration is applied and types.ts regenerated (AGENTS.md). Drop this
// cast then.
const agentRuns = () => (supabase as unknown as SupabaseClient).from('agent_runs');

export async function startGeneration(request: StartGenerationRequest): Promise<string> {
  const { data, error } = await supabase.functions.invoke('start-agent-run', { body: request });
  if (error) throw new Error(await edgeFunctionErrorMessage(error));
  if (!data?.runId) throw new Error('Could not start the generation. Please try again.');
  return data.runId as string;
}

export interface WaitOptions {
  // Called with progress events not seen before, in order.
  onProgress: (events: AgentProgressEvent[]) => void;
  // Called once if the run takes unusually long; polling continues.
  onSlow?: () => void;
}

// Polls until the run finishes. Resolves with the result (whose validation
// may still be 'failed'), or rejects with the run's user-facing error.
export async function waitForRun(runId: string, { onProgress, onSlow }: WaitOptions): Promise<AgentRunResult> {
  const started = Date.now();
  let seen = 0;
  let warnedSlow = false;

  while (Date.now() - started < GIVE_UP_AFTER_MS) {
    const { data, error } = await agentRuns()
      .select('status, progress, result, error')
      .eq('id', runId)
      .single<AgentRunRow>();
    if (error) throw new Error(`Could not read generation status: ${error.message}`);

    const progress = data.progress ?? [];
    if (progress.length > seen) {
      onProgress(progress.slice(seen));
      seen = progress.length;
    }

    if (data.status === 'completed' && data.result) return data.result;
    if (data.status === 'failed') throw new Error(data.error || 'Generation failed. Please try again.');

    if (!warnedSlow && Date.now() - started > SLOW_AFTER_MS) {
      warnedSlow = true;
      onSlow?.();
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new Error('Generation is taking much longer than expected. Please try again later.');
}

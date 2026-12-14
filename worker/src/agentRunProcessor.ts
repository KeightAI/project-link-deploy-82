import type { SupabaseClient } from '@supabase/supabase-js';
import {
  GenerationFailedError,
  LlmError,
  type Agent,
  type GenerationRequest,
  type RunProgressEvent,
} from '@keight/agent';
import { createWorkspaceValidator } from './configValidator';
import type { DeploymentProcessor } from './deploymentProcessor';

// Runs queued agent_runs rows (created by the start-agent-run edge
// function) through the agent, and keeps the row's status and progress
// current so the wizard can poll it.

export interface AgentRunRow {
  id: string;
  user_id: string;
  kind: 'generate';
  status: 'pending' | 'running' | 'completed' | 'failed';
  input: GenerationRequest;
}

type ProgressEntry = RunProgressEvent & { at: string };

const UNAVAILABLE_MESSAGE = 'The AI engine is unavailable right now. Please try again in a minute.';
const GENERIC_MESSAGE = 'Something went wrong while generating your infrastructure. Please try again.';
const RESTARTED_MESSAGE = 'The worker restarted while this was running. Please try again.';

export class AgentRunProcessor {
  constructor(
    private readonly supabase: SupabaseClient,
    private readonly agent: Agent | null,
    private readonly deployments: DeploymentProcessor,
  ) {}

  // Takes the oldest pending run, or returns null. The conditional update is
  // an atomic claim, so a run is never processed twice even if the
  // single-instance assumption is ever broken.
  async claimNext(): Promise<AgentRunRow | null> {
    const { data: next, error } = await this.supabase
      .from('agent_runs')
      .select('id')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (error) throw new Error(`Could not read agent_runs: ${error.message}`);
    if (!next) return null;

    const { data: claimed, error: claimError } = await this.supabase
      .from('agent_runs')
      .update({ status: 'running', started_at: new Date().toISOString() })
      .eq('id', next.id)
      .eq('status', 'pending')
      .select('id, user_id, kind, status, input')
      .maybeSingle<AgentRunRow>();
    if (claimError) throw new Error(`Could not claim agent run ${next.id}: ${claimError.message}`);
    return claimed;
  }

  async process(run: AgentRunRow): Promise<void> {
    const progress = new ProgressWriter(this.supabase, run.id);
    try {
      if (!this.agent) throw new Error('No LLM API key configured on the worker');

      const { input } = run;
      // Without a clone URL there is nothing to type-check against; the
      // agent still runs its static checks and marks the result 'skipped'.
      const validator = input.repo.url
        ? createWorkspaceValidator(this.supabase, this.deployments, {
            userId: run.user_id,
            repoUrl: input.repo.url,
            branch: input.repo.branch || 'main',
          })
        : undefined;

      const result = await this.agent.runGeneration(input, {
        validator,
        runId: run.id,
        onProgress: (event) => progress.add(event),
      });

      await progress.flush();
      await this.finish(run.id, { status: 'completed', result });
    } catch (error) {
      console.error(`Agent run ${run.id} failed:`, error);
      await progress.flush();
      await this.finish(run.id, { status: 'failed', error: userFacingMessage(error) });
    }
  }

  // The worker is a single instance, so on startup anything still marked
  // running was cut off by a restart (deploys use strategy "immediate").
  // Same for validate jobs it was running for a generation.
  async failInterruptedRuns(): Promise<void> {
    const now = new Date().toISOString();
    const { error } = await this.supabase
      .from('agent_runs')
      .update({ status: 'failed', error: RESTARTED_MESSAGE, finished_at: now })
      .eq('status', 'running');
    if (error) console.error('Could not fail interrupted agent runs:', error.message);

    const { error: validateError } = await this.supabase
      .from('deployments')
      .update({ status: 'failed', validation_error: RESTARTED_MESSAGE })
      .eq('job_type', 'validate')
      .in('status', ['validating', 'cloning', 'installing', 'preparing']);
    if (validateError) console.error('Could not fail interrupted validate jobs:', validateError.message);
  }

  private async finish(runId: string, fields: Record<string, unknown>): Promise<void> {
    const { error } = await this.supabase
      .from('agent_runs')
      .update({ ...fields, finished_at: new Date().toISOString() })
      .eq('id', runId);
    if (error) console.error(`Could not save agent run ${runId}:`, error.message);
  }
}

// Appends progress events to the row in order. Writes are chained, never
// concurrent, so a slow write can't land after a newer one.
class ProgressWriter {
  private entries: ProgressEntry[] = [];
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly supabase: SupabaseClient, private readonly runId: string) {}

  add(event: RunProgressEvent): void {
    this.entries.push({ ...event, at: new Date().toISOString() });
    const snapshot = [...this.entries];
    this.pending = this.pending.then(async () => {
      try {
        const { error } = await this.supabase.from('agent_runs').update({ progress: snapshot }).eq('id', this.runId);
        if (error) throw new Error(error.message);
      } catch (error) {
        // Progress is best-effort; the final result write is what matters.
        console.error(`Could not save progress for agent run ${this.runId}:`, error);
      }
    });
  }

  flush(): Promise<void> {
    return this.pending;
  }
}

function userFacingMessage(error: unknown): string {
  if (error instanceof GenerationFailedError) return error.message;
  if (error instanceof LlmError) return UNAVAILABLE_MESSAGE;
  return GENERIC_MESSAGE;
}

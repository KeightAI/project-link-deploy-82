import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConfigValidator, ValidationOutcome } from '@keight/agent';
import type { Deployment, DeploymentProcessor } from './deploymentProcessor';
import { heavyWorkLock } from './heavyWorkLock';

export interface ValidationTarget {
  userId: string;
  repoUrl: string;
  branch: string;
}

// The agent's validator, backed by the existing 'validate' job: clone the
// repo, write the draft config, install, `tsc --noEmit`.
//
// Each attempt gets its own deployments row so the logs, pruning and the
// knowledge analysis of validate failures work exactly as before. The row
// is inserted already 'validating' and processed here, in-process: the
// poller only picks 'pending' rows, and queueing it would make this run
// wait for itself on a one-job-at-a-time worker.
//
// Stateless for now (fresh clone and install per attempt). Preparing the
// workspace once per session and re-running only tsc is the next step and
// changes nothing outside this file.
export function createWorkspaceValidator(
  supabase: SupabaseClient,
  processor: DeploymentProcessor,
  target: ValidationTarget,
): ConfigValidator {
  return {
    async open({ emit }) {
      return {
        async validate(sstConfig, attempt) {
          if (heavyWorkLock.isLocked) emit({ type: 'waiting_for_capacity', attempt });
          return heavyWorkLock.runExclusive(() => validateInWorkspace(supabase, processor, target, sstConfig, attempt));
        },
        async dispose() {},
      };
    },
  };
}

async function validateInWorkspace(
  supabase: SupabaseClient,
  processor: DeploymentProcessor,
  target: ValidationTarget,
  sstConfig: string,
  attempt: number,
): Promise<ValidationOutcome> {
  const { data: row, error } = await supabase
    .from('deployments')
    .insert({
      repo_url: target.repoUrl,
      branch: target.branch,
      job_type: 'validate',
      generated_sst_config: sstConfig,
      attempt_number: attempt,
      user_id: target.userId,
      status: 'validating',
      created_at: new Date().toISOString(),
    })
    .select('*')
    .single<Deployment>();
  if (error || !row) {
    return skipped(`Could not create validation job: ${error?.message ?? 'no row'}`);
  }

  // Handles its own errors: the row always ends 'completed' or 'failed'.
  await processor.processDeployment(row);

  const { data: finished, error: readError } = await supabase
    .from('deployments')
    .select('status, validation_error')
    .eq('id', row.id)
    .single<{ status: string; validation_error: string | null }>();
  if (readError || !finished) {
    return skipped(`Could not read validation result: ${readError?.message ?? 'no row'}`);
  }

  if (finished.status === 'completed') return { status: 'passed' };
  if (finished.status === 'failed') {
    return { status: 'failed', error: finished.validation_error || 'Unknown validation error' };
  }
  return skipped(`Validation ended in unexpected status '${finished.status}'`);
}

// Skipping fails open for the user, so make it loud for us: a broken
// validator would otherwise silently turn every result into 'skipped'.
function skipped(reason: string): ValidationOutcome {
  console.error(`[config-validator] Validation skipped: ${reason}`);
  return { status: 'skipped', reason };
}

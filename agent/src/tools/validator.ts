import type { RunProgressEvent, ValidationOutcome } from '../types';

// Port for the slow, real check of a generated config (tsc in a cloned
// workspace). The host implements it; the agent only drives it.
//
// It is a session per generation run so a host can prepare the workspace
// once (clone, install) and type-check every attempt in it. The worker's
// first adapter is stateless and re-clones per attempt; moving to a
// prepared workspace changes only the adapter.
export interface ConfigValidator {
  open(context: ValidatorContext): Promise<ValidatorSession>;
}

export interface ValidatorContext {
  // Lets the host report waiting, e.g. for a worker slot held by a deploy.
  emit(event: RunProgressEvent): void;
  signal?: AbortSignal;
}

export interface ValidatorSession {
  // Should resolve to 'skipped' rather than reject on infrastructure
  // problems; a rejection is treated as 'skipped' too.
  validate(sstConfig: string, attempt: number): Promise<ValidationOutcome>;
  dispose(): Promise<void>;
}

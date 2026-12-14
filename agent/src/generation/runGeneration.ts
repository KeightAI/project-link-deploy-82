import type { AgentConfig } from '../config';
import type { LlmClient } from '../llm/client';
import { ATTR, type Telemetry } from '../telemetry/telemetry';
import { findStaticViolations, formatStaticViolations } from '../tools/staticChecks';
import type { ConfigValidator, ValidatorSession } from '../tools/validator';
import type {
  CheckStage,
  GeneratedInfrastructure,
  GenerationAttempt,
  GenerationRunResult,
  Logger,
  RunProgressEvent,
  ValidationOutcome,
} from '../types';
import { generateConfig, type GenerationContext, type PreviousAttempt } from './generateConfig';
import { LlmEmptyResponseError } from '../llm/errors';
import { GenerationParseError } from './parseResponse';

export interface RunGenerationOptions {
  // The slow check (tsc in a workspace). Without one, configs that pass the
  // static checks are returned as 'skipped'.
  validator?: ConfigValidator;
  onProgress?: (event: RunProgressEvent) => void;
  signal?: AbortSignal;
  // Correlates telemetry with the host's job row.
  runId?: string;
}

export interface RunGenerationDeps {
  config: AgentConfig;
  llm: LlmClient;
  telemetry: Telemetry;
  logger: Logger;
}

// Thrown when no attempt produced a usable config at all.
export class GenerationFailedError extends Error {
  constructor(message: string, readonly attempts: GenerationAttempt[]) {
    super(message);
    this.name = 'GenerationFailedError';
  }
}

// generate → static checks → validator → fix, up to maxAttempts rounds.
// LLM errors (after the client's own HTTP retries) end the run; a broken
// answer or a failed check starts the next round.
export async function runGeneration(
  deps: RunGenerationDeps,
  context: GenerationContext,
  options: RunGenerationOptions,
): Promise<GenerationRunResult> {
  const { config, llm, telemetry, logger } = deps;
  const maxAttempts = config.generation.maxAttempts;
  const emit = (event: RunProgressEvent) => {
    try {
      options.onProgress?.(event);
    } catch (error) {
      logger.warn('onProgress handler threw, ignoring:', error);
    }
  };

  return telemetry.span(
    'agent.run_generation',
    { [ATTR.runId]: options.runId, [ATTR.maxAttempts]: maxAttempts },
    async (runSpan) => {
      const session = await openSession(options, emit, logger);
      const attempts: GenerationAttempt[] = [];
      let previousAttempt: PreviousAttempt | undefined;
      // The latest round that produced a config, with that config's outcome.
      let lastGenerated: { generated: GeneratedInfrastructure; outcome: ValidationOutcome } | undefined;

      try {
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          options.signal?.throwIfAborted();
          const started = Date.now();
          emit({ type: 'generating', attempt });

          const round = await telemetry.span('agent.attempt', { [ATTR.attempt]: attempt }, async (span) => {
            const result = await generateAndCheck(attempt);
            span.setAttributes({ [ATTR.stage]: result.stage, [ATTR.outcome]: result.outcome.status });
            return result;
          });

          attempts.push({ attempt, stage: round.stage, outcome: round.outcome, durationMs: Date.now() - started });
          if (round.generated) lastGenerated = { generated: round.generated, outcome: round.outcome };

          if (round.generated && round.outcome.status !== 'failed') {
            runSpan.setAttributes({ [ATTR.outcome]: round.outcome.status, [ATTR.attempt]: attempt });
            return toResult(round.generated, round.outcome, attempts);
          }

          const error = round.outcome.status === 'failed' ? round.outcome.error : '';
          if (attempt < maxAttempts) {
            emit({ type: 'check_failed', attempt, stage: round.stage, error });
          }
          // A parse failure has no config to show the model; start over.
          previousAttempt = round.generated
            ? { sstConfig: round.generated.sstConfig, validationError: error }
            : undefined;
        }
      } finally {
        await session?.dispose().catch((error) => logger.warn('Validator session dispose failed:', error));
      }

      runSpan.setAttributes({ [ATTR.outcome]: 'failed', [ATTR.attempt]: maxAttempts });
      if (!lastGenerated) {
        throw new GenerationFailedError('The AI response could not be parsed. Please try again.', attempts);
      }
      // Out of attempts: return the last config, honestly marked as failed.
      return toResult(lastGenerated.generated, lastGenerated.outcome, attempts);

      async function generateAndCheck(
        attempt: number,
      ): Promise<{ generated?: GeneratedInfrastructure; stage: CheckStage; outcome: ValidationOutcome }> {
        let generated: GeneratedInfrastructure;
        try {
          generated = await generateConfig(llm, context, {
            maxTokens: config.generation.maxTokens,
            previousAttempt,
            signal: options.signal,
          });
        } catch (error) {
          // A truncated answer (finish_reason "length") is as unusable as a
          // garbled one, and more likely on the longer self-correct turns:
          // spend the next attempt instead of losing the run.
          if (!(error instanceof GenerationParseError) && !(error instanceof LlmEmptyResponseError)) throw error;
          logger.warn(`Attempt ${attempt}: unusable AI response:`, error.message);
          return { stage: 'parse', outcome: { status: 'failed', error: error.message } };
        }

        emit({ type: 'checking', attempt });
        const violations = findStaticViolations(generated.sstConfig);
        if (violations.length > 0) {
          return { generated, stage: 'static', outcome: { status: 'failed', error: formatStaticViolations(violations) } };
        }

        if (!session) {
          return { generated, stage: 'validator', outcome: { status: 'skipped', reason: 'No validator configured' } };
        }
        return { generated, stage: 'validator', outcome: await validateFailOpen(session, generated.sstConfig, attempt, logger) };
      }
    },
  );
}

async function openSession(
  options: RunGenerationOptions,
  emit: (event: RunProgressEvent) => void,
  logger: Logger,
): Promise<ValidatorSession | undefined> {
  if (!options.validator) return undefined;
  try {
    return await options.validator.open({ emit, signal: options.signal });
  } catch (error) {
    // Fail open: generation still runs, results come back 'skipped'.
    logger.error('Could not open validator session, continuing without validation:', error);
    return undefined;
  }
}

async function validateFailOpen(
  session: ValidatorSession,
  sstConfig: string,
  attempt: number,
  logger: Logger,
): Promise<ValidationOutcome> {
  try {
    return await session.validate(sstConfig, attempt);
  } catch (error) {
    logger.error('Validator failed, skipping validation:', error);
    return { status: 'skipped', reason: error instanceof Error ? error.message : String(error) };
  }
}

function toResult(
  generated: GeneratedInfrastructure,
  outcome: ValidationOutcome,
  attempts: GenerationAttempt[],
): GenerationRunResult {
  return {
    ...generated,
    validation: {
      status: outcome.status,
      attempts: attempts.length,
      ...(outcome.status === 'failed' ? { lastError: outcome.error } : {}),
    },
    attempts,
  };
}

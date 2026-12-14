import type { GenerationRequest, GenerationRunResult } from '../src';

// Shaped after Laminar Evaluations (data → executor → named evaluators that
// return scores), so reporters/laminar.ts can forward runs as they are.

export interface EvalScenario {
  id: string;
  description: string;
  request: GenerationRequest;
  expect: {
    // Substrings the final sst.config.ts must contain, e.g. "sst.aws.Queue".
    mustInclude: string[];
    mustNotInclude?: string[];
  };
}

// 0..1, higher is better.
export type Score = number;

export type Evaluator = (scenario: EvalScenario, result: GenerationRunResult) => Score;

export interface ScenarioReport {
  scenarioId: string;
  durationMs: number;
  // Set when the run itself failed (model unreachable, nothing parseable).
  error?: string;
  result?: GenerationRunResult;
  scores: Record<string, Score>;
}

export interface EvalRunReport {
  startedAt: string;
  model: string;
  scenarios: ScenarioReport[];
  // Mean of each score over all scenarios; a failed run scores 0.
  averages: Record<string, Score>;
}

export interface EvalReporter {
  report(run: EvalRunReport): Promise<void>;
}

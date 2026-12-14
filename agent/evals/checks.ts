import { findStaticViolations, type GenerationRunResult } from '../src';
import type { EvalScenario, Evaluator } from './types';

// Named evaluators, each scoring one run 0..1. Metrics from the first-step
// sprint item: pass@1, pass after retries, v2-pattern rate, expectations.

const V2_MARKER = 'SST v2';

const passAt1: Evaluator = (_scenario, result) =>
  (result.attempts[0]?.outcome.status === 'passed' ? 1 : 0);

const passedAfterRetries: Evaluator = (_scenario, result) =>
  (result.validation.status === 'passed' ? 1 : 0);

// Share of attempts the static checks rejected for SST v2 syntax. Lower is
// better, so the score is 1 - rate.
const v2Free: Evaluator = (_scenario, result) => {
  if (result.attempts.length === 0) return 0;
  const v2Attempts = result.attempts.filter(
    (a) => a.stage === 'static' && a.outcome.status === 'failed' && a.outcome.error.includes(V2_MARKER),
  ).length;
  return 1 - v2Attempts / result.attempts.length;
};

// The returned config, not just some attempt, must be clean.
const finalStaticClean: Evaluator = (_scenario, result) =>
  (findStaticViolations(result.sstConfig).length === 0 ? 1 : 0);

const expectations: Evaluator = (scenario: EvalScenario, result: GenerationRunResult) => {
  const { mustInclude, mustNotInclude = [] } = scenario.expect;
  const checks = [
    ...mustInclude.map((s) => result.sstConfig.includes(s)),
    ...mustNotInclude.map((s) => !result.sstConfig.includes(s)),
  ];
  return checks.length === 0 ? 1 : checks.filter(Boolean).length / checks.length;
};

export const evaluators: Record<string, Evaluator> = {
  pass_at_1: passAt1,
  passed_after_retries: passedAfterRetries,
  v2_free: v2Free,
  final_static_clean: finalStaticClean,
  expectations,
};

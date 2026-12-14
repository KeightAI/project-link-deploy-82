import type { EvalReporter } from '../types';

// STUB: sends eval runs to Laminar (https://laminar.sh), not implemented yet.
//
// The runner already has Laminar's evaluation shape: scenarios are the
// datapoints, the agent run is the executor, and evals/checks.ts holds
// named evaluators returning scores. To implement:
//
//   1. `npm i @lmnr-ai/lmnr` in agent/.
//   2. Either report finished runs here (one datapoint per ScenarioReport,
//      scores as evaluator results), or move run.ts onto Laminar's
//      evaluate({ data, executor, evaluators }) and keep this reporter for
//      the local JSON output only.
//   3. Read the key from LAMINAR_PROJECT_API_KEY; group runs by model name
//      so prompt and model changes compare side by side.
//
// Enable with `npm run eval -- --reporter laminar`.
export function createLaminarReporter(projectApiKey: string | undefined): EvalReporter {
  if (!projectApiKey) {
    throw new Error('LAMINAR_PROJECT_API_KEY is not set');
  }
  return {
    async report() {
      throw new Error('The Laminar eval reporter is not implemented yet. See agent/evals/reporters/laminar.ts.');
    },
  };
}

// Eval runner: every scenario through the real agent and model, scored by
// evals/checks.ts. Costs real tokens (roughly $0.02–0.05 per scenario).
//
//   LLM_API_KEY=... npm run eval
//   npm run eval -- --scenario s3-upload --trace
//   npm run eval -- --reporter laminar
//
// LLM_BASE_URL and LLM_MODEL select another OpenAI-compatible provider;
// ZAI_API_KEY works as a fallback key, matching the worker.

import { parseArgs } from 'node:util';
import { createAgent, createConsoleTelemetry, type ConfigValidator } from '../src';
import { evaluators } from './checks';
import { consoleReporter } from './reporters/console';
import { createLaminarReporter } from './reporters/laminar';
import { scenarios } from './scenarios';
import type { EvalReporter, EvalRunReport, ScenarioReport } from './types';

// The agent's own static checks run before any validator. This one accepts
// whatever got past them, so "passed" here means statically clean. A tsc
// validator (cloned workspace) is a follow-up of the first-step item.
const staticOnlyValidator: ConfigValidator = {
  async open() {
    return {
      validate: async () => ({ status: 'passed' }),
      dispose: async () => {},
    };
  },
};

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      scenario: { type: 'string', multiple: true },
      reporter: { type: 'string', default: 'console' },
      trace: { type: 'boolean', default: false },
    },
  });

  const apiKey = process.env.LLM_API_KEY || process.env.ZAI_API_KEY;
  if (!apiKey) throw new Error('Set LLM_API_KEY (or ZAI_API_KEY) to run evals.');

  const selected = values.scenario?.length
    ? scenarios.filter((s) => values.scenario!.includes(s.id))
    : scenarios;
  if (selected.length === 0) throw new Error(`No scenario matches ${values.scenario?.join(', ')}`);

  const reporters: EvalReporter[] = [consoleReporter];
  if (values.reporter === 'laminar') reporters.push(createLaminarReporter(process.env.LAMINAR_PROJECT_API_KEY));

  const agent = createAgent(
    { llm: { apiKey, baseUrl: process.env.LLM_BASE_URL, model: process.env.LLM_MODEL } },
    { telemetry: values.trace ? createConsoleTelemetry() : undefined },
  );

  const run: EvalRunReport = { startedAt: new Date().toISOString(), model: agent.config.llm.model, scenarios: [], averages: {} };

  // Sequential on purpose: keeps provider rate limits out of the numbers.
  for (const scenario of selected) {
    console.log(`▶ ${scenario.id}: ${scenario.description}`);
    const started = Date.now();
    const report: ScenarioReport = { scenarioId: scenario.id, durationMs: 0, scores: {} };
    try {
      const result = await agent.runGeneration(scenario.request, {
        validator: staticOnlyValidator,
        runId: `eval-${scenario.id}`,
        onProgress: (event) => console.log(`  · ${event.type} #${event.attempt}`),
      });
      report.result = result;
      report.scores = Object.fromEntries(
        Object.entries(evaluators).map(([name, evaluate]) => [name, evaluate(scenario, result)]),
      );
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
      report.scores = Object.fromEntries(Object.keys(evaluators).map((name) => [name, 0]));
    }
    report.durationMs = Date.now() - started;
    run.scenarios.push(report);
  }

  run.averages = Object.fromEntries(Object.keys(evaluators).map((name) => [
    name,
    run.scenarios.reduce((sum, s) => sum + (s.scores[name] ?? 0), 0) / run.scenarios.length,
  ]));

  for (const reporter of reporters) await reporter.report(run);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

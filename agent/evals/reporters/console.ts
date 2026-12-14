import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { EvalReporter, EvalRunReport } from '../types';

const RESULTS_DIR = path.join(__dirname, '..', 'results');

// Prints a score table and saves the full run (configs included) as JSON
// under evals/results/, which is gitignored.
export const consoleReporter: EvalReporter = {
  async report(run: EvalRunReport) {
    const scoreNames = Object.keys(run.averages);
    console.log(`\nModel: ${run.model}`);
    console.table(Object.fromEntries(run.scenarios.map((s) => [
      s.scenarioId,
      {
        ...Object.fromEntries(scoreNames.map((name) => [name, round(s.scores[name] ?? 0)])),
        attempts: s.result?.attempts.length ?? 0,
        seconds: round(s.durationMs / 1000),
        error: s.error ?? '',
      },
    ])));
    console.log('Averages:', Object.fromEntries(scoreNames.map((name) => [name, round(run.averages[name])])));

    await mkdir(RESULTS_DIR, { recursive: true });
    const file = path.join(RESULTS_DIR, `${run.startedAt.replace(/[:.]/g, '-')}.json`);
    await writeFile(file, JSON.stringify(run, null, 2));
    console.log(`Full report: ${file}`);
  },
};

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

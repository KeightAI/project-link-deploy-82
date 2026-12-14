import type { Telemetry } from './telemetry';

// STUB: Laminar (https://laminar.sh) adapter, not implemented yet.
//
// Laminar is OpenTelemetry-based, so the Telemetry interface maps onto it
// directly. To implement:
//
//   1. `npm i @lmnr-ai/lmnr` in agent/ (the worker gets it transitively).
//   2. Call `Laminar.initialize({ projectApiKey })` once here.
//   3. Implement span() with `observe({ name, ... }, () => fn(span))`, and
//      map setAttributes / addEvent / recordError onto the active OTel span
//      (the gen_ai.* keys in ATTR are what Laminar's UI reads for model,
//      tokens and cost).
//   4. Respect capturePayloads: only when true, attach gen_ai.prompt and
//      gen_ai.completion. It defaults to false because prompts carry users'
//      chat text and repo signals (GDPR, see agent/README.md).
//   5. In the worker, pass LAMINAR_PROJECT_API_KEY from secrets.ts (it is
//      already captured and removed from process.env there).
//
// Until then the worker uses the console telemetry.
export interface LaminarTelemetryOptions {
  projectApiKey: string;
  capturePayloads?: boolean;
}

export function createLaminarTelemetry(_options: LaminarTelemetryOptions): Telemetry {
  throw new Error('Laminar telemetry is not implemented yet. See agent/src/telemetry/laminar.ts.');
}

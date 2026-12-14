import type { Span, Telemetry } from './telemetry';

const noopSpan: Span = {
  setAttributes() {},
  addEvent() {},
  recordError() {},
};

export const noopTelemetry: Telemetry = {
  capturePayloads: false,
  span: (_name, _attributes, fn) => fn(noopSpan),
};

import type { Attributes, Span, Telemetry } from './telemetry';

// Prints one JSON line per finished span. Good enough for Fly logs and local
// runs until a real backend is wired in; never captures payloads.
export function createConsoleTelemetry(write: (line: string) => void = console.log): Telemetry {
  return {
    capturePayloads: false,
    async span(name, attributes, fn) {
      const started = Date.now();
      const collected: Attributes = { ...attributes };
      const events: { name: string; attributes?: Attributes }[] = [];
      let error: string | undefined;

      const span: Span = {
        setAttributes: (more) => Object.assign(collected, more),
        addEvent: (eventName, eventAttributes) => events.push({ name: eventName, attributes: eventAttributes }),
        recordError: (err) => {
          error = err instanceof Error ? err.message : String(err);
        },
      };

      try {
        return await fn(span);
      } catch (err) {
        span.recordError(err);
        throw err;
      } finally {
        write(JSON.stringify({
          span: name,
          durationMs: Date.now() - started,
          attributes: collected,
          ...(events.length > 0 ? { events } : {}),
          ...(error ? { error } : {}),
        }));
      }
    },
  };
}

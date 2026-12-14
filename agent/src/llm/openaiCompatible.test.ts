import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveAgentConfig } from '../config';
import { noopTelemetry } from '../telemetry/noop';
import { LlmEmptyResponseError, LlmError } from './errors';
import { createOpenAiCompatibleClient } from './openaiCompatible';

const config = resolveAgentConfig({ llm: { apiKey: 'test-key', maxRetries: 2 } }).llm;
const request = { operation: 'test', maxTokens: 100, messages: [{ role: 'user' as const, content: 'hi' }] };

const ok = (content: string | null, finishReason = 'stop') =>
  new Response(JSON.stringify({
    model: 'glm-5.1',
    choices: [{ message: { content }, finish_reason: finishReason }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  }), { status: 200 });

function setup(responses: (Response | Error)[]) {
  const calls: RequestInit[] = [];
  const sleeps: number[] = [];
  const client = createOpenAiCompatibleClient(config, {
    telemetry: noopTelemetry,
    fetch: async (_url, init) => {
      calls.push(init ?? {});
      const next = responses.shift();
      if (!next) throw new Error('unexpected extra request');
      if (next instanceof Error) throw next;
      return next;
    },
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
  });
  return { client, calls, sleeps };
}

describe('createOpenAiCompatibleClient', () => {
  it('sends a JSON-mode chat request and maps the answer', async () => {
    const { client, calls } = setup([ok('{"a":1}')]);
    const completion = await client.completeJson(request);

    assert.deepEqual(completion, { content: '{"a":1}', finishReason: 'stop', model: 'glm-5.1', usage: { inputTokens: 10, outputTokens: 5 } });
    const body = JSON.parse(String(calls[0].body));
    assert.equal(body.model, 'glm-5.1');
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.equal((calls[0].headers as Record<string, string>).Authorization, 'Bearer test-key');
  });

  it('retries 429 and 5xx with backoff, honouring Retry-After', async () => {
    const { client, sleeps } = setup([
      new Response('', { status: 429, headers: { 'retry-after': '3' } }),
      new Response('', { status: 503 }),
      ok('{}'),
    ]);
    await client.completeJson(request);
    // 3s from Retry-After, then the jittered 2nd backoff step (2000ms * [0.5, 1]).
    assert.deepEqual(sleeps, [3000, 1500]);
  });

  it('retries network errors', async () => {
    const { client, calls } = setup([new TypeError('fetch failed'), ok('{}')]);
    await client.completeJson(request);
    assert.equal(calls.length, 2);
  });

  it('gives up after maxRetries', async () => {
    const { client, calls } = setup([500, 500, 500].map((status) => new Response('', { status })));
    await assert.rejects(client.completeJson(request), (error: LlmError) => error.status === 500);
    assert.equal(calls.length, 3);
  });

  it('does not retry client errors', async () => {
    const { client, calls } = setup([new Response('', { status: 401 })]);
    await assert.rejects(client.completeJson(request), (error: LlmError) => error.status === 401 && !error.retryable);
    assert.equal(calls.length, 1);
  });

  it('reports truncated answers as LlmEmptyResponseError', async () => {
    const { client } = setup([ok(null, 'length')]);
    await assert.rejects(client.completeJson(request), (error: LlmEmptyResponseError) => error.finishReason === 'length');
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveAgentConfig } from '../config';
import type { LlmClient, LlmJsonRequest } from '../llm/client';
import { LlmEmptyResponseError } from '../llm/errors';
import { noopTelemetry } from '../telemetry/noop';
import type { ConfigValidator } from '../tools/validator';
import type { GenerationRequest, Logger, RunProgressEvent, ValidationOutcome } from '../types';
import { GenerationFailedError, runGeneration } from './runGeneration';

const VALID = 'export default $config({ app(input) { return { name: "a" }; }, async run() {} });';
const V2 = 'import { SSTConfig } from "sst";\nexport default { stacks(app) {} };';

const request: GenerationRequest = {
  conversationHistory: [{ role: 'user', content: 'An API with a Lambda' }],
  userMessage: 'An API with a Lambda',
  repo: { name: 'acme/app', url: 'https://github.com/acme/app' },
};

const silentLogger: Logger = { info() {}, warn() {}, error() {} };

function scriptedLlm(answers: string[]) {
  const requests: LlmJsonRequest[] = [];
  const llm: LlmClient = {
    async completeJson(req) {
      requests.push(req);
      const content = answers.shift();
      if (content === undefined) throw new Error('unexpected extra LLM call');
      return { content, finishReason: 'stop', model: 'fake', usage: null };
    },
  };
  return { llm, requests };
}

const answer = (sstConfig: string) => JSON.stringify({ message: 'ok', sstConfig, suggestedChanges: '' });

function scriptedValidator(outcomes: (ValidationOutcome | Error)[]) {
  const validated: string[] = [];
  let disposed = false;
  const validator: ConfigValidator = {
    async open() {
      return {
        async validate(sstConfig) {
          validated.push(sstConfig);
          const next = outcomes.shift();
          if (!next) throw new Error('unexpected extra validation');
          if (next instanceof Error) throw next;
          return next;
        },
        async dispose() { disposed = true; },
      };
    },
  };
  return { validator, validated, isDisposed: () => disposed };
}

function run(llm: LlmClient, options: Parameters<typeof runGeneration>[2] = {}) {
  const config = resolveAgentConfig({ llm: { apiKey: 'k' } });
  return runGeneration({ config, llm, telemetry: noopTelemetry, logger: silentLogger }, { request, knowledgeContext: '' }, options);
}

describe('runGeneration', () => {
  it('returns the first config that passes validation', async () => {
    const { llm } = scriptedLlm([answer(VALID)]);
    const { validator, isDisposed } = scriptedValidator([{ status: 'passed' }]);
    const result = await run(llm, { validator });

    assert.equal(result.sstConfig, VALID);
    assert.deepEqual(result.validation, { status: 'passed', attempts: 1 });
    assert.equal(isDisposed(), true);
  });

  it('fixes static violations without calling the validator, feeding the error back', async () => {
    const { llm, requests } = scriptedLlm([answer(V2), answer(VALID)]);
    const { validator, validated } = scriptedValidator([{ status: 'passed' }]);
    const events: RunProgressEvent[] = [];
    const result = await run(llm, { validator, onProgress: (e) => events.push(e) });

    assert.deepEqual(validated, [VALID]);
    assert.equal(result.validation.status, 'passed');
    assert.deepEqual(result.attempts.map((a) => [a.stage, a.outcome.status]), [['static', 'failed'], ['validator', 'passed']]);

    const fixTurn = requests[1].messages.at(-1)!;
    assert.match(fixTurn.content, /^That configuration failed type-checking/);
    assert.match(fixTurn.content, /Static checks failed/);
    assert.deepEqual(events.map((e) => e.type), ['generating', 'checking', 'check_failed', 'generating', 'checking']);
  });

  it('returns the last config marked failed when attempts run out', async () => {
    const { llm } = scriptedLlm([answer(VALID), answer(VALID), answer(VALID)]);
    const { validator } = scriptedValidator([1, 2, 3].map((n) => ({ status: 'failed' as const, error: `tsc error ${n}` })));
    const result = await run(llm, { validator });

    assert.deepEqual(result.validation, { status: 'failed', attempts: 3, lastError: 'tsc error 3' });
  });

  it('fails open when the validator throws', async () => {
    const { llm } = scriptedLlm([answer(VALID)]);
    const { validator } = scriptedValidator([new Error('workspace broke')]);
    const result = await run(llm, { validator });

    assert.equal(result.validation.status, 'skipped');
  });

  it('marks results skipped without a validator', async () => {
    const { llm } = scriptedLlm([answer(VALID)]);
    const result = await run(llm);
    assert.equal(result.validation.status, 'skipped');
  });

  it('retries unparseable answers from scratch and throws when none parse', async () => {
    const { llm, requests } = scriptedLlm(['not json', '{}', 'nope']);
    await assert.rejects(run(llm), GenerationFailedError);
    // No self-correction turn: there was never a config to show the model.
    assert.ok(requests.every((r) => r.messages.at(-1)!.content === 'An API with a Lambda'));
  });

  it('keeps the error of the config it returns when a later attempt is unparseable', async () => {
    const { llm } = scriptedLlm([answer(VALID), answer(VALID), 'not json']);
    const { validator } = scriptedValidator([
      { status: 'failed', error: 'first' },
      { status: 'failed', error: 'second' },
    ]);
    const result = await run(llm, { validator });
    assert.equal(result.validation.lastError, 'second');
  });

  it('treats a truncated answer as a failed attempt, not a failed run', async () => {
    const answers = [answer(VALID), null, null];
    const llm: LlmClient = {
      async completeJson() {
        const next = answers.shift();
        if (next === null) throw new LlmEmptyResponseError('length');
        return { content: next!, finishReason: 'stop', model: 'fake', usage: null };
      },
    };
    const { validator } = scriptedValidator([{ status: 'failed', error: 'tsc error' }]);
    const result = await run(llm, { validator });

    assert.equal(result.sstConfig, VALID);
    assert.deepEqual(result.validation, { status: 'failed', attempts: 3, lastError: 'tsc error' });
    assert.deepEqual(result.attempts.map((a) => a.stage), ['validator', 'parse', 'parse']);
  });

  it('stops when aborted', async () => {
    const { llm } = scriptedLlm([answer(VALID)]);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(run(llm, { signal: controller.signal }), { name: 'AbortError' });
  });
});

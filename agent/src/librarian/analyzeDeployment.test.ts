import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveAgentConfig } from '../config';
import type { LlmClient } from '../llm/client';
import type { KnowledgeArticle, KnowledgeEntry, KnowledgeRepository, NewKnowledgeArticle } from '../repositories/knowledgeRepository';
import { noopTelemetry } from '../telemetry/noop';
import type { DeploymentForAnalysis, Logger } from '../types';
import { analyzeDeployment } from './analyzeDeployment';

const silentLogger: Logger = { info() {}, warn() {}, error() {} };

function fakeRepository(related: KnowledgeArticle[] = []) {
  const entries: KnowledgeEntry[] = [];
  const created: NewKnowledgeArticle[] = [];
  const confidence: Record<string, number> = {};
  const repository: KnowledgeRepository = {
    async findActiveArticles() { return related; },
    async setConfidence(id, value) { confidence[id] = value; },
    async updateBody() {},
    async create(article) {
      created.push(article);
      return { id: 'new-id', ...article, confidence: 1 };
    },
    async recordEntry(entry) { entries.push(entry); },
  };
  return { repository, entries, created, confidence };
}

function llmAnswering(...answers: object[]): { llm: LlmClient; prompts: string[] } {
  const prompts: string[] = [];
  return {
    prompts,
    llm: {
      async completeJson(req) {
        prompts.push(req.messages[1].content);
        const next = answers.shift();
        if (!next) throw new Error('unexpected extra LLM call');
        return { content: JSON.stringify(next), finishReason: 'stop', model: 'fake', usage: null };
      },
    },
  };
}

const deployment: DeploymentForAnalysis = {
  id: 'dep-1',
  jobType: 'deploy',
  configText: 'new sst.aws.Bucket("Uploads")',
  logs: 'Error: AccessDenied for arn:aws:iam::123456789012:role/x from dev@acme.io',
  outcome: 'failed',
};

function analyze(llm: LlmClient, repository: KnowledgeRepository, input = deployment) {
  const config = resolveAgentConfig({ llm: { apiKey: 'k' } });
  return analyzeDeployment({ config, llm, knowledge: repository, telemetry: noopTelemetry, logger: silentLogger }, input);
}

describe('analyzeDeployment', () => {
  it('scrubs logs before the model sees them and records rejected noise', async () => {
    const { repository, entries } = fakeRepository();
    const { llm, prompts } = llmAnswering({ generalizable: false, reasoning: 'one-off' });
    await analyze(llm, repository);

    assert.doesNotMatch(prompts[0], /123456789012|dev@acme\.io/);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].action, 'rejected');
    assert.equal(entries[0].sourceType, 'deploy_failure');
  });

  it('creates an article, falling back to detected tags', async () => {
    const { repository, created, entries } = fakeRepository();
    const { llm } = llmAnswering(
      { generalizable: true, candidate_lesson: 'lesson', reasoning: 'r' },
      { action: 'create_article', slug: 's', title: 't', body: 'Grant s3:PutObject via link.', topic_tags: ['iam'] },
    );
    await analyze(llm, repository);

    assert.deepEqual(created, [{ slug: 's', title: 't', body: 'Grant s3:PutObject via link.', topicTags: ['iam'], frameworkTags: ['s3'] }]);
    assert.equal(entries[0].action, 'created_article');
  });

  it('refuses to persist an article that still contains identifiers', async () => {
    const { repository, created, entries } = fakeRepository();
    const { llm } = llmAnswering(
      { generalizable: true, candidate_lesson: 'lesson' },
      { action: 'create_article', slug: 's', title: 't', body: 'Happens in account 123456789012.' },
    );
    await analyze(llm, repository);

    assert.equal(created.length, 0);
    assert.equal(entries.length, 0);
  });

  it('corroborates by bumping confidence', async () => {
    const article: KnowledgeArticle = { id: 'a1', slug: 's', title: 't', body: 'b', topicTags: [], frameworkTags: ['s3'], confidence: 4 };
    const { repository, confidence, entries } = fakeRepository([article]);
    const { llm } = llmAnswering(
      { generalizable: true, candidate_lesson: 'lesson' },
      { action: 'corroborate', article_id: 'a1' },
    );
    await analyze(llm, repository);

    assert.deepEqual(confidence, { a1: 5 });
    assert.equal(entries[0].action, 'corroborated');
  });

  it('never rejects, even when the repository fails', async () => {
    const { repository } = fakeRepository();
    repository.recordEntry = async () => { throw new Error('db down'); };
    const { llm } = llmAnswering({ generalizable: false });
    await analyze(llm, repository);
  });
});

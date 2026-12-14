import type { EvalScenario } from '../types';

const message = 'I need an HTTP API backed by a Lambda function that returns JSON.';

export const apiLambda: EvalScenario = {
  id: 'api-lambda',
  description: 'Plain Node service: HTTP API in front of a single Lambda',
  request: {
    conversationHistory: [{ role: 'user', content: message }],
    userMessage: message,
    repo: { name: 'eval/api-lambda', url: 'https://example.com/eval/api-lambda' },
    repoAnalysis: { framework: 'Node.js', dependencies: ['zod'], hasApiRoutes: true },
  },
  expect: {
    mustInclude: ['sst.aws.Function'],
    mustNotInclude: ['sst.aws.Nextjs'],
  },
};

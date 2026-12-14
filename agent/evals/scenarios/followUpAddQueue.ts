import type { EvalScenario } from '../types';

const first = 'I need an HTTP API backed by a Lambda function.';
const followUp = 'Add a queue with a consumer function that processes jobs in the background.';

// A second chat turn. Follow-ups get a shorter system prompt today
// (see the prompt-unify sprint item), so this is where regressions show.
// Assistant turns hold only the chat text, as the wizard sends them.
export const followUpAddQueue: EvalScenario = {
  id: 'follow-up-add-queue',
  description: 'Second turn: add a queue and a consumer to an existing API',
  request: {
    conversationHistory: [
      { role: 'user', content: first },
      { role: 'assistant', content: 'I set up an HTTP API with a Lambda function handler.' },
      { role: 'user', content: followUp },
    ],
    userMessage: followUp,
    repo: { name: 'eval/follow-up', url: 'https://example.com/eval/follow-up' },
    repoAnalysis: { framework: 'Node.js', dependencies: [], hasApiRoutes: true },
  },
  expect: {
    mustInclude: ['sst.aws.Queue', 'sst.aws.Function'],
  },
};

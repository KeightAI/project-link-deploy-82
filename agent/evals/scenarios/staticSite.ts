import type { EvalScenario } from '../types';

const message = 'Deploy my Vite React app as a static website.';

export const staticSite: EvalScenario = {
  id: 'static-site',
  description: 'Vite SPA with no server code',
  request: {
    conversationHistory: [{ role: 'user', content: message }],
    userMessage: message,
    repo: { name: 'eval/static-site', url: 'https://example.com/eval/static-site' },
    repoAnalysis: {
      framework: 'Vite',
      buildTool: 'vite',
      buildCommand: 'npm run build',
      dependencies: ['react', 'react-dom', 'vite'],
      hasApiRoutes: false,
    },
  },
  expect: {
    mustInclude: ['sst.aws.StaticSite'],
    mustNotInclude: ['sst.aws.Nextjs'],
  },
};

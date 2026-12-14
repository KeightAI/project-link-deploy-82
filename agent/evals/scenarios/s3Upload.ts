import type { EvalScenario } from '../types';

const message = 'Users upload profile images from the app; store them in S3.';

export const s3Upload: EvalScenario = {
  id: 's3-upload',
  description: 'Next.js app that already imports the S3 SDK',
  request: {
    conversationHistory: [{ role: 'user', content: message }],
    userMessage: message,
    repo: { name: 'eval/s3-upload', url: 'https://example.com/eval/s3-upload' },
    repoAnalysis: {
      framework: 'Next.js',
      buildCommand: 'next build',
      dependencies: ['next', 'react', 'react-dom', '@aws-sdk/client-s3'],
      awsSdkUsage: ['@aws-sdk/client-s3'],
      envVars: ['UPLOADS_BUCKET'],
      hasApiRoutes: true,
    },
  },
  expect: {
    mustInclude: ['sst.aws.Bucket', 'sst.aws.Nextjs'],
  },
};

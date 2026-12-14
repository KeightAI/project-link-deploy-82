import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRepoContext } from './repoContext';

const repo = { name: 'acme/app', url: 'https://github.com/acme/app' };

describe('buildRepoContext', () => {
  it('lists only the repository without analysis', () => {
    assert.equal(buildRepoContext(repo, null), '- Repository: acme/app (https://github.com/acme/app)');
  });

  it('caps the dependency list at 15 and says how many were left out', () => {
    const dependencies = Array.from({ length: 17 }, (_, i) => `dep${i}`);
    const context = buildRepoContext(repo, { dependencies });
    assert.match(context, /dep14 \(\+2 more\)$/);
    assert.doesNotMatch(context, /dep15/);
  });

  it('adds the source-scan hints', () => {
    const context = buildRepoContext(repo, { framework: 'Next.js', awsSdkUsage: ['@aws-sdk/client-s3'], hasApiRoutes: true });
    assert.match(context, /- Framework: Next\.js/);
    assert.match(context, /MUST include corresponding sst\.aws\.\* resources/);
    assert.match(context, /Has API routes: yes/);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GenerationParseError, parseGenerationResponse } from './parseResponse';

describe('parseGenerationResponse', () => {
  it('maps the documented response format', () => {
    const result = parseGenerationResponse(JSON.stringify({
      message: 'Done.',
      sstConfig: 'export default $config({})',
      suggestedChanges: '## Step 1',
      requiredDependencies: ['@aws-sdk/client-s3'],
      requiredDevDependencies: ['sst'],
    }));
    assert.deepEqual(result, {
      message: 'Done.',
      sstConfig: 'export default $config({})',
      suggestedChanges: '## Step 1',
      requiredPackages: { dependencies: ['@aws-sdk/client-s3'], devDependencies: ['sst'] },
    });
  });

  it('normalises alternate key names and fills defaults', () => {
    const result = parseGenerationResponse(JSON.stringify({ sst_config: 'cfg', implementation_guide: 'guide' }));
    assert.equal(result.sstConfig, 'cfg');
    assert.equal(result.suggestedChanges, 'guide');
    assert.equal(result.message, 'Infrastructure configuration generated.');
    assert.deepEqual(result.requiredPackages, { dependencies: [], devDependencies: [] });
  });

  it('drops non-string package entries', () => {
    const result = parseGenerationResponse(JSON.stringify({ sstConfig: 'cfg', requiredDependencies: ['a', 1, null] }));
    assert.deepEqual(result.requiredPackages.dependencies, ['a']);
  });

  it('rejects invalid JSON, non-objects and a missing config', () => {
    assert.throws(() => parseGenerationResponse('not json'), GenerationParseError);
    assert.throws(() => parseGenerationResponse('[]'), GenerationParseError);
    assert.throws(() => parseGenerationResponse(JSON.stringify({ message: 'hi' })), /Missing sstConfig/);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { containsIdentifiers, scrubIdentifiers } from './scrub';

describe('scrubIdentifiers', () => {
  it('redacts account IDs, ARNs, repo URLs, emails and IPs', () => {
    const { text, matched } = scrubIdentifiers(
      'role arn:aws:iam::123456789012:role/Deploy failed for https://github.com/acme/app by dev@acme.io from 10.0.0.1 in 123456789012',
    );
    assert.equal(
      text,
      'role [REDACTED_ARN] failed for [REDACTED_REPO_URL] by [REDACTED_EMAIL] from [REDACTED_IP] in [REDACTED_ACCOUNT_ID]',
    );
    assert.deepEqual(matched.sort(), ['arn', 'aws_account_id', 'email', 'ipv4', 'repo_url']);
  });

  it('is stable across repeated calls (global regex state is reset)', () => {
    const input = 'account 123456789012';
    assert.equal(scrubIdentifiers(input).text, scrubIdentifiers(input).text);
    assert.equal(containsIdentifiers(input), true);
    assert.equal(containsIdentifiers(input), true);
  });

  it('leaves generic text alone', () => {
    assert.equal(containsIdentifiers('Set removal to "remove" for non-production stages.'), false);
  });
});

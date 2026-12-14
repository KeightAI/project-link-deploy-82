// Deterministic identifier redaction for the knowledge library. Keep both
// guards (scrubIdentifiers and containsIdentifiers). Used twice:
// once on raw deployment logs before the librarian LLM ever sees them, and
// once again on the librarian's synthesized article body before it's
// persisted — since knowledge_articles is shared across every customer,
// anything identifying that leaks through becomes a cross-tenant leak.
// Prompting the model to "write generically" is not sufficient on its own.

const PATTERNS: { name: string; regex: RegExp; replacement: string }[] = [
  // ARNs. Must run before the account-ID pattern: redacting the account
  // inside an ARN first breaks the ARN match and leaves its resource part
  // (role, bucket and function names) in the text.
  { name: 'arn', regex: /arn:aws:[a-zA-Z0-9\-_:./*]+/g, replacement: '[REDACTED_ARN]' },
  // AWS account IDs (12 consecutive digits)
  { name: 'aws_account_id', regex: /\b\d{12}\b/g, replacement: '[REDACTED_ACCOUNT_ID]' },
  // GitHub/GitLab org/repo URLs
  { name: 'repo_url', regex: /https?:\/\/(www\.)?(github|gitlab)\.com\/[a-zA-Z0-9\-_./]+/g, replacement: '[REDACTED_REPO_URL]' },
  // Emails
  { name: 'email', regex: /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
  // IPv4 addresses
  { name: 'ipv4', regex: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, replacement: '[REDACTED_IP]' },
];

export interface ScrubResult {
  text: string;
  matched: string[]; // which pattern names fired, for logging/debugging
}

export function scrubIdentifiers(text: string): ScrubResult {
  let scrubbed = text;
  const matched: string[] = [];

  for (const { name, regex, replacement } of PATTERNS) {
    if (regex.test(scrubbed)) {
      matched.push(name);
    }
    // reset lastIndex since these are global regexes reused across calls
    regex.lastIndex = 0;
    scrubbed = scrubbed.replace(regex, replacement);
  }

  return { text: scrubbed, matched };
}

// Used on the librarian's own output before persisting — if anything
// identifying survived synthesis, refuse to persist rather than trust the
// model's generalization.
export function containsIdentifiers(text: string): boolean {
  return PATTERNS.some(({ regex }) => {
    const found = regex.test(text);
    regex.lastIndex = 0;
    return found;
  });
}

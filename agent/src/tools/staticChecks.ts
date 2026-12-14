// Instant checks on a generated sst.config.ts, run before the (slow) real
// validator. They catch the mistakes the model makes most, SST v2 syntax and
// a missing $config skeleton, so a fix round costs seconds instead of a
// full clone + install + tsc.
//
// Patterns are deliberately narrow. Valid v3 configs contain
// `/// <reference path="./.sst/platform/config.d.ts" />` and dynamic
// `await import("./infra/...")` inside run(); flagging those would burn
// retry attempts on correct configs.

interface Rule {
  pattern: RegExp;
  message: string;
}

const FORBIDDEN_V2: Rule[] = [
  {
    // A top-level static import: `import x from "y"`, `import { a } from "y"`,
    // `import "y"`. Not `await import(...)`, not a triple-slash reference.
    pattern: /^[ \t]*import\s+(?:type\s+)?(?:[\w*{}\s,]+?\s+from\s+)?["'][^"']+["']/m,
    message: 'Top-level import statements are SST v2 syntax. SST v3 configs have no top-level imports; use await import() inside run() if needed.',
  },
  {
    pattern: /\bSSTConfig\b/,
    message: 'SSTConfig is SST v2 syntax. SST v3 uses export default $config({ app, run }).',
  },
  {
    pattern: /\bstacks\s*\(/,
    message: 'stacks() is SST v2 syntax. SST v3 defines resources inside run().',
  },
  {
    pattern: /\bapp\.stack\s*\(/,
    message: 'app.stack() is SST v2 syntax. SST v3 defines resources inside run().',
  },
];

const REQUIRED_V3: Rule[] = [
  { pattern: /\$config\s*\(/, message: 'Missing export default $config({ ... }).' },
  { pattern: /\bapp\s*\(/, message: 'Missing the app(input) function inside $config.' },
  { pattern: /\brun\s*\(/, message: 'Missing the run() function inside $config.' },
];

// Returns human-readable violations; empty means the config passed.
export function findStaticViolations(sstConfig: string): string[] {
  if (!sstConfig.trim()) return ['The generated sst.config.ts is empty.'];

  const violations: string[] = [];
  for (const rule of FORBIDDEN_V2) {
    if (rule.pattern.test(sstConfig)) violations.push(rule.message);
  }
  for (const rule of REQUIRED_V3) {
    if (!rule.pattern.test(sstConfig)) violations.push(rule.message);
  }
  return violations;
}

// Formats violations as a validation error the model can act on.
export function formatStaticViolations(violations: string[]): string {
  return `Static checks failed:\n${violations.map((v) => `- ${v}`).join('\n')}`;
}

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findStaticViolations } from './staticChecks';

const VALID_V3 = `/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return { name: "my-app", removal: input?.stage === "production" ? "retain" : "remove", home: "aws" };
  },
  async run() {
    const infra = await import("./infra/storage");
    const api = new sst.aws.Function("Api", { handler: "src/api.handler", url: true, link: [infra.bucket] });
    return { url: api.url };
  },
});
`;

describe('findStaticViolations', () => {
  it('accepts a valid v3 config with a triple-slash reference and a dynamic import', () => {
    assert.deepEqual(findStaticViolations(VALID_V3), []);
  });

  it('flags top-level static imports', () => {
    const config = `import { SSTConfig } from "sst";\n${VALID_V3}`;
    const violations = findStaticViolations(config);
    assert.ok(violations.some((v) => v.includes('Top-level import')));
    assert.ok(violations.some((v) => v.includes('SSTConfig')));
  });

  it('flags side-effect and type-only imports', () => {
    assert.ok(findStaticViolations(`import "dotenv/config";\n${VALID_V3}`).length > 0);
    assert.ok(findStaticViolations(`import type { Foo } from "./foo";\n${VALID_V3}`).length > 0);
  });

  it('flags v2 stacks() and app.stack()', () => {
    const v2 = `export default { config() { return {}; }, stacks(app) { app.stack(MyStack); } };`;
    const violations = findStaticViolations(v2);
    assert.ok(violations.some((v) => v.includes('stacks()')));
    assert.ok(violations.some((v) => v.includes('app.stack()')));
    assert.ok(violations.some((v) => v.includes('$config')));
  });

  it('reports a missing run()', () => {
    const config = `export default $config({ app(input) { return { name: "x" }; } });`;
    assert.deepEqual(findStaticViolations(config), ['Missing the run() function inside $config.']);
  });

  it('reports an empty config', () => {
    assert.deepEqual(findStaticViolations('   \n'), ['The generated sst.config.ts is empty.']);
  });
});

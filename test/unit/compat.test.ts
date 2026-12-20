import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { isUntested, TESTED_UP_TO } from '../../src/host/compat.js';

describe('compat', () => {
  it('reads the tested version from the @opencode/plugin pin', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    assert.equal(TESTED_UP_TO, manifest.dependencies['@opencode/plugin']);
  });

  it('counts patch releases and unknown versions as tested', () => {
    assert.equal(isUntested('2.6.9', '2.6.3'), false);
    assert.equal(isUntested('v2.6.0-beta.1', '2.6.3'), false);
    assert.equal(isUntested('local', '2.6.3'), false);
    assert.equal(isUntested('2.5.1', '2.6.3'), false);
  });

  it('flags newer minor and major releases', () => {
    assert.equal(isUntested('2.7.0', '2.6.3'), true);
    assert.equal(isUntested('3.0.0', '2.6.3'), true);
  });
});

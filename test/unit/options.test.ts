import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULTS, parseOptions } from '../../src/options.js';

describe('parseOptions', () => {
  it('uses the defaults without options', () => {
    assert.deepEqual(parseOptions(undefined), { options: DEFAULTS, warnings: [] });
    assert.deepEqual(parseOptions({}), { options: DEFAULTS, warnings: [] });
  });

  it('takes a relative designs folder', () => {
    assert.deepEqual(parseOptions({ designs: ' design/boards ' }).options, { designs: 'design/boards' });
  });

  it('keeps the default and warns for a folder outside the project', () => {
    for (const designs of ['/tmp/x', '../x', 'a/../../x', 'C:\\x', '', 3]) {
      const { options, warnings } = parseOptions({ designs });
      assert.deepEqual(options, DEFAULTS, String(designs));
      assert.equal(warnings.length, 1, String(designs));
    }
  });

  it('warns about unknown keys and options that are not an object', () => {
    assert.match(parseOptions({ desings: 'x' }).warnings[0] ?? '', /unknown option desings/);
    assert.deepEqual(parseOptions('x').options, DEFAULTS);
    assert.equal(parseOptions('x').warnings.length, 1);
  });
});

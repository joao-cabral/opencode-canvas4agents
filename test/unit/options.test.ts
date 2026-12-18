import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULTS, parseOptions } from '../../src/options.js';

describe('parseOptions', () => {
  it('uses the defaults without options', () => {
    assert.deepEqual(parseOptions(undefined), { options: DEFAULTS, warnings: [] });
    assert.deepEqual(parseOptions({}), { options: DEFAULTS, warnings: [] });
  });

  it('takes a relative designs folder', () => {
    assert.deepEqual(parseOptions({ designs: ' design/boards ' }).options, {
      ...DEFAULTS,
      designs: 'design/boards'
    });
  });

  it('takes 1 or 2 proposals, and keeps 2 with a warning for anything else', () => {
    assert.equal(parseOptions({ proposals: 1 }).options.proposals, 1);
    assert.equal(parseOptions({ proposals: 2 }).options.proposals, 2);
    for (const proposals of [0, 3, '2', 1.5, null]) {
      const { options, warnings } = parseOptions({ proposals });
      assert.deepEqual(options, DEFAULTS, String(proposals));
      assert.match(warnings[0] ?? '', /proposals must be 1 or 2/);
    }
  });

  it('takes auto, off or an absolute detector path for designCheck, else auto with a warning', () => {
    assert.equal(parseOptions({ designCheck: 'off' }).options.designCheck, 'off');
    assert.equal(
      parseOptions({ designCheck: ' /usr/local/bin/impeccable ' }).options.designCheck,
      '/usr/local/bin/impeccable'
    );
    assert.equal(parseOptions({ designCheck: '~/bin/impeccable' }).options.designCheck, '~/bin/impeccable');
    for (const designCheck of ['on', 'bin/impeccable', '', true, 1]) {
      const { options, warnings } = parseOptions({ designCheck });
      assert.deepEqual(options, DEFAULTS, String(designCheck));
      assert.match(warnings[0] ?? '', /designCheck must be/);
    }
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

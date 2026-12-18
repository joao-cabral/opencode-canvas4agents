import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_PAGE_COLORS, normalizeColor, pageColors, typedColor } from '../../studio/src/colors.js';

describe('typedColor', () => {
  it('adds the "#" a bare hex needs', () => {
    assert.equal(typedColor('FF0000'), '#ff0000');
    assert.equal(typedColor(' f00 '), '#f00');
  });

  it('leaves everything else as typed', () => {
    assert.equal(typedColor('#ff0000'), '#ff0000');
    assert.equal(typedColor('red'), 'red');
    assert.equal(typedColor('ff00'), '#ff00');
    assert.equal(typedColor('ff000'), 'ff000');
    assert.equal(typedColor('var(--brand)'), 'var(--brand)');
  });
});

describe('normalizeColor', () => {
  it('reads hex and rgb as lowercase #rrggbb', () => {
    assert.equal(normalizeColor('#ABC'), '#aabbcc');
    assert.equal(normalizeColor('rgb(255, 0, 16)'), '#ff0010');
    assert.equal(normalizeColor('rgb(255 0 16 / 50%)'), '#ff001080');
    assert.equal(normalizeColor('rgba(0, 0, 0, 1)'), '#000000');
  });

  it('refuses what it cannot read', () => {
    assert.equal(normalizeColor('#abcde'), undefined);
    assert.equal(normalizeColor('rgb(300, 0, 0)'), undefined);
    assert.equal(normalizeColor('var(--brand)'), undefined);
  });
});

describe('pageColors', () => {
  it('lists color variables, then the literal colors the variables do not cover', () => {
    const html =
      '<style>a { color: #4F46E5; background: rgb(255, 255, 255) } p { color: #808080 }</style><p>&#123;</p>';
    const colors = pageColors(html, { '--brand': '#4f46e5', '--space': '8px' });
    assert.deepEqual(colors.variables, [['--brand', '#4f46e5']]);
    assert.deepEqual(colors.literals, ['#ffffff', '#808080']);
  });

  it('stops at the limit', () => {
    const html = Array.from({ length: 40 }, (_, index) => `#${index.toString(16).padStart(6, '0')}`).join(
      ' '
    );
    assert.equal(pageColors(html, {}).literals.length, MAX_PAGE_COLORS);
  });
});

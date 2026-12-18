import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DOT_GAP, dotTile, parseCamera } from '../../studio/src/camera.js';

describe('parseCamera', () => {
  it('reads the canvas world transform', () => {
    assert.deepEqual(parseCamera('translate(32px, -92.5px) scale(0.55)'), { x: 32, y: -92.5, zoom: 0.55 });
  });

  it('refuses other transforms', () => {
    assert.equal(parseCamera(''), undefined);
    assert.equal(parseCamera('translate(1px, 2px) scale(0)'), undefined);
  });
});

describe('dotTile', () => {
  it('scales the gap with the zoom and wraps the offset into one tile', () => {
    assert.deepEqual(dotTile({ x: 37, y: -5, zoom: 1 }), { size: DOT_GAP, x: 5, y: -5 });
    assert.equal(dotTile({ x: 0, y: 0, zoom: 2 }).size, DOT_GAP * 2);
  });

  it('leaves out rows of dots when they would crowd together', () => {
    const tile = dotTile({ x: 0, y: 0, zoom: 0.1 });
    assert.ok(tile.size >= 10);
    assert.ok(Number.isInteger(Math.log2(tile.size / (DOT_GAP * 0.1))));
  });
});

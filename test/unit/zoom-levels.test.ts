import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  changeOf,
  guessBase,
  snapZoom,
  stepOf,
  WHEEL_ZOOM,
  wheelDeltaFor,
  zoomOf
} from '../../studio/src/zoom-levels.js';

describe('snapZoom', () => {
  it('snaps a measured ratio to the nearest Chromium zoom level', () => {
    assert.equal(snapZoom(2.2 / 2), 1.1);
    assert.equal(snapZoom(1.333 / 2), 2 / 3);
    assert.equal(snapZoom(0.334), 1 / 3);
  });

  it('keeps a ratio that is near no level', () => {
    assert.equal(snapZoom(1.17), 1.17);
  });
});

describe('guessBase', () => {
  it('trusts the panel width over everything else', () => {
    const found = guessBase({ dpr: 3, panel: { width: 600, innerWidth: 400 }, stored: 3, mac: true });
    assert.deepEqual(found, { base: 2, source: 'panel' });
  });

  it('uses the stored base while the ratio is a zoom level', () => {
    assert.deepEqual(guessBase({ dpr: 2.5, stored: 2, mac: true }), { base: 2, source: 'stored' });
    assert.equal(guessBase({ dpr: 2.37, stored: 2, mac: true }).source, 'screen');
  });

  it("reads a browser window's zoom from outerWidth", () => {
    assert.deepEqual(guessBase({ dpr: 3, outerRatio: 1.5, mac: true }), { base: 2, source: 'outer' });
  });

  it('otherwise picks the screen scale that needs the smallest zoom', () => {
    assert.deepEqual(guessBase({ dpr: 2.2, outerRatio: 1, mac: true }), { base: 2, source: 'screen' });
    assert.equal(guessBase({ dpr: 2, mac: true }).base, 2);
    assert.equal(guessBase({ dpr: 1.8, mac: true }).base, 2);
    assert.equal(guessBase({ dpr: 1.5, mac: false }).base, 1.5);
  });
});

describe('changeOf', () => {
  it('tells a page zoom from a move to another screen', () => {
    assert.equal(changeOf({ dpr: 2, innerWidth: 800 }, { dpr: 2.2, innerWidth: 727 }), 'zoom');
    assert.equal(changeOf({ dpr: 2, innerWidth: 800 }, { dpr: 1, innerWidth: 800 }), 'screen');
    assert.equal(changeOf({ dpr: 2, innerWidth: 800 }, { dpr: 2, innerWidth: 640 }), 'none');
  });
});

describe('stepOf', () => {
  it('zooms the canvas by the ratio of the page zoom levels', () => {
    assert.deepEqual(stepOf(1, 1.1), { kind: 'ratio', ratio: 1.1 });
    assert.deepEqual(stepOf(5, 4), { kind: 'ratio', ratio: 0.8 });
    assert.deepEqual(stepOf(1.1, 1), { kind: 'ratio', ratio: 1 / 1.1 });
  });

  it('reads a jump back to 100% as a reset', () => {
    assert.deepEqual(stepOf(zoomOf(3, 2), 1), { kind: 'reset' });
  });

  it('is nothing when the zoom stayed', () => {
    assert.equal(stepOf(1.25, 1.25), undefined);
  });
});

describe('wheelDeltaFor', () => {
  it('is the wheel delta that zooms the canvas by the ratio', () => {
    assert.ok(Math.abs(Math.exp(-wheelDeltaFor(1.25) * WHEEL_ZOOM) - 1.25) < 1e-9);
    assert.ok(wheelDeltaFor(2) < 0);
  });
});

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { canvasOf, panelMessage, hasRoutes, routeDirectory, sameFolder } = require('../../gui/host.js') as {
  canvasOf: (url: string) => string | null;
  panelMessage: (panel: { width: number; height: number } | null) => object | null;
  hasRoutes: (app: unknown) => boolean;
  routeDirectory: (route: unknown) => string;
  sameFolder: (a: unknown, b: unknown) => boolean;
};

describe('routes', () => {
  it('uses App.Route only where the host has it and its signal', () => {
    assert.equal(hasRoutes({ Route: () => ({}), RouteChanged: { Connect: () => {} } }), true);
    assert.equal(hasRoutes({ Route: () => ({}) }), false);
    assert.equal(hasRoutes({}), false);
    assert.equal(hasRoutes(undefined), false);
  });

  it("reads a route's folder, and none on Home or Settings", () => {
    assert.equal(routeDirectory({ kind: 'session', sessionId: 's', directory: '/work/shop' }), '/work/shop');
    assert.equal(routeDirectory({ kind: 'settings' }), '');
    assert.equal(routeDirectory(null), '');
  });

  it('compares folders without trailing separators, never an empty one', () => {
    assert.equal(sameFolder('/work/shop/', '/work/shop'), true);
    assert.equal(sameFolder('/work/shop', '/work/shop2'), false);
    assert.equal(sameFolder('', ''), false);
    assert.equal(sameFolder(null, '/work'), false);
  });
});

describe('panelMessage', () => {
  it("sends the panel's size once it has one", () => {
    assert.deepEqual(panelMessage({ width: 640, height: 900 }), { type: 'panel', width: 640, height: 900 });
    assert.equal(panelMessage(null), null);
    assert.equal(panelMessage({ width: 0, height: 900 }), null);
  });
});

describe('canvasOf', () => {
  it('reads the canvas key of a studio address', () => {
    assert.equal(canvasOf('http://127.0.0.1:5000/?canvas=0123456789ab'), '0123456789ab');
    assert.equal(canvasOf('http://127.0.0.1:5000/?canvas=0123456789ab&debug=1'), '0123456789ab');
  });

  it('is null without a canvas', () => {
    assert.equal(canvasOf('http://127.0.0.1:5000/'), null);
    assert.equal(canvasOf('http://127.0.0.1:5000/?canvas=nothex'), null);
  });
});

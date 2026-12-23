import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { linkOf, canvasOf, panelOf, panelMessage, hasRoutes, routeDirectory, sameFolder } =
  require('../../gui/host.js') as {
    linkOf: (message: unknown, review?: string) => string;
    canvasOf: (url: string) => string | null;
    panelOf: (url: unknown) => string;
    panelMessage: (panel: { width: number; height: number } | null) => object | null;
    hasRoutes: (app: unknown) => boolean;
    routeDirectory: (route: unknown) => string;
    sameFolder: (a: unknown, b: unknown) => boolean;
  };

describe('links', () => {
  it("opens only this project's pages on GitHub", () => {
    const changelog = 'https://github.com/joao-cabral/opencode-canvas4agents/blob/main/CHANGELOG.md';
    assert.equal(linkOf({ url: changelog }), changelog);
    for (const url of [
      'https://example.com/',
      'https://github.com/someone/else',
      'https://github.com.example.com/joao-cabral/x/',
      'https://github.com/joao-cabral/../someone/x',
      'file:///etc/passwd',
      undefined
    ]) {
      assert.equal(linkOf({ url }), '', String(url));
    }
  });

  it("opens the review service's pages, only while the server part names it", () => {
    const review = 'https://app.canvas4agents.dev';
    const connect = `${review}/connect?user_code=ABCD-1234`;
    assert.equal(linkOf({ url: connect }, review), connect);
    assert.equal(linkOf({ url: `${review}/r/a_B-9` }, review), `${review}/r/a_B-9`);
    assert.equal(linkOf({ url: connect }), '');
    for (const url of [`${review}.example.com/`, `${review}@example.com/`, 'https://example.com/']) {
      assert.equal(linkOf({ url }, review), '', url);
    }
  });
});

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
    assert.equal(
      canvasOf('http://127.0.0.1:5000/p/AbCdEfGhIjKlMnOpQrStUvWx/?canvas=0123456789ab&file=main'),
      '0123456789ab'
    );
  });

  it("tells a panel's address apart from its query", () => {
    const panel = 'http://127.0.0.1:5000/p/AbCdEfGhIjKlMnOpQrStUvWx/';
    assert.equal(panelOf(`${panel}?canvas=0123456789ab&file=main`), panel);
    assert.notEqual(
      panelOf(`${panel}?canvas=0123456789ab`),
      panelOf('http://127.0.0.1:5000/p/other/?canvas=0123456789ab')
    );
    assert.equal(panelOf(null), '');
  });

  it('is null without a canvas', () => {
    assert.equal(canvasOf('http://127.0.0.1:5000/'), null);
    assert.equal(canvasOf('http://127.0.0.1:5000/?canvas=nothex'), null);
  });
});

describe('canvasEventAction', () => {
  const { canvasEventAction, routeSession } = require('../../gui/host.js') as {
    canvasEventAction: (data: unknown, routed: { sessionId: string; directory: string }) => string;
    routeSession: (route: unknown) => string;
  };
  const onScreen = { sessionId: 'ses_b', directory: '/work/b' };

  it("opens the Studio for the session on screen's own agent", () => {
    assert.equal(canvasEventAction({ url: 'u', sessionID: 'ses_b', directory: '/work/b' }, onScreen), 'open');
  });

  it("leaves another session's agent's request for later, even in the same folder", () => {
    assert.equal(
      canvasEventAction({ url: 'u', sessionID: 'ses_a', directory: '/work/a' }, onScreen),
      'later'
    );
    assert.equal(
      canvasEventAction({ url: 'u', sessionID: 'ses_a', directory: '/work/b' }, onScreen),
      'later'
    );
    assert.equal(
      canvasEventAction({ url: 'u', sessionID: 'ses_a' }, { sessionId: '', directory: '/work/a' }),
      'later'
    );
  });

  it('opens it as before when the server names no session', () => {
    assert.equal(canvasEventAction({ url: 'u' }, onScreen), 'open');
    assert.equal(canvasEventAction(undefined, onScreen), 'open');
  });

  it('reads the session of a route', () => {
    assert.equal(routeSession({ kind: 'session', sessionId: 'ses_b', directory: '/w' }), 'ses_b');
    assert.equal(routeSession({ kind: 'draft', directory: '/w' }), '');
    assert.equal(routeSession(undefined), '');
  });
});

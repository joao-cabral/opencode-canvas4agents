// The panel's address: the server part hands the window `/p/<token>/?canvas=<key>` (src/studio.ts),
// which reaches that project only. The page sends every API request under the same prefix, so the
// token travels in the path of each fetch and event stream, and connects to the live hub under it
// too. No DOM here, so tests can load it.

const PANEL = /^\/p\/([A-Za-z0-9_-]{16,64})(?:\/|$)/;

/** The prefix of the page's API requests: `/p/<token>` in a panel, "" elsewhere (`pnpm studio`). */
export function panelBase(pathname: string): string {
  const match = PANEL.exec(pathname);
  return match ? `/p/${match[1]}` : '';
}

/**
 * The panel's live hub connection, from the hub port the state reports:
 * `ws://127.0.0.1:<hub port>/p/<token>/live`, which the hub binds to the token's project, and none
 * while the port is unknown. Undefined outside a panel (`pnpm studio`), where the Studio's default,
 * the hub's unscoped `ws://127.0.0.1:<hub port>`, applies.
 */
export function panelLiveUrl(
  pathname: string
): ((hubPort: number | undefined) => string | undefined) | undefined {
  const base = panelBase(pathname);
  if (!base) return undefined;
  return (hubPort) => (hubPort ? `ws://127.0.0.1:${hubPort}${base}/live` : undefined);
}

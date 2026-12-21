// The panel's address: the server part hands the window `/p/<token>/?canvas=<key>` (src/studio.ts),
// which reaches that project only. The page sends every API request under the same prefix, so the
// token travels in the path of each fetch and event stream. No DOM here, so tests can load it.

/** The prefix of the page's API requests: `/p/<token>` in a panel, "" elsewhere (`pnpm studio`). */
export function panelBase(pathname: string): string {
  const match = /^\/p\/([A-Za-z0-9_-]{16,64})(?:\/|$)/.exec(pathname);
  return match ? `/p/${match[1]}` : '';
}

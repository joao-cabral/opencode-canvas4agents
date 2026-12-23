// Share in the Studio (review links): the core's `createReviewLinks`, with the rule the MCP server
// has for which service it uses. `@canvas4agents/mcp` does not export that rule
// (`review-service.ts` there), so it is repeated here. Nothing goes to the service before the
// person signs in from Share.
import { createReviewLinks, ReviewError, type ReviewLinks } from '@canvas4agents/studio/server';
import type { Runtime } from './studio.js';

/** Where Share makes its links. */
export const REVIEW_SERVICE_URL = 'https://app.canvas4agents.dev';

/**
 * The service Share uses, or `undefined` when `CANVAS4AGENTS_REVIEW_URL` is `off`; an address there
 * uses another one. The core also turns it off over HTTP, where others would share as the person
 * who runs the server; the plugin's Studio listens on this machine only.
 */
export function reviewServiceUrl(env: NodeJS.ProcessEnv): string | undefined {
  const setting = env.CANVAS4AGENTS_REVIEW_URL?.trim();
  if (setting?.toLowerCase() === 'off') return undefined;
  return setting || REVIEW_SERVICE_URL;
}

export interface Review {
  readonly links: ReviewLinks;
  /** The service's origin: the window opens its pages, and no other site's. */
  readonly origin: string;
  /** The class of the errors `links` throws, which the Studio's backend tells by `instanceof`. */
  readonly error: typeof ReviewError;
}

/**
 * Sets the runtime's review links. They are kept over a reload, with the sign-in and the syncs
 * running, unless the service or the core's code changed. An address the core refuses turns Share
 * off instead of falling back: designs must not go to a service the person did not choose.
 */
export function configureReview(
  state: Runtime,
  env: NodeJS.ProcessEnv,
  log: (message: string) => void,
  file?: string
): void {
  const url = reviewServiceUrl(env);
  if (!url) {
    delete state.review;
    return;
  }
  try {
    const { origin } = new URL(url);
    if (state.review?.origin === origin && state.review.error === ReviewError) return;
    const links = createReviewLinks({ url, ...(file ? { file } : {}) });
    state.review = { links, origin, error: ReviewError };
  } catch {
    delete state.review;
    log('CANVAS4AGENTS_REVIEW_URL must be off or an https address; Share is off');
  }
}

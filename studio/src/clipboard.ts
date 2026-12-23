// Copying in the panel. No DOM here, so tests can load it.

/**
 * `writeText` for the panel: OpenCode Desktop's web view refuses the page's own (seen on 2.6.7), so
 * the window copies the text instead (a `copy` message). Without the bridge the refusal stands.
 */
export function copyThrough(
  write: ((text: string) => Promise<void>) | undefined,
  send: () => ((payload: unknown) => void) | undefined
): (text: string) => Promise<void> {
  return async (text) => {
    try {
      if (!write) throw new Error('no clipboard');
      await write(text);
    } catch (error) {
      const post = send();
      if (!post) throw error;
      post({ type: 'copy', text });
    }
  };
}

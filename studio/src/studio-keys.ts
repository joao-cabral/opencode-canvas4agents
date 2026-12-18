// The Studio's own keys (the Insert panel's "I" and typing into its search), wherever the key
// lands: on the Studio's page or in an artboard, whose bridge forwards it to `editor.handleKey`.
//
// WORKAROUND: keys from an artboard reach the page only through `editor.handleKey`, which calls
// `editor.extensions.current.onKey` after undo and before the tools (V, H, C). The canvas owns that
// hook for its zoom keys and sets it in an effect that runs again whenever its camera changes. So
// `onKey` becomes a property here: a write keeps the canvas's handler, a read gives one that asks
// the Studio first. Remove once the editor takes extra key handlers.
import type { CanvasKeyInput, useCanvasEditor } from 'canvas4agents/react';
import { useEffect, useRef } from 'react';
import { isTextField } from './page-view.js';

type Editor = ReturnType<typeof useCanvasEditor>;
type KeyHandler = (input: CanvasKeyInput) => boolean;

function inputOf(event: KeyboardEvent): CanvasKeyInput {
  return {
    key: event.key,
    code: event.code,
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    phase: 'down'
  };
}

/** Runs `handler` for keys on the page (outside text fields) and keys forwarded by artboards. */
export function useStudioKeys(editor: Editor, handler: KeyHandler) {
  const latest = useRef(handler);
  latest.current = handler;

  const { extensions } = editor;
  useEffect(() => {
    const target = extensions.current as { onKey?: KeyHandler };
    let inner = target.onKey;
    const wrapped: KeyHandler = (input) => latest.current(input) || (inner?.(input) ?? false);
    Object.defineProperty(target, 'onKey', {
      configurable: true,
      enumerable: true,
      get: () => wrapped,
      set: (next: KeyHandler | undefined) => {
        inner = next;
      }
    });
    return () => {
      delete target.onKey;
      target.onKey = inner;
    };
  }, [extensions]);

  // Capture, before the canvas's own keys (V, H) on its root.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTextField(event.target)) return;
      if (!latest.current(inputOf(event))) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
}

/** A key that types a character (Space excepted: it is the hand). */
export function printable(input: CanvasKeyInput): boolean {
  return input.key.length === 1 && input.key !== ' ' && !input.meta && !input.ctrl && !input.alt;
}

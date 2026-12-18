// Page mode: one artboard at a time, filling the panel, still edited by the same editor (selection,
// inspector, comments, Send to chat) on the same `ArtboardCanvas`.
//
// WORKAROUND: canvas4agents/react has no page mode, no `visibleArtboards` and no camera API. Giving
// the editor only one artboard would drop the documents (and undo history) of the others and hide
// them from the agent session, so every artboard stays on the canvas: the others are hidden with
// CSS (PageModeStyle) and the camera is pointed at the page through the canvas's own "focus
// artboard" (a double click on the artboard's name, which fits its width at the top).
import type { CanvasEditor, CanvasViewport } from 'canvas4agents/react';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftIcon,
  ArtboardSwitcher,
  type ArtboardSwitcherProps,
  ChevronLeftIcon,
  ChevronRightIcon,
  MonitorIcon,
  PhoneIcon,
  SlidersIcon,
  type ViewMode
} from './artboard-switcher.js';
import { activity } from './bridge.js';
import { onHostMessage } from './host-messages.js';

/** Frames to wait for an artboard that is not on the canvas yet (a new one loading). */
const FOCUS_FRAMES = 120;
const RESIZE_DELAY_MS = 80;

const artboardSelector = (id: string) => `.c4a-artboard[data-artboard-id="${CSS.escape(id)}"]`;

export function isTextField(element: EventTarget | null): boolean {
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement)
    return !/^(button|checkbox|radio|range|submit|reset|color|file)$/.test(element.type);
  return element instanceof HTMLElement && element.isContentEditable;
}

/** Points the canvas camera at an artboard (see the workaround above). */
function focusOnCanvas(container: HTMLElement | null, id: string): boolean {
  const name = container?.querySelector<HTMLElement>(`${artboardSelector(id)} .c4a-artboard-name`);
  if (!name) return false;
  name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  return true;
}

/**
 * Canvas or page mode, the page shown, and the camera moves between them. `Shift+2` and the
 * window's `view: toggle` message switch modes; Escape with nothing selected goes back to the canvas.
 */
export function useViewMode({
  editor,
  artboards,
  main
}: {
  editor: CanvasEditor;
  artboards: readonly { id: string }[];
  main: RefObject<HTMLElement | null>;
}) {
  const [chosenMode, setChosenMode] = useState<ViewMode>('canvas');
  const [pageId, setPageId] = useState<string>();
  const ids = artboards.map((artboard) => artboard.id);
  const idsKey = ids.join('\n');
  const mode: ViewMode = ids.length ? chosenMode : 'canvas';

  // The page that went away (deleted) gives way to its neighbor.
  const lastIndex = useRef(0);
  const page =
    pageId && ids.includes(pageId) ? pageId : ids[Math.min(lastIndex.current, Math.max(0, ids.length - 1))];
  useEffect(() => {
    if (page) lastIndex.current = idsKey.split('\n').indexOf(page);
  }, [page, idsKey]);

  const live = useRef({ editor, ids, mode, page });
  live.current = { editor, ids, mode, page };

  const frame = useRef(0);
  const focus = useCallback(
    (id: string) => {
      cancelAnimationFrame(frame.current);
      let count = 0;
      const attempt = () => {
        if (focusOnCanvas(main.current, id)) {
          activity();
          // Keeps the selected element in view after the camera moved.
          frame.current = requestAnimationFrame(() => {
            frame.current = requestAnimationFrame(() => {
              const { editor } = live.current;
              const selection = editor.selection;
              if (selection?.artboardId === id) editor.extensions.current.reveal?.(id, selection.node.rect);
            });
          });
          return;
        }
        if (++count < FOCUS_FRAMES) frame.current = requestAnimationFrame(attempt);
      };
      attempt();
    },
    [main]
  );
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const setMode = useCallback((next: ViewMode) => {
    const { editor, ids } = live.current;
    if (next === 'page') {
      const active = editor.activeArtboardId;
      setPageId((current) => (active && ids.includes(active) ? active : (current ?? ids[0])));
    }
    setChosenMode(next);
    activity();
  }, []);
  const toggle = useCallback(() => setMode(live.current.mode === 'page' ? 'canvas' : 'page'), [setMode]);

  /** Shows an artboard: the page in page mode, the camera on it on the canvas. */
  const choose = useCallback(
    (id: string) => {
      if (live.current.mode === 'page') {
        setPageId(id);
        if (id === live.current.page) focus(id);
      } else {
        live.current.editor.selectArtboard(id);
        focus(id);
      }
    },
    [focus]
  );

  // An artboard being made shows up with the next state poll; it is chosen then.
  const [pending, setPending] = useState<string>();
  useEffect(() => {
    if (!pending || !idsKey.split('\n').includes(pending)) return;
    setPending(undefined);
    choose(pending);
  }, [pending, idsKey, choose]);

  // The camera follows the page, its width (desktop / mobile) and the panel's width.
  const viewport = editor.viewport;
  useEffect(() => {
    void viewport;
    if (mode === 'page' && page) focus(page);
  }, [mode, page, viewport, focus]);
  useEffect(() => {
    // The canvas viewport, which a side panel narrows.
    const element = main.current?.querySelector<HTMLElement>('.c4a-viewport') ?? main.current;
    if (mode !== 'page' || !element) return;
    let width = element.clientWidth;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      // After the canvas took its new size (it measures the box in its own observer).
      clearTimeout(timer);
      timer = setTimeout(() => {
        const { page } = live.current;
        if (page) focus(page);
      }, RESIZE_DELAY_MS);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [mode, main, focus]);

  // A comment thread opened from the comments panel on another artboard turns the page.
  const threadArtboard = editor.threadComment?.artboardId;
  useEffect(() => {
    if (mode === 'page' && threadArtboard) setPageId(threadArtboard);
  }, [mode, threadArtboard]);

  // Escape with nothing selected or open, from the canvas or an artboard (through the editor)...
  useEffect(() => {
    const extensions = editor.extensions.current;
    extensions.onEscapeIdle = () => {
      if (live.current.mode !== 'page') return false;
      setMode('canvas');
      return true;
    };
    return () => {
      extensions.onEscapeIdle = undefined;
    };
  }, [editor.extensions, setMode]);

  // ...and the page's own keys: Escape outside the canvas, Shift+2 anywhere but a text field.
  // Capture, so host-messages.ts sees Shift+2 as handled and drops the window's echo of it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextField(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.shiftKey && event.code === 'Digit2') {
        event.preventDefault();
        toggle();
        return;
      }
      // Fit in page mode fits the page, not the whole canvas.
      if (event.shiftKey && event.code === 'Digit1' && live.current.mode === 'page' && live.current.page) {
        event.preventDefault();
        event.stopPropagation();
        focus(live.current.page);
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || live.current.mode !== 'page') return;
      const target = event.target;
      if (isTextField(target) || live.current.editor.selection) return;
      if (target instanceof Element && target.closest('.c4a-canvas, [data-c4a-overlay], [role="dialog"]'))
        return;
      event.preventDefault();
      setMode('canvas');
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keydown', onEscape);
    };
  }, [toggle, focus, setMode]);

  useEffect(
    () =>
      onHostMessage((message) => {
        if (message.type === 'view' && message.action === 'toggle') toggle();
      }),
    [toggle]
  );

  const step = useCallback(
    (by: number) => {
      const { ids, page } = live.current;
      const next = ids[(ids.indexOf(page ?? '') + by + ids.length) % ids.length];
      if (next) choose(next);
    },
    [choose]
  );

  return {
    mode,
    /** The artboard page mode shows. */
    page,
    setMode,
    toggle,
    choose,
    /** Chooses an artboard as soon as it is on the canvas (a new one). */
    follow: setPending,
    step,
    /** Fits the page again (the fit key in page mode). */
    refocus: useCallback(() => {
      if (live.current.page) focus(live.current.page);
    }, [focus])
  };
}

export type ViewModeState = ReturnType<typeof useViewMode>;

/** Hides every artboard but the page (views.css hides the page's own header). */
export function PageModeStyle({ id }: { id: string }) {
  return (
    <style>{`.studio-main[data-view="page"] .c4a-artboard:not([data-artboard-id="${CSS.escape(id)}"]) { display: none; }`}</style>
  );
}

export type PageHeaderProps = {
  switcher: ArtboardSwitcherProps;
  /** The project's canvas files. */
  files: ArtboardSwitcherProps;
  count: number;
  onBack: () => void;
  onStep: (by: number) => void;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  /** The artboard's actions (Chat, Delete), as on the canvas. */
  actions: ReactNode;
  viewport: CanvasViewport;
  onViewport: (viewport: CanvasViewport) => void;
};

/** The bar above the page: back, the switcher, the artboard's actions and its width. */
export function PageHeader({
  switcher,
  files,
  count,
  onBack,
  onStep,
  settingsOpen,
  onToggleSettings,
  actions,
  viewport,
  onViewport
}: PageHeaderProps) {
  return (
    <div aria-label="Page" className="c4a-root studio-page-header" role="toolbar">
      <button
        className="c4a-button studio-page-back"
        onClick={onBack}
        title="Back to the canvas (Esc)"
        type="button"
      >
        <ArrowLeftIcon size={14} />
        <kbd className="studio-kbd">Esc</kbd>
      </button>
      <span className="studio-page-divider" />
      <ArtboardSwitcher {...files} noun="file" triggerClassName="c4a-button studio-page-switcher" />
      <span className="studio-page-divider" />
      <ArtboardSwitcher {...switcher} triggerClassName="c4a-button studio-page-switcher" />
      <button
        aria-label="Previous artboard"
        className="c4a-icon-button"
        disabled={count < 2}
        onClick={() => onStep(-1)}
        title="Previous artboard"
        type="button"
      >
        <ChevronLeftIcon size={14} />
      </button>
      <button
        aria-label="Next artboard"
        className="c4a-icon-button"
        disabled={count < 2}
        onClick={() => onStep(1)}
        title="Next artboard"
        type="button"
      >
        <ChevronRightIcon size={14} />
      </button>
      <span className="studio-spacer" />
      <button
        aria-label="Artboard settings"
        aria-pressed={settingsOpen}
        className="c4a-icon-button"
        onClick={onToggleSettings}
        title="Artboard settings"
        type="button"
      >
        <SlidersIcon size={14} />
      </button>
      {actions}
      <span className="studio-page-divider" />
      <div className="studio-segmented">
        <button
          aria-label="Desktop"
          aria-pressed={viewport === 'desktop'}
          onClick={() => onViewport('desktop')}
          title="Desktop width"
          type="button"
        >
          <MonitorIcon size={14} />
        </button>
        <button
          aria-label="Mobile"
          aria-pressed={viewport === 'mobile'}
          onClick={() => onViewport('mobile')}
          title="Mobile width"
          type="button"
        >
          <PhoneIcon size={14} />
        </button>
      </div>
    </div>
  );
}

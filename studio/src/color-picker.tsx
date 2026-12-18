// WORKAROUND: canvas4agents' color field (`.c4a-color`: the element bar's text and background
// colors, the border color, and the Inspector's color rows) picks with a native
// `<input type="color">`, and the native picker does not open in OpenCode Desktop's offscreen
// embed. The field has no option for another picker, so a click on its swatch is cancelled here
// (no native picker) and this panel opens next to it: the page's own colors (its `:root` color
// variables and the colors its HTML uses), a palette and a hex field. A choice goes through the
// field's own text input (value, then Enter), so the field applies it as it applies a typed
// color: same command (`applyStyle`), same property, scope and undo step. The panel is portaled
// into the field's popover when there is one, so that popover's outside click does not close it.
// It also adds the "#" a bare typed hex ("ff0000") needs, which the field otherwise drops without
// a word. Remove once canvas4agents' color field takes an in-page picker.
import type { CanvasEditor } from 'canvas4agents/react';
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { normalizeColor, PALETTE, type PageColors, pageColors, typedColor } from './colors.js';

const FIELD = '.c4a-color';
const FIELD_TEXT = `${FIELD} input.c4a-input`;
const GAP = 6;
const MARGIN = 8;
const FOLLOW_MS = 200;

type Open = { field: HTMLElement; host: HTMLElement };

/** Sets an input's value as typing would, so React's `onChange` sees it. */
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Commits `value` through the field's own text input: the field validates and applies it. */
async function commitThroughField(field: HTMLElement, value: string) {
  const input = field.querySelector<HTMLInputElement>('input.c4a-input');
  if (!input) return;
  typeInto(input, value);
  // React applies the draft from the input event before the next frame; Enter then commits it.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
  );
}

/** What the field shows now: a hex or rgb, or a variable name ("--brand"). */
function fieldValue(field: HTMLElement) {
  return field.querySelector<HTMLInputElement>('input.c4a-input')?.value.trim() ?? '';
}

function embedded() {
  try {
    return typeof (window.opencode ?? window.top?.opencode)?.postMessage === 'function';
  } catch {
    return false;
  }
}

/** The in-page picker of every canvas4agents color field. */
export function ColorPicker({ editor }: { editor: CanvasEditor }) {
  const [open, setOpen] = useState<Open | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    // The swatch is a label over a transparent `type=color` input: cancelling the click keeps the
    // native picker closed (a keyboard activation of the input is a click too).
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const swatch = target?.closest<HTMLElement>(`${FIELD} .c4a-swatch`);
      if (!swatch) return;
      event.preventDefault();
      const field = swatch.closest<HTMLElement>(FIELD);
      if (!field || field.querySelector('input:disabled')) return;
      setOpen((current) =>
        current?.field === field
          ? null
          : { field, host: field.closest<HTMLElement>('[data-c4a-overlay]') ?? document.body }
      );
    };
    // "ff0000" gets its "#" as it is typed, before the field's own handler reads the value.
    const onInput = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !input.matches(FIELD_TEXT)) return;
      const fixed = typedColor(input.value);
      if (fixed === input.value.trim() || fixed.length !== input.value.trim().length + 1) return;
      const caret = input.selectionStart ?? input.value.length;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, fixed);
      input.setSelectionRange(caret + 1, caret + 1);
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('input', onInput, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('input', onInput, true);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) return;
      const panel = document.querySelector('.studio-color-picker');
      if (panel?.contains(target) || open.field.querySelector('.c4a-swatch')?.contains(target)) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    // The field went away (its popover closed, another element was selected).
    const observer = new MutationObserver(() => {
      if (!open.field.isConnected) close();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const artboardId = editor.selection?.artboardId ?? editor.activeArtboardId;
  const { commandsFor, htmlOf } = editor;
  const [colors, setColors] = useState<PageColors>({ variables: [], literals: [] });
  useEffect(() => {
    if (!open || !artboardId) return;
    let alive = true;
    const html = htmlOf(artboardId);
    setColors(pageColors(html, {}));
    void commandsFor(artboardId)
      .getRootVariables()
      .then((variables) => alive && setColors(pageColors(html, variables)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, artboardId, commandsFor, htmlOf]);

  if (!open) return null;
  return createPortal(
    <PickerPanel colors={colors} field={open.field} onClose={() => setOpen(null)} />,
    open.host
  );
}

function PickerPanel({
  field,
  colors,
  onClose
}: {
  field: HTMLElement;
  colors: PageColors;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(() => fieldValue(field));
  const [draft, setDraft] = useState<string | null>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    const place = () => {
      const anchor = (field.querySelector('.c4a-swatch') ?? field).getBoundingClientRect();
      const box = panel.current?.getBoundingClientRect();
      if (!box) return;
      const below = anchor.bottom + GAP;
      const top =
        below + box.height <= innerHeight - MARGIN || anchor.top - GAP - box.height < MARGIN
          ? below
          : anchor.top - GAP - box.height;
      const left = Math.max(MARGIN, Math.min(anchor.left, innerWidth - MARGIN - box.width));
      setStyle({ top: Math.max(MARGIN, top), left });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [field]);

  useEffect(() => {
    panel.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    // The field shows the applied value once the editor answered (or an undo changed it).
    const timer = setInterval(() => setCurrent(fieldValue(field)), FOLLOW_MS);
    return () => clearInterval(timer);
  }, [field]);

  const choose = useCallback((value: string) => commitThroughField(field, value), [field]);

  const currentHex = normalizeColor(current);
  const currentVariable = current.startsWith('--') ? current : undefined;
  const typed = draft === null ? undefined : typedColor(draft);
  const native = embedded() ? null : field.querySelector<HTMLInputElement>('input[type="color"]');

  const swatch = (value: string, label: string, commit: string, pressed: boolean) => (
    <button
      aria-label={label}
      aria-pressed={pressed}
      className="studio-color-swatch"
      key={label}
      onClick={() => void choose(commit)}
      style={{ '--studio-swatch': value } as CSSProperties}
      title={label}
      type="button"
    />
  );

  return (
    <div
      aria-label="Color picker"
      className="c4a-root studio-color-picker"
      data-c4a-overlay=""
      ref={panel}
      role="dialog"
      // Its clicks must not reach the canvas or the element bar behind it.
      onPointerDown={(event) => event.stopPropagation()}
      style={style}
    >
      {colors.variables.length || colors.literals.length ? (
        <>
          <p className="studio-color-heading">This page</p>
          <div className="studio-color-grid">
            {colors.variables.map(([name, value]) =>
              swatch(value, `var(${name})`, `var(${name})`, currentVariable === name)
            )}
            {colors.literals.map((value) =>
              swatch(value, value, value, !currentVariable && currentHex === value)
            )}
          </div>
        </>
      ) : null}
      <p className="studio-color-heading">Palette</p>
      <div className="studio-color-grid">
        {PALETTE.map((value) => swatch(value, value, value, !currentVariable && currentHex === value))}
        {swatch('transparent', 'transparent', 'transparent', current === 'transparent')}
      </div>
      <div className="studio-color-row">
        <span
          className="studio-color-preview"
          style={
            {
              '--studio-swatch':
                (typed && normalizeColor(typed)) ??
                colors.variables.find(([name]) => name === currentVariable)?.[1] ??
                currentHex ??
                'transparent'
            } as CSSProperties
          }
        />
        <input
          aria-label="Hex color"
          className="c4a-input studio-color-hex"
          onBlur={() => setDraft(null)}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && typed) {
              event.preventDefault();
              void choose(typed);
              setDraft(null);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
            }
          }}
          placeholder="#rrggbb"
          spellCheck={false}
          value={draft ?? (currentVariable ? `var(${currentVariable})` : (currentHex ?? current))}
        />
        {native ? (
          <button
            className="studio-color-more"
            onClick={() => {
              try {
                native.showPicker();
              } catch {}
            }}
            title="Open the system color picker"
            type="button"
          >
            More
          </button>
        ) : null}
      </div>
    </div>
  );
}

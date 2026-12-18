// The Insert panel: the project's own components first ("Project", project-components.ts), then
// every component of the wireframe library (library.ts), opened by the Components button of the
// canvas's bottom toolbar (or I). Picking one starts the canvas's own insert mode for it (click where it goes on
// an artboard), and dragging one onto an artboard inserts it where it drops, the same flow as the
// toolbar's insert buttons.
import { type CanvasInsertable, DEFAULT_INSERTABLES, type useCanvasEditor } from 'canvas4agents/react';
import {
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  hiddenToolbarCss,
  LIBRARY,
  LIBRARY_GROUPS,
  type LibraryGroup,
  type LibraryItem,
  searchLibrary,
  TOOLBAR_KINDS
} from './library.js';
import type { ProjectItem } from './project-components.js';

type Editor = ReturnType<typeof useCanvasEditor>;

/** Toolbar items first, in `TOOLBAR_KINDS` order, then the rest of the library. */
const ORDERED = [
  ...TOOLBAR_KINDS.flatMap((kind) => LIBRARY.filter((item) => item.kind === kind)),
  ...LIBRARY.filter((item) => !TOOLBAR_KINDS.includes(item.kind))
];

/**
 * The library as the editor's insertables: all of them, so insert mode works for any kind (the
 * editor inserts only kinds of this list); LibraryToolbarStyle hides all but the toolbar's few.
 */
export const LIBRARY_INSERTABLES: readonly CanvasInsertable[] = ORDERED.map((item) => ({
  kind: item.kind,
  label: item.label,
  html: () => item.html,
  placement: item.placement,
  ...(item.after ? { after: item.after } : {}),
  // The toolbar's few keep canvas4agents' own icons (same kinds as its defaults).
  icon: DEFAULT_INSERTABLES.find((entry) => entry.kind === item.kind)?.icon
}));

/** The project's components as insertables (the panel refuses the ones past the insert limit). */
export function projectInsertables(items: readonly ProjectItem[]): CanvasInsertable[] {
  return items
    .filter((item) => !item.tooLarge)
    .map((item) => ({
      kind: item.kind,
      label: item.label,
      html: () => item.html,
      placement: item.placement
    }));
}

/** Keeps only the toolbar's few insert buttons visible. */
export function LibraryToolbarStyle({ project = [] }: { project?: readonly ProjectItem[] }) {
  return <style>{hiddenToolbarCss([...LIBRARY, ...project], TOOLBAR_KINDS)}</style>;
}

/** The project's components as the panel shows them. */
export type ProjectLibrary = {
  items: readonly ProjectItem[];
  /** The Components file's name, or null when the project has none. */
  file: string | null;
  loaded: boolean;
  limit: number;
};

/** Four shapes in a grid: the library of components. */
const ComponentsIcon = () => (
  <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 24 24" width="16">
    <g stroke="currentColor" strokeLinejoin="round" strokeWidth="1.8">
      <rect height="7" rx="1.5" width="7" x="3.5" y="3.5" />
      <circle cx="17" cy="7" r="3.6" />
      <path d="M7 13.4l3.8 6.6H3.2z" />
      <path d="M17 13.2l3.6 3.6-3.6 3.6-3.6-3.6z" />
    </g>
  </svg>
);

/** The key that opens the Insert panel; canvas4agents uses V, H and C. */
export const LIBRARY_KEY = 'i';

/** The toolbar's Components button (`toolbarExtras`). */
export function LibraryButton({
  open,
  disabled,
  onToggle
}: {
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <span className="c4a-toolbar-separator" />
      <button
        aria-expanded={open}
        aria-label="Components"
        aria-pressed={open}
        className="c4a-tool studio-library-toggle"
        data-tooltip="Components"
        data-tooltip-keys={LIBRARY_KEY.toUpperCase()}
        disabled={disabled}
        onClick={onToggle}
        type="button"
      >
        <ComponentsIcon />
      </button>
    </>
  );
}

/** What the Studio's keys do to the open panel (studio-keys.ts): focus the search, or type in it. */
export type LibraryKeys = { type: (text: string) => void };

/** A section of the panel: all, the project's components, or one group of the library. */
export type LibrarySection = 'All' | LibraryGroup;
const SECTION_LABELS: Partial<Record<LibrarySection, string>> = { 'Free shapes': 'Shapes' };

export function LibraryPanel({
  editor,
  onClose,
  onStatus,
  project,
  keys
}: {
  editor: Editor;
  onClose: () => void;
  onStatus: (text: string) => void;
  project: ProjectLibrary;
  /** Filled by the panel while it is open. */
  keys: RefObject<LibraryKeys | null>;
}) {
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<LibrarySection>('All');
  const [dragging, setDragging] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const found = useMemo(
    () => searchLibrary(query).filter((item) => section === 'All' || item.group === section),
    [query, section]
  );
  const ownFound = useMemo(
    () =>
      section === 'All' || section === 'Project'
        ? (searchLibrary(query, project.items) as ProjectItem[])
        : [],
    [query, section, project.items]
  );
  const showProject = project.loaded && project.items.length > 0;
  const sections: LibrarySection[] = [
    'All',
    ...(showProject ? (['Project'] as const) : []),
    ...LIBRARY_GROUPS
  ];
  useEffect(() => {
    if (section === 'Project' && !showProject) setSection('All');
  }, [section, showProject]);

  // The search is not focused when the panel opens (keys stay the canvas's); a click, "/" or a
  // typed character focuses it (studio-keys.ts).
  useEffect(() => {
    keys.current = {
      type: (text) => {
        search.current?.focus();
        if (text) setQuery((current) => current + text);
      }
    };
    return () => {
      keys.current = null;
    };
  }, [keys]);

  // Closing with the keyboard inside the panel gives it back to the canvas, so V, H and C work.
  useEffect(() => {
    const element = panel.current;
    return () => {
      const focused = document.activeElement;
      if (focused === document.body || (focused && element?.contains(focused)))
        document.querySelector<HTMLElement>('.c4a-canvas')?.focus({ preventScroll: true });
    };
  }, []);

  // A drop on an artboard inserts and ends insert mode: the panel's job is done. (The drag's own
  // `dragend` is not enough: it may not come when the drop lands in an artboard's frame.)
  const { insertMode } = editor;
  useEffect(() => {
    if (dragging && !insertMode) onClose();
  }, [dragging, insertMode, onClose]);

  // Closes on Escape and on a press outside it (but not on the button that toggles it).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (panel.current?.contains(target) || target?.closest?.('.studio-library-toggle')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [onClose]);

  const ensureArtboard = () => {
    if (!editor.activeArtboardId && editor.artboards[0]) editor.selectArtboard(editor.artboards[0].id);
  };

  const pick = (item: LibraryItem) => {
    if ((item as Partial<ProjectItem>).tooLarge) {
      const size = (item as ProjectItem).size;
      onStatus(
        `${item.label} has ${size} characters; the canvas inserts up to ${project.limit}. Copy it from the Components file instead`
      );
      return;
    }
    ensureArtboard();
    editor.toggleInsert(item.kind, true);
    onStatus(`Click where the ${item.label.toLowerCase()} goes. Shift + click places more, Esc cancels`);
    onClose();
  };

  return (
    <div
      aria-label="Insert a component"
      className="c4a-root studio-library"
      data-dragging={dragging || undefined}
      ref={panel}
      role="dialog"
    >
      <div className="studio-library-header">
        <input
          aria-label="Search components"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const first = ownFound.find((item) => !item.tooLarge) ?? found[0];
            if (event.key === 'Enter' && first) pick(first);
          }}
          placeholder="Search components"
          ref={search}
          type="search"
          value={query}
        />
        <SectionChips current={section} onChange={setSection} sections={sections} />
      </div>
      <div className="studio-library-body">
        {(query && !project.items.length) || (section !== 'All' && section !== 'Project') ? null : (
          <ProjectGroup
            items={ownFound}
            onPick={pick}
            onDragEnd={(event) => {
              setDragging(false);
              if (event.dataTransfer.dropEffect === 'none') editor.setTool('select');
            }}
            onDragStart={(event, item) => {
              if (item.tooLarge) {
                event.preventDefault();
                pick(item);
                return;
              }
              ensureArtboard();
              event.dataTransfer.setData('text/plain', item.kind);
              event.dataTransfer.effectAllowed = 'copy';
              editor.toggleInsert(item.kind, true);
              requestAnimationFrame(() => setDragging(true));
            }}
            pressed={(kind) => editor.insertMode && editor.insertKind === kind}
            project={project}
            query={query}
          />
        )}
        {found.length || ownFound.length || !query ? null : (
          <p className="studio-library-empty">
            No component matches “{query}”
            {section === 'All' ? '' : ` in ${SECTION_LABELS[section] ?? section}`}.
          </p>
        )}
        {LIBRARY_GROUPS.map((group) => {
          const items = found.filter((item) => item.group === group);
          if (!items.length) return null;
          return (
            <section aria-label={group} className="studio-library-group" key={group}>
              <h3>{group}</h3>
              <div className="studio-library-grid">
                {items.map((item) => (
                  <button
                    aria-pressed={editor.insertMode && editor.insertKind === item.kind}
                    className="studio-library-item"
                    draggable
                    key={item.kind}
                    onClick={() => pick(item)}
                    onDragEnd={(event) => {
                      // Dropped elsewhere: insert mode ends and the panel shows again.
                      setDragging(false);
                      if (event.dataTransfer.dropEffect === 'none') editor.setTool('select');
                    }}
                    onDragStart={(event) => {
                      ensureArtboard();
                      event.dataTransfer.setData('text/plain', item.kind);
                      event.dataTransfer.effectAllowed = 'copy';
                      editor.toggleInsert(item.kind, true);
                      // The panel lets the drop through to the artboard under it.
                      requestAnimationFrame(() => setDragging(true));
                    }}
                    data-tooltip="Click, then click on an artboard, or drag it there"
                    type="button"
                  >
                    <Preview item={item} />
                    <span className="studio-library-label">{item.label}</span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One chip per section, in a row that scrolls sideways when the panel is narrow. Arrow keys move
 * between them (one tab stop), Enter or Space chooses.
 */
function SectionChips({
  sections,
  current,
  onChange
}: {
  sections: readonly LibrarySection[];
  current: LibrarySection;
  onChange: (section: LibrarySection) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const edge = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : -1;
    if (!step && edge < 0) return;
    event.preventDefault();
    const at = sections.indexOf(current);
    const next = sections[edge >= 0 ? edge : (at + step + sections.length) % sections.length];
    if (!next) return;
    onChange(next);
    requestAnimationFrame(() => {
      const chip = row.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      chip?.focus();
      chip?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  };
  return (
    <div
      aria-label="Sections"
      className="studio-library-chips"
      onKeyDown={onKeyDown}
      ref={row}
      role="toolbar"
    >
      {sections.map((section) => (
        <button
          aria-pressed={section === current}
          className="studio-library-chip"
          key={section}
          onClick={() => onChange(section)}
          tabIndex={section === current ? 0 : -1}
          type="button"
        >
          {SECTION_LABELS[section] ?? section}
        </button>
      ))}
    </div>
  );
}

/** The "Project" group: the project's components, or how to get some. */
function ProjectGroup({
  project,
  items,
  query,
  onPick,
  onDragStart,
  onDragEnd,
  pressed
}: {
  project: ProjectLibrary;
  items: readonly ProjectItem[];
  query: string;
  onPick: (item: ProjectItem) => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>, item: ProjectItem) => void;
  onDragEnd: (event: DragEvent<HTMLButtonElement>) => void;
  pressed: (kind: string) => boolean;
}) {
  if (query && !items.length) return null;
  return (
    <section aria-label="Project" className="studio-library-group" data-project>
      <h3>Project</h3>
      {!project.loaded ? (
        <p className="studio-library-note">Loading the project's components…</p>
      ) : !project.items.length ? (
        <p className="studio-library-note">
          {project.file
            ? `No marked components in "${project.file}" yet. Mark them with data-component="Name" (uppercase first letter) and data-variant, or ask the agent.`
            : 'No project components yet. Ask the agent to build the "Components" file from your code: its components then show here.'}
        </p>
      ) : (
        <div className="studio-library-grid">
          {items.map((item) => (
            <button
              aria-disabled={item.tooLarge || undefined}
              aria-pressed={pressed(item.kind)}
              className="studio-library-item"
              data-too-large={item.tooLarge || undefined}
              draggable={!item.tooLarge}
              key={item.kind}
              onClick={() => onPick(item)}
              onDragEnd={onDragEnd}
              onDragStart={(event) => onDragStart(event, item)}
              title={
                item.tooLarge
                  ? `${item.name} (${item.variant}): ${item.size} characters, over the canvas's ${project.limit}-character insert limit. Copy it from the Components file.`
                  : `${item.name} (${item.variant}), from ${item.artboard}: click, then click on an artboard, or drag it there`
              }
              type="button"
            >
              <FramePreview html={item.html} />
              <span className="studio-library-label">
                {item.name}
                {item.variant !== 'default' ? <small> · {item.variant}</small> : null}
                {item.tooLarge ? <small> · too large</small> : null}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * A project component's preview: its HTML is the user's, so it renders in a sandboxed frame (no
 * scripts, an opaque origin), never in the Studio's own document. The frame renders it at
 * `FRAME_WIDTH` px and is scaled into the tile.
 */
function FramePreview({ html }: { html: string }) {
  const scale = TILE_WIDTH / FRAME_WIDTH;
  return (
    <span aria-hidden="true" className="studio-library-preview" style={{ height: TILE_HEIGHT }}>
      <iframe
        sandbox=""
        srcDoc={`<!doctype html><meta charset="utf-8"><style>html{background:#fff;color-scheme:light}body{margin:0;padding:16px;overflow:hidden;color:#18181b;font:16px/1.5 system-ui,sans-serif}</style>${html}`}
        style={{
          width: FRAME_WIDTH,
          height: TILE_HEIGHT / scale,
          border: 0,
          transform: `scale(${scale})`,
          transformOrigin: '0 0',
          pointerEvents: 'none'
        }}
        tabIndex={-1}
        title="Preview"
      />
    </span>
  );
}

const FRAME_WIDTH = 320;
const TILE_WIDTH = 120;
/** Empty containers are invisible: their previews outline them. */
const EMPTY_OUTLINE =
  '.stage :is([data-component],[data-c4a-column]):empty{outline:1px dashed #ffffff55;outline-offset:-1px;min-height:48px}';
const TILE_HEIGHT = 68;

/**
 * The component itself, scaled into its tile, in a shadow root so the Studio's styles do not
 * reach it. Its HTML is the library's own constant, not user content.
 */
function Preview({ item }: { item: LibraryItem }) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    const scale = Math.min(1, TILE_WIDTH / item.preview);
    root.innerHTML = `<style>:host{all:initial;display:block;width:100%;height:100%;overflow:hidden;color:#ececed;font:16px/1.5 system-ui,sans-serif}.stage{width:${item.preview}px;padding:${Math.round(8 / scale)}px;box-sizing:border-box;transform:scale(${scale});transform-origin:0 0}${item.group === 'Structure' ? EMPTY_OUTLINE : ''}</style><div class="stage">${item.html}</div>`;
    // Small components are centered in their tile.
    const stage = root.querySelector<HTMLElement>('.stage');
    if (stage && scale === 1) {
      stage.style.display = 'flex';
      stage.style.flexDirection = 'column';
      stage.style.alignItems = 'flex-start';
    }
  }, [item]);
  return (
    <span aria-hidden="true" className="studio-library-preview" ref={host} style={{ height: TILE_HEIGHT }} />
  );
}

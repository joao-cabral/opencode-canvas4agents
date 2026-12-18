// The artboard switcher (name ⌄: the list, New artboard, and Duplicate / Rename / Delete per row),
// the same switcher for the project's canvas files, and the Canvas / Page toggle. Popover and MenuItem come from canvas4agents/react; its icons and
// MenuSeparator are not exported, so the few used here are redrawn in the same style.
import { MenuItem, Popover, usePopover } from 'canvas4agents/react';
import { type FormEvent, type ReactNode, type SVGProps, useRef, useState } from 'react';
import './views.css';

export type ViewMode = 'canvas' | 'page';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

function icon(paths: ReactNode) {
  // biome-ignore lint/correctness/noComponentHookFactories: each icon is made once at module load, never during render.
  return function Icon({ size = 16, ...props }: IconProps) {
    return (
      <svg
        aria-hidden="true"
        fill="none"
        height={size}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        viewBox="0 0 24 24"
        width={size}
        {...props}
      >
        {paths}
      </svg>
    );
  };
}

export const ChevronDownIcon = icon(<path d="M6 9l6 6 6-6" />);
export const ChevronLeftIcon = icon(<path d="M15 6l-6 6 6 6" />);
export const ChevronRightIcon = icon(<path d="M9 6l6 6-6 6" />);
export const CheckIcon = icon(<path d="M5 12l5 5 9-10" />);
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const FileIcon = icon(
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </>
);
export const CopyIcon = icon(
  <>
    <rect height="12" rx="2" width="12" x="8" y="8" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </>
);
export const PencilIcon = icon(<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />);
export const TrashIcon = icon(<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />);
export const MoreIcon = icon(
  <>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </>
);
export const GridIcon = icon(
  <>
    <rect height="7" rx="1.5" width="7" x="3.5" y="3.5" />
    <rect height="7" rx="1.5" width="7" x="13.5" y="3.5" />
    <rect height="7" rx="1.5" width="7" x="3.5" y="13.5" />
    <rect height="7" rx="1.5" width="7" x="13.5" y="13.5" />
  </>
);
export const SquareIcon = icon(<rect height="16" rx="2" width="16" x="4" y="4" />);
export const ArrowLeftIcon = icon(<path d="M19 12H5M11 6l-6 6 6 6" />);
export const SlidersIcon = icon(
  <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4" />
);
export const MonitorIcon = icon(
  <>
    <rect height="12" rx="2" width="18" x="3" y="4" />
    <path d="M8 20h8M12 16v4" />
  </>
);
export const PhoneIcon = icon(
  <>
    <rect height="18" rx="2" width="10" x="7" y="3" />
    <path d="M11 18h2" />
  </>
);

export type SwitcherItem = {
  /** Hub id (`<canvasKey>:<id>`). */
  id: string;
  /** What the list shows (`group · name`). */
  label: string;
  /** The name alone, as Rename edits it. */
  name: string;
};

export type ArtboardSwitcherProps = {
  items: readonly SwitcherItem[];
  currentId: string | undefined;
  onChoose: (id: string) => void;
  onCreate: () => void;
  onDuplicate: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** Classes of the trigger (`c4a-tool` in the canvas pill). */
  triggerClassName?: string;
  /** What the list holds: the artboards of the file (default) or the project's canvas files. */
  noun?: 'artboard' | 'file';
};

const WORDS = {
  artboard: {
    list: 'Artboards',
    none: 'No artboard',
    create: 'New artboard',
    actions: 'Artboard actions',
    rename: 'Rename artboard',
    remove: 'Delete artboard',
    removeText: 'Its file is deleted too. You cannot undo this.'
  },
  file: {
    list: 'Canvas files',
    none: 'No file',
    create: 'New file',
    actions: 'File actions',
    rename: 'Rename file',
    remove: 'Delete file',
    removeText: 'Its artboards and comments are deleted too. You cannot undo this.'
  }
} as const;

type Dialog = { kind: 'rename' | 'delete'; item: SwitcherItem };

/** The current artboard's name with a chevron; opens the list of artboards. */
export function ArtboardSwitcher({
  items,
  currentId,
  onChoose,
  onCreate,
  onDuplicate,
  onRename,
  onDelete,
  triggerClassName = 'c4a-tool',
  noun = 'artboard'
}: ArtboardSwitcherProps) {
  const words = WORDS[noun];
  const menu = usePopover();
  const more = usePopover();
  const [moreFor, setMoreFor] = useState<SwitcherItem>();
  const [dialog, setDialog] = useState<Dialog>();
  const [draft, setDraft] = useState('');
  const current = items.find((item) => item.id === currentId);
  const moreOpen = useRef(false);
  moreOpen.current = more.open;

  const closeAll = () => {
    more.setOpen(false);
    menu.setOpen(false);
  };
  const openDialog = (kind: Dialog['kind'], item: SwitcherItem) => {
    closeAll();
    setDraft(item.name);
    setDialog({ kind, item });
  };
  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    if (!dialog || !draft.trim()) return;
    if (draft.trim() !== dialog.item.name) onRename(dialog.item.id, draft.trim());
    setDialog(undefined);
  };

  return (
    <>
      <button
        aria-expanded={menu.open}
        aria-haspopup="menu"
        className={`${triggerClassName} studio-switcher-trigger`}
        data-noun={noun}
        disabled={!items.length}
        onClick={() => menu.setOpen(!menu.open)}
        ref={menu.anchor}
        title={words.list}
        type="button"
      >
        {noun === 'file' ? <FileIcon size={13} /> : null}
        <span className="studio-switcher-name">{current?.label ?? words.none}</span>
        <ChevronDownIcon size={12} />
      </button>
      <Popover
        align="start"
        anchor={menu.anchor}
        className="studio-switcher-menu"
        label={words.list}
        // The row submenu is another layer: a click in it is outside this one.
        onOpenChange={(open) => {
          if (open || !moreOpen.current) menu.setOpen(open);
        }}
        open={menu.open}
        role="menu"
      >
        {items.map((item) => (
          <div className="studio-switcher-row" data-open={moreFor?.id === item.id && more.open} key={item.id}>
            <MenuItem
              checked={item.id === currentId}
              icon={item.id === currentId ? <CheckIcon /> : null}
              onSelect={() => {
                closeAll();
                onChoose(item.id);
              }}
            >
              {item.label}
            </MenuItem>
            <button
              aria-label={`More for ${item.label}`}
              className="c4a-icon-button studio-switcher-more"
              onClick={(event) => {
                more.anchor.current = event.currentTarget;
                setMoreFor(item);
                more.setOpen(!(more.open && moreFor?.id === item.id));
              }}
              tabIndex={-1}
              title="More"
              type="button"
            >
              <MoreIcon size={14} />
            </button>
          </div>
        ))}
        <hr className="c4a-menu-separator" />
        <MenuItem
          icon={<PlusIcon />}
          onSelect={() => {
            closeAll();
            onCreate();
          }}
        >
          {words.create}
        </MenuItem>
      </Popover>
      <Popover
        align="start"
        anchor={more.anchor}
        label={moreFor ? `${moreFor.label} actions` : words.actions}
        onOpenChange={more.setOpen}
        open={more.open && Boolean(moreFor)}
        role="menu"
      >
        {moreFor ? (
          <>
            <MenuItem
              icon={<CopyIcon />}
              onSelect={() => {
                closeAll();
                onDuplicate(moreFor.id);
              }}
            >
              Duplicate
            </MenuItem>
            <MenuItem icon={<PencilIcon />} onSelect={() => openDialog('rename', moreFor)}>
              Rename
            </MenuItem>
            <MenuItem
              danger
              disabled={items.length < 2}
              icon={<TrashIcon />}
              onSelect={() => openDialog('delete', moreFor)}
            >
              Delete
            </MenuItem>
          </>
        ) : null}
      </Popover>
      <Popover
        align="start"
        anchor={menu.anchor}
        className="studio-dialog"
        label={dialog?.kind === 'delete' ? words.remove : words.rename}
        onOpenChange={(open) => {
          if (!open) setDialog(undefined);
        }}
        open={Boolean(dialog)}
        role="dialog"
      >
        {dialog?.kind === 'rename' ? (
          <form onSubmit={submitRename}>
            <p className="c4a-popover-title">{words.rename}</p>
            <input
              aria-label="Name"
              className="c4a-input"
              maxLength={200}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              value={draft}
            />
            <div className="studio-dialog-buttons">
              <button className="c4a-button" onClick={() => setDialog(undefined)} type="button">
                Cancel
              </button>
              <button className="c4a-button c4a-button-primary" disabled={!draft.trim()} type="submit">
                Rename
              </button>
            </div>
          </form>
        ) : dialog ? (
          <div>
            <p className="c4a-popover-title">Delete {dialog.item.label}?</p>
            <p className="studio-dialog-text">{words.removeText}</p>
            <div className="studio-dialog-buttons">
              <button className="c4a-button" onClick={() => setDialog(undefined)} type="button">
                Cancel
              </button>
              <button
                className="c4a-button studio-button-danger"
                onClick={() => {
                  onDelete(dialog.item.id);
                  setDialog(undefined);
                }}
                type="button"
              >
                Delete
              </button>
            </div>
          </div>
        ) : null}
      </Popover>
    </>
  );
}

/** Canvas (every artboard) or Page (one at a time). */
export function ViewToggle({ mode, onChange }: { mode: ViewMode; onChange: (mode: ViewMode) => void }) {
  return (
    <div className="studio-view-toggle">
      <button
        aria-label="Canvas"
        aria-pressed={mode === 'canvas'}
        className="c4a-tool"
        onClick={() => onChange('canvas')}
        title="Canvas: all artboards (⇧2)"
        type="button"
      >
        <GridIcon size={15} />
      </button>
      <button
        aria-label="Page"
        aria-pressed={mode === 'page'}
        className="c4a-tool"
        onClick={() => onChange('page')}
        title="Page: one at a time (⇧2)"
        type="button"
      >
        <SquareIcon size={15} />
      </button>
    </div>
  );
}

/** The pill at the top left of the canvas: the file switcher, the artboard switcher and the view toggle. */
export function CanvasPill({
  mode,
  onModeChange,
  files,
  ...switcher
}: ArtboardSwitcherProps & {
  mode: ViewMode;
  onModeChange: (mode: ViewMode) => void;
  files: ArtboardSwitcherProps;
}) {
  return (
    <div aria-label="Artboards and view" className="c4a-root c4a-toolbar studio-view-pill" role="toolbar">
      <ArtboardSwitcher {...files} noun="file" />
      <span className="c4a-toolbar-separator" />
      <ArtboardSwitcher {...switcher} />
      <span className="c4a-toolbar-separator" />
      <ViewToggle mode={mode} onChange={onModeChange} />
    </div>
  );
}

// The Studio's controls float on the canvas, as pills in the style of the canvas's own toolbars:
// no header bar. Top left: the agent's status (empty canvas) or the artboard switcher. Top right,
// left of the zoom pill: undo and redo, the agent's status and export. Bottom left: a short-lived
// status line.
import { type ReactNode, type RefObject, useEffect, useState } from 'react';
import { ArtboardSwitcher, type ArtboardSwitcherProps, PlusIcon } from './artboard-switcher.js';

export type AgentStatus = 'off' | 'connecting' | 'connected' | 'closed';

const AGENT_LABELS: Record<AgentStatus, string> = {
  off: 'Agent: offline',
  connecting: 'Agent: connecting',
  connected: 'Agent: live',
  closed: 'Agent: offline'
};
const AGENT_TITLE = 'The agent sees and edits this canvas live while it is connected';

/** How long a status line stays (errors stay until the next one). */
const STATUS_MS = 3500;

export function AgentBadge({
  status,
  compact,
  folder
}: {
  status: AgentStatus;
  compact?: boolean;
  folder?: string;
}) {
  const label = AGENT_LABELS[status];
  return (
    <span
      className="studio-agent"
      data-status={status}
      data-tooltip={`${label}. ${AGENT_TITLE}${folder ? ` (${folder})` : ''}`}
    >
      {compact ? label.replace('Agent: ', '') : label}
    </span>
  );
}

/** Top left on an empty canvas file: the file switcher, the agent's status and a way to make the first artboard. */
export function EmptyPill({
  status,
  folder,
  onCreate,
  files
}: {
  status: AgentStatus;
  folder: string;
  onCreate: () => void;
  files: ArtboardSwitcherProps;
}) {
  return (
    <div aria-label="Canvas" className="c4a-root c4a-toolbar studio-pill studio-pill-left" role="toolbar">
      <ArtboardSwitcher {...files} noun="file" />
      <span className="c4a-toolbar-separator" />
      <span className="studio-pill-text">
        <AgentBadge folder={folder} status={status} />
      </span>
      <span className="c4a-toolbar-separator" />
      <button
        className="c4a-tool studio-pill-button"
        data-tooltip="Make a blank artboard"
        onClick={onCreate}
        type="button"
      >
        <PlusIcon size={14} />
        New artboard
      </button>
    </div>
  );
}

const HistoryIcon = ({ redo }: { redo?: boolean }) => (
  <svg aria-hidden="true" fill="none" height="15" viewBox="0 0 24 24" width="15">
    <path
      d={redo ? 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3' : 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3'}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
    />
  </svg>
);

/** Undo and redo of the active artboard (the editor keeps one history per artboard). */
export type HistoryControls = {
  canUndo: boolean;
  canRedo: boolean;
  onStep: (direction: 'undo' | 'redo') => void;
};

/**
 * Hides the bottom toolbar's own undo and redo (and the separator before them): the top pill has
 * them. canvas4agents has no prop for it, so they are found by their labels (`copy.undo`, `copy.redo`).
 */
export function ToolbarHistoryStyle({ undo, redo }: { undo: string; redo: string }) {
  const buttons = [undo, redo].map((label) => `.c4a-tool-bar > button[aria-label=${JSON.stringify(label)}]`);
  const separator = `.c4a-tool-bar > .c4a-toolbar-separator:has(+ button[aria-label=${JSON.stringify(undo)}])`;
  return <style>{`${[...buttons, separator].join(',')}{display:none}`}</style>;
}

const DownloadIcon = () => (
  <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 24 24" width="14">
    <path
      d="M12 4v11M7 10l5 5 5-5M5 20h14"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
    />
  </svg>
);

/**
 * Top right, left of the canvas's zoom pill (whose width changes with the zoom label, so it is
 * measured): undo and redo, the agent's status and Export HTML. Sending to the chat is always explicit: the
 * Chat action of an artboard's header or of the selected element's bar (selection-chat.tsx).
 */
export function ActionsPill({
  main,
  status,
  folder,
  onExport,
  canExport,
  sidePanel,
  history
}: {
  main: RefObject<HTMLElement | null>;
  /** The side panel on screen, if any: opening one moves the zoom pill. */
  sidePanel: string | null;
  status: AgentStatus;
  folder: string;
  onExport: () => void;
  canExport: boolean;
  /** Null when the canvas is read-only. */
  history: HistoryControls | null;
}) {
  const right = useViewBarRight(main, sidePanel);
  return (
    <div
      aria-label="History, agent and export"
      className="c4a-root c4a-toolbar studio-pill studio-pill-right"
      role="toolbar"
      style={{ right }}
    >
      {history ? (
        <>
          <button
            aria-label="Undo"
            className="c4a-tool"
            data-tooltip="Undo"
            data-tooltip-keys="⌘Z"
            disabled={!history.canUndo}
            onClick={() => history.onStep('undo')}
            type="button"
          >
            <HistoryIcon />
          </button>
          <button
            aria-label="Redo"
            className="c4a-tool"
            data-tooltip="Redo"
            data-tooltip-keys="⇧⌘Z"
            disabled={!history.canRedo}
            onClick={() => history.onStep('redo')}
            type="button"
          >
            <HistoryIcon redo />
          </button>
          <span className="c4a-toolbar-separator" />
        </>
      ) : null}
      <span className="studio-pill-text">
        <AgentBadge compact folder={folder} status={status} />
      </span>
      <span className="c4a-toolbar-separator" />
      <button
        aria-label="Export HTML"
        className="c4a-tool"
        disabled={!canExport}
        data-tooltip="Export the artboard as an HTML file"
        onClick={onExport}
        type="button"
      >
        <DownloadIcon />
      </button>
    </div>
  );
}

/**
 * The `right` that puts a pill 8 px left of the canvas's zoom pill (`.c4a-view-bar`). A side panel
 * (Inspector, comments) is a flex sibling of the canvas: the canvas narrows and the zoom pill moves
 * left without changing size, so the canvas (the pill's offset parent) is observed too.
 */
function useViewBarRight(main: RefObject<HTMLElement | null>, sidePanel: string | null) {
  const [right, setRight] = useState(160);
  useEffect(() => {
    void sidePanel;
    const bar = main.current?.querySelector<HTMLElement>('.c4a-view-bar');
    if (!bar) return;
    const update = () => {
      const box = main.current?.getBoundingClientRect();
      const rect = bar.getBoundingClientRect();
      if (box && rect.width) setRight(Math.round(box.right - rect.left + 8));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    if (main.current) observer.observe(main.current);
    if (bar.offsetParent) observer.observe(bar.offsetParent);
    return () => observer.disconnect();
  }, [main, sidePanel]);
  return right;
}

/** A status with a button, such as Undo; it stays longer than a plain one. */
export type Status = string | { text: string; action: { label: string; run: () => void } };

/** How long a status with an action stays. */
const ACTION_STATUS_MS = 10_000;

/** A status line at the bottom left that goes away by itself; `sticky` (an error) stays. */
export function StatusLine({
  text,
  sticky,
  at
}: {
  text: Status | undefined;
  sticky?: string | undefined;
  /** When the status was set (ms): a line drawn again later shows only for the rest of its time. */
  at?: number | undefined;
}): ReactNode {
  const [shown, setShown] = useState<Status>();
  useEffect(() => {
    const left = (typeof text === 'string' ? STATUS_MS : ACTION_STATUS_MS) - (at ? Date.now() - at : 0);
    setShown(text && left > 0 ? text : undefined);
    if (!text || left <= 0) return;
    const timer = setTimeout(() => setShown(undefined), left);
    return () => clearTimeout(timer);
  }, [text, at]);
  const line = sticky ?? shown;
  if (!line) return null;
  const words = typeof line === 'string' ? line : line.text;
  const action = typeof line === 'string' ? undefined : line.action;
  return (
    <p aria-live="polite" className="studio-status-line" data-error={sticky ? true : undefined}>
      {words}
      {action ? (
        <button
          className="studio-status-action"
          onClick={() => {
            setShown(undefined);
            action.run();
          }}
          type="button"
        >
          {action.label}
        </button>
      ) : null}
    </p>
  );
}

// "Keep this" on a proposal: an artboard of a group (variations made together, such as the
// agent's "Proposal A" and "Proposal B") keeps its place and the rest of its group is deleted. The
// server keeps what it deleted in memory, so the status line offers Undo; the agent hears which
// one was kept through a composer note (`choice` message, gui/notes.js).
import { useEffect, useRef } from 'react';

export type KeepRequest = {
  /** Hub id of the artboard kept. */
  id: string;
  name: string;
  group: string;
  /** Names of the artboards that go. */
  others: string[];
};

/** The artboards of `id`'s group besides it, or none when it is not in a group. */
export function siblingsOf<T extends { id: string; group?: string }>(list: readonly T[], id: string): T[] {
  const group = list.find((item) => item.id === id)?.group;
  return group ? list.filter((item) => item.group === group && item.id !== id) : [];
}

export function KeepDialog({
  request,
  onCancel,
  onConfirm
}: {
  request: KeepRequest;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirm.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);
  const others = request.others.join(', ');
  return (
    <div
      className="c4a-root studio-keep-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div aria-label="Keep this proposal" aria-modal="true" className="studio-keep-dialog" role="dialog">
        <p className="c4a-popover-title">
          Keep {request.name} of {request.group}?
        </p>
        <p className="studio-dialog-text">
          The other {request.others.length === 1 ? 'proposal' : 'proposals'} ({others}){' '}
          {request.others.length === 1 ? 'is' : 'are'} deleted, and the agent is told which one you kept. You
          can undo right after.
        </p>
        <div className="studio-dialog-buttons">
          <button className="c4a-button" onClick={onCancel} type="button">
            Cancel
          </button>
          <button className="c4a-button c4a-button-primary" onClick={onConfirm} ref={confirm} type="button">
            Keep this
          </button>
        </div>
      </div>
    </div>
  );
}

// WORKAROUND: a "Chat" action in the selected element's bar. canvas4agents/react's SelectionBubble
// takes no extra actions (no prop, slot or registry), so a slot element is appended to the
// rendered bar (`.c4a-bubble`) and the button is portaled into it. The bubble's own React tree
// never touches the slot; when the bubble unmounts, the slot goes with it and is made again for
// the next one. Remove once ArtboardCanvas accepts bubble actions.
import { type RefObject, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const SLOT = 'studio-bubble-chat';

const ChatIcon = () => (
  <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 24 24" width="14">
    <path
      d="M5 5h14v10H10l-5 4z"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
    />
  </svg>
);

/** Adds the selected element to the chat message (`onSend`), from the element's bar. */
export function SelectionChat({ main, onSend }: { main: RefObject<HTMLElement | null>; onSend: () => void }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const root = main.current;
    if (!root) return;
    const update = () => {
      const bubble = root.querySelector<HTMLElement>('.c4a-bubble');
      if (!bubble) return setSlot(null);
      let next = bubble.querySelector<HTMLElement>(`:scope > .${SLOT}`);
      if (!next) {
        next = document.createElement('span');
        next.className = SLOT;
        bubble.append(next);
      } else if (bubble.lastElementChild !== next) {
        bubble.append(next);
      }
      setSlot(next);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [main]);
  if (!slot) return null;
  return createPortal(
    <>
      <span className="studio-bubble-separator" />
      <button
        aria-label="Add this element to the chat"
        className="c4a-bubble-button studio-bubble-chat-button"
        onClick={onSend}
        onPointerDown={(event) => event.stopPropagation()}
        title="Add this element to your message"
        type="button"
      >
        <ChatIcon />
        Chat
      </button>
    </>,
    slot
  );
}

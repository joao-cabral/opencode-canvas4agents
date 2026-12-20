// The Studio's `design` message (its Design menu and findings badge) as the window's notes take it
// (gui/notes.js): `impeccable` picks "/impeccable <command>" over a plain request, and a fix
// request's `findings` are the core's lines grouped by rule (`lines`, at most 9). gui/notes.js adds
// "- " to each, so the core's own is taken off. No DOM here, so tests can load it.
import type { StudioOutMessage } from '@canvas4agents/studio';

export type DesignMessage = Extract<StudioOutMessage, { type: 'design' }>;

/** The message for the window, with whether the project has the Impeccable skill. */
export function designNote(message: DesignMessage, impeccable: boolean) {
  const { findings: _findings, lines, ...rest } = message;
  return {
    ...rest,
    impeccable,
    ...(lines ? { findings: lines.map((line) => line.replace(/^- /, '')) } : {})
  };
}

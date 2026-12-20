// The Studio's `design` message (its Design menu and findings badge) as the window's notes take it
// (gui/notes.js): `impeccable` picks "/impeccable <command>" over a plain request, and the
// findings are lines of text. No DOM here, so tests can load it.
import type { StudioOutMessage } from '@canvas4agents/studio';
import type { DesignFinding } from 'canvas4agents/agent';

export type DesignMessage = Extract<StudioOutMessage, { type: 'design' }>;

/** One finding as the fix request lists it (the core's `findingLines` needs a parser this page lacks). */
export function findingLine(finding: DesignFinding): string {
  const at = [
    finding.nodeId ? `${finding.approximate ? 'around ' : ''}element ${finding.nodeId}` : finding.selector,
    finding.line ? `line ${finding.line}` : undefined
  ].filter(Boolean);
  return `[${finding.severity}] ${finding.rule}: ${finding.message}${at.length ? ` (${at.join(', ')})` : ''}`;
}

/** The message for the window, with whether the project has the Impeccable skill. */
export function designNote(message: DesignMessage, impeccable: boolean) {
  const { findings, ...rest } = message;
  return { ...rest, impeccable, ...(findings ? { findings: findings.map(findingLine) } : {}) };
}

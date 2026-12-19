// The Design menu of an artboard's header (and the page view's): asks the agent for a design pass
// on the artboard through a composer note (gui/notes.js turns `{ type: 'design' }` into it), as
// "/impeccable <command>" when the Impeccable skill is installed. And the badge with the latest
// design-check findings (src/design/check.ts), which asks the agent to fix them. The Studio of
// @canvas4agents/studio draws them through `renderArtboardActions`; what they show comes from the
// plugin's `GET /api/design/<file key>`.
import type { StudioFile } from '@canvas4agents/studio';
import { MenuItem, Popover, usePopover } from 'canvas4agents/react';
import { useSyncExternalStore } from 'react';
import { post } from './host.js';

export type DesignCommand = 'polish' | 'critique' | 'audit' | 'bolder' | 'quieter';

export const DESIGN_COMMANDS: readonly { command: DesignCommand; label: string; hint: string }[] = [
  {
    command: 'polish',
    label: 'Polish',
    hint: 'A final quality pass: alignment, spacing, consistency, states'
  },
  {
    command: 'critique',
    label: 'Critique',
    hint: 'A design review: the main problems first, each with a fix'
  },
  { command: 'audit', label: 'Audit', hint: 'Accessibility, responsive and performance checks' },
  { command: 'bolder', label: 'Bolder', hint: 'Stronger hierarchy, contrast and personality' },
  { command: 'quieter', label: 'Quieter', hint: 'Calmer colors and less visual noise' }
];

/** The latest design check of an artboard. */
export type DesignFindings = { count: number; lines: readonly string[] };

/** What `GET /api/design/<file key>` answers. */
export type DesignState = {
  project: string;
  impeccable: boolean;
  craft: boolean;
  names: Record<string, string>;
  checks: Record<string, DesignFindings>;
};

/** Lines of the badge's tooltip at most. */
const TOOLTIP_LINES = 3;
/** How often a shown file's design state is read again, in ms. */
const POLL_MS = 2000;

type Entry = { state?: DesignState; listeners: Set<() => void>; timer?: ReturnType<typeof setInterval> };
const entries = new Map<string, Entry>();

async function load(key: string, entry: Entry) {
  try {
    const res = await fetch(`/api/design/${encodeURIComponent(key)}`);
    if (!res.ok) return;
    const next = (await res.json()) as DesignState;
    if (JSON.stringify(next) === JSON.stringify(entry.state)) return;
    entry.state = next;
    for (const listener of [...entry.listeners]) listener();
  } catch {}
}

function subscribe(key: string, listener: () => void): () => void {
  let entry = entries.get(key);
  if (!entry) {
    entry = { listeners: new Set() };
    entries.set(key, entry);
  }
  const current = entry;
  current.listeners.add(listener);
  if (!current.timer) {
    void load(key, current);
    current.timer = setInterval(() => void load(key, current), POLL_MS);
  }
  return () => {
    current.listeners.delete(listener);
    if (!current.listeners.size) {
      clearInterval(current.timer);
      current.timer = undefined;
    }
  };
}

function useDesign(key: string): DesignState | undefined {
  return useSyncExternalStore(
    (listener) => subscribe(key, listener),
    () => entries.get(key)?.state
  );
}

/** The Design menu and the findings badge of one artboard. */
export function DesignActions({ file, artboard }: { file: StudioFile; artboard: string }) {
  const design = useDesign(file.key);
  if (!design) return null;
  const name = design.names[artboard] ?? artboard;
  const findings = design.checks[artboard];
  const ask = (command: DesignCommand | 'fix') => {
    void post({
      type: 'design',
      command,
      impeccable: design.impeccable,
      canvas: design.project,
      file: file.name,
      artboard: `${file.slug}:${artboard}`,
      name,
      ...(command === 'fix' ? { findings: [...(findings?.lines ?? [])] } : {})
    }).catch(() => {});
  };
  return (
    <>
      {findings?.count ? <FindingsBadge findings={findings} onFix={() => ask('fix')} /> : null}
      <DesignMenu impeccable={design.impeccable} onCommand={ask} />
    </>
  );
}

export function DesignMenu({
  impeccable,
  onCommand
}: {
  impeccable: boolean;
  onCommand: (command: DesignCommand) => void;
}) {
  const menu = usePopover();
  return (
    <>
      <button
        aria-expanded={menu.open}
        aria-haspopup="menu"
        className="c4a-studio-action"
        data-design-menu
        data-tooltip={
          impeccable
            ? 'Ask the agent for an Impeccable design pass on this artboard'
            : 'Ask the agent for a design pass on this artboard'
        }
        onClick={() => menu.setOpen(!menu.open)}
        ref={menu.anchor}
        type="button"
      >
        Design
      </button>
      <Popover
        align="end"
        anchor={menu.anchor}
        className="studio-design-menu"
        label="Design"
        onOpenChange={menu.setOpen}
        open={menu.open}
        role="menu"
      >
        {DESIGN_COMMANDS.map((item) => (
          <MenuItem
            key={item.command}
            onSelect={() => {
              menu.setOpen(false);
              onCommand(item.command);
            }}
          >
            <span className="studio-design-item">
              {item.label}
              <span className="studio-design-hint">{item.hint}</span>
            </span>
          </MenuItem>
        ))}
        <p className="studio-design-note">
          {impeccable ? 'Sends /impeccable <command> to the chat' : 'Sends the request to the chat'}
        </p>
      </Popover>
    </>
  );
}

export function FindingsBadge({ findings, onFix }: { findings: DesignFindings; onFix: () => void }) {
  const more = findings.lines.length > TOOLTIP_LINES ? '\n…' : '';
  return (
    <button
      aria-label={`${findings.count} design-check findings: ask the agent to fix them`}
      className="c4a-studio-action studio-findings"
      data-findings={findings.count}
      data-tooltip={`Design check: ${findings.count} finding${findings.count === 1 ? '' : 's'}. Click to ask the agent to fix them.\n${findings.lines.slice(0, TOOLTIP_LINES).join('\n')}${more}`}
      onClick={onFix}
      type="button"
    >
      <span aria-hidden="true" className="studio-findings-dot" />
      {findings.count}
    </button>
  );
}

// The Design menu of an artboard's header (and the page view's): asks the agent for a design pass
// on the artboard through a composer note (gui/notes.js turns `{ type: 'design' }` into it), as
// "/impeccable <command>" when the Impeccable skill is installed. And the badge with the latest
// design-check findings (src/design/check.ts), which asks the agent to fix them.
import { MenuItem, Popover, usePopover } from 'canvas4agents/react';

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

/** The latest design check of an artboard, as /api/state lists it. */
export type DesignFindings = { count: number; lines: readonly string[] };

/** Lines of the badge's tooltip at most. */
const TOOLTIP_LINES = 3;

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
        className="studio-action"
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
      className="studio-action studio-findings"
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

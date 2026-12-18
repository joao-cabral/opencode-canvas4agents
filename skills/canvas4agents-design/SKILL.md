---

name: canvas4agents-design
description: Use when designing, reviewing or changing screens, pages or components on the canvas4agents canvas (the canvas_* tools and the Studio panel), especially with the Craft or Impeccable design skills installed: it maps their steps to the canvas tools.
---

# Designing on the canvas4agents canvas

The canvas4agents canvas holds the project's artboards: self-contained HTML pages the user edits by hand in the Studio panel while you work with the `canvas_*` tools. This skill says how to use it with the project's design brief and with two optional design skills, when the user has them: **Craft** (a design workflow that writes `DESIGN.md`) and **Impeccable** (design commands and a detector of UI anti-patterns). This package does not ship or install either.

## Every time

1. **Read the brief.** Call `canvas_design_context`: the summary of `DESIGN.md` (and `PRODUCT.md`) at the project root and which design skills are installed. Follow `DESIGN.md`: its tokens, components and rules beat your own taste.
2. **No `DESIGN.md`?** Do not invent a style. With Craft installed, run its `craft-setup` skill first; with Impeccable, `impeccable init` then `impeccable document`; otherwise ask the user for the brand and the references, and say that you are guessing.
3. **Reuse the project's components.** `canvas_components` lists them (the "Components" file). Copy their reference HTML with its `data-component` and `data-variant` marks.
4. **Fix the design check.** When Impeccable's detector is installed, `canvas_create` and `canvas_apply` list its findings (contrast, text size, anti-patterns) for the HTML just written. Fix them with `canvas_apply` unless the brief or the user wants it so, and say which you kept on purpose.

## With Craft installed

Craft's skills pick a tool adapter from their own `references/adapters/` folder, and none of them is for this canvas. Use this one instead, for every Craft skill (craft, craft-setup, craft-states, craft-explore, craft-critique, craft-system, craft-sync): **{{SKILL_DIR}}/references/craft-adapter.md**. Read it before the first step that draws, and tell the user you are using the canvas4agents adapter. Craft's stops still apply: ask and wait.

## With Impeccable installed

Impeccable's commands work on artboards the same way they work on code. When the user asks for one (the Studio's **Design** menu on an artboard sends "polish", "critique", "audit", "bolder" or "quieter" with the artboard's id):

- Load the `impeccable` skill and follow that command's playbook.
- The target is the artboard, not a file in the repo: read it with `canvas_read` (or `canvas_describe` for its outline), change it with `canvas_apply` at the version you read, and look at it with `canvas_capture`. Never write the artboard's file directly: the Studio may hold edits that are not saved yet.
- A change of direction (bolder, quieter, a redesign) on a screen the user has not settled is a new proposal with `canvas_create` (same `group`), so the user can compare and keep one.
- A critique or audit is a report in your message: change nothing until the user agrees, unless they asked for the fixes too.

## Without either

Work from `DESIGN.md` and the Components file, check every artboard with `canvas_capture` before you show it, and keep each change small and described.

## Credits

Craft: https://github.com/diego3g/craft (MIT). Impeccable: https://github.com/pbakaus/impeccable (Apache-2.0). Both are third-party skills the user installs; this skill only maps them to the canvas.

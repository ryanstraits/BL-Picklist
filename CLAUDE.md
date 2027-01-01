# Working notes for this repo

Ryan has no local machine for Claude Code sessions — everything runs in the
cloud sandbox. Do not tell him to run terminal commands (`npm install`,
`netlify dev`, `netlify deploy`, `git ...`). Run all of that yourself in
this session (npm install, local test/build verification, `netlify` CLI or
the Netlify MCP tools for deploy) and push finished results.

What Ryan does do himself, because it's a web UI action rather than a local
machine one:
- Registering API credentials on a provider's own web console (e.g.
  BrickLink's consumer registration page) — only his account can do this.
- Pasting secrets directly into the Netlify dashboard's environment
  variables screen, rather than into chat — keeps secrets out of session
  logs even though Claude also has MCP write access to set them directly.
- One-off clicks in the Netlify UI (e.g. "Import from Git") if a step
  can't be done via the MCP tools/CLI.

Netlify: Ryan's account (ryanstraits@gmail.com, team id
5d786728f31b7564c277ac88) already has a similar app deployed as
`straitsbudget` (site id 33025e83-0751-4029-9329-eeeb9b951461) — Claude
set that one up and deploys to it directly; use the same pattern here
instead of asking Ryan to run CLI commands.

This app is site `brickstud` (id 5ce5fadf-09be-4d99-8401-296caec753b3, admin.thebrickstud.com). Netlify builds it from branch
`claude/bricklink-pick-list-backend-13b32l` as **production**, so **every push to that branch goes live** within a minute. Test
before pushing, and never tell Ryan a pushed change isn't deployed.

## Fork point: pre-API-expansion

Branch `fork-point-pre-api-expansion` (commit `6105b7c`) marks the app
right before adding Drive Thru sending, order messages, and buyer
feedback — a simple, fully-working state (pick list, item photos,
BrickLink status write-back, durable Netlify Blobs pick state). Ryan
asked for this checkpoint in case the new features make the app feel
unwieldy and he wants to back out.

To undo everything after this point and go back to that simpler app:
```
git checkout -B claude/bricklink-pick-list-backend-13b32l fork-point-pre-api-expansion
git push --force-with-lease origin claude/bricklink-pick-list-backend-13b32l
```
(Confirm with Ryan before force-pushing — this discards the newer commits
from the branch history, though they remain reachable via the fork-point
branch and the commit hash above either way.)

Note: pushing an actual git *tag* to this repo from a session returns a
403 (branch refs work fine, so a branch was used for the marker instead)
— worth knowing if this comes up again.

## Page names

Ryan sees: Orders · Inventory (Manage, Want, Figs, Sets, Collection) · Stats · magnifying glass (Search BrickLink). "Sets" is the old
Sort page and Search the old Lookup; code, saved data and the notes below still say `sort` / `lookup`. Use the new names in
anything Ryan reads, and keep the header to two rows (a page's own sub-pages are tabs on the page, like Figs).

## UI consistency (Ryan wants one look and feel across the whole app)

Ryan has asked that new UI be built to match what already exists, and that older screens be brought in line when
they're touched. Before adding a control, find the existing one that does the same job and reuse its class and look:

- **Toggle checkboxes** (Review / WIP on Sort cards, Verified on Manage cards, Original on Collect cards): a
  `reset-btn` *label* around the checkbox — bordered, 36px tall, 13px / 600 text; when on, the border and text take the
  state's color (yellow Review, blue WIP and Verified, sky Original) and the checkbox's `accent-color` matches.
- **Action buttons**: `reset-btn`, 36–38px tall in rows/grids (28px only in the compact action row under a card's
  figs). Tint by meaning: **green** (`sort-tint-green`) for add / go / confirm, **red** (`sort-tint-red`) for clear /
  delete, **blue** for verify, **purple** for collection, **orange** for combine. No bare text links for actions — use
  block buttons (the summary jump links, Go to set, ↑ Summary, etc. are all buttons).
- **Search / add boxes**: 42px tall, 1.5px `--text-secondary` border, 14px text, with the green-tinted Add button
  beside it. Dropdowns that open a panel (Rates & assumptions, fig list check) are thin 32px bars.
- **Pick, don't type**: Ryan would much rather choose from a list of suggestions than type a set / fig / part number. Offer
  likely matches first (then a dropdown of what's already in the app), and let him confirm; never assign silently.
- **Spacing**: 12px between a page's blocks, 10px between elements inside a block; no doubled margins.
- **Rows of controls** wrap as equal-size grids (e.g. the 2×2 actions on the Want page), not ragged flex lines.
- **Colors** come from the CSS variables (`--info`, `--success`, `--danger`, `--accent`, `--purple`, `--sky`,
  `--onlist`); don't hard-code colors, and keep light and dark themes working.
- **Status language**: grey = not yet, yellow (`--onlist`) = on the Wanted list, white + dot = on order, blue = being
  built (figs), blue outline = verified / WIP.

When a screen has its own odd one-off style, treat that as a bug to fix rather than a pattern to copy. After a UI
change, take a screenshot at phone width (420px) to check it before pushing.

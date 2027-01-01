# Changelog

## 0.4.1

- Fixed: Claude Opus 5.6 and Sonnet 5.6 were priced as Opus 5 and Sonnet 5, which showed their cost too high (cache reads most of all). A model newer than the price list now shows no cost instead of an older model's.
- New cover, screenshot and demo GIF, and a plugin description that names the agents Pitwall reads.

## 0.4.0

- **Codex.** A Codex agent's card now shows its model and effort, context against the window Codex reports for the session, how much of the last prompt came from cache, its turns (prompt, tools, edits, errors, duration) and its tool calls, read from `~/.codex/sessions/<year>/<month>/<day>/rollout-*.jsonl`. Codex runs on a plan or a key Pitwall cannot price, so its cost stays empty. New setting **Codex folder** (empty: `$CODEX_HOME`, else `~/.codex`).
- **DeepSeek Harness.** Its card shows model, effort, turns and tool calls, read from `~/.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd`. That file is a series of zstd frames, which Pitwall decodes one by one as the session grows. DeepSeek Harness records no token counts, so there is no context gauge rather than a made-up one. New setting **DeepSeek Harness folder** (empty: `$DSH_HOME`, else `~/.dsh`).
- **Antigravity CLI.** Its card shows model, turns and tool calls, read from `~/.gemini/antigravity-cli/brain/<session>/.system_generated/logs/transcript.jsonl`. No context gauge: the transcript names no window. New setting **Antigravity CLI folder**.
- **简体中文.** The panel and the status bar are available in Simplified Chinese. New setting **Language**: Auto follows Orca's own language.
- **Quiet.** A working agent whose transcript has not grown for three minutes is marked `quiet 4m`, so a long or stuck command stands out.
- An agent Pitwall has no transcript reader for says so on its card; an agent it can read whose transcript is not on this machine says it is waiting for it.
- Fixed: an agent in an Orca chat did not show at all. It now has a card with its state; Orca gives such a chat no session id, so its transcript cannot be read.
- Fixed: in **All**, one workspace that did not answer kept ended agents on the board.
- Fixed: switching scope repeated recent activity.
- Fixed: a transcript that was rewritten shorter lost the rows read in that pass.
- For contributors: adapters share one interface, `src/worker/adapter.ts`; panel text lives in `src/shared/i18n.ts`.

No new permission. Pitwall now also reads files under `~/.codex/sessions`, `~/.dsh/sessions` and `~/.gemini/antigravity-cli/brain`, when those agents run in Orca.

## 0.3.0

- **Remote Control** section: Claude Code sessions running outside Orca with Remote Control, read from `~/.claude/sessions/<pid>.json` (never the `*.key` files there). Each shows its name, project, working or idle, context, cost, latest prompt and last activity; click for its card, **↗ Open on claude.ai** to open it. Sessions Orca already shows are not repeated; in **This**, only those in the focused workspace's folder. The status bar counts the ones at work (`RC 2 working`). Demo mode has two.

## 0.2.0

- **Background** on each agent: background shells and Monitor watches still running, cron jobs and the `/loop` wakeup with their next run. An idle agent's row shows the next run or how many run; the status bar counts them (`2 bg`).
- A cron job or wakeup that runs starts a turn, so its tool calls count in it (`scheduled: …` / `loop: …`).
- Activity lists background shells and monitors as they finish, fail or are stopped.
- A quiet footer with the version and a **Star on GitHub** link (also in the ⋯ menu); it opens your browser only when clicked.
- Cron jobs show the time they run (`23:41 · in 4h27m`, or `Dec 31 23:57` on another day).

## 0.1.0

First release.

- Working agents on a card (state, model, effort, context, cost, prompt, running subagents, latest tool calls); idle agents one line each with their context.
- Needs-you alerts for agents waiting on a permission prompt, with the command they want to run and a Go to terminal button.
- Jump to any agent's terminal from the panel; show only one agent.
- No partial numbers while a transcript is first read; local slash commands keep the last turn; Orca-style scrollbars.
- New-since-you-looked dots, idle agents sorted by what needs a look, a heads-up before a working agent's context fills.
- Tool calls with outcome and family filters, activity list, status bar summary, demo mode.
- Follows Orca's theme (light and dark); keyboard friendly.
- Credential masking in every tool summary and prompt.

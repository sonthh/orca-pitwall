# Pitwall

**A live pit wall for your coding agents, in Orca's right sidebar.**

![Pitwall: agents waiting on you, context, cost, subagents and every tool call, in Orca's right sidebar](docs/cover.png)

Every agent you run in Orca gets a card: what it is doing, how full its context is, what it costs, which
subagents it spawned, and every tool call it makes, as it happens. When an agent stops to ask you for
permission, Pitwall puts it at the top so it never sits waiting unseen.

| | Model, turns, tool calls | Context | Cost, subagents, background |
| --- | :---: | :---: | :---: |
| **Claude Code** | ✓ | ✓ | ✓ |
| **Codex** | ✓ | ✓ | – |
| **Antigravity CLI**, **DeepSeek Harness** | ✓ | – | – |
| Any other agent | state and tool calls | – | – |

What each one leaves out, and why, is under [Agents](#agents). The panel speaks English and 简体中文.

<p align="center"><img src="docs/pitwall-demo.gif" width="360" alt="Pitwall in demo mode: an agent asks for permission, a working agent spawns subagents, its context fills and auto-compacts"></p>

Pitwall stays out of your terminal. It lives in the right sidebar, which you toggle with **⌘⌥P**
(Ctrl+Alt+P on Windows and Linux) or by clicking its status bar item.

![Three Pitwall panels: a working Claude Code agent in dark, a Codex agent with idle agents and Remote Control sessions in light, and the same panel in Simplified Chinese](docs/screenshot-1.png)

## What you get

- **Needs-you alerts.** An agent waiting on a permission prompt shows at the top with the exact command it wants to run, and a **Go to terminal** button.
- **New since you looked.** An agent that finishes while you are elsewhere gets a dot, moves to the top of Idle and counts in the header (`1 new`) until you open its row or jump to it. Orca's plugin API does not say which tab you are watching, so an agent finishing in front of you gets the dot too; it clears on your next prompt.
- **Context heads-up.** A working agent past 90% of its context window shows at the top with a hint to `/compact` before it compacts on its own.
- **Jump to any agent.** Click ↗ on any agent to bring its terminal to the front.
- **Details in place.** Click an idle agent's row to open its card right there; ▾ or × closes it.
- **Context bar.** Tokens in context against the window that matters: your auto-compact window when you set one, else the model's. It turns amber at 75% and red at 90%, and counts compactions.
- **Cost and cache.** The API list price of the session's tokens and how much of each prompt came from cache.
- **Subagents.** The running ones and the latest finished, with type, task and time; hover for steps, context and last tools.
- **Background.** What an agent left running or scheduled: background shells and Monitor watches with how long they have run, cron jobs (`CronCreate`) and the `/loop` wakeup with when they run next. An idle agent's row shows the next one (`◷ 14m`) or how many run (`▶ 2`). It lists what is still pending, not a history: a finished shell, a deleted job or a wakeup that ran leaves the list.
- **Tool calls.** The latest calls with their outcome (done, running, asking you, failed, denied) and a count of each. Filter by family: file, shell, web, MCP, agent.
- **Turn receipt.** What the current turn has done so far, and what the last one did: tools, edits, agents, errors, cost, duration.
- **Activity.** Prompts, subagents starting and finishing, edits, failures, denials and compactions.
- **Remote Control sessions.** Claude Code sessions you run outside Orca with Remote Control (`claude remote-control`, for example under a LaunchAgent) get their own **Remote Control** section: name and project, working or idle, context, cost, the latest prompt and when they were last active. Click a row for its card, or **↗ Open on claude.ai** to open the session in your browser. A session that also runs in an Orca terminal shows only once, as an Orca agent. In **This** the section lists the sessions working in the focused workspace's folder; when Orca does not give that folder (an SSH workspace, say), it lists all of them and says why.
- **Status bar.** `1 asking · 2 working · RC 1 working · 1 bg · ctx 64% · $3.18` at a glance, amber when an agent needs you. `RC` counts Remote Control sessions at work.
- **This workspace or all.** Follow the workspace you are in, or every agent in every workspace.
- **One agent only.** Click ◎ on an agent to see just its card, tool calls and activity; asks from other agents still show. Show all brings the rest back.
- **Quiet agents.** A working agent whose transcript has not grown for three minutes gets a `quiet 4m` mark: it may be running a long command, or be stuck on one.
- **English and 简体中文.** The panel and the status bar follow Orca's language, or the one you pick in the settings.
- **Demo mode.** A synthetic session that loops, for trying Pitwall before your agents run (menu ⋯ → Demo mode).

Working agents get a card; idle ones fold into one line each with their context. Every row works from the keyboard (Tab, Enter). Tool calls and activity start folded. The panel uses Orca's theme colours and scrollbars, so it follows light and dark.

## Install

Pitwall needs Orca 1.4.259 or later. Find it in Orca under **Settings → Plugins** (community plugins), or install it
straight from GitHub:

```bash
orca plugin install https://github.com/sonthh/orca-pitwall
```

Orca shows what Pitwall can access and asks you to approve it. Then open the right sidebar and pick **Pitwall**.

## What Pitwall reads, and what it never does

Pitwall reads; the one thing it changes is which terminal is in front, and only when you click.

| Access | Why |
| --- | --- |
| `agent:read` | Which agents run in which terminal, and their state (working, needs you, idle). |
| `workspace:read` | Workspace names, branches and terminal titles, to label each card. |
| `workspace:write` | Only to bring an agent's terminal to the front when you click Go to terminal or an agent row. Pitwall never creates, closes or types into a terminal. |
| `storage:own` | Remembers whether demo mode is on, and which language Orca runs in (for the status bar). |
| `settings:own` | Its own settings below. |
| Tool hooks (`agent.tool.before` / `after`) | Sees each tool call as it starts and ends. It always lets the call through unchanged and never makes it wait. |
| Files under `~/.claude` | Claude Code's session transcripts and `settings.json`, for model, tokens, cost, subagents, background work and the auto-compact window. |
| Files under `~/.codex/sessions` | Codex's rollout transcripts, for model, effort, tokens, the context window, turns and tool calls. Nothing else under `~/.codex` is opened (not `auth.json`, not `config.toml`). |
| Files under `~/.dsh/sessions` | DeepSeek Harness's session transcripts, for model, effort, turns and tool calls. |
| `~/.gemini/antigravity-cli/brain/<session>/…/transcript.jsonl` | Antigravity CLI's session transcript, for model, turns and tool calls. |
| `~/.claude/sessions/*.json` | The one small file Claude Code keeps per running session: which ones run Remote Control, their name, folder, busy or idle, and their claude.ai link. Only `<pid>.json` files are opened; the `*.key` files next to them are never read. Pitwall checks the pid is still running with `process.kill(pid, 0)`, which sends no signal and starts no process. |

It never sends anything over the network, never starts a process, never types into a terminal and never
writes outside its own storage. The links out, **★ Star on GitHub** and a Remote Control session's **↗ Open on claude.ai**, open in your browser
only when you click them, after Orca asks; Pitwall opens only `https://claude.ai/code/session_…` addresses it has checked. Tokens, keys, passwords and connection strings in tool summaries are masked
before they reach the screen, so a screenshot of Pitwall does not leak them.

## Settings

| Setting | Default | |
| --- | --- | --- |
| Scope | Focused workspace | Or all workspaces. Also the This / All switch in the panel. |
| Show cost | On | Turn off to hide every dollar figure. |
| Context window | Auto | Auto uses your auto-compact window, else the model's. Or force 200k, 400k or 1M. |
| Status bar | On | Show the summary in Orca's status bar. |
| Language | Auto | Auto follows Orca's own language. Or pick English or 简体中文. |
| Claude config folder | empty | Where Claude Code keeps its data. Empty means `$CLAUDE_CONFIG_DIR`, else `~/.claude`. |
| Codex folder | empty | Where Codex keeps `sessions/`. Empty means `$CODEX_HOME`, else `~/.codex`. |
| DeepSeek Harness folder | empty | Where DeepSeek Harness keeps `sessions/`. Empty means `$DSH_HOME`, else `~/.dsh`. |
| Antigravity CLI folder | empty | Where Antigravity CLI keeps `brain/`. Empty means `~/.gemini/antigravity-cli`. |

The Context window setting is for Claude Code. Codex reports the window of each session itself, and that is the one Pitwall uses.

## Agents

Orca tells Pitwall which agents run and what state they are in, and passes every tool call through its hooks.
That works for any agent. The rest of a card comes from the agent's own transcript, which Pitwall reads with
one adapter per kind of agent:

| Agent | Transcript | What its card shows |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl` | Model, effort, context, cost, turns, subagents, background work, tool calls |
| Codex | `~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<session>.jsonl` | Model, effort, context against the window Codex reports, cache share, turns with tools, edits and errors, tool calls |
| DeepSeek Harness | `~/.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd` | Model, effort, turns with tools, edits and errors, tool calls |
| Antigravity CLI | `~/.gemini/antigravity-cli/brain/<session>/.system_generated/logs/transcript.jsonl` | Model, turns with tools, edits and errors, tool calls |
| Any other | none | State and tool calls, from Orca |

What the cards other than Claude Code's leave out, and why:

- **No cost.** They run on a plan, a key or a gateway Pitwall cannot price. An empty cost, not a guessed one.
- **No context gauge for DeepSeek Harness and Antigravity CLI.** DeepSeek Harness records its window but no token counts; Antigravity's transcript names no window. Codex records both.
- **Sessions Codex has compressed** (`.jsonl.zst`, which it does to old ones) are not read; such an agent shows its state and "Waiting for its transcript…".
- **No subagents or background work.** Those are read for Claude Code only.
- **Tool calls from the transcript arrive finished.** Codex writes a command once it has ended, so the list shows it with its outcome; a call still running shows when Orca's hook reports it.
- **DeepSeek Harness and Antigravity CLI have not been tried against a real install.** They follow a description of the format (DeepSeek Harness) and the fields Orca itself reads (Antigravity CLI), tested with invented sessions. If a card shows wrong numbers or stays on "Waiting for its transcript…", please open an issue.

An agent in an **Orca chat** rather than a terminal shows its state. Orca may give no session id for it, and then Pitwall cannot find its transcript; the card says so. In **All**, a chat started in a workspace with no terminal can take a little while to appear.

A transcript on another machine (an SSH workspace) is not read: the card says it is waiting for its transcript and keeps state and tool calls.

The worker keeps each adapter in its own folder (`src/worker/claude/`, `codex/`, `antigravity/`, `dsh/`) behind one interface,
`src/worker/adapter.ts`. An adapter for another agent is a new folder and one line in `src/worker/index.ts`.

## Languages

English and Simplified Chinese. The words live in one typed table, `src/shared/i18n.ts`; a new language is one
more object of the same shape, and the compiler says what is missing. Not translated: tool names, the text of
activity rows (written in the agent's own words), and what Orca itself draws from the plugin manifest (setting
and command titles).

## About the numbers

- **Cost** is what the session's tokens would cost at Anthropic's API list prices, including cache reads and
  5-minute and 1-hour cache writes. On a Pro or Max plan you do not pay this; read it as a size.
  A model Pitwall has no price for shows no cost rather than a wrong one.
- **Context** is the size of the last request: its prompt (input, cache reads and cache writes) plus its output. After a compaction it starts from the compacted size. For Codex it is the last request's input and output tokens against the window Codex reports for the session.
  Its percentage is of your auto-compact window when you set one, so it shows how close the next compaction is. Claude
  Code's own status line divides by the model's window, so with a 400k auto-compact window on a 1M model, 212k shows
  as 53% in Pitwall and 21% there. The tooltip names the window used.
- **No partial numbers.** A long transcript takes a few seconds to read after Orca or Pitwall starts. Until it is read to the end, its card says so and shows no context, cost or turn, and the totals wait too.
- **Turns** start at a prompt, or at a slash command the model answers. Commands that run locally (`/model`, `/reload-plugins`) leave the last turn as it was.
- **Background** comes from the transcript too: a shell or monitor is pending from the result that started it until Claude Code reports it finished, failed or stopped (or `TaskStop` ends it); a cron job until `CronDelete`, its one run, or its expiry; the wakeup until it runs, is replaced or is stopped. After a compaction, Claude Code lists the tasks still running and Pitwall drops any shell missing from that list. The next run is the time Claude Code reported, which includes the few minutes it shifts each job by; later runs keep that shift. Claude Code runs schedules only while the agent is idle: past its time while the agent works, a job shows **due**; past its time while the agent has sat idle for 20 minutes, the session is not running it any more and it leaves the list. Shells, the wakeup and cron jobs (unless durable) live in the Claude Code process, so they end when it exits: when the session is resumed, Claude Code reports its shells stopped, and a SessionStart hook, if you have one, tells Pitwall the rest are gone; without one, a schedule leaves the list once the idle rule above applies. Background agents show under Subagents; a subagent's own background shells are not tracked.
- **Quiet** compares the clock with the last time the transcript (or a subagent's) grew. A long build or test run writes nothing until it ends, so quiet is a prompt to look, not a verdict. Agents without an adapter have no transcript to judge by and never show it.
- **Format changes.** No agent documents its transcript format. When a transcript has many rows and none Pitwall understands, its card says so instead of showing zeros. A DeepSeek Harness transcript is a series of zstd frames; on an Orca whose Node cannot decode zstd the card says it cannot decode it.
- **Remote Control sessions** outside Orca have known limits:
  - No **Needs you** alert: Claude Code's session file says only busy or idle, not that a session waits on a permission prompt. Any other status shows as unknown.
  - Their tool calls come from the transcript, so they show a few seconds after Orca's hooks would show them.
  - Only sessions on the machine running Orca: Pitwall reads local files.
  - `~/.claude/sessions/*.json` is internal to Claude Code and undocumented. A file Pitwall cannot read (bad JSON, a missing field) is skipped; if Claude Code changes the format, the section may go empty until Pitwall is updated.
  - A long transcript takes a couple of seconds to read the first time (a 22 MB one took about 2 s on a dual-core laptop); it is read beside the agents in Orca, which do not wait for it.
- **Needs you** comes from Orca: the agent waits on you (Orca reports a permission prompt as waiting) while a tool call is still open; that call is the one it asks about. Once you answer, the transcript tells Pitwall whether you allowed or denied it.

## Develop

```bash
git clone https://github.com/sonthh/orca-pitwall && cd orca-pitwall
npm install                   # TypeScript and Node types, for the type check only
orca plugin types .
npx tsc -p .                  # type check
orca plugin test .            # unit tests, synthetic data only
orca plugin dev load .        # then --approve <fingerprint> as printed
```

There is no build step: Orca runs the TypeScript in `src/` directly. After an edit, run `orca plugin dev load .`
again and approve the new fingerprint. `orca plugin shot <key> --panel pitwall` saves a PNG of the panel.

```
src/
  shared/      snapshot types, panel/worker protocol, formatting, the i18n table
  worker/      Orca events and hooks, the adapter interface, tool call tracking, pricing, masking, demo
    claude/    Claude Code transcripts (locate, parse, subagents, background) and Remote Control session files
    codex/     Codex rollouts (locate, parse)
    antigravity/  Antigravity CLI transcripts (locate, parse)
    dsh/       DeepSeek Harness sessions (locate, zstd frames, parse)
  panel/       the sidebar page: pure render functions, styles, bootstrap
test/          builders for synthetic transcript rows
```

## Contributing

Bug reports, ideas and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT

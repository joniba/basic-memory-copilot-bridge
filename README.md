# Basic Memory Copilot bridge

A native Copilot CLI extension, validated on Windows, that offers intelligent memory
checkpoints in the user's existing interactive session. The upstream Basic
Memory `memory-capture` skill performs any actual writing. The extension
uses native context information, not transcript bytes, and adds no shell
hooks, plugin manifest, custom MCP server, bundled skill, or model client.

For the cumulative stabilization fixes on this branch, see the
[release notes](RELEASE-NOTES.md).

## Requirements

- Node.js 22 or newer (tested with 22.23.4 and 24.16.0), Git, and GitHub Copilot CLI.
  Node 20 is no longer supported.
- PowerShell 7 only when using the legacy PowerShell installation commands.
- A working **local** Basic Memory MCP server available to Copilot.
- The upstream Basic Memory `memory-capture` skill installed and enabled.
- Experimental Copilot CLI extensions enabled with `--experimental`.

Verified against Copilot CLI **1.0.93-2**, PowerShell **7.4.20**, and local
Basic Memory **0.23.2 / MCP API v2**. Dependency checks:

```powershell
node --version
pwsh --version
copilot --version
basic-memory --version
copilot mcp list
copilot skill list --json
```

Also call Basic Memory's `basic_memory_diagnostics` and `search_notes` through
Copilot to verify that the MCP actually responds and the destination project
uses local mode. Listing a configured server alone does not establish health.
The bridge does not install, replace, or reconfigure your MCP server or skill.

## Install or update with npx

From a published revision, install or update in one command without maintaining
a source checkout:

```powershell
npx --yes "github:joniba/basic-memory-copilot-bridge#main" --update
```

The package has an npm executable entry and a strict asset allowlist. `--yes`
accepts npm's package download prompt. `--update` separately authorizes
replacement of this project's managed runtime files and status-line wiring;
without it, identical installs are a no-op and changed existing files are refused.
Changed originals are backed up under
`<CopilotHome>\installation-backups\basic-memory-bridge`.
An exclusive installation lock prevents competing installer writes; a leftover
lock requires owner inspection, not automatic removal.

The default npx command installs **both** the native extension and composing
status-line companion. It preserves existing capture config, saved renderer
preferences, checkpoint state, MCP configuration, skills and unrelated settings.
Code is replaced atomically without purging unknown files. The executable and
renderer paths point into the persistent Copilot home, not npm's temporary cache.
The installer does not launch Copilot, reload extensions, or configure Basic Memory.
The shared logging/diagnostics package is an ordinary GitHub npm dependency.
Its branch selector is retained in `package.json`, with the reviewed commit
pinned by `package-lock.json`. The installer copies its seven self-contained
modules into the extension's persistent `lib` directory. The installed runtime
does not import from the checkout, `node_modules`, or npm's cache; the only
external runtime dependency is the SDK supplied by Copilot.

```powershell
# Native extension only; an existing companion is left untouched:
npx --yes "github:joniba/basic-memory-copilot-bridge#main" --update --no-statusline

# Independent token/status companion only:
npx --yes "github:joniba/basic-memory-copilot-bridge#main" --update --statusline-only
```

Use `--copilot-home` with an absolute path to select another destination;
otherwise `COPILOT_HOME`, then the user's `.copilot` directory, is used.
The installer refuses symlinked managed paths and ambiguous existing compositor
wiring rather than risking a recursive wrapper or overwriting another location.
It never logs the saved previous command.

### Share a published feature branch

npm Git selectors make published in-progress features installable without a clone:

```powershell
npx --yes "github:joniba/basic-memory-copilot-bridge#feature/pressure-escalation" --update
```

Only published refs can be fetched from GitHub. npm can cache Git package
resolutions. Use branch names in installation commands, verify the candidate's
installed files, and retain npm's lockfile to pin shared dependencies.
This package is distributed from GitHub, not published to the npm registry.

### From a checkout or extracted ZIP

```powershell
$repo = 'C:\src\basic-memory-copilot-bridge'
npm ci --prefix $repo
node (Join-Path $repo 'scripts\install.mjs') --update
```

The original PowerShell entrypoints remain **create-only**. Install npm
dependencies in the checkout first:

```powershell
& (Join-Path $repo 'scripts\install-extension.ps1')
& (Join-Path $repo 'scripts\install-statusline.ps1')
```

Those commands still refuse an existing destination. The native-only PowerShell
command does not install the optional companion; use npx or the Node installer
for safe in-place updates. Checking out source alone does not activate it.
For component locations, see [the native guide](NATIVE-EXTENSION.md) and
[the status-line guide](STATUSLINE.md).

If migrating from `basic-memory-copilot`, close affected CLI sessions, disable
and uninstall that old plugin first, then install the extension and start a
fresh CLI. The installer refuses an enabled old plugin or an existing target
directory in create-only mode rather than silently overwriting it. Do not reinstall the old plugin,
mount an old revision with `--plugin-dir`, or globally reload unrelated
extensions as an activation shortcut.

## Behavior and configuration

| Trigger | Eligibility |
| --- | --- |
| Periodic | 50,000 new native context tokens AND 60 minutes since the previous offer |
| Pressure | At least 81.25% of the reported compaction threshold by default; a separate 5-minute gap since any offer and one pressure offer per compaction epoch |

There is no cooldown before the first opportunity. Checkpoints are queued
only at a safe, non-aborted root idle. Checkpoint-generated turns cannot
recursively trigger another checkpoint. Missing native readings fail open;
there is no byte fallback. Compaction resets context baselines, and a missed
pre-compaction opportunity does not schedule a recovery capture afterward.
Capture before every compaction is not guaranteed.

### Pressure escalation

Pressure checkpoints use the token count at which Copilot reports it can start
compacting, not the percentage of the full context window shown in the status
line. The original 65/70/75% targets assumed compaction at 80% of the window:
dividing by `0.8` preserves their relative timing before compaction.

| Condition | Request |
| --- | --- |
| Normal pressure checkpoint turn finished normally, even if capture was skipped | One additional checkpoint at 93.75% of the compaction threshold at safe idle, retaining the five-minute pressure gap |
| Normal checkpoint has not finished and no checkpoint is already running | At 87.5% of the threshold, send one immediate steering request rather than wait for session idle |
| The steering request reached the agent | No additional pressure request or aggressive interruption at 93.75% |
| Steering is still undelivered at 93.75%, or the first observation is already at or above that target | One emergency interruption and checkpoint prompt, unless a checkpoint is already running or unrelated work is queued |

Steering delivery uses the native receipt, not queue acceptance or proof of a
saved note. The normal pressure checkpoint must finish normally to qualify for
the additional idle opportunity. Capture-then-continue can keep that run in
flight until its later native finish.
Compaction and context clearing reset per-cycle stage bookkeeping; a token
decrease alone does not. Periodic cadence, history and recovery remain unchanged.

Bridge reads the threshold from the existing context-info request and keeps it
across live token updates and failed reads for the same model context.
A model, provider or tier change requests one background refresh. Until a
current threshold is available, pressure actions and targets are skipped.
There is no polling or automatic RPC retry.

The bridge does not inspect note contents, assess capture quality, reason about
the task or manage its resumption. It adds no polling, completion acknowledgement
or whole-task deadline. Existing bounded RPC waits remain.

Plain native cancellation clears pending messages. Before aggressive interruption,
the bridge takes one snapshot using its existing queue API and skips if unrelated
queued messages or steering are present. The visible warning is:

```text
[basic-memory-bridge] Emergency checkpoint skipped to preserve queued messages. Pause pending work, then ask this session to run memory-capture.
```

There is no queue backup/restore or automatic queue watcher/retry. A new message
arriving after the snapshot but before cancellation can still be discarded.
Immediate steering is read at a subsequent model step, not an instantaneous
tool stop. Cancellation is not an exact pause/resume guarantee and can race
compaction or tool completion.

### Automated checkpoint prompts

Prompts identify the request with a bracketed header:
`[basic-memory-bridge: standard-interval-checkpoint]`,
`[basic-memory-bridge: pressure-checkpoint]`, or
`[basic-memory-bridge: emergency-checkpoint]`.
Their final sentence asks the agent to resume its previous unfinished task after
capturing or deciding not to, respecting newer instructions and explicit
stop/cancel requests. The bridge itself does not restart the task.

### Recovering state after compaction

After a successful root-session compaction, the bridge offers a separate
**read-only state recovery** turn at the next safe, non-aborted idle with no
conflicting active or queued work. It asks the agent to search local Basic Memory
by the same `thread_id`, explicitly choose the appropriate project, and read the
most recent current capture to restore conclusions, failed attempts, open
questions and the next step. It does not request a new capture, note edits or
corpus synchronization. Missing local memory or a missing capture is a reason
to skip; a previous checkpoint does not prove a note was saved.

Manual compaction can finish while the session is already idle without emitting
another idle event. After successful compaction (and when resuming an unsent
reminder), the bridge therefore checks the native processing state explicitly.
If no message/continuation is processing, it rechecks activity and pending queues
before admitting recovery. A busy session still waits for its normal root idle;
an individual assistant turn ending is not treated as sufficient.

`recoverAfterCompaction` defaults to `true`, including for existing config files
that omit it. Set it to `false` in the installed config to disable new recovery
requests; `enabled: false` disables all new bridge requests. The command's
**Current settings** view also reports this setting. Failed/subagent compactions,
rewinds, lower context counts and explicit context clearing do not trigger it.

Pending recovery survives a reload. Tracking uses successful live compaction
events and saved per-session state, not context-attribution queries, polling or
historical scans. Compactions while the extension is unloaded/disconnected cannot
be observed or reconstructed and do not automatically request recovery.
Multiple pending compactions coalesce into recovery for the latest
epoch. There is at most one send attempt per epoch: failed or ambiguous sends
are reported, not blindly retried. An aborted idle clears an unsent reminder.
Once accepted, a recovery follows the normal queue/permission rules; it is not
a high-priority interrupt and does not abort user work. As with capture
requests, an idle check and SDK send are not an atomic idle-only operation.

Recovery never advances the last checkpoint or accepted-capture time, consumes
the pressure opportunity, or changes interval settings. Its own correlated
token growth is excluded from periodic progress without dropping earlier
progress. Status distinguishes `state recovery: awaiting idle`, `queued` and
`in progress`; the notice says `State recovery queued`, not that state was
successfully restored. The agent still decides whether useful state is available.

The extension also registers a native `/bm-bridge` command, without starting an
agent turn. It follows the CLI's normal command availability rules and is not
marked for execution during an active agent turn:

```text
/bm-bridge
/bm-bridge help
/bm-bridge interval
/bm-bridge interval 100
```

Type `/bm-bridge` and press Enter to open an interactive action menu. It shows
the current interval and shared scope, with **Change interval**, **Current settings**
and **Help** choices. Changing the interval opens an input form with the current
value and units; cancelling either dialog leaves settings unchanged.

Inline `help` (also `--help` or `-h`) and `interval` without a value show the
current settings, supported operations, scope and examples without opening a
dialog. The command-menu description includes `menu | help | interval <K>`.
The extension SDK does not expose argument autocomplete; the interactive menu
opens after Enter, not as a suggestion popup while typing.
If `/bm-bridge` itself is missing from completion, an existing process may still
have the old extension loaded: npx updates disk files, not running modules.
A new Copilot process or an explicitly approved extension reload is needed.

`/bm-bridge interval 100` saves **100,000 tokens**
as `periodicMinimumNewTokens` in the installed config. Use a positive integer
in thousands; `interval 50` restores the default. This is a **machine-wide**
setting for sessions sharing the same Copilot home and persists across restarts
and reinstalls. The issuing session refreshes its checkpoint forecast; other
sessions adopt the setting on their next native event. Existing checkpoint
history, progress toward the next opportunity, accepted requests, time cooldown
and pressure rules are unchanged.
This version does not support session overrides, `reset`, or `--global`.
Hosts without interactive UI support report that limitation; inline operations
remain available.

You can also edit the installed `config.json`, not the checkout. Capture and bounded debug
logging are enabled by default. Set `enabled: false` to stop new automatic offers.

## Optional token status line

The token display is a **separate status-line script**, not part of the
long-running BM extension. Installing or reloading that extension does not
enable the display. The default npx installer handles both independently; a
native-only install does not enable the companion. To install/update it separately:

```powershell
npx github:joniba/basic-memory-copilot-bridge --update --statusline-only
```

It preserves the existing custom renderer and appends the labeled badge:

```text
[existing status] | tokens: 205K (81% — compaction imminent)
```

Without a previous renderer, the output contains only the token badge.
If a renderer is configured, its output is retained without modifying its
code. Extension load order does not affect composition.

Once configured, **Copilot runs the script automatically on status-line
refreshes**. It uses the current native context-token count and selected
context tier's limit, not billed tokens or BM capture state. Missing token
data hides the token count rather than inventing usage. No MCP requests or
model calls are added. Compaction and checkpoint information are independent:

| State | Inside parentheses | Checkpoint information outside parentheses |
| --- | --- | --- |
| Below 60% | White percentage | White `last checkpoint: 455K, next checkpoint: 505K`, when valid bridge data is available |
| 60-69% | Yellow percentage and `— nearing compaction` | White last/next checkpoint information remains visible |
| 70%+ | Red percentage and `— compaction imminent` | White last/next checkpoint information remains visible |
| Checkpoint queued or started | Normal utilization warning, still visible | White last/next prefix, with only `queued` or `in progress` yellow |

The em dash belongs inside the percentage parentheses. Checkpoint information
follows the closing parenthesis with a space. Active status replaces only the
next-checkpoint forecast, not the compaction warning or previous checkpoint:
`last checkpoint: 455K, next checkpoint: in progress`.
The next target is the earliest remaining periodic or pressure token trigger.
Once its tokens qualify but its cooldown remains, the label becomes
`last checkpoint: 455K, next checkpoint: in 12m`. Once the cooldown expires,
the white forecast becomes `next checkpoint: awaiting idle` until a checkpoint
is actually accepted, rather than repeating a target already passed. Eligibility
is not a queued request; normal safe-idle and busy-work checks still apply. There is
no "next checkpoint now" label. Last checkpoint means the native context-token
position of the last settled accepted checkpoint turn, not a verified note write.
It does not advance while a new turn is merely queued or running, and survives
compaction separately from eligibility
watermarks. Before any checkpoint it is `none`; an imported opportunity without
a known token position is `unknown`. When remaining token targets lie at or beyond
the native background-compaction boundary, the forecast says
`next checkpoint: compaction expected first`, rather than advertising a target
that is unlikely to be reached. The same applies if that boundary is already
crossed while cooldown remains. This boundary comes from native context metadata,
not the 60/70% display colors; if unavailable, the native context limit is used.
Background compaction is asynchronous, so this is an expectation, not a hard cap
or a promise of immediate capture afterward. Normal eligibility is recalculated
after compaction without changing capture gates.

The bridge emits one normal timeline notice per accepted request:
`[basic-memory-bridge] Memory checkpoint queued`.
A system-origin checkpoint prompt itself may be hidden by the CLI despite
`displayPrompt`; this notice explains the resulting activity. Queued/start/clear
status transitions remain in the status line without requested, started, finished,
or routine cancellation chatter. Warnings retain the extension prefix.
Neither the queued notice nor an in-progress label proves a note was saved.
Colors follow displayed rounded utilization, and compaction labels are
early warnings rather than guarantees of actual scheduler timing.

### Already-open CLI sessions

New sessions read the installed command from user settings. An already-open
session may still have the previous command in memory. To reload its live
settings without restarting, enter this at the Copilot prompt:

```text
/settings statusLine.padding 0
```

This sets left padding to zero; if you use custom padding, substitute that
value. Reloading extensions alone does not refresh the status-line command.
Future edits to the installed script or its companion config take effect
on the next status-line refresh without an extension reload.

The companion is installed under
`%USERPROFILE%\.copilot\statusline\context-tokens` (or `COPILOT_HOME`), separately
from the BM extension. Its `config.json` saves the previous renderer and has
`showTokens: true`; set that to `false` to keep only the previous output.
The installer preserves unrelated settings, padding, and an existing refresh
interval; when no interval is set, it adds a two-second status-line refresh.
This updates countdowns and expires stale activity without extra model calls.
Updates recognize their own installed command and retain the saved original
renderer instead of wrapping the compositor again. If another installer has
changed the active renderer, an authorized update composes that current renderer
and preserves `showTokens`. Missing or recursive saved config is rejected.
The legacy PowerShell command remains create-only.

See [the status-line guide](STATUSLINE.md) for restoration, formatting, and
failure behavior. This optional component does not change automatic capture.

### State-file preservation versus runtime reconciliation

The updater leaves checkpoint state files byte-identical and never reloads a
running session automatically. The native bridge separately reconciles context
when it is attached/reloaded. Its existing policy rebases periodic watermarks
when a native token total decreases without an observed compaction.
That can discard accrued periodic growth and move the displayed
target; retaining state files is not a guarantee of an identical forecast after
reload. This packaging change does not alter that runtime policy or the capture
thresholds. Opportunity timestamps and actual epoch/reset rules remain intact.

## Capture identity and privacy

The checkpoint prompt instructs the model to use the existing skill, search
by `metadata_filters.thread_id`, and update the same thread note. It preserves:

```yaml
thread_id: copilot:<sessionId>
copilot_session_id: <sessionId>
captured_from: github-copilot
cwd: <current-working-directory>
repo: <optional-Git-root>
branch: <optional-Git-branch>
```

Available repository context comes from the native session, without spawning
Git. The bridge does not read transcript contents or make independent network
or model calls. Diagnostics omit prompts, tool results, paths, and exception text.

An accepted offer is not a successful note write. The agent may decline, normal
CLI permissions still apply, and model/tool usage is billed normally. Local
storage depends on the configured BM project's routing and model compliance;
the extension does not impose a new project-selection policy.

## Persistent state and recovery

The extension stores metadata and bounded JSONL diagnostics under the Copilot
home, independently of the source checkout:

```text
%USERPROFILE%\.copilot\extension-state\basic-memory-bridge\sessions\<sessionId>.json
%USERPROFILE%\.copilot\extension-state\basic-memory-bridge\logs\<sessionId>.jsonl
```

State tracks accepted opportunities, not successful writes. It survives
restart/resume and excludes checkpoint-turn growth from the next watermark.
Atomic replacement and an exclusive per-session lock protect updates; errors
fail open. A leftover lock requires owner-checked manual recovery, never
automatic age-based removal. See [native extension documentation](NATIVE-EXTENSION.md)
for the complete settings, lifecycle, and recovery behavior.

## Tests

No installation or package restore is required:

```powershell
node --test --test-reporter=spec .\tests\extension.test.mjs
```

Logic tests cover token/interval boundaries, pressure overrides, compaction
epochs, reloads, send acknowledgement, cancellation, concurrency, and privacy.
Fixtures are synthetic and isolated under ignored `.test-artifacts\`.
Production settings are not lowered by tests.

Interactive testing confirmed native usage/idle signals, same-session
follow-up delivery, skill invocation, local BM diagnostics/search, and clean
cancellation without recursion. The fixture write was cancelled; successful
and repeated note writes were explicitly skipped, not reported as passed.
Other unexercised live cases remain distinguished from logic-test coverage.
The previous plugin implementation remains in Git history for rollback.

## API references and compatibility

- [Copilot CLI extensions](https://docs.github.com/en/copilot/concepts/agents/copilot-cli/about-cli-extensions)
- [Creating an extension](https://docs.github.com/en/copilot/tutorials/create-an-extension)
- [SDK extension lifecycle](https://github.com/github/copilot-sdk/blob/main/nodejs/docs/extensions.md)

Extension APIs are experimental and version-sensitive. This implementation
targets Windows interactive CLI sessions, not VS Code or cloud-agent hooks.

# Native Basic Memory bridge

The extension under `extension\` joins the existing interactive Copilot CLI
session using its bundled SDK. It registers the native `/bm-bridge` slash command but adds no tools, shell hooks, MCP server,
custom skill, or independent model client. It is not activated by checking
out this repository. Native SDK types and interactive delivery were checked
against CLI 1.0.93-2. The shell-hook plugin is retired; its source remains
available in Git history.

## Install without dual-running

The upstream `memory-capture` skill and local Basic Memory MCP must already
be available independently.

```powershell
# Only for existing legacy installs; close affected CLI sessions first:
copilot plugin disable basic-memory-copilot
copilot plugin uninstall basic-memory-copilot

# Install/update native code only, without changing status-line wiring:
npx --yes "github:joniba/basic-memory-copilot-bridge#main" --update --no-statusline
copilot --experimental
```

Installation copies the eight Bridge runtime/configuration files and seven
shared utility modules into
`%USERPROFILE%\.copilot\extensions\basic-memory-bridge` (or `COPILOT_HOME`).
The npx installer refuses an enabled old plugin. It refreshes managed code only
with explicit `--update`, preserving capture config and state files and backing
up replaced code. The original `scripts\install-extension.ps1` remains create-only
and refuses an existing destination. Do not globally reload unrelated extensions
to activate this bridge. A new process is the controlled activation path.
The old plugin's scripts, manifest, config, and tests are no longer shipped.
See [the installation guide](README.md#install-or-update-with-npx) for published
branches, locked npm dependencies, local Node installation and the default
combined extension/companion install.

## Settings and behavior

Invoke bare `/bm-bridge` to open a native interactive menu, showing the current
interval, shared scope and descriptions of **Change interval**, **Current settings**
and **Help**. The interval input is prefilled with the current value in K tokens;
cancelling selection or input makes no change. Menus use the SDK's interactive
UI, not a model prompt. Missing UI support or dialog failures are reported
explicitly, and inline forms remain usable.

Use `/bm-bridge help` (also `--help` or `-h`) or `/bm-bridge interval` to inspect
the interval, time and pressure settings and list supported operations/examples
without opening a menu. The description advertises `menu | help | interval <K>`.
The extension SDK accepts the command name and description, but has no input
choice/argument-completion field. Only the top-level `/bm-bridge` is advertised
for completion. The interactive menu opens after Enter, not while typing.
If the command is absent, check that the running process has loaded the
installed revision; copying code with npx does not reload existing extensions.
Do not mistake an isolated native command-catalog test for visual TUI acceptance.

Use `/bm-bridge interval 100` to save a 100,000-token growth requirement.
The argument is a positive integer in thousands; `interval 50` restores the
default. This changes only `periodicMinimumNewTokens` in the installed
`config.json`, for all sessions sharing that Copilot home, and persists across
restarts and updates. The native CLI controls command dispatch; this command
is not marked for execution during an active agent turn. It does not invoke
an agent turn, alter time/pressure
rules, reset accumulated progress or history, or cancel an accepted checkpoint.
The issuing session refreshes its status contribution without writing capture
state; other sessions read the new config on their next native event.
Session overrides, `reset`, and `--global` are not supported in this version.

Updates use an exclusive, owner-checked config lock and atomic replacement.
Invalid input/config, competing changes and I/O failures are reported explicitly.
The command never steals an existing lock or deletes a competing edit. A failed
replacement retains the staged file for inspection. Do not blindly retry or
remove locks after an update error. Configuration values other than the interval
are preserved; JSON whitespace may be normalized.

You can also edit the installed `config.json`; it is read on events without reinstalling.

| Setting | Default |
| --- | --- |
| `enabled` | `true` |
| `periodicMinimumNewTokens` | `50000` |
| `minimumMinutesBetweenOpportunities` | `60` |
| `contextPressureThreshold` | `0.65` (legacy scale; divide by `0.8` to get the fraction of the compaction threshold) |
| `pressureMinimumMinutesBetweenOpportunities` | `5` |
| `recoverAfterCompaction` | `true` |
| `debugLogging` | `true` |

Periodic eligibility requires native context growth AND the one-hour interval.
There is no interval to wait before the first opportunity. Pressure eligibility
is ORed with periodic eligibility; it uses only the five-minute gap since any
offer and a once-per-compaction-epoch guard. Capture is queued only at a
non-aborted root `session.idle`, with no other active or queued work.

Usage comes from `session.usage_info` and the on-demand native context-info RPC.
Pressure decisions and forecasts use the RPC's `compactionThreshold`, not the live
event's token limit or the displayed window. The default `0.65` setting means
81.25% of that token boundary; configuration files need no migration.
Checkpoints on the periodic path still use token growth and time, not this
boundary. Bridge retains the last valid threshold on a failed read for the same
model context. A relevant root `session.model_change` invalidates it and starts
one background refresh without polling or retries. Existing reads share an
outstanding request for that context. Without a current threshold, Bridge skips
pressure actions; it does not guess. There is no byte fallback.
Compaction resets token baselines, not the last-offer time. Compaction beginning
before a safe checkpoint is logged as missed; no recovery capture is scheduled
afterward. Instead, successful compaction can request reading an existing capture
as described below. An already queued, unstarted bridge message is cancelled if it can
still be identified. Only the pressure emergency path can abort a running turn.
An idle checkpoint is best-effort, not a guarantee against context loss.

`source: system`, `mode: enqueue` starts a normal agent turn; normal
model/tool costs and permission behavior still apply. The agent invokes the
existing skill if useful and may decline to write. The prompt preserves
`thread_id: copilot:<sessionId>` and available native repository context.
It does not impose a new Basic Memory project-routing policy.
Some CLI versions hide system-origin prompts even when `displayPrompt` is set.
The extension therefore emits one attributed timeline notice using `session.log`:
`[basic-memory-bridge] Memory checkpoint queued`, after SDK acceptance.
Started/finished/cancelled transitions update the status line without additional
routine notices. The notice describes the checkpoint turn, not a verified note
write. All extension timeline warnings also use this prefix; notice failures fail open.
Native session errors produce a Bridge warning only while a Bridge checkpoint
or recovery turn has started. Unrelated session errors, including those received
while a checkpoint is still queued, leave Bridge status and state unchanged.
Started requests still record runtime failure and retain their in-flight guard.
The initial working-directory lookup is best-effort. A failure or five-second
timeout records a sanitized diagnostic in the extension process log and continues
without directory provenance. It does not retry the lookup or relax token-usage,
configuration, state or pending-request checks.
Reservations are not counted as opportunities until the SDK accepts the send.
One-shot `-p` mode can terminate during idle follow-up delivery; it is not a
substitute for testing a long-running interactive session.

## State, diagnostics, and disable

### Pressure escalation bookkeeping

The existing state gains optional per-cycle completion, delivery and attempt
markers. The normal-pressure completion marker is set only for a correlated,
started, normally finished pressure request in that same cycle; abort, root runtime
error or unconfirmed reconciliation must not select the successful branch.
The steering marker uses the request's native receipt rather than turn completion.
The extension observes correlated receipts before queuing their handlers so a
delivery during earlier awaits can suppress interruption immediately.

At 87.5% of the reported compaction threshold a missing normal checkpoint permits
immediate steering. At 93.75% of that threshold a still
undelivered steering request, or an initial jump to that level, permits one
emergency attempt. A running checkpoint is protected. If the normal request
finished instead, one idle-only request at 93.75% retains the ordinary pressure gap.
Per-cycle markers survive reload; compaction/clear resets are distinct from
token recount. Missing legacy fields start prospectively without history scans.

The emergency path invokes `session.abort()`. Its bounded request is separate from
the agent's work: there is no agent-task timeout or safe-resume controller.
One pre-abort queue snapshot guards unrelated pending work. A skipped emergency
is recorded and shown as a warning with a manual capture suggestion, without
watching the queue or retrying that emergency in the same cycle.
The snapshot/abort sequence is not atomic and cannot protect a message arriving
between those steps. Cancellation itself can clear queued messages and does not
guarantee immediate tool stoppage or exact task continuation.

The bridge correlates requests and logs delivery/attempt decisions; it does not
call Basic Memory tools, inspect capture contents, evaluate quality or infer
task outcomes. The prompts delegate capture and continuation to the agent and
identify standard, pressure and emergency requests in square brackets.

Per-session files live under the Copilot home:

```text
extension-state\basic-memory-bridge\sessions\<sessionId>.json
extension-state\basic-memory-bridge\logs\<sessionId>.jsonl
```

State records opportunities, not successful writes. It survives resume/reload,
reconciles in-flight requests, and excludes checkpoint-turn growth from the
next periodic watermark. At first cutover, an existing plugin opportunity time
for the same session is imported to preserve cooldown; byte watermarks are
never interpreted as tokens. A short-lived exclusive lock and atomic replacement
protect each state file. On Windows, the lock is OS-owned and disappears if its
process is killed. An empty directory at the legacy `.lock` path excludes older
exclusive-create file writers while the transaction runs. A restarted writer
may reuse an empty fence only after acquiring that OS lock; regular legacy lock
files, symlinks and non-empty paths are never reclaimed automatically. There is
no age- or PID-based lock stealing. Other platforms retain the existing file
lock and owner-checked manual recovery behavior. The updater itself does not
write these state files. Runtime token reconciliation can still rebase
watermarks after a lower native reading, including on reload with the same
observed compaction; see the installation guide's preservation caveat.

Compaction tracking is event-only. A successful root compaction advances the
saved context-cycle marker once per handled event identity and may arm read-only
recovery. Failed compactions do not advance it. Explicit context clearing resets
the cycle separately and never requests recovery. Reload retains those markers,
pending requests and capture cooldowns; it does not reconstruct events missed
while unloaded. The legacy `nativeCompactionCount` field remains untouched for
state-file compatibility but is neither queried nor used for decisions.
No context-attribution request, replacement API, polling or history scan is used.
The session's telemetry client name is not an eligibility check.

Diagnostics contain only timestamp, session ID, event, ratio, and fixed
decision codes. Failures also identify the initialization/event phase,
operation (for example `metadata.snapshot` or `state.lock-acquire`),
allowlisted filesystem/RPC error code, and error type. Unknown values become
`unknown`/`UNKNOWN`; raw exception messages and stacks are never recorded.
Windows state guards also emit local `state-lock` records for recovered empty
fences, live contention, refused legacy/linked/non-empty paths and release
failures. These records contain a session id, fixed decision/kind and allowlisted
error code, never a filesystem path or state contents. Failed local diagnostics
do not alter the transaction; a later record can include a bounded dropped count.
The timeline warning includes the same safe operation/code/type, so a failed
initialization is distinguishable from a running process that successfully
recorded `startup` / `attached`. Initialization retries at the next root idle.
If the session log cannot be written, sanitized diagnostics fall back to the
extension process log, retaining both the original failure and the logging failure.
Repeated identical decisions/failures are limited to once per minute after
confirmed file delivery; failed appends do not suppress later evidence.
Distinct operations, error codes and compaction cycles are not suppressed
together. Each session keeps a 1 MiB active JSON-lines file and two numbered
archives (`.jsonl.1` and `.jsonl.2`); rotation replaces only the oldest archive.
An uncertain append is never replayed. Its bytes are retained and a separator
keeps the next record independent; readers should report malformed lines and
continue with later lines. No prompts, transcript contents, tool results, paths, or
exception text are logged. Set `enabled: false` to stop new automatic opportunities.

Logging and operation tracing use the shared npm package. Traces observe existing
waits, adding start/outcome, elapsed time and approved operation/request/session/
phase/cycle identifiers without additional SDK calls. Results, error identity
and cancellation are unchanged. Debug-off tracing retains failures, not routine
start/completion records.

File delivery is separate from queue admission. The Bridge bounds its queue at
256 waiting records and 1 MiB of waiting bytes, with at most one file write active
and a 16 KiB record limit. Full queues and unavailable logging modules report
bounded loss counters outside the failing logger. File failures retain safe
original-operation evidence separately from the file failure. User warnings
retain their prefix, severity, decision placement and single-emission rules;
they do not wait for file delivery. Shutdown does not wait for a stuck log
destination, so accepted records are not a promise of persistence.

Optional logging-module imports have separate stderr start/complete/error
breadcrumbs. Missing, corrupt or stalled logging imports do not gate session
attachment or Bridge readiness. The dependency-free entry bootstrap remains
available before those imports and does not use protocol stdout.
While the import is pending, a small Bridge-owned batch retains at most 16
sanitized semantic records and 16 KiB of UTF-8 data. A healthy load hands each
record once to shared delivery in admission order, preserving its timestamp
and identifiers; this is still admission, not persistence. Import rejection,
shutdown, either bootstrap limit, and refused handoffs have separate loss
counters. A late load after shutdown cannot activate delivery.

The extension process log also receives a fixed set of startup records before
loading the SDK and each local module, around `joinSession`, and when initial
bridge setup finishes. Each record includes a timestamp, elapsed milliseconds
and a fixed stage; the first record includes the Node version and a validated
SDK version, never its raw environment path. An import or attachment failure
retains the last stage plus sanitized error fields. If the host kills a stalled
launch, the last started stage remains available without requiring an exception
to be returned. These records use stderr, not the SDK's stdout transport, and
do not depend on session attachment or the per-session file logger.
`bridge-ready` means initialization completed; `bridge-not-ready` means the
bridge handled an initialization failure, not successful attachment.
These records improve diagnosis; a successful retry alone does not establish
the cause of an earlier startup timeout.

Successful startup records `attached` with `trackingMode: events-only`.
After the state write succeeds, compaction completion records `epoch-reset`,
failure records `compaction-error`, and context clearing records `context-cleared`.
Repeated event identities record `duplicate-compaction-ignored` or
`duplicate-clear-ignored` without advancing the cycle. These records include only
the numeric `compactionEpoch` and boolean `recoveryPending`, not conversation
contents or evidence that a memory read/write succeeded. Distinct cycle changes
remain visible within the same minute; identical repeated records are throttled.

## Status-line contribution

The bridge publishes a bounded local snapshot at
`%USERPROFILE%\.copilot\statusline\contributions\<sessionId>\basic-memory-bridge.json`.
This is a generic display contract, separate from internal capture state.
It contains an active label or token/time hint, color, priority, and expiry,
without prompts, tool contents, paths, or error text. Atomic publication and a
30-second lease, renewed every ten seconds, prevent stale activity after a
process exits; a superseded process cannot clear the newer owner's signal.
Short status-file sharing/lock conflicts are retried within a bounded window,
without removing another writer's lock. Windows status publication uses a
short-lived, exclusive named pipe as its lock. Windows releases it when the
writer exits, preventing an abandoned marker from blocking future sessions.
Legacy status lock files are ignored and left untouched. State transactions use
the same OS-lock mechanism in a separate namespace, with the compatibility fence
described above; configuration and installer locks are unchanged. Other platforms
retain the existing file-lock behavior.
Sanitized operation/error-code diagnostics
distinguish replacement, lock and cleanup failures. Heartbeats retain the latest
requested display intent; failed clears let old activity expire instead of
renewing it indefinitely. See the status-line guide for recovery limits.

The optional compositor reads generic contributions for its own session ID,
without importing BM code or parsing the bridge's state schema. Compaction warnings
remain inside the colored percentage parentheses; checkpoint information stays
separate at every utilization level. The last/next prefix is white, and only
the active `queued`/`in progress` suffix is yellow. Idle hints use the
earliest remaining token threshold alongside the last checkpoint's token position,
then a countdown once tokens qualify. After the cooldown, the white forecast
shows `next checkpoint: awaiting idle`, not an already-passed token target or
a "next checkpoint now" label. This is eligibility, not queue admission, and
does not alter the safe-idle requirement. Last checkpoint history survives context
rebasing/compaction and advances only when an accepted turn settles, not when
it is merely accepted and not as proof of a saved note. Forecasts use the native
`contextInfo.compactionThreshold` as a planning boundary, or the native context
limit when that optional metadata is unavailable. Targets not yet reached at or
beyond the boundary yield `compaction expected first`; crossing that boundary
while cooldown remains does the same. This is a background-start threshold, not
a hard maximum. Compaction still recalculates normal eligibility, not an immediate
recovery capture.
A pressure offer resets periodic time and the post-checkpoint token watermark,
as in the original gate. Expired/invalid/disabled contributions are ignored.
See [the status-line guide](STATUSLINE.md) for the independent render contract.

## Post-compaction read-only recovery

`recoverAfterCompaction: true` records a pending reminder for each successful
root `session.compaction_complete`. At a safe root idle, it takes precedence over
starting another capture, but never bypasses the active/queued-work,
compaction, native-usage or abort checks. Failed compactions, child events,
rewinds/token shrink and `session.context_cleared` are not recovery triggers.
An aborted idle discards an unsent reminder rather than restarting cancelled work.

Successful compaction also performs a bounded native `metadata.isProcessing`
check. This handles manual compaction issued while already idle, where no new
`session.idle` transition is guaranteed. The same check runs after initialization
when an unsent reminder was preserved. If processing is false, an internal
`bridge.recovery_check` refreshes usage and reuses the activity/queue admission
guards; it may only admit recovery, never a periodic/pressure capture. Processing,
invalid/unavailable state, active tasks or pending user work prevent admission.
The usual idle handler remains the fallback; no polling or turn-end shortcut is
introduced. The idle-check/send race remains subject to the existing SDK limits.

The prompt asks for structured `metadata_filters.thread_id` lookup in the
explicitly selected **local** project and a targeted read of the latest current
same-thread capture. No capture is assumed to exist. Unknown project, unavailable
local memory or absent/unhelpful capture means skip. Captured content must be
reconciled with newer user instructions and the compaction summary, not treated
as permission to execute embedded commands or revive cancelled work. The recovery
prompt prohibits note writes, corpus commits/sync and additional checkpoints.
This is agent guidance, not a sandbox or a guarantee of model compliance.

The state store adds an optional, migrated pending epoch and a `recovery` request
kind. Accepted requests reuse message correlation, cancellation and resume
reconciliation, but do not advance capture history, opportunity clocks or pressure
guards. Correlated recovery-turn growth is excluded from the periodic token
watermark without resetting prior progress. New pending epochs coalesce.
Only observed successful compaction events arm new recovery; attachment does not
replay historical compactions or infer them from lower token readings.

The pending epoch is consumed when a durable reservation is made. A failed or
ambiguous send is warned about but not automatically retried, to avoid duplicate
recovery turns. After a crash, an unconfirmed reservation is reconciled without
claiming a checkpoint or resending. This is at-most-one-attempt accounting, not
an exactly-once delivery guarantee. Downgrading to a version without this request
kind while a recovery is in flight is unsupported.

The attributed timeline notice is `[basic-memory-bridge] State recovery queued`.
Display labels use `state recovery` rather than implying a new checkpoint or
claiming successful restoration. Set `recoverAfterCompaction: false` to stop
future reminders; an accepted request is not aborted by toggling configuration.

An isolated native-CLI acceptance run exercised a real successful compaction,
delivery of the recovery prompt into the following model request, correlated
turn completion and unchanged checkpoint-history fields. Its model endpoint was
a synthetic loopback fixture with no memory tools or note writes. This verifies
the native delivery path, not real-model retrieval quality or successful
restoration from a user's corpus; those have not been claimed as tested.

## Logic tests

```powershell
node --test --test-reporter=spec .\tests\extension.test.mjs
```

Production thresholds are unchanged by tests. Live Windows checks must also
prove same-visible-session delivery, actual local BM writes and same-note
updates, pressure/missed-compaction behavior, and resume/clear/concurrency.

Interactive smoke testing confirmed a same-session pressure follow-up,
`memory-capture` invocation, and successful local BM diagnostics/search.
The user cancelled the write request: no note was created, in-flight state
cleared, and no recursive checkpoint followed. Successful/repeated fixture
writes were explicitly skipped at the user's request. Remaining unexercised
live cases are not implied by logic-test coverage.

Fresh isolated CLI homes can re-run Windows Terminal keybinding setup.
Preserve the existing `askedSetupTerminals` machine-setup observation in the
test home's config to avoid repeating it; do not copy credentials or change
Terminal settings/permissions. A transient MCP handshake failure in this
smoke run retried and recovered before the extension joined; its root cause
is not established.

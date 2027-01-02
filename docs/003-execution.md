# 003 Execution

This document follows an accepted Ticket through execution, delivery and recovery. It builds on [001 Domain model](001-domain.md) and [002 Authorization](002-authorization.md).

## Ticket stages

Each open Ticket has one stage, determined by what it is waiting for. Read the table from top to bottom; the first matching row wins.

| Stage | Condition | Panel label |
| --- | --- | --- |
| person / delivery | Delivering an Input to the Executor Session failed; it is retried after 2 seconds, then after a delay that doubles up to a minute, and a success, a new Assignment or the Ticket's end clears it | Input undelivered |
| person / answer | It has an Attention | Awaiting answer |
| person / review | The latest Report is `ready` | Awaiting review |
| person / blocked, failed | The latest Report is `blocked` or `failed`, and no person's message reached the Ticket since | Blocked · Failed |
| working / queued | No Assignment, or a pending one | Queued |
| idle | The latest Report is `waiting`, or the Assignment ended | Waiting for a Trigger |
| working | Everything else | Working |

A `person` stage means the Ticket cannot continue without human input. A new human message releases a `blocked` or `failed` Ticket to its Executor, so it moves to the next matching stage, usually `working`.

An `idle` Ticket has finished its turn without an outstanding question. A Trigger on a subscribed Thread can continue it.

## The Executor

Each Ticket gets an Executor Session named `worker-<ticket id>` and a directory named after the Ticket's short name. Directories are created under the configured execution root, which defaults to `<stateDir>/work`.

Executor Sessions run commands without approval as the operator's OS user. Their `dsh-superagent-worker` preset contains the tools needed for work and moves foreground shell commands to background jobs after 5 seconds. This lets a worker receive new messages at the next step instead of waiting for a long command to finish. A worker's job wait may last up to 5 minutes and yields early to a person's message; the job's end wakes it with the result. While CI is queued or running, a worker waits at least five minutes between checks and is woken by later CI notifications.

The main Session uses `dsh-superagent-router`, with the same 5-second shell and job-wait limits and a smaller tool set for routing. Sessions retain the preset selected at creation. Worker subagents use DeepSeek Harness's `standard` preset.

### Background work and worker slots

When a turn ends with shell jobs or subagents still running, the Ticket keeps its worker slot and stays working. It is not reported as waiting, and the main Session receives no waiting report. A completed job or subagent wakes the Executor with its result in the same slot. Once a turn ends with no background work, the Executor reports waiting normally.

After each turn, background work has at most 30 minutes to finish. At that limit, shell jobs are killed and the Ticket is reported waiting. The report includes the Executor's last words and which jobs were killed or subagents remain active. Subagents are allowed to continue. The Executor reads killed-job results on its next turn.

A handoff to a person frees the slot immediately and leaves the Report in effect. This applies after a `ready` Report or a question, unless another Input arrived since, and after any `blocked` or `failed` Report.

At handoff, subagents stop. Shell jobs, such as a server offered for review, may continue until the Assignment ends. They hold no slot and are exempt from the 30-minute limit, including after later turns. Their completion does not wake the Executor; it reads the results on its next turn.

A person can also start a turn by writing directly in the Executor Session. Its background work follows the same rules.

When an Assignment ends, its shell jobs are killed without waking the Session. Its subagents are released, and any completion turns they wake are dropped. The replacement Assignment and its waiting Inputs start after that shutdown finishes.

Stopping or restarting the plugin inside the DeepSeek Harness process uses the same shutdown path. Inputs not yet taken into Session history are retained. Shutdown waits up to 10 seconds for each worker's background work; a process restart ends that work outright. An Assignment interrupted while busy restarts with a recovery note.

Worker subagents, including nested ones, use DeepSeek Harness's `standard` preset with the worker's permissions. They retain only the worker's allowed work tools, and lose those tools when the Ticket ends. Under `standard`, a shell command moves to the background after 60 seconds. A subagent's jobs are killed when it ends.

### Preparing a Ticket directory

Before the first Assignment, if the Ticket directory does not exist, the prepare command runs once with `sh` in the execution root. It has ten minutes to finish. Without a prepare command, the worker starts in an empty directory.

A failed command fails the Ticket and records its output. A retry or a person's message on one of the Ticket's Threads tries preparation again. A typical command uses `git worktree` to create a checkout. A pull request belongs to the Ticket when its branch's last path segment matches the Ticket's short name.

### Concurrency

A Ticket holds a worker slot from the start of a launch, including preparation, or from the delivery that wakes its idle Executor. It also holds the slot throughout an active turn.

The configured concurrency limit applies to these slots, with one extra slot for a person's message or a status request. Such a wake can use the extra slot when normal slots are full, and takes the next free slot before a new launch. New work therefore cannot prevent a person from continuing an existing Ticket.

Other Inputs, such as CI results, wait for a normal slot. A launch waits in `working / queued` until a slot is free. Launches run concurrently, so a slow prepare command delays only its own Ticket.

### Worker processes

One process can run everything (`role: all`, the default). A deployment can also split it into one control process (`role: control`) and one or more worker processes (`role: worker`, each with a stable `workerId`) sharing one `stateDir` and Store. The control process keeps the main Session, every Source, Settings, the management panel, relays, notices and the outbox; each worker runs Executor Sessions in its own DeepSeek Harness home.

A Ticket belongs to the worker that launched its first Assignment (`workers-owner:<ticket id>`); later Assignments, Inputs and retries for that Ticket go to the same worker so its Session continues. A new Ticket's launch has no owner and any worker may claim it. Launch and delivery effects are claimed with a lease, so a stalled worker's claim expires; after a worker heartbeat is five minutes stale, the control process clears its ownership and restarts its running Assignments on other workers through the Engine, with the usual recovery note.

Worker tools and Executor callbacks write the shared Store, and relays, replies, notices and questions still go through the control process to the main Session and the Ticket's conversation. People therefore confirm progress in the same thread and see every Ticket in the control panel. Each worker reconciles the Store on a short tick and stops local turns and background work that another process ended or replaced. The configured concurrency limit applies per worker process.

### Throughput alerts

Each process monitors the managed Sessions it runs, the main Session in the control process and each Executor Session in its worker, through DeepSeek Harness's durable `session/event` stream. This is an event hook inside the plugin, not a webhook: `ctx.webhookRuntime` starts Sessions from external deliveries, and the Claude Code and Codex hook packages are not part of this profile. The `dsh-context` plugin projects the same throughput, but it is an external plugin in each DSH home and is not a dependency of dsh-superagent.

For each assembled `assistant/message` whose step reports output tokens and stream timing, throughput is `usage.outputTokens / decodeMs`, with decode time running from the first token (including one recorded on an earlier `assistant/attempt` of the same step) to the message. That matches DeepSeek Harness `sessionStats` and the `dsh-context` output speed. Steps shorter than `minDecodeMs` are ignored. When throughput stays below `minTokensPerSecond` for `consecutiveSteps` measured steps, the `alerts` settings enable alerts, and a Channel is configured, the Session's process queues one `notice` in the shared Outbox. A per-Session cooldown suppresses further notices for `cooldownMinutes`. A worker therefore alerts on its own Executor Sessions while the control process delivers the notice through the configured Channel; the control process alerts on the main Session itself.

The notice names the Session (`worker-<ticket id>` or the main Session id), its Ticket title and worker id when known, the approximate throughput in `tokens/s`, and the threshold. A Channel is any installed Source whose kind declares `channel`: `{"source": "wechat", "address": {}}` uses the mounted WeChat channel, whose address is ignored and whose bound owner receives the text; `{"source": "github", "address": {"number": "42"}}` comments on that Issue or pull request. A Source kind may declare fields and validation for such notice addresses through `SourceChannel.notice`; the panel edits those fields, or a raw JSON address when the kind declares none.

### Token usage

Each worker process watches the durable `session/event` stream of the Executor Sessions it runs, and of their subagents, and the control process watches the main Session that runs Evals, routing and replies. Each folds every provider-reported token bucket under the route (`provider/model`) that requested it and the DeepSeek billing period of the event's timestamp (`peak` or `off_peak`) into the shared Store. The fold mirrors DeepSeek Harness's token-usage projection: a retried step replaces its earlier bucket unless a retry has started, failed attempts keep the tokens they consumed, same-step settlement across a period boundary moves the earlier bucket, and a restored Session is re-seeded from its own events before live events continue, so a restart never double counts. After becoming ready, workers backfill in the background the local Sessions that predate usage tracking and upgrade flat records written before periods were tracked by re-reading their events, while the control process backfills the main Session and role `all` does both, so heartbeats and resumed Assignments are never delayed by a large history; live Sessions already tracked are skipped. Executor records are keyed by worker id and Session id, and the main Session's usage has its own records, so workers share one state directory without colliding and the main Session is never attributed to a Ticket.

The `pricing` settings hold the currency symbol (¥ by default) and, per provider/model route, prices per million tokens for off-peak hours and optional peak rates that fall back to the off-peak rate. Defaults are DeepSeek's official CNY list prices for `deepseek-official/deepseek-flash` and `deepseek-official/deepseek-v4-pro`; peak hours follow DeepSeek's schedule in Beijing time (Monday-Friday excluding Chinese public holidays, 09:00-12:00 and 14:00-18:00, using the 2026-2027 holiday snapshot), and every other time is off-peak. Views aggregate a Ticket's records per period and route, compute cost, and list routes without a configured rate; with any unpriced route the Ticket shows its token total and names those routes instead of a cost. Overview sums all Tickets with recorded usage plus the main Session's own usage and names the main Session's share, while the Execution Ticket list sums the Tickets matching the current filter, keeping each Ticket's own itemized total and peak/off-peak split. Legacy flat records without periods are priced as off-peak until re-seeded. Subagent Sessions count toward the Ticket that spawned them.

### Execution variables

The prepare command and Executor instructions receive the same execution variables. The command reads environment variables; the Executor reads their values and descriptions in its prompt. None contains credentials.

| Variable | Registered by | Value |
| --- | --- | --- |
| `DSH_SUPERAGENT_DIR`, `DSH_SUPERAGENT_NAME`, `DSH_SUPERAGENT_TICKET` | Executor | The Ticket's directory, short name and id |
| `DSH_SUPERAGENT_BLOCKED_COMMANDS` | Executor | Commands the Executor may not run |
| `DSH_SUPERAGENT_GITHUB_REPOSITORY` | GitHub | The Ticket's repository, `owner/name`: the repository of its originating Trigger, or the first watched repository for other Tickets |
| `DSH_SUPERAGENT_GITHUB_REPOSITORIES` | GitHub | Every repository the Source watches, comma-separated |
| `DSH_SUPERAGENT_GITHUB_ACCOUNT`, `DSH_SUPERAGENT_GITHUB_COMMIT_EMAIL` | GitHub | The agent account and its commit email |
| `DSH_SUPERAGENT_GITHUB_NUMBER`, `DSH_SUPERAGENT_GITHUB_PR_HEAD` | GitHub | The Issue or pull request that started the Ticket, and its head ref when it is a pull request |
| `DSH_SUPERAGENT_FEISHU_BOT`, `DSH_SUPERAGENT_FEISHU_CHAT` | Feishu | The bot, and the chat that started the Ticket |

Ticket-specific values come from its directory and originating Trigger. Other values come from the current deployment settings. Only the panel can change execution environment settings; text sent to the main Session cannot change the configured shell command.

Workers reach GitHub through the agent account's `gh` and Feishu through the bot's `lark-cli`. Blocked commands fail when invoked by name.

These wrappers and directories establish defaults, not a security boundary. A worker can still execute a program by absolute path.

## Merging

Auto-merge is governed by the **Delivery requirements** prompt. The host has no merge-specific decision logic.

By default, the Executor never enables auto-merge as the agent account: GitHub attributes the merge to whoever enabled it. Delivery requirements must name another account's CLI for merging. Without one, people merge the pull request.

The default instructions allow auto-merge only for a pull request opened for the Ticket, when it is ready, the required approvals cover the head commit, and additions plus deletions total fewer than 200 lines. Before pushing another revision, the Executor withdraws auto-merge.

Reviews without a body, such as approvals, also arrive as Triggers and can wake an Executor waiting for review. These instructions govern the agent, not GitHub's merge rules. To enforce approvals, require them in branch protection and dismiss stale approvals. Omit the merge CLI or remove the auto-merge paragraph to require manual merging.

## How a Ticket ends

- **Ready without a pull request:** a `ready` Report ends the Ticket as completed.
- **Nothing to do:** an Executor that finds no work for a person to act on, such as a request that does not reproduce or is superseded, reports `dropped`. The Ticket ends without a message, unless a matched rule asks for one, and a person's later message on its Threads resumes it.
### Pull requests

A Ticket follows the pull request it started from once its Executor reports it. It also follows each pull request opened from its branch once reported by the Executor or found by the GitHub Source. Reopened pull requests are followed again.

The Ticket is done when none of the pull requests it opened remain open. If it opened none, all pull requests it follows must be closed. It then ends with the outcome of the last relevant close and keeps its Subscriptions, allowing a later human comment to resume it.

A close does not end the Ticket while resumed, retried or recovered work is unfinished. It also waits if the Executor acknowledged or answered a follow-up it owns but has not since made a non-progress Report or ended a turn after reading that message. A later `ready` Report ends the Ticket once the same pull-request completion rule is satisfied.

Chat Channels receive one final notice about the pull-request outcome. GitHub already displays the outcome on the pull request itself. Removing a Ticket's Subscription to a pull request also stops it following that pull request.

"Awaiting review" therefore means a `ready` Report with a pull request.

### Archived Executor Sessions

An hourly sweep archives the Executor Session of each Ticket that ended more than one day ago in DeepSeek Harness's workspace registry. Archived Sessions are hidden from workspace surfaces and cannot take a model step until unarchived. A Session that is still active, already archived or unknown is skipped and tried again on a later sweep.

When a person's message resumes an ended Ticket, or a retry or new notification starts work on an open Ticket, its Session is unarchived before the next message is delivered. The Session log and the Ticket remain in the Store.

### Inactive workspaces

After the Session archive sweep, an hourly tick removes inactive Ticket workspaces once two days have passed since that process last removed them. A workspace is inactive when its Ticket ended more than one day ago, was not stopped by a person, and follows no open pull request of its own. The sweep removes the workspace directory and the DeepSeek Harness workspace registrations pointing at it. A Git workspace stays when it has uncommitted or untracked changes, a detached HEAD, or commits that no remote-tracking branch, imported pull-request ref or `main` contains; a clean worktree is removed with `git worktree remove` and its local branch is deleted so a later prepare command can recreate it. A directory outside the configured execution root is never removed. The last run is stored per process in Store, and worker processes serialize the sweep with a lock beside the execution root, so each worker removes its own workspace registrations on consecutive sweeps.

### Follow-ups and context Threads

The Executor decides human follow-ups on its Ticket's own Threads. It handles in-scope requests and hands back requests beyond its scope or for another Ticket. Once no Executor owns the message, it becomes a candidate for the main Session. The main Session may otherwise act on the follow-up only to stop work at the person's request.

An Input counts as read after the Session takes it into a step and subsequently reports or ends a turn. When a Ticket ends, unread messages that were not acknowledged, answered or handed back return to Eval, as described in [002 Authorization](002-authorization.md). Read messages left without action, such as thanks, do not.

Threads followed only for context still deliver messages, but do not give the Ticket ownership of human follow-ups or resume ended Tickets. Those messages can be assessed independently.

Sources poll subscribed Threads while a live Ticket subscribes, and for two weeks after the later of the last Trigger and the subscribing Tickets' end. Afterwards, messages arrive only through ordinary intake: GitHub notifications or Feishu live events.

## Failure and recovery

### Executor blocked or failed

When an Executor Session reports `blocked` or `failed`, or fails to start or errors, which records `failed`, the Ticket takes no automatic Input.

A passing failure of the model provider or the network, an HTTP 408, 429 or 5xx or a refused, reset or timed-out connection, is tried again first, three times with a growing backoff: a launch runs again, and a worker whose turn failed is told to go on; a failed prepare command is not tried again.

Once failed, CI and bot messages are recorded on it, but they are not delivered and do not wake the Session.

Its tools stay available, so a person can continue in the Session directly.

A launch that failed is not tried again on its own.

A person's message, a later Report that is neither `blocked` nor `failed`, or a retry ends the hold.

It is worked out from the stored Reports and Inputs, so a restart keeps it.
### Retry

Available while an open Ticket is in `person / delivery`, `person / blocked` or `person / failed`: a new Assignment, which starts its worker again and takes the Inputs that wait, is the remedy for each.

Once a person's message reached a blocked or failed Ticket, the Executor has the message, so the Ticket shows as working, or as queued when a failed launch starts again, and offers no retry, unless delivering that message failed.

A retry ends the current Assignment and starts a new one in the same Executor Session, directory, branch and pull request.

The Executor model applies only when a Session is created; an existing Session keeps its model.
### Restart

Running Assignments end with "host restarted" and new ones start with a recovery note that tells the Executor to check its directory, git history and GitHub before repeating any outside action, oldest Ticket first.

Assignments that are waiting, ready, blocked or failed stay as they are, unless an Input reached them after that Report, in which case they start again too.

Sessions, directories, Subscriptions, pending messages and the stored work below survive a restart, and so does the record of which messages each Executor Session took into its history, which a step does once it claimed them and before its model call: a message taken by a turn the restart cut off counts as read once a Report or the end of a turn follows, while one a step claimed but a cancel or error cut off before the history counts as unread.

A retry or a restart gives the new Assignment again the messages delivered to the Assignment it replaces that its Executor Session did not take, which a cancel or a cut-off step may have dropped; a copy still waiting in the Session, kept by a restart or persisted across a crash, is taken out before the new Assignment's first message, so the new delivery is the only copy.
### Stored work

What dsh-superagent does after a decision, such as relaying a candidate, a follow-up or a report to the main Session, launching an Assignment or delivering an Input, is stored first and done afterwards.

A relay or a delivery that fails, such as when its Session cannot be reached, is retried after 2 seconds, then after a delay that doubles up to a minute; a launch that fails fails its Ticket, unless the failure was a passing one, as above.

Each kind of work reports an error among the overview's system problems only after one item failed three times in a row; a failed Input delivery shows on its Ticket instead.

Relays to the main Session keep their order, and so do notices; a failed one holds back the later ones of its kind.
### Source failure

Every watched repository keeps its own read position, conditional-read ETags, pull caches and CI fingerprints. Within each repository, the GitHub Source reads each Issue, pull request and Thread on its own: a failed read keeps its error on its Thread, is read again on the next poll, and counts towards an error of the Source, which it reports after three failed polls in a row by default; any successful poll resets the count.

A GitHub read that fails at the network layer, such as an EOF or a TLS handshake timeout, is attempted three times with a one-second and then a two-second wait before it counts as failed; HTTP status errors and writes are not repeated. When a poll still fails, the Source's state and the Thread name each failed read briefly, without URL query strings, and say how many attempts the read made.

GitHub answers 404 also when the agent lost access to a private repository, so a 404 is retried.

A notified Issue or pull request whose reads keep failing is dropped a day after its first failed read, and at once when GitHub reports it as deleted; it then no longer fails the poll, its Thread keeps the error, and the Source's state names it.

Its read position stays where it was, so a later notification or a poll of its Thread reads what the failed reads missed.

Thread polls of pulls and comments send the ETag of their last read while the read position is unchanged; GitHub answers 304 for an unchanged list and charges no rate limit for it. A changed list is read in full and the read position steps to just before its newest item, so repeated polls stay conditional and overlapping items are deduplicated by Trigger ID.

When GitHub refuses a read for its rate limit, the round stops at once instead of counting every remaining read as a failure; the Source reports a paused warning with the reset time, waits for it, and then polls again. A rate-limit refusal is not a failed poll and does not count towards the error threshold.

The Feishu event consumer reports every failure, and polling of subscribed topics keeps each failure on its Thread.

A malformed item in a GitHub list or a Feishu page is skipped, and the Source's state counts it.
### Channel failure

Outgoing messages are stored and sent as stored work, retried with backoff from 5 seconds, doubling up to 300.

A Ticket's messages to one conversation go out in the order they were queued, so its acknowledgement comes before its later answer or result: a message waits while an earlier one of the same Ticket to the same conversation has not gone out, until that one has failed three times in a row and shows as a problem.

Messages of other Tickets, and messages of no Ticket, do not wait for it.

A message with failed attempts is a system problem until it goes out or is withdrawn.

A message is dropped only when its Source no longer listens to the conversation, or when the Source answers that the conversation can never receive it; while its Source is off, it waits.

The Sources answer that for a deleted Issue or a locked conversation on GitHub, and for a recalled message or one Feishu no longer finds on Feishu.

A reply to a review comment that no longer exists goes to the pull request's conversation instead.

A dropped message keeps its record, with when and why it was dropped and the Ticket it was for, so it is never queued again; a dropped acknowledgement reads as dropped, not sent.
### Pause processing

Processing pauses while a person pauses it, or outside the intake windows when the `intake` settings use scheduled mode. Both hold the same work: no new Evals start, running Evals do not expire, no Assignments launch, Input delivery and replies wait, and a launch already under way waits until processing resumes.

Sources keep recording Triggers, and a running Executor turn is not interrupted.

A person's message to an ended Ticket waits: the first pass after the pause resumes the Ticket, if its Mandate holds under the Policy then.

An Eval in progress does not expire during a pause; its deadline moves later by the pause's length.

The intake schedule is configured in the Execution settings as always open or as scheduled weekly windows, each with weekdays, either a start and an end clock time or an all-day window, and an IANA timezone; a window whose end is earlier than its start crosses midnight. A holiday date, from the manually listed YYYY-MM-DD dates or from the Chinese public holidays synced when automatic holidays are on, follows the holiday rule for the whole local day: open all day or closed all day. Entering a window or switching to always lets the next pass start the backlog. A person's pause stays in effect during open windows until a person resumes it.
### Invalid configuration

A stored Source configuration that its kind rejects disables that Source instance.

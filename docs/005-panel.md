# 005 Panel

Open **Superagent** in the DeepSeek Harness Web sidebar to supervise the agent. The panel prioritizes work that needs a person, then system health and history. This document builds on [000 Philosophy](000-philosophy.md) through [004 Prompts](004-prompts.md).

## Three questions

Opening the panel answers three questions, in this order:

1. Does anything need me now?
2. Is the system healthy and doing the right things?
3. What is the history of one piece of work, from Trigger through Eval to Ticket?

## Tabs

The tabs follow the workflow: **Overview**, **Source**, **Trigger**, **Eval**, **Execution**, and **Settings**. Until repository and account setup succeeds, Overview shows what is missing and links to the relevant setting.

| Tab | Shows |
| --- | --- |
| Overview | Tickets needing action, total Token usage and cost of all Tickets and the main Session with the input, output and cache breakdown and the main Session's share, system problems, activity counts for the last 24 hours, and Executor load. Each block links to its detailed page |
| Source | Source state, setup problems and non-zero counts. Filtered Triggers and dropped messages cover the same 24-hour window as Overview |
| Trigger | Threads filtered by Subscribed, Evaluating, New Triggers in 24 h, or All Threads. Each Thread shows its Triggers newest first, Decisions and Subscriptions |
| Eval | Decisions with their reason and matched rules |
| Execution | Executor state, Pause processing, the scheduled intake status and the next window boundary with a link to its settings, a total of the filtered Tickets' tokens and cost, and Tickets filtered by Open, Pending, Working, Waiting for a Trigger or Ended. Each Ticket with recorded usage shows its tokens and estimated cost; details show actions, authorization, token usage, waiting Inputs, Subscriptions and Assignments |
| Settings | Sources, Eval, Execution, Pricing, Alerts, Prompts and Deployment. Each group includes its save history |

### Reading individual records

A dropped message links to its Ticket, or to its Thread when it has no Ticket. The Source page explains whether its conversation disappeared or the Source stopped listening to it.

A human follow-up still owned by an Executor is marked **Delivered to Ticket**, without an Eval. The Thread also shows hand-back reasons and context-only Subscriptions. **Evaluate again** can send that follow-up to Eval, or retry a Trigger with no effective judgement: one filtered by its Source, an unavailable Eval, or a delivered message with neither a non-stop Decision nor an Executor acknowledgement.

Ticket details show the originating Trigger, Decision and reason, scope and Policy version. Assignments and secondary details are folded below the immediate actions. **Retry** is available for failed Input delivery or a Ticket waiting for a person after a blocked or failed Report. Ended Tickets show outcomes such as **Pull request merged** or **Stopped by a person**.

Ticket rows and pages show the tokens its Executor and subagent Sessions consumed, broken down into input, output, cache read and cache write, and the estimated CNY cost under the configured DeepSeek off-peak/peak rates; the Ticket page and totals also show the peak and off-peak token and cost split. Overview totals all Tickets with recorded usage plus the main Session that runs Evals, routing and replies, and names the main Session's share; the Execution status totals the Tickets matching the current filter. Each block names unpriced routes instead of a cost when any route lacks a rate. A Ticket with any unpriced model route shows its token count and names the unpriced routes instead of a cost. The Overview's Executor block shows how many Tickets are running out of the concurrency limit, and the Execution status repeats the running and queued counts.

## Settings groups

- **Sources:** one card per Source with its switch, fields and verified account facts. The GitHub card lists the repositories it watches as `owner/name` rows, and offers receive-all switches for new Issues, pull requests, comments and default-branch CI in those repositories. Polling and read limits are under Advanced.
- **Eval:** the Policy version and rules, followed by **On each Source** and the Eval settings. Each Source tab contains its allowed list, membership sync, admission table and bot list. Sync runs at startup and on **Sync now**. The admission table distinguishes receiving scope, sender membership and whether the message addresses the agent. Eval settings select the accept mode, timeout and assessment model.
- **Execution:** the intake schedule and the Executor settings. The intake schedule switches between always taking work and scheduled weekly windows, each with weekday toggles, an All day toggle or start and end times in an IANA timezone; an end earlier than a start crosses midnight, and scheduled mode requires at least one window. Holiday dates, either extra YYYY-MM-DD dates or Chinese public holidays synced from holiday-cn when automatic holidays are on, follow the holiday rule (closed all day or open all day) and are shown with the sync status, source and refresh action. Outside the windows processing pauses like Pause processing, so Sources keep recording Triggers and the backlog starts in the next window; a person's pause still applies on top. Executor settings cover the worker model, concurrency, directory root, prepare command and blocked commands. Clicking an available variable inserts it into the prepare command.
- **Pricing:** the currency symbol (¥, CNY) and, per provider/model route, off-peak and peak prices per million tokens, used to estimate Ticket and main Session costs from provider-reported usage. Defaults are DeepSeek's official CNY list prices for the official DeepSeek Flash and V4 Pro routes, with peak hours in Beijing time on weekdays 09:00-12:00 and 14:00-18:00 excluding Chinese public holidays (2026-2027 snapshot) and off-peak the rest of the time; an empty peak rate falls back to the off-peak rate. Edit the rates to match your bill.
- **Alerts:** whether to send a throughput-drop notice, the `tokens/s` threshold, the shortest decode window, consecutive low steps, cooldown minutes, and the Channel the notice goes to. A Channel that declares notice fields, such as GitHub's target repository and Issue or PR number, shows those fields; others take a raw address as JSON.
- **Prompts:** **Edit** changes team sections, built-in parts and skills. **Full prompt** shows the assembled text and compares it with saved text or defaults. **History** lists versions. Edited built-in parts are marked changed and can be reset; templates list their required placeholders.

  An upgrade that changes an overridden default marks it **Default updated** (默认内容已更新). The panel compares the old and new defaults above the team's text. If the old default was not recorded, it compares the team's text with the new default instead. Choose **Keep my text** or **Use the new default**. Overrides for removed parts are listed below the tab bar and dropped on the next save.
- **Deployment:** startup problems with **Check again**, the state directory and machine limits. Saved limits apply without restart. The DeepSeek Harness Plugin Manager exposes the same page.

## Search

The header search finds Triggers by text, id, Feishu message id or a stored link, such as a GitHub comment URL. A Feishu link missing from the original message becomes searchable only after the host reads it during the current process lifetime.

Search also finds Threads by references such as `#12` (among the watched repositories) or a repository-qualified GitHub URL, and Tickets by title or a matching Thread.

## Principles

1. **Focus on what matters.** Every element answers one of the three questions, or it is removed. A number appears only when it changes what the supervisor does.
2. **Precise definitions.** Categories have checkable definitions, are mutually exclusive and cover every case, as the Ticket stages do. A label says whom a row waits for and what it needs, not an internal status code.
3. **One place per concept.** Source state belongs in Source; Threads and Triggers in Trigger; Decisions in Eval; Tickets in Execution. Settings are grouped by the concept they configure. Overview summarizes these pages and links to them instead of becoming another detailed view.
4. **Domain structure.** The panel uses the domain terms. Internal identifiers appear only in folded details, and names replace identifiers where they can be resolved.
5. **Honest state.** A count equals the length of the list it links to, and no state contradicts another fact.
6. **Quiet by default.** Healthy states take no extra space. Problems must be actionable; a one-off network error is not enough. Rows needing a person offer their action directly. Keep page explanations to one sentence and put further detail in the (?) tooltip. Destructive actions require confirmation.
7. **Consistent controls.** Use DeepSeek Harness design tokens and control behavior. The same information should look the same throughout the panel. Each settings block has one save bar, visible only while changes exist, a save runs or a save fails.

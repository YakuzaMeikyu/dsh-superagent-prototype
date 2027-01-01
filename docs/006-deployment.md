# 006 Deployment

Use this guide to install, configure and operate dsh-superagent. It covers accounts, startup checks, upgrades and troubleshooting, building on [001 Domain model](001-domain.md) through [005 Panel](005-panel.md).

## What runs

- **A dedicated DeepSeek Harness profile**, called `superagent` in this guide. Create it from the Web profile template. It loads the bundle and serves its panel on `127.0.0.1`. Keep it separate from the profile you work in: the plugin changes process-wide `PATH` and git settings, and its process needs independent restarts and upgrades.
- **An agent GitHub account.** The agent comments, pushes branches and opens pull requests as this account, through a GitHub CLI signed in only as that account.
- **Optional:** a Feishu bot for chat requests.

Plugin configuration holds the state directory and machine limits. Use the panel for everything else: Sources for the repositories and accounts, Policy for allowed lists, and Execution for worker directories and commands.

### Permissions and isolation

The bundle defines `dsh-superagent-worker` for Executors and `dsh-superagent-router` for the main Session. They appear in the DeepSeek Harness preset list but are intended only for dsh-superagent. Do not select them for personal Sessions or disable their configuration rows. The application needs them to create and resume its Sessions.

Opening a blank managed Session in the Web UI can select the profile's default preset. dsh-superagent restores its role-specific preset before the first turn.

Both presets run with `danger-full-access` as the operator's OS user and read messages from subscribed Threads. Account wrappers choose the agent's credentials by default; they do not isolate the process. A worker can execute programs by path and read the operator's home directory. For isolation, use a dedicated OS account containing only the agent's credentials.

## Prerequisites

- Node.js 24.22.3+ or 26.13.1+ (the DeepSeek Harness 0.3 requirement), pnpm, git 2.32+, Python 3.8+ and tmux
- GitHub CLI (`gh`) 2.48 or later. Source CLI fields must point to `gh` or `lark-cli` wrappers; the host relies on their subcommands and output formats.
- One or more repositories on github.com; GitHub Enterprise Server is not supported. A single dsh-superagent instance watches all of them together, each with its own Threads, read positions and pull caches. To create a checkout per Ticket, keep a local clone for each repository from which the prepare command can add worktrees. Install `git-lfs` if a repository uses Git LFS.
- A model provider configured for DeepSeek Harness. dsh-superagent uses the profile's default model unless the Eval or Execution settings name another.
- For Feishu: `lark-cli` (tested with 1.0.90) and a Feishu or Lark app with a bot

## Accounts

### Agent GitHub account

1. Create a GitHub user account for the agent and give it write access to every repository the Source watches. A GitHub App cannot be the agent, because dsh-superagent reads the account's notifications.
2. Give it a GitHub CLI that uses only its own credentials:

   ```sh
   mkdir -p ~/.local/bin
   cat > ~/.local/bin/gh-agent <<'EOF'
   #!/bin/sh
   GH_CONFIG_DIR="$HOME/.config/gh-agent" exec gh "$@"
   EOF
   chmod +x ~/.local/bin/gh-agent
   gh-agent auth login
   gh-agent api user --jq .login
   ```

   Sign in as the agent account; the last command prints its login. dsh-superagent reads the login the same way.

### Feishu bot (optional)

1. Create a self-built app with the bot capability. Grant it the permissions to receive message events, read and send chat messages, and read chat members, then publish the app version.
2. Give the bot its own `lark-cli` configuration, restricted to the bot identity, and a wrapper:

   ```sh
   LARKSUITE_CLI_CONFIG_DIR="$HOME/.lark-cli-dsh-superagent" lark-cli config init --app-id <cli_…> --app-secret-stdin
   LARKSUITE_CLI_CONFIG_DIR="$HOME/.lark-cli-dsh-superagent" lark-cli config strict-mode bot --global
   cat > ~/.local/bin/lark-bot <<'EOF'
   #!/bin/sh
   export LARKSUITE_CLI_CONFIG_DIR="$HOME/.lark-cli-dsh-superagent"
   exec lark-cli "$@"
   EOF
   chmod +x ~/.local/bin/lark-bot
   ```

   The first command reads the app secret from standard input. Use a separate configuration directory: `lark-cli` allows one profile per app id, and your personal configuration may already contain a user login for that app.

   The host refuses a CLI that can act as a user. It reads the app id, Feishu/Lark brand and bot `open_id` from the bot configuration.

   Both configurations share the keychain entry for the app secret. To remove only the bot configuration, delete its directory; do not run `lark-cli config remove`, which would affect the shared secret.

## Install

Run this block once, on a machine that has no `superagent` profile yet:

```sh
npm install -g @deepseek-ai/dsh@0.3.0-rc.4
dsh superagent --from-default-profile web --dump-config > /dev/null
dsh plugin --profile superagent add @yakuzaryo/dsh-superagent
```

The pinned version above is public; other versions must satisfy `engines.dsh` in `package.json`.

The second command creates `~/.dsh/profiles/superagent` from the DeepSeek Harness Web template, and the third installs this bundle from npm and adds `@yakuzaryo/dsh-superagent` to `dsh.profile.bundles`. Set `DSH_HOME` to relocate the default `~/.dsh` directory.

To install from a checkout instead, clone this repository, install its dependencies and build it, then link the checkout:

```sh
git clone <this repository> dsh-superagent && cd dsh-superagent
pnpm install && pnpm build
dsh plugin --profile superagent add "link:$PWD"
```

An npm installation also contains `SETUP.md`, `docs/`, `examples/` and `scripts/dsh-superagent` in its package directory (`<DSH_HOME>/profiles/superagent/node_modules/@yakuzaryo/dsh-superagent`); run the procedures below from there or from the checkout. The service script keeps logs and control files under `.artifacts/` beside itself.

Run the profile-creation command only for a new installation. If the profile already exists, that command replaces it and deletes its `cordis.patch.yml`, including machine configuration. Do not use it for upgrades.

## Machine configuration

Copy [examples/profile.cordis.patch.yml](../examples/profile.cordis.patch.yml) to `~/.dsh/profiles/superagent/cordis.patch.yml`, replacing that file, and replace every `<placeholder>`. For Feishu, also enable the `dsh-superagent-feishu` entry there. The `webserver` entry sets the panel's port.

| Key | Required | Meaning |
| --- | --- | --- |
| `stateDir` | yes | Absolute path: the database, the lock, the command shims in `worker-bin`, the agent's git configuration and, by default, the Ticket directories in `work`. Back it up before upgrades |
| `role` | no | `all` (default) runs the control plane and Executor Sessions in one process; `control` runs the main Session, Sources, panel, relays and outbox only; `worker` runs Executor Sessions for the shared `stateDir` |
| `workerId` | no | Required with `role: worker`; a stable identity of letters, digits, `.`, `_` and `-` up to 64 characters, kept across restarts so the worker keeps its Sessions. Refused with other roles |
| `promptMaxChars`, `admissionContextMaxPages`, `admissionContextTimeoutMs` | no | The largest saved prompt configuration, and how many Thread pages one assessment reads within what time |

After the first start, edit machine limits in **Settings → Deployment** or the DeepSeek Harness Plugin Manager. Changes apply without restart. `stateDir` cannot be changed there. Invalid values or unknown configuration keys prevent startup; the log identifies the key.

### Worker pool

To run Executor Sessions in separate DeepSeek Harness processes, give the control profile `role: control` and run one or more worker profiles with the same `stateDir`, each in its own `DSH_HOME`:

- A worker profile loads the same `@yakuzaryo/dsh-superagent` bundle, prompt and model provider configuration, and credentials as the control profile. It needs its own `webserver.port` (loopback) and its own `DSH_HOME`; do not share a DeepSeek Harness home between processes.
- Set `role: worker` and a unique stable `workerId` on each worker's `dsh-superagent` row. Keep the `workerId` when restarting that worker so its Sessions and Tickets stay together. Its `stateDir` must be the control's `stateDir`.
- Leave `role: all` out of a pool: the control process refuses to start beside fresh workers, and a worker refuses to start without a fresh control heartbeat. Start the control process first.
- Source watchers and the WeChat plugin inject the `orchestrator` service, which only the control process provides; workers therefore stay out of polling and chat polling even if their profile lists those entries. Workers register the GitHub and Feishu Source kinds themselves for Ticket environment and context.
- Keep the `stateDir` on a local filesystem both processes see. Ticket directories under it are shared, while each Ticket's worker Session lives in its owner worker's `DSH_HOME`; opening a worker's Session in the workspace UI means opening that worker's DeepSeek Harness.
- Inactive Ticket workspace directories under the execution root are removed two days at a time, after the Session archive sweep; workers serialize the sweep with a lock beside the execution root, and each worker removes the workspace registrations in its own `DSH_HOME`.
- A restart of a worker interrupts its running Assignments; they restart with a recovery note when it comes back (or the control recovers them after its heartbeat has been stale for five minutes). Restart workers one at a time to keep other workers serving.
- When the control starts as `role: control` on a `stateDir` whose Tickets ran under `role: all`, its unowned running Assignments restart on a worker with a recovery note, and unowned pending Assignments are queued again. Tickets owned by a live worker keep their Session.

Each worker enforces `settings.executor.maxWorkers` itself, so a pool of N workers can run up to N times the limit at once. The panel's load counts running Tickets across the pool against that limit.

## Start and stop

```sh
scripts/dsh-superagent start
scripts/dsh-superagent status
```

`start` runs `dsh --profile superagent` in tmux session `dsh-superagent`, or `dsh-<profile>` for another profile. It waits up to one minute for the runtime to become ready or report a setup requirement. On a first run it prints the missing setup information. It refuses duplicate instances, including ones started outside this script.

`stop` and `restart` request graceful shutdown and wait up to five minutes for Executors. They never force-kill the process or touch other tmux sessions.

`status` prints process ids, health and setup problems. For a different profile or port, use `--profile` and `--url`, or set `DSH_SUPERAGENT_PROFILE` and `DSH_SUPERAGENT_URL`.

`status`, `start` and `restart` exit with one of four codes:

| Code | Meaning |
| --- | --- |
| 0 | The service runs normally |
| 1 | It does not run, runs twice, does not answer, or its runtime reports an error; a restart may fix it |
| 2 | It runs, but a part other than the runtime, such as a Source or a Policy sync (`sync:<source id>`), reports an error; a restart does not fix it |
| 3 | It runs and waits for setup; a restart does not fix it |

A Source that is still starting counts as normal operation. So does a Feishu bot that setup could not check.

`status` returns failed parts and their details under `errors`, and setup requirements under `setup`. `start` and `restart` print those problems as lines; they exit 1 if the service never comes up. Only an intentional `stop` pauses automatic recovery.

Each profile stores logs and control files under `.artifacts/`:

- Startup logs: `dsh-superagent-<profile>-<date>-<time>-<pid>.log`, where the pid belongs to the script. The newest 20 are kept.
- Control files: `control/profiles/<profile>/`, containing the stop marker, lock and process id.

Open the URL printed in the log, then choose **Superagent** in the sidebar.

### Hourly check

Create the hourly check in the DeepSeek Harness profile you normally use, not in `superagent`. It must keep running when the agent service is down. Ask an agent in that profile to create an hourly schedule using this prompt, with the checkout path filled in:

```text
Check dsh-superagent: run `scripts/dsh-superagent --profile superagent status` in <checkout>. Exit 0: do nothing and say nothing. Exit 2: do not restart; tell me each part under `errors` with its detail, unless you already told me about the same ones. Exit 3: do not restart; tell me what `setup` says setup needs, unless you already told me. If it reports manually_stopped: true, leave it stopped. Otherwise (exit 1) run `scripts/dsh-superagent --profile superagent --respect-stop restart`, which exits the same way: 0 means it recovered, so say nothing; 2 and 3 are reported as above; if it exits 1 or fails otherwise, read the newest .artifacts/dsh-superagent-superagent-*.log and the Troubleshooting section of docs/006-deployment.md, fix what you can, and tell me what was wrong and what you did.
```

`--respect-stop` preserves an intentional stop. Only `stop` writes the marker; `start` clears it. `restart` writes no marker, so the check can recover a restart whose shutdown timed out.

## Settings

Setup must succeed before polling or work starts. Overview lists missing requirements and links to their settings. A settings change runs setup again. If you fix something outside the application, such as CLI authentication, choose **Check again**.

1. **Sources.** Add each GitHub repository (`owner/name`) and the agent CLI, for example `/home/me/.local/bin/gh-agent`. Requests normally arrive through the agent account's notifications. A new Issue or comment mentioning the account arrives on the next poll; adding a mention by editing an existing Issue body does not. Post a new comment instead. For Feishu, set the bot CLI, chats, each chat's receive-all or mentions-only mode, and whether to receive direct messages.
2. **Policy.** The two example rules can be edited or removed. Under **On each Source**, add the GitHub accounts and Feishu users who may ask for work; until a list has someone, no request can become a Ticket. With Feishu, a chat can be chosen to sync the list from, at startup and on **Sync now**.
3. **Execution.** The directory root and a prepare command. `DSH_SUPERAGENT_GITHUB_REPOSITORY` names the Ticket's repository, so one prepare command can keep a local clone per watched repository, for example under `/home/me/src/<name>`. To give each Ticket a checkout of its repository:

   ```sh
   git -C /home/me/src/widgets fetch --no-tags "https://github.com/$DSH_SUPERAGENT_GITHUB_REPOSITORY.git" "${DSH_SUPERAGENT_GITHUB_PR_HEAD:-HEAD}:refs/dsh-superagent/$DSH_SUPERAGENT_TICKET" &&
   git -C /home/me/src/widgets worktree add -b "agent/$DSH_SUPERAGENT_NAME" "$DSH_SUPERAGENT_DIR" "refs/dsh-superagent/$DSH_SUPERAGENT_TICKET"
   ```

   List personal CLIs, such as one signed in to your own account, as blocked commands.
4. **Alerts.** Turn throughput alerts on, set the `tokens/s` threshold and cooldown, and select the Channel that receives a notice. Choose a mounted Source such as the WeChat channel, or GitHub with the target Issue or PR number. With no Channel configured, alerts stay off; enabling them requires a Channel.
5. **Prompts.** Set the team sections: the GitHub disclosure line, review bots, the commit author and the auto-merge condition.

### Management API

The panel uses a local HTTP API that agents can also call. `SETUP.md` uses it to save settings, and the service script reads `GET state`.

Send requests to `http://127.0.0.1:<port>/orchestrator/api/` with `x-orchestrator-request: 1`. The host must be `127.0.0.1:<port>` or `localhost:<port>`. Missing headers or an `Origin` from another site receive 403.

API saves have the panel's permissions. They can change execution environment and setup account fields, unlike saves made through the main Session's tools.

Agents may rely on these routes and fields. The other routes in `src/app/api.ts` serve the panel and change with it.

| Request | Answer |
| --- | --- |
| `GET state` | What every page reads: `setup`, with `problem` and `feishuProblem`, each `null` or a setup problem with `place`, `code`, `values` and `detail`, and `accounts` once setup resolved them; `health`, an entry per part, below, with `state` (`starting`, `ready`, `paused` or `error`), `detail` and `at`; `load`, the Executor Sessions `running`, the Tickets `queued` and `maxWorkers`; `paused`, a person's manual pause; `intake`, the schedule's `mode`, `timezone`, `windows`, effective `holidays`, `autoHolidays`, `holidayMode`, whether it is `open` now, `next`, the next `{ "at": "<ISO time>", "open": true|false }` boundary or `null`, and `holidayCalendar`, the synced or fallback Chinese public-holiday calendar with `dates`, `years`, `source`, `sourceUrl`, `fetchedAt`, `stale`, `fallback` and `error`; and `masterId` |
| `GET settings` | `blocks`: `policy`, `eval`, `executor`, `intake`, `alerts` and `pricing`, each with its `value` and its `revision`; `channels`: installed Channel-capable Sources, each with `id`, its `title`, and `fields` (the notice address form, or `null` for a raw JSON address); `sources`: the Source instances, each with `id`, `kind`, `installed`, its block's `value`, `{"enabled": …, "config": {…}}`, and `revision`, its kind's form, and its setup `problem` when it has one; `policyVersion`; and `environment`, the execution environment's `root` and `variables` |
| `GET sources` | Each Source's status: `state` (`missing`, `off`, `error`, `setup`, `starting`, `paused` or `ready`), the `health` of its parts, its setup `problem`, the last day's `stats`, the Triggers it `filtered` in that day, and the messages it `dropped` in that day, newest drop first, each with its `channel`, `preview`, `ticket` (`id` and `title`) when it was for one, its `thread` when the store has it, and `dropped.at` and `dropped.reason`, `channelGone` or `channelIgnored` |
| `PUT settings/<block>` with `{"value": …, "revision": n}` | Saves one block: `saved`, the block's new `revision`, `policy_changed` and `restarting`. `value` is the whole block, as `GET settings` holds it; a missing key takes its default |
| `POST executor/pause` with `{"paused": true}` or `false` | Pauses or resumes a person's manual pause: `paused`. The intake schedule pauses processing on its own outside its windows |
| `POST intake/holidays/refresh` | Refreshes the Chinese public-holiday calendar from holiday-cn now and stores it in the state directory: `calendar`, the same calendar `GET state` returns |
| `POST setup/check` | Runs setup again by restarting dsh-superagent: `restarting: true`. Refused when setup has nothing to fix |
| `POST policy-sync/<source id>` | Syncs that Source's allowed list now: `policy`, the Source's part as saved |
| `GET prompts`, `PUT prompts` with `{"config", "baseRevision"}` | Reads the prompt configuration: `current`, with its `revision` and `config`, `defaults`, `sections`, the team sections in the order Sessions read them, `skillName`, the pattern of a team skill's name, `builtin`, the names a team skill cannot take, and `skillPrefix`, which Sessions load a skill's name under. Or saves it: the new `revision` |
| `POST tickets/<id>/retry`, `POST tickets/<id>/stop` | Retries or stops a Ticket, as the panel does |

Health entries are grouped by responsibility:

| Entry | Reports |
| --- | --- |
| `runtime` | The application itself |
| `models` | Sessions waiting on a model-budget retry |
| `evals` | Unavailable Evals from the last hour with no later judgement or dismissal |
| `assessment`, `launch`, `delivery`, `relay`, `notice`, `reply` | Stored work described in [003 Execution](003-execution.md); delivery counts waiting work, while reply covers Channel messages |
| `worker` | Executor Session event handling; appears after its first failure |
| `github`, `feishu`, `history` | Source polling, events and history recovery |
| `sync:<source id>` | Allowed-list synchronization |

A refusal has a status and `error`, its English text:

- 400: an invalid value (`issues`, each with its `path`), a failed account check (`setup`), a fixed refusal (`code` and `values`), or a body that is not JSON or is too large.
- 404: something that does not exist.
- 409: a stale revision.
- 500: anything else.

The blocks:

- `source:github`, `source:feishu`: `{"enabled": true, "config": {…}}`. GitHub's config has `repositories` as `[{"id": "owner/name"}]` and `cli`, and the switches `observeIssues`, `observePulls`, `observeComments` and `observeCi`, off by default, which receive every new Issue, new pull request and comment in the watched repositories and their default branches' CI; Feishu's has `cli`, `chats` as `[{"chatId": "oc_…", "name": "…", "listen": "mentions"}]` (or `"all"`), `directMessages`, and `otherChats` as `"none"` or `"mentions"`.
- `policy`: `{"rules": […], "sources": {"github": {"allowed": [{"id": "<login>"}], "bots": [{"id": "dependabot[bot]"}]}, "feishu": {"allowed": [{"id": "ou_…", "name": "…"}], "syncChat": "oc_…", "admission": {"oc_…": {"unlistedAddressed": "explicit"}}}}}`. `bots` lists the bots whose messages may become inferred candidates. An `admission` row is keyed by chat id, `other` or `direct` for Feishu, and by `issues`, `pulls`, `comments` or `ci` for GitHub; an unset cell takes its default (see [002 Authorization](002-authorization.md)).
- `eval`: `mode`, `timeoutSeconds` and `model`.
- `executor`: `model`, `maxWorkers`, `directory`, `prepare` and `blockedCommands`. The processing pause is a setting of its own, `paused`, which `POST executor/pause` sets.
- `intake`: `mode` (`always` or `scheduled`), `timezone` (an IANA name, default `Asia/Shanghai`), `windows`, `holidays`, `autoHolidays` and `holidayMode` (`closed` by default, or `open`). `windows` holds at most 12 entries: either `{"days": [1..7], "allDay": false, "start": "HH:MM", "end": "HH:MM"}` (ISO weekdays, Monday 1, Sunday 7; end earlier than start crosses midnight) or `{"days": [1..7], "allDay": true}` with no clocks. Scheduled mode requires at least one window, and a timed window's start and end must differ. `holidays` lists up to 366 unique real local `YYYY-MM-DD` dates; when `autoHolidays` is true the Chinese public holidays from `NateScarlet/holiday-cn` for the adjacent Beijing years are merged with them, cached for six hours under the state directory's KV store, refreshed by the control process on startup, every six hours and after an `intake` save, and replaced by the built-in 2026–2027 fallback list while the source is unavailable. Each matching holiday date is handled all day by `holidayMode`: closed all day or open all day, overriding weekday windows. Processing is paused while `paused` is true or while scheduled mode is outside every window and holiday rule; changing `intake` does not change the Policy version.
- `alerts`: `{"enabled": false, "minTokensPerSecond": 50, "minDecodeMs": 1000, "consecutiveSteps": 1, "cooldownMinutes": 10, "channel": null}`. `channel` is `null` or `{"source": "<Source id>", "address": {"<key>": "<value>"}}`; enabling alerts requires an installed Source whose kind declares a Channel, and a Channel that declares a notice form validates its address (for GitHub, `address.repository` names a watched repository, blank for the first, and `address.number` is the positive Issue or PR number).

Changing the repositories or CLI runs the corresponding setup check first. A failed check returns 400 with details in `setup`. A successful account change, or any save while setup is pending, returns `restarting: true`. The API is temporarily unavailable while the application restarts.

```sh
api=http://127.0.0.1:3082/orchestrator/api
rev=$(curl -s -H 'x-orchestrator-request: 1' $api/settings | jq '.sources[] | select(.id == "github") | .revision')
curl -s -X PUT -H 'x-orchestrator-request: 1' -H 'content-type: application/json' $api/settings/source:github \
  -d "{\"value\": {\"enabled\": true, \"config\": {\"repositories\": [{\"id\": \"acme/widgets\"}, {\"id\": \"acme/gadgets\"}], \"cli\": \"$HOME/.local/bin/gh-agent\"}}, \"revision\": $rev}"
```

## Setup checks

Setup uses the DeepSeek Harness subprocess service, as worker shells do. It removes environment variables whose names contain KEY, PASSWORD, SECRET or TOKEN.

Setup verifies every watched GitHub repository and the agent's push access to each, writes the worker environment, and checks that git uses only the agent credentials for github.com. A Feishu setup failure disables only the Feishu Source.

The process environment that setup writes:

- **Command shims** in `<stateDir>/worker-bin`, first on `PATH`: `gh` runs the agent's CLI; `lark-cli` runs the bot's CLI; blocked commands fail. A shim removes its own directory from `PATH` before it runs its target.
- **git configuration** in `<stateDir>/worker-gitconfig`: replaces the operator's global and system git configuration. It selects the agent CLI as the github.com credential helper, rewrites GitHub SSH addresses to HTTPS and defines Git LFS filters. Personal git settings such as an HTTP proxy do not apply. No commit identity is set here, git never prompts for credentials, and `GH_TOKEN` and `GITHUB_TOKEN` are removed.

A file in `worker-bin` or `worker-gitconfig` that dsh-superagent did not write stops setup. A Ticket directory inside a git repository whose own configuration adds credentials fails the Ticket.

## Try it

From an allowed GitHub account, open an Issue or post a comment containing `@<agent login> <request>`. Within a polling interval (one minute by default), Overview should show a Ticket. The agent acknowledges the request, works in its own Session and directory, and delivers in the original conversation. For Feishu, mention the bot in a configured chat.

## Upgrade

1. Wait until no Executor is in the middle of a turn.
2. Back up `<stateDir>/orchestrator.sqlite`.
3. Run `git pull && pnpm install && pnpm build` in a checkout installation, or `dsh plugin --profile superagent add @yakuzaryo/dsh-superagent@latest` in an npm installation.
4. Run `scripts/dsh-superagent restart` and inspect its status.

A restart ends running Assignments and starts replacements with recovery notes. Team text and overridden prompt parts are retained; parts without overrides follow the new defaults. Review parts marked **Default updated** after upgrading.

A database migrated by a newer version cannot be opened by an older one. Rollback therefore requires the pre-upgrade backup. After upgrading DeepSeek Harness itself, restart the running instance so the panel loads matching artifacts.

### Upgrading DeepSeek Harness to 0.3

This release targets DeepSeek Harness 0.3.x (`engines.dsh: >=0.3.0-rc.4 <0.5.0-0`), so DeepSeek Harness 0.2.x skips the bundle as incompatible. To move an existing 0.2.x installation:

1. Install Node.js 24.22.3+ or 26.13.1+ and DeepSeek Harness 0.3.0-rc.4 or newer under it, with `pnpm` available to that Node. Update any service unit or launcher that pins the old Node and `dsh` paths.
2. Wait until no Executor is in the middle of a turn, pause intake, and back up `<stateDir>/orchestrator.sqlite`, the profile directory (both `package.json` and `cordis.patch.yml`), and the Sessions you need to keep.
3. In the profile, replace the old `dsh-superagent-prototype` package with this `@yakuzaryo/dsh-superagent` package, update `dsh-context` to 0.99.1+ and `dsh-live-compact` to 1.3.0+, declare any local WeChat plugin as a `dependencies` link (`"dsh-superagent-wechat": "link:<path>"`) so an install does not prune it, and remove the retired `@deepseek-ai/dsh-experimental-agent-team-profile` entry from `dsh.profile.bundles`. Then run `dsh plugin --profile superagent install` with the new DeepSeek Harness.
4. Run `scripts/dsh-superagent restart` and inspect its status. The first 0.3 start also removes retired bundles from the profile's `package.json` (Agent Teams is built into `dsh-base` and `dsh-web-app` now). The database schema and JSONL Session format version are unchanged, so existing data opens without migration.
5. Keep the pre-upgrade backup for rollback: Sessions written under 0.3 can contain event types an older DeepSeek Harness refuses, and the profile manifest has been rewritten. Restore the old Node, DeepSeek Harness, plugin package, profile manifests, and database, and archive or restore Sessions written under 0.3.

What changed in this package for 0.3: the model catalog is read through `modelController.catalog()` instead of `sessionController.modelCatalog()`, Session transcripts through `sessionQuery.readSession()` instead of `sessionController.inspect()`, subagent waits and drains use `waitForTreeWork`, `listDescendants`, and `drainDescendants`, and model selections are appended in the event-array form.

### Isolated verification

Before switching the live installation to DeepSeek Harness 0.3, verify the upgrade in a second instance. Create its profile with the Install steps above, using:

- its own `DSH_HOME`, such as `~/.dsh-03`, with its own credentials, Sessions and storage;
- a different profile name, such as `superagent-verify`, because `scripts/dsh-superagent` identifies instances by profile name alone and would otherwise see the test instance while managing the live one;
- a `dsh-superagent.stateDir` under the new `DSH_HOME` and a `webserver.port` other than the live port, in the new profile's `cordis.patch.yml`.

Copy the live profile's `cordis.patch.yml` into the test profile, changing `stateDir` and `port`, and copy the live installation's `.credentials.yaml` into the test `DSH_HOME` (or configure the test model provider separately). Do not copy the live state directory or database. Start the test instance directly with `DSH_HOME=<test home> dsh --profile <test profile> --no-open`; do not use `scripts/dsh-superagent`, whose status check cannot authenticate to the DSH 0.3 API. Open the signed launch URL DSH prints, then check:

- `DSH_HOME=<test home> dsh --profile <test profile> --dump-config > /dev/null` prints no `skipping profile bundle "@yakuzaryo/dsh-superagent"` line.
- The Superagent panel loads, and `/orchestrator/api/models` returns the model catalog in that signed-in browser.
- Send a message in the main Session (**Open main Session**) and confirm it runs a turn. Then have the test instance create one test Ticket on a test repository (see Try it) and confirm its worker Session is created and runs; **Open Session** opens it.

The test instance still runs as your OS user with the same checkout and CLI configuration. After the live installation works on 0.3, stop the test instance and remove its `DSH_HOME` and state directory.

### Agent presets

The worker and router presets move shell commands to the background after 5 seconds; the worker's job wait may last up to 5 minutes, while the router's job wait returns after 5 seconds. A Session cannot load without its preset. Keep the `dsh-superagent-worker` and `dsh-superagent-router` rows in `cordis.patch.yml` while their Sessions are in use; otherwise resume fails with `agent-preset/not-found`.

## Troubleshooting

Setup problems appear on the overview with a link to the fix, in the panel's language; the log and the API show the English text below.

| Symptom | Cause and fix |
| --- | --- |
| `The agent GitHub CLI is not set.` | Set the agent's CLI on the GitHub card |
| `The agent GitHub CLI was not found.` | Set the wrapper's absolute path, or a command name on `PATH` |
| `The agent GitHub CLI cannot read its account` | Sign the wrapper in with `auth login` |
| `@… cannot read …` or `@… cannot push to …` | Give the agent account write access to every watched repository |
| `The GitHub Source names no repository.` | Add at least one repository, `owner/name`, on the GitHub card |
| A Ticket fails with `The prepare command failed: …` | The output names the cause, such as a wrong clone path; fix the command, then retry the Ticket |
| `git does not read the github.com credential configuration dsh-superagent writes` | Install git 2.32 or later |
| A Ticket fails with `The git configuration of the repository in … sets …` | Remove the named credential or `http.*.extraheader` settings from the clone's `.git/config` |
| `… was not written by dsh-superagent` | Move the named file out of `<stateDir>/worker-bin` or `<stateDir>/worker-gitconfig`, or choose another `stateDir` |
| `The bot lark-cli allows user identities` | Point the Feishu Source at a bot-only configuration, as in Feishu bot above |
| `The bot lark-cli does not work.` or `The bot identity of app … is …` | Check the configuration's app id and secret |
| `The Feishu bot is not a member of the chat.` | Add the bot to the chat in the chat's settings; the next attempt succeeds |
| `status` exits 2 | A part reports an error, which a restart does not fix: `errors` names each part, as listed under Management API, with its detail; each part clears its own entry once it works again |
| `status` exits 3 | Setup waits: `setup` says what is missing, and the overview links to the setting that fixes it |
| `status` exits 1 | The service does not run, runs twice, does not answer, or its runtime reports an error; the output and the newest log say which |
| `… timed out after 90 s`, `… was stopped by …`, `… exited with code …` or `… could not run: …` | A CLI failed without printing why; run the named program by hand as the operator's user to see its own message |
| The panel says dsh-superagent is not answering | It is restarting, or did not start because of its configuration; the DeepSeek Harness log names the cause |
| `dsh-superagent configuration has keys it does not use` (log) | Remove the named keys; the message says where each value lives now |
| The log says the plugin is incompatible with the running dsh | Install a DeepSeek Harness version within the `engines.dsh` range |
| The panel shows "Failed to load plugins" after a DeepSeek Harness upgrade | Restart the running instance |
| Nothing happens after a mention | Check that the author is on the Source's allowed list, the Source is on, and processing is not paused. On GitHub, a mention added by editing an Issue's body is not received; mention the agent in a comment |
| An old Ticket's Session is missing from the workspace | Executor Sessions of Tickets that ended more than one day ago are archived; a new message on the Ticket unarchives its Session, or unarchive it in the workspace UI |
| An old Ticket's directory or workspace is missing | Inactive Ticket workspaces are removed every two days after the Session archive sweep; a resumed Ticket runs its prepare command again. Dirty or unretained Git workspaces stay |

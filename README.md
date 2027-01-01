# dsh-superagent

> **Research prototype for reference only, not an official DeepSeek product.** This code grew out of our team's day-to-day development work, with much of the engineering done by coding agents. Treat it as research code, not production-ready software. It may still contain bugs, and its coding style and engineering practices may be inconsistent. Review and adapt it before using it in your own environment.
>
> We have adapted it for publication, so it is not identical to our internal version or the implementation described in *Exploring Super-agent Design: Towards a More Autonomous Agent System*. Some designs discussed in the article are directions for future development and are not implemented in this prototype.

dsh-superagent is a proactive coding agent for one or more GitHub repositories, packaged as a bundle for [DeepSeek Harness](https://www.deepseek.com/en/harness/). It listens to GitHub and, optionally, Feishu. When someone allowed asks the agent for work, it opens a work item, works on it in its own agent session and directory, and answers in the original conversation, for example with a pull request. A web panel shows what needs a person.

It is also a way of working with an agent: **take as little human attention as possible, and give as much value as possible.** An agent that can act for a whole team can also waste a whole team's attention, so it acts only when asked or when a rule the team wrote allows it, and speaks only when someone must act or can use a result. [docs/000-philosophy.md](docs/000-philosophy.md) explains the principle and what it asks of the operator.

## Setup

Setup has many steps, so an agent does it with you. Ask your coding agent:

> Read SETUP.md in this repository and set up dsh-superagent with me.

It asks one short question at a time, shows the full plan once, and then installs and configures everything. [SETUP.md](SETUP.md) is what it follows.

## Documentation

Read the numbered documents in order; each builds only on the ones before it.

- [000 Philosophy](docs/000-philosophy.md)
- [001 Domain model](docs/001-domain.md)
- [002 Authorization](docs/002-authorization.md)
- [003 Execution](docs/003-execution.md)
- [004 Prompts](docs/004-prompts.md)
- [005 Panel](docs/005-panel.md)
- [006 Deployment](docs/006-deployment.md): manual setup, configuration, upgrades and troubleshooting
- [007 Architecture](docs/007-architecture.md)
- [008 Cookbook](docs/008-cookbook.md): adding a Source

## Development

The repository uses project-framework-kit (`pfk`), pinned as the devDependency `@yakuzaryo/project-framework-kit`. Its rules are in [AGENTS.md](AGENTS.md) and its skills in `.agents/skills/`. `pnpm check` runs the typecheck, the tests and the build; `pnpm lint` enforces the no-comment rule; `pnpm state-machine` renders state-machine acceptance evidence.

CI (`.github/workflows/ci.yml`) and the Publish workflow install `@yakuzaryo/project-framework-kit@0.3.0` and run the `superagent` verification feature against DeepSeek Harness 0.3.0. The 0.3.0 line has no stable npm release yet, so CI pins `@deepseek-ai/dsh@0.3.0-rc.5`, the newest published 0.3.0 CLI (the package requires `>=0.3.0-rc.4`). The feature runs the lint, typecheck, tests and build, then `scripts/e2e-dsh.mjs`, which packs the package, installs the tarball into a fresh DSH profile, checks the composed profile and boots DSH to query the dsh-superagent management API. Locally (clean worktree, DSH 0.3.0 CLI on PATH or `DSH_BIN` pointing at one):

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm verify run --feature superagent
```

The manifest is written to `.task/evidence/<run-id>/manifest.json` and `.task/verify/latest.json`; a run passes only when its `verdict` is `pass`, its `git_sha` is the current commit and the worktree is clean.

## Publishing

The package is published to npm as `@yakuzaryo/dsh-superagent` from the `YakuzaMeikyu/dsh-superagent-prototype` repository. The npm account needs two-factor authentication enabled. To release through the Publish workflow, either configure an npm trusted publisher for this repository and `publish.yml` (`npm trust github @yakuzaryo/dsh-superagent --file publish.yml --repo YakuzaMeikyu/dsh-superagent-prototype --allow-publish`), or save a granular access token with publish access and bypass 2FA as the repository secret `NPM_TOKEN`; then push a tag whose name is `v` followed by the `version` in `package.json`. The workflow runs the lint and the `superagent` verification feature before publishing. To publish by hand, run `pnpm lint && pnpm verify run --feature superagent && npm publish --access public --registry https://registry.npmjs.org` as a user with publish access to the package.

## License

[MIT](LICENSE)

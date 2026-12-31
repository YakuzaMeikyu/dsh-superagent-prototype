---
name: state-machine-evidence
description: "当需要给功能更新或修复（GUI 样式与动画效果更新除外）生成最终代码的状态机验收图并提交给人类审核时使用。由 subagent 直接读取最终 CodeBase/CodeSpace 的源码、测试与 diff 后绘制状态机，运行 pfk state-machine validate/render，把 PNG/SVG 贴到 PR/Issue/回复并把 acceptance.yaml、evidence.json 与 README 入库；evidence 图片与 HTML 不入 git。"
---

# state-machine-evidence：状态机验收证据

用一份 YAML 写状态机，`pfk state-machine` 自动排版并渲染 SVG / 2× PNG，生成带 SHA-256 的 `evidence.json`、验收页与静态画廊。**状态机是给人类看的验收材料，不是给 Agent/SubAgent 的内部审核关卡；渲染结果不接入站点菜单或路由。**

## 先记住

- 定义写在 `<root>/<acceptance-id>/acceptance.yaml`。`<root>` 默认是当前项目下的 `state-machine-evidence/acceptance`，可用 `--root <dir>` 或环境变量 `PFK_ACCEPTANCE_ROOT` 指定。
- 本项目的交付约定：功能更新或修复（GUI 样式与动画效果更新除外）后，由 subagent 直接读取最终 CodeBase/CodeSpace（源码、测试与 diff）并绘制、渲染最终代码对应的状态机；主 agent 提交 `acceptance.yaml`、`evidence.json` 与简短 `README.md`，把 PNG / SVG 作为 PR 附件贴到 PR 描述或评论（`gh pr create/comment --attach` 或网页粘贴），并附哈希、提交 SHA 与证据路径交给人类审核。不要让 subagent 审核主 agent 写好的状态机，不要以 subagent 结论代替人类审核。不要加站点菜单、路由或配置。
- 证据图片不入 git：`<machine-id>.png`、`<machine-id>.svg`、验收页 `index.html` 与静态画廊 `acceptance/index.html` 不提交；仓库只保留 `acceptance.yaml`、`evidence.json` 与简短 `README.md`（记录场景、基线/改动提交、每张图的 SHA-256/bytes/尺寸与 PR 附件链接）。状态机与 UI 证据的图片/HTML 已由 `.gitignore` 忽略，仓库里已有的历史入库证据暂留、迁移另行处理。需要长期独立存档时可另用 orphan 分支或独立 evidence 仓库。
- GUI 样式与动画效果更新不需要状态机证据；PR 保留原有改动内容，不写改动效果的纯文字描述，改为按 `ui-evidence` skill 提供 Before/After 对比图片，动画/动效更新另附 Before/After GIF 与动画性能指标（如帧率、帧耗时、动画耗时/完成时间）。
- 不要手改 SVG、PNG、`evidence.json`、`README.md` 中的哈希或验收页；改定义后重跑 render，README 只写说明与链接。
- 实际提交的 `acceptance.yaml` **不得含 YAML 注释**（`pfk lint` 会报）；字段说明写在 Markdown 里，不进 YAML。
- 这个工具只渲染和记录证据，不判断验收是否通过，也不自动调用 GitHub API；贴 PR 附件用 `gh` 或网页。
- 提交前在项目根目录跑 `pfk lint`；并运行 `pfk verify run --feature <name>` 取得 pass manifest；贴完 PR 附件后 worktree 必须保持干净。

## 最短路径

在项目根目录：

```bash
pfk state-machine validate state-machine-evidence/acceptance/<acceptance-id>/acceptance.yaml
pfk state-machine render state-machine-evidence/acceptance/<acceptance-id>/acceptance.yaml
pfk state-machine view --port 4389
```

1. 选 kind：`issue` = Issue 验收，`feature` = 新功能验收，`pr` = PR 合并前验收。
2. 写 `acceptance/<acceptance-id>/acceptance.yaml`（JSON 也接受）；id 用小写字母、数字、连字符。
3. `validate` 失败会逐条列出字段或图结构问题并退出 1；修到通过再 render。
4. **提交给人类审阅**：用 `gh pr comment <pr> --body-file <comment.md> --attach '<acceptance>/<machine-id>.png#<alt>'`（或 `gh pr create --attach`、网页粘贴）把 `acceptance/<acceptance-id>/<machine-id>.png`（或 `.svg`）贴到 PR 描述/评论、Issue 或回复，并在 PR 中写明基线提交与改动提交 SHA、`evidence.json` 中的 SHA-256 以及 `acceptance.yaml` 与 `README.md` 路径。不要提交 PNG/SVG/HTML，不要只给本地 `127.0.0.1` 链接；人类需要直接看图和审阅。
5. 在 `acceptance/<acceptance-id>/README.md` 记录验收 id、定义与图片的 SHA-256/bytes/尺寸、基线/改动提交 SHA 与 PR 附件链接；`evidence.json` 只绑定定义与图片并记录哈希，不代替人类作出通过结论。

## subagent 绘制（必须）

主 agent 不得把状态机当作 Agent 内部审核关卡，也不得先代画再让 subagent 审批。必须用 `subagent` 工具让 subagent 直接读取最终 CodeBase/CodeSpace，并依据实际代码绘制、渲染状态机。subagent 可以直接读取最终代码与上下文（包含源码文件、测试、commit/diff），不是只采信主 agent 的摘要：

- 本次功能或修复相关的最终源码、测试与 `git diff` / 提交上下文
- `.agents/skills/state-machine-evidence/SKILL.md` 的字段契约与 CLI 用法
- 仓库现有状态机定义与验收证据目录边界，避免覆盖无关验收

绘制 subagent 必须直接读代码后写出与最终实现一致的状态、迁移、initial、终态、guard、action、notes，覆盖失败、重试、清理、退出码等真实分支，并运行 validate / render 生成 `acceptance.yaml`、PNG/SVG、`evidence.json`、验收页与画廊；不接入站点菜单或路由。它的交付物是给人类看的状态机与本地生成物，不是给主 agent 的「审核通过」结论，也不把图片/HTML 提交进 git。

主 agent 收到 subagent 交付的状态机后，核对产物已按 CLI 生成：提交 `acceptance.yaml`、`evidence.json` 与简短 `README.md`（哈希与链接），把 PNG/SVG 作为 PR 附件贴给人类审阅；不要把 PNG/SVG/HTML 加入提交。主 agent 不把 subagent 的结论当作人类审核通过，也不再用另一个 subagent 审核已生成的状态机图片。人类审阅后提出修改，再让绘制 subagent 读最终代码重新生成并重新贴附件。

## 写定义的契约

```yaml
schema_version: 1
acceptance:
  kind: issue            # issue | feature | pr
  id: my-id              # 小写 slug，同时决定输出目录
  title: 验收标题
  ref: '#42'             # 可选
machines:
  - id: primary-flow
    title: 图示标题
    audience: AI 提交者 / 验收者
    summary: 一句说明      # 可选
    direction: LR         # LR（默认）或 TB
    initial: draft        # 必填，且必须是已声明的状态
    states:
      - id: draft
        label: 草稿
        note: 节点小字      # 可选
        tone: neutral      # neutral | info | success | warning | danger
      - id: done
        label: 完成
        tone: success
    transitions:
      - from: draft
        to: done
        event: 提交验收
        guard: 证据齐全     # 可选，显示为 [守卫]
        action: 合并归档    # 可选，显示为 / 动作
    notes:
      - 最多 6 条图下说明。
```

- 1–8 个 `machines`；每图 2–16 个 `states`、1–40 条 `transitions`。
- 所有 `from`/`to`/`initial` 必须指向存在的状态；每个状态必须从 `initial` 可达。
- 支持环与自环；重复状态 id、重复迁移、未知字段、坏枚举会被拒绝。
- 没有出边的状态自动标「终态」；初始态与终态有节点徽标。
- 节点、边、守卫、动作均有文字，颜色只是辅助；`notes` 最多 6 条。
- 上面示例里的 `#` 注释只用于这里说明字段；真正写入 `acceptance.yaml` 时不要带注释。

## 输出与证据

- `<machine-id>.svg`：矢量原图；`<machine-id>.png`：2× PNG。两者由 render 生成在本地验收目录，不提交进 git，贴 PR 描述/评论附件（GitHub 托管，合并后仍可查）。
- `evidence.json`：入库的文本记录，含验收类型、定义 SHA-256、每张图的 SHA-256 / bytes / 尺寸；无时间戳，重复渲染可复现，可用于核对 PR 附件与仓库记录。
- `index.html`：本验收详情页；`acceptance/index.html`：按 kind 分组的静态画廊。HTML 由 render 本地生成用于预览，不提交进 git；仓库已有的历史验收页/画廊暂留，新验收以 PR 附件与 README 为入口。
- `README.md`：每个验收目录的简短人工说明，记录场景、基线/改动提交 SHA、图列表与 SHA-256、PR 附件链接；贴完附件后更新链接。
- 图片/HTML 已由 `.gitignore` 忽略；`pfk init` 会为项目补全这些忽略规则。不要把图片重新加入 git；需要长期存档时用 orphan 分支或独立 evidence 仓库，不要放回主分支。
- 站点不读取这些文件，也没有验收菜单或路由；审核入口在 PR 附件与当前对话，不在网站。
- 更改定义后重跑 `render`；旧的、已不在当前定义里的状态机图片会自动删除。

## 命令速查

- `pfk state-machine validate <file>`：只校验，不写文件。
- `pfk state-machine render <file>`：校验、渲染、写 evidence、重建静态画廊。
- `pfk state-machine gallery`：只重建 `acceptance/index.html`。
- `pfk state-machine view [--port 4389] [--host 127.0.0.1]`：仅回环地址的只读预览，只能 GET/HEAD。
- 以上命令都接受 `--root <dir>` 覆盖验收证据根目录。
- 完整说明见本框架 README.md。

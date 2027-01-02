# 概览用量纳入评估（主 Session）— Before / After 真实窗口截图

本目录记录 SuperAgent 面板「Overview」用量区块在把评估（主 Session）Token 消耗纳入统计前后的 Before / After 真实应用截图。改动为静态数据展示（合计数字与「其中评估（主 Session）」说明行），不涉及动效或动画反馈，因此只有 Before/After 截图，没有 GIF 与动画性能指标。

- **Before 基线提交：** `9008f68`（改动前 `main` 合并提交）。
- **Changed 改动提交：** `33ce1f3`（实现提交；随后补充证据文档的提交代码树相同）。
- **场景：** 两个隔离的 DSH 0.3.0 配置（各自独立 `DSH_HOME` 与 `dsh-superagent` 状态目录），分别加载 Before 与 After 插件构建；英文界面、浅色主题，Chrome for Testing `159.0.8154.112` 非 headless 真实窗口 `1440×1000`，2027-01-02 UTC。两侧都打开 DSH Web、关闭 `Get started` 弹窗、点击左侧 `Superagent` 入口，停留在默认的 `Overview` 页签后截图。
- **采集方式：** `pnpm exec pfk evidence start/act/shot/stop`（`pfk evidence doctor` 通过），真实窗口运行在 Xvfb `:91`（Before）与 `:90`（After）上，任务专属 `--user-data-dir`；通过 xdotool 执行真实鼠标输入，`pfk evidence shot` 以 X11 `XGetImage` 抓取窗口像素。未使用 Playwright / Puppeteer / CDP 或 headless 替代真实窗口。采集结束 `pfk evidence stop` 返回 `clean=true remaining=0`。
- **种子数据：** 两侧启动后在各自隔离的 SQLite 状态库写入同一组用量记录（不改动任何源码或 DOM）：一条工单记录 `usage-session:local:worker-evidence-ticket`（`deepseek-official/deepseek-flash` 低峰 input 1,000,000 / output 200,000 / cache read 500,000）与一条主 Session 记录 `usage-main:local:orchestrator-evidence`（同路由低峰 input 400,000 / output 100,000 / cache read 200,000）。Before 构建不读取 `usage-main:` 记录，显示工单的 1.70M tokens / ¥1.81；After 构建将其纳入合计，显示 2.40M tokens / ¥2.61，并显示主 Session 的 700k tokens / ¥0.804。两个隔离实例均未配置 GitHub 仓库与 CLI，因此上方显示相同的既有部署提示；不含真实用户数据、私密内容、token 或密钥。

## 截图

| 文件 | 侧 | 说明 |
| --- | --- | --- |
| `before-overview-usage.png` | Before（`9008f68`） | Overview › Token usage：仅工单用量，Token 合计 1.70M tokens、费用合计 ¥1.81，无主 Session 说明行 |
| `after-overview-usage.png` | After（`33ce1f3`） | 同一页面：Token 合计 2.40M tokens、费用合计 ¥2.61，新增 `Includes Evals (main Session): 700k tokens · ¥0.804` 说明行 |

## 元数据与 PR 附件

| 文件 | 尺寸 | Bytes | SHA-256 | PR 附件 |
| --- | --- | --- | --- | --- |
| `before-overview-usage.png` | 1440 × 1000 | 84389 | `7067b29a947ba015186b398296e78ced092321a2738f5abf54ec3d91793777f5` | https://github.com/user-attachments/assets/37c2ab72-9641-4a29-8d22-f898ba144b81 |
| `after-overview-usage.png` | 1440 × 1000 | 87329 | `c4a0a5bcbe79d5c2246b31f790323c14e5effb00116c28af1b34c0f1deda208e` | https://github.com/user-attachments/assets/435317ba-985c-45d9-8d95-2971dcfb6803 |

截图不提交进 git，通过 PR 附件保存；本地副本位于工单工作目录 `.task/ui-evidence/capture/`。PR：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/24。

## 限制

- 仅覆盖桌面 `1440×1000` 浅色主题与英文界面；未截取中文界面与窄屏。
- 截图为视觉对比使用种子状态记录（工单与主 Session 各一条）；真实事件采集、重启 re-seed、按角色 backfill 与价格重算由 `tests/usage.spec.ts`、`tests/views.spec.ts`、`tests/runtime.spec.ts` 与 `tests/panel-overview.spec.tsx` 覆盖。
- 隔离实例未配置真实来源与账号，保留相同的部署提示；线上数据未被截图或测试改动。

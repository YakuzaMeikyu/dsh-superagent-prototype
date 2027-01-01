# 多 GitHub 仓库监听 — Before / After 真实窗口截图

本目录记录 SuperAgent 面板「Settings › Sources」GitHub 卡片在支持单实例多仓库前后的 Before / After 真实应用截图。本次为静态 UI 改动（单仓库 `Repository` 输入框改为可增删的 `Repositories` 行列表，并更新开关文案为复数），不涉及动效或动画反馈，因此只有 Before/After 截图，没有 GIF 与动画性能指标。

- **Before 基线提交：** `5e1618a`（改动前 `main` 合并提交）。
- **Changed 改动提交：** `09bd3b3`（实现提交；随后补充证据文档的提交代码树相同）。
- **场景：** 两个隔离的 `superagent-evidence` 配置，各自使用独立 `DSH_HOME` 与状态目录，面板分别在 `http://127.0.0.1:3313`（Before）与 `http://127.0.0.1:3314`（After）；英文界面、浅色主题，应用窗口 `1440×1000`，2027-01-01 UTC。两侧都从左侧 Superagent 入口打开 Settings › Sources，定位到 GitHub 卡片：Before 在 `Repository` 输入框填入 `acme/widgets`、`Agent GitHub CLI` 填入 `/usr/local/bin/gh`；After 先打开默认空的一行仓库输入并填入 `acme/widgets`，再点 **+ Add** 新增第二行填入 `acme/gadgets`，同样在 `Agent GitHub CLI` 填入 `/usr/local/bin/gh`。两侧均为未保存草稿态，未点击 Save。
- **采集方式：** `pfk evidence`（`pnpm exec pfk evidence doctor` 通过），Chrome for Testing `159.0.8154.112` 非 headless 真实窗口运行在 Xvfb 上，使用任务专属 `--user-data-dir`；通过 xdotool 真实鼠标/键盘操作，`pfk evidence shot` 以 X11 `XGetImage` 抓取窗口像素。未使用 Playwright / Puppeteer / CDP / headless 截图或 DOM/API 注入。每次采集结束执行 `pfk evidence stop`，确认本任务的 Chrome 与 Xvfb 已回收。
- **数据：** 截图只包含隔离实例中的占位仓库名 `acme/widgets`、`acme/gadgets` 与 CLI 路径，不含 token、密钥或真实用户隐私数据。

## 截图

| 文件 | 侧 | 说明 |
| --- | --- | --- |
| `before-github-settings.png` | Before（`5e1618a`） | Settings › Sources › GitHub：单个 `Repository` 输入框（草稿 `acme/widgets`）与单数开关文案 |
| `after-github-settings.png` | After（`09bd3b3`） | 同一页面：`Repositories` 行列表（默认一行，Append 后两行 `acme/widgets`、`acme/gadgets`，每行可删除、带 **+ Add**）与复数开关文案 |

## 元数据与 PR 附件

| 文件 | 尺寸 | Bytes | SHA-256 | PR 附件 |
| --- | --- | --- | --- | --- |
| `before-github-settings.png` | 1440 × 1000 | 80880 | `d73b689668e4fcbec17e3ada7cf4b4a3640a8e7c1839bbde3fb7f019c497c5fd` | https://github.com/user-attachments/assets/a7868a0b-31f6-4b0c-bd33-0114712526a8 |
| `after-github-settings.png` | 1440 × 1000 | 84180 | `e1117460cf123a0bd8d897768d0f94494217b47e1459ae8dfcec698988d113b0` | https://github.com/user-attachments/assets/d7bbfd70-3b88-49fa-b2da-325d8ed09967 |

截图不提交进 git，通过 PR 附件保存；本地副本位于工单工作目录 `.task/ui-evidence/capture/`。PR：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/22。

## 限制

- 仅覆盖桌面 `1440×1000` 浅色主题与英文界面；未截取中文界面与窄屏。
- 两侧均为隔离配置的未保存草稿态：隔离实例的已保存 GitHub 配置为空，因此页面顶部显示相同的既有 setup 提示 `The GitHub Source names no repository.`；保存草稿会触发账号探测（由 `tests/deployment.spec.ts`、`tests/panel-source.spec.tsx` 与 `tests/http.spec.ts` 覆盖），线上真实配置未被截图改动。

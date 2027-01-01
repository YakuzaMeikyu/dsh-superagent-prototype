# GitHub 仓库行编辑与 Enter 确认 — Before / After 真实窗口截图

本目录记录 SuperAgent 面板「Settings › Sources」GitHub 卡片仓库行编辑修复前后的真实应用截图：已保存的仓库行保持文本输入框可编辑；在行内粘贴/键入后按 Enter 只结束当前行编辑，不触发表单提交或立即保存；保存后仓库行仍可编辑。本次为静态交互修复，不涉及动效或动画反馈，因此只有 Before/After 截图，没有 GIF 与动画性能指标。

- **Before 基线提交：** `3ce12c9`（改动前 `main` 合并提交，多仓库支持已合入）。
- **Changed 改动提交：** `50cb341`（实现与测试提交；之后只补充证据文档的提交不改变实现代码）。
- **场景：** 两个隔离的 `superagent` DSH profile，各自使用独立 `DSH_HOME`、状态目录与端口（Before `http://127.0.0.1:3320`，After `http://127.0.0.1:3321`）；英文界面、浅色主题，应用窗口 `1440×1000`，2027-01-01 UTC。两侧使用相同种子状态：GitHub Source 已保存一个仓库 `acme/widgets`，智能体 CLI 指向隔离的假 `gh` 包装脚本；面板均从左侧 Superagent 入口打开 Settings › Sources。
- **操作步骤：** 两侧完全一致：打开 GitHub 卡片，点击 **+ Add** 新增第二行，在第二行键入 `acme/gadgets` 后按 Enter（Before 触发整表单提交并保存，After 只结束该行编辑并保留未保存草稿）。After 另外展示在已保存的第一行把 `acme/widgets` 改为 `acme/components`，再点击 **Save** 保存后两行仍是可编辑输入框。
- **采集方式：** `pfk evidence`（`pnpm exec pfk evidence doctor` 通过），Chrome for Testing `159.0.8154.112` 非 headless 真实窗口运行在 Xvfb 上，使用任务专属 `--user-data-dir`；通过 xdotool 真实鼠标/键盘操作，`pfk evidence shot` 以 X11 `XGetImage` 抓取窗口像素。未使用 Playwright / Puppeteer / CDP / headless 截图或 DOM/API 注入。每次采集结束执行 `pfk evidence stop`，确认本任务的 Chrome 与 Xvfb 已回收。
- **数据：** 截图只包含隔离实例中的占位仓库名 `acme/widgets`、`acme/gadgets`、`acme/components` 与隔离的假 CLI 路径，不含 token、密钥或真实用户隐私数据。

## 截图

| 文件 | 侧 | 说明 |
| --- | --- | --- |
| `before-sources.png` | Before（`3ce12c9`） | 已保存的 `acme/widgets` 渲染为不可编辑的静态文字，只有新增行是输入框 |
| `before-after-enter.png` | Before（`3ce12c9`） | 新增行键入 `acme/gadgets` 后按 Enter：立即触发保存（`Saved; dsh-superagent is restarting`），两行都变成不可编辑的静态文字 |
| `after-sources.png` | After（`50cb341`） | 已保存的 `acme/widgets` 渲染为可编辑的文本输入框 |
| `after-after-enter.png` | After（`50cb341`） | 新增行键入 `acme/gadgets` 后按 Enter：不保存，两行保持可编辑输入框，底部仍显示 `Unsaved - draft kept` 与 Save |
| `after-saved-editable.png` | After（`50cb341`） | 修改已保存行为 `acme/components` 并点击 Save 后：显示已保存并重启提示，两行仍为可编辑输入框 |

## 元数据与 PR 附件

| 文件 | 尺寸 | Bytes | SHA-256 | PR 附件 |
| --- | --- | --- | --- | --- |
| `before-sources.png` | 1440 × 1000 | 77829 | `3769bc4c023266a9e6e257c862087a14d4af030b283049786fa2809a67c03af1` | https://github.com/user-attachments/assets/e6760e3b-2f85-4601-8e40-71b9082ac7e4 |
| `before-after-enter.png` | 1440 × 1000 | 85250 | `3b8a3dfed8773065732ca1e8c553abde98118ebf7ab07e2e22a8326b0b33792a` | https://github.com/user-attachments/assets/aecb1079-3d18-4489-af96-ffac520a236b |
| `after-sources.png` | 1440 × 1000 | 78341 | `a0805cd86608d6d169f192b6f4523af367763bd2af536ed69d2f6e5d25a87a32` | https://github.com/user-attachments/assets/a81c4051-4b5b-460a-851a-3ec2776032d2 |
| `after-after-enter.png` | 1440 × 1000 | 84921 | `d9113e716afda0101ae73fff98358062a7d73f290efb832eb781dd0c9933b90a` | https://github.com/user-attachments/assets/9ed1c3d2-e777-498c-8b35-05aeb5f3736c |
| `after-saved-editable.png` | 1440 × 1000 | 91426 | `1f43625643517a5e71ecb28dac50fd49542b601006beca188e3c70b9d0bd6eb3` | https://github.com/user-attachments/assets/e6174e61-1c07-4356-81cf-f7e1df81e284 |

截图不提交进 git，通过 PR 附件保存；本地副本位于工单工作目录 `.task/ui-evidence/capture/`。PR：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/23。

## 限制

- 仅覆盖桌面 `1440×1000` 浅色主题与英文界面；未截取中文界面与窄屏。
- 隔离实例使用假 `gh` 包装脚本返回占位账号与仓库权限，不访问真实 GitHub；截图中的 CLI 路径是该隔离脚本路径。

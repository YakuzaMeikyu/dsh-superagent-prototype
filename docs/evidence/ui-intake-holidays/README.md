# 接单时间全天窗口与节假日例外 — Before / After 真实窗口截图

本目录记录 SuperAgent 面板「Settings › Execution」接单时间设置的 Before / After 真实应用截图：新增每个时段的全天（All day）切换、节假日设置区块（自动同步中国法定节假日、同步状态与刷新、节假日规则、自定义日期）以及中英文文案。本次为静态 UI 改动，不涉及动效或动画反馈，因此只有 Before/After 截图，没有 GIF 与动画性能指标。

- **Before 基线提交：** `7ae859d`（改动前线上运行的 `main` 构建，PR #20 合并提交）。
- **Changed 改动提交：** `1ae3c3c`（实现提交；随后补充证据文档的提交代码树相同）。
- **场景：** 实时 SuperAgent 控制面板 `http://127.0.0.1:3082`，英文界面、浅色主题，应用窗口 `1440×1000`，2026-12-31 UTC。两侧都从左侧 Superagent 入口打开 Settings › Execution，打开 Scheduled intake 开关查看已保存的 3 个工作日窗口（Asia/Shanghai，周一至周五 00:00–09:00、12:00–14:00、18:00–00:00）。Before 与 After 的这一组截图处于同一未保存草稿态；采集后草稿已放弃，线上设置未被截图改动。
- **额外 After 截图：** 同一页面在未保存草稿中新增第 4 个窗口，选择周六、周日并打开 All day；打开 Sync Chinese public holidays（已同步 90 天，来源 NateScarlet/holiday-cn）；Holiday rule 选为 Open all day on holidays；随后放弃草稿。
- **采集方式：** `pfk evidence`（`pnpm exec pfk evidence doctor` 通过），Chrome for Testing `159.0.8154.112` 非 headless 真实窗口运行在 Xvfb 上，使用任务专属 `--user-data-dir`；通过 xdotool 真实鼠标/键盘操作，`pfk evidence shot` 以 X11 `XGetImage` 抓取窗口像素。未使用 Playwright / Puppeteer / CDP / headless 截图或 DOM/API 注入。每次采集结束执行 `pfk evidence stop`，确认本任务的 Chrome 与 Xvfb 已回收。
- **数据：** 截图只包含线上面板的公开配置与节假日同步状态（来源 `NateScarlet/holiday-cn`），不含 token、密钥或真实用户隐私数据。

## 截图

| 文件 | 侧 | 说明 |
| --- | --- | --- |
| `before-settings-execution.png` | Before（`7ae859d`） | Settings › Execution 的 Intake hours：Scheduled intake 开启的草稿，显示已保存的 3 个工作日时段；无 All day 与节假日控件 |
| `after-settings-execution.png` | After（`1ae3c3c`） | 同一草稿态：每个时段新增 All day 切换；下方新增 Holidays 区块（自动同步开关、同步状态、节假日规则、自定义日期） |
| `after-settings-weekend-holidays.png` | After，未保存草稿（`1ae3c3c`） | 新增第 4 个时段：周六、周日 + All day（Open all day）；Sync Chinese public holidays 开启（90 天，NateScarlet/holiday-cn）；Holiday rule 为 Open all day on holidays |

## 元数据与 PR 附件

| 文件 | 尺寸 | Bytes | SHA-256 | PR 附件 |
| --- | --- | --- | --- | --- |
| `before-settings-execution.png` | 1440 × 1000 | 106180 | `030f83a5301e8579176fefd7e1c09a8150d1e61694c1c320fc0c9b9e71b1e1db` | <https://github.com/user-attachments/assets/554196b5-3ef6-4d50-a940-77d081692312> |
| `after-settings-execution.png` | 1440 × 1000 | 119024 | `b6da4b45359482a7e117dd5bdce8a85e02090918c076f3380ba3ca6199169291` | <https://github.com/user-attachments/assets/271a9adf-6f67-4122-925f-d60d31f1615c> |
| `after-settings-weekend-holidays.png` | 1440 × 1000 | 122830 | `42f953e5be975991787e4dc33703e92dd94366c9c9d4cb55cb3cfe618a94b9b6` | <https://github.com/user-attachments/assets/f91567e7-6b5a-4a5e-9311-34eea3b1b739> |

截图与 GIF 不提交进 git，均通过 PR 附件保存；本地副本位于工单工作目录 `.task/capture/`。PR：<https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/21>。

## 限制

- 仅覆盖桌面 `1440×1000` 浅色主题与英文界面；未截取中文界面、窄屏以及节假日数据源同步失败/回退时的界面态（同步失败、回退与刷新逻辑由 `tests/cn-holidays.spec.ts`、`tests/intake.spec.ts`、`tests/runtime.spec.ts` 与 `tests/panel-execution.spec.tsx` 覆盖）。
- After 的周末全天与节假日草稿未点击 Save；线上最终配置由工单结束后的脚本按 DeepSeek 谷值时段写入。

---
name: ui-evidence
description: "当 UI 改动需要采集真实应用的 Before/After 证据时使用：所有 UI 改动都要求 Before/After 截图；仅当改动涉及动效或动画反馈时才要求本地采集、本地拼装的 Before/After GIF 与动画性能指标，纯静态前端改动不需要 GIF。用内置 `pfk evidence` 命令在真实 Xvfb + 非 headless Chrome/Chromium + xdotool 环境完成会话管理、真实输入、XGetImage 截图、录制、指标 JSON 与本地 GIF 编码并回收本会话进程。GUI 样式与动画效果更新不需要状态机证据；PR 保留原有改动内容，不写改动效果的文字描述，直接给出 Before/After 对比与性能指标。证据图片与 GIF 不入 git，改为贴 PR 附件，仓库只保留 README 记录与链接，并覆盖真实窗口操作与 Chrome/Xvfb 回收。"
---

# ui-evidence：UI 改动的 Before/After 截图、动效 GIF 与动画性能证据

## 何时使用

- 改动影响用户可见界面（布局、样式、文案、图表、过渡、动画、交互、加载态、主题）时，在提交 PR 前采集证据并加载本 skill。
- GUI 样式与动画效果更新不需要状态机证据；其余功能更新或修复的状态机证据按 `.agents/skills/state-machine-evidence/SKILL.md` 执行。
- 只有涉及动效或动画反馈的 UI 改动才需要 GIF 与动画性能指标：动画、过渡、加载态/骨架屏动画、悬停/点击/聚焦等交互反馈动效、滚动驱动效果等。
- 纯静态前端改动（只改布局、样式、文案、图标、静态图表、静态状态等，不涉及任何动效或动画反馈）不需要 GIF，只需 Before/After 截图；不要为这类改动额外采集 GIF。
- 只改后端、脚本或文档且不影响界面时不需要。

## 硬性要求

1. 同一场景、同一视口、同一主题、同一操作步骤下采集 Before 与 After，并标明基线提交与改动提交。
2. PR 必须附真实应用的 Before 与 After 截图。
3. PR 保留原有改动内容（改了什么、影响范围与关键实现）；改动效果不需要文字描述，直接给出 Before/After 对比图片并列出性能指标。
4. 仅当改动涉及动效或动画反馈时，PR 还必须附：
   - Before 与 After GIF：GIF 用动态画面展示本次改动涉及的动效或交互反馈；纯静态 UI 改动不要求 GIF。
   - Before/After 动画性能指标：同一场景与操作步骤下可比的帧率、帧耗时、动画耗时/完成时间、掉帧或长帧等结果，并注明采集与测量方式；数据必须来自真实应用窗口，不得编造。
5. 需要 GIF 时，GIF 必须在本地采集、本地拼装：真实窗口像素 → 本地帧序列 → 本地编码 GIF。禁止用面向模型的截图工具逐帧抓帧再拼装。
6. 用真实浏览器/应用窗口接收真实输入（鼠标、键盘、滚动），不用 Playwright / Puppeteer / Selenium / CDP，也不用 headless 截图替代真实窗口。
7. 采集结束立即回收本次启动的 Chrome/Chromium 与 Xvfb。启动 Chrome 必须带任务专属 `--user-data-dir`（放在任务临时目录），回收时只匹配本任务传入的 profile 与 display，不结束其他任务的进程。
8. GUI 样式与动画效果更新不需要状态机证据。
9. 证据图片与 GIF 不入 git：Before/After 截图与 GIF 通过 PR 描述/评论附件上传（`gh pr create/comment --attach` 或网页粘贴；GitHub 托管，合并后 PR 记录仍可查），仓库只保留 `docs/evidence/<evidence-id>/README.md`（场景、提交、SHA-256 与 PR 附件链接）；`docs/evidence` 下的图片与 GIF 已由 `.gitignore` 忽略，已有历史入库证据暂留、迁移另行处理。
10. 证据里不出现 token、密钥、私有账号或真实用户数据；只用明显的假数据或种子数据。

## PR 内容与模板

- 使用仓库根的 `.github/PULL_REQUEST_TEMPLATE.md`（由 `pfk init` 生成）：改动内容、Before/After 与性能指标、验证、证据、剩余限制。
- 「改动内容」保留原有改动说明（改了什么、影响范围与关键实现）；不要写改动效果的文字描述。
- Before/After 对比图片与性能指标直接放在对应小节（图片与 GIF 通过 PR 附件上传，不提交进 git）；动画/动效更新另附 GIF 与动画性能指标。
- 非 UI 改动沿用同一模板，删除不适用的小节并保留改动内容、验证与剩余限制。

## Token 成本规则

- 需要 GIF 时，逐帧截图送模型：每一帧都是一次图片输入和一次工具往返，成本随帧数与上下文累积快速增长。一段 6–11 秒、20–25fps 的 GIF 有约 86–131 帧，逐帧送模型会达到数万甚至数十万 token 量级。禁止这种做法。
- 本地采集拼装：帧只写入本地磁盘，不进入模型上下文。token 成本只来自编写/调整本地采集脚本与查看一张汇总图。
- 模型自检最多查看一张本地拼好的联系表（contact sheet），或只看最终 GIF 的元数据（尺寸、帧数、时长、字节数）；不要拆帧逐个读取。
- 采集脚本与命令只输出一行摘要（输出路径、尺寸、帧数、时长、字节数），不要打印 base64 或逐帧内容。
- 交付时直接附最终 GIF 文件或链接，不要把帧序列贴进 PR 或对话。

## 采集流程

1. 固定基线：检出或构建基线提交，确认场景、视口、主题、种子数据与操作步骤，记录基线 SHA 与改动 SHA。
2. 启动真实窗口：在任务临时目录创建专属 Chrome profile 与 Xvfb（或使用真实桌面），用 `--app=<url>` 打开应用，固定窗口尺寸、缩放和主题；先触发到与用户一致的状态。Linux X11 优先用 `pfk evidence start`（自动分配 display、专属 profile 目录与窗口）。
3. 采集 Before 与 After 截图：用真实鼠标、键盘操作到目标状态，分别截取 Before 与 After 静态截图，覆盖本次改动的界面区域（可用 `pfk evidence act`/`shot`）。
4. 仅当改动涉及动效或动画反馈时，录制并拼装 GIF，并采集动画性能指标：
   - 执行真实操作：用 `xdotool`（Linux）或系统输入方式执行真实鼠标、键盘与滚动，等待动画/过渡进入稳定循环或目标状态。
   - 本地录制并拼装 GIF：
     - Linux（已验证）：用 `pfk evidence record` 按固定 fps 调用 X11 `XGetImage` 读取真实窗口像素并生成本地帧序列与 `metrics.json`，用 `pfk evidence gif` 在本地量化调色板并编码 GIF；也允许 Python 用 `ctypes` 调 `libX11` 的 `XGetImage` + Pillow，或 `ffmpeg -f x11grab` 录屏后本地转 GIF。
     - macOS：`screencapture -V` 或 `ffmpeg -f avfoundation` 本地录制后转 GIF。
     - Windows：`ffmpeg -f gdigrab` 本地录制后转 GIF。
   - 动画性能指标：对同一场景与操作步骤记录 Before 与 After 可比的帧率、帧耗时、动画耗时/完成时间、掉帧或长帧等结果（`pfk evidence metrics` 输出统一的 JSON，或由本地录屏帧序列计算帧差与长帧），并记录测量方式；不要编造或只给文字形容。
   - 建议参数：裁剪窗口内容区域、12–25fps、3–8 秒、约 128 色、循环播放；单个 GIF 尽量控制在数 MB 内。录制前把鼠标移到固定位置或移出内容区，避免 hover 闪烁。
5. 立即回收：采集完成后结束本次启动的 Chrome 与 Xvfb，并确认本任务的 profile 与 display 无残留进程（`pfk evidence stop <session.json>` 会按本会话的 profile 与 display 回收并检查残留）。
6. 记录并贴 PR：在 `docs/evidence/<evidence-id>/README.md` 记录场景、基线/改动提交、视口、主题、操作步骤、采集命令、动画性能指标与测量方式、GIF 尺寸/fps/时长/字节、每张截图/GIF 的 SHA-256 与限制；仅当改动涉及动效或动画反馈时在 README 记录 `before.gif` 与 `after.gif`，纯静态 UI 改动在 README 中说明不涉及动效、不需要 GIF。截图与 GIF 不再写入仓库，改用 PR 描述/评论附件（`gh pr create/comment --attach` 或网页粘贴）展示，并在 README 中记录 PR 附件链接；PR 描述必须直接展示可访问的 GitHub 附件图片。仓库只提交 README 文本，PR 贴完附件后 worktree 必须保持干净。

## 内置采集命令：`pfk evidence`

`pfk evidence` 内置于 `pfk` 二进制（模板、X11 客户端与 GIF 编码器都随二进制发布，不需要 Python/Pillow 或 Playwright/Puppeteer），仅面向 Linux X11 真实窗口；依赖系统安装的 Xvfb、Chrome/Chromium（非 headless）与 xdotool。

1. 前置检查：`pfk evidence doctor`（`--json` 可机读）检查 Chrome/Chromium、Xvfb、xdotool 与 X11 socket 目录；缺工具时按提示安装，或用 `--chrome`/`--xvfb`/`--xdotool` 或环境变量 `PFK_CHROME`/`PFK_XVFB`/`PFK_XDOTOOL` 指定路径。
2. 启动会话：`pfk evidence start --url <url> --dir <dir> [--size 1400x1100] [--position 60,40] [--lang zh-CN] [--settle 1500] [--display <n>] [--json]`。自动挑选空闲 display（默认 :90–:199），创建本会话专属 `--user-data-dir`（`<dir>/profile`），以非 headless Chrome `--app=<url>` 打开窗口，写 `<dir>/session.json`；同一目录已有活动会话时拒绝启动，退出前清理过期会话。
3. 真实输入与截图：`pfk evidence act <session.json> <steps.json>` 用 xdotool 执行真实鼠标移动/点击/键盘/输入/滚动/等待/截图；`pfk evidence shot <session.json> <out.png> [--crop x,y,w,h]` 直接截取窗口（可裁剪）并输出字节数与 SHA-256。步骤坐标为窗口左上角相对坐标。
4. 录制动效与指标：`pfk evidence record <session.json> --out <frames-dir> --duration <s> [--fps 25] [--steps <steps.json>]` 按 `at` 秒调度真实操作并连续采样窗口帧，写 `frames/fNNN.png`、`frames.json`（帧时间与触发时间）与 `metrics.json`（帧数、实际帧率、平均/最大帧间隔、长帧数、触发→首个视觉变化、视觉变化持续、触发→稳定等）；`pfk evidence metrics <frames-dir>` 可重算指标或输出到 `--out`。步骤文件支持 `move`/`click`/`key`/`type`/`scroll`/`wait`/`shot`，`record` 模式用 `at`（秒）调度、不接受 `wait` 步骤。
5. 本地 GIF：`pfk evidence gif <frames-dir> <out.gif> [--fps 15] [--width 700] [--colors 128] [--start <s>] [--end <s>] [--trigger <s>] [--crop x,y,w,h]` 只在本地读取已保存帧并编码 GIF，帧不进入模型上下文；默认以 `triggerAt` 前后 `-0.4s` 到 `+1.2s` 为片段并返回尺寸、帧数、时长、字节数与 SHA-256。
6. 回收：`pfk evidence stop <session.json>` 终止并确认本会话启动的 Chrome（含 `--user-data-dir` 匹配的进程组）与 Xvfb（含 display 匹配），返回 `ok` 与 `remaining`；`ok=false` 时继续排查残留进程，不得开始下一个任务。
7. 模板与端口：`pfk evidence template readme|steps|seed` 输出证据 README、操作步骤与种子脚本模板；`pfk evidence port [--host 127.0.0.1] [--json]` 分配空闲本地端口供临时实例使用。

## 自检清单

- [ ] GUI 样式与动画效果更新未生成状态机证据
- [ ] PR 保留原有改动内容，没有改动效果的文字描述，直接给出 Before/After 对比与性能指标
- [ ] Before 与 After 同场景、同视口、同主题、同操作步骤，并标明基线提交与改动提交
- [ ] PR 附 Before 与 After 真实应用截图
- [ ] 仅当改动涉及动效或动画反馈时附 Before 与 After GIF 与 Before/After 动画性能指标；纯静态 UI 改动未额外采集 GIF
- [ ] 动画性能指标来自真实应用窗口，注明采集与测量方式
- [ ] 需要 GIF 时，Before 与 After GIF 均来自真实应用窗口，且由本地采集与本地拼装
- [ ] 模型上下文没有逐帧截图，最多一张联系表
- [ ] 未使用 Playwright / Puppeteer / CDP 或 headless 替代真实窗口
- [ ] 采集启动的 Chrome/Xvfb 已回收（`pfk evidence stop` 返回 `ok=true` 且无残留）
- [ ] 真实窗口采集优先使用内置 `pfk evidence`，未使用 Playwright / Puppeteer / CDP 或 headless 替代
- [ ] 截图与 GIF 未提交进 git，均通过 PR 附件展示并在 README 记录链接
- [ ] 证据 README 完整（含基线/改动提交、SHA-256、GIF 与性能指标元数据），无 token、密钥或私有内容

# github-repository-row-edit 状态机验收

- 验收 id：`github-repository-row-edit`
- kind：`pr`
- 场景：SuperAgent 面板「Settings › Sources」GitHub 卡片仓库行修复——已保存的仓库行保持文本输入框可编辑；行内键入/粘贴只更新草稿；Enter 只结束当前行编辑而不触发表单提交或保存；显式 Save 才保存，保存后仓库行仍是可编辑输入框；保存失败或冲突时保留草稿。
- 基线提交：`3ce12c9`（改动前 `main` 合并提交）
- 改动提交：`50cb341`（实现与测试提交；`acceptance.yaml`、`evidence.json` 与本 README 在随后的证据文档提交中入库，代码树相同）
- 定义文件：`state-machine-evidence/acceptance/github-repository-row-edit/acceptance.yaml`（`schema_version: 1`，YAML 无注释，SHA-256 `2909d96e8f4d18facb76e03e03500389f8a834d02070070458a85e6bdfd90fda`，23228 bytes）
- 证据记录：`state-machine-evidence/acceptance/github-repository-row-edit/evidence.json`（generator `state-machine-evidence` 0.3.0，PNG 2×，SHA-256 `abeb95f8fbc825ab2af267e50be31a77717c77a0f7c9a524ac833b3495128149`，2605 bytes）
- 校验与渲染：由 subagent 直接读取最终源码、测试与 `git diff 3ce12c9..50cb341` 后绘制，运行 `pnpm exec pfk state-machine validate state-machine-evidence/acceptance/github-repository-row-edit/acceptance.yaml` 与 `pnpm exec pfk state-machine render state-machine-evidence/acceptance/github-repository-row-edit/acceptance.yaml`，均退出 0；生成 2 张状态机图及本地验收页与画廊（PNG/SVG/HTML 不入 git）。

## 状态机

| machine id | 说明 | 状态数 | 迁移数 | SVG | PNG |
| --- | --- | --- | --- | --- | --- |
| `repository-row-edit` | GitHub 仓库行：加载/保存后保持可编辑，Enter 确认不提交表单 | 7 | 25 | `repository-row-edit.svg` | `repository-row-edit.png` |
| `draft-save-lifecycle` | 草稿保存状态机：useDraft 的 clean/editing/saving/awaitingRevision 与拒绝/冲突 | 9 | 39 | `draft-save-lifecycle.svg` | `draft-save-lifecycle.png` |

## 来自 evidence.json 的哈希与尺寸

| 文件 | SHA-256 | bytes | 尺寸（SVG 为 viewBox，PNG 为像素） |
| --- | --- | --- | --- |
| `acceptance.yaml` | `2909d96e8f4d18facb76e03e03500389f8a834d02070070458a85e6bdfd90fda` | 23228 | — |
| `repository-row-edit.svg` | `3893b52c3d86cc6b6fee7e691f2d1a897269ceb8ab1e177c45fac6abf8f2dfe3` | 44739 | 2100 × 2658 |
| `repository-row-edit.png` | `9a294043b8c839781336fe7d5a09cc09b627868ce1048b0616554d05e857d0e6` | 1698928 | 4200 × 5316 |
| `draft-save-lifecycle.svg` | `ae6fc0a24179b0f2e1d9f5cab609d733fa52fa8eec603cc94198760bb429d532` | 57738 | 3166 × 3370 |
| `draft-save-lifecycle.png` | `d9c565ad850276c4dced271cdff1cd474ce6b3b3f623e499aad01796820e8019` | 2397429 | 6332 × 6740 |
| `evidence.json` | `abeb95f8fbc825ab2af267e50be31a77717c77a0f7c9a524ac833b3495128149` | 2605 | — |

PNG/SVG/HTML 由 render 生成，不入 git；PR 审核请查看 PR 描述/评论附件中的 PNG 与 SVG，并以本 README 与 `evidence.json` 的 SHA-256/bytes 核对。

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/23
- 证据评论：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/23#issuecomment-8283887999
- `repository-row-edit.png`：https://github.com/user-attachments/assets/567f080c-c8fd-44d8-b2bb-b4e504d76314
- `repository-row-edit.svg`：https://github.com/user-attachments/assets/c41c59a8-c260-45c7-9735-a7e8ccf4b631
- `draft-save-lifecycle.png`：https://github.com/user-attachments/assets/e515a67a-d42f-4402-9f5f-9671947f2652
- `draft-save-lifecycle.svg`：https://github.com/user-attachments/assets/4f6f02cb-ab3d-4699-9442-bd27242c4153

## 限制

- `draft-save-lifecycle` 描述 Source 设置面板通用的 `useDraft` 保存/冲突生命周期，用于界定仓库行编辑何时落盘；行内可编辑状态本身见 `repository-row-edit`。
- 仓库行 UI 仅覆盖面板交互状态，不含服务端保存校验与多仓库探测逻辑（那属于 `multi-repo` 验收）。

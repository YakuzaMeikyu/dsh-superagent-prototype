# intake-hours 状态机验收

- 验收 id：`intake-hours`
- kind：`feature`
- 场景：新增 `intake` 设置块（`mode`: `always` 或 `scheduled`、`timezone`、每周 `windows`）后，处理开关在「始终开启」「计划窗口内开启」「计划窗口外关闭」「手动暂停」之间的真实状态与迁移；暂停期间与恢复后的处理、窗口边界、手动暂停叠加、配置校验与拒绝。未配置完成（setup 未配置）时 `runtime.paused()` 同样为真，状态机只展开 `intake` 与手动暂停。
- 基线提交：`099b462`（改动前线上运行的构建；`main` 现为 `7e4b01a`，其间为 CI、框架与去注释改动，不改变本功能行为）
- 改动提交：`d022298`（实现提交；`acceptance.yaml`、`evidence.json` 与本 README 在随后的文档提交中入库，代码树相同）
- 定义文件：`state-machine-evidence/acceptance/intake-hours/acceptance.yaml`（`schema_version: 1`，YAML 无注释）
- 证据记录：`state-machine-evidence/acceptance/intake-hours/evidence.json`（generator `state-machine-evidence` 0.3.0，PNG 2×）
- 校验与渲染：`pnpm state-machine validate state-machine-evidence/acceptance/intake-hours/acceptance.yaml` 与 `pnpm state-machine render state-machine-evidence/acceptance/intake-hours/acceptance.yaml` 均退出 0；渲染生成 1 张状态机图及本地验收页与画廊。

## 状态机

| machine id | 说明 | 状态数 | 迁移数 | SVG | PNG |
| --- | --- | --- | --- | --- | --- |
| `intake-processing` | 处理开关：初始 `always-open`；保存 `intake` 切到 `scheduled` 时按当前时区时间落到 `window-open` 或 `window-closed`；窗口边界打开/关闭；手动暂停覆盖并保留模式与窗口，模式感知地恢复；暂停期间合法保存与窗口边界保持暂停；非法配置保存被拒且状态不变 | 4 | 23 | `intake-processing.svg` | `intake-processing.png` |

## 来自 evidence.json 的哈希与尺寸

| 文件 | SHA-256 | bytes | 尺寸（SVG 为 viewBox，PNG 为像素） |
| --- | --- | --- | --- |
| `acceptance.yaml` | `5e73118b498ec73ec3df88bd5279f6b013f5956a07b24453000741fecf882b61` | 7944 | — |
| `intake-processing.svg` | `12e9d6567a8895bbb714dc0fa2e5fb7cbb676b79dbf1da890120bf9875fe9092` | 33766 | 2106 × 1976 |
| `intake-processing.png` | `8d85df7112bc9cadb570e1b79e3a52987284765a34d65020ccaca0960ed5e775` | 1218211 | 4212 × 3952 |
| `evidence.json` | `eb032c4ab1430da0df0c5420b2b98c4a1c06791d9956e00a8e6c601e283656d9` | 1359 | — |

PNG/SVG/HTML 由 render 生成，不入 git；PR 审核请查看 PR 评论附件中的 PNG/SVG，并以本 README 与 `evidence.json` 的 SHA-256/bytes 核对。

## PR 附件链接

- PR #20：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/20
- 证据评论：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/20#issuecomment-8255861206
- `intake-processing.png`：https://github.com/user-attachments/assets/c163872f-5ff7-4ed2-ab5e-ac0aa2f1812b
- `intake-processing.svg`：https://github.com/user-attachments/assets/49f60c84-3b37-4698-9544-ff9868481f95

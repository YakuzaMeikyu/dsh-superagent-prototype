# eval-usage-stats 状态机验收

- 验收 id：`eval-usage-stats`
- kind：`feature`
- 场景：把评估（主 Session）Token 消耗纳入 SuperAgent 概览用量统计：主 Session 用量的独立持久化、seed 与 live 事件折叠、按角色后台回填、概览合计与 Ticket 用量口径。
- 基线提交：`9008f68`（改动前 `main` 合并提交）
- 改动提交：`33ce1f3`（实现提交；`acceptance.yaml`、`evidence.json` 与本 README 在随后的证据文档提交中入库，代码树相同）
- 定义文件：`state-machine-evidence/acceptance/eval-usage-stats/acceptance.yaml`（`schema_version: 1`，YAML 无注释，SHA-256 `f33eae2c4484d7575430a439b6bcf4f16c6aa540bf3fd6cd363171a6fbb1a9a4`，20535 bytes）
- 证据记录：`state-machine-evidence/acceptance/eval-usage-stats/evidence.json`（generator `state-machine-evidence` 0.3.0，PNG 2×，SHA-256 `4b2c9dcaa09856b33d253403c36a86329ccc63e48468ab6cf190fc85efbdc51c`）
- 校验与渲染：由 subagent 直接读取最终源码、测试与 `git diff 9008f68..33ce1f3` 后绘制，运行 `pnpm exec pfk state-machine validate state-machine-evidence/acceptance/eval-usage-stats/acceptance.yaml` 与 `pnpm exec pfk state-machine render state-machine-evidence/acceptance/eval-usage-stats/acceptance.yaml`，均退出 0；生成 6 张状态机图及本地验收页与画廊（PNG/SVG/HTML 不入 git）。

## 状态机

| machine id | 说明 | 状态数 | 迁移数 | SVG | PNG |
| --- | --- | --- | --- | --- | --- |
| `session-usage-fold` | 主 Session 与 Ticket Session 的用量归属、seed 重算、live 事件折叠与异常上报 | 12 | 27 | `session-usage-fold.svg` | `session-usage-fold.png` |
| `usage-backfill` | 后台回填按 role 选择范围（worker 仅 Ticket、control 仅主 Session、all 两者）、跳过已跟踪或已是 v2 的记录、错误上报 | 15 | 28 | `usage-backfill.svg` | `usage-backfill.png` |
| `usage-view-scope` | 概览合计（全部 Ticket + 主 Session，重新计价并显示主 Session 占比）与 Execution/Ticket 只含 Ticket 的口径 | 10 | 13 | `usage-view-scope.svg` | `usage-view-scope.png` |

## 来自 evidence.json 的哈希与尺寸

| 文件 | SHA-256 | bytes | 尺寸（SVG 为 viewBox，PNG 为像素） |
| --- | --- | --- | --- |
| `acceptance.yaml` | `f33eae2c4484d7575430a439b6bcf4f16c6aa540bf3fd6cd363171a6fbb1a9a4` | 20535 | — |
| `session-usage-fold.svg` | `13e2ec4e3f7664161313aea73c85ad9dbaa683b552cf6df044c998578fe4fd23` | 34862 | 2118 × 2364 |
| `session-usage-fold.png` | `99e43ff46ad7450a9dea779b1d3b5261ed55d353713fec63824e5b4c3230fdf3` | 1230280 | 4236 × 4728 |
| `usage-backfill.svg` | `f2fa257022479d0012d4e2889b1d1a1ed031a458fd49a764da4ac1cf628d56ea` | 33473 | 3121 × 1788 |
| `usage-backfill.png` | `94b39b08cd092e8d51ff5651b870ae5f0aca63c8dbc0c0c7ca7fa5517b8316cd` | 1075549 | 6242 × 3576 |
| `usage-view-scope.svg` | `c2e0e0eeca84a6f9e969268441d5c42b045df16e7586af42d2273e819775c428` | 24747 | 2624 × 1388 |
| `usage-view-scope.png` | `ee97716b7cc38595b1232418e2a61abea60c9ca5bf49ed07ff1b9f4f4a9f6947` | 750457 | 5248 × 2776 |
| `evidence.json` | `4b2c9dcaa09856b33d253403c36a86329ccc63e48468ab6cf190fc85efbdc51c` | 3380 | — |

PNG/SVG/HTML 由 render 生成，不入 git；PR 审核请查看 PR 描述/评论附件中的 PNG 与 SVG，并以本 README 与 `evidence.json` 的 SHA-256/bytes 核对。

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/24
- `session-usage-fold.png`：https://github.com/user-attachments/assets/48d69625-0cb0-464f-a1b8-555bb3bf8b4f
- `session-usage-fold.svg`：https://github.com/user-attachments/assets/9251adcd-e7c5-4b19-abd9-a6e3d196358a
- `usage-backfill.png`：https://github.com/user-attachments/assets/f0b61787-79f7-4020-bafb-3b76f36115ba
- `usage-backfill.svg`：https://github.com/user-attachments/assets/d54507d6-051b-4181-a601-28bd80c9efc7
- `usage-view-scope.png`：https://github.com/user-attachments/assets/2f6df3a1-892c-423b-a6b1-79ac467289b1
- `usage-view-scope.svg`：https://github.com/user-attachments/assets/bad3741f-3ce6-4c60-a767-d7a5d30ab876

## 限制

- 状态机聚焦用量归属、回填与视图口径；概览页新增说明行的视觉呈现由 `docs/evidence/ui-eval-usage-stats/README.md` 的 Before/After 真实窗口截图验收。
- `usage-backfill` 将角色选择、跳过与错误分支画在一张图中，状态与迁移较密（15 状态/28 迁移）。
- 未将其他模块（如 throughput 告警、工单阶段）纳入本次状态机。

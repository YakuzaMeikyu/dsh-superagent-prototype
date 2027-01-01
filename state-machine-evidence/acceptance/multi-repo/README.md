# multi-repo 状态机验收

- 验收 id：`multi-repo`
- kind：`feature`
- 场景：dsh-superagent 单实例监听多个 GitHub 仓库：GitHub Source 仓库列表解析与逐个探测、按仓库的 Trigger/Thread/Channel 身份、按仓库轮询与缓存隔离、PR 认领按仓库隔离，以及 schema 11→12 将旧单仓库记录迁移为按仓库身份与游标。
- 基线提交：`5e1618a`（改动前 `main` 合并提交）
- 改动提交：`09bd3b3`（实现提交；`acceptance.yaml`、`evidence.json` 与本 README 在随后的证据文档提交中入库，代码树相同）
- 定义文件：`state-machine-evidence/acceptance/multi-repo/acceptance.yaml`（`schema_version: 1`，YAML 无注释，SHA-256 `06e656ceec39d8015c0e0f07a381a04c75b8a7e8a3de8d22e92bf2d72481251e`，54416 bytes）
- 证据记录：`state-machine-evidence/acceptance/multi-repo/evidence.json`（generator `state-machine-evidence` 0.3.0，PNG 2×，SHA-256 `206bfacc5df946ed036577cc0c4b1f47a8c2353c27ef481e3b03b8bece0bac66`）
- 校验与渲染：由 subagent 直接读取最终源码、测试与 `git diff 5e1618a..09bd3b3` 后绘制，运行 `pnpm exec pfk state-machine validate state-machine-evidence/acceptance/multi-repo/acceptance.yaml` 与 `pnpm exec pfk state-machine render state-machine-evidence/acceptance/multi-repo/acceptance.yaml`，均退出 0；生成 6 张状态机图及本地验收页与画廊（PNG/SVG/HTML 不入 git）。

## 状态机

| machine id | 说明 | 状态数 | 迁移数 | SVG | PNG |
| --- | --- | --- | --- | --- | --- |
| `repository-setup` | GitHub Source 仓库配置解析：零仓库拒绝、多仓库逐个探测与规范化去重 | 12 | 16 | `repository-setup.svg` | `repository-setup.png` |
| `trigger-routing` | 按仓库的触发器身份、路由与未配置仓库拒绝 | 8 | 17 | `trigger-routing.svg` | `trigger-routing.png` |
| `thread-keys` | GitHub Thread key 形态与旧版单仓库简写的解析和迁移 | 7 | 13 | `thread-keys.svg` | `thread-keys.png` |
| `poll-round` | GitHub 轮询轮次：按仓库的通知游标、读取重试、流/CI/PR 缓存与失败上报 | 16 | 36 | `poll-round.svg` | `poll-round.png` |
| `migration-12` | schema 11→12 迁移：旧单仓库 GitHub 记录改写为按仓库身份与游标 | 7 | 15 | `migration-12.svg` | `migration-12.png` |
| `pull-claim` | PR 认领与结束按仓库隔离：报告时查找 PR、错配拒绝与合并/关闭结束工单 | 12 | 16 | `pull-claim.svg` | `pull-claim.png` |

## 来自 evidence.json 的哈希与尺寸

| 文件 | SHA-256 | bytes | 尺寸（SVG 为 viewBox，PNG 为像素） |
| --- | --- | --- | --- |
| `acceptance.yaml` | `06e656ceec39d8015c0e0f07a381a04c75b8a7e8a3de8d22e92bf2d72481251e` | 54416 | — |
| `repository-setup.svg` | `d045a4c170d1a4ec30fb6d734e58b9773099d92f39c4eccc3f53212c69e5a7fa` | 36508 | 2100 × 1885 |
| `repository-setup.png` | `06e0600c9afb9b5aaf157e636ef5d348bf0c927f4513b0314e6fd5df25aac3e7` | 1234597 | 4200 × 3770 |
| `trigger-routing.svg` | `fc6ae4a2ce47d7942a5051e29822cf62a46ae778b233a255e9ce3b32cbf6157b` | 38381 | 3184 × 2062 |
| `trigger-routing.png` | `9bcc2745841160d0b08208333675a6e62a476dc00c02458df625bb7a46594cfa` | 1434782 | 6368 × 4124 |
| `thread-keys.svg` | `a86668521f00a02c794a040fb4e4fbe2d1ee5d8780ff0fff81cda8c3c8df4558` | 30244 | 2118 × 1996 |
| `thread-keys.png` | `27dbafb80346c780b3f342a4c20d7249c6adbca1c663831a6058d277499d89d8` | 1130251 | 4236 × 3992 |
| `poll-round.svg` | `bb94b394db15690822a174623029b09f3008444e6a8fde6f1e42023a5d1bcfab` | 62751 | 4738 × 2798 |
| `poll-round.png` | `c8c4490488a63734091b9c3db462e8a7bdcc10a2dd9de613e3a14ce96b23b273` | 3093552 | 9476 × 5596 |
| `migration-12.svg` | `c05f44a148375396ca61168e3af0ef2c7d7d305e1fc008796e41ca4eab56a455` | 29885 | 2654 × 1559 |
| `migration-12.png` | `75e5153ffea70278fa1d4ec3bbc08e6495fa4a3f8c4bb5b61609f8d4bdc9f246` | 1082189 | 5308 × 3118 |
| `pull-claim.svg` | `9055d6c685561fb735d054211bdae84d587d9e48b6f4a01fddd5a04f889619da` | 33829 | 3138 × 1244 |
| `pull-claim.png` | `4b83e878c9b6fbb387c75b8562535b0a6d8ec4c6f8e9853205b9feb8e65f18b2` | 1134588 | 6276 × 2488 |
| `evidence.json` | `206bfacc5df946ed036577cc0c4b1f47a8c2353c27ef481e3b03b8bece0bac66` | 7236 | — |

PNG/SVG/HTML 由 render 生成，不入 git；PR 审核请查看 PR 描述/评论附件中的 PNG 与 SVG，并以本 README 与 `evidence.json` 的 SHA-256/bytes 核对。

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/22
- `repository-setup.png`：https://github.com/user-attachments/assets/2f7a796e-4592-4d45-9ef9-d6ef643944c9
- `repository-setup.svg`：https://github.com/user-attachments/assets/4487a506-3c60-4cee-80f5-7d98dcfb9ac6
- `trigger-routing.png`：https://github.com/user-attachments/assets/863d512e-78e6-4995-81c2-31afde3688b4
- `trigger-routing.svg`：https://github.com/user-attachments/assets/f1ac7e7f-3cff-4a8b-9d14-544c4d57d7ba
- `thread-keys.png`：https://github.com/user-attachments/assets/3396fd5c-5c84-4178-871a-e8810623fd49
- `thread-keys.svg`：https://github.com/user-attachments/assets/9c45fffc-424b-44a8-be05-7633c02df817
- `poll-round.png`：https://github.com/user-attachments/assets/62335eee-a90b-4c12-93e2-fa4747aed9aa
- `poll-round.svg`：https://github.com/user-attachments/assets/0b565153-0315-4232-a5de-211e0f1fe20b
- `migration-12.png`：https://github.com/user-attachments/assets/fce09e79-5c6d-42fc-9244-1ab17a2d1d51
- `migration-12.svg`：https://github.com/user-attachments/assets/54d68448-9982-48ca-9d0e-6a98b5d00f94
- `pull-claim.png`：https://github.com/user-attachments/assets/07dcf242-0c03-4969-a93e-04648d5751be
- `pull-claim.svg`：https://github.com/user-attachments/assets/7a563257-f6e1-4171-83cd-e9e9f18e3564

## 限制

- `poll-round` 一张图覆盖按仓库的通知游标、读取重试、流/CI/PR 缓存与失败上报，状态与迁移最密（16 状态/36 迁移）；已拆出 `migration-12` 与 `pull-claim`，但通知重试、流/CI/PR 与订阅线程仍在一图内。
- 未配置仓库的 scope 拒绝在最终代码中由 `commands.forRepository`、`readGithub`、channel 的 `allowed` 与 notice 的 `check` 实现；`githubKind.scope` 本身不按仓库过滤。
- 面板仓库行增删 UI 与部署页显示属于机制背景，未单列状态机；本次未改动仓库面板状态机。

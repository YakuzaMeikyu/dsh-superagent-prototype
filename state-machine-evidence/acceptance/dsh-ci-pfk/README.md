# dsh-ci-pfk 状态机验收

- 验收 id：`dsh-ci-pfk`
- kind：`feature`
- 场景：接入 project-framework-kit 0.3.0（`pfk`）后，在 DSH 0.3.0 CLI 下运行 `superagent` feature 的 lint、typecheck、vitest、build 与真实 profile e2e 验证；并覆盖 PFK 产物、依赖/脚本固定、注释清理、vitest projects、文档同步与框架守卫的接入流程和失败恢复。
- 基线提交：`099b462`
- 改动提交：`3422fef`
- 定义文件：`state-machine-evidence/acceptance/dsh-ci-pfk/acceptance.yaml`（`schema_version: 1`，YAML 无注释）
- 证据记录：`state-machine-evidence/acceptance/dsh-ci-pfk/evidence.json`（generator `state-machine-evidence` 0.3.0，PNG 2×）
- 校验与渲染：`pfk state-machine validate state-machine-evidence/acceptance/dsh-ci-pfk/acceptance.yaml` 与 `pfk state-machine render state-machine-evidence/acceptance/dsh-ci-pfk/acceptance.yaml` 均通过（校验输出 2 张状态机图；渲染生成 SVG、PNG、`evidence.json`、验收页与画廊）。

## 状态机

| machine id | 说明 | 状态数 | 迁移数 | SVG | PNG |
| --- | --- | --- | --- | --- | --- |
| `dsh-verify-flow` | DSH 0.3.0 verify 主流程：doctor、checks、e2e 的 pack/profile/install/compose/boot/auth/API/校验、artifact 缺失、verdict、完成门槛 git_sha 与工作区干净、失败与清理 | 16 | 25 | `dsh-verify-flow.svg` | `dsh-verify-flow.png` |
| `pfk-adoption` | PFK 接入与框架守卫：pfk init 产物、devDependency 固定、scripts、skills 同步、AGENTS/PR 模板/verify.config/.gitignore、注释清理与 lint、vitest projects、测试漂移失败与同步恢复 | 14 | 18 | `pfk-adoption.svg` | `pfk-adoption.png` |

## 来自 evidence.json 的哈希与尺寸

| 文件 | SHA-256 | bytes | 尺寸（SVG 为 viewBox，PNG 为像素） |
| --- | --- | --- | --- |
| `acceptance.yaml` | `c447d7fb2a13eb520998abc242736d31add1447d39dc6de415318ed4b8b3c054` | 13306 | — |
| `dsh-verify-flow.svg` | `d40056684e314995fa59c62c191780fe75a26fef3f79699bf0a784cc4d283a41` | 34986 | 5781 × 1482 |
| `dsh-verify-flow.png` | `ad7c6360ffa3d2bd7ef4bb1d4181d1ef9ee2a52e806e40f0bd62a9674085c02c` | 1397433 | 11562 × 2964 |
| `pfk-adoption.svg` | `bbd113a67f39a82afd406c8e5da7bf1e1ddcb07591f43bcce04c0700e3b8cf30` | 27449 | 6252 × 1113 |
| `pfk-adoption.png` | `c687106679967c5bdd57d6dffe6baf801bec66216bc747c9a779008497f698ff` | 1061994 | 12504 × 2226 |
| `evidence.json` | 由 `pfk state-machine render` 生成并绑定定义与每张图 | — | — |

PNG/SVG/HTML 由 render 生成，不入 git；PR 审核请查看 PR 附件中的 PNG/SVG，并以本 README 与 `evidence.json` 的 SHA-256/bytes 核对。

## PR 附件链接

- PR #19：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/19
- 证据评论：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/19#issuecomment-8254982060
- `dsh-verify-flow.png`：https://github.com/user-attachments/assets/281c3639-0773-4445-859d-5e6a4887bafb
- `dsh-verify-flow.svg`：https://github.com/user-attachments/assets/99f87e8b-b391-48b3-89f1-a4e4cf76b758
- `pfk-adoption.png`：https://github.com/user-attachments/assets/f517a3b2-7d76-4b70-9a21-0cea58925272
- `pfk-adoption.svg`：https://github.com/user-attachments/assets/e6cfd3bd-02c1-4884-9884-129b03a722da

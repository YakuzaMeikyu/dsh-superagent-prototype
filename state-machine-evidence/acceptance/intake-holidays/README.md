# intake-holidays 状态机验收

- 验收 id：`intake-holidays`
- kind：`feature`
- 场景：接单时间 `intake` 设置新增全天窗口（`allDay`）、节假日日期例外（`holidays`、`autoHolidays`、`holidayMode`），以及从 `NateScarlet/holiday-cn` 同步中国法定节假日的生命周期。覆盖定时/全天窗口、周末全天、节假日全天关闭或全天开放、手动与自动日期合并、非法配置拒绝，以及节假日日历的冷启动、同步中、新鲜、部分失败沿用旧缓存、全失败回退与强制刷新。
- 基线提交：`7ae859d`（改动前 `main` 合并提交）
- 改动提交：`1ae3c3c`（实现提交；`acceptance.yaml`、`evidence.json` 与本 README 在随后的证据文档提交中入库，代码树相同）
- 定义文件：`state-machine-evidence/acceptance/intake-holidays/acceptance.yaml`（`schema_version: 1`，YAML 无注释，SHA-256 `fccf551d8d147202c0ca6dfff318fdc883be96a529ba13075569f6da542c59e3`，24557 bytes）
- 证据记录：`state-machine-evidence/acceptance/intake-holidays/evidence.json`（generator `state-machine-evidence` 0.3.0，PNG 2×，SHA-256 `0e89bfd837521a51c76d0308509aad96fc466cb7a2da774817fd98e996ed0721`，3402 bytes）
- 校验与渲染：由 subagent 直接读取最终源码、测试与 `git diff 7ae859d..1ae3c3c` 后绘制，运行 `pnpm exec pfk state-machine validate state-machine-evidence/acceptance/intake-holidays/acceptance.yaml` 与 `pnpm exec pfk state-machine render state-machine-evidence/acceptance/intake-holidays/acceptance.yaml`，均退出 0；生成 3 张状态机图及本地验收页与画廊（PNG/SVG/HTML 不入 git）。

## 状态机

| machine id | 说明 | 状态数 | 迁移数 | SVG | PNG |
| --- | --- | --- | --- | --- | --- |
| `intake-effective-open` | 生效接单状态：`always-open`；定时窗口内/外；全天窗口；节假日关闭/开放例外；手动与同步日期仅在 `autoHolidays=true` 时合并；非法窗口与节假日配置被拒 | 5 | 30 | `intake-effective-open.svg` | `intake-effective-open.png` |
| `holiday-calendar-sync` | 中国法定节假日日历同步：冷启动、同步中、新鲜（6 小时缓存）、部分失败沿用旧年度缓存、全失败回退内置列表、强制刷新与重试窗口 | 6 | 15 | `holiday-calendar-sync.svg` | `holiday-calendar-sync.png` |
| `auto-holidays-application` | `autoHolidays` 开关与共享日历应用：关闭时忽略同步日历；开启时合并；设置保存/启动/6 小时定时仅非 worker 且开启时触发；`POST intake/holidays/refresh` 强制刷新；worker 不写共享日历 | 2 | 9 | `auto-holidays-application.svg` | `auto-holidays-application.png` |

## 来自 evidence.json 的哈希与尺寸

| 文件 | SHA-256 | bytes | 尺寸（SVG 为 viewBox，PNG 为像素） |
| --- | --- | --- | --- |
| `acceptance.yaml` | `fccf551d8d147202c0ca6dfff318fdc883be96a529ba13075569f6da542c59e3` | 24557 | — |
| `intake-effective-open.svg` | `5606f4a91bd42541934688fca22200e779b965b256f3bde700f64648f5800031` | 50526 | 2636 × 2756 |
| `intake-effective-open.png` | `7902b768628edca60972f86841e73fa4e505f7b8d8a4bc132370f95bebf952f7` | 2023633 | 5272 × 5512 |
| `holiday-calendar-sync.svg` | `f13d27ace5dcc3c78db10498fd5cb875b6054515b5d39af554017a77a6235138` | 31673 | 1180 × 2288 |
| `holiday-calendar-sync.png` | `8b01b21466dced7c2edacd89280ad9e7151d8a746a3c04917db5875a2e7156d1` | 987508 | 2360 × 4576 |
| `auto-holidays-application.svg` | `81999e2d500add0086d3617997b99640fdef1bd7dbecc294953c7630e0649885` | 23343 | 1180 × 1628 |
| `auto-holidays-application.png` | `df9724d8b9e730ff2cdef27526a78c921027fdadcb047f6393b3766176c7ed75` | 763005 | 2360 × 3256 |
| `evidence.json` | `0e89bfd837521a51c76d0308509aad96fc466cb7a2da774817fd98e996ed0721` | 3402 | — |

PNG/SVG/HTML 由 render 生成，不入 git；PR 审核请查看 PR 评论附件中的 PNG/SVG，并以本 README 与 `evidence.json` 的 SHA-256/bytes 核对。

## PR 附件链接

- PR #21：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/21
- 证据评论：https://github.com/YakuzaMeikyu/dsh-superagent-prototype/pull/21#issuecomment-8257748287
- `intake-effective-open.png`：https://github.com/user-attachments/assets/d1bfdae9-7d00-4703-82c4-1eec422fd7c1
- `intake-effective-open.svg`：https://github.com/user-attachments/assets/70a24b29-f0bc-4c14-80bf-cfb0f997e563
- `holiday-calendar-sync.png`：https://github.com/user-attachments/assets/244c6f22-7921-4d1d-b7cb-2edc1387dce0
- `holiday-calendar-sync.svg`：https://github.com/user-attachments/assets/673e133f-a532-4a94-bad9-2c540661a05c
- `auto-holidays-application.png`：https://github.com/user-attachments/assets/07ae9efa-6b94-438a-9fe2-13a6ebab1746
- `auto-holidays-application.svg`：https://github.com/user-attachments/assets/7f49f2d9-9ff8-46b7-9939-984786f367dd

# Intake hours switch — Before / After captures

Real application captures of the SuperAgent panel in the live DeepSeek Harness control (`127.0.0.1:3082`) showing the Execution status and Settings › Execution before and after this change. The change is static UI (a settings block, a status label and a button); it adds no animation or motion feedback, so the evidence is Before/After screenshots only.

- **Before baseline revision:** `099b4624128010964efc7d7b278d4ea6771aa59b` (the `main` build deployed to the live control when the Before captures were taken; `main` later advanced to `7e4b01a0128993c181972166d48495a7407e8c50` with CI/framework and comment-only changes that do not alter the panel).
- **Changed revision:** `d022298a09ddafc0eb5df8ada3d317526f6a8000` (implementation commit; this README and the state-machine evidence are added in the following docs commit with the same code tree).
- **Scenario:** live `wechat-push` SuperAgent control on `127.0.0.1:3082`, English UI, light theme, Chrome app window `1440×900` (client `1439×899`), captured on 2026-12-31 UTC. Both sides open the SuperAgent panel, its **Execution** tab and **Settings › Execution** the same way. After captures were taken after deploying the changed build; the Saved-intake mode remained **always** (off). The scheduled-window view is an unsaved draft toggled on only to reveal the timezone selector and the weekly windows already saved on the live instance (Mon–Fri 00:00–09:00, 12:00–14:00, 18:00–00:00 in Asia/Shanghai), then discarded; no live setting was changed by the capture.
- **Environment and capture method:** Chrome for Testing `159.0.8154.112` in a real non-headless window on Xvfb `:91`, with a task-specific `--user-data-dir`; interactions through X11 (`xdotool`), window pixels captured with `ctypes` `XGetImage` and Pillow. No Playwright, Puppeteer, CDP, headless capture, DOM or API injection. The Chrome and Xvfb processes started for capture were reaped afterwards.
- **Screenshots:** not committed to git; attached to the pull request and linked in the table below.

## Captures

| File | Side | Shows |
| --- | --- | --- |
| `before-execution.png` | Before (`099b462`) | Execution status: `Executor running`, `Pause processing`; no intake controls |
| `after-execution.png` | After (`d022298`) | Same Execution status with the new **Set intake hours** button below the status row |
| `before-settings-execution.png` | Before (`099b462`) | Settings › Execution: only the Executor and Execution environment blocks |
| `after-settings-execution-default.png` | After (`d022298`) | Settings › Execution: the new **Intake hours** block at the top, saved state — Scheduled intake off, “Current: always taking work” |
| `after-settings-scheduled.png` | After, unsaved draft (`d022298`) | The same block with Scheduled intake toggled on: Asia/Shanghai timezone and the weekly window editor showing three saved windows with weekday toggles and start/end time inputs |

## Metadata and PR attachments

| File | Dimensions | Bytes | SHA-256 | PR attachment |
| --- | --- | --- | --- | --- |
| `before-execution.png` | 1439 × 899 | 100755 | `84651ac1f506d2683b55060ab8bc28e3447ac55cb30ce0aa92a781876b0c6af9` | <https://github.com/user-attachments/assets/792b3e51-2699-47e2-9fa0-a311b7a3349a> |
| `after-execution.png` | 1439 × 899 | 91041 | `75dc584878cdb57b5883cee214bd59eb21d83758773411261543cb1ed49b4237` | <https://github.com/user-attachments/assets/2c6ad343-d8c9-48e8-9062-769c52847ede> |
| `before-settings-execution.png` | 1439 × 899 | 118542 | `c341ef9f6b7d17d7009a0cdc4f71aa1cc606e89c7745dad903e4b1bfc54410ff` | <https://github.com/user-attachments/assets/d1232784-dc37-4396-9cca-35d1ba51c20c> |
| `after-settings-execution-default.png` | 1439 × 899 | 106843 | `e3276556e16f0d0492b0d158aba311f1c756debb385b95008d2f6e38eea525f6` | <https://github.com/user-attachments/assets/820f8cd9-fb67-441f-acd1-edc17ce3539d> |
| `after-settings-scheduled.png` | 1439 × 899 | 117036 | `18f7bf1df2659e568128598cc39a731f895e499983a8ac37273547a17a0d6088` | <https://github.com/user-attachments/assets/5062a5cc-10d4-4361-8885-97318cd171b1> |

The local copies used for uploading live in the ticket work directory at `.task/capture/` (not in git).

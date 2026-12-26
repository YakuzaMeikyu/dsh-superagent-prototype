# Throughput alerts settings — Before / After captures

Real application captures of the SuperAgent panel in DeepSeek Harness 0.3.0-rc.4 showing the Settings page before and after this change.

- **Before baseline revision:** `f0e1676d79ca346e5abc524a676293880e3cbb2c` (`main` before this branch).
- **After changed revision:** `b4a8b16bd7c498f92d414d8f39824a8f26fc2ac1` (implementation commit; this README is added in the following docs commit, with the same code tree).
- **Scenario:** fresh isolated `superagent-evidence` profile, DSH Web panel at `127.0.0.1:3312`, browser locale `en`, light theme. Both sides open the SuperAgent panel and its Settings → Sources page the same way. After additionally opens Settings → Alerts, opens the Channel selector, selects the mounted WeChat ClawBot channel and saves with alerts enabled, then selects GitHub to show its target field.
- **Environment:** Chrome for Testing `159.0.8154.112` in a real non-headless window (`1600x1000`), Xvfb `:97`; `DSH_HOME=/tmp/alerts-evidence/dsh-home`; the Before profile links `node_modules/dsh-superagent` to the baseline checkout and the After profile links it to this branch's worktree; separate fresh state directories per side. The mounted `dsh-superagent-wechat` plugin is loaded so its channel appears, but setup is unconfigured in this isolated profile, so its bridge stays paused and no real WeChat message is sent. No secrets are exposed.
- **Capture method:** real Chrome window interactions through X11 (`xdotool`) and real window screen captures (`PIL.ImageGrab`); no Playwright, Puppeteer, or CDP.

## Captures

| File | Side | Shows |
| --- | --- | --- |
| `before-settings.png` | Before (`f0e1676`) | Settings page navigation: Sources, Eval, Execution, Prompts, Deployment; no Alerts group |
| `after-settings.png` | After (`b4a8b16`) | Same Settings page, now with the Alerts group between Execution and Prompts |
| `after-alerts.png` | After | Settings → Alerts defaults: disabled, 50 tokens/s, 1000 ms decode window, 1 consecutive step, 10 minute cooldown, no channel |
| `after-alerts-channels.png` | After | Channel selector options: No channel, GitHub, WeChat ClawBot (mounted channel) |
| `after-alerts-wechat-saved.png` | After | Alerts enabled with the mounted WeChat ClawBot channel and empty `{}` address, saved |
| `after-alerts-github.png` | After | GitHub channel selected, showing its `Target Issue or PR number` field |

The isolated profile has no setup yet, so saving a settings block reports that `dsh-superagent` is restarting; in a configured deployment an alerts save applies without that restart.

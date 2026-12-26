// @vitest-environment jsdom
// The throughput alerts settings block.
import { expect, it } from 'vitest'
import { zh } from '../src/client/locales.ts'
import { usePanel, mount, find, tab, click, type, text, field } from './fixtures/panel.tsx'
import { server } from './fixtures/panel-server.ts'

usePanel()
it('edits and saves throughput alert settings for a GitHub channel', async () => {
  await mount()
  await click(tab(zh['tab.settings']))
  await click(find(zh['settingsGroup.alerts'], '.dt-settings-link'))
  expect(text()).toContain(zh.alertsSettings)
  expect(field<HTMLInputElement>(zh.alertMinTokensPerSecond).value).toBe('50')
  expect(field<HTMLInputElement>(zh.alertMinDecodeMs).value).toBe('1000')
  expect(field<HTMLInputElement>(zh.alertConsecutiveSteps).value).toBe('1')
  expect(field<HTMLInputElement>(zh.alertCooldownMinutes).value).toBe('10')
  await click(find(zh.alertEnabled, '[role="switch"]'))
  await type(field<HTMLSelectElement>(zh.alertChannel), 'github')
  expect(field<HTMLInputElement>('目标 Issue 或 PR 编号').value).toBe('')
  await type(field<HTMLInputElement>('目标 Issue 或 PR 编号'), '42')
  await type(field<HTMLInputElement>(zh.alertCooldownMinutes), '15')
  await click(find(zh.save))
  expect(server.settings.alerts).toEqual({ enabled: true, minTokensPerSecond: 50, minDecodeMs: 1000, consecutiveSteps: 1,
    cooldownMinutes: 15, channel: { source: 'github', address: { number: '42' } } })
})

it('keeps a raw JSON address for a mounted channel without addressed fields and refuses invalid JSON before saving', async () => {
  await mount()
  await click(tab(zh['tab.settings']))
  await click(find(zh['settingsGroup.alerts'], '.dt-settings-link'))
  await click(find(zh.alertEnabled, '[role="switch"]'))
  await type(field<HTMLSelectElement>(zh.alertChannel), 'feishu')
  await type(field<HTMLTextAreaElement>(zh.alertAddress), '{"chatId":"oc_team","messageId":"om_1"}')
  await click(find(zh.save))
  expect(server.settings.alerts.channel).toEqual({ source: 'feishu', address: { chatId: 'oc_team', messageId: 'om_1' } })
  await type(field<HTMLTextAreaElement>(zh.alertAddress), 'not json')
  await click(find(zh.save))
  expect(server.settings.alerts.channel).toEqual({ source: 'feishu', address: { chatId: 'oc_team', messageId: 'om_1' } })
  expect(text()).toContain(zh.alertAddressInvalid)
})

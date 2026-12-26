/** Throughput alerts settings: threshold, consecutive low steps, cooldown, and the Channel notices go to. */
import { LIMITS } from '../limits.ts'
import type { SettingsView } from './api.ts'
import { InfoTip, Input, Switch } from './controls.tsx'
import { SaveBar } from './draft.tsx'
import { usePanel } from './provider.tsx'
import { ConfigHistory, Field, Fields, SourceField, numberOf, useBlockDraft, useSettings } from './settings-kit.tsx'
import { localized, type T } from './text.ts'

interface AlertDraft {
  enabled: boolean
  minTokensPerSecond: string
  minDecodeMs: string
  consecutiveSteps: string
  cooldownMinutes: string
  channel: string
  address: Record<string, string>
  addressText: string
}
function toBlock(draft: AlertDraft, channels: SettingsView['channels'], t: T) {
  const selected = channels.find(channel => channel.id === draft.channel)
  let address: Record<string, string>
  if (selected?.fields) address = draft.address
  else {
    let parsed: unknown = {}
    if (draft.addressText.trim()) {
      try { parsed = JSON.parse(draft.addressText) }
      catch { throw new Error(t('alertAddressInvalid')) }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || Object.values(parsed).some(value => !['string', 'number', 'boolean'].includes(typeof value))) {
      throw new Error(t('alertAddressInvalid'))
    }
    address = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value)]))
  }
  return {
    enabled: draft.enabled,
    minTokensPerSecond: numberOf(draft.minTokensPerSecond),
    minDecodeMs: numberOf(draft.minDecodeMs),
    consecutiveSteps: numberOf(draft.consecutiveSteps),
    cooldownMinutes: numberOf(draft.cooldownMinutes),
    channel: draft.channel ? { source: draft.channel, address } : null,
  }
}
export function AlertsSettings() {
  const { t } = usePanel()
  const { blocks, channels } = useSettings().settings
  const savedAlert = blocks.alerts.value
  const saved: AlertDraft = {
    enabled: savedAlert.enabled,
    minTokensPerSecond: String(savedAlert.minTokensPerSecond),
    minDecodeMs: String(savedAlert.minDecodeMs),
    consecutiveSteps: String(savedAlert.consecutiveSteps),
    cooldownMinutes: String(savedAlert.cooldownMinutes),
    channel: savedAlert.channel?.source ?? '',
    address: savedAlert.channel?.address ?? {},
    addressText: JSON.stringify(savedAlert.channel?.address ?? {}, null, 2),
  }
  const draft = useBlockDraft('alerts', saved, blocks.alerts.revision, value => toBlock(value, channels, t))
  const value = draft.value
  const edit = (next: Partial<AlertDraft>) => draft.edit({ ...value, ...next })
  const selected = channels.find(channel => channel.id === value.channel)
  const changeChannel = (source: string) => {
    const address = savedAlert.channel?.source === source ? savedAlert.channel.address : {}
    edit({ channel: source, address, addressText: JSON.stringify(address, null, 2) })
  }
  const setAddress = (key: string, next: string) => edit({ address: { ...value.address, [key]: next } })
  return <div className="dt-form">
    <form className="dt-form dt-block" onSubmit={event => { void draft.submit(event) }}>
      <Fields disabled={draft.busy}>
        <h2 className="dt-block-title">{t('alertsSettings')}<InfoTip text={t('alertsIntro')} /></h2>
        <div className="dt-switch-row">
          <div className="dt-field-head">{t('alertEnabled')}<InfoTip text={t('alertEnabledHint')} /></div>
          <Switch checked={value.enabled} onChange={enabled => edit({ enabled })} label={t('alertEnabled')} />
        </div>
        <Field label={t('alertMinTokensPerSecond')} hint={t('alertMinTokensPerSecondHint')}>
          <Input type="number" min={LIMITS.throughputMinTokensPerSecond.min} max={LIMITS.throughputMinTokensPerSecond.max} step="1"
            required value={value.minTokensPerSecond} onChange={event => edit({ minTokensPerSecond: event.target.value })} />
        </Field>
        <Field label={t('alertMinDecodeMs')} hint={t('alertMinDecodeMsHint')}>
          <Input type="number" min={LIMITS.throughputMinDecodeMs.min} max={LIMITS.throughputMinDecodeMs.max} step="100"
            required value={value.minDecodeMs} onChange={event => edit({ minDecodeMs: event.target.value })} />
        </Field>
        <Field label={t('alertConsecutiveSteps')} hint={t('alertConsecutiveStepsHint')}>
          <Input type="number" min={LIMITS.throughputConsecutiveSteps.min} max={LIMITS.throughputConsecutiveSteps.max} step="1"
            required value={value.consecutiveSteps} onChange={event => edit({ consecutiveSteps: event.target.value })} />
        </Field>
        <Field label={t('alertCooldownMinutes')} hint={t('alertCooldownMinutesHint')}>
          <Input type="number" min={LIMITS.throughputCooldownMinutes.min} max={LIMITS.throughputCooldownMinutes.max} step="1"
            required value={value.cooldownMinutes} onChange={event => edit({ cooldownMinutes: event.target.value })} />
        </Field>
        <Field label={t('alertChannel')} hint={t('alertChannelHint')}>
          <select className="dt-select" value={value.channel} onChange={event => changeChannel(event.target.value)}>
            <option value="">{t('alertChannelNone')}</option>
            {value.channel && !selected && <option value={value.channel}>{value.channel}</option>}
            {channels.map(channel => <option key={channel.id} value={channel.id}>{localized(t, channel.title)}</option>)}
          </select>
        </Field>
        {selected?.fields
          ? selected.fields.map(field => <SourceField key={field.key} field={field} value={value.address[field.key] ?? ''}
            saved={savedAlert.channel?.source === value.channel ? savedAlert.channel.address[field.key] ?? '' : ''} fact={undefined}
            labels={{}} onChange={next => setAddress(field.key, String(next ?? ''))} />)
          : <Field label={t('alertAddress')} hint={t('alertAddressHint')}>
            <textarea className="dt-textarea dt-mono" rows={3} spellCheck={false} placeholder="{}" value={value.addressText}
              onChange={event => edit({ addressText: event.target.value })} />
          </Field>}
      </Fields>
      <SaveBar {...draft} onDiscard={draft.discard} />
    </form>
    <ConfigHistory blocks={['alerts']} />
  </div>
}

/** Token pricing settings: currency symbol and off-peak/peak rates per million tokens for each provider/model route. */
import { Button, Icon, InfoTip, Input } from './controls.tsx'
import { SaveBar } from './draft.tsx'
import { usePanel } from './provider.tsx'
import { ConfigHistory, Field, Fields, numberOf, useBlockDraft, useSettings } from './settings-kit.tsx'

interface RateDraft { route: string; input: string; output: string; cacheRead: string; cacheWrite: string
  peakInput: string; peakOutput: string; peakCacheRead: string; peakCacheWrite: string }
interface PricingDraft { currency: string; rates: RateDraft[] }
const optionalNumber = (text: string): number | undefined => text.trim() ? Number(text) : undefined
function toBlock(draft: PricingDraft, invalid: string) {
  const rates: Record<string, Record<string, number | null | undefined>> = {}
  for (const row of draft.rates) {
    const route = row.route.trim()
    if (!route || !/^[^/\s]+\/\S+$/.test(route) || Object.hasOwn(rates, route)) throw new Error(invalid)
    const rate: Record<string, number | null | undefined> = {
      input: numberOf(row.input), output: numberOf(row.output), cacheRead: numberOf(row.cacheRead),
      cacheWrite: numberOf(row.cacheWrite),
    }
    for (const key of ['peakInput', 'peakOutput', 'peakCacheRead', 'peakCacheWrite'] as const) {
      const value = optionalNumber(row[key])
      if (value !== undefined) rate[key] = value
    }
    rates[route] = rate
  }
  return { currency: draft.currency, rates }
}
const blankRate: RateDraft = { route: '', input: '0', output: '0', cacheRead: '0', cacheWrite: '0',
  peakInput: '', peakOutput: '', peakCacheRead: '', peakCacheWrite: '' }
const rateDraft = (route: string, rate: { input: number; output: number; cacheRead: number; cacheWrite: number
  peakInput?: number | null; peakOutput?: number | null; peakCacheRead?: number | null; peakCacheWrite?: number | null }): RateDraft => ({
  route, input: String(rate.input), output: String(rate.output), cacheRead: String(rate.cacheRead), cacheWrite: String(rate.cacheWrite),
  peakInput: rate.peakInput == null ? '' : String(rate.peakInput), peakOutput: rate.peakOutput == null ? '' : String(rate.peakOutput),
  peakCacheRead: rate.peakCacheRead == null ? '' : String(rate.peakCacheRead),
  peakCacheWrite: rate.peakCacheWrite == null ? '' : String(rate.peakCacheWrite),
})
export function PricingSettings() {
  const { t } = usePanel()
  const { blocks } = useSettings().settings
  const savedBlock = blocks.pricing.value
  const saved: PricingDraft = {
    currency: savedBlock.currency,
    rates: Object.entries(savedBlock.rates).sort(([a], [b]) => a.localeCompare(b))
      .map(([route, rate]) => rateDraft(route, rate)),
  }
  const draft = useBlockDraft('pricing', saved, blocks.pricing.revision, value => toBlock(value, t('pricingRouteInvalid')))
  const value = draft.value
  const setRate = (index: number, next: Partial<RateDraft>) => draft.edit({ ...value,
    rates: value.rates.map((row, position) => position === index ? { ...row, ...next } : row) })
  const field = (index: number, row: RateDraft, key: keyof Omit<RateDraft, 'route'>, label: string) => <Input
    type="number" min={0} step="any" required={key !== 'peakInput' && key !== 'peakOutput' && key !== 'peakCacheRead'
      && key !== 'peakCacheWrite'} aria-label={label} placeholder={label} value={row[key]}
    onChange={event => setRate(index, { [key]: event.target.value })} />
  const segment = (index: number, row: RateDraft, period: 'off_peak' | 'peak') => {
    const keys = period === 'peak'
      ? ['peakInput', 'peakOutput', 'peakCacheRead', 'peakCacheWrite'] as const
      : ['input', 'output', 'cacheRead', 'cacheWrite'] as const
    const title = t(`pricePeriod.${period}`)
    return <div className="dt-pricing-period">
      <span className="dt-pricing-period-label">{title}</span>
      {field(index, row, keys[0], `${title} ${t('pricingInput')}`)}
      {field(index, row, keys[1], `${title} ${t('pricingOutput')}`)}
      {field(index, row, keys[2], `${title} ${t('pricingCacheRead')}`)}
      {field(index, row, keys[3], `${title} ${t('pricingCacheWrite')}`)}
    </div>
  }
  return <div className="dt-form">
    <form className="dt-form dt-block" onSubmit={event => { void draft.submit(event) }}>
      <Fields disabled={draft.busy}>
        <h2 className="dt-block-title">{t('pricingTitle')}<InfoTip text={t('pricingIntro')} /></h2>
        <Field label={t('pricingCurrency')} hint={t('pricingCurrencyHint')}>
          <Input className="dt-mono" value={value.currency} maxLength={16} spellCheck={false}
            onChange={event => draft.edit({ ...value, currency: event.target.value })} />
        </Field>
        <div className="dt-field">
          <div className="dt-subhead">
            <span className="dt-field-head">{t('pricingRates')}<InfoTip text={t('pricingScheduleHint')} />
              <span className="dt-count">{value.rates.length || ''}</span></span>
            <Button variant="ghost" size="sm" icon={<Icon name="plus" />}
              onClick={() => draft.edit({ ...value, rates: [...value.rates, blankRate] })}>{t('pricingAddRate')}</Button>
          </div>
          <ul className="dt-pricing-rates">
            {value.rates.map((row, index) => <li key={index} className="dt-pricing-rate">
              <div className="dt-pricing-route">
                <Input className="dt-mono" aria-label={t('pricingRoute')} placeholder={t('pricingRoute')} spellCheck={false}
                  value={row.route} onChange={event => setRate(index, { route: event.target.value })} />
                <Button variant="ghost" size="sm" icon={<Icon name="trash" />}
                  aria-label={t('pricingRemoveRate', { route: row.route || t('pricingRoute') })}
                  onClick={() => draft.edit({ ...value, rates: value.rates.filter((_, position) => position !== index) })} />
              </div>
              {segment(index, row, 'off_peak')}
              {segment(index, row, 'peak')}
            </li>)}
          </ul>
        </div>
      </Fields>
      <SaveBar {...draft} onDiscard={draft.discard} />
    </form>
    <ConfigHistory blocks={['pricing']} />
  </div>
}

/** Token pricing settings: the currency symbol and rate per million tokens for each provider/model route. */
import { Button, Icon, InfoTip, Input } from './controls.tsx'
import { SaveBar } from './draft.tsx'
import { usePanel } from './provider.tsx'
import { ConfigHistory, Field, Fields, numberOf, useBlockDraft, useSettings } from './settings-kit.tsx'

interface RateDraft { route: string; input: string; output: string; cacheRead: string; cacheWrite: string }
interface PricingDraft { currency: string; rates: RateDraft[] }
function toBlock(draft: PricingDraft, invalid: string) {
  const rates: Record<string, { input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null }> = {}
  for (const row of draft.rates) {
    const route = row.route.trim()
    if (!route || !/^[^/\s]+\/\S+$/.test(route) || Object.hasOwn(rates, route)) throw new Error(invalid)
    rates[route] = { input: numberOf(row.input), output: numberOf(row.output), cacheRead: numberOf(row.cacheRead),
      cacheWrite: numberOf(row.cacheWrite) }
  }
  return { currency: draft.currency, rates }
}
const blankRate: RateDraft = { route: '', input: '0', output: '0', cacheRead: '0', cacheWrite: '0' }
export function PricingSettings() {
  const { t } = usePanel()
  const { blocks } = useSettings().settings
  const savedBlock = blocks.pricing.value
  const saved: PricingDraft = {
    currency: savedBlock.currency,
    rates: Object.entries(savedBlock.rates).sort(([a], [b]) => a.localeCompare(b)).map(([route, rate]) => ({
      route, input: String(rate.input), output: String(rate.output), cacheRead: String(rate.cacheRead), cacheWrite: String(rate.cacheWrite) })),
  }
  const draft = useBlockDraft('pricing', saved, blocks.pricing.revision, value => toBlock(value, t('pricingRouteInvalid')))
  const value = draft.value
  const setRate = (index: number, next: Partial<RateDraft>) => draft.edit({ ...value,
    rates: value.rates.map((row, position) => position === index ? { ...row, ...next } : row) })
  const cell = (index: number, row: RateDraft, key: keyof Omit<RateDraft, 'route'>, label: string, mono = false) =>
    <Input className={mono ? 'dt-mono' : undefined} type="number" min={0} step="any" required aria-label={label}
      placeholder={label} value={row[key]} onChange={event => setRate(index, { [key]: event.target.value })} />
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
            <span className="dt-field-head">{t('pricingRates')}<InfoTip text={t('pricingRatesHint')} />
              <span className="dt-count">{value.rates.length || ''}</span></span>
            <Button variant="ghost" size="sm" icon={<Icon name="plus" />}
              onClick={() => draft.edit({ ...value, rates: [...value.rates, blankRate] })}>{t('pricingAddRate')}</Button>
          </div>
          {value.rates.length > 0 && <table className="dt-table dt-pricing-table">
            <thead><tr><th>{t('pricingRoute')}</th><th>{t('pricingInput')}</th><th>{t('pricingOutput')}</th>
              <th>{t('pricingCacheRead')}</th><th>{t('pricingCacheWrite')}</th><th /></tr></thead>
            <tbody>{value.rates.map((row, index) => <tr key={index}>
              <td><Input className="dt-mono" aria-label={t('pricingRoute')} placeholder={t('pricingRoute')} spellCheck={false}
                value={row.route} onChange={event => setRate(index, { route: event.target.value })} /></td>
              <td>{cell(index, row, 'input', t('pricingInput'), true)}</td>
              <td>{cell(index, row, 'output', t('pricingOutput'), true)}</td>
              <td>{cell(index, row, 'cacheRead', t('pricingCacheRead'), true)}</td>
              <td>{cell(index, row, 'cacheWrite', t('pricingCacheWrite'), true)}</td>
              <td><Button variant="ghost" size="sm" icon={<Icon name="trash" />}
                aria-label={t('pricingRemoveRate', { route: row.route || t('pricingRoute') })}
                onClick={() => draft.edit({ ...value, rates: value.rates.filter((_, position) => position !== index) })} /></td>
            </tr>)}</tbody>
          </table>}
        </div>
      </Fields>
      <SaveBar {...draft} onDiscard={draft.discard} />
    </form>
    <ConfigHistory blocks={['pricing']} />
  </div>
}

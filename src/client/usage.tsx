/** Ticket token and cost formatting shared by Ticket rows, totals and the Ticket page. */
import type { TicketUsageView, UsagePeriodView } from '../app/usage.ts'
import { usePanel } from './provider.tsx'
import type { T } from './text.ts'
import { Hint, KeyValues, Section } from './widgets.tsx'

export const formatTokens = (count: number): string => {
  if (count >= 1_000_000_000) return `${(count / 1_000_000_000).toFixed(count >= 10_000_000_000 ? 0 : 2)}B`
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 2)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(count >= 100_000 ? 0 : 1)}k`
  return String(count)
}
export const formatCost = (cost: number | undefined, currency: string): string | undefined => cost === undefined
  ? undefined : `${currency}${cost >= 1 ? cost.toFixed(2) : cost >= 0.01 ? cost.toFixed(3) : cost.toFixed(4)}`
/** Short row summary of one Ticket's tokens and cost, omitting cost when any route has no configured rate. */
export function usageSummary(t: T, usage: TicketUsageView): string {
  const tokens = `${formatTokens(usage.tokens.totalTokens)} tokens`
  const cost = formatCost(usage.cost, usage.currency)
  return cost ? `${tokens} · ${cost}` : `${tokens} · ${t('usageCostUnpriced')}`
}
/** Input, output, and cache buckets of a usage view, in the panel's words. */
export function usageBreakdown(t: T, usage: TicketUsageView): string {
  return t('usageTokenBreakdown', { input: formatTokens(usage.tokens.inputTokens), output: formatTokens(usage.tokens.outputTokens),
    cacheRead: formatTokens(usage.tokens.cacheReadTokens), cacheWrite: formatTokens(usage.tokens.cacheWriteTokens) })
}
function periodText(t: T, usage: TicketUsageView, period: UsagePeriodView): string {
  return `${formatTokens(period.tokens.totalTokens)} tokens · ${formatCost(period.cost, usage.currency) ?? t('usageCostUnpriced')}`
}
/** Peak and off-peak token and cost split of a usage view. */
export function periodBreakdown(t: T, usage: TicketUsageView): string {
  return t('usagePeriodBreakdown', { peak: periodText(t, usage, usage.periods.peak),
    offPeak: periodText(t, usage, usage.periods.off_peak) })
}
function usageTitle(t: T, usage: TicketUsageView): string {
  const rows = [usageBreakdown(t, usage), periodBreakdown(t, usage)]
  for (const route of usage.routes) {
    const cost = formatCost(route.cost, usage.currency)
    rows.push(`${route.route} · ${formatTokens(route.tokens.totalTokens)} tokens · ${cost ?? t('usageCostUnpriced')}`)
  }
  if (usage.unpriced.length) rows.push(t('usageUnpricedHint', { routes: usage.unpriced.join(t('listSeparator')) }))
  return rows.join('\n')
}
/** Inline token and cost marker for a Ticket row; renders nothing before any Session reported usage. */
export function UsageTag({ usage }: { usage?: TicketUsageView | undefined }) {
  const { t } = usePanel()
  if (!usage || usage.tokens.totalTokens <= 0) return null
  return <span className="dt-usage" title={usageTitle(t, usage)}>{usageSummary(t, usage)}</span>
}
/** Ticket page section with the token totals by bucket, billing period and route, and cost. */
export function UsageSection({ usage }: { usage?: TicketUsageView | undefined }) {
  const { t } = usePanel()
  if (!usage || usage.tokens.totalTokens <= 0) return null
  const cost = formatCost(usage.cost, usage.currency) ?? t('usageCostUnpriced')
  return <Section title={t('usageTitle')}>
    <KeyValues rows={[
      [t('usageTokensLabel'), `${formatTokens(usage.tokens.totalTokens)} tokens`],
      [t('usageInputLabel'), formatTokens(usage.tokens.inputTokens)],
      [t('usageOutputLabel'), formatTokens(usage.tokens.outputTokens)],
      [t('usageCacheReadLabel'), formatTokens(usage.tokens.cacheReadTokens)],
      [t('usageCacheWriteLabel'), formatTokens(usage.tokens.cacheWriteTokens)],
      [t('usagePeakLabel'), periodText(t, usage, usage.periods.peak)],
      [t('usageOffPeakLabel'), periodText(t, usage, usage.periods.off_peak)],
      [t('usageCostLabel'), cost],
    ]} />
    {usage.routes.length > 1 && <table className="dt-table">
      <thead><tr><th>{t('usageRouteLabel')}</th><th>{t('usageTokensLabel')}</th><th>{t('usageCostLabel')}</th></tr></thead>
      <tbody>{usage.routes.map(route => <tr key={route.route}>
        <td className="dt-mono">{route.route}</td>
        <td>{formatTokens(route.tokens.totalTokens)} tokens</td>
        <td>{formatCost(route.cost, usage.currency) ?? t('usageCostUnpriced')}</td>
      </tr>)}</tbody>
    </table>}
    {usage.unpriced.length > 0 && <Hint>{t('usageUnpricedHint', { routes: usage.unpriced.join(t('listSeparator')) })}</Hint>}
  </Section>
}

/** Summed token and cost totals for all Tickets with usage, or for the current Ticket list filter; renders nothing at zero. */
export function UsageTotals({ usage }: { usage?: TicketUsageView | undefined }) {
  const { t } = usePanel()
  if (!usage || usage.tokens.totalTokens <= 0) return null
  const cost = formatCost(usage.cost, usage.currency) ?? t('usageCostUnpriced')
  return <div className="dt-usage-totals">
    <div className="dt-stats">
      <span className="dt-stat"><span className="dt-stat-label">{t('usageTotalTokens')}</span><span
        className="dt-stat-value">{formatTokens(usage.tokens.totalTokens)} tokens</span></span>
      <span className="dt-stat"><span className="dt-stat-label">{t('usageTotalCost')}</span><span
        className="dt-stat-value">{cost}</span></span>
    </div>
    <Hint>{usageBreakdown(t, usage)}</Hint>
    <Hint>{periodBreakdown(t, usage)}</Hint>
    {usage.unpriced.length > 0 && <Hint>{t('usageUnpricedHint', { routes: usage.unpriced.join(t('listSeparator')) })}</Hint>}
  </div>
}

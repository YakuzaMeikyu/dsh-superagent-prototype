import { Button, Icon, InfoTip, Input, Pill, Switch } from './controls.tsx'
import { SaveBar } from './draft.tsx'
import { usePanel, usePanelData } from './provider.tsx'
import { ConfigHistory, Field, Fields, useBlockDraft, useSettings } from './settings-kit.tsx'
import { when } from './text.ts'
import { Hint } from './widgets.tsx'

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const
interface WindowDraft { days: number[]; allDay: boolean; start: string; end: string }
interface IntakeDraft { scheduled: boolean; timezone: string; windows: WindowDraft[]; holidays: string; autoHolidays: boolean
  holidayMode: 'closed' | 'open' }
const splitHolidays = (raw: string): string[] => raw.split(/[\s,，;；]+/).map(token => token.trim()).filter(Boolean)
const toBlock = (draft: IntakeDraft) => ({
  mode: draft.scheduled ? 'scheduled' as const : 'always' as const,
  timezone: draft.timezone,
  windows: draft.windows.map(window => ({ days: DAYS.filter(day => window.days.includes(day)), allDay: window.allDay,
    ...window.allDay ? {} : { start: window.start, end: window.end } })),
  holidays: splitHolidays(draft.holidays),
  autoHolidays: draft.autoHolidays,
  holidayMode: draft.holidayMode,
})
function timeZones(current: string): string[] {
  let supported: string[] = []
  try { supported = Intl.supportedValuesOf('timeZone') } catch { supported = [] }
  const zones = supported.length ? [...supported]
    : ['UTC', 'Asia/Shanghai', 'Asia/Tokyo', 'Europe/London', 'America/New_York', 'America/Los_Angeles']
  if (!zones.includes('Asia/Shanghai')) zones.unshift('Asia/Shanghai')
  if (!zones.includes('UTC')) zones.unshift('UTC')
  if (!zones.includes(current)) zones.unshift(current)
  return zones
}
export function intakeTime(at: string, timezone: string, lang: string): string {
  try {
    return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US', { timeZone: timezone, weekday: 'short', hour: '2-digit',
      minute: '2-digit', hourCycle: 'h23' }).format(new Date(at))
  } catch { return at }
}
export function IntakeSettings() {
  const { t, call } = usePanel()
  const { state, reload: reloadState } = usePanelData()
  const { settings: { blocks }, reload: reloadSettings } = useSettings()
  const savedIntake = blocks.intake.value
  const saved: IntakeDraft = { scheduled: savedIntake.mode === 'scheduled', timezone: savedIntake.timezone,
    windows: savedIntake.windows.map(window => ({ days: [...window.days], allDay: window.allDay,
      start: window.start ?? '09:00', end: window.end ?? '18:00' })),
    holidays: savedIntake.holidays.join('\n'), autoHolidays: savedIntake.autoHolidays, holidayMode: savedIntake.holidayMode }
  const draft = useBlockDraft('intake', saved, blocks.intake.revision, toBlock)
  const value = draft.value
  const edit = (next: Partial<IntakeDraft>) => draft.edit({ ...value, ...next })
  const changeWindow = (index: number, next: Partial<WindowDraft>) => edit({ windows: value.windows.map((window, position) =>
    position === index ? { ...window, ...next } : window) })
  const toggleDay = (index: number, day: number) => {
    const window = value.windows[index]!
    changeWindow(index, { days: window.days.includes(day) ? window.days.filter(item => item !== day) : [...window.days, day].sort((a, b) => a - b) })
  }
  const setScheduled = (scheduled: boolean) => edit(scheduled && !value.windows.length
    ? { scheduled, windows: [{ days: [...DAYS], allDay: false, start: '09:00', end: '18:00' }] } : { scheduled })
  const addWindow = () => edit({ windows: [...value.windows, { days: [...DAYS], allDay: false, start: '09:00', end: '18:00' }] })
  const removeWindow = (index: number) => edit({ windows: value.windows.filter((_, position) => position !== index) })
  const calendar = state?.intake.holidayCalendar
  const refreshHolidays = async () => {
    await call('POST intake/holidays/refresh', {})
    await Promise.all([reloadSettings(), reloadState()])
  }
  return <div className="dt-form">
    <form className="dt-form dt-block" onSubmit={event => { void draft.submit(event) }}>
      <Fields disabled={draft.busy}>
        <h2 className="dt-block-title">{t('intakeTitle')}<InfoTip text={t('intakeIntro')} /></h2>
        <div className="dt-switch-row">
          <div className="dt-field-head">{t('intakeScheduled')}<InfoTip text={t('intakeScheduledHint')} /></div>
          <Switch checked={value.scheduled} onChange={setScheduled} label={t('intakeScheduled')} />
        </div>
        <Hint>{value.scheduled ? t('intakeScheduledOnHint') : t('intakeAlwaysHint')}</Hint>
        {value.scheduled && <>
          <Field label={t('intakeTimezone')} hint={t('intakeTimezoneHint')}>
            <select className="dt-select" value={value.timezone} onChange={event => edit({ timezone: event.target.value })}>
              {timeZones(value.timezone).map(zone => <option key={zone} value={zone}>{zone}</option>)}
            </select>
          </Field>
          <div className="dt-field">
            <div className="dt-subhead">
              <span className="dt-field-head">{t('intakeWindows')}<InfoTip text={t('intakeWindowsHint')} /></span>
              <span className="dt-subhead-actions">
                <Button type="button" variant="ghost" size="sm" icon={<Icon name="plus" />} onClick={addWindow}>{t('intakeAddWindow')}</Button>
              </span>
            </div>
            {value.windows.length ? <ul className="dt-intake-windows">{value.windows.map((window, index) =>
              <li key={index} className="dt-intake-window">
                <span className="dt-intake-days">{DAYS.map(day => <Pill key={day} active={window.days.includes(day)}
                  onClick={() => toggleDay(index, day)}>{t(`intakeDay.${day}`)}</Pill>)}</span>
                <Pill active={window.allDay} onClick={() => changeWindow(index, { allDay: !window.allDay })}>{t('intakeAllDay')}</Pill>
                {window.allDay ? <span className="dt-hint">{t('intakeAllDayHint')}</span> : <>
                  <Input type="time" required aria-label={t('intakeWindowStart', { index: index + 1 })} value={window.start}
                    onChange={event => changeWindow(index, { start: event.target.value })} />
                  <span className="dt-intake-dash">–</span>
                  <Input type="time" required aria-label={t('intakeWindowEnd', { index: index + 1 })} value={window.end}
                    onChange={event => changeWindow(index, { end: event.target.value })} />
                </>}
                <Button type="button" variant="ghost" size="sm" icon={<Icon name="trash" />}
                  aria-label={t('intakeRemoveWindow', { index: index + 1 })} onClick={() => removeWindow(index)} />
              </li>)}</ul> : <Hint>{t('intakeNoWindows')}</Hint>}
            <Hint>{t('intakeWindowsHint')}</Hint>
          </div>
          <div className="dt-field">
            <div className="dt-subhead">
              <span className="dt-field-head">{t('intakeHolidays')}<InfoTip text={t('intakeHolidaysHint')} /></span>
              {value.autoHolidays && <span className="dt-subhead-actions">
                <Button type="button" variant="ghost" size="sm" icon={<Icon name="refresh" />}
                  onClick={() => { void refreshHolidays() }}>{t('intakeHolidayRefresh')}</Button>
              </span>}
            </div>
            <div className="dt-switch-row">
              <div className="dt-field-head">{t('intakeAutoHolidays')}<InfoTip text={t('intakeAutoHolidaysHint')} /></div>
              <Switch checked={value.autoHolidays} onChange={autoHolidays => edit({ autoHolidays })}
                label={t('intakeAutoHolidays')} />
            </div>
            {calendar && <Hint>{t('intakeHolidayCalendar', { count: calendar.dates.length, source: calendar.source,
              time: calendar.fetchedAt ? when(new Date(calendar.fetchedAt).toISOString(), t('lang')) : t('intakeHolidayNever') })}</Hint>}
            {calendar?.fallback && <Hint>{t('intakeHolidayFallback')}</Hint>}
            {calendar?.error && <p className="dt-error">{t('intakeHolidayCalendarError', { error: calendar.error })}</p>}
            <Field label={t('intakeHolidayMode')} hint={t('intakeHolidayModeHint')}>
              <select className="dt-select" value={value.holidayMode}
                onChange={event => edit({ holidayMode: event.target.value as IntakeDraft['holidayMode'] })}>
                <option value="closed">{t('intakeHolidayMode.closed')}</option>
                <option value="open">{t('intakeHolidayMode.open')}</option>
              </select>
            </Field>
            <span className="dt-field-head"><label htmlFor="dt-intake-holiday-dates">{t('intakeHolidayDates')}</label></span>
            <textarea id="dt-intake-holiday-dates" className="dt-textarea dt-mono" rows={3} spellCheck={false}
              value={value.holidays} placeholder={t('intakeHolidayDatesPlaceholder')}
              onChange={event => edit({ holidays: event.target.value })} />
            <Hint>{t('intakeHolidayDatesHint')}</Hint>
          </div>
        </>}
      </Fields>
      <SaveBar {...draft} onDiscard={draft.discard} />
    </form>
    <ConfigHistory blocks={['intake']} />
  </div>
}

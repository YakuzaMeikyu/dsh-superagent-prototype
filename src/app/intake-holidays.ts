import { fallbackCnHolidayCalendar, type CnHolidayCalendar } from '../cn-holidays.ts'
import { KV } from '../kv.ts'
import type { Store } from './store.ts'

export function readIntakeCalendar(store: Pick<Store, 'get'>): CnHolidayCalendar {
  return store.get(KV.intake.holidays) ?? fallbackCnHolidayCalendar('中国法定节假日尚未同步，当前使用内置回退列表')
}

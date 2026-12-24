import 'server-only'

import {
  IMPORT_ROWS_PER_DAY,
  RECURRING_ROWS_PER_DAY,
  WRITE_ROWS_PER_DAY,
} from '@/lib/daily-limits'
import { getRepository } from '@/lib/db'

const DAY_MS = 24 * 60 * 60 * 1000
const SHARES = {
  write: WRITE_ROWS_PER_DAY,
  import: IMPORT_ROWS_PER_DAY,
  recurring: RECURRING_ROWS_PER_DAY,
}

const dayStart = () => Math.floor(Date.now() / DAY_MS) * DAY_MS

/** Counts rows in a share of the day that all addresses have together. */
export function reserveRows(
  share: keyof typeof SHARES,
  rows: number,
): Promise<boolean> {
  return getRepository().reserveDaily('daily-rows', share, {
    dayStart: dayStart(),
    amount: rows,
    max: SHARES[share],
  })
}

/** Counts one use in the day of one address. */
export function reserveUse(
  scope: string,
  clientKey: string,
  max: number,
): Promise<boolean> {
  return getRepository().reserveDaily(scope, clientKey, {
    dayStart: dayStart(),
    amount: 1,
    max,
  })
}

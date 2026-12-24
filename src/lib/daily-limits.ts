// How much may be saved in a UTC day. Turso's free plan writes 10 million rows
// a month, and the site stops when they are used up. The shares of all
// addresses together add up to 250,000 rows a day, under 8 million a month.
// Shared by the browser and the API, so nothing heavy is imported here.

/** Expenses one address may save, edit or delete in a day. */
export const SAVES_PER_DAY = 50
/** Changes to groups themselves (name, people, PIN, tags, deleting). */
export const GROUP_EDITS_PER_DAY = 50
/** What one address may start in an hour. */
export const GROUPS_PER_HOUR = 5
export const IMPORTS_PER_HOUR = 3

/** Rows a day all addresses together may write by saving and changing. */
export const WRITE_ROWS_PER_DAY = 100_000
export const IMPORT_ROWS_PER_DAY = 100_000
/** Rows a day for the copies of repeating expenses. */
export const RECURRING_ROWS_PER_DAY = 50_000

/** What the API answers as the message; the browser shows it translated. */
export const DATABASE_LIMIT = 'dailyDatabaseLimit'
export const SAVE_LIMIT = 'dailySaveLimit'
export const GROUP_EDIT_LIMIT = 'dailyGroupEditLimit'
export const HOURLY_LIMIT = 'hourlyLimit'
export const IMPORT_LIMIT = 'dailyImportLimit'

const says = (error: unknown, message: string) =>
  error instanceof Error && error.message === message

export const isSaveLimitAnswer = (error: unknown) => says(error, SAVE_LIMIT)
export const isGroupEditLimitAnswer = (error: unknown) =>
  says(error, GROUP_EDIT_LIMIT)
export const isHourlyLimitAnswer = (error: unknown) => says(error, HOURLY_LIMIT)
export const isImportLimitAnswer = (error: unknown) => says(error, IMPORT_LIMIT)

/** Saving works again after the next 00:00 UTC. */
export function isDailyLimitAnswer(error: unknown): boolean {
  return (
    says(error, DATABASE_LIMIT) ||
    isSaveLimitAnswer(error) ||
    isGroupEditLimitAnswer(error)
  )
}

/** When the limits start again: the next 00:00 UTC. */
export function nextDailyReset(now = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  )
}

type ExpenseSize = {
  paidBy?: unknown[]
  paidFor: unknown[]
  tags?: unknown[]
  documents?: unknown[]
}

/** About the rows an expense is stored in, index entries included. */
export function expenseRows(expense: ExpenseSize): number {
  return (
    5 +
    2 * (expense.paidBy?.length ?? 1) +
    2 * expense.paidFor.length +
    3 * (expense.tags?.length ?? 0) +
    3 * (expense.documents?.length ?? 0)
  )
}

/** Around every write: the group, the activity, the counters, the balances. */
export const writeRows = (people: number) => 14 + 4 * people

/** Rows of saving an expense; an edit also removes the old shares. */
export const saveRows = (expense: ExpenseSize, people: number) =>
  writeRows(people) + expenseRows(expense)

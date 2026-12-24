/**
 * @jest-environment node
 */
import { createGroupFromImport, ImportLimitError } from '@/lib/api'
import {
  DATABASE_LIMIT,
  IMPORT_ROWS_PER_DAY,
  SAVE_LIMIT,
  SAVES_PER_DAY,
  WRITE_ROWS_PER_DAY,
} from '@/lib/daily-limits'
import { reserveRows } from '@/lib/daily-quota'
import { setRepositoryForTests } from '@/lib/db'
import { createMemoryRepository } from '@/lib/db/memory'
import { assertGroupEditLimit, assertSaveLimit } from '@/lib/group-access'
import { groupImportSchema } from '@/lib/schemas'

jest.mock('nanoid', () => {
  let n = 0
  return { nanoid: () => `dl${String(++n).padStart(19, '0')}` }
})
let mockAddress = ''
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': mockAddress }),
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}))

describe('daily limits', () => {
  beforeEach(() => {
    setRepositoryForTests(createMemoryRepository())
    mockAddress = '203.0.113.1'
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    setRepositoryForTests(null)
    jest.restoreAllMocks()
  })

  it('stop the saves of one address, until the next UTC day', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 24, 23, 59))
    for (let i = 0; i < SAVES_PER_DAY; i++) await assertSaveLimit(30)
    await expect(assertSaveLimit(30)).rejects.toThrow(SAVE_LIMIT)
    // Changing a group has a count of its own, and so has another address.
    await assertGroupEditLimit(30)
    mockAddress = '203.0.113.2'
    await assertSaveLimit(30)

    mockAddress = '203.0.113.1'
    jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 25, 0, 0))
    await assertSaveLimit(30)
  })

  it('stop everyone when the rows of the day are used up', async () => {
    expect(await reserveRows('write', WRITE_ROWS_PER_DAY - 40)).toBe(true)
    await assertSaveLimit(30)
    await expect(assertSaveLimit(30)).rejects.toThrow(DATABASE_LIMIT)
    // A smaller one still fits, and imports have a share of their own.
    await assertSaveLimit(10)
    expect(await reserveRows('import', 100)).toBe(true)
  })

  it('refuse an import that does not fit', async () => {
    const file = groupImportSchema.parse({
      name: 'Trip',
      currency: '€',
      participants: [{ id: 'a', name: 'Ada' }],
      expenses: [],
    })
    await createGroupFromImport(file, async () => true)
    await reserveRows('import', IMPORT_ROWS_PER_DAY - 30)
    await expect(
      createGroupFromImport(file, async () => true),
    ).rejects.toBeInstanceOf(ImportLimitError)
  })
})

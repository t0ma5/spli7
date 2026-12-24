/**
 * @jest-environment node
 */
import { setRepositoryForTests } from '@/lib/db'
import { createMemoryRepository } from '@/lib/db/memory'
import {
  acceptPin,
  beginPinAttempt,
  forgetPinAttempts,
} from '@/lib/group-access'

jest.mock('nanoid', () => ({ nanoid: () => 'x'.repeat(21) }))
let mockAddress = ''
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': mockAddress }),
  cookies: async () => ({ get: () => undefined, set: () => {} }),
}))

const allowed = (address: string) => {
  mockAddress = address
  return beginPinAttempt('group').then(
    () => true,
    () => false,
  )
}

describe('wrong PINs', () => {
  beforeEach(() => setRepositoryForTests(createMemoryRepository()))
  afterEach(() => setRepositoryForTests(null))

  it('lock an address after 5, for that address only', async () => {
    for (let i = 0; i < 5; i++) expect(await allowed('203.0.113.1')).toBe(true)
    expect(await allowed('203.0.113.1')).toBe(false)
    expect(await allowed('203.0.113.2')).toBe(true)
  })

  it('lock the group after 10, whatever the addresses', async () => {
    for (let i = 0; i < 10; i++)
      expect(await allowed(`203.0.113.${i}`)).toBe(true)
    expect(await allowed('198.51.100.1')).toBe(false)
    // Someone already in confirms the PIN and sets a new one.
    mockAddress = '198.51.100.2'
    await beginPinAttempt('group', true)
    await forgetPinAttempts('group')
    expect(await allowed('198.51.100.1')).toBe(true)
  })

  it('are the only ones that count', async () => {
    for (let i = 0; i < 30; i++) {
      expect(await allowed(`203.0.113.${i}`)).toBe(true)
      await acceptPin('group')
    }
  })

  it('of a locked address do not lock the group for others', async () => {
    for (let i = 0; i < 300; i++) await allowed('203.0.113.1')
    expect(await allowed('203.0.113.2')).toBe(true)
  })
})

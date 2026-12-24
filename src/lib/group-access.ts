import 'server-only'

import { getGroupIncludingDeleted } from '@/lib/api'
import { addressForLimits } from '@/lib/client-address'
import {
  DATABASE_LIMIT,
  GROUP_EDIT_LIMIT,
  GROUP_EDITS_PER_DAY,
  HOURLY_LIMIT,
  SAVE_LIMIT,
  SAVES_PER_DAY,
} from '@/lib/daily-limits'
import { reserveRows, reserveUse } from '@/lib/daily-quota'
import { getRepository } from '@/lib/db'
import {
  issueUnlockToken,
  pinCookieName,
  UNLOCK_MAX_AGE_SECONDS,
  verifyUnlockToken,
} from '@/lib/group-access-token'
import { PIN_GROUP_LOCKED } from '@/lib/pin-attempt'
import { TRPCError } from '@trpc/server'
import { cookies, headers } from 'next/headers'

// Per address and group: 5 wrong PINs, then an hour's wait.
const PIN_WINDOW_MS = 60 * 60 * 1000
const PIN_MAX_FAILURES = 5
const PIN_LOCK_MS = 60 * 60 * 1000

export async function readUnlockCookie(
  groupId: string,
): Promise<string | undefined> {
  const jar = await cookies()
  return jar.get(pinCookieName(groupId))?.value
}

export async function isGroupUnlocked(
  groupId: string,
  pinHash?: string | null,
): Promise<boolean> {
  const token = await readUnlockCookie(groupId)
  if (!token) return false
  const hash =
    pinHash === undefined
      ? (await getRepository().getMeta(groupId))?.pinHash
      : pinHash
  if (!hash) return false
  return verifyUnlockToken(groupId, token, hash)
}

export async function groupRequiresPin(groupId: string): Promise<boolean> {
  const group = await getGroupIncludingDeleted(groupId)
  return Boolean(group?.hasPin)
}

export async function assertGroupUnlocked(groupId: string) {
  const group = await getGroupIncludingDeleted(groupId)
  if (!group) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' })
  }
  if (!group.hasPin) return
  if (await isGroupUnlocked(groupId)) return
  throw new TRPCError({
    code: 'UNAUTHORIZED',
    message: 'PIN required',
  })
}

/**
 * May this request see the group's photos? The rule of the photo route: the
 * group exists, is not deleted, and has no PIN or is unlocked here.
 */
export async function canReadGroup(groupId: string): Promise<boolean> {
  const group = await getRepository().getMeta(groupId)
  if (!group || group.deletedAt) return false
  return !group.pinHash || (await isGroupUnlocked(groupId, group.pinHash))
}

export async function setUnlockCookie(groupId: string) {
  const group = await getRepository().getMeta(groupId)
  if (!group?.pinHash) return
  const token = await issueUnlockToken(groupId, group.pinHash)
  const jar = await cookies()
  jar.set(pinCookieName(groupId), token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: UNLOCK_MAX_AGE_SECONDS,
  })
}

export async function clientKeyFromRequest(): Promise<string> {
  const h = await headers()
  const ip =
    h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    h.get('x-real-ip') ||
    h.get('cf-connecting-ip') ||
    'unknown'
  const data = new TextEncoder().encode(addressForLimits(ip))
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

// Across all addresses, because an attacker can use many: 10 wrong PINs in a
// day. Right ones are taken back, see acceptPin. The cost is that someone with
// the link can keep new devices out for a day. Devices already unlocked are not
// affected, and setting a new PIN on one of them lifts the lock.
const PIN_GROUP_KEY = '*'
const PIN_GROUP_WINDOW_MS = 24 * 60 * 60 * 1000
const PIN_GROUP_MAX_ATTEMPTS = 10
const PIN_GROUP_LOCK_MS = 24 * 60 * 60 * 1000

/**
 * Counts a try before the PIN is checked. A `member` is already in the group
 * and only confirms the PIN to change it: the limit of the address is enough,
 * and a lock of the group must not keep them from setting a new PIN.
 */
export async function beginPinAttempt(groupId: string, member = false) {
  const clientKey = await clientKeyFromRequest()
  const now = Date.now()
  const refuse = (message: string) => {
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message })
  }
  // The address first: one that is locked no longer counts for the group.
  const state = await getRepository().reservePinAttempt(
    groupId,
    clientKey,
    now,
    {
      windowMs: PIN_WINDOW_MS,
      maxFailures: PIN_MAX_FAILURES,
      lockMs: PIN_LOCK_MS,
    },
  )
  if (state.failCount > PIN_MAX_FAILURES)
    refuse('Too many PIN attempts. Try again later.')
  if (member) return
  const groupState = await getRepository().reservePinAttempt(
    groupId,
    PIN_GROUP_KEY,
    now,
    {
      windowMs: PIN_GROUP_WINDOW_MS,
      maxFailures: PIN_GROUP_MAX_ATTEMPTS,
      lockMs: PIN_GROUP_LOCK_MS,
    },
  )
  if (groupState.failCount > PIN_GROUP_MAX_ATTEMPTS) refuse(PIN_GROUP_LOCKED)
}

/**
 * Per-address limit for anonymous writes that need no group (create, import).
 * Reuses the PIN attempt table with a scope name in place of a group id.
 */
export async function assertRateLimit(
  scope: 'create-group' | 'import-group' | 'upload-document',
  limits: { windowMs: number; maxRequests: number },
) {
  // Answers with HOURLY_LIMIT, which the browser shows translated.
  const clientKey = await clientKeyFromRequest()
  const state = await getRepository().reservePinAttempt(
    `rate-limit-${scope}`,
    clientKey,
    Date.now(),
    {
      windowMs: limits.windowMs,
      maxFailures: limits.maxRequests,
      lockMs: limits.windowMs,
    },
  )
  if (state.failCount > limits.maxRequests) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: HOURLY_LIMIT,
    })
  }
}

/**
 * Limits for a UTC day: one per address, and one for the rows all addresses
 * write together. Call them after the group's PIN was checked.
 */
async function assertDailyLimit(
  scope: string,
  max: number,
  rows: number,
  message: string,
) {
  // The address first: one that is refused uses up nothing of the others.
  if (!(await reserveUse(scope, await clientKeyFromRequest(), max))) {
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message })
  }
  await assertRowsLeft(rows)
}

/** For writes that only have an hourly limit per address. */
export async function assertRowsLeft(rows: number) {
  if (await reserveRows('write', rows)) return
  console.error('daily share of rows used up')
  throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: DATABASE_LIMIT })
}

/** For saving, editing and deleting expenses. */
export const assertSaveLimit = (rows: number) =>
  assertDailyLimit('daily-saves', SAVES_PER_DAY, rows, SAVE_LIMIT)

/** For changes to the group itself, its tags included. */
export const assertGroupEditLimit = (rows: number) =>
  assertDailyLimit(
    'daily-group-edits',
    GROUP_EDITS_PER_DAY,
    rows,
    GROUP_EDIT_LIMIT,
  )

export async function countPeople(groupId: string): Promise<number> {
  return (await getRepository().getMeta(groupId))?.participants.length ?? 0
}

/** The PIN was right: this try does not count against the group. */
export async function acceptPin(groupId: string) {
  await clearPinFailures(groupId)
  await getRepository().releasePinAttempt(
    groupId,
    PIN_GROUP_KEY,
    PIN_GROUP_MAX_ATTEMPTS,
  )
}

/** The group has another PIN or none now: guesses at the old one are void. */
export async function forgetPinAttempts(groupId: string) {
  await clearPinFailures(groupId)
  await getRepository().putPinAttempt(groupId, PIN_GROUP_KEY, {
    failCount: 0,
    windowStart: Date.now(),
    lockedUntil: null,
  })
}

async function clearPinFailures(groupId: string) {
  const clientKey = await clientKeyFromRequest()
  await getRepository().putPinAttempt(groupId, clientKey, {
    failCount: 0,
    windowStart: Date.now(),
    lockedUntil: null,
  })
}

export async function assertExportAccess(req: Request, groupId: string) {
  const group = await getRepository().getMeta(groupId)
  if (!group) return false
  if (!group.pinHash) return true
  const cookieHeader = req.headers.get('cookie') ?? ''
  const match = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${pinCookieName(groupId)}=`))
  const token = match?.slice(`${pinCookieName(groupId)}=`.length)
  if (!token || !group.pinHash) return false
  return verifyUnlockToken(groupId, decodeURIComponent(token), group.pinHash)
}

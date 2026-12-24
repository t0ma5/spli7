import {
  createGroupFromImport,
  createGroupFromSplitwiseCsv,
  createGroupFromTricountCsv,
  ImportLimitError,
} from '@/lib/api'
import { IMPORTS_PER_HOUR } from '@/lib/daily-limits'
import { assertRateLimit, canReadGroup } from '@/lib/group-access'
import { groupImportSchema } from '@/lib/schemas'
import { looksLikeSplitwiseCsv } from '@/lib/splitwise-import'
import { looksLikeTricountCsv } from '@/lib/tricount-detect'
import { baseProcedure } from '@/trpc/init'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

// Imports write up to thousands of rows each.
const HOURLY = { windowMs: 60 * 60 * 1000, maxRequests: IMPORTS_PER_HOUR }

/**
 * What is wrong with the file, as our own checks say it. Database and network
 * errors have classes of their own; their text is for the log only.
 */
function importError(error: unknown, fallback: string) {
  if (error instanceof ImportLimitError)
    return new TRPCError({
      code: 'SERVICE_UNAVAILABLE',
      message: error.message,
    })
  const ours = error instanceof Error && error.name === 'Error'
  if (!ours) console.error('import failed', error)
  return new TRPCError({
    code: 'BAD_REQUEST',
    message: ours ? error.message : fallback,
  })
}

export const importGroupProcedure = baseProcedure
  .input(
    z.object({
      groupImportValues: groupImportSchema,
    }),
  )
  .mutation(async ({ input: { groupImportValues } }) => {
    await assertRateLimit('import-group', HOURLY)
    try {
      const group = await createGroupFromImport(groupImportValues, canReadGroup)
      return { groupId: group.id, groupName: group.name }
    } catch (error) {
      throw importError(error, 'Failed to import group')
    }
  })

export const importTricountProcedure = baseProcedure
  .input(
    z.object({
      csvText: z.string().min(1).max(1_000_000),
      targetCurrencyCode: z.string().length(3).optional(),
    }),
  )
  .mutation(async ({ input: { csvText, targetCurrencyCode } }) => {
    await assertRateLimit('import-group', HOURLY)
    try {
      if (!looksLikeTricountCsv(csvText)) {
        throw new Error('Invalid Tricount CSV format')
      }
      const group = await createGroupFromTricountCsv(
        csvText,
        targetCurrencyCode,
      )
      return { groupId: group.id, groupName: group.name }
    } catch (error) {
      throw importError(error, 'Failed to import Tricount group')
    }
  })

export const importSplitwiseProcedure = baseProcedure
  .input(
    z.object({
      csvText: z.string().min(1).max(1_000_000),
    }),
  )
  .mutation(async ({ input: { csvText } }) => {
    await assertRateLimit('import-group', HOURLY)
    try {
      if (!looksLikeSplitwiseCsv(csvText)) {
        throw new Error('Invalid Splitwise CSV format')
      }
      const group = await createGroupFromSplitwiseCsv(csvText)
      return { groupId: group.id, groupName: group.name }
    } catch (error) {
      throw importError(error, 'Failed to import Splitwise group')
    }
  })

import { deleteExpense } from '@/lib/api'
import { writeRows } from '@/lib/daily-limits'
import {
  assertGroupUnlocked,
  assertSaveLimit,
  countPeople,
} from '@/lib/group-access'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const deleteGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      expenseId: z.string().min(1).max(64),
      groupId: z.string().min(1).max(64),
      participantId: z.string().max(64).optional(),
    }),
  )
  .mutation(async ({ input: { expenseId, groupId, participantId } }) => {
    await assertGroupUnlocked(groupId)
    await assertSaveLimit(writeRows(await countPeople(groupId)))
    await deleteExpense(groupId, expenseId, participantId)
    return {}
  })

import { checkReadiness } from '@/lib/health'

export const runtime = 'nodejs'

// Readiness: Can the app serve requests? (includes all external dependencies)
export async function GET() {
  return checkReadiness()
}

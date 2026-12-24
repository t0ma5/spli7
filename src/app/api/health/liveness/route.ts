import { checkLiveness } from '@/lib/health'

// Liveness: Is the app itself healthy? (no external dependencies)
export async function GET() {
  return checkLiveness()
}

import type { VerificationAtCapture } from '../src/chief-briefing.js'

const reasons = {
  tracker: 'Unavailable · Task tracker could not be read',
  closure: 'Unavailable · Closed in the tracker without an Astra closure record',
}

export function verificationLabel({ state, reason }: VerificationAtCapture) {
  if (state === 'unavailable' && reason && Object.hasOwn(reasons, reason)) return reasons[reason]
  return {
    unavailable: 'Unavailable',
    unverified: 'Open work unverified',
    passed: 'Matching check passed',
    failed: 'Matching check failed',
    closed: 'Closure recorded at the receipt revision',
  }[state]
}

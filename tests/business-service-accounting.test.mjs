import test from 'node:test'
import assert from 'node:assert/strict'
import { teacherModuleLoader } from './helpers/loadTeacherModule.mjs'

const { serviceAccounting: account, servicePayoutEligibility: payout, serviceCommissionMinor, hryvniasToMinor, SERVICE_COMMISSION_BPS } = teacherModuleLoader()('src/lib/business/serviceAccounting.ts')
const order = (rate = 1500) => ({ grossMinor: 100000, commissionBps: rate, refundedMinor: 0, sellerPaidMinor: 0, providerCostsMinor: null })
const request = (kind = 'lesson') => ({ kind, accounting: order(kind === 'ticket' ? 500 : 1500), paymentConfirmed: true, refundPending: false, disputed: false, cancelled: false, providerApproved: true, recipientVerified: true, lessonConfirmedByStudent: true, lessonEndsAt: 100, organizerAdvanceRefundTermsApproved: true, availableMinor: 100000, now: 101 })

test('seller keeps 85% or 95%; all provider expenses belong to Xelay', () => {
  for (const [kind, expected] of [['lesson', 85000], ['ticket', 95000]]) {
    const result = account({ ...order(SERVICE_COMMISSION_BPS[kind]), providerCostsMinor: 2400 })
    assert.equal(result.sellerEntitlementMinor, expected)
    assert.equal(result.platformNetMinor, 100000 - expected - 2400)
    assert.equal(result.sellerEntitlementMinor + result.platformNetMinor + result.providerCostsMinor, result.retainedMinor)
  }
  assert.equal(account(order()).platformNetMinor, null, 'unknown provider costs are not zero')
  assert.equal(account({ ...order(500), providerCostsMinor: 6000 }).platformNetMinor, -1000)
})

test('money uses exact minor units; invalid or hidden fractional amounts fail', () => {
  assert.equal(hryvniasToMinor(19.99), 1999)
  assert.equal(serviceCommissionMinor(10, 1500), 2)
  assert.equal(serviceCommissionMinor(Number.MAX_SAFE_INTEGER, 10000), Number.MAX_SAFE_INTEGER)
  for (const value of [-1, NaN, Infinity, 1.001]) assert.throws(() => hryvniasToMinor(value))
  for (const value of [-1, 10001, 1.1, NaN]) assert.throws(() => serviceCommissionMinor(100, value))
  assert.throws(() => account({ ...order(), refundedMinor: 100001 }))
  assert.throws(() => account({ ...order(), providerCostsMinor: -1 }))
})

test('cumulative refunds reverse commission exactly and expose recovery after an early payout', () => {
  const original = { ...order(500), grossMinor: 101, sellerPaidMinor: 96, providerCostsMinor: 3 }
  const partial = account({ ...original, refundedMinor: 51 })
  assert.equal(partial.commissionMinor, 3)
  assert.equal(partial.sellerEntitlementMinor, 47)
  assert.equal(partial.sellerRecoveryMinor, 49)
  assert.equal(partial.sellerDueMinor, 0)
  const full = account({ ...original, refundedMinor: 101 })
  assert.equal(full.commissionMinor, 0)
  assert.equal(full.reversedCommissionMinor, 5)
  assert.equal(full.sellerRecoveryMinor, 96)
  assert.equal(full.platformNetMinor, -3)
  assert.equal(account({ ...order(), grossMinor: 0 }).commissionMinor, 0)
})

test('payment, provider approval, recipient, dispute and refund are separate release gates', () => {
  for (const [patch, reason] of [
    [{ paymentConfirmed: false }, 'payment_unconfirmed'], [{ refundPending: true }, 'refund_pending'],
    [{ disputed: true }, 'disputed'], [{ cancelled: true }, 'cancelled'],
    [{ providerApproved: false }, 'provider_not_ready'], [{ recipientVerified: false }, 'recipient_unverified'],
    [{ availableMinor: 84999 }, 'funds_unavailable'],
  ]) {
    const result = payout({ ...request(), ...patch })
    assert.equal(result.amountMinor, 0)
    assert.equal(result.blockedBy, reason)
  }
  assert.equal(payout(request()).amountMinor, 85000)
  assert.throws(() => payout({ ...request(), refundPending: undefined }))
  assert.throws(() => payout({ ...request(), providerApproved: 'true' }))
})

test('tutor marking a lesson complete alone never releases its payout', () => {
  assert.equal(payout({ ...request(), lessonConfirmedByStudent: false }).blockedBy, 'lesson_unconfirmed')
  assert.equal(payout({ ...request(), lessonEndsAt: 102 }).blockedBy, 'lesson_not_ended')
  assert.equal(payout({ ...request(), lessonEndsAt: NaN }).blockedBy, 'lesson_not_ended')
  assert.equal(payout({ ...request(), accounting: { ...order(), sellerPaidMinor: 85000 } }).blockedBy, 'already_settled')
})

test('organizer advance requires agreed refunds; it does not wait for the event to finish', () => {
  assert.equal(payout({ ...request('ticket'), organizerAdvanceRefundTermsApproved: false }).blockedBy, 'event_refund_terms_pending')
  assert.equal(payout({ ...request('ticket'), lessonConfirmedByStudent: false, lessonEndsAt: 999999 }).amountMinor, 95000)
})

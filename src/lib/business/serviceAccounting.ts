/** Monetary calculations only. Inputs must come from verified server records;
 * a calculation is neither proof of payment nor authorization to send money. */
export type ServiceKind = 'lesson' | 'ticket'
export const SERVICE_COMMISSION_BPS: Readonly<Record<ServiceKind, number>> = Object.freeze({ lesson: 1500, ticket: 500 })
export const SERVICE_ACCOUNTING_VERSION = 'services-2026-12-03'

function money(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid monetary amount')
  return value
}

export function serviceCommissionMinor(grossMinor: number, commissionBps: number): number {
  money(grossMinor)
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10000) throw new Error('Invalid commission rate')
  // Round once in minor units, without a floating-point intermediate product.
  return Number((BigInt(grossMinor) * BigInt(commissionBps) + 5000n) / 10000n)
}

export function hryvniasToMinor(value: number): number {
  const minor = Math.round(value * 100)
  if (!Number.isFinite(value) || Math.abs(value * 100 - minor) > 0.000001) throw new Error('Amount must have at most two decimal places')
  return money(minor)
}

export interface ServiceAccountingInput {
  grossMinor: number
  /** Snapshot from this order; do not reprice historical orders using a current tariff. */
  commissionBps: number
  /** Cumulative confirmed refunds, never an unconfirmed refund request. */
  refundedMinor: number
  /** Confirmed payouts less confirmed recoveries; an outgoing request is not paid. */
  sellerPaidMinor: number
  /** Actual total acquiring, refund and payout fees borne by Xelay. Unknown is null. */
  providerCostsMinor: number | null
}

export function serviceAccounting(input: ServiceAccountingInput) {
  const grossMinor = money(input.grossMinor), refundedMinor = money(input.refundedMinor)
  const sellerPaidMinor = money(input.sellerPaidMinor)
  if (refundedMinor > grossMinor || sellerPaidMinor > grossMinor) throw new Error('Amount exceeds original order')
  if (input.providerCostsMinor !== null) money(input.providerCostsMinor)
  const originalCommissionMinor = serviceCommissionMinor(grossMinor, input.commissionBps)
  const retainedMinor = grossMinor - refundedMinor
  // Recalculate from the cumulative refund. Splitting a refund into several
  // notifications cannot create or destroy cents of commission.
  const commissionMinor = serviceCommissionMinor(retainedMinor, input.commissionBps)
  const sellerEntitlementMinor = retainedMinor - commissionMinor
  return {
    grossMinor, refundedMinor, retainedMinor, originalCommissionMinor, commissionMinor,
    reversedCommissionMinor: originalCommissionMinor - commissionMinor,
    sellerEntitlementMinor, sellerPaidMinor,
    sellerDueMinor: Math.max(0, sellerEntitlementMinor - sellerPaidMinor),
    sellerRecoveryMinor: Math.max(0, sellerPaidMinor - sellerEntitlementMinor),
    providerCostsMinor: input.providerCostsMinor,
    // Provider costs never reduce the seller's agreed 85%/95%. A negative
    // platform margin is real and must not be hidden by clamping it to zero.
    platformNetMinor: input.providerCostsMinor === null ? null : commissionMinor - input.providerCostsMinor,
  }
}

export type ServiceAccounting = ReturnType<typeof serviceAccounting>
export type PayoutBlock = 'payment_unconfirmed' | 'refund_pending' | 'disputed' | 'cancelled' | 'provider_not_ready' | 'recipient_unverified' | 'lesson_unconfirmed' | 'lesson_not_ended' | 'event_refund_terms_pending' | 'funds_unavailable' | 'already_settled'

/** A server preflight, not an endpoint. Reservation of funds and the outgoing
 * reference must still be atomic in persistent storage before provider dispatch. */
export function servicePayoutEligibility(input: {
  kind: ServiceKind
  accounting: ServiceAccountingInput
  paymentConfirmed: boolean
  refundPending: boolean
  disputed: boolean
  cancelled: boolean
  providerApproved: boolean
  recipientVerified: boolean
  lessonConfirmedByStudent: boolean
  lessonEndsAt: number
  organizerAdvanceRefundTermsApproved: boolean
  /** Available, unreserved provider funds allocated to this order, not gross sales. */
  availableMinor: number
  now: number
}): { amountMinor: number; blockedBy: PayoutBlock | null } {
  const accounting = serviceAccounting(input.accounting)
  money(input.availableMinor)
  if (!['lesson', 'ticket'].includes(input.kind) || !Number.isFinite(input.now)) throw new Error('Invalid payout input')
  for (const value of [input.paymentConfirmed, input.refundPending, input.disputed, input.cancelled, input.providerApproved, input.recipientVerified, input.lessonConfirmedByStudent, input.organizerAdvanceRefundTermsApproved]) {
    if (typeof value !== 'boolean') throw new Error('Missing verified payout condition')
  }
  let blockedBy: PayoutBlock | null = null
  if (!input.paymentConfirmed) blockedBy = 'payment_unconfirmed'
  else if (input.refundPending) blockedBy = 'refund_pending'
  else if (input.disputed) blockedBy = 'disputed'
  else if (input.cancelled) blockedBy = 'cancelled'
  else if (!input.providerApproved) blockedBy = 'provider_not_ready'
  else if (!input.recipientVerified) blockedBy = 'recipient_unverified'
  else if (input.kind === 'lesson' && !input.lessonConfirmedByStudent) blockedBy = 'lesson_unconfirmed'
  else if (input.kind === 'lesson' && (!Number.isFinite(input.lessonEndsAt) || input.lessonEndsAt > input.now)) blockedBy = 'lesson_not_ended'
  else if (input.kind === 'ticket' && !input.organizerAdvanceRefundTermsApproved) blockedBy = 'event_refund_terms_pending'
  else if (!accounting.sellerDueMinor) blockedBy = 'already_settled'
  else if (input.availableMinor < accounting.sellerDueMinor) blockedBy = 'funds_unavailable'
  return { amountMinor: blockedBy ? 0 : accounting.sellerDueMinor, blockedBy }
}

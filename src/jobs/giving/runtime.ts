import type { Payload } from 'payload'
import { getBlinkPayRuntimeClient } from '@/lib/giving/blinkpay/runtime-client'
import { cleanupGivingDrafts } from '@/lib/giving/drafts'
import { requireGivingPostgresPool } from '@/lib/giving/postgres'
import { createGivingLifecycleProcessor, createPostgresGivingLifecycleStore, createUnknownCancellationReconciler, runGivingReconciliation } from '@/lib/giving/reconciliation'
import { createGivingCheckoutService, createPostgresGivingCheckoutRepository } from '@/lib/giving/service'
import { reconcileRecurringGiving } from '@/lib/giving/recurring-reconciliation'
import { withGivingReconciliationLock } from './recovery'

function runtime(payload: Payload) {
  const pool = requireGivingPostgresPool(payload)
  const store = createPostgresGivingLifecycleStore(pool)
  const provider = getBlinkPayRuntimeClient
  const processor = createGivingLifecycleProcessor({ store, provider })
  const checkoutService = createGivingCheckoutService({
    repository: createPostgresGivingCheckoutRepository(pool),
    blinkPay: provider,
    digestSecret: process.env.GIVING_CHECKOUT_DIGEST_SECRET ?? '',
    resolveIdentity: async () => { throw new Error('Lifecycle jobs never resolve giver identity') },
  })
  return { pool, store, processor, verifyCheckout: checkoutService.verify, continueRecurringCheckout: checkoutService.continueRecurring, reconcileCancellation: createUnknownCancellationReconciler({ store, provider }) }
}

export async function processGivingLifecycleEvent(eventId: number, payload: Payload) {
  return runtime(payload).processor.process(eventId)
}

export async function reconcileGivingLifecycle(payload: Payload) {
  const result = await withGivingReconciliationLock(requireGivingPostgresPool(payload), () => reconcile(payload))
  if (!result.acquired) throw new Error('Giving reconciliation is already running')
  payload.logger.info({ category: 'giving-reconciliation-completed', ...result.value })
  return result.value
}

async function reconcile(payload: Payload) {
  const dependencies = runtime(payload)
  const reconciliation = await runGivingReconciliation({
    store: dependencies.store,
    processEvent: (eventId) => dependencies.processor.process(eventId),
    verifyCheckout: dependencies.verifyCheckout,
    continueRecurringCheckout: dependencies.continueRecurringCheckout,
    reconcileCancellation: dependencies.reconcileCancellation,
  })
  const draftsDeleted = await cleanupGivingDrafts(dependencies.pool)
  const recurring = await reconcileRecurringGiving({ pool: dependencies.pool, provider: getBlinkPayRuntimeClient })
  return { ...reconciliation, ...recurring, draftsDeleted }
}

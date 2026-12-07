import type { Payload, TaskConfig } from 'payload'
import { requireGivingPostgresPool } from '@/lib/giving/postgres'
import { recoverStalledGivingReconciliation, withGivingReconciliationLock } from './recovery'

export const PROCESS_BLINKPAY_WEBHOOK_EVENT_TASK = 'processBlinkPayWebhookEvent'
export const RECONCILE_GIVING_LIFECYCLE_TASK = 'reconcileGivingLifecycle'
export const GIVING_LIFECYCLE_QUEUE = 'giving-lifecycle'
export const GIVING_LIFECYCLE_AUTO_RUN = {
  cron: '* * * * *',
  queue: GIVING_LIFECYCLE_QUEUE,
  limit: 10,
} as const

type GivingSchedule = NonNullable<TaskConfig['schedule']>[number]
export const beforeGivingReconciliationSchedule: NonNullable<NonNullable<GivingSchedule['hooks']>['beforeSchedule']> = async (args) => {
  const result = await withGivingReconciliationLock(requireGivingPostgresPool(args.req.payload), async (client) => {
    const recovered = await recoverStalledGivingReconciliation(client)
    if (recovered) args.req.payload.logger.warn({ category: 'giving-reconciliation-recovered', jobs: recovered })
    return args.defaultBeforeSchedule(args)
  })
  return result.acquired ? result.value : { shouldSchedule: false }
}

interface GivingJobRunners {
  processEvent(eventId: number, payload: Payload): Promise<{ status: 'skipped' | 'processed' | 'retry' }>
  reconcile(payload: Payload): Promise<{ events: number; eventFailures: number; verifications: number; verificationFailures: number; continuations: number; continuationFailures: number; cancellations: number; cancellationFailures: number; draftsDeleted: number; recurringSchedules: number; recurringFailures: number }>
}

export function createGivingJobConfigs(runners: GivingJobRunners) {
  const processEvent: TaskConfig<{ input: { eventId: number }; output: { status: string } }> = {
    slug: PROCESS_BLINKPAY_WEBHOOK_EVENT_TASK,
    retries: 0,
    inputSchema: [{ name: 'eventId', type: 'number', required: true }],
    outputSchema: [{ name: 'status', type: 'text', required: true }],
    handler: async ({ input, req }) => ({ output: await runners.processEvent(input.eventId, req.payload) }),
  }
  const reconcile: TaskConfig<{ input: Record<string, never>; output: { events: number; eventFailures: number; verifications: number; verificationFailures: number; continuations: number; continuationFailures: number; cancellations: number; cancellationFailures: number; draftsDeleted: number; recurringSchedules: number; recurringFailures: number } }> = {
    slug: RECONCILE_GIVING_LIFECYCLE_TASK,
    retries: 1,
    inputSchema: [],
    outputSchema: [
      { name: 'events', type: 'number', required: true },
      { name: 'eventFailures', type: 'number', required: true },
      { name: 'verifications', type: 'number', required: true },
      { name: 'verificationFailures', type: 'number', required: true },
      { name: 'continuations', type: 'number', required: true },
      { name: 'continuationFailures', type: 'number', required: true },
      { name: 'cancellations', type: 'number', required: true },
      { name: 'cancellationFailures', type: 'number', required: true },
      { name: 'draftsDeleted', type: 'number', required: true },
      { name: 'recurringSchedules', type: 'number', required: true },
      { name: 'recurringFailures', type: 'number', required: true },
    ],
    schedule: [{ cron: '*/5 * * * *', queue: GIVING_LIFECYCLE_QUEUE, hooks: { beforeSchedule: beforeGivingReconciliationSchedule } }],
    handler: async ({ req }) => ({ output: await runners.reconcile(req.payload) }),
  }
  return [processEvent, reconcile]
}

export const givingJobConfigs = createGivingJobConfigs({
  async processEvent(eventId, payload) {
    const { processGivingLifecycleEvent } = await import('./runtime')
    return processGivingLifecycleEvent(eventId, payload)
  },
  async reconcile(payload) {
    const { reconcileGivingLifecycle } = await import('./runtime')
    return reconcileGivingLifecycle(payload)
  },
})

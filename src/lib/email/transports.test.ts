import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSiteFeedbackTransport } from '@/lib/site-feedback/notification'
import { createGivingEmailTransport } from '@/lib/giving/email'
import { sendReimbursementEmail } from '@/lib/reimbursements/notifications'
import { sendSesEmail } from './ses'

vi.mock('./ses', async (original) => ({
  ...await original<typeof import('./ses')>(),
  sendSesEmail: vi.fn(async () => ({ providerId: 'ses-test-id' })),
}))
const message = { to: 'recipient@example.com', subject: 'Test', text: 'Text', html: '<p>Text</p>' }

describe('transactional email provider selection', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks() })

  it('uses SES across all flows with existing senders and Reply-To settings', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'ses')
    vi.stubEnv('SITE_FEEDBACK_EMAIL_FROM', 'Ev Church <website@ev.church>')
    vi.stubEnv('GIVING_EMAIL_FROM', 'Ev Church <giving@ev.church>')
    vi.stubEnv('REIMBURSEMENT_EMAIL_FROM', 'Ev Church <finance@ev.church>')
    await createSiteFeedbackTransport().send({ ...message, replyTo: 'visitor@example.com' }, 'feedback/1')
    expect(sendSesEmail).toHaveBeenLastCalledWith({ ...message, from: 'Ev Church <website@ev.church>', replyTo: 'visitor@example.com' }, 'feedback/1')
    await createGivingEmailTransport().send(message, 'giving/1')
    expect(sendSesEmail).toHaveBeenLastCalledWith({ ...message, from: 'Ev Church <giving@ev.church>' }, 'giving/1')
    const pdf = Buffer.from('sample PDF')
    await expect(sendReimbursementEmail({ ...message, pdf, filename: 'report.pdf' }, 'reimbursement/1')).resolves.toBe('ses-test-id')
    expect(sendSesEmail).toHaveBeenLastCalledWith(expect.objectContaining({ from: 'Ev Church <finance@ev.church>',
      replyTo: 'tataihono@ev.church', attachment: { content: pdf, filename: 'report.pdf' } }), 'reimbursement/1')
  })

  it('retains sender fallbacks and an explicit feedback communication sender', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'ses')
    vi.stubEnv('SITE_FEEDBACK_EMAIL_FROM', 'Ev Church <website@ev.church>')
    vi.stubEnv('GIVING_EMAIL_FROM', '')
    vi.stubEnv('REIMBURSEMENT_EMAIL_FROM', '')
    await createGivingEmailTransport().send(message, 'giving/1')
    expect(sendSesEmail).toHaveBeenLastCalledWith(expect.objectContaining({ from: 'Ev Church <website@ev.church>' }), 'giving/1')
    await sendReimbursementEmail(message, 'reimbursement/1')
    expect(sendSesEmail).toHaveBeenLastCalledWith(expect.objectContaining({ from: 'Ev Church <website@ev.church>' }), 'reimbursement/1')
    await createSiteFeedbackTransport().send({ ...message, from: 'Ev Church <updates@ev.church>' }, 'feedback/1')
    expect(sendSesEmail).toHaveBeenLastCalledWith(expect.objectContaining({ from: 'Ev Church <updates@ev.church>' }), 'feedback/1')
  })

  it('keeps Resend available as an explicit rollout setting', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'resend')
    vi.stubEnv('RESEND_API_KEY', 'test')
    vi.stubEnv('SITE_FEEDBACK_EMAIL_FROM', 'Ev Church <website@ev.church>')
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ id: 'resend-test-id' })))
    vi.stubGlobal('fetch', fetcher)
    await expect(createSiteFeedbackTransport().send(message, 'feedback/1')).resolves.toEqual({ providerId: 'resend-test-id' })
    expect(fetcher).toHaveBeenCalledOnce()
    expect(sendSesEmail).not.toHaveBeenCalled()
  })
})

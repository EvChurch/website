import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb'
import { SendEmailCommand } from '@aws-sdk/client-sesv2'
import { createHash } from 'node:crypto'
import { sendSesEmail, sendResendWithLedger, usesSes } from './ses'

const { db, ses } = vi.hoisted(() => ({
  db: vi.fn<(command: object) => Promise<Record<string, unknown>>>(),
  ses: vi.fn<(command: object) => Promise<Record<string, unknown>>>(),
}))
vi.mock('@aws-sdk/client-dynamodb', async (original) => ({
  ...await original<typeof import('@aws-sdk/client-dynamodb')>(),
  DynamoDBClient: class { send = db; destroy() {} },
}))
vi.mock('@aws-sdk/client-sesv2', async (original) => ({
  ...await original<typeof import('@aws-sdk/client-sesv2')>(),
  SESv2Client: class { send = ses; destroy() {} },
}))

const message = { from: 'Ev Church <website@ev.church>', to: 'success@simulator.amazonses.com',
  subject: 'Test', text: 'Plain text', html: '<p>HTML</p>', replyTo: 'tataihono@ev.church' }
const collision = Object.assign(new Error(), { name: 'ConditionalCheckFailedException' })

describe('SES transactional delivery', () => {
  beforeEach(() => {
    for (const [key, value] of Object.entries({ SES_REGION: 'ap-southeast-2', SES_ACCESS_KEY_ID: 'test',
      SES_SECRET_ACCESS_KEY: 'test', SES_DELIVERY_TABLE: 'test-deliveries', SES_CONFIGURATION_SET: 'website' })) vi.stubEnv(key, value)
    db.mockReset().mockResolvedValue({})
    ses.mockReset().mockResolvedValue({ MessageId: 'ses-id' })
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

  it('preserves alternatives, Reply-To and PDF attachment with an opaque correlation tag', async () => {
    const attachment = { content: Buffer.from('sample PDF'), filename: 'report.pdf' }
    await expect(sendSesEmail({ ...message, attachment }, 'reimbursement/42')).resolves.toEqual({ providerId: 'ses-id' })
    const command = ses.mock.calls[0][0] as SendEmailCommand
    expect(command.input).toMatchObject({ FromEmailAddress: message.from,
      Destination: { ToAddresses: [message.to] }, ReplyToAddresses: [message.replyTo], ConfigurationSetName: 'website',
      Content: { Simple: { Subject: { Data: message.subject }, Body: { Text: { Data: message.text }, Html: { Data: message.html } },
        Attachments: [{ RawContent: attachment.content, FileName: attachment.filename, ContentType: 'application/pdf' }] } },
      EmailTags: [{ Name: 'delivery_key', Value: createHash('sha256').update('reimbursement/42').digest('hex') }] })
    expect(db.mock.calls[0][0]).toBeInstanceOf(PutItemCommand)
    expect((db.mock.calls[1][0] as UpdateItemCommand).input.ExpressionAttributeValues?.[':sent']).toEqual({ S: 'sent' })
  })

  it('returns a previously accepted message without sending again when the caller retries', async () => {
    let stored: Record<string, unknown> = {}
    db.mockImplementation(async (command: object) => {
      if (command instanceof PutItemCommand) { stored = command.input.Item ?? {}; throw collision }
      return { Item: { ...stored, state: { S: 'sent' }, providerId: { S: 'previous-id' } } }
    })
    await expect(sendSesEmail(message, 'feedback/42')).resolves.toEqual({ providerId: 'previous-id' })
    expect(ses).not.toHaveBeenCalled()
  })

  it('deduplicates across the Resend-to-SES cutover', async () => {
    let stored: Record<string, unknown> | undefined
    db.mockImplementation(async (command: object) => {
      if (command instanceof PutItemCommand) {
        if (stored) throw collision
        stored = command.input.Item
      } else if (command instanceof GetItemCommand) return { Item: stored }
      else stored = { ...stored, state: { S: 'sent' }, providerId: { S: 'resend-id' } }
      return {}
    })
    const dispatch = vi.fn(async () => ({ providerId: 'resend-id' }))
    await expect(sendResendWithLedger(message, 'cutover', dispatch)).resolves.toEqual({ providerId: 'resend-id' })
    await expect(sendSesEmail(message, 'cutover')).resolves.toEqual({ providerId: 'resend-id' })
    expect(dispatch).toHaveBeenCalledOnce()
    expect(ses).not.toHaveBeenCalled()
  })

  it.each(['sending', 'unknown'])('holds %s deliveries instead of repeating an uncertain send', async (state) => {
    let stored: Record<string, unknown> = {}
    db.mockImplementation(async (command: object) => {
      if (command instanceof PutItemCommand) { stored = command.input.Item ?? {}; throw collision }
      return { Item: { ...stored, state: { S: state } } }
    })
    await expect(sendSesEmail(message, 'feedback/42')).rejects.toThrow('provider-history review')
    expect(ses).not.toHaveBeenCalled()
  })

  it('holds a timed-out send, but allows retry after an explicit throttle rejection', async () => {
    ses.mockRejectedValueOnce(new Error('Timeout')).mockRejectedValueOnce({ $metadata: { httpStatusCode: 429 } })
    await expect(sendSesEmail(message, 'first')).rejects.toThrow('acceptance is uncertain')
    expect((db.mock.calls[1][0] as UpdateItemCommand).input.ExpressionAttributeValues?.[':state']).toEqual({ S: 'unknown' })
    await expect(sendSesEmail(message, 'second')).rejects.toThrow('SES rejected email')
    expect((db.mock.calls[3][0] as UpdateItemCommand).input.ExpressionAttributeValues?.[':state']).toEqual({ S: 'retryable' })
  })

  it('does not send when the ledger is unavailable', async () => {
    db.mockRejectedValue(new Error('Database unavailable'))
    await expect(sendSesEmail(message, 'feedback/42')).rejects.toThrow('Database unavailable')
    expect(ses).not.toHaveBeenCalled()
  })

  it('retries a rejected request only after an atomic claim succeeds', async () => {
    let stored: Record<string, unknown> = {}
    db.mockImplementation(async (command: object) => {
      if (command instanceof PutItemCommand) { stored = command.input.Item ?? {}; throw collision }
      if (command instanceof GetItemCommand) return { Item: { ...stored, state: { S: 'retryable' } } }
      return {}
    })
    await expect(sendSesEmail(message, 'retry')).resolves.toEqual({ providerId: 'ses-id' })
    expect((db.mock.calls[2][0] as UpdateItemCommand).input.ConditionExpression).toBe('#state = :retryable')
    expect(ses).toHaveBeenCalledOnce()
    ses.mockClear()
    db.mockImplementation(async (command: object) => {
      if (command instanceof PutItemCommand) { stored = command.input.Item ?? {}; throw collision }
      if (command instanceof GetItemCommand) return { Item: { ...stored, state: { S: 'retryable' } } }
      throw collision
    })
    await expect(sendSesEmail(message, 'retry')).rejects.toThrow()
    expect(ses).not.toHaveBeenCalled()
  })

  it('leaves a failed acceptance write held rather than releasing it for resend', async () => {
    db.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Write interrupted'))
    await expect(sendSesEmail(message, 'accepted')).rejects.toThrow('Write interrupted')
    expect(ses).toHaveBeenCalledOnce()
    expect(db).toHaveBeenCalledTimes(2)
  })

  it('rejects changed content under an existing key', async () => {
    db.mockRejectedValueOnce(collision).mockResolvedValueOnce({ Item: { fingerprint: { S: 'different' }, state: { S: 'sent' } } })
    await expect(sendSesEmail(message, 'feedback/42')).rejects.toThrow('content changed')
    expect(ses).not.toHaveBeenCalled()
  })

  it('fails closed on an invalid provider configuration', () => {
    vi.stubEnv('EMAIL_PROVIDER', 'typo')
    expect(usesSes).toThrow('Invalid email provider')
  })
})

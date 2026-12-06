import { createHash } from 'node:crypto'
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb'
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'

export interface TransactionalEmail {
  from: string
  to: string
  replyTo?: string
  subject: string
  text: string
  html?: string
  attachment?: { content: Uint8Array; filename: string }
}

export function usesSes(): boolean {
  const provider = process.env.EMAIL_PROVIDER?.trim() || 'resend'
  if (provider !== 'resend' && provider !== 'ses') throw new Error('Invalid email provider')
  return provider === 'ses'
}

function clients() {
  const region = process.env.SES_REGION?.trim()
  const accessKeyId = process.env.SES_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.SES_SECRET_ACCESS_KEY?.trim()
  const table = process.env.SES_DELIVERY_TABLE?.trim()
  const configurationSet = process.env.SES_CONFIGURATION_SET?.trim()
  if (!region || !accessKeyId || !secretAccessKey || !table || !configurationSet) {
    throw new Error('SES email provider is not configured')
  }
  const config = { region, credentials: { accessKeyId, secretAccessKey },
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 15_000 } }
  return { table, configurationSet, db: new DynamoDBClient(config),
    // SendEmail has no idempotency token. Never let SDK retries duplicate an accepted send.
    ses: new SESv2Client({ ...config, maxAttempts: 1 }) }
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex')

export function sendSesEmail(message: TransactionalEmail, key: string) {
  return sendWithDeliveryLedger(message, key)
}

/** Track Resend during rollout too, so changing providers cannot replay an interrupted send. */
export function sendResendWithLedger(message: TransactionalEmail, key: string, dispatch: () => Promise<{ providerId: string }>) {
  return process.env.SES_DELIVERY_TABLE?.trim() ? sendWithDeliveryLedger(message, key, dispatch) : dispatch()
}

/** Fail closed on ambiguous sends. A sending/unknown record requires provider-history review. */
async function sendWithDeliveryLedger(message: TransactionalEmail, idempotencyKey: string, dispatch?: () => Promise<{ providerId: string }>): Promise<{ providerId: string }> {
  if (!message.from || !message.to || !idempotencyKey) throw new Error('Email address or delivery key is missing')
  const { db, ses, table, configurationSet } = clients()
  const key = hash(idempotencyKey)
  const fingerprint = hash(JSON.stringify({ from: message.from, to: message.to, replyTo: message.replyTo,
    subject: message.subject, text: message.text, html: message.html,
    attachment: message.attachment ? { filename: message.attachment.filename,
      content: Buffer.from(message.attachment.content).toString('base64') } : undefined }))
  const Key = { id: { S: key } }
  try {
    try {
      await db.send(new PutItemCommand({ TableName: table,
        Item: { ...Key, fingerprint: { S: fingerprint }, provider: { S: dispatch ? 'resend' : 'ses' }, state: { S: 'sending' }, createdAt: { S: new Date().toISOString() } },
        ConditionExpression: 'attribute_not_exists(id)' }))
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'ConditionalCheckFailedException') throw error
      const { Item } = await db.send(new GetItemCommand({ TableName: table, Key, ConsistentRead: true }))
      if (Item?.fingerprint?.S !== fingerprint) throw new Error('Email delivery content changed; review required')
      if (Item.state?.S === 'sent' && Item.providerId?.S) return { providerId: Item.providerId.S }
      if (Item.state?.S !== 'retryable') throw new Error('Email acceptance is uncertain; provider-history review required')
      await db.send(new UpdateItemCommand({ TableName: table, Key,
        UpdateExpression: 'SET #state = :sending, #provider = :provider', ConditionExpression: '#state = :retryable',
        ExpressionAttributeNames: { '#state': 'state', '#provider': 'provider' },
        ExpressionAttributeValues: { ':sending': { S: 'sending' }, ':retryable': { S: 'retryable' }, ':provider': { S: dispatch ? 'resend' : 'ses' } } }))
    }

    let providerId: string
    try {
      const result = dispatch ? { MessageId: (await dispatch()).providerId } : await ses.send(new SendEmailCommand({
        FromEmailAddress: message.from, Destination: { ToAddresses: [message.to] },
        ReplyToAddresses: message.replyTo ? [message.replyTo] : undefined,
        ConfigurationSetName: configurationSet,
        EmailTags: [{ Name: 'delivery_key', Value: key }],
        Content: { Simple: {
          Subject: { Data: message.subject, Charset: 'UTF-8' },
          Body: { Text: { Data: message.text, Charset: 'UTF-8' },
            Html: message.html ? { Data: message.html, Charset: 'UTF-8' } : undefined },
          Attachments: message.attachment ? [{ RawContent: message.attachment.content,
            FileName: message.attachment.filename, ContentType: 'application/pdf',
            ContentDisposition: 'ATTACHMENT', ContentTransferEncoding: 'BASE64' }] : undefined,
        } },
      }), { abortSignal: AbortSignal.timeout(20_000) })
      if (!result.MessageId) throw new Error('SES returned no message identifier')
      providerId = result.MessageId
    } catch (error) {
      const status = error && typeof error === 'object' && '$metadata' in error
        ? (error.$metadata as { httpStatusCode?: number } | undefined)?.httpStatusCode : undefined
      // An explicit 4xx rejection can be retried safely. Timeouts/5xx/network errors cannot.
      const state = status && status >= 400 && status < 500 && status !== 408 ? 'retryable' : 'unknown'
      await db.send(new UpdateItemCommand({ TableName: table, Key,
        UpdateExpression: 'SET #state = :state', ConditionExpression: '#state = :sending',
        ExpressionAttributeNames: { '#state': 'state' },
        ExpressionAttributeValues: { ':state': { S: state }, ':sending': { S: 'sending' } } }))
      console.error('SES email request failed', { deliveryKey: key, state })
      throw new Error(state === 'unknown' ? 'Email acceptance is uncertain; provider-history review required' : 'SES rejected email')
    }
    await db.send(new UpdateItemCommand({ TableName: table, Key,
      UpdateExpression: 'SET #state = :sent, providerId = :id', ConditionExpression: '#state = :sending',
      ExpressionAttributeNames: { '#state': 'state' },
      ExpressionAttributeValues: { ':sent': { S: 'sent' }, ':sending': { S: 'sending' }, ':id': { S: providerId } } }))
    return { providerId }
  } catch (error) {
    console.error('Transactional email delivery requires attention', { deliveryKey: key })
    throw error
  } finally {
    db.destroy()
    ses.destroy()
  }
}

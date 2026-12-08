import { revalidateTag } from 'next/cache'
import type { Access, CollectionBeforeChangeHook, CollectionBeforeDeleteHook, CollectionConfig, FieldAccess } from 'payload'
import { hasExactPayloadAdminRole, isAdmin } from '@/access/roles'
import { CACHE_TAGS } from '@/lib/cache-tags'

const publicActiveFunds: Access = ({ req: { user } }) => hasExactPayloadAdminRole(user as never) || { active: { equals: true } }
const adminField: FieldAccess = ({ req: { user } }) => hasExactPayloadAdminRole(user as never)
const protectReferencedFund: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const gifts = await req.payload.count({ collection: 'giving-gifts', where: { fund: { equals: id } } })
  if (gifts.totalDocs) throw new Error('Referenced giving funds cannot be deleted')
}

export const swapDefaultGivingFund: CollectionBeforeChangeHook = async ({ data, originalDoc, req }) => {
  if (data.isDefault === true && data.active !== false) {
    await req.payload.update({
      collection: 'giving-funds',
      where: {
        and: [
          { isDefault: { equals: true } },
          ...(originalDoc?.id ? [{ id: { not_equals: originalDoc.id } }] : []),
        ],
      },
      data: { isDefault: false },
      context: { skipGivingDefaultSwap: true },
      overrideAccess: true,
      req,
    })
  }
  return data
}

export const protectSoleDefaultGivingFund: CollectionBeforeChangeHook = ({ data, originalDoc, context }) => {
  if (context.skipGivingDefaultSwap) return data
  if (originalDoc?.isDefault && originalDoc.active && (data.isDefault === false || data.active === false)) {
    throw new Error('Choose another active default fund before deactivating or unsetting the current default')
  }
  return data
}

// Store direct-support details with the fund, but publish only approved values.
export const protectPostApprenticeDetails: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  for (const field of ['bankAccountName', 'bankAccountNumber']) {
    if (typeof data[field] === 'string') data[field] = data[field].trim()
  }
  const fund = { ...originalDoc, ...data }
  if (fund.postApprenticeRelated && fund.isDefault) throw new Error('Choose another active default fund before marking this fund post-apprentice-related.')
  const changedAccount = originalDoc && ['bankAccountName', 'bankAccountNumber'].some(field => data[field] !== undefined && data[field] !== originalDoc[field])
  if (changedAccount || !fund.postApprenticeRelated) data.bankDetailsApproved = false
  if (data.bankDetailsApproved === true && (!fund.bankAccountName || !fund.bankAccountNumber)) throw new Error('Enter the bank account name and number before approving publication.')
  return data
}

export const GivingFunds: CollectionConfig = {
  slug: 'giving-funds', admin: { group: 'Giving', useAsTitle: 'name', defaultColumns: ['name', 'code', 'gender', 'active', 'isDefault', 'apprenticeRelated', 'studentMinisterRelated', 'postApprenticeRelated', 'sortOrder'], description: 'Exact admins may manage public funds. There must always be one active default fund.' },
  access: { read: publicActiveFunds, create: isAdmin, update: isAdmin, delete: isAdmin },
  hooks: { afterChange: [() => revalidateTag(CACHE_TAGS.givingFunds, 'default')], afterDelete: [() => revalidateTag(CACHE_TAGS.givingFunds, 'default')], beforeChange: [protectPostApprenticeDetails, protectSoleDefaultGivingFund, swapDefaultGivingFund], beforeDelete: [protectReferencedFund] },
  fields: [
    { name: 'name', type: 'text', required: true }, { name: 'code', type: 'text', required: true, unique: true, index: true },
    { name: 'supportProfile', type: 'relationship', relationTo: 'support-profiles', unique: true, admin: { description: 'Person supported by this fund. Their profile supplies About content and the notification email address.' } },
    { name: 'gender', label: 'Gender', type: 'select', defaultValue: 'unspecified', options: [{ label: 'Male (he/him)', value: 'male' }, { label: 'Female (she/her)', value: 'female' }, { label: 'Not specified (they/them)', value: 'unspecified' }], admin: { description: 'For an individual supported by this fund. Used for his, her or their in support messages; leave unspecified for other funds.' } },
    { name: 'accountingKey', type: 'text', required: true, access: { read: adminField }, admin: { readOnly: false } },
    { name: 'description', type: 'textarea' }, { name: 'active', type: 'checkbox', required: true, defaultValue: true, index: true },
    { name: 'isDefault', type: 'checkbox', required: true, defaultValue: false, index: true },
    { name: 'apprenticeRelated', label: 'Apprentice-related', type: 'checkbox', required: true, defaultValue: false, index: true },
    { name: 'studentMinisterRelated', label: 'Student minister-related', type: 'checkbox', required: true, defaultValue: false, index: true },
    { name: 'postApprenticeRelated', label: 'Post-apprentice-related', type: 'checkbox', required: true, defaultValue: false, index: true, admin: { description: 'The apprenticeship has finished. New gifts go to direct support instructions, outside Ev checkout.' } },
    { name: 'bankAccountName', label: 'Bank account name', type: 'text', maxLength: 120, access: { read: adminField }, validate: (value: string | null | undefined) => !value || !/[\u0000-\u001f\u007f]/u.test(value) || 'Enter an account name without control characters.', admin: { condition: (_data, siblingData) => siblingData?.postApprenticeRelated === true } },
    { name: 'bankAccountNumber', label: 'Bank account number', type: 'text', access: { read: adminField }, validate: (value: string | null | undefined) => !value || /^\d{2}-\d{4}-\d{7}-\d{2,3}$/u.test(value.trim()) || 'Enter a New Zealand account number in 00-0000-0000000-000 format.', admin: { condition: (_data, siblingData) => siblingData?.postApprenticeRelated === true } },
    { name: 'bankDetailsApproved', label: 'Bank details approved for publication', type: 'checkbox', defaultValue: false, access: { read: adminField }, admin: { condition: (_data, siblingData) => siblingData?.postApprenticeRelated === true, description: 'Select only after Tatai approves these exact details. Save account changes first; changes clear approval.' } },
    { name: 'sortOrder', type: 'number', required: true, defaultValue: 0, index: true },
  ],
}

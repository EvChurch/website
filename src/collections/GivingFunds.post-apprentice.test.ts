import { describe, expect, it } from 'vitest'
import { GivingFunds, protectPostApprenticeDetails } from './GivingFunds'

const details = { bankAccountName: 'Fictional Example Only', bankAccountNumber: '00-0000-0000000-000' }
const record = { ...details, postApprenticeRelated: true, isDefault: false, bankDetailsApproved: true }
describe('post-apprentice giving-fund fields', () => {
  it('shows bank fields only for post-apprentice funds and restricts raw reads to admins', () => {
    expect(GivingFunds.fields.find(field => 'name' in field && field.name === 'postApprenticeRelated')).toMatchObject({label:'Post-apprentice-related',defaultValue:false})
    for (const name of ['bankAccountName','bankAccountNumber','bankDetailsApproved']) {
      const field = GivingFunds.fields.find(field => 'name' in field && field.name === name)!
      if (!('access' in field)) throw new Error('Expected data field')
      expect(field.admin?.condition?.({}, {postApprenticeRelated:false}, {} as never)).toBe(false)
      expect(field.admin?.condition?.({}, {postApprenticeRelated:true}, {} as never)).toBe(true)
      expect(field.access?.read?.({req:{user:null}} as never)).toBe(false)
      expect(field.access?.read?.({req:{user:{roles:['admin']}}} as never)).toBe(true)
    }
  })
  it('clears publication approval when either stored account detail changes', () => {
    expect(protectPostApprenticeDetails({ data:{bankAccountName:'Changed fictional name',bankDetailsApproved:true},originalDoc:record } as never)).toMatchObject({bankDetailsApproved:false})
    expect(protectPostApprenticeDetails({ data:{bankAccountNumber:'00-0000-0000001-000'},originalDoc:record } as never)).toMatchObject({bankDetailsApproved:false})
    expect(protectPostApprenticeDetails({ data:{postApprenticeRelated:false},originalDoc:record } as never)).toMatchObject({bankDetailsApproved:false})
  })
  it('allows approval after exact details are saved, rejects incomplete approval and a retired default', () => {
    expect(protectPostApprenticeDetails({data:{bankDetailsApproved:true},originalDoc:{...record,bankDetailsApproved:false}} as never)).toMatchObject({bankDetailsApproved:true})
    expect(()=>protectPostApprenticeDetails({data:{postApprenticeRelated:true,bankDetailsApproved:true},originalDoc:{}} as never)).toThrow('Enter the bank account name and number')
    expect(()=>protectPostApprenticeDetails({data:{postApprenticeRelated:true},originalDoc:{isDefault:true}} as never)).toThrow('Choose another active default')
  })
})

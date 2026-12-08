'use client'

import { useEffect, useRef, useState } from 'react'
import type { CompletedApprenticeship } from '@/lib/giving/completed-apprenticeships'
import type { ApprenticeshipSupportInstructions } from '@/lib/giving/apprenticeship-support'

export function CompletedApprenticeshipHandoff({ person, onChooseAnother }: { person: CompletedApprenticeship; onChooseAnother?: () => void }) {
  const possessive = person.gender === 'male' ? 'his' : person.gender === 'female' ? 'her' : 'their'
  const objectPronoun = person.gender === 'male' ? 'him' : person.gender === 'female' ? 'her' : 'them'
  const completionOpening = person.gender === 'male' ? 'He has' : person.gender === 'female' ? 'She has' : 'They have'
  const heading = useRef<HTMLHeadingElement>(null)
  const [details, setDetails] = useState<ApprenticeshipSupportInstructions | null>(null)
  useEffect(() => {
    heading.current?.focus()
    const controller = new AbortController()
    setDetails(null)
    void fetch(`/api/giving/apprenticeship-support/${person.id}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const value = await response.json() as { instructions: ApprenticeshipSupportInstructions | null }
        if (!controller.signal.aborted) setDetails(value.instructions)
      }).catch(() => undefined)
    return () => controller.abort()
  }, [person.id])

  return <section aria-labelledby="completed-apprenticeship-heading" className="ph-no-capture ph-mask space-y-5 rounded-2xl bg-white p-6" data-giving-private data-ph-no-capture>
    <h3 ref={heading} tabIndex={-1} id="completed-apprenticeship-heading" className="outline-none text-2xl font-semibold text-brand-black">Support for the next chapter</h3>
    <p className="leading-relaxed text-dark-grey">Thank you for the generosity and encouragement you’ve shown {person.name} during {possessive} apprenticeship at Ev. {completionOpening} now completed {possessive} apprenticeship.</p>
    <p className="leading-relaxed text-dark-grey">You can give directly to {person.name} by bank transfer. As you are giving directly to {objectPronoun} this is no longer eligible for a tax credit.</p>
    {details ? <div className="space-y-3" data-giving-private data-ph-no-capture>
      <p className="font-semibold">Continue your support</p>
      <dl className="space-y-3 text-sm">
        <div><dt className="text-mid-grey">Account name</dt><dd className="break-words font-semibold">{details.accountName}</dd></div>
        <div><dt className="text-mid-grey">Account number</dt><dd className="font-semibold">{details.accountNumber}</dd></div>
      </dl>
      <p className="text-sm text-dark-grey">You can make a transfer using these details in your own banking app or internet banking. No payment is made on this page.</p>
    </div> : null}
    {onChooseAnother && <button type="button" onClick={onChooseAnother} className="min-h-12 rounded-full border border-warm-grey px-5 font-semibold">Choose another fund</button>}
  </section>
}

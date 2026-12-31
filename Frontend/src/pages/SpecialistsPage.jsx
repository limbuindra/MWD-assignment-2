import { useState } from 'react'
import { Empty, Field, FormDialog, Loaded, PageHeader, Status } from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { formatDate, plural, splitList } from '../lib/format'

export function SpecialistsPage() {
  const { can } = useAuth()
  const maintains = can('specialist:maintain')
  const [skill, setSkill] = useState('')
  const [dialog, setDialog] = useState(null)
  const list = useResource('/specialists')
  const mine = useResource(maintains ? '/specialists/me' : null)
  const needle = skill.trim().toLowerCase()
  const close = () => setDialog(null)
  const done = () => {
    close()
    mine.reload()
    list.reload()
  }

  return (
    <>
      <PageHeader title="Specialists" intro="Skills, certifications and who can be booked today.">
        {maintains ? (
          <button type="button" className="primary" disabled={!mine.data} onClick={() => setDialog('profile')}>
            {mine.data?.specialist ? 'Update my profile' : 'Add my profile'}
          </button>
        ) : null}
        {mine.data?.specialist ? (
          <button type="button" onClick={() => setDialog('certification')}>
            Add certification
          </button>
        ) : null}
      </PageHeader>
      <div className="filters">
        <input
          type="search"
          aria-label="Filter by skill"
          placeholder="Filter by skill"
          value={skill}
          onChange={(e) => setSkill(e.target.value)}
        />
      </div>
      <Loaded resource={list}>
        {(data) => {
          const items = data.items.filter(
            (s) => !needle || s.skills.some((k) => k.toLowerCase().includes(needle)),
          )
          if (!items.length) return <Empty>No specialists match that skill.</Empty>
          return (
            <ul className="rows">
              {items.map((s) => (
                <li key={s.id}>
                  <div className="main">
                    <span className="row-title">{s.fullName}</span>
                    <p className="small">{s.skills.join(', ')}</p>
                    <p className="muted small">
                      {plural(s.experienceYears, 'year')} of experience
                      {s.homeOffice ? `, ${s.homeOffice.name} office (${s.homeOffice.timeZone})` : ''}
                    </p>
                    {s.certifications.map((c) => (
                      <p key={c.id} className="small">
                        {c.certType}
                        {c.validUntil ? `, valid to ${formatDate(c.validUntil)}` : ''}{' '}
                        <Status code={c.verificationStatus} />
                      </p>
                    ))}
                    {s.certifications.length ? null : (
                      <p className="muted small">No certifications</p>
                    )}
                  </div>
                  <SpecialistStatus specialist={s} />
                </li>
              ))}
            </ul>
          )
        }}
      </Loaded>
      {dialog === 'profile' ? (
        <ProfileDialog specialist={mine.data?.specialist} onClose={close} onDone={done} />
      ) : null}
      {dialog === 'certification' ? <CertificationDialog onClose={close} onDone={done} /> : null}
    </>
  )
}

function SpecialistStatus({ specialist: { eligibility } }) {
  if (!eligibility.available) return <Status code="NONE" label="Unavailable" />
  if (!eligibility.certValid) return <Status code="EXPIRED" label="No valid certification" />
  if (!eligibility.experienced) return <Status code="NONE" label="Under one year" />
  return <Status code="AVAILABLE" label="Can be booked" />
}

function ProfileDialog({ specialist, onClose, onDone }) {
  const { api } = useAuth()
  const action = useAction()
  const offices = useResource('/identity/offices')

  async function submit(form) {
    const { ok } = await action.run(
      () =>
        api('/specialists/me', {
          method: 'PUT',
          body: {
            skills: splitList(form.get('skills')),
            experienceYears: Number(form.get('experienceYears')),
            homeOfficeId: form.get('homeOfficeId'),
            availabilityStatus: form.get('availabilityStatus'),
          },
        }),
      'Profile saved',
    )
    if (ok) onDone()
  }

  return (
    <FormDialog
      title="My specialist profile"
      submitLabel="Save profile"
      busy={action.busy}
      error={action.error || offices.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field label="Skills" hint="Separate with commas.">
        {(props) => (
          <input {...props} name="skills" required defaultValue={specialist?.skills.join(', ')} />
        )}
      </Field>
      <div className="field-row">
        <Field label="Home office">
          {(props) => (
            <select
              {...props}
              key={offices.data ? 'loaded' : 'loading'}
              name="homeOfficeId"
              required
              defaultValue={specialist?.homeOffice?.id || ''}
            >
              <option value="">Choose an office</option>
              {(offices.data?.items || []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Years of experience">
          {(props) => (
            <input
              {...props}
              type="number"
              name="experienceYears"
              min={0}
              max={60}
              required
              defaultValue={specialist?.experienceYears}
            />
          )}
        </Field>
      </div>
      <Field label="Availability">
        {(props) => (
          <select {...props} name="availabilityStatus" defaultValue={specialist?.availabilityStatus}>
            <option value="AVAILABLE">Available for bookings</option>
            <option value="UNAVAILABLE">Unavailable</option>
          </select>
        )}
      </Field>
    </FormDialog>
  )
}

function CertificationDialog({ onClose, onDone }) {
  const { api } = useAuth()
  const action = useAction()

  async function submit(form) {
    const { ok } = await action.run(
      () =>
        api('/specialists/me/certifications', {
          method: 'POST',
          body: {
            certType: form.get('certType'),
            reference: form.get('reference'),
            validFrom: `${form.get('validFrom')}T00:00:00.000Z`,
            validUntil: `${form.get('validUntil')}T23:59:59.000Z`,
          },
        }),
      ({ certification }) =>
        ({
          VERIFIED: 'Certification verified',
          REJECTED: 'The registry does not recognise that reference',
        })[certification.verificationStatus] || 'Certification saved, waiting for the registry',
    )
    if (ok) onDone()
  }

  return (
    <FormDialog
      title="Add certification"
      submitLabel="Submit for verification"
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field label="Certification">
        {(props) => <input {...props} name="certType" required maxLength={40} placeholder="NDT-L3" />}
      </Field>
      <Field
        label="Certificate reference"
        hint="Checked against a simulated registry, which accepts references like NDT-20418."
      >
        {(props) => <input {...props} name="reference" required minLength={3} maxLength={40} />}
      </Field>
      <div className="field-row">
        <Field label="Valid from">
          {(props) => <input {...props} type="date" name="validFrom" required />}
        </Field>
        <Field label="Valid to">
          {(props) => <input {...props} type="date" name="validUntil" required />}
        </Field>
      </div>
    </FormDialog>
  )
}

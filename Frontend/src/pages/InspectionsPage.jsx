import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ScopeFields } from '../components/ui/ScopeFields'
import { Empty, Field, FormDialog, Loaded, PageHeader, Status } from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { formatDate, scopeLabel, sentence } from '../lib/format'

const FILTERS = ['DRAFT', 'SUBMITTED', 'SIGNED']

export function InspectionsPage() {
  const { can } = useAuth()
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const list = useResource('/inspections')

  return (
    <>
      <PageHeader title="Inspections" intro="Field records, from first notes to signature.">
        {can('inspection:create') ? (
          <button type="button" className="primary" onClick={() => setCreating(true)}>
            New inspection
          </button>
        ) : null}
      </PageHeader>

      <div className="filters">
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {sentence(f)}
            </option>
          ))}
        </select>
      </div>

      <Loaded resource={list}>
        {(data) => {
          const items = data.items.filter((i) => !status || i.status === status)
          if (!items.length) {
            return (
              <Empty>
                {status
                  ? `No ${sentence(status).toLowerCase()} inspections.`
                  : 'No inspections on your projects yet.'}
              </Empty>
            )
          }
          return (
            <ul className="rows">
              {items.map((i) => (
                <li key={i.id}>
                  <div className="main">
                    <Link className="row-title" to={`/inspections/${i.id}`}>
                      {i.title}
                    </Link>
                    <p className="muted small">
                      {i.inspector_name || 'Unassigned'}, {scopeLabel(i)}, {formatDate(i.created_at)}
                    </p>
                    {i.guidance_title ? (
                      <p className="muted small">
                        Follows {i.guidance_title}, version {i.guidance_version_number}
                      </p>
                    ) : null}
                  </div>
                  <div className="actions">
                    {i.conflict_count ? <Status code="CONFLICT" /> : null}
                    {i.held_count ? <Status code="HOLD_REVIEW" label="Held for review" /> : null}
                    <Status code={i.status} />
                  </div>
                </li>
              ))}
            </ul>
          )
        }}
      </Loaded>

      {creating ? <CreateDialog onClose={() => setCreating(false)} /> : null}
    </>
  )
}

function CreateDialog({ onClose }) {
  const { api } = useAuth()
  const navigate = useNavigate()
  const action = useAction()
  const knowledge = useResource('/knowledge/resources')
  const guidance = (knowledge.data?.items || []).flatMap((r) =>
    r.variants
      .filter((v) => v.effectiveVersionId)
      .map((v) => ({
        id: v.effectiveVersionId,
        label: `${r.title}${r.variants.length > 1 ? ` (${v.name})` : ''}, version ${v.effectiveVersionNumber}`,
      })),
  )

  async function submit(form) {
    const { ok, result } = await action.run(
      () =>
        api('/inspections', {
          method: 'POST',
          body: {
            title: form.get('title'),
            projectId: form.get('projectId'),
            clientId: form.get('clientId') || undefined,
            guidanceVersionId: form.get('guidanceVersionId') || undefined,
          },
        }),
      'Inspection created',
    )
    if (ok) navigate(`/inspections/${result.inspection.id}`)
  }

  return (
    <FormDialog
      title="New inspection"
      submitLabel="Create inspection"
      busy={action.busy}
      error={action.error || knowledge.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field label="What is being inspected?">
        {(props) => <input {...props} name="title" required minLength={2} maxLength={200} />}
      </Field>
      <ScopeFields required />
      <Field label="Guidance to follow" hint="The exact version is kept with the inspection.">
        {(props) => (
          <select {...props} name="guidanceVersionId">
            <option value="">None</option>
            {guidance.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        )}
      </Field>
    </FormDialog>
  )
}

import { useDeferredValue, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ScopeFields } from '../components/ui/ScopeFields'
import { Empty, Field, FormDialog, Loaded, PageHeader, Status } from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { plural, scopeLabel, sentence } from '../lib/format'

const TYPES = ['guidance', 'procedure', 'playbook', 'lessons learned']

export function KnowledgePage() {
  const { can } = useAuth()
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [creating, setCreating] = useState(false)
  const search = useDeferredValue(query.trim().toLowerCase())
  const list = useResource('/knowledge/resources')

  return (
    <>
      <PageHeader title="Knowledge" intro="Guidance and procedures for the projects you work on.">
        {can('knowledge:create') ? (
          <button type="button" className="primary" onClick={() => setCreating(true)}>
            New resource
          </button>
        ) : null}
      </PageHeader>

      <div className="filters">
        <input
          type="search"
          aria-label="Search knowledge"
          placeholder="Search titles and descriptions"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select aria-label="Type" value={type} onChange={(event) => setType(event.target.value)}>
          <option value="">All types</option>
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {sentence(t)}
            </option>
          ))}
        </select>
      </div>

      <Loaded resource={list}>
        {(data) => {
          const items = data.items.filter(
            (r) =>
              (!type || r.type === type) &&
              (!search || `${r.title} ${r.description}`.toLowerCase().includes(search)),
          )
          if (!items.length) {
            return (
              <Empty>
                {data.items.length
                  ? 'Nothing matches. Try a shorter search or another type.'
                  : 'No resources are available for your projects yet.'}
              </Empty>
            )
          }
          return (
            <ul className="rows">
              {items.map((r) => (
                <li key={r.id}>
                  <div className="main">
                    <Link className="row-title" to={`/knowledge/${r.id}`}>
                      {r.title}
                    </Link>
                    <p className="muted small">{r.description || 'No description'}</p>
                    <p className="muted small">
                      {sentence(r.type)}, {scopeLabel(r)}
                      {r.variants.length > 1
                        ? `. Variants: ${r.variants.map((v) => v.name).join(', ')}`
                        : ''}
                    </p>
                  </div>
                  <div className="actions">
                    {r.draft_count ? (
                      <Status code="DRAFT" label={plural(r.draft_count, 'draft')} />
                    ) : null}
                    {r.in_review_count ? <Status code="IN_REVIEW" /> : null}
                    {r.variants
                      .filter((v) => v.effectiveVersionId)
                      .map((v) => (
                        <Status
                          key={v.id}
                          code="PUBLISHED"
                          label={`${r.variants.length > 1 ? `${v.name}, version` : 'Version'} ${v.effectiveVersionNumber}`}
                        />
                      ))}
                    {r.current_published_at ? null : <Status code="NONE" label="Not in effect" />}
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

  async function submit(form) {
    const { ok, result } = await action.run(
      () =>
        api('/knowledge/resources', {
          method: 'POST',
          body: {
            title: form.get('title'),
            type: form.get('type'),
            description: form.get('description'),
            variant: form.get('region').trim()
              ? { name: form.get('region').trim(), region: form.get('region').trim() }
              : undefined,
            initialContent: form.get('content'),
            projectId: form.get('projectId') || undefined,
            clientId: form.get('clientId') || undefined,
          },
        }),
      'Draft created',
    )
    if (ok) navigate(`/knowledge/${result.resource.id}`)
  }

  return (
    <FormDialog
      title="New resource"
      submitLabel="Create draft"
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field label="Title">
        {(props) => <input {...props} name="title" required minLength={2} maxLength={200} />}
      </Field>
      <div className="field-row">
        <Field label="Type">
          {(props) => (
            <select {...props} name="type">
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {sentence(t)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Region" hint="Leave empty if it applies everywhere.">
          {(props) => <input {...props} name="region" maxLength={64} />}
        </Field>
      </div>
      <Field label="Description">
        {(props) => <input {...props} name="description" maxLength={1000} />}
      </Field>
      <ScopeFields clientHint="Leave both empty to share with all staff." />
      <Field label="Content">{(props) => <textarea {...props} name="content" required />}</Field>
    </FormDialog>
  )
}

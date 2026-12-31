import { useState } from 'react'
import { ScopeFields } from '../components/ui/ScopeFields'
import { Empty, ErrorNote, Field, Loaded, PageHeader, Status } from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { plural } from '../lib/format'

export function MyAccessPage() {
  const { user } = useAuth()
  const scopes = useResource('/identity/scopes')
  const workspaces = useResource('/roles/me')

  return (
    <>
      <PageHeader title="My access" intro={`${user.email}, ${user.roleNames.join(', ')}`} />
      <div className="stack">
        <section>
          <h2>Organisation, projects and clients</h2>
          <Loaded resource={scopes}>
            {({ projects, clients, affiliation }) =>
              projects.length || clients.length || affiliation ? (
                <ul className="rows">
                  {affiliation ? (
                    <li>
                      <span className="row-title">{affiliation.organisationName}</span>
                      <span className="muted">Your organisation</span>
                    </li>
                  ) : null}
                  {projects.map((p) => (
                    <li key={p.id}>
                      <span className="row-title">
                        {p.name} ({p.id})
                      </span>
                      <span className="muted">{p.role || 'Member'}</span>
                    </li>
                  ))}
                  {clients.map((c) => (
                    <li key={c.id}>
                      <span className="row-title">
                        {c.name} ({c.id})
                      </span>
                      <span className="muted">{c.canReuse ? 'View and reuse' : 'View only'}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>You are not on any project yet. A security administrator can add you.</Empty>
              )
            }
          </Loaded>
        </section>
        <AccessCheck />
        <SharedSearch />
        <section>
          <h2>Role workspaces</h2>
          <Loaded resource={workspaces}>
            {({ access }) => (
              <ul className="rows">
                {access.map((w) => (
                  <li key={w.key}>
                    <div className="main">
                      <span className="row-title">{w.roleName}</span>
                      <p className="muted small">{w.description}</p>
                    </div>
                    <Status code={w.allowed ? 'ALLOW' : 'NONE'} label={w.allowed ? 'Open to you' : 'Closed'} />
                  </li>
                ))}
              </ul>
            )}
          </Loaded>
        </section>
      </div>
    </>
  )
}

function AccessCheck() {
  const { api } = useAuth()
  const action = useAction()
  const [decision, setDecision] = useState(null)

  async function check(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const params = new URLSearchParams({
      projectId: form.get('otherProject').trim().toUpperCase() || form.get('projectId'),
      clientId: form.get('clientId'),
    })
    const { ok, result } = await action.run(() => api(`/identity/access-check?${params}`))
    if (ok) setDecision(result)
  }

  return (
    <section>
      <h2>Check access</h2>
      <form className="panel" onSubmit={check}>
        <ScopeFields />
        <Field label="Another project" hint="Type an ID to check a project you are not on.">
          {(props) => <input {...props} name="otherProject" maxLength={64} />}
        </Field>
        <div className="actions">
          <button type="submit" disabled={action.busy}>
            Check access
          </button>
        </div>
        <ErrorNote error={action.error} />
        {decision ? (
          <div role="status">
            <Status
              code={decision.decision}
              label={
                decision.allowed
                  ? decision.canReuse
                    ? 'You can view and reuse'
                    : 'You can view'
                  : 'No access'
              }
            />
            <ul>
              {decision.conditions
                .filter((c) => c.required)
                .map((c) => (
                  <li key={c.code} className="small">
                    {c.passed ? 'Met' : 'Not met'}: {c.reason}
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
      </form>
    </section>
  )
}

function SharedSearch() {
  const [query, setQuery] = useState(null)
  const results = useResource(
    query === null ? null : `/identity/resources?q=${encodeURIComponent(query)}`,
  )

  return (
    <section>
      <h2>Search corporate records</h2>
      <form
        className="filters"
        onSubmit={(event) => {
          event.preventDefault()
          setQuery(new FormData(event.currentTarget).get('q').trim())
        }}
      >
        <input type="search" name="q" aria-label="Search corporate records" maxLength={120} />
        <button type="submit" style={{ flex: 'none' }}>
          Search
        </button>
      </form>
      {query === null ? (
        <p className="muted small">
          Only records you may open are counted. Leave the box empty to list them all.
        </p>
      ) : (
        <Loaded resource={results}>
          {(data) =>
            data.items.length ? (
              <>
                <p className="muted small">{plural(data.totalCount, 'record')}</p>
                <ul className="rows">
                  {data.items.map((r) => (
                    <li key={r.id}>
                      <div className="main">
                        <span className="row-title">{r.title}</span>
                        <p className="muted small">{r.specialistHistory}</p>
                      </div>
                      <span className="muted small">
                        {r.projectId} / {r.clientId}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <Empty>No records you can open match that search.</Empty>
            )
          }
        </Loaded>
      )}
    </section>
  )
}

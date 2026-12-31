import { useState } from 'react'
import { Empty, Loaded, PageHeader, Status } from '../components/ui/ui'
import { useResource } from '../hooks/useResource'
import { formatDateTime, sentence } from '../lib/format'

const PAGE_SIZE = 25
const OUTCOMES = ['ALLOW', 'DENY', 'SUCCESS', 'FAILURE']

export function AuditPage() {
  const [outcome, setOutcome] = useState('')
  const [page, setPage] = useState(0)
  const params = new URLSearchParams({ limit: PAGE_SIZE, offset: page * PAGE_SIZE })
  if (outcome) params.set('outcome', outcome)
  const logs = useResource(`/audit/logs?${params}`)
  const people = useResource('/identity/users')
  const names = new Map((people.data?.items || []).map((u) => [u.id, u.fullName]))
  const nameOf = (id) => (id ? names.get(id) || 'Unknown' : 'Nobody signed in')

  return (
    <>
      <PageHeader title="Audit log" intro="Every sign-in, access decision and change, newest first." />
      <div className="filters">
        <select
          aria-label="Outcome"
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value)
            setPage(0)
          }}
        >
          <option value="">All outcomes</option>
          {OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {sentence(o)}
            </option>
          ))}
        </select>
      </div>
      <Loaded resource={logs}>
        {(data) =>
          data.items.length ? (
            <>
              <div className="table-wrap" tabIndex={0} role="group" aria-label="Audit events">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">When</th>
                      <th scope="col">Event</th>
                      <th scope="col">By</th>
                      <th scope="col">Outcome</th>
                      <th scope="col">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((e) => (
                      <tr key={e.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.createdAt)}</td>
                        <td>
                          {sentence(e.eventType)}
                          {e.subjectUserId && e.subjectUserId !== e.actorUserId ? (
                            <p className="muted small">About {nameOf(e.subjectUserId)}</p>
                          ) : null}
                        </td>
                        <td>{nameOf(e.actorUserId)}</td>
                        <td>
                          <Status code={e.outcome} />
                        </td>
                        <td>
                          <details>
                            <summary className="small">Show</summary>
                            <p className="mono">{e.resource}</p>
                            <pre className="mono document">{JSON.stringify(e.metadata, null, 2)}</pre>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="page-header" style={{ marginTop: 14 }}>
                <span className="muted small">
                  {data.offset + 1} to {data.offset + data.items.length} of {data.total}
                </span>
                <div className="actions">
                  <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                    Newer
                  </button>
                  <button
                    type="button"
                    disabled={data.offset + data.items.length >= data.total}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Older
                  </button>
                </div>
              </div>
            </>
          ) : (
            <Empty>No events with that outcome.</Empty>
          )
        }
      </Loaded>
    </>
  )
}

import { useState } from 'react'
import { Empty, ErrorNote, Loaded, PageHeader } from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { plural, sentence } from '../lib/format'

export function ReportsPage() {
  const reports = useResource('/reports')
  const retention = useResource('/reports/retention-policies')

  return (
    <>
      <PageHeader title="Reports" intro="Monthly totals across every project. Small counts are hidden so no client's activity can be worked out." />
      <div className="stack">
        <Loaded resource={reports}>
          {(data) => <MonthlyReports items={data.items} onReleased={reports.reload} />}
        </Loaded>
        <Loaded resource={retention}>
          {(data) => (
            <section>
              <h2>How long records are kept</h2>
              <ul className="rows">
                {data.policies.map((p) => (
                  <li key={p.id}>
                    <div className="main">
                      <span className="row-title">{sentence(p.recordType)}</span>
                      <p className="muted small">{p.description}</p>
                    </div>
                    <span>{plural(p.retentionYears, 'year')}</span>
                  </li>
                ))}
              </ul>
              {data.automatedDeletionJobs ? null : (
                <p className="hint" style={{ marginTop: 10 }}>
                  Nothing is deleted automatically.
                </p>
              )}
            </section>
          )}
        </Loaded>
      </div>
    </>
  )
}

const monthName = (iso) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })

function MonthlyReports({ items, onReleased }) {
  const { api } = useAuth()
  const action = useAction()
  const [selectedId, setSelectedId] = useState(null)
  const [lastMonth] = useState(() => {
    const now = new Date()
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7)
  })
  const report = items.find((r) => r.id === selectedId) || items[0]
  const groups = [...new Set((report?.cells || []).map((c) => c.group))]

  async function release(event) {
    event.preventDefault()
    const month = new FormData(event.currentTarget).get('month')
    const { ok, result } = await action.run(
      () => api('/reports', { method: 'POST', body: { month } }),
      'Report ready',
    )
    if (ok) {
      setSelectedId(result.report.id)
      onReleased()
    }
  }

  return (
    <section>
      <h2>Monthly report</h2>
      <form className="filters" onSubmit={release}>
        <input
          type="month"
          name="month"
          aria-label="Month"
          required
          max={lastMonth}
          defaultValue={lastMonth}
          placeholder="YYYY-MM"
          pattern="\d{4}-\d{2}"
        />
        <button type="submit" className="primary" style={{ flex: 'none' }} disabled={action.busy}>
          Open report
        </button>
        {items.length > 1 ? (
          <select
            aria-label="Released reports"
            value={report.id}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {items.map((r) => (
              <option key={r.id} value={r.id}>
                {monthName(r.periodStart)}
              </option>
            ))}
          </select>
        ) : null}
      </form>
      <ErrorNote error={action.error} />
      {report ? (
        <>
          <h3>{monthName(report.periodStart)}</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Measure</th>
                  <th scope="col" className="num">
                    Count
                  </th>
                </tr>
              </thead>
              {groups.map((group) => (
                <tbody key={group}>
                  <tr>
                    <th scope="rowgroup" colSpan={2}>
                      {group}
                    </th>
                  </tr>
                  {report.cells
                    .filter((c) => c.group === group)
                    .map((c) => (
                      <tr key={c.label}>
                        <td>{c.total ? <strong>{c.label}</strong> : c.label}</td>
                        <td className="num">
                          {c.suppressed ? <span className="muted">Hidden</span> : c.count}
                        </td>
                      </tr>
                    ))}
                </tbody>
              ))}
            </table>
          </div>
          <p className="hint" style={{ marginTop: 10 }}>
            Counts under {report.minimumGroupSize} are hidden, along with any figure that would
            reveal them. A month is fixed once released, so later changes do not alter it.
          </p>
        </>
      ) : (
        <Empty>No report has been released yet. Choose a finished month.</Empty>
      )}
    </section>
  )
}

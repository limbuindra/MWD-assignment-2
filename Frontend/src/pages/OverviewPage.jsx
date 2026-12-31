import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BOOKING_ACCESS } from '../components/layout/navigation'
import { Empty, ErrorNote, PageHeader, Status } from '../components/ui/ui'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { formatDate, formatDateTime, formatRange, parseDate, plural, scopeLabel } from '../lib/format'

/** Turns the records a person can see into the steps that are theirs to take. */
function buildTasks({ user, can, resources, inspections, bookings, holds }) {
  const tasks = []
  const add = (id, to, title, detail, code, label) => tasks.push({ id, to, title, detail, code, label })

  for (const r of resources) {
    const to = `/knowledge/${r.id}`
    if (r.in_review_count && can('knowledge:review')) {
      add(`review-${r.id}`, to, r.title, scopeLabel(r), 'IN_REVIEW', 'Review')
    }
    if (r.draft_count && r.created_by === user.id) {
      add(`draft-${r.id}`, to, r.title, scopeLabel(r), 'DRAFT', 'Submit draft')
    }
    if (r.pending_withdrawal_count && can('knowledge:curate')) {
      add(`withdraw-${r.id}`, to, r.title, scopeLabel(r), 'PENDING', 'Decide withdrawal')
    }
  }
  for (const h of holds) {
    const detail = `${formatRange(h.start_at, h.end_at)}. Hold ends ${formatDateTime(h.expires_at)}`
    if (h.client_id && can('client:authorise')) {
      add(`hold-${h.id}`, '/bookings', h.specialist_name, detail, 'PENDING', 'Accept or reject')
    } else if (!h.client_id && can('booking:create', 'booking:manage')) {
      add(`hold-${h.id}`, '/bookings', h.specialist_name, detail, 'PENDING', 'Confirm hold')
    }
  }
  for (const b of bookings) {
    if (b.status === 'ACTIVE' && b.client_id && !b.client_accepted && can('client:authorise')) {
      const detail = formatRange(b.start_at, b.end_at)
      add(`accept-${b.id}`, '/bookings', b.specialist_name, detail, 'PENDING', 'Accept specialist')
    }
  }
  for (const i of inspections) {
    const to = `/inspections/${i.id}`
    const detail = scopeLabel(i)
    if (i.conflict_count) {
      if (can('project:manage')) add(`c-${i.id}`, to, i.title, detail, 'CONFLICT', 'Consolidate')
    } else if (i.held_count) {
      if (can('project:manage')) add(`h-${i.id}`, to, i.title, detail, 'HELD', 'Review held record')
    } else if (i.status === 'DRAFT' && i.inspector_id === user.id) {
      add(`d-${i.id}`, to, i.title, detail, 'DRAFT', 'Record findings')
    } else if (i.status === 'SUBMITTED' && can('inspection:sign')) {
      add(`s-${i.id}`, to, i.title, detail, 'SUBMITTED', 'Sign')
    }
  }
  return tasks
}

export function OverviewPage() {
  const { user, can } = useAuth()
  const [now] = useState(() => Date.now())
  const seesBookings = can(...BOOKING_ACCESS)
  const seesInspections = can('inspection:view')
  const knowledge = useResource('/knowledge/resources')
  const inspections = useResource(seesInspections ? '/inspections' : null)
  const bookings = useResource(seesBookings ? '/bookings' : null)

  const sources = [knowledge, inspections, bookings]
  const loading = sources.some((s) => s.loading)
  const error = sources.find((s) => s.error)?.error
  const tasks = buildTasks({
    user,
    can,
    resources: knowledge.data?.items || [],
    inspections: inspections.data?.items || [],
    bookings: bookings.data?.bookings || [],
    holds: bookings.data?.holds || [],
  })
  const upcoming = (bookings.data?.bookings || [])
    .filter((b) => b.status === 'ACTIVE' && parseDate(b.end_at).getTime() > now)
    .slice(0, 4)
  const recent = (knowledge.data?.items || [])
    .filter((r) => r.current_published_at)
    .sort((a, b) => parseDate(b.current_published_at) - parseDate(a.current_published_at))
    .slice(0, 4)

  return (
    <>
      <PageHeader
        title={`Hello, ${user.fullName.split(' ')[0]}`}
        intro={
          loading || error
            ? 'Checking what needs your attention.'
            : tasks.length
              ? `${plural(tasks.length, 'item')} waiting for you.`
              : 'Nothing is waiting for you.'
        }
      />
      <ErrorNote error={error} onRetry={() => sources.forEach((s) => s.reload())} />

      {tasks.length ? (
        <section>
          <h2>Waiting for you</h2>
          <ul className="rows">
            {tasks.map((task) => (
              <li key={task.id}>
                <div className="main">
                  <Link className="row-title" to={task.to}>
                    {task.title}
                  </Link>
                  <p className="muted small">{task.detail}</p>
                </div>
                <Status code={task.code} label={task.label} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {seesBookings && bookings.data ? (
        <section>
          <h2>Booked specialists</h2>
          {upcoming.length ? (
            <ul className="rows">
              {upcoming.map((b) => (
                <li key={b.id}>
                  <div className="main">
                    <span className="row-title">{b.specialist_name}</span>
                    <p className="muted small">{formatRange(b.start_at, b.end_at)}</p>
                  </div>
                  <span className="muted small">{scopeLabel(b)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No specialists are booked on your projects.</Empty>
          )}
        </section>
      ) : null}

      {knowledge.data ? (
        <section>
          <h2>Recently published guidance</h2>
          {recent.length ? (
            <ul className="rows">
              {recent.map((r) => (
                <li key={r.id}>
                  <div className="main">
                    <Link className="row-title" to={`/knowledge/${r.id}`}>
                      {r.title}
                    </Link>
                    <p className="muted small">{r.description}</p>
                  </div>
                  <span className="muted small">
                    {formatDate(r.current_published_at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No guidance has been published for your projects yet.</Empty>
          )}
        </section>
      ) : null}
    </>
  )
}

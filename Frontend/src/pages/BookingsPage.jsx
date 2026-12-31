import { useDeferredValue, useState } from 'react'
import { ScopeFields } from '../components/ui/ScopeFields'
import {
  Empty,
  ErrorNote,
  Field,
  FormDialog,
  Loaded,
  PageHeader,
  Status,
} from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import {
  daysFromNow,
  formatDateTime,
  formatRange,
  parseDate,
  scopeLabel,
  splitList,
  toLocalInput,
} from '../lib/format'

const DAY_MS = 24 * 60 * 60 * 1000
const TIMELINE_DAYS = 14

export function BookingsPage() {
  const { api, can } = useAuth()
  const list = useResource('/bookings')
  const action = useAction()
  const [dialog, setDialog] = useState(null)
  const close = () => setDialog(null)
  const done = () => {
    close()
    list.reload()
  }

  async function post(path, body, message) {
    const { ok } = await action.run(() => api(path, { method: 'POST', body }), message)
    // A refused change usually means the list is out of date, so refresh either way.
    list.reload()
    return ok
  }

  return (
    <>
      <PageHeader title="Bookings" intro="Hold a specialist for your project. The client's acceptance confirms the booking.">
        {can('booking:create', 'booking:manage') ? (
          <button type="button" className="primary" onClick={() => setDialog({ type: 'hold' })}>
            Hold a specialist
          </button>
        ) : null}
      </PageHeader>
      <ErrorNote error={action.error} />

      <Loaded resource={list}>
        {({ bookings, holds }) => {
          const active = bookings.filter((b) => b.status === 'ACTIVE')
          const past = bookings.filter((b) => b.status !== 'ACTIVE')
          return (
            <>
              <Timeline bookings={active} holds={holds} />

              <section>
                <h2>On hold</h2>
                {holds.length ? (
                  <ul className="rows">
                    {holds.map((h) => (
                      <li key={h.id}>
                        <div className="main">
                          <span className="row-title">{h.specialist_name}</span>
                          <p className="small">{formatRange(h.start_at, h.end_at)}</p>
                          <p className="muted small">
                            {scopeLabel(h)}, held by {h.requested_by_name || 'Unknown'} until{' '}
                            {formatDateTime(h.expires_at)}
                          </p>
                          <RequiredCerts types={h.required_cert_types} />
                        </div>
                        <div className="actions">
                          {h.client_id && can('client:authorise') ? (
                            <>
                              <button
                                type="button"
                                className="primary"
                                disabled={action.busy}
                                onClick={() =>
                                  post(
                                    `/bookings/holds/${h.id}/client-decision`,
                                    { decision: 'ACCEPTED' },
                                    'Specialist accepted and booking confirmed',
                                  )
                                }
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                className="danger"
                                onClick={() => setDialog({ type: 'reject', hold: h })}
                              >
                                Reject
                              </button>
                            </>
                          ) : null}
                          {can('booking:create', 'booking:manage') ? (
                            <>
                              {h.client_id ? null : (
                                <button
                                  type="button"
                                  className="primary"
                                  disabled={action.busy}
                                  onClick={() =>
                                    post(`/bookings/holds/${h.id}/confirm`, undefined, 'Booking confirmed')
                                  }
                                >
                                  Confirm
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={action.busy}
                                onClick={() =>
                                  post(`/bookings/holds/${h.id}/release`, undefined, 'Hold released')
                                }
                              >
                                Release
                              </button>
                            </>
                          ) : null}
                          {h.client_id ? <Status code="PENDING" label="Waiting for client" /> : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty>No specialists are on hold.</Empty>
                )}
              </section>

              <section>
                <h2>Confirmed</h2>
                {active.length ? (
                  <ul className="rows">
                    {active.map((b) => (
                      <li key={b.id}>
                        <div className="main">
                          <span className="row-title">{b.specialist_name}</span>
                          <p className="small">{formatRange(b.start_at, b.end_at)}</p>
                          <p className="muted small">
                            {scopeLabel(b)}, booked by {b.booked_by_name || 'Unknown'}
                          </p>
                          <RequiredCerts types={b.required_cert_types} />
                          {b.notes ? <p className="muted small">{b.notes}</p> : null}
                          {b.acceptances
                            .filter((a) => a.status === 'INVALIDATED')
                            .map((a) => (
                              <p key={a.id} className="muted small">
                                Earlier acceptance of {a.specialist_name} no longer applies.
                              </p>
                            ))}
                        </div>
                        <div className="actions">
                          {b.client_id && !b.client_accepted && can('client:authorise') ? (
                            <button
                              type="button"
                              className="primary"
                              disabled={action.busy}
                              onClick={() =>
                                post(`/bookings/${b.id}/client-acceptance`, {}, 'Specialist accepted')
                              }
                            >
                              Accept specialist
                            </button>
                          ) : null}
                          {can('booking:manage') ? (
                            <>
                              <button type="button" onClick={() => setDialog({ type: 'extend', booking: b })}>
                                Extend
                              </button>
                              <button type="button" onClick={() => setDialog({ type: 'replace', booking: b })}>
                                Replace
                              </button>
                              <button
                                type="button"
                                className="danger"
                                onClick={() => setDialog({ type: 'cancel', booking: b })}
                              >
                                Cancel
                              </button>
                            </>
                          ) : null}
                          {b.client_id ? (
                            <Status
                              code={b.client_accepted ? 'ACCEPTED' : 'PENDING'}
                              label={b.client_accepted ? 'Client accepted' : 'Needs client acceptance'}
                            />
                          ) : (
                            <Status code="ACTIVE" label="Internal" />
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty>No confirmed bookings on your projects.</Empty>
                )}
              </section>

              {past.length ? (
                <section>
                  <h2>Cancelled</h2>
                  <ul className="rows">
                    {past.map((b) => (
                      <li key={b.id}>
                        <span>{b.specialist_name}</span>
                        <span className="muted small">{formatRange(b.start_at, b.end_at)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </>
          )
        }}
      </Loaded>

      {dialog?.type === 'hold' ? <HoldDialog onClose={close} onDone={done} /> : null}
      {dialog?.type === 'extend' ? (
        <ExtendDialog booking={dialog.booking} onClose={close} onDone={done} />
      ) : null}
      {dialog?.type === 'replace' ? (
        <ReplaceDialog booking={dialog.booking} onClose={close} onDone={done} />
      ) : null}
      {dialog?.type === 'cancel' ? (
        <ReasonDialog
          title={`Cancel ${dialog.booking.specialist_name}'s booking?`}
          submitLabel="Cancel booking"
          path={`/bookings/${dialog.booking.id}/cancel`}
          toBody={(reason) => ({ reason })}
          message="Booking cancelled"
          onClose={close}
          onDone={done}
        />
      ) : null}
      {dialog?.type === 'reject' ? (
        <ReasonDialog
          title={`Reject ${dialog.hold.specialist_name}?`}
          submitLabel="Reject specialist"
          path={`/bookings/holds/${dialog.hold.id}/client-decision`}
          toBody={(note) => ({ decision: 'REJECTED', note })}
          message="Specialist rejected and hold released"
          onClose={close}
          onDone={done}
        />
      ) : null}
    </>
  )
}

/** Two weeks from today, one row per specialist with something booked. */
function Timeline({ bookings, holds }) {
  const [start] = useState(() => daysFromNow(0, 0))
  const days = Array.from({ length: TIMELINE_DAYS }, (_, i) => {
    const date = new Date(start)
    date.setDate(date.getDate() + i)
    return date
  })
  const windowMs = TIMELINE_DAYS * DAY_MS
  const rows = new Map()

  for (const [entries, held] of [
    [bookings, false],
    [holds, true],
  ]) {
    for (const e of entries) {
      const from = Math.max(0, parseDate(e.start_at) - start)
      const to = Math.min(windowMs, parseDate(e.end_at) - start)
      if (to <= 0 || from >= windowMs) continue
      if (!rows.has(e.specialist_id)) rows.set(e.specialist_id, { name: e.specialist_name, bars: [] })
      rows.get(e.specialist_id).bars.push({
        id: e.id,
        held,
        label: e.project_id || 'Internal',
        title: `${held ? 'Held' : 'Booked'}, ${formatRange(e.start_at, e.end_at)}`,
        left: `${(from / windowMs) * 100}%`,
        width: `${((to - from) / windowMs) * 100}%`,
      })
    }
  }
  if (!rows.size) return null

  return (
    <section>
      <h2>Next two weeks</h2>
      <p className="hint" style={{ marginBottom: 10 }}>
        Dashed bars are holds that are not confirmed yet.
      </p>
      <div className="table-wrap" tabIndex={0} role="group" aria-label="Booking timeline">
        <div className="timeline">
          <div className="timeline-row" aria-hidden="true">
            <span className="timeline-name" />
            <div className="timeline-days">
              {days.map((d) => (
                <span key={d.getTime()}>
                  {d.toLocaleDateString(undefined, { weekday: 'short' })}
                  <br />
                  {d.getDate()}
                </span>
              ))}
            </div>
          </div>
          {[...rows].map(([id, row]) => (
            <div key={id} className="timeline-row">
              <span className="timeline-name">{row.name}</span>
              <div className="timeline-track">
                {days.map((d) => (
                  <i key={d.getTime()} className={[0, 6].includes(d.getDay()) ? 'weekend' : ''} />
                ))}
                {row.bars.map((bar) => (
                  <span
                    key={bar.id}
                    className={bar.held ? 'bar held' : 'bar'}
                    style={{ left: bar.left, width: bar.width }}
                    title={bar.title}
                  >
                    {bar.label}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function RequiredCerts({ types }) {
  return types.length ? <p className="muted small">Needs {types.join(', ')}</p> : null
}

function whyUnavailable(s) {
  if (!s.eligibility.available) return 'unavailable'
  if (s.eligibility.missingCertTypes.length) {
    return `no verified ${s.eligibility.missingCertTypes.join(', ')} for these dates`
  }
  if (!s.eligibility.certValid) return 'no verified certification for these dates'
  if (!s.eligibility.experienced) return 'not enough experience'
  return 'already booked'
}

/** Specialists for an interval; anyone who cannot be booked is listed with the reason. */
function SpecialistSelect({ startAt, endAt, exclude, name, certTypes = '' }) {
  const valid = startAt && endAt && startAt < endAt
  const list = useResource(
    valid ? `/specialists?${new URLSearchParams({ from: startAt, to: endAt, certTypes })}` : null,
  )
  const items = (list.data?.items || []).filter((s) => s.id !== exclude)
  const none = list.data && !items.some((s) => s.bookable)

  return (
    <>
      <Field
        label="Specialist"
        hint={
          !valid
            ? 'Choose an end after the start to see who is free.'
            : none
              ? 'Nobody is free and certified for the whole period. Try other dates.'
              : 'Certification must cover the whole period.'
        }
      >
        {(props) => (
          <select {...props} name={name} required disabled={!list.data}>
            <option value="">{list.loading ? 'Checking availability…' : 'Choose a specialist'}</option>
            {items.map((s) => (
              <option key={s.id} value={s.id} disabled={!s.bookable}>
                {s.fullName} ({s.bookable ? s.skills.join(', ') : whyUnavailable(s)})
              </option>
            ))}
          </select>
        )}
      </Field>
      <ErrorNote error={list.error} onRetry={list.reload} />
    </>
  )
}

const toIso = (local) => {
  const date = new Date(local)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

function HoldDialog({ onClose, onDone }) {
  const { api } = useAuth()
  const action = useAction()
  const [start, setStart] = useState(() => toLocalInput(daysFromNow(1, 9)))
  const [end, setEnd] = useState(() => toLocalInput(daysFromNow(2, 17)))
  const [certTypes, setCertTypes] = useState('')
  const certQuery = useDeferredValue(certTypes)
  const startAt = toIso(start)
  const endAt = toIso(end)
  const nextFree = action.error?.details?.nextFree

  async function submit(form) {
    const { ok } = await action.run(
      () =>
        api('/bookings/holds', {
          method: 'POST',
          body: {
            specialistId: form.get('specialistId'),
            projectId: form.get('projectId'),
            clientId: form.get('clientId') || undefined,
            urgency: form.get('urgency'),
            requiredCertTypes: splitList(certTypes),
            startAt,
            endAt,
          },
        }),
      'Specialist held',
    )
    if (ok) onDone()
  }

  return (
    <FormDialog
      title="Hold a specialist"
      submitLabel="Place hold"
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <ScopeFields required clientHint="If set, the client must accept the specialist." />
      <div className="field-row">
        <Field label="Start">
          {(props) => (
            <input {...props} type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
          )}
        </Field>
        <Field label="End">
          {(props) => (
            <input
              {...props}
              type="datetime-local"
              required
              min={start}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          )}
        </Field>
      </div>
      <Field label="Certifications needed" hint="Optional. Separate with commas, for example NDT-L3.">
        {(props) => (
          <input
            {...props}
            value={certTypes}
            maxLength={400}
            onChange={(e) => setCertTypes(e.target.value)}
          />
        )}
      </Field>
      <SpecialistSelect name="specialistId" startAt={startAt} endAt={endAt} certTypes={certQuery} />
      <Field label="Urgency">
        {(props) => (
          <select {...props} name="urgency">
            <option value="STANDARD">Standard, held for 48 hours</option>
            <option value="URGENT">Urgent, held for 4 hours</option>
          </select>
        )}
      </Field>
      {nextFree ? (
        <button
          type="button"
          onClick={() => {
            setStart(toLocalInput(nextFree.startAt))
            setEnd(toLocalInput(nextFree.endAt))
            action.clearError()
          }}
        >
          Use next free slot: {formatDateTime(nextFree.startAt)}
        </button>
      ) : null}
    </FormDialog>
  )
}

function ExtendDialog({ booking, onClose, onDone }) {
  const { api } = useAuth()
  const action = useAction()

  async function submit(form) {
    const { ok } = await action.run(
      () =>
        api(`/bookings/${booking.id}/extend`, {
          method: 'POST',
          body: { newEndAt: toIso(form.get('end')) },
        }),
      'Booking extended',
    )
    if (ok) onDone()
  }

  return (
    <FormDialog
      title={`Extend ${booking.specialist_name}'s booking`}
      submitLabel="Extend booking"
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field label="New end" hint={`Currently ends ${formatDateTime(booking.end_at)}.`}>
        {(props) => (
          <input
            {...props}
            type="datetime-local"
            name="end"
            required
            min={toLocalInput(booking.end_at)}
            defaultValue={toLocalInput(new Date(parseDate(booking.end_at).getTime() + DAY_MS))}
          />
        )}
      </Field>
    </FormDialog>
  )
}

function ReplaceDialog({ booking, onClose, onDone }) {
  const { api } = useAuth()
  const action = useAction()

  async function submit(form) {
    const { ok } = await action.run(
      () =>
        api(`/bookings/${booking.id}/replace`, {
          method: 'POST',
          body: { newSpecialistId: form.get('newSpecialistId'), reason: form.get('reason') },
        }),
      (result) =>
        result.clientAcceptanceInvalidated
          ? 'Specialist replaced. The client must accept again.'
          : 'Specialist replaced',
    )
    if (ok) onDone()
  }

  return (
    <FormDialog
      title={`Replace ${booking.specialist_name}`}
      submitLabel="Replace specialist"
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      {booking.client_accepted ? (
        <div className="note wait">The client accepted {booking.specialist_name} and must accept the replacement too.</div>
      ) : null}
      <SpecialistSelect
        name="newSpecialistId"
        startAt={booking.start_at}
        endAt={booking.end_at}
        exclude={booking.specialist_id}
        certTypes={booking.required_cert_types.join(',')}
      />
      <Field label="Reason">
        {(props) => <input {...props} name="reason" required maxLength={500} />}
      </Field>
    </FormDialog>
  )
}

function ReasonDialog({ title, submitLabel, path, toBody, message, onClose, onDone }) {
  const { api } = useAuth()
  const action = useAction()

  async function submit(form) {
    const { ok } = await action.run(
      () => api(path, { method: 'POST', body: toBody(form.get('reason')) }),
      message,
    )
    if (ok) onDone()
  }

  return (
    <FormDialog
      title={title}
      submitLabel={submitLabel}
      danger
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field label="Reason">
        {(props) => <input {...props} name="reason" required minLength={3} maxLength={500} />}
      </Field>
    </FormDialog>
  )
}

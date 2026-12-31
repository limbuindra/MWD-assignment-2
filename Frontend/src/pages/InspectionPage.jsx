import { use, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Empty,
  ErrorNote,
  Field,
  FormDialog,
  Loaded,
  PageHeader,
  Status,
} from '../components/ui/ui'
import { ToastContext } from '../context/contexts'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useQueue } from '../hooks/useQueue'
import { useResource } from '../hooks/useResource'
import { formatDateTime, scopeLabel, sentence, shortHash } from '../lib/format'

const CONDITIONS = ['GOOD', 'FAIR', 'POOR', 'UNSAFE']
const SYNC_LABELS = { SYNCED: 'Received', CONFLICT: 'Conflict', HOLD_REVIEW: 'Held for review' }
const RESULT_MESSAGES = {
  SYNCED: 'Record submitted',
  CONFLICT: 'Submitted, but it conflicts with another record',
  HOLD_REVIEW: 'Submitted and held for review because your access is suspended',
}

export function InspectionPage() {
  const { id } = useParams()
  const { syncCount } = useQueue()
  const detail = useResource(`/inspections/${id}`)
  const { reload } = detail

  // A queued record may have been delivered in the background.
  useEffect(() => {
    if (syncCount) reload()
  }, [syncCount, reload])

  return (
    <Loaded key={id} resource={detail}>
      {(data) => <InspectionDetail {...data} reload={reload} />}
    </Loaded>
  )
}

function InspectionDetail({
  inspection,
  guidance,
  submissions,
  revisions,
  consolidatedRecords,
  unresolvedConflicts,
  reload,
}) {
  const { user, can, api } = useAuth()
  const action = useAction()
  const [dialog, setDialog] = useState(null)
  const signed = inspection.status === 'SIGNED'
  const held = submissions.some((s) => s.sync_status === 'HOLD_REVIEW')
  const latest = submissions.findLast((s) => s.sync_status !== 'HOLD_REVIEW')
  const canSign = can('inspection:sign') && inspection.status === 'SUBMITTED'

  async function change(path, message) {
    const { ok } = await action.run(() => api(path, { method: 'POST' }), message)
    if (ok) reload()
  }

  return (
    <div className="stack">
      <div>
        <PageHeader
          title={inspection.title}
          intro={`${inspection.inspector_name || 'Unassigned'}, ${scopeLabel(inspection)}`}
        >
          <Status code={inspection.status} />
          {canSign ? (
            <button
              type="button"
              className="primary"
              disabled={unresolvedConflicts > 0 || held}
              onClick={() => setDialog('sign')}
            >
              Sign inspection
            </button>
          ) : null}
        </PageHeader>
        <ErrorNote error={action.error} />
        {signed ? (
          <div className="note good">
            Signed by {inspection.signed_by_name || 'Unknown'} on {formatDateTime(inspection.signed_at)}.
            The record can no longer change.
          </div>
        ) : null}
        {unresolvedConflicts ? (
          <div className="note bad">
            <span>
              Two or more records were made from the same starting point. A project manager must
              consolidate them before signing.
            </span>
            {can('project:manage') ? (
              <button type="button" className="link" onClick={() => setDialog('consolidate')}>
                Consolidate
              </button>
            ) : null}
          </div>
        ) : null}
        {guidance && !signed && !guidance.is_current_effective ? (
          <div className="note wait">
            <span>
              Version {guidance.version_number} of “{guidance.title}” is no longer in effect.
            </span>
            <Link to={`/knowledge/${guidance.resource_id}`}>See the latest</Link>
          </div>
        ) : null}
      </div>

      {!signed && can('inspection:create') ? (
        <RecordForm inspection={inspection} latest={latest} onSubmitted={reload} />
      ) : null}

      <section>
        <h2>Records</h2>
        {submissions.length ? (
          <ul className="rows">
            {submissions.toReversed().map((s) => (
              <li key={s.id}>
                <div className="main">
                  <p>
                    {s.payload.condition ? <strong>{sentence(s.payload.condition)}. </strong> : null}
                    {s.payload.observations || 'No observations'}
                  </p>
                  <p className="muted small">
                    {s.submitted_by_name || 'Unknown'}, recorded{' '}
                    {formatDateTime(s.payload.recordedAt || s.created_at)}, received{' '}
                    {formatDateTime(s.created_at)}
                  </p>
                </div>
                <div className="actions">
                  {s.sync_status === 'HOLD_REVIEW' &&
                  can('project:manage', 'identity:suspend') &&
                  s.submitted_by !== user.id ? (
                    <button
                      type="button"
                      disabled={action.busy}
                      onClick={() => change(`/inspections/submissions/${s.id}/release`, 'Record released')}
                    >
                      Release
                    </button>
                  ) : null}
                  <Status code={s.sync_status} label={SYNC_LABELS[s.sync_status]} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No records have been submitted yet.</Empty>
        )}
      </section>

      {consolidatedRecords.length ? (
        <section>
          <h2>Consolidated records</h2>
          <ul className="rows">
            {consolidatedRecords.map((c) => (
              <li key={c.id}>
                <div className="main">
                  <p>{c.summary}</p>
                  <p className="muted small">
                    {c.consolidated_by_name || 'Unknown'}, {formatDateTime(c.created_at)}, combines{' '}
                    {c.source_revision_ids.length} records. The originals are kept.
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {guidance ? (
        <section>
          <h2>Guidance used</h2>
          <div className="panel">
            <p>
              <Link to={`/knowledge/${guidance.resource_id}`}>{guidance.title}</Link>, version{' '}
              {guidance.version_number}{' '}
              <span className="mono muted">{shortHash(inspection.guidance_content_hash)}</span>
            </p>
            <pre className="document">{guidance.content}</pre>
          </div>
        </section>
      ) : null}

      <EvidenceSection inspectionId={inspection.id} status={inspection.status} />

      {dialog === 'sign' ? (
        <FormDialog
          title="Sign this inspection?"
          submitLabel="Sign inspection"
          busy={action.busy}
          error={action.error}
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            await change(`/inspections/${inspection.id}/sign`, 'Inspection signed')
            setDialog(null)
          }}
        >
          <p>Your name and the time are recorded. No one can add or change records afterwards.</p>
        </FormDialog>
      ) : null}
      {dialog === 'consolidate' ? (
        <ConsolidateDialog
          inspection={inspection}
          revisions={revisions.filter((r) => r.unresolved)}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null)
            reload()
          }}
        />
      ) : null}
    </div>
  )
}

function RecordForm({ inspection, latest, onSubmitted }) {
  const { submit } = useQueue()
  const notify = use(ToastContext)
  const [observations, setObservations] = useState('')
  const [condition, setCondition] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setBusy(true)
    const result = await submit({
      inspectionId: inspection.id,
      inspectionTitle: inspection.title,
      latestSubmissionId: latest?.submission_id,
      payload: { observations, condition, recordedAt: new Date().toISOString() },
    })
    setBusy(false)
    setObservations('')
    setCondition('')
    if (result.queued) notify('Saved on this device. It will be sent when you are back online.')
    else if (!result.error) {
      notify(RESULT_MESSAGES[result.status])
      onSubmitted()
    }
  }

  return (
    <section>
      <h2>Add a record</h2>
      <form className="panel" onSubmit={handleSubmit}>
        <Field label="Observations" hint="If you lose connection, this is kept on your device.">
          {(props) => (
            <textarea
              {...props}
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              required
            />
          )}
        </Field>
        <Field label="Condition">
          {(props) => (
            <select {...props} value={condition} onChange={(e) => setCondition(e.target.value)} required>
              <option value="">Choose</option>
              {CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {sentence(c)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Submitting…' : 'Submit record'}
          </button>
        </div>
      </form>
    </section>
  )
}

function ConsolidateDialog({ inspection, revisions, onClose, onDone }) {
  const { api } = useAuth()
  const action = useAction()

  async function submit(form) {
    const { ok } = await action.run(
      () =>
        api(`/inspections/${inspection.id}/consolidate`, {
          method: 'POST',
          body: { summary: form.get('summary'), sourceRevisionIds: form.getAll('revision') },
        }),
      'Records consolidated',
    )
    if (ok) onDone()
  }

  return (
    <FormDialog
      title="Consolidate records"
      submitLabel="Save consolidated record"
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      {revisions.map((r) => (
        <label key={r.id} className="check">
          <input type="checkbox" name="revision" value={r.id} defaultChecked />
          <span>
            {r.revision_data.observations || r.reason}
            <br />
            <span className="muted small">
              {r.author_name || 'Unknown'}, {formatDateTime(r.revision_data.recordedAt || r.created_at)}
            </span>
          </span>
        </label>
      ))}
      <Field label="Agreed finding" hint="Saved as a separate record. The originals stay as they are.">
        {(props) => <textarea {...props} name="summary" required minLength={3} maxLength={1000} />}
      </Field>
    </FormDialog>
  )
}

function EvidenceSection({ inspectionId, status }) {
  const [open, setOpen] = useState(false)
  // The status in the query reloads the trail when the inspection moves on.
  const evidence = useResource(open ? `/evidence/inspection/${inspectionId}?at=${status}` : null)

  return (
    <section>
      <h2>Evidence</h2>
      {open ? (
        <Loaded resource={evidence}>
          {(data) => (
            <>
              {data.missingEvidence.length ? (
                <div className="note wait">
                  Missing: {data.missingEvidence.map(sentence).join(', ')}
                </div>
              ) : null}
              {data.auditEvents.length ? (
                <ul className="rows">
                  {data.auditEvents.map((e) => (
                    <li key={e.id}>
                      <span>{sentence(e.event_type)}</span>
                      <span className="muted small">{formatDateTime(e.created_at)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </Loaded>
      ) : (
        <button type="button" onClick={() => setOpen(true)}>
          Show evidence trail
        </button>
      )}
    </section>
  )
}

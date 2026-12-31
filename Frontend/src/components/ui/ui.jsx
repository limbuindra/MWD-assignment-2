import { useEffect, useId, useRef } from 'react'
import { sentence } from '../../lib/format'

const TONES = {
  PUBLISHED: 'good',
  SIGNED: 'good',
  ACTIVE: 'good',
  ACCEPTED: 'good',
  SYNCED: 'good',
  ALLOW: 'good',
  SUCCESS: 'good',
  APPROVE: 'good',
  AVAILABLE: 'good',
  VERIFIED: 'good',
  CONFIRMED: 'good',
  IN_REVIEW: 'wait',
  PENDING: 'wait',
  SUBMITTED: 'wait',
  HELD: 'wait',
  HOLD_REVIEW: 'wait',
  CONFLICT: 'bad',
  REJECTED: 'bad',
  REJECT: 'bad',
  DENY: 'bad',
  FAILURE: 'bad',
  SUSPENDED: 'bad',
  REVOKED: 'bad',
  EXPIRED: 'bad',
}

export function Status({ code, label }) {
  return <span className={`status ${TONES[code] || 'plain'}`}>{label || sentence(code)}</span>
}

export function PageHeader({ title, intro, children }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {intro ? <p className="muted">{intro}</p> : null}
      </div>
      {children ? <div className="actions">{children}</div> : null}
    </header>
  )
}

export function ErrorNote({ error, onRetry }) {
  if (!error) return null
  return (
    <div className="note bad" role="alert">
      <span>{error.message || error}</span>
      {onRetry ? (
        <button type="button" className="link" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  )
}

export function Empty({ children }) {
  return <p className="empty">{children}</p>
}

/** Shows loading and error states until a resource has data. */
export function Loaded({ resource, children }) {
  if (resource.data) {
    return (
      <>
        <ErrorNote error={resource.error} onRetry={resource.reload} />
        {children(resource.data)}
      </>
    )
  }
  if (resource.error) return <ErrorNote error={resource.error} onRetry={resource.reload} />
  return <p className="empty">Loading…</p>
}

/** Label and hint wired to a single input, select or textarea given as a render function. */
export function Field({ label, hint, children }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint ? (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** Modal form. Mount it to open; `onClose` runs on Escape, Cancel or the caller's success. */
export function FormDialog({ title, submitLabel, busy, error, onSubmit, onClose, danger, children }) {
  const ref = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit(new FormData(event.currentTarget))
        }}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
        <ErrorNote error={error} />
        <div className="actions end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={danger ? 'danger' : 'primary'} disabled={busy}>
            {busy ? 'Working…' : submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  )
}

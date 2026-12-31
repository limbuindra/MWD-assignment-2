import { useState } from 'react'
import { Empty, ErrorNote, Field, FormDialog, Loaded, PageHeader, Status } from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { formatDate, sentence } from '../lib/format'

const PROJECT = 'PROJECT_SYSTEM'
const CLIENT = 'CLIENT_AUTHORISATION_LIST'
const SCOPE_NAMES = {
  USER: 'All access',
  PROJECT_ASSIGNMENT: 'Project',
  CLIENT_AUTHORISATION: 'Client',
}

export function PeoplePage() {
  const { user } = useAuth()
  const users = useResource('/identity/users')
  const directory = useResource('/identity/directory')
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState(null)
  const needle = query.trim().toLowerCase()
  const close = () => setDialog(null)
  const dialogProps = {
    directory: directory.data || { organisations: [], projects: [] },
    onClose: close,
    onDone: () => {
      close()
      users.reload()
    },
  }

  return (
    <>
      <PageHeader
        title="People and access"
        intro="Access needs an active employment record, project membership and, for client work, client authorisation."
      />
      <div className="filters">
        <input
          type="search"
          aria-label="Search people"
          placeholder="Search name, email or role"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <Loaded resource={users}>
        {(data) => {
          const items = data.items.filter((u) =>
            `${u.fullName} ${u.email} ${u.roleNames.join(' ')}`.toLowerCase().includes(needle),
          )
          if (!items.length) return <Empty>No one matches that search.</Empty>
          return (
            <ul className="rows">
              {items.map((u) => (
                <li key={u.id}>
                  <div className="main">
                    <span className="row-title">{u.fullName}</span>
                    <p className="muted small">
                      {u.roleNames.join(', ')}, {u.email}
                    </p>
                    <p className="small">
                      {u.affiliation
                        ? `${u.affiliation.organisationName}. `
                        : 'No organisation recorded. '}
                      {describeAccess(u.authorities)}
                    </p>
                    {u.suspensions.map((s) => (
                      <p key={s.id} className="small">
                        <Status
                          code="SUSPENDED"
                          label={`${SCOPE_NAMES[s.scopeType]} ${s.projectId || s.clientId || ''} suspended`}
                        />{' '}
                        {s.reason}
                        {s.expiresAt ? `, until ${formatDate(s.expiresAt)}` : ''}{' '}
                        {u.id === user.id ? null : (
                          <button
                            type="button"
                            className="link"
                            onClick={() => setDialog({ type: 'lift', person: u, suspension: s })}
                          >
                            Lift
                          </button>
                        )}
                      </p>
                    ))}
                  </div>
                  {u.id === user.id ? (
                    <span className="muted small">You</span>
                  ) : (
                    <div className="actions">
                      <button type="button" onClick={() => setDialog({ type: 'access', person: u })}>
                        Change access
                      </button>
                      <button
                        type="button"
                        onClick={() => setDialog({ type: 'organisation', person: u })}
                      >
                        Organisation
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => setDialog({ type: 'suspend', person: u })}
                      >
                        Suspend
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )
        }}
      </Loaded>
      <ErrorNote error={directory.error} onRetry={directory.reload} />
      {dialog?.type === 'access' ? <AccessDialog person={dialog.person} {...dialogProps} /> : null}
      {dialog?.type === 'organisation' ? (
        <OrganisationDialog person={dialog.person} {...dialogProps} />
      ) : null}
      {dialog?.type === 'suspend' ? <SuspendDialog person={dialog.person} {...dialogProps} /> : null}
      {dialog?.type === 'lift' ? (
        <LiftDialog person={dialog.person} suspension={dialog.suspension} {...dialogProps} />
      ) : null}
    </>
  )
}

function describeAccess(authorities) {
  const scoped = authorities.filter((a) => a.source !== 'HR')
  if (!scoped.length) return 'Not on any project.'
  return scoped
    .map((a) => {
      const name = a.projectId || a.clientId
      if (a.status !== 'ACTIVE') return `${name} (${sentence(a.status).toLowerCase()})`
      return a.clientId ? `${name} (${a.canReuse ? 'view and reuse' : 'view'})` : name
    })
    .join(', ')
}

function useSave(onDone) {
  const { api } = useAuth()
  const action = useAction()
  const save = async (path, options, message) => {
    const { ok } = await action.run(() => api(path, options), message)
    if (ok) onDone()
  }
  return { save, state: { busy: action.busy, error: action.error } }
}

function ScopeSelect({ label, options }) {
  return (
    <Field label={label}>
      {(props) => (
        <select {...props} name="scopeId" required>
          <option value="">Choose one</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({o.id})
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

const clientsIn = (directory) => directory.organisations.filter((o) => o.kind === 'CLIENT')

function OrganisationDialog({ person, directory, onClose, onDone }) {
  const { save, state } = useSave(onDone)
  return (
    <FormDialog
      title={`Organisation for ${person.fullName}`}
      submitLabel="Save organisation"
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        save(
          `/identity/users/${person.id}/affiliation`,
          {
            method: 'PUT',
            body: { organisationId: form.get('organisationId'), role: form.get('role') },
          },
          'Organisation saved',
        )
      }
    >
      <Field label="Organisation" hint="They can withdraw or restrict sections this organisation owns.">
        {(props) => (
          <select
            {...props}
            name="organisationId"
            required
            defaultValue={person.affiliation?.organisationId || ''}
          >
            <option value="">Choose one</option>
            {directory.organisations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({sentence(o.kind).toLowerCase()})
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Role there" hint="The previous organisation stays on record.">
        {(props) => (
          <input
            {...props}
            name="role"
            required
            minLength={2}
            maxLength={100}
            defaultValue={person.affiliation?.role || person.roleNames[0]}
          />
        )}
      </Field>
    </FormDialog>
  )
}

function AccessDialog({ person, directory, onClose, onDone }) {
  const { save, state } = useSave(onDone)
  const [source, setSource] = useState(PROJECT)
  const isProject = source === PROJECT

  return (
    <FormDialog
      title={`Change access for ${person.fullName}`}
      submitLabel="Save access"
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        save(
          `/identity/users/${person.id}/authority`,
          {
            method: 'PUT',
            body: {
              source,
              scopeId: form.get('scopeId'),
              status: form.get('level') === 'REVOKED' ? 'REVOKED' : 'ACTIVE',
              canReuse: form.get('level') === 'REUSE',
            },
          },
          'Access saved',
        )
      }
    >
      <Field label="Type">
        {(props) => (
          <select {...props} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value={PROJECT}>Project membership</option>
            <option value={CLIENT}>Client authorisation</option>
          </select>
        )}
      </Field>
      <ScopeSelect
        label={isProject ? 'Project' : 'Client'}
        options={isProject ? directory.projects : clientsIn(directory)}
      />
      <Field label="Access">
        {(props) => (
          <select {...props} key={source} name="level">
            <option value="VIEW">{isProject ? 'Member' : 'View only'}</option>
            {isProject ? null : <option value="REUSE">View and reuse</option>}
            <option value="REVOKED">Remove access</option>
          </select>
        )}
      </Field>
    </FormDialog>
  )
}

function SuspendDialog({ person, directory, onClose, onDone }) {
  const { save, state } = useSave(onDone)
  const [scopeType, setScopeType] = useState('USER')

  return (
    <FormDialog
      title={`Suspend ${person.fullName}`}
      submitLabel="Suspend access"
      danger
      {...state}
      onClose={onClose}
      onSubmit={(form) => {
        const until = form.get('until')
        const scopeId = form.get('scopeId')
        save(
          '/identity/suspend',
          {
            method: 'POST',
            body: {
              userId: person.id,
              scopeType,
              reason: form.get('reason'),
              projectId: scopeType === 'PROJECT_ASSIGNMENT' ? scopeId : undefined,
              clientId: scopeType === 'CLIENT_AUTHORISATION' ? scopeId : undefined,
              expiresAt: until ? new Date(`${until}T23:59:59`).toISOString() : undefined,
            },
          },
          'Access suspended',
        )
      }}
    >
      <Field label="What to suspend" hint="Takes effect immediately, including for open sessions.">
        {(props) => (
          <select {...props} value={scopeType} onChange={(e) => setScopeType(e.target.value)}>
            <option value="USER">All access</option>
            <option value="PROJECT_ASSIGNMENT">One project</option>
            <option value="CLIENT_AUTHORISATION">One client</option>
          </select>
        )}
      </Field>
      {scopeType === 'USER' ? null : (
        <ScopeSelect
          label={scopeType === 'PROJECT_ASSIGNMENT' ? 'Project' : 'Client'}
          options={scopeType === 'PROJECT_ASSIGNMENT' ? directory.projects : clientsIn(directory)}
        />
      )}
      <Field label="Reason">
        {(props) => <input {...props} name="reason" required minLength={3} maxLength={500} />}
      </Field>
      <Field label="Until" hint="Leave empty to suspend until someone lifts it.">
        {(props) => <input {...props} type="date" name="until" />}
      </Field>
    </FormDialog>
  )
}

function LiftDialog({ person, suspension, onClose, onDone }) {
  const { save, state } = useSave(onDone)
  return (
    <FormDialog
      title={`Restore access for ${person.fullName}`}
      submitLabel="Lift suspension"
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        save(
          `/identity/suspensions/${suspension.id}/lift`,
          { method: 'POST', body: { reason: form.get('reason') } },
          'Suspension lifted',
        )
      }
    >
      <p>Suspended because: {suspension.reason}</p>
      <Field label="Why it can be lifted">
        {(props) => <input {...props} name="reason" required minLength={3} maxLength={500} />}
      </Field>
    </FormDialog>
  )
}

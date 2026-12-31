import { useResource } from '../../hooks/useResource'
import { ErrorNote, Field } from './ui'

/** Project and client pickers limited to the scopes the signed-in user may act on. */
export function ScopeFields({ required = false, clientHint }) {
  const scopes = useResource('/identity/scopes')
  const projects = scopes.data?.projects || []
  const clients = scopes.data?.clients || []

  return (
    <>
      <div className="field-row">
        <Field label="Project">
          {(props) => (
            <select {...props} name="projectId" required={required}>
              <option value="">{required ? 'Choose a project' : 'None'}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.id})
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Client" hint={clientHint}>
          {(props) => (
            <select {...props} name="clientId">
              <option value="">None</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.id})
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <ErrorNote error={scopes.error} onRetry={scopes.reload} />
      {required && scopes.data && !projects.length ? (
        <div className="note wait">
          You are not on any project yet. Ask a security administrator to add you.
        </div>
      ) : null}
    </>
  )
}

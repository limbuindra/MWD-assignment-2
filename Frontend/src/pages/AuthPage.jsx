import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorNote, Field } from '../components/ui/ui'
import { useAuth } from '../hooks/useAuth'
import { apiRequest } from '../lib/api'

// Accounts created by `npm run seed`; offered in development builds only.
const DEMO_ACCOUNTS = import.meta.env.DEV
  ? [
      ['project.manager', 'Project Manager'],
      ['field.engineer', 'Field Engineer'],
      ['knowledge.author', 'Knowledge Author'],
      ['reviewer', 'Reviewer'],
      ['knowledge.steward', 'Knowledge Steward'],
      ['specialist', 'Specialist'],
      ['client.rep', 'Client Representative'],
      ['partner.user', 'Partner User'],
      ['security.admin', 'Security Administrator'],
      ['director', 'Director'],
    ]
  : []

export function AuthPage({ mode }) {
  const { login, register } = useAuth()
  const registering = mode === 'register'
  const [roles, setRoles] = useState([])
  const [form, setForm] = useState({ fullName: '', roleCode: '', email: '', password: '' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!registering) return undefined
    let active = true
    apiRequest('/auth/roles')
      .then((data) => active && setRoles(data.roles))
      .catch((err) => active && setError(err))
    return () => {
      active = false
    }
  }, [registering])

  const bind = (name) => ({
    name,
    value: form[name],
    onChange: (event) => setForm((prev) => ({ ...prev, [name]: event.target.value })),
  })

  async function handleSubmit(event) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (registering) await register(form)
      else await login({ email: form.email, password: form.password })
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <div className="auth-intro">
        <span className="brand">
          Asterion <b>Nexus</b>
        </span>
        <p className="lead">The right guidance, the right specialist, on site.</p>
        <p className="support">
          Engineering knowledge, specialist bookings and field inspections, open only to the people
          on each project.
        </p>
      </div>
      <main className="auth-form">
        <div>
          <h1>{registering ? 'Create an account' : 'Sign in'}</h1>
          <form onSubmit={handleSubmit}>
            {registering ? (
              <>
                <Field label="Full name">
                  {(props) => (
                    <input {...props} {...bind('fullName')} autoComplete="name" required minLength={2} />
                  )}
                </Field>
                <Field label="Role">
                  {(props) => (
                    <select {...props} {...bind('roleCode')} required>
                      <option value="">Choose a role</option>
                      {roles.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </>
            ) : null}
            <Field label="Email">
              {(props) => (
                <input {...props} {...bind('email')} type="email" autoComplete="email" required />
              )}
            </Field>
            <Field label="Password" hint={registering ? 'At least 8 characters.' : undefined}>
              {(props) => (
                <input
                  {...props}
                  {...bind('password')}
                  type="password"
                  autoComplete={registering ? 'new-password' : 'current-password'}
                  minLength={registering ? 8 : undefined}
                  required
                />
              )}
            </Field>
            <ErrorNote error={error} />
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Please wait…' : registering ? 'Create account' : 'Sign in'}
            </button>
          </form>
          {registering ? (
            <p>
              Already have an account? <Link to="/login">Sign in</Link>
            </p>
          ) : (
            <p>
              New here? <Link to="/register">Create an account</Link>
            </p>
          )}
          {!registering && DEMO_ACCOUNTS.length ? (
            <Field label="Demo account" hint="Shown in development only. Fills in the form above.">
              {(props) => (
                <select
                  {...props}
                  value={form.email}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      email: event.target.value,
                      password: event.target.value ? 'Password123!' : '',
                    }))
                  }
                >
                  <option value="">Choose a role to try</option>
                  {DEMO_ACCOUNTS.map(([name, role]) => (
                    <option key={name} value={`${name}@example.com`}>
                      {role}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : null}
        </div>
      </main>
    </div>
  )
}

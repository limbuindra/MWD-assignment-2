import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { useQueue } from '../../hooks/useQueue'
import { plural } from '../../lib/format'
import { NAV_ITEMS } from './navigation'

/** "Dr. Priya Nair" becomes "PN". */
function initials(fullName) {
  const names = fullName.split(/\s+/).filter((name) => name && !name.endsWith('.'))
  const first = names[0]?.[0] || ''
  const last = names.length > 1 ? names.at(-1)[0] : ''
  return (first + last).toUpperCase()
}

export function Layout() {
  const { user, can, logout } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const items = NAV_ITEMS.filter((item) => !item.permissions || can(...item.permissions))
  const closeMenu = () => setMenuOpen(false)

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <button
          type="button"
          className="menu-button"
          aria-expanded={menuOpen}
          aria-controls="site-nav"
          onClick={() => setMenuOpen((open) => !open)}
        >
          Menu
        </button>
        <span className="brand">
          Asterion <b>Nexus</b>
        </span>
        <div className="account">
          <NavLink
            to="/my-access"
            className="profile"
            aria-label={`${user.fullName}, my access`}
            onClick={closeMenu}
          >
            <span className="avatar" aria-hidden="true">
              {initials(user.fullName)}
            </span>
            <span className="profile-name">{user.fullName}</span>
          </NavLink>
          <button type="button" className="link" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <aside id="site-nav" className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <span className="brand">
          Asterion <b>Nexus</b>
        </span>
        <nav aria-label="Main">
          {items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === '/'} onClick={closeMenu}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main id="main" tabIndex={-1}>
        <QueueBanner />
        <Outlet />
      </main>
    </div>
  )
}

function QueueBanner() {
  const { items, waiting, sync, discard } = useQueue()
  const failed = items.filter((i) => i.error)
  if (!items.length) return null

  return (
    <>
      {waiting ? (
        <div className="note wait" role="status">
          <span>
            {plural(waiting, 'inspection record')} saved on this device, waiting to be sent.
          </span>
          <button type="button" className="link" onClick={sync}>
            Send now
          </button>
        </div>
      ) : null}
      {failed.map((item) => (
        <div key={item.submissionId} className="note bad" role="alert">
          <span>
            Record for “{item.inspectionTitle}” was not accepted: {item.error}
            <br />
            Your notes: {item.payload.observations}
          </span>
          <button type="button" className="link" onClick={() => discard(item.submissionId)}>
            Discard
          </button>
        </div>
      ))}
    </>
  )
}

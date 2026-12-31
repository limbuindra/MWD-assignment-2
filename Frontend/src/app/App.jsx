import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { BOOKING_ACCESS } from '../components/layout/navigation'
import { Layout } from '../components/layout/Layout'
import { ErrorNote } from '../components/ui/ui'
import { AuthProvider } from '../context/AuthProvider'
import { QueueProvider } from '../context/QueueProvider'
import { ToastProvider } from '../context/ToastProvider'
import { useAuth } from '../hooks/useAuth'
import { AuditPage } from '../pages/AuditPage'
import { AuthPage } from '../pages/AuthPage'
import { BookingsPage } from '../pages/BookingsPage'
import { InspectionPage } from '../pages/InspectionPage'
import { InspectionsPage } from '../pages/InspectionsPage'
import { KnowledgePage } from '../pages/KnowledgePage'
import { MyAccessPage } from '../pages/MyAccessPage'
import { NotFoundPage } from '../pages/NotFoundPage'
import { OverviewPage } from '../pages/OverviewPage'
import { PeoplePage } from '../pages/PeoplePage'
import { ReportsPage } from '../pages/ReportsPage'
import { ResourcePage } from '../pages/ResourcePage'
import { SpecialistsPage } from '../pages/SpecialistsPage'

/** Hides pages the role cannot use; the API enforces the same permissions. */
function Guarded({ permissions, children }) {
  const { can } = useAuth()
  return can(...permissions) ? children : <NotFoundPage />
}

function AppRoutes() {
  const { user, loading, loadError, retry, logout } = useAuth()

  if (loading) {
    return (
      <div className="centered">
        {loadError ? (
          <>
            <ErrorNote error={loadError} onRetry={retry} />
            <button type="button" onClick={logout}>
              Sign out
            </button>
          </>
        ) : (
          <p className="muted">Loading your workspace…</p>
        )}
      </div>
    )
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        <Route path="/register" element={<AuthPage key="register" mode="register" />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }

  const guard = (permissions, page) => <Guarded permissions={permissions}>{page}</Guarded>

  return (
    <QueueProvider key={user.id}>
      <Routes>
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="/register" element={<Navigate to="/" replace />} />
        <Route element={<Layout />}>
          <Route index element={<OverviewPage />} />
          <Route path="knowledge" element={<KnowledgePage />} />
          <Route path="knowledge/:id" element={<ResourcePage />} />
          <Route path="inspections" element={guard(['inspection:view'], <InspectionsPage />)} />
          <Route path="inspections/:id" element={guard(['inspection:view'], <InspectionPage />)} />
          <Route path="bookings" element={guard(BOOKING_ACCESS, <BookingsPage />)} />
          <Route path="specialists" element={guard(BOOKING_ACCESS, <SpecialistsPage />)} />
          <Route path="reports" element={guard(['report:executive'], <ReportsPage />)} />
          <Route path="people" element={guard(['identity:inspect'], <PeoplePage />)} />
          <Route path="audit" element={guard(['audit:read'], <AuditPage />)} />
          <Route path="my-access" element={<MyAccessPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </QueueProvider>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}

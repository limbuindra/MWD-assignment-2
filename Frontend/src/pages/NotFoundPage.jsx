import { Link } from 'react-router-dom'
import { PageHeader } from '../components/ui/ui'

export function NotFoundPage() {
  return (
    <>
      <PageHeader
        title="Page not available"
        intro="It may not exist, or your role may not include it."
      />
      <Link to="/">Go to overview</Link>
    </>
  )
}

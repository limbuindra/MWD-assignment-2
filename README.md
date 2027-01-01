# Asterion Nexus (MWD assignment 2)

A full stack site for engineering knowledge, specialist bookings and field inspections. People only
see the projects and clients they are authorised for.

- **Frontend:** React 19, React Router 7, Vite
- **Backend:** Node.js, Express 5, Zod, JWT
- **Database:** SQLite through Node's built-in `node:sqlite`

## Run it

Backend, in one terminal:

```bash
cd Backend
npm install
cp .env.example .env   # then set JWT_SECRET to a long random value
npm run setup          # create tables, demo accounts and example records
npm run dev            # http://localhost:5001
```

Frontend, in a second terminal:

```bash
cd Frontend
npm install
npm run dev            # http://localhost:5173
```

`npm run setup` is safe to repeat. It resets the demo accounts' passwords and access, and leaves
everything else alone.

## Demo accounts

Every account uses the password `Password123!`. In development, the sign-in page has a menu that
fills these in.

| Role | Email | Try this |
| --- | --- | --- |
| Project Manager | project.manager@example.com | Hold, extend or replace a specialist; consolidate records |
| Field Engineer | field.engineer@example.com | Create an inspection, submit a record offline, sign |
| Knowledge Author | knowledge.author@example.com | Write a draft and submit it for review |
| Reviewer | reviewer@example.com | Compare versions, approve or reject |
| Knowledge Steward | knowledge.steward@example.com | Give the second approval, publish, decide withdrawals |
| Specialist | specialist@example.com | Submit a certification for checking, set your home office |
| Client Representative | client.rep@example.com | Accept or reject a held specialist |
| Partner User | partner.user@example.com | Restrict or withdraw a section your organisation owns |
| Security Administrator | security.admin@example.com | Grant access, set someone's organisation, suspend people, read the audit log |
| Director | director@example.com | Release a monthly report |
| Suspended engineer | suspended.engineer@example.com | Sign-in is refused |

Security Administrator and Director accounts cannot be created from the sign-up page.

A newly registered account is on no projects until a Security Administrator adds it under
**People and access**.

## Main rules

- **Access** needs an active employment record, project membership and client authorisation. Records
  outside your scope are left out of lists and counts.
- **Publishing** needs two approvals of the same content from people who did not write or contribute
  to it. Each variant (region, equipment or installation) has its own version in effect.
  Published versions never change.
- **Ownership** is recorded per section. The owner can keep a section out of shared guidance or make
  it view only, and only an owner can ask for a withdrawal.
- **Bookings** cannot overlap. Verified certifications must cover the whole period and include any
  types the project asks for. If a client is set,
  the client's acceptance confirms the booking. Replacing the specialist cancels that acceptance.
- **Inspections** can be submitted offline and are sent once. Records made from the same starting
  point are flagged and must be consolidated before signing. Signed inspections cannot change.
- **Suspension** applies at once. Records sent afterwards are held for review.
- **Reports** cover a finished month and are fixed once released. Counts under 5 are hidden, with any
  figure that would reveal them.
- **Audit:** sign-ins, refusals and changes are recorded.

## Tests

```bash
cd Backend && npm test
cd Frontend && npm run lint && npm run build
```

## Structure

```
Backend/src
  config/       environment, database, role permissions
  db/           migrations and seeds
  middleware/   authentication, validation, errors
  modules/      auth, identity, knowledge, bookings, inspections, evidence, reports, audit
Frontend/src
  app/          routes
  components/   layout and shared UI
  context/      session, offline queue, messages
  hooks/ lib/   data loading, API client, formatting
  pages/        one file per page
```

## Not included

- Notifications by email or in the app; the overview page lists what is waiting for you instead.
- A case workflow for contradicting identity sources, and the four-hour refresh and degraded mode.
  HR, the project system, the client list and the certification registry are simulated.
- Suspending an assignment, warnings about competing projects, asking the client again after an
  extension, choosing a variant automatically, and linking inspections to assignments.
- Opening the site with no connection. A page that is already open keeps working for new records.

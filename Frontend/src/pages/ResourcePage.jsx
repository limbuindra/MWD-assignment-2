import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ScopeFields } from '../components/ui/ScopeFields'
import { Empty, ErrorNote, Field, FormDialog, Loaded, PageHeader, Status } from '../components/ui/ui'
import { useAction } from '../hooks/useAction'
import { useAuth } from '../hooks/useAuth'
import { useResource } from '../hooks/useResource'
import { diffLines } from '../lib/diff'
import {
  daysFromNow,
  formatDate,
  formatDateTime,
  parseDate,
  scopeLabel,
  sentence,
  shortHash,
  toLocalInput,
} from '../lib/format'

export function ResourcePage() {
  const { id } = useParams()
  const detail = useResource(`/knowledge/resources/${id}/versions`)

  return (
    <Loaded key={id} resource={detail}>
      {(data) => <ResourceDetail {...data} reload={detail.reload} />}
    </Loaded>
  )
}

const DERIVED_AS = { TRANSLATION: 'Translated', ADAPTATION: 'Adapted', INCORPORATION: 'Includes parts' }
const RESTRICTIONS = { NO_INCORPORATION: 'No incorporation', VIEW_ONLY: 'View only' }

function describeVariant(v) {
  return [v.region, v.equipmentConfiguration, v.installation].filter(Boolean).join(', ') || 'Applies everywhere'
}

function ResourceDetail({ resource, access, versions, variants, possibleOwners, reload }) {
  const { can } = useAuth()
  const [selectedId, setSelectedId] = useState(null)
  const [dialog, setDialog] = useState(null)
  const selected =
    versions.find((v) => v.id === selectedId) ||
    versions.find((v) => v.status === 'IN_REVIEW') ||
    versions.find((v) => v.is_current_effective) ||
    versions[0]
  const previous =
    selected &&
    versions.find(
      (v) => v.variant_id === selected.variant_id && v.version_number < selected.version_number,
    )

  const done = (versionId) => {
    setDialog(null)
    if (versionId) setSelectedId(versionId)
    reload()
  }

  return (
    <>
      <PageHeader title={resource.title} intro={resource.description}>
        {can('knowledge:create', 'knowledge:edit') ? (
          <button type="button" onClick={() => setDialog('version')}>
            New version
          </button>
        ) : null}
        {can('knowledge:edit', 'knowledge:curate') ? (
          <button type="button" onClick={() => setDialog('variant')}>
            Add variant
          </button>
        ) : null}
        {selected?.status === 'PUBLISHED' && access.canReuse && can('knowledge:create') ? (
          <button type="button" onClick={() => setDialog('adapt')}>
            Adapt for another project
          </button>
        ) : null}
      </PageHeader>
      <p className="muted small">
        {sentence(resource.type)}, {scopeLabel(resource)}
        {access.canReuse ? '' : '. You can read this but not reuse it elsewhere.'}
      </p>
      <br />

      {selected ? (
        <div className="version-layout">
          <div>
            {variants.map((kv) => (
              <section key={kv.id}>
                {variants.length > 1 ? (
                  <>
                    <h3>{kv.name}</h3>
                    <p className="muted small">{describeVariant(kv)}</p>
                  </>
                ) : null}
                <ol className="ladder" aria-label={`Versions of ${kv.name}`}>
                  {versions
                    .filter((v) => v.variant_id === kv.id)
                    .map((v) => (
                    <li key={v.id}>
                      <button
                        type="button"
                        aria-current={v.id === selected.id}
                        onClick={() => setSelectedId(v.id)}
                      >
                        <strong>Version {v.version_number}</strong>
                        <Status
                          code={v.status === 'PUBLISHED' && !v.is_current_effective ? 'SUPERSEDED' : v.status}
                          label={
                            v.status === 'PUBLISHED'
                              ? v.is_current_effective
                                ? 'In effect'
                                : 'Superseded'
                              : undefined
                          }
                        />
                        <span className="muted small">{formatDate(v.published_at || v.created_at)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                {versions.some((v) => v.variant_id === kv.id) ? null : (
                  <p className="muted small">No versions yet.</p>
                )}
              </section>
            ))}
          </div>
          <VersionDetail
            key={selected.id}
            version={selected}
            previous={previous}
            openDialog={setDialog}
            onChanged={reload}
          />
        </div>
      ) : (
        <Empty>This resource has no versions yet.</Empty>
      )}

      {dialog === 'version' ? (
        <VersionDialog
          resource={resource}
          versions={versions}
          variants={variants}
          selected={selected}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      ) : null}
      {dialog === 'variant' ? (
        <VariantDialog resource={resource} onClose={() => setDialog(null)} onDone={done} />
      ) : null}
      {dialog === 'contribution' ? (
        <ContributionDialog
          version={selected}
          owners={possibleOwners}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      ) : null}
      {dialog?.restrict ? (
        <RestrictionDialog
          contribution={dialog.restrict}
          version={selected}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      ) : null}
      {dialog === 'adapt' ? (
        <AdaptDialog resource={resource} version={selected} onClose={() => setDialog(null)} />
      ) : null}
      {['REJECT', 'APPROVE'].includes(dialog) ? (
        <ReviewDialog version={selected} decision={dialog} onClose={() => setDialog(null)} onDone={done} />
      ) : null}
      {dialog === 'withdraw' ? (
        <WithdrawDialog version={selected} onClose={() => setDialog(null)} onDone={done} />
      ) : null}
      {dialog === 'exception' ? (
        <ExceptionDialog version={selected} onClose={() => setDialog(null)} onDone={done} />
      ) : null}
    </>
  )
}

function VersionDetail({ version, previous, openDialog, onChanged }) {
  const { user, can, api } = useAuth()
  const action = useAction()
  const [comparing, setComparing] = useState(version.status === 'IN_REVIEW' && Boolean(previous))
  const [now] = useState(() => Date.now())
  const isAuthor = version.author_id === user.id
  const hasReviewed = version.reviews.some(
    (r) => r.reviewer_id === user.id && r.reviewed_content_hash === version.content_hash,
  )
  const inReview = version.status === 'IN_REVIEW'
  const approved = version.approvalCount >= version.requiredApprovals
  const pending = version.withdrawals.find((w) => w.status === 'PENDING')

  async function change(path, body, message, method = 'POST') {
    const { ok } = await action.run(() => api(path, { method, body }), message)
    if (ok) onChanged()
  }

  return (
    <div className="stack">
      <div className="panel">
        <dl className="facts">
          <div>
            <dt>Written by</dt>
            <dd>{version.author_name || 'Unknown'}</dd>
          </div>
          <div>
            <dt>In effect from</dt>
            <dd>{formatDate(version.effective_date)}</dd>
          </div>
          <div>
            <dt>Content fingerprint</dt>
            <dd className="mono" title={version.content_hash}>
              {shortHash(version.content_hash)}
            </dd>
          </div>
          {version.derivedFrom.map((d) => (
            <div key={d.versionId}>
              <dt>{DERIVED_AS[d.type]} from</dt>
              <dd>
                {d.title} ({d.variantName}), version {d.versionNumber}{' '}
                {d.status === 'WITHDRAWN' ? (
                  <Status code="REJECTED" label="Source withdrawn, check this version" />
                ) : null}
              </dd>
            </div>
          ))}
        </dl>

        {inReview ? (
          <div className="approvals">
            {Array.from({ length: version.requiredApprovals }, (_, i) => (
              <i key={i} className={i < version.approvalCount ? 'filled' : ''} />
            ))}
            <span>
              {Math.min(version.approvalCount, version.requiredApprovals)} of{' '}
              {version.requiredApprovals} independent approvals
            </span>
          </div>
        ) : null}

        <ErrorNote error={action.error} />
        <div className="actions">
          {version.status === 'DRAFT' && (isAuthor || can('knowledge:curate')) ? (
            <button
              type="button"
              className="primary"
              disabled={action.busy}
              onClick={() =>
                change(`/knowledge/versions/${version.id}/submit`, undefined, 'Submitted for review')
              }
            >
              Submit for review
            </button>
          ) : null}
          {inReview && can('knowledge:review') && !version.isContributor && !hasReviewed ? (
            <>
              <button type="button" className="primary" onClick={() => openDialog('APPROVE')}>
                Approve
              </button>
              <button type="button" className="danger" onClick={() => openDialog('REJECT')}>
                Reject
              </button>
            </>
          ) : null}
          {inReview && can('knowledge:publish') && approved ? (
            <button
              type="button"
              className="primary"
              disabled={action.busy}
              onClick={() =>
                change(`/knowledge/versions/${version.id}/publish`, undefined, 'Version published')
              }
            >
              Publish
            </button>
          ) : null}
          {version.status === 'PUBLISHED' && can('project:manage', 'knowledge:curate') ? (
            <button type="button" onClick={() => openDialog('exception')}>
              Record exception
            </button>
          ) : null}
          {version.status === 'PUBLISHED' && can('knowledge:withdraw') && version.ownsContribution && !pending ? (
            <button type="button" className="danger" onClick={() => openDialog('withdraw')}>
              Request withdrawal
            </button>
          ) : null}
        </div>
        {inReview && version.isContributor ? (
          <p className="muted small">
            You wrote or contributed to this, so two other people must approve it.
          </p>
        ) : null}
        {inReview && hasReviewed && !approved ? (
          <p className="muted small">You have reviewed this. It needs another reviewer.</p>
        ) : null}
        {version.status === 'REJECTED' ? (
          <p className="muted small">
            Rejected. Create a new version that addresses the comments below.
          </p>
        ) : null}
      </div>

      {pending ? (
        <div className="panel">
          <h2>Withdrawal requested</h2>
          <p>
            {pending.requested_by_name || 'Someone'}: {pending.reason}
          </p>
          {can('knowledge:curate') ? (
            <div className="actions">
              {[
                ['ACCEPTED', 'Withdraw version', 'danger'],
                ['REJECTED', 'Keep in effect', ''],
              ].map(([decision, label, className]) => (
                <button
                  key={decision}
                  type="button"
                  className={className}
                  disabled={action.busy}
                  onClick={() =>
                    change(
                      `/knowledge/withdrawals/${pending.id}/decide`,
                      { decision },
                      decision === 'ACCEPTED' ? 'Version withdrawn' : 'Request declined',
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <section>
        <div className="page-header" style={{ marginBottom: 12 }}>
          <h2>Content</h2>
          {previous ? (
            <button type="button" className="link" onClick={() => setComparing((on) => !on)}>
              {comparing ? 'Show as text' : `Compare with version ${previous.version_number}`}
            </button>
          ) : null}
        </div>
        <div className="panel">
          {comparing ? (
            <ol className="diff">
              {diffLines(previous.content, version.content).map((line, index) => (
                <li key={index} className={line.type}>
                  {line.type === 'added' ? <ins>{line.text || ' '}</ins> : null}
                  {line.type === 'removed' ? <del>{line.text || ' '}</del> : null}
                  {line.type === 'same' ? line.text || ' ' : null}
                </li>
              ))}
            </ol>
          ) : (
            <pre className="document">{version.content}</pre>
          )}
        </div>
      </section>

      <section>
        <div className="page-header" style={{ marginBottom: 12 }}>
          <h2>Who owns what</h2>
          {version.status === 'DRAFT' && (isAuthor || can('knowledge:curate')) ? (
            <button type="button" className="link" onClick={() => openDialog('contribution')}>
              Record a contribution
            </button>
          ) : null}
        </div>
        <ul className="rows">
          {version.contributions.map((c) => (
            <li key={c.id}>
              <div className="main">
                <span className="row-title">{c.sectionRef}</span>
                <p className="muted small">
                  Owned by {c.ownerName}
                  {c.contributorName ? `, from ${c.contributorName}` : ''}
                </p>
              </div>
              <div className="actions">
                {c.restrictions.map((r) => (
                  <Status
                    key={r.id}
                    code="PENDING"
                    label={`${RESTRICTIONS[r.kind]}${r.validUntil ? ` until ${formatDate(r.validUntil)}` : ''}`}
                  />
                ))}
                {c.canRestrict ? (
                  <button type="button" onClick={() => openDialog({ restrict: c })}>
                    Restrict use
                  </button>
                ) : null}
                {version.status === 'DRAFT' && can('knowledge:curate') ? (
                  <button
                    type="button"
                    className="danger"
                    disabled={action.busy}
                    onClick={() =>
                      change(
                        `/knowledge/contributions/${c.id}`,
                        undefined,
                        'Contribution removed',
                        'DELETE',
                      )
                    }
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {version.exceptions.length ? (
        <section>
          <h2>Temporary exceptions</h2>
          <ul className="rows">
            {version.exceptions.map((e) => {
              const expired = parseDate(e.expires_at).getTime() <= now
              return (
                <li key={e.id}>
                  <div className="main">
                    <span className="row-title">{e.scope}</span>
                    <p className="small">{e.rationale}</p>
                    <p className="muted small">Authorised by {e.authoriser_name || 'Unknown'}</p>
                  </div>
                  <Status
                    code={expired ? 'EXPIRED' : 'PENDING'}
                    label={`${expired ? 'Ended' : 'Until'} ${formatDateTime(e.expires_at)}`}
                  />
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {version.reviews.length ? (
        <section>
          <h2>Reviews</h2>
          <ul className="rows">
            {version.reviews.map((r) => (
              <li key={r.id}>
                <div className="main">
                  <span className="row-title">{r.reviewer_name || 'Unknown'}</span>
                  <p className="small">{r.comments || 'No comment'}</p>
                </div>
                <Status code={r.decision} label={r.decision === 'APPROVE' ? 'Approved' : 'Rejected'} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

/** Shared submit handling: post, confirm, then hand the result back to the page. */
function usePost(onDone) {
  const { api } = useAuth()
  const action = useAction()
  const post = async (path, body, message, pick = () => undefined) => {
    const { ok, result } = await action.run(() => api(path, { method: 'POST', body }), message)
    if (ok) onDone(pick(result))
  }
  return { post, busy: action.busy, error: action.error }
}

const NO_SOURCE = ''

function VersionDialog({ resource, versions, variants, selected, onClose, onDone }) {
  const { post, ...state } = usePost(onDone)
  const [variantId, setVariantId] = useState(selected?.variant_id || variants[0].id)
  const latest = versions.find((v) => v.variant_id === variantId)
  // A variant with no versions yet can start from another variant's published text.
  const sources = latest
    ? []
    : versions.filter((v) => v.variant_id !== variantId && v.status === 'PUBLISHED')
  const [sourceId, setSourceId] = useState(null)
  const source = sourceId === NO_SOURCE ? null : sources.find((v) => v.id === sourceId) || sources[0]

  return (
    <FormDialog
      title="New version"
      submitLabel="Save draft"
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        post(
          `/knowledge/resources/${resource.id}/versions`,
          {
            content: form.get('content'),
            variantId,
            parentVersionId: source?.id,
            derivationType: form.get('derivationType') || undefined,
          },
          'Draft saved',
          (r) => r.version.id,
        )
      }
    >
      {variants.length > 1 ? (
        <Field label="Variant">
          {(props) => (
            <select {...props} value={variantId} onChange={(e) => setVariantId(e.target.value)}>
              {variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      {sources.length ? (
        <div className="field-row">
          <Field label="Based on">
            {(props) => (
              <select
                {...props}
                value={source?.id || NO_SOURCE}
                onChange={(e) => setSourceId(e.target.value)}
              >
                {sources.map((v) => (
                  <option key={v.id} value={v.id}>
                    {variants.find((kv) => kv.id === v.variant_id)?.name}, version {v.version_number}
                  </option>
                ))}
                <option value={NO_SOURCE}>Nothing, this is new text</option>
              </select>
            )}
          </Field>
          {source ? <DerivationField /> : null}
        </div>
      ) : null}
      <Field label="Content" hint="Published versions never change; this starts a new draft.">
        {(props) => (
          <textarea
            {...props}
            key={`${variantId}-${source?.id}`}
            name="content"
            rows={12}
            required
            defaultValue={(latest || source)?.content}
          />
        )}
      </Field>
    </FormDialog>
  )
}

function DerivationField() {
  return (
    <Field label="How it was made">
      {(props) => (
        <select {...props} name="derivationType">
          <option value="ADAPTATION">Adapted</option>
          <option value="TRANSLATION">Translated</option>
          <option value="INCORPORATION">Includes parts of it</option>
        </select>
      )}
    </Field>
  )
}

function VariantDialog({ resource, onClose, onDone }) {
  const { post, ...state } = usePost(onDone)
  return (
    <FormDialog
      title="Add variant"
      submitLabel="Add variant"
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        post(
          `/knowledge/resources/${resource.id}/variants`,
          Object.fromEntries(form),
          'Variant added. Create a version for it next.',
        )
      }
    >
      <Field label="Name">
        {(props) => <input {...props} name="name" required maxLength={64} placeholder="Norway" />}
      </Field>
      <Field label="Region">{(props) => <input {...props} name="region" maxLength={100} />}</Field>
      <Field label="Equipment">
        {(props) => <input {...props} name="equipmentConfiguration" maxLength={100} />}
      </Field>
      <Field label="Installation" hint="Fill in at least one. Two variants cannot cover the same conditions.">
        {(props) => <input {...props} name="installation" maxLength={100} />}
      </Field>
    </FormDialog>
  )
}

function ContributionDialog({ version, owners, onClose, onDone }) {
  const { post, ...state } = usePost(onDone)
  return (
    <FormDialog
      title="Record a contribution"
      submitLabel="Record contribution"
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        post(
          `/knowledge/versions/${version.id}/contributions`,
          {
            sectionRef: form.get('sectionRef'),
            ownerOrganisationId: form.get('ownerOrganisationId'),
            contributorEmail: form.get('contributorEmail') || undefined,
          },
          'Contribution recorded',
          () => version.id,
        )
      }
    >
      <Field label="Section">
        {(props) => (
          <input {...props} name="sectionRef" required maxLength={120} placeholder="Appendix C" />
        )}
      </Field>
      <Field label="Owned by">
        {(props) => (
          <select {...props} name="ownerOrganisationId">
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        label="Contributor's email"
        hint="Leave empty if it was you. Contributors cannot review this version."
      >
        {(props) => <input {...props} type="email" name="contributorEmail" />}
      </Field>
    </FormDialog>
  )
}

function RestrictionDialog({ contribution, version, onClose, onDone }) {
  const { post, ...state } = usePost(onDone)
  return (
    <FormDialog
      title={`Restrict use of ${contribution.sectionRef}`}
      submitLabel="Restrict use"
      {...state}
      onClose={onClose}
      onSubmit={(form) => {
        const until = form.get('validUntil')
        post(
          `/knowledge/contributions/${contribution.id}/restrictions`,
          {
            kind: form.get('kind'),
            validUntil: until ? new Date(`${until}T23:59:59`).toISOString() : undefined,
          },
          'Restriction recorded',
          () => version.id,
        )
      }}
    >
      <Field label="Restriction">
        {(props) => (
          <select {...props} name="kind">
            <option value="NO_INCORPORATION">Keep it out of shared guidance</option>
            <option value="VIEW_ONLY">View only, no adaptations at all</option>
          </select>
        )}
      </Field>
      <Field label="Until" hint="Leave empty for no end date.">
        {(props) => <input {...props} type="date" name="validUntil" />}
      </Field>
    </FormDialog>
  )
}

function AdaptDialog({ resource, version, onClose }) {
  const { api } = useAuth()
  const navigate = useNavigate()
  const action = useAction()

  async function submit(form) {
    const { ok, result } = await action.run(
      () =>
        api('/knowledge/resources', {
          method: 'POST',
          body: {
            title: form.get('title'),
            type: resource.type,
            description: resource.description,
            projectId: form.get('projectId') || undefined,
            clientId: form.get('clientId') || undefined,
            initialContent: form.get('content'),
            parentVersionId: version.id,
            derivationType: form.get('derivationType'),
          },
        }),
      'Adaptation created as a draft',
    )
    if (ok) navigate(`/knowledge/${result.resource.id}`)
  }

  return (
    <FormDialog
      title={`Adapt version ${version.version_number}`}
      submitLabel="Create adaptation"
      busy={action.busy}
      error={action.error}
      onSubmit={submit}
      onClose={onClose}
    >
      <Field label="Title">
        {(props) => (
          <input {...props} name="title" required minLength={2} defaultValue={resource.title} />
        )}
      </Field>
      <ScopeFields />
      <DerivationField />
      <Field label="Content">
        {(props) => (
          <textarea {...props} name="content" rows={10} required defaultValue={version.content} />
        )}
      </Field>
    </FormDialog>
  )
}

function ReviewDialog({ version, decision, onClose, onDone }) {
  const { post, ...state } = usePost(onDone)
  const approving = decision === 'APPROVE'
  return (
    <FormDialog
      title={`${approving ? 'Approve' : 'Reject'} version ${version.version_number}`}
      submitLabel={approving ? 'Approve' : 'Reject'}
      danger={!approving}
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        post(
          `/knowledge/versions/${version.id}/review`,
          { decision, comments: form.get('comments'), contentHash: version.content_hash },
          approving ? 'Approval recorded' : 'Version rejected',
          () => version.id,
        )
      }
    >
      <Field label={approving ? 'Comment (optional)' : 'What needs to change?'}>
        {(props) => (
          <textarea {...props} name="comments" required={!approving} minLength={approving ? 0 : 5} />
        )}
      </Field>
    </FormDialog>
  )
}

function WithdrawDialog({ version, onClose, onDone }) {
  const { post, ...state } = usePost(onDone)
  return (
    <FormDialog
      title="Request withdrawal"
      submitLabel="Request withdrawal"
      danger
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        post(
          '/knowledge/withdrawals',
          { versionId: version.id, reason: form.get('reason') },
          'Withdrawal requested',
          () => version.id,
        )
      }
    >
      <Field label="Reason" hint="A knowledge steward decides. The version stays on record.">
        {(props) => <textarea {...props} name="reason" required minLength={5} />}
      </Field>
    </FormDialog>
  )
}

function ExceptionDialog({ version, onClose, onDone }) {
  const { post, ...state } = usePost(onDone)
  const [limits] = useState(() => ({
    initial: toLocalInput(daysFromNow(7, 17)),
    min: toLocalInput(new Date()),
    max: toLocalInput(daysFromNow(29, 23)),
  }))
  return (
    <FormDialog
      title="Record a temporary exception"
      submitLabel="Record exception"
      {...state}
      onClose={onClose}
      onSubmit={(form) =>
        post(
          '/knowledge/exceptions',
          {
            versionId: version.id,
            scope: form.get('scope'),
            rationale: form.get('rationale'),
            expiresAt: new Date(form.get('expiresAt')).toISOString(),
          },
          'Exception recorded',
          () => version.id,
        )
      }
    >
      <Field
        label="What it covers"
        hint="Certification, suspension, confidentiality and client authorisation cannot be waived."
      >
        {(props) => <input {...props} name="scope" required minLength={2} maxLength={200} />}
      </Field>
      <Field label="Why it is needed">
        {(props) => <textarea {...props} name="rationale" required minLength={5} />}
      </Field>
      <Field label="Ends" hint="Up to 30 days from now.">
        {(props) => (
          <input
            {...props}
            type="datetime-local"
            name="expiresAt"
            required
            min={limits.min}
            max={limits.max}
            defaultValue={limits.initial}
          />
        )}
      </Field>
    </FormDialog>
  )
}

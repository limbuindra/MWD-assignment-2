const crypto = require('node:crypto');
const { all, get, run } = require('../../config/db');
const { findAffiliation } = require('../identity/organisation.repository');

/** Variant, Derivation, ResourceContribution and UsageRestriction (type model, figure 15). */

const ACTIVE_RESTRICTION = `(ur.valid_until IS NULL OR datetime(ur.valid_until) > datetime('now'))`;

function listVariants(resourceId) {
  return all(
    `SELECT kv.id, kv.name, kv.region, kv.equipment_configuration AS equipmentConfiguration,
            kv.installation, v.id AS effectiveVersionId, v.version_number AS effectiveVersionNumber
     FROM knowledge_variants kv
     LEFT JOIN knowledge_versions v ON v.variant_id = kv.id AND v.is_current_effective = 1
     WHERE kv.resource_id = ?
     ORDER BY kv.rowid`,
    [resourceId],
  );
}

const findVariant = (id) => get('SELECT * FROM knowledge_variants WHERE id = ?', [id]);

/** Two variants with the same context would give an engineer two answers (BR06). */
function findVariantClash(resourceId, { name, region, equipmentConfiguration, installation }) {
  return get(
    `SELECT id, name FROM knowledge_variants
     WHERE resource_id = ?
       AND (LOWER(name) = LOWER(?)
            OR (LOWER(region) = LOWER(?) AND LOWER(equipment_configuration) = LOWER(?)
                AND LOWER(installation) = LOWER(?)))`,
    [resourceId, name, region, equipmentConfiguration, installation],
  );
}

function insertVariant(resourceId, { name, region, equipmentConfiguration, installation }) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO knowledge_variants (id, resource_id, name, region, equipment_configuration, installation)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, resourceId, name, region, equipmentConfiguration, installation],
  );
  return id;
}

function insertDerivation(sourceVersionId, derivedVersionId, type) {
  run(
    `INSERT INTO derivations (id, source_version_id, derived_version_id, type) VALUES (?, ?, ?, ?)`,
    [crypto.randomUUID(), sourceVersionId, derivedVersionId, type],
  );
}

/** Versions a version was derived from; project and client let the caller hide them (A21). */
function listSources(versionId) {
  return all(
    `SELECT d.type, s.id AS versionId, s.version_number AS versionNumber, s.status,
            r.id AS resourceId, r.title, kv.name AS variantName, r.project_id, r.client_id
     FROM derivations d
     JOIN knowledge_versions s ON s.id = d.source_version_id
     JOIN knowledge_resources r ON r.id = s.resource_id
     JOIN knowledge_variants kv ON kv.id = s.variant_id
     WHERE d.derived_version_id = ?`,
    [versionId],
  );
}

function insertContribution({ versionId, sectionRef, contributorId, ownerOrganisationId }) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO resource_contributions (id, version_id, section_ref, contributor_id, owner_organisation_id)
     VALUES (?, ?, ?, ?, ?)`,
    [id, versionId, sectionRef, contributorId, ownerOrganisationId],
  );
  return id;
}

/** Whoever writes a version contributes to it on behalf of their current organisation. */
function insertAuthorContribution(versionId, authorId) {
  const ownerOrganisationId = findAffiliation(authorId)?.organisationId;
  if (!ownerOrganisationId) return false;
  const exists = get(
    `SELECT id FROM resource_contributions
     WHERE version_id = ? AND contributor_id = ? AND owner_organisation_id = ?
       AND section_ref = 'Whole document'`,
    [versionId, authorId, ownerOrganisationId],
  );
  if (!exists) {
    insertContribution({
      versionId,
      sectionRef: 'Whole document',
      contributorId: authorId,
      ownerOrganisationId,
    });
  }
  return true;
}

/** New drafts keep the owners and restrictions of the text they start from. */
function carryContributions(fromVersionId, toVersionId) {
  for (const c of all('SELECT * FROM resource_contributions WHERE version_id = ?', [fromVersionId])) {
    const id = insertContribution({
      versionId: toVersionId,
      sectionRef: c.section_ref,
      contributorId: c.contributor_id,
      ownerOrganisationId: c.owner_organisation_id,
    });
    for (const ur of all(
      `SELECT * FROM usage_restrictions ur WHERE ur.contribution_id = ? AND ${ACTIVE_RESTRICTION}`,
      [c.id],
    )) {
      insertRestriction({
        contributionId: id,
        kind: ur.kind,
        setBy: ur.set_by,
        validUntil: ur.valid_until,
      });
    }
  }
}

function insertRestriction({ contributionId, kind, setBy, validUntil = null }) {
  const id = crypto.randomUUID();
  run(
    `INSERT INTO usage_restrictions (id, contribution_id, kind, set_by, valid_until)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (contribution_id, kind) DO UPDATE
       SET set_by = excluded.set_by, valid_until = excluded.valid_until`,
    [id, contributionId, kind, setBy, validUntil],
  );
}

function listContributions(versionId) {
  return all(
    `SELECT c.id, c.section_ref AS sectionRef, c.contributor_id AS contributorId,
            u.full_name AS contributorName, c.owner_organisation_id AS ownerOrganisationId,
            o.name AS ownerName, o.kind AS ownerKind
     FROM resource_contributions c
     JOIN organisations o ON o.id = c.owner_organisation_id
     LEFT JOIN users u ON u.id = c.contributor_id
     WHERE c.version_id = ?
     ORDER BY c.rowid`,
    [versionId],
  ).map((c) => ({
    ...c,
    restrictions: all(
      `SELECT ur.id, ur.kind, ur.valid_until AS validUntil, ur.set_by AS setBy
       FROM usage_restrictions ur
       WHERE ur.contribution_id = ? AND ${ACTIVE_RESTRICTION}`,
      [c.id],
    ),
  }));
}

const findContribution = (id) =>
  get('SELECT * FROM resource_contributions WHERE id = ?', [id]);

const isContributor = (versionId, userId) =>
  Boolean(
    get('SELECT id FROM resource_contributions WHERE version_id = ? AND contributor_id = ?', [
      versionId,
      userId,
    ]),
  );

/** People whose approval cannot count, because they wrote or contributed to the version (BR05). */
function listContributorIds(version) {
  return new Set([
    version.author_id,
    ...all('SELECT contributor_id FROM resource_contributions WHERE version_id = ?', [
      version.id,
    ]).map((c) => c.contributor_id),
  ]);
}

/**
 * The first "no incorporation" contribution that does not belong in a resource (BR08). Such
 * material may stay on a project, and a client's own only with that client.
 */
function findForbiddenIncorporation(contributions, resource) {
  return contributions.find(
    (c) =>
      c.restrictions.some((r) => r.kind === 'NO_INCORPORATION') &&
      (!resource.project_id ||
        (c.ownerKind === 'CLIENT' && c.ownerOrganisationId !== resource.client_id)),
  );
}

/** Organisations that may own a section here, without revealing unrelated clients (A21). */
function listPossibleOwners(resource) {
  return all(
    `SELECT id, name, kind FROM organisations
     WHERE kind IN ('ASTERION', 'PARTNER') OR id = ?
     ORDER BY kind, name`,
    [resource.client_id],
  );
}

module.exports = {
  listVariants,
  findVariant,
  findVariantClash,
  insertVariant,
  insertDerivation,
  listSources,
  insertContribution,
  insertAuthorContribution,
  carryContributions,
  insertRestriction,
  listContributions,
  findContribution,
  isContributor,
  listContributorIds,
  findForbiddenIncorporation,
  listPossibleOwners,
  findAffiliation,
};

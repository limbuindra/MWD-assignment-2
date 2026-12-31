const crypto = require('node:crypto');
const { get, run, transaction, closeDb } = require('../config/db');
const { findAffiliation } = require('../modules/identity/organisation.repository');

/**
 * Example records for demonstrating each workflow. Safe to re-run: rows use
 * fixed ids and existing rows are left untouched. Run `seed` first.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const sha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');

function atDay(offsetDays, hourUtc) {
  const d = new Date(Date.now() + offsetDays * DAY);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

const RESOURCES = [
  {
    id: 'demo-kr-bearing',
    title: 'Bridge bearing inspection procedure',
    type: 'procedure',
    projectId: 'PRJ-001',
    clientId: 'CLT-001',
    description: 'How to inspect elastomeric and pot bearings on road and rail bridges.',
    versions: [
      {
        status: 'PUBLISHED',
        content:
          '1. Confirm traffic management is in place.\n2. Photograph each bearing from two sides.\n3. Measure bulging and splitting; record anything over 3 mm.\n4. Record shear displacement against the temperature at the time.',
      },
      {
        status: 'PUBLISHED',
        current: true,
        content:
          '1. Confirm traffic management is in place.\n2. Photograph each bearing from two sides with a scale bar.\n3. Measure bulging and splitting; record anything over 2 mm.\n4. Record shear displacement against the temperature at the time.\n5. Escalate any loss of contact to the project manager the same day.',
      },
    ],
  },
  {
    id: 'demo-kr-ultrasonic',
    title: 'Ultrasonic testing of pier welds',
    type: 'guidance',
    projectId: 'PRJ-001',
    clientId: 'CLT-001',
    description: 'Probe selection, calibration and acceptance limits for pier weld testing.',
    versions: [
      {
        status: 'IN_REVIEW',
        approvedBy: ['reviewer@example.com'],
        content:
          'Calibrate on the V1 block before each shift.\nUse a 60 degree probe for plate over 20 mm.\nReject any planar indication longer than 10 mm.',
      },
    ],
  },
  {
    id: 'demo-kr-hv',
    title: 'Offshore substation high-voltage isolation',
    type: 'playbook',
    projectId: 'PRJ-002',
    clientId: 'CLT-002',
    description: 'Isolation, proving dead and permit steps for offshore substations.',
    versions: [
      {
        status: 'PUBLISHED',
        current: true,
        author: 'knowledge.steward@example.com',
        approvedBy: ['reviewer@example.com', 'specialist@example.com'],
        content:
          '1. Obtain the permit to work.\n2. Isolate and lock off at every point of supply.\n3. Prove dead with an approved tester, proved before and after use.\n4. Apply circuit main earths.',
      },
    ],
  },
  {
    id: 'demo-kr-lone',
    title: 'Lone working on site',
    type: 'guidance',
    projectId: null,
    clientId: null,
    description: 'Check-in intervals and escalation for anyone working alone.',
    versions: [
      {
        status: 'PUBLISHED',
        current: true,
        content:
          'Agree a check-in contact before travelling.\nCheck in on arrival, every two hours and on leaving.\nIf a check-in is missed by 30 minutes, the contact calls the site and then the duty manager.',
      },
      {
        status: 'DRAFT',
        content:
          'Agree a check-in contact before travelling.\nCheck in on arrival, every hour and on leaving.\nIf a check-in is missed by 15 minutes, the contact calls the site and then the duty manager.',
      },
    ],
  },
];

function addContribution(id, versionId, sectionRef, contributorId) {
  run(
    `INSERT OR IGNORE INTO resource_contributions
       (id, version_id, section_ref, contributor_id, owner_organisation_id)
     VALUES (?, ?, ?, ?, ?)`,
    [id, versionId, sectionRef, contributorId, findAffiliation(contributorId).organisationId],
  );
}

function addAssignment(id, specialistId, startAt, endAt, status) {
  run(
    `INSERT OR IGNORE INTO assignments (id, project_id, specialist_id, start_at, end_at, status)
     VALUES (?, 'PRJ-001', ?, ?, ?, ?)`,
    [id, specialistId, startAt, endAt, status],
  );
}

/** A partner-owned section, and a Norwegian translation still in draft (the case study's IN03). */
function seedJointWork({ author, partner }) {
  addContribution('demo-contribution-partner', 'demo-kr-lone-v1', 'Escalation steps', partner);
  if (get(`SELECT id FROM knowledge_versions WHERE id = 'demo-kr-lone-no'`)) return;
  run(
    `INSERT OR IGNORE INTO knowledge_variants (id, resource_id, name, region)
     VALUES ('demo-kr-lone-norway', 'demo-kr-lone', 'Norway', 'Norway')`,
  );
  const { next } = get(
    `SELECT MAX(version_number) + 1 AS next FROM knowledge_versions WHERE resource_id = 'demo-kr-lone'`,
  );
  const content =
    'Avtal en kontaktperson før avreise.\nMeld fra ved ankomst, hver andre time og ved avreise.\nHvis en melding uteblir i 30 minutter, ringer kontaktpersonen anlegget og deretter vakthavende leder.';
  run(
    `INSERT INTO knowledge_versions
       (id, resource_id, variant_id, version_number, content, content_hash, parent_version_id, author_id)
     VALUES ('demo-kr-lone-no', 'demo-kr-lone', 'demo-kr-lone-norway', ?, ?, ?, 'demo-kr-lone-v1', ?)`,
    [next, content, sha256(content), author],
  );
  run(
    `INSERT INTO derivations (id, source_version_id, derived_version_id, type)
     VALUES ('demo-derivation-1', 'demo-kr-lone-v1', 'demo-kr-lone-no', 'TRANSLATION')`,
  );
  addContribution('demo-contribution-no-1', 'demo-kr-lone-no', 'Whole document', author);
  addContribution('demo-contribution-no-2', 'demo-kr-lone-no', 'Escalation steps', partner);
}

function seedDemo() {
  const userId = (email) => {
    const row = get('SELECT id FROM users WHERE email = ?', [email]);
    if (!row) throw new Error(`Demo user ${email} is missing. Run "npm run seed" first.`);
    return row.id;
  };
  const author = userId('knowledge.author@example.com');
  const reviewers = ['reviewer@example.com', 'knowledge.steward@example.com'];
  const engineer = userId('field.engineer@example.com');
  const manager = userId('project.manager@example.com');
  const now = Date.now();

  transaction(() => {
    for (const r of RESOURCES) {
      run(
        `INSERT OR IGNORE INTO knowledge_resources
           (id, title, type, project_id, client_id, description, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [r.id, r.title, r.type, r.projectId, r.clientId, r.description, author],
      );
      run(
        `INSERT INTO knowledge_variants (id, resource_id, name)
         SELECT ?, ?, 'General'
         WHERE NOT EXISTS (SELECT 1 FROM knowledge_variants WHERE resource_id = ?)`,
        [`${r.id}-general`, r.id, r.id],
      );
      const variantId = get(
        'SELECT id FROM knowledge_variants WHERE resource_id = ? ORDER BY rowid LIMIT 1',
        [r.id],
      ).id;
      r.versions.forEach((v, index) => {
        const id = `${r.id}-v${index + 1}`;
        if (get('SELECT id FROM knowledge_versions WHERE id = ?', [id])) return;
        const published =
          v.status === 'PUBLISHED'
            ? new Date(now - (r.versions.length - index) * 30 * DAY).toISOString()
            : null;
        run(
          `INSERT INTO knowledge_versions
             (id, resource_id, variant_id, version_number, content, content_hash, status, author_id,
              is_current_effective, effective_date, published_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            r.id,
            variantId,
            index + 1,
            v.content,
            sha256(v.content),
            v.status,
            v.author ? userId(v.author) : author,
            v.current ? 1 : 0,
            published,
            published,
          ],
        );
        const writer = v.author ? userId(v.author) : author;
        addContribution(`${id}-contribution`, id, 'Whole document', writer);
        const approvers = v.approvedBy || (v.status === 'PUBLISHED' ? reviewers : []);
        approvers.forEach((email, i) =>
          run(
            `INSERT INTO knowledge_reviews
               (id, version_id, reviewer_id, decision, reviewed_content_hash, comments)
             VALUES (?, ?, ?, 'APPROVE', ?, 'Checked against current practice.')`,
            [`${id}-review-${i + 1}`, id, userId(email), sha256(v.content)],
          ),
        );
      });
    }

    seedJointWork({ author, partner: userId('partner.user@example.com') });

    addAssignment('asg-demo-booking-1', 'spec-002', atDay(3, 8), atDay(5, 17), 'CONFIRMED');
    addAssignment('asg-demo-hold-1', 'spec-001', atDay(7, 8), atDay(8, 17), 'REQUESTED');
    run(
      `INSERT OR IGNORE INTO bookings
         (id, specialist_id, booked_by, project_id, client_id, start_at, end_at, notes, assignment_id)
       VALUES ('demo-booking-1', 'spec-002', ?, 'PRJ-001', 'CLT-001', ?, ?, 'Pier weld testing', 'asg-demo-booking-1')`,
      [manager, atDay(3, 8), atDay(5, 17)],
    );
    run(
      `INSERT OR IGNORE INTO client_acceptances
         (id, booking_id, specialist_id, accepted_by, accepted_by_name, note)
       VALUES ('demo-acceptance-1', 'demo-booking-1', 'spec-002', ?, 'Samira Hassan', '')`,
      [userId('client.rep@example.com')],
    );
    run(
      `INSERT OR IGNORE INTO booking_holds
         (id, specialist_id, requested_by, project_id, client_id, start_at, end_at, urgency, expires_at, assignment_id)
       VALUES ('demo-hold-1', 'spec-001', ?, 'PRJ-001', 'CLT-001', ?, ?, 'STANDARD', ?, 'asg-demo-hold-1')`,
      [manager, atDay(7, 8), atDay(8, 17), new Date(now + 48 * HOUR).toISOString()],
    );

    const guidanceId = 'demo-kr-bearing-v2';
    const guidanceHash = get('SELECT content_hash FROM knowledge_versions WHERE id = ?', [
      guidanceId,
    ]).content_hash;
    const inspections = [
      ['demo-insp-1', 'East abutment bearings', 'DRAFT'],
      ['demo-insp-2', 'Pier 4 bearings', 'SUBMITTED'],
    ];
    for (const [id, title, status] of inspections) {
      run(
        `INSERT OR IGNORE INTO inspections
           (id, title, project_id, client_id, inspector_id, guidance_version_id,
            guidance_content_hash, status, findings)
         VALUES (?, ?, 'PRJ-001', 'CLT-001', ?, ?, ?, ?, '')`,
        [id, title, engineer, guidanceId, guidanceHash, status],
      );
    }
    // Last month's signed work, so a released report has a count large enough to show.
    const lastMonth = new Date(now);
    lastMonth.setUTCDate(0);
    for (let span = 1; span <= 6; span += 1) {
      const signedAt = new Date(
        Date.UTC(lastMonth.getUTCFullYear(), lastMonth.getUTCMonth(), span * 4, 15),
      ).toISOString();
      run(
        `INSERT OR IGNORE INTO inspections
           (id, title, project_id, client_id, inspector_id, guidance_version_id,
            guidance_content_hash, status, findings, signed_by, signed_at, created_at, updated_at)
         VALUES (?, ?, 'PRJ-001', 'CLT-001', ?, ?, ?, 'SIGNED', 'No defects found.', ?, ?, ?, ?)`,
        [
          `demo-insp-span-${span}`,
          `Span ${span} bearings`,
          engineer,
          guidanceId,
          guidanceHash,
          engineer,
          signedAt,
          signedAt,
          signedAt,
        ],
      );
    }
    const payload = JSON.stringify({
      observations: 'Bearing 4B bulging 1.5 mm on the north face. No splitting. Full contact.',
      condition: 'FAIR',
      recordedAt: new Date(now - 2 * HOUR).toISOString(),
    });
    run(
      `INSERT OR IGNORE INTO inspection_submissions
         (id, inspection_id, submission_id, payload_json, payload_hash, submitted_by)
       VALUES ('demo-sub-1', 'demo-insp-2', 'demo-submission-1', ?, ?, ?)`,
      [payload, sha256(payload), engineer],
    );
  });

  console.log('Demo knowledge, bookings and inspections are in place.');
}

if (require.main === module) {
  try {
    seedDemo();
  } catch (err) {
    console.error('Demo seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    closeDb();
  }
}

module.exports = { seedDemo };

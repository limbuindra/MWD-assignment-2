const crypto = require('node:crypto');
const { all, get, run } = require('../../config/db');

const MINIMUM_GROUP_SIZE = 5;
const SCOPE = 'MANAGEMENT';

/**
 * Hides small counts, then hides enough others that a reader cannot recover them by subtracting
 * from the total (A20, BR22). A hidden cell has no count at all, only `suppressed`.
 */
function suppressGroup(group, totalLabel, entries, minimum = MINIMUM_GROUP_SIZE) {
  const cells = entries.map(({ label, count }) => ({ group, label, count, suppressed: count < minimum }));
  const total = entries.reduce((sum, e) => sum + e.count, 0);
  const hidden = () => cells.filter((c) => c.suppressed);
  const recoverable = () =>
    hidden().length > 0 &&
    (hidden().length === 1 || hidden().reduce((sum, c) => sum + c.count, 0) < minimum);

  while (recoverable() && hidden().length < cells.length) {
    cells
      .filter((c) => !c.suppressed)
      .reduce((least, c) => (c.count < least.count ? c : least)).suppressed = true;
  }
  const hideTotal = total < minimum || recoverable();
  return [...cells, { group, label: totalLabel, count: total, suppressed: hideTotal, total: true }].map(
    (c) => (c.suppressed ? { ...c, count: null } : c),
  );
}

const countBetween = (sql, period) => Number(get(sql, [period.start, period.end]).count);

function buildCells(period) {
  const between = (column) => `datetime(${column}) >= datetime(?) AND datetime(${column}) < datetime(?)`;
  const assignments = all(
    `SELECT status, COUNT(*) AS count FROM assignments WHERE ${between('created_at')} GROUP BY status`,
    [period.start, period.end],
  );
  const assigned = (status) => Number(assignments.find((a) => a.status === status)?.count || 0);

  return [
    ...suppressGroup('Knowledge reuse', 'Times reused', [
      {
        label: 'Published adaptations and translations',
        count: countBetween(
          `SELECT COUNT(DISTINCT v.id) AS count FROM derivations d
           JOIN knowledge_versions v ON v.id = d.derived_version_id
           WHERE v.published_at IS NOT NULL AND ${between('v.published_at')}`,
          period,
        ),
      },
      {
        label: 'Signed inspections following guidance',
        count: countBetween(
          `SELECT COUNT(*) AS count FROM inspections
           WHERE status = 'SIGNED' AND guidance_version_id IS NOT NULL AND ${between('signed_at')}`,
          period,
        ),
      },
    ]),
    ...suppressGroup('Specialist requests', 'All requests', [
      { label: 'Confirmed', count: assigned('CONFIRMED') + assigned('COMPLETED') },
      { label: 'Waiting for the client', count: assigned('REQUESTED') },
      { label: 'Suspended', count: assigned('SUSPENDED') },
      { label: 'Cancelled or expired', count: assigned('CANCELLED') },
    ]),
  ];
}

const toReport = (row) =>
  row && {
    id: row.id,
    scope: row.scope,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    minimumGroupSize: row.minimum_group_size,
    cells: JSON.parse(row.cells),
    createdAt: row.created_at,
  };

const listReports = () =>
  all('SELECT * FROM reports WHERE scope = ? ORDER BY period_start DESC', [SCOPE]).map(toReport);

const findReport = (periodStart) =>
  toReport(get('SELECT * FROM reports WHERE scope = ? AND period_start = ?', [SCOPE, periodStart]));

/** `month` is "YYYY-MM". Boundaries are UTC. */
function monthPeriod(month) {
  const [year, monthNumber] = month.split('-').map(Number);
  return {
    start: new Date(Date.UTC(year, monthNumber - 1, 1)).toISOString(),
    end: new Date(Date.UTC(year, monthNumber, 1)).toISOString(),
  };
}

/** Releases a month once. Asking again returns the same figures, so nothing can be compared. */
function releaseReport(month, userId) {
  const period = monthPeriod(month);
  const existing = findReport(period.start);
  if (existing) return { report: existing, created: false };
  run(
    `INSERT INTO reports (id, scope, period_start, period_end, minimum_group_size, cells, generated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      SCOPE,
      period.start,
      period.end,
      MINIMUM_GROUP_SIZE,
      JSON.stringify(buildCells(period)),
      userId,
    ],
  );
  return { report: findReport(period.start), created: true };
}

module.exports = { suppressGroup, monthPeriod, listReports, releaseReport };

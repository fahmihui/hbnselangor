// How long visitor details are kept: 120 days after the last day of the event, then deleted for good.
// Only the totals stay, so past editions can still be compared.
const { addDays } = require('./views');

const KEEP_DAYS = 120;
const OFFICE = { ms: 'Sekretariat MBS', en: 'MBS Secretariat', email: 'urusetia@beliaselangor.com' };
const lastDay = (d) => (d.start ? addDays(d.end || d.start, KEEP_DAYS) : '');

function counts(db, y) {
  const by = (col, order = '') => db.prepare(`SELECT ${col} k, COUNT(*) n FROM passes WHERE year = ? GROUP BY ${col}${order}`).all(y);
  const live = { ...db.prepare('SELECT COUNT(*) total, COALESCE(SUM(notify), 0) notify, COUNT(profile_at) profiles FROM passes WHERE year = ?').get(y), stamped: db.prepare('SELECT COUNT(DISTINCT pass_id) n FROM stamps JOIN stations ON id = station_id WHERE year = ?').get(y).n, ages: by('age'), genders: by('gender'), ethnics: by('ethnic'), districts: by('district', ' ORDER BY n DESC'), sources: by('source', ' ORDER BY n DESC'), stamps: Object.fromEntries(db.prepare('SELECT station_id k, COUNT(*) n FROM stamps JOIN stations ON id = station_id WHERE year = ? GROUP BY station_id').all(y).map((x) => [x.k, x.n])) };
  const kept = live.total ? null : db.prepare('SELECT data, deleted_on FROM visitor_totals WHERE year = ?').get(y);
  return kept ? { ...JSON.parse(kept.data), deleted: kept.deleted_on } : live;
}

// Runs at startup and every few hours. Returns the years it cleared.
function purge(db, today) {
  const cleared = [];
  for (const e of db.prepare('SELECT year, data FROM editions').all()) {
    const last = lastDay(JSON.parse(e.data));
    if (!last || today <= last || !db.prepare('SELECT 1 FROM passes WHERE year = ? LIMIT 1').get(e.year)) continue;
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO visitor_totals (year, data, deleted_on) VALUES (?,?,?) ON CONFLICT(year) DO UPDATE SET data = excluded.data, deleted_on = excluded.deleted_on').run(e.year, JSON.stringify(counts(db, e.year)), today);
      db.prepare('DELETE FROM passes WHERE year = ?').run(e.year);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    cleared.push(e.year);
  }
  if (cleared.length) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return cleared;
}

module.exports = { KEEP_DAYS, OFFICE, lastDay, counts, purge };

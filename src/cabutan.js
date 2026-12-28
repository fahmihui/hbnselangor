// Lucky draw for Akses HBN. The server picks the winner first, at random by entries; the big
// screen then rolls the names to that winner. The roll is CSS only, because the site runs no scripts.
const crypto = require('node:crypto');
const { CSS, esc, pick } = require('./views');
const { UserError } = require('./errors');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // as in akses.js
const ROWS = 48;  // names on the reel; site.css stops it on the second last
const CHARS = 24; // letters on each number reel; site.css stops it on the last
const SAMPLE = ['Aina Sofea binti Rahman', 'Lim Wei Jie', 'Kavitha a/p Suresh', 'Muhammad Haziq bin Azman', 'Tan Mei Ling', 'Arvind a/l Maniam', 'Nur Iman binti Zulkifli', 'Jonathan Anak Jugah', 'Siti Hawa binti Osman', 'Ong Jia Hui', 'Daniel Lajim', 'Farah Nabila binti Khairuddin', 'Prakash a/l Raman', 'Amirul Hakim bin Shahrul', 'Chong Kar Yan', 'Bah Long a/l Ngah', 'Puteri Balqis binti Hamdan', 'Syed Irfan bin Syed Omar'];

const LEFT = "(SELECT COUNT(*) FROM draws WHERE prize_id = p.id AND status = 'sah')";
const list = (db, year) => db.prepare(`SELECT p.*, ${LEFT} won, (SELECT COUNT(*) FROM draws WHERE prize_id = p.id) drawn FROM prizes p WHERE year = ? ORDER BY id`).all(year);
const get = (db, id) => db.prepare(`SELECT p.*, ${LEFT} won, (SELECT COUNT(*) FROM draws WHERE prize_id = p.id) drawn FROM prizes p WHERE id = ?`).get(Number(id) || 0);
const drawOf = (db, id) => db.prepare('SELECT d.*, p.year FROM draws d JOIN prizes p ON p.id = d.prize_id WHERE d.id = ?').get(Number(id) || 0);
const results = (db, year) => db.prepare('SELECT d.*, p.name_ms prize, v.name, v.code, v.phone, v.district FROM draws d JOIN prizes p ON p.id = d.prize_id LEFT JOIN passes v ON v.id = d.pass_id WHERE p.year = ? ORDER BY d.id DESC').all(year);

// One entry for each completed profile (one identity number each), plus one for each reward of the
// kind 'draw' reached with stamps (ganjaran.js). Anyone already drawn is out.
const pool = (db, year, min) => db.prepare("SELECT id, name, 1 + (SELECT COUNT(*) FROM rewards r WHERE r.year = v.year AND kind = 'draw' AND need <= stamps) entries FROM (SELECT id, name, year, (SELECT COUNT(*) FROM stamps WHERE pass_id = passes.id) stamps FROM passes WHERE year = ? AND profile_at IS NOT NULL AND id NOT IN (SELECT pass_id FROM draws WHERE pass_id IS NOT NULL)) v WHERE stamps >= ? ORDER BY id").all(year, min);
function choose(all) {
  let n = crypto.randomInt(all.reduce((sum, v) => sum + v.entries, 0));
  return all.find((v) => (n -= v.entries) < 0);
}
const waiting = (db, prize) => {
  db.prepare("UPDATE draws SET status = 'batal' WHERE prize_id = ? AND status = 'baru' AND pass_id IS NULL").run(prize.id); // deleted their registration
  return db.prepare("SELECT id FROM draws WHERE prize_id = ? AND status = 'baru'").get(prize.id)?.id;
};

function save(db, year, b, old) {
  const s = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60), whole = (v, min, max) => { const n = Number(v); return /^\d+$/.test(String(v ?? '').trim()) && n >= min && n <= max ? n : null; };
  const name = s(b.name_ms), qty = whole(b.qty, 1, 500), min = whole(b.min_stamps, 0, 100);
  if (!name) throw new UserError('Sila isi nama hadiah.');
  if (qty === null) throw new UserError('Bilangan pemenang mesti antara 1 hingga 500.');
  if (min === null) throw new UserError('Cop minimum mesti antara 0 hingga 100.');
  if (old && qty < old.won) throw new UserError(`Hadiah ini sudah ada ${old.won} pemenang.`);
  if (old) db.prepare('UPDATE prizes SET name_ms = ?, name_en = ?, qty = ?, min_stamps = ? WHERE id = ?').run(name, s(b.name_en), qty, min, old.id);
  else db.prepare('INSERT INTO prizes (year, name_ms, name_en, qty, min_stamps) VALUES (?,?,?,?,?)').run(year, name, s(b.name_en), qty, min);
}

// A second press finds the winner still waiting to be confirmed, so it never draws twice.
function draw(db, prize, by, at) {
  const open = waiting(db, prize);
  if (open) return open;
  if (prize.won >= prize.qty) throw new UserError('Semua pemenang hadiah ini sudah dicabut.');
  const all = pool(db, prize.year, prize.min_stamps);
  if (!all.length) throw new UserError('Tiada peserta yang layak untuk hadiah ini.');
  return Number(db.prepare("INSERT INTO draws (prize_id, pass_id, pool, by, at, status) VALUES (?,?,?,?,?,'baru')").run(prize.id, choose(all).id, all.length, by, at).lastInsertRowid);
}
function decide(db, d, status) {
  if (!['sah', 'batal'].includes(status) || !d.pass_id) throw new UserError('Keputusan ini tidak boleh diubah.');
  const p = get(db, d.prize_id);
  if (status === 'sah' && d.status !== 'sah' && p.won >= p.qty) throw new UserError('Semua pemenang hadiah ini sudah ada.');
  db.prepare('UPDATE draws SET status = ? WHERE id = ?').run(status, d.id);
}

function wonNote(db, pass, lang) {
  const won = db.prepare("SELECT p.name_ms, p.name_en FROM draws d JOIN prizes p ON p.id = d.prize_id WHERE d.pass_id = ? AND d.status = 'sah'").all(pass.id);
  return won.map((w) => `<p class="msg" role="status">${lang === 'en' ? 'Congratulations! You won the lucky draw' : 'Tahniah! Anda menang cabutan bertuah'}: ${esc(pick([w.name_ms, w.name_en], lang))}.</p>`).join('');
}

// ---- The big screen
const size = (name) => (name.length > 34 ? ' class="s3"' : name.length > 20 ? ' class="s2"' : '');
const strip = (names) => names.map((n) => `<li${size(n)}><span>${esc(n)}</span></li>`).join('');
// Random names, reused in turn when there are few.
function names(from, count) {
  const a = [...from], top = Math.min(count, a.length);
  for (let i = 0; i < top; i++) { const j = i + crypto.randomInt(a.length - i); [a[i], a[j]] = [a[j], a[i]]; }
  return Array.from({ length: count }, (_, i) => a[i % (top || 1)] || 'AKSES HBN');
}
const letter = () => ALPHABET[crypto.randomInt(ALPHABET.length)];
const slots = (code) => `<div class="slots" role="img" aria-label="No. akses ${esc(code)}">${[...code].map((c) => `<span aria-hidden="true"><i>${Array.from({ length: CHARS - 1 }, letter).join('\n')}\n${c}</i></span>`).join('')}</div>`;
const CONFETTI = `<div class="cft" aria-hidden="true">${'<i></i>'.repeat(40)}</div>`;
const stage = (title, body, cls = '') => `<!DOCTYPE html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | Cabutan bertuah HBN Selangor</title><link rel="icon" href="/img/hbn.png"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Figtree:wght@400;600;700;800&display=swap"><link rel="stylesheet" href="${CSS}"></head><body class="stage ${cls}"><main id="main">${body}</main></body></html>`;
const top = (prize, line, year, practice) => `<div class="hd"><img src="/img/hbn.png" alt="HBN Selangor" width="104" height="92"><div><p>${practice ? '<b class="tag">LATIHAN</b> ' : ''}Cabutan bertuah HBN Selangor ${year}</p><h1>${esc(prize)}</h1><p>${line}</p></div></div>`;
const button = (action, text, cls = 'btn', extra = '', more = '') => `<form method="post" action="${action}">${more}<button class="${cls}"${extra}>${text}</button></form>`;
const turn = (p) => (p.qty > 1 ? `Pemenang ${Math.min(p.won + 1, p.qty)} daripada ${p.qty}` : 'Seorang pemenang');

function idle({ prize, from, year, practice, error }) {
  const few = names(from.map((x) => x.name), 24), n = from.length.toLocaleString('en');
  return stage(prize.name_ms, `${top(prize.name_ms, `${turn(prize)}. ${n} peserta layak.`, year, practice)}<div class="reel"><ul class="spin" aria-hidden="true">${strip([...few, ...few, ...few.slice(0, 3)])}</ul></div><div class="slots" aria-hidden="true">${'<span><b>?</b></span>'.repeat(6)}</div>${error ? `<p class="msg er" role="alert">${esc(error)}</p>` : ''}
<div class="ctl">${practice ? '<form><button class="btn go" name="roll" value="1">Cabut sekarang</button></form>' : from.length ? button(`/admin/cabutan/hadiah/${prize.id}/cabut`, 'Cabut sekarang', 'btn go') : '<p>Belum ada peserta yang layak untuk hadiah ini.</p>'}<a href="/admin/cabutan">Keluar</a></div>`);
}
// roll: play the reels first; without it the winner is simply shown.
function reveal({ prize, winner, from, roll, controls, year, practice }) {
  const fill = names(from.map((x) => x.name).filter((n) => n !== winner.name), ROWS - 1);
  return stage(roll ? 'Cabutan' : 'Pemenang', `${top(prize.name_ms, 'Semak No. akses pada pasport anda.', year, practice)}
<div class="reel">${roll ? `<ul class="run" aria-hidden="true">${strip([...fill.slice(0, ROWS - 2), winner.name, fill[ROWS - 2]])}</ul>` : ''}<div class="won" role="status">${winner.avatar ? `<img src="/avatar/${winner.avatar}.svg" alt="" width="160" height="160">` : ''}<div><p>Tahniah!</p><h2${size(winner.name)}>${esc(winner.name)}</h2><p>${esc(winner.district)}</p></div></div></div>
${slots(winner.code)}<div class="ctl late">${controls}</div>${CONFETTI}`, roll ? 'rolling' : 'done');
}
function practice(year, roll) {
  const prize = { name_ms: 'Hadiah contoh', qty: 1, won: 0 }, from = SAMPLE.map((name) => ({ name }));
  if (!roll) return idle({ prize, from, year, practice: true });
  const winner = { name: SAMPLE[crypto.randomInt(SAMPLE.length)], code: Array.from({ length: 6 }, letter).join(''), district: 'Nama rekaan untuk latihan', avatar: ['bintang', 'songkok', 'melati', 'kompas'][crypto.randomInt(4)] };
  return reveal({ prize, winner, from, roll, year, practice: true, controls: '<a class="btn go" href="/admin/cabutan/cuba">Cuba lagi</a><a href="/admin/cabutan">Keluar</a>' });
}
function resultPage(db, d, roll) {
  const prize = get(db, d.prize_id), winner = db.prepare('SELECT name, code, district, avatar FROM passes WHERE id = ?').get(d.pass_id), base = `/admin/cabutan/undi/${d.id}`;
  const next = prize.won < prize.qty ? prize : list(db, prize.year).find((p) => p.won < p.qty);
  const controls = d.status === 'baru' ? `${button(base, 'Sahkan pemenang', 'btn go', ' name="status" value="sah"')}${button(base, 'Tiada, cabut semula', 'btn o', ' name="status" value="batal"')}` : `${next ? `<a class="btn go" href="/admin/cabutan/hadiah/${next.id}">${next.id === prize.id ? 'Pemenang seterusnya' : `Seterusnya: ${esc(next.name_ms)}`}</a>` : '<p>Semua hadiah sudah dicabut.</p>'}<a href="/admin/cabutan">Keluar</a>`;
  return reveal({ prize, winner, from: roll ? pool(db, prize.year, prize.min_stamps) : [], roll, controls, year: prize.year });
}

// ---- Organiser list: body only, admin.js adds the frame
const field = (label, name, value, attr = '') => `<label>${label}<input name="${name}" value="${esc(value ?? '')}" ${attr}></label>`;
const form = (p, action) => `<form method="post" action="${action}">${field('Nama hadiah (BM)', 'name_ms', p.name_ms, 'required maxlength="60" placeholder="Contoh: Basikal"')}${field('Nama hadiah (English, pilihan)', 'name_en', p.name_en, 'maxlength="60"')}<div class="two">${field('Bilangan pemenang', 'qty', p.qty ?? 1, 'type="number" min="1" max="500" required')}${field('Cop minimum untuk layak', 'min_stamps', p.min_stamps ?? 0, 'type="number" min="0" max="100" required')}</div><p class="mut hint">0 bermaksud semua yang berdaftar dan lengkap profil layak, termasuk untuk cabutan utama. Letak 1 atau lebih jika hanya pengunjung yang mendapat cop boleh menang.</p><button class="btn n">${p.id ? 'Simpan' : 'Tambah hadiah'}</button></form>`;
const when = (iso) => new Date(Date.parse(iso) + 8 * 3600e3).toLocaleString('ms-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const STATUS = { baru: 'Belum disahkan', sah: 'Pemenang', batal: 'Tidak dikira' };
function body(db, { year, active, note, values }) {
  const prizes = list(db, year), rows = results(db, year), extra = db.prepare("SELECT need FROM rewards WHERE year = ? AND kind = 'draw' ORDER BY need").all(year).map((r) => r.need);
  return `<section class="sec"><a href="/admin"><b>Kembali</b></a><h1>Cabutan bertuah ${year}</h1>${note}<p class="lead">Setiap pengunjung yang lengkap profil dapat satu penyertaan${extra.length ? `, dan satu lagi pada ${extra.join(' dan ')} cop` : ''}. Sistem memilih secara rawak, kemudian nama berputar di skrin besar.</p>${active ? `<p><a class="btn n" href="/admin/cabutan/cuba">Cuba dengan nama contoh</a></p>
<p class="mut note">Buka skrin cabutan pada komputer yang disambung ke projektor, kemudian tekan F11 untuk skrin penuh. Jika nama tidak berputar, hidupkan kesan animasi dalam tetapan komputer itu.</p>` : ''}</section>
<section class="sec"><h2>Hadiah</h2>${prizes.length ? prizes.map((p) => `<div class="box prz"><h3>${esc(p.name_ms)}</h3><p>${p.won} daripada ${p.qty} pemenang. ${p.min_stamps ? `Layak dengan ${p.min_stamps} cop atau lebih` : 'Semua yang lengkap profil layak'}${active ? `: ${pool(db, year, p.min_stamps).length.toLocaleString('en')} orang sekarang` : ''}.</p>${active ? `<div class="row">${p.won < p.qty ? `<a class="btn" href="/admin/cabutan/hadiah/${p.id}">Buka skrin cabutan</a>` : '<b>Selesai</b>'}</div><details><summary>Ubah hadiah</summary>${form(p, `/admin/cabutan/hadiah/${p.id}`)}${p.drawn ? '' : button(`/admin/cabutan/hadiah/${p.id}/padam`, 'Padam hadiah ini', 'lk2')}</details>` : ''}</div>`).join('') : '<p>Belum ada hadiah.</p>'}</section>
${active ? `<section class="sec"><h2>Tambah hadiah</h2>${form(values || {}, '/admin/cabutan')}</section>` : ''}
<section class="sec"><h2>Keputusan (${rows.filter((r) => r.status === 'sah').length} pemenang)</h2>${rows.length ? `<ul class="rows res">${rows.map((r) => `<li><span><b>${esc(r.name || 'Pendaftaran sudah dipadam')}</b>${r.code ? ` ${r.code}, <a href="tel:+${r.phone}">+${r.phone}</a>` : ''}<br>${esc(r.prize)}<br><span class="mut">${STATUS[r.status]}. Dicabut ${when(r.at)} oleh ${esc(r.by)}, daripada ${r.pool.toLocaleString('en')} peserta layak.</span></span>${active && r.pass_id ? button(`/admin/cabutan/undi/${r.id}`, r.status === 'batal' ? 'Kira semula' : r.status === 'sah' ? 'Batalkan' : 'Sahkan', 'lk2', ` name="status" value="${r.status === 'sah' ? 'batal' : 'sah'}"`, '<input type="hidden" name="dari" value="senarai">') : ''}</li>`).join('')}</ul><p class="mut note">Orang yang sudah dicabut tidak dicabut lagi, termasuk yang tidak dikira.</p>` : '<p>Belum ada cabutan.</p>'}</section>`;
}

module.exports = { list, get, drawOf, waiting, pool, save, draw, decide, wonNote, idle, practice, resultPage, body };

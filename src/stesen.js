const { CSS } = require('./views');
// Activities as stamp stations. Crew open the station's link once on their phone; after that,
// scanning a visitor's passport QR (/s/CODE) with the phone camera shows the stamp button.
const crypto = require('node:crypto');
const qrcode = require('qrcode-generator');
const V = require('./views');
const P = require('./profil');
const { UserError } = require('./errors');
const { esc, pick } = V;

// Stamp drawings (24 x 24 line icons) and inks. The order is stored in the database: add at the end only.
const MARKS = [['Makanan', 'M7 3v7a2 2 0 0 0 4 0V3M9 12v9M17 21V3c-3 1-4 5-4 9h4'], ['Fesyen', 'M8 3 3 7l3 4 1-1v11h10V10l1 1 3-4-5-4c-1 3-7 3-8 0Z'], ['Jentera', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3'], ['Kerjaya', 'M3 7h18v11H3ZM12 10a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM6 10v5M18 10v5'], ['Muzik', 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'], ['Kesihatan', 'M12 21C2 14 2 5 8 4c2 0 3 1 4 3 1-2 2-3 4-3 6 1 6 10-4 17Z'], ['Permainan', 'M7 7h10c4 0 5 11 2 11-2 0-3-3-4-3H9c-1 0-2 3-4 3C2 18 3 7 7 7ZM7 11h4M9 9v4M16 10v.1M17 13v.1'], ['Laluan', 'M3 12h14M12 6l6 6-6 6M21 4v16'], ['Pentas', 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11c0 9 14 9 14 0M12 18v4M8 22h8'], ['Video', 'M4 4h16v16H4ZM10 8v8l6-4Z'], ['Sukan', 'M2 9v6M5 6v12M19 6v12M22 9v6M5 12h14'], ['Bintang', 'm12 2 3 7 7 .5-5.5 4.5L18 21l-6-4-6 4 1.5-7L2 9.5 9 9Z'], ['Agensi', 'M12 2 3 6v6c0 5 4 8 9 10 5-2 9-5 9-10V6ZM8 12l3 3 5-6']];
const INKS = [['Biru', '#1b5fa6'], ['Navy', '#1c1a6b'], ['Hijau', '#0c6b52'], ['Ungu', '#7a2a86'], ['Jingga', '#a8470c']];
const FRAMES = ['<circle cx="100" cy="100" r="94" stroke-width="6"/><circle cx="100" cy="100" r="85" stroke-width="2.5"/>', '<rect x="6" y="28" width="188" height="144" rx="12" stroke-width="6"/><rect x="15" y="37" width="170" height="126" rx="6" stroke-width="2"/>', '<path d="M100 4 183 52v96l-83 48-83-48V52Z" stroke-width="6" stroke-linejoin="round"/><path d="M100 17 172 58v84l-72 41-72-41V58Z" stroke-width="2"/>', '<ellipse cx="100" cy="100" rx="96" ry="76" stroke-width="6"/><ellipse cx="100" cy="100" rx="86" ry="66" stroke-width="2"/>'];
// Worn-ink edge, drawn once on each page that has stamps.
const ROUGH = '<svg class="vh" aria-hidden="true"><filter id="rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="2" seed="4" result="a"/><feDisplacementMap in="SourceGraphic" in2="a" scale="2.6" result="d"/><feTurbulence type="fractalNoise" baseFrequency=".5" numOctaves="2" seed="9"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -7 5.2" result="h"/><feComposite in="d" in2="h" operator="in"/></filter></svg>';

// Long names go on two lines, split at the space nearest the middle.
function lines(name) {
  const s = name.toUpperCase();
  if (s.length <= 11) return [s];
  const gaps = [...s].flatMap((c, i) => (c === ' ' ? [i] : [])).sort((a, b) => Math.abs(a - s.length / 2) - Math.abs(b - s.length / 2));
  return gaps.length ? [s.slice(0, gaps[0]), s.slice(gaps[0] + 1)] : [s];
}
function cop(st, date, lang) {
  const c = INKS[st.ink]?.[1] || INKS[0][1], name = pick([st.name_ms, st.name_en], lang), rows = lines(name), turn = [-9, 7, -4, 11, -12, 5][st.id % 6];
  const text = (y, size, t, max = 136) => `<text x="100" y="${y}" text-anchor="middle" font-size="${size}"${t.length * size * 0.74 > max ? ` textLength="${max}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(t)}</text>`;
  const size = rows.length > 1 ? 15 : Math.min(24, Math.max(13, Math.floor(180 / rows[0].length)));
  return `<svg viewBox="0 0 200 200" class="ink" role="img" aria-label="${esc(name)}"><g transform="rotate(${turn} 100 100)" filter="url(#rough)" fill="none" stroke="${c}">${FRAMES[st.id % 4]}<g transform="translate(82 45) scale(1.5)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${MARKS[st.mark]?.[1] || MARKS[11][1]}"/></g><path d="M36 88H164M36 127H164" stroke-width="2.5"/><g fill="${c}" stroke="none"><g class="cn">${rows.length > 1 ? text(105, size, rows[0]) + text(121.5, size, rows[1]) : text(107.5 + size * 0.36, size, rows[0])}</g><g font-weight="800">${text(142, 12, date || String(st.year))}${text(155, 9.5, 'HBN SELANGOR', 92)}</g></g></g></svg>`;
}
const stampDate = (iso, lang) => new Date(Date.parse(iso) + 8 * 3600e3).toLocaleDateString(lang === 'en' ? 'en-GB' : 'ms-MY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
const stampTime = (iso) => V.clock(new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(11, 16), 'ms');

// ---- Data
const newKey = () => crypto.randomBytes(16).toString('base64url');
const list = (db, year) => db.prepare('SELECT s.*, (SELECT COUNT(*) FROM stamps WHERE station_id = s.id) n FROM stations s WHERE year = ? ORDER BY day, start, id').all(year);
const get = (db, id) => db.prepare('SELECT s.*, (SELECT COUNT(*) FROM stamps WHERE station_id = s.id) n FROM stations s WHERE id = ?').get(Number(id) || 0);
const byKey = (db, key, year) => (/^[\w-]{22}$/.test(key || '') ? db.prepare('SELECT * FROM stations WHERE key = ? AND year = ? AND scan = 1').get(key, year) : undefined);

function save(db, year, days, b, id) {
  const s = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max), num = (v, max) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n < max ? n : 0; };
  const time = (v) => { const t = s(v, 5); if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new UserError('Masa tidak sah.'); return t; };
  const row = { name_ms: s(b.name_ms, 40), name_en: s(b.name_en, 40), about_ms: s(b.about_ms, 300), about_en: s(b.about_en, 300), place: s(b.place, 80), day: num(b.day, days + 1), start: time(b.start), end: time(b.end), mark: num(b.mark, MARKS.length), ink: num(b.ink, INKS.length), show: b.show === '1' ? 1 : 0 };
  if (!row.name_ms) throw new UserError('Sila isi nama aktiviti.');
  if (row.end && !row.start) throw new UserError('Sila isi masa mula.');
  if (row.end && row.end <= row.start) throw new UserError('Masa tamat mesti selepas masa mula.');
  const cols = Object.keys(row).map((c) => `"${c}"`);
  if (id) { db.prepare(`UPDATE stations SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(row), id); return id; }
  return Number(db.prepare(`INSERT INTO stations (year, key, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`).run(year, newKey(), ...Object.values(row)).lastInsertRowid);
}

// ---- Visitor side
const hours = (s, lang) => [s.start, s.end].filter(Boolean).map((t) => V.clock(t, lang)).join(lang === 'en' ? ' to ' : ' hingga ');
function publicList(stations, d, lang) {
  const en = lang === 'en', shown = stations.filter((s) => s.show);
  if (!shown.length) return '';
  const day = (n) => (n ? (d.start ? V.dayName(d.start, n, lang) : `${en ? 'Day' : 'Hari'} ${n}`) : en ? 'Every day' : 'Setiap hari');
  return `<section class="sec" id="aktiviti">${ROUGH}<div class="in"><h2>${en ? 'Activities and stamp stations' : 'Aktiviti dan stesen cop'}</h2><p class="lead">${en ? 'Join an activity, show your passport to the crew, and collect its stamp.' : 'Sertai aktiviti, tunjukkan pasport kepada krew, dan kumpul copnya.'}</p><ul class="sts">${shown.map((s) => `<li>${cop(s, '', lang)}<div><h3>${esc(pick([s.name_ms, s.name_en], lang))}</h3><p class="mut">${esc([day(s.day), hours(s, lang), s.place].filter(Boolean).join(', '))}</p>${pick([s.about_ms, s.about_en], lang) ? `<p>${esc(pick([s.about_ms, s.about_en], lang))}</p>` : ''}</div></li>`).join('')}</ul></div></section>`;
}
function passportPages(db, pass, lang) {
  const en = lang === 'en', got = new Map(db.prepare('SELECT station_id, at FROM stamps WHERE pass_id = ?').all(pass.id).map((x) => [x.station_id, x.at])), all = list(db, pass.year).filter((s) => s.show || got.has(s.id));
  if (!all.length) return '';
  const pages = Array.from({ length: Math.ceil(all.length / 6) }, (_, i) => all.slice(i * 6, i * 6 + 6));
  return `${ROUGH}<h2 class="day" id="cop">${en ? `${got.size} of ${all.length} stamps` : `${got.size} daripada ${all.length} cop`}</h2><p class="note">${got.size === all.length ? (en ? 'Every station explored. Congratulations!' : 'Semua stesen sudah dijelajah. Tahniah!') : en ? 'Join the activity at a station, then show your QR code to the crew. Reload this page to see the new stamp.' : 'Sertai aktiviti di stesen, kemudian tunjukkan kod QR kepada krew. Muat semula halaman ini untuk melihat cop baharu.'}</p>
<div class="cps">${pages.map((p, i) => `<div class="pg pap"><ul>${p.map((s) => `<li>${got.has(s.id) ? cop(s, stampDate(got.get(s.id), lang), lang) : `<span class="no">${esc(pick([s.name_ms, s.name_en], lang))}</span>`}</li>`).join('')}</ul><span class="pgn">${i + 1} / ${pages.length}</span></div>`).join('')}</div>`;
}

// ---- Crew screens (BM). They show the visitor's name and avatar only.
const CREW = 'hbn_krew';
const crewKey = (req) => (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${CREW}=`))?.slice(CREW.length + 1);
const crewCookie = (key, secure) => `${CREW}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${key ? 3 * 86400 : 0}${secure ? '; Secure' : ''}`;
const shell = (title, body) => `<!DOCTYPE html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | HBN Selangor</title><link rel="icon" href="/img/hbn.png"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Figtree:wght@400;600;700;800&display=swap"><link rel="stylesheet" href="${CSS}"></head><body class="adm"><header><div class="in"><span class="lg"><img src="/img/hbn.png" alt="" width="52" height="46"><span>Krew stesen<br>HBN Selangor</span></span></div></header><main class="in krw" id="main">${body}</main></body></html>`;
const msgOf = (m) => (m ? `<p class="msg${m.error ? ' er' : ''}" role="${m.error ? 'alert' : 'status'}">${esc(m.text)}</p>` : '');
const manual = '<form method="post" action="/krew/cari"><label>Atau taip No. akses pada pasport<input name="code" required maxlength="10" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC234"></label><button class="btn o">Cari pasport</button></form>';

const crewStart = (st) => shell(st.name_ms, `<section class="sec">${ROUGH}<div class="bigcop">${cop(st, '', 'ms')}</div><h1>${esc(st.name_ms)}</h1><p class="lead">Telefon ini akan memberi cop bagi stesen ini selama 3 hari.</p><form method="post" action="/krew/${st.key}"><button class="btn wide">Mula beri cop</button></form></section>`);
const crewHome = (st, n, m) => shell(st.name_ms, `<section class="sec"><h1>${esc(st.name_ms)}</h1>${msgOf(m)}<p class="lead"><b>${n}</b> cop diberi hari ini di stesen ini.</p><ol class="stp"><li>Buka <b>kamera</b> telefon anda.</li><li>Halakan ke kod QR pada pasport pengunjung.</li><li>Tekan pautan yang keluar, kemudian tekan <b>Beri cop</b>.</li></ol>${manual}<form method="post" action="/krew/keluar"><button class="lk2">Berhenti di telefon ini</button></form></section>`);
const crewEnded = () => shell('Pautan tamat', '<section class="sec"><h1>Pautan stesen tidak aktif</h1><p class="lead">Minta pautan stesen yang baharu daripada Koordinator atau Urus Setia.</p></section>');
const scanInfo = () => shell('Pasport Akses HBN', '<section class="sec"><h1>Pasport Akses HBN</h1><p class="lead">Kod QR ini untuk diimbas oleh krew stesen. Tunjukkan pasport anda kepada krew untuk mendapatkan cop.</p><p lang="en" class="mut">This QR code is for station crew. Show your passport to the crew to collect a stamp.</p><p class="act"><a class="btn n" href="/akses">Buka Akses HBN</a></p></section>');
function crewPass({ st, pass, at, total }) {
  if (!pass) return shell('Tidak ditemui', `<section class="sec"><h1>Pasport tidak ditemui</h1><p class="lead">Semak No. akses, atau minta pengunjung membuka semula pasportnya.</p>${manual}<p><a class="btn n" href="/krew">Kembali</a></p></section>`);
  const who = `<div class="who vis">${pass.avatar ? `<img src="/avatar/${pass.avatar}.svg" alt="" width="96" height="96">` : ''}<div><h1>${esc(pass.name)}</h1><p class="mut">${pass.code}, ${total} cop dikumpul</p></div></div>`;
  if (!P.done(pass)) return shell(pass.name, `<section class="sec">${who}<p class="msg er" role="alert">Profil belum lengkap. Minta pengunjung kemas kini profil dahulu.</p><p><a class="btn n" href="/krew">Kembali</a></p></section>`);
  const code = `<input type="hidden" name="code" value="${pass.code}">`;
  return shell(pass.name, `<section class="sec">${ROUGH}${who}${at ? `<div class="bigcop hit">${cop(st, stampDate(at, 'ms'), 'ms')}</div><p class="msg" role="status">Cop ${esc(st.name_ms)} sudah diberi, ${stampTime(at)}.</p><p>Imbas pasport seterusnya dengan kamera telefon.</p><div class="row"><a class="btn n" href="/krew">Kembali ke stesen</a><form method="post" action="/krew/batal">${code}<button class="lk2">Batalkan cop ini</button></form></div>` : `<form method="post" action="/krew/cop">${code}<button class="btn wide give">Beri cop ${esc(st.name_ms)}</button></form><p><a class="lk2" href="/krew">Bukan orang ini</a></p>`}</section>`);
}

// ---- Organiser screens: bodies only, admin.js adds the frame
const field = (label, name, value, attr = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attr}></label>`;
function form(s, days, action) {
  const area = (label, name) => `<label>${label}<textarea name="${name}" rows="3" maxlength="300">${esc(s[name])}</textarea></label>`, on = (a, b) => (Number(a || 0) === b ? ' checked' : '');
  return `<form method="post" action="${action}">${field('Nama aktiviti (BM)', 'name_ms', s.name_ms, 'required maxlength="40" placeholder="Contoh: Port Gaming"')}${field('Nama aktiviti (English, pilihan)', 'name_en', s.name_en, 'maxlength="40"')}${area('Keterangan (BM, pilihan)', 'about_ms')}${area('Keterangan (English, pilihan)', 'about_en')}${field('Tempat', 'place', s.place, 'maxlength="80" placeholder="Contoh: Dewan A, reruai 12"')}<label>Hari<select name="day">${Array.from({ length: days + 1 }, (_, i) => `<option value="${i}"${Number(s.day) === i ? ' selected' : ''}>${i ? `Hari ${i}` : 'Setiap hari'}</option>`).join('')}</select></label><div class="two">${field('Masa mula (pilihan)', 'start', s.start, 'type="time"')}${field('Masa tamat (pilihan)', 'end', s.end, 'type="time"')}</div>
<fieldset><legend>Lukisan pada cop</legend><div class="mks">${MARKS.map(([n, d], i) => `<label><input type="radio" name="mark" value="${i}"${on(s.mark, i)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg><span>${n}</span></label>`).join('')}</div></fieldset>
<fieldset><legend>Warna dakwat</legend><div class="mks">${INKS.map(([n, c], i) => `<label><input type="radio" name="ink" value="${i}"${on(s.ink, i)}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="${c}"/></svg><span>${n}</span></label>`).join('')}</div></fieldset>
<label class="chk"><input type="checkbox" name="show" value="1"${s.show ? ' checked' : ''}><span><b>Papar kepada pengunjung</b><br>Aktiviti ini muncul di halaman Atur cara dan dalam pasport.</span></label><button class="btn n">${s.id ? 'Simpan' : 'Tambah aktiviti'}</button></form>`;
}
const listBody = ({ stations, days, note, year, values }) => `<section class="sec"><a href="/admin"><b>Kembali</b></a><h1>Aktiviti dan stesen ${year}</h1>${note}<p class="lead">Setiap aktiviti ialah satu stesen cop dengan pautan imbasan sendiri untuk krew.</p>${stations.length ? `<ul class="rows">${stations.map((s) => `<li><span><b>${esc(s.name_ms)}</b><br><span class="mut">${esc([s.place, hours(s, 'ms'), `${s.n} cop`, s.show ? '' : 'disembunyikan', s.scan ? '' : 'imbasan ditutup'].filter(Boolean).join(', '))}</span></span><a href="/admin/stesen/${s.id}">Buka</a></li>`).join('')}</ul>` : '<p>Belum ada aktiviti.</p>'}</section><section class="sec"><h2>Tambah aktiviti</h2>${form(values || { show: 1, mark: 11 }, days, '/admin/stesen')}</section>`;
function stationBody({ s, days, note, site, values }) {
  const url = `${site}/krew/${s.key}`, q = qrcode(0, 'M'), base = `/admin/stesen/${s.id}`; q.addData(url); q.make();
  return `<section class="sec">${ROUGH}<a href="/admin/stesen"><b>Kembali</b></a><h1>${esc(s.name_ms)}</h1>${note}<div class="stn"><div class="bigcop">${cop(s, '', 'ms')}</div><div><h2>Pautan krew</h2>${s.scan ? `<p>Krew buka pautan ini sekali di telefon mereka, kemudian imbas pasport dengan kamera. Boleh dibuka di banyak telefon.</p><div class="q" role="img" aria-label="Kod QR pautan krew">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div><p class="url">${esc(url)}</p><div class="row"><a class="btn n" rel="noreferrer" href="https://wa.me/?text=${encodeURIComponent(`Pautan krew stesen ${s.name_ms}, HBN Selangor: ${url}`)}">Hantar melalui WhatsApp</a><a class="btn o" href="/krew/${s.key}">Imbas dengan telefon ini</a></div>` : '<p>Imbasan <b>ditutup</b>. Krew tidak boleh memberi cop di stesen ini.</p>'}
<div class="row act"><form method="post" action="${base}/imbas"><button class="lk2" name="scan" value="${s.scan ? 0 : 1}">${s.scan ? 'Tutup imbasan' : 'Buka imbasan'}</button></form><form method="post" action="${base}/pautan"><button class="lk2">Tukar pautan</button></form></div><p class="mut note">Tukar pautan jika ia tersebar kepada bukan krew. Pautan lama terus tidak boleh digunakan.</p></div></div></section>
<section class="sec"><h2>Butiran aktiviti</h2>${form(values ? { ...values, id: s.id } : s, days, base)}</section>
<section class="sec"><h2>Padam aktiviti</h2>${s.n ? `<p>${s.n} pengunjung sudah mendapat cop ini, jadi ia tidak boleh dipadam. Tutup imbasan atau sembunyikannya.</p>` : `<form method="post" action="${base}/padam"><button class="btn o">Padam aktiviti ini</button></form>`}</section>`;
}

module.exports = { shell, msgOf, manual, MARKS, INKS, list, get, byKey, save, newKey, publicList, passportPages, crewKey, crewCookie, crewStart, crewHome, crewEnded, crewPass, scanInfo, listBody, stationBody };

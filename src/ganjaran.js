// Rewards for reaching a number of stamps: a gift at the counter, one more lucky draw entry, or a
// certificate. All but gifts open by themselves. Counter crew open the
// counter link once on their phone, then scan passports the same way as station crew.
const qrcode = require('qrcode-generator');
const { CSS, esc, pick } = require('./views');
const { shell, msgOf, manual, newKey } = require('./stesen');
const P = require('./profil');
const { UserError } = require('./errors');

const KINDS = [['gift', 'Hadiah di kaunter'], ['draw', 'Satu penyertaan tambahan cabutan bertuah'], ['serta', 'Sijil penyertaan'], ['sijil', 'Sijil pengunjung aktif']];
const isCert = (r) => r.kind === 'serta' || r.kind === 'sijil';
const STARTER = [{ kind: 'serta', need: 3, name_ms: 'E-sijil Penyertaan', name_en: 'E-certificate of Participation' }, { kind: 'gift', need: 5, name_ms: 'Cenderahati di kaunter', name_en: 'Gift at the counter' }, { kind: 'draw', need: 9, name_ms: 'Penyertaan tambahan cabutan', name_en: 'Extra lucky draw entry' }, { kind: 'sijil', need: 13, name_ms: 'E-sijil Pengunjung Aktif', name_en: 'Active Visitor e-certificate' }];
const COUNT = '(SELECT COUNT(*) FROM claims WHERE reward_id = r.id) n';
const list = (db, year) => db.prepare(`SELECT r.*, ${COUNT} FROM rewards r WHERE year = ? ORDER BY need, id`).all(year);
const get = (db, id) => db.prepare(`SELECT r.*, ${COUNT} FROM rewards r WHERE id = ?`).get(Number(id) || 0);
const left = (r) => (r.stock === null ? Infinity : r.stock - r.n);
const counter = (db, year) => db.prepare('SELECT * FROM counters WHERE year = ?').get(year);
const byKey = (db, key, year) => (/^[\w-]{22}$/.test(key || '') ? db.prepare('SELECT * FROM counters WHERE key = ? AND year = ? AND "open" = 1').get(key, year) : undefined);
const setKey = (db, year) => db.prepare('INSERT INTO counters (year, key) VALUES (?,?) ON CONFLICT(year) DO UPDATE SET key = excluded.key').run(year, newKey());

function save(db, year, b, old) {
  const s = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), whole = (v, min, max) => { const t = String(v ?? '').trim(), n = Number(t); return /^\d+$/.test(t) && n >= min && n <= max ? n : undefined; };
  const name = s(b.name_ms), need = whole(b.need, 1, 100), kind = KINDS.some(([k]) => k === b.kind) ? b.kind : 'gift', stock = kind !== 'gift' || String(b.stock ?? '').trim() === '' ? null : whole(b.stock, 1, 1000000);
  if (!name) throw new UserError('Sila isi nama ganjaran.');
  if (need === undefined) throw new UserError('Bilangan cop mesti antara 1 hingga 100.');
  if (stock === undefined) throw new UserError('Stok mesti nombor 1 atau lebih. Biarkan kosong jika tiada had.');
  if (old?.n && kind !== 'gift') throw new UserError('Hadiah ini sudah diberi di kaunter, jadi jenisnya tidak boleh ditukar.');
  if (old && stock !== null && stock < old.n) throw new UserError(`${old.n} ganjaran ini sudah diberi, jadi stok tidak boleh kurang daripada itu.`);
  if (old) db.prepare('UPDATE rewards SET name_ms = ?, name_en = ?, need = ?, kind = ?, stock = ? WHERE id = ?').run(name, s(b.name_en), need, kind, stock, old.id);
  else db.prepare('INSERT INTO rewards (year, name_ms, name_en, need, kind, stock) VALUES (?,?,?,?,?,?)').run(year, name, s(b.name_en), need, kind, stock);
  if (!counter(db, year)) setKey(db, year);
}

// Each gift once per visitor. Reaching a later gift does not use up the stamps of an earlier one.
function standing(db, pass) {
  const got = new Map(db.prepare('SELECT reward_id, at FROM claims WHERE pass_id = ?').all(pass.id).map((c) => [c.reward_id, c.at])), stamps = db.prepare('SELECT COUNT(*) n FROM stamps WHERE pass_id = ?').get(pass.id).n;
  return { stamps, rewards: list(db, pass.year).map((r) => ({ ...r, at: got.get(r.id), state: r.kind !== 'gift' ? (stamps >= r.need ? 'open' : 'far') : got.has(r.id) ? 'got' : left(r) <= 0 ? 'out' : stamps >= r.need ? 'ready' : 'far' })) };
}
function give(db, pass, id, at) {
  const r = standing(db, pass).rewards.find((x) => x.id === Number(id));
  if (P.done(pass) && r?.state === 'ready') db.prepare('INSERT INTO claims (reward_id, pass_id, at) VALUES (?,?,?)').run(r.id, pass.id, at);
}
const takeBack = (db, pass, id) => db.prepare('DELETE FROM claims WHERE pass_id = ? AND reward_id = ?').run(pass.id, Number(id) || 0);

// ---- Visitor side
const GIFT = 'M-9-3H9V10H-9ZM-11-8H11V-3H-11ZM0-8V10M0-8C-9-8-8-17-2-14 0-13 0-10 0-8 0-10 0-13 2-14 8-17 9-8 0-8';
// A winding path with one stop for each stamp and a gift at each reward.
function trail(stamps, rewards, en) {
  const end = Math.max(...rewards.map((r) => r.need)), across = 5, at = (i) => { const row = Math.floor(i / across), c = i % across; return [40 + 70 * (row % 2 ? across - 1 - c : c), 46 + row * 74]; };
  const pts = Array.from({ length: end }, (_, i) => at(i)), h = pts[end - 1][1] + 44;
  // Rows join with a half circle on the outside edge.
  const path = (n) => pts.slice(0, n).map(([x, y], i) => (i && y !== pts[i - 1][1] ? `A37 37 0 0 ${Math.floor((i - 1) / across) % 2 ? 0 : 1} ${x} ${y}` : `${i ? 'L' : 'M'}${x} ${y}`)).join(''), done = Math.min(stamps, end);
  const stop = ([x, y], i) => {
    const r = rewards.filter((q) => q.need === i + 1), on = i < stamps;
    if (!r.length) return `<circle cx="${x}" cy="${y}" r="13" fill="${on ? '#0c6b52' : '#fff'}" stroke="${on ? '#0c6b52' : '#8b7f63'}" stroke-width="2.5"/>${on ? `<path d="M${x - 5} ${y}l4 4 7-8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : `<text x="${x}" y="${y + 5}" text-anchor="middle" font-size="14" font-weight="700" fill="#55516f">${i + 1}</text>`}`;
    const got = r.every((q) => q.state === 'got' || q.state === 'open');
    return `<circle cx="${x}" cy="${y}" r="25" fill="${got ? '#0c6b52' : on ? '#fbec05' : '#fff'}" stroke="${got ? '#0c6b52' : '#9e1218'}" stroke-width="3"/><path transform="translate(${x} ${y + 3})" d="${GIFT}" fill="none" stroke="${got ? '#fff' : '#9e1218'}" stroke-width="2.4" stroke-linejoin="round"/><g><rect x="${x - 14}" y="${y + 19}" width="28" height="18" rx="9" fill="#1c1a6b"/><text x="${x}" y="${y + 32.5}" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">${i + 1}</text></g>`;
  };
  return `<svg class="trl" viewBox="0 0 360 ${h}" role="img" aria-label="${en ? `${stamps} stamps collected on the trail to ${end}` : `${stamps} cop dikumpul pada laluan ke ${end} cop`}"><path d="${path(end)}" fill="none" stroke="#b9a77c" stroke-width="5" stroke-dasharray="2 11" stroke-linecap="round"/>${done > 1 ? `<path d="${path(done)}" fill="none" stroke="#0c6b52" stroke-width="5"/>` : ''}${pts.map(stop).join('')}</svg>`;
}
function passportPart(db, pass, lang) {
  const en = lang === 'en', { stamps, rewards } = standing(db, pass);
  if (!rewards.length) return '';
  const next = rewards.find((r) => r.state === 'far'), ready = rewards.filter((r) => r.state === 'ready').length;
  const say = { got: () => (en ? 'Claimed' : 'Sudah dituntut'), out: () => (en ? 'All given out' : 'Sudah habis'), ready: () => (en ? 'Ready to claim' : 'Boleh dituntut'), open: (r) => (!isCert(r) ? (en ? 'Your extra entry is counted' : 'Penyertaan tambahan sudah dikira') : signed(db, pass.year) ? `<a href="${en ? '/en' : ''}/akses/p/${pass.token}/sijil?no=${r.id}">${en ? 'Open my certificate' : 'Buka sijil saya'}</a>` : en ? 'Reached. Your certificate will open here soon.' : 'Tercapai. Sijil anda akan dibuka di sini tidak lama lagi.'), far: (r) => (en ? `${r.need - stamps} more to go` : `Lagi ${r.need - stamps} cop`) };
  return `<h2 class="day" id="ganjaran">${en ? 'Rewards trail' : 'Laluan ganjaran'}</h2><p class="note">${ready ? (en ? 'You have a reward waiting. Show your QR code at the rewards counter to claim it.' : 'Ganjaran anda sedia menunggu. Tunjukkan kod QR di kaunter ganjaran untuk menuntutnya.') : next ? (en ? `Collect ${next.need - stamps} more ${next.need - stamps === 1 ? 'stamp' : 'stamps'} to reach your next reward.` : `Kumpul ${next.need - stamps} cop lagi untuk ganjaran seterusnya.`) : (en ? 'You have reached the end of the trail. Congratulations!' : 'Anda sudah sampai ke hujung laluan. Tahniah!')}</p>
<div class="rwd"><div class="map pap">${trail(stamps, rewards, en)}</div><ul>${rewards.map((r) => `<li class="${r.state}"><b class="nd">${r.need}<small>${en ? (r.need === 1 ? 'stamp' : 'stamps') : 'cop'}</small></b><span><b>${esc(pick([r.name_ms, r.name_en], lang))}</b><br>${say[r.state](r)}</span></li>`).join('')}</ul></div>`;
}
function publicPart(db, year, lang) {
  const en = lang === 'en', rewards = list(db, year);
  return rewards.length ? `<section class="sec" id="ganjaran"><div class="in"><h2>${en ? 'Rewards' : 'Ganjaran'}</h2><p class="lead">${en ? 'Collect stamps in your Akses HBN passport to unlock these. Gifts are claimed at the counter, while stocks last.' : 'Kumpul cop dalam pasport Akses HBN untuk membuka ganjaran ini. Hadiah dituntut di kaunter, selagi stok masih ada.'}</p><div class="rwd pub"><ul>${rewards.map((r) => `<li class="far"><b class="nd">${r.need}<small>${en ? (r.need === 1 ? 'stamp' : 'stamps') : 'cop'}</small></b><span><b>${esc(pick([r.name_ms, r.name_en], lang))}</b></span></li>`).join('')}</ul></div></div></section>` : '';
}

// Certificate, printed or saved as PDF from the browser. It opens only once both signatures are in.
const SIGNERS = [['mbs', ['Presiden', 'President'], 'Majlis Belia Negeri Selangor'], ['jbsn', ['Pengarah', 'Director'], 'Jabatan Belia dan Sukan Negeri Selangor']];
const signs = (db, year) => Object.fromEntries(db.prepare('SELECT who, name, ext, length(img) size FROM signatures WHERE year = ?').all(year).map((x) => [x.who, x]));
const signed = (db, year) => { const s = signs(db, year); return SIGNERS.every(([k]) => s[k]); };
const signImage = (db, year, who) => db.prepare('SELECT ext, img FROM signatures WHERE year = ? AND who = ?').get(year, who);
function saveSign(db, year, who, name, file) {
  const label = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), old = signs(db, year)[who];
  if (!['mbs', 'jbsn', 'logo'].includes(who)) throw new UserError('Pilihan tidak sah.');
  if (who !== 'logo' && !label) throw new UserError('Sila isi nama penandatangan.');
  if (!file && !old) throw new UserError('Pilih gambar PNG, JPG atau WebP.');
  if (file) db.prepare('INSERT INTO signatures (year, who, name, ext, img) VALUES (?,?,?,?,?) ON CONFLICT(year, who) DO UPDATE SET name = excluded.name, ext = excluded.ext, img = excluded.img').run(year, who, label, file.ext, file.buffer);
  else db.prepare('UPDATE signatures SET name = ? WHERE year = ? AND who = ?').run(label, year, who);
}
// The certificate asked for, or the highest one reached.
const opened = (db, pass, id) => (signed(db, pass.year) ? standing(db, pass).rewards.findLast((r) => isCert(r) && r.state === 'open' && (!id || r.id === Number(id))) : undefined);
function sheet(db, { r, name, code, year, date, lang, base, back, sample }) {
  const en = lang === 'en', got = signs(db, year), title = pick([r.name_ms, r.name_en], lang).replace(/\be-(?=(sijil|certificate))/i, '').replace(/^./, (c) => c.toUpperCase());
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | HBN Selangor</title><link rel="icon" href="/img/hbn.png"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Figtree:wght@400;600;700;800&display=swap"><link rel="stylesheet" href="${CSS}"></head><body class="cert${r.kind === 'serta' ? ' srt' : ''}"><p class="bar"><a href="${back}">${en ? 'Back' : 'Kembali'}</a><span>${sample ? 'Ini contoh. Tandatangan yang belum dimuat naik ditunjukkan sebagai ruang kosong.' : en ? 'To save it, use Print in your browser and choose Save as PDF.' : 'Untuk menyimpan, guna Cetak dalam pelayar dan pilih Simpan sebagai PDF.'}</span></p>
<main id="main"><div class="lgs"><img src="/img/hbn.png" alt="Hari Belia Negara"><img src="/img/mbs.png" alt="Majlis Belia Negeri Selangor">${got.logo ? `<img src="${base}/logo" alt="Jabatan Belia dan Sukan Negeri Selangor">` : ''}</div><h1>${esc(title)}</h1><p>${en ? 'This certifies that' : 'Dengan ini disahkan bahawa'}</p><p class="nm${name.length > 30 ? ' lo' : ''}">${esc(name)}</p><p>${en ? `${r.kind === 'serta' ? 'took part in' : `explored ${r.need} stations and collected their stamps at`}<br><b>National Youth Day, Selangor State Level ${year}</b>` : `${r.kind === 'serta' ? 'telah menyertai' : `telah menjelajah ${r.need} stesen dan mengumpul copnya di`}<br><b>Hari Belia Negara Peringkat Negeri Selangor ${year}</b>`}</p>
<div class="sgs">${SIGNERS.map(([k, post, org]) => `<div><span class="sg">${got[k] ? `<img src="${base}/${k}" alt="${en ? 'Signature' : 'Tandatangan'}">` : ''}</span><b>${esc(got[k]?.name || (en ? 'Name' : 'Nama'))}</b><br>${pick(post, lang)}<br>${org}</div>`).join('')}</div><p class="ft">${date} <span>No. akses ${code}</span></p></main></body></html>`;
}
const longDate = (ms, lang) => new Date(ms + 8 * 3600e3).toLocaleDateString(lang === 'en' ? 'en-GB' : 'ms-MY', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
function certificate(db, pass, lang, id) {
  const r = opened(db, pass, id), home = `${lang === 'en' ? '/en' : ''}/akses/p/${pass.token}`;
  if (!r) return '';
  const at = db.prepare('SELECT at FROM stamps WHERE pass_id = ? ORDER BY at LIMIT 1 OFFSET ?').get(pass.id, r.need - 1).at;
  return sheet(db, { r, name: pass.name, code: pass.code, year: pass.year, date: longDate(Date.parse(at), lang), lang, base: `${home}/sijil`, back: home });
}
const sample = (db, year, now, id) => sheet(db, { r: list(db, year).find((r) => isCert(r) && (!id || r.id === Number(id))) || STARTER.find(isCert), name: 'Nama Penuh Pengunjung', code: 'ABC234', year, date: longDate(now, 'ms'), lang: 'ms', base: '/admin/ganjaran/sijil', back: '/admin/ganjaran', sample: true });

// ---- Counter crew screens (BM): name, avatar, stamps and gifts only
const TITLE = 'Kaunter ganjaran';
const crewStart = (c) => shell(TITLE, `<section class="sec"><h1>${TITLE}</h1><p class="lead">Telefon ini akan digunakan untuk memberi ganjaran selama 3 hari.</p><form method="post" action="/krew/${c.key}"><button class="btn wide">Mula beri ganjaran</button></form></section>`);
const stockText = (r) => (r.stock === null ? `${r.n} diberi` : `${r.n} diberi, tinggal ${Math.max(0, left(r))}`);
const crewHome = (rewards, m) => shell(TITLE, `<section class="sec"><h1>${TITLE}</h1>${msgOf(m)}<ol class="stp"><li>Buka <b>kamera</b> telefon anda.</li><li>Halakan ke kod QR pada pasport pengunjung.</li><li>Serahkan ganjaran, kemudian tekan <b>Beri</b>.</li></ol>${manual}<h2 class="day">Stok</h2><ul class="rows">${rewards.filter((r) => r.kind === 'gift').map((r) => `<li><span><b>${esc(r.name_ms)}</b><br><span class="mut">${r.need} cop</span></span><span>${stockText(r)}</span></li>`).join('')}</ul><form method="post" action="/krew/keluar"><button class="lk2">Berhenti di telefon ini</button></form></section>`);
function crewPass(db, pass) {
  if (!pass) return shell('Tidak ditemui', `<section class="sec"><h1>Pasport tidak ditemui</h1><p class="lead">Semak No. akses, atau minta pengunjung membuka semula pasportnya.</p>${manual}<p><a class="btn n" href="/krew">Kembali</a></p></section>`);
  const all = standing(db, pass), stamps = all.stamps, rewards = all.rewards.filter((r) => r.kind === 'gift'), done = P.done(pass);
  const act = (r, to, text, cls) => `<form method="post" action="/krew/${to}"><input type="hidden" name="code" value="${pass.code}"><button class="${cls}" name="reward" value="${r.id}">${text}</button></form>`;
  const side = { got: (r) => act(r, 'tarik', 'Batalkan', 'lk2'), ready: (r) => act(r, 'beri', 'Beri', 'btn'), out: () => '<b>Habis</b>', far: (r) => `<b>Lagi ${r.need - stamps} cop</b>` };
  return shell(pass.name, `<section class="sec"><div class="who vis">${pass.avatar ? `<img src="/avatar/${pass.avatar}.svg" alt="" width="96" height="96">` : ''}<div><h1>${esc(pass.name)}</h1><p class="mut">${pass.code}, ${stamps} cop dikumpul</p></div></div>${done ? `<ul class="rows gv">${rewards.map((r) => `<li class="${r.state}"><span><b>${esc(r.name_ms)}</b><br><span class="mut">${r.need} cop${r.state === 'got' ? ', sudah diberi' : ''}</span></span>${side[r.state](r)}</li>`).join('')}</ul>` : '<p class="msg er" role="alert">Profil belum lengkap. Minta pengunjung kemas kini profil dahulu.</p>'}<p class="act"><a class="btn n" href="/krew">Kembali ke kaunter</a></p></section>`);
}

// ---- Organiser page: body only, admin.js adds the frame
const field = (label, name, value, attr = '') => `<label>${label}<input name="${name}" value="${esc(value ?? '')}" ${attr}></label>`;
const form = (r, action) => `<form method="post" action="${action}"><label>Jenis<select name="kind">${KINDS.map(([k, t]) => `<option value="${k}"${r.kind === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>${field('Nama ganjaran (BM)', 'name_ms', r.name_ms, 'required maxlength="40" placeholder="Contoh: Beg tote"')}${field('Nama ganjaran (English, pilihan)', 'name_en', r.name_en, 'maxlength="40"')}<div class="two">${field('Cop diperlukan', 'need', r.need ?? 5, 'type="number" min="1" max="100" required')}${field('Stok hadiah (kosong: tiada had)', 'stock', r.stock, 'type="number" min="1" max="1000000"')}</div><button class="btn n">${r.id ? 'Simpan' : 'Tambah ganjaran'}</button></form>`;
function signForm(db, year) {
  const got = signs(db, year), one = (who, title, person) => `<form method="post" action="/admin/ganjaran/tandatangan/${who}" enctype="multipart/form-data" class="box"><h3>${title}</h3>${got[who] ? `<img class="sgp" src="/admin/ganjaran/sijil/${who}" alt="${title}">` : '<p class="mut">Belum dimuat naik.</p>'}${person ? field('Nama pada sijil', 'name', got[who]?.name, 'required maxlength="80"') : ''}<label>${got[who] ? 'Tukar gambar' : 'Gambar'} (PNG, JPG atau WebP, bawah 2 MB)<input type="file" name="img" accept="image/png,image/jpeg,image/webp"${got[who] ? '' : ' required'}></label><button class="btn n">Simpan</button></form>`;
  return `<section class="sec"><h2>Tandatangan sijil</h2><p>Digunakan pada semua sijil.</p>${signed(db, year) ? '<p>Kedua-dua tandatangan sudah ada. Pengunjung yang cukup cop boleh membuka sijil.</p>' : '<p class="msg er">Sijil belum dibuka kepada pengunjung. Muat naik kedua-dua tandatangan dahulu.</p>'}<p class="mut note">Guna gambar tandatangan yang dipotong rapat, sebaiknya PNG berlatar lut sinar. Muat naik hanya dengan kebenaran penandatangan.</p><p class="act">${list(db, year).filter(isCert).map((r) => `<a class="btn o" href="/admin/ganjaran/sijil?no=${r.id}">Lihat contoh ${esc(r.name_ms)}</a>`).join(' ')}</p>${one('mbs', 'Presiden MBS', true)}${one('jbsn', 'Pengarah JBSN', true)}${one('logo', 'Logo JBSN (pilihan)', false)}</section>`;
}
function body(db, { year, active, note, values, site, stations }) {
  const rewards = list(db, year), c = counter(db, year), url = c && `${site}/krew/${c.key}`, q = qrcode(0, 'M'), far = rewards.filter((r) => r.need > stations);
  if (url) { q.addData(url); q.make(); }
  return `<section class="sec"><a href="/admin"><b>Kembali</b></a><h1>Ganjaran ${year}</h1>${note}<p class="lead">Pengunjung mengumpul cop, kemudian menuntut ganjaran di kaunter. Setiap hadiah boleh dituntut sekali oleh setiap orang. Penyertaan tambahan dan sijil terbuka sendiri.</p>${active && far.length ? `<p class="msg er">Hanya ada ${stations} stesen cop yang dipaparkan, jadi ganjaran ${[...new Set(far.map((r) => r.need))].join(', ')} cop belum boleh dicapai. Tambah stesen atau kurangkan cop.</p>` : ''}
${rewards.map((r) => `<div class="box prz"><h3>${r.need} cop: ${esc(r.name_ms)}</h3><p>${r.kind === 'gift' ? stockText(r) : KINDS.find(([k]) => k === r.kind)[1]}${r.kind === 'gift' ? ' di kaunter' : ''}.</p>${active ? `<details><summary>Ubah ganjaran</summary>${form(r, `/admin/ganjaran/${r.id}`)}${r.n ? '' : `<form method="post" action="/admin/ganjaran/${r.id}/padam"><button class="lk2">Padam ganjaran ini</button></form>`}</details>` : ''}</div>`).join('') || `<p>Belum ada ganjaran.</p>${active ? '<form method="post" action="/admin/ganjaran/cadangan"><button class="btn">Guna cadangan 3, 5, 9 dan 13 cop</button></form>' : ''}`}</section>
${active ? `<section class="sec"><h2>Tambah ganjaran</h2><p class="mut">Ganjaran terus dipaparkan di halaman Atur cara dan dalam pasport pengunjung.</p>${form(values || {}, '/admin/ganjaran')}</section>
${rewards.some(isCert) ? signForm(db, year) : ''}${c && rewards.some((r) => r.kind === 'gift') ? `<section class="sec"><h2>Pautan kaunter</h2>${c.open ? `<p class="note">Krew kaunter buka pautan ini sekali di telefon mereka, kemudian imbas pasport dengan kamera. Beri kepada krew kaunter sahaja.</p><div class="q ctq" role="img" aria-label="Kod QR pautan kaunter">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div><p class="url">${esc(url)}</p><div class="row"><a class="btn n" rel="noreferrer" href="https://wa.me/?text=${encodeURIComponent(`Pautan kaunter ganjaran HBN Selangor: ${url}`)}">Hantar melalui WhatsApp</a></div>` : '<p>Kaunter <b>ditutup</b>. Krew tidak boleh memberi ganjaran.</p>'}<div class="row act"><form method="post" action="/admin/ganjaran/kaunter"><button class="lk2" name="open" value="${c.open ? 0 : 1}">${c.open ? 'Tutup kaunter' : 'Buka kaunter'}</button></form><form method="post" action="/admin/ganjaran/pautan"><button class="lk2">Tukar pautan</button></form></div></section>` : ''}` : ''}`;
}

module.exports = { STARTER, certificate, opened, sample, saveSign, signImage, list, get, byKey, setKey, save, give, takeBack, passportPart, publicPart, crewStart, crewHome, crewPass, body };

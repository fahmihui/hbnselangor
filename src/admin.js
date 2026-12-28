// Organiser screen (/admin), BM only. Every public text has a BM and an EN box.
const { CSS, esc, pick, dateRange, clock, dayCount } = require('./views');
const { AGES, SOURCES } = require('./akses');
const { ETHNIC, GENDERS } = require('./profil');
const { MARKS, INKS } = require('./stesen');
const { KEEP_DAYS, lastDay } = require('./simpan');

const full = (admin) => admin?.role === 'urusetia';
const page = (title, body, admin) => `<!DOCTYPE html><html lang="ms"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | Urus HBN Selangor</title>
<link rel="icon" href="/img/hbn.png"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Figtree:wght@400;600;700;800&display=swap"><link rel="stylesheet" href="${CSS}"></head><body class="adm">
<header><div class="in"><a class="lg" href="/admin"><img src="/img/hbn.png" alt="" width="52" height="46"><span>Urus HBN<br>Selangor</span></a>${admin ? '<nav aria-label="Menu"><a href="/admin">Urus</a><a href="/admin/akaun">Akaun</a><a href="/">Lihat laman</a></nav><form method="post" action="/admin/keluar"><button class="lk2">Log keluar</button></form>' : ''}</div></header><main class="in" id="main">${body}</main></body></html>`;

const note = (n) => (n ? `<p class="msg${n.error ? ' er' : ''}" role="${n.error ? 'alert' : 'status'}">${esc(n.text)}</p>` : '');
const field = (label, name, value, attr = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attr}></label>`;
const area = (label, name, value) => `<label>${label}<textarea name="${name}" rows="3" maxlength="600">${esc(value)}</textarea></label>`;

const loginPage = (n) => page('Log masuk', `<section class="sec nar"><h1>Log masuk penganjur</h1>${note(n)}<form method="post" action="/admin/masuk">${field('E-mel', 'email', '', 'type="email" required autocomplete="username"')}${field('Kata laluan', 'password', '', 'type="password" required autocomplete="current-password"')}<button class="btn">Log masuk</button></form></section>`);

const num = (n) => Number(n).toLocaleString('en');
const share = (n, of) => { const p = of ? (100 * n) / of : 0; return p && p < 1 ? '<1%' : `${Math.round(p)}%`; };
// One bar per row, scaled to the longest. SVG because the page's security policy blocks inline styles.
// Each chart has one colour of its own; a row may bring its own colour and icon (stations use their stamp's).
function bars(title, rows, of, tone, color) {
  const top = Math.max(...rows.map((r) => r[1]), 1);
  return rows.length ? `<div class="chart ${tone}"><h3>${title}</h3><ul>${rows.map(([k, n, own, icon]) => `<li><span>${icon ? `<svg class="ic" viewBox="-5 -5 34 34" aria-hidden="true"><circle cx="12" cy="12" r="17" fill="${own}"/><path d="${icon}" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>` : ''}${esc(k)}</span><b>${num(n)}${of ? ` <span class="mut">${share(n, of)}</span>` : ''}</b><svg class="br" width="100%" height="14" aria-hidden="true"><rect width="100%" height="14" rx="4" fill="#fff"/>${n ? `<rect width="${((100 * n) / top).toFixed(1)}%" height="14" rx="4" fill="${own || color}"/>` : ''}</svg></li>`).join('')}</ul></div>` : '';
}
// Two groups share one bar, with a white gap between them.
function split(title, [a, b], of, tone) {
  const p = of ? (100 * a[1]) / of : 0;
  return of ? `<div class="chart ${tone}"><h3>${title}</h3><svg class="br rd" width="100%" height="44" aria-hidden="true"><rect width="100%" height="44" fill="#cc7000"/><rect width="${p.toFixed(1)}%" height="44" fill="#3f3bb0"/><rect x="${p.toFixed(1)}%" width="3" height="44" fill="#fff"/></svg><ul class="spl">${[[...a, '#3f3bb0'], [...b, '#cc7000']].map(([k, n, c]) => `<li><svg width="16" height="16" aria-hidden="true"><rect width="16" height="16" rx="4" fill="${c}"/></svg><span>${k}</span><b>${num(n)} <span class="mut">${share(n, of)}</span></b></li>`).join('')}</ul></div>` : '';
}
const tiles = (rows) => `<dl class="kpi">${rows.map(([k, n, more]) => `<div><dt>${k}</dt><dd>${n}</dd>${more ? `<dd class="mut">${more}</dd>` : ''}</div>`).join('')}</dl>`;

const day = (iso) => dateRange({ start: iso }, 'ms');
function akses(a, p, all, list = all) {
  const open = Boolean(a.data.prereg), of = (list, rows) => list.map(([k, t]) => [t[0], rows.find((x) => x.k === k)?.n || 0]), count = (title, list, rows, tone, color) => bars(title, of(list, rows).filter((x) => x[1]), p.profiles, tone, color);
  const last = lastDay(a.data), active = a.status === 'active';
  return `<section class="sec"><h2>${active ? 'Akses HBN: Pra-Daftar' : `Pengunjung ${a.year}`}</h2><p>${!active ? '' : open ? 'Borang <b>dibuka</b> di laman utama. Ia tutup sendiri selepas hari terakhir acara.' : 'Borang <b>ditutup</b>. Pengunjung belum boleh mendaftar.'}</p>${tiles([['Pengunjung berdaftar', num(p.total)], ['Profil lengkap', num(p.profiles), p.total ? share(p.profiles, p.total) : ''], ['Menerima notifikasi', num(p.notify), p.total ? share(p.notify, p.total) : '']])}
${list || all ? `<div class="row">${all && active ? `<form method="post" action="/admin/pra-daftar"><button class="btn${open ? ' o' : ''}" name="open" value="${open ? 0 : 1}">${open ? 'Tutup' : 'Buka'} Pra-Daftar</button></form>` : ''}${p.total && !p.deleted && list ? `<a class="btn n" href="/admin/pra-daftar.csv?tahun=${a.year}">Muat turun senarai (CSV)</a>` : ''}</div>${p.total && !p.deleted && list ? '<p class="mut note">Senarai ini mengandungi e-mel, nombor telefon dan maklumat profil. Jangan kongsi di luar MBS dan JBSN. Padam fail yang dimuat turun selepas tempoh simpanan tamat.</p>' : ''}` : ''}
<p class="note">${p.deleted ? `Maklumat pengunjung sudah dipadam pada ${day(p.deleted)}. Hanya jumlah disimpan.` : last ? `Maklumat pengunjung disimpan hingga <b>${day(last)}</b> (${KEEP_DAYS} hari selepas acara), kemudian dipadam sendiri. Hanya jumlah kekal.` : `Maklumat pengunjung dipadam sendiri ${KEEP_DAYS} hari selepas acara.`}</p>
<div class="charts">${count('Umur', AGES, p.ages, 'to', '#cc7000')}${split('Jantina', of(GENDERS, p.genders), p.profiles, 'ty')}${count('Etnik', ETHNIC, p.ethnics, 'tg', '#0c6b52')}${bars('Daerah', p.districts.map((x) => [x.k, x.n]), p.total, 'tr', '#ea272e')}${bars('Tahu tentang HBN melalui', p.sources.map((x) => [SOURCES.find(([k]) => k === x.k)?.[1][0] || x.k, x.n]), p.total, 'tp', '#7a2a86')}</div>${p.profiles ? '<p class="mut note">Umur, jantina dan etnik dikira daripada profil yang lengkap sahaja.</p>' : ''}</section>`;
}

function dashboard({ editions, announcements, admin, msg, passes, stations }) {
  const a = editions.find((e) => e.status === 'active'), when = esc([dateRange(a.data, 'ms'), pick(a.data.venue, 'ms')].filter(Boolean).join(', ') || 'Tarikh dan lokasi belum ditetapkan.');
  const given = stations.reduce((n, s) => n + s.n, 0);
  const st = `<section class="sec"><h2>Aktiviti dan stesen</h2>${tiles([['Aktiviti', num(stations.length)], ['Cop diberi', num(given)], ['Pengunjung ada cop', num(passes.stamped), passes.stamped ? `purata ${(given / passes.stamped).toFixed(1)} cop seorang` : '']])}<p><a class="btn n" href="/admin/stesen">Urus aktiviti dan stesen</a></p>${given ? `<div class="charts one">${bars('Cop mengikut stesen', stations.map((s) => [s.name_ms, s.n, INKS[s.ink][1], MARKS[s.mark][1]]).sort((x, y) => y[1] - x[1]), 0, 'tn')}</div>` : ''}</section>`;
  if (!full(admin)) return page('Koordinator', `<section class="sec top"><h1>Edisi ${a.year}</h1><p class="lead">${when}</p>${note(msg)}</section>${st}${akses(a, passes, false, Boolean(admin.can_list))}`, admin);
  return page('Urus', `<section class="sec top"><h1>Edisi ${a.year}</h1><p class="lead">${when}</p>${note(msg)}<p><a class="btn n" href="/admin/${a.year}">Kemas kini edisi ${a.year}</a></p></section>
<section class="sec"><h2>Umumkan sekarang</h2><p class="mut">Muncul di bahagian atas laman utama serta-merta.</p><form method="post" action="/admin/pengumuman">${field('Mesej (BM)', 'ms', '', 'required maxlength="160"')}${field('Mesej (English, pilihan)', 'en', '', 'maxlength="160"')}<button class="btn">Siarkan</button></form>
${announcements.length ? `<ul class="rows">${announcements.map((x) => `<li><span>${esc(x.ms)}${x.en ? `<br><span class="mut">${esc(x.en)}</span>` : ''}</span><form method="post" action="/admin/pengumuman/${x.id}/padam"><button class="lk2">Turunkan</button></form></li>`).join('')}</ul>` : ''}</section>
${st}
${akses(a, passes, true)}
<section class="sec"><h2>Ganjaran</h2><p>Tetapkan hadiah bagi bilangan cop, stok, dan pautan kaunter tuntutan.</p><p><a class="btn n" href="/admin/ganjaran">Urus ganjaran</a></p></section>
<section class="sec"><h2>Cabutan bertuah</h2><p>Tambah hadiah, cabut pemenang di skrin besar, dan lihat senarai pemenang.</p><p><a class="btn n" href="/admin/cabutan">Buka cabutan bertuah</a></p></section>
<section class="sec"><h2>Berita</h2><p>Tambah laporan media dan hebahan yang dipaparkan di halaman Berita.</p><p><a class="btn n" href="/admin/berita">Urus berita</a></p></section>
<section class="sec"><h2>Akaun</h2><p>Tambah Koordinator atau Urus Setia, dan tukar kata laluan anda.</p><p><a class="btn n" href="/admin/akaun">Urus akaun</a></p></section>
<section class="sec"><h2>Arkib</h2><ul class="rows">${editions.filter((e) => e.status === 'archived').map((e) => `<li><span><b>${e.year}</b> ${esc(pick(e.data.venue, 'ms'))}</span><a href="/admin/${e.year}">Kemas kini</a></li>`).join('')}</ul></section>
<section class="sec"><h2>Tutup edisi ${a.year}</h2><p>Edisi ${a.year} dipindahkan ke arkib, pengumuman diturunkan, pautan pendaftaran dan Pra-Daftar ditutup, dan halaman kosong untuk ${a.year + 1} dibuka di laman utama.</p><form method="post" action="/admin/tutup">${field(`Taip ${a.year} untuk mengesahkan`, 'confirm', '', 'required inputmode="numeric" autocomplete="off"')}<button class="btn">Tutup edisi ${a.year}</button></form></section>`, admin);
}

function newsScreen({ news, admin, msg, values }) {
  const form = (n = {}) => `<form method="post" action="/admin/berita"><input type="hidden" name="id" value="${n.id || ''}">${field('Tajuk (BM)', 'ms', n.title_ms, 'required maxlength="160"')}${field('Tajuk (English, pilihan)', 'en', n.title_en, 'maxlength="160"')}<div class="two">${field('Tarikh', 'date', n.date, 'type="date" required')}${field('Sumber, cth. Berita RTM', 'source', n.source, 'required maxlength="80"')}</div>${field('Pautan ke berita asal', 'url', n.url, 'type="url" required placeholder="https://" maxlength="600"')}${area('Ringkasan (BM, pilihan)', 'sum_ms', n.sum_ms)}${area('Ringkasan (English, pilihan)', 'sum_en', n.sum_en)}<div class="row"><button class="btn n">${n.id ? 'Simpan' : 'Tambah berita'}</button>${n.id ? '<button class="lk2" name="del" value="1" formnovalidate>Buang</button>' : ''}</div></form>`;
  const kept = values && { ...values, title_ms: values.ms, title_en: values.en };
  return page('Berita', `<section class="sec"><a href="/admin"><b>Kembali</b></a><h1>Berita</h1>${note(msg)}<h2>${kept?.id ? 'Betulkan berita' : 'Tambah berita'}</h2><p class="mut">Tulis ringkasan dengan ayat sendiri. Jangan salin teks penuh atau gambar media lain.</p>${form(kept || {})}</section>
<section class="sec"><h2>Berita yang disiarkan (${news.length})</h2>${news.map((n) => `<details><summary>${esc(n.date)}: ${esc(n.title_ms)}</summary>${form(n)}</details>`).join('')}</section>`, admin);
}

function editPage({ edition, admin, msg, passes }) {
  const d = edition.data, y = edition.year, n = Math.max(dayCount(d), 2);
  const opts = (sel) => Array.from({ length: n }, (_, i) => `<option value="${i + 1}"${sel === i + 1 ? ' selected' : ''}>Hari ${i + 1}</option>`).join('');
  const item = (p, i) => `<form method="post" action="/admin/${y}/atur-cara" class="prog"><input type="hidden" name="i" value="${p ? i : ''}"><label>Hari<select name="day">${opts(p?.[0])}</select></label>${field('Masa', 'time', p?.[1] || '', 'type="time" required')}${field('Acara (BM)', 'ms', p ? pick(p[2], 'ms') : '', 'required maxlength="140"')}${field('Acara (English, pilihan)', 'en', p && Array.isArray(p[2]) ? p[2][1] : '', 'maxlength="140"')}${field('Tempat', 'place', p ? pick(p[3], 'ms') : '', 'maxlength="100"')}<div class="row"><button class="btn n">${p ? 'Simpan' : 'Tambah'}</button>${p ? '<button class="lk2" name="del" value="1" formnovalidate>Padam</button>' : ''}</div></form>`;
  return page(`Edisi ${y}`, `<section class="sec"><a href="/admin"><b>Kembali</b></a><h1>Edisi ${y}</h1>${note(msg)}<form method="post" action="/admin/${y}/butiran"><div class="two">${field('Tarikh mula', 'start', d.start, 'type="date"')}${field('Tarikh tamat', 'end', d.end, 'type="date"')}</div>${field('Lokasi', 'venue', pick(d.venue, 'ms'), 'maxlength="140"')}${field('Tema', 'theme', pick(d.theme, 'ms'), 'maxlength="100"')}${area('Pengenalan (BM)', 'intro_ms', pick(d.intro, 'ms'))}${area('Pengenalan (English)', 'intro_en', d.intro[1] || '')}${edition.status === 'active' ? field('Pautan pendaftaran (pilihan)', 'register', d.register || '', 'type="url" placeholder="https://"') : ''}<button class="btn">Simpan butiran</button></form></section>
${edition.status === 'archived' && passes.total ? `${akses(edition, passes, true)}<section class="sec"><h2>Cabutan bertuah</h2><p><a class="btn n" href="/admin/cabutan?tahun=${y}">Lihat keputusan ${y}</a> <a class="btn o" href="/admin/ganjaran?tahun=${y}">Ganjaran ${y}</a></p></section>` : ''}<section class="sec"><h2>Atur cara</h2>${d.programme.map((p, i) => `<details><summary>Hari ${p[0]}, ${clock(p[1], 'ms')}: ${esc(pick(p[2], 'ms'))}</summary>${item(p, i)}</details>`).join('')}<h3>Tambah acara</h3>${item()}</section>
<section class="sec"><h2>Gambar</h2><form method="post" action="/admin/${y}/gambar" enctype="multipart/form-data"><label>Pilih gambar (JPG, PNG atau WebP, 8 MB setiap satu, 20 sekali)<input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple required></label>${field('Kredit gambar', 'credit', 'Majlis Belia Negeri Selangor', 'required maxlength="80"')}<button class="btn">Muat naik</button></form>
<ul class="gal ph">${d.photos.map((p, i) => `<li><img src="${esc(p.src)}" alt="Gambar ${i + 1}" loading="lazy"><form method="post" action="/admin/${y}/gambar/ubah" class="row"><input type="hidden" name="src" value="${esc(p.src)}">${i ? '<button class="lk2" name="act" value="cover">Jadikan muka depan</button>' : '<b>Muka depan</b>'}<button class="lk2" name="act" value="del">Buang</button></form></li>`).join('')}</ul></section>`, admin);
}

const denied = (admin) => page('Tiada akses', '<section class="sec"><h1>Tiada akses</h1><p class="lead">Bahagian ini untuk Urus Setia sahaja.</p><p><a class="btn n" href="/admin">Kembali</a></p></section>', admin);

module.exports = { page, note, denied, loginPage, dashboard, editPage, newsScreen };

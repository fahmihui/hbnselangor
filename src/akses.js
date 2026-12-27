// Akses HBN: visitor pre-registration and the digital passport. Text pairs are [BM, EN].
const crypto = require('node:crypto');
const qrcode = require('qrcode-generator');
const V = require('./views');
const P = require('./profil');
const { KEEP_DAYS, OFFICE } = require('./simpan');
const { UserError } = require('./errors');
const { esc } = V;

const AGES = [['u15', ['Bawah 15 tahun', 'Under 15']], ['15-17', ['15 hingga 17 tahun', '15 to 17']], ['18-24', ['18 hingga 24 tahun', '18 to 24']], ['25-30', ['25 hingga 30 tahun', '25 to 30']], ['31+', ['31 tahun dan ke atas', '31 and over']]];
const DISTRICTS = ['Gombak', 'Hulu Langat', 'Hulu Selangor', 'Klang', 'Kuala Langat', 'Kuala Selangor', 'Petaling', 'Sabak Bernam', 'Sepang'];
const OUTSIDE = ['Luar Selangor', 'Outside Selangor'];
const SOURCES = [['facebook', ['Facebook', 'Facebook']], ['instagram', ['Instagram', 'Instagram']], ['tiktok', ['TikTok', 'TikTok']], ['whatsapp', ['WhatsApp atau Telegram', 'WhatsApp or Telegram']], ['kawan', ['Kawan atau keluarga', 'Friends or family']], ['sekolah', ['Sekolah, kolej atau universiti', 'School, college or university']], ['persatuan', ['MBS atau persatuan belia', 'MBS or a youth organisation']], ['poster', ['Poster atau kain rentang', 'Poster or banner']], ['media', ['Berita, radio atau TV', 'News, radio or TV']], ['lain', ['Lain-lain', 'Other']]];
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0 or 1

const COOKIE = 'hbn_akses'; // the last passports made on this phone, so /akses finds them again
const MAX_ON_PHONE = 8;
const tokensOf = (req) => ((req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '').split('.').filter((t) => /^[\w-]{22}$/.test(t)).slice(0, MAX_ON_PHONE);
const cookie = (tokens, secure) => `${COOKIE}=${tokens.slice(0, MAX_ON_PHONE).join('.')}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${400 * 86400}${secure ? '; Secure' : ''}`;

// Malaysian numbers only: 012-345 6789, +60 12..., 03-... all become 60123456789.
function phoneOf(v) {
  const n = String(v ?? '').replace(/[\s()+.-]/g, '').replace(/^0060/, '60').replace(/^0/, '60');
  return /^60(1\d{8,9}|[3-9]\d{7,8})$/.test(n) ? n : '';
}
const emailOf = (v) => { const s = String(v ?? '').trim().toLowerCase(); return s.length <= 120 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(s) ? s : ''; };

function parse(b, en) {
  const bad = (ms, eng) => { throw new UserError(en ? eng : ms); };
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (name.length < 3) bad('Sila isi nama penuh.', 'Please enter your full name.');
  if (!DISTRICTS.includes(b.district) && b.district !== OUTSIDE[0]) bad('Sila pilih daerah.', 'Please choose a district.');
  const email = emailOf(b.email), phone = phoneOf(b.phone);
  if (!email) bad('Alamat e-mel tidak sah.', 'That e-mail address is not valid.');
  if (!phone) bad('Nombor telefon tidak sah. Contoh: 012-345 6789.', 'That phone number is not valid. Example: 012-345 6789.');
  if (!SOURCES.some(([k]) => k === b.source)) bad('Sila pilih bagaimana anda tahu tentang HBN.', 'Please choose how you heard about HBN.');
  if (b.agree !== '1') bad('Sila tandakan persetujuan untuk mendaftar.', 'Please tick the consent box to register.');
  return { name, source: b.source, district: b.district, email, phone };
}

function create(db, year, p, lang) {
  const token = crypto.randomBytes(16).toString('base64url');
  for (let i = 0; ; i++) {
    const code = Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    try {
      db.prepare('INSERT INTO passes (year, code, token, name, age, district, email, phone, source, lang) VALUES (?,?,?,?,\'\',?,?,?,?,?)').run(year, code, token, p.name, p.district, p.email, p.phone, p.source, lang);
      return token;
    } catch (e) { if (i > 4 || !/UNIQUE/.test(e.message)) throw e; }
  }
}

// Brake on scripts: per network, generous because a whole school may share one address.
function limiter(max = 60, windowMs = 3600e3) {
  const seen = new Map();
  return (key, now) => {
    const s = seen.get(key);
    if (!s || now - s.first > windowMs) { if (seen.size > 5000) seen.clear(); seen.set(key, { first: now, count: 1 }); return true; }
    return ++s.count <= max;
  };
}

// A leading =, +, - or @ would run as a formula when the list is opened in Excel.
const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
function csv(rows, key, today) {
  const head = ['No. akses', 'Nama penuh', 'Profil', 'ID (4 digit akhir)', 'Umur', 'Jantina', 'Etnik', 'Daerah', 'E-mel', 'Telefon', 'Tahu tentang HBN', 'Notifikasi', 'Bahasa', 'Didaftar (UTC)'];
  const source = Object.fromEntries(SOURCES.map(([k, v]) => [k, v[0]]));
  const profile = (r) => { if (!P.done(r)) return ['Belum lengkap', '', '', '', '']; const o = P.open(key, r); return ['Lengkap', o.last4, P.ageOn(o.dob, today), P.label(P.GENDERS, r.gender), P.label(P.ETHNIC, r.ethnic)]; };
  return '\ufeff' + [head, ...rows.map((r) => [r.code, r.name, ...profile(r), r.district, r.email, r.phone, source[r.source], r.notify ? 'Ya' : 'Tidak', r.lang === 'en' ? 'English' : 'BM', r.created_at])].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const districtName = (d, lang) => (d === OUTSIDE[0] ? V.pick(OUTSIDE, lang) : d);
const link = (lang, p) => (lang === 'en' ? `/en${p}` : p);

const contact = (lang) => (lang === 'en' ? `Questions about your details? Contact the ${OFFICE.en}: ` : `Ada soalan tentang maklumat anda? Hubungi ${OFFICE.ms}: `) + `<a href="mailto:${OFFICE.email}">${OFFICE.email}</a>`;

function formPage({ lang, year, values = {}, error, mine = [], where }) {
  const en = lang === 'en', v = (k) => esc(values[k] || '');
  const opt = (val, text) => `<option value="${esc(val)}"${[values.district, values.source].includes(val) ? ' selected' : ''}>${esc(text)}</option>`;
  const none = `<option value="">${en ? 'Choose' : 'Pilih'}</option>`;
  return `<section class="sec"><div class="in passw"><form method="post" action="${link(lang, '/akses')}"><h1>${en ? 'Pre-register for Akses HBN' : 'Pra-Daftar Akses HBN'}</h1><p class="lead">${en ? `Get your HBN Selangor ${year} passport before you arrive. It’s free.` : `Dapatkan pasport HBN Selangor ${year} sebelum anda tiba. Percuma.`}</p>${where ? `<p class="mut">${esc(where)}</p>` : ''}
${mine.length ? `<div class="box mine"><b>${en ? 'Passports on this phone' : 'Pasport dalam telefon ini'}</b>${mineList(mine, lang)}</div>` : ''}${error ? `<p class="msg er" role="alert">${esc(error)}</p>` : ''}
<label>${en ? 'Full name' : 'Nama penuh'}<input name="name" minlength="3" maxlength="80" required autocomplete="name" value="${v('name')}"></label>
<label>${en ? 'District' : 'Daerah'}<select name="district" required>${none}${DISTRICTS.map((d) => opt(d, d)).join('')}${opt(OUTSIDE[0], V.pick(OUTSIDE, lang))}</select></label>
<label>${en ? 'E-mail' : 'E-mel'}<input name="email" type="email" maxlength="120" required autocomplete="email" value="${v('email')}"></label>
<label>${en ? 'Phone number' : 'Nombor telefon'}<input name="phone" type="tel" maxlength="20" required autocomplete="tel" placeholder="012-345 6789" value="${v('phone')}"></label>
<label>${en ? 'How did you hear about HBN?' : 'Bagaimanakah anda tahu tentang HBN?'}<select name="source" required>${none}${SOURCES.map(([k, t]) => opt(k, V.pick(t, lang))).join('')}</select></label>
<p class="hp" aria-hidden="true"><label>Laman web<input name="website" tabindex="-1" autocomplete="off"></label></p>
<label class="chk"><input type="checkbox" name="agree" value="1" required${values.agree ? ' checked' : ''}><span>${en ? 'I agree that Majlis Belia Negeri Selangor (MBS) may keep these details, share them with Jabatan Belia dan Sukan Negeri Selangor (JBSN), send me HBN Selangor programme notifications by e-mail and phone, and enter me in the HBN Selangor lucky draw. My name may be shown on screen during the draw. If the visitor is under 18, I am their parent or guardian, or have their permission.' : 'Saya bersetuju Majlis Belia Negeri Selangor (MBS) menyimpan maklumat ini, berkongsi dengan Jabatan Belia dan Sukan Negeri Selangor (JBSN), menghantar notifikasi program HBN Selangor melalui e-mel dan telefon, serta menyertakan saya dalam cabutan bertuah HBN Selangor. Nama saya boleh dipaparkan di skrin semasa cabutan. Jika pengunjung berumur bawah 18 tahun, saya ialah ibu bapa atau penjaganya, atau sudah mendapat kebenaran mereka.'}</span></label>
<button class="btn wide">${en ? 'Continue to my profile' : 'Teruskan ke profil'}</button></form>
<div class="side"><div class="box"><h2>${en ? 'How it works' : 'Cara guna'}</h2><ol class="stp"><li>${en ? 'Fill in this form once for each visitor.' : 'Isi borang ini sekali bagi setiap pengunjung.'}</li><li>${en ? 'Complete your profile to get your QR code.' : 'Lengkapkan profil untuk dapatkan kod QR.'}</li><li>${en ? 'Keep your passport link on your phone.' : 'Simpan pautan pasport dalam telefon anda.'}</li><li>${en ? 'Show the QR code when you arrive at HBN.' : 'Tunjukkan kod QR apabila anda tiba di HBN.'}</li></ol></div>
<div class="box"><h2>${en ? 'Your details' : 'Maklumat anda'}</h2><p>${en ? 'We don’t ask for your address or a password. The next step asks for your IC number, which is stored encrypted. For visitors under 18, use a parent’s or guardian’s e-mail and phone number. Only the MBS and JBSN organisers can see them. Station crew see only your name, avatar, access number and number of stamps.' : 'Kami tidak meminta alamat atau kata laluan. Langkah seterusnya meminta nombor kad pengenalan, yang disimpan secara tersulit. Bagi pengunjung bawah 18 tahun, gunakan e-mel dan nombor telefon ibu bapa atau penjaga. Hanya penganjur MBS dan JBSN boleh melihatnya. Krew stesen hanya nampak nama, avatar, No. akses dan bilangan cop.'}</p><p>${en ? `We delete your details ${KEEP_DAYS} days after the event. You can stop notifications or delete your registration sooner, at any time, from your passport page. Deleting it also takes you out of the lucky draw.` : `Maklumat anda dipadam ${KEEP_DAYS} hari selepas acara. Anda boleh hentikan notifikasi atau padam pendaftaran lebih awal, pada bila-bila masa, di halaman pasport. Jika dipadam, anda tidak lagi menyertai cabutan bertuah.`}</p><p>${contact(lang)}</p></div></div></div></section>`;
}

const mineList = (mine, lang) => `<ul class="rows">${mine.map((p) => `<li><span>${esc(p.name)} <span class="mut">${p.code}</span>${P.done(p) ? '' : `<br><span class="mut">${lang === 'en' ? 'Profile not complete' : 'Profil belum lengkap'}</span>`}</span><a href="${link(lang, `/akses/p/${p.token}`)}">${lang === 'en' ? 'Open' : 'Buka'}</a></li>`).join('')}</ul>`;

function closedPage({ lang, year, mine, ended }) {
  const en = lang === 'en';
  return `<section class="sec"><div class="in"><h1>Akses HBN</h1><p class="lead">${ended ? (en ? `Registration for HBN Selangor ${year} has closed.` : `Pendaftaran HBN Selangor ${year} sudah ditutup.`) : (en ? `Pre-registration for HBN Selangor ${year} isn’t open yet. Check back here soon.` : `Pra-Daftar HBN Selangor ${year} belum dibuka. Sila semak semula di sini nanti.`)}</p>${mine.length ? `<h2 class="day">${en ? 'Passports on this phone' : 'Pasport dalam telefon ini'}</h2>${mineList(mine, lang)}` : ''}</div></section>`;
}

const COMPASS = '<svg viewBox="0 0 120 120" fill="none" stroke="#fbec05" stroke-width="3" aria-hidden="true"><circle cx="60" cy="60" r="54"/><circle cx="60" cy="60" r="38" stroke-width="1.5"/><path d="M60 12 70 50l38 10-38 10-10 38-10-38L12 60l38-10Z" fill="#ef990d" stroke-width="1.5"/><circle cx="60" cy="60" r="6" fill="#9e1218"/></svg>';

function passPage({ lang, pass, url, scan, stamps = '', said, key, today }) {
  const en = lang === 'en', base = link(lang, `/akses/p/${pass.token}`), q = qrcode(0, 'M'), ready = P.done(pass);
  q.addData(scan); q.make();
  const mrz = (s) => (s.toUpperCase().replace(/[^A-Z0-9]/g, '<') + '<'.repeat(36)).slice(0, 36);
  const f = (a, b) => `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`;
  const wa = `https://wa.me/?text=${encodeURIComponent(`${en ? 'My HBN Selangor passport' : 'Pasport HBN Selangor saya'}: ${url}`)}`;
  return `<section class="sec pale"><div class="in"><h1>${ready ? (en ? 'Your passport is ready' : 'Pasport anda sudah siap') : (en ? 'Complete your profile' : 'Lengkapkan profil anda')}</h1>${said ? `<p class="msg" role="status">${esc(said)}</p>` : ''}<p class="lead">${ready ? (en ? 'Show this QR code when you arrive. Stamps are collected on event day.' : 'Tunjukkan kod QR ini apabila anda tiba. Cop dikumpul pada hari acara.') : (en ? 'You’re registered, but your passport can’t be used yet. Your QR code appears once your profile is complete.' : 'Anda sudah berdaftar, tetapi pasport ini belum boleh digunakan. Kod QR keluar selepas profil lengkap.')}</p>${ready ? '' : `<p class="act"><a class="btn" href="${base}/profil">${en ? 'Update profile' : 'Kemaskini profil'}</a></p>`}
<div class="book"><div class="pg cov"><b>${esc(V.pick(['Hari Belia Negara Peringkat Negeri Selangor', 'National Youth Day, Selangor State Level'], lang))}</b>${COMPASS}<span><span class="big">AKSES HBN</span><br><b>${en ? `Explorer’s passport ${pass.year}` : `Pasport Jelajah ${pass.year}`}</b></span></div>
<div class="pg pap idp"><dl><div class="all who">${pass.avatar ? `<img src="/avatar/${pass.avatar}.svg" alt="" width="64" height="64">` : ''}<div><dt>${en ? 'Full name' : 'Nama penuh'}</dt><dd>${esc(pass.name)}</dd></div></div>${f(en ? 'Access no.' : 'No. akses', pass.code)}${f(en ? 'District' : 'Daerah', districtName(pass.district, lang))}${f(en ? 'Valid for' : 'Sah untuk', `HBN ${pass.year}`)}</dl>${ready ? `<div class="q" role="img" aria-label="${en ? 'Your QR code' : 'Kod QR anda'}">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div>` : `<div class="q no">${en ? 'QR code locked until your profile is complete' : 'Kod QR dikunci sehingga profil lengkap'}</div>`}<div class="mrz" aria-hidden="true">${esc(mrz(`A<HBN${pass.name}`))}\n${esc(mrz(`${pass.code}<${pass.year}<SELANGOR`))}</div></div></div>
${ready ? stamps : ''}
${ready ? `<h2 class="day">${en ? 'My profile' : 'Profil saya'}</h2><dl class="pfl">${P.summary(key, pass, lang, today).map(([a, b]) => f(a, b)).join('')}</dl><p><a class="btn o" href="${base}/profil">${en ? 'Update profile' : 'Kemaskini profil'}</a></p>` : ''}
<h2 class="day">${en ? 'Keep this page' : 'Simpan halaman ini'}</h2><p class="note">${en ? 'Bookmark it, take a screenshot, or send yourself the link. Anyone with the link can open this passport, so share it only with family.' : 'Tandakan halaman ini, ambil tangkap skrin, atau hantar pautan kepada diri sendiri. Sesiapa yang ada pautan ini boleh membuka pasport anda, jadi kongsi dengan keluarga sahaja.'}</p>
<div class="row act"><a class="btn n" href="${esc(wa)}" rel="noreferrer">${en ? 'Send to my WhatsApp' : 'Hantar ke WhatsApp saya'}</a><a class="btn o" href="${link(lang, '/akses')}">${en ? 'Register someone else' : 'Daftar orang lain'}</a></div>
<div class="act"><form method="post" action="${base}/notifikasi"><p>${pass.notify ? (en ? 'Programme notifications are on.' : 'Notifikasi program dihidupkan.') : (en ? 'Programme notifications are off.' : 'Notifikasi program dimatikan.')} <button class="lk2" name="on" value="${pass.notify ? 0 : 1}">${pass.notify ? (en ? 'Turn off' : 'Matikan') : (en ? 'Turn on' : 'Hidupkan')}</button></p></form>
<details><summary>${en ? 'Delete my registration' : 'Padam pendaftaran saya'}</summary><form method="post" action="${base}/padam"><p>${en ? 'This passport, your profile, e-mail address and phone number will be deleted. This cannot be undone.' : 'Pasport, profil, alamat e-mel dan nombor telefon ini akan dipadam. Tindakan ini tidak boleh dibatalkan.'}</p><button class="btn">${en ? 'Delete' : 'Padam'}</button></form></details></div></div></section>`;
}

module.exports = { AGES, SOURCES, DISTRICTS, OUTSIDE, tokensOf, cookie, parse, create, limiter, csv, formPage, closedPage, passPage };

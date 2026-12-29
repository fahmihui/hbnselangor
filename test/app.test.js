const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { EDITIONS } = require('../src/seed');

const ENV = { ADMIN_EMAIL: 'urus@contoh.test', ADMIN_PASSWORD: 'kata-laluan-ujian', BASE_URL: 'https://contoh.test' };
const at = (s) => Date.parse(`${s}+08:00`);

async function start(t, now = '2027-01-05T10:00:00') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hbn-')), state = { now: at(now) }, db = openDb(':memory:', ENV);
  const server = createApp(db, { env: ENV, uploadDir: dir, clock: () => state.now }).listen(0);
  await new Promise((r) => server.once('listening', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const get = (p) => fetch(base + p, { redirect: 'manual', headers: { cookie } });
  const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { cookie, origin: base, ...headers }, body: body instanceof FormData ? body : new URLSearchParams(body) });
  const login = async () => { const r = await post('/admin/masuk', { email: ENV.ADMIN_EMAIL, password: ENV.ADMIN_PASSWORD }); assert.equal(r.status, 303); cookie = r.headers.get('set-cookie').split(';')[0]; };
  return { db, dir, state, get, post, login, as: (c = '') => { const was = cookie; cookie = c; return was; }, text: async (p) => (await get(p)).text() };
}
const DETAILS = { start: '2027-05-15', end: '2027-05-16', venue: 'Stadium Contoh', theme: 'Tema', intro_ms: 'Pengenalan BM', intro_en: '', register: 'https://contoh.test/daftar' };

test('every archived edition works in both languages and its pictures exist', async (t) => {
  const s = await start(t);
  for (const y of [2022, 2023, 2024, 2025, 2026]) {
    assert.match(await s.text(`/${y}`), new RegExp(`<html lang="ms">[^]*HBN Selangor ${y}[^]*Pengisian`));
    assert.match(await s.text(`/en/${y}`), /<html lang="en">[^]*Activities/);
    for (const p of [...EDITIONS[y].photos, ...EDITIONS[y].posters]) assert.ok(fs.existsSync(path.join(__dirname, '../public', p.src)), p.src);
  }
  assert.match(await s.text('/en/2025'), /hreflang="ms" lang="ms"|href="\/2025"/);
});

test('front page lists every past edition with a year tab and photo stack', async (t) => {
  const s = await start(t), html = await s.text('/');
  for (const y of [2022, 2023, 2024, 2025, 2026]) { assert.match(html, new RegExp(`href="#c${y}"`)); assert.match(html, new RegExp(`id="c${y}" href="/${y}"`)); }
  assert.match(html, /class="stack"><figure class="f0"><img src="\/img\/hero\.jpg"/);
  assert.match(html, /class="wm" aria-hidden="true"/);
});

test('old addresses forward to the 2025 archive', async (t) => {
  const s = await start(t);
  for (const [p, to] of [['/aktiviti', '/2025#pengisian'], ['/semarak-hbn-daerah', '/2025#daerah'], ['/daftar', '/2025']]) {
    const r = await s.get(p); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), to);
  }
  for (const [p, to] of [['/urus', '/admin'], ['/urus/berita?x=1', '/admin/berita?x=1'], ['/urus//jahat.test', '/admin//jahat.test']]) { const r = await s.get(p); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), to); }
  assert.equal((await s.get('/tiada')).status, 404);
  assert.equal((await s.get('/2021')).status, 404);
  assert.equal((await s.get('/2027')).status, 302);
});

test('front page changes before, during and after the event, in Malaysia time', async (t) => {
  const s = await start(t); await s.login();
  assert.match(await s.text('/'), /akan diumumkan di sini dahulu/);
  assert.equal((await s.post('/admin/2027/butiran', DETAILS)).status, 303);
  await s.post('/admin/2027/atur-cara', { i: '', day: '1', time: '14:30', ms: 'Akhir <e-sukan>', en: 'Esports final', place: 'Dewan' });
  await s.post('/admin/2027/atur-cara', { i: '', day: '1', time: '10:00', ms: 'Pintu dibuka', en: '', place: '' });
  assert.match(await s.text('/'), /130 hari lagi/);
  s.state.now = at('2027-05-15T00:00:30');
  assert.match(await s.text('/'), /Kita sedang berlangsung/);
  s.state.now = at('2027-05-15T14:31:00');
  assert.match(await s.text('/en'), /Now<\/span><b>Esports final/);
  assert.match(await s.text('/'), /Akhir &#60;e-sukan&#62;/);
  assert.match(await s.text('/en/atur-cara'), /10\.00 am<\/time><h3>Pintu dibuka/); // no English yet: BM shown
  s.state.now = at('2027-05-16T23:59:00');
  assert.match(await s.text('/'), /Kita sedang berlangsung/);
  s.state.now = at('2027-05-17T00:01:00');
  assert.match(await s.text('/'), /Terima kasih, Belia Selangor/);
});

test('Tutup edisi archives the year, clears notices and opens the next one', async (t) => {
  const s = await start(t); await s.login();
  await s.post('/admin/pengumuman', { ms: 'Hujan sekejap', en: 'Short rain' });
  assert.match(await s.text('/en'), /Short rain/);
  assert.equal((await s.post('/admin/tutup', { confirm: '2027' })).status, 400); // no dates
  await s.post('/admin/2027/butiran', DETAILS);
  assert.equal((await s.post('/admin/tutup', { confirm: '2027' })).status, 400); // not over
  s.state.now = at('2027-05-20T09:00:00');
  assert.equal((await s.post('/admin/tutup', { confirm: '2028' })).status, 400);
  assert.equal((await s.post('/admin/tutup', { confirm: '2027' })).status, 303);
  const home = await s.text('/');
  assert.match(home, /HBN Selangor kembali 2028/); assert.doesNotMatch(home, /Hujan sekejap/);
  assert.match(await s.text('/2027'), /Stadium Contoh/);
  assert.doesNotMatch(await s.text('/2027'), /contoh\.test\/daftar/);
  assert.match(await s.text('/arkib'), /href="\/2027"/);
});

test('organiser screen needs a login and a same-origin form', async (t) => {
  const s = await start(t);
  assert.match(await s.text('/admin'), /Log masuk penganjur/);
  await s.post('/admin/2027/butiran', DETAILS);
  assert.doesNotMatch(await s.text('/'), /Stadium Contoh/);
  await s.login();
  assert.equal((await s.post('/admin/pengumuman', { ms: 'x' }, { origin: 'https://jahat.test' })).status, 403);
  assert.equal((await s.post('/admin/2027/butiran', { ...DETAILS, register: 'javascript:alert(1)' })).status, 400);
  assert.equal((await s.post('/admin/2027/butiran', { ...DETAILS, start: '2027-02-31' })).status, 400);
  assert.equal((await s.post('/admin/2027/butiran', { ...DETAILS, end: '2027-05-01' })).status, 400);
});

test('eight wrong passwords lock the login', async (t) => {
  const s = await start(t);
  for (let i = 0; i < 8; i++) assert.equal((await s.post('/admin/masuk', { email: 'lain@contoh.test', password: 'salah' })).status, 401);
  assert.match(await (await s.post('/admin/masuk', { email: 'lain@contoh.test', password: 'salah' })).text(), /Terlalu banyak cubaan/);
});

test('photos: upload, set as cover, remove, and refuse other files', async (t) => {
  const s = await start(t); await s.login();
  const form = (buf, name) => { const f = new FormData(); f.set('credit', 'Jurugambar'); f.append('photos', new Blob([buf], { type: 'image/jpeg' }), name); return f; };
  assert.equal((await s.post('/admin/2024/gambar', form('<svg onload=1>', 'a.jpg'))).status, 400);
  const jpg = fs.readFileSync(path.join(__dirname, '../public/img/2026-1.jpg'));
  assert.equal((await s.post('/admin/2024/gambar', form(jpg, 'a.jpg'))).status, 303);
  const src = (await s.text('/2024')).match(/\/gambar\/[\w-]+\.jpg/)[0];
  assert.equal((await s.get(src)).status, 200);
  assert.equal((await s.post('/admin/2024/gambar/ubah', { src, act: 'del' })).status, 303);
  assert.equal(fs.readdirSync(s.dir).length, 0);
});

test('a restart refreshes untouched editions and keeps edited ones', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hbn-')), 'a.db');
  let db = openDb(file, {});
  db.prepare("UPDATE editions SET data = '{\"venue\":\"lama\"}' WHERE year = 2024").run();
  db.prepare("UPDATE editions SET data = '{\"venue\":\"disunting\"}', edited = 1 WHERE year = 2025").run();
  db.close(); db = openDb(file, {});
  const venue = (y) => JSON.parse(db.prepare('SELECT data FROM editions WHERE year = ?').get(y).data).venue;
  assert.equal(venue(2024), EDITIONS[2024].venue); assert.equal(venue(2025), 'disunting');
  db.close();
});

const VISITOR = { name: 'Aina <b>', source: 'tiktok', district: 'Klang', email: 'Aina@Contoh.test', phone: '012-345 6789', agree: '1' };
test('Akses HBN: closed until the organiser opens it, then gives a passport', async (t) => {
  const s = await start(t);
  assert.match(await s.text('/akses'), /belum dibuka/);
  assert.equal((await s.post('/akses', VISITOR)).headers.get('location'), '/akses');
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM passes').get().n, 0);
  assert.doesNotMatch(await s.text('/'), /Pra-Daftar/);
  await s.login();
  assert.equal((await s.post('/admin/pra-daftar', { open: '1' })).status, 303);
  assert.match(await s.text('/'), /href="\/akses">Pra-Daftar Akses HBN/);
  const r = await s.post('/en/akses', VISITOR);
  assert.equal(r.status, 303);
  const to = r.headers.get('location'); assert.match(to, /^\/en\/akses\/p\/[\w-]{22}\/profil$/);
  assert.match(r.headers.get('set-cookie'), /^hbn_akses=[\w-]{22}; .*HttpOnly/);
  const page = await s.get(to.replace('/profil', '')), html = await page.text();
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(html, /noindex/); assert.match(html, /QR code locked/); assert.match(html, /Aina &#60;b&#62;/);
  assert.doesNotMatch(html, /contoh\.test"?>|60123456789|aina@/i); // contact details stay off the shareable page
  assert.deepEqual({ ...s.db.prepare('SELECT email, phone, notify, lang FROM passes').get() }, { email: 'aina@contoh.test', phone: '60123456789', notify: 1, lang: 'en' });
  assert.match(await (await fetch((await s.get('/')).url + 'akses', { headers: { cookie: r.headers.get('set-cookie').split(';')[0] } })).text(), /Pasport dalam telefon ini/);
});

test('Akses HBN: bad input, consent, other sites and robots are refused', async (t) => {
  const s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' });
  for (const bad of [{ name: ' ' }, { source: 'x' }, { district: 'Johor' }, { email: 'aina' }, { phone: '12345' }, { phone: '+65 9123 4567' }, { agree: '' }]) {
    const r = await s.post('/akses', { ...VISITOR, ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad)); assert.match(await r.text(), /role="alert"/);
  }
  assert.equal((await s.post('/akses', VISITOR, { origin: 'https://jahat.test' })).status, 403);
  await s.post('/akses', { ...VISITOR, website: 'spam' });
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM passes').get().n, 0);
  for (let i = 0; i < 60; i++) assert.equal((await s.post('/akses', VISITOR)).status, 303);
  assert.match(await (await s.post('/akses', VISITOR)).text(), /Terlalu banyak pendaftaran/);
});

test('Akses HBN: visitor can stop notifications and delete; organiser gets the list', async (t) => {
  const s = await start(t); 
  assert.doesNotMatch(await s.text('/admin/pra-daftar.csv'), /No\. akses/); // login first
  await s.login(); await s.post('/admin/pra-daftar', { open: '1' });
  const a = (await s.post('/akses', { ...VISITOR, name: '=1+1' })).headers.get('location').replace('/profil', ''), b = (await s.post('/akses', { ...VISITOR, name: 'Budi' })).headers.get('location').replace('/profil', '');
  assert.equal((await s.post(`${a}/notifikasi`, { on: '0' })).status, 303);
  assert.match(await s.text('/admin'), /berdaftar<\/dt><dd>2<[^]*notifikasi<\/dt><dd>1<[^]*50%[^]*Tahu tentang HBN melalui[^]*TikTok<\/span><b>2 /);
  const csv = await s.text('/admin/pra-daftar.csv');
  assert.match(csv, /"'=1\+1","Belum lengkap","","","","","Klang","aina@contoh\.test","60123456789","TikTok","Tidak"/);
  assert.equal((await s.post(`${b}/padam`, {}, { origin: 'https://jahat.test' })).status, 403);
  assert.equal((await s.post(`${b}/padam`, {})).status, 303);
  assert.equal((await s.get(b)).status, 404);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM passes').get().n, 1);
});

test('IC number gives the date of birth, age and gender', () => {
  const { readIc, ageOn } = require('../src/profil'), day = '2026-12-28';
  assert.deepEqual(readIc('050817-10-1233', day), { id: '050817101233', dob: '2005-08-17', gender: 'L' });
  assert.equal(readIc('050817 10 1234', day).gender, 'P');
  assert.equal(readIc('270101101234', day).dob, '1927-01-01'); // 2027 has not come yet
  assert.equal(readIc('000229101234', day).dob, '2000-02-29');
  for (const bad of ['', '05081710123', '051317101234', '050230101234', '010229101234', 'abcdefghijkl']) assert.equal(readIc(bad, day), null, bad);
  assert.equal(ageOn('2005-08-17', '2026-08-16'), 20); assert.equal(ageOn('2005-08-17', '2026-08-17'), 21);
});

test('every avatar has a drawing', () => { for (const [k] of require('../src/profil').AVATARS) assert.ok(fs.existsSync(path.join(__dirname, '../public/avatar', `${k}.svg`)), k); });

test('Akses HBN: the QR code waits for a complete profile', async (t) => {
  const s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' });
  const join = async (name) => (await s.post('/akses', { ...VISITOR, name })).headers.get('location');
  const form = await join('Aina'), pass = form.replace('/profil', ''), ok = { avatar: 'songkok', ethnic: 'melayu', ic: '050817-10-1234', agree: '1' };
  assert.match(await s.text(pass), /Kod QR dikunci/);
  for (const bad of [{ ethnic: 'x' }, { avatar: '../x' }, { ic: '' }, { ic: '051317101234' }, { agree: '' }, { ethnic: 'intl' }]) {
    const r = await s.post(form, { ...ok, ...bad }); assert.equal(r.status, 400, JSON.stringify(bad)); assert.match(await r.text(), /role="alert"/);
  }
  assert.equal((await s.post(form, ok, { origin: 'https://jahat.test' })).status, 403);
  assert.equal((await s.post(form, ok)).status, 303);
  const html = await s.text(pass);
  assert.match(html, /avatar\/songkok\.svg/); assert.match(html, /<svg[^]*•••• 1234[^]*21 tahun[^]*Perempuan[^]*Melayu/);
  assert.doesNotMatch(html + await s.text(form), /050817/);
  assert.doesNotMatch(JSON.stringify(s.db.prepare('SELECT * FROM passes').all()), /050817|2005-08-17/); // encrypted at rest
  assert.equal((await s.post(form, { ...ok, ethnic: 'cina', ic: '', agree: '1' })).status, 303); // number kept
  assert.match(await s.text(pass), /•••• 1234[^]*Cina/);

  const twin = await join('Budi');
  assert.match(await (await s.post(twin, ok)).text(), /sudah didaftarkan/);
  const guest = (await s.post('/en/akses', { ...VISITOR, name: 'Sam' })).headers.get('location');
  assert.equal((await s.post(guest, { avatar: 'layar', ethnic: 'intl', passport: 'ab 123456', dob: '2030-01-01', gender: 'L', agree: '1' })).status, 400);
  assert.equal((await s.post(guest, { avatar: 'layar', ethnic: 'intl', passport: 'ab 123456', dob: '1990-02-01', gender: 'L', agree: '1' })).status, 303);
  assert.match(await s.text(guest.replace('/profil', '')), /•••• 3456[^]*36 years[^]*Male[^]*Non-Malaysian/);

  assert.match(await s.text('/admin'), /Profil lengkap<\/dt><dd>2<[^]*67%[^]*Jantina[^]*Etnik[^]*Bukan Warganegara/);
  const csv = await s.text('/admin/pra-daftar.csv');
  assert.match(csv, /"Aina","Lengkap","1234","21","Perempuan","Cina"/); assert.match(csv, /"Budi","Belum lengkap"/); assert.doesNotMatch(csv, /050817/);
});

test('a database from before the profile step gains the new columns and keeps its key', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hbn-')), 'a.db');
  let db = openDb(file, {});
  db.exec('DROP INDEX one_id_a_year'); for (const c of ['id_enc', 'id_hash', 'gender', 'ethnic', 'avatar', 'profile_at']) db.exec(`ALTER TABLE passes DROP COLUMN ${c}`);
  const key = db.piiKey; db.close(); db = openDb(file, {});
  assert.deepEqual(db.piiKey, key);
  assert.ok(db.prepare('PRAGMA table_info(passes)').all().some((c) => c.name === 'profile_at'));
  db.close();
});

test('Akses HBN closes itself after the event', async (t) => {
  const s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' }); await s.post('/admin/2027/butiran', DETAILS);
  s.state.now = at('2027-05-16T20:00:00'); assert.equal((await s.post('/akses', VISITOR)).status, 303);
  s.state.now = at('2027-05-17T00:01:00'); assert.match(await s.text('/akses'), /sudah ditutup/);
  await s.post('/admin/tutup', { confirm: '2027' });
  assert.match(await s.text('/akses'), /2028 belum dibuka/);
});

test('news: listed by year in both languages, on its edition and the front page, and managed by the organiser', async (t) => {
  const s = await start(t), NEWS = require('../src/news-seed');
  assert.equal(new Set(NEWS.map((n) => n[0])).size, NEWS.length);
  assert.equal(new Set(NEWS.map((n) => n[3])).size, NEWS.length);
  for (const n of NEWS) { assert.match(n[1], /^202[2-6]-\d\d-\d\d$/); assert.match(n[3], /^https:\/\//); if (n[6]) assert.ok(fs.existsSync(path.join(__dirname, '../public/img', n[6])), n[6]); }
  assert.match(await s.text('/berita'), /id="b2026"[^]*id="b2025"[^]*Baca di The Star[^]*id="b2024"[^]*id="b2023"[^]*id="b2022"/);
  assert.match(await s.text('/en/berita'), /<h1>HBN Selangor news[^]*Read at Berita RTM/);
  assert.match(await s.text('/2025'), /id="berita"[^]*Semua berita 2025/);
  assert.match(await s.text('/'), /Semua berita/);
  assert.match(await s.text('/sitemap.xml'), /\/en\/berita</);

  assert.equal((await s.post('/admin/berita', { ms: 'Tanpa log masuk' })).headers.get('location'), '/admin');
  await s.login();
  const item = { ms: 'HBN <2027>', en: '', date: '2027-01-04', source: 'Media Contoh', url: 'https://contoh.test/a', sum_ms: 'Ringkas', sum_en: '' };
  for (const bad of [{ ms: '' }, { date: '2027-02-30' }, { url: 'javascript:alert(1)' }]) { const r = await s.post('/admin/berita', { ...item, ...bad }); assert.equal(r.status, 400); assert.match(await r.text(), /Media Contoh/); }
  assert.equal((await s.post('/admin/berita', item)).status, 303);
  assert.match(await s.text('/en'), /HBN &#60;2027&#62;/);
  const id = (k) => s.db.prepare('SELECT id FROM news WHERE seed IS ?').get(k).id;
  await s.post('/admin/berita', { ...item, id: id(null), ms: 'Tajuk baharu' });
  assert.match(await s.text('/berita'), /Tajuk baharu/);
  await s.post('/admin/berita', { id: id(null), del: '1' });
  await s.post('/admin/berita', { id: id('2025-star'), del: '1' });
  assert.doesNotMatch(await s.text('/berita'), /Tajuk baharu|The Star/);
});

const PROFILE = { avatar: 'songkok', ethnic: 'melayu', ic: '050817-10-1233', agree: '1' };
const cookieOf = (r) => r.headers.get('set-cookie').split(';')[0];
async function koordinator(s, over = {}) {
  const html = await (await s.post('/admin/akaun', { name: 'Kak Contoh', email: 'Koor@contoh.test', org: 'Jabatan Belia', role: 'koordinator', ...over })).text();
  return html.match(/\/admin\/jemputan\/[\w-]+/)[0];
}

test('Koordinator: one-time link, own password, and no way to visitor details or accounts', async (t) => {
  const s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' }); await s.post('/akses', VISITOR);
  for (const bad of [{ name: '' }, { email: 'x' }, { role: 'raja' }, { email: ENV.ADMIN_EMAIL }]) assert.equal((await s.post('/admin/akaun', { name: 'Kak Contoh', email: 'k@contoh.test', role: 'koordinator', ...bad })).status, 400, JSON.stringify(bad));
  const link = await koordinator(s), boss = s.as();
  assert.doesNotMatch(JSON.stringify(s.db.prepare('SELECT * FROM admins').all()), new RegExp(link.split('/').pop())); // only its hash is kept
  assert.equal((await s.post('/admin/masuk', { email: 'koor@contoh.test', password: '' })).status, 401); // no password yet
  assert.match(await s.text(link), /Kak Contoh[^]*Koordinator/);
  for (const bad of [{ password: 'pendek', again: 'pendek' }, { password: 'panjang-cukup', again: 'lain-sekali' }]) assert.equal((await s.post(link, bad)).status, 400);
  const r = await s.post(link, { password: 'panjang-cukup', again: 'panjang-cukup' }); assert.equal(r.status, 303);
  assert.equal((await s.get(link)).status, 404); // used once
  s.as(cookieOf(r));
  const home = await s.text('/admin');
  assert.match(home, /berdaftar<\/dt><dd>1</); assert.doesNotMatch(home, /pra-daftar\.csv|Tutup edisi|aina@contoh|60123456789/);
  for (const p of ['/admin/pra-daftar.csv', '/admin/berita', '/admin/2027', '/admin/Pra-Daftar.csv', '/admin/akaun/1/buang']) assert.equal((await s.get(p)).status, 403, p);
  for (const p of ['/admin/akaun', '/admin/akaun/1/buang', '/admin/akaun/1/pautan', '/admin/tutup', '/admin/pra-daftar', '/admin/pengumuman', '/admin/2027/butiran']) assert.equal((await s.post(p, { name: 'Lain', email: 'l@contoh.test', role: 'urusetia', confirm: '2027' })).status, 403, p);
  assert.doesNotMatch(await s.text('/admin/akaun'), /urus@contoh\.test|Tambah orang/);
  assert.equal((await s.post('/admin/akaun/kata-laluan', { current: 'salah', password: 'baharu-sekali', again: 'baharu-sekali' })).status, 400);
  const changed = await s.post('/admin/akaun/kata-laluan', { current: 'panjang-cukup', password: 'baharu-sekali', again: 'baharu-sekali' }); assert.equal(changed.status, 303);
  assert.match(await s.text('/admin'), /Log masuk penganjur/); // old sessions end
  const koor = cookieOf(changed); s.as(koor); assert.match(await s.text('/admin'), /Aktiviti dan stesen/);

  s.as(boss);
  assert.equal((await s.post('/admin/akaun/1/buang', {})).status, 400); // not yourself
  const id = s.db.prepare("SELECT id FROM admins WHERE role = 'koordinator'").get().id;
  assert.equal((await s.post(`/admin/akaun/${id}/buang`, {})).status, 303);
  s.as(koor); assert.match(await s.text('/admin'), /Log masuk penganjur/);
});

test('an invitation ends after 7 days, and the main account cannot be removed', async (t) => {
  const s = await start(t); await s.login();
  const link = await koordinator(s, { role: 'urusetia' });
  const r = await s.post(link, { password: 'panjang-cukup', again: 'panjang-cukup' }); s.as(cookieOf(r));
  assert.equal((await s.post('/admin/akaun/1/buang', {})).status, 400);
  const late = await koordinator(s, { email: 'lewat@contoh.test' });
  s.state.now += 7 * 864e5 + 1000; assert.equal((await s.get(late)).status, 404);
});

const STATION = { name_ms: 'Port <Gaming>', name_en: 'Gaming port', place: 'Dewan A', day: '1', start: '10:00', end: '17:00', mark: '6', ink: '1', show: '1' };
test('activities become stamp stations: crew link, scan, stamp, undo', async (t) => {
  const s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' });
  for (const bad of [{ name_ms: '' }, { start: '25:00' }, { end: '09:00' }, { start: '' }]) assert.equal((await s.post('/admin/stesen', { ...STATION, ...bad })).status, 400, JSON.stringify(bad));
  const page = (await s.post('/admin/stesen', STATION)).headers.get('location').split('?')[0];
  const keyOf = async () => (await s.text(page)).match(/\/krew\/[\w-]{22}/)[0], link = await keyOf(), boss = s.as();
  assert.match(await s.text('/en/atur-cara'), /Activities and stamp stations[^]*Gaming port[^]*Day 1, 10\.00 am to 5\.00 pm, Dewan A/);
  assert.match(await s.text('/atur-cara'), /Port &#60;Gaming&#62;/);

  const form = (await s.post('/akses', VISITOR)).headers.get('location'), pass = form.replace('/profil', ''), code = s.db.prepare('SELECT code FROM passes').get().code;
  const outsider = await s.text(`/s/${code}`);
  assert.equal(outsider, await s.text('/s/TIADA1')); assert.doesNotMatch(outsider, /Aina/);
  assert.equal((await s.post('/krew/cop', { code })).status, 403);

  const crew = cookieOf(await s.post(link, {})); s.as(crew);
  assert.equal((await s.get('/krew')).status, 200); assert.equal((await s.get('/s/TIADA1')).status, 404);
  await s.post('/krew/cop', { code }); assert.match(await s.text(`/s/${code}`), /Profil belum lengkap/);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM stamps').get().n, 0);
  await s.post(form, PROFILE);
  assert.match(await s.text(pass), /0 daripada 1 cop/);
  const ask = await s.text(`/s/${code}`); assert.match(ask, /Beri cop/); assert.doesNotMatch(ask, /1233|60123456789|aina@/);
  assert.equal((await s.post('/krew/cop', { code }, { origin: 'https://jahat.test' })).status, 403);
  assert.equal((await s.post('/krew/cari', { code: ` ${code.toLowerCase()} ` })).headers.get('location'), `/s/${code}`);
  for (let i = 0; i < 2; i++) assert.equal((await s.post('/krew/cop', { code })).status, 303);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM stamps').get().n, 1);
  assert.match(await s.text(`/s/${code}`), /sudah diberi, 10\.00 pagi/); assert.match(await s.text('/krew'), /<b>1<\/b> cop diberi hari ini/);
  assert.match(await s.text(pass), /1 daripada 1 cop[^]*5 JAN 2027/); assert.match(await s.text(pass.replace('/akses', '/en/akses')), /1 of 1 stamps/);

  s.as(boss); assert.equal((await s.post(`${page}/padam`, {})).status, 400); // has a stamp
  await s.post(`${page}/imbas`, { scan: '0' }); s.as(crew);
  assert.equal((await s.get('/krew')).status, 404); assert.equal((await s.post('/krew/batal', { code })).status, 403);
  s.as(boss); await s.post(`${page}/imbas`, { scan: '1' }); s.as(crew);
  assert.equal((await s.post('/krew/batal', { code })).status, 303); assert.equal(s.db.prepare('SELECT COUNT(*) n FROM stamps').get().n, 0);
  await s.post('/krew/cop', { code }); await s.post(`${pass}/padam`, {}); // deleting a passport takes its stamps along
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM stamps').get().n, 0);

  s.as(boss); await s.post(`${page}/pautan`, {}); assert.notEqual(await keyOf(), link); s.as(crew); assert.equal((await s.get('/krew')).status, 404);
  s.as(boss); await s.post(page, { ...STATION, show: '' }); assert.doesNotMatch(await s.text('/atur-cara'), /Gaming/);
  assert.equal((await s.post(`${page}/padam`, {})).status, 303);
});

test('organiser accounts from before roles stay Urus Setia', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hbn-')), 'a.db');
  let db = openDb(file, ENV);
  for (const c of ['role', 'org', 'invite_hash', 'invite_until']) db.exec(`ALTER TABLE admins DROP COLUMN ${c}`);
  db.close(); db = openDb(file, ENV);
  assert.equal(db.prepare('SELECT role FROM admins').get().role, 'urusetia'); db.close();
});

test('visitor details are deleted 120 days after the event and only totals stay', async (t) => {
  const { purge } = require('../src/simpan'), s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' }); await s.post('/admin/2027/butiran', DETAILS);
  const page = (await s.post('/admin/stesen', STATION)).headers.get('location').split('?')[0], link = (await s.text(page)).match(/\/krew\/[\w-]{22}/)[0], boss = s.as();
  const form = (await s.post('/akses', VISITOR)).headers.get('location'); await s.post(form, PROFILE);
  s.as(cookieOf(await s.post(link, {}))); await s.post('/krew/cop', { code: s.db.prepare('SELECT code FROM passes').get().code }); s.as(boss);
  assert.match(await s.text('/admin'), /disimpan hingga <b>13 September 2027/);
  assert.deepEqual(purge(s.db, '2027-09-13'), []); // the 120th day
  s.state.now = at('2027-09-13T10:00:00'); await s.login(); await s.post('/admin/tutup', { confirm: '2027' });
  assert.match(await s.text('/admin/pra-daftar.csv?tahun=2027'), /aina@contoh/); assert.match(await s.text('/admin/2027'), /pra-daftar\.csv\?tahun=2027/);
  assert.deepEqual(purge(s.db, '2027-09-14'), [2027]); assert.deepEqual(purge(s.db, '2027-09-15'), []);
  for (const q of ['passes', 'stamps']) assert.equal(s.db.prepare(`SELECT COUNT(*) n FROM ${q}`).get().n, 0);
  assert.equal((await s.get(form.replace('/profil', ''))).status, 404);
  const kept = JSON.stringify(s.db.prepare('SELECT * FROM visitor_totals').all()); assert.doesNotMatch(kept, /aina|60123|1233/i);
  const html = await s.text('/admin/2027'); assert.match(html, /berdaftar<\/dt><dd>1<[^]*sudah dipadam pada 14 September 2027/); assert.doesNotMatch(html, /pra-daftar\.csv/);
});

test('a mistyped old date cannot set off the deletion', async (t) => {
  const s = await start(t, '2027-12-01T10:00:00'); await s.login(); await s.post('/admin/pra-daftar', { open: '1' }); await s.post('/akses', VISITOR);
  const r = await s.post('/admin/2027/butiran', { ...DETAILS, start: '2027-01-15', end: '2027-01-16' });
  assert.equal(r.status, 400); assert.match(await r.text(), /akan dipadam/);
});

test('a Koordinator downloads the visitor list only when Urus Setia allows it', async (t) => {
  const s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' }); await s.post('/akses', VISITOR);
  const koor = cookieOf(await s.post(await koordinator(s, { list: '1' }), { password: 'panjang-cukup', again: 'panjang-cukup' })), boss = s.as(koor);
  assert.match(await s.text('/admin'), /pra-daftar\.csv/); assert.match(await s.text('/admin/pra-daftar.csv'), /aina@contoh/);
  assert.equal((await s.post('/admin/akaun/2/senarai', { list: '1' })).status, 403);
  s.as(boss); await s.post('/admin/akaun/2/senarai', { list: '0' }); s.as(koor);
  assert.equal((await s.get('/admin/pra-daftar.csv')).status, 403); assert.doesNotMatch(await s.text('/admin'), /pra-daftar\.csv/);
});

test('the consent wording names who gets the details, how long, the draw and the contact', async (t) => {
  const s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' });
  assert.match(await s.text('/akses'), /JBSN[^]*cabutan bertuah[^]*dipaparkan di skrin semasa cabutan[^]*120 hari selepas acara[^]*Sekretariat MBS[^]*urusetia@beliaselangor\.com/);
  assert.match(await s.text('/en/akses'), /JBSN[^]*lucky draw[^]*shown on screen during the draw[^]*120 days after the event[^]*MBS Secretariat/);
  const form = (await s.post('/akses', VISITOR)).headers.get('location');
  assert.match(await s.text(form), /berkongsi dengan JBSN[^]*120 hari selepas acara/); assert.match(await s.text(`/en${form}`), /share them with JBSN[^]*120 days/);
});

test('lucky draw: eligible visitors only, one draw per press, redraw, and results without names after deletion', async (t) => {
  const L = require('../src/cabutan'), { purge } = require('../src/simpan'), s = await start(t); await s.login(); await s.post('/admin/2027/butiran', DETAILS);
  const add = (n, done = true) => s.db.prepare("INSERT INTO passes (year, code, token, name, age, district, email, phone, source, profile_at) VALUES (2027,?,?,?,'18-24','Klang','a@contoh.test','60123456789','tiktok',?)").run(`KOD${n}AA`.slice(0, 6), `t${n}`.padEnd(22, 'x'), `Peserta <${n}>`, done ? '2027-01-01' : null).lastInsertRowid;
  const ids = [2, 3, 4].map((n) => add(n)); add(5, false);
  for (const bad of [{ name_ms: '' }, { qty: '0' }, { qty: '1.5' }, { min_stamps: '-1' }]) assert.equal((await s.post('/admin/cabutan', { name_ms: 'Basikal', qty: '2', min_stamps: '0', ...bad })).status, 400, JSON.stringify(bad));
  await s.post('/admin/cabutan', { name_ms: 'Basikal', name_en: 'Bicycle', qty: '2', min_stamps: '0' }); await s.post('/admin/cabutan', { name_ms: 'Telefon', qty: '1', min_stamps: '1' });
  assert.match(await s.text('/admin/cabutan'), /3 orang sekarang[^]*0 orang sekarang/);
  assert.equal((await s.post('/admin/cabutan/hadiah/2/cabut', {})).status, 400); // nobody has a stamp
  const press = async () => (await s.post('/admin/cabutan/hadiah/1/cabut', {})).headers.get('location');
  const first = await press(); assert.equal(await press(), first); // pressed twice, drawn once
  const page = await s.text(first), d1 = s.db.prepare('SELECT * FROM draws').get(), who = s.db.prepare('SELECT * FROM passes WHERE id = ?').get(d1.pass_id);
  assert.equal(d1.pool, 3); assert.ok(ids.includes(who.id)); assert.match(page, new RegExp(`Sahkan pemenang`)); assert.doesNotMatch(page, /<script|style=|60123456789|a@contoh|Peserta </);
  const reel = [...page.match(/class="run"[^]*?<\/ul>/)[0].matchAll(/<span>(.*?)<\/span>/g)].map((m) => m[1]);
  assert.equal(reel.length, 48); assert.equal(reel[46], who.name.replace('<', '&#60;').replace('>', '&#62;')); // where site.css stops
  assert.equal([...page.matchAll(/([A-Z0-9])<\/i>/g)].map((m) => m[1]).join(''), who.code);
  assert.equal((await s.get('/admin/cabutan/hadiah/1')).headers.get('location'), '/admin/cabutan/undi/1');
  await s.post('/admin/cabutan/undi/1', { status: 'batal' });
  for (let i = 0; i < 2; i++) await s.post((await press()).split('?')[0], { status: 'sah' });
  const drawn = s.db.prepare('SELECT pass_id, status FROM draws').all(); assert.equal(new Set(drawn.map((d) => d.pass_id)).size, 3); // nobody twice
  assert.equal((await s.post('/admin/cabutan/hadiah/1/cabut', {})).status, 400); // all winners found
  assert.equal((await s.post('/admin/cabutan/undi/1', { status: 'sah' })).status, 400);
  assert.equal((await s.post('/admin/cabutan/hadiah/1', { name_ms: 'Basikal', qty: '1', min_stamps: '0' })).status, 400);
  assert.equal((await s.post('/admin/cabutan/hadiah/1/padam', {})).status, 400); assert.equal((await s.post('/admin/cabutan/hadiah/2/padam', {})).status, 303);
  const won = s.db.prepare('SELECT token FROM passes WHERE id = ?').get(drawn[1].pass_id).token, lost = s.db.prepare('SELECT token FROM passes WHERE id = ?').get(drawn[0].pass_id).token;
  assert.match(L.wonNote(s.db, { id: drawn[1].pass_id }, 'en'), /won the lucky draw: Bicycle/); assert.equal(L.wonNote(s.db, { id: drawn[0].pass_id }, 'ms'), ''); assert.ok(won !== lost);
  assert.match(await s.text('/admin/cabutan'), /tel:\+60123456789/);
  for (const p of ['/admin/cabutan/cuba', '/admin/cabutan/cuba?roll=1']) assert.match(await s.text(p), /LATIHAN/);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM draws').get().n, 3); // practice saves nothing

  const boss = s.as(cookieOf(await s.post(await koordinator(s, { list: '1' }), { password: 'panjang-cukup', again: 'panjang-cukup' })));
  assert.equal((await s.get('/admin/cabutan')).status, 403); assert.equal((await s.post('/admin/cabutan/hadiah/1/cabut', {})).status, 403);
  s.as(); assert.equal((await s.post('/admin/cabutan/hadiah/1/cabut', {})).headers.get('location'), '/admin'); s.as(boss);

  s.state.now = at('2027-09-20T10:00:00'); await s.login(); await s.post('/admin/tutup', { confirm: '2027' }); assert.deepEqual(purge(s.db, '2027-09-20'), [2027]);
  const past = await s.text('/admin/cabutan?tahun=2027'); assert.match(past, /2 pemenang[^]*Pendaftaran sudah dipadam/); assert.doesNotMatch(past, /Peserta|tel:|Tambah hadiah/);
});

test('every eligible visitor can win', () => {
  const L = require('../src/cabutan'), db = openDb(':memory:', ENV), hits = new Map();
  for (let n = 0; n < 5; n++) db.prepare("INSERT INTO passes (year, code, token, name, age, district, email, phone, source, profile_at) VALUES (2027,?,?,'Nama','','Klang','','','','x')").run(`K${n}`, `t${n}`);
  L.save(db, 2027, { name_ms: 'Hadiah', qty: '1', min_stamps: '0' });
  for (let i = 0; i < 2000; i++) { const id = L.draw(db, L.get(db, 1), 'Ujian', '2027-05-15T00:00:00Z'), w = L.drawOf(db, id).pass_id; hits.set(w, (hits.get(w) || 0) + 1); db.exec('DELETE FROM draws'); }
  assert.equal(hits.size, 5); for (const n of hits.values()) assert.ok(n > 280 && n < 520, String(n)); // 400 expected; beyond six standard deviations fails
});

test('rewards: reached by stamps, claimed once at the counter, within stock', async (t) => {
  const { purge } = require('../src/simpan'), s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' }); await s.post('/admin/2027/butiran', DETAILS);
  for (let i = 0; i < 2; i++) await s.post('/admin/stesen', { ...STATION, name_ms: `Stesen ${i}` });
  for (const bad of [{ name_ms: '' }, { need: '0' }, { stock: '0' }, { stock: 'x' }]) assert.equal((await s.post('/admin/ganjaran', { name_ms: 'Beg', need: '1', stock: '1', ...bad })).status, 400, JSON.stringify(bad));
  await s.post('/admin/ganjaran', { name_ms: 'Pelekat', name_en: 'Sticker', need: '1', stock: '1' }); await s.post('/admin/ganjaran', { name_ms: 'Beg <tote>', need: '3', stock: '' });
  const page = await s.text('/admin/ganjaran'), link = page.match(/\/krew\/[\w-]{22}/)[0], boss = s.as(); assert.match(page, /Hanya ada 2 stesen cop[^]*ganjaran 3 cop/);
  assert.match(await s.text('/en/atur-cara'), /Sticker[^]*Beg &#60;tote&#62;/);
  const visitor = async (ic, stamp) => { const form = (await s.post('/akses', VISITOR)).headers.get('location'); await s.post(form, { ...PROFILE, ic }); const p = s.db.prepare('SELECT * FROM passes ORDER BY id DESC').get(); if (stamp) s.db.prepare('INSERT INTO stamps VALUES (?,1,?)').run(p.id, '2027-05-15T02:00:00Z'); return { ...p, page: form.replace('/profil', '') }; };
  const a = await visitor('050817-10-1233', false), b = await visitor('050817-10-1235', true), c = await visitor('050817-10-1237', true), claims = () => s.db.prepare('SELECT pass_id FROM claims').all().map((x) => x.pass_id);
  assert.match(await s.text(a.page), /Kumpul 1 cop lagi/); assert.match(await s.text(b.page), /sedia menunggu[^]*Boleh dituntut[^]*Lagi 2 cop/);
  assert.equal((await s.post('/krew/beri', { code: b.code, reward: '1' })).status, 403); // no counter link
  const station = s.db.prepare('SELECT key FROM stations').get().key; s.as(cookieOf(await s.post(`/krew/${station}`, {})));
  assert.equal((await s.post('/krew/beri', { code: b.code, reward: '1' })).status, 403); // a station cannot hand out gifts
  s.as(); assert.match(await s.text(link), /Kaunter ganjaran/); s.as(cookieOf(await s.post(link, {})));
  assert.equal((await s.post('/krew/cop', { code: a.code })).status, 403); // nor a counter give stamps
  assert.equal((await s.post('/krew/cari', { code: b.code })).headers.get('location'), `/s/${b.code}`); assert.equal((await s.get('/s/TIADA1')).status, 404);
  const seen = await s.text(`/s/${b.code}`); assert.match(seen, /1 cop dikumpul[^]*>Beri</); assert.doesNotMatch(seen, /60123456789|aina@|1235/);
  await s.post('/krew/beri', { code: a.code, reward: '1' }); await s.post('/krew/beri', { code: b.code, reward: '2' }); await s.post('/krew/beri', { code: b.code, reward: '99' }); assert.deepEqual(claims(), []);
  for (let i = 0; i < 2; i++) await s.post('/krew/beri', { code: b.code, reward: '1' });
  assert.deepEqual(claims(), [b.id]); await s.post('/krew/beri', { code: c.code, reward: '1' }); assert.deepEqual(claims(), [b.id]); // stock of one
  assert.match(await s.text(`/s/${c.code}`), /Habis/); assert.match(await s.text(b.page.replace('/akses', '/en/akses')), /Claimed/);
  await s.post('/krew/tarik', { code: b.code, reward: '1' }); await s.post('/krew/beri', { code: c.code, reward: '1' }); assert.deepEqual(claims(), [c.id]);
  await s.post(`${c.page}/padam`, {}); assert.deepEqual(claims(), [null]); assert.match(await s.text('/krew'), /1 diberi, tinggal 0/); // the gift stays counted
  const crew = s.as(boss);
  assert.equal((await s.post('/admin/ganjaran/1/padam', {})).status, 400); assert.equal((await s.post('/admin/ganjaran/2/padam', {})).status, 303);
  await s.post('/admin/ganjaran/kaunter', { open: '0' }); s.as(crew); assert.equal((await s.get('/krew')).status, 404); s.as(boss);
  await s.post('/admin/ganjaran/kaunter', { open: '1' }); await s.post('/admin/ganjaran/pautan', {}); s.as(crew); assert.equal((await s.get('/krew')).status, 404); s.as(boss);
  const koor = cookieOf(await s.post(await koordinator(s), { password: 'panjang-cukup', again: 'panjang-cukup' })); s.as(koor); assert.equal((await s.get('/admin/ganjaran')).status, 403);
  s.state.now = at('2027-09-20T10:00:00'); await s.login(); await s.post('/admin/tutup', { confirm: '2027' }); purge(s.db, '2027-09-20');
  assert.match(await s.text('/admin/ganjaran?tahun=2027'), /Pelekat[^]*1 diberi/);
});

test('rewards that open by themselves: extra draw entry and certificate, from the 3, 5, 9, 13 starter', async (t) => {
  const L = require('../src/cabutan'), s = await start(t); await s.login(); await s.post('/admin/pra-daftar', { open: '1' });
  for (let i = 0; i < 13; i++) await s.post('/admin/stesen', { ...STATION, name_ms: `Stesen ${i}` });
  for (let i = 0; i < 2; i++) await s.post('/admin/ganjaran/cadangan', {}); // pressed twice, added once
  assert.deepEqual(s.db.prepare('SELECT need, kind FROM rewards ORDER BY need').all().map((r) => `${r.need} ${r.kind}`), ['3 serta', '5 gift', '9 draw', '13 sijil']); assert.doesNotMatch(await s.text('/admin/ganjaran'), /belum boleh dicapai/);
  const form = (await s.post('/akses', VISITOR)).headers.get('location'), pass = form.replace('/profil', ''); await s.post(form, PROFILE);
  const p = s.db.prepare('SELECT * FROM passes').get(), stamp = (a, b) => { for (let i = a; i <= b; i++) s.db.prepare('INSERT INTO stamps VALUES (?,?,?)').run(p.id, i, `2027-05-15T02:${10 + i}:00Z`); }, entries = () => L.pool(s.db, 2027, 0)[0].entries;
  stamp(1, 2); assert.match(await s.text(pass), /Lagi 1 cop[^]*Lagi 3 cop/); stamp(3, 8); assert.equal(entries(), 1); assert.match(await s.text(pass), /Tercapai\. Sijil[^]*Lagi 1 cop[^]*Lagi 5 cop/); assert.equal((await s.get(`${pass}/sijil`)).status, 302);
  stamp(9, 9); assert.equal(entries(), 2); assert.match(await s.text(pass), /Penyertaan tambahan sudah dikira/); assert.match(await s.text('/admin/cabutan'), /satu lagi pada 9 cop/);
  stamp(10, 13); assert.equal(entries(), 2); assert.match(await s.text(pass), /Tercapai\. Sijil anda akan dibuka/); assert.equal((await s.get(`${pass}/sijil`)).status, 302); // not before both have signed
  const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex'), sign = (who, name, buf = PNG) => { const f = new FormData(); if (name) f.set('name', name); if (buf) f.set('img', new Blob([buf]), 'a.png'); return s.post(`/admin/ganjaran/tandatangan/${who}`, f); };
  for (const [who, name, buf] of [['mbs', '', PNG], ['mbs', 'Nama', null], ['mbs', 'Nama', Buffer.from('<svg onload=x>')], ['lain', 'Nama', PNG], ['mbs', 'Nama', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)])]]) assert.equal((await sign(who, name, buf)).status, 400, who + name);
  assert.equal((await sign('mbs', 'Presiden <Contoh>')).status, 303); assert.equal((await s.get(`${pass}/sijil`)).status, 302); assert.equal((await s.get(`${pass}/sijil/mbs`)).status, 404);
  assert.equal((await sign('jbsn', 'Pengarah Contoh')).status, 303); assert.equal((await sign('jbsn', 'Pengarah Baharu', null)).status, 303); // the name alone can change
  assert.match(await s.text(`${pass}/sijil`), /Presiden &#60;Contoh&#62;[^]*Pengarah Baharu/); assert.match(await s.text(`/en${pass}/sijil`), /President<[^]*Director</); assert.match(await s.text('/admin/ganjaran/sijil'), /Ini contoh/);
  const img = await s.get(`${pass}/sijil/mbs`); assert.equal(img.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG); assert.equal((await sign('logo', 'Logo')).status, 400); assert.match(await s.text(`${pass}/sijil`), /hbn\.png[^]*kbs\.png[^]*mbs\.png/); assert.equal((await s.get('/img/kbs.png')).status, 200);
  const no = (kind) => s.db.prepare('SELECT id FROM rewards WHERE kind = ?').get(kind).id;
  assert.match(await s.text(`${pass}/sijil?no=${no('serta')}`), /<h1>Sijil Penyertaan<[^]*Aina[^]*telah menyertai<[^]*Hari Belia Negara Peringkat Negeri Selangor 2027/); assert.match(await s.text(`/en${pass}/sijil?no=${no('serta')}`), /<h1>Certificate of Participation<[^]*took part in/); assert.match(await s.text(`/admin/ganjaran/sijil?no=${no('serta')}`), /<h1>Sijil Penyertaan</);
  s.db.exec('DELETE FROM stamps WHERE station_id > 3'); assert.equal((await s.get(`${pass}/sijil?no=${no('sijil')}`)).status, 302); assert.match(await s.text(`${pass}/sijil`), /<h1>Sijil Penyertaan</); assert.equal((await s.get(`${pass}/sijil?no=${no('gift')}`)).status, 302); stamp(4, 13); // 3 stamps open only the first
  assert.match(await s.text(`${pass}/sijil`), /<h1>Sijil Pengunjung Aktif<[^]*Aina[^]*13 stesen[^]*15 Mei 2027/); assert.match(await s.text(`/en${pass}/sijil`), /explored 13 stations/);
  const link = (await s.text('/admin/ganjaran')).match(/\/krew\/[\w-]{22}/)[0]; s.as(cookieOf(await s.post(link, {})));
  const seen = await s.text(`/s/${p.code}`); assert.match(seen, /Cenderahati/); assert.doesNotMatch(seen, /E-sijil|Penyertaan/);
});

test('an extra entry doubles the chance', () => {
  const L = require('../src/cabutan'), G = require('../src/ganjaran'), S = require('../src/stesen'), db = openDb(':memory:', ENV); let first = 0;
  for (let n = 0; n < 2; n++) db.prepare("INSERT INTO passes (year, code, token, name, age, district, email, phone, source, profile_at) VALUES (2027,?,?,'Nama','','Klang','','','','x')").run(`K${n}`, `t${n}`);
  S.save(db, 2027, 2, { name_ms: 'Stesen' }); db.exec("INSERT INTO stamps VALUES (1,1,'2027-05-15T02:00:00Z')"); G.save(db, 2027, { name_ms: 'Tambahan', need: '1', kind: 'draw' }); L.save(db, 2027, { name_ms: 'Hadiah', qty: '1', min_stamps: '0' });
  for (let i = 0; i < 3000; i++) { if (L.drawOf(db, L.draw(db, L.get(db, 1), 'Ujian', '2027-05-15T00:00:00Z')).pass_id === 1) first++; db.exec('DELETE FROM draws'); }
  assert.ok(first > 1840 && first < 2160, String(first)); // 2,000 expected
});

test('archive pages play their videos, and only YouTube may be framed', async (t) => {
  const s = await start(t), ids = (h) => [...h.matchAll(/youtube-nocookie\.com\/embed\/([\w-]{11})/g)].map((m) => m[1]);
  assert.deepEqual(ids(await s.text('/2025')), ['LY2ifw_5NU4', 'jJko_0hU48I', 'grj2d4XUZLw']); assert.deepEqual(ids(await s.text('/en/2026')), ['vzfuprDgkqM']); assert.doesNotMatch(await s.text('/2024'), /id="video"/);
  assert.match((await s.get('/2025')).headers.get('content-security-policy'), /frame-src https:\/\/www\.youtube-nocookie\.com;.*script-src 'none'/);
});

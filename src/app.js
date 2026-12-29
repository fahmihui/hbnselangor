const express = require('express');
const multer = require('multer');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { tx } = require('./db');
const { BLANK } = require('./seed');
const auth = require('./auth');
const V = require('./views');
const A = require('./admin');
const K = require('./akses');
const P = require('./profil');
const S = require('./stesen');
const C = require('./akaun');
const D = require('./simpan');
const L = require('./cabutan');
const G = require('./ganjaran');
const { UserError } = require('./errors');

// Pages of the 2025 website, so shared links and search results still work.
const OLD = { '/aktiviti': '/2025#pengisian', '/semarak-hbn-daerah': '/2025#daerah', '/info-hbn': '/2025', '/tempat': '/2025', '/daftar': '/2025', '/hubungi': '/2025', '/mlsyc-2025': '/2025' };
const TYPES = [['jpg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['png', (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))], ['webp', (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP']];

// Malaysia is UTC+8 all year.
const malaysiaNow = (ms) => { const s = new Date(ms + 8 * 3600e3).toISOString(); return { date: s.slice(0, 10), time: s.slice(11, 16) }; };

function createApp(db, { clock = Date.now, env = process.env, uploadDir = env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads') } = {}) {
  const app = express(), site = (env.BASE_URL || 'https://beliaselangor.org').replace(/\/$/, ''), prod = env.NODE_ENV === 'production';
  fs.mkdirSync(uploadDir, { recursive: true });
  const row = (r) => r && { ...r, data: JSON.parse(r.data) };
  const editions = () => db.prepare('SELECT * FROM editions ORDER BY year DESC').all().map(row);
  const edition = (y) => row(db.prepare('SELECT * FROM editions WHERE year = ?').get(Number(y)));
  const save = (y, data) => db.prepare('UPDATE editions SET data = ?, edited = 1 WHERE year = ?').run(JSON.stringify(data), y);
  const news = (y) => db.prepare("SELECT * FROM news WHERE hidden = 0 AND date LIKE ? ORDER BY date DESC, id").all(`${y || ''}%`);
  const announcements = (y) => db.prepare('SELECT * FROM announcements WHERE year = ? ORDER BY id DESC').all(y);

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({ 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; frame-src https://www.youtube-nocookie.com; script-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" });
    next();
  });
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
  app.use('/gambar', express.static(uploadDir, { maxAge: '30d', immutable: true, index: false }));

  // ---- Public pages, BM at / and English at /en
  const activeEdition = () => row(db.prepare("SELECT * FROM editions WHERE status = 'active'").get());
  const preregOpen = (e) => Boolean(e.data.prereg) && V.stageOf(e.data, malaysiaNow(clock())) !== 'after';
  const show = (lang, req, res, { personal, ...o }) => {
    const a = activeEdition();
    res.set('Cache-Control', personal ? 'no-store' : 'public, max-age=30').send(V.layout({ lang, site, year: a.year, akses: preregOpen(a), noindex: personal, ...o }));
  };
  const limit = K.limiter(), limitProfile = K.limiter();
  const network = (req) => (req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
  const sameOrigin = (req) => {
    let host = ''; try { host = new URL(req.get('origin')).host; } catch { /* no or opaque origin */ }
    return host === req.get('host') || req.get('sec-fetch-site') === 'same-origin';
  };
  for (const lang of ['ms', 'en']) {
    const r = express.Router(), en = lang === 'en';
    const split = () => { const all = editions(); return { active: all.find((e) => e.status === 'active'), archived: all.filter((e) => e.status === 'archived') }; };
    r.get('/', (req, res) => { const s = split(); show(lang, req, res, { path: '/', body: V.home({ ...s, announcements: announcements(s.active.year), now: malaysiaNow(clock()), lang, prereg: preregOpen(s.active), news: news() }) }); });
    r.get('/atur-cara', (req, res) => show(lang, req, res, { path: '/atur-cara', title: en ? 'Programme' : 'Atur cara', body: (() => { const s = split(); return V.programmePage({ ...s, now: malaysiaNow(clock()), lang, more: S.publicList(S.list(db, s.active.year), s.active.data, lang) + G.publicPart(db, s.active.year, lang) }); })() }));
    r.get('/berita', (req, res) => show(lang, req, res, { path: '/berita', title: en ? 'News' : 'Berita', body: V.newsPage({ news: news(), lang }) }));
    r.get('/arkib', (req, res) => show(lang, req, res, { path: '/arkib', title: en ? 'Archive' : 'Arkib', body: V.archivePage({ ...split(), lang }) }));

    // Akses HBN: pre-registration form and passport pages
    const here = (p) => (en ? `/en${p}` : p);
    const mine = (req, year) => K.tokensOf(req).map((k) => db.prepare('SELECT * FROM passes WHERE token = ? AND year = ?').get(k, year)).filter(Boolean);
    const form = (req, res, o = {}) => {
      const a = activeEdition(), open = preregOpen(a), own = mine(req, a.year), title = open ? (en ? 'Pre-register' : 'Pra-Daftar') : 'Akses HBN';
      const where = [V.dateRange(a.data, lang), V.pick(a.data.venue, lang)].filter(Boolean).join(', ');
      show(lang, req, res, { personal: true, noindex: false, path: '/akses', title, body: open ? K.formPage({ lang, year: a.year, mine: own, where, ...o }) : K.closedPage({ lang, year: a.year, mine: own, ended: V.stageOf(a.data, malaysiaNow(clock())) === 'after' }) });
    };
    const body = express.urlencoded({ extended: false, limit: '10kb' });
    r.get('/akses', (req, res) => form(req, res));
    r.post('/akses', body, (req, res) => {
      if (!sameOrigin(req)) return res.status(403).send('Permintaan ditolak.');
      const a = activeEdition(), b = req.body || {};
      if (!preregOpen(a) || b.website) return res.redirect(303, here('/akses')); // closed, or a robot filled the hidden box
      try {
        const p = K.parse(b, en);
        if (!limit(network(req), clock())) throw new UserError(en ? 'Too many registrations from this network. Please try again in an hour.' : 'Terlalu banyak pendaftaran daripada rangkaian ini. Sila cuba lagi selepas sejam.');
        const token = K.create(db, a.year, p, lang);
        res.append('Set-Cookie', K.cookie([token, ...K.tokensOf(req)], prod)).redirect(303, here(`/akses/p/${token}/profil`));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        res.status(400); form(req, res, { values: b, error: e.message });
      }
    });
    r.param('token', (req, res, next, k) => { req.pass = db.prepare('SELECT * FROM passes WHERE token = ?').get(k); next(req.pass ? undefined : 'route'); });
    r.get('/akses/p/:token', (req, res) => show(lang, req, res, { personal: true, path: `/akses/p/${req.pass.token}`, title: en ? 'My passport' : 'Pasport saya', body: K.passPage({ lang, pass: req.pass, url: `${site}/akses/p/${req.pass.token}`, scan: `${site}/s/${req.pass.code}`, stamps: L.wonNote(db, req.pass, lang) + S.passportPages(db, req.pass, lang) + G.passportPart(db, req.pass, lang), key: db.piiKey, today: malaysiaNow(clock()).date, said: req.query.ok === '1' ? (en ? 'Saved.' : 'Disimpan.') : '' }) }));
    const profile = (req, res, o = {}) => show(lang, req, res, { personal: true, path: `/akses/p/${req.pass.token}/profil`, title: en ? 'Update profile' : 'Kemaskini profil', body: P.page({ lang, pass: req.pass, key: db.piiKey, today: malaysiaNow(clock()).date, ...o }) });
    r.get('/akses/p/:token/profil', (req, res) => profile(req, res));
    r.post('/akses/p/:token/profil', body, (req, res) => {
      if (!sameOrigin(req)) return res.status(403).send('Permintaan ditolak.');
      try {
        if (!limitProfile(network(req), clock())) throw new UserError(en ? 'Too many attempts from this network. Please try again in an hour.' : 'Terlalu banyak cubaan daripada rangkaian ini. Sila cuba lagi selepas sejam.');
        P.save(db, req.pass, req.body || {}, { en, today: malaysiaNow(clock()).date });
        res.redirect(303, here(`/akses/p/${req.pass.token}?ok=1`));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        res.status(400); profile(req, res, { values: req.body || {}, error: e.message });
      }
    });
    r.get('/akses/p/:token/sijil', (req, res) => { const page = P.done(req.pass) && G.certificate(db, req.pass, lang, req.query.no); if (!page) return res.redirect(302, here(`/akses/p/${req.pass.token}`)); res.set('Cache-Control', 'no-store').send(page); });
    r.get('/akses/p/:token/sijil/:who', (req, res, next) => { const i = P.done(req.pass) && G.opened(db, req.pass) && G.signImage(db, req.pass.year, req.params.who); if (!i) return next(); res.set('Cache-Control', 'no-store').type(i.ext).send(Buffer.from(i.img)); });
    r.post('/akses/p/:token/notifikasi', body, (req, res) => {
      if (!sameOrigin(req)) return res.status(403).send('Permintaan ditolak.');
      db.prepare('UPDATE passes SET notify = ? WHERE id = ?').run(req.body?.on === '1' ? 1 : 0, req.pass.id);
      res.redirect(303, here(`/akses/p/${req.pass.token}?ok=1`));
    });
    r.post('/akses/p/:token/padam', (req, res) => {
      if (!sameOrigin(req)) return res.status(403).send('Permintaan ditolak.');
      db.prepare('DELETE FROM passes WHERE id = ?').run(req.pass.id);
      res.append('Set-Cookie', K.cookie(K.tokensOf(req).filter((k) => k !== req.pass.token), prod)).redirect(303, here('/akses'));
    });
    r.get('/:year', (req, res, next) => {
      const e = /^\d{4}$/.test(req.params.year) && edition(req.params.year);
      if (!e) return next();
      // The coming edition has no page of its own until the event has started.
      if (e.status === 'active' && V.stageOf(e.data, malaysiaNow(clock())) === 'before') return res.redirect(302, en ? '/en' : '/');
      show(lang, req, res, { path: `/${e.year}`, title: `HBN Selangor ${e.year}`, desc: V.pick(e.data.intro, lang), image: (e.data.photos[0] || e.data.posters[0])?.src, body: V.editionPage({ edition: e, lang, news: news(e.year) }) });
    });
    app.use(en ? '/en' : '/', r);
  }
  for (const [from, to] of Object.entries(OLD)) app.get(from, (req, res) => res.redirect(301, to));
  app.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nDisallow: /admin\nDisallow: /akses/p/\nDisallow: /en/akses/p/\nDisallow: /krew\nDisallow: /s/\nSitemap: ${site}/sitemap.xml\n`));
  app.get('/sitemap.xml', (req, res) => {
    const paths = ['/', '/atur-cara', ...(preregOpen(activeEdition()) ? ['/akses'] : []), '/berita', '/arkib', ...editions().filter((e) => e.status === 'archived').map((e) => `/${e.year}`)];
    res.type('xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.flatMap((p) => [p, p === '/' ? '/en' : `/en${p}`]).map((p) => `<url><loc>${V.esc(site + p)}</loc></url>`).join('')}</urlset>`);
  });

  // ---- Station crew: no account, the station link puts a cookie on the phone
  const crew = express.Router(), crewForm = express.urlencoded({ extended: false, limit: '2kb' });
  const passByCode = (code) => db.prepare('SELECT * FROM passes WHERE code = ? AND year = ?').get(String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10), activeEdition().year);
  const crewOf = (req) => S.byKey(db, S.crewKey(req), activeEdition().year);
  const counterOf = (req) => G.byKey(db, S.crewKey(req), activeEdition().year);
  crew.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && !sameOrigin(req)) return res.status(403).send('Permintaan ditolak.');
    next();
  });
  crew.get('/s/:code', (req, res) => {
    if (counterOf(req)) { const p = passByCode(req.params.code); return res.status(p ? 200 : 404).send(G.crewPass(db, p)); }
    const st = crewOf(req);
    if (!st) return res.send(S.scanInfo()); // the same page for any code, so it tells an outsider nothing
    const pass = passByCode(req.params.code);
    if (!pass) return res.status(404).send(S.crewPass({ st }));
    res.send(S.crewPass({ st, pass, at: db.prepare('SELECT at FROM stamps WHERE pass_id = ? AND station_id = ?').get(pass.id, st.id)?.at, total: db.prepare('SELECT COUNT(*) n FROM stamps WHERE pass_id = ?').get(pass.id).n }));
  });
  crew.get('/krew', (req, res) => {
    if (counterOf(req)) return res.send(G.crewHome(G.list(db, activeEdition().year)));
    const st = crewOf(req);
    if (!st) return res.status(404).send(S.crewEnded());
    const midnight = new Date(Date.parse(`${malaysiaNow(clock()).date}T00:00:00+08:00`)).toISOString();
    res.send(S.crewHome(st, db.prepare('SELECT COUNT(*) n FROM stamps WHERE station_id = ? AND at >= ?').get(st.id, midnight).n, req.query.ok === 'batal' ? { text: 'Cop dibatalkan.' } : null));
  });
  crew.post(['/krew/beri', '/krew/tarik', '/krew/cari'], crewForm, (req, res, next) => {
    if (!counterOf(req)) return req.path === '/krew/cari' ? next() : res.status(403).send(S.crewEnded());
    const pass = passByCode(req.body?.code);
    if (!pass) return res.status(404).send(G.crewPass(db));
    if (req.path === '/krew/beri') G.give(db, pass, req.body.reward, new Date(clock()).toISOString());
    if (req.path === '/krew/tarik') G.takeBack(db, pass, req.body.reward);
    res.redirect(303, `/s/${pass.code}`);
  });
  crew.post(['/krew/cop', '/krew/batal', '/krew/cari'], crewForm, (req, res) => {
    const st = crewOf(req), what = req.path.slice(6);
    if (!st) return res.status(403).send(S.crewEnded());
    const pass = passByCode(req.body?.code);
    if (!pass) return res.status(404).send(S.crewPass({ st }));
    if (what === 'batal') { db.prepare('DELETE FROM stamps WHERE pass_id = ? AND station_id = ?').run(pass.id, st.id); return res.redirect(303, '/krew?ok=batal'); }
    if (what === 'cop' && P.done(pass)) db.prepare('INSERT OR IGNORE INTO stamps (pass_id, station_id, at) VALUES (?,?,?)').run(pass.id, st.id, new Date(clock()).toISOString());
    res.redirect(303, `/s/${pass.code}`);
  });
  crew.post('/krew/keluar', (req, res) => res.set('Set-Cookie', S.crewCookie('', prod)).redirect(303, '/'));
  crew.get('/krew/:key', (req, res, next) => { const c = G.byKey(db, req.params.key, activeEdition().year); if (!c) return next(); res.send(G.crewStart(c)); });
  crew.post('/krew/:key', (req, res, next) => { const c = G.byKey(db, req.params.key, activeEdition().year); if (!c) return next(); res.set('Set-Cookie', S.crewCookie(c.key, prod)).redirect(303, '/krew'); });
  crew.get('/krew/:key', (req, res) => { const st = S.byKey(db, req.params.key, activeEdition().year); if (!st) return res.status(404).send(S.crewEnded()); res.send(S.crewStart(st)); });
  crew.post('/krew/:key', (req, res) => { const st = S.byKey(db, req.params.key, activeEdition().year); if (!st) return res.status(404).send(S.crewEnded()); res.set('Set-Cookie', S.crewCookie(st.key, prod)).redirect(303, '/krew'); });
  // Mounted by path so its no-store and origin checks stay off the rest of the site.
  app.use((req, res, next) => (/^\/(krew|s)(\/|$)/i.test(req.path) ? crew(req, res, next) : next()));

  // ---- Organiser screen
  const u = express.Router();
  u.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && !sameOrigin(req)) return res.status(403).send('Permintaan ditolak.');
    req.admin = auth.adminOf(db, req);
    next();
  });
  u.use(express.urlencoded({ extended: false, limit: '50kb' }));
  u.post('/masuk', (req, res) => {
    try { res.set('Set-Cookie', auth.cookie(auth.login(db, req.body?.email, req.body?.password), prod)).redirect(303, '/admin'); } catch (e) {
      if (!(e instanceof UserError)) throw e;
      res.status(401).send(A.loginPage({ error: true, text: e.message }));
    }
  });
  const inviteFor = (req, res) => { const a = C.invited(db, req.params.token, clock()); if (!a) res.status(404).send(A.page('Pautan tidak sah', C.expiredBody)); return a; };
  u.get('/jemputan/:token', (req, res) => { const a = inviteFor(req, res); if (a) res.send(A.page('Tetapkan kata laluan', C.inviteBody(a, ''))); });
  u.post('/jemputan/:token', (req, res) => {
    const a = inviteFor(req, res);
    if (!a) return;
    try { C.setPassword(db, a.id, req.body || {}); } catch (e) {
      if (!(e instanceof UserError)) throw e;
      return res.status(400).send(A.page('Tetapkan kata laluan', C.inviteBody(a, A.note({ error: true, text: e.message }))));
    }
    res.set('Set-Cookie', auth.cookie(auth.openSession(db, a.id), prod)).redirect(303, '/admin');
  });
  u.use((req, res, next) => { if (req.admin) return next(); if (req.method === 'GET') return res.send(A.loginPage()); res.redirect(303, '/admin'); });
  u.post('/keluar', (req, res) => { auth.logout(db, req); res.set('Set-Cookie', auth.cookie('', prod)).redirect(303, '/'); });

  // A Koordinator reaches only these; every other organiser page, old or new, is Urus Setia's.
  u.use((req, res, next) => {
    if (req.admin.role === 'urusetia' || /^\/(stesen(\/.*)?|akaun\/kata-laluan)?$/.test(req.path) || (req.method === 'GET' && (req.path === '/akaun' || (req.path === '/pra-daftar.csv' && req.admin.can_list)))) return next();
    res.status(403).send(A.denied(req.admin));
  });

  const SAID = { tandatangan: 'Tandatangan sijil disimpan.', ganjaran: 'Ganjaran disimpan.', buangganjaran: 'Ganjaran dipadam.', bukakaunter: 'Kaunter dibuka.', tutupkaunter: 'Kaunter ditutup.', pautankaunter: 'Pautan ditukar. Beri pautan baharu kepada krew kaunter.', hadiah: 'Hadiah disimpan.', buanghadiah: 'Hadiah dipadam.', undi: 'Keputusan dikemas kini.', laluan: 'Kata laluan ditukar.', keluarkan: 'Akaun dibuang.', senarai: 'Kebenaran senarai pengunjung dikemas kini.', stesen: 'Aktiviti disimpan.', padam: 'Aktiviti dipadam.', bukaimbas: 'Imbasan dibuka.', tutupimbas: 'Imbasan ditutup.', pautan: 'Pautan ditukar. Beri pautan baharu kepada krew.', simpan: 'Disimpan.', siar: 'Pengumuman disiarkan.', turun: 'Pengumuman diturunkan.', tutup: 'Edisi ditutup dan kini di arkib.', gambar: 'Gambar dikemas kini.', buka: 'Pra-Daftar dibuka.', henti: 'Pra-Daftar ditutup.', berita: 'Berita disimpan.', buang: 'Berita dibuang.' };
  const msg = (req) => (Object.hasOwn(SAID, req.query.ok || '') ? { text: SAID[req.query.ok] } : null);
  const dash = (req, res, m = msg(req)) => { const all = editions(); res.send(A.dashboard({ editions: all, announcements: announcements(all.find((e) => e.status === 'active').year), admin: req.admin, msg: m, ...figures(all.find((e) => e.status === 'active').year) })); };
  // Once visitors' details are deleted, their totals stand in for the live figures.
  const figures = (y) => { const passes = D.counts(db, y); return { passes, stations: S.list(db, y).map((s) => ({ ...s, n: passes.stamps[s.id] || 0 })) }; };
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const act = (fn, back) => (req, res) => {
    try { res.redirect(303, fn(req)); } catch (e) {
      if (!(e instanceof UserError)) throw e;
      res.status(400); back(req, res, { error: true, text: e.message });
    }
  };
  u.get('/', (req, res) => dash(req, res));

  const accounts = (req, res, m = msg(req), link) => res.send(A.page('Akaun', C.body({ admin: req.admin, admins: db.prepare('SELECT * FROM admins ORDER BY id').all(), main: auth.norm(env.ADMIN_EMAIL), note: A.note(m), link, values: m?.error ? req.body : {} }), req.admin));
  const inviteLink = (req, res, { name, token }) => accounts(req, res, { text: 'Pautan sudah dibuat.' }, { name, url: `${site}/admin/jemputan/${token}` });
  const other = (req) => { const a = db.prepare('SELECT * FROM admins WHERE id = ?').get(Number(req.params.id) || 0); if (!a || a.id === req.admin.id) throw new UserError('Akaun itu tidak boleh diubah di sini.'); return a; };
  const tryTo = (fn, back) => (req, res) => { try { fn(req, res); } catch (e) { if (!(e instanceof UserError)) throw e; res.status(400); back(req, res, { error: true, text: e.message }); } };
  u.get('/akaun', (req, res) => accounts(req, res));
  u.post('/akaun/kata-laluan', tryTo((req, res) => {
    if (!auth.verifyPassword(req.body.current, db.prepare('SELECT password_hash FROM admins WHERE id = ?').get(req.admin.id).password_hash)) throw new UserError('Kata laluan sekarang tidak betul.');
    C.setPassword(db, req.admin.id, req.body);
    res.set('Set-Cookie', auth.cookie(auth.openSession(db, req.admin.id), prod)).redirect(303, '/admin/akaun?ok=laluan');
  }, accounts));
  u.post('/akaun', tryTo((req, res) => inviteLink(req, res, C.add(db, req.body, clock())), accounts));
  u.post('/akaun/:id/pautan', tryTo((req, res) => { const a = other(req); inviteLink(req, res, { name: a.name, token: C.invite(db, a.id, clock()) }); }, accounts));
  u.post('/akaun/:id/senarai', act((req) => {
    const a = other(req);
    if (a.role !== 'koordinator') throw new UserError('Urus Setia memang boleh melihat senarai pengunjung.');
    db.prepare('UPDATE admins SET can_list = ? WHERE id = ?').run(req.body.list === '1' ? 1 : 0, a.id);
    return '/admin/akaun?ok=senarai';
  }, accounts));
  u.post('/akaun/:id/buang', act((req) => {
    const a = other(req);
    if (a.email === auth.norm(env.ADMIN_EMAIL)) throw new UserError('Akaun utama tidak boleh dibuang.');
    db.prepare('DELETE FROM admins WHERE id = ?').run(a.id);
    return '/admin/akaun?ok=keluarkan';
  }, accounts));

  const eventDays = () => Math.max(V.dayCount(activeEdition().data), 2);
  const stationList = (req, res, m = msg(req)) => { const y = activeEdition().year; res.send(A.page('Aktiviti dan stesen', S.listBody({ stations: S.list(db, y), days: eventDays(), year: y, note: A.note(m), values: m?.error ? req.body : null }), req.admin)); };
  const stationPage = (req, res, m = msg(req)) => res.send(A.page(req.station.name_ms, S.stationBody({ s: req.station, days: eventDays(), site, note: A.note(m), values: m?.error && req.body?.name_ms !== undefined ? req.body : null }), req.admin));
  u.param('station', (req, res, next, id) => { const s = S.get(db, id); req.station = s?.year === activeEdition().year ? s : null; next(req.station ? undefined : 'route'); });
  u.get('/stesen', (req, res) => stationList(req, res));
  u.post('/stesen', act((req) => `/admin/stesen/${S.save(db, activeEdition().year, eventDays(), req.body)}?ok=stesen`, stationList));
  u.get('/stesen/:station', (req, res) => stationPage(req, res));
  u.post('/stesen/:station', act((req) => `/admin/stesen/${S.save(db, req.station.year, eventDays(), req.body, req.station.id)}?ok=stesen`, stationPage));
  u.post('/stesen/:station/imbas', (req, res) => { const on = req.body?.scan === '1' ? 1 : 0; db.prepare('UPDATE stations SET scan = ? WHERE id = ?').run(on, req.station.id); res.redirect(303, `/admin/stesen/${req.station.id}?ok=${on ? 'bukaimbas' : 'tutupimbas'}`); });
  u.post('/stesen/:station/pautan', (req, res) => { db.prepare('UPDATE stations SET key = ? WHERE id = ?').run(S.newKey(), req.station.id); res.redirect(303, `/admin/stesen/${req.station.id}?ok=pautan`); });
  u.post('/stesen/:station/padam', act((req) => {
    if (req.station.n) throw new UserError('Aktiviti ini sudah ada cop, jadi ia tidak boleh dipadam.');
    db.prepare('DELETE FROM stations WHERE id = ?').run(req.station.id);
    return '/admin/stesen?ok=padam';
  }, stationPage));

  // Rewards, Urus Setia only
  const rewardList = (req, res, m = msg(req)) => {
    const a = activeEdition(), e = (/^\d{4}$/.test(req.query.tahun || '') && edition(req.query.tahun)) || a;
    res.send(A.page('Ganjaran', G.body(db, { year: e.year, active: e.year === a.year, site, stations: S.list(db, e.year).filter((s) => s.show).length, note: A.note(m), values: m?.error && !req.reward && req.body?.kind ? req.body : null }), req.admin));
  };
  u.param('reward', (req, res, next, id) => { const r = G.get(db, id); req.reward = r?.year === activeEdition().year ? r : null; next(req.reward ? undefined : 'route'); });
  u.get('/ganjaran', (req, res) => rewardList(req, res));
  u.post('/ganjaran', act((req) => { G.save(db, activeEdition().year, req.body); return '/admin/ganjaran?ok=ganjaran'; }, rewardList));
  u.post('/ganjaran/cadangan', act(() => { const y = activeEdition().year; if (!G.list(db, y).length) tx(db, () => { for (const r of G.STARTER) G.save(db, y, r); }); return '/admin/ganjaran?ok=ganjaran'; }, rewardList));
  u.post('/ganjaran/kaunter', (req, res) => { const on = req.body?.open === '1' ? 1 : 0; db.prepare('UPDATE counters SET "open" = ? WHERE year = ?').run(on, activeEdition().year); res.redirect(303, `/admin/ganjaran?ok=${on ? 'bukakaunter' : 'tutupkaunter'}`); });
  u.post('/ganjaran/pautan', (req, res) => { G.setKey(db, activeEdition().year); res.redirect(303, '/admin/ganjaran?ok=pautankaunter'); });
  u.get('/ganjaran/sijil', (req, res) => res.send(G.sample(db, activeEdition().year, clock(), req.query.no)));
  u.get('/ganjaran/sijil/:who', (req, res, next) => { const i = G.signImage(db, activeEdition().year, req.params.who); if (!i) return next(); res.type(i.ext).send(Buffer.from(i.img)); });
  const signUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 3 } }).single('img');
  u.post('/ganjaran/tandatangan/:who', (req, res, next) => signUpload(req, res, (err) => {
    if (err instanceof multer.MulterError) { res.status(400); return rewardList(req, res, { error: true, text: 'Pilih satu gambar bawah 2 MB.' }); }
    next(err);
  }), act((req) => {
    const ext = req.file && TYPES.find(([, ok]) => ok(req.file.buffer))?.[0];
    if (req.file && !ext) throw new UserError('Pilih gambar PNG, JPG atau WebP.');
    G.saveSign(db, activeEdition().year, req.params.who, req.body?.name, req.file && { ext, buffer: req.file.buffer });
    return '/admin/ganjaran?ok=tandatangan';
  }, rewardList));
  u.post('/ganjaran/:reward', act((req) => { G.save(db, req.reward.year, req.body, req.reward); return '/admin/ganjaran?ok=ganjaran'; }, rewardList));
  u.post('/ganjaran/:reward/padam', act((req) => {
    if (req.reward.n) throw new UserError('Ganjaran ini sudah diberi, jadi ia tidak boleh dipadam.');
    db.prepare('DELETE FROM rewards WHERE id = ?').run(req.reward.id);
    return '/admin/ganjaran?ok=buangganjaran';
  }, rewardList));

  // Lucky draw, Urus Setia only. Winners are drawn for the active edition; past results stay readable.
  const drawList = (req, res, m = msg(req)) => {
    const a = activeEdition(), e = (/^\d{4}$/.test(req.query.tahun || '') && edition(req.query.tahun)) || a;
    res.send(A.page('Cabutan bertuah', L.body(db, { year: e.year, active: e.year === a.year, note: A.note(m), values: m?.error && !req.prize && req.body?.name_ms !== undefined ? req.body : null }), req.admin));
  };
  const drawScreen = (req, res, m) => res.send(L.idle({ prize: req.prize, year: req.prize.year, from: L.pool(db, req.prize.year, req.prize.min_stamps), error: m?.text }));
  u.param('prize', (req, res, next, id) => { const p = L.get(db, id); req.prize = p?.year === activeEdition().year ? p : null; next(req.prize ? undefined : 'route'); });
  u.param('draw', (req, res, next, id) => { const d = L.drawOf(db, id); req.draw = d?.year === activeEdition().year && d.pass_id ? d : null; next(req.draw ? undefined : 'route'); });
  u.get('/cabutan', (req, res) => drawList(req, res));
  u.post('/cabutan', act((req) => { L.save(db, activeEdition().year, req.body); return '/admin/cabutan?ok=hadiah'; }, drawList));
  u.get('/cabutan/cuba', (req, res) => res.send(L.practice(activeEdition().year, req.query.roll === '1')));
  u.get('/cabutan/hadiah/:prize', (req, res) => {
    const open = L.waiting(db, req.prize);
    if (open) return res.redirect(303, `/admin/cabutan/undi/${open}`);
    if (req.prize.won >= req.prize.qty) return res.redirect(303, '/admin/cabutan');
    drawScreen(req, res);
  });
  u.post('/cabutan/hadiah/:prize', act((req) => { L.save(db, req.prize.year, req.body, req.prize); return '/admin/cabutan?ok=hadiah'; }, drawList));
  u.post('/cabutan/hadiah/:prize/padam', act((req) => {
    if (req.prize.drawn) throw new UserError('Hadiah ini sudah dicabut, jadi ia tidak boleh dipadam.');
    db.prepare('DELETE FROM prizes WHERE id = ?').run(req.prize.id);
    return '/admin/cabutan?ok=buanghadiah';
  }, drawList));
  u.post('/cabutan/hadiah/:prize/cabut', act((req) => `/admin/cabutan/undi/${L.draw(db, req.prize, req.admin.name, new Date(clock()).toISOString())}?roll=1`, drawScreen));
  u.get('/cabutan/undi/:draw', (req, res) => res.send(L.resultPage(db, req.draw, req.query.roll === '1' && req.draw.status === 'baru')));
  u.post('/cabutan/undi/:draw', act((req) => {
    L.decide(db, req.draw, req.body.status);
    if (req.body.dari === 'senarai') return '/admin/cabutan?ok=undi';
    return req.body.status === 'sah' ? `/admin/cabutan/undi/${req.draw.id}` : `/admin/cabutan/hadiah/${req.draw.prize_id}`;
  }, drawList));

  u.post('/pengumuman', act((req) => {
    const ms = str(req.body.ms, 160), y = db.prepare("SELECT year FROM editions WHERE status = 'active'").get().year;
    if (!ms) throw new UserError('Sila isi mesej BM.');
    db.prepare('INSERT INTO announcements (year, ms, en) VALUES (?,?,?)').run(y, ms, str(req.body.en, 160));
    return '/admin?ok=siar';
  }, dash));
  u.post('/pengumuman/:id/padam', (req, res) => { db.prepare('DELETE FROM announcements WHERE id = ?').run(Number(req.params.id) || 0); res.redirect(303, '/admin?ok=turun'); });
  u.post('/pra-daftar', (req, res) => {
    const a = activeEdition(), open = req.body?.open === '1';
    save(a.year, { ...a.data, prereg: open });
    res.redirect(303, `/admin?ok=${open ? 'buka' : 'henti'}`);
  });
  u.get('/pra-daftar.csv', (req, res) => {
    const y = /^\d{4}$/.test(req.query.tahun || '') ? Number(req.query.tahun) : activeEdition().year;
    res.attachment(`akses-hbn-${y}.csv`).type('text/csv').send(K.csv(db.prepare('SELECT * FROM passes WHERE year = ? ORDER BY id').all(y), db.piiKey, malaysiaNow(clock()).date));
  });
  u.post('/tutup', act((req) => {
    const a = row(db.prepare("SELECT * FROM editions WHERE status = 'active'").get());
    if (str(req.body.confirm, 10) !== String(a.year)) throw new UserError(`Edisi tidak ditutup. Taip ${a.year} untuk mengesahkan.`);
    if (!a.data.start) throw new UserError('Edisi tidak ditutup. Tetapkan tarikh acara dahulu.');
    if (V.stageOf(a.data, malaysiaNow(clock())) !== 'after') throw new UserError('Edisi tidak ditutup. Acara belum tamat.');
    tx(db, () => {
      delete a.data.register; delete a.data.prereg;
      db.prepare("UPDATE editions SET status = 'archived', data = ?, edited = 1, closed_at = ? WHERE year = ?").run(JSON.stringify(a.data), new Date(clock()).toISOString(), a.year);
      db.prepare('DELETE FROM announcements WHERE year = ?').run(a.year);
      db.prepare("INSERT INTO editions (year, status, data, edited) VALUES (?, 'active', ?, 1)").run(a.year + 1, JSON.stringify(BLANK));
    });
    return '/admin?ok=tutup';
  }, dash));

  const newsScreen = (req, res, m = msg(req)) => res.send(A.newsScreen({ news: news(), admin: req.admin, msg: m, values: m?.error ? req.body : null }));
  u.get('/berita', (req, res) => newsScreen(req, res));
  u.post('/berita', act((req) => {
    const b = req.body, id = Number(b.id) || 0, url = str(b.url, 600), date = str(b.date, 10), title = str(b.ms, 160), source = str(b.source, 80);
    if (b.del) { db.prepare('DELETE FROM news WHERE id = ? AND seed IS NULL').run(id); db.prepare('UPDATE news SET hidden = 1, edited = 1 WHERE id = ?').run(id); return '/admin/berita?ok=buang'; }
    if (!title || !source) throw new UserError('Sila isi tajuk dan sumber.');
    if (new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date) throw new UserError('Tarikh tidak sah.');
    if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) throw new UserError('Pautan mesti bermula dengan https://');
    const v = [date, source, url, title, str(b.en, 160), str(b.sum_ms, 400), str(b.sum_en, 400)];
    if (id) db.prepare('UPDATE news SET date = ?, source = ?, url = ?, title_ms = ?, title_en = ?, sum_ms = ?, sum_en = ?, edited = 1 WHERE id = ?').run(...v, id);
    else db.prepare('INSERT INTO news (date, source, url, title_ms, title_en, sum_ms, sum_en) VALUES (?,?,?,?,?,?,?)').run(...v);
    return '/admin/berita?ok=berita';
  }, newsScreen));

  u.param('year', (req, res, next, y) => { req.edition = /^\d{4}$/.test(y) ? edition(y) : null; next(req.edition ? undefined : 'route'); });
  const edit = (req, res, m = msg(req)) => res.send(A.editPage({ edition: req.edition, admin: req.admin, msg: m, passes: D.counts(db, req.edition.year) }));
  u.get('/:year', (req, res) => edit(req, res));
  u.post('/:year/butiran', act((req) => {
    const { edition: e, body: b } = req, d = e.data, iso = (v) => { const s = str(v, 10); if (s && (!/^\d{4}-\d\d-\d\d$/.test(s) || new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) !== s)) throw new UserError('Tarikh tidak sah.'); return s; };
    const start = iso(b.start), end = iso(b.end) || start;
    if (end && !start) throw new UserError('Sila isi tarikh mula.');
    if (end < start) throw new UserError('Tarikh tamat mesti selepas tarikh mula.');
    if (start && Number(start.slice(0, 4)) !== e.year) throw new UserError(`Tarikh mesti dalam tahun ${e.year}.`);
    if (V.dayCount({ start, end }) > 14) throw new UserError('Acara tidak boleh melebihi 14 hari.');
    // A wrong date here must never set off the 120-day deletion.
    if (start && D.lastDay({ start, end }) < malaysiaNow(clock()).date && D.lastDay(d) !== D.lastDay({ start, end }) && db.prepare('SELECT 1 FROM passes WHERE year = ? LIMIT 1').get(e.year)) throw new UserError(`Semak tarikh. Tarikh ini sudah melebihi ${D.KEEP_DAYS} hari, jadi maklumat pengunjung akan dipadam.`);
    const register = str(b.register, 500);
    if (register && !/^https:\/\//i.test(register)) throw new UserError('Pautan pendaftaran mesti bermula dengan https://');
    Object.assign(d, { start, end, venue: str(b.venue, 140), theme: str(b.theme, 100), intro: [str(b.intro_ms, 600), str(b.intro_en, 600)] });
    if (e.status === 'active') d.register = register;
    save(e.year, d);
    return `/admin/${e.year}?ok=simpan`;
  }, edit));
  u.post('/:year/atur-cara', act((req) => {
    const { edition: e, body: b } = req, list = e.data.programme, i = b.i === '' || b.i === undefined ? -1 : Number(b.i);
    if (i !== -1 && !list[i]) throw new UserError('Acara itu tidak ditemui. Muat semula halaman.');
    if (b.del) { if (i >= 0) list.splice(i, 1); } else {
      const day = Number(b.day), ms = str(b.ms, 140);
      if (!Number.isInteger(day) || day < 1 || day > Math.max(V.dayCount(e.data), 2)) throw new UserError('Hari tidak sah.');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time || '')) throw new UserError('Masa tidak sah.');
      if (!ms) throw new UserError('Sila isi nama acara.');
      const item = [day, b.time, [ms, str(b.en, 140)], str(b.place, 100)];
      if (i >= 0) list[i] = item; else list.push(item);
      list.sort((x, y) => x[0] - y[0] || x[1].localeCompare(y[1]));
    }
    save(e.year, e.data);
    return `/admin/${e.year}?ok=simpan`;
  }, edit));

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 20, fields: 5 } }).array('photos', 20);
  u.post('/:year/gambar', (req, res, next) => upload(req, res, (err) => {
    if (err instanceof multer.MulterError) { res.status(400); return edit(req, res, { error: true, text: err.code === 'LIMIT_FILE_SIZE' ? 'Setiap gambar mesti bawah 8 MB.' : 'Pilih paling banyak 20 gambar sekali.' }); }
    next(err);
  }), act((req) => {
    const files = (req.files || []).map((f) => ({ f, ext: TYPES.find(([, ok]) => ok(f.buffer))?.[0] })), credit = str(req.body.credit, 80);
    if (!files.length || files.some((x) => !x.ext)) throw new UserError('Pilih gambar JPG, PNG atau WebP.');
    if (!credit) throw new UserError('Sila isi kredit gambar.');
    // Read again: another organiser may have saved while the photos were uploading.
    const e = edition(req.edition.year);
    for (const { f, ext } of files) {
      const name = `${e.year}-${crypto.randomBytes(9).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(uploadDir, name), f.buffer);
      e.data.photos.push({ src: `/gambar/${name}`, credit });
    }
    save(e.year, e.data);
    return `/admin/${e.year}?ok=gambar`;
  }, edit));
  u.post('/:year/gambar/ubah', act((req) => {
    const { edition: e, body: b } = req, list = e.data.photos, i = list.findIndex((p) => p.src === b.src);
    if (i < 0) throw new UserError('Gambar itu tidak ditemui.');
    const [p] = list.splice(i, 1);
    if (b.act === 'cover') list.unshift(p);
    save(e.year, e.data);
    if (b.act !== 'cover' && /^\/gambar\/[\w-]+\.\w+$/.test(p.src)) fs.rmSync(path.join(uploadDir, path.basename(p.src)), { force: true });
    return `/admin/${e.year}?ok=gambar`;
  }, edit));
  app.use('/admin', u);
  // The organiser screen was at /urus until 28 Dec 2026.
  app.get(/^\/urus(\/.*)?$/, (req, res) => res.redirect(301, req.originalUrl.replace(/^\/urus/i, '/admin')));

  app.use((req, res) => {
    const en = /^\/en(\/|$)/.test(req.path), lang = en ? 'en' : 'ms';
    res.status(404); show(lang, req, res, { path: '/', title: en ? 'Page not found' : 'Halaman tidak ditemui', body: V.message(en ? 'Page not found' : 'Halaman tidak ditemui', en ? 'Try the home page or the archive.' : 'Cuba laman utama atau arkib.') });
  });
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    const code = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (code === 500) console.error('[hbn]', err);
    res.status(code).type('text').send('Maaf, ada masalah. Sila cuba lagi.');
  });
  return app;
}

module.exports = { createApp, malaysiaNow };

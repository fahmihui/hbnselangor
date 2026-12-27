// Organiser accounts: Urus Setia (everything) and Koordinator (activities, stations, totals).
const crypto = require('node:crypto');
const { UserError } = require('./errors');
const auth = require('./auth');
const { esc } = require('./views');

const ROLES = { koordinator: 'Koordinator', urusetia: 'Urus Setia' };
const DAYS = 7;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

// Only the hash is kept, so the link can be shown once and never again.
function invite(db, id, now) {
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('UPDATE admins SET invite_hash = ?, invite_until = ? WHERE id = ?').run(sha(token), new Date(now + DAYS * 864e5).toISOString(), id);
  return token;
}
const invited = (db, token, now) => db.prepare('SELECT * FROM admins WHERE invite_hash = ? AND invite_until > ?').get(sha(token), new Date(now).toISOString());

function add(db, b, now) {
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), org = String(b.org ?? '').trim().slice(0, 80), email = auth.norm(b.email);
  if (name.length < 3) throw new UserError('Sila isi nama penuh.');
  if (email.length > 120 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(email)) throw new UserError('Alamat e-mel tidak sah.');
  if (!Object.hasOwn(ROLES, b.role || '')) throw new UserError('Sila pilih peranan.');
  if (db.prepare('SELECT 1 FROM admins WHERE email = ?').get(email)) throw new UserError('E-mel ini sudah ada akaun.');
  const id = Number(db.prepare("INSERT INTO admins (name, email, org, role, can_list, password_hash) VALUES (?,?,?,?,?,'')").run(name, email, org, b.role, b.role === 'koordinator' && b.list === '1' ? 1 : 0).lastInsertRowid);
  return { name, token: invite(db, id, now) };
}
function setPassword(db, id, b) {
  const pw = String(b.password ?? '');
  if (pw.length < 10) throw new UserError('Kata laluan mesti sekurang-kurangnya 10 aksara.');
  if (pw.length > 200) throw new UserError('Kata laluan terlalu panjang.');
  if (pw !== b.again) throw new UserError('Kedua-dua kata laluan tidak sama.');
  db.prepare('UPDATE admins SET password_hash = ?, invite_hash = NULL, invite_until = NULL WHERE id = ?').run(auth.hashPassword(pw), id);
  db.prepare('DELETE FROM sessions WHERE admin_id = ?').run(id);
}

const pw = (label, name, auto) => `<label>${label}<input name="${name}" type="password" required ${name === 'current' ? '' : 'minlength="10" '}maxlength="200" autocomplete="${auto}"></label>`;
const two = `${pw('Kata laluan baharu (sekurang-kurangnya 10 aksara)', 'password', 'new-password')}${pw('Ulang kata laluan baharu', 'again', 'new-password')}`;
const inviteBody = (a, note) => `<section class="sec nar"><h1>Selamat datang</h1><p class="lead">${esc(a.name)}, tetapkan kata laluan untuk akaun ${ROLES[a.role]} HBN Selangor anda.</p>${note}<form method="post"><label>E-mel<input type="email" value="${esc(a.email)}" readonly autocomplete="username"></label>${two}<button class="btn wide">Simpan dan log masuk</button></form></section>`;
const expiredBody = '<section class="sec nar"><h1>Pautan tidak sah</h1><p class="lead">Pautan ini sudah digunakan atau tamat tempoh. Minta pautan baharu daripada Urus Setia.</p><p><a class="btn n" href="/admin">Log masuk</a></p></section>';

function body({ admin, admins, main, note, link, values = {} }) {
  const own = `<section class="sec"><h2>Tukar kata laluan saya</h2><form method="post" action="/admin/akaun/kata-laluan"><input type="hidden" autocomplete="username" value="${esc(admin.email)}">${pw('Kata laluan sekarang', 'current', 'current-password')}${two}<button class="btn n">Tukar kata laluan</button></form></section>`;
  const head = `<section class="sec"><a href="/admin"><b>Kembali</b></a><h1>${admin.role === 'urusetia' ? 'Akaun' : 'Akaun saya'}</h1>${note}`;
  if (admin.role !== 'urusetia') return `${head}<p class="lead">${esc(admin.name)}, ${ROLES[admin.role]}</p></section>${own}`;
  return `${head}${link ? `<div class="box"><h2>Pautan untuk ${esc(link.name)}</h2><p>Hantar pautan ini kepada orang itu sahaja. Ia dipaparkan sekali, boleh digunakan sekali, dan tamat dalam ${DAYS} hari.</p><p class="url">${esc(link.url)}</p><a class="btn n" rel="noreferrer" href="https://wa.me/?text=${encodeURIComponent(`Tetapkan kata laluan akaun HBN Selangor anda: ${link.url}`)}">Hantar melalui WhatsApp</a></div>` : ''}
<ul class="rows">${admins.map((a) => `<li><span><b>${esc(a.name)}</b><br>${ROLES[a.role]}${a.org ? `, ${esc(a.org)}` : ''}<br><span class="mut">${esc(a.email)}${a.password_hash ? '' : ', belum tetapkan kata laluan'}${a.role === 'koordinator' ? `<br>Senarai pengunjung: ${a.can_list ? 'dibenarkan' : 'tidak dibenarkan'}` : ''}</span></span>${a.id === admin.id ? '<span class="mut">Anda</span>' : `<span class="row"><form method="post" action="/admin/akaun/${a.id}/pautan"><button class="lk2">Pautan baharu</button></form>${a.role === 'koordinator' ? `<form method="post" action="/admin/akaun/${a.id}/senarai"><button class="lk2" name="list" value="${a.can_list ? 0 : 1}">${a.can_list ? 'Tarik balik senarai' : 'Benarkan senarai'}</button></form>` : ''}${a.email === main ? '' : `<form method="post" action="/admin/akaun/${a.id}/buang"><button class="lk2">Buang</button></form>`}</span>`}</li>`).join('')}</ul></section>
<section class="sec"><h2>Tambah orang</h2><form method="post" action="/admin/akaun"><label>Nama penuh<input name="name" required minlength="3" maxlength="80" value="${esc(values.name)}"></label><label>E-mel<input name="email" type="email" required maxlength="120" value="${esc(values.email)}"></label><label>Jabatan atau persatuan (pilihan)<input name="org" maxlength="80" value="${esc(values.org)}" placeholder="Contoh: Jabatan Belia, MBS"></label>
<fieldset><legend>Peranan</legend><div class="opts rl"><label><input type="radio" name="role" value="koordinator"${values.role === 'urusetia' ? '' : ' checked'}><span><b>Koordinator</b><br>Tambah aktiviti, beri pautan krew dan lihat jumlah pengunjung. E-mel dan telefon hanya jika anda benarkan di bawah.</span></label><label><input type="radio" name="role" value="urusetia"${values.role === 'urusetia' ? ' checked' : ''}><span><b>Urus Setia</b><br>Semua akses, termasuk senarai pengunjung dan akaun.</span></label></div></fieldset><label class="chk"><input type="checkbox" name="list" value="1"${values.list ? ' checked' : ''}><span><b>Koordinator ini boleh muat turun senarai pengunjung</b><br>Senarai ada nama, e-mel, telefon dan 4 digit akhir kad pengenalan. Benarkan untuk MBS atau JBSN sahaja.</span></label><button class="btn">Tambah dan buat pautan</button></form><p class="mut note">Krew stesen tidak perlukan akaun. Beri mereka pautan krew di <a href="/admin/stesen">Aktiviti dan stesen</a>.</p></section>${own}`;
}

module.exports = { ROLES, add, invite, invited, setPassword, inviteBody, expiredBody, body };

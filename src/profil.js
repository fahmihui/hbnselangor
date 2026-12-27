// Akses HBN profile, filled in after pre-registration: identity number, and the age and gender it gives.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const V = require('./views');
const { UserError } = require('./errors');
const { esc } = V;
const { KEEP_DAYS, OFFICE } = require('./simpan');

// The person's list, in their order. "Bukan Warganegara" has no Malaysian IC, so that choice asks for a passport instead.
const ETHNIC = [['melayu', ['Melayu', 'Malay']], ['cina', ['Cina', 'Chinese']], ['india', ['India', 'Indian']], ['bumi-sabah', ['Bumiputera Sabah', 'Bumiputera Sabah']], ['bumi-sarawak', ['Bumiputera Sarawak', 'Bumiputera Sarawak']], ['orang-asli', ['Orang Asli', 'Orang Asli']], ['lain', ['Lain-Lain', 'Others']], ['intl', ['Bukan Warganegara', 'Non-Malaysian']]];
const GENDERS = [['L', ['Lelaki', 'Male']], ['P', ['Perempuan', 'Female']]];
// Each key is a drawing in public/avatar; the text is what a screen reader says.
const AVATARS = [['helang', ['Rambut pendek', 'Short hair']], ['bintang', ['Songkok dan cermin mata', 'Songkok and glasses']], ['kompas', ['Tudung merah', 'Red headscarf']], ['songkok', ['Songkok', 'Songkok']], ['daun', ['Tudung hijau', 'Green headscarf']], ['buku', ['Rambut belah tepi dan cermin mata', 'Side parting and glasses']], ['mentari', ['Rambut panjang', 'Long hair']], ['tanjak', ['Tanjak', 'Tanjak']], ['penjelajah', ['Topi penjelajah', 'Explorer hat']], ['layar', ['Tudung biru dan cermin mata', 'Blue headscarf and glasses']], ['kilat', ['Rambut pacak dan cermin mata', 'Spiky hair and glasses']], ['melati', ['Rambut panjang dan bunga', 'Long hair and flowers']], ['rentak', ['Fon kepala', 'Headphones']], ['rimba', ['Ikat kepala', 'Headband']], ['manik', ['Lilit kepala manik', 'Beaded headband']], ['topi', ['Topi merah', 'Red cap']], ['bunga', ['Tudung kuning', 'Yellow headscarf']], ['guntur', ['Janggut', 'Beard']], ['ilmu', ['Rambut pendek dan cermin mata', 'Short hair and glasses']], ['ombak', ['Sanggul dan cermin mata', 'Hair bun and glasses']]];
const label = (list, k, lang = 'ms') => { const x = list.find(([key]) => key === k); return x ? V.pick(x[1], lang) : ''; };

// ---- Identity numbers are encrypted at rest. The key sits next to the database, outside the deploy
// folder; losing it means the numbers can no longer be read, so back up both files together.
function loadKey(dbFile) {
  if (dbFile === ':memory:') return crypto.randomBytes(32);
  const file = path.join(path.dirname(dbFile), 'pii.key');
  try { fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error(`${file} is damaged. Restore it from a backup.`);
  return key;
}
const sub = (key, use) => crypto.createHmac('sha256', key).update(use).digest();
function seal(key, text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', sub(key, 'enc'), iv), body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function unseal(key, sealed) {
  const b = Buffer.from(sealed, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', sub(key, 'enc'), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
const fingerprint = (key, id) => crypto.createHmac('sha256', sub(key, 'dup')).update(id).digest('hex');

// ---- Reading an IC number. today is YYYY-MM-DD in Malaysia.
const realDate = (iso) => /^\d{4}-\d\d-\d\d$/.test(iso) && new Date(`${iso}T00:00:00Z`).toJSON()?.slice(0, 10) === iso;
function readIc(v, today) {
  const n = String(v ?? '').replace(/[\s-]/g, '');
  if (!/^\d{12}$/.test(n)) return null;
  const born = (century) => `${century}${n.slice(0, 2)}-${n.slice(2, 4)}-${n.slice(4, 6)}`;
  const dob = [born('20'), born('19')].find((d) => realDate(d) && d <= today);
  return dob ? { id: n, dob, gender: Number(n[11]) % 2 ? 'L' : 'P' } : null; // odd last digit is male
}
const ageOn = (dob, today) => Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - (today.slice(5) < dob.slice(5) ? 1 : 0);
const groupOf = (age) => (age < 15 ? 'u15' : age < 18 ? '15-17' : age < 25 ? '18-24' : age < 31 ? '25-30' : '31+');

const done = (pass) => Boolean(pass.profile_at);
function open(key, pass) {
  const [id, dob] = unseal(key, pass.id_enc).split('|');
  return { id, dob, last4: id.slice(-4) };
}

function save(db, pass, b, { en, today }) {
  const bad = (ms, eng) => { throw new UserError(en ? eng : ms); };
  if (!AVATARS.some(([k]) => k === b.avatar)) bad('Sila pilih avatar.', 'Please choose an avatar.');
  if (!ETHNIC.some(([k]) => k === b.ethnic)) bad('Sila pilih etnik.', 'Please choose your ethnicity.');
  const intl = b.ethnic === 'intl', old = done(pass) && (pass.ethnic === 'intl') === intl ? open(db.piiKey, pass) : null;
  let p;
  if (intl) {
    const id = String(b.passport ?? '').toUpperCase().replace(/[\s-]/g, '') || old?.id || '';
    if (!/^[A-Z0-9]{5,20}$/.test(id)) bad('Nombor pasport tidak sah.', 'That passport number is not valid.');
    if (!realDate(b.dob || '') || b.dob > today || ageOn(b.dob, today) > 120) bad('Tarikh lahir tidak sah.', 'That date of birth is not valid.');
    if (!GENDERS.some(([k]) => k === b.gender)) bad('Sila pilih jantina.', 'Please choose a gender.');
    p = { id, dob: b.dob, gender: b.gender };
  } else {
    p = readIc(String(b.ic ?? '').trim() || old?.id, today);
    if (!p) bad('Nombor kad pengenalan tidak sah. Isi 12 digit, contoh: 991231-10-1234.', 'That IC number is not valid. Enter all 12 digits, for example 991231-10-1234.');
  }
  if (b.agree !== '1') bad('Sila tandakan persetujuan untuk menyimpan profil.', 'Please tick the consent box to save your profile.');
  try {
    db.prepare("UPDATE passes SET id_enc = ?, id_hash = ?, age = ?, gender = ?, ethnic = ?, avatar = ?, profile_at = datetime('now') WHERE id = ?")
      .run(seal(db.piiKey, `${p.id}|${p.dob}`), fingerprint(db.piiKey, `${intl ? 'P' : 'IC'}:${p.id}`), groupOf(ageOn(p.dob, today)), p.gender, b.ethnic, b.avatar, pass.id);
  } catch (e) {
    if (!/UNIQUE/.test(e.message)) throw e;
    bad('Nombor ini sudah didaftarkan untuk edisi ini. Buka pasport yang asal, atau hubungi urus setia.', 'This number is already registered for this edition. Open the original passport, or contact the organisers.');
  }
}

// What the visitor sees about themselves: never the full number, because the page opens with a link.
function summary(key, pass, lang, today) {
  const en = lang === 'en', o = open(key, pass), intl = pass.ethnic === 'intl';
  return [[intl ? (en ? 'Passport' : 'Pasport') : (en ? 'IC number' : 'No. Kad Pengenalan'), `•••• ${o.last4}`], [en ? 'Age' : 'Umur', en ? `${ageOn(o.dob, today)} years` : `${ageOn(o.dob, today)} tahun`], [en ? 'Gender' : 'Jantina', label(GENDERS, pass.gender, lang)], [en ? 'Ethnicity' : 'Etnik', label(ETHNIC, pass.ethnic, lang)]];
}

function page({ lang, pass, values, error, today, key }) {
  const en = lang === 'en', base = `${en ? '/en' : ''}/akses/p/${pass.token}`, ready = done(pass), old = ready ? open(key, pass) : null, intl = pass.ethnic === 'intl';
  const v = values || (ready ? { avatar: pass.avatar, ethnic: pass.ethnic, dob: intl ? old.dob : '', gender: intl ? pass.gender : '' } : {});
  const kept = (yes) => (yes ? (en ? ` <span class="mut">Leave empty to keep the number ending ${esc(old.last4)}</span>` : ` <span class="mut">Biarkan kosong untuk kekalkan nombor yang berakhir ${esc(old.last4)}</span>`) : '');
  const radio = (name, list, cur) => list.map(([k, t]) => `<label><input type="radio" name="${name}" value="${k}"${name === 'ethnic' ? ' required' : ''}${cur === k ? ' checked' : ''}><span>${esc(V.pick(t, lang))}</span></label>`).join('');
  return `<section class="sec"><div class="in passw"><form method="post" action="${base}/profil" class="prf"><h1>${en ? 'Update your profile' : 'Kemaskini profil'}</h1><p class="lead">${ready ? esc(pass.name) : (en ? `One last step, ${esc(pass.name)}. Your QR code appears once this is done.` : `Satu langkah lagi, ${esc(pass.name)}. Kod QR anda keluar selepas profil ini lengkap.`)}</p>${error ? `<p class="msg er" role="alert">${esc(error)}</p>` : ''}
<fieldset><legend>${en ? 'Choose your avatar' : 'Pilih avatar anda'}</legend><div class="avs">${AVATARS.map(([k, t]) => `<label><input type="radio" name="avatar" value="${k}" required${v.avatar === k ? ' checked' : ''}><img src="/avatar/${k}.svg" alt="${esc(V.pick(t, lang))}" width="80" height="80"></label>`).join('')}</div></fieldset>
<fieldset><legend>${en ? 'Ethnicity' : 'Etnik'}</legend><div class="opts">${radio('ethnic', ETHNIC, v.ethnic)}</div></fieldset>
<div class="loc"><label>${en ? 'IC number (MyKad or MyKid)' : 'No. Kad Pengenalan (MyKad atau MyKid)'}${kept(ready && !intl)}<input name="ic" inputmode="numeric" maxlength="16" autocomplete="off" placeholder="991231-10-1234" value="${esc(v.ic || '')}"></label><p class="mut hint">${en ? 'Your age and gender are worked out from this number.' : 'Umur dan jantina dijana daripada nombor ini.'}</p></div>
<div class="for"><label>${en ? 'Passport number' : 'Nombor pasport'}${kept(ready && intl)}<input name="passport" maxlength="24" autocomplete="off" value="${esc(v.passport || '')}"></label><label>${en ? 'Date of birth' : 'Tarikh lahir'}<input name="dob" type="date" max="${today}" value="${esc(v.dob || '')}"></label><fieldset><legend>${en ? 'Gender' : 'Jantina'}</legend><div class="opts">${radio('gender', GENDERS, v.gender)}</div></fieldset></div>
<label class="chk"><input type="checkbox" name="agree" value="1" required><span>${en ? 'I agree that MBS may keep these details and share them with JBSN to confirm my registration, count HBN Selangor visitors and run the lucky draw. If the visitor is under 18, I am their parent or guardian, or have their permission.' : 'Saya bersetuju MBS menyimpan maklumat ini dan berkongsi dengan JBSN untuk mengesahkan pendaftaran, statistik pengunjung dan cabutan bertuah HBN Selangor. Jika pengunjung berumur bawah 18 tahun, saya ialah ibu bapa atau penjaganya, atau sudah mendapat kebenaran mereka.'}</span></label>
<button class="btn wide">${en ? 'Save profile' : 'Simpan profil'}</button></form>
<div class="side"><div class="box"><h2>${en ? 'How your number is kept' : 'Cara nombor anda disimpan'}</h2><p>${en ? `It is stored encrypted. Your passport page and the organisers’ list show only the last 4 digits. It is deleted with your registration, or ${KEEP_DAYS} days after the event.` : `Nombor disimpan secara tersulit. Halaman pasport dan senarai urus setia hanya memaparkan 4 digit terakhir. Nombor ini dipadam bersama pendaftaran anda, atau ${KEEP_DAYS} hari selepas acara.`}</p><p>${en ? OFFICE.en : OFFICE.ms}: <a href="mailto:${OFFICE.email}">${OFFICE.email}</a></p></div></div></div></section>`;
}

module.exports = { AVATARS, ETHNIC, GENDERS, label, loadKey, readIc, ageOn, done, open, save, summary, page };

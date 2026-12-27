# HBN Selangor (beliaselangor.org)

Laman Hari Belia Negara Peringkat Negeri Selangor: edisi aktif di laman utama, setiap edisi lepas kekal di arkib.

- `/` edisi aktif. Berubah sendiri mengikut tarikh (sebelum, semasa, selepas acara, waktu Malaysia).
- `/2026` hingga `/2022` arkib setiap edisi; `/arkib` semua edisi; `/atur-cara` atur cara edisi aktif.
- Bahasa Inggeris di alamat yang sama dengan awalan `/en`. Teks Inggeris yang kosong memaparkan BM.
- Alamat laman 2025 yang lama (`/aktiviti`, `/semarak-hbn-daerah`, ...) dimajukan ke `/2025`.
- `/berita` laporan media dan hebahan MBS mengikut tahun. Setiap berita ada ringkasan sendiri dan pautan ke laman asal. Berita 2024 hingga 2026 ada di `src/news-seed.js`; tambah, ubah atau buang di `/admin/berita`.
- `/admin` skrin penganjur (alamat lama `/urus` dimajukan ke sini): butiran, atur cara, gambar, pengumuman, dan **Tutup edisi** (arkibkan tahun ini, buka tahun depan).
- Kandungan 2024 hingga 2026 ada di `src/seed.js`. Edisi yang disunting di `/admin` tidak lagi ditimpa oleh fail itu.
- `/akses` **Pra-Daftar Akses HBN**: nama penuh, daerah, e-mel, telefon dan bagaimana pengunjung tahu tentang HBN. Kemudian **Kemaskini profil** (`/akses/p/<token>/profil`): avatar (lukisan di `public/avatar`), etnik dan no. kad pengenalan; umur dan jantina dijana daripada nombor itu. Bukan Warganegara mengisi nombor pasport, tarikh lahir dan jantina. Kod QR pada pasport digital dikunci sehingga profil lengkap. Ditutup sehingga penganjur membukanya di `/admin`, dan tutup sendiri selepas hari terakhir acara.
- No. kad pengenalan disimpan tersulit (AES-256-GCM). Kunci `pii.key` dibuat sendiri di sebelah `DB_FILE`; sandarkan kedua-dua fail bersama. Skrin dan CSV hanya menunjukkan 4 digit terakhir, dan satu nombor hanya boleh didaftarkan sekali bagi setiap edisi.
- E-mel dan telefon dikumpul dengan persetujuan untuk notifikasi program HBN Selangor sahaja. Hanya hubungi baris "Notifikasi: Ya" dalam CSV. Laman ini belum menghantar notifikasi.
- Belum dibina: imbasan kru, cop, ganjaran dan cabutan bertuah.

## Hostinger (Node.js web app)

Repo `hbnselangor`, folder akar, entry `src/server.js`, Node 22.

| Pembolehubah | Nilai |
|---|---|
| `NODE_ENV` | production |
| `BASE_URL` | https://beliaselangor.org |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | akaun penganjur pertama (kata laluan sekurang-kurangnya 10 aksara) |
| `DB_FILE` | di luar folder deploy, cth. /home/<user>/hbn-data/hbn.db |
| `UPLOAD_DIR` | di luar folder deploy, cth. /home/<user>/hbn-data/uploads |

## Ujian

    npm install && npm test

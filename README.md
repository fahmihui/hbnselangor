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
- `/admin/akaun` akaun: **Urus Setia** (semua akses) dan **Koordinator** (aktiviti, stesen dan jumlah pengunjung). Orang baharu menetapkan kata laluan melalui pautan sekali guna yang tamat dalam 7 hari. Akaun `ADMIN_EMAIL` tidak boleh dibuang.
- `/admin/stesen` aktiviti. Setiap aktiviti ialah stesen cop dengan pautan krew (`/krew/<kunci>`), tanpa akaun. Selepas pautan dibuka sekali di telefon krew, kamera telefon mengimbas kod QR pasport (`/s/<No. akses>`) dan krew menekan **Beri cop**. Orang lain yang mengimbas kod itu tidak nampak apa-apa maklumat pengunjung.
- Maklumat pengunjung dipadam sendiri 120 hari selepas hari terakhir acara (`src/simpan.js`, semasa aplikasi bermula dan setiap 6 jam). Hanya jumlah disimpan. Salinan sandaran di Hostinger dan fail CSV yang dimuat turun tidak dipadam oleh laman ini.
- Koordinator boleh memuat turun senarai pengunjung hanya jika Urus Setia membenarkannya di `/admin/akaun`.
- `/admin/cabutan` cabutan bertuah (Urus Setia sahaja). Setiap profil lengkap dapat satu penyertaan, dan satu lagi bagi setiap ganjaran jenis penyertaan tambahan yang dicapai; hadiah boleh menetapkan cop minimum. Pelayan memilih pemenang dengan `crypto.randomInt`, kemudian skrin besar memutar nama dan No. akses (CSS sahaja). Pemenang yang tiada boleh dicabut semula. Selepas 120 hari log cabutan kekal tanpa nama. `/admin/cabutan/cuba` untuk latihan.
- `/admin/ganjaran` ganjaran (Urus Setia sahaja) bagi bilangan cop: hadiah di kaunter dengan stok, penyertaan tambahan cabutan bertuah, atau e-sijil: Sijil Penyertaan (cadangan 3 cop) dan Sijil Pengunjung Aktif (cadangan 13 cop) (`/akses/p/<token>/sijil`, disimpan sebagai PDF melalui Cetak). Sijil hanya dibuka selepas tandatangan Presiden MBS dan Pengarah JBSN dimuat naik di halaman yang sama. Pengunjung nampak laluan ganjaran dalam pasport dan menuntut di kaunter. Krew kaunter membuka satu pautan (`/krew/<kunci>`), mengimbas pasport dan menekan **Beri**; setiap ganjaran sekali bagi setiap orang.
- Belum dibina: penghantaran notifikasi.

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

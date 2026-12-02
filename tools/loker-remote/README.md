# Loker Remote

Mengumpulkan lowongan **remote yang bisa dilamar dari Indonesia** dari API/RSS resmi
(Remotive, Remote OK, We Work Remotely, Jobicy, Himalayas, + halaman karier Greenhouse/Lever/Ashby).

```
node tools/loker-remote/fetch.mjs                        # semua
node tools/loker-remote/fetch.mjs --scope=indonesia,asia # khusus Indonesia / Asia
node tools/loker-remote/fetch.mjs --q=design,marketing   # kata kunci (judul/deskripsi)
node tools/loker-remote/fetch.mjs --days=14              # umur maksimal lowongan
```

Cakupan (`scope`):
- `indonesia` — lokasi menyebut Indonesia/kota di Indonesia
- `asia` — APAC / Asia / Southeast Asia / zona waktu UTC+5..+9
- `worldwide` — Anywhere / Worldwide
Lowongan "US only", "EU only", dll. otomatis dibuang.

Hasil (`out/`, tidak di-commit): `jobs.json`, `jobs.csv`, `lynk-input.txt`
(Nama + Deskripsi siap salin ke produk lynk.id — formatnya dibaca tema Papan Loker),
`snapshot.json` (pratinjau tema Papan Loker).

Atur di `config.json`: sumber aktif, `exclude`/`include` (regex judul/kategori),
dan daftar slug perusahaan di `ats` (contoh: `boards-api.greenhouse.io/v1/boards/<slug>/jobs`).

**Aturan sumber:** cantumkan nama sumber & arahkan tombol Lamar ke URL aslinya.
Ambil 1–4x sehari saja. Remotive melarang data mereka dipakai untuk mengumpulkan
email/pendaftaran dan dikirim ulang ke situs job board lain.

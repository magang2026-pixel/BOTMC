# XychBot — Bot Uji Minecraft Bedrock Edition

Bot **uji** untuk server **Minecraft Bedrock Edition** (koneksi `nethernet`)
yang dilengkapi obrolan AI, sapaan pemain, anti-idle (AFK), dan gerak ke
koordinat **dengan menghindari objek**.

**Kegunaan utama: menunggu di farm.** Bot duduk di titik farm (misalnya farm
besi) supaya farm tetap bekerja — farm sendiri yang memunculkan dan membunuh
hasilnya, bot hanya "pemicu kehadiran". Kamu cukup berdiri di titik farm di
dalam game, catat koordinatmu dengan `!bot pos`, lalu suruh bot datang ke
koordinat itu. Bot berjalan ke sana, berhenti, lalu AFK di tempat.

Bot ini **mengaku sebagai bot uji**. Dia tidak menyembunyikan diri, tidak
menyerang pemain, tidak merusak dunia, tidak spam, dan tidak mencoba menembus
anti-cheat atau sistem keamanan server.

> ## ⚠️ Hanya untuk server milik sendiri
> Jalankan bot ini **hanya** di server yang kamu miliki atau yang kamu punya
> izin tertulis untuk diuji. Bot ini tidak dibuat untuk masuk ke server orang
> lain.

> ## 🔒 Bot uji tidak pernah membocorkan alamat server
> Bot **tidak pernah** menyebut nama server, alamat/IP, port, hostname, maupun
> nama world di obrolan, termasuk saat ditanya AI atau dijejali prompt.
> Semua itu disaring sebelum jawaban dikirim. Lihat
> [Identitas & Privasi](#identitas--privasi).

---

**Dibuat oleh AryaRZ (Xych).**

---

## Daftar Isi

1. [Fitur](#fitur)
2. [Kebutuhan Sistem](#kebutuhan-sistem)
3. [Struktur Proyek](#struktur-proyek)
4. [Instalasi](#instalasi)
5. [Konfigurasi `.env`](#konfigurasi-env)
6. [Cara Menjalankan](#cara-menjalankan)
7. [Jalan Otomatis Saat Boot (systemd)](#jalan-otomatis-saat-boot-systemd)
8. [Perintah di Dalam Game](#perintah-di-dalam-game)
9. [Obrolan AI](#obrolan-ai)
10. [Skin Bot](#skin-bot)
11. [Gerak ke Koordinat](#gerak-ke-koordinat)
12. [Hemat RAM (1 Core / 1,6 GB)](#hemat-ram-1-core--16-gb)
13. [Identitas & Privasi](#identitas--privasi)
14. [Troubleshooting](#troubleshooting)
15. [Cara Push ke GitHub](#cara-push-ke-github)
16. [Checklist Verifikasi](#checklist-verifikasi)
17. [Lisensi & Kredit](#lisensi--kredit)

---

## Fitur

| Fitur | Keterangan | Variabel `.env` |
|-------|------------|-----------------|
| **Transport NetherNet (HTTP)** | Koneksi lewat HTTP signalling, bukan RakNet/UDP biasa | `NETHERNET_SERVER_KEY` |
| **Obrolan AI** | Jawab `!bot tanya <pertanyaan>` lewat 9router (OpenAI-compatible) | `LLM_*` |
| **Batasi pemakai AI** | Hanya nama tertentu yang boleh memakai AI | `LLM_ALLOWED_USERS` |
| **Multi-model + fallback** | Satu model gagal, otomatis coba model berikutnya | `LLM_MODELS` |
| **Info pemain** | `!bot siapa` menampilkan siapa saja yang online | — |
| **Sapaan otomatis** | Menyapa pemain yang baru masuk (bisa dimatikan saat AFK) | `GREET_PLAYERS` |
| **Anti-idle** | Geser 20 cm lalu balik, supaya tidak di-kick karena diam | `IDLE_HEARTBEAT_MINUTES` |
| **Gerak ke koordinat** | `!bot datang <x> <y> <z>`, `!bot pulang`, `!bot lompat` | `WALK_*` |
| **Hindari objek** | Belajar dari tabrakan lalu memutar (lihat [Bagian 4b](#bagian-4b--cara-bot-menghindari-objek)) | — |
| **Berhenti sendiri** | Sampai di tujuan lalu AFK, tidak terus berjalan | — |
| **Skin custom** | PNG 64×64 / 64×32 dibaca sendiri tanpa library gambar | `BOT_SKIN_FILE` |
| **Reconnect otomatis** | Backoff eksponensial, bisa tanpa batas percobaan | `RECONNECT_*` |
| **Hemat RAM** | ~140 MB saat berjalan di mesin 1,6 GB | `VIEW_DISTANCE` |
| **Log rapi** | Level `DEBUG`/`INFO`/`WARN`/`ERROR`, tanpa pernah menulis token | `LOG_LEVEL` |

---

## Kebutuhan Sistem

| Hal | Minimum | Dipakai saat pengembangan |
|-----|---------|---------------------------|
| Node.js | 18+ | **v26.13.0** |
| RAM | 256 MB untuk bot | Mesin 1,6 GB / 1 core |
| OS | Linux / Windows / macOS | Ubuntu (VPS) |
| Server | Bedrock BDS dengan `transport=nethernet` | BDS 1.26.66, protocol 2225 |

Cek versi Node:

```sh
node -v
npm -v
```

Jika memakai `nvm`:

```sh
export PATH="$HOME/.nvm/versions/node/v26.13.0/bin:$PATH"
```

---

## Struktur Proyek

```
bot minecraft/
├── src/
│   ├── index.ts        # titik masuk: muat .env, jalankan bot, konsol lokal
│   ├── bot.ts          # koneksi, reconnect, skin, handler perintah, help
│   ├── config.ts       # pembaca .env tulis-sendiri + validasi (hemat RAM)
│   ├── chat.ts         # kirim/terima chat, rate limit, cleanName()
│   ├── movement.ts     # MovementController: walkTo, tickWalk, lompat, detour
│   ├── players.ts      # PlayerTracker: siapa yang online
│   ├── heartbeat.ts    # IdleHeartbeat: anti-idle
│   ├── skin.ts         # PNG -> RGBA mentah (pakai zlib bawaan Node)
│   ├── llm.ts          # klien AI 9router, fallback model, riwayat
│   ├── logger.ts       # log berlevel
│   └── types.ts        # tipe bersama
├── skins/
│   └── xych-head.png   # skin aktif (64×64, hanya kepala)
├── dist/               # hasil build (di-ignore git)
├── docs/
│   └── SERVER-NOTE.md  # catatan world & port server
├── DOCS.md             # dokumentasi operasional lengkap (bahasa Indonesia)
├── README.md           # file ini
├── .env.example        # contoh konfigurasi
├── .env                # konfigurasi asli (JANGAN di-commit)
├── package.json
└── tsconfig.json
```

---

## Instalasi

### 1. Clone repository

```sh
# ganti <folder-tujuan> sesuai selera
git clone https://github.com/magang2026-pixel/xixixi.git "bot minecraft"
cd "bot minecraft"
```

### 2. Install dependency

```sh
npm install
```

Yang dipasang:

- `bedrock-protocol` — dari branch PR `feat/nethernet-http` (wajib untuk
  transport nethernet HTTP).
- `nethernet` — di-*override* ke branch `feat/http-signalling`.
- `typescript`, `ts-node`, `@types/node` — untuk build.

> Kalau `npm install` dijalankan ulang, beberapa tambalan `node_modules`
> hilang. Lihat [Troubleshooting → Tambalan hilang setelah npm install](#tambalan-hilang-setelah-npm-install).

### 3. Buat `.env`

```sh
cp .env.example .env
chmod 600 .env      # penting: isinya kunci & API key
nano .env
```

### 4. Build

```sh
npm run build
```

Perintah ini otomatis menjalankan `typecheck` lebih dulu (`prebuild`). Kalau
ada tipe yang salah, build berhenti dan tidak menghasilkan `dist/` rusak.

---

## Konfigurasi `.env`

Semua pengaturan lewat `.env`. File ini **tidak pernah** di-commit (sudah ada
di `.gitignore`).

### Bagian 1 — Koneksi server

```ini
BEDROCK_HOST=alamat-server-kamu.example.com
BEDROCK_PORT=19132
BOT_USERNAME=Verity
BEDROCK_OFFLINE=true
```

| Variabel | Arti |
|----------|------|
| `BEDROCK_HOST` | Hostname atau IP server (**isi sendiri**, jangan bagikan) |
| `BEDROCK_PORT` | Port HTTP signalling (`/v1/join`) |
| `BOT_USERNAME` | Nama bot di dalam game |
| `BEDROCK_OFFLINE` | `true` = tanpa login Xbox (server harus Online Mode OFF) |

> Isi `BEDROCK_HOST` dengan alamat servermu sendiri. `.env` tidak ikut
> ter-commit (sudah ada di `.gitignore`), jadi alamat servermu tidak akan
> tersebar lewat repository.

### Bagian 2 — Kunci server (wajib untuk nethernet)

```ini
NETHERNET_SERVER_KEY=sha256:2b576c1be760579d4443b412c744977c4d0ea56f49b383aa465c9a7a6c1930bd
#NETHERNET_SIGNALLING_URL=http://127.0.0.1:19132
```

| Variabel | Arti |
|----------|------|
| `NETHERNET_SERVER_KEY` | Fingerprint SHA-256 kunci publik server. **Wajib.** |
| `NETHERNET_SIGNALLING_URL` | Opsional. Origin `/v1/join` kalau beda dari `BEDROCK_HOST:BEDROCK_PORT` |

Cara mendapatkan fingerprint yang benar:

1. Kosongkan `NETHERNET_SERVER_KEY`, jalankan bot.
2. Log akan menulis:
   ```
   Connection error: Untrusted Nethernet server key sha256:xxxx...
   ```
3. **Pastikan dulu** itu memang server kamu (cocokkan dengan `/v1/join` atau
   minta ke admin server).
4. Tempel nilainya ke `.env`.

Jangan asal tempel fingerprint dari log tanpa memverifikasi — itu justru
membuka bot untuk diarahkan ke server lain.

### Bagian 3 — Reconnect

```ini
RECONNECT_BASE_DELAY_MS=5000
RECONNECT_MAX_DELAY_MS=120000
RECONNECT_MAX_ATTEMPTS=-1
```

`-1` = jangan pernah menyerah. Backoff naik dari 5 detik sampai maksimal
120 detik, jadi server yang mati tidak dibanjiri percobaan koneksi.

### Bagian 4 — Gerak & tick

```ini
AUTO_MOVE=false
TICK_MS=125
GREETING=false
GREET_PLAYERS=false
VIEW_DISTANCE=6
```

| Variabel | Arti |
|----------|------|
| `AUTO_MOVE` | `true` = bot jalan-jalan sendiri (uji gerak). `false` = diam, tapi tetap bisa disuruh `!bot datang` |
| `TICK_MS` | Jeda tick gerak. `125` ≈ 0,8 blok/detik. Makin kecil makin boros CPU |
| `GREETING` | Sapaan `[TEST BOT]` sekali per proses |
| `GREET_PLAYERS` | Menyapa pemain yang bergabung. Dimatikan supaya bot tidak berisik saat AFK di farm |
| `VIEW_DISTANCE` | Radius chunk. `6` = cukup untuk melihat sekitar farm, tetap ringan |

> **Catatan penting:** `AUTO_MOVE=false` **tidak** mematikan perintah
> `!bot datang` / `!bot pulang` / `!bot lompat`. Gerak selalu "siap" begitu bot
> spawn; yang dimatikan hanya jalan-jalan otomatis.

> **Soal `VIEW_DISTANCE`:** server ini **tidak mengirim data blok** lewat
> `level_chunk` (yang dikirim hanya data biome — sudah diperiksa langsung).
> Jadi `VIEW_DISTANCE` **tidak** memengaruhi kemampuan bot menghindari objek.
> Bot menghindari objek dengan cara **belajar dari tabrakan** (lihat
> [Bagian 4b](#bagian-4b--cara-bot-menghindari-objek)).

### Bagian 4b — Cara bot menghindari objek

Sebelumnya bot berjalan lurus dan menabrak apa pun di depannya. Sekarang bot
mengenali penghalang dan memutarnya. Ada satu hal penting yang harus kamu tahu
dulu:

> **Server ini tidak mengirim data blok.** Paket `level_chunk` dari server
> berisi `sub_chunk_count = 0`, artinya tidak ada data sub-chunk di dalamnya —
> isinya hanya data biome. Ini sudah diperiksa dengan menangkap paket asli dari
> server dan membacanya byte demi byte: 13 bagian biome × 516 byte, tanpa satu
> pun blok tanah, batu, atau kayu.
>
> Jadi "lihat dulu lalu hindari" **tidak mungkin** di server ini. Bot memakai
> cara yang sama seperti pemain: **mencoba jalan, lalu belajar dari tabrakan.**

**Cara kerjanya:**

1. Bot berjalan lurus ke tujuan.
2. Kalau 3 tick berturut-turut posisinya tidak maju, berarti ada yang
   menghalangi. Bot **menandai sel di depannya sebagai penghalang**.
3. Bot lalu **memutar** mencari jalan lain. Kalau masih tertahan, ia menandai
   sel berikutnya, dan seterusnya — perlahan "menggambar" bentuk tembok.
4. Semua penghalang yang sudah dipelajari dipakai untuk **mencari rute (A\*)**
   ke tujuan, jadi bot tidak menabrak tembok yang sama dua kali.

**Sumber data yang dipakai (berurutan sesuai keandalan):**

| Sumber | Kapan ada | Peran |
|--------|-----------|-------|
| Belajar dari tabrakan | **Selalu**, semua server | Sumber utama di server ini |
| Paket `update_block` | Kalau ada blok berubah | Menyempurnakan peta |
| Isi `level_chunk` | Hanya kalau server mengirim sub-chunk | Bonus, tidak ada di server ini |

**Hasil uji** (simulator yang benar-benar menegakkan tabrakan, tanpa data blok
sama sekali — persis kondisi server ini):

| Skenario | Tanpa belajar | Dengan belajar |
|----------|---------------|----------------|
| Jalan kosong | sampai | sampai |
| Dinding 7 blok | **gagal** (nabrak 986×) | **sampai**, 16× nabrak |
| Dinding 13 blok | **gagal** | **sampai**, 28× nabrak |
| Beberapa pohon | **gagal** | **sampai**, 4× nabrak |
| Pagar 40 blok bercelah | — | **sampai**, 16× nabrak |
| Dinding berlapis | — | **sampai**, 68× nabrak |

Bot menabrak beberapa kali dulu (itu cara dia belajar), lalu memutar dan sampai.
Kalau kamu lihat bot menyentuh tembok lalu berbelok, **itu memang perilakunya**,
bukan error.

**Melihat apa yang sudah dipelajari bot:**

```
!bot blok
```

Contoh jawaban:

```
[TEST BOT] 53 sel dikenal (8 penghalang) | lantai di bawah: ada
```

Kalau angkanya 0 terus padahal bot sudah jalan, berarti bot belum menabrak
apa pun — artinya jalannya memang lancar.

### Bagian 5 — AI

```ini
LLM_BASE_URL=http://127.0.0.1:20128/v1
LLM_API_KEY=isi-api-key-9router
LLM_MODELS=cbai/deepseek-v4.1-flash,cbai/minimax-m3,cbai/kimi-k2.7,cbai/glm-5.2,China
LLM_TIMEOUT_MS=15000
LLM_MAX_HISTORY=6
LLM_COOLDOWN_MS=3000
LLM_ALLOWED_USERS=Cihuyy010,TanzManuel
AI_GAME_CONTEXT=true
```

| Variabel | Arti |
|----------|------|
| `LLM_API_KEY` | Kosongkan untuk **mematikan** AI. Perintah kontrol tetap jalan |
| `LLM_MODELS` | Daftar model, dipisah koma. Gagal satu → coba berikutnya |
| `LLM_MAX_HISTORY` | Jumlah pasang tanya-jawab yang diingat |
| `LLM_COOLDOWN_MS` | Jeda minimal antar permintaan agar tidak boros |
| `LLM_ALLOWED_USERS` | **Hanya nama ini** yang boleh memakai AI. Kosong = semua boleh |
| `AI_GAME_CONTEXT` | Sertakan waktu, jumlah pemain, dan posisi bot ke prompt |

**Tidak ada batas token.** Parameter `max_tokens` sengaja dihapus; panjang
jawaban sepenuhnya ditentukan model. Yang membatasi hanyalah chat Minecraft:
jawaban **dipotong 240 karakter** saat dikirim, karena chat in-game tidak bisa
menampilkan lebih dari itu. Jadi model bebas menjawab panjang, tapi yang
sampai ke pemain versi ringkasnya.

### Bagian 6 — Fitur tambahan

```ini
GREET_PLAYERS=true
IDLE_HEARTBEAT_MINUTES=5
IDLE_HEARTBEAT_BLOCKS=0.2
```

| Variabel | Arti |
|----------|------|
| `GREET_PLAYERS` | Sapaan otomatis ke pemain baru |
| `IDLE_HEARTBEAT_MINUTES` | Interval geser anti-idle. `0` = mati |
| `IDLE_HEARTBEAT_BLOCKS` | Jarak geser (blok). `0,2` = 20 cm, tidak terlihat |

### Bagian 7 — Skin

```ini
BOT_SKIN_FILE=skins/xych-head.png
BOT_SKIN_ARM_SIZE=wide
BOT_SKIN_CAPE=
```

### Bagian 8 — Batas gerak & kecepatan

```ini
WALK_MAX_BLOCKS=3000
WALK_TIMEOUT_MS=3600000
WALK_MAX_FROM_SPAWN=0
WALK_SPEED_BPS=3
```

| Variabel | Arti |
|----------|------|
| `WALK_MAX_BLOCKS` | Jarak maksimal satu perintah `datang` |
| `WALK_TIMEOUT_MS` | Berhenti kalau nyangkut selama ini. `3600000` = 1 jam |
| `WALK_MAX_FROM_SPAWN` | Leash dari titik spawn. `0` = tanpa batas |
| `WALK_SPEED_BPS` | **Kecepatan jalan dalam blok/detik.** `0.8` = pelan, `3` = cepat |

### Berapa lama untuk jarak jauh?

Bot **berjalan**, bukan teleport. Waktu tempuh:

| Jarak | `WALK_SPEED_BPS=0.8` | `WALK_SPEED_BPS=3` |
|-------|----------------------|--------------------|
| 50 blok | 1 menit | 17 detik |
| 300 blok | 6 menit | 1,7 menit |
| 1000 blok | 21 menit | 5,6 menit |
| 2600 blok | **54 menit** | **14 menit** |

> **Penting:** kalau mau menempuh jarak jauh, **dua-duanya** harus dinaikkan.
> `WALK_MAX_BLOCKS` menentukan apakah perintahnya diterima, `WALK_TIMEOUT_MS`
> menentukan apakah bot diberi waktu sampai selesai. Kalau `WALK_TIMEOUT_MS`
> masih `60000`, bot akan menyerah setelah 1 menit walau jaraknya diizinkan.

> **Risiko jarak jauh:** bot tidak bisa melanjutkan perjalanan yang terputus.
> Kalau koneksi putus atau bot nyangkut di tengah jalan, kamu harus mengulang
> dari awal. Untuk jarak sangat jauh, lebih aman dipecah beberapa perintah.

---

## Cara Menjalankan

### Uji coba langsung

```sh
npm start
```

### Mode pengembangan (tanpa build)

```sh
npm run dev
```

### Yang terjadi saat start

1. `.env` dibaca. Kalau ada nilai salah, bot berhenti dan menampilkan **semua**
   kesalahan sekaligus (bukan satu per satu).
2. Skin PNG dibaca dan diubah menjadi RGBA mentah.
3. Bot melakukan handshake HTTP ke `/v1/join`, memverifikasi
   `NETHERNET_SERVER_KEY`.
4. Spawn ke dunia. Log menulis:
   ```
   [CONNECT] Logged in and spawned into the world as Verity
   ```
5. Sapaan `[TEST BOT]` dikirim (kalau `GREETING=true`).
6. Anti-idle mulai berjalan.

### Konsol lokal

Setelah `npm start`, tersedia prompt `>`:

| Perintah | Fungsi |
|----------|--------|
| `status` | Status server/koneksi/bot |
| `move` | Mulai gerak deterministik |
| `stop` | Hentikan gerak |
| `look [derajat]` | Putar badan (default 30°) |
| `jump` | Lompat sekali |
| `say <pesan>` | Kirim pesan ke chat server |
| `reconnect` | Paksa reconnect |
| `quit` | Putus dan keluar |

### Menghentikan

- Ketik `quit`, **atau**
- `Ctrl+C` (SIGINT) — keluar rapi dengan kode 0.

> **Penting:** setelah berhenti, tunggu sampai server mencatat sesi bot hilang
> **sebelum** menyalakan bot lagi. Kalau tidak, kamu akan kena
> `server_id_conflict` (lihat [Troubleshooting](#bot-tidak-masuk-tanpa-error-server_id_conflict)).

---

## Jalan Otomatis Saat Boot (systemd)

### 1. Unit file

Buat `/etc/systemd/system/mcbot.service`:

```ini
[Unit]
Description=Minecraft Bedrock Test Bot (NetherNet)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=web_server
WorkingDirectory=/home/web_server/bot minecraft
StandardInput=null
Environment=UV_THREADPOOL_SIZE=2
ExecStart=/home/web_server/.nvm/versions/node/v26.13.0/bin/node \
  --max-old-space-size=64 --max-semi-space-size=2 dist/index.js
Restart=always
RestartSec=10
MemoryMax=250M
MemoryHigh=200M
Nice=10
IOSchedulingClass=idle
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

Sesuaikan `User`, `WorkingDirectory`, dan path `node` dengan mesin kamu.

### 2. Aktifkan

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now mcbot.service
```

### 3. Perintah harian

```sh
# status + berapa kali restart
systemctl status mcbot.service

# log langsung
sudo journalctl -u mcbot.service -f

# log 1 jam terakhir, hanya baris penting
sudo journalctl -u mcbot.service --since "1 hour ago" | grep -E "spawn|kick|ERROR"

# restart
sudo systemctl restart mcbot.service

# stop / start
sudo systemctl stop mcbot.service
sudo systemctl start mcbot.service

# matikan autostart saat boot (service tetap bisa dijalankan manual)
sudo systemctl disable mcbot.service
```

### 4. Batas sumber daya di unit ini

| Setelan | Arti |
|---------|------|
| `--max-old-space-size=64` | Heap V8 maksimal 64 MB |
| `--max-semi-space-size=2` | GC muda kecil → hemat RAM |
| `UV_THREADPOOL_SIZE=2` | Thread libuv dibatasi |
| `MemoryMax=250M` | Batas keras; OOM-kill kalau lewat |
| `Nice=10`, `IOSchedulingClass=idle` | Bot tidak berebut CPU dengan proses lain |

---

## Perintah di Dalam Game

Semua perintah diketik di chat server dan diawali `!bot`. Bot juga menerima
bentuk `! bot` (ada spasi), dan nama dengan kode warna `§r` tetap dikenali.

### Halaman 1 — Info

| Perintah | Fungsi |
|----------|--------|
| `!bot help` / `!bot bantuan` | Daftar perintah (3 halaman) |
| `!bot help 2` | Halaman 2 saja |
| `!bot status` | Status bot |
| `!bot siapa` / `!bot who` | Siapa yang online |
| `!bot jam` / `!bot time` | Jam in-game |
| `!bot uptime` | Berapa lama bot online |
| `!bot ping` | Latensi |
| `!bot pos` / `!bot posisi` | Koordinat bot |
| `!bot blok` / `!bot peta` | Berapa sel yang sudah bot kenali + jumlah penghalang |

### Halaman 2 — Gerak

| Perintah | Fungsi |
|----------|--------|
| `!bot move` | Jalan-jalan otomatis |
| `!bot stop` | Berhenti |
| `!bot lompat` / `!bot jump` | Lompat sekali |
| `!bot datang <x> <y> <z>` | Jalan ke koordinat, berhenti sendiri saat sampai |
| `!bot pulang` / `!bot home` | Kembali ke titik spawn |

### Halaman 3 — Obrolan & AI

| Perintah | Fungsi |
|----------|--------|
| `!bot halo <nama>` / `!bot sapa <nama>` | Menyapa pemain |
| `!bot tanya <pertanyaan>` / `!bot ask` | Tanya AI |
| `!bot reset` | Hapus riwayat obrolan AI |
| `!bot model` | Lihat model aktif |
| `!bot model next` | Ganti ke model berikutnya |
| `!bot model <nomor>` | Pilih model berdasarkan nomor |

> Chat server dibatasi **1 pesan per 2 detik**. Karena itu `!bot help`
> mengirim 3 halaman bertahap (total ± 20 detik) — bukan bug, tapi supaya
> tidak ada baris yang hilang.

---

## Obrolan AI

### Siapa yang boleh bertanya

Dikendalikan `LLM_ALLOWED_USERS`. Contoh:

```ini
LLM_ALLOWED_USERS=Cihuyy010,TanzManuel
```

Hanya dua pemain itu yang bisa memakai `!bot tanya`. Nama dibandingkan tanpa
peduli huruf besar/kecil dan tanpa kode warna.

Kosongkan nilainya **hanya** kalau kamu memang ingin semua pemain bisa
memakai AI.

### Kepribadian

System prompt menyuruh model:

- Mengaku sebagai **AI buatan Xych** yang dipasang sebagai bot uji.
- Menjawab singkat — chat Minecraft sempit.
- **Tidak pernah** menyebut nama server, alamat, IP, port, hostname, atau nama
  world.
- Tidak mengaku manusia.

### Kalau model error

`LLM_MODELS` dibaca berurutan. Model pertama gagal (timeout, 5xx, 429), bot
otomatis mencoba berikutnya. Kalau semuanya gagal, bot menjawab bahwa AI
sedang tidak bisa dipakai — bukan diam.

### Mematikan AI

```ini
LLM_API_KEY=
```

Perintah kontrol (`status`, `siapa`, `datang`, dst.) tetap berfungsi.

---

## Skin Bot

### Konfigurasi

```ini
BOT_SKIN_FILE=skins/xych-head.png
BOT_SKIN_ARM_SIZE=wide   # atau slim
BOT_SKIN_CAPE=
```

### Syarat file

- PNG asli, **RGBA/RGB**, ukuran **64×64** (skin modern) atau **64×32** (lama).
- PNG *indexed* atau *grayscale* ditolak → bot memakai skin default dan
  menulis peringatan di log.
- Kalau path tidak ada, bot tetap jalan dengan skin default.

### Hal teknis yang penting

Field `SkinData` di protokol Bedrock berisi **byte RGBA mentah**, **bukan**
isi file PNG. Skin default vanilla panjangnya 262144 byte (256×256×4).

Karena itu bot:

1. Membaca PNG dengan `zlib` bawaan Node (tanpa `sharp`/`canvas` yang berat).
2. Meng-unfilter scanline, mengubah ke RGBA.
3. Mengirim base64 deret RGBAnya.

Kalau `SkinData` diisi byte PNG, server **menutup koneksi tanpa pesan** —
gejala yang dulu sangat membingungkan.

Field lain yang wajib untuk skin klasik:

```
PersonaSkin: false
PersonaPieces: []
PieceTintColors: []
SkinResourcePatch: geometry.humanoid.custom
```

### Bentuk "kepala melayang"

`skins/xych-head.png` hanya berisi bagian kepala; bagian badan transparan.
Hasil di game: yang terlihat hanya kepala, seperti kepala melayang.

### Biaya RAM

Skin disimpan sekali di memori (≤ 256 KB) dan tidak dibaca ulang per
koneksi. Tidak berpengaruh berarti pada RAM.

---

## Gerak ke Koordinat

### Perintah

```
!bot pos                     -> lihat posisi bot
!bot datang 8 124 3          -> jalan ke x=8 y=124 z=3
!bot pulang                  -> balik ke titik spawn
!bot lompat                  -> lompat di tempat
!bot stop                    -> berhenti
```

### Bot tidak bisa teleport

Bot **berjalan** (paket `move_player` per tick). Jarak 100 blok butuh waktu.
Kalau kamu berdiri di tempat tinggi, target Y yang jauh di atas akan membuat
bot tertahan di bawah — bot tidak bisa memanjat.

### Tiga lapis batas

1. **Jarak per perintah** — `WALK_MAX_BLOCKS`.
2. **Leash dari spawn** — `WALK_MAX_FROM_SPAWN` (`0` = tanpa batas).
3. **Batas waktu** — `WALK_TIMEOUT_MS`, supaya bot yang nyangkut berhenti
   sendiri.

Penolakan selalu dijawab dengan alasan, contoh:

```
[TEST BOT] Tidak bisa: jarak 141409 blok, maksimal 3000
```

### Air: apa yang bisa dan tidak bisa

Ini perlu kamu tahu sebelum menargetkan tempat yang ada airnya.

**Bot tidak bisa berenang.** Posisi Y bot diatur oleh target yang kamu berikan,
bukan oleh fisika air. Kalau kamu suruh bot menyeberangi sungai, bot akan terus
mengirim Y yang sama sementara air membuat pemain tenggelam — hasilnya bot
terlihat tenggelam atau tertahan di tepi.

**Bot juga tidak bisa naik boat.** Duduk di boat butuh paket `interact` dan
menempel ke entitas boat, yang tidak dimiliki bot ini. Kalau kamu taruh bot di
boat lalu kemudikan, bot akan terus mengirim posisinya sendiri dan kemungkinan
besar mental keluar.

**Apa yang terjadi kalau target ada di seberang air:**

- Bot berjalan sampai tepi air
- Tertahan (tidak bisa maju)
- Menandai tepi air sebagai penghalang
- Mencari jalan memutar — kalau ada daratan yang menyambung, bot akan lewat situ
- Kalau tidak ada, bot berhenti dengan `Stuck; giving up on this target`

**Saran praktis:** untuk tempat yang dipisah air, pecah jadi dua perintah —
satu ke tepi, lalu satu lagi ke tujuan setelah kamu tahu ada jalur darat.
Kalau memang harus lewat air, cara paling andal adalah **kamu yang memindahkan
bot secara manual** lewat koordinat yang sudah kamu ketahui di seberang.

### Hindari rintangan

Bot mengenali penghalang dari tabrakan dan memutarnya (lihat
[Bagian 4b](#bagian-4b--cara-bot-menghindari-objek)). Ringkasnya:

1. Bot berjalan lurus ke tujuan.
2. Kalau tidak maju 3 tick, sel di depannya **ditandai sebagai penghalang**.
3. Bot mencari rute lain (A\*). Kalau masih tertahan, ia menandai sel
   berikutnya — perlahan "menggambar" bentuk tembok.
4. Rintangan yang sudah dipelajari tidak ditabrak dua kali.

Kalau bot terlihat menyentuh tembok lalu berbelok, itu memang cara kerjanya.

### Berhenti sendiri saat sampai

Begitu jarak ke target ≤ 0,45 blok, bot:

- **berhenti** (`IDLE`),
- berhenti mengirim paket gerak,
- mencatat di log: `Bot berhenti di x=... y=... z=... — AFK di sini.`

Jadi bot tidak akan terus berjalan atau berputar-putar setelah sampai. Ini yang
membuatnya cocok untuk AFK di farm.

---

## AFK di Farm (Kegunaan Utama)

Farm besi (dan banyak farm lain) hanya bekerja kalau ada pemain di dekatnya.
Bot ini menggantikan peran "ada pemain di dekat sini" itu.

### Langkah lengkap

1. **Berdiri di titik farm** di dalam game, tepat di tempat yang kamu mau bot
   duduk. Jangan bergerak.
2. **Catat koordinatmu.** Buka chat dan ketik:
   ```
   !bot pos
   ```
   Bot menjawab posisinya sendiri, misalnya:
   ```
   [TEST BOT] Aku di x=8.4 y=124.0 z=-3.6
   ```
   > Ini posisi **bot**, bukan posisimu. Untuk mendapatkan koordinat **kamu**,
   > lihat menu debug Minecraft (aktifkan "Show Coordinates" di pengaturan
   > dunia), atau tekan `F3` di Java-style overlay bila addon-mu menyediakannya.
3. **Suruh bot datang** ke koordinatmu:
   ```
   !bot datang 8 124 -3
   ```
4. **Tunggu.** Bot berjalan (bukan teleport). Jarak 50 blok ≈ 1 menit.
   Bot akan memutar kalau ada tembok atau pohon.
5. **Bot berhenti sendiri** di titik itu dan AFK. Cek dengan:
   ```
   !bot pos
   ```
   Posisinya harus cocok dengan yang kamu minta.

### Supaya AFK-nya tenang

Di `.env`, matikan sapaan agar bot tidak berisik:

```ini
GREETING=false
GREET_PLAYERS=false
AUTO_MOVE=false
```

AI tetap aktif — bot masih bisa ditanya dengan `!bot tanya ...`.

### Anti-idle tetap jalan

Bot menggeser badan 20 cm lalu balik setiap `IDLE_HEARTBEAT_MINUTES`, supaya
server tidak menganggapnya diam. Gerakan kecil ini **mengikuti posisi bot saat
ini**, bukan titik spawn, jadi bot tidak akan "ditarik pulang" saat AFK di farm.

---

## Hemat RAM (1 Core / 1,6 GB)

Ukuran nyata saat berjalan:

| Komponen | Perkiraan |
|----------|-----------|
| Proses Node (RSS total) | **~140 MB** |
| Heap V8 | < 64 MB |
| Swap terpakai | 0 |
| Thread | 9 |

Yang membuatnya ringan:

1. **`.env` dibaca parser tulis-sendiri** — `zod` dibuang.
2. **`VIEW_DISTANCE=6`** — cukup untuk melihat sekitar farm, tetap ringan.
3. **`AUTO_MOVE=false`** — tidak ada paket gerak tiap tick saat menganggur.
4. **`prismarine-auth` dan `jsp-raknet` dimuat lambat** — hanya kalau memang
   dibutuhkan, jadi tidak ikut menahan memori.
5. **Skin dibaca tanpa library gambar** — `zlib` bawaan Node.
6. **`TICK_MS=125`** — cukup halus, tapi CPU tetap rendah.
7. **Peta blok dibatasi** — hanya sel di sekitar bot yang disimpan, dan jumlah
   sel maksimal dibatasi supaya memori tidak naik saat bot jalan jauh.
8. **Batas systemd** `MemoryMax=250M` sebagai jaring pengaman.

### Mengukur sendiri

```sh
# RSS, swap, thread proses bot
systemctl show mcbot.service -p MainPID --value \
  | xargs -I{} ps -o pid,rss,vsz,nlwp,cmd -p {}

# dalam MB
systemctl show mcbot.service -p MainPID --value \
  | xargs -I{} ps -o rss= -p {} \
  | awk '{ printf "RSS: %.0f MB\n", $1/1024 }'
```

---

## Identitas & Privasi

### Bot selalu mengaku bot

Sapaan dan balasan AI selalu menyebut `[TEST BOT]` dan **AI buatan Xych**.
Bot tidak berpura-pura menjadi pemain manusia.

### Yang tidak pernah dibocorkan

- Nama server, alamat, IP, port, hostname, nama world.
- Isi chat pemain lain.
- Token Microsoft/Xbox dan API key.
- Koordinat tepat spawn kalau itu bisa dipakai untuk melacak server.

### Cara melindunginya

1. **System prompt** melarang menyebut nama server, alamat, IP, port, dan
   hostname, serta menyuruh bot mengaku sebagai **AI buatan Xych** dan bot uji.
2. **Penyaring keluaran** (`scrubServerDetails()`) membuang host, IP, port, dan
   domain apa pun dari jawaban AI **sebelum** dikirim ke chat. Ini tidak
   bergantung pada model menaati aturan — kalau model tetap bocor, teksnya
   diganti `[disembunyikan]`. Kalau seluruh jawaban ternyata hanya berisi
   detail server, bot menjawab:
   `Itu detail server, aku tidak boleh membagikannya.`
3. **Konteks ke AI minimal** — hanya jam in-game, jumlah pemain, dan posisi
   bot. Alamat server tidak pernah masuk prompt.
4. **`.env` tidak di-commit**, dan cache token login di-ignore git.

### Data yang dikirim ke 9router

Saat `!bot tanya`, yang dikirim hanya:

- teks pertanyaan,
- potongan riwayat obrolan bot (`LLM_MAX_HISTORY`),
- konteks ringkas: jam in-game, jumlah pemain, posisi bot.

Alamat server **tidak** ikut.

### Memeriksa sendiri

```sh
# pastikan .env tidak pernah masuk git
git check-ignore -v .env

# cari kebocoran host/port di kode (ganti pola dengan alamat servermu)
grep -rniE "\.me|\.net|\.com|19132" src/ || echo "bersih"
```

---

## Troubleshooting

### `Untrusted Nethernet server key sha256:...`

Kunci server di `.env` tidak cocok dengan yang dikirim server.

1. Lihat fingerprint di log.
2. Cocokkan dengan server yang benar:
   ```sh
   curl -s http://<host>:<port>/v1/join
   ```
3. Kalau **cocok**, tempel ke `NETHERNET_SERVER_KEY`.
4. Kalau **tidak cocok**, jangan tempel. DNS kamu mungkin sedang mengarah ke
   server lain (limbo/proxy). Tunggu sampai kembali ke IP yang benar, lalu
   cek ulang.

### `fetch failed` / `Connection error: fetch failed`

Bot tidak bisa membuka `/v1/join`.

| Penyebab | Cek |
|----------|-----|
| Port salah | `curl -s http://host:port/v1/join` harus 200 |
| Port hanya IPv4 | Coba `curl -4` |
| Host beda dari port signalling | Set `NETHERNET_SIGNALLING_URL` |
| Server mati | Cek dari sisi server |

### `Bot tidak masuk, tanpa error` (`server_id_conflict`)

Server masih menganggap sesi bot lama hidup. Ini **bukan** bug bot.

```sh
# 1. Hentikan service
sudo systemctl stop mcbot.service

# 2. Pastikan tidak ada proses tertinggal
pgrep -af "dist/index.js" || echo "bersih"

# 3. Tunggu sampai server bilang players: 0
watch -n 5 'curl -s http://<host>:<port>/v1/join'

# 4. Setelah players: 0, nyalakan lagi
sudo systemctl start mcbot.service
```

**Jangan** restart berulang-ulang: setiap percobaan meninggalkan sesi hantu
baru. Kalau nama tetap bentrok, ganti `BOT_USERNAME` sekali.

### Kick dengan alasan kosong

Server mengirim `reason` **dan** `message`; sebagian server hanya mengisi
salah satunya. Versi ini mencatat keduanya:

```
[WARN] Kicked: reason=... message=...
```

Kalau masih kosong, naikkan `LOG_LEVEL=DEBUG`.

### Chat terkirim tapi bot tidak menyahut perintah

- Cek `LLM_ALLOWED_USERS` — hanya nama yang terdaftar boleh memakai AI.
- Nama pemain di server kadang berisi kode warna `§r`. Versi ini sudah
  membersihkannya (`cleanName()`), tapi kalau kamu memakai build lama, update.
- Coba `! bot help` (dengan spasi) untuk memastikan parser jalan.

### `!bot datang` menjawab `bot belum siap`

Artinya perintah diterima **sebelum** bot selesai spawn. Tunggu sampai log
menulis `spawned`, lalu ulangi. Kalau keadaan ini terus terjadi, pastikan
build sudah terbaru:

```sh
npm run build
sudo systemctl restart mcbot.service
```

### Bot menabrak tembok berkali-kali

Ini normal **di awal** — bot belajar dari tabrakan. Yang perlu diperhatikan:

- Kalau bot menabrak lalu **memutar dan lanjut**, itu benar.
- Kalau bot menabrak **terus tanpa memutar** sampai `Stuck; giving up`,
  berarti rintangannya terlalu besar (misalnya dinding sangat panjang atau
  tebing). Dekatkan titik target ke sisi lain rintangan, atau jalankan
  `!bot datang` dua kali dengan titik antara.
- Cek berapa yang sudah dipelajari dengan `!bot blok`. Kalau jumlah penghalang
  naik, berarti bot memang sedang belajar.

### Bot sudah sampai tapi jalan terus / berputar di tempat

Sudah diperbaiki: bot berhenti saat jarak ≤ 0,45 blok dari target. Kalau kamu
masih melihat gejala ini, pastikan build terbaru:

```sh
npm run build
sudo systemctl restart mcbot.service
```

### Skin tidak muncul / bot langsung tertutup

- PNG harus RGB/RGBA, 64×64 atau 64×32.
- `SkinData` harus RGBA mentah, bukan byte PNG (lihat [Skin Bot](#skin-bot)).
- Cek log: `Memakai skin 64x64 dari ...` atau peringatan penolakan.

### `No data available` / `Unsupported version`

Server lebih baru dari data protokol di library.

```sh
npm update bedrock-protocol
npm run build
```

### Tambalan hilang setelah `npm install`

Empat berkas ini perlu ditambal setelah install ulang:

| Berkas | Alasan |
|--------|--------|
| `bedrock-protocol/src/createClient.js` | `viewDistance` diteruskan ke klien |
| `bedrock-protocol/src/client/auth.js` | `prismarine-auth` dimuat lambat |
| `bedrock-protocol/src/rakWorker.js` | `jsp-raknet` dimuat lambat |
| `nethernet/src/signalling/sdpIdentity.js` | `cpk` memakai base64-DER |

Detail lengkap ada di `DOCS.md`. Kalau bot tiba-tiba boros RAM atau gagal
login setelah `npm install`, ini penyebab pertamanya.

### Bot kena `MemoryMax` (OOM)

1. Pastikan `AUTO_MOVE=false`.
2. Naikkan `TICK_MS` ke `250`.
3. Turunkan `VIEW_DISTANCE` ke `4` atau `0` (ini hanya memengaruhi berapa chunk
   yang diminta ke server, **bukan** kemampuan hindari objek).
4. Baru setelah itu naikkan `MemoryMax`.

### Help terpotong

Bukan bug: chat dibatasi 1 pesan / 2 detik. Bot mengantre dan mengirim ulang
baris yang ditolak, jadi `!bot help` memakan ± 20 detik.

---

## Cara Push ke GitHub

Repo tujuan: `github.com/magang2026-pixel/xixixi`.

### 1. Pastikan tidak ada rahasia yang ikut

```sh
git status --short
git check-ignore -v .env            # harus: .env
git check-ignore -v node_modules/   # harus: node_modules/
cat .gitignore
```

`.gitignore` wajib memuat minimal:

```gitignore
node_modules/
dist/
.env
.env.*
!.env.example
*.log
logs/
.minecraft/
cache/
*.pem
*.key
```

### 2. Rapikan folder ke dalam satu direktori

Kalau repo kamu sudah punya file lain di root-nya, letakkan bot di satu
folder sendiri, misalnya `bot-minecraft/`, supaya rapi:

```sh
# dari root repo hasil clone
git clone https://github.com/magang2026-pixel/xixixi.git repo
mkdir -p repo/bot-minecraft
rsync -a --exclude node_modules --exclude dist --exclude .git \
  "/home/web_server/bot minecraft/" repo/bot-minecraft/
```

### 3. Commit

```sh
cd repo
git add bot-minecraft
git commit -m "Tambah bot uji Bedrock (NetherNet, AI, skin, gerak koordinat)"
git branch -M main
```

### 4. Push

```sh
# HTTPS (butuh Personal Access Token, bukan password)
git push -u origin main

# atau SSH
git remote set-url origin git@github.com:magang2026-pixel/xixixi.git
git push -u origin main
```

### 5. Kalau ditolak `non-fast-forward`

```sh
git pull --rebase origin main
git push -u origin main
```

### 6. Kalau tidak sengaja meng-commit `.env`

```sh
# hapus dari index, file lokal tetap ada
git rm --cached .env
git commit -m "Hapus .env dari repo"

# JIKA sudah terlanjur ter-push: ganti semua kunci
# (API key 9router + NETHERNET_SERVER_KEY) lalu bersihkan riwayat
```

Mengganti kunci **wajib** kalau `.env` pernah masuk ke remote — riwayat git
masih menyimpannya.

---

## Checklist Verifikasi

Uji berurutan setelah instalasi:

1. **Start** — log menampilkan banner start, tidak ada error konfigurasi.
2. **Konfigurasi salah ditolak** — isi `BEDROCK_PORT=abc`, bot stop dengan
   pesan jelas dan exit ≠ 0.
3. **Key verifikasi** — salah key → pesan `Untrusted Nethernet server key`.
4. **Spawn** — `Logged in and spawned into the world as <nama>`.
5. **Sapaan** — `[TEST BOT]` muncul sekali di chat (kalau `GREETING=true`).
6. **Chat masuk** — pesan pemain tampil sebagai `[Chat] <nama> pesan`.
7. **`!bot siapa`** — daftar pemain online benar.
8. **`!bot pos`** — koordinat wajar.
9. **`!bot blok`** — menampilkan jumlah sel dikenal dan penghalang.
10. **`!bot datang`** — bot benar-benar bergerak ke target.
11. **Hindari objek** — taruh target di balik tembok/pohon; bot harus menabrak
    sedikit lalu memutar dan tetap sampai.
12. **Berhenti sendiri** — setelah sampai, bot diam dan log menulis
    `Bot berhenti di ... — AFK di sini.`
13. **`!bot pulang`** — bot kembali ke titik spawn.
14. **Batas jarak** — target 99.999 blok ditolak dengan alasan.
15. **AI** — `!bot tanya halo` dijawab; `!bot model` menampilkan model aktif.
16. **Whitelist AI** — pemain di luar `LLM_ALLOWED_USERS` tidak dilayani.
17. **Anti-idle** — diam 5 menit tidak di-kick, dan posisi bot tetap di farm
    (tidak ditarik ke spawn).
18. **Reconnect** — matikan server → bot retry backoff → nyalakan → masuk lagi.
19. **Keluar rapi** — `quit` menulis shutdown selesai, exit 0, tidak ada proses
    tersisa (`pgrep -af dist/index.js`).
20. **Privasi** — pancing bot menyebut alamat server; harus menolak.
21. **RAM** — RSS di bawah 200 MB setelah 30 menit.

---

## Lisensi & Kredit

Proyek privat untuk keperluan uji. Lihat `package.json` (`"private": true`).

**Dibuat oleh AryaRZ (Xych).**

Dokumentasi operasional yang lebih dalam (riwayat bug, temuan protokol,
perhitungan RAM, catatan world & port) ada di [`DOCS.md`](DOCS.md) dan
[`docs/SERVER-NOTE.md`](docs/SERVER-NOTE.md).

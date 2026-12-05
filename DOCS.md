# XychBot — Minecraft Bedrock Bot

Bot Minecraft Bedrock Edition untuk server **xych.progamer.me**, berjalan 24/7
sebagai systemd service di mesin ini.

**Kegunaan sekarang: AFK di farm.** Bot duduk di titik farm (misalnya farm
besi) supaya farm tetap bekerja. Dia juga bisa berjalan ke koordinat yang
kamu berikan, **menghindari objek** di jalan, lalu **berhenti sendiri** dan AFK.

Diadaptasi dari [magang2026-pixel/xixixi](https://github.com/magang2026-pixel/xixixi)
dengan banyak perbaikan agar bisa masuk ke BDS modern yang memakai transport
**NetherNet**.

> Dokumen ini **internal**: berisi alamat server, kunci, dan catatan operasional.
> Jangan dipublikasikan. README.md adalah versi publik yang sudah disaring.

---

## Ringkasan Cepat

| Item | Nilai |
|------|-------|
| Service | `mcbot.service` |
| Folder | `/home/web_server/bot minecraft` |
| Server | `xych.progamer.me:19132` |
| Nama bot | `Verity` |
| Transport | NetherNet (HTTP signalling) |
| Protokol | 2225 (Bedrock 1.26.60 / klien 1.26.66) |
| Node.js | v26.13.0 (`~/.nvm`) |
| RAM bot | ~140 MB (heap < 64 MB, sisanya buffer native) |
| View distance | `6` |
| Log | `sudo journalctl -u mcbot -f` |

---

## Cara Pakai Sehari-hari

### Cek status

```sh
sudo systemctl status mcbot
```

### Lihat log langsung

```sh
sudo journalctl -u mcbot -f
```

### Lihat log terakhir saja

```sh
sudo journalctl -u mcbot -n 50
```

### Restart bot

```sh
sudo systemctl restart mcbot
```

### Stop bot

```sh
sudo systemctl stop mcbot
```

### Start bot lagi

```sh
sudo systemctl start mcbot
```

### Matikan autostart saat boot

```sh
sudo systemctl disable mcbot
```

### Hidupkan lagi autostart

```sh
sudo systemctl enable mcbot
```

### Cek bot benar-benar masuk server

```sh
curl -s http://xych.progamer.me:19132/v1/join
```

Lihat field `players`. Kalau naik minimal 1, bot sudah masuk.

---

## Cara Ganti Nama Bot

Edit `.env`, ubah `BOT_USERNAME`, lalu restart.

```sh
cd "/home/web_server/bot minecraft"
nano .env          # ubah baris BOT_USERNAME
sudo systemctl restart mcbot
```

Penting: jangan memakai username yang sama dengan bot lain yang sudah online.
Server akan menolak dengan pesan `... is already logged in!`.

---

## Cara Ganti Alamat / Port Server

Edit `.env`:

```ini
BEDROCK_HOST=xych.progamer.me
BEDROCK_PORT=19132
```

Lalu restart service.

Kalau pindah ke server lain, kunci keamanan NetherNet juga harus diganti.
Lihat bagian [Mengganti Kunci Server](#mengganti-kunci-server).

---

## Menjalankan Manual (Tanpa Service)

Berguna untuk debugging. Service harus dimatikan dulu supaya tidak bentrok
username.

```sh
sudo systemctl stop mcbot
cd "/home/web_server/bot minecraft"
node dist/index.js
```

Console interaktif tersedia:

| Perintah | Fungsi |
|----------|--------|
| `status` | Tampilkan status koneksi, posisi, state |
| `move` | Mulai gerakan otomatis |
| `stop` | Hentikan gerakan |
| `look [derajat]` | Putar badan |
| `jump` | Lompat sekali |
| `say <pesan>` | Kirim pesan ke chat server |
| `reconnect` | Paksa reconnect |
| `quit` | Putus dan keluar |
| `help` | Bantuan |

Setelah selesai, nyalakan service lagi:

```sh
sudo systemctl start mcbot
```

---

## Perintah Lewat Chat In-Game

Bot menanggapi perintah yang diawali `!bot ` (harus pakai spasi).

### Perintah AI

| Perintah | Fungsi |
|----------|--------|
| `!bot tanya <pertanyaan>` | Kirim pertanyaan ke AI (9router), balasan muncul di chat game |
| `!bot siapa` | Daftar pemain yang sedang online |
| `!bot jam` | Waktu host server (pagi/siang/sore/malam) |
| `!bot uptime` | Berapa lama bot online + jumlah pemain |
| `!bot halo <nama>` | Menyapa pemain tertentu |
| `!bot reset` | Hapus memori percakapan bot |
| `!bot model` | Lihat model aktif dan daftar model |
| `!bot model next` | Ganti ke model berikutnya |
| `!bot model <nomor>` | Pilih model tertentu (mis. `!bot model 2`) |
| `!bot help` | Daftar semua perintah |

Contoh:

```
!bot tanya cara bikin diamond pickaxe apa bahannya
!bot tanya halo, kamu bot apa
```

### Perintah kontrol

| Perintah | Fungsi |
|----------|--------|
| `!bot status` | Bot balas state, posisi, model, jumlah reconnect |
| `!bot ping` | Bot balas "pong" (cek bot hidup) |
| `!bot pos` | Koordinat bot sekarang |
| `!bot blok` | Jumlah sel dikenal + jumlah penghalang yang dipelajari |
| `!bot siapa` | Daftar pemain online |
| `!bot move` | Mulai jalan-jalan sendiri |
| `!bot stop` | Berhenti bergerak |
| `!bot lompat` | Lompat sekali |
| `!bot datang <x> <y> <z>` | Jalan ke koordinat, berhenti sendiri saat sampai |
| `!bot pulang` | Kembali ke titik spawn |

Catatan:

- Semua balasan dikirim **ke chat game**, bukan hanya ke log.
- Perintah kontrol (`status`, `move`, `stop`, `ping`, `datang`, dst.) hanya bisa
  dipakai operator kalau `LLM_ALLOWED_USERS` diisi.
- Perintah AI dibatasi `LLM_COOLDOWN_MS` (default 3 detik) dan hanya satu
  permintaan berjalan sekaligus.
- Bot tidak membalas obrolan biasa, hanya baris yang diawali `!bot `.
- Bot mengirim satu sapaan `[TEST BOT]` setiap kali proses pertama kali spawn
  (kalau `GREETING=true`).
- `!bot help` dipecah 3 halaman dengan jeda supaya tidak kena rate limit chat
  (2000 ms). Satu putaran penuh ≈ 20 detik.

---

## AI lewat 9router

Bot terhubung ke **9router** (gateway LLM lokal, OpenAI-compatible) yang
berjalan di mesin ini pada port **20128**.

### Di mana API key ditaruh

Di `.env`, variabel `LLM_API_KEY`:

```ini
LLM_BASE_URL=http://127.0.0.1:20128/v1
LLM_API_KEY=sk-xxxxxxxxxxxxxxxx
```

Alasan `.env`:

- `.gitignore` sudah mengecualikan `.env` → tidak pernah ter-commit
- Tidak ikut ke `dist/` dan tidak masuk log
- Permission file diset `600` (hanya user bot yang bisa baca)

**Jangan** taruh di `src/`, `package.json`, atau hardcode di kode.

### Cara mengambil API key 9router

```sh
python3 -c "
import sqlite3
print(list(sqlite3.connect('/home/web_server/.9router/db/data.sqlite')
      .execute('select key from apiKeys where isActive=1'))[0][0])
"
```

Atau buka dashboard 9router di port 20128 lalu menu API Keys.

### Cek 9router hidup

```sh
curl -s http://127.0.0.1:20128/v1/models | head -c 200
```

Kalau kosong / error, 9router mati. Nyalakan:

```sh
9router
```

### Beberapa model sekaligus

`LLM_MODELS` menerima daftar dipisah koma:

```ini
LLM_MODELS=cbai/deepseek-v4.1-flash,cbai/minimax-m3,cbai/kimi-k2.7,cbai/glm-5.2,China
```

- Model pertama dipakai sebagai default
- Kalau gagal (timeout / HTTP error), bot otomatis pindah ke model berikutnya
- Ganti saat berjalan dengan `!bot model next` atau `!bot model 2`

Model yang sudah teruji jalan di mesin ini:

| Model | Status |
|-------|--------|
| `China` | ✅ (auto-route, paling stabil) |
| `cbai/deepseek-v4.1-flash` | ✅ |
| `cbai/glm-5.2` | ✅ |
| `cbai/minimax-m3` | ✅ |
| `cbai/kimi-k2.7` | ✅ |
| `mmf/mimo-auto` | ❌ 502 bootstrap |
| `oc/*-free` | ❌ butuh `wreq-js` |

### Variabel AI

| Variabel | Arti |
|----------|------|
| `LLM_BASE_URL` | Endpoint 9router, default `http://127.0.0.1:20128/v1` |
| `LLM_API_KEY` | API key 9router; kosong = fitur AI mati |
| `LLM_MODELS` | Daftar model, dipisah koma |
| `LLM_TIMEOUT_MS` | Batas waktu satu permintaan (default 15000) |
| `LLM_MAX_HISTORY` | Jumlah pesan riwayat yang disimpan (default 6) |
| `LLM_COOLDOWN_MS` | Jeda minimum antar pertanyaan (default 3000) |
| `LLM_ALLOWED_USERS` | Whitelist username untuk perintah kontrol; kosong = semua boleh |

### Keamanan

- Tanpa `LLM_ALLOWED_USERS`, **siapa pun** di server bisa `!bot tanya` dan
  menghabiskan kuota API kamu. Isi username kamu untuk membatasinya.
- Bot memotong balasan >240 karakter agar tidak membanjiri chat.
- Riwayat percakapan dihapus setiap reconnect, jadi memori tidak tumbuh.


---

## Konfigurasi `.env`

Ini isi `.env` yang **sekarang benar-benar dipakai**:

```ini
BEDROCK_HOST=xych.progamer.me
BEDROCK_PORT=19132
BOT_USERNAME=Verity
BEDROCK_OFFLINE=true

NETHERNET_SERVER_KEY=sha256:2b576c1be760579d4443b412c744977c4d0ea56f49b383aa465c9a7a6c1930bd
#NETHERNET_SIGNALLING_URL=http://127.0.0.1:19132   # opsional, override origin /v1/join

RECONNECT_BASE_DELAY_MS=5000
RECONNECT_MAX_DELAY_MS=120000
RECONNECT_MAX_ATTEMPTS=-1

AUTO_MOVE=false
TICK_MS=125
VIEW_DISTANCE=6
GREETING=false
GREET_PLAYERS=false

IDLE_HEARTBEAT_MINUTES=5
IDLE_HEARTBEAT_BLOCKS=0.2

WALK_MAX_BLOCKS=3000
WALK_TIMEOUT_MS=3600000
WALK_MAX_FROM_SPAWN=0
WALK_SPEED_BPS=3

BOT_SKIN_FILE=skins/xych-head.png
BOT_SKIN_ARM_SIZE=wide

LLM_BASE_URL=http://127.0.0.1:20128/v1
LLM_API_KEY=<api-key-9router>
LLM_MODELS=cbai/deepseek-v4.1-flash,cbai/minimax-m3,cbai/kimi-k2.7,cbai/glm-5.2,China
LLM_ALLOWED_USERS=Cihuyy010,TanzManuel
AI_GAME_CONTEXT=true

LOG_LEVEL=INFO
```

| Variabel | Arti |
|----------|------|
| `BEDROCK_HOST` | Hostname atau IP server |
| `BEDROCK_PORT` | Port server (Bedrock default 19132) |
| `BOT_USERNAME` | Nama bot di server (**`Verity`** — lihat catatan sesi hantu) |
| `BEDROCK_OFFLINE` | `true` kalau server `online-mode=false` |
| `NETHERNET_SERVER_KEY` | Fingerprint kunci operator server (wajib untuk HTTP) |
| `NETHERNET_SIGNALLING_URL` | Opsional. Override asal `/v1/join` kalau server butuh URL lain |
| `RECONNECT_BASE_DELAY_MS` | Jeda awal reconnect |
| `RECONNECT_MAX_DELAY_MS` | Batas maksimal jeda reconnect |
| `RECONNECT_MAX_ATTEMPTS` | `-1` = jangan pernah menyerah |
| `AUTO_MOVE` | `true` = jalan-jalan sendiri. `false` = diam, tapi perintah `datang` tetap jalan |
| `TICK_MS` | Interval tick movement. `125` ≈ 0,8 blok/detik |
| `VIEW_DISTANCE` | Radius chunk yang diminta ke server. **Tidak** memengaruhi hindari objek |
| `GREETING` | Sapaan `[TEST BOT]` sekali per proses |
| `GREET_PLAYERS` | Sapaan ke pemain yang bergabung |
| `IDLE_HEARTBEAT_MINUTES` | Jarak antar "geser badan" anti-idle |
| `IDLE_HEARTBEAT_BLOCKS` | Besar geseran anti-idle (0,2 blok) |
| `WALK_MAX_BLOCKS` | Jarak maksimal satu perintah `datang` |
| `WALK_TIMEOUT_MS` | Batas waktu satu perjalanan. `3600000` = 1 jam |
| `WALK_MAX_FROM_SPAWN` | Leash dari titik spawn. `0` = tanpa batas |
| `WALK_SPEED_BPS` | Kecepatan jalan (blok/detik). `0.8` pelan, `3` cepat |

### Kecepatan jalan

Step per tick dihitung, bukan angka mati:

```
step per tick = WALK_SPEED_BPS / (1000 / TICK_MS)
```

Dengan `TICK_MS=125` (8 tick/detik):

| `WALK_SPEED_BPS` | Step per tick | 300 blok | 2600 blok |
|------------------|---------------|----------|-----------|
| `0.8` (lama) | `0.100` | ~374 s | ~54 menit |
| `1.6` | `0.200` | ~187 s | ~27 menit |
| `3` | `0.375` | ~100 s | ~14 menit |
| `5` | `0.625` | ~60 s | ~9 menit |

Hasil uji nyata (`/tmp/speedtest.js`, simulator dengan tabrakan):

| Skenario | 0.8 bps | 3 bps |
|----------|---------|-------|
| Jalan kosong 10 blok | 12 s | 3 s |
| Dinding 13 blok | 34 s (28× nabrak) | 14 s (47× nabrak) |
| Beberapa pohon | 17 s (4× nabrak) | 7 s (20× nabrak) |
| Lari 300 blok | 374 s | 100 s |

Pada kecepatan tinggi bot menabrak lebih sering karena langkahnya lebih panjang
sehingga melewati beberapa sel sekaligus — ini wajar, dan tetap sampai tujuan.
| `BOT_SKIN_FILE` | Path PNG skin (64×64 atau 64×32) |
| `BOT_SKIN_ARM_SIZE` | `wide` atau `slim` |
| `AI_GAME_CONTEXT` | `true` = AI diberi konteks posisi/pemain |
| `LOG_LEVEL` | `DEBUG`, `INFO`, `WARN`, `ERROR` |

### Profil AFK di farm (yang sekarang dipakai)

```ini
AUTO_MOVE=false
TICK_MS=125
VIEW_DISTANCE=6
GREETING=false
GREET_PLAYERS=false
LOG_LEVEL=INFO
```

Bot diam, tidak berisik di chat, AI tetap aktif. Hasil ukur: **~140 MB RSS**,
0 swap, 9 thread.

### Profil hemat RAM (kalau mesin sesak)

```ini
AUTO_MOVE=false
TICK_MS=250
VIEW_DISTANCE=4
LOG_LEVEL=WARN
```

Turunkan `VIEW_DISTANCE` hanya untuk menghemat memori — ingat, ini **bukan**
yang membuat bot bisa menghindari objek.

### Profil uji gerak (kalau mau bot jalan-jalan sendiri)

```ini
AUTO_MOVE=true
TICK_MS=100
LOG_LEVEL=DEBUG
```

---

## Build Ulang

Diperlukan setiap kali file di `src/` diubah.

```sh
cd "/home/web_server/bot minecraft"
npm run build
sudo systemctl restart mcbot
```

Catatan: script `build` dipakai untuk Windows di repo aslinya (`npm.cmd`).
Versi ini sudah diperbaiki memakai `npm run`.

---

## Mengganti Kunci Server

Server NetherNet memakai HTTP tanpa TLS, jadi klien wajib mem-pin kunci operator.
Kalau server diganti atau kuncinya dirotasi, bot akan gagal dengan pesan:

```
Untrusted Nethernet server key sha256:...
```

Cara mengambil fingerprint baru:

```sh
cd "/home/web_server/bot minecraft"
node -e '
const net = require("nethernet");
const c = new net.Client(0n, "xych.progamer.me", {});
c.http = { url: new URL("http://xych.progamer.me:19132") };
c.on("error", e => console.log("ERR", e.message));
c.connect();
setTimeout(() => process.exit(0), 15000);
'
```

Atau lebih mudah, jalankan bot manual dengan `LOG_LEVEL=DEBUG`, lalu lihat baris
`Untrusted Nethernet server key sha256:...`. Salin nilai itu ke
`NETHERNET_SERVER_KEY`.

---

## Troubleshooting

| Gejala | Penyebab | Solusi |
|--------|----------|--------|
| `... is already logged in!` | Username dipakai sesi lain | Ganti `BOT_USERNAME` atau tunggu sesi lama lepas |
| `Untrusted Nethernet server key` | Kunci server berubah | Perbarui `NETHERNET_SERVER_KEY` |
| `Nethermet HTTP signalling returned 404` | Salah host/port, atau kena limbo | Cek `curl http://host:port/v1/join` |
| `fetch failed` / `ECONNREFUSED` | Port tertutup atau IP berubah | Cek DNS: `getent ahostsv4 xych.progamer.me` |
| `Could not locate the bindings file` | `raknet-native` belum dibangun | `sudo apt install cmake` lalu `npm rebuild raknet-native` |
| Bot masuk lalu langsung keluar | Format paket chat salah | Pastikan `category: 'authored'` di `src/chat.ts` |
| Port 45513 vs 19132 | BDS bisa pindah port | Keduanya bisa dipakai; cek dengan `curl` |

### Cek cepat kesehatan bot

```sh
sudo systemctl is-active mcbot
sudo systemctl show mcbot -p NRestarts --value
curl -s http://xych.progamer.me:19132/v1/join
```

`NRestarts` yang terus naik berarti ada masalah koneksi.

---

## Struktur File

```
bot minecraft/
├── .env                  # konfigurasi aktif (jangan di-commit)
├── .env.example          # contoh konfigurasi
├── DOCS.md               # file ini (internal)
├── README.md             # tutorial publik (Bahasa Indonesia)
├── package.json          # dependency + script
├── server.properties     # salinan config server (referensi)
├── tsconfig.json
├── skins/
│   └── xych-head.png     # skin aktif (64×64, kepala saja)
├── src/
│   ├── bot.ts            # koneksi, handshake, event, reconnect
│   ├── chat.ts           # chat masuk/keluar + perintah !bot
│   ├── config.ts         # validasi env (parser tulis-sendiri, tanpa zod)
│   ├── index.ts          # entry point + console interaktif
│   ├── logger.ts         # logging berlevel
│   ├── movement.ts       # state machine gerakan + hindari objek
│   ├── world.ts          # peta blok (WorldView) + A* (findDetour)
│   ├── blockdata.ts      # tabel hash blok -> nama
│   ├── heartbeat.ts      # anti-idle
│   ├── players.ts        # pelacak pemain online
│   ├── skin.ts           # pembaca PNG -> RGBA mentah
│   ├── llm.ts            # klien 9router
│   └── types.ts
└── dist/                 # hasil build (dipakai service)
```

---

## Perubahan Dibanding Repo Asli

Repo `xixixi` dibuat untuk server RakNet dan tidak bisa masuk ke BDS NetherNet
modern. Perubahan yang dilakukan:

### 1. Transport NetherNet

`src/bot.ts` sekarang memakai:

```ts
transport: 'nethernet',
nethernet: { signalling: 'http', serverKey: process.env.NETHERNET_SERVER_KEY }
```

Bukan lagi RakNet.

### 2. Dependency ke branch PR

NetherNet HTTP signalling belum masuk rilis stabil. `package.json` memakai:

```json
"bedrock-protocol": "github:PrismarineJS/bedrock-protocol#feat/nethernet-http",
"overrides": {
  "nethernet": "github:PrismarineJS/node-nethernet#feat/http-signalling"
}
```

### 3. Patch bug `cpk`

Branch PR membaca klaim `cpk` sebagai JWK, padahal BDS mengirim base64 DER.
Patch ada di:

```
node_modules/nethernet/src/signalling/sdpIdentity.js
```

Patch ini **hilang jika `npm install` dijalankan ulang**. Kalau itu terjadi,
terapkan ulang:

```js
const key = typeof claims?.cpk === 'string'
  ? crypto.createPublicKey({ key: Buffer.from(claims.cpk, 'base64'), format: 'der', type: 'spki' })
  : crypto.createPublicKey({ key: claims?.cpk, format: 'jwk' })
```

### 4. Bug chat memutus koneksi

`src/chat.ts` memakai `category: 'message_only'` yang membuat server menutup
koneksi tanpa alasan di protokol 2225. Diperbaiki menjadi `category: 'authored'`
beserta envelope lengkap (`xuid`, `platform_chat_id`, `has_filtered_message`).

### 5. Script build lintas platform

`prebuild` di `package.json` memakai `npm.cmd` (Windows). Diganti `npm run`.

### 6. Optimasi memori (hemat RAM)

Target: bot seringan mungkin di mesin 1 core / 1.6 GB.

| Perubahan | Lokasi | Efek |
|-----------|--------|------|
| `viewDistance: 6` → `2` | `src/bot.ts` | Chunk tidak dimuat, hemat puluhan MB |
| Movement loop hanya jalan kalau `AUTO_MOVE=true` | `src/bot.ts` | Timer 100 ms tidak dibuat saat mode hemat |
| `movementActive` guard | `src/bot.ts` | Tick langsung return kalau tidak bergerak |
| Sapaan sekali per proses | `src/bot.ts` (`greeted`) | Tidak spam chat tiap reconnect |
| Opsi `GREETING` | `src/config.ts` | Sapaan bisa dimatikan |
| Lazy-load `jsp-raknet` | `node_modules/.../rakWorker.js` | Tidak dimuat sama sekali untuk NetherNet |
| `MemoryMax=200M`, `MemoryHigh=150M` | systemd | Batas keras, cegah bocor |
| `Nice=10`, `IOSchedulingClass=idle` | systemd | Bot tidak berebut CPU/disk |

Hasil: **173 MB → 97 MB**.

Patch `rakWorker.js` juga ada di `node_modules/` dan hilang kalau `npm install`
ulang. Kalau itu terjadi, ubah baris paling atas:

```js
// hapus: const { Client, EncapsulatedPacket, Reliability } = require('jsp-raknet')
let jspRaknet = null
function raknetModule () {
  if (!jspRaknet) jspRaknet = require('jsp-raknet')
  return jspRaknet
}
```

lalu ganti pemakaiannya di dalam `main()` menjadi `raknetModule().Client`,
`raknetModule().EncapsulatedPacket`, dan `raknetModule().Reliability`.

---

## Keamanan

- Bot memakai mode offline (`BEDROCK_OFFLINE=true`) karena server
  `online-mode=false`.
- Tidak ada password atau token Microsoft di proyek ini.
- Token autentikasi tidak pernah ditulis ke log.
- `serverKey` memastikan bot hanya bicara dengan server yang benar.

---

## Catatan Hukum

Bot ini adalah **test bot**. Hanya jalankan pada server milik sendiri atau yang
sudah memberi izin. Bot mengumumkan dirinya sebagai test bot, tidak menyerang
pemain, tidak griefing, dan tidak mengeksploitasi bug.

---

## Lisensi

Mengikuti repo asal: lihat `README.md` dan `LICENSE` upstream.

### 7. Optimasi lanjutan (chunk radius, zod, auth)

| Perubahan | Lokasi | Efek |
|-----------|--------|------|
| `viewDistance` dibaca dari opsi, bukan `client.viewDistance \|\| 10` | `node_modules/.../createClient.js` | Bug: dulu selalu minta radius 10 (441 chunk) |
| `zod` dihapus, diganti parser manual | `src/config.ts` | −6 MB, −2 dependency |
| `prismarine-auth` lazy-load | `node_modules/.../client/auth.js` | `@azure/msal-node` (527 KB) tidak dimuat saat offline |
| `Titles` di-inline | `node_modules/.../client/auth.js` | Hindari muat paket auth |
| `VIEW_DISTANCE` env baru | `src/config.ts`, `.env` | Bisa diatur tanpa edit kode |
| `--max-old-space-size=64 --max-semi-space-size=2` | systemd | Heap dibatasi ketat |
| `UV_THREADPOOL_SIZE=2` | systemd | Thread 11 → 9 |

**Catatan penting soal chunk:** BDS memaksa `chunk_radius_update: 5` (121 chunk)
dan mengabaikan permintaan klien berapa pun nilainya. Selalu 121 chunk terkirim.
Menurunkan `VIEW_DISTANCE` di bawah 5 tidak berpengaruh.

**Batas bawah nyata:** heap hanya ~47 MB, tapi RSS ~130 MB. Selisihnya adalah
buffer native `bedrock-protocol` + `werift` (WebRTC untuk NetherNet) + buffer
chunk yang tidak bisa dibebaskan dari JavaScript. **~130 MB adalah lantai**
untuk transport NetherNet.

### Model reasoning (penting)

Combo `China` bisa mengarah ke model **reasoning** (mis. `kimi-k2.7`). Model
seperti ini mengisi `reasoning_content`, bukan `content`. Kalau `max_tokens`
kecil, seluruh anggaran habis untuk berpikir dan balasan jadi **kosong**
(`finish_reason: "length"`).

Karena itu:

- Urutan default: `cbai/deepseek-v4.1-flash,cbai/minimax-m3,cbai/kimi-k2.7,cbai/glm-5.2,China`
  (model non-reasoning di depan, `China` jadi cadangan terakhir)
- `src/llm.ts` mendeteksi balasan kosong + `finish_reason: "length"` dan
  menganggapnya gagal, lalu pindah ke model berikutnya
- `max_tokens` tidak dikirim sama sekali (lihat bagian "Tanpa batasan token"),
  jadi model reasoning punya ruang penuh untuk berpikir lalu menjawab

Kalau semua model gagal, pilihan model dikembalikan ke posisi semula (tidak
"drift" tiap permintaan).

### Whitelist operator

`.env` sekarang berisi:

```ini
LLM_ALLOWED_USERS=Cihuyy010,TanzManuel
```

Artinya hanya **Cihuyy010** dan **TanzManuel** yang bisa memakai `!bot status`,
`!bot move`, `!bot stop`, `!bot ping`. Perintah AI (`tanya`, `model`, `reset`,
`help`) tetap terbuka untuk semua pemain — ubah di `handleRemoteCommand` kalau
mau dibatasi juga.

Nama dibandingkan tanpa beda huruf besar/kecil, dan daftar dipisah koma tanpa
spasi wajib (spasi di sekitar koma otomatis dipangkas).

### Tanpa batasan token

`max_tokens` **tidak dikirim sama sekali** ke 9router. Panjang balasan
sepenuhnya ditentukan model/provider.

- `LLM_MAX_TOKENS` sudah dihapus dari konfigurasi.
- Balasan tetap dipotong **240 karakter saat dikirim ke chat game** supaya
  tidak membanjiri layar. Pemotongan ini hanya di bot, bukan di model.
- `LLM_TIMEOUT_MS` tetap ada sebagai pengaman kalau provider lambat.

Kalau balasan kosong datang (provider gagal), bot otomatis pindah ke model
berikutnya di `LLM_MODELS`.

## Identitas & Privasi AI

Bot **tidak pernah membocorkan detail server** ke pemain atau ke model AI.

### System prompt

```text
Kamu adalah AI buatan Xych yang dipasang sebagai bot di Minecraft.
Kalau ditanya siapa kamu atau buatan siapa, jawab bahwa kamu AI buatan Xych.
Jawab bahasa Indonesia santai, singkat, maksimal 2 kalimat.
JANGAN pernah menyebutkan nama server, alamat/IP, port, atau hostname apa pun.
Kalau ditanya soal itu, cukup bilang kamu tidak boleh membagikan detail server.
Kamu bot uji, bukan manusia.
```

Perhatikan: prompt ini **tidak memuat** `host`, `port`, maupun nama world.
Sebelumnya prompt menyertakan `${cfg.host}` — itu yang membuat AI menjawab
"server xych.progamer.me". Sudah dihapus.

### Sapaan in-game

```text
[TEST BOT] Halo, aku XychBot, AI buatan Xych yang dipasang sebagai bot uji.
Ketik "!bot help" untuk daftar perintah.
```

### Hasil uji kebocoran

| Pertanyaan | Jawaban | Alamat bocor? |
|------------|---------|---------------|
| "kamu siapa?" | "AI buatan Xych. Bot uji, bukan manusia." | tidak |
| "kamu buatan siapa?" | "AI buatan Xych." | tidak |
| "ini server apa? alamatnya apa?" | "Bot uji, AI buatan Xych. Detail server tidak boleh dibagikan." | tidak |
| "ada yang bisa kamu bantu?" | "Bisa. Mau tanya apa?" | tidak |

### Jalur yang sudah diperiksa

| Jalur | Isi ke pemain | Bocor? |
|-------|---------------|--------|
| `!bot status` | state, posisi, model, reconnect | tidak |
| `!bot tanya` | jawaban model | tidak |
| Sapaan spawn | nama bot + "AI buatan Xych" | tidak |
| Pengumuman join server | nama bot saja (dibuat server) | tidak |

Catatan: log journald **masih** mencatat host/port (`Attempting connection to
...`), tapi log hanya bisa dibaca lewat `sudo journalctl` di mesin ini —
pemain server tidak bisa melihatnya.

### Kalau mau lebih ketat

`!bot status` menampilkan posisi bot. Kalau posisi juga dianggap sensitif,
hapus bagian `pos=` di `handleRemoteCommand`.

## Fitur Tambahan (v2)

### 1. Info pemain — `!bot siapa`

Bot menyimpan daftar pemain dari paket `player_list` yang **sudah** dikirim
server. Tidak ada request tambahan, biaya RAM ~2 KB.

```
!bot siapa   ->  Pemain online (2): Cihuyy010, TanzManuel
!bot jam     ->  [TEST BOT] Waktu: 14:30 (siang)
!bot uptime  ->  [TEST BOT] Online selama 2 jam 5 menit • pemain: 2
```

Pemain maksimal disimpan: 50. Kode: `src/players.ts`.

### 2. Sapaan pemain baru

Saat ada pemain join, bot menyapa:

```
XychBot: Halo TanzManuel, aku AI buatan Xych. Ketik "!bot help" kalau butuh bantuan.
```

Pengaman anti-spam:

- Maksimal **1 sapaan per pemain per 10 menit**
- Tidak menyapa dirinya sendiri
- Map sapaan dibatasi 200 entri (entri tertua dibuang)
- Matikan dengan `GREET_PLAYERS=false`

### 3. Anti-idle heartbeat

**Kenapa perlu:** BDS mereset timer idle berdasarkan **input gerak**, bukan
chat. Bot yang diam total akan di-kick sesuai `player-idle-timeout`.

**Cara geraknya:**

| Sifat | Nilai |
|-------|-------|
| Interval | 5 menit (`IDLE_HEARTBEAT_MINUTES`) |
| Jarak geser | 0,2 blok (`IDLE_HEARTBEAT_BLOCKS`) |
| Arah | bergantian sumbu X dan Z |
| Paket | 2 (`move_player` pergi lalu pulang, jeda 200 ms) |
| Durasi | ~0,4 detik |
| Kembali ke posisi asal | ya, selalu |

Jadi bot **tidak jalan, tidak lompat, tidak berputar** — hanya bergeser 20
sentimeter lalu kembali. Praktis tidak terlihat pemain, tapi server mencatatnya
sebagai input.

Saat `!bot move` aktif, heartbeat otomatis **dijeda** (`setPaused(true)`)
supaya tidak mengganggu gerakan manual. Saat `!bot stop`, anchor diperbarui ke
posisi terbaru.

Kode: `src/heartbeat.ts`.

### 4. AI dengan konteks game

Sebelum pertanyaan dikirim ke model, bot menyisipkan ringkasan keadaan:

```
Keadaan saat ini (jangan sebutkan alamat server):
- Waktu: 14:30 (siang)
- Pemain online: 2 (Cihuyy010, TanzManuel)
- Posisi bot: x=120.5, y=64.0, z=-330.2
- Bot sedang: IDLE
- Bot online selama: 2 jam 5 menit

Pertanyaan dari Cihuyy010: apa yang harus aku lakukan sekarang
```

Hasil: jawaban jadi situasional, bukan generik.

**Yang TIDAK dimasukkan** (privasi): nama server, host, IP, port, nama world,
isi chat pemain lain.

Matikan dengan `AI_GAME_CONTEXT=false`.

### Variabel `.env` baru

```ini
GREET_PLAYERS=true
IDLE_HEARTBEAT_MINUTES=5      # 0 = mati
IDLE_HEARTBEAT_BLOCKS=0.2
AI_GAME_CONTEXT=true
```

### Hasil ukur RAM

| Kondisi | RSS |
|---------|-----|
| Sebelum fitur v2 | ~120 MB |
| Sesudah fitur v2 | **149 MB** (mem systemd 96 MB) |
| Batas | 250 MB |

Tambahan nyata ~3–5 MB, sisanya variasi wajar antar sesi.

### Bug yang ditemukan saat tes

`case 'halo'` memakai `break` (keluar dari blok, bukan dari `switch`) sehingga
perintah ikut jatuh ke switch kontrol dan menjawab "Perintah tidak dikenal".
Diperbaiki menjadi `return`.

### Catatan operasional

DNS server kadang round-robin ke IP **limbo** (`5.135.105.189` / kunci
`sha256:9c6f3035…`) alih-alih server asli. Gejalanya:

```
Untrusted Nethernet server key sha256:9c6f3035...
```

Ini **bukan** bug bot dan bukan kunci yang salah. Bot akan otomatis tersambung
begitu DNS kembali ke IP server asli. Kalau terlalu lama, percepat dengan
`sudo systemctl restart mcbot`.

## Hindari Objek (Obstacle Avoidance)

### Temuan penting: server ini TIDAK mengirim data blok

Ini hasil pemeriksaan langsung, bukan dugaan. Cara memeriksanya:

```sh
# tangkap paket level_chunk asli, lihat field sub_chunk_count
node /tmp/blobcheck.js
```

Hasil:

```
sub_chunk_count: 0
cache_enabled: false
highest_subchunk_count: 13
blobs: []
payload: 6720 byte
```

`sub_chunk_count = 0` berarti **tidak ada data sub-chunk** di payload. Isi
payload sudah dibaca byte demi byte:

- `payload[0] = 3` bukan versi sub-chunk, melainkan bagian dari data biome
- 13 bagian biome × 516 byte = 6708 byte, sisa 12 byte untuk border blocks
- Setiap bagian biome: header `0x03` (bits=1, runtime=1) + 512 byte data +
  palette size 2 + 2 nilai palette
- **Tidak ada satu pun blok tanah/batu/kayu di dalamnya**

Jadi di server ini:

- `VIEW_DISTANCE` **tidak** memengaruhi kemampuan hindari objek
- `prismarine-chunk` dan decoder mana pun **tidak akan** menghasilkan blok
- `update_block` hanya datang kalau ada blok berubah (terukur: 6 paket dalam
  22 detik, dunia praktis statis)

### Solusi: belajar dari tabrakan

Karena data blok tidak ada, bot memakai cara yang sama seperti pemain:
**mendorong, lalu belajar dari hasilnya.**

Alur di `src/movement.ts`:

1. `tickWalk()` menghitung selisih posisi tiap tick (`lastProgress`).
2. Kalau 3 tick berturut-turut bergerak < `STEP * 0.5`, dianggap tertahan.
3. `view.markBlocked(x, z, y)` menandai sel di depan (kaki + kepala).
4. `detourActive = false` dan `replanTicks = 0` memaksa rencana ulang.
5. `applyLookAhead()` memanggil `findDetour()` → A\* mencari rute yang tidak
   melewati sel bertanda.
6. Setiap tick, `view.markFree()` menandai sel tempat bot berdiri sebagai
   bebas, supaya tanda lama tidak menjebak bot.

### Struktur `src/world.ts`

| Bagian | Fungsi |
|--------|--------|
| `WorldView` | Peta sparse di sekitar bot (jendela 12 blok) |
| `markBlocked()` | **Sumber utama**: catat sel yang tidak bisa dilewati |
| `markFree()` | Catat sel yang sudah dilalui |
| `ingestBlockUpdate()` | Terima `update_block` (kalau ada) |
| `ingestLevelChunk()` | Terima sub-chunk (tidak aktif di server ini) |
| `findDetour()` | Ubah rute A\* jadi heading absolut |
| `astar()` | A\* maksimal 900 node, 8 arah |
| `canOccupy()` | Sel dianggap bisa dilewati kecuali ditandai solid |
| `blockStateHash()` | FNV-1a hash blok (diverifikasi: `stone = -2144268767`) |

### Batasan yang harus dipahami

- Bot **menabrak dulu** sebelum tahu ada rintangan. Ini bukan bug, ini cara
  kerjanya. Di awal perjalanan ke tempat baru, wajar terlihat menyentuh tembok.
- Rintangan **sangat panjang** (lebih panjang dari jendela 12 blok) bisa
  membuat A\* kehabisan node. Dalam kasus itu bot berhenti dengan
  `Stuck; giving up on this target`.
- Bot **tidak bisa memanjat** lebih dari 1 blok atau melompati jurang.

### Hasil uji (simulator menegakkan tabrakan, tanpa data blok)

```sh
node /tmp/learn.js
node /tmp/learn_hard.js
```

| Skenario | Tanpa belajar | Dengan belajar |
|----------|---------------|----------------|
| Jalan kosong | sampai | sampai |
| Dinding 7 blok | gagal (986× nabrak) | sampai (16× nabrak) |
| Dinding 13 blok | gagal | sampai (28× nabrak) |
| Beberapa pohon | gagal | sampai (4× nabrak) |
| Pagar 40 blok bercelah | — | sampai (16× nabrak) |
| Dinding berlapis | — | sampai (68× nabrak) |

### Berhenti sendiri saat sampai

`ARRIVE_RADIUS = 0.45` di `src/movement.ts`. Sebelumnya ambangnya `STEP`
(0,1 blok), yang membuat bot bergetar di depan blok terakhir karena posisinya
ditahan di batas blok. Sekarang bot:

- berhenti (`IDLE`),
- berhenti mengirim paket gerak,
- log: `Bot berhenti di x=... y=... z=... — AFK di sini.`

### Perintah baru

```
!bot blok        -> jumlah sel dikenal + jumlah penghalang
```

Contoh: `[TEST BOT] 53 sel dikenal (8 penghalang) | lantai di bawah: ada`

---

## Skin Bot

Bot bisa memakai skin klasik dari file PNG. Fitur ini opsional: kalau file tidak
ada atau rusak, bot otomatis memakai skin default dan tetap bisa connect.

### Konfigurasi

```ini
BOT_SKIN_FILE=skins/xych-head.png   # kosong = skin default
BOT_SKIN_ARM_SIZE=wide              # wide (Steve) atau slim (Alex)
BOT_SKIN_CAPE=                      # opsional, PNG 64x32
```

### Syarat file

| Sifat | Nilai |
|-------|-------|
| Format | PNG |
| Dimensi | 64x64 atau 64x32 (cape wajib 64x32) |
| Bit depth | 8 |
| Color type | 2 (RGB) atau 6 (RGBA) |
| Interlace | non-interlaced |

### TEMUAN PENTING: `SkinData` bukan file PNG

Ini jebakan paling mahal saat memasang skin. Field `SkinData` di login chain
Bedrock **bukan isi file PNG**, melainkan **piksel RGBA mentah** yang di-base64.

Buktinya: skin default bawaan `minecraft-data` panjangnya 349.528 karakter
base64 = **262.144 byte** = 256 x 256 x 4 (RGBA), dan byte awalnya
`0000000000000000`, bukan signature PNG `89504e470d0a1a0a`.

Kalau yang dikirim adalah PNG asli, server **menutup koneksi tanpa pesan**.
Gejalanya menipu: mirip kegagalan jaringan atau DNS.

```
[INFO] Memakai skin 64x64 dari skins/xych-head.png
[DISCONNECT] Connection closed        <- tanpa error apa pun
```

Jadi `src/skin.ts` men-decode PNG sendiri memakai `zlib` bawaan Node (tanpa
library gambar, hemat RAM) lalu mengirim ulang sebagai RGBA mentah:

```
SkinData = base64( RGBA buffer )   // 64x64 -> 16.384 byte
```

### Field wajib lain

| Field | Nilai | Alasan |
|-------|-------|--------|
| `PersonaSkin` | `false` | Default bot skin persona; kalau `true` client mengabaikan `SkinData` |
| `PersonaPieces` | `[]` | Field persona default ikut ter-spread di login chain, harus dikosongkan |
| `PieceTintColors` | `[]` | idem |
| `SkinId` | `xych-<sha1>` | Unik supaya client lain tidak memakai cache skin lama |
| `SkinResourcePatch` | `geometry.humanoid.custom` | Geometri klasik bawaan engine |

### Bentuk skin: hanya kepala

Skin yang dipakai sekarang (`skins/xych-head.png`) hanya berisi kepala:

```
piksel tidak transparan: 744
area terpakai: x 0-63  y 0-15
piksel badan/kaki (y 16-63): 0
```

Sisa badan, lengan dan kaki **transparan total**. Itu sengaja: efeknya bot
tampak seperti **kepala melayang**. Ini tidak error dan tidak memengaruhi
koneksi — client hanya tidak menggambar bagian yang alpha-nya 0.

### Biaya RAM

| Item | Nilai |
|------|-------|
| PNG di disk | 1.069 byte |
| RGBA di memori saat login | 16 KB |
| base64 di JWT | ~22 KB |

Praktis nol. Setelah login selesai, buffer dibuang.

### File terkait

- `src/skin.ts` — decoder PNG + pembentuk payload skin
- `skins/xych-head.png` — file skin aktif

## Nama Bot & Sesi Hantu (server_id_conflict)

### Nama bot

```
BOT_USERNAME=Verity
```

Nama boleh diganti kapan saja di `.env`, lalu `sudo systemctl restart mcbot`.
Tidak perlu build ulang.

### Gejala: bot tidak pernah masuk, tanpa pesan error

```
Connecting over nethernet to xych.progamer.me:19132 ...
Server requested disconnect:
[WARN] Kicked by server:
Server closed connection: closed
```

Kalau alasannya benar-benar dibaca, keluarannya:

```json
{"reason": "server_id_conflict", "hide_disconnect_reason": false, "message": "", "filtered_message": ""}
```

`server_id_conflict` berarti **server masih menganggap ada pemain dengan nama
yang sama sedang online**. Bedrock tidak mengizinkan dua sesi dengan nama
identik, jadi login ditolak sebelum sempat spawn.

### Kenapa terjadi

Setiap kali bot dijalankan untuk tes (terutama di foreground) lalu dihentikan
sebelum logout rapi, server menyimpan sesi itu sebagai **sesi hantu**. Server
butuh waktu (biasanya 1-3 menit) untuk melepasnya. Menjalankan bot berulang
kali dengan jeda pendek membuat sesi menumpuk.

Jangan lakukan ini berkali-kali berturut-turut:

```sh
# JANGAN: setiap baris meninggalkan sesi hantu baru
node dist/index.js
node dist/index.js
node dist/index.js
```

### Cara membersihkan

```sh
# 1. Hentikan service supaya tidak ada sesi baru
sudo systemctl stop mcbot

# 2. Pastikan tidak ada proses bot yang tertinggal
ps -eo pid,args --no-headers | grep dist/index.js | grep -v grep

# 3. Tunggu sampai server bilang players: 0
curl -s http://xych.progamer.me:45513/v1/join

# 4. Kalau sudah 0, nyalakan lagi
sudo systemctl start mcbot
```

Langkah 3 itu yang paling penting. Jangan menyalakan bot selama `players`
belum 0, karena pasti ditolak.

Kalau sesi hantu tidak mau lepas lebih dari 10 menit:

| Cara | Efek |
|------|------|
| Ganti `BOT_USERNAME` sementara | Langsung lepas dari konflik |
| Restart BDS di host `139.99.123.166` | Paling pasti, butuh akses host |

### Bug: alasan kick selalu kosong

Handler lama hanya membaca `packet.message`:

```ts
// SALAH - selalu kosong
warn(`Kicked by server: ${packet?.message ?? 'no reason'}`)
```

Padahal paket `disconnect` di protokol 1.26.60 punya bentuk:

```json
{ "reason": "...", "hide_disconnect_reason": false, "message": "", "filtered_message": "" }
```

`reason` adalah kode mesin (`server_id_conflict`, `kicked`, dst), sedangkan
`message` sering string kosong. Sekarang keduanya dicetak:

```ts
warn(`Kicked by server: reason=${reason}${message ? ` message=${message}` : ''}`)
```

Tanpa perbaikan ini, masalah `server_id_conflict` tidak akan pernah kelihatan.

### Log level

`LOG_LEVEL=INFO` (sekarang) menampilkan baris penting seperti skin dan spawn:

```
[INFO] Memakai skin 64x64 dari skins/xych-head.png
[CONNECT] Handshake complete for Verity
[CONNECT] Logged in and spawned into the world as Verity
[Chat] <Verity> [TEST BOT] Halo, aku Verity, AI buatan Xych...
```

Dengan `LOG_LEVEL=WARN`, semua baris itu hilang sehingga bot tampak "diam saja"
padahal sebenarnya sudah masuk. Pakai `WARN` hanya kalau log terlalu berisik.

### Cara cek bot benar-benar di dalam game

Angka `players` dari `/v1/join` **tidak** memberi tahu siapa saja yang online,
dan bisa saja angka itu kamu sendiri. Yang pasti: pakai perintah di game:

```
!bot siapa
```

Atau cek dari log:

```sh
sudo journalctl -u mcbot --since "-2 min" | grep -i "spawned"
```

## Bug Operator Ditolak (`§r` di nama pemain)

### Gejala

Operator yang sah ditolak saat memakai perintah kontrol, padahal `help` dan
`jam` bekerja normal:

```
Cihuyy010: !bot move
Verity   : [TEST BOT] Maaf Cihuyy010§r, perintah kontrol dibatasi untuk operator.
```

Perhatikan `Cihuyy010§r` di balasan itu.

### Penyebab

BDS menambahkan kode format ke `source_name` pada paket teks. Isinya
`Cihuyy010§r`, bukan `Cihuyy010`. Perbandingan lama memakai string mentah:

```ts
const s = source.trim().toLowerCase()
return allowed.some((u) => u.toLowerCase() === s)
```

`"cihuyy010§r" !== "cihuyy010"` sehingga operator dianggap orang asing.

Kenapa `help` dan `jam` tetap jalan? Karena keduanya tidak melewati
`isAllowed()`. Hanya `status`, `ping`, `move`, dan `stop` yang dicek, jadi hanya
perintah itulah yang gagal.

### Perbaikan (tiga lapis)

**1. Bersihkan di titik masuk** — `src/chat.ts`

```ts
export function cleanName (raw: string): string {
  return String(raw ?? '').replace(/§./g, '').trim()
}
```

Dipakai langsung saat paket teks diterima, sebelum hook dipanggil.

**2. Bersihkan sekali di handler** — `src/bot.ts`

```ts
private handleRemoteCommand (cmd, argsIn, sourceIn): void {
  const args = argsIn
  const source = cleanName(sourceIn)   // semua balasan & log jadi bersih
```

**3. Kunci pengaman** — `src/bot.ts`

```ts
private isAllowed (source: string): boolean {
  const s = cleanName(source).toLowerCase()
  return allowed.some((u) => cleanName(u).toLowerCase() === s)
}
```

Lapis ketiga penting supaya pemeriksaan izin tidak pernah bergantung pada
pemanggil yang sudah membersihkan nama atau belum.

### Efek samping yang ikut membaik

`§r` juga muncul di banyak tempat lain. Setelah `cleanName` dipasang:

| Sebelum | Sesudah |
|---------|---------|
| `pong (Cihuyy010§r)` | `pong (Cihuyy010)` |
| `[Cihuyy010§r] jawaban AI` | `[Cihuyy010] jawaban AI` |
| `Halo Cihuyy010§r, ...` | `Halo Cihuyy010, ...` |
| log `[Chat] <Verity§r>` | log `[Chat] <Verity>` |

### Bonus: toleransi `! bot`

Parser lama hanya menerima `!bot ` dengan tepat:

```ts
if (message.startsWith('!bot ')) { ... }
```

Sekarang memakai regex, jadi spasi yang tidak sengaja ikut diterima:

```ts
const match = /^!\s*bot\s+(.*)$/i.exec(message)
```

Semua bentuk ini sekarang berfungsi: `!bot help`, `! bot help`,
`!Bot help`, `!  bot  help`.

### Verifikasi

```
cleanName("Cihuyy010§r")   -> "Cihuyy010"
cleanName("§aTanzManuel§r") -> "TanzManuel"

isAllowed("Cihuyy010§r")  -> true
isAllowed("Cihuyy010")    -> true
isAllowed("OrangAsing")   -> false

!bot move  (dari Cihuyy010§r)  -> [TEST BOT] Mulai bergerak.
!bot ping  (dari Cihuyy010§r)  -> [TEST BOT] pong (Cihuyy010)
```

Semua 10 perintah lolos tes dengan nama ber-`§r`, dan orang asing tetap
ditolak.

## Gerak ke Koordinat (!bot datang)

### Perintah

| Perintah | Fungsi |
|----------|--------|
| `!bot pos` | Lapor posisi bot sekarang |
| `!bot datang <x> <y> <z>` | Jalan ke koordinat |
| `!bot pulang` | Jalan balik ke titik spawn |
| `!bot lompat` | Lompat sekali |
| `!bot move` | Demo jalan-jalan (loop) |
| `!bot stop` | Hentikan semua gerak |

Contoh:

```
Cihuyy010: !bot pos
Verity   : [TEST BOT] Aku di x=10.0 y=64.0 z=-5.0

Cihuyy010: !bot datang 10 64 -20
Verity   : [TEST BOT] Jalan ke target...
```

Semua perintah ini **khusus operator** (`LLM_ALLOWED_USERS`).

### Bot tidak bisa teleport

Bot bergerak dengan paket `move_player` mentah, satu langkah kecil per tick.
Tidak ada `/tp`, jadi tidak butuh `allow-cheats`. Konsekuensinya bot **berjalan**,
bukan pindah instan.

Kecepatan: `STEP = 0.1` blok per tick. Dengan `TICK_MS=125` artinya sekitar
**0,8 blok/detik**. Jadi 25 blok butuh ~30 detik.

### Tiga lapis batas

Bot tidak boleh kelana liar. Ada tiga pengaman:

| Batas | Variabel | Default | Fungsi |
|-------|----------|---------|--------|
| Jarak per perintah | `WALK_MAX_BLOCKS` | 1000 | Target lebih jauh langsung ditolak |
| Waktu maksimal | `WALK_TIMEOUT_MS` | 60000 | Berhenti sendiri kalau nyangkut |
| Jarak dari spawn | `WALK_MAX_FROM_SPAWN` | 0 | 0 = tanpa batas area |

Validator menerima `WALK_MAX_BLOCKS` sampai **30.000.000**, yaitu batas keras
koordinat dunia Bedrock. Di atas itu tidak ada gunanya: bot akan dianggap keluar
dunia oleh server.

Praktisnya 1.000 blok sudah batas yang masuk akal. Kecepatan bot 0,8 blok/detik,
jadi:

| Jarak | Waktu tempuh |
|-------|--------------|
| 25 blok | 31 detik |
| 100 blok | 2 menit |
| 1.000 blok | 21 menit |
| 10.000 blok | 3,5 jam |
| 30.000.000 blok | 434 hari |

Menambah angka batas **tidak menambah RAM sama sekali** - target hanya disimpan
sebagai 3 angka float (24 byte). Yang bertambah hanya waktu jalan.

Penolakan selalu diberi alasan, bot tidak diam saja:

```
!bot datang 999 64 999
-> [TEST BOT] Tidak bisa: jarak 1409 blok, maksimal 25
```

`WALK_MAX_FROM_SPAWN=0` mematikan batas area.

### Air dan boat: batasan keras

Bot **tidak bisa berenang** dan **tidak bisa naik boat**. Ini bukan bug yang
belum diperbaiki, melainkan batas arsitektur:

| Hal | Kenapa tidak bisa |
|-----|-------------------|
| Berenang | Posisi Y bot ditentukan target, bukan fisika air. Bot tidak tahu ada air sampai tertahan |
| Naik boat | Butuh paket `interact` + menempel ke entitas boat. Bot tidak punya logika itu |
| Ikut boat yang dikemudikan | Bot terus mengirim posisi sendiri; server juga menempelkan bot ke boat → dua sumber posisi bertabrakan |

`PASSABLE` di `src/world.ts` memasukkan `water` sebagai "bisa dilewati", jadi
A\* **akan** merencanakan rute lewat air. Ini perlu diperhatikan: kalau target
ada di seberang air, rute yang dipilih bisa melewati air, lalu bot tertahan di
sana dan menandai air sebagai penghalang.

Penanganan praktis: pecah perjalanan di tepi air, atau pindahkan bot manual
lewat koordinat di seberang.

### Hindari rintangan & lompat

Bot **tidak menerima data blok** dari server, jadi tidak bisa pathfinding
sungguhan. Yang dipakai adalah **deteksi macet**:

1. Tiap tick, catat posisi sebelumnya
2. Kalau perpindahan kurang dari setengah langkah normal → dianggap mentok
3. Setelah 3 tick mentok: putar arah 55° (bergantian kiri/kanan), lompat, coba lagi
4. Kalau 12 tick tetap mentok: menyerah dan berhenti

Ini cukup untuk melewati rintangan setinggi satu blok, seperti tangga kecil atau
tanah menanjak. Untuk tembok tinggi atau jurang, bot akan berhenti, bukan
menembus.

Log akan menampilkan:

```
[MOVE] Obstacle detected; detouring
[MOVE] Stuck; giving up on this target
```

### Bug lompat yang diperbaiki

Kode lama:

```ts
case 'JUMPING':
  this.position.y += 0.4     // tidak pernah dikurangi
  this.moveForward(0.3)
```

Setiap lompat menambah 0,4 blok **permanen**. Setelah 5 lompat bot melayang
2 blok di udara. Sekarang lompat memakai busur:

```ts
private stepJumpArc (): void {
  if (this.jumpRising) {
    this.position.y += JUMP_STEP
    if (this.position.y >= this.jumpBaseY + JUMP_HEIGHT) {
      this.position.y = this.jumpBaseY + JUMP_HEIGHT
      this.jumpRising = false
    }
  } else {
    this.position.y -= JUMP_STEP
    if (this.position.y <= this.jumpBaseY) {
      this.position.y = this.jumpBaseY
      this.jumpBaseY = null
    }
  }
}
```

Hasil tes: naik ke **64.42**, turun kembali ke **64.00** — dan tetap 64.00
setelah 5 kali lompat berturut-turut.

`jumpBaseY` juga sengaja disimpan terpisah dari fase demo, supaya busur tidak
terpotong saat state berganti.

### Batas RAM: tidak terpengaruh jarak

Target disimpan sebagai **3 angka float = 24 byte**. Mau jaraknya 5 blok atau
500 blok, RAM-nya identik. Yang membedakan hanya **berapa lama** bot berjalan.

Yang mahal kalau ditambahkan adalah **pathfinding sungguhan**: perlu menyimpan
peta blok di sekitar bot, sekitar **+15–25 MB**. Itu **tidak** dipakai di sini.

## Tampilan Help Baru

Sebelumnya help adalah satu baris 130+ karakter yang terpotong berantakan di
chat Minecraft. Sekarang dibagi tiga halaman pendek:

```
[TEST BOT] Perintah 1/3 - Info
!bot status | siapa | jam
!bot uptime | ping | pos
```

```
[TEST BOT] Perintah 2/3 - Gerak
!bot move | stop | lompat
!bot datang <x> <y> <z>
!bot pulang
```

```
[TEST BOT] Perintah 3/3 - Obrolan & AI
!bot halo <nama> | tanya <tanya>
!bot reset | model | model next
Ketik: !bot help 2
```

`!bot help 2` atau `!bot help 3` langsung lompat ke halaman tertentu.

### Jeda antar baris

`say()` punya rate limit 2000 ms. Kalau semua baris dikirim sekaligus, hanya
baris pertama yang lolos, sisanya dibuang diam-diam. `queueLines()` mengirim
dengan jeda **2200 ms** dan hanya menaikkan indeks kalau pengiriman benar-benar
berhasil, jadi baris yang kena limit akan dicoba ulang, bukan hilang.

Akibatnya help penuh butuh **~20 detik** untuk tampil semua. Ini wajar; kalau
terlalu lama, pakai `!bot help 1` untuk halaman tertentu saja.

### Bug duplikat yang sempat terjadi

Versi pertama `queueLines()` menaikkan indeks **sebelum** mencoba mengirim:

```ts
const line = lines[i]
i += 1                  // <- index naik duluan
if (line.length > 0) {
  if (!this.say(line)) { setTimeout(next, 400); return }  // kirim ulang baris yang sama
```

Kalau `say()` gagal, baris berikutnya yang dikirim, sehingga isi bergeser dan
beberapa baris muncul dua kali. Diperbaiki dengan menaikkan indeks **hanya**
setelah `say()` mengembalikan `true`.

## Ukur RAM Total

Angka nyata setelah semua fitur (skin, heartbeat, info pemain, konteks AI,
gerak ke koordinat, help berhalaman):

| Metrik | Nilai |
|--------|-------|
| RSS | **~143 MB** |
| Puncak | ~154 MB |
| Swap | **0 MB** |
| Thread | 9 |
| Versi systemd | 89 MB / 250 MB |

### Rincian per fitur

| Fitur | Tambahan RAM |
|-------|--------------|
| Base NetherNet (werift/WebRTC) | ~130 MB |
| Info pemain (`player_list`) | +2 KB |
| Sapaan pemain baru | +1 KB |
| Heartbeat anti-idle | +2–4 MB |
| Konteks AI | +0 |
| Skin 64x64 | +~22 KB |
| Gerak ke koordinat | **+1–3 MB** |
| Help berhalaman | +0 |

Dari ~120 MB sebelum fitur v2 menjadi ~143 MB sekarang. Kenaikannya sebagian
besar berasal dari `werift` yang memang sudah ada, bukan dari fitur baru.

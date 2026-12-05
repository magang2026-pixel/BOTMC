# Catatan: BoB vs "My world"

## Ringkasan

| Sumber | `level-name` | World yang dilayani server sekarang |
|--------|--------------|-------------------------------------|
| `server.properties` di folder bot (salinan) | **BoB** | — |
| Server BDS asli (`139.99.123.166`) | tidak diketahui | **My world** |

`server.properties` di folder bot ini **hanya salinan referensi**, bukan file
yang dibaca server. Server BDS berjalan di host lain. Jadi mengubah file di
sini **tidak** mempengaruhi server.

## Bukti

Metadata NetherNet dari server asli:

```sh
curl -s http://xych.progamer.me:45513/v1/join
```

Hasil:

```json
{"name":"Dedicated Server","protocol":2225,"version":"1.26.66",
 "level":"My world","players":1,"maxPlayers":10,"gameType":0}
```

Field `level` berisi **"My world"**, bukan `BoB`. Nama default BDS baru adalah
`Bedrock level`; `"My world"` berarti `level-name` di server asli disetel ke
nilai itu, atau folder world di sana berbeda.

`players: 1` cocok dengan bot yang sedang online.

## Arti bagi bot

**Tidak ada masalah.** Bot tidak peduli nama world. Yang dibutuhkan bot cuma
`host` + `port` + kunci server. Nama world hanya tampil di daftar server
Minecraft, bukan sesuatu yang diperiksa saat login.

Jadi kalau kamu **tidak** bermaksud mengganti world, biarkan saja.

## Kalau memang mau world BoB yang dipakai

Langkahnya **di host BDS**, bukan di folder ini:

1. Pastikan folder `worlds/BoB` ada di direktori BDS di host sana.
2. Edit `server.properties` di host itu:
   ```ini
   level-name=BoB
   ```
3. Restart BDS.
4. Verifikasi:
   ```sh
   curl -s http://xych.progamer.me:45513/v1/join
   ```

Nanti field `level` harus berubah menjadi `BoB`.

### Peringatan penting

**Jangan** langsung mengganti `level-name` ke folder yang belum ada. BDS akan
membuat world baru yang kosong. Sebelum mengubah:

```sh
# di host BDS, sambil server berhenti
ls -la worlds/
```

Kalau `worlds/BoB` tidak ada, world "My world" sekarang ada di folder lain
(mungkin `worlds/My world`). Ganti nama foldernya dulu, atau pakai nama folder
yang benar-benar ada.

## Catatan port

`server.properties` di salinan ini berisi:

```ini
server-port=45513
server-portv6=19132
```

Terbalik dari kebiasaan, tapi ini memang bisa jalan: `server-port` adalah port
IPv4 dan `server-portv6` untuk IPv6. Bot memakai `19132` lewat hostname karena
reverse proxy/host di sana memetakannya, dan `/v1/join` di `19132` **404**
sementara di `45513` **200**. Kalau bot suatu saat gagal konek di `19132`,
coba ganti `BEDROCK_PORT=45513` di `.env`.

## Status yang benar-benar diperiksa bot

| Hal | Nilai sekarang |
|-----|----------------|
| Host | `xych.progamer.me` → `139.99.123.166` |
| Port bot | 19132 (berhasil terhubung) |
| Kunci server | `sha256:2b576c1b…1930bd` |
| Ditolak bila kunci = | `sha256:9c6f3035…870f1` (limbo) |

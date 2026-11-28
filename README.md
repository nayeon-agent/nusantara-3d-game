# Nusantara 3D — Simulasi Indonesia

Game simulasi berbasis browser: peta 3D seluruh Indonesia (38 provinsi) dengan medan ketinggian asli, laut, kota, siklus siang-malam, cuaca, dan mode Ekonomi/Iklim.

**Demo:** https://nayeon-agent.github.io/nusantara-3d-game/

## Sumber data

Tidak ada konten Google Maps yang dipakai. Google Maps ToS §3.2.3 melarang scraping tile dan pembuatan model 3D/terrain dari kontennya. Generator memakai open data:

- **Elevasi:** [AWS Open Data Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (SRTM/GMTED/ETOPO1), format Terrarium, zoom 7. Decode: `elev = R*256 + G + B/256 - 32768`.
- **Batas provinsi:** [ardian28/GeoJson-Indonesia-38-Provinsi](https://github.com/ardian28/GeoJson-Indonesia-38-Provinsi) (MIT), 38 provinsi.
- **three.js r128** (MIT) — vendored lokal di `vendor/three.min.js`, game offline-ready.

Angka populasi dan indikator ekonomi/kebahagiaan/infrastruktur **deterministik untuk simulasi**, bukan data sensus.

## Fitur

- Medan 3D seluruh Indonesia: 2048×797 grid elevasi dari SRTM, exaggerasi vertikal 0.011.
- 38 provinsi terpetakan (warna + identitas + puncak + luas + pop simulasi).
- Markers 14 kota besar.
- Navigasi: WASD/panah, Shift lari, klik peta untuk teleport.
- 3 kamera: orbit mengikuti pemain, satelit, first-person.
- Siklus waktu 24 jam + pencahayaan matahari dinamis + cuaca acak.
- Mode warna: Jelajah (topografi), Ekonomi (skor provinsi), Iklim (zona latitude).
- HUD realtime: koordinat, elevasi, lokasi, provinsi, statistik.

## Cara jalankan

Perlu HTTP server (bukan `file://`, karena `fetch()` JSON):

```bash
python3 -m http.server 8899
# buka http://localhost:8899
```

Atau buka demo GitHub Pages di atas.

## Regenerate aset

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install Pillow
python3 scripts/build_assets.py
```

Script mengunduh 144 tile elevasi zoom-7 + GeoJSON, lalu menulis:

- `assets/heightmap.png` — Terrarium RGB, 2048×797
- `assets/provmap.png` — ID provinsi di channel merah
- `assets/landmask.png` — daratan=255, laut=0
- `assets/provinces.json` — 38 entri + bbox + ring batas disederhanakan (RDP)

## Kontrol

| Input | Aksi |
|---|---|
| W / ↑ | Maju |
| S / ↓ | Mundur |
| A / ← | Belok kiri |
| D / → | Belok kanan |
| Shift | Lari |
| Klik peta | Teleport ke titik |
| 1 / 2 / 3 | Mode Jelajah / Ekonomi / Iklim |
| C | Ganti kamera |

## Lisensi

Kode: MIT. Aset turunan: MIT (GeoJSON) + [AWS Terrain Tiles terms](https://registry.opendata.aws/terrain-tiles/) (public-domain-ish open data, atribusi SRTM et al.). three.js: MIT.


## Mode Kota (GTA/Sims-like) — baru

Pilih kota di panel **KOTA**, klik **Masuk Kota**. Kamu jalan di kota asli:

- **Gedung & jalan asli** dari OpenStreetMap (Jakarta, Bandung, Yogyakarta, Surabaya, Semarang, Denpasar) — 900 bangunan + 700 ruas jalan per kota, diekstrak dari Overpass OSM.
- **Karakter** jalan pakai WASD, Shift lari. **30 pedestrian + 14 mobil** bergerak otomatis, tumpukan sampah, minimarket, siklus siang/malam.
- **Tebak Lokasi**: foto jalan asli dari **KartaView** (bukan Google Street View — ToS Google melarang) — klik pin di mini-peta Indonesia, dapat poin kalau tepat.

### Kenapa bukan Google Maps / Street View?

Google Maps ToS §3.2.3 melarang scraping tile dan pembuatan model 3D dari kontennya. Google Street View ToS melarang mendownload/menyalin/membuat karya turunan dari imagery. Semua visual di game ini pakai data open:

- Terrain: AWS Terrain Tiles (SRTM), public domain
- Batas provinsi: GeoJSON MIT
- Gedung/jalan: © OpenStreetMap contributors (ODbL)
- Foto jalan: © KartaView contributors (CC BY-SA 2.0)

Regenerate aset kota:
```
python3 scripts/build_assets.py     # terrain + provinsi
python3 scripts/build_city_assets.py  # kota (butuh city_<nama>.json dari Overpass)
```

Kredit lengkap ada di panel game dan file `assets/cities.json`.

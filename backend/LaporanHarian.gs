/**
 * Laporan Kinerja Harian per bidang - berkas tambahan untuk proyek Apps Script "Registrasi Lapas Sukamiskin".
 * Dipakai oleh laporan.html.
 *
 * Pemasangan:
 *  1. Tambahkan berkas ini sebagai LaporanHarian.gs di proyek Apps Script.
 *  2. Di Kode.gs ubah satu baris di doPost (lihat backend/Kode.laporan.diff).
 *  3. Jalankan lhSiapkan() sekali dari editor. Alamat Sheet berisi PIN tiap bidang muncul di log.
 *  4. Terapkan > Kelola deployment > edit > Versi baru (URL tetap).
 *  5. Di laporan.html ubah TERPASANG menjadi true.
 *
 * Data dan PIN ada di Sheet terpisah, bukan di Sheet situs utama. Foto ada di folder Drive terpisah dan tidak dibagikan.
 */

const LH_BIDANG = {
  admin: 'Admin', tu: 'Bagian Tata Usaha', kplp: 'KPLP', bina: 'Bidang Pembinaan',
  giatja: 'Bidang Kegiatan Kerja', kamtib: 'Bidang Administrasi Kamtib'
};
// seksi: bidang pemiliknya. PIN bidang membuka semua seksi di bawahnya.
const LH_SEKSI = {
  kepeg: 'tu', keu: 'tu', umum: 'tu', jaga: 'kplp', reg: 'bina', bimkemas: 'bina', rawat: 'bina',
  bimker: 'giatja', sarana: 'giatja', hasil: 'giatja', aman: 'kamtib', peltatib: 'kamtib'
};
const LH_MAKS_FOTO = 4;

/* Jalankan sekali dari editor. Membuat Sheet dan folder foto khusus laporan, lalu mencatat alamat Sheet di log. */
function lhSiapkan() {
  const p = PropertiesService.getScriptProperties();
  let ss = p.getProperty('LH_SHEET') ? SpreadsheetApp.openById(p.getProperty('LH_SHEET')) : null;
  if (!ss) { ss = SpreadsheetApp.create('Laporan Kinerja Harian'); p.setProperty('LH_SHEET', ss.getId()); }
  if (!ss.getSheetByName('Laporan')) {
    const s = ss.insertSheet('Laporan');
    s.getRange('A:E').setNumberFormat('@');
    s.appendRow(['Tanggal', 'Seksi', 'Isi', 'Petugas', 'Disimpan']);
    s.setFrozenRows(1);
  }
  if (!ss.getSheetByName('PIN')) {
    const s = ss.insertSheet('PIN');
    s.getRange('A:C').setNumberFormat('@');
    s.appendRow(['Kode', 'Bidang', 'PIN']);
    s.setFrozenRows(1);
  }
  const sp = ss.getSheetByName('PIN'), sudah = sp.getDataRange().getDisplayValues().map(b => b[0]);
  Object.keys(LH_BIDANG).forEach(k => { if (sudah.indexOf(k) < 0) sp.appendRow([k, LH_BIDANG[k], lhPinBaru_()]); });
  if (!p.getProperty('LH_FOLDER')) p.setProperty('LH_FOLDER', DriveApp.createFolder('Foto Laporan Kinerja Harian').getId());
  Logger.log('Buka tab PIN di: ' + ss.getUrl());
}

/* pintu masuk, dipanggil dari doPost untuk operasi berawalan 'lh.' */
function laporanHarian_(b) {
  try {
    const op = String(b.op || '').slice(3), x = b.args || {}, a = Array.isArray(x.a) ? x.a : [];
    const f = { masuk: lhMasuk_, ambil: lhAmbil_, sebelumnya: lhSebelumnya_, simpan: lhSimpan_, unggah: lhUnggah_, foto: lhFoto_ };
    if (!Object.prototype.hasOwnProperty.call(f, op)) throw new Error('Operasi tidak dikenal.');
    return { ok: true, data: f[op].apply(null, [String(x.bidang || ''), String(b.kode || '')].concat(a)) };
  } catch (e) {
    return { error: { code: 'lh', message: String(e && e.message || e) } };
  }
}

function lhPinBaru_() {
  const hex = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  return String(parseInt(hex, 16) % 1000000).padStart(6, '0');
}

/* ---------- pemeriksaan ---------- */
function lhCek_(kode, pin) {
  if (!Object.prototype.hasOwnProperty.call(LH_BIDANG, kode)) throw new Error('Bidang tidak dikenal.');
  const c = CacheService.getScriptCache(), kunci = 'lhgagal_' + kode;
  const gagal = Number(c.get(kunci) || 0);
  if (gagal >= 10) throw new Error('Terlalu banyak PIN salah. Coba lagi 15 menit lagi.');
  const baris = lhSheet_().getSheetByName('PIN').getDataRange().getDisplayValues();
  const benar = baris.some(r => r[0] === kode && r[2] !== '' && r[2] === String(pin));
  if (!benar) { c.put(kunci, String(gagal + 1), 900); throw new Error('PIN salah.'); }
}
function lhCekTulis_(kode, pin, tgl, target) {
  lhCek_(kode, pin); lhCekTgl_(tgl);
  if (!Object.prototype.hasOwnProperty.call(LH_SEKSI, target)) throw new Error('Seksi tidak dikenal.');
  if (kode !== 'admin' && kode !== LH_SEKSI[target]) throw new Error('PIN ini hanya untuk ' + LH_BIDANG[kode] + '.');
}
function lhCekTgl_(t) { if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error('Tanggal tidak benar.'); }

/* ---------- dipanggil dari halaman ---------- */
function lhMasuk_(kode, pin) { lhCek_(kode, pin); return { nama: LH_BIDANG[kode] }; }

function lhAmbil_(kode, pin, tgl) {
  lhCek_(kode, pin); lhCekTgl_(tgl);
  const hasil = {};
  lhBaris_().forEach(r => { if (r[0] === tgl) hasil[r[1]] = lhIsi_(r); });
  return hasil;
}

function lhSebelumnya_(kode, pin, tgl, target) {
  lhCekTulis_(kode, pin, tgl, target);
  const b = lhBaris_().filter(r => r[1] === target && r[0] < tgl).sort((a, z) => a[0] < z[0] ? 1 : -1)[0];
  return b ? { tanggal: b[0], angka: lhIsi_(b).angka || {} } : null;
}

function lhSimpan_(kode, pin, tgl, target, data) {
  lhCekTulis_(kode, pin, tgl, target);
  const bersih = {
    angka: data.angka || {},
    kegiatan: (data.kegiatan || []).slice(0, 20).map(t => String(t).slice(0, 200)),
    foto: (data.foto || []).slice(0, LH_MAKS_FOTO).map(f => ({ id: String(f.id), ket: String(f.ket || '').slice(0, 80) }))
  };
  const teks = JSON.stringify(bersih);
  if (teks.length > 45000) throw new Error('Isian terlalu panjang.');
  const waktu = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm');
  const petugas = String(data.petugas || '').slice(0, 60);
  const kunci = LockService.getScriptLock(); kunci.waitLock(20000);
  try {
    const s = lhSheet_().getSheetByName('Laporan');
    const i = lhBaris_().findIndex(r => r[0] === tgl && r[1] === target);
    const n = i < 0 ? s.getLastRow() + 1 : i + 2;
    s.getRange(n, 1, 1, 5).setNumberFormat('@').setValues([[tgl, target, teks, petugas, waktu]]);
    SpreadsheetApp.flush();
  } finally { kunci.releaseLock(); }
  return Object.assign(bersih, { petugas: petugas, waktu: waktu });
}

function lhUnggah_(kode, pin, tgl, target, b64) {
  lhCekTulis_(kode, pin, tgl, target);
  if (String(b64).length > 6000000) throw new Error('Foto terlalu besar.');
  const byte = Utilities.base64Decode(b64);
  if ((byte[0] & 255) !== 0xFF || (byte[1] & 255) !== 0xD8) throw new Error('Berkas bukan foto JPG.');
  const nama = tgl + '_' + target + '_' + Utilities.formatDate(new Date(), 'Asia/Jakarta', 'HHmmss') + '.jpg';
  return lhFolder_().createFile(Utilities.newBlob(byte, 'image/jpeg', nama)).getId();
}

function lhFoto_(kode, pin, id) {
  lhCek_(kode, pin);
  const f = DriveApp.getFileById(String(id)), asal = f.getParents();
  let boleh = false;
  while (asal.hasNext()) if (asal.next().getId() === lhFolder_().getId()) boleh = true;
  if (!boleh) throw new Error('Foto tidak ditemukan.');
  return 'data:image/jpeg;base64,' + Utilities.base64Encode(f.getBlob().getBytes());
}

/* ---------- pembantu ---------- */
function lhSheet_() { return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('LH_SHEET')); }
function lhFolder_() { return DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('LH_FOLDER')); }
function lhBaris_() { return lhSheet_().getSheetByName('Laporan').getDataRange().getDisplayValues().slice(1); }
function lhIsi_(r) { return Object.assign(JSON.parse(r[2]), { petugas: r[3], waktu: r[4] }); }

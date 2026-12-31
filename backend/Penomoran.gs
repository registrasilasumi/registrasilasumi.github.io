/**
 * Administrasi Penomoran Surat - berkas tambahan untuk proyek Apps Script "Registrasi Lapas Sukamiskin".
 *
 * Pemasangan:
 *  1. Tambahkan berkas ini sebagai Penomoran.gs di proyek Apps Script.
 *  2. Ubah Kode.gs sesuai backend/Kode.penomoran.diff.
 *  3. Isi Script property KODE_NOMOR dengan kode akses khusus nomor surat. Jangan tulis nilainya di repo ini.
 *  4. Isi Script property KODE_ADMIN dengan kode admin pembuka buku nomor. Selama kosong, kode editor yang bisa membukanya.
 *  5. Terapkan > Kelola deployment > edit > Versi baru (URL tetap).
 *
 * Nomor urut dihitung di sini, di dalam kunci skrip, supaya dua orang tidak mendapat nomor yang sama.
 * Urutan dihitung per kode surat per tahun. Nomor surat yang dihapus tidak dipakai ulang.
 * Surat dicatat di sheet 'surat_keluar', terpisah dari 'docs': jumlahnya ribuan per tahun, jadi tidak ikut snapshot situs utama.
 * Surat masuk dicatat di sheet 'surat_masuk' dengan nomor agenda otomatis, satu urutan per tahun terima.
 * Format dan nomor terakhir ada di Script property NOMOR_ATUR: { format: {sk, lain}, akhir: {'kode|tahun': n}, keluar: {'kode|tahun': n}, masuk: {tahun: n} }.
 */

var NOMOR_FORMAT = { sk: 'WP.11.PAS.2/{urut}/{kode}/{tahun}', lain: 'WP.11.PAS.2/{kode}/{urut}' };
var NOMOR_KODE = /^[A-Z]{2}(\.\d{2}){1,3}$/;
var NOMOR_KOLOM = ['id', 'tanggal', 'kode', 'urut', 'nomor', 'alamat', 'perihal', 'keterangan', 'dibuat'];
var MASUK_KOLOM = ['id', 'diterima', 'agenda', 'nomor', 'tanggal', 'asal', 'perihal', 'dibuat'];
var NOMOR_BARU = '2026'; // mulai tahun ini semua kode dimulai dari 1, kecuali nomor terakhirnya diisi. Tahun sebelumnya wajib diisi dulu.

// Editor boleh semua. Kode khusus nomor surat (KODE_NOMOR) dan kode agenda sidang tidak bisa menghapus atau mengatur nomor terakhir.
var NOMOR_IZIN = { viewer: ['nomorlist', 'nomormasuklist'], nomor: ['nomorlist', 'nomormasuklist', 'nomorbuat', 'nomorubah', 'nomormasukbuat', 'nomormasukubah'] };
NOMOR_IZIN.sidang = NOMOR_IZIN.nomor; // kode agenda sidang (KODE_SIDANG) juga memakai menu nomor surat

function nomorSalah_(m) { return { error: { code: 'invalid_argument', message: m } }; }

/* Buku nomor surat keluar dikunci: isinya hanya dikirim, diubah, dan dihapus bila kode admin (args.admin) cocok dengan KODE_ADMIN.
   Selama KODE_ADMIN kosong, kode editor dianggap admin. Hasil: true, false (belum memasukkan kode), atau { error }. */
function nomorAdmin_(kode, role) {
  var ad = prop_('KODE_ADMIN');
  if (!ad) return role === 'editor';
  if (!kode) return false;
  var cache = CacheService.getScriptCache(), n = parseInt(cache.get('gagal_admin') || '0', 10);
  if (n >= 10) return nomorSalah_('Terlalu banyak percobaan kode admin yang salah. Tunggu 10 menit lalu coba lagi.');
  if (sama_(kode, ad)) return true;
  cache.put('gagal_admin', String(n + 1), 600);
  return nomorSalah_('Kode admin salah.');
}

function penomoran_(op, a, role) {
  a = a || {};
  if (role !== 'editor' && (NOMOR_IZIN[role] || []).indexOf(op) < 0) return { error: { code: 'not_granted', message: 'Kode ini tidak punya izin untuk tindakan ini di menu nomor surat.' } };
  if (op === 'nomorlist' || op === 'nomorubah' || op === 'nomorhapus') {
    var admin = nomorAdmin_(a.admin, role);
    if (admin.error) return admin;
    if (op === 'nomorlist') return admin ? nomorList_(a) : nomorTerkunci_(role);
    if (!admin) return nomorSalah_('Buku nomor dikunci. Hanya admin yang bisa mengubahnya.');
  }
  if (op === 'nomormasuklist') return masukList_(a);
  var f = { nomorbuat: nomorBuat_, nomoratur: nomorAtur_, nomorubah: nomorUbah_, nomorhapus: nomorHapus_, nomormasukbuat: masukBuat_, nomormasukubah: masukUbah_, nomormasukhapus: masukHapus_ }[op];
  if (!f) return nomorSalah_('Operasi tidak dikenal.');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var r = f(a);
    SpreadsheetApp.flush(); // tulisan harus sampai ke sheet sebelum kunci dilepas
    if (r.ok) PropertiesService.getScriptProperties().setProperty('NOMOR_VER', String(new Date().getTime()));
    return r;
  } finally { lock.releaseLock(); }
}

function nomorBuka_(nama, kolom) {
  var ss = SpreadsheetApp.openById(prop_('SHEET_ID')), sh = ss.getSheetByName(nama);
  if (!sh) { sh = ss.insertSheet(nama); sh.appendRow(kolom); sh.setFrozenRows(1); }
  return sh;
}
function nomorSheet_() { return nomorBuka_('surat_keluar', NOMOR_KOLOM); }
function masukSheet_() { return nomorBuka_('surat_masuk', MASUK_KOLOM); }
function nomorBacaAtur_() { var o = JSON.parse(prop_('NOMOR_ATUR') || '{}'); return { format: o.format || {}, akhir: o.akhir || {}, keluar: o.keluar || {}, masuk: o.masuk || {} }; }
function nomorTulisAtur_(o) { PropertiesService.getScriptProperties().setProperty('NOMOR_ATUR', JSON.stringify(o)); }
function nomorObj_(r) { return { id: kunci_(r[0]), tgl: kunci_(r[1]), kode: String(r[2]), urut: Number(r[3]), nomor: String(r[4]), alamat: String(r[5]), ket: String(r[6]), cat: String(r[7]), at: String(r[8]) }; }
function nomorTeks_(v, maks) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maks); }
function nomorCari_(sh, id) {
  var last = sh.getLastRow();
  if (!id || last < 2) return -1;
  var v = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = v.length - 1; i >= 0; i--) if (kunci_(v[i][0]) === id) return i + 2;
  return -1;
}

// Jawaban nomorlist untuk selain admin: tanpa isi buku. Nomor terakhir hanya untuk editor, yang boleh mengaturnya.
function nomorTerkunci_(role) {
  var o = nomorBacaAtur_();
  return { ok: true, terkunci: true, surat: [], total: 0, semua: 0, bulan: [], kodes: [], atur: { format: o.format, akhir: role === 'editor' ? o.akhir : {} }, mulai: NOMOR_BARU };
}

/* args: { bulan: 'yyyy-MM' atau '', kode, q, ver }. Paling banyak 300 surat terbaru; total tetap dihitung semua. */
function nomorList_(a) {
  var ver = prop_('NOMOR_VER') || '0';
  if (a.ver && String(a.ver) === ver) return { ok: true, ver: ver, sama: true };
  var sh = nomorSheet_(), last = sh.getLastRow(), v = last < 2 ? [] : sh.getRange(2, 1, last - 1, NOMOR_KOLOM.length).getValues();
  var bulan = {}, kodes = {}, cocok = [], q = nomorTeks_(a.q, 100).toLowerCase(), total = 0;
  for (var i = v.length - 1; i >= 0; i--) {
    var x = nomorObj_(v[i]);
    bulan[x.tgl.slice(0, 7)] = 1; kodes[x.kode] = 1;
    if (a.bulan && x.tgl.slice(0, 7) !== a.bulan || a.kode && x.kode !== a.kode) continue;
    if (q && (x.ket + ' ' + x.nomor + ' ' + x.alamat + ' ' + x.cat).toLowerCase().indexOf(q) < 0) continue;
    total++;
    if (cocok.length < 300) cocok.push(x);
  }
  var o = nomorBacaAtur_();
  return { ok: true, ver: ver, surat: cocok, total: total, semua: v.length, bulan: Object.keys(bulan).sort().reverse(), kodes: Object.keys(kodes).sort(), atur: { format: o.format, akhir: o.akhir }, mulai: NOMOR_BARU };
}

/* args: { tgl: 'yyyy-MM-dd', items: [{ id, kode, ket, alamat, cat, sk }] }. Aman diulang: id yang sudah bernomor dikembalikan apa adanya. */
function nomorBuat_(a) {
  var tgl = String(a.tgl || ''), items = a.items, i;
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(tgl)) return nomorSalah_('Tanggal surat tidak valid.');
  if (!Array.isArray(items) || !items.length || items.length > 200) return nomorSalah_('Jumlah surat harus 1 sampai 200.');
  var tahun = tgl.slice(0, 4), sh = nomorSheet_(), last = sh.getLastRow(), o = nomorBacaAtur_(), now = new Date().toISOString();
  var ada = {}, dari = Math.max(2, last - 999); // permintaan ulang selalu menyusul cepat, cukup periksa 1000 surat terakhir
  if (last >= 2) sh.getRange(dari, 1, last - dari + 1, NOMOR_KOLOM.length).getValues().forEach(function (r) { var x = nomorObj_(r); ada[x.id] = x; });
  var baru = [], hasil = [], pakai = {}, dilihat = {};
  for (i = 0; i < items.length; i++) {
    var it = items[i] || {}, id = String(it.id || ''), kode = String(it.kode || ''), ket = nomorTeks_(it.ket, 500);
    if (!NAMA_OK.test(id) || dilihat[id]) return nomorSalah_('Id surat tidak valid.');
    dilihat[id] = 1;
    if (!ket) return nomorSalah_('Perihal surat masih kosong.');
    if (!NOMOR_KODE.test(kode)) return nomorSalah_('Kode surat untuk "' + ket.slice(0, 60) + '" belum benar. Contoh: PK.02.02.');
    if (ada[id]) { hasil.push({ nomor: ada[id].nomor, ket: ada[id].ket }); continue; }
    var k = kode + '|' + tahun;
    if (pakai[k] == null) {
      if (o.akhir[k] == null && tahun < NOMOR_BARU) return nomorSalah_('Nomor terakhir ' + kode + ' tahun ' + tahun + ' belum diatur. Isi dulu di bagian Nomor terakhir.');
      pakai[k] = Math.max(o.akhir[k] || 0, o.keluar[k] || 0);
    }
    var urut = ++pakai[k], f = it.sk ? (o.format.sk || NOMOR_FORMAT.sk) : (o.format.lain || NOMOR_FORMAT.lain);
    var nomor = f.split('{urut}').join(String(urut)).split('{kode}').join(kode).split('{tahun}').join(tahun);
    baru.push([id, tgl, kode, String(urut), nomor, nomorTeks_(it.alamat, 200), ket, nomorTeks_(it.cat, 200), now]);
    hasil.push({ nomor: nomor, ket: ket });
  }
  if (baru.length) {
    for (var p in pakai) o.akhir[p] = o.keluar[p] = pakai[p];
    nomorTulisAtur_(o); // penghitung dulu: bila langkah berikutnya gagal, nomor terlewat, bukan ganda
    var rg = sh.getRange(last + 1, 1, baru.length, NOMOR_KOLOM.length);
    rg.setNumberFormat('@'); // teks, supaya tanggal tidak diubah Sheets dan perihal berawalan "=" tidak menjadi rumus
    rg.setValues(baru);
  }
  return { ok: true, hasil: hasil };
}

/* args: { tahun, akhir: { kode: nomor terakhir }, format: { sk, lain } } */
function nomorAtur_(a) {
  var tahun = String(a.tahun || ''), o = nomorBacaAtur_(), akhir = a.akhir || {}, f = a.format || {}, k;
  if (!/^20\d{2}$/.test(tahun)) return nomorSalah_('Tahun tidak valid.');
  for (k in akhir) {
    var n = Number(akhir[k]), kk = k + '|' + tahun;
    if (!NOMOR_KODE.test(k)) return nomorSalah_('Kode surat tidak valid: ' + k + '. Contoh: PK.02.02.');
    if (!(n >= 0 && n <= 999999) || n !== Math.floor(n)) return nomorSalah_('Nomor terakhir ' + k + ' harus berupa angka.');
    if (n < (o.keluar[kk] || 0)) return nomorSalah_('Nomor terakhir ' + k + ' tidak boleh di bawah ' + o.keluar[kk] + ' karena nomor itu sudah keluar.');
    o.akhir[kk] = n;
  }
  for (k in NOMOR_FORMAT) if (f[k] != null) {
    var s = String(f[k]).trim();
    if (s.indexOf('{urut}') < 0 || s.indexOf('{kode}') < 0 || s.length > 100) return nomorSalah_('Format nomor harus memuat {urut} dan {kode}.');
    o.format[k] = s;
  }
  nomorTulisAtur_(o);
  return { ok: true };
}

/* args: { id, tgl, ket, alamat, cat }. Nomor dan kode tidak bisa diubah. */
function nomorUbah_(a) {
  var sh = nomorSheet_(), row = nomorCari_(sh, String(a.id || '')), tgl = String(a.tgl || ''), ket = nomorTeks_(a.ket, 500);
  if (row < 0) return nomorSalah_('Surat tidak ditemukan.');
  var rg = sh.getRange(row, 1, 1, NOMOR_KOLOM.length), r = rg.getValues()[0], x = nomorObj_(r);
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(tgl) || tgl.slice(0, 4) !== x.tgl.slice(0, 4)) return nomorSalah_('Tanggal harus tetap di tahun ' + x.tgl.slice(0, 4) + ' karena nomornya milik tahun itu.');
  if (!ket) return nomorSalah_('Perihal surat masih kosong.');
  rg.setNumberFormat('@');
  rg.setValues([[x.id, tgl, x.kode, String(x.urut), x.nomor, nomorTeks_(a.alamat, 200), ket, nomorTeks_(a.cat, 200), x.at]]);
  return { ok: true };
}

function nomorHapus_(a) {
  var sh = nomorSheet_(), row = nomorCari_(sh, String(a.id || ''));
  if (row > 0) sh.deleteRow(row);
  return { ok: true };
}

/* ---------- surat masuk ---------- */
function masukObj_(r) { return { id: kunci_(r[0]), terima: kunci_(r[1]), agenda: Number(r[2]), nomor: String(r[3]), tgl: kunci_(r[4]), asal: String(r[5]), ket: String(r[6]), at: String(r[7]) }; }
function masukIsi_(a) {
  var x = { nomor: nomorTeks_(a.nomor, 200), tgl: String(a.tgl || ''), asal: nomorTeks_(a.asal, 200), ket: nomorTeks_(a.ket, 500) };
  if (!x.asal) return nomorSalah_('Asal surat masih kosong.');
  if (!x.ket) return nomorSalah_('Perihal surat masih kosong.');
  if (x.tgl && !/^20\d{2}-\d{2}-\d{2}$/.test(x.tgl)) return nomorSalah_('Tanggal surat tidak valid.');
  return x;
}
function masukTulis_(sh, row, x) {
  var rg = sh.getRange(row, 1, 1, MASUK_KOLOM.length);
  rg.setNumberFormat('@');
  rg.setValues([[x.id, x.terima, String(x.agenda), x.nomor, x.tgl, x.asal, x.ket, x.at]]);
}

/* args: { q }. Paling banyak 300 surat terbaru; total tetap dihitung semua. */
function masukList_(a) {
  var sh = masukSheet_(), last = sh.getLastRow(), v = last < 2 ? [] : sh.getRange(2, 1, last - 1, MASUK_KOLOM.length).getValues();
  var q = nomorTeks_(a.q, 100).toLowerCase(), cocok = [], total = 0;
  for (var i = v.length - 1; i >= 0; i--) {
    var x = masukObj_(v[i]);
    if (q && (x.ket + ' ' + x.nomor + ' ' + x.asal).toLowerCase().indexOf(q) < 0) continue;
    total++;
    if (cocok.length < 300) cocok.push(x);
  }
  return { ok: true, surat: cocok, total: total, semua: v.length };
}

/* args: { id, terima, nomor, tgl, asal, ket }. Aman diulang: id yang sudah tercatat dikembalikan apa adanya. */
function masukBuat_(a) {
  var id = String(a.id || ''), terima = String(a.terima || ''), x = masukIsi_(a);
  if (x.error) return x;
  if (!NAMA_OK.test(id)) return nomorSalah_('Id surat tidak valid.');
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(terima)) return nomorSalah_('Tanggal terima tidak valid.');
  var sh = masukSheet_(), row = nomorCari_(sh, id), tahun = terima.slice(0, 4), o = nomorBacaAtur_();
  if (row > 0) return { ok: true, agenda: masukObj_(sh.getRange(row, 1, 1, MASUK_KOLOM.length).getValues()[0]).agenda };
  x.id = id; x.terima = terima; x.at = new Date().toISOString();
  x.agenda = o.masuk[tahun] = (o.masuk[tahun] || 0) + 1;
  nomorTulisAtur_(o);
  masukTulis_(sh, sh.getLastRow() + 1, x);
  return { ok: true, agenda: x.agenda };
}

/* args: { id, nomor, tgl, asal, ket }. Nomor agenda dan tanggal terima tidak bisa diubah. */
function masukUbah_(a) {
  var sh = masukSheet_(), row = nomorCari_(sh, String(a.id || '')), x = masukIsi_(a);
  if (row < 0) return nomorSalah_('Surat tidak ditemukan.');
  if (x.error) return x;
  var lama = masukObj_(sh.getRange(row, 1, 1, MASUK_KOLOM.length).getValues()[0]);
  x.id = lama.id; x.terima = lama.terima; x.agenda = lama.agenda; x.at = lama.at;
  masukTulis_(sh, row, x);
  return { ok: true };
}

function masukHapus_(a) {
  var sh = masukSheet_(), row = nomorCari_(sh, String(a.id || ''));
  if (row > 0) sh.deleteRow(row);
  return { ok: true };
}

/**
 * Administrasi Penomoran Surat - berkas tambahan untuk proyek Apps Script "Registrasi Lapas Sukamiskin".
 *
 * Pemasangan:
 *  1. Tambahkan berkas ini sebagai Penomoran.gs di proyek Apps Script.
 *  2. Di Kode.gs, dalam api(), tambahkan satu baris sebelum pemeriksaan 'kirimform' (lihat backend/Kode.penomoran.diff).
 *  3. Terapkan > Kelola deployment > edit > Versi baru (URL tetap).
 *  4. Di website, menu Administrasi Penomoran Surat > Pengaturan nomor: isi nomor terakhir tiap kode surat.
 *
 * Nomor urut dihitung di sini, di dalam kunci skrip, supaya dua orang tidak mendapat nomor yang sama.
 * Data ada di sheet 'docs': koleksi 'nomor' (satu baris per surat) dan 'nomoratur/atur' (format dan nomor terakhir).
 * Urutan dihitung per kode surat per tahun. Nomor surat yang dihapus tidak dipakai ulang.
 */

var NOMOR_FORMAT = { sk: 'WP.11.PAS.2/{urut}/{kode}/{tahun}', lain: 'WP.11.PAS.2/{kode}/{urut}' };
var NOMOR_KODE = /^[A-Z]{2}(\.\d{2}){1,3}$/;

function nomorSalah_(m) { return { error: { code: 'invalid_argument', message: m } }; }

function penomoran_(op, a) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var r = op === 'nomorbuat' ? nomorBuat_(a || {}) : nomorAtur_(a || {});
    SpreadsheetApp.flush(); // tulisan harus sampai ke sheet sebelum kunci dilepas
    if (r.ok) naik_();
    return r;
  } finally { lock.releaseLock(); }
}

/* Hasil: { atur, baris (baris pengaturan, -1 bila belum ada), surat (id -> data), maks (kode|tahun -> urut tertinggi) } */
function nomorBaca_(sh) {
  var last = sh.getLastRow(), o = { atur: { format: {}, akhir: {} }, baris: -1, surat: {}, maks: {} };
  if (last < 2) return o;
  var v = sh.getRange(2, 1, last - 1, 3).getValues();
  for (var i = 0; i < v.length; i++) {
    var c = String(v[i][0]);
    if (c !== 'nomor' && c !== 'nomoratur') continue;
    var d = JSON.parse(v[i][2]); // baris rusak harus menggagalkan, bukan dilewati: melewatinya bisa memberi nomor ganda
    if (c === 'nomoratur') { o.atur = { format: d.format || {}, akhir: d.akhir || {} }; o.baris = i + 2; continue; }
    o.surat[kunci_(v[i][1])] = d;
    if (d.urut) { var k = d.kode + '|' + d.tahun; o.maks[k] = Math.max(o.maks[k] || 0, d.urut); }
  }
  return o;
}

function nomorTulisAtur_(sh, o) {
  var row = o.baris > 0 ? o.baris : Math.max(sh.getLastRow(), 1) + 1, rg = sh.getRange(row, 1, 1, 4);
  rg.setNumberFormat('@');
  rg.setValues([['nomoratur', 'atur', JSON.stringify(o.atur), new Date().toISOString()]]);
}

/* args: { tgl: 'yyyy-MM-dd', items: [{ id, kode, jenis, ket, sk }] }. Aman diulang: id yang sudah bernomor dikembalikan apa adanya. */
function nomorBuat_(a) {
  var tgl = String(a.tgl || ''), items = a.items, i;
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(tgl)) return nomorSalah_('Tanggal surat tidak valid.');
  if (!Array.isArray(items) || !items.length || items.length > 200) return nomorSalah_('Jumlah surat harus 1 sampai 200.');
  var tahun = tgl.slice(0, 4), sh = sheet_(), o = nomorBaca_(sh), now = new Date().toISOString(), baru = [], hasil = [], pakai = {}, dilihat = {};
  for (i = 0; i < items.length; i++) {
    var it = items[i] || {}, id = String(it.id || ''), kode = String(it.kode || ''), ket = String(it.ket || '').trim();
    if (!NAMA_OK.test(id) || dilihat[id]) return nomorSalah_('Id surat tidak valid.');
    dilihat[id] = 1;
    if (!ket || ket.length > 500) return nomorSalah_('Perihal surat kosong atau terlalu panjang.');
    if (!NOMOR_KODE.test(kode)) return nomorSalah_('Kode surat tidak valid. Contoh: PK.02.02.');
    if (o.surat[id]) { hasil.push({ nomor: o.surat[id].nomor, ket: o.surat[id].ket }); continue; }
    var k = kode + '|' + tahun;
    if (pakai[k] == null) {
      var akhir = o.atur.akhir[k];
      if (akhir == null) {
        // Tahun baru mulai dari 1 bila kode ini sudah dipakai tahun sebelumnya
        var lama = Object.keys(o.atur.akhir).some(function (x) { return x.split('|')[0] === kode && x.split('|')[1] < tahun; });
        if (!lama) return nomorSalah_('Nomor terakhir ' + kode + ' tahun ' + tahun + ' belum diatur. Isi dulu di Pengaturan nomor.');
        akhir = 0;
      }
      pakai[k] = Math.max(akhir, o.maks[k] || 0);
    }
    var urut = ++pakai[k], f = it.sk ? (o.atur.format.sk || NOMOR_FORMAT.sk) : (o.atur.format.lain || NOMOR_FORMAT.lain);
    var d = { tgl: tgl, tahun: tahun, kode: kode, urut: urut, jenis: String(it.jenis || '').slice(0, 20), ket: ket, at: now, u: i,
      nomor: f.split('{urut}').join(String(urut)).split('{kode}').join(kode).split('{tahun}').join(tahun) };
    baru.push(['nomor', id, JSON.stringify(d), now]);
    hasil.push({ nomor: d.nomor, ket: ket });
  }
  if (baru.length) {
    for (var p in pakai) o.atur.akhir[p] = pakai[p];
    nomorTulisAtur_(sh, o); // penghitung dulu: bila langkah berikutnya gagal, nomor terlewat, bukan ganda
    var rg = sh.getRange(Math.max(sh.getLastRow(), 1) + 1, 1, baru.length, 4);
    rg.setNumberFormat('@');
    rg.setValues(baru);
  }
  return { ok: true, hasil: hasil };
}

/* args: { tahun, akhir: { kode: nomor terakhir }, format: { sk, lain } } */
function nomorAtur_(a) {
  var tahun = String(a.tahun || ''), sh = sheet_(), o = nomorBaca_(sh), akhir = a.akhir || {}, f = a.format || {}, k;
  if (!/^20\d{2}$/.test(tahun)) return nomorSalah_('Tahun tidak valid.');
  for (k in akhir) {
    var n = Number(akhir[k]), kk = k + '|' + tahun;
    if (!NOMOR_KODE.test(k)) return nomorSalah_('Kode surat tidak valid: ' + k + '. Contoh: PK.02.02.');
    if (!(n >= 0 && n <= 999999) || n !== Math.floor(n)) return nomorSalah_('Nomor terakhir ' + k + ' harus berupa angka.');
    if (n < (o.maks[kk] || 0)) return nomorSalah_('Nomor terakhir ' + k + ' tidak boleh di bawah ' + o.maks[kk] + ' karena nomor itu sudah keluar.');
    o.atur.akhir[kk] = n;
  }
  for (k in NOMOR_FORMAT) if (f[k] != null) {
    var s = String(f[k]).trim();
    if (s.indexOf('{urut}') < 0 || s.indexOf('{kode}') < 0 || s.length > 100) return nomorSalah_('Format nomor harus memuat {urut} dan {kode}.');
    o.atur.format[k] = s;
  }
  nomorTulisAtur_(sh, o);
  return { ok: true };
}

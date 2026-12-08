/* ================================================================
 * admin-script.html - Panel admin realtime
 * ================================================================ */

/* Penampil error global: bila ada kesalahan JavaScript di panel,
 * tampilkan teks errornya di layar (bukan layar putih) agar mudah
 * didiagnosis. */
(function() {
  function tampilError(judul, detail) {
    try {
      var div = document.getElementById('fatalErrorBox');
      if (!div) {
        div = document.createElement('div');
        div.id = 'fatalErrorBox';
        div.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#dc2626;color:#fff;' +
          'padding:14px 18px;font:13px/1.5 monospace;white-space:pre-wrap;word-break:break-word;';
        document.body.appendChild(div);
      }
      div.style.display = 'block';
      div.textContent = judul + '\n' + (detail || '');
    } catch (abaikan) {}
  }
  window.addEventListener('error', function(e) {
    tampilError('Kesalahan JavaScript: ' + (e.message || 'unknown'),
      (e.filename || '') + ' baris ' + (e.lineno || '') + ':' + (e.colno || ''));
  });
  window.addEventListener('unhandledrejection', function(e) {
    var alasan = (e && e.reason && (e.reason.message || e.reason)) || e || '';
    tampilError('Janji gagal (unhandled rejection):', String(alasan));
  });
})();

var ADMIN = {
  token: '',
  username: '',
  nama: '',
  role: 'ADMIN',
  isAdmin: true,
  activeTab: 'soal',
  questions: [],
  teachers: [],
  participants: [],
  rombel: [],
  notifications: [],
  unreadNotif: 0,
  essayDrafts: {},
  autoRefreshId: null,
  refreshBusy: {},
  operationBusy: {},
  settings: null,
  background: null,
  brandingVersion: '',
  brandingSyncId: null,
  brandingBusy: false,
  // PERBAIKAN 3.4: tema aktif dan daftar tema dari server (Pengaturan -> Tema).
  tema: 'navy',
  daftarTema: [],
  // REVISI 2026-09-22 (2 mapel): daftar mapel yang diampu akun ini (maks. 2),
  // diurai dari profil guru / pengaturan server bila tersedia.
  mapelDiampu: []
};

var TAB_META = {
  soal:        { judul: 'Kelola Soal', sub: 'Bank soal, media stimulus, dan import soal' },
  kartusoal:   { judul: 'Kartu Soal', sub: 'Kisi-kisi butir soal untuk STS dan SAS' },
  banksoal:    { judul: 'Bank Soal', sub: 'Import soal dan kelola bank soal' },
  monitor:     { judul: 'Monitor Peserta', sub: 'Pemantauan peserta ujian secara realtime' },
  pelanggaran: { judul: 'Pelanggaran', sub: 'Log kecurangan dan tindakan sistem' },
  uraian:      { judul: 'Nilai Uraian', sub: 'Penilaian manual jawaban uraian sebelum export' },
  hasil:       { judul: 'Hasil Ujian', sub: 'Nilai, KKM, dan status Tuntas/Remedial peserta' },
  rekap:       { judul: 'Rekap Kelas', sub: 'Ringkasan pencapaian setiap kelas' },
  export:      { judul: 'Export Laporan', sub: 'Unduh laporan nilai/pelanggaran dan bank soal (Excel/PDF)' },
  peserta:     { judul: 'Data Peserta', sub: 'Validasi peserta dan rombel VII sampai IX' },
  pengguna:    { judul: 'Akun Guru Mapel', sub: 'Kelola akun guru, reset password, dan hapus akun' },
  notifikasi:  { judul: 'Notifikasi', sub: 'Semua informasi aktivitas aplikasi' },
  pengaturan:  { judul: 'Pengaturan', sub: 'Ujian, tampilan, akun, dan pemeliharaan aplikasi' }
};

var ADMIN_STORAGE_KEY = 'ao_admin_session_v3';
var ADMIN_OLD_STORAGE_KEY = 'ao_admin_session_v2';

function getStoredAdminSession_() {
  try {
    var persistent = localStorage.getItem(ADMIN_STORAGE_KEY);
    if (persistent) return persistent;
  } catch (error) {}
  try {
    return sessionStorage.getItem(ADMIN_STORAGE_KEY) || sessionStorage.getItem(ADMIN_OLD_STORAGE_KEY);
  } catch (error) {
    return null;
  }
}

function saveStoredAdminSession_(data) {
  var raw = JSON.stringify(data);
  try {
    localStorage.setItem(ADMIN_STORAGE_KEY, raw);
    sessionStorage.removeItem(ADMIN_OLD_STORAGE_KEY);
    return;
  } catch (error) {}
  try { sessionStorage.setItem(ADMIN_STORAGE_KEY, raw); } catch (error) {}
}

function clearStoredAdminSession_() {
  try {
    localStorage.removeItem(ADMIN_STORAGE_KEY);
    localStorage.removeItem(ADMIN_OLD_STORAGE_KEY);
  } catch (error) {}
  try {
    sessionStorage.removeItem(ADMIN_STORAGE_KEY);
    sessionStorage.removeItem(ADMIN_OLD_STORAGE_KEY);
  } catch (error) {}
}

function adminApi(action, payload, batasMs) {
  var data = payload || {};
  data.action = action;
  if (ADMIN.token) data.adminToken = ADMIN.token;
  return new Promise(function(resolve, reject) {
    var selesai = false;
    // Google Apps Script tidak pernah memanggil handler bila koneksi terputus,
    // sehingga Promise dapat menggantung selamanya. Batas waktu ini membuat
    // kegagalan tampil apa adanya, bukan sebagai pesan umum tanpa sebab.
    var batas = window.setTimeout(function() {
      if (selesai) return;
      selesai = true;
      reject(new Error('Server tidak merespons untuk "' + action +
        '". Periksa koneksi internet, lalu muat ulang halaman. Data mungkin sudah tersimpan.'));
    }, Math.max(5000, Number(batasMs) || 45000));

    google.script.run
      .withSuccessHandler(function(hasil) {
        if (selesai) return;
        selesai = true;
        window.clearTimeout(batas);
        if (hasil === null || hasil === undefined) {
          reject(new Error('Server mengembalikan data kosong untuk "' + action +
            '". Biasanya deployment Web App belum diperbarui ke versi terbaru.'));
          return;
        }
        resolve(hasil);
      })
      .withFailureHandler(function(galat) {
        if (selesai) return;
        selesai = true;
        window.clearTimeout(batas);
        var pesan = (galat && galat.message) ? String(galat.message) : String(galat || '');
        reject(new Error(pesan || 'Panggilan "' + action + '" ditolak server.'));
      })
      .handleApiRequest(data);
  });
}

/*
 * Panggilan BACA yang aman untuk koneksi padat. Hanya mengulang ketika
 * permintaan benar-benar gagal/timeout; jawaban server (success=false)
 * tetap diproses apa adanya oleh pemanggil. Tidak dipakai untuk mutasi.
 */
function adminApiBaca_(action, payload, maksPercobaan) {
  var sisa = Math.max(1, Number(maksPercobaan) || 2);
  var percobaan = 0;
  function coba() {
    percobaan++;
    return adminApi(action, payload).catch(function(error) {
      if (percobaan >= sisa) throw error;
      var jeda = 500 * percobaan;
      return new Promise(function(resolve) { window.setTimeout(resolve, jeda); }).then(coba);
    });
  }
  return coba();
}

/* Pesan kegagalan berkala dibatasi agar tidak menutupi layar tiap 15 detik. */
var DATA_TERTUNDA_TERAKHIR_ = 0;
function tampilkanDataTertunda_(pesan) {
  var sekarang = Date.now();
  if (sekarang - DATA_TERTUNDA_TERAKHIR_ < 60000) return;
  DATA_TERTUNDA_TERAKHIR_ = sekarang;
  if (typeof showToast === 'function') showToast(pesan, 'error');
}

function matikanRiwayatInputPanel_() {
  var ids = [
    'cariSoal','cariKartuSoal','cariMonitor','cariPelanggaran','cariPeserta','cariUraian',
    'cariHasil','cariRekap','cariGuru','filterUraianKelas','filterHasilKelas',
    'exportKelas','gNama','gUsername','gMapel1','gMapel2','gMapel3','gMapel4','egNama',
    'egUsername','egMapel1','egMapel2','egMapel3','egMapel4','epNama','epUsername','epNis',
    'rNama','rWali','pNama','pUsername','pNis','sTahunAjaran','sGuruMapel','sEmail','sUserPeserta','sPasswordPeserta'
  ];
  ids.forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('autocapitalize', 'none');
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('data-lpignore', 'true');
    el.setAttribute('data-1p-ignore', 'true');
  });
  ['gPassword','egPassword','sPasswordCadangan'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.setAttribute('autocomplete', 'new-password');
  });
}

document.addEventListener('DOMContentLoaded', function() {
  matikanRiwayatInputPanel_();
  // Terapkan tema tersimpan secepatnya agar panel tidak berkedip; server
  // menegaskan tema resmi lewat getBootstrapAdmin.
  try {
    var temaTersimpan = localStorage.getItem('siado_tema');
    if (temaTersimpan) document.documentElement.setAttribute('data-theme', temaTersimpan);
  } catch (error) {}
  bindAdminInterface();
  startBrandingSync_();
  if (!terimaHandoffPanel_()) tryRestoreAdminSession();
});

/** Menerapkan tema tampilan pada panel (5 tema profesional). */
function terapkanTemaPanel_() {
  var tema = String(ADMIN.tema || 'navy').toLowerCase();
  try { localStorage.setItem('siado_tema', tema); } catch (error) {}
  document.documentElement.setAttribute('data-theme', tema);
}

/** Daftar tema profesional yang tersedia di panel. */
var DAFTAR_TEMA_ = [
  { id: 'navy', nama: 'Navy Profesional', warna: '#1f6feb', gelap: '#0b1f36' },
  { id: 'emerald', nama: 'Emerald Modern', warna: '#0e9f6e', gelap: '#0b3d2e' },
  { id: 'royal', nama: 'Royal Violet', warna: '#6d28d9', gelap: '#2b1060' },
  { id: 'ocean', nama: 'Ocean Teal', warna: '#0d9488', gelap: '#083344' },
  { id: 'sunset', nama: 'Sunset Coral', warna: '#ea580c', gelap: '#431407' }
];

/** Warna kartu tema (dipakai bila server tidak mengirim kode warnanya). */
function warnaTema_(id) {
  var bawaan = DAFTAR_TEMA_.filter(function(item) { return item.id === String(id).toLowerCase(); })[0];
  return bawaan || { warna: '#1f6feb', gelap: '#0b1f36' };
}

/**
 * PERBAIKAN 3.4: mengisi menu "Tema" pada Pengaturan.
 *
 * Sebelumnya <select id="sTema"> dibiarkan kosong di admin.html dan tidak ada
 * kode yang mengisinya, sehingga 5 pilihan tema tidak pernah muncul. Daftar
 * diambil dari server (result.daftarTema) bila tersedia, dengan cadangan
 * DAFTAR_TEMA_ di sisi panel.
 */
function isiPilihanTema_(temaTerpilih) {
  var pilih = document.getElementById('sTema');
  if (!pilih) return;
  var daftar = (ADMIN.daftarTema && ADMIN.daftarTema.length) ? ADMIN.daftarTema : DAFTAR_TEMA_;
  var aktif = String(temaTerpilih || ADMIN.tema || pilih.value || 'navy').toLowerCase();
  var adaAktif = daftar.some(function(item) { return String(item.id).toLowerCase() === aktif; });
  if (!adaAktif) aktif = String(daftar[0].id).toLowerCase();
  pilih.innerHTML = daftar.map(function(item) {
    var id = String(item.id || '').toLowerCase();
    var nama = escapeAdmin(item.nama || id);
    return '<option value="' + escapeAdmin(id) + '"' + (id === aktif ? ' selected' : '') + '>' + nama + '</option>';
  }).join('');
  pilih.value = aktif;
  gambarKartuTema_(daftar, aktif);
}

/**
 * Menggambar kartu warna tema.
 *
 * PERBAIKAN 3.4b: <select> saja ternyata tidak terlihat jelas di panel
 * (apalagi ketika kosong), sehingga pilihan tema ditampilkan sebagai kartu
 * warna yang dapat diklik. Kartu dan <select> selalu disinkronkan.
 */
function gambarKartuTema_(daftar, aktif) {
  var wadah = document.getElementById('temaGrid');
  if (!wadah) return;
  daftar = (daftar && daftar.length) ? daftar : DAFTAR_TEMA_;
  aktif = String(aktif || ADMIN.tema || 'navy').toLowerCase();
  wadah.innerHTML = daftar.map(function(item) {
    var id = String(item.id || '').toLowerCase();
    var referensi = warnaTema_(id);
    var warna = String(item.warna || referensi.warna);
    var gelap = String(item.gelap || referensi.gelap);
    var terpilih = id === aktif;
    return '<button type="button" class="tema-chip' + (terpilih ? ' aktif' : '') + '"' +
      ' data-tema="' + escapeAdmin(id) + '" role="radio" aria-checked="' + (terpilih ? 'true' : 'false') + '"' +
      ' style="--tema-warna:' + escapeAdmin(warna) + ';--tema-gelap:' + escapeAdmin(gelap) + '">' +
      '<span class="tema-bulat"></span>' +
      '<span class="tema-teks"><span class="tema-nama">' + escapeAdmin(item.nama || id) + '</span>' +
      '<span class="tema-status">' + (terpilih ? 'Sedang dipakai' : 'Pilih tema') + '</span></span>' +
      '<i class="fa-solid fa-circle-check tema-centang"></i></button>';
  }).join('');
}

/** Klik kartu tema: menyorot pilihan, menyamakan select, dan pratinjau langsung. */
function pilihKartuTema_(id) {
  var pilih = document.getElementById('sTema');
  var tema = String(id || '').toLowerCase();
  if (!tema) return;
  if (pilih) pilih.value = tema;
  gambarKartuTema_((ADMIN.daftarTema && ADMIN.daftarTema.length) ? ADMIN.daftarTema : DAFTAR_TEMA_, tema);
  document.documentElement.setAttribute('data-theme', tema);
}

/** Pratinjau tema langsung saat pilihan diganti (belum disimpan ke server). */
function pratinjauTemaAdmin_() {
  var pilih = document.getElementById('sTema');
  if (!pilih || !pilih.value) return;
  pilihKartuTema_(pilih.value);
}

/** Menyimpan tema pilihan admin ke server dan menerapkannya langsung. */
async function simpanTemaAdmin_() {
  var pilih = document.getElementById('sTema');
  if (!pilih) return;
  if (!pilih.value) {
    isiPilihanTema_();
    if (!pilih.value) {
      showToast('Daftar tema belum siap. Muat ulang panel lalu coba lagi.', 'error');
      return;
    }
  }
  try {
    var result = await apiWajib_('simpanTema', { tema: pilih.value });
    ADMIN.tema = result.tema || pilih.value;
    isiPilihanTema_(ADMIN.tema);
    terapkanTemaPanel_();
    showToast(result.message || 'Tema tampilan diterapkan.', 'success');
  } catch (error) {
    // Kembalikan tampilan ke tema resmi bila penyimpanan gagal.
    isiPilihanTema_(ADMIN.tema);
    terapkanTemaPanel_();
    showToast('Tema gagal disimpan: ' + (error.message || ''), 'error');
  }
}

/** Menghapus kode handoff dari address bar agar tidak tersalin/terpakai ulang. */
function bersihkanKodeHandoffUrl_() {
  try {
    if (!window.history || !window.history.replaceState) return;
    var url = new URL(window.location.href);
    if (!url.searchParams.has('hs')) return;
    url.searchParams.delete('hs');
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
  } catch (error) {}
}

/**
 * Menerima sesi panel yang dikirim dari halaman login peserta (login terpadu),
 * sehingga pengguna tidak perlu mengetik password dua kali.
 */
function terimaHandoffPanel_() {
  var data = null;

  // 1) Utama: sesi yang disuntikkan server lewat kode sekali pakai (?hs=...).
  //    Cara ini tetap bekerja walau halaman berpindah iframe atau dibuka dari
  //    domain lain seperti GitHub Pages.
  if (typeof SESI_HANDOFF === 'object' && SESI_HANDOFF && SESI_HANDOFF.adminToken) {
    data = SESI_HANDOFF;
    try { SESI_HANDOFF = null; } catch (bekuError) {}
    bersihkanKodeHandoffUrl_();
  }

  // 2) Cadangan: cara lama lewat sessionStorage, untuk pemasangan yang
  //    halaman login dan panelnya berbagi konteks penyimpanan yang sama.
  if (!data) {
    var raw = null;
    try { raw = sessionStorage.getItem('ao_panel_handoff_v1'); } catch (error) { return false; }
    if (!raw) return false;
    try { sessionStorage.removeItem('ao_panel_handoff_v1'); } catch (error) {}
    try { data = JSON.parse(raw); } catch (parseError) { return false; }
  }

  try {
    if (!data || !data.adminToken) return false;
    if (data.expiresAt && new Date(data.expiresAt).getTime() < Date.now()) return false;
    bersihkanDataAkunPanel_();
    ADMIN.token = data.adminToken;
    ADMIN.username = data.username || '';
    ADMIN.nama = data.nama || data.username || '';
    ADMIN.role = data.role || 'ADMIN';
    saveStoredAdminSession_({ token: ADMIN.token, username: ADMIN.username, nama: ADMIN.nama, role: ADMIN.role });
    // Panel ditampilkan lebih dulu supaya tidak ada kedipan kembali ke layar
    // login sementara data awal masih diambil dari server.
    openAdminPanel_();
    tampilkanMemuatPanel_(true);
    loadAdminBootstrap().catch(function() {
      showToast('Sesi diterima, tetapi data awal belum termuat. Tekan Refresh.', 'error');
    }).then(function() { tampilkanMemuatPanel_(false); });
    return true;
  } catch (error) { return false; }
}

function bindAdminInterface() {
  document.getElementById('adminLoginForm').addEventListener('submit', loginAdminPanel);
  document.getElementById('toggleAdminPassword').addEventListener('click', function() {
    var input = document.getElementById('adminPassword');
    var icon = this.querySelector('i');
    var visible = input.type === 'text';
    input.type = visible ? 'password' : 'text';
    icon.className = visible ? 'fa-regular fa-eye' : 'fa-regular fa-eye-slash';
    this.setAttribute('aria-label', visible ? 'Tampilkan password' : 'Sembunyikan password');
  });
  document.getElementById('adminLogoutButton').addEventListener('click', adminLogout);
  bindPasswordToggle('toggleParticipantNewPassword', 'sPassPeserta', 'password peserta');
  bindPasswordToggle('toggleNewAdminPassword', 'sNewAdminPass', 'password admin baru');
  bindPasswordToggle('toggleConfirmAdminPassword', 'sConfirmAdminPass', 'konfirmasi password admin');

  document.querySelectorAll('.sidebar-link').forEach(function(button) {
    button.addEventListener('click', function() {
      switchAdminTab(this.dataset.tab);
      closeSidebarMobile_();
    });
  });
  var sidebarToggle = document.getElementById('sidebarToggle');
  if (sidebarToggle) sidebarToggle.addEventListener('click', toggleSidebarMobile_);
  var backdrop = document.getElementById('sidebarBackdrop');
  if (backdrop) backdrop.addEventListener('click', closeSidebarMobile_);
  var notifButton = document.getElementById('notifButton');
  if (notifButton) notifButton.addEventListener('click', function() { switchAdminTab('notifikasi'); });

  // Sakelar "Peserta ujian" membawa pengguna kembali ke halaman ujian.
  var modePeserta = document.getElementById('modePeserta');
  if (modePeserta) modePeserta.addEventListener('change', function() {
    if (!this.checked) return;
    var target = urlAplikasiAdmin_('');
    if (!target) {
      this.checked = false;
      setAdminLoginMessage('Alamat halaman peserta tidak dapat ditentukan. Muat ulang halaman lalu coba lagi.', 'error');
      return;
    }
    setAdminLoginMessage('Membuka halaman login peserta...', 'success');
    // Di dalam pembungkus cukup ganti isi bingkai; navigasi lintas domain diblokir.
    if (mintaPembungkusPindahAdmin_(
        (typeof APP_WEB_URL === 'string' ? APP_WEB_URL : ''), '')) {
      window.setTimeout(function() { pindahHalamanAdmin_(target); }, 1200);
      return;
    }
    pindahHalamanAdmin_(target);
  });
  document.getElementById('refreshSoal').addEventListener('click', buatRefresh_('Daftar soal', loadQuestions, function() { return (ADMIN.questions || []).length; }));
  document.getElementById('refreshMonitor').addEventListener('click', buatRefresh_('Monitor peserta', loadMonitor));
  var tombolTutupSemua = document.getElementById('tutupSemuaSesi');
  if (tombolTutupSemua) tombolTutupSemua.addEventListener('click', tutupSemuaSesiMonitor);
  document.getElementById('refreshPelanggaran').addEventListener('click', buatRefresh_('Data pelanggaran', loadViolations));
  bindClick_('refreshDiskualifikasi', buatRefresh_('Daftar diskualifikasi', loadDisqualified));
  bindClick_('pulihkanSemuaDq', pulihkanSemuaPeserta);
  bindClick_('resetDataDq', resetDataDiskualifikasi);
  document.getElementById('refreshHasil').addEventListener('click', buatRefresh_('Hasil ujian', loadResults));
  document.getElementById('refreshUraian').addEventListener('click', buatRefresh_('Nilai uraian', loadEssays));
  document.getElementById('refreshRekap').addEventListener('click', buatRefresh_('Rekap kelas', loadRecap));
  document.getElementById('filterHasilKelas').addEventListener('input', debounce(function() { loadResults(); }, 450));
  document.getElementById('filterUraianKelas').addEventListener('input', debounce(function() { loadEssays(); }, 450));
  document.getElementById('filterUraianPending').addEventListener('change', loadEssays);
  // Pencarian sisi klien: langsung menyaring data yang sudah termuat.
  ikatFilter_('cariSoal', 'input', terapkanFilterSoal_, true);
  ikatFilter_('filterSoalTipe', 'change', terapkanFilterSoal_, false);
  ikatFilter_('filterSoalStatus', 'change', terapkanFilterSoal_, false);
  // Dropdown "Kelas sasaran" pada Bank Soal: penyaringan per soal di sisi klien.
  ikatFilter_('filterSoalTingkat', 'change', terapkanFilterSoal_, false);
  // REVISI 2 mapel: filter mapel pada Bank Soal, Monitor, dan Hasil.
  ikatFilter_('filterSoalMapel', 'change', terapkanFilterSoal_, false);
  ikatFilter_('filterSoalJenis', 'change', terapkanFilterSoal_, false);
  ikatFilter_('filterMonitorMapel', 'change', terapkanFilterMonitor_, false);
  ikatFilter_('filterHasilMapel', 'change', terapkanFilterHasil_, false);
  ikatFilter_('cariMonitor', 'input', terapkanFilterMonitor_, true);
  ikatFilter_('cariPelanggaran', 'input', terapkanFilterPelanggaran_, true);
  ikatFilter_('cariHasil', 'input', terapkanFilterHasil_, true);
  ikatFilter_('cariUraian', 'input', terapkanFilterUraian_, true);
  ikatFilter_('cariRekap', 'input', terapkanFilterRekap_, true);
  ikatFilter_('cariPeserta', 'input', terapkanFilterPeserta_, true);
  ikatFilter_('filterPesertaKehadiran', 'change', terapkanFilterPeserta_, false);
  ikatFilter_('cariGuru', 'input', terapkanFilterGuru_, true);
  ikatFilter_('cariKartuSoal', 'input', terapkanFilterKartuSoal_, true);
  ikatFilter_('filterKartuLengkap', 'change', terapkanFilterKartuSoal_, false);
  // Kartu Soal
  bindClick_('refreshKartuSoal', buatRefresh_('Kartu soal', loadKartuSoal, function() { return KARTU_SOAL.data.length; }));
  bindClick_('closeKartuSoal', tutupKartuSoal_);
  bindClick_('batalKartuSoal', tutupKartuSoal_);
  bindSubmit_('kartuSoalForm', simpanKartuSoal_);
  // REVISI 2026-09-26: import kartu soal via template Excel.
  siapkanImportKartuUi_();
  // REVISI 2026-09-26 (revisi 3b): ketiga kolom deskripsi Kartu Soal memakai
  // editor daftar terstruktur — penanda di kiri, baris lanjutan menjorok rapi.
  ['ksCapaian', 'ksTujuan', 'ksKompetensi', 'ksIndikator'].forEach(pasangEditorDaftar_);
  document.getElementById('clearViolationHistory').addEventListener('click', clearViolationHistory);
  document.getElementById('clearEssayHistory').addEventListener('click', clearEssayHistory);
  document.getElementById('clearRecapHistory').addEventListener('click', clearRecapHistory);
  document.getElementById('resetDefaultButton').addEventListener('click', resetDefaultSettings);

  // Kelola soal: status massal dan import
  bindClick_('deactivateAllQuestions', function() { setAllQuestionStatus(false); });
  bindClick_('activateAllQuestions', function() { setAllQuestionStatus(true); });
  bindClick_('importSoalButton', importSoalDariFile);
  bindClick_('downloadTemplateSoal', unduhTemplateSoal);
  // REVISI 5: jaring pengaman — bila dropdown "Mapel tujuan" masih kosong saat
  // disentuh (mis. data awal gagal dimuat), isi seketika sebelum daftar terbuka.
  (function() {
    var pilihMapelImport = document.getElementById('importSoalMapel');
    if (!pilihMapelImport) return;
    var isiBilaKosong = function() { if (!pilihMapelImport.options.length) segarkanMapelImport_(); };
    ['focus', 'mousedown', 'touchstart'].forEach(function(jenis) {
      pilihMapelImport.addEventListener(jenis, isiBilaKosong, jenis === 'touchstart' ? { passive: true } : false);
    });
  })();

  // Export laporan
  bindClick_('exportExcel', function() { exportLaporanFile('excel'); });
  bindClick_('exportPdf', function() { exportLaporanFile('pdf'); });

  // REVISI 2026-10-02: export bank soal ke Excel (.xlsx) untuk akun Guru Mapel
  // maupun Proktor/Admin. Tombol pada kartu Bank Soal dan menu Export Laporan
  // memakai alur yang sama; mode 'tampil' mengikuti filter Bank Soal aktif.
  bindClick_('exportBankSoalExcel', function() { exportBankSoalExcel('tampil'); });
  bindClick_('exportBankSoalSemua', function() { exportBankSoalExcel('semua'); });
  bindClick_('exportBankSoalFilter', function() { exportBankSoalExcel('tampil'); });

  // Notifikasi
  bindClick_('refreshNotif', buatRefresh_('Notifikasi', loadNotifications));
  bindClick_('markAllNotif', function() { markNotificationsRead(''); });
  bindClick_('clearNotif', clearAllNotifications);

  // Akun guru mapel
  bindSubmit_('teacherForm', createTeacher);
  bindClick_('refreshGuru', buatRefresh_('Akun guru', loadTeachers, function() { return (ADMIN.teachers || []).length; }));
  bindTokenGuruUI_();
  bindPasswordToggle('toggleTeacherPassword', 'gPassword', 'password guru');

  // Data peserta dan rombel
  bindSubmit_('rombelForm', saveRombel);
  bindSubmit_('participantForm', createParticipant);
  // Refresh Data Peserta SELALU memaksa pemuatan ulang (tidak di-skip saat
  // permintaan sebelumnya masih berjalan) — diperbaiki putaran 8.
  bindClick_('refreshPeserta', buatRefresh_('Data peserta', function() { return loadParticipants(); }, function() { return (ADMIN.participants || []).length; }));
  bindClick_('generateToken', function() {
    document.getElementById('rToken').value = buatTokenAcak_();
    showToast('Token acak dibuat. Simpan rombel untuk menerapkannya.', 'info');
  });
  bindClick_('importPesertaButton', importPesertaDariFile);
  bindClick_('downloadTemplatePeserta', unduhTemplatePeserta);
  // Modal ubah peserta dan ubah akun guru.
  bindClick_('closeEditPeserta', tutupEditPeserta_);
  bindClick_('batalEditPeserta', tutupEditPeserta_);
  bindSubmit_('editParticipantForm', simpanEditPeserta_);
  bindClick_('closeKehadiran', tutupKehadiran_);
  bindClick_('batalKehadiran', tutupKehadiran_);
  bindSubmit_('kehadiranForm', simpanKehadiran_);
  bindClick_('closeEditGuru', tutupEditGuru_);
  bindClick_('batalEditGuru', tutupEditGuru_);
  bindSubmit_('editTeacherForm', simpanEditGuru_);
  bindPasswordToggle('toggleEgPassword', 'egPassword', 'password guru');
  // REVISI 6: preview username sesuai yang diketik admin/guru.
  var pNama = document.getElementById('pNama');
  var pUsername = document.getElementById('pUsername');
  var pUsernamePreview = document.getElementById('pUsernamePreview');
  if (pUsername && pUsernamePreview) {
    pUsername.addEventListener('input', function() {
      var nilai = this.value.trim();
      pUsernamePreview.textContent = nilai
        ? 'Username login peserta: ' + nilai.toLowerCase().replace(/\s+/g, '').replace(/\./g, '')
        : 'Aturan: huruf kecil, tanpa spasi, tanpa titik; angka dan simbol _ / - boleh.';
    });
  }
  if (pNama) pNama.addEventListener('input', function() {
    if (!pUsername || !pUsername.value.trim()) {
      var depan = namaDepanKlien_(this.value);
      if (pUsernamePreview) pUsernamePreview.innerHTML = depan ?
        'Username peserta: <b>' + escapeAdmin(depan) + '</b>' :
        'Aturan: huruf kecil, tanpa spasi, tanpa titik; angka dan simbol _ / - boleh.';
    }
  });
  var filterRombel = document.getElementById('filterPesertaRombel');
  if (filterRombel) filterRombel.addEventListener('change', function() { loadParticipants(); });

  // Nilai uraian massal
  bindClick_('saveAllEssayScores', saveAllEssayScores);
  // Peringatan bila admin menutup/memuat ulang halaman padahal masih ada
  // nilai uraian yang diketik tetapi belum disimpan.
  window.addEventListener('beforeunload', function(event) {
    if (!Object.keys(ADMIN.essayDrafts || {}).length) return;
    event.preventDefault();
    event.returnValue = '';
  });

  // Password sendiri

  // Background login
  document.querySelectorAll('[data-bg-tab]').forEach(function(button) {
    button.addEventListener('click', function() {
      document.querySelectorAll('[data-bg-tab]').forEach(function(item) { item.classList.remove('active'); });
      this.classList.add('active');
      var target = this.dataset.bgTab;
      document.querySelectorAll('[data-bg-panel]').forEach(function(panel) {
        panel.classList.toggle('show', panel.dataset.bgPanel === target);
      });
    });
  });
  bindClick_('applyBgImage', applyBackgroundImage);
  bindClick_('resetBgImage', resetBackgroundImage);

  // Uploader media soal
  initMediaBoxes_();

  // Dialog terpusat untuk konfirmasi, isian, dan notifikasi hasil aksi.
  bindDialogTerpusat_();
  document.getElementById('brandingLogoForm').addEventListener('submit', updateBrandingLogo);
  document.getElementById('brandingLogoFile').addEventListener('change', previewSelectedBrandingLogo_);
  document.getElementById('resetBrandingLogo').addEventListener('click', resetBrandingLogo);

  document.getElementById('addQuestionForm').addEventListener('submit', function(event) { event.preventDefault(); saveNewQuestion(); });
  /* Daftar "Gambar pada opsi" mengikuti isi kolom opsi (PG & PGK MCMA). */
  ['f', 'e'].forEach(function(prefix) {
    var opsiEl = document.getElementById(prefix + 'Opsi');
    if (opsiEl) opsiEl.addEventListener('input', function() { renderOpsiGambar_(prefix); });
    var tipeEl = document.getElementById(prefix + 'Tipe');
    if (tipeEl) tipeEl.addEventListener('change', function() {
      renderOpsiGambar_(prefix); renderKunciGambar_(prefix);
      /* Revisi 2026-11-17: peringatan tipe soal ikut diperbarui. */
      periksaTipeSaatIni_(prefix);
    });
    var elKunciCek = document.getElementById(prefix + 'Kunci');
    if (elKunciCek) {
      elKunciCek.addEventListener('input', function() { periksaTipeSaatIni_(prefix); });
      elKunciCek.addEventListener('change', function() { periksaTipeSaatIni_(prefix); });
    }
    var elOpsiCek = document.getElementById(prefix + 'Opsi');
    if (elOpsiCek) elOpsiCek.addEventListener('input', function() { periksaTipeSaatIni_(prefix); });
    pasangLabelKolomKiri_(prefix);
    ['JodohLabelKiri', 'JodohLabelKanan'].forEach(function(sufiks) {
      var elLabel = document.getElementById(prefix + sufiks);
      if (!elLabel) return;
      elLabel.autocomplete = 'off';
      elLabel.addEventListener('input', function() { perbaruiPratinjauJodoh_(prefix); });
    });
    perbaruiPratinjauJodoh_(prefix);
    renderKunciGambar_(prefix);
  });
  document.getElementById('editQuestionForm').addEventListener('submit', function(event) { event.preventDefault(); saveEditedQuestion(); });
  document.getElementById('btnTerapkanDurasi').addEventListener('click', terapkanDurasiRealtime);
  var btnResetSatu = document.getElementById('btnResetWaktuPeserta');
  if (btnResetSatu) btnResetSatu.addEventListener('click', resetWaktuSatuPeserta_);
  var btnResetSemua = document.getElementById('btnResetWaktuSemua');
  if (btnResetSemua) btnResetSemua.addEventListener('click', resetWaktuSemuaPeserta_);
  // PERBAIKAN 3.4: isi 5 pilihan tema segera saat panel dibuka, lalu
  // pratinjau langsung ketika pilihan diganti.
  isiPilihanTema_();
  var pilihTema = document.getElementById('sTema');
  if (pilihTema) pilihTema.addEventListener('change', pratinjauTemaAdmin_);
  var gridTema = document.getElementById('temaGrid');
  if (gridTema) gridTema.addEventListener('click', function(event) {
    var kartu = event.target && event.target.closest ? event.target.closest('.tema-chip') : null;
    if (!kartu) return;
    pilihKartuTema_(kartu.getAttribute('data-tema'));
  });
  var btnTema = document.getElementById('btnSimpanTema');
  if (btnTema) btnTema.addEventListener('click', simpanTemaAdmin_);
  document.getElementById('closeEditModal').addEventListener('click', closeEditQuestion);
  document.getElementById('cancelEdit').addEventListener('click', closeEditQuestion);
  document.getElementById('settingsForm').addEventListener('submit', function(event) { event.preventDefault(); saveSettings(); });
  // REVISI 2 mapel: dropdown mapel aktif + kotak ketik manual.
  var pilihMapelAktif = document.getElementById('sMapel');
  if (pilihMapelAktif) pilihMapelAktif.addEventListener('change', function() {
    tampilManualMapel_(pilihMapelAktif.value === MAPEL_MANUAL_);
    perbaruiInfoMapelSoal_();
    perbaruiInfoBatasKelasGuru_();
  });
  var ketikMapelManual = document.getElementById('sMapelManual');
  if (ketikMapelManual) ketikMapelManual.addEventListener('input', debounce(perbaruiInfoMapelSoal_, 180));
  // REVISI batas kelas: label dinamis + tombol pilih semua/bersihkan.
  ['gMapel1', 'gMapel2', 'gMapel3', 'gMapel4',
   'egMapel1', 'egMapel2', 'egMapel3', 'egMapel4'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('input', perbaruiLabelKelasGuru_);
  });
  document.querySelectorAll('[data-pilih-semua]').forEach(function(b) {
    b.addEventListener('click', function() {
      var box = document.getElementById(b.dataset.pilihSemua);
      if (box) box.querySelectorAll('input[type="checkbox"]').forEach(function(c) { c.checked = true; });
    });
  });
  document.querySelectorAll('[data-bersihkan]').forEach(function(b) {
    b.addEventListener('click', function() {
      var box = document.getElementById(b.dataset.bersihkan);
      if (box) box.querySelectorAll('input[type="checkbox"]').forEach(function(c) { c.checked = false; });
    });
  });

  // Judul besar ujian mengikuti jenis ujian, semester, dan tahun ajaran
  // secara langsung, sehingga operator melihat hasilnya sebelum menyimpan.
  ['sJenisUjian', 'sSemester', 'sTahunAjaran'].forEach(function(id) {
    var kolom = document.getElementById(id);
    if (!kolom) return;
    kolom.addEventListener('input', perbaruiJudulUjian_);
    kolom.addEventListener('change', perbaruiJudulUjian_);
  });
  document.getElementById('adminCredentialForm').addEventListener('submit', function(event) { event.preventDefault(); changeAdminCredential(); });

  ['f', 'e'].forEach(function(prefix) {
    document.getElementById(prefix + 'Tipe').addEventListener('change', function() { updateQuestionFormatHelp(prefix); });
    var kolomOpsi = document.getElementById(prefix + 'Opsi');
    // Kunci menjodohkan mengikuti isi kolom pasangan secara langsung.
    if (kolomOpsi) kolomOpsi.addEventListener('input', function() { perbaruiKunciJodoh_(prefix); });
    // REVISI RUMUS 2026-09-24: tempelan dari Word (OMML) atau AI (LaTeX
    // $...$ / \frac{...} / MathJax) di kolom Opsi & Kunci otomatis diubah
    // menjadi rumus $latex$ sehingga ter-render rapi saat tampil.
    ['Opsi', 'Kunci'].forEach(function(col) {
      var el = document.getElementById(prefix + col);
      if (!el) return;
      el.addEventListener('paste', function(event) {
        var cd = event.clipboardData || window.clipboardData;
        if (!cd || !window.SRich) return;
        var hasil = SRich.plainFieldPaste(String(cd.getData('text/html') || ''), String(cd.getData('text/plain') || ''));
        if (!hasil.changed) return; // tempelan biasa: biarkan browser
        event.preventDefault();
        el.focus();
        var ok = false;
        try { ok = document.execCommand('insertText', false, hasil.text); } catch (err) { ok = false; }
        if (!ok) {
          var s = el.selectionStart == null ? el.value.length : el.selectionStart;
          var en = el.selectionEnd == null ? s : el.selectionEnd;
          el.value = el.value.slice(0, s) + hasil.text + el.value.slice(en);
          el.selectionStart = el.selectionEnd = s + hasil.text.length;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
    updateQuestionFormatHelp(prefix);
  });
  bindClick_('ePreviewMedia', previewEditMedia);

  // REVISI 4.0: editor rich text pertanyaan + editor terstruktur
  // PGK Kategori & Menjodohkan + hapus seluruh bank soal.
  RTE_PERTANYAAN.f = SRich.mountEditor(document.getElementById('fPertanyaanRte'), {
    placeholder: 'Tulis pertanyaan. Dukung tebal, miring, garis bawah, coret, tabel, grafik, gambar, dan rumus.',
    maxlength: 12000,
    onChange: function() { document.getElementById('fPertanyaan').value = gabungPerataan_(RTE_PERTANYAAN.f.getHtml(), RTE_PERTANYAAN.f.el.innerHTML); }
  });
  RTE_PERTANYAAN.e = SRich.mountEditor(document.getElementById('ePertanyaanRte'), {
    placeholder: 'Tulis pertanyaan...',
    maxlength: 12000,
    onChange: function() { document.getElementById('ePertanyaan').value = gabungPerataan_(RTE_PERTANYAAN.e.getHtml(), RTE_PERTANYAAN.e.el.innerHTML); }
  });
  pastikanTombolBilah_('f');
  pastikanTombolBilah_('e');
  resetPgkEditor('f', null);
  resetJodohEditor('f', null);
  bersihkanGambarOpsi_('f');
  bindClick_('fPgkAddRow', function() { pgkAddRow('f', '', ''); perbaruiKunciPgk_('f'); perbaruiPratinjauPgk_('f'); });
  bindClick_('ePgkAddRow', function() { pgkAddRow('e', '', ''); perbaruiKunciPgk_('e'); perbaruiPratinjauPgk_('e'); });
  bindClick_('fJodohAddRow', function() { jodohAddRow('f', '', ''); });
  bindClick_('eJodohAddRow', function() { jodohAddRow('e', '', ''); });
  bindClick_('deleteAllQuestions', deleteAllQuestions);
}

/* ==================================================================
 * DIALOG TERPUSAT
 * Mengganti window.confirm / window.prompt bawaan browser dengan kotak
 * dialog di tengah layar, sehingga setiap aksi simpan, ubah, dan hapus
 * memberi umpan balik yang konsisten dan mudah dibaca.
 * ================================================================== */
var DIALOG_STATE = { resolve: null, mode: 'confirm' };

function dialogElemen_() {
  return {
    root: document.getElementById('appDialog'),
    icon: document.getElementById('appDialogIcon'),
    judul: document.getElementById('appDialogTitle'),
    pesan: document.getElementById('appDialogMessage'),
    wrap: document.getElementById('appDialogFieldWrap'),
    label: document.getElementById('appDialogLabel'),
    input: document.getElementById('appDialogInput'),
    hint: document.getElementById('appDialogHint'),
    ok: document.getElementById('appDialogOk'),
    cancel: document.getElementById('appDialogCancel')
  };
}

function tutupDialog_(hasil) {
  var el = dialogElemen_();
  if (!el.root) return;
  el.root.classList.remove('show');
  var selesai = DIALOG_STATE.resolve;
  DIALOG_STATE.resolve = null;
  if (selesai) selesai(hasil);
}

/**
 * Menampilkan dialog. Mengembalikan Promise berisi:
 * - mode 'confirm' / 'info' : true bila ditekan tombol utama, false bila batal
 * - mode 'prompt'           : teks isian, atau null bila batal
 */
function bukaDialog_(opsi) {
  var el = dialogElemen_();
  if (!el.root) {
    // Cadangan bila markup dialog tidak tersedia.
    if (opsi.mode === 'prompt') return Promise.resolve(window.prompt(opsi.pesan, opsi.nilaiAwal || ''));
    if (opsi.mode === 'info') return Promise.resolve(true);
    return Promise.resolve(window.confirm(opsi.pesan));
  }

  DIALOG_STATE.mode = opsi.mode || 'confirm';
  var nada = opsi.nada || 'info';
  var ikon = { info: 'fa-circle-question', warn: 'fa-triangle-exclamation',
               danger: 'fa-trash-can', success: 'fa-circle-check' }[nada] || 'fa-circle-question';

  el.icon.className = 'app-dialog-icon ' + (nada === 'info' ? '' : nada);
  el.icon.innerHTML = '<i class="fa-solid ' + ikon + '"></i>';
  el.judul.textContent = opsi.judul || 'Konfirmasi';
  el.pesan.innerHTML = opsi.pesanHtml || escapeAdmin(opsi.pesan || '');

  var pakaiInput = DIALOG_STATE.mode === 'prompt';
  el.wrap.classList.toggle('show', pakaiInput);
  if (pakaiInput) {
    el.label.textContent = opsi.label || 'Masukkan nilai';
    el.input.type = opsi.tipeInput || 'text';
    el.input.value = opsi.nilaiAwal || '';
    el.input.placeholder = opsi.placeholder || '';
    el.hint.textContent = opsi.hint || '';
  }

  el.ok.textContent = opsi.teksOk || (DIALOG_STATE.mode === 'info' ? 'Mengerti' : 'Ya, Lanjutkan');
  el.ok.className = (nada === 'danger' || nada === 'warn') ? 'admin-danger' : 'admin-primary';
  el.cancel.style.display = DIALOG_STATE.mode === 'info' ? 'none' : '';
  el.cancel.textContent = opsi.teksBatal || 'Batal';

  el.root.classList.add('show');
  window.setTimeout(function() {
    if (pakaiInput) { el.input.focus(); el.input.select(); } else { el.ok.focus(); }
  }, 60);

  return new Promise(function(resolve) { DIALOG_STATE.resolve = resolve; });
}

/** Konfirmasi ya/tidak di tengah layar. */
function konfirmasi_(pesan, opsi) {
  opsi = opsi || {};
  return bukaDialog_({
    mode: 'confirm', pesan: pesan,
    judul: opsi.judul || 'Konfirmasi Tindakan',
    nada: opsi.nada || 'warn',
    teksOk: opsi.teksOk || 'Ya, Lanjutkan',
    teksBatal: opsi.teksBatal || 'Batal'
  });
}

/** Isian teks di tengah layar. Mengembalikan null bila dibatalkan. */
function tanya_(pesan, opsi) {
  opsi = opsi || {};
  return bukaDialog_({
    mode: 'prompt', pesan: pesan,
    judul: opsi.judul || 'Masukkan Data',
    nada: opsi.nada || 'info',
    label: opsi.label, nilaiAwal: opsi.nilaiAwal,
    placeholder: opsi.placeholder, hint: opsi.hint,
    tipeInput: opsi.tipeInput,
    teksOk: opsi.teksOk || 'Simpan'
  });
}

/** Notifikasi hasil aksi di tengah layar. */
function beritahu_(pesan, opsi) {
  opsi = opsi || {};
  return bukaDialog_({
    mode: 'info', pesan: pesan,
    judul: opsi.judul || 'Berhasil',
    nada: opsi.nada || 'success',
    teksOk: opsi.teksOk || 'Mengerti'
  });
}

/**
 * ============ v4.9: LAPISAN AKSI TERPUSAT ============
 * Menyatukan pola "konfirmasi -> jalankan -> tampilkan hasil" agar seluruh
 * tombol panel memberi umpan balik yang sama rapinya, termasuk saat gagal.
 */

/** Kotak hasil sukses dengan rincian opsional berbentuk daftar. */
function hasilSukses_(judul, pesan, rincian) {
  return bukaDialog_({
    mode: 'info', nada: 'success', judul: judul || 'Berhasil',
    pesanHtml: susunPesanDialog_(pesan, rincian),
    teksOk: 'Selesai'
  });
}

/** Kotak hasil gagal. Dipakai juga saat server menolak permintaan. */
function hasilGagal_(judul, pesan, rincian) {
  return bukaDialog_({
    mode: 'info', nada: 'danger', judul: judul || 'Tindakan Gagal',
    pesanHtml: susunPesanDialog_(pesan, rincian),
    teksOk: 'Tutup'
  });
}

/** Kotak pemberitahuan netral, misalnya ketika data tidak ditemukan. */
function hasilInfo_(judul, pesan, rincian) {
  return bukaDialog_({
    mode: 'info', nada: 'info', judul: judul || 'Informasi',
    pesanHtml: susunPesanDialog_(pesan, rincian),
    teksOk: 'Mengerti'
  });
}

/** Menyusun isi dialog: satu paragraf pesan plus daftar rincian bila ada. */
function susunPesanDialog_(pesan, rincian) {
  var html = '<span class="dialog-text">' + escapeAdmin(pesan || '') + '</span>';
  var daftar = (rincian || []).filter(function(baris) { return baris; });
  if (daftar.length) {
    html += '<ul class="dialog-list">';
    daftar.forEach(function(baris) {
      if (baris && typeof baris === 'object') {
        html += '<li><span>' + escapeAdmin(baris.label) + '</span><b>' + escapeAdmin(baris.nilai) + '</b></li>';
      } else {
        html += '<li><span>' + escapeAdmin(baris) + '</span></li>';
      }
    });
    html += '</ul>';
  }
  return html;
}

/**
 * Menjalankan satu aksi panel dengan alur yang seragam.
 *
 * opsi:
 *   konfirmasi   - teks konfirmasi; bila diisi, dialog muncul lebih dulu
 *   judulKonfirm - judul kotak konfirmasi
 *   nada         - 'warn' (bawaan) atau 'danger' untuk aksi merusak
 *   teksOk       - label tombol utama pada kotak konfirmasi
 *   jalankan     - fungsi async berisi pekerjaan sesungguhnya
 *   judulSukses  - judul kotak hasil
 *   pesanSukses  - teks/fungsi(hasil) untuk kotak hasil
 *   rincian      - array/fungsi(hasil) berisi baris rincian
 *   sesudah      - fungsi async yang dijalankan setelah sukses (refresh data)
 *   diamBilaSukses - true bila tidak perlu kotak hasil (mis. aksi beruntun)
 *
 * Mengembalikan hasil aksi, atau null bila dibatalkan/gagal.
 */
async function aksiPanel_(opsi) {
  if (opsi.konfirmasi) {
    var setuju = await konfirmasi_(opsi.konfirmasi, {
      judul: opsi.judulKonfirm || 'Konfirmasi Tindakan',
      nada: opsi.nada || 'warn',
      teksOk: opsi.teksOk || 'Ya, Lanjutkan'
    });
    if (!setuju) return null;
  }

  try {
    var hasil = await opsi.jalankan();
    // Aksi boleh membatalkan diri sendiri secara sengaja.
    if (hasil && hasil.__batal) return null;

    if (opsi.sesudah) await opsi.sesudah(hasil);

    if (!opsi.diamBilaSukses) {
      var pesan = typeof opsi.pesanSukses === 'function' ? opsi.pesanSukses(hasil) : opsi.pesanSukses;
      var rincian = typeof opsi.rincian === 'function' ? opsi.rincian(hasil) : opsi.rincian;
      await hasilSukses_(opsi.judulSukses, pesan || 'Tindakan berhasil dijalankan.', rincian);
    }
    return hasil;
  } catch (error) {
    await hasilGagal_(opsi.judulGagal || 'Tindakan Gagal',
      (error && error.message) || 'Terjadi kesalahan yang tidak diketahui.');
    return null;
  }
}

/**
 * Memanggil API panel dan melempar Error bila server menolak, sehingga
 * aksiPanel_ dapat menampilkannya sebagai kotak gagal.
 */
async function apiWajib_(action, payload, batasMs) {
  var hasil = await adminApi(action, payload, batasMs);
  if (!guardAdminResult(hasil)) {
    var pesan = (hasil && hasil.message) || 'Permintaan ditolak server.';
    var salah = new Error(pesan);
    salah.__sudahDitangani = !!(hasil && hasil.adminSessionInvalid);
    throw salah;
  }
  return hasil;
}

function bindDialogTerpusat_() {
  var el = dialogElemen_();
  if (!el.root) return;
  el.ok.addEventListener('click', function() {
    if (DIALOG_STATE.mode === 'prompt') tutupDialog_(el.input.value);
    else tutupDialog_(true);
  });
  el.cancel.addEventListener('click', function() {
    tutupDialog_(DIALOG_STATE.mode === 'prompt' ? null : false);
  });
  el.root.addEventListener('click', function(event) {
    if (event.target === el.root) tutupDialog_(DIALOG_STATE.mode === 'prompt' ? null : false);
  });
  el.input.addEventListener('keydown', function(event) {
    if (event.key === 'Enter') { event.preventDefault(); tutupDialog_(el.input.value); }
  });
  document.addEventListener('keydown', function(event) {
    if (event.key !== 'Escape' || !el.root.classList.contains('show')) return;
    tutupDialog_(DIALOG_STATE.mode === 'prompt' ? null : false);
  });
}

/**
 * URL Web App yang sebenarnya untuk panel.
 *
 * Di iframe Apps Script, window.location menunjuk ke alamat internal
 * googleusercontent (.../userCodeAppPanel). Membuka alamat itu menghasilkan
 * layar putih, jadi URL asli selalu diambil dari APP_WEB_URL milik server.
 */
function urlAplikasiAdmin_(halaman) {
  var publik = (typeof APP_PUBLIC_URL === 'string' && APP_PUBLIC_URL) ? APP_PUBLIC_URL : '';
  if (publik) {
    if (!halaman) return publik;
    return publik + (publik.indexOf('?') === -1 ? '?' : '&') + 'page=' + halaman;
  }
  var dasar = (typeof APP_WEB_URL === 'string' && APP_WEB_URL) ? APP_WEB_URL : '';
  if (!dasar) {
    var sekarang = String(window.location.href).split('?')[0];
    dasar = /userCodeAppPanel|googleusercontent/i.test(sekarang) ? '' : sekarang;
  }
  if (!dasar) return '';
  return halaman ? (dasar + '?page=' + halaman) : dasar;
}

/** Berpindah halaman dari dalam iframe Apps Script lewat anchor _top. */
/** Apakah panel berjalan di dalam pembungkus (GitHub Pages)? */
function adaPembungkusAdmin_() {
  return !!(typeof APP_PUBLIC_URL === 'string' && APP_PUBLIC_URL);
}

/** Meminta pembungkus mengganti isi bingkainya sendiri. */
function mintaPembungkusPindahAdmin_(targetApp, halaman) {
  if (!adaPembungkusAdmin_()) return false;
  try {
    window.parent.postMessage({
      sumber: 'siado', aksi: 'pindah',
      halaman: halaman || '', url: targetApp || ''
    }, '*');
    return true;
  } catch (error) { return false; }
}

function pindahHalamanAdmin_(target) {
  if (!target) return false;
  var anchor = document.createElement('a');
  anchor.href = target;
  anchor.target = '_top';
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try { anchor.click(); } catch (error) {}
  window.setTimeout(function() {
    if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
  }, 4000);
  return true;
}

function bindClick_(id, handler) {
  var element = document.getElementById(id);
  if (element) element.addEventListener('click', handler);
}

function bindSubmit_(id, handler) {
  var form = document.getElementById(id);
  if (form) form.addEventListener('submit', function(event) { event.preventDefault(); handler(); });
}

function toggleSidebarMobile_() {
  document.getElementById('adminSidebar').classList.toggle('open');
  document.getElementById('sidebarBackdrop').classList.toggle('show');
}

function closeSidebarMobile_() {
  document.getElementById('adminSidebar').classList.remove('open');
  document.getElementById('sidebarBackdrop').classList.remove('show');
}

function buatTokenAcak_() {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var output = '';
  for (var i = 0; i < 8; i++) output += chars.charAt(Math.floor(Math.random() * chars.length));
  return output;
}

function namaDepanKlien_(nama) {
  var text = String(nama || '').trim();
  if (!text) return '';
  return text.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
}

function bindPasswordToggle(buttonId, inputId, label) {
  var button = document.getElementById(buttonId);
  var input = document.getElementById(inputId);
  if (!button || !input) return;
  button.addEventListener('click', function() {
    var currentlyVisible = input.type === 'text';
    input.type = currentlyVisible ? 'password' : 'text';
    this.querySelector('i').className = currentlyVisible ? 'fa-regular fa-eye' : 'fa-regular fa-eye-slash';
    this.setAttribute('aria-label', (currentlyVisible ? 'Tampilkan ' : 'Sembunyikan ') + label);
  });
}

function resetPasswordVisibility(inputId, buttonId, label) {
  var input = document.getElementById(inputId);
  var button = document.getElementById(buttonId);
  if (input) input.type = 'password';
  if (button) {
    button.querySelector('i').className = 'fa-regular fa-eye';
    button.setAttribute('aria-label', 'Tampilkan ' + label);
  }
}

function clearAdminLoginFields_() {
  document.getElementById('adminUsername').value = '';
  document.getElementById('adminPassword').value = '';
  resetPasswordVisibility('adminPassword', 'toggleAdminPassword', 'password admin');
}

/**
 * Menandai panel sedang mengambil data awal.
 *
 * Panel sudah tampil lebih dulu agar tidak berkedip ke layar login, sehingga
 * pengguna tetap perlu tahu bahwa isinya masih dimuat.
 */
function tampilkanMemuatPanel_(sedangMemuat) {
  var shell = document.getElementById('adminShell');
  if (shell) shell.classList.toggle('panel-memuat', !!sedangMemuat);
  var judul = document.getElementById('topbarSubtitle');
  if (!judul) return;
  if (sedangMemuat) {
    judul.dataset.teksAsli = judul.dataset.teksAsli || judul.textContent;
    judul.textContent = 'Memuat data panel...';
  } else if (judul.dataset.teksAsli !== undefined) {
    judul.textContent = judul.dataset.teksAsli;
    delete judul.dataset.teksAsli;
  }
}

function openAdminPanel_() {
  document.getElementById('adminUserDisplay').textContent = ADMIN.nama || ADMIN.username;
  terapkanHakAkses_();
  clearAdminLoginFields_();
  document.getElementById('adminLoginPage').style.display = 'none';
  document.body.classList.remove('login-panel-aktif');
  document.getElementById('adminShell').classList.add('show');
  setAdminLoginMessage('', '');
  // Muat ulang tab yang sedang terbuka setelah pergantian akun. Tanpa ini,
  // DOM masih menampilkan data peserta/filter akun sebelumnya sampai tombol
  // Refresh ditekan manual.
  switchAdminTab(ADMIN.activeTab || 'soal');
  startAdminAutoRefresh();
  loadNotifications();
}

function terapkanHakAkses_() {
  ADMIN.isAdmin = String(ADMIN.role || 'ADMIN').toUpperCase() === 'ADMIN';
  // Perbarui visibilitas kontrol token setelah sesi guru/admin selesai dimuat.
  // bindTokenGuruUI_ dapat berjalan sebelum role sesi diketahui.
  ['tokenGuruMapelField','tokenGuruRombelField','tokenGuruNilaiField','tokenGuruActions'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.style.display = ADMIN.isAdmin ? 'none' : '';
  });
  var tokenToggle = document.getElementById('toggleStatusTokenGuru');
  if (tokenToggle) tokenToggle.style.display = 'none';
  var menuTokenLabel = document.getElementById('menuTokenGuruLabel');
  if (menuTokenLabel) menuTokenLabel.textContent = ADMIN.isAdmin ? 'Akun Guru / Token Mapel' : 'Token Ujian';
  var tokenTitle = document.getElementById('tokenGuruTitle');
  if (tokenTitle) tokenTitle.innerHTML = '<i class="fa-solid fa-key"></i> ' + (ADMIN.isAdmin ? 'Status Token Mapel dan Rombel' : 'Masukan Token Ujian Peserta');
  document.getElementById('sidebarUserName').textContent = ADMIN.nama || ADMIN.username;
  var roleChip = document.getElementById('sidebarUserRole');
  roleChip.textContent = ADMIN.isAdmin ? 'PROKTOR / ADMIN' : 'GURU MAPEL';
  roleChip.classList.toggle('guru', !ADMIN.isAdmin);
  // Menu dan kartu bertanda data-admin hanya untuk proktor/admin.
  document.querySelectorAll('[data-admin="true"]').forEach(function(element) {
    element.classList.toggle('role-locked', !ADMIN.isAdmin);
  });
  document.querySelectorAll('.admin-only-action').forEach(function(element) {
    element.classList.toggle('role-locked', !ADMIN.isAdmin);
  });
  if (!ADMIN.isAdmin && (ADMIN.activeTab === 'pengguna')) switchAdminTab('soal');
  // REVISI 5: daftar "Mapel tujuan" bergantung pada peran (guru dikunci ke
  // mapel yang diampu), jadi dibangun ulang setiap kali peran diterapkan.
  segarkanMapelImport_();
  // REVISI 2026-10-02: dropdown token mengikuti mapel penetapan admin.
  segarkanPilihanTokenGuru_();
}

async function tryRestoreAdminSession() {
  var raw = getStoredAdminSession_();
  if (!raw) return;
  try {
    var saved;
    try {
      saved = JSON.parse(raw);
      if (!saved.token || !saved.username) throw new Error('Data sesi tidak lengkap.');
    } catch (storageError) {
      storageError.adminSessionInvalid = true;
      throw storageError;
    }
    bersihkanDataAkunPanel_();
    ADMIN.token = saved.token;
    ADMIN.username = saved.username;
    ADMIN.nama = saved.nama || saved.username;
    ADMIN.role = saved.role || 'ADMIN';
    setAdminLoginMessage('Memulihkan sesi panel...', 'success');
    // Panel langsung dibuka agar pengguna tidak melihat layar login berkedip.
    // Bila token ternyata sudah tidak berlaku, blok catch akan menutupnya lagi.
    openAdminPanel_();
    tampilkanMemuatPanel_(true);
    var restored = false;
    try {
      restored = await loadAdminBootstrap();
    } finally {
      tampilkanMemuatPanel_(false);
    }
    if (!restored) throw new Error('Sesi tidak dapat dipulihkan.');
    // Migrasikan sesi lama/sessionStorage ke localStorage agar refresh tidak logout.
    saveStoredAdminSession_({ token: ADMIN.token, username: ADMIN.username, nama: ADMIN.nama, role: ADMIN.role });
  } catch (error) {
    if (error && error.adminSessionInvalid) {
      ADMIN.token = '';
      ADMIN.username = '';
      clearStoredAdminSession_();
      clearAdminLoginFields_();
      setAdminLoginMessage('Sesi sebelumnya telah berakhir. Silakan login kembali.', 'error');
      return;
    }
    // Gangguan jaringan/server sementara tidak boleh dianggap sebagai logout.
    // Token tetap disimpan dan panel akan mencoba memuat data lagi melalui auto-refresh.
    openAdminPanel_();
    showToast('Sesi admin tetap aktif, tetapi data belum dapat dimuat. Periksa koneksi lalu coba refresh.', 'error');
  }
}

/* Login panel boleh diulang sekali saat gangguan jaringan sesaat. Jawaban
 * server berupa success=false (mis. password salah) tidak diulang. */
async function loginPanelCobaUlang_(username, password) {
  var galatTerakhir = null;
  for (var percobaan = 1; percobaan <= 2; percobaan++) {
    if (percobaan === 2) {
      setAdminLoginMessage('Server lambat merespons. Mencoba menghubungi sekali lagi...', 'error');
      await new Promise(function(resolve) { window.setTimeout(resolve, 800); });
    }
    try {
      return await adminApi('loginTerpadu', { username: username, password: password }, 20000);
    } catch (error) {
      galatTerakhir = error;
    }
  }
  throw galatTerakhir;
}

async function loginAdminPanel(event) {
  event.preventDefault();
  var username = document.getElementById('adminUsername').value.trim();
  var password = document.getElementById('adminPassword').value;
  if (!username || !password) {
    setAdminLoginMessage('Username dan password admin wajib diisi.', 'error');
    return;
  }
  document.getElementById('adminLoginButton').disabled = true;
  try {
    var result = await loginPanelCobaUlang_(username, password);
    if (!result.success) {
      setAdminLoginMessage(result.message || 'Login gagal.', 'error');
      // REVISI 6: bila salah, kolom dikosongkan kembali (default) dan tidak
      // ada petunjuk username/password yang benar.
      document.getElementById('adminUsername').value = '';
      document.getElementById('adminPassword').value = '';
      document.getElementById('adminUsername').focus();
      return;
    }
    if (result.tipe === 'PESERTA') {
      // Akun peserta tidak boleh masuk panel; arahkan ke ruang ujian.
      setAdminLoginMessage('Akun ini adalah akun peserta. Silakan masuk melalui halaman ujian.', 'error');
      try { sessionStorage.setItem('ao_panel_handoff_v1', JSON.stringify(result)); } catch (error) {}
      var tujuanPeserta = result.redirectUrl || urlAplikasiAdmin_('');
      if (tujuanPeserta) setTimeout(function() { pindahHalamanAdmin_(tujuanPeserta); }, 1200);
      return;
    }
    ADMIN.token = result.adminToken;
    ADMIN.username = result.username;
    ADMIN.nama = result.nama || result.username;
    ADMIN.role = result.role || 'ADMIN';
    // Akun baru tidak boleh mewarisi monitor/bank soal akun sebelumnya.
    bersihkanDataAkunPanel_();
    // REVISI 2 mapel: simpan daftar mapel yang diampu bila server mengirimnya.
    ADMIN.mapelDiampu = pecahMapelGuru_(result.mapelDiampu || result.mapel || '');
    saveStoredAdminSession_({ token: ADMIN.token, username: ADMIN.username, nama: ADMIN.nama, role: ADMIN.role });
    // Bootstrap satu kali menggantikan tiga request awal (dashboard, soal, pengaturan).
    var bootstrapLoaded = await loadAdminBootstrap();
    if (!bootstrapLoaded) throw new Error('Bootstrap admin gagal.');
    openAdminPanel_();
  } catch (error) {
    if (error && error.adminSessionInvalid) {
      ADMIN.token = '';
      ADMIN.username = '';
      clearStoredAdminSession_();
      clearAdminLoginFields_();
      setAdminLoginMessage('Sesi admin tidak valid. Silakan login kembali.', 'error');
    } else if (ADMIN.token) {
      // Login sudah berhasil; kegagalan bootstrap sementara tidak membatalkan sesi.
      openAdminPanel_();
      showToast('Login berhasil, tetapi data awal belum dapat dimuat. Coba refresh saat koneksi stabil.', 'error');
    } else {
      var pesanGalat = String((error && error.message) || error || '');
      console.warn('Login panel gagal:', error);
      if (/server tidak merespons|failed to fetch|networkerror|load failed|pustaka supabase/i.test(pesanGalat)) {
        setAdminLoginMessage('Tidak dapat menghubungi server setelah 2 percobaan. ' +
          'Periksa internet/DNS perangkat ini. Bila perangkat lain bisa login, coba ganti Wi-Fi/data seluler.', 'error');
      } else {
        setAdminLoginMessage('Gagal menghubungi server admin' +
          (pesanGalat ? ': ' + pesanGalat : '.'), 'error');
      }
    }
  } finally {
    document.getElementById('adminLoginButton').disabled = false;
  }
}

async function resetFilterStateSaatLogout_() {
  // Jangan membawa pencarian/filter akun guru ke akun admin atau akun guru
  // berikutnya pada browser yang sama.
  [
    'cariSoal','cariKartuSoal','cariMonitor','cariPelanggaran','cariPeserta',
    'cariUraian','cariHasil','cariRekap','cariGuru','filterUraianKelas',
    'filterHasilKelas','filterHasilMapel','exportKelas','filterPesertaRombel',
    'filterPesertaKehadiran','filterSoalTipe','filterSoalStatus',
    'filterSoalTingkat','filterSoalMapel','filterSoalJenis','cariKartuSoal'
  ].forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.value = '';
    el.removeAttribute('data-last-value');
  });
}

/*
 * Buang seluruh data milik akun sebelumnya dari memori browser.
 * Dipanggil saat logout / pergantian akun, BUKAN saat refresh berkala.
 * Tanpa ini, bila permintaan akun baru gagal, monitor/bank soal akun lama
 * dapat tampil sebagai "data terakhir" (terutama berbahaya pada monitor
 * yang penyaring pemiliknya berada di server).
 */
function bersihkanDataAkunPanel_() {
  if (typeof DATA_MENTAH !== 'undefined' && DATA_MENTAH) {
    Object.keys(DATA_MENTAH).forEach(function(kunci) { DATA_MENTAH[kunci] = []; });
  }
  if (typeof KARTU_SOAL !== 'undefined' && KARTU_SOAL) {
    KARTU_SOAL.data = [];
    KARTU_SOAL.konteks = {};
  }
  ADMIN.questions = [];
  ADMIN.teachers = [];
  ADMIN.participants = [];
  ADMIN.notifications = [];
  ADMIN.settings = null;
  ADMIN.mapelDiampu = [];
  ADMIN.unreadNotif = 0;
  if (typeof SOAL_KOSONG_BERUNTUN_ !== 'undefined') SOAL_KOSONG_BERUNTUN_ = 0;
  if (typeof MONITOR_KOSONG_BERUNTUN_ !== 'undefined') MONITOR_KOSONG_BERUNTUN_ = 0;
  // Kosongkan juga tabel yang mungkin masih menampilkan akun sebelumnya.
  ['questionTable', 'monitorTable', 'pelanggaranTable', 'hasilTable',
   'uraianTable', 'rekapTable', 'pesertaTable', 'guruTable', 'kartuSoalTable']
    .forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.innerHTML = '';
    });
}

async function adminLogout() {
  resetFilterStateSaatLogout_();
  bersihkanDataAkunPanel_();
  try { if (ADMIN.token) await adminApi('logoutAdmin', {}); } catch (error) {}
  if (ADMIN.autoRefreshId) clearInterval(ADMIN.autoRefreshId);
  ADMIN.token = '';
  ADMIN.username = '';
  ADMIN.nama = '';
  ADMIN.role = 'ADMIN';
  ADMIN.questions = [];
  ADMIN.teachers = [];
  ADMIN.participants = [];
  ADMIN.notifications = [];
  clearStoredAdminSession_();
  tampilkanMemuatPanel_(false);
  // Semua pembersihan tampilan ada di satu tempat, termasuk mengembalikan
  // guliran ke atas supaya layar login tidak tampil bergeser / menyisakan
  // area putih di HP Android.
  tampilkanHalamanLogin_();
  // ganti ke alamat dasar tanpa tanda tangan sesi, agar tombol Back tidak
  // membuka lagi panel yang sudah ditutup
  try {
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  } catch (error) {}
  clearAdminLoginFields_();
  setAdminLoginMessage('', '');
}

/**
 * Kembalikan halaman ke tampilan login dalam keadaan bersih.
 * Dipakai sesudah logout dan bila sesi tersimpan ternyata sudah tidak sah.
 *
 * Kenapa perlu: di HP Android, `login-background` tingginya mengikuti isi
 * (min-height 100dvh) dan halaman sempat memanjang mengikuti panel yang tadi
 * terbuka. Kalau gulirannya tidak dikembalikan ke atas, layar login tampil
 * bergeser ke bawah dan menyisakan area putih di bawahnya.
 * Dialog yang masih terbuka / modal yang tertinggal juga bisa memotong layar.
 */
function tampilkanHalamanLogin_(opsi) {
  var o = opsi || {};
  var shell = document.getElementById('adminShell');
  var halaman = document.getElementById('adminLoginPage');
  // dialog terpusat yang masih terbuka akan menutupi layar login
  if (typeof tutupDialog_ === 'function') tutupDialog_(false);
  document.querySelectorAll('.admin-modal, .app-dialog').forEach(function(el) {
    el.classList.remove('show');
    el.style.display = '';
  });
  var backdrop = document.getElementById('sidebarBackdrop');
  if (backdrop) backdrop.classList.remove('show');
  var sidebar = document.querySelector('.admin-sidebar');
  if (sidebar) sidebar.classList.remove('open');
  if (shell) shell.classList.remove('show');
  if (halaman) {
    halaman.style.display = 'flex';
    // buang sisa gaya yang mungkin tertinggal (mis. dari dialog/modal)
    halaman.style.removeProperty('height');
    halaman.style.removeProperty('min-height');
  }
  if (document.body) {
    // penanda: layar login yang tampil -> latar halaman ikut gradasi login,
    // jadi area overscroll di HP tidak tampil putih
    document.body.classList.add('login-panel-aktif');
    document.body.classList.remove('sidebar-open', 'modal-open', 'dialog-open');
    document.body.style.removeProperty('overflow');
    document.body.style.removeProperty('height');
  }
  if (o.keAtas !== false) {
    // 'instant' supaya tidak terlihat beranimasi turun ke atas di HP
    try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }
    catch (error) { window.scrollTo(0, 0); }
    if (halaman && typeof halaman.scrollTo === 'function') {
      halaman.scrollTop = 0;
    }
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  }
}

function startAdminAutoRefresh() {
  if (ADMIN.autoRefreshId) clearInterval(ADMIN.autoRefreshId);
  ADMIN.autoRefreshId = setInterval(function() {
    if (!ADMIN.token || document.hidden) return;
    loadDashboard();
    if (ADMIN.activeTab === 'monitor') loadMonitor();
    if (ADMIN.activeTab === 'pelanggaran') loadViolations();
    if (ADMIN.activeTab === 'hasil') loadResults();
    // Jangan menyegarkan Nilai Uraian selama admin masih mengisi nilai;
    // penyegaran akan berjalan sendiri pada siklus berikutnya setelah disimpan.
    if (ADMIN.activeTab === 'uraian' && !adaNilaiUraianDiedit_()) loadEssays();
    if (ADMIN.activeTab === 'notifikasi') loadNotifications();
    else loadNotificationBadge_();
  }, 15000);
}

function switchAdminTab(tab) {
  // Menu ini sekarang juga memuat Token Mapel/Rombel untuk guru.
  // Kartu administrasi akun tetap dikunci melalui data-admin="true".
  if (tab === 'kartusoal' && !kartuSoalAktif_()) {
    hasilInfo_('Kartu Soal Belum Aktif',
      'Menu Kartu Soal hanya tersedia untuk asesmen STS dan SAS.', [
        { label: 'Jenis ujian saat ini', nilai: labelJenisUjian_(ADMIN.settings && ADMIN.settings.jenisUjian) },
        { label: 'Cara mengaktifkan', nilai: 'Buka Pengaturan, ubah Jenis Ujian ke STS atau SAS, lalu simpan' }
      ]);
    return;
  }
  // Meninggalkan tab Nilai Uraian berarti ketikan yang belum disimpan dibuang,
  // agar tidak muncul lagi sebagai angka basi saat tab dibuka kembali.
  if (tab !== 'uraian') ADMIN.essayDrafts = {};
  ADMIN.activeTab = tab;
  document.querySelectorAll('.sidebar-link').forEach(function(button) { button.classList.toggle('active', button.dataset.tab === tab); });
  document.querySelectorAll('.admin-pane').forEach(function(pane) { pane.classList.toggle('show', pane.id === 'pane-' + tab); });
  var meta = TAB_META[tab] || { judul: 'Panel', sub: '' };
  document.getElementById('topbarTitle').textContent = meta.judul;
  document.getElementById('topbarSubtitle').textContent = meta.sub;
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (error) { window.scrollTo(0, 0); }
  if (tab === 'soal') loadQuestions();
  if (tab === 'banksoal') loadQuestions();
  if (tab === 'kartusoal') loadKartuSoal();
  if (tab === 'monitor') loadMonitor();
  if (tab === 'pelanggaran') { loadViolations(); loadDisqualified(); }
  if (tab === 'hasil') loadResults();
  if (tab === 'uraian') loadEssays();
  if (tab === 'rekap') loadRecap();
  if (tab === 'peserta') loadParticipants();
  if (tab === 'pengguna') {
    if (ADMIN.isAdmin) { loadTeachers(); siapkanFormKelasGuru_(); }
    muatTokenGuruUI_();
    // Kartu token guru: dropdown mapel & rombel harus siap begitu tab dibuka.
    segarkanPilihanTokenGuru_();
    if (!ADMIN.isAdmin) muatRombelTokenGuru_().then(segarkanPilihanTokenGuru_);
  }
  if (tab === 'notifikasi') loadNotifications();
  if (tab === 'pengaturan') { loadSettings(); muatDaftarPesertaDurasi_(); }
}

function applyDashboardSummary(summary) {
  summary = summary || {};
  // Respons yang tidak lengkap (mis. saat jaringan padat) TIDAK boleh
  // mengosongkan angka yang sudah tampil. Nilai 0 yang sah tetap dipakai.
  function pasang_(id, nilai) {
    if (nilai === undefined || nilai === null || nilai === '') return;
    var angka = Number(nilai);
    var el = document.getElementById(id);
    if (el) el.textContent = isFinite(angka) ? angka : 0;
  }
  var elSoal = document.getElementById('sumSoal');
  if (elSoal && summary.soalAktif !== undefined && summary.soalAktif !== null && summary.soalAktif !== '') {
    var angkaSoal = Number(summary.soalAktif);
    elSoal.textContent = isFinite(angkaSoal) ? angkaSoal : 0;
  }
  pasang_('sumAktif', summary.pesertaAktif);
  pasang_('sumSelesai', summary.selesai);
  pasang_('sumPelanggaran', summary.pelanggaran);
}

function applySettingsData(setting) {
  ADMIN.settings = setting || {};
  setting = ADMIN.settings;
  // REVISI 2 mapel: server boleh menitipkan daftar mapel yang diampu akun
  // ini pada pengaturan maupun profil; bila tidak ada, dropdown tetap
  // dibangun dari mapel tersimpan + bank soal milik akun.
  var titipan = setting.mapelDiampu || setting.mapelGuru || '';
  if (titipan) ADMIN.mapelDiampu = pecahMapelGuru_(titipan);
  isiPilihanMapelUjian_(setting.mapel || '');
  segarkanMapelImport_();   // REVISI 5: ikut sinkron dengan mapel aktif/diampu
  muatInfoBatasKelasGuru_();
  document.getElementById('sDurasi').value =
    (setting.durasiMenit === '' || setting.durasiMenit === undefined || setting.durasiMenit === null)
      ? '' : setting.durasiMenit;
  document.getElementById('sEmail').value = setting.emailPemilik || '';
  document.getElementById('sTimerMerah').value = setting.batasTimerMerahMenit || 5;
  document.getElementById('sUserPeserta').value = setting.usernamePeserta || '';
  document.getElementById('sAdminUser').value = setting.adminUsername || '';
  var guru = document.getElementById('sGuruMapel');
  if (guru) guru.value = setting.namaGuruMapel || '';
  var kkm = document.getElementById('sKkm');
  if (kkm) kkm.value = setting.kkmDefault || 75;
  muatKkmTingkat_();   // KKM VII/VIII/IX dari public.kkm_tingkat
  var jenis = document.getElementById('sJenisUjian');
  if (jenis) jenis.value = normalisasiJenisUjianKlien_(setting.jenisUjian);
  var semester = document.getElementById('sSemester');
  if (semester) semester.value = normalisasiSemesterKlien_(setting.semester);
  setNilaiInput_('sTahunAjaran', setting.tahunAjaran);
  var sakelarUjian = document.getElementById('sUjianAktif');
  if (sakelarUjian) sakelarUjian.checked = setting.ujianAktif === true;
  // Penegasan bahwa pengaturan ini hanya milik akun yang sedang login.
  var lencana = document.getElementById('sPemilikBadge');
  if (lencana) {
    lencana.textContent = 'milik ' + (setting.pemilikPengaturan || ADMIN.username || 'akun ini');
  }
  setNilaiInput_('sJudulUjian', setting.judulUjian);
  setNilaiInput_('sPetunjukUjian', setting.petunjukUjian);
  // FILTER BANK SOAL MENGIKUTI PENGATURAN: setiap pengaturan dimuat atau
  // disimpan, dropdown Mapel/Jenis Ujian diselaraskan lagi ke mapel aktif +
  // jenis ujian. Kartu ringkasan di atas TIDAK dihitung ulang di sini -
  // angkanya tetap dari server (dashboard_summary).
  ADMIN.__filterSoalTerselaraskan = false;
  if ((DATA_MENTAH.soal || []).length && document.getElementById('filterSoalJenis')) {
    terapkanFilterSoal_();
  }
  // Nama sekolah di sidebar panel mengikuti pengaturan server, supaya tidak
  // lagi menjadi teks statis yang ketinggalan (sebelumnya "SMP LABSCHOOL UNTAD").
  var namaSekolah = document.getElementById('sidebarSchoolName');
  if (namaSekolah && String(setting.sekolah || '').trim()) {
    namaSekolah.textContent = String(setting.sekolah).trim();
  }
  perbaruiJudulUjian_();
  perbaruiMenuKartuSoal_();
}

/** Semester hanya Ganjil atau Genap, sama dengan aturan server. */
function normalisasiSemesterKlien_(nilai) {
  return String(nilai || '').trim().toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';
}

/**
 * Menyusun judul besar ujian secara otomatis. Kolom judul bersifat read-only
 * sehingga operator cukup mengatur jenis ujian, semester, dan tahun ajaran.
 */
function susunJudulUjianKlien_() {
  var jenis = normalisasiJenisUjianKlien_(nilaiInput_('sJenisUjian'));
  var namaJenis = {
    SUMATIF_HARIAN: 'SUMATIF HARIAN',
    STS: 'SUMATIF TENGAH SEMESTER',
    SAS: 'SUMATIF AKHIR SEMESTER',
    UAS: 'UJIAN AKHIR SEKOLAH'
  }[jenis] || 'SUMATIF HARIAN';
  var bagian = [namaJenis, normalisasiSemesterKlien_(nilaiInput_('sSemester'))];
  var tahun = String(nilaiInput_('sTahunAjaran') || '').replace(/\s+/g, ' ').trim();
  if (tahun) bagian.push('TA ' + tahun.toUpperCase());
  return bagian.join(' ');
}

/** Menyegarkan pratinjau judul besar setiap kali salah satu sumbernya berubah. */
function perbaruiJudulUjian_() {
  var kolom = document.getElementById('sJudulUjian');
  if (kolom) kolom.value = susunJudulUjianKlien_();
}

/** Membakukan jenis ujian di sisi klien agar sama dengan server. */
function normalisasiJenisUjianKlien_(nilai) {
  var teks = String(nilai || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (teks === 'STS' || teks === 'SUMATIF_TENGAH_SEMESTER') return 'STS';
  if (teks === 'SAS' || teks === 'SUMATIF_AKHIR_SEMESTER') return 'SAS';
  if (teks === 'UAS' || teks === 'UJIAN_AKHIR_SEKOLAH') return 'UAS';
  return 'SUMATIF_HARIAN';
}

/** Label ramah jenis ujian untuk ditampilkan pada dialog dan header. */
function labelJenisUjian_(nilai) {
  var jenis = normalisasiJenisUjianKlien_(nilai);
  if (jenis === 'STS') return 'Sumatif Tengah Semester (STS)';
  if (jenis === 'SAS') return 'Sumatif Akhir Semester (SAS)';
  if (jenis === 'UAS') return 'Ujian Akhir Sekolah (UAS)';
  return 'Sumatif Harian (SH)';
}

/** Kartu Soal terbuka untuk STS, SAS, dan UAS. */
function kartuSoalAktif_() {
  var jenis = normalisasiJenisUjianKlien_(ADMIN.settings && ADMIN.settings.jenisUjian);
  return jenis === 'STS' || jenis === 'SAS' || jenis === 'UAS';
}

/**
 * Menyembunyikan atau menampilkan menu Kartu Soal mengikuti Jenis Ujian.
 * Bila menu sedang dibuka lalu jenis ujian diubah kembali ke Sumatif
 * Harian, tampilan otomatis kembali ke Kelola Soal.
 */
function perbaruiMenuKartuSoal_() {
  var aktif = kartuSoalAktif_();
  var menu = document.getElementById('menuKartuSoal');
  // Menu tetap disembunyikan pada Sumatif Harian.
  if (menu) menu.classList.toggle('role-locked', !aktif);
  if (!aktif && ADMIN.activeTab === 'kartusoal') switchAdminTab('soal');
}

/** Membaca nilai input/textarea secara aman bila elemen belum ada. */
function nilaiInput_(id) {
  var el = document.getElementById(id);
  return el ? el.value : '';
}

/** Mengisi input tanpa mengganggu pengetikan admin yang sedang berlangsung. */
function setNilaiInput_(id, nilai) {
  var el = document.getElementById(id);
  if (!el) return;
  if (document.activeElement === el) return;
  el.value = nilai === undefined || nilai === null ? '' : String(nilai);
}

async function loadAdminBootstrap() {
  try {
    // Bootstrap ringkas tidak membawa seluruh bank soal. Bila server belum
    // memiliki aksi ini, jatuh ke bootstrap lama agar panel tetap bekerja.
    var result = await adminApiBaca_('getBootstrapAdminRingkas', {}, 3);
    if (!result || !result.success) {
      var cadangan = await adminApiBaca_('getBootstrapAdmin', {}, 2);
      if (cadangan && cadangan.success) result = cadangan;
    }
    if (!result || !result.success) {
      guardAdminResult(result);
      var resultError = new Error((result && result.message) || 'Permintaan admin gagal.');
      resultError.adminSessionInvalid = isAdminSessionInvalidMessage_(resultError.message);
      resultError.adminResultHandled = true;
      throw resultError;
    }
    applyDashboardSummary(result.summary);
    // Backend lama/baru dapat mengembalikan bank soal pada kunci `soal`
    // atau `data`. Bootstrap ringkas sengaja TIDAK membawa kunci itu; tabel
    // dibiarkan pada keadaan memuat sampai loadQuestions() mengisi data.
    // Dengan begitu kegagalan unduh bank soal tidak mengosongkan panel.
    if (Array.isArray(result.soal) || Array.isArray(result.data)) {
      ADMIN.questions = rapikanSatuanDaftarSoal_(
        (Array.isArray(result.soal) && result.soal.length) ? result.soal :
          (Array.isArray(result.data) ? result.data : []));
      DATA_MENTAH.soal = ADMIN.questions;
      terapkanFilterSoal_();
    }
    applySettingsData(result.pengaturan);
    applyBrandingData_(result.branding);
    if (result.profil) {
      ADMIN.nama = result.profil.nama || ADMIN.nama || ADMIN.username;
      ADMIN.role = result.profil.role || ADMIN.role;
      if (result.profil.mapel || result.profil.mapelDiampu) {
        ADMIN.mapelDiampu = pecahMapelGuru_(result.profil.mapelDiampu || result.profil.mapel);
      }
      terapkanHakAkses_();
    }
    ADMIN.tema = result.tema || ADMIN.tema || 'navy';
    if (result.daftarTema && result.daftarTema.length) ADMIN.daftarTema = result.daftarTema;
    isiPilihanTema_(ADMIN.tema);
    terapkanTemaPanel_();
    ADMIN.notifications = result.notifikasi || [];
    applyNotificationBadge_(result.notifikasiBelumDibaca || 0);
    // REVISI 5: isi dropdown "Mapel tujuan" (kartu Import Soal) sejak data
    // awal termuat — tab Kelola Soal tampil tanpa memanggil loadQuestions().
    segarkanMapelImport_();
    return true;
  } catch (error) {
    if (!error.adminResultHandled) showToast('Data awal admin gagal dimuat.', 'error');
    throw error;
  }
}

async function loadDashboard() {
  if (!ADMIN.token || ADMIN.refreshBusy.dashboard) return;
  ADMIN.refreshBusy.dashboard = true;
  try {
    var result = await adminApiBaca_('getDashboardAdmin', {}, 2);
    if (!guardAdminResult(result)) return;
    applyDashboardSummary(result.summary);
  } catch (error) { console.warn('Dashboard gagal:', error); }
  finally { ADMIN.refreshBusy.dashboard = false; }
}

/* =============================== SOAL =============================== */
function updateQuestionFormatHelp(prefix) {
  var type = document.getElementById(prefix + 'Tipe').value;
  var help = {
    PG: '<strong>Pilihan Ganda:</strong> tulis 1 opsi per baris. Contoh opsi: Jakarta, Bandung, Palu. Kunci jawaban: <strong>A</strong>. ' +
      '<strong>Rumus:</strong> copy-paste langsung dari Word/AI didukung otomatis, atau tulis <strong>$x^2 + y^2 = z^2$</strong> / <strong>\\frac{a}{b}</strong> — tampil rapi di peserta.',
    PGK: '<strong>PGK Kategori:</strong> susun pada editor tabel di bawah — kategori jawaban dapat dibuat sendiri (tidak harus Benar/Salah) dan setiap pernyataan diberi kunci kategorinya. Peserta memberi tanda centang (√) pada kolom kategori yang sesuai. ' +
      'Rumus pada pernyataan: copy-paste langsung dari Word/AI didukung otomatis.',
    PGK_MCMA: '<strong>PGK MCMA:</strong> tulis 1 opsi per baris. Kunci dapat lebih dari satu, misalnya: <strong>A,C,D</strong>. ' +
      'Rumus boleh ditempel dari Word/AI, atau tulis <strong>$...$</strong> / <strong>\\frac{a}{b}</strong>. ' +
      '<strong>Opsi bergambar:</strong> teks opsi boleh dikosongkan asalkan gambarnya sudah dipilih pada panel "Gambar pada opsi" di bawah - peserta melihat gambar itu sebagai pilihan.',
    MENJODOHKAN: '<strong>Menjodohkan:</strong> isi pasangan <em>pernyataan &rarr; pasangan</em> pada editor tabel di bawah. ' +
      'Kunci jawaban terisi otomatis, dan pilihan pasangan diacak untuk peserta. Rumus boleh ditempel dari Word/AI.',
    ISIAN: '<strong>Isian:</strong> opsi tidak diperlukan. Gunakan tanda <strong>|</strong> untuk jawaban alternatif, misalnya: Jakarta|DKI Jakarta. ' +
      'Jawaban ber-rumus boleh ditempel dari Word/AI atau ditulis <strong>$3\\sqrt{2}$</strong>.',
    URAIAN: '<strong>Uraian:</strong> opsi tidak diperlukan. Isi rubrik/pedoman penilaian pada kolom kunci jawaban.'
  }[type];
  document.getElementById(prefix + 'FormatHelp').innerHTML = help;

  // PGK Kategori & Menjodohkan memakai editor tabel terstruktur; kolom
  // teks opsi/kunci disembunyikan agar tidak membingungkan.
  var struct = type === 'PGK' || type === 'MENJODOHKAN';
  var optionField = document.getElementById(prefix + 'Opsi');
  optionField.disabled = type === 'ISIAN' || type === 'URAIAN' || struct;
  var opsiWrap = document.getElementById(prefix + 'OpsiWrap');
  if (opsiWrap) opsiWrap.style.display = struct ? 'none' : '';
  var pgkBox = document.getElementById(prefix + 'PgkBox');
  var jodohBox = document.getElementById(prefix + 'JodohBox');
  if (pgkBox) pgkBox.hidden = type !== 'PGK';
  if (jodohBox) jodohBox.hidden = type !== 'MENJODOHKAN';
  optionField.placeholder = type === 'PGK' ? 'Pernyataan 1\\nPernyataan 2'
    : (type === 'MENJODOHKAN' ? 'Ibu kota Jawa Tengah = Semarang\\nIbu kota Jawa Barat = Bandung'
       : 'Opsi 1\\nOpsi 2\\nOpsi 3');

  // Kunci jawaban menjodohkan & PGK Kategori dibentuk otomatis dari editor
  // tabel, jadi kolomnya dikunci agar guru tidak perlu mengetik ulang.
  var keyField = document.getElementById(prefix + 'Kunci');
  if (keyField) {
    var otomatis = type === 'MENJODOHKAN' || type === 'PGK';
    keyField.readOnly = otomatis;
    keyField.placeholder = otomatis
      ? 'Terisi otomatis dari editor tabel di atas.'
      : 'Isi berdasarkan petunjuk format di atas.';
    if (type === 'MENJODOHKAN') perbaruiKunciJodoh_(prefix);
    else if (type === 'PGK') perbaruiKunciPgk_(prefix);
    else if (/^\s*\?(\s*\/\s*\?)*\s*$/.test(keyField.value)) {
      // Tipe diisi manual (PG / PGK MCMA / ISIAN / URAIAN): hapus sisa "?"
      // yang sempat terisi otomatis oleh editor PGK saat form dibuka,
      // agar kolom selalu bersih sebelum guru mengetik.
      keyField.value = '';
    }
  }
  if (type === 'PGK') perbaruiPratinjauPgk_(prefix);
  /* Menjodohkan: pastikan editor & pratinjaunya selalu terisi begitu tipe
     ini dipilih (tidak pernah kosong / tertinggal dari tipe sebelumnya). */
  if (type === 'MENJODOHKAN') {
    if (!JODOH_STATE[prefix] || !(JODOH_STATE[prefix].rows || []).length) resetJodohEditor(prefix);
    else perbaruiPratinjauJodoh_(prefix);
  }
  /* Daftar gambar opsi hanya relevan untuk PG & PGK MCMA. */
  renderOpsiGambar_(prefix);
}

/**
 * Menyambungkan kolom "Label kolom kiri" dengan pratinjau, supaya guru
 * langsung melihat perubahan nama kolom pada tabel pratinjau.
 */
function pasangLabelKolomKiri_(prefix) {
  /* Kolom label hanya ada pada PGK Kategori; Menjodohkan memakai label tetap. */
  var pgk = document.getElementById(prefix + 'PgkLabelKiri');
  if (pgk) {
    pgk.autocomplete = 'off';
    pgk.addEventListener('input', function() {
      if (PGK_STATE[prefix]) PGK_STATE[prefix].labelKiri = this.value;
      perbaruiPratinjauPgk_(prefix);
    });
  }
}

/** Penomoran kolom pasangan Menjodohkan: A, B, C, … Z, AA, AB, … */
function hurufPasanganJodoh_(nomor) {
  /* Satu sumber penomoran huruf di siado-richtext.js (hurufPilihan_). */
  if (window.SRich && typeof SRich.hurufPilihan_ === 'function') return SRich.hurufPilihan_(nomor);
  var n = Math.max(1, parseInt(nomor, 10) || 1);
  var hasil = '';
  while (n > 0) {
    var sisa = (n - 1) % 26;
    hasil = String.fromCharCode(65 + sisa) + hasil;
    n = Math.floor((n - 1) / 26);
  }
  return hasil;
}

/** Label kolom tabel Menjodohkan yang bisa diganti guru (bawaan dipertahankan). */
function labelJodoh_(prefix) {
  var elKiri = document.getElementById(prefix + 'JodohLabelKiri');
  var elKanan = document.getElementById(prefix + 'JodohLabelKanan');
  var kiri = elKiri ? String(elKiri.value || '').trim() : '';
  var kanan = elKanan ? String(elKanan.value || '').trim() : '';
  return { kiri: kiri || 'Pernyataan', kanan: kanan || 'Pasangan Jawaban' };
}

/**
 * Pratinjau tabel Menjodohkan: kolom kiri bernomor 1, 2, 3 … dan kolom
 * pasangan berhuruf A, B, C … (kunci hanya tampak di panel), lengkap dengan
 * gambar/teks lampiran bila ada.
 */
function perbaruiPratinjauJodoh_(prefix) {
  var prev = document.getElementById(prefix + 'JodohPreview');
  var state = JODOH_STATE[prefix];
  if (!prev) return;
  if (!state) { prev.innerHTML = ''; return; }
  var label = labelJodoh_(prefix);
  /* Baris tabel = pernyataan saja. Pengecoh tampil di daftar PILIHAN. */
  var baris = state.rows.filter(function(r) {
    if (r.distraktor) return false;
    return String(r.text || '').trim() || String(r.pasangan || '').trim() ||
      String(r.gambar || '').trim() || String(r.pasanganGambar || '').trim();
  });
  var pengecoh = state.rows.filter(function(r) {
    return r.distraktor && String(r.pasangan || '').trim();
  });
  if (!baris.length) {
    prev.innerHTML = '<p class="pratinjau-kosong">Belum ada pasangan. Tulis pernyataan dan pasangannya, lalu pratinjau tampil di sini.</p>' +
      '<p class="pratinjau-kosong">Tampilan peserta: kolom kiri berisi pernyataan, kolom kanan berupa pilihan ' +
      'pasangan yang diacak server; kunci pasangan hanya tampil di panel ini.</p>';
    return;
  }
  /* 1) Tampilan peserta — persis seperti yang dilihat peserta ujian. */
  var tampilan = '<div class="pgk-cat-scroll"><table class="pgk-table jodoh-table"><thead><tr><th>' +
    SRich.escapeHtml(label.kiri) + '</th><th>' + SRich.escapeHtml(label.kanan) + '</th></tr></thead><tbody>' +
    baris.map(function(r, i) {
      var kiri = String(r.text || '').trim() ? SRich.renderRich(r.text) : '<em>(gambar saja)</em>';
      var teksKanan = String(r.pasangan || '').trim();
      /* Kolom pasangan memakai penomoran A, B, C, … supaya kuncinya mudah dibaca. */
      var kanan = teksKanan
        ? '<span class="jodoh-no jodoh-huruf">' + hurufPasanganJodoh_(i + 1) + '.</span>' +
          '<span class="jodoh-teks">' + SRich.renderRich(teksKanan) + '</span>'
        : '<span class="jodoh-teks">Pilih pasangan</span>';
      /* REVISI 2026-10-02: nomor/huruf ditaruh pada kolomnya sendiri
         (.jodoh-no) dan teks pada kolom teks (.jodoh-teks) sehingga teks
         panjang — termasuk rumus — tidak melewati penomoran dan tidak
         meluber keluar sel. */
      return '<tr><td><div class="jodoh-sel"><span class="jodoh-no">' + (i + 1) + '.</span>' +
        '<div class="jodoh-teks">' + kiri + '</div></div>' +
        SRich.lampiranSlotHtml_(r.gambar, r.gambarJenis, r.alt || ('Lampiran kolom kiri ' + (i + 1))) + '</td>' +
        '<td><span class="pgk-select tiruan jodoh-sel">' + kanan + '</span>' +
        SRich.lampiranSlotHtml_(r.pasanganGambar, r.pasanganJenis, r.pasanganAlt || ('Lampiran kolom kanan ' + (i + 1))) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  /* 2) Kunci pasangan — sengaja hanya ada di panel, tidak pernah sampai ke peserta. */
  var daftarKunci = baris.map(function(r, i) {
    var kiri = String(r.text || '').trim() ? SRich.stripHtml(r.text)
      : (String(r.gambar || '').trim() ? '(gambar/lampiran kolom kiri)' : '(kosong)');
    var kanan = String(r.pasangan || '').trim() ? SRich.stripHtml(r.pasangan)
      : (String(r.pasanganGambar || '').trim() ? '(gambar/lampiran kolom kanan)' : '(kosong)');
    var hurufKunci = String(r.pasangan || '').trim() ? hurufPasanganJodoh_(i + 1) + '. ' : '';
    return '<li><span class="jodoh-kunci-kiri">' + SRich.escapeHtml(kiri) + '</span>' +
      ' <span class="jodoh-kunci-sama">=</span> <b>' + SRich.escapeHtml(hurufKunci + kanan) + '</b></li>';
  }).join('');
  var infoPengecoh = pengecoh.length
    ? '<div class="jodoh-pengecoh-info"><strong><i class="fa-solid fa-shuffle"></i> Pasangan pengecoh</strong> '
      + '(' + pengecoh.length + '): hanya menambah PILIHAN jawaban peserta, tidak pernah menjadi kunci.'
      + '<ul class="jodoh-kunci-list">' + pengecoh.map(function(r) {
        return '<li><span class="jodoh-kunci-kiri">(tanpa pernyataan)</span> '
          + '<span class="jodoh-kunci-sama">+</span> <b>' + SRich.escapeHtml(SRich.stripHtml(r.pasangan)) + '</b></li>';
      }).join('') + '</ul></div>'
    : '';
  prev.innerHTML = tampilan +
    '<div class="jodoh-kunci-panel"><strong><i class="fa-solid fa-key"></i> Kunci Pasangan (Hanya Tampak Di Panel):</strong>' +
    '<ol class="jodoh-kunci-list">' + daftarKunci + '</ol></div>' + infoPengecoh;
  /* Rumus di pernyataan/pasangan ikut dirender KaTeX (dulu hanya PGK yang
     melakukannya, sehingga rumus Menjodohkan tampil sebagai kode LaTeX). */
  SRich.typesetMath(prev);
}

/**
 * Menyusun ulang pratinjau kunci jawaban menjodohkan setiap kali daftar
 * pasangan diubah, sehingga guru langsung melihat hasilnya.
 */
function perbaruiKunciJodoh_(prefix) {
  var tipe = document.getElementById(prefix + 'Tipe');
  var keyField = document.getElementById(prefix + 'Kunci');
  if (!tipe || !keyField || tipe.value !== 'MENJODOHKAN') return;
  // Pada editor edit, pertahankan kunci yang tersimpan. Guru harus mengubah
  // kolom kunci secara manual bila memang ingin mengganti kunci.
  if (prefix === 'e') return;
  // Pengecoh TIDAK menjadi kunci: hanya pasangan nyata yang dipetakan.
  var pasangan = optionsFromField(prefix).filter(function(item) { return !item.distraktor; });
  keyField.value = pasangan.length
    ? pasangan.map(function(item, index) {
        return (index + 1) + '. ' + item.text + ' = ' + item.pasangan;
      }).join('\n')
    : '';
}

/* ==================================================================
 * EDITOR TERSTRUKTUR: PGK KATEGORI & MENJODOHKAN (REVISI 4.0)
 *
 * PGK Kategori mengikuti format gambar: tabel No. | Pernyataan |
 * kolom-kolom kategori; peserta memberi tanda centang (√) pada kolom
 * yang sesuai. Kategori jawaban CUSTOM (tidak harus Benar/Salah).
 * Menjodohkan memakai tabel serupa berisi pasangan pernyataan.
 * ================================================================== */
var PGK_STATE = { f: null, e: null };
var JODOH_STATE = { f: null, e: null };
var RTE_PERTANYAAN = { f: null, e: null };

/* ===== PERATAAN TEKS & TABEL (rata kiri / tengah / kanan / kiri-kanan) =====
 * Editor membershipkan HTML dan membuang atribut style, jadi text-align hilang.
 * Di sini perataan dibaca dari HTML editor SEBELUM dibersihkan, ditulis lagi ke
 * HTML yang disimpan, dan dipasang kembali saat pratinjau maupun tampilan peserta.
 */
var TAG_PERATAAN_ = ['td', 'th', 'caption', 'p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
var NILAI_PERATAAN_ = ['left', 'center', 'right', 'justify'];
var LABEL_PERATAAN_ = { left: 'Left', center: 'Centre', right: 'Right', justify: 'Justify' };
var IKON_PERATAAN_ = {
  left: 'fa-solid fa-align-left',
  center: 'fa-solid fa-align-center',
  right: 'fa-solid fa-align-right',
  justify: 'fa-solid fa-align-justify'
};

function bacaPerataanDari_(el) {
  if (!el || !el.style) return '';
  var nilai = String(el.style.textAlign || '').toLowerCase();
  if (nilai === 'start') nilai = 'left';
  if (nilai === 'justify-all') nilai = 'justify';
  return NILAI_PERATAAN_.indexOf(nilai) === -1 ? '' : nilai;
}

/** Peta perataan per jenis tag, dalam urutan dokumen. */
function petaPerataan_(html) {
  var peta = {};
  if (!html || typeof document === 'undefined') return peta;
  var wadah = document.createElement('div');
  wadah.innerHTML = String(html);
  TAG_PERATAAN_.forEach(function (tag) {
    var daftar = wadah.querySelectorAll(tag);
    var nilai = [];
    for (var i = 0; i < daftar.length; i++) nilai.push(bacaPerataanDari_(daftar[i]));
    peta[tag] = nilai;
  });
  return peta;
}

/** Menuliskan kembali perataan ke HTML yang sudah dibersihkan. */
function terapkanPetaPerataan_(htmlBersih, peta) {
  if (!htmlBersih || typeof document === 'undefined') return htmlBersih;
  var wadah = document.createElement('div');
  wadah.innerHTML = String(htmlBersih);
  Object.keys(peta || {}).forEach(function (tag) {
    var daftar = wadah.querySelectorAll(tag);
    var nilai = peta[tag] || [];
    for (var i = 0; i < daftar.length && i < nilai.length; i++) {
      if (!nilai[i]) continue;
      var lama = daftar[i].getAttribute('style') || '';
      if (lama && lama.charAt(lama.length - 1) !== ';') lama += ';';
      daftar[i].setAttribute('style', lama + 'text-align:' + nilai[i]);
    }
  });
  return wadah.innerHTML;
}

/** Gabungan: ambil perataan dari html mentah, terapkan ke html bersih. */
function gabungPerataan_(htmlBersih, htmlMentah) {
  try { return terapkanPetaPerataan_(htmlBersih, petaPerataan_(htmlMentah)); }
  catch (e) { return htmlBersih; }
}

/** Memasang kembali perataan ke dalam editor (mis. saat membuka form edit). */
function terapkanPerataanKeEditor_(prefix, htmlAsli) {
  var rte = RTE_PERTANYAAN[prefix];
  if (!rte || !rte.el) return;
  try {
    var peta = petaPerataan_(htmlAsli);
    Object.keys(peta).forEach(function (tag) {
      var daftar = rte.el.querySelectorAll(tag);
      var nilai = peta[tag] || [];
      for (var i = 0; i < daftar.length && i < nilai.length; i++) {
        if (nilai[i]) daftar[i].style.textAlign = nilai[i];
      }
    });
  } catch (e) {}
}

/** Blok terdekat: sel tabel bila ada, kalau tidak paragraf/daftar terdekat. */
function blokPerataanDari_(node, areaAtas) {
  var el = node && node.nodeType === 1 ? node : (node ? node.parentNode : null);
  var kandidat = null;
  while (el && el !== areaAtas) {
    var tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'td' || tag === 'th') return el;
    if (TAG_PERATAAN_.indexOf(tag) !== -1 && !kandidat) kandidat = el;
    el = el.parentNode;
  }
  return kandidat;
}

/** Menerapkan perataan pada pilihan; bila di dalam tabel, seluruh sel terpilih. */
function terapkanPerataanSeleksi_(prefix, nilai) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area) return;
  /* Hanya sel yang DIBLOK yang berubah; tidak pernah melebar ke seluruh tabel. */
  var jarak = jarakAktif_(prefix, area);
  var sasaran = sasaranPerataan_(area, jarak);
  if (!sasaran.length) { pulihkanPilihan_(prefix); return; }
  sasaran.forEach(function (el) {
    el.style.textAlign = (nilai === 'left') ? '' : nilai;
    var anak = el.querySelectorAll('p, div');
    for (var j = 0; j < anak.length; j++) anak[j].style.textAlign = '';
  });
  sinkronPertanyaan_(prefix, area);
  pulihkanPilihan_(prefix);
}

/** Menambahkan 4 tombol perataan ke bilah editor. */
function pasangTombolPerataan_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  if (!rte || !rte.el) return;
  var host = rte.el.parentNode;
  var bar = host ? host.querySelector('.srte-bar') : null;
  if (!bar) return;
  /* JANGAN berhenti hanya karena grup perataan sudah ada: dulu early-return di
     sini membuat tombol "Baris / Kolom / Tabel" tidak pernah dipasang bila bilah
     sudah pernah dihias. Pemasangan dipecah ke pastikanTombolBilah_(). */
  if (bar.querySelector('.srte-perataan')) return;
  var grup = document.createElement('span');
  grup.className = 'srte-perataan';
  NILAI_PERATAAN_.forEach(function (nilai) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'srte-btn srte-btn-perataan';
    btn.title = LABEL_PERATAAN_[nilai];
    btn.setAttribute('data-rata', nilai);
    btn.innerHTML = '<i class="' + IKON_PERATAAN_[nilai] + '"></i>';
    btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    btn.addEventListener('click', function () {
      terapkanPerataanSeleksi_(prefix, nilai);
      Array.prototype.forEach.call(grup.querySelectorAll('.srte-btn-perataan'), function (x) {
        x.classList.toggle('srte-aktif', x === btn);
      });
    });
    grup.appendChild(btn);
  });
  bar.appendChild(grup);
}

/* ===== HAPUS GRAFIK (menyertai tombol Sisipkan Grafik) ===== */
var GRAFIK_TERAKHIR_ = { f: null, e: null };

/** Mengingat grafik (svg) yang terakhir diklik di dalam editor. */
function pasangPengingatGrafik_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area || area.__ingatGrafik) return;
  area.__ingatGrafik = true;
  area.addEventListener('mousedown', function (e) {
    var el = e.target, svg = null;
    while (el && el !== area) {
      if (el.tagName && el.tagName.toLowerCase() === 'svg') { svg = el; break; }
      el = el.parentNode;
    }
    if (svg) GRAFIK_TERAKHIR_[prefix] = svg;
  });
}

/** Grafik di posisi kursor, atau grafik terakhir yang diklik. */
function grafikDiKursor_(prefix, area) {
  var jarak = jarakAktif_(prefix, area);
  var titik = jarak ? jarak.startContainer : null;
  var el = titik ? (titik.nodeType === 1 ? titik : titik.parentNode) : null;
  while (el && el !== area) {
    if (el.tagName && el.tagName.toLowerCase() === 'svg') return el;
    el = el.parentNode;
  }
  var ingat = GRAFIK_TERAKHIR_[prefix];
  if (ingat && ingat.parentNode && area.contains(ingat)) return ingat;
  return null;
}

/** Menghapus grafik di posisi kursor (atau yang terakhir diklik). */
function hapusGrafik_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area) return;
  var svg = grafikDiKursor_(prefix, area);
  if (!svg) {
    window.alert('Klik dulu grafik yang ingin dihapus, lalu tekan tombol Hapus Grafik.');
    return;
  }
  if (!window.confirm('Hapus grafik ini?')) return;
  var induk = svg.parentNode;
  induk.removeChild(svg);
  while (induk && induk !== area && induk.childNodes.length === 0 &&
         induk.tagName && ['p', 'div', 'span'].indexOf(induk.tagName.toLowerCase()) !== -1) {
    var naik = induk.parentNode;
    naik.removeChild(induk);
    induk = naik;
  }
  GRAFIK_TERAKHIR_[prefix] = null;
  try { area.focus(); } catch (e) {}
  sinkronPertanyaan_(prefix, area);
}

/** Tombol hapus grafik, dipasang TEPAT di sebelah tombol Sisipkan Grafik. */
function pasangTombolHapusGrafik_(prefix, bar) {
  if (!bar || bar.querySelector('.srte-btn-hapus-grafik')) return;
  var tombolGrafik = null;
  var semua = bar.querySelectorAll('.srte-btn');
  for (var i = 0; i < semua.length; i++) {
    var judul = String(semua[i].getAttribute('title') || '').toLowerCase();
    if (judul.indexOf('sisipkan grafik') === 0) { tombolGrafik = semua[i]; break; }
  }
  if (!tombolGrafik) return;
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'srte-btn srte-btn-hapus-grafik';
  btn.title = 'Hapus Grafik';
  btn.innerHTML = '<i class="fa-solid fa-chart-simple"></i><i class="fa-solid fa-xmark srte-silang"></i>';
  btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
  btn.addEventListener('click', function (e) { e.preventDefault(); hapusGrafik_(prefix); });
  tombolGrafik.parentNode.insertBefore(btn, tombolGrafik.nextSibling);
}

/** Memastikan tombol perataan + Baris/Kolom/Tabel selalu ada di bilah.
 *  Dipanggil saat mulai, saat editor difokuskan, dan lewat MutationObserver
 *  sehingga tombol kembali sendiri bila bilah dibangun ulang oleh pustaka. */
function pastikanTombolBilah_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  if (!rte || !rte.el) return;
  var host = rte.el.parentNode;
  var bar = host ? host.querySelector('.srte-bar') : null;
  if (!bar) return;
  pasangTombolPerataan_(prefix);
  if (!bar.querySelector('.srte-btn-tabel')) pasangMenuTabel_(prefix, bar);
  pasangPengingatGrafik_(prefix);
  pasangTombolHapusGrafik_(prefix, bar);
  pasangNavigasiTabel_(prefix);
  if (!rte.__pantauBilah && typeof MutationObserver === 'function') {
    rte.__pantauBilah = new MutationObserver(function () {
      if (!bar.querySelector('.srte-btn-tabel') ||
          !bar.querySelector('.srte-btn-hapus-grafik')) pastikanTombolBilah_(prefix);
    });
    rte.__pantauBilah.observe(bar, { childList: true });
  }
}


/* ===== NAVIGASI & HAPUS TABEL (13 Nov 2026) =====
 * a) perataan hanya mengenai sel yang benar-benar DIBLOK
 * b) Tab / panah atas-bawah-kiri-kanan bekerja di dalam tabel tanpa klik mouse
 * c) tombol Hapus tabel membuang tabel di posisi kursor
 */
var PILIHAN_TERAKHIR_ = { f: null, e: null };

/** Menyimpan pilihan terakhir di dalam editor (supaya tidak hilang saat klik bilah). */
function simpanPilihan_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  if (!rte || !rte.el) return;
  var sel = window.getSelection ? window.getSelection() : null;
  if (!sel || !sel.rangeCount) return;
  var r = sel.getRangeAt(0);
  if (rte.el.contains(r.commonAncestorContainer)) PILIHAN_TERAKHIR_[prefix] = r.cloneRange();
}

/** Mengembalikan fokus + pilihan ke editor, tanpa perlu klik mouse. */
function pulihkanPilihan_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  if (!rte || !rte.el) return;
  try { rte.el.focus(); } catch (e) {}
  var r = PILIHAN_TERAKHIR_[prefix];
  if (!r) return;
  try {
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  } catch (e) {}
}

/** Pilihan yang sedang berlaku: dari layar, atau dari simpanan terakhir. */
function jarakAktif_(prefix, area) {
  var sel = window.getSelection ? window.getSelection() : null;
  if (sel && sel.rangeCount) {
    var r = sel.getRangeAt(0);
    if (area.contains(r.commonAncestorContainer)) return r;
  }
  var simpan = PILIHAN_TERAKHIR_[prefix];
  if (simpan && area.contains(simpan.commonAncestorContainer)) return simpan;
  return null;
}

/** Sel tabel (td/th) terdekat dari sebuah titik simpul. */
function selDariTitik_(titik, area) {
  var el = titik ? (titik.nodeType === 1 ? titik : titik.parentNode) : null;
  while (el && el !== area) {
    var tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'td' || tag === 'th') return el;
    el = el.parentNode;
  }
  return null;
}

/** Tabel terdekat dari sebuah titik simpul. */
function tabelDariTitik_(titik, area) {
  var el = titik ? (titik.nodeType === 1 ? titik : titik.parentNode) : null;
  while (el && el !== area) {
    if (el.tagName && el.tagName.toLowerCase() === 'table') return el;
    el = el.parentNode;
  }
  return null;
}

/* ===== SASARAN PERATAAN =====
 * Aturan tegas: yang berubah hanya sel yang diblok. Blok satu kolom -> satu
 * kolom itu saja. Kursor tanpa blok -> sel tempat kursor berada. Bila di luar
 * tabel -> paragraf/daftar terdekat. TIDAK PERNAH melebar ke seluruh tabel. */
function sasaranPerataan_(area, jarak) {
  var hasil = [];
  if (!jarak) return hasil;

  /* Tabel: sasaran = PERSEGI ANTARA sel awal dan sel akhir.
     intersectsNode TIDAK dipakai karena ia ikut menghitung sel yang berada di
     antara kedua titik pada urutan dokumen — akibatnya memblok kolom nomor
     baris 1-2 ikut menyeret kolom lain pada baris yang sama. */
  var selAwal  = selDariTitik_(jarak.startContainer, area);
  var selAkhir = selDariTitik_(jarak.endContainer, area);
  if (selAwal && selAkhir) {
    var posA = posisiSel_(selAwal), posB = posisiSel_(selAkhir);
    if (posA && posB && posA.tabel === posB.tabel) {
      if (jarak.collapsed) return [selAwal];
      var b1 = Math.min(posA.baris, posB.baris), b2 = Math.max(posA.baris, posB.baris);
      var k1 = Math.min(posA.kolom, posB.kolom), k2 = Math.max(posA.kolom, posB.kolom);
      for (var b = b1; b <= b2; b++) {
        for (var k = k1; k <= k2; k++) {
          var sel = posA.kisi[b] && posA.kisi[b][k];
          if (sel) hasil.push(sel);
        }
      }
      if (hasil.length) return hasil;
    }
  }

  /* Di luar tabel: paragraf/daftar/judul yang tersentuh blok teks. */
  if (!jarak.collapsed) {
    var blokKena = area.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6');
    for (var i = 0; i < blokKena.length; i++) {
      var kena = false;
      try { kena = jarak.intersectsNode(blokKena[i]); } catch (e) { kena = false; }
      if (kena) hasil.push(blokKena[i]);
    }
    if (hasil.length) return hasil;
  }
  if (selAwal) return [selAwal];
  var blok = blokPerataanDari_(jarak.startContainer, area);
  return blok ? [blok] : [];
}

/** Menyimpan isi editor ke textarea cadangan. */
function sinkronPertanyaan_(prefix, area) {
  var rte = RTE_PERTANYAAN[prefix];
  var ta = document.getElementById(prefix + 'Pertanyaan');
  if (!rte || !ta || !area) return;
  ta.value = gabungPerataan_(rte.getHtml(), area.innerHTML);
}

/* ===== NAVIGASI PAPAN TUNJUK DI DALAM TABEL ===== */
/** Kisi visual tabel: kolom dihitung dengan memperhatikan colspan & rowspan. */
function kisiVisual_(tabel) {
  var baris = Array.prototype.slice.call(tabel.querySelectorAll('tr'));
  var kisi = [];
  var lanjut = {};   /* kolom -> {cell, sisa} dari rowspan di atasnya */
  for (var b = 0; b < baris.length; b++) {
    kisi[b] = [];
    var anak = Array.prototype.slice.call(baris[b].children).filter(function (x) {
      var t = x.tagName ? x.tagName.toLowerCase() : '';
      return t === 'td' || t === 'th';
    });
    var k = 0, idx = 0;
    for (;;) {
      if (lanjut[k]) {
        kisi[b][k] = lanjut[k].cell;
        lanjut[k].sisa--;
        if (lanjut[k].sisa <= 0) delete lanjut[k];
        k++;
        continue;
      }
      if (idx >= anak.length) break;
      var selnya = anak[idx++];
      var cs = Math.max(1, parseInt(selnya.getAttribute('colspan') || '1', 10) || 1);
      var rs = Math.max(1, parseInt(selnya.getAttribute('rowspan') || '1', 10) || 1);
      for (var c = 0; c < cs; c++) {
        kisi[b][k] = selnya;
        if (rs > 1) lanjut[k] = { cell: selnya, sisa: rs - 1 };
        k++;
      }
    }
  }
  return kisi;
}

function posisiSel_(sel) {
  var tabel = sel && sel.closest ? sel.closest('table') : null;
  if (!tabel) return null;
  var kisi = kisiVisual_(tabel);
  for (var b = 0; b < kisi.length; b++) {
    var k = kisi[b].indexOf(sel);
    if (k !== -1) return { tabel: tabel, kisi: kisi, baris: b, kolom: k };
  }
  return null;
}

function fokusSel_(sel, keAwal) {
  if (!sel) return;
  var r = document.createRange();
  r.selectNodeContents(sel);
  r.collapse(keAwal === true);
  var s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
  if (sel.scrollIntoView) { try { sel.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
}

function geserSel_(sel, arah) {
  var pos = posisiSel_(sel);
  if (!pos) return false;
  var b = pos.baris, k = pos.kolom, kisi = pos.kisi;
  var tujuan = null;
  if (arah === 'kanan') {
    if (k + 1 < kisi[b].length) tujuan = kisi[b][k + 1];
    else if (b + 1 < kisi.length && kisi[b + 1].length) tujuan = kisi[b + 1][0];
  } else if (arah === 'kiri') {
    if (k - 1 >= 0) tujuan = kisi[b][k - 1];
    else if (b - 1 >= 0 && kisi[b - 1].length) tujuan = kisi[b - 1][kisi[b - 1].length - 1];
  } else if (arah === 'bawah') {
    if (b + 1 < kisi.length && kisi[b + 1].length) tujuan = kisi[b + 1][Math.min(k, kisi[b + 1].length - 1)];
  } else if (arah === 'atas') {
    if (b - 1 >= 0 && kisi[b - 1].length) tujuan = kisi[b - 1][Math.min(k, kisi[b - 1].length - 1)];
  }
  if (!tujuan) return false;
  fokusSel_(tujuan, arah === 'kiri' || arah === 'atas');
  return true;
}

/** Apakah kursor berada di ujung awal/akhir isi sel. */
function diUjung_(sel, ujung) {
  var s = window.getSelection ? window.getSelection() : null;
  if (!s || !s.rangeCount) return false;
  var r = s.getRangeAt(0);
  if (!r.collapsed) return false;
  var uji = document.createRange();
  uji.selectNodeContents(sel);
  try {
    if (ujung === 'akhir') { uji.setStart(r.endContainer, r.endOffset); return uji.toString().trim() === ''; }
    uji.setEnd(r.startContainer, r.startOffset);
    return uji.toString().trim() === '';
  } catch (e) { return false; }
}

/** Baris baru di akhir tabel (dipakai saat Tab di sel terakhir). */
function tambahBarisTabel_(pos) {
  var terakhir = pos.kisi[pos.kisi.length - 1];
  if (!terakhir || !terakhir.length) return null;
  var tr = terakhir[0].parentNode;
  var baru = tr.cloneNode(false);
  for (var i = 0; i < terakhir.length; i++) {
    var td = document.createElement('td');
    td.innerHTML = '<br>';
    baru.appendChild(td);
  }
  tr.parentNode.appendChild(baru);
  var isi = baru.children[0] || null;
  fokusSel_(isi, false);
  return isi;
}

function pasangNavigasiTabel_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  if (!rte || !rte.el || rte.__navTabel) return;
  var area = rte.el;
  rte.__navTabel = true;

  ['keyup', 'mouseup', 'focus'].forEach(function (ev) {
    area.addEventListener(ev, function () {
      simpanPilihan_(prefix);
      pastikanTombolBilah_(prefix);
    });
  });

  area.addEventListener('keydown', function (e) {
    var s = window.getSelection ? window.getSelection() : null;
    if (!s || !s.rangeCount) return;
    var r = s.getRangeAt(0);
    var sel = selDariTitik_(r.startContainer, area);
    if (!sel) return;
    var kunci = e.key;

    if (kunci === 'Tab') {
      var pos = posisiSel_(sel);
      if (!pos) return;
      var b = pos.baris, k = pos.kolom, tujuan = null;
      if (e.shiftKey) {
        if (k > 0) tujuan = pos.kisi[b][k - 1];
        else if (b > 0 && pos.kisi[b - 1].length) tujuan = pos.kisi[b - 1][pos.kisi[b - 1].length - 1];
      } else {
        if (k + 1 < pos.kisi[b].length) tujuan = pos.kisi[b][k + 1];
        else if (b + 1 < pos.kisi.length && pos.kisi[b + 1].length) tujuan = pos.kisi[b + 1][0];
        else { e.preventDefault(); tambahBarisTabel_(pos); sinkronPertanyaan_(prefix, area); return; }
      }
      e.preventDefault();
      fokusSel_(tujuan, e.shiftKey === true);
      sinkronPertanyaan_(prefix, area);
      return;
    }

    if (kunci === 'ArrowDown' || kunci === 'ArrowUp') {
      if (geserSel_(sel, kunci === 'ArrowDown' ? 'bawah' : 'atas')) {
        e.preventDefault();
        sinkronPertanyaan_(prefix, area);
      }
      return;
    }
    if (kunci === 'ArrowRight' && diUjung_(sel, 'akhir')) {
      if (geserSel_(sel, 'kanan')) { e.preventDefault(); sinkronPertanyaan_(prefix, area); }
      return;
    }
    if (kunci === 'ArrowLeft' && diUjung_(sel, 'awal')) {
      if (geserSel_(sel, 'kiri')) { e.preventDefault(); sinkronPertanyaan_(prefix, area); }
      return;
    }
  });
}

/* ===== HAPUS TABEL ===== */
function hapusTabelDiKursor_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area) return;
  var jarak = jarakAktif_(prefix, area);
  var tabel = jarak ? tabelDariTitik_(jarak.startContainer, area) : null;
  if (!tabel) {
    window.alert('Letakkan kursor di dalam tabel, lalu pilih Baris / Kolom / Tabel > Hapus Tabel.');
    return;
  }
  if (!window.confirm('Hapus seluruh tabel ini beserta isinya?')) return;
  var ganti = document.createElement('p');
  ganti.innerHTML = '<br>';
  tabel.parentNode.replaceChild(ganti, tabel);
  PILIHAN_TERAKHIR_[prefix] = null;
  fokusSel_(ganti, false);
  simpanPilihan_(prefix);
  sinkronPertanyaan_(prefix, area);
}

/** Rentang sel yang sedang diblok (atau sel tempat kursor). */
function rentangSel_(prefix, area) {
  var jarak = jarakAktif_(prefix, area);
  if (!jarak) return null;
  var awal = selDariTitik_(jarak.startContainer, area);
  var akhir = selDariTitik_(jarak.endContainer, area) || awal;
  if (!awal) return null;
  var pA = posisiSel_(awal), pB = posisiSel_(akhir) || pA;
  if (!pA) return null;
  return {
    tabel: pA.tabel,
    kisi: pA.kisi,
    jarak: jarak,
    baris1: Math.min(pA.baris, pB.baris), baris2: Math.max(pA.baris, pB.baris),
    kolom1: Math.min(pA.kolom, pB.kolom), kolom2: Math.max(pA.kolom, pB.kolom)
  };
}

function rapikanTabelKosong_(prefix, area, tabel) {
  var sisaSel = tabel.querySelectorAll('td, th').length;
  var sisaBaris = tabel.querySelectorAll('tr').length;
  if (sisaBaris > 0 && sisaSel > 0) return false;
  var ganti = document.createElement('p');
  ganti.innerHTML = '<br>';
  if (tabel.parentNode) tabel.parentNode.replaceChild(ganti, tabel);
  PILIHAN_TERAKHIR_[prefix] = null;
  fokusSel_(ganti, false);
  simpanPilihan_(prefix);
  sinkronPertanyaan_(prefix, area);
  return true;
}

/** Hapus baris yang diblok (atau baris tempat kursor). */
function hapusBaris_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area) return;
  var r = rentangSel_(prefix, area);
  if (!r) { window.alert('Letakkan kursor di dalam tabel, lalu pilih Baris / Kolom / Tabel > Hapus Baris.'); return; }
  var trs = Array.prototype.slice.call(r.tabel.querySelectorAll('tr'));
  var dipilih = [];
  for (var b = r.baris1; b <= r.baris2; b++) if (trs[b]) dipilih.push(trs[b]);
  if (!dipilih.length) return;
  if (!window.confirm('Hapus ' + dipilih.length + ' baris ini beserta isinya?')) return;
  dipilih.forEach(function (tr) { if (tr.parentNode) tr.parentNode.removeChild(tr); });
  if (!rapikanTabelKosong_(prefix, area, r.tabel)) {
    PILIHAN_TERAKHIR_[prefix] = null;
    try { area.focus(); } catch (e) {}
    sinkronPertanyaan_(prefix, area);
  }
}

/** Hapus kolom yang diblok (atau kolom tempat kursor). */
function hapusKolom_(prefix) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area) return;
  var r = rentangSel_(prefix, area);
  if (!r) { window.alert('Letakkan kursor di dalam tabel, lalu pilih Baris / Kolom / Tabel > Hapus Kolom.'); return; }

  /* Untuk tiap sel: berapa kolom terpilih yang ditutupinya (menghormati colspan). */
  var rencana = [];
  for (var b = 0; b < r.kisi.length; b++) {
    for (var k = r.kolom1; k <= r.kolom2; k++) {
      var c = r.kisi[b] && r.kisi[b][k];
      if (!c) continue;
      var catatan = null;
      for (var i = 0; i < rencana.length; i++) if (rencana[i].sel === c) { catatan = rencana[i]; break; }
      if (!catatan) { catatan = { sel: c, kena: 0 }; rencana.push(catatan); }
      catatan.kena++;
    }
  }
  if (!rencana.length) return;
  var jumlahKolom = r.kolom2 - r.kolom1 + 1;
  if (!window.confirm('Hapus ' + jumlahKolom + ' kolom ini beserta isinya?')) return;

  rencana.forEach(function (it) {
    var cs = Math.max(1, parseInt(it.sel.getAttribute('colspan') || '1', 10) || 1);
    if (cs > it.kena) {
      var sisa = cs - it.kena;
      if (sisa > 1) it.sel.setAttribute('colspan', String(sisa));
      else it.sel.removeAttribute('colspan');
      return;
    }
    if (it.sel.parentNode) it.sel.parentNode.removeChild(it.sel);
  });
  if (!rapikanTabelKosong_(prefix, area, r.tabel)) {
    PILIHAN_TERAKHIR_[prefix] = null;
    try { area.focus(); } catch (e) {}
    sinkronPertanyaan_(prefix, area);
  }
}

/* ===== TAMBAH BARIS / KOLOM / TABEL ===== */

/** Baris acuan untuk penambahan: dari blok, atau baris tempat kursor. */
function barisAcuan_(r, diAtas) {
  var trs = Array.prototype.slice.call(r.tabel.querySelectorAll('tr'));
  var b = diAtas ? r.baris1 : r.baris2;
  return { trs: trs, tr: trs[b] || null, indeks: b };
}

/** Tambah baris di atas / di bawah baris acuan. */
function tambahBaris_(prefix, diAtas) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area) return;
  var r = rentangSel_(prefix, area);
  if (!r) { window.alert('Letakkan kursor di dalam tabel, lalu pilih Baris / Kolom / Tabel > Tambah Baris Diatas / Dibawah.'); return; }

  var acuan = barisAcuan_(r, diAtas);
  if (!acuan.tr) return;
  /* Jumlah sel = lebar VISUAL tabel (kolom tergabung dihitung terpisah),
     supaya baris baru selalu lurus dengan seluruh kolom di atasnya. */
  var lebar = 1;
  for (var bb = 0; bb < r.kisi.length; bb++) {
    if (r.kisi[bb] && r.kisi[bb].length > lebar) lebar = r.kisi[bb].length;
  }

  var trBaru = document.createElement('tr');
  for (var i = 0; i < lebar; i++) {
    var sel = document.createElement('td');
    sel.innerHTML = '<br>';
    trBaru.appendChild(sel);
  }
  acuan.tr.parentNode.insertBefore(trBaru, diAtas ? acuan.tr : acuan.tr.nextSibling);

  PILIHAN_TERAKHIR_[prefix] = null;
  fokusSel_(trBaru.children[0] || null, false);
  simpanPilihan_(prefix);
  sinkronPertanyaan_(prefix, area);
}

/** Tambah kolom di kiri / kanan kolom acuan (menghormati colspan). */
function tambahKolom_(prefix, diKiri) {
  var rte = RTE_PERTANYAAN[prefix];
  var area = rte && rte.el;
  if (!area) return;
  var r = rentangSel_(prefix, area);
  if (!r) { window.alert('Letakkan kursor di dalam tabel, lalu pilih Baris / Kolom / Tabel > Tambah Kolom Dikiri / Dikanan.'); return; }

  var sasaran = diKiri ? r.kolom1 : r.kolom2 + 1;
  var trs = Array.prototype.slice.call(r.tabel.querySelectorAll('tr'));
  var barisTidakSejajar = 0;
  var selPertamaBaru = null;

  for (var b = 0; b < trs.length; b++) {
    var baris = trs[b];
    var milikSendiri = Array.prototype.slice.call(baris.children).filter(function (x) {
      var t = x.tagName ? x.tagName.toLowerCase() : '';
      return t === 'td' || t === 'th';
    });
    if (!milikSendiri.length) continue;

    /* Kolom visual awal tiap sel pada baris ini (menghormati rowspan). */
    var kisiBaris = r.kisi[b] || [];
    var awal = milikSendiri.map(function (c) { return kisiBaris.indexOf(c); });

    var sisipSebelum = null;
    for (var i = 0; i < milikSendiri.length; i++) {
      var k0 = awal[i];
      if (k0 < 0) continue;
      var cs = parseInt(milikSendiri[i].getAttribute('colspan') || '1', 10) || 1;
      if (k0 >= sasaran) { sisipSebelum = milikSendiri[i]; break; }
      if (k0 < sasaran && sasaran < k0 + cs) { sisipSebelum = milikSendiri[i].nextSibling; break; }
    }

    /* Baris yang slotnya tertutup rowspan dari baris atas: lewati agar tidak miring. */
    var tertutup = r.kisi[b] && r.kisi[b][sasaran] && milikSendiri.indexOf(r.kisi[b][sasaran]) === -1;
    if (tertutup) { barisTidakSejajar++; continue; }

    var selBaru = document.createElement('td');
    selBaru.innerHTML = '<br>';
    baris.insertBefore(selBaru, sisipSebelum);
    if (!selPertamaBaru && b >= r.baris1) selPertamaBaru = selBaru;
  }

  PILIHAN_TERAKHIR_[prefix] = null;
  if (selPertamaBaru) fokusSel_(selPertamaBaru, false);
  simpanPilihan_(prefix);
  sinkronPertanyaan_(prefix, area);
  if (barisTidakSejajar && window.console && console.info) {
    console.info('[tabel] ' + barisTidakSejajar + ' baris dilewati (sel gabungan/rowspan) agar susunan tetap lurus.');
  }
}

/* ===== MENU KECIL (dipakai tombol Tambah & Hapus) ===== */
function tutupMenuAksi_() {
  var lama = document.querySelector('.srte-menu-aksi');
  if (lama && lama.parentNode) lama.parentNode.removeChild(lama);
  document.removeEventListener('mousedown', tutupMenuAksi_.luar, true);
}
tutupMenuAksi_.luar = function (e) {
  var menu = document.querySelector('.srte-menu-aksi');
  if (menu && !menu.contains(e.target)) tutupMenuAksi_();
};

function bukaMenuAksi_(prefix, tombol, daftar) {
  var sudahAda = document.querySelector('.srte-menu-aksi');
  var kunciLama = sudahAda ? sudahAda.getAttribute('data-kunci') : null;
  tutupMenuAksi_();
  var kunci = prefix + '|' + tombol.className;
  if (sudahAda && kunciLama === kunci) return;

  var menu = document.createElement('div');
  menu.className = 'srte-menu-aksi';
  menu.setAttribute('data-kunci', kunci);
  var kotak = tombol.getBoundingClientRect();
  menu.style.top = Math.round(kotak.bottom + (window.scrollY || 0) + 6) + 'px';
  menu.style.left = Math.round(Math.min(kotak.left + (window.scrollX || 0),
    (window.innerWidth || 1024) - 220)) + 'px';

  daftar.forEach(function (p) {
    if (p.pisah) {
      var grs = document.createElement('div');
      grs.className = 'srte-pisah';
      menu.appendChild(grs);
    }
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'srte-item' + (p.danger ? ' danger' : '');
    b.innerHTML = '<i class="' + p.ikon + '"></i><span>' + p.label + '</span>';
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });
    b.addEventListener('click', function () { tutupMenuAksi_(); p.aksi(); });
    menu.appendChild(b);
  });

  document.body.appendChild(menu);
  setTimeout(function () { document.addEventListener('mousedown', tutupMenuAksi_.luar, true); }, 0);
}

/** Satu menu untuk semua tindakan tabel: tambah & hapus. */
function pasangMenuTabel_(prefix, bar) {
  if (!bar || bar.querySelector('.srte-btn-tabel')) return;
  simpanPilihan_(prefix);
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'srte-btn srte-btn-tabel';
  btn.title = 'Baris / Kolom / Tabel';
  btn.innerHTML = '<i class="fa-solid fa-plus"></i>';
  btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
  btn.addEventListener('click', function (e) {
    e.preventDefault();
    simpanPilihan_(prefix);
    bukaMenuAksi_(prefix, btn, [
      { ikon: 'fa-solid fa-arrow-up',              label: 'Tambah Baris Diatas',   aksi: function () { tambahBaris_(prefix, true); } },
      { ikon: 'fa-solid fa-arrow-down',            label: 'Tambah Baris Dibawah',  aksi: function () { tambahBaris_(prefix, false); } },
      { ikon: 'fa-solid fa-arrow-left',            label: 'Tambah Kolom Dikiri',   aksi: function () { tambahKolom_(prefix, true); } },
      { ikon: 'fa-solid fa-arrow-right',           label: 'Tambah Kolom Dikanan',  aksi: function () { tambahKolom_(prefix, false); } },
      { ikon: 'fa-solid fa-minus',                 label: 'Hapus Baris',   pisah: true, aksi: function () { hapusBaris_(prefix); } },
      { ikon: 'fa-solid fa-grip-lines-vertical',   label: 'Hapus Kolom',            aksi: function () { hapusKolom_(prefix); } },
      { ikon: 'fa-solid fa-rectangle-xmark',       label: 'Hapus Tabel',   danger: true, aksi: function () { hapusTabelDiKursor_(prefix); } }
    ]);
  });
  bar.appendChild(btn);
}

/* Pratinjau & tampilan peserta: pasang kembali perataan sesudah dibersihkan. */
(function pasangPerataanRender_() {
  if (!window.SRich || SRich.__perataanTerpasang) return;
  var renderAsli = SRich.renderRich;
  SRich.renderRich = function (html) {
    var bersih = renderAsli.apply(this, arguments);
    try { return gabungPerataan_(bersih, html); } catch (e) { return bersih; }
  };
  SRich.__perataanTerpasang = true;
})();



function pgkStateDefault() {
  return { labelKiri: '', kategori: kategoriObjek_(['Informasi Penting', 'Dapat Diabaikan']), rows: [] };
}

function renderPgkKategoriChips(prefix) {
  var state = PGK_STATE[prefix];
  var wrap = document.getElementById(prefix + 'PgkKategori');
  if (!wrap || !state) return;
  wrap.innerHTML = '';
  state.kategori.forEach(function(item, idx) {
    var nama = namaKategori_(item);
    var chip = document.createElement('span');
    chip.className = 'kategori-chip';
    var inp = document.createElement('input');
    inp.value = nama;
    inp.maxLength = 40;
    inp.setAttribute('aria-label', 'Nama kategori ' + (idx + 1));
    inp.autocomplete = 'off';
    inp.spellcheck = false;
    inp.addEventListener('input', function() {
      var lama = namaKategori_(state.kategori[idx]);
      var objek = state.kategori[idx];
      if (objek && typeof objek === 'object') objek.nama = this.value;
      else state.kategori[idx] = kategoriObjek_([this.value])[0];
      state.rows.forEach(function(r) { if (r.kunci === lama) r.kunci = this.value; });
      syncPgkRowSelects(prefix);
      perbaruiKunciPgk_(prefix);
      perbaruiPratinjauPgk_(prefix);
    });
    var del = document.createElement('button');
    del.type = 'button';
    del.title = 'Hapus kategori ini';
    del.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    del.addEventListener('click', function() {
      if (state.kategori.length <= 2) { showToast('Minimal dua kategori.', 'error'); return; }
      var buang = namaKategori_(state.kategori.splice(idx, 1)[0]);
      state.rows.forEach(function(r) { if (r.kunci === buang) r.kunci = ''; });
      renderPgkKategoriChips(prefix);
      syncPgkRowSelects(prefix);
      perbaruiKunciPgk_(prefix);
      perbaruiPratinjauPgk_(prefix);
    });
    chip.appendChild(inp);
    chip.appendChild(del);
    wrap.appendChild(chip);
  });
  var add = document.createElement('button');
  add.type = 'button';
  add.className = 'admin-secondary';
  add.style.minHeight = '30px';
  add.innerHTML = '<i class="fa-solid fa-plus"></i> Kategori';
  add.addEventListener('click', function() {
    if (state.kategori.length >= 5) { showToast('Maksimal lima kategori.', 'error'); return; }
    state.kategori.push(kategoriObjek_(['Kategori ' + (state.kategori.length + 1)])[0]);
    renderPgkKategoriChips(prefix);
    syncPgkRowSelects(prefix);
    perbaruiPratinjauPgk_(prefix);
  });
  wrap.appendChild(add);
}

function syncOnePgkSelect(sel, state, rowState) {
  var val = rowState.kunci;
  sel.innerHTML = '<option value="">Pilih kategori kunci</option>' + state.kategori.map(function(k) {
    var nama = namaKategori_(k);
    return '<option value="' + SRich.escapeHtml(nama) + '">' + SRich.escapeHtml(nama) + '</option>';
  }).join('');
  var cocok = state.kategori.filter(function(k) {
    return namaKategori_(k) === val;
  })[0];
  if (cocok) sel.value = namaKategori_(cocok);
  else { sel.value = ''; rowState.kunci = ''; }
}
function syncPgkRowSelects(prefix) {
  var state = PGK_STATE[prefix];
  var rowsWrap = document.getElementById(prefix + 'PgkRows');
  if (!state || !rowsWrap) return;
  var sels = rowsWrap.querySelectorAll('select');
  state.rows.forEach(function(r, i) { if (sels[i]) syncOnePgkSelect(sels[i], state, r); });
}
function pgkRenumber(prefix, wrapId) {
  var rowsWrap = document.getElementById(wrapId || (prefix + 'PgkRows'));
  var nos = rowsWrap.querySelectorAll('.pgk-no');
  for (var i = 0; i < nos.length; i++) nos[i].textContent = String(i + 1);
}

function pgkAddRow(prefix, html, kunci) {
  var state = PGK_STATE[prefix];
  var rowsWrap = document.getElementById(prefix + 'PgkRows');
  var row = document.createElement('div');
  row.className = 'pgk-row';
  var no = document.createElement('div'); no.className = 'pgk-no';
  var host = document.createElement('div');
  var sel = document.createElement('select');
  sel.title = 'Kunci kategori pernyataan ini';
  var del = document.createElement('button');
  del.type = 'button'; del.className = 'pgk-del';
  del.title = 'Hapus pernyataan';
  del.innerHTML = '<i class="fa-solid fa-trash"></i>';
  row.appendChild(no); row.appendChild(host); row.appendChild(sel); row.appendChild(del);
  rowsWrap.appendChild(row);

  var rowState = { html: html || '', kunci: kunci || '' };
  state.rows.push(rowState);
  var editor = SRich.mountEditor(host, {
    compact: true,
    placeholder: 'Tulis pernyataan (dukung tebal/miring/tabel/rumus)...',
    onChange: function() {
      rowState.html = editor.getHtml();
      perbaruiPratinjauPgk_(prefix);
    }
  });
  rowState._editor = editor;
  editor.setHtml(rowState.html);
  sel.addEventListener('change', function() {
    rowState.kunci = sel.value;
    perbaruiKunciPgk_(prefix);
    perbaruiPratinjauPgk_(prefix);
  });
  del.addEventListener('click', function() {
    if (state.rows.length <= 1) { showToast('Minimal satu pernyataan.', 'error'); return; }
    var i = state.rows.indexOf(rowState);
    state.rows.splice(i, 1);
    if (row.parentNode) row.parentNode.removeChild(row);
    pgkRenumber(prefix);
    perbaruiKunciPgk_(prefix);
    perbaruiPratinjauPgk_(prefix);
  });
  syncOnePgkSelect(sel, state, rowState);
  pgkRenumber(prefix);
  return rowState;
}

function resetPgkEditor(prefix, data) {
  var dasar = data && data.kategori && data.kategori.length >= 2
    ? data.kategori : ['Informasi Penting', 'Dapat Diabaikan'];
  PGK_STATE[prefix] = {
    labelKiri: String((data && data.labelKiri) || ''),
    kategori: kategoriObjek_(dasar, (data && data.gambarKategori) || []).slice(),
    rows: []
  };
  var labelEl = document.getElementById(prefix + 'PgkLabelKiri');
  if (labelEl) labelEl.value = PGK_STATE[prefix].labelKiri;
  var rowsWrap = document.getElementById(prefix + 'PgkRows');
  if (rowsWrap) rowsWrap.innerHTML = '';
  renderPgkKategoriChips(prefix);
  var rows = data && data.rows && data.rows.length ? data.rows : [{ html: '', kunci: '' }];
  rows.forEach(function(r) { pgkAddRow(prefix, r.html, r.kunci); });
  perbaruiKunciPgk_(prefix);
  perbaruiPratinjauPgk_(prefix);
}

function perbaruiKunciPgk_(prefix) {
  var tipeEl = document.getElementById(prefix + 'Tipe');
  var keyField = document.getElementById(prefix + 'Kunci');
  var state = PGK_STATE[prefix];
  if (!keyField || !state) return;
  // REVISI 2026-09-24: hanya tipe PGK yang boleh mengisi kolom ini otomatis.
  // Simbol "?" lama dihapus: pernyataan yang belum berkunci TIDAK menampilkan
  // apa pun (placeholder kolom memberi penjelas), sehingga kolom tidak pernah
  // muncul terisi otomatis sebelum guru memilih kunci.
  if (tipeEl && tipeEl.value !== 'PGK') return;
  // Saat edit, jangan menimpa kunci yang tersimpan ketika editor dibuka,
  // kategori/label diubah, atau baris pernyataan dirapikan.
  if (prefix === 'e') return;
  keyField.value = state.rows.map(function(r) { return r.kunci || ''; }).filter(Boolean).join(' / ');
}

/** Pratinjau persis seperti tampilan peserta (kunci ditandai √ hijau). */
function perbaruiPratinjauPgk_(prefix) {
  var prev = document.getElementById(prefix + 'PgkPreview');
  var state = PGK_STATE[prefix];
  if (!prev || !state) return;
  var jawaban = {};
  state.rows.forEach(function(r, i) { if (r.kunci) jawaban[String(i)] = r.kunci; });
  prev.innerHTML = SRich.pgkTableHtml({
    kategori: state.kategori.map(function(k) { return namaKategori_(k); }),
    kategoriInfo: state.kategori.slice(),
    labelKiri: state.labelKiri || '',
    statements: state.rows.map(function(r, i) {
      return { id: String(i), html: r.html || '(pernyataan belum ditulis)' };
    }),
    jawaban: jawaban,
    interaksi: false
  });
  SRich.typesetMath(prev);
}

/* ------------------- editor pasangan menjodohkan ------------------- */
function jodohAddRow(prefix, text, pasangan) {
  var state = JODOH_STATE[prefix];
  var wrap = document.getElementById(prefix + 'JodohRows');
  var row = document.createElement('div');
  row.className = 'jodoh-row';
  var no = document.createElement('div'); no.className = 'pgk-no';
  var i1 = document.createElement('input');
  i1.placeholder = 'Pernyataan (kolom kiri)'; i1.maxLength = 500; i1.autocomplete = 'off';
  var eq = document.createElement('div'); eq.className = 'jodoh-eq'; eq.textContent = '=';
  var i2 = document.createElement('input');
  i2.placeholder = 'Pasangan (kolom kanan)'; i2.maxLength = 500; i2.autocomplete = 'off';
  var selKiri = document.createElement('div'); selKiri.className = 'jodoh-sel';
  var selKanan = document.createElement('div'); selKanan.className = 'jodoh-pasangan';
  selKiri.appendChild(i1); selKanan.appendChild(i2);
  /* PENGECOH: pasangan tanpa pernyataan — menambah pilihan jawaban peserta. */
  var cekPengecoh = document.createElement('label');
  cekPengecoh.className = 'jodoh-pengecoh';
  cekPengecoh.title = 'Tandai baris ini sebagai pasangan pengecoh (tanpa pernyataan)';
  var cekPengecohBox = document.createElement('input');
  cekPengecohBox.type = 'checkbox';
  cekPengecoh.appendChild(cekPengecohBox);
  cekPengecoh.appendChild(document.createTextNode(' Pengecoh'));
  var del = document.createElement('button');
  del.type = 'button'; del.className = 'pgk-del';
  del.title = 'Hapus pasangan';
  del.innerHTML = '<i class="fa-solid fa-trash"></i>';
  row.appendChild(no); row.appendChild(selKiri); row.appendChild(eq); row.appendChild(selKanan);
  row.appendChild(cekPengecoh); row.appendChild(del);
  wrap.appendChild(row);

  /**
   * Slot tambahan tiap kolom: boleh GAMBAR (imgg) atau TEKS/tautan.
   * Tombolnya "Gambar / Teks kolom kiri|kanan" — di dalam kotak pilihannya
   * tersedia tab Teks/Tautan.
   */
  function bilahSlot(sisi, label) {
    var bar = document.createElement('div'); bar.className = 'jodoh-gambar';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.innerHTML = '<i class="fa-regular fa-image"></i> ' + label;
    btn.title = 'Lampirkan gambar atau teks pada ' + label.toLowerCase();
    btn.dataset.label = label;
    var pratinjau = document.createElement('span');
    pratinjau.className = 'jodoh-slot-pratinjau';
    var hapus = document.createElement('button');
    hapus.type = 'button';
    hapus.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    hapus.title = 'Hapus lampiran ' + label.toLowerCase();
    bar.appendChild(btn); bar.appendChild(hapus); bar.appendChild(pratinjau);
    (sisi === 'pasangan' ? selKanan : selKiri).appendChild(bar);
    return { bar: bar, btn: btn, pratinjau: pratinjau, hapus: hapus };
  }

  var rowState = {
    text: text || '', pasangan: pasangan || '',
    gambar: '', gambarJenis: 'gambar', alt: '',
    pasanganGambar: '', pasanganJenis: 'gambar', pasanganAlt: ''
  };
  state.rows.push(rowState);
  cekPengecohBox.addEventListener('change', function() {
    rowState.distraktor = cekPengecohBox.checked;
    i1.disabled = cekPengecohBox.checked;
    if (cekPengecohBox.checked) i1.value = '';
    i1.placeholder = cekPengecohBox.checked ? '(pengecoh — tanpa pernyataan)' : 'Pernyataan (kolom kiri)';
    row.classList.toggle('jodoh-pengecoh-aktif', cekPengecohBox.checked);
    perbaruiKunciJodoh_(prefix);
    perbaruiPratinjauJodoh_(prefix);
  });

  function segarkanSlot(slot, nilai, jenis, alt) {
    var ada = String(nilai || '').trim().length > 0;
    slot.hapus.hidden = !ada;
    if (!ada) {
      slot.pratinjau.innerHTML = '';
      slot.btn.innerHTML = '<i class="fa-regular fa-image"></i> Gambar / Teks ' + slot.btn.dataset.label.replace('Gambar / Teks ', '');
      return;
    }
    slot.btn.innerHTML = '<i class="fa-regular fa-image"></i> Ganti lampiran';
    slot.pratinjau.innerHTML = SRich.lampiranSlotHtml_(nilai, jenis, alt);
  }

  function pasangSlot(slot, kunciNilai, kunciJenis, kunciAlt, judul) {
    slot.btn.addEventListener('click', async function() {
      var hasil = await pilihGambarSoal_({
        judul: judul,
        izinkanTeks: true,
        keterangan: 'Pilih gambar (komputer, Google Drive, atau tautan) — atau buka tab Teks / Tautan untuk mengisi kolom ini dengan teks biasa.'
      });
      if (!hasil) return;
      if (hasil.jenis === 'teks') {
        rowState[kunciNilai] = hasil.teks;
        rowState[kunciJenis] = 'teks';
        rowState[kunciAlt] = '';
      } else {
        rowState[kunciNilai] = hasil.url;
        rowState[kunciJenis] = 'gambar';
        rowState[kunciAlt] = hasil.alt || '';
      }
      segarkanSlot(slot, rowState[kunciNilai], rowState[kunciJenis], rowState[kunciAlt]);
      perbaruiPratinjauJodoh_(prefix);
      showToast((hasil.jenis === 'teks' ? 'Teks' : 'Gambar') + ' kolom ' + judul.toLowerCase().replace('gambar / teks ', '') + ' siap dipakai.', 'success');
    });
    slot.hapus.addEventListener('click', function() {
      rowState[kunciNilai] = '';
      rowState[kunciAlt] = '';
      segarkanSlot(slot, '', 'gambar', '');
      perbaruiPratinjauJodoh_(prefix);
    });
  }

  var slotKiri = bilahSlot('pernyataan', 'Gambar / Teks kolom kiri');
  var slotKanan = bilahSlot('pasangan', 'Gambar / Teks kolom kanan');
  rowState._segarkanSlot = function() {
    segarkanSlot(slotKiri, rowState.gambar, rowState.gambarJenis, rowState.alt);
    segarkanSlot(slotKanan, rowState.pasanganGambar, rowState.pasanganJenis, rowState.pasanganAlt);
  };
  i1.value = rowState.text;
  i2.value = rowState.pasangan;
  i1.addEventListener('input', function() { rowState.text = this.value; perbaruiKunciJodoh_(prefix); perbaruiPratinjauJodoh_(prefix); });
  i2.addEventListener('input', function() { rowState.pasangan = this.value; perbaruiKunciJodoh_(prefix); perbaruiPratinjauJodoh_(prefix); });
  del.addEventListener('click', function() {
    if (state.rows.length <= 1) { showToast('Minimal satu pasangan.', 'error'); return; }
    var i = state.rows.indexOf(rowState);
    state.rows.splice(i, 1);
    if (row.parentNode) row.parentNode.removeChild(row);
    pgkRenumber(prefix, prefix + 'JodohRows');
    perbaruiKunciJodoh_(prefix);
    perbaruiPratinjauJodoh_(prefix);
  });
  pasangSlot(slotKiri, 'gambar', 'gambarJenis', 'alt', 'Gambar / Teks kolom kiri');
  pasangSlot(slotKanan, 'pasanganGambar', 'pasanganJenis', 'pasanganAlt', 'Gambar / Teks kolom kanan');
  segarkanSlot(slotKiri, rowState.gambar, rowState.gambarJenis, rowState.alt);
  segarkanSlot(slotKanan, rowState.pasanganGambar, rowState.pasanganJenis, rowState.pasanganAlt);
  pgkRenumber(prefix, prefix + 'JodohRows');
  perbaruiKunciJodoh_(prefix);
  return rowState;
}

function resetJodohEditor(prefix, rows) {
  JODOH_STATE[prefix] = { rows: [] };
  var wrap = document.getElementById(prefix + 'JodohRows');
  if (wrap) wrap.innerHTML = '';
  var list = rows && rows.length ? rows : [{ text: '', pasangan: '' }];
  list.forEach(function(r) {
    var rowState = jodohAddRow(prefix, r.text, r.pasangan);
    if (r.gambar) {
      rowState.gambar = r.gambar;
      rowState.gambarJenis = r.gambarJenis === 'teks' ? 'teks' : 'gambar';
      rowState.alt = r.alt || '';
    }
    if (r.pasanganGambar) {
      rowState.pasanganGambar = r.pasanganGambar;
      rowState.pasanganJenis = r.pasanganJenis === 'teks' ? 'teks' : 'gambar';
      rowState.pasanganAlt = r.pasanganAlt || '';
    }
    if (rowState._segarkanSlot) rowState._segarkanSlot();
  });
  perbaruiKunciJodoh_(prefix);
  perbaruiPratinjauJodoh_(prefix);
}

/** Validasi editor terstruktur & pertanyaan sebelum disimpan. */

/* ==================================================================
 * NOTIFIKASI "JAWABAN TIDAK SESUAI TIPE SOAL"  (revisi 2026-11-17)
 *
 * Guru sering salah memilih tipe soal, misalnya memilih PGK MCMA padahal
 * soal hanya punya satu jawaban benar. Sebelum revisi ini soal seperti itu
 * tetap tersimpan, sehingga penerapan tipe menjadi salah di halaman peserta.
 *
 * Pemeriksaan di bawah berjalan SEBELUM data dikirim ke server:
 *   masalah -> simpan dibatalkan, guru diberi notifikasi + petunjuk
 *   saran   -> boleh simpan, tetapi diberi peringatan lebih dulu
 *   ragu    -> guru boleh meneruskan (tipe bisa saja memang disengaja)
 * ================================================================== */

/** Huruf opsi yang tersedia pada penyunting (A..H). */
function hurufOpsiEditor_(prefix) {
  var daftar = optionsFromField(prefix);
  return daftar.map(function(op, i) {
    return String((op && op.label) || SIADO_HURUF_OPSI_.charAt(i) || '');
  }).filter(Boolean);
}

/** Daftar kategori PGK Kategori yang terisi pada penyunting. */
function kategoriEditor_(prefix) {
  var st = PGK_STATE[prefix];
  if (!st || !Array.isArray(st.kategori)) return [];
  return st.kategori.map(namaKategori_).map(function(x) { return String(x || '').trim(); })
    .filter(Boolean);
}

/** Baris Menjodohkan yang sudah lengkap (teks/gambar kiri dan kanan). */
function pasanganEditor_(prefix) {
  var jd = JODOH_STATE[prefix];
  if (!jd || !Array.isArray(jd.rows)) return [];
  return jd.rows.filter(function(r) {
    return (String(r.text || '').trim() || String(r.gambar || '').trim()) &&
      (String(r.pasangan || '').trim() || String(r.pasanganGambar || '').trim());
  });
}

/**
 * Memeriksa kesesuaian isi formulir dengan tipe soal yang dipilih.
 * Mengembalikan { tipe, masalah: [], saran: [], ragu: [], ringkas }.
 *   masalah : penyimpanan dibatalkan
 *   saran   : boleh disimpan setelah guru menegaskan
 *   ragu    : boleh disimpan, guru hanya diberi tahu
 */
function validasiSesuaiTipe_(prefix) {
  var tipeEl = document.getElementById(prefix + 'Tipe');
  var tipe = String((tipeEl && tipeEl.value) || 'PG').toUpperCase();
  var elKunci = document.getElementById(prefix + 'Kunci');
  var kunciMentah = elKunci ? String(elKunci.value || '') : '';
  var daftarOpsi = optionsFromField(prefix);
  var jumlahOpsi = daftarOpsi.length;
  var hurufTersedia = hurufOpsiEditor_(prefix);
  var huruf = hurufKunciPilihan_(kunciMentah, daftarOpsi);
  var hasil = { tipe: tipe, masalah: [], saran: [], ragu: [], ringkas: '' };
  var labelNama = labelTipeSoal_(tipe);

  if (tipe === 'PG' || tipe === 'PGK_MCMA') {
    if (jumlahOpsi < 2) {
      hasil.masalah.push('Tipe ' + labelNama + ' membutuhkan minimal 2 opsi, sedangkan kolom Opsi / Pernyataan baru berisi ' +
        jumlahOpsi + ' baris.');
    }
    if (jumlahOpsi > 8) {
      hasil.masalah.push('Jumlah opsi ' + jumlahOpsi + ' melebihi batas 8 opsi (A sampai H).');
    }
    if (!kunciMentah.trim()) {
      hasil.masalah.push('Kunci jawaban belum diisi. Tipe ' + labelNama + ' wajib punya kunci.');
    } else if (!huruf.length) {
      /* Bukan masalah tipe, tetapi kunci tidak terbaca: tetap dicegah karena
         server juga akan menolaknya. */
      hasil.masalah.push('Kunci "' + kunciMentah.trim() + '" tidak dikenali. Pakai huruf opsi, misalnya ' +
        (tipe === 'PG' ? 'A.' : 'A,C.'));
    } else if (tipe === 'PGK_MCMA' && huruf.length === 1) {
      hasil.masalah.push('Tipe soal yang dipilih adalah ' + labelNama + ' (jawaban lebih dari satu), tetapi kunci jawaban hanya berisi 1 pilihan (' +
        huruf[0] + '). Soal dengan satu jawaban benar harus memakai tipe Pilihan Ganda.');
      hasil.masalah.push('Pilih salah satu: ubah Tipe soal menjadi Pilihan Ganda, atau tambahkan kunci kedua, misalnya ' +
        huruf[0] + ',' + (hurufTersedia[1] || 'B') + '.');
    } else if (tipe === 'PG' && huruf.length > 1) {
      hasil.masalah.push('Tipe soal yang dipilih adalah Pilihan Ganda (satu jawaban), tetapi kunci jawaban berisi ' +
        huruf.length + ' pilihan (' + huruf.join(',') + ').');
      hasil.masalah.push('Pilih salah satu: ubah Tipe soal menjadi PGK MCMA, atau sisakan satu kunci saja.');
    }
    if (tipe === 'PGK_MCMA' && jumlahOpsi >= 2) {
      var semuaTerpilih = huruf.length >= jumlahOpsi;
      if (semuaTerpilih) {
        hasil.saran.push('Semua opsi (' + huruf.length + ' dari ' + jumlahOpsi + ') dijadikan kunci. Pastikan memang tidak ada pengecoh.');
      }
      /* 2 kunci dari 4 opsi adalah PGK MCMA yang wajar, jadi tidak diberi
         peringatan. Yang perlu diperiksa hanya bila SEMUA opsi jadi kunci
         (tidak ada pengecoh sama sekali). */
    }
  } else if (tipe === 'PGK') {
    var kategori = kategoriEditor_(prefix);
    var baris = (PGK_STATE[prefix] && PGK_STATE[prefix].rows) || [];
    if (kategori.length < 2) {
      hasil.masalah.push('PGK Kategori membutuhkan minimal 2 kategori jawaban, sedangkan baru terisi ' + kategori.length + '.');
    }
    if (!baris.length) {
      hasil.masalah.push('PGK Kategori membutuhkan minimal 1 pernyataan beserta kunci kategorinya.');
    }
    var tanpaKunci = baris.filter(function(r) { return !String(r.kunci || '').trim(); }).length;
    if (tanpaKunci) {
      hasil.masalah.push(tanpaKunci + ' pernyataan belum dipilihkan kunci kategorinya.');
    } else if (baris.length) {
      var semuaSatuKategori = baris.every(function(r) {
        return String(r.kunci || '').split(',').map(function(x) { return x.trim(); }).filter(Boolean).length <= 1;
      });
      if (kategori.length >= 2 && semuaSatuKategori && baris.length > 1) {
        hasil.ragu.push('Semua pernyataan memakai satu kategori saja. Bila soal hanya punya satu jawaban benar, ' +
          'tipe yang tepat adalah Pilihan Ganda.');
      }
    }
  } else if (tipe === 'MENJODOHKAN') {
    var pasangan = pasanganEditor_(prefix);
    if (pasangan.length < 2) {
      hasil.masalah.push('Menjodohkan membutuhkan minimal 2 pasangan lengkap, sedangkan baru ' + pasangan.length + '.');
    }
  } else if (tipe === 'ISIAN' || tipe === 'URAIAN') {
    if (!kunciMentah.trim()) {
      hasil.saran.push('Tipe ' + labelNama + ' belum memiliki kunci atau rubrik penilaian. Boleh tetap disimpan, ' +
        'tetapi penilaian nanti tidak punya acuan.');
    }
  }
  hasil.ringkas = hasil.masalah.concat(hasil.saran, hasil.ragu);
  return hasil;
}

/** Menampilkan / menyembunyikan kotak peringatan di bawah kolom kunci. */
function tampilkanPeringatanTipe_(prefix, hasil) {
  var kotak = document.getElementById(prefix + 'PeringatanTipe');
  if (!kotak) return;
  if (!hasil || !hasil.ringkas.length) {
    kotak.hidden = true;
    kotak.innerHTML = '';
    kotak.className = 'peringatan-tipe';
    return;
  }
  var jenis = hasil.masalah.length ? 'masalah' : (hasil.saran.length ? 'saran' : 'ragu');
  var ikon = jenis === 'masalah' ? 'fa-circle-xmark' : (jenis === 'saran' ? 'fa-triangle-exclamation' : 'fa-circle-info');
  var judul = jenis === 'masalah'
    ? 'Jawaban tidak sesuai tipe soal — belum bisa disimpan'
    : (jenis === 'saran' ? 'Periksa kembali sebelum menyimpan' : 'Sekadar pengingat');
  var html = '<div class="peringatan-tipe-judul"><i class="fa-solid ' + ikon + '"></i> ' + escapeAdmin(judul) + '</div><ul>';
  hasil.masalah.concat(hasil.saran, hasil.ragu).forEach(function(baris) {
    html += '<li>' + escapeAdmin(baris) + '</li>';
  });
  html += '</ul>';
  if (jenis !== 'masalah') {
    html += '<div class="peringatan-tipe-aksi"><button type="button" class="admin-secondary" data-tutup-peringatan-tipe="' +
      prefix + '" style="min-height:28px"><i class="fa-solid fa-check"></i> Mengerti</button></div>';
  }
  kotak.className = 'peringatan-tipe ' + jenis;
  kotak.innerHTML = html;
  kotak.hidden = false;
  var tombol = kotak.querySelector('[data-tutup-peringatan-tipe]');
  if (tombol) tombol.addEventListener('click', function() { kotak.hidden = true; });
}

/** Dipanggil saat tipe soal atau kunci berubah: memperbarui kotak peringatan. */
function periksaTipeSaatIni_(prefix) {
  if (!document.getElementById(prefix + 'PeringatanTipe')) return;
  tampilkanPeringatanTipe_(prefix, validasiSesuaiTipe_(prefix));
}

/**
 * Gerbang simpan: dipanggil sebelum payload dibangun.
 * Mengembalikan true bila penyimpanan boleh diteruskan.
 */
async function gerbangTipeSoal_(prefix) {
  var hasil = validasiSesuaiTipe_(prefix);
  tampilkanPeringatanTipe_(prefix, hasil);
  if (hasil.masalah.length) {
    await hasilGagal_('Jawaban Tidak Sesuai Tipe Soal',
      'Soal belum disimpan karena isi jawaban tidak sesuai dengan tipe yang dipilih.',
      hasil.masalah.map(function(baris) { return String(baris); }).concat([
        { label: 'Tipe soal sekarang', nilai: labelTipeSoal_(hasil.tipe) }
      ]));
    return false;
  }
  if (hasil.saran.length) {
    var lanjut = await konfirmasi_(
      'Ada hal yang sebaiknya diperiksa dulu sebelum soal disimpan.',
      {
        judul: 'Periksa Kesesuaian Tipe Soal',
        nada: 'warn',
        pesanHtml: '<span class="dialog-text">' + escapeAdmin('Isi soal ini bisa disimpan, tetapi ada hal yang sebaiknya diperiksa:') +
          '</span><ul class="dialog-list">' +
          hasil.saran.map(function(baris) { return '<li><span>' + escapeAdmin(baris) + '</span></li>'; }).join('') +
          '</ul><span class="dialog-text">Tetap simpan soal ini?</span>',
        teksOk: 'Ya, Simpan',
        teksBatal: 'Periksa Dulu'
      });
    if (!lanjut) return false;
  }
  return true;
}

function validateSoalStruct_(prefix) {
  var tipe = document.getElementById(prefix + 'Tipe').value;
  var rte = RTE_PERTANYAAN[prefix];
  if (rte && rte.isEmpty()) return 'Pertanyaan wajib diisi (mis. kalimat perintah seperti pada contoh PGK Kategori).';
  if (tipe === 'PGK') {
    var st = PGK_STATE[prefix];
    var unik = [];
    for (var c = 0; c < st.kategori.length; c++) {
      var nm = namaKategori_(st.kategori[c]).trim();
      if (!nm) return 'Nama kategori tidak boleh kosong.';
      if (/[|,]/.test(nm)) return 'Nama kategori tidak boleh mengandung koma atau tanda pipa (|): "' + nm + '".';
      if (unik.indexOf(nm) !== -1) return 'Nama kategori harus berbeda satu sama lain: "' + nm + '".';
      unik.push(nm);
    }
    if (!st.rows.length) return 'Minimal satu pernyataan.';
    for (var j = 0; j < st.rows.length; j++) {
      if (!SRich.stripHtml(st.rows[j].html).trim()) return 'Pernyataan nomor ' + (j + 1) + ' masih kosong.';
      if (!st.rows[j].kunci) return 'Kunci kategori untuk pernyataan nomor ' + (j + 1) + ' belum dipilih.';
    }
  }
  if (tipe === 'MENJODOHKAN') {
    var jd = JODOH_STATE[prefix];
    var valid = jd.rows.filter(function(r) {
      return (String(r.text || '').trim() || String(r.gambar || '').trim()) &&
        (String(r.pasangan || '').trim() || String(r.pasanganGambar || '').trim());
    });
    if (valid.length < 2) {
      return 'Menjodohkan membutuhkan minimal dua pasangan yang lengkap: setiap kolom berisi teks atau gambar.';
    }
  }
  return '';
}

/* ==================================================================
 * GAMBAR PADA OPSI / PERNYATAAN / KATEGORI / PASANGAN  (revisi 2026-10-02)
 *
 * Guru dapat melampirkan gambar pada: opsi PG & PGK MCMA, kategori dan
 * pernyataan PGK Kategori, serta pernyataan/pasangan Menjodohkan.
 * Gambar boleh diunggah dari komputer (Supabase Storage), dari Google
 * Drive, atau ditempel sebagai tautan — semuanya lewat satu kotak dialog
 * "Sisipkan Gambar" yang memakai ulang pengunggah media yang sudah ada.
 *
 * Penyimpanan (ramah versi lama, tidak mengubah format CSV):
 *   - opsi PG/PGK MCMA : { id, text, gambar, alt }
 *   - opsi Menjodohkan : { id, text, pasangan, gambar, alt, pasanganGambar, pasanganAlt, labelKiri? }
 *   - kategori PGK     : penanda tersembunyi data-siado-pgk-gambar pada pertanyaan
 *   - label kolom kiri : data-siado-pgk-label (PGK) / opsi[0].labelKiri (Menjodohkan)
 *   - label kolom kanan: opsi[0].labelKanan (Menjodohkan; bawaan "Pasangan Jawaban")
 * ================================================================== */
var GAMBAR_OPSI_STATE = { f: [], e: [] };

/** Nama kategori dari bentuk string maupun objek { nama, gambar, alt }. */
function namaKategori_(item) {
  if (item && typeof item === 'object') return String(item.nama || item.text || '');
  return String(item == null ? '' : item);
}

/** Menyeragamkan daftar kategori menjadi objek (dipakai penyunting PGK). */
function kategoriObjek_(daftar, gambar, alt) {
  var url = gambar || [], ket = alt || [];
  return (daftar || []).map(function(item, i) {
    if (item && typeof item === 'object') {
      return { nama: String(item.nama || ''), gambar: String(item.gambar || ''), alt: String(item.alt || '') };
    }
    return { nama: String(item == null ? '' : item), gambar: String(url[i] || ''), alt: String(ket[i] || '') };
  });
}

/** Mengambil semua URL gambar di dalam HTML (mis. pernyataan PGK bergambar). */
function gambarDariHtml_(html) {
  var hasil = [], m;
  var pola = /<img[^>]+src="([^"]+)"/gi;
  while ((m = pola.exec(String(html || '')))) {
    if (hasil.indexOf(m[1]) === -1) hasil.push(m[1]);
  }
  return hasil;
}

function labelKolomKiri_(prefix) {
  /* Hanya PGK Kategori yang punya kolom label; Menjodohkan memakai label tetap. */
  var el = document.getElementById(prefix + 'PgkLabelKiri');
  return el ? String(el.value || '').trim() : '';
}

/* ------------------------- KOTAK PILIH GAMBAR ------------------------- */
/**
 * Membuka kotak dialog "Sisipkan Gambar" (unggah / Google Drive / URL).
 * Mengembalikan Promise berisi { url, alt } atau null bila dibatalkan.
 */
function pilihGambarSoal_(opsi) {
  opsi = opsi || {};
  return new Promise(function(resolve) {
    var lama = document.getElementById('gambarSoalPicker');
    if (lama && lama.parentNode) lama.parentNode.removeChild(lama);

    var wadah = document.createElement('div');
    wadah.id = 'gambarSoalPicker';
    wadah.className = 'admin-modal show';
    wadah.innerHTML =
      '<div class="admin-modal-card">' +
        '<div class="admin-modal-head"><h2><i class="fa-regular fa-image"></i> ' +
          escapeAdmin(opsi.judul || 'Sisipkan Gambar') + '</h2>' +
          '<button class="close-modal" type="button" data-picker-batal="true"><i class="fa-solid fa-xmark"></i></button></div>' +
        '<p class="picker-sub">' + escapeAdmin(opsi.keterangan ||
          'Pilih sumber gambar: unggah dari komputer, tempel tautan Google Drive, atau tautan gambar langsung.') + '</p>' +
        '<div class="media-box" data-media-box="picker" data-media-kind="gambar">' +
          '<div class="media-box-head"><h4><i class="fa-regular fa-image"></i> Sumber Gambar</h4>' +
            '<div class="media-tabs">' +
              '<button class="media-tab active" data-media-tab="komputer" type="button">Komputer</button>' +
              '<button class="media-tab" data-media-tab="drive" type="button">Google Drive</button>' +
              '<button class="media-tab" data-media-tab="url" type="button">URL</button>' +
              (opsi.izinkanTeks ? '<button class="media-tab" data-media-tab="teks" type="button">Teks / Tautan</button>' : '') +
            '</div></div>' +
          '<div class="media-panel show" data-media-panel="komputer">' +
            '<input class="file-input" type="file" data-media-file="true" accept="image/png,image/jpeg,image/jpg,image/gif,image/webp,image/bmp">' +
            '<p class="media-hint">Gambar diunggah ke penyimpanan aplikasi (Supabase Storage) dan langsung dapat dilihat peserta.</p></div>' +
          '<div class="media-panel" data-media-panel="drive">' +
            '<input class="admin-input" type="text" data-media-drive="true" placeholder="Tempel link Google Drive gambar (share link)">' +
            '<p class="media-hint">Format apa pun diterima: /file/d/..., ?id=..., atau link berbagi.</p></div>' +
          '<div class="media-panel" data-media-panel="url">' +
            '<input class="admin-input" type="url" data-media-url="true" placeholder="https://contoh.com/gambar.jpg">' +
            '<p class="media-hint">Wajib HTTPS agar tidak diblokir peramban.</p></div>' +
          (opsi.izinkanTeks
            ? '<div class="media-panel" data-media-panel="teks">' +
                '<textarea class="admin-input" data-media-teks="true" rows="3" placeholder="Tulis teks biasa, atau tempel tautan (mis. https://...). Teks ini tampil menggantikan gambar pada kolom tersebut."></textarea>' +
                '<p class="media-hint">Pilihan ini membuat kolom berisi <b>teks/tautan</b>, bukan gambar. Berguna bila kolom kanan/kiri lebih cocok berisi kalimat atau tautan.</p></div>'
            : '') +
          '<div class="admin-field" style="margin-top:11px"><label for="pickerImageAlt">Keterangan gambar (opsional)</label>' +
            '<input id="pickerImageAlt" class="admin-input" type="text" maxlength="300" placeholder="Contoh: lambang negara Indonesia">' +
            '<small>Dibacakan pembaca layar dan dipakai sebagai judul gambar pada berkas Excel hasil export.</small></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:11px">' +
            '<button class="admin-secondary" type="button" data-media-action="proses"><i class="fa-solid fa-cloud-arrow-up"></i> Proses &amp; Pratinjau</button>' +
            '<button class="admin-secondary" type="button" data-media-action="hapus"><i class="fa-solid fa-eraser"></i> Kosongkan</button></div>' +
          '<div class="upload-progress" data-media-progress="true"><b></b></div>' +
          '<div class="media-status" data-media-status="true"></div>' +
          '<input type="hidden" data-media-value="true">' +
          '<div class="media-preview" data-media-preview="true"></div>' +
        '</div>' +
        '<div style="display:flex;gap:9px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap">' +
          '<button class="admin-secondary" type="button" data-picker-batal="true">Batal</button>' +
          '<button class="admin-primary" type="button" data-picker-ok="true"><i class="fa-solid fa-check"></i> Gunakan Gambar Ini</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wadah);

    var box = wadah.querySelector('[data-media-box="picker"]');
    MEDIA_STATE.picker = { sumber: 'komputer', kind: 'gambar', url: '' };
    var tombolProses = box.querySelector('[data-media-action="proses"]');
    wadah.querySelectorAll('[data-media-tab]').forEach(function(tab) {
      tab.addEventListener('click', function() {
        MEDIA_STATE.picker.sumber = this.dataset.mediaTab;
        wadah.querySelectorAll('[data-media-tab]').forEach(function(t) { t.classList.remove('active'); });
        this.classList.add('active');
        wadah.querySelectorAll('[data-media-panel]').forEach(function(panel) {
          panel.classList.toggle('show', panel.dataset.mediaPanel === this.dataset.mediaTab);
        }, this);
        /* Tab Teks tidak butuh proses unduh/periksa URL. */
        if (tombolProses) tombolProses.hidden = this.dataset.mediaTab === 'teks';
        if (this.dataset.mediaTab === 'teks') {
          var area = box.querySelector('[data-media-teks]');
          if (area) area.focus();
        }
      });
    });
    var fileInput = box.querySelector('[data-media-file]');
    fileInput.addEventListener('change', function() { prosesMediaBox_(box, true); });
    box.querySelector('[data-media-action="proses"]').addEventListener('click', function() { prosesMediaBox_(box); });
    box.querySelector('[data-media-action="hapus"]').addEventListener('click', function() { kosongkanMediaBox_(box); });

    function tutup(hasil) {
      if (wadah.parentNode) wadah.parentNode.removeChild(wadah);
      if (MEDIA_STATE.picker) delete MEDIA_STATE.picker;
      document.removeEventListener('keydown', tombolEsc, true);
      resolve(hasil);
    }
    function tombolEsc(e) { if (e.key === 'Escape') { e.preventDefault(); tutup(null); } }
    document.addEventListener('keydown', tombolEsc, true);
    wadah.querySelectorAll('[data-picker-batal="true"]').forEach(function(b) {
      b.addEventListener('click', function() { tutup(null); });
    });
    wadah.addEventListener('mousedown', function(e) { if (e.target === wadah) tutup(null); });

    wadah.querySelector('[data-picker-ok="true"]').addEventListener('click', async function() {
      if (opsi.izinkanTeks && MEDIA_STATE.picker && MEDIA_STATE.picker.sumber === 'teks') {
        var areaTeks = box.querySelector('[data-media-teks]');
        var isiTeks = areaTeks ? String(areaTeks.value || '').trim() : '';
        if (!isiTeks) {
          mediaStatus_(box, '<i class="fa-solid fa-circle-exclamation"></i> Tuliskan teks atau tempel tautan terlebih dahulu.', 'err');
          return;
        }
        tutup({ jenis: 'teks', teks: isiTeks, alt: '' });
        return;
      }
      var nilai = String(box.querySelector('[data-media-value]').value || '').trim();
      if (!nilai) {
        // Belum diproses: coba proses dulu (mis. tautan baru ditempel).
        await prosesMediaBox_(box, true);
        nilai = String(box.querySelector('[data-media-value]').value || '').trim();
      }
      if (!nilai) {
        mediaStatus_(box, '<i class="fa-solid fa-circle-exclamation"></i> Gambar belum siap. Pilih berkas atau tempel tautan, lalu tekan Proses.', 'err');
        return;
      }
      var altEl = wadah.querySelector('#pickerImageAlt');
      tutup({ jenis: 'gambar', url: nilai, teks: '', alt: altEl ? String(altEl.value || '').trim() : '' });
    });
  });
}

/* ----------------- GAMBAR KUNCI JAWABAN / RUBRIK -----------------
 * Berlaku untuk SEMUA tipe soal. Gambar disimpan pada penanda tersembunyi
 * di dalam HTML pertanyaan (lihat SRich.kunciMarkerEmbed) sehingga tidak
 * memerlukan perubahan database. Peserta ujian tidak pernah melihatnya
 * (penanda dibuang oleh halaman peserta).
 * ================================================================= */
var KUNCI_GAMBAR_STATE = { f: [], e: [] };

/** Menampilkan daftar gambar kunci/rubrik + tombol tambah pada penyunting soal. */
function renderKunciGambar_(prefix) {
  var wrap = document.getElementById(prefix + 'KunciGambar');
  if (!wrap) return;
  var daftar = KUNCI_GAMBAR_STATE[prefix] || (KUNCI_GAMBAR_STATE[prefix] = []);
  var tipeEl = document.getElementById(prefix + 'Tipe');
  var tipe = tipeEl ? String(tipeEl.value || '').toUpperCase() : '';
  var catatanTipe = tipe === 'PG' || tipe === 'PGK_MCMA'
    ? 'Berguna untuk menampilkan pembahasan bergambar pada kunci.'
    : (tipe === 'ISIAN' || tipe === 'URAIAN'
      ? 'Berguna untuk contoh jawaban atau pedoman penskoran bergambar.'
      : 'Berguna untuk memperjelas kunci tiap pernyataan/pasangan.');
  var html = '<h5><i class="fa-solid fa-key"></i> Gambar pada kunci / rubrik (opsional — semua tipe soal)</h5>' +
    '<p>Lampirkan gambar pada kunci jawaban atau rubrik, misalnya contoh jawaban benar atau pedoman ' +
    'penskoran bergambar. ' + catatanTipe + ' Peserta ujian <b>tidak</b> melihat bagian ini.</p>';
  if (!daftar.length) {
    html += '<div class="gambar-opsi-kosong">Belum ada gambar kunci. Tekan tombol di bawah untuk menambahkan.</div>';
  }
  daftar.forEach(function(item, i) {
    html += '<div class="gambar-opsi-baris">' +
      '<span class="gambar-opsi-huruf">' + (i + 1) + '.</span>' +
      '<span class="gambar-opsi-teks">' +
        '<img class="kunci-gambar-mini" src="' + escapeAdmin(urlGambarTampilAdmin_(item.gambar)) + '" alt="' + escapeAdmin(item.alt || ('Gambar kunci ' + (i + 1))) + '" loading="lazy">' +
        (item.alt ? '<br><small>' + escapeAdmin(item.alt) + '</small>' : '') +
      '</span>' +
      '<span class="gambar-opsi-aksi">' +
        '<button class="admin-secondary" type="button" data-ganti-kunci-gambar="' + i + '" style="min-height:30px"><i class="fa-solid fa-cloud-arrow-up"></i> Ganti gambar</button>' +
        '<button class="admin-danger" type="button" data-hapus-kunci-gambar="' + i + '" style="min-height:30px"><i class="fa-solid fa-xmark"></i> Hapus</button>' +
      '</span></div>';
  });
  html += '<div style="margin-top:10px"><button class="admin-secondary" type="button" data-tambah-kunci-gambar="true">' +
    '<i class="fa-solid fa-plus"></i> Tambah Gambar Kunci / Rubrik</button></div>';
  wrap.innerHTML = html;

  wrap.querySelector('[data-tambah-kunci-gambar]').addEventListener('click', async function() {
    var hasil = await pilihGambarSoal_({
      judul: 'Gambar Kunci / Rubrik #' + (KUNCI_GAMBAR_STATE[prefix].length + 1),
      keterangan: 'Gambar ini hanya tampil di panel, pada penilaian jawaban uraian, dan pada berkas Excel hasil Export Soal — tidak dikirim ke peserta ujian.'
    });
    if (!hasil) return;
    KUNCI_GAMBAR_STATE[prefix].push({ gambar: hasil.url, alt: hasil.alt });
    renderKunciGambar_(prefix);
    showToast('Gambar kunci ditambahkan.', 'success');
  });
  wrap.querySelectorAll('[data-ganti-kunci-gambar]').forEach(function(btn) {
    btn.addEventListener('click', async function() {
      var i = parseInt(this.dataset.gantiKunciGambar, 10);
      var hasil = await pilihGambarSoal_({ judul: 'Ganti Gambar Kunci #' + (i + 1) });
      if (!hasil) return;
      KUNCI_GAMBAR_STATE[prefix][i] = { gambar: hasil.url, alt: hasil.alt };
      renderKunciGambar_(prefix);
    });
  });
  wrap.querySelectorAll('[data-hapus-kunci-gambar]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var i = parseInt(this.dataset.hapusKunciGambar, 10);
      KUNCI_GAMBAR_STATE[prefix].splice(i, 1);
      renderKunciGambar_(prefix);
    });
  });
}

/** Mengosongkan daftar gambar kunci setelah soal tersimpan. */
function bersihkanKunciGambar_(prefix) {
  KUNCI_GAMBAR_STATE[prefix] = [];
  renderKunciGambar_(prefix);
}

/* ------------------- GAMBAR OPSI (PG & PGK MCMA) ------------------- */
function opsiTeksBaris_(prefix) {
  var el = document.getElementById(prefix + 'Opsi');
  if (!el) return [];
  return String(el.value || '').split(/\r?\n/)
    .map(function(l) { return l.trim().replace(/^(?:[A-Ha-h][.)\-:]\s+|\(?[0-9]{1,2}[.)]\s+)/, ''); })
    /* Revisi 2026-11-22: baris kosong DIPERTAHANKAN (boleh menjadi opsi
       bergambar); hanya baris kosong di ujung yang dibuang. */
    .reduce(function(acc, teks) { acc.push(teks); return acc; }, [])
    .filter(function(teks, i, arr) {
      if (teks) return true;
      for (var j = i + 1; j < arr.length; j++) { if (arr[j]) return true; }
      return false;
    });
}

/** Menampilkan daftar opsi + tombol unggah gambar pada penyunting PG/PGK MCMA. */
/** Menampilkan daftar opsi + tombol unggah gambar pada penyunting PG/PGK MCMA. */
function renderOpsiGambar_(prefix) {
  var wrap = document.getElementById(prefix + 'OpsiGambar');
  if (!wrap) return;
  var tipeEl = document.getElementById(prefix + 'Tipe');
  var tipe = tipeEl ? String(tipeEl.value || '').toUpperCase() : '';
  wrap.hidden = !(tipe === 'PG' || tipe === 'PGK_MCMA');
  if (wrap.hidden) return;
  var baris = opsiTeksBaris_(prefix);
  var state = GAMBAR_OPSI_STATE[prefix] || (GAMBAR_OPSI_STATE[prefix] = []);
  /* REVISI 2026-11-22: guru boleh menyiapkan gambar sebelum mengetik opsi.
     Panelnya SELALU tampil berisi baris A..D sebagai awalan (minimal 4 baris,
     sama dengan jumlah pilihan bawaan). Baris kosong tidak menjadi opsi saat
     disimpan — optionsFromField hanya membaca baris yang benar-benar terisi —
     tetapi gambar yang sudah dipilih tetap menempel saat opsinya diketik. */
  var jumlahBaris = Math.max(4, baris.length);
  if (state.length > jumlahBaris) jumlahBaris = state.length;
  var html = '<h5><i class="fa-regular fa-image"></i> Gambar pada opsi / pernyataan (opsional)</h5>' +
    '<p>Setiap opsi boleh diberi gambar — misalnya pilihan jawaban berupa gambar. Tekan <b>Upload gambar</b> ' +
    'pada baris opsi yang dituju (boleh unggah dari komputer, Google Drive, atau tautan URL). ' +
    'Gambar boleh disiapkan lebih dulu: pilih gambarnya, lalu tulis opsi pada baris yang sama.</p>';
  for (var i = 0; i < jumlahBaris; i++) {
    var teks = baris[i] || '';
    var gambar = state[i] || {};
    var adaGambar = !!(gambar && gambar.gambar);
    html += '<div class="gambar-opsi-baris' + (teks ? '' : ' kosong') + '">' +
      '<span class="gambar-opsi-huruf">' + String.fromCharCode(65 + i) + '.</span>' +
      '<span class="gambar-opsi-teks">' + (teks ? escapeAdmin(truncate(teks, 90)) :
        (adaGambar ? '<em>Opsi ' + String.fromCharCode(65 + i) + ' bergambar saja (tanpa teks)</em>'
                   : '<em>Opsi ' + String.fromCharCode(65 + i) + ' belum ditulis</em>')) +
        (adaGambar ? '<br><img class="gambar-opsi-mini" src="' + escapeAdmin(urlGambarTampilAdmin_(gambar.gambar)) + '" alt="' + escapeAdmin(gambar.alt || 'Gambar opsi ' + (i + 1)) + '" loading="lazy">' : '') +
        (gambar.alt ? '<br><small>' + escapeAdmin(gambar.alt) + '</small>' : '') +
      '</span>' +
      '<span class="gambar-opsi-aksi">' +
        '<button class="admin-secondary" type="button" data-gambar-opsi="' + i + '" style="min-height:30px"><i class="fa-solid fa-cloud-arrow-up"></i> ' +
          (adaGambar ? 'Ganti gambar' : 'Upload gambar') + '</button>' +
        (adaGambar ? '<button class="admin-danger" type="button" data-hapus-gambar-opsi="' + i + '" style="min-height:30px"><i class="fa-solid fa-xmark"></i> Hapus</button>' : '') +
      '</span></div>';
  }
  wrap.innerHTML = html;
  wrap.querySelectorAll('[data-gambar-opsi]').forEach(function(btn) {
    btn.addEventListener('click', async function() {
      var i = parseInt(this.dataset.gambarOpsi, 10);
      var hasil = await pilihGambarSoal_({
        judul: 'Gambar Opsi ' + String.fromCharCode(65 + i),
        keterangan: 'Gambar ini tampil pada opsi ' + String.fromCharCode(65 + i) + ' di panel, pada peserta ujian, dan pada Export Soal.'
      });
      if (!hasil) return;
      if (!Array.isArray(GAMBAR_OPSI_STATE[prefix])) GAMBAR_OPSI_STATE[prefix] = [];
      GAMBAR_OPSI_STATE[prefix][i] = { gambar: hasil.url, alt: hasil.alt };
      renderOpsiGambar_(prefix);
      showToast('Gambar opsi ' + String.fromCharCode(65 + i) + ' siap dipakai.', 'success');
    });
  });
  wrap.querySelectorAll('[data-hapus-gambar-opsi]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var i = parseInt(this.dataset.hapusGambarOpsi, 10);
      GAMBAR_OPSI_STATE[prefix][i] = null;
      renderOpsiGambar_(prefix);
    });
  });
}


/** Gambar untuk setiap baris opsi (sejajar dengan optionsFromField). */
function gambarOpsiDari_(prefix) {
  return (GAMBAR_OPSI_STATE[prefix] || []).slice();
}

function bersihkanGambarOpsi_(prefix) {
  GAMBAR_OPSI_STATE[prefix] = [];
  renderOpsiGambar_(prefix);
}


/* ==================================================================
 * SATUAN PANGKAT FORMAL  (revisi 2026-11-23)
 *
 * "512 cm2"  -> "512 cm²"
 * "1.080 cm3"-> "1.080 cm³"
 * "784 m2"   -> "784 m²"
 *
 * Aturan:
 *   * hanya satuan pada daftar putih (SATUAN_PANGKAT_) yang diubah;
 *   * hanya bila bagian depan adalah bilangan sah (boleh titik/koma ribuan,
 *     desimal, atau pecahan seperti 1/2);
 *   * TIDAK diubah bila sudah memakai superskrip, bila berada di dalam rumus
 *     (^ atau \\frac), atau bila angkanya bukan bilangan (mis. H2O, SO4).
 * ================================================================== */
var SATUAN_PANGKAT_ = [
  'km',
  'hm',
  'dam',
  'm',
  'dm',
  'cm',
  'mm',
  'km2',
  'km3',
  'm2',
  'm3',
  'dm2',
  'dm3',
  'cm2',
  'cm3',
  'mm2',
  'mm3',
  'l',
  'liter',
  'ml',
  'cc',
  'g',
  'kg',
  'mg',
  'ton',
  's',
  'ha',
  'are',
  'kj',
  'j',
  'kal',
  'kkal',
  'w',
  'kw',
  'volt',
  'ampere',
  'hz',
  'px'
];

function rapikanSatuanPangkat_(teks) {
  var isi = String(teks === undefined || teks === null ? '' : teks);
  if (!isi) return isi;
  /* Jangan menyentuh teks yang memuat rumus/penanda superskrip. */
  if (/[\^²³]|\\(^|[^A-Za-z])\\\\?(frac|sqrt)\b/.test(isi)) return isi;
  /* Angka boleh disusul \u03C0 (pi) sebelum satuan: "132\u03C0 cm2" -> "132\u03C0 cm\u00B2",
     dan \u03C0 di belakang satuan juga dipertahankan. */
  var pola = new RegExp(
    '(^|[^0-9A-Za-z.,])' +                       /* batas kiri */
    '((?:\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:[.,]\\d+)?(?:\\s*\\/\\s*\\d+)?' + /* bilangan */
    '(?:\\s*\u03C0)?)' +                        /* pi (boleh tidak ada) */
    '(\\s*)' +                                    /* spasi */
    '(' + SATUAN_PANGKAT_.join('|') + ')' +
    '([23])' +
    '(\\s*\u03C0)?' +                            /* pi sesudah satuan */
    '(?![0-9A-Za-z])',                            /* batas kanan */
    'gi');
  return isi.replace(pola, function (utuh, kiri, angka, spasi, satuan, pangkat, piBelakang) {
    return kiri + angka + spasi + satuan + (pangkat === '2' ? '\u00B2' : '\u00B3') + (piBelakang || '');
  });
}

/** Merapikan teks opsi pada penyunting sebelum dikirim ke server. */
function rapikanSatuanOpsi_(opsi) {
  return (Array.isArray(opsi) ? opsi : []).map(function (item) {
    if (!item || typeof item !== 'object') return item;
    var salin = {};
    Object.keys(item).forEach(function (k) { salin[k] = item[k]; });
    if (typeof salin.text === 'string') salin.text = rapikanSatuanPangkat_(salin.text);
    return salin;
  });
}

function optionsFromField(prefix) {
  var type = document.getElementById(prefix + 'Tipe').value;
  if (type === 'ISIAN' || type === 'URAIAN') return [];
  if (type === 'PGK') {
    var st = PGK_STATE[prefix];
    if (!st) return [];
    return st.rows.map(function(r) { return { text: r.html }; });
  }
  if (type === 'MENJODOHKAN') {
    var jd = JODOH_STATE[prefix];
    if (jd) {
      /* Setiap kolom boleh berisi TEKS saja, GAMBAR saja, atau keduanya. */
      return jd.rows
        .filter(function(r) {
          var kananAda = String(r.pasangan || '').trim() || String(r.pasanganGambar || '').trim();
          /* Pengecoh: cukup kolom kanan, kolom kiri sengaja kosong. */
          if (r.distraktor) return !!kananAda;
          return (String(r.text || '').trim() || String(r.gambar || '').trim()) && !!kananAda;
        })
        .map(function(r) {
          var item = {
            text: r.distraktor ? '' : String(r.text || '').trim(),
            pasangan: String(r.pasangan || '').trim()
          };
          if (r.distraktor) item.distraktor = true;
          if (r.gambar) { item.gambar = r.gambar; item.alt = r.alt || ''; item.gambarJenis = r.gambarJenis || 'gambar'; }
          if (r.pasanganGambar) {
            item.pasanganGambar = r.pasanganGambar; item.pasanganAlt = r.pasanganAlt || '';
            item.pasanganJenis = r.pasanganJenis || 'gambar';
          }
          return item;
        });
    }
  }
  /* Revisi 2026-11-22: baris kosong dipertahankan agar opsi bergambar saja
     tidak menghilangkan pasangan nomor baris -> gambar. Baris kosong di ujung
     tetap dibuang. */
  var gambarOpsiAwal = gambarOpsiDari_(prefix);
  var linesMentah = document.getElementById(prefix + 'Opsi').value.split(/\r?\n/)
    .map(function(line) { return line.trim().replace(/^(?:[A-Ha-h][.)\-:]\s+|\(?[0-9]{1,2}[.)]\s+)/, ''); });
  var lines = linesMentah.filter(function(teks, i, arr) {
    if (teks) return true;
    /* Revisi 2026-11-23: baris kosong yang MEMILIKI gambar tidak dibuang,
       walaupun berada di ujung, agar opsi bergambar terakhir tetap tersimpan. */
    if (gambarOpsiAwal[i] && gambarOpsiAwal[i].gambar) return true;
    for (var j = i + 1; j < arr.length; j++) { if (arr[j]) return true; }
    return false;
  });
  var gambarOpsi = gambarOpsiAwal;
  if (type === 'MENJODOHKAN') {
    // Setiap baris berformat "pernyataan = jawaban". Baris tanpa tanda sama
    // dengan diabaikan agar tidak membentuk pasangan yang tidak lengkap.
    return lines.map(function(line) {
      var bagian = line.split('=');
      if (bagian.length < 2) return null;
      return {
        text: bagian[0].trim(),
        pasangan: bagian.slice(1).join('=').trim()
      };
    }).filter(function(item) { return item && item.text && item.pasangan; });
  }
  /* REVISI 2026-11-22: opsi boleh berupa GAMBAR SAJA. Jumlah baris mengikuti
     yang terbanyak antara baris teks dan baris bergambar, sehingga guru boleh
     mengunggah gambar lebih dulu saat kolom opsi masih benar-benar kosong.
     Baris yang teksnya kosong tetap ikut bila sudah diberi gambar; opsi yang
     kosong sama sekali dibuang. */
  var jumlahBarisOpsi = Math.max(lines.length, gambarOpsi.length);
  var barisOpsi = [];
  for (var bi = 0; bi < jumlahBarisOpsi; bi++) barisOpsi.push(lines[bi] || '');
  return barisOpsi.map(function(text, i) {
    var lampiran = gambarOpsi[i] || {};
    var item = { text: text };
    if (lampiran.gambar) { item.gambar = lampiran.gambar; item.alt = lampiran.alt || ''; }
    return item;
  }).filter(function(item) { return String(item.text || '').trim() || item.gambar; });
}

/* ====================== UPLOADER MEDIA MULTI-SUMBER ======================
 * Setiap kotak media (gambar/video) mendukung tiga sumber: komputer, Google
 * Drive, dan URL langsung. Hasil akhirnya selalu satu URL yang tersimpan di
 * input tersembunyi, sehingga admin tidak perlu mengisi kolom link terpisah.
 * ====================================================================== */

var MEDIA_STATE = {};

function initMediaBoxes_() {
  document.querySelectorAll('[data-media-box]').forEach(function(box) {
    var key = box.dataset.mediaBox;
    MEDIA_STATE[key] = { sumber: 'komputer', kind: box.dataset.mediaKind, url: '' };

    box.querySelectorAll('[data-media-tab]').forEach(function(tab) {
      tab.addEventListener('click', function() {
        var target = this.dataset.mediaTab;
        MEDIA_STATE[key].sumber = target;
        box.querySelectorAll('[data-media-tab]').forEach(function(item) { item.classList.remove('active'); });
        this.classList.add('active');
        box.querySelectorAll('[data-media-panel]').forEach(function(panel) {
          panel.classList.toggle('show', panel.dataset.mediaPanel === target);
        });
      });
    });

    var fileInput = box.querySelector('[data-media-file]');
    // Memilih berkas cukup memuat pratinjau; kotak hasil hanya saat ditekan
    // tombol Proses agar tidak mengganggu ketika admin sekadar mengganti file.
    if (fileInput) fileInput.addEventListener('change', function() { prosesMediaBox_(box, true); });
    box.querySelector('[data-media-action="proses"]').addEventListener('click', function() { prosesMediaBox_(box); });
    box.querySelector('[data-media-action="hapus"]').addEventListener('click', function() { mintaKosongkanMedia_(box); });
  });
}

function mediaStatus_(box, text, tone) {
  var element = box.querySelector('[data-media-status]');
  element.className = 'media-status show ' + (tone || 'info');
  element.innerHTML = text;
}

function mediaProgress_(box, percent) {
  var bar = box.querySelector('[data-media-progress]');
  if (percent === null) { bar.classList.remove('show'); bar.querySelector('b').style.width = '0%'; return; }
  bar.classList.add('show');
  bar.querySelector('b').style.width = Math.max(0, Math.min(100, percent)) + '%';
}

/**
 * Membungkus tombol Refresh agar selalu memberi umpan balik.
 *
 * Refresh adalah aksi ringan yang sering ditekan, sehingga sukses cukup
 * ditandai toast ringkas; kegagalan tetap memakai kotak dialog agar terlihat.
 */
function buatRefresh_(namaData, pemuat, penghitung) {
  return async function() {
    try {
      await pemuat();
      var jumlah = null;
      try { jumlah = penghitung ? penghitung() : null; } catch (e) { jumlah = null; }
      showToast(jumlah === null
        ? namaData + ' diperbarui.'
        : namaData + ' diperbarui — ' + jumlah + ' data.', 'success');
    } catch (error) {
      await hasilGagal_('Gagal Memuat ' + namaData,
        (error && error.message) || 'Data tidak dapat dimuat. Periksa koneksi lalu coba lagi.');
    }
  };
}

/** Label sumber media untuk ditampilkan pada kotak dialog. */
function labelSumberMedia_(sumber) {
  return { komputer: 'Komputer', drive: 'Google Drive', url: 'URL langsung' }[sumber] || 'Tidak diketahui';
}

/** Label tipe soal yang ramah dibaca pada kotak dialog. */
function labelTipeSoal_(tipe) {
  return { PG: 'Pilihan Ganda', PGK: 'PGK Kategori', PGK_MCMA: 'PGK MCMA', MENJODOHKAN: 'Menjodohkan',
           ISIAN: 'Isian', URAIAN: 'Uraian' }[String(tipe || '').toUpperCase()] || String(tipe || '-');
}

/**
 * Nama resmi tipe soal untuk dokumen kartu soal, ditulis lengkap agar
 * kartu soal dapat langsung dilampirkan pada berkas kurikulum.
 */
function labelTipeSoalResmi_(tipe) {
  return {
    PG: 'Pilihan Ganda',
    PGK: 'PGK Kategori',
    PGK_MCMA: 'PGK MCMA',
    MENJODOHKAN: 'Menjodohkan',
    ISIAN: 'Isian Singkat',
    URAIAN: 'Uraian'
  }[String(tipe || '').toUpperCase()] || String(tipe || '-');
}

/**
 * Mengosongkan kotak media dengan konfirmasi lebih dulu, supaya media yang
 * sudah diunggah tidak hilang karena salah tekan.
 */
async function mintaKosongkanMedia_(box) {
  var kind = box.dataset.mediaKind;
  var nilai = (box.querySelector('[data-media-value]') || {}).value || '';
  var nama = kind === 'video' ? 'video' : 'gambar';
  if (!nilai) {
    kosongkanMediaBox_(box);
    await hasilInfo_('Kotak Sudah Kosong', 'Belum ada ' + nama + ' yang diproses pada kotak ini.');
    return;
  }
  var setuju = await konfirmasi_('Kosongkan ' + nama + ' stimulus yang sudah diproses? ' +
    'Berkasnya juga akan dihapus dari penyimpanan aplikasi (Supabase Storage) bila tidak dipakai soal lain.',
    { judul: 'Kosongkan ' + (kind === 'video' ? 'Video' : 'Gambar'), nada: 'warn', teksOk: 'Ya, Kosongkan' });
  if (!setuju) return;

  // Berkas dibuang lebih dulu selagi URL-nya masih diketahui.
  var hapus = { dihapus: false, message: '' };
  try {
    /* [SIADO v5] berkas dihapus dari Supabase Storage langsung (siadoHapusMedia, policy RLS storage.objects) */
    hapus = await window.siadoHapusMedia(nilai, {
      jenis: kind, adminToken: ADMIN.token,
      idSoal: (box.dataset && box.dataset.mediaSoalId) || ''
    }) || hapus;
  } catch (error) {
    hapus = { dihapus: false, message: 'Berkas gagal dihapus dari Storage: ' + (error.message || 'kesalahan jaringan') };
  }

  kosongkanMediaBox_(box);
  await hasilSukses_('Kotak Dikosongkan',
    'Media ' + nama + ' pada soal ini telah dilepas.', [
      { label: 'Berkas Storage', nilai: hapus.dihapus
        ? 'Dihapus' + (hapus.nama ? ' — ' + hapus.nama : '') : (hapus.message || 'Tidak ada yang dihapus') }
    ]);
}

function kosongkanMediaBox_(box) {
  var key = box.dataset.mediaBox;
  MEDIA_STATE[key].url = '';
  MEDIA_STATE[key].berkasTerunggah = null;
  MEDIA_STATE[key].urlBerkas = '';
  box.querySelector('[data-media-value]').value = '';
  var fileInput = box.querySelector('[data-media-file]');
  if (fileInput) fileInput.value = '';
  var driveInput = box.querySelector('[data-media-drive]');
  if (driveInput) driveInput.value = '';
  var urlInput = box.querySelector('[data-media-url]');
  if (urlInput) urlInput.value = '';
  var preview = box.querySelector('[data-media-preview]');
  preview.classList.remove('show');
  preview.innerHTML = '';
  box.querySelector('[data-media-status]').className = 'media-status';
  mediaProgress_(box, null);
}

function tampilkanPratinjauMedia_(box, url, kind, caption) {
  var preview = box.querySelector('[data-media-preview]');
  preview.innerHTML = renderMediaPreviewHtml_(url, kind, caption);
  preview.classList.add('show');
}

function renderMediaPreviewHtml_(url, kind, caption) {
  var safeUrl = escapeAdmin(url);
  var body;
  if (kind === 'video') {
    if (/^https:\/\/drive\.google\.com\/file\/d\//i.test(url) || /youtube\.com|youtu\.be/i.test(url)) {
      body = '<iframe src="' + safeUrl + '" allow="autoplay; encrypted-media" allowfullscreen></iframe>';
    } else {
      body = '<video src="' + safeUrl + '" controls playsinline preload="metadata"></video>';
    }
  } else {
    body = '<img src="' + escapeAdmin(urlGambarTampilAdmin_(url)) + '" alt="Pratinjau stimulus" ' +
      'loading="lazy" referrerpolicy="no-referrer">';
  }
  return body + '<small class="media-meta">' + escapeAdmin(caption || url) + '</small>';
}

/**
 * Menyeragamkan URL gambar Drive ke endpoint /thumbnail agar pratinjau admin
 * menampilkan gambar yang sama persis dengan yang dilihat peserta.
 */
function urlGambarTampilAdmin_(url) {
  var teks = String(url || '');
  if (!/^https:\/\//i.test(teks)) return teks;
  if (!/(googleusercontent\.com|drive\.google\.com|docs\.google\.com)/i.test(teks)) return teks;
  var pola = [/\/file\/d\/([a-zA-Z0-9_-]{10,})/, /googleusercontent\.com\/d\/([a-zA-Z0-9_-]{10,})/,
    /[?&]id=([a-zA-Z0-9_-]{10,})/, /\/d\/([a-zA-Z0-9_-]{10,})/];
  for (var i = 0; i < pola.length; i++) {
    var cocok = teks.match(pola[i]);
    if (cocok) return 'https://drive.google.com/thumbnail?id=' + cocok[1] + '&sz=w1600';
  }
  return teks;
}

async function prosesMediaBox_(box, diam) {
  var key = box.dataset.mediaBox;
  var kind = box.dataset.mediaKind;
  var state = MEDIA_STATE[key];
  var sumber = state.sumber;
  try {
    var url = '';
    if (sumber === 'komputer') {
      var file = box.querySelector('[data-media-file]').files[0];
      if (!file) {
        mediaStatus_(box, 'Pilih file terlebih dahulu.', 'err');
        if (!diam) await hasilInfo_('Belum Ada Berkas', 'Pilih berkas dari komputer terlebih dahulu, lalu tekan Proses & Pratinjau.');
        return;
      }
      MEDIA_FOLDER_TERAKHIR = '';
      if (state.berkasTerunggah === file && state.urlBerkas) {
        // Berkas yang sama sudah diunggah saat dipilih (event change) — pakai ulang URL-nya,
        // jangan unggah dua kali ke Storage.
        url = state.urlBerkas;
        MEDIA_FOLDER_TERAKHIR = state.folderBerkas || '';
      } else {
        url = await unggahFileMedia_(box, file, kind);
        state.berkasTerunggah = file;
        state.urlBerkas = url;
        state.folderBerkas = MEDIA_FOLDER_TERAKHIR;
      }
    } else if (sumber === 'drive') {
      var driveLink = box.querySelector('[data-media-drive]').value.trim();
      if (!driveLink) {
        mediaStatus_(box, 'Tempel link Google Drive terlebih dahulu.', 'err');
        if (!diam) await hasilInfo_('Link Drive Kosong', 'Tempel tautan Google Drive terlebih dahulu, lalu tekan Proses & Pratinjau.');
        return;
      }
      mediaStatus_(box, '<i class="fa-solid fa-circle-notch fa-spin"></i> Memeriksa link Google Drive...', 'info');
      var driveResult = await adminApi('periksaMediaUrl', { url: driveLink, jenis: kind });
      if (!driveResult.success) throw new Error(driveResult.message || 'Link Drive tidak dapat digunakan.');
      url = driveResult.url;
    } else {
      var directUrl = box.querySelector('[data-media-url]').value.trim();
      if (!directUrl) {
        mediaStatus_(box, 'Isi URL media terlebih dahulu.', 'err');
        if (!diam) await hasilInfo_('URL Kosong', 'Isi alamat URL media terlebih dahulu, lalu tekan Proses & Pratinjau.');
        return;
      }
      mediaStatus_(box, '<i class="fa-solid fa-circle-notch fa-spin"></i> Memeriksa URL media...', 'info');
      var urlResult = await adminApi('periksaMediaUrl', { url: directUrl, jenis: kind });
      if (!urlResult.success) throw new Error(urlResult.message || 'URL media tidak valid.');
      url = urlResult.url;
    }
    state.url = url;
    box.querySelector('[data-media-value]').value = url;
    tampilkanPratinjauMedia_(box, url, kind, url);
    mediaStatus_(box, '<i class="fa-solid fa-circle-check"></i> Media siap dipakai. Periksa pratinjau di bawah untuk memastikan tampil dengan benar.', 'ok');
    if (diam) return;
    await hasilSukses_(kind === 'video' ? 'Video Siap Dipakai' : 'Gambar Siap Dipakai',
      'Media berhasil diproses. Periksa pratinjau di bawah kotak ini untuk memastikan tampilannya benar, lalu simpan soal.',
      [
        { label: 'Sumber', nilai: labelSumberMedia_(sumber) },
        { label: 'Jenis', nilai: kind === 'video' ? 'Video' : 'Gambar' }
      ].concat(MEDIA_FOLDER_TERAKHIR
        ? [{ label: 'Penyimpanan', nilai: MEDIA_FOLDER_TERAKHIR }] : []));
    MEDIA_FOLDER_TERAKHIR = '';
  } catch (error) {
    mediaProgress_(box, null);
    mediaStatus_(box, '<i class="fa-solid fa-circle-exclamation"></i> ' + escapeAdmin(error.message || 'Media gagal diproses.'), 'err');
    if (diam) return;
    await hasilGagal_(kind === 'video' ? 'Video Gagal Diproses' : 'Gambar Gagal Diproses',
      error.message || 'Media gagal diproses.', [
        { label: 'Sumber', nilai: labelSumberMedia_(sumber) }
      ]);
  }
}

/** Folder Drive tujuan berkas yang baru saja diunggah, untuk ditampilkan di dialog. */
var MEDIA_FOLDER_TERAKHIR = '';

/**
 * Mengunggah file dari komputer. File kecil dikirim inline melalui Apps Script,
 * sedangkan video besar memakai tiket upload resumable langsung ke Google Drive
 * agar batas payload Apps Script tidak terlampaui.
 */
async function unggahFileMedia_(box, file, kind) {
  /* [SIADO v5] Upload langsung ke Supabase Storage (siadoUploadMedia, policy RLS storage.objects — tanpa Edge Function)
   * (pengganti uploadMediaInline / getUploadTicket / finalisasiUploadDrive Google Drive). */
  var maxImageMb = Math.min(25, Math.max(1, Number(ADMIN.settings && ADMIN.settings.maksimumUploadMb || 5)));
  var maxVideoMb = Math.min(50, Math.max(1, Number(ADMIN.settings && ADMIN.settings.maksimumVideoMb || 50)));
  if (kind === 'gambar') {
    if (!/^image\//i.test(file.type)) throw new Error('Pilih berkas gambar (PNG, JPG, GIF, atau WEBP).');
    if (file.size > maxImageMb * 1024 * 1024) throw new Error('Ukuran gambar melebihi ' + maxImageMb + ' MB.');
  } else {
    if (!/^video\//i.test(file.type)) throw new Error('Pilih berkas video (MP4, WEBM, OGG, atau MOV).');
    if (file.size > maxVideoMb * 1024 * 1024) throw new Error('Ukuran video melebihi ' + maxVideoMb + ' MB (batas paket Supabase Free). Unggah ke YouTube (unlisted) lalu tempel tautannya.');
  }
  mediaStatus_(box, '<i class="fa-solid fa-circle-notch fa-spin"></i> Mengunggah ' + escapeAdmin(file.name) + '...', 'info');
  mediaProgress_(box, 30);
  var result = await window.siadoUploadMedia(file, { jenis: kind, adminToken: ADMIN.token });
  mediaProgress_(box, 100);
  setTimeout(function() { mediaProgress_(box, null); }, 700);
  if (!result || !result.success) throw new Error((result && result.message) || 'Upload gagal.');
  MEDIA_FOLDER_TERAKHIR = 'Supabase Storage / ' + (result.bucket || 'media-soal');
  return result.url;
}

function kirimResumable_(box, file, ticket) {
  return new Promise(function(resolve, reject) {
    var request = new XMLHttpRequest();
    request.open('PUT', ticket.uploadUrl, true);
    request.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    request.upload.onprogress = function(event) {
      if (!event.lengthComputable) return;
      var percent = Math.round((event.loaded / event.total) * 100);
      mediaProgress_(box, percent);
      mediaStatus_(box, '<i class="fa-solid fa-cloud-arrow-up"></i> Mengunggah video... ' + percent + '% (' + formatUkuran_(event.loaded) + ' dari ' + formatUkuran_(event.total) + ')', 'info');
    };
    request.onload = function() {
      if (request.status < 200 || request.status >= 300) {
        reject(new Error('Upload ke Google Drive gagal (kode ' + request.status + ').'));
        return;
      }
      try {
        var body = JSON.parse(request.responseText || '{}');
        if (!body.id) throw new Error('Respons Drive tidak berisi ID berkas.');
        resolve(body.id);
      } catch (error) { reject(new Error('Respons upload tidak dikenali.')); }
    };
    request.onerror = function() { reject(new Error('Koneksi terputus saat mengunggah video.')); };
    request.send(file);
  });
}

function formatUkuran_(bytes) {
  var value = Number(bytes) || 0;
  if (value < 1024) return value + ' B';
  if (value < 1048576) return (value / 1024).toFixed(1) + ' KB';
  if (value < 1073741824) return (value / 1048576).toFixed(1) + ' MB';
  return (value / 1073741824).toFixed(2) + ' GB';
}

/* ====================== PAYLOAD SOAL ====================== */
/**
 * Menormalkan nilai "kelas sasaran soal" (tingkat) menjadi VII / VIII / IX /
 * SEMUA. Nilai kosong, tidak dikenal, atau penulisan lain (7, kelas viii,
 * rombel "VIII A") dipetakan ke SEMUA agar bank soal tidak tersimpan dengan
 * label kelas yang tidak dikenali server.
 */
function tingkatDariNilai_(nilai) {
  var teks = String(nilai === undefined || nilai === null ? '' : nilai).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^(VII|7|TUJUH|KETUJUH)$/.test(teks)) return 'VII';
  if (/^(VIII|8|DELAPAN|KEDELAPAN)$/.test(teks)) return 'VIII';
  if (/^(IX|9|SEMBILAN|KESEMBILAN)$/.test(teks)) return 'IX';
  return 'SEMUA';
}

/** Label singkat tingkat untuk rincian hasil simpan. */
function labelTingkat_(tingkat) {
  var bersih = tingkatDariNilai_(tingkat);
  return bersih === 'SEMUA' ? 'Semua Kelas' : 'Kelas ' + bersih;
}

async function buildQuestionPayload(prefix) {
  var media = await resolveQuestionMedia(prefix);
  var tipe = document.getElementById(prefix + 'Tipe').value;
  // Pertanyaan kini berupa HTML kaya dari editor; untuk PGK Kategori daftar
  // kategori disematkan sebagai penanda tersembunyi agar tampilan peserta
  // selalu sama dengan susunan di panel.
  var rte = RTE_PERTANYAAN[prefix];
  var pertanyaanHtml = rte
    ? gabungPerataan_(rte.getHtml(), rte.el ? rte.el.innerHTML : '')
    : document.getElementById(prefix + 'Pertanyaan').value;
  if (tipe === 'PGK') {
    var stPgk = PGK_STATE[prefix] || { kategori: [] };
    pertanyaanHtml = SRich.pgkMarkerEmbed(
      pertanyaanHtml,
      stPgk.kategori.map(function(k) { return namaKategori_(k); }),
      {
        gambar: stPgk.kategori.map(function(k) { return (k && k.gambar) || ''; }),
        labelKiri: labelKolomKiri_(prefix) || stPgk.labelKiri || ''
      });
  } else {
    pertanyaanHtml = String(pertanyaanHtml)
      .replace(/<div[^>]*data-siado-pgk-kategori[^>]*>\s*<\/div>/gi, '')
      .replace(/<span[^>]*data-siado-pgk-kategori[^>]*>\s*<\/span>/gi, '');
  }
  /* Gambar pada kunci/rubrik berlaku untuk semua tipe soal. */
  pertanyaanHtml = SRich.kunciMarkerEmbed(pertanyaanHtml, KUNCI_GAMBAR_STATE[prefix] || []);
  var kunci = rapikanSatuanPangkat_(document.getElementById(prefix + 'Kunci').value);
  if (tipe === 'PGK' && prefix === 'f') {
    // Form tambah membentuk kunci dari tabel PGK.
    // Pada form edit, kunci yang tersimpan dipertahankan dan hanya berubah
    // bila guru mengubah kolom kunci secara manual lalu menyimpan.
    kunci = (PGK_STATE[prefix] || { rows: [] }).rows.map(function(r) { return r.kunci; }).join(',');
  } else if (tipe === 'PGK' && prefix === 'e') {
    // Tampilan editor memakai pemisah " / ", sedangkan database menerima
    // daftar kunci PGK dengan pemisah koma. Nilainya tetap sama secara makna.
    kunci = String(kunci || '').split(/\s*\/\s*/).map(function(x) { return x.trim(); }).filter(Boolean).join(',');
  }
  // REVISI 2026-09-26: kunci PG / PGK MCMA dinormalkan ke format baku
  // (mis. "a, c" atau "AC" -> "A,C"; "2" -> "B") agar validator server
  // tidak menolak, termasuk saat kunci lama belum disunting guru.
  if (tipe === 'PG' || tipe === 'PGK_MCMA') {
    var hurufKunciForm = hurufKunciPilihan_(kunci, optionsFromField(prefix));
    if (hurufKunciForm.length) kunci = tipe === 'PG' ? hurufKunciForm[0] : hurufKunciForm.join(',');
  }
  /* Label kolom tabel Menjodohkan disimpan pada opsi pertama, sama seperti
     yang dibaca halaman peserta (opsi[0].labelKiri / labelKanan). */
  /* Revisi 2026-11-23: satuan pangkat ditulis formal (cm2 -> cm²). */
  var opsiSoal = rapikanSatuanOpsi_(optionsFromField(prefix));
  if (tipe === 'MENJODOHKAN' && opsiSoal.length) {
    var labelJodohSimpan = labelJodoh_(prefix);
    opsiSoal[0].labelKiri = labelJodohSimpan.kiri;
    opsiSoal[0].labelKanan = labelJodohSimpan.kanan;
  }
  var hasil = {
    id_soal: prefix === 'e' ? document.getElementById('eId').value : undefined,
    tipe: tipe,
    poin: document.getElementById(prefix + 'Poin').value,
    pertanyaan: pertanyaanHtml,
    opsi: opsiSoal,
    kunci_jawaban: kunci,
    stimulus_deskripsi: nilaiInput_(prefix + 'DeskripsiStimulus'),
    stimulus_gambar: media.gambar,
    stimulus_alt: document.getElementById(prefix + 'ImageAlt').value,
    stimulus_video: media.video,
    stimulus_video_alt: document.getElementById(prefix + 'VideoAlt').value,
    /* Kelas sasaran soal ini saja. Dikirim eksplisit setiap simpan supaya
       server tidak perlu menebak/mewarisi tingkat soal lain. */
    tingkat: tingkatDariNilai_(nilaiInput_(prefix + 'Tingkat')),
    aktif: document.getElementById(prefix + 'Aktif').checked,
    // Jenis ujian mengikuti Pengaturan; saat Edit, nilai ini juga dapat
    // mengategorikan soal lama yang sebelumnya belum memiliki jenis ujian.
    jenis_ujian: normalisasiJenisUjianKlien_(
      (ADMIN.settings && ADMIN.settings.jenisUjian) || nilaiInput_('sJenisUjian') || 'SUMATIF_HARIAN'
    )
  };
  /* REVISI pindah mapel: kunci `mapel` hanya dikirim saat modal edit
     benar-benar mengubah mapel (payload tambah soal & edit-tanpa-ubah
     mapel tetap identik seperti sebelumnya). */
  if (prefix === 'e') {
    var elMapelSoal = document.getElementById('eMapel');
    var mapelSoalBaru = elMapelSoal ? String(elMapelSoal.value || '').trim() : '';
    var mapelSoalLama = String(EDIT_MAPEL_LAMA_ || '').trim();
    if (mapelSoalBaru && mapelSoalBaru.toLowerCase() !== mapelSoalLama.toLowerCase()) {
      hasil.mapel = mapelSoalBaru;
    }
  }
  return hasil;
}

/**
 * Untuk form tambah, URL sudah tersedia dari kotak uploader. Untuk form edit,
 * file yang baru dipilih diunggah lebih dulu agar admin cukup satu klik simpan.
 */
async function resolveQuestionMedia(prefix) {
  if (prefix === 'f') {
    return {
      gambar: document.getElementById('fImageLink').value.trim(),
      video: document.getElementById('fVideoLink').value.trim()
    };
  }

  var gambar = document.getElementById('eHapusGambar').checked ? '' : document.getElementById('eImageLink').value.trim();
  var video = document.getElementById('eHapusVideo').checked ? '' : document.getElementById('eVideoLink').value.trim();

  var imageFile = document.getElementById('eImageFile').files[0];
  if (imageFile && !document.getElementById('eHapusGambar').checked) {
    gambar = await unggahMediaEdit_(imageFile, 'gambar');
    document.getElementById('eImageLink').value = gambar;
  }
  var videoFile = document.getElementById('eVideoFile').files[0];
  if (videoFile && !document.getElementById('eHapusVideo').checked) {
    video = await unggahMediaEdit_(videoFile, 'video');
    document.getElementById('eVideoLink').value = video;
  }
  return { gambar: gambar, video: video };
}

async function unggahMediaEdit_(file, kind) {
  var pseudoBox = {
    dataset: { mediaBox: 'edit', mediaKind: kind },
    querySelector: function(selector) {
      if (selector === '[data-media-status]') return document.getElementById('eMediaStatus');
      if (selector === '[data-media-progress]') return document.getElementById('eUploadProgress');
      return null;
    }
  };
  return unggahFileMedia_(pseudoBox, file, kind);
}

async function previewEditMedia() {
  var imagePreview = document.getElementById('eImagePreview');
  var videoPreview = document.getElementById('eVideoPreview');
  var status = document.getElementById('eMediaStatus');
  status.className = 'media-status show info';
  status.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Memeriksa media soal...';
  try {
    var media = await resolveQuestionMedia('e');
    if (media.gambar) {
      imagePreview.innerHTML = renderMediaPreviewHtml_(media.gambar, 'gambar', media.gambar);
      imagePreview.classList.add('show');
    } else { imagePreview.classList.remove('show'); imagePreview.innerHTML = ''; }
    if (media.video) {
      videoPreview.innerHTML = renderMediaPreviewHtml_(media.video, 'video', media.video);
      videoPreview.classList.add('show');
    } else { videoPreview.classList.remove('show'); videoPreview.innerHTML = ''; }
    status.className = 'media-status show ' + (media.gambar || media.video ? 'ok' : 'info');
    status.innerHTML = media.gambar || media.video
      ? '<i class="fa-solid fa-circle-check"></i> Media dimuat. Pastikan tampil benar sebelum menyimpan.'
      : 'Soal ini belum memiliki media stimulus.';
  } catch (error) {
    status.className = 'media-status show err';
    status.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i> ' + escapeAdmin(error.message || 'Media gagal diperiksa.');
  }
}

async function saveNewQuestion() {
  if (ADMIN.operationBusy.addQuestion) return;
  /* Revisi 2026-11-17: hentikan penyimpanan bila jawaban tidak sesuai tipe soal. */
  if (!(await gerbangTipeSoal_('f'))) return;
  var galatStruktur = validateSoalStruct_('f');
  if (galatStruktur) {
    await hasilGagal_('Soal Gagal Disimpan', galatStruktur);
    return;
  }
  ADMIN.operationBusy.addQuestion = true;
  setFormBusy('addQuestionForm', true);
  try {
    var payload = await buildQuestionPayload('f');
    var result = await apiWajib_('tambahSoal', payload);
    clearQuestionForm('f');
    await segarkanSenyap_([loadQuestions, loadDashboard]);
    await hasilSukses_('Soal Tersimpan', result.message || 'Soal baru berhasil ditambahkan ke bank soal.', [
      { label: 'Mapel', nilai: mapelDiujikan_() || '-' },
      { label: 'Tipe soal', nilai: labelTipeSoal_(payload.tipe) },
      { label: 'Kelas sasaran', nilai: labelTingkat_(payload.tingkat) },
      { label: 'Poin', nilai: String(payload.poin || '-') },
      { label: 'Status', nilai: payload.aktif ? 'Aktif' : 'Nonaktif' }
    ]);
  } catch (error) {
    await hasilGagal_('Soal Gagal Disimpan', error.message || 'Soal gagal disimpan.');
  } finally {
    ADMIN.operationBusy.addQuestion = false;
    setFormBusy('addQuestionForm', false);
  }
}

function clearQuestionForm(prefix) {
  document.getElementById(prefix + 'Poin').value = '10';
  document.getElementById(prefix + 'Pertanyaan').value = '';
  if (RTE_PERTANYAAN[prefix]) RTE_PERTANYAAN[prefix].setHtml('');
  resetPgkEditor(prefix, null);
  resetJodohEditor(prefix, null);
  // Label kolom Menjodohkan hanya untuk input soal berikutnya; setelah
  // tersimpan, kosongkan kembali kedua kolom agar tidak terbawa ke soal baru.
  var labelKiri = document.getElementById(prefix + 'JodohLabelKiri');
  var labelKanan = document.getElementById(prefix + 'JodohLabelKanan');
  if (labelKiri) labelKiri.value = '';
  if (labelKanan) labelKanan.value = '';
  bersihkanGambarOpsi_(prefix);
  bersihkanKunciGambar_(prefix);
  updateQuestionFormatHelp(prefix);
  var tingkat = document.getElementById(prefix + 'Tingkat');
  if (tingkat) tingkat.value = 'SEMUA';
  var deskripsi = document.getElementById(prefix + 'DeskripsiStimulus');
  if (deskripsi) deskripsi.value = '';
  document.getElementById(prefix + 'Opsi').value = '';
  // Opsi dikosongkan setelah soal tersimpan; sinkronkan panel gambar agar
  // baris Upload gambar lama tidak tertinggal di form baru.
  renderOpsiGambar_(prefix);
  document.getElementById(prefix + 'Kunci').value = '';
  document.getElementById(prefix + 'ImageAlt').value = '';
  document.getElementById(prefix + 'VideoAlt').value = '';
  document.getElementById(prefix + 'Aktif').checked = true;
  document.querySelectorAll('[data-media-box]').forEach(function(box) {
    if (box.dataset.mediaBox.charAt(0) === prefix) kosongkanMediaBox_(box);
  });
}

var SOAL_KOSONG_BERUNTUN_ = 0;
async function loadQuestions(terimaKosong) {
  if (!ADMIN.token || ADMIN.refreshBusy.questions) return;
  ADMIN.refreshBusy.questions = true;
  try {
    var result = await adminApiBaca_('getAllSoal', {}, 3);
    if (!guardAdminResult(result)) return;
    var mentah = Array.isArray(result.soal) ? result.soal :
      (Array.isArray(result.data) ? result.data : null);
    if (!mentah) throw new Error('Respons bank soal tidak lengkap.');
    // Respons kosong yang datang sekali tidak langsung menghapus tampilan.
    // Pengosongan yang memang disengaja tetap diterima pada penyegaran
    // berikutnya, sehingga bukan mematikan fungsi hapus soal.
    if (!terimaKosong && !mentah.length && (DATA_MENTAH.soal && DATA_MENTAH.soal.length) && SOAL_KOSONG_BERUNTUN_ < 1) {
      SOAL_KOSONG_BERUNTUN_++;
      tampilkanDataTertunda_('Bank soal menerima respons kosong sesaat. Data terakhir tetap ditampilkan.');
      return;
    }
    SOAL_KOSONG_BERUNTUN_ = 0;
    ADMIN.questions = rapikanSatuanDaftarSoal_(mentah);
    // Sumber data filter ikut diperbarui, supaya daftar yang tampil dan daftar yang dipakai
    // tombol Edit/Hapus selalu sama (sebelumnya filter memakai salinan lama dari bootstrap).
    DATA_MENTAH.soal = ADMIN.questions;
    terapkanFilterSoal_();
    // REVISI 2 mapel: segarkan kandidat dropdown mapel aktif + spanduk info
    // tanpa mengubah pilihan mapel yang sedang tampil di Pengaturan.
    isiPilihanMapelUjian_(mapelAktifTerpilih_() || (ADMIN.settings && ADMIN.settings.mapel) || '');
    // REVISI 4: segarkan dropdown "Mapel tujuan" pada kartu Import Soal.
    segarkanMapelImport_();
  } catch (error) {
    if ((ADMIN.questions && ADMIN.questions.length) || (DATA_MENTAH.soal && DATA_MENTAH.soal.length)) {
      tampilkanDataTertunda_('Bank soal belum dapat diperbarui. Data terakhir tetap ditampilkan.');
    } else {
      setTableMessage('questionTable', 'Gagal memuat bank soal.', 'fa-triangle-exclamation');
    }
  } finally { ADMIN.refreshBusy.questions = false; }
}

/** Jenis ujian satu soal ('' bila belum diisi). */
function jenisSoal_(question) {
  return String((question && (question.jenis_ujian || question.jenisUjian)) || '').trim();
}

/** Label singkat jenis ujian untuk kolom tabel. */
function labelSingkatJenis_(nilai) {
  var teks = String(nilai || '').trim();
  if (!teks) return 'BELUM DIISI';
  var j = normalisasiJenisUjianKlien_(teks);
  if (j === 'STS') return 'STS';
  if (j === 'SAS') return 'SAS';
  if (j === 'UAS') return 'UAS';
  return 'SUM HARIAN';
}

/** Pengaturan filter Mapel pada akun guru:
 *   'auto'   -> disembunyikan hanya bila akun hanya memegang 1 mapel (bawaan)
 *   'selalu' -> selalu diganti filter Jenis Ujian untuk semua akun guru
 */
var FILTER_MAPEL_GURU_ = 'auto';

/** true bila server mengirim kolom jenis ujian pada bank soal. */
function adaKolomJenisSoal_(rows) {
  return (rows || []).some(function(q) { return !!jenisSoal_(q); });
}

/**
 * Mengisi dropdown "Jenis Ujian" dari bank soal yang termuat.
 * Menampilkan jumlah soal tiap jenis, mis. "Sumatif Tengah Semester (STS) (20)".
 * Bila server belum mengirim kolom jenis_ujian, dropdown dinonaktifkan dan
 * keterangan ditampilkan (tidak menampilkan data palsu).
 */
function isiFilterJenisSoal_(rows) {
  var el = document.getElementById('filterSoalJenis');
  if (!el) return;
  var info = document.getElementById('filterSoalJenisInfo');
  var sebelum = String(el.value || '');
  // KASKADE: pilihan Jenis Ujian hanya diambil dari soal pada MAPEL terpilih.
  // Tanpa ini, memilih mapel IPS tetap menampilkan STS/Sumatif milik mapel lain.
  var mapelKini = nilaiFilter_('filterSoalMapel');
  var dasar = (rows || []).filter(function(q) {
    return !mapelKini || cocokFilterMapel_(q.mapel, mapelKini);
  });
  var hitung = {};
  dasar.forEach(function(q) {
    var teks = jenisSoal_(q);
    var kunci = teks ? normalisasiJenisUjianKlien_(teks) : '(belum)';
    hitung[kunci] = (hitung[kunci] || 0) + 1;
  });
  var urut = ['STS', 'SAS', 'UAS', 'SUMATIF_HARIAN', '(belum)'];
  var kunciAda = Object.keys(hitung).sort(function(a, b) {
    var ia = urut.indexOf(a), ib = urut.indexOf(b);
    if (ia < 0) ia = 99;
    if (ib < 0) ib = 99;
    return ia - ib;
  });
  el.innerHTML = '<option value="">Semua Jenis Ujian</option>' + kunciAda.map(function(k) {
    var label = k === '(belum)' ? 'Jenis belum diisi' : labelJenisUjian_(k);
    return '<option value="' + escapeAdmin(k) + '">' + escapeAdmin(label) +
      ' (' + hitung[k] + ')</option>';
  }).join('');
  // Pertahankan pilihan pengguna bila jenis itu masih ada di mapel terpilih;
  // bila tidak ada (mis. pindah dari KKA ke IPS), kembali ke "Semua Jenis Ujian".
  var cocok = kunciAda.filter(function(k) { return k === sebelum; })[0];
  var diminta = ADMIN.__jenisSoalDiminta;
  if (diminta && kunciAda.indexOf(diminta) >= 0) cocok = diminta;
  el.value = cocok || '';
  ADMIN.__jenisSoalDiminta = '';
  var ada = adaKolomJenisSoal_(dasar);
  ADMIN.__adaJenisSoal = ada;
  el.disabled = false;
  if (info && !(rows || []).length) {
    info.textContent = 'Belum ada soal di bank soal.';
    info.style.color = '#475569';
  }
}

/** Pencocokan nama mapel yang toleran: huruf besar/kecil, spasi, tanda baca,
 *  serta ada/tidaknya akhiran seperti "(KKA)". */
function cocokMapelLonggar_(a, b) {
  function norm(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  var x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (y.length >= 6 && x.indexOf(y) === 0) return true;
  if (x.length >= 6 && y.indexOf(x) === 0) return true;
  if (y.length <= 5 && x.slice(-y.length) === y) return true;
  if (x.length <= 5 && y.slice(-x.length) === x) return true;
  return false;
}

/** Nilai <option> yang cocok longgar dengan nama acuan ('' bila tidak ada). */
function opsiCocokLonggar_(id, acuan) {
  var el = document.getElementById(id);
  if (!el || !acuan) return '';
  var hasil = '';
  Array.prototype.slice.call(el.options || []).forEach(function(o) {
    if (hasil || !o.value) return;
    if (cocokMapelLonggar_(o.value, acuan)) hasil = o.value;
  });
  return hasil;
}

/**
 * Menyelaraskan filter Bank Soal dengan PENGATURAN saat pertama kali dibuka:
 *   Mapel -> mapel aktif (Pengaturan Ujian)
 *   Jenis -> jenis ujian (Pengaturan Ujian)
 * Setelah itu pilihan pengguna dibiarkan (tidak ditimpa) sampai pengaturan
 * dimuat ulang. Kartu ringkasan di atas TIDAK dihitung ulang di sini: angkanya
 * tetap dari server (dashboard_summary) sesuai pengaturan.
 */
function selaraskanFilterSoalDenganPengaturan_(paksa) {
  if (!paksa && ADMIN.__filterSoalTerselaraskan) return;
  // Hanya akun guru: admin/proktor tetap melihat seluruh bank soal apa adanya.
  if (ADMIN.isAdmin) { ADMIN.__filterSoalTerselaraskan = true; return; }
  var settings = ADMIN.settings || {};
  var mapelAktif = String(settings.mapel || mapelAktifTerpilih_() || '').trim();
  var jenisAktif = settings.jenisUjian ? normalisasiJenisUjianKlien_(settings.jenisUjian) : '';
  var elMapel = document.getElementById('filterSoalMapel');
  var elJenis = document.getElementById('filterSoalJenis');
  if (elMapel && mapelAktif) {
    var pilihMapel = opsiCocokLonggar_('filterSoalMapel', mapelAktif);
    if (pilihMapel) elMapel.value = pilihMapel;
  }
  if (elJenis && jenisAktif) {
    // Jenis yang diminta Pengaturan disimpan; isiFilterJenisSoal_ yang
    // memutuskan (opsi jenis dibangun dari mapel terpilih, sesudah ini).
    ADMIN.__jenisSoalDiminta = jenisAktif;
    var adaOpsi = Array.prototype.slice.call(elJenis.options || []).some(function(o) {
      return o.value === jenisAktif;
    });
    if (adaOpsi) elJenis.value = jenisAktif;
  }
  ADMIN.__filterSoalTerselaraskan = true;
}

/** Keterangan kecil di bawah dropdown Jenis Ujian (ikut pilihan pengguna). */
function perbaruiInfoFilterSoal_() {
  var info = document.getElementById('filterSoalJenisInfo');
  if (!info) return;
  if (!(DATA_MENTAH.soal || []).length) {
    info.textContent = 'Belum ada soal di bank soal.';
    info.style.color = '#475569';
    return;
  }
  if (ADMIN.__adaJenisSoal === false) {
    info.textContent = 'Kolom jenis ujian belum dikirim server - jalankan patch SQL jenis ujian pada bank soal.';
    info.style.color = '#b42318';
    return;
  }
  var mapel = nilaiFilter_('filterSoalMapel');
  var jenis = nilaiFilter_('filterSoalJenis');
  var bagian = [];
  bagian.push(mapel ? 'mapel ' + mapel : 'semua mapel akun ini');
  if (jenis) {
    bagian.push(jenis === '(belum)' ? 'jenis belum diisi' : 'jenis ' + labelJenisUjian_(jenis));
  } else {
    bagian.push('semua jenis ujian');
  }
  info.textContent = 'Menampilkan ' + bagian.join(' | ') + '.';
  info.style.color = '#475569';
}

/**
 * Untuk akun guru dengan SATU mapel, filter Mapel tidak berguna (isinya tetap
 * sama), sehingga disembunyikan dan diganti filter Jenis Ujian.
 * Akun dengan 2-4 mapel tetap memakai keduanya.
 */
function aturFilterMapelMenurutAkun_() {
  var bungkus = document.getElementById('filterSoalMapelWrap');
  if (!bungkus) return;
  var mapelAkun = pecahMapelGuru_(String(
    (ADMIN.infoMapelGuru_ && ADMIN.infoMapelGuru_.mapelAkun) ||
    (ADMIN.settings && ADMIN.settings.mapel) || ''));
  var sembunyikan = !ADMIN.isAdmin &&
    (FILTER_MAPEL_GURU_ === 'selalu' || mapelAkun.length <= 1);
  bungkus.style.display = sembunyikan ? 'none' : '';
  if (sembunyikan) {
    var el = document.getElementById('filterSoalMapel');
    if (el) el.value = '';
  }
}

/** Menyaring bank soal berdasarkan kata kunci, tipe, kelas sasaran, status, mapel, dan jenis ujian. */
function terapkanFilterSoal_() {
  var kueri = kueriFilter_('cariSoal');
  var tipe = nilaiFilter_('filterSoalTipe');
  var status = nilaiFilter_('filterSoalStatus');
  var tingkat = nilaiFilter_('filterSoalTingkat');
  // REVISI 2 mapel: pilihan filter mapel dibangun dari bank soal termuat.
  isiFilterMapel_('filterSoalMapel', DATA_MENTAH.soal, function(q) { return q.mapel; });
  // REVISI jenis ujian: guru dengan satu mapel memakai filter Jenis Ujian.
  aturFilterMapelMenurutAkun_();
  // Tampilan awal mengikuti Pengaturan (mapel aktif + jenis ujian). Harus
  // dijalankan SEBELUM dropdown jenis dibangun, karena daftar jenis mengikuti
  // mapel yang sedang terpilih.
  selaraskanFilterSoalDenganPengaturan_();
  isiFilterJenisSoal_(DATA_MENTAH.soal);
  var mapel = nilaiFilter_('filterSoalMapel');
  var jenis = nilaiFilter_('filterSoalJenis');
  var rows = DATA_MENTAH.soal.slice();
  if (tipe) rows = rows.filter(function(q) { return String(q.tipe || '') === tipe; });
  if (status) rows = rows.filter(function(q) { return status === 'aktif' ? !!q.aktif : !q.aktif; });
  // Filter kelas sasaran bersifat per soal: soal tanpa tingkat dianggap SEMUA.
  if (tingkat) rows = rows.filter(function(q) { return tingkatDariNilai_(q.tingkat) === tingkat; });
  if (mapel) rows = rows.filter(function(q) { return cocokFilterMapel_(q.mapel, mapel); });
  if (jenis) {
    rows = rows.filter(function(q) {
      var teks = jenisSoal_(q);
      var kunci = teks ? normalisasiJenisUjianKlien_(teks) : '(belum)';
      return kunci === jenis;
    });
  }
  rows = saringKata_(rows, kueri, function(q) {
    return [q.id_soal, q.tipe, SRich.stripHtml(q.pertanyaan), q.mapel, readableKey(q), optionSummary(q), q.stimulus_deskripsi,
      tingkatDariNilai_(q.tingkat), jenisSoal_(q), labelSingkatJenis_(jenisSoal_(q))].join(' ');
  });
  perbaruiInfoFilterSoal_();
  if (!rows.length && adaFilterAktif_(kueri, tipe, status, tingkat, mapel, jenis)) {
    tampilTidakDitemukan_('questionTable', kueri, DATA_MENTAH.soal.length + ' soal tersimpan di bank soal.');
    return;
  }
  renderQuestionTable(rows);
}

/* ==================================================================
 * REVISI 5 (2026-09-24) — KOLOM NOMOR PADA TABEL BANK SOAL
 *
 * Kolom NOMOR (di antara ID dan TIPE) menampilkan nomor urut soal per
 * mapel, dihitung otomatis dari urutan soal tersimpan (ID naik = urutan
 * simpan). Import sudah mengurutkan baris menurut kolom `nomor` pada
 * berkas sebelum dikirim (susunPayloadImportSoal_), sehingga nomor di
 * Bank Soal mengikuti penomoran guru dan sama dengan urutan tampil
 * "SOAL 1, 2, 3, ..." pada halaman peserta. Guru tidak perlu lagi menulis
 * nomor di dalam teks pertanyaan.
 * Nomor dihitung dari SELURUH bank soal (bukan hasil filter/pencarian),
 * jadi nomor sebuah soal tidak berubah saat tabel difilter.
 * ================================================================== */

/** Pembanding ID soal: numerik bila keduanya angka, selain itu teks-natural. */
function bandingIdSoal_(a, b) {
  var teksA = String(a === undefined || a === null ? '' : a).trim();
  var teksB = String(b === undefined || b === null ? '' : b).trim();
  var angkaA = teksA !== '' && isFinite(Number(teksA));
  var angkaB = teksB !== '' && isFinite(Number(teksB));
  if (angkaA && angkaB) return Number(teksA) - Number(teksB);
  if (angkaA) return -1;
  if (angkaB) return 1;
  return teksA.localeCompare(teksB, 'id', { numeric: true });
}

/** Kunci pengelompokan nomor: mapel soal (huruf besar/kecil diabaikan). */
/**
 * REVISI 2026-09-26: kunci grup penomoran = mapel + KELAS. Nomor soal mulai
 * dari 1 pada setiap pasangan mapel+kelas (KKA VII: 1–20, KKA VIII: 1–20,
 * KKA IX: 1–20) — bukan menerus di satu mapel yang sama.
 */
function kunciMapelNomor_(question) {
  var mapel = String((question && question.mapel) || '').trim().toLowerCase();
  var tingkat = tingkatDariNilai_(question && question.tingkat);
  // REVISI jenis ujian: nomor urut dihitung per mapel + kelas + JENIS UJIAN,
  // karena ujian dibuka per jenis. Tanpa ini, soal STS dan Sumatif pada mapel
  // yang sama akan berbagi nomor (1,2,3 bercampur) sehingga nomor di bank soal
  // tidak sama dengan urutan soal yang dilihat peserta.
  var teksJenis = jenisSoal_(question);
  var jenis = teksJenis ? normalisasiJenisUjianKlien_(teksJenis) : '(belum)';
  return mapel + '|' + tingkat + '|' + jenis;
}

/** Nama mapel dari kunci grup penomoran. */
function mapelDariKunciNomor_(kunci) {
  return String(kunci || '').split('|')[0] || '';
}

/** Urutan tampil kelas dalam satu mapel: VII, VIII, IX, SEMUA paling akhir. */
function peringkatKelasNomor_(kunci) {
  var t = String(kunci || '').split('|')[1];
  return { VII: 1, VIII: 2, IX: 3 }[t] || 4;
}

/** Peta { id_soal: nomor } — nomor urut 1..n per mapel+kelas menurut ID naik. */
function petaNomorSoal_(daftar) {
  var grup = {};
  (daftar || []).forEach(function(question) {
    if (!question) return;
    var kunci = kunciMapelNomor_(question);
    (grup[kunci] = grup[kunci] || []).push(question);
  });
  var peta = {};
  Object.keys(grup).forEach(function(kunci) {
    grup[kunci].slice()
      .sort(function(a, b) { return bandingIdSoal_(a.id_soal, b.id_soal); })
      .forEach(function(question, index) { peta[String(question.id_soal)] = index + 1; });
  });
  return peta;
}

/** Urutan tampil: per mapel (A–Z), lalu kelas (VII→VIII→IX→SEMUA), lalu nomor naik. */
function urutkanSoalMenurutNomor_(rows, peta) {
  return (rows || []).slice().sort(function(a, b) {
    var kunciA = kunciMapelNomor_(a), kunciB = kunciMapelNomor_(b);
    var mapelA = mapelDariKunciNomor_(kunciA), mapelB = mapelDariKunciNomor_(kunciB);
    if (mapelA !== mapelB) {
      if (!mapelA) return 1;
      if (!mapelB) return -1;
      return mapelA.localeCompare(mapelB, 'id');
    }
    if (kunciA !== kunciB) return peringkatKelasNomor_(kunciA) - peringkatKelasNomor_(kunciB);
    return ((peta[String(a.id_soal)] || 0) - (peta[String(b.id_soal)] || 0)) ||
      bandingIdSoal_(a.id_soal, b.id_soal);
  });
}

/**
 * REVISI 2026-09-26: nomor otomatis untuk Kartu Soal — mengikuti penomoran
 * Bank Soal (mapel + kelas). Sumber data dipilih yang lengkap: bank soal
 * (DATA_MENTAH/ADMIN.questions) lebih dulu; Kartu Soal sebagai cadangan.
 * Mengembalikan string nomor, atau '' bila tidak dapat dihitung.
 */
function nomorOtomatisKartuSoal_(idSoal) {
  var daftar = (DATA_MENTAH.soal && DATA_MENTAH.soal.length) ? DATA_MENTAH.soal :
    ((ADMIN.questions && ADMIN.questions.length) ? ADMIN.questions : (KARTU_SOAL.data || []));
  if (!daftar || !daftar.length) return '';
  var nomor = petaNomorSoal_(daftar)[String(idSoal)];
  return nomor ? String(nomor) : '';
}

/* ==================================================================
 * REVISI 7 — TABEL BANK SOAL GAYA DOKUMEN (RAPI)
 * Pengganti renderQuestionTable() versi REVISI 5. Mengikuti sampel guru:
 * garis penuh, kolom pendek rata tengah sebagai teks polos (tanpa
 * lencana), PERTANYAAN & OPSI/KUNCI rata kiri-kanan dan rata atas, satu
 * opsi per baris ditutup "Kunci :", tombol aksi di tengah sel.
 * Perataan memakai kelas sel (bs-tengah / bs-teks / bs-aksi), bukan
 * urutan kolom — aturan lama #questionTable td:nth-child(4)/(6) ikut
 * bergeser saat kolom NOMOR disisipkan (REVISI 5) dan kini tidak dipakai.
 * Bergantung pada: escapeAdmin, truncate, tryJson, SRich.stripHtml,
 * tingkatDariNilai_, petaNomorSoal_, urutkanSoalMenurutNomor_,
 * DATA_MENTAH, setTableMessage, openEditQuestion, deleteQuestion.
 * ================================================================== */

/** Label tipe berupa teks polos untuk tabel Bank Soal (sesuai sampel). */
function labelTipeBankSoal_(tipe) {
  var kode = String(tipe || '').toUpperCase();
  return {
    PG: 'PG', PGK: 'PGK Kategori', PGK_MCMA: 'PGK MCMA',
    MENJODOHKAN: 'Menjodohkan', ISIAN: 'Isian', URAIAN: 'Uraian'
  }[kode] || String(tipe || '-');
}

/** Kunci berbentuk objek/array (teks JSON atau sudah objek); null bila bukan. */
function kunciTeruraiBankSoal_(nilai) {
  if (nilai && typeof nilai === 'object') return nilai;
  var hasil = tryJson(nilai, null);
  return (hasil && typeof hasil === 'object') ? hasil : null;
}

/**
 * Satu baris opsi dengan penanda menggantung (huruf A./B. atau nomor 1./2.).
 * `teksBawah` (opsional) tampil di baris sendiri di bawah teks — dipakai
 * pasangan Menjodohkan agar tidak muncul celah lebar akibat rata kiri-kanan.
 */
function barisOpsiBankSoal_(penanda, teks, jenisPenanda, teksBawah, gambarHtml, gambarBawahHtml) {
  return '<div class="bs-opsi"><span class="bs-opsi-tanda ' + jenisPenanda + '">' + escapeAdmin(penanda) + '</span>' +
    '<span class="bs-opsi-teks">' + escapeAdmin(teks) + (gambarHtml || '') +
    (teksBawah ? '<span class="bs-opsi-pasangan"><span class="bs-pasangan-tanda">=</span>' +
      '<span class="bs-pasangan-teks">' + escapeAdmin(teksBawah) + '</span>' + (gambarBawahHtml || '') + '</span>' : '') + '</span></div>';
}

/** Kumpulan lampiran gambar sebuah opsi (gambar opsi + gambar di dalam HTML). */
function lampiranGambarOpsi_(op) {
  var daftar = [];
  if (op && op.gambar) daftar.push(SRich.lampiranGambarHtml_(op.gambar, op.alt));
  if (op && op.pasanganGambar) daftar.push(SRich.lampiranGambarHtml_(op.pasanganGambar, op.pasanganAlt));
  var dalamHtml = gambarDariHtml_(op && op.text);
  dalamHtml.forEach(function(url) { daftar.push(SRich.lampiranGambarHtml_(url, 'Gambar pernyataan')); });
  return daftar.join('');
}

/**
 * Isi sel OPSI/KUNCI: satu opsi per baris, lalu baris "Kunci :".
 * PG/PGK MCMA: A. B. C. ...; PGK Kategori: pernyataan bernomor + kunci per
 * nomor; Menjodohkan: "pernyataan = pasangan"; Isian/Uraian: kunci saja.
 */
function rapikanSatuanSoal_(question) {
  /* Revisi 2026-11-23: "1.080 cm3" -> "1.080 cm³" pada tabel Bank Soal,
     form Edit, Kartu Soal, dan ekspor — tanpa mengubah data di database. */
  if (!question || typeof question !== 'object') return question;
  if (Array.isArray(question.opsi)) {
    question.opsi = question.opsi.map(function (op) {
      if (!op || typeof op !== 'object') return op;
      if (typeof op.text === 'string') op.text = rapikanSatuanPangkat_(op.text);
      if (typeof op.pasangan === 'string') op.pasangan = rapikanSatuanPangkat_(op.pasangan);
      return op;
    });
  }
  if (typeof question.kunci_jawaban === 'string' && /[A-Za-z]2|[A-Za-z]3/.test(question.kunci_jawaban)) {
    question.kunci_jawaban = rapikanSatuanPangkat_(question.kunci_jawaban);
  }
  return question;
}

function rapikanSatuanDaftarSoal_(daftar) {
  (Array.isArray(daftar) ? daftar : []).forEach(rapikanSatuanSoal_);
  return daftar;
}

function selOpsiKunciBankSoal_(question) {
  var tipe = String(question.tipe || '').toUpperCase();
  var opsi = Array.isArray(question.opsi) ? question.opsi : [];
  var teks = function(nilai) { return truncate(SRich.stripHtml(nilai === undefined || nilai === null ? '' : nilai), 140); };
  var baris = '';
  var kunci = '';
  if (tipe === 'PG' || tipe === 'PGK_MCMA') {
    opsi.forEach(function(op, i) {
      var huruf = String(op.label || op.id || String.fromCharCode(65 + i));
      baris += barisOpsiBankSoal_(huruf + '.', teks(op.text), 'huruf', null,
        SRich.lampiranGambarHtml_(op.gambar, op.alt));
    });
    var pilihan = kunciTeruraiBankSoal_(question.kunci_jawaban);
    kunci = (Array.isArray(pilihan) ? pilihan : String(question.kunci_jawaban || '').split(','))
      .map(function(k) { return String(k).trim(); }).filter(Boolean).join(', ');
  } else if (tipe === 'PGK') {
    var peta = kunciTeruraiBankSoal_(question.kunci_jawaban);
    var daftar = Array.isArray(peta) ? peta : (peta ? null : String(question.kunci_jawaban || '').split(','));
    kunci = opsi.map(function(op, i) {
      baris += barisOpsiBankSoal_((i + 1) + '.', teks(op.text), 'nomor', null,
        gambarDariHtml_(op.text).map(function(u) { return SRich.lampiranGambarHtml_(u, 'Gambar pernyataan'); }).join(''));
      var k;
      if (daftar) k = daftar[i];
      else {
        k = peta[op.id !== undefined ? op.id : String(i)];
        if (k === undefined) k = peta[String(i)];
      }
      // Spasi tak-terputus: nomor pernyataan tidak terpisah dari kuncinya saat pindah baris.
      return (i + 1) + '.\u00a0' + (String(k === undefined || k === null ? '' : k).trim() || '-');
    }).join('; ');
  } else if (tipe === 'MENJODOHKAN') {
    var jodoh = kunciTeruraiBankSoal_(question.kunci_jawaban) || {};
    opsi.forEach(function(op, i) {
      var pasangan = (jodoh[op.id] !== undefined && jodoh[op.id] !== '') ? jodoh[op.id] : op.pasangan;
      baris += barisOpsiBankSoal_((i + 1) + '.', teks(op.text), 'nomor', teks(pasangan) || '-',
        SRich.lampiranSlotHtml_(op.gambar, op.gambarJenis, op.alt),
        SRich.lampiranSlotHtml_(op.pasanganGambar, op.pasanganJenis, op.pasanganAlt));
    });
    kunci = opsi.length ? 'sesuai pasangan di atas' : SRich.stripHtml(String(question.kunci_jawaban || ''));
  } else {
    // ISIAN / URAIAN: tanpa opsi, cukup kunci/rubrik.
    kunci = SRich.stripHtml(String(question.kunci_jawaban === undefined || question.kunci_jawaban === null ? '' : question.kunci_jawaban));
  }
  kunci = truncate(kunci || '-', 220);
  // Kunci panjang (mis. rubrik uraian): label di baris sendiri agar rata kiri-kanan
  // tidak meregangkan jarak setelah "Kunci :". Kunci pendek tetap satu baris.
  var sel = baris + '<div class="bs-kunci' + (kunci.length > 24 ? ' panjang' : '') + '">' +
    '<b class="bs-kunci-label">Kunci :</b> ' + escapeAdmin(kunci) + '</div>';
  /* Gambar pada kunci/rubrik tampil di bawah isi kunci (semua tipe soal). */
  var lampiranKunci = SRich.kunciGambarParse(question.pertanyaan);
  if (lampiranKunci.length) {
    sel += '<div class="kunci-gambar-panel"><span class="bs-kunci-gambar-label">Gambar kunci / rubrik:</span>' +
      lampiranKunci.map(function(item, i) {
        return SRich.lampiranSlotHtml_(item.url, 'gambar', item.alt || ('Gambar kunci ' + (i + 1)));
      }).join('') + '</div>';
  }
  return sel;
}

/** Kolom STIMULUS: teks polos "Gambar" / "Video", atau "-" bila kosong. */
function selStimulusBankSoal_(question) {
  var isi = [];
  if (question.stimulus_gambar) isi.push('<span class="bs-media"><i class="fa-regular fa-image"></i> Gambar</span>');
  if (question.stimulus_video) isi.push('<span class="bs-media"><i class="fa-solid fa-film"></i> Video</span>');
  return isi.length ? isi.join('') : '<span class="bs-kosong">-</span>';
}

function renderQuestionTable(rows) {
  if (!rows.length) {
    setTableMessage('questionTable', 'Belum ada soal. Tambahkan soal pertama Anda.', 'fa-inbox');
    return;
  }
  // REVISI 5: nomor dihitung dari seluruh bank soal, baris ditampilkan urut nomor.
  var petaNomor = petaNomorSoal_((DATA_MENTAH.soal && DATA_MENTAH.soal.length) ? DATA_MENTAH.soal : rows);
  rows = urutkanSoalMenurutNomor_(rows, petaNomor);
  var html = '<table class="admin-table bank-soal-rapi"><colgroup>' +
    '<col class="bs-c-id"><col class="bs-c-nomor"><col class="bs-c-tipe"><col class="bs-c-mapel"><col class="bs-c-tanya">' +
    '<col class="bs-c-jenis"><col class="bs-c-kelas"><col class="bs-c-opsi"><col class="bs-c-stimulus"><col class="bs-c-poin"><col class="bs-c-status"><col class="bs-c-aksi">' +
    '</colgroup><thead><tr><th>ID</th><th>Nomor</th><th>Tipe</th><th>Mapel</th><th>Pertanyaan</th><th>Kelas</th>' +
    '<th>Jenis</th><th>Opsi/Kunci</th><th>Stimulus</th><th>Poin</th><th>Status</th><th>Aksi</th></tr></thead><tbody>';
  rows.forEach(function(question) {
    var nomorSoal = petaNomor[String(question.id_soal)];
    var id = escapeAdmin(question.id_soal);
    var aktif = !!question.aktif;
    html += '<tr>' +
      '<td class="bs-tengah bs-id"><strong>#' + id + '</strong></td>' +
      '<td class="bs-tengah bs-nomor" title="Nomor soal ' + escapeAdmin(nomorSoal || '-') + ' pada mapel ' + escapeAdmin(question.mapel || '-') + ' kelas ' + escapeAdmin(tingkatDariNilai_(question.tingkat)) + '">' + escapeAdmin(nomorSoal || '-') + '</td>' +
      '<td class="bs-tengah">' + escapeAdmin(labelTipeBankSoal_(question.tipe)) + '</td>' +
      '<td class="bs-tengah">' + escapeAdmin(question.mapel || '-') + '</td>' +
      '<td class="bs-teks">' + escapeAdmin(truncate(SRich.stripHtml(question.pertanyaan), 150)) + '</td>' +
      '<td class="bs-tengah">' + escapeAdmin(tingkatDariNilai_(question.tingkat)) + '</td>' +
      '<td class="bs-tengah" title="' + escapeAdmin(jenisSoal_(question) ? labelJenisUjian_(jenisSoal_(question)) : 'Jenis ujian belum diisi') + '">' +
        escapeAdmin(labelSingkatJenis_(jenisSoal_(question))) + '</td>' +
      '<td class="bs-teks">' + selOpsiKunciBankSoal_(question) + '</td>' +
      '<td class="bs-tengah">' + selStimulusBankSoal_(question) + '</td>' +
      '<td class="bs-tengah">' + escapeAdmin(question.poin) + '</td>' +
      '<td class="bs-tengah"><span class="bs-status ' + (aktif ? 'aktif' : 'nonaktif') + '">' + (aktif ? 'AKTIF' : 'NONAKTIF') + '</span></td>' +
      '<td class="bs-tengah bs-aksi"><div class="row-actions">' +
        '<button class="mini-button edit" data-edit-question="' + id + '" type="button"><i class="fa-solid fa-pen"></i> Edit</button>' +
        '<button class="mini-button delete" data-delete-question="' + id + '" type="button" aria-label="Hapus soal #' + id + '"><i class="fa-solid fa-trash"></i></button>' +
      '</div></td></tr>';
  });
  html += '</tbody></table>';
  var wadah = document.getElementById('questionTable');
  wadah.classList.add('bs-rapi');   // bingkai kontainer mengikuti garis tabel
  wadah.innerHTML = html;
  document.querySelectorAll('[data-edit-question]').forEach(function(button) { button.addEventListener('click', function() { openEditQuestion(this.dataset.editQuestion); }); });
  document.querySelectorAll('[data-delete-question]').forEach(function(button) { button.addEventListener('click', function() { deleteQuestion(this.dataset.deleteQuestion); }); });
}

function openEditQuestion(id) {
  var question = ADMIN.questions.concat(DATA_MENTAH.soal || []).filter(function(item) { return String(item.id_soal) === String(id); })[0];
  if (!question) {
    hasilGagal_('Soal Tidak Ditemukan', 'Data soal #' + id + ' tidak ada pada daftar. Tekan Refresh lalu coba lagi.');
    return;
  }
  document.getElementById('eId').value = question.id_soal;
  document.getElementById('eTipe').value = question.tipe;
  document.getElementById('ePoin').value = question.poin;
  document.getElementById('eTingkat').value = tingkatDariNilai_(question.tingkat);
  // REVISI pindah mapel: isi kolom mapel + saran datalist.
  EDIT_MAPEL_LAMA_ = String(question.mapel || '').trim();
  isiDatalistMapelSoal_();
  var elMapelEdit = document.getElementById('eMapel');
  if (elMapelEdit) elMapelEdit.value = EDIT_MAPEL_LAMA_ || mapelDiujikan_();
  document.getElementById('ePertanyaan').value = question.pertanyaan;
  if (RTE_PERTANYAAN.e) {
    RTE_PERTANYAAN.e.setHtml(question.pertanyaan);
    terapkanPerataanKeEditor_('e', question.pertanyaan);
  }
  setNilaiInput_('eDeskripsiStimulus', question.stimulus_deskripsi || '');
  // Isi editor terstruktur PGK Kategori & Menjodohkan dari data soal tersimpan.
  var tipeSoal = String(question.tipe || '').toUpperCase();
  if (tipeSoal === 'PGK') {
    var infoKat = SRich.pgkCategories(question);
    var kunciObj = tryJson(question.kunci_jawaban, question.kunci_jawaban);
    var rowsData = (question.opsi || []).map(function(op, idx) {
      var k = '';
      if (kunciObj && typeof kunciObj === 'object' && !Array.isArray(kunciObj)) {
        // Kunci PGK lama dapat memakai id S1/S2, indeks 0/1, atau key
        // numerik lain. Coba semua bentuk sebelum memakai urutan nilai.
        var kandidat = [op.id, 'S' + (idx + 1), String(idx), String(idx + 1)];
        for (var ki = 0; ki < kandidat.length && !k; ki++) {
          if (kandidat[ki] !== undefined && kandidat[ki] !== null) {
            k = String(kunciObj[String(kandidat[ki])] || '').trim();
          }
        }
        if (!k) {
          var nilaiKunci = Object.keys(kunciObj).map(function(nama) { return String(kunciObj[nama] || '').trim(); });
          k = String(nilaiKunci[idx] || '').trim();
        }
      }
      if (!k && typeof question.kunci_jawaban === 'string') {
        var daftarKunciEdit = question.kunci_jawaban.indexOf(',') !== -1
          ? question.kunci_jawaban.split(',')
          : question.kunci_jawaban.split(/\s*\/\s*/);
        k = String(daftarKunciEdit[idx] || '').trim();
      }
      return { html: op.text || '', kunci: k };
    });
    resetPgkEditor('e', {
      kategori: infoKat.kategoriInfo || infoKat.kategori,
      labelKiri: infoKat.labelKiri || '',
      rows: rowsData.length ? rowsData : null
    });
  }
  if (tipeSoal === 'MENJODOHKAN') {
    resetJodohEditor('e', (question.opsi || []).map(function(op) {
      return {
        text: SRich.stripHtml(op.text || ''), pasangan: SRich.stripHtml(op.pasangan || ''),
        gambar: op.gambar || '', gambarJenis: op.gambarJenis || 'gambar', alt: op.alt || '',
        pasanganGambar: op.pasanganGambar || '', pasanganJenis: op.pasanganJenis || 'gambar',
        pasanganAlt: op.pasanganAlt || ''
      };
    }));
  }
  /* Label kolom Menjodohkan yang tersimpan dikembalikan ke penyunting. */
  var opsiPertamaEdit = (Array.isArray(question.opsi) && question.opsi[0]) || {};
  setNilaiInput_('eJodohLabelKiri', opsiPertamaEdit.labelKiri || '');
  setNilaiInput_('eJodohLabelKanan', opsiPertamaEdit.labelKanan || '');
  document.getElementById('eOpsi').value = optionsToLines(question);
  /* Gambar kunci/rubrik yang tersimpan dikembalikan ke penyunting. */
  KUNCI_GAMBAR_STATE.e = SRich.kunciGambarParse(question.pertanyaan).map(function(item) {
    return { gambar: item.url, alt: item.alt || '' };
  });
  renderKunciGambar_('e');
  /* Gambar opsi (PG / PGK MCMA) yang tersimpan dikembalikan ke penyunting. */
  GAMBAR_OPSI_STATE.e = (question.opsi || []).map(function(op) {
    return op && op.gambar ? { gambar: op.gambar, alt: op.alt || '' } : null;
  });
  renderOpsiGambar_('e');
  document.getElementById('eKunci').value = editableKey(question);
  document.getElementById('eImageLink').value = question.stimulus_gambar || '';
  document.getElementById('eImageFile').value = '';
  document.getElementById('eImageAlt').value = question.stimulus_alt || '';
  document.getElementById('eVideoLink').value = question.stimulus_video || '';
  document.getElementById('eVideoFile').value = '';
  document.getElementById('eVideoAlt').value = question.stimulus_video_alt || '';
  document.getElementById('eAktif').checked = !!question.aktif;
  document.getElementById('eHapusGambar').checked = false;
  document.getElementById('eHapusVideo').checked = false;
  document.getElementById('eMediaStatus').className = 'media-status';
  document.getElementById('eUploadProgress').classList.remove('show');
  updateQuestionFormatHelp('e');
  /* Catatan tipe soal milik soal sebelumnya jangan terbawa. */
  tampilkanPeringatanTipe_('e', null);
  previewEditMedia();
  document.getElementById('editQuestionModal').classList.add('show');
}

function closeEditQuestion() { document.getElementById('editQuestionModal').classList.remove('show'); }

async function saveEditedQuestion() {
  if (ADMIN.operationBusy.editQuestion) return;
  /* Revisi 2026-11-17: hentikan penyimpanan bila jawaban tidak sesuai tipe soal. */
  if (!(await gerbangTipeSoal_('e'))) return;
  var galatStruktur = validateSoalStruct_('e');
  if (galatStruktur) {
    await hasilGagal_('Perubahan Gagal Disimpan', galatStruktur);
    return;
  }
  // REVISI pindah mapel: mapel soal tidak boleh kosong.
  var elMapelWajib = document.getElementById('eMapel');
  if (elMapelWajib && !String(elMapelWajib.value || '').trim()) {
    await hasilInfo_('Mapel Soal Wajib Diisi', 'Kolom Mapel soal tidak boleh kosong. Pilih salah satu mapel milik akun ini.');
    return;
  }
  ADMIN.operationBusy.editQuestion = true;
  setFormBusy('editQuestionForm', true);
  try {
    var payload = await buildQuestionPayload('e');
    var elMapelTujuan = document.getElementById('eMapel');
    var mapelTujuan = elMapelTujuan ? String(elMapelTujuan.value || '').trim() : '';
    var result = await apiWajib_('updateSoal', payload);
    // Kolom label hanya dikosongkan dari form setelah penyimpanan berhasil;
    // label yang sudah tersimpan pada soal tetap dipertahankan saat ditampilkan.
    var labelKiriEdit = document.getElementById('eJodohLabelKiri');
    var labelKananEdit = document.getElementById('eJodohLabelKanan');
    if (labelKiriEdit) labelKiriEdit.value = '';
    if (labelKananEdit) labelKananEdit.value = '';
    closeEditQuestion();
    await segarkanSenyap_([loadQuestions, loadDashboard]);
    // REVISI pindah mapel: pastikan server benar-benar menerapkan mapel baru.
    var tersimpan = (DATA_MENTAH.soal || []).filter(function(x) { return String(x.id_soal) === String(payload.id_soal); })[0];
    var mapelAktual = tersimpan ? String(tersimpan.mapel || '').trim() : mapelTujuan;
    var rincianUbah = [
      { label: 'Nomor soal', nilai: '#' + String(payload.id_soal || '-') },
      { label: 'Mapel', nilai: mapelAktual || '-' },
      { label: 'Tipe soal', nilai: labelTipeSoal_(payload.tipe) },
      { label: 'Kelas sasaran', nilai: labelTingkat_(payload.tingkat) + ' (hanya soal ini)' },
      { label: 'Status', nilai: payload.aktif ? 'Aktif' : 'Nonaktif' }
    ];
    if (EDIT_MAPEL_LAMA_ && mapelTujuan && EDIT_MAPEL_LAMA_.toLowerCase() !== mapelTujuan.toLowerCase()) {
      rincianUbah.splice(2, 0, { label: 'Dipindahkan dari', nilai: EDIT_MAPEL_LAMA_ });
    }
    if (tersimpan && mapelTujuan && mapelAktual.toLowerCase() !== mapelTujuan.toLowerCase()) {
      await hasilInfo_('Mapel Belum Berpindah',
        'Perubahan soal lainnya tersimpan, tetapi mapel soal masih "' + (mapelAktual || '-') +
        '". Server belum menerapkan kolom mapel pada pembaruan soal. ' +
        'Solusi sementara: salin isi soal ini, hapus soal, aktifkan mapel "' + mapelTujuan +
        '" di Pengaturan, lalu buat ulang / import via CSV dengan kolom mapel.',
        rincianUbah);
    } else {
      await hasilSukses_('Perubahan Tersimpan', result.message || 'Perubahan soal berhasil disimpan.', rincianUbah);
    }
  } catch (error) {
    await hasilGagal_('Perubahan Gagal Disimpan', error.message || 'Perubahan soal gagal disimpan.');
  } finally {
    ADMIN.operationBusy.editQuestion = false;
    setFormBusy('editQuestionForm', false);
  }
}

async function deleteQuestion(id) {
  var setuju = await konfirmasi_('Soal #' + id + ' akan dihapus beserta berkas gambar/video-nya di Google Drive. ' +
    'Bila soal sedang dipakai peserta aktif, sistem hanya menonaktifkannya demi menjaga ujian yang berjalan.',
    { judul: 'Hapus Soal', nada: 'danger', teksOk: 'Ya, Hapus Soal' });
  if (!setuju) return;
  try {
    var result = await apiWajib_('hapusSoal', { id_soal: id });
    await segarkanSenyap_([function() { return loadQuestions(true); }, loadDashboard]);
    var rincianHapus = [{ label: 'Nomor soal', nilai: '#' + String(id) }];
    if (result.berkasDihapus && result.berkasDihapus.length) {
      rincianHapus.push({ label: 'Berkas Storage dihapus', nilai: result.berkasDihapus.join(', ') });
    }
    if (result.berkasDilewati && result.berkasDilewati.length) {
      rincianHapus.push({ label: 'Tidak ikut dihapus', nilai: result.berkasDilewati.join('; ') });
    }
    await hasilSukses_('Soal Dihapus', result.message || 'Soal berhasil dihapus.', rincianHapus);
  } catch (error) {
    await hasilGagal_('Soal Gagal Dihapus', error.message || 'Soal gagal dihapus.');
  }
}

function stimulusBadges_(question) {
  var badges = [];
  if (question.stimulus_gambar) badges.push('<span class="badge blue"><i class="fa-regular fa-image"></i> Gambar</span>');
  if (question.stimulus_video) badges.push('<span class="badge blue"><i class="fa-solid fa-film"></i> Video</span>');
  return badges.length ? badges.join(' ') : '<span class="badge gray">-</span>';
}

function optionsToLines(question) {
  return (question.opsi || []).map(function(option) {
    // Menjodohkan disajikan ulang dalam format "pernyataan = jawaban".
    // stripHtml: bila opsi tersimpan sebagai HTML (mis. rumus [data-tex]),
    // ditampilkan sebagai teks LaTeX polos agar bisa disunting ulang.
    if (option.pasangan) return SRich.stripHtml(option.text || '') + ' = ' + SRich.stripHtml(option.pasangan || '');
    /* Revisi 2026-11-23: opsi bergambar dibiarkan KOSONG di kolom Opsi agar
       rapi. Teks "(gambar saja)" yang terlanjur TERSIMPAN oleh versi
       sebelumnya juga dianggap kosong, sehingga tidak muncul lagi di panel. */
    var teksOpsiRapi = SRich.stripHtml(option.text || '').trim();
    if (/^\(?\s*gambar\s+saja\s*\)?[.!]?$/i.test(teksOpsiRapi)) return '';
    return SRich.stripHtml(option.text || '');
  }).join('\n');
}
function readableKey(question) {
  var type = question.tipe;
  if (type === 'PGK_MCMA') {
    var choices = tryJson(question.kunci_jawaban, []);
    return Array.isArray(choices) ? choices.join(', ') : String(question.kunci_jawaban || '-');
  }
  if (type === 'PGK') {
    var object = tryJson(question.kunci_jawaban, {});
    return Object.keys(object).map(function(key) { return object[key]; }).join(' / ');
  }
  if (type === 'MENJODOHKAN') {
    var jodoh = tryJson(question.kunci_jawaban, {});
    var daftar = Array.isArray(question.opsi) ? question.opsi : [];
    if (daftar.length) {
      return daftar.map(function(option, index) {
        return (index + 1) + '. ' + truncate(option.text || '', 30) + ' = ' + (jodoh[option.id] || '-');
      }).join('\n');
    }
    return Object.keys(jodoh).map(function(key) { return key + ' = ' + jodoh[key]; }).join('\n');
  }
  return String(question.kunci_jawaban || '-');
}
function editableKey(question) { return readableKey(question); }
function optionSummary(question) {
  if (!question.opsi || !question.opsi.length) return '-';
  return question.opsi.map(function(option, index) {
    var marker = option.label || option.id || String(index + 1);
    var teks = truncate(SRich.stripHtml(option.text || ''), 45);
    // Menjodohkan menampilkan pasangannya sekaligus agar mudah diperiksa.
    if (option.pasangan) teks += ' = ' + truncate(SRich.stripHtml(option.pasangan), 35);
    return marker + '. ' + teks;
  }).join(' | ');
}

/* =============================== MONITOR =============================== */
var MONITOR_KOSONG_BERUNTUN_ = 0;
async function loadMonitor(terimaKosong) {
  if (!ADMIN.token || ADMIN.refreshBusy.monitor) return;
  ADMIN.refreshBusy.monitor = true;
  try {
    var result = await adminApiBaca_('getSesiAktif', {}, 3);
    if (!guardAdminResult(result)) return;
    if (!Array.isArray(result.data)) throw new Error('Respons monitor tidak lengkap.');
    // Satu respons kosong tidak boleh mengosongkan monitor yang sedang
    // menampilkan peserta. Bila memang semua sesi sudah selesai, respons
    // kosong berikutnya baru diterima.
    if (!terimaKosong && !result.data.length && (DATA_MENTAH.monitor && DATA_MENTAH.monitor.length) && MONITOR_KOSONG_BERUNTUN_ < 1) {
      MONITOR_KOSONG_BERUNTUN_++;
      tampilkanDataTertunda_('Monitor menerima respons kosong sesaat. Data terakhir tetap ditampilkan.');
      return;
    }
    MONITOR_KOSONG_BERUNTUN_ = 0;
    DATA_MENTAH.monitor = result.data;
    terapkanFilterMonitor_();
  } catch (error) {
    if (DATA_MENTAH.monitor && DATA_MENTAH.monitor.length) {
      tampilkanDataTertunda_('Monitor belum dapat diperbarui. Data terakhir tetap ditampilkan.');
    } else {
      setTableMessage('monitorTable', 'Gagal memuat monitor peserta.', 'fa-triangle-exclamation');
    }
  }
  finally { ADMIN.refreshBusy.monitor = false; }
}

/** Menyaring daftar peserta aktif berdasarkan nama, username, atau kelas. */
function terapkanFilterMonitor_() {
  var kueri = kueriFilter_('cariMonitor');
  // REVISI 2 mapel: filter mapel untuk akun yang memegang 2 mapel.
  isiFilterMapel_('filterMonitorMapel', DATA_MENTAH.monitor, function(r) { return r.mapel; });
  var mapel = nilaiFilter_('filterMonitorMapel');
  var rows = saringKata_(DATA_MENTAH.monitor, kueri, function(r) {
    return [r.nama, r.username, r.kelas, r.mapel, r.status].join(' ');
  });
  if (mapel) rows = rows.filter(function(r) { return cocokFilterMapel_(r.mapel, mapel); });
  if (!rows.length && adaFilterAktif_(kueri, mapel)) {
    tampilTidakDitemukan_('monitorTable', kueri, DATA_MENTAH.monitor.length + ' peserta sedang aktif.');
    return;
  }
  renderMonitor(rows);
}

/* ============================================================
 * REVISI 2026-12-01: MEMBEDAKAN PESERTA YANG BENAR-BENAR MENGERJAKAN
 * DARI SESI YANG DITINGGALKAN ("terbengkalai"). Batasnya 5 menit tanpa
 * heartbeat. Sebelumnya keduanya tampil sama, sehingga sesi yang sudah
 * ditinggalkan berhari-hari tetap muncul dan harus didiskualifikasi satu
 * per satu (lalu menumpuk di daftar Pemulihan Peserta Terdiskualifikasi).
 * ============================================================ */
var MONITOR_TERBENGKALAI_MS = 5 * 60 * 1000;

function monitorTerbengkalai_(row) {
  if (!row) return false;
  if (row.online) return false;
  var acuan = row.last_seen;
  if (!acuan) return true;
  var waktu = new Date(acuan).getTime();
  if (!isFinite(waktu)) return true;
  return (Date.now() - waktu) > MONITOR_TERBENGKALAI_MS;
}

function renderMonitor(rows) {
  if (!rows.length) { setTableMessage('monitorTable', 'Tidak Ada Peserta Aktif Saat Ini.', 'fa-user-clock'); return; }
  var html = '<table class="admin-table"><thead><tr><th>Peserta</th><th>Kelas</th><th>Mapel</th><th>Status</th><th>Sisa Waktu</th><th>Pelanggaran / Tab</th><th>Terakhir Aktif</th><th>Aksi</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    var terbengkalai = monitorTerbengkalai_(row);
    var aksi = terbengkalai
      ? '<button class="mini-button" type="button" data-tutup-session="' + escapeAdmin(row.session_id) + '"><i class="fa-solid fa-box-archive"></i> Tutup Sesi</button>'
      : '<button class="mini-button disqualify" type="button" data-dq-session="' + escapeAdmin(row.session_id) + '"><i class="fa-solid fa-ban"></i> Diskualifikasi</button>';
    html += '<tr' + (terbengkalai ? ' style="background:#fffaf0"' : '') + '><td><strong>' + escapeAdmin(row.nama) + '</strong><br><span style="color:#71879c;font-size:11px">' + escapeAdmin(row.username) + '</span></td>' +
      '<td>' + badge(row.kelas, 'blue') + '</td><td>' + escapeAdmin(row.mapel) + '</td>' +
      '<td>' + statusBadge(row.status) + '<br>' + (terbengkalai
        ? badge('Terbengkalai', 'amber')
        : badge(row.online ? 'Terhubung' : 'Tidak respons', row.online ? 'green' : 'red')) + '</td>' +
      '<td><strong>' + formatSeconds(row.remaining_seconds) + '</strong></td>' +
      '<td>' + badge('Total ' + row.jumlah_pelanggaran, row.jumlah_pelanggaran >= 2 ? 'red' : (row.jumlah_pelanggaran ? 'amber' : 'green')) + '<br>' + badge('Tab ' + (row.jumlah_pindah_tab || 0) + '/3', (row.jumlah_pindah_tab || 0) >= 2 ? 'red' : 'blue') + '</td>' +
      '<td>' + escapeAdmin(formatDate(row.last_seen)) + '<br><span style="color:#71879c;font-size:11px">' +
        (terbengkalai ? 'tidak ada heartbeat > 5 menit' : 'aktif') + '</span></td>' +
      '<td>' + aksi + '</td></tr>';
  });
  html += '</tbody></table>';
  document.getElementById('monitorTable').innerHTML = html;
  document.querySelectorAll('[data-dq-session]').forEach(function(button) { button.addEventListener('click', function() { disqualifySession(this.dataset.dqSession); }); });
  document.querySelectorAll('[data-tutup-session]').forEach(function(button) { button.addEventListener('click', function() { tutupSesiMonitor(this.dataset.tutupSession); }); });
}

/**
 * Menutup sesi yang ditinggalkan TANPA mendiskualifikasi.
 * Berbeda dengan Diskualifikasi: peserta tidak diblokir, tidak muncul di daftar
 * Pemulihan, dan bisa mengerjakan ujian itu lagi dari awal. Jawaban lama
 * (yang isinya tidak bermakna karena peserta tidak pernah mengumpulkan) dihapus
 * agar percobaan berikutnya bersih.
 */
async function tutupSesiMonitor(sessionId) {
  var jawab = await tanya_('Sesi ini akan ditutup karena peserta tidak lagi mengerjakan. ' +
    'Peserta TIDAK diblokir dan bisa mengerjakan ujian ini lagi dari awal. ' +
    'Jawaban lama pada sesi ini akan dihapus.',
    { judul: 'Tutup Sesi Terbengkalai', nada: 'warning',
      label: 'Catatan (boleh dikosongkan)', placeholder: 'Contoh: peserta meninggalkan lab',
      teksOk: 'Tutup Sesi' });
  if (jawab === null) return;
  try {
    var result = await apiWajib_('tutupSesiTerbengkalai', {
      sessionId: sessionId,
      alasan: (jawab || '').trim() || 'Peserta tidak melanjutkan ujian (tanpa heartbeat lebih dari 5 menit).'
    });
    await segarkanSenyap_([loadMonitor, loadDashboard, loadResults]);
    await hasilSukses_('Sesi Ditutup', result.message || 'Sesi berhasil ditutup.', [
      { label: 'Peserta', nilai: 'tidak diblokir, boleh mengerjakan ulang' }
    ]);
  } catch (error) {
    await hasilGagal_('Gagal Menutup Sesi', error.message || 'Sesi gagal ditutup.');
  }
}

/* ======================================================================
 * LANGKAH 82 — TUTUP SEMUA SESI TERBENGKALAI (GURU & ADMIN)
 * ----------------------------------------------------------------------
 * Satu klik membersihkan seluruh sesi yang memang sudah ditinggalkan.
 * Penentuannya SAMA dengan label Terbengkalai pada tabel (tanpa heartbeat
 * lebih dari 5 menit), bukan sekadar status AKTIF. Dengan begitu peserta
 * yang masih terhubung atau baru terputus < 5 menit tidak ikut tertutup.
 * Server mengulang pemeriksaan ini setelah baris dikunci.
 * ====================================================================== */
function hitungSesiTerbengkalaiMonitor_() {
  return (DATA_MENTAH.monitor || []).filter(function(row) {
    return monitorTerbengkalai_(row);
  }).length;
}

async function tutupSemuaSesiMonitor() {
  if (!ADMIN.token || ADMIN.operationBusy.tutupSemua) return;
  ADMIN.operationBusy.tutupSemua = true;
  var tombol = document.getElementById('tutupSemuaSesi');
  var labelLama = tombol ? tombol.innerHTML : '';
  if (tombol) {
    tombol.disabled = true;
    tombol.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Memeriksa...';
  }
  try {
    // Ambil keadaan terbaru lebih dulu agar jumlah di dialog sesuai layar.
    await loadMonitor(true);
    var semua = DATA_MENTAH.monitor || [];
    var jumlah = hitungSesiTerbengkalaiMonitor_();
    var dipertahankan = semua.length - jumlah;

    if (!jumlah) {
      await hasilInfo_('Tidak Ada Sesi Terbengkalai',
        'Tidak ada sesi yang melewati batas 5 menit tanpa heartbeat. ' +
        (semua.length
          ? semua.length + ' sesi pada monitor tetap dipertahankan.'
          : 'Monitor saat ini tidak menampilkan sesi aktif.') +
        ' Peserta yang masih terhubung atau baru terputus kurang dari 5 menit tidak ditutup.');
      return;
    }

    var jawab = await tanya_(
      jumlah + ' sesi terbengkalai akan ditutup sekaligus. ' +
      (dipertahankan > 0
        ? dipertahankan + ' sesi lain tetap dipertahankan karena masih terhubung atau belum melewati batas 5 menit. '
        : '') +
      'Peserta pada sesi yang ditutup TIDAK diblokir dan bisa mengerjakan ujian lagi. ' +
      'Jawaban lama pada sesi tersebut akan dihapus agar percobaan berikutnya bersih.',
      {
        judul: 'Tutup Semua Sesi',
        nada: 'warning',
        label: 'Catatan (boleh dikosongkan)',
        placeholder: 'Contoh: bersih-bersih setelah ujian',
        teksOk: 'Tutup ' + jumlah + ' Sesi'
      }
    );
    if (jawab === null) return;

    if (tombol) tombol.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Menutup...';
    var result = await apiWajib_('tutupSemuaSesiTerbengkalai', {
      alasan: (jawab || '').trim() || 'Sesi terbengkalai ditutup massal dari Monitor Peserta.'
    }, 120000);

    // Terima respons kosong: setelah pembersihan memang mungkin tidak ada sesi.
    await segarkanSenyap_([
      function() { return loadMonitor(true); },
      loadDashboard,
      loadResults
    ]);

    var rincian = [
      { label: 'Sesi ditutup', nilai: String(result.ditutup || 0) },
      { label: 'Jawaban lama dihapus', nilai: String(result.jawabanDihapus || 0) },
      { label: 'Masih tampil di Monitor', nilai: String(result.sisaMonitor || 0) },
      { label: 'Sedang terhubung', nilai: String(result.masihTerhubung || 0) }
    ];
    if (result.contohNama && result.contohNama.length) {
      rincian.push({ label: 'Contoh peserta', nilai: result.contohNama.join(', ') });
    }
    await hasilSukses_('Tutup Semua Sesi Selesai',
      result.message || 'Pembersihan sesi terbengkalai selesai.', rincian);
  } catch (error) {
    await hasilGagal_('Gagal Menutup Semua Sesi',
      (error && error.message) || 'Sesi gagal ditutup. Periksa koneksi lalu coba lagi.');
  } finally {
    ADMIN.operationBusy.tutupSemua = false;
    if (tombol) {
      tombol.disabled = false;
      tombol.innerHTML = labelLama;
    }
  }
}

async function disqualifySession(sessionId) {
  var reason = await tanya_('Peserta akan dikeluarkan dari ujian dan tidak dapat melanjutkan.',
    { judul: 'Diskualifikasi Peserta', nada: 'danger', label: 'Alasan diskualifikasi',
      placeholder: 'Contoh: terbukti membuka aplikasi lain', teksOk: 'Diskualifikasi' });
  if (reason === null) return;
  if (!reason.trim()) {
    await hasilInfo_('Alasan Wajib Diisi', 'Alasan diskualifikasi wajib diisi agar tercatat pada log audit. Silakan ulangi.');
    return;
  }
  try {
    var result = await apiWajib_('diskualifikasiPeserta', { sessionId: sessionId, alasan: reason });
    await segarkanSenyap_([loadMonitor, loadDashboard, loadViolations]);
    await hasilSukses_('Peserta Didiskualifikasi', result.message || 'Peserta telah dikeluarkan dari ujian.', [
      { label: 'Alasan', nilai: reason.trim() },
      { label: 'Tindak lanjut', nilai: 'Dapat dipulihkan di menu Pelanggaran' }
    ]);
  } catch (error) {
    await hasilGagal_('Diskualifikasi Gagal', error.message || 'Diskualifikasi gagal diproses.');
  }
}

/* ============================= PELANGGARAN ============================= */
async function loadViolations() {
  if (!ADMIN.token || ADMIN.refreshBusy.violations) return;
  ADMIN.refreshBusy.violations = true;
  try {
    var result = await adminApi('getPelanggaran', {});
    if (!guardAdminResult(result)) return;
    DATA_MENTAH.pelanggaran = result.data || [];
    terapkanFilterPelanggaran_();
  } catch (error) { setTableMessage('violationTable', 'Gagal memuat data pelanggaran.', 'fa-triangle-exclamation'); }
  finally { ADMIN.refreshBusy.violations = false; }
}

/** Menyaring log pelanggaran berdasarkan peserta, kelas, atau jenis. */
function terapkanFilterPelanggaran_() {
  var kueri = kueriFilter_('cariPelanggaran');
  var rows = saringKata_(DATA_MENTAH.pelanggaran, kueri, function(r) {
    return [r.nama, r.username, r.kelas, r.jenis_label, r.detail, r.tindakan].join(' ');
  });
  if (!rows.length && kueri) {
    tampilTidakDitemukan_('violationTable', kueri, DATA_MENTAH.pelanggaran.length + ' pelanggaran tercatat.');
    return;
  }
  renderViolationTable(rows);
}

/** Badge jenis pelanggaran; indikasi AI disorot khusus untuk pengawas. */
function badgeJenisPelanggaran_(row) {
  var jenis = String(row.jenis || '');
  var label = String(row.jenis_label || jenis.replace(/_/g, ' ') || '-');
  if (/indikasi_ai|indikasi ai/i.test(jenis + label)) {
    return '<span class="badge red"><i class="fa-solid fa-robot"></i> INDIKASI AI</span> ' + escapeAdmin(label);
  }
  return escapeAdmin(label);
}

/* REVISI rata tengah: sel deskripsi rata kiri-kanan bila panjang (>80 karakter),
   rata tengah bila singkat. */
function selDeskripsiTengah_(teks) {
  var isi = (teks === null || teks === undefined || teks === '') ? '-' : String(teks);
  var kelas = isi.length > 80 ? ' class="sel-justify"' : '';
  return '<td' + kelas + '><div class="cell-wrap">' + escapeAdmin(isi) + '</div></td>';
}

function renderViolationTable(rows) {
  if (!rows.length) { setTableMessage('violationTable', 'Belum ada pelanggaran tercatat.', 'fa-shield-heart'); return; }
  var html = '<table class="admin-table"><thead><tr><th>Waktu</th><th>Peserta</th><th>Kelas</th><th>Jenis Pelanggaran</th><th>Detail</th><th>Ke-</th><th>Tindakan</th><th>Email</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    html += '<tr><td>' + escapeAdmin(formatDate(row.timestamp)) + '</td><td><strong>' + escapeAdmin(row.nama) + '</strong><br><span style="font-size:11px;color:#71879c">' + escapeAdmin(row.username) + '</span></td>' +
      '<td>' + badge(row.kelas, 'blue') + '</td><td><div class="cell-wrap">' + badgeJenisPelanggaran_(row) + '</div></td>' + selDeskripsiTengah_(row.detail) + '' +
      '<td>' + badge(String(row.jumlah), row.jumlah >= 3 ? 'red' : 'amber') + '</td><td>' + statusBadge(row.tindakan) + '</td><td><div class="cell-wrap">' + escapeAdmin(row.email_status || '-') + '</div></td></tr>';
  });
  html += '</tbody></table>';
  document.getElementById('violationTable').innerHTML = html;
}

/* ====================== PEMULIHAN DISKUALIFIKASI ====================== */
async function loadDisqualified() {
  if (!ADMIN.token) return;
  try {
    var result = await adminApi('getDaftarDiskualifikasi', {});
    if (!guardAdminResult(result)) return;
    renderDisqualifiedTable(result.data || []);
  } catch (error) {
    setTableMessage('diskualifikasiTable', 'Gagal memuat data diskualifikasi.', 'fa-triangle-exclamation');
  }
}

function renderDisqualifiedTable(rows) {
  if (!rows.length) {
    setTableMessage('diskualifikasiTable', 'Tidak ada peserta yang terdiskualifikasi.', 'fa-shield-heart');
    return;
  }
  var html = '<table class="admin-table"><thead><tr><th>Waktu</th><th>Peserta</th><th>Kelas</th><th>Alasan</th><th>Status</th><th>Tindakan</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    var tombol = row.aktif ?
      '<button class="mini-button restore" type="button" data-restore="' + escapeAdmin(row.identityKey) +
        '" data-nama="' + escapeAdmin(row.nama) + '"><i class="fa-solid fa-unlock"></i> Pulihkan</button>' :
      '<span style="font-size:11px;color:#71879c">Sudah dipulihkan</span>';
    html += '<tr><td>' + escapeAdmin(formatDate(row.timestamp)) + '</td>' +
      '<td><strong>' + escapeAdmin(row.nama) + '</strong><br><span style="font-size:11px;color:#71879c">' +
      escapeAdmin(row.username) + '</span></td>' +
      '<td>' + badge(row.kelas, 'blue') + '</td>' +
      '' + selDeskripsiTengah_(row.alasan) + '' +
      '<td>' + badge(row.aktif ? 'DIBLOKIR' : 'AKTIF KEMBALI', row.aktif ? 'red' : 'green') + '</td>' +
      '<td>' + tombol + '</td></tr>';
  });
  html += '</tbody></table>';
  document.getElementById('diskualifikasiTable').innerHTML = html;
  document.querySelectorAll('[data-restore]').forEach(function(button) {
    button.addEventListener('click', function() {
      pulihkanPeserta(this.dataset.restore, this.dataset.nama || 'Peserta');
    });
  });
}

function modePemulihanTerpilih_() {
  var pilih = document.getElementById('modePemulihan');
  return pilih && pilih.value === 'lanjut' ? 'lanjut' : 'ulang';
}

async function pulihkanPeserta(identityKey, nama) {
  var mode = modePemulihanTerpilih_();
  var penjelasan = mode === 'lanjut' ?
    'Peserta melanjutkan sesi lama beserta jawaban dan sisa waktunya.' :
    'Sesi lama dibatalkan. Peserta mengulang ujian dari awal dengan waktu penuh.';
  var alasan = await tanya_(nama + ' akan dapat login dan mengikuti ujian kembali. ' + penjelasan,
    { judul: 'Pulihkan Peserta', nada: 'warn', label: 'Alasan pemulihan',
      placeholder: 'Contoh: kendala jaringan, sudah diklarifikasi pengawas', teksOk: 'Pulihkan' });
  if (alasan === null) return;
  try {
    var result = await apiWajib_('pulihkanDiskualifikasi',
      { identityKey: identityKey, mode: mode, alasan: alasan });
    await segarkanSenyap_([loadDisqualified, loadMonitor]);
    await hasilSukses_('Peserta Dipulihkan', result.message || 'Peserta dapat mengikuti ujian kembali.', [
      { label: 'Peserta', nilai: nama },
      { label: 'Mode', nilai: mode === 'lanjut' ? 'Lanjutkan sesi lama' : 'Ulang dari awal' },
      { label: 'Alasan', nilai: (alasan || '-').trim() || '-' }
    ]);
  } catch (error) {
    await hasilGagal_('Pemulihan Gagal', error.message || 'Pemulihan peserta gagal diproses.');
  }
}

/** Hapus SEMUA catatan diskualifikasi sekaligus (daftar + blokir bersih). */
async function resetDataDiskualifikasi() {
  var setuju = await konfirmasi_(
    'SEMUA catatan diskualifikasi akan dihapus permanen (daftar + blokir). ' +
    'Sesi peserta yang masih terblokir dikembalikan ke JEDA dengan waktu penuh. ' +
    'Tindakan ini TIDAK bisa dibatalkan.',
    { judul: 'Reset Data Diskualifikasi', nada: 'danger', teksOk: 'Ya, Reset Data' });
  if (!setuju) return;
  try {
    var result = await apiWajib_('resetDataDiskualifikasi', {});
    await segarkanSenyap_([loadDisqualified, loadMonitor]);
    await hasilSukses_('Reset Data Selesai', result.message || 'Data diskualifikasi berhasil di-reset.', [
      { label: 'Catatan dihapus', nilai: String(result.jumlahCatatan !== undefined ? result.jumlahCatatan : '-') },
      { label: 'Sesi dikembalikan', nilai: String(result.jumlahSesi !== undefined ? result.jumlahSesi : '-') }
    ]);
  } catch (error) {
    await hasilGagal_('Reset Data Gagal', error.message || 'Reset data diskualifikasi gagal diproses.');
  }
}

async function pulihkanSemuaPeserta() {
  var mode = modePemulihanTerpilih_();
  var setuju = await konfirmasi_('Semua peserta yang terdiskualifikasi akan dapat login kembali dengan mode ' +
    (mode === 'lanjut' ? 'lanjutkan sesi' : 'ulang dari awal') + '.',
    { judul: 'Pulihkan Semua Peserta', nada: 'danger', teksOk: 'Pulihkan Semua' });
  if (!setuju) return;
  try {
    var result = await apiWajib_('pulihkanSemuaDiskualifikasi', { mode: mode });
    await segarkanSenyap_([loadDisqualified, loadMonitor]);
    await hasilSukses_('Pemulihan Massal Selesai', result.message || 'Seluruh peserta terdiskualifikasi telah dipulihkan.', [
      { label: 'Mode', nilai: mode === 'lanjut' ? 'Lanjutkan sesi lama' : 'Ulang dari awal' },
      { label: 'Peserta dipulihkan', nilai: String(result.jumlah !== undefined ? result.jumlah : '-') }
    ]);
  } catch (error) {
    await hasilGagal_('Pemulihan Massal Gagal', error.message || 'Pemulihan massal gagal diproses.');
  }
}

/* ================================ HASIL ================================ */
async function loadResults() {
  if (!ADMIN.token || ADMIN.refreshBusy.results) return;
  ADMIN.refreshBusy.results = true;
  try {
    var result = await adminApi('getHasilUjian', { kelas: document.getElementById('filterHasilKelas').value.trim() });
    if (!guardAdminResult(result)) return;
    DATA_MENTAH.hasil = result.data || [];
    terapkanFilterHasil_();
  } catch (error) { setTableMessage('resultTable', 'Gagal memuat hasil ujian.', 'fa-triangle-exclamation'); }
  finally { ADMIN.refreshBusy.results = false; }
}

/** Menyaring hasil ujian berdasarkan nama atau username peserta. */
function terapkanFilterHasil_() {
  var kueri = kueriFilter_('cariHasil');
  var kelas = kueriFilter_('filterHasilKelas');
  // REVISI 2 mapel: filter mapel untuk akun yang memegang 2 mapel.
  isiFilterMapel_('filterHasilMapel', DATA_MENTAH.hasil, function(r) { return r.mapel; });
  var mapel = nilaiFilter_('filterHasilMapel');
  var rows = saringKata_(DATA_MENTAH.hasil, kueri, function(r) {
    return [r.nama, r.username, r.kelas, r.mapel, r.status_kelulusan].join(' ');
  });
  if (mapel) rows = rows.filter(function(r) { return cocokFilterMapel_(r.mapel, mapel); });
  if (!rows.length && adaFilterAktif_(kueri, kelas, mapel)) {
    tampilTidakDitemukan_('resultTable', kueri || kelas, DATA_MENTAH.hasil.length + ' hasil termuat untuk filter kelas saat ini.');
    return;
  }
  renderResultTable(rows);
}

function renderResultTable(rows) {
  if (!rows.length) { setTableMessage('resultTable', 'Belum ada hasil ujian sesuai filter.', 'fa-inbox'); return; }
  var html = '<table class="admin-table"><thead><tr><th>Peserta</th><th>Kelas</th><th>Kehadiran</th><th>Mapel</th><th>Status</th><th>Skor</th><th>KKM</th><th>Ketuntasan</th><th>Benar/Salah</th><th>Uraian</th><th>Pelanggaran</th><th>Selesai</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    html += '<tr><td><strong>' + escapeAdmin(row.nama) + '</strong><br><span style="font-size:11px;color:#71879c">' + escapeAdmin(row.username) + '</span></td><td>' + badge(row.kelas, 'blue') + '</td>' +
      '<td>' + lencanaKehadiran_(row.kehadiran) + '</td>' +
      '<td>' + escapeAdmin(row.mapel) + '</td><td>' + statusBadge(row.status) + '</td><td><strong>' + numberDisplay(row.persen) + '%</strong><br><span style="font-size:11px;color:#71879c">' + numberDisplay(row.total_nilai) + '/' + numberDisplay(row.total_poin) + '</span></td>' +
      '<td>' + numberDisplay(row.kkm || 75) + '</td><td>' + kelulusanBadge_(row.status_kelulusan) + '</td>' +
      '<td>' + numberDisplay(row.benar) + ' / ' + numberDisplay(row.salah) + '</td><td>' + badge(String(row.belum_dinilai), row.belum_dinilai ? 'amber' : 'gray') + '</td><td>' + badge(String(row.jumlah_pelanggaran), row.jumlah_pelanggaran >= 3 ? 'red' : (row.jumlah_pelanggaran ? 'amber' : 'green')) + '</td>' +
      '<td>' + escapeAdmin(formatDate(row.finished_at)) + '</td></tr>';
  });
  html += '</tbody></table>';
  document.getElementById('resultTable').innerHTML = html;
}

function kelulusanBadge_(status) {
  var value = String(status || '').toUpperCase();
  if (value === 'TUNTAS') return badge('TUNTAS', 'green');
  if (value === 'REMEDIAL') return badge('REMEDIAL', 'red');
  return badge('MENUNGGU NILAI', 'amber');
}

/* =============================== URAIAN =============================== */
async function loadEssays() {
  if (!ADMIN.token || ADMIN.refreshBusy.essays) return;
  ADMIN.refreshBusy.essays = true;
  try {
    var result = await adminApi('getJawabanUraian', {
      kelas: document.getElementById('filterUraianKelas').value.trim(),
      hanyaPending: document.getElementById('filterUraianPending').checked
    });
    if (!guardAdminResult(result)) return;
    DATA_MENTAH.uraian = result.data || [];
    terapkanFilterUraian_();
  } catch (error) {
    setTableMessage('essayTable', 'Gagal memuat jawaban uraian.', 'fa-triangle-exclamation');
  } finally {
    ADMIN.refreshBusy.essays = false;
  }
}

/* ==================================================================
 * NILAI URAIAN — DRAFT KETIKAN ADMIN
 *
 * Tabel Nilai Uraian disegarkan otomatis setiap 10 detik. Sebelumnya
 * renderEssayTable() menulis ulang innerHTML tabel, sehingga angka yang
 * sedang diketik admin lenyap dan kembali ke nilai tersimpan di server
 * (0 bila belum dinilai) — bahkan sebelum tombol Simpan ditekan.
 * Ketikan kini disimpan sebagai draft per jawaban dan dipulihkan setiap
 * kali tabel digambar ulang. Penyegaran otomatis 10 detik juga dilewati
 * selama masih ada nilai yang belum disimpan.
 * ================================================================== */

/** Kunci unik satu baris jawaban uraian. */
function kunciBarisUraian_(sessionId, idSoal) {
  return String(sessionId === undefined || sessionId === null ? '' : sessionId) +
    '#' + String(idSoal === undefined || idSoal === null ? '' : idSoal);
}

/** Benar bila ada kolom nilai yang sedang diketik atau belum disimpan. */
function adaNilaiUraianDiedit_() {
  var aktif = document.activeElement;
  if (aktif && aktif.classList && aktif.classList.contains('essay-score')) return true;
  return Object.keys(ADMIN.essayDrafts || {}).length > 0;
}

/** Memasang kembali ketikan admin setelah tabel digambar ulang. */
function pulihkanDraftUraian_() {
  var draft = ADMIN.essayDrafts || {};
  if (!Object.keys(draft).length) return;
  document.querySelectorAll('#essayTable tbody tr').forEach(function(tr) {
    var tombol = tr.querySelector('[data-grade-session]');
    var input = tr.querySelector('.essay-score');
    if (!tombol || !input) return;
    var kunci = kunciBarisUraian_(tombol.dataset.gradeSession, tombol.dataset.gradeQuestion);
    if (!(kunci in draft)) return;
    input.value = draft[kunci];
    tr.classList.add('essay-row-draft');
    var penanda = tr.querySelector('.essay-draft-flag');
    if (penanda) penanda.style.display = 'inline';
  });
}

/** Membuang draft satu jawaban setelah nilainya tersimpan di server. */
function hapusDraftUraian_(sessionId, idSoal) {
  delete ADMIN.essayDrafts[kunciBarisUraian_(sessionId, idSoal)];
}

/** Menyaring jawaban uraian berdasarkan nama atau username peserta. */
function terapkanFilterUraian_() {
  var kueri = kueriFilter_('cariUraian');
  var kelas = kueriFilter_('filterUraianKelas');
  var rows = saringKata_(DATA_MENTAH.uraian, kueri, function(r) {
    return [r.nama, r.username, r.kelas, r.pertanyaan].join(' ');
  });
  if (!rows.length && adaFilterAktif_(kueri, kelas)) {
    tampilTidakDitemukan_('essayTable', kueri || kelas, DATA_MENTAH.uraian.length + ' jawaban uraian termuat untuk filter saat ini.');
    return;
  }
  renderEssayTable(rows);
}

function renderEssayTable(rows) {
  if (!rows.length) {
    setTableMessage('essayTable', 'Tidak ada jawaban uraian sesuai filter.', 'fa-pen-ruler');
    return;
  }
  var html = '<table class="admin-table"><thead><tr><th>Peserta</th><th>Soal / Rubrik</th><th>Jawaban</th><th>Status</th><th>Nilai</th><th>Aksi</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    // Nilai yang belum diisi (null/undefined/kosong) harus tampil KOSONG.
    // Sebelumnya Number(null) menghasilkan 0 sehingga kolom nilai seolah
    // sudah berisi 0 padahal jawabannya belum dinilai.
    var nilaiTersimpan = row.nilai;
    var numericScore = (nilaiTersimpan === null || nilaiTersimpan === undefined ||
      String(nilaiTersimpan).trim() === '')
      ? ''
      : (isFinite(Number(nilaiTersimpan)) ? Number(nilaiTersimpan) : '');
    html += '<tr><td><strong>' + escapeAdmin(row.nama) + '</strong><br>' + badge(row.kelas, 'blue') + '<br><span style="font-size:11px;color:#71879c">' + escapeAdmin(row.username) + '</span></td>' +
      '<td><div class="essay-question"><strong>Soal #' + escapeAdmin(row.id_soal) + '</strong><br>' + escapeAdmin(SRich.stripHtml(row.pertanyaan)) + '</div><div class="essay-rubric"><strong>Rubrik:</strong><br>' + escapeAdmin(row.rubrik || '-') +
        '<div class="tabel-kunci-gambar">' + SRich.lampiranKunciHtml_(row.pertanyaan) + '</div></div></td>' +
      '<td><div class="essay-answer">' + escapeAdmin(row.jawaban || '-') + '</div></td><td>' + statusBadge(row.status) + '</td>' +
      '<td><input class="admin-input essay-score" type="number" min="0" max="' + escapeAdmin(row.poin_maksimal) + '" step="0.01" value="' + escapeAdmin(numericScore) + '" inputmode="decimal" autocomplete="off" aria-label="Nilai uraian maksimal ' + escapeAdmin(row.poin_maksimal) + '"><br><small>Maks. ' + escapeAdmin(row.poin_maksimal) + '</small> <small class="essay-draft-flag" style="display:none;color:#b45309;font-weight:700">belum disimpan</small></td>' +
      '<td><button class="mini-button edit" type="button" data-grade-session="' + escapeAdmin(row.session_id) + '" data-grade-question="' + escapeAdmin(row.id_soal) + '"><i class="fa-solid fa-floppy-disk"></i> Simpan</button></td></tr>';
  });
  html += '</tbody></table>';
  document.getElementById('essayTable').innerHTML = html;
  document.querySelectorAll('[data-grade-session]').forEach(function(button) {
    button.addEventListener('click', function() { saveEssayScore(this); });
  });
  // Rekam setiap ketikan sebagai draft, lalu pasang kembali draft yang ada.
  document.querySelectorAll('#essayTable .essay-score').forEach(function(input) {
    input.addEventListener('input', function() {
      var baris = input.closest('tr');
      var tombol = baris ? baris.querySelector('[data-grade-session]') : null;
      if (!tombol) return;
      var kunci = kunciBarisUraian_(tombol.dataset.gradeSession, tombol.dataset.gradeQuestion);
      if (String(input.value).trim() === '') delete ADMIN.essayDrafts[kunci];
      else ADMIN.essayDrafts[kunci] = String(input.value);
      baris.classList.add('essay-row-draft');
      var penanda = baris.querySelector('.essay-draft-flag');
      if (penanda) penanda.style.display = 'inline';
    });
  });
  pulihkanDraftUraian_();
}

async function saveEssayScore(button) {
  if (button.disabled) return;
  var input = button.closest('tr').querySelector('.essay-score');
  var score = Number(input.value);
  var max = Number(input.max);
  if (input.value === '' || !isFinite(score) || score < 0 || score > max) {
    await hasilInfo_('Nilai Tidak Valid',
      'Nilai uraian harus berupa angka antara 0 sampai ' + max + '. Perbaiki isian lalu simpan kembali.');
    input.focus();
    return;
  }
  button.disabled = true;
  try {
    var result = await adminApi('nilaiJawabanUraian', {
      sessionId: button.dataset.gradeSession,
      idSoal: button.dataset.gradeQuestion,
      nilai: score
    });
    if (!guardAdminResult(result)) return;
    hapusDraftUraian_(button.dataset.gradeSession, button.dataset.gradeQuestion);
    showToast(result.message || 'Nilai tersimpan.', 'success');
    await segarkanSenyap_([loadEssays, loadResults, loadRecap, loadDashboard]);
  } catch (error) {
    showToast('Nilai uraian gagal disimpan.', 'error');
  } finally {
    button.disabled = false;
  }
}

/* ================================ REKAP ================================ */
async function loadRecap() {
  if (!ADMIN.token || ADMIN.refreshBusy.recap) return;
  ADMIN.refreshBusy.recap = true;
  try {
    var result = await adminApi('getRekapKelas', {});
    if (!guardAdminResult(result)) return;
    DATA_MENTAH.rekap = result.data || [];
    terapkanFilterRekap_();
  } catch (error) { document.getElementById('recapList').innerHTML = '<div class="empty-state"><i class="fa-solid fa-triangle-exclamation"></i> Gagal memuat rekap kelas.</div>'; }
  finally { ADMIN.refreshBusy.recap = false; }
}

/** Menyaring rekap per kelas berdasarkan nama kelas. */
function terapkanFilterRekap_() {
  var kueri = kueriFilter_('cariRekap');
  var groups = saringKata_(DATA_MENTAH.rekap, kueri, function(g) { return String(g.kelas || ''); });
  if (!groups.length && kueri) {
    tampilTidakDitemukan_('recapList', kueri, DATA_MENTAH.rekap.length + ' kelas memiliki rekap hasil.');
    return;
  }
  renderRecap(groups);
}

function renderRecap(groups) {
  if (!groups.length) { document.getElementById('recapList').innerHTML = '<div class="empty-state"><i class="fa-solid fa-chart-pie"></i> Belum ada hasil ujian selesai untuk direkap.</div>'; return; }
  var html = '';
  groups.forEach(function(group) {
    html += '<section class="class-recap"><header class="class-recap-head"><div><h3>Kelas ' + escapeAdmin(group.kelas) + '</h3><p>' + group.jumlahPeserta + ' peserta · Rata-rata ' + numberDisplay(group.rataRata) + '%</p></div><button class="admin-danger" type="button" data-reset-class="' + escapeAdmin(group.kelas) + '"><i class="fa-solid fa-rotate-left"></i> Reset Kelas</button></header>' +
      '<div class="table-scroll"><table class="admin-table"><thead><tr><th>No</th><th>Nama</th><th>Kehadiran</th><th>Nilai</th><th>Benar/Salah</th><th>Uraian</th><th>Persentase</th><th>Selesai</th></tr></thead><tbody>';
    group.peserta.forEach(function(student, index) {
      var pct = Math.max(0, Math.min(100, Number(student.persen || 0)));
      html += '<tr><td>' + (index + 1) + '</td><td><strong>' + escapeAdmin(student.nama) + '</strong></td><td>' + lencanaKehadiran_(student.kehadiran) + '</td><td>' + numberDisplay(student.nilai) + '/' + numberDisplay(student.total_poin) + '</td><td>' + numberDisplay(student.benar) + '/' + numberDisplay(student.salah) + '</td><td>' + numberDisplay(student.belum_dinilai) + '</td>' +
        '<td><div style="display:flex;align-items:center;gap:8px"><div class="progress-bar"><b style="width:' + pct + '%"></b></div><strong>' + numberDisplay(pct) + '%</strong></div></td><td>' + escapeAdmin(formatDate(student.finished_at)) + '</td></tr>';
    });
    html += '</tbody></table></div></section>';
  });
  document.getElementById('recapList').innerHTML = html;
  document.querySelectorAll('[data-reset-class]').forEach(function(button) { button.addEventListener('click', function() { resetClassData(this.dataset.resetClass); }); });
}

async function resetClassData(kelas) {
  var confirmation = await tanya_('Sesi, jawaban, hasil, pelanggaran, dan blokir diskualifikasi kelas ' + kelas + ' akan dihapus permanen. Bank soal tidak terpengaruh.',
    { judul: 'Reset Data Kelas', nada: 'danger', label: 'Ketik persis untuk memastikan',
      placeholder: 'RESET ' + kelas.toUpperCase(),
      hint: 'Ketik: RESET ' + kelas.toUpperCase(), teksOk: 'Reset Kelas' });
  if (confirmation === null) return;
  try {
    var result = await apiWajib_('resetKelas', { kelas: kelas, konfirmasi: confirmation });
    await segarkanSenyap_([loadRecap, loadResults, loadMonitor, loadViolations, loadDashboard]);
    await hasilSukses_('Data Kelas Direset', result.message || 'Data kelas berhasil dihapus.', [
      { label: 'Kelas', nilai: kelas },
      { label: 'Bank soal', nilai: 'Tidak terpengaruh' }
    ]);
  } catch (error) {
    await hasilGagal_('Reset Kelas Gagal', error.message || 'Reset kelas gagal.');
  }
}

/* =========================== HAPUS HISTORY =========================== */
async function clearViolationHistory() {
  // Dijalankan langsung tanpa konfirmasi ketik. Frasa konfirmasi tetap dikirim
  // otomatis karena server masih mensyaratkannya sebagai pengaman API.
  var confirmation = 'HAPUS PELANGGARAN';
  var button = document.getElementById('clearViolationHistory');
  button.disabled = true;
  try {
    var result = await apiWajib_('hapusHistoryPelanggaran', { konfirmasi: confirmation });
    await segarkanSenyap_([loadViolations, loadDashboard]);
    await hasilSukses_('History Pelanggaran Dihapus',
      result.message || 'Seluruh log pelanggaran telah dihapus permanen.', [
        { label: 'Data terhapus', nilai: 'Log pelanggaran' },
        { label: 'Hasil ujian', nilai: 'Tidak terpengaruh' }
      ]);
  } catch (error) {
    await hasilGagal_('Gagal Menghapus History', error.message || 'History pelanggaran gagal dihapus.');
  } finally {
    button.disabled = false;
  }
}

async function clearEssayHistory() {
  var confirmation = 'RESET NILAI URAIAN';
  var button = document.getElementById('clearEssayHistory');
  button.disabled = true;
  try {
    var result = await apiWajib_('hapusHistoryUraian', { konfirmasi: confirmation });
    await segarkanSenyap_([loadEssays, loadResults, loadRecap, loadDashboard]);
    await hasilSukses_('Nilai Uraian Direset',
      result.message || 'Seluruh nilai uraian dikembalikan menjadi belum dinilai.', [
        { label: 'Status baru', nilai: 'Menunggu penilaian' },
        { label: 'Jawaban peserta', nilai: 'Tetap tersimpan' }
      ]);
  } catch (error) {
    await hasilGagal_('Reset Nilai Gagal', error.message || 'History nilai uraian gagal direset.');
  } finally {
    button.disabled = false;
  }
}

async function clearRecapHistory() {
  var confirmation = 'HAPUS REKAP';
  var button = document.getElementById('clearRecapHistory');
  button.disabled = true;
  try {
    var result = await apiWajib_('hapusHistoryRekap', { konfirmasi: confirmation });
    await segarkanSenyap_([loadRecap, loadResults, loadEssays, loadMonitor, loadDashboard]);
    await hasilSukses_('Rekap Dihapus', result.message || 'Seluruh sesi, jawaban, dan hasil ujian telah dihapus.', [
      { label: 'Data terhapus', nilai: 'Sesi, jawaban, hasil' },
      { label: 'Bank soal & peserta', nilai: 'Tidak terpengaruh' }
    ]);
  } catch (error) {
    await hasilGagal_('Gagal Menghapus Rekap', error.message || 'History rekap gagal dihapus.');
  } finally {
    button.disabled = false;
  }
}

/* ============================= PENGATURAN ============================= */
async function loadSettings() {
  if (!ADMIN.token || ADMIN.refreshBusy.settings) return;
  ADMIN.refreshBusy.settings = true;
  try {
    var result = await adminApiBaca_('getPengaturanAdmin', {}, 2);
    if (!guardAdminResult(result)) return;
    applySettingsData(result.data);
    applyBrandingData_(result.branding);
    if (result.data && result.data.loginBackground) applyBackgroundData_(result.data.loginBackground);
  } catch (error) { showToast('Pengaturan gagal dimuat.', 'error'); }
  finally { ADMIN.refreshBusy.settings = false; }
}

async function saveSettings() {
  if (ADMIN.operationBusy.settings) return;
  // REVISI 2 mapel: mapel aktif dibaca dari dropdown (+ kotak manual).
  var mapelLama = String((ADMIN.settings && ADMIN.settings.mapel) || '').trim();
  var mapelBaruAwal = mapelAktifTerpilih_();
  if (!mapelBaruAwal) {
    await hasilInfo_('Mapel Belum Dipilih',
      kunciMapelGuru_() ? 'Mapel akun Anda belum ditetapkan admin. Hubungi admin.' :
      'Pilih mapel yang diujikan pada dropdown, atau pilih "+ Mapel lain" lalu ketik namanya.');
    return;
  }
  if (mapelBaruAwal.length > 150) {
    await hasilInfo_('Nama Mapel Terlalu Panjang', 'Nama mapel maksimal 150 karakter.');
    return;
  }
  if (mapelLama && mapelBaruAwal.toLowerCase() !== mapelLama.toLowerCase()) {
    var ganti = await konfirmasi_(
      'Mapel aktif akan diganti dari "' + mapelLama + '" ke "' + mapelBaruAwal + '". ' +
      'Peserta yang login berikutnya akan mengerjakan "' + mapelBaruAwal + '". ' +
      'Bank soal "' + mapelLama + '" tetap tersimpan dan tidak terhapus. ' +
      'Pastikan tidak ada peserta yang sedang mengerjakan mapel lama sebelum berganti.',
      { judul: 'Ganti Mapel Aktif', nada: 'warn', teksOk: 'Ya, Ganti Mapel' });
    if (!ganti) return;
  }
  ADMIN.operationBusy.settings = true;
  setFormBusy('settingsForm', true);
  try {
    var result = await adminApi('updatePengaturanUjian', {
      mapel: mapelBaruAwal,
      jenisUjian: nilaiInput_('sJenisUjian'),
      semester: nilaiInput_('sSemester'),
      tahunAjaran: nilaiInput_('sTahunAjaran'),
      ujianAktif: (document.getElementById('sUjianAktif') || {}).checked === true,
      durasiMenit: document.getElementById('sDurasi').value,
      emailPemilik: document.getElementById('sEmail').value,
      batasTimerMerahMenit: document.getElementById('sTimerMerah').value,
      usernamePeserta: document.getElementById('sUserPeserta').value,
      passwordPesertaBaru: document.getElementById('sPassPeserta').value,
      namaGuruMapel: document.getElementById('sGuruMapel').value,
      // Backend menyimpan KKM guru dari field `kkm`; `kkmDefault` hanya
      // untuk pengaturan global admin. Kirim keduanya agar kompatibel.
      kkm: document.getElementById('sKkm').value,
      kkmDefault: document.getElementById('sKkm').value,
      petunjukUjian: nilaiInput_('sPetunjukUjian'),
      terapkanPesertaAktif: document.getElementById('sApplyActive').checked
    });
    if (!guardAdminResult(result)) throw new Error(result.message || 'Pengaturan gagal disimpan.');
    await simpanKkmTingkat_();   // KKM VII/VIII/IX (hanya ADMIN yang menulis)
    var mapelBaru = mapelBaruAwal;
    var durasiBaru = document.getElementById('sDurasi').value;
    document.getElementById('sPassPeserta').value = '';
    resetPasswordVisibility('sPassPeserta', 'toggleParticipantNewPassword', 'password peserta');
    await loadSettings();
    await hasilSukses_('Pengaturan Tersimpan', result.message || 'Pengaturan ujian berhasil disimpan.', [
      { label: 'Mapel Aktif', nilai: (function() {
          var m = mapelBaru || 'Belum diisi';
          return m === 'Koding Dan Kecerdasan Artifisial' ? m + ' (KKA)' : m;
        })() },
      { label: 'Berlaku Untuk', nilai: (function() {
          var u = String(ADMIN.username || '-').trim();
          return u ? u.charAt(0).toUpperCase() + u.slice(1) : '-';
        })() },
      { label: 'Bentuk Ujian', nilai: nilaiInput_('sJudulUjian') || 'Belum terbentuk' },
      { label: 'Status Ujian', nilai: (document.getElementById('sUjianAktif') || {}).checked
        ? 'Aktif' : 'Tidak Aktif' },
      { label: 'Durasi Asesmen', nilai: durasiBaru ? (durasiBaru + ' Menit') : 'Belum diisi (memakai 40 Menit)' },
      { label: 'Peserta Aktif', nilai: document.getElementById('sApplyActive').checked ? 'Ikut Disesuaikan' : 'Tidak Diubah' }
    ]);
  } catch (error) {
    await hasilGagal_('Pengaturan Gagal Disimpan', error.message || 'Pengaturan gagal disimpan.');
  } finally {
    ADMIN.operationBusy.settings = false;
    setFormBusy('settingsForm', false);
  }
}

function setBrandingMessage_(message, type) {
  var element = document.getElementById('brandingLogoMessage');
  if (!element) return;
  element.textContent = message || '';
  element.className = 'branding-message' + (type ? ' ' + type : '');
}

function applyBrandingData_(branding) {
  if (!branding || !branding.version) return;
  ADMIN.brandingVersion = String(branding.version);
  document.querySelectorAll('.brand-logo img').forEach(function(image) {
    image.src = branding.logoUiDataUri;
  });
  var favicon = document.querySelector('link[rel="icon"]');
  if (favicon) favicon.href = branding.faviconDataUri;
  var appleIcon = document.querySelector('link[rel="apple-touch-icon"]');
  if (appleIcon) appleIcon.href = branding.logoEmailDataUri;

  var fileInput = document.getElementById('brandingLogoFile');
  var preview = document.getElementById('brandingLogoPreview');
  if (preview && (!fileInput || !fileInput.files || !fileInput.files.length)) {
    preview.src = branding.logoEmailDataUri;
  }
  var status = document.getElementById('brandingLogoStatus');
  if (status) {
    var custom = branding.source === 'custom';
    status.classList.toggle('custom', custom);
    status.innerHTML = '<i class="fa-solid fa-circle-check"></i> ' + (custom ? 'Logo kustom aktif' : 'Logo bawaan aktif');
    if (custom && branding.updatedAt) {
      status.title = 'Diperbarui: ' + new Date(branding.updatedAt).toLocaleString('id-ID');
    } else {
      status.removeAttribute('title');
    }
  }
}

function startBrandingSync_() {
  if (ADMIN.brandingSyncId) clearInterval(ADMIN.brandingSyncId);
  ADMIN.brandingSyncId = setInterval(syncBranding_, 10000);
  setTimeout(syncBranding_, 800);
}

async function syncBranding_() {
  if (ADMIN.brandingBusy || document.hidden) return;
  ADMIN.brandingBusy = true;
  try {
    var result = await adminApi('getBrandingPublik', { knownVersion: ADMIN.brandingVersion || '' });
    if (result && result.success && result.changed && result.branding) applyBrandingData_(result.branding);
  } catch (error) {
    console.warn('Sinkronisasi logo admin tertunda:', error);
  } finally {
    ADMIN.brandingBusy = false;
  }
}

function validateBrandingFile_(file) {
  var allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!file) throw new Error('Pilih file logo terlebih dahulu.');
  if (allowed.indexOf(String(file.type || '').toLowerCase()) === -1) {
    throw new Error('Logo harus berupa PNG, JPEG, atau WebP.');
  }
  if (file.size > 5 * 1024 * 1024) throw new Error('Ukuran file logo maksimum 5 MB.');
}

function readBrandingImage_(file) {
  validateBrandingFile_(file);
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onerror = function() { reject(new Error('File logo tidak dapat dibaca.')); };
    reader.onload = function() {
      var image = new Image();
      image.onerror = function() { reject(new Error('Isi file bukan gambar yang valid.')); };
      image.onload = function() {
        if (image.naturalWidth < 128 || image.naturalHeight < 128) {
          reject(new Error('Resolusi logo minimal 128×128 piksel.'));
          return;
        }
        if (image.naturalWidth * image.naturalHeight > 36000000) {
          reject(new Error('Resolusi logo terlalu besar. Gunakan gambar maksimum sekitar 6000×6000 piksel.'));
          return;
        }
        resolve({ image: image, sourceDataUri: String(reader.result) });
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function createBrandingAsset_(image, size, requestedMime, quality) {
  var canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  var context = canvas.getContext('2d');
  context.clearRect(0, 0, size, size);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  var scale = Math.min(size / image.naturalWidth, size / image.naturalHeight);
  var width = Math.max(1, Math.round(image.naturalWidth * scale));
  var height = Math.max(1, Math.round(image.naturalHeight * scale));
  context.drawImage(image, Math.round((size - width) / 2), Math.round((size - height) / 2), width, height);
  var dataUri = canvas.toDataURL(requestedMime, quality);
  var match = /^data:(image\/(?:png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUri);
  if (!match) throw new Error('Browser gagal memproses aset logo.');
  return { mime: match[1], base64: match[2], dataUri: dataUri };
}

async function previewSelectedBrandingLogo_() {
  var input = document.getElementById('brandingLogoFile');
  var file = input.files && input.files[0];
  if (!file) return;
  try {
    var loaded = await readBrandingImage_(file);
    document.getElementById('brandingLogoPreview').src = loaded.sourceDataUri;
    setBrandingMessage_('Pratinjau siap. Klik Terapkan Logo untuk menyimpan perubahan.', '');
  } catch (error) {
    input.value = '';
    setBrandingMessage_(error.message, 'error');
  }
}

async function updateBrandingLogo(event) {
  event.preventDefault();
  if (!ADMIN.token || ADMIN.operationBusy.branding) return;
  var input = document.getElementById('brandingLogoFile');
  var file = input.files && input.files[0];
  var applyButton = document.getElementById('applyBrandingLogo');
  var resetButton = document.getElementById('resetBrandingLogo');
  ADMIN.operationBusy.branding = true;
  applyButton.disabled = true;
  resetButton.disabled = true;
  setBrandingMessage_('Memproses dan mengunggah logo...', '');
  try {
    /* [SIADO v5] Logo diverifikasi/dinormalisasi di browser (seperti versi lama), lalu
     * berkas WEBP 256x256 diunggah ke bucket "branding" langsung (siadoUploadMedia, khusus ADMIN).
     * Server menyimpan URL-nya di pengaturan (Branding_Logo_Url) — bukan base64 lagi. */
    if (!file) throw new Error('Pilih berkas logo terlebih dahulu.');
    var loaded = await readBrandingImage_(file);
    var ui = createBrandingAsset_(loaded.image, 256, 'image/webp', 0.9);
    var blob = await (await fetch(ui.dataUri)).blob();
    var berkas = new File([blob], 'logo-' + Date.now() + '.webp', { type: ui.mime });
    var unggah = await window.siadoUploadMedia(berkas, { jenis: 'logo', adminToken: ADMIN.token });
    if (!unggah || !unggah.success) throw new Error((unggah && unggah.message) || 'Logo gagal diunggah.');
    var result = unggah.branding ? { success: true, branding: unggah.branding } : await adminApi('getBrandingPublik', {
      knownVersion: '', knownBgVersion: (ADMIN.background && ADMIN.background.version) || ''
    });
    if (!guardAdminResult(result)) {
      setBrandingMessage_((result && result.message) || 'Logo gagal diterapkan.', 'error');
      return;
    }
    input.value = '';
    applyBrandingData_(result.branding);
    setBrandingMessage_('Logo diperbarui.', 'success');
    await hasilSukses_('Logo Diterapkan',
      'Logo baru langsung dipakai pada halaman login, panel, dan layar ujian.', [
        { label: 'Ukuran', nilai: '256 × 256 piksel (WEBP)' },
        { label: 'Penyimpanan', nilai: 'Supabase Storage / bucket branding' }
      ]);
  } catch (error) {
    setBrandingMessage_(error.message || 'Logo gagal diproses.', 'error');
    await hasilGagal_('Logo Gagal Diterapkan', error.message || 'Logo gagal diproses.');
  } finally {
    ADMIN.operationBusy.branding = false;
    applyButton.disabled = false;
    resetButton.disabled = false;
  }
}

async function resetBrandingLogo() {
  if (!ADMIN.token || ADMIN.operationBusy.branding) return;
  var setujuLogo = await konfirmasi_('Logo aplikasi akan dikembalikan ke logo bawaan sekolah.',
    { judul: 'Kembalikan Logo', nada: 'warn', teksOk: 'Ya, Kembalikan' });
  if (!setujuLogo) return;
  var applyButton = document.getElementById('applyBrandingLogo');
  var resetButton = document.getElementById('resetBrandingLogo');
  ADMIN.operationBusy.branding = true;
  applyButton.disabled = true;
  resetButton.disabled = true;
  setBrandingMessage_('Mengembalikan logo bawaan...', '');
  try {
    var result = await adminApi('resetBrandingLogo', {});
    if (!guardAdminResult(result)) {
      setBrandingMessage_((result && result.message) || 'Logo gagal direset.', 'error');
      return;
    }
    document.getElementById('brandingLogoFile').value = '';
    applyBrandingData_(result.branding);
    setBrandingMessage_(result.message, 'success');
    showToast(result.message, 'success');
  } catch (error) {
    setBrandingMessage_('Logo bawaan gagal dipulihkan.', 'error');
  } finally {
    ADMIN.operationBusy.branding = false;
    applyButton.disabled = false;
    resetButton.disabled = false;
  }
}

async function resetDefaultSettings() {
  var confirmation = await tanya_('Pengaturan, akun, logo, dan background akan kembali ke nilai awal. Admin menjadi admin / Admin123! dan peserta menjadi peserta / Ujian123!. Bank soal dan data ujian tidak dihapus.',
    { judul: 'Reset Aplikasi ke Default', nada: 'danger', label: 'Ketik persis untuk memastikan',
      placeholder: 'RESET DEFAULT', hint: 'Ketik: RESET DEFAULT', teksOk: 'Reset Aplikasi' });
  if (confirmation === null) return;
  var button = document.getElementById('resetDefaultButton');
  button.disabled = true;
  try {
    var result = await adminApi('resetDefaultAplikasi', { konfirmasi: confirmation });
    if (!guardAdminResult(result)) {
      button.disabled = false;
      await hasilGagal_('Reset Gagal', (result && result.message) || 'Reset default gagal diproses.');
      return;
    }
    await hasilSukses_('Aplikasi Dikembalikan ke Default',
      result.message || 'Pengaturan aplikasi telah dikembalikan ke nilai awal.', [
        { label: 'Akun admin', nilai: 'admin / Admin123!' },
        { label: 'Peserta cadangan', nilai: 'peserta / Ujian123!' },
        { label: 'Bank soal & hasil', nilai: 'Tidak dihapus' },
        { label: 'Langkah berikutnya', nilai: 'Anda akan keluar otomatis' }
      ]);
    adminLogout();
  } catch (error) {
    await hasilGagal_('Reset Gagal', error.message || 'Reset default gagal diproses.');
    button.disabled = false;
  }
}

async function changeAdminCredential() {
  if (ADMIN.operationBusy.credential) return;
  ADMIN.operationBusy.credential = true;
  setFormBusy('adminCredentialForm', true);
  try {
    var result = await adminApi('ubahKredensialAdmin', {
      usernameBaru: document.getElementById('sAdminUser').value,
      passwordSaatIni: document.getElementById('sCurrentAdminPass').value,
      passwordBaru: document.getElementById('sNewAdminPass').value,
      konfirmasiPassword: document.getElementById('sConfirmAdminPass').value
    });
    if (!guardAdminResult(result)) throw new Error(result.message || 'Kredensial admin gagal diubah.');
    var userBaru = document.getElementById('sAdminUser').value;
    document.getElementById('sCurrentAdminPass').value = '';
    document.getElementById('sNewAdminPass').value = '';
    document.getElementById('sConfirmAdminPass').value = '';
    resetPasswordVisibility('sNewAdminPass', 'toggleNewAdminPassword', 'password admin baru');
    resetPasswordVisibility('sConfirmAdminPass', 'toggleConfirmAdminPassword', 'konfirmasi password admin');
    await hasilSukses_('Kredensial Admin Diubah',
      result.message || 'Kredensial admin berhasil diperbarui.', [
        { label: 'Username baru', nilai: userBaru },
        { label: 'Sesi lama', nilai: 'Diputus di semua perangkat' },
        { label: 'Langkah berikutnya', nilai: 'Login ulang dengan kredensial baru' }
      ]);
    adminLogout();
  } catch (error) {
    await hasilGagal_('Kredensial Gagal Diubah', error.message || 'Kredensial admin gagal diubah.');
  } finally {
    ADMIN.operationBusy.credential = false;
    setFormBusy('adminCredentialForm', false);
  }
}

/* ============================== UTILITAS ============================== */
/* ==================================================================
 * STATUS MASSAL DAN IMPORT SOAL
 * ================================================================== */
async function setAllQuestionStatus(aktif) {
  var mapelStatus = ADMIN.isAdmin ? '' : mapelDiujikan_();
  var batasStatus = ADMIN.isAdmin ? ''
    : (mapelStatus ? ' Hanya soal milik Anda pada mapel "' + mapelStatus + '" yang diubah.'
       : ' Hanya soal milik Anda yang diubah.');
  var pesan = (aktif
    ? 'Aktifkan SEMUA soal di bank soal? Soal akan langsung tersedia untuk peserta baru.'
    : 'Nonaktifkan SEMUA soal sekaligus? Peserta yang belum memulai ujian tidak akan menerima soal apa pun sampai ada soal yang diaktifkan kembali.') + batasStatus;
  var setujuStatus = await konfirmasi_(pesan,
    { judul: aktif ? 'Aktifkan Semua Soal' : 'Nonaktifkan Semua Soal', nada: aktif ? 'warn' : 'danger',
      teksOk: aktif ? 'Ya, Aktifkan Semua' : 'Ya, Nonaktifkan Semua' });
  if (!setujuStatus) return;
  if (ADMIN.operationBusy.bulkStatus) return;
  ADMIN.operationBusy.bulkStatus = true;
  try {
    var payloadStatus = { aktif: !!aktif };
    if (mapelStatus) payloadStatus.mapel = mapelStatus;
    var result = await apiWajib_('setStatusSemuaSoal', payloadStatus);
    await segarkanSenyap_([loadQuestions, loadDashboard]);
    await hasilSukses_(aktif ? 'Semua Soal Diaktifkan' : 'Semua Soal Dinonaktifkan',
      result.message || 'Status seluruh soal berhasil diperbarui.', [
        { label: 'Status baru', nilai: aktif ? 'Aktif' : 'Nonaktif' },
        { label: 'Jumlah Soal', nilai: String(result.jumlah !== undefined ? result.jumlah : (ADMIN.questions || []).length) }
      ]);
  } catch (error) {
    await hasilGagal_('Status Soal Gagal Diubah', error.message || 'Status soal gagal diubah.');
  } finally { ADMIN.operationBusy.bulkStatus = false; }
}

/**
 * REVISI 2026-09-22 — Hapus SEMUA soal per peran.
 * Admin: seluruh bank soal dari semua mapel. Guru: hanya soal sendiri
 * pada mapel yang diujikan (soal mapel lain dilewati; soal milik akun
 * lain tetap ditolak server). Setiap soal dihapus lewat aksi hapusSoal
 * yang sudah ada. Dua tahap konfirmasi agar tidak terpicu tanpa sengaja.
 */
/* ==================================================================
 * REVISI 2026-09-22 — SATU AKUN GURU, DUA MAPEL BERGANTIAN
 *
 * Satu akun guru dapat memegang maksimal 2 mapel (mis. Informatika dan
 * KKA) yang diujikan TIDAK bersamaan. Admin menetapkan kedua mapel pada
 * akun guru; guru memilih salah satu sebagai MAPEL AKTIF di Pengaturan.
 * Hanya mapel aktif yang tampil di login peserta dan mengeluarkan soal.
 * Bank soal mapel yang sedang nonaktif tetap tersimpan utuh.
 *
 * Penyimpanan: kolom `mapel` akun guru berisi gabungan
 * "Mapel 1 | Mapel 2" (tanpa backend baru; satu baris teks biasa).
 * Akun lama berisi 1 mapel tetap terbaca sebagai [mapel tunggal].
 * ================================================================== */

/** Nilai khusus pilihan "ketik mapel lain secara manual". */
var MAPEL_MANUAL_ = '__MANUAL__';

/** REVISI 4 mapel: satu akun guru dapat memegang sampai 4 mapel. */
var MAKS_MAPEL_GURU_ = 4;

/** Daftar nomor slot mapel 1..MAKS (dipakai banyak fungsi di bawah). */
function nomorSlotMapel_() {
  var hasil = [];
  for (var i = 1; i <= MAKS_MAPEL_GURU_; i++) hasil.push(i);
  return hasil;
}

/** Mengurai "Mapel 1 | Mapel 2" menjadi array (maks. 2, tanpa duplikat). */
/** Mengurai "Mapel 1 | Mapel 2 | ..." menjadi array (maks. MAKS_MAPEL_GURU_). */
function pecahMapelGuru_(nilai) {
  var daftar = [];
  String(nilai || '').split('|').forEach(function(potong) {
    var bersih = String(potong || '').trim();
    if (!bersih) return;
    var ada = daftar.some(function(x) { return x.toLowerCase() === bersih.toLowerCase(); });
    if (!ada) daftar.push(bersih);
  });
  return daftar.slice(0, MAKS_MAPEL_GURU_);
}

/** Menggabung 2 mapel menjadi satu string simpanan ("A | B" / "A"). */
/**
 * Menggabung mapel menjadi satu string simpanan ("A | B | C | D").
 * Menerima array (cara baru) maupun dua argumen (cara lama).
 */
function gabungMapelGuru_(mapel1, mapel2) {
  var sumber = Array.isArray(mapel1) ? mapel1 : [mapel1, mapel2];
  var daftar = [];
  sumber.forEach(function(v) {
    var bersih = String(v || '').trim();
    if (!bersih) return;
    var ada = daftar.some(function(x) { return x.toLowerCase() === bersih.toLowerCase(); });
    if (ada || daftar.length >= MAKS_MAPEL_GURU_) return;
    daftar.push(bersih);
  });
  return daftar.join(' | ');
}

/** Membaca mapel 1..4 dari formulir guru (prefix 'g' = tambah, 'eg' = edit). */
function bacaMapelFormGuru_(prefix) {
  var hasil = [];
  nomorSlotMapel_().forEach(function(n) {
    hasil.push(String(nilaiInput_(prefix + 'Mapel' + n) || '').trim());
  });
  return hasil;
}

/** Membaca kotak kelas tiap slot pada formulir guru -> array of array. */
function bacaKelasFormGuru_(prefix) {
  var idPrefix = prefix === 'eg' ? 'egKelasMapel' : 'kelasMapel';
  return nomorSlotMapel_().map(function(n) {
    return bacaKotakKelas_(idPrefix + n + 'Box');
  });
}

/** Mengosongkan centangan seluruh kotak kelas pada formulir guru. */
function kosongkanKelasFormGuru_(prefix) {
  var idPrefix = prefix === 'eg' ? 'egKelasMapel' : 'kelasMapel';
  nomorSlotMapel_().forEach(function(n) {
    var box = document.getElementById(idPrefix + n + 'Box');
    if (box) box.querySelectorAll('input[type="checkbox"]').forEach(function(c) { c.checked = false; });
  });
}

/** Membaca batas kelas satu slot milik akun guru (kompatibel lama & baru). */
function kelasSlotGuru_(guru, nomor) {
  if (!guru) return [];
  if (Array.isArray(guru.kelasMapel) && guru.kelasMapel[nomor - 1] !== undefined) {
    return normalisasiKelas_(guru.kelasMapel[nomor - 1]);
  }
  return normalisasiKelas_(guru['kelasMapel' + nomor]);
}

/** Menyusun baris ringkasan "Mapel n / Kelas" untuk dialog hasil. */
function ringkasMapelKelas_(daftarMapel, daftarKelas) {
  var hasil = [];
  for (var i = 0; i < MAKS_MAPEL_GURU_; i++) {
    var nama = String(daftarMapel[i] || '').trim();
    if (!nama) continue;
    var kelas = (daftarKelas[i] || []).join(', ') || 'Semua kelas';
    hasil.push({ label: 'Mapel ' + (i + 1), nilai: nama });
    hasil.push({ label: 'Kelas Mapel ' + (i + 1), nilai: kelas });
  }
  return hasil;
}

/** Menampilkan mapel yang diampu sebagai "Mapel1/Mapel2". */
function teksMapelGuru_(nilai) {
  var daftar = pecahMapelGuru_(nilai);
  if (!daftar.length) return '-';
  return escapeAdmin(daftar.join('/'));
}

/**
 * Daftar kandidat mapel aktif: mapel tersimpan + mapel yang diampu akun
 * + mapel yang sudah ada di bank soal milik akun (huruf dinormalisasi).
 */
/** true bila akun ini (guru/proktor) dikunci ke mapel penetapan admin. */
function kunciMapelGuru_() {
  return !ADMIN.isAdmin;
}

function daftarMapelMilik_(terpilih) {
  var daftar = [];
  function tambah(nilai) {
    var bersih = String(nilai || '').trim();
    if (!bersih) return;
    var ada = daftar.some(function(x) { return x.toLowerCase() === bersih.toLowerCase(); });
    if (!ada) daftar.push(bersih);
  }
  if (kunciMapelGuru_()) {
    pecahMapelGuru_(terpilih).forEach(tambah);
  } else {
    tambah(terpilih);
  }
  (ADMIN.mapelDiampu || []).forEach(tambah);
  if (!kunciMapelGuru_()) {
    (DATA_MENTAH.soal || []).forEach(function(soal) { tambah(soal && soal.mapel); });
  }
  return daftar;
}

/**
 * REVISI kunci mapel: guru memuat mapel kanonik + batas kelasnya (read-only).
 * Sumber: RPC info_mapel_guru. Diam bila gagal (server lama) atau bila admin.
 */
/**
 * REVISI info guru: kotak info mengikuti pilihan dropdown mapel aktif.
 * Memakai medan kelasMapel1/2 (migrasi 2b); jatuh-balik ke kelasAktif.
 */
function perbaruiInfoBatasKelasGuru_() {
  var kotak = document.getElementById('infoBatasKelasGuru');
  var info = ADMIN.infoMapelGuru_ || null;
  if (!kotak || !info) return;
  var dipilih = String(mapelAktifTerpilih_() || '').trim();
  var kanon = pecahMapelGuru_(String(info.mapelAkun || ''));
  var slot = 0;
  for (var i = 0; i < kanon.length; i++) {
    if (dipilih && kanon[i].toLowerCase() === dipilih.toLowerCase()) { slot = i + 1; break; }
  }
  var daftar = [];
  var perSlot = info.kelasMapel && Array.isArray(info.kelasMapel) ? info.kelasMapel : null;
  if (slot >= 1) {
    if (perSlot && Array.isArray(perSlot[slot - 1])) daftar = perSlot[slot - 1];
    else if (Array.isArray(info['kelasMapel' + slot])) daftar = info['kelasMapel' + slot];
  }
  if (!daftar.length && Array.isArray(info.kelasAktif)) daftar = info.kelasAktif;
  daftar = daftar.filter(function(k) { return String(k || '').trim(); });
  var html = '<strong>Mapel Aktif :</strong> ' + escapeAdmin(dipilih || '-') +
    '<br><strong>Rombel Ujian :</strong> ' +
    escapeAdmin(daftar.length ? daftar.join(' / ') : 'Semua kelas');
  var tersimpan = String(info.mapelAktif || '').trim();
  var slotTersimpan = 0;
  for (var j = 0; j < kanon.length; j++) {
    if (tersimpan && kanon[j].toLowerCase() === tersimpan.toLowerCase()) { slotTersimpan = j + 1; break; }
  }
  if (tersimpan && !slotTersimpan) {
    html += '<br><span style="color:#b42318"><strong>Perhatian:</strong> mapel aktif tersimpan ("' +
      escapeAdmin(tersimpan) + '") tidak cocok dengan mapel penetapan admin. ' +
      'Pilih salah satu mapel di atas lalu Simpan Pengaturan.</span>';
  }
  html += '<br><span style="font-size:11px">Ditetapkan oleh admin dan tidak dapat diubah dari akun ini.</span>';
  kotak.innerHTML = html;
  kotak.style.display = '';
}

async function muatInfoBatasKelasGuru_() {
  var kotak = document.getElementById('infoBatasKelasGuru');
  if (ADMIN.isAdmin) { if (kotak) kotak.style.display = 'none'; return; }
  var namaAkun = String(ADMIN.username || '').trim();
  if (!namaAkun) return;
  var hasil = null;
  try {
    hasil = await rpcBatasKelas_('info_mapel_guru', { p_username: namaAkun });
  } catch (galat) { hasil = null; }
  if (!hasil || !hasil.success || !hasil.data) return;
  var info = hasil.data || {};
  var kanon = String(info.mapelAkun || '').trim();
  if (kanon) {
    var pecah = pecahMapelGuru_(kanon);
    var kini = (ADMIN.mapelDiampu || []).join('|').toLowerCase();
    if (pecah.join('|').toLowerCase() !== kini) {
      ADMIN.mapelDiampu = pecah;
      try { isiPilihanMapelUjian_(mapelAktifTerpilih_() || (ADMIN.settings && ADMIN.settings.mapel) || ''); } catch (abaikan) {}
      segarkanMapelImport_();   // REVISI 5: mapel kanonik guru -> dropdown Mapel tujuan
    }
  }
  ADMIN.infoMapelGuru_ = info;
  perbaruiInfoBatasKelasGuru_();
  // Batas kelas per mapel dipakai dropdown rombel pada kartu Token Ujian.
  segarkanPilihanTokenGuru_();
}

/** Membangun dropdown #sMapel dan menyinkronkan kotak ketik manual. */
function isiPilihanMapelUjian_(terpilih) {
  var pilih = document.getElementById('sMapel');
  if (!pilih) return;
  var terkunci = kunciMapelGuru_();
  var daftar = daftarMapelMilik_(terpilih);
  var html = daftar.map(function(m) {
    return '<option value="' + escapeAdmin(m) + '">' + escapeAdmin(m) + '</option>';
  }).join('');
  if (!terkunci) {
    html += '<option value="' + MAPEL_MANUAL_ + '">+ Mapel lain (ketik manual)...</option>';
  } else if (!daftar.length) {
    html += '<option value="">Belum ditetapkan admin</option>';
  }
  pilih.innerHTML = html;
  var aktif = String(terpilih || '').trim();
  var cocok = daftar.filter(function(m) { return m.toLowerCase() === aktif.toLowerCase(); })[0];
  pilih.value = cocok || daftar[0] || (terkunci ? '' : MAPEL_MANUAL_);
  var manual = document.getElementById('sMapelManual');
  if (manual && !terkunci && !cocok && aktif) manual.value = aktif;
  tampilManualMapel_(!terkunci && pilih.value === MAPEL_MANUAL_);
  perbaruiInfoMapelSoal_();
}

/** Menampilkan / menyembunyikan kotak ketik mapel manual. */
function tampilManualMapel_(tampil) {
  var bungkus = document.getElementById('sMapelManualWrap');
  if (bungkus) bungkus.style.display = tampil ? '' : 'none';
  if (tampil) {
    var manual = document.getElementById('sMapelManual');
    if (manual) window.setTimeout(function() { try { manual.focus(); } catch (abaikan) {} }, 60);
  }
}

/** Pembaca tunggal mapel aktif dari dropdown Pengaturan. */
function mapelAktifTerpilih_() {
  var pilih = document.getElementById('sMapel');
  if (!pilih) return String((ADMIN.settings && ADMIN.settings.mapel) || '').trim();
  if (pilih.value === MAPEL_MANUAL_) {
    var manual = document.getElementById('sMapelManual');
    return manual ? String(manual.value || '').trim() : '';
  }
  return String(pilih.value || '').trim();
}

/**
 * Mengisi dropdown filter mapel dari data yang termuat, pilihan lama
 * dipertahankan bila nilainya masih ada.
 */
function isiFilterMapel_(id, rows, ambil) {
  var el = document.getElementById(id);
  if (!el) return;
  var sebelum = String(el.value || '');
  var daftar = [];
  (rows || []).forEach(function(r) {
    var bersih = String(ambil(r) || '').trim();
    if (!bersih) return;
    var ada = daftar.some(function(x) { return x.toLowerCase() === bersih.toLowerCase(); });
    if (!ada) daftar.push(bersih);
  });
  daftar.sort(function(a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
  el.innerHTML = '<option value="">Semua Mapel</option>' + daftar.map(function(m) {
    return '<option value="' + escapeAdmin(m) + '">' + escapeAdmin(m) + '</option>';
  }).join('');
  var cocok = daftar.filter(function(m) { return m.toLowerCase() === sebelum.toLowerCase(); })[0];
  el.value = cocok || '';
}

/** Menyaring satu baris terhadap filter mapel (cocok persis, abaikan huruf). */
function cocokFilterMapel_(nilaiBaris, filter) {
  if (!filter) return true;
  return String(nilaiBaris || '').trim().toLowerCase() === String(filter).trim().toLowerCase();
}

/**
 * Spanduk info pada "Tambah Soal Baru": menegaskan soal baru & import
 * masuk ke mapel aktif, plus ringkasan isi bank soal per mapel.
 */
function perbaruiInfoMapelSoal_() {
  var el = document.getElementById('mapelAktifInfo');
  if (!el) return;
  var aktif = mapelAktifTerpilih_() || String((ADMIN.settings && ADMIN.settings.mapel) || '').trim();
  var hitung = {};
  (DATA_MENTAH.soal || []).forEach(function(q) {
    var m = String((q && q.mapel) || '').trim() || '(tanpa mapel)';
    hitung[m] = (hitung[m] || 0) + 1;
  });
  var kunci = Object.keys(hitung).sort(function(a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
  var ringkas = kunci.length
    ? kunci.map(function(k) { return escapeAdmin(k) + ' (' + hitung[k] + ' soal)'; }).join(' · ')
    : 'bank soal masih kosong';
  el.innerHTML = '<i class="fa-solid fa-circle-info" style="color:#1f6feb"></i> ' +
    'Soal baru &amp; import tersimpan otomatis ke bank soal akun ini. Mapel aktif sekarang: <b>' +
    escapeAdmin(aktif || 'belum dipilih') + '</b><br>' +
    '<span style="font-size:11px">Bank soal milik akun ini &mdash; ' + ringkas +
    '. Soal import masuk ke mapel yang dipilih pada kartu Import Soal (default: mapel aktif ini).</span>';
}

/* ==================================================================
 * REVISI 2026-09-22 (lanjutan) — PINDAH MAPEL SOAL DARI MODAL EDIT
 *
 * Kolom "Mapel soal" pada Edit Soal Realtime memungkinkan guru
 * memindahkan satu soal ke mapel lain milik akunnya (mis. soal yang
 * tersimpan sebagai KKA dipindah ke Informatika). Kunci `mapel` hanya
 * dikirim ke server bila nilainya berubah, sehingga perilaku tambah
 * soal dan edit-tanpa-ubah-mapel tetap identik seperti sebelumnya.
 * ================================================================== */

/** Mapel soal sebelum diubah pada modal edit (acuan perbandingan). */
var EDIT_MAPEL_LAMA_ = '';

/** Mengisi datalist saran mapel pada modal edit soal. */
function isiDatalistMapelSoal_() {
  var daftar = document.getElementById('daftarMapelSoal');
  if (!daftar) return;
  daftar.innerHTML = daftarMapelMilik_('').map(function(m) {
    return '<option value="' + escapeAdmin(m) + '"></option>';
  }).join('');
}

/* ==================================================================
 * REVISI 2026-09-22 (lanjutan) — BATAS KELAS PER MAPEL (ditetapkan admin)
 *
 * Tiap mapel yang diampu guru boleh dibatasi rombelnya, mis. Mapel 1
 * (Informatika) hanya VII Kihajar Dewantara + VII Ahmad Dahlan, Mapel 2
 * (KKA) hanya VIII Agus Salim + VIII Sis Al Jufri. Daftar kosong berarti
 * TIDAK DIBATASI (boleh semua kelas) — kompatibel mundur: guru yang
 * belum diatur batasnya berperilaku seperti sebelum revisi.
 * Penyimpanan & penegakan di server diatur file migrasi SQL; panel ini
 * mengirim/membaca kolom kelasMapel1 & kelasMapel2, dan memperingatkan
 * bila server belum mendukungnya.
 * ================================================================== */

/** Normalisasi daftar kelas: menerima array / string koma / string pipa. */
function normalisasiKelas_(nilai) {
  var daftar = [];
  function tambah(v) {
    var bersih = String(v || '').trim();
    if (!bersih) return;
    var ada = daftar.some(function(x) { return x.toLowerCase() === bersih.toLowerCase(); });
    if (!ada) daftar.push(bersih);
  }
  if (Array.isArray(nilai)) nilai.forEach(tambah);
  else if (nilai !== undefined && nilai !== null) String(nilai).split(/[|,]/).forEach(tambah);
  return daftar;
}

/** Teks ringkas kelas per mapel untuk sel tabel guru. */
/** Teks ringkas kelas per mapel untuk sel tabel guru. */
function teksKelasGuru_(guru) {
  var jumlah = Math.max(1, pecahMapelGuru_(guru && guru.mapel).length);
  var teks = [];
  for (var i = 1; i <= jumlah; i++) {
    var kelas = kelasSlotGuru_(guru, i);
    teks.push(kelas.length ? kelas.join(', ') : 'Semua kelas');
  }
  return teks.join(' / ');
}

/** Memastikan daftar rombel tersedia untuk form akun guru. */
async function muatRombelUntukFormGuru_() {
  if ((ADMIN.rombel || []).length) return true;
  try {
    var result = await adminApi('getDataPeserta', { rombel: '' });
    if (!guardAdminResult(result)) return false;
    ADMIN.rombel = result.rombel || [];
    return true;
  } catch (error) { return false; }
}

/** Merender kotak centang rombel; centangan yang ada dipertahankan. */
function renderKotakKelas_(boxId, dicentang) {
  var box = document.getElementById(boxId);
  if (!box) return;
  var rombel = ADMIN.rombel || [];
  if (!rombel.length) {
    box.innerHTML = '<span class="form-help">Daftar rombel kosong. Tambahkan rombel di menu Data Peserta.</span>';
    return;
  }
  var tetap = {};
  box.querySelectorAll('input[type="checkbox"]').forEach(function(c) {
    if (c.checked) tetap[String(c.value).toLowerCase()] = true;
  });
  (dicentang || []).forEach(function(v) { tetap[String(v).toLowerCase()] = true; });
  box.innerHTML = rombel.map(function(item) {
    var nama = String(item.rombel || '').trim();
    if (!nama) return '';
    var cek = tetap[nama.toLowerCase()] ? ' checked' : '';
    return '<label><input type="checkbox" value="' + escapeAdmin(nama) + '"' + cek + '> ' + escapeAdmin(nama) + '</label>';
  }).join('');
}

/** Membaca rombel yang dicentang pada satu kotak. */
function bacaKotakKelas_(boxId) {
  var box = document.getElementById(boxId);
  if (!box) return [];
  var hasil = [];
  box.querySelectorAll('input[type="checkbox"]:checked').forEach(function(c) { hasil.push(c.value); });
  return normalisasiKelas_(hasil);
}

/** Menyiapkan kotak kelas pada form tambah akun guru. */
/** Menyiapkan kotak kelas pada form tambah akun guru (4 mapel). */
async function siapkanFormKelasGuru_() {
  var ok = await muatRombelUntukFormGuru_();
  if (!ok) {
    nomorSlotMapel_().forEach(function(n) {
      var box = document.getElementById('kelasMapel' + n + 'Box');
      if (box) box.innerHTML = '<span class="form-help">Gagal memuat rombel. Buka menu Data Peserta sekali, lalu kembali.</span>';
    });
    return;
  }
  nomorSlotMapel_().forEach(function(n) { renderKotakKelas_('kelasMapel' + n + 'Box'); });
  perbaruiLabelKelasGuru_();
}

/** Label dinamis "Kelas untuk: <nama mapel>" mengikuti ketikan admin. */
/** Label dinamis "Kelas untuk: <nama mapel>" mengikuti ketikan admin. */
function perbaruiLabelKelasGuru_() {
  var pasang = [];
  nomorSlotMapel_().forEach(function(n) {
    pasang.push(['gMapel' + n, 'lblKelasMapel' + n, 'Mapel ' + n]);
    pasang.push(['egMapel' + n, 'lblEgKelasMapel' + n, 'Mapel ' + n]);
  });
  pasang.forEach(function(p) {
    var sumber = document.getElementById(p[0]);
    var label = document.getElementById(p[1]);
    if (label) label.textContent = (sumber && String(sumber.value || '').trim()) || p[2];
  });
}

/** Membandingkan dua daftar kelas sebagai himpunan (abaikan huruf/urut). */
function himpunanKelasSama_(a, b) {
  var x = normalisasiKelas_(a).map(function(v) { return v.toLowerCase(); }).sort();
  var y = normalisasiKelas_(b).map(function(v) { return v.toLowerCase(); }).sort();
  return x.length === y.length && x.every(function(v, i) { return v === y[i]; });
}

/** Peringatan bila server belum menyimpan batas kelas (migrasi SQL belum jalan). */
/* REVISI batas kelas (backend): RPC langsung ke fungsi SQL baru. */
function rpcBatasKelas_(namaFn, args) {
  return new Promise(function(selesai, gagal) {
    try {
      var klien = window.siadoClient;
      if (!klien || typeof klien.rpc !== 'function') {
        gagal(new Error('Klien Supabase belum siap.'));
        return;
      }
      klien.rpc(namaFn, args || {}).then(function(res) {
        if (!res) { gagal(new Error('Server tidak memberi respons.')); return; }
        if (res.error) { gagal(res.error); return; }
        selesai(res.data);
      }, function(galat) { gagal(galat || new Error('RPC gagal.')); });
    } catch (galat) { gagal(galat); }
  });
}

/** true bila galat berarti fungsi SQL belum terpasang / tak terjangkau. */
function rpcBelumTerpasang_(galat) {
  if (!galat) return false;
  var teks = String(galat.code || '') + ' ' + String(galat.message || galat.details || galat.hint || galat);
  return teks.indexOf('PGRST202') !== -1 || teks.indexOf('PGRST204') !== -1 ||
    teks.indexOf('404') !== -1 || teks.indexOf('Could not find the function') !== -1 ||
    teks.indexOf('Failed to fetch') !== -1 || teks.indexOf('belum siap') !== -1;
}

/**
 * Menyimpan batas kelas akun guru via RPC simpan_batas_kelas.
 * Mengembalikan teks status singkat untuk dialog (tidak pernah melempar).
 */
/**
 * Menyimpan batas kelas akun guru.
 *   slot 1-2 -> simpan_batas_kelas()      (fungsi lama, sudah terbukti bekerja)
 *   slot 3-4 -> simpan_batas_kelas_34()   (fungsi baru; jalankan
 *              perbaikan/PATCH-BATAS-KELAS-4MAPEL.sql lebih dulu)
 * Bila fungsi 3-4 belum ada, slot 1-2 tetap tersimpan dan panel memberi
 * keterangan bahwa slot 3-4 belum aktif. Tidak pernah melempar galat.
 */
async function simpanBatasKelasGuru_(username, daftarKelas, mapelGabung) {
  var perSlot = Array.isArray(daftarKelas) ? daftarKelas : [daftarKelas || [], arguments[2] || []];
  var status12 = 'Tersimpan';
  try {
    var hasil = await rpcBatasKelas_('simpan_batas_kelas', {
      p_admin_token: ADMIN.token,
      p_username: username,
      p_kelas1: normalisasiKelas_(perSlot[0] || []),
      p_kelas2: normalisasiKelas_(perSlot[1] || []),
      p_mapel: mapelGabung || ''
    });
    if (!hasil || !hasil.success) {
      status12 = 'Gagal: ' + ((hasil && hasil.message) || 'respons server tidak dikenal');
    }
  } catch (galat) {
    status12 = rpcBelumTerpasang_(galat)
      ? 'Belum aktif — jalankan migrasi SQL batas kelas dahulu'
      : 'Gagal: ' + (galat && galat.message ? galat.message : String(galat));
  }
  var status34 = await simpanBatasKelas34_(username, perSlot[2] || [], perSlot[3] || []);
  if (status34 === 'Tersimpan') {
    return status12 === 'Tersimpan' ? 'Tersimpan (4 mapel)' : status12 + '; mapel 3-4 tersimpan';
  }
  if (status12 === 'Tersimpan') return status12 + ' (mapel 1-2); ' + status34;
  return status12 + '; ' + status34;
}

/** Menyimpan batas kelas slot 3 & 4 lewat RPC simpan_batas_kelas_34. */
async function simpanBatasKelas34_(username, kelas3, kelas4) {
  try {
    var hasil = await rpcBatasKelas_('simpan_batas_kelas_34', {
      p_admin_token: ADMIN.token,
      p_username: username,
      p_kelas3: normalisasiKelas_(kelas3 || []),
      p_kelas4: normalisasiKelas_(kelas4 || [])
    });
    if (hasil && hasil.success) return 'Tersimpan';
    return 'Gagal 3-4: ' + ((hasil && hasil.message) || 'respons server tidak dikenal');
  } catch (galat) {
    if (rpcBelumTerpasang_(galat)) {
      return 'Batas kelas mapel 3-4 belum aktif — jalankan PATCH-BATAS-KELAS-4MAPEL.sql';
    }
    return 'Gagal 3-4: ' + (galat && galat.message ? galat.message : String(galat));
  }
}

/** Menggabungkan peta batas kelas lama (slot 1-2) dengan peta slot 3-4. */
function gabungPetaBatasKelas_(petaUtama, peta34) {
  var hasil = {};
  Object.keys(petaUtama || {}).forEach(function(k) { hasil[k] = petaUtama[k]; });
  Object.keys(peta34 || {}).forEach(function(k) {
    var kunci = null;
    Object.keys(hasil).forEach(function(x) {
      if (x.toLowerCase() === k.toLowerCase()) kunci = x;
    });
    if (kunci) {
      hasil[kunci].kelasMapel3 = normalisasiKelas_(peta34[k] && peta34[k].kelasMapel3);
      hasil[kunci].kelasMapel4 = normalisasiKelas_(peta34[k] && peta34[k].kelasMapel4);
    } else {
      hasil[k] = {
        kelasMapel3: normalisasiKelas_(peta34[k] && peta34[k].kelasMapel3),
        kelasMapel4: normalisasiKelas_(peta34[k] && peta34[k].kelasMapel4)
      };
    }
  });
  return hasil;
}



/** Membaca peta batas kelas semua guru; null bila server belum mendukung. */
/** Membaca peta batas kelas semua guru (slot 1-4); null bila server belum mendukung. */
async function bacaPetaBatasKelas_() {
  if (!ADMIN.token || !ADMIN.isAdmin) return null;
  var peta = null;
  try {
    var hasil = await rpcBatasKelas_('baca_batas_kelas', { p_admin_token: ADMIN.token });
    if (hasil && hasil.success && hasil.data) peta = hasil.data;
  } catch (galat) { return null; }
  if (!peta) return null;
  // Slot 3-4 dibaca dari fungsi terpisah; bila belum terpasang, abaikan.
  var peta34 = null;
  try {
    var hasil34 = await rpcBatasKelas_('baca_batas_kelas_34', { p_admin_token: ADMIN.token });
    if (hasil34 && hasil34.success && hasil34.data) peta34 = hasil34.data;
  } catch (galat34) { peta34 = null; }
  return peta34 ? gabungPetaBatasKelas_(peta, peta34) : peta;
}

var SINKRON_BATAS_KELAS_JALAN_ = false;

/** Menggabungkan batas kelas server ke daftar guru lalu menggambar ulang. */
async function sinkronBatasKelasPanel_() {
  if (!ADMIN.token || !ADMIN.isAdmin || SINKRON_BATAS_KELAS_JALAN_) return false;
  SINKRON_BATAS_KELAS_JALAN_ = true;
  try {
    var peta = await bacaPetaBatasKelas_();
    if (!peta) return false;
    var berubah = false;
    (ADMIN.teachers || []).forEach(function(g) {
      var kunci = null;
      var daftarKunci = Object.keys(peta);
      for (var i = 0; i < daftarKunci.length; i++) {
        if (daftarKunci[i].toLowerCase() === String(g.username || '').toLowerCase()) { kunci = daftarKunci[i]; break; }
      }
      var b = kunci ? peta[kunci] : null;
      var kanon = (b && String(b.mapelAdmin || '').trim()) || '';
      if (kanon && String(g.mapel || '').trim() !== kanon) { g.mapel = kanon; berubah = true; }
      nomorSlotMapel_().forEach(function(n) {
        var baru = normalisasiKelas_(b && b['kelasMapel' + n]);
        if (!b) return;
        if (!himpunanKelasSama_(kelasSlotGuru_(g, n), baru)) {
          g['kelasMapel' + n] = baru;
          berubah = true;
        }
      });
    });
    if (berubah) terapkanFilterGuru_();
    return berubah;
  } catch (galat) { return false; }
  finally { SINKRON_BATAS_KELAS_JALAN_ = false; }
}

async function verifikasiBatasKelas_(username, kirimKelas) {
  var perSlot = Array.isArray(kirimKelas) ? kirimKelas : [kirimKelas || [], arguments[2] || []];
  var namaKunci = String(username || '').toLowerCase();
  var peta = await bacaPetaBatasKelas_();
  if (!peta) return; // tak dapat memverifikasi; mengandalkan baris status dialog
  var b = null;
  var daftarKunci = Object.keys(peta);
  for (var i = 0; i < daftarKunci.length; i++) {
    if (daftarKunci[i].toLowerCase() === namaKunci) { b = peta[daftarKunci[i]]; break; }
  }
  if (!b) return;
  var g = (ADMIN.teachers || []).filter(function(x) {
    return String(x.username || '').toLowerCase() === namaKunci;
  })[0];
  var samaSemua = true;
  nomorSlotMapel_().forEach(function(n) {
    var tersimpan = normalisasiKelas_(b['kelasMapel' + n]);
    var dikirim = normalisasiKelas_(perSlot[n - 1] || []);
    if (g) g['kelasMapel' + n] = tersimpan;
    if (!himpunanKelasSama_(tersimpan, dikirim)) samaSemua = false;
  });
  if (g) terapkanFilterGuru_();
  var kanon = String(b.mapelAdmin || '').trim();
  if (g && kanon && String(g.mapel || '').trim() !== kanon) {
    g.mapel = kanon;
    terapkanFilterGuru_();
  }
  if (samaSemua) return;
  await hasilInfo_('Batas Kelas Belum Aktif',
    'Akun tersimpan, tetapi server belum menyimpan daftar kelas untuk sebagian mapel. ' +
    'Jalankan migrasi SQL batas kelas 4 mapel di Supabase, lalu ulangi penyimpanan akun ini.',
    [{ label: 'Akun', nilai: String(username) }]);
}

function mapelDiujikan_() {
  var s = ADMIN.settings || {};
  var m = mapelAktifTerpilih_();
  if (!m) m = String(s.mapel || '').trim();
  return m;
}

function soalSeMapelUjian_(soal, mapelUjian) {
  if (!mapelUjian) return true;
  var m = String((soal && soal.mapel) || '').trim();
  if (!m) return true;
  return m.toLowerCase() === String(mapelUjian).toLowerCase();
}
async function deleteAllQuestions() {
  var semua = (DATA_MENTAH.soal || []).slice();
  if (!semua.length) {
    await hasilInfo_('Bank Soal Kosong', 'Tidak ada soal yang dapat dihapus.');
    return;
  }
  var mapelUjian = ADMIN.isAdmin ? '' : mapelDiujikan_();
  var target = semua.filter(function(q) { return ADMIN.isAdmin || soalSeMapelUjian_(q, mapelUjian); });
  var dilewati = semua.length - target.length;
  if (!target.length) {
    await hasilInfo_('Tidak Ada Soal Dalam Cakupan',
      'Tidak ada soal mapel "' + mapelUjian + '" milik Anda. ' + semua.length + ' soal mapel lain tidak dihapus.');
    return;
  }
  var cakupan = ADMIN.isAdmin
    ? 'SELURUH bank soal (' + target.length + ' soal dari semua mapel)'
    : 'Soal milik Anda pada mapel "' + (mapelUjian || 'yang diujikan') + '" (' + target.length + ' soal)';
  var setuju = await konfirmasi_(cakupan + ' akan dihapus permanen, ' +
    'termasuk berkas gambar/video-nya di penyimpanan aplikasi. Soal yang sedang dipakai peserta aktif ' +
    'hanya dinonaktifkan demi menjaga ujian yang berjalan.' +
    (dilewati ? ' ' + dilewati + ' soal mapel lain dilewati (tidak dihapus).' : '') +
    ' Tindakan ini TIDAK dapat dibatalkan.',
    { judul: 'Hapus Semua Soal', nada: 'danger', teksOk: 'Lanjutkan' });
  if (!setuju) return;
  var ketik = await tanya_('Ketik <b>HAPUS</b> (huruf besar) untuk mengkonfirmasi penghapusan ' + escapeAdmin(cakupan.toLowerCase()) + '.',
    { judul: 'Konfirmasi Akhir', label: 'Ketik HAPUS', placeholder: 'HAPUS', teksOk: 'Hapus Permanen' });
  if (ketik === null || String(ketik).trim() !== 'HAPUS') {
    await hasilInfo_('Hapus Dibatalkan', 'Konfirmasi tidak cocok. Bank soal tidak diubah.');
    return;
  }
  if (ADMIN.operationBusy.deleteAll) return;
  ADMIN.operationBusy.deleteAll = true;
  var berhasil = 0;
  var gagalList = [];
  try {
    for (var i = 0; i < target.length; i++) {
      try {
        var payloadHapus = { id_soal: target[i].id_soal };
        if (mapelUjian) payloadHapus.mapel_scope = mapelUjian;
        var r = await adminApi('hapusSoal', payloadHapus);
        if (r && r.success) berhasil += 1;
        else gagalList.push('#' + target[i].id_soal + ': ' + ((r && r.message) || 'ditolak server'));
      } catch (error) {
        gagalList.push('#' + target[i].id_soal + ': ' + (error.message || error));
      }
    }
    await segarkanSenyap_([function() { return loadQuestions(true); }, loadDashboard]);
    var sisa = (DATA_MENTAH.soal || []).length;
    var rincianHapus = [
      { label: 'Dihapus', nilai: String(berhasil) },
      { label: 'Sisa soal', nilai: String(sisa) }
    ];
    if (dilewati) rincianHapus.splice(1, 0, { label: 'Dilewati (mapel lain)', nilai: String(dilewati) });
    if (!gagalList.length) {
      await hasilSukses_('Hapus Massal Selesai', berhasil + ' soal dihapus permanen.', rincianHapus);
    } else {
      await hasilGagal_('Hapus Selesai Sebagian',
        berhasil + ' soal terhapus; ' + gagalList.length + ' gagal. ' + gagalList.slice(0, 5).join('; '));
    }
  } finally {
    ADMIN.operationBusy.deleteAll = false;
  }
}

/* ==================================================================
 * REVISI 2026-09-24 (REVISI 4) — TEMPLATE IMPORT SOAL FORMAT EXCEL
 *
 * Template unduhan kini berupa berkas Excel asli (.xlsx) dengan dua
 * sheet: "SOAL" (header + 7 contoh semua tipe) dan "PETUNJUK"
 * (panduan isi per kolom), dibangun ExcelJS langsung di browser.
 * Struktur kolom mengikuti form edit soal realtime dan memuat kolom
 * `nomor` di antara `id` dan `tipe` sehingga guru/admin tidak perlu
 * menulis nomor di dalam teks pertanyaan. Kolom mapel dihapus: soal
 * hasil import otomatis tersimpan ke bank soal akun ini sesuai mapel
 * yang diampu (dipilih pada dropdown "Mapel tujuan" di kartu Import).
 *
 * REVISI 5 (2026-09-24): kolom `stimulus_gambar` dan `stimulus_video`
 * DIHAPUS dari template — stimulus gambar/video diunggah manual lewat
 * tombol Edit (Edit Soal Realtime) pada Bank Soal. Berkas lama yang masih
 * memuat kolom tersebut tetap dapat diimport (header dibaca per nama).
 * ================================================================== */
var SOAL_TEMPLATE_HEADERS_ = ['id', 'nomor', 'tipe', 'pertanyaan', 'opsi', 'kunci_jawaban', 'poin', 'tingkat', 'aktif'];
var SOAL_TEMPLATE_LEBAR_ = [10, 8, 15, 55, 45, 32, 7, 9, 8];
var SOAL_TEMPLATE_CONTOH_ = [
  ['', 1, 'PG', 'Ibu kota Provinsi Sulawesi Tengah adalah', 'Palu|Poso|Donggala|Morowali', 'A', 10, 'VII', 'YA'],
  ['', 2, 'PGK', 'Tentukan kategori setiap informasi berikut dengan memberi tanda centang pada kolom yang sesuai', 'Alamat lengkap penerima paket|Warna kardus pembungkus paket|Berat paket', 'Informasi Penting,Dapat Diabaikan,Informasi Penting', 10, 'VIII', 'YA'],
  ['', 3, 'PGK', 'Tentukan benar atau salah pernyataan berikut', 'Air mendidih pada 100 derajat Celsius|Es mencair pada 50 derajat Celsius', 'BENAR,SALAH', 10, 'VIII', 'YA'],
  ['', 4, 'PGK_MCMA', 'Pilih bilangan genap berikut', '2|3|4|5', 'A,C', 10, 'VIII', 'YA'],
  ['', 5, 'MENJODOHKAN', 'Jodohkan provinsi dengan ibu kotanya', 'Sulawesi Tengah = Palu|Sulawesi Selatan = Makassar|Sulawesi Utara = Manado', '', 10, 'IX', 'YA'],
  ['', 6, 'ISIAN', 'Hasil dari 12 x 3 adalah', '', '36', 5, 'IX', 'YA'],
  ['', 7, 'URAIAN', 'Jelaskan proses terjadinya hujan', '', 'Menyebutkan evaporasi, kondensasi, presipitasi', 20, 'SEMUA', 'YA']
];
var SOAL_TEMPLATE_PETUNJUK_ = [
  'Isi satu soal pada satu baris di sheet "SOAL". Baris pertama (header) tidak boleh diubah; baris contoh boleh dihapus dan ditimpa data Anda.',
  'id — dikosongkan. Nomor ID soal dibuat otomatis oleh sistem saat soal tersimpan di bank soal.',
  'nomor — nomor soal ditulis DI KOLOM INI (1, 2, 3, ...). Soal disimpan sesuai urutan kolom ini dan nomornya tampil pada kolom NOMOR di tabel Bank Soal. Jangan menulis nomor di dalam kolom pertanyaan (contoh salah: "1. Ibu kota..."; yang benar: "Ibu kota...").',
  'tipe — pilih salah satu: PG, PGK, PGK_MCMA, MENJODOHKAN, ISIAN, URAIAN.',
  'pertanyaan — teks soal. Rumus matematika/IPA boleh ditulis LaTeX, mis. $x^2$ atau $\\frac{a}{b}$; sistem merender otomatis.',
  'opsi — PG & PGK MCMA: pisahkan setiap opsi dengan | (pipa). PGK: pisahkan setiap pernyataan dengan |. MENJODOHKAN: tulis pasangan "pernyataan = jawaban" dan pisahkan antar pasangan dengan |.',
  'kunci_jawaban — PG: satu huruf (A–D). PGK MCMA: beberapa huruf dipisah koma (mis. A,C). PGK kategori: nama kategori tiap pernyataan dipisah koma. MENJODOHKAN: kosongkan. ISIAN/URAIAN: kunci/rubrik singkat.',
  'poin — angka (kosong = 10). tingkat — SEMUA, VII, VIII, atau IX. aktif — YA atau TIDAK.',
  'Stimulus gambar/video — tidak ada kolomnya di template ini. Setelah import, unggah berkas gambar/video lewat tombol Edit (Edit Soal Realtime) pada Bank Soal.',
  'Mata pelajaran — tidak ada kolom mapel. Soal otomatis tersimpan ke bank soal akun Anda sesuai mapel yang diampu (dipilih pada dropdown "Mapel tujuan" di kartu Import Soal).',
  'Simpan berkas tetap berformat .xlsx (jangan diubah ke format lain), lalu tekan "Import Sekarang" di panel admin.',
  'Baris yang tidak lengkap (tipe/pertanyaan/kunci) akan dilewati; rinciannya tampil pada hasil import.'
];

/**
 * Membangun berkas template Excel (.xlsx) di browser memakai ExcelJS.
 * Mengembalikan Blob, atau null bila pustaka ExcelJS belum termuat
 * (panggilannya lalu jatuh ke template CSV cadangan).
 */
async function buatTemplateExcelSoal_() {
  var ExcelJS = window.ExcelJS;
  if (!ExcelJS || !ExcelJS.Workbook) return null;
  var workbook = new ExcelJS.Workbook();
  workbook.creator = 'SIADO';
  workbook.lastModifiedBy = 'SIADO';
  workbook.properties.title = 'Template Import Soal SIADO';
  workbook.properties.description = 'Template import per tipe soal.';

  var specs = [
    { name: 'PG', headers: ['nomor','pertanyaan','opsi_A','opsi_B','opsi_C','opsi_D','kunci_jawaban','poin','tingkat','aktif'], widths: [9,55,24,24,24,24,18,9,12,10] },
    { name: 'PGK', headers: ['nomor','pertanyaan'].concat((function(){var a=[];for(var i=1;i<=10;i++){a.push('pernyataan_'+i,'kunci_'+i);}return a;})()).concat(['poin','tingkat','aktif']), widths: [9,55].concat((function(){var a=[];for(var i=1;i<=10;i++)a.push(30,18);return a;})()).concat([9,12,10]) },
    { name: 'PGK_MCMA', headers: ['nomor','pertanyaan','opsi_A','opsi_B','opsi_C','opsi_D','opsi_E','opsi_F','opsi_G','opsi_H','opsi_I','opsi_J','kunci_jawaban','poin','tingkat','aktif'], widths: [9,55,20,20,20,20,20,20,20,20,20,20,18,9,12,10] },
    { name: 'MENJODOHKAN', headers: ['nomor','pertanyaan'].concat((function(){var a=[];for(var i=1;i<=10;i++)a.push('pasangan_'+i);return a;})()).concat(['poin','tingkat','aktif']), widths: [9,55].concat(Array(10).fill(34)).concat([9,12,10]) },
    { name: 'ISIAN', headers: ['nomor','pertanyaan','kunci_jawaban','poin','tingkat','aktif'], widths: [9,55,45,9,12,10] },
    { name: 'URAIAN', headers: ['nomor','pertanyaan','kunci_jawaban','poin','tingkat','aktif'], widths: [9,55,60,9,12,10] }
  ];
  specs.forEach(function(spec) {
    var sheet = workbook.addWorksheet(spec.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = spec.headers.map(function(h, i) { return { header: h, key: h, width: spec.widths[i] || 18 }; });
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 101, column: spec.headers.length } };
    sheet.getRow(1).height = 30;
    sheet.getRow(1).eachCell(function(cell) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    for (var r = 2; r <= 101; r++) {
      sheet.getRow(r).height = 34;
      sheet.getRow(r).eachCell(function(cell) {
        cell.alignment = { vertical: 'top', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FBFF' } };
      });
    }
    var tipeFormula = '"' + spec.name + '"';
    if (spec.headers.indexOf('tingkat') >= 0) sheet.dataValidations.add('' + String.fromCharCode(65 + spec.headers.indexOf('tingkat')) + '2:' + String.fromCharCode(65 + spec.headers.indexOf('tingkat')) + '101', { type: 'list', allowBlank: true, formula1: '"SEMUA,VII,VIII,IX"' });
    if (spec.headers.indexOf('aktif') >= 0) sheet.dataValidations.add('' + String.fromCharCode(65 + spec.headers.indexOf('aktif')) + '2:' + String.fromCharCode(65 + spec.headers.indexOf('aktif')) + '101', { type: 'list', allowBlank: true, formula1: '"YA,TIDAK"' });
    sheet.getCell('A2').note = 'Isi satu soal per baris. Nomor boleh dikosongkan bila ingin memakai urutan baris.';
    if (spec.headers.indexOf('poin') >= 0) sheet.getCell(1, spec.headers.indexOf('poin') + 1).note = 'Angka nilai soal. Kosong berarti 10.';
    if (spec.name === 'PG') sheet.getCell('C1').note = 'Isi opsi A, B, C, D pada kolom terpisah. Kunci hanya satu huruf.';
    if (spec.name === 'PGK') sheet.getCell('C1').note = 'Isi pernyataan dan kuncinya berpasangan. Contoh kunci: BENAR atau nama kategori.';
    if (spec.name === 'PGK_MCMA') sheet.getCell('C1').note = 'Isi opsi pada kolom terpisah. Kunci dapat berupa A,C,F.';
    if (spec.name === 'MENJODOHKAN') sheet.getCell('C1').note = 'Format pasangan: pernyataan = jawaban.';
  });

  var petunjuk = workbook.addWorksheet('PETUNJUK', { views: [{ state: 'frozen', ySplit: 1 }] });
  petunjuk.columns = [{ width: 6 }, { width: 115 }];
  petunjuk.mergeCells('A1:B1');
  var title = petunjuk.getCell('A1');
  title.value = 'PETUNJUK IMPORT SOAL SIADO';
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  title.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 13 };
  title.alignment = { vertical: 'middle' };
  var guides = [
    'Pilih sheet sesuai tipe soal. Isi satu soal pada satu baris dan jangan mengubah nama header.',
    'Sheet PG: isi opsi A sampai D pada kolom terpisah; kunci_jawaban berisi satu huruf, misalnya A.',
    'Sheet PGK: isi pernyataan_1 sampai pernyataan_10 dan kunci pasangannya pada kunci_1 sampai kunci_10.',
    'Sheet PGK_MCMA: isi opsi A sampai J; kunci_jawaban dapat berisi beberapa huruf, misalnya A,C,F.',
    'Sheet MENJODOHKAN: isi pasangan_1 sampai pasangan_10 dengan format pernyataan = jawaban.',
    'Sheet ISIAN: isi kunci_jawaban sebagai jawaban singkat.',
    'Sheet URAIAN: isi kunci_jawaban sebagai rubrik atau pedoman penilaian.',
    'tingkat dapat diisi SEMUA, VII, VIII, atau IX. aktif dapat diisi YA atau TIDAK.',
    'Simpan tetap sebagai .xlsx. Saat import, pilih mapel tujuan pada panel Admin.',
    'Soal dari seluruh sheet tipe akan digabung dan otomatis masuk ke Bank Soal akun guru sesuai mapel tujuan.',
    'Teks Arab, LaTeX, dan teks dari Word/AI tetap dapat ditempel pada pertanyaan, opsi, dan kunci.'
  ];
  guides.forEach(function(text, i) { petunjuk.getCell(2 + i, 1).value = i + 1; petunjuk.getCell(2 + i, 2).value = text; petunjuk.getCell(2 + i, 2).alignment = { vertical: 'top', wrapText: true }; });
  var buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

async function unduhTemplateSoal() {
  var rincian = [
    { label: 'Pemisah opsi/pernyataan', nilai: 'tanda | (pipa)' },
    { label: 'Nomor soal', nilai: 'kolom khusus antar id dan tipe — jangan ditulis di pertanyaan' },
    { label: 'Tingkat', nilai: 'SEMUA / VII / VIII / IX (kosong = SEMUA)' },
    { label: 'Mapel', nilai: 'otomatis: mapel yang diampu akun ini (dipilih di kartu Import)' },
    { label: 'Stimulus', nilai: 'tidak ada kolom stimulus — unggah gambar/video lewat tombol Edit pada Bank Soal' },
    { label: 'Contoh baris', nilai: String(SOAL_TEMPLATE_CONTOH_.length) + ' contoh (semua tipe soal)' }
  ];
  try {
    var blob = await buatTemplateExcelSoal_();
    if (!blob) throw new Error('Pustaka ExcelJS belum termuat.');
    unduhBlob_(blob, 'template-import-soal.xlsx');
    await hasilSukses_('Template Soal Diunduh (Excel)', '', []);
  } catch (error) {
    var rows = [SOAL_TEMPLATE_HEADERS_].concat(SOAL_TEMPLATE_CONTOH_.map(function(b) {
      return b.map(function(nilai) { return String(nilai === null ? '' : nilai); });
    }));
    unduhCsv_(rows, 'template-import-soal.csv');
    await hasilInfo_('Template Diunduh (CSV cadangan)', '', []);
  }
}

function unduhTemplatePeserta() {
  var rows = [
    ['nama', 'rombel', 'nis'],
    ['Ahmad Fauzan Ramadhan', 'VII A', '2024001'],
    ['Siti Aisyah Putri', 'VII A', '2024002'],
    ['Bagus Prakoso', 'VIII B', '2023015']
  ];
  unduhCsv_(rows, 'template-import-peserta.csv');
  hasilSukses_('Template Peserta Diunduh',
    'Berkas template tersimpan di folder unduhan perangkat Anda. Isi kolom nama, rombel, dan NIS lalu simpan sebagai CSV UTF-8.', [
      { label: 'Nama berkas', nilai: 'template-import-peserta.csv' },
      { label: 'Kolom wajib', nilai: 'nama, rombel' },
      { label: 'Kolom opsional', nilai: 'nis' }
    ]);
}

/* ==================================================================
 * EXPORT BANK SOAL KE EXCEL (REVISI 2026-10-02)
 *
 * Menambah tombol "Export Soal" pada kartu Bank Soal (menu Kelola Soal),
 * dan kartu "Export Bank Soal" pada menu Export Laporan. Fitur ini dipakai
 * bersama oleh akun Guru Mapel dan Proktor/Admin karena keduanya memakai
 * panel ini — guru otomatis menerima bank soal sesuai hak aksesnya.
 *
 * Berkas .xlsx berisi sampai enam lembar:
 *   1. BANK SOAL       — tabel rapi dengan URUTAN KOLOM SAMA seperti tabel
 *                        Bank Soal di panel (ID, Nomor, Tipe, Mapel,
 *                        Pertanyaan, Kelas, Opsi/Kunci, Stimulus, Poin,
 *                        Status), tetapi tanpa pemotongan teks.
 *   2. RINCIAN & KUNCI — satu baris per butir: pertanyaan, seluruh opsi,
 *                        kunci jawaban, keterangan stimulus, tautan gambar/
 *                        video yang bisa diklik, dan gambar mini stimulus.
 *   3. GAMBAR STIMULUS — gambar stimulus disematkan langsung ke berkas
 *                        (dilewati bila pilihannya dimatikan).
 *   4. PGK KATEGORI    — tabel asli: tiap pernyataan + kolom tiap kategori
 *                        bertanda centang (√) pada kategori yang benar.
 *   5. MENJODOHKAN     — tabel asli dua kolom: pernyataan → pasangan.
 *   6. REKAP           — jumlah soal per mapel + kelas beserta sebaran tipe
 *                        soal, status aktif/nonaktif, dan total poin.
 *
 * Data selalu diminta ulang ke server (action getAllSoal) supaya berkas yang
 * diunduh memuat bank soal terkini; bila permintaan gagal, dipakai data yang
 * sudah termuat di panel. Mode "sesuai filter" mengikuti filter Bank Soal
 * yang sedang aktif (mapel, kelas, tipe, status, dan kata kunci pencarian).
 * Nomor soal tetap dihitung dari SELURUH bank soal (per mapel + kelas) agar
 * sama dengan kolom Nomor pada panel, meski hasil export sedang difilter.
 * ================================================================== */

var EXCEL_BANK_SOAL_HEADER_ = ['ID', 'Nomor', 'Tipe', 'Mapel', 'Pertanyaan', 'Kelas', 'Opsi / Kunci', 'Stimulus', 'Poin', 'Status'];
var EXCEL_BANK_SOAL_LEBAR_ = [9, 9, 16, 20, 62, 9, 60, 12, 8, 12];
var EXCEL_BANK_SOAL_RATA_ = ['tengah', 'tengah', 'tengah', 'tengah', 'kiri', 'tengah', 'kiri', 'tengah', 'tengah', 'tengah'];

var EXCEL_BANK_RINCIAN_HEADER_ = ['No', 'ID', 'Nomor', 'Tipe', 'Mapel', 'Kelas', 'Poin', 'Status',
  'Pertanyaan', 'Opsi', 'Kunci Jawaban', 'Stimulus', 'Deskripsi Stimulus', 'Gambar (tautan)', 'Video (tautan)', 'Keterangan Media'];
var EXCEL_BANK_RINCIAN_LEBAR_ = [6, 8, 8, 16, 20, 9, 7, 11, 52, 52, 36, 13, 40, 20, 20, 34];
var EXCEL_BANK_RINCIAN_RATA_ = ['tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah',
  'kiri', 'kiri', 'kiri', 'tengah', 'kiri', 'tengah', 'tengah', 'kiri'];

/* Lembar "Gambar Stimulus" — gambarnya benar-benar disisipkan ke dalam berkas. */
var EXCEL_BANK_GAMBAR_HEADER_ = ['No', 'ID', 'Nomor', 'Tipe', 'Mapel', 'Kelas', 'Pertanyaan (ringkas)',
  'Gambar Stimulus', 'Keterangan Gambar', 'Deskripsi Stimulus', 'Tautan Gambar', 'Tautan Video'];
var EXCEL_BANK_GAMBAR_LEBAR_ = [6, 8, 8, 15, 20, 8, 44, 46, 28, 40, 22, 22];
var EXCEL_BANK_GAMBAR_RATA_ = ['tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'kiri',
  'tengah', 'kiri', 'kiri', 'tengah', 'tengah'];

/* Batas pengambilan gambar stimulus dari internet (menjaga ukuran berkas & waktu proses). */
var EXPORT_GAMBAR_LEBAR_MAKS_ = 320;      // px, lebar gambar di dalam Excel
var EXPORT_GAMBAR_TINGGI_MAKS_ = 210;     // px, tinggi gambar di dalam Excel
var EXPORT_GAMBAR_KUALITAS_ = 0.82;       // mutu JPEG hasil pengecilan
var EXPORT_GAMBAR_MAKS_BUTIR_ = 150;      // paling banyak gambar yang disisipkan
var EXPORT_GAMBAR_MAKS_MB_ = 40;          // batas total ukuran gambar mentah
var EXPORT_GAMBAR_BATAS_MS_ = 15000;      // batas waktu unduh satu gambar
var EXPORT_GAMBAR_BATAS_PROSES_MS_ = 12000;  // batas waktu pengolahan (kecilkan) satu gambar
var EXPORT_GAMBAR_KONKUREN_ = 4;          // banyak unduhan bersamaan
var EXPORT_GAMBAR_MINI_LEBAR_ = 150;      // px, gambar mini di lembar Rincian & Kunci
var EXPORT_GAMBAR_MINI_TINGGI_ = 105;     // px, batas tinggi gambar mini

/* Preferensi pengguna: sisipkan gambar stimulus? (diingat di peramban) */
var EXPORT_GAMBAR_KUNCI_PREF_ = 'siado-export-bank-soal-gambar';

/** Preferensi "sisipkan gambar stimulus" (bawaan: aktif). */
function prefGambarStimulusExcel_() {
  try {
    var nilai = window.localStorage.getItem(EXPORT_GAMBAR_KUNCI_PREF_);
    return nilai === null ? true : nilai === '1';
  } catch (galat) { return true; }
}

/** Menyimpan preferensi "sisipkan gambar stimulus". */
function simpanPrefGambarStimulusExcel_(aktif) {
  try { window.localStorage.setItem(EXPORT_GAMBAR_KUNCI_PREF_, aktif ? '1' : '0'); } catch (galat) { /* abaikan */ }
}

var EXCEL_BANK_REKAP_HEADER_ = ['Mapel', 'Kelas', 'Jumlah Soal', 'PG', 'PGK Kategori', 'PGK MCMA', 'Menjodohkan',
  'Isian', 'Uraian', 'Aktif', 'Nonaktif', 'Total Poin'];
var EXCEL_BANK_REKAP_LEBAR_ = [28, 11, 13, 8, 14, 12, 14, 9, 9, 9, 11, 12];
var EXCEL_BANK_REKAP_RATA_ = ['kiri', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'tengah'];

/* ------------------- TEKS: HTML KAYA -> SEL EXCEL ------------------- */

/** Mengubah entitas HTML umum menjadi karakter aslinya (tanpa bantuan DOM). */
function ungkapEntitasExcel_(teks) {
  var peta = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
    ldquo: '\u201C', rdquo: '\u201D', lsquo: '\u2018', rsquo: '\u2019',
    ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', bull: '\u2022',
    deg: '\u00B0', times: '\u00D7', divide: '\u00F7', minus: '\u2212',
    laquo: '\u00AB', raquo: '\u00BB', middot: '\u00B7', copy: '\u00A9',
    reg: '\u00AE', trade: '\u2122', euro: '\u20AC', pound: '\u00A3', yen: '\u00A5'
  };
  return String(teks === undefined || teks === null ? '' : teks)
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, function(utuh, kode) {
      if (kode.charAt(0) === '#') {
        var angka = kode.charAt(1).toLowerCase() === 'x'
          ? parseInt(kode.slice(2), 16) : parseInt(kode.slice(1), 10);
        return (!angka || angka < 32 || angka > 1114111) ? '' : String.fromCodePoint(angka);
      }
      var nilai = peta[kode.toLowerCase()];
      return nilai === undefined ? utuh : nilai;
    });
}

/**
 * Merapikan teks hasil konversi: spasi berlebih, tanda pipa (pemisah sel
 * tabel) dirapatkan, pipa di ujung baris dibuang, dan baris kosong beruntun
 * dikurangi. Dipakai untuk semua sel teks pada lembar Excel.
 */
function rapikanTeksExcel_(teks) {
  var keluaran = [];
  String(teks === undefined || teks === null ? '' : teks).replace(/\r\n?/g, '\n').split('\n').forEach(function(baris) {
    var bersih = String(baris)
      .replace(/[ \t]+/g, ' ')
      .replace(/(\s*\|\s*)+/g, ' | ')
      .replace(/^\s*\|\s*/, '')
      .replace(/\s*\|\s*$/, '')
      .trim();
    if (!bersih && (!keluaran.length || keluaran[keluaran.length - 1] === '')) return;
    keluaran.push(bersih);
  });
  while (keluaran.length && keluaran[keluaran.length - 1] === '') keluaran.pop();
  return keluaran.join('\n');
}

/**
 * Mengubah HTML kaya (pertanyaan, opsi, kunci) menjadi teks multi-baris yang
 * rapi untuk sel Excel: <br> dan batas paragraf menjadi baris baru, daftar
 * memakai penanda "• ", sel tabel dipisah " | ". Rumus yang tersimpan sebagai
 * potongan LaTeX tetap tampil sebagai teks rumusnya (bukan gambar).
 */
function teksExcelDariHtml_(html) {
  var s = String(html === undefined || html === null ? '' : html);
  if (!/<[a-zA-Z][^>]*>/.test(s)) return rapikanTeksExcel_(ungkapEntitasExcel_(s));
  s = s
    .replace(/<\s*(script|style|noscript)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*hr\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n\u2022 ')
    .replace(/<\s*(td|th)[^>]*>/gi, ' | ')
    .replace(/<\s*\/\s*(p|div|ul|ol|tr|table|h[1-6]|blockquote|section|article|figure)\s*>/gi, '\n')
    .replace(/<\s*(img|svg|iframe|video|audio)[^>]*>/gi, ' [media] ')
    .replace(/<[^>]*>/g, '');
  return rapikanTeksExcel_(ungkapEntitasExcel_(s));
}

/** Angka poin soal yang aman dipakai pada Excel (angka >= 0, tanpa NaN). */
function angkaPoinExcel_(nilai) {
  var angka = Number(String(nilai === undefined || nilai === null ? '' : nilai).replace(',', '.'));
  if (!isFinite(angka) || angka < 0) return 0;
  return Math.round(angka * 100) / 100;
}

/* ------------------- ISI KOLOM PER BUTIR SOAL ------------------- */

/** Penanda opsi pada Excel: huruf untuk PG/PGK MCMA, nomor untuk tipe lain. */
function penandaOpsiExcel_(question, option, index) {
  var tipe = String(question.tipe || '').toUpperCase();
  if (tipe === 'PG' || tipe === 'PGK_MCMA') return String(option.label || String.fromCharCode(65 + index));
  return String(index + 1);
}

/** Seluruh opsi satu soal, satu opsi per baris ("A. teks" / "1. teks = pasangan"). */
function opsiExcelBankSoal_(question) {
  var opsi = Array.isArray(question.opsi) ? question.opsi : [];
  return opsi.map(function(option, index) {
    var teks = teksExcelDariHtml_(option.text) || '-';
    var pasangan = teksExcelDariHtml_(option.pasangan);
    return penandaOpsiExcel_(question, option, index) + '. ' + teks + (pasangan ? ' = ' + pasangan : '');
  }).join('\n');
}

/**
 * Kunci jawaban satu soal sebagai teks multi-baris, tanpa pemotongan:
 * PG/PGK MCMA: huruf dipisah koma; PGK Kategori: nomor pernyataan + kategori;
 * Menjodohkan: pasangan per nomor; Isian/Uraian: kunci atau rubrik.
 */
function kunciExcelBankSoal_(question) {
  /* Kunci teks menurut tipe soal, lalu ditambah tautan gambar kunci
     (bila ada) supaya gambar tidak hilang pada berkas Excel. */
  var dasar = (function() {
  var tipe = String(question.tipe || '').toUpperCase();
  var opsi = Array.isArray(question.opsi) ? question.opsi : [];
  var kunci = question.kunci_jawaban;

  if (tipe === 'PG' || tipe === 'PGK_MCMA') {
    var pilihan = kunciTeruraiBankSoal_(kunci);
    var daftar = Array.isArray(pilihan) ? pilihan : String(kunci === undefined || kunci === null ? '' : kunci).split(',');
    var huruf = daftar.map(function(k) { return String(k === undefined || k === null ? '' : k).trim(); })
      .filter(Boolean).join(', ');
    return huruf || '-';
  }
  if (tipe === 'PGK') {
    var peta = kunciTeruraiBankSoal_(kunci);
    var larik = Array.isArray(peta) ? peta : null;
    if (!opsi.length) return teksExcelDariHtml_(typeof kunci === 'string' ? kunci : '') || '-';
    return opsi.map(function(option, index) {
      var nilai;
      if (larik) nilai = larik[index];
      else if (peta) {
        nilai = peta[option.id !== undefined ? option.id : String(index)];
        if (nilai === undefined) nilai = peta[String(index)];
      }
      return (index + 1) + '. ' + (String(nilai === undefined || nilai === null ? '' : nilai).trim() || '-');
    }).join('\n');
  }
  if (tipe === 'MENJODOHKAN') {
    var jodoh = kunciTeruraiBankSoal_(kunci) || {};
    if (!opsi.length) {
      return Object.keys(jodoh).map(function(id) {
        return id + ' = ' + teksExcelDariHtml_(jodoh[id]);
      }).join('\n') || '-';
    }
    return opsi.map(function(option, index) {
      var pasangan = (jodoh[option.id] !== undefined && jodoh[option.id] !== '') ? jodoh[option.id] : option.pasangan;
      return (index + 1) + '. ' + (teksExcelDariHtml_(option.text) || '-') + ' = ' + (teksExcelDariHtml_(pasangan) || '-');
    }).join('\n');
  }
  var teks = (kunci === undefined || kunci === null || typeof kunci === 'object') ? '' : String(kunci);
  return teksExcelDariHtml_(teks) || '-';
  })();
  var tautan = teksTautanGambarKunci_(question);
  if (!tautan) return dasar;
  return String(dasar || '').replace(/\s+$/, '') + '\n' + tautan;
}

/** Sel "Opsi / Kunci" untuk lembar BANK SOAL — mengikuti bentuk tabel panel. */
function selOpsiKunciExcel_(question) {
  var opsi = opsiExcelBankSoal_(question);
  var kunci = kunciExcelBankSoal_(question);
  var panjang = kunci.indexOf('\n') !== -1 || kunci.length > 44;
  return (opsi ? opsi + '\n' : '') + (panjang ? 'Kunci :\n' : 'Kunci : ') + kunci;
}

/** Jenis stimulus: "Gambar", "Video", "Gambar & Video", atau "-". */
function selStimulusExcel_(question) {
  var jenis = [];
  if (question.stimulus_gambar) jenis.push('Gambar');
  if (question.stimulus_video) jenis.push('Video');
  return jenis.length ? jenis.join(' & ') : '-';
}

/** URL stimulus yang sah dipakai sebagai tautan Excel (harus http/https). */
/** Semua URL gambar kunci/rubrik sebuah soal (semua tipe soal). */
function urlGambarKunciExcel_(question) {
  var hasil = [];
  SRich.kunciGambarParse(question && question.pertanyaan).forEach(function(item) {
    var bersih = urlStimulusExcel_(item.url);
    if (bersih && hasil.indexOf(bersih) === -1) hasil.push(bersih);
  });
  return hasil;
}

/** Rincian gambar kunci/rubrik untuk lembar "Gambar Kunci". */
function entriGambarKunciExcel_(question) {
  return SRich.kunciGambarParse(question && question.pertanyaan).map(function(item) {
    return { alt: item.alt || '', url: item.url };
  });
}

/** Baris teks tautan gambar kunci (dipakai pada sel kunci di lembar Excel). */
function teksTautanGambarKunci_(question) {
  return urlGambarKunciExcel_(question).map(function(url) {
    return 'Gambar kunci: ' + url;
  }).join('\n');
}

/** Semua URL gambar yang dilampirkan pada opsi/pernyataan/kategori/pasangan. */
/** Judul kolom lembar "Gambar Opsi". */
function opsiGambarHeaderExcel_() {
  return ['No.', 'Mapel', 'Kelas', 'Tipe', 'Bagian', 'Teks Bagian', 'Keterangan Gambar', 'Gambar (tautan)'];
}

function urlGambarOpsiExcel_(question) {
  var hasil = [];
  var tambah = function(url) {
    var bersih = urlStimulusExcel_(url);
    if (bersih && hasil.indexOf(bersih) === -1) hasil.push(bersih);
  };
  (question && Array.isArray(question.opsi) ? question.opsi : []).forEach(function(op) {
    if (!op) return;
    tambah(op.gambar);
    tambah(op.pasanganGambar);
    gambarDariHtml_(op.text).forEach(tambah);
  });
  /* Gambar kategori PGK disimpan pada penanda pertanyaan (urutan = urutan kategori). */
  var info = SRich.pgkCategories ? SRich.pgkCategories(question) : null;
  ((info && info.kategoriInfo) || []).forEach(function(kat) { tambah(kat && kat.gambar); });
  return hasil;
}

/** Benar bila soal memuat gambar pada opsi/pernyataan/kategori/pasangan. */
function soalPunyaGambarOpsiExcel_(question) {
  return urlGambarOpsiExcel_(question).length > 0;
}

/** Rincian gambar opsi sebuah soal untuk lembar "Gambar Opsi" pada Excel. */
function entriGambarOpsiExcel_(question) {
  var tipe = String((question && question.tipe) || '').toUpperCase();
  var daftar = [];
  var info = SRich.pgkCategories ? SRich.pgkCategories(question) : null;
  if (tipe === 'PGK') {
    ((info && info.kategoriInfo) || []).forEach(function(kat, i) {
      if (kat && kat.gambar) {
        daftar.push({ bagian: 'Kategori ' + (i + 1), teks: kat.nama, alt: kat.alt || '', url: kat.gambar });
      }
    });
  }
  (question && Array.isArray(question.opsi) ? question.opsi : []).forEach(function(op, i) {
    if (!op) return;
    if (op.gambar && op.gambarJenis !== 'teks') {
      daftar.push({ bagian: 'Opsi ' + String.fromCharCode(65 + i), teks: SRich.stripHtml(op.text || '') || '(gambar saja)', alt: op.alt || '', url: op.gambar });
    }
    if (op.pasanganGambar && op.pasanganJenis !== 'teks') {
      daftar.push({ bagian: 'Pasangan ' + (i + 1), teks: SRich.stripHtml(op.pasangan || '') || '(gambar saja)', alt: op.pasanganAlt || '', url: op.pasanganGambar });
    }
    if (tipe !== 'MENJODOHKAN') {
      gambarDariHtml_(op.text).forEach(function(u) {
        daftar.push({ bagian: (tipe === 'PGK' ? 'Pernyataan ' : 'Opsi ') + (i + 1), teks: SRich.stripHtml(op.text || ''), alt: '', url: u });
      });
    }
  });
  return daftar;
}

function urlStimulusExcel_(nilai) {
  var url = String(nilai === undefined || nilai === null ? '' : nilai).trim();
  return /^https?:\/\//i.test(url) ? url : '';
}

/** Keterangan (teks alternatif) gambar/video untuk kolom tersendiri. */
function selKeteranganMediaExcel_(question) {
  var baris = [];
  if (question.stimulus_alt) baris.push('Gambar: ' + teksExcelDariHtml_(question.stimulus_alt));
  if (question.stimulus_video_alt) baris.push('Video: ' + teksExcelDariHtml_(question.stimulus_video_alt));
  return baris.join('\n') || '-';
}

/** Menjadikan satu sel Excel bertautan (biru, bergaris bawah, bisa diklik). */
function pasangTautanExcel_(sel, url, teks) {
  if (!url) { sel.value = '-'; return; }
  sel.value = { text: teks || url, hyperlink: url, tooltip: url };
  sel.font = { name: 'Aptos', size: 10, color: { argb: 'FF1F6FEB' }, underline: true };
  sel.alignment = { horizontal: 'center', vertical: 'top', wrapText: true };
}

/** Benar bila soal punya stimulus gambar atau video. */
function soalPunyaStimulusExcel_(question) {
  return !!(question && (question.stimulus_gambar || question.stimulus_video));
}

/** Satu baris lembar BANK SOAL (urutan kolom sama dengan tabel panel). */
function barisExcelBankSoal_(question, nomor) {
  return [
    '#' + String(question.id_soal === undefined || question.id_soal === null ? '-' : question.id_soal),
    nomor ? String(nomor) : '-',
    labelTipeBankSoal_(question.tipe),
    String(question.mapel || '-'),
    teksExcelDariHtml_(question.pertanyaan) || '-',
    tingkatDariNilai_(question.tingkat),
    selOpsiKunciExcel_(question),
    selStimulusExcel_(question),
    angkaPoinExcel_(question.poin),
    question.aktif ? 'AKTIF' : 'NONAKTIF'
  ];
}

/** Satu baris lembar RINCIAN & KUNCI (kolom terpisah, teks penuh). */
function barisRincianBankSoal_(question, nomor, urutan) {
  return [
    urutan,
    String(question.id_soal === undefined || question.id_soal === null ? '-' : question.id_soal),
    nomor ? String(nomor) : '-',
    labelTipeBankSoal_(question.tipe),
    String(question.mapel || '-'),
    tingkatDariNilai_(question.tingkat),
    angkaPoinExcel_(question.poin),
    question.aktif ? 'AKTIF' : 'NONAKTIF',
    teksExcelDariHtml_(question.pertanyaan) || '-',
    opsiExcelBankSoal_(question) || '-',
    kunciExcelBankSoal_(question) || '-',
    selStimulusExcel_(question),
    teksExcelDariHtml_(question.stimulus_deskripsi) || '-',
    urlStimulusExcel_(question.stimulus_gambar) || '-',
    urlStimulusExcel_(question.stimulus_video) || '-',
    selKeteranganMediaExcel_(question)
  ];
}

/** Satu baris lembar GAMBAR STIMULUS (gambar disisipkan mengambang di kolomnya). */
function barisGambarStimulusExcel_(question, nomor, urutan) {
  return [
    urutan,
    String(question.id_soal === undefined || question.id_soal === null ? '-' : question.id_soal),
    nomor ? String(nomor) : '-',
    labelTipeBankSoal_(question.tipe),
    String(question.mapel || '-'),
    tingkatDariNilai_(question.tingkat),
    truncate(teksExcelDariHtml_(question.pertanyaan) || '-', 220),
    question.stimulus_gambar ? '' : '(tanpa gambar — hanya video)',
    question.stimulus_alt ? teksExcelDariHtml_(question.stimulus_alt) : '-',
    teksExcelDariHtml_(question.stimulus_deskripsi) || '-',
    urlStimulusExcel_(question.stimulus_gambar) || '-',
    urlStimulusExcel_(question.stimulus_video) || '-'
  ];
}

/** Peringkat kelas untuk pengurutan rekap: VII, VIII, IX, lalu SEMUA. */
function peringkatKelasExcel_(kelas) {
  return { VII: 1, VIII: 2, IX: 3 }[String(kelas || '').toUpperCase()] || 4;
}

/** Rekap jumlah soal per mapel + kelas (sebaran tipe, status, dan total poin). */
function rekapExcelBankSoal_(rows) {
  var peta = {};
  (rows || []).forEach(function(question) {
    var mapel = String(question.mapel || '(tanpa mapel)').trim() || '(tanpa mapel)';
    var kelas = tingkatDariNilai_(question.tingkat);
    var kunci = mapel.toLowerCase() + '|' + kelas;
    var item = peta[kunci];
    if (!item) item = peta[kunci] = { mapel: mapel, kelas: kelas, jumlah: 0, tipe: {}, aktif: 0, nonaktif: 0, poin: 0 };
    item.jumlah++;
    var tipe = String(question.tipe || '').toUpperCase();
    item.tipe[tipe] = (item.tipe[tipe] || 0) + 1;
    if (question.aktif) item.aktif++; else item.nonaktif++;
    item.poin += angkaPoinExcel_(question.poin);
  });
  return Object.keys(peta).map(function(kunci) { return peta[kunci]; }).sort(function(a, b) {
    var nama = String(a.mapel).localeCompare(String(b.mapel), 'id');
    if (nama !== 0) return nama;
    return peringkatKelasExcel_(a.kelas) - peringkatKelasExcel_(b.kelas);
  });
}

/** Satu baris lembar REKAP dari satu kelompok mapel + kelas. */
function barisRekapExcel_(item) {
  var tipe = item.tipe || {};
  return [
    item.mapel, item.kelas, item.jumlah,
    tipe.PG || 0, tipe.PGK || 0, tipe.PGK_MCMA || 0, tipe.MENJODOHKAN || 0, tipe.ISIAN || 0, tipe.URAIAN || 0,
    item.aktif, item.nonaktif, item.poin
  ];
}

/** Kode tipe soal untuk pewarnaan (label tabel -> kode penyimpanan). */
function kodeTipeExcel_(question) {
  var tipe = String((question && question.tipe) || '').toUpperCase();
  return { PG: 'PG', PGK: 'PGK', PGK_MCMA: 'PGK_MCMA', MENJODOHKAN: 'MENJODOHKAN', ISIAN: 'ISIAN', URAIAN: 'URAIAN' }[tipe] || '';
}

/* ------------------- TABEL PGK KATEGORI & MENJODOHKAN ------------------- */

/**
 * Daftar kategori sebuah soal PGK: dari penanda tersembunyi pada pertanyaan
 * (dibuat editor panel), lalu nilai unik kunci jawaban (larik/objek/teks
 * berkoma), dan terakhir bawaan BENAR/SALAH untuk soal lama.
 */
function kategoriPgkExcel_(question) {
  var dariMarker = (window.SRich && SRich.pgkMarkerParse) ? SRich.pgkMarkerParse(question.pertanyaan) : null;
  if (dariMarker && dariMarker.length >= 2) return dariMarker;
  var kunci = kunciTeruraiBankSoal_(question.kunci_jawaban);
  var unik = [];
  function tambah(nilai) {
    var teks = String(nilai === undefined || nilai === null ? '' : nilai).trim();
    if (teks && unik.indexOf(teks) === -1) unik.push(teks);
  }
  if (Array.isArray(kunci)) kunci.forEach(tambah);
  else if (kunci && typeof kunci === 'object') {
    Object.keys(kunci).sort(bandingIdSoal_).forEach(function(k) { tambah(kunci[k]); });
  } else if (typeof question.kunci_jawaban === 'string' && question.kunci_jawaban.indexOf(',') !== -1) {
    question.kunci_jawaban.split(',').forEach(tambah);
  }
  return unik.length >= 2 ? unik : ['BENAR', 'SALAH'];
}

/**
 * Urai soal PGK menjadi tabel: { kategori: [...], baris: [{ pernyataan, kunci }] }.
 * Nilai kunci boleh berbentuk larik (urut pernyataan) atau objek (per id).
 */
function uraiPgkKategoriExcel_(question) {
  var opsi = Array.isArray(question.opsi) ? question.opsi : [];
  var kategori = kategoriPgkExcel_(question);
  var kunci = kunciTeruraiBankSoal_(question.kunci_jawaban);
  var larik = Array.isArray(kunci) ? kunci : null;
  var peta = (!larik && kunci && typeof kunci === 'object') ? kunci : null;
  var tunggal = (!larik && !peta) ? String(question.kunci_jawaban === undefined || question.kunci_jawaban === null ? '' : question.kunci_jawaban) : '';
  function nilaiKunci(option, index) {
    if (larik) return larik[index];
    if (peta) {
      var nilai = peta[option && option.id !== undefined ? option.id : String(index)];
      if (nilai === undefined) nilai = peta[String(index)];
      return nilai;
    }
    var potongan = tunggal.split(',');
    return potongan.length > 1 ? potongan[index] : tunggal;
  }
  var baris = opsi.map(function(option, index) {
    var nilai = nilaiKunci(option, index);
    return {
      pernyataan: teksExcelDariHtml_(option.text) || '-',
      kunci: String(nilai === undefined || nilai === null ? '' : nilai).trim()
    };
  });
  // Soal lama tanpa daftar pernyataan: pakai pasangan id -> kategori pada kunci.
  if (!baris.length && peta) {
    baris = Object.keys(peta).sort(bandingIdSoal_).map(function(id) {
      return { pernyataan: 'Pernyataan ' + id, kunci: String(peta[id] === undefined || peta[id] === null ? '' : peta[id]).trim() };
    });
  }
  var infoPgk = SRich.pgkCategories ? SRich.pgkCategories(question) : null;
  return { kategori: kategori, baris: baris, labelKiri: String((infoPgk && infoPgk.labelKiri) || '').trim() || 'Pernyataan' };
}

/** Urai soal Menjodohkan menjadi tabel: [{ pernyataan, pasangan }]. */
function uraiMenjodohkanExcel_(question) {
  var opsi = Array.isArray(question.opsi) ? question.opsi : [];
  var jodoh = kunciTeruraiBankSoal_(question.kunci_jawaban) || {};
  /* Lampiran berupa TEKS/tautan ikut ditulis pada selnya (gambar ditangani
     lembar "Gambar Opsi"), supaya tidak ada isi soal yang hilang. */
  function gabungLampiranTeks(teksUtama, lampiran, jenis) {
    var isi = String(lampiran || '').trim();
    var dasar = String(teksUtama || '').trim();
    if (jenis === 'teks' && isi) return dasar ? dasar + '\n' + isi : isi;
    return dasar;
  }
  var baris = opsi.map(function(option) {
    var pasangan = (jodoh[option.id] !== undefined && jodoh[option.id] !== '') ? jodoh[option.id] : option.pasangan;
    return {
      pernyataan: gabungLampiranTeks(teksExcelDariHtml_(option.text), option.gambar, option.gambarJenis) || '-',
      pasangan: gabungLampiranTeks(teksExcelDariHtml_(pasangan), option.pasanganGambar, option.pasanganJenis) || '-'
    };
  });
  // Soal lama tanpa daftar pernyataan: tampilkan pasangan dari kunci saja.
  if (!baris.length) {
    baris = Object.keys(jodoh).sort(bandingIdSoal_).map(function(id) {
      return { pernyataan: 'Pernyataan ' + id, pasangan: teksExcelDariHtml_(jodoh[id]) || '-' };
    });
  }
  var opsiLabel = (opsi[0] || {});
  var labelKiriExcel = String(opsiLabel.labelKiri || '').trim() || 'Pernyataan';
  var labelKananExcel = String(opsiLabel.labelKanan || '').trim() || 'Pasangan Jawaban';
  return { baris: baris, labelKiri: labelKiriExcel, labelKanan: labelKananExcel, pasangan: true };
}

/**
 * Membangun lembar berisi tabel asli untuk tipe soal khusus: setiap butir
 * menjadi satu blok — judul blok, pertanyaan, baris header tabel, lalu baris
 * data (pernyataan + kunci). Dipakai lembar "PGK Kategori" dan "Menjodohkan".
 */
function tambahSheetKunciKhususExcel_(workbook, opsi) {
  var maxKolom = opsi.maxKolom;
  var kolomAkhir = nomorKolomExcel_(maxKolom);
  var sheet = workbook.addWorksheet(opsi.nama, {
    properties: { defaultRowHeight: 18 },
    pageSetup: {
      orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      printTitlesRow: '1:2',
      margins: { left: 0.25, right: 0.25, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 }
    },
    views: [{ state: 'frozen', ySplit: 2, showGridLines: false }]
  });
  sheet.columns = opsi.lebar.map(function(lebar) { return { width: lebar }; });

  /* Judul lembar + keterangan (dua baris pertama, diulang saat dicetak). */
  sheet.mergeCells(1, 1, 1, maxKolom);
  sheet.mergeCells(2, 1, 2, maxKolom);
  var selJudul = sheet.getCell(1, 1);
  selJudul.value = opsi.judul;
  selJudul.font = { name: 'Aptos Display', size: 15, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.putih } };
  selJudul.fill = warnaPolaExcel_(opsi.warna);
  selJudul.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 32;
  var selInfo = sheet.getCell(2, 1);
  selInfo.value = opsi.info;
  selInfo.font = { name: 'Aptos', size: 10, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
  selInfo.fill = warnaPolaExcel_(opsi.aksen);
  selInfo.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  sheet.getRow(2).height = 24;
  sheet.getRow(3).height = 8;

  var lebarTotal = opsi.lebar.reduce(function(jumlah, nilai) { return jumlah + nilai; }, 0);
  (opsi.blok || []).forEach(function(blok) {
    /* Baris 1 blok: identitas butir soal. */
    var barisJudul = sheet.addRow([blok.judul]);
    sheet.mergeCells(barisJudul.number, 1, barisJudul.number, maxKolom);
    barisJudul.height = 22;
    var selBlok = barisJudul.getCell(1);
    selBlok.font = { name: 'Aptos', size: 11, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.putih } };
    selBlok.fill = warnaPolaExcel_(opsi.warna);
    selBlok.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };

    /* Baris 2 blok: pertanyaan (digabung seluruh kolom). */
    if (blok.pertanyaan) {
      var barisTanya = sheet.addRow([blok.pertanyaan]);
      sheet.mergeCells(barisTanya.number, 1, barisTanya.number, maxKolom);
      barisTanya.height = tinggiBarisExcelBankSoal_([blok.pertanyaan], [lebarTotal], 20);
      var selTanya = barisTanya.getCell(1);
      selTanya.font = { name: 'Aptos', size: 10, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
      selTanya.fill = warnaPolaExcel_(opsi.aksen);
      selTanya.alignment = { horizontal: 'left', vertical: 'top', wrapText: true, indent: 1 };
      selTanya.border = garisExcel_(GAYA_EXCEL_LAPORAN.garisLembut);
    }

    /* Baris 3 blok: header tabel (kolom pernyataan + kolom kategori). */
    var barisHeader = sheet.addRow(blok.header);
    barisHeader.height = 26;
    for (var kolom = 1; kolom <= maxKolom; kolom++) {
      var selHeader = barisHeader.getCell(kolom);
      selHeader.font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.putih } };
      selHeader.fill = warnaPolaExcel_(opsi.warnaBlok || opsi.warna);
      selHeader.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      selHeader.border = garisExcel_(opsi.warna);
    }

    /* Baris data: satu baris per pernyataan. */
    blok.baris.forEach(function(nilai, indeks) {
      var baris = sheet.addRow(nilai);
      baris.height = tinggiBarisExcelBankSoal_(nilai, opsi.lebar, 20);
      for (var k = 1; k <= maxKolom; k++) {
        var sel = baris.getCell(k);
        var rata = (blok.rata || [])[k - 1];
        sel.font = { name: 'Aptos', size: 10, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
        sel.alignment = { horizontal: rata === 'kiri' ? 'left' : 'center', vertical: 'top', wrapText: true };
        sel.border = garisExcel_(GAYA_EXCEL_LAPORAN.garisLembut);
        if (indeks % 2 === 1) sel.fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.abuMuda);
      }
      if (blok.hias) blok.hias(baris, nilai, indeks, sheet);
    });

    var pemisah = sheet.addRow([]);
    pemisah.height = 9;
  });

  var barisRingkasan = sheet.addRow([opsi.ringkasan || '']);
  sheet.mergeCells(barisRingkasan.number, 1, barisRingkasan.number, maxKolom);
  barisRingkasan.height = 26;
  var selRingkasan = barisRingkasan.getCell(1);
  selRingkasan.font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
  selRingkasan.fill = warnaPolaExcel_(opsi.aksen);
  selRingkasan.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  selRingkasan.border = garisExcel_(opsi.warna);

  var barisCatatan = sheet.addRow([opsi.catatan || 'Dokumen dibuat otomatis oleh SIADO.']);
  sheet.mergeCells(barisCatatan.number, 1, barisCatatan.number, maxKolom);
  barisCatatan.height = 20;
  barisCatatan.getCell(1).font = { name: 'Aptos', size: 9, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
  barisCatatan.getCell(1).alignment = { horizontal: 'right', vertical: 'middle' };

  sheet.pageSetup.printArea = 'A1:' + kolomAkhir + barisCatatan.number;
  sheet.headerFooter.oddFooter = '&L' + opsi.nama + '&C&D &T&R Halaman &P dari &N';
  return sheet;
}

/* ------------------- SUMBER DATA & FILTER ------------------- */

/**
 * Membaca bank soal terbaru dari server. Bila permintaan gagal (mis. koneksi
 * terputus), dipakai data yang sudah termuat di panel supaya export tidak
 * mentok; kegagalan sesi tetap dilempar agar pengguna diminta login ulang.
 */
async function muatBankSoalUntukExport_() {
  try {
    var hasil = await adminApi('getAllSoal', {});
    if (hasil && (hasil.success === false || hasil.adminSessionInvalid)) {
      throw new Error((hasil && hasil.message) || 'Server menolak permintaan bank soal.');
    }
    var daftar = (hasil && (hasil.soal || hasil.data)) || [];
    if (Array.isArray(daftar)) return daftar;
  } catch (galat) {
    if (isAdminSessionInvalidMessage_((galat && galat.message) || '')) throw galat;
  }
  return (DATA_MENTAH.soal && DATA_MENTAH.soal.length) ? DATA_MENTAH.soal : (ADMIN.questions || []);
}

/** Nilai filter Bank Soal yang sedang aktif beserta deskripsinya. */
function infoFilterBankSoal_() {
  var mapel = nilaiFilter_('filterSoalMapel');
  var tingkat = nilaiFilter_('filterSoalTingkat');
  var tipe = nilaiFilter_('filterSoalTipe');
  var status = nilaiFilter_('filterSoalStatus');
  var jenis = nilaiFilter_('filterSoalJenis');
  var kueri = kueriFilter_('cariSoal');
  var bagian = [];
  if (mapel) bagian.push('Mapel: ' + mapel);
  if (jenis) bagian.push('Jenis ujian: ' + (jenis === '(belum)' ? 'Belum diisi' : labelJenisUjian_(jenis)));
  if (tingkat) bagian.push('Kelas: ' + (tingkat === 'SEMUA' ? 'Semua Kelas (SEMUA)' : tingkat));
  if (tipe) bagian.push('Tipe: ' + labelTipeBankSoal_(tipe));
  if (status) bagian.push('Status: ' + (status === 'aktif' ? 'Aktif' : 'Nonaktif'));
  if (kueri) bagian.push('Pencarian: "' + kueri + '"');
  return {
    mapel: mapel, tingkat: tingkat, tipe: tipe, status: status, jenis: jenis, kueri: kueri,
    adaFilter: bagian.length > 0,
    deskripsi: bagian.join(' • '),
    slug: [mapel, jenis === '(belum)' ? 'jenis-belum-diisi' : (jenis || ''),
           tingkat ? 'Kelas ' + tingkat : '', tipe, status ? 'status ' + status : '']
      .filter(Boolean).join('-')
  };
}

/** Menyaring bank soal sama seperti tabel Bank Soal (dipakai mode "sesuai filter"). */
function barisTampilBankSoal_(daftar) {
  var info = infoFilterBankSoal_();
  var rows = (daftar || []).slice();
  if (info.tipe) rows = rows.filter(function(q) { return String(q.tipe || '') === info.tipe; });
  if (info.status) rows = rows.filter(function(q) { return info.status === 'aktif' ? !!q.aktif : !q.aktif; });
  if (info.tingkat) rows = rows.filter(function(q) { return tingkatDariNilai_(q.tingkat) === info.tingkat; });
  if (info.mapel) rows = rows.filter(function(q) { return cocokFilterMapel_(q.mapel, info.mapel); });
  if (info.jenis) {
    rows = rows.filter(function(q) {
      var teks = jenisSoal_(q);
      var kunci = teks ? normalisasiJenisUjianKlien_(teks) : '(belum)';
      return kunci === info.jenis;
    });
  }
  rows = saringKata_(rows, info.kueri, function(q) {
    return [q.id_soal, q.tipe, SRich.stripHtml(q.pertanyaan), q.mapel, readableKey(q), optionSummary(q),
      q.stimulus_deskripsi, tingkatDariNilai_(q.tingkat)].join(' ');
  });
  return rows;
}

/* ------------------- PENYUSUN BERKAS EXCEL ------------------- */

/** Perkiraan tinggi baris agar seluruh teks terbaca (batas Excel 409 pt). */
function tinggiBarisExcelBankSoal_(data, lebarKolom, tinggiMin) {
  var barisMaks = 1;
  (data || []).forEach(function(nilai, index) {
    var lebar = lebarKolom[index] || 20;
    var muat = Math.max(6, Math.floor(lebar - 1));
    var jumlah = 0;
    String(nilai === undefined || nilai === null ? '' : nilai).split('\n').forEach(function(potongan) {
      jumlah += Math.max(1, Math.ceil(potongan.length / muat));
    });
    if (jumlah > barisMaks) barisMaks = jumlah;
  });
  return Math.max(tinggiMin || 20, Math.min(409, barisMaks * 13.2 + 5));
}

/**
 * Menambahkan satu lembar tabel bergaya dokumen resmi: baris 1 judul berwarna,
 * baris 2 keterangan, baris 4 header (diulang saat dicetak), baris data
 * bergaris dengan teks terbalut (wrap), lalu ringkasan dan catatan kaki.
 */
function tambahSheetTabelExcelBankSoal_(workbook, opsi) {
  var jumlahKolom = opsi.header.length;
  var kolomAkhir = nomorKolomExcel_(jumlahKolom);
  var sheet = workbook.addWorksheet(opsi.nama, {
    properties: { defaultRowHeight: 18 },
    pageSetup: {
      orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      printTitlesRow: '1:4',
      margins: { left: 0.25, right: 0.25, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 }
    },
    views: [{ state: 'frozen', ySplit: 4, showGridLines: false }]
  });
  sheet.columns = opsi.lebar.map(function(lebar) { return { width: lebar }; });

  sheet.mergeCells(1, 1, 1, jumlahKolom);
  sheet.mergeCells(2, 1, 2, jumlahKolom);
  var selJudul = sheet.getCell(1, 1);
  selJudul.value = opsi.judul;
  selJudul.font = { name: 'Aptos Display', size: 15, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.putih } };
  selJudul.fill = warnaPolaExcel_(opsi.warna);
  selJudul.alignment = { horizontal: 'center', vertical: 'middle', wrapText: false };
  sheet.getRow(1).height = 32;

  var selInfo = sheet.getCell(2, 1);
  selInfo.value = opsi.info;
  selInfo.font = { name: 'Aptos', size: 10, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
  selInfo.fill = warnaPolaExcel_(opsi.aksen);
  selInfo.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  sheet.getRow(2).height = 24;
  sheet.getRow(3).height = 8;

  var barisHeader = sheet.getRow(4);
  opsi.header.forEach(function(judul, index) { barisHeader.getCell(index + 1).value = judul; });
  barisHeader.height = 30;
  barisHeader.eachCell(function(sel) {
    sel.font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.putih } };
    sel.fill = warnaPolaExcel_(opsi.warna);
    sel.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    sel.border = garisExcel_(opsi.warna);
  });

  var data = opsi.baris || [];
  data.forEach(function(nilai, indeks) {
    var baris = sheet.addRow(nilai);
    baris.height = tinggiBarisExcelBankSoal_(nilai, opsi.lebar, opsi.tinggiMin);
    for (var kolom = 1; kolom <= jumlahKolom; kolom++) {
      var sel = baris.getCell(kolom);
      var rata = (opsi.rata || [])[kolom - 1];
      sel.font = { name: 'Aptos', size: 10, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
      sel.alignment = { horizontal: rata === 'kiri' ? 'left' : 'center', vertical: 'top', wrapText: true };
      sel.border = garisExcel_(GAYA_EXCEL_LAPORAN.garisLembut);
      if (indeks % 2 === 1) sel.fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.abuMuda);
    }
    /* Callback hias menerima objek sheet juga, supaya gambar stimulus bisa
       disematkan pada baris yang sedang digambar (sheet belum tersedia saat
       callback ini dibuat oleh pemanggil). */
    if (opsi.hias) opsi.hias(baris, nilai, indeks, sheet);
  });

  if (data.length) {
    sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + data.length, column: jumlahKolom } };
  } else {
    var barisKosong = sheet.addRow(['Belum ada soal pada cakupan ini.']);
    sheet.mergeCells(5, 1, 5, jumlahKolom);
    barisKosong.height = 26;
    barisKosong.getCell(1).font = { name: 'Aptos', size: 10, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
    barisKosong.getCell(1).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.abuMuda);
    barisKosong.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    barisKosong.getCell(1).border = garisExcel_();
  }

  if (opsi.ringkasan) {
    var barisRingkasan = sheet.addRow([opsi.ringkasan]);
    sheet.mergeCells(barisRingkasan.number, 1, barisRingkasan.number, jumlahKolom);
    barisRingkasan.height = 26;
    var selRingkasan = barisRingkasan.getCell(1);
    selRingkasan.font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
    selRingkasan.fill = warnaPolaExcel_(opsi.aksen);
    selRingkasan.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    selRingkasan.border = garisExcel_(opsi.warna);
  }

  var barisCatatan = sheet.addRow([opsi.catatan || 'Dokumen dibuat otomatis oleh SIADO • Sistem Informasi Asesmen Digitalisasi Online']);
  sheet.mergeCells(barisCatatan.number, 1, barisCatatan.number, jumlahKolom);
  barisCatatan.height = 20;
  barisCatatan.getCell(1).font = { name: 'Aptos', size: 9, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
  barisCatatan.getCell(1).alignment = { horizontal: 'right', vertical: 'middle' };

  sheet.pageSetup.printArea = 'A1:' + kolomAkhir + barisCatatan.number;
  sheet.headerFooter.oddFooter = '&L' + opsi.nama + '&C&D &T&R Halaman &P dari &N';
  return sheet;
}

/** Warna label tipe soal dan status agar mudah dibaca sekilas. */
function hiasTipeStatusExcel_(baris, kolomTipe, kolomStatus, kodeTipe, aktif) {
  var warnaTipe = {
    PG: { isi: 'FFE7F0FB', teks: 'FF1F4E78' },
    PGK: { isi: 'FFEAF3EA', teks: 'FF1B5E20' },
    PGK_MCMA: { isi: 'FFF3EBFA', teks: 'FF5B2C86' },
    MENJODOHKAN: { isi: 'FFFDEEE3', teks: 'FF9A4A00' },
    ISIAN: { isi: 'FFE8F4F2', teks: 'FF0B6E69' },
    URAIAN: { isi: 'FFFFF6E0', teks: 'FF9A6700' }
  }[String(kodeTipe || '').toUpperCase()];
  if (warnaTipe && kolomTipe) {
    var selTipe = baris.getCell(kolomTipe);
    selTipe.fill = warnaPolaExcel_(warnaTipe.isi);
    selTipe.font = { name: 'Aptos', size: 10, bold: true, color: { argb: warnaTipe.teks } };
  }
  if (kolomStatus) {
    var selStatus = baris.getCell(kolomStatus);
    selStatus.fill = warnaPolaExcel_(aktif ? GAYA_EXCEL_LAPORAN.hijau : GAYA_EXCEL_LAPORAN.merah);
    selStatus.font = { name: 'Aptos', size: 10, bold: true, color: { argb: aktif ? GAYA_EXCEL_LAPORAN.teksHijau : GAYA_EXCEL_LAPORAN.teksMerah } };
  }
}

/** Stempel tanggal-waktu ringkas untuk baris informasi ("02 Okt 2026 07.55"). */
function stempelWaktuExcel_() {
  var sekarang = new Date();
  var tanggal = sekarang.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  var pad = function(n) { return String(n).padStart(2, '0'); };
  return tanggal + ' ' + pad(sekarang.getHours()) + '.' + pad(sekarang.getMinutes());
}

/**
 * Merapikan teks menjadi bagian nama berkas: huruf/angka & TANDA KURUNG
 * dipertahankan, spasi dan tanda baca lain menjadi tanda hubung.
 * "Koding Dan Kecerdasan Artifisial (KKA)" -> "Koding-Dan-Kecerdasan-Artifisial-(KKA)"
 */
function slugNamaBerkasExcel_(teks) {
  return String(teks === undefined || teks === null ? '' : teks)
    .replace(/[\\/:*?"<>|]+/g, '-')       // karakter yang terlarang pada nama berkas
    .replace(/[^A-Za-z0-9()\-]+/g, '-')    // sisakan huruf, angka, tanda kurung, tanda hubung
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Bagian nama berkas berisi MAPEL + ROMBEL/KELAS yang tercakup:
 *   satu mapel + satu kelas   -> "Koding-Dan-Kecerdasan-Artifisial-(KKA)-VII"
 *   satu mapel + banyak kelas -> "Koding-Dan-Kecerdasan-Artifisial-(KKA)-VII-VIII"
 *   banyak mapel              -> "3-Mapel" (kelas tidak ditulis agar nama tetap pendek)
 * Filter tipe/status ditambahkan bila export memakai filter tersebut.
 */
function bagianCakupanNamaBerkasExcel_(rows, info) {
  var daftarMapel = [], daftarKelas = [];
  (rows || []).forEach(function(question) {
    var mapel = String((question && question.mapel) || '').trim();
    if (mapel && daftarMapel.indexOf(mapel) === -1) daftarMapel.push(mapel);
    var kelas = tingkatDariNilai_(question && question.tingkat);
    if (daftarKelas.indexOf(kelas) === -1) daftarKelas.push(kelas);
  });
  daftarKelas.sort(function(a, b) { return peringkatKelasExcel_(a) - peringkatKelasExcel_(b); });
  var labelKelas = function(kelas) { return kelas === 'SEMUA' ? 'Semua-Kelas' : kelas; };

  var bagian = [];
  if (daftarMapel.length === 1) bagian.push(slugNamaBerkasExcel_(daftarMapel[0]));
  else if (daftarMapel.length > 1) bagian.push(daftarMapel.length + '-Mapel');
  if (daftarKelas.length === 1) bagian.push(slugNamaBerkasExcel_(labelKelas(daftarKelas[0])));
  else if (daftarKelas.length > 1 && daftarMapel.length === 1) bagian.push(daftarKelas.map(labelKelas).join('-'));
  if (info && info.adaFilter) {
    if (info.tipe) bagian.push(slugNamaBerkasExcel_(info.tipe === 'PGK_MCMA' ? 'PGK-MCMA' : labelTipeBankSoal_(info.tipe)));
    if (info.status) bagian.push(info.status === 'aktif' ? 'Aktif' : 'Nonaktif');
  }
  return bagian.filter(Boolean).join('-').replace(/-{2,}/g, '-').slice(0, 90).replace(/-+$/, '');
}

/**
 * Nama berkas: Bank-Soal-<Mapel>-<Rombel/Kelas>-<YYYYMMDD-HHMM>.xlsx
 * Contoh: Bank-Soal-Koding-Dan-Kecerdasan-Artifisial-(KKA)-VII-20261002-1631.xlsx
 */
function namaBerkasExcelBankSoal_(rows, info) {
  var sekarang = new Date();
  var pad = function(n) { return String(n).padStart(2, '0'); };
  var stempel = sekarang.getFullYear() + pad(sekarang.getMonth() + 1) + pad(sekarang.getDate()) + '-' +
    pad(sekarang.getHours()) + pad(sekarang.getMinutes());
  var cakupan = bagianCakupanNamaBerkasExcel_(rows, info);
  return 'Bank-Soal-' + (cakupan ? cakupan + '-' : '') + stempel + '.xlsx';
}

/**
 * Membangun berkas Excel bank soal (tiga lembar) memakai ExcelJS.
 * opsi: { seluruh, tampil, info, mode }
 *   seluruh — seluruh bank soal (dipakai menghitung nomor soal per mapel+kelas)
 *   tampil  — baris yang diexport (boleh subset dari seluruh)
 */
async function buatExcelBankSoal_(opsi) {
  if (!window.ExcelJS || !window.ExcelJS.Workbook) {
    throw new Error('Pustaka Excel belum termuat pada perangkat ini. Pastikan berkas exceljs.min.js terunggah bersama admin.html, lalu muat ulang panel.');
  }
  var ExcelJS = window.ExcelJS;
  var sekolah = String((ADMIN.settings && ADMIN.settings.sekolah) || 'SMP LABSCHOOL UNTAD PALU').trim();
  var penyusun = String(ADMIN.nama || ADMIN.username || '').trim();
  var peran = ADMIN.isAdmin ? 'Proktor/Admin' : 'Guru Mapel';
  var selTerpilih = opsi.tampil || [];
  var petaNomor = petaNomorSoal_((opsi.seluruh && opsi.seluruh.length) ? opsi.seluruh : selTerpilih);
  var baris = urutkanSoalMenurutNomor_(selTerpilih, petaNomor);

  var workbook = new ExcelJS.Workbook();
  workbook.creator = 'SIADO — Sistem Informasi Asesmen Digitalisasi Online';
  workbook.lastModifiedBy = penyusun || 'SIADO';
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.properties.title = 'Bank Soal ' + sekolah;
  workbook.properties.subject = (opsi.info && opsi.info.adaFilter && opsi.mode === 'tampil') ? opsi.info.deskripsi : 'Seluruh bank soal';
  workbook.properties.description = 'Export bank soal dari panel SIADO (menu Kelola Soal / Export Laporan).';
  workbook.properties.company = sekolah;

  /* Gambar stimulus yang sudah diunduh (opsi.media.peta) didaftarkan sekali
     per URL, lalu disematkan pada lembar "Gambar Stimulus". */
  var petaMediaExcel = (opsi.media && opsi.media.peta) || {};
  var idGambarExcel = {};
  function daftarkanGambarExcel_(url) {
    if (idGambarExcel[url] !== undefined) return idGambarExcel[url];
    var item = petaMediaExcel[url];
    if (!item || !item.ok || !item.data) { idGambarExcel[url] = null; return null; }
    try {
      idGambarExcel[url] = workbook.addImage({ buffer: item.data, extension: item.ext || 'jpeg' });
    } catch (galat) {
      idGambarExcel[url] = null;
    }
    return idGambarExcel[url];
  }

  var cakupan = (opsi.info && opsi.info.adaFilter && opsi.mode === 'tampil') ? opsi.info.deskripsi : 'Seluruh bank soal';
  var aktif = baris.filter(function(q) { return !!q.aktif; }).length;
  var totalPoin = baris.reduce(function(jumlah, q) { return jumlah + angkaPoinExcel_(q.poin); }, 0);
  var infoUmum = sekolah + ' • ' + cakupan + ' • ' + baris.length + ' soal (aktif ' + aktif + ', nonaktif ' +
    (baris.length - aktif) + ') • Total poin ' + totalPoin + ' • Dicetak oleh ' + (penyusun || '-') + ' (' + peran + ') • ' + stempelWaktuExcel_();

  /* ---- Lembar 1: BANK SOAL (urutan kolom sama dengan tabel panel) ---- */
  tambahSheetTabelExcelBankSoal_(workbook, {
    nama: 'Bank Soal',
    judul: 'BANK SOAL — ' + sekolah,
    info: infoUmum,
    header: EXCEL_BANK_SOAL_HEADER_,
    lebar: EXCEL_BANK_SOAL_LEBAR_,
    rata: EXCEL_BANK_SOAL_RATA_,
    warna: 'FF1F4E78',
    aksen: 'FFD9EAF7',
    baris: baris.map(function(question) {
      return barisExcelBankSoal_(question, petaNomor[String(question.id_soal)]);
    }),
    hias: function(gayaBaris, nilai, indeks) {
      var question = baris[indeks] || {};
      hiasTipeStatusExcel_(gayaBaris, 3, 10, kodeTipeExcel_(question), !!question.aktif);
      gayaBaris.getCell(9).numFmt = '0.##';
      gayaBaris.getCell(1).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF102A43' } };
      gayaBaris.getCell(2).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF1F4E78' } };
    },
    ringkasan: 'Jumlah soal: ' + baris.length + '  •  Aktif: ' + aktif + '  •  Nonaktif: ' + (baris.length - aktif) +
      '  •  Total poin: ' + totalPoin + '  •  Cakupan: ' + cakupan,
    catatan: 'Dokumen dibuat otomatis oleh SIADO • Sistem Informasi Asesmen Digitalisasi Online — ' + stempelWaktuExcel_()
  });

  /* ---- Lembar 2: RINCIAN & KUNCI (teks penuh, kolom terpisah) ---- */
  tambahSheetTabelExcelBankSoal_(workbook, {
    nama: 'Rincian & Kunci',
    judul: 'RINCIAN BUTIR SOAL & KUNCI JAWABAN — ' + sekolah,
    info: infoUmum,
    header: EXCEL_BANK_RINCIAN_HEADER_,
    lebar: EXCEL_BANK_RINCIAN_LEBAR_,
    rata: EXCEL_BANK_RINCIAN_RATA_,
    warna: 'FF0B6E69',
    aksen: 'FFD8F0EC',
    tinggiMin: 24,
    baris: baris.map(function(question, index) {
      return barisRincianBankSoal_(question, petaNomor[String(question.id_soal)], index + 1);
    }),
    hias: function(gayaBaris, nilai, indeks, sheetTujuan) {
      var question = baris[indeks] || {};
      hiasTipeStatusExcel_(gayaBaris, 4, 8, kodeTipeExcel_(question), !!question.aktif);
      gayaBaris.getCell(7).numFmt = '0.##';
      gayaBaris.getCell(2).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF102A43' } };
      gayaBaris.getCell(11).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF1B5E20' } };
      pasangTautanExcel_(gayaBaris.getCell(14), urlStimulusExcel_(question.stimulus_gambar), 'Buka gambar');
      pasangTautanExcel_(gayaBaris.getCell(15), urlStimulusExcel_(question.stimulus_video), 'Buka video');
      /* Gambar mini diletakkan di kolom "Gambar (tautan)", di bawah tautannya,
         supaya butir soal bisa dikenali sekilas tanpa membuka lembar lain. */
      var urlMini = urlStimulusExcel_(question.stimulus_gambar);
      var itemMini = urlMini ? petaMediaExcel[urlMini] : null;
      if (itemMini && itemMini.ok) {
        var idMini = daftarkanGambarExcel_(urlMini);
        if (idMini !== null && idMini !== undefined) {
          var skalaMini = Math.min(1,
            EXPORT_GAMBAR_MINI_LEBAR_ / Math.max(1, itemMini.lebar),
            EXPORT_GAMBAR_MINI_TINGGI_ / Math.max(1, itemMini.tinggi));
          var lebarMini = Math.max(16, Math.round(itemMini.lebar * skalaMini));
          var tinggiMini = Math.max(16, Math.round(itemMini.tinggi * skalaMini));
          try {
            sheetTujuan.addImage(idMini, {
              tl: { col: 13 + 0.14, row: gayaBaris.number - 1 + 0.62 },
              ext: { width: lebarMini, height: tinggiMini },
              editAs: 'oneCell'
            });
            gayaBaris.height = Math.max(gayaBaris.height || 24, tinggiMini * 0.75 + 20);
          } catch (galat) { /* biarkan tautan teksnya saja */ }
        }
      }
    },
    ringkasan: 'Jumlah butir: ' + baris.length + '  •  Aktif: ' + aktif + '  •  Nonaktif: ' + (baris.length - aktif) +
      '  •  Total poin: ' + totalPoin + '  •  Cakupan: ' + cakupan,
    catatan: 'Kolom Pertanyaan, Opsi, dan Kunci Jawaban memuat teks LENGKAP tanpa pemotongan; gambar mini stimulus tampil pada kolom Gambar (tautan). ' +
      'Dokumen dibuat otomatis oleh SIADO.'
  });

  /* ---- LEMBAR GAMBAR OPSI (opsi/pernyataan/kategori/pasangan bergambar) ---- */
  var entriGambarOpsi = [];
  baris.forEach(function(question) {
    var nomorSoal = petaNomor[String(question.id_soal)] || '';
    entriGambarOpsiExcel_(question).forEach(function(entri) {
      entriGambarOpsi.push({
        nomor: nomorSoal, mapel: String(question.mapel || '-'), kelas: tingkatDariNilai_(question.tingkat) || 'SEMUA',
        tipe: labelTipeBankSoal_(question.tipe), bagian: entri.bagian, teks: entri.teks,
        alt: entri.alt, url: entri.url, soal: question
      });
    });
  });
  if (entriGambarOpsi.length) {
    var gambarOpsiTersemat = entriGambarOpsi.filter(function(entri) {
      var item = petaMediaExcel[entri.url];
      return !!(item && item.ok);
    }).length;
    tambahSheetTabelExcelBankSoal_(workbook, {
      nama: 'Gambar Opsi',
      judul: 'GAMBAR PADA OPSI / PERNYATAAN / KATEGORI — ' + sekolah,
      info: infoUmum + ' • Gambar bagian dalam soal: ' + entriGambarOpsi.length +
        ' (disematkan: ' + gambarOpsiTersemat + ')',
      lebar: [8, 22, 11, 18, 14, 40, 26, 30],
      header: opsiGambarHeaderExcel_(),
      baris: entriGambarOpsi.map(function(entri) {
        return [String(entri.nomor), entri.mapel, entri.kelas, entri.tipe, entri.bagian,
          entri.teks || '-', entri.alt || '-', entri.url];
      }),
      hias: function(gayaBaris, nilai, indeks, sheetTujuan) {
        var entri = entriGambarOpsi[indeks] || {};
        gayaBaris.getCell(1).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF102A43' } };
        gayaBaris.getCell(4).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF1F6FEB' } };
        pasangTautanExcel_(gayaBaris.getCell(8), entri.url, 'Buka gambar');
        var item = petaMediaExcel[entri.url];
        if (item && item.ok) {
          var idGambar = daftarkanGambarExcel_(entri.url);
          if (idGambar !== null && idGambar !== undefined) {
            var skala = Math.min(1, 220 / Math.max(1, item.lebar), 150 / Math.max(1, item.tinggi));
            var lebarMini = Math.max(24, Math.round(item.lebar * skala));
            var tinggiMini = Math.max(18, Math.round(item.tinggi * skala));
            try {
              sheetTujuan.addImage(idGambar, {
                tl: { col: 6 + 0.55, row: gayaBaris.number - 1 + 0.16 },
                ext: { width: lebarMini, height: tinggiMini },
                editAs: 'oneCell'
              });
              gayaBaris.height = Math.max(gayaBaris.height || 24, tinggiMini * 0.75 + 18);
            } catch (galat) { /* tautannya tetap ada */ }
          }
        }
      },
      ringkasan: 'Gambar opsi/pernyataan/kategori: ' + entriGambarOpsi.length + ' gambar  •  Soal: ' +
        baris.filter(soalPunyaGambarOpsiExcel_).length + ' butir',
      catatan: 'Setiap gambar juga dapat dibuka lewat tautan pada kolom Gambar (tautan). ' +
        'Untuk soal yang tidak dilampiri gambar, gambar tidak dibuat. Dokumen dibuat otomatis oleh SIADO.'
    });
  }

  /* ---- LEMBAR GAMBAR KUNCI / RUBRIK (semua tipe soal) ---- */
  var entriGambarKunci = [];
  baris.forEach(function(question) {
    var nomorSoalK = petaNomor[String(question.id_soal)] || '';
    entriGambarKunciExcel_(question).forEach(function(entri) {
      entriGambarKunci.push({
        nomor: nomorSoalK, mapel: String(question.mapel || '-'), kelas: tingkatDariNilai_(question.tingkat) || 'SEMUA',
        tipe: labelTipeBankSoal_(question.tipe), alt: entri.alt, url: entri.url
      });
    });
  });
  if (entriGambarKunci.length) {
    var gambarKunciTersemat = entriGambarKunci.filter(function(entri) {
      var item = petaMediaExcel[entri.url];
      return !!(item && item.ok);
    }).length;
    tambahSheetTabelExcelBankSoal_(workbook, {
      nama: 'Gambar Kunci',
      judul: 'GAMBAR PADA KUNCI JAWABAN / RUBRIK — ' + sekolah,
      info: infoUmum + ' • Gambar kunci/rubrik: ' + entriGambarKunci.length +
        ' (disematkan: ' + gambarKunciTersemat + ')',
      /* Kolom "Gambar" khusus tempat menyematkan gambar kunci, jadi
         keterangan & tautan tetap terbaca (gambar tidak menimpa teks). */
      lebar: [8, 22, 11, 18, 26, 34, 30],
      rata: ['tengah', 'tengah', 'tengah', 'tengah', 'tengah', 'kiri', 'kiri'],
      header: ['No.', 'Mapel', 'Kelas', 'Tipe', 'Gambar', 'Keterangan Gambar', 'Gambar (tautan)'],
      baris: entriGambarKunci.map(function(entri) {
        return [String(entri.nomor), entri.mapel, entri.kelas, entri.tipe, '', entri.alt || '-', entri.url];
      }),
      hias: function(gayaBaris, nilai, indeks, sheetTujuan) {
        var entri = entriGambarKunci[indeks] || {};
        gayaBaris.getCell(1).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF102A43' } };
        gayaBaris.getCell(4).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF7A4B00' } };
        pasangTautanExcel_(gayaBaris.getCell(7), entri.url, 'Buka gambar');
        var item = petaMediaExcel[entri.url];
        if (item && item.ok) {
          var idGambarKunci = daftarkanGambarExcel_(entri.url);
          if (idGambarKunci !== null && idGambarKunci !== undefined) {
            var skalaK = Math.min(1, 220 / Math.max(1, item.lebar), 150 / Math.max(1, item.tinggi));
            var lebarK = Math.max(24, Math.round(item.lebar * skalaK));
            var tinggiK = Math.max(18, Math.round(item.tinggi * skalaK));
            try {
              sheetTujuan.addImage(idGambarKunci, {
                tl: { col: 4 + 0.08, row: gayaBaris.number - 1 + 0.08 },
                ext: { width: lebarK, height: tinggiK },
                editAs: 'oneCell'
              });
              gayaBaris.height = Math.max(gayaBaris.height || 24, tinggiK * 0.75 + 18);
            } catch (galat) { /* tautannya tetap ada */ }
          }
        }
      },
      ringkasan: 'Gambar kunci/rubrik: ' + entriGambarKunci.length + ' gambar  •  Soal: ' +
        baris.filter(function(q) { return urlGambarKunciExcel_(q).length > 0; }).length + ' butir',
      catatan: 'Berisi gambar pada kunci jawaban / rubrik (semua tipe soal). Kolom "Gambar (tautan)" juga ' +
        'memuat tautan yang bisa diklik. Dokumen dibuat otomatis oleh SIADO.'
    });
  }

  /* ---- Lembar 3: GAMBAR STIMULUS (gambar disisipkan ke dalam berkas) ---- */
  var soalStimulusExcel = baris.filter(soalPunyaStimulusExcel_);
  if (opsi.media && opsi.media.aktif && soalStimulusExcel.length) {
    var ringkasGambar = ringkasGambarStimulusExcel_(opsi.media);
    var barisGambarExcel = soalStimulusExcel.map(function(question, index) {
      return barisGambarStimulusExcel_(question, petaNomor[String(question.id_soal)], index + 1);
    });
    /* Sebutkan di kolom gambar bila gambarnya gagal diunduh (tautan tetap ada). */
    soalStimulusExcel.forEach(function(question, indeks) {
      var url = urlStimulusExcel_(question.stimulus_gambar);
      if (!url) return;
      var item = petaMediaExcel[url];
      if (!item) barisGambarExcel[indeks][7] = '(pengambilan gambar dimatikan)';
      else if (!item.ok) barisGambarExcel[indeks][7] = '(gambar tidak dapat disisipkan: ' + (item.alasan || 'gagal') + ')';
    });
    tambahSheetTabelExcelBankSoal_(workbook, {
      nama: 'Gambar Stimulus',
      judul: 'GAMBAR STIMULUS SOAL — ' + sekolah,
      info: infoUmum + ' • Gambar disisipkan: ' + ringkasGambar.ok +
        (ringkasGambar.gagal ? (' • Gagal: ' + ringkasGambar.gagal) : ''),
      header: EXCEL_BANK_GAMBAR_HEADER_,
      lebar: EXCEL_BANK_GAMBAR_LEBAR_,
      rata: EXCEL_BANK_GAMBAR_RATA_,
      warna: 'FF6B3FA0',
      aksen: 'FFEDE4F6',
      tinggiMin: 26,
      baris: barisGambarExcel,
      hias: function(gayaBaris, nilai, indeks, sheetTujuan) {
        var question = soalStimulusExcel[indeks] || {};
        hiasTipeStatusExcel_(gayaBaris, 4, 0, kodeTipeExcel_(question), !!question.aktif);
        pasangTautanExcel_(gayaBaris.getCell(11), urlStimulusExcel_(question.stimulus_gambar), 'Buka gambar');
        pasangTautanExcel_(gayaBaris.getCell(12), urlStimulusExcel_(question.stimulus_video), 'Buka video');
        var url = urlStimulusExcel_(question.stimulus_gambar);
        var item = url ? petaMediaExcel[url] : null;
        if (item && item.ok) {
          gayaBaris.height = Math.max(gayaBaris.height || 26, item.tinggi * 0.75 + 10);
          var id = daftarkanGambarExcel_(url);
          if (id !== null && id !== undefined) {
            try {
              sheetTujuan.addImage(id, {
                tl: { col: 7 + 0.08, row: gayaBaris.number - 1 + 0.08 },
                ext: { width: item.lebar, height: item.tinggi },
                editAs: 'oneCell'
              });
            } catch (galat) {
              gayaBaris.getCell(8).value = '(gambar tidak dapat disisipkan)';
            }
          }
        }
      },
      ringkasan: 'Butir berstimulus: ' + soalStimulusExcel.length + '  •  Gambar disisipkan: ' + ringkasGambar.ok +
        (ringkasGambar.gagal ? ('  •  Gagal: ' + ringkasGambar.gagal + ' (tautan tetap dicantumkan)') : '') +
        (ringkasGambar.dilewati ? ('  •  Dilewati: ' + ringkasGambar.dilewati) : ''),
      catatan: 'Gambar disisipkan langsung dari tautan stimulus soal (ditampilkan maksimal ' + EXPORT_GAMBAR_LEBAR_MAKS_ +
        '×' + EXPORT_GAMBAR_TINGGI_MAKS_ + ' piksel). Klik tautan untuk membuka berkas aslinya. ' +
        'Catatan: gambar bersifat mengambang mengikuti barisnya — bila baris diurutkan/disaring di Excel, periksa kembali posisinya.'
    });
  }

  /* ---- Lembar 4: PGK KATEGORI (tabel asli per butir) ---- */
  var soalPgkExcel = baris.filter(function(q) { return String(q.tipe || '').toUpperCase() === 'PGK'; });
  if (soalPgkExcel.length) {
    var blokPgk = soalPgkExcel.map(function(question) {
      var urai = uraiPgkKategoriExcel_(question);
      return {
        judul: 'Soal #' + String(question.id_soal) + '  •  ' + String(question.mapel || '-') + '  •  Kelas ' +
          tingkatDariNilai_(question.tingkat) + '  •  Nomor ' + (petaNomor[String(question.id_soal)] || '-') +
          '  •  PGK Kategori  •  Poin ' + angkaPoinExcel_(question.poin) + '  •  ' + (question.aktif ? 'AKTIF' : 'NONAKTIF'),
        pertanyaan: truncate(teksExcelDariHtml_(question.pertanyaan) || '-', 600),
        header: ['No', urai.labelKiri].concat(urai.kategori).concat(['Kunci (teks)']),
        rata: ['tengah', 'kiri'].concat(urai.kategori.map(function() { return 'tengah'; })).concat(['tengah']),
        baris: urai.baris.map(function(item, index) {
          return [index + 1, item.pernyataan]
            .concat(urai.kategori.map(function(kategori) { return kategori === item.kunci ? '\u221A' : ''; }))
            .concat([item.kunci || '-']);
        }),
        hias: function(gayaBaris, nilai, indeks, sheetTujuan) {
          /* Tanda centang pada kolom kategori yang benar diberi warna hijau. */
          var jumlahKategori = urai.kategori.length;
          for (var kolom = 3; kolom < 3 + jumlahKategori; kolom++) {
            if (String(gayaBaris.getCell(kolom).value || '') === '\u221A') {
              gayaBaris.getCell(kolom).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.hijau);
              gayaBaris.getCell(kolom).font = { name: 'Aptos', size: 11, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teksHijau } };
            }
          }
          gayaBaris.getCell(3 + jumlahKategori).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF1B5E20' } };
        }
      };
    });
    var kategoriTerbanyak = blokPgk.reduce(function(maks, blok) { return Math.max(maks, blok.header.length - 3); }, 0);
    var jumlahBarisPgk = blokPgk.reduce(function(jumlah, blok) { return jumlah + blok.baris.length; }, 0);
    tambahSheetKunciKhususExcel_(workbook, {
      nama: 'PGK Kategori',
      judul: 'TABEL KUNCI PGK KATEGORI (sesuai format Bank Soal) — ' + sekolah,
      info: infoUmum + ' • Butir PGK: ' + soalPgkExcel.length + ' • Baris pernyataan: ' + jumlahBarisPgk +
        ' • Tanda \u221A menandai kategori yang benar untuk setiap pernyataan (kunci juga ditulis pada kolom terakhir).',
      warna: 'FF1B5E20',
      warnaBlok: 'FF2E7D32',
      aksen: 'FFE4F1E6',
      maxKolom: kategoriTerbanyak + 3,
      lebar: [6, 58].concat(Array(kategoriTerbanyak).fill(18)).concat([24]),
      blok: blokPgk,
      ringkasan: 'Butir PGK: ' + soalPgkExcel.length + '  •  Baris pernyataan: ' + jumlahBarisPgk +
        '  •  Kategori terbanyak dalam satu butir: ' + kategoriTerbanyak,
      catatan: 'Tabel disusun ulang menjadi kolom Excel asli (bukan teks) agar kunci mudah diperiksa. Dokumen dibuat otomatis oleh SIADO.'
    });
  }

  /* ---- Lembar 5: MENJODOHKAN (tabel asli per butir) ---- */
  var soalJodohExcel = baris.filter(function(q) { return String(q.tipe || '').toUpperCase() === 'MENJODOHKAN'; });
  if (soalJodohExcel.length) {
    var blokJodoh = soalJodohExcel.map(function(question) {
      var uraiJodoh = uraiMenjodohkanExcel_(question);
      return {
        judul: 'Soal #' + String(question.id_soal) + '  •  ' + String(question.mapel || '-') + '  •  Kelas ' +
          tingkatDariNilai_(question.tingkat) + '  •  Nomor ' + (petaNomor[String(question.id_soal)] || '-') +
          '  •  Menjodohkan  •  Poin ' + angkaPoinExcel_(question.poin) + '  •  ' + (question.aktif ? 'AKTIF' : 'NONAKTIF'),
        pertanyaan: truncate(teksExcelDariHtml_(question.pertanyaan) || '-', 600),
        header: ['No', uraiJodoh.labelKiri, uraiJodoh.labelKanan],
        rata: ['tengah', 'kiri', 'kiri'],
        baris: uraiJodoh.baris.map(function(item, index) { return [index + 1, item.pernyataan, item.pasangan]; }),
        hias: function(gayaBaris) {
          gayaBaris.getCell(3).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF1B5E20' } };
        }
      };
    });
    var jumlahPasangan = blokJodoh.reduce(function(jumlah, blok) { return jumlah + blok.baris.length; }, 0);
    tambahSheetKunciKhususExcel_(workbook, {
      nama: 'Menjodohkan',
      judul: 'TABEL KUNCI MENJODOHKAN (sesuai format Bank Soal) — ' + sekolah,
      info: infoUmum + ' • Butir menjodohkan: ' + soalJodohExcel.length + ' • Pasangan: ' + jumlahPasangan +
        ' • Pilihan pasangan diacak otomatis oleh server saat ujian, sehingga kunci ditulis sebagai pasangan yang benar.',
      warna: 'FF9A4A00',
      warnaBlok: 'FFB26200',
      aksen: 'FFFDEEE3',
      maxKolom: 3,
      lebar: [6, 52, 52],
      blok: blokJodoh,
      ringkasan: 'Butir menjodohkan: ' + soalJodohExcel.length + '  •  Jumlah pasangan: ' + jumlahPasangan,
      catatan: 'Tabel disusun ulang menjadi kolom Excel asli (pernyataan di kiri, pasangannya di kanan). Dokumen dibuat otomatis oleh SIADO.'
    });
  }

  /* ---- Lembar 6: REKAP per mapel + kelas ---- */
  var rekap = rekapExcelBankSoal_(baris);
  var barisRekap = rekap.map(barisRekapExcel_);
  var totalUmum = EXCEL_BANK_REKAP_HEADER_.map(function() { return 0; });
  barisRekap.forEach(function(nilai) {
    for (var kolom = 2; kolom < nilai.length; kolom++) totalUmum[kolom] += Number(nilai[kolom] || 0);
  });
  if (barisRekap.length) barisRekap.push(['TOTAL', ''].concat(totalUmum.slice(2)));

  tambahSheetTabelExcelBankSoal_(workbook, {
    nama: 'Rekap',
    judul: 'REKAP BANK SOAL PER MAPEL & KELAS — ' + sekolah,
    info: infoUmum,
    header: EXCEL_BANK_REKAP_HEADER_,
    lebar: EXCEL_BANK_REKAP_LEBAR_,
    rata: EXCEL_BANK_REKAP_RATA_,
    warna: 'FF1B5E20',
    aksen: 'FFE4F1E6',
    baris: barisRekap,
    hias: function(gayaBaris, nilai, indeks) {
      var terakhir = indeks === barisRekap.length - 1;
      [3, 4, 5, 6, 7, 8, 9, 10, 11].forEach(function(kolom) { gayaBaris.getCell(kolom).numFmt = '0'; });
      gayaBaris.getCell(12).numFmt = '0.##';
      if (terakhir) {
        gayaBaris.height = 24;
        for (var kolom = 1; kolom <= EXCEL_BANK_REKAP_HEADER_.length; kolom++) {
          var sel = gayaBaris.getCell(kolom);
          sel.font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
          sel.fill = warnaPolaExcel_('FFE4F1E6');
          sel.alignment = { horizontal: kolom <= 2 ? 'left' : 'center', vertical: 'middle', wrapText: true };
          sel.border = garisExcel_('FF1B5E20');
        }
      } else {
        gayaBaris.getCell(1).font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FF102A43' } };
      }
    },
    ringkasan: 'Kelompok mapel & kelas: ' + rekap.length + '  •  Jumlah soal: ' + baris.length +
      '  •  Aktif: ' + aktif + '  •  Nonaktif: ' + (baris.length - aktif) + '  •  Total poin: ' + totalPoin,
    catatan: 'Nomor soal dimulai dari 1 pada setiap pasangan mapel + kelas sasaran. Dokumen dibuat otomatis oleh SIADO.'
  });

  return workbook.xlsx.writeBuffer().then(function(buffer) {
    return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  });
}

/* ------------------- AKSI TOMBOL ------------------- */

/** Menulis status proses export ke kotak status pada kartu Bank Soal/Export. */
function statusExportBankSoal_(html) {
  ['exportBankSoalStatus', 'bankSoalExportStatus'].forEach(function(id) {
    var kotak = document.getElementById(id);
    if (kotak) kotak.innerHTML = html || '';
  });
}

/* ------------------- GAMBAR STIMULUS (disisipkan ke berkas) ------------------- */

/**
 * Mengecilkan gambar menjadi ukuran tampil di Excel (lebar/tinggi maksimum
 * tetap, latar putih agar PNG transparan tetap terbaca) memakai canvas.
 * Mengembalikan { data: ArrayBuffer, ext: 'jpeg', lebar, tinggi }.
 */
function kecilkanGambarExcel_(blob) {
  return new Promise(function(resolve, reject) {
    var urlBerkas = null;
    try { urlBerkas = URL.createObjectURL(blob); }
    catch (galat) { reject(new Error('Gambar tidak dapat dibaca peramban.')); return; }
    var gambar = new Image();
    var selesai = false;
    function beres(hasil) { if (selesai) return; selesai = true; try { URL.revokeObjectURL(urlBerkas); } catch (e) {} resolve(hasil); }
    function gagal(pesan) { if (selesai) return; selesai = true; try { URL.revokeObjectURL(urlBerkas); } catch (e) {} reject(new Error(pesan)); }
    gambar.onerror = function() { gagal('Berkas gambar tidak dapat dibaca.'); };
    gambar.onload = function() {
      try {
        var skala = Math.min(1,
          EXPORT_GAMBAR_LEBAR_MAKS_ / Math.max(1, gambar.width || EXPORT_GAMBAR_LEBAR_MAKS_),
          EXPORT_GAMBAR_TINGGI_MAKS_ / Math.max(1, gambar.height || EXPORT_GAMBAR_TINGGI_MAKS_));
        var lebar = Math.max(1, Math.round((gambar.width || EXPORT_GAMBAR_LEBAR_MAKS_) * skala));
        var tinggi = Math.max(1, Math.round((gambar.height || EXPORT_GAMBAR_TINGGI_MAKS_) * skala));
        var kanvas = document.createElement('canvas');
        kanvas.width = lebar;
        kanvas.height = tinggi;
        var konteks = kanvas.getContext('2d');
        if (!konteks) { gagal('Peramban tidak mendukung pengolahan gambar.'); return; }
        konteks.fillStyle = '#ffffff';
        konteks.fillRect(0, 0, lebar, tinggi);
        konteks.drawImage(gambar, 0, 0, lebar, tinggi);
        function selesaiKanvas(hasilBlob) {
          if (!hasilBlob) { gagal('Gambar gagal diproses.'); return; }
          if (hasilBlob.arrayBuffer) {
            hasilBlob.arrayBuffer().then(function(bit) {
              beres({ data: bit, ext: 'jpeg', lebar: lebar, tinggi: tinggi });
            }, function() { gagal('Gambar gagal diproses.'); });
            return;
          }
          // Peramban lama tanpa Blob.arrayBuffer: baca lewat FileReader.
          var pembaca = new FileReader();
          pembaca.onload = function() { beres({ data: pembaca.result, ext: 'jpeg', lebar: lebar, tinggi: tinggi }); };
          pembaca.onerror = function() { gagal('Gambar gagal diproses.'); };
          pembaca.readAsArrayBuffer(hasilBlob);
        }
        if (kanvas.toBlob) kanvas.toBlob(selesaiKanvas, 'image/jpeg', EXPORT_GAMBAR_KUALITAS_);
        else gagal('Peramban tidak mendukung pengolahan gambar.');
      } catch (galat) {
        gagal((galat && galat.message) || 'Gambar gagal diproses.');
      }
    };
    gambar.src = urlBerkas;
  });
}

/**
 * Mengambil satu gambar stimulus. Hanya tautan http/https yang boleh dibaca
 * (Supabase Storage sudah mengizinkan CORS; tautan luar harus mengizinkan juga).
 * Bila pengecilan gagal tetapi berkasnya sudah kecil dan berjenis PNG/JPEG,
 * bita aslinya dipakai apa adanya.
 */
async function ambilSatuGambarExcel_(url) {
  var pengendali = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  var jam = pengendali ? window.setTimeout(function() { try { pengendali.abort(); } catch (e) {} }, EXPORT_GAMBAR_BATAS_MS_) : null;
  try {
    var fungsiFetch = window.fetch || (typeof fetch !== 'undefined' ? fetch : null);
    if (!fungsiFetch) throw new Error('Peramban tidak mendukung pengunduhan gambar.');
    var permintaan = { mode: 'cors', credentials: 'omit', redirect: 'follow', cache: 'force-cache' };
    if (pengendali) permintaan.signal = pengendali.signal;
    var respons = await fungsiFetch(url, permintaan);
    if (!respons || !respons.ok) throw new Error('Server gambar menolak (HTTP ' + ((respons && respons.status) || '?') + ').');
    var blob = await respons.blob();
    if (!blob || !blob.size) throw new Error('Berkas gambar kosong.');
    if (!/^image\//i.test(String(blob.type || ''))) throw new Error('Tautan bukan berkas gambar.');
    if (blob.size > 15 * 1024 * 1024) throw new Error('Ukuran gambar di atas 15 MB.');
    try {
      // Pengaman: gambar raksasa/rusak tidak boleh membuat proses export menggantung.
      return await Promise.race([
        kecilkanGambarExcel_(blob),
        new Promise(function(resolve, reject) {
          window.setTimeout(function() { reject(new Error('Pemrosesan gambar terlalu lama.')); }, EXPORT_GAMBAR_BATAS_PROSES_MS_);
        })
      ]);
    } catch (galatKecil) {
      var jenis = String(blob.type || '').toLowerCase();
      var ext = /jpe?g/.test(jenis) ? 'jpeg' : (/png/.test(jenis) ? 'png' : '');
      if (!ext || blob.size > 1500000) throw galatKecil;
      return {
        data: blob.arrayBuffer ? await blob.arrayBuffer() : null,
        ext: ext,
        lebar: EXPORT_GAMBAR_LEBAR_MAKS_,
        tinggi: EXPORT_GAMBAR_TINGGI_MAKS_
      };
    }
  } finally {
    if (jam) window.clearTimeout(jam);
  }
}

/**
 * Mengunduh seluruh gambar stimulus (maksimal EXPORT_GAMBAR_MAKS_BUTIR_ berkas,
 * EXPORT_GAMBAR_KONKUREN_ sekaligus). Mengembalikan { peta, dilewati } dengan
 * peta = { url: { ok, data, ext, lebar, tinggi, alasan } }.
 */
async function muatGambarStimulusExcel_(daftarUrl, onProgres) {
  var urls = (daftarUrl || []).slice();
  var dilewati = 0;
  if (urls.length > EXPORT_GAMBAR_MAKS_BUTIR_) {
    dilewati = urls.length - EXPORT_GAMBAR_MAKS_BUTIR_;
    urls = urls.slice(0, EXPORT_GAMBAR_MAKS_BUTIR_);
  }
  var peta = {};
  var indeks = 0, selesai = 0, totalBita = 0, penuh = false;
  async function pekerja() {
    while (indeks < urls.length) {
      var url = urls[indeks++];
      if (penuh) {
        peta[url] = { ok: false, alasan: 'Dilewati: batas total ukuran gambar tercapai.' };
      } else {
        try {
          var hasil = await ambilSatuGambarExcel_(url);
          totalBita += (hasil.data && hasil.data.byteLength) || 0;
          if (totalBita > EXPORT_GAMBAR_MAKS_MB_ * 1024 * 1024) penuh = true;
          peta[url] = { ok: true, data: hasil.data, ext: hasil.ext, lebar: hasil.lebar, tinggi: hasil.tinggi };
        } catch (galat) {
          peta[url] = { ok: false, alasan: (galat && galat.message) || 'Gambar gagal diunduh.' };
        }
      }
      selesai++;
      if (onProgres) { try { onProgres(selesai, urls.length); } catch (e) {} }
    }
  }
  var pekerjaan = [];
  for (var i = 0; i < Math.min(EXPORT_GAMBAR_KONKUREN_, urls.length); i++) pekerjaan.push(pekerja());
  await Promise.all(pekerjaan);
  return { peta: peta, dilewati: dilewati, butir: urls.length };
}

/** Ringkasan hasil pengambilan gambar untuk dialog & lembar Excel. */
function ringkasGambarStimulusExcel_(media) {
  var peta = (media && media.peta) || {};
  var ok = 0, gagal = 0, alasan = [];
  Object.keys(peta).forEach(function(url) {
    if (peta[url] && peta[url].ok) ok++;
    else {
      gagal++;
      var pesan = (peta[url] && peta[url].alasan) || 'gagal diunduh';
      if (alasan.indexOf(pesan) === -1 && alasan.length < 4) alasan.push(pesan);
    }
  });
  return { ok: ok, gagal: gagal, dilewati: (media && media.dilewati) || 0, alasan: alasan };
}

/** Baris CSV cadangan (dipakai bila pustaka ExcelJS belum termuat). */
function csvCadanganBankSoal_(baris) {
  var petaNomor = petaNomorSoal_(baris);
  var urut = urutkanSoalMenurutNomor_(baris, petaNomor);
  return [EXCEL_BANK_SOAL_HEADER_].concat(urut.map(function(question) {
    return barisExcelBankSoal_(question, petaNomor[String(question.id_soal)]);
  }));
}

/**
 * Mengekspor bank soal ke Excel.
 * mode 'tampil' = mengikuti filter Bank Soal yang sedang aktif;
 * mode 'semua'  = seluruh bank soal (sesuai hak akses akun).
 */
async function exportBankSoalExcel(mode) {
  if (ADMIN.operationBusy.exportBankSoal) return;
  var sesuaiFilter = String(mode) === 'tampil';
  var tombol = ['exportBankSoalExcel', 'exportBankSoalSemua', 'exportBankSoalFilter']
    .map(function(id) { return document.getElementById(id); }).filter(Boolean);
  // Pilihan "sisipkan gambar stimulus" dibaca dari kartu Export Bank Soal
  // (bila kotaknya tidak ada, dipakai preferensi tersimpan — bawaan: aktif).
  var kotakGambar = document.getElementById('exportBankSoalGambar');
  var mauGambar = kotakGambar ? !!kotakGambar.checked : prefGambarStimulusExcel_();
  if (kotakGambar) simpanPrefGambarStimulusExcel_(mauGambar);
  ADMIN.operationBusy.exportBankSoal = true;
  tombol.forEach(function(el) { el.disabled = true; });
  statusExportBankSoal_('<i class="fa-solid fa-circle-notch fa-spin"></i> Menyiapkan berkas Excel bank soal...');
  try {
    var seluruh = await muatBankSoalUntukExport_();
    var info = infoFilterBankSoal_();
    var tampil = sesuaiFilter ? barisTampilBankSoal_(seluruh) : seluruh.slice();
    if (sesuaiFilter && !info.adaFilter) {
      // Belum ada filter aktif: hasilnya sama dengan seluruh bank soal.
      tampil = seluruh.slice();
    }

    if (!seluruh.length) {
      statusExportBankSoal_('');
      await hasilInfo_('Bank Soal Masih Kosong',
        'Belum ada soal tersimpan pada akun ini. Tambahkan soal lewat Import Soal atau form Tambah Soal Baru, lalu ulangi export.',
        [{ label: 'Peran Akun', nilai: ADMIN.isAdmin ? 'Proktor/Admin' : 'Guru Mapel' }]);
      return;
    }
    if (!tampil.length) {
      statusExportBankSoal_('');
      await hasilInfo_('Tidak Ada Soal yang Cocok',
        'Filter Bank Soal yang aktif tidak menghasilkan satu soal pun. Kosongkan sebagian filter (atau tekan Unduh Semua Soal), lalu ulangi export.',
        [{ label: 'Filter Aktif', nilai: info.deskripsi || '-' },
         { label: 'Soal Tersimpan', nilai: String(seluruh.length) }]);
      return;
    }

    /* Soal berstimulus pada cakupan export: gambarnya diunduh lebih dulu
       (butuh waktu) supaya bisa benar-benar disisipkan ke lembar Excel. */
    var soalStimulus = tampil.filter(soalPunyaStimulusExcel_);
    var media = { aktif: false, peta: {}, dilewati: 0 };
    /* Gambar opsi/pernyataan/kategori/pasangan ikut diunduh agar dapat
       disematkan ke lembar "Gambar Opsi" pada berkas Excel. */
    var soalGambarOpsi = tampil.filter(soalPunyaGambarOpsiExcel_);
    if (mauGambar && soalStimulus.length) {
      var urlGambar = [];
      soalStimulus.forEach(function(q) {
        var url = urlStimulusExcel_(q.stimulus_gambar);
        if (url && urlGambar.indexOf(url) === -1) urlGambar.push(url);
      });
      soalGambarOpsi.forEach(function(q) {
        urlGambarOpsiExcel_(q).forEach(function(url) {
          if (url && urlGambar.indexOf(url) === -1) urlGambar.push(url);
        });
      });
      /* Gambar kunci/rubrik (semua tipe soal) ikut diunduh agar bisa disematkan. */
      tampil.forEach(function(q) {
        urlGambarKunciExcel_(q).forEach(function(url) {
          if (url && urlGambar.indexOf(url) === -1) urlGambar.push(url);
        });
      });
      media.aktif = true;
      if (urlGambar.length) {
        statusExportBankSoal_('<i class="fa-solid fa-circle-notch fa-spin"></i> Mengambil gambar (stimulus & opsi) 0/' + urlGambar.length + '...');
        var hasilGambar = await muatGambarStimulusExcel_(urlGambar, function(selesai, total) {
          statusExportBankSoal_('<i class="fa-solid fa-circle-notch fa-spin"></i> Mengambil gambar (stimulus & opsi) ' + selesai + '/' + total + '...');
        });
        media.peta = hasilGambar.peta;
        media.dilewati = hasilGambar.dilewati;
      }
    }
    var ringkasGambar = ringkasGambarStimulusExcel_(media);

    var berkas = namaBerkasExcelBankSoal_(tampil, info);
    var pakaiCsv = false;
    try {
      statusExportBankSoal_('<i class="fa-solid fa-circle-notch fa-spin"></i> Menyusun berkas Excel' + (ringkasGambar.ok ? ' dengan ' + ringkasGambar.ok + ' gambar...' : '...'));
      var blob = await buatExcelBankSoal_({
        seluruh: seluruh, tampil: tampil, info: info,
        mode: (sesuaiFilter && info.adaFilter) ? 'tampil' : 'semua',
        media: media
      });
      unduhBlob_(blob, berkas);
    } catch (galatExcel) {
      pakaiCsv = true;
      berkas = berkas.replace(/\.xlsx$/i, '.csv');
      unduhCsv_(csvCadanganBankSoal_(tampil), berkas);
    }

    var aktif = tampil.filter(function(q) { return !!q.aktif; }).length;
    var mapel = {};
    tampil.forEach(function(q) { mapel[String(q.mapel || '(tanpa mapel)')] = true; });
    statusExportBankSoal_('');
    var adaLembarGambar = media.aktif && soalStimulus.length;
    /* Lembar yang benar-benar dibuat pada berkas ini (urutan sama dengan Excel). */
    var lembarBerkas = ['Bank Soal', 'Rincian & Kunci'];
    if (adaLembarGambar) lembarBerkas.push('Gambar Stimulus');
    if (tampil.some(function(q) { return String(q.tipe || '').toUpperCase() === 'PGK'; })) lembarBerkas.push('PGK Kategori');
    if (tampil.some(function(q) { return String(q.tipe || '').toUpperCase() === 'MENJODOHKAN'; })) lembarBerkas.push('Menjodohkan');
    lembarBerkas.push('Rekap');
    var rincianGambar = [];
    if (soalStimulus.length) {
      rincianGambar.push({
        label: 'Gambar Stimulus',
        nilai: !mauGambar ? 'Tidak Disisipkan (Pilihan Dimatikan)'
          : (ringkasGambar.ok + ' Disisipkan' + (ringkasGambar.gagal ? ', ' + ringkasGambar.gagal + ' Gagal' : '') +
             (ringkasGambar.dilewati ? ', ' + ringkasGambar.dilewati + ' Dilewati' : ''))
      });
      if (mauGambar && ringkasGambar.gagal && ringkasGambar.alasan.length) {
        rincianGambar.push({ label: 'Sebab Gambar Gagal', nilai: ringkasGambar.alasan.join('; ') });
      }
    }
    await (pakaiCsv ? hasilInfo_ : hasilSukses_)(
      pakaiCsv ? 'Bank Soal Diunduh (CSV cadangan)' : 'Bank Soal Berhasil Diexport',
      (pakaiCsv
        ? 'Pustaka Excel (exceljs.min.js) belum termuat pada perangkat ini sehingga bank soal diunduh sebagai CSV dengan kolom yang sama seperti tabel Bank Soal. Unggah exceljs.min.js ke hosting agar berkas .xlsx berformat rapi dapat dibuat.'
        : 'Berkas .xlsx berisi ' + lembarBerkas.length + ' lembar: pertanyaan, opsi, dan kunci ditulis lengkap tanpa pemotongan' +
          (adaLembarGambar ? ', gambar stimulus ikut disisipkan' : '') + '.') +
      ' Berkas tersimpan di folder Unduhan perangkat Anda.',
      [{ label: 'Nama Berkas', nilai: berkas },
       { label: 'Jumlah Soal', nilai: String(tampil.length) + ' Butir' },
       { label: 'Aktif / Nonaktif', nilai: aktif + ' / ' + (tampil.length - aktif) },
       { label: 'Mapel Tercakup', nilai: String(Object.keys(mapel).length) + ' Mapel' },
       { label: 'Cakupan', nilai: (sesuaiFilter && info.adaFilter) ? info.deskripsi : 'Seluruh Bank Soal' }]
      .concat(rincianGambar)
      .concat([{ label: 'Lembar Berkas', nilai: lembarBerkas.join(', ') },
               { label: 'Diproses Sebagai', nilai: (ADMIN.isAdmin ? 'Proktor/Admin' : 'Guru Mapel') + (ADMIN.nama ? ' — ' + ADMIN.nama : '') }]));
  } catch (galat) {
    statusExportBankSoal_('');
    if (isAdminSessionInvalidMessage_((galat && galat.message) || '')) return;
    await hasilGagal_('Export Bank Soal Gagal',
      (galat && galat.message) || 'Berkas Excel bank soal tidak dapat dibuat. Muat ulang panel lalu coba lagi.');
  } finally {
    ADMIN.operationBusy.exportBankSoal = false;
    tombol.forEach(function(el) { el.disabled = false; });
  }
}

function unduhCsv_(rows, fileName) {
  var csv = rows.map(function(row) {
    return row.map(function(cell) {
      var text = String(cell === undefined || cell === null ? '' : cell);
      return /[",\n;]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    }).join(',');
  }).join('\r\n');
  unduhBlob_(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }), fileName);
}

function unduhBlob_(blob, fileName) {
  var url = URL.createObjectURL(blob);
  var link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(function() { URL.revokeObjectURL(url); }, 4000);
}

/**
 * Membaca CSV sederhana (mendukung tanda kutip dan pemisah koma/titik koma).
 */
function parseCsv_(text) {
  var content = String(text || '').replace(/^\ufeff/, '');
  var delimiter = (content.split('\n')[0].split(';').length > content.split('\n')[0].split(',').length) ? ';' : ',';
  var rows = [];
  var row = [];
  var value = '';
  var inQuote = false;
  for (var i = 0; i < content.length; i++) {
    var char = content.charAt(i);
    if (inQuote) {
      if (char === '"') {
        if (content.charAt(i + 1) === '"') { value += '"'; i++; }
        else inQuote = false;
      } else value += char;
      continue;
    }
    if (char === '"') { inQuote = true; continue; }
    if (char === delimiter) { row.push(value); value = ''; continue; }
    if (char === '\r') continue;
    if (char === '\n') { row.push(value); rows.push(row); row = []; value = ''; continue; }
    value += char;
  }
  if (value !== '' || row.length) { row.push(value); rows.push(row); }
  return rows.filter(function(item) { return item.some(function(cell) { return String(cell).trim() !== ''; }); });
}

function bacaFileTeks_(file) {
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = function() { reject(new Error('Berkas tidak dapat dibaca.')); };
    reader.readAsText(file, 'UTF-8');
  });
}

function barisKeObjek_(rows) {
  if (!rows.length) return [];
  var header = rows[0].map(function(cell) {
    return String(cell || '').trim().toLowerCase().replace(/\s+/g, '_');
  });
  return rows.slice(1).map(function(row) {
    var item = {};
    header.forEach(function(key, index) { if (key) item[key] = String(row[index] === undefined ? '' : row[index]).trim(); });
    return item;
  });
}

function setImportMessage_(id, text, tone) {
  var element = document.getElementById(id);
  element.className = 'media-status show ' + (tone || 'info');
  element.innerHTML = text;
}

/** Membaca berkas biner (ArrayBuffer) — dipakai untuk file Excel. */
function bacaFileBinar_(file) {
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = function() { reject(new Error('Berkas tidak dapat dibaca.')); };
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Mengubah berkas hasil pilih (Excel .xlsx/.xls atau CSV) menjadi daftar
 * baris. Sheet pertama dipakai; header dikenali dari baris pertama.
 */
async function barisDariBerkasSoal_(file) {
  var nama = String(file.name || '');
  if (/\.(xlsx|xls)$/i.test(nama)) {
    if (!window.XLSX || !window.XLSX.read || !window.XLSX.utils) {
      throw new Error('Pustaka pembaca Excel belum termuat. Muat ulang halaman panel, lalu coba lagi.');
    }
    var buffer = await bacaFileBinar_(file);
    var buku = window.XLSX.read(buffer, { type: 'array' });
    if (!buku.SheetNames || !buku.SheetNames.length || !buku.Sheets[buku.SheetNames[0]]) {
      throw new Error('Berkas Excel tidak berisi sheet apa pun.');
    }
    var semua = [];
    buku.SheetNames.forEach(function(namaSheet) {
      if (String(namaSheet).toUpperCase() === 'PETUNJUK') return;
      var rowsSheet = window.XLSX.utils.sheet_to_json(buku.Sheets[namaSheet], { header: 1, defval: '' });
      if (!rowsSheet.length) return;
      var tipeSheet = String(namaSheet || '').toUpperCase().replace(/[\s-]+/g, '_');
      if (tipeSheet === 'SOAL') {
        if (!semua.length) semua.push(rowsSheet[0]);
        rowsSheet.slice(1).forEach(function(row) { if (row.some(function(c) { return String(c || '').trim() !== ''; })) semua.push(row); });
        return;
      }
      var header = rowsSheet[0].map(function(c) { return String(c || '').trim().toLowerCase().replace(/\s+/g, '_'); });
      var canonical = ['nomor','tipe','pertanyaan','opsi','kunci_jawaban','poin','tingkat','aktif'];
      if (!semua.length) semua.push(canonical);
      rowsSheet.slice(1).forEach(function(row) {
        var obj = {}; header.forEach(function(k, i) { if (k) obj[k] = String(row[i] === undefined ? '' : row[i]).trim(); });
        if (!Object.keys(obj).some(function(k) { return obj[k] !== ''; })) return;
        var out = { nomor: obj.nomor || '', tipe: tipeSheet, pertanyaan: obj.pertanyaan || '', opsi: '', kunci_jawaban: obj.kunci_jawaban || '', poin: obj.poin || '', tingkat: obj.tingkat || '', aktif: obj.aktif || 'YA' };
        var keys = Object.keys(obj);
        if (tipeSheet === 'PG' || tipeSheet === 'PGK_MCMA') {
          out.opsi = keys.filter(function(k) { return /^opsi_[a-j]$/.test(k); }).sort().map(function(k) { return obj[k]; }).filter(Boolean).join('|');
        } else if (tipeSheet === 'PGK') {
          var pernyataan = [], kunci = [];
          for (var i = 1; i <= 10; i++) { if (obj['pernyataan_' + i]) { pernyataan.push(obj['pernyataan_' + i]); kunci.push(obj['kunci_' + i] || ''); } }
          out.opsi = pernyataan.join('|'); out.kunci_jawaban = kunci.join(',');
        } else if (tipeSheet === 'MENJODOHKAN') {
          out.opsi = keys.filter(function(k) { return /^pasangan_[0-9]+$/.test(k); }).sort(function(a,b) { return parseInt(a.split('_')[1],10)-parseInt(b.split('_')[1],10); }).map(function(k) { return obj[k]; }).filter(Boolean).join('|');
          out.kunci_jawaban = '';
        }
        semua.push(canonical.map(function(k) { return out[k] === undefined ? '' : out[k]; }));
      });
    });
    return semua;
  }
  return parseCsv_(await bacaFileTeks_(file));
}

/**
 * Menyusun payload import dari baris objek. REVISI 4:
 * - `mapel` setiap baris DIPAKSA ke mapel tujuan (mapel yang diampu akun
 *   ini) — kolom mapel pada berkas diabaikan;
 * - baris diurutkan berdasarkan kolom `nomor` (baris tanpa nomor
 *   mengikuti urutan berkas di akhir), sehingga susunan bank soal sesuai
 *   penomoran guru;
 * - awalan nomor lama ("1. ...") dihilangkan dari teks pertanyaan agar
 *   kolom pertanyaan tetap bersih.
 */
function opsiImportKeArray_(nilai) {
  if (Array.isArray(nilai)) return nilai.map(function(x) { return String(x || '').trim(); }).filter(Boolean);
  var teks = String(nilai || '').trim();
  if (!teks) return [];
  if (teks.charAt(0) === '[') {
    try {
      var parsed = JSON.parse(teks);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {}
  }
  return teks.split('|').map(function(x) { return String(x || '').trim(); }).filter(Boolean);
}

function susunPayloadImportSoal_(objects, mapelTujuan) {
  var mapel = String(mapelTujuan || '').trim();
  var diberiNomor = (objects || []).map(function(item, index) {
    var nomorTeks = String(item.nomor || item.nomor_soal || item.no || '').trim();
    var bersih = nomorTeks.replace(/[^0-9]/g, '');
    return {
      index: index,
      nomor: (nomorTeks !== '' && bersih !== '' && !isNaN(Number(bersih))) ? Number(bersih) : null,
      item: item
    };
  });
  diberiNomor.sort(function(a, b) {
    if (a.nomor === null && b.nomor === null) return a.index - b.index;
    if (a.nomor === null) return 1;
    if (b.nomor === null) return -1;
    return (a.nomor - b.nomor) || (a.index - b.index);
  });
  var nomorMin = null, nomorMaks = null;
  var payload = diberiNomor.map(function(entri) {
    var item = entri.item;
    var pertanyaan = String(item.pertanyaan || item.soal || '').trim();
    if (pertanyaan) {
      var pola;
      if (entri.nomor !== null) {
        var angka = String(entri.nomor).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        pola = new RegExp('^' + angka + '[.)\\-](?=\\s|$)', 'i');
      } else {
        pola = /^\d{1,4}[.)\\-](?=\s|$)/;
      }
      if (pola.test(pertanyaan)) pertanyaan = pertanyaan.replace(pola, '').trim();
    }
    if (entri.nomor !== null) {
      if (nomorMin === null || entri.nomor < nomorMin) nomorMin = entri.nomor;
      if (nomorMaks === null || entri.nomor > nomorMaks) nomorMaks = entri.nomor;
    }
    return {
      tipe: String(item.tipe || item.jenis || 'PG').toUpperCase().replace(/[\s-]+/g, '_'),
      pertanyaan: pertanyaan,
      opsi: opsiImportKeArray_(item.opsi || item.pilihan || ''),
      kunci_jawaban: String(item.kunci_jawaban || item.kunci || '').trim(),
      poin: item.poin || item.skor || 10,
      // Mapel dari pengaturan akun, bukan dari berkas (lihat REVISI 4).
      mapel: mapel,
      stimulus_gambar: String(item.stimulus_gambar || item.gambar || '').trim(),
      stimulus_video: String(item.stimulus_video || item.video || '').trim(),
      stimulus_deskripsi: String(item.stimulus_deskripsi || item.deskripsi_stimulus || '').trim(),
      tingkat: tingkatDariNilai_(item.tingkat || item.kelas || item.kelas_sasaran || ''),
      aktif: !/^(tidak|no|0|nonaktif|false)$/i.test(String(item.aktif || 'YA').trim())
    };
  });
  return { payload: payload, nomorMin: nomorMin, nomorMaks: nomorMaks };
}

/** Pembaca nilai dropdown "Mapel tujuan" pada kartu Import Soal. */
function nilaiMapelImport_() {
  // Import selalu memakai mapel aktif pada Pengaturan, bukan pilihan di file.
  var aktif = '';
  try { aktif = String(mapelAktifTerpilih_() || '').trim(); } catch (e) {}
  if (aktif) return aktif;
  try {
    aktif = String((ADMIN.settings && (ADMIN.settings.mapelAktif || ADMIN.settings.mapel)) || '').trim();
  } catch (e) {}
  return aktif || mapelDiujikan_();
}

/**
 * Mengisi dropdown "Mapel tujuan" dengan daftar mapel yang diampu akun ini
 * (dari pengaturan admin, maks. 2 untuk guru). Pilihan lama dipertahankan
 * bila masih ada; default = mapel aktif bila termasuk daftar.
 */
function isiPilihanMapelImport_() {
  var el = document.getElementById('importSoalMapel');
  if (!el) return;
  var sebelum = String(el.value || '').trim();
  var aktif = String(mapelAktifTerpilih_() || (ADMIN.settings && (ADMIN.settings.mapelAktif || ADMIN.settings.mapel)) || '').trim();
  // Bila admin sudah menetapkan mapel tugas akun ini, daftar import dibatasi
  // pada mapel tugas tersebut. Mapel aktif yang tidak ada di daftar berarti
  // pengaturan belum sinkron -> jangan dipakai sebagai tujuan import, beri
  // peringatan (lihat bawah) supaya soal tidak masuk ke mapel yang bukan tugas.
  var ditetapkan = (ADMIN.mapelDiampu || []).filter(function(m) { return String(m || '').trim(); });
  var daftar = ditetapkan.length ? ditetapkan.slice() : daftarMapelMilik_(aktif);
  var html = daftar.map(function(m) {
    return '<option value="' + escapeAdmin(m) + '">' + escapeAdmin(m) + '</option>';
  }).join('');
  if (!daftar.length) html = '<option value="">Belum ada mapel — tetapkan di Pengaturan</option>';
  el.innerHTML = html;
  // Urutan pilihan: nilai yang tadi dipilih -> MAPEL AKTIF di Pengaturan ->
  // pilihan pertama. Tanpa langkah kedua, akun dengan beberapa mapel selalu
  // kembali ke mapel pertama pada daftar (mis. PAI) walau mapel aktifnya PKN,
  // sehingga soal hasil import bisa masuk ke mapel yang salah.
  var cocok = daftar.filter(function(m) { return m.toLowerCase() === sebelum.toLowerCase(); })[0];
  var cocokAktif = daftar.filter(function(m) { return m.toLowerCase() === aktif.toLowerCase(); })[0];
  el.value = cocok || cocokAktif || daftar[0] || '';
  // peringatan kecil bila mapel aktif belum ada di daftar (pengaturan belum disimpan)
  var pesanMapel = document.getElementById('importSoalMapelInfo');
  if (pesanMapel) {
    if (aktif && !cocokAktif) {
      pesanMapel.textContent = 'Mapel aktif "' + aktif + '" belum tersimpan di Pengaturan; pilihan di atas masih mapel lain. Simpan Pengaturan dulu bila ingin mengimport ke mapel aktif.';
      pesanMapel.style.display = '';
    } else {
      pesanMapel.textContent = '';
      pesanMapel.style.display = 'none';
    }
  }
}

/**
 * REVISI 5 (2026-09-24) — PERBAIKAN DROPDOWN "MAPEL TUJUAN" KOSONG.
 * Penyebab: tab Kelola Soal tampil default setelah login (pane-soal
 * berkelas "show" & ADMIN.activeTab = 'soal'), sehingga switchAdminTab()
 * -> loadQuestions() — satu-satunya pengisi dropdown ini — tidak pernah
 * terpanggil; bank soal hanya digambar oleh loadAdminBootstrap().
 * Kini dropdown juga diisi dari bootstrap, penerapan hak akses,
 * pengaturan, dan info mapel guru. Pembungkus ini tidak pernah melempar
 * galat agar alur pemanggilnya tidak ikut gagal.
 */
function segarkanMapelImport_() {
  try {
    isiPilihanMapelImport_();
  } catch (galat) {
    console.warn('[SIADO] Dropdown "Mapel tujuan" gagal diisi:', galat);
  }
}

async function importSoalDariFile() {
  var input = document.getElementById('importSoalFile');
  var file = input && input.files ? input.files[0] : null;
  if (!file) {
    setImportMessage_('importSoalResult', 'Pilih berkas terlebih dahulu.', 'err');
    await hasilInfo_('Berkas Belum Dipilih', 'Pilih berkas Excel (.xlsx) hasil unduh template — atau CSV lama — lalu tekan Import Sekarang.');
    return;
  }
  // Mapel import selalu mengikuti Pengaturan > Mata pelajaran yang diujikan (mapel aktif).
  var mapelTujuan = nilaiMapelImport_();
  if (!mapelTujuan) {
    setImportMessage_('importSoalResult', 'Mapel aktif belum ditetapkan pada Pengaturan.', 'err');
    await hasilInfo_('Mapel Aktif Belum Ditentukan',
      'Tetapkan dulu "Mata pelajaran yang diujikan (mapel aktif)" pada menu Pengaturan, lalu ulangi import.', [
        { label: 'Berkas dipilih', nilai: file.name }
      ]);
    return;
  }
  if (/\.(docx?|odt|rtf|pages)$/i.test(file.name)) {
    setImportMessage_('importSoalResult', 'Berkas Word tidak dapat dibaca langsung. Simpan sebagai <b>Excel (.xlsx)</b> lalu import kembali.', 'err');
    await hasilInfo_('Format Word',
      'Buka berkas di Word/Google Docs, lalu pilih Simpan/Unduh Sebagai Excel (.xlsx) — atau salin tabel soalnya ke Excel mengikuti struktur template — dan import kembali.', [
        { label: 'Berkas dipilih', nilai: file.name }
      ]);
    return;
  }
  if (ADMIN.operationBusy.importSoal) return;
  ADMIN.operationBusy.importSoal = true;
  setImportMessage_('importSoalResult', '<i class="fa-solid fa-circle-notch fa-spin"></i> Membaca dan mengirim data soal...', 'info');
  try {
    var rows = await barisDariBerkasSoal_(file);
    var objects = barisKeObjek_(rows);
    if (!objects.length) throw new Error('Berkas tidak berisi data soal.');
    var susunan = susunPayloadImportSoal_(objects, mapelTujuan);
    if (!susunan.payload.length) throw new Error('Tidak ada baris soal yang terbaca pada berkas.');
    var result = await apiWajib_('importSoalBatch', { rows: susunan.payload });
    var pesan = '<i class="fa-solid fa-circle-check"></i> ' + escapeAdmin(result.message || ('Import selesai. ' + (result.berhasil || 0) + ' soal ditambahkan.'));
    if (result.gagal && result.gagal.length) {
      pesan += '<br><b>Baris yang dilewati:</b><br>' + result.gagal.slice(0, 15).map(function(item) {
        return '• ' + escapeAdmin(typeof item === 'string' ? item : (item.baris + ': ' + item.alasan));
      }).join('<br>');
    }
    setImportMessage_('importSoalResult', pesan, result.gagal && result.gagal.length ? 'info' : 'ok');
    input.value = '';
    await segarkanSenyap_([loadQuestions, loadDashboard]);
    var jumlahGagal = (result.gagal || []).length;
    var labelNomor = susunan.nomorMin === null
      ? 'urutan berkas'
      : (susunan.nomorMaks > susunan.nomorMin ? susunan.nomorMin + '–' + susunan.nomorMaks : String(susunan.nomorMin));
    await (jumlahGagal ? hasilInfo_ : hasilSukses_)(
      jumlahGagal ? 'Import Selesai Sebagian' : 'Import Soal Berhasil',
      (jumlahGagal
        ? 'Sebagian baris tidak dapat diproses. Rincian baris yang dilewati tampil di bawah tombol Import. '
        : 'Seluruh soal tersimpan otomatis ke bank soal akun ini. ') +
      'Stimulus gambar/video dapat diunggah kemudian lewat tombol <b>Edit</b> pada Bank Soal.',
      [ { label: 'Mapel tujuan', nilai: mapelTujuan },
        { label: 'Nomor soal', nilai: labelNomor },
        { label: 'Baris dibaca', nilai: String(susunan.payload.length) },
        { label: 'Berhasil', nilai: String(result.berhasil || 0) },
        { label: 'Dilewati', nilai: String(jumlahGagal) } ]);
  } catch (error) {
    setImportMessage_('importSoalResult', '<i class="fa-solid fa-circle-exclamation"></i> ' + escapeAdmin(error.message || 'Import soal gagal.'), 'err');
    await hasilGagal_('Import Soal Gagal', error.message || 'Import soal gagal.');
  } finally { ADMIN.operationBusy.importSoal = false; }
}

/* ==================================================================
 * EXPORT LAPORAN
 * ================================================================== */
async function exportLaporanFile(format) {
  if (ADMIN.operationBusy.export) return;
  ADMIN.operationBusy.export = true;
  var status = document.getElementById('exportStatus');
  var namaFormat = format === 'pdf' ? 'PDF' : 'Excel';
  status.className = 'media-status show info';
  status.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Menyusun laporan ' + namaFormat + '. Proses ini bisa memakan waktu beberapa detik...';
  try {
    /*
     * Backend Supabase mengembalikan data laporan (hasil/pelanggaran), bukan
     * base64 seperti backend Google Apps Script lama. Kedua bentuk respons
     * tetap didukung agar frontend ini kompatibel saat dipindahkan.
     */
    var result = await apiWajib_('exportLaporan', {
      format: format,
      kelas: document.getElementById('exportKelas').value.trim()
    });
    var fileName;
    if (result.base64 && result.fileName) {
      // Kompatibilitas backend GAS lama.
      unduhBlob_(base64KeBlob_(result.base64, result.mimeType), result.fileName);
      fileName = result.fileName;
    } else {
      var laporan = siapkanDataLaporan_(result, document.getElementById('exportKelas').value.trim());
      if (!laporan.nilai.length && !laporan.pelanggaran.length) {
        throw new Error('Belum ada data nilai atau pelanggaran untuk diexport.');
      }
      var blob = format === 'pdf' ? buatPdfLaporan_(laporan) : await buatExcelLaporan_(laporan);
      fileName = namaBerkasLaporan_(format, laporan.filterKelas);
      unduhBlob_(blob, fileName);
    }
    status.className = 'media-status show ok';
    status.innerHTML = '<i class="fa-solid fa-circle-check"></i> Laporan <b>' + escapeAdmin(fileName) + '</b> berhasil diunduh.';
    var kelasDipilih = document.getElementById('exportKelas').value.trim();
    await hasilSukses_('Laporan Berhasil Diunduh',
      'Berkas laporan tersimpan di folder unduhan perangkat Anda.', [
        { label: 'Nama berkas', nilai: fileName || '-' },
        { label: 'Format', nilai: namaFormat },
        { label: 'Cakupan', nilai: kelasDipilih ? ('Kelas ' + kelasDipilih) : 'Semua Kelas' }
      ]);
  } catch (error) {
    status.className = 'media-status show err';
    status.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i> ' + escapeAdmin(error.message || 'Laporan gagal dibuat.');
    await hasilGagal_('Laporan Gagal Dibuat', error.message || 'Laporan gagal dibuat.', [
      { label: 'Format diminta', nilai: namaFormat }
    ]);
  } finally { ADMIN.operationBusy.export = false; }
}

/* ==================================================================
 * EXPORT BROWSER (Supabase)
 *
 * Fungsi SQL export_laporan sengaja hanya mengirim data JSON agar tidak
 * menyimpan berkas sementara di server. SheetJS dan jsPDF yang dimuat lokal
 * oleh admin.html membentuk berkas .xlsx / .pdf asli di browser.
 * ================================================================== */
function siapkanDataLaporan_(result, filterKelas) {
  var info = (result && result.info) || {};
  var ujian = info.ujian || {};
  var nilai = Array.isArray(result && result.hasil) ? result.hasil : [];
  var pelanggaran = Array.isArray(result && result.pelanggaran) ? result.pelanggaran : [];
  var rekap = Array.isArray(result && result.rekap) ? result.rekap : [];
  return {
    sekolah: String(info.sekolah || 'SMP LABSCHOOL UNTAD PALU'),
    mapel: String(ujian.mapel || ''),
    guru: String(ujian.namaGuruMapel || ujian.namaPemilik || info.oleh || ''),
    kkm: angkaLaporan_(ujian.kkm, 75),
    dibuat: info.dibuat || new Date().toISOString(),
    filterKelas: String(filterKelas || ''),
    nilai: nilai,
    pelanggaran: pelanggaran,
    rekap: rekap
  };
}

function angkaLaporan_(nilai, fallback) {
  var n = Number(nilai);
  return isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
}

function teksLaporan_(nilai, fallback) {
  if (nilai === null || nilai === undefined || nilai === '') return fallback === undefined ? '' : fallback;
  return String(nilai);
}

function labelKehadiranLaporan_(nilai) {
  var v = teksLaporan_(nilai, 'HADIR').replace(/_/g, ' ').toLowerCase();
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : 'Hadir';
}

function labelKelulusanLaporan_(row, kkmDefault) {
  var status = teksLaporan_(row && row.status_kelulusan, '').replace(/_/g, ' ').toUpperCase();
  if (status) return status;
  if (angkaLaporan_(row && row.belum_dinilai, 0) > 0) return 'MENUNGGU PENILAIAN';
  return angkaLaporan_(row && row.persen, 0) >= angkaLaporan_(row && row.kkm, kkmDefault) ? 'TUNTAS' : 'REMEDIAL';
}

function labelPelanggaranLaporan_(row) {
  if (row && (row.jenis_label || row.label)) return teksLaporan_(row.jenis_label || row.label);
  var labels = {
    INDIKASI_AI: 'Indikasi jawaban dari aplikasi AI (tersembunyi dari peserta)',
    PINDAH_TAB: 'Berpindah tab / aplikasi',
    KELUAR_FULLSCREEN: 'Keluar layar penuh',
    CETAK_HALAMAN: 'Mencetak halaman',
    TANGKAPAN_LAYAR: 'Tangkapan layar',
    DEVTOOLS: 'Membuka alat pengembang',
    DISKUALIFIKASI: 'Didiskualifikasi'
  };
  var jenis = teksLaporan_(row && row.jenis, '').toUpperCase();
  return labels[jenis] || jenis.replace(/_/g, ' ') || '-';
}

function waktuLaporan_(nilai, denganDetik) {
  if (!nilai) return '-';
  var date = new Date(nilai);
  if (isNaN(date.getTime())) return String(nilai);
  var opsi = { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' };
  if (denganDetik) opsi.second = '2-digit';
  return date.toLocaleString('id-ID', opsi).replace(/\./g, ':');
}

function infoLaporan_(laporan) {
  return 'Mata Pelajaran: ' + (laporan.mapel || '-') + ' | Guru: ' + (laporan.guru || '-') +
    ' | KKM: ' + laporan.kkm + ' | Kelas: ' + (laporan.filterKelas || 'Semua') +
    ' | Dicetak: ' + waktuLaporan_(laporan.dibuat, false);
}

function dataNilaiLaporan_(laporan) {
  return laporan.nilai.map(function(row, index) {
    var kkm = angkaLaporan_(row.kkm, laporan.kkm);
    return [
      index + 1,
      teksLaporan_(row.nama), teksLaporan_(row.kelas), teksLaporan_(row.username),
      labelKehadiranLaporan_(row.kehadiran), teksLaporan_(row.mapel, laporan.mapel),
      teksLaporan_(row.guru_mapel, laporan.guru), angkaLaporan_(row.benar, 0),
      angkaLaporan_(row.salah, 0), angkaLaporan_(row.total_nilai, 0),
      angkaLaporan_(row.total_poin, 0), angkaLaporan_(row.persen, 0), kkm,
      labelKelulusanLaporan_(row, laporan.kkm), angkaLaporan_(row.jumlah_pelanggaran, 0),
      waktuLaporan_(row.finished_at, false)
    ];
  });
}

function dataPelanggaranLaporan_(laporan) {
  return laporan.pelanggaran.map(function(row, index) {
    return [
      index + 1, waktuLaporan_(row.timestamp || row.created_at, true), teksLaporan_(row.nama),
      teksLaporan_(row.kelas), teksLaporan_(row.username), labelPelanggaranLaporan_(row),
      teksLaporan_(row.detail, '-'), angkaLaporan_(row.jumlah_ke || row.jumlah, 0),
      teksLaporan_(row.tindakan, '-').replace(/_/g, ' '), teksLaporan_(row.email_status, '-')
    ];
  });
}

function dataRekapLaporan_(laporan) {
  return laporan.rekap.map(function(row, index) {
    return [
      index + 1, teksLaporan_(row.kelas), teksLaporan_(row.mapel, laporan.mapel),
      angkaLaporan_(row.jumlah_peserta, 0), angkaLaporan_(row.selesai, 0),
      angkaLaporan_(row.tuntas, 0), angkaLaporan_(row.remedial, 0),
      angkaLaporan_(row.menunggu_penilaian, 0), angkaLaporan_(row.rata_rata, 0),
      angkaLaporan_(row.tertinggi, 0), angkaLaporan_(row.terendah, 0), angkaLaporan_(row.pelanggaran, 0)
    ];
  });
}

function namaBerkasLaporan_(format, filterKelas) {
  var sekarang = new Date();
  var pad = function(n) { return String(n).padStart(2, '0'); };
  var stamp = sekarang.getFullYear() + pad(sekarang.getMonth() + 1) + pad(sekarang.getDate()) + '-' +
    pad(sekarang.getHours()) + pad(sekarang.getMinutes());
  var kelas = teksLaporan_(filterKelas).replace(/[^a-z0-9_-]+/gi, '').slice(0, 30);
  return 'Laporan-Ujian-' + (kelas ? kelas + '-' : '') + stamp + '.' + (format === 'pdf' ? 'pdf' : 'xlsx');
}

async function buatExcelLaporan_(laporan) {
  /*
   * SheetJS CE membentuk .xlsx dengan baik, tetapi tidak menjamin penulisan
   * style sel. ExcelJS dipakai di sini agar warna, font, border, lebar kolom,
   * freeze pane, filter, dan tata cetak benar-benar tersimpan di Excel.
   */
  if (!window.ExcelJS || !window.ExcelJS.Workbook) {
    throw new Error('Pustaka ExcelJS belum dimuat. Unggah exceljs.min.js di root repository bersama admin.html.');
  }
  var ExcelJS = window.ExcelJS;
  var workbook = new ExcelJS.Workbook();
  workbook.creator = 'SIADO — Sistem Informasi Asesmen Digitalisasi Online';
  workbook.lastModifiedBy = laporan.guru || 'SIADO';
  workbook.created = new Date(laporan.dibuat || Date.now());
  workbook.modified = new Date();
  workbook.properties.title = 'Laporan Ujian ' + laporan.sekolah;
  workbook.properties.subject = laporan.mapel || 'Laporan Ujian';
  workbook.properties.description = 'Laporan nilai, pelanggaran, dan rekap hasil ujian.';

  var headerNilai = ['No', 'Nama Peserta', 'Kelas', 'Username', 'Kehadiran', 'Mata Pelajaran', 'Guru Mapel',
    'Benar', 'Salah', 'Nilai', 'Poin Maks', 'Persen (%)', 'KKM', 'Status', 'Pelanggaran', 'Selesai'];
  var headerPelanggaran = ['No', 'Waktu', 'Nama Peserta', 'Kelas', 'Username', 'Jenis Pelanggaran',
    'Detail', 'Pelanggaran Ke', 'Tindakan', 'Status Email'];
  var headerRekap = ['No', 'Kelas', 'Mata Pelajaran', 'Peserta', 'Selesai', 'Tuntas', 'Remedial',
    'Menunggu Penilaian', 'Rata-rata (%)', 'Tertinggi (%)', 'Terendah (%)', 'Pelanggaran'];

  tambahSheetExcelProfesional_(workbook, {
    nama: 'Nilai',
    judul: 'LAPORAN NILAI UJIAN',
    laporan: laporan,
    header: headerNilai,
    rows: dataNilaiLaporan_(laporan),
    warnaUtama: 'FF1F4E78',
    warnaAksen: 'FFD9EAF7',
    lebar: [6, 29, 18, 18, 15, 23, 23, 9, 9, 11, 12, 13, 9, 23, 14, 21],
    tipe: 'nilai'
  });
  tambahSheetExcelProfesional_(workbook, {
    nama: 'Pelanggaran',
    judul: 'LAPORAN PELANGGARAN UJIAN',
    laporan: laporan,
    header: headerPelanggaran,
    rows: dataPelanggaranLaporan_(laporan),
    warnaUtama: 'FF9E2A2B',
    warnaAksen: 'FFFBE1E1',
    lebar: [6, 22, 29, 18, 18, 30, 48, 16, 23, 18],
    tipe: 'pelanggaran'
  });
  tambahSheetExcelProfesional_(workbook, {
    nama: 'Rekap',
    judul: 'REKAP HASIL UJIAN',
    laporan: laporan,
    header: headerRekap,
    rows: dataRekapLaporan_(laporan),
    warnaUtama: 'FF0B6E69',
    warnaAksen: 'FFD8F0EC',
    lebar: [6, 18, 23, 12, 12, 12, 13, 23, 17, 17, 17, 15],
    tipe: 'rekap'
  });

  var output = await workbook.xlsx.writeBuffer();
  return new Blob([output], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
}

/* Palet SIADO yang konsisten pada seluruh worksheet Excel. */
var GAYA_EXCEL_LAPORAN = {
  putih: 'FFFFFFFF',
  teks: 'FF183B56',
  teksSekunder: 'FF5D7285',
  garis: 'FFD5E2EC',
  garisLembut: 'FFE8EFF5',
  abuMuda: 'FFF4F8FB',
  hijau: 'FFE2F3E8',
  teksHijau: 'FF147A3D',
  merah: 'FFFBE5E5',
  teksMerah: 'FFB42318',
  kuning: 'FFFFF3D6',
  teksKuning: 'FF9A6700'
};

function warnaPolaExcel_(argb) {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb: argb } };
}

function garisExcel_(warna) {
  var sisi = { style: 'thin', color: { argb: warna || GAYA_EXCEL_LAPORAN.garis } };
  return { top: sisi, left: sisi, bottom: sisi, right: sisi };
}

function tambahSheetExcelProfesional_(workbook, opsi) {
  var sheet = workbook.addWorksheet(opsi.nama, {
    properties: { defaultRowHeight: 19 },
    pageSetup: {
      orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.25, right: 0.25, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 }
    },
    views: [{ state: 'frozen', ySplit: 4, showGridLines: false }]
  });
  var panjang = opsi.header.length;
  var akhirKolom = nomorKolomExcel_(panjang);
  sheet.columns = opsi.lebar.map(function(lebar) { return { width: lebar }; });
  sheet.mergeCells(1, 1, 1, panjang);
  sheet.mergeCells(2, 1, 2, panjang);

  var selJudul = sheet.getCell('A1');
  selJudul.value = opsi.judul + ' — ' + opsi.laporan.sekolah;
  selJudul.font = { name: 'Aptos Display', size: 16, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.putih } };
  selJudul.fill = warnaPolaExcel_(opsi.warnaUtama);
  selJudul.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 33;

  var selInfo = sheet.getCell('A2');
  selInfo.value = infoLaporan_(opsi.laporan);
  selInfo.font = { name: 'Aptos', size: 10, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
  selInfo.fill = warnaPolaExcel_(opsi.warnaAksen);
  selInfo.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  sheet.getRow(2).height = 25;
  sheet.getRow(3).height = 9;

  var headerRow = sheet.getRow(4);
  headerRow.values = opsi.header;
  headerRow.height = 34;
  headerRow.eachCell(function(cell) {
    cell.font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.putih } };
    cell.fill = warnaPolaExcel_(opsi.warnaUtama);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = garisExcel_(opsi.warnaUtama);
  });

  var rows = opsi.rows || [];
  if (!rows.length) {
    var kosong = sheet.addRow(['Belum ada data pada laporan ini.']);
    sheet.mergeCells(5, 1, 5, panjang);
    kosong.height = 28;
    kosong.getCell(1).font = { name: 'Aptos', size: 10, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
    kosong.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    kosong.getCell(1).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.abuMuda);
    kosong.getCell(1).border = garisExcel_();
  } else {
    rows.forEach(function(data, index) {
      var row = sheet.addRow(data);
      row.height = 22;
      row.eachCell(function(cell, nomor) {
        cell.font = { name: 'Aptos', size: 10, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.border = garisExcel_(GAYA_EXCEL_LAPORAN.garisLembut);
        if (index % 2 === 1) cell.fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.abuMuda);
        /* REVISI rata tengah: seluruh sel baris sudah rata tengah (baris di atas). */
      });
      formatBarisExcelLaporan_(row, opsi.tipe, data, index);
    });
  }

  var barisAkhir = 4 + Math.max(rows.length, 1);
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: panjang } };
  var ringkasan = ringkasanExcelLaporan_(opsi.tipe, rows);
  var summaryRow = sheet.addRow([ringkasan]);
  sheet.mergeCells(summaryRow.number, 1, summaryRow.number, panjang);
  summaryRow.height = 26;
  var summaryCell = summaryRow.getCell(1);
  summaryCell.font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teks } };
  summaryCell.fill = warnaPolaExcel_(opsi.warnaAksen);
  summaryCell.alignment = { horizontal: 'center', vertical: 'middle' };
  summaryCell.border = garisExcel_(opsi.warnaUtama);

  var catatan = sheet.addRow(['Dokumen dibuat otomatis oleh SIADO • Sistem Informasi Asesmen Digitalisasi Online']);
  sheet.mergeCells(catatan.number, 1, catatan.number, panjang);
  catatan.height = 21;
  catatan.getCell(1).font = { name: 'Apts', size: 9, italic: true, color: { argb: GAYA_EXCEL_LAPORAN.teksSekunder } };
  catatan.getCell(1).alignment = { horizontal: 'right', vertical: 'middle' };

  sheet.pageSetup.printTitlesRow = '1:4';
  sheet.pageSetup.printArea = 'A1:' + akhirKolom + catatan.number;
  sheet.headerFooter.oddFooter = '&L' + opsi.nama + '&C&D &T&RHalaman &P dari &N';
  sheet.getColumn(1).alignment = { horizontal: 'center', vertical: 'middle' };
  return sheet;
}

function formatBarisExcelLaporan_(row, tipe, data) {
  /* Kolom angka disejajarkan serta diberi format angka yang bersih. */
  if (tipe === 'nilai') {
    [8, 9, 10, 11, 12, 13, 15].forEach(function(kolom) {
      row.getCell(kolom).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    [10, 11, 12].forEach(function(kolom) { row.getCell(kolom).numFmt = '0.00'; });
    [8, 9, 13, 15].forEach(function(kolom) { row.getCell(kolom).numFmt = '0'; });
    var kehadiran = teksLaporan_(data[4]).toUpperCase();
    var status = teksLaporan_(data[13]).toUpperCase();
    if (kehadiran !== 'HADIR') {
      row.getCell(5).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.kuning);
      row.getCell(5).font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teksKuning } };
    }
    if (status === 'TUNTAS') {
      row.getCell(14).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.hijau);
      row.getCell(14).font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teksHijau } };
    } else if (status === 'REMEDIAL') {
      row.getCell(14).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.merah);
      row.getCell(14).font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teksMerah } };
    } else {
      row.getCell(14).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.kuning);
      row.getCell(14).font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teksKuning } };
    }
    if (angkaLaporan_(data[14], 0) > 0) {
      row.getCell(15).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.merah);
      row.getCell(15).font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teksMerah } };
    }
  } else if (tipe === 'pelanggaran') {
    [1, 8].forEach(function(kolom) { row.getCell(kolom).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
    if (teksLaporan_(data[8]).toUpperCase().indexOf('DISKUALIFIKASI') !== -1) {
      row.getCell(9).fill = warnaPolaExcel_(GAYA_EXCEL_LAPORAN.merah);
      row.getCell(9).font = { name: 'Aptos', size: 10, bold: true, color: { argb: GAYA_EXCEL_LAPORAN.teksMerah } };
    }
  } else if (tipe === 'rekap') {
    for (var kolomRekap = 4; kolomRekap <= 12; kolomRekap++) {
      row.getCell(kolomRekap).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      row.getCell(kolomRekap).numFmt = kolomRekap >= 9 && kolomRekap <= 11 ? '0.00' : '0';
    }
  }
}

function ringkasanExcelLaporan_(tipe, rows) {
  if (tipe === 'nilai') {
    var tuntas = rows.filter(function(row) { return teksLaporan_(row[13]).toUpperCase() === 'TUNTAS'; }).length;
    var remedial = rows.filter(function(row) { return teksLaporan_(row[13]).toUpperCase() === 'REMEDIAL'; }).length;
    var rata = rows.length ? rows.reduce(function(total, row) { return total + angkaLaporan_(row[11], 0); }, 0) / rows.length : 0;
    return 'RINGKASAN • Peserta: ' + rows.length + '  |  Tuntas: ' + tuntas + '  |  Remedial: ' + remedial + '  |  Rata-rata: ' + rata.toFixed(2) + '%';
  }
  if (tipe === 'pelanggaran') return 'RINGKASAN • Total pelanggaran tercatat: ' + rows.length;
  var totalPeserta = rows.reduce(function(total, row) { return total + angkaLaporan_(row[3], 0); }, 0);
  return 'RINGKASAN • Kelas/Mapel: ' + rows.length + '  |  Total peserta: ' + totalPeserta;
}

function nomorKolomExcel_(nomor) {
  var hasil = '';
  while (nomor > 0) {
    var sisa = (nomor - 1) % 26;
    hasil = String.fromCharCode(65 + sisa) + hasil;
    nomor = Math.floor((nomor - 1) / 26);
  }
  return hasil;
}

function buatPdfLaporan_(laporan) {
  var JsPDF = window.jspdf && window.jspdf.jsPDF;
  if (!JsPDF) throw new Error('Pustaka PDF belum dimuat. Pastikan folder vendor/ diunggah bersama admin.html.');
  var doc = new JsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  if (typeof doc.autoTable !== 'function') {
    throw new Error('Plugin tabel PDF belum dimuat. Pastikan jspdf.plugin.autotable.min.js tersedia di folder vendor/.');
  }
  var headerNilai = ['No', 'Nama Peserta', 'Kelas', 'Username', 'Kehadiran', 'Mapel', 'Guru', 'Benar', 'Salah',
    'Nilai', 'Poin', '%', 'KKM', 'Status', 'Langgar', 'Selesai'];
  var headerPelanggaran = ['No', 'Waktu', 'Nama Peserta', 'Kelas', 'Username', 'Jenis Pelanggaran',
    'Detail', 'Ke-', 'Tindakan', 'Email'];
  gambarJudulPdf_(doc, 'LAPORAN NILAI UJIAN', laporan);
  tabelPdfLaporan_(doc, 23, headerNilai, dataNilaiLaporan_(laporan), [
    7, 28, 14, 17, 13, 20, 20, 8, 8, 9, 9, 8, 8, 19, 10, 18
  ], [31, 111, 235], 13);
  doc.addPage('a4', 'landscape');
  gambarJudulPdf_(doc, 'LAPORAN PELANGGARAN UJIAN', laporan);
  tabelPdfLaporan_(doc, 23, headerPelanggaran, dataPelanggaranLaporan_(laporan), [
    7, 22, 28, 15, 18, 28, 54, 9, 22, 17
  ], [180, 35, 24], -1);
  tambahNomorHalamanPdf_(doc);
  return doc.output('blob');
}

function gambarJudulPdf_(doc, judul, laporan) {
  doc.setTextColor(16, 42, 67);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(judul + ' — ' + laporan.sekolah, 14, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(80, 95, 110);
  doc.text(infoLaporan_(laporan), 14, 16);
}

function tabelPdfLaporan_(doc, startY, header, rows, widths, warna, kolomStatus) {
  var body = rows.length ? rows : [['Belum ada data.']];
  var stylesKolom = {};
  widths.forEach(function(width, index) { stylesKolom[index] = { cellWidth: width }; });
  doc.autoTable({
    startY: startY,
    head: [header],
    body: body,
    theme: 'grid',
    margin: { left: 8, right: 8 },
    styles: { font: 'helvetica', fontSize: 5.8, cellPadding: 0.85, overflow: 'linebreak', valign: 'middle', halign: 'center', lineColor: [205, 216, 228], lineWidth: 0.1 },
    headStyles: { fillColor: warna, textColor: 255, fontStyle: 'bold', halign: 'center', fontSize: 5.8 },
    columnStyles: stylesKolom,
    didParseCell: function(hook) {
      /* REVISI: REMEDIAL tampil tebal + merah pada laporan nilai. */
      if (hook.section === 'body' && kolomStatus >= 0 && hook.column.index === kolomStatus &&
          String(hook.cell.raw || '').toUpperCase() === 'REMEDIAL') {
        hook.cell.styles.textColor = [180, 35, 24];
        hook.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawPage: function(data) {
      if (data.pageNumber > 1) {
        doc.setFontSize(7);
        doc.setTextColor(80, 95, 110);
        doc.text('Lanjutan laporan', 14, 11);
      }
    }
  });
}

function tambahNomorHalamanPdf_(doc) {
  var pages = doc.internal.getNumberOfPages();
  for (var page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 115, 130);
    doc.text('SIADO • Halaman ' + page + ' dari ' + pages, 287, 204, { align: 'right' });
  }
}

function base64KeBlob_(base64, mimeType) {
  var binary = atob(String(base64 || ''));
  var buffer = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) buffer[i] = binary.charCodeAt(i);
  return new Blob([buffer], { type: mimeType || 'application/octet-stream' });
}

/* ==================================================================
 * PUSAT NOTIFIKASI
 * ================================================================== */
function applyNotificationBadge_(jumlah) {
  ADMIN.unreadNotif = Number(jumlah) || 0;
  var dot = document.getElementById('notifDot');
  var sidebarBadge = document.getElementById('notifSidebarBadge');
  var teks = ADMIN.unreadNotif > 99 ? '99+' : String(ADMIN.unreadNotif);
  dot.textContent = teks;
  dot.classList.toggle('show', ADMIN.unreadNotif > 0);
  sidebarBadge.textContent = teks;
  sidebarBadge.style.display = ADMIN.unreadNotif > 0 ? 'inline-block' : 'none';
}

async function loadNotificationBadge_() {
  if (!ADMIN.token) return;
  try {
    var result = await adminApi('getNotifikasi', { hanyaJumlah: true });
    if (result && result.success) applyNotificationBadge_(result.belumDibaca || 0);
  } catch (error) {}
}

async function loadNotifications() {
  if (!ADMIN.token || ADMIN.refreshBusy.notif) return;
  ADMIN.refreshBusy.notif = true;
  try {
    var result = await adminApi('getNotifikasi', {});
    if (!guardAdminResult(result)) return;
    ADMIN.notifications = result.data || [];
    applyNotificationBadge_(result.belumDibaca || 0);
    renderNotifications_(ADMIN.notifications);
  } catch (error) {
    document.getElementById('notifList').innerHTML = '<div class="empty-state"><i class="fa-solid fa-triangle-exclamation"></i> Notifikasi gagal dimuat.</div>';
  } finally { ADMIN.refreshBusy.notif = false; }
}

function renderNotifications_(rows) {
  var container = document.getElementById('notifList');
  if (!rows.length) {
    container.innerHTML = '<div class="empty-state"><i class="fa-regular fa-bell"></i> Belum ada notifikasi.</div>';
    return;
  }
  container.innerHTML = rows.map(function(item) {
    var level = String(item.level || 'INFO').toUpperCase();
    var kelas = level === 'PENTING' || level === 'BAHAYA' ? 'danger' : (level === 'PERINGATAN' ? 'warn' : '');
    var ikon = kelas === 'danger' ? 'fa-triangle-exclamation' : (kelas === 'warn' ? 'fa-circle-exclamation' : 'fa-circle-info');
    return '<article class="notif-item ' + kelas + (item.dibaca ? '' : ' unread') + '">' +
      '<div class="notif-icon"><i class="fa-solid ' + ikon + '"></i></div>' +
      '<div class="notif-body"><strong>' + escapeAdmin(item.judul) + '<span class="notif-cat">' + escapeAdmin(item.kategori || 'UMUM') + '</span></strong>' +
      '<p>' + escapeAdmin(item.pesan) + '</p>' +
      '<time>' + escapeAdmin(formatDate(item.timestamp)) + (item.sumber ? ' • ' + escapeAdmin(item.sumber) : '') + '</time></div>' +
      '<button class="mini-button delete" type="button" title="Hapus notifikasi ini" data-hapus-notif="' + escapeAdmin(item.id) + '"><i class="fa-solid fa-trash"></i></button>' +
      '</article>';
  }).join('');
  // Revisi 6: notifikasi dapat dihapus SATU PER SATU oleh semua peran
  // (admin/proktor/guru mapel), bukan hanya dihapus semua sekaligus.
  document.querySelectorAll('[data-hapus-notif]').forEach(function(button) {
    button.addEventListener('click', function() { hapusSatuNotifikasi_(this.dataset.hapusNotif); });
  });
}

async function hapusSatuNotifikasi_(id) {
  if (!id) return;
  var setujuNotif = await konfirmasi_('Notifikasi ini akan dihapus permanen.', {
    judul: 'Hapus Notifikasi', nada: 'danger', teksOk: 'Ya, Hapus' });
  if (!setujuNotif) return;
  try {
    var result = await apiWajib_('hapusNotifikasi', { id: id });
    await segarkanSenyap_([loadNotifications]);
    await hasilSukses_('Notifikasi Dihapus', result.message || 'Notifikasi berhasil dihapus.');
  } catch (error) {
    await hasilGagal_('Notifikasi Gagal Dihapus', error.message || 'Notifikasi gagal dihapus.');
  }
}

async function markNotificationsRead(id) {
  try {
    var result = await adminApi('tandaiNotifikasiDibaca', { id: id || '' });
    if (!guardAdminResult(result)) return;
    showToast(result.message || 'Notifikasi ditandai dibaca.', 'success');
    loadNotifications();
  } catch (error) { showToast('Notifikasi gagal ditandai.', 'error'); }
}

async function clearAllNotifications() {
  var setujuNotif = await konfirmasi_('Seluruh notifikasi akan dihapus permanen. Riwayat informasi tidak dapat dikembalikan.',
    { judul: 'Hapus Semua Notifikasi', nada: 'danger', teksOk: 'Ya, Hapus Semua' });
  if (!setujuNotif) return;
  try {
    var result = await apiWajib_('hapusNotifikasi', {});
    await segarkanSenyap_([loadNotifications]);
    await hasilSukses_('Notifikasi Dihapus', result.message || 'Seluruh notifikasi berhasil dihapus.');
  } catch (error) {
    await hasilGagal_('Notifikasi Gagal Dihapus', error.message || 'Notifikasi gagal dihapus.');
  }
}

/* ==================================================================
 * AKUN GURU MAPEL (KHUSUS ADMIN)
 * ================================================================== */
/* ==================================================================
 * REVISI 2026-10-02 — DROPDOWN MAPEL & ROMBEL PADA KARTU TOKEN
 *
 * Permintaan guru: kolom "Mapel" dan "Rombel" pada kartu Token Ujian
 * tidak lagi diketik bebas, melainkan DIPILIH dari daftar:
 *   - Mapel  -> mata pelajaran yang diujikan (mapel aktif) yang
 *               ditetapkan admin untuk akun guru ini (mapelDiampu /
 *               info_mapel_guru) — sumber yang sama dengan dropdown
 *               di Pengaturan.
 *   - Rombel -> data rombel dari admin. Bila admin menetapkan batas
 *               kelas untuk mapel itu (kelasMapel1/kelasMapel2),
 *               daftar dipersempit ke kelas tersebut; bila mapel tidak
 *               dibatasi, seluruh rombel yang termuat di panel dipakai.
 *
 * Nilai yang dikirim ke server tetap teks mapel/rombel seperti
 * sebelumnya, jadi backend tidak perlu diubah.
 *
 * ROMBEL TERKUNCI: pilihan hanya boleh berasal dari daftar rombel
 * penetapan admin — tidak ada lagi pilihan "ketik manual". Bila daftar
 * kosong, dropdown berisi penanda dan penyimpanan ditolak dengan pesan
 * yang meminta admin melengkapi data rombel. (Mapel: cadangan manual
 * tetap ada dan hanya muncul bila admin belum menetapkan mapel akun.)
 * ================================================================== */

/** Membaca nilai dropdown; kotak manual dipakai hanya bila pilihan manual dipilih (khusus mapel). */
function nilaiTokenGuru_(idSelect, idManual, sentinel) {
  var el = document.getElementById(idSelect);
  if (!el) return '';
  var nilai = String(el.value || '');
  if (el.tagName === 'SELECT' && nilai === sentinel) {
    var manual = document.getElementById(idManual);
    return manual ? String(manual.value || '').trim() : '';
  }
  return nilai.trim();
}

/**
 * Menulis nilai ke dropdown. Mengembalikan true bila nilainya berhasil
 * dipilih, false bila nilai itu tidak ada pada daftar.
 *
 * `sentinel` (khusus mapel) bila diberikan: nilai yang belum ada di daftar
 * boleh ditambahkan sebagai pilihan. Untuk ROMBEL sentinel tidak diberikan,
 * sehingga daftar tetap tertutup — hanya rombel penetapan admin yang sah.
 */
function isiNilaiTokenGuru_(idSelect, nilai, sentinel) {
  var el = document.getElementById(idSelect);
  var bersih = String(nilai || '').trim();
  if (!el || !bersih) return false;
  if (el.tagName !== 'SELECT') { el.value = bersih; return true; }
  var opsi = null;
  Array.prototype.some.call(el.options, function(o) {
    if (o.value === bersih) { opsi = o; return true; }
    return false;
  });
  if (!opsi) {
    if (!sentinel) return false;
    opsi = document.createElement('option');
    opsi.value = bersih;
    opsi.textContent = bersih;
    var penanda = null;
    Array.prototype.some.call(el.options, function(o) {
      if (o.value === sentinel) { penanda = o; return true; }
      return false;
    });
    if (penanda && penanda.parentNode) el.insertBefore(opsi, penanda);
    else el.appendChild(opsi);
  }
  el.value = bersih;
  return true;
}

/** Slot mapel (1/2) menurut penetapan admin; 0 bila tidak dikenali. */
function slotMapelTokenGuru_(mapel) {
  var info = ADMIN.infoMapelGuru_ || {};
  var kanon = pecahMapelGuru_(String(info.mapelAkun || ''));
  var cari = String(mapel || '').trim().toLowerCase();
  for (var i = 0; i < kanon.length; i++) {
    if (cari && kanon[i].toLowerCase() === cari) return i + 1;
  }
  return 0;
}

/** Daftar mapel yang diujikan untuk akun ini (penetapan admin). */
function daftarMapelTokenGuru_() {
  var kini = nilaiTokenGuru_('tokenGuruMapel', 'tokenGuruMapelManual', MAPEL_MANUAL_);
  return daftarMapelMilik_(kini).filter(function(m) { return m !== MAPEL_MANUAL_; });
}

/** Daftar rombel untuk satu mapel: batas kelas admin, atau seluruh rombel. */
/**
 * Angka jenjang dari nama rombel ("VII KIHAJAR DEWANTARA" -> 7).
 * Menerima angka Romawi (I–XII) maupun angka Arab (7/8/9). Nama tanpa
 * jenjang yang dikenali mengembalikan 99 supaya diletakkan paling bawah.
 */
function jenjangRombel_(nama) {
  var awal = String(nama || '').trim().split(/[\s.]+/)[0] || '';
  if (/^\d{1,2}$/.test(awal)) return parseInt(awal, 10);
  var romawi = awal.toUpperCase();
  if (!/^[IVX]{1,4}$/.test(romawi)) return 99;
  var peta = { I: 1, V: 5, X: 10 };
  var jumlah = 0;
  for (var i = 0; i < romawi.length; i++) {
    var kini = peta[romawi[i]];
    var lanjut = peta[romawi[i + 1]] || 0;
    jumlah += kini < lanjut ? -kini : kini;
  }
  return jumlah > 0 ? jumlah : 99;
}

/**
 * URUTAN TETAP rombel pada dropdown (revisi 2026-10-03, permintaan guru).
 * Urutan resmi SMP Labschool Untad Palu: kelompok VII, VIII, lalu IX.
 * Rombel yang tidak ada dalam daftar ini tetap tampil — diletakkan di
 * akhir kelompok jenjangnya — sehingga rombel baru tidak pernah hilang.
 */
var URUTAN_ROMBEL_PILIHAN_ = [
  'VII KH DEWANTARA',
  'VII AHMAD DAHLAN',
  'VII RA KARTINI',
  'VII AHMAD YANI',
  'VIII AGUS SALIM',
  'VIII SIS AL JUFRI',
  'VIII ADAM MALIK',
  'VIII TADULAKO',
  'IX TOMBOLOTUTU',
  'IX S HASANUDIN',
  'IX HJ HAYUN',
  'IX KARANJALEMBA'
];

/** Kunci pembanding nama rombel: huruf besar tanpa spasi/tanda baca. */
function normalisasiRombelKunci_(nama) {
  return String(nama || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Jarak Levenshtein sederhana (untuk mencocokkan ejaan yang berbeda). */
function jarakLevenshtein_(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (a === b) return 0;
  var la = a.length, lb = b.length;
  if (!la) return lb;
  if (!lb) return la;
  var baris = new Array(lb + 1);
  for (var j = 0; j <= lb; j++) baris[j] = j;
  for (var i = 1; i <= la; i++) {
    var diagonal = baris[0];
    baris[0] = i;
    for (var k = 1; k <= lb; k++) {
      var simpan = baris[k];
      baris[k] = Math.min(baris[k] + 1, baris[k - 1] + 1,
        diagonal + (a.charAt(i - 1) === b.charAt(k - 1) ? 0 : 1));
      diagonal = simpan;
    }
  }
  return baris[lb];
}

/**
 * Peringkat satu rombel pada daftar acuan. Pencocokan dibuat toleran
 * (huruf besar/kecil, spasi, tanda baca, dan salah ketik ringan seperti
 * "IX TOMBOLOTU" vs "IX TOMBOLOTUTU" atau "S H SANUDIN" vs "S HASANUDIN")
 * supaya urutan tetap benar walau penulisan di data berbeda sedikit.
 * Mengembalikan -1 bila tidak dikenali (dianggap rombel baru).
 */
function peringkatRombelPilihan_(nama) {
  var kunci = normalisasiRombelKunci_(nama);
  if (!kunci) return -1;
  var terbaik = -1;
  var skorTerbaik = 0;
  for (var i = 0; i < URUTAN_ROMBEL_PILIHAN_.length; i++) {
    var acuan = URUTAN_ROMBEL_PILIHAN_[i];
    var kunciAcuan = normalisasiRombelKunci_(acuan);
    if (kunci === kunciAcuan) return i;
    if (jenjangRombel_(nama) !== jenjangRombel_(acuan)) continue;
    var skor = 1 - jarakLevenshtein_(kunci, kunciAcuan) / Math.max(kunci.length, kunciAcuan.length);
    if (skor > skorTerbaik) { skorTerbaik = skor; terbaik = i; }
  }
  return skorTerbaik >= 0.72 ? terbaik : -1;
}

/**
 * Mengurutkan daftar rombel: kelompok jenjang VII -> VIII -> IX, dan di
 * dalam satu jenjang mengikuti URUTAN_ROMBEL_PILIHAN_. Rombel yang belum
 * ada di daftar acuan muncul di akhir kelompok jenjangnya (urutan asal
 * dipertahankan) supaya data baru tetap terlihat. Dipakai dropdown Rombel
 * pada kartu Token Ujian.
 */
function urutkanRombelJenjang_(daftar) {
  return (daftar || []).map(function(nama, idx) {
    return {
      nama: nama,
      idx: idx,
      jenjang: jenjangRombel_(nama),
      peringkat: peringkatRombelPilihan_(nama)
    };
  }).sort(function(a, b) {
    if (a.jenjang !== b.jenjang) return a.jenjang - b.jenjang;
    var pa = a.peringkat < 0 ? 999 : a.peringkat;
    var pb = b.peringkat < 0 ? 999 : b.peringkat;
    if (pa !== pb) return pa - pb;
    return a.idx - b.idx;
  }).map(function(item) { return item.nama; });
}

function daftarRombelTokenGuru_(mapel) {
  var daftar = [];
  function tambah(nilai) {
    var bersih = String(nilai || '').trim();
    if (!bersih) return;
    var ada = daftar.some(function(x) { return x.toLowerCase() === bersih.toLowerCase(); });
    if (!ada) daftar.push(bersih);
  }
  var info = ADMIN.infoMapelGuru_ || {};
  var slot = slotMapelTokenGuru_(mapel);
  var perSlot = Array.isArray(info.kelasMapel) ? info.kelasMapel : null;
  if (slot >= 1 && perSlot && Array.isArray(perSlot[slot - 1])) {
    normalisasiKelas_(perSlot[slot - 1]).forEach(tambah);
  } else if (slot >= 1 && Array.isArray(info['kelasMapel' + slot])) {
    normalisasiKelas_(info['kelasMapel' + slot]).forEach(tambah);
  } else {
    normalisasiKelas_(info.kelasAktif).forEach(tambah);
  }
  if (!daftar.length) {
    (ADMIN.rombel || []).forEach(function(item) {
      tambah(item && item.rombel !== undefined ? item.rombel : item);
    });
  }
  // Urutan tetap: VII -> VIII -> IX sesuai URUTAN_ROMBEL_PILIHAN_.
  return urutkanRombelJenjang_(daftar);
}

/** Mengisi dropdown Mapel pada kartu token. */
function isiDropdownMapelTokenGuru_() {
  var pilih = document.getElementById('tokenGuruMapel');
  if (!pilih || pilih.tagName !== 'SELECT') return;
  var sebelum = String(pilih.value || '');
  var daftar = daftarMapelTokenGuru_();
  var html = daftar.map(function(m) {
    return '<option value="' + escapeAdmin(m) + '">' + escapeAdmin(m) + '</option>';
  }).join('');
  if (!daftar.length) {
    html = '<option value="">Belum ditetapkan admin</option>' +
      '<option value="' + MAPEL_MANUAL_ + '">+ Mapel lain (ketik manual)...</option>';
  }
  pilih.innerHTML = html;
  var cocok = daftar.filter(function(m) { return m.toLowerCase() === sebelum.toLowerCase(); })[0];
  pilih.value = cocok || daftar[0] || (daftar.length ? '' : MAPEL_MANUAL_);
}

/** Mengisi dropdown Rombel pada kartu token (mengikuti mapel terpilih). */
function isiDropdownRombelTokenGuru_() {
  var pilih = document.getElementById('tokenGuruRombel');
  if (!pilih || pilih.tagName !== 'SELECT') return;
  var sebelum = String(pilih.value || '');
  var mapel = nilaiTokenGuru_('tokenGuruMapel', 'tokenGuruMapelManual', MAPEL_MANUAL_);
  var daftar = daftarRombelTokenGuru_(mapel);
  // Bila mapelnya diganti, rombel lama TIDAK dipertahankan (bisa jadi rombel
  // mapel lain). Pilihan lama hanya dijaga saat daftar dibangun ulang untuk
  // mapel yang sama (mis. setelah menyimpan atau menekan Refresh).
  var mapelSama = String(pilih.dataset.mapelToken || '') === mapel;
  pilih.dataset.mapelToken = mapel;
  var html = daftar.map(function(m) {
    return '<option value="' + escapeAdmin(m) + '">' + escapeAdmin(m) + '</option>';
  }).join('');
  // REVISI 2026-10-02 (lanjutan): rombel WAJIB dari daftar yang ditetapkan
  // admin — tidak ada lagi pilihan "ketik manual". Bila daftar kosong,
  // dropdown hanya berisi penanda dan tombol simpan menolak dengan pesan jelas.
  if (!daftar.length) html = '<option value="">(Belum ada rombel dari admin)</option>';
  pilih.innerHTML = html;
  var cocok = mapelSama ? daftar.filter(function(m) { return m.toLowerCase() === sebelum.toLowerCase(); })[0] : null;
  // Rombel di luar daftar admin TIDAK pernah ditambahkan sebagai pilihan.
  pilih.value = cocok || daftar[0] || '';
}

/** Menampilkan kotak ketik manual mapel hanya saat pilihan manual dipilih. */
function tampilManualTokenGuru_() {
  var pasang = [['tokenGuruMapel', 'tokenGuruMapelManualWrap', MAPEL_MANUAL_]];
  pasang.forEach(function(p) {
    var pilih = document.getElementById(p[0]);
    var bungkus = document.getElementById(p[1]);
    if (!bungkus) return;
    var tampil = pilih && (pilih.value === p[2] || !String(pilih.value || '').length);
    bungkus.style.display = tampil ? '' : 'none';
  });
}

/** Membangun ulang kedua dropdown token mengikuti data admin terbaru. */
function segarkanPilihanTokenGuru_() {
  isiDropdownMapelTokenGuru_();
  isiDropdownRombelTokenGuru_();
  tampilManualTokenGuru_();
}

/** Membersihkan token & ketikan manual, lalu menyusun ulang dropdown. */
function kosongkanTokenGuruForm_() {
  ['tokenGuruMapelManual', 'tokenGuruNilai'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.value = '';
  });
  segarkanPilihanTokenGuru_();
}

/**
 * Memuat daftar rombel dari data admin (getDataPeserta) bila belum ada.
 * Guru menerima daftar rombel terbatas sesuai mapel aktifnya. `paksa`
 * dipakai tombol Refresh agar pemuatan ulang tetap dilakukan.
 */
async function muatRombelTokenGuru_(paksa) {
  if (ADMIN.isAdmin) return false;
  var mapel = '';
  try { mapel = mapelDiujikan_(); } catch (abaikan) { mapel = ''; }
  if (!paksa && (ADMIN.rombel || []).length && ADMIN.rombelTokenMapel_ === mapel) return true;
  ADMIN.rombelTokenMapel_ = mapel;
  try {
    var payload = { rombel: '' };
    if (mapel) payload.mapel = mapel;
    var hasil = await adminApi('getDataPeserta', payload);
    if (hasil && hasil.success && Array.isArray(hasil.rombel)) {
      // Server boleh mengirim urutan lain (mis. menurut abjad); panel
      // menampilkannya menaik menurut jenjang VII -> VIII -> IX.
      ADMIN.rombel = hasil.rombel;
      return true;
    }
  } catch (galat) {
    console.warn('Daftar rombel token gagal dimuat:', galat && galat.message);
  }
  return false;
}

function bindTokenGuruUI_() {
  var save = document.getElementById('saveTokenGuru');
  var toggle = document.getElementById('toggleStatusTokenGuru');
  var dice = document.getElementById('generateTokenGuru');
  var refresh = document.getElementById('refreshTokenGuru');
  if (dice) dice.addEventListener('click', function() { var e=document.getElementById('tokenGuruNilai'); if(e) e.value=buatTokenAcak_(); });
  if (save) save.addEventListener('click', simpanTokenGuruUI_);
  ['tokenGuruMapelField','tokenGuruRombelField','tokenGuruNilaiField','tokenGuruActions'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.style.display = ADMIN.isAdmin ? 'none' : '';
  });
  if (toggle) {
    // Status rombel global hanya dikelola dari menu Data Peserta admin.
    // Tombol ini khusus untuk status akses guru-mapel-rombel.
    toggle.style.display = ADMIN.isAdmin ? 'none' : '';
    setStatusTokenGuruTampilan_(ADMIN.isAdmin ? false : true);
    if (!ADMIN.isAdmin) toggle.addEventListener('click', ubahStatusTokenGuruUI_);
  }
  if (refresh) refresh.addEventListener('click', function() {
    muatTokenGuruUI_();
    muatRombelTokenGuru_(true).then(segarkanPilihanTokenGuru_);
    segarkanPilihanTokenGuru_();
  });
  // REVISI 2026-10-02: dropdown mapel & rombel terisi otomatis dari data admin.
  var pilihMapel = document.getElementById('tokenGuruMapel');
  if (pilihMapel) pilihMapel.addEventListener('change', function() { segarkanPilihanTokenGuru_(); });
  var pilihRombel = document.getElementById('tokenGuruRombel');
  if (pilihRombel) pilihRombel.addEventListener('change', tampilManualTokenGuru_);
  segarkanPilihanTokenGuru_();
}

function setStatusTokenGuruTampilan_(aktif) {
  var tombol = document.getElementById('toggleStatusTokenGuru');
  if (!tombol) return;
  aktif = !!aktif;
  tombol.dataset.aktif = String(aktif);
  tombol.classList.toggle('admin-primary', aktif);
  tombol.classList.toggle('admin-secondary', !aktif);
  tombol.style.background = aktif ? 'linear-gradient(135deg,#16a34a,#15803d)' : '';
  tombol.style.borderColor = aktif ? '#15803d' : '';
  tombol.innerHTML = aktif
    ? '<i class="fa-solid fa-toggle-on"></i> Rombel Aktif'
    : '<i class="fa-solid fa-toggle-off"></i> Rombel Nonaktif';
}

function tokenGuruPayloadUI_() {
  return {
    mapel: nilaiTokenGuru_('tokenGuruMapel', 'tokenGuruMapelManual', MAPEL_MANUAL_),
    rombel: String((document.getElementById('tokenGuruRombel') || {}).value || '').trim(),
    token: String((document.getElementById('tokenGuruNilai') || {}).value || '').trim()
  };
}

async function simpanTokenGuruUI_() {
  var p = tokenGuruPayloadUI_();
  var out = document.getElementById('tokenGuruResult');
  if (out) out.style.display = 'block';
  if (!p.mapel || !p.rombel) { if(out) out.textContent='Mapel dan rombel wajib dipilih. Rombel hanya boleh dari daftar yang ditetapkan admin (bila daftar kosong, minta admin menambahkan rombel).'; return; }
  try {
    var r = await adminApi('simpanTokenGuru', p);
    if (!r || !r.success) throw new Error((r && r.message) || 'Token gagal disimpan.');
    // Jangan menampilkan token yang baru dibuat pada pesan hasil. Selain
    // lebih aman, ini mencegah token terlihat seperti riwayat ketikan/
    // saran autocomplete browser. Token tetap dikembalikan server untuk
    // kebutuhan proses internal, tetapi tidak dirender ke halaman.
    if(out) out.textContent = 'Token berhasil disimpan. Bagikan token melalui kanal yang aman.';
    kosongkanTokenGuruForm_();
    await muatTokenGuruUI_();
  } catch(e) { if(out) out.textContent=e.message || 'Token gagal disimpan.'; }
}

async function ubahStatusTokenGuruUI_() {
  var p = tokenGuruPayloadUI_();
  var out = document.getElementById('tokenGuruResult');
  if (out) out.style.display = 'block';
  if (!p.mapel || !p.rombel) { if(out) out.textContent='Mapel dan rombel wajib dipilih. Rombel hanya boleh dari daftar yang ditetapkan admin (bila daftar kosong, minta admin menambahkan rombel).'; return; }
  var aktif = String((document.getElementById('toggleStatusTokenGuru') || {}).dataset.aktif || 'true') !== 'true';
  try {
    var r = await adminApi('ubahStatusRombelGuru', { mapel:p.mapel, rombel:p.rombel, aktif:aktif });
    if (!r || !r.success) throw new Error((r && r.message) || 'Status gagal diubah.');
    setStatusTokenGuruTampilan_(aktif);
    if(out) out.textContent = r.message || 'Status akses guru berhasil diubah.';
    kosongkanTokenGuruForm_();
    await muatTokenGuruUI_();
  } catch(e) { if(out) out.textContent=e.message || 'Status gagal diubah.'; }
}

async function muatTokenGuruUI_() {
  var box=document.getElementById('tokenGuruAdminTable'); if(!box || !ADMIN.isAdmin) return;
  try {
    var r=await adminApi('getTokenGuruAdmin', {}); if(!r || !r.success) return;
    box.style.display='block'; var rows=r.data||[];
    if (rows.length === 1) {
      var satu = rows[0];
      var m = document.getElementById('tokenGuruMapel');
      var rb = document.getElementById('tokenGuruRombel');
      if (m && !m.value) isiNilaiTokenGuru_('tokenGuruMapel', satu.mapel, MAPEL_MANUAL_);
      if (rb && !rb.value) {
        var terpasang = isiNilaiTokenGuru_('tokenGuruRombel', satu.rombel);
        if (!terpasang && satu.rombel) {
          var outKat = document.getElementById('tokenGuruResult');
          if (outKat) {
            outKat.style.display = 'block';
            outKat.textContent = 'Rombel tersimpan (' + satu.rombel + ') tidak ada pada daftar rombel admin untuk mapel ini. Silakan pilih rombel dari daftar.';
          }
        }
      }
      setStatusTokenGuruTampilan_(!!(satu.aktifGuru && satu.statusAdmin));
    }
    box.innerHTML='<table class="admin-table"><thead><tr><th style="text-align:center">Username</th><th style="text-align:center">Mapel</th><th style="text-align:center">Rombel</th><th style="text-align:center">Status Admin</th><th style="text-align:center">Status Guru</th></tr></thead><tbody>'+rows.map(function(x){return '<tr><td style="text-align:center">'+escapeAdmin(x.pemilikGuru||'-')+'</td><td style="text-align:center">'+escapeAdmin(x.mapel||'-')+'</td><td style="text-align:center">'+escapeAdmin(x.rombel||'-')+'</td><td style="text-align:center">'+((x.statusAdmin)?'Aktif':'Nonaktif')+'</td><td style="text-align:center">'+((x.aktifGuru)?'Aktif':'Nonaktif')+'</td></tr>';}).join('')+'</tbody></table>';
  } catch(e) { console.warn('Token guru gagal dimuat',e); }
}

async function loadTeachers() {
  if (!ADMIN.token || !ADMIN.isAdmin || ADMIN.refreshBusy.guru) return;
  ADMIN.refreshBusy.guru = true;
  try {
    var result = await adminApi('getDaftarGuru', {});
    if (!guardAdminResult(result)) return;
    ADMIN.teachers = result.data || [];
    DATA_MENTAH.guru = ADMIN.teachers;
    terapkanFilterGuru_();
    sinkronBatasKelasPanel_();
  } catch (error) {
    setTableMessage('teacherTable', 'Daftar guru gagal dimuat.', 'fa-triangle-exclamation');
  } finally { ADMIN.refreshBusy.guru = false; }
}

/** Menyaring daftar akun guru berdasarkan nama, username, atau mapel. */
function terapkanFilterGuru_() {
  var kueri = kueriFilter_('cariGuru');
  var rows = saringKata_(DATA_MENTAH.guru, kueri, function(g) {
    var kolomKelas = nomorSlotMapel_().map(function(n) {
    return kelasSlotGuru_(g, n).join(' ');
  }).join(' ');
  return [g.nama, g.username, g.mapel, kolomKelas].join(' ');
  });
  if (!rows.length && kueri) {
    tampilTidakDitemukan_('teacherTable', kueri, DATA_MENTAH.guru.length + ' akun guru terdaftar.');
    return;
  }
  renderTeacherTable_(rows);
}

function renderTeacherTable_(rows) {
  if (!rows.length) { setTableMessage('teacherTable', 'Belum ada akun guru mapel.', 'fa-user-plus'); return; }
  var html = '<table class="admin-table"><thead><tr><th>Nama Guru</th><th>Username</th><th>Mapel Diampu</th><th>KKM</th><th>Status</th><th>Dibuat</th><th>Aksi</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    html += '<tr><td><strong>' + escapeAdmin(row.nama) + '</strong></td>' +
      '<td><code>' + escapeAdmin(row.username) + '</code></td>' +
      '<td><div class="cell-wrap">' + teksMapelGuru_(row.mapel) + '<br><small style="color:#71879c">' + escapeAdmin(teksKelasGuru_(row)) + '</small></div></td>' +
      '<td>' + escapeAdmin(row.kkm || 75) + '</td>' +
      '<td>' + (row.aktif ? badge('Aktif', 'green') : badge('Nonaktif', 'gray')) + '</td>' +
      '<td>' + escapeAdmin(formatDate(row.created_at)) + '</td>' +
      '<td><div class="row-actions">' +
      '<button class="mini-button edit" type="button" data-edit-guru="' + escapeAdmin(row.username) + '"><i class="fa-solid fa-pen"></i> Ubah</button>' +
      '<button class="mini-button" type="button" data-reset-guru="' + escapeAdmin(row.username) + '"><i class="fa-solid fa-key"></i> Reset Password</button>' +
      '<button class="mini-button delete" type="button" data-hapus-guru="' + escapeAdmin(row.username) + '"><i class="fa-solid fa-trash"></i></button>' +
      '</div></td></tr>';
  });
  document.getElementById('teacherTable').innerHTML = html + '</tbody></table>';
  document.querySelectorAll('[data-edit-guru]').forEach(function(button) {
    button.addEventListener('click', function() { editTeacher(this.dataset.editGuru); });
  });
  document.querySelectorAll('[data-reset-guru]').forEach(function(button) {
    button.addEventListener('click', function() { resetTeacherPassword(this.dataset.resetGuru); });
  });
  document.querySelectorAll('[data-hapus-guru]').forEach(function(button) {
    button.addEventListener('click', function() { deleteTeacher(this.dataset.hapusGuru); });
  });
}

async function createTeacher() {
  if (ADMIN.operationBusy.guru) return;
  // REVISI 4 mapel: Mapel 1 wajib; mapel 2-4 opsional. Disimpan gabung
  // "A | B | C | D" pada satu kolom, seperti format sebelumnya.
  var mapelBaru = bacaMapelFormGuru_('g');
  if (!mapelBaru[0]) {
    await hasilInfo_('Mapel 1 Wajib Diisi', 'Mata pelajaran 1 wajib diisi. Mapel 2-4 boleh dikosongkan.');
    return;
  }
  var adaPipa = mapelBaru.some(function(m) { return m.indexOf('|') !== -1; });
  if (adaPipa) {
    await hasilInfo_('Karakter Tidak Diizinkan', 'Nama mapel tidak boleh mengandung karakter pipa (|).');
    return;
  }
  // Slot kosong di tengah membuat urutan mapel bergeser; rapikan agar
  // mapel terisi berurutan (1,2,3,...).
  mapelBaru = mapelBaru.filter(function(m) { return !!m; });
  var mapelGabungBaru = gabungMapelGuru_(mapelBaru);
  if (mapelGabungBaru.length > 300) {
    await hasilInfo_('Nama Mapel Terlalu Panjang', 'Gabungan nama mapel maksimal 300 karakter. Singkat salah satunya.');
    return;
  }
  var kirimKelas = bacaKelasFormGuru_('g');
  ADMIN.operationBusy.guru = true;
  setFormBusy('teacherForm', true);
  try {
    var muatan = {
      nama: document.getElementById('gNama').value,
      username: document.getElementById('gUsername').value,
      password: document.getElementById('gPassword').value,
      mapel: mapelGabungBaru,
      kkm: document.getElementById('gKkm').value
    };
    nomorSlotMapel_().forEach(function(n) {
      muatan['kelasMapel' + n] = kirimKelas[n - 1] || [];
    });
    var result = await adminApi('tambahGuru', muatan);
    if (!guardAdminResult(result)) throw new Error(result.message || 'Akun guru gagal dibuat.');
    var statusKelas = await simpanBatasKelasGuru_(
      String(document.getElementById('gUsername').value || '').trim(), kirimKelas, mapelGabungBaru);
    var namaGuru = document.getElementById('gNama').value;
    var userGuru = document.getElementById('gUsername').value;
    var kkmGuru = document.getElementById('gKkm').value;
    document.getElementById('teacherForm').reset();
    document.getElementById('gKkm').value = 75;
    kosongkanKelasFormGuru_('g');
    await segarkanSenyap_([loadTeachers]);
    var rincian = [{ label: 'Nama', nilai: namaGuru },
                   { label: 'Username', nilai: userGuru }]
      .concat(ringkasMapelKelas_(mapelBaru, kirimKelas))
      .concat([{ label: 'KKM', nilai: String(kkmGuru || 75) },
               { label: 'Status Batas Kelas', nilai: statusKelas }]);
    await hasilSukses_('Akun Guru Dibuat', result.message || 'Akun guru mapel berhasil dibuat.', rincian);
    await verifikasiBatasKelas_(userGuru, kirimKelas);
  } catch (error) {
    await hasilGagal_('Akun Guru Gagal Dibuat', error.message || 'Akun guru gagal dibuat.');
  }
  finally { ADMIN.operationBusy.guru = false; setFormBusy('teacherForm', false); }
}

/**
 * Membuka jendela ubah akun guru.
 *
 * Satu formulir agar nama, username, mapel, KKM, dan password dapat diubah
 * sekaligus tanpa rangkaian kotak isian beruntun.
 */
function editTeacher(username) {
  var guru = (ADMIN.teachers || []).filter(function(item) { return item.username === username; })[0];
  if (!guru) {
    hasilGagal_('Akun Tidak Ditemukan', 'Data akun guru tidak ada pada daftar. Tekan Refresh lalu coba lagi.');
    return;
  }
  document.getElementById('egUsernameLama').value = guru.username;
  document.getElementById('egNama').value = guru.nama || '';
  document.getElementById('egUsername').value = guru.username || '';
  // REVISI 4 mapel: uraikan "Mapel 1 | Mapel 2 | ..." ke 4 kolom.
  var mapelPecah = pecahMapelGuru_(guru.mapel || '');
  nomorSlotMapel_().forEach(function(n, i) {
    var input = document.getElementById('egMapel' + n);
    if (input) input.value = mapelPecah[i] || '';
  });
  nomorSlotMapel_().forEach(function(n) {
    renderKotakKelas_('egKelasMapel' + n + 'Box', kelasSlotGuru_(guru, n));
  });
  muatRombelUntukFormGuru_().then(function() {
    nomorSlotMapel_().forEach(function(n) {
      renderKotakKelas_('egKelasMapel' + n + 'Box', kelasSlotGuru_(guru, n));
    });
  });
  perbaruiLabelKelasGuru_();
  document.getElementById('egKkm').value = guru.kkm || 75;
  document.getElementById('egPassword').value = '';
  document.getElementById('egAktif').checked = guru.aktif !== false;
  document.getElementById('editTeacherModal').classList.add('show');
  window.setTimeout(function() { document.getElementById('egNama').focus(); }, 60);
}

function tutupEditGuru_() {
  document.getElementById('editTeacherModal').classList.remove('show');
}

async function simpanEditGuru_() {
  if (ADMIN.operationBusy.editGuru) return;
  var nama = nilaiInput_('egNama').trim();
  var usernameBaru = nilaiInput_('egUsername').trim().toLowerCase();
  var mapelList = bacaMapelFormGuru_('eg');
  var password = nilaiInput_('egPassword');
  if (!nama) { await hasilInfo_('Nama Wajib Diisi', 'Nama guru tidak boleh kosong.'); return; }
  if (!usernameBaru) { await hasilInfo_('Username Wajib Diisi', 'Username akun guru tidak boleh kosong.'); return; }
  if (!mapelList[0]) { await hasilInfo_('Mapel 1 Wajib Diisi', 'Mata pelajaran 1 wajib diisi. Mapel 2-4 boleh dikosongkan.'); return; }
  if (mapelList.some(function(m) { return m.indexOf('|') !== -1; })) {
    await hasilInfo_('Karakter Tidak Diizinkan', 'Nama mapel tidak boleh mengandung karakter pipa (|).');
    return;
  }
  mapelList = mapelList.filter(function(m) { return !!m; });
  var mapel = gabungMapelGuru_(mapelList);
  if (mapel.length > 300) {
    await hasilInfo_('Nama Mapel Terlalu Panjang', 'Gabungan nama mapel maksimal 300 karakter. Singkat salah satunya.');
    return;
  }
  var kirimKelas = bacaKelasFormGuru_('eg');
  if (password && password.length < 8) {
    await hasilInfo_('Password Terlalu Pendek', 'Password baru minimal 8 karakter. Kosongkan bila tidak ingin mengubah password.');
    return;
  }

  ADMIN.operationBusy.editGuru = true;
  setFormBusy('editTeacherForm', true);
  var usernameLama = nilaiInput_('egUsernameLama');
  var kkm = nilaiInput_('egKkm');
  try {
    var muatan = {
      username: usernameLama,
      usernameBaru: usernameBaru,
      nama: nama,
      mapel: mapel,
      kkm: kkm,
      passwordBaru: password,
      aktif: document.getElementById('egAktif').checked
    };
    nomorSlotMapel_().forEach(function(n) {
      muatan['kelasMapel' + n] = kirimKelas[n - 1] || [];
    });
    var result = await apiWajib_('updateGuru', muatan);
    var statusKelas = await simpanBatasKelasGuru_(usernameBaru, kirimKelas, mapel);
    tutupEditGuru_();
    await segarkanSenyap_([loadTeachers]);
    var rincian = [{ label: 'Nama', nilai: nama },
                   { label: 'Username', nilai: result.username || usernameBaru }]
      .concat(ringkasMapelKelas_(mapelList, kirimKelas))
      .concat([{ label: 'KKM', nilai: String(kkm) },
               { label: 'Status Batas Kelas', nilai: statusKelas },
               { label: 'Password', nilai: password ? 'Diubah — sampaikan ke guru' : 'Tidak diubah' }]);
    await hasilSukses_('Akun Guru Diperbarui', result.message || 'Perubahan akun guru berhasil disimpan.', rincian);
    await verifikasiBatasKelas_(result.username || usernameBaru, kirimKelas);
  } catch (error) {
    await hasilGagal_('Perubahan Gagal Disimpan', error.message || 'Data guru gagal diperbarui.');
  } finally {
    ADMIN.operationBusy.editGuru = false;
    setFormBusy('editTeacherForm', false);
  }
}

async function resetTeacherPassword(username) {
  var password = await tanya_('Buat password baru untuk akun "' + username + '".',
    { judul: 'Reset Password Guru', nada: 'warn', label: 'Password baru',
      placeholder: 'Minimal 8 karakter', hint: 'Sampaikan password ini kepada guru yang bersangkutan.',
      teksOk: 'Reset Password' });
  if (password === null) return;
  if (String(password).length < 8) {
    await hasilInfo_('Password Terlalu Pendek', 'Password baru minimal 8 karakter. Silakan ulangi.');
    return;
  }
  try {
    await apiWajib_('resetPasswordGuru', { username: username, passwordBaru: password });
    await segarkanSenyap_([loadTeachers]);
    await hasilSukses_('Password Direset',
      'Sampaikan password baru kepada guru yang bersangkutan. Sesi panel lamanya otomatis diputus.', [
        { label: 'Akun', nilai: username },
        { label: 'Password', nilai: 'Berhasil diubah — sampaikan secara aman kepada guru.' }
      ]);
  } catch (error) {
    await hasilGagal_('Password Gagal Direset', error.message || 'Password guru gagal direset.');
  }
}

async function deleteTeacher(username) {
  var NL = String.fromCharCode(10);   // pemisah baris, tanpa escape JS
  var label = {
    soal: 'Soal (bank & kartu soal)',
    token_guru_mapel: 'Token mapel',
    sesi_ujian: 'Sesi ujian',
    hasil_ujian: 'Hasil ujian',
    jawaban: 'Jawaban peserta',
    pelanggaran: 'Pelanggaran',
    diskualifikasi: 'Diskualifikasi',
    notifikasi: 'Notifikasi',
    pengaturan_guru: 'Pengaturan ujian',
    admin_sesi: 'Sesi panel (login)',
    profil_panel: 'Akun guru'
  };
  var urut = Object.keys(label);
  var daftar = function(obj, akhiran) {
    var g = [];
    urut.forEach(function(k) {
      if (obj[k] === undefined || obj[k] === null) return;
      g.push('- ' + label[k] + ': ' + obj[k] + ' ' + akhiran);
    });
    return g;
  };
  // PRATINJAU dulu: fungsi hapus_guru mode PRATINJAU hanya MENGHITUNG, tidak menghapus.
  var pratinjau = '';
  try {
    var pv = await apiWajib_('hapusGuru', { username: username, mode: 'PRATINJAU' });
    var barisPv = daftar((pv && pv.rincian) || {}, 'baris');
    if (barisPv.length) {
      pratinjau = 'Yang akan ikut terhapus:' + NL + barisPv.join(NL) + NL + NL;
    }
  } catch (errorPv) {
    pratinjau = '';   // pratinjau gagal bukan alasan menahan penghapusan
  }
  var setujuGuru = await konfirmasi_(
    'Akun guru "' + username + '" akan dihapus PERMANEN beserta SELURUH datanya.'
      + NL + NL + pratinjau
      + 'Tidak ada yang tersisa dan tindakan ini tidak dapat dibatalkan. Lanjutkan?',
    { judul: 'Hapus Akun Guru', nada: 'danger', teksOk: 'Ya, Hapus Permanen' });
  if (!setujuGuru) return;
  try {
    var result = await apiWajib_('hapusGuru', { username: username });
    await segarkanSenyap_([loadTeachers]);
    var rincian = (result && result.rincian) || {};
    var baris = [{ label: 'Akun', nilai: username }];
    daftar(rincian, 'baris dihapus').forEach(function(t) {
      var i = t.indexOf(': ');
      baris.push({ label: t.slice(2, i), nilai: t.slice(i + 2) });
    });
    await hasilSukses_('Akun Guru Dihapus Permanen',
      result.message || 'Akun guru beserta seluruh datanya berhasil dihapus.', baris);
  } catch (error) {
    await hasilGagal_('Akun Gagal Dihapus', error.message || 'Akun guru gagal dihapus.');
  }
}

/* ==================================================================
 * DATA PESERTA DAN ROMBEL
 * ================================================================== */
/**
 * Payload Data Peserta harus menyertakan mapel aktif untuk akun guru.
 *
 * Pada mode guru, backend memakai mapel aktif untuk menentukan batas kelas
 * yang boleh dilihat akun tersebut. Sebelumnya panel hanya mengirim `rombel`.
 * Akibatnya admin tetap melihat seluruh peserta, sedangkan guru bisa menerima
 * `rombel: []` dan `data: []` walaupun data peserta masih ada.
 */
function payloadDataPeserta_() {
  var filter = document.getElementById('filterPesertaRombel');
  var payload = { rombel: filter ? filter.value : '' };
  if (!ADMIN.isAdmin) {
    var mapel = mapelDiujikan_();
    if (mapel) payload.mapel = mapel;
  }
  return payload;
}

async function loadParticipants() {
  if (!ADMIN.token || ADMIN.refreshBusy.peserta) return;
  ADMIN.refreshBusy.peserta = true;
  try {
    var result = await adminApi('getDataPeserta', payloadDataPeserta_());
    if (!guardAdminResult(result)) return;
    ADMIN.participants = result.data || [];
    ADMIN.rombel = result.rombel || [];
    DATA_MENTAH.peserta = ADMIN.participants;
    renderRombelList_(ADMIN.rombel);
    isiPilihanRombelAdmin_(ADMIN.rombel);
    terapkanFilterPeserta_();
  } catch (error) {
    setTableMessage('participantTable', 'Data peserta gagal dimuat.', 'fa-triangle-exclamation');
  } finally { ADMIN.refreshBusy.peserta = false; }
}

function isiPilihanRombelAdmin_(rombel) {
  var pilihan = document.getElementById('pRombel');
  var filter = document.getElementById('filterPesertaRombel');
  var nilaiPilihan = pilihan.value;
  var nilaiFilter = filter.value;
  var opsi = rombel.map(function(item) {
    return '<option value="' + escapeAdmin(item.rombel) + '">' + escapeAdmin(item.rombel) + '</option>';
  }).join('');
  pilihan.innerHTML = '<option value="">Pilih rombel</option>' + opsi;
  filter.innerHTML = '<option value="">Semua Rombel</option>' + opsi;
  pilihan.value = nilaiPilihan;
  filter.value = nilaiFilter;
}

function renderRombelList_(rows) {
  var container = document.getElementById('rombelList');
  if (!rows.length) {
    container.innerHTML = '<div class="empty-state"><i class="fa-solid fa-layer-group"></i> Belum ada rombel. Tambahkan rombel VII, VIII, atau IX terlebih dahulu.</div>';
    return;
  }
  container.innerHTML = rows.map(function(item) {
    return '<article class="rombel-card"><h4>' + escapeAdmin(item.rombel) + ' <span class="tingkat-pill">Tingkat ' + escapeAdmin(item.tingkat || '-') + '</span></h4>' +
      '<p>Wali kelas: <b>' + escapeAdmin(item.waliKelas || '-') + '</b></p>' +
      '<p>Jumlah peserta: <b>' + escapeAdmin(item.jumlahPeserta || 0) + '</b></p>' +
      '<p>Token: <span class="' + (item.adaToken ? 'token-yes' : 'token-no') + '">' + (item.adaToken ? 'Sudah diatur' : 'Belum diatur') + '</span></p>' +
      '<p>Status: ' + (item.aktif ? badge('Aktif', 'green') : badge('Nonaktif', 'gray')) + '</p>' +
      '<div class="rombel-actions">' +
      (ADMIN.isAdmin
        ? '<button class="mini-button" type="button" title="Naikkan urutan rombel" data-naik-rombel="' + escapeAdmin(item.rombel) + '"><i class="fa-solid fa-arrow-up"></i></button>' +
          '<button class="mini-button" type="button" title="Turunkan urutan rombel" data-turun-rombel="' + escapeAdmin(item.rombel) + '"><i class="fa-solid fa-arrow-down"></i></button>'
        : '') +
      '<button class="mini-button edit" type="button" data-edit-rombel="' + escapeAdmin(item.rombel) + '"><i class="fa-solid fa-pen"></i> Ubah</button>' +
      '<button class="mini-button" type="button" data-token-rombel="' + escapeAdmin(item.rombel) + '"><i class="fa-solid fa-key"></i> Ganti Token</button>' +
      '<button class="mini-button delete" type="button" data-hapus-rombel="' + escapeAdmin(item.rombel) + '"><i class="fa-solid fa-trash"></i></button>' +
      '</div></article>';
  }).join('');
  document.querySelectorAll('[data-edit-rombel]').forEach(function(button) {
    button.addEventListener('click', function() { isiFormRombel_(this.dataset.editRombel); });
  });
  document.querySelectorAll('[data-token-rombel]').forEach(function(button) {
    button.addEventListener('click', function() { gantiTokenRombel_(this.dataset.tokenRombel); });
  });
  document.querySelectorAll('[data-hapus-rombel]').forEach(function(button) {
    button.addEventListener('click', function() { hapusRombel_(this.dataset.hapusRombel); });
  });
  document.querySelectorAll('[data-naik-rombel]').forEach(function(button) {
    button.addEventListener('click', function() { ubahUrutanRombel_(this.dataset.naikRombel, 'naik'); });
  });
  document.querySelectorAll('[data-turun-rombel]').forEach(function(button) {
    button.addEventListener('click', function() { ubahUrutanRombel_(this.dataset.turunRombel, 'turun'); });
  });
}

function isiFormRombel_(nama) {
  var item = ADMIN.rombel.filter(function(row) { return row.rombel === nama; })[0];
  if (!item) return;
  document.getElementById('rNama').value = item.rombel;
  document.getElementById('rWali').value = item.waliKelas || '';
  document.getElementById('rToken').value = '';
  document.getElementById('rAktif').checked = !!item.aktif;
  document.getElementById('rNama').focus();
  hasilInfo_('Data Rombel Dimuat',
    'Data rombel telah dimuat ke formulir di atas. Ubah seperlunya lalu tekan Simpan Rombel.', [
      { label: 'Rombel', nilai: item.rombel },
      { label: 'Token', nilai: 'Kosongkan bila tidak diubah' }
    ]);
}

async function gantiTokenRombel_(nama) {
  var token = await tanya_('Token baru akan menggantikan token lama rombel ' + nama + '.',
    { judul: 'Ganti Token Rombel', nada: 'warn', label: 'Token ujian baru',
      nilaiAwal: buatTokenAcak_(), hint: 'Minimal 6 karakter. Bagikan token ini kepada peserta rombel tersebut.',
      teksOk: 'Simpan Token' });
  if (token === null) return;
  try {
    await apiWajib_('simpanRombel', { rombel: nama, token: token });
    await segarkanSenyap_([loadParticipants]);
    await hasilSukses_('Token Diperbarui',
      'Bagikan token baru kepada peserta rombel tersebut sebelum ujian dimulai.', [
        { label: 'Rombel', nilai: nama },
        { label: 'Token', nilai: 'Berhasil diperbarui — bagikan melalui kanal yang aman.' }
      ]);
  } catch (error) {
    await hasilGagal_('Token Gagal Diubah', error.message || 'Token rombel gagal diubah.');
  }
}

async function hapusRombel_(nama) {
  var setujuRombel = await konfirmasi_('Rombel ' + nama + ' akan dihapus. Rombel hanya dapat dihapus bila tidak lagi memiliki peserta.',
    { judul: 'Hapus Rombel', nada: 'danger', teksOk: 'Ya, Hapus Rombel' });
  if (!setujuRombel) return;
  try {
    var result = await apiWajib_('hapusRombel', { rombel: nama });
    await segarkanSenyap_([loadParticipants]);
    await hasilSukses_('Rombel Dihapus', result.message || 'Rombel berhasil dihapus.', [
      { label: 'Rombel', nilai: nama }
    ]);
  } catch (error) {
    await hasilGagal_('Rombel Gagal Dihapus', error.message || 'Rombel gagal dihapus.');
  }
}

async function saveRombel() {
  if (ADMIN.operationBusy.rombel) return;
  ADMIN.operationBusy.rombel = true;
  setFormBusy('rombelForm', true);
  try {
    var result = await adminApi('simpanRombel', {
      rombel: document.getElementById('rNama').value,
      waliKelas: document.getElementById('rWali').value,
      token: document.getElementById('rToken').value,
      aktif: document.getElementById('rAktif').checked
    });
    if (!guardAdminResult(result)) throw new Error(result.message || 'Rombel gagal disimpan.');
    var namaRombel = document.getElementById('rNama').value;
    var adaToken = !!document.getElementById('rToken').value;
    document.getElementById('rombelForm').reset();
    document.getElementById('rAktif').checked = true;
    await segarkanSenyap_([loadParticipants]);
    await hasilSukses_('Rombel Tersimpan', result.message || 'Data rombel berhasil disimpan.', [
      { label: 'Rombel', nilai: namaRombel },
      { label: 'Token ujian', nilai: adaToken ? 'Diperbarui' : 'Tidak diubah' }
    ]);
  } catch (error) {
    await hasilGagal_('Rombel Gagal Disimpan', error.message || 'Rombel gagal disimpan.');
  }
  finally { ADMIN.operationBusy.rombel = false; setFormBusy('rombelForm', false); }
}

/** Lencana warna untuk status kehadiran peserta. */
function lencanaKehadiran_(nilai) {
  var status = String(nilai || 'HADIR').toUpperCase();
  var warna = { HADIR: 'green', SAKIT: 'amber', IZIN: 'blue', ALPA: 'red' }[status] || 'gray';
  var label = { HADIR: 'Hadir', SAKIT: 'Sakit', IZIN: 'Izin', ALPA: 'Alpa' }[status] || status;
  return badge(label, warna);
}

/** Menyaring daftar peserta berdasarkan kata kunci dan status kehadiran. */
function terapkanFilterPeserta_() {
  var kueri = kueriFilter_('cariPeserta');
  var kehadiran = nilaiFilter_('filterPesertaKehadiran');
  var rombel = nilaiFilter_('filterPesertaRombel');
  var rows = DATA_MENTAH.peserta.slice();
  if (kehadiran) {
    rows = rows.filter(function(p) {
      return String(p.kehadiran || 'HADIR').toUpperCase() === kehadiran;
    });
  }
  rows = saringKata_(rows, kueri, function(p) {
    return [p.nama, p.username, p.nis, p.rombel].join(' ');
  });
  if (!rows.length && adaFilterAktif_(kueri, kehadiran, rombel)) {
    tampilTidakDitemukan_('participantTable', kueri, DATA_MENTAH.peserta.length + ' peserta termuat untuk rombel yang dipilih.');
    return;
  }
  renderParticipantTable_(rows);
}

function renderParticipantTable_(rows) {
  if (!rows.length) { setTableMessage('participantTable', 'Belum ada peserta terdaftar pada filter ini.', 'fa-user-plus'); return; }
  // Proktor/admin dapat mengubah dan menghapus data peserta. Guru mapel tidak,
  // tetapi tetap boleh mencatat kehadiran karena kehadiran diisi per ujian.
  var bolehUbah = ADMIN.isAdmin;
  var html = '<table class="admin-table"><thead><tr><th>Nama Lengkap</th><th>Username</th><th>Rombel</th><th>NIS</th><th>Kehadiran</th><th>Status</th>' +
    '<th>Aksi</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    html += '<tr><td><strong>' + escapeAdmin(row.nama) + '</strong></td>' +
      '<td><code>' + escapeAdmin(row.username) + '</code></td>' +
      '<td>' + badge(row.rombel, 'blue') + '</td>' +
      '<td>' + escapeAdmin(row.nis || '-') + '</td>' +
      '<td>' + lencanaKehadiran_(row.kehadiran) + '</td>' +
      '<td>' + (row.aktif ? badge('Aktif', 'green') : badge('Nonaktif', 'gray')) + '</td>' +
      '<td><div class="row-actions">' +
      '<button class="mini-button" type="button" data-kehadiran-peserta="' + escapeAdmin(row.id) + '"><i class="fa-solid fa-clipboard-user"></i> Kehadiran</button>' +
      (bolehUbah
        ? '<button class="mini-button" type="button" title="Naikkan urutan siswa" data-naik-peserta="' + escapeAdmin(row.id) + '" data-rombel-peserta="' + escapeAdmin(row.rombel) + '"><i class="fa-solid fa-arrow-up"></i></button>' +
          '<button class="mini-button" type="button" title="Turunkan urutan siswa" data-turun-peserta="' + escapeAdmin(row.id) + '" data-rombel-peserta="' + escapeAdmin(row.rombel) + '"><i class="fa-solid fa-arrow-down"></i></button>' +
          '<button class="mini-button edit" type="button" data-edit-peserta="' + escapeAdmin(row.id) + '"><i class="fa-solid fa-pen"></i> Ubah</button>' +
          '<button class="mini-button delete" type="button" data-hapus-peserta="' + escapeAdmin(row.id) + '"><i class="fa-solid fa-trash"></i></button>'
        : '') +
      '</div></td>' +
      '</tr>';
  });
  document.getElementById('participantTable').innerHTML = html + '</tbody></table>';
  document.querySelectorAll('[data-kehadiran-peserta]').forEach(function(button) {
    button.addEventListener('click', function() { ubahKehadiranPeserta_(this.dataset.kehadiranPeserta); });
  });
  document.querySelectorAll('[data-edit-peserta]').forEach(function(button) {
    button.addEventListener('click', function() { editParticipant(this.dataset.editPeserta); });
  });
  document.querySelectorAll('[data-hapus-peserta]').forEach(function(button) {
    button.addEventListener('click', function() { deleteParticipant(this.dataset.hapusPeserta); });
  });
  document.querySelectorAll('[data-naik-peserta]').forEach(function(button) {
    button.addEventListener('click', function() { ubahUrutanPeserta_(this.dataset.naikPeserta, this.dataset.rombelPeserta, 'naik'); });
  });
  document.querySelectorAll('[data-turun-peserta]').forEach(function(button) {
    button.addEventListener('click', function() { ubahUrutanPeserta_(this.dataset.turunPeserta, this.dataset.rombelPeserta, 'turun'); });
  });
}

/**
 * Mencatat kehadiran satu peserta lewat modal ringkas.
 *
 * Terbuka untuk guru mapel maupun proktor karena kehadiran dicatat per ujian
 * oleh guru yang mengawas, sementara identitas peserta tetap terkunci.
 */
/* ==================================================================
 * URUTAN ROMBEL & SISWA (revisi 6) — tombol panah pada kartu rombel
 * dan baris peserta. Hanya admin yang dapat mengubah urutan.
 * ================================================================== */

/** Naik/turunkan posisi satu rombel dalam daftar urutan, lalu simpan. */
async function ubahUrutanRombel_(rombel, arah) {
  var daftar = (ADMIN.rombel || []).map(function(x) { return String(x.rombel || '').trim().toUpperCase(); });
  var idx = daftar.indexOf(String(rombel).trim().toUpperCase());
  if (idx < 0) return;
  var tuju = arah === 'naik' ? idx - 1 : idx + 1;
  if (tuju < 0 || tuju >= daftar.length) return;
  var item = daftar.splice(idx, 1)[0];
  daftar.splice(tuju, 0, item);
  try {
    var result = await adminApi('simpanUrutanRombel', { urutan: daftar });
    if (!guardAdminResult(result)) return;
    showToast(result.message || 'Urutan rombel tersimpan.', 'success');
    await loadParticipants();
  } catch (error) {
    showToast('Urutan rombel gagal disimpan: ' + (error.message || ''), 'error');
  }
}

/** Naik/turunkan posisi satu siswa di dalam rombelnya, lalu simpan. */
async function ubahUrutanPeserta_(idPeserta, rombel, arah) {
  var sasaran = String(rombel || '').trim().toUpperCase();
  var daftar = (ADMIN.participants || []).filter(function(p) {
    return String(p.rombel || '').trim().toUpperCase() === sasaran;
  });
  var idx = -1;
  for (var i = 0; i < daftar.length; i++) {
    if (String(daftar[i].id) === String(idPeserta)) { idx = i; break; }
  }
  if (idx < 0) return;
  var tuju = arah === 'naik' ? idx - 1 : idx + 1;
  if (tuju < 0 || tuju >= daftar.length) return;
  var item = daftar.splice(idx, 1)[0];
  daftar.splice(tuju, 0, item);
  var urutan = daftar.map(function(p) { return String(p.id); });
  try {
    var result = await adminApi('simpanUrutanPeserta', { rombel: rombel, urutan: urutan });
    if (!guardAdminResult(result)) return;
    showToast(result.message || 'Urutan siswa tersimpan.', 'success');
    await loadParticipants();
  } catch (error) {
    showToast('Urutan siswa gagal disimpan: ' + (error.message || ''), 'error');
  }
}

/** Isi dropdown sPesertaDurasi dengan peserta yang sedang ujian aktif. */
async function muatDaftarPesertaDurasi_() {
  var pilih = document.getElementById('sPesertaDurasi');
  if (!pilih) return;
  try {
    var result = await adminApi('getSesiAktif', {});
    if (!guardAdminResult(result)) return;
    var sesi = result.data || [];
    if (!sesi.length) {
      pilih.innerHTML = '<option value="">Tidak Ada Peserta Aktif</option>';
      return;
    }
    pilih.innerHTML = '<option value="">Semua peserta aktif</option>' + sesi.map(function(s) {
      return '<option value="' + escapeAdmin(s.session_id) + '">' +
        escapeAdmin((s.nama || '') + ' (' + (s.kelas || '-') + ') — ' + (s.mapel || '')) + '</option>';
    }).join('');
  } catch (error) {
    pilih.innerHTML = '<option value="">Gagal memuat peserta</option>';
  }
}

/** Terapkan durasi baru realtime: ke semua peserta aktif atau satu peserta. */
async function terapkanDurasiRealtime() {
  var inputMenit = document.getElementById('sDurasiRealtime');
  var menit = inputMenit ? parseInt(inputMenit.value, 10) : NaN;
  if (!menit || menit < 1 || menit > 300) {
    showToast('Isi durasi baru antara 1–300 menit.', 'error');
    return;
  }
  var pilih = document.getElementById('sPesertaDurasi');
  var sessionId = pilih ? pilih.value : '';
  try {
    var result = sessionId
      ? await adminApi('ubahDurasiRealtimePeserta', { durasiMenit: menit, sessionId: sessionId })
      : await adminApi('ubahDurasiRealtime', { durasiMenit: menit });
    if (!guardAdminResult(result)) return;
    showToast(result.message || 'Durasi diperbarui.', 'success');
    if (ADMIN.activeTab === 'monitor') loadMonitor();
    muatDaftarPesertaDurasi_();
  } catch (error) {
    showToast('Gagal mengubah durasi: ' + (error.message || ''), 'error');
  }
}

/** Reset waktu SATU peserta (yang dipilih di dropdown sPesertaDurasi). */
async function resetWaktuSatuPeserta_() {
  var pilih = document.getElementById('sPesertaDurasi');
  var sessionId = pilih ? pilih.value : '';
  if (!sessionId) {
    showToast('Pilih peserta aktif yang waktunya akan di-reset di kolom atas.', 'error');
    return;
  }
  try {
    var result = await adminApi('resetWaktuPeserta', { sessionId: sessionId });
    if (!guardAdminResult(result)) return;
    showToast(result.message || ('Waktu ' + (result.nama || 'peserta') + ' dikembalikan ke ' +
      (result.menit || 0) + ' menit (durasi default).'), 'success');
    if (ADMIN.activeTab === 'monitor') loadMonitor();
  } catch (error) {
    showToast('Gagal reset waktu: ' + (error.message || ''), 'error');
  }
}

/** Reset waktu SEMUA peserta aktif milik akun yang sedang login. */
async function resetWaktuSemuaPeserta_() {
  var setuju = await konfirmasi_(
    'Semua peserta AKTIF milik akun Anda akan dikembalikan ke durasi DEFAULT pengaturan ujian masing-masing.',
    { judul: 'Reset Waktu Semua Peserta', nada: 'danger', teksOk: 'Ya, Reset Semua' });
  if (!setuju) return;
  try {
    var result = await adminApi('resetWaktuSemua', {});
    if (!guardAdminResult(result)) return;
    showToast(result.message || 'Waktu semua peserta di-reset.', 'success');
    if (ADMIN.activeTab === 'monitor') loadMonitor();
  } catch (error) {
    showToast('Gagal reset waktu: ' + (error.message || ''), 'error');
  }
}

function ubahKehadiranPeserta_(id) {
  var peserta = (ADMIN.participants || []).filter(function(item) { return String(item.id) === String(id); })[0];
  if (!peserta) {
    hasilGagal_('Peserta Tidak Ditemukan', 'Data peserta tidak ada pada daftar. Tekan Refresh lalu coba lagi.');
    return;
  }
  document.getElementById('khId').value = peserta.id;
  document.getElementById('khNama').textContent = peserta.nama || '-';
  document.getElementById('khRombel').textContent = peserta.rombel || '-';
  document.getElementById('khStatus').value = String(peserta.kehadiran || 'HADIR').toUpperCase();
  document.getElementById('kehadiranModal').classList.add('show');
}

function tutupKehadiran_() {
  document.getElementById('kehadiranModal').classList.remove('show');
}

async function simpanKehadiran_() {
  if (ADMIN.operationBusy.kehadiran) return;
  ADMIN.operationBusy.kehadiran = true;
  setFormBusy('kehadiranForm', true);
  var status = nilaiInput_('khStatus');
  try {
    var result = await apiWajib_('ubahKehadiranPeserta', {
      id: nilaiInput_('khId'),
      kehadiran: status
    });
    tutupKehadiran_();
    await segarkanSenyap_([loadParticipants]);
    await hasilSukses_('Kehadiran Tercatat', result.message || 'Status kehadiran berhasil diperbarui.', [
      { label: 'Peserta', nilai: result.nama || document.getElementById('khNama').textContent },
      { label: 'Status baru', nilai: labelKehadiranKlien_(result.kehadiran || status) },
      { label: 'Status sebelumnya', nilai: labelKehadiranKlien_(result.kehadiranSebelumnya) },
      { label: 'Dapat masuk ujian', nilai: String(result.kehadiran || status).toUpperCase() === 'HADIR' ? 'Ya' : 'Tidak' }
    ]);
  } catch (error) {
    await hasilGagal_('Kehadiran Gagal Disimpan', error.message || 'Status kehadiran gagal diperbarui.');
  } finally {
    ADMIN.operationBusy.kehadiran = false;
    setFormBusy('kehadiranForm', false);
  }
}

function labelKehadiranKlien_(nilai) {
  return { HADIR: 'Hadir', SAKIT: 'Sakit', IZIN: 'Izin', ALPA: 'Alpa' }[String(nilai || '').toUpperCase()] || '-';
}

async function createParticipant() {
  if (ADMIN.operationBusy.peserta) return;
  ADMIN.operationBusy.peserta = true;
  setFormBusy('participantForm', true);
  try {
    var result = await adminApi('tambahPeserta', {
      nama: document.getElementById('pNama').value,
      username: document.getElementById('pUsername').value,
      rombel: document.getElementById('pRombel').value,
      nis: document.getElementById('pNis').value
    });
    if (!guardAdminResult(result)) throw new Error(result.message || 'Peserta gagal ditambahkan.');
    var namaBaru = document.getElementById('pNama').value;
    var rombelBaru = document.getElementById('pRombel').value;
    document.getElementById('pNama').value = '';
    document.getElementById('pNis').value = '';
    document.getElementById('pUsername').value = '';
    document.getElementById('pUsernamePreview').textContent = 'Huruf kecil, tanpa spasi, tanpa titik (moh.adit tidak diterima).';
    await segarkanSenyap_([loadParticipants]);
    await hasilSukses_('Peserta Ditambahkan', result.message || 'Peserta baru berhasil didaftarkan.', [
      { label: 'Nama', nilai: namaBaru },
      { label: 'Rombel', nilai: rombelBaru }
    ]);
  } catch (error) {
    await hasilGagal_('Peserta Gagal Ditambahkan', error.message || 'Peserta gagal ditambahkan.');
  }
  finally { ADMIN.operationBusy.peserta = false; setFormBusy('participantForm', false); }
}

/**
 * Membuka jendela ubah data peserta.
 *
 * Sebelumnya berupa rangkaian kotak isian beruntun; kini satu formulir agar
 * nama, username, rombel, NIS, dan kehadiran dapat diubah sekaligus.
 */
function editParticipant(id) {
  var peserta = (ADMIN.participants || []).filter(function(item) { return String(item.id) === String(id); })[0];
  if (!peserta) {
    hasilGagal_('Peserta Tidak Ditemukan', 'Data peserta tidak ada pada daftar. Tekan Refresh lalu coba lagi.');
    return;
  }
  document.getElementById('epId').value = peserta.id;
  document.getElementById('epNama').value = peserta.nama || '';
  document.getElementById('epUsername').value = peserta.username || '';
  document.getElementById('epNis').value = peserta.nis || '';
  document.getElementById('epKehadiran').value = String(peserta.kehadiran || 'HADIR').toUpperCase();
  document.getElementById('epAktif').checked = peserta.aktif !== false;

  // Pilihan rombel diambil dari daftar rombel yang terdaftar.
  var pilihan = document.getElementById('epRombel');
  pilihan.innerHTML = (ADMIN.rombel || []).map(function(item) {
    return '<option value="' + escapeAdmin(item.rombel) + '">' + escapeAdmin(item.rombel) + '</option>';
  }).join('');
  if (!pilihan.querySelector('option[value="' + (peserta.rombel || '').replace(/"/g, '') + '"]')) {
    pilihan.insertAdjacentHTML('afterbegin',
      '<option value="' + escapeAdmin(peserta.rombel || '') + '">' + escapeAdmin(peserta.rombel || '-') + '</option>');
  }
  pilihan.value = peserta.rombel || '';
  document.getElementById('editParticipantModal').classList.add('show');
  window.setTimeout(function() { document.getElementById('epNama').focus(); }, 60);
}

function tutupEditPeserta_() {
  document.getElementById('editParticipantModal').classList.remove('show');
}

async function simpanEditPeserta_() {
  if (ADMIN.operationBusy.editPeserta) return;
  var nama = nilaiInput_('epNama').trim();
  var username = nilaiInput_('epUsername').trim();
  if (!nama) { await hasilInfo_('Nama Wajib Diisi', 'Nama lengkap peserta tidak boleh kosong.'); return; }
  if (!username) { await hasilInfo_('Username Wajib Diisi', 'Username peserta tidak boleh kosong.'); return; }

  ADMIN.operationBusy.editPeserta = true;
  setFormBusy('editParticipantForm', true);
  var kehadiran = nilaiInput_('epKehadiran');
  try {
    var result = await apiWajib_('updatePeserta', {
      id: nilaiInput_('epId'),
      nama: nama,
      username: username,
      rombel: nilaiInput_('epRombel'),
      nis: nilaiInput_('epNis'),
      kehadiran: kehadiran,
      aktif: document.getElementById('epAktif').checked
    });
    tutupEditPeserta_();
    await segarkanSenyap_([loadParticipants]);
    await hasilSukses_('Data Peserta Diperbarui', result.message || 'Perubahan data peserta berhasil disimpan.', [
      { label: 'Nama', nilai: nama },
      { label: 'Username', nilai: result.username || username },
      { label: 'Rombel', nilai: nilaiInput_('epRombel') },
      { label: 'Kehadiran', nilai: { HADIR: 'Hadir', SAKIT: 'Sakit', IZIN: 'Izin', ALPA: 'Alpa' }[kehadiran] || kehadiran }
    ]);
  } catch (error) {
    await hasilGagal_('Perubahan Gagal Disimpan', error.message || 'Data peserta gagal diperbarui.');
  } finally {
    ADMIN.operationBusy.editPeserta = false;
    setFormBusy('editParticipantForm', false);
  }
}

async function deleteParticipant(id) {
  var setujuPeserta = await konfirmasi_('Peserta ini akan dihapus dari daftar validasi dan tidak dapat login lagi.',
    { judul: 'Hapus Peserta', nada: 'danger', teksOk: 'Ya, Hapus Peserta' });
  if (!setujuPeserta) return;
  try {
    var peserta = (ADMIN.participants || []).filter(function(item) { return String(item.id) === String(id); })[0];
    var result = await apiWajib_('hapusPeserta', { id: id });
    await segarkanSenyap_([loadParticipants]);
    await hasilSukses_('Peserta Dihapus', result.message || 'Peserta berhasil dihapus dari daftar.',
      peserta ? [ { label: 'Nama', nilai: peserta.nama }, { label: 'Rombel', nilai: peserta.rombel } ] : []);
  } catch (error) {
    await hasilGagal_('Peserta Gagal Dihapus', error.message || 'Peserta gagal dihapus.');
  }
}

async function importPesertaDariFile() {
  var input = document.getElementById('importPesertaFile');
  var file = input.files[0];
  if (!file) {
    setImportMessage_('importPesertaResult', 'Pilih berkas CSV terlebih dahulu.', 'err');
    await hasilInfo_('Berkas Belum Dipilih', 'Pilih berkas CSV hasil template terlebih dahulu, lalu tekan Import Peserta.');
    return;
  }
  if (/\.(xlsx|xls)$/i.test(file.name)) {
    setImportMessage_('importPesertaResult', 'Berkas Excel terdeteksi. Simpan sebagai <b>CSV UTF-8</b> lalu import kembali.', 'err');
    await hasilInfo_('Format Belum Sesuai',
      'Berkas Excel belum dapat dibaca langsung. Simpan sebagai CSV UTF-8 terlebih dahulu.', [
        { label: 'Berkas dipilih', nilai: file.name }
      ]);
    return;
  }
  if (ADMIN.operationBusy.importPeserta) return;
  ADMIN.operationBusy.importPeserta = true;
  setImportMessage_('importPesertaResult', '<i class="fa-solid fa-circle-notch fa-spin"></i> Mengirim data peserta...', 'info');
  try {
    var objects = barisKeObjek_(parseCsv_(await bacaFileTeks_(file)));
    if (!objects.length) throw new Error('Berkas tidak berisi data peserta.');
    var payload = objects.map(function(item) {
      return {
        nama: item.nama || item.nama_lengkap || item.nama_siswa || '',
        rombel: item.rombel || item.kelas || '',
        nis: item.nis || item.nomor_induk || ''
      };
    });
    var result = await adminApi('importPesertaBatch', { rows: payload });
    if (!guardAdminResult(result)) return;
    var pesan = '<i class="fa-solid fa-circle-check"></i> ' + escapeAdmin(result.message || ('Import selesai. ' + (result.berhasil || 0) + ' peserta ditambahkan.'));
    if (result.gagal && result.gagal.length) {
      pesan += '<br><b>Baris dilewati:</b><br>' + result.gagal.slice(0, 15).map(function(item) {
        return '• ' + escapeAdmin(typeof item === 'string' ? item : (item.baris + ': ' + item.alasan));
      }).join('<br>');
    }
    setImportMessage_('importPesertaResult', pesan, result.gagal && result.gagal.length ? 'info' : 'ok');
    input.value = '';
    loadParticipants();
  } catch (error) {
    setImportMessage_('importPesertaResult', '<i class="fa-solid fa-circle-exclamation"></i> ' + escapeAdmin(error.message || 'Import peserta gagal.'), 'err');
  } finally { ADMIN.operationBusy.importPeserta = false; }
}

/* ==================================================================
 * PENILAIAN URAIAN MASSAL
 * ================================================================== */
async function saveAllEssayScores() {
  var rows = Array.prototype.slice.call(document.querySelectorAll('#essayTable tbody tr'));
  var items = [];
  rows.forEach(function(row) {
    var input = row.querySelector('.essay-score');
    var button = row.querySelector('[data-grade-session]');
    if (!input || !button || input.value === '') return;
    items.push({
      sessionId: button.dataset.gradeSession,
      idSoal: button.dataset.gradeQuestion,
      nilai: Number(input.value)
    });
  });
  if (!items.length) {
    await hasilInfo_('Belum Ada Nilai', 'Belum ada nilai uraian yang diisi pada tabel. Isi kolom nilai terlebih dahulu, lalu tekan Simpan Semua Nilai.');
    return;
  }
  var setujuNilai = await konfirmasi_(items.length + ' nilai uraian akan disimpan sekaligus. Status ketuntasan peserta dihitung ulang otomatis.',
    { judul: 'Simpan Semua Nilai', nada: 'warn', teksOk: 'Ya, Simpan Semua' });
  if (!setujuNilai) return;
  if (ADMIN.operationBusy.bulkEssay) return;
  ADMIN.operationBusy.bulkEssay = true;
  try {
    var result = await apiWajib_('nilaiUraianMassal', { items: items });
    ADMIN.essayDrafts = {};
    await segarkanSenyap_([loadEssays, loadResults, loadRecap, loadDashboard]);
    await hasilSukses_('Semua Nilai Tersimpan', result.message || 'Nilai uraian berhasil disimpan.', [
      { label: 'Jumlah nilai', nilai: String(items.length) },
      { label: 'Ketuntasan', nilai: 'Dihitung ulang otomatis' }
    ]);
  } catch (error) {
    await hasilGagal_('Nilai Gagal Disimpan', error.message || 'Nilai uraian gagal disimpan massal.');
  }
  finally { ADMIN.operationBusy.bulkEssay = false; }
}

/* ==================================================================
 * BACKGROUND HALAMAN LOGIN
 * ================================================================== */
function applyBackgroundData_(data) {
  ADMIN.background = data || {};
  renderBackgroundPresets_(ADMIN.background);
  var preview = document.getElementById('bgPreview');
  var css = ADMIN.background.mode === 'gambar' && ADMIN.background.imageDataUri
    ? 'linear-gradient(rgba(8,25,48,.62),rgba(8,25,48,.72)), url(' + ADMIN.background.imageDataUri + ') center/cover no-repeat'
    : (ADMIN.background.presetCss || '');
  preview.innerHTML = '<div style="height:170px;border-radius:10px;background:' + css + '"></div>' +
    '<small class="media-meta">Mode aktif: <b>' + escapeAdmin(ADMIN.background.mode === 'gambar' ? 'Gambar unggahan' : 'Preset ' + (ADMIN.background.preset || '')) + '</b></small>';
  preview.classList.add('show');
  // Terapkan langsung ke halaman login panel agar admin melihat hasil nyata.
  var loginPage = document.getElementById('adminLoginPage');
  if (loginPage && css) loginPage.style.background = css;
}

function renderBackgroundPresets_(data) {
  var container = document.getElementById('bgPresetList');
  var daftar = (data && data.daftarPreset) || [];
  if (!daftar.length) { container.innerHTML = '<div class="empty-state">Preset background belum tersedia.</div>'; return; }
  container.innerHTML = daftar.map(function(item) {
    var aktif = data.mode === 'preset' && data.preset === item.key;
    return '<article class="rombel-card" style="padding:0;overflow:hidden">' +
      '<div style="height:86px;background:' + item.css + '"></div>' +
      '<div style="padding:12px"><h4>' + escapeAdmin(item.nama) + '</h4>' +
      '<p>' + (aktif ? badge('Sedang dipakai', 'green') : badge('Tersedia', 'gray')) + '</p>' +
      '<div class="rombel-actions"><button class="mini-button edit" type="button" data-preset-bg="' + escapeAdmin(item.key) + '"><i class="fa-solid fa-check"></i> Gunakan</button></div>' +
      '</div></article>';
  }).join('');
  container.querySelectorAll('[data-preset-bg]').forEach(function(button) {
    button.addEventListener('click', function() { applyBackgroundPreset(this.dataset.presetBg); });
  });
}

function setBgStatus_(text, tone) {
  var element = document.getElementById('bgStatus');
  element.className = 'media-status show ' + (tone || 'info');
  element.innerHTML = text;
}

async function applyBackgroundPreset(preset) {
  try {
    setBgStatus_('<i class="fa-solid fa-circle-notch fa-spin"></i> Menerapkan preset background...', 'info');
    var result = await adminApi('updateLoginBackground', { mode: 'preset', preset: preset });
    if (!guardAdminResult(result)) return;
    if (!result.success) {
      setBgStatus_(escapeAdmin(result.message || 'Preset gagal diterapkan.'), 'err');
      await hasilGagal_('Background Gagal Diterapkan', result.message || 'Preset gagal diterapkan.');
      return;
    }
    applyBackgroundData_(result.background);
    setBgStatus_('<i class="fa-solid fa-circle-check"></i> ' + escapeAdmin(result.message || 'Background diperbarui.'), 'ok');
    await hasilSukses_('Background Login Diperbarui',
      result.message || 'Preset background baru sudah dipakai halaman login.', [
        { label: 'Sumber', nilai: 'Preset bawaan' },
        { label: 'Berlaku', nilai: 'Login peserta dan panel' }
      ]);
  } catch (error) {
    setBgStatus_('Background gagal diterapkan.', 'err');
    await hasilGagal_('Background Gagal Diterapkan', error.message || 'Background gagal diterapkan.');
  }
}

async function applyBackgroundImage() {
  var file = document.getElementById('bgImageFile').files[0];
  if (!file) {
    setBgStatus_('Pilih berkas gambar terlebih dahulu.', 'err');
    await hasilInfo_('Gambar Belum Dipilih', 'Pilih berkas gambar background terlebih dahulu sebelum menekan Terapkan.');
    return;
  }
  if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
    setBgStatus_('Gunakan gambar PNG, JPEG, atau WEBP.', 'err');
    await hasilInfo_('Format Tidak Didukung', 'Gunakan gambar berformat PNG, JPEG, atau WEBP.', [
      { label: 'Berkas dipilih', nilai: file.name }
    ]);
    return;
  }
  if (ADMIN.operationBusy.background) return;
  ADMIN.operationBusy.background = true;
  try {
    setBgStatus_('<i class="fa-solid fa-circle-notch fa-spin"></i> Mengompres dan menyimpan background...', 'info');
    /* [SIADO v5] gambar dikompres (JPEG, lebar maks 1600 px, < 300 KB) lalu diunggah ke bucket
     * "branding" (batas 2 MB). siadoUploadMedia sekaligus menyimpan URL-nya (updateLoginBackground). */
    var dataUri = await kompresBackground_(file);
    var blobBg = await (await fetch(dataUri)).blob();
    var berkasBg = new File([blobBg], 'background-' + Date.now() + '.jpg', { type: 'image/jpeg' });
    var unggah = await window.siadoUploadMedia(berkasBg, { jenis: 'background', adminToken: ADMIN.token });
    if (!unggah || !unggah.success) throw new Error((unggah && unggah.message) || 'Background gagal diunggah.');
    var result = unggah.background ? { success: true, background: unggah.background, message: 'Background login diperbarui.' }
      : await adminApi('updateLoginBackground', { mode: 'gambar', url: unggah.url, fileName: file.name });
    if (!guardAdminResult(result)) return;
    if (!result.success) throw new Error(result.message || 'Background gagal disimpan.');
    applyBackgroundData_(result.background);
    document.getElementById('bgImageFile').value = '';
    setBgStatus_('<i class="fa-solid fa-circle-check"></i> ' + escapeAdmin(result.message || 'Background diterapkan.'), 'ok');
    await hasilSukses_('Background Login Diperbarui',
      result.message || 'Gambar background baru sudah dipakai halaman login.', [
        { label: 'Berkas', nilai: file.name },
        { label: 'Diproses', nilai: 'Dikompres ke lebar maksimum 1600 px' },
        { label: 'Berlaku', nilai: 'Login peserta dan panel' }
      ]);
  } catch (error) {
    setBgStatus_('<i class="fa-solid fa-circle-exclamation"></i> ' + escapeAdmin(error.message || 'Background gagal disimpan.'), 'err');
    await hasilGagal_('Background Gagal Disimpan', error.message || 'Background gagal disimpan.');
  } finally { ADMIN.operationBusy.background = false; }
}

/**
 * Mengecilkan gambar background ke lebar maksimal 1600 px sebelum dikirim,
 * agar tetap tajam tanpa melampaui batas penyimpanan Script Properties.
 */
function kompresBackground_(file) {
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() {
      var image = new Image();
      image.onload = function() {
        var maxWidth = 1600;
        var scale = Math.min(1, maxWidth / image.width);
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        var quality = 0.82;
        var output = canvas.toDataURL('image/jpeg', quality);
        while (output.length > 300000 && quality > 0.4) {
          quality -= 0.08;
          output = canvas.toDataURL('image/jpeg', quality);
        }
        if (output.length > 320000) { reject(new Error('Gambar terlalu besar. Gunakan gambar dengan detail lebih sederhana.')); return; }
        resolve(output);
      };
      image.onerror = function() { reject(new Error('Berkas gambar tidak dapat dibaca.')); };
      image.src = reader.result;
    };
    reader.onerror = function() { reject(new Error('Berkas gagal dibaca.')); };
    reader.readAsDataURL(file);
  });
}

async function resetBackgroundImage() {
  var setujuBg = await konfirmasi_('Background halaman login akan dikembalikan ke preset bawaan.',
    { judul: 'Kembalikan Background', nada: 'warn', teksOk: 'Ya, Kembalikan' });
  if (!setujuBg) return;
  try {
    var result = await adminApi('resetLoginBackground', {});
    if (!guardAdminResult(result)) return;
    applyBackgroundData_(result.background);
    setBgStatus_('<i class="fa-solid fa-circle-check"></i> ' + escapeAdmin(result.message || 'Background dikembalikan.'), 'ok');
    await hasilSukses_('Background Dikembalikan',
      result.message || 'Background halaman login kembali memakai preset bawaan.');
  } catch (error) {
    setBgStatus_('Background gagal dikembalikan.', 'err');
    await hasilGagal_('Background Gagal Dikembalikan', error.message || 'Background gagal dikembalikan.');
  }
}

function setFormBusy(formId, busy) {
  var form = document.getElementById(formId);
  if (!form) return;
  form.querySelectorAll('button[type="submit"]').forEach(function(button) {
    button.disabled = !!busy;
  });
  form.setAttribute('aria-busy', busy ? 'true' : 'false');
}

function isAdminSessionInvalidMessage_(message) {
  return /sesi admin|login kembali|tidak valid|telah berakhir/i.test(String(message || ''));
}

function guardAdminResult(result) {
  if (result && result.success) return true;
  var message = (result && result.message) ||
    'Permintaan admin gagal tanpa keterangan. Muat ulang halaman lalu coba lagi.';
  showToast(message, 'error');
  if (isAdminSessionInvalidMessage_(message)) setTimeout(adminLogout, 700);
  return false;
}

/**
 * Menyegarkan tabel setelah simpan/hapus TANPA memunculkan pesan merah.
 *
 * Penyimpanan yang sudah berhasil tidak boleh terlihat gagal hanya karena
 * permintaan penyegaran sesudahnya tersendat; data tetap aman di database.
 */
function segarkanSenyap_(daftarFungsi) {
  return Promise.all(daftarFungsi.map(function(fn) {
    try {
      return Promise.resolve(fn()).catch(function(error) {
        console.warn('Penyegaran tertunda:', error && error.message);
      });
    } catch (error) {
      console.warn('Penyegaran tertunda:', error && error.message);
      return Promise.resolve();
    }
  }));
}
function setAdminLoginMessage(message, type) {
  var element = document.getElementById('adminLoginMessage');
  element.textContent = message || '';
  element.className = 'form-message ' + (type || 'error') + (message ? ' show' : '');
}
/* ==================================================================
 * KARTU SOAL
 * Kisi-kisi butir soal untuk asesmen STS dan SAS. Tipe soal dan kunci
 * jawaban ditarik otomatis dari bank soal sehingga tidak perlu
 * diketik ulang oleh guru.
 * ================================================================== */
var KARTU_SOAL = { data: [], konteks: {}, tipeAwal: '' };

async function loadKartuSoal() {
  if (!ADMIN.token || ADMIN.refreshBusy.kartuSoal) return;
  ADMIN.refreshBusy.kartuSoal = true;
  try {
    var result = await adminApi('getKartuSoal', {});
    if (!guardAdminResult(result)) return;
    if (!result.success) {
      KARTU_SOAL.data = [];
      setKonteksKartuSoal_(result);
      setTableMessage('kartuSoalTable', result.message || 'Kartu Soal belum tersedia.', 'fa-circle-info');
      return;
    }
    KARTU_SOAL.data = result.data || [];
    KARTU_SOAL.konteks = result;
    setKonteksKartuSoal_(result);
    terapkanFilterKartuSoal_();
  } catch (error) {
    setTableMessage('kartuSoalTable', 'Kartu soal gagal dimuat.', 'fa-triangle-exclamation');
  } finally { ADMIN.refreshBusy.kartuSoal = false; }
}

/** Menampilkan ringkasan jenis ujian, mapel, dan kelengkapan kartu soal. */
function setKonteksKartuSoal_(info) {
  var wadah = document.getElementById('kartuSoalKonteks');
  if (!wadah) return;
  if (!info || !info.success) {
    wadah.innerHTML = '<strong>Kartu Soal belum aktif.</strong><br>' +
      escapeAdmin((info && info.message) || 'Ubah Jenis Ujian pada menu Pengaturan ke STS atau SAS.');
    return;
  }
  // Hitung hanya soal yang memang milik akun ini (sama dengan tabelnya).
  var milikAkun = (KARTU_SOAL.data || []).filter(function(q) {
    return soalMilikAkun_(q) && soalMapelTugas_(q);
  });
  var lengkap = milikAkun.filter(kartuSoalLengkap_).length;
  var total = milikAkun.length;
  // REVISI 2026-09-26: konteks panel hanya menampilkan satu baris kelengkapan —
  // HIJAU bila seluruh butir sudah lengkap, KUNING/ORANGE bila masih ada yang
  // belum. (Judul "Kartu Soal · Mata pelajaran" dan baris tujuan dihapus.)
  var warnaKelengkapan = (total > 0 && lengkap >= total) ? '#15803d' : '#a66000';
  wadah.innerHTML =
    '<span style="color:' + warnaKelengkapan + ';font-weight:700">' + lengkap + ' dari ' + total +
    ' butir soal sudah memiliki kartu soal lengkap.</span>';
}

/** Kartu soal dianggap lengkap bila seluruh kolom utama —termasuk Tujuan
 * Pembelajaran— sudah terisi. REVISI 2026-09-26: ks_tujuan wajib agar
 * butir dengan kolom yang masih kosong (mis. tujuan) tidak lagi berbadge
 * "Lengkap" padahal belum terisi semuanya. */
function kartuSoalLengkap_(row) {
  return !!(kartuBerTujuan_(row) && row.ks_capaian && row.ks_kelas && row.ks_materi &&
    row.ks_kompetensi && row.ks_indikator && row.ks_level_kognitif);
}

/** REVISI 2026-09-26: benar bila Tujuan Pembelajaran sudah terisi (bukan kosong/'-'). */
function kartuBerTujuan_(row) {
  var t = String(row.ks_tujuan === undefined || row.ks_tujuan === null ? '' : row.ks_tujuan).trim();
  return !!t && t !== '-';
}

/** Menyaring butir kartu soal berdasarkan kata kunci dan kelengkapan. */
/**
 * Daftar mapel tugas akun ini menurut PANEL, bukan hanya mapel yang sedang
 * aktif di Pengaturan.
 *
 * Sumber berurutan (dari yang paling lengkap):
 *   1. ADMIN.mapelDiampu      - dari profil / info_mapel_guru (mis. "PAI | informatika | PKN")
 *   2. ADMIN.infoMapelGuru_.mapelAkun
 *   3. ADMIN.settings.mapel + mapel aktif
 * Ditambah mapel dari soal yang sudah dimuat (bila akun memang memegangnya).
 *
 * Kenapa perlu: daftar soal dari server (siado.list_soal) hanya berisi soal
 * MILIK akun ini dan hanya mencakup mapel yang diampu (dibuktikan di LIVE:
 * akun "nazar" -> 75 soal PAI, 0 soal PKN; soal PKN 59 butir milik "diah").
 * Daftar itu tidak pernah membawa soal milik guru lain, tetapi TAMPILAN panel
 * tetap harus menyaring sendiri: data lama dari akun sebelumnya dapat tertinggal
 * di memori browser sampai halaman dimuat ulang.
 */
function mapelTugasAkun_() {
  var daftar = [];
  function tambah(nilai) {
    String(nilai || '').split('|').forEach(function(potong) {
      var bersih = String(potong || '').trim();
      if (!bersih) return;
      var ada = daftar.some(function(x) { return x.toLowerCase() === bersih.toLowerCase(); });
      if (!ada) daftar.push(bersih);
    });
  }
  (ADMIN.mapelDiampu || []).forEach(tambah);
  if (ADMIN.infoMapelGuru_ && ADMIN.infoMapelGuru_.mapelAkun) tambah(ADMIN.infoMapelGuru_.mapelAkun);
  var s = ADMIN.settings || {};
  tambah(s.mapel);
  tambah(s.mapelAktif);
  try { tambah(mapelAktifTerpilih_()); } catch (abaikan) {}
  return daftar;
}

/** Apakah soal milik akun ini? Soal tanpa pemilik dianggap boleh (data lama). */
function soalMilikAkun_(soal) {
  var pemilik = String((soal && soal.pemilik) || '').trim().toLowerCase();
  if (!pemilik) return true;
  if (ADMIN.isAdmin) return true;
  return pemilik === String(ADMIN.username || '').trim().toLowerCase();
}

/** Apakah mapel soal termasuk mapel tugas akun? Soal tanpa mapel dibiarkan. */
function soalMapelTugas_(soal) {
  if (ADMIN.isAdmin) return true;
  var mapel = String((soal && soal.mapel) || '').trim();
  if (!mapel) return true;
  var tugas = mapelTugasAkun_();
  if (!tugas.length) return true;
  return tugas.some(function(m) { return cocokFilterMapel_(mapel, m); });
}

function terapkanFilterKartuSoal_() {
  var kueri = kueriFilter_('cariKartuSoal');
  var lengkap = nilaiFilter_('filterKartuLengkap');
  // PENYARING AKUN: buang soal milik akun lain dan mapel di luar tugas akun.
  // Tanpa ini, sisa data akun sebelumnya (mis. guru PKN) masih bisa tampil di
  // Kartu Soal akun ini sampai halaman dimuat ulang.
  var rows = (KARTU_SOAL.data || []).filter(function(q) {
    return soalMilikAkun_(q) && soalMapelTugas_(q);
  });
  if (lengkap === 'lengkap') rows = rows.filter(kartuSoalLengkap_);
  if (lengkap === 'belum') rows = rows.filter(function(r) { return !kartuSoalLengkap_(r); });
  // REVISI 2026-09-26: fokus kelengkapan Tujuan Pembelajaran.
  if (lengkap === 'tujuan-ada') rows = rows.filter(kartuBerTujuan_);
  if (lengkap === 'tujuan-kosong') rows = rows.filter(function(r) { return !kartuBerTujuan_(r); });
  rows = saringKata_(rows, kueri, function(r) {
    return [r.id_soal, r.pertanyaan, r.tipe, r.ks_materi, r.ks_indikator,
      r.ks_kompetensi, r.ks_capaian, r.ks_tujuan, r.ks_kelas, r.ks_level_kognitif].join(' ');
  });
  if (!rows.length && adaFilterAktif_(kueri, lengkap)) {
    tampilTidakDitemukan_('kartuSoalTable', kueri, KARTU_SOAL.data.length + ' butir soal tersedia.');
    return;
  }
  renderKartuSoalTable_(rows);
}

/** Teks pendek di tabel Kartu Soal dipusatkan; deskripsi panjang diratakan kiri-kanan. */
function kelasRataTeksKartuSoal_(nilai) {
  var teks = String(nilai || '').replace(/\s+/g, ' ').trim();
  return teks.length >= 40 ? 'kartu-soal-teks-panjang' : 'kartu-soal-teks-pendek';
}

function renderKartuSoalTable_(rows) {
  if (!rows.length) {
    var tugas = mapelTugasAkun_();
    var mapelAktif = '';
    try { mapelAktif = mapelDiujikan_(); } catch (abaikan) {}
    var pesan = 'Belum ada soal milik akun ini';
    if (tugas.length) pesan += ' untuk mapel tugas Anda (' + tugas.join(' | ') + ')';
    pesan += '. Tambahkan atau import soal di menu Kelola Soal';
    if (mapelAktif) pesan += ' — soal yang diimport masuk ke mapel aktif "' + mapelAktif + '"';
    pesan += '.';
    setTableMessage('kartuSoalTable', pesan, 'fa-inbox');
    return;
  }
  var html = '<table class="admin-table"><thead><tr><th>No</th><th>Butir Soal</th><th>Tipe</th>' +
    '<th>Kelas</th><th>Materi / Elemen</th><th>Indikator Soal</th><th>Level</th><th>Status</th><th>Aksi</th></tr></thead><tbody>';
  rows.forEach(function(row) {
    var teksPertanyaan = truncate(SRich.stripHtml(row.pertanyaan), 110);
    var teksMateri = row.ks_materi || '-';
    var teksIndikator = truncate(row.ks_indikator || '-', 110);
    html += '<tr><td><strong>' + escapeAdmin(row.ks_nomor_soal || ('#' + row.id_soal)) + '</strong></td>' +
      '<td><div class="cell-wrap kartu-soal-deskripsi ' + kelasRataTeksKartuSoal_(teksPertanyaan) + '">' + escapeAdmin(teksPertanyaan) + '</div></td>' +
      '<td>' + typeBadge(row.tipe) + '</td>' +
      '<td>' + escapeAdmin(row.ks_kelas || '-') + '</td>' +
      '<td><div class="cell-wrap kartu-soal-deskripsi ' + kelasRataTeksKartuSoal_(teksMateri) + '">' + escapeAdmin(teksMateri) + '</div></td>' +
      '<td><div class="cell-wrap kartu-soal-deskripsi ' + kelasRataTeksKartuSoal_(teksIndikator) + '">' + escapeAdmin(teksIndikator) + '</div></td>' +
      '<td>' + (row.ks_level_kognitif ? badge(row.ks_level_kognitif, 'blue') : badge('-', 'gray')) + '</td>' +
      '<td>' + (kartuSoalLengkap_(row) ? badge('Lengkap', 'green') : badge('Belum Lengkap', 'amber')) + '</td>' +
      '<td><div class="row-actions"><button class="mini-button edit" type="button" data-kartu-soal="' +
      escapeAdmin(row.id_soal) + '"><i class="fa-solid fa-pen"></i> Isi Kartu</button></div></td></tr>';
  });
  document.getElementById('kartuSoalTable').innerHTML = html + '</tbody></table>';
  document.querySelectorAll('[data-kartu-soal]').forEach(function(button) {
    button.addEventListener('click', function() { bukaKartuSoal_(this.dataset.kartuSoal); });
  });
}

/** Membuka modal kartu soal dengan tipe dan kunci jawaban terisi otomatis. */
function bukaKartuSoal_(id) {
  var row = KARTU_SOAL.data.filter(function(q) { return String(q.id_soal) === String(id); })[0];
  if (!row) {
    hasilGagal_('Soal Tidak Ditemukan', 'Data soal sudah berubah. Tekan Refresh lalu coba lagi.');
    return;
  }
  document.getElementById('ksIdSoal').value = row.id_soal;
  document.getElementById('ksRingkasSoal').textContent = '#' + row.id_soal + ' — ' + truncate(SRich.stripHtml(row.pertanyaan), 120);
  // REVISI 2026-09-26 (revisi 3): data lama yang berpoin/numbering dirapikan
  // saat modal dibuka agar tampil tertata dan tersimpan rapi saat disimpan.
  document.getElementById('ksCapaian').value = rapikanTeksBernomor_(row.ks_capaian || '');
  // REVISI 2026-09-26: kolom tujuan pembelajaran (aturan perapian sama).
  document.getElementById('ksTujuan').value = rapikanTeksBernomor_(row.ks_tujuan || '');
  document.getElementById('ksKelas').value = row.ks_kelas || '';
  // REVISI 2026-09-26: tampilkan mapel soal (dari data Kelola Soal) agar guru
  // tahu mapel butir ini. Kartu Soal hanya tampilan — mapel tidak diubah di sini.
  var mapelKartu = row.mapel;
  if (!mapelKartu) {
    var bankKartu = (ADMIN.questions || []).concat(DATA_MENTAH.soal || []).filter(function(q) {
      return String(q.id_soal) === String(row.id_soal);
    })[0];
    mapelKartu = (bankKartu && bankKartu.mapel) || (KARTU_SOAL.konteks && KARTU_SOAL.konteks.mapel) || '';
  }
  document.getElementById('ksMapel').value = mapelKartu || '-';
  document.getElementById('ksNomorSoal').value = row.ks_nomor_soal || '';
  document.getElementById('ksMateri').value = row.ks_materi || '';
  document.getElementById('ksKompetensi').value = rapikanTeksBernomor_(row.ks_kompetensi || '');
  document.getElementById('ksIndikator').value = rapikanTeksBernomor_(row.ks_indikator || '');
  document.getElementById('ksLevel').value = row.ks_level_kognitif || '';
  // Tipe soal dapat diubah dari kartu soal dan ikut memperbarui Kelola Soal.
  var kolomTipe = document.getElementById('ksTipe');
  kolomTipe.value = String(row.tipe || 'PG').toUpperCase();
  KARTU_SOAL.tipeAwal = kolomTipe.value;
  // REVISI 2026-09-26: nomor soal kosong terisi otomatis mengikuti penomoran
  // Bank Soal (mapel + kelas); nomor yang sudah diisi guru tidak diganggu.
  var kolomNomorKartu = document.getElementById('ksNomorSoal');
  if (kolomNomorKartu && !String(kolomNomorKartu.value || '').trim()) {
    var nomorOtomatis = nomorOtomatisKartuSoal_(row.id_soal);
    if (nomorOtomatis) kolomNomorKartu.value = nomorOtomatis;
  }
  document.getElementById('ksKunci').value = readableKey(row) || '(tanpa kunci baku)';
  document.getElementById('kartuSoalModal').classList.add('show');
}

function tutupKartuSoal_() {
  document.getElementById('kartuSoalModal').classList.remove('show');
}

/* ==================================================================
 * REVISI 2026-09-26 (revisi 3) — RAPIKAN TEMPELAN BERPOIN/NUMBERING
 * Textarea tidak mendukung indentasi menggantung, sehingga tempelan
 * berisi poin/numbering (•, 1., a., dst.) dari Word/PDF tampil berhamburan:
 * baris lanjutan menyamai tepi kiri dan struktur butir hilang.
 * Fungsi ini menormalkannya menjadi daftar bernomor "1. ..." — satu butir
 * satu baris, baris lanjutan suatu butir digabung ke butirnya — sehingga
 * setiap butir jelas mulai di baris baru saat dibaca maupun disimpan.
 * Teks tanpa poin/numbering (kurang dari 2 penanda) dibiarkan apa adanya.
 * ================================================================== */
var RAPIKAN_MARKER_AWAL_ = /^(?:[-•▪◦‣●○·*]\s+|\(\d{1,2}\)\s*|\d{1,2}[.)]\s*|\(\s*[a-zA-Z]\)\s*|[a-zA-Z][.)]\s+)/;

function rapikanTeksBernomor_(teks) {
  var s = String(teks === undefined || teks === null ? '' : teks)
    .replace(/\r\n?/g, '\n').replace(/\u00A0/g, ' ');
  var cacah = 0, barisDeteksi = s.split('\n');
  for (var i = 0; i < barisDeteksi.length; i++) {
    if (RAPIKAN_MARKER_AWAL_.test(barisDeteksi[i].replace(/^\s+/, ''))) cacah++;
  }
  if (cacah < 2) return s;                       // bukan daftar: biarkan apa adanya
  var items = [];
  s.split('\n').forEach(function(line) {
    var t = line.replace(/\s+/g, ' ').trim();
    if (!t) return;
    if (RAPIKAN_MARKER_AWAL_.test(t)) {
      items.push(t.replace(RAPIKAN_MARKER_AWAL_, '').trim());
    } else if (items.length) {
      items[items.length - 1] += ' ' + t;        // baris lanjutan -> gabung ke butir
    } else {
      items.push(t);                             // kalimat pembuka tanpa poin
    }
  });
  if (!items.length) return s;
  return items.map(function(item, i) { return (i + 1) + '. ' + item; }).join('\n');
}

/** Ikat perapian tempelan pada satu kolom deskripsi Kartu Soal. */
function ikatRapikanTempelanKartuSoal_(id) {
  var el = document.getElementById(id);
  if (!el || el.dataset.rapikanTempelan === '1') return;
  el.dataset.rapikanTempelan = '1';
  el.addEventListener('paste', function(e) {
    var teks = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (!teks) return;
    var rapi = rapikanTeksBernomor_(teks);
    if (rapi === teks) return;                   // bukan daftar: tempel normal
    e.preventDefault();
    var awal = el.selectionStart || 0, akhir = el.selectionEnd || 0;
    el.value = el.value.slice(0, awal) + rapi + el.value.slice(akhir);
    if (el.maxLength > 0 && el.value.length > el.maxLength) el.value = el.value.slice(0, el.maxLength);
    var posisi = Math.min(awal + rapi.length, el.value.length);
    try { el.setSelectionRange(posisi, posisi); } catch (galat) {}
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/* ==================================================================
 * REVISI 2026-09-26 (revisi 3b) — EDITOR DAFTAR KARTU SOAL
 * Textarea tidak bisa menampilkan indentasi menggantung (baris lanjutan
 * menjorok di kanan penanda), sehingga tempelan berpoin selalu tampak
 * berhamburan. Ketiga kolom deskripsi Kartu Soal (capaian, kompetensi,
 * indikator) kini memakai editor terstruktur contenteditable: butir
 * tampil sebagai daftar bernomor sungguhan (<ol>) — penanda di kiri,
 * baris lanjutan rapi menjorok, seperti daftar di dokumen.
 * Nilai tetap tersimpan/dibaca sebagai teks polos bernomor "1. ..."
 * (format database tidak berubah), melalui properti .value pada input
 * tersembunyi yang menggantikan id textarea lama.
 * ================================================================== */

/** Membagi teks menjadi struktur daftar: mode 'daftar' bila ≥2 baris bernomor. */
function uraiStrukturDaftar_(teks) {
  var rapi = rapikanTeksBernomor_(teks);
  var baris = rapi.split('\n').map(function(b) { return b.trim(); }).filter(Boolean);
  var bernomor = baris.filter(function(b) { return /^\d{1,2}\.\s/.test(b); });
  if (baris.length >= 2 && bernomor.length === baris.length) {
    return { mode: 'daftar', items: bernomor.map(function(b) { return b.replace(/^\d{1,2}\.\s/, ''); }) };
  }
  return { mode: 'teks', items: null, teks: rapi };
}

/** Merender nilai teks ke editor: <ol> untuk daftar, teks pre-wrap untuk biasa. */
function renderEditorDaftar_(div, teks) {
  var s = uraiStrukturDaftar_(teks);
  div.textContent = '';
  if (s.mode === 'daftar') {
    var ol = document.createElement('ol');
    s.items.forEach(function(item) {
      var li = document.createElement('li');
      li.textContent = item;
      ol.appendChild(li);
    });
    div.appendChild(ol);
  } else {
    div.textContent = s.teks;
  }
  aturPerataanEditor_(div);
}

/**
 * REVISI 2026-09-26 (revisi 3c): isi TANPA numbering diratakan kiri-kanan
 * (justify — baris terakhir tetap rata kiri); isi ber-numbering tampil sebagai
 * daftar dengan rata kiri agar penanda dan indentasinya konsisten.
 */
function aturPerataanEditor_(div) {
  // Metadata Kartu Soal selalu dimulai dari kiri, termasuk saat isi diawali
  // huruf Arab. Direction ltr mencegah browser menaruh run Arab di sisi kanan.
  div.style.direction = 'ltr';
  div.style.unicodeBidi = 'isolate';
  div.style.textAlign = 'left';
}

/** Membaca isi editor kembali menjadi teks polos bernomor. */
function serialisasiEditorDaftar_(div) {
  var ol = div.querySelector('ol');
  if (ol) {
    var items = [];
    div.querySelectorAll('ol > li').forEach(function(li) {
      var t = li.textContent.replace(/\s+/g, ' ').trim();
      if (t) items.push(t);
    });
    /* teks di luar daftar (sisa ketikan) tidak boleh hilang */
    div.childNodes.forEach(function(n) {
      if (n.nodeType === 1 && n.tagName === 'OL') return;
      var t = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) items.push(t);
    });
    return items.map(function(t, i) { return (i + 1) + '. ' + t; }).join('\n');
  }
  return String(div.innerText || '').replace(/\r/g, '').replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n').trimEnd();
}

function taruhKursorDiAkhir_(div) {
  try {
    var sel = window.getSelection();
    var r = document.createRange();
    r.selectNodeContents(div);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
  } catch (galat) {}
}

/**
 * Mengganti textarea `id` dengan editor daftar. Id pindah ke input tersembunyi
 * agar seluruh kode lama (nilaiInput_/el.value = ...) bekerja tanpa diubah;
 * properti .value input langsung merender/membaca editor.
 */
function pasangEditorDaftar_(id) {
  var textarea = document.getElementById(id);
  if (!textarea || textarea.tagName !== 'TEXTAREA') return;   // sudah terpasang
  var maks = textarea.maxLength > 0 ? textarea.maxLength : 0;
  var placeholder = textarea.getAttribute('placeholder') || '';

  var hidden = document.createElement('input');
  hidden.type = 'hidden';
  hidden.id = id;
  hidden.dataset.editorDaftar = '1';

  var div = document.createElement('div');
  div.id = id + '_Editor';
  div.className = textarea.className + ' ks-editor-daftar';
  div.contentEditable = 'true';
  div.setAttribute('role', 'textbox');
  div.setAttribute('aria-multiline', 'true');
  div.setAttribute('aria-label', placeholder || id);
  if (placeholder) div.dataset.placeholder = placeholder;

  textarea.parentNode.insertBefore(hidden, textarea);
  textarea.parentNode.insertBefore(div, textarea);
  textarea.parentNode.removeChild(textarea);

  var _nilai = '';
  Object.defineProperty(hidden, 'value', {
    configurable: true,
    get: function() { return _nilai; },
    set: function(v) {
      var s = String(v === undefined || v === null ? '' : v);
      if (maks > 0 && s.length > maks) s = s.slice(0, maks);
      _nilai = s;
      renderEditorDaftar_(div, s);
    }
  });

  div.addEventListener('input', function() {
    var s = serialisasiEditorDaftar_(div);
    if (maks > 0 && s.length > maks) {
      s = s.slice(0, maks);
      renderEditorDaftar_(div, s);
      taruhKursorDiAkhir_(div);
    }
    _nilai = s;
    aturPerataanEditor_(div);
  });

  div.addEventListener('paste', function(e) {
    var teks = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (!teks) return;
    e.preventDefault();
    var rapi = rapikanTeksBernomor_(teks);
    var tersisip = false;
    try { tersisip = document.execCommand('insertText', false, rapi); } catch (galat) { tersisip = false; }
    if (!tersisip) {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && div.contains(sel.anchorNode)) {
        var r = sel.getRangeAt(0);
        r.deleteContents();
        r.insertNode(document.createTextNode(rapi));
        r.collapse(false);
      } else {
        div.appendChild(document.createTextNode(rapi));
      }
    }
    var nilai = serialisasiEditorDaftar_(div);
    if (maks > 0 && nilai.length > maks) nilai = nilai.slice(0, maks);
    _nilai = nilai;
    renderEditorDaftar_(div, nilai);
    taruhKursorDiAkhir_(div);
  });

  return div;
}

/** Bersihkan isi editor hanya setelah server berhasil menyimpan. */
function bersihkanKartuSoalForm_() {
  var form = document.getElementById('kartuSoalForm');
  if (form && form.reset) form.reset();
  // Input tersembunyi milik editor daftar tidak direset form.reset(),
  // jadi ketiga kolom deskripsi dibersihkan eksplisit (otomatis merender).
  ['ksCapaian', 'ksKompetensi', 'ksIndikator'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.value = '';
  });
  var id = document.getElementById('ksIdSoal');
  if (id) id.value = '';
  var ringkas = document.getElementById('ksRingkasSoal');
  if (ringkas) ringkas.textContent = '-';
  KARTU_SOAL.tipeAwal = '';
}

/* ==================================================================
 * NORMALISASI KUNCI JAWABAN (REVISI 2026-09-26)
 *
 * Soal buatan revisi lama menyimpan kunci jawaban dalam format yang
 * beragam (JSON object {"1":"Informasi Penting"}, JSON array, pemisah
 * " / ", "AC" tanpa koma, nomor opsi "1,3", dst). Validator server
 * (RPC api) hanya menerima format baku keluaran editor terbaru:
 *   PG          : satu huruf opsi, contoh: A
 *   PGK_MCMA    : huruf opsi dipisah koma, contoh: A,C
 *   PGK         : nama kategori tiap pernyataan dipisah koma (urut baris)
 *   MENJODOHKAN : baris "1. pernyataan = pasangan" (atau kosong)
 *   ISIAN/URAIAN: teks bebas
 * Fungsi di bawah mengubah semua format lama menjadi format baku
 * sebelum dikirim, sehingga simpan Kartu Soal / Kelola Soal tidak
 * lagi ditolak dengan pesan "Kunci PGK ... tidak cocok" atau
 * "Kunci PGK MCMA minimal satu opsi".
 * ================================================================== */
var SIADO_HURUF_OPSI_ = 'ABCDEFGH';

/** Nilai mentah kunci: JSON object/array diurai, teks dipangkas. */
function nilaiKunciMentah_(nilai) {
  if (nilai === undefined || nilai === null) return '';
  if (typeof nilai === 'object') return nilai;
  var teks = String(nilai).trim();
  if (!teks || teks === '-' || teks === '(tanpa kunci baku)') return '';
  return tryJson(teks, teks);
}

/** Benar bila nilai pada kunci berbentuk objek dianggap "terpilih". */
function kunciObjekTerpilih_(nilai) {
  if (nilai === true || nilai === 1) return true;
  if (nilai === false || nilai === 0 || nilai === null || nilai === undefined) return false;
  var teks = String(nilai).trim().toLowerCase();
  return teks !== '' && teks !== 'false' && teks !== '0' && teks !== 'tidak' && teks !== 'no';
}

/**
 * Mengurai kunci PG / PGK MCMA dari semua format lama menjadi daftar
 * huruf opsi unik berurutan A..H. Mengembalikan [] bila tidak ada
 * huruf sah yang dapat diambil.
 * Didukung: "A", "a", "A.", "(A)", "A,C", "A; C", "A|C", "AC", "A C",
 * "1,3" (nomor opsi), ["A","C"], 1, {"A":true}, {"idOpsi":1}, "Jawaban: A".
 */
function hurufKunciPilihan_(kunci, opsi) {
  var jumlahOpsi = (Array.isArray(opsi) && opsi.length) ? Math.min(8, opsi.length) : 8;
  var hasil = [];
  var dorongHuruf = function(huruf) {
    if (/^[A-H]$/.test(huruf) && hasil.indexOf(huruf) === -1 &&
        SIADO_HURUF_OPSI_.indexOf(huruf) < jumlahOpsi &&
        hasil.length < jumlahOpsi) hasil.push(huruf);
  };
  var prosesToken = function(token) {
    var t = String(token === undefined || token === null ? '' : token).trim()
      .replace(/^\(+|\)+$/g, '')
      .replace(/^([A-Ha-h])[.)\-:]$/, '$1')
      .replace(/^(kunci|jawaban|no\.?|nomor)\s*[:.]?$/i, '');
    if (!t) return;
    if (/^\d{1,2}$/.test(t)) {
      var indeks = parseInt(t, 10);
      if (indeks >= 1 && indeks <= jumlahOpsi) dorongHuruf(SIADO_HURUF_OPSI_.charAt(indeks - 1));
      return;
    }
    var atas = t.toUpperCase().replace(/[^A-Z]/g, '');
    if (/^[A-H]{2,}$/.test(atas)) {           /* contoh: "AC" -> A,C */
      atas.split('').forEach(dorongHuruf);
      return;
    }
    if (/^[A-H]$/.test(atas)) { dorongHuruf(atas); return; }
    /* Teks berisi kata: ambil huruf A-H yang berdiri sendiri, mis. "Jawaban: A". */
    var sisa = t.toUpperCase().replace(/KUNCI|JAWABAN/g, ' ');
    var cocok = sisa.match(/(?:^|[^A-H])([A-H])(?=[^A-H]|$)/g);
    if (cocok) cocok.forEach(function(x) { dorongHuruf(x.replace(/[^A-H]/g, '')); });
  };
  var nilai = nilaiKunciMentah_(kunci);
  if (Array.isArray(nilai)) {
    nilai.forEach(function(item) {
      if (item && typeof item === 'object') return;
      prosesToken(item);
    });
  } else if (nilai && typeof nilai === 'object') {
    /* Format objek: {A:true,C:true} / {"1":"x"} / {idOpsi:true}. */
    var petaOpsi = {};
    if (Array.isArray(opsi)) opsi.forEach(function(op, i) {
      if (op && op.id !== undefined && op.id !== null) petaOpsi[String(op.id)] = i;
    });
    Object.keys(nilai).forEach(function(k) {
      if (!kunciObjekTerpilih_(nilai[k])) return;
      if (/^[A-Ha-h]$/.test(k)) { dorongHuruf(k.toUpperCase()); return; }
      if (/^\d{1,2}$/.test(k)) {
        var indeks = parseInt(k, 10);
        if (indeks >= 1 && indeks <= jumlahOpsi) dorongHuruf(SIADO_HURUF_OPSI_.charAt(indeks - 1));
        return;
      }
      if (petaOpsi[k] !== undefined) dorongHuruf(SIADO_HURUF_OPSI_.charAt(petaOpsi[k]));
    });
  } else if (typeof nilai === 'string' && nilai) {
    nilai.split(/[,;|\/]/).forEach(prosesToken);
  } else if (nilai !== '') {
    /* Mis. angka murni hasil JSON.parse("2"). */
    prosesToken(nilai);
  }
  return hasil.sort();
}

/**
 * REVISI 2026-09-26 (revisi 3d): bentuk baku pembanding kategori — menghapus
 * karakter tak terlihat (zero-width, soft hyphen), menyamakan spasi unicode
 * (NBSP dari tempelan Word/PDF), kurung & tanda kutip fullwidth, lalu memadatkan
 * spasi ganda. Nilai yang TAMPAK sama tetapi berbeda karakter tersembunyi
 * tetap dapat dicocokkan.
 */
function teksKategoriBaku_(nilai) {
  return String(nilai === undefined || nilai === null ? '' : nilai)
    .replace(/[\u200B\u200C\u200D\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/\uFF08/g, '(').replace(/\uFF09/g, ')')
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pencocokan nama kategori toleran huruf besar/kecil dan spasi ganda. */
function cocokKategori_(nilai, daftarKategori) {
  if (!daftarKategori || !daftarKategori.length) {
    var vLangsung = teksKategoriBaku_(nilai);
    return vLangsung || null;
  }
  var v = teksKategoriBaku_(nilai);
  if (!v) return null;
  var i;
  for (i = 0; i < daftarKategori.length; i++) {
    if (teksKategoriBaku_(daftarKategori[i]) === v) return daftarKategori[i];
  }
  var low = v.toLowerCase();
  for (i = 0; i < daftarKategori.length; i++) {
    if (teksKategoriBaku_(daftarKategori[i]).toLowerCase() === low) return daftarKategori[i];
  }
  /* Pamungkas: bandingkan tanpa spasi sama sekali (menangkap beda spasi apa pun). */
  var padat = low.replace(/ /g, '');
  for (i = 0; i < daftarKategori.length; i++) {
    if (teksKategoriBaku_(daftarKategori[i]).toLowerCase().replace(/ /g, '') === padat) {
      return daftarKategori[i];
    }
  }
  return null;
}

/**
 * Menormalkan kunci PGK Kategori menjadi "Kategori1,Kategori2,..." sesuai
 * urutan pernyataan. Mendukung format lama: JSON array, JSON object
 * {"1":"Kategori"} / {idOpsi:"Kategori"}, pemisah " / ", dan CSV.
 * daftarKategori berasal dari penanda pada pertanyaan; bila kosong, nilai
 * kunci dikembalikan apa adanya (tanpa pembatasan daftar kategori).
 */
function normalisasiKunciPgk_(kunci, opsi, daftarKategori) {
  var daftar = Array.isArray(opsi) ? opsi : [];
  var jumlah = daftar.length;
  var nilai = nilaiKunciMentah_(kunci);
  var perBaris = null;

  if (Array.isArray(nilai)) {
    perBaris = nilai.map(function(v) { return v === undefined || v === null ? '' : String(v); });
  } else if (nilai && typeof nilai === 'object') {
    perBaris = [];
    /* Kunci objek bisa berbasis nomor 1 ({"1": ...}), nomor 0 ({"0": ...}),
       atau id opsi. Deteksi dasar penomoran lebih dulu agar {"1": ...} pada
       soal 3 pernyataan tidak salah geser baris. */
    var dasar = 1;
    if (Object.prototype.hasOwnProperty.call(nilai, '0')) dasar = 0;
    for (var i = 0; i < jumlah; i++) {
      var op = daftar[i] || {};
      var calon = [
        (op.id !== undefined && op.id !== null) ? String(op.id) : null,
        String(i + dasar)
      ];
      var isi = '';
      for (var c = 0; c < calon.length; c++) {
        var k = calon[c];
        if (k !== null && Object.prototype.hasOwnProperty.call(nilai, k) &&
            nilai[k] !== null && nilai[k] !== undefined &&
            String(nilai[k]).trim() !== '') {
          isi = String(nilai[k]).trim();
          break;
        }
      }
      perBaris.push(isi);
    }
  } else if (typeof nilai === 'string' && nilai) {
    perBaris = (nilai.indexOf(',') === -1 && nilai.indexOf(' / ') !== -1)
      ? nilai.split(' / ')
      : nilai.split(',');
  }

  /* Tanpa data opsi: kirim kembali bila kunci sudah tampak baku; selain itu
     minta pengguna memuat ulang data agar pernyataan ikut tersedia. */
  if (!jumlah) {
    if (Array.isArray(perBaris)) {
      var bersih = perBaris.map(function(v) { return String(v || '').trim(); }).filter(Boolean);
      var cocokSemua = bersih.length && bersih.every(function(v) {
        return cocokKategori_(v, daftarKategori) !== null;
      });
      if (cocokSemua) return { kunci: bersih.join(','), error: '' };
    }
    return { kunci: '', error: 'Data pernyataan soal PGK belum termuat. Tekan Refresh pada panel, buka kembali Kartu Soal, lalu simpan lagi. Jika tetap muncul, buka Kelola Soal → Edit soal ini lalu simpan ulang soalnya.' };
  }

  if (perBaris === null) perBaris = [];
  var hasil = [];
  for (var b = 0; b < jumlah; b++) {
    var mentah = String(perBaris[b] === undefined || perBaris[b] === null ? '' : perBaris[b]).trim();
    if (!mentah) {
      return { kunci: '', error: 'Kunci kategori pernyataan nomor ' + (b + 1) +
        ' belum ada pada data soal lama. Buka menu Kelola Soal → Edit soal ini, pilih kunci kategori untuk setiap pernyataan, simpan, lalu ulangi simpan Kartu Soal.' };
    }
    var cocok = cocokKategori_(mentah, daftarKategori);
    if (cocok === null) {
      return { kunci: '', error: 'Kunci PGK pernyataan nomor ' + (b + 1) + ' ("' + mentah +
        '") tidak cocok' + (daftarKategori && daftarKategori.length
          ? ' dengan daftar kategori soal ini: ' + daftarKategori.join(', ') : '') +
        '. Perbaiki kunci kategori melalui menu Kelola Soal → Edit soal ini, lalu ulangi simpan Kartu Soal.' };
    }
    hasil.push(cocok);
  }
  return { kunci: hasil.join(','), error: '' };
}

/**
 * Menormalkan kunci MENJODOHKAN. Format lama berupa JSON {idOpsi: pasangan}
 * atau [pasangan] diubah menjadi baris "1. pernyataan = pasangan" seperti
 * keluaran editor terbaru; kunci teks dikirim apa adanya.
 */
function normalisasiKunciMenjodohkan_(kunci, opsi) {
  var nilai = nilaiKunciMentah_(kunci);
  if (Array.isArray(nilai) || (nilai && typeof nilai === 'object')) {
    var daftar = Array.isArray(opsi) ? opsi : [];
    if (!daftar.length) {
      var sisa = Object.keys(nilai).map(function(k) { return k + ' = ' + String(nilai[k]); });
      return { kunci: sisa.join('\n'), error: '' };
    }
    var baris = daftar.map(function(op, i) {
      op = op || {};
      var pasangan = '';
      if (Array.isArray(nilai)) {
        if (nilai[i] !== undefined && nilai[i] !== null) pasangan = String(nilai[i]).trim();
      } else {
        [(op.id !== undefined && op.id !== null) ? String(op.id) : null, String(i), String(i + 1)]
          .forEach(function(k) {
            if (pasangan || k === null || !Object.prototype.hasOwnProperty.call(nilai, k)) return;
            var v = nilai[k];
            if (v !== null && v !== undefined && String(v).trim() !== '') pasangan = String(v).trim();
          });
      }
      if (!pasangan && op.pasangan) pasangan = SRich.stripHtml(op.pasangan).trim();
      return (i + 1) + '. ' + SRich.stripHtml(op.text || '').trim() + ' = ' + pasangan;
    });
    return { kunci: baris.join('\n'), error: '' };
  }
  return { kunci: String(kunci === undefined || kunci === null ? '' : kunci), error: '' };
}

/**
 * Menormalkan kunci jawaban sesuai tipe soal tujuan. Mengembalikan
 * { kunci: string, error: string }. error tidak kosong berarti data lama
 * tidak dapat dikonversi otomatis dan perlu diperbaiki lewat Kelola Soal.
 */
function normalisasiKunciSoal_(tipe, kunci, opsi, pertanyaan) {
  var t = String(tipe || '').toUpperCase();
  var daftarOpsi = Array.isArray(opsi) ? opsi : [];
  if (t === 'PG' || t === 'PGK_MCMA') {
    var huruf = hurufKunciPilihan_(kunci, daftarOpsi);
    if (!huruf.length) {
      return { kunci: '', error: 'Kunci jawaban ' + (t === 'PG' ? 'PG' : 'PGK MCMA') +
        ' soal ini kosong atau berformat yang tidak dikenali. Buka menu Kelola Soal → Edit soal ini, isi kunci ' +
        (t === 'PG' ? 'dengan satu huruf opsi (contoh: A).' : 'dengan huruf opsi dipisah koma (contoh: A,C).') +
        ' Simpan soalnya, lalu ulangi simpan Kartu Soal.' };
    }
    if (t === 'PG' && huruf.length > 1) {
      return { kunci: '', error: 'Soal ini memiliki beberapa kunci (' + huruf.join(',') +
        ') sehingga tidak bisa diubah otomatis ke tipe PG yang hanya boleh satu kunci. Tentukan satu kunci melalui menu Kelola Soal → Edit soal ini, simpan, lalu ulangi simpan Kartu Soal.' };
    }
    return { kunci: t === 'PG' ? huruf[0] : huruf.join(','), error: '' };
  }
  if (t === 'PGK') {
    /* Kategori resmi diambil dari penanda pada pertanyaan; bila penanda
       tidak ada (soal sangat lama), nilai kunci dikirim tanpa pembatasan
       dan validator server yang memutuskan. */
    var pakaiKategori = /data-siado-pgk-kategori="/i.test(String(pertanyaan || ''));
    var infoKat = SRich.pgkCategories({ pertanyaan: pertanyaan || '', kunci_jawaban: kunci });
    var daftarKat = pakaiKategori && infoKat && Array.isArray(infoKat.kategori) ? infoKat.kategori : [];
    return normalisasiKunciPgk_(kunci, daftarOpsi, daftarKat);
  }
  if (t === 'MENJODOHKAN') return normalisasiKunciMenjodohkan_(kunci, daftarOpsi);
  var teks = (kunci === undefined || kunci === null || typeof kunci === 'object') ? '' : String(kunci);
  return { kunci: teks, error: '' };
}

async function simpanKartuSoal_(event) {
  if (event && event.preventDefault) event.preventDefault();
  if (ADMIN.operationBusy.kartuSoal) return;
  var id = document.getElementById('ksIdSoal').value;
  // API simpanKartuSoal memakai validator soal umum yang juga mewajibkan
  // field `pertanyaan`. Ambil pertanyaan asli dari bank soal, jangan kirim
  // payload metadata saja (yang akan dianggap sebagai pertanyaan kosong).
  var soalKartu = (KARTU_SOAL.data || []).filter(function(q) {
    return String(q.id_soal) === String(id);
  })[0];
  if (!soalKartu) {
    await hasilInfo_('Butir Soal Tidak Ditemukan',
      'Data soal sudah berubah. Tekan Refresh, lalu buka kembali Kartu Soal.');
    return;
  }
  // Kartu Soal dan bank soal bisa mengembalikan kolom yang berbeda. Gabungkan
  // agar opsi/kunci lama tersedia untuk validator server saat diperlukan.
  var soalBank = (ADMIN.questions || []).concat(DATA_MENTAH.soal || []).filter(function(q) {
    return String(q.id_soal) === String(id);
  })[0] || null;
  var soalAsal = Object.assign({}, soalBank || {}, soalKartu);
  [
    'opsi', 'kunci_jawaban', 'poin', 'mapel', 'tingkat', 'aktif',
    'stimulus_deskripsi', 'stimulus_gambar', 'stimulus_alt',
    'stimulus_video', 'stimulus_video_alt'
  ].forEach(function(kolom) {
    if ((soalAsal[kolom] === undefined || soalAsal[kolom] === null) && soalBank && soalBank[kolom] !== undefined) {
      soalAsal[kolom] = soalBank[kolom];
    }
  });
  var pertanyaanAsal = String(soalAsal.pertanyaan || '');
  if (!pertanyaanAsal.trim()) {
    await hasilInfo_('Pertanyaan Soal Kosong',
      'Pertanyaan pada bank soal ini kosong. Perbaiki dahulu melalui menu Kelola Soal, lalu simpan Kartu Soal kembali.');
    return;
  }
  var tipeDipilih = String(nilaiInput_('ksTipe') || 'PG').toUpperCase();
  var tipeAwal = String(KARTU_SOAL.tipeAwal || '').toUpperCase();
  var tipeBerubah = tipeDipilih !== tipeAwal;
  var opsiAsal = Array.isArray(soalAsal.opsi) ? soalAsal.opsi : null;
  if (!opsiAsal && typeof soalAsal.opsi === 'string') {
    var opsiTerurai = tryJson(soalAsal.opsi, null);
    if (Array.isArray(opsiTerurai)) opsiAsal = opsiTerurai;
  }
  var muatan = {
    id_soal: id,
    pertanyaan: pertanyaanAsal,
    tipe: tipeDipilih,
    ks_capaian: nilaiInput_('ksCapaian').trim(),
    ks_tujuan: nilaiInput_('ksTujuan').trim(),
    ks_kelas: nilaiInput_('ksKelas').trim(),
    ks_nomor_soal: nilaiInput_('ksNomorSoal').trim(),
    ks_materi: nilaiInput_('ksMateri').trim(),
    ks_kompetensi: nilaiInput_('ksKompetensi').trim(),
    ks_indikator: nilaiInput_('ksIndikator').trim(),
    ks_level_kognitif: nilaiInput_('ksLevel')
  };
  // Bila server memvalidasi ulang soal, teruskan data soal yang sudah ada agar
  // opsi/kunci tidak dianggap kosong saat hanya menyimpan metadata kartu.
  if (Array.isArray(opsiAsal)) muatan.opsi = opsiAsal;
  [
    'poin', 'kunci_jawaban', 'mapel', 'tingkat', 'aktif',
    'stimulus_deskripsi', 'stimulus_gambar', 'stimulus_alt',
    'stimulus_video', 'stimulus_video_alt'
  ].forEach(function(kolom) {
    if (Object.prototype.hasOwnProperty.call(soalAsal, kolom) && soalAsal[kolom] !== undefined) {
      muatan[kolom] = soalAsal[kolom];
    }
  });
  if (!muatan.ks_materi) {
    await hasilInfo_('Materi Belum Diisi', 'Kolom materi atau elemen wajib diisi agar kartu soal dapat dibaca.');
    return;
  }
  if (!muatan.ks_indikator) {
    await hasilInfo_('Indikator Belum Diisi', 'Indikator soal wajib diisi karena menjadi acuan penulisan butir soal.');
    return;
  }

  // Validasi awal agar server tidak menerima soal PG tanpa jumlah opsi yang sah.
  if (tipeDipilih === 'PG' && tipeBerubah) {
    if (!Array.isArray(opsiAsal)) {
      await hasilInfo_('Opsi PG Belum Termuat',
        'Data opsi soal belum termuat. Refresh Kartu Soal, lalu coba lagi. Jika tetap muncul, lengkapi opsi melalui menu Kelola Soal.');
      return;
    }
    if (opsiAsal.length < 2 || opsiAsal.length > 8) {
      await hasilInfo_('Jumlah Opsi PG Tidak Sesuai',
        'Tipe PG harus memiliki minimal 2 opsi. Lengkapi opsi di menu Kelola Soal, simpan soal, lalu ubah tipe di Kartu Soal kembali.');
      return;
    }
  }

  // REVISI 2026-09-26: kunci jawaban warisan revisi lama (JSON {"1": "..."},
  // JSON array, " / ", "AC", "1,3", dll.) dinormalkan lebih dulu ke format
  // baku sesuai tipe tujuan agar validator server tidak menolak simpanan.
  // Bila kunci tidak dapat dikonversi otomatis (mis. kunci MCMA memang
  // kosong), tampilkan petunjuk perbaikan tanpa mengirim ke server.
  var normalKunci = normalisasiKunciSoal_(tipeDipilih, muatan.kunci_jawaban, opsiAsal, pertanyaanAsal);
  if (normalKunci.error) {
    await hasilInfo_(tipeBerubah ? 'Kunci Belum Sesuai Tipe Baru' : 'Kunci Soal Perlu Diperbaiki',
      normalKunci.error);
    return;
  }
  // Kunci kosong pada soal yang memang belum punya kolom kunci tidak perlu
  // ikut dikirim agar payload tetap sama seperti sebelumnya.
  if (normalKunci.kunci !== '' ||
      Object.prototype.hasOwnProperty.call(soalAsal || {}, 'kunci_jawaban')) {
    muatan.kunci_jawaban = normalKunci.kunci;
  }

  // API server mewajibkan tipe soal pada setiap permintaan simpan. Konfirmasi
  // tambahan hanya ditampilkan bila pengguna benar-benar mengubah tipenya.
  if (tipeBerubah) {
    var lanjut = await konfirmasi_(
      'Tipe soal #' + id + ' akan diubah dari ' + labelTipeSoalResmi_(tipeAwal) +
      ' menjadi ' + labelTipeSoalResmi_(tipeDipilih) + '. Perubahan ini otomatis berlaku juga pada menu Kelola Soal ' +
      'dan hanya berhasil bila opsi serta kunci jawaban yang ada masih sesuai dengan tipe baru.',
      { judul: 'Ubah Tipe Soal?', nada: 'warn', teksOk: 'Ya, Ubah Tipe' });
    if (!lanjut) return;
  }

  ADMIN.operationBusy.kartuSoal = true;
  setFormBusy('kartuSoalForm', true);
  try {
    var result = await apiWajib_('simpanKartuSoal', muatan);
    bersihkanKartuSoalForm_();
    tutupKartuSoal_();
    // Kelola Soal ikut disegarkan agar tipe barunya langsung terlihat.
    await segarkanSenyap_([loadKartuSoal, loadQuestions]);
    await hasilSukses_('Kartu Soal Tersimpan', result.message || 'Kartu soal berhasil disimpan.', [
      { label: 'Butir soal', nilai: '#' + id },
      { label: 'Kelas', nilai: muatan.ks_kelas || 'Belum diisi' },
      { label: 'Tipe soal', nilai: labelTipeSoalResmi_(result.tipe || tipeDipilih || tipeAwal) +
        (result.tipeBerubah ? ' (diperbarui juga di Kelola Soal)' : '') },
      { label: 'Level kognitif', nilai: muatan.ks_level_kognitif || 'Belum ditentukan' }
    ]);
  } catch (error) {
    var pesanSimpan = error.message || 'Kartu soal gagal disimpan.';
    if (/PG harus memiliki (?:2 sampai 8|minimal 2) opsi/i.test(pesanSimpan)) {
      pesanSimpan = 'Soal PG wajib memiliki minimal 2 opsi. Lengkapi opsi di menu Kelola Soal, simpan soal, lalu coba simpan Kartu Soal kembali.';
    } else if (/tipe soal tidak valid/i.test(pesanSimpan)) {
      pesanSimpan = 'Tipe soal tidak valid. Pilih ulang salah satu tipe pada Kartu Soal. Jika tetap gagal, muat ulang panel agar daftar tipe terbaru diterapkan.';
    } else if (/kunci pgk|kunci pg|minimal satu opsi|tidak cocok/i.test(pesanSimpan)) {
      pesanSimpan = 'Server menolak kunci jawaban soal ini karena masih berformat lama. Buka menu Kelola Soal → Edit soal ini, periksa kolom kunci jawaban — PGK: nama kategori tiap pernyataan dipisah koma; PGK MCMA: huruf opsi dipisah koma (mis. A,C); PG: satu huruf — lalu simpan dan ulangi simpan Kartu Soal.';
    }
    await hasilGagal_('Kartu Soal Gagal Disimpan', pesanSimpan);
  } finally {
    ADMIN.operationBusy.kartuSoal = false;
    setFormBusy('kartuSoalForm', false);
  }
}


/* ==================================================================
 * IMPORT KARTU SOAL VIA TEMPLATE EXCEL (REVISI 2026-09-26)
 * Guru mengunduh template yang SUDAH TERISI data bank soal (id, tipe,
 * mapel, kelas, pertanyaan, dan nilai kartu yang ada), melengkapinya
 * di Excel, lalu mengimpor kembali — setiap baris dipetakan ke butir
 * soal lewat id_soal dan disimpan lewat action simpanKartuSoal yang
 * sama dengan modal, termasuk normalisasi kunci & level kognitif.
 * ================================================================== */
var KARTU_TEMPLATE_HEADERS_ = ['id_soal', 'nomor_bank', 'tipe', 'mapel', 'kelas',
  'pertanyaan_ringkas', 'nomor_kartu', 'capaian_pembelajaran', 'tujuan_pembelajaran',
  'materi_elemen', 'kompetensi', 'indikator_soal', 'level_kognitif'];

/** Keterangan pengganti isi kartu pada template: guru MENIMPA teks ini dengan isi sebenarnya.
 * Sengaja TIDAK memuat kode C1..C6 agar tidak salah terbaca sebagai level kognitif. */
var KARTU_PLACEHOLDER_ = {
  nomor_kartu: '(isi nomor kartu di sini — kosongkan bila ingin otomatis)',
  capaian_pembelajaran: '(isi capaian pembelajaran di sini)',
  tujuan_pembelajaran: '(isi tujuan pembelajaran di sini)',
  materi_elemen: '(isi materi/elemen di sini)',
  kompetensi: '(isi kompetensi di sini)',
  indikator_soal: '(isi indikator soal di sini)',
  level_kognitif: '(isi level kognitif di sini)'
};

/** Benar bila nilai sel masih teks keterangan template (atau kosong) — dianggap belum diisi guru. */
function adalahPlaceholderKartu_(nilai) {
  var s = String(nilai === undefined || nilai === null ? '' : nilai).replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s) return true;
  if (s.charAt(0) !== '(') return false;
  if (/^\(isi /.test(s) || /^\(kosongkan /.test(s)) return true;
  return Object.keys(KARTU_PLACEHOLDER_).some(function(k) {
    return KARTU_PLACEHOLDER_[k].replace(/\s+/g, ' ').trim().toLowerCase() === s;
  });
}

/** Gabungan data kartu + bank soal untuk satu id (kartu lebih dulu). */
function sumberKartuGabungan_() {
  var peta = {};
  (ADMIN.questions || []).concat(DATA_MENTAH.soal || []).forEach(function(q) {
    if (q && q.id_soal !== undefined) peta[String(q.id_soal)] = Object.assign({}, peta[String(q.id_soal)] || {}, q);
  });
  (KARTU_SOAL.data || []).forEach(function(q) {
    if (q && q.id_soal !== undefined) peta[String(q.id_soal)] = Object.assign({}, peta[String(q.id_soal)] || {}, q);
  });
  return Object.keys(peta).map(function(k) { return peta[k]; });
}

/** Kunci kolom toleran: huruf kecil, spasi/garis jadi garis bawah. */
function kunciKolomKartu_(nama) {
  return String(nama || '').trim().toLowerCase().replace(/[\s\-./]+/g, '_').replace(/_+/g, '_');
}

/** Menormalkan teks level kognitif dari Excel menjadi nilai resmi. */
function normalisasiLevelKognitifTeks_(teks) {
  var s = String(teks === undefined || teks === null ? '' : teks).trim();
  if (!s) return '';
  var kode = /C[1-6]/i.exec(s);
  if (kode) return kode[0].toUpperCase();
  var low = s.toLowerCase();
  var solo = { 'prastruktural': 'Prastruktural', 'unistruktural': 'Unistruktural',
    'multistruktural': 'Multistruktural', 'relasional': 'Relasional',
    'abstrak diperluas': 'Abstrak Diperluas' };
  return solo[low] || '';
}

/** Membaca baris Excel/CSV menjadi array array (baris pertama = header). */
async function barisDariBerkasKartu_(file) {
  var nama = String(file.name || '');
  if (/\.csv$/i.test(nama)) return parseCsv_(await bacaFileTeks_(file));
  if (!window.XLSX || !window.XLSX.read || !window.XLSX.utils) {
    throw new Error('Pustaka pembaca Excel belum termuat. Muat ulang halaman panel, lalu coba lagi.');
  }
  var buffer = await bacaFileBinar_(file);
  var buku = window.XLSX.read(buffer, { type: 'array' });
  var namaSheet = buku.SheetNames.filter(function(n) { return /kartu/i.test(n); })[0] || buku.SheetNames[0];
  if (!namaSheet || !buku.Sheets[namaSheet]) throw new Error('Berkas Excel tidak berisi sheet apa pun.');
  return window.XLSX.utils.sheet_to_json(buku.Sheets[namaSheet], { header: 1, defval: '' });
}

/**
 * Menyusun rencana import: { entri: [...], dilewati: [...] }.
 * Setiap entri berisi { baris, id, muatan } — muatan siap dikirim ke
 * action simpanKartuSoal. Baris tanpa perubahan / id tak dikenal dilewati.
 */
function susunRencanaImportKartu_(rows) {
  var hasil = { entri: [], dilewati: [] };
  if (!rows || rows.length < 2) {
    hasil.dilewati.push('Berkas tidak berisi baris data.');
    return hasil;
  }
  var header = (rows[0] || []).map(kunciKolomKartu_);
  var indeksId = header.indexOf('id_soal');
  if (indeksId === -1) indeksId = header.indexOf('id');
  if (indeksId === -1) {
    hasil.dilewati.push('Kolom id_soal tidak ditemukan pada baris pertama berkas.');
    return hasil;
  }
  function ambil(obj, nama) { return String(obj[nama] === undefined || obj[nama] === null ? '' : obj[nama]).trim(); }

  var daftarSoal = sumberKartuGabungan_();
  var petaSoal = {};
  daftarSoal.forEach(function(q) { petaSoal[String(q.id_soal)] = q; });

  for (var i = 1; i < rows.length; i++) {
    var baris = rows[i] || [];
    if (!baris.length || baris.every(function(c) { return String(c).trim() === ''; })) continue;
    var obj = {};
    header.forEach(function(k, idx) { if (k) obj[k] = baris[idx]; });
    var id = ambil(obj, 'id_soal') || ambil(obj, 'id');
    if (!id) { hasil.dilewati.push('Baris ' + (i + 1) + ': id_soal kosong — dilewati.'); continue; }
    var soal = petaSoal[id];
    if (!soal) { hasil.dilewati.push('Baris ' + (i + 1) + ': id #' + id + ' tidak ada pada bank soal — dilewati.'); continue; }

    var nilai = {
      nomor: ambil(obj, 'nomor_kartu') || ambil(obj, 'nomor'),
      capaian: ambil(obj, 'capaian_pembelajaran') || ambil(obj, 'capaian'),
      tujuan: ambil(obj, 'tujuan_pembelajaran') || ambil(obj, 'tujuan'),
      materi: ambil(obj, 'materi_elemen') || ambil(obj, 'materi'),
      kompetensi: ambil(obj, 'kompetensi'),
      indikator: ambil(obj, 'indikator_soal') || ambil(obj, 'indikator'),
      level: ambil(obj, 'level_kognitif') || ambil(obj, 'level')
    };
    /* Keterangan template yang belum ditimpa guru = dianggap kosong. */
    Object.keys(nilai).forEach(function(k) {
      if (adalahPlaceholderKartu_(nilai[k])) nilai[k] = '';
    });
    nilai.level = normalisasiLevelKognitifTeks_(nilai.level);
    var adaPerubahan = nilai.nomor || nilai.capaian || nilai.tujuan || nilai.materi ||
      nilai.kompetensi || nilai.indikator || nilai.level;
    if (!adaPerubahan) { hasil.dilewati.push('Baris ' + (i + 1) + ' (#' + id + '): tidak ada isi kartu baru — dilewati.'); continue; }
    if ((nilai.capaian || nilai.tujuan || nilai.materi || nilai.kompetensi || nilai.indikator) &&
        !soal.ks_materi && !nilai.materi) {
      hasil.dilewati.push('Baris ' + (i + 1) + ' (#' + id + '): materi/elemen wajib diisi bila mengisi kolom deskripsi — dilewati.');
      continue;
    }

    var tipe = String(soal.tipe || 'PG').toUpperCase();
    var opsiAsal = Array.isArray(soal.opsi) ? soal.opsi : null;
    if (!opsiAsal && typeof soal.opsi === 'string') {
      var urai = tryJson(soal.opsi, null);
      if (Array.isArray(urai)) opsiAsal = urai;
    }
    var normalKunci = normalisasiKunciSoal_(tipe, soal.kunci_jawaban, opsiAsal, soal.pertanyaan);
    var muatan = {
      id_soal: String(id),
      pertanyaan: String(soal.pertanyaan || ''),
      tipe: tipe,
      ks_capaian: nilai.capaian || String(soal.ks_capaian || ''),
      ks_tujuan: nilai.tujuan || String(soal.ks_tujuan || ''),
      ks_kelas: String(soal.ks_kelas || ''),
      ks_nomor_soal: nilai.nomor || String(soal.ks_nomor_soal || ''),
      ks_materi: nilai.materi || String(soal.ks_materi || ''),
      ks_kompetensi: nilai.kompetensi || String(soal.ks_kompetensi || ''),
      ks_indikator: nilai.indikator || String(soal.ks_indikator || ''),
      ks_level_kognitif: nilai.level || String(soal.ks_level_kognitif || '')
    };
    if (!muatan.ks_nomor_soal) muatan.ks_nomor_soal = nomorOtomatisKartuSoal_(id);
    if (Array.isArray(opsiAsal)) muatan.opsi = opsiAsal;
    ['poin', 'kunci_jawaban', 'mapel', 'tingkat', 'aktif',
      'stimulus_deskripsi', 'stimulus_gambar', 'stimulus_alt',
      'stimulus_video', 'stimulus_video_alt'].forEach(function(kolom) {
      if (soal[kolom] !== undefined && soal[kolom] !== null) muatan[kolom] = soal[kolom];
    });
    if (normalKunci.error) {
      hasil.dilewati.push('Baris ' + (i + 1) + ' (#' + id + '): ' + normalKunci.error);
      continue;
    }
    if (normalKunci.kunci !== '' || Object.prototype.hasOwnProperty.call(soal, 'kunci_jawaban')) {
      muatan.kunci_jawaban = normalKunci.kunci;
    }
    hasil.entri.push({ baris: i + 1, id: id, muatan: muatan });
  }
  return hasil;
}

/** Satu baris template: identitas asli soal + KETERANGAN pada semua kolom kartu
 * (guru menimpa keterangan itu dengan isi kartu soal yang sebenarnya). */
function barisTemplateKartu_(soal, peta) {
  return [soal.id_soal, peta[String(soal.id_soal)] || '', String(soal.tipe || '').toUpperCase(),
    soal.mapel || '', tingkatDariNilai_(soal.tingkat),
    truncate(SRich.stripHtml(soal.pertanyaan), 150),
    KARTU_PLACEHOLDER_.nomor_kartu, KARTU_PLACEHOLDER_.capaian_pembelajaran,
    KARTU_PLACEHOLDER_.tujuan_pembelajaran, KARTU_PLACEHOLDER_.materi_elemen,
    KARTU_PLACEHOLDER_.kompetensi, KARTU_PLACEHOLDER_.indikator_soal,
    KARTU_PLACEHOLDER_.level_kognitif];
}

/** Membangun berkas template Excel kartu soal (identitas butir + keterangan kolom kartu). */

async function buatTemplateExcelKartu_() {
  var ExcelJS = window.ExcelJS;
  if (!ExcelJS || !ExcelJS.Workbook) return null;
  var workbook = new ExcelJS.Workbook();
  workbook.creator = 'SIADO — Kartu Soal';
  workbook.properties.title = 'Template Import Kartu Soal SIADO';

  var sheet = workbook.addWorksheet('KARTU SOAL', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = KARTU_TEMPLATE_HEADERS_.map(function(h) {
    return { header: h, key: h, width: ({ id_soal: 9, nomor_bank: 11, tipe: 11, mapel: 15, kelas: 8,
      pertanyaan_ringkas: 46, nomor_kartu: 12, capaian_pembelajaran: 44, tujuan_pembelajaran: 44,
      materi_elemen: 26, kompetensi: 38, indikator_soal: 44, level_kognitif: 14 })[h] || 18 };
  });
  sheet.getRow(1).eachCell(function(cell) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });

  var daftar = sumberKartuGabungan_();
  var peta = petaNomorSoal_(daftar);
  var urut = urutkanSoalMenurutNomor_(daftar, peta);
  urut.forEach(function(soal) {
    var baris = sheet.addRow(barisTemplateKartu_(soal, peta));
    /* Kolom kartu (7..13) berisi keterangan — tampil miring abu-abu sebagai tanda "belum diisi". */
    for (var ci = 7; ci <= 13; ci++) {
      baris.getCell(ci).font = { italic: true, color: { argb: 'FF8A8A8A' } };
    }
  });

  var petunjuk = workbook.addWorksheet('PETUNJUK');
  petunjuk.columns = [{ width: 110 }];
  [
    'TEMPLATE IMPORT KARTU SOAL — SIADO',
    '',
    '1. Sheet "KARTU SOAL" berisi identitas butir soal Anda: kolom id_soal sampai pertanyaan_ringkas (berlatar abu-abu) JANGAN diubah atau dihapus.',
    '2. Kolom nomor_kartu sampai level_kognitif hanya berisi KETERANGAN berwarna abu-abu miring dalam kurung. GANTI keterangan itu dengan isi kartu soal yang sebenarnya.',
    '3. Baris yang keterangannya MASIH TERSISA (belum ditimpa apa pun) dianggap kosong dan DILEWATI saat import — tidak ada kartu lama yang tertimpa.',
    '4. Menghapus keterangan tanpa mengisi apa pun berarti kolom itu mempertahankan nilai kartu lama; nomor kartu kosong/terhapus = otomatis urut per mapel+kelas.',
    '5. level_kognitif boleh ditulis C1..C6 (mis. "C4 - Menganalisis") atau Taksonomi SOLO: Prastruktural / Unistruktural / Multistruktural / Relasional / Abstrak Diperluas.',
    '6. materi_elemen wajib diisi bila mengisi kolom deskripsi. Jangan menambah/menghapus baris identitas, mengganti header, atau mengubah nama sheet "KARTU SOAL".',
    '7. Simpan tetap sebagai .xlsx, kembali ke panel → Kartu Soal → Pilih Berkas → Import Kartu.',
    '',
    'Catatan: hanya baris yang keterangannya Anda timpa yang disimpan. Ringkasan import melaporkan jumlah tersimpan, dilewati, dan gagal.'
  ].forEach(function(t) { petunjuk.addRow([t]); });
  petunjuk.getRow(1).font = { bold: true, size: 12 };

  return workbook.xlsx.writeBuffer().then(function(buf) {
    return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  });
}

/** Unduh template kartu soal (Excel; cadangan CSV bila ExcelJS tidak ada). */
async function unduhTemplateKartuSoal() {
  if (ADMIN.operationBusy.importKartu) return;
  var daftar = sumberKartuGabungan_();
  try {
    var blob = await buatTemplateExcelKartu_();
    if (!blob) throw new Error('Pustaka ExcelJS belum termuat.');
    unduhBlob_(blob, 'template-import-kartu-soal.xlsx');
    await hasilSukses_('Template Kartu Soal Diunduh (Excel)',
      'Template <b>template-import-kartu-soal.xlsx</b> berisi <b>' + daftar.length + '</b> butir soal Anda. ' +
      'Kolom kartu isinya baru <b>keterangan</b> (abu-abu miring) — timpa dengan isi kartu yang sebenarnya ' +
      '(lihat sheet PETUNJUK), simpan, lalu Import Kartu. Baris yang keterangannya tidak ditimpa otomatis dilewati.',
      [{ label: 'Nama berkas', nilai: 'template-import-kartu-soal.xlsx' },
       { label: 'Butir tercakup', nilai: String(daftar.length) }]);
  } catch (error) {
    var petaCsv = petaNomorSoal_(daftar);
    var rows = [KARTU_TEMPLATE_HEADERS_].concat(
      urutkanSoalMenurutNomor_(daftar, petaCsv).map(function(s) { return barisTemplateKartu_(s, petaCsv); }));
    unduhCsv_(rows, 'template-import-kartu-soal.csv');
    await hasilInfo_('Template Diunduh (CSV cadangan)',
      'Pustaka Excel belum termuat sehingga template diunduh sebagai CSV. Isi seperti biasa, lalu Import Kartu (CSV juga didukung).',
      [{ label: 'Nama berkas', nilai: 'template-import-kartu-soal.csv' }]);
  }
}

/** Import kartu soal dari berkas template. */
async function importKartuSoalDariFile() {
  var input = document.getElementById('importKartuFile');
  var kotak = document.getElementById('importKartuResult');
  var file = input && input.files ? input.files[0] : null;
  function pesan(html, kelas) {
    if (!kotak) return;
    kotak.style.display = 'block';
    kotak.innerHTML = html;
    kotak.style.borderLeftColor = kelas === 'err' ? '#c62828' : (kelas === 'ok' ? '#15803d' : '#5da3f5');
  }
  if (!file) {
    await hasilInfo_('Berkas Belum Dipilih', 'Tekan <b>Pilih Berkas</b> lalu pilih template kartu soal (.xlsx/.csv) yang sudah diisi.');
    return;
  }
  if (ADMIN.operationBusy.importKartu) return;
  ADMIN.operationBusy.importKartu = true;
  pesan('<i class="fa-solid fa-circle-notch fa-spin"></i> Membaca berkas kartu soal...', 'info');
  var tombol = document.getElementById('importKartuSoal');
  if (tombol) tombol.disabled = true;
  var tombolBatal = document.getElementById('batalImportKartu');
  if (tombolBatal) tombolBatal.hidden = true;
  try {
    var rows = await barisDariBerkasKartu_(file);
    var rencana = susunRencanaImportKartu_(rows);
    if (!rencana.entri.length) {
      throw new Error(rencana.dilewati.length
        ? 'Tidak ada baris yang dapat diproses. ' + rencana.dilewati.slice(0, 3).join(' ')
        : 'Berkas tidak berisi baris data.');
    }
    var sukses = 0, gagal = [];
    for (var i = 0; i < rencana.entri.length; i++) {
      var entri = rencana.entri[i];
      if (i % 5 === 0) {
        pesan('<i class="fa-solid fa-circle-notch fa-spin"></i> Menyimpan kartu... ' + (i + 1) + '/' + rencana.entri.length, 'info');
      }
      try {
        var hasil = await apiWajib_('simpanKartuSoal', entri.muatan);
        if (hasil && hasil.success === false) throw new Error(hasil.message || 'Ditolak server.');
        sukses++;
      } catch (galat) {
        if (isAdminSessionInvalidMessage_(galat.message || '')) throw galat;
        gagal.push('Baris ' + entri.baris + ' (#' + entri.id + '): ' + (galat.message || 'gagal.'));
      }
    }
    var html = '<i class="fa-solid fa-circle-check"></i> Import kartu selesai: <b>' + sukses + '</b> tersimpan' +
      (gagal.length ? ', <b>' + gagal.length + '</b> gagal.' : '.') +
      (rencana.dilewati.length ? '<br>Dilewati: ' + rencana.dilewati.length + ' baris.' : '') +
      (gagal.length ? '<br>' + gagal.slice(0, 10).map(escapeAdmin).join('<br>') : '') +
      (rencana.dilewati.length ? '<br><span style="font-size:11px">' + rencana.dilewati.slice(0, 10).map(escapeAdmin).join('<br>') + '</span>' : '');
    pesan(html, gagal.length ? 'info' : 'ok');
    input.value = '';
    var tombolImport = document.getElementById('importKartuSoal');
    if (tombolImport) tombolImport.disabled = true;
    await segarkanSenyap_([loadKartuSoal, loadQuestions]);
    await (gagal.length ? hasilInfo_ : hasilSukses_)(
      gagal.length ? 'Import Kartu Selesai Sebagian' : 'Import Kartu Soal Berhasil',
      (gagal.length ? 'Sebagian baris gagal disimpan — rinciannya ada di kotak hasil di panel. ' : 'Semua kartu pada berkas tersimpan. ') +
      'Gunakan filter Kelengkapan untuk memeriksa butir yang masih belum lengkap.',
      [{ label: 'Berkas', nilai: file.name },
       { label: 'Baris diproses', nilai: String(rencana.entri.length) },
       { label: 'Berhasil', nilai: String(sukses) },
       { label: 'Gagal', nilai: String(gagal.length) },
       { label: 'Dilewati', nilai: String(rencana.dilewati.length) }]);
  } catch (error) {
    pesan('<i class="fa-solid fa-circle-exclamation"></i> ' + escapeAdmin(error.message || 'Import kartu gagal.'), 'err');
    await hasilGagal_('Import Kartu Gagal', error.message || 'Import kartu gagal.');
  } finally {
    ADMIN.operationBusy.importKartu = false;
    if (tombolBatal) tombolBatal.hidden = !input || !input.files || !input.files.length;
    var tombolAkhir = document.getElementById('importKartuSoal');
    if (tombolAkhir) tombolAkhir.disabled = !input || !input.files || !input.files.length;
  }
}

/** Bersihkan berkas template yang sudah dipilih SEBELUM Import ditekan:
 * pilihan dihapus, kotak hasil ditutup, tombol Import kembali terkunci. */
function batalBerkasKartu_() {
  if (ADMIN.operationBusy.importKartu) return;
  var input = document.getElementById('importKartuFile');
  var kotak = document.getElementById('importKartuResult');
  if (input) input.value = '';
  if (kotak) { kotak.style.display = 'none'; kotak.innerHTML = ''; }
  var tombolImport = document.getElementById('importKartuSoal');
  if (tombolImport) tombolImport.disabled = true;
  var tombolBatal = document.getElementById('batalImportKartu');
  if (tombolBatal) tombolBatal.hidden = true;
}

/** Pemilih berkas kartu: tampilkan nama & aktifkan tombol import. */
function siapkanImportKartuUi_() {
  var input = document.getElementById('importKartuFile');
  var tombolPilih = document.getElementById('pilihFileKartu');
  var tombolImport = document.getElementById('importKartuSoal');
  var kotak = document.getElementById('importKartuResult');
  if (!input || !tombolPilih || !tombolImport) return;
  bindClick_('pilihFileKartu', function() { input.click(); });
  bindClick_('importKartuSoal', importKartuSoalDariFile);
  bindClick_('unduhTemplateKartu', unduhTemplateKartuSoal);
  bindClick_('batalImportKartu', batalBerkasKartu_);
  var tombolBatal = document.getElementById('batalImportKartu');
  input.addEventListener('change', function() {
    var file = input.files && input.files[0];
    tombolImport.disabled = !file;
    if (tombolBatal) tombolBatal.hidden = !file;
    if (kotak && !file) { kotak.style.display = 'none'; kotak.innerHTML = ''; }
    if (file && kotak) {
      kotak.style.display = 'block';
      kotak.innerHTML = 'Berkas siap: <b>' + escapeAdmin(file.name) + '</b> — tekan <b>Import Kartu</b> untuk memproses.';
      kotak.style.borderLeftColor = '#5da3f5';
    }
  });
}

/* ==================================================================
 * LAPISAN FILTER & PENCARIAN
 * Semua data mentah disimpan di DATA_MENTAH agar pencarian berjalan
 * seketika di sisi klien tanpa memanggil server berulang kali.
 * ================================================================== */
var DATA_MENTAH = {
  soal: [], monitor: [], pelanggaran: [], hasil: [], uraian: [],
  rekap: [], peserta: [], guru: []
};

/** Membaca isi kolom pencarian dengan aman (huruf kecil, tanpa spasi tepi). */
/**
 * Mengikat satu kolom filter ke fungsi penyaring. Kolom teks diberi jeda
 * singkat agar pengetikan tetap ringan, dropdown langsung menyaring.
 */
function ikatFilter_(id, peristiwa, penyaring, pakaiJeda) {
  var el = document.getElementById(id);
  if (!el) return;
  el.addEventListener(peristiwa, pakaiJeda ? debounce(penyaring, 180) : penyaring);
}

function kueriFilter_(id) {
  var el = document.getElementById(id);
  return el ? String(el.value || '').trim().toLowerCase() : '';
}

/** Membaca nilai dropdown filter. */
function nilaiFilter_(id) {
  var el = document.getElementById(id);
  return el ? String(el.value || '') : '';
}

/**
 * Menyaring array berdasarkan kata kunci. `ambilTeks` mengembalikan
 * gabungan teks yang boleh dicari dari satu baris data.
 */
function saringKata_(rows, kueri, ambilTeks) {
  if (!kueri) return rows;
  var kata = kueri.split(/\s+/).filter(Boolean);
  return rows.filter(function(row) {
    var teks = String(ambilTeks(row) || '').toLowerCase();
    return kata.every(function(k) { return teks.indexOf(k) !== -1; });
  });
}

/**
 * Menampilkan pemberitahuan "data tidak ditemukan" pada wadah tabel.
 * Dipakai ketika filter aktif tetapi tidak ada satu pun baris cocok.
 */
function tampilTidakDitemukan_(idWadah, kueri, keterangan) {
  var wadah = document.getElementById(idWadah);
  if (!wadah) return;
  var detail = kueri
    ? 'Tidak ada data yang cocok dengan pencarian "' + escapeAdmin(kueri) + '".'
    : 'Tidak ada data yang cocok dengan filter yang dipilih.';
  wadah.innerHTML =
    '<div class="empty-state"><i class="fa-solid fa-magnifying-glass-minus"></i>' +
    '<strong>Data tidak ditemukan</strong><br>' + detail +
    (keterangan ? '<br><span style="font-size:11px">' + escapeAdmin(keterangan) + '</span>' : '') +
    '<br><span style="font-size:11px">Periksa ejaan atau kosongkan filter untuk melihat seluruh data.</span></div>';
}

/** Benar bila salah satu filter pada panel sedang aktif. */
function adaFilterAktif_() {
  return Array.prototype.slice.call(arguments).some(function(v) { return !!v; });
}

function setTableMessage(id, message, icon) {
  document.getElementById(id).innerHTML = '<div class="empty-state"><i class="fa-solid ' + (icon || 'fa-inbox') + '"></i>' + escapeAdmin(message) + '</div>';
}
function showToast(message, type) {
  var toast = document.createElement('div');
  toast.className = 'toast ' + (type || 'success');
  toast.innerHTML = '<i class="fa-solid ' + (type === 'error' ? 'fa-circle-xmark' : (type === 'info' ? 'fa-circle-info' : 'fa-circle-check')) + '"></i> ' + escapeAdmin(message);
  document.body.appendChild(toast);
  setTimeout(function() { toast.remove(); }, 3600);
}
function badge(text, color) {
  var allowedColors = ['blue', 'green', 'red', 'amber', 'gray'];
  var safeColor = allowedColors.indexOf(color) !== -1 ? color : 'gray';
  return '<span class="badge ' + safeColor + '">' + escapeAdmin(text) + '</span>';
}
function typeBadge(type) {
  var label = { PG: 'PG', PGK: 'PGK Kategori', PGK_MCMA: 'PGK MCMA', MENJODOHKAN: 'MENJODOHKAN',
                ISIAN: 'ISIAN', URAIAN: 'URAIAN' }[type] || type;
  return badge(label, type === 'URAIAN' ? 'amber' : 'blue');
}
function statusBadge(status) {
  var clean = String(status || '-');
  var color = /SELESAI|AKTIF|BENAR|TERSIMPAN/.test(clean) ? 'green' : (/DISKUALIFIKASI|SALAH/.test(clean) ? 'red' : (/JEDA|PENDING|REVIEW|PERINGATAN/.test(clean) ? 'amber' : 'gray'));
  return badge(clean.replace(/_/g, ' '), color);
}
function truncate(value, length) { value = String(value || ''); return value.length > length ? value.slice(0, length) + '…' : value; }
function tryJson(value, fallback) { try { return JSON.parse(value); } catch (error) { return fallback; } }
function numberDisplay(value) { var n = Number(value || 0); return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.00$/, ''); }
function formatSeconds(seconds) { seconds = Math.max(0, Math.floor(Number(seconds || 0))); return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0'); }
function formatDate(value) { if (!value) return '-'; var date = new Date(value); return isNaN(date.getTime()) ? String(value) : date.toLocaleString('id-ID', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit' }); }
function escapeAdmin(value) { return String(value === undefined || value === null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;'); }
function readFileAsDataUrl(file) { return new Promise(function(resolve, reject) { var reader = new FileReader(); reader.onload = function() { resolve(reader.result); }; reader.onerror = reject; reader.readAsDataURL(file); }); }
function debounce(fn, wait) { var timeout; return function() { var args = arguments; clearTimeout(timeout); timeout = setTimeout(function() { fn.apply(null, args); }, wait); }; }


/* ===== KKM per tingkat (blok 20) =========================================
 * Nilai disimpan di public.kkm_tingkat dan dipakai trigger database, BUKAN
 * oleh panel. Panel hanya membaca & menampilkan supaya guru tahu angkanya,
 * dan hanya ADMIN yang boleh mengubah.
 * ======================================================================= */
function rpcSiado_(nama, argumen) {
  var c = window.siadoClient;
  if (!c || typeof c.rpc !== 'function') {
    return Promise.reject(new Error('Pustaka database belum siap. Muat ulang halaman.'));
  }
  return c.rpc(nama, argumen || {}).then(function(r) {
    if (r && r.error) throw new Error(r.error.message || 'Permintaan ke database gagal.');
    return r ? r.data : null;
  });
}

function kunciKkmTingkat_() {
  var boleh = !!ADMIN.isAdmin;
  var isi = document.getElementById('kkmTingkatIsi');
  var baca = document.getElementById('kkmTingkatBaca');
  ['sKkm7', 'sKkm8', 'sKkm9'].forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.readOnly = !boleh;
    el.classList.toggle('role-locked', !boleh);
  });
  // ADMIN: kolom isian. GURU/PROKTOR: angkanya dibaca sebagai teks biasa.
  if (isi) isi.style.display = boleh ? '' : 'none';
  if (baca) baca.style.display = boleh ? 'none' : 'grid';   // sejajar 3 kolom
  [['bacaKkm7', 'sKkm7'], ['bacaKkm8', 'sKkm8'], ['bacaKkm9', 'sKkm9']].forEach(function(p) {
    var tampil = document.getElementById(p[0]);
    var sumber = document.getElementById(p[1]);
    if (!tampil) return;
    var nilai = sumber && String(sumber.value || '').trim() ? String(sumber.value).trim() : '-';
    tampil.textContent = nilai;
  });
}

async function muatKkmTingkat_() {
  var peta = null, gagalMuat = false;
  try {
    peta = await rpcSiado_('siado_kkm_tingkat_baca');
  } catch (error) {
    gagalMuat = true;   // tabel/RPC belum dipasang (LANGKAH 14.1/14.4)
  }
  if (!peta || typeof peta !== 'object') gagalMuat = true;
  peta = peta || {};
  [['sKkm7', 'VII'], ['sKkm8', 'VIII'], ['sKkm9', 'IX']].forEach(function(pasangan) {
    var el = document.getElementById(pasangan[0]);
    if (!el) return;
    var nilai = peta[pasangan[1]];
    if (nilai !== undefined && nilai !== null) el.value = nilai;
  });
  kunciKkmTingkat_();
  if (gagalMuat) {
    // Jangan diam: kalau tabel/RPC belum terpasang, pengguna harus tahu.
    var info = document.getElementById('kkmTingkatInfo');
    if (info) {
      info.textContent = 'Angka KKM per tingkat belum dapat dimuat dari database. '
        + 'Pastikan LANGKAH 14.1 dan 14.4 sudah dijalankan, lalu muat ulang halaman.';
      info.style.color = '#b45309';
    }
  } else {
    var info2 = document.getElementById('kkmTingkatInfo');
    if (info2) {
      info2.textContent = 'Ditetapkan admin / proktor dan berlaku semua mapel, '
        + 'hubungi bila perlu diubah.';
      info2.style.color = '';
    }
  }
}

async function simpanKkmTingkat_() {
  if (!ADMIN.isAdmin) return null;   // guru: kolom hanya dibaca
  var ambil = function(id) {
    var el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  };
  var isi = { vii: ambil('sKkm7'), viii: ambil('sKkm8'), ix: ambil('sKkm9') };
  if (!isi.vii && !isi.viii && !isi.ix) return null;
  var hasil = await rpcSiado_('siado_kkm_tingkat_simpan', {
    p_d: {
      adminToken: ADMIN.token,
      adminUsername: ADMIN.username,
      vii: isi.vii, viii: isi.viii, ix: isi.ix
    }
  });
  if (!hasil || hasil.success !== true) {
    throw new Error((hasil && hasil.message) || 'KKM per tingkat gagal disimpan.');
  }
  return hasil;
}

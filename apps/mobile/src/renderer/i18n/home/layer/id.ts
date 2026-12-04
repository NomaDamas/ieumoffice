import type { zh } from './zh'

export const id = {
  homeRunSaveAsReceived: 'Ini adalah berkas yang diterima. Menyimpannya akan membuat berkas baru.',
  homeRunEditorOffTitle: 'Editor {name} sedang nonaktif',
  homeRunEditorOffBody:
    'Aktifkan untuk membuka file ini. Anda bisa menonaktifkannya lagi di Pengaturan.',
  homeRunEditorOffConfirm: 'Aktifkan dan buka',
  homeRunReceiveTitle: 'File yang diterima',
  homeRunReceiveCount: '{count} file',
  homeRunReceiveClose: 'Tutup file yang diterima',
  homeRunReceiveOpen: 'Buka',
  homeRunReceivePdfOff: 'Alat PDF sedang nonaktif',
  homeRunReceivePdfOn: 'Aktifkan dan lanjutkan',
  homeRunNext: 'Lanjut',
  homeRunSkip: 'Lewati',
  homeRunAccessTitle: 'Yang digunakan GenOffice',
  homeHelpAccessTitle: 'Izin dan akses',
  homeAccessFiles: 'File',
  homeAccessFilesBody:
    'Aplikasi hanya membuka file yang Anda pilih, bagikan ke aplikasi, atau akses dari folder tertaut.',
  homeAccessFolders: 'Folder',
  homeAccessFoldersBody: 'Tab Folder hanya menampilkan folder yang Anda tautkan.',
  homeAccessCamera: 'Kamera',
  homeAccessCameraAndroid:
    'Di Android, pemindai dokumen Google memakai kamera di layarnya sendiri. GenOffice tidak meminta izin kamera.',
  homeAccessCameraIos:
    'Di iOS, pemindai dokumen Apple memakai kamera. iOS mungkin meminta izin saat Anda memindai untuk pertama kalinya.',
  homeAccessCameraBody: 'Kamera digunakan saat Anda memindai dokumen.',
  homeAccessInternetBody:
    'Aplikasi terhubung ke internet saat Anda menggunakan AI atau membuka HTML dengan konten daring. Periksa pembaruan di toko aplikasi.',
  homeAccessInternetAndroid:
    'Di Android, Google dapat mengunduh komponen pemindaian dan pengenalan teks serta menerima data penggunaan dan diagnostik. Isi pindai tetap ada di perangkat Anda.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Panduan awal',
  homeRunWelcomeTitle: 'Selamat datang',
  homeRunWelcomeBody:
    'Buka dan edit dokumen HWP, PDF, Markdown, dan lainnya dengan GenOffice. Tanpa akun, tanpa iklan, dan dokumen Anda tetap di perangkat ini.',
  homeRunStart: 'Mulai',
  homeRunTipEditButton: 'Untuk mengubah, ketuk [Edit]',
  homeRunTipFlowView: 'Untuk membaca sesuai lebar layar, ketuk [{view}]',
  homeRunTipFirstEdit:
    'Salinan pemulihan dibuat otomatis. File asli disimpan saat Anda mengetuk [Selesai]',
  homeRunTipFirstKeyboard: 'Ubah format teks dengan [Aa]',
} as const satisfies Record<keyof typeof zh, string>

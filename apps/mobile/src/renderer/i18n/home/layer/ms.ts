import type { zh } from './zh'

export const ms = {
  homeRunSaveAsReceived: 'Ini ialah fail yang diterima. Fail baharu akan dicipta apabila disimpan.',
  homeRunEditorOffTitle: 'Editor {name} dimatikan',
  homeRunEditorOffBody:
    'Hidupkannya untuk membuka fail ini. Anda boleh mematikannya semula dalam Tetapan.',
  homeRunEditorOffConfirm: 'Hidupkan dan buka',
  homeRunReceiveTitle: 'Fail diterima',
  homeRunReceiveCount: '{count} fail',
  homeRunReceiveClose: 'Tutup fail diterima',
  homeRunReceiveOpen: 'Buka',
  homeRunReceivePdfOff: 'Alat PDF dimatikan',
  homeRunReceivePdfOn: 'Hidupkan dan teruskan',
  homeRunNext: 'Seterusnya',
  homeRunSkip: 'Langkau',
  homeRunAccessTitle: 'Perkara yang digunakan oleh GenOffice',
  homeHelpAccessTitle: 'Kebenaran dan akses',
  homeAccessFiles: 'Fail',
  homeAccessFilesBody:
    'Apl hanya membuka fail yang anda pilih, kongsi dengan apl atau buka daripada folder terpaut.',
  homeAccessFolders: 'Folder',
  homeAccessFoldersBody: 'Tab Folder hanya memaparkan folder yang anda pautkan.',
  homeAccessCamera: 'Kamera',
  homeAccessCameraAndroid:
    'Pada Android, pengimbas dokumen Google menggunakan kamera pada skrinnya sendiri. GenOffice tidak meminta kebenaran kamera.',
  homeAccessCameraIos:
    'Pada iOS, pengimbas dokumen Apple menggunakan kamera. iOS mungkin meminta kebenaran pada imbasan pertama.',
  homeAccessCameraBody: 'Kamera digunakan apabila anda mengimbas dokumen.',
  homeAccessInternetBody:
    'Apl menyambung ke internet apabila anda menggunakan AI atau membuka HTML dengan kandungan dalam talian. Semak kemas kini di gedung apl anda.',
  homeAccessInternetAndroid:
    'Pada Android, Google mungkin memuat turun komponen imbasan dan pengecaman teks serta menerima data penggunaan dan diagnostik. Kandungan imbasan kekal pada peranti anda.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Panduan permulaan',
  homeRunWelcomeTitle: 'Selamat datang',
  homeRunWelcomeBody:
    'Buka dan sunting dokumen HWP, PDF, Markdown dan banyak lagi dengan GenOffice. Tiada akaun, tiada iklan dan dokumen anda kekal pada peranti ini.',
  homeRunStart: 'Mula',
  homeRunTipEditButton: 'Untuk membuat perubahan, ketik [Sunting]',
  homeRunTipFlowView: 'Untuk membaca mengikut lebar skrin, ketik [{view}]',
  homeRunTipFirstEdit:
    'Salinan pemulihan dibuat secara automatik. Fail asal disimpan apabila anda mengetik [Selesai]',
  homeRunTipFirstKeyboard: 'Tukar format teks dengan [Aa]',
} as const satisfies Record<keyof typeof zh, string>

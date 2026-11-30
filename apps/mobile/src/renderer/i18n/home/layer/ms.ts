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
  homeRunGuideLabel: 'Panduan permulaan',
  homeRunWelcomeTitle: 'Selamat datang',
  homeRunWelcomeBody:
    'Buka dan sunting dokumen HWP, PDF, Markdown dan banyak lagi dengan GenOffice. Tiada akaun, tiada iklan dan dokumen anda kekal pada peranti ini.',
  homeRunStart: 'Mula',
  homeRunTipEditButton: 'Untuk membuat perubahan, ketik [Sunting]',
  homeRunTipFlowView: 'Untuk membaca mengikut lebar skrin, ketik [Paparan bacaan]',
  homeRunTipFirstEdit:
    'Salinan pemulihan dibuat secara automatik. Fail asal disimpan apabila anda mengetik [Selesai]',
  homeRunTipFirstKeyboard: 'Tukar format teks dengan [Aa]',
} as const satisfies Record<keyof typeof zh, string>

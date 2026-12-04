import type { zh } from './zh'

export const tr = {
  homeRunSaveAsReceived: 'Bu, alınan bir dosya. Kaydettiğinizde yeni bir dosya oluşturulur.',
  homeRunEditorOffTitle: '{name} düzenleyicisi devre dışı',
  homeRunEditorOffBody:
    'Bu dosyayı açmak için düzenleyiciyi etkinleştirin. Ayarlar’dan istediğiniz zaman yeniden kapatabilirsiniz.',
  homeRunEditorOffConfirm: 'Etkinleştir ve aç',
  homeRunReceiveTitle: 'Alınan dosyalar',
  homeRunReceiveCount: '{count} dosya',
  homeRunReceiveClose: 'Alınan dosyaları kapat',
  homeRunReceiveOpen: 'Aç',
  homeRunReceivePdfOff: 'PDF araçları devre dışı',
  homeRunReceivePdfOn: 'Etkinleştir ve devam et',
  homeRunNext: 'İleri',
  homeRunSkip: 'Atla',
  homeRunAccessTitle: 'GenOffice neleri kullanır?',
  homeHelpAccessTitle: 'İzinler ve erişim',
  homeAccessFiles: 'Dosyalar',
  homeAccessFilesBody:
    'Uygulama yalnızca seçtiğiniz, uygulamayla paylaştığınız veya bağlı bir klasörden açtığınız dosyaları açar.',
  homeAccessFolders: 'Klasörler',
  homeAccessFoldersBody: 'Klasörler sekmesinde yalnızca bağladığınız klasörler görünür.',
  homeAccessCamera: 'Kamera',
  homeAccessCameraAndroid:
    'Android’de Google’ın belge tarayıcısı kamerayı kendi ekranında kullanır. GenOffice kamera izni istemez.',
  homeAccessCameraIos:
    'iOS’te Apple’ın belge tarayıcısı kamerayı kullanır. iOS ilk taramada izin isteyebilir.',
  homeAccessCameraBody: 'Belge tararken kamera kullanılır.',
  homeAccessInternetBody:
    'AI kullandığınızda veya çevrimiçi içerik barındıran bir HTML dosyası açtığınızda uygulama internete bağlanır. Güncellemeleri uygulama mağazasından kontrol edebilirsiniz.',
  homeAccessInternetAndroid:
    'Android’de Google, tarama ve metin tanıma bileşenlerini indirebilir ve kullanım ile tanılama verilerini alır. Taranan içerik cihazınızda kalır.',
  homeAccessInternet: 'İnternet',
  homeRunGuideLabel: 'Hoş geldiniz rehberi',
  homeRunWelcomeTitle: 'Hoş geldiniz',
  homeRunWelcomeBody:
    'GenOffice ile HWP, PDF, Markdown ve daha fazla belgeyi açıp düzenleyin. Hesap yok, reklam yok; belgeleriniz bu cihazda kalır.',
  homeRunStart: 'Başlayın',
  homeRunTipEditButton: 'Değişiklik yapmak için [Düzenle] düğmesine dokunun',
  homeRunTipFlowView: 'Metni ekrana sığdırarak okumak için [{view}] düğmesine dokunun',
  homeRunTipFirstEdit:
    'Kurtarma kopyası otomatik olarak oluşturulur. Asıl dosya [Bitti] düğmesine dokunduğunuzda kaydedilir',
  homeRunTipFirstKeyboard: 'Metin biçimini [Aa] ile değiştirin',
} as const satisfies Record<keyof typeof zh, string>

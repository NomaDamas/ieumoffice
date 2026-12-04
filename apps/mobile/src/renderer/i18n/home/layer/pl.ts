import type { zh } from './zh'

export const pl = {
  homeRunSaveAsReceived: 'To otrzymany plik. Zapisanie spowoduje utworzenie nowego pliku.',
  homeRunEditorOffTitle: 'Edytor {name} jest wyłączony',
  homeRunEditorOffBody: 'Włącz go, aby otworzyć ten plik. Możesz go znowu wyłączyć w ustawieniach.',
  homeRunEditorOffConfirm: 'Włącz i otwórz',
  homeRunReceiveTitle: 'Odebrane pliki',
  homeRunReceiveCount: 'Pliki: {count}',
  homeRunReceiveClose: 'Zamknij odebrane pliki',
  homeRunReceiveOpen: 'Otwórz',
  homeRunReceivePdfOff: 'Narzędzia PDF są wyłączone',
  homeRunReceivePdfOn: 'Włącz i kontynuuj',
  homeRunNext: 'Dalej',
  homeRunSkip: 'Pomiń',
  homeRunAccessTitle: 'Z czego korzysta GenOffice',
  homeHelpAccessTitle: 'Uprawnienia i dostęp',
  homeAccessFiles: 'Pliki',
  homeAccessFilesBody:
    'Aplikacja otwiera tylko pliki, które wybierzesz, jej udostępnisz lub otworzysz z połączonego folderu.',
  homeAccessFolders: 'Foldery',
  homeAccessFoldersBody: 'Karta Foldery pokazuje tylko foldery, które połączysz.',
  homeAccessCamera: 'Aparat',
  homeAccessCameraAndroid:
    'W Androidzie skaner dokumentów Google korzysta z aparatu na własnym ekranie. GenOffice nie prosi o dostęp do aparatu.',
  homeAccessCameraIos:
    'W iOS skaner dokumentów Apple korzysta z aparatu. Przy pierwszym skanowaniu iOS może poprosić o zgodę.',
  homeAccessCameraBody: 'Aparat jest używany podczas skanowania dokumentów.',
  homeAccessInternetBody:
    'Aplikacja łączy się z internetem, gdy korzystasz z AI lub otwierasz plik HTML z treścią online. Aktualizacje sprawdzisz w sklepie z aplikacjami.',
  homeAccessInternetAndroid:
    'W Androidzie Google może pobrać składniki do skanowania i rozpoznawania tekstu oraz otrzymuje dane o użytkowaniu i dane diagnostyczne. Zeskanowana treść pozostaje na urządzeniu.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Przewodnik powitalny',
  homeRunWelcomeTitle: 'Witamy',
  homeRunWelcomeBody:
    'Otwieraj i edytuj dokumenty HWP, PDF, Markdown i inne w GenOffice. Bez konta, bez reklam, a dokumenty zostają na tym urządzeniu.',
  homeRunStart: 'Zaczynamy',
  homeRunTipEditButton: 'Aby wprowadzić zmiany, stuknij [Edytuj]',
  homeRunTipFlowView: 'Aby dopasować tekst do ekranu, stuknij [{view}]',
  homeRunTipFirstEdit:
    'Kopia odzyskiwania tworzy się automatycznie. Oryginał zapisuje się po stuknięciu [Gotowe]',
  homeRunTipFirstKeyboard: 'Zmieniaj formatowanie tekstu przyciskiem [Aa]',
} as const satisfies Record<keyof typeof zh, string>

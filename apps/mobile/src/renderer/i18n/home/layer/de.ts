import type { zh } from './zh'

export const de = {
  homeRunSaveAsReceived:
    'Diese Datei wurde empfangen. Beim Speichern wird eine neue Datei erstellt.',
  homeRunEditorOffTitle: 'Der Editor „{name}“ ist ausgeschaltet',
  homeRunEditorOffBody:
    'Schalten Sie ihn ein, um diese Datei zu öffnen. In den Einstellungen können Sie ihn wieder ausschalten.',
  homeRunEditorOffConfirm: 'Einschalten und öffnen',
  homeRunReceiveTitle: 'Empfangene Dateien',
  homeRunReceiveCount: '{count} Dateien',
  homeRunReceiveClose: 'Empfangene Dateien schließen',
  homeRunReceiveOpen: 'Öffnen',
  homeRunReceivePdfOff: 'Die PDF-Werkzeuge sind ausgeschaltet',
  homeRunReceivePdfOn: 'Einschalten und weiter',
  homeRunNext: 'Weiter',
  homeRunSkip: 'Überspringen',
  homeRunAccessTitle: 'Was GenOffice nutzt',
  homeHelpAccessTitle: 'Berechtigungen und Zugriff',
  homeAccessFiles: 'Dateien',
  homeAccessFilesBody:
    'Die App öffnet nur Dateien, die du auswählst, mit ihr teilst oder in einem verknüpften Ordner aufrufst.',
  homeAccessFolders: 'Ordner',
  homeAccessFoldersBody: 'Unter „Ordner“ erscheinen nur Ordner, die du verknüpfst.',
  homeAccessCamera: 'Kamera',
  homeAccessCameraAndroid:
    'Unter Android verwendet der Dokumentenscanner von Google die Kamera in seiner eigenen Ansicht. GenOffice fragt nicht nach Kamerazugriff.',
  homeAccessCameraIos:
    'Unter iOS verwendet der Dokumentenscanner von Apple die Kamera. Beim ersten Scan kann iOS nach deiner Erlaubnis fragen.',
  homeAccessCameraBody: 'Beim Scannen eines Dokuments wird die Kamera verwendet.',
  homeAccessInternetBody:
    'Die App verbindet sich, wenn du KI nutzt oder HTML mit Onlineinhalten öffnest. Updates findest du im App-Store deines Geräts.',
  homeAccessInternetAndroid:
    'Unter Android kann Google Komponenten zum Scannen und zur Texterkennung herunterladen und erhält Nutzungs- und Diagnosedaten. Gescannte Inhalte bleiben auf deinem Gerät.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Einführung',
  homeRunWelcomeTitle: 'Willkommen',
  homeRunWelcomeBody:
    'Mit GenOffice öffnen und bearbeiten Sie HWP, PDF, Markdown und mehr. Ohne Konto, ohne Werbung, und Ihre Dokumente bleiben auf diesem Gerät.',
  homeRunStart: 'Los geht’s',
  homeRunTipEditButton: 'Zum Ändern auf [Bearbeiten] tippen',
  homeRunTipFlowView: 'Zum Lesen in Bildschirmbreite auf [{view}] tippen',
  homeRunTipFirstEdit:
    'Eine Wiederherstellungskopie wird automatisch angelegt. Das Original wird gespeichert, wenn Sie auf [Fertig] tippen',
  homeRunTipFirstKeyboard: 'Mit [Aa] ändern Sie das Textformat',
} as const satisfies Record<keyof typeof zh, string>

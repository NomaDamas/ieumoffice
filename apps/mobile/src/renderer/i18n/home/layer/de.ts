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
  homeRunGuideLabel: 'Einführung',
  homeRunWelcomeTitle: 'Willkommen',
  homeRunWelcomeBody:
    'Mit GenOffice öffnen und bearbeiten Sie HWP, PDF, Markdown und mehr. Ohne Konto, ohne Werbung, und Ihre Dokumente bleiben auf diesem Gerät.',
  homeRunStart: 'Los geht’s',
  homeRunTipEditButton: 'Zum Ändern auf [Bearbeiten] tippen',
  homeRunTipFlowView: 'Zum Lesen in Bildschirmbreite auf [Leseansicht] tippen',
  homeRunTipFirstEdit:
    'Eine Wiederherstellungskopie wird automatisch angelegt. Das Original wird gespeichert, wenn Sie auf [Fertig] tippen',
  homeRunTipFirstKeyboard: 'Mit [Aa] ändern Sie das Textformat',
} as const satisfies Record<keyof typeof zh, string>

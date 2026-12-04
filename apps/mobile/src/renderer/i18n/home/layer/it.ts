import type { zh } from './zh'

export const it = {
  homeRunSaveAsReceived: 'Questo file è stato ricevuto. Il salvataggio creerà un nuovo file.',
  homeRunEditorOffTitle: 'L’editor {name} è disattivato',
  homeRunEditorOffBody:
    'Attivalo per aprire questo file. Puoi disattivarlo di nuovo nelle Impostazioni.',
  homeRunEditorOffConfirm: 'Attiva e apri',
  homeRunReceiveTitle: 'File ricevuti',
  homeRunReceiveCount: '{count} file',
  homeRunReceiveClose: 'Chiudi i file ricevuti',
  homeRunReceiveOpen: 'Apri',
  homeRunReceivePdfOff: 'Gli strumenti PDF sono disattivati',
  homeRunReceivePdfOn: 'Attiva e continua',
  homeRunNext: 'Avanti',
  homeRunSkip: 'Salta',
  homeRunAccessTitle: 'Cosa usa GenOffice',
  homeHelpAccessTitle: 'Autorizzazioni e accesso',
  homeAccessFiles: 'File',
  homeAccessFilesBody:
    'L’app apre solo i file che scegli, condividi con l’app o apri da una cartella collegata.',
  homeAccessFolders: 'Cartelle',
  homeAccessFoldersBody: 'La scheda Cartelle mostra solo le cartelle che colleghi.',
  homeAccessCamera: 'Fotocamera',
  homeAccessCameraAndroid:
    'Su Android, lo scanner di documenti di Google usa la fotocamera nella sua schermata. GenOffice non chiede l’accesso alla fotocamera.',
  homeAccessCameraIos:
    'Su iOS, lo scanner di documenti di Apple usa la fotocamera. iOS può chiedere il permesso alla prima scansione.',
  homeAccessCameraBody: 'La fotocamera viene usata per scansionare i documenti.',
  homeAccessInternetBody:
    'L’app si connette quando usi l’IA o apri un file HTML con contenuti online. Controlla gli aggiornamenti nello store delle app.',
  homeAccessInternetAndroid:
    'Su Android, Google può scaricare componenti per la scansione e il riconoscimento del testo e riceve dati di utilizzo e diagnostica. I contenuti scansionati rimangono sul dispositivo.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Guida di benvenuto',
  homeRunWelcomeTitle: 'Benvenuto',
  homeRunWelcomeBody:
    'Apri e modifica documenti HWP, PDF, Markdown e altro con GenOffice. Nessun account, nessuna pubblicità, e i documenti restano su questo dispositivo.',
  homeRunStart: 'Inizia',
  homeRunTipEditButton: 'Per modificare, tocca [Modifica]',
  homeRunTipFlowView: 'Per adattare il testo allo schermo, tocca [{view}]',
  homeRunTipFirstEdit:
    'Una copia di recupero viene creata automaticamente. L’originale si salva quando tocchi [Fine]',
  homeRunTipFirstKeyboard: 'Cambia il formato del testo con [Aa]',
} as const satisfies Record<keyof typeof zh, string>

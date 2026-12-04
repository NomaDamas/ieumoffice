import type { zh } from './zh'

export const nl = {
  homeRunSaveAsReceived:
    'Dit is een ontvangen bestand. Bij opslaan wordt een nieuw bestand gemaakt.',
  homeRunEditorOffTitle: 'De editor {name} staat uit',
  homeRunEditorOffBody:
    'Zet hem aan om dit bestand te openen. In Instellingen kun je hem weer uitzetten.',
  homeRunEditorOffConfirm: 'Aanzetten en openen',
  homeRunReceiveTitle: 'Ontvangen bestanden',
  homeRunReceiveCount: '{count} bestanden',
  homeRunReceiveClose: 'Ontvangen bestanden sluiten',
  homeRunReceiveOpen: 'Openen',
  homeRunReceivePdfOff: 'De pdf-tools staan uit',
  homeRunReceivePdfOn: 'Aanzetten en doorgaan',
  homeRunNext: 'Volgende',
  homeRunSkip: 'Overslaan',
  homeRunAccessTitle: 'Wat GenOffice gebruikt',
  homeHelpAccessTitle: 'Machtigingen en toegang',
  homeAccessFiles: 'Bestanden',
  homeAccessFilesBody:
    'De app opent alleen bestanden die je kiest, met de app deelt of vanuit een gekoppelde map opent.',
  homeAccessFolders: 'Mappen',
  homeAccessFoldersBody: 'Het tabblad Mappen toont alleen de mappen die je koppelt.',
  homeAccessCamera: 'Camera',
  homeAccessCameraAndroid:
    'Op Android gebruikt de documentscanner van Google de camera in zijn eigen scherm. GenOffice vraagt geen cameratoegang.',
  homeAccessCameraIos:
    'Op iOS gebruikt de documentscanner van Apple de camera. iOS kan bij de eerste scan om toestemming vragen.',
  homeAccessCameraBody: 'De camera wordt gebruikt om documenten te scannen.',
  homeAccessInternetBody:
    'De app maakt verbinding als je AI gebruikt of HTML met online inhoud opent. Kijk voor updates in je appwinkel.',
  homeAccessInternetAndroid:
    'Op Android kan Google onderdelen voor scannen en tekstherkenning downloaden en ontvangt Google gebruiks- en diagnosegegevens. Gescande inhoud blijft op je apparaat.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Welkomstgids',
  homeRunWelcomeTitle: 'Welkom',
  homeRunWelcomeBody:
    'Open en bewerk HWP, PDF, Markdown en meer met GenOffice. Geen account, geen advertenties, en je documenten blijven op dit apparaat.',
  homeRunStart: 'Aan de slag',
  homeRunTipEditButton: 'Tik op [Bewerken] om iets te veranderen',
  homeRunTipFlowView: 'Tik op [{view}] om op schermbreedte te lezen',
  homeRunTipFirstEdit:
    'Er wordt automatisch een herstelkopie gemaakt. Het origineel wordt opgeslagen als je op [Gereed] tikt',
  homeRunTipFirstKeyboard: 'Wijzig de tekstopmaak met [Aa]',
} as const satisfies Record<keyof typeof zh, string>

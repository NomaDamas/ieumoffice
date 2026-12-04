import type { zh } from './zh'

export const fr = {
  homeRunSaveAsReceived: 'Ce fichier a été reçu. L’enregistrement créera un nouveau fichier.',
  homeRunEditorOffTitle: 'L’éditeur {name} est désactivé',
  homeRunEditorOffBody:
    'Activez-le pour ouvrir ce fichier. Vous pourrez le désactiver à nouveau dans les paramètres.',
  homeRunEditorOffConfirm: 'Activer et ouvrir',
  homeRunReceiveTitle: 'Fichiers reçus',
  homeRunReceiveCount: '{count} fichiers',
  homeRunReceiveClose: 'Fermer les fichiers reçus',
  homeRunReceiveOpen: 'Ouvrir',
  homeRunReceivePdfOff: 'Les outils PDF sont désactivés',
  homeRunReceivePdfOn: 'Activer et continuer',
  homeRunNext: 'Suivant',
  homeRunSkip: 'Passer',
  homeRunAccessTitle: 'Ce que GenOffice utilise',
  homeHelpAccessTitle: 'Autorisations et accès',
  homeAccessFiles: 'Fichiers',
  homeAccessFilesBody:
    'L’application ouvre uniquement les fichiers que vous choisissez, que vous partagez avec elle ou qui se trouvent dans un dossier lié.',
  homeAccessFolders: 'Dossiers',
  homeAccessFoldersBody: 'L’onglet Dossiers affiche uniquement les dossiers que vous liez.',
  homeAccessCamera: 'Caméra',
  homeAccessCameraAndroid:
    'Sur Android, le scanner de documents de Google utilise la caméra sur son propre écran. GenOffice ne demande pas l’accès à la caméra.',
  homeAccessCameraIos:
    'Sur iOS, le scanner de documents d’Apple utilise la caméra. iOS peut demander votre autorisation à la première numérisation.',
  homeAccessCameraBody: 'La caméra est utilisée pour numériser un document.',
  homeAccessInternetBody:
    'L’application se connecte lorsque vous utilisez l’IA ou ouvrez un fichier HTML avec du contenu en ligne. Vérifiez les mises à jour dans votre boutique d’applications.',
  homeAccessInternetAndroid:
    'Sur Android, Google peut télécharger des composants de numérisation et de reconnaissance du texte et reçoit des données d’utilisation et de diagnostic. Le contenu numérisé reste sur votre appareil.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Guide de bienvenue',
  homeRunWelcomeTitle: 'Bienvenue',
  homeRunWelcomeBody:
    'Ouvrez et modifiez des documents HWP, PDF, Markdown et plus encore avec GenOffice. Sans compte, sans publicité, et vos documents restent sur cet appareil.',
  homeRunStart: 'Commencer',
  homeRunTipEditButton: 'Pour modifier, touchez [Modifier]',
  homeRunTipFlowView: 'Pour adapter le texte à l’écran, touchez [{view}]',
  homeRunTipFirstEdit:
    'Une copie de récupération est créée automatiquement. L’original est enregistré quand vous touchez [Terminer]',
  homeRunTipFirstKeyboard: 'Changez le style du texte avec [Aa]',
} as const satisfies Record<keyof typeof zh, string>

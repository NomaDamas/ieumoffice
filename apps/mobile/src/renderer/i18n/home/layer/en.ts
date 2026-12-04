import type { zh } from './zh'

export const en = {
  homeRunSaveAsReceived: 'This is a received file. Saving will create a new file.',
  homeRunEditorOffTitle: 'The {name} editor is turned off',
  homeRunEditorOffBody: 'Turn it on to open this file. You can turn it off again in Settings.',
  homeRunEditorOffConfirm: 'Turn on and open',
  homeRunReceiveTitle: 'Received files',
  homeRunReceiveCount: '{count} files',
  homeRunReceiveClose: 'Close received files',
  homeRunReceiveOpen: 'Open',
  homeRunReceivePdfOff: 'PDF tools are turned off',
  homeRunReceivePdfOn: 'Turn on and continue',
  homeRunNext: 'Next',
  homeRunSkip: 'Skip',
  homeRunAccessTitle: 'What GenOffice uses',
  homeHelpAccessTitle: 'Permissions and access',
  homeAccessFiles: 'Files',
  homeAccessFilesBody:
    'The app opens only files you pick, share with it, or access in a linked folder.',
  homeAccessFolders: 'Folders',
  homeAccessFoldersBody: 'The Folders tab shows only folders you link.',
  homeAccessCamera: 'Camera',
  homeAccessCameraAndroid:
    'On Android, Google\'s document scanner uses the camera on its own screen. GenOffice doesn\'t ask for camera permission.',
  homeAccessCameraIos:
    'On iOS, Apple\'s document scanner uses the camera. iOS may ask for permission the first time you scan.',
  homeAccessCameraBody: 'The camera is used when you scan a document.',
  homeAccessInternetBody:
    'The app connects when you use AI or open HTML with online content. Check for updates in your app store.',
  homeAccessInternetAndroid:
    'On Android, Google may download scan and text recognition components and receives usage and diagnostic data. Scanned content stays on your device.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Welcome guide',
  homeRunWelcomeTitle: 'Welcome',
  homeRunWelcomeBody:
    'Open and edit HWP, PDF, Markdown and more with GenOffice. No account, no ads, and your documents stay on this device.',
  homeRunStart: 'Get started',
  homeRunTipEditButton: 'To make changes, tap [Edit]',
  homeRunTipFlowView: 'To fit text to the screen, tap [{view}]',
  homeRunTipFirstEdit:
    'A recovery copy is made automatically. The original is saved when you tap [Done]',
  homeRunTipFirstKeyboard: 'Change the text style with [Aa]',
} as const satisfies Record<keyof typeof zh, string>

import type { zh } from './zh'

export const es = {
  homeRunSaveAsReceived: 'Este archivo se ha recibido. Al guardarlo se creará un archivo nuevo.',
  homeRunEditorOffTitle: 'El editor {name} está desactivado',
  homeRunEditorOffBody:
    'Actívalo para abrir este archivo. Puedes volver a desactivarlo en Ajustes.',
  homeRunEditorOffConfirm: 'Activar y abrir',
  homeRunReceiveTitle: 'Archivos recibidos',
  homeRunReceiveCount: '{count} archivos',
  homeRunReceiveClose: 'Cerrar archivos recibidos',
  homeRunReceiveOpen: 'Abrir',
  homeRunReceivePdfOff: 'Las herramientas PDF están desactivadas',
  homeRunReceivePdfOn: 'Activar y continuar',
  homeRunNext: 'Continuar',
  homeRunSkip: 'Omitir',
  homeRunAccessTitle: 'Qué usa GenOffice',
  homeHelpAccessTitle: 'Permisos y acceso',
  homeAccessFiles: 'Archivos',
  homeAccessFilesBody:
    'La aplicación solo abre los archivos que eliges, compartes con ella o abres desde una carpeta vinculada.',
  homeAccessFolders: 'Carpetas',
  homeAccessFoldersBody: 'La pestaña Carpetas solo muestra las carpetas que vinculas.',
  homeAccessCamera: 'Cámara',
  homeAccessCameraAndroid:
    'En Android, el escáner de documentos de Google usa la cámara en su propia pantalla. GenOffice no pide permiso para usarla.',
  homeAccessCameraIos:
    'En iOS, el escáner de documentos de Apple usa la cámara. iOS puede pedir permiso la primera vez que escaneas.',
  homeAccessCameraBody: 'La cámara se usa al escanear un documento.',
  homeAccessInternetBody:
    'La aplicación se conecta al usar la IA o abrir un archivo HTML con contenido en línea. Consulta las actualizaciones en tu tienda de aplicaciones.',
  homeAccessInternetAndroid:
    'En Android, Google puede descargar componentes de escaneo y reconocimiento de texto, y recibe datos de uso y diagnóstico. El contenido escaneado se queda en tu dispositivo.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Guía de bienvenida',
  homeRunWelcomeTitle: 'Te damos la bienvenida',
  homeRunWelcomeBody:
    'Abre y edita documentos HWP, PDF, Markdown y más con GenOffice. Sin cuenta, sin anuncios, y tus documentos se quedan en este dispositivo.',
  homeRunStart: 'Empezar',
  homeRunTipEditButton: 'Para hacer cambios, toca [Editar]',
  homeRunTipFlowView: 'Para leer ajustado a la pantalla, toca [{view}]',
  homeRunTipFirstEdit:
    'Se crea una copia de recuperación automáticamente. El original se guarda al tocar [Listo]',
  homeRunTipFirstKeyboard: 'Cambia el formato del texto con [Aa]',
} as const satisfies Record<keyof typeof zh, string>

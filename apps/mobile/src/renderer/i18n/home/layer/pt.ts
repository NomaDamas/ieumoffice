import type { zh } from './zh'

export const pt = {
  homeRunSaveAsReceived: 'Este ficheiro foi recebido. Ao guardar, será criado um novo ficheiro.',
  homeRunEditorOffTitle: 'O editor {name} está desativado',
  homeRunEditorOffBody:
    'Ative-o para abrir este arquivo. Você pode desativá-lo de novo nas Configurações.',
  homeRunEditorOffConfirm: 'Ativar e abrir',
  homeRunReceiveTitle: 'Arquivos recebidos',
  homeRunReceiveCount: '{count} arquivos',
  homeRunReceiveClose: 'Fechar arquivos recebidos',
  homeRunReceiveOpen: 'Abrir',
  homeRunReceivePdfOff: 'As ferramentas de PDF estão desativadas',
  homeRunReceivePdfOn: 'Ativar e continuar',
  homeRunNext: 'Avançar',
  homeRunSkip: 'Pular',
  homeRunAccessTitle: 'O que o GenOffice usa',
  homeHelpAccessTitle: 'Permissões e acesso',
  homeAccessFiles: 'Arquivos',
  homeAccessFilesBody:
    'O app só abre arquivos que você seleciona, compartilha com ele ou acessa em uma pasta vinculada.',
  homeAccessFolders: 'Pastas',
  homeAccessFoldersBody: 'A aba Pastas mostra apenas as pastas que você vincula.',
  homeAccessCamera: 'Câmera',
  homeAccessCameraAndroid:
    'No Android, o scanner de documentos do Google usa a câmera na própria tela. O GenOffice não pede permissão para usar a câmera.',
  homeAccessCameraIos:
    'No iOS, o scanner de documentos da Apple usa a câmera. O iOS pode pedir permissão na primeira vez que você digitalizar um documento.',
  homeAccessCameraBody: 'A câmera é usada para digitalizar documentos.',
  homeAccessInternetBody:
    'O app se conecta quando você usa a IA ou abre HTML com conteúdo online. Confira as atualizações na loja de aplicativos.',
  homeAccessInternetAndroid:
    'No Android, o Google pode baixar componentes de digitalização e reconhecimento de texto e recebe dados de uso e diagnóstico. O conteúdo digitalizado fica no seu dispositivo.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Guia de boas-vindas',
  homeRunWelcomeTitle: 'Boas-vindas',
  homeRunWelcomeBody:
    'Abra e edite documentos HWP, PDF, Markdown e outros com o GenOffice. Sem conta, sem anúncios, e seus documentos ficam neste aparelho.',
  homeRunStart: 'Começar',
  homeRunTipEditButton: 'Para alterar, toque em [Editar]',
  homeRunTipFlowView: 'Para ajustar o texto à tela, toque em [{view}]',
  homeRunTipFirstEdit:
    'Uma cópia de recuperação é criada automaticamente. O original é salvo quando você toca em [Concluir]',
  homeRunTipFirstKeyboard: 'Mude o formato do texto com [Aa]',
} as const satisfies Record<keyof typeof zh, string>

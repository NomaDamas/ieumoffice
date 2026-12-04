import type { zh } from './zh'

export const ru = {
  homeRunSaveAsReceived: 'Этот файл получен. При сохранении будет создан новый файл.',
  homeRunEditorOffTitle: 'Редактор «{name}» выключен',
  homeRunEditorOffBody:
    'Включите его, чтобы открыть этот файл. Выключить снова можно в настройках.',
  homeRunEditorOffConfirm: 'Включить и открыть',
  homeRunReceiveTitle: 'Полученные файлы',
  homeRunReceiveCount: 'Файлов: {count}',
  homeRunReceiveClose: 'Закрыть полученные файлы',
  homeRunReceiveOpen: 'Открыть',
  homeRunReceivePdfOff: 'Инструменты PDF выключены',
  homeRunReceivePdfOn: 'Включить и продолжить',
  homeRunNext: 'Далее',
  homeRunSkip: 'Пропустить',
  homeRunAccessTitle: 'Что использует GenOffice',
  homeHelpAccessTitle: 'Разрешения и доступ',
  homeAccessFiles: 'Файлы',
  homeAccessFilesBody:
    'Приложение открывает только выбранные вами файлы, файлы, которыми вы с ним поделились, и файлы из подключённых папок.',
  homeAccessFolders: 'Папки',
  homeAccessFoldersBody: 'На вкладке «Папки» видны только папки, которые вы подключили.',
  homeAccessCamera: 'Камера',
  homeAccessCameraAndroid:
    'На Android сканер документов Google использует камеру в собственном окне. GenOffice не запрашивает доступ к камере.',
  homeAccessCameraIos:
    'На iOS сканер документов Apple использует камеру. При первом сканировании iOS может запросить разрешение.',
  homeAccessCameraBody: 'Камера используется при сканировании документов.',
  homeAccessInternetBody:
    'Приложение подключается к интернету при использовании ИИ или открытии HTML с сетевым содержимым. Обновления можно проверить в магазине приложений.',
  homeAccessInternetAndroid:
    'На Android компания Google может загружать компоненты сканирования и распознавания текста и получает данные об использовании и диагностике. Отсканированное содержимое остаётся на устройстве.',
  homeAccessInternet: 'Интернет',
  homeRunGuideLabel: 'Знакомство с приложением',
  homeRunWelcomeTitle: 'Добро пожаловать',
  homeRunWelcomeBody:
    'Открывайте и редактируйте HWP, PDF, Markdown и другие документы в GenOffice. Без учётной записи и рекламы, а документы остаются на этом устройстве.',
  homeRunStart: 'Начать',
  homeRunTipEditButton: 'Чтобы внести изменения, нажмите [Изменить]',
  homeRunTipFlowView: 'Чтобы читать по ширине экрана, нажмите [{view}]',
  homeRunTipFirstEdit:
    'Копия для восстановления создаётся автоматически. Оригинал сохраняется, когда вы нажимаете [Готово]',
  homeRunTipFirstKeyboard: 'Меняйте оформление текста кнопкой [Aa]',
} as const satisfies Record<keyof typeof zh, string>

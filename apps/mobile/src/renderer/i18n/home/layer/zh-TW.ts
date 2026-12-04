import type { zh } from './zh'

export const zhTW = {
  homeRunSaveAsReceived: '這是接收的檔案，儲存時會建立新檔案。',
  homeRunEditorOffTitle: '{name}編輯器已停用',
  homeRunEditorOffBody: '啟用後才能開啟這個檔案。之後可以隨時在設定中再停用。',
  homeRunEditorOffConfirm: '啟用並開啟',
  homeRunReceiveTitle: '收到的檔案',
  homeRunReceiveCount: '{count} 個檔案',
  homeRunReceiveClose: '關閉收到的檔案',
  homeRunReceiveOpen: '開啟',
  homeRunReceivePdfOff: 'PDF 工具已停用',
  homeRunReceivePdfOn: '啟用並繼續',
  homeRunNext: '下一步',
  homeRunSkip: '略過',
  homeRunAccessTitle: 'GenOffice 會使用什麼',
  homeHelpAccessTitle: '權限與存取',
  homeAccessFiles: '檔案',
  homeAccessFilesBody: '應用程式只會開啟你選取、分享給應用程式或從已連結資料夾存取的檔案。',
  homeAccessFolders: '資料夾',
  homeAccessFoldersBody: '「資料夾」分頁只顯示你連結的資料夾。',
  homeAccessCamera: '相機',
  homeAccessCameraAndroid:
    '在 Android 上，Google 文件掃描器會在自己的畫面使用相機。GenOffice 不會要求相機權限。',
  homeAccessCameraIos:
    '在 iOS 上，Apple 文件掃描器會使用相機。第一次掃描時，iOS 可能會詢問相機權限。',
  homeAccessCameraBody: '掃描文件時會使用相機。',
  homeAccessInternetBody:
    '使用 AI 或開啟含有線上內容的 HTML 檔案時，應用程式會連線。可到應用程式商店查看更新。',
  homeAccessInternetAndroid:
    '在 Android 上，Google 可能下載掃描及文字辨識元件，並會收到使用與診斷資料。掃描內容會留在裝置上。',
  homeAccessInternet: '網際網路',
  homeRunGuideLabel: '入門導覽',
  homeRunWelcomeTitle: '歡迎',
  homeRunWelcomeBody:
    '用 GenOffice 開啟並編輯 HWP、PDF、Markdown 等文件。不需要帳號，沒有廣告，文件只存在這台裝置上。',
  homeRunStart: '開始使用',
  homeRunTipEditButton: '想修改時，點 [編輯]',
  homeRunTipFlowView: '想依螢幕寬度閱讀，點 [{view}]',
  homeRunTipFirstEdit: '應用程式會自動保留復原副本。點 [完成] 時才會儲存原始檔案',
  homeRunTipFirstKeyboard: '點 [Aa] 可以變更文字格式',
} as const satisfies Record<keyof typeof zh, string>

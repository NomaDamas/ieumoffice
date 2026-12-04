import type { zh } from './zh'

export const ja = {
  homeRunSaveAsReceived: '受け取ったファイルなので、保存すると新しいファイルになります。',
  homeRunEditorOffTitle: '{name}エディターがオフになっています',
  homeRunEditorOffBody: 'オンにするとこのファイルを開けます。設定からいつでもオフに戻せます。',
  homeRunEditorOffConfirm: 'オンにして開く',
  homeRunReceiveTitle: '受け取ったファイル',
  homeRunReceiveCount: '{count} 個のファイル',
  homeRunReceiveClose: '受け取ったファイルを閉じる',
  homeRunReceiveOpen: '開く',
  homeRunReceivePdfOff: 'PDF ツールがオフになっています',
  homeRunReceivePdfOn: 'オンにして続ける',
  homeRunNext: '次へ',
  homeRunSkip: 'スキップ',
  homeRunAccessTitle: 'GenOffice が使う機能',
  homeHelpAccessTitle: '権限とアクセス',
  homeAccessFiles: 'ファイル',
  homeAccessFilesBody:
    '選んだファイル、アプリに共有したファイル、または連携したフォルダー内のファイルだけを開きます。',
  homeAccessFolders: 'フォルダー',
  homeAccessFoldersBody: '「フォルダー」タブには連携したフォルダーだけが表示されます。',
  homeAccessCamera: 'カメラ',
  homeAccessCameraAndroid:
    'Android では、Google の書類スキャナーが専用画面でカメラを使います。GenOffice はカメラの権限を求めません。',
  homeAccessCameraIos:
    'iOS では、Apple の書類スキャナーがカメラを使います。初回のスキャン時に、iOS が許可を求める場合があります。',
  homeAccessCameraBody: '書類をスキャンするときにカメラを使います。',
  homeAccessInternetBody:
    'AI を使うときやオンラインの素材を含む HTML を開くときに通信します。更新はアプリストアで確認できます。',
  homeAccessInternetAndroid:
    'Android では、Google がスキャンや文字認識の機能をダウンロードする場合があり、利用状況と診断データを受け取ります。スキャンした内容は端末に残ります。',
  homeAccessInternet: 'インターネット',
  homeRunGuideLabel: 'はじめてのご案内',
  homeRunWelcomeTitle: 'ようこそ',
  homeRunWelcomeBody:
    'GenOffice で HWP・PDF・Markdown などの文書を開いて編集できます。アカウントも広告もなく、文書はこの端末の中だけに保存されます。',
  homeRunStart: 'はじめる',
  homeRunTipEditButton: '変更するには [編集] をタップ',
  homeRunTipFlowView: '画面幅に合わせて読むには [{view}] をタップ',
  homeRunTipFirstEdit:
    '復元用のコピーを自動で作ります。元のファイルは [完了] をタップしたときに保存されます',
  homeRunTipFirstKeyboard: '[Aa] で文字の書式を変更できます',
} as const satisfies Record<keyof typeof zh, string>

import type { zh } from './zh'

export const ko = {
  homeRunSaveAsReceived: '받은 파일이라 저장하면 새 파일로 저장해요.',
  homeRunEditorOffTitle: '{name} 편집기가 꺼져 있어요',
  homeRunEditorOffBody: '켜면 이 파일을 열 수 있어요. 설정에서 언제든 다시 끌 수 있어요.',
  homeRunEditorOffConfirm: '켜고 열기',
  homeRunReceiveTitle: '받은 파일',
  homeRunReceiveCount: '파일 {count}개',
  homeRunReceiveClose: '받은 파일 닫기',
  homeRunReceiveOpen: '열기',
  homeRunReceivePdfOff: 'PDF 도구가 꺼져 있어요',
  homeRunReceivePdfOn: '켜고 계속',
  homeRunNext: '다음',
  homeRunSkip: '건너뛰기',
  homeRunAccessTitle: 'GenOffice가 쓰는 것',
  homeHelpAccessTitle: '권한과 접근',
  homeAccessFiles: '파일',
  homeAccessFilesBody: '고른 파일, 다른 앱에서 받은 파일, 연결한 폴더 안의 파일만 열어요.',
  homeAccessFolders: '폴더',
  homeAccessFoldersBody: '[폴더] 탭에는 연결한 폴더만 보여요.',
  homeAccessCamera: '카메라',
  homeAccessCameraAndroid:
    'Android에서는 Google 스캐너가 자기 화면에서 카메라를 써요. GenOffice는 카메라 권한을 요청하지 않아요.',
  homeAccessCameraIos:
    'iOS에서는 Apple 스캐너가 카메라를 써요. 처음 스캔할 때 iOS가 카메라 허용을 물을 수 있어요.',
  homeAccessCameraBody: '문서를 스캔할 때 카메라를 써요.',
  homeAccessInternetBody:
    'AI를 쓰거나 인터넷 자료가 든 HTML을 열 때 인터넷에 연결해요. 업데이트는 앱 스토어에서 확인할 수 있어요.',
  homeAccessInternetAndroid:
    'Android에서는 Google이 스캔·글자 인식에 필요한 파일을 내려받을 수 있고, 사용 기록과 진단 정보를 받아요. 스캔한 내용은 기기에 남아요.',
  homeAccessInternet: '인터넷',
  homeRunGuideLabel: '처음 안내',
  homeRunWelcomeTitle: '반가워요',
  homeRunWelcomeBody:
    'GenOffice로 한글·PDF·마크다운 같은 문서를 열고 고칠 수 있어요. 계정도 광고도 없고, 문서는 이 기기에만 있어요.',
  homeRunStart: '시작하기',
  homeRunTipEditButton: '고치려면 [편집]을 누르세요',
  homeRunTipFlowView: '화면에 맞춰 읽으려면 [{view}] 단추를 누르세요',
  homeRunTipFirstEdit: '복구 사본을 자동으로 만들어요. 원본은 [완료]를 누를 때 저장돼요',
  homeRunTipFirstKeyboard: '[Aa]로 글자 모양을 바꿔요',
} as const satisfies Record<keyof typeof zh, string>

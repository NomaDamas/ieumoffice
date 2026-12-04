import type { zh } from './zh'

export const vi = {
  homeRunSaveAsReceived: 'Đây là tệp đã nhận. Khi lưu, ứng dụng sẽ tạo một tệp mới.',
  homeRunEditorOffTitle: 'Trình soạn thảo {name} đang tắt',
  homeRunEditorOffBody: 'Hãy bật lên để mở tệp này. Bạn có thể tắt lại trong Cài đặt.',
  homeRunEditorOffConfirm: 'Bật và mở',
  homeRunReceiveTitle: 'Tệp đã nhận',
  homeRunReceiveCount: '{count} tệp',
  homeRunReceiveClose: 'Đóng tệp đã nhận',
  homeRunReceiveOpen: 'Mở',
  homeRunReceivePdfOff: 'Công cụ PDF đang tắt',
  homeRunReceivePdfOn: 'Bật và tiếp tục',
  homeRunNext: 'Tiếp theo',
  homeRunSkip: 'Bỏ qua',
  homeRunAccessTitle: 'GenOffice sử dụng những gì?',
  homeHelpAccessTitle: 'Quyền và quyền truy cập',
  homeAccessFiles: 'Tệp',
  homeAccessFilesBody:
    'Ứng dụng chỉ mở tệp bạn chọn, chia sẻ với ứng dụng hoặc truy cập từ thư mục đã liên kết.',
  homeAccessFolders: 'Thư mục',
  homeAccessFoldersBody: 'Thẻ Thư mục chỉ hiển thị những thư mục bạn đã liên kết.',
  homeAccessCamera: 'Máy ảnh',
  homeAccessCameraAndroid:
    'Trên Android, trình quét tài liệu của Google dùng máy ảnh trên màn hình riêng. GenOffice không yêu cầu quyền dùng máy ảnh.',
  homeAccessCameraIos:
    'Trên iOS, trình quét tài liệu của Apple dùng máy ảnh. iOS có thể xin quyền vào lần quét đầu tiên.',
  homeAccessCameraBody: 'Máy ảnh được dùng khi bạn quét tài liệu.',
  homeAccessInternetBody:
    'Ứng dụng kết nối mạng khi bạn dùng AI hoặc mở tệp HTML có nội dung trực tuyến. Bạn có thể kiểm tra bản cập nhật trong cửa hàng ứng dụng.',
  homeAccessInternetAndroid:
    'Trên Android, Google có thể tải các thành phần quét và nhận dạng văn bản, đồng thời nhận dữ liệu sử dụng và chẩn đoán. Nội dung đã quét vẫn nằm trên thiết bị của bạn.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Hướng dẫn bắt đầu',
  homeRunWelcomeTitle: 'Chào mừng',
  homeRunWelcomeBody:
    'Mở và chỉnh sửa tài liệu HWP, PDF, Markdown và nhiều loại khác bằng GenOffice. Không cần tài khoản, không quảng cáo, tài liệu chỉ nằm trên thiết bị này.',
  homeRunStart: 'Bắt đầu',
  homeRunTipEditButton: 'Để thay đổi, chạm vào [Chỉnh sửa]',
  homeRunTipFlowView: 'Để đọc vừa chiều rộng màn hình, chạm [{view}]',
  homeRunTipFirstEdit:
    'Bản sao khôi phục được tạo tự động. Bản gốc được lưu khi bạn chạm vào [Xong]',
  homeRunTipFirstKeyboard: 'Đổi định dạng chữ bằng [Aa]',
} as const satisfies Record<keyof typeof zh, string>

import type { zh } from './zh'

export const th = {
  homeRunSaveAsReceived: 'ไฟล์นี้เป็นไฟล์ที่ได้รับ เมื่อบันทึกจะสร้างไฟล์ใหม่',
  homeRunEditorOffTitle: 'ตัวแก้ไข {name} ปิดอยู่',
  homeRunEditorOffBody: 'เปิดตัวแก้ไขเพื่อเปิดไฟล์นี้ ปิดอีกครั้งได้ในการตั้งค่า',
  homeRunEditorOffConfirm: 'เปิดใช้และเปิดไฟล์',
  homeRunReceiveTitle: 'ไฟล์ที่ได้รับ',
  homeRunReceiveCount: '{count} ไฟล์',
  homeRunReceiveClose: 'ปิดไฟล์ที่ได้รับ',
  homeRunReceiveOpen: 'เปิด',
  homeRunReceivePdfOff: 'เครื่องมือ PDF ปิดอยู่',
  homeRunReceivePdfOn: 'เปิดใช้และทำต่อ',
  homeRunNext: 'ถัดไป',
  homeRunSkip: 'ข้าม',
  homeRunAccessTitle: 'สิ่งที่ GenOffice ใช้',
  homeHelpAccessTitle: 'สิทธิ์และการเข้าถึง',
  homeAccessFiles: 'ไฟล์',
  homeAccessFilesBody: 'แอปเปิดเฉพาะไฟล์ที่คุณเลือก แชร์ให้แอป หรือเปิดจากโฟลเดอร์ที่เชื่อมไว้',
  homeAccessFolders: 'โฟลเดอร์',
  homeAccessFoldersBody: 'แท็บโฟลเดอร์แสดงเฉพาะโฟลเดอร์ที่คุณเชื่อมไว้',
  homeAccessCamera: 'กล้อง',
  homeAccessCameraAndroid:
    'บน Android ตัวสแกนเอกสารของ Google ใช้กล้องในหน้าจอของตัวเอง GenOffice ไม่ขอสิทธิ์ใช้กล้อง',
  homeAccessCameraIos:
    'บน iOS ตัวสแกนเอกสารของ Apple ใช้กล้อง และ iOS อาจขอสิทธิ์เมื่อคุณสแกนครั้งแรก',
  homeAccessCameraBody: 'กล้องจะทำงานเมื่อคุณสแกนเอกสาร',
  homeAccessInternetBody:
    'แอปเชื่อมต่ออินเทอร์เน็ตเมื่อคุณใช้ AI หรือเปิดไฟล์ HTML ที่มีเนื้อหาออนไลน์ ตรวจสอบอัปเดตได้ในร้านค้าแอป',
  homeAccessInternetAndroid:
    'บน Android Google อาจดาวน์โหลดส่วนประกอบสำหรับสแกนและจดจำข้อความ และจะได้รับข้อมูลการใช้งานและการวินิจฉัย เนื้อหาที่สแกนจะอยู่บนอุปกรณ์ของคุณ',
  homeAccessInternet: 'อินเทอร์เน็ต',
  homeRunGuideLabel: 'คำแนะนำเริ่มต้น',
  homeRunWelcomeTitle: 'ยินดีต้อนรับ',
  homeRunWelcomeBody:
    'เปิดและแก้ไขเอกสาร HWP, PDF, Markdown และอื่นๆ ด้วย GenOffice ไม่ต้องมีบัญชี ไม่มีโฆษณา และเอกสารอยู่บนอุปกรณ์นี้เท่านั้น',
  homeRunStart: 'เริ่มใช้งาน',
  homeRunTipEditButton: 'ถ้าต้องการแก้ไข ให้แตะ [แก้ไข]',
  homeRunTipFlowView: 'หากต้องการอ่านให้พอดีหน้าจอ ให้แตะ [{view}]',
  homeRunTipFirstEdit: 'แอปจะสร้างสำเนากู้คืนให้อัตโนมัติ ต้นฉบับจะบันทึกเมื่อแตะ [เสร็จสิ้น]',
  homeRunTipFirstKeyboard: 'เปลี่ยนรูปแบบตัวอักษรด้วย [Aa]',
} as const satisfies Record<keyof typeof zh, string>

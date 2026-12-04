import type { zh } from './zh'

export const ar = {
  homeRunSaveAsReceived: 'هذا ملف مستلَم. عند الحفظ سيُنشأ ملف جديد.',
  homeRunEditorOffTitle: 'محرر {name} متوقف',
  homeRunEditorOffBody: 'شغّله لفتح هذا الملف. يمكنك إيقافه مرة أخرى من الإعدادات.',
  homeRunEditorOffConfirm: 'التشغيل والفتح',
  homeRunReceiveTitle: 'الملفات المستلمة',
  homeRunReceiveCount: 'عدد الملفات: {count}',
  homeRunReceiveClose: 'إغلاق الملفات المستلمة',
  homeRunReceiveOpen: 'فتح',
  homeRunReceivePdfOff: 'أدوات PDF متوقفة',
  homeRunReceivePdfOn: 'التشغيل والمتابعة',
  homeRunNext: 'التالي',
  homeRunSkip: 'تخطٍّ',
  homeRunAccessTitle: 'ما يستخدمه GenOffice',
  homeHelpAccessTitle: 'الأذونات والوصول',
  homeAccessFiles: 'الملفات',
  homeAccessFilesBody:
    'لا يفتح التطبيق إلا الملفات التي تختارها أو تشاركها معه أو تصل إليها في مجلد مرتبط.',
  homeAccessFolders: 'المجلدات',
  homeAccessFoldersBody: 'تعرض علامة تبويب المجلدات المجلدات التي تربطها فقط.',
  homeAccessCamera: 'الكاميرا',
  homeAccessCameraAndroid:
    'على Android، يستخدم ماسح المستندات من Google الكاميرا في شاشته الخاصة. لا يطلب GenOffice إذن الكاميرا.',
  homeAccessCameraIos:
    'على iOS، يستخدم ماسح المستندات من Apple الكاميرا. قد يطلب iOS الإذن عند المسح لأول مرة.',
  homeAccessCameraBody: 'تُستخدم الكاميرا عند مسح مستند ضوئيًا.',
  homeAccessInternetBody:
    'يتصل التطبيق بالإنترنت عند استخدام الذكاء الاصطناعي أو فتح ملف HTML يتضمن محتوى عبر الإنترنت. تحقّق من التحديثات في متجر التطبيقات.',
  homeAccessInternetAndroid:
    'على Android، قد تنزّل Google مكوّنات للمسح والتعرّف على النصوص، وتتلقى بيانات الاستخدام والتشخيص. يبقى المحتوى الممسوح على جهازك.',
  homeAccessInternet: 'الإنترنت',
  homeRunGuideLabel: 'دليل البدء',
  homeRunWelcomeTitle: 'مرحبًا بك',
  homeRunWelcomeBody:
    'افتح مستندات HWP وPDF وMarkdown وغيرها وعدّلها باستخدام GenOffice. بلا حساب ولا إعلانات، وتبقى مستنداتك على هذا الجهاز.',
  homeRunStart: 'ابدأ',
  homeRunTipEditButton: 'لإجراء تغييرات، اضغط [تحرير]',
  homeRunTipFlowView: 'لقراءة النص بمقاس الشاشة، اضغط [{view}]',
  homeRunTipFirstEdit: 'تُنشأ نسخة استرداد تلقائيًا. يُحفظ الأصل عند الضغط على [تم]',
  homeRunTipFirstKeyboard: 'غيّر تنسيق النص باستخدام [Aa]',
} as const satisfies Record<keyof typeof zh, string>

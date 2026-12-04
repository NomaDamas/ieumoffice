import type { zh } from './zh'

export const he = {
  homeRunSaveAsReceived: 'זהו קובץ שהתקבל. השמירה תיצור קובץ חדש.',
  homeRunEditorOffTitle: 'עורך {name} כבוי',
  homeRunEditorOffBody: 'הפעילו אותו כדי לפתוח את הקובץ הזה. אפשר לכבות אותו שוב בהגדרות.',
  homeRunEditorOffConfirm: 'הפעלה ופתיחה',
  homeRunReceiveTitle: 'קבצים שהתקבלו',
  homeRunReceiveCount: '{count} קבצים',
  homeRunReceiveClose: 'סגירת הקבצים שהתקבלו',
  homeRunReceiveOpen: 'פתיחה',
  homeRunReceivePdfOff: 'כלי ה-PDF כבויים',
  homeRunReceivePdfOn: 'הפעלה והמשך',
  homeRunNext: 'הבא',
  homeRunSkip: 'דילוג',
  homeRunAccessTitle: 'במה GenOffice משתמש',
  homeHelpAccessTitle: 'הרשאות וגישה',
  homeAccessFiles: 'קבצים',
  homeAccessFilesBody:
    'האפליקציה פותחת רק קבצים שבחרת, ששיתפת איתה או שפתחת מתוך תיקייה מקושרת.',
  homeAccessFolders: 'תיקיות',
  homeAccessFoldersBody: 'הלשונית ״תיקיות״ מציגה רק את התיקיות שקישרת.',
  homeAccessCamera: 'מצלמה',
  homeAccessCameraAndroid:
    'ב-Android, סורק המסמכים של Google משתמש במצלמה במסך משלו. GenOffice לא מבקש הרשאת מצלמה.',
  homeAccessCameraIos:
    'ב-iOS, סורק המסמכים של Apple משתמש במצלמה. iOS עשוי לבקש הרשאה בסריקה הראשונה.',
  homeAccessCameraBody: 'המצלמה משמשת לסריקת מסמכים.',
  homeAccessInternetBody:
    'האפליקציה מתחברת לאינטרנט בעת שימוש ב-AI או בפתיחת HTML עם תוכן מקוון. אפשר לבדוק עדכונים בחנות האפליקציות.',
  homeAccessInternetAndroid:
    'ב-Android, Google עשויה להוריד רכיבי סריקה וזיהוי טקסט ומקבלת נתוני שימוש ואבחון. התוכן הסרוק נשאר במכשיר שלך.',
  homeAccessInternet: 'אינטרנט',
  homeRunGuideLabel: 'מדריך פתיחה',
  homeRunWelcomeTitle: 'ברוכים הבאים',
  homeRunWelcomeBody:
    'פותחים ועורכים מסמכי HWP, PDF, Markdown ועוד עם GenOffice. בלי חשבון, בלי פרסומות, והמסמכים נשארים במכשיר הזה.',
  homeRunStart: 'מתחילים',
  homeRunTipEditButton: 'כדי לשנות, הקישו על [ערוך]',
  homeRunTipFlowView: 'לקריאה מותאמת למסך, הקישו על [{view}]',
  homeRunTipFirstEdit: 'עותק שחזור נוצר אוטומטית. המקור נשמר כשמקישים על [סיום]',
  homeRunTipFirstKeyboard: 'משנים את עיצוב הטקסט עם [Aa]',
} as const satisfies Record<keyof typeof zh, string>

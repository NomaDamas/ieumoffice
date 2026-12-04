import type { zh } from './zh'

export const hi = {
  homeRunSaveAsReceived: 'यह प्राप्त फ़ाइल है। सहेजने पर एक नई फ़ाइल बनेगी।',
  homeRunEditorOffTitle: '{name} एडिटर बंद है',
  homeRunEditorOffBody:
    'इस फ़ाइल को खोलने के लिए इसे चालू करें। आप इसे सेटिंग्स में फिर से बंद कर सकते हैं।',
  homeRunEditorOffConfirm: 'चालू करें और खोलें',
  homeRunReceiveTitle: 'प्राप्त फ़ाइलें',
  homeRunReceiveCount: '{count} फ़ाइलें',
  homeRunReceiveClose: 'प्राप्त फ़ाइलें बंद करें',
  homeRunReceiveOpen: 'खोलें',
  homeRunReceivePdfOff: 'PDF टूल बंद हैं',
  homeRunReceivePdfOn: 'चालू करें और जारी रखें',
  homeRunNext: 'आगे',
  homeRunSkip: 'छोड़ें',
  homeRunAccessTitle: 'GenOffice किन चीज़ों का इस्तेमाल करता है',
  homeHelpAccessTitle: 'अनुमतियाँ और ऐक्सेस',
  homeAccessFiles: 'फ़ाइलें',
  homeAccessFilesBody:
    'ऐप सिर्फ़ वे फ़ाइलें खोलता है जिन्हें आप चुनते हैं, ऐप के साथ शेयर करते हैं या जुड़े फ़ोल्डर से खोलते हैं।',
  homeAccessFolders: 'फ़ोल्डर',
  homeAccessFoldersBody: 'फ़ोल्डर टैब में सिर्फ़ आपके जोड़े हुए फ़ोल्डर दिखते हैं।',
  homeAccessCamera: 'कैमरा',
  homeAccessCameraAndroid:
    'Android पर Google का दस्तावेज़ स्कैनर अपनी स्क्रीन पर कैमरे का इस्तेमाल करता है। GenOffice कैमरे की अनुमति नहीं माँगता।',
  homeAccessCameraIos:
    'iOS पर Apple का दस्तावेज़ स्कैनर कैमरे का इस्तेमाल करता है। पहली बार स्कैन करने पर iOS अनुमति माँग सकता है।',
  homeAccessCameraBody: 'दस्तावेज़ स्कैन करते समय कैमरे का इस्तेमाल होता है।',
  homeAccessInternetBody:
    'AI का इस्तेमाल करने या ऑनलाइन सामग्री वाली HTML फ़ाइल खोलने पर ऐप इंटरनेट से जुड़ता है। अपडेट के लिए अपना ऐप स्टोर देखें।',
  homeAccessInternetAndroid:
    'Android पर Google स्कैन और टेक्स्ट पहचान के लिए ज़रूरी हिस्से डाउनलोड कर सकता है। उसे इस्तेमाल और गड़बड़ी की जाँच से जुड़े आँकड़े मिलते हैं। स्कैन की गई सामग्री आपके डिवाइस पर रहती है।',
  homeAccessInternet: 'इंटरनेट',
  homeRunGuideLabel: 'शुरुआती गाइड',
  homeRunWelcomeTitle: 'स्वागत है',
  homeRunWelcomeBody:
    'GenOffice से HWP, PDF, Markdown और दूसरे दस्तावेज़ खोलें और संपादित करें। न खाता, न विज्ञापन, और आपके दस्तावेज़ इसी डिवाइस पर रहते हैं।',
  homeRunStart: 'शुरू करें',
  homeRunTipEditButton: 'बदलाव करने के लिए [संपादित करें] पर टैप करें',
  homeRunTipFlowView: 'स्क्रीन के हिसाब से पढ़ने के लिए [{view}] पर टैप करें',
  homeRunTipFirstEdit:
    'रिकवरी कॉपी अपने आप बनती है। मूल फ़ाइल तब सहेजी जाती है जब आप [पूर्ण] पर टैप करते हैं',
  homeRunTipFirstKeyboard: '[Aa] से टेक्स्ट का फ़ॉर्मैट बदलें',
} as const satisfies Record<keyof typeof zh, string>

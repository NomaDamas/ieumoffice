import type { zh } from './zh'

export const cs = {
  homeRunSaveAsReceived: 'Tento soubor byl přijat. Při uložení se vytvoří nový soubor.',
  homeRunEditorOffTitle: 'Editor {name} je vypnutý',
  homeRunEditorOffBody:
    'Zapněte ho, abyste mohli tento soubor otevřít. Znovu ho vypnete v nastavení.',
  homeRunEditorOffConfirm: 'Zapnout a otevřít',
  homeRunReceiveTitle: 'Přijaté soubory',
  homeRunReceiveCount: 'Souborů: {count}',
  homeRunReceiveClose: 'Zavřít přijaté soubory',
  homeRunReceiveOpen: 'Otevřít',
  homeRunReceivePdfOff: 'Nástroje PDF jsou vypnuté',
  homeRunReceivePdfOn: 'Zapnout a pokračovat',
  homeRunNext: 'Další',
  homeRunSkip: 'Přeskočit',
  homeRunAccessTitle: 'Co GenOffice používá',
  homeHelpAccessTitle: 'Oprávnění a přístup',
  homeAccessFiles: 'Soubory',
  homeAccessFilesBody:
    'Aplikace otevírá pouze soubory, které vyberete, sdílíte s ní nebo otevřete z připojené složky.',
  homeAccessFolders: 'Složky',
  homeAccessFoldersBody: 'Karta Složky zobrazuje pouze složky, které připojíte.',
  homeAccessCamera: 'Fotoaparát',
  homeAccessCameraAndroid:
    'V Androidu používá skener dokumentů od Googlu fotoaparát na vlastní obrazovce. GenOffice o přístup k fotoaparátu nežádá.',
  homeAccessCameraIos:
    'V iOS používá skener dokumentů od Applu fotoaparát. Při prvním skenování vás iOS může požádat o povolení.',
  homeAccessCameraBody: 'Fotoaparát se používá při skenování dokumentů.',
  homeAccessInternetBody:
    'Aplikace se připojuje k internetu, když používáte AI nebo otevřete HTML s online obsahem. Aktualizace najdete v obchodě s aplikacemi.',
  homeAccessInternetAndroid:
    'V Androidu může Google stáhnout součásti pro skenování a rozpoznávání textu a dostává údaje o používání a diagnostice. Naskenovaný obsah zůstává v zařízení.',
  homeAccessInternet: 'Internet',
  homeRunGuideLabel: 'Úvodní průvodce',
  homeRunWelcomeTitle: 'Vítejte',
  homeRunWelcomeBody:
    'V GenOffice otevřete a upravíte dokumenty HWP, PDF, Markdown a další. Bez účtu, bez reklam a dokumenty zůstávají v tomto zařízení.',
  homeRunStart: 'Začít',
  homeRunTipEditButton: 'Chcete-li provést změny, klepněte na [Upravit]',
  homeRunTipFlowView: 'Pro čtení přizpůsobené obrazovce klepněte na [{view}]',
  homeRunTipFirstEdit:
    'Kopie pro obnovení se vytváří automaticky. Originál se uloží, když klepnete na [Hotovo]',
  homeRunTipFirstKeyboard: 'Formát textu změníte tlačítkem [Aa]',
} as const satisfies Record<keyof typeof zh, string>

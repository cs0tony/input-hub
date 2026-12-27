import i18n from "i18next";
import { initReactI18next } from "react-i18next";
// 与 AppSettingsPanel 中的语言选择列表同序。
import zhCN from "./locales/zh-CN.json";
import en from "./locales/en.json";
import zhTW from "./locales/zh-TW.json";
import ja from "./locales/ja.json";
import ko from "./locales/ko.json";
import ru from "./locales/ru.json";
import ptBR from "./locales/pt-BR.json";
import de from "./locales/de.json";
import es from "./locales/es.json";
import tr from "./locales/tr.json";
import it from "./locales/it.json";
import ar from "./locales/ar.json";
import th from "./locales/th.json";

i18n.use(initReactI18next).init({
  resources: {
    "zh-CN": { translation: zhCN },
    en: { translation: en },
    "zh-TW": { translation: zhTW },
    ja: { translation: ja },
    ko: { translation: ko },
    ru: { translation: ru },
    "pt-BR": { translation: ptBR },
    de: { translation: de },
    es: { translation: es },
    tr: { translation: tr },
    it: { translation: it },
    ar: { translation: ar },
    th: { translation: th },
  },
  lng: "zh-CN",
  fallbackLng: "zh-CN",
  interpolation: { escapeValue: false },
});

export default i18n;

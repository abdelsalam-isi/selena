import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import ar from "./locales/ar.json";
import en from "./locales/en.json";

// English by default; Arabic with RTL (Desktop ships both — PLAN.md §10, C6).
// No hard-coded strings in components: every UI string comes from here.
void i18n.use(initReactI18next).init({
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  lng: "en",
  resources: {
    ar: { translation: ar },
    en: { translation: en },
  },
});

export default i18n;

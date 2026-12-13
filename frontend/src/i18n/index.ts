import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import id from './locales/id.json'

const savedLang = (() => {
  try {
    const val = localStorage.getItem('hv_lang')
    return val === 'en' ? 'en' : 'id'
  } catch {
    return 'id'
  }
})()

i18n.use(initReactI18next).init({
  resources: {
    id: { translation: id },
    en: { translation: en },
  },
  lng: savedLang,
  fallbackLng: 'id',
  interpolation: {
    escapeValue: false,
  },
})

export default i18n

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePersisted } from '../comic/usePersisted'
import { zhCN } from './locales/zh-CN'
import { enUS } from './locales/en-US'
import { zhTW } from './locales/zh-TW'
import { jaJP } from './locales/ja-JP'
import { koKR } from './locales/ko-KR'
import { esES } from './locales/es-ES'
import { frFR } from './locales/fr-FR'
import { deDE } from './locales/de-DE'
import { itIT } from './locales/it-IT'
import { ptBR } from './locales/pt-BR'
import { ruRU } from './locales/ru-RU'

/** 「跟随系统」或具体语言代码 */
export type LocaleSetting =
  | 'system'
  | 'zh-CN'
  | 'zh-TW'
  | 'en-US'
  | 'ja-JP'
  | 'ko-KR'
  | 'es-ES'
  | 'fr-FR'
  | 'de-DE'
  | 'it-IT'
  | 'pt-BR'
  | 'ru-RU'

export type ResolvedLocale = Exclude<LocaleSetting, 'system'>

/** 语言选择项（语言名用其母语显示，便于用户识别） */
export const LOCALE_OPTIONS: { value: ResolvedLocale; label: string }[] = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en-US', label: 'English' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'es-ES', label: 'Español' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'it-IT', label: 'Italiano' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'ru-RU', label: 'Русский' }
]

const LANG_KEY = 'easycomic:language'

/** 尚未提供词典的语言先回退到英文（避免空白） */
const DICTS: Partial<Record<ResolvedLocale, Record<string, string>>> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'en-US': enUS,
  'ja-JP': jaJP,
  'ko-KR': koKR,
  'es-ES': esES,
  'fr-FR': frFR,
  'de-DE': deDE,
  'it-IT': itIT,
  'pt-BR': ptBR,
  'ru-RU': ruRU
}

/** 单个 locale 字符串 → 应用支持的语言（不匹配返回 null） */
export function mapLocale(raw: string | null | undefined): ResolvedLocale | null {
  if (!raw) return null
  const l = raw.toLowerCase()
  if (l.startsWith('zh')) return l.includes('tw') || l.includes('hk') || l.includes('hant') ? 'zh-TW' : 'zh-CN'
  if (l.startsWith('ja')) return 'ja-JP'
  if (l.startsWith('ko')) return 'ko-KR'
  if (l.startsWith('es')) return 'es-ES'
  if (l.startsWith('fr')) return 'fr-FR'
  if (l.startsWith('de')) return 'de-DE'
  if (l.startsWith('it')) return 'it-IT'
  if (l.startsWith('pt')) return 'pt-BR'
  if (l.startsWith('ru')) return 'ru-RU'
  if (l.startsWith('en')) return 'en-US'
  return null
}

/** 系统语言 → 应用支持的语言；不在列表内回退英文 */
export function resolveSystemLocale(): ResolvedLocale {
  if (typeof window !== 'undefined') {
    try {
      const raw = (window as any).electronAPI?.app?.getSystemLocaleSync?.()
      const mapped = mapLocale(raw)
      if (mapped) return mapped
    } catch { /* fall through */ }
  }
  if (typeof navigator === 'undefined') return 'en-US'
  const list = [navigator.language, ...(navigator.languages ?? [])].filter(Boolean)
  for (const raw of list) {
    const mapped = mapLocale(raw)
    if (mapped) return mapped
  }
  return 'en-US'
}

export type TFn = (key: string, params?: Record<string, string | number>) => string

interface I18nValue {
  /** 当前生效的语言（已解析 system） */
  locale: ResolvedLocale
  /** 用户设置（可能是 system） */
  setting: LocaleSetting
  setLocale: (next: LocaleSetting) => void
  t: TFn
}

const I18nContext = createContext<I18nValue>({
  locale: 'zh-CN',
  setting: 'system',
  setLocale: () => {},
  t: (key) => key
})

export function I18nProvider({ children }: { children: ReactNode }) {
  const { value: setting, setValue: setSetting } = usePersisted<LocaleSetting>(LANG_KEY, 'system')
  // 优先使用主进程 app.getSystemLocale()（不受开发模式 --lang=en-US 影响）
  const [systemLocale, setSystemLocale] = useState<ResolvedLocale>(() => resolveSystemLocale())
  useEffect(() => {
    const api = (window as any).electronAPI?.app
    api?.getSystemLocale?.()
      .then((raw: string) => {
        const mapped = mapLocale(raw)
        if (mapped) setSystemLocale(mapped)
      })
      .catch(() => { /* 保持 navigator 兜底 */ })
  }, [])
  const locale: ResolvedLocale = setting === 'system' ? systemLocale : setting

  const setLocale = useCallback((next: LocaleSetting) => setSetting(next), [setSetting])

  const t = useCallback<TFn>((key, params) => {
    const dict = DICTS[locale] ?? enUS
    // 非中文语言缺词时优先回退英文，再回退简中源文案
    let text = dict[key] ?? (locale === 'zh-CN' || locale === 'zh-TW' ? zhCN[key] : enUS[key]) ?? zhCN[key] ?? key
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.split(`{${k}}`).join(String(v))
      }
    }
    return text
  }, [locale])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  const value = useMemo(() => ({ locale, setting, setLocale, t }), [locale, setting, setLocale, t])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  return useContext(I18nContext)
}

/** 仅需要翻译函数时的简写 */
export function useT(): TFn {
  return useContext(I18nContext).t
}

import type { Label } from '../config/types'

/** Built-in UI strings. Config `i18n.overrides` can replace any of them. Add every string here, never inline. */
export const MESSAGES = {
  'app.title': { vi: 'HR-Base', en: 'HR-Base' },
  'lang.switch': { vi: 'Ngôn ngữ', en: 'Language' },
  'lang.vi': { vi: 'Tiếng Việt', en: 'Vietnamese' },
  'lang.en': { vi: 'Tiếng Anh', en: 'English' },
  'money.unit': { vi: 'Đơn vị tiền', en: 'Money unit' },
} as const satisfies Record<string, Label>

export type MessageKey = keyof typeof MESSAGES

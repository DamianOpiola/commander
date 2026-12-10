// Report messages: every line carries an i18n key + params (rendered in the reader's language by the UI)
// and `text`, the Polish rendering, kept for older saves and for code that reads plain text.
import { t, type Params } from '../i18n';
import type { Message } from './types';

export function mkMsg(country: number, key: string, params: Params = {}, kind: Message['kind'] = 'info'): Message {
  return { country, text: t(key, params, 'pl'), kind, key, params };
}

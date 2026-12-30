import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** A count with thousands separators, e.g. "1,460". */
export function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

/** A count with its noun, e.g. `plural(1, 'item', 'items')` is "1 item". */
export function plural(count: number, one: string, many: string): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

const conjunction = new Intl.ListFormat('en', { type: 'conjunction' });

/** Words in a sentence, e.g. "Authors, Categories, and Tags". Repeated ones count once. */
export function listText(words: readonly string[]): string {
  return conjunction.format(new Set(words));
}

/** The names of collections in a sentence. */
export function listNames(entries: readonly { readonly name: string }[]): string {
  return listText(entries.map(({ name }) => name));
}

/** "12 items", or "3 of 12 items" when only some are shown. */
export function shownCount(shown: number, total: number, one: string, many: string): string {
  return shown === total
    ? plural(total, one, many)
    : `${formatCount(shown)} of ${plural(total, one, many)}`;
}

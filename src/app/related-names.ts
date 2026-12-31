import type { CollectionSnapshot, ContentItem } from '../domain';
import { normalizedText } from '../explorer-core';
import { itemDisplayLabel } from './content-item-presentation';
import { matchesTerms, searchTerms } from './picker-list';

/** A name that items of a related collection have; several items can share it. */
export interface RelatedName {
  readonly name: string;
  readonly itemCount: number;
}

/** The names a relationship field's "is" and "is not" can compare with. */
export interface RelatedNameList {
  /** Each name once, in alphabetical order. */
  readonly names: readonly RelatedName[];
  /** Whether the text is an item's name or ZUID, or a comma-separated list of them. */
  readonly recognizes: (text: string) => boolean;
}

const listsBySnapshot = new WeakMap<CollectionSnapshot, RelatedNameList>();

/** The names of a loaded collection's items. A partial collection recognizes any text. */
export function relatedNameList(snapshot: CollectionSnapshot): RelatedNameList {
  const cached = listsBySnapshot.get(snapshot);
  if (cached) return cached;
  const list = createRelatedNameList(snapshot);
  listsBySnapshot.set(snapshot, list);
  return list;
}

function createRelatedNameList({ items, partial }: CollectionSnapshot): RelatedNameList {
  const counts = new Map<string, number>();
  for (const item of items) {
    const name = itemDisplayLabel(item);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const collator = new Intl.Collator(undefined, { numeric: true });
  const names = [...counts]
    .map(([name, itemCount]): RelatedName => ({ name, itemCount }))
    .sort((left, right) => collator.compare(left.name, right.name));
  const known = new Set(
    [...counts.keys(), ...items.map(({ id }: ContentItem) => id)].map(normalizedText),
  );
  const isKnown = (text: string) => known.has(normalizedText(text));
  return {
    names,
    recognizes: (text) => partial || isKnown(text) || text.split(',').every(isKnown),
  };
}

/** The names that hold every word of `text`, those that start with it first, at most `limit`. */
export function suggestedNames(
  { names }: RelatedNameList,
  text: string,
  limit: number,
): readonly RelatedName[] {
  const terms = searchTerms(text);
  const matches = names.filter(({ name }) => matchesTerms(terms, [name]));
  const start = text.trim().toLocaleLowerCase();
  const leads = ({ name }: RelatedName) => name.toLocaleLowerCase().startsWith(start);
  return [...matches.filter(leads), ...matches.filter((match) => !leads(match))].slice(0, limit);
}

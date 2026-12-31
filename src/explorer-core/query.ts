import type {
  CollectionNodeId,
  CollectionSnapshot,
  ContentItem,
  FieldPath,
  ItemZuid,
  ModelZuid,
  PublicationState,
  Scalar,
  SortState,
  ViewFilter,
} from '../domain';
import { decodeHtmlEntities } from './html-entities';

export type ResolvedFieldValue =
  | { readonly kind: 'missing' }
  | { readonly kind: 'null' }
  | { readonly kind: 'scalar'; readonly value: Scalar }
  | { readonly kind: 'structured'; readonly value: object }
  | { readonly kind: 'invalid' };

export interface FilterCondition {
  readonly fieldPath: FieldPath;
  readonly operator: ViewFilter['operator'];
  readonly value?: unknown;
}

/**
 * The field path filters use for an item's publication state. The state comes from the graph,
 * not from the item, so `resolveFieldPath` never finds it.
 */
export const publicationFieldPath: FieldPath = ['$publication'];

/** Whether the filter tests publication state rather than item content. */
export function isPublicationFilter(filter: Pick<ViewFilter, 'fieldPath'>): boolean {
  return filter.fieldPath.length === 1 && filter.fieldPath[0] === publicationFieldPath[0];
}

/**
 * Every text a relationship field reads as: the ZUIDs it stores and the names of those items, each
 * alone and as the whole list. Undefined for any other field, which reads as its stored value.
 */
export type RelatedTexts = (
  nodeId: CollectionNodeId,
  item: ContentItem,
  fieldName: string,
) => readonly string[] | undefined;

export interface ExplorerGraphInput {
  readonly rootNodeId: CollectionNodeId;
  readonly snapshots: ReadonlyMap<CollectionNodeId, CollectionSnapshot>;
  readonly childrenByNode: ReadonlyMap<CollectionNodeId, readonly CollectionNodeId[]>;
  readonly relationshipsByChildNode: ReadonlyMap<
    CollectionNodeId,
    ReadonlyMap<ItemZuid, readonly ItemZuid[]>
  >;
  readonly relatedTexts?: RelatedTexts;
}

export interface ExplorerGraph {
  readonly rootNodeId: CollectionNodeId;
  snapshot(nodeId: CollectionNodeId): CollectionSnapshot;
  childNodeIds(nodeId: CollectionNodeId): readonly CollectionNodeId[];
  relatedItemIds(childNodeId: CollectionNodeId, parentItemId: ItemZuid): readonly ItemZuid[];
  /** Undefined while the publication state of the node's items is not known. */
  publicationState(item: ContentItem, nodeId: CollectionNodeId): PublicationState | undefined;
  /** Models whose publication state couldn't load. */
  readonly failedPublications: ReadonlySet<ModelZuid>;
  readonly relatedTexts: RelatedTexts;
}

/** The item's state from its latest saved version and the version live now, if any. */
export function publicationStateOf(
  latestVersion: number | undefined,
  publishedVersion: number | undefined,
): PublicationState | undefined {
  if (latestVersion === undefined) return undefined;
  if (publishedVersion === undefined) return 'not-published';
  return publishedVersion < latestVersion ? 'unpublished-changes' : 'published';
}

const missing: ResolvedFieldValue = { kind: 'missing' };
const invalid: ResolvedFieldValue = { kind: 'invalid' };

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function isScalar(value: unknown): value is Scalar {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

export function resolveFieldPath(item: ContentItem, path: FieldPath): ResolvedFieldValue {
  const [head, ...tail] = path;
  if (!head) return invalid;

  let value: unknown;
  if (head === 'id') value = item.id;
  else if (head === 'fields') value = item.fields;
  else if (head === 'metadata') value = item.metadata;
  else if (head === 'raw') value = item.raw;
  else if (hasOwn(item.fields, head)) value = item.fields[head];
  else if (hasOwn(item.metadata, head)) value = item.metadata[head];
  else return missing;

  for (const segment of tail) {
    if (value === null) return invalid;
    if (typeof value !== 'object' || Array.isArray(value)) return invalid;
    if (!hasOwn(value, segment)) return missing;
    value = (value as Readonly<Record<string, unknown>>)[segment];
  }

  if (value === undefined) return missing;
  if (value === null) return { kind: 'null' };
  if (isScalar(value)) return { kind: 'scalar', value };
  if (typeof value === 'object') return { kind: 'structured', value };
  return invalid;
}

/** The text a value shows: tags dropped, character references decoded, whitespace collapsed. */
export function stripHtml(value: string): string {
  return (
    decodeHtmlEntities(value.replace(/<[^>]*>/g, ' '))
      // Skips the single spaces, which are most of the whitespace and stay as they are.
      .replace(/\s{2,}|[^\S ]/g, ' ')
      .trim()
  );
}

// Content that rich text can hold without any words.
const wordlessContent = /<(?:img|iframe|video|audio|embed|object)\b/i;

/** Whether text has nothing in it, like an editor's `<p>&nbsp;</p>`. */
export function isBlankText(value: string): boolean {
  // Editors pad empty lines with zero-width spaces.
  const text = value.replaceAll('\u200b', '').trim();
  if (text === '') return true;
  // Blank markup starts with a tag or a character reference, so other text needs no parsing.
  if (!/^[<&]/.test(text)) return false;
  return stripHtml(text) === '' && !wordlessContent.test(text);
}

export function normalizedText(value: string): string {
  return stripHtml(value).toLowerCase();
}

function isEmpty(value: ResolvedFieldValue): boolean {
  return (
    value.kind === 'missing' ||
    value.kind === 'null' ||
    (value.kind === 'scalar' && typeof value.value === 'string' && isBlankText(value.value))
  );
}

/**
 * The identity of an option value. Zesty sends `value → label` options as strings while items
 * may store numbers or booleans, e.g. `1` for the option `'1'`, so both compare as text.
 */
export function optionKey(value: Scalar): string {
  return String(value);
}

/** What a yes/no field says: Zesty stores 1 and 0, as numbers or text, and some APIs booleans. */
export function yesNoValue(value: unknown): boolean | undefined {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return undefined;
}

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;
const datePrefixPattern = /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/;

/** Whether `value` is a calendar day without a time, e.g. `2026-01-31`. */
export function isDateOnly(value: unknown): value is string {
  return typeof value === 'string' && dateOnlyPattern.test(value);
}

// Zesty dates and datetimes are strings like `2026-01-31 12:00:00`. A date-only operand compares
// with the day of a date value, so "on D" matches any time that day and "after D" skips day D.
// A number operand compares with the number in a text value, as Zesty stores a currency.
function atOperandPrecision(value: Scalar, operand: unknown): Scalar {
  if (typeof operand === 'number' && typeof value === 'string' && value.trim() !== '') {
    const number = Number(value);
    return Number.isFinite(number) ? number : value;
  }
  return typeof value === 'string' && isDateOnly(operand) && datePrefixPattern.test(value)
    ? value.slice(0, 10)
    : value;
}

// Text is equal after HTML is stripped, whitespace collapsed, and case folded; other scalars
// must be identical.
function scalarEquals(value: Scalar, operand: unknown): boolean {
  const left = atOperandPrecision(value, operand);
  if (typeof left === 'string' && typeof operand === 'string') {
    return normalizedText(left) === normalizedText(operand);
  }
  return left === operand;
}

function comparablePair(
  value: Scalar,
  operand: unknown,
): [number | string, number | string] | undefined {
  const left = atOperandPrecision(value, operand);
  if (typeof left === 'number' && typeof operand === 'number') return [left, operand];
  if (typeof left === 'string' && typeof operand === 'string') return [left, operand];
  return undefined;
}

type TextTest = (text: string, operand: string) => boolean;

const textTests: Partial<Record<FilterCondition['operator'], TextTest>> = {
  contains: (text, operand) => text.includes(operand),
  'starts-with': (text, operand) => text.startsWith(operand),
  equals: (text, operand) => text === operand,
};

// A relationship matches by any of its texts, and "is not" only when none of them is the operand.
function matchesRelatedTexts(texts: readonly string[], filter: FilterCondition): boolean {
  const excludes = filter.operator === 'not-equal';
  const test = textTests[excludes ? 'equals' : filter.operator];
  if (!test || typeof filter.value !== 'string') return false;
  const operand = normalizedText(filter.value);
  return excludes !== texts.some((text) => test(normalizedText(text), operand));
}

/** Whether an item passes a filter; `relatedTexts` holds what a relationship field reads as. */
export function matchesFilter(
  item: ContentItem,
  filter: FilterCondition,
  relatedTexts?: readonly string[],
): boolean {
  const resolved = resolveFieldPath(item, filter.fieldPath);
  if (filter.operator === 'is-empty') return isEmpty(resolved);
  if (filter.operator === 'is-not-empty') return !isEmpty(resolved);
  // No value is not the operand either.
  if (filter.operator === 'not-equal' && isEmpty(resolved)) return true;
  // Empty values match no other condition, and structured ones match none.
  if (resolved.kind !== 'scalar' || isEmpty(resolved)) return false;

  if (relatedTexts) return matchesRelatedTexts(relatedTexts, filter);

  const value = resolved.value;
  // `true` and `false` are the single-choice form of a boolean option filter.
  if (filter.operator === 'true' || filter.operator === 'false') {
    return yesNoValue(value) === (filter.operator === 'true');
  }
  if (filter.operator === 'one-of' || filter.operator === 'one-of-or-below') {
    const key = optionKey(value);
    return (
      Array.isArray(filter.value) &&
      filter.value.some((candidate) =>
        typeof candidate === 'boolean'
          ? yesNoValue(value) === candidate
          : isScalar(candidate) && optionKey(candidate) === key,
      )
    );
  }
  if (filter.operator === 'contains') {
    return typeof value === 'string' && typeof filter.value === 'string'
      ? normalizedText(value).includes(normalizedText(filter.value))
      : false;
  }
  if (filter.operator === 'starts-with') {
    return typeof value === 'string' && typeof filter.value === 'string'
      ? normalizedText(value).startsWith(normalizedText(filter.value))
      : false;
  }
  if (filter.operator === 'equals') return scalarEquals(value, filter.value);
  if (filter.operator === 'not-equal') return !scalarEquals(value, filter.value);

  if (filter.operator === 'between') {
    if (!Array.isArray(filter.value) || filter.value.length !== 2) return false;
    const lower = comparablePair(value, filter.value[0]);
    const upper = comparablePair(value, filter.value[1]);
    return lower ? upper !== undefined && lower[0] >= lower[1] && upper[0] <= upper[1] : false;
  }

  const pair = comparablePair(value, filter.value);
  if (!pair) return false;
  if (filter.operator === 'greater-than') return pair[0] > pair[1];
  if (filter.operator === 'less-than') return pair[0] < pair[1];
  return false;
}

const noRelatedItems: readonly ItemZuid[] = [];
const noRelatedTexts: RelatedTexts = () => undefined;

export function createExplorerGraph(input: ExplorerGraphInput): ExplorerGraph {
  return {
    rootNodeId: input.rootNodeId,
    snapshot: (nodeId) => {
      const snapshot = input.snapshots.get(nodeId);
      if (!snapshot) throw new Error(`Snapshot is missing for ${nodeId}.`);
      return snapshot;
    },
    childNodeIds: (nodeId) => input.childrenByNode.get(nodeId) ?? [],
    relatedItemIds: (childNodeId, parentItemId) =>
      input.relationshipsByChildNode.get(childNodeId)?.get(parentItemId) ?? noRelatedItems,
    publicationState: () => undefined,
    failedPublications: new Set(),
    relatedTexts: input.relatedTexts ?? noRelatedTexts,
  };
}

/** One answer per related list. Parents that share a relationship key share their list. */
type RelatedListMemo = Map<CollectionNodeId, Map<readonly ItemZuid[], boolean>>;

function someRelatedItem(
  graph: ExplorerGraph,
  childNodeId: CollectionNodeId,
  parentItemId: ItemZuid,
  memo: RelatedListMemo,
  matches: (childItemId: ItemZuid) => boolean,
): boolean {
  const related = graph.relatedItemIds(childNodeId, parentItemId);
  const answers = memo.get(childNodeId) ?? new Map<readonly ItemZuid[], boolean>();
  memo.set(childNodeId, answers);
  const known = answers.get(related);
  if (known !== undefined) return known;
  const answer = related.some(matches);
  answers.set(related, answer);
  return answer;
}

/** Answers for one walk down the tree from some items. One memo serves one item test. */
interface TreeMemo {
  readonly items: Map<CollectionNodeId, Map<ItemZuid, boolean>>;
  readonly relatedLists: RelatedListMemo;
}

function emptyTreeMemo(): TreeMemo {
  return { items: new Map(), relatedLists: new Map() };
}

/** Tests one item, given the node that shows it. */
type ItemTest = (item: ContentItem, nodeId: CollectionNodeId) => boolean;

// Whether the item or any related item below it passes `matches`.
function matchesHereOrBelow(
  graph: ExplorerGraph,
  nodeId: CollectionNodeId,
  itemId: ItemZuid,
  matches: ItemTest,
  memo: TreeMemo,
): boolean {
  const nodeMemo = memo.items.get(nodeId) ?? new Map<ItemZuid, boolean>();
  if (!memo.items.has(nodeId)) memo.items.set(nodeId, nodeMemo);
  const cached = nodeMemo.get(itemId);
  if (cached !== undefined) return cached;

  const item = graph.snapshot(nodeId).itemsById.get(itemId);
  if (!item) {
    nodeMemo.set(itemId, false);
    return false;
  }
  if (matches(item, nodeId)) {
    nodeMemo.set(itemId, true);
    return true;
  }
  const result = graph
    .childNodeIds(nodeId)
    .some((childNodeId) =>
      someRelatedItem(graph, childNodeId, itemId, memo.relatedLists, (childId) =>
        matchesHereOrBelow(graph, childNodeId, childId, matches, memo),
      ),
    );
  nodeMemo.set(itemId, result);
  return result;
}

type Answers = WeakMap<ViewFilter, WeakMap<ContentItem, boolean>>;

// Each filter's answers, so a new search or another filter doesn't test every item again. The
// names a relationship reads as change with the loaded items, so each graph has its own answers.
const answersByNames = new WeakMap<RelatedTexts, Answers>();

function rememberedFilterTest({ relatedTexts }: ExplorerGraph, filter: ViewFilter): ItemTest {
  const byFilter: Answers = answersByNames.get(relatedTexts) ?? new WeakMap();
  answersByNames.set(relatedTexts, byFilter);
  const answers = byFilter.get(filter) ?? new WeakMap<ContentItem, boolean>();
  byFilter.set(filter, answers);
  const [fieldName, ...rest] = filter.fieldPath;
  return (item, nodeId) => {
    const known = answers.get(item);
    if (known !== undefined) return known;
    const texts =
      fieldName !== undefined && rest.length === 0
        ? relatedTexts(nodeId, item, fieldName)
        : undefined;
    const answer = matchesFilter(item, filter, texts);
    answers.set(item, answer);
    return answer;
  };
}

// Whether one item passes the filter's own test, before following relationships.
function itemTest(graph: ExplorerGraph, filter: ViewFilter): ItemTest {
  if (!isPublicationFilter(filter)) return rememberedFilterTest(graph, filter);
  const states: readonly unknown[] = Array.isArray(filter.value) ? filter.value : [];
  return (item, nodeId) => {
    const state = graph.publicationState(item, nodeId);
    return state !== undefined && states.includes(state);
  };
}

function matchesPath(
  graph: ExplorerGraph,
  nodeId: CollectionNodeId,
  itemId: ItemZuid,
  nodePath: readonly CollectionNodeId[],
  filter: ViewFilter,
  matches: ItemTest,
  memo: TreeMemo,
): boolean {
  if (nodePath.length === 0) {
    if (filter.operator === 'one-of-or-below') {
      return matchesHereOrBelow(graph, nodeId, itemId, matches, memo);
    }
    const item = graph.snapshot(nodeId).itemsById.get(itemId);
    return item ? matches(item, nodeId) : false;
  }
  const [childNodeId, ...rest] = nodePath;
  if (!childNodeId || !graph.childNodeIds(nodeId).includes(childNodeId)) return false;
  return someRelatedItem(graph, childNodeId, itemId, memo.relatedLists, (childId) =>
    matchesPath(graph, childNodeId, childId, rest, filter, matches, memo),
  );
}

/** The distinct items reached from `itemIds` by following `nodePath` down from their node. */
export function relatedItemsAlong(
  graph: ExplorerGraph,
  itemIds: readonly ItemZuid[],
  nodePath: readonly CollectionNodeId[],
): readonly ItemZuid[] {
  return nodePath.reduce<readonly ItemZuid[]>((ids, childNodeId) => {
    const visitedLists = new Set<readonly ItemZuid[]>();
    const reached = new Set<ItemZuid>();
    for (const id of ids) {
      const related = graph.relatedItemIds(childNodeId, id);
      if (visitedLists.has(related)) continue;
      visitedLists.add(related);
      for (const relatedId of related) reached.add(relatedId);
    }
    return [...reached];
  }, itemIds);
}

function scalarText(value: unknown): readonly string[] {
  if (typeof value === 'string') return [normalizedText(value)];
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value).toLowerCase()];
  if (Array.isArray(value)) return value.flatMap(scalarText);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(scalarText);
  return [];
}

const searchableTextByItem = new WeakMap<ContentItem, readonly string[]>();

/** An item's stored values in the form a search reads them. */
function storedTexts(item: ContentItem): readonly string[] {
  const known = searchableTextByItem.get(item);
  if (known) return known;
  const texts = scalarText(item.fields);
  searchableTextByItem.set(item, texts);
  return texts;
}

// The names an item's relationship fields show, beyond the ZUIDs stored there. They depend on the items the graph's view holds.
const searchableNames = new WeakMap<RelatedTexts, WeakMap<ContentItem, readonly string[]>>();

function namesIn(
  { relatedTexts }: ExplorerGraph,
  nodeId: CollectionNodeId,
  item: ContentItem,
): readonly string[] {
  const byItem = searchableNames.get(relatedTexts) ?? new WeakMap<ContentItem, readonly string[]>();
  searchableNames.set(relatedTexts, byItem);
  const known = byItem.get(item);
  if (known) return known;
  const names = Object.entries(item.fields).flatMap(([name, value]) => {
    const related = relatedTexts(nodeId, item, name);
    if (!related) return [];
    const stored = scalarText(value);
    return related.map(normalizedText).filter((text) => !stored.some((own) => own.includes(text)));
  });
  byItem.set(item, names);
  return names;
}

/**
 * Reads ahead the texts a search of a node's items looks in, one item at a time. The search itself
 * reads whatever is left, and reading everything then holds up the page.
 */
export function* readSearchableTexts(
  graph: ExplorerGraph,
  nodeId: CollectionNodeId,
  itemIds: readonly ItemZuid[],
): Generator<undefined> {
  // A collection that couldn't load has no items, and no snapshot.
  if (itemIds.length === 0) return;
  const { itemsById } = graph.snapshot(nodeId);
  for (const itemId of itemIds) {
    const item = itemsById.get(itemId);
    if (!item) continue;
    storedTexts(item);
    namesIn(graph, nodeId, item);
    yield;
  }
  for (const childNodeId of graph.childNodeIds(nodeId)) {
    const related = relatedItemsAlong(graph, itemIds, [childNodeId]);
    yield;
    yield* readSearchableTexts(graph, childNodeId, related);
  }
}

// A quote opens a phrase only before a word, so `20"` stays a word. Without a closing quote the
// phrase runs to the end. Word processors and other languages write quotes in several ways.
const phrasePattern = /(?<!\S)["“”„«»]([^"“”„«»]*)(?:["“”„«»]|$)|\S+/g;

/**
 * What a search looks for: each of its words, or the words between double quotes as one phrase, in
 * the form that searched text has. Every one has to be found, but not in the same place.
 */
export function searchPhrases(freeText: string): readonly string[] {
  const found = [...normalizedText(freeText).matchAll(phrasePattern)];
  const phrases = found.map(([whole, quoted]) => (quoted ?? whole).trim());
  return [...new Set(phrases.filter((phrase) => phrase !== ''))];
}

// An item's own ZUID counts only when it is searched for whole, since every ZUID looks alike.
function itemContains(
  graph: ExplorerGraph,
  nodeId: CollectionNodeId,
  item: ContentItem,
  search: string,
): boolean {
  if (item.id.toLowerCase() === search) return true;
  const matches = (text: string) => text.includes(search);
  return storedTexts(item).some(matches) || namesIn(graph, nodeId, item).some(matches);
}

export function filterNodeItemIds(
  graph: ExplorerGraph,
  nodeId: CollectionNodeId,
  itemIds: readonly ItemZuid[],
  filters: readonly ViewFilter[],
  freeText = '',
): readonly ItemZuid[] {
  const phrases = searchPhrases(freeText);
  if (filters.length === 0 && phrases.length === 0) return itemIds;
  const searchChecks = phrases.map((phrase) => {
    const memo = emptyTreeMemo();
    const contains: ItemTest = (item, owner) => itemContains(graph, owner, item, phrase);
    return (itemId: ItemZuid) => matchesHereOrBelow(graph, nodeId, itemId, contains, memo);
  });
  const filterChecks = filters.map((filter) => {
    const memo = emptyTreeMemo();
    const matches = itemTest(graph, filter);
    return (itemId: ItemZuid) =>
      matchesPath(graph, nodeId, itemId, filter.nodePath, filter, matches, memo);
  });
  const checks = [...filterChecks, ...searchChecks];
  return itemIds.filter((itemId) => checks.every((check) => check(itemId)));
}

/** The value an item sorts by: the scalar at `fieldPath`, or undefined to sort it last. */
export type SortValue = (item: ContentItem | undefined, fieldPath: FieldPath) => Scalar | undefined;

export function sortableValue(
  item: ContentItem | undefined,
  fieldPath: FieldPath,
): Scalar | undefined {
  if (!item) return undefined;
  const resolved = resolveFieldPath(item, fieldPath);
  if (resolved.kind !== 'scalar' || isEmpty(resolved)) return undefined;
  return resolved.value;
}

// `localeCompare` with options builds a collator on every call, which dominates large sorts.
const textCollator = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });

function compareScalars(left: Scalar, right: Scalar): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right);
  return textCollator.compare(String(left), String(right));
}

const timestampPattern = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?$/;

/** A timestamp with every digit as 0, or undefined for other values. */
function timestampFormat(value: Scalar): string | undefined {
  if (typeof value !== 'string' || !timestampPattern.test(value)) return undefined;
  return value.replace(/\d/g, '0');
}

// Timestamps in one format sort as plain text, many times faster than with a collator.
function comparisonFor(values: readonly (Scalar | undefined)[]): typeof compareScalars {
  const present = values.filter((value) => value !== undefined);
  const format = present[0] === undefined ? undefined : timestampFormat(present[0]);
  const alike = format !== undefined && present.every((value) => timestampFormat(value) === format);
  return alike ? (left, right) => (left < right ? -1 : left > right ? 1 : 0) : compareScalars;
}

export function sortItemIds(
  snapshot: CollectionSnapshot,
  itemIds: readonly ItemZuid[],
  sort: SortState,
  valueOf: SortValue = sortableValue,
): readonly ItemZuid[] {
  const entries = itemIds.map((id, index) => ({
    id,
    index,
    value: valueOf(snapshot.itemsById.get(id), sort.fieldPath),
  }));
  const compare = comparisonFor(entries.map(({ value }) => value));
  return entries
    .sort((left, right) => {
      if (left.value === undefined && right.value === undefined) return left.index - right.index;
      if (left.value === undefined) return 1;
      if (right.value === undefined) return -1;
      const comparison = compare(left.value, right.value);
      return comparison === 0
        ? left.index - right.index
        : sort.direction === 'asc'
          ? comparison
          : -comparison;
    })
    .map(({ id }) => id);
}

export function facetValues(snapshot: CollectionSnapshot, path: FieldPath): readonly Scalar[] {
  const values = new Set<Scalar>();
  for (const item of snapshot.items) {
    const resolved = resolveFieldPath(item, path);
    if (resolved.kind === 'scalar') values.add(resolved.value);
  }
  return [...values].sort(compareScalars);
}

export function pageItemIds(
  itemIds: readonly ItemZuid[],
  pageIndex: number,
  pageSize: number,
): readonly ItemZuid[] {
  const safePage = Math.max(0, Math.floor(pageIndex));
  return itemIds.slice(safePage * pageSize, (safePage + 1) * pageSize);
}

import type {
  CollectionField,
  CollectionNode,
  CollectionNodeId,
  CollectionSchema,
  ContentItem,
  FieldOption,
  ContentState,
  ExplorerError,
  FilterOperator,
  ModelZuid,
  PublicationState,
  Scalar,
  ViewFilter,
} from '../domain';
import {
  isScalar,
  optionKey,
  publicationFieldPath,
  resolveFieldPath,
  yesNoValue,
} from '../explorer-core';
import { isNumericField, statusColumnId } from './content-item-presentation';

/** One field a filter can test: a content field of the table's own node or of a descendant node. */
export interface FilterField {
  /** Stable identity for pickers: node path plus field name. */
  readonly key: string;
  readonly nodePath: readonly CollectionNodeId[];
  /** The node that owns the field, i.e. the last node on `nodePath` or the table's own node. */
  readonly node: CollectionNode;
  /** Node names below the table's own node, e.g. `Sections › Blocks`; undefined for own fields. */
  readonly scope: string | undefined;
  readonly field: CollectionField;
}

/** The fields of one node, shaped as a Base UI combobox group. */
export interface FilterFieldGroup {
  readonly label: string;
  readonly items: readonly FilterField[];
}

/** A related collection whose fields are not known, because it is loading or failed to load. */
export interface MissingFields {
  readonly nodePath: readonly CollectionNodeId[];
  readonly name: string;
  readonly scope: string;
  readonly failed: boolean;
}

/** Every field a filter on one node can test, grouped for the picker and indexed by key. */
export interface FilterFields {
  readonly groups: readonly FilterFieldGroup[];
  readonly byKey: ReadonlyMap<string, FilterField>;
  readonly missing: readonly MissingFields[];
  /** "Any field", the table's free-text search. */
  readonly search?: FilterField;
}

function fieldKey(nodePath: readonly CollectionNodeId[], fieldName: string): string {
  return `${nodePath.join('/')}:${fieldName}`;
}

/** Fields a filter on `node` can test, own fields first, then each descendant node's fields. */
export function filterFields(
  node: CollectionNode,
  schemas: ReadonlyMap<CollectionNodeId, CollectionSchema>,
  schemaErrors: ReadonlyMap<CollectionNodeId, ExplorerError> = new Map(),
): FilterFields {
  const groups: FilterFieldGroup[] = [];
  const missing: MissingFields[] = [];
  const visit = (current: CollectionNode, path: readonly CollectionNodeId[], names: string[]) => {
    const scope = names.length > 0 ? names.join(' › ') : undefined;
    const schema = schemas.get(current.id);
    if (!schema && scope !== undefined) {
      const failed = schemaErrors.has(current.id);
      missing.push({ nodePath: path, name: current.name, scope, failed });
    }
    const items = (schema?.fields ?? []).map((field): FilterField => ({
      key: fieldKey(path, field.name),
      nodePath: path,
      node: current,
      scope,
      field,
    }));
    if (items.length > 0) groups.push({ label: scope ?? current.name, items });
    current.children.forEach((child) => visit(child, [...path, child.id], [...names, child.name]));
  };
  visit(node, [], []);
  const byKey = new Map(groups.flatMap((group) => group.items.map((item) => [item.key, item])));
  return { groups, byKey, missing };
}

// The table's free-text search, offered in the filter editor as the field "Any field". It edits
// the table's search text, never a stored filter, so the name can't clash with a content field.
const searchFieldName = '$search';

const searchField: CollectionField = {
  id: '12-search',
  name: searchFieldName,
  label: 'Any field',
  kind: 'text',
};

/** Whether `field` is "Any field", the table's free-text search. */
export function isSearchField(field: CollectionField): boolean {
  return field.name === searchFieldName;
}

/** Whether `filter` stands for the table's free-text search rather than a view filter. */
export function isSearchFilter(filter: Pick<ViewFilter, 'fieldPath'>): boolean {
  return filter.fieldPath.length === 1 && filter.fieldPath[0] === searchFieldName;
}

/** The table's search text as a filter, so the editor and chips treat it like any other. */
export function searchFilter(text: string): ViewFilter {
  return {
    id: searchFieldName,
    nodePath: [],
    fieldPath: [searchFieldName],
    operator: 'contains',
    value: text,
  };
}

/** `fields` with "Any field" first, in its own `Search` group. */
export function withSearchField(fields: FilterFields, node: CollectionNode): FilterFields {
  const field: FilterField = {
    key: fieldKey([], searchFieldName),
    nodePath: [],
    node,
    scope: undefined,
    field: searchField,
  };
  return {
    ...fields,
    search: field,
    groups: [{ label: 'Search', items: [field] }, ...fields.groups],
    byKey: new Map([[field.key, field], ...fields.byKey]),
  };
}

const publicationLabels: Readonly<Record<PublicationState, string>> = {
  'not-published': 'Not published',
  'unpublished-changes': 'Unpublished changes',
  published: 'Published',
};

// The publication state of the table's own items. A node with related collections below it gets
// its own copy, which also offers to match through those collections' items.
const publicationField: CollectionField = {
  id: '12-publication',
  name: publicationFieldPath.join('.'),
  label: 'Publication status',
  kind: 'text',
  options: Object.entries(publicationLabels).map(([value, label]) => ({ value, label })),
};
const publicationTreeField: CollectionField = { ...publicationField, id: '12-publication-tree' };

/** Whether `field` is "Publication status", which the graph answers instead of item content. */
export function isPublicationField(field: CollectionField): boolean {
  return field.name === publicationField.name;
}

/**
 * `fields` with "Publication status" first, in its own `Publication` group. Only latest content
 * has a state to show, so in published content the field only describes filters already set.
 */
export function withPublicationField(
  fields: FilterFields,
  node: CollectionNode,
  contentState: ContentState,
): FilterFields {
  const field: FilterField = {
    key: fieldKey([], publicationField.name),
    nodePath: [],
    node,
    scope: undefined,
    field: node.children.length > 0 ? publicationTreeField : publicationField,
  };
  return {
    ...fields,
    groups:
      contentState === 'latest'
        ? [{ label: 'Publication', items: [field] }, ...fields.groups]
        : fields.groups,
    byKey: new Map([[field.key, field], ...fields.byKey]),
  };
}

/** The field a filter from the table's column `columnId` tests, if the picker offers it. */
export function columnFilterField(
  { groups }: FilterFields,
  columnId: string,
): FilterField | undefined {
  const name = columnId === statusColumnId ? publicationField.name : columnId;
  const key = fieldKey([], name);
  return groups.flatMap((group) => group.items).find((field) => field.key === key);
}

/** `filters` with `next` in place of the filter that has its id, or added at the end. */
export function withFilter(
  filters: readonly ViewFilter[],
  next: ViewFilter,
): readonly ViewFilter[] {
  return filters.some((filter) => filter.id === next.id)
    ? filters.map((filter) => (filter.id === next.id ? next : filter))
    : [...filters, next];
}

type FilterTarget = Pick<ViewFilter, 'nodePath' | 'fieldPath'>;

// The key of the field a filter tests. Pickers only write whole fields, so a filter on a path
// inside a field, e.g. `payload.caption`, tests no field the editor knows.
function filterKey(filter: FilterTarget): string | undefined {
  const [name, ...rest] = filter.fieldPath;
  return name !== undefined && rest.length === 0 ? fieldKey(filter.nodePath, name) : undefined;
}

/** The field a filter tests, or undefined when it is no longer in the view. */
export function findFilterField(
  fields: FilterFields,
  filter: FilterTarget,
): FilterField | undefined {
  const key = filterKey(filter);
  return key === undefined ? undefined : fields.byKey.get(key);
}

/**
 * Whether the view reads this relationship field by ZUID only, because it lacks the collection
 * that names the related items.
 */
export function lacksRelatedNames(
  { kind, relatedModelZuid }: CollectionField,
  root: CollectionNode,
): boolean {
  return (
    kind === 'relationship' && relatedModelZuid !== undefined && !holdsModel(root, relatedModelZuid)
  );
}

function holdsModel(node: CollectionNode, modelZuid: ModelZuid): boolean {
  return (
    node.reference.modelZuid === modelZuid ||
    node.children.some((child) => holdsModel(child, modelZuid))
  );
}

/** Booleans use the "is" (`one-of`) condition; a single true or false choice saves as that operator. */
export type ConditionId = Exclude<FilterOperator, 'true' | 'false'>;

export type ValueInput = 'none' | 'text' | 'number' | 'date' | 'options';

export interface Condition {
  readonly id: ConditionId;
  readonly label: string;
  readonly input: ValueInput;
}

const isEmpty: Condition = { id: 'is-empty', label: 'is empty', input: 'none' };
const empty: readonly Condition[] = [
  isEmpty,
  { id: 'is-not-empty', label: 'is not empty', input: 'none' },
];

const contains: Condition = { id: 'contains', label: 'contains', input: 'text' };
const textConditions: readonly Condition[] = [
  contains,
  { id: 'equals', label: 'is', input: 'text' },
  { id: 'not-equal', label: 'is not', input: 'text' },
  { id: 'starts-with', label: 'starts with', input: 'text' },
  ...empty,
];

const numberConditions: readonly Condition[] = [
  { id: 'equals', label: '=', input: 'number' },
  { id: 'not-equal', label: '≠', input: 'number' },
  { id: 'greater-than', label: '>', input: 'number' },
  { id: 'less-than', label: '<', input: 'number' },
  { id: 'between', label: 'between', input: 'number' },
  ...empty,
];

const dateConditions: readonly Condition[] = [
  { id: 'less-than', label: 'before', input: 'date' },
  { id: 'greater-than', label: 'after', input: 'date' },
  { id: 'between', label: 'between', input: 'date' },
  { id: 'equals', label: 'on', input: 'date' },
  { id: 'not-equal', label: 'not on', input: 'date' },
  ...empty,
];

// The search matches text anywhere, so `contains` is its only condition.
const searchConditions: readonly Condition[] = [contains];

const isOneOf: Condition = { id: 'one-of', label: 'is', input: 'options' };
const booleanConditions: readonly Condition[] = [isOneOf, isEmpty];
const optionConditions: readonly Condition[] = [isOneOf, ...empty];
const publicationTreeConditions: readonly Condition[] = [
  isOneOf,
  { id: 'one-of-or-below', label: 'is, or a related item is', input: 'options' },
];

/**
 * Plain-language conditions that suit the field's kind, the most useful first. A currency filter
 * saved with a text condition, before currencies compared as numbers, keeps that `saved` one.
 */
export function conditionsFor(field: CollectionField, saved?: ConditionId): readonly Condition[] {
  const offered = offeredConditions(field);
  if (!saved || field.datatype !== 'currency' || offered.some(({ id }) => id === saved))
    return offered;
  return [...offered, ...textConditions.filter(({ id }) => id === saved)];
}

function offeredConditions(field: CollectionField): readonly Condition[] {
  if (isSearchField(field)) return searchConditions;
  if (field.id === publicationTreeField.id) return publicationTreeConditions;
  if (isPublicationField(field)) return [isOneOf];
  if (field.options?.length) return optionConditions;
  if (field.kind === 'boolean') return booleanConditions;
  if (isNumericField(field)) return numberConditions;
  if (field.kind === 'date') return dateConditions;
  if (field.kind === 'structured') return empty;
  return textConditions;
}

function conditionIdFor(operator: FilterOperator): ConditionId {
  return operator === 'true' || operator === 'false' ? 'one-of' : operator;
}

// The condition the editor shows for `filter` on `field`; undefined when it has no control for it.
function conditionOf(filter: ViewFilter, field: CollectionField): Condition | undefined {
  if (filter.invalid) return undefined;
  const id = conditionIdFor(filter.operator);
  return conditionsFor(field, id).find((candidate) => candidate.id === id);
}

/** One choice in an option filter; `key` is its `optionKey`, used by drafts and checkboxes. */
export interface FilterOption extends FieldOption {
  readonly key: string;
}

const booleanOptions: readonly FilterOption[] = [
  { key: 'true', label: 'Yes', value: true },
  { key: 'false', label: 'No', value: false },
];

/** The values an option or boolean field can take, with their display labels. */
export function filterOptions(field: CollectionField): readonly FilterOption[] {
  if (field.options?.length) {
    return field.options.map((option) => ({ ...option, key: optionKey(option.value) }));
  }
  return field.kind === 'boolean' ? booleanOptions : [];
}

/**
 * How many table rows each option of `field` would match, keyed by option key as the engine
 * matches. A row stands for the items the filter tests: itself, or its related items, any of which
 * is enough, so it counts once per option.
 */
export function optionCounts(
  field: CollectionField,
  rows: readonly (readonly ContentItem[])[],
): ReadonlyMap<string, number> {
  const counts = new Map(filterOptions(field).map((option) => [option.key, 0]));
  for (const items of rows) {
    for (const key of new Set(items.map((item) => heldOption(field, item)))) {
      const count = key === undefined ? undefined : counts.get(key);
      if (key !== undefined && count !== undefined) counts.set(key, count + 1);
    }
  }
  return counts;
}

function heldOption(field: CollectionField, item: ContentItem): string | undefined {
  const resolved = resolveFieldPath(item, [field.name]);
  if (resolved.kind !== 'scalar') return undefined;
  return field.options?.length ? optionKey(resolved.value) : String(yesNoValue(resolved.value));
}

/** What the filter editor holds while a filter on its field is being written. */
export interface FilterDraft {
  readonly condition: ConditionId;
  readonly value: string;
  /** The upper bound of the `between` condition; `value` holds the lower one. */
  readonly upper: string;
  /** Chosen option keys for the `one-of` condition. */
  readonly options: readonly string[];
}

export function emptyDraft(field: FilterField | undefined): FilterDraft {
  return {
    condition: field ? (conditionsFor(field.field)[0]?.id ?? 'contains') : 'contains',
    value: '',
    upper: '',
    options: [],
  };
}

// Filter values come from links, so anything other than a scalar edits as an empty input.
function scalarText(value: unknown): string {
  return isScalar(value) ? String(value) : '';
}

export function draftFromFilter(filter: ViewFilter): FilterDraft {
  const values: readonly unknown[] = Array.isArray(filter.value) ? filter.value : [];
  const between = filter.operator === 'between';
  return {
    condition: conditionIdFor(filter.operator),
    value: scalarText(between ? values[0] : filter.value),
    upper: between ? scalarText(values[1]) : '',
    options:
      filter.operator === 'true' || filter.operator === 'false'
        ? [filter.operator]
        : filter.operator === 'one-of' || filter.operator === 'one-of-or-below'
          ? values.filter(isScalar).map(optionKey)
          : [],
  };
}

export type ScalarResult =
  { readonly ok: true; readonly value: Scalar } | { readonly ok: false; readonly problem: string };

/** A draft's value inputs: `value`, or the `upper` bound of a range. */
export type DraftInput = 'value' | 'upper';

export type DraftResult =
  | { readonly ok: true; readonly filter: ViewFilter }
  | { readonly ok: false; readonly problem: string; readonly input: DraftInput };

const isoDate = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/;

const groupedByComma = /^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const groupedBySpace = /^[-+]?\d{1,3}(?:\s\d{3})+(?:[.,]\d+)?$/;
const decimalComma = /^[-+]?\d+,\d{1,2}$/;

/** Reads a number the way people write one: `$19`, `1,000`, `1 000`, or `19,50`. */
function parseNumber(text: string): number | undefined {
  const bare = text.replace(/^\p{Sc}\s*|\s*\p{Sc}$/gu, '');
  if (!bare) return undefined;
  const plain = groupedByComma.test(bare)
    ? bare.replaceAll(',', '')
    : groupedBySpace.test(bare) || decimalComma.test(bare)
      ? bare.replaceAll(/\s/g, '').replace(',', '.')
      : bare;
  const number = Number(plain);
  return Number.isFinite(number) ? number : undefined;
}

/** Reads one typed value for an `input`. Dates stay ISO strings, which compare in time order. */
export function parseScalar(text: string, input: ValueInput): ScalarResult {
  const value = text.trim();
  if (!value) return { ok: false, problem: 'Enter a value.' };
  if (input === 'date') {
    return isoDate.test(value) && Number.isFinite(Date.parse(value))
      ? { ok: true, value }
      : { ok: false, problem: 'Enter a date as YYYY-MM-DD.' };
  }
  if (input !== 'number') return { ok: true, value };
  const number = parseNumber(value);
  return number === undefined
    ? { ok: false, problem: 'Enter a number, e.g. 1250.50.' }
    : { ok: true, value: number };
}

/** Turns a draft into a filter on `field`, keeping `id` when an existing filter is edited. */
export function filterFromDraft(draft: FilterDraft, field: FilterField, id: string): DraftResult {
  const base = { id, nodePath: field.nodePath, fieldPath: [field.field.name] } as const;
  const { condition } = draft;
  if (condition === 'is-empty' || condition === 'is-not-empty') {
    return { ok: true, filter: { ...base, operator: condition } };
  }
  if (condition === 'one-of' || condition === 'one-of-or-below') {
    const value = filterOptions(field.field)
      .filter((option) => draft.options.includes(option.key))
      .map((option) => option.value);
    if (value.length === 0) {
      return { ok: false, problem: 'Choose at least one value.', input: 'value' };
    }
    // A single boolean keeps the dedicated operator that links have always used.
    const [only] = value;
    if (value.length === 1 && typeof only === 'boolean') {
      return { ok: true, filter: { ...base, operator: only ? 'true' : 'false' } };
    }
    return { ok: true, filter: { ...base, operator: condition, value } };
  }
  const input =
    conditionsFor(field.field, condition).find(({ id }) => id === condition)?.input ?? 'text';
  if (condition === 'between') {
    if (!draft.value.trim()) return { ok: false, problem: 'Enter a lower value.', input: 'value' };
    if (!draft.upper.trim()) return { ok: false, problem: 'Enter an upper value.', input: 'upper' };
    const lower = parseScalar(draft.value, input);
    if (!lower.ok) return { ...lower, input: 'value' };
    const upper = parseScalar(draft.upper, input);
    if (!upper.ok) return { ...upper, input: 'upper' };
    if (upper.value < lower.value) {
      return { ok: false, problem: 'Enter a value above the lower one.', input: 'upper' };
    }
    return {
      ok: true,
      filter: { ...base, operator: condition, value: [lower.value, upper.value] },
    };
  }
  const value = parseScalar(draft.value, input);
  if (!value.ok) return { ...value, input: 'value' };
  return { ok: true, filter: { ...base, operator: condition, value: value.value } };
}

export interface FilterDescription {
  /** The field the filter tests; undefined when it is no longer in the view. */
  readonly field: FilterField | undefined;
  /** Descendant node names, shown before the condition when the field is not the table's own. */
  readonly scope: string | undefined;
  readonly text: string;
  readonly state: FilterState;
}

/**
 * Whether the editor can open a filter. Its collection may still be loading or may have failed to
 * load; a stale filter names a node or field that is no longer in the view, or a condition its
 * field does not offer. Any filter can be removed.
 */
export type FilterState = 'editable' | 'loading' | 'failed' | 'stale';

function formatValue(value: unknown, field: CollectionField | undefined): string {
  if (Array.isArray(value)) return value.map((part) => formatValue(part, field)).join(', ');
  if (field && filterOptions(field).length > 0 && isScalar(value)) {
    const key = optionKey(value);
    return filterOptions(field).find((option) => option.key === key)?.label ?? key;
  }
  if (typeof value === 'string' && field?.kind !== 'date') return `“${value}”`;
  return String(value);
}

/** Reads a filter as a short sentence, e.g. `Active is Yes`, `Score between 10 and 20`, or `Search: tent`. */
export function describeFilter(filter: ViewFilter, fields: FilterFields): FilterDescription {
  const found = findFilterField(fields, filter);
  if (found && isSearchFilter(filter)) {
    return {
      field: found,
      scope: undefined,
      text: `Search: ${String(filter.value)}`,
      state: 'editable',
    };
  }
  const label = found?.field.label ?? filter.fieldPath.join('.');
  const condition = found ? conditionOf(filter, found.field) : undefined;
  const operator = condition?.label ?? filter.operator.replaceAll('-', ' ');
  let value = '';
  if (filter.operator === 'true' || filter.operator === 'false') {
    value = ` ${formatValue(filter.operator === 'true', found?.field)}`;
  } else if (filter.operator === 'between' && Array.isArray(filter.value)) {
    value = ` ${formatValue(filter.value[0], found?.field)} and ${formatValue(filter.value[1], found?.field)}`;
  } else if (filter.value !== undefined) value = ` ${formatValue(filter.value, found?.field)}`;
  const path = filter.nodePath.join('/');
  const missing = fields.missing.find(({ nodePath }) => nodePath.join('/') === path);
  return {
    field: found,
    scope: found?.scope ?? missing?.scope,
    text: `${label} ${operator}${value}`,
    state: condition ? 'editable' : !missing ? 'stale' : missing.failed ? 'failed' : 'loading',
  };
}

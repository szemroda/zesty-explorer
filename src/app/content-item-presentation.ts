import type {
  CollectionField,
  CollectionReference,
  CollectionSchema,
  ContentItem,
  ItemZuid,
  NodePresentation,
  SortState,
} from '../domain';
import { stripHtml, yesNoValue } from '../explorer-core';

const fixedMetadataKeys = new Set(['created', 'modified', 'version']);

export const columnWidthLimits = { min: 90, max: 520 } as const;
export const defaultContentColumnWidth = 190;
// Fields that name items: these first, in order, then any field named like `full_name` or
// `headline`.
const labelFieldNames = ['title', 'name'];
const labelFieldPattern = /(?:^|_)(?:title|name|label|headline)$/i;
const labelColumnWidth = 300;

/** The text field that names a collection's items, whose column comes first. */
function labelFieldOf(fields: readonly CollectionField[]): CollectionField | undefined {
  const text = fields.filter((field) => field.kind === 'text');
  return (
    labelFieldNames
      .map((name) => text.find((field) => field.name === name))
      .find((field) => field !== undefined) ??
    text.find((field) => labelFieldPattern.test(field.name))
  );
}

/** Whether a field holds numbers; Zesty keeps a currency as text, but it reads as a number. */
export function isNumericField(field: CollectionField): boolean {
  return field.kind === 'number' || field.datatype === 'currency';
}

function fieldColumnWidth(field: CollectionField): number {
  if (isNumericField(field) || field.kind === 'boolean') return 110;
  return field.kind === 'date' ? 150 : defaultContentColumnWidth;
}

interface ColumnDefinition {
  readonly id: string;
  readonly label: string;
  readonly technical: boolean;
  readonly sortable: boolean;
  readonly defaultWidth: number;
  /** Names the item: the first column, set in heavier type. */
  readonly lead?: true;
  /** Numbers, aligned right so their digits line up. */
  readonly numeric?: true;
}

export type ContentItemColumn =
  ContentValueColumn | (ColumnDefinition & { readonly kind: 'status' });

export type ContentValueColumn = ColumnDefinition & {
  readonly kind: 'value';
  /** The value is WYSIWYG HTML, shown formatted rather than as text. */
  readonly richText: boolean;
  /** The value holds related item ZUIDs, shown by name when those items are loaded. */
  readonly relationship: boolean;
  /** A yes/no field, which Zesty stores as 1 and 0. */
  readonly yesNo: boolean;
  read(item: ContentItem): unknown;
};

/** The column of an item's publication status, which the graph knows rather than the item. */
export const statusColumnId = '$status';

export function contentItemColumns(
  schema: Pick<CollectionSchema, 'fields'>,
  items: readonly ContentItem[],
): readonly ContentItemColumn[] {
  const extraMetadataKeys = [
    ...new Set(
      items.flatMap((item) =>
        Object.keys(item.metadata).filter((key) => !fixedMetadataKeys.has(key)),
      ),
    ),
  ].sort();
  const labelField = labelFieldOf(schema.fields);
  const labelColumn = labelField && {
    ...fieldColumn(labelField),
    defaultWidth: labelColumnWidth,
    lead: true as const,
  };
  const zuid = technicalColumn('$id', 'ZUID', 160, (item) => item.id);

  return [
    // What tells items apart: the name, when a field holds one, and the ZUID.
    ...(labelColumn ? [labelColumn] : []),
    zuid,
    {
      kind: 'status',
      id: statusColumnId,
      label: 'Status',
      technical: false,
      sortable: false,
      defaultWidth: 168,
    },
    ...schema.fields.filter((field) => field !== labelField).map(fieldColumn),
    technicalColumn('$created', 'Created', 180, (item) => item.metadata.created),
    technicalColumn('$modified', 'Modified', 180, (item) => item.metadata.modified),
    {
      ...technicalColumn('$version', 'Version', 110, (item) => item.metadata.version),
      numeric: true,
    },
    ...extraMetadataKeys.map((key) =>
      technicalColumn(`$meta.${key}`, key, 180, (item) => item.metadata[key]),
    ),
    technicalColumn('$raw', 'Raw JSON', 260, (item) => item.raw, false),
  ];
}

function fieldColumn(field: CollectionField): ContentValueColumn {
  return {
    kind: 'value',
    id: field.name,
    label: field.label,
    technical: false,
    sortable: true,
    defaultWidth: fieldColumnWidth(field),
    ...(isNumericField(field) ? { numeric: true } : {}),
    richText: field.datatype?.startsWith('wysiwyg') ?? false,
    relationship: field.kind === 'relationship',
    yesNo: field.kind === 'boolean',
    read: (item) => item.fields[field.name],
  };
}

function technicalColumn(
  id: string,
  label: string,
  defaultWidth: number,
  read: (item: ContentItem) => unknown,
  sortable = true,
): ContentItemColumn {
  return {
    kind: 'value',
    id,
    label,
    technical: true,
    sortable,
    defaultWidth,
    richText: false,
    relationship: false,
    yesNo: false,
    read,
  };
}

export function columnIdForSort(sort: SortState): string {
  if (sort.fieldPath[0] === 'fields' && sort.fieldPath[1]) {
    return sort.fieldPath.slice(1).join('.');
  }
  const path = sort.fieldPath.join('.');
  if (sort.fieldPath[0] === 'metadata' && sort.fieldPath[1]) {
    if (fixedMetadataKeys.has(sort.fieldPath[1]) && sort.fieldPath.length === 2) {
      return `$${sort.fieldPath[1]}`;
    }
    return `$meta.${sort.fieldPath.slice(1).join('.')}`;
  }
  return ['id', 'created', 'modified', 'version'].includes(path) ? `$${path}` : path;
}

export function sortForColumn(columnId: string, direction: SortState['direction']): SortState {
  if (columnId.startsWith('$meta.')) {
    return { fieldPath: ['metadata', columnId.slice('$meta.'.length)], direction };
  }
  if (columnId === '$id') return { fieldPath: ['id'], direction };
  if (columnId.startsWith('$')) {
    return { fieldPath: ['metadata', columnId.slice(1)], direction };
  }
  return { fieldPath: ['fields', ...columnId.split('.')], direction };
}

export function initialColumnVisibility(
  columns: readonly ContentItemColumn[],
  savedColumnIds: NodePresentation['visibleColumns'],
  statusColumnHidden = false,
): Readonly<Record<string, boolean>> {
  const usesDefaults = savedColumnIds.includes('*');
  return Object.fromEntries(
    columns.map((column) => [
      column.id,
      column.kind === 'status'
        ? !statusColumnHidden
        : usesDefaults
          ? column.id === '$id' || !column.technical
          : savedColumnIds.includes(column.id),
    ]),
  );
}

export function hiddenColumnIds(
  columns: readonly ContentItemColumn[],
  savedColumnIds: NodePresentation['visibleColumns'],
  statusColumnHidden = false,
): ReadonlySet<string> {
  const visibility = initialColumnVisibility(columns, savedColumnIds, statusColumnHidden);
  return new Set(columns.filter((column) => !visibility[column.id]).map((column) => column.id));
}

export function visibleColumnIds(
  columns: readonly ContentItemColumn[],
  visibility: Readonly<Record<string, boolean>>,
): readonly string[] {
  return columns.filter((column) => visibility[column.id] !== false).map((column) => column.id);
}

// Relationship cells, searches, and sorts name the same items over and over.
const labelsByItem = new WeakMap<ContentItem, string>();

// Human-readable item name for buttons and titles; falls back to the ZUID when untitled.
export function itemDisplayLabel(item: ContentItem): string {
  const known = labelsByItem.get(item);
  if (known !== undefined) return known;
  const names = [
    ...labelFieldNames,
    ...Object.keys(item.fields).filter(
      (name) => !labelFieldNames.includes(name) && labelFieldPattern.test(name),
    ),
  ];
  const name = names.find((candidate) => !isBlankValue(item.fields[candidate]));
  const label = name === undefined ? item.id : formatContentValue(item.fields[name]);
  labelsByItem.set(item, label);
  return label;
}

/** The ZUIDs in a relationship value, which Zesty stores as one ZUID or comma-separated ZUIDs. */
export function relatedItemIds(value: string): readonly string[] {
  return value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Names for the items in a relationship value. Items that are not loaded keep their ZUID.
 * Undefined when no item is loaded, so the ZUIDs show as-is.
 */
export function relatedItemNames(
  value: unknown,
  items: ReadonlyMap<string, ContentItem>,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ids = relatedItemIds(value);
  if (!ids.some((id) => items.has(id))) return undefined;
  return ids
    .map((id) => {
      const item = items.get(id);
      return item ? itemDisplayLabel(item) : id;
    })
    .join(', ');
}

/**
 * How a table cell shows a value when it differs from the stored value: related items by name,
 * and yes/no fields as Yes and No. Undefined shows the stored value.
 */
export function cellText(
  column: Pick<ContentValueColumn, 'relationship' | 'yesNo'>,
  value: unknown,
  loadedItems: () => ReadonlyMap<string, ContentItem>,
): string | undefined {
  if (column.relationship) return relatedItemNames(value, loadedItems());
  if (!column.yesNo) return undefined;
  const answer = yesNoValue(value);
  return answer === undefined ? undefined : answer ? 'Yes' : 'No';
}

export function isHtml(value: unknown): value is string {
  return typeof value === 'string' && /<\/?[a-z][^>]*>/i.test(value);
}

/** How a collection's fields read outside its table: their labels, order, and shown values. */
export interface ItemFieldPresentation {
  /** Undefined for a field the schema lacks, e.g. one that only old versions hold. */
  readonly label: (name: string) => string | undefined;
  /** The text a table cell shows when it differs from the stored value, from cellText. */
  readonly text: (name: string, value: unknown) => string | undefined;
  /**
   * Names what copying a stored value gives: the field, and the form of the value when the table
   * shows it otherwise, e.g. "Tags ZUIDs", "Featured as 0", or "Body as HTML".
   */
  readonly copyName: (name: string, value: unknown) => string;
  /** Sorts by field as the table does: the item's name, the schema's order, then unknown fields. */
  readonly inOrder: <Value>(values: readonly Value[], nameOf: (value: Value) => string) => Value[];
}

export function itemFieldPresentation(
  schema: Pick<CollectionSchema, 'fields'> | undefined,
  loadedItems: () => ReadonlyMap<string, ContentItem>,
): ItemFieldPresentation {
  const schemaFields = schema?.fields ?? [];
  const labelField = labelFieldOf(schemaFields);
  const fields = labelField
    ? [labelField, ...schemaFields.filter((field) => field !== labelField)]
    : schemaFields;
  const columns = new Map(fields.map((field) => [field.name, fieldColumn(field)]));
  const positions = new Map(fields.map((field, index) => [field.name, index]));
  const position = (name: string) => positions.get(name) ?? fields.length;
  const text = (name: string, value: unknown) => {
    const column = columns.get(name);
    return column && cellText(column, value, loadedItems);
  };
  return {
    label: (name) => columns.get(name)?.label,
    text,
    copyName: (name, value) => {
      const column = columns.get(name);
      const label = column?.label ?? name;
      if (isHtml(value)) return `${label} as HTML`;
      if (text(name, value) === undefined) return label;
      if (!column?.relationship) return `${label} as ${String(value)}`;
      return `${label} ${relatedItemIds(String(value)).length === 1 ? 'ZUID' : 'ZUIDs'}`;
    },
    inOrder: (values, nameOf) =>
      values.toSorted((left, right) => position(nameOf(left)) - position(nameOf(right))),
  };
}

// Zesty Manager editor page for an item; collections outside content and blocks have none.
export function managerItemUrl(
  reference: Pick<CollectionReference, 'managerBaseUrl' | 'area' | 'modelZuid'>,
  itemId: ItemZuid,
): string | undefined {
  if (reference.area === 'other') return undefined;
  return `${reference.managerBaseUrl}/${reference.area}/${reference.modelZuid}/${itemId}`;
}

/** Stands for a value that has nothing to show. */
export const noValue = '\u2014';

/** Whether a value has nothing to show but a dash. */
export function isBlankValue(value: unknown): boolean {
  return formatContentValue(value) === noValue;
}

/** A value as one line of text, with a dash when it has none to show. */
export function formatContentValue(value: unknown): string {
  if (value === null || value === undefined) return noValue;
  if (typeof value === 'string') return stripHtml(value) || noValue;
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return `${value}`;
  }
  return typeof value === 'symbol' ? (value.description ?? 'Symbol') : '[Function]';
}

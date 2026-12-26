import type {
  CollectionField,
  CollectionSchema,
  CollectionSnapshot,
  ContentItem,
  FieldPath,
  ItemZuid,
  ModelZuid,
  RelationshipDefinition,
  Scalar,
} from '../domain';
import { isScalar } from './query';

export type RelationshipIndex = ReadonlyMap<Scalar, readonly ItemZuid[]>;

export interface NativeRelationshipCandidate {
  readonly field: CollectionField;
  readonly relationship: Extract<RelationshipDefinition, { readonly kind: 'native' }>;
}

function relationshipJoinPaths(relationship: RelationshipDefinition): {
  readonly parent: FieldPath;
  readonly child: FieldPath;
} {
  if (relationship.kind === 'custom') {
    return { parent: relationship.parentField, child: relationship.childField };
  }
  return relationship.fieldSide === 'parent'
    ? { parent: relationship.field, child: ['id'] }
    : { parent: ['id'], child: relationship.field };
}

/** Item metadata a relationship can join on, beside content fields and the item ZUID. */
export const metadataJoinPaths: ReadonlySet<string> = new Set(['created', 'modified', 'version']);

function itemPathValue(item: ContentItem, path: FieldPath): unknown {
  const [head, ...tail] = path;
  if (!head) return undefined;
  let value: unknown;
  if (head === 'id') value = item.id;
  else if (head === 'metadata') value = item.metadata;
  else if (metadataJoinPaths.has(head) && !Object.hasOwn(item.fields, head)) {
    value = item.metadata[head];
  } else value = item.fields[head];

  for (const segment of tail) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    value = (value as Readonly<Record<string, unknown>>)[segment];
  }
  return value;
}

export function buildRelationshipIndex(
  children: CollectionSnapshot,
  relationship: RelationshipDefinition,
): RelationshipIndex {
  const mutable = new Map<Scalar, ItemZuid[]>();
  const childField = relationshipJoinPaths(relationship).child;
  for (const item of children.items) {
    for (const key of joinKeys(itemPathValue(item, childField), relationship)) {
      const matches = mutable.get(key);
      if (matches) matches.push(item.id);
      else mutable.set(key, [item.id]);
    }
  }
  return mutable;
}

// The keys a relationship joins an item's value on, each once.
function joinKeys(value: unknown, relationship: RelationshipDefinition): readonly Scalar[] {
  if (relationship.kind === 'custom') return isScalar(value) ? [value] : [];
  const references = nativeReferences(value);
  return references.length > 1 ? [...new Set(references)] : references;
}

// Reads the item ZUIDs a native relationship value points at. Zesty stores
// one_to_many values as one comma-separated string, e.g. "7-a,7-b".
function nativeReferences(value: unknown): readonly Scalar[] {
  if (Array.isArray(value)) return value.flatMap(nativeReferences);
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((zuid) => zuid.trim())
      .filter((zuid) => zuid !== '');
  }
  if (isScalar(value)) return [value];
  if (typeof value === 'object' && value !== null && 'zuid' in value) {
    const zuid = (value as { readonly zuid?: unknown }).zuid;
    return isScalar(zuid) ? [zuid] : [];
  }
  return [];
}

const noRelatedItems: readonly ItemZuid[] = [];

// A parent with one key shares the index's list, so parents with the same key cost no extra memory.
function relatedItemsForKeys(
  keys: readonly Scalar[],
  childIndex: RelationshipIndex,
): readonly ItemZuid[] {
  const [firstKey] = keys;
  if (firstKey === undefined) return noRelatedItems;
  if (keys.length === 1) return childIndex.get(firstKey) ?? noRelatedItems;
  const matches: ItemZuid[] = [];
  for (const key of keys) {
    for (const itemId of childIndex.get(key) ?? noRelatedItems) matches.push(itemId);
  }
  return matches;
}

export function joinRelatedItems(
  parents: CollectionSnapshot,
  childIndex: RelationshipIndex,
  relationship: RelationshipDefinition,
): ReadonlyMap<ItemZuid, readonly ItemZuid[]> {
  const result = new Map<ItemZuid, readonly ItemZuid[]>();
  const parentField = relationshipJoinPaths(relationship).parent;
  for (const parent of parents.items) {
    const keys = joinKeys(itemPathValue(parent, parentField), relationship);
    result.set(parent.id, relatedItemsForKeys(keys, childIndex));
  }
  return result;
}

function sameFieldPath(left: FieldPath, right: FieldPath): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

/** True when both relationships use the same field on the same side. */
export function sameNativeRelationship(
  left: NativeRelationshipCandidate['relationship'],
  right: NativeRelationshipCandidate['relationship'],
): boolean {
  return (
    left.fieldSide === right.fieldSide &&
    left.relatedModelZuid === right.relatedModelZuid &&
    sameFieldPath(left.field, right.field)
  );
}

export function findNativeRelationships(
  parentSchema: CollectionSchema,
  childModelZuid: ModelZuid,
): readonly CollectionField[] {
  return parentSchema.fields.filter(
    (field) => field.kind === 'relationship' && field.relatedModelZuid === childModelZuid,
  );
}

export function findNativeRelationshipCandidates(
  parentSchema: CollectionSchema,
  childSchema: CollectionSchema,
): readonly NativeRelationshipCandidate[] {
  const parentCandidates = findNativeRelationships(parentSchema, childSchema.modelZuid).map(
    (field): NativeRelationshipCandidate => ({
      field,
      relationship: {
        kind: 'native',
        fieldSide: 'parent',
        field: [field.name],
        relatedModelZuid: childSchema.modelZuid,
      },
    }),
  );
  const childCandidates = findNativeRelationships(childSchema, parentSchema.modelZuid).map(
    (field): NativeRelationshipCandidate => ({
      field,
      relationship: {
        kind: 'native',
        fieldSide: 'child',
        field: [field.name],
        relatedModelZuid: parentSchema.modelZuid,
      },
    }),
  );
  return [...parentCandidates, ...childCandidates];
}

export function validateRelationshipPaths(
  relationship: RelationshipDefinition,
  parentPaths: readonly string[],
  childPaths: readonly string[],
): { readonly valid: boolean; readonly invalidPaths: readonly string[] } {
  const invalidPaths: string[] = [];
  const { parent: parentField, child: childField } = relationshipJoinPaths(relationship);
  const parent = parentField.join('.');
  if (!parentPaths.includes(parent)) invalidPaths.push(`parent.${parent}`);
  const child = childField.join('.');
  if (!childPaths.includes(child)) invalidPaths.push(`child.${child}`);
  return { valid: invalidPaths.length === 0, invalidPaths };
}

export function scalarFieldPaths(
  schema: CollectionSchema,
  snapshot?: CollectionSnapshot,
): readonly string[] {
  const paths = new Set<string>(['id', ...metadataJoinPaths]);
  for (const field of schema.fields) {
    if (field.kind !== 'structured') paths.add(field.name);
  }

  const visit = (value: unknown, path: readonly string[], depth: number) => {
    if (depth > 5 || value === null || value === undefined || Array.isArray(value)) return;
    if (isScalar(value)) {
      paths.add(path.join('.'));
      return;
    }
    if (typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) visit(child, [...path, key], depth + 1);
  };
  for (const item of snapshot?.items ?? []) {
    for (const [name, value] of Object.entries(item.fields)) visit(value, [name], 1);
  }
  return [...paths].sort();
}

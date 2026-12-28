import { describe, expect, it } from 'vitest';
import {
  generateRelationshipGraph,
  type CollectionField,
  type RelationshipDefinition,
  type CollectionSchema,
  type ContentItem,
  type ModelZuid,
} from '../domain';
import { collectionNode as node } from '../test/fixtures';
import {
  addCollectionNode,
  buildRelationshipIndex,
  findNativeRelationshipCandidates,
  findNativeRelationships,
  joinRelatedItems,
  removeCollectionNode,
  renameCollectionNode,
  scalarFieldPaths,
  updateCollectionRelationship,
  updateNodePresentation,
  validateCollectionTree,
  validateRelationshipPaths,
  withPresentationsOf,
} from './index';

const graph = generateRelationshipGraph(200);
const [parent0, parent1] = graph.parents.items as [ContentItem, ContentItem];
const [child0, child1] = graph.children.items as [ContentItem, ContentItem];
const custom = { kind: 'custom', parentField: ['childKey'], childField: ['parentKey'] } as const;
const native = (fieldSide: 'parent' | 'child', field: string) =>
  ({
    kind: 'native',
    fieldSide,
    field: [field],
    relatedModelZuid: fieldSide === 'parent' ? '6-fixture-children' : '6-fixture-parents',
  }) as const;

// The IDs of the child items related to each parent item, in parent order.
function join(
  parents: readonly ContentItem[],
  children: readonly ContentItem[],
  relationship: RelationshipDefinition,
) {
  const index = buildRelationshipIndex({ ...graph.children, items: children }, relationship);
  const joined = joinRelatedItems({ ...graph.parents, items: parents }, index, relationship);
  return parents.map((parent) => joined.get(parent.id));
}

describe('relationship indexes', () => {
  it('indexes custom scalar paths once and preserves all matches', () => {
    const joined = joinRelatedItems(
      graph.parents,
      buildRelationshipIndex(graph.children, custom),
      custom,
    );
    expect(joined.get(parent0.id)).toHaveLength(2);
    expect(joined.get(graph.parents.items[100]!.id)).toEqual(joined.get(parent0.id));
  });

  it('joins a parent to more children than a function call can take as arguments', () => {
    const children = Array.from({ length: 150_000 }, (_, index) => ({
      ...child0,
      id: `7-fanout-${index}` as const,
      fields: { parentKey: 'shared' },
    }));
    const [related] = join([{ ...parent0, fields: { childKey: 'shared' } }], children, custom);
    expect(related).toHaveLength(150_000);
  });

  it('relates each child once when a native value repeats its ZUID', () => {
    const relationship = native('parent', 'children');
    const parent = { ...parent0, fields: { children: `${child0.id}, ${child1.id},${child0.id}` } };
    expect(join([parent], [child0, child1], relationship)).toEqual([[child0.id, child1.id]]);
    const sameChild = { ...child0, fields: { parents: `${parent0.id},${parent0.id}` } };
    expect(join([parent0], [sameChild], native('child', 'parents'))).toEqual([[child0.id]]);
  });

  it('uses strict typed equality and retains unmatched parents', () => {
    expect(
      join(
        [
          { ...parent0, fields: { childKey: 7 } },
          { ...parent1, fields: { childKey: 'missing' } },
        ],
        [
          { ...child0, fields: { parentKey: 7 } },
          { ...child1, fields: { parentKey: '7' } },
        ],
        custom,
      ),
    ).toEqual([[child0.id], []]);
  });

  it('joins custom paths on item metadata unless a content field has that name', () => {
    const version = { kind: 'custom', parentField: ['version'], childField: ['version'] } as const;
    expect(
      join(
        [{ ...parent0, fields: {}, metadata: { version: 3 } }],
        [
          { ...child0, fields: {}, metadata: { version: 3 } },
          { ...child1, fields: { version: 4 }, metadata: { version: 3 } },
        ],
        version,
      ),
    ).toEqual([[child0.id]]);
  });

  it('joins on a content field named like an item part', () => {
    const raw = { kind: 'custom', parentField: ['raw'], childField: ['raw'] } as const;
    expect(
      join([{ ...parent0, fields: { raw: 'r1' } }], [{ ...child0, fields: { raw: 'r1' } }], raw),
    ).toEqual([[child0.id]]);
  });

  it.each([
    ['an item reference list', [child0.id, child1.id]],
    ['a one_to_many value stored as comma-separated ZUIDs', `${child0.id},${child1.id}`],
  ])('resolves a native relationship field holding %s', (_, value) => {
    const parent = { ...parent0, fields: { links: value } };
    expect(join([parent], graph.children.items, native('parent', 'links'))).toEqual([
      ['7-child-000000', '7-child-000001'],
    ]);
  });

  it('joins child items through a native relationship field declared by the child', () => {
    const child = { ...child0, fields: { article: { zuid: parent0.id } } };
    expect(join([parent0], [child], native('child', 'article'))).toEqual([[child0.id]]);
  });

  it('proposes every native relationship field, on either collection', () => {
    const link = (name: string, relatedModelZuid: ModelZuid): CollectionField => ({
      id: `12-${name}123`,
      name,
      label: name,
      kind: 'relationship',
      relatedModelZuid,
    });
    const stories: CollectionSchema = {
      modelZuid: '6-stories12',
      label: 'Stories',
      fields: [link('author', '6-people123'), link('reviewer', '6-people123')],
    };
    expect(findNativeRelationships(stories, '6-people123').map((field) => field.name)).toEqual([
      'author',
      'reviewer',
    ]);

    const comments: CollectionSchema = {
      modelZuid: '6-comments123',
      label: 'Comments',
      fields: [link('article', '6-articles123')],
    };
    const articles: CollectionSchema = {
      modelZuid: '6-articles123',
      label: 'Articles',
      fields: [],
    };
    expect(findNativeRelationshipCandidates(articles, comments)).toEqual([
      {
        field: comments.fields[0],
        relationship: {
          kind: 'native',
          fieldSide: 'child',
          field: ['article'],
          relatedModelZuid: '6-articles123',
        },
      },
    ]);
  });

  it.each<[RelationshipDefinition, string]>([
    [{ kind: 'custom', parentField: ['legacy'], childField: ['parentKey'] }, 'parent.legacy'],
    [{ ...native('child', 'legacyArticle') }, 'child.legacyArticle'],
  ])('marks a stale relationship path without discarding it: %j', (relationship, invalid) => {
    expect(
      validateRelationshipPaths(relationship, ['id', 'childKey'], ['id', 'parentKey']),
    ).toEqual({ valid: false, invalidPaths: [invalid] });
  });

  it('discovers and validates complete nested scalar paths', () => {
    const paths = scalarFieldPaths(
      {
        modelZuid: '6-fixture-parents',
        label: 'Parents',
        fields: [{ id: '12-profile0', name: 'profile', label: 'Profile', kind: 'structured' }],
      },
      {
        ...graph.parents,
        items: [{ ...parent0, fields: { profile: { owner: { zuid: '7-owner-000001' } } } }],
      },
    );
    expect(paths).toContain('profile.owner.zuid');
    expect(
      validateRelationshipPaths({ ...custom, parentField: ['profile', 'owner', 'zuid'] }, paths, [
        'parentKey',
      ]),
    ).toEqual({ valid: true, invalidPaths: [] });
  });
});

describe('collection tree operations', () => {
  it('allows duplicate collection roles while keeping node IDs unique', () => {
    const root = node('node-root', '6-root');
    const first = addCollectionNode(root, 'node-root', node('node-author', '6-people'));
    const second = first.ok
      ? addCollectionNode(first.root, 'node-root', node('node-reviewer', '6-people'))
      : first;
    expect(second.ok && second.root.children.map((child) => child.id)).toEqual([
      'node-author',
      'node-reviewer',
    ]);
  });

  it('rejects cross-instance nodes, cycles, depth over five, and more than 20 nodes', () => {
    const root = node('node-root', '6-root');
    const foreign = {
      ...node('node-foreign', '6-foreign'),
      reference: {
        ...node('node-foreign-copy', '6-foreign').reference,
        instanceZuid: '8-other' as const,
      },
    };
    expect(addCollectionNode(root, 'node-root', foreign)).toMatchObject({
      ok: false,
      reason: 'Every collection node must belong to the root instance and deployment.',
    });

    const cycle = node('node-child', '6-child', [root]);
    expect(addCollectionNode(root, 'node-root', cycle)).toMatchObject({ ok: false });

    const tooDeep = node('node-1', '6-one', [
      node('node-2', '6-two', [
        node('node-3', '6-three', [
          node('node-4', '6-four', [node('node-5', '6-five', [node('node-6', '6-six')])]),
        ]),
      ]),
    ]);
    expect(validateCollectionTree(tooDeep)).toMatchObject({
      ok: false,
      reason: 'A view may contain at most 5 levels.',
    });

    const tooWide = node(
      'node-wide',
      '6-wide',
      Array.from({ length: 20 }, (_, index) => node(`node-${index}`, `6-${index}model`)),
    );
    expect(validateCollectionTree(tooWide)).toMatchObject({
      ok: false,
      reason: 'A view may contain at most 20 nodes.',
    });
  });

  it('renames a role and removes its complete subtree', () => {
    const root = node('node-root', '6-root', [
      node('node-child', '6-child', [node('node-grandchild', '6-grandchild')]),
    ]);
    const renamed = renameCollectionNode(root, 'node-child', 'Authors');
    expect(renamed.children[0]?.name).toBe('Authors');
    const removed = removeCollectionNode(renamed, 'node-child');
    expect(removed?.children).toEqual([]);
  });

  it('updates saved presentation state immutably', () => {
    const root = node('node-root', '6-root');
    const presentation = {
      ...root.presentation,
      freeText: 'shared state',
      visibleColumns: ['title'],
    };
    const updated = updateNodePresentation(root, root.id, presentation);
    expect(updated.presentation).toEqual(presentation);
    expect(root.presentation.freeText).toBe('');
  });

  it('restores a removed subtree with the presentation chosen since', () => {
    const before = node('node-root', '6-root', [node('node-child', '6-child')]);
    const sorted = { ...before.presentation, freeText: 'later' };
    const after = updateNodePresentation(
      removeCollectionNode(before, 'node-child')!,
      'node-root',
      sorted,
    );

    const restored = withPresentationsOf(before, after);
    expect(restored.presentation.freeText).toBe('later');
    expect(restored.children.map((child) => child.id)).toEqual(['node-child']);
  });

  it('repairs a relationship without replacing the collection node', () => {
    const root = node('node-root', '6-root', [node('node-child', '6-child')]);
    const relationship = {
      kind: 'custom' as const,
      parentField: ['profile', 'owner', 'zuid'],
      childField: ['parentKey'],
    };
    const updated = updateCollectionRelationship(root, 'node-child', relationship);
    expect(updated.children[0]?.relationship).toEqual(relationship);
    expect(updated.children[0]?.id).toBe(root.children[0]?.id);
  });
});

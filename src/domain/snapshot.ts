import { Result, Schema } from 'effect';
import type { CollectionPage, ContentItem, ContentItemVersion, ExplorerError } from './types';
import { ItemZuidSchema, UserZuidSchema } from './zuid-schema';
import { decodeShape } from './error-diagnostic';

// Zesty adds fields over time; an item keeps every one it sends, at each level, in `raw`.
const UnknownRecordSchema = Schema.Record(Schema.String, Schema.Unknown);

const ItemMetadataSchema = Schema.StructWithRest(
  Schema.Struct({
    ZUID: ItemZuidSchema,
    createdAt: Schema.String,
    updatedAt: Schema.String,
    version: Schema.Number,
  }),
  [UnknownRecordSchema],
);

const RawItemSchema = Schema.StructWithRest(
  Schema.Struct({ data: UnknownRecordSchema, meta: ItemMetadataSchema }),
  [UnknownRecordSchema],
);

const CollectionPageSchema = Schema.Struct({ data: Schema.Array(RawItemSchema) });

const VersionWebSchema = Schema.StructWithRest(
  Schema.Struct({
    versionZUID: Schema.optional(Schema.Unknown),
    createdAt: Schema.optional(Schema.String),
    createdByUserZUID: Schema.optional(Schema.NullOr(UserZuidSchema)),
  }),
  [UnknownRecordSchema],
);

const RawVersionItemSchema = Schema.StructWithRest(
  Schema.Struct({
    data: UnknownRecordSchema,
    meta: ItemMetadataSchema,
    web: Schema.optional(VersionWebSchema),
  }),
  [UnknownRecordSchema],
);

const ItemVersionsResponseSchema = Schema.Struct({ data: Schema.Array(RawVersionItemSchema) });

// `created` and `modified` always come from Zesty's own timestamps, even when the metadata
// also carries fields with those names.
function normalizeItem(raw: typeof RawItemSchema.Type): ContentItem {
  const metadata = Object.fromEntries(
    Object.entries(raw.meta).flatMap(([name, value]): [string, unknown][] => {
      if (name === 'ZUID' || name === 'created' || name === 'modified') return [];
      if (name === 'createdAt') return [['created', value]];
      if (name === 'updatedAt') return [['modified', value]];
      return [[name, value]];
    }),
  );
  return { id: raw.meta.ZUID, fields: raw.data, metadata, raw };
}

export function decodeCollectionPage(input: unknown): Result.Result<CollectionPage, ExplorerError> {
  return decodeShape(
    CollectionPageSchema,
    'Zesty returned collection data in an unsupported shape.',
    input,
  ).pipe(Result.map((page) => ({ items: page.data.map(normalizeItem) })));
}

export function decodeItemVersions(
  input: unknown,
): Result.Result<readonly ContentItemVersion[], ExplorerError> {
  return decodeShape(
    ItemVersionsResponseSchema,
    'Zesty returned item versions in an unsupported shape.',
    input,
  ).pipe(
    Result.map(({ data }) =>
      data.map((raw) => ({
        number: raw.meta.version,
        ...(raw.web?.createdAt ? { savedAt: raw.web.createdAt } : {}),
        ...(raw.web?.createdByUserZUID ? { authorZuid: raw.web.createdByUserZUID } : {}),
        item: normalizeItem(raw),
      })),
    ),
  );
}

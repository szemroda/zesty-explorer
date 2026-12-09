import { Result, Schema } from 'effect';
import type { CollectionPage, ContentItem, ContentItemVersion, ExplorerError } from './types';
import { ItemZuidSchema, UserZuidSchema } from './zuid-schema';
import { diagnosticParseOptions, unsupportedShapeError } from './error-diagnostic';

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

function normalizeItem(raw: typeof RawItemSchema.Type): ContentItem {
  const decodedMetadata = Schema.decodeUnknownSync(ItemMetadataSchema)(raw.meta);
  const rawMetadata =
    typeof raw.meta === 'object' && raw.meta !== null && !Array.isArray(raw.meta) ? raw.meta : {};
  const metadata: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(rawMetadata)) {
    if (name === 'ZUID') continue;
    if (name === 'createdAt') metadata.created = value;
    else if (name === 'updatedAt') metadata.modified = value;
    else metadata[name] = value;
  }

  return {
    id: decodedMetadata.ZUID,
    fields: raw.data,
    metadata,
    raw,
  };
}

export function decodeCollectionPage(input: unknown): Result.Result<CollectionPage, ExplorerError> {
  return Schema.decodeUnknownResult(
    CollectionPageSchema,
    diagnosticParseOptions,
  )(input).pipe(
    Result.map((page) => ({ items: page.data.map(normalizeItem) })),
    Result.mapError((error) =>
      unsupportedShapeError('Zesty returned collection data in an unsupported shape.', error),
    ),
  );
}

export function decodeItemVersions(
  input: unknown,
): Result.Result<readonly ContentItemVersion[], ExplorerError> {
  return Schema.decodeUnknownResult(
    ItemVersionsResponseSchema,
    diagnosticParseOptions,
  )(input).pipe(
    Result.map(({ data }) =>
      data.map((raw) => ({
        number: raw.meta.version,
        ...(raw.web?.createdAt ? { savedAt: raw.web.createdAt } : {}),
        ...(raw.web?.createdByUserZUID ? { authorZuid: raw.web.createdByUserZUID } : {}),
        item: normalizeItem(raw),
      })),
    ),
    Result.mapError((error) =>
      unsupportedShapeError('Zesty returned item versions in an unsupported shape.', error),
    ),
  );
}

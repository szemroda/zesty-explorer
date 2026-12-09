import { Effect, Result, Schema, Semaphore } from 'effect';
import { instanceReferenceFor, isInstanceZuid } from '../collection-reference';
import { defaultRequestBudget, retryAfterMs, type RequestBudget } from './request-budget';
import {
  collectionItemLimit,
  decodeCollectionPage,
  deploymentLabels,
  decodeItemVersions,
  diagnosticParseOptions,
  isCodeFileZuid,
  isModelZuid,
  ItemZuidSchema,
  safeRequestUrl,
  unsupportedShapeError,
  UserZuidSchema,
  type CodeFile,
  type CodeFileList,
  type CodeFileVersion,
  type CodeFileVersionList,
  type CodeState,
  type CollectionCatalog,
  type CollectionCatalogEntry,
  type CollectionCatalogGroup,
  type CollectionField,
  type CollectionReference,
  type CollectionSchema,
  type CollectionSnapshot,
  type ContentItem,
  type ContentLanguage,
  type Deployment,
  type ExplorerError,
  type ExplorerDecodingIssue,
  type ExplorerErrorDiagnostic,
  type ExplorerRequestOperation,
  type FieldKind,
  type FieldZuid,
  type InstanceReference,
  type InstanceList,
  type InstanceListEntry,
  type InstanceUser,
  type ItemPublishing,
  type ModelPublishing,
  type PreviewLock,
} from '../domain';
import type {
  ZestyApi,
  ZestyApiOptions,
  ZestyTransport,
  ZestyTransportRequest,
  ZestyTransportResponse,
} from './types';

const FieldZuidSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) => /^12-[a-z0-9][a-z0-9-]{4,}$/i.test(value), {
      message: 'Field ZUID is invalid',
    }),
  ),
);
const ModelZuidSchema = Schema.String.pipe(
  Schema.refine(isModelZuid, { message: 'Related model ZUID is invalid' }),
);

const ScalarSchema = Schema.Union([Schema.String, Schema.Number, Schema.Boolean]);
const RawOptionsSchema = Schema.NullOr(
  Schema.Union([Schema.Array(ScalarSchema), Schema.Record(Schema.String, Schema.Unknown)]),
);

const RawFieldSchema = Schema.Struct({
  ZUID: FieldZuidSchema,
  name: Schema.String,
  label: Schema.String,
  datatype: Schema.String,
  required: Schema.optional(Schema.NullOr(Schema.Boolean)),
  relatedModelZUID: Schema.optional(Schema.NullOr(ModelZuidSchema)),
  options: Schema.optional(RawOptionsSchema),
  settings: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        options: Schema.optional(RawOptionsSchema),
      }),
    ),
  ),
});

const RawFieldsResponseSchema = Schema.Struct({ data: Schema.Array(RawFieldSchema) });
const RawCatalogResponseSchema = Schema.Struct({ data: Schema.Array(Schema.Unknown) });
const RawModelSchema = Schema.Struct({
  ZUID: ModelZuidSchema,
  label: Schema.String,
  name: Schema.String,
  type: Schema.String,
});

const RawCodeFileSchema = Schema.Struct({
  ZUID: Schema.String.pipe(Schema.refine(isCodeFileZuid, { message: 'Code file ZUID is invalid' })),
  fileName: Schema.String,
  type: Schema.String,
  code: Schema.NullOr(Schema.String),
  version: Schema.Number,
  updatedAt: Schema.optional(Schema.NullOr(Schema.String)),
  // Any other value, such as a stale ZUID, only means `this` stays unbound.
  contentModelZUID: Schema.optional(Schema.Unknown),
});

const RawCodeFileVersionSchema = Schema.Struct({
  version: Schema.Number,
  code: Schema.NullOr(Schema.String),
  createdAt: Schema.optional(Schema.NullOr(Schema.String)),
  updatedAt: Schema.optional(Schema.NullOr(Schema.String)),
  // Any other value only leaves the version without an author.
  createdByUserZUID: Schema.optional(Schema.Unknown),
});
const RawCodeFileVersionsResponseSchema = Schema.Struct({
  data: Schema.Array(RawCodeFileVersionSchema),
  _meta: Schema.optional(Schema.Struct({ totalResults: Schema.optional(Schema.Number) })),
});
const isUserZuid = Schema.is(UserZuidSchema);

const RawPublishingSchema = Schema.Struct({
  ZUID: Schema.String,
  version: Schema.Number,
  publishAt: Schema.optional(Schema.NullOr(Schema.String)),
  unpublishAt: Schema.optional(Schema.NullOr(Schema.String)),
  _active: Schema.Boolean,
});
const RawPublishingsResponseSchema = Schema.Struct({ data: Schema.Array(RawPublishingSchema) });
// A model's bulk list has no `_active` flag; its records are live between their two times.
const RawModelPublishingSchema = Schema.Struct({
  itemZUID: ItemZuidSchema,
  version: Schema.Number,
  publishAt: Schema.optional(Schema.NullOr(Schema.String)),
  unpublishAt: Schema.optional(Schema.NullOr(Schema.String)),
});
const RawModelPublishingsResponseSchema = Schema.Struct({
  data: Schema.Array(RawModelPublishingSchema),
});
const RawInstanceUserSchema = Schema.Struct({
  ZUID: UserZuidSchema,
  firstName: Schema.optional(Schema.NullOr(Schema.String)),
  lastName: Schema.optional(Schema.NullOr(Schema.String)),
  email: Schema.optional(Schema.NullOr(Schema.String)),
});
const RawInstanceUsersResponseSchema = Schema.Struct({ data: Schema.Array(RawInstanceUserSchema) });

const RawInstanceSchema = Schema.Struct({
  ZUID: Schema.String.pipe(Schema.refine(isInstanceZuid, { message: 'Instance ZUID is invalid' })),
  name: Schema.optional(Schema.Unknown),
});
const RawInstanceListMetaSchema = Schema.Struct({
  _meta: Schema.Struct({ totalResults: Schema.Number }),
});

const RawInstanceDetailsSchema = Schema.Struct({
  data: Schema.Struct({
    // Becomes part of a host name, so it must not carry anything else.
    randomHashID: Schema.String.pipe(
      Schema.check(
        Schema.makeFilter((value: string) => /^[a-z0-9-]+$/i.test(value), {
          message: 'Preview hash is invalid',
        }),
      ),
    ),
  }),
});
// Setting values are strings, or null when unset; checkboxes hold "0" or "1".
const RawSettingSchema = Schema.Struct({
  key: Schema.String,
  value: Schema.optional(Schema.NullOr(Schema.String)),
});
const RawDomainSchema = Schema.Struct({
  domain: Schema.String,
  branch: Schema.optional(Schema.NullOr(Schema.String)),
  updatedAt: Schema.optional(Schema.NullOr(Schema.String)),
});

const RawLanguageSchema = Schema.Struct({
  code: Schema.NonEmptyString,
  name: Schema.String,
  active: Schema.optional(Schema.Boolean),
  default: Schema.optional(Schema.Boolean),
});

const defaultOptions = {
  pageSize: 2_500,
  collectionLimit: collectionItemLimit,
  timeoutMs: 15_000,
  // A full page of items took Zesty up to 26 seconds while it was busy.
  collectionPageTimeoutMs: 60_000,
  retryDelaysMs: [150, 500, 1_500] as readonly number[],
};

// Zesty loads no faster with more pages at once, and at four it starts to answer with errors.
const collectionPageConcurrency = 2;
// What Zesty's own content list asks for. A page of 10,000 records took Zesty about one second.
const modelPublishingsPageSize = 10_000;

function fieldKind(datatype: string): FieldKind {
  const normalized = datatype.toLowerCase().replaceAll('_', '-');
  if (
    normalized.includes('relationship') ||
    normalized === 'one-to-one' ||
    normalized === 'one-to-many'
  ) {
    return 'relationship';
  }
  if (normalized.includes('bool') || normalized === 'yes-no') return 'boolean';
  if (normalized.includes('date') || normalized.includes('time')) return 'date';
  if (
    normalized.includes('number') ||
    normalized.includes('integer') ||
    normalized.includes('float')
  ) {
    return 'number';
  }
  if (
    normalized.includes('json') ||
    normalized.includes('object') ||
    normalized.includes('array')
  ) {
    return 'structured';
  }
  return 'text';
}

// Zesty sends options as a list of values or as a `value → label` record.
function fieldOptions(field: typeof RawFieldSchema.Type): Pick<CollectionField, 'options'> {
  const options = field.options ?? field.settings?.options;
  if (Array.isArray(options)) {
    return {
      options: options.flatMap((value) =>
        typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? [{ value, label: String(value) }]
          : [],
      ),
    };
  }
  if (options && typeof options === 'object') {
    return {
      options: Object.entries(options).map(([value, label]) => ({
        value,
        label: typeof label === 'string' && label !== '' ? label : value,
      })),
    };
  }
  return {};
}

function decodeSchema(
  reference: CollectionReference,
  input: unknown,
): Effect.Effect<CollectionSchema, ExplorerError> {
  const decoded = Schema.decodeUnknownResult(
    RawFieldsResponseSchema,
    diagnosticParseOptions,
  )(input);
  if (Result.isFailure(decoded)) {
    return Effect.fail(
      unsupportedShapeError(
        'Zesty returned model fields in an unsupported shape.',
        decoded.failure,
      ),
    );
  }

  const fields: CollectionField[] = decoded.success.data.map((field) => ({
    id: field.ZUID as FieldZuid,
    name: field.name,
    label: field.label,
    kind: fieldKind(field.datatype),
    datatype: field.datatype,
    ...(field.required ? { required: true } : {}),
    ...(field.relatedModelZUID ? { relatedModelZuid: field.relatedModelZUID } : {}),
    ...fieldOptions(field),
  }));
  return Effect.succeed({ modelZuid: reference.modelZuid, label: reference.modelZuid, fields });
}

const contentModelTypes = new Set(['content', 'dataset', 'item', 'pageset']);

function catalogGroup(type: string): CollectionCatalogGroup {
  const normalized = type.trim().toLowerCase();
  if (normalized === 'block' || normalized === 'blocks') return 'blocks';
  if (contentModelTypes.has(normalized)) return 'content';
  return 'other';
}

function prefixRecordIssues(
  error: ExplorerError,
  recordIndex: number,
): NonNullable<ExplorerError['diagnostic']>['issues'] {
  return error.diagnostic?.issues?.map((issue) => ({
    ...issue,
    path:
      issue.path === '$'
        ? `$.data[${recordIndex}]`
        : `$.data[${recordIndex}]${issue.path.slice(1)}`,
  }));
}

interface DecodedRecords<Record> {
  readonly records: readonly Record[];
  readonly received: number;
  readonly incomplete: boolean;
  readonly warning?: ExplorerError;
}

// Decodes a `{ data: [...] }` list record by record. Records that cannot be understood are
// omitted and reported in a warning instead of failing the whole list.
function decodeRecordList<Record>(
  input: unknown,
  schema: Schema.Decoder<Record>,
  messages: { readonly envelope: string; readonly record: string; readonly omitted: string },
): Effect.Effect<DecodedRecords<Record>, ExplorerError> {
  const envelope = Schema.decodeUnknownResult(
    RawCatalogResponseSchema,
    diagnosticParseOptions,
  )(input);
  if (Result.isFailure(envelope)) {
    return Effect.fail(unsupportedShapeError(messages.envelope, envelope.failure));
  }

  const records: Record[] = [];
  const issues: ExplorerDecodingIssue[] = [];
  let issuesOmitted = false;
  envelope.success.data.forEach((record, index) => {
    const decoded = Schema.decodeUnknownResult(schema, diagnosticParseOptions)(record);
    if (Result.isFailure(decoded)) {
      const recordError = unsupportedShapeError(messages.record, decoded.failure);
      const recordIssues = prefixRecordIssues(recordError, index) ?? [];
      const available = Math.max(0, 20 - issues.length);
      issues.push(...recordIssues.slice(0, available));
      if (recordIssues.length > available || recordError.diagnostic?.issuesOmitted)
        issuesOmitted = true;
      return;
    }
    records.push(decoded.success);
  });

  const incomplete = issues.length > 0 || issuesOmitted;
  return Effect.succeed({
    records,
    received: envelope.success.data.length,
    incomplete,
    ...(incomplete
      ? {
          warning: {
            kind: 'decoding' as const,
            message: messages.omitted,
            diagnostic: {
              ...(issues.length > 0 ? { issues } : {}),
              ...(issuesOmitted ? { issuesOmitted: true } : {}),
            },
          },
        }
      : {}),
  });
}

function decodeInstanceList(
  deployment: Deployment,
  input: unknown,
): Effect.Effect<InstanceList, ExplorerError> {
  return decodeRecordList(input, RawInstanceSchema, {
    envelope: 'Zesty returned the instance list in an unsupported shape.',
    record: 'An instance record is invalid.',
    omitted: 'Some instance records could not be understood and were omitted.',
  }).pipe(
    Effect.map(({ records, received, warning }): InstanceList => {
      const seen = new Set<string>();
      const instances = records.flatMap((record): InstanceListEntry[] => {
        const reference = instanceReferenceFor(record.ZUID, deployment);
        if (seen.has(reference.instanceZuid)) return [];
        seen.add(reference.instanceZuid);
        const name = typeof record.name === 'string' ? record.name.trim() : undefined;
        return [{ reference, ...(name ? { name } : {}) }];
      });
      const meta = Schema.decodeUnknownResult(RawInstanceListMetaSchema)(input);
      const total = Result.isSuccess(meta) ? meta.success._meta.totalResults : undefined;
      return {
        deployment,
        instances,
        ...(warning ? { warning } : {}),
        ...(total !== undefined && total > received
          ? { truncated: { returned: received, total } }
          : {}),
      };
    }),
  );
}

function decodeCatalog(
  reference: InstanceReference,
  input: unknown,
): Effect.Effect<CollectionCatalog, ExplorerError> {
  return decodeRecordList(input, RawModelSchema, {
    envelope: 'Zesty returned the collection catalog in an unsupported shape.',
    record: 'A collection record is invalid.',
    omitted: 'Some collection records could not be understood and were omitted.',
  }).pipe(
    Effect.map(({ records, incomplete, warning }) => ({
      collections: records.map((model): CollectionCatalogEntry => {
        const group = catalogGroup(model.type);
        return {
          label: model.label,
          name: model.name,
          type: model.type,
          group,
          reference: {
            instanceZuid: reference.instanceZuid,
            modelZuid: model.ZUID,
            deployment: reference.deployment,
            area: group,
            apiBaseUrl: reference.apiBaseUrl,
            managerBaseUrl: reference.managerBaseUrl,
          },
        };
      }),
      incomplete,
      ...(warning ? { warning } : {}),
    })),
  );
}

function decodeCodeFiles(
  state: CodeState,
  input: unknown,
): Effect.Effect<CodeFileList, ExplorerError> {
  return decodeRecordList(input, RawCodeFileSchema, {
    envelope: 'Zesty returned code files in an unsupported shape.',
    record: 'A code file record is invalid.',
    omitted: 'Some code files could not be understood and were omitted.',
  }).pipe(
    Effect.map(({ records, incomplete, warning }) => ({
      state,
      files: records.map((file): CodeFile => {
        const model = file.contentModelZUID;
        return {
          id: file.ZUID,
          fileName: file.fileName,
          type: file.type,
          code: file.code ?? '',
          version: file.version,
          ...(file.updatedAt ? { updatedAt: file.updatedAt } : {}),
          ...(typeof model === 'string' && isModelZuid(model) ? { contentModelZuid: model } : {}),
        };
      }),
      incomplete,
      ...(warning ? { warning } : {}),
    })),
  );
}

function decodeCodeFileVersions(input: unknown): Effect.Effect<CodeFileVersionList, ExplorerError> {
  const decoded = Schema.decodeUnknownResult(
    RawCodeFileVersionsResponseSchema,
    diagnosticParseOptions,
  )(input);
  if (Result.isFailure(decoded)) {
    return Effect.fail(
      unsupportedShapeError(
        'Zesty returned code file versions in an unsupported shape.',
        decoded.failure,
      ),
    );
  }
  const { data, _meta } = decoded.success;
  return Effect.succeed({
    versions: data
      .map((version): CodeFileVersion => {
        const savedAt = version.createdAt ?? version.updatedAt;
        const author = version.createdByUserZUID;
        return {
          number: version.version,
          code: version.code ?? '',
          ...(savedAt ? { savedAt } : {}),
          ...(isUserZuid(author) ? { authorZuid: author } : {}),
        };
      })
      .toSorted((left, right) => right.number - left.number),
    total: Math.max(_meta?.totalResults ?? 0, data.length),
  });
}

function decodePublishings(
  input: unknown,
): Effect.Effect<readonly ItemPublishing[], ExplorerError> {
  const decoded = Schema.decodeUnknownResult(
    RawPublishingsResponseSchema,
    diagnosticParseOptions,
  )(input);
  if (Result.isFailure(decoded)) {
    return Effect.fail(
      unsupportedShapeError(
        'Zesty returned item publishings in an unsupported shape.',
        decoded.failure,
      ),
    );
  }

  return Effect.succeed(
    decoded.success.data.map((publishing) => ({
      version: publishing.version,
      ...(publishing.publishAt ? { publishAt: publishing.publishAt } : {}),
      ...(publishing.unpublishAt ? { unpublishAt: publishing.unpublishAt } : {}),
      active: publishing._active,
    })),
  );
}

// One page of a model's bulk list: the records the status can read, and how many Zesty sent.
function decodeModelPublishings(
  input: unknown,
): Result.Result<
  { readonly records: readonly ModelPublishing[]; readonly received: number },
  ExplorerError
> {
  const decoded = Schema.decodeUnknownResult(
    RawModelPublishingsResponseSchema,
    diagnosticParseOptions,
  )(input);
  if (Result.isFailure(decoded)) {
    return Result.fail(
      unsupportedShapeError(
        'Zesty returned model publishings in an unsupported shape.',
        decoded.failure,
      ),
    );
  }
  const { data } = decoded.success;
  // A record without a start time was never live, so the status has nothing to read from it.
  const records = data.flatMap(({ itemZUID, version, publishAt, unpublishAt }) =>
    publishAt
      ? [{ itemZuid: itemZUID, version, publishAt, ...(unpublishAt ? { unpublishAt } : {}) }]
      : [],
  );
  return Result.succeed({ records, received: data.length });
}

function decodeInstanceUsers(
  input: unknown,
): Effect.Effect<readonly InstanceUser[], ExplorerError> {
  const decoded = Schema.decodeUnknownResult(
    RawInstanceUsersResponseSchema,
    diagnosticParseOptions,
  )(input);
  if (Result.isFailure(decoded)) {
    return Effect.fail(
      unsupportedShapeError(
        'Zesty returned instance users in an unsupported shape.',
        decoded.failure,
      ),
    );
  }

  return Effect.succeed(
    decoded.success.data.map((user) => ({
      id: user.ZUID,
      ...(user.firstName ? { firstName: user.firstName } : {}),
      ...(user.lastName ? { lastName: user.lastName } : {}),
      ...(user.email ? { email: user.email } : {}),
    })),
  );
}

// Inactive languages and records that cannot be understood are left out.
function decodeLanguages(input: unknown): Effect.Effect<readonly ContentLanguage[], ExplorerError> {
  return decodeRecordList(input, RawLanguageSchema, {
    envelope: 'Zesty returned the instance languages in an unsupported shape.',
    record: 'A language record is invalid.',
    omitted: 'Some language records could not be understood and were omitted.',
  }).pipe(
    Effect.map(({ records }) =>
      records
        .filter((language) => language.active !== false)
        .map((language): ContentLanguage => ({
          code: language.code,
          name: language.name || language.code,
          isDefault: language.default ?? false,
        }))
        .toSorted(
          (left, right) =>
            Number(right.isDefault) - Number(left.isDefault) || left.name.localeCompare(right.name),
        ),
    ),
  );
}

const accountsApiBaseUrls = {
  production: 'https://accounts.api.zesty.io/v1',
  stage: 'https://accounts.api.stage.zesty.io/v1',
  development: 'https://accounts.api.dev.zesty.io/v1',
} as const;

// The WebEngine preview host of each deployment, built from the instance's preview hash.
const previewBaseUrls: Readonly<Record<Deployment, (hash: string) => string>> = {
  production: (hash) => `https://${hash}-dev.webengine.zesty.io`,
  stage: (hash) => `https://${hash}-dev.preview.stage.zesty.io`,
  development: (hash) => `http://${hash}-dev.preview.dev.zesty.io`,
};

/**
 * WebEngine locks the preview host while the password is set, unless `preview_lock` is switched
 * off. Instances without a `preview_lock` setting are locked.
 */
function previewLock(settings: readonly (typeof RawSettingSchema.Type)[]): PreviewLock {
  const value = (key: string) => settings.find((setting) => setting.key === key)?.value;
  const password = value('preview_lock_password');
  return password && value('preview_lock') !== '0'
    ? { kind: 'password', password }
    : { kind: 'off' };
}

/**
 * Domains on the live branch as origins, ordered the way Zesty Manager picks one: newest first,
 * then the first domain outside `.zesty.dev`, usually the customer's own, moved to the front.
 * Records that are not a bare host name are skipped.
 */
function liveBaseUrls(domains: readonly (typeof RawDomainSchema.Type)[]): string[] {
  const origins = [...domains]
    .filter((record) => record.branch === 'live')
    .sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''))
    .flatMap((record) => {
      const domain = record.domain.trim().toLowerCase();
      const url = URL.parse(`https://${domain}`);
      return url && url.host === domain ? [url.origin] : [];
    });
  const unique = [...new Set(origins)];
  const preferred = unique.find((origin) => !new URL(origin).hostname.endsWith('.zesty.dev'));
  return preferred ? [preferred, ...unique.filter((origin) => origin !== preferred)] : unique;
}

function statusError(response: ZestyTransportResponse): ExplorerError | undefined {
  if (response.status >= 200 && response.status < 300) return undefined;
  if (response.status === 401) {
    return {
      kind: 'authentication',
      status: 401,
      message: 'The Zesty session token is invalid or expired.',
    };
  }
  if (response.status === 403) {
    return {
      kind: 'permission',
      status: 403,
      message: 'Your Zesty session cannot read this collection.',
    };
  }
  if (response.status === 404) {
    return { kind: 'missing-resource', status: 404, message: 'The collection was not found.' };
  }
  if (response.status >= 500) {
    return {
      kind: 'server',
      status: response.status,
      message: 'Zesty could not complete the request.',
    };
  }
  return { kind: 'network', message: `Zesty returned HTTP ${response.status}.` };
}

function describeInstanceListError(error: ExplorerError, deployment: Deployment): ExplorerError {
  if (error.kind === 'permission') {
    return {
      ...error,
      message: `Your Zesty session cannot list instances in the ${deploymentLabels[deployment]} deployment.`,
    };
  }
  if (error.kind === 'missing-resource') {
    return { ...error, message: 'The Accounts API did not return an instance list.' };
  }
  return error;
}

// The shared status messages name collections; code file requests need their own wording.
function describeCodeFileError(error: ExplorerError): ExplorerError {
  if (error.kind === 'permission') {
    return { ...error, message: 'Your Zesty session cannot read code files in this instance.' };
  }
  if (error.kind === 'missing-resource') {
    return { ...error, message: 'Zesty did not find code files for this instance.' };
  }
  return error;
}

function describeCodeFileVersionsError(error: ExplorerError): ExplorerError {
  if (error.kind === 'permission') {
    return {
      ...error,
      message: 'Your Zesty session cannot read the saved versions of this code file.',
    };
  }
  if (error.kind === 'missing-resource') {
    return { ...error, message: 'Zesty did not find this code file. It may have been deleted.' };
  }
  return error;
}

function describeSitesError(error: ExplorerError): ExplorerError {
  if (error.kind === 'permission') {
    return { ...error, message: 'Your Zesty session cannot read this instance’s domains.' };
  }
  if (error.kind === 'missing-resource') {
    return { ...error, message: 'The Accounts API did not find this instance.' };
  }
  return error;
}

function describeSettingsError(error: ExplorerError): ExplorerError {
  if (error.kind === 'permission') {
    return { ...error, message: 'Your Zesty session cannot read this instance’s settings.' };
  }
  if (error.kind === 'missing-resource') {
    return { ...error, message: 'Zesty did not find settings for this instance.' };
  }
  return error;
}

function retryable(error: ExplorerError): boolean {
  return error.kind === 'network' || error.kind === 'server';
}

function withRequestDiagnostic(
  error: ExplorerError,
  operation: ExplorerRequestOperation,
  requestUrl: string,
  responseStatus?: number,
): ExplorerError {
  const diagnostic: ExplorerErrorDiagnostic = {
    ...error.diagnostic,
    operation,
    requestUrl: safeRequestUrl(requestUrl),
    ...(responseStatus === undefined ? {} : { responseStatus }),
  };
  return { ...error, diagnostic };
}

function createRequester(
  transport: ZestyTransport,
  timeoutMs: number,
  retryDelaysMs: readonly number[],
  budget: RequestBudget,
) {
  const requestAttempt = (
    request: ZestyTransportRequest,
    operation: ExplorerRequestOperation,
  ): Effect.Effect<ZestyTransportResponse, ExplorerError> =>
    budget
      .run(
        new URL(request.url).hostname.startsWith('accounts.') ? 'accounts' : 'instances',
        (rateLimited) =>
          Effect.suspend(() => transport.request(request)).pipe(
            Effect.mapError((): ExplorerError =>
              withRequestDiagnostic(
                { kind: 'network', message: 'The Zesty request could not reach the server.' },
                operation,
                request.url,
              ),
            ),
            Effect.flatMap((response) => {
              if (response.status === 429) {
                const header = Object.entries(response.headers).find(
                  ([name]) => name.toLowerCase() === 'retry-after',
                )?.[1];
                return rateLimited(retryAfterMs(header)).pipe(
                  Effect.flatMap((retryAt) =>
                    Effect.fail<ExplorerError>({
                      kind: 'rate-limit',
                      message: `Zesty is rate limiting requests. Retry after ${new Date(retryAt).toLocaleString()}.`,
                      retryAt,
                    }),
                  ),
                  Effect.mapError((error) =>
                    withRequestDiagnostic(error, operation, request.url, 429),
                  ),
                );
              }
              const error = statusError(response);
              return error
                ? Effect.fail(withRequestDiagnostic(error, operation, request.url, response.status))
                : Effect.succeed(response);
            }),
            Effect.timeoutOrElse({
              duration: timeoutMs,
              orElse: () =>
                Effect.fail(
                  withRequestDiagnostic(
                    { kind: 'timeout', message: 'The Zesty request timed out.' },
                    operation,
                    request.url,
                  ),
                ),
            }),
          ),
      )
      .pipe(Effect.mapError((error) => withRequestDiagnostic(error, operation, request.url)));

  const requestWithRetry = (
    request: ZestyTransportRequest,
    operation: ExplorerRequestOperation,
    retryIndex = 0,
    allowRateLimitRecovery = true,
  ): Effect.Effect<ZestyTransportResponse, ExplorerError> =>
    requestAttempt(request, operation).pipe(
      Effect.catch((error) => {
        const delay = retryDelaysMs[retryIndex];
        if (error.kind === 'rate-limit') {
          const remaining = Math.max(0, error.retryAt - Date.now());
          // Recovers when the service's remaining pause is short, whichever request set it.
          if (!allowRateLimitRecovery || remaining > 5_000 || delay === undefined) {
            return Effect.fail(error);
          }
          return Effect.sleep(remaining).pipe(
            Effect.flatMap(() => requestWithRetry(request, operation, retryIndex + 1, false)),
          );
        }
        if (!retryable(error) || delay === undefined) return Effect.fail(error);
        return Effect.sleep(delay).pipe(
          Effect.flatMap(() =>
            requestWithRetry(request, operation, retryIndex + 1, allowRateLimitRecovery),
          ),
        );
      }),
    );

  return requestWithRetry;
}

function authenticatedRequest(url: string, sessionToken: string): ZestyTransportRequest {
  return {
    method: 'GET',
    url,
    headers: { authorization: `Bearer ${sessionToken}`, accept: 'application/json' },
  };
}

export function createZestyApi(transport: ZestyTransport, options: ZestyApiOptions = {}): ZestyApi {
  const resolved = { ...defaultOptions, ...options };
  const budget = resolved.budget ?? defaultRequestBudget;
  const request = createRequester(transport, resolved.timeoutMs, resolved.retryDelaysMs, budget);
  const requestCollectionPage = createRequester(
    transport,
    resolved.collectionPageTimeoutMs,
    resolved.retryDelaysMs,
    budget,
  );
  const collectionPageSlots = Semaphore.makeUnsafe(collectionPageConcurrency);

  return {
    loadCollectionCatalog: (reference, sessionToken) => {
      const requestUrl = `${reference.apiBaseUrl}/content/models`;
      const operation = 'load-collection-catalog' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.flatMap((response) =>
          decodeCatalog(reference, response.body).pipe(
            Effect.map((catalog) =>
              catalog.warning
                ? {
                    ...catalog,
                    warning: withRequestDiagnostic(
                      catalog.warning,
                      operation,
                      requestUrl,
                      response.status,
                    ),
                  }
                : catalog,
            ),
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadCollectionSchema: (reference, sessionToken) => {
      const url = new URL(`${reference.apiBaseUrl}/content/models/${reference.modelZuid}/fields`);
      url.searchParams.set('lang', 'en-US');
      const requestUrl = url.toString();
      const operation = 'load-collection-schema' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.flatMap((response) =>
          decodeSchema(reference, response.body).pipe(
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadCollectionSnapshot: (reference, { state, language }, sessionToken, itemLimit, onProgress) =>
      Effect.gen(function* () {
        const effectiveLimit = Math.min(
          resolved.collectionLimit,
          Math.max(0, itemLimit ?? resolved.collectionLimit),
        );
        // Every page uses the same size, because Zesty derives a page's offset from its limit.
        const requestedPageSize = Math.min(resolved.pageSize, effectiveLimit);
        const loadPage = (page: number, pageState: typeof state = state) =>
          Effect.gen(function* () {
            const url = new URL(
              `${reference.apiBaseUrl}/content/models/${reference.modelZuid}/items`,
            );
            url.searchParams.set('lang', language);
            url.searchParams.set('limit', String(requestedPageSize));
            url.searchParams.set('page', String(page));
            if (pageState === 'published') url.searchParams.set('_active', 'true');

            const requestUrl = url.toString();
            const operation = 'load-collection-items' as const;
            const response = yield* collectionPageSlots.withPermits(1)(
              requestCollectionPage(authenticatedRequest(requestUrl, sessionToken), operation),
            );
            const decoded = decodeCollectionPage(response.body);
            return Result.isFailure(decoded)
              ? yield* Effect.fail(
                  withRequestDiagnostic(decoded.failure, operation, requestUrl, response.status),
                )
              : decoded.success.items;
          });

        // Zesty reports only the size of each page, so a collection ends at an empty page. It
        // filters published pages after paginating them, so one of those can be empty mid-way.
        const reachesEnd = (batch: readonly (readonly ContentItem[])[], firstPage: number) =>
          Effect.gen(function* () {
            const emptyIndex = batch.findIndex((items) => items.length === 0);
            if (emptyIndex < 0) return false;
            if (state !== 'published') return true;
            const latest = yield* loadPage(firstPage + emptyIndex, 'latest');
            return latest.length === 0;
          });

        const pages: (readonly ContentItem[])[] = [];
        let loaded = 0;
        let exhausted = false;
        // A load that exactly fills its limit reads one more page to learn whether it is complete.
        while (effectiveLimit > 0 && !exhausted && loaded <= effectiveLimit) {
          // Starts with single pages, so a small collection costs only one extra request.
          const batchSize =
            loaded === effectiveLimit
              ? 1
              : Math.min(Math.max(pages.length, 1), collectionPageConcurrency);
          const nextPage = pages.length + 1;
          const batch = yield* Effect.forEach(
            Array.from({ length: batchSize }, (_, index) => nextPage + index),
            (page) =>
              loadPage(page).pipe(
                Effect.tap((items) =>
                  Effect.sync(() => {
                    loaded += items.length;
                    onProgress?.({ loaded: Math.min(loaded, effectiveLimit) });
                  }),
                ),
              ),
            { concurrency: collectionPageConcurrency },
          );
          pages.push(...batch);
          exhausted = yield* reachesEnd(batch, nextPage);
        }

        const items = pages.flat().slice(0, effectiveLimit);
        return {
          id: `snapshot-${reference.instanceZuid}-${reference.modelZuid}-${state}-${language}`,
          instanceZuid: reference.instanceZuid,
          modelZuid: reference.modelZuid,
          state,
          language,
          items,
          itemsById: new Map(items.map((item) => [item.id, item])),
          partial: !exhausted || loaded > effectiveLimit,
        } satisfies CollectionSnapshot;
      }),

    loadLanguages: (reference, sessionToken) => {
      const requestUrl = `${reference.apiBaseUrl}/env/langs?type=active`;
      const operation = 'load-languages' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.flatMap((response) =>
          decodeLanguages(response.body).pipe(
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadItemVersions: (reference, sessionToken) => {
      const requestUrl = `${reference.apiBaseUrl}/content/models/${reference.modelZuid}/items/${reference.itemZuid}/versions`;
      const operation = 'load-item-versions' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.flatMap((response) => {
          const decoded = decodeItemVersions(response.body);
          return Result.isFailure(decoded)
            ? Effect.fail(
                withRequestDiagnostic(decoded.failure, operation, requestUrl, response.status),
              )
            : Effect.succeed(decoded.success);
        }),
      );
    },

    loadItemPublishings: (reference, sessionToken) => {
      const requestUrl = `${reference.apiBaseUrl}/content/models/${reference.modelZuid}/items/${reference.itemZuid}/publishings`;
      const operation = 'load-item-publishings' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.flatMap((response) =>
          decodePublishings(response.body).pipe(
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadModelPublishings: (reference, sessionToken) =>
      Effect.gen(function* () {
        const records: ModelPublishing[] = [];
        // Zesty reports only the size of each page, so the list ends at a short page.
        for (let page = 1; ; page += 1) {
          const url = new URL(
            `${reference.apiBaseUrl}/content/models/${reference.modelZuid}/items/publishings`,
          );
          url.searchParams.set('limit', String(modelPublishingsPageSize));
          url.searchParams.set('page', String(page));
          const requestUrl = url.toString();
          const operation = 'load-model-publishings' as const;
          const response = yield* requestCollectionPage(
            authenticatedRequest(requestUrl, sessionToken),
            operation,
          );
          const decoded = decodeModelPublishings(response.body);
          if (Result.isFailure(decoded)) {
            return yield* Effect.fail(
              withRequestDiagnostic(decoded.failure, operation, requestUrl, response.status),
            );
          }
          records.push(...decoded.success.records);
          if (decoded.success.received < modelPublishingsPageSize) return records;
        }
      }),

    loadCodeFiles: (reference, state, sessionToken) => {
      const url = new URL(`${reference.apiBaseUrl}/web/views`);
      url.searchParams.set('status', state === 'published' ? 'live' : 'dev');
      const requestUrl = url.toString();
      const operation = 'load-code-files' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.mapError(describeCodeFileError),
        Effect.flatMap((response) =>
          decodeCodeFiles(state, response.body).pipe(
            Effect.map((list) =>
              list.warning
                ? {
                    ...list,
                    warning: withRequestDiagnostic(
                      list.warning,
                      operation,
                      requestUrl,
                      response.status,
                    ),
                  }
                : list,
            ),
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadCodeFileVersions: (reference, fileId, sessionToken) => {
      // Zesty returns at most 1,000 versions of a file.
      const requestUrl = `${reference.apiBaseUrl}/web/views/${fileId}/versions?limit=1000`;
      const operation = 'load-code-file-versions' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.mapError(describeCodeFileVersionsError),
        Effect.flatMap((response) =>
          decodeCodeFileVersions(response.body).pipe(
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadWebEngineBaseUrls: (reference, state, sessionToken) => {
      const instanceUrl = `${accountsApiBaseUrls[reference.deployment]}/instances/${reference.instanceZuid}`;
      if (state === 'latest') {
        const operation = 'load-instance-details' as const;
        return request(authenticatedRequest(instanceUrl, sessionToken), operation).pipe(
          Effect.mapError(describeSitesError),
          Effect.flatMap((response) => {
            const decoded = Schema.decodeUnknownResult(
              RawInstanceDetailsSchema,
              diagnosticParseOptions,
            )(response.body);
            return Result.isFailure(decoded)
              ? Effect.fail(
                  withRequestDiagnostic(
                    unsupportedShapeError(
                      'Zesty returned instance details in an unsupported shape.',
                      decoded.failure,
                    ),
                    operation,
                    instanceUrl,
                    response.status,
                  ),
                )
              : Effect.succeed([
                  previewBaseUrls[reference.deployment](decoded.success.data.randomHashID),
                ]);
          }),
        );
      }
      const domainsUrl = `${instanceUrl}/domains`;
      const operation = 'load-instance-domains' as const;
      return request(authenticatedRequest(domainsUrl, sessionToken), operation).pipe(
        Effect.mapError(describeSitesError),
        Effect.flatMap((response) =>
          decodeRecordList(response.body, RawDomainSchema, {
            envelope: 'Zesty returned instance domains in an unsupported shape.',
            record: 'A domain record is invalid.',
            omitted: 'Some domain records could not be understood and were omitted.',
          }).pipe(
            Effect.map(({ records }) => liveBaseUrls(records)),
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, domainsUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadPreviewLock: (reference, sessionToken) => {
      const requestUrl = `${reference.apiBaseUrl}/env/settings`;
      const operation = 'load-instance-settings' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.mapError(describeSettingsError),
        // A setting that cannot be understood is skipped; only the two lock settings matter.
        Effect.flatMap((response) =>
          decodeRecordList(response.body, RawSettingSchema, {
            envelope: 'Zesty returned instance settings in an unsupported shape.',
            record: 'A setting record is invalid.',
            omitted: 'Some settings could not be understood and were omitted.',
          }).pipe(
            Effect.map(({ records }) => previewLock(records)),
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadInstances: (deployment, sessionToken) => {
      const requestUrl = `${accountsApiBaseUrls[deployment]}/instances`;
      const operation = 'load-instances' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.mapError((error) => describeInstanceListError(error, deployment)),
        Effect.flatMap((response) =>
          decodeInstanceList(deployment, response.body).pipe(
            Effect.map((list) =>
              list.warning
                ? {
                    ...list,
                    warning: withRequestDiagnostic(
                      list.warning,
                      operation,
                      requestUrl,
                      response.status,
                    ),
                  }
                : list,
            ),
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },

    loadInstanceUsers: (reference, sessionToken) => {
      const requestUrl = `${accountsApiBaseUrls[reference.deployment]}/instances/${reference.instanceZuid}/users`;
      const operation = 'load-instance-users' as const;
      return request(authenticatedRequest(requestUrl, sessionToken), operation).pipe(
        Effect.flatMap((response) =>
          decodeInstanceUsers(response.body).pipe(
            Effect.mapError((error) =>
              withRequestDiagnostic(error, operation, requestUrl, response.status),
            ),
          ),
        ),
      );
    },
  };
}

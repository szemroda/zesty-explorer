import type {
  CollectionArea,
  CollectionReference,
  Deployment,
  ExplorerError,
  InstanceReference,
  InstanceZuid,
  ItemZuid,
  ModelZuid,
} from '../domain';
import { isModelZuid } from '../domain';

interface DeploymentHosts {
  readonly deployment: Deployment;
  readonly managerSuffixes: readonly string[];
  readonly apiSuffix: string;
  readonly protocol: 'http:' | 'https:';
  readonly requiredPort?: string;
}

const deploymentHosts: readonly DeploymentHosts[] = [
  {
    deployment: 'development',
    managerSuffixes: ['.manager.dev.zesty.io', '.cms.dev.content.one'],
    apiSuffix: '.api.dev.zesty.io',
    protocol: 'http:',
    requiredPort: '8080',
  },
  {
    deployment: 'stage',
    managerSuffixes: ['.manager.stage.zesty.io', '.cms.stage.content.one'],
    apiSuffix: '.api.stage.zesty.io',
    protocol: 'https:',
  },
  {
    deployment: 'production',
    managerSuffixes: ['.manager.zesty.io', '.cms.content.one'],
    apiSuffix: '.api.zesty.io',
    protocol: 'https:',
  },
];

const instancePattern = /^8-[a-z0-9][a-z0-9-]{4,}$/i;
const itemPattern = /^7-[a-z0-9][a-z0-9-]{4,}$/i;
const notZestyUrl =
  'This is not a Zesty URL. Paste one from Zesty Manager, such as 8-….manager.zesty.io/content/6-….';
const editorSuffixes = new Set(['edit', 'preview', 'settings']);

export type CollectionReferenceParseResult =
  | { readonly ok: true; readonly value: CollectionReference }
  | { readonly ok: false; readonly error: ExplorerError };

export type InstanceReferenceParseResult =
  | { readonly ok: true; readonly value: InstanceReference }
  | { readonly ok: false; readonly error: ExplorerError };

/** Adds the protocol and port to a Zesty address copied without them. Other text stays as it is. */
export function completeZestyUrl(text: string): string {
  const address = text.trim();
  const [, host, port] =
    /^([a-z0-9.-]+\.(?:zesty\.io|content\.one))(:\d+)?(?=[/?#]|$)/i.exec(address) ?? [];
  if (!host) return address;
  const hostname = host.toLowerCase();
  const manager = deploymentHosts.find((hosts) =>
    hosts.managerSuffixes.some((suffix) => hostname.endsWith(suffix)),
  );
  const { protocol = 'https:' } =
    manager ?? deploymentHosts.find((hosts) => hostname.endsWith(hosts.apiSuffix)) ?? {};
  const missingPort = !port && manager?.requiredPort ? `:${manager.requiredPort}` : '';
  return `${protocol}//${host}${missingPort}${address.slice(host.length)}`;
}

function failure(
  kind: 'invalid-input' | 'blocked-host',
  message: string,
): { readonly ok: false; readonly error: ExplorerError } {
  return { ok: false, error: { kind, message } };
}

function decodedPathSegments(url: URL): readonly string[] | undefined {
  try {
    return url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined;
  }
}

function buildInstanceReference(
  host: NonNullable<ReturnType<typeof parseHost>>,
  suggestions: Pick<
    InstanceReference,
    'suggestedModelZuid' | 'suggestedItemZuid' | 'suggestedArea'
  > = {},
): InstanceReference {
  const { hosts, instanceZuid } = host;
  const port = hosts.requiredPort ? `:${hosts.requiredPort}` : '';
  const managerSuffix = hosts.managerSuffixes[0];
  if (!managerSuffix) throw new Error('Every deployment must configure a Manager host.');
  return {
    instanceZuid,
    deployment: hosts.deployment,
    apiBaseUrl: `${hosts.protocol}//${instanceZuid}${hosts.apiSuffix}/v1`,
    managerBaseUrl: `${hosts.protocol}//${instanceZuid}${managerSuffix}${port}`,
    ...suggestions,
  };
}

/** The Manager and API hosts of an instance, e.g. when restoring it from a Code link. */
export function instanceReferenceFor(
  instanceZuid: InstanceZuid,
  deployment: Deployment,
): InstanceReference {
  const hosts = deploymentHosts.find((candidate) => candidate.deployment === deployment);
  if (!hosts) throw new Error(`Unknown deployment ${deployment}.`);
  return buildInstanceReference({
    instanceZuid: instanceZuid.toLowerCase() as InstanceZuid,
    hosts,
    source: 'manager',
  });
}

export function isInstanceZuid(value: string): value is InstanceZuid {
  return instancePattern.test(value);
}

export function isDeployment(value: string): value is Deployment {
  return deploymentHosts.some((hosts) => hosts.deployment === value);
}

function apiInstanceSuggestions(
  segments: readonly string[],
): Pick<InstanceReference, 'suggestedModelZuid'> | undefined {
  if (segments.length === 1 && segments[0] === 'v1') return {};
  if (segments[0] !== 'v1' || segments[1] !== 'content' || segments[2] !== 'models') {
    return undefined;
  }
  if (segments.length === 3) return {};
  const model = segments[3];
  if (!model || !isModelZuid(model)) return undefined;
  if (segments.length === 4) return { suggestedModelZuid: model };
  if (segments.length === 5 && (segments[4] === 'fields' || segments[4] === 'items')) {
    return { suggestedModelZuid: model };
  }
  return undefined;
}

export function parseInstanceReference(input: string): InstanceReferenceParseResult {
  let url: URL;
  try {
    url = new URL(completeZestyUrl(input));
  } catch {
    return failure('invalid-input', 'Enter a complete Zesty Manager or Instances API URL.');
  }

  const host = parseHost(url);
  if (!host) return failure('blocked-host', notZestyUrl);
  const segments = decodedPathSegments(url);
  if (!segments)
    return failure('invalid-input', 'The instance URL contains invalid path encoding.');

  if (host.source === 'api') {
    const suggestions = apiInstanceSuggestions(segments);
    return suggestions
      ? { ok: true, value: buildInstanceReference(host, suggestions) }
      : failure('invalid-input', 'The URL does not identify a supported Zesty instance.');
  }

  const modelIndex = segments.findIndex((segment) => isModelZuid(segment));
  const model = modelIndex >= 0 ? segments[modelIndex] : undefined;
  const item =
    modelIndex >= 0
      ? segments.slice(modelIndex + 1).find((segment) => itemPattern.test(segment))
      : undefined;
  const precedingSegment = modelIndex > 0 ? segments[modelIndex - 1] : undefined;
  const area =
    precedingSegment === 'content' || precedingSegment === 'blocks' ? precedingSegment : undefined;
  return {
    ok: true,
    value: buildInstanceReference(host, {
      ...(model ? { suggestedModelZuid: model as ModelZuid } : {}),
      ...(item ? { suggestedItemZuid: item as ItemZuid } : {}),
      ...(area ? { suggestedArea: area } : {}),
    }),
  };
}

function parseHost(url: URL):
  | {
      readonly instanceZuid: InstanceZuid;
      readonly hosts: DeploymentHosts;
      readonly source: 'manager' | 'api';
    }
  | undefined {
  for (const hosts of deploymentHosts) {
    const allSuffixes = [...hosts.managerSuffixes, hosts.apiSuffix];
    const suffix = allSuffixes.find((candidate) => url.hostname.endsWith(candidate));
    if (!suffix) continue;

    const instance = url.hostname.slice(0, -suffix.length);
    if (!instancePattern.test(instance)) return undefined;
    if (url.protocol !== hosts.protocol) return undefined;
    const source = suffix === hosts.apiSuffix ? 'api' : 'manager';
    const requiredPort = source === 'manager' ? (hosts.requiredPort ?? '') : '';
    if (requiredPort !== url.port) return undefined;

    return {
      instanceZuid: instance as InstanceZuid,
      hosts,
      source,
    };
  }
  return undefined;
}

function parseManagerPath(segments: readonly string[]):
  | {
      readonly area: CollectionArea;
      readonly modelZuid: ModelZuid;
      readonly itemZuid: ItemZuid | undefined;
    }
  | undefined {
  const [area, model, item, suffix, ...extra] = segments;
  if ((area !== 'content' && area !== 'blocks') || !model || !isModelZuid(model)) {
    return undefined;
  }
  if (extra.length > 0 || (suffix && !editorSuffixes.has(suffix))) return undefined;
  if (item && !itemPattern.test(item)) return undefined;

  return {
    area,
    modelZuid: model,
    itemZuid: item ? (item as ItemZuid) : undefined,
  };
}

function parseApiPath(segments: readonly string[]):
  | {
      readonly area: CollectionArea;
      readonly modelZuid: ModelZuid;
      readonly itemZuid: undefined;
    }
  | undefined {
  const [version, content, models, model, items, ...extra] = segments;
  if (
    version !== 'v1' ||
    content !== 'content' ||
    models !== 'models' ||
    !model ||
    !isModelZuid(model) ||
    items !== 'items' ||
    extra.length > 0
  ) {
    return undefined;
  }
  return { area: 'content', modelZuid: model, itemZuid: undefined };
}

export function parseCollectionReference(input: string): CollectionReferenceParseResult {
  let url: URL;
  try {
    url = new URL(completeZestyUrl(input));
  } catch {
    return failure('invalid-input', 'Enter a complete Zesty Manager or Instances API URL.');
  }

  const host = parseHost(url);
  if (!host) {
    return failure('blocked-host', notZestyUrl);
  }

  const segments = decodedPathSegments(url);
  if (!segments) {
    return failure('invalid-input', 'The collection URL contains invalid path encoding.');
  }
  const path = host.source === 'api' ? parseApiPath(segments) : parseManagerPath(segments);
  if (!path) {
    return failure('invalid-input', 'The URL does not identify a supported Zesty collection.');
  }

  const instance = buildInstanceReference(host);

  return {
    ok: true,
    value: {
      instanceZuid: instance.instanceZuid,
      modelZuid: path.modelZuid,
      ...(path.itemZuid ? { itemZuid: path.itemZuid } : {}),
      deployment: instance.deployment,
      area: path.area,
      apiBaseUrl: instance.apiBaseUrl,
      managerBaseUrl: instance.managerBaseUrl,
    },
  };
}

// The request panel of an endpoint in the Code tab: a one-row address bar builds the URL from the
// instance, the endpoint, and the code state, and Send shows the response in place of the source.
// Requests are anonymous GETs (ADR 0011) that carry a locked preview's password (ADR 0016).
// Forms and last responses live only in memory.
import { Effect, Result } from 'effect';
import {
  ArrowRight,
  ExternalLink,
  FileCode2,
  LoaderCircle,
  LockKeyhole,
  Plus,
  Radio,
  RotateCw,
  X,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type { CodeFile, CodeState, InstanceReference } from '../../domain';
import { queryParameterNames } from '../../parsley';
import {
  endpointLimitBytes,
  endpointTimeoutMs,
  requestEndpoint,
  type EndpointFailure,
  type EndpointResponse,
} from '../../zesty-api';
import { endpointPath, endpointUrl, wildcardCount, type QueryParameter } from '../endpoint-address';
import type { WebEngineBaseUrlsResult } from '../hooks/useCodeFiles';
import { cn } from '../lib/utils';
import { tokenClasses } from '../code-presentation';
import {
  bodyFormat,
  bodyTokens,
  errorPageText,
  formattedBody,
  type BodyFormat,
} from '../response-body';
import { CopyButton } from './CopyButton';
import { Button } from './ui/button';
import { buttonVariants } from './ui/button-variants';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import { TooltipTrigger } from './ui/tooltip';

interface ParameterRow extends QueryParameter {
  readonly id: number;
}

type RequestResult = {
  readonly url: string;
  /** The file's version when it was sent, since a newer one may answer differently. */
  readonly version: number;
} & (
  | { readonly kind: 'response'; readonly response: EndpointResponse }
  | { readonly kind: 'failure'; readonly failure: EndpointFailure }
  /** Leaving the file ended the request. */
  | { readonly kind: 'cancelled' }
);

interface EndpointForm {
  /** Parameters that are sent, in order. Detected names not listed here are only suggested. */
  readonly parameters: readonly ParameterRow[];
  /** One value per wildcard segment of the path. */
  readonly segments: readonly string[];
  /** The origin chosen when several serve the code state; the preferred one when unset or gone. */
  readonly baseUrl?: string;
  readonly result?: RequestResult;
  /** The pane shown last, which the file opens on again. */
  readonly pane: Pane;
}

// Forms by deployment, instance, endpoint, and code state, kept until the page reloads.
const forms = new Map<string, EndpointForm>();
let nextParameterId = 0;

const passwordHint =
  "This preview is locked. Send adds the instance's preview lock password as ?zpw.";

type Pane = 'source' | 'response';

interface EndpointRequestProps {
  readonly instance: InstanceReference;
  readonly state: CodeState;
  readonly file: CodeFile;
  /** The files of the same code state, for parameters read by included snippets. */
  readonly files: readonly CodeFile[];
  /** Where WebEngine serves the endpoint in this code state. */
  readonly hosts: WebEngineBaseUrlsResult;
  /** What to show the source for, whichever pane was shown last; a new object shows it again. */
  readonly showSourceFor?: object | undefined;
  /** The source view the response replaces. */
  readonly children: ReactNode;
}

export function EndpointRequest({
  instance,
  state,
  file,
  files,
  hosts,
  showSourceFor,
  children,
}: EndpointRequestProps) {
  const formKey = `${instance.deployment}:${instance.instanceZuid}:${file.id}:${state}`;
  const path = endpointPath(file);
  const [form, setForm] = useState<EndpointForm>(() => ({
    ...(forms.get(formKey) ?? { parameters: [], segments: [], pane: 'source' }),
    ...(showSourceFor ? { pane: 'source' } : {}),
  }));
  const [shownFor, setShownFor] = useState(showSourceFor);
  if (showSourceFor !== shownFor) {
    setShownFor(showSourceFor);
    if (showSourceFor) setForm((current) => ({ ...current, pane: 'source' }));
  }
  useEffect(() => {
    forms.set(formKey, form);
  }, [form, formKey]);
  const { pane } = form;
  const setPane = (next: Pane) => setForm((current) => ({ ...current, pane: next }));
  const [sendingUrl, setSendingUrl] = useState<string>();
  const [focusedRow, setFocusedRow] = useState<{
    readonly id: number;
    readonly part: 'name' | 'value';
  }>();
  // Switching endpoint, code state, or instance unmounts the panel and cancels its request.
  const pending = useRef<{
    readonly controller: AbortController;
    readonly url: string;
    readonly version: number;
  }>(undefined);
  // Send and Cancel replace each other; focus follows to the replacement when the outgoing
  // button held it, and stays put when the user has moved on.
  const sendButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const sendAgainButton = useRef<HTMLButtonElement>(null);
  const handOver = (from: RefObject<HTMLButtonElement | null>, to: typeof from) => {
    if (document.activeElement !== from.current) return;
    requestAnimationFrame(() => to.current?.focus());
  };
  const { version } = file;
  useEffect(
    () => () => {
      if (!pending.current) return;
      const { controller, ...sent } = pending.current;
      controller.abort();
      const left = forms.get(formKey);
      if (left) forms.set(formKey, { ...left, result: { kind: 'cancelled', ...sent } });
    },
    [formKey],
  );

  const detected = useMemo(() => queryParameterNames(file, files), [file, files]);
  const suggested = detected.filter(
    (name) => !form.parameters.some((parameter) => parameter.name === name),
  );
  // After a failed refresh the cached origins may be out of date, so none is used.
  const baseUrls = hosts.error ? undefined : hosts.baseUrls;
  const baseUrl = form.baseUrl && baseUrls?.includes(form.baseUrl) ? form.baseUrl : baseUrls?.[0];
  const url = baseUrl ? endpointUrl(baseUrl, path, form.segments, form.parameters) : undefined;
  // A locked preview gets its password only when sent, so it never shows in the address bar or
  // the browser history. A `zpw` the user adds wins.
  const lock = hosts.previewLock;
  const addsPassword =
    lock?.kind === 'password' && !form.parameters.some((parameter) => parameter.name === 'zpw');
  const sentUrl =
    baseUrl && addsPassword
      ? endpointUrl(baseUrl, path, form.segments, [
          ...form.parameters,
          { name: 'zpw', value: lock.password },
        ])
      : url;
  const blocked = hosts.error
    ? `Zesty Explorer could not look up ${state === 'latest' ? 'the preview host' : 'the live domains'} of this instance.`
    : !baseUrls || (!lock && !hosts.previewLockError)
      ? 'Looking up where WebEngine serves this instance…'
      : !baseUrl
        ? 'This instance has no live domain, so its published endpoints have no address.'
        : !url
          ? 'Fill in every * segment of the path to send the request.'
          : undefined;
  // A pending request hides the last result, so a resent request never shows stale content.
  const result = sendingUrl ? undefined : form.result;
  const response = result?.kind === 'response' ? result.response : undefined;
  const olderVersion = result !== undefined && result.version !== version;
  const stale =
    result !== undefined && result.kind !== 'cancelled' && (olderVersion || result.url !== url);
  // An error page's reason, such as a Parsley error, sits deep in its markup.
  const errorText = useMemo(
    () => (response && response.status >= 400 ? errorPageText(response.body) : undefined),
    [response],
  );
  // Announced from the always-present bar, so a result is heard even while Source shows.
  const announcement = sendingUrl
    ? 'Sending request'
    : stale && pane === 'response'
      ? olderVersion
        ? `Sent while version ${result.version} was selected. Send again to check version ${version}.`
        : 'Response to an earlier request. Send to update it.'
      : response
        ? `Request complete, ${response.status} ${response.statusText}, ${response.durationMs} milliseconds${errorText ? `. The page says: ${errorText}` : ''}`
        : result?.kind === 'failure'
          ? 'Request failed'
          : '';

  const updateParameter = (id: number, change: Partial<QueryParameter>) =>
    setForm((current) => ({
      ...current,
      parameters: current.parameters.map((parameter) =>
        parameter.id === id ? { ...parameter, ...change } : parameter,
      ),
    }));
  const addParameter = (name: string) => {
    const id = nextParameterId++;
    setForm((current) => ({
      ...current,
      parameters: [...current.parameters, { id, name, value: '' }],
    }));
    setFocusedRow({ id, part: name ? 'value' : 'name' });
  };
  const removeParameter = (id: number) =>
    setForm((current) => ({
      ...current,
      parameters: current.parameters.filter((parameter) => parameter.id !== id),
    }));
  const setSegment = (index: number, value: string) =>
    setForm((current) => {
      const segments = Array.from(
        { length: wildcardCount(path) },
        (_, at) => current.segments[at] ?? '',
      );
      segments[index] = value;
      return { ...current, segments };
    });

  const send = () => {
    if (!url || !sentUrl || blocked || sendingUrl) return;
    setPane('response');
    handOver(
      document.activeElement === sendAgainButton.current ? sendAgainButton : sendButton,
      cancelButton,
    );
    setSendingUrl(url);
    const request = new AbortController();
    pending.current = { controller: request, url, version };
    Effect.runPromise(Effect.result(requestEndpoint(sentUrl)), { signal: request.signal }).then(
      (outcome) => {
        if (request.signal.aborted) return;
        pending.current = undefined;
        handOver(cancelButton, sendButton);
        setSendingUrl(undefined);
        const result: RequestResult = Result.isSuccess(outcome)
          ? { kind: 'response', url, version, response: outcome.success }
          : { kind: 'failure', url, version, failure: outcome.failure };
        setForm((current) => ({ ...current, result }));
      },
      // Only an abort rejects, and it already reset the sending state.
      () => {},
    );
  };
  const cancel = () => {
    pending.current?.controller.abort();
    pending.current = undefined;
    handOver(cancelButton, sendButton);
    setSendingUrl(undefined);
  };

  let wildcards = 0;
  const pathParts = path
    .split('/')
    .map((text) => (text === '*' ? { text, wildcard: wildcards++ } : { text }));

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <form
        className="border-border bg-surface-recessed focus-within:border-ring flex items-start gap-1.5 rounded-[1.3rem] border p-1"
        aria-label="Request"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <ToggleGroup
          aria-label="Workspace pane"
          className="rounded-full [&>*]:rounded-full"
          value={[pane]}
          onValueChange={([next]) => {
            if (next) setPane(next);
          }}
        >
          <ToggleGroupItem value="source">
            <FileCode2 size={14} aria-hidden="true" /> Source
          </ToggleGroupItem>
          <ToggleGroupItem value="response">
            <Radio size={14} aria-hidden="true" /> Response{' '}
            {result?.kind === 'response' ? (
              <span
                className={stale ? 'text-muted-foreground' : statusTone(result.response.status)}
              >
                {result.response.status}
              </span>
            ) : null}
          </ToggleGroupItem>
        </ToggleGroup>
        <span className="text-muted-foreground px-0.5 text-[11px] leading-8 font-bold">GET</span>

        {/* Parameters that do not fit beside the path take rows of their own below it. */}
        <div className="flex min-w-0 flex-1 flex-wrap font-mono text-[13px] whitespace-nowrap">
          {/* The scrollbar is hidden, so the last 1.5rem fades to show that more may follow. The
              margin takes back the room for the fade, which stays empty while the path fits. */}
          <div className="-mr-6 flex h-8 max-w-full min-w-0 items-center overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] [scrollbar-width:none]">
            {baseUrls && baseUrls.length > 1 ? (
              <select
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/45 cursor-pointer rounded-sm bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-inset"
                aria-label="Live domain"
                value={baseUrl}
                onChange={(event) =>
                  setForm((current) => ({ ...current, baseUrl: event.target.value }))
                }
              >
                {baseUrls.map((origin) => (
                  <option key={origin} value={origin}>
                    {origin}
                  </option>
                ))}
              </select>
            ) : (
              // Below xl the origin folds to "…", so the path and its parameters keep the room.
              // It is a Tab stop so a keyboard can show the host in the tooltip before Send.
              <TooltipTrigger
                text={baseUrl ?? 'No live domain'}
                render={
                  <span
                    className={cn(
                      'text-muted-foreground focus-visible:ring-ring/45 rounded-sm outline-none focus-visible:ring-2',
                      baseUrls && !baseUrl && 'text-amber-300',
                    )}
                    tabIndex={0}
                  />
                }
              >
                <span className="max-xl:hidden">
                  {baseUrl ?? (baseUrls ? 'no live domain' : 'https://…')}
                </span>
                <span className="xl:hidden" aria-hidden="true">
                  …
                </span>
                <span className="sr-only xl:hidden">{baseUrl ?? 'No live domain'}</span>
              </TooltipTrigger>
            )}
            {pathParts.map(({ text, wildcard }, index) => (
              <Fragment key={index}>
                {index > 0 ? '/' : null}
                {wildcard === undefined ? (
                  text
                ) : (
                  <AutoWidthInput
                    className="rounded bg-sky-400/15 px-0.5 text-sky-100"
                    aria-label={`Path segment ${wildcard + 1}`}
                    placeholder="*"
                    value={form.segments[wildcard] ?? ''}
                    onChange={(value) => setSegment(wildcard, value)}
                  />
                )}
              </Fragment>
            ))}
          </div>
          <div className="relative flex max-h-16 max-w-full min-w-0 flex-wrap items-center overflow-y-auto [scrollbar-width:thin]">
            {form.parameters.map((parameter, index) => (
              <span
                key={parameter.id}
                className="group inline-flex h-8 max-w-full min-w-0 items-center"
              >
                <span className="text-muted-foreground">{index === 0 ? '?' : '&'}</span>
                <AutoWidthInput
                  className="px-0.5 text-orange-300"
                  aria-label="Parameter name"
                  placeholder="name"
                  value={parameter.name}
                  autoFocus={focusedRow?.id === parameter.id && focusedRow.part === 'name'}
                  onChange={(name) => updateParameter(parameter.id, { name })}
                />
                <span className="text-orange-300">=</span>
                <AutoWidthInput
                  className="rounded bg-orange-400/15 px-0.5 text-orange-100"
                  aria-label={`Value of ?${parameter.name}`}
                  placeholder=""
                  value={parameter.value}
                  autoFocus={focusedRow?.id === parameter.id && focusedRow.part === 'value'}
                  onChange={(value) => updateParameter(parameter.id, { value })}
                />
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground invisible inline-flex shrink-0 px-0.5 group-focus-within:visible group-hover:visible"
                  aria-label={`Remove ?${parameter.name}`}
                  onClick={(event) => {
                    // The chip leaves; focus moves to the next parameter, the previous one, or Add.
                    const chip = event.currentTarget.parentElement;
                    const next =
                      [chip?.nextElementSibling, chip?.previousElementSibling]
                        .map((sibling) => sibling?.querySelector('input'))
                        .find((input) => input) ??
                      chip
                        ?.closest('form')
                        ?.querySelector<HTMLElement>('[aria-label="Add a query parameter"]');
                    removeParameter(parameter.id);
                    requestAnimationFrame(() => next?.focus());
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            ))}
            {addsPassword ? (
              <TooltipTrigger
                text={passwordHint}
                render={
                  <span
                    className="text-muted-foreground mr-0.5 ml-1.5 inline-flex h-8 items-center gap-0.5 text-xs"
                    tabIndex={0}
                    aria-description={passwordHint}
                  />
                }
              >
                <LockKeyhole size={12} aria-hidden="true" />
                zpw
              </TooltipTrigger>
            ) : null}
            {suggested.map((name) => (
              <TooltipTrigger
                key={name}
                text={`Found in the code. Add ?${name} to the request.`}
                type="button"
                className="text-muted-foreground hover:text-foreground ml-1.5 rounded border border-dashed border-orange-400/40 px-1 text-xs hover:border-orange-400/70"
                aria-label={`Add ?${name}`}
                aria-description="Found in the code"
                onClick={() => addParameter(name)}
              >
                +{name}
              </TooltipTrigger>
            ))}
          </div>
        </div>

        <TooltipTrigger
          text="Add a query parameter"
          render={<Button type="button" variant="ghost" size="icon-xs" className="my-0.5" />}
          aria-label="Add a query parameter"
          onClick={() => addParameter('')}
        >
          <Plus aria-hidden="true" />
        </TooltipTrigger>
        <TooltipTrigger
          text={
            addsPassword
              ? 'Open in a new tab, without the preview password: a locked preview asks for it there'
              : 'Open in a new tab'
          }
          render={
            <a
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'icon-xs' }),
                'my-0.5',
                !url && 'pointer-events-none opacity-40',
              )}
              {...(url ? { href: url } : { 'aria-disabled': true })}
              target="_blank"
              rel="noreferrer"
              aria-label="Open in a new tab"
            />
          }
        >
          <ExternalLink aria-hidden="true" />
        </TooltipTrigger>
        {/* Separate keys, so a Cancel click never ends on a reused submit button that sends again. */}
        {sendingUrl ? (
          <Button
            key="cancel"
            ref={cancelButton}
            type="button"
            variant="outline"
            size="sm"
            className="my-0.5 h-7 rounded-full"
            onClick={cancel}
          >
            <LoaderCircle className="animate-spin" aria-hidden="true" />
            Cancel
          </Button>
        ) : (
          <Button
            key="send"
            ref={sendButton}
            type="submit"
            size="sm"
            className="my-0.5 h-7 rounded-full"
            disabled={Boolean(blocked)}
          >
            <ArrowRight aria-hidden="true" />
            Send
          </Button>
        )}
      </form>

      {blocked ? (
        <p className="text-muted-foreground flex items-center gap-2 px-4 text-xs" role="status">
          {blocked}
          {hosts.error ? (
            <Button variant="ghost" size="sm" className="h-6" onClick={hosts.refresh}>
              <RotateCw aria-hidden="true" /> Retry
            </Button>
          ) : null}
        </p>
      ) : null}
      {!blocked && hosts.previewLockError ? (
        <p className="text-muted-foreground flex items-center gap-2 px-4 text-xs" role="status">
          Zesty Explorer could not read the preview lock password. If the preview answers 401, add
          ?zpw with the password.
          <Button variant="ghost" size="sm" className="h-6" onClick={hosts.refresh}>
            <RotateCw aria-hidden="true" /> Retry
          </Button>
        </p>
      ) : null}

      <span className="sr-only" role="status">
        {announcement}
      </span>
      {/* Both panes stay mounted, so switching keeps the source's scroll and highlight. */}
      <div className="min-h-0 flex-1" hidden={pane !== 'source'}>
        {children}
      </div>
      <div className="min-h-0 flex-1" hidden={pane !== 'response'}>
        <ResponsePane
          result={result}
          stale={stale}
          version={version}
          errorText={errorText}
          sendingUrl={sendingUrl}
          onSendAgain={blocked ? undefined : send}
          sendAgainButton={sendAgainButton}
        />
      </div>
    </div>
  );
}

type BodyPresentation = 'formatted' | 'received';

function ResponsePane({
  result,
  stale,
  version,
  errorText,
  sendingUrl,
  onSendAgain,
  sendAgainButton,
}: {
  readonly result: RequestResult | undefined;
  /** Whether the result is for another address or file version than the form's current one. */
  readonly stale: boolean;
  /** The file's current version. */
  readonly version: number;
  /** An error page's words, read from its markup. */
  readonly errorText: string | undefined;
  readonly sendingUrl: string | undefined;
  /** Undefined while the request can't be sent. */
  readonly onSendAgain: (() => void) | undefined;
  readonly sendAgainButton: RefObject<HTMLButtonElement | null>;
}) {
  const [presentation, setPresentation] = useState<BodyPresentation>('formatted');
  const response = result?.kind === 'response' ? result.response : undefined;
  const formatted = useMemo(
    () => (response && !response.truncated ? formattedBody(response.body) : undefined),
    [response],
  );
  const body = presentation === 'formatted' && formatted !== undefined ? formatted : response?.body;
  const format = response ? bodyFormat(response.body) : undefined;

  return (
    <section
      className="border-border bg-surface-recessed flex h-full min-h-0 flex-col overflow-hidden rounded-xl border"
      aria-label="Response"
    >
      {stale && result ? (
        <p className="border-border truncate border-b bg-amber-400/10 px-4 py-1.5 text-xs text-amber-200">
          {result.version !== version ? (
            `Sent while version ${result.version} was selected. Send again to check version ${version}.`
          ) : (
            <>
              Response to an earlier request. Send to update it.{' '}
              {/* The address bar shows the current URL, so this one shows only when it differs. */}
              <TooltipTrigger
                text={result.url}
                render={<code className="text-amber-200/75" tabIndex={0} />}
              >
                {result.url}
              </TooltipTrigger>
            </>
          )}
        </p>
      ) : null}
      {result && result.kind !== 'cancelled' ? (
        // Items wrap rather than clip at narrow widths.
        <div className="bg-surface-header border-border flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-1.5 text-xs">
          {response ? (
            <>
              {/* Each item keeps its words together; only the URL shrinks. */}
              <strong
                className={cn(
                  'shrink-0 whitespace-nowrap',
                  stale ? 'text-muted-foreground' : statusTone(response.status),
                )}
              >
                {response.status} {response.statusText}
              </strong>
              <span className="text-muted-foreground shrink-0 whitespace-nowrap">
                {response.durationMs} ms
              </span>
              <span className="text-muted-foreground shrink-0 whitespace-nowrap">
                {formatBytes(response.bytes)}
              </span>
              <span className="text-muted-foreground shrink-0 whitespace-nowrap">
                {response.contentType}
              </span>
              {formatted !== undefined ? (
                <ToggleGroup
                  aria-label="Response presentation"
                  className="shrink-0 whitespace-nowrap"
                  value={[presentation]}
                  onValueChange={([next]) => {
                    if (next) setPresentation(next);
                  }}
                >
                  <ToggleGroupItem value="formatted">Formatted</ToggleGroupItem>
                  <ToggleGroupItem value="received">As received</ToggleGroupItem>
                </ToggleGroup>
              ) : null}
            </>
          ) : (
            <strong className="text-red-300">
              {result.kind === 'failure' &&
              (result.failure.kind === 'rate-limit' || result.failure.kind === 'request-budget')
                ? 'Request paused'
                : 'No readable response'}
            </strong>
          )}
          {response ? (
            <CopyButton
              variant="ghost"
              size="sm"
              className="-mr-2 ml-auto shrink-0"
              text={response.body}
              name="Response"
              label={body === formatted ? 'Copy as received' : 'Copy'}
            />
          ) : null}
        </div>
      ) : null}
      {errorText ? (
        <p className="border-border border-b bg-red-500/10 px-4 py-2 text-xs text-red-200">
          <span className="font-semibold">The page says: </span>
          {errorText}
        </p>
      ) : null}
      {response?.rateLimit ? (
        <p
          className="border-border border-b bg-amber-400/10 px-4 py-1.5 text-xs text-amber-200"
          role="status"
        >
          {response.rateLimit.kind === 'cooldown'
            ? `WebEngine requests are paused in this tab. Retry after ${new Date(response.rateLimit.retryAt).toLocaleString()}.`
            : response.rateLimit.message}
        </p>
      ) : null}
      {response?.truncated ? (
        <p
          className="border-border border-b bg-amber-400/10 px-4 py-1.5 text-xs text-amber-200"
          role="status"
        >
          The response is larger than {formatBytes(endpointLimitBytes)}. Only its first{' '}
          {formatBytes(response.bytes)} are shown, and it is cut off at the end.
        </p>
      ) : null}
      <div
        role="region"
        aria-label="Response body"
        tabIndex={0}
        className="focus-visible:ring-ring/45 min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset"
      >
        {body !== undefined ? (
          <ResponseBody text={body} format={format} />
        ) : result?.kind === 'failure' ? (
          <FailureMessage url={result.url} failure={result.failure} />
        ) : sendingUrl ? (
          // Cancel lives in the request bar, beside the button that sent the request.
          <Message>
            <span className="inline-flex items-center gap-2">
              <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
              Waiting for <code className="break-all">{sendingUrl}</code>
            </span>
          </Message>
        ) : result?.kind === 'cancelled' ? (
          <Message>
            This request was cancelled when you left the file.
            <Button
              ref={sendAgainButton}
              variant="outline"
              size="sm"
              disabled={!onSendAgain}
              onClick={onSendAgain}
            >
              Send again
            </Button>
          </Message>
        ) : (
          <Message>Send the request to see its response here.</Message>
        )}
      </div>
    </section>
  );
}

// Beyond this many lines, numbering would cost more than it helps, so the body goes without it.
const numberedLineLimit = 100_000;

// Beyond this many characters, coloring would take too long to render, so the body goes without it.
const highlightLimit = 250_000;

// Line numbers and text in two columns. Uncolored text stays one text node, which keeps
// multi-megabyte bodies cheap to render.
function ResponseBody({
  text,
  format,
}: {
  readonly text: string;
  readonly format: BodyFormat | undefined;
}) {
  const tokens = useMemo(
    () => (format && text.length <= highlightLimit ? bodyTokens(text, format) : undefined),
    [format, text],
  );
  if (!text) return <Message>The response has an empty body.</Message>;
  let lines = 1;
  for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) lines++;
  return (
    <div className="flex py-2 font-mono text-[12.5px] leading-6" data-testid="response-body">
      {lines <= numberedLineLimit ? (
        <pre
          className="text-muted-foreground/60 w-12 shrink-0 pr-3 text-right select-none"
          aria-hidden="true"
        >
          {Array.from({ length: lines }, (_, index) => index + 1).join('\n')}
        </pre>
      ) : (
        <span className="w-4 shrink-0" />
      )}
      <pre className="text-code-content min-w-0 flex-1 pr-4 whitespace-pre">
        {tokens
          ? tokens.map((token, index) =>
              token.kind === 'text' ? (
                token.text
              ) : (
                <span key={index} className={tokenClasses[token.kind]}>
                  {token.text}
                </span>
              ),
            )
          : text}
      </pre>
    </div>
  );
}

function FailureMessage({
  url,
  failure,
}: {
  readonly url: string;
  readonly failure: EndpointFailure;
}) {
  if (failure.kind === 'rate-limit') {
    return <Message>{failure.message}</Message>;
  }
  if (failure.kind === 'request-budget') {
    return <Message>{failure.message}</Message>;
  }
  return (
    <Message>
      <span className="max-w-2xl">
        {failure.kind === 'timeout'
          ? `No response arrived within ${endpointTimeoutMs / 1_000} seconds, so the request was stopped.`
          : 'The browser did not let Zesty Explorer read a response. WebEngine may have answered with an error page, such as a Parsley error or 404, the preview may be locked, the site may not allow requests from Zesty Explorer (CORS), or it may be unreachable.'}{' '}
        Open the URL in a new tab to see what it returns.
      </span>
      <a
        className={buttonVariants({ variant: 'outline', size: 'sm' })}
        href={url}
        target="_blank"
        rel="noreferrer"
      >
        <ExternalLink size={14} aria-hidden="true" /> Open in a new tab
      </a>
    </Message>
  );
}

function Message({ children }: { readonly children: ReactNode }) {
  return (
    <div className="text-muted-foreground grid justify-items-center gap-3 px-4 py-6 text-center text-sm">
      {children}
    </div>
  );
}

// An input that grows with its text, so the address bar reads like one URL.
function AutoWidthInput({
  value,
  onChange,
  placeholder,
  className,
  autoFocus,
  'aria-label': ariaLabel,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
  readonly className?: string;
  readonly autoFocus?: boolean;
  readonly 'aria-label': string;
}) {
  return (
    <input
      className={cn(
        'placeholder:text-muted-foreground/50 rounded-sm bg-transparent outline-none focus-visible:ring-1 focus-visible:ring-ring/60',
        className,
      )}
      style={{ width: `calc(${Math.max(value.length, placeholder.length, 1)}ch + 4px)` }}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Text color for a status code class. */
function statusTone(status: number): string {
  if (status < 300) return 'text-emerald-300';
  if (status < 400) return 'text-sky-300';
  if (status < 500) return 'text-amber-300';
  return 'text-red-300';
}

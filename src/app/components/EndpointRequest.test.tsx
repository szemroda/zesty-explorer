import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeFile, CodeFileZuid, CodeState, InstanceReference } from '../../domain';
import type { WebEngineBaseUrlsResult } from '../hooks/useCodeFiles';
import type * as EndpointRequests from '../../zesty-api/webengine-request';
import { EndpointRequest } from './EndpointRequest';

// jsdom has no native Web Locks; browser tests cover shared active slots.
vi.mock('../../zesty-api/webengine-request', async (importOriginal) => {
  const actual = await importOriginal<typeof EndpointRequests>();
  const { immediateRequestBudget } = await import('../../test/request-budget');
  return {
    ...actual,
    requestEndpoint: (url: string, options: EndpointRequests.EndpointRequestOptions = {}) =>
      actual.requestEndpoint(url, { budget: immediateRequestBudget(), ...options }),
  };
});

const instance: InstanceReference = {
  instanceZuid: '8-fixture',
  deployment: 'production',
  apiBaseUrl: 'https://8-fixture.api.zesty.io/v1',
  managerBaseUrl: 'https://8-fixture.manager.zesty.io',
};
const preview = 'https://h4sh-dev.webengine.zesty.io';
const hosts: WebEngineBaseUrlsResult = {
  baseUrls: [preview],
  error: undefined,
  previewLock: { kind: 'off' },
  previewLockError: undefined,
  refresh: () => {},
};
const helpers: CodeFile = {
  id: '11-helpers',
  fileName: 'helpers',
  type: 'snippet',
  code: '{{get_var.debug}}',
  version: 1,
};

// Forms outlive the panel, so each test uses its own endpoint.
function endpoint(id: CodeFileZuid, code: string): CodeFile {
  return { id, fileName: '/data/list.json', type: 'ajax-json', code, version: 1 };
}

// Renders the request panel of latest code, unless `state` says otherwise; published code has
// no live domain, so it gets no host.
function renderPanel(
  file: CodeFile,
  {
    state = 'latest',
    ...hostOverrides
  }: Partial<WebEngineBaseUrlsResult> & { state?: CodeState } = {},
) {
  const panel = (current: CodeFile) => (
    <EndpointRequest
      instance={instance}
      state={state}
      file={current}
      files={[current, helpers]}
      opensOnSource={false}
      hosts={{ ...hosts, ...(state === 'published' && { baseUrls: [] }), ...hostOverrides }}
    >
      <p>Source view</p>
    </EndpointRequest>
  );
  const view = render(panel(file));
  return { ...view, rerenderWith: (next: CodeFile) => view.rerender(panel(next)) };
}

const newTabLink = () => screen.getByRole('link', { name: 'Open in a new tab' });
const setValue = (parameter: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: `Value of ?${parameter}` }), {
    target: { value },
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('EndpointRequest', () => {
  it('sends only added parameters, keeps empty ones, and shows the response of the sent URL', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        new Response('\n\n{"items":[1]}', { headers: { 'content-type': 'application/json' } }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    renderPanel(endpoint('11-send', '{{get_var.limit}}{{include helpers}}'));

    expect(newTabLink()).toHaveAttribute('href', `${preview}/data/list.json`);
    fireEvent.click(screen.getByRole('button', { name: 'Add ?limit' }));
    setValue('limit', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Add ?debug' }));
    const sent = `${preview}/data/list.json?limit=5&debug=`;
    expect(newTabLink()).toHaveAttribute('href', sent);

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const response = screen.getByRole('region', { name: 'Response' });
    await waitFor(() => expect(response).toHaveTextContent('200'));
    expect(fetch).toHaveBeenCalledWith(sent, expect.objectContaining({ credentials: 'omit' }));
    expect(screen.getByTestId('response-body')).toHaveTextContent('{ "items": [ 1 ] }');

    setValue('limit', '6');
    expect(response).toHaveTextContent(sent);
    expect(screen.getByText('Source view')).not.toBeVisible();
  });

  it('sends a locked preview its password without showing it, unless the form sets zpw', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('[]')));
    vi.stubGlobal('fetch', fetch);
    renderPanel(endpoint('11-locked', '{{get_var.limit}}'), {
      previewLock: { kind: 'password', password: 'pa ss&1' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add ?limit' }));
    setValue('limit', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const response = screen.getByRole('region', { name: 'Response' });
    await waitFor(() => expect(response).toHaveTextContent('200'));
    expect(fetch).toHaveBeenLastCalledWith(
      `${preview}/data/list.json?limit=5&zpw=pa+ss%261`,
      expect.anything(),
    );
    expect(newTabLink()).toHaveAttribute('href', `${preview}/data/list.json?limit=5`);
    expect(response).not.toHaveTextContent('zpw');

    fireEvent.click(screen.getByRole('button', { name: 'Add a query parameter' }));
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Parameter name' })[1]!, {
      target: { value: 'zpw' },
    });
    setValue('zpw', 'mine');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(fetch).toHaveBeenLastCalledWith(
        `${preview}/data/list.json?limit=5&zpw=mine`,
        expect.anything(),
      ),
    );
  });

  it('stays callable without a password when the preview lock cannot be read', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response('[]')));
    vi.stubGlobal('fetch', fetch);
    renderPanel(endpoint('11-unreadable-lock', ''), {
      previewLock: undefined,
      previewLockError: { kind: 'network', message: 'Zesty could not be reached.' },
    });

    expect(screen.getAllByRole('status')[0]).toHaveTextContent(
      'Zesty Explorer could not read the preview lock password. If the preview answers 401, add ?zpw with the password.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(`${preview}/data/list.json`, expect.anything()),
    );
  });

  it.each([
    {
      reason: 'published code has no live domain',
      hosts: { state: 'published' as const },
      message: 'This instance has no live domain, so its published endpoints have no address.',
    },
    {
      reason: 'the host lookup failed, even with cached origins',
      hosts: { error: { kind: 'network' as const, message: 'Zesty could not be reached.' } },
      message: 'Zesty Explorer could not look up the preview host of this instance.',
    },
  ])('blocks Send with a reason when $reason', ({ hosts: overrides, message }) => {
    renderPanel(endpoint('11-blocked', '{{get_var.limit}}'), overrides);

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getAllByRole('status')[0]).toHaveTextContent(message);
  });

  it('hides the previous response while the next request is pending, and cancel aborts it and restores the response', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(new Response('first body'))
        .mockImplementationOnce((_url, init) => {
          signal = init?.signal ?? undefined;
          return new Promise<never>(() => {});
        }),
    );
    renderPanel(endpoint('11-resend', '{{get_var.limit}}'));
    fireEvent.click(screen.getByRole('button', { name: 'Add ?limit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(screen.getByTestId('response-body')).toHaveTextContent('first body'),
    );

    setValue('limit', '6');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const response = screen.getByRole('region', { name: 'Response' });
    expect(response).toHaveTextContent(`Waiting for ${preview}/data/list.json?limit=6`);
    expect(response).not.toHaveTextContent('first body');
    expect(screen.getByRole('button', { name: /^Response/ })).not.toHaveTextContent('200');

    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!);
    expect(screen.getByTestId('response-body')).toHaveTextContent('first body');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it('cancels a first pending request back to the empty response', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<never>(() => {});
    });
    renderPanel(endpoint('11-cancel', ''));

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!);

    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    await waitFor(() => expect(signal?.aborted).toBe(true));
    expect(screen.getByRole('region', { name: 'Response' })).toHaveTextContent(
      'Send the request to see its response here',
    );
  });

  it('tells a response from one that a newer version or leaving the file made out of date', async () => {
    const file = endpoint('11-versions', '[]');
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
    const first = renderPanel(file);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeVisible());
    answer(new Response('["old"]', { headers: { 'Content-Type': 'application/json' } }));
    expect(await screen.findByRole('button', { name: /^Response 200/ })).toBeInTheDocument();

    first.rerenderWith({ ...file, version: 2 });
    expect(
      screen.getAllByText('Sent while version 1 was selected. Send again to check version 2.')[0],
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    first.unmount();
    // It opens on the pane that was left.
    renderPanel({ ...file, version: 2 });
    expect(screen.getByText(/cancelled when you left the file/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send again' })).toBeEnabled();
  });

  it('restores its form, and a refreshed source only adds new suggestions', () => {
    const file = endpoint('11-restore', '{{get_var.limit}}');
    const first = renderPanel(file);
    fireEvent.click(screen.getByRole('button', { name: 'Add ?limit' }));
    setValue('limit', '5');
    first.unmount();

    const second = renderPanel(file);
    expect(newTabLink()).toHaveAttribute('href', `${preview}/data/list.json?limit=5`);
    second.rerenderWith({ ...file, code: '{{get_var.page}}' });
    expect(screen.getByRole('button', { name: 'Add ?page' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add ?limit' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Value of ?limit' })).toHaveValue('5');
  });
});

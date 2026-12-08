import type { ExplorerError } from '../domain';

export interface ErrorMessage {
  readonly message: string;
  readonly recovery: string;
}

export function describeExplorerError(error: ExplorerError, browserOrigin: string): ErrorMessage {
  return { message: error.message, recovery: recoveryFor(error, browserOrigin) };
}

function recoveryFor(error: ExplorerError, browserOrigin: string): string {
  switch (error.kind) {
    case 'invalid-input':
    case 'blocked-host':
      return 'Check the collection URL and try again.';
    case 'authentication':
      return 'Copy a fresh deployment-specific cookie from Zesty Manager.';
    case 'permission':
      return 'Ask a Zesty administrator for read access, then retry.';
    case 'missing-resource':
      return 'Confirm that the model still exists.';
    case 'decoding':
      return 'Refresh once. If it repeats, the response shape is not supported.';
    case 'network':
      return `Check connectivity and the browser Network panel for requests from ${browserOrigin}. CORS may be the cause when the browser exposes no response.`;
    case 'timeout':
      return 'Retry after the connection stabilizes.';
    case 'rate-limit':
      return `Retry after ${new Date(error.retryAt).toLocaleString()}. Requests to this service are paused in this tab.`;
    case 'request-budget':
      return 'Allow session storage and reload the app in Chrome or Edge.';
    case 'server':
      return 'Retry after Zesty recovers.';
    case 'data-limit':
      return 'Narrow the view or remove collection nodes before retrying.';
    case 'cancelled':
      return 'Retry the operation.';
    default:
      // A new error kind fails to compile here until it has a recovery of its own.
      error satisfies never;
      return 'Retry the operation.';
  }
}

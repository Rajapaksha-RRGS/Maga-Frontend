/**
 * apiError.ts
 *
 * Centralized error extraction & normalization for fetch / axios / unknown errors.
 * Converts raw technical errors (network failures, HTTP status codes, JSON error payloads)
 * into clean, user-friendly messages.
 */

const STATUS_MESSAGES: Record<number, string> = {
  400: 'Invalid request. Please check your input and try again.',
  401: 'Your session has expired. Please sign in again.',
  403: 'You do not have permission to perform this action.',
  404: 'The requested record or endpoint was not found.',
  409: 'This record conflicts with an existing entry.',
  422: 'Some submitted fields are invalid. Please review and try again.',
  429: 'Too many requests. Please wait a moment and try again.',
  500: 'Server error occurred. Please try again shortly.',
  502: 'Server is temporarily unavailable. Please try again.',
  503: 'Service is temporarily unavailable. Please try again.',
};

/**
 * Extracts a clean, readable error message from an unknown thrown value.
 */
export function getErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!err) return fallback;

  if (typeof err === 'string') {
    return err.trim() || fallback;
  }

  // Axios-style error with response.data
  const anyErr = err as {
    message?: unknown;
    status?: number;
    response?: { status?: number; data?: { error?: unknown; message?: unknown } };
  };

  const responseMsg =
    (typeof anyErr?.response?.data?.error === 'string' && anyErr.response.data.error.trim()) ||
    (typeof anyErr?.response?.data?.message === 'string' && anyErr.response.data.message.trim());

  if (responseMsg) return responseMsg;

  if (typeof anyErr?.message === 'string') {
    const msg = anyErr.message.trim();
    if (
      msg === 'Failed to fetch' ||
      msg === 'Network Error' ||
      msg.includes('NetworkError') ||
      msg.includes('ERR_NETWORK')
    ) {
      return 'Network error. Please check your internet connection and try again.';
    }
    if (msg && !msg.startsWith('Request failed with status code')) {
      return msg;
    }
  }

  const status = anyErr?.response?.status ?? anyErr?.status;
  if (typeof status === 'number' && STATUS_MESSAGES[status]) {
    return STATUS_MESSAGES[status];
  }

  return fallback;
}

/**
 * Parses an unsuccessful `fetch` Response into a user-friendly Error.
 */
export async function parseFetchError(res: Response, fallback?: string): Promise<Error> {
  try {
    const data = await res.json();
    const serverMsg =
      (typeof data?.error === 'string' && data.error.trim()) ||
      (typeof data?.message === 'string' && data.message.trim());
    if (serverMsg) {
      return new Error(serverMsg);
    }
  } catch {
    // Response body is not JSON; fall back to status map
  }

  return new Error(
    STATUS_MESSAGES[res.status] || fallback || `Request failed (${res.status})`
  );
}

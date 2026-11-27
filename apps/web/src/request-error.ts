import axios from 'axios';

export function requestError(error: unknown, fallback: string) {
  if (!axios.isAxiosError(error)) return error instanceof Error && error.message === 'Invalid session response'
    ? 'The sign-in API returned an unexpected response. Check that the API server is running.' : fallback;

  const response = error.response;
  if (!response) return error.code === 'ECONNABORTED'
    ? 'The API took too long to respond. Try again shortly.'
    : 'Could not reach the API. Check that the API server is running.';
  const message = typeof response.data?.error === 'string' ? response.data.error
    : response.status >= 500 ? 'Could not reach the API. Check the API server and frontend proxy.' : fallback;
  const requestId = response.headers['x-request-id'];
  return typeof requestId === 'string' ? `${message} (Request ID: ${requestId})` : message;
}

import { apiConfiguration } from '../../config/api.config';

/** Accept only unambiguous root-relative paths under the Card Service prefix. */
export function isTrustedApiUrl(url: string): boolean {
  if (/[^\x21-\x7e]|[\\#]/.test(url)) return false;

  const queryIndex = url.indexOf('?');
  const path = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : url.slice(queryIndex + 1);

  if (!/^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*\/?$/.test(path)) return false;
  if (path.split('/').some((segment) => segment === '.' || segment === '..')) return false;
  if (!/^[A-Za-z0-9._~!$&'()*+,;=:@/?%-]*$/.test(query)) return false;
  if (/%(?![0-9A-Fa-f]{2})/.test(query)) return false;

  const baseUrl = apiConfiguration.cardServiceBaseUrl;
  return path === baseUrl || path.startsWith(`${baseUrl}/`);
}

import { Router, UrlTree } from '@angular/router';

/** Accept root-relative protected paths only; fragments, matrix parameters and outlets are unsupported. */
export function safeReturnUrl(router: Router, value: string | null): UrlTree {
  const fallback = router.createUrlTree(['/app']);
  if (!value || /[\s\u0000-\u001f\u007f\\#]/.test(value)) return fallback;
  const [path, ...query] = value.split('?');
  if (
    query.length > 1 ||
    !/^\/app(?:\/[A-Za-z0-9_-]+)*$/.test(path) ||
    /%(?![0-9a-fA-F]{2})/.test(query[0] ?? '')
  )
    return fallback;
  try {
    if (/[\u0000-\u001f\u007f\\]/.test(decodeURIComponent(query[0] ?? ''))) return fallback;
    const parsed = router.parseUrl(value);
    const primary = parsed.root.children['primary'];
    if (
      parsed.fragment !== null ||
      Object.keys(parsed.root.children).length !== 1 ||
      !primary ||
      Object.keys(primary.children).length !== 0 ||
      primary.segments.some((segment) => Object.keys(segment.parameters).length !== 0)
    )
      return fallback;
    return parsed;
  } catch {
    return fallback;
  }
}

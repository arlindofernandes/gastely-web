export interface RuntimeConfig {
  readonly tenantSlug: string;
}

export function validateRuntimeConfig(value: unknown): RuntimeConfig {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid runtime configuration');
  }

  const tenantSlug = (value as Record<string, unknown>)['tenantSlug'];
  if (typeof tenantSlug !== 'string' || tenantSlug.trim().length === 0) {
    throw new Error('Invalid runtime configuration');
  }

  // Preserve the configured value; ignore unknown properties.
  return Object.freeze({ tenantSlug });
}

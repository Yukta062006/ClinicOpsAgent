import { describe, it, expect } from 'vitest';
import { resolveApiBaseUrl } from '../src/utils/api';

describe('resolveApiBaseUrl', () => {
  it('defaults to relative /api when VITE_API_BASE_URL is omitted for local Vite dev proxy', () => {
    expect(resolveApiBaseUrl(undefined)).toBe('/api');
    expect(resolveApiBaseUrl('')).toBe('/api');
    expect(resolveApiBaseUrl('   ')).toBe('/api');
  });

  it('appends /api when given a bare Render origin without /api', () => {
    expect(resolveApiBaseUrl('https://clinicopsagent.onrender.com')).toBe(
      'https://clinicopsagent.onrender.com/api'
    );
    expect(resolveApiBaseUrl('https://clinicopsagent.onrender.com/')).toBe(
      'https://clinicopsagent.onrender.com/api'
    );
  });

  it('preserves a trailing /api without duplicating /api/api', () => {
    expect(resolveApiBaseUrl('https://clinicopsagent.onrender.com/api')).toBe(
      'https://clinicopsagent.onrender.com/api'
    );
    expect(resolveApiBaseUrl('https://clinicopsagent.onrender.com/api/')).toBe(
      'https://clinicopsagent.onrender.com/api'
    );
  });
});

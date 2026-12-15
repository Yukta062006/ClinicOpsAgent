import crypto from 'crypto';
import { validateAadhaar } from './verhoeff.mjs';

/**
 * Genuine ABDM ABHA V3 client (Milestone 1 + Gateway foundation for M2/M3).
 *
 * Official ABDM Sandbox & Production endpoints:
 *   - POST {sessionUrl}                                (Gateway V3 session & refresh)
 *   - GET  {abhaBase}/v3/profile/public/certificate    (RSA-OAEP public key)
 *   - POST {abhaBase}/v3/enrollment/request/otp        (Aadhaar / Mobile OTP)
 *   - POST {abhaBase}/v3/enrollment/auth/byAbdm        (Communication mobile verification)
 *   - POST {abhaBase}/v3/enrollment/enrol/byAadhaar    (Create/retrieve ABHA via Aadhaar OTP)
 *   - GET  {abhaBase}/v3/enrollment/enrol/suggestion   (Suggested ABHA addresses; Transaction_Id header)
 *   - GET  {abhaBase}/v3/phr/app/enrollment/isExists   (Check ABHA address availability)
 *   - POST {abhaBase}/v3/enrollment/enrol/abha-address (Register custom/preferred ABHA address)
 *   - POST {abhaBase}/v3/profile/login/request/otp     (Login via ABHA number / mobile / aadhaar)
 *   - POST {abhaBase}/v3/profile/login/verify          (Verify login OTP -> X-Token)
 *   - POST {abhaBase}/v3/phr/web/login/abha/search     (Discover auth methods for ABHA address)
 *   - POST {abhaBase}/v3/phr/web/login/abha/request/otp(Login OTP via ABHA address)
 *   - POST {abhaBase}/v3/phr/web/login/abha/verify     (Verify ABHA address login OTP)
 *   - GET  {abhaBase}/v3/profile/account               (Fetch verified ABHA profile via X-Token)
 *   - GET  {abhaBase}/v3/profile/account/abha-card     (Fetch ABHA Card PNG/JSON via X-Token)
 *   - GET  {abhaBase}/v3/profile/account/qrCode        (Fetch Scan & Share QR via X-Token)
 *
 * No simulated responses, dummy ABHA numbers, or hardcoded OTPs exist in this module.
 */

const ENVIRONMENTS = {
  sandbox: {
    cmId: 'sbx',
    sessionUrl: 'https://dev.abdm.gov.in/api/hiecm/gateway/v3/sessions',
    gatewayBaseUrl: 'https://dev.abdm.gov.in/api/hiecm',
    abhaBaseUrl: 'https://abhasbx.abdm.gov.in/abha/api',
    abhaAddressSuffix: 'sbx',
  },
  production: {
    cmId: 'abdm',
    sessionUrl: 'https://apis.abdm.gov.in/api/hiecm/gateway/v3/sessions',
    gatewayBaseUrl: 'https://apis.abdm.gov.in/api/hiecm',
    abhaBaseUrl: 'https://abha.abdm.gov.in/abha/api',
    abhaAddressSuffix: 'abdm',
  },
};

const CERTIFICATE_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_REFRESH_MARGIN_MS = 60 * 1000;
const DEFAULT_TIMEOUT_MS = 20_000;
const REDACTED_KEYS = new Set([
  'clientSecret',
  'accessToken',
  'refreshToken',
  'token',
  'xToken',
  'loginId',
  'otpValue',
  'aadhaar',
  'aadhaarNumber',
  'password',
]);

export class AbdmError extends Error {
  constructor(
    message,
    {
      status = 502,
      code = 'ABDM_ERROR',
      upstreamStatus = null,
      upstreamCode = null,
      requestId = null,
      upstreamDetails = null,
      missing = null,
      retryable = false,
    } = {}
  ) {
    super(message);
    this.name = 'AbdmError';
    this.status = status;
    this.code = code;
    this.upstreamStatus = upstreamStatus;
    this.upstreamCode = upstreamCode;
    this.requestId = requestId;
    this.upstreamDetails = upstreamDetails;
    this.missing = missing;
    this.retryable = retryable;
  }
}

function digits(value) {
  return String(value ?? '').replace(/\D/g, '');
}

export function formatAbhaNumber(value) {
  const valueDigits = digits(value);
  if (valueDigits.length !== 14) return null;
  return `${valueDigits.slice(0, 2)}-${valueDigits.slice(2, 6)}-${valueDigits.slice(6, 10)}-${valueDigits.slice(10, 14)}`;
}

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function sanitizeForDiagnostics(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => sanitizeForDiagnostics(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (REDACTED_KEYS.has(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForDiagnostics(v, depth + 1);
      }
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 500) {
    return `${value.slice(0, 500)}…`;
  }
  return value;
}

function upstreamMessage(payload, status) {
  if (!payload) return `ABDM rejected the request (HTTP ${status}).`;
  if (Array.isArray(payload) && payload[0]) {
    return upstreamMessage(payload[0], status);
  }
  const candidates = [
    payload?.error?.message,
    payload?.error?.details?.[0]?.message,
    payload?.details?.[0]?.message,
    payload?.message,
    typeof payload?.error === 'string' ? payload.error : null,
    payload?.error_description,
  ];
  return (
    candidates.find((candidate) => typeof candidate === 'string' && candidate.trim()) ||
    `ABDM rejected the request (HTTP ${status}).`
  );
}

function upstreamCode(payload) {
  if (!payload) return null;
  if (Array.isArray(payload) && payload[0]) return upstreamCode(payload[0]);
  const code =
    payload?.error?.code ??
    payload?.code ??
    payload?.error?.details?.[0]?.code ??
    payload?.details?.[0]?.code ??
    null;
  return code == null ? null : String(code);
}

function mapAbdmFailureCode(httpStatus, upCode, message) {
  const codeText = String(upCode || '').toUpperCase();
  const msgText = String(message || '').toLowerCase();
  if (httpStatus === 429) return 'ABDM_RATE_LIMITED';
  if (codeText.includes('1042') || (msgText.includes('otp') && msgText.includes('expir'))) {
    return 'ABDM_OTP_EXPIRED';
  }
  if (codeText.includes('1041') || (msgText.includes('invalid') && msgText.includes('otp'))) {
    return 'ABDM_INVALID_OTP';
  }
  if (
    codeText.includes('1002') ||
    codeText.includes('1004') ||
    msgText.includes('no abha') ||
    msgText.includes('not found') ||
    msgText.includes('invalid abha')
  ) {
    return 'ABDM_INVALID_IDENTIFIER';
  }
  if (httpStatus === 401 || httpStatus === 403) return 'ABDM_UNAUTHORIZED';
  return 'ABDM_UPSTREAM_ERROR';
}

function buildDob(source) {
  if (source.dateOfBirth) return source.dateOfBirth;
  if (source.dob) return source.dob;
  const y = source.yearOfBirth;
  const m = source.monthOfBirth;
  const d = source.dayOfBirth;
  if (y && m && d) {
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  if (y) return String(y);
  return null;
}

/**
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch,
 *   logger?: Pick<Console, 'info' | 'warn' | 'error'>,
 * }} options
 */
export function createAbdmClient({ env = process.env, fetchImpl = globalThis.fetch, logger = console } = {}) {
  function getConfig() {
    const requestedEnvironment = String(env.ABDM_ENVIRONMENT || 'sandbox').trim().toLowerCase();
    const environment = requestedEnvironment === 'production' ? 'production' : 'sandbox';
    const defaults = ENVIRONMENTS[environment];
    const urls = {
      sessionUrl: (env.ABDM_SESSION_URL || defaults.sessionUrl).replace(/\/$/, ''),
      gatewayBaseUrl: (env.ABDM_GATEWAY_BASE_URL || defaults.gatewayBaseUrl).replace(/\/$/, ''),
      abhaBaseUrl: (env.ABDM_ABHA_BASE_URL || defaults.abhaBaseUrl).replace(/\/$/, ''),
    };

    const cmId = String(env.ABDM_CM_ID || defaults.cmId).trim();
    const clientId = String(env.ABDM_CLIENT_ID || '').trim();
    const clientSecret = String(env.ABDM_CLIENT_SECRET || '').trim();
    const configuredTimeout = Number(env.ABDM_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : DEFAULT_TIMEOUT_MS;
    const debug =
      String(env.ABDM_DEBUG || '').trim() === '1' ||
      String(env.ABDM_DEBUG || '').trim().toLowerCase() === 'true' ||
      String(env.NODE_ENV || 'development').trim().toLowerCase() !== 'production';

    const missing = [];
    if (!clientId) missing.push('ABDM_CLIENT_ID');
    if (!clientSecret) missing.push('ABDM_CLIENT_SECRET');
    const configured = missing.length === 0;

    return {
      environment,
      cmId,
      abhaAddressSuffix: defaults.abhaAddressSuffix,
      urls,
      clientId,
      clientSecret,
      timeoutMs,
      missing,
      configured,
      debug,
      hipId: String(env.ABDM_HIP_ID || '').trim() || null,
      hiuId: String(env.ABDM_HIU_ID || '').trim() || null,
      bridgeUrl: String(env.ABDM_BRIDGE_URL || '').trim() || null,
    };
  }

  let tokenCache = null; // { accessToken, expiresAt, refreshToken, refreshExpiresAt }
  let certificateCache = null; // { key, algorithm, fetchedAt, expiresAt }

  function logAbdm(level, event, meta = {}) {
    const fn = typeof logger?.[level] === 'function' ? logger[level].bind(logger) : console.log;
    const parts = Object.entries(meta)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`);
    fn(`[abdm] ${event}${parts.length ? ' ' + parts.join(' ') : ''}`);
  }

  async function httpRaw(url, { method = 'GET', headers = {}, body, expectBinary = false } = {}) {
    const { timeoutMs, debug } = getConfig();
    const requestId = headers['REQUEST-ID'] || crypto.randomUUID();
    const finalHeaders = {
      ...headers,
      'REQUEST-ID': requestId,
      TIMESTAMP: headers.TIMESTAMP || new Date().toISOString(),
    };
    const startedAt = Date.now();

    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: finalHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      logAbdm('warn', 'http_unreachable', {
        requestId,
        method,
        url,
        durationMs,
        reason: error?.name || error?.message || 'network_error',
      });
      throw new AbdmError(
        'The ABDM service could not be reached. Check server network connectivity and ABDM endpoint configuration.',
        {
          code: 'ABDM_UNREACHABLE',
          status: 503,
          requestId,
          retryable: true,
        }
      );
    }

    const durationMs = Date.now() - startedAt;
    const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();

    if (!response.ok) {
      const text = await response.text();
      const payload = parseJson(text);
      const status = response.status;
      const upCode = upstreamCode(payload);
      const msg = upstreamMessage(payload, status);
      const mappedStatus =
        status === 429 ? 429 : status === 404 ? 404 : status >= 400 && status < 500 ? 400 : 502;
      const mappedCode = mapAbdmFailureCode(status, upCode, msg);

      logAbdm('warn', 'http_error', {
        requestId,
        method,
        url,
        status,
        upstreamCode: upCode,
        durationMs,
      });

      throw new AbdmError(msg, {
        status: mappedStatus,
        code: mappedCode,
        upstreamStatus: status,
        upstreamCode: upCode,
        requestId,
        upstreamDetails: debug ? sanitizeForDiagnostics(payload || { rawText: text?.slice(0, 400) }) : null,
        retryable: status === 429 || status >= 500,
      });
    }

    if (
      expectBinary &&
      (contentType.startsWith('image/') ||
        contentType.includes('application/octet-stream') ||
        contentType.includes('application/pdf'))
    ) {
      const arrayBuf = await response.arrayBuffer();
      const base64 = Buffer.from(arrayBuf).toString('base64');
      logAbdm('info', 'http_ok_binary', { requestId, method, url, status: response.status, contentType, durationMs });
      return {
        kind: 'binary',
        base64,
        mimeType: contentType.split(';')[0] || 'image/png',
        requestId,
        status: response.status,
      };
    }

    const text = await response.text();
    const payload = parseJson(text);

    if (!payload) {
      if (expectBinary && text) {
        // Some ABDM environments return raw SVG XML or base64 text directly
        const trimmed = text.trim();
        if (trimmed.startsWith('<svg')) {
          return {
            kind: 'binary',
            base64: Buffer.from(trimmed, 'utf8').toString('base64'),
            mimeType: 'image/svg+xml',
            requestId,
            status: response.status,
          };
        }
        return {
          kind: 'binary',
          base64: trimmed,
          mimeType: 'image/png',
          requestId,
          status: response.status,
        };
      }

      logAbdm('warn', 'http_malformed', { requestId, method, url, status: response.status, durationMs });
      throw new AbdmError('ABDM returned an empty or malformed response.', {
        code: 'ABDM_BAD_RESPONSE',
        upstreamStatus: response.status,
        requestId,
      });
    }

    logAbdm('info', 'http_ok', { requestId, method, url, status: response.status, durationMs });
    return { kind: 'json', payload, requestId, status: response.status };
  }

  async function httpJson(url, options = {}) {
    const res = await httpRaw(url, options);
    return res.payload;
  }

  function storeSessionTokens(payload) {
    const accessToken = payload?.accessToken;
    if (typeof accessToken !== 'string' || !accessToken) {
      throw new AbdmError('ABDM did not return an access token. Check client credentials and environment.', {
        code: 'ABDM_AUTH_FAILED',
        upstreamStatus: 401,
      });
    }
    const expiresIn = Number(payload?.expiresIn);
    const ttlSeconds = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 1200;
    const refreshToken = typeof payload?.refreshToken === 'string' && payload.refreshToken ? payload.refreshToken : null;
    const refreshExpiresIn = Number(payload?.refreshExpiresIn ?? payload?.refreshTokenIn);
    const refreshTtlSeconds =
      Number.isFinite(refreshExpiresIn) && refreshExpiresIn > 0 ? refreshExpiresIn : 1800;

    tokenCache = {
      accessToken,
      expiresAt: Date.now() + ttlSeconds * 1000,
      refreshToken,
      refreshExpiresAt: refreshToken ? Date.now() + refreshTtlSeconds * 1000 : 0,
    };
    return accessToken;
  }

  async function requestSessionToken(bodyPayload) {
    const { urls, cmId } = getConfig();
    return httpJson(urls.sessionUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'REQUEST-ID': crypto.randomUUID(),
        TIMESTAMP: new Date().toISOString(),
        'X-CM-ID': cmId,
      },
      body: bodyPayload,
    });
  }

  async function getAccessToken({ force = false } = {}) {
    const { configured, missing, clientId, clientSecret } = getConfig();
    if (!configured) {
      throw new AbdmError(
        `ABHA services are not configured on this server. Missing: ${missing.join(', ')}.`,
        { status: 503, code: 'ABDM_NOT_CONFIGURED', missing }
      );
    }

    if (!force && tokenCache?.accessToken && tokenCache.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) {
      return tokenCache.accessToken;
    }

    // Attempt refresh_token grant if we hold a non-expired refresh token
    if (
      tokenCache?.refreshToken &&
      tokenCache.refreshExpiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()
    ) {
      try {
        const refreshed = await requestSessionToken({
          clientId,
          clientSecret,
          grantType: 'refresh_token',
          refreshToken: tokenCache.refreshToken,
        });
        return storeSessionTokens(refreshed);
      } catch (err) {
        logAbdm('warn', 'session_refresh_fallback', { reason: err?.code || err?.message });
        tokenCache = null;
      }
    }

    try {
      const payload = await requestSessionToken({
        clientId,
        clientSecret,
        grantType: 'client_credentials',
      });
      return storeSessionTokens(payload);
    } catch (error) {
      if (error instanceof AbdmError && (error.upstreamStatus === 401 || error.upstreamStatus === 403)) {
        throw new AbdmError(
          'ABDM rejected the server client credentials. Check ABDM_CLIENT_ID and ABDM_CLIENT_SECRET for the selected environment.',
          {
            status: 502,
            code: 'ABDM_AUTH_FAILED',
            upstreamStatus: error.upstreamStatus,
            upstreamCode: error.upstreamCode,
            requestId: error.requestId,
            upstreamDetails: error.upstreamDetails,
          }
        );
      }
      throw error;
    }
  }

  async function abdmRequest(baseUrl, path, { method = 'POST', body, extraHeaders = {}, expectBinary = false } = {}, isRetry = false) {
    const accessToken = await getAccessToken({ force: isRetry });
    const { cmId } = getConfig();
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      'X-CM-ID': cmId,
      'REQUEST-ID': crypto.randomUUID(),
      TIMESTAMP: new Date().toISOString(),
      ...extraHeaders,
    };

    try {
      return await httpRaw(`${baseUrl}${path}`, { method, headers, body, expectBinary });
    } catch (error) {
      if (error instanceof AbdmError && error.upstreamStatus === 401 && !isRetry) {
        if (tokenCache) {
          tokenCache.accessToken = null;
          tokenCache.expiresAt = 0;
        }
        return abdmRequest(baseUrl, path, { method, body, extraHeaders, expectBinary }, true);
      }
      throw error;
    }
  }

  async function abhaRequest(path, options = {}) {
    const { urls } = getConfig();
    const res = await abdmRequest(urls.abhaBaseUrl, path, options);
    return res.kind === 'binary' ? res : res.payload;
  }

  async function gatewayRequest(path, options = {}) {
    const { urls } = getConfig();
    const res = await abdmRequest(urls.gatewayBaseUrl, path, options);
    return res.kind === 'binary' ? res : res.payload;
  }

  async function getPublicKey({ force = false } = {}) {
    if (!force && certificateCache && certificateCache.expiresAt > Date.now()) {
      return certificateCache.key;
    }

    const payload = await abhaRequest('/v3/profile/public/certificate', { method: 'GET' });
    const algorithm = payload?.encryptionAlgorithm;
    if (algorithm && !/RSA\/ECB\/OAEPWithSHA-?1AndMGF1Padding/i.test(String(algorithm))) {
      throw new AbdmError(
        `ABDM returned an unsupported encryption algorithm (${algorithm}). Expected RSA/ECB/OAEPWithSHA-1AndMGF1Padding.`,
        { code: 'ABDM_UNSUPPORTED_ENCRYPTION' }
      );
    }

    const rawKey = payload?.publicKey;
    if (typeof rawKey !== 'string' || !rawKey.trim()) {
      throw new AbdmError('ABDM did not return a public encryption certificate.', { code: 'ABDM_CERTIFICATE_MISSING' });
    }

    let key;
    try {
      key = rawKey.includes('BEGIN')
        ? crypto.createPublicKey(rawKey)
        : crypto.createPublicKey({ key: Buffer.from(rawKey.trim(), 'base64'), format: 'der', type: 'spki' });
    } catch {
      throw new AbdmError('The ABDM public encryption certificate could not be parsed.', { code: 'ABDM_CERTIFICATE_INVALID' });
    }

    certificateCache = {
      key,
      algorithm: algorithm || 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding',
      fetchedAt: Date.now(),
      expiresAt: Date.now() + CERTIFICATE_TTL_MS,
    };
    return key;
  }

  async function encrypt(value) {
    const key = await getPublicKey();
    const encrypted = crypto.publicEncrypt(
      {
        key,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha1',
      },
      Buffer.from(String(value), 'utf8')
    );
    return encrypted.toString('base64');
  }

  function extractProfile(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const source =
      Array.isArray(payload.accounts) && payload.accounts.length > 0
        ? payload.accounts[0]
        : payload.ABHAProfile || payload.profile || payload.abhaProfile || payload;
    if (!source || typeof source !== 'object') return null;

    const abhaNumber = formatAbhaNumber(
      source.abhaNumber ?? source.ABHANumber ?? source.healthIdNumber ?? source.healthId
    );
    const phrList = Array.isArray(source.phrAddress) ? source.phrAddress : [];
    const abhaAddressCandidates = [
      source.preferredAbhaAddress,
      source.abhaAddress,
      ...phrList,
      source.healthId,
    ].filter((value) => typeof value === 'string' && value.includes('@'));

    if (!abhaNumber && abhaAddressCandidates.length === 0) return null;

    const fullName =
      source.name ||
      source.fullName ||
      [source.firstName, source.middleName, source.lastName].filter(Boolean).join(' ') ||
      null;

    return {
      abhaNumber: abhaNumber || null,
      abhaAddress: abhaAddressCandidates[0] || null,
      phrAddresses: phrList,
      name: fullName,
      firstName: source.firstName ?? null,
      middleName: source.middleName ?? null,
      lastName: source.lastName ?? null,
      gender: source.gender ?? null,
      dateOfBirth: buildDob(source),
      mobile: source.mobile ?? source.mobileNumber ?? null,
      email: source.email ?? null,
      address: source.address ?? null,
      pincode: source.pincode ?? source.pinCode ?? null,
      stateName: source.stateName ?? null,
      districtName: source.districtName ?? null,
      kycVerified: source.kycVerified ?? source.abhaStatus === 'ACTIVE' ?? null,
      status: source.abhaStatus ?? source.status ?? null,
      profilePhoto: source.photo ?? source.profilePhoto ?? null,
    };
  }

  function extractAuthTokens(payload) {
    const token =
      payload?.token ??
      payload?.accessToken ??
      payload?.tokens?.token ??
      payload?.xToken ??
      null;
    const refreshToken =
      payload?.refreshToken ??
      payload?.tokens?.refreshToken ??
      null;
    const expiresIn = Number(payload?.expiresIn ?? payload?.tokens?.expiresIn);
    return {
      token: typeof token === 'string' && token ? token : null,
      refreshToken: typeof refreshToken === 'string' && refreshToken ? refreshToken : null,
      expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 1200,
    };
  }

  function normalizeAbhaAddressForEnv(abhaAddress) {
    const trimmed = String(abhaAddress || '').trim().toLowerCase();
    const { abhaAddressSuffix } = getConfig();
    if (!trimmed) return '';
    return trimmed.includes('@') ? trimmed : `${trimmed}@${abhaAddressSuffix}`;
  }

  function extractLocalAbhaHandle(abhaAddress) {
    const trimmed = String(abhaAddress || '').trim().toLowerCase();
    return trimmed.includes('@') ? trimmed.split('@')[0] : trimmed;
  }

  return {
    describe() {
      const { configured, environment, cmId, missing, urls, hipId, hiuId, bridgeUrl } = getConfig();
      return {
        configured,
        environment,
        cmId,
        mode: configured ? 'live' : 'unconfigured',
        missing: [...missing],
        abhaBaseUrl: urls.abhaBaseUrl,
        gatewayBaseUrl: urls.gatewayBaseUrl,
        sessionUrl: urls.sessionUrl,
        sessionActive: Boolean(tokenCache?.accessToken && tokenCache.expiresAt > Date.now()),
        certificateCached: Boolean(certificateCache?.key && certificateCache.expiresAt > Date.now()),
        m2m3Ready: {
          hipConfigured: Boolean(hipId),
          hiuConfigured: Boolean(hiuId),
          bridgeConfigured: Boolean(bridgeUrl),
        },
        note: configured
          ? `ABDM ${environment} API integration is active (CM-ID: ${cmId}). All requests go directly to ABDM.`
          : 'Set ABDM_CLIENT_ID and ABDM_CLIENT_SECRET on the backend server to connect to ABDM Sandbox/Production.',
      };
    },

    isConfigured() {
      return getConfig().configured;
    },

    getConfig,

    clearCaches() {
      tokenCache = null;
      certificateCache = null;
    },

    /** Tests live gateway session creation & public certificate retrieval against ABDM. */
    async testSessionConnection() {
      const accessToken = await getAccessToken({ force: true });
      const key = await getPublicKey({ force: true });
      const { environment, cmId, urls } = getConfig();
      return {
        ok: Boolean(accessToken && key),
        environment,
        cmId,
        sessionUrl: urls.sessionUrl,
        abhaBaseUrl: urls.abhaBaseUrl,
        tokenExpiresAt: tokenCache?.expiresAt ? new Date(tokenCache.expiresAt).toISOString() : null,
        hasRefreshToken: Boolean(tokenCache?.refreshToken),
        certificateAlgorithm: certificateCache?.algorithm || 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding',
      };
    },

    getAccessToken,
    gatewayRequest,
    abhaRequest,
    encrypt,

    /**
     * Searches an ABHA address via ABDM PHR API to check if it exists and what authMethods it supports.
     */
    async searchAbhaAddress({ abhaAddress }) {
      const normalized = normalizeAbhaAddressForEnv(abhaAddress);
      const payload = await abhaRequest('/v3/phr/web/login/abha/search', {
        method: 'POST',
        body: { abhaAddress: normalized },
      });
      return {
        abhaAddress: normalized,
        authMethods: Array.isArray(payload?.authMethods) ? payload.authMethods : [],
        status: payload?.status || null,
        raw: payload,
      };
    },

    /**
     * Initiates ABHA login OTP using supported ABDM V3 methods:
     * - 'abha-number' with otpSystem 'aadhaar' | 'abdm'
     * - 'abha-address' with otpSystem 'abdm' | 'aadhaar'
     * - 'mobile' with otpSystem 'abdm'
     * - 'aadhaar' with otpSystem 'aadhaar'
     */
    async requestLoginOtp({
      abhaNumber = null,
      abhaAddress = null,
      mobileNumber = null,
      aadhaarNumber = null,
      loginHint = null,
      otpSystem = null,
    }) {
      const resolvedHint =
        loginHint ||
        (abhaAddress ? 'abha-address' : mobileNumber ? 'mobile' : aadhaarNumber ? 'aadhaar' : 'abha-number');

      if (resolvedHint === 'abha-address') {
        const normalizedAddr = normalizeAbhaAddressForEnv(abhaAddress || abhaNumber);
        if (!normalizedAddr || normalizedAddr.length < 5) {
          throw new AbdmError('Please enter a valid ABHA address (e.g. name@sbx).', {
            status: 400,
            code: 'ABDM_INVALID_IDENTIFIER',
          });
        }
        const resolvedOtpSystem = otpSystem === 'aadhaar' ? 'aadhaar' : 'abdm';
        const scope =
          resolvedOtpSystem === 'aadhaar'
            ? ['abha-address-login', 'aadhaar-verify']
            : ['abha-address-login', 'mobile-verify'];
        const loginId = await encrypt(normalizedAddr);
        const payload = await abhaRequest('/v3/phr/web/login/abha/request/otp', {
          method: 'POST',
          body: {
            scope,
            loginHint: 'abha-address',
            loginId,
            otpSystem: resolvedOtpSystem,
          },
        });
        if (!payload?.txnId) {
          throw new AbdmError('ABDM did not return an OTP transaction id.', { code: 'ABDM_BAD_RESPONSE' });
        }
        return {
          txnId: String(payload.txnId),
          loginHint: 'abha-address',
          otpSystem: resolvedOtpSystem,
          identifier: normalizedAddr,
          message: payload.message || null,
          raw: payload,
        };
      }

      if (resolvedHint === 'mobile') {
        const cleanMobile = digits(mobileNumber);
        if (cleanMobile.length !== 10) {
          throw new AbdmError('Mobile number must be 10 digits.', { status: 400, code: 'ABDM_INVALID_MOBILE' });
        }
        const loginId = await encrypt(cleanMobile);
        const payload = await abhaRequest('/v3/profile/login/request/otp', {
          method: 'POST',
          body: {
            txnId: '',
            scope: ['abha-login', 'mobile-verify'],
            loginHint: 'mobile',
            loginId,
            otpSystem: 'abdm',
          },
        });
        if (!payload?.txnId) {
          throw new AbdmError('ABDM did not return an OTP transaction id.', { code: 'ABDM_BAD_RESPONSE' });
        }
        return {
          txnId: String(payload.txnId),
          loginHint: 'mobile',
          otpSystem: 'abdm',
          identifier: cleanMobile,
          message: payload.message || null,
          raw: payload,
        };
      }

      if (resolvedHint === 'aadhaar') {
        const vResult = validateAadhaar(aadhaarNumber);
        if (!vResult.valid) {
          throw new AbdmError(vResult.error || 'Invalid Aadhaar number.', {
            status: 400,
            code: 'ABDM_INVALID_AADHAAR',
          });
        }
        const loginId = await encrypt(vResult.clean);
        const payload = await abhaRequest('/v3/profile/login/request/otp', {
          method: 'POST',
          body: {
            txnId: '',
            scope: ['abha-login', 'aadhaar-verify'],
            loginHint: 'aadhaar',
            loginId,
            otpSystem: 'aadhaar',
          },
        });
        if (!payload?.txnId) {
          throw new AbdmError('ABDM did not return an OTP transaction id.', { code: 'ABDM_BAD_RESPONSE' });
        }
        return {
          txnId: String(payload.txnId),
          loginHint: 'aadhaar',
          otpSystem: 'aadhaar',
          identifier: vResult.clean,
          message: payload.message || null,
          raw: payload,
        };
      }

      // Default: 'abha-number'
      const formattedAbha = formatAbhaNumber(abhaNumber);
      if (!formattedAbha) {
        throw new AbdmError('Please enter a valid 14-digit ABHA number.', {
          status: 400,
          code: 'ABDM_INVALID_IDENTIFIER',
        });
      }
      const resolvedOtpSystem = otpSystem === 'abdm' ? 'abdm' : 'aadhaar';
      const scope =
        resolvedOtpSystem === 'abdm'
          ? ['abha-login', 'mobile-verify']
          : ['abha-login', 'aadhaar-verify'];
      const loginId = await encrypt(formattedAbha);
      const payload = await abhaRequest('/v3/profile/login/request/otp', {
        method: 'POST',
        body: {
          scope,
          loginHint: 'abha-number',
          loginId,
          otpSystem: resolvedOtpSystem,
        },
      });

      if (!payload?.txnId) {
        throw new AbdmError('ABDM did not return an OTP transaction id.', { code: 'ABDM_BAD_RESPONSE' });
      }
      return {
        txnId: String(payload.txnId),
        loginHint: 'abha-number',
        otpSystem: resolvedOtpSystem,
        identifier: formattedAbha,
        message: payload.message || null,
        raw: payload,
      };
    },

    /** Verifies an ABHA login OTP and returns the ABDM X-token + profile. */
    async verifyLoginOtp({ txnId, otp, loginHint = 'abha-number', otpSystem = 'aadhaar' }) {
      const otpValue = await encrypt(otp);

      if (loginHint === 'abha-address') {
        const scope =
          otpSystem === 'aadhaar'
            ? ['abha-address-login', 'aadhaar-verify']
            : ['abha-address-login', 'mobile-verify'];
        const payload = await abhaRequest('/v3/phr/web/login/abha/verify', {
          method: 'POST',
          body: {
            scope,
            authData: {
              authMethods: ['otp'],
              otp: { txnId, otpValue },
            },
          },
        });
        const tokens = extractAuthTokens(payload);
        let profile = extractProfile(payload);
        if (tokens.token) {
          try {
            const fullProfile = await this.getProfile({ token: tokens.token, isPhr: true });
            if (fullProfile) profile = { ...profile, ...fullProfile };
          } catch {
            // Keep profile from verify response if secondary profile fetch isn't supported for this token
          }
        }
        return {
          token: tokens.token,
          refreshToken: tokens.refreshToken,
          expiresIn: tokens.expiresIn,
          profile,
          raw: payload,
        };
      }

      const scope =
        otpSystem === 'abdm'
          ? ['abha-login', 'mobile-verify']
          : ['abha-login', 'aadhaar-verify'];

      const payload = await abhaRequest('/v3/profile/login/verify', {
        method: 'POST',
        body: {
          scope,
          authData: {
            authMethods: ['otp'],
            otp: { txnId, otpValue },
          },
        },
      });

      const tokens = extractAuthTokens(payload);
      let profile = extractProfile(payload);
      if (tokens.token) {
        try {
          const fullProfile = await this.getProfile({ token: tokens.token });
          if (fullProfile) {
            profile = {
              ...profile,
              ...fullProfile,
              abhaNumber: fullProfile.abhaNumber || profile?.abhaNumber || null,
              abhaAddress: fullProfile.abhaAddress || profile?.abhaAddress || null,
              name: fullProfile.name || profile?.name || null,
            };
          }
        } catch (err) {
          logAbdm('warn', 'post_login_profile_fetch_failed', { reason: err?.code || err?.message });
        }
      }

      return {
        token: tokens.token,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        profile,
        raw: payload,
      };
    },

    /** Resends an OTP for an ongoing transaction using official ABDM V3 endpoints with existing txnId. */
    async resendOtp({ txnId, purpose = 'enroll', loginHint = null, loginId = null, otpSystem = null }) {
      if (purpose === 'enroll') {
        const body = {
          txnId,
          scope: ['abha-enrol'],
          loginHint: loginHint || 'aadhaar',
          otpSystem: otpSystem || 'aadhaar',
          ...(loginId ? { loginId: await encrypt(loginId) } : {}),
        };
        const payload = await abhaRequest('/v3/enrollment/request/otp', { method: 'POST', body });
        return {
          txnId: String(payload?.txnId || txnId),
          message: payload?.message || 'OTP resend requested from ABDM.',
          raw: payload,
        };
      }

      if (loginHint === 'abha-address') {
        const resolvedSys = otpSystem === 'aadhaar' ? 'aadhaar' : 'abdm';
        const body = {
          txnId,
          scope: ['abha-address-login', resolvedSys === 'aadhaar' ? 'aadhaar-verify' : 'mobile-verify'],
          loginHint: 'abha-address',
          otpSystem: resolvedSys,
          ...(loginId ? { loginId: await encrypt(loginId) } : {}),
        };
        const payload = await abhaRequest('/v3/phr/web/login/abha/request/otp', { method: 'POST', body });
        return {
          txnId: String(payload?.txnId || txnId),
          message: payload?.message || 'OTP resend requested from ABDM.',
          raw: payload,
        };
      }

      const resolvedSys = otpSystem === 'abdm' ? 'abdm' : 'aadhaar';
      const body = {
        txnId,
        scope: ['abha-login', resolvedSys === 'abdm' ? 'mobile-verify' : 'aadhaar-verify'],
        loginHint: loginHint || 'abha-number',
        otpSystem: resolvedSys,
        ...(loginId ? { loginId: await encrypt(loginId) } : {}),
      };
      const payload = await abhaRequest('/v3/profile/login/request/otp', { method: 'POST', body });
      return {
        txnId: String(payload?.txnId || txnId),
        message: payload?.message || 'OTP resend requested from ABDM.',
        raw: payload,
      };
    },

    /** Sends an Aadhaar OTP for creating a new ABHA via UIDAI. */
    async requestEnrollmentOtp({ aadhaarNumber }) {
      const vResult = validateAadhaar(aadhaarNumber);
      if (!vResult.valid) {
        throw new AbdmError(vResult.error || 'Invalid Aadhaar number.', {
          status: 400,
          code: 'ABDM_INVALID_AADHAAR',
        });
      }

      const loginId = await encrypt(vResult.clean);
      const payload = await abhaRequest('/v3/enrollment/request/otp', {
        method: 'POST',
        body: {
          txnId: '',
          scope: ['abha-enrol'],
          loginHint: 'aadhaar',
          loginId,
          otpSystem: 'aadhaar',
        },
      });

      if (!payload?.txnId) {
        throw new AbdmError('ABDM did not return an enrollment transaction id.', { code: 'ABDM_BAD_RESPONSE' });
      }

      return {
        txnId: String(payload.txnId),
        message: payload.message || null,
        raw: payload,
      };
    },

    /** Creates (or returns) an ABHA after Aadhaar OTP verification, optionally registering a preferred ABHA address. */
    async verifyEnrollment({
      txnId,
      otp,
      mobile = null,
      preferredAbhaAddress = null,
      consentVersion = '1.4',
    }) {
      const otpValue = await encrypt(otp);
      const otpBlock = { txnId, otpValue };
      const cleanMobile = digits(mobile);
      if (cleanMobile.length === 10) {
        otpBlock.mobile = cleanMobile;
      }

      const body = {
        authData: {
          authMethods: ['otp'],
          otp: otpBlock,
        },
        consent: {
          code: 'abha-enrollment',
          version: consentVersion || '1.4',
        },
      };

      const payload = await abhaRequest('/v3/enrollment/enrol/byAadhaar', {
        method: 'POST',
        body,
      });

      const tokens = extractAuthTokens(payload);
      const profile = extractProfile(payload);
      const effectiveTxnId = String(payload?.txnId || txnId);

      // Register preferred ABHA address if requested and not already set to that handle
      if (preferredAbhaAddress && effectiveTxnId) {
        const localHandle = extractLocalAbhaHandle(preferredAbhaAddress);
        const existingLocal = extractLocalAbhaHandle(profile?.abhaAddress || '');
        if (localHandle && localHandle !== existingLocal) {
          try {
            const addrRes = await this.enrollAbhaAddress({
              txnId: effectiveTxnId,
              abhaAddress: localHandle,
              preferred: 1,
            });
            if (addrRes?.preferredAbhaAddress && profile) {
              profile.abhaAddress = addrRes.preferredAbhaAddress.includes('@')
                ? addrRes.preferredAbhaAddress
                : normalizeAbhaAddressForEnv(addrRes.preferredAbhaAddress);
            }
          } catch (err) {
            logAbdm('warn', 'enroll_abha_address_failed', {
              reason: err?.code || err?.message,
              upstreamCode: err?.upstreamCode,
            });
            // Do not fail the already-completed Aadhaar ABHA enrollment, but surface warning
            return {
              txnId: effectiveTxnId,
              token: tokens.token,
              refreshToken: tokens.refreshToken,
              expiresIn: tokens.expiresIn,
              profile,
              isNew: payload?.isNew ?? null,
              message: payload?.message || null,
              addressWarning: err?.message || 'ABHA was created, but setting the preferred ABHA address failed.',
              raw: payload,
            };
          }
        }
      }

      return {
        txnId: effectiveTxnId,
        token: tokens.token,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        profile,
        isNew: payload?.isNew ?? null,
        message: payload?.message || null,
        raw: payload,
      };
    },

    /** Registers a preferred ABHA address on an active enrollment txnId. */
    async enrollAbhaAddress({ txnId, abhaAddress, preferred = 1 }) {
      const localHandle = extractLocalAbhaHandle(abhaAddress);
      const payload = await abhaRequest('/v3/enrollment/enrol/abha-address', {
        method: 'POST',
        body: {
          txnId,
          abhaAddress: localHandle,
          preferred: preferred ? 1 : 0,
        },
      });
      return {
        txnId: String(payload?.txnId || txnId),
        healthIdNumber: formatAbhaNumber(payload?.healthIdNumber || payload?.abhaNumber) || null,
        preferredAbhaAddress: payload?.preferredAbhaAddress || normalizeAbhaAddressForEnv(localHandle),
        raw: payload,
      };
    },

    /** Returns suggested ABHA addresses for an ongoing enrollment transaction. */
    async getAbhaAddressSuggestions({ txnId }) {
      if (!txnId) {
        throw new AbdmError('An active ABDM enrollment transaction id is required to fetch ABHA address suggestions.', {
          status: 400,
          code: 'ABDM_TXN_REQUIRED',
        });
      }
      const payload = await abhaRequest('/v3/enrollment/enrol/suggestion', {
        method: 'GET',
        extraHeaders: {
          Transaction_Id: String(txnId),
        },
      });
      const rawList = payload?.abhaAddressList || payload?.suggestions || (Array.isArray(payload) ? payload : []);
      const suggestions = rawList.map((item) => normalizeAbhaAddressForEnv(item));
      return { suggestions, txnId: payload?.txnId || txnId };
    },

    /** Checks whether an ABHA address is available via official ABDM endpoint. */
    async checkAbhaAddressAvailability({ abhaAddress }) {
      const normalized = normalizeAbhaAddressForEnv(abhaAddress);
      const payload = await abhaRequest(
        `/v3/phr/app/enrollment/isExists?abhaAddress=${encodeURIComponent(normalized)}`,
        { method: 'GET' }
      );
      const exists = Boolean(
        payload === true ||
          payload?.status === true ||
          payload?.exists === true ||
          payload?.isExists === true
      );
      return {
        available: !exists,
        exists,
        abhaAddress: normalized,
        message: exists ? 'ABHA address is already taken.' : 'ABHA address is available.',
      };
    },

    /** Requests OTP for alternate communication mobile verification during enrollment. */
    async requestMobileOtp({ txnId, mobileNumber }) {
      const cleanMobile = digits(mobileNumber);
      if (cleanMobile.length !== 10) {
        throw new AbdmError('Mobile number must be 10 digits.', { status: 400, code: 'ABDM_INVALID_MOBILE' });
      }
      const loginId = await encrypt(cleanMobile);
      const payload = await abhaRequest('/v3/enrollment/request/otp', {
        method: 'POST',
        body: {
          txnId,
          scope: ['abha-enrol', 'mobile-verify'],
          loginHint: 'mobile',
          loginId,
          otpSystem: 'abdm',
        },
      });
      return {
        txnId: String(payload?.txnId || txnId),
        message: payload?.message || 'OTP sent to communication mobile.',
        raw: payload,
      };
    },

    /** Verifies OTP for alternate communication mobile using official /v3/enrollment/auth/byAbdm. */
    async verifyMobileOtp({ txnId, otp }) {
      const otpValue = await encrypt(otp);
      const payload = await abhaRequest('/v3/enrollment/auth/byAbdm', {
        method: 'POST',
        body: {
          txnId,
          scope: ['abha-enrol', 'mobile-verify'],
          authData: {
            authMethods: ['otp'],
            otp: { txnId, otpValue },
          },
        },
      });
      return {
        success: true,
        txnId: String(payload?.txnId || txnId),
        authResult: payload?.authResult || 'SUCCESS',
        message: payload?.message || 'Communication mobile verified with ABDM.',
        raw: payload,
      };
    },

    /** Retrieves official ABHA profile details using the user's X-Token. */
    async getProfile({ token, isPhr = false }) {
      if (!token) {
        throw new AbdmError('An ABDM user session (X-Token) is required to fetch ABHA profile.', {
          status: 401,
          code: 'ABDM_XTOKEN_REQUIRED',
        });
      }
      const endpoint = isPhr ? '/v3/phr/web/login/profile/abha/profile' : '/v3/profile/account';
      const payload = await abhaRequest(endpoint, {
        method: 'GET',
        extraHeaders: { 'X-Token': `Bearer ${token}` },
      });
      return extractProfile(payload) || payload;
    },

    /** Retrieves official ABHA Card (binary PNG or JSON/base64) using X-Token. */
    async getAbhaCard({ token, isPhr = false }) {
      if (!token) {
        throw new AbdmError('An ABDM user session (X-Token) is required to download your ABHA Card. Please verify with ABHA OTP.', {
          status: 401,
          code: 'ABDM_XTOKEN_REQUIRED',
        });
      }
      const endpoint = isPhr ? '/v3/phr/web/login/profile/abha/phr-card' : '/v3/profile/account/abha-card';
      const res = await abhaRequest(endpoint, {
        method: 'GET',
        extraHeaders: { 'X-Token': `Bearer ${token}` },
        expectBinary: true,
      });
      if (res?.kind === 'binary') {
        return { cardBase64: res.base64, mimeType: res.mimeType || 'image/png' };
      }
      return {
        cardBase64: res?.data || res?.card || null,
        mimeType: res?.mimeType || 'image/png',
      };
    },

    /** Retrieves official ABHA QR code for Scan & Share OPD counters using X-Token. */
    async getAbhaQrCode({ token }) {
      if (!token) {
        throw new AbdmError('An ABDM user session (X-Token) is required to fetch your ABHA QR code. Please verify with ABHA OTP.', {
          status: 401,
          code: 'ABDM_XTOKEN_REQUIRED',
        });
      }
      const res = await abhaRequest('/v3/profile/account/qrCode', {
        method: 'GET',
        extraHeaders: { 'X-Token': `Bearer ${token}` },
        expectBinary: true,
      });
      if (res?.kind === 'binary') {
        return { qrBase64: res.base64, mimeType: res.mimeType || 'image/png' };
      }
      return {
        qrBase64: res?.data || res?.qrCode || null,
        mimeType: res?.mimeType || 'image/png',
      };
    },
  };
}

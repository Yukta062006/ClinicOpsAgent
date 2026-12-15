import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createAbdmClient, AbdmError } from '../server-abdm.mjs';
import { initAbdmBridgeSchema, createAbdmBridge } from '../server-abdm-bridge.mjs';
import { generateVerhoeff } from '../verhoeff.mjs';
import crypto from 'crypto';
import Database from 'better-sqlite3';

// Construct a Verhoeff-valid 12-digit test number (starts with 2, not a real Aadhaar)
const TEST_AADHAAR_BASE = '23456789012';
const VALID_TEST_AADHAAR = `${TEST_AADHAAR_BASE}${generateVerhoeff(TEST_AADHAAR_BASE)}`;

describe('ABDM & ABHA V3 Genuine Integration Suite', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  function decryptWithTestPrivateKey(b64: string) {
    return crypto
      .privateDecrypt(
        {
          key: privateKey,
          padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: 'sha1',
        },
        Buffer.from(b64, 'base64')
      )
      .toString('utf8');
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Configuration & Credentials Checks', () => {
    it('accurately identifies unconfigured state when credentials are missing (no simulator fallback)', async () => {
      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: '', ABDM_CLIENT_SECRET: '' },
      });
      expect(client.isConfigured()).toBe(false);
      const desc = client.describe();
      expect(desc.configured).toBe(false);
      expect(desc.mode).toBe('unconfigured');
      expect(desc.missing).toContain('ABDM_CLIENT_ID');
      expect(desc.missing).toContain('ABDM_CLIENT_SECRET');
      expect(desc.environment).toBe('sandbox');

      await expect(client.requestLoginOtp({ abhaNumber: '91-4821-7290-3412' })).rejects.toMatchObject({
        code: 'ABDM_NOT_CONFIGURED',
        status: 503,
      });
    });

    it('uses official V3 gateway session URL and X-CM-ID for sandbox', () => {
      const client = createAbdmClient({
        env: {
          ABDM_CLIENT_ID: 'real_sbx_client_id',
          ABDM_CLIENT_SECRET: 'real_sbx_client_secret',
          ABDM_ENVIRONMENT: 'sandbox',
        },
      });
      expect(client.isConfigured()).toBe(true);
      const desc = client.describe();
      expect(desc.configured).toBe(true);
      expect(desc.mode).toBe('live');
      expect(desc.cmId).toBe('sbx');
      expect(desc.sessionUrl).toBe('https://dev.abdm.gov.in/api/hiecm/gateway/v3/sessions');
      expect(desc.abhaBaseUrl).toBe('https://abhasbx.abdm.gov.in/abha/api');
    });

    it('supports production environment routing with abdm CM-ID without leaking sandbox endpoints', () => {
      const client = createAbdmClient({
        env: {
          ABDM_CLIENT_ID: 'prod_client_id',
          ABDM_CLIENT_SECRET: 'prod_client_secret',
          ABDM_ENVIRONMENT: 'production',
        },
      });
      expect(client.isConfigured()).toBe(true);
      const desc = client.describe();
      expect(desc.environment).toBe('production');
      expect(desc.cmId).toBe('abdm');
      expect(desc.sessionUrl).toBe('https://apis.abdm.gov.in/api/hiecm/gateway/v3/sessions');
      expect(desc.abhaBaseUrl).toBe('https://abha.abdm.gov.in/abha/api');
    });
  });

  describe('Gateway Authentication, Token Expiry & Refresh Handling', () => {
    it('sends X-CM-ID, REQUEST-ID, TIMESTAMP and refreshes expired accessToken via refresh_token', async () => {
      const mockFetch = vi.fn()
        // Initial client_credentials session with short expiresIn (10s -> immediately inside 60s refresh margin)
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              accessToken: 'gw_access_1',
              expiresIn: 10,
              refreshToken: 'gw_refresh_1',
              refreshExpiresIn: 1800,
            }),
            { status: 200 }
          )
        )
        // Second call uses grantType: refresh_token
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              accessToken: 'gw_access_2',
              expiresIn: 1200,
              refreshToken: 'gw_refresh_2',
              refreshExpiresIn: 1800,
            }),
            { status: 200 }
          )
        );

      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec', ABDM_ENVIRONMENT: 'sandbox' },
        fetchImpl: mockFetch as any,
      });

      const tok1 = await client.getAccessToken();
      expect(tok1).toBe('gw_access_1');

      const tok2 = await client.getAccessToken();
      expect(tok2).toBe('gw_access_2');

      const [firstUrl, firstInit] = mockFetch.mock.calls[0];
      expect(firstUrl).toBe('https://dev.abdm.gov.in/api/hiecm/gateway/v3/sessions');
      expect(firstInit.headers['X-CM-ID']).toBe('sbx');
      expect(firstInit.headers['REQUEST-ID']).toBeTruthy();
      expect(firstInit.headers['TIMESTAMP']).toBeTruthy();
      expect(JSON.parse(firstInit.body).grantType).toBe('client_credentials');

      const [, secondInit] = mockFetch.mock.calls[1];
      expect(JSON.parse(secondInit.body)).toMatchObject({
        grantType: 'refresh_token',
        refreshToken: 'gw_refresh_1',
      });
    });

    it('retries once with fresh token when upstream returns 401', async () => {
      const mockFetch = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'tok_old', expiresIn: 1200 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Token expired' }), { status: 401 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'tok_new', expiresIn: 1200 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey, encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding' }), { status: 200 }));

      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec' },
        fetchImpl: mockFetch as any,
      });

      const encrypted = await client.encrypt('secret-otp');
      expect(decryptWithTestPrivateKey(encrypted)).toBe('secret-otp');
      expect(mockFetch).toHaveBeenCalledTimes(4);
    });
  });

  describe('ABDM V3 Core Login, Enrollment, Profile & Error Flows', () => {
    it('completes ABHA-number login with RSA-OAEP encryption, X-Token profile fetch, and binary card retrieval', async () => {
      const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const mockFetch = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'gw_tok', expiresIn: 1800 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey, encryptionAlgorithm: 'RSA/ECB/OAEPWithSHA-1AndMGF1Padding' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ txnId: 'txn-12345', message: 'OTP sent' }), { status: 200 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              token: 'x-token-abc',
              refreshToken: 'x-refresh-abc',
              expiresIn: 1200,
              accounts: [{ ABHANumber: '91-4821-7290-3412', preferredAbhaAddress: 'maya.patel@sbx', name: 'Maya Patel' }],
            }),
            { status: 200 }
          )
        )
        // Post-login /v3/profile/account fetch
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ABHANumber: '91-4821-7290-3412',
              preferredAbhaAddress: 'maya.patel@sbx',
              name: 'Maya Patel',
              gender: 'F',
              yearOfBirth: '1992',
              monthOfBirth: '06',
              dayOfBirth: '18',
              mobile: '9819283746',
            }),
            { status: 200 }
          )
        )
        // Binary PNG card response
        .mockResolvedValueOnce(
          new Response(fakePng, {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          })
        );

      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec' },
        fetchImpl: mockFetch as any,
      });

      const otpReq = await client.requestLoginOtp({ abhaNumber: '91-4821-7290-3412' });
      expect(otpReq.txnId).toBe('txn-12345');

      const loginPayload = JSON.parse(mockFetch.mock.calls[2][1].body);
      expect(decryptWithTestPrivateKey(loginPayload.loginId)).toBe('91-4821-7290-3412');

      const verified = await client.verifyLoginOtp({ txnId: 'txn-12345', otp: '654321' });
      expect(verified.token).toBe('x-token-abc');
      expect(verified.profile?.abhaNumber).toBe('91-4821-7290-3412');
      expect(verified.profile?.abhaAddress).toBe('maya.patel@sbx');
      expect(verified.profile?.dateOfBirth).toBe('1992-06-18');

      const card = await client.getAbhaCard({ token: verified.token! });
      expect(card.mimeType).toBe('image/png');
      expect(card.cardBase64).toBe(fakePng.toString('base64'));
    });

    it('supports ABHA address login via PHR endpoints', async () => {
      const mockFetch = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'gw_tok', expiresIn: 1800 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ txnId: 'phr-txn-1', message: 'OTP sent' }), { status: 200 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              token: 'phr-x-token',
              profile: { healthIdNumber: '91-1111-2222-3333', abhaAddress: 'maya@sbx', name: 'Maya Patel' },
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ healthIdNumber: '91-1111-2222-3333', abhaAddress: 'maya@sbx', name: 'Maya Patel' }), { status: 200 })
        );

      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec' },
        fetchImpl: mockFetch as any,
      });

      const req = await client.requestLoginOtp({ abhaAddress: 'maya@sbx', loginHint: 'abha-address', otpSystem: 'abdm' });
      expect(req.txnId).toBe('phr-txn-1');
      expect(mockFetch.mock.calls[2][0]).toContain('/v3/phr/web/login/abha/request/otp');

      const ver = await client.verifyLoginOtp({ txnId: 'phr-txn-1', otp: '445566', loginHint: 'abha-address', otpSystem: 'abdm' });
      expect(ver.profile?.abhaAddress).toBe('maya@sbx');
      expect(ver.profile?.abhaNumber).toBe('91-1111-2222-3333');
    });

    it('rejects incorrect ABHA identifier, invalid OTP, and expired OTP with mapped codes', async () => {
      const mockFetch = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'gw_tok', expiresIn: 1800 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey }), { status: 200 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { code: 'ABDM-1002', message: 'No ABHA found for the provided identifier' } }), { status: 404 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { code: 'ABDM-1041', message: 'Invalid OTP. 2 attempts remaining.' } }), { status: 400 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { code: 'ABDM-1042', message: 'OTP has expired. Please request a new one.' } }), { status: 400 })
        );

      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec' },
        fetchImpl: mockFetch as any,
      });

      await expect(client.requestLoginOtp({ abhaNumber: '91-0000-0000-0000' })).rejects.toMatchObject({
        code: 'ABDM_INVALID_IDENTIFIER',
        upstreamCode: 'ABDM-1002',
      });

      await expect(client.verifyLoginOtp({ txnId: 'txn-1', otp: '999999' })).rejects.toMatchObject({
        code: 'ABDM_INVALID_OTP',
        upstreamCode: 'ABDM-1041',
      });

      await expect(client.verifyLoginOtp({ txnId: 'txn-2', otp: '111111' })).rejects.toMatchObject({
        code: 'ABDM_OTP_EXPIRED',
        upstreamCode: 'ABDM-1042',
      });
    });

    it('raises ABDM_UNREACHABLE with 503 when ABDM server cannot be reached', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network timeout'));
      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec' },
        fetchImpl: mockFetch as any,
      });

      await expect(client.requestLoginOtp({ abhaNumber: '91-4821-7290-3412' })).rejects.toMatchObject({
        code: 'ABDM_UNREACHABLE',
        status: 503,
      });
    });

    it('rejects dummy 123456789012 Aadhaar and runs genuine Aadhaar enrollment + ABHA address registration', async () => {
      const mockFetch = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'gw_tok', expiresIn: 1800 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey }), { status: 200 }))
        // /v3/enrollment/request/otp
        .mockResolvedValueOnce(new Response(JSON.stringify({ txnId: 'enrol-txn-999', message: 'Aadhaar OTP sent' }), { status: 200 }))
        // /v3/enrollment/enrol/suggestion
        .mockResolvedValueOnce(new Response(JSON.stringify({ txnId: 'enrol-txn-999', abhaAddressList: ['asha.k', 'asha99'] }), { status: 200 }))
        // /v3/phr/app/enrollment/isExists
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: false }), { status: 200 }))
        // /v3/enrollment/enrol/byAadhaar
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              txnId: 'enrol-txn-999',
              isNew: true,
              tokens: { token: 'new-x-tok', expiresIn: 1200 },
              ABHAProfile: {
                ABHANumber: '91-9999-8888-7777',
                firstName: 'Asha',
                lastName: 'Kulkarni',
                gender: 'F',
                dob: '1995-03-10',
              },
            }),
            { status: 200 }
          )
        )
        // /v3/enrollment/enrol/abha-address
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              txnId: 'enrol-txn-999',
              healthIdNumber: '91-9999-8888-7777',
              preferredAbhaAddress: 'asha.kulkarni@sbx',
            }),
            { status: 200 }
          )
        );

      const client = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec' },
        fetchImpl: mockFetch as any,
      });

      // Dummy Aadhaar must be rejected by Verhoeff check
      await expect(client.requestEnrollmentOtp({ aadhaarNumber: '123456789012' })).rejects.toMatchObject({
        code: 'ABDM_INVALID_AADHAAR',
      });

      const enrolReq = await client.requestEnrollmentOtp({ aadhaarNumber: VALID_TEST_AADHAAR });
      expect(enrolReq.txnId).toBe('enrol-txn-999');

      const suggestions = await client.getAbhaAddressSuggestions({ txnId: enrolReq.txnId });
      expect(suggestions.suggestions).toEqual(['asha.k@sbx', 'asha99@sbx']);
      expect(mockFetch.mock.calls[3][1].headers.Transaction_Id).toBe('enrol-txn-999');

      const avail = await client.checkAbhaAddressAvailability({ abhaAddress: 'asha.kulkarni@sbx' });
      expect(avail.available).toBe(true);

      const enrolResult = await client.verifyEnrollment({
        txnId: enrolReq.txnId,
        otp: '654321',
        preferredAbhaAddress: 'asha.kulkarni@sbx',
      });
      expect(enrolResult.isNew).toBe(true);
      expect(enrolResult.token).toBe('new-x-tok');
      expect(enrolResult.profile?.abhaNumber).toBe('91-9999-8888-7777');
      expect(enrolResult.profile?.abhaAddress).toBe('asha.kulkarni@sbx');
    });
  });

  describe('M2 & M3 Bridge & Secure Callback Persistence', () => {
    it('enforces callback secret when configured, matches patients on M2 discover, and persists M3 consent notifications', async () => {
      const memDb = new Database(':memory:');
      memDb.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT);
        CREATE TABLE patients (id TEXT PRIMARY KEY, user_id TEXT, abha_id TEXT, abha_address TEXT);
      `);
      memDb.prepare('INSERT INTO users (id, name) VALUES (?, ?)').run('u-1', 'Asha Kulkarni');
      memDb.prepare('INSERT INTO patients (id, user_id, abha_id, abha_address) VALUES (?, ?, ?, ?)').run(
        'p-1',
        'u-1',
        '91-9999-8888-7777',
        'asha.kulkarni@sbx'
      );
      initAbdmBridgeSchema(memDb);

      const abdmClient = createAbdmClient({
        env: { ABDM_CLIENT_ID: 'cid', ABDM_CLIENT_SECRET: 'csec', ABDM_HIP_ID: 'HIP-01', ABDM_HIU_ID: 'HIU-01' },
      });
      const bridge = createAbdmBridge({
        abdm: abdmClient,
        db: memDb,
        env: { NODE_ENV: 'test', ABDM_CALLBACK_SECRET: 'super-secret-callback-key' },
      });

      const routes: Record<string, { method: string; handler: any }> = {};
      const mockApp = {
        get: (path: string, ...handlers: any[]) => {
          routes[`GET ${path}`] = { method: 'GET', handler: handlers[handlers.length - 1] };
        },
        post: (path: string, ...handlers: any[]) => {
          routes[`POST ${path}`] = { method: 'POST', handler: handlers[handlers.length - 1] };
        },
      };
      bridge.registerRoutes(mockApp as any, {
        authenticateToken: (_req: any, _res: any, next: any) => next(),
        requireRole: () => (_req: any, _res: any, next: any) => next(),
      });

      function makeRes() {
        const res: any = {
          statusCode: 200,
          body: null,
          status(code: number) {
            this.statusCode = code;
            return this;
          },
          json(payload: any) {
            this.body = payload;
            return this;
          },
        };
        return res;
      }

      // 1. Bridge status check
      const statusRes = makeRes();
      routes['GET /api/abdm/bridge/status'].handler({ headers: {} }, statusRes);
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.body.data.m1.ready).toBe(true);
      expect(statusRes.body.data.m2.ready).toBe(true);
      expect(statusRes.body.data.m3.ready).toBe(true);
      expect(statusRes.body.data.callbackSecretConfigured).toBe(true);

      // 2. Rejects unauthorized callback when secret is missing
      const unauthRes = makeRes();
      await routes['POST /api/abdm/v3/hip/patient/care-context/discover'].handler(
        { headers: {}, body: { patient: { id: 'asha.kulkarni@sbx' } } },
        unauthRes
      );
      expect(unauthRes.statusCode).toBe(401);

      // 3. M2 HIP patient discovery matches ABHA address
      const discoverRes = makeRes();
      await routes['POST /api/abdm/v3/hip/patient/care-context/discover'].handler(
        {
          headers: { 'x-abdm-callback-secret': 'super-secret-callback-key', 'request-id': 'req-m2-1' },
          body: { patient: { id: 'asha.kulkarni@sbx' } },
        },
        discoverRes
      );
      expect(discoverRes.statusCode).toBe(202);
      expect(discoverRes.body.matched).toBe(true);
      expect(discoverRes.body.patientReference).toBe('u-1');

      // 4. M3 HIU consent notification persists artifact and callback event
      const consentRes = makeRes();
      await routes['POST /api/abdm/v3/hiu/consent/notify'].handler(
        {
          headers: { 'x-abdm-callback-secret': 'super-secret-callback-key', 'request-id': 'req-m3-1' },
          body: {
            notification: {
              consentRequestId: 'cr-100',
              status: 'GRANTED',
              consentArtefacts: [{ id: 'ca-100' }],
            },
          },
        },
        consentRes
      );
      expect(consentRes.statusCode).toBe(202);
      expect(consentRes.body.requestId).toBe('req-m3-1');

      const savedEvents = memDb.prepare('SELECT * FROM abdm_callback_events').all();
      expect(savedEvents).toHaveLength(2);
      const savedArtifacts = memDb.prepare('SELECT * FROM abdm_consent_artifacts').all() as any[];
      expect(savedArtifacts).toHaveLength(1);
      expect(savedArtifacts[0].consent_artifact_id).toBe('ca-100');
      expect(savedArtifacts[0].status).toBe('GRANTED');
      memDb.close();
    });
  });
});

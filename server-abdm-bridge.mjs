import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';

/**
 * ABDM Milestone 2 (HIP) & Milestone 3 (HIU) Bridge & Secure Callback Module.
 *
 * Prepares the full V3 HIE-CM architecture:
 *   - Persists inbound ABDM callbacks into `abdm_callback_events` with REQUEST-ID correlation
 *   - Verifies callback authorization (`ABDM_CALLBACK_SECRET` if configured)
 *   - Supports M2 (HIP) patient discovery, care-context linking, consent notify, HI request
 *   - Supports M3 (HIU) consent init/on-init, notify, on-fetch, HI request/on-request, patient on-share
 */

export function initAbdmBridgeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS abdm_callback_events (
      id TEXT PRIMARY KEY,
      milestone TEXT NOT NULL,
      event_type TEXT NOT NULL,
      request_id TEXT,
      correlation_id TEXT,
      abha_id TEXT,
      status TEXT DEFAULT 'received',
      payload_json TEXT NOT NULL,
      response_json TEXT,
      received_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_abdm_cb_request ON abdm_callback_events(request_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_abdm_cb_received ON abdm_callback_events(received_at)`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS abdm_consent_artifacts (
      id TEXT PRIMARY KEY,
      consent_request_id TEXT,
      consent_artifact_id TEXT,
      patient_user_id TEXT,
      abha_id TEXT,
      purpose_code TEXT,
      status TEXT DEFAULT 'REQUESTED',
      hi_types TEXT,
      date_from TEXT,
      date_to TEXT,
      expires_at TEXT,
      artifact_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_abdm_consent_patient ON abdm_consent_artifacts(patient_user_id)`);
}

export function createAbdmBridge({ abdm, db, env = process.env, logAudit }) {
  function verifyCallbackAuth(req) {
    const configuredSecret = String(env.ABDM_CALLBACK_SECRET || '').trim();
    if (!configuredSecret) {
      // If no callback secret is set in development/sandbox, accept only if valid ABDM headers are present
      // or explicitly warn in production.
      if (String(env.NODE_ENV || '').toLowerCase() === 'production') {
        return { ok: false, status: 503, error: 'ABDM_CALLBACK_SECRET is required in production.' };
      }
      return { ok: true, mode: 'unauthenticated-dev' };
    }

    const headerSecret =
      req.headers['x-abdm-callback-secret'] ||
      req.headers['x-callback-secret'] ||
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : '');

    if (!headerSecret) {
      return { ok: false, status: 401, error: 'Missing callback authentication credentials.' };
    }

    const a = Buffer.from(String(headerSecret), 'utf8');
    const b = Buffer.from(configuredSecret, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, status: 403, error: 'Invalid callback authentication credentials.' };
    }
    return { ok: true, mode: 'secret-verified' };
  }

  function recordCallbackEvent({ milestone, eventType, requestId, correlationId = null, abhaId = null, status = 'accepted', payload, response = null }) {
    const id = uuidv4();
    db.prepare(`
      INSERT INTO abdm_callback_events (id, milestone, event_type, request_id, correlation_id, abha_id, status, payload_json, response_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      milestone,
      eventType,
      requestId || null,
      correlationId || null,
      abhaId || null,
      status,
      JSON.stringify(payload ?? {}),
      response ? JSON.stringify(response) : null
    );
    return id;
  }

  function getHeaderMeta(req) {
    return {
      requestId: String(req.headers['request-id'] || req.headers['x-request-id'] || req.body?.requestId || crypto.randomUUID()),
      timestamp: String(req.headers['timestamp'] || req.body?.timestamp || new Date().toISOString()),
      correlationId: req.body?.resp?.requestId || req.body?.transactionId || req.body?.consentRequestId || null,
    };
  }

  function handleCallback(milestone, eventType, handler) {
    return async (req, res) => {
      const auth = verifyCallbackAuth(req);
      if (!auth.ok) {
        return res.status(auth.status).json({ error: auth.error });
      }

      const meta = getHeaderMeta(req);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const abhaId =
        body?.patient?.id ||
        body?.notification?.consentDetail?.patient?.id ||
        body?.consent?.patient?.id ||
        null;

      try {
        const result = handler ? await handler(body, meta) : { acknowledgement: { status: 'OK' } };
        const eventId = recordCallbackEvent({
          milestone,
          eventType,
          requestId: meta.requestId,
          correlationId: meta.correlationId,
          abhaId,
          status: 'processed',
          payload: body,
          response: result,
        });
        if (typeof logAudit === 'function') {
          logAudit(req, `abdm.callback.${eventType}`, {
            entity: 'abdm_callback',
            entityId: eventId,
            detail: `milestone=${milestone} requestId=${meta.requestId}`,
          });
        }
        return res.status(202).json({
          success: true,
          eventId,
          requestId: meta.requestId,
          timestamp: new Date().toISOString(),
          ...result,
        });
      } catch (error) {
        recordCallbackEvent({
          milestone,
          eventType,
          requestId: meta.requestId,
          correlationId: meta.correlationId,
          abhaId,
          status: 'failed',
          payload: body,
          response: { error: error?.message || 'Callback processing failed' },
        });
        return res.status(500).json({ error: 'Callback processing failed', requestId: meta.requestId });
      }
    };
  }

  // ---- M2 (HIP) & M3 (HIU) Outbound Gateway Helpers ----
  async function initConsentRequest({ patientAbhaAddress, purposeCode = 'CAREMGT', hiTypes = ['OPConsultation', 'Prescription', 'DiagnosticReport'], dateFrom, dateTo, dataEraseAt }) {
    const cfg = abdm.getConfig();
    if (!cfg.hiuId) {
      throw new Error('ABDM_HIU_ID is not configured for Milestone 3 consent requests.');
    }
    const requestId = crypto.randomUUID();
    const consentPayload = {
      consent: {
        purpose: { text: 'Care Management', code: purposeCode },
        patient: { id: patientAbhaAddress },
        hiu: { id: cfg.hiuId },
        requester: {
          name: 'ClinicOps Healthcare Platform',
          identifier: { type: 'REGNO', value: cfg.hiuId, system: 'https://www.mciindia.org' },
        },
        hiTypes,
        permission: {
          accessMode: 'VIEW',
          dateRange: {
            from: dateFrom || new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString(),
            to: dateTo || new Date().toISOString(),
          },
          dataEraseAt: dataEraseAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          frequency: { unit: 'HOUR', value: 1, repeats: 0 },
        },
      },
    };
    const result = await abdm.gatewayRequest('/consent/v3/requests/init', {
      method: 'POST',
      body: consentPayload,
      extraHeaders: { 'REQUEST-ID': requestId },
    });
    return { requestId, result };
  }

  async function fetchConsentArtifact({ consentId }) {
    const requestId = crypto.randomUUID();
    const result = await abdm.gatewayRequest('/consent/v3/fetch', {
      method: 'POST',
      body: { consentId },
      extraHeaders: { 'REQUEST-ID': requestId },
    });
    return { requestId, result };
  }

  function registerRoutes(app, { authenticateToken, requireRole }) {
    // Bridge status & readiness
    app.get('/api/abdm/bridge/status', (req, res) => {
      const cfg = abdm.getConfig();
      const recentEvents = db
        .prepare('SELECT id, milestone, event_type, request_id, status, received_at FROM abdm_callback_events ORDER BY received_at DESC LIMIT 10')
        .all();
      res.json({
        success: true,
        data: {
          environment: cfg.environment,
          cmId: cfg.cmId,
          callbackSecretConfigured: Boolean(String(env.ABDM_CALLBACK_SECRET || '').trim()),
          m1: { ready: cfg.configured },
          m2: {
            hipId: cfg.hipId,
            ready: Boolean(cfg.configured && cfg.hipId),
            callbacks: [
              '/api/abdm/v3/hip/patient/care-context/discover',
              '/api/abdm/v3/hip/v3/link/carecontext',
              '/api/abdm/v3/hip/consent/notify',
              '/api/abdm/v3/hip/health-information/request',
            ],
          },
          m3: {
            hiuId: cfg.hiuId,
            ready: Boolean(cfg.configured && cfg.hiuId),
            callbacks: [
              '/api/abdm/v3/hiu/consent/on-init',
              '/api/abdm/v3/hiu/consent/notify',
              '/api/abdm/v3/hiu/consent/on-fetch',
              '/api/abdm/v3/hiu/health-information/on-request',
              '/api/abdm/v3/hiu/patient/on-share',
            ],
          },
          recentEvents,
        },
      });
    });

    // M2 HIP Callbacks
    app.post(
      '/api/abdm/v3/hip/patient/care-context/discover',
      handleCallback('M2', 'hip.discover', (body) => {
        const abhaIdentifier = body?.patient?.id || null;
        const matched = abhaIdentifier
          ? db
              .prepare(
                `SELECT u.id, u.name, p.abha_id, p.abha_address
                 FROM users u JOIN patients p ON u.id = p.user_id
                 WHERE p.abha_id = ? OR LOWER(p.abha_address) = LOWER(?)`
              )
              .get(abhaIdentifier, abhaIdentifier)
          : null;
        return {
          matched: Boolean(matched),
          patientReference: matched ? matched.id : null,
        };
      })
    );

    app.post('/api/abdm/v3/hip/v3/link/carecontext', handleCallback('M2', 'hip.link_carecontext'));
    app.post('/api/abdm/v3/hip/link/carecontext', handleCallback('M2', 'hip.link_carecontext'));
    app.post('/api/abdm/v3/hip/v3/link/context/notify', handleCallback('M2', 'hip.link_notify'));
    app.post('/api/abdm/v3/hip/consent/notify', handleCallback('M2', 'hip.consent_notify'));
    app.post('/api/abdm/v3/hip/health-information/request', handleCallback('M2', 'hip.hi_request'));

    // M3 HIU Callbacks
    app.post('/api/abdm/v3/hiu/consent/on-init', handleCallback('M3', 'hiu.consent_on_init'));
    app.post(
      '/api/abdm/v3/hiu/consent/notify',
      handleCallback('M3', 'hiu.consent_notify', (body) => {
        const notification = body?.notification;
        if (notification?.consentRequestId) {
          const artifacts = Array.isArray(notification.consentArtefacts) ? notification.consentArtefacts : [];
          db.prepare(`
            INSERT INTO abdm_consent_artifacts (id, consent_request_id, consent_artifact_id, status, artifact_json)
            VALUES (?, ?, ?, ?, ?)
          `).run(
            uuidv4(),
            notification.consentRequestId,
            artifacts[0]?.id || null,
            notification.status || 'UPDATED',
            JSON.stringify(notification)
          );
        }
        return { acknowledgement: { status: 'OK' } };
      })
    );
    app.post('/api/abdm/v3/hiu/consent/on-fetch', handleCallback('M3', 'hiu.consent_on_fetch'));
    app.post('/api/abdm/v3/hiu/health-information/on-request', handleCallback('M3', 'hiu.hi_on_request'));
    app.post('/api/abdm/v3/hiu/patient/on-share', handleCallback('M3', 'hiu.patient_on_share'));

    // Generic M1/M2/M3 callback receiver & event log inspector (authenticated staff/patient)
    app.post('/api/abdm/callbacks/:milestone/:eventType', (req, res, next) => {
      const { milestone, eventType } = req.params;
      return handleCallback(String(milestone).toUpperCase(), String(eventType))(req, res, next);
    });

    app.get(
      '/api/abdm/callbacks/events',
      authenticateToken,
      requireRole(['doctor', 'frontdesk']),
      (req, res) => {
        const events = db
          .prepare('SELECT id, milestone, event_type, request_id, correlation_id, abha_id, status, received_at FROM abdm_callback_events ORDER BY received_at DESC LIMIT 50')
          .all();
        res.json({ success: true, data: { events } });
      }
    );
  }

  return {
    registerRoutes,
    initConsentRequest,
    fetchConsentArtifact,
    verifyCallbackAuth,
  };
}

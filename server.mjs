import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';
import { fileURLToPath } from 'url';
import { createAbdmClient, AbdmError, formatAbhaNumber } from './server-abdm.mjs';
import { initAbdmBridgeSchema, createAbdmBridge } from './server-abdm-bridge.mjs';
import { validateAadhaar } from './verhoeff.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Optional .env and .env.local support outside test runs (Node 20.12+).
if (!process.env.VITEST && process.env.NODE_ENV !== 'test') {
  try {
    process.loadEnvFile?.(path.resolve(__dirname, '.env.local'));
  } catch { }
  try {
    process.loadEnvFile?.(path.resolve(__dirname, '.env'));
  } catch { }
  try {
    process.loadEnvFile?.();
  } catch {
    // No .env file present.
  }
}

const app = express();

// ============ CONFIGURATION ============
const PORT = Number(process.env.PORT) || 3001;
const NODE_ENV = process.env.NODE_ENV || 'development';
const isProduction = NODE_ENV === 'production';
const DB_FILE = process.env.DB_FILE || './clinicops.db';
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const PASSWORD_MIN_LENGTH = 8;

// OmniVoice TTS backend management
const OMNIVOICE_PORT = 8000;
const OMNIVOICE_URL = process.env.OMNIVOICE_TTS_URL || `http://localhost:${OMNIVOICE_PORT}`;
let omnivoiceProcess = null;

function startOmniVoiceBackend() {
  if (omnivoiceProcess) {
    console.log('[OmniVoice] Backend already running');
    return;
  }
  
  const backendPath = path.resolve(__dirname, 'backend');
  const venvPython = path.resolve(__dirname, 'venv', 'Scripts', 'python.exe');
  const mainPy = path.resolve(backendPath, 'main.py');
  
  if (!fs.existsSync(mainPy)) {
    console.warn('[OmniVoice] backend/main.py not found, skipping auto-start');
    return;
  }
  
  if (!fs.existsSync(venvPython)) {
    console.warn('[OmniVoice] venv python not found at', venvPython);
    return;
  }
  
  console.log('[OmniVoice] Starting backend on port', OMNIVOICE_PORT);
  
  omnivoiceProcess = spawn(venvPython, ['-m', 'uvicorn', 'main:app', '--host', '0.0.0.0', '--port', String(OMNIVOICE_PORT)], {
    cwd: backendPath,
    env: { ...process.env, PORT: String(OMNIVOICE_PORT) },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  
  omnivoiceProcess.stdout.on('data', (data) => {
    console.log(`[OmniVoice] ${data.toString().trim()}`);
  });
  
  omnivoiceProcess.stderr.on('data', (data) => {
    console.error(`[OmniVoice] ERROR: ${data.toString().trim()}`);
  });
  
  omnivoiceProcess.on('close', (code) => {
    console.log(`[OmniVoice] Backend process exited with code ${code}`);
    omnivoiceProcess = null;
  });
  
  omnivoiceProcess.on('error', (err) => {
    console.error('[OmniVoice] Failed to start backend:', err.message);
    omnivoiceProcess = null;
  });
}

function stopOmniVoiceBackend() {
  if (omnivoiceProcess) {
    console.log('[OmniVoice] Stopping backend...');
    omnivoiceProcess.kill('SIGTERM');
    omnivoiceProcess = null;
  }
}

// Auto-start OmniVoice backend on startup (dev mode only, optional)
if (!process.env.VITEST && NODE_ENV !== 'production' && process.env.OMNIVOICE_AUTO_START !== 'false') {
  setTimeout(startOmniVoiceBackend, 1000); // Delay to allow Express to start first
}

/**
 * Secrets are read from the environment first. Outside production a local,
 * git-ignored key file is generated so sessions survive restarts without a
 * hardcoded secret in source control.
 */
function resolveSecret(envVar, fileName, label) {
  const fromEnv = process.env[envVar];
  if (fromEnv && fromEnv.trim().length >= 32) return fromEnv.trim();
  if (fromEnv && fromEnv.trim().length > 0) {
    throw new Error(`${envVar} must be at least 32 characters`);
  }

  // On Render, check for a local secret file that might have been generated
  const secretPath = path.resolve(process.cwd(), fileName);
  try {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // fall through to generation
  }

  // If we're in production and no secret is found, check if we should generate
  // a local file. This allows Render deployments to work without manually
  // setting secrets (they'll be regenerated on each deploy - acceptable for testing).
  if (isProduction) {
    const generated = crypto.randomBytes(48).toString('hex');
    try {
      fs.writeFileSync(secretPath, generated, { mode: 0o600 });
      console.warn(`[clinicops] generated a local ${label} and stored it in ${fileName} for this deployment.`);
      return generated;
    } catch (e) {
      throw new Error(`${envVar} must be provided in production. Set it as an environment variable or ensure write permissions.`);
    }
  }

  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  console.warn(`[clinicops] generated a local ${label} and stored it in ${fileName} (git-ignored). Set ${envVar} to override.`);
  return generated;
}

const JWT_SECRET = resolveSecret('JWT_SECRET', '.jwt-secret', 'JWT signing key');
const PII_KEY = crypto
  .createHash('sha256')
  .update(resolveSecret('PII_ENCRYPTION_KEY', '.pii-key', 'PII encryption key'))
  .digest();

const RESET_DELIVERY = process.env.SMTP_HOST ? 'smtp' : process.env.SMS_PROVIDER ? 'sms' : 'console';

// Live ABDM/ABHA client. It reports itself as unconfigured when credentials
// are absent and every ABHA route then fails with 503 instead of simulating a
// successful verification.
const abdm = createAbdmClient({ env: process.env });
const ABHA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ABHA_MAX_OTP_ATTEMPTS = 5;
const ABHA_PROOF_TTL = '10m';
const ABHA_PROOF_AUDIENCE = 'abha-registration';


const ALLOWED_ORIGINS = (
  process.env.CORS_ORIGINS ||
  'https://clinic-ops-agent.vercel.app,http://localhost:5173,http://localhost:4173,http://127.0.0.1:5173'
)
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

// Middleware
app.disable('x-powered-by');
app.use(
  cors({
    origin(origin, callback) {
      const normalizedOrigin = origin ? origin.replace(/\/+$/, '') : '';
      if (
        !origin ||
        ALLOWED_ORIGINS.includes(normalizedOrigin) ||
        (!process.env.CORS_ORIGINS && process.env.NODE_ENV !== 'production' && LOCAL_DEV_ORIGIN_RE.test(normalizedOrigin))
      ) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
  })
);
app.use(express.json({ limit: '256kb' }));

// Database setup. Statement text is only traced with DB_DEBUG=1 and bound
// parameters are never logged, so patient identifiers cannot leak into logs.
const db = new Database(
  DB_FILE,
  process.env.DB_DEBUG === '1' ? { verbose: (sql) => console.log('[sql]', sql) } : {}
);
db.pragma('busy_timeout = 5000');

// ============ ERROR + VALIDATION HELPERS ============
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function handleError(res, error, context) {
  if (error instanceof ApiError) {
    return res.status(error.status).json({ error: error.message });
  }
  const reference = crypto.randomBytes(4).toString('hex');
  console.error(`[clinicops] ${context} failed (reference ${reference}):`, error);
  return res.status(500).json({
    error: 'Something went wrong while processing this request. Please try again.',
    reference,
  });
}

function requireString(value, field, { max = 200 } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiError(400, `${field} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new ApiError(400, `${field} must be ${max} characters or fewer`);
  }
  return trimmed;
}

function optionalString(value, field, { max = 500 } = {}) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new ApiError(400, `${field} must be text`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new ApiError(400, `${field} must be ${max} characters or fewer`);
  }
  return trimmed;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function requireEmail(value, field = 'Email') {
  const email = requireString(value, field, { max: 160 }).toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    throw new ApiError(400, `${field} must be a valid email address`);
  }
  return email;
}

function requirePassword(value) {
  if (typeof value !== 'string' || value.length < PASSWORD_MIN_LENGTH) {
    throw new ApiError(400, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
  if (value.length > 128) {
    throw new ApiError(400, 'Password must be 128 characters or fewer');
  }
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) {
    throw new ApiError(400, 'Password must contain at least one letter and one number');
  }
  return value;
}

function requireInteger(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new ApiError(400, `${field} must be a whole number between ${min} and ${max}`);
  }
  return parsed;
}

function requireOneOf(value, allowed, field) {
  const chosen = requireString(value, field, { max: 60 });
  if (!allowed.includes(chosen)) {
    throw new ApiError(400, `${field} must be one of: ${allowed.join(', ')}`);
  }
  return chosen;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;

function requireDate(value, field = 'Date') {
  const date = requireString(value, field, { max: 20 });
  if (!DATE_PATTERN.test(date) || Number.isNaN(Date.parse(date))) {
    throw new ApiError(400, `${field} must use the YYYY-MM-DD format`);
  }
  return date;
}

function requireTime(value, field = 'Time') {
  const time = requireString(value, field, { max: 10 });
  if (!TIME_PATTERN.test(time)) {
    throw new ApiError(400, `${field} must use the HH:MM format`);
  }
  const [hh, mm] = time.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    throw new ApiError(400, `${field} must be a valid 24-hour HH:MM time`);
  }
  return time;
}

const CANONICAL_APPOINTMENT_STATUSES = ['scheduled', 'confirmed', 'checked-in', 'in-progress', 'completed', 'cancelled'];

function normalizeAppointmentStatus(value, field = 'Status') {
  const raw = requireString(value, field, { max: 40 }).toLowerCase().replace(/\s+/g, '-');
  const aliasMap = {
    expected: 'scheduled',
    arrived: 'checked-in',
    'checked_in': 'checked-in',
    'in_progress': 'in-progress',
  };
  const normalized = aliasMap[raw] || raw;
  if (!CANONICAL_APPOINTMENT_STATUSES.includes(normalized)) {
    throw new ApiError(400, `${field} must be one of: ${CANONICAL_APPOINTMENT_STATUSES.join(', ')}`);
  }
  return normalized;
}

const CANONICAL_TRIAGE_LEVELS = ['routine', 'priority', 'urgent', 'emergency'];
const OPD_TIME_SLOTS = [
  '09:00', '09:30', '09:45', '10:00', '10:30', '11:00', '11:30',
  '14:00', '14:30', '15:30', '16:00', '17:30', '18:00',
];
const SERVER_EMERGENCY_KEYWORDS = [
  'chest pain', 'chest pressure', 'heart attack', 'shortness of breath',
  'difficulty breathing', 'trouble breathing', 'cannot breathe',
  'unconscious', 'fainted', 'seizure', 'stroke', 'slurred speech',
  'facial droop', 'sudden weakness', 'uncontrolled bleeding',
  'heavy bleeding', 'anaphylaxis', 'severe trauma',
];
const SERVER_URGENT_KEYWORDS = [
  'high fever', '102', '103', '104', 'severe pain', 'acute pain',
  'persistent vomiting', 'dehydration', 'fracture', 'asthma flare', 'wheezing',
];

function normalizeTriageLevel(value) {
  if (!value) return null;
  const raw = String(value).trim().toLowerCase();
  if (!CANONICAL_TRIAGE_LEVELS.includes(raw)) {
    throw new ApiError(400, `Triage level must be one of: ${CANONICAL_TRIAGE_LEVELS.join(', ')}`);
  }
  return raw;
}

function evaluateServerTriage({ requestedLevel, reason, symptoms, medicalHistory, symptomDuration }) {
  const combined = [reason || '', symptoms || '', medicalHistory || ''].join(' ').toLowerCase();
  const hasEmergencyFlag = SERVER_EMERGENCY_KEYWORDS.some((kw) => combined.includes(kw));
  if (requestedLevel === 'emergency' || hasEmergencyFlag) {
    return { level: 'emergency', isEmergency: true };
  }
  const hasUrgentFlag = SERVER_URGENT_KEYWORDS.some((kw) => combined.includes(kw));
  if (requestedLevel === 'urgent' || hasUrgentFlag) {
    return { level: 'urgent', isEmergency: false };
  }
  if (
    requestedLevel === 'priority' ||
    (symptomDuration && (String(symptomDuration).includes('4–7') || String(symptomDuration).includes('Sudden')))
  ) {
    return { level: 'priority', isEmergency: false };
  }
  return { level: requestedLevel || 'routine', isEmergency: false };
}

function formatTime12hServer(time24) {
  const [hhStr, mmStr] = String(time24 || '09:00').split(':');
  const hh = parseInt(hhStr, 10);
  if (Number.isNaN(hh)) return String(time24);
  const period = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${String(h12).padStart(2, '0')}:${mmStr || '00'} ${period}`;
}

const ABHA_NUMBER_PATTERN = /^\d{2}-\d{4}-\d{4}-\d{4}$/;
const ABHA_ADDRESS_PATTERN = /^[\w.\-]{3,64}@(abha|sbx|ndhm)$/i;
const AADHAAR_PATTERN = /^\d{4}\s?\d{4}\s?\d{4}$|^XXXX[-\s]?XXXX[-\s]?\d{4}$/i;
const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;

function normalizeAbha(value, field = 'ABHA number') {
  const raw = requireString(value, field, { max: 80 });
  if (ABHA_ADDRESS_PATTERN.test(raw)) return raw.toLowerCase();
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 14) {
    throw new ApiError(400, `${field} must be a 14-digit ABHA number or an ABHA address`);
  }
  return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 10)}-${digits.slice(10, 14)}`;
}

function normalizeAadhaar(value, field = 'Aadhaar number') {
  const raw = requireString(value, field, { max: 32 });
  if (!AADHAAR_PATTERN.test(raw.replace(/-/g, ' ').trim())) {
    throw new ApiError(400, `${field} must be 12 digits`);
  }
  return raw.replace(/[^\dXx-]/g, '');
}

function normalizePan(value, field = 'PAN') {
  const raw = requireString(value, field, { max: 20 }).toUpperCase();
  if (!PAN_PATTERN.test(raw)) {
    throw new ApiError(400, `${field} must match the ABCDE1234F format`);
  }
  return raw;
}

// ============ PII PROTECTION ============
const PII_PREFIX = 'enc:v1:';

function encryptPii(value) {
  if (value === null || value === undefined || value === '') return value ?? null;
  const text = String(value);
  if (text.startsWith(PII_PREFIX)) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', PII_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${PII_PREFIX}${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptPii(value) {
  if (value === null || value === undefined || value === '') return value ?? null;
  const text = String(value);
  if (!text.startsWith(PII_PREFIX)) return text;
  try {
    const [iv, tag, data] = text.slice(PII_PREFIX.length).split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', PII_KEY, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function maskAadhaar(value) {
  const plain = decryptPii(value);
  if (!plain) return null;
  const digits = String(plain).replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

function maskPan(value) {
  const plain = decryptPii(value);
  if (!plain) return null;
  const pan = String(plain).trim().toUpperCase();
  if (pan.length < 4) return null;
  return `${'X'.repeat(pan.length - 4)}${pan.slice(-4)}`;
}

function maskAbha(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (text.includes('@')) {
    const [local, domain] = text.split('@');
    const visible = local.slice(-2);
    return `${'*'.repeat(Math.max(1, local.length - 2))}${visible}@${domain}`;
  }
  if (ABHA_NUMBER_PATTERN.test(text)) {
    return `XX-XXXX-XXXX-${text.slice(-4)}`;
  }
  if (text.length < 4) return text;
  return `${'X'.repeat(text.length - 4)}${text.slice(-4)}`;
}

function maskTrailing(value, visible = 4) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value);
  if (text.length <= visible) return 'X'.repeat(text.length);
  return `${'X'.repeat(text.length - visible)}${text.slice(-visible)}`;
}

function generateTemporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const body = Array.from(crypto.randomBytes(9))
    .map((byte) => alphabet[byte % alphabet.length])
    .join('');
  return `Clinic@${body}`;
}

function generateResetCode() {
  return String(crypto.randomInt(10_000_000, 100_000_000));
}

function hashResetCode(code) {
  return crypto.createHash('sha256').update(String(code).trim()).digest('hex');
}

/**
 * Password recovery requires knowledge of the identifier plus one stored
 * recovery factor (date of birth or phone). Accounts with no recovery data on
 * file fall back to identifier knowledge alone.
 */
function recoveryDetailsMatch(user, body) {
  const digits = (value) => (typeof value === 'string' ? value.replace(/\D/g, '') : '');
  const patient = db.prepare('SELECT date_of_birth FROM patients WHERE user_id = ?').get(user.id);

  const storedDob = patient?.date_of_birth || null;
  const suppliedDob = typeof body.date_of_birth === 'string' ? body.date_of_birth.trim() : '';
  if (storedDob && suppliedDob && suppliedDob === storedDob) return true;

  const storedPhone = digits(user.phone);
  const suppliedPhone = digits(body.phone);
  if (storedPhone && suppliedPhone && storedPhone === suppliedPhone) return true;

  return !storedDob && !storedPhone;
}

// ============ RATE LIMITING ============
const rateBuckets = new Map();

function rateLimit({ label, windowMs, max }) {
  return (req, res, next) => {
    const ip = clientIp(req) || 'unknown';
    const key = `${label}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);

    if (!bucket || now - bucket.start >= windowMs) {
      rateBuckets.set(key, { start: now, count: 1 });
      return next();
    }

    bucket.count += 1;
    if (bucket.count > max) {
      const retrySeconds = Math.max(1, Math.ceil((bucket.start + windowMs - now) / 1000));
      res.set('Retry-After', String(retrySeconds));
      return res.status(429).json({ error: `Too many attempts. Please try again in ${retrySeconds} second(s).` });
    }
    return next();
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) {
    if (now - bucket.start > 30 * 60 * 1000) rateBuckets.delete(key);
  }
}, 5 * 60 * 1000).unref();

// ============ AUDIT LOGGING ============
function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const value = (Array.isArray(forwarded) ? forwarded[0] : forwarded) || req.ip || '';
  return String(value).split(',')[0].trim().slice(0, 64) || null;
}

function logAudit(req, action, { entity = null, entityId = null, detail = null } = {}) {
  try {
    db.prepare(`
      INSERT INTO audit_log (id, actor_id, actor_role, action, entity, entity_id, detail, ip)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      uuidv4(),
      req.user?.id ?? null,
      req.user?.role ?? null,
      action,
      entity,
      entityId,
      detail ? String(detail).slice(0, 500) : null,
      clientIp(req)
    );
  } catch (error) {
    console.error('[clinicops] audit log write failed:', error.message);
  }
}

// Initialize database tables
function initDatabase() {
  // Users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      phone TEXT,
      specialty TEXT,
      department TEXT,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Patients table
  db.exec(`
    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      user_id TEXT UNIQUE REFERENCES users(id),
      abha_id TEXT,
      aadhaar TEXT,
      pan TEXT,
      date_of_birth TEXT,
      gender TEXT,
      address TEXT,
      emergency_contact TEXT,
      blood_type TEXT,
      allergies TEXT,
      medical_history TEXT,
      insurance_provider TEXT,
      policy_number TEXT,
      registration_date DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'active'
    )
  `);

  // Migrations for existing patients table
  try { db.exec(`ALTER TABLE patients ADD COLUMN abha_id TEXT`); } catch (e) { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN aadhaar TEXT`); } catch (e) { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN pan TEXT`); } catch (e) { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN abha_verified INTEGER DEFAULT 0`); } catch (e) { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN abha_verified_at DATETIME`); } catch (e) { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN consent_recorded_at DATETIME`); } catch (e) { }
  try { db.exec(`ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0`); } catch (e) { }
  try { db.exec(`ALTER TABLE users ADD COLUMN password_user_set INTEGER DEFAULT 0`); } catch (e) { }

  // One-time password recovery codes. Only the SHA-256 hash is stored, codes
  // are short lived and single use.
  db.exec(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      token_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_reset_token_hash ON password_reset_tokens(token_hash)`);

  // Short-lived ABDM OTP challenges. Only the ABDM transaction id is stored;
  // Aadhaar numbers and OTP values are never written to the database.
  db.exec(`
    CREATE TABLE IF NOT EXISTS abha_otp_challenges (
      id TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      abha_id TEXT,
      user_id TEXT,
      txn_id TEXT NOT NULL,
      attempts INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_abha_challenge_expiry ON abha_otp_challenges(expires_at)`);
  try { db.exec(`ALTER TABLE patients ADD COLUMN consent_version TEXT DEFAULT '1.4'`); } catch { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN consent_language TEXT DEFAULT 'en'`); } catch { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN abha_address TEXT`); } catch { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN abha_profile_json TEXT`); } catch { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN abdm_x_token TEXT`); } catch { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN abdm_x_token_expires_at INTEGER`); } catch { }
  try { db.exec(`ALTER TABLE patients ADD COLUMN abdm_login_is_phr INTEGER DEFAULT 0`); } catch { }
  try { db.exec(`ALTER TABLE abha_otp_challenges ADD COLUMN resend_count INTEGER DEFAULT 0`); } catch { }
  try { db.exec(`ALTER TABLE abha_otp_challenges ADD COLUMN last_resend_at INTEGER`); } catch { }
  try { db.exec(`ALTER TABLE abha_otp_challenges ADD COLUMN login_hint TEXT`); } catch { }
  try { db.exec(`ALTER TABLE abha_otp_challenges ADD COLUMN otp_system TEXT`); } catch { }
  try { db.exec(`ALTER TABLE abha_otp_challenges ADD COLUMN abha_profile_enc TEXT`); } catch { }
  try { db.exec(`ALTER TABLE abha_otp_challenges ADD COLUMN x_token_enc TEXT`); } catch { }
  initAbdmBridgeSchema(db);

  // Audit trail for clinically significant actions
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id TEXT,
      detail TEXT,
      ip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at)`);

  // Appointments table
  db.exec(`
    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES users(id),
      doctor_id TEXT NOT NULL REFERENCES users(id),
      appointment_date TEXT NOT NULL,
      appointment_time TEXT NOT NULL,
      type TEXT NOT NULL,
      reason TEXT,
      status TEXT DEFAULT 'scheduled',
      token_number INTEGER,
      checked_in BOOLEAN DEFAULT FALSE,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Backward-compatible columns on appointments
  try { db.exec(`ALTER TABLE appointments ADD COLUMN token TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN room TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN department TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN clinic_id TEXT DEFAULT 'willow-main'`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN triage_level TEXT DEFAULT 'routine'`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN triage_symptoms TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN symptom_duration TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN triage_notes TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN triage_updated_by TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN triage_updated_at TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN preferred_department TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN rescheduled_at TEXT`); } catch { }
  try { db.exec(`ALTER TABLE appointments ADD COLUMN reschedule_count INTEGER DEFAULT 0`); } catch { }

  // Queue table
  db.exec(`
    CREATE TABLE IF NOT EXISTS queue (
      id TEXT PRIMARY KEY,
      appointment_id TEXT UNIQUE REFERENCES appointments(id),
      token TEXT UNIQUE NOT NULL,
      patient_id TEXT NOT NULL REFERENCES users(id),
      doctor_id TEXT REFERENCES users(id),
      department TEXT,
      priority TEXT DEFAULT 'normal',
      status TEXT DEFAULT 'waiting',
      arrival_time DATETIME DEFAULT CURRENT_TIMESTAMP,
      called_time DATETIME,
      started_time DATETIME,
      completed_time DATETIME,
      estimated_wait INTEGER
    )
  `);

  // Persistent Token Sequences table (atomic counters per clinic, department, and date)
  db.exec(`
    CREATE TABLE IF NOT EXISTS token_sequences (
      id TEXT PRIMARY KEY,
      clinic_id TEXT DEFAULT 'willow-main',
      department TEXT NOT NULL,
      sequence_date TEXT NOT NULL,
      last_token_number INTEGER NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(clinic_id, department, sequence_date)
    )
  `);

  // Persistent Token History table (complete audit and traceability of every issued token)
  db.exec(`
    CREATE TABLE IF NOT EXISTS token_history (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      token_number INTEGER NOT NULL,
      prefix TEXT,
      clinic_id TEXT DEFAULT 'willow-main',
      department TEXT NOT NULL,
      patient_id TEXT,
      issued_date TEXT NOT NULL,
      status TEXT DEFAULT 'issued',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Persistent Queue Audit Log table (tracks state changes, requeues, call-again actions)
  db.exec(`
    CREATE TABLE IF NOT EXISTS queue_audit_log (
      id TEXT PRIMARY KEY,
      queue_id TEXT NOT NULL,
      token TEXT NOT NULL,
      action TEXT NOT NULL,
      previous_status TEXT,
      new_status TEXT,
      user_id TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Migration for call_count, queue_order, and requeued_at columns on queue table if needed
  try { db.exec(`ALTER TABLE queue ADD COLUMN call_count INTEGER DEFAULT 0`); } catch (_) { }
  try { db.exec(`ALTER TABLE queue ADD COLUMN queue_order INTEGER DEFAULT 0`); } catch (_) { }
  try { db.exec(`ALTER TABLE queue ADD COLUMN requeued_at TEXT`); } catch (_) { }

  // Backfill token / room / queue_order on existing records safely without mutating status history
  try {
    db.exec(`
      UPDATE appointments
      SET token = (SELECT q.token FROM queue q WHERE q.appointment_id = appointments.id)
      WHERE token IS NULL AND EXISTS (SELECT 1 FROM queue q WHERE q.appointment_id = appointments.id);
    `);
    db.exec(`
      UPDATE appointments
      SET room = COALESCE(room, (SELECT d.department FROM users d WHERE d.id = appointments.doctor_id), 'Room 02'),
          department = COALESCE(department, (SELECT d.specialty FROM users d WHERE d.id = appointments.doctor_id), type)
      WHERE room IS NULL OR department IS NULL;
    `);
  } catch (_) { }

  // Consultations table
  db.exec(`
    CREATE TABLE IF NOT EXISTS consultations (
      id TEXT PRIMARY KEY,
      appointment_id TEXT,
      patient_id TEXT NOT NULL,
      doctor_id TEXT NOT NULL,
      chief_complaint TEXT,
      diagnosis TEXT,
      observations TEXT,
      prescription TEXT,
      vitals TEXT,
      notes TEXT,
      follow_up_date TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Backward-compatible columns on consultations for clinical drafts, treatment, labs, and timestamps
  try { db.exec(`ALTER TABLE consultations ADD COLUMN status TEXT DEFAULT 'completed'`); } catch { }
  try { db.exec(`ALTER TABLE consultations ADD COLUMN treatment_recommendations TEXT`); } catch { }
  try { db.exec(`ALTER TABLE consultations ADD COLUMN lab_orders TEXT`); } catch { }
  try { db.exec(`ALTER TABLE consultations ADD COLUMN updated_at DATETIME`); } catch { }

  // Clinic notifications & doctor-reception intercom messages
  db.exec(`
    CREATE TABLE IF NOT EXISTS clinic_notifications (
      id TEXT PRIMARY KEY,
      recipient_id TEXT,
      recipient_role TEXT,
      sender_id TEXT,
      sender_name TEXT,
      sender_role TEXT,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      is_read INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_notif_recipient ON clinic_notifications(recipient_id, recipient_role, created_at)`);

  // Saved research articles
  db.exec(`
    CREATE TABLE IF NOT EXISTS saved_articles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      article_id TEXT NOT NULL,
      title TEXT NOT NULL,
      authors TEXT,
      journal TEXT,
      year TEXT,
      category TEXT,
      saved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, article_id)
    )
  `);

  // Game scores
  db.exec(`
    CREATE TABLE IF NOT EXISTS game_scores (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      game_id TEXT NOT NULL,
      score INTEGER NOT NULL,
      moves INTEGER,
      time_taken INTEGER,
      completed BOOLEAN DEFAULT TRUE,
      points_earned INTEGER DEFAULT 0,
      played_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const gameScoreCols = new Set(db.prepare('PRAGMA table_info(game_scores)').all().map((c) => c.name));
  if (!gameScoreCols.has('points_earned')) {
    db.exec('ALTER TABLE game_scores ADD COLUMN points_earned INTEGER DEFAULT 0');
  }

  // Learning progress
  db.exec(`
    CREATE TABLE IF NOT EXISTS learning_progress (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      lesson_id TEXT NOT NULL,
      lesson_title TEXT NOT NULL,
      category TEXT,
      completed BOOLEAN DEFAULT FALSE,
      score INTEGER,
      points_earned INTEGER,
      completed_at DATETIME,
      UNIQUE(user_id, lesson_id)
    )
  `);

  // User points (separate game_points & learning_points persisted per user)
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_points (
      id TEXT PRIMARY KEY,
      user_id TEXT UNIQUE REFERENCES users(id),
      total_points INTEGER DEFAULT 0,
      game_points INTEGER DEFAULT 0,
      learning_points INTEGER DEFAULT 0,
      streak_days INTEGER DEFAULT 0,
      last_activity_date TEXT,
      achievements_json TEXT,
      habits_json TEXT,
      activity_dates_json TEXT
    )
  `);

  const userPointCols = new Set(db.prepare('PRAGMA table_info(user_points)').all().map((c) => c.name));
  if (!userPointCols.has('game_points')) {
    db.exec('ALTER TABLE user_points ADD COLUMN game_points INTEGER DEFAULT 0');
  }
  if (!userPointCols.has('learning_points')) {
    db.exec('ALTER TABLE user_points ADD COLUMN learning_points INTEGER DEFAULT 0');
  }
  if (!userPointCols.has('achievements_json')) {
    db.exec('ALTER TABLE user_points ADD COLUMN achievements_json TEXT');
  }
  if (!userPointCols.has('habits_json')) {
    db.exec('ALTER TABLE user_points ADD COLUMN habits_json TEXT');
  }
  if (!userPointCols.has('activity_dates_json')) {
    db.exec('ALTER TABLE user_points ADD COLUMN activity_dates_json TEXT');
  }

  // Preserve pre-existing patients' total_points breakdown without affecting zero-activity new users
  const legacyPointRows = db.prepare(`
    SELECT id, user_id, total_points
    FROM user_points
    WHERE COALESCE(total_points, 0) > 0
      AND COALESCE(game_points, 0) = 0
      AND COALESCE(learning_points, 0) = 0
  `).all();
  for (const row of legacyPointRows) {
    const gameSumRow = db.prepare(`
      SELECT COALESCE(SUM(CASE
        WHEN COALESCE(points_earned, 0) > 0 THEN points_earned
        WHEN completed = 1 THEN CAST(score / 10 AS INTEGER)
        ELSE 0
      END), 0) as gpts
      FROM game_scores WHERE user_id = ?
    `).get(row.user_id);
    const derivedGamePts = Math.min(row.total_points, Math.max(0, Number(gameSumRow?.gpts || 0)));
    const derivedLearningPts = Math.max(0, row.total_points - derivedGamePts);
    db.prepare(`
      UPDATE user_points SET game_points = ?, learning_points = ? WHERE id = ?
    `).run(derivedGamePts, derivedLearningPts, row.id);
  }

  // Seed demo accounts only when they do not exist yet. Every newly created
  // account receives its own random password, printed once to the server
  // console; no shared hardcoded password is ever used.
  const seedUsers = [
    { id: 'u-admin', email: 'admin@clinicops.com', name: 'Admin User', role: 'doctor', specialty: 'Administration', department: 'Management' },
    {
      id: 'u-yukta',
      email: 'yukta@clinicops.com',
      name: 'Yukta Ravindra Thakur',
      role: 'patient',
      phone: '+91 98201 45892',
      patientProfile: {
        abhaId: '91-4821-7290-3412',
        aadhaar: 'XXXX-XXXX-4912',
        pan: 'AAAPT4912K',
        dob: '1998-07-14',
        gender: 'Female',
        bloodType: 'O+',
        allergies: 'Dust mites',
        history: 'Seasonal Allergic Rhinitis',
        address: '123 Marine Drive, Mumbai 400020',
        emergencyContact: '+91 98201 99887',
        points: 840,
      },
    },
    {
      id: 'u-patient',
      email: 'patient@clinicops.com',
      name: 'Kavya Deshmukh',
      role: 'patient',
      phone: '+91 98212 34567',
      patientProfile: {
        abhaId: '91-5520-8143-9021',
        aadhaar: 'XXXX-XXXX-4567',
        pan: 'BKMPD4567L',
        dob: '1995-09-19',
        gender: 'Female',
        bloodType: 'AB+',
        allergies: 'None recorded',
        history: 'Vitamin D deficiency (managed)',
        address: '214 Koregaon Park, Pune 411001',
        emergencyContact: '+91 98212 00991',
        points: 520,
      },
    },
    {
      id: 'u-rohan-demo',
      email: 'rohan.demo@clinicops.com',
      name: 'Rohan Kulkarni',
      role: 'patient',
      phone: '+91 98204 51234',
      patientProfile: {
        abhaId: '91-6402-3189-7520',
        aadhaar: 'XXXX-XXXX-5123',
        pan: 'ABCPK5123M',
        dob: '1991-03-22',
        gender: 'Male',
        bloodType: 'B+',
        allergies: 'Sulfa drugs',
        history: 'Mild Seasonal Asthma',
        address: '42 FC Road, Shivajinagar, Pune 411004',
        emergencyContact: '+91 98204 00112',
        points: 420,
      },
    },
    {
      id: 'u-meera-demo',
      email: 'meera.demo@clinicops.com',
      name: 'Meera Deshpande',
      role: 'patient',
      phone: '+91 98219 67890',
      patientProfile: {
        abhaId: '91-7315-8840-2190',
        aadhaar: 'XXXX-XXXX-6789',
        pan: 'ADEPD6789R',
        dob: '1986-11-08',
        gender: 'Female',
        bloodType: 'A+',
        allergies: 'Penicillin',
        history: 'Essential Hypertension (controlled)',
        address: '18 Pali Hill, Bandra West, Mumbai 400050',
        emergencyContact: '+91 98219 00334',
        points: 610,
      },
    },
    { id: 'u-frontdesk', email: 'frontdesk@clinicops.com', name: 'Anjali Mehta', role: 'frontdesk', phone: '+91 98211 22334', department: 'Reception' },
    { id: 'u-cooper', email: 'doctor@clinicops.com', name: 'Dr. Pratik Sharma', role: 'doctor', phone: '+91 98222 33445', specialty: 'Family Medicine', department: 'Room 02' },
    { id: 'u-rajesh', email: 'rajesh.patil@clinicops.com', name: 'Dr. Rajesh Patil', role: 'doctor', phone: '+91 98233 44556', specialty: 'Cardiology', department: 'Room 04' },
    { id: 'u-sarah', email: 'sarah.sharma@clinicops.com', name: 'Dr. Sarah Sharma', role: 'doctor', phone: '+91 98244 55667', specialty: 'General Medicine', department: 'Room 01' },
    { id: 'u-amit', email: 'amit.deshmukh@clinicops.com', name: 'Dr. Amit Deshmukh', role: 'doctor', phone: '+91 98255 66778', specialty: 'Pediatrics', department: 'Room 02' },
    { id: 'u-neha', email: 'neha.kulkarni@clinicops.com', name: 'Dr. Neha Kulkarni', role: 'doctor', phone: '+91 98266 77889', specialty: 'Specialist Consultation', department: 'Room 03' },
  ];

  const createdAccounts = [];

  const demoPasswordFallback = process.env.SEED_PASSWORD || process.env.VITE_DEMO_PASSWORD;
  const demoPasswordsByRole = {
    patient: process.env.SEED_PASSWORD_PATIENT || demoPasswordFallback,
    frontdesk: process.env.SEED_PASSWORD_FRONTDESK || demoPasswordFallback,
    doctor: process.env.SEED_PASSWORD_DOCTOR || demoPasswordFallback,
  };

  for (const u of seedUsers) {
    const existing = db.prepare('SELECT id, password_user_set FROM users WHERE email = ?').get(u.email);
    const configuredRolePassword = demoPasswordsByRole[u.role];
    if (!existing) {
      const plainPassword = configuredRolePassword || generateTemporaryPassword();
      db.prepare(`
        INSERT INTO users (id, email, password, name, role, phone, specialty, department, must_change_password, password_user_set)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      `).run(
        u.id,
        u.email,
        bcrypt.hashSync(plainPassword, 10),
        u.name,
        u.role,
        u.phone || null,
        u.specialty || null,
        u.department || null,
        configuredRolePassword ? 0 : 1
      );
      createdAccounts.push({ email: u.email, role: u.role, password: plainPassword });

      if (u.role === 'patient') {
        const patientId = `p-${u.id}`;
        const p = u.patientProfile || {
          abhaId: '91-4821-7290-3412',
          aadhaar: 'XXXX-XXXX-4912',
          pan: 'AAAPT4912K',
          dob: '1998-07-14',
          gender: 'Female',
          bloodType: 'O+',
          allergies: 'Dust mites',
          history: 'Seasonal Allergic Rhinitis',
          address: '123 Marine Drive, Mumbai 400020',
          emergencyContact: '+91 98201 99887',
          points: 840,
        };
        try {
          db.prepare(`
            INSERT INTO patients (id, user_id, abha_id, aadhaar, pan, date_of_birth, gender, blood_type, allergies, medical_history, address, emergency_contact)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            patientId,
            u.id,
            p.abhaId,
            encryptPii(p.aadhaar),
            encryptPii(p.pan),
            p.dob,
            p.gender,
            p.bloodType,
            p.allergies || null,
            p.history || null,
            p.address,
            p.emergencyContact
          );

          const seedPts = p.points ?? 840;
          db.prepare(`INSERT INTO user_points (id, user_id, total_points, game_points, learning_points, streak_days) VALUES (?, ?, ?, 0, ?, ?)`).run(uuidv4(), u.id, seedPts, seedPts, 5);
        } catch (e) { }
      }
    } else if (configuredRolePassword && !existing.password_user_set) {
      // Sync demo account password only while it has not been customized by password reset/change
      db.prepare('UPDATE users SET password = ?, must_change_password = 0 WHERE id = ?')
        .run(bcrypt.hashSync(configuredRolePassword, 10), existing.id);
    }
  }

  if (createdAccounts.length > 0) {
    console.warn('[clinicops] created demo accounts. Save these credentials now, they are not shown again:');
    for (const account of createdAccounts) {
      console.warn(`  ${account.role.padEnd(9)} ${account.email.padEnd(32)} ${account.password}`);
    }
  }

  seedDemoFlowData();
  encryptLegacyPii();
}

/**
 * Seeds a compact set of realistic Indian sample clinical flow records (past completed consultation,
 * upcoming confirmed visit, and one waiting cardiology check-in) once so Patient, Front Desk, and
 * Doctor dashboards visibly illustrate the full clinic workflow without cluttering live data.
 */
function seedDemoFlowData() {
  const alreadySeeded = db.prepare(`SELECT id FROM appointments WHERE id = 'demo-appt-yukta-completed'`).get();
  if (alreadySeeded) return;

  const hasRequiredUsers = db.prepare(`SELECT id FROM users WHERE id = 'u-yukta'`).get()
    && db.prepare(`SELECT id FROM users WHERE id = 'u-cooper'`).get()
    && db.prepare(`SELECT id FROM users WHERE id = 'u-rohan-demo'`).get()
    && db.prepare(`SELECT id FROM users WHERE id = 'u-meera-demo'`).get()
    && db.prepare(`SELECT id FROM users WHERE id = 'u-rajesh'`).get()
    && db.prepare(`SELECT id FROM users WHERE id = 'u-sarah'`).get();
  if (!hasRequiredUsers) return;

  const shiftDate = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().split('T')[0];
  };
  const today = shiftDate(0);
  const tomorrow = shiftDate(1);
  const twoDaysAgo = shiftDate(-2);
  const threeDaysAgo = shiftDate(-3);

  try {
    db.transaction(() => {
      // Backfill Yukta allergies/history if blank on an existing DB
      db.prepare(`
        UPDATE patients
        SET allergies = COALESCE(allergies, 'Dust mites'),
            medical_history = COALESCE(medical_history, 'Seasonal Allergic Rhinitis')
        WHERE user_id = 'u-yukta'
      `).run();

      // 1. Yukta's completed prior consultation with Dr. Sarah Sharma (demonstrates Care Documents + Care Timeline)
      db.prepare(`
        INSERT OR IGNORE INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, type, reason, status, token_number, token, room, department, clinic_id, checked_in, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, 'willow-main', 1, ?)
      `).run(
        'demo-appt-yukta-completed',
        'u-yukta',
        'u-sarah',
        threeDaysAgo,
        '10:15',
        'General Checkup',
        'Seasonal sneezing, mild sore throat & fatigue',
        11,
        'GM-011',
        'Room 01',
        'General Medicine',
        'Reviewed triggers and initiated symptomatic treatment'
      );

      db.prepare(`
        INSERT OR IGNORE INTO consultations (id, appointment_id, patient_id, doctor_id, chief_complaint, diagnosis, observations, prescription, treatment_recommendations, lab_orders, vitals, notes, follow_up_date, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)
      `).run(
        'demo-cons-yukta-1',
        'demo-appt-yukta-completed',
        'u-yukta',
        'u-sarah',
        'Seasonal sneezing and mild nasal congestion for 3 days',
        'Seasonal Allergic Rhinitis',
        'Mild nasal mucosal edema; chest clear bilaterally; afebrile.',
        'Tab. Cetirizine 10mg HS for 5 days; Saline nasal spray twice daily',
        'Warm steam inhalation BD; avoid cold drinks and morning dust exposure',
        'None required unless fever develops',
        'BP: 118/76 mmHg | Pulse: 74 bpm | SpO2: 99% | Temp: 98.4°F',
        'Follow up if congestion persists beyond 5 days.',
        today,
        `${threeDaysAgo} 10:35:00`
      );

      // 2. Yukta's upcoming confirmed appointment today (no active queue row so check-in tests remain conflict-free)
      db.prepare(`
        INSERT OR IGNORE INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, type, reason, status, token_number, token, room, department, clinic_id, checked_in, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, 'willow-main', 0, ?)
      `).run(
        'demo-appt-yukta-upcoming',
        'u-yukta',
        'u-cooper',
        today,
        '17:30',
        'Family Medicine Follow-up',
        'Follow-up review of allergic rhinitis recovery & vitals check',
        12,
        'A-012',
        'Room 02',
        'Family Medicine',
        'Carry previous Cetirizine prescription slip'
      );

      // 3. Rohan Kulkarni: checked-in & waiting in Dr. Rajesh Patil's Cardiology queue
      db.prepare(`
        INSERT OR IGNORE INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, type, reason, status, token_number, token, room, department, clinic_id, checked_in, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'checked-in', ?, ?, ?, ?, 'willow-main', 1, ?)
      `).run(
        'demo-appt-rohan-waiting',
        'u-rohan-demo',
        'u-rajesh',
        today,
        '18:00',
        'Cardiology Consult',
        'Routine blood pressure & baseline ECG review',
        10,
        'CD-010',
        'Room 04',
        'Cardiology',
        'Checked in at reception desk'
      );

      db.prepare(`
        INSERT OR IGNORE INTO queue (id, appointment_id, token, patient_id, doctor_id, department, priority, status, estimated_wait, queue_order)
        VALUES (?, ?, ?, ?, ?, ?, 'normal', 'waiting', 12, 1)
      `).run(
        'demo-queue-rohan-1',
        'demo-appt-rohan-waiting',
        'CD-010',
        'u-rohan-demo',
        'u-rajesh',
        'Cardiology'
      );

      // 4. Meera Deshpande: completed Dr. Pratik consultation + upcoming Dr. Sarah review tomorrow
      db.prepare(`
        INSERT OR IGNORE INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, type, reason, status, token_number, token, room, department, clinic_id, checked_in, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, 'willow-main', 1, ?)
      `).run(
        'demo-appt-meera-completed',
        'u-meera-demo',
        'u-cooper',
        twoDaysAgo,
        '11:00',
        'Specialist Consultation',
        'Monthly blood pressure & wellness follow-up',
        13,
        'A-013',
        'Room 02',
        'Family Medicine',
        'BP well controlled on morning dose'
      );

      db.prepare(`
        INSERT OR IGNORE INTO consultations (id, appointment_id, patient_id, doctor_id, chief_complaint, diagnosis, observations, prescription, treatment_recommendations, lab_orders, vitals, notes, follow_up_date, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)
      `).run(
        'demo-cons-meera-1',
        'demo-appt-meera-completed',
        'u-meera-demo',
        'u-cooper',
        'Monthly hypertension log & wellness check',
        'Essential Hypertension — Well Controlled',
        'Home BP log averaging 124/78 mmHg; no ankle edema.',
        'Tab. Amlodipine 5mg OD after breakfast',
        'Low-sodium balanced diet and 30 min daily brisk walk',
        'Fasting lipid profile before next quarterly review',
        'BP: 126/80 mmHg | Pulse: 76 bpm | SpO2: 98%',
        'Continue daily home BP log.',
        tomorrow,
        `${twoDaysAgo} 11:20:00`
      );

      db.prepare(`
        INSERT OR IGNORE INTO appointments (id, patient_id, doctor_id, appointment_date, appointment_time, type, reason, status, token_number, token, room, department, clinic_id, checked_in, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, 'willow-main', 0, ?)
      `).run(
        'demo-appt-meera-upcoming',
        'u-meera-demo',
        'u-sarah',
        tomorrow,
        '11:30',
        'General Checkup',
        'Follow-up blood pressure & lab review',
        10,
        'GM-010',
        'Room 01',
        'General Medicine',
        'Bring morning BP log chart'
      );
    })();
  } catch (err) {
    console.warn('[clinicops] seedDemoFlowData skipped:', err?.message || err);
  }
}

/** One-off migration: encrypt Aadhaar / PAN / policy values stored as plaintext. */
function encryptLegacyPii() {
  const rows = db.prepare('SELECT id, aadhaar, pan, policy_number FROM patients').all();
  const update = db.prepare('UPDATE patients SET aadhaar = ?, pan = ?, policy_number = ? WHERE id = ?');
  let migrated = 0;

  const migrate = db.transaction(() => {
    for (const row of rows) {
      const aadhaar = encryptPii(row.aadhaar);
      const pan = encryptPii(row.pan);
      const policy = encryptPii(row.policy_number);
      if (aadhaar !== row.aadhaar || pan !== row.pan || policy !== row.policy_number) {
        update.run(aadhaar, pan, policy, row.id);
        migrated += 1;
      }
    }
  });
  migrate();

  if (migrated > 0) {
    console.warn(`[clinicops] encrypted sensitive identifiers for ${migrated} existing patient record(s)`);
  }
}

// Sequential token generator helper (strictly sequential, department/date-aware, atomic transaction)
function generateNextToken(department = 'General Medicine', clinicId = 'willow-main', patientId = null) {
  const today = new Date().toISOString().split('T')[0];
  const dept = department || 'General Medicine';
  const deptLower = dept.toLowerCase();

  // Determine prefix based on department/physician
  let prefix = 'GM-';
  if (deptLower.includes('room 02') || deptLower.includes('cooper') || deptLower.includes('pratik') || deptLower.includes('family')) prefix = 'A-';
  else if (deptLower.includes('room 03') || deptLower.includes('kim')) prefix = 'B-';
  else if (deptLower.includes('cardio') || deptLower.includes('patil')) prefix = 'CD-';
  else if (deptLower.includes('pediatric') || deptLower.includes('deshmukh')) prefix = 'PD-';
  else if (deptLower.includes('general') || deptLower.includes('gm')) prefix = 'GM-';

  // Atomic database sequence transaction
  const executeSequence = db.transaction(() => {
    // 1. Ensure sequence record exists for today
    const seqId = `${clinicId}:${prefix}:${today}`;
    db.prepare(`
      INSERT INTO token_sequences (id, clinic_id, department, sequence_date, last_token_number)
      VALUES (?, ?, ?, ?, 0)
      ON CONFLICT(clinic_id, department, sequence_date) DO NOTHING
    `).run(seqId, clinicId, prefix, today);

    // 2. Also check if queue or token_history already has higher token for this prefix/date (safe recovery)
    const existingMax = db.prepare(`
      SELECT MAX(token_number) as max_num 
      FROM token_history 
      WHERE clinic_id = ? AND prefix = ? AND issued_date = ?
    `).get(clinicId, prefix, today);

    let baseCount = existingMax?.max_num || 0;

    // Also check current active queue in case of legacy tokens
    const queueRows = db.prepare(`SELECT token FROM queue`).all();
    for (const r of queueRows) {
      if (r.token && r.token.startsWith(prefix)) {
        const numPart = r.token.replace(prefix, '').match(/\d+/);
        if (numPart) {
          const n = parseInt(numPart[0], 10);
          if (n > baseCount) baseCount = n;
        }
      }
    }

    const currentSeq = db.prepare(`
      SELECT last_token_number FROM token_sequences 
      WHERE clinic_id = ? AND department = ? AND sequence_date = ?
    `).get(clinicId, prefix, today);

    const nextNum = Math.max(currentSeq ? currentSeq.last_token_number : 0, baseCount) + 1;

    // 3. Update persistent sequence counter
    db.prepare(`
      UPDATE token_sequences 
      SET last_token_number = ?, updated_at = CURRENT_TIMESTAMP
      WHERE clinic_id = ? AND department = ? AND sequence_date = ?
    `).run(nextNum, clinicId, prefix, today);

    const padded = String(nextNum).padStart(3, '0');
    const fullToken = `${prefix}${padded}`;

    // 4. Log to immutable token history
    const historyId = uuidv4();
    db.prepare(`
      INSERT INTO token_history (id, token, token_number, prefix, clinic_id, department, patient_id, issued_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(historyId, fullToken, nextNum, prefix, clinicId, dept, patientId, today);

    return {
      number: nextNum,
      token: fullToken,
      tokenPadded: padded,
      prefix,
      sequenceDate: today
    };
  });

  return executeSequence();
}

// Initialize database
initDatabase();

// Authentication middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) return res.status(401).json({ error: 'Please sign in to continue' });

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Your session has expired or is invalid. Please sign in again.' });
  }

  // The role is always re-read from the database so a revoked or downgraded
  // account cannot keep using a previously issued token.
  const user = db
    .prepare('SELECT id, email, name, role, status, must_change_password FROM users WHERE id = ?')
    .get(payload.id);

  if (!user) {
    return res.status(401).json({ error: 'This session belongs to an account that no longer exists. Please sign in again.' });
  }
  if (user.status && user.status !== 'active') {
    return res.status(403).json({ error: 'This account has been deactivated. Please contact the clinic administrator.' });
  }

  req.user = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    mustChangePassword: !!user.must_change_password,
  };
  next();
}

// Role-based middleware
function requireRole(roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Your role does not have access to this action' });
    }
    next();
  };
}

function assertAppointmentAccess(user, appointment) {
  if (user.role === 'patient' && appointment.patient_id !== user.id) {
    throw new ApiError(403, 'You can only manage your own appointments');
  }
  if (user.role === 'doctor' && appointment.doctor_id !== user.id) {
    throw new ApiError(403, 'You can only manage appointments assigned to you');
  }
}

// ============ AUTHENTICATION ROUTES ============
const SELF_SERVICE_ROLES = ['patient'];
const STAFF_ROLES = ['doctor', 'frontdesk'];

function normalizeRoleInput(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s_-]/g, '') : '';
  if (raw === 'reception' || raw === 'receptionist') return 'frontdesk';
  return raw;
}

function findAccountByIdentifier(identifier, isAbha) {
  const profileColumns = `
    u.*, p.abha_id, p.abha_address, p.aadhaar, p.pan, p.date_of_birth, p.gender, p.address,
    p.emergency_contact, p.abha_verified, p.abha_verified_at, p.abha_profile_json,
    p.abdm_x_token, p.abdm_x_token_expires_at, p.abdm_login_is_phr
  `;

  if (isAbha) {
    let normalized;
    try {
      normalized = normalizeAbha(identifier);
    } catch {
      normalized = String(identifier || '').trim();
    }
    const digits = normalized.replace(/\D/g, '');
    return db.prepare(`
      SELECT ${profileColumns}
      FROM users u
      JOIN patients p ON u.id = p.user_id
      WHERE p.abha_id = ?
         OR (LENGTH(?) = 14 AND REPLACE(REPLACE(p.abha_id, '-', ''), ' ', '') = ?)
         OR LOWER(p.abha_address) = LOWER(?)
    `).get(normalized, digits, digits, String(identifier || '').trim());
  }

  const email = String(identifier || '').trim().toLowerCase();
  if (!email) return undefined;
  return db.prepare(`
    SELECT ${profileColumns}
    FROM users u
    LEFT JOIN patients p ON u.id = p.user_id
    WHERE LOWER(u.email) = ?
  `).get(email);
}

/** Builds the public user payload. National identifiers are always masked. */
function serializeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    phone: user.phone ?? null,
    specialty: user.specialty ?? null,
    department: user.department ?? null,
    abhaId: maskAbha(user.abha_id),
    abhaAddress: user.abha_address ?? null,
    abhaVerified: !!user.abha_verified,
    abhaVerifiedAt: user.abha_verified_at ?? null,
    aadhaar: maskAadhaar(user.aadhaar),
    pan: maskPan(user.pan),
    dateOfBirth: user.date_of_birth ?? null,
    gender: user.gender ?? null,
    address: user.address ?? null,
    emergencyContact: user.emergency_contact ?? null,
    mustChangePassword: !!user.must_change_password,
  };
}

function signSessionToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

/**
 * Short-lived proof that a person completed the ABDM enrolment/verification flow.
 * Only issued after ABDM returns an ABHA profile, and consumed by registration.
 */
function signAbhaProof(profile, { challengeId = null } = {}) {
  return jwt.sign(
    {
      purpose: 'abha_verified',
      abhaNumber: profile.abhaNumber || null,
      abhaAddress: profile.abhaAddress || null,
      challengeId,
      verifiedAt: new Date().toISOString(),
    },
    JWT_SECRET,
    { expiresIn: ABHA_PROOF_TTL, audience: ABHA_PROOF_AUDIENCE }
  );
}

function readAbhaProof(token) {
  try {
    const proof = jwt.verify(token, JWT_SECRET, { audience: ABHA_PROOF_AUDIENCE });
    if (proof?.purpose !== 'abha_verified' || (!proof?.abhaNumber && !proof?.abhaAddress)) return null;
    return proof;
  } catch {
    return null;
  }
}

app.get('/api/health', (req, res) => {
  res.json({ success: true, status: 'ok', time: new Date().toISOString() });
});

app.post('/api/auth/register', rateLimit({ label: 'register', windowMs: 15 * 60 * 1000, max: 10 }), async (req, res) => {
  try {
    const body = req.body ?? {};
    const name = requireString(body.name, 'Full name', { max: 120 });
    const email = requireEmail(body.email);
    const password = requirePassword(body.password);
    const role = normalizeRoleInput(body.role);

    if (!SELF_SERVICE_ROLES.includes(role)) {
      throw new ApiError(
        403,
        'Self-registration is open to patients only. Doctor and front desk accounts are created by a clinic administrator.'
      );
    }

    if (body.consent !== true) {
      throw new ApiError(400, 'Please confirm the health data consent declaration before registering');
    }

    const phone = optionalString(body.phone, 'Phone number', { max: 24 });
    const dateOfBirth = body.date_of_birth ? requireDate(body.date_of_birth, 'Date of birth') : null;
    const gender = optionalString(body.gender, 'Gender', { max: 40 }) || 'Other';
    const address = optionalString(body.address, 'Address', { max: 300 });
    const emergencyContact = optionalString(body.emergency_contact, 'Emergency contact', { max: 24 });
    const bloodType = optionalString(body.blood_type, 'Blood group', { max: 8 });
    let abhaId = body.abha_id ? normalizeAbha(body.abha_id) : null;
    let abhaAddress = body.abha_address ? String(body.abha_address).trim().toLowerCase() : null;
    let abhaVerifiedAt = null;
    let abhaProfileEnc = null;
    let abdmXTokenEnc = null;
    let abdmXTokenExpiresAt = null;

    if (body.abha_verification_token) {
      const proof = readAbhaProof(body.abha_verification_token);
      if (!proof) {
        throw new ApiError(400, 'The ABHA verification has expired or is invalid. Please verify your ABHA again.');
      }
      const provenAbha = proof.abhaNumber ? normalizeAbha(proof.abhaNumber) : null;
      if (abhaId && provenAbha && abhaId !== provenAbha) {
        throw new ApiError(400, 'The ABHA number does not match the identity that ABDM verified.');
      }
      if (provenAbha) abhaId = provenAbha;
      if (proof.abhaAddress) abhaAddress = String(proof.abhaAddress).toLowerCase();
      abhaVerifiedAt = proof.verifiedAt || new Date().toISOString();
      if (proof.challengeId) {
        const chRow = db.prepare('SELECT abha_profile_enc, x_token_enc FROM abha_otp_challenges WHERE id = ?').get(proof.challengeId);
        if (chRow?.abha_profile_enc) abhaProfileEnc = chRow.abha_profile_enc;
        if (chRow?.x_token_enc) {
          abdmXTokenEnc = chRow.x_token_enc;
          abdmXTokenExpiresAt = Date.now() + 20 * 60 * 1000;
        }
      }
    }

    const aadhaar = body.aadhaar ? normalizeAadhaar(body.aadhaar) : null;
    const pan = body.pan ? normalizePan(body.pan) : null;

    if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email)) {
      throw new ApiError(409, 'An account with this email address already exists');
    }
    if (abhaId && db.prepare('SELECT id FROM patients WHERE abha_id = ?').get(abhaId)) {
      throw new ApiError(409, 'An account with this ABHA number is already registered');
    }
    if (abhaAddress && db.prepare('SELECT id FROM patients WHERE LOWER(abha_address) = LOWER(?)').get(abhaAddress)) {
      throw new ApiError(409, 'An account with this ABHA address is already registered');
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const userId = uuidv4();
    const patientId = uuidv4();

    const createAccount = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, password, name, role, phone, password_user_set)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `).run(userId, email, hashedPassword, name, role, phone);

      db.prepare(`
        INSERT INTO patients (
          id, user_id, date_of_birth, gender, address, emergency_contact,
          blood_type, abha_id, abha_address, aadhaar, pan, insurance_provider, consent_recorded_at,
          abha_verified, abha_verified_at, abha_profile_json, abdm_x_token, abdm_x_token_expires_at,
          consent_version, consent_language
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        patientId,
        userId,
        dateOfBirth,
        gender,
        address,
        emergencyContact,
        bloodType,
        abhaId,
        abhaAddress,
        encryptPii(aadhaar),
        encryptPii(pan),
        abhaId || abhaAddress ? 'Ayushman Bharat / ABHA' : null,
        abhaVerifiedAt ? 1 : 0,
        abhaVerifiedAt,
        abhaProfileEnc,
        abdmXTokenEnc,
        abdmXTokenExpiresAt,
        body.consent_version || '1.4',
        body.consent_language || 'en'
      );

      db.prepare(`INSERT INTO user_points (id, user_id, total_points, game_points, learning_points, streak_days) VALUES (?, ?, 0, 0, 0, 0)`)
        .run(uuidv4(), userId);
    });
    createAccount();

    const created = {
      id: userId,
      email,
      name,
      role,
      phone,
      abha_id: abhaId,
      abha_address: abhaAddress,
      abha_verified: abhaVerifiedAt ? 1 : 0,
      abha_verified_at: abhaVerifiedAt,
      aadhaar: encryptPii(aadhaar),
      pan: encryptPii(pan),
      date_of_birth: dateOfBirth,
      gender,
      address,
      emergency_contact: emergencyContact,
    };

    logAudit(req, 'auth.register', { entity: 'user', entityId: userId, detail: `role=${role}` });

    res.json({
      success: true,
      token: signSessionToken(created),
      user: serializeUser(created),
    });
  } catch (error) {
    handleError(res, error, 'auth/register');
  }
});

app.post('/api/auth/login', rateLimit({ label: 'login', windowMs: 15 * 60 * 1000, max: 20 }), async (req, res) => {
  try {
    const body = req.body ?? {};
    const password = requireString(body.password, 'Password', { max: 128 });

    if (body.abha_id) {
      // A password can never stand in for ABDM ownership of an ABHA number.
      return res.status(400).json({
        error: 'ABHA sign-in must be completed through the ABDM OTP flow. Use "Login with ABHA" to verify your ABHA number.',
        code: 'ABHA_LOGIN_REQUIRES_OTP',
      });
    }

    if (!body.email) {
      throw new ApiError(400, 'Please provide your email address');
    }

    const user = findAccountByIdentifier(body.email, false);

    if (!user) {
      logAudit(req, 'auth.login_failed', { detail: 'email' });
      return res.status(401).json({ error: 'Invalid credentials. Please check your details and try again.' });
    }

    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      logAudit(req, 'auth.login_failed', { entity: 'user', entityId: user.id, detail: 'password' });
      return res.status(401).json({ error: 'Invalid credentials. Please check your details and try again.' });
    }

    if (user.status && user.status !== 'active') {
      return res.status(403).json({ error: 'This account has been deactivated. Please contact the clinic administrator.' });
    }

    const rawExpectedRole = body.expected_role ?? body.role;
    if (rawExpectedRole !== undefined && rawExpectedRole !== null && String(rawExpectedRole).trim() !== '') {
      const expectedRole = normalizeRoleInput(rawExpectedRole);
      if (!['patient', 'frontdesk', 'doctor'].includes(expectedRole)) {
        throw new ApiError(400, 'Invalid login module specified');
      }
      if (user.role !== expectedRole) {
        const roleLabels = { patient: 'Patient', frontdesk: 'Front Desk', doctor: 'Doctor' };
        logAudit(req, 'auth.login_role_mismatch', {
          entity: 'user',
          entityId: user.id,
          detail: `expected=${expectedRole},actual=${user.role}`,
        });
        return res.status(403).json({
          error: `This account belongs to the ${roleLabels[user.role] || user.role} module. Please select the ${roleLabels[user.role] || user.role} tab to sign in.`,
          code: 'ROLE_MISMATCH',
        });
      }
    }

    logAudit(req, 'auth.login', { entity: 'user', entityId: user.id, detail: 'email' });

    res.json({
      success: true,
      token: signSessionToken(user),
      user: serializeUser(user),
    });
  } catch (error) {
    handleError(res, error, 'auth/login');
  }
});

// ============ ABHA / ABDM ROUTES ============
const abdmBridge = createAbdmBridge({ abdm, db, env: process.env, logAudit });

function abhaDigits(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function resolveLoginIdentityInput(rawInput, { loginMethod = null, otpSystem = null } = {}) {
  const trimmed = requireString(rawInput, 'ABHA identifier', { max: 120 });
  const method = loginMethod ? String(loginMethod).trim().toLowerCase() : null;

  if (method === 'abha-address' || (!method && trimmed.includes('@'))) {
    if (!ABHA_ADDRESS_PATTERN.test(trimmed)) {
      throw new ApiError(400, 'Enter a valid ABHA address (e.g. name@sbx or name@abdm).');
    }
    return {
      loginHint: 'abha-address',
      otpSystem: otpSystem === 'aadhaar' ? 'aadhaar' : 'abdm',
      normalized: trimmed.toLowerCase(),
      isPhr: true,
    };
  }

  if (method === 'mobile') {
    const cleanMobile = abhaDigits(trimmed);
    if (cleanMobile.length !== 10) {
      throw new ApiError(400, 'Enter a valid 10-digit mobile number linked to your ABHA.');
    }
    return {
      loginHint: 'mobile',
      otpSystem: 'abdm',
      normalized: cleanMobile,
      isPhr: false,
    };
  }

  if (method === 'aadhaar') {
    const cleanAadhaar = requireAadhaarDigits(trimmed);
    return {
      loginHint: 'aadhaar',
      otpSystem: 'aadhaar',
      normalized: cleanAadhaar,
      isPhr: false,
    };
  }

  // Default: 14-digit ABHA number
  const normalizedAbha = normalizeAbha(trimmed, 'ABHA number');
  if (!ABHA_NUMBER_PATTERN.test(normalizedAbha)) {
    throw new ApiError(400, 'Enter a valid 14-digit ABHA number (XX-XXXX-XXXX-XXXX) or ABHA address (name@sbx).');
  }
  return {
    loginHint: 'abha-number',
    otpSystem: otpSystem === 'abdm' ? 'abdm' : 'aadhaar',
    normalized: normalizedAbha,
    isPhr: false,
  };
}

function requireAadhaarDigits(value) {
  const digitsOnly = abhaDigits(value);
  const vResult = validateAadhaar(digitsOnly);
  if (!vResult.valid) {
    throw new ApiError(400, vResult.error || 'Aadhaar number is invalid per UIDAI specifications.');
  }
  return vResult.clean;
}

function requireOtp(value) {
  const otp = requireString(value, 'OTP', { max: 12 }).trim();
  if (!/^\d{6}$/.test(otp)) {
    throw new ApiError(400, 'The OTP must be the 6-digit code sent by ABDM.');
  }
  return otp;
}

function createAbhaChallenge({ purpose, txnId, abhaId = null, userId = null, loginHint = null, otpSystem = null }) {
  db.prepare('DELETE FROM abha_otp_challenges WHERE expires_at < ?').run(Date.now() - 60_000);
  const id = uuidv4();
  const now = Date.now();
  db.prepare(`
    INSERT INTO abha_otp_challenges (id, purpose, abha_id, user_id, txn_id, login_hint, otp_system, attempts, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(id, purpose, abhaId, userId, txnId, loginHint, otpSystem, now, now + ABHA_CHALLENGE_TTL_MS);
  return id;
}

function loadAbhaChallenge(id, purpose, userId = null) {
  const row = userId
    ? db.prepare('SELECT * FROM abha_otp_challenges WHERE id = ? AND purpose = ? AND user_id = ?').get(id, purpose, userId)
    : db.prepare('SELECT * FROM abha_otp_challenges WHERE id = ? AND purpose = ?').get(id, purpose);

  if (!row) {
    throw new ApiError(400, 'This verification request is no longer valid. Please request a new OTP.');
  }
  if (row.consumed_at) {
    throw new ApiError(409, 'This verification has already been completed. Please request a new OTP.');
  }
  if (row.expires_at < Date.now()) {
    throw new ApiError(400, 'The OTP has expired. Please request a new one.');
  }
  return row;
}

function recordAbhaAttempt(req, challenge, error) {
  const attempts = Number(challenge.attempts || 0) + 1;
  const consumedAt = attempts >= ABHA_MAX_OTP_ATTEMPTS ? Date.now() : null;
  db.prepare('UPDATE abha_otp_challenges SET attempts = ?, consumed_at = ? WHERE id = ?')
    .run(attempts, consumedAt, challenge.id);
  logAudit(req, 'abha.otp_failed', {
    detail: `purpose=${challenge.purpose} attempt=${attempts} code=${error?.upstreamCode || error?.code || 'unknown'} requestId=${error?.requestId || ''}`,
  });
  return attempts;
}

function consumeAbhaChallenge(id, { profile = null, xToken = null } = {}) {
  const profileEnc = profile ? encryptPii(JSON.stringify(profile)) : null;
  const xTokenEnc = xToken ? encryptPii(xToken) : null;
  db.prepare(`
    UPDATE abha_otp_challenges
    SET consumed_at = ?,
        abha_profile_enc = COALESCE(?, abha_profile_enc),
        x_token_enc = COALESCE(?, x_token_enc)
    WHERE id = ?
  `).run(Date.now(), profileEnc, xTokenEnc, id);
}

function sendAbhaError(res, error, context) {
  if (error instanceof AbdmError) {
    return res.status(error.status || 502).json({
      error: error.message,
      code: error.code,
      ...(error.requestId ? { request_id: error.requestId } : {}),
      ...(error.missing ? { missing: error.missing } : {}),
      ...(error.upstreamStatus ? { upstream_status: error.upstreamStatus } : {}),
      ...(error.upstreamCode ? { upstream_code: error.upstreamCode } : {}),
      ...(!isProduction && error.upstreamDetails ? { details: error.upstreamDetails } : {}),
    });
  }
  return handleError(res, error, context);
}

function findPatientByUserId(userId) {
  return db.prepare(`
    SELECT u.*, p.abha_id, p.abha_address, p.aadhaar, p.pan, p.date_of_birth, p.gender, p.address,
           p.emergency_contact, p.abha_verified, p.abha_verified_at, p.abha_profile_json,
           p.abdm_x_token, p.abdm_x_token_expires_at, p.abdm_login_is_phr
    FROM users u
    JOIN patients p ON u.id = p.user_id
    WHERE u.id = ?
  `).get(userId);
}

function parsePatientAbhaProfile(patientRow) {
  if (!patientRow?.abha_profile_json) return null;
  const raw = decryptPii(patientRow.abha_profile_json);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function persistVerifiedAbhaToPatient(userId, { abhaNumber = null, abhaAddress = null, profile = null, xToken = null, expiresIn = 1200, isPhr = false }) {
  const normalizedNum = abhaNumber ? formatAbhaNumber(abhaNumber) : null;
  const normalizedAddr = abhaAddress ? String(abhaAddress).trim().toLowerCase() : null;
  const profileEnc = profile ? encryptPii(JSON.stringify(profile)) : null;
  const xTokenEnc = xToken ? encryptPii(xToken) : null;
  const xTokenExp = xToken ? Date.now() + (Number(expiresIn) > 0 ? Number(expiresIn) : 1200) * 1000 : null;

  db.prepare(`
    UPDATE patients
    SET abha_id = COALESCE(?, abha_id),
        abha_address = COALESCE(?, abha_address),
        abha_verified = 1,
        abha_verified_at = CURRENT_TIMESTAMP,
        abha_profile_json = COALESCE(?, abha_profile_json),
        abdm_x_token = COALESCE(?, abdm_x_token),
        abdm_x_token_expires_at = COALESCE(?, abdm_x_token_expires_at),
        abdm_login_is_phr = ?,
        date_of_birth = COALESCE(date_of_birth, ?),
        gender = COALESCE(NULLIF(gender, 'Other'), ?),
        address = COALESCE(address, ?),
        insurance_provider = COALESCE(insurance_provider, 'Ayushman Bharat / ABHA')
    WHERE user_id = ?
  `).run(
    normalizedNum,
    normalizedAddr,
    profileEnc,
    xTokenEnc,
    xTokenExp,
    isPhr ? 1 : 0,
    profile?.dateOfBirth || null,
    profile?.gender || null,
    profile?.address || null,
    userId
  );
}

function findExistingPatientByAbha({ abhaNumber = null, abhaAddress = null }) {
  const digitsOnly = abhaNumber ? abhaDigits(abhaNumber) : '';
  const addr = abhaAddress ? String(abhaAddress).trim().toLowerCase() : '';
  if (!digitsOnly && !addr) return null;
  return db.prepare(`
    SELECT p.*, u.id as uid, u.name, u.email, u.phone, u.status
    FROM patients p
    JOIN users u ON u.id = p.user_id
    WHERE (? != '' AND (p.abha_id = ? OR REPLACE(REPLACE(p.abha_id, '-', ''), ' ', '') = ?))
       OR (? != '' AND LOWER(p.abha_address) = LOWER(?))
  `).get(digitsOnly, abhaNumber || '', digitsOnly, addr, addr);
}

app.get('/api/abha/status', (req, res) => {
  res.json({ success: true, data: abdm.describe() });
});

app.post(
  '/api/abha/diagnostics/session',
  rateLimit({ label: 'abha-diag', windowMs: 15 * 60 * 1000, max: 15 }),
  async (req, res) => {
    try {
      if (isProduction) {
        return authenticateToken(req, res, async () => {
          if (!['doctor', 'frontdesk'].includes(req.user.role)) {
            return res.status(403).json({ error: 'Staff privileges required.' });
          }
          const result = await abdm.testSessionConnection();
          return res.json({ success: true, data: result });
        });
      }
      const result = await abdm.testSessionConnection();
      res.json({ success: true, data: result });
    } catch (error) {
      sendAbhaError(res, error, 'abha/diagnostics/session');
    }
  }
);

app.post(
  '/api/abha/address/search',
  rateLimit({ label: 'abha-address-search', windowMs: 15 * 60 * 1000, max: 20 }),
  async (req, res) => {
    try {
      const abhaAddress = requireString(req.body?.abha_address, 'ABHA address', { min: 3, max: 80 });
      const data = await abdm.searchAbhaAddress({ abhaAddress });
      res.json({ success: true, data });
    } catch (error) {
      sendAbhaError(res, error, 'abha/address/search');
    }
  }
);

app.post(
  '/api/abha/resend-otp',
  rateLimit({ label: 'abha-resend-otp', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const challengeId = requireString(req.body?.challenge_id, 'Challenge ID', { max: 80 });
      const challenge = db.prepare('SELECT * FROM abha_otp_challenges WHERE id = ?').get(challengeId);
      if (!challenge) {
        throw new ApiError(400, 'This verification session is invalid. Please start over.');
      }
      if (challenge.consumed_at) {
        throw new ApiError(409, 'This verification has already been completed.');
      }

      const currentResends = Number(challenge.resend_count || 0);
      if (currentResends >= 3) {
        throw new ApiError(429, 'Maximum OTP resend attempts (3) reached. Please wait or initiate a new request.');
      }

      const lastAttempt = challenge.last_resend_at ? Number(challenge.last_resend_at) : Number(challenge.created_at);
      const elapsed = Date.now() - lastAttempt;
      if (elapsed < 60_000) {
        const remaining = Math.ceil((60_000 - elapsed) / 1000);
        throw new ApiError(429, `Please wait ${remaining} second${remaining > 1 ? 's' : ''} before requesting another OTP.`);
      }

      const { txnId, message } = await abdm.resendOtp({
        txnId: challenge.txn_id,
        purpose: challenge.purpose,
        loginHint: challenge.login_hint,
        loginId: challenge.abha_id,
        otpSystem: challenge.otp_system,
      });

      const now = Date.now();
      const newResendCount = currentResends + 1;
      db.prepare(`
        UPDATE abha_otp_challenges
        SET txn_id = ?, resend_count = ?, last_resend_at = ?, expires_at = ?
        WHERE id = ?
      `).run(txnId || challenge.txn_id, newResendCount, now, now + ABHA_CHALLENGE_TTL_MS, challenge.id);

      logAudit(req, 'abha.otp_resent', {
        detail: `challenge=${challengeId} resendCount=${newResendCount}`,
      });

      res.json({
        success: true,
        data: {
          resendCount: newResendCount,
          maxResends: 3,
          cooldownSeconds: 60,
          expiresInSeconds: Math.floor(ABHA_CHALLENGE_TTL_MS / 1000),
          message: message || 'A fresh OTP has been requested from ABDM.',
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/resend-otp');
    }
  }
);

app.get(
  '/api/abha/address/suggestions',
  rateLimit({ label: 'abha-address-suggestions', windowMs: 15 * 60 * 1000, max: 20 }),
  async (req, res) => {
    try {
      const challengeId = req.query?.challenge_id;
      let txnId = req.query?.txn_id ? String(req.query.txn_id) : '';
      if (challengeId) {
        const row = db.prepare('SELECT txn_id FROM abha_otp_challenges WHERE id = ?').get(String(challengeId));
        if (row?.txn_id) txnId = row.txn_id;
      }
      if (!txnId) {
        throw new ApiError(400, 'An active ABHA enrollment challenge is required to request ABHA address suggestions.');
      }
      const data = await abdm.getAbhaAddressSuggestions({ txnId });
      res.json({ success: true, data });
    } catch (error) {
      sendAbhaError(res, error, 'abha/address/suggestions');
    }
  }
);

app.post(
  '/api/abha/address/check',
  rateLimit({ label: 'abha-address-check', windowMs: 15 * 60 * 1000, max: 30 }),
  async (req, res) => {
    try {
      const abhaAddress = requireString(req.body?.abha_address, 'ABHA address', { min: 3, max: 80 });
      const data = await abdm.checkAbhaAddressAvailability({ abhaAddress });
      res.json({ success: true, data });
    } catch (error) {
      sendAbhaError(res, error, 'abha/address/check');
    }
  }
);

app.post(
  '/api/abha/enroll/mobile-otp',
  rateLimit({ label: 'abha-mobile-otp', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const challengeId = requireString(req.body?.challenge_id, 'Challenge ID', { max: 80 });
      const mobileNumber = requireString(req.body?.mobile_number, 'Mobile number', { min: 10, max: 15 });
      const challenge = loadAbhaChallenge(challengeId, 'enroll');

      const data = await abdm.requestMobileOtp({ txnId: challenge.txn_id, mobileNumber });
      if (data?.txnId && data.txnId !== challenge.txn_id) {
        db.prepare('UPDATE abha_otp_challenges SET txn_id = ? WHERE id = ?').run(data.txnId, challenge.id);
      }
      res.json({ success: true, data: { txnId: data.txnId, message: data.message } });
    } catch (error) {
      sendAbhaError(res, error, 'abha/enroll/mobile-otp');
    }
  }
);

app.post(
  '/api/abha/enroll/verify-mobile-otp',
  rateLimit({ label: 'abha-verify-mobile-otp', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const challengeId = requireString(req.body?.challenge_id, 'Challenge ID', { max: 80 });
      const otp = requireOtp(req.body?.otp);
      const challenge = loadAbhaChallenge(challengeId, 'enroll');

      const data = await abdm.verifyMobileOtp({ txnId: challenge.txn_id, otp });
      if (data?.txnId && data.txnId !== challenge.txn_id) {
        db.prepare('UPDATE abha_otp_challenges SET txn_id = ? WHERE id = ?').run(data.txnId, challenge.id);
      }
      res.json({ success: true, data: { success: data.success, authResult: data.authResult, message: data.message } });
    } catch (error) {
      sendAbhaError(res, error, 'abha/enroll/verify-mobile-otp');
    }
  }
);

app.get(
  '/api/abha/profile',
  authenticateToken,
  requireRole(['patient']),
  async (req, res) => {
    try {
      const patient = findPatientByUserId(req.user.id);
      if (!patient) throw new ApiError(404, 'Patient record not found.');

      let profile = parsePatientAbhaProfile(patient);
      const storedXToken = patient.abdm_x_token ? decryptPii(patient.abdm_x_token) : null;
      const xTokenActive = Boolean(
        storedXToken && (!patient.abdm_x_token_expires_at || Number(patient.abdm_x_token_expires_at) > Date.now())
      );

      if (xTokenActive && req.query?.refresh === '1') {
        try {
          const liveProfile = await abdm.getProfile({
            token: storedXToken,
            isPhr: Boolean(patient.abdm_login_is_phr),
          });
          if (liveProfile) {
            profile = { ...profile, ...liveProfile };
            persistVerifiedAbhaToPatient(req.user.id, {
              abhaNumber: profile.abhaNumber || patient.abha_id,
              abhaAddress: profile.abhaAddress || patient.abha_address,
              profile,
              isPhr: Boolean(patient.abdm_login_is_phr),
            });
          }
        } catch (err) {
          if (err instanceof AbdmError && err.upstreamStatus === 401) {
            db.prepare('UPDATE patients SET abdm_x_token = NULL, abdm_x_token_expires_at = NULL WHERE user_id = ?').run(req.user.id);
          } else {
            throw err;
          }
        }
      }

      res.json({
        success: true,
        data: {
          abhaNumber: patient.abha_verified ? patient.abha_id : maskAbha(patient.abha_id),
          maskedAbha: maskAbha(patient.abha_id),
          abhaAddress: patient.abha_address || profile?.abhaAddress || null,
          abhaVerified: !!patient.abha_verified,
          abhaVerifiedAt: patient.abha_verified_at || null,
          hasActiveAbdmSession: xTokenActive,
          profile,
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/profile');
    }
  }
);

app.get(
  '/api/abha/profile/card',
  authenticateToken,
  requireRole(['patient']),
  async (req, res) => {
    try {
      const patient = findPatientByUserId(req.user.id);
      if (!patient || (!patient.abha_id && !patient.abha_address)) {
        throw new ApiError(404, 'No ABHA account is linked to this profile.');
      }
      const xToken = patient.abdm_x_token ? decryptPii(patient.abdm_x_token) : null;
      const data = await abdm.getAbhaCard({
        token: xToken,
        isPhr: Boolean(patient.abdm_login_is_phr),
      });
      res.json({ success: true, data });
    } catch (error) {
      sendAbhaError(res, error, 'abha/profile/card');
    }
  }
);

app.get(
  '/api/abha/profile/qr',
  authenticateToken,
  requireRole(['patient']),
  async (req, res) => {
    try {
      const patient = findPatientByUserId(req.user.id);
      if (!patient || (!patient.abha_id && !patient.abha_address)) {
        throw new ApiError(404, 'No ABHA account is linked to this profile.');
      }
      const xToken = patient.abdm_x_token ? decryptPii(patient.abdm_x_token) : null;
      const data = await abdm.getAbhaQrCode({ token: xToken });
      res.json({ success: true, data });
    } catch (error) {
      sendAbhaError(res, error, 'abha/profile/qr');
    }
  }
);

app.post(
  '/api/abha/login/request-otp',
  rateLimit({ label: 'abha-login-otp', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const rawIdentifier = req.body?.identifier ?? req.body?.abha_number ?? req.body?.abha_address ?? req.body?.mobile_number;
      const resolved = resolveLoginIdentityInput(rawIdentifier, {
        loginMethod: req.body?.login_method,
        otpSystem: req.body?.otp_system,
      });

      const otpReq = await abdm.requestLoginOtp({
        abhaNumber: resolved.loginHint === 'abha-number' ? resolved.normalized : null,
        abhaAddress: resolved.loginHint === 'abha-address' ? resolved.normalized : null,
        mobileNumber: resolved.loginHint === 'mobile' ? resolved.normalized : null,
        aadhaarNumber: resolved.loginHint === 'aadhaar' ? resolved.normalized : null,
        loginHint: resolved.loginHint,
        otpSystem: resolved.otpSystem,
      });

      const storedAbhaId = resolved.loginHint === 'aadhaar' ? null : resolved.normalized;
      const challengeId = createAbhaChallenge({
        purpose: 'login',
        txnId: otpReq.txnId,
        abhaId: storedAbhaId,
        loginHint: otpReq.loginHint,
        otpSystem: otpReq.otpSystem,
      });

      logAudit(req, 'abha.login_otp_requested', {
        detail: `hint=${otpReq.loginHint} system=${otpReq.otpSystem} id=${maskAbha(storedAbhaId || 'aadhaar')}`,
      });

      res.json({
        success: true,
        data: {
          challengeId,
          loginHint: otpReq.loginHint,
          otpSystem: otpReq.otpSystem,
          maskedAbha: storedAbhaId ? maskAbha(storedAbhaId) : 'XXXX-XXXX-' + resolved.normalized.slice(-4),
          expiresInSeconds: Math.floor(ABHA_CHALLENGE_TTL_MS / 1000),
          message: otpReq.message || 'An OTP was requested from ABDM.',
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/login/request-otp');
    }
  }
);

app.post(
  '/api/abha/login/verify',
  rateLimit({ label: 'abha-login-verify', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const challengeId = requireString(req.body?.challenge_id, 'Verification request', { max: 80 });
      const otp = requireOtp(req.body?.otp);
      const challenge = loadAbhaChallenge(challengeId, 'login');

      let verified;
      try {
        verified = await abdm.verifyLoginOtp({
          txnId: challenge.txn_id,
          otp,
          loginHint: challenge.login_hint || 'abha-number',
          otpSystem: challenge.otp_system || 'aadhaar',
        });
      } catch (error) {
        if (error instanceof AbdmError) {
          const attempts = recordAbhaAttempt(req, challenge, error);
          logAudit(req, 'abha.login_failed', {
            detail: `attempt=${attempts} code=${error.upstreamCode || error.code}`,
          });
        }
        throw error;
      }

      if (
        challenge.login_hint === 'abha-number' &&
        verified.profile?.abhaNumber &&
        challenge.abha_id &&
        abhaDigits(verified.profile.abhaNumber) !== abhaDigits(challenge.abha_id)
      ) {
        consumeAbhaChallenge(challenge.id);
        throw new ApiError(502, 'ABDM verified a different ABHA identity than the one requested, so the sign-in was rejected.');
      }

      const verifiedAbhaNumber = verified.profile?.abhaNumber || (challenge.login_hint === 'abha-number' ? challenge.abha_id : null);
      const verifiedAbhaAddress = verified.profile?.abhaAddress || (challenge.login_hint === 'abha-address' ? challenge.abha_id : null);
      const isPhr = challenge.login_hint === 'abha-address';

      consumeAbhaChallenge(challenge.id, { profile: verified.profile, xToken: verified.token });

      const matched = findExistingPatientByAbha({
        abhaNumber: verifiedAbhaNumber,
        abhaAddress: verifiedAbhaAddress,
      });

      if (!matched) {
        logAudit(req, 'abha.login_unlinked', { detail: maskAbha(verifiedAbhaNumber || verifiedAbhaAddress || '') });
        const proofToken = signAbhaProof(
          { abhaNumber: verifiedAbhaNumber, abhaAddress: verifiedAbhaAddress },
          { challengeId: challenge.id }
        );
        return res.status(404).json({
          error: 'ABDM verified this ABHA identity, but no ClinicOps patient account is linked to it yet. Create a patient account to link it.',
          code: 'ABHA_NOT_LINKED',
          verified_abha: maskAbha(verifiedAbhaNumber || verifiedAbhaAddress),
          abha_number: verifiedAbhaNumber,
          abha_address: verifiedAbhaAddress,
          verification_token: proofToken,
        });
      }

      if (matched.status && matched.status !== 'active') {
        return res.status(403).json({ error: 'This account has been deactivated. Please contact the clinic administrator.' });
      }

      persistVerifiedAbhaToPatient(matched.user_id, {
        abhaNumber: verifiedAbhaNumber,
        abhaAddress: verifiedAbhaAddress,
        profile: verified.profile,
        xToken: verified.token,
        expiresIn: verified.expiresIn,
        isPhr,
      });

      const updated = findPatientByUserId(matched.user_id);

      logAudit(req, 'abha.login', {
        entity: 'user',
        entityId: matched.user_id,
        detail: `abdm environment=${abdm.describe().environment} hint=${challenge.login_hint || 'abha-number'}`,
      });

      res.json({
        success: true,
        token: signSessionToken(updated),
        user: serializeUser(updated),
        abha: {
          verified: true,
          masked: maskAbha(updated.abha_id || updated.abha_address),
          abhaNumber: updated.abha_id,
          abhaAddress: updated.abha_address,
          profile: verified.profile,
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/login/verify');
    }
  }
);

app.post(
  '/api/abha/verify/request-otp',
  rateLimit({ label: 'abha-verify-otp', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const rawIdentifier = req.body?.identifier ?? req.body?.abha_number ?? req.body?.abha_address;
      const resolved = resolveLoginIdentityInput(rawIdentifier, {
        loginMethod: req.body?.login_method,
        otpSystem: req.body?.otp_system,
      });

      const existing = findExistingPatientByAbha({
        abhaNumber: resolved.loginHint === 'abha-number' ? resolved.normalized : null,
        abhaAddress: resolved.loginHint === 'abha-address' ? resolved.normalized : null,
      });
      if (existing) {
        return res.status(409).json({
          error: 'This ABHA identity is already linked to a ClinicOps account. Sign in with ABHA instead.',
          code: 'ABHA_ALREADY_LINKED',
          returningPatient: {
            name: existing.name,
            maskedEmail: existing.email ? existing.email.replace(/(.{2})(.*)(?=@)/, (_, a, b) => a + '*'.repeat(b.length)) : null,
            maskedPhone: existing.phone ? '******' + existing.phone.slice(-4) : null,
          },
        });
      }

      const otpReq = await abdm.requestLoginOtp({
        abhaNumber: resolved.loginHint === 'abha-number' ? resolved.normalized : null,
        abhaAddress: resolved.loginHint === 'abha-address' ? resolved.normalized : null,
        loginHint: resolved.loginHint,
        otpSystem: resolved.otpSystem,
      });
      const challengeId = createAbhaChallenge({
        purpose: 'verify',
        txnId: otpReq.txnId,
        abhaId: resolved.normalized,
        loginHint: otpReq.loginHint,
        otpSystem: otpReq.otpSystem,
      });

      logAudit(req, 'abha.verify_otp_requested', { detail: maskAbha(resolved.normalized) });

      res.json({
        success: true,
        data: {
          challengeId,
          loginHint: otpReq.loginHint,
          otpSystem: otpReq.otpSystem,
          maskedAbha: maskAbha(resolved.normalized),
          expiresInSeconds: Math.floor(ABHA_CHALLENGE_TTL_MS / 1000),
          message: otpReq.message || 'An OTP was requested from ABDM.',
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/verify/request-otp');
    }
  }
);

app.post(
  '/api/abha/verify/verify',
  rateLimit({ label: 'abha-verify-otp-check', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const challengeId = requireString(req.body?.challenge_id, 'Verification request', { max: 80 });
      const otp = requireOtp(req.body?.otp);
      const challenge = loadAbhaChallenge(challengeId, 'verify');

      let verified;
      try {
        verified = await abdm.verifyLoginOtp({
          txnId: challenge.txn_id,
          otp,
          loginHint: challenge.login_hint || 'abha-number',
          otpSystem: challenge.otp_system || 'aadhaar',
        });
      } catch (error) {
        if (error instanceof AbdmError) recordAbhaAttempt(req, challenge, error);
        throw error;
      }

      if (
        challenge.login_hint === 'abha-number' &&
        verified.profile?.abhaNumber &&
        abhaDigits(verified.profile.abhaNumber) !== abhaDigits(challenge.abha_id)
      ) {
        consumeAbhaChallenge(challenge.id);
        throw new ApiError(502, 'ABDM verified a different ABHA identity than the one requested, so the verification was rejected.');
      }

      const verifiedAbhaNumber = verified.profile?.abhaNumber || (challenge.login_hint === 'abha-number' ? challenge.abha_id : null);
      const verifiedAbhaAddress = verified.profile?.abhaAddress || (challenge.login_hint === 'abha-address' ? challenge.abha_id : null);

      consumeAbhaChallenge(challenge.id, { profile: verified.profile, xToken: verified.token });

      const existing = findExistingPatientByAbha({
        abhaNumber: verifiedAbhaNumber,
        abhaAddress: verifiedAbhaAddress,
      });
      if (existing) {
        return res.status(409).json({
          error: 'This ABHA identity is already linked to a ClinicOps account. Sign in with ABHA instead.',
          code: 'ABHA_ALREADY_LINKED',
          returningPatient: {
            name: existing.name,
            maskedEmail: existing.email ? existing.email.replace(/(.{2})(.*)(?=@)/, (_, a, b) => a + '*'.repeat(b.length)) : null,
            maskedPhone: existing.phone ? '******' + existing.phone.slice(-4) : null,
          },
        });
      }

      logAudit(req, 'abha.verified', { detail: maskAbha(verifiedAbhaNumber || verifiedAbhaAddress) });

      res.json({
        success: true,
        data: {
          abhaNumber: verifiedAbhaNumber,
          abhaAddress: verifiedAbhaAddress,
          name: verified.profile?.name || null,
          gender: verified.profile?.gender || null,
          dateOfBirth: verified.profile?.dateOfBirth || null,
          isNew: false,
          verificationToken: signAbhaProof(
            { abhaNumber: verifiedAbhaNumber, abhaAddress: verifiedAbhaAddress },
            { challengeId: challenge.id }
          ),
          expiresInSeconds: 10 * 60,
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/verify/verify');
    }
  }
);

app.post(
  '/api/abha/enroll/request-otp',
  rateLimit({ label: 'abha-enroll-otp', windowMs: 15 * 60 * 1000, max: 5 }),
  async (req, res) => {
    try {
      if (req.body?.consent !== true) {
        throw new ApiError(400, 'ABHA creation requires explicit consent to share Aadhaar details with ABDM.');
      }
      const aadhaarNumber = requireAadhaarDigits(req.body?.aadhaar_number);
      const { txnId, message } = await abdm.requestEnrollmentOtp({ aadhaarNumber });
      const challengeId = createAbhaChallenge({
        purpose: 'enroll',
        txnId,
        loginHint: 'aadhaar',
        otpSystem: 'aadhaar',
      });

      logAudit(req, 'abha.enroll_otp_requested', { detail: 'aadhaar' });

      res.json({
        success: true,
        data: {
          challengeId,
          txnId,
          expiresInSeconds: Math.floor(ABHA_CHALLENGE_TTL_MS / 1000),
          message: message || 'ABDM requested an Aadhaar OTP from UIDAI.',
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/enroll/request-otp');
    }
  }
);

app.post(
  '/api/abha/enroll/verify',
  rateLimit({ label: 'abha-enroll-verify', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const challengeId = requireString(req.body?.challenge_id, 'Verification request', { max: 80 });
      const otp = requireOtp(req.body?.otp);
      const challenge = loadAbhaChallenge(challengeId, 'enroll');

      let verified;
      try {
        verified = await abdm.verifyEnrollment({
          txnId: challenge.txn_id,
          otp,
          mobile: req.body?.mobile_number || null,
          preferredAbhaAddress: req.body?.preferred_abha_address || null,
          consentVersion: req.body?.consent_version || '1.4',
        });
      } catch (error) {
        if (error instanceof AbdmError) recordAbhaAttempt(req, challenge, error);
        throw error;
      }

      if (!verified.profile?.abhaNumber) {
        consumeAbhaChallenge(challenge.id);
        throw new ApiError(502, 'ABDM did not return an ABHA number, so the enrolment cannot be confirmed.');
      }

      consumeAbhaChallenge(challenge.id, { profile: verified.profile, xToken: verified.token });

      const abhaNumber = verified.profile.abhaNumber;
      const existingPatient = findExistingPatientByAbha({
        abhaNumber,
        abhaAddress: verified.profile.abhaAddress,
      });

      if (existingPatient) {
        return res.status(409).json({
          error: `This ABHA number is already linked to an existing ClinicOps account (${existingPatient.name}). Please sign in with ABHA instead of creating a duplicate account.`,
          code: 'ABHA_ALREADY_LINKED',
          returningPatient: {
            name: existingPatient.name,
            maskedEmail: existingPatient.email ? existingPatient.email.replace(/(.{2})(.*)(?=@)/, (_, a, b) => a + '*'.repeat(b.length)) : null,
            maskedPhone: existingPatient.phone ? '******' + existingPatient.phone.slice(-4) : null,
          },
        });
      }

      logAudit(req, 'abha.enroll_verified', {
        detail: `abha=${maskAbha(abhaNumber)} new=${verified.isNew === true}`,
      });

      res.json({
        success: true,
        data: {
          abhaNumber,
          abhaAddress: verified.profile.abhaAddress,
          name: verified.profile.name,
          gender: verified.profile.gender || null,
          dateOfBirth: verified.profile.dateOfBirth || null,
          isNew: verified.isNew,
          addressWarning: verified.addressWarning || null,
          verificationToken: signAbhaProof(verified.profile, { challengeId: challenge.id }),
          expiresInSeconds: 10 * 60,
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/enroll/verify');
    }
  }
);

app.post(
  '/api/abha/link/request-otp',
  authenticateToken,
  requireRole(['patient']),
  rateLimit({ label: 'abha-link-otp', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const rawIdentifier = req.body?.identifier ?? req.body?.abha_number ?? req.body?.abha_address;
      const resolved = resolveLoginIdentityInput(rawIdentifier, {
        loginMethod: req.body?.login_method,
        otpSystem: req.body?.otp_system,
      });

      const patient = findPatientByUserId(req.user.id);
      if (!patient) throw new ApiError(404, 'Patient profile not found for this account.');

      if (
        patient.abha_verified &&
        ((resolved.loginHint === 'abha-number' && patient.abha_id && patient.abha_id !== resolved.normalized) ||
          (resolved.loginHint === 'abha-address' && patient.abha_address && patient.abha_address.toLowerCase() !== resolved.normalized))
      ) {
        throw new ApiError(409, 'A different ABHA identity is already verified on this account. Contact the clinic administrator to change it.');
      }

      const owner = findExistingPatientByAbha({
        abhaNumber: resolved.loginHint === 'abha-number' ? resolved.normalized : null,
        abhaAddress: resolved.loginHint === 'abha-address' ? resolved.normalized : null,
      });
      if (owner && owner.user_id !== req.user.id) {
        throw new ApiError(409, 'This ABHA identity is already linked to another ClinicOps account.');
      }

      const otpReq = await abdm.requestLoginOtp({
        abhaNumber: resolved.loginHint === 'abha-number' ? resolved.normalized : null,
        abhaAddress: resolved.loginHint === 'abha-address' ? resolved.normalized : null,
        loginHint: resolved.loginHint,
        otpSystem: resolved.otpSystem,
      });
      const challengeId = createAbhaChallenge({
        purpose: 'link',
        txnId: otpReq.txnId,
        abhaId: resolved.normalized,
        userId: req.user.id,
        loginHint: otpReq.loginHint,
        otpSystem: otpReq.otpSystem,
      });

      logAudit(req, 'abha.link_otp_requested', { entity: 'user', entityId: req.user.id, detail: maskAbha(resolved.normalized) });

      res.json({
        success: true,
        data: {
          challengeId,
          loginHint: otpReq.loginHint,
          otpSystem: otpReq.otpSystem,
          maskedAbha: maskAbha(resolved.normalized),
          expiresInSeconds: Math.floor(ABHA_CHALLENGE_TTL_MS / 1000),
          message: otpReq.message || 'An OTP was requested from ABDM.',
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/link/request-otp');
    }
  }
);

app.post(
  '/api/abha/link/verify',
  authenticateToken,
  requireRole(['patient']),
  rateLimit({ label: 'abha-link-verify', windowMs: 15 * 60 * 1000, max: 10 }),
  async (req, res) => {
    try {
      const challengeId = requireString(req.body?.challenge_id, 'Verification request', { max: 80 });
      const otp = requireOtp(req.body?.otp);
      const challenge = loadAbhaChallenge(challengeId, 'link', req.user.id);

      let verified;
      try {
        verified = await abdm.verifyLoginOtp({
          txnId: challenge.txn_id,
          otp,
          loginHint: challenge.login_hint || 'abha-number',
          otpSystem: challenge.otp_system || 'aadhaar',
        });
      } catch (error) {
        if (error instanceof AbdmError) recordAbhaAttempt(req, challenge, error);
        throw error;
      }

      if (
        challenge.login_hint === 'abha-number' &&
        verified.profile?.abhaNumber &&
        abhaDigits(verified.profile.abhaNumber) !== abhaDigits(challenge.abha_id)
      ) {
        consumeAbhaChallenge(challenge.id);
        throw new ApiError(502, 'ABDM verified a different ABHA identity than the one requested, so the link was rejected.');
      }

      const verifiedAbhaNumber = verified.profile?.abhaNumber || (challenge.login_hint === 'abha-number' ? challenge.abha_id : null);
      const verifiedAbhaAddress = verified.profile?.abhaAddress || (challenge.login_hint === 'abha-address' ? challenge.abha_id : null);
      const isPhr = challenge.login_hint === 'abha-address';

      consumeAbhaChallenge(challenge.id, { profile: verified.profile, xToken: verified.token });

      const owner = findExistingPatientByAbha({
        abhaNumber: verifiedAbhaNumber,
        abhaAddress: verifiedAbhaAddress,
      });
      if (owner && owner.user_id !== req.user.id) {
        throw new ApiError(409, 'This ABHA identity is already linked to another ClinicOps account.');
      }

      persistVerifiedAbhaToPatient(req.user.id, {
        abhaNumber: verifiedAbhaNumber,
        abhaAddress: verifiedAbhaAddress,
        profile: verified.profile,
        xToken: verified.token,
        expiresIn: verified.expiresIn,
        isPhr,
      });

      const updated = findPatientByUserId(req.user.id);
      logAudit(req, 'abha.linked', { entity: 'user', entityId: req.user.id, detail: maskAbha(updated.abha_id || updated.abha_address) });

      res.json({
        success: true,
        user: serializeUser(updated),
        abha: {
          verified: true,
          masked: maskAbha(updated.abha_id || updated.abha_address),
          abhaNumber: updated.abha_id,
          abhaAddress: updated.abha_address,
          profile: verified.profile,
        },
      });
    } catch (error) {
      sendAbhaError(res, error, 'abha/link/verify');
    }
  }
);

abdmBridge.registerRoutes(app, { authenticateToken, requireRole });

/**
 * Issues a single-use reset code. The response is deliberately identical whether
 * or not the account exists, so the endpoint cannot be used to enumerate users.
 * Without an email/SMS provider configured the code is only available from the
 * server console (and, outside production, in the response for local testing).
 */app.post('/api/auth/forgot-password', rateLimit({ label: 'forgot', windowMs: 15 * 60 * 1000, max: 5 }), (req, res) => {
  try {
    const body = req.body ?? {};
    const identifier = requireString(body.identifier, 'Email or ABHA number', { max: 160 });
    const isAbha = Boolean(body.is_abha);

    const baseResponse = {
      success: true,
      delivery: RESET_DELIVERY,
      message: 'If those details match a registered account, a reset code has been issued. It expires in 15 minutes.',
    };

    const user = findAccountByIdentifier(identifier, isAbha);

    if (user && !recoveryDetailsMatch(user, body)) {
      logAudit(req, 'password_reset.rejected', { entity: 'user', entityId: user.id, detail: 'recovery details did not match' });
      return res.json(baseResponse);
    }

    if (!user) {
      logAudit(req, 'password_reset.rejected', { detail: 'no matching account' });
      return res.json(baseResponse);
    }

    const code = generateResetCode();
    const tokenHash = hashResetCode(code);

    const issueCode = db.transaction(() => {
      db.prepare(`UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL`)
        .run(user.id);
      db.prepare(`INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`)
        .run(uuidv4(), user.id, tokenHash, Date.now() + RESET_CODE_TTL_MS);
    });
    issueCode();

    if (RESET_DELIVERY === 'console') {
      console.warn(`[clinicops] password reset code for ${user.email} (expires in 15 minutes): ${code}`);
      if (!isProduction) {
        baseResponse.devCode = code;
        baseResponse.warning = 'No email or SMS provider is configured on this server, so the reset code is returned directly. This is development behaviour only.';
      }
    }

    logAudit(req, 'password_reset.requested', { entity: 'user', entityId: user.id, detail: `delivery=${RESET_DELIVERY}` });
    res.json(baseResponse);
  } catch (error) {
    handleError(res, error, 'auth/forgot-password');
  }
});

app.post('/api/auth/reset-password', rateLimit({ label: 'reset', windowMs: 15 * 60 * 1000, max: 10 }), async (req, res) => {
  try {
    const body = req.body ?? {};
    const supplied = requireString(body.code ?? body.token, 'Reset code', { max: 64 });
    const password = requirePassword(body.new_password);

    const row = db.prepare('SELECT * FROM password_reset_tokens WHERE token_hash = ?').get(hashResetCode(supplied));
    const account = row ? db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(row.user_id) : null;

    if (!row || !account || row.used_at || row.expires_at < Date.now()) {
      logAudit(req, 'password_reset.rejected', { detail: 'invalid or expired code' });
      throw new ApiError(400, 'This reset code is invalid or has expired. Please request a new one.');
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const applyReset = db.transaction(() => {
      db.prepare('UPDATE users SET password = ?, must_change_password = 0, password_user_set = 1 WHERE id = ?').run(hashedPassword, account.id);
      db.prepare('UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL')
        .run(account.id);
    });
    applyReset();

    logAudit(req, 'password_reset.completed', { entity: 'user', entityId: account.id });

    res.json({
      success: true,
      message: `Password reset successfully for ${account.name}. You may now sign in.`,
      email: account.email,
    });
  } catch (error) {
    handleError(res, error, 'auth/reset-password');
  }
});

app.post('/api/auth/change-password', authenticateToken, async (req, res) => {
  try {
    const body = req.body ?? {};
    const currentPassword = requireString(body.current_password, 'Current password', { max: 128 });
    const password = requirePassword(body.new_password);

    const user = db.prepare('SELECT id, password FROM users WHERE id = ?').get(req.user.id);
    if (!user) throw new ApiError(404, 'Account not found');

    if (!(await bcrypt.compare(currentPassword, user.password))) {
      throw new ApiError(401, 'Your current password is incorrect');
    }

    db.prepare('UPDATE users SET password = ?, must_change_password = 0, password_user_set = 1 WHERE id = ?')
      .run(await bcrypt.hash(password, 10), user.id);

    logAudit(req, 'password.changed', { entity: 'user', entityId: user.id });
    res.json({ success: true, message: 'Your password has been updated' });
  } catch (error) {
    handleError(res, error, 'auth/change-password');
  }
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  try {
    const user = db.prepare(`
      SELECT u.id, u.email, u.name, u.role, u.phone, u.specialty, u.department, u.must_change_password,
             p.abha_id, p.aadhaar, p.pan, p.date_of_birth, p.gender, p.address, p.emergency_contact, p.abha_verified
      FROM users u
      LEFT JOIN patients p ON u.id = p.user_id
      WHERE u.id = ?
    `).get(req.user.id);

    if (!user) {
      throw new ApiError(404, 'User not found');
    }

    res.json({ success: true, user: serializeUser(user) });
  } catch (error) {
    handleError(res, error, 'auth/me');
  }
});

// Helper to emit real-time clinic notifications (stored in SQLite)
function createClinicNotification({
  recipientId = null,
  recipientRole = null,
  senderId = null,
  senderName = null,
  senderRole = null,
  type = 'info',
  title,
  message,
  entityType = null,
  entityId = null,
}) {
  try {
    db.prepare(`
      INSERT INTO clinic_notifications (id, recipient_id, recipient_role, sender_id, sender_name, sender_role, type, title, message, entity_type, entity_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(uuidv4(), recipientId, recipientRole, senderId, senderName, senderRole, type, title, message, entityType, entityId);
  } catch {
    // Notifications must never break primary clinical transactions
  }
}

// Update authenticated user's permitted profile fields
app.put('/api/auth/profile', authenticateToken, (req, res) => {
  try {
    const body = req.body ?? {};
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!current) throw new ApiError(404, 'Account not found');

    const name = body.name !== undefined ? requireString(body.name, 'Full name', { max: 120 }) : current.name;
    const phone = body.phone !== undefined ? optionalString(body.phone, 'Contact number', { max: 24 }) : current.phone;
    const specialty =
      req.user.role === 'doctor' && body.specialty !== undefined
        ? optionalString(body.specialty, 'Specialization', { max: 120 })
        : current.specialty;
    const department =
      req.user.role !== 'patient' && body.department !== undefined
        ? optionalString(body.department, 'Department / Room', { max: 120 })
        : current.department;

    db.prepare(`
      UPDATE users
      SET name = ?, phone = ?, specialty = ?, department = ?
      WHERE id = ?
    `).run(name, phone, specialty, department, req.user.id);

    const updated = db.prepare(`
      SELECT u.*, p.abha_id, p.aadhaar, p.pan, p.date_of_birth, p.gender, p.address, p.emergency_contact, p.abha_verified
      FROM users u
      LEFT JOIN patients p ON u.id = p.user_id
      WHERE u.id = ?
    `).get(req.user.id);

    logAudit(req, 'profile.updated', { entity: 'user', entityId: req.user.id });
    res.json({ success: true, user: serializeUser(updated), message: 'Profile updated successfully' });
  } catch (error) {
    handleError(res, error, 'auth/profile');
  }
});

// ============ STAFF ACCOUNT ROUTES ============
app.post('/api/staff', authenticateToken, requireRole(['doctor']), rateLimit({ label: 'staff', windowMs: 60 * 60 * 1000, max: 25 }), async (req, res) => {
  try {
    const body = req.body ?? {};
    const name = requireString(body.name, 'Full name', { max: 120 });
    const email = requireEmail(body.email);
    const role = normalizeRoleInput(body.role);
    if (!STAFF_ROLES.includes(role)) {
      throw new ApiError(400, 'Staff role must be either doctor or frontdesk');
    }

    const phone = optionalString(body.phone, 'Phone number', { max: 24 });
    const specialty = optionalString(body.specialty, 'Specialty', { max: 120 });
    const department = optionalString(body.department, 'Department', { max: 120 });
    const password = body.password ? requirePassword(body.password) : generateTemporaryPassword();

    if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email)) {
      throw new ApiError(409, 'An account with this email address already exists');
    }

    const userId = uuidv4();
    db.prepare(`
      INSERT INTO users (id, email, password, name, role, phone, specialty, department, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(userId, email, await bcrypt.hash(password, 10), name, role, phone, specialty, department);

    logAudit(req, 'staff.created', { entity: 'user', entityId: userId, detail: `role=${role}` });

    res.json({
      success: true,
      user: { id: userId, email, name, role, phone, specialty, department },
      temporaryPassword: body.password ? undefined : password,
    });
  } catch (error) {
    handleError(res, error, 'staff/create');
  }
});

// Active Doctors list (safe, non-PII public clinical directory for authenticated users)
app.get('/api/doctors', authenticateToken, (req, res) => {
  try {
    const search = req.query.search ? String(req.query.search).trim() : '';
    const department = req.query.department ? String(req.query.department).trim() : '';
    let sql = `
      SELECT id, name, specialty, department, email
      FROM users
      WHERE role = 'doctor'
        AND COALESCE(status, 'active') = 'active'
        AND LOWER(email) != 'admin@clinicops.com'
    `;
    const params = [];
    if (search) {
      sql += ` AND (LOWER(name) LIKE ? OR LOWER(COALESCE(specialty, '')) LIKE ? OR LOWER(COALESCE(department, '')) LIKE ?)`;
      const term = `%${search.toLowerCase()}%`;
      params.push(term, term, term);
    }
    if (department) {
      sql += ` AND (LOWER(COALESCE(specialty, '')) LIKE ? OR LOWER(COALESCE(department, '')) LIKE ?)`;
      const deptTerm = `%${department.toLowerCase()}%`;
      params.push(deptTerm, deptTerm);
    }
    sql += ` ORDER BY CASE WHEN id = 'u-cooper' THEN 0 ELSE 1 END, name ASC`;

    const doctors = db.prepare(sql).all(...params).map((doc) => ({
      ...doc,
      consultation_hours: '09:00 AM – 06:30 PM IST',
      available_days: 'Mon – Sat',
      slot_duration_minutes: 15,
      opd_slots: OPD_TIME_SLOTS,
    }));
    res.json({ success: true, doctors });
  } catch (error) {
    handleError(res, error, 'doctors/list');
  }
});

// Real-time Doctor Slot Availability (non-PII booked vs open slots per doctor & date)
app.get('/api/doctors/availability', authenticateToken, (req, res) => {
  try {
    const doctorId = requireString(req.query.doctor_id, 'Doctor', { max: 64 });
    const date = requireDate(req.query.date || new Date().toISOString().split('T')[0], 'Date');
    const excludeAppointmentId = req.query.exclude_appointment_id
      ? String(req.query.exclude_appointment_id).trim()
      : null;

    const doctor = db.prepare(`
      SELECT id, name, specialty, department
      FROM users
      WHERE id = ? AND role = 'doctor' AND COALESCE(status, 'active') = 'active'
    `).get(doctorId);
    if (!doctor) {
      throw new ApiError(404, 'The selected doctor does not exist');
    }

    let bookedSql = `
      SELECT appointment_time
      FROM appointments
      WHERE doctor_id = ? AND appointment_date = ? AND status != 'cancelled'
    `;
    const params = [doctorId, date];
    if (excludeAppointmentId) {
      bookedSql += ` AND id != ?`;
      params.push(excludeAppointmentId);
    }

    const bookedRows = db.prepare(bookedSql).all(...params);
    const bookedTimes = new Set(bookedRows.map((r) => String(r.appointment_time || '').trim()));

    // Merge standard OPD slots + any custom booked times so UI always reflects truth
    const allSlotTimes = Array.from(new Set([...OPD_TIME_SLOTS, ...Array.from(bookedTimes)])).sort();
    const slots = allSlotTimes.map((time24) => {
      const isBooked = bookedTimes.has(time24);
      return {
        time: time24,
        label: formatTime12hServer(time24),
        available: !isBooked,
        status: isBooked ? 'booked' : 'available',
      };
    });

    res.json({
      success: true,
      doctor: {
        id: doctor.id,
        name: doctor.name,
        specialty: doctor.specialty,
        department: doctor.department,
        consultation_hours: '09:00 AM – 06:30 PM IST',
      },
      date,
      slots,
    });
  } catch (error) {
    handleError(res, error, 'doctors/availability');
  }
});

// Care Team directory (doctors + front desk staff with live operational queue counts, zero duplicates)
app.get('/api/care-team', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const staff = db.prepare(`
      SELECT u.id, u.name, u.role, u.specialty, u.department, u.email, u.phone, COALESCE(u.status, 'active') as status,
        (SELECT COUNT(*) FROM queue q WHERE q.doctor_id = u.id AND q.status IN ('waiting', 'called', 'in-progress')) as active_queue_count,
        (SELECT COUNT(*) FROM appointments a WHERE a.doctor_id = u.id AND a.appointment_date = ? AND a.status != 'cancelled') as today_appointments
      FROM users u
      WHERE u.role IN ('doctor', 'frontdesk')
        AND COALESCE(u.status, 'active') = 'active'
        AND LOWER(u.email) != 'admin@clinicops.com'
      ORDER BY CASE WHEN u.role = 'frontdesk' THEN 0 ELSE 1 END, u.name ASC
    `).all(today);

    res.json({ success: true, staff });
  } catch (error) {
    handleError(res, error, 'care-team/list');
  }
});

// ============ PATIENT ROUTES ============
app.get('/api/patients', authenticateToken, requireRole(['frontdesk', 'doctor']), (req, res) => {
  try {
    const search = req.query.search || '';
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;

    let whereClause = `WHERE u.role = 'patient'`;
    const params = [];

    // Doctors only see patients linked to them via appointments, queue, or consultations
    if (req.user.role === 'doctor') {
      whereClause += `
        AND (
          EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = u.id AND a.doctor_id = ?)
          OR EXISTS (SELECT 1 FROM queue q WHERE q.patient_id = u.id AND q.doctor_id = ?)
          OR EXISTS (SELECT 1 FROM consultations c WHERE c.patient_id = u.id AND c.doctor_id = ?)
        )
      `;
      params.push(req.user.id, req.user.id, req.user.id);
    }

    if (search) {
      whereClause += ` AND (u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR u.id LIKE ? OR p.abha_id LIKE ?)`;
      const searchParam = `%${search}%`;
      params.push(searchParam, searchParam, searchParam, searchParam, searchParam);
    }

    const query = `
      SELECT u.id, u.name, u.email, u.phone, u.role, 
             p.date_of_birth, p.gender, p.address, p.emergency_contact,
             p.blood_type, p.allergies, p.medical_history, p.registration_date,
             p.abha_id, p.abha_verified, p.aadhaar, p.pan
      FROM users u
      LEFT JOIN patients p ON u.id = p.user_id
      ${whereClause}
      ORDER BY u.name ASC
      LIMIT ? OFFSET ?
    `;

    const patients = db.prepare(query).all(...params, limit, offset).map((patient) => ({
      ...patient,
      abha_id: maskAbha(patient.abha_id),
      abha_verified: !!patient.abha_verified,
      aadhaar: maskAadhaar(patient.aadhaar),
      pan: maskPan(patient.pan),
    }));

    const countQuery = `
      SELECT COUNT(*) as total
      FROM users u
      LEFT JOIN patients p ON u.id = p.user_id
      ${whereClause}
    `;
    const countResult = db.prepare(countQuery).get(...params);

    res.json({
      success: true,
      patients,
      total: countResult.total
    });
  } catch (error) {
    handleError(res, error, 'patients/list');
  }
});

app.post('/api/patients', authenticateToken, requireRole(['frontdesk', 'doctor']), rateLimit({ label: 'patients', windowMs: 15 * 60 * 1000, max: 60 }), async (req, res) => {
  try {
    const body = req.body ?? {};
    const name = requireString(body.name, 'Patient name', { max: 120 });
    const phone = requireString(body.phone, 'Phone number', { max: 24 });
    const email = body.email ? requireEmail(body.email) : null;
    const dateOfBirth = body.date_of_birth ? requireDate(body.date_of_birth, 'Date of birth') : null;
    const gender = optionalString(body.gender, 'Gender', { max: 40 }) || 'Other';
    const address = optionalString(body.address, 'Address', { max: 300 });
    const emergencyContact = optionalString(body.emergency_contact, 'Emergency contact', { max: 24 });
    const bloodType = optionalString(body.blood_type, 'Blood group', { max: 8 });
    const allergies = optionalString(body.allergies, 'Allergies', { max: 500 });
    const medicalHistory = optionalString(body.medical_history, 'Medical history', { max: 2000 });
    const insuranceProvider = optionalString(body.insurance_provider, 'Insurance provider', { max: 120 }) || 'ABHA / PMJAY';
    const policyNumber = optionalString(body.policy_number, 'Policy number', { max: 60 });
    const abhaId = body.abha_id ? normalizeAbha(body.abha_id) : null;
    const aadhaar = body.aadhaar ? normalizeAadhaar(body.aadhaar) : null;
    const pan = body.pan ? normalizePan(body.pan) : null;

    const patientEmail = email
      || `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString().slice(-4)}@clinicops.local`;

    if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(patientEmail.toLowerCase())) {
      throw new ApiError(409, 'An account with this email already exists. Use a different address or leave it blank to auto-generate one.');
    }
    if (abhaId && db.prepare('SELECT id FROM patients WHERE abha_id = ?').get(abhaId)) {
      throw new ApiError(409, 'A patient with this ABHA number is already registered');
    }

    const userId = uuidv4();
    const patientId = uuidv4();
    const tempPassword = generateTemporaryPassword();
    const hashedPassword = await bcrypt.hash(tempPassword, 10);

    const createPatient = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, password, name, role, phone, must_change_password)
        VALUES (?, ?, ?, ?, 'patient', ?, 1)
      `).run(userId, patientEmail.toLowerCase(), hashedPassword, name, phone);

      db.prepare(`
        INSERT INTO patients (
          id, user_id, date_of_birth, gender, address, emergency_contact,
          blood_type, allergies, medical_history, insurance_provider, policy_number,
          abha_id, aadhaar, pan, consent_recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(
        patientId, userId, dateOfBirth, gender, address, emergencyContact,
        bloodType, allergies, medicalHistory, insuranceProvider, encryptPii(policyNumber),
        abhaId, encryptPii(aadhaar), encryptPii(pan)
      );

      db.prepare(`INSERT INTO user_points (id, user_id, total_points, game_points, learning_points, streak_days) VALUES (?, ?, 0, 0, 0, 0)`).run(uuidv4(), userId);
    });
    createPatient();

    logAudit(req, 'patient.created', { entity: 'patient', entityId: userId, detail: 'registered by staff' });

    res.json({
      success: true,
      patient: {
        id: userId,
        patient_record_id: patientId,
        name,
        email: patientEmail,
        phone,
        date_of_birth: dateOfBirth,
        gender,
        address,
        emergency_contact: emergencyContact,
        blood_type: bloodType,
        allergies,
        medical_history: medicalHistory,
        insurance_provider: insuranceProvider,
        policy_number: maskTrailing(policyNumber),
        abha_id: maskAbha(abhaId),
        abha_verified: false,
        aadhaar: maskAadhaar(encryptPii(aadhaar)),
        pan: maskPan(encryptPii(pan)),
        // Shown once so the front desk can hand it to the patient. Never logged.
        tempPassword,
        must_change_password: true,
      },
    });
  } catch (error) {
    handleError(res, error, 'patients/create');
  }
});

// ============ APPOINTMENT ROUTES ============
function nextQueueOrder() {
  const row = db.prepare(`SELECT COALESCE(MAX(queue_order), 0) as max_order FROM queue`).get();
  return (row?.max_order || 0) + 1;
}

app.get('/api/appointments', authenticateToken, (req, res) => {
  try {
    const { status, date, doctor_id, patient_id, type } = req.query;
    const user = req.user;

    let query = `
      SELECT a.*, 
             COALESCE(a.token, q.token) as token,
             COALESCE(a.room, d.department, 'Room 02') as room,
             COALESCE(a.department, d.specialty, a.type) as department,
             p.name as patient_name, p.email as patient_email, p.phone as patient_phone,
             d.name as doctor_name, d.specialty as doctor_specialty, d.department as doctor_department,
             q.id as queue_id, q.token as queue_token, q.status as queue_status
      FROM appointments a
      JOIN users p ON a.patient_id = p.id
      JOIN users d ON a.doctor_id = d.id
      LEFT JOIN queue q ON q.appointment_id = a.id
      WHERE 1=1
    `;

    const params = [];

    // Role-based filtering
    if (user.role === 'doctor') {
      query += ` AND a.doctor_id = ?`;
      params.push(user.id);
    } else if (user.role === 'patient') {
      query += ` AND a.patient_id = ?`;
      params.push(user.id);
    }

    if (status) {
      query += ` AND a.status = ?`;
      params.push(normalizeAppointmentStatus(String(status)));
    }

    if (date) {
      query += ` AND a.appointment_date = ?`;
      params.push(String(date));
    }

    if (doctor_id && user.role !== 'doctor') {
      query += ` AND a.doctor_id = ?`;
      params.push(String(doctor_id));
    }

    if (patient_id && user.role !== 'patient') {
      query += ` AND a.patient_id = ?`;
      params.push(String(patient_id));
    }

    if (type) {
      query += ` AND a.type = ?`;
      params.push(String(type));
    }

    query += ` ORDER BY a.appointment_date ASC, a.appointment_time ASC, a.created_at ASC`;

    const appointments = db.prepare(query).all(...params);
    res.json({ success: true, appointments });
  } catch (error) {
    handleError(res, error, 'appointments/list');
  }
});

app.post('/api/appointments', authenticateToken, requireRole(['frontdesk', 'patient']), (req, res) => {
  try {
    const body = req.body ?? {};
    const user = req.user;

    const patientId = requireString(body.patient_id, 'Patient', { max: 64 });
    const doctorId = requireString(body.doctor_id, 'Doctor', { max: 64 });
    const appointmentDate = requireDate(body.appointment_date, 'Appointment date');
    const appointmentTime = requireTime(body.appointment_time, 'Appointment time');
    const type = requireString(body.type, 'Appointment type', { max: 80 });
    const reason = optionalString(body.reason, 'Reason', { max: 500 });
    const notes = optionalString(body.notes, 'Notes', { max: 500 });
    const requestedStatus = body.status ? normalizeAppointmentStatus(body.status) : 'scheduled';
    if (!['scheduled', 'confirmed'].includes(requestedStatus) && !body.check_in_immediately) {
      throw new ApiError(400, 'New appointments must start as scheduled or confirmed');
    }

    if (user.role === 'patient' && user.id !== patientId) {
      throw new ApiError(403, 'Patients can only schedule appointments for themselves');
    }

    const patient = db.prepare(`SELECT id FROM users WHERE id = ? AND role = 'patient'`).get(patientId);
    if (!patient) throw new ApiError(404, 'The selected patient does not exist');

    const doctor = db.prepare(`SELECT id, name, specialty, department FROM users WHERE id = ? AND role = 'doctor'`).get(doctorId);
    if (!doctor) throw new ApiError(404, 'The selected doctor does not exist');

    // Prevent duplicate booking by same patient at the same doctor/date/time
    const duplicatePatientBooking = db.prepare(`
      SELECT id FROM appointments
      WHERE patient_id = ? AND doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status != 'cancelled'
    `).get(patientId, doctorId, appointmentDate, appointmentTime);
    if (duplicatePatientBooking) {
      throw new ApiError(409, 'You already have an active appointment with this doctor at the selected date and time.');
    }

    // Validate doctor availability (1 non-cancelled booking per slot unless cancelled)
    const slotConflict = db.prepare(`
      SELECT id FROM appointments
      WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status != 'cancelled'
    `).get(doctorId, appointmentDate, appointmentTime);
    if (slotConflict) {
      throw new ApiError(409, 'This time slot is already booked for the selected doctor. Please choose another time.');
    }

    // Also prevent a patient from booking two overlapping doctors at the exact same date & time
    const patientTimeOverlap = db.prepare(`
      SELECT id FROM appointments
      WHERE patient_id = ? AND appointment_date = ? AND appointment_time = ? AND status != 'cancelled'
    `).get(patientId, appointmentDate, appointmentTime);
    if (patientTimeOverlap) {
      throw new ApiError(409, 'This patient already has another appointment scheduled at the exact same date and time.');
    }

    const room = optionalString(body.room, 'Room', { max: 40 }) || doctor.department || 'Room 02';
    const department = optionalString(body.department, 'Department', { max: 80 }) || doctor.specialty || type;
    const preferredDepartment = optionalString(body.preferred_department, 'Preferred department', { max: 80 }) || department;
    const clinicId = optionalString(body.clinic_id, 'Clinic', { max: 64 }) || 'willow-main';
    const deptHint = [doctor.department, doctor.specialty, doctor.name, type].filter(Boolean).join(' ');

    const requestedTriageLevel = body.triage_level ? normalizeTriageLevel(body.triage_level) : null;
    const triageSymptoms = Array.isArray(body.triage_symptoms)
      ? body.triage_symptoms.map((s) => String(s).trim()).filter(Boolean).join(', ')
      : optionalString(body.triage_symptoms, 'Symptoms', { max: 500 });
    const symptomDuration = optionalString(body.symptom_duration, 'Symptom duration', { max: 100 });
    const triageNotes = optionalString(body.triage_notes, 'Triage notes', { max: 500 });
    const patientMedicalHistory = optionalString(body.medical_history, 'Medical history', { max: 500 });

    const triageResult = evaluateServerTriage({
      requestedLevel: requestedTriageLevel,
      reason: reason || notes || type,
      symptoms: triageSymptoms,
      medicalHistory: patientMedicalHistory,
      symptomDuration,
    });

    if (user.role === 'patient' && triageResult.isEmergency) {
      return res.status(400).json({
        success: false,
        code: 'EMERGENCY_TRIAGE_REDIRECT',
        error:
          'Emergency red-flag symptoms detected. Please call 108 / 112 or proceed immediately to the nearest Hospital Emergency Room for human clinical assessment rather than booking a routine appointment slot.',
      });
    }

    const priority =
      body.priority === 'urgent' || triageResult.level === 'urgent' || triageResult.level === 'emergency'
        ? 'urgent'
        : 'normal';
    const checkInImmediately = Boolean(body.check_in_immediately);
    const initialStatus = checkInImmediately ? 'checked-in' : requestedStatus;

    let tokenInfo;
    const appointmentId = uuidv4();

    const createAppointment = db.transaction(() => {
      if (checkInImmediately) {
        const activeQueue = db.prepare(
          `SELECT token FROM queue WHERE patient_id = ? AND status IN ('waiting', 'called', 'in-progress')`
        ).get(patientId);
        if (activeQueue) {
          throw new ApiError(409, `Patient already has an active queue token (${activeQueue.token}).`);
        }
      }

      tokenInfo = generateNextToken(deptHint, clinicId, patientId);

      db.prepare(`
        INSERT INTO appointments (
          id, patient_id, doctor_id, appointment_date, appointment_time, type, reason, status,
          token_number, token, room, department, clinic_id, checked_in, notes,
          triage_level, triage_symptoms, symptom_duration, triage_notes, preferred_department,
          triage_updated_by, triage_updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(
        appointmentId,
        patientId,
        doctorId,
        appointmentDate,
        appointmentTime,
        type,
        reason,
        initialStatus,
        tokenInfo.number,
        tokenInfo.token,
        room,
        department,
        clinicId,
        checkInImmediately ? 1 : 0,
        notes || reason,
        triageResult.level,
        triageSymptoms || null,
        symptomDuration || null,
        triageNotes || null,
        preferredDepartment || null,
        user.name
      );

      if (checkInImmediately) {
        const qId = uuidv4();
        const order = nextQueueOrder();
        db.prepare(`
          INSERT INTO queue (id, appointment_id, token, patient_id, doctor_id, department, priority, status, estimated_wait, queue_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', 15, ?)
        `).run(qId, appointmentId, tokenInfo.token, patientId, doctorId, department, priority, order);

        db.prepare(`
          INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
          VALUES (?, ?, ?, 'check_in', NULL, 'waiting', ?, 'Walk-in / immediate check-in')
        `).run(uuidv4(), qId, tokenInfo.token, user.id);
      }
    });
    createAppointment();

    const newAppointment = db.prepare(`
      SELECT a.*,
             COALESCE(a.token, q.token) as token,
             COALESCE(a.room, d.department, 'Room 02') as room,
             p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty,
             q.id as queue_id, q.status as queue_status
      FROM appointments a
      JOIN users p ON a.patient_id = p.id
      JOIN users d ON a.doctor_id = d.id
      LEFT JOIN queue q ON q.appointment_id = a.id
      WHERE a.id = ?
    `).get(appointmentId);

    logAudit(req, 'appointment.created', { entity: 'appointment', entityId: appointmentId, detail: `token=${tokenInfo.token}` });

    createClinicNotification({
      recipientId: doctorId,
      recipientRole: 'doctor',
      senderId: user.id,
      senderName: user.name,
      senderRole: user.role,
      type: checkInImmediately ? 'check_in' : 'appointment',
      title: checkInImmediately ? `Walk-in checked in (${tokenInfo.token})` : `New appointment (${tokenInfo.token})`,
      message: `${newAppointment.patient_name} booked for ${appointmentDate} at ${appointmentTime}${checkInImmediately ? ' and is waiting in your queue.' : '.'}`,
      entityType: 'appointment',
      entityId: appointmentId,
    });

    res.json({ success: true, appointment: newAppointment, token: tokenInfo.token });
  } catch (error) {
    handleError(res, error, 'appointments/create');
  }
});

// Reschedule appointment
app.put('/api/appointments/:id/reschedule', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};
    const appointmentDate = requireDate(body.appointment_date, 'Appointment date');
    const appointmentTime = requireTime(body.appointment_time, 'Appointment time');
    const notes = optionalString(body.notes, 'Notes', { max: 500 });

    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
    if (!appt) throw new ApiError(404, 'Appointment not found');
    assertAppointmentAccess(req.user, appt);

    if (appt.status === 'completed' || appt.status === 'cancelled') {
      throw new ApiError(400, `Cannot reschedule an appointment that is already ${appt.status}`);
    }

    const slotConflict = db.prepare(`
      SELECT id FROM appointments
      WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status != 'cancelled' AND id != ?
    `).get(appt.doctor_id, appointmentDate, appointmentTime, id);
    if (slotConflict) {
      throw new ApiError(409, 'This doctor time slot is already booked. Please choose another time.');
    }

    const patientOverlap = db.prepare(`
      SELECT id FROM appointments
      WHERE patient_id = ? AND appointment_date = ? AND appointment_time = ? AND status != 'cancelled' AND id != ?
    `).get(appt.patient_id, appointmentDate, appointmentTime, id);
    if (patientOverlap) {
      throw new ApiError(409, 'This patient already has another appointment at the selected date and time.');
    }

    db.prepare(`
      UPDATE appointments 
      SET appointment_date = ?,
          appointment_time = ?,
          status = 'scheduled',
          notes = COALESCE(?, notes),
          rescheduled_at = CURRENT_TIMESTAMP,
          reschedule_count = COALESCE(reschedule_count, 0) + 1
      WHERE id = ?
    `).run(appointmentDate, appointmentTime, notes, id);

    const updated = db.prepare(`
      SELECT a.*,
             COALESCE(a.token, q.token) as token,
             COALESCE(a.room, d.department, 'Room 02') as room,
             p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty
      FROM appointments a
      JOIN users p ON a.patient_id = p.id
      JOIN users d ON a.doctor_id = d.id
      LEFT JOIN queue q ON q.appointment_id = a.id
      WHERE a.id = ?
    `).get(id);

    logAudit(req, 'appointment.rescheduled', { entity: 'appointment', entityId: id, detail: `${appointmentDate} ${appointmentTime}` });

    createClinicNotification({
      recipientId: appt.doctor_id,
      recipientRole: 'doctor',
      senderId: req.user.id,
      senderName: req.user.name,
      senderRole: req.user.role,
      type: 'appointment',
      title: `Appointment rescheduled (${updated.token || appointmentTime})`,
      message: `${updated.patient_name}'s visit was rescheduled to ${appointmentDate} at ${appointmentTime}.`,
      entityType: 'appointment',
      entityId: id,
    });

    res.json({ success: true, appointment: updated });
  } catch (error) {
    handleError(res, error, 'appointments/reschedule');
  }
});

// Cancel appointment
app.put('/api/appointments/:id/cancel', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const reason = optionalString(req.body?.reason, 'Reason', { max: 300 });

    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
    if (!appt) throw new ApiError(404, 'Appointment not found');
    assertAppointmentAccess(req.user, appt);

    if (appt.status === 'completed') {
      throw new ApiError(400, 'Completed appointments cannot be cancelled');
    }

    const cancel = db.transaction(() => {
      db.prepare(`UPDATE appointments SET status = 'cancelled', notes = COALESCE(?, notes) WHERE id = ?`)
        .run(reason || 'Cancelled by user', id);
      const qRow = db.prepare(`SELECT id, token, status FROM queue WHERE appointment_id = ?`).get(id);
      if (qRow) {
        db.prepare(`UPDATE queue SET status = 'cancelled', completed_time = CURRENT_TIMESTAMP WHERE id = ?`).run(qRow.id);
        db.prepare(`
          INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
          VALUES (?, ?, ?, 'cancelled', ?, 'cancelled', ?, ?)
        `).run(uuidv4(), qRow.id, qRow.token, qRow.status, req.user.id, reason || 'Appointment cancelled');
      }
    });
    cancel();

    logAudit(req, 'appointment.cancelled', { entity: 'appointment', entityId: id, detail: reason || undefined });

    createClinicNotification({
      recipientId: appt.doctor_id,
      recipientRole: 'doctor',
      senderId: req.user.id,
      senderName: req.user.name,
      senderRole: req.user.role,
      type: 'cancellation',
      title: `Appointment cancelled (${appt.token || appt.appointment_time})`,
      message: `Visit scheduled for ${appt.appointment_date} at ${appt.appointment_time} was cancelled.${reason ? ` Reason: ${reason}` : ''}`,
      entityType: 'appointment',
      entityId: id,
    });

    res.json({ success: true, message: 'Appointment cancelled successfully' });
  } catch (error) {
    handleError(res, error, 'appointments/cancel');
  }
});

// Generate strictly sequential token endpoint (backed by atomic token_sequences table)
app.get('/api/tokens/next', authenticateToken, (req, res) => {
  try {
    const department = req.query.department || 'General Medicine';
    const clinicId = req.query.clinic_id || 'willow-main';
    const tokenInfo = generateNextToken(department, clinicId, req.user?.id || null);
    res.json({
      success: true,
      data: tokenInfo
    });
  } catch (err) {
    handleError(res, err, 'tokens/next');
  }
});

// Get persistent token history / audit log
app.get('/api/tokens/history', authenticateToken, (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const date = req.query.date || today;
    const history = db.prepare(`
      SELECT th.*, u.name as patient_name 
      FROM token_history th
      LEFT JOIN users u ON th.patient_id = u.id
      WHERE th.issued_date = ?
      ORDER BY th.created_at DESC
    `).all(date);
    res.json({ success: true, history });
  } catch (err) {
    handleError(res, err, 'tokens/history');
  }
});

// Check-in route to generate sequential token and enter queue
app.post('/api/queue/check-in', authenticateToken, (req, res) => {
  try {
    const body = req.body ?? {};
    const patientId = requireString(body.patient_id, 'Patient', { max: 64 });

    if (req.user.role === 'patient' && req.user.id !== patientId) {
      throw new ApiError(403, 'You can only check yourself in');
    }

    const patient = db.prepare(`SELECT id FROM users WHERE id = ? AND role = 'patient'`).get(patientId);
    if (!patient) throw new ApiError(404, 'The selected patient does not exist');

    const appointmentId = optionalString(body.appointment_id, 'Appointment', { max: 64 });
    let appt = null;
    if (appointmentId) {
      appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appointmentId);
      if (!appt) throw new ApiError(404, 'Appointment not found');
      if (appt.patient_id !== patientId) throw new ApiError(400, 'That appointment belongs to a different patient');
      if (appt.status === 'cancelled' || appt.status === 'completed') {
        throw new ApiError(400, `Cannot check in an appointment that is already ${appt.status}`);
      }
      if (req.user.role === 'doctor' && appt.doctor_id !== req.user.id) {
        throw new ApiError(403, 'You can only check in appointments assigned to you');
      }
    }

    const explicitPriority = body.priority === 'urgent' || body.priority === 'normal' ? body.priority : null;
    const priority = explicitPriority
      || (appt && ['urgent', 'emergency'].includes(String(appt.triage_level || '').toLowerCase()) ? 'urgent' : 'normal');
    const doctorId = appt?.doctor_id || optionalString(body.doctor_id, 'Doctor', { max: 64 });
    if (doctorId) {
      const doctor = db.prepare(`SELECT id, department, specialty, name FROM users WHERE id = ? AND role = 'doctor'`).get(doctorId);
      if (!doctor) throw new ApiError(404, 'The selected doctor does not exist');
    }

    // If this specific appointment already has a queue record, handle idempotently without creating duplicates
    if (appointmentId) {
      const existingForAppt = db.prepare(`
        SELECT q.*, p.name as patient_name, p.phone as patient_phone, d.name as doctor_name,
               COALESCE(d.department, a.room, 'Room 02') as room
        FROM queue q
        JOIN users p ON q.patient_id = p.id
        LEFT JOIN users d ON q.doctor_id = d.id
        LEFT JOIN appointments a ON q.appointment_id = a.id
        WHERE q.appointment_id = ?
      `).get(appointmentId);

      if (existingForAppt && ['waiting', 'called', 'in-progress'].includes(existingForAppt.status)) {
        return res.json({
          success: true,
          queueItem: existingForAppt,
          token: existingForAppt.token,
          message: 'Appointment already checked in to active queue'
        });
      }
    }

    const existing = db.prepare(`
      SELECT q.*, p.name as patient_name, p.phone as patient_phone, d.name as doctor_name,
             COALESCE(d.department, 'Room 02') as room
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      WHERE q.patient_id = ? AND q.status IN ('waiting', 'called', 'in-progress')
    `).get(patientId);

    if (existing) {
      if (!appointmentId || existing.appointment_id === appointmentId) {
        return res.json({ success: true, queueItem: existing, token: existing.token, message: 'Patient already has an active token in the queue' });
      }
      throw new ApiError(409, `Patient already has an active queue token (${existing.token}). Complete or cancel it before checking in another visit.`);
    }

    const doctorRow = doctorId
      ? db.prepare(`SELECT id, name, specialty, department FROM users WHERE id = ?`).get(doctorId)
      : null;
    const department = optionalString(body.department, 'Department', { max: 80 })
      || appt?.department
      || appt?.type
      || doctorRow?.specialty
      || 'General Practice';
    const deptHint = [doctorRow?.department, doctorRow?.specialty, doctorRow?.name, department].filter(Boolean).join(' ');

    const queueId = uuidv4();
    let assignedToken = null;
    let assignedTokenNum = null;

    const checkIn = db.transaction(() => {
      if (appt?.token) {
        const tokenUsedInQueue = db.prepare(`SELECT id FROM queue WHERE token = ?`).get(appt.token);
        if (!tokenUsedInQueue) {
          assignedToken = appt.token;
          assignedTokenNum = appt.token_number;
        }
      }

      if (!assignedToken) {
        const tokenInfo = generateNextToken(deptHint, appt?.clinic_id || 'willow-main', patientId);
        assignedToken = tokenInfo.token;
        assignedTokenNum = tokenInfo.number;
      }

      const order = nextQueueOrder();
      db.prepare(`
        INSERT INTO queue (id, appointment_id, token, patient_id, doctor_id, department, status, priority, estimated_wait, queue_order)
        VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, 15, ?)
      `).run(queueId, appointmentId, assignedToken, patientId, doctorId, department, priority, order);

      if (appointmentId) {
        db.prepare(`
          UPDATE appointments
          SET checked_in = TRUE,
              status = 'checked-in',
              token = COALESCE(token, ?),
              token_number = COALESCE(token_number, ?)
          WHERE id = ?
        `).run(assignedToken, assignedTokenNum, appointmentId);
      }

      db.prepare(`
        INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
        VALUES (?, ?, ?, 'check_in', NULL, 'waiting', ?, ?)
      `).run(uuidv4(), queueId, assignedToken, req.user.id, appointmentId ? `Checked in for appointment ${appointmentId}` : 'Walk-in check-in');
    });
    checkIn();

    const queueItem = db.prepare(`
      SELECT q.*, p.name as patient_name, p.phone as patient_phone, d.name as doctor_name,
             COALESCE(a.room, d.department, 'Room 02') as room,
             a.status as appointment_status, a.appointment_date, a.appointment_time, a.type as appointment_type
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      LEFT JOIN appointments a ON q.appointment_id = a.id
      WHERE q.id = ?
    `).get(queueId);

    logAudit(req, 'queue.check_in', { entity: 'queue', entityId: queueId, detail: `token=${assignedToken}` });

    if (doctorId) {
      createClinicNotification({
        recipientId: doctorId,
        recipientRole: 'doctor',
        senderId: req.user.id,
        senderName: req.user.name,
        senderRole: req.user.role,
        type: 'check_in',
        title: `Patient checked in (${assignedToken})`,
        message: `${queueItem.patient_name} checked in${priority === 'urgent' ? ' (URGENT)' : ''} and is waiting for ${queueItem.room}.`,
        entityType: 'queue',
        entityId: queueId,
      });
    }

    res.json({ success: true, queueItem, token: assignedToken });
  } catch (error) {
    handleError(res, error, 'queue/check-in');
  }
});

// Doctor consultation routes
app.get('/api/consultations', authenticateToken, (req, res) => {
  try {
    const user = req.user;
    if (user.role === 'frontdesk') {
      throw new ApiError(403, 'Clinical consultation notes are restricted to patients and their treating doctors');
    }

    const query = user.role === 'doctor'
      ? `SELECT c.*, p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty
         FROM consultations c
         JOIN users p ON c.patient_id = p.id
         JOIN users d ON c.doctor_id = d.id
         WHERE c.doctor_id = ?
         ORDER BY c.created_at DESC`
      : `SELECT c.*, p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty
         FROM consultations c
         JOIN users p ON c.patient_id = p.id
         JOIN users d ON c.doctor_id = d.id
         WHERE c.patient_id = ?
         ORDER BY c.created_at DESC`;

    const consultations = db.prepare(query).all(user.id);
    res.json({ success: true, consultations });
  } catch (error) {
    handleError(res, error, 'consultations/list');
  }
});

app.post('/api/consultations', authenticateToken, requireRole(['doctor']), (req, res) => {
  try {
    const body = req.body ?? {};
    const patientId = requireString(body.patient_id, 'Patient', { max: 64 });
    const appointmentIdInput = optionalString(body.appointment_id, 'Appointment', { max: 64 });
    const queueIdInput = optionalString(body.queue_id, 'Queue entry', { max: 64 });
    const statusInput = body.status === 'draft' ? 'draft' : 'completed';
    const chiefComplaint = optionalString(body.chief_complaint, 'Chief complaint', { max: 500 }) || '';
    const diagnosis = optionalString(body.diagnosis, 'Diagnosis', { max: 2000 }) || '';
    const observations = optionalString(body.observations, 'Observations', { max: 2000 }) || '';
    const prescription = optionalString(body.prescription, 'Prescription', { max: 2000 }) || '';
    const treatmentRecommendations = optionalString(body.treatment_recommendations, 'Treatment recommendations', { max: 2000 }) || '';
    const labOrders = optionalString(body.lab_orders, 'Lab orders', { max: 1000 }) || '';
    const vitals = optionalString(body.vitals, 'Vitals', { max: 500 }) || '';
    const notes = optionalString(body.notes, 'Notes', { max: 2000 }) || '';
    const followUpDate = body.follow_up_date ? requireDate(body.follow_up_date, 'Follow-up date') : null;

    if (statusInput === 'completed' && !diagnosis.trim()) {
      throw new ApiError(400, 'Diagnosis is required to sign and complete a consultation');
    }

    const doctorId = req.user.id;
    let resolvedAppointmentId = appointmentIdInput;

    if (queueIdInput) {
      const qRow = db.prepare('SELECT * FROM queue WHERE id = ?').get(queueIdInput);
      if (!qRow) throw new ApiError(404, 'Queue item not found');
      if (qRow.doctor_id && qRow.doctor_id !== doctorId) {
        throw new ApiError(403, 'That queue entry is assigned to another doctor');
      }
      if (qRow.patient_id !== patientId) {
        throw new ApiError(400, 'That queue entry belongs to a different patient');
      }
      if (!resolvedAppointmentId && qRow.appointment_id) {
        resolvedAppointmentId = qRow.appointment_id;
      }
    }

    if (resolvedAppointmentId) {
      const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(resolvedAppointmentId);
      if (!appt) throw new ApiError(404, 'Appointment not found');
      if (appt.doctor_id !== doctorId) throw new ApiError(403, 'That appointment is assigned to another doctor');
      if (appt.patient_id !== patientId) throw new ApiError(400, 'That appointment belongs to a different patient');
    }

    // Reuse an existing unsigned draft for this appointment if present
    const existingDraft = resolvedAppointmentId
      ? db.prepare(`SELECT id FROM consultations WHERE appointment_id = ? AND doctor_id = ? AND status = 'draft'`).get(resolvedAppointmentId, doctorId)
      : null;
    const consultationId = existingDraft?.id || uuidv4();

    const saveConsultation = db.transaction(() => {
      if (existingDraft) {
        db.prepare(`
          UPDATE consultations
          SET chief_complaint = ?, diagnosis = ?, observations = ?, prescription = ?,
              treatment_recommendations = ?, lab_orders = ?, vitals = ?, notes = ?,
              follow_up_date = ?, status = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          chiefComplaint, diagnosis, observations, prescription,
          treatmentRecommendations, labOrders, vitals, notes,
          followUpDate, statusInput, consultationId
        );
      } else {
        db.prepare(`
          INSERT INTO consultations (id, appointment_id, patient_id, doctor_id, chief_complaint, diagnosis, observations, prescription, treatment_recommendations, lab_orders, vitals, notes, follow_up_date, status, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `).run(
          consultationId, resolvedAppointmentId, patientId, doctorId,
          chiefComplaint, diagnosis, observations, prescription,
          treatmentRecommendations, labOrders, vitals, notes,
          followUpDate, statusInput
        );
      }

      const targetQueue = queueIdInput
        ? db.prepare(`SELECT * FROM queue WHERE id = ?`).get(queueIdInput)
        : (resolvedAppointmentId ? db.prepare(`SELECT * FROM queue WHERE appointment_id = ?`).get(resolvedAppointmentId) : null);

      if (statusInput === 'completed') {
        if (resolvedAppointmentId) {
          db.prepare(`UPDATE appointments SET status = 'completed', notes = COALESCE(NULLIF(?, ''), notes) WHERE id = ?`)
            .run(diagnosis || 'Consultation completed', resolvedAppointmentId);
        }

        if (targetQueue) {
          db.prepare(`UPDATE queue SET status = 'completed', completed_time = CURRENT_TIMESTAMP WHERE id = ?`).run(targetQueue.id);
          db.prepare(`
            INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
            VALUES (?, ?, ?, 'completed', ?, 'completed', ?, 'Consultation completed and signed by doctor')
          `).run(uuidv4(), targetQueue.id, targetQueue.token, targetQueue.status, doctorId);
        }
      } else {
        if (resolvedAppointmentId) {
          db.prepare(`UPDATE appointments SET status = 'in-progress' WHERE id = ? AND status NOT IN ('completed', 'cancelled')`)
            .run(resolvedAppointmentId);
        }
        if (targetQueue && !['completed', 'cancelled'].includes(targetQueue.status)) {
          db.prepare(`UPDATE queue SET status = 'in-progress', started_time = COALESCE(started_time, CURRENT_TIMESTAMP) WHERE id = ?`)
            .run(targetQueue.id);
        }
      }
    });
    saveConsultation();

    logAudit(req, statusInput === 'draft' ? 'consultation.draft_saved' : 'consultation.completed', {
      entity: 'consultation',
      entityId: consultationId,
      detail: `patient=${patientId},status=${statusInput}`,
    });

    const createdConsultation = db.prepare(`
      SELECT c.*, p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty
      FROM consultations c
      JOIN users p ON c.patient_id = p.id
      JOIN users d ON c.doctor_id = d.id
      WHERE c.id = ?
    `).get(consultationId);

    res.json({ success: true, consultationId, consultation: createdConsultation });
  } catch (error) {
    handleError(res, error, 'consultations/create');
  }
});

// Update draft consultation or append clinical addendum to a completed consultation
app.put('/api/consultations/:id', authenticateToken, requireRole(['doctor']), (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};
    const existing = db.prepare('SELECT * FROM consultations WHERE id = ?').get(id);
    if (!existing) throw new ApiError(404, 'Consultation record not found');
    if (existing.doctor_id !== req.user.id) {
      throw new ApiError(403, 'You can only update consultations authored by you');
    }

    const existingStatus = existing.status || 'completed';

    if (existingStatus === 'completed') {
      const addendum = optionalString(body.addendum_note, 'Addendum note', { max: 1000 });
      if (!addendum) {
        throw new ApiError(
          409,
          'Signed consultation records cannot be directly modified. Submit a clinical addendum note instead.'
        );
      }
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
      const updatedNotes = [existing.notes, `[Addendum ${stamp} — ${req.user.name}]: ${addendum}`]
        .filter(Boolean)
        .join('\n');

      db.prepare(`UPDATE consultations SET notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(updatedNotes, id);

      logAudit(req, 'consultation.addendum', { entity: 'consultation', entityId: id });
    } else {
      const nextStatus = body.status === 'completed' ? 'completed' : 'draft';
      const chiefComplaint = body.chief_complaint !== undefined ? (optionalString(body.chief_complaint, 'Chief complaint', { max: 500 }) || '') : existing.chief_complaint;
      const diagnosis = body.diagnosis !== undefined ? (optionalString(body.diagnosis, 'Diagnosis', { max: 2000 }) || '') : existing.diagnosis;
      const observations = body.observations !== undefined ? (optionalString(body.observations, 'Observations', { max: 2000 }) || '') : existing.observations;
      const prescription = body.prescription !== undefined ? (optionalString(body.prescription, 'Prescription', { max: 2000 }) || '') : existing.prescription;
      const treatmentRecommendations = body.treatment_recommendations !== undefined ? (optionalString(body.treatment_recommendations, 'Treatment recommendations', { max: 2000 }) || '') : existing.treatment_recommendations;
      const labOrders = body.lab_orders !== undefined ? (optionalString(body.lab_orders, 'Lab orders', { max: 1000 }) || '') : existing.lab_orders;
      const vitals = body.vitals !== undefined ? (optionalString(body.vitals, 'Vitals', { max: 500 }) || '') : existing.vitals;
      const notes = body.notes !== undefined ? (optionalString(body.notes, 'Notes', { max: 2000 }) || '') : existing.notes;
      const followUpDate = body.follow_up_date !== undefined ? (body.follow_up_date ? requireDate(body.follow_up_date, 'Follow-up date') : null) : existing.follow_up_date;

      if (nextStatus === 'completed' && !String(diagnosis || '').trim()) {
        throw new ApiError(400, 'Diagnosis is required to sign and complete a consultation');
      }

      db.transaction(() => {
        db.prepare(`
          UPDATE consultations
          SET chief_complaint = ?, diagnosis = ?, observations = ?, prescription = ?,
              treatment_recommendations = ?, lab_orders = ?, vitals = ?, notes = ?,
              follow_up_date = ?, status = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          chiefComplaint, diagnosis, observations, prescription,
          treatmentRecommendations, labOrders, vitals, notes,
          followUpDate, nextStatus, id
        );

        if (nextStatus === 'completed' && existing.appointment_id) {
          db.prepare(`UPDATE appointments SET status = 'completed', notes = COALESCE(NULLIF(?, ''), notes) WHERE id = ?`)
            .run(diagnosis || 'Consultation completed', existing.appointment_id);
          const qRow = db.prepare(`SELECT * FROM queue WHERE appointment_id = ?`).get(existing.appointment_id);
          if (qRow) {
            db.prepare(`UPDATE queue SET status = 'completed', completed_time = CURRENT_TIMESTAMP WHERE id = ?`).run(qRow.id);
            db.prepare(`
              INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
              VALUES (?, ?, ?, 'completed', ?, 'completed', ?, 'Consultation completed and signed by doctor')
            `).run(uuidv4(), qRow.id, qRow.token, qRow.status, req.user.id);
          }
        }
      })();

      logAudit(req, nextStatus === 'completed' ? 'consultation.completed' : 'consultation.draft_saved', {
        entity: 'consultation',
        entityId: id,
      });
    }

    const updated = db.prepare(`
      SELECT c.*, p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty
      FROM consultations c
      JOIN users p ON c.patient_id = p.id
      JOIN users d ON c.doctor_id = d.id
      WHERE c.id = ?
    `).get(id);

    res.json({ success: true, consultation: updated });
  } catch (error) {
    handleError(res, error, 'consultations/update');
  }
});

app.get('/api/consultations/patient/:patientId', authenticateToken, (req, res) => {
  try {
    const { patientId } = req.params;

    if (req.user.role === 'frontdesk') {
      throw new ApiError(403, 'Clinical consultation notes are restricted to the patient and treating doctors');
    }
    if (req.user.role === 'patient' && req.user.id !== patientId) {
      throw new ApiError(403, 'You can only view your own medical records');
    }
    if (req.user.role === 'doctor') {
      const hasCareRelationship = db.prepare(`
        SELECT 1 FROM appointments WHERE patient_id = ? AND doctor_id = ?
        UNION ALL
        SELECT 1 FROM queue WHERE patient_id = ? AND doctor_id = ?
        UNION ALL
        SELECT 1 FROM consultations WHERE patient_id = ? AND doctor_id = ?
        LIMIT 1
      `).get(patientId, req.user.id, patientId, req.user.id, patientId, req.user.id);
      if (!hasCareRelationship) {
        throw new ApiError(403, 'You can only view clinical records for patients assigned to you');
      }
    }

    const consultations = db.prepare(`
      SELECT c.*, p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty
      FROM consultations c
      JOIN users p ON c.patient_id = p.id
      JOIN users d ON c.doctor_id = d.id
      WHERE c.patient_id = ?
        ${req.user.role === 'patient' ? "AND COALESCE(c.status, 'completed') = 'completed'" : ''}
      ORDER BY c.created_at DESC
    `).all(patientId);

    if (req.user.role !== 'patient') {
      logAudit(req, 'records.viewed', { entity: 'patient', entityId: patientId, detail: `count=${consultations.length}` });
    }

    res.json({ success: true, consultations });
  } catch (error) {
    handleError(res, error, 'consultations/by-patient');
  }
});

app.put('/api/appointments/:id/triage', authenticateToken, requireRole(['frontdesk', 'doctor']), (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
    if (!appt) {
      throw new ApiError(404, 'Appointment not found');
    }
    assertAppointmentAccess(req.user, appt);

    const triageLevel = normalizeTriageLevel(body.triage_level || 'routine');
    const triageSymptoms =
      body.triage_symptoms !== undefined
        ? (Array.isArray(body.triage_symptoms)
            ? body.triage_symptoms.map((s) => String(s).trim()).filter(Boolean).join(', ')
            : optionalString(body.triage_symptoms, 'Symptoms', { max: 500 }))
        : appt.triage_symptoms;
    const symptomDuration =
      body.symptom_duration !== undefined
        ? optionalString(body.symptom_duration, 'Symptom duration', { max: 100 })
        : appt.symptom_duration;
    const triageNotes =
      body.triage_notes !== undefined
        ? optionalString(body.triage_notes, 'Triage notes', { max: 500 })
        : appt.triage_notes;
    const preferredDepartment =
      body.preferred_department !== undefined
        ? optionalString(body.preferred_department, 'Preferred department', { max: 80 })
        : appt.preferred_department;

    db.transaction(() => {
      db.prepare(`
        UPDATE appointments
        SET triage_level = ?,
            triage_symptoms = ?,
            symptom_duration = ?,
            triage_notes = ?,
            preferred_department = ?,
            triage_updated_by = ?,
            triage_updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        triageLevel,
        triageSymptoms || null,
        symptomDuration || null,
        triageNotes || null,
        preferredDepartment || null,
        req.user.name,
        id
      );

      // Sync queue priority if appointment has an active waiting/called queue record
      if (triageLevel === 'urgent' || triageLevel === 'emergency') {
        db.prepare(`
          UPDATE queue SET priority = 'urgent'
          WHERE appointment_id = ? AND status IN ('waiting', 'called')
        `).run(id);
      } else if (triageLevel === 'routine') {
        db.prepare(`
          UPDATE queue SET priority = 'normal'
          WHERE appointment_id = ? AND status IN ('waiting', 'called')
        `).run(id);
      }
    })();

    logAudit(req, 'appointment.triage_updated', { entity: 'appointment', entityId: id, detail: `triage=${triageLevel}` });

    const updated = db.prepare(`
      SELECT a.*,
             COALESCE(a.token, q.token) as token,
             COALESCE(a.room, d.department, 'Room 02') as room,
             p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty,
             q.id as queue_id, q.token as queue_token, q.status as queue_status
      FROM appointments a
      JOIN users p ON a.patient_id = p.id
      JOIN users d ON a.doctor_id = d.id
      LEFT JOIN queue q ON q.appointment_id = a.id
      WHERE a.id = ?
    `).get(id);

    res.json({ success: true, appointment: updated });
  } catch (error) {
    handleError(res, error, 'appointments/triage');
  }
});

app.put('/api/appointments/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};
    const user = req.user;

    const appointment = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
    if (!appointment) {
      throw new ApiError(404, 'Appointment not found');
    }
    assertAppointmentAccess(user, appointment);

    if (user.role === 'patient' && body.status && !['cancelled'].includes(String(body.status).toLowerCase())) {
      throw new ApiError(403, 'Patients cannot manually override clinical appointment status');
    }

    const status = body.status ? normalizeAppointmentStatus(body.status, 'Status') : null;
    const notes = body.notes !== undefined ? optionalString(body.notes, 'Notes', { max: 1000 }) : undefined;
    const nextDoctorId = body.doctor_id !== undefined ? requireString(body.doctor_id, 'Doctor', { max: 64 }) : undefined;
    const nextType = body.type !== undefined ? requireString(body.type, 'Visit type', { max: 80 }) : undefined;
    const nextReason = body.reason !== undefined ? optionalString(body.reason, 'Reason', { max: 500 }) : undefined;
    const nextRoom = body.room !== undefined ? optionalString(body.room, 'Room', { max: 40 }) : undefined;
    const nextDepartment = body.department !== undefined ? optionalString(body.department, 'Department', { max: 80 }) : undefined;

    if ((nextDoctorId || nextType || nextReason !== undefined || nextRoom || nextDepartment) && user.role !== 'frontdesk') {
      throw new ApiError(403, 'Only front desk staff can reassign or edit booking metadata');
    }

    if (nextDoctorId && nextDoctorId !== appointment.doctor_id) {
      const targetDoc = db.prepare(`SELECT id FROM users WHERE id = ? AND role = 'doctor'`).get(nextDoctorId);
      if (!targetDoc) throw new ApiError(404, 'The selected doctor does not exist');
      const slotConflict = db.prepare(`
        SELECT id FROM appointments
        WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ? AND status != 'cancelled' AND id != ?
      `).get(nextDoctorId, appointment.appointment_date, appointment.appointment_time, id);
      if (slotConflict) {
        throw new ApiError(409, 'The target doctor already has an appointment booked in this slot.');
      }
    }

    const updateFields = [];
    const params = [];

    if (status) {
      updateFields.push('status = ?');
      params.push(status);
      if (status === 'checked-in') {
        updateFields.push('checked_in = TRUE');
      }
    }

    if (notes !== undefined) {
      updateFields.push('notes = ?');
      params.push(notes);
    }
    if (nextDoctorId !== undefined) {
      updateFields.push('doctor_id = ?');
      params.push(nextDoctorId);
    }
    if (nextType !== undefined) {
      updateFields.push('type = ?');
      params.push(nextType);
    }
    if (nextReason !== undefined) {
      updateFields.push('reason = ?');
      params.push(nextReason);
    }
    if (nextRoom !== undefined) {
      updateFields.push('room = ?');
      params.push(nextRoom);
    }
    if (nextDepartment !== undefined) {
      updateFields.push('department = ?');
      params.push(nextDepartment);
    }

    if (updateFields.length === 0) {
      throw new ApiError(400, 'No fields to update');
    }

    params.push(id);

    const applyUpdate = db.transaction(() => {
      db.prepare(`
        UPDATE appointments 
        SET ${updateFields.join(', ')}
        WHERE id = ?
      `).run(...params);

      if (status === 'completed' || status === 'cancelled') {
        db.prepare(`
          UPDATE queue 
          SET status = ?,
              completed_time = CURRENT_TIMESTAMP
          WHERE appointment_id = ?
        `).run(status === 'completed' ? 'completed' : 'cancelled', id);
      } else if (status === 'in-progress') {
        db.prepare(`
          UPDATE queue
          SET status = 'in-progress',
              started_time = COALESCE(started_time, CURRENT_TIMESTAMP)
          WHERE appointment_id = ? AND status IN ('waiting', 'called')
        `).run(id);
      }
    });
    applyUpdate();

    logAudit(req, 'appointment.updated', { entity: 'appointment', entityId: id, detail: status ? `status=${status}` : 'details' });

    const updatedAppointment = db.prepare(`
      SELECT a.*,
             COALESCE(a.token, q.token) as token,
             COALESCE(a.room, d.department, 'Room 02') as room,
             p.name as patient_name, d.name as doctor_name, d.specialty as doctor_specialty,
             q.id as queue_id, q.token as queue_token, q.status as queue_status
      FROM appointments a
      JOIN users p ON a.patient_id = p.id
      JOIN users d ON a.doctor_id = d.id
      LEFT JOIN queue q ON q.appointment_id = a.id
      WHERE a.id = ?
    `).get(id);

    res.json({ success: true, appointment: updatedAppointment });
  } catch (error) {
    handleError(res, error, 'appointments/update');
  }
});

// ============ QUEUE ROUTES ============
const QUEUE_ORDER_BY = `
  CASE WHEN q.priority = 'urgent' THEN 0 ELSE 1 END ASC,
  CASE WHEN COALESCE(q.queue_order, 0) > 0 THEN q.queue_order ELSE 999999 END ASC,
  q.arrival_time ASC,
  q.id ASC
`;

app.get('/api/queue', authenticateToken, (req, res) => {
  try {
    const { status, doctor_id, department } = req.query;
    const user = req.user;

    let query = `
      SELECT q.*, 
             COALESCE(a.room, d.department, 'Room 02') as room,
             p.name as patient_name, p.phone as patient_phone,
             d.name as doctor_name, d.specialty as doctor_specialty,
             a.status as appointment_status, a.appointment_date, a.appointment_time, a.type as appointment_type
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      LEFT JOIN appointments a ON q.appointment_id = a.id
      WHERE 1=1
    `;

    const params = [];

    // Role-based filtering
    if (user.role === 'doctor') {
      query += ` AND q.doctor_id = ?`;
      params.push(user.id);
    } else if (user.role === 'patient') {
      query += ` AND q.patient_id = ?`;
      params.push(user.id);
    }

    if (status) {
      query += ` AND q.status = ?`;
      params.push(String(status));
    }

    if (doctor_id && user.role !== 'patient' && user.role !== 'doctor') {
      query += ` AND q.doctor_id = ?`;
      params.push(String(doctor_id));
    }

    if (department) {
      query += ` AND q.department = ?`;
      params.push(String(department));
    }

    query += ` ORDER BY ${QUEUE_ORDER_BY}`;

    const queue = db.prepare(query).all(...params);
    res.json({ success: true, queue });
  } catch (error) {
    handleError(res, error, 'queue/list');
  }
});

// Anonymized live waiting board (safe for Waiting Room screen across roles — exposes zero patient PII)
app.get('/api/queue/waiting-board', authenticateToken, (req, res) => {
  try {
    const board = db.prepare(`
      SELECT q.id, q.token, q.status, q.priority, q.department, q.estimated_wait, q.queue_order,
             COALESCE(a.room, d.department, 'Room 02') as room,
             d.name as doctor_name
      FROM queue q
      LEFT JOIN users d ON q.doctor_id = d.id
      LEFT JOIN appointments a ON q.appointment_id = a.id
      WHERE q.status IN ('waiting', 'called', 'in-progress')
      ORDER BY ${QUEUE_ORDER_BY}
    `).all();
    res.json({ success: true, board });
  } catch (error) {
    handleError(res, error, 'queue/waiting-board');
  }
});

app.post('/api/queue/call-next', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const user = req.user;
    const requestedDoctor = optionalString(req.body?.doctor_id, 'Doctor', { max: 64 });

    if (user.role === 'doctor' && requestedDoctor && requestedDoctor !== user.id) {
      throw new ApiError(403, 'A doctor can only call patients from their own queue');
    }

    const doctorFilter = user.role === 'doctor' ? user.id : requestedDoctor;
    let nextPatient = null;

    const callNext = db.transaction(() => {
      if (doctorFilter) {
        nextPatient = db.prepare(`
          SELECT * FROM queue q
          WHERE q.doctor_id = ? AND q.status = 'waiting'
          ORDER BY ${QUEUE_ORDER_BY}
          LIMIT 1
        `).get(doctorFilter);
      } else {
        nextPatient = db.prepare(`
          SELECT * FROM queue q
          WHERE q.status = 'waiting'
          ORDER BY ${QUEUE_ORDER_BY}
          LIMIT 1
        `).get();
      }

      if (!nextPatient) return;

      db.prepare(`
        UPDATE queue 
        SET status = 'called',
            called_time = CURRENT_TIMESTAMP,
            call_count = COALESCE(call_count, 0) + 1
        WHERE id = ?
      `).run(nextPatient.id);

      db.prepare(`
        INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
        VALUES (?, ?, ?, 'called', ?, 'called', ?, 'Called next patient in queue')
      `).run(uuidv4(), nextPatient.id, nextPatient.token, nextPatient.status, user.id);
    });
    callNext();

    if (!nextPatient) {
      return res.status(404).json({ error: 'No patients waiting' });
    }

    const updatedPatient = db.prepare(`
      SELECT q.*, p.name as patient_name, p.phone as patient_phone,
             d.name as doctor_name, COALESCE(a.room, d.department, 'Room 02') as room
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      LEFT JOIN appointments a ON q.appointment_id = a.id
      WHERE q.id = ?
    `).get(nextPatient.id);

    logAudit(req, 'queue.called_next', { entity: 'queue', entityId: nextPatient.id, detail: `token=${updatedPatient.token}` });

    res.json({
      success: true,
      patient: updatedPatient,
      sound: true
    });
  } catch (error) {
    handleError(res, error, 'queue/call-next');
  }
});

app.put('/api/queue/:id/status', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;
    const status = requireOneOf(req.body?.status, ['waiting', 'called', 'in-progress', 'completed', 'cancelled', 'paused'], 'Status');

    const queueItem = db.prepare('SELECT * FROM queue WHERE id = ?').get(id);
    if (!queueItem) {
      throw new ApiError(404, 'Queue item not found');
    }

    if (user.role === 'doctor' && queueItem.doctor_id !== user.id) {
      throw new ApiError(403, 'You can only update patients in your own queue');
    }

    const timestampColumn =
      status === 'called' ? 'called_time' :
        status === 'in-progress' ? 'started_time' :
          status === 'completed' ? 'completed_time' : null;

    const applyStatus = db.transaction(() => {
      let updateQuery = `UPDATE queue SET status = ?`;
      const params = [status];

      if (timestampColumn) {
        updateQuery += `, ${timestampColumn} = CURRENT_TIMESTAMP`;
      }
      if (status === 'called') {
        updateQuery += `, call_count = COALESCE(call_count, 0) + 1`;
      }

      updateQuery += ` WHERE id = ?`;
      params.push(id);

      db.prepare(updateQuery).run(...params);

      // Only advance appointment status on active clinical progression or cancellation;
      // do not overwrite existing appointment status when queue is called, waiting, or paused.
      if (queueItem.appointment_id && ['in-progress', 'completed', 'cancelled'].includes(status)) {
        db.prepare(`UPDATE appointments SET status = ? WHERE id = ?`).run(status, queueItem.appointment_id);
      }

      // Record in immutable queue audit log
      db.prepare(`
        INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
        VALUES (?, ?, ?, 'status_change', ?, ?, ?, ?)
      `).run(uuidv4(), id, queueItem.token, queueItem.status, status, user.id, req.body?.notes || `Status changed to ${status}`);
    });
    applyStatus();

    logAudit(req, 'queue.status_changed', { entity: 'queue', entityId: id, detail: `status=${status}` });

    const updatedQueueItem = db.prepare(`
      SELECT q.*, p.name as patient_name, d.name as doctor_name,
             COALESCE(a.room, d.department, 'Room 02') as room
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      LEFT JOIN appointments a ON q.appointment_id = a.id
      WHERE q.id = ?
    `).get(id);

    res.json({ success: true, queueItem: updatedQueueItem });
  } catch (error) {
    handleError(res, error, 'queue/status');
  }
});

// Requeue patient: restores status to 'waiting', preserves original token and patient record, places at end by default
app.post('/api/queue/:id/requeue', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;
    const note = optionalString(req.body?.note, 'Note', { max: 255 }) || 'Requeued to active waiting queue';

    const queueItem = db.prepare('SELECT * FROM queue WHERE id = ?').get(id);
    if (!queueItem) {
      throw new ApiError(404, 'Queue item not found');
    }
    if (user.role === 'doctor' && queueItem.doctor_id !== user.id) {
      throw new ApiError(403, 'You can only requeue patients in your own queue');
    }

    const previousStatus = queueItem.status;

    const requeueTx = db.transaction(() => {
      const order = nextQueueOrder();
      const requeuedTime = new Date().toISOString();
      db.prepare(`
        UPDATE queue 
        SET status = 'waiting',
            queue_order = ?,
            requeued_at = ?
        WHERE id = ?
      `).run(order, requeuedTime, id);

      if (queueItem.appointment_id) {
        const appt = db.prepare(`SELECT status FROM appointments WHERE id = ?`).get(queueItem.appointment_id);
        if (appt && (appt.status === 'cancelled' || appt.status === 'completed')) {
          db.prepare(`UPDATE appointments SET status = 'checked-in', checked_in = TRUE WHERE id = ?`).run(queueItem.appointment_id);
        }
      }

      db.prepare(`
        INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
        VALUES (?, ?, ?, 'requeue', ?, 'waiting', ?, ?)
      `).run(uuidv4(), id, queueItem.token, previousStatus, user.id, note);
    });
    requeueTx();

    logAudit(req, 'queue.requeued', { entity: 'queue', entityId: id, detail: `token=${queueItem.token}` });

    const updatedQueueItem = db.prepare(`
      SELECT q.*, p.name as patient_name, d.name as doctor_name,
             COALESCE(a.room, d.department, 'Room 02') as room
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      LEFT JOIN appointments a ON q.appointment_id = a.id
      WHERE q.id = ?
    `).get(id);

    res.json({ success: true, queueItem: updatedQueueItem, message: `Token ${queueItem.token} returned to waiting queue.` });
  } catch (error) {
    handleError(res, error, 'queue/requeue');
  }
});

// Call again: repeats call announcement for a called patient without creating a duplicate queue entry
app.post('/api/queue/:id/call-again', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    const queueItem = db.prepare('SELECT * FROM queue WHERE id = ?').get(id);
    if (!queueItem) {
      throw new ApiError(404, 'Queue item not found');
    }

    const callAgainTx = db.transaction(() => {
      db.prepare(`
        UPDATE queue 
        SET status = 'called', 
            called_time = CURRENT_TIMESTAMP,
            call_count = COALESCE(call_count, 0) + 1
        WHERE id = ?
      `).run(id);

      db.prepare(`
        INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
        VALUES (?, ?, ?, 'call_again', ?, 'called', ?, 'Voice announcement repeated')
      `).run(uuidv4(), id, queueItem.token, queueItem.status, user.id);
    });
    callAgainTx();

    const updatedPatient = db.prepare(`
      SELECT q.*, p.name as patient_name, d.name as doctor_name
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      WHERE q.id = ?
    `).get(id);

    logAudit(req, 'queue.call_again', { entity: 'queue', entityId: id, detail: `token=${queueItem.token}` });

    res.json({
      success: true,
      patient: updatedPatient,
      sound: true,
      message: `Announcement repeated for Token ${queueItem.token}`
    });
  } catch (error) {
    handleError(res, error, 'queue/call-again');
  }
});

// Update queue priority ('normal' | 'urgent')
app.put('/api/queue/:id/priority', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const { id } = req.params;
    const priority = requireOneOf(req.body?.priority, ['normal', 'urgent'], 'Priority');

    const item = db.prepare('SELECT * FROM queue WHERE id = ?').get(id);
    if (!item) throw new ApiError(404, 'Queue item not found');
    if (req.user.role === 'doctor' && item.doctor_id !== req.user.id) {
      throw new ApiError(403, 'You can only update priority in your own queue');
    }

    db.transaction(() => {
      db.prepare(`UPDATE queue SET priority = ? WHERE id = ?`).run(priority, id);
      db.prepare(`
        INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
        VALUES (?, ?, ?, 'priority_change', ?, ?, ?, ?)
      `).run(uuidv4(), id, item.token, item.priority, priority, req.user.id, `Priority set to ${priority}`);
    })();

    const updated = db.prepare(`
      SELECT q.*, p.name as patient_name, d.name as doctor_name,
             COALESCE(a.room, d.department, 'Room 02') as room
      FROM queue q
      JOIN users p ON q.patient_id = p.id
      LEFT JOIN users d ON q.doctor_id = d.id
      LEFT JOIN appointments a ON q.appointment_id = a.id
      WHERE q.id = ?
    `).get(id);

    res.json({ success: true, queueItem: updated });
  } catch (error) {
    handleError(res, error, 'queue/priority');
  }
});

// Move queue position (rearrange active waiting queue order using queue_order without altering tokens or arrival timestamps)
app.post('/api/queue/:id/move', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const { id } = req.params;
    const direction = requireOneOf(req.body?.direction, ['up', 'down', 'top', 'end'], 'Direction');

    const item = db.prepare('SELECT * FROM queue WHERE id = ?').get(id);
    if (!item) throw new ApiError(404, 'Queue item not found');
    if (req.user.role === 'doctor' && item.doctor_id !== req.user.id) {
      throw new ApiError(403, 'You can only reorder your own queue');
    }

    const moveTx = db.transaction(() => {
      const waitingItems = db.prepare(`
        SELECT q.id, q.priority, q.queue_order, q.arrival_time
        FROM queue q
        WHERE q.status = 'waiting'
        ORDER BY ${QUEUE_ORDER_BY}
      `).all();

      const idx = waitingItems.findIndex(w => w.id === id);
      if (idx === -1) {
        throw new ApiError(400, 'Only patients in waiting status can be reordered');
      }

      const reordered = [...waitingItems];
      if (direction === 'up' && idx > 0) {
        [reordered[idx - 1], reordered[idx]] = [reordered[idx], reordered[idx - 1]];
      } else if (direction === 'down' && idx < reordered.length - 1) {
        [reordered[idx + 1], reordered[idx]] = [reordered[idx], reordered[idx + 1]];
      } else if (direction === 'top') {
        const [moved] = reordered.splice(idx, 1);
        reordered.unshift(moved);
      } else if (direction === 'end') {
        const [moved] = reordered.splice(idx, 1);
        reordered.push(moved);
      }

      const updateOrderStmt = db.prepare('UPDATE queue SET queue_order = ? WHERE id = ?');
      reordered.forEach((row, positionIdx) => {
        updateOrderStmt.run(positionIdx + 1, row.id);
      });

      db.prepare(`
        INSERT INTO queue_audit_log (id, queue_id, token, action, previous_status, new_status, user_id, notes)
        VALUES (?, ?, ?, 'reordered', ?, ?, ?, ?)
      `).run(uuidv4(), id, item.token, item.status, item.status, req.user.id, `Moved ${direction} in waiting queue`);
    });
    moveTx();

    res.json({ success: true, message: `Queue position adjusted for Token ${item.token}` });
    if (item.doctor_id) {
      createClinicNotification({
        recipientId: item.doctor_id,
        recipientRole: 'doctor',
        senderId: req.user.id,
        senderName: req.user.name,
        senderRole: req.user.role,
        type: 'queue_update',
        title: `Queue updated (${item.token})`,
        message: `Token ${item.token} was moved ${direction} in the waiting queue.`,
        entityType: 'queue',
        entityId: id,
      });
    }
  } catch (error) {
    handleError(res, error, 'queue/move');
  }
});

// ============ CLINIC NOTIFICATIONS & INTERCOM MESSAGES ============
app.get('/api/notifications', authenticateToken, (req, res) => {
  try {
    const notifications = db.prepare(`
      SELECT *
      FROM clinic_notifications
      WHERE recipient_id = ? OR (recipient_id IS NULL AND recipient_role = ?)
      ORDER BY created_at DESC, rowid DESC
      LIMIT 40
    `).all(req.user.id, req.user.role);

    const unreadCount = notifications.filter((n) => !n.is_read).length;
    res.json({ success: true, notifications, unreadCount });
  } catch (error) {
    handleError(res, error, 'notifications/list');
  }
});

app.put('/api/notifications/read-all', authenticateToken, (req, res) => {
  try {
    db.prepare(`
      UPDATE clinic_notifications
      SET is_read = 1
      WHERE recipient_id = ? OR (recipient_id IS NULL AND recipient_role = ?)
    `).run(req.user.id, req.user.role);
    res.json({ success: true });
  } catch (error) {
    handleError(res, error, 'notifications/read-all');
  }
});

app.put('/api/notifications/:id/read', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    db.prepare(`
      UPDATE clinic_notifications
      SET is_read = 1
      WHERE id = ? AND (recipient_id = ? OR (recipient_id IS NULL AND recipient_role = ?))
    `).run(id, req.user.id, req.user.role);
    res.json({ success: true });
  } catch (error) {
    handleError(res, error, 'notifications/read');
  }
});

app.post('/api/notifications/message', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const body = req.body ?? {};
    const targetRole = normalizeRoleInput(body.recipient_role || (req.user.role === 'doctor' ? 'frontdesk' : 'doctor'));
    if (!['frontdesk', 'doctor'].includes(targetRole)) {
      throw new ApiError(400, 'Recipient role must be frontdesk or doctor');
    }
    const recipientId = optionalString(body.recipient_id, 'Recipient ID', { max: 64 }) || null;
    const messageText = requireString(body.message, 'Message', { max: 500 });
    const title = optionalString(body.title, 'Title', { max: 120 }) || (req.user.role === 'doctor' ? `Message from ${req.user.name}` : `Front Desk note (${req.user.name})`);

    const id = uuidv4();
    db.prepare(`
      INSERT INTO clinic_notifications (id, recipient_id, recipient_role, sender_id, sender_name, sender_role, type, title, message, entity_type, entity_id)
      VALUES (?, ?, ?, ?, ?, ?, 'intercom', ?, ?, 'user', ?)
    `).run(id, recipientId, targetRole, req.user.id, req.user.name, req.user.role, title, messageText, req.user.id);

    logAudit(req, 'intercom.sent', { entity: 'notification', entityId: id, detail: `to=${targetRole}` });
    const created = db.prepare('SELECT * FROM clinic_notifications WHERE id = ?').get(id);
    res.json({ success: true, notification: created });
  } catch (error) {
    handleError(res, error, 'notifications/message');
  }
});

// Get queue audit history
app.get('/api/queue/audit-history', authenticateToken, requireRole(['doctor', 'frontdesk']), (req, res) => {
  try {
    const queueId = req.query.queue_id;
    let query = `
      SELECT al.*, u.name as staff_name
      FROM queue_audit_log al
      LEFT JOIN users u ON al.user_id = u.id
      WHERE 1=1
    `;
    const params = [];
    if (queueId) {
      query += ` AND al.queue_id = ?`;
      params.push(queueId);
    }
    query += ` ORDER BY al.created_at DESC LIMIT 100`;

    const history = db.prepare(query).all(...params);
    res.json({ success: true, history });
  } catch (error) {
    handleError(res, error, 'queue/audit-history');
  }
});

// ============ DASHBOARD STATISTICS ============
app.get('/api/dashboard/stats', authenticateToken, (req, res) => {
  try {
    const user = req.user;
    const date = new Date().toISOString().split('T')[0];

    let stats = {};

    if (user.role === 'doctor') {
      const doctorStats = db.prepare(`
        SELECT 
          COUNT(CASE WHEN status != 'cancelled' THEN 1 END) as total_patients_today,
          COUNT(CASE WHEN status IN ('scheduled', 'confirmed', 'checked-in', 'in-progress') THEN 1 END) as upcoming_today,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed_today
        FROM appointments 
        WHERE doctor_id = ? AND appointment_date = ?
      `).get(user.id, date);

      const doctorOverall = db.prepare(`
        SELECT
          COUNT(CASE WHEN status != 'cancelled' THEN 1 END) as total_appointments,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed_total
        FROM appointments
        WHERE doctor_id = ?
      `).get(user.id);

      const queueStats = db.prepare(`
        SELECT 
          COUNT(CASE WHEN status IN ('waiting', 'called', 'in-progress') THEN 1 END) as active_queue,
          COUNT(CASE WHEN status = 'waiting' THEN 1 END) as waiting,
          COUNT(CASE WHEN status = 'called' THEN 1 END) as called,
          COUNT(CASE WHEN status = 'in-progress' THEN 1 END) as in_progress,
          COUNT(CASE WHEN status IN ('waiting', 'called') THEN 1 END) as ready_to_see
        FROM queue 
        WHERE doctor_id = ?
      `).get(user.id);

      stats = {
        total_patients_today: doctorStats.total_patients_today || 0,
        appointments_today: doctorStats.upcoming_today || 0,
        completed_consultations: doctorStats.completed_today || 0,
        total_appointments: doctorOverall.total_appointments || 0,
        completed_total: doctorOverall.completed_total || 0,
        active_queue: queueStats.active_queue || 0,
        waiting: queueStats.waiting || 0,
        called: queueStats.called || 0,
        in_progress: queueStats.in_progress || 0,
        ready_to_see: queueStats.ready_to_see || 0,
      };
    } else if (user.role === 'patient') {
      const patientStats = db.prepare(`
        SELECT 
          COUNT(CASE WHEN status != 'cancelled' THEN 1 END) as total_appointments,
          COUNT(CASE WHEN status IN ('scheduled', 'confirmed', 'checked-in', 'in-progress') THEN 1 END) as upcoming_appointments,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) as past_appointments
        FROM appointments 
        WHERE patient_id = ?
      `).get(user.id);

      const docsCount = db.prepare(`SELECT COUNT(*) as cnt FROM consultations WHERE patient_id = ?`).get(user.id);

      const currentQueue = db.prepare(`
        SELECT * FROM queue 
        WHERE patient_id = ? AND status IN ('waiting', 'called', 'in-progress')
        ORDER BY arrival_time DESC LIMIT 1
      `).get(user.id);

      const userPtsRow = db.prepare(`SELECT total_points, game_points, learning_points, streak_days FROM user_points WHERE user_id = ?`).get(user.id);
      const gamesPlayedRow = db.prepare(`SELECT COUNT(*) as cnt FROM game_scores WHERE user_id = ? AND completed = 1`).get(user.id);
      const lessonsCompletedRow = db.prepare(`SELECT COUNT(*) as cnt FROM learning_progress WHERE user_id = ? AND completed = 1`).get(user.id);

      stats = {
        total_appointments: patientStats.total_appointments || 0,
        upcoming_appointments: patientStats.upcoming_appointments || 0,
        past_appointments: patientStats.past_appointments || 0,
        care_documents_count: docsCount?.cnt || 0,
        current_token: currentQueue ? currentQueue.token : null,
        current_wait_status: currentQueue ? currentQueue.status : 'none',
        total_points: userPtsRow?.total_points || 0,
        game_points: userPtsRow?.game_points || 0,
        learning_points: userPtsRow?.learning_points || 0,
        streak_days: userPtsRow?.streak_days || 0,
        games_played: gamesPlayedRow?.cnt || 0,
        lessons_completed: lessonsCompletedRow?.cnt || 0,
      };
    } else {
      const frontDeskStats = db.prepare(`
        SELECT 
          (SELECT COUNT(*) FROM users WHERE role = 'patient') as total_patients,
          (SELECT COUNT(*) FROM appointments WHERE appointment_date = ? AND status != 'cancelled') as appointments_today,
          (SELECT COUNT(*) FROM appointments WHERE appointment_date = ? AND status IN ('scheduled', 'confirmed')) as remaining_today,
          (SELECT COUNT(*) FROM appointments WHERE appointment_date = ? AND status IN ('checked-in', 'in-progress')) as checked_in_today,
          (SELECT COUNT(*) FROM queue WHERE status IN ('waiting', 'called', 'in-progress')) as active_queue,
          (SELECT COUNT(*) FROM queue WHERE status IN ('waiting', 'called')) as ready_for_consultation,
          (SELECT COUNT(*) FROM appointments WHERE appointment_date = ? AND status = 'completed') as completed_consultations,
          (SELECT COUNT(*) FROM patients WHERE DATE(registration_date) = ?) as new_registrations_today,
          (SELECT COUNT(*) FROM users WHERE role = 'doctor' AND COALESCE(status, 'active') = 'active' AND LOWER(email) != 'admin@clinicops.com') as active_doctors
      `).get(date, date, date, date, date);

      const dailyCapacity = Math.max(1, frontDeskStats.active_doctors || 1) * 16;
      const availableSlots = Math.max(0, dailyCapacity - (frontDeskStats.appointments_today || 0));

      stats = {
        total_patients: frontDeskStats.total_patients || 0,
        appointments_today: frontDeskStats.appointments_today || 0,
        remaining_today: frontDeskStats.remaining_today || 0,
        checked_in_today: frontDeskStats.checked_in_today || 0,
        active_queue: frontDeskStats.active_queue || 0,
        ready_for_consultation: frontDeskStats.ready_for_consultation || 0,
        completed_consultations: frontDeskStats.completed_consultations || 0,
        new_registrations_today: frontDeskStats.new_registrations_today || 0,
        active_doctors: frontDeskStats.active_doctors || 0,
        available_slots: availableSlots
      };
    }

    res.json({ success: true, stats });
  } catch (error) {
    handleError(res, error, 'dashboard/stats');
  }
});

// ============ PATIENT ENGAGEMENT MODULES ============
app.get('/api/articles/saved', authenticateToken, (req, res) => {
  try {
    const savedArticles = db.prepare(`
      SELECT * FROM saved_articles WHERE user_id = ? ORDER BY saved_at DESC
    `).all(req.user.id);
    res.json({ success: true, articles: savedArticles });
  } catch (error) {
    handleError(res, error, 'articles/saved');
  }
});

app.post('/api/articles/save', authenticateToken, (req, res) => {
  try {
    const body = req.body ?? {};
    const articleId = requireString(body.article_id, 'Article identifier', { max: 64 });
    const title = requireString(body.title, 'Article title', { max: 400 });
    const authors = optionalString(body.authors, 'Authors', { max: 500 });
    const journal = optionalString(body.journal, 'Journal', { max: 200 });
    const year = optionalString(body.year, 'Year', { max: 10 });
    const category = optionalString(body.category, 'Category', { max: 80 });

    const existing = db.prepare('SELECT * FROM saved_articles WHERE user_id = ? AND article_id = ?')
      .get(req.user.id, articleId);

    if (existing) {
      db.prepare('DELETE FROM saved_articles WHERE id = ?').run(existing.id);
      logAudit(req, 'article.unsaved', { entity: 'article', entityId: articleId });
      res.json({ success: true, saved: false });
    } else {
      const savedId = uuidv4();
      db.prepare(`
        INSERT INTO saved_articles (id, user_id, article_id, title, authors, journal, year, category)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(savedId, req.user.id, articleId, title, authors, journal, year, category);
      logAudit(req, 'article.saved', { entity: 'article', entityId: articleId });
      res.json({ success: true, saved: true });
    }
  } catch (error) {
    handleError(res, error, 'articles/save');
  }
});

function safeParseJson(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function appendActivityDate(existingJson, dateStr) {
  const arr = safeParseJson(existingJson, []);
  const set = new Set(Array.isArray(arr) ? arr : []);
  set.add(dateStr);
  return JSON.stringify(Array.from(set).slice(-60));
}

function ensureUserPointsRow(userId) {
  let row = db.prepare('SELECT * FROM user_points WHERE user_id = ?').get(userId);
  if (!row) {
    db.prepare(`
      INSERT INTO user_points (id, user_id, total_points, game_points, learning_points, streak_days)
      VALUES (?, ?, 0, 0, 0, 0)
    `).run(uuidv4(), userId);
    row = db.prepare('SELECT * FROM user_points WHERE user_id = ?').get(userId);
  }
  return row;
}

function computeNextStreak(row, todayStr) {
  if (!row || !row.last_activity_date) return 1;
  if (row.last_activity_date === todayStr) return Math.max(1, Number(row.streak_days || 1));
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  if (row.last_activity_date === yesterday) return Number(row.streak_days || 0) + 1;
  return 1;
}

app.get('/api/games/scores', authenticateToken, (req, res) => {
  try {
    const gameId = optionalString(req.query.game_id, 'Game identifier', { max: 64 });

    let query = 'SELECT * FROM game_scores WHERE user_id = ?';
    const params = [req.user.id];

    if (gameId) {
      query += ' AND game_id = ?';
      params.push(gameId);
    }

    query += ' ORDER BY played_at DESC LIMIT 80';

    const scores = db.prepare(query).all(...params);
    const highScores = db.prepare(`
      SELECT game_id, MAX(score) as high_score, COUNT(*) as play_count
      FROM game_scores 
      WHERE user_id = ?
      GROUP BY game_id
    `).all(req.user.id);

    const highScoreMap = {};
    const playCountMap = {};
    highScores.forEach(score => {
      highScoreMap[score.game_id] = score.high_score;
      playCountMap[score.game_id] = score.play_count;
    });

    const userPts = db.prepare('SELECT total_points, game_points, learning_points, streak_days FROM user_points WHERE user_id = ?').get(req.user.id);

    res.json({
      success: true,
      scores,
      highScores: highScoreMap,
      playCounts: playCountMap,
      gamePoints: userPts?.game_points || 0,
      learningPoints: userPts?.learning_points || 0,
      totalPoints: userPts?.total_points || 0,
      streakDays: userPts?.streak_days || 0,
    });
  } catch (error) {
    handleError(res, error, 'games/scores');
  }
});

const GAME_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

app.post('/api/games/save-score', authenticateToken, rateLimit({ label: 'game-score', windowMs: 60 * 1000, max: 30 }), (req, res) => {
  try {
    const body = req.body ?? {};
    const gameId = requireString(body.game_id, 'Game identifier', { max: 64 }).toLowerCase();
    if (!GAME_ID_PATTERN.test(gameId)) {
      throw new ApiError(400, 'Game identifier must use lowercase letters, numbers and hyphens');
    }

    const score = requireInteger(body.score, 'Score', { min: 0, max: 10000 });
    const moves = body.moves === undefined || body.moves === null ? null : requireInteger(body.moves, 'Moves', { min: 0, max: 100000 });
    const timeTaken = body.time_taken === undefined || body.time_taken === null ? null : requireInteger(body.time_taken, 'Time taken', { min: 0, max: 100000 });
    const completed = body.completed === undefined ? true : Boolean(body.completed);
    const requestedPoints = body.points_earned === undefined || body.points_earned === null
      ? null
      : requireInteger(body.points_earned, 'Points earned', { min: 0, max: 5000 });

    const scoreId = uuidv4();
    const todayStr = new Date().toISOString().slice(0, 10);

    const saveScore = db.transaction(() => {
      const pointsEarned = completed
        ? (requestedPoints !== null ? requestedPoints : Math.floor(score / 10))
        : 0;

      db.prepare(`
        INSERT INTO game_scores (id, user_id, game_id, score, moves, time_taken, completed, points_earned)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(scoreId, req.user.id, gameId, score, moves, timeTaken, completed ? 1 : 0, pointsEarned);

      const currentRow = ensureUserPointsRow(req.user.id);
      const nextStreak = computeNextStreak(currentRow, todayStr);
      const nextDates = appendActivityDate(currentRow.activity_dates_json, todayStr);

      if (pointsEarned > 0 || completed) {
        const nextGamePts = Number(currentRow.game_points || 0) + pointsEarned;
        const nextTotalPts = Number(currentRow.total_points || 0) + pointsEarned;
        db.prepare(`
          UPDATE user_points
          SET game_points = ?,
              total_points = ?,
              last_activity_date = ?,
              streak_days = ?,
              activity_dates_json = ?
          WHERE user_id = ?
        `).run(nextGamePts, nextTotalPts, todayStr, nextStreak, nextDates, req.user.id);
      }

      const updatedRow = db.prepare('SELECT total_points, game_points, learning_points, streak_days FROM user_points WHERE user_id = ?').get(req.user.id);
      return {
        pointsEarned,
        totalPoints: updatedRow?.total_points || 0,
        gamePoints: updatedRow?.game_points || 0,
        learningPoints: updatedRow?.learning_points || 0,
        streakDays: updatedRow?.streak_days || 0,
      };
    });
    const result = saveScore();

    logAudit(req, 'game.score_saved', { entity: 'game', entityId: gameId, detail: `score=${score} points=${result.pointsEarned}` });

    res.json({ success: true, ...result });
  } catch (error) {
    handleError(res, error, 'games/save-score');
  }
});

app.get('/api/learning/progress', authenticateToken, (req, res) => {
  try {
    const progress = db.prepare(`
      SELECT * FROM learning_progress WHERE user_id = ? ORDER BY completed_at DESC
    `).all(req.user.id);

    const gameScores = db.prepare(`
      SELECT * FROM game_scores WHERE user_id = ? ORDER BY played_at DESC LIMIT 80
    `).all(req.user.id);

    const highScoreRows = db.prepare(`
      SELECT game_id, MAX(score) as high_score, COUNT(*) as play_count
      FROM game_scores
      WHERE user_id = ?
      GROUP BY game_id
    `).all(req.user.id);

    const highScores = {};
    const playCounts = {};
    for (const r of highScoreRows) {
      highScores[r.game_id] = r.high_score;
      playCounts[r.game_id] = r.play_count;
    }

    const row = db.prepare('SELECT * FROM user_points WHERE user_id = ?').get(req.user.id);
    const points = row
      ? {
          total_points: Number(row.total_points || 0),
          game_points: Number(row.game_points || 0),
          learning_points: Number(row.learning_points || 0),
          streak_days: Number(row.streak_days || 0),
          last_activity_date: row.last_activity_date || null,
          achievements: safeParseJson(row.achievements_json, []),
          habits: safeParseJson(row.habits_json, null),
          activity_dates: safeParseJson(row.activity_dates_json, []),
        }
      : {
          total_points: 0,
          game_points: 0,
          learning_points: 0,
          streak_days: 0,
          last_activity_date: null,
          achievements: [],
          habits: null,
          activity_dates: [],
        };

    res.json({
      success: true,
      progress,
      gameScores,
      highScores,
      playCounts,
      points,
    });
  } catch (error) {
    handleError(res, error, 'learning/progress');
  }
});

app.post('/api/learning/complete-lesson', authenticateToken, rateLimit({ label: 'lesson', windowMs: 60 * 1000, max: 30 }), (req, res) => {
  try {
    const body = req.body ?? {};
    const lessonId = requireString(body.lesson_id, 'Lesson identifier', { max: 64 });
    const lessonTitle = requireString(body.lesson_title, 'Lesson title', { max: 200 });
    const category = optionalString(body.category, 'Category', { max: 80 });
    const score = requireInteger(body.score, 'Score', { min: 0, max: 1000 });
    const requestedPoints = body.points_earned === undefined || body.points_earned === null
      ? null
      : requireInteger(body.points_earned, 'Points earned', { min: 0, max: 1000 });

    const existing = db.prepare(`
      SELECT * FROM learning_progress WHERE user_id = ? AND lesson_id = ?
    `).get(req.user.id, lessonId);

    const todayStr = new Date().toISOString().slice(0, 10);

    const complete = db.transaction(() => {
      if (existing && existing.completed) {
        db.prepare(`
          UPDATE learning_progress 
          SET score = MAX(COALESCE(score, 0), ?), completed = TRUE, completed_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(score, existing.id);
        const cur = db.prepare('SELECT total_points, game_points, learning_points, streak_days FROM user_points WHERE user_id = ?').get(req.user.id);
        return {
          pointsEarned: 0,
          totalPoints: cur?.total_points || 0,
          gamePoints: cur?.game_points || 0,
          learningPoints: cur?.learning_points || 0,
          streakDays: cur?.streak_days || 0,
        };
      }

      const progressId = uuidv4();
      const pointsEarned = requestedPoints !== null ? requestedPoints : Math.floor(score / 5);

      if (existing) {
        db.prepare(`
          UPDATE learning_progress
          SET lesson_title = ?, category = COALESCE(?, category), score = ?, completed = TRUE, points_earned = ?, completed_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(lessonTitle, category, score, pointsEarned, existing.id);
      } else {
        db.prepare(`
          INSERT INTO learning_progress (id, user_id, lesson_id, lesson_title, category, score, completed, points_earned, completed_at)
          VALUES (?, ?, ?, ?, ?, ?, TRUE, ?, CURRENT_TIMESTAMP)
        `).run(progressId, req.user.id, lessonId, lessonTitle, category, score, pointsEarned);
      }

      const currentRow = ensureUserPointsRow(req.user.id);
      const nextStreak = computeNextStreak(currentRow, todayStr);
      const nextDates = appendActivityDate(currentRow.activity_dates_json, todayStr);
      const nextLearningPts = Number(currentRow.learning_points || 0) + pointsEarned;
      const nextTotalPts = Number(currentRow.total_points || 0) + pointsEarned;

      db.prepare(`
        UPDATE user_points
        SET learning_points = ?,
            total_points = ?,
            last_activity_date = ?,
            streak_days = ?,
            activity_dates_json = ?
        WHERE user_id = ?
      `).run(nextLearningPts, nextTotalPts, todayStr, nextStreak, nextDates, req.user.id);

      return {
        pointsEarned,
        totalPoints: nextTotalPts,
        gamePoints: Number(currentRow.game_points || 0),
        learningPoints: nextLearningPts,
        streakDays: nextStreak,
      };
    });
    const result = complete();

    logAudit(req, 'lesson.completed', { entity: 'lesson', entityId: lessonId, detail: `score=${score} points=${result.pointsEarned}` });

    res.json({ success: true, score, ...result });
  } catch (error) {
    handleError(res, error, 'learning/complete-lesson');
  }
});

app.post('/api/learning/sync-engagement', authenticateToken, rateLimit({ label: 'engagement-sync', windowMs: 60 * 1000, max: 60 }), (req, res) => {
  try {
    const body = req.body ?? {};
    const todayStr = new Date().toISOString().slice(0, 10);
    const learningDelta = body.learning_points_delta === undefined || body.learning_points_delta === null
      ? 0
      : requireInteger(body.learning_points_delta, 'Learning points delta', { min: -500, max: 2000 });

    const syncTx = db.transaction(() => {
      const currentRow = ensureUserPointsRow(req.user.id);

      const nextLearningPts = Math.max(0, Number(currentRow.learning_points || 0) + learningDelta);
      const nextGamePts = Math.max(0, Number(currentRow.game_points || 0));
      const nextTotalPts = nextGamePts + nextLearningPts;

      const nextAchievementsJson = Array.isArray(body.achievements)
        ? JSON.stringify(body.achievements.slice(0, 30))
        : currentRow.achievements_json;

      const nextHabitsJson = body.habits && typeof body.habits === 'object'
        ? JSON.stringify(body.habits)
        : currentRow.habits_json;

      const shouldMarkToday = learningDelta > 0 || Boolean(body.mark_activity);
      const nextStreak = shouldMarkToday ? computeNextStreak(currentRow, todayStr) : Number(currentRow.streak_days || 0);
      const nextDates = shouldMarkToday
        ? appendActivityDate(currentRow.activity_dates_json, todayStr)
        : currentRow.activity_dates_json;
      const nextLastDate = shouldMarkToday ? todayStr : currentRow.last_activity_date;

      db.prepare(`
        UPDATE user_points
        SET learning_points = ?,
            total_points = ?,
            streak_days = ?,
            last_activity_date = ?,
            achievements_json = ?,
            habits_json = ?,
            activity_dates_json = ?
        WHERE user_id = ?
      `).run(
        nextLearningPts,
        nextTotalPts,
        nextStreak,
        nextLastDate,
        nextAchievementsJson,
        nextHabitsJson,
        nextDates,
        req.user.id
      );

      return {
        totalPoints: nextTotalPts,
        gamePoints: nextGamePts,
        learningPoints: nextLearningPts,
        streakDays: nextStreak,
        activityDates: safeParseJson(nextDates, []),
      };
    });

    const result = syncTx();
    res.json({ success: true, ...result });
  } catch (error) {
    handleError(res, error, 'learning/sync-engagement');
  }
});

// ============ TEXT-TO-SPEECH (OmniVoice PRIMARY, Vaani & Sarvam FALLBACKS) ============
const TTS_CACHE_MAX_ENTRIES = 100;
const ttsAudioCache = new Map();
let ttsCacheHits = 0;
let ttsCacheMisses = 0;

function setTtsCache(key, data) {
  if (ttsAudioCache.size >= TTS_CACHE_MAX_ENTRIES) {
    const oldestKey = ttsAudioCache.keys().next().value;
    ttsAudioCache.delete(oldestKey);
  }
  ttsAudioCache.set(key, { ...data, cachedAt: Date.now() });
}

app.get('/api/tts/status', async (req, res) => {
  const vaaniUrl = process.env.VAANI_TTS_URL || 'http://localhost:8000';
  let vaaniOnline = false;
  let vaaniModelLoaded = false;
  let omnivoiceOnline = false;
  let omnivoiceModelLoaded = false;
  let omnivoiceDevice = 'cpu';

  // Check OmniVoice status (primary)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const r = await fetch(`${OMNIVOICE_URL}/health`, { signal: controller.signal });
    clearTimeout(timeout);
    if (r.ok) {
      const data = await r.json().catch(() => ({}));
      const serviceName = String(data.service || '').toLowerCase();
      if (!serviceName.includes('vaani')) {
        omnivoiceOnline = true;
        omnivoiceModelLoaded = Boolean(data.is_model_loaded);
        omnivoiceDevice = data.device || 'cpu';
      }
    }
  } catch {
    omnivoiceOnline = false;
  }

  // Check Project Vaani only when configured separately or OmniVoice isn't on the same port
  if (process.env.VAANI_TTS_URL || !omnivoiceOnline) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      const r = await fetch(`${vaaniUrl}/health`, { signal: controller.signal });
      clearTimeout(timeout);
      if (r.ok) {
        const data = await r.json().catch(() => ({}));
        const serviceName = String(data.service || '').toLowerCase();
        if (!serviceName.includes('omnivoice')) {
          vaaniOnline = true;
          vaaniModelLoaded = Boolean(data.is_model_loaded);
        }
      }
    } catch {
      vaaniOnline = false;
    }
  }

  const sarvamConfigured = Boolean(process.env.SARVAM_API_KEY && process.env.SARVAM_API_KEY.trim());

  // Determine active engine based on availability (OmniVoice first)
  let activeEngine = 'web-speech-api';
  if (omnivoiceOnline && omnivoiceModelLoaded) {
    activeEngine = 'omnivoice';
  } else if (vaaniOnline && vaaniModelLoaded) {
    activeEngine = 'project-vaani-dhvaani-0.5';
  } else if (sarvamConfigured) {
    activeEngine = 'sarvam-ai-fallback';
  }

  res.json({
    success: true,
    data: {
      activeEngine,
      omnivoice: {
        model: 'k2-fsa/OmniVoice',
        architecture: 'Diffusion Language Model (0.6B params)',
        samplingRate: 24000,
        languages: ['en', 'hi', 'mr', 'bn', 'te', 'ta', 'gu', 'kn', 'ml', 'pa', 'or', 'as', 'ur', 'sa', 'ne', 'si', 'fa', 'ar'],
        isOnline: omnivoiceOnline,
        isModelLoaded: omnivoiceModelLoaded,
        serviceUrl: OMNIVOICE_URL,
        device: omnivoiceDevice,
      },
      vaani: {
        model: 'ARTPARK-IISc/DhVaani-0.5',
        architecture: 'ZipVoice (123M flow-matching) with Indic character tokenizer',
        samplingRate: 24000,
        languages: ['en', 'hi', 'mr', 'bn', 'te', 'ta', 'gu', 'kn', 'ml', 'pa', 'or', 'as', 'ur', 'sa'],
        isOnline: vaaniOnline,
        isModelLoaded: vaaniModelLoaded,
        serviceUrl: vaaniUrl,
        requiresHfToken: true,
      },
      sarvam: {
        isConfigured: sarvamConfigured,
        model: 'bulbul:v1',
      },
      webSpeechFallback: {
        available: true,
        voices: [
          'en-IN (Natural Female)',
          'hi-IN (Natural Female)',
          'mr-IN (Natural Female)',
          'bn-IN (Natural Female)',
          'ta-IN (Natural Female)',
          'te-IN (Natural Female)',
          'gu-IN (Natural Female)',
          'kn-IN (Natural Female)',
          'ml-IN (Natural Female)',
          'pa-IN (Natural Female)',
          'or-IN (Natural Female)',
          'ur-IN (Natural Female)',
        ],
      },
      cacheStats: {
        entries: ttsAudioCache.size,
        hits: ttsCacheHits,
        misses: ttsCacheMisses,
      },
    },
  });
});

app.post('/api/tts/synthesize', async (req, res) => {
  try {
    const { text, language = 'en', speed = 1.0, voiceGender = 'female' } = req.body || {};

    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      return res.status(400).json({ success: false, error: 'Text is required for speech synthesis' });
    }

    const normalizedLang = String(language || 'en').trim().toLowerCase().split('-')[0];
    const safeLang = /^[a-z]{2,3}$/.test(normalizedLang) ? normalizedLang : 'en';
    const safeSpeed = Math.min(Math.max(Number(speed) || 1.0, 0.5), 2.0);

    const cacheKey = crypto
      .createHash('sha256')
      .update(`${safeLang}:${safeSpeed}:${voiceGender}:${text.trim()}`)
      .digest('hex');

    if (ttsAudioCache.has(cacheKey)) {
      ttsCacheHits++;
      const cached = ttsAudioCache.get(cacheKey);
      return res.json({
        success: true,
        data: {
          audioBase64: cached.audioBase64,
          format: cached.format,
          engine: cached.engine,
          fromCache: true,
          language: safeLang,
        },
      });
    }

    ttsCacheMisses++;

    // 1. Try OmniVoice (primary) - k2-fsa/OmniVoice
    const omnivoiceUrl = process.env.OMNIVOICE_TTS_URL || 'http://localhost:8000';
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000); // Longer timeout for OmniVoice inference
      const omnivoiceResponse = await fetch(`${omnivoiceUrl}/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim(),
          language: safeLang,
          speed: safeSpeed,
          reference_gender: voiceGender,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (omnivoiceResponse.ok) {
        const omnivoiceData = await omnivoiceResponse.json();
        if (omnivoiceData && omnivoiceData.audioBase64) {
          setTtsCache(cacheKey, {
            audioBase64: omnivoiceData.audioBase64,
            format: omnivoiceData.format || 'audio/wav',
            engine: 'omnivoice',
          });
          return res.json({
            success: true,
            data: {
              audioBase64: omnivoiceData.audioBase64,
              format: omnivoiceData.format || 'audio/wav',
              engine: 'omnivoice',
              fromCache: false,
              language: safeLang,
              generation_time_ms: omnivoiceData.generation_time_ms,
            },
          });
        }
      }
    } catch {
      // OmniVoice service offline or timed out; proceed to fallback
    }

    // 2. Try Project Vaani (DhVaani-0.5) service when configured separately
    const vaaniUrl = process.env.VAANI_TTS_URL || 'http://localhost:8000';
    if (process.env.VAANI_TTS_URL || vaaniUrl !== omnivoiceUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const vaaniResponse = await fetch(`${vaaniUrl}/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim(),
          language: safeLang,
          speed: safeSpeed,
          reference_gender: voiceGender,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (vaaniResponse.ok) {
        const vaaniData = await vaaniResponse.json();
        if (vaaniData && vaaniData.audioBase64) {
          setTtsCache(cacheKey, {
            audioBase64: vaaniData.audioBase64,
            format: vaaniData.format || 'audio/wav',
            engine: 'project-vaani-dhvaani-0.5',
          });
          return res.json({
            success: true,
            data: {
              audioBase64: vaaniData.audioBase64,
              format: vaaniData.format || 'audio/wav',
              engine: 'project-vaani-dhvaani-0.5',
              fromCache: false,
              language: safeLang,
            },
          });
        }
      }
    } catch {
      // Vaani service offline or timed out; proceed to fallback
    }
    }

    // 3. Try Sarvam AI fallback if configured
    if (process.env.SARVAM_API_KEY && process.env.SARVAM_API_KEY.trim()) {
      try {
        const sarvamLangMap = {
          en: 'en-IN',
          hi: 'hi-IN',
          mr: 'mr-IN',
          bn: 'bn-IN',
          ta: 'ta-IN',
          te: 'te-IN',
          gu: 'gu-IN',
          kn: 'kn-IN',
          ml: 'ml-IN',
          pa: 'pa-IN',
          or: 'or-IN',
        };
        if (sarvamLangMap[safeLang]) {
        const sarvamRes = await fetch('https://api.sarvam.ai/text-to-speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-subscription-key': process.env.SARVAM_API_KEY.trim(),
          },
          body: JSON.stringify({
            inputs: [text.trim().slice(0, 500)],
            target_language_code: sarvamLangMap[safeLang],
            speaker: 'meera',
            pitch: 0,
            pace: safeSpeed,
            loudness: 1.0,
            speech_sample_rate: 22050,
            enable_preprocessing: true,
            model: 'bulbul:v1',
          }),
        });

        if (sarvamRes.ok) {
          const sarvamData = await sarvamRes.json();
          if (sarvamData?.audios?.[0]) {
            setTtsCache(cacheKey, {
              audioBase64: sarvamData.audios[0],
              format: 'audio/wav',
              engine: 'sarvam-ai-fallback',
            });
            return res.json({
              success: true,
              data: {
                audioBase64: sarvamData.audios[0],
                format: 'audio/wav',
                engine: 'sarvam-ai-fallback',
                fromCache: false,
                language: safeLang,
              },
            });
          }
        }
        }
      } catch {
        // Sarvam fallback failed; proceed to client-side Web Speech API
      }
    }

    // 4. Fallback to client-side Web Speech API
    return res.json({
      success: true,
      data: {
        useWebSpeech: true,
        engine: 'web-speech-api',
        message: 'No TTS backend available. Falling back to browser Speech Synthesis.',
        language: safeLang,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      data: {
        useWebSpeech: true,
        engine: 'web-speech-api',
      },
      error: error.message || 'TTS synthesis failed',
    });
  }
});

// ============ FALLBACK HANDLERS ============
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'That API endpoint does not exist' });
});

// Serve frontend static files for Vercel deployment
app.use(express.static(path.join(__dirname, 'dist')));

// Catch-all route to serve index.html for all non-API routes (Vercel SPA routing)
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

app.use((error, req, res, next) => {
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request body is not valid JSON' });
  }
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request body is too large' });
  }
  const reference = crypto.randomBytes(4).toString('hex');
  console.error(`[clinicops] unhandled error (reference ${reference}):`, error);
  res.status(500).json({ error: 'Something went wrong while processing this request. Please try again.', reference });
});

// Start server when executed directly (skipped during Vitest imports)
if (!process.env.VITEST) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
  
  // Handle process exit to cleanup child processes
  process.on('exit', () => {
    stopOmniVoiceBackend();
  });
  
  process.on('SIGINT', () => {
    stopOmniVoiceBackend();
    process.exit(0);
  });
  
  process.on('SIGTERM', () => {
    stopOmniVoiceBackend();
    process.exit(0);
  });
}

export { app, db, abdm };
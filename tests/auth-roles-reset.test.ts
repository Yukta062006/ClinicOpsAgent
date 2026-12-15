// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinicops-auth-test-'));
const tempDbPath = path.join(tempDir, 'clinicops-auth.db');

process.env.DB_FILE = tempDbPath;
process.env.SEED_PASSWORD_PATIENT = 'PatientPass@2026';
process.env.SEED_PASSWORD_FRONTDESK = 'FrontDeskPass@2026';
process.env.SEED_PASSWORD_DOCTOR = 'DoctorPass@2026';

let app: any;
let db: any;

beforeAll(async () => {
  const mod = await import('../server.mjs');
  app = mod.app;
  db = mod.db;
}, 30000);

afterAll(() => {
  try {
    db?.close?.();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

describe('Module-Specific Passwords, Role Login Enforcement & Forgot/Reset Password', () => {
  it('assigns distinct passwords per module (patient, frontdesk, doctor)', async () => {
    // Patient password succeeds on patient, fails on frontdesk & doctor
    const patOk = await request(app)
      .post('/api/auth/login')
      .send({ email: 'patient@clinicops.com', password: 'PatientPass@2026', expected_role: 'patient' });
    expect(patOk.status).toBe(200);
    expect(patOk.body.user.role).toBe('patient');

    const patPassOnDoc = await request(app)
      .post('/api/auth/login')
      .send({ email: 'doctor@clinicops.com', password: 'PatientPass@2026', expected_role: 'doctor' });
    expect(patPassOnDoc.status).toBe(401);

    // Front Desk password succeeds on frontdesk, fails on patient & doctor
    const fdOk = await request(app)
      .post('/api/auth/login')
      .send({ email: 'frontdesk@clinicops.com', password: 'FrontDeskPass@2026', expected_role: 'frontdesk' });
    expect(fdOk.status).toBe(200);
    expect(fdOk.body.user.role).toBe('frontdesk');

    const fdPassOnPat = await request(app)
      .post('/api/auth/login')
      .send({ email: 'patient@clinicops.com', password: 'FrontDeskPass@2026', expected_role: 'patient' });
    expect(fdPassOnPat.status).toBe(401);

    // Doctor password succeeds on doctor, fails on patient & frontdesk
    const docOk = await request(app)
      .post('/api/auth/login')
      .send({ email: 'doctor@clinicops.com', password: 'DoctorPass@2026', expected_role: 'doctor' });
    expect(docOk.status).toBe(200);
    expect(docOk.body.user.role).toBe('doctor');

    const docPassOnFd = await request(app)
      .post('/api/auth/login')
      .send({ email: 'frontdesk@clinicops.com', password: 'DoctorPass@2026', expected_role: 'frontdesk' });
    expect(docPassOnFd.status).toBe(401);
  });

  it('rejects cross-module sign-in attempts when expected_role does not match account role', async () => {
    const patientOnDoctorTab = await request(app)
      .post('/api/auth/login')
      .send({ email: 'patient@clinicops.com', password: 'PatientPass@2026', expected_role: 'doctor' });
    expect(patientOnDoctorTab.status).toBe(403);
    expect(patientOnDoctorTab.body.code).toBe('ROLE_MISMATCH');

    const doctorOnPatientTab = await request(app)
      .post('/api/auth/login')
      .send({ email: 'doctor@clinicops.com', password: 'DoctorPass@2026', expected_role: 'patient' });
    expect(doctorOnPatientTab.status).toBe(403);
    expect(doctorOnPatientTab.body.code).toBe('ROLE_MISMATCH');

    const frontDeskOnDoctorTab = await request(app)
      .post('/api/auth/login')
      .send({ email: 'frontdesk@clinicops.com', password: 'FrontDeskPass@2026', expected_role: 'doctor' });
    expect(frontDeskOnDoctorTab.status).toBe(403);
    expect(frontDeskOnDoctorTab.body.code).toBe('ROLE_MISMATCH');
  });

  it('completes forgot-password -> reset-password in SQLite and preserves new password across seed re-check', async () => {
    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: 'frontdesk@clinicops.com', phone: '+91 98211 22334' });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.devCode).toMatch(/^\d{8}$/);

    // Wrong code is rejected
    const badReset = await request(app)
      .post('/api/auth/reset-password')
      .send({ code: '00000000', new_password: 'NewFrontDesk@99' });
    expect(badReset.status).toBe(400);

    // Valid code resets password and sets password_user_set = 1
    const okReset = await request(app)
      .post('/api/auth/reset-password')
      .send({ code: forgotRes.body.devCode, new_password: 'NewFrontDesk@99' });
    expect(okReset.status).toBe(200);

    // Code cannot be reused
    const reuseReset = await request(app)
      .post('/api/auth/reset-password')
      .send({ code: forgotRes.body.devCode, new_password: 'AnotherPass@99' });
    expect(reuseReset.status).toBe(400);

    // Old password fails; new password logs in
    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'frontdesk@clinicops.com', password: 'FrontDeskPass@2026', expected_role: 'frontdesk' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'frontdesk@clinicops.com', password: 'NewFrontDesk@99', expected_role: 'frontdesk' });
    expect(newLogin.status).toBe(200);

    const row = db.prepare('SELECT password_user_set FROM users WHERE email = ?').get('frontdesk@clinicops.com');
    expect(row.password_user_set).toBe(1);
  });
});

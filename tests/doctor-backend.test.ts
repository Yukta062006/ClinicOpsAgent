// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinicops-doc-api-'));
const tempDbPath = path.join(tempDir, 'clinicops-doc.db');

process.env.DB_FILE = tempDbPath;
process.env.SEED_PASSWORD = 'TestPassword123';

let app: any;
let db: any;

let docAToken = '';
let docAId = '';
let docBToken = '';
let fdToken = '';
let patient1Token = '';
let patient1Id = '';
let patient2Id = '';

const today = new Date().toISOString().split('T')[0];

beforeAll(async () => {
  const mod = await import('../server.mjs');
  app = mod.app;
  db = mod.db;

  const fdLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'frontdesk@clinicops.com', password: 'TestPassword123' });
  expect(fdLogin.status).toBe(200);
  fdToken = fdLogin.body.token;

  const docALogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'doctor@clinicops.com', password: 'TestPassword123' });
  expect(docALogin.status).toBe(200);
  docAToken = docALogin.body.token;
  docAId = docALogin.body.user.id;

  const docBLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'rajesh.patil@clinicops.com', password: 'TestPassword123' });
  expect(docBLogin.status).toBe(200);
  docBToken = docBLogin.body.token;

  const pat1Reg = await request(app)
    .post('/api/auth/register')
    .send({
      name: 'Rohan Deshpande',
      email: 'rohan.doc.test@clinicops.com',
      password: 'Password123',
      role: 'patient',
      consent: true,
      phone: '+91 98220 11223',
    });
  expect(pat1Reg.status).toBe(200);
  patient1Token = pat1Reg.body.token;
  patient1Id = pat1Reg.body.user.id;

  const pat2Reg = await request(app)
    .post('/api/auth/register')
    .send({
      name: 'Restricted Other Patient',
      email: 'other.doc.test@clinicops.com',
      password: 'Password123',
      role: 'patient',
      consent: true,
      phone: '+91 98220 99887',
    });
  expect(pat2Reg.status).toBe(200);
  patient2Id = pat2Reg.body.user.id;
}, 30000);

afterAll(() => {
  try {
    db?.close?.();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});

describe('Doctor Dashboard Backend APIs, Isolation, Drafts, Profile & Notifications', () => {
  it('completes draft -> update -> complete consultation -> locked addendum and isolates patient access per doctor', async () => {
    // Patient 1 books Doctor A
    const bookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        patient_id: patient1Id,
        doctor_id: docAId,
        appointment_date: today,
        appointment_time: '10:30',
        type: 'General Checkup',
        reason: 'Persistent cough and mild fever',
      });
    expect(bookRes.status).toBe(200);
    const apptId = bookRes.body.appointment.id;

    // Front desk checks in Patient 1
    const checkInRes = await request(app)
      .post('/api/queue/check-in')
      .set('Authorization', `Bearer ${fdToken}`)
      .send({ patient_id: patient1Id, doctor_id: docAId, appointment_id: apptId });
    expect(checkInRes.status).toBe(200);
    const queueId = checkInRes.body.queueItem.id;

    // Doctor A sees notification for check-in
    const docNotifs = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${docAToken}`);
    expect(docNotifs.status).toBe(200);
    expect(docNotifs.body.unreadCount).toBeGreaterThanOrEqual(1);
    expect(docNotifs.body.notifications.some((n: any) => n.type === 'check_in')).toBe(true);

    // Doctor A sees Patient 1 in GET /api/patients, but NOT unassigned Patient 2
    const docAPatients = await request(app)
      .get('/api/patients')
      .set('Authorization', `Bearer ${docAToken}`);
    expect(docAPatients.status).toBe(200);
    expect(docAPatients.body.patients.some((p: any) => p.id === patient1Id)).toBe(true);
    expect(docAPatients.body.patients.some((p: any) => p.id === patient2Id)).toBe(false);

    // Doctor B sees NEITHER Patient 1 nor Patient 2
    const docBPatients = await request(app)
      .get('/api/patients')
      .set('Authorization', `Bearer ${docBToken}`);
    expect(docBPatients.status).toBe(200);
    expect(docBPatients.body.patients.some((p: any) => p.id === patient1Id)).toBe(false);

    // Doctor A saves a draft consultation -> visit moves to in-progress (not completed yet)
    const draftRes = await request(app)
      .post('/api/consultations')
      .set('Authorization', `Bearer ${docAToken}`)
      .send({
        patient_id: patient1Id,
        appointment_id: apptId,
        queue_id: queueId,
        status: 'draft',
        chief_complaint: 'Dry cough x 4 days',
        observations: 'Mild pharyngeal erythema',
        vitals: 'BP: 118/76 | Pulse: 78',
      });
    expect(draftRes.status).toBe(200);
    const consultationId = draftRes.body.consultationId;
    expect(draftRes.body.consultation.status).toBe('draft');

    const apptDuringDraft = db.prepare('SELECT status FROM appointments WHERE id = ?').get(apptId);
    expect(apptDuringDraft.status).toBe('in-progress');

    // Patient must NOT see unsigned draft yet
    const patConsultsDuringDraft = await request(app)
      .get(`/api/consultations/patient/${patient1Id}`)
      .set('Authorization', `Bearer ${patient1Token}`);
    expect(patConsultsDuringDraft.status).toBe(200);
    expect(patConsultsDuringDraft.body.consultations).toHaveLength(0);

    // Doctor A finalizes the draft consultation -> marks appointment + queue completed
    const finalizeRes = await request(app)
      .put(`/api/consultations/${consultationId}`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({
        status: 'completed',
        diagnosis: 'Acute viral upper respiratory tract infection',
        prescription: 'Tab. Paracetamol 500mg SOS, Warm saline gargles',
        treatment_recommendations: 'Hydration and voice rest for 3 days',
        lab_orders: 'CBC if fever persists > 72h',
        follow_up_date: today,
      });
    expect(finalizeRes.status).toBe(200);
    expect(finalizeRes.body.consultation.status).toBe('completed');

    const apptCompleted = db.prepare('SELECT status FROM appointments WHERE id = ?').get(apptId);
    const queueCompleted = db.prepare('SELECT status FROM queue WHERE id = ?').get(queueId);
    expect(apptCompleted.status).toBe('completed');
    expect(queueCompleted.status).toBe('completed');

    // Direct modification of signed consultation is rejected with 409 Conflict
    const directEditRes = await request(app)
      .put(`/api/consultations/${consultationId}`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ diagnosis: 'Overwritten diagnosis' });
    expect(directEditRes.status).toBe(409);

    // Authorized addendum appends safely to notes
    const addendumRes = await request(app)
      .put(`/api/consultations/${consultationId}`)
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ addendum_note: 'Patient advised steam inhalation twice daily.' });
    expect(addendumRes.status).toBe(200);
    expect(addendumRes.body.consultation.notes).toContain('Patient advised steam inhalation twice daily.');
  });

  it('supports Care Team, Intercom notifications, read-state updates, and editable Doctor profile persistence', async () => {
    const teamRes = await request(app)
      .get('/api/care-team')
      .set('Authorization', `Bearer ${docAToken}`);
    expect(teamRes.status).toBe(200);
    expect(teamRes.body.staff.some((s: any) => s.role === 'frontdesk')).toBe(true);
    expect(teamRes.body.staff.some((s: any) => s.role === 'doctor')).toBe(true);

    // Doctor sends intercom message to Front Desk
    const msgRes = await request(app)
      .post('/api/notifications/message')
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ recipient_role: 'frontdesk', message: 'Please route urgent cases to Room 02.' });
    expect(msgRes.status).toBe(200);

    const fdNotifs = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${fdToken}`);
    expect(fdNotifs.status).toBe(200);
    expect(fdNotifs.body.notifications.some((n: any) => n.message.includes('Room 02'))).toBe(true);

    // Mark all read clears unread count
    const markAll = await request(app)
      .put('/api/notifications/read-all')
      .set('Authorization', `Bearer ${fdToken}`);
    expect(markAll.status).toBe(200);

    const fdNotifsAfter = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${fdToken}`);
    expect(fdNotifsAfter.body.unreadCount).toBe(0);

    // Doctor updates permitted profile fields persistently in SQLite
    const profRes = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${docAToken}`)
      .send({ phone: '+91 98222 00099', specialty: 'Internal & Family Medicine', department: 'Room 08' });
    expect(profRes.status).toBe(200);
    expect(profRes.body.user.phone).toBe('+91 98222 00099');
    expect(profRes.body.user.department).toBe('Room 08');

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${docAToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.specialty).toBe('Internal & Family Medicine');
  });
});

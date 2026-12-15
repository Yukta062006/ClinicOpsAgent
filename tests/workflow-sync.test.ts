// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinicops-sync-test-'));
const tempDbPath = path.join(tempDir, 'clinicops-test.db');

process.env.DB_FILE = tempDbPath;
process.env.SEED_PASSWORD = 'TestPassword123';

let app: any;
let db: any;

let yuktaToken = '';
let yuktaId = '';
let patient2Token = '';
let patient2Id = '';
let priyaToken = '';
let priyaId = '';
let ananyaToken = '';
let ananyaId = '';
let pratikToken = '';
let pratikId = '';

const testDate = new Date().toISOString().split('T')[0];

beforeAll(async () => {
  const mod = await import('../server.mjs');
  app = mod.app;
  db = mod.db;

  // Sign in as seeded Patient Yukta Thakur
  const yuktaLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'yukta@clinicops.com', password: 'TestPassword123' });
  expect(yuktaLogin.status).toBe(200);
  yuktaToken = yuktaLogin.body.token;
  yuktaId = yuktaLogin.body.user.id;

  // Register a second patient for multi-patient & slot-conflict checks
  const p2Res = await request(app)
    .post('/api/auth/register')
    .send({
      name: 'Rohan Deshmukh',
      email: 'rohan.sync.test@example.com',
      password: 'TestPassword123',
      role: 'patient',
      consent: true,
      phone: '+91 98765 00001',
    });
  expect(p2Res.status).toBe(200);
  patient2Token = p2Res.body.token;
  patient2Id = p2Res.body.user.id;

  // Sign in as seeded Doctor Dr. Pratik Sharma
  const pratikLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'doctor@clinicops.com', password: 'TestPassword123' });
  expect(pratikLogin.status).toBe(200);
  pratikToken = pratikLogin.body.token;
  pratikId = pratikLogin.body.user.id;

  // Doctor creates staff accounts: Dr. Ananya Sharma & Front Desk Priya Deshmukh
  const ananyaRes = await request(app)
    .post('/api/staff')
    .set('Authorization', `Bearer ${pratikToken}`)
    .send({
      name: 'Dr. Ananya Sharma',
      email: 'ananya.sharma.test@clinicops.com',
      role: 'doctor',
      specialty: 'General Medicine',
      department: 'Room 05',
      password: 'TestPassword123',
    });
  expect(ananyaRes.status).toBe(200);
  ananyaId = ananyaRes.body.user.id;

  const ananyaLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'ananya.sharma.test@clinicops.com', password: 'TestPassword123' });
  expect(ananyaLogin.status).toBe(200);
  ananyaToken = ananyaLogin.body.token;

  const priyaRes = await request(app)
    .post('/api/staff')
    .set('Authorization', `Bearer ${pratikToken}`)
    .send({
      name: 'Priya Deshmukh',
      email: 'priya.deshmukh.test@clinicops.com',
      role: 'frontdesk',
      department: 'Reception Desk',
      password: 'TestPassword123',
    });
  expect(priyaRes.status).toBe(200);
  priyaId = priyaRes.body.user.id;

  const priyaLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'priya.deshmukh.test@clinicops.com', password: 'TestPassword123' });
  expect(priyaLogin.status).toBe(200);
  priyaToken = priyaLogin.body.token;
}, 30000);

afterAll(() => {
  try {
    db?.close();
  } catch {
    // ignore
  }
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

describe('ClinicOps Multi-Role Workflow, Sync & Integrity Tests', () => {
  it('completes full end-to-end flow: Yukta books Dr. Ananya Sharma -> Priya checks in -> Dr. Ananya calls & completes consultation -> all dashboards sync', async () => {
    // 0. Doctor directory lists Dr. Ananya Sharma without admin account
    const docsRes = await request(app)
      .get('/api/doctors')
      .set('Authorization', `Bearer ${yuktaToken}`);
    expect(docsRes.status).toBe(200);
    const listedAnanya = docsRes.body.doctors.find((d: any) => d.id === ananyaId);
    expect(listedAnanya).toBeTruthy();
    expect(listedAnanya.name).toBe('Dr. Ananya Sharma');
    expect(listedAnanya.department).toBe('Room 05');

    // 1. Patient Yukta Thakur books an appointment with Dr. Ananya Sharma
    const bookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({
        patient_id: yuktaId,
        doctor_id: ananyaId,
        appointment_date: testDate,
        appointment_time: '09:30',
        type: 'General Checkup',
        reason: 'Annual follow-up with Dr. Ananya Sharma',
      });
    expect(bookRes.status).toBe(200);
    expect(bookRes.body.success).toBe(true);
    const apptId = bookRes.body.appointment.id;
    const bookedToken = bookRes.body.token;
    expect(bookedToken).toMatch(/^GM-\d{3}$/);

    // 2. Verify appointment is saved in SQLite
    const dbAppt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    expect(dbAppt).toBeTruthy();
    expect(dbAppt.patient_id).toBe(yuktaId);
    expect(dbAppt.doctor_id).toBe(ananyaId);
    expect(dbAppt.appointment_date).toBe(testDate);
    expect(dbAppt.appointment_time).toBe('09:30');
    expect(dbAppt.status).toBe('scheduled');
    expect(dbAppt.token).toBe(bookedToken);

    // 3. Front Desk user Priya Deshmukh sees the appointment
    const fdAppts = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${priyaToken}`);
    expect(fdAppts.status).toBe(200);
    const foundByPriya = fdAppts.body.appointments.find((a: any) => a.id === apptId);
    expect(foundByPriya).toBeTruthy();
    expect(foundByPriya.patient_name).toBe('Yukta Ravindra Thakur');
    expect(foundByPriya.doctor_name).toBe('Dr. Ananya Sharma');
    expect(foundByPriya.status).toBe('scheduled');

    // 4. Front Desk checks in the patient
    const checkInRes = await request(app)
      .post('/api/queue/check-in')
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({
        patient_id: yuktaId,
        doctor_id: ananyaId,
        appointment_id: apptId,
        department: 'General Checkup',
      });
    expect(checkInRes.status).toBe(200);
    expect(checkInRes.body.token).toBe(bookedToken);
    const queueId = checkInRes.body.queueItem.id;

    // 5. Verify token & queue row in SQLite + token_history
    const dbQueue = db.prepare('SELECT * FROM queue WHERE id = ?').get(queueId);
    expect(dbQueue).toBeTruthy();
    expect(dbQueue.token).toBe(bookedToken);
    expect(dbQueue.status).toBe('waiting');
    const dbApptAfterCheckIn = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    expect(dbApptAfterCheckIn.status).toBe('checked-in');
    expect(dbApptAfterCheckIn.checked_in).toBe(1);
    const tokHistory = db.prepare('SELECT * FROM token_history WHERE token = ?').all(bookedToken);
    expect(tokHistory.length).toBeGreaterThanOrEqual(1);

    // Idempotent second check-in returns the exact same token without duplicates
    const dupCheckIn = await request(app)
      .post('/api/queue/check-in')
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({ patient_id: yuktaId, doctor_id: ananyaId, appointment_id: apptId });
    expect(dupCheckIn.status).toBe(200);
    expect(dupCheckIn.body.token).toBe(bookedToken);
    expect(db.prepare('SELECT COUNT(*) as c FROM queue WHERE appointment_id = ?').get(apptId).c).toBe(1);

    // 6. Dr. Ananya sees Yukta in her queue; Dr. Pratik does NOT see Yukta in his queue
    const ananyaQueue = await request(app)
      .get('/api/queue')
      .set('Authorization', `Bearer ${ananyaToken}`);
    expect(ananyaQueue.status).toBe(200);
    expect(ananyaQueue.body.queue.some((q: any) => q.id === queueId)).toBe(true);

    const pratikQueue = await request(app)
      .get('/api/queue')
      .set('Authorization', `Bearer ${pratikToken}`);
    expect(pratikQueue.status).toBe(200);
    expect(pratikQueue.body.queue.some((q: any) => q.id === queueId)).toBe(false);

    // 7. Dr. Ananya calls the patient (must NOT overwrite appointment status to 'scheduled' or 'in-progress')
    const callRes = await request(app)
      .post('/api/queue/call-next')
      .set('Authorization', `Bearer ${ananyaToken}`)
      .send({ doctor_id: ananyaId });
    expect(callRes.status).toBe(200);
    expect(callRes.body.patient.id).toBe(queueId);
    expect(callRes.body.patient.status).toBe('called');
    expect(db.prepare('SELECT status FROM appointments WHERE id = ?').get(apptId).status).toBe('checked-in');

    // Start consultation advances both queue & appointment to 'in-progress'
    const startRes = await request(app)
      .put(`/api/queue/${queueId}/status`)
      .set('Authorization', `Bearer ${ananyaToken}`)
      .send({ status: 'in-progress' });
    expect(startRes.status).toBe(200);
    expect(db.prepare('SELECT status FROM appointments WHERE id = ?').get(apptId).status).toBe('in-progress');

    // 8. Dr. Ananya completes the consultation
    const completeRes = await request(app)
      .post('/api/consultations')
      .set('Authorization', `Bearer ${ananyaToken}`)
      .send({
        patient_id: yuktaId,
        appointment_id: apptId,
        queue_id: queueId,
        chief_complaint: 'Routine checkup',
        diagnosis: 'Healthy baseline vitals',
        observations: 'Clear lungs, normal BP',
        prescription: 'Vitamin D3 60000 IU weekly',
        vitals: 'BP: 118/76 mmHg | Pulse: 72 bpm',
      });
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.consultationId).toBeTruthy();

    // 9. Verify all relevant dashboards see 'completed' status
    const patientApptsAfter = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`);
    const patientAppt = patientApptsAfter.body.appointments.find((a: any) => a.id === apptId);
    expect(patientAppt.status).toBe('completed');

    const fdApptsAfter = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${priyaToken}`);
    expect(fdApptsAfter.body.appointments.find((a: any) => a.id === apptId).status).toBe('completed');

    const docApptsAfter = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${ananyaToken}`);
    expect(docApptsAfter.body.appointments.find((a: any) => a.id === apptId).status).toBe('completed');

    const patientCons = await request(app)
      .get(`/api/consultations/patient/${yuktaId}`)
      .set('Authorization', `Bearer ${yuktaToken}`);
    expect(patientCons.status).toBe(200);
    expect(patientCons.body.consultations.some((c: any) => c.id === completeRes.body.consultationId)).toBe(true);
  });

  it('prevents duplicate bookings, doctor slot double-booking, and reschedule conflicts; frees slot on cancellation', async () => {
    const first = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({
        patient_id: yuktaId,
        doctor_id: ananyaId,
        appointment_date: '2026-12-15',
        appointment_time: '10:00',
        type: 'General Checkup',
      });
    expect(first.status).toBe(200);
    const firstId = first.body.appointment.id;

    // Duplicate booking by same patient
    const dupSamePatient = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({
        patient_id: yuktaId,
        doctor_id: ananyaId,
        appointment_date: '2026-12-15',
        appointment_time: '10:00',
        type: 'General Checkup',
      });
    expect(dupSamePatient.status).toBe(409);

    // Another patient trying the same doctor slot
    const conflictOtherPatient = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({
        patient_id: patient2Id,
        doctor_id: ananyaId,
        appointment_date: '2026-12-15',
        appointment_time: '10:00',
        type: 'General Checkup',
      });
    expect(conflictOtherPatient.status).toBe(409);

    // Cancel frees the slot so patient2 can book it
    const cancelRes = await request(app)
      .put(`/api/appointments/${firstId}/cancel`)
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({ reason: 'Schedule conflict' });
    expect(cancelRes.status).toBe(200);

    const bookAfterCancel = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({
        patient_id: patient2Id,
        doctor_id: ananyaId,
        appointment_date: '2026-12-15',
        appointment_time: '10:00',
        type: 'General Checkup',
      });
    expect(bookAfterCancel.status).toBe(200);
  });

  it('supports Front Desk walk-in patient registration + immediate booking & check-in, queue reordering, priority, and token preservation on requeue', async () => {
    // Register two walk-in patients via Priya Deshmukh
    const walkIn1 = await request(app)
      .post('/api/patients')
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({
        name: 'Meera Nair',
        phone: '+91 98111 22233',
        gender: 'Female',
      });
    expect(walkIn1.status).toBe(200);
    const w1Id = walkIn1.body.patient.id;

    const w1Appt = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({
        patient_id: w1Id,
        doctor_id: pratikId,
        appointment_date: testDate,
        appointment_time: '11:00',
        type: 'Family Medicine',
        check_in_immediately: true,
      });
    expect(w1Appt.status).toBe(200);
    expect(w1Appt.body.appointment.status).toBe('checked-in');
    const q1Id = w1Appt.body.appointment.queue_id;
    const tok1 = w1Appt.body.token;

    const walkIn2 = await request(app)
      .post('/api/patients')
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({
        name: 'Arjun Verma',
        phone: '+91 98111 44455',
        gender: 'Male',
      });
    expect(walkIn2.status).toBe(200);
    const w2Id = walkIn2.body.patient.id;

    const w2Appt = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({
        patient_id: w2Id,
        doctor_id: pratikId,
        appointment_date: testDate,
        appointment_time: '11:15',
        type: 'Family Medicine',
        check_in_immediately: true,
      });
    expect(w2Appt.status).toBe(200);
    const q2Id = w2Appt.body.appointment.queue_id;
    const tok2 = w2Appt.body.token;
    expect(tok1).not.toBe(tok2);

    // Move q2 up ahead of q1 -> Dr. Pratik's queue should put q2 first
    const moveRes = await request(app)
      .post(`/api/queue/${q2Id}/move`)
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({ direction: 'up' });
    expect(moveRes.status).toBe(200);

    const pratikQueue = await request(app)
      .get('/api/queue')
      .set('Authorization', `Bearer ${pratikToken}`);
    const waitingOrder = pratikQueue.body.queue.filter((q: any) => q.status === 'waiting').map((q: any) => q.id);
    expect(waitingOrder.indexOf(q2Id)).toBeLessThan(waitingOrder.indexOf(q1Id));

    // Set q1 to urgent -> urgent priority must take precedence in queue order and call-next
    const prioRes = await request(app)
      .put(`/api/queue/${q1Id}/priority`)
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({ priority: 'urgent' });
    expect(prioRes.status).toBe(200);

    const calledNext = await request(app)
      .post('/api/queue/call-next')
      .set('Authorization', `Bearer ${pratikToken}`)
      .send({ doctor_id: pratikId });
    expect(calledNext.status).toBe(200);
    expect(calledNext.body.patient.id).toBe(q1Id);
    expect(calledNext.body.patient.token).toBe(tok1);

    // Paused queue status must NOT overwrite appointment status to 'scheduled'
    const pauseRes = await request(app)
      .put(`/api/queue/${q1Id}/status`)
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({ status: 'paused' });
    expect(pauseRes.status).toBe(200);
    expect(db.prepare('SELECT status FROM appointments WHERE id = ?').get(w1Appt.body.appointment.id).status).toBe('checked-in');

    // Requeue q1 -> preserves original token tok1 and keeps appointment checked-in
    const reqRes = await request(app)
      .post(`/api/queue/${q1Id}/requeue`)
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({ note: 'Patient stepped out briefly' });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.queueItem.token).toBe(tok1);
    expect(reqRes.body.queueItem.status).toBe('waiting');
    expect(db.prepare('SELECT status FROM appointments WHERE id = ?').get(w1Appt.body.appointment.id).status).toBe('checked-in');
  });

  it('enforces validation failures, RBAC boundaries, and patient privacy across roles', async () => {
    // Unauthenticated rejected
    expect((await request(app).get('/api/appointments')).status).toBe(401);

    // Invalid time rejected
    const badTime = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({
        patient_id: yuktaId,
        doctor_id: ananyaId,
        appointment_date: '2026-12-20',
        appointment_time: '99:99',
        type: 'General Checkup',
      });
    expect(badTime.status).toBe(400);

    // Patient cannot view other patient's appointments or records, nor access staff patient list
    expect((await request(app).get('/api/patients').set('Authorization', `Bearer ${yuktaToken}`)).status).toBe(403);
    expect((await request(app).get(`/api/consultations/patient/${patient2Id}`).set('Authorization', `Bearer ${yuktaToken}`)).status).toBe(403);

    // Patient cannot book for another patient
    const crossBook = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({
        patient_id: patient2Id,
        doctor_id: ananyaId,
        appointment_date: '2026-12-20',
        appointment_time: '15:00',
        type: 'General Checkup',
      });
    expect(crossBook.status).toBe(403);

    // Patient waiting-board exposes only tokens/rooms, ZERO patient PII
    const boardRes = await request(app)
      .get('/api/queue/waiting-board')
      .set('Authorization', `Bearer ${yuktaToken}`);
    expect(boardRes.status).toBe(200);
    for (const row of boardRes.body.board) {
      expect(row.patient_name).toBeUndefined();
      expect(row.patient_phone).toBeUndefined();
      expect(row.patient_id).toBeUndefined();
    }

    // Front Desk cannot read private clinical consultation notes
    const fdCons = await request(app)
      .get(`/api/consultations/patient/${yuktaId}`)
      .set('Authorization', `Bearer ${priyaToken}`);
    expect(fdCons.status).toBe(403);

    // Doctor cannot call-next for another doctor
    const crossDocCall = await request(app)
      .post('/api/queue/call-next')
      .set('Authorization', `Bearer ${pratikToken}`)
      .send({ doctor_id: ananyaId });
    expect(crossDocCall.status).toBe(403);
  });

  it('supports real doctor slot availability, blocks patient emergency self-booking, updates triage, and allows front-desk edits', async () => {
    const availDate = '2026-12-22';

    // Patient emergency symptom booking is directed to Emergency Care (400 EMERGENCY_TRIAGE_REDIRECT)
    const emergBook = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({
        patient_id: yuktaId,
        doctor_id: ananyaId,
        appointment_date: availDate,
        appointment_time: '09:00',
        type: 'General Checkup',
        reason: 'Severe chest pain and shortness of breath',
        triage_symptoms: ['Chest Pain / Pressure'],
      });
    expect(emergBook.status).toBe(400);
    expect(emergBook.body.code).toBe('EMERGENCY_TRIAGE_REDIRECT');

    // Routine triage booking succeeds and reserves slot in availability endpoint
    const routineBook = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({
        patient_id: yuktaId,
        doctor_id: ananyaId,
        appointment_date: availDate,
        appointment_time: '09:00',
        type: 'General Checkup',
        reason: 'Mild cough for 2 days',
        triage_level: 'routine',
        triage_symptoms: ['Cough / Sore Throat'],
        symptom_duration: '1–3 days',
      });
    expect(routineBook.status).toBe(200);
    const apptId = routineBook.body.appointment.id;
    expect(routineBook.body.appointment.triage_level).toBe('routine');

    const availRes = await request(app)
      .get(`/api/doctors/availability?doctor_id=${ananyaId}&date=${availDate}`)
      .set('Authorization', `Bearer ${patient2Token}`);
    expect(availRes.status).toBe(200);
    const slot0900 = availRes.body.slots.find((s: any) => s.time === '09:00');
    const slot0930 = availRes.body.slots.find((s: any) => s.time === '09:30');
    expect(slot0900.available).toBe(false);
    expect(slot0930.available).toBe(true);
    // Availability never exposes patient PII
    expect(slot0900.patient_name).toBeUndefined();

    // Patient cannot manually call staff-only PUT /triage
    const patTriage = await request(app)
      .put(`/api/appointments/${apptId}/triage`)
      .set('Authorization', `Bearer ${yuktaToken}`)
      .send({ triage_level: 'urgent' });
    expect(patTriage.status).toBe(403);

    // Front Desk updates visit metadata and upgrades triage to urgent
    const fdEdit = await request(app)
      .put(`/api/appointments/${apptId}`)
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({ type: 'Specialist Review', notes: 'Carry chest X-ray film' });
    expect(fdEdit.status).toBe(200);
    expect(fdEdit.body.appointment.type).toBe('Specialist Review');

    const fdTriage = await request(app)
      .put(`/api/appointments/${apptId}/triage`)
      .set('Authorization', `Bearer ${priyaToken}`)
      .send({ triage_level: 'urgent', triage_notes: 'Escalated due to persistent cough' });
    expect(fdTriage.status).toBe(200);
    expect(fdTriage.body.appointment.triage_level).toBe('urgent');
  });
});

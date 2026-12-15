import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../src/context/DataContext';
import PatientDashboard from '../src/pages/PatientDashboard';
import FrontDesk from '../src/pages/FrontDesk';
import DoctorDashboard from '../src/pages/DoctorDashboard';
import { evaluateAppointmentTriage } from '../src/utils/triage';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ClinicOps Triage Engine & Enhanced Multi-Role Appointment Management', () => {
  const today = new Date().toISOString().split('T')[0];

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('classifies symptoms transparently into Routine, Priority, Urgent, and Emergency (non-diagnostic)', () => {
    const routine = evaluateAppointmentTriage({ reason: 'Annual general checkup', symptoms: [], symptomDuration: 'Ongoing / Routine Follow-up' });
    expect(routine.level).toBe('routine');
    expect(routine.isEmergency).toBe(false);

    const priority = evaluateAppointmentTriage({ reason: 'Persistent fatigue', symptomDuration: '4–7 days' });
    expect(priority.level).toBe('priority');
    expect(priority.isEmergency).toBe(false);

    const urgent = evaluateAppointmentTriage({ reason: 'High fever 103F since yesterday', symptoms: ['High Fever (>102°F) or Severe Pain'] });
    expect(urgent.level).toBe('urgent');
    expect(urgent.isEmergency).toBe(false);

    const emergency = evaluateAppointmentTriage({ reason: 'Chest pain and shortness of breath', symptoms: ['Chest Pain / Pressure'] });
    expect(emergency.level).toBe('emergency');
    expect(emergency.isEmergency).toBe(true);
    expect(emergency.recommendedAction).toMatch(/108|Emergency Room/i);
  });

  it('allows Patient to browse/search doctors & open slots, blocks emergency triage booking, and submits triage booking cleanly', async () => {
    const patientUser = { id: 'u-yukta', name: 'Yukta Ravindra Thakur', email: 'yukta@clinicops.com', role: 'patient', abhaVerified: true };
    localStorage.setItem('clinicops_token', 'jwt-pat');
    localStorage.setItem('clinicops_user', JSON.stringify(patientUser));

    let capturedCreateBody: any = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: patientUser });
      if (url.includes('/api/doctors/availability')) {
        return mockJsonResponse({
          success: true,
          doctor: { id: 'u-cooper', name: 'Dr. Pratik Sharma', specialty: 'Family Medicine', department: 'Room 02' },
          date: today,
          slots: [
            { time: '09:00', label: '09:00 AM', available: false, status: 'booked' },
            { time: '10:30', label: '10:30 AM', available: true, status: 'available' },
          ],
        });
      }
      if (url.includes('/api/doctors')) {
        return mockJsonResponse({
          success: true,
          doctors: [
            { id: 'u-cooper', name: 'Dr. Pratik Sharma', specialty: 'Family Medicine', department: 'Room 02', consultation_hours: '09:00 AM – 06:30 PM IST' },
            { id: 'u-rajesh', name: 'Dr. Rajesh Patil', specialty: 'Cardiology', department: 'Room 04', consultation_hours: '09:00 AM – 06:30 PM IST' },
          ],
        });
      }
      if (url.includes('/api/appointments') && init?.method === 'POST') {
        capturedCreateBody = JSON.parse(String(init.body || '{}'));
        return mockJsonResponse({
          success: true,
          token: 'A-021',
          appointment: {
            id: 'appt-new-1',
            patient_id: 'u-yukta',
            patient_name: 'Yukta Ravindra Thakur',
            doctor_id: capturedCreateBody.doctor_id,
            doctor_name: 'Dr. Pratik Sharma',
            appointment_date: capturedCreateBody.appointment_date,
            appointment_time: capturedCreateBody.appointment_time,
            type: capturedCreateBody.type,
            status: 'scheduled',
            token: 'A-021',
            triage_level: capturedCreateBody.triage_level,
          },
        });
      }
      if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
      if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
      if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
      if (url.includes('/api/notifications')) return mockJsonResponse({ success: true, notifications: [], unreadCount: 0 });
      if (url.includes('/api/abha/status')) return mockJsonResponse({ success: true, data: { configured: false, missing: [] } });
      if (url.includes('/api/abha/profile')) return mockJsonResponse({ success: true, data: null });
      return mockJsonResponse({ success: true });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <DataProvider>
          <PatientDashboard />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Find doctors/i })).toBeInTheDocument();
    });

    // Open Doctor Directory and filter by Cardiology
    fireEvent.click(screen.getByRole('button', { name: /Find doctors/i }));
    const dirModal = await screen.findByRole('dialog', { name: /Clinic Doctors Directory/i });
    expect(within(dirModal).getByText(/Clinic Doctors & Real-Time Slot Availability/i)).toBeInTheDocument();
    fireEvent.change(within(dirModal).getByPlaceholderText(/Search doctor, speciality/i), { target: { value: 'Rajesh' } });
    expect(within(dirModal).getByText(/Dr\. Rajesh Patil/i)).toBeInTheDocument();
    expect(within(dirModal).queryByText(/^Dr\. Pratik Sharma$/i)).not.toBeInTheDocument();

    // Clear search, inspect slots for Pratik, and click open 10:30 AM slot
    fireEvent.change(within(dirModal).getByPlaceholderText(/Search doctor, speciality/i), { target: { value: '' } });
    fireEvent.click(within(dirModal).getAllByRole('button', { name: /View Open Slots/i })[0]);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '10:30 AM' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '09:00 AM' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '10:30 AM' }));

    // Booking modal opens cleanly: trigger Emergency symptom first -> pauses routine booking & shows ER actions
    await waitFor(() => {
      expect(screen.getByText(/Pre-Visit Triage Check/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Chest Pain \/ Pressure/i }));
    expect(screen.getByText(/Routine Booking Paused — Emergency Care Required/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Call 108 \/ 112 Emergency/i })).toHaveAttribute('href', 'tel:108');
    expect(screen.getByRole('button', { name: /Find Nearest ER \/ Hospital/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate Token & Confirm Booking/i })).not.toBeInTheDocument();

    // Uncheck emergency symptom and select Fever -> submits as urgent/routine triage cleanly
    fireEvent.click(screen.getByRole('button', { name: /Chest Pain \/ Pressure/i }));
    fireEvent.click(screen.getByRole('button', { name: /Fever \/ Chills/i }));
    fireEvent.click(screen.getByRole('button', { name: /Generate Token & Confirm Booking/i }));

    await waitFor(() => {
      expect(capturedCreateBody).toBeTruthy();
      expect(capturedCreateBody.triage_symptoms).toContain('Fever / Chills');
      expect(capturedCreateBody.appointment_time).toBe('10:30');
    });
  });

  it('supports Front Desk multi-facet filters, triage updates, and Daily Report export', async () => {
    const fdUser = { id: 'u-fd', name: 'Anjali Mehta', email: 'frontdesk@clinicops.com', role: 'frontdesk' };
    localStorage.setItem('clinicops_token', 'jwt-fd');
    localStorage.setItem('clinicops_user', JSON.stringify(fdUser));

    let triageUpdatedPayload: any = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: fdUser });
      if (url.includes('/api/doctors/availability')) {
        return mockJsonResponse({ success: true, doctor: { id: 'u-cooper', name: 'Dr. Pratik Sharma' }, date: today, slots: [] });
      }
      if (url.includes('/api/doctors')) {
        return mockJsonResponse({
          success: true,
          doctors: [
            { id: 'u-cooper', name: 'Dr. Pratik Sharma', specialty: 'Family Medicine', department: 'Room 02' },
            { id: 'u-rajesh', name: 'Dr. Rajesh Patil', specialty: 'Cardiology', department: 'Room 04' },
          ],
        });
      }
      if (url.includes('/api/patients')) {
        return mockJsonResponse({
          success: true,
          patients: [{ id: 'u-yukta', name: 'Yukta Ravindra Thakur', phone: '+91 98201 45892', email: 'yukta@clinicops.com' }],
          total: 1,
        });
      }
      if (url.includes('/api/appointments/appt-1/triage') && init?.method === 'PUT') {
        triageUpdatedPayload = JSON.parse(String(init.body || '{}'));
        return mockJsonResponse({
          success: true,
          appointment: {
            id: 'appt-1',
            patient_id: 'u-yukta',
            patient_name: 'Yukta Ravindra Thakur',
            doctor_id: 'u-cooper',
            doctor_name: 'Dr. Pratik Sharma',
            appointment_date: today,
            appointment_time: '10:30',
            type: 'General Checkup',
            status: 'scheduled',
            triage_level: triageUpdatedPayload.triage_level,
          },
        });
      }
      if (url.includes('/api/appointments/appt-1') && init?.method === 'PUT') {
        return mockJsonResponse({
          success: true,
          appointment: {
            id: 'appt-1',
            patient_id: 'u-yukta',
            patient_name: 'Yukta Ravindra Thakur',
            doctor_id: 'u-cooper',
            doctor_name: 'Dr. Pratik Sharma',
            appointment_date: today,
            appointment_time: '10:30',
            type: 'General Checkup',
            status: 'scheduled',
          },
        });
      }
      if (url.includes('/api/appointments')) {
        return mockJsonResponse({
          success: true,
          appointments: [
            {
              id: 'appt-1',
              patient_id: 'u-yukta',
              patient_name: 'Yukta Ravindra Thakur',
              doctor_id: 'u-cooper',
              doctor_name: 'Dr. Pratik Sharma',
              doctor_specialty: 'Family Medicine',
              appointment_date: today,
              appointment_time: '10:30',
              type: 'General Checkup',
              status: 'scheduled',
              token: 'A-012',
              triage_level: 'routine',
            },
            {
              id: 'appt-2',
              patient_id: 'u-rohan',
              patient_name: 'Rohan Kulkarni',
              doctor_id: 'u-rajesh',
              doctor_name: 'Dr. Rajesh Patil',
              doctor_specialty: 'Cardiology',
              appointment_date: today,
              appointment_time: '18:00',
              type: 'Cardiology Consult',
              status: 'checked-in',
              token: 'CD-010',
              triage_level: 'priority',
            },
          ],
        });
      }
      if (url.includes('/api/queue/audit-history')) return mockJsonResponse({ success: true, history: [] });
      if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
      return mockJsonResponse({ success: true });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <DataProvider>
          <FrontDesk />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Appointments \(2\)/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Appointments \(2\)/i }));
    expect(screen.getByText(/Yukta Ravindra Thakur/i)).toBeInTheDocument();
    expect(screen.getByText(/Rohan Kulkarni/i)).toBeInTheDocument();

    // Filter by Cardiology department
    fireEvent.change(screen.getByLabelText(/Filter appointments by department/i), { target: { value: 'Cardiology' } });
    expect(screen.getByText(/Rohan Kulkarni/i)).toBeInTheDocument();
    expect(screen.queryByText(/Yukta Ravindra Thakur/i)).not.toBeInTheDocument();

    // Reset filter and open Yukta Visit Details -> Edit / Triage update
    fireEvent.change(screen.getByLabelText(/Filter appointments by department/i), { target: { value: 'all' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Details/i })[0]);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Edit \/ Reschedule \/ Triage/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Edit \/ Reschedule \/ Triage/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Appointment Updates/i }));
    await waitFor(() => {
      expect(triageUpdatedPayload).toBeTruthy();
    });

    // Open Daily Report modal
    fireEvent.click(screen.getByRole('button', { name: /Daily Report/i }));
    await waitFor(() => {
      expect(screen.getByText(/Daily Appointment & Token Report/i)).toBeInTheDocument();
    });
  });

  it('allows Doctor to confirm and cancel appointments from Schedule with confirmation and triage visibility', async () => {
    const docUser = { id: 'u-cooper', name: 'Dr. Pratik Sharma', email: 'doctor@clinicops.com', role: 'doctor', specialty: 'Family Medicine', department: 'Room 02' };
    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(docUser));

    let statusUpdateBody: any = null;
    let cancelCalled = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: docUser });
      if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [docUser] });
      if (url.includes('/api/care-team')) return mockJsonResponse({ success: true, staff: [] });
      if (url.includes('/api/patients')) return mockJsonResponse({ success: true, patients: [], total: 0 });
      if (url.includes('/api/appointments/appt-doc-1/cancel') && init?.method === 'PUT') {
        cancelCalled = true;
        return mockJsonResponse({ success: true, message: 'Appointment cancelled successfully' });
      }
      if (url.includes('/api/appointments/appt-doc-1') && init?.method === 'PUT') {
        statusUpdateBody = JSON.parse(String(init.body || '{}'));
        return mockJsonResponse({
          success: true,
          appointment: {
            id: 'appt-doc-1',
            patient_id: 'u-yukta',
            patient_name: 'Yukta Ravindra Thakur',
            doctor_id: 'u-cooper',
            doctor_name: 'Dr. Pratik Sharma',
            appointment_date: today,
            appointment_time: '10:30',
            type: 'Follow-up',
            status: statusUpdateBody.status,
            token: 'A-012',
            triage_level: 'urgent',
          },
        });
      }
      if (url.includes('/api/appointments')) {
        return mockJsonResponse({
          success: true,
          appointments: [
            {
              id: 'appt-doc-1',
              patient_id: 'u-yukta',
              patient_name: 'Yukta Ravindra Thakur',
              doctor_id: 'u-cooper',
              doctor_name: 'Dr. Pratik Sharma',
              appointment_date: today,
              appointment_time: '10:30',
              type: 'Follow-up',
              status: 'scheduled',
              token: 'A-012',
              triage_level: 'urgent',
              triage_symptoms: 'High fever',
              symptom_duration: '1–3 days',
            },
          ],
        });
      }
      if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
      if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
      if (url.includes('/api/notifications')) return mockJsonResponse({ success: true, notifications: [], unreadCount: 0 });
      return mockJsonResponse({ success: true });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/doctor/schedule']}>
        <DataProvider>
          <DoctorDashboard page="schedule" />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Yukta Ravindra Thakur/i).length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText(/Symptoms: High fever/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Visit/i }));
    await waitFor(() => {
      expect(statusUpdateBody?.status).toBe('confirmed');
    });

    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Yes, Cancel/i }));
    await waitFor(() => {
      expect(cancelCalled).toBe(true);
    });
  });
});

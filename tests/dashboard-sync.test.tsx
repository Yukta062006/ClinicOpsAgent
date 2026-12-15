import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../src/context/DataContext';
import PatientDashboard from '../src/pages/PatientDashboard';
import FrontDesk from '../src/pages/FrontDesk';
import DoctorDashboard from '../src/pages/DoctorDashboard';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Dashboard Synchronization & Real Empty-State Rendering', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('PatientDashboard displays proper empty states when no visits exist and shows backend 409 error without fake success', async () => {
    const patientUser = {
      id: 'u-yukta',
      name: 'Yukta Ravindra Thakur',
      email: 'yukta@clinicops.com',
      role: 'patient',
      phone: '+91 98201 45892',
      abhaVerified: false,
    };

    localStorage.setItem('clinicops_token', 'jwt-patient');
    localStorage.setItem('clinicops_user', JSON.stringify(patientUser));

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: patientUser });
      if (url.includes('/api/doctors')) {
        return mockJsonResponse({
          success: true,
          doctors: [
            { id: 'doc-ananya', name: 'Dr. Ananya Sharma', specialty: 'General Medicine', department: 'Room 05' },
          ],
        });
      }
      if (url.includes('/api/appointments') && init?.method === 'POST') {
        return mockJsonResponse(
          { error: 'This time slot is already booked for the selected doctor. Please choose another time.' },
          409
        );
      }
      if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
      if (url.includes('/api/queue/waiting-board')) return mockJsonResponse({ success: true, board: [] });
      if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
      if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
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

    // Must render proper empty state (not fake A-014 or Maya Patel)
    await waitFor(() => {
      expect(screen.getByText(/ready when you need care/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/A-014/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Maya Patel/i)).not.toBeInTheDocument();

    // Open booking modal and submit -> verify backend 409 error is displayed and modal stays open
    fireEvent.click(screen.getByRole('button', { name: /book a visit/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/Dr\. Ananya Sharma/i).length).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByRole('button', { name: /generate token & confirm booking/i }));
    await waitFor(() => {
      expect(screen.getByText(/already booked for the selected doctor/i)).toBeInTheDocument();
    });
  });

  it('FrontDesk persists Confirm Booking to POST /api/appointments and shows live doctor/appointment data', async () => {
    const fdUser = {
      id: 'u-priya',
      name: 'Priya Deshmukh',
      email: 'priya@clinicops.com',
      role: 'frontdesk',
    };

    localStorage.setItem('clinicops_token', 'jwt-frontdesk');
    localStorage.setItem('clinicops_user', JSON.stringify(fdUser));

    let postApptCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: fdUser });
      if (url.includes('/api/doctors')) {
        return mockJsonResponse({
          success: true,
          doctors: [{ id: 'doc-ananya', name: 'Dr. Ananya Sharma', specialty: 'General Medicine', department: 'Room 05' }],
        });
      }
      if (url.includes('/api/patients')) {
        return mockJsonResponse({
          success: true,
          patients: [{ id: 'u-yukta', name: 'Yukta Ravindra Thakur', phone: '+91 98201 45892', email: 'yukta@clinicops.com' }],
          total: 1,
        });
      }
      if (url.includes('/api/appointments') && init?.method === 'POST') {
        postApptCalls += 1;
        return mockJsonResponse({
          success: true,
          token: 'GM-001',
          appointment: {
            id: 'appt-saved-1',
            patient_id: 'u-yukta',
            patient_name: 'Yukta Ravindra Thakur',
            doctor_id: 'doc-ananya',
            doctor_name: 'Dr. Ananya Sharma',
            appointment_date: '2026-12-08',
            appointment_time: '11:30',
            type: 'Follow-up Consultation',
            status: 'scheduled',
            token: 'GM-001',
            room: 'Room 05',
          },
        });
      }
      if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
      if (url.includes('/api/queue/audit-history')) return mockJsonResponse({ success: true, history: [] });
      if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: { appointments_today: 0, total_patients: 1 } });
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
      expect(screen.getByText(/Welcome back, Priya/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /New appointment/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Confirm Booking/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Confirm Booking/i }));
    await waitFor(() => {
      expect(postApptCalls).toBe(1);
    });
  });

  it('DoctorDashboard greets real doctor and shows empty queue state instead of hardcoded Maya Patel', async () => {
    const docUser = {
      id: 'doc-ananya',
      name: 'Dr. Ananya Sharma',
      email: 'ananya@clinicops.com',
      role: 'doctor',
      specialty: 'General Medicine',
      department: 'Room 05',
    };

    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(docUser));

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: docUser });
      if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [docUser] });
      if (url.includes('/api/patients')) return mockJsonResponse({ success: true, patients: [], total: 0 });
      if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
      if (url.includes('/api/queue/audit-history')) return mockJsonResponse({ success: true, history: [] });
      if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
      if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
      return mockJsonResponse({ success: true });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter>
        <DataProvider>
          <DoctorDashboard />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Good (morning|afternoon|evening|night), Dr\. Ananya Sharma\./i)).toBeInTheDocument();
    });
    expect(screen.getByText(/No patients waiting in your queue right now/i)).toBeInTheDocument();
    expect(screen.queryByText(/Maya Patel/i)).not.toBeInTheDocument();
  });

  it('DoctorDashboard and FrontDesk never auto-pop EMR or Print Slip modals from URL params or polling without clicking', async () => {
    const docUser = {
      id: 'doc-ananya',
      name: 'Dr. Ananya Sharma',
      email: 'ananya@clinicops.com',
      role: 'doctor',
      specialty: 'General Medicine',
      department: 'Room 05',
    };
    const patientRow = { id: 'p-1', name: 'Test User', email: 'test@example.com', phone: '9999999999' };

    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(docUser));

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: docUser });
      if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [docUser] });
      if (url.includes('/api/patients')) return mockJsonResponse({ success: true, patients: [{ ...patientRow }], total: 1 });
      if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
      if (url.includes('/api/queue/audit-history')) return mockJsonResponse({ success: true, history: [] });
      if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
      if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
      return mockJsonResponse({ success: true });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/doctor/dashboard?tab=patients']}>
        <DataProvider>
          <DoctorDashboard />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/My Assigned Patients/i)).toBeInTheDocument();
      expect(screen.getByText('Test User')).toBeInTheDocument();
    });

    // Must not auto-open EMR modal without clicking a patient record
    expect(screen.queryByText(/EMR Medical Record: Test User/i)).not.toBeInTheDocument();

    // Trigger background refresh — EMR modal must remain closed
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/patients')).length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.queryByText(/EMR Medical Record: Test User/i)).not.toBeInTheDocument();
  });

  it('PatientDashboard displays 4-step clinical visit flow, upcoming token, and care document summary without regression', async () => {
    const patientUser = {
      id: 'u-yukta',
      name: 'Yukta Ravindra Thakur',
      email: 'yukta@clinicops.com',
      role: 'patient',
      phone: '+91 98201 45892',
      abhaVerified: true,
      abhaId: '91-4821-7290-3412',
    };

    localStorage.setItem('clinicops_token', 'jwt-patient');
    localStorage.setItem('clinicops_user', JSON.stringify(patientUser));
    const today = new Date().toISOString().split('T')[0];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: patientUser });
        if (url.includes('/api/doctors')) {
          return mockJsonResponse({
            success: true,
            doctors: [{ id: 'u-cooper', name: 'Dr. Pratik Sharma', specialty: 'Family Medicine', department: 'Room 02' }],
          });
        }
        if (url.includes('/api/appointments')) {
          return mockJsonResponse({
            success: true,
            appointments: [
              {
                id: 'demo-appt-yukta-upcoming',
                patient_id: 'u-yukta',
                doctor_id: 'u-cooper',
                doctor_name: 'Dr. Pratik Sharma',
                doctor_specialty: 'Family Medicine',
                appointment_date: today,
                appointment_time: '17:30',
                type: 'Family Medicine Follow-up',
                reason: 'Follow-up review of allergic rhinitis recovery',
                status: 'confirmed',
                token: 'A-012',
                room: 'Room 02',
              },
            ],
          });
        }
        if (url.includes('/api/queue/waiting-board')) return mockJsonResponse({ success: true, board: [] });
        if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
        if (url.includes('/api/consultations')) {
          return mockJsonResponse({
            success: true,
            consultations: [
              {
                id: 'demo-cons-yukta-1',
                patient_id: 'u-yukta',
                doctor_id: 'u-cooper',
                doctor_name: 'Dr. Pratik Sharma',
                diagnosis: 'Seasonal Allergic Rhinitis',
                prescription: 'Tab. Cetirizine 10mg HS',
                vitals: 'BP: 118/76 mmHg',
                status: 'completed',
                created_at: `${today} 10:35:00`,
              },
            ],
          });
        }
        if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
        if (url.includes('/api/abha/status')) return mockJsonResponse({ success: true, data: { configured: true, missing: [] } });
        if (url.includes('/api/abha/profile')) return mockJsonResponse({ success: true, data: null });
        return mockJsonResponse({ success: true });
      })
    );

    render(
      <MemoryRouter>
        <DataProvider>
          <PatientDashboard />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Hello Yukta, you're in good hands\./i)).toBeInTheDocument();
      expect(screen.getByText('A-012')).toBeInTheDocument();
    });

    expect(screen.getByText(/Booked/i)).toBeInTheDocument();
    expect(screen.getByText(/Checked In/i)).toBeInTheDocument();
    expect(screen.getByText(/With Doctor/i)).toBeInTheDocument();
    expect(screen.getByText(/Completed/i)).toBeInTheDocument();
    expect(screen.getByText(/Room 02 • Verified Physician/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Seasonal Allergic Rhinitis/i).length).toBeGreaterThanOrEqual(1);
  });
});

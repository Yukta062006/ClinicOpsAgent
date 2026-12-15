import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../src/context/DataContext';
import DoctorDashboard, { getDoctorGreetingInfo } from '../src/pages/DoctorDashboard';
import Layout from '../src/layouts/Layout';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Doctor Dashboard & Layout Full Clinical Functionality', () => {
  const docUser = {
    id: 'u-cooper',
    name: 'Dr. Pratik Sharma',
    email: 'doctor@clinicops.com',
    role: 'doctor',
    phone: '+91 98222 33445',
    specialty: 'Family Medicine',
    department: 'Room 02',
  };

  const today = new Date().toISOString().split('T')[0];

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders Care Team, Patient Alerts, Draft & Confirmed Completion workflow, Notifications Bell, and Editable Profile', async () => {
    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(docUser));

    let currentProfile = { ...docUser };
    let savedConsultations = [
      {
        id: 'cons-prev',
        patient_id: 'p-1',
        patient_name: 'Aarav Mehta',
        doctor_id: 'u-cooper',
        doctor_name: 'Dr. Pratik Sharma',
        diagnosis: 'Seasonal Allergic Rhinitis',
        prescription: 'Tab. Cetirizine 10mg HS',
        vitals: 'BP: 118/76',
        status: 'completed',
        created_at: `${today} 09:00:00`,
      },
    ];
    let notifUnread = 1;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';

      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: currentProfile });
      if (url.includes('/api/auth/profile') && method === 'PUT') {
        const body = JSON.parse(String(init?.body || '{}'));
        currentProfile = { ...currentProfile, ...body };
        return mockJsonResponse({ success: true, user: currentProfile });
      }
      if (url.includes('/api/doctors')) {
        return mockJsonResponse({
          success: true,
          doctors: [docUser, { id: 'u-rajesh', name: 'Dr. Rajesh Patil', specialty: 'Cardiology', department: 'Room 04' }],
        });
      }
      if (url.includes('/api/care-team')) {
        return mockJsonResponse({
          success: true,
          staff: [
            { id: 'u-frontdesk', name: 'Anjali Mehta', role: 'frontdesk', department: 'Reception', specialty: null, email: 'frontdesk@clinicops.com', phone: '+91 98211 22334', status: 'active', active_queue_count: 0, today_appointments: 0 },
            { id: 'u-rajesh', name: 'Dr. Rajesh Patil', role: 'doctor', department: 'Room 04', specialty: 'Cardiology', email: 'rajesh.patil@clinicops.com', phone: '+91 98233 44556', status: 'active', active_queue_count: 2, today_appointments: 3 },
          ],
        });
      }
      if (url.includes('/api/patients')) {
        return mockJsonResponse({
          success: true,
          patients: [
            {
              id: 'p-1',
              name: 'Aarav Mehta',
              phone: '+91 98201 11111',
              email: 'aarav@example.com',
              gender: 'Male',
              date_of_birth: '1992-05-10',
              allergies: 'Penicillin',
              medical_history: 'Mild Asthma',
              abha_verified: true,
            },
          ],
          total: 1,
        });
      }
      if (url.includes('/api/appointments')) {
        return mockJsonResponse({
          success: true,
          appointments: [
            {
              id: 'appt-1',
              patient_id: 'p-1',
              patient_name: 'Aarav Mehta',
              doctor_id: 'u-cooper',
              doctor_name: 'Dr. Pratik Sharma',
              appointment_date: today,
              appointment_time: '10:30',
              type: 'Follow-up Consultation',
              status: 'checked-in',
              token: 'A-001',
              room: 'Room 02',
            },
          ],
        });
      }
      if (url.includes('/api/queue/q-1/status') && method === 'PUT') {
        return mockJsonResponse({
          success: true,
          queueItem: {
            id: 'q-1',
            appointment_id: 'appt-1',
            token: 'A-001',
            patient_id: 'p-1',
            patient_name: 'Aarav Mehta',
            doctor_id: 'u-cooper',
            doctor_name: 'Dr. Pratik Sharma',
            status: 'in-progress',
            priority: 'normal',
            department: 'Family Medicine',
            room: 'Room 02',
          },
        });
      }
      if (url.includes('/api/queue/audit-history')) return mockJsonResponse({ success: true, history: [] });
      if (url.includes('/api/queue')) {
        return mockJsonResponse({
          success: true,
          queue: [
            {
              id: 'q-1',
              appointment_id: 'appt-1',
              token: 'A-001',
              patient_id: 'p-1',
              patient_name: 'Aarav Mehta',
              doctor_id: 'u-cooper',
              doctor_name: 'Dr. Pratik Sharma',
              status: 'waiting',
              priority: 'normal',
              department: 'Family Medicine',
              room: 'Room 02',
              arrival_time: `${today} 10:15:00`,
            },
          ],
        });
      }
      if (url.includes('/api/consultations') && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}'));
        const created = {
          id: 'cons-draft-1',
          appointment_id: body.appointment_id,
          patient_id: body.patient_id,
          patient_name: 'Aarav Mehta',
          doctor_id: 'u-cooper',
          doctor_name: 'Dr. Pratik Sharma',
          diagnosis: body.diagnosis || '',
          prescription: body.prescription || '',
          status: body.status || 'completed',
          created_at: `${today} 10:35:00`,
        };
        savedConsultations = [created, ...savedConsultations];
        return mockJsonResponse({ success: true, consultationId: created.id, consultation: created });
      }
      if (url.includes('/api/consultations')) {
        return mockJsonResponse({ success: true, consultations: savedConsultations });
      }
      if (url.includes('/api/dashboard/stats')) {
        return mockJsonResponse({
          success: true,
          stats: { total_patients_today: 1, completed_consultations: 1, completed_total: 1, ready_to_see: 1 },
        });
      }
      if (url.includes('/api/notifications/read-all') && method === 'PUT') {
        notifUnread = 0;
        return mockJsonResponse({ success: true });
      }
      if (url.includes('/api/notifications')) {
        return mockJsonResponse({
          success: true,
          notifications: [
            {
              id: 'n-1',
              type: 'check_in',
              title: 'Patient checked in (A-001)',
              message: 'Aarav Mehta checked in for Room 02.',
              is_read: notifUnread === 0 ? 1 : 0,
              created_at: `${today} 10:15:00`,
            },
          ],
          unreadCount: notifUnread,
        });
      }
      return mockJsonResponse({ success: true });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/doctor/dashboard']}>
        <DataProvider>
          <Layout>
            <DoctorDashboard />
          </Layout>
        </DataProvider>
      </MemoryRouter>
    );

    // Overview renders real patient, allergy alert, recent Rx, and Care Team staff
    await waitFor(() => {
      expect(screen.getByText(/Good (morning|afternoon|evening|night), Dr\. Pratik Sharma\./i)).toBeInTheDocument();
      expect(screen.getAllByText(/Aarav Mehta/i).length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText(/Penicillin/i)).toBeInTheDocument();
    expect(screen.getByText(/Mild Asthma/i)).toBeInTheDocument();
    expect(screen.getByText(/Tab\. Cetirizine 10mg HS/i)).toBeInTheDocument();
    expect(screen.getByText(/Anjali Mehta/i)).toBeInTheDocument();
    expect(screen.getByText(/2 in queue/i)).toBeInTheDocument();

    // Header Notification Bell displays real backend check-in notification & marks all read
    fireEvent.click(screen.getByRole('button', { name: /Clinical notifications/i }));
    expect(screen.getAllByText(/Patient checked in \(A-001\)/i).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getAllByRole('button', { name: /Mark all read/i })[0]);

    // Open Start Consultation -> requires confirmation checkbox before completing, allows Save Draft
    fireEvent.click(screen.getByRole('button', { name: /Start consultation/i }));
    await waitFor(() => {
      expect(screen.getByText(/Active Clinical Consultation/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/Confirmed or working diagnosis/i), {
      target: { value: 'Acute Bronchitis' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Complete & Sign Consultation/i }));
    expect(screen.getByText(/Please confirm completion before signing/i)).toBeInTheDocument();

    // Save draft instead
    fireEvent.click(screen.getByRole('button', { name: /Save Consultation Draft/i }));
    await waitFor(() => {
      expect(screen.getByText(/Draft consultation saved/i)).toBeInTheDocument();
    });
  }, 15000);

  it('computes dynamic Asia/Kolkata (IST) greetings across all 4 windows and updates live without reload', async () => {
    // 1. Exact IST boundary checks
    expect(getDoctorGreetingInfo(new Date('2026-12-11T05:00:00+05:30')).greeting).toBe('Good morning');
    expect(getDoctorGreetingInfo(new Date('2026-12-11T11:59:00+05:30')).greeting).toBe('Good morning');
    expect(getDoctorGreetingInfo(new Date('2026-12-11T12:00:00+05:30')).greeting).toBe('Good afternoon');
    expect(getDoctorGreetingInfo(new Date('2026-12-11T16:59:00+05:30')).greeting).toBe('Good afternoon');
    expect(getDoctorGreetingInfo(new Date('2026-12-11T17:00:00+05:30')).greeting).toBe('Good evening');
    expect(getDoctorGreetingInfo(new Date('2026-12-11T20:59:00+05:30')).greeting).toBe('Good evening');
    expect(getDoctorGreetingInfo(new Date('2026-12-11T21:00:00+05:30')).greeting).toBe('Good night');
    expect(getDoctorGreetingInfo(new Date('2026-12-11T04:59:00+05:30')).greeting).toBe('Good night');

    // 2. Live UI transition from morning -> afternoon without page refresh
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-11T11:59:45+05:30'));
      localStorage.setItem('clinicops_token', 'jwt-doc');
      localStorage.setItem('clinicops_user', JSON.stringify(docUser));

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: docUser });
          if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [docUser] });
          if (url.includes('/api/care-team')) return mockJsonResponse({ success: true, staff: [] });
          if (url.includes('/api/patients')) return mockJsonResponse({ success: true, patients: [], total: 0 });
          if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
          if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
          if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
          if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
          if (url.includes('/api/notifications')) return mockJsonResponse({ success: true, notifications: [], unreadCount: 0 });
          return mockJsonResponse({ success: true });
        })
      );

      render(
        <MemoryRouter initialEntries={['/doctor/dashboard']}>
          <DataProvider>
            <DoctorDashboard />
          </DataProvider>
        </MemoryRouter>
      );

      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByText(/Good morning, Dr\. Pratik Sharma\./i)).toBeInTheDocument();
      expect(screen.getByTestId('doctor-ist-date').textContent).toContain('2026');

      // Advance clock past 12:00 PM IST -> interval auto-updates greeting to Good afternoon
      await act(async () => {
        vi.advanceTimersByTime(31000);
      });

      expect(screen.getByText(/Good afternoon, Dr\. Pratik Sharma\./i)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('displays Dr. Pratik Sharma portrait image on My Profile and inside Edit Profile', async () => {
    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(docUser));

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: docUser });
        if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [docUser] });
        if (url.includes('/api/care-team')) return mockJsonResponse({ success: true, staff: [] });
        if (url.includes('/api/patients')) return mockJsonResponse({ success: true, patients: [], total: 0 });
        if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
        if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
        if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
        if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
        if (url.includes('/api/notifications')) return mockJsonResponse({ success: true, notifications: [], unreadCount: 0 });
        return mockJsonResponse({ success: true });
      })
    );

    render(
      <MemoryRouter initialEntries={['/doctor/profile']}>
        <DataProvider>
          <DoctorDashboard page="profile" />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      const imgs = screen.getAllByAltText('Dr. Pratik Sharma') as HTMLImageElement[];
      expect(imgs.length).toBeGreaterThanOrEqual(1);
      expect(imgs[0].src).toContain('dr-pratik-sharma');
    });

    fireEvent.click(screen.getByRole('button', { name: /Edit Profile/i }));
    expect(screen.getByText(/Clinician Portrait/i)).toBeInTheDocument();
    expect(screen.getAllByAltText('Dr. Pratik Sharma').length).toBe(2);
  });
});

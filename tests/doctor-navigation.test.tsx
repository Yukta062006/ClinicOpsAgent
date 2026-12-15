import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import App from '../src/App';
import { getTodayIST } from '../src/components/doctor/DoctorAppointmentCalendar';

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: any) => <div data-testid="map-container">{children}</div>,
  TileLayer: () => <div data-testid="tile-layer" />,
  Marker: ({ children }: any) => <div data-testid="marker">{children}</div>,
  Popup: ({ children }: any) => <div data-testid="popup">{children}</div>,
  useMap: () => ({ setView: vi.fn(), flyTo: vi.fn() }),
}));

vi.mock('leaflet', () => ({
  default: {
    icon: vi.fn().mockReturnValue({}),
    divIcon: vi.fn().mockReturnValue({}),
  },
  icon: vi.fn().mockReturnValue({}),
  divIcon: vi.fn().mockReturnValue({}),
}));

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Doctor Dashboard Multi-Page Navigation, Overview & Browser History', () => {
  const today = getTodayIST();
  const initialDoc = {
    id: 'u-pratik',
    name: 'Dr. Pratik Sharma',
    email: 'doctor@clinicops.com',
    role: 'doctor',
    phone: '+91 98222 33445',
    specialty: 'Family Medicine',
    department: 'Room 02',
  };

  function setupMockBackend() {
    let profileState = { ...initialDoc };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';

      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: profileState });
      if (url.includes('/api/auth/profile') && method === 'PUT') {
        const body = JSON.parse(String(init?.body || '{}'));
        profileState = { ...profileState, ...body };
        return mockJsonResponse({ success: true, user: profileState });
      }
      if (url.includes('/api/doctors')) {
        return mockJsonResponse({ success: true, doctors: [profileState] });
      }
      if (url.includes('/api/care-team')) {
        return mockJsonResponse({
          success: true,
          staff: [
            {
              id: 'u-frontdesk',
              name: 'Anjali Mehta',
              role: 'frontdesk',
              department: 'Reception',
              specialty: null,
              email: 'frontdesk@clinicops.com',
              phone: '+91 98211 22334',
              status: 'active',
              active_queue_count: 0,
              today_appointments: 0,
            },
          ],
        });
      }
      if (url.includes('/api/patients')) {
        return mockJsonResponse({
          success: true,
          patients: [
            {
              id: 'pat-ananya',
              name: 'Ananya Deshmukh',
              phone: '+91 98201 11223',
              email: 'ananya.d@example.com',
              gender: 'Female',
              date_of_birth: '1994-03-14',
              allergies: 'Aspirin',
              medical_history: 'Hypothyroidism',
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
              id: 'appt-nav-1',
              patient_id: 'pat-ananya',
              patient_name: 'Ananya Deshmukh',
              doctor_id: 'u-pratik',
              doctor_name: 'Dr. Pratik Sharma',
              appointment_date: today,
              appointment_time: '10:30',
              type: 'Follow-up Consultation',
              reason: 'Thyroid review',
              status: 'checked-in',
              token: 'A-101',
              room: 'Room 02',
              checked_in: true,
              queue_id: 'q-nav-1',
              queue_status: 'waiting',
            },
          ],
        });
      }
      if (url.includes('/api/queue/audit-history')) return mockJsonResponse({ success: true, history: [] });
      if (url.includes('/api/queue')) {
        return mockJsonResponse({
          success: true,
          queue: [
            {
              id: 'q-nav-1',
              appointment_id: 'appt-nav-1',
              token: 'A-101',
              patient_id: 'pat-ananya',
              patient_name: 'Ananya Deshmukh',
              doctor_id: 'u-pratik',
              doctor_name: 'Dr. Pratik Sharma',
              status: 'waiting',
              priority: 'normal',
              department: 'Family Medicine',
              room: 'Room 02',
              arrival_time: `${today} 10:10:00`,
            },
          ],
        });
      }
      if (url.includes('/api/consultations/patient/')) {
        return mockJsonResponse({
          success: true,
          consultations: [
            {
              id: 'cons-nav-1',
              appointment_id: 'appt-old-1',
              patient_id: 'pat-ananya',
              patient_name: 'Ananya Deshmukh',
              doctor_id: 'u-pratik',
              doctor_name: 'Dr. Pratik Sharma',
              diagnosis: 'Subclinical Hypothyroidism',
              prescription: 'Tab. Levothyroxine 25mcg OD',
              vitals: 'BP: 118/76',
              status: 'completed',
              created_at: `${today} 08:30:00`,
            },
          ],
        });
      }
      if (url.includes('/api/consultations')) {
        return mockJsonResponse({
          success: true,
          consultations: [
            {
              id: 'cons-nav-1',
              appointment_id: 'appt-old-1',
              patient_id: 'pat-ananya',
              patient_name: 'Ananya Deshmukh',
              doctor_id: 'u-pratik',
              doctor_name: 'Dr. Pratik Sharma',
              diagnosis: 'Subclinical Hypothyroidism',
              prescription: 'Tab. Levothyroxine 25mcg OD',
              vitals: 'BP: 118/76',
              status: 'completed',
              created_at: `${today} 08:30:00`,
            },
          ],
        });
      }
      if (url.includes('/api/dashboard/stats')) {
        return mockJsonResponse({
          success: true,
          stats: { total_patients_today: 1, completed_consultations: 1, completed_total: 1, ready_to_see: 1 },
        });
      }
      if (url.includes('/api/notifications')) {
        return mockJsonResponse({
          success: true,
          notifications: [
            {
              id: 'notif-1',
              type: 'check_in',
              title: 'Token A-101 checked in',
              message: 'Ananya Deshmukh is waiting for Room 02.',
              is_read: 0,
              created_at: `${today} 10:12:00`,
            },
          ],
          unreadCount: 1,
        });
      }
      return mockJsonResponse({ success: true });
    });

    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('removes duplicate tab bar, keeps clean Overview, opens each sidebar item on its own page, and supports browser back/forward', async () => {
    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(initialDoc));
    setupMockBackend();

    window.history.pushState({}, '', '/doctor/dashboard');

    render(
      <BrowserRouter>
        <App />
      </BrowserRouter>
    );

    // 1. Clean Overview Home Screen
    await waitFor(() => {
      expect(screen.getByText(/Good (morning|afternoon|evening|night), Dr\. Pratik Sharma\./i)).toBeInTheDocument();
      expect(screen.getByText(/Token A-101 checked in/i)).toBeInTheDocument();
    }, { timeout: 5000 });
    expect(screen.getByText(/Next consultation/i)).toBeInTheDocument();
    expect(screen.getByText(/Patient at a glance/i)).toBeInTheDocument();
    expect(screen.getByText("Doctor's Appointment Calendar")).toBeInTheDocument();
    expect(screen.getByText(/Care team/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Important notifications/i })).toBeInTheDocument();

    // Redundant horizontal tab switcher removed
    expect(screen.queryByRole('button', { name: /^Overview$/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Consultation Notes \(\d+ drafts\)/i)).not.toBeInTheDocument();

    // View Full Calendar button exists inside Overview calendar preview, and Calendar keeps Day/Week/Month/Agenda
    const calRegion = screen.getByRole('region', { name: "Doctor's Appointment Calendar" });
    expect(within(calRegion).getByRole('button', { name: /^day$/i })).toBeInTheDocument();
    expect(within(calRegion).getByRole('button', { name: /^week$/i })).toBeInTheDocument();
    expect(within(calRegion).getByRole('button', { name: /^month$/i })).toBeInTheDocument();
    expect(within(calRegion).getByRole('button', { name: /^agenda$/i })).toBeInTheDocument();

    const sidebar = screen.getByRole('complementary');
    expect(within(sidebar).getByRole('link', { name: /Doctor Dashboard/i }).className).toContain('bg-[#1B3E2F]');

    // 2. Click "View Full Calendar" -> opens Today's Schedule page
    fireEvent.click(within(calRegion).getByRole('button', { name: /View Full Calendar/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/schedule');
      expect(screen.getByRole('heading', { name: /Today's Schedule & Full Calendar/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Doctor Schedule & Appointments/i)).toBeInTheDocument();
    expect(screen.queryByText(/Good (morning|afternoon|evening|night), Dr\. Pratik Sharma\./i)).not.toBeInTheDocument();
    expect(within(sidebar).getByRole('link', { name: /Today's Schedule/i }).className).toContain('bg-[#1B3E2F]');
    expect(within(sidebar).getByRole('link', { name: /Doctor Dashboard/i }).className).not.toContain('bg-[#1B3E2F]');

    // Patient Profile modal works from Today's Schedule page
    fireEvent.click(screen.getByRole('button', { name: /Patient Profile/i }));
    await waitFor(() => {
      expect(screen.getByText(/EMR Medical Record: Ananya Deshmukh/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Close Record/i }));

    // 3. Click "My Patients" sidebar item
    fireEvent.click(within(sidebar).getByRole('link', { name: /My Patients/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/patients');
      expect(screen.getByRole('heading', { name: /My Assigned Patients/i })).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /My Patients/i }).className).toContain('bg-[#1B3E2F]');

    // 4. Browser Back & Forward Navigation
    window.history.back();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/schedule');
      expect(screen.getByRole('heading', { name: /Today's Schedule & Full Calendar/i })).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /Today's Schedule/i }).className).toContain('bg-[#1B3E2F]');

    window.history.forward();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/patients');
      expect(screen.getByRole('heading', { name: /My Assigned Patients/i })).toBeInTheDocument();
    });

    // 5. Click remaining sidebar items: Queue, Active Consultation, Medical History, Consultation Notes, Completed Consultations, My Profile
    fireEvent.click(within(sidebar).getByRole('link', { name: /^Queue$/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/queue');
      expect(screen.getByText(/Every patient\. The right next step\./i)).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /^Queue$/i }).className).toContain('bg-[#1B3E2F]');

    fireEvent.click(within(sidebar).getByRole('link', { name: /Active Consultation/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/consultation');
      expect(screen.getByRole('heading', { name: /^Active Consultation$/i })).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /Active Consultation/i }).className).toContain('bg-[#1B3E2F]');

    fireEvent.click(within(sidebar).getByRole('link', { name: /Medical History/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/medical-history');
      expect(screen.getByRole('heading', { level: 1, name: /^Patient Medical History$/i })).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /Medical History/i }).className).toContain('bg-[#1B3E2F]');

    fireEvent.click(within(sidebar).getByRole('link', { name: /Consultation Notes/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/consultation-notes');
      expect(screen.getByRole('heading', { level: 1, name: /^Consultation Notes & Drafts$/i })).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /Consultation Notes/i }).className).toContain('bg-[#1B3E2F]');

    fireEvent.click(within(sidebar).getByRole('link', { name: /Completed Consultations/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/completed-consultations');
      expect(screen.getByRole('heading', { level: 1, name: /^Completed Consultations$/i })).toBeInTheDocument();
      expect(screen.getByText(/Subclinical Hypothyroidism/i)).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /Completed Consultations/i }).className).toContain('bg-[#1B3E2F]');

    fireEvent.click(within(sidebar).getByRole('link', { name: /My Profile/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/profile');
      expect(screen.getByRole('heading', { level: 1, name: /^My Profile$/i })).toBeInTheDocument();
    });
    expect(within(sidebar).getByRole('link', { name: /My Profile/i }).className).toContain('bg-[#1B3E2F]');

    // Edit & save Doctor Profile on dedicated My Profile page
    fireEvent.click(screen.getByRole('button', { name: /Edit Profile/i }));
    fireEvent.change(screen.getByDisplayValue('+91 98222 33445'), {
      target: { value: '+91 98222 99999' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));
    await waitFor(() => {
      expect(screen.getByText(/Doctor profile updated in database\./i)).toBeInTheDocument();
      expect(screen.getByText('+91 98222 99999')).toBeInTheDocument();
    });

    // Return to Overview via sidebar
    fireEvent.click(within(sidebar).getByRole('link', { name: /Doctor Dashboard/i }));
    await waitFor(() => {
      expect(window.location.pathname).toBe('/doctor/dashboard');
      expect(screen.getByText(/Good (morning|afternoon|evening|night), Dr\. Pratik Sharma\./i)).toBeInTheDocument();
    });
  }, 15000);

  it('persists dedicated route on simulated browser refresh directly to /doctor/completed-consultations', async () => {
    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(initialDoc));
    setupMockBackend();

    window.history.pushState({}, '', '/doctor/completed-consultations');

    render(
      <BrowserRouter>
        <App />
      </BrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Completed Consultations$/i })).toBeInTheDocument();
      expect(screen.getByText(/Subclinical Hypothyroidism/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Good (morning|afternoon|evening|night), Dr\. Pratik Sharma\./i)).not.toBeInTheDocument();
  });
});

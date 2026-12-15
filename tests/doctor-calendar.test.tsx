import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DoctorAppointmentCalendar, {
  formatDateIN,
  getTodayIST,
} from '../src/components/doctor/DoctorAppointmentCalendar';
import { DataProvider, Appointment, Consultation, Patient, QueueItem } from '../src/context/DataContext';
import DoctorDashboard from '../src/pages/DoctorDashboard';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe("Doctor's Appointment Calendar (Day / Week / Month / Agenda & Backend Sync)", () => {
  const todayYmd = getTodayIST();

  const samplePatients: Patient[] = [
    {
      id: 'pat-aarav',
      name: 'Aarav Kulkarni',
      age: 35,
      gender: 'Male',
      phone: '+91 98201 55001',
      email: 'aarav@example.com',
      address: 'Pune',
      dateOfBirth: '1991-04-12',
      medicalHistory: ['Type 2 Diabetes'],
      allergies: ['Sulfa drugs'],
      registrationDate: '2026-01-10',
      status: 'active',
      insurance: 'ABHA',
      primaryPhysician: 'Dr. Pratik Sharma',
    },
  ];

  const sampleAppointments: Appointment[] = [
    {
      id: 'appt-1',
      patientId: 'pat-aarav',
      patientName: 'Aarav Kulkarni',
      doctorId: 'u-cooper',
      doctorName: 'Dr. Pratik Sharma',
      date: todayYmd,
      time: '10:30 AM',
      rawTime: '10:30',
      type: 'Follow-up Consultation',
      reason: 'HbA1c review',
      status: 'checked-in',
      token: 'A-001',
      room: 'Room 02',
      checkedIn: true,
      queueId: 'q-1',
      queueStatus: 'waiting',
    },
    {
      id: 'appt-2',
      patientId: 'pat-meera',
      patientName: 'Meera Joshi',
      doctorId: 'u-cooper',
      doctorName: 'Dr. Pratik Sharma',
      date: todayYmd,
      time: '02:00 PM',
      rawTime: '14:00',
      type: 'Routine Checkup',
      reason: 'Blood pressure check',
      status: 'cancelled',
      room: 'Room 02',
      checkedIn: false,
    },
    {
      id: 'appt-3',
      patientId: 'pat-kavya',
      patientName: 'Kavya Nair',
      doctorId: 'u-cooper',
      doctorName: 'Dr. Pratik Sharma',
      date: todayYmd,
      time: '10:30 AM',
      rawTime: '10:30',
      type: 'Urgent Consultation',
      reason: 'Acute migraine',
      status: 'confirmed',
      room: 'Room 02',
      checkedIn: false,
    },
  ];

  const sampleQueue: QueueItem[] = [
    {
      id: 'q-1',
      token: 'A-001',
      patientId: 'pat-aarav',
      patientName: 'Aarav Kulkarni',
      doctorId: 'u-cooper',
      doctorName: 'Dr. Pratik Sharma',
      room: 'Room 02',
      arrivalTime: '10:15 AM',
      status: 'waiting',
      priority: 'normal',
      department: 'Family Medicine',
      reason: 'Follow-up Consultation',
      appointmentId: 'appt-1',
    },
  ];

  const sampleConsultations: Consultation[] = [
    {
      id: 'cons-1',
      appointmentId: 'appt-old',
      patientId: 'pat-aarav',
      patientName: 'Aarav Kulkarni',
      doctorId: 'u-cooper',
      doctorName: 'Dr. Pratik Sharma',
      date: '2026-12-01',
      status: 'completed',
      diagnosis: 'Controlled Type 2 Diabetes',
      observations: 'Stable glycemia',
      prescription: 'Metformin 500mg OD',
      vitals: 'BP: 122/78',
      followUpDate: todayYmd,
    },
  ];

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('switches across Week, Day, Month, and Agenda views, formats dates DD/MM/YYYY, toggles cancelled, and detects conflicts', () => {
    const onViewProfile = vi.fn();
    const onViewHistory = vi.fn();
    const onOpenConsultation = vi.fn();

    render(
      <DoctorAppointmentCalendar
        appointments={sampleAppointments}
        queue={sampleQueue}
        consultations={sampleConsultations}
        patients={samplePatients}
        doctorName="Dr. Pratik Sharma"
        isSyncing={false}
        syncError={null}
        onRefresh={async () => {}}
        onViewPatientProfile={onViewProfile}
        onViewMedicalHistory={onViewHistory}
        onOpenConsultation={onOpenConsultation}
        onViewConsultationSummary={vi.fn()}
      />
    );

    expect(screen.getByText("Doctor's Appointment Calendar")).toBeInTheDocument();
    expect(screen.getByText(formatDateIN(todayYmd))).toBeInTheDocument();
    // Week view shows appointments and Waiting status from linked queue item
    expect(screen.getAllByText(/Aarav Kulkarni/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Meera Joshi')).toBeInTheDocument();
    expect(screen.getAllByText('Waiting').length).toBeGreaterThanOrEqual(2);

    // Switch to Day view -> shows Conflict badge on 10:30 AM duplicate slot + Follow-up Recommended
    fireEvent.click(screen.getByRole('button', { name: /^day$/i }));
    expect(screen.getByText(/09:00 AM/i)).toBeInTheDocument();
    expect(screen.getAllByText(/No booking in this hour window/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Conflict/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Follow-up Recommended/i).length).toBeGreaterThanOrEqual(1);

    // Toggle Show cancelled off -> Meera Joshi (cancelled) hides cleanly
    fireEvent.click(screen.getByLabelText(/Show cancelled/i));
    expect(screen.queryByText('Meera Joshi')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Show cancelled/i));
    expect(screen.getByText('Meera Joshi')).toBeInTheDocument();

    // Switch to Month view -> displays counts, navigation and clickable date summary
    fireEvent.click(screen.getByRole('button', { name: /^month$/i }));
    expect(screen.getByText(new RegExp(`Schedule on ${formatDateIN(todayYmd).replace(/\//g, '\\/')}`))).toBeInTheDocument();
    expect(screen.getByText(/2 visits/i)).toBeInTheDocument();

    // Next/Prev month + Today button
    fireEvent.click(screen.getByRole('button', { name: /Next period/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Today$/i }));
    expect(screen.getByText(formatDateIN(todayYmd))).toBeInTheDocument();

    // Switch to Agenda view
    fireEvent.click(screen.getByRole('button', { name: /^agenda$/i }));
    expect(screen.getAllByText(formatDateIN(todayYmd)).length).toBeGreaterThanOrEqual(2);

    // Open Appointment Details modal for Aarav Kulkarni & verify actions
    fireEvent.click(screen.getAllByText(/Aarav Kulkarni/i)[0]);
    const dialog = screen.getByRole('dialog', { name: 'Appointment Details' });
    expect(within(dialog).getByText('pat-aarav')).toBeInTheDocument();
    expect(within(dialog).getByText('HbA1c review')).toBeInTheDocument();
    expect(within(dialog).getByText(/Sulfa drugs/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Checked In at Clinic/i)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /Open Consultation/i }));
    expect(onOpenConsultation).toHaveBeenCalledWith(expect.objectContaining({ id: 'q-1' }));

    // Open Follow-up Recommendation modal -> clearly states it's a recommendation, not auto-booked
    fireEvent.click(screen.getByText(/Controlled Type 2 Diabetes/i));
    const fupDialog = screen.getByRole('dialog', { name: 'Recommended Follow-up Details' });
    expect(within(fupDialog).getByText(/follow-up recommendation/i)).toBeInTheDocument();
    fireEvent.click(within(fupDialog).getByRole('button', { name: /Open Patient Record/i }));
    expect(onViewProfile).toHaveBeenCalledWith({ id: 'pat-aarav', name: 'Aarav Kulkarni' });
  });

  it('handles empty calendar state and backend error banner with retry cleanly', () => {
    const onRefresh = vi.fn(async () => {});
    render(
      <DoctorAppointmentCalendar
        appointments={[]}
        queue={[]}
        consultations={[]}
        patients={[]}
        doctorName="Dr. Neha Kulkarni"
        isSyncing={false}
        syncError="Database temporarily unreachable"
        onRefresh={onRefresh}
        onViewPatientProfile={vi.fn()}
        onViewMedicalHistory={vi.fn()}
        onOpenConsultation={vi.fn()}
        onViewConsultationSummary={vi.fn()}
      />
    );

    expect(screen.getByText(/Unable to sync calendar: Database temporarily unreachable/i)).toBeInTheDocument();
    expect(screen.getAllByText(/No visits booked/i).length).toBe(7);
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('synchronizes DoctorDashboard home screen calendar across new bookings, check-ins, cancellations, and completed consultations', async () => {
    const docUser = {
      id: 'u-cooper',
      name: 'Dr. Pratik Sharma',
      email: 'doctor@clinicops.com',
      role: 'doctor',
      specialty: 'Family Medicine',
      department: 'Room 02',
    };
    localStorage.setItem('clinicops_token', 'jwt-doc');
    localStorage.setItem('clinicops_user', JSON.stringify(docUser));

    let phase: 'booked' | 'checked_in' | 'completed' = 'booked';

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) return mockJsonResponse({ success: true, user: docUser });
      if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [docUser] });
      if (url.includes('/api/care-team')) return mockJsonResponse({ success: true, staff: [] });
      if (url.includes('/api/patients')) {
        return mockJsonResponse({
          success: true,
          patients: [{ id: 'pat-siddharth', name: 'Siddharth Verma', phone: '+91 98111 22334', gender: 'Male' }],
          total: 1,
        });
      }
      if (url.includes('/api/appointments')) {
        const status =
          phase === 'booked' ? 'scheduled' : phase === 'checked_in' ? 'checked-in' : 'completed';
        return mockJsonResponse({
          success: true,
          appointments: [
            {
              id: 'appt-sync-1',
              patient_id: 'pat-siddharth',
              patient_name: 'Siddharth Verma',
              doctor_id: 'u-cooper',
              doctor_name: 'Dr. Pratik Sharma',
              appointment_date: todayYmd,
              appointment_time: '11:00',
              type: 'General Checkup',
              reason: 'Annual checkup',
              status,
              token: 'A-012',
              room: 'Room 02',
              checked_in: phase !== 'booked',
              queue_id: phase === 'checked_in' ? 'q-sync-1' : undefined,
              queue_status: phase === 'checked_in' ? 'waiting' : undefined,
            },
          ],
        });
      }
      if (url.includes('/api/queue/audit-history')) return mockJsonResponse({ success: true, history: [] });
      if (url.includes('/api/queue')) {
        return mockJsonResponse({
          success: true,
          queue:
            phase === 'checked_in'
              ? [
                  {
                    id: 'q-sync-1',
                    appointment_id: 'appt-sync-1',
                    token: 'A-012',
                    patient_id: 'pat-siddharth',
                    patient_name: 'Siddharth Verma',
                    doctor_id: 'u-cooper',
                    doctor_name: 'Dr. Pratik Sharma',
                    status: 'waiting',
                    priority: 'normal',
                    department: 'Family Medicine',
                    room: 'Room 02',
                  },
                ]
              : [],
        });
      }
      if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
      if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
      if (url.includes('/api/notifications')) return mockJsonResponse({ success: true, notifications: [], unreadCount: 0 });
      return mockJsonResponse({ success: true });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/doctor/dashboard']}>
        <DataProvider>
          <DoctorDashboard />
        </DataProvider>
      </MemoryRouter>
    );

    const calSection = () => screen.getByRole('region', { name: "Doctor's Appointment Calendar" });

    // 1. Patient booking appears on Doctor's home-screen calendar as Scheduled
    await waitFor(() => {
      expect(within(calSection()).getByText('Siddharth Verma')).toBeInTheDocument();
      expect(within(calSection()).getAllByText('Scheduled').length).toBeGreaterThanOrEqual(2);
    });

    // 2. Front Desk checks in patient -> calendar reflects Waiting / Checked-in
    phase = 'checked_in';
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => {
      expect(within(calSection()).getAllByText('Waiting').length).toBeGreaterThanOrEqual(2);
    });

    // 3. Doctor completes consultation -> calendar updates to Completed
    phase = 'completed';
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => {
      expect(within(calSection()).getAllByText('Completed').length).toBeGreaterThanOrEqual(2);
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../src/context/DataContext';
import PatientDashboard from '../src/pages/PatientDashboard';
import LearningProgress from '../src/pages/LearningProgress';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('New Patient Zero Activity vs Existing Patient Persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('displays 0 points, 0 games, 0 lessons, 0% progress, locked badges, and empty activity for a newly registered patient even if stale localStorage keys exist', async () => {
    // Simulate stale global localStorage from another demo user
    localStorage.setItem('clinicops_user_points_v2', '840');
    localStorage.setItem('clinicops_user_streak_v2', '5');
    localStorage.setItem('clinicops_token', 'fake-new-patient-jwt');

    const newPatientUser = {
      id: 'u-brand-new-1',
      name: 'Riya Verma',
      email: 'riya.verma@example.com',
      role: 'patient',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/auth/me')) {
          return mockJsonResponse({ success: true, user: newPatientUser });
        }
        if (url.includes('/api/learning/progress')) {
          return mockJsonResponse({
            success: true,
            progress: [],
            gameScores: [],
            highScores: {},
            playCounts: {},
            points: {
              total_points: 0,
              game_points: 0,
              learning_points: 0,
              streak_days: 0,
              achievements: [],
              habits: null,
              activity_dates: [],
            },
          });
        }
        if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [] });
        if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
        if (url.includes('/api/queue/waiting-board')) return mockJsonResponse({ success: true, board: [] });
        if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
        if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
        if (url.includes('/api/notifications')) return mockJsonResponse({ success: true, notifications: [], unreadCount: 0 });
        if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
        return mockJsonResponse({ success: true });
      })
    );

    const { unmount } = render(
      <MemoryRouter>
        <DataProvider>
          <PatientDashboard />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('patient-total-points').textContent).toBe('0');
    });
    expect(screen.getByTestId('patient-points-breakdown').textContent).toContain('Game: 0 pts');
    expect(screen.getByTestId('patient-points-breakdown').textContent).toContain('Learning: 0 pts');
    expect(screen.getByTestId('patient-learning-summary').textContent).toContain('0 of 5 lessons (0%)');
    expect(screen.getByTestId('patient-learning-summary').textContent).toContain('0 games played');
    expect(screen.getByText(/No activity yet/i)).toBeInTheDocument();

    unmount();

    render(
      <MemoryRouter>
        <DataProvider>
          <LearningProgress />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('lp-total-points').textContent).toBe('0');
    });
    expect(screen.getByTestId('lp-points-breakdown').textContent).toContain('Game: 0 • Learning: 0');
    expect(screen.getByTestId('lp-lessons-completed').textContent).toBe('00');
    expect(screen.getByTestId('lp-achievements-count').textContent).toBe('00');
    expect(screen.getByTestId('lp-games-played').textContent).toBe('00');
    expect(screen.getByTestId('lp-path-summary').textContent).toContain('0 of 5 complete (0%)');
    expect(screen.getByTestId('lp-empty-activity').textContent).toMatch(/No activity yet/i);
    expect(document.querySelectorAll('[data-badge-unlocked="true"]').length).toBe(0);
    expect(document.querySelectorAll('[data-badge-unlocked="false"]').length).toBe(4);
  });

  it('displays preserved game and learning points separately when backend returns real activity for an existing patient', async () => {
    localStorage.setItem('clinicops_token', 'fake-existing-patient-jwt');

    const existingPatientUser = {
      id: 'u-existing-1',
      name: 'Kavya Deshmukh',
      email: 'patient@clinicops.com',
      role: 'patient',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/auth/me')) {
          return mockJsonResponse({ success: true, user: existingPatientUser });
        }
        if (url.includes('/api/learning/progress')) {
          return mockJsonResponse({
            success: true,
            progress: [
              { lesson_id: '1', lesson_title: 'Everyday Wellbeing', category: 'General Health', score: 95, completed: 1, points_earned: 19, completed_at: '2026-11-03 10:37:07' },
            ],
            gameScores: [
              { id: 'gs-1', game_id: 'memory-match', score: 220, completed: 1, played_at: '2026-11-03 10:39:03' },
            ],
            highScores: { 'memory-match': 220 },
            playCounts: { 'memory-match': 1 },
            points: {
              total_points: 239,
              game_points: 220,
              learning_points: 19,
              streak_days: 1,
              achievements: [{ id: '6', unlocked: true, dateUnlocked: 'Earned 03 Nov' }],
              habits: null,
              activity_dates: ['2026-11-03'],
            },
          });
        }
        if (url.includes('/api/doctors')) return mockJsonResponse({ success: true, doctors: [] });
        if (url.includes('/api/appointments')) return mockJsonResponse({ success: true, appointments: [] });
        if (url.includes('/api/queue/waiting-board')) return mockJsonResponse({ success: true, board: [] });
        if (url.includes('/api/queue')) return mockJsonResponse({ success: true, queue: [] });
        if (url.includes('/api/consultations')) return mockJsonResponse({ success: true, consultations: [] });
        if (url.includes('/api/notifications')) return mockJsonResponse({ success: true, notifications: [], unreadCount: 0 });
        if (url.includes('/api/dashboard/stats')) return mockJsonResponse({ success: true, stats: {} });
        return mockJsonResponse({ success: true });
      })
    );

    render(
      <MemoryRouter>
        <DataProvider>
          <LearningProgress />
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('lp-total-points').textContent).toBe('239');
    });
    expect(screen.getByTestId('lp-points-breakdown').textContent).toContain('Game: 220 • Learning: 19');
    expect(screen.getByTestId('lp-lessons-completed').textContent).toBe('01');
    expect(screen.getByTestId('lp-games-played').textContent).toBe('01');
    expect(screen.getByTestId('lp-path-summary').textContent).toContain('1 of 5 complete (20%)');
    expect(screen.queryByTestId('lp-empty-activity')).not.toBeInTheDocument();
  });
});

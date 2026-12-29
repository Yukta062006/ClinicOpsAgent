import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('canvas-confetti', () => ({
  default: vi.fn(),
}));

import PointsCelebration from '../src/components/games/PointsCelebration';
import { DataProvider, useData } from '../src/context/DataContext';
import Layout from '../src/layouts/Layout';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function BadgeTriggerHarness() {
  const { completeLesson, unlockAchievement, achievements, userPoints, learningPoints } = useData();
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  return (
    <div>
      <div data-testid="unlocked-count">{unlockedCount}</div>
      <div data-testid="harness-total-points">{userPoints}</div>
      <div data-testid="harness-learning-points">{learningPoints}</div>
      <button onClick={() => completeLesson('l1', 90)}>Complete First Lesson</button>
      <button onClick={() => unlockAchievement('4')}>Unlock Nutrition Explorer</button>
    </div>
  );
}

describe('Excited Badge Unlock Popup with Blooper Celebration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders excited blooper badge popup directly and supports interactive dismissal', () => {
    const onDismiss = vi.fn();

    render(
      <PointsCelebration
        event={{
          id: 101,
          type: 'achievement',
          points: 50,
          title: 'First Step',
          subtitle: 'Complete your first lesson',
        }}
        onDismiss={onDismiss}
      />
    );

    const popup = screen.getByTestId('badge-celebration-popup');
    expect(popup).toBeInTheDocument();
    expect(popup.textContent).toContain('BADGE UNLOCKED');
    expect(popup.textContent).toContain('First Step');
    expect(popup.textContent).toContain('BADGE EARNED!');
    expect(popup.textContent).toContain('Milestone Value: 50 pts');
    expect(popup.textContent).toContain('🥳');

    fireEvent.click(screen.getByRole('button', { name: /Awesome!/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('automatically triggers the global excited badge popup when a patient earns a badge via DataContext + Layout', async () => {
    localStorage.setItem('clinicops_token', 'fake-patient-jwt');

    const patientUser = {
      id: 'u-badge-test-1',
      name: 'Riya Verma',
      email: 'riya.verma@example.com',
      role: 'patient',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/auth/me')) {
          return mockJsonResponse({ success: true, user: patientUser });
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

    render(
      <MemoryRouter initialEntries={['/patient']}>
        <DataProvider>
          <Layout>
            <BadgeTriggerHarness />
          </Layout>
        </DataProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('unlocked-count').textContent).toBe('0');
    });

    // No popup before earning a badge
    expect(screen.queryByTestId('badge-celebration-popup')).toBeNull();

    // Completing the first lesson unlocks First Step ('1') and pops up the excited blooper modal
    fireEvent.click(screen.getByRole('button', { name: /Complete First Lesson/i }));

    await waitFor(() => {
      expect(screen.getByTestId('unlocked-count').textContent).toBe('1');
      expect(screen.getByTestId('badge-celebration-popup')).toBeInTheDocument();
      // Lesson l1 (90/5 = 18 pts) + First Step badge (100 pts) = 118 pts
      expect(Number(screen.getByTestId('harness-total-points').textContent)).toBe(118);
      expect(Number(screen.getByTestId('harness-learning-points').textContent)).toBe(118);
    });

    const popup = screen.getByTestId('badge-celebration-popup');
    expect(popup.textContent).toContain('First Step');
    expect(popup.textContent).toContain('BADGE UNLOCKED');
    expect(popup.textContent).toContain('🥳');

    fireEvent.click(screen.getByRole('button', { name: /Awesome!/i }));

    await waitFor(() => {
      expect(screen.queryByTestId('badge-celebration-popup')).toBeNull();
    });
  });
});

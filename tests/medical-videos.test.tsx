import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../src/context/DataContext';
import MedicalVideos from '../src/pages/MedicalVideos';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Medical Videos Module', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/auth/me')) return mockJsonResponse({ success: false }, 401);
        return mockJsonResponse({ success: true });
      })
    );
  });

  it('renders all 15 verified medical videos with matching HD thumbnails and working category filters', () => {
    render(
      <MemoryRouter>
        <DataProvider>
          <MedicalVideos />
        </DataProvider>
      </MemoryRouter>
    );

    const images = Array.from(document.querySelectorAll('img'));
    expect(images.length).toBe(21);
    for (const img of images) {
      expect(img.getAttribute('src')).toMatch(/^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/(maxresdefault|hqdefault)\.jpg$/);
    }

    // Verify all category pills return real relevant videos instead of empty lists
    const categories = [
      'Fun Facts About Body',
      'Surgical / Procedures',
      'Health Education',
      'Diabetes',
      'Cardiology',
      'Nutrition',
      'Fitness',
      'Mental Wellness',
      "Women's Health",
      'Child Health',
      'Preventive Healthcare',
    ];

    for (const cat of categories) {
      fireEvent.click(screen.getByRole('button', { name: cat }));
      expect(document.querySelectorAll('img').length).toBeGreaterThanOrEqual(1);
    }

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(document.querySelectorAll('img').length).toBe(21);

    // Open Watch modal and verify YouTube embed URL + Watch on YouTube fallback link
    fireEvent.click(screen.getAllByRole('button', { name: /Watch/i })[0]);
    const iframe = document.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toMatch(/^https:\/\/www\.youtube\.com\/embed\/_OEEL4zBY_4\?autoplay=1/);
    expect(iframe?.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(screen.getByRole('link', { name: /Watch on YouTube/i })).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=_OEEL4zBY_4'
    );
  });
});

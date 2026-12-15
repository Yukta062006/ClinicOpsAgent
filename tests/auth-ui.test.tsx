import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../src/context/DataContext';
import Login from '../src/pages/Login';
import ForgotPassword from '../src/pages/ForgotPassword';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Login Role Enforcement & ForgotPassword UI Integration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('sends expected_role for selected dashboard tab on Login and shows backend role-mismatch errors', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/abha/status')) {
        return mockJsonResponse({ configured: false, environment: 'sandbox', missing: [], abhaBaseUrl: '', sessionUrl: '', note: '' });
      }
      if (url.endsWith('/api/auth/login')) {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(body.expected_role).toBe('doctor');
        return mockJsonResponse(
          {
            error: 'This account belongs to the Patient module. Please select the Patient tab to sign in.',
            code: 'ROLE_MISMATCH',
          },
          403
        );
      }
      return mockJsonResponse({});
    });

    render(
      <MemoryRouter>
        <DataProvider>
          <Login />
        </DataProvider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /^Doctor$/i }));
    fireEvent.change(screen.getByPlaceholderText('Enter your registered email'), {
      target: { value: 'patient@clinicops.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('Enter your password'), {
      target: { value: 'PatientPass@2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(screen.getByText(/This account belongs to the Patient module/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('completes ForgotPassword request -> reset-password flow against backend API', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/forgot-password')) {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(body.identifier).toBe('doctor@clinicops.com');
        expect(body.phone).toBe('+91 98222 33445');
        return mockJsonResponse({
          success: true,
          delivery: 'console',
          message: 'If those details match a registered account, a reset code has been issued.',
          devCode: '48291034',
        });
      }
      if (url.endsWith('/api/auth/reset-password')) {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(body.code).toBe('48291034');
        expect(body.new_password).toBe('NewDocPass@2026');
        return mockJsonResponse({
          success: true,
          message: 'Password reset successfully for Dr. Pratik Sharma. You may now sign in.',
          email: 'doctor@clinicops.com',
        });
      }
      return mockJsonResponse({});
    });

    render(
      <MemoryRouter>
        <ForgotPassword />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText('e.g. yukta@clinicops.com'), {
      target: { value: 'doctor@clinicops.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98201 45892 or YYYY-MM-DD'), {
      target: { value: '+91 98222 33445' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send Reset Instructions/i }));

    await waitFor(() => {
      expect(screen.getByText('Enter Reset Code')).toBeInTheDocument();
    });
    expect(screen.getByText('48291034')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('At least 8 characters (letter + number)'), {
      target: { value: 'NewDocPass@2026' },
    });
    fireEvent.change(screen.getByPlaceholderText('Re-enter your new password'), {
      target: { value: 'NewDocPass@2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Update Password/i }));

    await waitFor(() => {
      expect(screen.getByText('Password Updated')).toBeInTheDocument();
    });
    expect(screen.getByText(/Password reset successfully for Dr. Pratik Sharma/i)).toBeInTheDocument();
  });
});

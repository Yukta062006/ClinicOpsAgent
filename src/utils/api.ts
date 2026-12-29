// The Vite dev server proxies /api to the Express backend, so a relative base
// works in development, preview and production without hardcoding localhost.
// In production on Vercel, set VITE_API_BASE_URL to your deployed backend URL
// (e.g. https://clinicopsagent.onrender.com or .../api).
export function resolveApiBaseUrl(rawBaseUrl?: string): string {
  const trimmed = rawBaseUrl?.trim().replace(/\/+$/, '');
  if (!trimmed) return '/api';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL);

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  status?: number;
  /** Machine-readable server error code (e.g. ABDM_NOT_CONFIGURED). */
  code?: string;
  /** Env vars the server is missing when code is ABDM_NOT_CONFIGURED. */
  missing?: string[];
  upstreamCode?: string;
  upstreamStatus?: number;
  requestId?: string;
  details?: unknown;
  raw?: any;
  /** True when the request never reached the server (offline / backend down). */
  networkError?: boolean;
}

// Helper function for API calls with proper error handling
async function handleResponse<T>(response: Response): Promise<ApiResponse<T>> {
  const text = await response.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    // The Vite dev proxy answers 500 with an empty body when the Express
    // backend is not running, so treat that as unreachable instead of as a
    // genuine rejection from the API.
    if (response.status >= 500 && data === null) {
      return {
        success: false,
        status: response.status,
        networkError: true,
        error: 'Cannot reach the ClinicOps server. Make sure the backend is running (npm run dev), then try again.',
      };
    }

    return {
      success: false,
      status: response.status,
      error: data?.error || `The server rejected this request (HTTP ${response.status}).`,
      code: typeof data?.code === 'string' ? data.code : undefined,
      missing: Array.isArray(data?.missing) ? data.missing : undefined,
      upstreamCode: typeof data?.upstream_code === 'string' ? data.upstream_code : undefined,
      upstreamStatus: typeof data?.upstream_status === 'number' ? data.upstream_status : undefined,
      requestId: typeof data?.request_id === 'string' ? data.request_id : undefined,
      details: data?.details,
      raw: data,
    };
  }

  if (data === null) {
    return {
      success: false,
      status: response.status,
      error: 'The server returned an unexpected response. Please try again.',
    };
  }

  // Auth endpoints put their payload at the top level (`{success, token, user}`),
  // while ABHA endpoints nest it under `data` (`{success, data:{...}}`). Normalise
  // both shapes so callers always read the payload from `response.data`.
  const payload =
    data && typeof data === 'object' && data.success === true && 'data' in data ? data.data : data;

  return { success: true, data: payload as T };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<ApiResponse<T>> {
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, init);
    return await handleResponse<T>(response);
  } catch {
    return {
      success: false,
      networkError: true,
      error: 'Cannot reach the ClinicOps server. Make sure the backend is running (npm run dev), then try again.',
    };
  }
}

function jsonHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json' };
}

function authHeaders(token: string): Record<string, string> {
  return { ...jsonHeaders(), Authorization: `Bearer ${token}` };
}

const post = <T>(path: string, body: unknown, token?: string) =>
  request<T>(path, {
    method: 'POST',
    headers: token ? authHeaders(token) : jsonHeaders(),
    body: JSON.stringify(body),
  });

const put = <T>(path: string, body: unknown, token?: string) =>
  request<T>(path, { method: 'PUT', headers: token ? authHeaders(token) : jsonHeaders(), body: JSON.stringify(body) });

const get = <T>(path: string, token?: string) =>
  request<T>(path, { headers: token ? authHeaders(token) : jsonHeaders() });

export interface RegisteredUser {
  id: string;
  email: string;
  name: string;
  role: string;
  phone: string | null;
  specialty: string | null;
  department: string | null;
  abhaId: string | null;
  abhaAddress: string | null;
  abhaVerified: boolean;
  abhaVerifiedAt: string | null;
  aadhaar: string | null;
  pan: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  address: string | null;
  emergencyContact: string | null;
  mustChangePassword: boolean;
}

// Auth API
export const apiAuth = {
  login: (email: string, password: string, expectedRole?: 'patient' | 'frontdesk' | 'doctor') =>
    post<{ token: string; user: RegisteredUser }>(
      '/auth/login',
      expectedRole ? { email, password, expected_role: expectedRole } : { email, password }
    ),

  register: (
    data: {
      email: string;
      password: string;
      name: string;
      role: string;
      consent: boolean;
      phone?: string;
      date_of_birth?: string;
      gender?: string;
      address?: string;
      emergency_contact?: string;
      blood_type?: string;
      abha_id?: string;
      abha_address?: string;
      abha_verification_token?: string;
      consent_version?: string;
      consent_language?: string;
      aadhaar?: string;
      pan?: string;
    },
    token?: string
  ) => post<{ token: string; user: RegisteredUser }>('/auth/register', data, token),

  me: (token: string) => get<{ user: RegisteredUser }>('/auth/me', token),

  updateProfile: (
    token: string,
    data: { name?: string; phone?: string; specialty?: string; department?: string }
  ) => put<{ user: RegisteredUser; message?: string }>('/auth/profile', data, token),

  forgotPassword: (data: {
    identifier: string;
    is_abha?: boolean;
    date_of_birth?: string;
    phone?: string;
  }) =>
    post<{ delivery: 'smtp' | 'sms' | 'console'; message: string; devCode?: string; warning?: string }>(
      '/auth/forgot-password',
      data
    ),

  resetPassword: (code: string, newPassword: string) =>
    post<{ message: string; email: string }>('/auth/reset-password', { code, new_password: newPassword }),

  changePassword: (token: string, currentPassword: string, newPassword: string) =>
    post<{ message: string }>(
      '/auth/change-password',
      { current_password: currentPassword, new_password: newPassword },
      token
    ),

  health: () => request<{ status: string; time: string }>('/health'),
};

// ABDM / ABHA API
export interface AbhaStatus {
  configured: boolean;
  environment: 'sandbox' | 'production';
  cmId?: string;
  mode?: 'live' | 'unconfigured';
  missing: string[];
  abhaBaseUrl: string;
  gatewayBaseUrl?: string;
  sessionUrl: string;
  sessionActive?: boolean;
  certificateCached?: boolean;
  m2m3Ready?: {
    hipConfigured: boolean;
    hiuConfigured: boolean;
    bridgeConfigured: boolean;
  };
  note: string;
}

export type AbhaLoginMethod = 'abha-number' | 'abha-address' | 'mobile' | 'aadhaar';
export type AbhaOtpSystem = 'aadhaar' | 'abdm';

export interface AbhaLoginRequest {
  identifier: string;
  loginMethod?: AbhaLoginMethod;
  otpSystem?: AbhaOtpSystem;
}

export interface AbhaChallenge {
  challengeId: string;
  txnId?: string;
  loginHint?: string;
  otpSystem?: string;
  maskedAbha?: string;
  expiresInSeconds: number;
  message: string;
}

export interface AbhaEnrollmentResult {
  abhaNumber: string;
  abhaAddress: string | null;
  name: string | null;
  gender?: string | null;
  dateOfBirth?: string | null;
  isNew: boolean | null;
  addressWarning?: string | null;
  verificationToken: string;
  expiresInSeconds: number;
}

export interface AbhaProfileData {
  abhaNumber: string | null;
  maskedAbha: string | null;
  abhaAddress: string | null;
  abhaVerified: boolean;
  abhaVerifiedAt: string | null;
  hasActiveAbdmSession: boolean;
  profile: {
    abhaNumber?: string | null;
    abhaAddress?: string | null;
    phrAddresses?: string[];
    name?: string | null;
    gender?: string | null;
    dateOfBirth?: string | null;
    mobile?: string | null;
    email?: string | null;
    address?: string | null;
    pincode?: string | null;
    stateName?: string | null;
    districtName?: string | null;
    status?: string | null;
    profilePhoto?: string | null;
  } | null;
}

export interface AbhaResendResult {
  resendCount: number;
  maxResends: number;
  cooldownSeconds: number;
  expiresInSeconds: number;
  message: string;
}

export interface AbhaAddressSuggestions {
  suggestions: string[];
}

export interface AbhaAddressCheckResult {
  available: boolean;
  exists?: boolean;
  abhaAddress: string;
  message: string;
}

export interface AbhaCardResult {
  cardBase64: string;
  mimeType: string;
}

export interface AbhaQrResult {
  qrBase64: string;
  mimeType: string;
}

function buildLoginOtpPayload(input: string | AbhaLoginRequest) {
  if (typeof input === 'string') {
    return { identifier: input, abha_number: input };
  }
  return {
    identifier: input.identifier,
    login_method: input.loginMethod,
    otp_system: input.otpSystem,
  };
}

export const apiAbha = {
  status: () => get<AbhaStatus>('/abha/status'),

  testSessionConnection: () =>
    post<{
      ok: boolean;
      environment: string;
      cmId: string;
      sessionUrl: string;
      abhaBaseUrl: string;
      tokenExpiresAt: string | null;
      hasRefreshToken: boolean;
      certificateAlgorithm: string;
    }>('/abha/diagnostics/session', {}),

  searchAbhaAddress: (abhaAddress: string) =>
    post<{ abhaAddress: string; authMethods: string[]; status: string | null }>('/abha/address/search', {
      abha_address: abhaAddress,
    }),

  requestLoginOtp: (input: string | AbhaLoginRequest) =>
    post<AbhaChallenge>('/abha/login/request-otp', buildLoginOtpPayload(input)),

  verifyLoginOtp: (challengeId: string, otp: string) =>
    post<{
      token: string;
      user: RegisteredUser;
      abha: { verified: boolean; masked: string; abhaNumber?: string | null; abhaAddress?: string | null; profile?: any };
    }>('/abha/login/verify', { challenge_id: challengeId, otp }),

  requestEnrollmentOtp: (aadhaarNumber: string) =>
    post<AbhaChallenge>('/abha/enroll/request-otp', {
      aadhaar_number: aadhaarNumber,
      consent: true,
    }),

  verifyEnrollmentOtp: (
    challengeId: string,
    otp: string,
    preferredAbhaAddress?: string,
    consentVersion: string = '1.4',
    consentLanguage: string = 'en',
    mobileNumber?: string
  ) =>
    post<AbhaEnrollmentResult>('/abha/enroll/verify', {
      challenge_id: challengeId,
      otp,
      preferred_abha_address: preferredAbhaAddress,
      consent_version: consentVersion,
      consent_language: consentLanguage,
      ...(mobileNumber ? { mobile_number: mobileNumber } : {}),
    }),

  requestVerifyOtp: (input: string | AbhaLoginRequest) =>
    post<AbhaChallenge>('/abha/verify/request-otp', buildLoginOtpPayload(input)),

  verifyExistingAbha: (challengeId: string, otp: string) =>
    post<AbhaEnrollmentResult>('/abha/verify/verify', { challenge_id: challengeId, otp }),

  requestLinkOtp: (token: string | undefined, input: string | AbhaLoginRequest) => {
    const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem('clinicops_token') || '' : '');
    return post<AbhaChallenge>('/abha/link/request-otp', buildLoginOtpPayload(input), activeToken);
  },

  verifyLinkOtp: (token: string | undefined, challengeId: string, otp: string) => {
    const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem('clinicops_token') || '' : '');
    return post<{
      user: RegisteredUser;
      abha: { verified: boolean; masked: string; abhaNumber?: string | null; abhaAddress?: string | null; profile?: any };
    }>('/abha/link/verify', { challenge_id: challengeId, otp }, activeToken);
  },

  resendOtp: (challengeId: string) =>
    post<AbhaResendResult>('/abha/resend-otp', { challenge_id: challengeId }),

  getAbhaAddressSuggestions: (challengeId?: string, txnId?: string) => {
    const params = new URLSearchParams();
    if (challengeId) params.set('challenge_id', challengeId);
    if (txnId) params.set('txn_id', txnId);
    const query = params.toString() ? `?${params.toString()}` : '';
    return get<AbhaAddressSuggestions>(`/abha/address/suggestions${query}`);
  },

  checkAbhaAddressAvailability: (abhaAddress: string) =>
    post<AbhaAddressCheckResult>('/abha/address/check', { abha_address: abhaAddress }),

  requestMobileOtp: (challengeId: string, mobileNumber: string) =>
    post<{ txnId: string; message: string }>('/abha/enroll/mobile-otp', {
      challenge_id: challengeId,
      mobile_number: mobileNumber,
    }),

  verifyMobileOtp: (challengeId: string, otp: string) =>
    post<{ success: boolean; authResult?: string; message: string }>('/abha/enroll/verify-mobile-otp', {
      challenge_id: challengeId,
      otp,
    }),

  getProfile: (token?: string, refresh: boolean = false) => {
    const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem('clinicops_token') || '' : '');
    return get<AbhaProfileData>(`/abha/profile${refresh ? '?refresh=1' : ''}`, activeToken);
  },

  getAbhaCard: (token?: string) => {
    const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem('clinicops_token') || '' : '');
    return get<AbhaCardResult>('/abha/profile/card', activeToken);
  },

  getAbhaQrCode: (token?: string) => {
    const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem('clinicops_token') || '' : '');
    return get<AbhaQrResult>('/abha/profile/qr', activeToken);
  },
};

// Doctors & Care Team API
export interface DoctorSlot {
  time: string;
  label: string;
  available: boolean;
  status: 'available' | 'booked';
}

export interface DoctorAvailabilityResult {
  doctor: {
    id: string;
    name: string;
    specialty: string | null;
    department: string | null;
    consultation_hours?: string;
  };
  date: string;
  slots: DoctorSlot[];
}

export const apiDoctors = {
  getAll: (token: string, params?: { search?: string; department?: string }) => {
    const query = new URLSearchParams(
      Object.entries(params || {}).filter(([, value]) => Boolean(value)) as [string, string][]
    ).toString();
    return get<{
      doctors: Array<{
        id: string;
        name: string;
        specialty: string | null;
        department: string | null;
        email: string;
        consultation_hours?: string;
        available_days?: string;
        slot_duration_minutes?: number;
        opd_slots?: string[];
      }>;
    }>(`/doctors${query ? `?${query}` : ''}`, token);
  },

  getAvailability: (
    token: string,
    doctorId: string,
    date: string,
    excludeAppointmentId?: string
  ) => {
    const q = new URLSearchParams({ doctor_id: doctorId, date });
    if (excludeAppointmentId) q.set('exclude_appointment_id', excludeAppointmentId);
    return get<DoctorAvailabilityResult>(`/doctors/availability?${q.toString()}`, token);
  },

  getCareTeam: (token: string) =>
    get<{
      staff: Array<{
        id: string;
        name: string;
        role: 'doctor' | 'frontdesk';
        specialty: string | null;
        department: string | null;
        email: string;
        phone: string | null;
        status: string;
        active_queue_count: number;
        today_appointments: number;
      }>;
    }>('/care-team', token),
};

// Patients API
export const apiPatients = {
  getAll: (token: string, search: string = '', limit: number = 50, offset: number = 0) =>
    get<{ patients: any[]; total: number }>(
      `/patients?search=${encodeURIComponent(search)}&limit=${limit}&offset=${offset}`,
      token
    ),

  create: (token: string, data: any) => post<{ patient: any }>('/patients', data, token),
};

// Appointments API
export const apiAppointments = {
  getAll: (
    token: string,
    params?: { status?: string; date?: string; doctor_id?: string; patient_id?: string; type?: string }
  ) => {
    const query = new URLSearchParams(
      Object.entries(params || {}).filter(([, value]) => Boolean(value)) as [string, string][]
    ).toString();
    return get<{ appointments: any[] }>(`/appointments${query ? `?${query}` : ''}`, token);
  },

  create: (token: string, data: any) => post<{ appointment: any; token?: string }>('/appointments', data, token),

  update: (token: string, id: string, data: any) =>
    put<{ appointment: any }>(`/appointments/${encodeURIComponent(id)}`, data, token),

  reschedule: (
    token: string,
    id: string,
    data: { appointment_date: string; appointment_time: string; notes?: string }
  ) => put<{ appointment: any }>(`/appointments/${encodeURIComponent(id)}/reschedule`, data, token),

  updateTriage: (
    token: string,
    id: string,
    data: {
      triage_level: string;
      triage_symptoms?: string | string[];
      symptom_duration?: string;
      triage_notes?: string;
      preferred_department?: string;
    }
  ) => put<{ appointment: any }>(`/appointments/${encodeURIComponent(id)}/triage`, data, token),

  cancel: (token: string, id: string, reason?: string) =>
    put<{ message: string }>(`/appointments/${encodeURIComponent(id)}/cancel`, { reason }, token),
};

// Queue API
export const apiQueue = {
  getAll: (token: string, params?: { status?: string; doctor_id?: string; department?: string }) => {
    const query = new URLSearchParams(
      Object.entries(params || {}).filter(([, value]) => Boolean(value)) as [string, string][]
    ).toString();
    return get<{ queue: any[] }>(`/queue${query ? `?${query}` : ''}`, token);
  },

  getWaitingBoard: (token: string) =>
    get<{ board: any[] }>('/queue/waiting-board', token),

  callNext: (token: string, doctor_id?: string) =>
    post<{ patient: any; sound: boolean }>('/queue/call-next', { doctor_id }, token),

  updateStatus: (token: string, id: string, status: string, notes?: string) =>
    put<{ queueItem: any }>(`/queue/${encodeURIComponent(id)}/status`, { status, notes }, token),

  updatePriority: (token: string, id: string, priority: 'normal' | 'urgent') =>
    put<{ queueItem: any }>(`/queue/${encodeURIComponent(id)}/priority`, { priority }, token),

  requeue: (token: string, id: string, note?: string) =>
    post<{ success: boolean; queueItem: any; message?: string }>(`/queue/${encodeURIComponent(id)}/requeue`, { note }, token),

  callAgain: (token: string, id: string) =>
    post<{ success: boolean; patient: any; sound: boolean; message?: string }>(`/queue/${encodeURIComponent(id)}/call-again`, {}, token),

  move: (token: string, id: string, direction: 'up' | 'down' | 'top' | 'end') =>
    post<{ success: boolean; message?: string }>(`/queue/${encodeURIComponent(id)}/move`, { direction }, token),

  getAuditHistory: (token: string, queueId?: string) =>
    get<{ history: any[] }>(`/queue/audit-history${queueId ? `?queue_id=${encodeURIComponent(queueId)}` : ''}`, token),

  checkIn: (
    token: string,
    data: { patient_id: string; doctor_id?: string; appointment_id?: string; department?: string; priority?: 'normal' | 'urgent' }
  ) => post<{ queueItem: any; token: string }>('/queue/check-in', data, token),
};

// Sequential Tokens API (Backed by atomic token_sequences and token_history)
export const apiTokens = {
  getNext: (token: string, department?: string, clinicId?: string) => {
    const q = new URLSearchParams();
    if (department) q.set('department', department);
    if (clinicId) q.set('clinic_id', clinicId);
    return get<{ token: string; number: number; prefix: string; department: string; clinic_id: string }>(
      `/tokens/next${q.toString() ? `?${q.toString()}` : ''}`,
      token
    );
  },

  getHistory: (token: string, date?: string) => {
    const q = date ? `?date=${encodeURIComponent(date)}` : '';
    return get<{ history: any[] }>(`/tokens/history${q}`, token);
  },
};

// Consultations API
export const apiConsultations = {
  getAll: (token: string) => get<{ consultations: any[] }>('/consultations', token),

  create: (token: string, data: any) =>
    post<{ consultationId: string; consultation?: any }>('/consultations', data, token),

  update: (token: string, id: string, data: any) =>
    put<{ consultation: any }>(`/consultations/${encodeURIComponent(id)}`, data, token),

  getByPatient: (token: string, patientId: string) =>
    get<{ consultations: any[] }>(`/consultations/patient/${encodeURIComponent(patientId)}`, token),
};

// Notifications & Reception/Doctor Intercom API
export const apiNotifications = {
  getAll: (token: string) => get<{ notifications: any[]; unreadCount: number }>('/notifications', token),

  markRead: (token: string, id: string) =>
    put<{ success: boolean }>(`/notifications/${encodeURIComponent(id)}/read`, {}, token),

  markAllRead: (token: string) => put<{ success: boolean }>('/notifications/read-all', {}, token),

  sendMessage: (
    token: string,
    data: { recipient_role?: 'frontdesk' | 'doctor'; recipient_id?: string; title?: string; message: string }
  ) => post<{ notification: any }>('/notifications/message', data, token),
};

// Dashboard API
export const apiDashboard = {
  getStats: (token: string) => get<{ stats: any }>('/dashboard/stats', token),
};

// Research API
export const apiResearch = {
  getSaved: (token: string) => get<{ articles: any[] }>('/articles/saved', token),

  save: (token: string, data: any) => post<{ saved: boolean }>('/articles/save', data, token),
};

// Games API
export const apiGames = {
  getScores: (token: string, game_id?: string) =>
    get<{
      scores: any[];
      highScores: Record<string, number>;
      playCounts?: Record<string, number>;
      gamePoints?: number;
      learningPoints?: number;
      totalPoints?: number;
      streakDays?: number;
    }>(
      `/games/scores${game_id ? `?game_id=${encodeURIComponent(game_id)}` : ''}`,
      token
    ),

  saveScore: (token: string, data: any) =>
    post<{
      pointsEarned: number;
      totalPoints?: number;
      gamePoints?: number;
      learningPoints?: number;
      streakDays?: number;
    }>('/games/save-score', data, token),
};

// Learning API
export const apiLearning = {
  getProgress: (token: string) =>
    get<{
      progress: any[];
      gameScores?: any[];
      highScores?: Record<string, number>;
      playCounts?: Record<string, number>;
      points: any;
    }>('/learning/progress', token),

  completeLesson: (token: string, data: any) =>
    post<{
      score: number;
      pointsEarned: number;
      totalPoints?: number;
      gamePoints?: number;
      learningPoints?: number;
      streakDays?: number;
    }>('/learning/complete-lesson', data, token),

  syncEngagement: (token: string, data: {
    learning_points_delta?: number;
    achievements?: Array<{ id: string; unlocked: boolean; dateUnlocked: string }>;
    habits?: { date: string; completedIds: string[] };
    mark_activity?: boolean;
  }) =>
    post<{
      totalPoints: number;
      gamePoints: number;
      learningPoints: number;
      streakDays: number;
      activityDates: string[];
    }>('/learning/sync-engagement', data, token),
};

// Text-to-Speech API (OmniVoice Primary, Vaani Sarvam as Fallback)
export interface TtsStatusData {
  activeEngine: string;
  omnivoice: {
    model: string;
    architecture: string;
    samplingRate: number;
    languages: string[];
    isOnline: boolean;
    isModelLoaded: boolean;
    serviceUrl: string;
    device: string;
  };
  vaani: {
    model: string;
    architecture: string;
    samplingRate: number;
    languages: string[];
    isOnline: boolean;
    isModelLoaded: boolean;
    serviceUrl: string;
    requiresHfToken: boolean;
  };
  sarvam: {
    isConfigured: boolean;
    model: string;
  };
  webSpeechFallback: {
    available: boolean;
    voices: string[];
  };
  cacheStats: {
    entries: number;
    hits: number;
    misses: number;
  };
}

export interface TtsSynthesizeParams {
  text: string;
  language: string;
  speed?: number;
  voiceGender?: 'female' | 'male';
}

export interface TtsSynthesizeResult {
  audioBase64?: string;
  format?: string;
  engine: string;
  fromCache?: boolean;
  language?: string;
  useWebSpeech?: boolean;
  message?: string;
}

export const apiTts = {
  getStatus: () => get<TtsStatusData>('/tts/status'),
  synthesize: (data: TtsSynthesizeParams) => post<TtsSynthesizeResult>('/tts/synthesize', data),
};


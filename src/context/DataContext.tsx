import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react'
import {
  apiAuth,
  apiAbha,
  apiAppointments,
  apiConsultations,
  apiDashboard,
  apiDoctors,
  apiGames,
  apiLearning,
  apiNotifications,
  apiPatients,
  apiQueue,
  ApiResponse,
  AbhaChallenge,
  AbhaLoginRequest,
} from '../utils/api'
import { announcePatientCalling } from '../utils/speechAnnouncer'
import { playGameSound } from '../components/games/gameSounds'

export type AppointmentStatus = 'scheduled' | 'confirmed' | 'checked-in' | 'in-progress' | 'completed' | 'cancelled';

export interface DoctorSummary {
  id: string;
  name: string;
  specialty: string | null;
  department: string | null;
  email?: string;
  consultationHours?: string;
  availableDays?: string;
  slotDurationMinutes?: number;
  opdSlots?: string[];
}

export interface ActionResult<T = any> {
  success: boolean;
  error?: string;
  data?: T;
  token?: string;
}

export function formatAppointmentTime12h(timeStr?: string | null): string {
  if (!timeStr) return '—';
  const trimmed = String(timeStr).trim();
  if (/am|pm/i.test(trimmed)) return trimmed;
  const match = trimmed.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return trimmed;
  const h = Number(match[1]);
  const m = match[2];
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${m} ${period}`;
}

export function to24hTime(timeStr: string): string {
  const trimmed = String(timeStr || '').trim();
  const ampm = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = ampm[2];
    const period = ampm[3].toUpperCase();
    if (period === 'PM' && h < 12) h += 12;
    if (period === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m}`;
  }
  const hhmm = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (hhmm) {
    return `${String(Number(hhmm[1])).padStart(2, '0')}:${hhmm[2]}`;
  }
  return trimmed;
}

export function formatAppointmentStatusLabel(status?: string | null): string {
  const s = String(status || 'scheduled').toLowerCase().replace(/\s+/g, '-');
  switch (s) {
    case 'scheduled':
      return 'Scheduled';
    case 'confirmed':
      return 'Confirmed';
    case 'checked-in':
      return 'Checked In';
    case 'in-progress':
      return 'In Progress';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status || 'Scheduled';
  }
}

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'unreachable'

export interface AuthResult {
  success: boolean
  user?: any
  error?: string
  code?: string
  upstreamCode?: string
  requestId?: string
  raw?: any
}

// Types
export interface Patient {
  id: string;
  name: string;
  age: number;
  gender: string;
  phone: string;
  email: string;
  address: string;
  dateOfBirth: string;
  medicalHistory: string[];
  allergies: string[];
  registrationDate: string;
  status: 'active' | 'inactive';
  insurance: string;
  primaryPhysician: string;
  abhaId?: string;
  abhaVerified?: boolean;
  abhaAddress?: string;
  aadhaar?: string;
  pan?: string;
  bloodGroup?: string;
  emergencyContact?: string;
  preferredLanguage?: 'en' | 'hi' | 'mr' | 'bn';
}

export interface Appointment {
  id: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialty?: string;
  time: string;
  rawTime?: string;
  date?: string;
  type: string;
  reason?: string;
  status: AppointmentStatus;
  notes: string;
  token?: string;
  room?: string;
  department?: string;
  checkedIn?: boolean;
  queueId?: string;
  queueStatus?: string;
  triageLevel?: 'routine' | 'priority' | 'urgent' | 'emergency';
  triageSymptoms?: string;
  symptomDuration?: string;
  triageNotes?: string;
  triageUpdatedBy?: string;
  triageUpdatedAt?: string;
  preferredDepartment?: string;
  rescheduledAt?: string;
  rescheduleCount?: number;
}

export interface QueueItem {
  id: string;
  token: string;
  patientId: string;
  patientName: string;
  doctorId?: string;
  doctorName?: string;
  room?: string;
  arrivalTime: string;
  rawArrivalTime?: string;
  status: 'waiting' | 'called' | 'in-progress' | 'completed' | 'cancelled' | 'paused';
  priority: 'normal' | 'urgent';
  department: string;
  reason: string;
  estimatedWait?: string;
  appointmentId?: string;
  appointmentStatus?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  orderIndex?: number;
  callCount?: number;
  lastCalledAt?: string;
  requeuedAt?: string;
  notes?: string;
}

export interface Consultation {
  id: string;
  appointmentId?: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  date: string;
  status?: 'draft' | 'completed';
  chiefComplaint?: string;
  diagnosis: string;
  observations: string;
  prescription: string;
  treatmentRecommendations?: string;
  labOrders?: string;
  vitals: string;
  notes?: string;
  followUpDate?: string;
  updatedAt?: string;
}

export interface CareTeamMember {
  id: string;
  name: string;
  role: 'doctor' | 'frontdesk';
  specialty: string | null;
  department: string | null;
  email: string;
  phone: string | null;
  status: string;
  activeQueueCount: number;
  todayAppointments: number;
}

export interface ClinicNotification {
  id: string;
  recipientId?: string | null;
  recipientRole?: string | null;
  senderId?: string | null;
  senderName?: string | null;
  senderRole?: string | null;
  type: string;
  title: string;
  message: string;
  entityType?: string | null;
  entityId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ResearchArticle {
  id: string;
  title: string;
  authors: string;
  journal: string;
  year: string;
  type: 'clinical-trial' | 'review' | 'case-study' | 'guideline';
  tags: string[];
  url: string;
  abstract: string;
  summary?: string;
  findings: string[];
  limitations: string[];
  clinicalImplications?: string;
  sampleSize?: string;
  followUp?: string;
}

export interface Video {
  id: string;
  title: string;
  channel: string;
  duration: string;
  views: string;
  verified: boolean;
  category: string;
  description: string;
  url: string;
  thumbnail: string;
  saved: boolean;
  likes?: number;
  liked?: boolean;
}

export interface Game {
  id: string;
  title: string;
  description: string;
  difficulty: 'easy' | 'medium' | 'hard';
  duration: string;
  category: string;
  plays: number;
  highScore: number;
}

export interface LearningLesson {
  id: string;
  title: string;
  category: string;
  duration: string;
  completed: boolean;
  score: number;
  dateCompleted: string;
}

export interface Achievement {
  id: string;
  title: string;
  description: string;
  unlocked: boolean;
  dateUnlocked: string;
  points: number;
  icon?: string;
}

export interface HealthHabit {
  id: string;
  label: string;
  detail: string;
  category: string;
  completed: boolean;
  points: number;
}

export interface GameActivity {
  id: string;
  gameId: string;
  score: number;
  completed: boolean;
  date: string;
}

export interface AwardOptions {
  uniqueKey?: string;
  gameId?: string;
  reason?: string;
}

export interface GameResultOptions {
  completed?: boolean;
  bonusPoints?: number;
  bonusKey?: string;
  moves?: number;
  duration?: number;
}

export interface GameResult {
  awarded: number;
  bestScore: number;
  isNewBest: boolean;
}

// Data Context Interface
interface DataContextType {
  // Doctors, Care Team & Dashboard Stats
  doctors: DoctorSummary[];
  careTeam: CareTeamMember[];
  notifications: ClinicNotification[];
  unreadNotificationCount: number;
  dashboardStats: Record<string, any>;
  waitingBoard: QueueItem[];
  isSyncing: boolean;
  syncError: string | null;
  refreshOperationalData: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<ActionResult>;
  markAllNotificationsRead: () => Promise<ActionResult>;
  sendIntercomMessage: (payload: { recipientRole?: 'frontdesk' | 'doctor'; recipientId?: string; title?: string; message: string }) => Promise<ActionResult>;
  updateUserProfile: (payload: { name?: string; phone?: string; specialty?: string; department?: string }) => Promise<ActionResult>;

  // Patients
  patients: Patient[];
  addPatient: (patient: Patient, autoCheckIn?: boolean) => Patient;
  registerWalkInPatient: (payload: {
    name: string;
    phone: string;
    email?: string;
    dob?: string;
    gender?: string;
    address?: string;
    emergencyContact?: string;
    bloodGroup?: string;
    abhaId?: string;
    aadhaar?: string;
    pan?: string;
    doctorId: string;
    visitType: string;
    appointmentDate: string;
    appointmentTime: string;
    triageLevel?: 'routine' | 'priority' | 'urgent' | 'emergency';
    triageSymptoms?: string;
    symptomDuration?: string;
    triageNotes?: string;
  }) => Promise<ActionResult<{ patient: Patient; appointment: any; token: string }>>;
  updatePatient: (patient: Patient) => void;
  getPatientById: (id: string) => Patient | undefined;
  currentPatient: Patient;

  // Appointments & Availability / Triage
  appointments: Appointment[];
  addAppointment: (payload: {
    patientId: string;
    doctorId: string;
    date: string;
    time: string;
    type: string;
    reason?: string;
    notes?: string;
    status?: 'scheduled' | 'confirmed';
    triageLevel?: 'routine' | 'priority' | 'urgent' | 'emergency';
    triageSymptoms?: string | string[];
    symptomDuration?: string;
    triageNotes?: string;
    preferredDepartment?: string;
    medicalHistory?: string;
  }) => Promise<ActionResult<Appointment>>;
  updateAppointment: (updatedAppt: Partial<Appointment> & { id: string }) => Promise<ActionResult<Appointment>>;
  rescheduleAppointment: (appointmentId: string, newDate: string, newTime: string, notes?: string) => Promise<ActionResult<Appointment>>;
  updateAppointmentTriage: (
    appointmentId: string,
    payload: {
      triageLevel: 'routine' | 'priority' | 'urgent' | 'emergency';
      triageSymptoms?: string | string[];
      symptomDuration?: string;
      triageNotes?: string;
      preferredDepartment?: string;
    }
  ) => Promise<ActionResult<Appointment>>;
  getDoctorAvailability: (
    doctorId: string,
    date: string,
    excludeAppointmentId?: string
  ) => Promise<ActionResult<{ doctor: any; date: string; slots: Array<{ time: string; label: string; available: boolean; status: 'available' | 'booked' }> }>>;
  cancelAppointment: (appointmentId: string, reason?: string) => Promise<ActionResult>;
  getAppointmentsByPatient: (patientId: string) => Appointment[];

  // Queue & Sequential Token
  queue: QueueItem[];
  addToQueue: (item: QueueItem) => void;
  updateQueueItem: (id: string, status: QueueItem['status'], notes?: string) => Promise<ActionResult<QueueItem>>;
  updateQueuePriority: (id: string, priority: 'normal' | 'urgent') => Promise<ActionResult<QueueItem>>;
  requeuePatient: (queueId: string, note?: string) => Promise<ActionResult<QueueItem>>;
  callAgainPatient: (queueId: string, language?: 'en' | 'hi' | 'mr' | 'bn') => Promise<ActionResult<QueueItem>>;
  returnToWaiting: (queueId: string, note?: string) => Promise<ActionResult<QueueItem>>;
  moveQueuePosition: (queueId: string, direction: 'up' | 'down' | 'top' | 'end') => Promise<ActionResult>;
  reactivateAppointment: (appointmentId: string) => Promise<ActionResult>;
  queueAuditHistory: Array<{ id: string; queue_id: string; token: string; action: string; previous_status?: string; new_status?: string; notes?: string; created_at: string; staff_name?: string }>;
  getNextInQueue: () => QueueItem | undefined;
  checkInPatient: (patientId: string, doctorIdOrName?: string, department?: string, reason?: string, appointmentId?: string, priority?: 'normal' | 'urgent') => Promise<ActionResult<QueueItem>>;
  callNextPatient: (doctorId?: string, language?: 'en' | 'hi' | 'mr' | 'bn') => Promise<ActionResult<QueueItem>>;
  callPatientById: (queueId: string, language?: 'en' | 'hi' | 'mr' | 'bn') => Promise<ActionResult<QueueItem>>;
  startConsultation: (queueId: string) => Promise<ActionResult<QueueItem>>;
  completeConsultation: (queueId: string, consultationData?: Partial<Consultation> & { chiefComplaint?: string; patientId?: string; appointmentId?: string }) => Promise<ActionResult<{ consultationId: string }>>;
  activeToken: string;

  // Consultations
  consultations: Consultation[];
  fetchPatientConsultations: (patientId: string) => Promise<ActionResult<Consultation[]>>;
  saveDraftConsultation: (queueId: string | undefined, consultationData: Partial<Consultation> & { chiefComplaint?: string; patientId: string; appointmentId?: string }) => Promise<ActionResult<{ consultationId: string; consultation?: Consultation }>>;
  updateConsultationRecord: (consultationId: string, data: Partial<Consultation> & { status?: 'draft' | 'completed'; addendumNote?: string }) => Promise<ActionResult<Consultation>>;
  addConsultation: (consultation: Consultation) => void;

  // Research
  researchArticles: ResearchArticle[];
  savedResearch: string[];
  toggleSaveResearch: (id: string) => void;
  getSavedArticles: () => ResearchArticle[];

  // Videos
  videos: Video[];
  toggleSaveVideo: (id: string) => void;
  toggleLikeVideo: (id: string) => void;
  subscribeToChannel: (channel: string) => void;
  subscribedChannels: string[];

  // Games & Habits
  games: Game[];
  userScores: Record<string, number>;
  saveGameScore: (gameId: string, score: number) => void;
  gameHistory: GameActivity[];
  gamePlayCounts: Record<string, number>;
  recordGameResult: (gameId: string, score: number, options?: GameResultOptions) => GameResult;
  awardPoints: (amount: number, options?: AwardOptions) => number;
  retractPoints: (amount: number, uniqueKey: string) => number;
  habits: HealthHabit[];
  toggleHabit: (habitId: string) => { completed: boolean; pointsEarned: number };

  // Learning
  lessons: LearningLesson[];
  achievements: Achievement[];
  userPoints: number;
  gamePoints: number;
  learningPoints: number;
  activityDates: string[];
  userStreak: number;
  startLesson: (lessonId: string) => void;
  completeLesson: (lessonId: string, score: number) => void;
  unlockAchievement: (achievementId: string) => boolean;
  recordResearchRead: (articleId: string) => { awarded: number; totalRead: number };
  activeAchievementEvent: { id: number; badge: Achievement } | null;
  dismissAchievementEvent: () => void;

  // Settings & Navigation
  soundEnabled: boolean;
  toggleSound: () => void;
  soundVolume: number;
  setSoundVolume: (volume: number) => void;
  activeClinic: string;
  setActiveClinic: (clinic: string) => void;

  // User / Auth
  user: any;
  setUser: (user: any) => void;
  /** 'loading' until the stored token has been validated against the server. */
  authStatus: AuthStatus;
  authError: string | null;
  signIn: (email: string, password: string, expectedRole?: 'patient' | 'frontdesk' | 'doctor') => Promise<AuthResult>;
  /** Requests an ABDM login OTP for an ABHA number, ABHA address, mobile, or Aadhaar. */
  requestAbhaLoginOtp: (input: string | AbhaLoginRequest) => Promise<ApiResponse<AbhaChallenge>>;
  /** Completes ABHA sign-in after ABDM verifies the OTP. */
  signInWithAbha: (challengeId: string, otp: string) => Promise<AuthResult>;
  signUp: (payload: Parameters<typeof apiAuth.register>[0]) => Promise<AuthResult>;
  signOut: () => void;
  retrySessionCheck: () => void;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

// Initial Realistic Indian Demo Patients
const initialPatients: Patient[] = [
  {
    id: 'p-yukta',
    name: 'Yukta Ravindra Thakur',
    age: 26,
    gender: 'Female',
    phone: '+91 98201 45892',
    email: 'yukta@clinicops.com',
    address: 'Flat 402, Sea Green Apts, Marine Drive, Mumbai 400020',
    dateOfBirth: '2000-07-14',
    bloodGroup: 'O+',
    emergencyContact: '+91 98201 99887 (Ravindra Thakur - Father)',
    medicalHistory: ['Mild Asthma (controlled)', 'Seasonal Bronchial Allergy'],
    allergies: ['Penicillin'],
    registrationDate: '2024-01-10',
    status: 'active',
    insurance: 'ABHA / PMJAY & Star Health Insurance (Pol #SH-992014)',
    primaryPhysician: 'Dr. Sarah Sharma'
  },
  {
    id: 'p-maya',
    name: 'Maya Patel',
    age: 34,
    gender: 'Female',
    phone: '+91 98192 83746',
    email: 'maya.patel@example.com',
    address: '45 Hill Road, Bandra West, Mumbai 400050',
    dateOfBirth: '1992-06-18',
    bloodGroup: 'B+',
    emergencyContact: '+91 98192 11223',
    medicalHistory: ['Hypertension stage 1', 'Vitamin D deficiency'],
    allergies: ['No known allergies'],
    registrationDate: '2024-02-15',
    status: 'active',
    insurance: 'HDFC ERGO Health Optima',
    primaryPhysician: 'Dr. Pratik Sharma'
  },
  {
    id: 'p-aarav',
    name: 'Aarav Sharma',
    age: 34,
    gender: 'Male',
    phone: '+91 98234 56789',
    email: 'aarav.sharma@example.com',
    address: '78 Shivaji Nagar, FC Road, Pune 411005',
    dateOfBirth: '1990-05-15',
    bloodGroup: 'A+',
    emergencyContact: '+91 98234 11223',
    medicalHistory: ['Hypertension', 'Seasonal Rhinitis'],
    allergies: ['Sulfa drugs'],
    registrationDate: '2024-01-15',
    status: 'active',
    insurance: 'New India Assurance Mediclaim',
    primaryPhysician: 'Dr. Sarah Sharma'
  },
  {
    id: 'p-ananya',
    name: 'Ananya Patil',
    age: 29,
    gender: 'Female',
    phone: '+91 98451 23456',
    email: 'ananya.patil@example.com',
    address: '12 Koregaon Park, Lane 7, Pune 411001',
    dateOfBirth: '1995-08-22',
    bloodGroup: 'AB+',
    emergencyContact: '+91 98451 99887',
    medicalHistory: ['Type 2 Diabetes Mellitus (HbA1c 6.8)'],
    allergies: ['No known allergies'],
    registrationDate: '2024-02-20',
    status: 'active',
    insurance: 'ICICI Lombard Complete Health',
    primaryPhysician: 'Dr. Amit Deshmukh'
  },
  {
    id: 'p-rohan',
    name: 'Rohan Deshmukh',
    age: 42,
    gender: 'Male',
    phone: '+91 98765 43210',
    email: 'rohan.deshmukh@example.com',
    address: '55 Kothrud, DP Road, Pune 411038',
    dateOfBirth: '1982-11-05',
    bloodGroup: 'O+',
    emergencyContact: '+91 98765 00998',
    medicalHistory: ['Coronary Artery Disease', 'Dyslipidemia'],
    allergies: ['Aspirin'],
    registrationDate: '2024-01-25',
    status: 'active',
    insurance: 'Bajaj Allianz Extra Care Plus',
    primaryPhysician: 'Dr. Rajesh Patil'
  },
  {
    id: 'p-sneha',
    name: 'Sneha Kulkarni',
    age: 31,
    gender: 'Female',
    phone: '+91 98345 67890',
    email: 'sneha.kulkarni@example.com',
    address: '101 J.M. Road, Deccan, Pune 411004',
    dateOfBirth: '1993-03-12',
    bloodGroup: 'A+',
    emergencyContact: '+91 98345 11229',
    medicalHistory: ['Hypothyroidism on Thyroxine 50mcg'],
    allergies: ['Penicillin'],
    registrationDate: '2024-03-10',
    status: 'active',
    insurance: 'Care Health Advantage',
    primaryPhysician: 'Dr. Neha Kulkarni'
  }
];

// Initial Appointments (connected with Patient Dashboard & Front Desk)
const initialAppointments: Appointment[] = [
  {
    id: 'appt-1',
    patientId: 'p-yukta',
    patientName: 'Yukta Ravindra Thakur',
    doctorId: 'doc-sarah',
    doctorName: 'Dr. Sarah Sharma',
    doctorSpecialty: 'General Medicine',
    time: '09:00 AM',
    date: '2026-10-23',
    type: 'General Checkup',
    status: 'scheduled',
    notes: 'Routine health checkup & vitals screening',
    token: 'GM-023'
  },
  {
    id: 'appt-2',
    patientId: 'p-yukta',
    patientName: 'Yukta Ravindra Thakur',
    doctorId: 'doc-amit',
    doctorName: 'Dr. Amit Deshmukh',
    doctorSpecialty: 'Pediatrics & Family Medicine',
    time: '09:30 AM',
    date: '2026-10-23',
    type: 'Follow-up Visit',
    status: 'scheduled',
    notes: 'Follow-up on allergy medications and peak flow check',
    token: 'GM-024'
  },
  {
    id: 'appt-3',
    patientId: 'p-yukta',
    patientName: 'Yukta Ravindra Thakur',
    doctorId: 'doc-neha',
    doctorName: 'Dr. Neha Kulkarni',
    doctorSpecialty: 'Specialist Consultation',
    time: '10:00 AM',
    date: '2026-10-23',
    type: 'Specialist Consultation',
    status: 'scheduled',
    notes: 'Endocrine & metabolic health assessment',
    token: 'GM-025'
  },
  {
    id: 'appt-4',
    patientId: 'p-yukta',
    patientName: 'Yukta Ravindra Thakur',
    doctorId: 'doc-rajesh',
    doctorName: 'Dr. Rajesh Patil',
    doctorSpecialty: 'Cardiology',
    time: '10:30 AM',
    date: '2026-10-23',
    type: 'Cardiology Consult',
    status: 'scheduled',
    notes: 'Preventative cardiology check & lipid evaluation',
    token: 'CD-010'
  },
  {
    id: 'appt-5',
    patientId: 'p-maya',
    patientName: 'Maya Patel',
    doctorId: 'doc-cooper',
    doctorName: 'Dr. Pratik Sharma',
    doctorSpecialty: 'Family Medicine',
    time: '09:45 AM',
    date: '2026-10-23',
    type: 'Follow-up',
    status: 'confirmed',
    notes: 'Follow-up on blood pressure regulation',
    token: 'A-014'
  },
  {
    id: 'appt-6',
    patientId: 'p-aarav',
    patientName: 'Aarav Sharma',
    doctorId: 'doc-cooper',
    doctorName: 'Dr. Pratik Sharma',
    doctorSpecialty: 'Family Medicine',
    time: '10:00 AM',
    date: '2026-10-23',
    type: 'Consultation',
    status: 'scheduled',
    notes: 'Bronchial asthma seasonal check',
    token: 'A-015'
  },
  {
    id: 'appt-7',
    patientId: 'p-ananya',
    patientName: 'Ananya Patil',
    doctorId: 'doc-kim',
    doctorName: 'Dr. Daniel Kim',
    doctorSpecialty: 'Internal Medicine',
    time: '10:15 AM',
    date: '2026-10-23',
    type: 'New patient',
    status: 'scheduled',
    notes: 'New patient diabetes consultation',
    token: 'B-008'
  }
];

// Initial Queue Items (Synchronized with Doctor Dashboard, Waiting Room, and Patient Dashboard)
const initialQueue: QueueItem[] = [
  {
    id: 'q-1',
    token: 'A-013',
    patientId: 'p-rohan',
    patientName: 'Grace Wilson',
    doctorName: 'Dr. Pratik Sharma',
    room: 'Room 02',
    arrivalTime: '09:30 AM',
    status: 'in-progress',
    priority: 'normal',
    department: 'Room 02',
    reason: 'Follow-up visit with Dr. Pratik Sharma',
    estimatedWait: 'Now In Consultation'
  },
  {
    id: 'q-2',
    token: 'A-014',
    patientId: 'p-maya',
    patientName: 'Maya Patel',
    doctorName: 'Dr. Pratik Sharma',
    room: 'Room 02',
    arrivalTime: '09:35 AM',
    status: 'called',
    priority: 'normal',
    department: 'Room 02',
    reason: 'Follow-up Dr. Pratik Sharma • 09:45 AM',
    estimatedWait: 'Ready (Proceed to Room 02)'
  },
  {
    id: 'q-3',
    token: 'GM-023',
    patientId: 'p-yukta',
    patientName: 'Yukta Ravindra Thakur',
    doctorName: 'Dr. Sarah Sharma',
    room: 'Room 01',
    arrivalTime: '09:38 AM',
    status: 'waiting',
    priority: 'normal',
    department: 'General Medicine',
    reason: 'General Checkup',
    estimatedWait: '15 min'
  },
  {
    id: 'q-4',
    token: 'A-015',
    patientId: 'p-aarav',
    patientName: 'James Lewis',
    doctorName: 'Dr. Pratik Sharma',
    room: 'Room 02',
    arrivalTime: '09:39 AM',
    status: 'waiting',
    priority: 'normal',
    department: 'Room 02',
    reason: 'Consultation • 10:00 AM',
    estimatedWait: '03 min'
  },
  {
    id: 'q-5',
    token: 'B-008',
    patientId: 'p-ananya',
    patientName: 'Liam Evans',
    doctorName: 'Dr. Daniel Kim',
    room: 'Room 03',
    arrivalTime: '09:28 AM',
    status: 'waiting',
    priority: 'normal',
    department: 'Room 03',
    reason: 'Clinic starts 10:00',
    estimatedWait: '14 min'
  },
  {
    id: 'q-6',
    token: 'B-009',
    patientId: 'p-sneha',
    patientName: 'Isla Thompson',
    doctorName: 'Dr. Daniel Kim',
    room: 'Room 03',
    arrivalTime: '09:36 AM',
    status: 'waiting',
    priority: 'normal',
    department: 'Room 03',
    reason: 'Routine Consultation',
    estimatedWait: '06 min'
  },
  {
    id: 'q-7',
    token: 'A-016',
    patientId: 'p-priya',
    patientName: 'Amelia Scott',
    doctorName: 'Dr. Pratik Sharma',
    room: 'Room 02',
    arrivalTime: '09:40 AM',
    status: 'waiting',
    priority: 'normal',
    department: 'Room 02',
    reason: 'Prescription renewal',
    estimatedWait: '02 min'
  },
  {
    id: 'q-8',
    token: 'GM-020',
    patientId: 'p-priya-sharma',
    patientName: 'Priya Sharma',
    doctorName: 'Dr. Sarah Sharma',
    room: 'Room 01',
    arrivalTime: '08:50 AM',
    status: 'completed',
    priority: 'normal',
    department: 'General Medicine',
    reason: 'Follow-up Consultation',
    estimatedWait: 'Completed'
  },
  {
    id: 'q-9',
    token: 'A-011',
    patientId: 'p-rahul-patil',
    patientName: 'Rahul Patil',
    doctorName: 'Dr. Pratik Sharma',
    room: 'Room 02',
    arrivalTime: '09:05 AM',
    status: 'completed',
    priority: 'normal',
    department: 'Room 02',
    reason: 'Blood Pressure Check',
    estimatedWait: 'Completed'
  },
  {
    id: 'q-10',
    token: 'B-006',
    patientId: 'p-amit-kulkarni',
    patientName: 'Amit Kulkarni',
    doctorName: 'Dr. Daniel Kim',
    room: 'Room 03',
    arrivalTime: '09:15 AM',
    status: 'cancelled',
    priority: 'normal',
    department: 'Room 03',
    reason: 'Cancelled - Rescheduling requested',
    estimatedWait: 'Cancelled'
  },
  {
    id: 'q-11',
    token: 'A-017',
    patientId: 'p-sneha-deshmukh',
    patientName: 'Sneha Deshmukh',
    doctorName: 'Dr. Pratik Sharma',
    room: 'Room 02',
    arrivalTime: '09:42 AM',
    status: 'paused',
    priority: 'normal',
    department: 'Room 02',
    reason: 'Paused - Awaiting Lab Tests',
    estimatedWait: 'Paused'
  }
];

const initialConsultations: Consultation[] = [
  {
    id: 'c-1',
    appointmentId: 'appt-past-1',
    patientId: 'p-yukta',
    patientName: 'Yukta Ravindra Thakur',
    doctorId: 'doc-sarah',
    doctorName: 'Dr. Sarah Sharma',
    date: '2026-09-29',
    diagnosis: 'Seasonal allergic bronchitis (mild)',
    observations: 'Bilateral mild wheezing, SpO2 99%, BP 118/76 mmHg, Pulse 72 bpm',
    prescription: 'Levocetirizine 5mg OD x 7 days, Budesonide Inhaler 200mcg 1 puff BD',
    vitals: 'BP: 118/76 mmHg | SpO2: 99% | Weight: 58 kg | Temp: 98.4 F',
    notes: 'Advised avoidance of cold drinks and pollen exposure. Follow up in 4 weeks.',
    followUpDate: '2026-10-23'
  }
];

// Initial Research Articles
const initialResearch: ResearchArticle[] = [
  {
    id: '1',
    title: 'Long-term Outcomes in Diabetic Patients Following Bariatric Surgery',
    authors: 'Smith JD, Johnson ML, Williams R',
    journal: 'New England Journal of Medicine',
    year: '2024',
    type: 'clinical-trial',
    tags: ['Diabetes', 'Surgery', 'Outcomes'],
    url: 'https://www.nejm.org/doi/10.1056/NEJMoa2300001',
    abstract: 'This comprehensive study follows 500 diabetic patients over 5 years after undergoing bariatric surgery. The research demonstrates significant improvements in glycemic control, weight loss maintenance, and reduction in comorbidities compared to conservative management approaches. This study demonstrates significant and sustained improvements in glycemic control for patients with type 2 diabetes. These outcomes were maintained throughout the 5-year follow-up period, suggesting durable benefits of surgical intervention compared to traditional medical management approaches.',
    findings: [
      '78% of patients achieved remission of type 2 diabetes within 12 months post-surgery',
      'Average weight loss of 35% of total body weight maintained at 5-year follow-up',
      '52% reduction in cardiovascular events compared to control group'
    ],
    limitations: [
      'Study population primarily consisted of morbidly obese patients',
      'Limited diversity in study population (85% Caucasian)'
    ],
    clinicalImplications: 'These findings support considering bariatric surgery as an effective treatment option for patients with type 2 diabetes, particularly those who have not achieved adequate glycemic control with medical management alone. The results suggest long-term benefits beyond weight loss, including reduced cardiovascular risk and improved quality of life.',
    sampleSize: '500 patients',
    followUp: '5 years'
  },
  {
    id: '2',
    title: 'Updated Guidelines for Hypertension Management in Adults',
    authors: 'Anderson JL, Smith K, Brown M',
    journal: 'Journal of the American College of Cardiology',
    year: '2024',
    type: 'guideline',
    tags: ['Hypertension', 'Guidelines', 'Cardiology'],
    url: 'https://www.jacc.org/doi/10.1016/j.jacc.2024.01.001',
    abstract: 'Comprehensive evidence-based guidelines for hypertension management updated for 2024, including new blood pressure targets, combination therapy protocols, and lifestyle interventions tailored to diverse cardiovascular risk profiles.',
    findings: [
      'New target blood pressure of <130/80 mmHg established for adults with elevated cardiovascular risk',
      'First-line dual combination therapy recommended for stage 2 hypertension',
      'Sodium restriction to under 2,000 mg/day showed a mean 5-8 mmHg reduction in systolic BP'
    ],
    limitations: [
      'Guidelines based on randomized trial data with specific inclusion criteria',
      'Elderly populations (>80 yrs) require individualized target pressure titration'
    ],
    clinicalImplications: 'Early aggressive blood pressure control with single-pill combinations improves long-term compliance and lowers stroke incidence by 28%.',
    sampleSize: 'Meta-analysis (142,000 pts)',
    followUp: '10 years'
  },
  {
    id: '3',
    title: 'Case Study: Successful Treatment of Refractory Autoimmune Hepatitis',
    authors: 'Patel S, Robinson D, Clark E',
    journal: 'Clinical Gastroenterology and Hepatology',
    year: '2024',
    type: 'case-study',
    tags: ['Hepatology', 'Autoimmune Disease', 'Case Study'],
    url: 'https://www.cghjournal.org/doi/10.1016/j.cgh.2024.01.001',
    abstract: 'Detailed case report of a 42-year-old female patient with refractory autoimmune hepatitis unresponsive to high-dose prednisolone and azathioprine, successfully treated with a novel second-line immunomodulatory regimen.',
    findings: [
      'Complete normalization of serum transaminases and IgG within 16 weeks of therapy',
      'Repeat liver biopsy at 18 months showed histologic resolution of interface hepatitis',
      'Sustained biochemical remission achieved with zero steroid-related adverse events'
    ],
    limitations: [
      'Single-patient case evaluation limits immediate population-wide extrapolation',
      'Requires long-term monitoring for potential delayed immunosuppressive complications'
    ],
    clinicalImplications: 'Provides a viable therapeutic rescue pathway for severe autoimmune liver injury when standard-of-care antimetabolites fail.',
    sampleSize: '1 patient (In-depth)',
    followUp: '24 months'
  },
  {
    id: '4',
    title: 'Prevention and Management of Osteoporosis in Postmenopausal Women',
    authors: 'Evans J, Thomas R, Jackson L',
    journal: 'Menopause Review',
    year: '2024',
    type: 'review',
    tags: ['Endocrinology', 'Osteoporosis', "Women's Health"],
    url: 'https://www.menopausereview.com/doi/10.4111/mr.2024.23.1.1',
    abstract: 'Systematic clinical review of current diagnostic screening intervals, DEXA interpretation, vitamin D/calcium co-supplementation, and sequential antiresorptive and anabolic pharmaceutical options.',
    findings: [
      'Targeted resistance training combined with calcium and vitamin D3 reduces fragility fracture risk by 31%',
      'Sequential anabolic-to-antiresorptive therapy shows superior lumbar spine bone density increases vs bisphosphonates alone',
      'Early FRAX score screening at menopause identifies 40% more at-risk candidates'
    ],
    limitations: [
      'High variation in patient adherence to oral bisphosphonates due to GI intolerance'
    ],
    clinicalImplications: 'Screening should commence early postmenopause; combination resistance exercises should be prescribed as standard preventive medicine.',
    sampleSize: '48 cohort studies',
    followUp: '8 years'
  }
];

// Comprehensive Surgical & Educational Medical Videos (verified embeddable YouTube IDs & HD thumbnails)
const initialVideos: Video[] = [
  // Surgical / Procedures
  {
    id: 'surg-1',
    title: 'Laparoscopic Surgery Education: Preparation & Minimally Invasive Care',
    channel: 'Rainbow Hospital Clinical Education',
    duration: '01:46',
    views: '450K views',
    verified: true,
    category: 'Surgical / Procedures',
    description: 'Clear educational overview of laparoscopic surgery preparation, camera-guided keyhole access, and rapid postoperative healing.',
    url: 'https://www.youtube.com/embed/_OEEL4zBY_4',
    thumbnail: 'https://i.ytimg.com/vi/_OEEL4zBY_4/maxresdefault.jpg',
    saved: true,
    likes: 38200,
    liked: true
  },
  {
    id: 'surg-2',
    title: 'Total Knee Replacement: 3D Surgical Procedure & Joint Resurfacing',
    channel: 'Viz Medical Animations',
    duration: '00:35',
    views: '4.5M views',
    verified: true,
    category: 'Surgical / Procedures',
    description: 'Understand articular cartilage resurfacing, biocompatible titanium/polyethylene implant positioning, and knee joint mechanics.',
    url: 'https://www.youtube.com/embed/lruu6WQP-tE',
    thumbnail: 'https://i.ytimg.com/vi/lruu6WQP-tE/maxresdefault.jpg',
    saved: false,
    likes: 41200,
    liked: false
  },
  {
    id: 'surg-3',
    title: 'Cataract Surgery Explained in 3D: Phacoemulsification & IOLs',
    channel: 'VOKA 3D Medical Visualization',
    duration: '02:52',
    views: '620K views',
    verified: true,
    category: 'Surgical / Procedures',
    description: 'How high-frequency ultrasonic phacoemulsification removes clouded lenses and implants foldable corrective intraocular lenses.',
    url: 'https://www.youtube.com/embed/FbtmZsxsJAY',
    thumbnail: 'https://i.ytimg.com/vi/FbtmZsxsJAY/maxresdefault.jpg',
    saved: false,
    likes: 29800,
    liked: false
  },
  {
    id: 'surg-4',
    title: 'Heart Bypass Surgery (CABG): Coronary Graft Educational Animation',
    channel: 'Nucleus Medical Media',
    duration: '04:18',
    views: '43.6M views',
    verified: true,
    category: 'Surgical / Procedures',
    description: 'Detailed 3D anatomical animation explaining arterial and venous grafts restoring blood flow past blocked coronary arteries.',
    url: 'https://www.youtube.com/embed/3Nf6Q2skGOM',
    thumbnail: 'https://i.ytimg.com/vi/3Nf6Q2skGOM/maxresdefault.jpg',
    saved: true,
    likes: 84300,
    liked: true
  },
  {
    id: 'surg-5',
    title: 'Laparoscopic Appendectomy: Keyhole Appendix Removal Explained',
    channel: 'Mount Sinai Health System',
    duration: '02:49',
    views: '1.2M views',
    verified: true,
    category: 'Surgical / Procedures',
    description: 'How surgeons evaluate acute appendicitis, perform minimally invasive keyhole removal, and guide fast postoperative recovery.',
    url: 'https://www.youtube.com/embed/gJ5U-b32jhc',
    thumbnail: 'https://i.ytimg.com/vi/gJ5U-b32jhc/maxresdefault.jpg',
    saved: false,
    likes: 23400,
    liked: false
  },
  {
    id: 'surg-6',
    title: 'Upper GI Endoscopy: Patient Preparation & Diagnostic Examination',
    channel: 'American Gastroenterological Association',
    duration: '07:25',
    views: '399K views',
    verified: true,
    category: 'Surgical / Procedures',
    description: 'Complete patient guide on preparing for an upper GI endoscopy, sedation safety, and mucosal inspection for reflux or ulcers.',
    url: 'https://www.youtube.com/embed/vItktDQo-mE',
    thumbnail: 'https://i.ytimg.com/vi/vItktDQo-mE/hqdefault.jpg',
    saved: false,
    likes: 19500,
    liked: false
  },
  {
    id: 'surg-7',
    title: 'Root Canal Treatment in 3D: Saving & Restoring a Natural Tooth',
    channel: 'AnatoSpark Dental Education',
    duration: '01:31',
    views: '730K views',
    verified: true,
    category: 'Surgical / Procedures',
    description: 'Step-by-step 3D visualization of infected pulp removal, root canal disinfection, sterile sealing, and protective crown restoration.',
    url: 'https://www.youtube.com/embed/VQdhOKcS5lY',
    thumbnail: 'https://i.ytimg.com/vi/VQdhOKcS5lY/maxresdefault.jpg',
    saved: false,
    likes: 31200,
    liked: false
  },
  // Health Education (categorized cleanly for all topic pills)
  {
    id: 'edu-8',
    title: 'Hypertension (High Blood Pressure): Causes, Symptoms & Management',
    channel: 'Osmosis from Elsevier',
    duration: '06:17',
    views: '1.2M views',
    verified: true,
    category: 'Cardiology',
    description: 'Master systolic and diastolic blood pressure targets, vascular resistance, diagnostic thresholds, and arterial care habits.',
    url: 'https://www.youtube.com/embed/Qm5kB5X70oA',
    thumbnail: 'https://i.ytimg.com/vi/Qm5kB5X70oA/maxresdefault.jpg',
    saved: true,
    likes: 67200,
    liked: true
  },
  {
    id: 'edu-9',
    title: 'Understanding Type 2 Diabetes: Insulin Resistance & Blood Glucose',
    channel: 'Animated Diabetes Patient',
    duration: '03:46',
    views: '2.2M views',
    verified: true,
    category: 'Diabetes',
    description: 'Visual guide to insulin resistance, post-meal blood glucose spikes, HbA1c monitoring, nutrition, and glycemic control.',
    url: 'https://www.youtube.com/embed/JAjZv41iUJU',
    thumbnail: 'https://i.ytimg.com/vi/JAjZv41iUJU/maxresdefault.jpg',
    saved: false,
    likes: 92400,
    liked: false
  },
  {
    id: 'edu-10',
    title: 'Balanced Nutrition & Healthy Eating Plate Guide',
    channel: 'Public Health Dietitians',
    duration: '05:19',
    views: '240K views',
    verified: true,
    category: 'Nutrition',
    description: 'Evidence-based macronutrient proportions: whole grains, plant proteins, fiber-rich vegetables, hydration, and healthy fats.',
    url: 'https://www.youtube.com/embed/gb2iEZgf63A',
    thumbnail: 'https://i.ytimg.com/vi/gb2iEZgf63A/maxresdefault.jpg',
    saved: false,
    likes: 114000,
    liked: false
  },
  {
    id: 'edu-11',
    title: 'Best Exercise for Cardiovascular Health & Daily Fitness',
    channel: 'Mayo Clinic Health System',
    duration: '01:29',
    views: '650K views',
    verified: true,
    category: 'Fitness',
    description: 'Mayo Clinic specialists explain aerobic activity, strength training frequency, and safe heart-rate zones for vascular health.',
    url: 'https://www.youtube.com/embed/wZEUomaZOS8',
    thumbnail: 'https://i.ytimg.com/vi/wZEUomaZOS8/maxresdefault.jpg',
    saved: false,
    likes: 38900,
    liked: false
  },
  {
    id: 'edu-12',
    title: 'Mindfulness & Guided Relaxation for Stress Reduction',
    channel: 'Yoga With Adriene',
    duration: '15:39',
    views: '1.8M views',
    verified: true,
    category: 'Mental Wellness',
    description: 'Guided breathwork and calming nervous-system mindfulness practice to lower cortisol, ease anxiety, and improve restorative sleep.',
    url: 'https://www.youtube.com/embed/CscxGprl1yw',
    thumbnail: 'https://i.ytimg.com/vi/CscxGprl1yw/maxresdefault.jpg',
    saved: true,
    likes: 72100,
    liked: true
  },
  {
    id: 'edu-13',
    title: 'Women’s Health: What Women Should Know About Osteoporosis Risk',
    channel: 'Mayo Clinic',
    duration: '01:03',
    views: '810K views',
    verified: true,
    category: "Women's Health",
    description: 'Guidance on bone mineral density preservation, DEXA screening timelines, calcium/vitamin D intake, and fracture prevention.',
    url: 'https://www.youtube.com/embed/DFcdo2e52qs',
    thumbnail: 'https://i.ytimg.com/vi/DFcdo2e52qs/maxresdefault.jpg',
    saved: false,
    likes: 54300,
    liked: false
  },
  {
    id: 'edu-14',
    title: 'Children’s Health: How Childhood Vaccines & Immunization Work',
    channel: 'American Academy of Pediatrics',
    duration: '02:52',
    views: '520K views',
    verified: true,
    category: 'Child Health',
    description: 'Pediatric guide explaining how vaccines safely train a child’s immune system to recognize pathogens and protect lifelong health.',
    url: 'https://www.youtube.com/embed/l8fewK2Vxes',
    thumbnail: 'https://i.ytimg.com/vi/l8fewK2Vxes/maxresdefault.jpg',
    saved: false,
    likes: 31000,
    liked: false
  },
  {
    id: 'edu-15',
    title: 'Preventive Healthcare: Updated Cancer Screening Guidelines',
    channel: 'Mayo Clinic',
    duration: '01:42',
    views: '1.1M views',
    verified: true,
    category: 'Preventive Healthcare',
    description: 'Why early preventive screening detects precancerous changes before symptoms appear and improves long-term clinical outcomes.',
    url: 'https://www.youtube.com/embed/qHfKFs-pXmg',
    thumbnail: 'https://i.ytimg.com/vi/qHfKFs-pXmg/maxresdefault.jpg',
    saved: false,
    likes: 68900,
    liked: false
  },
  // Fun Facts About Body
  {
    id: 'fun-1',
    title: 'Human Body 101: Amazing Facts About Your Organ Systems',
    channel: 'National Geographic',
    duration: '05:11',
    views: '5.5M views',
    verified: true,
    category: 'Fun Facts About Body',
    description: 'Explore surprising facts about how trillions of cells, 206 bones, and 11 interconnected body systems work together every second.',
    url: 'https://www.youtube.com/embed/Ae4MadKPJC0',
    thumbnail: 'https://i.ytimg.com/vi/Ae4MadKPJC0/maxresdefault.jpg',
    saved: false,
    likes: 128000,
    liked: false
  },
  {
    id: 'fun-2',
    title: 'How the Heart Actually Pumps 100,000 Beats Every Day',
    channel: 'TED-Ed',
    duration: '04:27',
    views: '4.5M views',
    verified: true,
    category: 'Fun Facts About Body',
    description: 'Discover how four heart chambers and one-way valves tirelessly pump over 7,000 liters of blood daily without stopping.',
    url: 'https://www.youtube.com/embed/ruM4Xxhx32U',
    thumbnail: 'https://i.ytimg.com/vi/ruM4Xxhx32U/maxresdefault.jpg',
    saved: false,
    likes: 112000,
    liked: false
  },
  {
    id: 'fun-3',
    title: 'How Do Lungs Work? 20,000 Daily Breaths Explained',
    channel: 'TED-Ed',
    duration: '03:21',
    views: '3.7M views',
    verified: true,
    category: 'Fun Facts About Body',
    description: 'Fun facts inside the respiratory system: how millions of microscopic alveoli exchange oxygen and carbon dioxide in seconds.',
    url: 'https://www.youtube.com/embed/8NUxvJS-_0k',
    thumbnail: 'https://i.ytimg.com/vi/8NUxvJS-_0k/maxresdefault.jpg',
    saved: false,
    likes: 94000,
    liked: false
  },
  {
    id: 'fun-4',
    title: 'Brain 101: 86 Billion Neurons & Electrical Signals',
    channel: 'National Geographic',
    duration: '03:59',
    views: '3.2M views',
    verified: true,
    category: 'Fun Facts About Body',
    description: 'Uncover fascinating facts about the human brain—how memory, reflexes, emotions, and lightning-fast neural networks operate.',
    url: 'https://www.youtube.com/embed/pRFXSjkpKWA',
    thumbnail: 'https://i.ytimg.com/vi/pRFXSjkpKWA/maxresdefault.jpg',
    saved: false,
    likes: 88500,
    liked: false
  },
  {
    id: 'fun-5',
    title: 'Why Do We Hiccup? Surprising Reflexes of the Human Body',
    channel: 'TED-Ed',
    duration: '04:50',
    views: '3.3M views',
    verified: true,
    category: 'Fun Facts About Body',
    description: 'Find out why sudden diaphragm contractions create hiccups and what ancient evolutionary clues this quirky body reflex reveals.',
    url: 'https://www.youtube.com/embed/-AdQLkUkui8',
    thumbnail: 'https://i.ytimg.com/vi/-AdQLkUkui8/maxresdefault.jpg',
    saved: false,
    likes: 81400,
    liked: false
  },
  {
    id: 'fun-6',
    title: 'Why Do We Yawn? Brain Cooling & Contagious Body Facts',
    channel: 'AsapSCIENCE',
    duration: '02:30',
    views: '4.6M views',
    verified: true,
    category: 'Fun Facts About Body',
    description: 'Learn the fascinating biology behind yawning—how deep breaths cool the brain, boost alertness, and trigger empathy responses.',
    url: 'https://www.youtube.com/embed/I0dQx4SNSwE',
    thumbnail: 'https://i.ytimg.com/vi/I0dQx4SNSwE/maxresdefault.jpg',
    saved: false,
    likes: 97000,
    liked: false
  }
];

// Initial Health Habit Challenge items (always start unearned for new users)
const initialHabits = [
  { id: 'h1', label: 'Hydrate Well', detail: 'Drink at least 2 liters of water today', category: 'Hydration', completed: false, points: 10 },
  { id: 'h2', label: '30-Minute Brisk Walk', detail: 'Active cardiovascular movement outdoors or on treadmill', category: 'Fitness', completed: false, points: 10 },
  { id: 'h3', label: '10-Minute Body Stretch', detail: 'Gentle spinal and leg stretching for joint mobility', category: 'Flexibility', completed: false, points: 10 },
  { id: 'h4', label: 'Fresh Whole Fruit', detail: 'Eat an apple, papaya, or bowl of seasonal berries', category: 'Nutrition', completed: false, points: 10 },
  { id: 'h5', label: 'Sleep on Time', detail: 'Aim for 7 to 8 hours of restorative sleep before 11 PM', category: 'Recovery', completed: false, points: 10 },
  { id: 'h6', label: '5-Minute Breathing Break', detail: 'Deep 4-7-8 diaphragmatic relaxation breathing', category: 'Mental Wellness', completed: false, points: 10 }
];

// Initial Games (catalog metadata only; per-user scores are loaded from SQLite)
const initialGames: Game[] = [
  {
    id: 'balanced-eating',
    title: 'Balanced Eating Challenge',
    description: 'Everyday wellbeing • 5 questions • No timer. Master balanced nutrition groups and healthy plate composition.',
    difficulty: 'easy',
    duration: '5 min',
    category: 'Nutrition',
    plays: 3420,
    highScore: 240
  },
  {
    id: 'medicine-match',
    title: 'Medicine Match',
    description: 'Match essential medical terms, generic names, and dosage guidelines with their clinical applications.',
    difficulty: 'medium',
    duration: '8 min',
    category: 'Medical Knowledge',
    plays: 1542,
    highScore: 180
  },
  {
    id: 'anatomy-puzzle',
    title: 'Anatomy Challenge',
    description: 'Test your understanding of the cardiovascular, respiratory, and musculoskeletal systems.',
    difficulty: 'hard',
    duration: '12 min',
    category: 'Anatomy',
    plays: 1876,
    highScore: 160
  }
];

const initialLessons: LearningLesson[] = [
  { id: '1', title: 'Everyday Wellbeing', category: 'General Health', duration: '20 min', completed: false, score: 0, dateCompleted: '' },
  { id: '2', title: 'Sleep Savvy Basics', category: 'Rest & Recovery', duration: '15 min', completed: false, score: 0, dateCompleted: '' },
  { id: '3', title: 'Movement Knowledge Check', category: 'Physical Activity', duration: '15 min', completed: false, score: 0, dateCompleted: '' },
  { id: '4', title: 'Balanced Eating Basics', category: 'Nutrition', duration: '25 min', completed: false, score: 0, dateCompleted: '' },
  { id: '5', title: 'Heart Health Literacy', category: 'Cardiology', duration: '30 min', completed: false, score: 0, dateCompleted: '' },
];

const initialAchievements: Achievement[] = [
  { id: '1', title: 'First Step', description: 'Complete your first lesson', unlocked: false, dateUnlocked: 'Locked', points: 100, icon: 'footprints' },
  { id: '2', title: 'Curious Mind', description: 'Read two research summaries', unlocked: false, dateUnlocked: 'Locked', points: 250, icon: 'book' },
  { id: '3', title: 'Sleep Savvy', description: 'Finish the sleep basics quiz', unlocked: false, dateUnlocked: 'Locked', points: 200, icon: 'moon' },
  { id: '4', title: 'Nutrition Explorer', description: 'Finish the Balanced Eating challenge to unlock this badge', unlocked: false, dateUnlocked: 'Locked', points: 300, icon: 'apple' },
  { id: '5', title: 'Habit Hero', description: 'Complete all 6 daily health habits in one day', unlocked: false, dateUnlocked: 'Locked', points: 250, icon: 'calendar' },
  { id: '6', title: 'Memory Master', description: 'Clear every pair in Medical Memory Match', unlocked: false, dateUnlocked: 'Locked', points: 300, icon: 'brain' },
  { id: '7', title: 'Perfect Round', description: 'Answer every quiz question correctly in one session', unlocked: false, dateUnlocked: 'Locked', points: 400, icon: 'star' },
  { id: '8', title: 'Arcade Regular', description: 'Play three different health games', unlocked: false, dateUnlocked: 'Locked', points: 200, icon: 'gamepad' },
  { id: '9', title: 'Point Collector', description: 'Reach 1,000 total learning points', unlocked: false, dateUnlocked: 'Locked', points: 500, icon: 'trophy' }
];

// Identifiers that were fabricated for the original demo dataset. They are
// removed from any cached patient list so the interface never presents an
// invented ID as a real ABHA/Aadhaar number.
const SIMULATED_ABHA_NUMBERS = new Set([
  '91-4821-7290-3412',
  '14-5512-9901-2283',
  '14-8832-1094-5521',
  '22-4910-3382-7719',
  '33-7719-8820-1194',
  '44-9901-2283-4412',
  '91-4523-8890-1234'
]);

function scrubSimulatedPatientIdentifiers(patients: Patient[]): Patient[] {
  return patients.map((patient) => {
    const next: Patient = { ...patient };
    delete (next as Patient & { abhaStatus?: string }).abhaStatus;
    if (next.abhaId && SIMULATED_ABHA_NUMBERS.has(next.abhaId)) {
      delete next.abhaId;
      delete next.aadhaar;
      delete next.pan;
    }
    return next;
  });
}

function normalizeAppointmentRow(row: any): Appointment {
  return {
    id: row.id,
    patientId: row.patient_id,
    patientName: row.patient_name || 'Patient',
    doctorId: row.doctor_id,
    doctorName: row.doctor_name || 'Assigned Doctor',
    doctorSpecialty: row.doctor_specialty || row.department || undefined,
    time: formatAppointmentTime12h(row.appointment_time),
    rawTime: row.appointment_time,
    date: row.appointment_date,
    type: row.type,
    reason: row.reason || undefined,
    status: (String(row.status || 'scheduled').toLowerCase().replace(/\s+/g, '-') as AppointmentStatus),
    notes: row.notes || row.reason || '',
    token: row.token || row.queue_token || undefined,
    room: row.room || row.doctor_department || 'Room 02',
    department: row.department || row.type,
    checkedIn: Boolean(row.checked_in),
    queueId: row.queue_id || undefined,
    queueStatus: row.queue_status || undefined,
    triageLevel: (row.triage_level ? String(row.triage_level).toLowerCase() : 'routine') as Appointment['triageLevel'],
    triageSymptoms: row.triage_symptoms || undefined,
    symptomDuration: row.symptom_duration || undefined,
    triageNotes: row.triage_notes || undefined,
    triageUpdatedBy: row.triage_updated_by || undefined,
    triageUpdatedAt: row.triage_updated_at || undefined,
    preferredDepartment: row.preferred_department || undefined,
    rescheduledAt: row.rescheduled_at || undefined,
    rescheduleCount: typeof row.reschedule_count === 'number' ? row.reschedule_count : 0,
  };
}

function normalizeQueueRow(row: any): QueueItem {
  const arrivalStr = row.arrival_time ? String(row.arrival_time) : '';
  const arrivalDisplay = arrivalStr.includes('T') || arrivalStr.includes(' ')
    ? formatAppointmentTime12h(arrivalStr.replace(' ', 'T').slice(11, 16))
    : (arrivalStr || '—');
  return {
    id: row.id,
    token: row.token,
    patientId: row.patient_id,
    patientName: row.patient_name || 'Patient',
    doctorId: row.doctor_id || undefined,
    doctorName: row.doctor_name || undefined,
    room: row.room || 'Room 02',
    arrivalTime: arrivalDisplay,
    rawArrivalTime: row.arrival_time,
    status: (row.status || 'waiting') as QueueItem['status'],
    priority: row.priority === 'urgent' ? 'urgent' : 'normal',
    department: row.department || row.appointment_type || 'General Practice',
    reason: row.appointment_type || row.department || 'Consultation',
    estimatedWait: row.estimated_wait ? `${row.estimated_wait} min` : '15 min',
    appointmentId: row.appointment_id || undefined,
    appointmentStatus: row.appointment_status || undefined,
    appointmentDate: row.appointment_date || undefined,
    appointmentTime: row.appointment_time ? formatAppointmentTime12h(row.appointment_time) : undefined,
    orderIndex: typeof row.queue_order === 'number' ? row.queue_order : undefined,
    callCount: row.call_count || 0,
    lastCalledAt: row.called_time || undefined,
    requeuedAt: row.requeued_at || undefined,
    notes: row.notes || undefined,
  };
}

function normalizePatientRow(row: any): Patient {
  const dob = row.date_of_birth || '';
  let age = 30;
  if (dob) {
    const parsed = Date.parse(dob);
    if (!Number.isNaN(parsed)) {
      const calc = Math.floor((Date.now() - parsed) / (365.25 * 24 * 60 * 60 * 1000));
      if (calc > 0) age = calc;
    }
  }
  return {
    id: row.id,
    name: row.name || 'Patient',
    age,
    gender: row.gender || 'Other',
    phone: row.phone || '',
    email: row.email || '',
    address: row.address || '',
    dateOfBirth: dob,
    medicalHistory: row.medical_history ? [String(row.medical_history)] : [],
    allergies: row.allergies ? [String(row.allergies)] : [],
    registrationDate: row.registration_date || new Date().toISOString().split('T')[0],
    status: 'active',
    insurance: row.abha_id ? 'Ayushman Bharat / ABHA' : (row.insurance_provider || 'Not recorded'),
    primaryPhysician: '',
    abhaId: row.abha_id || undefined,
    abhaVerified: Boolean(row.abha_verified),
    aadhaar: row.aadhaar || undefined,
    pan: row.pan || undefined,
    bloodGroup: row.blood_type || undefined,
    emergencyContact: row.emergency_contact || undefined,
  };
}

function normalizeConsultationRow(row: any): Consultation {
  return {
    id: row.id,
    appointmentId: row.appointment_id || undefined,
    patientId: row.patient_id,
    patientName: row.patient_name || 'Patient',
    doctorId: row.doctor_id,
    doctorName: row.doctor_name || 'Doctor',
    date: row.created_at ? String(row.created_at).slice(0, 10) : new Date().toISOString().split('T')[0],
    status: row.status === 'draft' ? 'draft' : 'completed',
    chiefComplaint: row.chief_complaint || '',
    diagnosis: row.diagnosis || '',
    observations: row.observations || '',
    prescription: row.prescription || '',
    treatmentRecommendations: row.treatment_recommendations || '',
    labOrders: row.lab_orders || '',
    vitals: row.vitals || '',
    notes: row.notes || row.chief_complaint || '',
    followUpDate: row.follow_up_date || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

function normalizeNotificationRow(row: any): ClinicNotification {
  return {
    id: row.id,
    recipientId: row.recipient_id ?? null,
    recipientRole: row.recipient_role ?? null,
    senderId: row.sender_id ?? null,
    senderName: row.sender_name ?? null,
    senderRole: row.sender_role ?? null,
    type: row.type || 'info',
    title: row.title || 'Clinical Update',
    message: row.message || '',
    entityType: row.entity_type ?? null,
    entityId: row.entity_id ?? null,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export function DataProvider({ children }: { children: ReactNode }) {
  // Operational state is sourced from SQLite via backend APIs once authenticated
  const [doctors, setDoctors] = useState<DoctorSummary[]>([]);
  const [careTeam, setCareTeam] = useState<CareTeamMember[]>([]);
  const [notifications, setNotifications] = useState<ClinicNotification[]>([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState<number>(0);
  const [dashboardStats, setDashboardStats] = useState<Record<string, any>>({});
  const [patients, setPatients] = useState<Patient[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [waitingBoard, setWaitingBoard] = useState<QueueItem[]>([]);
  const [queueAuditHistory, setQueueAuditHistory] = useState<Array<{ id: string; queue_id: string; token: string; action: string; previous_status?: string; new_status?: string; notes?: string; created_at: string; staff_name?: string }>>([]);
  const [consultations, setConsultations] = useState<Consultation[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [savedResearch, setSavedResearch] = useState<string[]>([]);

  const [savedVideos, setSavedVideos] = useState<string[]>([]);

  const [subscribedChannels, setSubscribedChannels] = useState<string[]>([]);

  const [userScores, setUserScores] = useState<Record<string, number>>({});

  const [gameHistory, setGameHistory] = useState<GameActivity[]>([]);

  const [gamePlayCounts, setGamePlayCounts] = useState<Record<string, number>>({});

  // Keys of points that have already been paid out for the active user session.
  const [pointsLedger, setPointsLedger] = useState<string[]>([]);

  const [lessons, setLessons] = useState<LearningLesson[]>(() => initialLessons.map(l => ({ ...l })));

  const [achievements, setAchievements] = useState<Achievement[]>(() => initialAchievements.map(a => ({ ...a })));
  const achievementsRef = useRef<Achievement[]>(achievements);
  useEffect(() => {
    achievementsRef.current = achievements;
  }, [achievements]);

  const [achievementQueue, setAchievementQueue] = useState<Array<{ id: number; badge: Achievement }>>([]);
  const activeAchievementEvent = achievementQueue[0] ?? null;
  const dismissAchievementEvent = useCallback(() => {
    setAchievementQueue(prev => prev.slice(1));
  }, []);

  useEffect(() => {
    if (!activeAchievementEvent) return;
    const timer = window.setTimeout(() => {
      setAchievementQueue(prev => (prev[0]?.id === activeAchievementEvent.id ? prev.slice(1) : prev));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [activeAchievementEvent]);

  const [userPoints, setUserPoints] = useState<number>(0);
  const [gamePoints, setGamePoints] = useState<number>(0);
  const [learningPoints, setLearningPoints] = useState<number>(0);
  const userPointsRef = useRef<number>(0);
  const pointsSyncSeqRef = useRef<number>(0);
  useEffect(() => {
    userPointsRef.current = userPoints;
  }, [userPoints]);
  const [activityDates, setActivityDates] = useState<string[]>([]);

  const [userStreak, setUserStreak] = useState<number>(0);

  const [habits, setHabits] = useState<HealthHabit[]>(() => initialHabits.map(h => ({ ...h })));

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('clinicops_sound_enabled_v2');
    return saved !== null ? JSON.parse(saved) : true;
  });

  const [soundVolume, setSoundVolumeState] = useState<number>(() => {
    const saved = localStorage.getItem('clinicops_sound_volume_v2');
    const parsed = saved !== null ? Number(saved) : 0.7;
    return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0.7;
  });

  const [activeClinic, setActiveClinic] = useState<string>(() => {
    const saved = localStorage.getItem('clinicops_active_clinic');
    return saved || 'Willow Family Clinic';
  });

  const [user, setUser] = useState<any>(() => {
    const saved = localStorage.getItem('clinicops_user');
    if (!saved) return null;
    try {
      return JSON.parse(saved);
    } catch (e) {
      return null;
    }
  });

  // A cached user object is never trusted on its own: it is only accepted after
  // the stored JWT has been validated against the backend.
  const [authStatus, setAuthStatus] = useState<AuthStatus>(() =>
    localStorage.getItem('clinicops_token') ? 'loading' : 'anonymous'
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionCheckId, setSessionCheckId] = useState(0);

  const resetEngagementState = useCallback(() => {
    setUserScores({});
    setGameHistory([]);
    setGamePlayCounts({});
    setPointsLedger([]);
    setLessons(initialLessons.map(l => ({ ...l })));
    const freshAchievements = initialAchievements.map(a => ({ ...a }));
    achievementsRef.current = freshAchievements;
    setAchievements(freshAchievements);
    setAchievementQueue([]);
    userPointsRef.current = 0;
    setUserPoints(0);
    setGamePoints(0);
    setLearningPoints(0);
    setActivityDates([]);
    setUserStreak(0);
    setHabits(initialHabits.map(h => ({ ...h })));
  }, []);

  const clearOperationalState = useCallback(() => {
    setDoctors([]);
    setCareTeam([]);
    setNotifications([]);
    setUnreadNotificationCount(0);
    setDashboardStats({});
    setPatients([]);
    setAppointments([]);
    setQueue([]);
    setWaitingBoard([]);
    setQueueAuditHistory([]);
    setConsultations([]);
    setSyncError(null);
    resetEngagementState();
  }, [resetEngagementState]);

  const clearSession = () => {
    localStorage.removeItem('clinicops_token');
    localStorage.removeItem('clinicops_user');
    setUser(null);
    clearOperationalState();
  };

  const applySession = (token: string, nextUser: any) => {
    resetEngagementState();
    localStorage.setItem('clinicops_token', token);
    localStorage.setItem('clinicops_user', JSON.stringify(nextUser));
    setUser(nextUser);
    setAuthError(null);
    setAuthStatus('authenticated');
  };

  useEffect(() => {
    const token = localStorage.getItem('clinicops_token');
    if (!token) {
      setAuthStatus('anonymous');
      return;
    }

    let cancelled = false;
    setAuthStatus('loading');

    apiAuth.me(token).then((response) => {
      if (cancelled) return;

      if (response.success && response.data?.user) {
        localStorage.setItem('clinicops_user', JSON.stringify(response.data.user));
        setUser(response.data.user);
        setAuthStatus('authenticated');
        setAuthError(null);
        return;
      }

      if (response.status === 401 || response.status === 403) {
        clearSession();
        setAuthStatus('anonymous');
        setAuthError(response.error || 'Your session has expired. Please sign in again.');
        return;
      }

      // Backend unreachable or erroring: do not pretend the session is valid.
      setAuthError(response.error || 'Unable to verify your session with the ClinicOps server.');
      setAuthStatus('unreachable');
    });

    return () => {
      cancelled = true;
    };
  }, [sessionCheckId]);

  const signIn = async (
    email: string,
    password: string,
    expectedRole?: 'patient' | 'frontdesk' | 'doctor'
  ): Promise<AuthResult> => {
    const response = await apiAuth.login(email, password, expectedRole);
    if (!response.success || !response.data) {
      return { success: false, error: response.error || 'Unable to sign in. Please try again.', code: response.code };
    }
    if (expectedRole && response.data.user.role !== expectedRole) {
      const roleLabels: Record<string, string> = {
        patient: 'Patient',
        frontdesk: 'Front Desk',
        doctor: 'Doctor',
      };
      const actualLabel = roleLabels[response.data.user.role] || response.data.user.role;
      return {
        success: false,
        code: 'ROLE_MISMATCH',
        error: `This account belongs to the ${actualLabel} module. Please select the ${actualLabel} tab to sign in.`,
      };
    }
    applySession(response.data.token, response.data.user);
    return { success: true, user: response.data.user };
  };

  const requestAbhaLoginOtp = async (input: string | AbhaLoginRequest) => apiAbha.requestLoginOtp(input);

  const signInWithAbha = async (challengeId: string, otp: string): Promise<AuthResult> => {
    const response = await apiAbha.verifyLoginOtp(challengeId, otp);
    if (!response.success || !response.data) {
      return {
        success: false,
        error: response.error || 'ABDM did not confirm this OTP. Please request a new code.',
        code: response.code,
        upstreamCode: response.upstreamCode,
        requestId: response.requestId,
        raw: response.raw,
      };
    }
    applySession(response.data.token, response.data.user);
    return { success: true, user: response.data.user };
  };

  const signUp = async (payload: Parameters<typeof apiAuth.register>[0]): Promise<AuthResult> => {
    const response = await apiAuth.register(payload);
    if (!response.success || !response.data) {
      return { success: false, error: response.error || 'Unable to create the account. Please try again.' };
    }
    applySession(response.data.token, response.data.user);
    return { success: true, user: response.data.user };
  };

  const signOut = () => {
    clearSession();
    setAuthStatus('anonymous');
    setAuthError(null);
  };

  const retrySessionCheck = () => setSessionCheckId((id) => id + 1);

  // Current patient object: always match the authenticated user first and sync
  // authoritative ABHA & demographic fields from the backend user session.
  const matchedPatient = user
    ? patients.find(
      (p) =>
        p.id === user.id ||
        (user.email && p.email && p.email.toLowerCase() === String(user.email).toLowerCase())
    )
    : patients.find((p) => p.id === 'p-yukta') || patients[0];

  const computedAge = (dob: string | null | undefined, fallback: number) => {
    if (!dob) return fallback;
    const parsed = Date.parse(dob);
    if (Number.isNaN(parsed)) return fallback;
    const age = Math.floor((Date.now() - parsed) / (365.25 * 24 * 60 * 60 * 1000));
    return age > 0 ? age : fallback;
  };

  const currentPatient: Patient = user
    ? {
      id: matchedPatient?.id || user.id,
      name: user.name || matchedPatient?.name || 'Patient',
      age: computedAge(user.dateOfBirth, matchedPatient?.age ?? 28),
      gender: user.gender || matchedPatient?.gender || 'Other',
      phone: user.phone || matchedPatient?.phone || '',
      email: user.email || matchedPatient?.email || '',
      address: user.address || matchedPatient?.address || '',
      dateOfBirth: user.dateOfBirth || matchedPatient?.dateOfBirth || '',
      medicalHistory: matchedPatient?.medicalHistory || [],
      allergies: matchedPatient?.allergies || [],
      registrationDate: matchedPatient?.registrationDate || new Date().toISOString().split('T')[0],
      status: 'active',
      insurance:
        user.abhaId || user.abhaAddress
          ? 'Ayushman Bharat / ABHA'
          : matchedPatient?.insurance || 'Not recorded',
      primaryPhysician: matchedPatient?.primaryPhysician || 'Dr. Pratik Sharma',
      abhaId: user.abhaId ?? matchedPatient?.abhaId,
      abhaAddress: user.abhaAddress ?? matchedPatient?.abhaAddress,
      abhaVerified: Boolean(user.abhaVerified),
      aadhaar: user.aadhaar ?? matchedPatient?.aadhaar,
      pan: user.pan ?? matchedPatient?.pan,
      bloodGroup: matchedPatient?.bloodGroup,
      emergencyContact: user.emergencyContact ?? matchedPatient?.emergencyContact,
      preferredLanguage: matchedPatient?.preferredLanguage,
    }
    : matchedPatient || patients[0] || {
      id: '',
      name: 'Patient',
      age: 0,
      gender: 'Other',
      phone: '',
      email: '',
      address: '',
      medicalHistory: [],
      allergies: [],
      registrationDate: '',
      status: 'active',
      insurance: 'Not recorded',
      primaryPhysician: 'Assigned Clinic Physician',
      abhaVerified: false,
    };

  // Active serving token from live queue / anonymized waiting board
  const inProgressQueueItem =
    queue.find(q => q.status === 'called' || q.status === 'in-progress') ||
    waitingBoard.find(q => q.status === 'called' || q.status === 'in-progress');
  const activeToken = inProgressQueueItem ? inProgressQueueItem.token : (waitingBoard[0]?.token || queue[0]?.token || '—');

  // Synchronize all dashboards with live backend state (appointments, queue, doctors, patients, stats)
  const refreshOperationalData = useCallback(async () => {
    const token = localStorage.getItem('clinicops_token');
    if (!token || authStatus !== 'authenticated' || !user) return;

    const normalizedRole = String(user.role || '').toLowerCase().replace(/[\s_-]/g, '');
    const isStaff = normalizedRole.includes('front') || normalizedRole.includes('recept') || normalizedRole.includes('doc');
    const isDoctor = normalizedRole.includes('doc');
    const isPatient = !isStaff;

    setIsSyncing(true);
    try {
      const [docsRes, apptsRes, queueRes, statsRes, notifRes] = await Promise.all([
        apiDoctors.getAll(token),
        apiAppointments.getAll(token),
        apiQueue.getAll(token),
        apiDashboard.getStats(token),
        apiNotifications.getAll(token),
      ]);

      const errors: string[] = [];
      if (docsRes.success && Array.isArray(docsRes.data?.doctors)) {
        setDoctors(
          docsRes.data.doctors.map((d: any) => ({
            ...d,
            consultationHours: d.consultation_hours || '09:00 AM – 06:30 PM IST',
            availableDays: d.available_days || 'Mon – Sat',
            slotDurationMinutes: d.slot_duration_minutes || 15,
            opdSlots: Array.isArray(d.opd_slots) ? d.opd_slots : undefined,
          }))
        );
      } else if (!docsRes.success && docsRes.error) {
        errors.push(docsRes.error);
      }

      if (apptsRes.success && Array.isArray(apptsRes.data?.appointments)) {
        setAppointments(apptsRes.data.appointments.map(normalizeAppointmentRow));
      } else if (!apptsRes.success && apptsRes.error) {
        errors.push(apptsRes.error);
      }

      if (queueRes.success && Array.isArray(queueRes.data?.queue)) {
        setQueue(queueRes.data.queue.map(normalizeQueueRow));
      } else if (!queueRes.success && queueRes.error) {
        errors.push(queueRes.error);
      }

      if (statsRes.success && statsRes.data?.stats) {
        setDashboardStats(statsRes.data.stats);
      }

      if (notifRes.success && Array.isArray(notifRes.data?.notifications)) {
        setNotifications(notifRes.data.notifications.map(normalizeNotificationRow));
        setUnreadNotificationCount(Number(notifRes.data.unreadCount ?? notifRes.data.notifications.filter((n: any) => !n.is_read).length));
      }

      if (isStaff) {
        const [patientsRes, auditRes, teamRes] = await Promise.all([
          apiPatients.getAll(token, '', 200, 0),
          apiQueue.getAuditHistory(token),
          apiDoctors.getCareTeam(token),
        ]);
        if (patientsRes.success && Array.isArray(patientsRes.data?.patients)) {
          setPatients(scrubSimulatedPatientIdentifiers(patientsRes.data.patients.map(normalizePatientRow)));
        }
        if (auditRes.success && Array.isArray(auditRes.data?.history)) {
          setQueueAuditHistory(auditRes.data.history);
        }
        if (teamRes.success && Array.isArray(teamRes.data?.staff)) {
          setCareTeam(teamRes.data.staff.map((m: any) => ({
            id: m.id,
            name: m.name,
            role: m.role,
            specialty: m.specialty ?? null,
            department: m.department ?? null,
            email: m.email,
            phone: m.phone ?? null,
            status: m.status || 'active',
            activeQueueCount: Number(m.active_queue_count || 0),
            todayAppointments: Number(m.today_appointments || 0),
          })));
        }
        if (isDoctor) {
          const consRes = await apiConsultations.getAll(token);
          if (consRes.success && Array.isArray(consRes.data?.consultations)) {
            setConsultations(consRes.data.consultations.map(normalizeConsultationRow));
          }
        } else {
          setConsultations([]);
        }
      } else if (isPatient) {
        const [consRes, boardRes, progRes] = await Promise.all([
          apiConsultations.getByPatient(token, user.id),
          apiQueue.getWaitingBoard(token),
          apiLearning.getProgress(token),
        ]);
        if (consRes.success && Array.isArray(consRes.data?.consultations)) {
          setConsultations(consRes.data.consultations.map(normalizeConsultationRow));
        }
        if (boardRes.success && Array.isArray(boardRes.data?.board)) {
          setWaitingBoard(boardRes.data.board.map(normalizeQueueRow));
        }
        if (progRes.success && progRes.data) {
          const pts = progRes.data.points || {};
          const backendTotal = Number(pts.total_points || 0);
          const backendGame = Number(pts.game_points || 0);
          const backendLearning = Number(pts.learning_points || 0);
          userPointsRef.current = backendTotal;
          setUserPoints(backendTotal);
          setGamePoints(backendGame);
          setLearningPoints(backendLearning);
          setUserStreak(Number(pts.streak_days || 0));
          setActivityDates(Array.isArray(pts.activity_dates) ? pts.activity_dates : []);
          setUserScores(progRes.data.highScores || {});
          setGamePlayCounts(progRes.data.playCounts || {});
          if (Array.isArray(progRes.data.gameScores)) {
            setGameHistory(
              progRes.data.gameScores.map((g: any) => ({
                id: g.id,
                gameId: g.game_id,
                score: Number(g.score || 0),
                completed: Boolean(g.completed),
                date: g.played_at || new Date().toISOString(),
              }))
            );
          }

          const dbLessons = Array.isArray(progRes.data.progress) ? progRes.data.progress : [];
          const mergedLessons = initialLessons.map((base) => {
            const match = dbLessons.find((row: any) => String(row.lesson_id) === String(base.id));
            if (!match) return { ...base, completed: false, score: 0, dateCompleted: '' };
            return {
              ...base,
              completed: Boolean(match.completed),
              score: Number(match.score || 0),
              dateCompleted: match.completed_at ? String(match.completed_at).slice(0, 10) : '',
            };
          });
          for (const row of dbLessons) {
            if (!mergedLessons.some((l) => String(l.id) === String(row.lesson_id))) {
              mergedLessons.push({
                id: String(row.lesson_id),
                title: row.lesson_title || 'Learning Activity',
                category: row.category || 'General',
                duration: '10 min',
                completed: Boolean(row.completed),
                score: Number(row.score || 0),
                dateCompleted: row.completed_at ? String(row.completed_at).slice(0, 10) : '',
              });
            }
          }
          setLessons(mergedLessons);

          const savedAchievements = Array.isArray(pts.achievements) ? pts.achievements : [];
          setAchievements(
            initialAchievements.map((base) => {
              const found = savedAchievements.find((a: any) => a.id === base.id);
              return found
                ? { ...base, unlocked: Boolean(found.unlocked), dateUnlocked: found.dateUnlocked || (found.unlocked ? 'Earned' : 'Locked') }
                : { ...base, unlocked: false, dateUnlocked: 'Locked' };
            })
          );

          const todayStr = new Date().toISOString().slice(0, 10);
          const completedHabitIds: string[] =
            pts.habits && pts.habits.date === todayStr && Array.isArray(pts.habits.completedIds)
              ? pts.habits.completedIds
              : [];
          setHabits(
            initialHabits.map((h) => ({
              ...h,
              completed: completedHabitIds.includes(h.id),
            }))
          );
        }
        setPatients([]);
        setQueueAuditHistory([]);
      }

      setSyncError(errors.length > 0 ? errors[0] : null);
    } catch (err: any) {
      setSyncError(err?.message || 'Unable to synchronize with ClinicOps server.');
    } finally {
      setIsSyncing(false);
    }
  }, [authStatus, user]);

  useEffect(() => {
    if (authStatus === 'authenticated' && user?.id) {
      refreshOperationalData();
      const pollId = window.setInterval(() => {
        if (document.visibilityState !== 'hidden') {
          refreshOperationalData();
        }
      }, 4000);
      const handleFocus = () => {
        refreshOperationalData();
      };
      window.addEventListener('focus', handleFocus);
      return () => {
        window.clearInterval(pollId);
        window.removeEventListener('focus', handleFocus);
      };
    } else if (authStatus === 'anonymous') {
      clearOperationalState();
    }
  }, [authStatus, user?.id, refreshOperationalData, clearOperationalState]);

  // Sound & active clinic preferences remain lightweight local settings
  useEffect(() => { localStorage.setItem('clinicops_sound_volume_v2', soundVolume.toString()); }, [soundVolume]);
  useEffect(() => { localStorage.setItem('clinicops_sound_enabled_v2', JSON.stringify(soundEnabled)); }, [soundEnabled]);
  useEffect(() => { localStorage.setItem('clinicops_active_clinic', activeClinic); }, [activeClinic]);
  useEffect(() => {
    if (user) {
      localStorage.setItem('clinicops_user', JSON.stringify(user));
    } else {
      // The token itself is only cleared by clearSession/signOut so an in-flight
      // session check cannot be invalidated by this effect.
      localStorage.removeItem('clinicops_user');
    }
  }, [user]);

  const getAuthToken = () => localStorage.getItem('clinicops_token') || '';

  // Patient Actions (Backend-verified)
  const addPatient = (newPatient: Patient): Patient => {
    setPatients(prev => [newPatient, ...prev]);
    return newPatient;
  };

  const registerWalkInPatient: DataContextType['registerWalkInPatient'] = async (payload) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in to register patients.' };

    const patientRes = await apiPatients.create(token, {
      name: payload.name,
      phone: payload.phone,
      email: payload.email || undefined,
      date_of_birth: payload.dob || undefined,
      gender: payload.gender || 'Other',
      address: payload.address || undefined,
      emergency_contact: payload.emergencyContact || undefined,
      blood_type: payload.bloodGroup || undefined,
      abha_id: payload.abhaId || undefined,
      aadhaar: payload.aadhaar || undefined,
      pan: payload.pan || undefined,
    });

    if (!patientRes.success || !patientRes.data?.patient) {
      return { success: false, error: patientRes.error || 'Failed to register patient.' };
    }

    const createdPatient = normalizePatientRow(patientRes.data.patient);

    const apptRes = await apiAppointments.create(token, {
      patient_id: createdPatient.id,
      doctor_id: payload.doctorId,
      appointment_date: payload.appointmentDate,
      appointment_time: to24hTime(payload.appointmentTime),
      type: payload.visitType,
      reason: 'Front Desk Registered & Checked-in',
      check_in_immediately: true,
      triage_level: payload.triageLevel,
      triage_symptoms: payload.triageSymptoms,
      symptom_duration: payload.symptomDuration,
      triage_notes: payload.triageNotes,
    });

    if (!apptRes.success || !apptRes.data?.appointment) {
      await refreshOperationalData();
      return {
        success: false,
        error: `Patient record created, but appointment/check-in failed: ${apptRes.error || 'Unknown error'}`,
      };
    }

    await refreshOperationalData();
    const createdAppt = normalizeAppointmentRow(apptRes.data.appointment);
    return {
      success: true,
      token: apptRes.data.token || createdAppt.token,
      data: {
        patient: createdPatient,
        appointment: createdAppt,
        token: apptRes.data.token || createdAppt.token || '',
      },
    };
  };

  const updatePatient = (updatedPatient: Patient) => {
    setPatients(prev => prev.map(p => p.id === updatedPatient.id ? updatedPatient : p));
  };

  const getPatientById = (id: string) => patients.find(p => p.id === id);

  // Appointment Actions (SQLite-backed)
  const addAppointment: DataContextType['addAppointment'] = async (payload) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in to book an appointment.' };

    const res = await apiAppointments.create(token, {
      patient_id: payload.patientId,
      doctor_id: payload.doctorId,
      appointment_date: payload.date,
      appointment_time: to24hTime(payload.time),
      type: payload.type,
      reason: payload.reason,
      notes: payload.notes,
      status: payload.status || 'scheduled',
      triage_level: payload.triageLevel,
      triage_symptoms: payload.triageSymptoms,
      symptom_duration: payload.symptomDuration,
      triage_notes: payload.triageNotes,
      preferred_department: payload.preferredDepartment,
      medical_history: payload.medicalHistory,
    });

    if (!res.success || !res.data?.appointment) {
      return { success: false, error: res.error || 'Failed to book appointment.' };
    }

    await refreshOperationalData();
    const created = normalizeAppointmentRow(res.data.appointment);
    return { success: true, data: created, token: res.data.token || created.token };
  };

  const updateAppointment: DataContextType['updateAppointment'] = async (updatedAppt) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in to update appointments.' };

    const res = await apiAppointments.update(token, updatedAppt.id, {
      status: updatedAppt.status,
      notes: updatedAppt.notes,
      doctor_id: updatedAppt.doctorId,
      type: updatedAppt.type,
      reason: updatedAppt.reason,
      room: updatedAppt.room,
      department: updatedAppt.department,
    });

    if (!res.success || !res.data?.appointment) {
      return { success: false, error: res.error || 'Failed to update appointment.' };
    }

    await refreshOperationalData();
    return { success: true, data: normalizeAppointmentRow(res.data.appointment) };
  };

  const rescheduleAppointment: DataContextType['rescheduleAppointment'] = async (appointmentId, newDate, newTime, notes) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in to reschedule.' };

    const res = await apiAppointments.reschedule(token, appointmentId, {
      appointment_date: newDate,
      appointment_time: to24hTime(newTime),
      notes,
    });

    if (!res.success || !res.data?.appointment) {
      return { success: false, error: res.error || 'Failed to reschedule appointment.' };
    }

    await refreshOperationalData();
    return { success: true, data: normalizeAppointmentRow(res.data.appointment) };
  };

  const updateAppointmentTriage: DataContextType['updateAppointmentTriage'] = async (appointmentId, payload) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in to update triage.' };

    const res = await apiAppointments.updateTriage(token, appointmentId, {
      triage_level: payload.triageLevel,
      triage_symptoms: payload.triageSymptoms,
      symptom_duration: payload.symptomDuration,
      triage_notes: payload.triageNotes,
      preferred_department: payload.preferredDepartment,
    });

    if (!res.success || !res.data?.appointment) {
      return { success: false, error: res.error || 'Failed to update triage assessment.' };
    }

    await refreshOperationalData();
    return { success: true, data: normalizeAppointmentRow(res.data.appointment) };
  };

  const getDoctorAvailability: DataContextType['getDoctorAvailability'] = async (doctorId, date, excludeAppointmentId) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in to check slot availability.' };
    const res = await apiDoctors.getAvailability(token, doctorId, date, excludeAppointmentId);
    if (!res.success || !res.data) {
      return { success: false, error: res.error || 'Could not load slot availability.' };
    }
    return { success: true, data: res.data };
  };

  const cancelAppointment: DataContextType['cancelAppointment'] = async (appointmentId, reason = 'Cancelled by user') => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in to cancel.' };

    const res = await apiAppointments.cancel(token, appointmentId, reason);
    if (!res.success) {
      return { success: false, error: res.error || 'Failed to cancel appointment.' };
    }

    await refreshOperationalData();
    return { success: true };
  };

  const getAppointmentsByPatient = (patientId: string) =>
    appointments.filter(a => a.patientId === patientId);

  // Queue Actions (SQLite-backed)
  const addToQueue = (item: QueueItem) => {
    setQueue(prev => [...prev, item]);
  };

  const updateQueueItem: DataContextType['updateQueueItem'] = async (id, status, notes) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiQueue.updateStatus(token, id, status, notes);
    if (!res.success || !res.data?.queueItem) {
      return { success: false, error: res.error || 'Failed to update queue status.' };
    }

    await refreshOperationalData();
    return { success: true, data: normalizeQueueRow(res.data.queueItem) };
  };

  const updateQueuePriority: DataContextType['updateQueuePriority'] = async (id, priority) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiQueue.updatePriority(token, id, priority);
    if (!res.success || !res.data?.queueItem) {
      return { success: false, error: res.error || 'Failed to update queue priority.' };
    }

    await refreshOperationalData();
    return { success: true, data: normalizeQueueRow(res.data.queueItem) };
  };

  const getNextInQueue = () => queue.find(q => q.status === 'waiting');

  const checkInPatient: DataContextType['checkInPatient'] = async (
    patientId,
    doctorIdOrName,
    department = 'General Practice',
    _reason = 'Consultation',
    appointmentId,
    priority = 'normal'
  ) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    let resolvedDoctorId: string | undefined = undefined;
    if (doctorIdOrName) {
      const match = doctors.find(d => d.id === doctorIdOrName || d.name === doctorIdOrName);
      resolvedDoctorId = match ? match.id : (doctorIdOrName.startsWith('u-') || doctorIdOrName.length > 20 ? doctorIdOrName : undefined);
    }

    const res = await apiQueue.checkIn(token, {
      patient_id: patientId,
      doctor_id: resolvedDoctorId,
      appointment_id: appointmentId,
      department,
      priority,
    });

    if (!res.success || !res.data?.queueItem) {
      return { success: false, error: res.error || 'Failed to check in patient.' };
    }

    await refreshOperationalData();
    const item = normalizeQueueRow(res.data.queueItem);
    return { success: true, data: item, token: res.data.token || item.token };
  };

  const callNextPatient: DataContextType['callNextPatient'] = async (doctorId, language = 'en') => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiQueue.callNext(token, doctorId);
    if (!res.success || !res.data?.patient) {
      return { success: false, error: res.error || 'No patients waiting in queue.' };
    }

    const calledItem = normalizeQueueRow(res.data.patient);

    if (soundEnabled) {
      announcePatientCalling({
        token: calledItem.token,
        patientName: calledItem.patientName,
        room: calledItem.room || 'Room 02',
        doctorName: calledItem.doctorName,
        language,
      });
    }

    await refreshOperationalData();
    return { success: true, data: calledItem, token: calledItem.token };
  };

  const callPatientById: DataContextType['callPatientById'] = async (queueId, language = 'en') => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiQueue.updateStatus(token, queueId, 'called', 'Called for consultation');
    if (!res.success || !res.data?.queueItem) {
      return { success: false, error: res.error || 'Failed to call patient.' };
    }

    const calledItem = normalizeQueueRow(res.data.queueItem);
    if (soundEnabled) {
      announcePatientCalling({
        token: calledItem.token,
        patientName: calledItem.patientName,
        room: calledItem.room || 'Room 02',
        doctorName: calledItem.doctorName,
        language,
      });
    }

    await refreshOperationalData();
    return { success: true, data: calledItem, token: calledItem.token };
  };

  const requeuePatient: DataContextType['requeuePatient'] = async (queueId, note) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiQueue.requeue(token, queueId, note);
    if (!res.success || !res.data?.queueItem) {
      return { success: false, error: res.error || 'Failed to requeue patient.' };
    }

    await refreshOperationalData();
    return { success: true, data: normalizeQueueRow(res.data.queueItem) };
  };

  const callAgainPatient: DataContextType['callAgainPatient'] = async (queueId, language = 'en') => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiQueue.callAgain(token, queueId);
    if (!res.success || !res.data?.patient) {
      return { success: false, error: res.error || 'Failed to repeat call announcement.' };
    }

    const item = normalizeQueueRow(res.data.patient);
    if (soundEnabled) {
      announcePatientCalling({
        token: item.token,
        patientName: item.patientName,
        room: item.room || 'Room 02',
        doctorName: item.doctorName,
        language,
      });
    }

    await refreshOperationalData();
    return { success: true, data: item, token: item.token };
  };

  const returnToWaiting: DataContextType['returnToWaiting'] = async (queueId, note) => {
    return requeuePatient(queueId, note || 'Patient called but did not arrive - returned to waiting');
  };

  const moveQueuePosition: DataContextType['moveQueuePosition'] = async (queueId, direction) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiQueue.move(token, queueId, direction);
    if (!res.success) {
      return { success: false, error: res.error || 'Failed to move queue position.' };
    }

    await refreshOperationalData();
    return { success: true };
  };

  const reactivateAppointment: DataContextType['reactivateAppointment'] = async (appointmentId) => {
    const apt = appointments.find(a => a.id === appointmentId);
    if (!apt) return { success: false, error: 'Appointment not found.' };

    const existingQ = queue.find(q => q.appointmentId === appointmentId);
    if (existingQ) {
      return requeuePatient(existingQ.id, 'Appointment reactivated and requeued');
    }
    return checkInPatient(apt.patientId, apt.doctorId, apt.type, apt.notes, apt.id);
  };

  const startConsultation: DataContextType['startConsultation'] = async (queueId) => {
    return updateQueueItem(queueId, 'in-progress', 'Consultation started by doctor');
  };

  const completeConsultation: DataContextType['completeConsultation'] = async (queueId, consultationData) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const queueItem = queue.find(q => q.id === queueId);
    const patientId = consultationData?.patientId || queueItem?.patientId;
    const appointmentId = consultationData?.appointmentId || queueItem?.appointmentId;

    if (!patientId) {
      return { success: false, error: 'No active patient selected for consultation.' };
    }

    const res = await apiConsultations.create(token, {
      patient_id: patientId,
      appointment_id: appointmentId,
      queue_id: queueId || undefined,
      status: 'completed',
      chief_complaint: consultationData?.chiefComplaint || consultationData?.notes || '',
      diagnosis: consultationData?.diagnosis || '',
      observations: consultationData?.observations || '',
      prescription: consultationData?.prescription || '',
      treatment_recommendations: consultationData?.treatmentRecommendations || '',
      lab_orders: consultationData?.labOrders || '',
      vitals: consultationData?.vitals || '',
      notes: consultationData?.notes || '',
      follow_up_date: consultationData?.followUpDate || undefined,
    });

    if (!res.success || !res.data?.consultationId) {
      return { success: false, error: res.error || 'Failed to save consultation.' };
    }

    await refreshOperationalData();
    return { success: true, data: { consultationId: res.data.consultationId } };
  };

  const saveDraftConsultation: DataContextType['saveDraftConsultation'] = async (queueId, consultationData) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const queueItem = queueId ? queue.find(q => q.id === queueId) : undefined;
    const patientId = consultationData?.patientId || queueItem?.patientId;
    const appointmentId = consultationData?.appointmentId || queueItem?.appointmentId;

    if (!patientId) {
      return { success: false, error: 'Select a patient before saving consultation notes.' };
    }

    const res = await apiConsultations.create(token, {
      patient_id: patientId,
      appointment_id: appointmentId,
      queue_id: queueId || undefined,
      status: 'draft',
      chief_complaint: consultationData?.chiefComplaint || '',
      diagnosis: consultationData?.diagnosis || '',
      observations: consultationData?.observations || '',
      prescription: consultationData?.prescription || '',
      treatment_recommendations: consultationData?.treatmentRecommendations || '',
      lab_orders: consultationData?.labOrders || '',
      vitals: consultationData?.vitals || '',
      notes: consultationData?.notes || '',
      follow_up_date: consultationData?.followUpDate || undefined,
    });

    if (!res.success || !res.data?.consultationId) {
      return { success: false, error: res.error || 'Failed to save draft consultation.' };
    }

    await refreshOperationalData();
    return {
      success: true,
      data: {
        consultationId: res.data.consultationId,
        consultation: res.data.consultation ? normalizeConsultationRow(res.data.consultation) : undefined,
      },
    };
  };

  const updateConsultationRecord: DataContextType['updateConsultationRecord'] = async (consultationId, data) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };

    const res = await apiConsultations.update(token, consultationId, {
      status: data.status,
      chief_complaint: data.chiefComplaint,
      diagnosis: data.diagnosis,
      observations: data.observations,
      prescription: data.prescription,
      treatment_recommendations: data.treatmentRecommendations,
      lab_orders: data.labOrders,
      vitals: data.vitals,
      notes: data.notes,
      follow_up_date: data.followUpDate,
      addendum_note: data.addendumNote,
    });

    if (!res.success || !res.data?.consultation) {
      return { success: false, error: res.error || 'Failed to update consultation record.' };
    }

    await refreshOperationalData();
    return { success: true, data: normalizeConsultationRow(res.data.consultation) };
  };

  const markNotificationRead: DataContextType['markNotificationRead'] = async (id) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };
    const res = await apiNotifications.markRead(token, id);
    if (!res.success) return { success: false, error: res.error || 'Failed to update notification.' };
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, isRead: true } : n)));
    setUnreadNotificationCount(prev => Math.max(0, prev - 1));
    return { success: true };
  };

  const markAllNotificationsRead: DataContextType['markAllNotificationsRead'] = async () => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };
    const res = await apiNotifications.markAllRead(token);
    if (!res.success) return { success: false, error: res.error || 'Failed to clear unread notifications.' };
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    setUnreadNotificationCount(0);
    return { success: true };
  };

  const sendIntercomMessage: DataContextType['sendIntercomMessage'] = async (payload) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };
    const res = await apiNotifications.sendMessage(token, {
      recipient_role: payload.recipientRole,
      recipient_id: payload.recipientId,
      title: payload.title,
      message: payload.message,
    });
    if (!res.success) return { success: false, error: res.error || 'Failed to dispatch message.' };
    await refreshOperationalData();
    return { success: true };
  };

  const updateUserProfile: DataContextType['updateUserProfile'] = async (payload) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };
    const res = await apiAuth.updateProfile(token, payload);
    if (!res.success || !res.data?.user) {
      return { success: false, error: res.error || 'Failed to update profile.' };
    }
    localStorage.setItem('clinicops_user', JSON.stringify(res.data.user));
    setUser(res.data.user);
    await refreshOperationalData();
    return { success: true };
  };

  const fetchPatientConsultations: DataContextType['fetchPatientConsultations'] = async (patientId) => {
    const token = getAuthToken();
    if (!token) return { success: false, error: 'Please sign in.' };
    const res = await apiConsultations.getByPatient(token, patientId);
    if (!res.success || !Array.isArray(res.data?.consultations)) {
      return { success: false, error: res.error || 'Unable to load patient medical history.' };
    }
    return { success: true, data: res.data.consultations.map(normalizeConsultationRow) };
  };

  const addConsultation = (consultation: Consultation) => {
    setConsultations(prev => [consultation, ...prev]);
  };

  // Research Actions
  const toggleSaveResearch = (id: string) => {
    setSavedResearch(prev =>
      prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]
    );
  };

  const getSavedArticles = () =>
    initialResearch.filter(article => savedResearch.includes(article.id));

  // Video Actions
  const toggleSaveVideo = (id: string) => {
    setSavedVideos(prev =>
      prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]
    );
  };

  const toggleLikeVideo = (id: string) => {
    // Toggle liked state locally
  };

  const subscribeToChannel = (channel: string) => {
    if (!subscribedChannels.includes(channel)) {
      setSubscribedChannels(prev => [...prev, channel]);
    }
  };

  // Game & Learning Actions (authoritative per-user state persisted to SQLite)
  const todayKey = () => new Date().toISOString().slice(0, 10);

  const ledgerStorageKey = () =>
    user?.id ? `clinicops_points_ledger_${user.id}` : 'clinicops_points_ledger_anon';

  const markDailyActivity = () => {
    const today = todayKey();
    setActivityDates(prev => (prev.includes(today) ? prev : [...prev, today].slice(-60)));
    setUserStreak(prev => (activityDates.includes(today) ? prev : Math.max(1, prev || 1)));
    return true;
  };

  const readLedger = (): string[] => {
    try {
      const raw = localStorage.getItem(ledgerStorageKey());
      return raw ? JSON.parse(raw) : pointsLedger;
    } catch {
      return pointsLedger;
    }
  };

  const awardPoints = (amount: number, options: AwardOptions = {}): number => {
    const points = Math.max(0, Math.round(amount));
    if (points === 0) return 0;

    if (options.uniqueKey) {
      const ledger = readLedger();
      if (ledger.includes(options.uniqueKey)) return 0;
      const updated = [...ledger, options.uniqueKey].slice(-1000);
      localStorage.setItem(ledgerStorageKey(), JSON.stringify(updated));
      setPointsLedger(updated);
    }

    if (options.gameId) {
      setGamePoints(prev => prev + points);
    } else {
      setLearningPoints(prev => prev + points);
    }
    const nextTotal = userPointsRef.current + points;
    userPointsRef.current = nextTotal;
    setUserPoints(nextTotal);
    markDailyActivity();

    if (nextTotal >= 1000) {
      const pointCollector = achievementsRef.current.find(a => a.id === '9');
      if (pointCollector && !pointCollector.unlocked) {
        unlockAchievement('9');
      }
    }
    return points;
  };

  const retractPoints = (amount: number, uniqueKey: string): number => {
    const points = Math.max(0, Math.round(amount));
    const ledger = readLedger();
    if (!ledger.includes(uniqueKey)) return 0;

    const nextLedger = ledger.filter(k => k !== uniqueKey);
    localStorage.setItem(ledgerStorageKey(), JSON.stringify(nextLedger));
    setPointsLedger(nextLedger);
    setLearningPoints(prev => Math.max(0, prev - points));
    const nextTotal = Math.max(0, userPointsRef.current - points);
    userPointsRef.current = nextTotal;
    setUserPoints(nextTotal);
    return points;
  };

  const unlockAchievement = (achievementId: string): boolean => {
    const currentList = achievementsRef.current;
    const target = currentList.find(a => a.id === achievementId);
    if (!target || target.unlocked) return false;

    const label = `Earned ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`;
    const unlockedBadge: Achievement = { ...target, unlocked: true, dateUnlocked: label };
    const updated = currentList.map(a =>
      a.id === achievementId && !a.unlocked ? unlockedBadge : a
    );
    achievementsRef.current = updated;
    setAchievements(updated);

    const badgeAwarded =
      target.points > 0
        ? awardPoints(target.points, {
          uniqueKey: `achievement:${achievementId}`,
          reason: `Badge unlocked: ${target.title}`,
        })
        : 0;

    setAchievementQueue(prev => [
      ...prev,
      { id: Date.now() + Math.random(), badge: unlockedBadge },
    ]);
    playGameSound('achievement', soundEnabled, soundVolume);

    const token = getAuthToken();
    if (token) {
      const seq = ++pointsSyncSeqRef.current;
      void apiLearning.syncEngagement(token, {
        learning_points_delta: badgeAwarded,
        mark_activity: true,
        achievements: updated.map(a => ({ id: a.id, unlocked: a.unlocked, dateUnlocked: a.dateUnlocked })),
      }).then((res) => {
        if (res.success && res.data && seq === pointsSyncSeqRef.current) {
          userPointsRef.current = res.data.totalPoints;
          setUserPoints(res.data.totalPoints);
          setGamePoints(res.data.gamePoints);
          setLearningPoints(res.data.learningPoints);
          setUserStreak(res.data.streakDays);
        }
      });
    }
    return true;
  };

  const recordGameResult = (
    gameId: string,
    score: number,
    options: GameResultOptions = {}
  ): GameResult => {
    const roundedScore = Math.max(0, Math.round(score));
    const previousBest = userScores[gameId] || 0;
    const bestScore = Math.max(previousBest, roundedScore);
    const isNewBest = roundedScore > previousBest;

    setUserScores(prev => ({
      ...prev,
      [gameId]: Math.max(prev[gameId] || 0, roundedScore)
    }));

    setGamePlayCounts(prev => ({ ...prev, [gameId]: (prev[gameId] || 0) + 1 }));

    setGameHistory(prev => [
      {
        id: `g-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        gameId,
        score: roundedScore,
        completed: Boolean(options.completed),
        date: new Date().toISOString()
      },
      ...prev
    ].slice(0, 80));

    let awarded = 0;
    if (options.completed && options.bonusPoints && options.bonusPoints > 0) {
      awarded = awardPoints(options.bonusPoints, {
        uniqueKey: options.bonusKey,
        gameId,
        reason: 'Game completion'
      });
    } else if (options.completed) {
      markDailyActivity();
    }

    const token = getAuthToken();
    if (token && options.completed) {
      const seq = ++pointsSyncSeqRef.current;
      void apiGames.saveScore(token, {
        game_id: gameId,
        score: roundedScore,
        completed: true,
        points_earned: awarded,
      }).then((res) => {
        if (res.success && res.data && seq === pointsSyncSeqRef.current) {
          if (typeof res.data.totalPoints === 'number') {
            userPointsRef.current = res.data.totalPoints;
            setUserPoints(res.data.totalPoints);
          }
          if (typeof res.data.gamePoints === 'number') setGamePoints(res.data.gamePoints);
          if (typeof res.data.learningPoints === 'number') setLearningPoints(res.data.learningPoints);
          if (typeof res.data.streakDays === 'number') setUserStreak(res.data.streakDays);
        }
      });
    }

    return { awarded, bestScore, isNewBest };
  };

  // Kept for backwards compatibility.
  const saveGameScore = (gameId: string, score: number) => {
    recordGameResult(gameId, score, { completed: true });
  };

  const startLesson = (_lessonId: string) => {
    // Tracked upon real completion
  };

  const completeLesson = (lessonId: string, score: number) => {
    const existing = lessons.find(l => l.id === lessonId);
    const alreadyDone = Boolean(existing?.completed);
    const roundedScore = Math.max(0, Math.round(score));
    const pointsEarned = alreadyDone ? 0 : Math.max(10, Math.floor(roundedScore / 5));
    const lessonTitle = existing?.title || (lessonId === 'zip-challenge' ? 'Daily Medical Vocabulary Challenge' : 'Health Learning Activity');
    const category = existing?.category || 'General';
    const todayStr = todayKey();

    setLessons(prev => {
      if (existing) {
        return prev.map(l =>
          l.id === lessonId
            ? { ...l, completed: true, score: Math.max(l.score || 0, roundedScore), dateCompleted: todayStr }
            : l
        );
      }
      return [...prev, { id: lessonId, title: lessonTitle, category, duration: '10 min', completed: true, score: roundedScore, dateCompleted: todayStr }];
    });

    if (pointsEarned > 0) {
      setLearningPoints(prev => prev + pointsEarned);
      const nextTotal = userPointsRef.current + pointsEarned;
      userPointsRef.current = nextTotal;
      setUserPoints(nextTotal);
      markDailyActivity();
      if (nextTotal >= 1000) {
        const pointCollector = achievementsRef.current.find(a => a.id === '9');
        if (pointCollector && !pointCollector.unlocked) {
          unlockAchievement('9');
        }
      }
    }
    unlockAchievement('1');
    if (lessonId === '2') {
      unlockAchievement('3');
    }

    const token = getAuthToken();
    if (token) {
      const seq = ++pointsSyncSeqRef.current;
      void apiLearning.completeLesson(token, {
        lesson_id: lessonId,
        lesson_title: lessonTitle,
        category,
        score: roundedScore,
        points_earned: pointsEarned,
      }).then((res) => {
        if (res.success && res.data && seq === pointsSyncSeqRef.current) {
          if (typeof res.data.totalPoints === 'number') {
            userPointsRef.current = res.data.totalPoints;
            setUserPoints(res.data.totalPoints);
          }
          if (typeof res.data.gamePoints === 'number') setGamePoints(res.data.gamePoints);
          if (typeof res.data.learningPoints === 'number') setLearningPoints(res.data.learningPoints);
          if (typeof res.data.streakDays === 'number') setUserStreak(res.data.streakDays);
        }
      });
    }
  };

  const recordResearchRead = (articleId: string) => {
    const key = `clinicops_read_summaries_${user?.id || 'guest'}`;
    let readIds: string[] = [];
    try {
      const raw = localStorage.getItem(key);
      readIds = raw ? JSON.parse(raw) : [];
    } catch { }
    const next = readIds.includes(articleId) ? readIds : [...readIds, articleId];
    if (next.length !== readIds.length) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch { }
    }

    const awarded = awardPoints(25, {
      uniqueKey: `research-read:${articleId}`,
      reason: 'Read research summary',
    });

    const token = getAuthToken();
    if (token && awarded > 0) {
      const seq = ++pointsSyncSeqRef.current;
      void apiLearning.syncEngagement(token, {
        learning_points_delta: awarded,
        mark_activity: true,
      }).then((res) => {
        if (res.success && res.data && seq === pointsSyncSeqRef.current) {
          userPointsRef.current = res.data.totalPoints;
          setUserPoints(res.data.totalPoints);
          setGamePoints(res.data.gamePoints);
          setLearningPoints(res.data.learningPoints);
          setUserStreak(res.data.streakDays);
        }
      });
    }

    if (next.length >= 2) {
      unlockAchievement('2');
    }

    return { awarded, totalRead: next.length };
  };

  const toggleHabit = (habitId: string) => {
    const habit = habits.find(h => h.id === habitId);
    if (!habit) return { completed: false, pointsEarned: 0 };

    const willComplete = !habit.completed;
    const ledgerKey = `habit:${habitId}:${todayKey()}`;

    const nextHabits = habits.map((h: HealthHabit) =>
      h.id === habitId ? { ...h, completed: willComplete } : h
    );
    setHabits(nextHabits);

    const token = getAuthToken();
    const completedIds = nextHabits.filter(h => h.completed).map(h => h.id);

    if (willComplete) {
      const earned = awardPoints(habit.points, { uniqueKey: ledgerKey, reason: habit.label });
      if (token) {
        const seq = ++pointsSyncSeqRef.current;
        void apiLearning.syncEngagement(token, {
          learning_points_delta: earned,
          habits: { date: todayKey(), completedIds },
          mark_activity: earned > 0,
        }).then((res) => {
          if (res.success && res.data && seq === pointsSyncSeqRef.current) {
            userPointsRef.current = res.data.totalPoints;
            setUserPoints(res.data.totalPoints);
            setGamePoints(res.data.gamePoints);
            setLearningPoints(res.data.learningPoints);
            setUserStreak(res.data.streakDays);
          }
        });
      }
      return { completed: true, pointsEarned: earned };
    }

    const retracted = retractPoints(habit.points, ledgerKey);
    if (token) {
      const seq = ++pointsSyncSeqRef.current;
      void apiLearning.syncEngagement(token, {
        learning_points_delta: -retracted,
        habits: { date: todayKey(), completedIds },
      }).then((res) => {
        if (res.success && res.data && seq === pointsSyncSeqRef.current) {
          userPointsRef.current = res.data.totalPoints;
          setUserPoints(res.data.totalPoints);
          setGamePoints(res.data.gamePoints);
          setLearningPoints(res.data.learningPoints);
          setUserStreak(res.data.streakDays);
        }
      });
    }
    return { completed: false, pointsEarned: -retracted };
  };

  const toggleSound = () => {
    setSoundEnabled(prev => !prev);
  };

  const setSoundVolume = (volume: number) => {
    setSoundVolumeState(Math.min(1, Math.max(0, volume)));
  };

  // Habits are daily: clear completions when a new calendar day starts.
  useEffect(() => {
    const today = todayKey();
    const storedDay = localStorage.getItem('clinicops_habits_day_v2');
    if (storedDay && storedDay !== today) {
      setHabits(prev => prev.map(h => ({ ...h, completed: false })));
    }
    localStorage.setItem('clinicops_habits_day_v2', today);
  }, []);

  const value: DataContextType = {
    doctors,
    careTeam,
    notifications,
    unreadNotificationCount,
    dashboardStats,
    waitingBoard,
    isSyncing,
    syncError,
    refreshOperationalData,
    markNotificationRead,
    markAllNotificationsRead,
    sendIntercomMessage,
    updateUserProfile,

    patients,
    addPatient,
    registerWalkInPatient,
    updatePatient,
    getPatientById,
    currentPatient,

    appointments,
    addAppointment,
    updateAppointment,
    rescheduleAppointment,
    updateAppointmentTriage,
    getDoctorAvailability,
    cancelAppointment,
    getAppointmentsByPatient,

    queue,
    addToQueue,
    updateQueueItem,
    updateQueuePriority,
    requeuePatient,
    callAgainPatient,
    returnToWaiting,
    moveQueuePosition,
    reactivateAppointment,
    queueAuditHistory,
    getNextInQueue,
    checkInPatient,
    callNextPatient,
    callPatientById,
    startConsultation,
    completeConsultation,
    activeToken,

    consultations,
    fetchPatientConsultations,
    saveDraftConsultation,
    updateConsultationRecord,
    addConsultation,

    researchArticles: initialResearch,
    savedResearch,
    toggleSaveResearch,
    getSavedArticles,

    videos: initialVideos.map(v => ({
      ...v,
      saved: savedVideos.includes(v.id),
      liked: subscribedChannels.includes(v.channel)
    })),
    toggleSaveVideo,
    toggleLikeVideo,
    subscribeToChannel,
    subscribedChannels,

    games: initialGames,
    userScores,
    saveGameScore,
    gameHistory,
    gamePlayCounts,
    recordGameResult,
    awardPoints,
    retractPoints,
    habits,
    toggleHabit,

    lessons,
    achievements,
    userPoints,
    gamePoints,
    learningPoints,
    activityDates,
    userStreak,
    startLesson,
    completeLesson,
    unlockAchievement,
    recordResearchRead,
    activeAchievementEvent,
    dismissAchievementEvent,

    soundEnabled,
    toggleSound,
    soundVolume,
    setSoundVolume,
    activeClinic,
    setActiveClinic,

    user,
    setUser,
    authStatus,
    authError,
    signIn,
    requestAbhaLoginOtp,
    signInWithAbha,
    signUp,
    signOut,
    retrySessionCheck,
  };

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error('useData must be used within a DataProvider');
  }
  return context;
}

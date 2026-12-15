import React, { useState, useEffect, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  UserIcon,
  ClockIcon,
  CalendarIcon,
  DocumentTextIcon,
  CheckIcon,
  XMarkIcon,
  ChatBubbleLeftRightIcon,
  ClipboardDocumentCheckIcon,
  CheckCircleIcon,
  MagnifyingGlassIcon,
  ExclamationTriangleIcon,
  PencilSquareIcon,
  LockClosedIcon,
  FunnelIcon,
  ShieldCheckIcon,
  BellIcon,
  ArrowLeftIcon,
  IdentificationIcon,
  SunIcon,
  MoonIcon,
  UserGroupIcon,
  ChevronRightIcon
} from '@heroicons/react/24/outline'
import { motion, AnimatePresence } from 'framer-motion'
import { useData, formatAppointmentStatusLabel, Consultation } from '../context/DataContext'
import { getTriageBadgeMeta, TriageLevel } from '../utils/triage'
import DoctorAppointmentCalendar from '../components/doctor/DoctorAppointmentCalendar'
import drPratikSharmaImg from '../assets/dr-pratik-sharma.jpg'

export type DoctorGreetingPeriod = 'morning' | 'afternoon' | 'evening' | 'night'

/**
 * Computes clinic time greeting and formatted date strictly in Asia/Kolkata (IST).
 * - 05:00 - 11:59: Good morning
 * - 12:00 - 16:59: Good afternoon
 * - 17:00 - 20:59: Good evening
 * - 21:00 - 04:59: Good night
 */
export function getDoctorGreetingInfo(now: Date = new Date()): {
  greeting: 'Good morning' | 'Good afternoon' | 'Good evening' | 'Good night'
  period: DoctorGreetingPeriod
  istDateLabel: string
} {
  let istHour = now.getHours()
  let istDateLabel = ''
  try {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(now)
    const parsedHour = Number(hourStr)
    if (!Number.isNaN(parsedHour)) {
      istHour = parsedHour % 24
    }
    istDateLabel = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(now)
  } catch {
    istDateLabel = now.toDateString()
  }

  if (istHour >= 5 && istHour < 12) {
    return { greeting: 'Good morning', period: 'morning', istDateLabel }
  }
  if (istHour >= 12 && istHour < 17) {
    return { greeting: 'Good afternoon', period: 'afternoon', istDateLabel }
  }
  if (istHour >= 17 && istHour < 21) {
    return { greeting: 'Good evening', period: 'evening', istDateLabel }
  }
  return { greeting: 'Good night', period: 'night', istDateLabel }
}

export type DoctorWorkspaceSection =
  | 'overview'
  | 'schedule'
  | 'patients'
  | 'consultation'
  | 'history'
  | 'notes'
  | 'completed'
  | 'profile'

function resolveDoctorSection(
  pageProp: DoctorWorkspaceSection | undefined,
  pathname: string,
  search: string
): DoctorWorkspaceSection {
  if (pageProp) return pageProp
  if (pathname === '/doctor/schedule') return 'schedule'
  if (pathname === '/doctor/patients') return 'patients'
  if (pathname === '/doctor/consultation') return 'consultation'
  if (pathname === '/doctor/medical-history') return 'history'
  if (pathname === '/doctor/consultation-notes') return 'notes'
  if (pathname === '/doctor/completed-consultations') return 'completed'
  if (pathname === '/doctor/profile') return 'profile'

  const params = new URLSearchParams(search)
  const tabParam = params.get('tab')
  const actionParam = params.get('action')
  const viewParam = params.get('view')

  if (viewParam === 'patients' || tabParam === 'patients') return 'patients'
  if (viewParam === 'schedule' || tabParam === 'morning' || tabParam === 'afternoon') return 'schedule'
  if (tabParam === 'completed') return 'completed'
  if (actionParam === 'consult' || actionParam === 'followup') return 'consultation'
  if (actionParam === 'history') return 'history'
  if (actionParam === 'notes') return 'notes'
  return 'overview'
}

interface ConsultFormState {
  consultationId?: string
  patientId: string
  patientName: string
  appointmentId?: string
  queueId?: string
  token?: string
  room?: string
  chiefComplaint: string
  vitals: { bp: string; pulse: string; spo2: string; temp: string }
  observations: string
  diagnosis: string
  prescription: string
  treatmentRecommendations: string
  labOrders: string
  notes: string
  followUp: string
}

const emptyConsultForm = (): ConsultFormState => ({
  consultationId: undefined,
  patientId: '',
  patientName: '',
  appointmentId: undefined,
  queueId: undefined,
  token: undefined,
  room: undefined,
  chiefComplaint: '',
  vitals: { bp: '', pulse: '', spo2: '', temp: '' },
  observations: '',
  diagnosis: '',
  prescription: '',
  treatmentRecommendations: '',
  labOrders: '',
  notes: '',
  followUp: '',
})

function parseVitalsString(vitalsStr: string): { bp: string; pulse: string; spo2: string; temp: string } {
  const result = { bp: '', pulse: '', spo2: '', temp: '' }
  if (!vitalsStr) return result
  for (const part of vitalsStr.split('|').map((s) => s.trim())) {
    if (part.toLowerCase().startsWith('bp:')) result.bp = part.slice(3).trim()
    else if (part.toLowerCase().startsWith('pulse:')) result.pulse = part.slice(6).trim()
    else if (part.toLowerCase().startsWith('spo2:')) result.spo2 = part.slice(5).trim()
    else if (part.toLowerCase().startsWith('temp:')) result.temp = part.slice(5).trim()
  }
  return result
}

export default function DoctorDashboard({ page }: { page?: DoctorWorkspaceSection }) {
  const location = useLocation()
  const navigate = useNavigate()
  const {
    appointments,
    patients,
    doctors,
    careTeam,
    queue,
    consultations,
    dashboardStats,
    user,
    activeClinic,
    notifications,
    unreadNotificationCount,
    isSyncing,
    syncError,
    refreshOperationalData,
    startConsultation,
    saveDraftConsultation,
    completeConsultation,
    updateConsultationRecord,
    callNextPatient,
    fetchPatientConsultations,
    sendIntercomMessage,
    markNotificationRead,
    markAllNotificationsRead,
    updateUserProfile,
    updateAppointment,
    cancelAppointment,
    updateAppointmentTriage,
  } = useData()

  const doctorPortraitSrc = useMemo(() => {
    const lowerName = (user?.name || '').toLowerCase()
    const lowerEmail = (user?.email || '').toLowerCase()
    if (lowerName.includes('pratik') || lowerEmail === 'doctor@clinicops.com') {
      return drPratikSharmaImg
    }
    return null
  }, [user?.name, user?.email])

  const renderDoctorPortrait = (altName: string, sizeClass: string, initialTextClass: string) =>
    doctorPortraitSrc ? (
      <img
        src={doctorPortraitSrc}
        alt={altName}
        className={`${sizeClass} rounded-2xl object-cover object-top border border-[#D8E7DC] bg-[#EFF5EE] shrink-0 shadow-2xs`}
      />
    ) : (
      <div
        className={`${sizeClass} rounded-2xl bg-forest-green text-white flex items-center justify-center font-serif font-bold ${initialTextClass} shrink-0`}
      >
        {(altName || 'D').charAt(0)}
      </div>
    )

  const section = useMemo(
    () => resolveDoctorSection(page, location.pathname, location.search),
    [page, location.pathname, location.search]
  )
  const [greetingInfo, setGreetingInfo] = useState(() => getDoctorGreetingInfo(new Date()))
  useEffect(() => {
    const syncClock = () => setGreetingInfo(getDoctorGreetingInfo(new Date()))
    syncClock()
    const timer = window.setInterval(syncClock, 30000)
    return () => window.clearInterval(timer)
  }, [])
  const [activeTab, setActiveTab] = useState<'morning' | 'afternoon' | 'completed' | 'all'>('all')
  const [scheduleSearch, setScheduleSearch] = useState('')
  const [scheduleStatusFilter, setScheduleStatusFilter] = useState<string>('all')
  const [scheduleDateFilter, setScheduleDateFilter] = useState<'all' | 'today' | 'week' | 'date'>('all')
  const [scheduleExactDate, setScheduleExactDate] = useState<string>(() => new Date().toISOString().split('T')[0])
  const [confirmCancelApptId, setConfirmCancelApptId] = useState<string | null>(null)
  const [patientSearch, setPatientSearch] = useState('')
  const [completedSearch, setCompletedSearch] = useState('')
  const [selectedQueueId, setSelectedQueueId] = useState<string | null>(null)
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null)
  const [isEditingProfilePage, setIsEditingProfilePage] = useState(false)
  const [profilePageForm, setProfilePageForm] = useState({ name: '', phone: '', specialty: '', department: '' })
  const [profilePageBusy, setProfilePageBusy] = useState(false)
  const [profilePageFeedback, setProfilePageFeedback] = useState<{ text: string; isError?: boolean } | null>(null)

  const [showConsultationModal, setShowConsultationModal] = useState(false)
  const [confirmFinalSign, setConfirmFinalSign] = useState(false)
  const [showRecordModal, setShowRecordModal] = useState<any | null>(null)
  const [recordConsultations, setRecordConsultations] = useState<Consultation[]>([])
  const [recordLoading, setRecordLoading] = useState(false)
  const [recordError, setRecordError] = useState('')
  const [selectedConsultationModal, setSelectedConsultationModal] = useState<Consultation | null>(null)
  const [addendumText, setAddendumText] = useState('')
  const [addendumBusy, setAddendumBusy] = useState(false)
  const [addendumError, setAddendumError] = useState('')

  const [showIntakeModal, setShowIntakeModal] = useState<any | null>(null)
  const [showReceptionModal, setShowReceptionModal] = useState(false)
  const [receptionMsg, setReceptionMsg] = useState('')
  const [receptionBusy, setReceptionBusy] = useState(false)
  const [receptionError, setReceptionError] = useState('')
  const [toastMsg, setToastMsg] = useState<{ text: string; isError?: boolean } | null>(null)

  const [consultNotes, setConsultNotes] = useState<ConsultFormState>(emptyConsultForm)
  const [consultBusy, setConsultBusy] = useState(false)
  const [consultError, setConsultError] = useState('')

  const notify = (msg: string, isError: boolean = false) => {
    setToastMsg({ text: msg, isError })
    setTimeout(() => setToastMsg(null), 4500)
  }

  // Synchronize search & filter query parameters cleanly without auto-popping modals
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const tabParam = params.get('tab')
    const dateParam = params.get('date')
    const qParam = params.get('q')
    const patientIdParam = params.get('patientId')

    if (qParam !== null) {
      setScheduleSearch(qParam)
      setPatientSearch(qParam)
      setCompletedSearch(qParam)
    }
    if (patientIdParam) {
      setSelectedPatientId(patientIdParam)
    }
    if (dateParam === 'today') {
      setScheduleDateFilter('today')
      setActiveTab('all')
    } else if (tabParam === 'morning' || tabParam === 'afternoon') {
      setActiveTab(tabParam)
    } else if (section === 'schedule' && !tabParam) {
      setScheduleDateFilter('all')
      setActiveTab('all')
    }
  }, [location.pathname, location.search, section])

  const openPatientRecordModal = async (patientInfo: any) => {
    if (!patientInfo?.id && !patientInfo?.name) return
    const fullPatient = patients.find((p) => p.id === patientInfo?.id) || patientInfo
    setSelectedPatientId(fullPatient.id || null)
    setShowRecordModal(fullPatient)
    setRecordError('')
    if (fullPatient?.id) {
      setRecordLoading(true)
      const res = await fetchPatientConsultations(fullPatient.id)
      if (!res.success) {
        setRecordError(res.error || 'Unable to load clinical records for this patient.')
        setRecordConsultations([])
      } else {
        setRecordConsultations(Array.isArray(res.data) ? res.data : [])
      }
      setRecordLoading(false)
    } else {
      setRecordConsultations([])
    }
  }

  // Doctor-scoped active queue (server GET /api/queue already filters to doctor_id)
  const activeQueueList = useMemo(
    () => queue.filter((q) => ['in-progress', 'called', 'waiting'].includes((q.status || '').toLowerCase())),
    [queue]
  )

  const readyPatientQueue =
    (selectedQueueId && activeQueueList.find((q) => q.id === selectedQueueId)) ||
    activeQueueList.find((q) => q.status === 'in-progress') ||
    activeQueueList.find((q) => q.status === 'called') ||
    activeQueueList.find((q) => q.status === 'waiting') ||
    null

  const activeToken = readyPatientQueue?.token || null

  // Focused patient for Patient at a Glance (prefers explicitly selected patient, else current queued patient)
  const focusedPatientId = selectedPatientId || readyPatientQueue?.patientId || null
  const activePatientObj = useMemo(() => {
    if (!focusedPatientId) return null
    const matched = patients.find((p) => p.id === focusedPatientId)
    if (matched) return matched
    if (readyPatientQueue && readyPatientQueue.patientId === focusedPatientId) {
      return {
        id: readyPatientQueue.patientId,
        name: readyPatientQueue.patientName,
        age: null,
        gender: '',
        phone: '',
        allergies: [] as string[],
        medicalHistory: [] as string[],
        abhaId: null,
        abhaVerified: false,
      }
    }
    const apptMatch = appointments.find((a) => a.patientId === focusedPatientId)
    if (apptMatch) {
      return {
        id: apptMatch.patientId,
        name: apptMatch.patientName,
        age: null,
        gender: '',
        phone: '',
        allergies: [] as string[],
        medicalHistory: [] as string[],
        abhaId: null,
        abhaVerified: false,
      }
    }
    return null
  }, [focusedPatientId, patients, readyPatientQueue, appointments])

  const focusedPatientConsultations = useMemo(
    () => (activePatientObj?.id ? consultations.filter((c) => c.patientId === activePatientObj.id) : []),
    [consultations, activePatientObj]
  )

  const latestCompletedForPatient = useMemo(
    () => focusedPatientConsultations.find((c) => c.status !== 'draft' && (c.prescription || c.diagnosis)),
    [focusedPatientConsultations]
  )

  const todayStr = new Date().toISOString().split('T')[0]
  const doctorUpcomingVisits = useMemo(
    () => appointments.filter((a) => a.status !== 'cancelled' && a.status !== 'completed'),
    [appointments]
  )
  const nextScheduledVisit = doctorUpcomingVisits[0] || null
  const readyCount = dashboardStats.ready_to_see ?? activeQueueList.length
  const completedTodayCount =
    dashboardStats.completed_consultations ?? appointments.filter((a) => a.status === 'completed' && a.date === todayStr).length
  const totalTodayCount =
    dashboardStats.total_patients_today ?? appointments.filter((a) => a.date === todayStr && a.status !== 'cancelled').length

  const completedConsultationsList = useMemo(
    () => consultations.filter((c) => c.status !== 'draft'),
    [consultations]
  )
  const draftConsultationsList = useMemo(
    () => consultations.filter((c) => c.status === 'draft'),
    [consultations]
  )

  const handleDoctorAppointmentStatus = async (
    appointmentId: string,
    status: 'confirmed' | 'in-progress' | 'completed'
  ) => {
    const res = await updateAppointment({ id: appointmentId, status })
    if (!res.success) {
      notify(res.error || 'Could not update appointment status.', true)
      return
    }
    notify(`Appointment marked ${formatAppointmentStatusLabel(status)}.`)
  }

  const handleDoctorCancelAppointment = async (appointmentId: string) => {
    const res = await cancelAppointment(appointmentId, 'Cancelled by treating physician')
    if (!res.success) {
      notify(res.error || 'Could not cancel appointment.', true)
      return
    }
    setConfirmCancelApptId(null)
    notify('Appointment cancelled across patient & reception dashboards.')
  }

  // Schedule list for Overview tabs and Full Schedule view
  const scheduleVisits = useMemo(() => {
    const todayDateObj = new Date(`${todayStr}T00:00:00`)
    const weekEndObj = new Date(todayDateObj)
    weekEndObj.setDate(todayDateObj.getDate() + 6)
    const weekEndStr = weekEndObj.toISOString().split('T')[0]

    return appointments.filter((a) => {
      const st = (a.status || '').toLowerCase()
      if (section === 'schedule') {
        if (scheduleDateFilter === 'today' && a.date !== todayStr) return false
        if (scheduleDateFilter === 'date' && scheduleExactDate && a.date !== scheduleExactDate) return false
        if (scheduleDateFilter === 'week' && (!a.date || a.date < todayStr || a.date > weekEndStr)) return false
        if (scheduleStatusFilter !== 'all' && st !== scheduleStatusFilter) return false
        if (activeTab === 'morning' && (a.rawTime || '09:00') >= '12:00') return false
        if (activeTab === 'afternoon' && (a.rawTime || '09:00') < '12:00') return false
        if (activeTab === 'completed' && st !== 'completed') return false
      } else {
        if (activeTab === 'completed') {
          if (st !== 'completed') return false
        } else if (activeTab !== 'all') {
          if (st === 'cancelled' || st === 'completed') return false
          const t24 = a.rawTime || '09:00'
          if (activeTab === 'morning' && t24 >= '12:00') return false
          if (activeTab === 'afternoon' && t24 < '12:00') return false
        }
      }

      if (scheduleSearch.trim()) {
        const q = scheduleSearch.toLowerCase()
        return (
          a.patientName.toLowerCase().includes(q) ||
          a.type.toLowerCase().includes(q) ||
          (a.token || '').toLowerCase().includes(q) ||
          a.id.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [appointments, section, activeTab, scheduleDateFilter, scheduleExactDate, scheduleStatusFilter, scheduleSearch, todayStr])

  const filteredPatients = useMemo(() => {
    if (!patientSearch.trim()) return patients
    const q = patientSearch.toLowerCase()
    return patients.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.abhaId || '').toLowerCase().includes(q)
    )
  }, [patients, patientSearch])

  const loadPatientIntoConsultationForm = (opts: {
    patientId: string
    patientName: string
    appointmentId?: string
    queueId?: string
    token?: string
    room?: string
    reason?: string
    draft?: Consultation
  }) => {
    const draft =
      opts.draft ||
      draftConsultationsList.find(
        (c) => (opts.appointmentId && c.appointmentId === opts.appointmentId) || c.patientId === opts.patientId
      )

    setSelectedPatientId(opts.patientId)
    setConfirmFinalSign(false)
    setConsultError('')
    setConsultNotes({
      consultationId: draft?.id,
      patientId: opts.patientId,
      patientName: opts.patientName,
      appointmentId: opts.appointmentId || draft?.appointmentId,
      queueId: opts.queueId,
      token: opts.token,
      room: opts.room || user?.department || 'OPD',
      chiefComplaint: draft?.chiefComplaint || opts.reason || '',
      vitals: parseVitalsString(draft?.vitals || ''),
      observations: draft?.observations || '',
      diagnosis: draft?.diagnosis || '',
      prescription: draft?.prescription || '',
      treatmentRecommendations: draft?.treatmentRecommendations || '',
      labOrders: draft?.labOrders || '',
      notes: draft?.notes || '',
      followUp: draft?.followUpDate || '',
    })
  }

  // Handle starting consultation for queued or appointment patient
  const handleStartConsultationClick = async (queueItem = readyPatientQueue, openModal: boolean = true) => {
    if (!queueItem) {
      notify('No checked-in patient in your queue to start consultation.', true)
      return
    }
    setConsultError('')
    const res = await startConsultation(queueItem.id)
    if (!res.success) {
      notify(res.error || 'Could not start consultation.', true)
      return
    }
    loadPatientIntoConsultationForm({
      patientId: queueItem.patientId,
      patientName: queueItem.patientName,
      appointmentId: queueItem.appointmentId,
      queueId: queueItem.id,
      token: queueItem.token,
      room: queueItem.room,
      reason: queueItem.reason,
    })
    if (openModal) {
      setShowConsultationModal(true)
    } else {
      navigate('/doctor/consultation')
    }
  }

  const buildVitalsString = (v: ConsultFormState['vitals']) =>
    [
      v.bp.trim() ? `BP: ${v.bp.trim()}` : '',
      v.pulse.trim() ? `Pulse: ${v.pulse.trim()}` : '',
      v.spo2.trim() ? `SpO2: ${v.spo2.trim()}` : '',
      v.temp.trim() ? `Temp: ${v.temp.trim()}` : '',
    ]
      .filter(Boolean)
      .join(' | ')

  const handleSaveDraftClick = async () => {
    const targetPatientId = consultNotes.patientId || readyPatientQueue?.patientId
    if (!targetPatientId) {
      setConsultError('Select a patient from your queue or patient list before saving draft notes.')
      return
    }
    setConsultError('')
    setConsultBusy(true)
    try {
      const vitalsText = buildVitalsString(consultNotes.vitals)
      const res = consultNotes.consultationId
        ? await updateConsultationRecord(consultNotes.consultationId, {
            status: 'draft',
            chiefComplaint: consultNotes.chiefComplaint.trim(),
            diagnosis: consultNotes.diagnosis.trim(),
            observations: consultNotes.observations.trim(),
            prescription: consultNotes.prescription.trim(),
            treatmentRecommendations: consultNotes.treatmentRecommendations.trim(),
            labOrders: consultNotes.labOrders.trim(),
            vitals: vitalsText,
            notes: consultNotes.notes.trim(),
            followUpDate: consultNotes.followUp || undefined,
          }).then((u) => ({ success: u.success, error: u.error, data: u.data ? { consultationId: u.data.id } : undefined }))
        : await saveDraftConsultation(consultNotes.queueId || readyPatientQueue?.id, {
            patientId: targetPatientId,
            appointmentId: consultNotes.appointmentId || readyPatientQueue?.appointmentId,
            chiefComplaint: consultNotes.chiefComplaint.trim(),
            diagnosis: consultNotes.diagnosis.trim(),
            observations: consultNotes.observations.trim(),
            prescription: consultNotes.prescription.trim(),
            treatmentRecommendations: consultNotes.treatmentRecommendations.trim(),
            labOrders: consultNotes.labOrders.trim(),
            vitals: vitalsText,
            notes: consultNotes.notes.trim(),
            followUpDate: consultNotes.followUp || undefined,
          })

      if (!res.success) {
        setConsultError(res.error || 'Unable to save consultation draft.')
        return
      }
      if (res.data?.consultationId) {
        setConsultNotes((prev) => ({ ...prev, consultationId: res.data?.consultationId }))
      }
      notify(`Draft consultation saved for ${consultNotes.patientName || 'patient'}. Visit remains In Progress.`)
    } finally {
      setConsultBusy(false)
    }
  }

  const handleCompleteConsultationSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const targetPatientId = consultNotes.patientId || readyPatientQueue?.patientId
    const targetQueueId = consultNotes.queueId || readyPatientQueue?.id || ''

    if (!targetPatientId) {
      setConsultError('No active patient selected for consultation.')
      return
    }
    if (!consultNotes.diagnosis.trim()) {
      setConsultError('Please enter a working diagnosis before signing.')
      return
    }
    if (!confirmFinalSign) {
      setConsultError('Please confirm completion before signing this consultation record.')
      return
    }

    setConsultError('')
    setConsultBusy(true)
    try {
      const vitalsText = buildVitalsString(consultNotes.vitals)
      const res = consultNotes.consultationId
        ? await updateConsultationRecord(consultNotes.consultationId, {
            status: 'completed',
            chiefComplaint: consultNotes.chiefComplaint.trim(),
            diagnosis: consultNotes.diagnosis.trim(),
            observations: consultNotes.observations.trim(),
            prescription: consultNotes.prescription.trim(),
            treatmentRecommendations: consultNotes.treatmentRecommendations.trim(),
            labOrders: consultNotes.labOrders.trim(),
            vitals: vitalsText,
            notes: consultNotes.notes.trim(),
            followUpDate: consultNotes.followUp || undefined,
          })
        : await completeConsultation(targetQueueId, {
            patientId: targetPatientId,
            appointmentId: consultNotes.appointmentId || readyPatientQueue?.appointmentId,
            chiefComplaint: consultNotes.chiefComplaint.trim(),
            diagnosis: consultNotes.diagnosis.trim(),
            observations: consultNotes.observations.trim(),
            prescription: consultNotes.prescription.trim(),
            treatmentRecommendations: consultNotes.treatmentRecommendations.trim(),
            labOrders: consultNotes.labOrders.trim(),
            vitals: vitalsText,
            notes: consultNotes.notes.trim(),
            followUpDate: consultNotes.followUp || undefined,
          })

      if (!res.success) {
        setConsultError(res.error || 'Failed to save consultation.')
        return
      }

      notify(`Consultation for ${consultNotes.patientName || readyPatientQueue?.patientName || 'patient'} saved & signed.`)
      setConsultNotes(emptyConsultForm())
      setConfirmFinalSign(false)
      setShowConsultationModal(false)
      setSelectedQueueId(null)
      if (section === 'consultation') navigate('/doctor/dashboard')
    } finally {
      setConsultBusy(false)
    }
  }

  // Sync consultNotes when navigating directly to Active Consultation view with a ready patient
  useEffect(() => {
    if (section === 'consultation' && !consultNotes.patientId && readyPatientQueue) {
      loadPatientIntoConsultationForm({
        patientId: readyPatientQueue.patientId,
        patientName: readyPatientQueue.patientName,
        appointmentId: readyPatientQueue.appointmentId,
        queueId: readyPatientQueue.id,
        token: readyPatientQueue.token,
        room: readyPatientQueue.room,
        reason: readyPatientQueue.reason,
      })
    }
  }, [section, readyPatientQueue])

  // Render Care Team cleanly from /api/care-team (fallback to doctors directory if mock test omits care-team)
  const frontDeskStaff = useMemo(() => {
    const fd = careTeam.filter((m) => m.role === 'frontdesk')
    if (fd.length > 0) return fd
    return [{ id: 'fd-default', name: 'Anjali Mehta', role: 'frontdesk' as const, specialty: 'Reception', department: 'Check-in & Queue Control', email: '', phone: null, status: 'active', activeQueueCount: 0, todayAppointments: 0 }]
  }, [careTeam])

  const fellowDoctors = useMemo(() => {
    const docs = careTeam.filter((m) => m.role === 'doctor' && m.id !== user?.id)
    if (docs.length > 0) return docs.slice(0, 4)
    return doctors
      .filter((d) => d.id !== user?.id)
      .slice(0, 4)
      .map((d) => ({
        id: d.id,
        name: d.name,
        role: 'doctor' as const,
        specialty: d.specialty || 'Physician',
        department: d.department || 'OPD',
        email: d.email || '',
        phone: null,
        status: 'active',
        activeQueueCount: 0,
        todayAppointments: 0,
      }))
  }, [careTeam, doctors, user?.id])

  const renderConsultationForm = (inModal: boolean) => (
    <form onSubmit={handleCompleteConsultationSubmit} className="space-y-4 text-xs">
      {/* Patient Clinical Alert Banner */}
      {activePatientObj && ((activePatientObj.allergies && activePatientObj.allergies.length > 0) || (activePatientObj.medicalHistory && activePatientObj.medicalHistory.length > 0)) && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-amber-950">
          <ExclamationTriangleIcon className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold text-[11px] uppercase tracking-wider">Clinical Safety Alerts</div>
            {activePatientObj.allergies && activePatientObj.allergies.length > 0 && (
              <div><strong>Allergies:</strong> {activePatientObj.allergies.join(', ')}</div>
            )}
            {activePatientObj.medicalHistory && activePatientObj.medicalHistory.length > 0 && (
              <div><strong>Existing Conditions:</strong> {activePatientObj.medicalHistory.join(', ')}</div>
            )}
          </div>
        </div>
      )}

      {/* Vitals row */}
      <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage">
        <h4 className="font-semibold text-forest-green mb-2 uppercase tracking-wider text-[11px]">
          Recorded Vitals (Intake)
        </h4>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <span className="text-text-secondary block mb-1">Blood Pressure:</span>
            <input
              type="text"
              placeholder="e.g. 120/80 mmHg"
              value={consultNotes.vitals.bp}
              onChange={(e) => setConsultNotes({ ...consultNotes, vitals: { ...consultNotes.vitals, bp: e.target.value } })}
              className="font-semibold text-stone-800 p-1.5 border border-pale-sage rounded-lg w-full bg-white text-xs"
            />
          </div>
          <div>
            <span className="text-text-secondary block mb-1">Heart Rate:</span>
            <input
              type="text"
              placeholder="e.g. 76 bpm"
              value={consultNotes.vitals.pulse}
              onChange={(e) => setConsultNotes({ ...consultNotes, vitals: { ...consultNotes.vitals, pulse: e.target.value } })}
              className="font-semibold text-stone-800 p-1.5 border border-pale-sage rounded-lg w-full bg-white text-xs"
            />
          </div>
          <div>
            <span className="text-text-secondary block mb-1">SpO2:</span>
            <input
              type="text"
              placeholder="e.g. 98%"
              value={consultNotes.vitals.spo2}
              onChange={(e) => setConsultNotes({ ...consultNotes, vitals: { ...consultNotes.vitals, spo2: e.target.value } })}
              className="font-semibold text-stone-800 p-1.5 border border-pale-sage rounded-lg w-full bg-white text-xs"
            />
          </div>
          <div>
            <span className="text-text-secondary block mb-1">Temperature:</span>
            <input
              type="text"
              placeholder="e.g. 98.4 °F"
              value={consultNotes.vitals.temp}
              onChange={(e) => setConsultNotes({ ...consultNotes, vitals: { ...consultNotes.vitals, temp: e.target.value } })}
              className="font-semibold text-stone-800 p-1.5 border border-pale-sage rounded-lg w-full bg-white text-xs"
            />
          </div>
        </div>
      </div>

      {/* Chief Complaint */}
      <div>
        <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
          Consultation Reason / Chief Complaint
        </label>
        <input
          type="text"
          placeholder="Primary reason for today's visit..."
          value={consultNotes.chiefComplaint}
          onChange={(e) => setConsultNotes({ ...consultNotes, chiefComplaint: e.target.value })}
          className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs"
        />
      </div>

      {/* Observations */}
      <div>
        <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
          Symptoms & Clinical Observations
        </label>
        <textarea
          rows={2}
          placeholder="Physical examination findings, symptom duration, systemic review..."
          value={consultNotes.observations}
          onChange={(e) => setConsultNotes({ ...consultNotes, observations: e.target.value })}
          className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs leading-relaxed"
        />
      </div>

      {/* Diagnosis */}
      <div>
        <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
          Working Diagnosis / Assessment *
        </label>
        <input
          type="text"
          placeholder="Confirmed or working diagnosis..."
          value={consultNotes.diagnosis}
          onChange={(e) => setConsultNotes({ ...consultNotes, diagnosis: e.target.value })}
          className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs font-semibold text-forest-green"
        />
      </div>

      {/* Prescription & Treatment */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
            Prescription (Medications & Dosage)
          </label>
          <textarea
            rows={3}
            placeholder="e.g. Tab. Paracetamol 500mg SOS, Tab. Metformin 500mg OD after food..."
            value={consultNotes.prescription}
            onChange={(e) => setConsultNotes({ ...consultNotes, prescription: e.target.value })}
            className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs leading-relaxed font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
            Treatment Recommendations
          </label>
          <textarea
            rows={3}
            placeholder="Diet, hydration, rest, lifestyle modifications, warning signs..."
            value={consultNotes.treatmentRecommendations}
            onChange={(e) => setConsultNotes({ ...consultNotes, treatmentRecommendations: e.target.value })}
            className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs leading-relaxed"
          />
        </div>
      </div>

      {/* Doctor Notes & Follow-up */}
      <div>
        <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
          Private Doctor Notes / Follow-up Plan
        </label>
        <textarea
          rows={2}
          placeholder="Additional clinical notes..."
          value={consultNotes.notes}
          onChange={(e) => setConsultNotes({ ...consultNotes, notes: e.target.value })}
          className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
            Recommended Follow-up Date
          </label>
          <input
            type="date"
            value={consultNotes.followUp}
            onChange={(e) => setConsultNotes({ ...consultNotes, followUp: e.target.value })}
            className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-text-secondary uppercase tracking-wider mb-1">
            Referral / Lab Orders
          </label>
          <input
            type="text"
            placeholder="e.g. Fasting HbA1c, Lipid Profile in 4 weeks"
            value={consultNotes.labOrders}
            onChange={(e) => setConsultNotes({ ...consultNotes, labOrders: e.target.value })}
            className="w-full p-2.5 rounded-lg border border-pale-sage bg-white text-xs"
          />
        </div>
      </div>

      {/* Explicit confirmation before completing consultation */}
      <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FAFBF9] border border-pale-sage cursor-pointer">
        <input
          type="checkbox"
          checked={confirmFinalSign}
          onChange={(e) => setConfirmFinalSign(e.target.checked)}
          className="mt-0.5 accent-[#1B3E2F]"
        />
        <span className="text-[11px] text-stone-700 leading-relaxed">
          I confirm these clinical notes, diagnosis, and prescription are verified and final to sign and mark this visit <strong>Completed</strong>.
        </span>
      </label>

      {consultError && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
          {consultError}
        </div>
      )}

      <div className="pt-4 border-t border-pale-sage flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11px] text-text-secondary">
          Electronically signed by {user?.name || 'Treating Physician'}
        </span>
        <div className="flex flex-wrap gap-2">
          {inModal && (
            <button
              type="button"
              onClick={() => setShowConsultationModal(false)}
              className="px-4 py-2 rounded-lg border border-stone-200 text-stone-700 font-medium hover:bg-stone-50"
            >
              Close
            </button>
          )}
          <button
            type="button"
            disabled={consultBusy}
            onClick={handleSaveDraftClick}
            className="px-4 py-2 rounded-lg border border-pale-sage bg-[#EFF5EE] text-forest-green font-semibold hover:bg-[#E2ECE4] disabled:opacity-50 transition-colors"
          >
            {consultBusy ? 'Saving...' : 'Save Consultation Draft'}
          </button>
          <button
            type="submit"
            disabled={consultBusy}
            className="px-5 py-2 rounded-lg bg-forest-green text-white font-medium hover:bg-forest-green/90 disabled:opacity-50 transition-colors shadow-sm"
          >
            {consultBusy ? 'Saving...' : 'Complete & Sign Consultation'}
          </button>
        </div>
      </div>
    </form>
  )

  const completedSearchFiltered = useMemo(() => {
    if (!completedSearch.trim()) return completedConsultationsList
    const q = completedSearch.toLowerCase()
    return completedConsultationsList.filter(
      (c) =>
        c.patientName.toLowerCase().includes(q) ||
        (c.diagnosis || '').toLowerCase().includes(q) ||
        (c.prescription || '').toLowerCase().includes(q)
    )
  }, [completedConsultationsList, completedSearch])

  const renderPatientAtAGlanceCard = () => (
    <div className="bg-white rounded-2xl p-5 border border-[#E2ECE4] shadow-2xs h-full flex flex-col justify-between">
      <div className="flex items-center gap-2 mb-4">
        <span className="w-1 h-4 rounded-full bg-[#1B3E2F]" aria-hidden="true" />
        <h4 className="text-xs uppercase font-bold text-[#1B3E2F] tracking-wider">
          Patient at a glance
        </h4>
      </div>

      {activePatientObj ? (
        <>
          <div className="flex items-center gap-3 mb-3">
            <div className="w-11 h-11 rounded-full bg-[#E8F2EB] text-[#1B3E2F] font-serif font-bold text-sm flex items-center justify-center shrink-0 border border-[#D4E6D9]">
              {activePatientObj.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2)}
            </div>
            <div>
              <h3 className="text-lg font-serif font-bold text-[#1B3E2F] leading-tight">
                {activePatientObj.name}
              </h3>
              <div className="text-xs text-[#5A6D62]">
                {activePatientObj.age ? `${activePatientObj.age} years • ` : ''}{activePatientObj.gender || 'Patient'}
              </div>
            </div>
          </div>

          {readyPatientQueue && readyPatientQueue.patientId === activePatientObj.id && (
            <div className="flex flex-wrap items-center gap-1.5 mb-3.5">
              <span className="text-[11px] font-semibold bg-[#EFF5EE] text-[#1B3E2F] border border-[#D9E9DE] px-2.5 py-0.5 rounded-full">
                Token {readyPatientQueue.token} • {readyPatientQueue.status}
              </span>
              {(() => {
                const matchedAppt = appointments.find((a) => a.id === readyPatientQueue.appointmentId)
                if (!matchedAppt) return null
                const triageMeta = getTriageBadgeMeta(matchedAppt.triageLevel)
                return (
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${triageMeta.className}`}>
                    Triage: {triageMeta.label}
                  </span>
                )
              })()}
            </div>
          )}

          <div className="space-y-2.5 text-xs border-t border-[#E6EEE8] pt-3 mb-4">
            <div className="flex items-start gap-2.5">
              <CalendarIcon className="w-4 h-4 text-[#1B3E2F] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[#1E2D25]">
                  {(readyPatientQueue?.patientId === activePatientObj.id ? readyPatientQueue.reason : '') || 'Outpatient clinical care'}
                </div>
                <div className="text-[#5A6D62] text-[11px]">
                  {readyPatientQueue?.patientId === activePatientObj.id
                    ? `Arrived ${readyPatientQueue.arrivalTime} • ${readyPatientQueue.room || 'Room 02'}`
                    : `${activePatientObj.phone || 'Assigned patient'}`}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <DocumentTextIcon className="w-4 h-4 text-[#1B3E2F] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[#1E2D25]">
                  Previous consultations: {focusedPatientConsultations.length}
                </div>
                <div className="text-[#5A6D62] text-[11px]">
                  {latestCompletedForPatient?.diagnosis
                    ? `Latest: ${latestCompletedForPatient.diagnosis}`
                    : 'Click below to inspect full EMR'}
                </div>
              </div>
            </div>
          </div>

          {/* Allergies (Soft Coral Alert) & Existing Conditions */}
          <div className="space-y-2 mb-4">
            <div>
              <span className="block text-[11px] font-semibold text-[#5A6D62] uppercase tracking-wider mb-1">
                Allergy & clinical alerts
              </span>
              <div
                className={`p-2.5 rounded-xl border text-xs ${
                  activePatientObj.allergies && activePatientObj.allergies.length > 0
                    ? 'bg-[#FFF1EF] border-[#F6C8C1] text-[#9E2A22] font-semibold'
                    : 'bg-[#FAF9F5] border-[#E6EEE8] text-[#4E6156]'
                }`}
              >
                {activePatientObj.allergies && activePatientObj.allergies.length > 0
                  ? activePatientObj.allergies.join(', ')
                  : 'No allergies recorded'}
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-semibold text-[#5A6D62] uppercase tracking-wider mb-1">
                Conditions & recent medications
              </span>
              <div className="p-2.5 rounded-xl bg-[#FAF9F5] border border-[#E6EEE8] text-xs text-[#3B4C43] space-y-1">
                <div>
                  <strong>Conditions:</strong>{' '}
                  {activePatientObj.medicalHistory && activePatientObj.medicalHistory.length > 0
                    ? activePatientObj.medicalHistory.join(', ')
                    : 'None recorded'}
                </div>
                <div>
                  <strong>Recent Rx:</strong>{' '}
                  {latestCompletedForPatient?.prescription || 'No active prescription recorded'}
                </div>
              </div>
            </div>
          </div>

          {/* Buttons */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => openPatientRecordModal(activePatientObj)}
              className="w-full py-2.5 rounded-xl bg-[#1B3E2F] text-white font-semibold text-xs hover:bg-[#143024] transition-colors shadow-2xs"
            >
              Open patient record
            </button>
            {readyPatientQueue && readyPatientQueue.patientId === activePatientObj.id && (
              <button
                type="button"
                onClick={() => setShowIntakeModal({ ...activePatientObj, arrivalTime: readyPatientQueue.arrivalTime, reason: readyPatientQueue.reason })}
                className="w-full py-2 rounded-xl border border-[#DCE6DF] bg-white text-[#1B3E2F] font-semibold text-xs hover:bg-[#EFF5EE] transition-colors"
              >
                View intake form
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="py-3 flex items-center gap-3.5 text-xs">
          <div className="w-10 h-10 rounded-full bg-[#EFF5EE] border border-[#DCE6DF] flex items-center justify-center text-[#5A6D62] shrink-0">
            <UserIcon className="w-5 h-5" />
          </div>
          <div>
            <p className="font-semibold text-[#1E2D25]">No active patient selected right now.</p>
            <p className="text-[11px] text-[#5A6D62] mt-0.5">
              Select a patient from queue or schedule to view details.
            </p>
          </div>
        </div>
      )}
    </div>
  )

  const subPageMeta: Record<Exclude<DoctorWorkspaceSection, 'overview'>, { kicker: string; title: string; subtitle: string }> = {
    schedule: {
      kicker: 'OPD OPERATIONS / SCHEDULE & CALENDAR',
      title: "Today's Schedule & Full Calendar",
      subtitle: `Full-screen clinical calendar and appointment list assigned to ${user?.name || 'you'}.`,
    },
    patients: {
      kicker: 'OPD OPERATIONS / PATIENT DIRECTORY',
      title: 'My Assigned Patients',
      subtitle: 'Search assigned patients, inspect allergies & history, or start a clinical note.',
    },
    consultation: {
      kicker: 'OPD OPERATIONS / CLINICAL WORKSPACE',
      title: 'Active Consultation',
      subtitle: 'Document vitals, diagnosis, prescriptions, treatment recommendations, and follow-up plans.',
    },
    history: {
      kicker: 'OPD OPERATIONS / EMR RECORDS',
      title: 'Patient Medical History',
      subtitle: 'Review recorded allergies, chronic conditions, vitals, and past consultations.',
    },
    notes: {
      kicker: 'OPD OPERATIONS / CLINICAL DOCUMENTATION',
      title: 'Consultation Notes & Drafts',
      subtitle: 'Create, resume, and sign draft clinical consultation notes persisted in SQLite.',
    },
    completed: {
      kicker: 'OPD OPERATIONS / SIGNED ARCHIVE',
      title: 'Completed Consultations',
      subtitle: 'Inspect signed clinical records and append authorized audited addendums.',
    },
    profile: {
      kicker: 'ACCOUNT / CLINICIAN CREDENTIALS',
      title: 'My Profile',
      subtitle: 'View and update your physician workspace details saved in SQLite.',
    },
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Toast Notification */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-5 right-5 z-50 text-white px-5 py-3 rounded-xl shadow-lg border flex items-center gap-3 text-sm font-medium ${
              toastMsg.isError ? 'bg-rose-800 border-rose-500' : 'bg-forest-green border-pale-sage'
            }`}
          >
            <CheckCircleIcon className={`w-5 h-5 ${toastMsg.isError ? 'text-rose-200' : 'text-emerald-300'}`} />
            <span>{toastMsg.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {syncError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center justify-between">
          <span>Synchronization warning: {syncError}</span>
        </div>
      )}

      {/* OVERVIEW HOME SCREEN HERO + 4 SUMMARY CARDS (Reference Design Aligned) */}
      {section === 'overview' ? (
        <>
          <div className="relative rounded-2xl px-1 py-2 overflow-hidden flex flex-col md:flex-row md:items-center justify-between gap-4">
            {/* Subtle Stethoscope / Healthcare Watermark matching Reference */}
            <svg
              aria-hidden="true"
              viewBox="0 0 180 120"
              className="hidden md:block pointer-events-none select-none absolute right-48 top-1/2 -translate-y-1/2 w-44 h-28 text-[#1B3E2F]/[0.07]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <path d="M52 22v28a26 26 0 0 0 52 0V22" strokeLinecap="round" />
              <path d="M78 76v18a18 18 0 0 0 36 0v-8" strokeLinecap="round" />
              <circle cx="114" cy="79" r="7" />
              <circle cx="44" cy="48" r="3" fill="currentColor" stroke="none" />
              <path d="M135 28c14 10 22 25 22 42" strokeLinecap="round" opacity="0.6" />
            </svg>

            <div className="relative z-10 flex items-start gap-3.5">
              <div
                aria-hidden="true"
                className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 mt-1 shadow-2xs ${
                  greetingInfo.period === 'night'
                    ? 'bg-[#EEF2F7] border-[#D6E1EE] text-[#355576]'
                    : greetingInfo.period === 'evening'
                    ? 'bg-[#FDF4E6] border-[#F1DEC0] text-[#D97706]'
                    : 'bg-[#FEF9E7] border-[#F3E2A9] text-[#CA8A04]'
                }`}
              >
                {greetingInfo.period === 'night' ? (
                  <MoonIcon className="w-4 h-4" />
                ) : (
                  <SunIcon className="w-4 h-4 text-[#CA8A04] fill-[#FACC15]" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tracking-wider text-[#1B3E2F]/75 uppercase mb-1">
                  <span>OPD OPERATIONS / CLINICAL WORKSPACE</span>
                  <span className="text-[#829489]">•</span>
                  <span className="text-[#5A6D62]" data-testid="doctor-ist-date">
                    {greetingInfo.istDateLabel} (IST)
                  </span>
                </div>
                <h1 className="text-3xl md:text-4xl font-serif font-bold text-[#1B3E2F] tracking-tight leading-tight">
                  {greetingInfo.greeting}, {user?.name || 'Doctor'}.
                </h1>
                <p className="text-sm text-[#5A6D62] mt-1">
                  Your consultations and schedule, with the right context at hand.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/doctor/schedule')}
              className="relative z-10 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#DCE6DF] bg-white text-[#1B3E2F] font-semibold text-xs hover:bg-[#EFF5EE] transition-colors shadow-2xs self-start md:self-auto"
            >
              <CalendarIcon className="w-4 h-4 text-[#1B3E2F]" />
              <span>Open schedule</span>
            </button>
          </div>

          {/* Top 4 Summary Cards (Pale Sage, Soft Mint, Soft Amber, Muted Blue) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Today's consultations */}
            <button
              type="button"
              onClick={() => navigate('/doctor/schedule?date=today')}
              className="relative overflow-hidden text-left bg-[#F1F8F3] rounded-2xl p-5 border border-[#D8E9DD] shadow-2xs hover:border-[#1B3E2F]/45 transition-colors"
            >
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className="w-7 h-7 rounded-lg bg-[#E0EFE5] border border-[#CBE2D2] flex items-center justify-center text-[#1B3E2F]">
                  <CalendarIcon className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-[#3B5347]">Today's consultations</span>
              </div>
              <div className="text-3xl font-serif font-bold text-[#1B3E2F]">
                {String(totalTodayCount).padStart(2, '0')}
              </div>
              <p className="text-xs text-[#5A6D62] mt-1">
                {doctorUpcomingVisits.length} total upcoming assigned
              </p>
              <svg aria-hidden="true" viewBox="0 0 64 32" className="w-16 h-8 text-[#498B68]/40 absolute right-3 bottom-3" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M4 26 Q18 14 28 20 T60 6" strokeLinecap="round" />
              </svg>
            </button>

            {/* 2. Completed */}
            <button
              type="button"
              onClick={() => navigate('/doctor/completed-consultations')}
              className="relative overflow-hidden text-left bg-[#F2F8F4] rounded-2xl p-5 border border-[#D8E9DD] shadow-2xs hover:border-[#1B3E2F]/45 transition-colors"
            >
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className="w-7 h-7 rounded-lg bg-[#E0EFE5] border border-[#CBE2D2] flex items-center justify-center text-[#1B3E2F]">
                  <CheckCircleIcon className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-[#3B5347]">Completed</span>
              </div>
              <div className="text-3xl font-serif font-bold text-[#1B3E2F]">
                {String(completedTodayCount).padStart(2, '0')}
              </div>
              <p className="text-xs text-[#5A6D62] mt-1">
                {dashboardStats.completed_total ?? completedConsultationsList.length} total signed records
              </p>
              <div aria-hidden="true" className="w-9 h-9 rounded-full bg-[#DCEEE2]/70 border border-[#C6E2CF] flex items-center justify-center text-[#2E7D54]/60 absolute right-4 bottom-4">
                <CheckIcon className="w-4 h-4" />
              </div>
            </button>

            {/* 3. Ready to see you (Soft Amber accent) */}
            <button
              type="button"
              onClick={() => document.getElementById('doctor-active-queue')?.scrollIntoView({ behavior: 'smooth' })}
              className="relative overflow-hidden text-left bg-[#FDF7EC] rounded-2xl p-5 border border-[#F0E1C4] shadow-2xs hover:border-[#B67E26]/55 transition-colors"
            >
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className="w-7 h-7 rounded-lg bg-[#F9EAD0] border border-[#EDD5AC] flex items-center justify-center text-[#8F5B14]">
                  <UserGroupIcon className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-[#6F4F20]">Ready to see you</span>
              </div>
              <div className="text-3xl font-serif font-bold text-[#1E2D25]">
                {String(readyCount).padStart(2, '0')}
              </div>
              <p className="text-xs text-[#6B614F] mt-1 truncate pr-8">
                {user?.department || 'OPD'} • {user?.specialty || 'Clinical Consultation'}
              </p>
              <UserGroupIcon aria-hidden="true" className="w-9 h-9 text-[#C48E38]/30 absolute right-4 bottom-3" />
            </button>

            {/* 4. Next scheduled (Muted Blue accent) */}
            <button
              type="button"
              onClick={() => navigate('/doctor/schedule')}
              className="relative overflow-hidden text-left bg-[#F3F7FC] rounded-2xl p-5 border border-[#D8E4F1] shadow-2xs hover:border-[#3B6696]/50 transition-colors"
            >
              <div className="flex items-center gap-2.5 mb-2.5">
                <span className="w-7 h-7 rounded-lg bg-[#E3ECF7] border border-[#CDDCF0] flex items-center justify-center text-[#355A84]">
                  <ClockIcon className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-[#3C5675]">Next scheduled</span>
              </div>
              <div className="text-3xl font-serif font-bold text-[#1E2D25]">
                {nextScheduledVisit ? nextScheduledVisit.time : '—'}
              </div>
              <p className="text-xs text-[#55677D] mt-1 truncate pr-8">
                {nextScheduledVisit ? `${nextScheduledVisit.date} • ${nextScheduledVisit.patientName}` : 'No pending slots'}
              </p>
              <CalendarIcon aria-hidden="true" className="w-9 h-9 text-[#5B82B0]/25 absolute right-4 bottom-3" />
            </button>
          </div>
        </>
      ) : (
        /* DEDICATED SUB-PAGE HEADER */
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-pale-sage pb-4">
          <div>
            <p className="text-xs font-semibold tracking-wider text-forest-green/70 uppercase mb-1">
              {subPageMeta[section].kicker}
            </p>
            <h1 className="text-2xl md:text-3xl font-serif font-bold text-forest-green tracking-tight">
              {subPageMeta[section].title}
            </h1>
            <p className="text-xs md:text-sm text-text-secondary mt-1">
              {subPageMeta[section].subtitle}
            </p>
          </div>

          <button
            type="button"
            onClick={() => navigate('/doctor/dashboard')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-pale-sage bg-white text-forest-green font-semibold text-xs hover:bg-[#EFF5EE] transition-colors shadow-2xs self-start md:self-auto"
          >
            <ArrowLeftIcon className="w-4 h-4 text-forest-green" />
            <span>Back to Overview</span>
          </button>
        </div>
      )}

      {/* OVERVIEW HOME SCREEN: Row-aligned 2-Column Grid matching Reference Layout */}
      {section === 'overview' && (
        <div className="space-y-5">
          {/* ROW 1: NEXT CONSULTATION (8 cols) | PATIENT AT A GLANCE (4 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 min-w-0">
              <div id="doctor-active-queue" className="bg-white rounded-2xl p-5 border border-[#E2ECE4] shadow-2xs relative overflow-hidden h-full flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-3 mb-3.5">
                    <div className="flex items-center gap-2">
                      <span className="w-1 h-4 rounded-full bg-[#1B3E2F]" aria-hidden="true" />
                      <span className="text-xs uppercase font-bold text-[#1B3E2F] tracking-wider">
                        Next consultation
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        readyPatientQueue
                          ? 'text-[#1B3E2F] bg-[#EFF5EE] border-[#D4E6D9]'
                          : 'text-[#5A6D62] bg-[#FAF9F5] border-[#E2ECE4]'
                      }`}
                    >
                      <UserGroupIcon className="w-3.5 h-3.5" />
                      <span>
                        {readyPatientQueue
                          ? `Queue: ${activeQueueList.length} ${readyPatientQueue.status}`
                          : 'Queue empty'}
                      </span>
                    </span>
                  </div>

                  {activeQueueList.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5 mb-3.5 text-[11px]">
                      <span className="text-[#5A6D62] font-semibold mr-1">Queue ({activeQueueList.length}):</span>
                      {activeQueueList.map((q) => (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => {
                            setSelectedQueueId(q.id)
                            setSelectedPatientId(q.patientId)
                          }}
                          className={`px-2.5 py-1 rounded-full font-semibold border transition-colors ${
                            readyPatientQueue?.id === q.id
                              ? 'bg-[#1B3E2F] text-white border-[#1B3E2F]'
                              : 'bg-[#FAF9F5] text-[#1B3E2F] border-[#DCE6DF] hover:bg-[#EFF5EE]'
                          }`}
                        >
                          {q.token} • {q.patientName.split(' ')[0]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {readyPatientQueue ? (
                  <div className="space-y-3">
                    <div className="bg-[#FAF9F5] border border-[#E6EEE8] rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-full bg-[#E8F2EB] border border-[#D4E6D9] text-[#1B3E2F] font-serif font-bold text-sm flex items-center justify-center shrink-0">
                          {readyPatientQueue.patientName.split(' ').map((n: string) => n[0]).join('').slice(0, 2)}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-lg font-serif font-bold text-[#1B3E2F] truncate">
                            {readyPatientQueue.patientName}
                          </h3>
                          <p className="text-xs text-[#5A6D62] truncate">
                            {readyPatientQueue.reason} • {readyPatientQueue.appointmentTime || readyPatientQueue.arrivalTime} • {readyPatientQueue.room || user?.department || 'Room 02'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white border border-[#DCE6DF] text-[#1B3E2F]">
                          Token {readyPatientQueue.token}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border capitalize ${
                            readyPatientQueue.status === 'in-progress'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-[#FDF4DC] text-[#8F5B14] border-[#EDD5AC]'
                          }`}
                        >
                          {readyPatientQueue.status} ({readyPatientQueue.priority})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleStartConsultationClick(readyPatientQueue, true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B3E2F] text-white font-semibold text-xs hover:bg-[#143024] transition-colors shadow-2xs"
                        >
                          <span>Start consultation</span>
                          <ChevronRightIcon className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[11px] text-[#5A6D62]">
                        Checked in at {readyPatientQueue.arrivalTime}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await callNextPatient(user?.id)
                            if (res.success && res.data) {
                              setSelectedQueueId(res.data.id)
                              setSelectedPatientId(res.data.patientId)
                              notify(`Called Token ${res.data.token} for ${res.data.patientName} to ${res.data.room || 'Room 02'}.`)
                            } else {
                              notify(res.error || 'No waiting patients remaining in your queue.', true)
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EFF5EE] border border-[#DCE6DF] text-[#1B3E2F] text-[11px] font-semibold hover:bg-[#E2ECE4] transition-colors"
                        >
                          <ClockIcon className="w-3.5 h-3.5" />
                          <span>Call Next Patient</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openPatientRecordModal(activePatientObj || { id: readyPatientQueue.patientId, name: readyPatientQueue.patientName })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2ECE4] bg-white text-[#1B3E2F] text-[11px] font-semibold hover:bg-[#EFF5EE] transition-colors"
                        >
                          <span>Review previous notes</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-3 bg-[#FAF9F5] border border-[#E6EEE8] rounded-xl px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-serif font-bold text-[#1B3E2F]">
                        No patients waiting in your queue right now.
                      </p>
                      <p className="text-xs text-[#5A6D62] mt-0.5">
                        Patients appear here once Front Desk checks them in for your appointments.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-4 min-w-0">
              {renderPatientAtAGlanceCard()}
            </div>
          </div>

          {/* ROW 2: DOCTOR'S APPOINTMENT CALENDAR (8 cols) | CARE TEAM (4 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 min-w-0">
              <DoctorAppointmentCalendar
                mode="compact"
                onViewFullCalendar={() => navigate('/doctor/schedule')}
                appointments={appointments}
                queue={queue}
                consultations={consultations}
                patients={patients}
                doctorName={user?.name || 'Treating Physician'}
                isSyncing={isSyncing}
                syncError={syncError}
                onRefresh={refreshOperationalData}
                onViewPatientProfile={openPatientRecordModal}
                onViewMedicalHistory={(pid) => {
                  setSelectedPatientId(pid)
                  navigate(`/doctor/medical-history?patientId=${encodeURIComponent(pid)}`)
                }}
                onOpenConsultation={(qItem) => handleStartConsultationClick(qItem, true)}
                onViewConsultationSummary={(c) => {
                  setSelectedConsultationModal(c)
                  setAddendumText('')
                  setAddendumError('')
                }}
                onUpdateAppointmentStatus={handleDoctorAppointmentStatus}
                onCancelAppointment={handleDoctorCancelAppointment}
              />
            </div>

            <div className="lg:col-span-4 min-w-0">
              <div className="bg-white rounded-2xl p-5 border border-[#E2ECE4] shadow-2xs h-full flex flex-col justify-between gap-3.5">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-2">
                    <UserGroupIcon className="w-4 h-4 text-[#1B3E2F]" />
                    <h4 className="text-base font-serif font-bold text-[#1B3E2F]">
                      Care team
                    </h4>
                  </div>

                  <div className="divide-y divide-[#EFF4F0]">
                    {frontDeskStaff.map((fd) => {
                      const initials = fd.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()
                      return (
                        <div key={fd.id} className="flex items-center justify-between text-xs py-2.5 first:pt-1 last:pb-1 gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-[#EFF5EE] border border-[#DCE6DF] flex items-center justify-center text-[#1B3E2F] font-semibold text-[11px] shrink-0">
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-[#1B3E2F] truncate">{fd.name}</div>
                              <div className="text-[11px] text-[#5A6D62] truncate">
                                Front Desk • {fd.department || 'Reception'}
                              </div>
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                            Active
                          </span>
                        </div>
                      )
                    })}

                    {fellowDoctors.map((doc) => {
                      const initials = doc.name.replace(/^Dr\.\s*/i, '').split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()
                      return (
                        <div key={doc.id} className="flex items-center justify-between text-xs py-2.5 first:pt-1 last:pb-1 gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-[#EFF5EE] border border-[#DCE6DF] flex items-center justify-center text-[#1B3E2F] font-semibold text-[11px] shrink-0">
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-[#1B3E2F] truncate">{doc.name}</div>
                              <div className="text-[11px] text-[#5A6D62] truncate">
                                {doc.department || 'OPD'} • {doc.specialty || 'Physician'}
                              </div>
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#4E6156] bg-[#F4F8F4] border border-[#DDE7E0] px-2 py-0.5 rounded-full shrink-0">
                            <span className={`w-1.5 h-1.5 rounded-full ${doc.activeQueueCount > 0 ? 'bg-amber-500' : 'bg-emerald-600'}`} />
                            {doc.activeQueueCount > 0 ? `${doc.activeQueueCount} in queue` : 'Available'}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setReceptionError('')
                    setShowReceptionModal(true)
                  }}
                  className="w-full py-2.5 rounded-xl border border-[#DCE6DF] bg-[#FAF9F5] text-[#1B3E2F] font-semibold text-xs hover:bg-[#EFF5EE] transition-colors flex items-center justify-center gap-2"
                >
                  <ChatBubbleLeftRightIcon className="w-4 h-4" />
                  <span>Message reception</span>
                </button>
              </div>
            </div>
          </div>

          {/* ROW 3: IMPORTANT NOTIFICATIONS */}
          <div className="bg-white rounded-2xl p-5 border border-[#E2ECE4] shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BellIcon className="w-4 h-4 text-[#1B3E2F]" />
                <h4 className="text-base font-serif font-bold text-[#1B3E2F]">
                  Important notifications
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {unreadNotificationCount} unread
                </span>
                {unreadNotificationCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllNotificationsRead()}
                    className="text-[11px] font-semibold text-[#1B3E2F] hover:underline"
                  >
                    Mark all read
                  </button>
                )}
              </div>
            </div>

            {notifications.length === 0 ? (
              <div className="py-3 text-center text-xs text-[#5A6D62] bg-[#FAF9F5] rounded-xl border border-dashed border-[#DDE7E0]">
                No new important notifications right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-48 overflow-y-auto pr-0.5">
                {notifications.slice(0, 6).map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => void markNotificationRead(n.id)}
                    className={`w-full text-left flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors text-xs ${
                      n.isRead
                        ? 'border-[#E6EEE8] bg-[#FAF9F5] opacity-75'
                        : n.type === 'cancellation'
                        ? 'border-[#F6C8C1] bg-[#FFF1EF] hover:bg-[#FFE6E2]'
                        : 'border-[#D4E6D9] bg-[#F1F8F3] hover:bg-[#E7F2EA]'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                        n.type === 'cancellation'
                          ? 'bg-[#C94A3E]'
                          : n.type === 'check_in'
                          ? 'bg-emerald-600'
                          : n.type === 'intercom'
                          ? 'bg-amber-500'
                          : 'bg-[#4E7AA8]'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-[#1B3E2F] truncate">{n.title}</div>
                      <p className="text-[11px] text-[#5A6D62] mt-0.5 leading-snug line-clamp-2">{n.message}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DEDICATED PAGE: TODAY'S SCHEDULE & FULL CALENDAR */}
      {section === 'schedule' && (
        <div className="space-y-6">
          <DoctorAppointmentCalendar
            mode="full"
            appointments={appointments}
            queue={queue}
            consultations={consultations}
            patients={patients}
            doctorName={user?.name || 'Treating Physician'}
            isSyncing={isSyncing}
            syncError={syncError}
            onRefresh={refreshOperationalData}
            onViewPatientProfile={openPatientRecordModal}
            onViewMedicalHistory={(pid) => {
              setSelectedPatientId(pid)
              navigate(`/doctor/medical-history?patientId=${encodeURIComponent(pid)}`)
            }}
            onOpenConsultation={(qItem) => handleStartConsultationClick(qItem, true)}
            onViewConsultationSummary={(c) => {
              setSelectedConsultationModal(c)
              setAddendumText('')
              setAddendumError('')
            }}
            onUpdateAppointmentStatus={handleDoctorAppointmentStatus}
            onCancelAppointment={handleDoctorCancelAppointment}
          />

          <div id="doctor-schedule-section" className="bg-white rounded-xl p-6 border border-pale-sage shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-xl font-serif font-bold text-forest-green">Doctor Schedule & Appointments</h3>
                <p className="text-xs text-text-secondary">Only visits assigned to {user?.name || 'you'} are shown.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="inline-flex p-1 rounded-lg bg-[#F5F8F6] border border-pale-sage">
                  {(['all', 'morning', 'afternoon', 'completed'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setActiveTab(t)}
                      className={`px-2.5 py-1 rounded-md font-medium capitalize transition-colors ${
                        activeTab === t ? 'bg-forest-green text-white shadow-xs' : 'text-text-secondary hover:text-forest-green'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="inline-flex p-1 rounded-lg bg-[#F5F8F6] border border-pale-sage">
                  {(
                    [
                      { id: 'all', label: 'All Dates' },
                      { id: 'today', label: 'Today' },
                      { id: 'week', label: 'This Week' },
                      { id: 'date', label: 'Pick Date' },
                    ] as const
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setScheduleDateFilter(d.id)}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        scheduleDateFilter === d.id
                          ? 'bg-forest-green text-white shadow-xs'
                          : 'text-text-secondary hover:text-forest-green'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
                {scheduleDateFilter === 'date' && (
                  <input
                    type="date"
                    aria-label="Filter schedule by specific date"
                    value={scheduleExactDate}
                    onChange={(e) => setScheduleExactDate(e.target.value)}
                    className="px-2.5 py-1 rounded-lg border border-pale-sage bg-white text-forest-green font-semibold"
                  />
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 text-xs">
              <div className="relative flex-1">
                <MagnifyingGlassIcon className="w-4 h-4 text-text-secondary absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={scheduleSearch}
                  onChange={(e) => setScheduleSearch(e.target.value)}
                  placeholder="Filter schedule by patient, type, or token..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-pale-sage bg-[#FAFBF9]"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <FunnelIcon className="w-4 h-4 text-text-secondary" />
                <select
                  value={scheduleStatusFilter}
                  onChange={(e) => setScheduleStatusFilter(e.target.value)}
                  className="p-2 rounded-lg border border-pale-sage bg-[#FAFBF9]"
                >
                  <option value="all">All Statuses</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="checked-in">Checked In</option>
                  <option value="in-progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>

            <div className="space-y-2.5">
              {scheduleVisits.length === 0 ? (
                <div className="py-10 text-center text-xs text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
                  No matching appointments found for your filters.
                </div>
              ) : (
                scheduleVisits.map((visit) => {
                  const qItem = queue.find((q) => q.appointmentId === visit.id)
                  const consult = consultations.find((c) => c.appointmentId === visit.id)
                  return (
                    <div
                      key={visit.id}
                      onClick={() => setSelectedPatientId(visit.patientId)}
                      className="p-4 rounded-xl border border-pale-sage/80 hover:bg-[#FAFBF9] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs cursor-pointer"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-forest-green text-sm">{visit.patientName}</span>
                          {visit.token ? <span className="font-mono text-xs bg-[#EFF5EE] px-2 py-0.5 rounded">{visit.token}</span> : null}
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getTriageBadgeMeta(visit.triageLevel).className}`}>
                            {getTriageBadgeMeta(visit.triageLevel).label}
                          </span>
                          {(visit.rescheduleCount || 0) > 0 && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                              Rescheduled
                            </span>
                          )}
                        </div>
                        <div className="text-text-secondary mt-0.5">
                          {visit.date} • {visit.time} • {visit.type} • {visit.room || user?.department || 'OPD'}
                        </div>
                        {visit.reason && <div className="text-[11px] text-stone-600 mt-1">Reason: {visit.reason}</div>}
                        {visit.triageSymptoms && (
                          <div className="text-[11px] text-amber-900 mt-0.5">
                            Symptoms: {visit.triageSymptoms}{visit.symptomDuration ? ` (${visit.symptomDuration})` : ''}
                          </div>
                        )}
                        {visit.notes && <div className="text-[11px] text-stone-500 mt-0.5">{visit.notes}</div>}
                      </div>

                      <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                        <select
                          aria-label={`Update triage for ${visit.patientName}`}
                          value={visit.triageLevel || 'routine'}
                          onChange={async (e) => {
                            const r = await updateAppointmentTriage(visit.id, {
                              triageLevel: e.target.value as TriageLevel,
                            })
                            if (r.success) notify(`Triage updated to ${e.target.value}.`)
                            else notify(r.error || 'Could not update triage.', true)
                          }}
                          className="px-2 py-1 rounded-lg border border-pale-sage bg-[#FAFBF9] text-[11px] font-semibold text-forest-green"
                        >
                          <option value="routine">Routine</option>
                          <option value="priority">Priority</option>
                          <option value="urgent">Urgent</option>
                          <option value="emergency">Emergency</option>
                        </select>
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                            visit.status === 'cancelled'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : visit.status === 'completed'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-stone-50 text-stone-700 border-stone-200'
                          }`}
                        >
                          {formatAppointmentStatusLabel(visit.status)}
                        </span>
                        {visit.status === 'scheduled' && (
                          <button
                            type="button"
                            onClick={() => void handleDoctorAppointmentStatus(visit.id, 'confirmed')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold hover:bg-emerald-100"
                          >
                            Confirm Visit
                          </button>
                        )}
                        {visit.status === 'checked-in' && (
                          <button
                            type="button"
                            onClick={() => void handleDoctorAppointmentStatus(visit.id, 'in-progress')}
                            className="px-2.5 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 font-semibold hover:bg-teal-100"
                          >
                            Mark In Progress
                          </button>
                        )}
                        {qItem && ['waiting', 'called', 'in-progress'].includes(qItem.status) && (
                          <button
                            type="button"
                            onClick={() => handleStartConsultationClick(qItem, false)}
                            className="px-3 py-1.5 rounded-lg bg-forest-green text-white font-semibold"
                          >
                            Open Consultation
                          </button>
                        )}
                        {consult && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedConsultationModal(consult)
                              setAddendumText('')
                              setAddendumError('')
                            }}
                            className="px-3 py-1.5 rounded-lg border border-pale-sage text-forest-green font-semibold bg-white"
                          >
                            View Notes
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openPatientRecordModal({ id: visit.patientId, name: visit.patientName })}
                          className="px-3 py-1.5 rounded-lg border border-pale-sage text-forest-green font-semibold bg-white hover:bg-[#EFF5EE]"
                        >
                          Patient Profile
                        </button>
                        {visit.status !== 'completed' && visit.status !== 'cancelled' && (
                          confirmCancelApptId === visit.id ? (
                            <button
                              type="button"
                              onClick={() => void handleDoctorCancelAppointment(visit.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-700 text-white font-semibold hover:bg-rose-800"
                            >
                              Yes, Cancel
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmCancelApptId(visit.id)}
                              className="px-2.5 py-1.5 rounded-lg border border-rose-300 text-rose-700 font-semibold bg-white hover:bg-rose-50"
                            >
                              Cancel
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* DEDICATED PAGE: MY PATIENTS */}
      {section === 'patients' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-xl p-6 border border-pale-sage shadow-sm space-y-4">
            <div>
              <h3 className="text-xl font-serif font-bold text-forest-green">Assigned Patient Roster ({filteredPatients.length})</h3>
              <p className="text-xs text-text-secondary">
                Patients assigned to your schedule, queue, or previous consultations.
              </p>
            </div>

            <div className="relative">
              <MagnifyingGlassIcon className="w-4 h-4 text-text-secondary absolute left-3 top-2.5" />
              <input
                type="text"
                value={patientSearch}
                onChange={(e) => setPatientSearch(e.target.value)}
                placeholder="Search by patient name, ID, phone, or ABHA ID..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-pale-sage bg-[#FAFBF9] text-xs"
              />
            </div>

            {filteredPatients.length === 0 ? (
              <div className="py-10 text-center text-xs text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
                No patients assigned to your care yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredPatients.map((p) => {
                  const pConsults = consultations.filter((c) => c.patientId === p.id && c.status !== 'draft')
                  return (
                    <div
                      key={p.id}
                      onClick={() => setSelectedPatientId(p.id)}
                      className={`p-4 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs cursor-pointer ${
                        selectedPatientId === p.id ? 'border-forest-green bg-[#FAFBF9]' : 'border-pale-sage/80 hover:bg-[#FAFBF9]'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-forest-green">{p.name}</span>
                          {p.abhaVerified && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                              <ShieldCheckIcon className="w-3 h-3" /> ABHA Verified
                            </span>
                          )}
                          {p.allergies && p.allergies.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                              <ExclamationTriangleIcon className="w-3 h-3" /> Allergy: {p.allergies[0]}
                            </span>
                          )}
                        </div>
                        <div className="text-text-secondary">
                          {p.age ? `${p.age} yrs • ` : ''}{p.gender} • {p.phone || 'No phone'} • {pConsults.length} signed consultation{pConsults.length === 1 ? '' : 's'}
                        </div>
                        <div className="text-[10px] font-mono text-stone-400">ID: {p.id}</div>
                      </div>

                      <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => openPatientRecordModal(p)}
                          className="px-3 py-1.5 rounded-lg bg-forest-green text-white font-semibold hover:bg-forest-green/90"
                        >
                          View EMR & History
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPatientId(p.id)
                            navigate(`/doctor/medical-history?patientId=${encodeURIComponent(p.id)}`)
                          }}
                          className="px-3 py-1.5 rounded-lg border border-pale-sage bg-white text-forest-green font-semibold hover:bg-[#EFF5EE]"
                        >
                          Medical History
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const activeQ = activeQueueList.find((q) => q.patientId === p.id)
                            loadPatientIntoConsultationForm({
                              patientId: p.id,
                              patientName: p.name,
                              queueId: activeQ?.id,
                              appointmentId: activeQ?.appointmentId,
                              token: activeQ?.token,
                              room: activeQ?.room,
                              reason: activeQ?.reason,
                            })
                            navigate(`/doctor/consultation-notes?patientId=${encodeURIComponent(p.id)}`)
                          }}
                          className="px-3 py-1.5 rounded-lg border border-pale-sage bg-white text-forest-green font-semibold hover:bg-[#EFF5EE]"
                        >
                          New Note
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="space-y-6">
            {renderPatientAtAGlanceCard()}
          </div>
        </div>
      )}

      {/* DEDICATED PAGE: ACTIVE CONSULTATION WORKSPACE */}
      {section === 'consultation' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-xl p-6 border border-pale-sage shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-pale-sage pb-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#EFF5EE] text-forest-green border border-pale-sage">
                  Active Consultation Workspace • {consultNotes.room || user?.department || 'OPD'}
                </span>
                <h3 className="text-xl font-serif font-bold text-forest-green mt-1">
                  {consultNotes.patientName ? `${consultNotes.patientName}${consultNotes.token ? ` (Token ${consultNotes.token})` : ''}` : 'Select a Patient to Begin'}
                </h3>
              </div>
              {activeQueueList.length > 0 && (
                <select
                  value={consultNotes.queueId || ''}
                  onChange={(e) => {
                    const q = activeQueueList.find((item) => item.id === e.target.value)
                    if (q) {
                      void handleStartConsultationClick(q, false)
                    }
                  }}
                  className="p-2 rounded-lg border border-pale-sage bg-[#FAFBF9] text-xs"
                >
                  <option value="">Switch queued patient...</option>
                  {activeQueueList.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.token} — {q.patientName} ({q.status})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {!consultNotes.patientId ? (
              <div className="py-10 text-center space-y-3 text-xs text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
                <p className="font-semibold text-forest-green text-sm">No active patient selected in consultation.</p>
                <p>Check in a patient via Front Desk or select one from your schedule / queue.</p>
                {activeQueueList.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleStartConsultationClick(activeQueueList[0], false)}
                    className="px-4 py-2 rounded-lg bg-forest-green text-white font-semibold"
                  >
                    Load Next Queued Patient ({activeQueueList[0].token})
                  </button>
                )}
              </div>
            ) : (
              renderConsultationForm(false)
            )}
          </div>

          <div className="space-y-6">
            {renderPatientAtAGlanceCard()}
          </div>
        </div>
      )}

      {/* DEDICATED PAGE: MEDICAL HISTORY */}
      {section === 'history' && (
        <div className="bg-white rounded-xl p-6 border border-pale-sage shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-xl font-serif font-bold text-forest-green">Patient Medical History</h3>
              <p className="text-xs text-text-secondary">Allergies, conditions, medications, and past consultations.</p>
            </div>
            {patients.length > 0 && (
              <select
                value={activePatientObj?.id || ''}
                onChange={(e) => setSelectedPatientId(e.target.value || null)}
                className="p-2 rounded-lg border border-pale-sage bg-[#FAFBF9] text-xs"
              >
                <option value="">Select patient...</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            )}
          </div>

          {!activePatientObj ? (
            <div className="py-10 text-center text-xs text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
              Select an assigned patient to view their complete medical history.
            </div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200">
                  <div className="font-bold text-amber-900 mb-1">Allergies & Clinical Alerts</div>
                  <p className="text-amber-950">
                    {activePatientObj.allergies && activePatientObj.allergies.length > 0
                      ? activePatientObj.allergies.join(', ')
                      : 'No allergies recorded'}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage">
                  <div className="font-bold text-forest-green mb-1">Existing Conditions & History</div>
                  <p className="text-stone-700">
                    {activePatientObj.medicalHistory && activePatientObj.medicalHistory.length > 0
                      ? activePatientObj.medicalHistory.join(', ')
                      : 'No chronic conditions recorded'}
                  </p>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-forest-green mb-2">Previous Diagnoses, Vitals & Prescriptions ({focusedPatientConsultations.length})</h4>
                {focusedPatientConsultations.length === 0 ? (
                  <div className="py-6 text-center text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
                    No past consultations saved for {activePatientObj.name}.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {focusedPatientConsultations.map((c) => (
                      <div key={c.id} className="p-4 rounded-xl border border-pale-sage bg-[#FAFBF9] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-forest-green">{c.doctorName}</span>
                          <span className="text-text-secondary">{c.date} • {c.status === 'draft' ? 'Draft' : 'Signed'}</span>
                        </div>
                        {c.diagnosis && <div><strong>Diagnosis:</strong> {c.diagnosis}</div>}
                        {c.prescription && <div><strong>Medications / Rx:</strong> <span className="font-mono">{c.prescription}</span></div>}
                        {c.vitals && <div><strong>Vitals:</strong> {c.vitals}</div>}
                        {c.followUpDate && <div><strong>Follow-up:</strong> {c.followUpDate}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* DEDICATED PAGE: CONSULTATION NOTES & DRAFTS */}
      {section === 'notes' && (
        <div className="bg-white rounded-xl p-6 border border-pale-sage shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-pale-sage pb-3">
            <div>
              <h3 className="text-xl font-serif font-bold text-forest-green">Consultation Notes & Drafts</h3>
              <p className="text-xs text-text-secondary">Create or update draft clinical notes saved in SQLite across sessions.</p>
            </div>
            {patients.length > 0 && (
              <select
                value={consultNotes.patientId || ''}
                onChange={(e) => {
                  const p = patients.find((item) => item.id === e.target.value)
                  if (p) {
                    loadPatientIntoConsultationForm({ patientId: p.id, patientName: p.name })
                  }
                }}
                className="p-2 rounded-lg border border-pale-sage bg-[#FAFBF9] text-xs"
              >
                <option value="">Select patient for note...</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            )}
          </div>

          {draftConsultationsList.length > 0 && (
            <div className="space-y-2 text-xs">
              <h4 className="font-bold text-forest-green uppercase tracking-wider text-[11px]">Saved Drafts ({draftConsultationsList.length})</h4>
              {draftConsultationsList.map((d) => (
                <div key={d.id} className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-forest-green">{d.patientName}</div>
                    <div className="text-text-secondary">{d.diagnosis || d.chiefComplaint || 'Draft clinical note'} • {d.date}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      loadPatientIntoConsultationForm({
                        patientId: d.patientId,
                        patientName: d.patientName,
                        appointmentId: d.appointmentId,
                        draft: d,
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-forest-green text-white font-semibold inline-flex items-center gap-1"
                  >
                    <PencilSquareIcon className="w-3.5 h-3.5" />
                    Resume Draft
                  </button>
                </div>
              ))}
            </div>
          )}

          {consultNotes.patientId ? (
            renderConsultationForm(false)
          ) : (
            <div className="py-8 text-center text-xs text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
              Choose one of your patients above (or click Resume Draft) to write and save consultation notes.
            </div>
          )}
        </div>
      )}

      {/* DEDICATED PAGE: COMPLETED CONSULTATIONS */}
      {section === 'completed' && (
        <div className="bg-white rounded-xl p-6 border border-pale-sage shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-xl font-serif font-bold text-forest-green">Completed Consultations ({completedSearchFiltered.length})</h3>
              <p className="text-xs text-text-secondary">Signed records are locked to prevent accidental edits; clinical addendums remain audited.</p>
            </div>
            <div className="relative w-full sm:w-72 text-xs">
              <MagnifyingGlassIcon className="w-4 h-4 text-text-secondary absolute left-3 top-2.5" />
              <input
                type="text"
                value={completedSearch}
                onChange={(e) => setCompletedSearch(e.target.value)}
                placeholder="Search by patient or diagnosis..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-pale-sage bg-[#FAFBF9]"
              />
            </div>
          </div>

          {completedSearchFiltered.length === 0 ? (
            <div className="py-10 text-center text-xs text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
              No completed consultations recorded yet.
            </div>
          ) : (
            <div className="space-y-3">
              {completedSearchFiltered.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl border border-pale-sage/80 bg-[#FAFBF9] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-forest-green">{c.patientName}</span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full">
                        <LockClosedIcon className="w-3 h-3" /> Signed
                      </span>
                    </div>
                    <div className="text-stone-700"><strong>Diagnosis:</strong> {c.diagnosis || 'Recorded'}</div>
                    <div className="text-text-secondary">
                      {c.date}{c.followUpDate ? ` • Follow-up: ${c.followUpDate}` : ''}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedConsultationModal(c)
                        setAddendumText('')
                        setAddendumError('')
                      }}
                      className="px-3 py-1.5 rounded-lg bg-forest-green text-white font-semibold"
                    >
                      Open Saved Record
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* DEDICATED PAGE: MY PROFILE */}
      {section === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-xl p-6 border border-pale-sage shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-pale-sage pb-4">
              <div className="flex items-center gap-3.5">
                {renderDoctorPortrait(user?.name || 'Treating Physician', 'w-14 h-14', 'text-xl')}
                <div>
                  <h3 className="text-xl font-serif font-bold text-forest-green">{user?.name || 'Treating Physician'}</h3>
                  <p className="text-xs text-text-secondary">
                    {user?.specialty || 'Clinical Consultation'} • {user?.department || 'OPD'} • {activeClinic}
                  </p>
                </div>
              </div>
              {!isEditingProfilePage && (
                <button
                  type="button"
                  onClick={() => {
                    setProfilePageForm({
                      name: user?.name || '',
                      phone: user?.phone || '',
                      specialty: user?.specialty || '',
                      department: user?.department || '',
                    })
                    setProfilePageFeedback(null)
                    setIsEditingProfilePage(true)
                  }}
                  className="px-4 py-2 rounded-lg bg-forest-green text-white text-xs font-semibold hover:bg-forest-green/90 inline-flex items-center gap-1.5 self-start"
                >
                  <PencilSquareIcon className="w-4 h-4" />
                  <span>Edit Profile</span>
                </button>
              )}
            </div>

            {profilePageFeedback && (
              <div
                className={`p-3 rounded-lg border text-xs font-semibold ${
                  profilePageFeedback.isError
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {profilePageFeedback.text}
              </div>
            )}

            {!isEditingProfilePage ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">Full Name</span>
                  <div className="font-bold text-sm text-forest-green">{user?.name || '—'}</div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">Registered Email</span>
                  <div className="font-bold text-sm text-forest-green">{user?.email || '—'}</div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">Contact Number</span>
                  <div className="font-bold text-sm text-forest-green">{user?.phone || 'Not provided'}</div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">Specialization</span>
                  <div className="font-bold text-sm text-forest-green">{user?.specialty || 'Not recorded'}</div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">Department / OPD Room</span>
                  <div className="font-bold text-sm text-forest-green">{user?.department || 'Not assigned'}</div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">Active Clinic</span>
                  <div className="font-bold text-sm text-forest-green">{activeClinic}</div>
                </div>
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  setProfilePageBusy(true)
                  setProfilePageFeedback(null)
                  const res = await updateUserProfile({
                    name: profilePageForm.name.trim(),
                    phone: profilePageForm.phone.trim(),
                    specialty: profilePageForm.specialty.trim(),
                    department: profilePageForm.department.trim(),
                  })
                  setProfilePageBusy(false)
                  if (!res.success) {
                    setProfilePageFeedback({ text: res.error || 'Could not update profile.', isError: true })
                    return
                  }
                  setProfilePageFeedback({ text: 'Doctor profile updated in database.' })
                  setIsEditingProfilePage(false)
                }}
                className="space-y-4 text-xs"
              >
                <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#FAFBF9] border border-pale-sage">
                  {renderDoctorPortrait(
                    profilePageForm.name || user?.name || 'Treating Physician',
                    'w-16 h-16',
                    'text-2xl'
                  )}
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
                      Clinician Portrait
                    </div>
                    <div className="font-serif font-bold text-sm text-forest-green truncate mt-0.5">
                      {profilePageForm.name || user?.name || 'Treating Physician'}
                    </div>
                    <div className="text-[11px] text-text-secondary truncate">
                      {profilePageForm.specialty || user?.specialty || 'Clinical Consultation'} • {profilePageForm.department || user?.department || 'OPD'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-text-secondary mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={profilePageForm.name}
                      onChange={(e) => setProfilePageForm({ ...profilePageForm, name: e.target.value })}
                      className="w-full p-2.5 rounded-lg border border-pale-sage bg-[#FAFBF9]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-text-secondary mb-1">Contact Number</label>
                    <input
                      type="text"
                      value={profilePageForm.phone}
                      onChange={(e) => setProfilePageForm({ ...profilePageForm, phone: e.target.value })}
                      className="w-full p-2.5 rounded-lg border border-pale-sage bg-[#FAFBF9]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-text-secondary mb-1">Specialization</label>
                    <input
                      type="text"
                      value={profilePageForm.specialty}
                      onChange={(e) => setProfilePageForm({ ...profilePageForm, specialty: e.target.value })}
                      className="w-full p-2.5 rounded-lg border border-pale-sage bg-[#FAFBF9]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-text-secondary mb-1">Department / OPD Room</label>
                    <input
                      type="text"
                      value={profilePageForm.department}
                      onChange={(e) => setProfilePageForm({ ...profilePageForm, department: e.target.value })}
                      className="w-full p-2.5 rounded-lg border border-pale-sage bg-[#FAFBF9]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingProfilePage(false)
                      setProfilePageFeedback(null)
                    }}
                    className="px-4 py-2 rounded-lg border border-pale-sage text-text-secondary font-semibold hover:bg-stone-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={profilePageBusy}
                    className="px-5 py-2 rounded-lg bg-forest-green text-white font-semibold hover:bg-forest-green/90 disabled:opacity-50"
                  >
                    {profilePageBusy ? 'Saving...' : 'Save Profile Changes'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="space-y-6">
            <div className="bg-[#FAFBF9] rounded-xl p-6 border border-pale-sage shadow-sm space-y-3 text-xs">
              <div className="flex items-center gap-2 text-forest-green font-serif font-bold text-base">
                <IdentificationIcon className="w-5 h-5" />
                <span>Clinical Activity Summary</span>
              </div>
              <div className="space-y-2 pt-2 border-t border-pale-sage">
                <div className="flex justify-between">
                  <span className="text-text-secondary">Assigned Patients:</span>
                  <span className="font-bold text-forest-green">{patients.length}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-secondary">Upcoming Appointments:</span>
                  <span className="font-bold text-forest-green">{doctorUpcomingVisits.length}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-secondary">Signed Consultations:</span>
                  <span className="font-bold text-forest-green">{completedConsultationsList.length}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-secondary">Active Draft Notes:</span>
                  <span className="font-bold text-forest-green">{draftConsultationsList.length}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Interactive Consultation Notes & Diagnosis */}
      <AnimatePresence>
        {showConsultationModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 md:p-8 border border-pale-sage shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-pale-sage pb-4 mb-5">
                <div>
                  <span className="text-xs font-semibold text-forest-green uppercase tracking-wider bg-pale-sage/70 px-2.5 py-0.5 rounded-full">
                    Active Clinical Consultation • {consultNotes.room || user?.department || 'OPD'}
                  </span>
                  <h2 className="text-2xl font-serif font-bold text-forest-green mt-1">
                    {consultNotes.patientName || 'Patient'} {consultNotes.token ? `(Token ${consultNotes.token})` : ''}
                  </h2>
                </div>
                <button type="button" onClick={() => setShowConsultationModal(false)} className="text-stone-400 hover:text-stone-600">
                  <XMarkIcon className="w-6 h-6" />
                </button>
              </div>
              {renderConsultationForm(true)}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal: View Patient Record */}
      <AnimatePresence>
        {showRecordModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl max-w-lg w-full p-6 border border-pale-sage shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-pale-sage pb-3 mb-4">
                <h3 className="text-xl font-serif font-bold text-forest-green">
                  EMR Medical Record: {showRecordModal.name || 'Patient'}
                </h3>
                <button type="button" onClick={() => setShowRecordModal(null)} className="text-stone-400 hover:text-stone-600">
                  <XMarkIcon className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 text-xs max-h-[65vh] overflow-y-auto pr-1">
                <div className="p-3 rounded-lg bg-[#FAFBF9] border border-pale-sage">
                  <div className="font-semibold text-forest-green mb-1">ABHA Health Profile (India)</div>
                  <div className="text-text-secondary">ABHA ID: {showRecordModal.abhaId || 'Not provided'}</div>
                  <div className="text-text-secondary">
                    Verification: {showRecordModal.abhaVerified ? 'Verified with ABDM' : 'Not verified'}
                  </div>
                </div>

                <div>
                  <span className="font-semibold text-stone-800 block mb-1">Recorded Allergies & History</span>
                  <p className="text-text-secondary">
                    Allergies: {(showRecordModal.allergies && showRecordModal.allergies.length > 0) ? showRecordModal.allergies.join(', ') : 'None recorded'}
                  </p>
                  <p className="text-text-secondary mt-0.5">
                    History: {(showRecordModal.medicalHistory && showRecordModal.medicalHistory.length > 0) ? showRecordModal.medicalHistory.join(', ') : 'None recorded'}
                  </p>
                </div>

                {recordError && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                    {recordError}
                  </div>
                )}

                <div>
                  <span className="font-semibold text-stone-800 block mb-1">Past Consultations ({recordConsultations.length})</span>
                  {recordLoading ? (
                    <p className="text-text-secondary py-2">Loading clinical history...</p>
                  ) : recordConsultations.length === 0 ? (
                    <p className="text-text-secondary p-2.5 rounded-lg border border-pale-sage bg-white">
                      No past consultation records saved for this patient yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {recordConsultations.map((c) => (
                        <div key={c.id} className="p-2.5 rounded-lg border border-pale-sage bg-white space-y-1">
                          <div className="flex justify-between font-semibold text-forest-green">
                            <span>{c.doctorName}</span>
                            <span className="text-text-secondary">{c.date}</span>
                          </div>
                          {c.diagnosis && <div><strong>Diagnosis:</strong> {c.diagnosis}</div>}
                          {c.prescription && <div><strong>Prescription:</strong> {c.prescription}</div>}
                          {c.vitals && <div><strong>Vitals:</strong> {c.vitals}</div>}
                          {c.followUpDate && <div><strong>Follow-up:</strong> {c.followUpDate}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowRecordModal(null)}
                  className="px-4 py-2 rounded-lg bg-forest-green text-white text-xs font-medium hover:bg-forest-green/90"
                >
                  Close Record
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal: Completed / Saved Consultation Summary + Audited Addendum */}
      <AnimatePresence>
        {selectedConsultationModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl max-w-lg w-full p-6 border border-pale-sage shadow-2xl space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-pale-sage pb-3">
                <div>
                  <h3 className="text-xl font-serif font-bold text-forest-green">
                    Consultation Summary • {selectedConsultationModal.patientName}
                  </h3>
                  <p className="text-[11px] text-text-secondary">
                    {selectedConsultationModal.date} • Signed by {selectedConsultationModal.doctorName}
                  </p>
                </div>
                <button type="button" onClick={() => setSelectedConsultationModal(null)} className="text-stone-400 hover:text-stone-600">
                  <XMarkIcon className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
                {selectedConsultationModal.chiefComplaint && (
                  <div><strong>Chief Complaint:</strong> {selectedConsultationModal.chiefComplaint}</div>
                )}
                {selectedConsultationModal.vitals && (
                  <div><strong>Vitals:</strong> {selectedConsultationModal.vitals}</div>
                )}
                <div><strong>Diagnosis:</strong> {selectedConsultationModal.diagnosis || '—'}</div>
                {selectedConsultationModal.observations && (
                  <div><strong>Observations:</strong> {selectedConsultationModal.observations}</div>
                )}
                <div><strong>Prescription:</strong> <span className="font-mono">{selectedConsultationModal.prescription || 'None'}</span></div>
                {selectedConsultationModal.treatmentRecommendations && (
                  <div><strong>Treatment Plan:</strong> {selectedConsultationModal.treatmentRecommendations}</div>
                )}
                {selectedConsultationModal.labOrders && (
                  <div><strong>Lab / Referrals:</strong> {selectedConsultationModal.labOrders}</div>
                )}
                {selectedConsultationModal.followUpDate && (
                  <div><strong>Follow-up Date:</strong> {selectedConsultationModal.followUpDate}</div>
                )}
                {selectedConsultationModal.notes && (
                  <div className="p-2.5 rounded-lg bg-[#FAFBF9] border border-pale-sage whitespace-pre-line">
                    <strong>Notes & Addendums:</strong>{'\n'}{selectedConsultationModal.notes}
                  </div>
                )}
              </div>

              {selectedConsultationModal.status !== 'draft' && (
                <div className="pt-3 border-t border-pale-sage space-y-2">
                  <label className="block font-semibold text-forest-green">Add Authorized Clinical Addendum</label>
                  <textarea
                    rows={2}
                    value={addendumText}
                    onChange={(e) => setAddendumText(e.target.value)}
                    placeholder="Append follow-up clarification without modifying original signed diagnosis..."
                    className="w-full p-2.5 rounded-lg border border-pale-sage"
                  />
                  {addendumError && <p className="text-rose-700 font-medium">{addendumError}</p>}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={addendumBusy || !addendumText.trim()}
                      onClick={async () => {
                        setAddendumBusy(true)
                        setAddendumError('')
                        const res = await updateConsultationRecord(selectedConsultationModal.id, {
                          addendumNote: addendumText.trim(),
                        })
                        setAddendumBusy(false)
                        if (!res.success || !res.data) {
                          setAddendumError(res.error || 'Could not append addendum.')
                          return
                        }
                        setSelectedConsultationModal(res.data)
                        setAddendumText('')
                        notify('Clinical addendum appended & audited.')
                      }}
                      className="px-4 py-2 rounded-lg bg-forest-green text-white font-semibold disabled:opacity-50"
                    >
                      {addendumBusy ? 'Saving...' : 'Save Addendum'}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal: View Intake Form */}
      <AnimatePresence>
        {showIntakeModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl max-w-md w-full p-6 border border-pale-sage shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-pale-sage pb-3 mb-4">
                <h3 className="text-xl font-serif font-bold text-forest-green">Reception Intake Summary</h3>
                <button type="button" onClick={() => setShowIntakeModal(null)} className="text-stone-400 hover:text-stone-600">
                  <XMarkIcon className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 text-xs text-stone-700">
                <div className="p-3 rounded-lg bg-[#FAFBF9] border border-pale-sage space-y-1">
                  <div><strong>Patient:</strong> {showIntakeModal.name || 'Patient'}</div>
                  <div><strong>Check-in Time:</strong> {showIntakeModal.arrivalTime || 'Recorded at reception'}</div>
                  <div><strong>ABHA Status:</strong> {showIntakeModal.abhaVerified ? 'Verified with ABDM' : 'Self-declared / not verified'}</div>
                  <div><strong>Primary Concern:</strong> {showIntakeModal.reason || 'Outpatient consultation'}</div>
                </div>
              </div>

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowIntakeModal(null)}
                  className="px-4 py-2 rounded-lg bg-forest-green text-white text-xs font-medium hover:bg-forest-green/90"
                >
                  Close Intake
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal: Message Reception (Persisted via SQLite notifications) */}
      <AnimatePresence>
        {showReceptionModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl max-w-md w-full p-6 border border-pale-sage shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-pale-sage pb-3 mb-4">
                <h3 className="text-xl font-serif font-bold text-forest-green">Message Front Desk</h3>
                <button type="button" onClick={() => setShowReceptionModal(false)} className="text-stone-400 hover:text-stone-600">
                  <XMarkIcon className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <p className="text-text-secondary">
                  Send intercom notification to {frontDeskStaff[0]?.name || 'Front Desk Reception'}:
                </p>
                <textarea
                  rows={3}
                  value={receptionMsg}
                  onChange={(e) => setReceptionMsg(e.target.value)}
                  placeholder="e.g. Please send next patient to Room 02 in 5 minutes..."
                  className="w-full p-3 rounded-lg border border-pale-sage bg-white text-xs"
                />

                {receptionError && (
                  <p className="text-rose-700 font-medium">{receptionError}</p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowReceptionModal(false)}
                    className="px-4 py-2 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={receptionBusy}
                    onClick={async () => {
                      const msgText = receptionMsg.trim() || 'Ready for next patient.'
                      setReceptionBusy(true)
                      setReceptionError('')
                      const res = await sendIntercomMessage({
                        recipientRole: 'frontdesk',
                        title: `Intercom from ${user?.name || 'Doctor'}`,
                        message: msgText,
                      })
                      setReceptionBusy(false)
                      if (!res.success) {
                        setReceptionError(res.error || 'Failed to send message to front desk.')
                        return
                      }
                      notify(`Intercom sent to front desk: ${msgText}`)
                      setReceptionMsg('')
                      setShowReceptionModal(false)
                    }}
                    className="px-4 py-2 rounded-lg bg-forest-green text-white font-medium hover:bg-forest-green/90 disabled:opacity-50"
                  >
                    {receptionBusy ? 'Sending...' : 'Send Message'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  )
}

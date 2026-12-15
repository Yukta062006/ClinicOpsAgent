import React, { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { 
  CalendarIcon,
  DocumentTextIcon,
  SparklesIcon,
  ClockIcon,
  ChevronRightIcon,
  XMarkIcon,
  ChatBubbleLeftRightIcon,
  MapPinIcon,
  InformationCircleIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  ArrowTopRightOnSquareIcon,
  IdentificationIcon,
  ShieldCheckIcon,
  SpeakerWaveIcon,
  LanguageIcon,
  ArrowPathIcon,
  ArrowDownTrayIcon,
  QrCodeIcon,
  MagnifyingGlassIcon,
  ExclamationTriangleIcon,
  UserGroupIcon
} from '@heroicons/react/24/outline'
import {
  useData,
  Appointment,
  formatAppointmentStatusLabel,
  formatAppointmentTime12h,
  to24hTime,
} from '../context/DataContext'
import { apiAbha, AbhaStatus, AbhaProfileData, AbhaOtpSystem, DoctorSlot } from '../utils/api'
import {
  COMMON_SYMPTOM_OPTIONS,
  SYMPTOM_DURATION_OPTIONS,
  TriageLevel,
  evaluateAppointmentTriage,
  getTriageBadgeMeta,
} from '../utils/triage'
import { announcePatientCalling } from '../utils/speechAnnouncer'
import drPratikSharmaImg from '../assets/dr-pratik-sharma.jpg'

export default function PatientDashboard() {
  const navigate = useNavigate()
  const location = useLocation()
  const { 
    currentPatient, 
    appointments, 
    queue, 
    doctors,
    user,
    addAppointment,
    rescheduleAppointment,
    cancelAppointment,
    getDoctorAvailability,
    consultations,
    userPoints,
    gamePoints,
    learningPoints,
    lessons,
    gamePlayCounts,
    updatePatient,
    setUser
  } = useData()

  // ABHA Linking modal state for existing patient linking ABHA later
  const [isLinkAbhaOpen, setIsLinkAbhaOpen] = useState(false)
  const [linkIdType, setLinkIdType] = useState<'abha-number' | 'abha-address'>('abha-number')
  const [linkOtpSystem, setLinkOtpSystem] = useState<AbhaOtpSystem>('aadhaar')
  const [linkAbhaNumber, setLinkAbhaNumber] = useState('')
  const [linkAbhaAddress, setLinkAbhaAddress] = useState('')
  const [linkAbhaOtp, setLinkAbhaOtp] = useState('')
  const [linkAbhaChallengeId, setLinkAbhaChallengeId] = useState('')
  const [linkMaskedAbha, setLinkMaskedAbha] = useState('')
  const [linkAbhaStep, setLinkAbhaStep] = useState<'input' | 'otp' | 'success'>('input')
  const [linkAbhaStatus, setLinkAbhaStatus] = useState<AbhaStatus | null>(null)
  const [linkAbhaBusy, setLinkAbhaBusy] = useState(false)
  const [linkAbhaError, setLinkAbhaError] = useState('')
  const [linkAbhaSuccessMsg, setLinkAbhaSuccessMsg] = useState('')
  const [linkResendCooldown, setLinkResendCooldown] = useState(0)
  const [linkResendCount, setLinkResendCount] = useState(0)

  // Verified ABHA Profile state fetched from backend
  const [abhaProfileData, setAbhaProfileData] = useState<AbhaProfileData | null>(null)
  const [abhaProfileLoading, setAbhaProfileLoading] = useState(false)
  const [isAbhaProfileModalOpen, setIsAbhaProfileModalOpen] = useState(false)

  // ABHA Card & QR Code modal state (CRT_ABHA_114 & CRT_ABHA_115)
  const [isAbhaCardModalOpen, setIsAbhaCardModalOpen] = useState(false)
  const [abhaCardLoading, setAbhaCardLoading] = useState(false)
  const [abhaCardBase64, setAbhaCardBase64] = useState<string | null>(null)
  const [abhaCardMime, setAbhaCardMime] = useState('image/png')
  const [abhaQrBase64, setAbhaQrBase64] = useState<string | null>(null)
  const [abhaQrMime, setAbhaQrMime] = useState('image/png')
  const [abhaCardError, setAbhaCardError] = useState('')

  useEffect(() => {
    if (linkResendCooldown <= 0) return
    const timer = setInterval(() => {
      setLinkResendCooldown((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [linkResendCooldown])

  useEffect(() => {
    let isCancelled = false
    apiAbha.status().then((res) => {
      if (!isCancelled && res.success && res.data) {
        setLinkAbhaStatus(res.data)
      }
    }).catch(() => {})

    const token = localStorage.getItem('clinicops_token')
    if (token && user?.role === 'patient') {
      apiAbha.getProfile(token).then((res) => {
        if (!isCancelled && res.success && res.data) {
          setAbhaProfileData(res.data)
        }
      }).catch(() => {})
    }
    return () => { isCancelled = true }
  }, [user?.id, user?.abhaVerified])

  const formatAbhaInput = (val: string) => {
    const raw = val.replace(/[^0-9]/g, '').slice(0, 14)
    let formatted = ''
    if (raw.length > 0) formatted += raw.slice(0, 2)
    if (raw.length > 2) formatted += '-' + raw.slice(2, 6)
    if (raw.length > 6) formatted += '-' + raw.slice(6, 10)
    if (raw.length > 10) formatted += '-' + raw.slice(10, 14)
    return formatted || raw
  }

  const [patientLang, setPatientLang] = useState<'en' | 'hi' | 'mr' | 'bn'>(() => {
    return currentPatient?.preferredLanguage || 'en'
  })
  const [isAnnouncingToken, setIsAnnouncingToken] = useState(false)

  const handleSelectLanguage = (lang: 'en' | 'hi' | 'mr' | 'bn') => {
    setPatientLang(lang)
    if (currentPatient) {
      updatePatient({
        ...currentPatient,
        preferredLanguage: lang
      })
    }
  }

  const handleHearToken = () => {
    const tokenToHear = patientQueueItem?.token || activeAppt?.token
    if (!tokenToHear) return
    setIsAnnouncingToken(true)
    announcePatientCalling({
      token: tokenToHear,
      patientName: currentPatient?.name || user?.name || 'Patient',
      room: patientQueueItem?.room || activeAppt?.room || 'Room 02',
      language: patientLang,
      onEnd: () => setIsAnnouncingToken(false)
    }).finally(() => {
      setTimeout(() => setIsAnnouncingToken(false), 3000)
    })
  }

  const handleRequestLinkOtp = async () => {
    setLinkAbhaError('')
    let identifier = ''
    if (linkIdType === 'abha-number') {
      const clean = linkAbhaNumber.replace(/[^0-9]/g, '')
      if (clean.length !== 14) {
        setLinkAbhaError('Please enter a valid 14-digit ABHA number (format: XX-XXXX-XXXX-XXXX).')
        return
      }
      identifier = linkAbhaNumber.trim()
    } else {
      const trimmed = linkAbhaAddress.trim().toLowerCase()
      if (!/^[\w.\-]{3,64}@(abha|sbx|ndhm)$/i.test(trimmed)) {
        setLinkAbhaError('Please enter a valid ABHA address (e.g. name@sbx or name@abdm).')
        return
      }
      identifier = trimmed
    }

    setLinkAbhaBusy(true)
    try {
      const token = localStorage.getItem('clinicops_token') || ''
      const res = await apiAbha.requestLinkOtp(token, {
        identifier,
        loginMethod: linkIdType,
        otpSystem: linkOtpSystem,
      })
      if (!res.success || !res.data) {
        setLinkAbhaError(res.error || 'Failed to request OTP from ABDM.')
        return
      }
      setLinkAbhaChallengeId(res.data.challengeId)
      setLinkMaskedAbha(res.data.maskedAbha || identifier)
      setLinkAbhaStep('otp')
      setLinkResendCooldown(60)
      setLinkResendCount(0)
    } catch (err: any) {
      setLinkAbhaError(err?.message || 'Error communicating with ABDM service.')
    } finally {
      setLinkAbhaBusy(false)
    }
  }

  const handleResendLinkOtp = async () => {
    if (linkResendCooldown > 0 || linkResendCount >= 3 || !linkAbhaChallengeId) return
    setLinkAbhaBusy(true)
    setLinkAbhaError('')
    try {
      const res = await apiAbha.resendOtp(linkAbhaChallengeId)
      if (res.success && res.data) {
        setLinkResendCooldown(60)
        setLinkResendCount(res.data.resendCount)
      } else {
        setLinkAbhaError(res.error || 'Failed to resend OTP.')
      }
    } catch (err: any) {
      setLinkAbhaError(err?.message || 'Error communicating with ABDM service.')
    } finally {
      setLinkAbhaBusy(false)
    }
  }

  const handleRefreshAbhaProfile = async () => {
    setAbhaProfileLoading(true)
    try {
      const token = localStorage.getItem('clinicops_token') || ''
      const res = await apiAbha.getProfile(token, true)
      if (res.success && res.data) {
        setAbhaProfileData(res.data)
      }
    } finally {
      setAbhaProfileLoading(false)
    }
  }

  const handleOpenAbhaCard = async () => {
    setIsAbhaCardModalOpen(true)
    setAbhaCardLoading(true)
    setAbhaCardError('')
    setAbhaCardBase64(null)
    setAbhaQrBase64(null)
    try {
      const token = localStorage.getItem('clinicops_token') || ''
      const [cardRes, qrRes] = await Promise.all([
        apiAbha.getAbhaCard(token),
        apiAbha.getAbhaQrCode(token),
      ])
      if (cardRes.success && cardRes.data) {
        setAbhaCardBase64(cardRes.data.cardBase64)
        setAbhaCardMime(cardRes.data.mimeType || 'image/png')
      } else if (cardRes.error) {
        setAbhaCardError(cardRes.error)
      }
      if (qrRes.success && qrRes.data) {
        setAbhaQrBase64(qrRes.data.qrBase64)
        setAbhaQrMime(qrRes.data.mimeType || 'image/png')
      }
    } catch (err: any) {
      setAbhaCardError(err?.message || 'Failed to retrieve ABHA Card from ABDM.')
    } finally {
      setAbhaCardLoading(false)
    }
  }

  const handleDownloadAbhaCard = () => {
    if (!abhaCardBase64) return
    const ext = abhaCardMime.includes('svg') ? 'svg' : abhaCardMime.includes('pdf') ? 'pdf' : 'png'
    const a = document.createElement('a')
    a.href = `data:${abhaCardMime};base64,${abhaCardBase64}`
    a.download = `ABHA_Card_${(currentPatient?.name || 'patient').replace(/\s+/g, '_')}.${ext}`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }

  const handleVerifyLinkOtp = async () => {
    setLinkAbhaError('')
    if (!/^\d{6}$/.test(linkAbhaOtp.trim())) {
      setLinkAbhaError('Please enter the 6-digit OTP sent by ABDM.')
      return
    }

    setLinkAbhaBusy(true)
    try {
      const token = localStorage.getItem('clinicops_token') || ''
      const res = await apiAbha.verifyLinkOtp(token, linkAbhaChallengeId, linkAbhaOtp.trim())
      if (!res.success || !res.data) {
        setLinkAbhaError(res.error || 'ABDM rejected this OTP. Please try again.')
        return
      }

      if (res.data.user) {
        setUser(res.data.user)
      }
      const verifiedMasked = res.data.abha?.masked || res.data.user?.abhaId || linkAbhaNumber.trim()
      updatePatient({
        ...currentPatient,
        abhaId: verifiedMasked,
        abhaAddress: res.data.abha?.abhaAddress || res.data.user?.abhaAddress || currentPatient.abhaAddress,
        abhaVerified: true,
      })
      apiAbha.getProfile(token).then((pRes) => {
        if (pRes.success && pRes.data) setAbhaProfileData(pRes.data)
      }).catch(() => {})

      setLinkAbhaStep('success')
      setLinkAbhaSuccessMsg('ABHA account verified via ABDM and linked to your ClinicOps patient profile!')
    } catch (err: any) {
      setLinkAbhaError(err?.message || 'Error verifying OTP.')
    } finally {
      setLinkAbhaBusy(false)
    }
  }

  // Modals state
  const [selectedAppt, setSelectedAppt] = useState<Appointment | null>(null)
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false)
  const [isDoctorDirectoryOpen, setIsDoctorDirectoryOpen] = useState(false)
  const [isAllAppointmentsOpen, setIsAllAppointmentsOpen] = useState(false)
  const [apptHistoryFilter, setApptHistoryFilter] = useState<'all' | 'upcoming' | 'completed' | 'cancelled' | 'rescheduled'>('all')
  const [doctorSearchQuery, setDoctorSearchQuery] = useState('')
  const [doctorDeptFilter, setDoctorDeptFilter] = useState('all')
  const [directoryDate, setDirectoryDate] = useState(() => new Date().toISOString().split('T')[0])
  const [directorySlotsByDoc, setDirectorySlotsByDoc] = useState<Record<string, DoctorSlot[]>>({})
  const [directorySlotsLoading, setDirectorySlotsLoading] = useState<string | null>(null)
  const [isRecordsModalOpen, setIsRecordsModalOpen] = useState(false)
  const [isReschedulingModalOpen, setIsReschedulingModalOpen] = useState(false)
  const [isMessageModalOpen, setIsMessageModalOpen] = useState(false)
  const [messageText, setMessageText] = useState('')
  const [messageSent, setMessageSent] = useState(false)
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const notifyPatient = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMsg({ type, text })
    setTimeout(() => setToastMsg(null), 4500)
  }

  // Booking & Triage Form State (backed by SQLite doctors, live slot availability & 24h HH:MM slot format)
  const todayStr = new Date().toISOString().split('T')[0]
  const [bookDoctorId, setBookDoctorId] = useState('')
  const [bookType, setBookType] = useState('Family Medicine Follow-up')
  const [bookDate, setBookDate] = useState(todayStr)
  const [bookTime, setBookTime] = useState('09:45')
  const [bookReason, setBookReason] = useState('')
  const [bookSymptoms, setBookSymptoms] = useState<string[]>([])
  const [bookDuration, setBookDuration] = useState<string>('1–3 days')
  const [bookMedicalHistory, setBookMedicalHistory] = useState('')
  const [bookUrgency, setBookUrgency] = useState<TriageLevel>('routine')
  const [bookSlots, setBookSlots] = useState<DoctorSlot[]>([])
  const [bookSlotsLoading, setBookSlotsLoading] = useState(false)
  const [bookingBusy, setBookingBusy] = useState(false)
  const [bookingError, setBookingError] = useState('')

  useEffect(() => {
    if (!bookDoctorId && doctors.length > 0) {
      setBookDoctorId(doctors[0].id)
    }
  }, [doctors, bookDoctorId])

  // Load real doctor slot availability when booking modal inputs change
  useEffect(() => {
    if (!isBookingModalOpen || !bookDoctorId || !bookDate || typeof getDoctorAvailability !== 'function') return
    let cancelled = false
    setBookSlotsLoading(true)
    getDoctorAvailability(bookDoctorId, bookDate)
      .then((res) => {
        if (cancelled) return
        if (res.success && Array.isArray(res.data?.slots)) {
          setBookSlots(res.data.slots)
        } else {
          setBookSlots([])
        }
      })
      .catch(() => {
        if (!cancelled) setBookSlots([])
      })
      .finally(() => {
        if (!cancelled) setBookSlotsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isBookingModalOpen, bookDoctorId, bookDate])

  // Reschedule Form State
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleTime, setRescheduleTime] = useState('10:00')
  const [rescheduleSlots, setRescheduleSlots] = useState<DoctorSlot[]>([])
  const [rescheduleSlotsLoading, setRescheduleSlotsLoading] = useState(false)
  const [apptActionBusy, setApptActionBusy] = useState(false)
  const [apptActionError, setApptActionError] = useState('')

  useEffect(() => {
    if (!isReschedulingModalOpen || !selectedAppt?.doctorId || !rescheduleDate || typeof getDoctorAvailability !== 'function') return
    let cancelled = false
    setRescheduleSlotsLoading(true)
    getDoctorAvailability(selectedAppt.doctorId, rescheduleDate, selectedAppt.id)
      .then((res) => {
        if (cancelled) return
        if (res.success && Array.isArray(res.data?.slots)) {
          setRescheduleSlots(res.data.slots)
        } else {
          setRescheduleSlots([])
        }
      })
      .catch(() => {
        if (!cancelled) setRescheduleSlots([])
      })
      .finally(() => {
        if (!cancelled) setRescheduleSlotsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isReschedulingModalOpen, selectedAppt?.doctorId, selectedAppt?.id, rescheduleDate])

  const liveTriageEval = evaluateAppointmentTriage({
    reason: bookReason,
    symptoms: bookSymptoms,
    symptomDuration: bookDuration,
    medicalHistory: bookMedicalHistory,
    urgencyRequested: bookUrgency,
  })

  // Handle URL query parameters from sidebar navigation (scroll to section without auto-popping modals)
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const tabParam = params.get('tab')
    const actionParam = params.get('action')
    if (!actionParam && !tabParam) return

    if (actionParam === 'records') {
      const timelineEl = document.getElementById('patient-care-timeline')
      if (timelineEl && typeof timelineEl.scrollIntoView === 'function') {
        timelineEl.scrollIntoView({ behavior: 'smooth' })
      }
    } else if (actionParam === 'schedule' || tabParam === 'appointments') {
      const timelineEl = document.getElementById('patient-care-timeline')
      if (timelineEl && typeof timelineEl.scrollIntoView === 'function') {
        timelineEl.scrollIntoView({ behavior: 'smooth' })
      }
    }

    if (actionParam) {
      params.delete('action')
      const remainingSearch = params.toString()
      navigate(
        { pathname: location.pathname, search: remainingSearch ? `?${remainingSearch}` : '' },
        { replace: true }
      )
    }
  }, [location.search, location.pathname, navigate])

  // Real active queue entry for this authenticated patient ONLY (never fall back to another patient)
  const patientQueueItem = queue.find(q =>
    ['waiting', 'called', 'in-progress'].includes((q.status || '').toLowerCase())
  ) || null

  // Real appointments owned by this patient (scoped by backend GET /api/appointments)
  const patientAppts = [...appointments].sort((a, b) =>
    `${a.date || ''} ${a.rawTime || a.time}`.localeCompare(`${b.date || ''} ${b.rawTime || b.time}`)
  )
  const upcomingAppts = patientAppts.filter(a =>
    ['scheduled', 'confirmed', 'checked-in', 'in-progress'].includes(a.status)
  )
  const activeAppt = upcomingAppts[0] || patientAppts[0] || null
  const secondaryAppt = upcomingAppts[1] || null

  // 4-step clinical visit flow stage for clear patient journey tracking
  const visitFlowStage = (() => {
    const qStatus = (patientQueueItem?.status || '').toLowerCase()
    const aStatus = (activeAppt?.status || '').toLowerCase()
    if (qStatus === 'completed' || (upcomingAppts.length === 0 && aStatus === 'completed')) return 4
    if (qStatus === 'called' || qStatus === 'in-progress' || aStatus === 'in-progress') return 3
    if (qStatus === 'waiting' || aStatus === 'checked-in') return 2
    if (activeAppt && aStatus !== 'cancelled') return 1
    return 0
  })()

  const istDateLabel = (() => {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(new Date())
    } catch {
      return todayStr
    }
  })()

  const activeDoctor =
    doctors.find(d => d.id === activeAppt?.doctorId) ||
    doctors[0] ||
    null
  const displayDoctorName = activeAppt?.doctorName || activeDoctor?.name || 'Assigned Clinic Physician'
  const displayDoctorSpecialty = activeAppt?.doctorSpecialty || activeDoctor?.specialty || 'General Care'
  const displayRoom = patientQueueItem?.room || activeAppt?.room || activeDoctor?.department || 'Room 02'

  const completedLessonsCount = (lessons || []).filter(l => l.completed).length
  const totalLessonsCount = (lessons || []).length || 5
  const lessonProgressPercent = Math.round((completedLessonsCount / Math.max(1, totalLessonsCount)) * 100)
  const gamesPlayedCount = Object.values(gamePlayCounts || {}).reduce((sum, n) => sum + (Number(n) || 0), 0)

  // Extract patient first name
  const rawName = user?.name || currentPatient?.name || 'Patient'
  const firstName = rawName.split(' ')[0]

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault()
    setBookingError('')
    const targetPatientId = user?.id || currentPatient?.id
    const targetDoctorId = bookDoctorId || doctors[0]?.id

    if (!targetPatientId || !targetDoctorId) {
      setBookingError('Please select an available doctor before booking.')
      return
    }

    if (liveTriageEval.isEmergency) {
      setBookingError(liveTriageEval.recommendedAction)
      return
    }

    const selectedDoctorObj = doctors.find((d) => d.id === targetDoctorId)
    setBookingBusy(true)
    try {
      const res = await addAppointment({
        patientId: targetPatientId,
        doctorId: targetDoctorId,
        date: bookDate,
        time: to24hTime(bookTime),
        type: bookType,
        reason: bookReason || 'Booked via patient portal',
        status: 'scheduled',
        triageLevel: liveTriageEval.level,
        triageSymptoms: bookSymptoms,
        symptomDuration: bookDuration,
        preferredDepartment: selectedDoctorObj?.specialty || selectedDoctorObj?.department || bookType,
        medicalHistory: bookMedicalHistory || undefined,
      })

      if (!res.success) {
        setBookingError(res.error || 'Could not confirm your appointment.')
        return
      }

      setIsBookingModalOpen(false)
      setBookReason('')
      setBookSymptoms([])
      setBookMedicalHistory('')
      setBookUrgency('routine')
      notifyPatient(`Appointment confirmed (${formatAppointmentTime12h(bookTime)})${res.token ? ` • Token ${res.token}` : ''}.`)
    } finally {
      setBookingBusy(false)
    }
  }

  const handleLoadDirectorySlots = async (doctorId: string, dateVal: string = directoryDate) => {
    if (typeof getDoctorAvailability !== 'function') return
    setDirectorySlotsLoading(doctorId)
    try {
      const res = await getDoctorAvailability(doctorId, dateVal)
      if (res.success && Array.isArray(res.data?.slots)) {
        setDirectorySlotsByDoc((prev) => ({ ...prev, [doctorId]: res.data!.slots }))
      }
    } finally {
      setDirectorySlotsLoading(null)
    }
  }

  const handleConfirmReschedule = async () => {
    if (!selectedAppt || !rescheduleDate) return
    setApptActionError('')
    setApptActionBusy(true)
    try {
      const res = await rescheduleAppointment(selectedAppt.id, rescheduleDate, to24hTime(rescheduleTime))
      if (!res.success) {
        setApptActionError(res.error || 'Failed to reschedule appointment.')
        return
      }
      setIsReschedulingModalOpen(false)
      setSelectedAppt(null)
      notifyPatient(`Appointment rescheduled to ${rescheduleDate} at ${formatAppointmentTime12h(rescheduleTime)}.`)
    } finally {
      setApptActionBusy(false)
    }
  }

  const handleCancelAppt = async (id: string) => {
    if (!window.confirm('Are you sure you want to cancel this scheduled appointment?')) return
    setApptActionError('')
    setApptActionBusy(true)
    try {
      const res = await cancelAppointment(id, 'Cancelled by patient via dashboard')
      if (!res.success) {
        setApptActionError(res.error || 'Failed to cancel appointment.')
        return
      }
      setSelectedAppt(null)
      notifyPatient('Appointment cancelled successfully.')
    } finally {
      setApptActionBusy(false)
    }
  }

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault()
    if (!messageText.trim()) return
    setMessageSent(true)
    setTimeout(() => {
      setMessageSent(false)
      setMessageText('')
      setIsMessageModalOpen(false)
    }, 1500)
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto animate-in fade-in duration-200">
      {toastMsg && (
        <div
          className={`fixed top-5 right-5 z-50 px-5 py-3 rounded-xl shadow-lg border flex items-center gap-3 text-xs font-semibold ${
            toastMsg.type === 'error'
              ? 'bg-rose-800 text-white border-rose-500'
              : 'bg-forest-green text-white border-pale-sage'
          }`}
        >
          <CheckCircleIcon className="w-4 h-4 shrink-0" />
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[#2D5A43] tracking-widest uppercase mb-1">
            <span>PATIENT ENGAGEMENT / MY CARE</span>
            <span className="text-[#829489]">•</span>
            <span className="text-[#5A6D62]">{istDateLabel} (IST)</span>
          </div>
          <h1 className="text-3xl lg:text-4xl font-serif font-bold text-[#1B3E2F] tracking-tight">
            Hello {firstName}, you're in good hands.
          </h1>
          <p className="text-sm text-[#5A6D62] mt-1 font-normal">
            Your visits, care updates and health learning, all in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setIsDoctorDirectoryOpen(true)}
            className="inline-flex items-center space-x-2 bg-white hover:bg-[#EFF5EE] text-[#1B3E2F] border border-[#D5E4D8] px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition-colors shadow-2xs cursor-pointer"
          >
            <UserGroupIcon className="w-4 h-4 text-[#2D5A43]" />
            <span>Find doctors</span>
          </button>
          <button
            type="button"
            onClick={() => setIsRecordsModalOpen(true)}
            className="inline-flex items-center space-x-2 bg-white hover:bg-[#EFF5EE] text-[#1B3E2F] border border-[#D5E4D8] px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition-colors shadow-2xs cursor-pointer"
          >
            <DocumentTextIcon className="w-4 h-4 text-[#2D5A43]" />
            <span>Care documents</span>
          </button>
          <button
            onClick={() => {
              setBookingError('')
              setIsBookingModalOpen(true)
            }}
            className="inline-flex items-center space-x-2 bg-[#1B3E2F] hover:bg-[#143024] text-white px-5 py-2.5 rounded-xl font-medium text-sm transition-colors shadow-2xs cursor-pointer"
          >
            <CalendarIcon className="w-4 h-4 text-white" />
            <span>Book a visit</span>
          </button>
        </div>
      </div>

      {/* Hero Banner: Your Next Step + Token + Visit Flow Stepper */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#EAF3EC] via-[#E8F1E9] to-[#DFECE2] border border-[#CFE0D3] p-6 lg:p-7 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-2xs">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-14 -top-14 w-64 h-64 rounded-full bg-white/35 blur-2xl"
        />
        <div className="relative z-10 max-w-2xl flex-1">
          <div className="inline-flex items-center space-x-1.5 text-[11px] font-bold tracking-wider text-[#2D5A43] bg-white/75 border border-[#D5E4D8] px-3 py-1 rounded-full uppercase mb-3 shadow-2xs">
            <span className="w-1.5 h-1.5 rounded-full bg-[#2D5A43] animate-pulse"></span>
            <span>
              {patientQueueItem?.status === 'called'
                ? 'NOW CALLING • PROCEED TO ROOM'
                : patientQueueItem?.status === 'in-progress'
                ? 'IN CONSULTATION'
                : patientQueueItem
                ? 'CHECKED IN • IN QUEUE'
                : activeAppt
                ? `${activeAppt.date || 'UPCOMING'} • ${formatAppointmentStatusLabel(activeAppt.status).toUpperCase()}`
                : 'NO ACTIVE VISIT'}
            </span>
          </div>
          <h2 className="text-2xl lg:text-3xl font-serif font-bold text-[#1B3E2F] tracking-tight">
            {patientQueueItem?.status === 'called'
              ? `Your turn now: ${displayRoom}`
              : patientQueueItem || activeAppt
              ? `Your next step: ${displayRoom}`
              : 'Ready when you need care'}
          </h2>
          <p className="text-sm text-[#2E4738] mt-2 font-medium">
            {patientQueueItem
              ? `${patientQueueItem.department} with ${patientQueueItem.doctorName || displayDoctorName} • Arrived ${patientQueueItem.arrivalTime}.`
              : activeAppt
              ? `${activeAppt.type} with ${activeAppt.doctorName} on ${activeAppt.date} at ${activeAppt.time}.`
              : 'Book an appointment to receive a verified clinic token and track your live queue status.'}
          </p>
          <p className="text-xs text-[#5A6D62] mt-1 font-normal">
            {patientQueueItem
              ? `Queue token ${patientQueueItem.token} • Status: ${patientQueueItem.status}`
              : activeAppt?.token
              ? `Reserved Token ${activeAppt.token} • Check in at reception upon arrival.`
              : 'Your booked visits and consultation updates will appear here automatically.'}
          </p>

          {/* Compact 4-Step Clinic Visit Flow Indicator */}
          <div className="mt-4 pt-3.5 border-t border-[#D2E2D5]/80">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { step: 1, label: 'Booked' },
                { step: 2, label: 'Checked In' },
                { step: 3, label: 'With Doctor' },
                { step: 4, label: 'Completed' },
              ].map((s) => {
                const isDone = visitFlowStage > s.step || (visitFlowStage === 4 && s.step === 4)
                const isCurrent = visitFlowStage === s.step && visitFlowStage < 4
                return (
                  <div
                    key={s.step}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                      isCurrent
                        ? 'bg-[#1B3E2F] text-white border-[#1B3E2F] shadow-2xs'
                        : isDone
                        ? 'bg-white/90 text-[#1B3E2F] border-[#C6DEC9]'
                        : 'bg-white/45 text-[#667B6E] border-[#D7E4DA]'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                        isCurrent
                          ? 'bg-white text-[#1B3E2F]'
                          : isDone
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#DCE8DF] text-[#5A6D62]'
                      }`}
                    >
                      {isDone ? '✓' : s.step}
                    </span>
                    <span className="truncate">{s.label}</span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Token Pill Box & Preferred Language */}
        <div className="relative z-10 flex flex-col items-center gap-2 shrink-0">
          <div className="bg-white rounded-2xl p-5 border border-[#D5E4D8] min-w-[200px] text-center shadow-sm flex-shrink-0 w-full sm:w-auto">
            <p className="text-[10px] font-bold text-[#829489] uppercase tracking-wider">YOUR TOKEN</p>
            <div className="text-4xl font-serif font-bold text-[#1B3E2F] my-1.5 tracking-tight">
              {patientQueueItem?.token || activeAppt?.token || '—'}
            </div>
            <span className="inline-block text-[11px] font-bold text-[#2D5A43] bg-[#EFF5EE] px-3.5 py-1 rounded-full border border-[#D5E4D8] mb-2.5">
              {patientQueueItem?.status === 'called'
                ? 'Serving Now'
                : patientQueueItem?.status === 'in-progress'
                ? 'With Doctor'
                : patientQueueItem
                ? 'In Queue'
                : activeAppt
                ? formatAppointmentStatusLabel(activeAppt.status)
                : 'No Token'}
            </span>

            <button
              type="button"
              onClick={handleHearToken}
              disabled={isAnnouncingToken || !(patientQueueItem?.token || activeAppt?.token)}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-forest-green hover:bg-forest-green/90 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11px] font-semibold transition-colors shadow-2xs"
            >
              <SpeakerWaveIcon className={`w-3.5 h-3.5 ${isAnnouncingToken ? 'animate-pulse text-emerald-200' : ''}`} />
              <span>{isAnnouncingToken ? 'Announcing...' : 'Hear Call'}</span>
            </button>
          </div>

          {/* Preferred Language Selector */}
          <div className="bg-white/95 border border-[#D5E4D8] rounded-xl p-1.5 flex items-center gap-1 shadow-2xs w-full justify-center">
            <span className="text-[10px] font-bold text-text-secondary px-1 uppercase">Voice:</span>
            {[
              { key: 'en', label: 'EN' },
              { key: 'hi', label: 'हिन्दी' },
              { key: 'mr', label: 'मराठी' },
              { key: 'bn', label: 'বাংলা' }
            ].map(l => (
              <button
                key={l.key}
                type="button"
                onClick={() => handleSelectLanguage(l.key as any)}
                className={`px-2 py-0.5 text-[11px] font-bold rounded-lg transition-colors ${
                  patientLang === l.key
                    ? 'bg-forest-green text-white shadow-2xs'
                    : 'text-stone-600 hover:text-forest-green'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3 Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Metric 1: Next appointment */}
        <div
          onClick={() => {
            if (activeAppt) {
              setApptActionError('')
              setSelectedAppt(activeAppt)
            } else {
              setBookingError('')
              setIsBookingModalOpen(true)
            }
          }}
          className="relative overflow-hidden bg-[#F1F8F3] border border-[#D8E9DD] rounded-2xl p-5 shadow-2xs hover:border-[#1B3E2F]/45 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center space-x-2 text-xs font-semibold text-[#3B5347]">
              <span className="w-7 h-7 rounded-lg bg-[#E0EFE5] border border-[#CBE2D2] flex items-center justify-center text-[#1B3E2F]">
                <CalendarIcon className="w-4 h-4" />
              </span>
              <span>Next appointment</span>
            </div>
            <ChevronRightIcon className="w-4 h-4 text-[#5A6D62]" />
          </div>
          <div className="text-3xl font-serif font-bold text-[#1B3E2F]">
            {activeAppt ? activeAppt.time : 'None'}
          </div>
          <p className="text-xs text-[#5A6D62] mt-1 truncate">
            {activeAppt ? `${activeAppt.date} • ${activeAppt.type}` : 'Click to schedule a visit'}
          </p>
        </div>

        {/* Metric 2: Care documents */}
        <div
          onClick={() => setIsRecordsModalOpen(true)}
          className="relative overflow-hidden bg-[#F3F7FC] border border-[#D8E4F1] rounded-2xl p-5 shadow-2xs hover:border-[#3B6696]/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center space-x-2 text-xs font-semibold text-[#3C5675]">
              <span className="w-7 h-7 rounded-lg bg-[#E3ECF7] border border-[#CDDCF0] flex items-center justify-center text-[#355A84]">
                <DocumentTextIcon className="w-4 h-4" />
              </span>
              <span>Care documents</span>
            </div>
            <ChevronRightIcon className="w-4 h-4 text-[#55677D]" />
          </div>
          <div className="text-3xl font-serif font-bold text-[#1B3E2F]">
            {String(consultations.length).padStart(2, '0')}
          </div>
          <p className="text-xs text-[#55677D] mt-1 truncate">
            {consultations.length === 0 ? 'No consultations saved yet' : 'Prescriptions & summaries ready'}
          </p>
        </div>

        {/* Metric 3: Learning score */}
        <div
          onClick={() => navigate('/learning-progress')}
          className="relative overflow-hidden bg-[#FDF7EC] border border-[#F0E1C4] rounded-2xl p-5 shadow-2xs hover:border-[#B67E26]/55 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center space-x-2 text-xs font-semibold text-[#6F4F20]">
              <span className="w-7 h-7 rounded-lg bg-[#F9EAD0] border border-[#EDD5AC] flex items-center justify-center text-[#8F5B14]">
                <SparklesIcon className="w-4 h-4" />
              </span>
              <span>Learning score</span>
            </div>
            <ChevronRightIcon className="w-4 h-4 text-[#8F5B14]" />
          </div>
          <div className="text-3xl font-serif font-bold text-[#1E2D25]" data-testid="patient-total-points">
            {userPoints || 0}
          </div>
          <p className="text-xs text-[#6B614F] mt-1" data-testid="patient-points-breakdown">
            Game: {gamePoints || 0} pts • Learning: {learningPoints || 0} pts
          </p>
        </div>
      </div>

      {/* ABDM / ABHA Identity Card Bar */}
      <div className={`border rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
        currentPatient.abhaVerified
          ? 'bg-gradient-to-r from-white via-[#FAFDFB] to-[#F1F8F3] border-[#D5E4D8]'
          : 'bg-white border-[#E2ECE4]'
      }`}>
        <div className="flex items-start sm:items-center gap-3.5">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${currentPatient.abhaVerified ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-[#EFF5EE] text-[#1B3E2F] border border-[#D5E4D8]'}`}>
            <IdentificationIcon className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[#1B3E2F]">Ayushman Bharat Health Account (ABHA)</span>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                currentPatient.abhaVerified
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : currentPatient.abhaId || currentPatient.abhaAddress
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-stone-100 text-stone-600 border-stone-200'
              }`}>
                {currentPatient.abhaVerified
                  ? '✓ Verified with ABDM'
                  : currentPatient.abhaId || currentPatient.abhaAddress
                  ? '⚠ Pending ABDM Verification'
                  : 'Not Linked'}
              </span>
            </div>
            <div className="text-xs text-[#5A6D62] mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>
                ABHA Number:{' '}
                <strong className="font-mono text-[#1E2D25]">
                  {abhaProfileData?.abhaNumber || currentPatient.abhaId || 'Not linked'}
                </strong>
              </span>
              {(abhaProfileData?.abhaAddress || currentPatient.abhaAddress) && (
                <span>
                  Address:{' '}
                  <strong className="font-mono text-[#1E2D25]">
                    {abhaProfileData?.abhaAddress || currentPatient.abhaAddress}
                  </strong>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {currentPatient.abhaVerified ? (
            <>
              <button
                type="button"
                onClick={() => setIsAbhaProfileModalOpen(true)}
                className="px-3.5 py-2 rounded-xl border border-[#D5E4D8] hover:bg-[#EFF5EE] text-[#1B3E2F] text-xs font-bold transition-colors cursor-pointer"
              >
                ABHA Linked Info
              </button>
              <button
                type="button"
                onClick={handleOpenAbhaCard}
                className="px-3.5 py-2 rounded-xl bg-[#1B3E2F] hover:bg-[#143024] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <QrCodeIcon className="w-4 h-4" />
                <span>ABHA Card &amp; QR</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLinkAbhaNumber(currentPatient.abhaId && !currentPatient.abhaId.includes('X') ? currentPatient.abhaId : '')
                setLinkAbhaAddress(currentPatient.abhaAddress || '')
                setLinkAbhaStep('input')
                setLinkAbhaError('')
                setLinkAbhaSuccessMsg('')
                setIsLinkAbhaOpen(true)
              }}
              className="px-4 py-2 rounded-xl bg-[#1B3E2F] hover:bg-[#143024] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ShieldCheckIcon className="w-4 h-4" />
              <span>{currentPatient.abhaId ? 'Verify ABHA with ABDM' : 'Link ABHA Account'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Layout: 2 Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (8 cols): Timeline, Appointments, and Learning Banner */}
        <div className="lg:col-span-8 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Card 1: Your Care Timeline */}
            <div id="patient-care-timeline" className="bg-white border border-[#E2ECE4] rounded-3xl p-6 shadow-2xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-4 border-b border-[#E2ECE4] mb-4">
                  <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">Your care timeline</h3>
                  <button 
                    onClick={() => setIsRecordsModalOpen(true)}
                    className="inline-flex items-center space-x-1 text-xs font-bold text-[#1B3E2F] hover:underline"
                  >
                    <span>All activity</span>
                    <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5" />
                  </button>
                </div>

                {patientAppts.length === 0 && consultations.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#5A6D62]">
                    No activity yet. Book an appointment or start a learning activity to see updates here.
                  </div>
                ) : (
                  <div className="relative space-y-3.5 before:content-[''] before:absolute before:left-[15px] before:top-4 before:bottom-4 before:w-px before:bg-[#E2ECE4]">
                    {patientAppts.slice(0, 3).map((apt) => {
                      const isCompleted = apt.status === 'completed'
                      const isActive = apt.status === 'checked-in' || apt.status === 'in-progress' || apt.status === 'confirmed'
                      return (
                        <button
                          key={apt.id}
                          type="button"
                          onClick={() => {
                            setApptActionError('')
                            setSelectedAppt(apt)
                          }}
                          className="relative z-10 w-full text-left flex items-start space-x-3.5 rounded-xl p-1.5 -mx-1.5 hover:bg-[#FAF9F5] transition-colors cursor-pointer"
                        >
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 border ${
                              isCompleted
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : isActive
                                ? 'bg-[#EFF5EE] text-[#1B3E2F] border-[#CBE2D2]'
                                : 'bg-[#F3F7FC] text-[#355A84] border-[#D8E4F1]'
                            }`}
                          >
                            {isCompleted ? (
                              <CheckCircleIcon className="w-4 h-4" />
                            ) : (
                              <CalendarIcon className="w-4 h-4" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-[#1E2D25] truncate">{apt.type}</p>
                              <span className="text-[10px] font-bold text-[#2D5A43] bg-[#EFF5EE] border border-[#D5E4D8] px-2 py-0.5 rounded-full shrink-0">
                                {formatAppointmentStatusLabel(apt.status)}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#5A6D62] mt-0.5">
                              {apt.date} • {apt.time} • {apt.doctorName}
                              {apt.token ? ` • ${apt.token}` : ''}
                            </p>
                          </div>
                        </button>
                      )
                    })}
                    {consultations.slice(0, 2).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setIsRecordsModalOpen(true)}
                        className="relative z-10 w-full text-left flex items-start space-x-3.5 rounded-xl p-1.5 -mx-1.5 hover:bg-[#FAF9F5] transition-colors cursor-pointer"
                      >
                        <div className="w-8 h-8 rounded-xl bg-[#F3F7FC] text-[#355A84] border border-[#D8E4F1] flex items-center justify-center flex-shrink-0 mt-0.5">
                          <DocumentTextIcon className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#1E2D25]">Visit summary available</p>
                            <span className="text-[10px] font-semibold text-[#355A84] bg-[#F3F7FC] border border-[#D8E4F1] px-2 py-0.5 rounded-full shrink-0">
                              View record
                            </span>
                          </div>
                          <p className="text-[11px] text-[#5A6D62] mt-0.5 truncate">
                            {c.date} • {c.doctorName} • {c.diagnosis}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Card 2: Appointments */}
            <div className="bg-white border border-[#E2ECE4] rounded-3xl p-6 shadow-2xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-4 border-b border-[#E2ECE4] mb-4">
                  <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">
                    Appointments ({patientAppts.length})
                  </h3>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setIsAllAppointmentsOpen(true)}
                      className="text-xs font-semibold text-[#5A6D62] hover:text-[#1B3E2F] hover:underline cursor-pointer"
                    >
                      History ({patientAppts.length})
                    </button>
                    <button 
                      onClick={() => {
                        setBookingError('')
                        setIsBookingModalOpen(true)
                      }}
                      className="inline-flex items-center space-x-1 text-xs font-bold text-[#1B3E2F] hover:underline cursor-pointer"
                    >
                      <span>Book / Manage</span>
                      <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {activeAppt ? (
                  <div className="p-4 rounded-2xl bg-[#F7FAF7] border border-[#DCE8DF] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-block text-[10px] font-bold text-[#2D5A43] bg-white border border-[#D5E4D8] px-2.5 py-0.5 rounded-full">
                        {formatAppointmentStatusLabel(activeAppt.status)}
                      </span>
                      {activeAppt.token && (
                        <span className="text-[10px] font-mono font-bold text-[#1B3E2F] bg-[#EFF5EE] border border-[#CBE2D2] px-2 py-0.5 rounded-md">
                          Token {activeAppt.token}
                        </span>
                      )}
                    </div>
                    <h4 className="text-base font-serif font-bold text-[#1B3E2F]">
                      {activeAppt.type}
                    </h4>
                    <p className="text-xs text-[#5A6D62] leading-relaxed">
                      {activeAppt.date} • {activeAppt.time} • {activeAppt.doctorName} ({activeAppt.room || 'Room 02'})
                    </p>
                    {activeAppt.reason && (
                      <p className="text-[11px] text-[#4B5F53] pt-1 border-t border-[#E4EFE6] truncate">
                        {activeAppt.reason}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="py-4 text-xs text-[#5A6D62]">
                    No appointments scheduled yet. Book a visit to reserve a consultation slot.
                  </div>
                )}

                {secondaryAppt && (
                  <div
                    onClick={() => {
                      setApptActionError('')
                      setSelectedAppt(secondaryAppt)
                    }}
                    className="mt-4 p-3.5 bg-[#FAF9F5] border border-[#E2ECE4] rounded-2xl flex items-center space-x-3 cursor-pointer hover:border-[#1B3E2F]/40"
                  >
                    <div className="w-8 h-8 rounded-xl bg-white border border-[#E2ECE4] flex items-center justify-center text-[#5A6D62]">
                      <CalendarIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#1E2D25] truncate">{secondaryAppt.type}</p>
                      <p className="text-[11px] text-[#5A6D62] truncate">
                        {secondaryAppt.date} • {secondaryAppt.time} • {formatAppointmentStatusLabel(secondaryAppt.status)}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-5 mt-2">
                {activeAppt ? (
                  <button
                    onClick={() => {
                      setApptActionError('')
                      setSelectedAppt(activeAppt)
                    }}
                    className="w-full py-2.5 px-4 rounded-xl border border-[#D5E4D8] hover:bg-[#EFF5EE] text-[#1B3E2F] font-semibold text-xs transition-colors text-center"
                  >
                    View visit details
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setBookingError('')
                      setIsBookingModalOpen(true)
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#1B3E2F] text-white font-semibold text-xs hover:bg-[#143024] transition-colors text-center"
                  >
                    Schedule a visit
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Learning Banner: Small habits */}
          <div className="rounded-3xl bg-[#E8F1E9] border border-[#D5E4D8] p-6 lg:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-5 shadow-2xs">
            <div className="max-w-xl">
              <p className="text-[10px] font-bold text-[#2D5A43] tracking-widest uppercase mb-1">
                A LITTLE LEARNING WHILE YOU WAIT
              </p>
              <h3 className="text-xl lg:text-2xl font-serif font-bold text-[#1B3E2F]">
                Small habits. A healthier understanding.
              </h3>
              <p className="text-xs text-[#3E5246] mt-1.5 leading-relaxed">
                Explore balanced eating, gentle movement and sleep basics. Pick up where you left off.
              </p>
              <p className="text-[11px] text-[#5A6D62] mt-2 font-medium" data-testid="patient-learning-summary">
                Your current path: Everyday wellbeing • {completedLessonsCount} of {totalLessonsCount} lessons ({lessonProgressPercent}%) • {gamesPlayedCount} games played
              </p>
            </div>

            <button
              onClick={() => navigate('/health-games')}
              className="inline-flex items-center space-x-2 bg-[#1B3E2F] hover:bg-[#143024] text-white px-5 py-2.5 rounded-xl font-medium text-xs transition-all shadow-2xs self-start sm:self-auto flex-shrink-0 cursor-pointer"
            >
              <span>Continue learning</span>
              <ArrowRightIcon className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Legal / Medical Info Footer */}
          <div className="flex items-start space-x-2 text-[11px] text-[#829489] px-2">
            <InformationCircleIcon className="w-4 h-4 text-[#829489] flex-shrink-0 mt-0.5" />
            <p>
              Learning resources are educational and are not personalized medical advice. For questions about your care, contact your clinical team.
            </p>
          </div>
        </div>

        {/* Right Column (4 cols): Doctor Profile & Before Your Visit */}
        <div className="lg:col-span-4 space-y-6">
          {/* Doctor Card */}
          <div className="bg-white border border-[#E2ECE4] rounded-3xl p-6 shadow-2xs space-y-4">
            <div className="overflow-hidden rounded-2xl h-48 bg-[#EFF5EE] relative flex items-center justify-center">
              {displayDoctorName.includes('Pratik') ? (
                <img 
                  src={drPratikSharmaImg} 
                  alt={displayDoctorName}
                  className="w-full h-full object-cover object-top"
                  onError={(e) => {
                    (e.target as HTMLElement).style.display = 'none';
                  }}
                />
              ) : (
                <div className="w-20 h-20 rounded-full bg-[#1B3E2F] text-white flex items-center justify-center font-serif font-bold text-2xl shadow-sm">
                  {displayDoctorName.replace(/^Dr\.?\s*/i, '').split(' ').map(n => n[0]).join('').slice(0, 2) || 'DR'}
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-black/5 to-transparent"></div>
              <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold text-white bg-[#1B3E2F]/85 backdrop-blur-xs px-2.5 py-1 rounded-lg border border-white/20">
                  {displayRoom} • Verified Physician
                </span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-serif font-bold text-xl text-[#1B3E2F]">{displayDoctorName}</h3>
              </div>
              <p className="text-xs text-[#5A6D62] mt-0.5">{displayDoctorSpecialty} • Your care team</p>
              <div className="mt-2">
                <span className="inline-block text-[10px] font-bold text-[#2D5A43] bg-[#EFF5EE] border border-[#D5E4D8] px-2.5 py-0.5 rounded-full">
                  Available today
                </span>
              </div>
            </div>

            <p className="text-xs text-[#5A6D62] leading-relaxed">
              A familiar face for your check-ups, questions and ongoing care.
            </p>

            {/* Visit appointment mini badge */}
            <div className="p-3 bg-[#FAF9F5] border border-[#E2ECE4] rounded-2xl flex items-center space-x-3">
              <div className="w-8 h-8 rounded-xl bg-white border border-[#E2ECE4] flex items-center justify-center text-[#5A6D62]">
                <CalendarIcon className="w-4 h-4" />
              </div>
              <div className="text-xs">
                <p className="font-bold text-[#1E2D25]">
                  {activeAppt ? `${activeAppt.date} at ${activeAppt.time}` : 'No upcoming slot'}
                </p>
                <p className="text-[#5A6D62]">{displayRoom} • Willow Family Clinic</p>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <button
                onClick={() => {
                  if (activeAppt) {
                    setApptActionError('')
                    setSelectedAppt(activeAppt)
                  } else {
                    setBookingError('')
                    setIsBookingModalOpen(true)
                  }
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-[#1B3E2F] hover:bg-[#143024] text-white font-semibold text-xs transition-colors cursor-pointer text-center"
              >
                {activeAppt ? 'View appointment' : 'Book appointment'}
              </button>
              <button
                onClick={() => setIsMessageModalOpen(true)}
                className="w-full py-2.5 px-4 rounded-xl border border-[#D5E4D8] hover:bg-[#EFF5EE] text-[#1B3E2F] font-semibold text-xs transition-colors inline-flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <ChatBubbleLeftRightIcon className="w-4 h-4" />
                <span>Message care team</span>
              </button>
              <button
                type="button"
                onClick={() => setIsDoctorDirectoryOpen(true)}
                className="w-full py-2 px-4 rounded-xl text-[#2D5A43] hover:bg-[#EFF5EE] font-semibold text-[11px] transition-colors inline-flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <MagnifyingGlassIcon className="w-3.5 h-3.5" />
                <span>Browse all clinic doctors &amp; slots</span>
              </button>
            </div>
          </div>

          {/* Before your visit Card */}
          <div className="bg-[#FAF9F5] border border-[#E2ECE4] rounded-3xl p-6 shadow-2xs space-y-4">
            <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">Before your visit</h3>

            <div className="space-y-3">
              {/* Checklist 1 */}
              <div className="flex items-start justify-between gap-3 p-2.5 rounded-2xl bg-white border border-[#E6EEE8]">
                <div className="flex items-start space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-[#EFF5EE] border border-[#D5E4D8] text-[#1B3E2F] flex items-center justify-center flex-shrink-0 mt-0.5">
                    <DocumentTextIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-[#1E2D25]">Your forms are complete</p>
                    <p className="text-[11px] text-[#5A6D62]">Submitted yesterday</p>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0 mt-0.5">
                  Done
                </span>
              </div>

              {/* Checklist 2 */}
              <div className="flex items-start justify-between gap-3 p-2.5 rounded-2xl bg-white border border-[#E6EEE8]">
                <div className="flex items-start space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-[#FDF7EC] border border-[#F0E1C4] text-[#8F5B14] flex items-center justify-center flex-shrink-0 mt-0.5">
                    <IdentificationIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-[#1E2D25]">Bring your health card</p>
                    <p className="text-[11px] text-[#5A6D62]">And your current medication list</p>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-[#8F5B14] bg-[#FDF7EC] border border-[#F0E1C4] px-2 py-0.5 rounded-full shrink-0 mt-0.5">
                  {currentPatient.abhaVerified ? 'ABHA Ready' : 'Checklist'}
                </span>
              </div>
            </div>

            <button
              onClick={() => navigate('/travel-planner')}
              className="w-full py-2.5 px-4 rounded-xl bg-white border border-[#D5E4D8] hover:bg-[#EFF5EE] text-[#1B3E2F] font-semibold text-xs transition-colors inline-flex items-center justify-center space-x-2 cursor-pointer shadow-2xs"
            >
              <MapPinIcon className="w-4 h-4 text-[#2D5A43]" />
              <span>Plan my journey</span>
            </button>
          </div>
        </div>
      </div>

      {/* Appointment Detail / Reschedule / Cancel Modal */}
      {selectedAppt && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-lg p-6 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4] mb-4">
              <div>
                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                  {selectedAppt.token ? `Token #${selectedAppt.token}` : 'Scheduled Visit'}
                </span>
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F] mt-1">{selectedAppt.type}</h3>
              </div>
              <button 
                onClick={() => setSelectedAppt(null)}
                className="p-1 text-[#829489] hover:bg-gray-100 rounded-lg cursor-pointer"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs mb-6">
              <div className="p-3 bg-[#FAF9F5] rounded-xl flex justify-between">
                <span className="text-[#5A6D62] font-semibold">Appointment ID:</span>
                <span className="text-[#1E2D25] font-mono font-semibold">{selectedAppt.id}</span>
              </div>
              <div className="p-3 bg-[#FAF9F5] rounded-xl flex justify-between">
                <span className="text-[#5A6D62] font-semibold">Doctor:</span>
                <span className="text-[#1E2D25] font-bold">{selectedAppt.doctorName}</span>
              </div>
              <div className="p-3 bg-[#FAF9F5] rounded-xl flex justify-between">
                <span className="text-[#5A6D62] font-semibold">Date & Time:</span>
                <span className="text-[#1E2D25] font-bold">
                  {selectedAppt.date || 'Today'} at {selectedAppt.time}
                  {(selectedAppt.rescheduleCount || 0) > 0 && (
                    <span className="ml-2 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full">
                      Rescheduled
                    </span>
                  )}
                </span>
              </div>
              <div className="p-3 bg-[#FAF9F5] rounded-xl flex justify-between items-center">
                <span className="text-[#5A6D62] font-semibold">Status & Triage:</span>
                <div className="flex items-center gap-2">
                  {(() => {
                    const meta = getTriageBadgeMeta(selectedAppt.triageLevel)
                    return (
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.className}`}>
                        {meta.label}
                      </span>
                    )
                  })()}
                  <span className="text-[#2D5A43] font-bold">{formatAppointmentStatusLabel(selectedAppt.status)}</span>
                </div>
              </div>
              {(selectedAppt.triageSymptoms || selectedAppt.symptomDuration) && (
                <div className="p-3 bg-[#FAF9F5] rounded-xl">
                  <span className="text-[#5A6D62] font-semibold block mb-1">Triage Symptoms & Duration:</span>
                  <p className="text-[#1E2D25]">
                    {selectedAppt.triageSymptoms || 'General consultation'}
                    {selectedAppt.symptomDuration ? ` (${selectedAppt.symptomDuration})` : ''}
                  </p>
                </div>
              )}
              <div className="p-3 bg-[#FAF9F5] rounded-xl">
                <span className="text-[#5A6D62] font-semibold block mb-1">Clinical Notes & Instructions:</span>
                <p className="text-[#1E2D25] leading-relaxed">{selectedAppt.notes || 'Please arrive 10 minutes before your scheduled slot.'}</p>
              </div>
            </div>

            {apptActionError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                {apptActionError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <button
                disabled={apptActionBusy || selectedAppt.status === 'completed' || selectedAppt.status === 'cancelled'}
                onClick={() => {
                  setApptActionError('')
                  setRescheduleDate(selectedAppt.date || todayStr)
                  setRescheduleTime(selectedAppt.rawTime || '10:00')
                  setIsReschedulingModalOpen(true)
                }}
                className="w-full py-2.5 bg-[#1B3E2F] text-white rounded-xl font-medium text-xs hover:bg-[#143024] disabled:opacity-40 transition-colors cursor-pointer"
              >
                Reschedule Visit
              </button>
              <button
                disabled={apptActionBusy || selectedAppt.status === 'completed' || selectedAppt.status === 'cancelled'}
                onClick={() => handleCancelAppt(selectedAppt.id)}
                className="w-full py-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl font-medium text-xs hover:bg-rose-100 disabled:opacity-40 transition-colors cursor-pointer"
              >
                {apptActionBusy ? 'Updating...' : 'Cancel Appointment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rescheduling Modal */}
      {isReschedulingModalOpen && selectedAppt && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-md p-6">
            <h3 className="font-serif font-bold text-lg text-[#1B3E2F] mb-2">Reschedule Appointment</h3>
            <p className="text-xs text-[#5A6D62] mb-4">
              Adjust date and time for your visit with {selectedAppt.doctorName}.
            </p>

            <div className="space-y-4 mb-6">
              <div>
                <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1">New Date</label>
                <input
                  type="date"
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider">New Available Time Slot</label>
                  {rescheduleSlotsLoading && <span className="text-[10px] text-[#5A6D62]">Checking availability...</span>}
                </div>
                <select
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm bg-white"
                >
                  {rescheduleSlots.length > 0 ? (
                    rescheduleSlots.map((slot) => (
                      <option key={slot.time} value={slot.time} disabled={!slot.available}>
                        {slot.label} {slot.available ? '— Available' : '— Booked'}
                      </option>
                    ))
                  ) : (
                    <>
                      <option value="09:00">09:00 AM</option>
                      <option value="09:30">09:30 AM</option>
                      <option value="09:45">09:45 AM</option>
                      <option value="10:00">10:00 AM</option>
                      <option value="11:30">11:30 AM</option>
                      <option value="14:00">02:00 PM</option>
                      <option value="15:30">03:30 PM</option>
                    </>
                  )}
                </select>
              </div>
            </div>

            {apptActionError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                {apptActionError}
              </div>
            )}

            <div className="flex space-x-3">
              <button
                disabled={apptActionBusy}
                onClick={handleConfirmReschedule}
                className="flex-1 py-2.5 bg-[#1B3E2F] text-white rounded-xl text-xs font-bold hover:bg-[#143024] disabled:opacity-50 cursor-pointer"
              >
                {apptActionBusy ? 'Rescheduling...' : 'Confirm Reschedule'}
              </button>
              <button
                onClick={() => setIsReschedulingModalOpen(false)}
                className="px-4 py-2.5 border border-[#E2ECE4] text-[#5A6D62] rounded-xl text-xs font-bold hover:bg-gray-50 cursor-pointer"
              >
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule New Visit Modal (with Live Slot Availability & Triage Workflow) */}
      {isBookingModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-xl max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4] mb-4">
              <div>
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">Schedule New Visit</h3>
                <p className="text-[11px] text-[#5A6D62]">Select an available doctor slot and complete quick pre-visit triage.</p>
              </div>
              <button onClick={() => setIsBookingModalOpen(false)} className="cursor-pointer">
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <form onSubmit={handleCreateBooking} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1">Doctor & Department</label>
                <select 
                  value={bookDoctorId} 
                  onChange={(e) => setBookDoctorId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm bg-white"
                  required
                >
                  {doctors.length === 0 ? (
                    <option value="">Loading doctors...</option>
                  ) : (
                    doctors.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.name} • {doc.specialty || 'General Medicine'} ({doc.department || 'OPD'})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1">Visit Type</label>
                  <select 
                    value={bookType} 
                    onChange={(e) => setBookType(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm bg-white"
                  >
                    <option value="Family Medicine Follow-up">Family Medicine Follow-up</option>
                    <option value="General Checkup">General Checkup</option>
                    <option value="Specialist Consultation">Specialist Consultation</option>
                    <option value="Cardiology Consult">Cardiology Consult</option>
                    <option value="Pediatrics Consultation">Pediatrics Consultation</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1">Date</label>
                  <input
                    type="date"
                    value={bookDate}
                    onChange={(e) => setBookDate(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm bg-white"
                    required
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider">Time Slot</label>
                    {bookSlotsLoading && <span className="text-[10px] text-[#5A6D62]">Syncing...</span>}
                  </div>
                  <select 
                    value={bookTime} 
                    onChange={(e) => setBookTime(e.target.value)}
                    className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm bg-white"
                  >
                    {bookSlots.length > 0 ? (
                      bookSlots.map((slot) => (
                        <option key={slot.time} value={slot.time} disabled={!slot.available}>
                          {slot.label} {slot.available ? '' : '(Booked)'}
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="09:00">09:00 AM</option>
                        <option value="09:45">09:45 AM</option>
                        <option value="10:00">10:00 AM</option>
                        <option value="10:30">10:30 AM</option>
                        <option value="11:00">11:00 AM</option>
                        <option value="14:30">02:30 PM</option>
                        <option value="16:00">04:00 PM</option>
                      </>
                    )}
                  </select>
                </div>
              </div>

              {/* Pre-Visit Triage Section */}
              <div className="p-3.5 rounded-2xl bg-[#FAF9F5] border border-[#E2ECE4] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1B3E2F] uppercase tracking-wider">
                    Pre-Visit Triage Check
                  </span>
                  <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${getTriageBadgeMeta(liveTriageEval.level).className}`}>
                    {liveTriageEval.label}
                  </span>
                </div>

                <div>
                  <span className="block text-[11px] font-semibold text-[#5A6D62] mb-1.5">
                    Select any current symptoms (non-diagnostic routing check):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMON_SYMPTOM_OPTIONS.map((sym) => {
                      const active = bookSymptoms.includes(sym)
                      return (
                        <button
                          key={sym}
                          type="button"
                          onClick={() =>
                            setBookSymptoms((prev) =>
                              prev.includes(sym) ? prev.filter((item) => item !== sym) : [...prev, sym]
                            )
                          }
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#1B3E2F] text-white border-[#1B3E2F]'
                              : 'bg-white text-[#3B5347] border-[#D5E4D8] hover:bg-[#EFF5EE]'
                          }`}
                        >
                          {sym}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5A6D62] mb-1">Symptom Duration</label>
                    <select
                      value={bookDuration}
                      onChange={(e) => setBookDuration(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#E2ECE4] rounded-xl text-xs bg-white"
                    >
                      {SYMPTOM_DURATION_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#5A6D62] mb-1">Visit Urgency</label>
                    <select
                      value={bookUrgency}
                      onChange={(e) => setBookUrgency(e.target.value as TriageLevel)}
                      className="w-full px-2.5 py-1.5 border border-[#E2ECE4] rounded-xl text-xs bg-white"
                    >
                      <option value="routine">Routine</option>
                      <option value="priority">Priority</option>
                      <option value="urgent">Urgent (Same-day)</option>
                      <option value="emergency">Emergency (Red-Flag Symptoms)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#5A6D62] mb-1">Relevant Medical History (Optional)</label>
                  <input
                    type="text"
                    value={bookMedicalHistory}
                    onChange={(e) => setBookMedicalHistory(e.target.value)}
                    placeholder="e.g. Asthma, hypertension, recent surgery..."
                    className="w-full px-2.5 py-1.5 border border-[#E2ECE4] rounded-xl text-xs bg-white"
                  />
                </div>

                <div
                  className={`p-2.5 rounded-xl border text-[11px] leading-relaxed ${
                    liveTriageEval.isEmergency
                      ? 'bg-rose-50 border-rose-300 text-rose-900 font-semibold'
                      : 'bg-white border-[#E2ECE4] text-[#5A6D62]'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {liveTriageEval.isEmergency && <ExclamationTriangleIcon className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />}
                    <div>
                      <div><strong>Routing Guidance:</strong> {liveTriageEval.ruleReason}</div>
                      <div className="mt-0.5">{liveTriageEval.recommendedAction}</div>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1">Reason for Visit</label>
                <textarea
                  value={bookReason}
                  onChange={(e) => setBookReason(e.target.value)}
                  placeholder="Describe symptoms or reason for visit..."
                  rows={2}
                  className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm"
                />
              </div>

              {bookingError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                  {bookingError}
                </div>
              )}

              <div className="pt-2">
                {liveTriageEval.isEmergency ? (
                  <div className="rounded-2xl bg-rose-50 border-2 border-rose-300 p-4 space-y-3">
                    <div className="flex items-start gap-2.5 text-rose-900">
                      <ExclamationTriangleIcon className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
                      <div className="text-xs leading-relaxed">
                        <div className="font-bold text-sm text-rose-950">
                          Routine Booking Paused — Emergency Care Required
                        </div>
                        <p className="mt-0.5 text-rose-800">
                          Because you entered urgent/emergency symptoms (such as chest pain or breathing difficulty), ordinary outpatient slot booking is disabled for your safety.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <a
                        href="tel:108"
                        className="py-2.5 px-4 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold text-center transition-colors shadow-2xs"
                      >
                        Call 108 / 112 Emergency
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          setIsBookingModalOpen(false)
                          navigate('/patient/travel-planner')
                        }}
                        className="py-2.5 px-4 rounded-xl bg-white border border-rose-300 hover:bg-rose-100 text-rose-900 text-xs font-bold text-center transition-colors cursor-pointer"
                      >
                        Find Nearest ER / Hospital →
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="submit"
                    disabled={bookingBusy || doctors.length === 0}
                    className="w-full py-3 bg-[#1B3E2F] text-white rounded-xl text-sm font-medium hover:bg-[#143024] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {bookingBusy ? 'Confirming with clinic...' : 'Generate Token & Confirm Booking'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Doctor Directory & Live Slot Explorer Modal */}
      {isDoctorDirectoryOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-label="Clinic Doctors Directory"
            className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-3xl max-h-[88vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4]">
              <div>
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">Clinic Doctors &amp; Real-Time Slot Availability</h3>
                <p className="text-xs text-[#5A6D62]">Search physicians by name, speciality, or room and book an open slot directly.</p>
              </div>
              <button onClick={() => setIsDoctorDirectoryOpen(false)} className="cursor-pointer">
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="relative sm:col-span-1">
                <MagnifyingGlassIcon className="w-4 h-4 text-[#829489] absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={doctorSearchQuery}
                  onChange={(e) => setDoctorSearchQuery(e.target.value)}
                  placeholder="Search doctor, speciality..."
                  className="w-full pl-9 pr-3 py-2 border border-[#E2ECE4] rounded-xl bg-[#FAF9F5]"
                />
              </div>
              <select
                value={doctorDeptFilter}
                onChange={(e) => setDoctorDeptFilter(e.target.value)}
                className="px-3 py-2 border border-[#E2ECE4] rounded-xl bg-[#FAF9F5]"
              >
                <option value="all">All Specialities &amp; Rooms</option>
                {Array.from(new Set(doctors.map((d) => d.specialty).filter(Boolean))).map((spec) => (
                  <option key={String(spec)} value={String(spec)}>{spec}</option>
                ))}
              </select>
              <input
                type="date"
                value={directoryDate}
                onChange={(e) => {
                  setDirectoryDate(e.target.value)
                  setDirectorySlotsByDoc({})
                }}
                className="px-3 py-2 border border-[#E2ECE4] rounded-xl bg-[#FAF9F5]"
              />
            </div>

            <div className="space-y-3">
              {doctors
                .filter((d) => {
                  const q = doctorSearchQuery.trim().toLowerCase()
                  const matchesQ =
                    !q ||
                    d.name.toLowerCase().includes(q) ||
                    (d.specialty || '').toLowerCase().includes(q) ||
                    (d.department || '').toLowerCase().includes(q)
                  const matchesDept =
                    doctorDeptFilter === 'all' ||
                    (d.specialty || '').toLowerCase() === doctorDeptFilter.toLowerCase()
                  return matchesQ && matchesDept
                })
                .map((doc) => {
                  const slots = directorySlotsByDoc[doc.id]
                  const loadingThis = directorySlotsLoading === doc.id
                  return (
                    <div key={doc.id} className="p-4 rounded-2xl border border-[#E2ECE4] bg-[#FAF9F5] space-y-3 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="font-serif font-bold text-base text-[#1B3E2F]">{doc.name}</div>
                          <div className="text-[#5A6D62]">
                            {doc.specialty || 'General Medicine'} • {doc.department || 'OPD'} • {doc.consultationHours || '09:00 AM – 06:30 PM IST'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleLoadDirectorySlots(doc.id, directoryDate)}
                            disabled={loadingThis}
                            className="px-3 py-1.5 rounded-xl border border-[#D5E4D8] bg-white text-[#1B3E2F] font-semibold hover:bg-[#EFF5EE] cursor-pointer"
                          >
                            {loadingThis ? 'Checking...' : slots ? 'Refresh Slots' : 'View Open Slots'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBookDoctorId(doc.id)
                              setBookDate(directoryDate)
                              setBookingError('')
                              setIsDoctorDirectoryOpen(false)
                              setIsBookingModalOpen(true)
                            }}
                            className="px-3 py-1.5 rounded-xl bg-[#1B3E2F] text-white font-semibold hover:bg-[#143024] cursor-pointer"
                          >
                            Book Doctor
                          </button>
                        </div>
                      </div>

                      {slots && (
                        <div className="pt-2 border-t border-[#E2ECE4]">
                          <p className="text-[11px] font-semibold text-[#5A6D62] mb-2">
                            Slots on {directoryDate} (click an open slot to book):
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {slots.map((slot) => (
                              <button
                                key={slot.time}
                                type="button"
                                disabled={!slot.available}
                                onClick={() => {
                                  setBookDoctorId(doc.id)
                                  setBookDate(directoryDate)
                                  setBookTime(slot.time)
                                  setBookingError('')
                                  setIsDoctorDirectoryOpen(false)
                                  setIsBookingModalOpen(true)
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                                  slot.available
                                    ? 'bg-white border-[#CBE2D2] text-[#1B3E2F] hover:bg-[#1B3E2F] hover:text-white cursor-pointer'
                                    : 'bg-stone-100 border-stone-200 text-stone-400 line-through cursor-not-allowed'
                                }`}
                              >
                                {slot.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
            </div>
          </div>
        </div>
      )}

      {/* All Appointments & History Filter Modal */}
      {isAllAppointmentsOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-2xl max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4]">
              <div>
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">My Appointment History</h3>
                <p className="text-xs text-[#5A6D62]">Track upcoming, completed, rescheduled, and cancelled clinic visits.</p>
              </div>
              <button onClick={() => setIsAllAppointmentsOpen(false)} className="cursor-pointer">
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: `All (${patientAppts.length})` },
                  { id: 'upcoming', label: `Upcoming (${upcomingAppts.length})` },
                  { id: 'completed', label: `Completed (${patientAppts.filter((a) => a.status === 'completed').length})` },
                  { id: 'rescheduled', label: `Rescheduled (${patientAppts.filter((a) => (a.rescheduleCount || 0) > 0).length})` },
                  { id: 'cancelled', label: `Cancelled (${patientAppts.filter((a) => a.status === 'cancelled').length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setApptHistoryFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-full font-semibold border transition-colors cursor-pointer ${
                    apptHistoryFilter === tab.id
                      ? 'bg-[#1B3E2F] text-white border-[#1B3E2F]'
                      : 'bg-[#FAF9F5] text-[#5A6D62] border-[#E2ECE4] hover:text-[#1B3E2F]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="space-y-2.5 text-xs">
              {(() => {
                const list = patientAppts.filter((a) => {
                  if (apptHistoryFilter === 'upcoming') return ['scheduled', 'confirmed', 'checked-in', 'in-progress'].includes(a.status)
                  if (apptHistoryFilter === 'completed') return a.status === 'completed'
                  if (apptHistoryFilter === 'cancelled') return a.status === 'cancelled'
                  if (apptHistoryFilter === 'rescheduled') return (a.rescheduleCount || 0) > 0
                  return true
                })
                if (list.length === 0) {
                  return (
                    <div className="py-8 text-center text-[#5A6D62] bg-[#FAF9F5] rounded-2xl border border-dashed border-[#E2ECE4]">
                      No appointments found in this category.
                    </div>
                  )
                }
                return list.map((apt) => {
                  const triageMeta = getTriageBadgeMeta(apt.triageLevel)
                  return (
                    <div
                      key={apt.id}
                      onClick={() => {
                        setIsAllAppointmentsOpen(false)
                        setApptActionError('')
                        setSelectedAppt(apt)
                      }}
                      className="p-3.5 rounded-2xl border border-[#E2ECE4] bg-[#FAF9F5] hover:border-[#1B3E2F]/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-serif font-bold text-sm text-[#1B3E2F]">{apt.type}</span>
                          {apt.token && (
                            <span className="font-mono text-[10px] font-bold bg-[#EFF5EE] text-[#1B3E2F] border border-[#CBE2D2] px-2 py-0.5 rounded-md">
                              {apt.token}
                            </span>
                          )}
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${triageMeta.className}`}>
                            {triageMeta.label}
                          </span>
                          {(apt.rescheduleCount || 0) > 0 && (
                            <span className="text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                              Rescheduled
                            </span>
                          )}
                        </div>
                        <div className="text-[#5A6D62]">
                          {apt.date} • {apt.time} • {apt.doctorName} ({apt.room || 'Room 02'})
                        </div>
                        {apt.notes && <div className="text-[11px] text-[#3B5347]">{apt.notes}</div>}
                      </div>
                      <span className="text-[11px] font-bold text-[#2D5A43] bg-white border border-[#D5E4D8] px-3 py-1 rounded-full self-start sm:self-center">
                        {formatAppointmentStatusLabel(apt.status)}
                      </span>
                    </div>
                  )
                })
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Medical Records & ABHA Profile Modal */}
      {isRecordsModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-xl max-h-[85vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4] mb-4">
              <div>
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">Patient Health Records</h3>
                <p className="text-xs text-[#5A6D62]">National Digital Health Mission (ABDM/ABHA)</p>
              </div>
              <button onClick={() => setIsRecordsModalOpen(false)} className="cursor-pointer">
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-4 bg-[#EFF5EE] rounded-2xl border border-[#E2ECE4]">
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="font-bold text-[#1B3E2F] text-base">{currentPatient.name}</h4>
                    <p className="text-xs text-[#5A6D62]">DOB: {currentPatient.dateOfBirth} • Age: {currentPatient.age} yrs • Blood Group: {currentPatient.bloodGroup || 'Not recorded'}</p>
                  </div>
                  <span className="text-xs font-mono font-bold bg-white text-[#1B3E2F] px-2.5 py-1 rounded-lg border border-[#E2ECE4]">
                    {currentPatient.gender}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-[#E2ECE4] text-xs">
                  <div>
                    <span className="text-[#829489] block">ABHA Number</span>
                    <span className="font-mono font-bold text-[#1E2D25]">{abhaProfileData?.abhaNumber || currentPatient.abhaId || 'Not provided'}</span>
                    {(abhaProfileData?.abhaAddress || currentPatient.abhaAddress) && (
                      <span className="block font-mono text-[10px] text-[#5A6D62] mt-0.5">
                        {abhaProfileData?.abhaAddress || currentPatient.abhaAddress}
                      </span>
                    )}
                    <span className={`block text-[10px] mt-0.5 font-bold ${currentPatient.abhaVerified ? 'text-emerald-700' : 'text-amber-800'}`}>
                      {currentPatient.abhaVerified ? '✓ Verified with ABDM' : (currentPatient.abhaId ? '⚠ Not verified' : '⚪ Not linked')}
                    </span>
                    {currentPatient.abhaVerified ? (
                      <button
                        onClick={handleOpenAbhaCard}
                        className="mt-1 text-[11px] font-bold text-forest-green hover:underline hover:text-emerald-700 block cursor-pointer inline-flex items-center gap-1"
                      >
                        <IdentificationIcon className="w-3.5 h-3.5" />
                        View ABHA Card &amp; QR
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          setLinkAbhaNumber(currentPatient.abhaId && !currentPatient.abhaId.includes('X') ? currentPatient.abhaId : '')
                          setLinkAbhaAddress(currentPatient.abhaAddress || '')
                          setLinkAbhaStep('input')
                          setLinkAbhaError('')
                          setLinkAbhaSuccessMsg('')
                          setIsLinkAbhaOpen(true)
                        }}
                        className="mt-1 text-[11px] font-bold text-forest-green underline hover:text-emerald-700 block cursor-pointer"
                      >
                        {currentPatient.abhaId ? 'Verify with ABDM OTP' : '+ Link ABHA Account'}
                      </button>
                    )}
                  </div>
                  <div>
                    <span className="text-[#829489] block">Aadhaar (Masked)</span>
                    <span className="font-mono font-bold text-[#1E2D25]">{currentPatient.aadhaar || 'Not provided'}</span>
                  </div>
                  <div>
                    <span className="text-[#829489] block">PAN Number</span>
                    <span className="font-mono font-bold text-[#1E2D25]">{currentPatient.pan || 'Not provided'}</span>
                  </div>
                  <div>
                    <span className="text-[#829489] block">Emergency Contact</span>
                    <span className="font-medium text-[#1E2D25]">{currentPatient.emergencyContact || 'Not provided'}</span>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-[#E2ECE4]">
                  <span className="text-[#829489] block text-xs font-semibold mb-1.5">
                    Preferred Voice & Read-Aloud Language
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {[
                      { key: 'en', label: 'English' },
                      { key: 'hi', label: 'हिन्दी' },
                      { key: 'mr', label: 'मराठी' },
                      { key: 'bn', label: 'বাংলা' }
                    ].map(l => (
                      <button
                        key={l.key}
                        type="button"
                        onClick={() => handleSelectLanguage(l.key as any)}
                        className={`py-1.5 px-2 rounded-lg text-xs font-bold border transition-all text-center ${
                          patientLang === l.key
                            ? 'bg-forest-green text-white border-forest-green shadow-xs'
                            : 'bg-white text-stone-700 border-[#E2ECE4] hover:border-forest-green'
                        }`}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="font-serif font-bold text-sm text-[#1B3E2F] mb-2">Past Consultations & Summaries</h4>
                {consultations.length === 0 ? (
                  <p className="text-xs text-[#5A6D62] p-4 rounded-2xl bg-[#FAF9F5] border border-[#E2ECE4]">
                    No past consultations recorded yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {consultations.map(c => (
                      <div key={c.id} className="p-3.5 bg-[#FAF9F5] border border-[#E2ECE4] rounded-2xl text-xs space-y-1.5">
                        <div className="flex justify-between font-bold text-[#1B3E2F]">
                          <span>{c.doctorName}</span>
                          <span className="text-[#5A6D62]">{c.date}</span>
                        </div>
                        <p><strong className="text-[#5A6D62]">Diagnosis:</strong> {c.diagnosis}</p>
                        <p><strong className="text-[#5A6D62]">Prescription:</strong> {c.prescription}</p>
                        <p><strong className="text-[#5A6D62]">Vitals:</strong> {c.vitals}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 pt-3 border-t border-[#E2ECE4]">
              <button
                onClick={() => setIsRecordsModalOpen(false)}
                className="w-full py-2.5 bg-[#1B3E2F] text-white rounded-xl text-xs font-bold hover:bg-[#143024] cursor-pointer"
              >
                Close Records
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Message Care Team Modal */}
      {isMessageModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4] mb-4">
              <div>
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">Message Care Team</h3>
                <p className="text-xs text-[#5A6D62]">Direct communication with Dr. Pratik Sharma</p>
              </div>
              <button onClick={() => setIsMessageModalOpen(false)} className="cursor-pointer">
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            {messageSent ? (
              <div className="py-8 text-center space-y-2">
                <div className="w-12 h-12 rounded-full bg-[#EFF5EE] text-[#1B3E2F] flex items-center justify-center mx-auto">
                  <CheckCircleIcon className="w-6 h-6 text-[#2D5A43]" />
                </div>
                <h4 className="font-serif font-bold text-base text-[#1B3E2F]">Message Sent</h4>
                <p className="text-xs text-[#5A6D62]">Your care team has received your message and will respond shortly.</p>
              </div>
            ) : (
              <form onSubmit={handleSendMessage} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-[#1E2D25] uppercase tracking-wider mb-1">
                    Your Question or Update
                  </label>
                  <textarea
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Type your message regarding symptoms, medications, or upcoming visit..."
                    rows={4}
                    className="w-full px-3 py-2 border border-[#E2ECE4] rounded-xl text-sm"
                    required
                  />
                </div>
                <div className="flex space-x-3">
                  <button
                    type="submit"
                    className="flex-1 py-2.5 bg-[#1B3E2F] text-white rounded-xl text-xs font-bold hover:bg-[#143024] cursor-pointer"
                  >
                    Send Message
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsMessageModalOpen(false)}
                    className="px-4 py-2.5 border border-[#E2ECE4] text-[#5A6D62] rounded-xl text-xs font-bold cursor-pointer hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Link / Verify ABHA Modal */}
      {isLinkAbhaOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4] mb-4">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon className="w-5 h-5 text-forest-green" />
                <div>
                  <h3 className="font-serif font-bold text-base text-[#1B3E2F]">Link & Verify ABHA</h3>
                  <p className="text-[11px] text-[#5A6D62]">National Digital Health Mission (ABDM)</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsLinkAbhaOpen(false)
                  setLinkAbhaStep('input')
                  setLinkAbhaError('')
                }}
                className="cursor-pointer"
              >
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            {linkAbhaStep === 'success' ? (
              <div className="py-6 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto">
                  <CheckCircleIcon className="w-6 h-6 text-emerald-700" />
                </div>
                <h4 className="font-serif font-bold text-base text-[#1B3E2F]">ABHA Verified & Linked</h4>
                <p className="text-xs text-[#5A6D62] leading-relaxed">
                  {linkAbhaSuccessMsg || 'Your ABHA identity has been verified via ABDM and linked to your patient profile.'}
                </p>
                <button
                  onClick={() => setIsLinkAbhaOpen(false)}
                  className="w-full py-2.5 bg-forest-green text-white rounded-xl text-xs font-bold hover:bg-forest-green/90"
                >
                  Done
                </button>
              </div>
            ) : linkAbhaStep === 'otp' ? (
              <div className="space-y-4">
                <div className="p-3 bg-[#EFF5EE] rounded-xl border border-[#E2ECE4]">
                  <p className="text-xs font-bold text-forest-green">OTP Verification</p>
                  <p className="text-[11px] text-[#5A6D62] mt-0.5">
                    ABDM sent a 6-digit OTP to the mobile registered against <strong>{linkMaskedAbha}</strong>.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-800 mb-1">Enter 6-Digit OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={linkAbhaOtp}
                    onChange={(e) => setLinkAbhaOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                    placeholder="••••••"
                    className="w-full px-4 py-2.5 rounded-xl border border-stone-200 font-mono tracking-[0.4em] text-sm text-stone-800 text-center focus:outline-hidden focus:border-forest-green"
                  />
                  <div className="flex items-center justify-between text-[11px] pt-1">
                    <span className="text-[#5A6D62]">
                      {linkResendCooldown > 0 ? (
                        `Resend OTP in ${linkResendCooldown}s`
                      ) : linkResendCount >= 3 ? (
                        <span className="text-amber-800 font-semibold">Resend limit reached (3/3)</span>
                      ) : (
                        `Resends left: ${3 - linkResendCount}`
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={handleResendLinkOtp}
                      disabled={linkAbhaBusy || linkResendCooldown > 0 || linkResendCount >= 3}
                      className="font-semibold text-forest-green hover:underline disabled:opacity-40 disabled:no-underline cursor-pointer flex items-center gap-1"
                    >
                      <ArrowPathIcon className={`w-3.5 h-3.5 ${linkAbhaBusy ? 'animate-spin' : ''}`} />
                      Resend OTP
                    </button>
                  </div>
                </div>

                {linkAbhaError && (
                  <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                    {linkAbhaError}
                  </p>
                )}

                <div className="flex gap-2">
                  <button
                    onClick={handleVerifyLinkOtp}
                    disabled={linkAbhaBusy || linkAbhaOtp.length !== 6}
                    className="flex-1 py-2.5 bg-forest-green text-white rounded-xl text-xs font-bold hover:bg-forest-green/90 disabled:opacity-50"
                  >
                    {linkAbhaBusy ? 'Verifying OTP…' : 'Verify & Link ABHA'}
                  </button>
                  <button
                    onClick={() => {
                      setLinkAbhaStep('input')
                      setLinkAbhaOtp('')
                      setLinkAbhaError('')
                    }}
                    className="px-4 py-2.5 border border-stone-200 text-stone-600 rounded-xl text-xs font-semibold hover:bg-stone-50"
                  >
                    Back
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {linkAbhaStatus && !linkAbhaStatus.configured && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-relaxed">
                    <p className="font-bold mb-0.5">ABDM Verification Unavailable</p>
                    <p>
                      This server is missing credentials (<span className="font-mono">{linkAbhaStatus.missing.join(', ')}</span>).
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLinkIdType('abha-number')
                      setLinkOtpSystem('aadhaar')
                      setLinkAbhaError('')
                    }}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border ${
                      linkIdType === 'abha-number'
                        ? 'bg-[#EFF5EE] border-forest-green text-forest-green'
                        : 'bg-white border-stone-200 text-stone-600'
                    }`}
                  >
                    ABHA Number
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLinkIdType('abha-address')
                      setLinkOtpSystem('abdm')
                      setLinkAbhaError('')
                    }}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border ${
                      linkIdType === 'abha-address'
                        ? 'bg-[#EFF5EE] border-forest-green text-forest-green'
                        : 'bg-white border-stone-200 text-stone-600'
                    }`}
                  >
                    ABHA Address
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLinkOtpSystem('aadhaar')}
                    className={`py-1 px-2 rounded-lg text-[10px] font-semibold border ${
                      linkOtpSystem === 'aadhaar'
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-900'
                        : 'bg-white border-stone-200 text-stone-600'
                    }`}
                  >
                    Aadhaar OTP (UIDAI)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLinkOtpSystem('abdm')}
                    className={`py-1 px-2 rounded-lg text-[10px] font-semibold border ${
                      linkOtpSystem === 'abdm'
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-900'
                        : 'bg-white border-stone-200 text-stone-600'
                    }`}
                  >
                    ABHA Mobile OTP (ABDM)
                  </button>
                </div>

                {linkIdType === 'abha-number' ? (
                  <div>
                    <label className="block text-xs font-bold text-stone-800 mb-1">14-Digit ABHA Number</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={linkAbhaNumber}
                      onChange={(e) => setLinkAbhaNumber(formatAbhaInput(e.target.value))}
                      placeholder="XX-XXXX-XXXX-XXXX"
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 font-mono text-xs text-stone-800 focus:outline-hidden focus:border-forest-green"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-stone-800 mb-1">ABHA Address</label>
                    <input
                      type="text"
                      value={linkAbhaAddress}
                      onChange={(e) => setLinkAbhaAddress(e.target.value)}
                      placeholder="e.g. name@sbx"
                      className="w-full px-3 py-2.5 rounded-xl border border-stone-200 font-mono text-xs text-stone-800 focus:outline-hidden focus:border-forest-green"
                    />
                  </div>
                )}

                <p className="text-[10px] text-[#5A6D62]">
                  ABDM will send a 6-digit OTP to your registered mobile via {linkOtpSystem === 'abdm' ? 'ABDM' : 'UIDAI'} to confirm ownership.
                </p>

                {linkAbhaError && (
                  <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                    {linkAbhaError}
                  </p>
                )}

                <div className="flex gap-2">
                  <button
                    onClick={handleRequestLinkOtp}
                    disabled={
                      linkAbhaBusy ||
                      (linkIdType === 'abha-number'
                        ? linkAbhaNumber.replace(/[^0-9]/g, '').length !== 14
                        : !/^[\w.\-]{3,64}@(abha|sbx|ndhm)$/i.test(linkAbhaAddress.trim()))
                    }
                    className="flex-1 py-2.5 bg-forest-green text-white rounded-xl text-xs font-bold hover:bg-forest-green/90 disabled:opacity-50"
                  >
                    {linkAbhaBusy ? 'Requesting OTP…' : 'Send ABDM OTP'}
                  </button>
                  <button
                    onClick={() => setIsLinkAbhaOpen(false)}
                    className="px-4 py-2.5 border border-stone-200 text-stone-600 rounded-xl text-xs font-semibold hover:bg-stone-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ABHA Linked Profile Information Modal */}
      {isAbhaProfileModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-lg p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4] mb-4">
              <div>
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">ABHA-Linked Profile</h3>
                <p className="text-xs text-[#5A6D62]">Verified via Ayushman Bharat Digital Mission (ABDM)</p>
              </div>
              <button onClick={() => setIsAbhaProfileModalOpen(false)} className="cursor-pointer">
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-[#EFF5EE] border border-[#D5E4D8] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#1B3E2F]">ABHA Number</span>
                  <span className="font-mono font-bold text-[#1B3E2F]">
                    {abhaProfileData?.abhaNumber || currentPatient.abhaId || 'Not available'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#5A6D62]">ABHA Address</span>
                  <span className="font-mono font-semibold text-[#1E2D25]">
                    {abhaProfileData?.abhaAddress || currentPatient.abhaAddress || 'Not linked'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#5A6D62]">Status</span>
                  <span className="font-bold text-emerald-700">
                    {abhaProfileData?.abhaVerified ? '✓ Verified with ABDM' : 'Pending'}
                  </span>
                </div>
                {abhaProfileData?.abhaVerifiedAt && (
                  <div className="flex items-center justify-between">
                    <span className="text-[#5A6D62]">Verified At</span>
                    <span className="text-[#1E2D25]">{new Date(abhaProfileData.abhaVerifiedAt).toLocaleString()}</span>
                  </div>
                )}
              </div>

              {abhaProfileData?.profile ? (
                <div className="p-3.5 rounded-2xl bg-[#FAF9F5] border border-[#E2ECE4] space-y-2">
                  <p className="font-bold text-[#1B3E2F] uppercase tracking-wider text-[10px]">
                    ABDM Profile Demographics
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[#829489] block">Legal Name</span>
                      <span className="font-semibold text-[#1E2D25]">{abhaProfileData.profile.name || currentPatient.name}</span>
                    </div>
                    <div>
                      <span className="text-[#829489] block">Gender</span>
                      <span className="font-semibold text-[#1E2D25]">{abhaProfileData.profile.gender || currentPatient.gender}</span>
                    </div>
                    <div>
                      <span className="text-[#829489] block">Date of Birth</span>
                      <span className="font-semibold text-[#1E2D25]">{abhaProfileData.profile.dateOfBirth || currentPatient.dateOfBirth || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[#829489] block">Mobile</span>
                      <span className="font-mono font-semibold text-[#1E2D25]">{abhaProfileData.profile.mobile || currentPatient.phone || '—'}</span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-[#829489] block">Address</span>
                      <span className="font-medium text-[#1E2D25]">
                        {abhaProfileData.profile.address || [abhaProfileData.profile.districtName, abhaProfileData.profile.stateName, abhaProfileData.profile.pincode].filter(Boolean).join(', ') || currentPatient.address || '—'}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-[#5A6D62] bg-[#FAF9F5] p-3 rounded-xl border border-[#E2ECE4]">
                  Verify your ABHA session via ABHA OTP to refresh full ABDM demographic records and download your official ABHA Card &amp; QR code.
                </p>
              )}
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              {abhaProfileData?.hasActiveAbdmSession && (
                <button
                  type="button"
                  onClick={handleRefreshAbhaProfile}
                  disabled={abhaProfileLoading}
                  className="px-4 py-2.5 border border-[#D5E4D8] text-[#1B3E2F] rounded-xl text-xs font-bold hover:bg-[#EFF5EE] cursor-pointer disabled:opacity-50"
                >
                  {abhaProfileLoading ? 'Refreshing…' : 'Refresh from ABDM'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsAbhaProfileModalOpen(false)
                  handleOpenAbhaCard()
                }}
                className="flex-1 py-2.5 bg-[#1B3E2F] text-white rounded-xl text-xs font-bold hover:bg-[#143024] cursor-pointer"
              >
                View Official Card &amp; QR
              </button>
              <button
                type="button"
                onClick={() => setIsAbhaProfileModalOpen(false)}
                className="px-4 py-2.5 border border-stone-200 text-stone-600 rounded-xl text-xs font-semibold hover:bg-stone-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ABHA Digital Health Card & Scan & Share Modal (CRT_ABHA_114 & CRT_ABHA_115) */}
      {isAbhaCardModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-[#E2ECE4] w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4] mb-4">
              <div className="flex items-center gap-2">
                <IdentificationIcon className="w-5 h-5 text-forest-green" />
                <div>
                  <h3 className="font-serif font-bold text-base text-[#1B3E2F]">Ayushman Bharat Health Account</h3>
                  <p className="text-[11px] text-[#5A6D62]">National Health Authority • Verified Digital Health ID</p>
                </div>
              </div>
              <button
                onClick={() => setIsAbhaCardModalOpen(false)}
                className="cursor-pointer text-stone-400 hover:text-stone-600"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            {abhaCardLoading ? (
              <div className="py-12 text-center space-y-3">
                <ArrowPathIcon className="w-8 h-8 text-forest-green animate-spin mx-auto" />
                <p className="text-xs text-[#5A6D62]">Retrieving official ABHA card &amp; QR credentials from ABDM…</p>
              </div>
            ) : (
              <div className="space-y-4">
                {abhaCardError && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                    <p className="font-semibold">{abhaCardError}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAbhaCardModalOpen(false)
                        setLinkAbhaNumber(currentPatient.abhaId && !currentPatient.abhaId.includes('X') ? currentPatient.abhaId : '')
                        setLinkAbhaAddress(currentPatient.abhaAddress || '')
                        setLinkAbhaStep('input')
                        setLinkAbhaError('')
                        setIsLinkAbhaOpen(true)
                      }}
                      className="px-3 py-1.5 rounded-lg bg-forest-green text-white text-[11px] font-bold cursor-pointer"
                    >
                      Verify ABHA OTP to Refresh Session
                    </button>
                  </div>
                )}

                {/* Official ABHA Card Presentation */}
                {abhaCardBase64 ? (
                  <div className="rounded-2xl overflow-hidden border border-emerald-300 shadow-md bg-stone-900 flex items-center justify-center p-2">
                    <img
                      src={`data:${abhaCardMime};base64,${abhaCardBase64}`}
                      alt="ABHA Card"
                      className="w-full max-w-[420px] rounded-xl object-contain"
                    />
                  </div>
                ) : (
                  <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-300 text-center">
                    <p className="font-mono font-bold text-forest-green text-sm">{abhaProfileData?.abhaNumber || currentPatient?.abhaId}</p>
                    <p className="text-xs text-stone-600 mt-1">{currentPatient?.name}</p>
                  </div>
                )}

                {/* Scan & Share OPD Counter Fast Check-in (CRT_ABHA_114/115) */}
                {abhaQrBase64 && (
                  <div className="p-3.5 bg-[#EFF5EE] rounded-2xl border border-[#E2ECE4] flex items-center gap-4">
                    <img
                      src={`data:${abhaQrMime};base64,${abhaQrBase64}`}
                      alt="ABHA Scan & Share QR"
                      className="w-20 h-20 bg-white p-1 rounded-xl border border-stone-200 object-contain shadow-xs shrink-0"
                    />
                    <div className="text-xs">
                      <p className="font-bold text-[#1B3E2F] flex items-center gap-1.5">
                        <QrCodeIcon className="w-4 h-4 text-forest-green" />
                        <span>ABDM Scan &amp; Share Fast Check-in</span>
                      </p>
                      <p className="text-[11px] text-[#5A6D62] mt-0.5 leading-relaxed">
                        Scan this QR code at hospital OPD reception counters to share your verified ABHA profile.
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  {abhaCardBase64 && (
                    <button
                      onClick={handleDownloadAbhaCard}
                      className="flex-1 py-2.5 bg-forest-green text-white rounded-xl text-xs font-bold hover:bg-forest-green/90 inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <ArrowDownTrayIcon className="w-4 h-4" />
                      Download ABHA Card
                    </button>
                  )}
                  <button
                    onClick={() => setIsAbhaCardModalOpen(false)}
                    className="px-4 py-2.5 border border-stone-200 text-stone-600 rounded-xl text-xs font-semibold hover:bg-stone-50 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
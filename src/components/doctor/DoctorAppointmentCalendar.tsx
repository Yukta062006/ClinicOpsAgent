import React, { useMemo, useState } from 'react'
import {
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  ArrowPathIcon,
  XMarkIcon,
  ExclamationTriangleIcon,
  DocumentTextIcon,
  UserIcon,
  ClipboardDocumentCheckIcon,
} from '@heroicons/react/24/outline'
import {
  Appointment,
  Consultation,
  Patient,
  QueueItem,
  formatAppointmentStatusLabel,
  formatAppointmentTime12h,
} from '../../context/DataContext'
import { getTriageBadgeMeta } from '../../utils/triage'

export type CalendarViewMode = 'day' | 'week' | 'month' | 'agenda'

export interface FollowUpEntry {
  consultationId: string
  patientId: string
  patientName: string
  doctorName: string
  followUpDate: string
  sourceDate: string
  diagnosis: string
}

interface DoctorAppointmentCalendarProps {
  appointments: Appointment[]
  queue: QueueItem[]
  consultations: Consultation[]
  patients: Patient[]
  doctorName: string
  isSyncing: boolean
  syncError: string | null
  mode?: 'compact' | 'full'
  onViewFullCalendar?: () => void
  onRefresh: () => Promise<void>
  onViewPatientProfile: (patientInfo: { id: string; name: string }) => void
  onViewMedicalHistory: (patientId: string) => void
  onOpenConsultation: (queueItem: QueueItem) => void
  onViewConsultationSummary: (consultation: Consultation) => void
  onUpdateAppointmentStatus?: (appointmentId: string, status: 'confirmed' | 'in-progress' | 'completed') => Promise<void>
  onCancelAppointment?: (appointmentId: string) => Promise<void>
}

const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const CLINIC_DAY_HOURS = ['09', '10', '11', '12', '13', '14', '15', '16', '17']

export function getTodayIST(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return new Date().toISOString().split('T')[0]
  }
}

export function formatDateIN(ymd?: string | null): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—'
  const [y, m, d] = ymd.split('-')
  return `${d}/${m}/${y}`
}

function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split('-').map(Number)
  return { year: y, month: m, day: d }
}

function toYmd(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function addDaysYmd(ymd: string, delta: number): string {
  const { year, month, day } = parseYmd(ymd)
  const dt = new Date(Date.UTC(year, month - 1, day + delta))
  return toYmd(dt)
}

function addMonthsYmd(ymd: string, delta: number): string {
  const { year, month, day } = parseYmd(ymd)
  const firstOfTarget = new Date(Date.UTC(year, month - 1 + delta, 1))
  const daysInTargetMonth = new Date(
    Date.UTC(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth() + 1, 0)
  ).getUTCDate()
  return toYmd(
    new Date(
      Date.UTC(
        firstOfTarget.getUTCFullYear(),
        firstOfTarget.getUTCMonth(),
        Math.min(day, daysInTargetMonth)
      )
    )
  )
}

function getMondayOfWeekYmd(ymd: string): string {
  const { year, month, day } = parseYmd(ymd)
  const dt = new Date(Date.UTC(year, month - 1, day))
  const utcDay = dt.getUTCDay() // 0=Sun..6=Sat
  const offsetToMon = utcDay === 0 ? -6 : 1 - utcDay
  return addDaysYmd(ymd, offsetToMon)
}

function getWeekdayShort(ymd: string): string {
  const { year, month, day } = parseYmd(ymd)
  const dt = new Date(Date.UTC(year, month - 1, day))
  const idx = (dt.getUTCDay() + 6) % 7 // Mon=0..Sun=6
  return WEEKDAYS_MON_FIRST[idx]
}

function getMonthGridYmds(ymd: string): Array<{ ymd: string; inCurrentMonth: boolean }> {
  const { year, month } = parseYmd(ymd)
  const firstOfMonth = `${year}-${String(month).padStart(2, '0')}-01`
  const gridStart = getMondayOfWeekYmd(firstOfMonth)
  const cells: Array<{ ymd: string; inCurrentMonth: boolean }> = []
  for (let i = 0; i < 42; i++) {
    const cellYmd = addDaysYmd(gridStart, i)
    const { month: cellMonth } = parseYmd(cellYmd)
    cells.push({ ymd: cellYmd, inCurrentMonth: cellMonth === month })
  }
  return cells
}

function resolveDisplayStatus(appt: Appointment, linkedQueue?: QueueItem): {
  key: 'scheduled' | 'confirmed' | 'checked-in' | 'waiting' | 'in-progress' | 'completed' | 'cancelled'
  label: string
  badgeClass: string
  dotClass: string
} {
  const st = (appt.status || 'scheduled').toLowerCase()
  const qSt = (linkedQueue?.status || appt.queueStatus || '').toLowerCase()

  if (st === 'cancelled') {
    return {
      key: 'cancelled',
      label: 'Cancelled',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200 line-through',
      dotClass: 'bg-rose-500',
    }
  }
  if (st === 'completed') {
    return {
      key: 'completed',
      label: 'Completed',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      dotClass: 'bg-emerald-700',
    }
  }
  if (st === 'in-progress' || qSt === 'in-progress') {
    return {
      key: 'in-progress',
      label: 'In Progress',
      badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      dotClass: 'bg-emerald-500',
    }
  }
  if (st === 'checked-in') {
    if (qSt === 'waiting') {
      return {
        key: 'waiting',
        label: 'Waiting',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        dotClass: 'bg-amber-500',
      }
    }
    return {
      key: 'checked-in',
      label: qSt === 'called' ? 'Checked-in (Called)' : 'Checked-in',
      badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
      dotClass: 'bg-teal-600',
    }
  }
  if (st === 'confirmed') {
    return {
      key: 'confirmed',
      label: 'Confirmed',
      badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
      dotClass: 'bg-blue-600',
    }
  }
  return {
    key: 'scheduled',
    label: formatAppointmentStatusLabel(st),
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
    dotClass: 'bg-stone-500',
  }
}

export default function DoctorAppointmentCalendar({
  appointments,
  queue,
  consultations,
  patients,
  doctorName,
  isSyncing: _isSyncing,
  syncError,
  mode = 'full',
  onViewFullCalendar,
  onRefresh,
  onViewPatientProfile,
  onViewMedicalHistory,
  onOpenConsultation,
  onViewConsultationSummary,
  onUpdateAppointmentStatus,
  onCancelAppointment,
}: DoctorAppointmentCalendarProps) {
  const isCompact = mode === 'compact'
  const todayIST = getTodayIST()
  const [viewMode, setViewMode] = useState<CalendarViewMode>('week')
  const [selectedDate, setSelectedDate] = useState<string>(todayIST)
  const [showCancelled, setShowCancelled] = useState<boolean>(true)
  const [selectedApptId, setSelectedApptId] = useState<string | null>(null)
  const [selectedFollowUp, setSelectedFollowUp] = useState<FollowUpEntry | null>(null)
  const [manualRefreshing, setManualRefreshing] = useState<boolean>(false)
  const [confirmCancelApptId, setConfirmCancelApptId] = useState<string | null>(null)

  const handleManualRefresh = async () => {
    if (manualRefreshing) return
    setManualRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setManualRefreshing(false)
    }
  }

  // Deduplicate appointments by ID and sort chronologically
  const uniqueAppointments = useMemo(() => {
    const map = new Map<string, Appointment>()
    for (const a of appointments) {
      if (!a?.id) continue
      map.set(a.id, a)
    }
    return Array.from(map.values()).sort((a, b) =>
      `${a.date || ''} ${a.rawTime || a.time}`.localeCompare(`${b.date || ''} ${b.rawTime || b.time}`)
    )
  }, [appointments])

  const visibleAppointments = useMemo(
    () => (showCancelled ? uniqueAppointments : uniqueAppointments.filter((a) => a.status !== 'cancelled')),
    [uniqueAppointments, showCancelled]
  )

  // Detect same-doctor date+time slot collisions across active (non-cancelled) bookings
  const conflictSlotKeys = useMemo(() => {
    const counts = new Map<string, number>()
    for (const a of uniqueAppointments) {
      if (a.status === 'cancelled' || !a.date || !a.rawTime) continue
      const key = `${a.date}|${a.rawTime}`
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    const conflicts = new Set<string>()
    for (const [k, v] of counts.entries()) {
      if (v > 1) conflicts.add(k)
    }
    return conflicts
  }, [uniqueAppointments])

  // Extract recommended follow-up dates recorded in consultations (kept strictly distinct from booked visits)
  const followUpEntries = useMemo<FollowUpEntry[]>(() => {
    const seen = new Set<string>()
    const entries: FollowUpEntry[] = []
    for (const c of consultations) {
      if (!c.followUpDate || !/^\d{4}-\d{2}-\d{2}$/.test(c.followUpDate)) continue
      if (seen.has(c.id)) continue
      seen.add(c.id)
      entries.push({
        consultationId: c.id,
        patientId: c.patientId,
        patientName: c.patientName,
        doctorName: c.doctorName,
        followUpDate: c.followUpDate,
        sourceDate: c.date,
        diagnosis: c.diagnosis || 'Recommended clinical follow-up',
      })
    }
    return entries.sort((a, b) => a.followUpDate.localeCompare(b.followUpDate))
  }, [consultations])

  const queueByAppointmentId = useMemo(() => {
    const map = new Map<string, QueueItem>()
    for (const q of queue) {
      if (q.appointmentId) map.set(q.appointmentId, q)
    }
    return map
  }, [queue])

  const selectedAppt = useMemo(
    () => (selectedApptId ? uniqueAppointments.find((a) => a.id === selectedApptId) || null : null),
    [selectedApptId, uniqueAppointments]
  )

  const selectedApptQueue = selectedAppt ? queueByAppointmentId.get(selectedAppt.id) : undefined
  const selectedApptPatient = selectedAppt ? patients.find((p) => p.id === selectedAppt.patientId) : undefined
  const selectedApptConsultation = selectedAppt
    ? consultations.find((c) => c.appointmentId === selectedAppt.id)
    : undefined

  // Calendar navigation handlers
  const handlePrev = () => {
    if (viewMode === 'month') setSelectedDate((d) => addMonthsYmd(d, -1))
    else if (viewMode === 'week') setSelectedDate((d) => addDaysYmd(d, -7))
    else setSelectedDate((d) => addDaysYmd(d, -1))
  }

  const handleNext = () => {
    if (viewMode === 'month') setSelectedDate((d) => addMonthsYmd(d, 1))
    else if (viewMode === 'week') setSelectedDate((d) => addDaysYmd(d, 7))
    else setSelectedDate((d) => addDaysYmd(d, 1))
  }

  const handleToday = () => setSelectedDate(todayIST)

  const weekDays = useMemo(() => {
    const mon = getMondayOfWeekYmd(selectedDate)
    return Array.from({ length: 7 }, (_, i) => addDaysYmd(mon, i))
  }, [selectedDate])

  const monthCells = useMemo(() => getMonthGridYmds(selectedDate), [selectedDate])

  const periodHeading = useMemo(() => {
    if (viewMode === 'day') return `${getWeekdayShort(selectedDate)}, ${formatDateIN(selectedDate)}`
    if (viewMode === 'week') return `${formatDateIN(weekDays[0])} – ${formatDateIN(weekDays[6])}`
    if (viewMode === 'month') {
      const { year, month } = parseYmd(selectedDate)
      return `${MONTH_NAMES[month - 1]} ${year}`
    }
    return `From ${formatDateIN(selectedDate)}`
  }, [viewMode, selectedDate, weekDays])

  const dayAppointments = useMemo(
    () => visibleAppointments.filter((a) => a.date === selectedDate),
    [visibleAppointments, selectedDate]
  )

  const dayFollowUps = useMemo(
    () => followUpEntries.filter((f) => f.followUpDate === selectedDate),
    [followUpEntries, selectedDate]
  )

  const agendaAppointments = useMemo(
    () => visibleAppointments.filter((a) => (a.date || '') >= selectedDate),
    [visibleAppointments, selectedDate]
  )

  const agendaFollowUps = useMemo(
    () => followUpEntries.filter((f) => f.followUpDate >= selectedDate),
    [followUpEntries, selectedDate]
  )

  const selectedDayActiveCount = dayAppointments.filter((a) => a.status !== 'cancelled').length

  return (
    <section
      aria-label="Doctor's Appointment Calendar"
      className="bg-white rounded-2xl p-5 border border-[#E2ECE4] shadow-2xs space-y-3.5 min-w-0 overflow-hidden h-full"
    >
      {/* Calendar Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-[#E6EEE8]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-[#1B3E2F] shrink-0" />
            <h2 className="text-lg font-serif font-bold text-[#1B3E2F] truncate">
              Doctor&apos;s Appointment Calendar
            </h2>
          </div>
          <p className="text-xs text-[#5A6D62] mt-0.5 truncate">
            {doctorName} • Selected: <strong className="text-[#1B3E2F]">{formatDateIN(selectedDate)}</strong> (IST)
            {selectedDate === todayIST && ' • Today'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* View Mode Switcher */}
          <div className="inline-flex p-1 rounded-xl bg-[#F4F8F4] border border-[#E2ECE4] text-xs">
            {(['day', 'week', 'month', 'agenda'] as CalendarViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`px-3 py-1 rounded-lg font-semibold capitalize transition-colors ${
                  viewMode === mode
                    ? 'bg-[#1B3E2F] text-white shadow-2xs'
                    : 'text-[#5A6D62] hover:text-[#1B3E2F]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={manualRefreshing}
            title="Refresh calendar"
            aria-label="Refresh calendar"
            className="p-2 rounded-xl border border-[#E2ECE4] bg-white text-[#1B3E2F] hover:bg-[#EFF5EE] disabled:opacity-50 transition-colors"
          >
            <ArrowPathIcon className={`w-4 h-4 ${manualRefreshing ? 'animate-spin' : ''}`} />
          </button>

          {onViewFullCalendar && (
            <button
              type="button"
              onClick={onViewFullCalendar}
              className="px-3.5 py-1.5 rounded-xl bg-[#1B3E2F] text-white text-xs font-semibold hover:bg-[#143024] transition-colors shadow-2xs"
            >
              View Full Calendar
            </button>
          )}
        </div>
      </div>

      {/* Navigation Bar & Period Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrev}
            aria-label="Previous period"
            className="p-1.5 rounded-lg border border-pale-sage bg-[#FAFBF9] text-forest-green hover:bg-[#EFF5EE]"
          >
            <ChevronLeftIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleToday}
            className="px-3 py-1.5 rounded-lg border border-pale-sage bg-[#EFF5EE] text-forest-green font-semibold hover:bg-[#E2ECE4]"
          >
            Today
          </button>
          <button
            type="button"
            onClick={handleNext}
            aria-label="Next period"
            className="p-1.5 rounded-lg border border-pale-sage bg-[#FAFBF9] text-forest-green hover:bg-[#EFF5EE]"
          >
            <ChevronRightIcon className="w-4 h-4" />
          </button>
          <span className="font-serif font-bold text-sm text-forest-green ml-1">
            {periodHeading}
          </span>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showCancelled}
            onChange={(e) => setShowCancelled(e.target.checked)}
            className="accent-[#1B3E2F]"
          />
          <span>Show cancelled</span>
        </label>
      </div>

      {syncError && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center justify-between gap-2">
          <span>Unable to sync calendar: {syncError}</span>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="px-2.5 py-1 rounded bg-white border border-rose-300 text-rose-800 font-semibold hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      )}

      {/* DAY VIEW */}
      {viewMode === 'day' && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAFBF9] border border-pale-sage rounded-lg px-3 py-2">
            <span className="font-semibold text-forest-green">
              {getWeekdayShort(selectedDate)}, {formatDateIN(selectedDate)} — {selectedDayActiveCount} active appointment{selectedDayActiveCount === 1 ? '' : 's'}
            </span>
            <span className="text-[11px] text-text-secondary">
              Unbooked slots show open windows (clinic working-hour templates not configured per doctor)
            </span>
          </div>

          {dayFollowUps.length > 0 && (
            <div className="space-y-1.5">
              {dayFollowUps.map((f) => (
                <button
                  key={f.consultationId}
                  type="button"
                  onClick={() => setSelectedFollowUp(f)}
                  className="w-full text-left p-3 rounded-xl border border-dashed border-purple-300 bg-purple-50/50 hover:bg-purple-50 flex items-center justify-between gap-2"
                >
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-purple-800 bg-purple-100 px-2 py-0.5 rounded-full mr-2">
                      Follow-up Recommended
                    </span>
                    <span className="font-bold text-forest-green">{f.patientName}</span>
                    <span className="text-text-secondary ml-2">({f.diagnosis})</span>
                  </div>
                  <span className="text-[11px] font-semibold text-purple-800">Details →</span>
                </button>
              ))}
            </div>
          )}

          {dayAppointments.length === 0 && dayFollowUps.length === 0 ? (
            <div className="py-8 text-center text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
              No appointments or follow-ups recorded on {formatDateIN(selectedDate)}.
            </div>
          ) : (
            <div className={`divide-y divide-pale-sage/60 border border-pale-sage rounded-xl overflow-hidden ${isCompact ? 'max-h-[340px] overflow-y-auto' : ''}`}>
              {CLINIC_DAY_HOURS.map((hour) => {
                const hourPrefix = `${hour}:`
                const hourAppts = dayAppointments.filter((a) => (a.rawTime || '').startsWith(hourPrefix))
                const label12 = formatAppointmentTime12h(`${hour}:00`)
                return (
                  <div key={hour} className="grid grid-cols-1 sm:grid-cols-12 bg-white">
                    <div className="sm:col-span-2 px-3 py-2.5 bg-[#FAFBF9] border-b sm:border-b-0 sm:border-r border-pale-sage/60 font-semibold text-text-secondary flex items-center gap-1">
                      <ClockIcon className="w-3.5 h-3.5 text-forest-green/70 shrink-0" />
                      <span>{label12}</span>
                    </div>
                    <div className="sm:col-span-10 p-2.5 space-y-2">
                      {hourAppts.length === 0 ? (
                        <span className="text-[11px] text-stone-400">No booking in this hour window</span>
                      ) : (
                        hourAppts.map((appt) => {
                          const linkedQ = queueByAppointmentId.get(appt.id)
                          const st = resolveDisplayStatus(appt, linkedQ)
                          const isConflict = appt.date && appt.rawTime && conflictSlotKeys.has(`${appt.date}|${appt.rawTime}`) && appt.status !== 'cancelled'
                          return (
                            <button
                              key={appt.id}
                              type="button"
                              onClick={() => setSelectedApptId(appt.id)}
                              className="w-full text-left p-2.5 rounded-lg border border-pale-sage/80 bg-[#FAFBF9] hover:bg-[#EFF5EE] transition-colors flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-forest-green">{appt.time}</span>
                                <span className="font-semibold text-stone-900">{appt.patientName}</span>
                                <span className="text-text-secondary">• {appt.type}</span>
                                {appt.token && (
                                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white border border-pale-sage text-forest-green font-semibold">
                                    {appt.token}
                                  </span>
                                )}
                                {isConflict && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded">
                                    <ExclamationTriangleIcon className="w-3 h-3" /> Conflict
                                  </span>
                                )}
                              </div>
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${st.badgeClass}`}>
                                {st.label}
                              </span>
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>
                )
              })}

              {/* Any off-hours appointments (<09:00 or >=18:00) shown chronologically */}
              {dayAppointments
                .filter((a) => {
                  const hh = (a.rawTime || '09:00').slice(0, 2)
                  return !CLINIC_DAY_HOURS.includes(hh)
                })
                .map((appt) => {
                  const linkedQ = queueByAppointmentId.get(appt.id)
                  const st = resolveDisplayStatus(appt, linkedQ)
                  return (
                    <div key={appt.id} className="p-2.5 bg-white">
                      <button
                        type="button"
                        onClick={() => setSelectedApptId(appt.id)}
                        className="w-full text-left p-2.5 rounded-lg border border-pale-sage bg-[#FAFBF9] hover:bg-[#EFF5EE] flex items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-bold text-forest-green mr-2">{appt.time}</span>
                          <span className="font-semibold text-stone-900">{appt.patientName}</span>
                          <span className="text-text-secondary ml-2">• {appt.type}</span>
                        </div>
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${st.badgeClass}`}>
                          {st.label}
                        </span>
                      </button>
                    </div>
                  )
                })}
            </div>
          )}
        </div>
      )}

      {/* WEEK VIEW */}
      {viewMode === 'week' && (
        <div className="overflow-x-auto">
          <div className="min-w-[460px] lg:min-w-0 grid grid-cols-7 gap-1.5 text-xs">
            {weekDays.map((dayYmd) => {
              const items = visibleAppointments.filter((a) => a.date === dayYmd)
              const fups = followUpEntries.filter((f) => f.followUpDate === dayYmd)
              const isToday = dayYmd === todayIST
              const isSelected = dayYmd === selectedDate
              const activeCnt = items.filter((a) => a.status !== 'cancelled').length
              return (
                <div
                  key={dayYmd}
                  className={`rounded-xl border p-2 flex flex-col min-w-0 transition-colors ${isCompact ? 'min-h-[104px] max-h-[210px] overflow-y-auto' : 'min-h-[165px]'} ${
                    isSelected
                      ? 'border-[#1B3E2F] bg-[#F1F8F3] shadow-2xs'
                      : isToday
                      ? 'border-emerald-300 bg-emerald-50/30'
                      : 'border-[#E6EEE8] bg-[#FAF9F5]/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedDate(dayYmd)}
                    className="flex items-center justify-between pb-2 mb-2 border-b border-pale-sage/60 text-left w-full"
                  >
                    <div>
                      <div className="text-[10px] font-bold uppercase text-text-secondary">{getWeekdayShort(dayYmd)}</div>
                      <div className={`font-serif font-bold text-sm ${isToday ? 'text-emerald-800' : 'text-forest-green'}`}>
                        {dayYmd.slice(8, 10)}/{dayYmd.slice(5, 7)}
                      </div>
                    </div>
                    {activeCnt > 0 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[#EFF5EE] text-forest-green">
                        {activeCnt}
                      </span>
                    )}
                  </button>

                  <div className="space-y-1.5 flex-1">
                    {items.length === 0 && fups.length === 0 ? (
                      <div className="text-[10px] text-stone-400 py-4 text-center">No visits booked</div>
                    ) : (
                      <>
                        {items.map((appt) => {
                          const linkedQ = queueByAppointmentId.get(appt.id)
                          const st = resolveDisplayStatus(appt, linkedQ)
                          return (
                            <button
                              key={appt.id}
                              type="button"
                              onClick={() => setSelectedApptId(appt.id)}
                              className="w-full text-left p-1.5 rounded-lg border border-pale-sage/70 bg-white hover:bg-[#EFF5EE] transition-colors space-y-0.5"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] font-bold text-forest-green">{appt.time}</span>
                                <span className={`w-2 h-2 rounded-full ${st.dotClass}`} title={st.label} />
                              </div>
                              <div className={`font-semibold text-[11px] truncate ${appt.status === 'cancelled' ? 'line-through text-rose-700' : 'text-stone-800'}`}>
                                {appt.patientName}
                              </div>
                              <div className="text-[10px] text-text-secondary truncate">{st.label}</div>
                            </button>
                          )
                        })}
                        {fups.map((f) => (
                          <button
                            key={f.consultationId}
                            type="button"
                            onClick={() => setSelectedFollowUp(f)}
                            className="w-full text-left p-1.5 rounded-lg border border-dashed border-purple-300 bg-purple-50/70 hover:bg-purple-50 text-[10px]"
                          >
                            <div className="font-bold text-purple-800">Follow-up</div>
                            <div className="truncate text-stone-700">{f.patientName}</div>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* MONTH VIEW */}
      {viewMode === 'month' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-text-secondary uppercase tracking-wider">
            {WEEKDAYS_MON_FIRST.map((wd) => (
              <div key={wd} className="py-1">{wd}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {monthCells.map(({ ymd, inCurrentMonth }) => {
              const cellAppts = visibleAppointments.filter((a) => a.date === ymd)
              const activeCnt = cellAppts.filter((a) => a.status !== 'cancelled').length
              const cancelledCnt = cellAppts.filter((a) => a.status === 'cancelled').length
              const followUpCnt = followUpEntries.filter((f) => f.followUpDate === ymd).length
              const isSelected = ymd === selectedDate
              const isToday = ymd === todayIST
              return (
                <button
                  key={ymd}
                  type="button"
                  onClick={() => setSelectedDate(ymd)}
                  aria-label={`Select date ${formatDateIN(ymd)}`}
                  className={`${isCompact ? 'min-h-[54px]' : 'min-h-[68px] sm:min-h-[78px]'} p-1.5 rounded-xl border text-left flex flex-col justify-between transition-colors ${
                    isSelected
                      ? 'border-forest-green bg-[#EFF5EE] ring-1 ring-forest-green/40'
                      : isToday
                      ? 'border-emerald-300 bg-emerald-50/30 hover:bg-[#EFF5EE]/50'
                      : inCurrentMonth
                      ? 'border-pale-sage/80 bg-white hover:bg-[#FAFBF9]'
                      : 'border-stone-100 bg-stone-50/60 text-stone-400'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className={`text-xs font-bold ${isToday ? 'text-emerald-800 underline' : inCurrentMonth ? 'text-forest-green' : 'text-stone-400'}`}>
                      {Number(ymd.slice(8, 10))}
                    </span>
                    {activeCnt > 0 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-forest-green text-white">
                        {activeCnt}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1 mt-1">
                    {activeCnt > 0 && (
                      <span className="text-[9px] font-semibold text-forest-green truncate">
                        {activeCnt} visit{activeCnt === 1 ? '' : 's'}
                      </span>
                    )}
                    {cancelledCnt > 0 && (
                      <span className="text-[9px] font-semibold text-rose-700 truncate">
                        {cancelledCnt} canc.
                      </span>
                    )}
                    {followUpCnt > 0 && (
                      <span className="text-[9px] font-semibold text-purple-800 truncate">
                        {followUpCnt} f/u
                      </span>
                    )}
                  </div>
                </button>
              )
            })}
          </div>

          {/* Selected Date Appointments Panel inside Month View */}
          <div className="p-3.5 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="font-serif font-bold text-sm text-forest-green">
                Schedule on {formatDateIN(selectedDate)}
              </h4>
              <button
                type="button"
                onClick={() => setViewMode('day')}
                className="text-xs font-semibold text-forest-green hover:underline"
              >
                Open Day View →
              </button>
            </div>
            {dayAppointments.length === 0 && dayFollowUps.length === 0 ? (
              <p className="text-xs text-text-secondary">No appointments or follow-up dates on {formatDateIN(selectedDate)}.</p>
            ) : (
              <div className={`space-y-1.5 ${isCompact ? 'max-h-[200px] overflow-y-auto pr-0.5' : ''}`}>
                {dayAppointments.map((appt) => {
                  const linkedQ = queueByAppointmentId.get(appt.id)
                  const st = resolveDisplayStatus(appt, linkedQ)
                  return (
                    <button
                      key={appt.id}
                      type="button"
                      onClick={() => setSelectedApptId(appt.id)}
                      className="w-full text-left p-2.5 rounded-lg border border-pale-sage bg-white hover:bg-[#EFF5EE] flex items-center justify-between gap-2"
                    >
                      <div>
                        <span className="font-bold text-forest-green mr-2">{appt.time}</span>
                        <span className="font-semibold text-stone-900">{appt.patientName}</span>
                        <span className="text-text-secondary ml-2">• {appt.type}</span>
                      </div>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${st.badgeClass}`}>
                        {st.label}
                      </span>
                    </button>
                  )
                })}
                {dayFollowUps.map((f) => (
                  <button
                    key={f.consultationId}
                    type="button"
                    onClick={() => setSelectedFollowUp(f)}
                    className="w-full text-left p-2.5 rounded-lg border border-dashed border-purple-300 bg-purple-50/70 hover:bg-purple-50 flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="text-[10px] font-bold text-purple-800 mr-2">Recommended Follow-up</span>
                      <span className="font-semibold text-stone-900">{f.patientName}</span>
                    </div>
                    <span className="text-[11px] text-purple-800 font-semibold">Inspect →</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* AGENDA VIEW */}
      {viewMode === 'agenda' && (
        <div className={`space-y-2.5 text-xs ${isCompact ? 'max-h-[320px] overflow-y-auto pr-0.5' : ''}`}>
          {agendaAppointments.length === 0 && agendaFollowUps.length === 0 ? (
            <div className="py-8 text-center text-text-secondary bg-[#FAFBF9] rounded-xl border border-dashed border-pale-sage">
              No upcoming appointments from {formatDateIN(selectedDate)} onward.
            </div>
          ) : (
            <>
              {agendaAppointments.map((appt) => {
                const linkedQ = queueByAppointmentId.get(appt.id)
                const st = resolveDisplayStatus(appt, linkedQ)
                return (
                  <button
                    key={appt.id}
                    type="button"
                    onClick={() => setSelectedApptId(appt.id)}
                    className="w-full text-left p-3.5 rounded-xl border border-pale-sage/80 bg-[#FAFBF9] hover:bg-[#EFF5EE] flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-bold text-forest-green min-w-[82px]">
                        {formatDateIN(appt.date)}
                      </span>
                      <span className="font-semibold text-stone-700 min-w-[72px]">{appt.time}</span>
                      <span className="font-bold text-stone-900">{appt.patientName}</span>
                      <span className="text-text-secondary">• {appt.type}</span>
                      {appt.token && (
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white border border-pale-sage text-forest-green">
                          {appt.token}
                        </span>
                      )}
                    </div>
                    <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border self-start sm:self-auto ${st.badgeClass}`}>
                      {st.label}
                    </span>
                  </button>
                )
              })}

              {agendaFollowUps.map((f) => (
                <button
                  key={f.consultationId}
                  type="button"
                  onClick={() => setSelectedFollowUp(f)}
                  className="w-full text-left p-3.5 rounded-xl border border-dashed border-purple-300 bg-purple-50/50 hover:bg-purple-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-bold text-purple-800 min-w-[82px]">
                      {formatDateIN(f.followUpDate)}
                    </span>
                    <span className="font-bold text-stone-900">{f.patientName}</span>
                    <span className="text-text-secondary">• {f.diagnosis}</span>
                  </div>
                  <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-200 self-start sm:self-auto">
                    Recommended Follow-up
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      )}

      {/* Status Legend */}
      <div className="pt-3 border-t border-pale-sage/60 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-text-secondary">
        <span className="font-semibold text-forest-green">Legend:</span>
        {[
          { label: 'Scheduled', dot: 'bg-stone-500' },
          { label: 'Confirmed', dot: 'bg-blue-600' },
          { label: 'Checked-in', dot: 'bg-teal-600' },
          { label: 'Waiting', dot: 'bg-amber-500' },
          { label: 'In Progress', dot: 'bg-emerald-500' },
          { label: 'Completed', dot: 'bg-emerald-700' },
          { label: 'Cancelled', dot: 'bg-rose-500' },
          { label: 'Follow-up Recommended', dot: 'bg-purple-600' },
        ].map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${item.dot}`} />
            <span>{item.label}</span>
          </span>
        ))}
      </div>

      {/* Appointment Details Modal */}
      {selectedAppt && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div
            role="dialog"
            aria-label="Appointment Details"
            className="bg-white rounded-2xl max-w-lg w-full p-6 border border-pale-sage shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-pale-sage pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-forest-green bg-[#EFF5EE] px-2 py-0.5 rounded-full border border-pale-sage">
                  Appointment Details
                </span>
                <h3 className="text-xl font-serif font-bold text-forest-green mt-1">
                  {selectedAppt.patientName}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close appointment details"
                onClick={() => setSelectedApptId(null)}
                className="text-stone-400 hover:text-stone-600"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1.5">
              <div className="flex justify-between">
                <span className="text-text-secondary">Patient ID:</span>
                <span className="font-mono font-semibold text-stone-800">{selectedAppt.patientId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Date & Time:</span>
                <span className="font-semibold text-stone-800">
                  {formatDateIN(selectedAppt.date)} • {selectedAppt.time} (IST)
                  {(selectedAppt.rescheduleCount || 0) > 0 && (
                    <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                      Rescheduled
                    </span>
                  )}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Appointment Type:</span>
                <span className="font-semibold text-stone-800">{selectedAppt.type}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-text-secondary">Triage Classification:</span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getTriageBadgeMeta(selectedAppt.triageLevel).className}`}>
                  {getTriageBadgeMeta(selectedAppt.triageLevel).label}
                </span>
              </div>
              {(selectedAppt.triageSymptoms || selectedAppt.symptomDuration) && (
                <div className="flex justify-between gap-4">
                  <span className="text-text-secondary shrink-0">Symptoms / Duration:</span>
                  <span className="font-semibold text-stone-800 text-right">
                    {selectedAppt.triageSymptoms || 'Not specified'}
                    {selectedAppt.symptomDuration ? ` (${selectedAppt.symptomDuration})` : ''}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-text-secondary">Reason for Visit:</span>
                <span className="font-semibold text-stone-800">{selectedAppt.reason || selectedAppt.notes || 'Not specified'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Assigned Doctor:</span>
                <span className="font-semibold text-stone-800">{selectedAppt.doctorName || doctorName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Room & Token:</span>
                <span className="font-semibold text-forest-green">
                  {selectedAppt.room || 'OPD'} • {selectedAppt.token || 'Not assigned'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Appointment Status:</span>
                <span className="font-bold text-forest-green">
                  {resolveDisplayStatus(selectedAppt, selectedApptQueue).label}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Check-in Status:</span>
                <span className="font-semibold text-stone-800">
                  {selectedAppt.checkedIn || selectedApptQueue ? 'Checked In at Clinic' : 'Not Checked In Yet'}
                </span>
              </div>
            </div>

            {selectedApptPatient && (
              <div className="p-3 rounded-xl bg-white border border-pale-sage space-y-1">
                <div className="font-semibold text-forest-green">Clinical Context (Authorized Doctor Scope)</div>
                <div className="text-text-secondary">
                  <strong>Age / Gender:</strong> {selectedApptPatient.age ? `${selectedApptPatient.age} yrs` : '—'} • {selectedApptPatient.gender || '—'}
                </div>
                <div className="text-text-secondary">
                  <strong>Allergies:</strong>{' '}
                  {selectedApptPatient.allergies && selectedApptPatient.allergies.length > 0
                    ? selectedApptPatient.allergies.join(', ')
                    : 'None recorded'}
                </div>
                <div className="text-text-secondary">
                  <strong>Medical History:</strong>{' '}
                  {selectedApptPatient.medicalHistory && selectedApptPatient.medicalHistory.length > 0
                    ? selectedApptPatient.medicalHistory.join(', ')
                    : 'None recorded'}
                </div>
              </div>
            )}

            {selectedAppt.status !== 'completed' && selectedAppt.status !== 'cancelled' && !selectedApptQueue && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                Awaiting Front Desk check-in before opening an active clinical consultation.
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-pale-sage">
              <button
                type="button"
                onClick={() => {
                  const pid = selectedAppt.patientId
                  const pname = selectedAppt.patientName
                  setSelectedApptId(null)
                  onViewPatientProfile({ id: pid, name: pname })
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-pale-sage bg-white text-forest-green font-semibold hover:bg-[#EFF5EE]"
              >
                <UserIcon className="w-3.5 h-3.5" />
                <span>View Patient Profile</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const pid = selectedAppt.patientId
                  setSelectedApptId(null)
                  onViewMedicalHistory(pid)
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-pale-sage bg-white text-forest-green font-semibold hover:bg-[#EFF5EE]"
              >
                <DocumentTextIcon className="w-3.5 h-3.5" />
                <span>View Medical History</span>
              </button>

              {selectedApptQueue && ['waiting', 'called', 'in-progress'].includes(selectedApptQueue.status) && (
                <button
                  type="button"
                  onClick={() => {
                    const q = selectedApptQueue
                    setSelectedApptId(null)
                    onOpenConsultation(q)
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest-green text-white font-semibold hover:bg-forest-green/90"
                >
                  <ClipboardDocumentCheckIcon className="w-3.5 h-3.5" />
                  <span>Open Consultation</span>
                </button>
              )}

              {selectedAppt.status === 'completed' && selectedApptConsultation && (
                <button
                  type="button"
                  onClick={() => {
                    const c = selectedApptConsultation
                    setSelectedApptId(null)
                    onViewConsultationSummary(c)
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest-green text-white font-semibold hover:bg-forest-green/90"
                >
                  <ClipboardDocumentCheckIcon className="w-3.5 h-3.5" />
                  <span>View Consultation</span>
                </button>
              )}

              {onUpdateAppointmentStatus && selectedAppt.status === 'scheduled' && (
                <button
                  type="button"
                  onClick={async () => {
                    const id = selectedAppt.id
                    setSelectedApptId(null)
                    await onUpdateAppointmentStatus(id, 'confirmed')
                  }}
                  className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold hover:bg-emerald-100"
                >
                  Confirm Appointment
                </button>
              )}

              {onCancelAppointment && selectedAppt.status !== 'completed' && selectedAppt.status !== 'cancelled' && (
                confirmCancelApptId === selectedAppt.id ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const id = selectedAppt.id
                      setConfirmCancelApptId(null)
                      setSelectedApptId(null)
                      await onCancelAppointment(id)
                    }}
                    className="px-3 py-2 rounded-lg bg-rose-700 text-white font-semibold hover:bg-rose-800"
                  >
                    Yes, Cancel Appointment
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmCancelApptId(selectedAppt.id)}
                    className="px-3 py-2 rounded-lg border border-rose-300 text-rose-700 font-semibold hover:bg-rose-50"
                  >
                    Cancel Appointment
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Follow-up Recommendation Modal */}
      {selectedFollowUp && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div
            role="dialog"
            aria-label="Recommended Follow-up Details"
            className="bg-white rounded-2xl max-w-md w-full p-6 border border-pale-sage shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-pale-sage pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-800 bg-purple-100 px-2 py-0.5 rounded-full">
                  Recommended Follow-up
                </span>
                <h3 className="text-xl font-serif font-bold text-forest-green mt-1">
                  {selectedFollowUp.patientName}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close follow-up details"
                onClick={() => setSelectedFollowUp(null)}
                className="text-stone-400 hover:text-stone-600"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FAFBF9] border border-pale-sage space-y-1.5">
              <div className="flex justify-between">
                <span className="text-text-secondary">Recommended Date:</span>
                <span className="font-bold text-purple-900">{formatDateIN(selectedFollowUp.followUpDate)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Previous Consultation:</span>
                <span className="font-semibold text-stone-800">{formatDateIN(selectedFollowUp.sourceDate)}</span>
              </div>
              <div>
                <span className="text-text-secondary block">Clinical Diagnosis / Reason:</span>
                <span className="font-semibold text-stone-800">{selectedFollowUp.diagnosis}</span>
              </div>
            </div>

            <p className="text-[11px] text-purple-900 bg-purple-50 border border-purple-200 rounded-lg p-2.5">
              This is a follow-up recommendation recorded during a signed consultation. Patient or Front Desk must book a slot to confirm an appointment.
            </p>

            <div className="flex justify-end gap-2 pt-2 border-t border-pale-sage">
              <button
                type="button"
                onClick={() => {
                  const pid = selectedFollowUp.patientId
                  setSelectedFollowUp(null)
                  onViewMedicalHistory(pid)
                }}
                className="px-3 py-2 rounded-lg border border-pale-sage text-forest-green font-semibold hover:bg-[#EFF5EE]"
              >
                View Medical History
              </button>
              <button
                type="button"
                onClick={() => {
                  const pid = selectedFollowUp.patientId
                  const pname = selectedFollowUp.patientName
                  setSelectedFollowUp(null)
                  onViewPatientProfile({ id: pid, name: pname })
                }}
                className="px-4 py-2 rounded-lg bg-forest-green text-white font-semibold hover:bg-forest-green/90"
              >
                Open Patient Record
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

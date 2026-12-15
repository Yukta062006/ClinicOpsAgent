export type TriageLevel = 'routine' | 'priority' | 'urgent' | 'emergency'

export interface TriageInput {
  reason?: string
  symptoms?: string[]
  symptomDuration?: string
  medicalHistory?: string
  urgencyRequested?: TriageLevel
  preferredDepartment?: string
}

export interface TriageEvaluation {
  level: TriageLevel
  label: string
  ruleReason: string
  isEmergency: boolean
  recommendedAction: string
}

export const COMMON_SYMPTOM_OPTIONS = [
  'Fever / Chills',
  'Cough / Sore Throat',
  'Headache / Dizziness',
  'Body / Joint Pain',
  'Stomach Pain / Nausea',
  'Routine Follow-up / Rx Refill',
  'High Fever (>102°F) or Severe Pain',
  'Chest Pain / Pressure',
  'Severe Shortness of Breath',
  'Sudden Weakness / Slurred Speech',
  'Uncontrolled Bleeding / Trauma',
] as const

export const SYMPTOM_DURATION_OPTIONS = [
  'Less than 24 hours (Sudden)',
  '1–3 days',
  '4–7 days',
  'More than 1 week',
  'Ongoing / Routine Follow-up',
] as const

const EMERGENCY_KEYWORDS = [
  'chest pain',
  'chest pressure',
  'heart attack',
  'shortness of breath',
  'difficulty breathing',
  'trouble breathing',
  'cannot breathe',
  'unconscious',
  'fainted',
  'seizure',
  'stroke',
  'slurred speech',
  'facial droop',
  'sudden weakness',
  'uncontrolled bleeding',
  'heavy bleeding',
  'anaphylaxis',
  'severe trauma',
]

const URGENT_KEYWORDS = [
  'high fever',
  '102',
  '103',
  '104',
  'severe pain',
  'acute pain',
  'persistent vomiting',
  'dehydration',
  'fracture',
  'asthma flare',
  'wheezing',
  'infection',
]

const PRIORITY_KEYWORDS = [
  'worsening',
  'blood pressure',
  'bp spike',
  'diabetic',
  'pregnancy',
  'pediatric',
  'elderly',
  'post-op',
  'follow-up',
]

/**
 * Transparent, non-diagnostic clinical triage classification helper.
 * Directs emergency red-flag symptoms immediately to emergency care instead of routine OPD booking.
 */
export function evaluateAppointmentTriage(input: TriageInput): TriageEvaluation {
  const combinedText = [
    input.reason || '',
    ...(input.symptoms || []),
    input.medicalHistory || '',
  ]
    .join(' ')
    .toLowerCase()

  const hasEmergencyKeyword = EMERGENCY_KEYWORDS.some((kw) => combinedText.includes(kw))
  if (input.urgencyRequested === 'emergency' || hasEmergencyKeyword) {
    return {
      level: 'emergency',
      label: 'Emergency — Immediate Clinical Assessment',
      ruleReason: hasEmergencyKeyword
        ? 'Emergency red-flag symptom detected in reported complaint/symptoms.'
        : 'Patient or staff selected Emergency urgency.',
      isEmergency: true,
      recommendedAction:
        'Do not wait for a routine outpatient appointment slot. Call 108 / 112 or proceed immediately to the nearest Hospital Emergency Room for urgent human clinical assessment.',
    }
  }

  const hasUrgentKeyword = URGENT_KEYWORDS.some((kw) => combinedText.includes(kw))
  if (input.urgencyRequested === 'urgent' || hasUrgentKeyword) {
    return {
      level: 'urgent',
      label: 'Urgent',
      ruleReason: hasUrgentKeyword
        ? 'Acute warning symptom reported (high fever, severe pain, dehydration, or wheezing).'
        : 'Urgent same-day review requested.',
      isEmergency: false,
      recommendedAction:
        'Same-day priority queue handling recommended. Notify reception upon arrival for urgent clinician assessment.',
    }
  }

  const hasPriorityKeyword =
    PRIORITY_KEYWORDS.some((kw) => combinedText.includes(kw)) ||
    (input.symptomDuration || '').includes('4–7') ||
    (input.symptomDuration || '').includes('Sudden')

  if (input.urgencyRequested === 'priority' || hasPriorityKeyword) {
    return {
      level: 'priority',
      label: 'Priority',
      ruleReason:
        input.urgencyRequested === 'priority'
          ? 'Priority review selected based on symptom progression or history.'
          : 'Escalated to Priority due to chronic/risk context or persistent duration.',
      isEmergency: false,
      recommendedAction: 'Book earliest same-day or next available clinic slot and carry prior reports.',
    }
  }

  return {
    level: 'routine',
    label: 'Routine',
    ruleReason: 'No emergency or acute red-flag symptoms reported.',
    isEmergency: false,
    recommendedAction: 'Standard outpatient consultation slot.',
  }
}

export function getTriageBadgeMeta(level?: string | null): {
  level: TriageLevel
  label: string
  className: string
  dotClassName: string
} {
  const norm = String(level || 'routine').toLowerCase().trim()
  if (norm === 'emergency') {
    return {
      level: 'emergency',
      label: 'Emergency',
      className: 'bg-rose-100 text-rose-900 border-rose-300',
      dotClassName: 'bg-rose-600',
    }
  }
  if (norm === 'urgent') {
    return {
      level: 'urgent',
      label: 'Urgent',
      className: 'bg-amber-100 text-amber-900 border-amber-300',
      dotClassName: 'bg-amber-600',
    }
  }
  if (norm === 'priority') {
    return {
      level: 'priority',
      label: 'Priority',
      className: 'bg-sky-50 text-sky-900 border-sky-200',
      dotClassName: 'bg-sky-600',
    }
  }
  return {
    level: 'routine',
    label: 'Routine',
    className: 'bg-[#EFF5EE] text-[#1B3E2F] border-[#CBE2D2]',
    dotClassName: 'bg-[#2D5A43]',
  }
}

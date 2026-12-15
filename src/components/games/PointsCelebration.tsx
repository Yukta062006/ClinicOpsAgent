import React, { useEffect, useMemo } from 'react'
import confetti from 'canvas-confetti'
import { Award, Sparkles, Star, Trophy } from 'lucide-react'

export interface CelebrationEvent {
  id: number
  type: 'points' | 'level' | 'achievement'
  points: number
  title: string
  subtitle?: string
}

interface PointsCelebrationProps {
  event: CelebrationEvent | null
  onDismiss?: () => void
}

const CONFETTI_COLORS = ['#1B3E2F', '#2F7D52', '#8FCFA4', '#E9C46A', '#F97316', '#FFFFFF', '#DCEBDD']
const BLOOPER_EMOJIS = ['🎉', '🥳', '🎊', '✨', '🏆', '🌟']

function fireConfetti(type: CelebrationEvent['type']) {
  try {
    if (type === 'points') {
      confetti({
        particleCount: 55,
        spread: 70,
        startVelocity: 32,
        scalar: 0.9,
        origin: { y: 0.58 },
        colors: CONFETTI_COLORS
      })
      return
    }

    if (type === 'level') {
      confetti({ particleCount: 110, spread: 95, startVelocity: 42, origin: { y: 0.58 }, colors: CONFETTI_COLORS })
      confetti({ particleCount: 45, angle: 60, spread: 60, origin: { x: 0, y: 0.7 }, colors: CONFETTI_COLORS })
      confetti({ particleCount: 45, angle: 120, spread: 60, origin: { x: 1, y: 0.7 }, colors: CONFETTI_COLORS })
      return
    }

    // Triple celebratory party-popper / blooper burst for earned badges
    confetti({ particleCount: 110, spread: 360, startVelocity: 32, ticks: 180, origin: { y: 0.5 }, colors: CONFETTI_COLORS })
    confetti({ particleCount: 65, angle: 60, spread: 70, startVelocity: 45, origin: { x: 0.1, y: 0.68 }, colors: CONFETTI_COLORS })
    confetti({ particleCount: 65, angle: 120, spread: 70, startVelocity: 45, origin: { x: 0.9, y: 0.68 }, colors: CONFETTI_COLORS })
  } catch {}
}

export default function PointsCelebration({ event, onDismiss }: PointsCelebrationProps) {
  useEffect(() => {
    if (!event) return
    fireConfetti(event.type)
  }, [event?.id])

  const floaters = useMemo(() => {
    if (!event) return []
    return Array.from({ length: 8 }, (_, index) => ({
      id: index,
      left: 42 + Math.random() * 18,
      top: 48 + Math.random() * 16,
      delay: index * 0.07,
      size: 20 + Math.random() * 20,
      drift: -40 + Math.random() * 80
    }))
  }, [event?.id])

  const stars = useMemo(() => {
    if (!event) return []
    return Array.from({ length: 10 }, (_, index) => ({
      id: index,
      left: 24 + Math.random() * 58,
      top: 30 + Math.random() * 42,
      delay: Math.random() * 0.5,
      size: 10 + Math.random() * 16
    }))
  }, [event?.id])

  if (!event) return null

  const hasPoints = event.points > 0
  const isAchievement = event.type === 'achievement'
  const Icon = isAchievement ? Award : event.type === 'level' ? Trophy : Star
  const eyebrow = isAchievement ? '🎉 BADGE UNLOCKED!' : event.type === 'level' ? 'LEVEL COMPLETE' : 'BRILLIANT WORK'
  const headline = isAchievement ? 'BADGE EARNED' : hasPoints ? `+${event.points}` : 'COMPLETE'
  const headlineSuffix = isAchievement ? '!' : hasPoints ? ' POINTS!' : '!'

  return (
    <div
      className={`fixed inset-0 z-[90] flex items-center justify-center px-4 ${
        isAchievement && onDismiss ? 'bg-black/30 backdrop-blur-[2px] pointer-events-auto' : 'pointer-events-none'
      }`}
      role="status"
      aria-live="polite"
      data-testid={isAchievement ? 'badge-celebration-popup' : 'points-celebration-popup'}
      onClick={isAchievement && onDismiss ? onDismiss : undefined}
    >
      <div className="celebration-shell relative flex items-center justify-center">
        {/* Glowing stars */}
        {stars.map(star => (
          <span
            key={`star-${star.id}`}
            className="celebration-star absolute"
            style={{
              left: `${star.left}%`,
              top: `${star.top}%`,
              animationDelay: `${star.delay}s`
            }}
          >
            <svg width={star.size} height={star.size} viewBox="0 0 24 24" fill="none">
              <path
                d="M12 1.8l2.7 6.4 6.9.6-5.2 4.6 1.6 6.8L12 16.6 6 20.2l1.6-6.8L2.4 8.8l6.9-.6L12 1.8z"
                fill="#FDE68A"
                stroke="#F59E0B"
                strokeWidth="0.8"
              />
            </svg>
          </span>
        ))}

        {/* Floating party-popper blooper emojis for badge achievements */}
        {isAchievement && BLOOPER_EMOJIS.map((emoji, idx) => (
          <span
            key={`blooper-${idx}`}
            className="celebration-floater absolute select-none pointer-events-none"
            style={{
              left: `${12 + idx * 14}%`,
              top: `${idx % 2 === 0 ? 18 : 74}%`,
              fontSize: `${22 + (idx % 3) * 6}px`,
              animationDelay: `${idx * 0.08}s`,
              ['--drift' as any]: `${(idx % 2 === 0 ? -1 : 1) * (24 + idx * 8)}px`
            }}
          >
            {emoji}
          </span>
        ))}

        {/* Floating score numbers — only when real points were earned */}
        {!isAchievement && event.points > 0 && floaters.map(floater => (
          <span
            key={`float-${floater.id}`}
            className="celebration-floater absolute font-serif font-bold text-[#1B3E2F]"
            style={{
              left: `${floater.left}%`,
              top: `${floater.top}%`,
              fontSize: `${floater.size}px`,
              animationDelay: `${floater.delay}s`,
              ['--drift' as any]: `${floater.drift}px`
            }}
          >
            +{event.points}
          </span>
        ))}

        <div
          onClick={(e) => e.stopPropagation()}
          className="points-celebration-card relative overflow-hidden rounded-[2rem] border border-amber-200/70 bg-gradient-to-br from-[#173B2C] via-[#24523E] to-[#32724F] px-8 py-7 sm:px-14 sm:py-9 text-center text-white shadow-[0_25px_70px_-15px_rgba(19,50,37,0.75)]"
        >
          <div className="absolute -left-16 -top-16 h-40 w-40 rounded-full bg-emerald-300/15 blur-2xl" />
          <div className="absolute -bottom-20 -right-12 h-44 w-44 rounded-full bg-amber-200/20 blur-2xl" />

          <div className={`relative mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-white/15 ring-2 ring-amber-300/60 ${isAchievement ? 'animate-bounce' : ''}`}>
            <Icon className="h-8 w-8 text-amber-300" strokeWidth={2.2} />
            <Sparkles className="absolute -right-2 -top-2 h-5 w-5 text-amber-200" />
          </div>

          <p className="relative text-[10px] font-bold uppercase tracking-[0.32em] text-amber-200">
            {eyebrow}
          </p>

          <p className="relative mt-1 font-serif text-4xl font-bold leading-none tracking-tight sm:text-5xl">
            <span className="celebration-headline inline-block bg-gradient-to-b from-white via-amber-50 to-amber-200 bg-clip-text text-transparent drop-shadow-sm">
              {headline}
            </span>
            <span className="ml-1.5 text-xl font-bold text-amber-200 sm:text-2xl">
              {headlineSuffix}
            </span>
          </p>

          <p className="relative mt-3 text-lg font-bold text-white sm:text-xl">{event.title}</p>
          {event.subtitle && (
            <p className="relative mt-1 max-w-xs mx-auto text-xs text-emerald-100/85 sm:max-w-sm">
              {event.subtitle}
            </p>
          )}
          {isAchievement && event.points > 0 && (
            <p className="relative mt-2.5 inline-block rounded-full bg-amber-300/20 border border-amber-200/40 px-3 py-0.5 text-[11px] font-bold text-amber-200">
              🏆 Milestone Value: {event.points} pts
            </p>
          )}

          {isAchievement && onDismiss ? (
            <div className="relative mt-5">
              <button
                type="button"
                onClick={onDismiss}
                className="px-5 py-2 rounded-xl bg-amber-300 hover:bg-amber-200 text-[#173B2C] text-xs font-extrabold shadow-md transition-colors cursor-pointer"
              >
                Awesome! 🎉
              </button>
            </div>
          ) : (
            <div className="relative mt-4 flex items-center justify-center gap-1.5">
              {[0, 1, 2].map(i => (
                <span
                  key={i}
                  className="celebration-dot h-1.5 w-1.5 rounded-full bg-amber-300"
                  style={{ animationDelay: `${i * 0.12}s` }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

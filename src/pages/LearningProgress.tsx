import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { 
  Trophy, 
  Sparkles,
  BookOpen, 
  HeartPulse, 
  Check, 
  ArrowRight,
  GraduationCap,
  Award,
  Apple,
  Moon,
  Footprints,
  ChevronRight,
  CheckCircle2,
  Clock,
  Flame,
  Target
} from 'lucide-react'
import { useData } from '../context/DataContext'

export default function LearningProgress() {
  const navigate = useNavigate()
  const { 
    userPoints, 
    gamePoints,
    learningPoints,
    userStreak, 
    userScores,
    gameHistory,
    gamePlayCounts,
    activityDates,
    lessons,
    achievements,
    currentPatient,
    user
  } = useData()

  const displayName = user?.name || currentPatient?.name || 'Patient'
  const initial = displayName.charAt(0).toUpperCase()

  const totalPts = userPoints || 0
  const milestoneTarget = 1000
  const pointsRemaining = Math.max(0, milestoneTarget - totalPts)
  const milestonePercent = Math.min(100, Math.round((totalPts / milestoneTarget) * 100))

  const lessonList = lessons || []
  const totalLessonsCount = lessonList.length || 5
  const completedLessons = lessonList.filter(l => l.completed)
  const completedLessonsCount = completedLessons.length
  const lessonPercent = Math.round((completedLessonsCount / Math.max(1, totalLessonsCount)) * 100)
  const nextLesson = lessonList.find(l => !l.completed)

  const achievementList = achievements || []
  const unlockedAchievements = achievementList.filter(a => a.unlocked)
  const unlockedCount = unlockedAchievements.length

  const gamesPlayedCount = Object.values(gamePlayCounts || {}).reduce((sum, n) => sum + (Number(n) || 0), 0)
  const bestGameScore = Math.max(0, ...Object.values(userScores || {}).map(v => Number(v) || 0))
  const bestLessonScore = Math.max(0, ...completedLessons.map(l => Number(l.score) || 0))

  const recentRecords = [
    ...(gameHistory || []).map(g => ({
      id: g.id,
      title: g.gameId
        .split('-')
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' '),
      status: g.completed ? `Completed • ${String(g.date || '').slice(0, 10)}` : `Played • ${String(g.date || '').slice(0, 10)}`,
      result: `${g.score} score`,
      points: g.score,
    })),
    ...completedLessons.map(l => ({
      id: `lesson-${l.id}`,
      title: l.title,
      status: `Lesson completed${l.dateCompleted ? ` • ${l.dateCompleted}` : ''}`,
      result: `${l.score || 0}% score`,
      points: Math.max(10, Math.floor((l.score || 0) / 5)),
    })),
  ]

  // Last 7 days calendar rhythm derived strictly from real activityDates
  const last7Days = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(Date.now() - (6 - idx) * 86400000)
    const iso = d.toISOString().slice(0, 10)
    const label = d.toLocaleDateString('en-US', { weekday: 'narrow' })
    return { label, done: (activityDates || []).includes(iso) }
  })
  const activeDaysInWeek = last7Days.filter(d => d.done).length
  const totalActivitiesCount = completedLessonsCount + gamesPlayedCount
  const weeklyGoalPercent = Math.min(100, Math.round((totalActivitiesCount / 3) * 100))

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12 font-sans animate-in fade-in duration-200">
      
      {/* Top Header Row matching Reference Screenshot */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold text-[#829489] uppercase tracking-wider">
            PATIENT ENGAGEMENT / SCORES & ACHIEVEMENTS
          </p>
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-serif font-bold text-[#1B3E2F] tracking-tight mt-0.5">
            Look how far your curiosity has taken you.
          </h1>
          <p className="text-xs text-[#5A6D62] mt-0.5">
            Celebrate your learning activity, revisit a lesson and choose your next small step.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            onClick={() => navigate('/patient/medical-research')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-[#E2ECE4] text-xs font-semibold text-[#1B3E2F] hover:bg-[#EFF5EE] transition-colors shadow-2xs"
          >
            <BookOpen className="w-4 h-4 text-forest-green" />
            <span>Learning library</span>
          </button>
        </div>
      </div>

      {/* 4 Stat Cards matching Reference Screenshot */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Points (Game + Learning breakdown) */}
        <div className="bg-white border border-[#E2ECE4] rounded-3xl p-5 sm:p-6 shadow-2xs">
          <div className="flex items-center space-x-2 text-xs font-semibold text-[#5A6D62] mb-1">
            <Trophy className="w-4 h-4 text-amber-600" />
            <span>Total points</span>
          </div>
          <p className="text-3xl sm:text-4xl font-serif font-bold text-[#1B3E2F]" data-testid="lp-total-points">
            {totalPts}
          </p>
          <p className="text-[11px] text-[#829489] font-medium mt-1" data-testid="lp-points-breakdown">
            Game: {gamePoints || 0} • Learning: {learningPoints || 0}
          </p>
        </div>

        {/* Card 2: Lessons completed */}
        <div className="bg-white border border-[#E2ECE4] rounded-3xl p-5 sm:p-6 shadow-2xs">
          <div className="flex items-center space-x-2 text-xs font-semibold text-[#5A6D62] mb-1">
            <GraduationCap className="w-4 h-4 text-emerald-700" />
            <span>Lessons completed</span>
          </div>
          <p className="text-3xl sm:text-4xl font-serif font-bold text-[#1B3E2F]" data-testid="lp-lessons-completed">
            {String(completedLessonsCount).padStart(2, '0')}
          </p>
          <p className="text-[11px] text-[#829489] font-medium mt-1">
            Of {totalLessonsCount} ({lessonPercent}%)
          </p>
        </div>

        {/* Card 3: Achievements */}
        <div className="bg-white border border-[#E2ECE4] rounded-3xl p-5 sm:p-6 shadow-2xs">
          <div className="flex items-center space-x-2 text-xs font-semibold text-[#5A6D62] mb-1">
            <Award className="w-4 h-4 text-forest-green" />
            <span>Achievements</span>
          </div>
          <p className="text-3xl sm:text-4xl font-serif font-bold text-[#1B3E2F]" data-testid="lp-achievements-count">
            {String(unlockedCount).padStart(2, '0')}
          </p>
          <p className="text-[11px] text-[#829489] font-medium mt-1">
            {unlockedCount === 0 ? 'All badges locked' : `${achievementList.length - unlockedCount} remaining`}
          </p>
        </div>

        {/* Card 4: Games played / Best score */}
        <div className="bg-white border border-[#E2ECE4] rounded-3xl p-5 sm:p-6 shadow-2xs">
          <div className="flex items-center space-x-2 text-xs font-semibold text-[#5A6D62] mb-1">
            <Sparkles className="w-4 h-4 text-blue-600" />
            <span>Games played</span>
          </div>
          <p className="text-3xl sm:text-4xl font-serif font-bold text-[#1B3E2F]" data-testid="lp-games-played">
            {String(gamesPlayedCount).padStart(2, '0')}
          </p>
          <p className="text-[11px] text-[#829489] font-medium mt-1">
            {bestGameScore > 0
              ? `Best game: ${bestGameScore} pts`
              : bestLessonScore > 0
              ? `Best lesson: ${bestLessonScore}%`
              : '0% progress yet'}
          </p>
        </div>
      </div>

      {/* Main Grid: Left Path & Achievements (8 cols) & Right Profile (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7">
        
        {/* Left Column (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          
          {/* Card: Your current learning path */}
          <div className="bg-[#FAF9F5] border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold text-[#829489] uppercase tracking-wider">
                  YOUR CURRENT LEARNING PATH
                </p>
                <h3 className="text-2xl font-serif font-bold text-[#1B3E2F] mt-1">
                  Everyday wellbeing
                </h3>
                <p className="text-xs text-[#5A6D62] mt-0.5">
                  Care literacy, movement, sleep and balanced eating.
                </p>
              </div>

              <button
                onClick={() => navigate('/patient/health-games')}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-forest-green hover:bg-forest-green/90 text-white text-xs font-bold transition-all shadow-xs self-start sm:self-auto"
              >
                <span>{completedLessonsCount === 0 ? 'Start learning' : 'Resume lesson'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Stepped Progress Indicator matching screenshot */}
            <div className="space-y-2 pt-2">
              <div className="grid grid-cols-5 gap-2.5">
                {lessonList.slice(0, 5).map((lesson) => (
                  <div
                    key={lesson.id}
                    className={`h-2 rounded-full transition-colors ${
                      lesson.completed ? 'bg-forest-green' : 'bg-[#E2ECE4]'
                    }`}
                  />
                ))}
              </div>
              <p className="text-xs text-[#5A6D62] font-medium" data-testid="lp-path-summary">
                {completedLessonsCount} of {totalLessonsCount} complete ({lessonPercent}%) •{' '}
                {completedLessonsCount === 0
                  ? 'No lessons completed yet'
                  : nextLesson
                  ? `${nextLesson.title} is up next`
                  : 'All lessons completed'}
              </p>
            </div>
          </div>

          {/* Section: Achievements Cards */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-serif font-bold text-xl text-[#1B3E2F]">
                Achievements
              </h3>
              <button 
                onClick={() => navigate('/patient/health-games')}
                className="text-xs font-semibold text-forest-green hover:underline flex items-center gap-1"
              >
                <span>All badges</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
              {achievementList.slice(0, 4).map((badge, idx) => {
                const iconEl =
                  idx === 0 ? <Footprints className="w-5 h-5" />
                  : idx === 1 ? <BookOpen className="w-5 h-5" />
                  : idx === 2 ? <Moon className="w-5 h-5" />
                  : <Apple className="w-5 h-5" />
                return (
                  <div
                    key={badge.id}
                    data-badge-unlocked={badge.unlocked ? 'true' : 'false'}
                    className={`rounded-2xl p-4 text-center space-y-2 shadow-2xs border ${
                      badge.unlocked
                        ? 'bg-[#EFF5EE] border-pale-sage'
                        : 'bg-white border-[#E2ECE4] opacity-85'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-2xl border border-[#E2ECE4] flex items-center justify-center mx-auto shadow-2xs ${
                        badge.unlocked
                          ? 'bg-white text-forest-green'
                          : 'bg-[#FAF9F5] text-[#829489]'
                      }`}
                    >
                      {iconEl}
                    </div>
                    <div>
                      <h4 className="font-serif font-bold text-xs text-[#1E2D25]">{badge.title}</h4>
                      <p className="text-[10px] text-[#5A6D62] mt-0.5">{badge.description}</p>
                    </div>
                    <span
                      className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        badge.unlocked
                          ? 'text-emerald-800 bg-white border-emerald-200'
                          : 'text-[#829489] bg-[#FAF9F5] border-[#E2ECE4]'
                      }`}
                    >
                      {badge.unlocked ? badge.dateUnlocked : 'Locked'}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Section: Quiz Scores & Activity Table */}
          <div className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2ECE4]">
              <h3 className="font-serif font-bold text-xl text-[#1B3E2F]">
                Recent activity &amp; quiz scores
              </h3>
              <button 
                onClick={() => navigate('/patient/health-games')}
                className="text-xs font-semibold text-forest-green hover:underline flex items-center gap-1"
              >
                <span>Play games</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {recentRecords.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#5A6D62]" data-testid="lp-empty-activity">
                No activity yet. Play a health game or complete a learning lesson to track your scores.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2ECE4] text-[#829489] uppercase tracking-wider text-[10px]">
                      <th className="pb-3 font-bold">Activity</th>
                      <th className="pb-3 font-bold">Status</th>
                      <th className="pb-3 font-bold">Result</th>
                      <th className="pb-3 font-bold text-right">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2ECE4]/60">
                    {recentRecords.slice(0, 8).map((rec) => (
                      <tr key={rec.id} className="hover:bg-[#FAF9F5] transition-colors">
                        <td className="py-3.5 font-bold text-[#1E2D25]">{rec.title}</td>
                        <td className="py-3.5 text-[#5A6D62]">{rec.status}</td>
                        <td className="py-3.5 text-[#5A6D62]">{rec.result}</td>
                        <td className="py-3.5 font-serif font-bold text-base text-[#1E2D25] text-right">
                          {rec.points} pts
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p className="text-[11px] text-[#829489] pt-2 border-t border-[#E2ECE4]/60">
              Game points and learning points are recorded only after you complete an activity.
            </p>
          </div>

        </div>

        {/* Right Column (4 cols): Profile & Goals matching Screenshot */}
        <div className="lg:col-span-4 space-y-6">
          
          {/* Card 1: Your Learning Profile */}
          <div className="bg-[#FAF9F5] border border-[#E2ECE4] rounded-3xl p-6 shadow-2xs space-y-4">
            <p className="text-[10px] font-bold text-[#829489] uppercase tracking-wider">
              YOUR LEARNING PROFILE
            </p>

            <div className="flex items-center space-x-3.5">
              <div className="w-12 h-12 rounded-2xl bg-white border border-[#E2ECE4] text-forest-green flex items-center justify-center font-serif font-bold text-lg shadow-2xs">
                {initial}
              </div>
              <div>
                <h4 className="font-serif font-bold text-lg text-[#1E2D25]">
                  {displayName}
                </h4>
                <span className="inline-block mt-0.5 text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/60">
                  {totalPts > 0 ? 'Active learner' : 'New learner'}
                </span>
              </div>
            </div>

            <p className="text-xs text-[#5A6D62] leading-relaxed">
              Growing your understanding, one small step at a time.
            </p>

            {/* Next Milestone Box */}
            <div className="pt-3 border-t border-[#E2ECE4] space-y-2">
              <p className="text-[10px] font-bold text-[#829489] uppercase tracking-wider">
                NEXT MILESTONE
              </p>
              <p className="text-2xl font-serif font-bold text-[#1B3E2F]">
                {milestoneTarget.toLocaleString()} points
              </p>

              <div className="w-full h-2 rounded-full bg-[#E2ECE4] overflow-hidden">
                <div
                  className="h-full bg-forest-green transition-all duration-300"
                  style={{ width: `${milestonePercent}%` }}
                />
              </div>

              <p className="text-[11px] text-[#5A6D62] font-medium">
                {totalPts} / {milestoneTarget} • {pointsRemaining} points to go
              </p>
            </div>

            <button
              onClick={() => navigate('/patient/health-games')}
              className="w-full py-2.5 px-4 bg-forest-green hover:bg-forest-green/90 text-white rounded-xl text-xs font-bold transition-all shadow-xs text-center flex items-center justify-center gap-1.5"
            >
              <span>{totalPts === 0 ? 'Start a quiz or game' : 'Continue my quiz'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Card 2: This Week's Rhythm & Weekly Goal */}
          <div className="bg-white border border-[#E2ECE4] rounded-3xl p-6 shadow-2xs space-y-4">
            <h4 className="font-serif font-bold text-base text-[#1E2D25]">
              This week's rhythm
            </h4>

            {/* Day of Week circles derived from real activity */}
            <div className="grid grid-cols-7 gap-1 text-center">
              {last7Days.map((day, i) => (
                <div key={i} className="space-y-1">
                  <span className="text-[10px] font-bold text-[#829489]">{day.label}</span>
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center mx-auto text-xs font-bold ${
                    day.done 
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                      : 'bg-[#FAF9F5] text-[#829489] border border-[#E2ECE4]'
                  }`}>
                    {day.done ? '✓' : '–'}
                  </div>
                </div>
              ))}
            </div>

            <p className="text-xs text-[#5A6D62] leading-relaxed">
              {activeDaysInWeek} {activeDaysInWeek === 1 ? 'day' : 'days'} active in the past week ({userStreak} day streak).
            </p>

            {/* Weekly Goal Pill */}
            <div className="p-3.5 rounded-2xl bg-[#EFF5EE] border border-pale-sage flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <Target className="w-5 h-5 text-forest-green shrink-0" />
                <div>
                  <p className="text-xs font-bold text-[#1E2D25]">Your weekly goal</p>
                  <p className="text-[11px] text-[#5A6D62]">
                    {totalActivitiesCount} / 3 activities • {weeklyGoalPercent >= 100 ? 'Goal reached' : `${weeklyGoalPercent}% complete`}
                  </p>
                </div>
              </div>
              {weeklyGoalPercent >= 100 && (
                <div className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Check className="w-3.5 h-3.5" />
                </div>
              )}
            </div>
          </div>

          {/* Disclaimer Note */}
          <div className="p-4 rounded-2xl bg-[#FAF9F5] border border-[#E2ECE4] text-[11px] text-[#829489] leading-relaxed flex items-start space-x-2">
            <span className="font-bold text-forest-green">ℹ</span>
            <span>Scores and achievements celebrate learning, not health outcomes. They are not a clinical assessment or personalized medical advice.</span>
          </div>

        </div>
      </div>
    </div>
  )
}
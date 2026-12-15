import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  SpeakerWaveIcon,
  SpeakerXMarkIcon,
  BookmarkIcon,
  PlayIcon,
  PauseIcon,
  StopIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  ArrowLeftIcon,
  DocumentTextIcon,
  LanguageIcon,
  BookOpenIcon,
  ArrowTopRightOnSquareIcon,
  InformationCircleIcon,
  ArrowPathIcon,
} from '@heroicons/react/24/outline'
import { BookmarkIcon as BookmarkSolidIcon } from '@heroicons/react/24/solid'
import { useData, ResearchArticle } from '../context/DataContext'
import { apiTts } from '../utils/api'
import {
  getFemaleSpeechVoice,
  getPreferredLangTag,
  ensureSpeechVoicesLoaded,
  splitDisplayTokens,
  buildWordAlignedChunks,
  resolveWordIndexAtCharOffset,
  adaptChunkForVoice,
  sliceChunkFromWordIndex,
  estimateWordDurationMs,
  SpokenChunk,
} from '../utils/speechAnnouncer'
import {
  RESEARCH_LANGUAGE_OPTIONS,
  getLocalizedArticleContent,
} from '../data/researchTranslations'

const fallbackArticle: ResearchArticle = {
  id: '1',
  title: 'Dietary patterns & blood pressure (The DASH Trial)',
  authors: 'Appel LJ, Moore TJ, Obarzanek E, Vollmer WM, Svetkey LP, Sacks FM',
  journal: 'New England Journal of Medicine',
  year: '1997',
  type: 'clinical-trial',
  tags: ['Nutrition', '5 min read', 'Plain-language overview'],
  url: 'https://www.nejm.org/doi/10.1056/NEJM199704173361601',
  summary:
    'The DASH trial examined whether combinations of whole foods could lower systolic and diastolic blood pressure without requiring pharmaceutical antihypertensives or extreme sodium restriction.',
  abstract:
    'The Dietary Approaches to Stop Hypertension (DASH) trial was a randomized multicenter trial comparing a control diet typical of standard intake with a diet rich in fruits and vegetables, and a combination diet high in fruits, vegetables, and low-fat dairy with reduced saturated fat. The combination diet significantly lowered blood pressure in both hypertensive and normotensive individuals.',
  findings: [
    'The combination DASH diet reduced systolic blood pressure by an average of 5.5 mmHg and diastolic by 3.0 mmHg compared to control',
    'Among hypertensive individuals, systolic reductions averaged 11.4 mmHg and diastolic 5.5 mmHg',
    'Blood pressure reductions occurred rapidly within 2 weeks of dietary adherence and were sustained throughout the 8-week intervention',
  ],
  limitations: [
    'Meals were fully prepared and provided in a controlled trial setting; real-world compliance may vary',
    'All participants maintained stable body weight, isolating nutritional patterns from weight reduction',
  ],
  clinicalImplications:
    'A dietary pattern rich in fruits, vegetables, and low-fat dairy foods and with reduced saturated and total fat can substantially lower blood pressure and serves as a cornerstone of cardiovascular preventive therapy.',
  sampleSize: '459 adults',
  followUp: '8 weeks controlled feeding',
}

interface ReadableSection {
  id: string
  label: string
  text: string
}

export default function ResearchSummary() {
  const navigate = useNavigate()
  const location = useLocation()
  const { researchArticles, savedResearch, toggleSaveResearch, user, unlockAchievement } = useData()

  const stateArticleId = (location.state as any)?.articleId

  // Selected article safely resolved
  const [article, setArticle] = useState<ResearchArticle>(() => {
    if (stateArticleId && researchArticles && researchArticles.length > 0) {
      const match = researchArticles.find((a) => a.id === stateArticleId)
      if (match) return match
    }
    const saved = localStorage.getItem('clinicops_active_article')
    if (saved) {
      try {
        const parsed = JSON.parse(saved)
        if (parsed && parsed.title) return parsed
      } catch {}
    }
    return researchArticles && researchArticles.length > 0 ? researchArticles[0] : fallbackArticle
  })

  useEffect(() => {
    if (stateArticleId && researchArticles && researchArticles.length > 0) {
      const match = researchArticles.find((a) => a.id === stateArticleId)
      if (match) {
        setArticle(match)
        localStorage.setItem('clinicops_active_article', JSON.stringify(match))
      }
    }
  }, [stateArticleId, researchArticles])

  const safeArticle = article || fallbackArticle

  // Unlock Curious Mind ('2') once the user reads 2 distinct research summaries
  useEffect(() => {
    if (!safeArticle?.id) return
    const key = `clinicops_read_summaries_${user?.id || 'guest'}`
    try {
      const raw = localStorage.getItem(key)
      const readIds: string[] = raw ? JSON.parse(raw) : []
      const next = readIds.includes(safeArticle.id) ? readIds : [...readIds, safeArticle.id]
      if (next.length !== readIds.length) {
        localStorage.setItem(key, JSON.stringify(next))
      }
      if (next.length >= 2) {
        unlockAchievement('2')
      }
    } catch {}
  }, [safeArticle?.id, user?.id])

  // Tabs: 'summary' | 'source' | 'notes'
  const [activeTab, setActiveTab] = useState<'summary' | 'source' | 'notes'>('summary')

  // Supported reading languages: English, Hindi, Marathi, and Bengali
  const [selectedLanguage, setSelectedLanguage] = useState<string>('en')

  // Audio playback & Word-by-Word Reader state
  const [audioStatus, setAudioStatus] = useState<'idle' | 'playing' | 'paused'>('idle')
  const [readingMode, setReadingMode] = useState<'natural' | 'word'>('word')
  const [speechSpeed, setSpeechSpeed] = useState<number>(1.0)
  const [volume, setVolume] = useState<number>(0.9)
  const [isMuted, setIsMuted] = useState<boolean>(false)
  const [isLoadingAudio, setIsLoadingAudio] = useState<boolean>(false)
  const [activeEngine, setActiveEngine] = useState<string>('Web Speech Natural AI')
  const [backendTtsAvailable, setBackendTtsAvailable] = useState<boolean>(false)
  const [currentVoiceName, setCurrentVoiceName] = useState<string>('Detecting Natural Voice...')
  const [activeWordCursor, setActiveWordCursor] = useState<{
    sectionId: string
    sectionLabel: string
    wordIndex: number
    wordText: string
    wordCount: number
    chunkStartWordIndex: number
    chunkEndWordIndex: number
  } | null>(null)
  const [userNote, setUserNote] = useState<string>(
    () => localStorage.getItem(`clinicops_note_${safeArticle.id}`) || ''
  )
  const [noteSaved, setNoteSaved] = useState(false)

  const playbackSessionRef = useRef<number>(0)
  const audioElementRef = useRef<HTMLAudioElement | null>(null)
  const wordTimerRef = useRef<number | null>(null)
  const resumePositionRef = useRef<{ sectionIdx: number; chunkIdx: number; wordIndex?: number }>({ sectionIdx: 0, chunkIdx: 0 })
  const livePositionRef = useRef<{ sectionIdx: number; chunkIdx: number; wordIndex?: number }>({ sectionIdx: 0, chunkIdx: 0 })
  const speechSpeedRef = useRef<number>(speechSpeed)
  const volumeRef = useRef<number>(volume)
  const isMutedRef = useRef<boolean>(isMuted)
  const readingModeRef = useRef<'natural' | 'word'>(readingMode)

  useEffect(() => {
    speechSpeedRef.current = speechSpeed
  }, [speechSpeed])
  useEffect(() => {
    volumeRef.current = volume
    isMutedRef.current = isMuted
  }, [volume, isMuted])
  useEffect(() => {
    readingModeRef.current = readingMode
  }, [readingMode])

  const isSaved = (savedResearch || []).includes(safeArticle.id)

  // Dynamically localized research content bound to the selected article
  const currentContent = useMemo(
    () => getLocalizedArticleContent(safeArticle, selectedLanguage),
    [safeArticle, selectedLanguage]
  )

  // Ordered sections rendered inside the summary reader for synced word-by-word narration
  const readableSections: ReadableSection[] = useMemo(() => {
    const sections: ReadableSection[] = [
      { id: 'title', label: 'Article Title', text: currentContent.title },
      { id: 'bigPictureTitle', label: 'The Big Picture', text: currentContent.bigPictureTitle },
      { id: 'abstract', label: 'Study Overview', text: currentContent.abstract },
      { id: 'callout', label: 'Patient Note', text: currentContent.callout },
      { id: 'q1Title', label: 'Section 1', text: currentContent.q1Title },
      { id: 'q1Text', label: 'Research Question', text: currentContent.q1Text },
      { id: 'q2Title', label: 'Section 2', text: currentContent.q2Title },
      ...currentContent.q2Cards.map((c, idx) => ({
        id: `q2Card-${idx}`,
        label: c.label,
        text: `${c.label}: ${c.value}`,
      })),
      { id: 'q3Title', label: 'Section 3', text: currentContent.q3Title },
      { id: 'q3Text', label: 'Clinical Meaning', text: currentContent.q3Text },
      { id: 'findingsTitle', label: 'Key Findings', text: currentContent.findingsTitle },
      ...currentContent.findings.map((f, idx) => ({
        id: `finding-${idx}`,
        label: `Finding ${idx + 1}`,
        text: f,
      })),
      { id: 'q4Title', label: 'Section 4', text: currentContent.q4Title },
      ...currentContent.q4Text.map((l, idx) => ({
        id: `limitation-${idx}`,
        label: `Limitation ${idx + 1}`,
        text: l,
      })),
    ]
    return sections.filter((s) => Boolean(s.text && s.text.trim()))
  }, [currentContent])

  const supportedLanguages = RESEARCH_LANGUAGE_OPTIONS

  const clearWordTimers = () => {
    if (wordTimerRef.current !== null) {
      window.clearInterval(wordTimerRef.current)
      wordTimerRef.current = null
    }
  }

  // Cleanly stops all active audio playback and resets timers
  const stopAllAudio = useCallback((resetCursor = true) => {
    playbackSessionRef.current += 1
    clearWordTimers()
    if (audioElementRef.current) {
      audioElementRef.current.pause()
      audioElementRef.current.currentTime = 0
      audioElementRef.current = null
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {}
    }
    setAudioStatus('idle')
    setIsLoadingAudio(false)
    if (resetCursor) {
      resumePositionRef.current = { sectionIdx: 0, chunkIdx: 0 }
      livePositionRef.current = { sectionIdx: 0, chunkIdx: 0 }
      setActiveWordCursor(null)
    }
  }, [])

  // Query TTS backend status on mount
  useEffect(() => {
    let isMounted = true
    apiTts
      .getStatus()
      .then((res) => {
        if (!isMounted) return
        if (res.success && res.data) {
          if (res.data.vaani?.isOnline && res.data.vaani?.isModelLoaded) {
            setActiveEngine('Project Vaani (DhVaani-0.5)')
            setBackendTtsAvailable(true)
          } else if (res.data.sarvam?.isConfigured) {
            setActiveEngine('Sarvam AI (Neural Indic)')
            setBackendTtsAvailable(true)
          } else {
            setActiveEngine('Web Speech Natural AI')
            setBackendTtsAvailable(false)
          }
        }
      })
      .catch(() => {
        if (isMounted) {
          setActiveEngine('Web Speech Natural AI')
          setBackendTtsAvailable(false)
        }
      })
    return () => {
      isMounted = false
    }
  }, [])

  // Keep voice badge accurate for the active reading language
  useEffect(() => {
    let mounted = true
    const syncVoices = () => {
      if (!mounted) return
      const matched = getFemaleSpeechVoice(selectedLanguage)
      if (matched) {
        setCurrentVoiceName(`${matched.name} (${matched.lang})`)
      } else {
        const opt = RESEARCH_LANGUAGE_OPTIONS.find((o) => o.code === selectedLanguage)
        setCurrentVoiceName(
          opt
            ? `Natural Female Voice (${opt.englishLabel} • ${opt.bcp47})`
            : `Natural Voice (${getPreferredLangTag(selectedLanguage)})`
        )
      }
    }

    ensureSpeechVoicesLoaded(600).then(syncVoices)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener?.('voiceschanged', syncVoices)
    }

    return () => {
      mounted = false
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener?.('voiceschanged', syncVoices)
      }
    }
  }, [selectedLanguage])

  // Stop audio when changing articles or unmounting
  useEffect(() => {
    stopAllAudio(true)
    setUserNote(localStorage.getItem(`clinicops_note_${safeArticle.id}`) || '')
    return () => {
      stopAllAudio(true)
    }
  }, [safeArticle.id, stopAllAudio])

  // Updates active word and active phrase/sentence highlight cursor cleanly
  const highlightWordInSection = useCallback(
    (
      section: ReadableSection,
      wordIndex: number,
      chunkStartWordIndex: number = wordIndex,
      chunkEndWordIndex: number = wordIndex
    ) => {
      const tokens = splitDisplayTokens(section.text).filter((t) => !t.isWhitespace)
      const wordEntry = tokens.find((t) => t.wordIndex === wordIndex)
      if (!wordEntry) return
      setActiveWordCursor({
        sectionId: section.id,
        sectionLabel: section.label,
        wordIndex,
        wordText: wordEntry.text,
        wordCount: tokens.length,
        chunkStartWordIndex,
        chunkEndWordIndex,
      })
    },
    []
  )

  // Plays a single SpokenChunk via backend WAV (when available) or Web Speech API with boundary/timer sync
  const playSingleChunk = useCallback(
    async (
      sessionId: number,
      section: ReadableSection,
      chunk: SpokenChunk,
      tryBackendNeural: boolean
    ): Promise<'ok' | 'cancelled' | 'fallback_webspeech'> => {
      if (playbackSessionRef.current !== sessionId) return 'cancelled'

      const speedNow = speechSpeedRef.current
      const modeNow = readingModeRef.current
      // Clear audible distinction: Word-by-Word speaks deliberately (0.78x) vs Natural Flow (1.0x conversational)
      const modeMultiplier = modeNow === 'word' ? 0.78 : 1.0
      const langMultiplier =
        selectedLanguage === 'hi'
          ? 0.98
          : selectedLanguage === 'mr' || selectedLanguage === 'bn'
          ? 0.96
          : 0.95
      const effectiveRate = Math.max(0.62, Math.min(speedNow * modeMultiplier * langMultiplier, 1.45))

      const chunkStartIdx = chunk.wordMappings[0]?.displayWordIndex ?? 0
      const chunkEndIdx =
        chunk.wordMappings[chunk.wordMappings.length - 1]?.displayWordIndex ?? chunkStartIdx

      const startSyncedWordCadence = (
        activeChunk: SpokenChunk,
        syncState: {
          mappingIdx: number
          lastBoundaryAt: number
          nativeBoundaryCount: number
          nextTickAt: number
        },
        startupHoldMs: number = 0
      ) => {
        clearWordTimers()
        if (activeChunk.wordMappings.length === 0) return

        syncState.mappingIdx = 0
        syncState.lastBoundaryAt = 0
        syncState.nativeBoundaryCount = 0

        const firstMap = activeChunk.wordMappings[0]
        const firstSpoken = activeChunk.spokenText.slice(firstMap.spokenStart, firstMap.spokenEnd)
        const firstDurMs = estimateWordDurationMs(firstSpoken, firstMap.displayText, effectiveRate, modeNow)
        // Remote neural voices (e.g. Microsoft Online Natural) buffer audio before sound starts;
        // hold fallback progression until either real onboundary arrives or stream warmup finishes.
        syncState.nextTickAt = Date.now() + firstDurMs + startupHoldMs
        livePositionRef.current.wordIndex = firstMap.displayWordIndex
        highlightWordInSection(section, firstMap.displayWordIndex, chunkStartIdx, chunkEndIdx)

        wordTimerRef.current = window.setInterval(() => {
          if (playbackSessionRef.current !== sessionId) {
            clearWordTimers()
            return
          }
          const idx = syncState.mappingIdx
          if (idx >= activeChunk.wordMappings.length - 1) {
            clearWordTimers()
            return
          }

          const currentMap = activeChunk.wordMappings[idx]
          const currentSpoken = activeChunk.spokenText.slice(currentMap.spokenStart, currentMap.spokenEnd)
          const currentExpectedMs = estimateWordDurationMs(
            currentSpoken,
            currentMap.displayText,
            effectiveRate,
            modeNow
          )

          // If native onboundary is actively emitting for this voice, wait a generous grace window
          // for slow/multi-syllable words rather than racing or jumping backwards.
          if (syncState.nativeBoundaryCount >= 2) {
            const graceMs = Math.max(1150, Math.round(currentExpectedMs * 2.1))
            if (Date.now() - syncState.lastBoundaryAt < graceMs) return
          } else if (Date.now() < syncState.nextTickAt) {
            return
          }

          const nextIdx = idx + 1
          const nextMap = activeChunk.wordMappings[nextIdx]
          if (!nextMap) {
            clearWordTimers()
            return
          }

          syncState.mappingIdx = nextIdx
          const nextSpoken = activeChunk.spokenText.slice(nextMap.spokenStart, nextMap.spokenEnd)
          syncState.nextTickAt =
            Date.now() + estimateWordDurationMs(nextSpoken, nextMap.displayText, effectiveRate, modeNow)
          livePositionRef.current.wordIndex = nextMap.displayWordIndex
          highlightWordInSection(section, nextMap.displayWordIndex, chunkStartIdx, chunkEndIdx)
        }, 35)
      }

      // 1. Try backend Neural TTS (Project Vaani / Sarvam) if available
      if (tryBackendNeural) {
        try {
          const res = await apiTts.synthesize({
            text: chunk.spokenText,
            language: chunk.scriptLang,
            speed: effectiveRate,
            voiceGender: 'female',
          })

          if (playbackSessionRef.current !== sessionId) return 'cancelled'

          if (res.success && res.data?.audioBase64) {
            const engineLabel =
              res.data.engine === 'project-vaani-dhvaani-0.5'
                ? 'Project Vaani (DhVaani-0.5)'
                : res.data.engine === 'sarvam-ai-fallback'
                ? 'Sarvam AI (Neural Indic)'
                : 'Neural Audio Engine'
            setActiveEngine(engineLabel)

            const audio = new Audio(
              `data:${res.data.format || 'audio/wav'};base64,${res.data.audioBase64}`
            )
            audio.playbackRate = speedNow
            audio.volume = isMutedRef.current ? 0 : volumeRef.current
            audioElementRef.current = audio

            const played = await new Promise<boolean>((resolve) => {
              const syncState = {
                mappingIdx: 0,
                lastBoundaryAt: 0,
                nativeBoundaryCount: 0,
                nextTickAt: 0,
              }
              audio.onplay = () => {
                if (playbackSessionRef.current !== sessionId) return
                setIsLoadingAudio(false)
                setAudioStatus('playing')
                startSyncedWordCadence(chunk, syncState)
              }
              audio.onended = () => {
                clearWordTimers()
                audioElementRef.current = null
                resolve(true)
              }
              audio.onerror = () => {
                clearWordTimers()
                audioElementRef.current = null
                resolve(false)
              }
              audio.play().catch(() => {
                clearWordTimers()
                audioElementRef.current = null
                resolve(false)
              })
            })

            if (playbackSessionRef.current !== sessionId) return 'cancelled'
            if (played) return 'ok'
          } else if (res.data?.useWebSpeech) {
            setBackendTtsAvailable(false)
          }
        } catch {
          // Graceful fallback to Web Speech
        }
      }

      if (playbackSessionRef.current !== sessionId) return 'cancelled'

      // 2. Web Speech API with chunking + monotonic boundary sync + spoken-duration cadence
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return 'ok'
      }

      setActiveEngine('Web Speech Natural AI')
      await ensureSpeechVoicesLoaded(400)
      if (playbackSessionRef.current !== sessionId) return 'cancelled'

      const voice = getFemaleSpeechVoice(chunk.scriptLang)
      if (voice) {
        setCurrentVoiceName(`${voice.name} (${voice.lang})`)
      }

      const isRemoteStreamVoice = Boolean(
        voice && /\b(online|natural|google|neural|cloud)\b/i.test(voice.name)
      )
      const spokenChunk = adaptChunkForVoice(chunk, voice?.lang)

      // Yield briefly if synthesis was still active so Chromium/Edge does not drop onboundary events
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        try {
          window.speechSynthesis.cancel()
        } catch {}
        await new Promise((r) => setTimeout(r, 35))
        if (playbackSessionRef.current !== sessionId) return 'cancelled'
      }

      await new Promise<void>((resolve) => {
        let finished = false
        let watchdogId: number | null = null
        const finishChunk = () => {
          if (finished) return
          finished = true
          if (watchdogId !== null) window.clearTimeout(watchdogId)
          clearWordTimers()
          resolve()
        }

        try {
          const utterance = new SpeechSynthesisUtterance(spokenChunk.spokenText)
          utterance.lang = voice?.lang || getPreferredLangTag(spokenChunk.scriptLang)
          if (voice) utterance.voice = voice
          utterance.rate = effectiveRate
          utterance.pitch = 1.0
          utterance.volume = isMutedRef.current ? 0 : volumeRef.current

          const syncState = {
            mappingIdx: 0,
            lastBoundaryAt: 0,
            nativeBoundaryCount: 0,
            nextTickAt: 0,
          }

          utterance.onstart = () => {
            if (playbackSessionRef.current !== sessionId) return
            setIsLoadingAudio(false)
            setAudioStatus('playing')
            startSyncedWordCadence(spokenChunk, syncState, isRemoteStreamVoice ? 850 : 0)
          }

          utterance.onboundary = (ev: SpeechSynthesisEvent) => {
            if (playbackSessionRef.current !== sessionId) return
            if (ev.name && ev.name !== 'word') return
            if (typeof ev.charIndex !== 'number') return

            const wordIdx = resolveWordIndexAtCharOffset(spokenChunk, ev.charIndex)
            if (wordIdx === null) return

            const matchedIdx = spokenChunk.wordMappings.findIndex((m) => m.displayWordIndex === wordIdx)
            if (matchedIdx < 0) return

            // Enforce monotonic progression so delayed boundary packets never jump backwards
            if (matchedIdx < syncState.mappingIdx && syncState.nativeBoundaryCount > 0) return

            syncState.mappingIdx = matchedIdx
            syncState.lastBoundaryAt = Date.now()
            syncState.nativeBoundaryCount += 1
            livePositionRef.current.wordIndex = wordIdx

            const matchedMap = spokenChunk.wordMappings[matchedIdx]
            const matchedSpoken = spokenChunk.spokenText.slice(matchedMap.spokenStart, matchedMap.spokenEnd)
            syncState.nextTickAt =
              Date.now() +
              estimateWordDurationMs(matchedSpoken, matchedMap.displayText, effectiveRate, modeNow)

            highlightWordInSection(section, wordIdx, chunkStartIdx, chunkEndIdx)
          }

          utterance.onend = () => finishChunk()
          utterance.onerror = () => finishChunk()

          // Watchdog against Chromium silent utterance stalls (max proportional duration + 5s)
          const expectedMs = Math.max(4000, Math.round((spokenChunk.spokenText.length * 115) / effectiveRate) + 5000)
          watchdogId = window.setTimeout(() => {
            try {
              window.speechSynthesis.cancel()
            } catch {}
            finishChunk()
          }, expectedMs)

          window.speechSynthesis.speak(utterance)
        } catch {
          finishChunk()
        }
      })

      return playbackSessionRef.current === sessionId ? 'ok' : 'cancelled'
    },
    [highlightWordInSection, selectedLanguage]
  )

  // Runs sequential section -> chunk narration from a specific starting index
  const runNarrationFrom = useCallback(
    async (startSectionIdx: number = 0, startChunkIdx: number = 0, startWordIndex?: number) => {
      stopAllAudio(false)
      const mySession = playbackSessionRef.current + 1
      playbackSessionRef.current = mySession
      setIsLoadingAudio(true)

      const maxWords = readingModeRef.current === 'word' ? 8 : 32
      let tryBackend = backendTtsAvailable

      for (let sIdx = startSectionIdx; sIdx < readableSections.length; sIdx++) {
        if (playbackSessionRef.current !== mySession) return
        const sec = readableSections[sIdx]
        const chunks = buildWordAlignedChunks(sec.text, selectedLanguage, maxWords)
        const initialCIdx = sIdx === startSectionIdx ? startChunkIdx : 0

        for (let cIdx = initialCIdx; cIdx < chunks.length; cIdx++) {
          if (playbackSessionRef.current !== mySession) return
          livePositionRef.current = { sectionIdx: sIdx, chunkIdx: cIdx }
          const rawChunk = chunks[cIdx]
          const targetChunk =
            sIdx === startSectionIdx && cIdx === initialCIdx && startWordIndex !== undefined
              ? sliceChunkFromWordIndex(rawChunk, startWordIndex)
              : rawChunk

          const result = await playSingleChunk(mySession, sec, targetChunk, tryBackend)
          if (result === 'cancelled' || playbackSessionRef.current !== mySession) return
          if (!backendTtsAvailable) tryBackend = false

          // Word-by-Word gives deliberate phrase/sentence pauses; Natural Flow glides smoothly
          const lastWord = targetChunk.wordMappings[targetChunk.wordMappings.length - 1]?.displayText || ''
          const endedSentence = /[.?!।:]$/.test(lastWord)
          const breathMs = endedSentence
            ? readingModeRef.current === 'word'
              ? 260
              : 110
            : readingModeRef.current === 'word'
            ? 140
            : 30
          await new Promise((r) => setTimeout(r, breathMs))
        }

        // Slightly longer natural pause between major summary cards
        if (sIdx < readableSections.length - 1 && playbackSessionRef.current === mySession) {
          await new Promise((r) => setTimeout(r, 240))
        }
      }

      if (playbackSessionRef.current === mySession) {
        stopAllAudio(true)
      }
    },
    [backendTtsAvailable, playSingleChunk, readableSections, selectedLanguage, stopAllAudio]
  )

  // Start / Resume audio playback cleanly
  const handlePlayAudio = async () => {
    if (audioStatus === 'paused') {
      const { sectionIdx, chunkIdx, wordIndex } = resumePositionRef.current
      await runNarrationFrom(sectionIdx, chunkIdx, wordIndex)
      return
    }
    await runNarrationFrom(0, 0)
  }

  // Clean Pause that snapshots exact sentence & word position (avoids Windows Chrome synthesis.pause bugs)
  const handlePauseAudio = () => {
    resumePositionRef.current = { ...livePositionRef.current }
    playbackSessionRef.current += 1
    clearWordTimers()
    if (audioElementRef.current && !audioElementRef.current.paused) {
      audioElementRef.current.pause()
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {}
    }
    setAudioStatus('paused')
    setIsLoadingAudio(false)
  }

  const handleResumeAudio = () => {
    if (audioStatus === 'paused') {
      const { sectionIdx, chunkIdx, wordIndex } = resumePositionRef.current
      void runNarrationFrom(sectionIdx, chunkIdx, wordIndex)
      return
    }
    void handlePlayAudio()
  }

  const handleStopAudio = () => {
    stopAllAudio(true)
  }

  // Dynamic Speech Speed Control (immediately restarts active chunk when playing Web Speech)
  const handleSpeedChange = (newSpeed: number) => {
    setSpeechSpeed(newSpeed)
    speechSpeedRef.current = newSpeed
    if (audioElementRef.current) {
      audioElementRef.current.playbackRate = newSpeed
      return
    }
    if (audioStatus === 'playing') {
      const { sectionIdx, chunkIdx } = livePositionRef.current
      void runNarrationFrom(sectionIdx, chunkIdx)
    }
  }

  // Dynamic Volume Control
  const handleVolumeChange = (newVol: number) => {
    setVolume(newVol)
    setIsMuted(newVol === 0)
    volumeRef.current = newVol
    isMutedRef.current = newVol === 0
    if (audioElementRef.current) {
      audioElementRef.current.volume = newVol
    }
  }

  const toggleMute = () => {
    if (isMuted) {
      const restoredVol = volume > 0 ? volume : 0.9
      setIsMuted(false)
      setVolume(restoredVol)
      isMutedRef.current = false
      volumeRef.current = restoredVol
      if (audioElementRef.current) audioElementRef.current.volume = restoredVol
    } else {
      setIsMuted(true)
      isMutedRef.current = true
      if (audioElementRef.current) audioElementRef.current.volume = 0
    }
  }

  // Dynamic Reading Mode Toggle (seamlessly restarts current position when playing)
  const handleReadingModeChange = (mode: 'word' | 'natural') => {
    setReadingMode(mode)
    readingModeRef.current = mode
    if (audioStatus === 'playing') {
      const { sectionIdx, chunkIdx } = livePositionRef.current
      void runNarrationFrom(sectionIdx, chunkIdx)
    }
  }

  // Click any section or word to read directly from that word!
  const handleReadFromSection = (sectionId: string, startWordIndex?: number) => {
    const idx = readableSections.findIndex((s) => s.id === sectionId)
    if (idx < 0) return
    if (startWordIndex !== undefined) {
      const maxWords = readingModeRef.current === 'word' ? 8 : 32
      const chunks = buildWordAlignedChunks(readableSections[idx].text, selectedLanguage, maxWords)
      const cIdx = chunks.findIndex((ch) =>
        ch.wordMappings.some((m) => m.displayWordIndex === startWordIndex)
      )
      void runNarrationFrom(idx, cIdx >= 0 ? cIdx : 0, startWordIndex)
      return
    }
    void runNarrationFrom(idx, 0)
  }

  const handleSaveNote = () => {
    localStorage.setItem(`clinicops_note_${safeArticle.id}`, userNote)
    setNoteSaved(true)
    setTimeout(() => setNoteSaved(false), 2000)
  }

  // Renders text with zero-reflow highlight:
  // - Word-by-Word mode: crisp dark forest-green pill on the exact active word
  // - Natural Flow mode: calm sage sentence/phrase highlight with no single-word jumping
  const renderReadableText = (sectionId: string, text: string, baseClassName = '') => {
    const tokens = splitDisplayTokens(text)
    const isSectionActive = activeWordCursor?.sectionId === sectionId

    return (
      <span
        className={baseClassName}
        onClick={() => handleReadFromSection(sectionId)}
        title="Click to read aloud from this section"
      >
        {tokens.map((tok, i) => {
          if (tok.isWhitespace) {
            if (readingMode === 'natural' && isSectionActive && activeWordCursor) {
              const prevWord = tokens[i - 1]?.wordIndex ?? -1
              const nextWord = tokens[i + 1]?.wordIndex ?? -1
              const inActiveSentence =
                prevWord >= 0 &&
                nextWord >= 0 &&
                prevWord >= activeWordCursor.chunkStartWordIndex &&
                nextWord <= activeWordCursor.chunkEndWordIndex
              if (inActiveSentence) {
                return (
                  <span key={i} className="bg-[#E5EFE5]">
                    {tok.text}
                  </span>
                )
              }
            }
            return <React.Fragment key={i}>{tok.text}</React.Fragment>
          }

          const isInActiveChunk =
            isSectionActive &&
            activeWordCursor !== null &&
            tok.wordIndex >= activeWordCursor.chunkStartWordIndex &&
            tok.wordIndex <= activeWordCursor.chunkEndWordIndex

          const isWordActive =
            readingMode === 'word' &&
            isSectionActive &&
            activeWordCursor?.wordIndex === tok.wordIndex

          const isNaturalSentenceWord = readingMode === 'natural' && isInActiveChunk

          return (
            <span
              key={i}
              data-word-active={isWordActive ? 'true' : undefined}
              data-sentence-active={isNaturalSentenceWord ? 'true' : undefined}
              onClick={(e) => {
                e.stopPropagation()
                handleReadFromSection(sectionId, tok.wordIndex)
              }}
              style={
                isWordActive
                  ? { WebkitBoxDecorationBreak: 'clone', boxDecorationBreak: 'clone' }
                  : undefined
              }
              className={
                isWordActive
                  ? 'bg-[#1B3E2F] text-white rounded-[3px] shadow-[0_0_0_2px_#1B3E2F] relative z-10 cursor-pointer'
                  : isNaturalSentenceWord
                  ? 'bg-[#E5EFE5] text-[#1B3E2F] cursor-pointer transition-colors duration-150'
                  : 'hover:bg-[#EFF5EE] hover:text-[#1B3E2F] rounded-[3px] cursor-pointer transition-colors duration-75'
              }
            >
              {tok.text}
            </span>
          )
        })}
      </span>
    )
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12 font-sans animate-in fade-in duration-200">
      {/* Top Header Row: Breadcrumb & Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold text-[#829489] uppercase tracking-wider">
            PATIENT ENGAGEMENT / RESEARCH SUMMARIES
          </p>
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-serif font-bold text-[#1B3E2F] tracking-tight mt-0.5">
            {renderReadableText('title', currentContent.title)}
          </h1>
          <p className="text-xs text-[#5A6D62] mt-0.5">{currentContent.bigPictureSub}</p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => navigate('/patient/medical-research')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-[#E2ECE4] text-xs font-semibold text-[#1B3E2F] hover:bg-[#EFF5EE] transition-colors shadow-2xs"
          >
            <ArrowLeftIcon className="w-3.5 h-3.5" />
            <span>Back to research</span>
          </button>
        </div>
      </div>

      {/* Meta Pills & Author Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E2ECE4]">
        <div className="flex flex-wrap items-center gap-2">
          {(safeArticle.tags || ['Clinical Study', 'Plain-language overview']).map((tag, i) => (
            <span
              key={i}
              className={`text-[11px] font-semibold px-3 py-1 rounded-full ${
                i === 0
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/60'
                  : 'bg-white text-[#5A6D62] border border-[#E2ECE4]'
              }`}
            >
              {tag}
            </span>
          ))}
        </div>

        <div className="text-xs text-[#829489] font-medium">
          {safeArticle.authors.split(',')[0]} et al. • {safeArticle.journal} • {safeArticle.year}
        </div>
      </div>

      {/* Main Tabs & All-Languages Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E2ECE4] pb-2">
        <div className="flex space-x-2">
          <button
            type="button"
            onClick={() => setActiveTab('summary')}
            className={`py-2 px-4 text-xs font-bold rounded-t-xl transition-all ${
              activeTab === 'summary'
                ? 'bg-[#1B3E2F] text-white shadow-xs'
                : 'text-[#5A6D62] hover:text-[#1B3E2F] hover:bg-[#EFF5EE]'
            }`}
          >
            Plain-language summary
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('source')}
            className={`py-2 px-4 text-xs font-bold rounded-t-xl transition-all ${
              activeTab === 'source'
                ? 'bg-[#1B3E2F] text-white shadow-xs'
                : 'text-[#5A6D62] hover:text-[#1B3E2F] hover:bg-[#EFF5EE]'
            }`}
          >
            Source details
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('notes')}
            className={`py-2 px-4 text-xs font-bold rounded-t-xl transition-all ${
              activeTab === 'notes'
                ? 'bg-[#1B3E2F] text-white shadow-xs'
                : 'text-[#5A6D62] hover:text-[#1B3E2F] hover:bg-[#EFF5EE]'
            }`}
          >
            My notes
          </button>
        </div>

        {/* Clean 4-Language Switcher: English, Hindi, Marathi, Bengali */}
        <div
          className="flex flex-wrap items-center gap-1.5 bg-white border border-[#E2ECE4] rounded-xl p-1 shadow-2xs"
          role="group"
          aria-label="Reading languages"
        >
          <LanguageIcon className="w-3.5 h-3.5 text-[#1B3E2F] ml-1.5 mr-0.5 shrink-0" />
          {supportedLanguages.map((lang) => (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                handleStopAudio()
                setSelectedLanguage(lang.code)
              }}
              aria-pressed={selectedLanguage === lang.code}
              className={`px-3 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                selectedLanguage === lang.code
                  ? 'bg-[#1B3E2F] text-white shadow-2xs'
                  : 'text-[#5A6D62] hover:text-[#1B3E2F] hover:bg-[#EFF5EE]'
              }`}
              title={`${lang.englishLabel} (${lang.bcp47})`}
            >
              {lang.nativeLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Natural Female AI Voice Audio Player Card */}
      <div className="bg-[#EFF5EE] border border-[#E2ECE4] rounded-2xl p-4 flex flex-col gap-3.5 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5">
          {/* Audio Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {isLoadingAudio ? (
              <button
                type="button"
                disabled
                className="flex items-center space-x-2 px-4 py-2 bg-[#1B3E2F]/80 text-white rounded-xl text-xs font-bold cursor-wait shadow-xs"
              >
                <ArrowPathIcon className="w-4 h-4 animate-spin" />
                <span>Synthesizing...</span>
              </button>
            ) : audioStatus === 'playing' ? (
              <button
                type="button"
                onClick={handlePauseAudio}
                className="flex items-center space-x-2 px-4 py-2 bg-[#1B3E2F] text-white rounded-xl text-xs font-bold hover:bg-[#143024] transition-all shadow-xs"
                title="Pause playback"
              >
                <PauseIcon className="w-4 h-4" />
                <span>Pause</span>
              </button>
            ) : audioStatus === 'paused' ? (
              <button
                type="button"
                onClick={handleResumeAudio}
                className="flex items-center space-x-2 px-4 py-2 bg-[#1B3E2F] text-white rounded-xl text-xs font-bold hover:bg-[#143024] transition-all shadow-xs"
                title="Resume playback"
              >
                <PlayIcon className="w-4 h-4" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handlePlayAudio()}
                className="flex items-center space-x-2 px-4 py-2 bg-[#1B3E2F] text-white rounded-xl text-xs font-bold hover:bg-[#143024] transition-all shadow-xs"
                title="Listen to summary"
              >
                <PlayIcon className="w-4 h-4" />
                <span>Listen Aloud</span>
              </button>
            )}

            {(audioStatus !== 'idle' || isLoadingAudio) && (
              <button
                type="button"
                onClick={handleStopAudio}
                className="flex items-center space-x-1.5 px-3 py-2 bg-white border border-[#E2ECE4] text-[#5A6D62] hover:text-[#1B3E2F] rounded-xl text-xs font-bold hover:bg-gray-50 transition-colors shadow-2xs"
                title="Stop and reset"
              >
                <StopIcon className="w-4 h-4" />
                <span>Stop</span>
              </button>
            )}

            {/* Word-by-Word Clarity vs Natural Fluency Mode */}
            <div className="flex items-center bg-white border border-[#E2ECE4] rounded-xl p-0.5 shadow-2xs text-[11px]">
              <button
                type="button"
                onClick={() => handleReadingModeChange('word')}
                className={`px-2.5 py-1 font-bold rounded-lg transition-all ${
                  readingMode === 'word'
                    ? 'bg-[#1B3E2F] text-white shadow-2xs'
                    : 'text-[#5A6D62] hover:text-[#1B3E2F]'
                }`}
                title="Clear articulated word-by-word read-along"
              >
                Word-by-Word
              </button>
              <button
                type="button"
                onClick={() => handleReadingModeChange('natural')}
                className={`px-2.5 py-1 font-bold rounded-lg transition-all ${
                  readingMode === 'natural'
                    ? 'bg-[#1B3E2F] text-white shadow-2xs'
                    : 'text-[#5A6D62] hover:text-[#1B3E2F]'
                }`}
                title="Natural flowing sentences"
              >
                Natural Flow
              </button>
            </div>

            {/* Speech Speed Selector Pills */}
            <div className="flex items-center bg-white border border-[#E2ECE4] rounded-xl p-0.5 shadow-2xs">
              {[0.75, 1.0, 1.25, 1.5].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => handleSpeedChange(s)}
                  className={`px-2 py-1 text-[11px] font-bold rounded-lg transition-all ${
                    speechSpeed === s
                      ? 'bg-[#1B3E2F] text-white shadow-2xs'
                      : 'text-[#5A6D62] hover:text-[#1B3E2F]'
                  }`}
                  title={`Speed ${s}x`}
                >
                  {s}x
                </button>
              ))}
            </div>

            {/* Volume Control */}
            <div className="flex items-center space-x-1.5 bg-white border border-[#E2ECE4] rounded-xl px-2.5 py-1 shadow-2xs">
              <button
                type="button"
                onClick={toggleMute}
                className="text-[#5A6D62] hover:text-[#1B3E2F] transition-colors"
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted || volume === 0 ? (
                  <SpeakerXMarkIcon className="w-4 h-4 text-red-500" />
                ) : (
                  <SpeakerWaveIcon className="w-4 h-4 text-[#1B3E2F]" />
                )}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                aria-label="Playback volume"
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                className="w-16 h-1.5 bg-[#E2ECE4] accent-[#1B3E2F] rounded-lg cursor-pointer"
                title={`Volume: ${Math.round((isMuted ? 0 : volume) * 100)}%`}
              />
              <span className="text-[10px] font-semibold text-[#5A6D62] w-7">
                {Math.round((isMuted ? 0 : volume) * 100)}%
              </span>
            </div>
          </div>

          {/* Audio Waveform visualization (fixed height prevents layout shift) */}
          <div className="h-7 flex items-center space-x-1 self-end md:self-auto">
            {[12, 22, 16, 28, 14, 24, 10, 26, 18, 12, 20].map((h, i) => (
              <div
                key={i}
                className={`w-1 rounded-full transition-all duration-200 ${
                  audioStatus === 'playing' ? 'bg-[#1B3E2F] animate-pulse' : 'bg-[#C2D4C6]'
                }`}
                style={{ height: audioStatus === 'playing' ? `${h}px` : '8px' }}
              />
            ))}
          </div>
        </div>

        {/* Engine, Voice and Live Spoken Word Indicator Bar */}
        <div className="flex flex-wrap items-center justify-between pt-2.5 border-t border-[#E2ECE4]/80 text-xs text-[#5A6D62] gap-2">
          <div className="flex items-center flex-wrap gap-2">
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#DCE7DF] text-[#1B3E2F]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mr-1.5 animate-pulse" />
              {activeEngine}
            </span>
            <span className="text-[#829489]">|</span>
            <span className="text-[11px]" data-testid="active-voice-label">
              <strong className="text-[#1B3E2F]">Voice:</strong> {currentVoiceName}
            </span>
          </div>

          <div
            className="text-[11px] text-[#1B3E2F] font-medium tabular-nums min-h-[24px] flex items-center"
            data-testid="reader-word-status"
          >
            {activeWordCursor ? (
              readingMode === 'natural' ? (
                <span className="inline-flex items-center gap-1.5">
                  <span>
                    Natural Flow • <strong>{activeWordCursor.sectionLabel}</strong>
                  </span>
                  <span className="bg-white px-2 py-0.5 rounded border border-[#E2ECE4] font-semibold text-[#1B3E2F]">
                    Continuous sentence reading
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <span>
                    Reading <strong>{activeWordCursor.sectionLabel}</strong> • Word{' '}
                    {activeWordCursor.wordIndex + 1}/{activeWordCursor.wordCount}:
                  </span>
                  <span className="inline-block max-w-[160px] truncate align-bottom bg-white px-1.5 py-0.5 rounded border border-[#E2ECE4] font-bold">
                    {activeWordCursor.wordText}
                  </span>
                </span>
              )
            ) : audioStatus === 'paused' ? (
              <span className="text-[#5A6D62]">
                Playback paused — press Resume to continue{' '}
                {readingMode === 'natural' ? 'natural flow' : 'word-by-word'}
              </span>
            ) : (
              <span className="text-[#829489]">
                {readingMode === 'natural'
                  ? 'Click Listen Aloud or any sentence for smooth natural flow'
                  : 'Click Listen Aloud or click any word to read word-by-word'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Grid: Content (8 Cols) & Source Side Panel (4 Cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7">
        {/* Left Column (8 cols): Tab Content */}
        <div className="lg:col-span-8 space-y-6">
          {activeTab === 'summary' && (
            <div className="space-y-6">
              {/* Big Picture Card */}
              <div className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-4">
                <span className="text-[10px] font-bold text-[#829489] uppercase tracking-wider">
                  THE BIG PICTURE
                </span>
                <h2 className="text-xl sm:text-2xl font-serif font-bold text-[#1E2D25] leading-snug">
                  {renderReadableText('bigPictureTitle', currentContent.bigPictureTitle)}
                </h2>
                <p className="text-sm text-[#5A6D62] leading-relaxed">
                  {renderReadableText('abstract', currentContent.abstract)}
                </p>

                {/* Patient Cautionary Callout */}
                <div className="bg-[#EFF5EE] border border-[#E2ECE4] rounded-2xl p-4 flex items-start space-x-3 text-xs text-[#1E2D25] leading-relaxed">
                  <InformationCircleIcon className="w-5 h-5 text-forest-green shrink-0 mt-0.5" />
                  <p>{renderReadableText('callout', currentContent.callout)}</p>
                </div>
              </div>

              {/* 01 The research question */}
              <div id="rs-q1" className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-2">
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">
                  {renderReadableText('q1Title', currentContent.q1Title)}
                </h3>
                <p className="text-sm text-[#5A6D62] leading-relaxed">
                  {renderReadableText('q1Text', currentContent.q1Text)}
                </p>
              </div>

              {/* 02 What the study explored */}
              <div id="rs-q2" className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-4">
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">
                  {renderReadableText('q2Title', currentContent.q2Title)}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  {currentContent.q2Cards.map((card, idx) => (
                    <div
                      key={idx}
                      className={`rounded-2xl p-4 space-y-1.5 border ${
                        card.highlight
                          ? 'bg-[#EFF5EE] border-pale-sage'
                          : 'bg-[#FAF9F5] border-[#E2ECE4]'
                      }`}
                    >
                      <p className={`text-xs font-bold ${card.highlight ? 'text-forest-green' : 'text-[#1B3E2F]'}`}>
                        {card.label}
                      </p>
                      <p className="text-[11px] text-[#5A6D62] leading-relaxed">
                        {renderReadableText(`q2Card-${idx}`, `${card.label}: ${card.value}`)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* 03 What it means */}
              <div id="rs-q3" className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-3">
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">
                  {renderReadableText('q3Title', currentContent.q3Title)}
                </h3>
                <p className="text-sm text-[#5A6D62] leading-relaxed">
                  {renderReadableText('q3Text', currentContent.q3Text)}
                </p>

                {/* Key Findings List */}
                <div className="mt-3 space-y-2.5 pt-3 border-t border-[#E2ECE4]">
                  <p className="text-xs font-bold text-[#1B3E2F] uppercase tracking-wider">
                    {renderReadableText('findingsTitle', currentContent.findingsTitle)}:
                  </p>
                  {currentContent.findings.map((f, i) => (
                    <div key={i} className="flex items-start space-x-2.5 text-xs text-[#1E2D25]">
                      <CheckCircleIcon className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <span>{renderReadableText(`finding-${i}`, f)}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* 04 Important limitations */}
              <div id="rs-q4" className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-3">
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">
                  {renderReadableText('q4Title', currentContent.q4Title)}
                </h3>
                <div className="space-y-2">
                  {currentContent.q4Text.map((l, i) => (
                    <div
                      key={i}
                      className="flex items-start space-x-2 text-xs text-[#5A6D62] bg-[#FAF9F5] p-3 rounded-xl border border-[#E2ECE4]"
                    >
                      <ExclamationTriangleIcon className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{renderReadableText(`limitation-${i}`, l)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'source' && (
            <div className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-4">
              <h3 className="font-serif font-bold text-xl text-[#1B3E2F]">
                Full Citation & Medical Metadata
              </h3>
              <div className="space-y-3 text-xs text-[#5A6D62]">
                <p><strong>Article Title:</strong> {safeArticle.title}</p>
                <p><strong>Lead Authors:</strong> {safeArticle.authors}</p>
                <p><strong>Journal:</strong> {safeArticle.journal} ({safeArticle.year})</p>
                <p><strong>Study Type:</strong> {safeArticle.type}</p>
                <p><strong>Sample Size:</strong> {safeArticle.sampleSize || 'Clinical cohort'}</p>
                <p><strong>Follow-Up Duration:</strong> {safeArticle.followUp || 'Longitudinal'}</p>
                {safeArticle.clinicalImplications && (
                  <p><strong>Clinical Implications:</strong> {safeArticle.clinicalImplications}</p>
                )}
              </div>
            </div>
          )}

          {activeTab === 'notes' && (
            <div className="bg-white border border-[#E2ECE4] rounded-3xl p-6 sm:p-7 shadow-2xs space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-serif font-bold text-lg text-[#1B3E2F]">
                  My Personal Reading Notes
                </h3>
                {noteSaved && (
                  <span className="text-xs text-emerald-700 font-bold flex items-center gap-1">
                    <CheckCircleIcon className="w-4 h-4" />
                    <span>Saved!</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-[#5A6D62]">
                Record questions you want to discuss with your doctor during your upcoming consultation:
              </p>
              <textarea
                rows={5}
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder="e.g. Ask Dr. Pratik Sharma about how these study findings apply to my current treatment plan..."
                className="w-full p-3.5 rounded-2xl border border-[#E2ECE4] text-xs text-[#1E2D25] focus:outline-hidden focus:border-forest-green"
              />
              <button
                type="button"
                onClick={handleSaveNote}
                className="px-5 py-2 rounded-xl bg-forest-green text-white text-xs font-semibold hover:bg-forest-green/90 transition-all shadow-xs"
              >
                Save My Note
              </button>
            </div>
          )}
        </div>

        {/* Right Column (4 cols): The Original Source Card & Actions */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-[#FAF9F5] border border-[#E2ECE4] rounded-3xl p-6 shadow-2xs space-y-5">
            <div>
              <p className="text-[10px] font-bold text-[#829489] uppercase tracking-wider mb-2">
                THE ORIGINAL SOURCE
              </p>
              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100/80 px-2.5 py-0.5 rounded-full uppercase">
                PUBMED / NCBI
              </span>
              <h4 className="font-serif font-bold text-base text-[#1E2D25] mt-2 leading-snug">
                {safeArticle.title}
              </h4>
              <p className="text-xs text-[#5A6D62] mt-1.5">
                {safeArticle.authors.split(',')[0]} et al. • {safeArticle.journal} ({safeArticle.year})
              </p>
            </div>

            <div className="space-y-3 pt-3 border-t border-[#E2ECE4] text-xs">
              <div className="flex items-start space-x-3">
                <div className="w-7 h-7 rounded-lg bg-white border border-[#E2ECE4] flex items-center justify-center text-forest-green shrink-0 mt-0.5">
                  <BookOpenIcon className="w-4 h-4" />
                </div>
                <div>
                  <p className="font-bold text-[#1E2D25]">Study cohort</p>
                  <p className="text-[#5A6D62]">{safeArticle.sampleSize || 'Multicenter clinical cohort'}</p>
                </div>
              </div>

              <div className="flex items-start space-x-3">
                <div className="w-7 h-7 rounded-lg bg-white border border-[#E2ECE4] flex items-center justify-center text-forest-green shrink-0 mt-0.5">
                  <DocumentTextIcon className="w-4 h-4" />
                </div>
                <div>
                  <p className="font-bold text-[#1E2D25]">Publication type</p>
                  <p className="text-[#5A6D62] capitalize">{safeArticle.type.replace('-', ' ')} • Original research</p>
                </div>
              </div>

              <div>
                <p className="text-[10px] font-bold text-[#829489] uppercase tracking-wider">Reference URL</p>
                <p className="text-xs font-mono text-[#5A6D62] break-all">{safeArticle.url}</p>
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <a
                href={safeArticle.url}
                target="_blank"
                rel="noreferrer"
                className="w-full flex items-center justify-center space-x-2 py-2.5 px-4 bg-forest-green hover:bg-forest-green/90 text-white rounded-xl text-xs font-semibold transition-all shadow-xs text-center"
              >
                <span>View on PubMed</span>
                <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5" />
              </a>

              <button
                type="button"
                onClick={() => toggleSaveResearch(safeArticle.id)}
                className="w-full flex items-center justify-center space-x-2 py-2.5 px-4 bg-white border border-[#E2ECE4] hover:bg-[#EFF5EE] text-[#1E2D25] rounded-xl text-xs font-semibold transition-colors"
              >
                {isSaved ? <BookmarkSolidIcon className="w-4 h-4 text-rose-600" /> : <BookmarkIcon className="w-4 h-4 text-[#5A6D62]" />}
                <span>{isSaved ? 'Saved to reading shelf' : 'Save to reading shelf'}</span>
              </button>
            </div>
          </div>

          {/* On This Page Outline */}
          <div className="bg-white border border-[#E2ECE4] rounded-3xl p-5 shadow-2xs space-y-3">
            <p className="text-xs font-bold text-[#1B3E2F] uppercase tracking-wider">
              On this page
            </p>
            <div className="space-y-2 text-xs text-[#5A6D62]">
              <button
                type="button"
                onClick={() => document.getElementById('rs-q1')?.scrollIntoView({ behavior: 'smooth' })}
                className="block text-left hover:text-forest-green font-medium"
              >
                {currentContent.q1Title}
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('rs-q2')?.scrollIntoView({ behavior: 'smooth' })}
                className="block text-left hover:text-forest-green font-medium"
              >
                {currentContent.q2Title}
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('rs-q3')?.scrollIntoView({ behavior: 'smooth' })}
                className="block text-left hover:text-forest-green font-medium"
              >
                {currentContent.q3Title}
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('rs-q4')?.scrollIntoView({ behavior: 'smooth' })}
                className="block text-left hover:text-forest-green font-medium"
              >
                {currentContent.q4Title}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

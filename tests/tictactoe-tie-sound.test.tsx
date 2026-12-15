import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import TicTacToeGame from '../src/components/games/TicTacToeGame'
import * as gameSounds from '../src/components/games/gameSounds'

vi.mock('canvas-confetti', () => ({
  default: vi.fn(),
}))

describe('Tic-Tac-Toe Funny Tie Horn Sound', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function playTieSequence2Player(container: HTMLElement) {
    // Board tie sequence (X starts):
    // 0:X, 1:O, 2:X
    // 4:O, 3:X, 5:O
    // 7:X, 6:O, 8:X
    // Result: X X O / O O X / X X O (no 3-in-a-row, draw!)
    // Actually move order avoiding early win:
    // X:0, O:3, X:1, O:2, X:5, O:4, X:6, O:8, X:7 ->
    // row0: X(0) X(1) O(2)
    // row1: O(3) O(4) X(5)
    // row2: X(6) X(7) O(8) -> draw!
    const order = [0, 3, 1, 2, 5, 4, 6, 8, 7]
    const cells = container.querySelectorAll('.aspect-square button')
    expect(cells.length).toBe(9)
    for (const idx of order) {
      fireEvent.click(cells[idx])
    }
  }

  it('plays funny tieHorn sound once per tied 2-Player match, not on re-renders, and resets on Play Again', () => {
    const spy = vi.spyOn(gameSounds, 'playGameSound').mockImplementation(() => {})
    const onAwardPoints = vi.fn()

    const { container, rerender } = render(
      <TicTacToeGame onAwardPoints={onAwardPoints} soundEnabled={true} soundVolume={0.8} />
    )

    fireEvent.click(screen.getByRole('button', { name: /2-Player/i }))
    spy.mockClear()

    playTieSequence2Player(container)

    expect(screen.getByText("It's a Draw! Well played both sides.")).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Horn' })).toHaveTextContent('📯')
    const tieHornCalls = spy.mock.calls.filter(([name]) => name === 'tieHorn')
    expect(tieHornCalls).toHaveLength(1)
    expect(tieHornCalls[0]).toEqual(['tieHorn', true, 0.8])

    // Re-rendering while tied must NOT replay the tie horn
    rerender(<TicTacToeGame onAwardPoints={onAwardPoints} soundEnabled={true} soundVolume={0.6} />)
    expect(spy.mock.calls.filter(([name]) => name === 'tieHorn')).toHaveLength(1)

    // Starting a new match clears the horn emoji and resets the trigger so a subsequent tie plays once again
    fireEvent.click(screen.getByRole('button', { name: /Play Again/i }))
    expect(screen.queryByRole('img', { name: 'Horn' })).not.toBeInTheDocument()
    spy.mockClear()

    playTieSequence2Player(container)
    expect(screen.getByRole('img', { name: 'Horn' })).toHaveTextContent('📯')
    expect(spy.mock.calls.filter(([name]) => name === 'tieHorn')).toHaveLength(1)
  })

  it('does not play tieHorn when there is a winner', () => {
    const spy = vi.spyOn(gameSounds, 'playGameSound').mockImplementation(() => {})
    const onAwardPoints = vi.fn()

    const { container } = render(
      <TicTacToeGame onAwardPoints={onAwardPoints} soundEnabled={true} soundVolume={0.7} />
    )

    fireEvent.click(screen.getByRole('button', { name: /2-Player/i }))
    spy.mockClear()

    const cells = container.querySelectorAll('.aspect-square button')
    // X wins top row: X:0, O:3, X:1, O:4, X:2
    for (const idx of [0, 3, 1, 4, 2]) {
      fireEvent.click(cells[idx])
    }

    expect(screen.getByText(/Player X Wins!/i)).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Horn' })).not.toBeInTheDocument()
    expect(spy.mock.calls.filter(([name]) => name === 'tieHorn')).toHaveLength(0)
    expect(spy.mock.calls.filter(([name]) => name === 'win')).toHaveLength(1)
  })

  it('plays tieHorn once when vs AI match ends in a draw without breaking gameplay', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const spy = vi.spyOn(gameSounds, 'playGameSound').mockImplementation(() => {})
    const onAwardPoints = vi.fn()

    const { container, rerender } = render(
      <TicTacToeGame onAwardPoints={onAwardPoints} soundEnabled={true} soundVolume={0.9} />
    )

    const cells = container.querySelectorAll('.aspect-square button')
    // Deterministic draw sequence vs smart AI (center/corner/block logic):
    // X:0 -> AI:4 -> X:8 -> AI:2 -> X:6 -> AI:3 -> X:5 -> AI:7 -> X:1 => Draw
    for (const idx of [0, 8, 6, 5, 1]) {
      fireEvent.click(cells[idx])
      act(() => {
        vi.advanceTimersByTime(450)
      })
    }

    expect(screen.getByText("It's a Draw! Well played both sides.")).toBeInTheDocument()
    expect(spy.mock.calls.filter(([name]) => name === 'tieHorn')).toHaveLength(1)

    // Re-render must not replay the tie horn
    rerender(<TicTacToeGame onAwardPoints={onAwardPoints} soundEnabled={true} soundVolume={0.9} />)
    expect(spy.mock.calls.filter(([name]) => name === 'tieHorn')).toHaveLength(1)
  })

  it('continues working gracefully when Web Audio API is unavailable or throws', () => {
    const origAudioCtx = (window as unknown as { AudioContext?: unknown }).AudioContext
    const origWebkit = (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext

    try {
      ;(window as unknown as { AudioContext?: unknown }).AudioContext = vi.fn(() => {
        throw new Error('Autoplay blocked')
      })
      ;(window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext = undefined

      expect(() => gameSounds.playGameSound('tieHorn', true, 0.8)).not.toThrow()

      const { container } = render(
        <TicTacToeGame onAwardPoints={vi.fn()} soundEnabled={true} soundVolume={0.8} />
      )
      fireEvent.click(screen.getByRole('button', { name: /2-Player/i }))
      playTieSequence2Player(container)

      expect(screen.getByText("It's a Draw! Well played both sides.")).toBeInTheDocument()
    } finally {
      ;(window as unknown as { AudioContext?: unknown }).AudioContext = origAudioCtx
      ;(window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext = origWebkit
    }
  })

  it('synthesizes tieHorn using Web Audio API oscillators/filter when AudioContext is suspended and skips when muted', () => {
    const origAudioCtx = (window as unknown as { AudioContext?: unknown }).AudioContext
    const startMock = vi.fn()
    const stopMock = vi.fn()
    const resumeMock = vi.fn(() => Promise.resolve())
    const createOscillatorMock = vi.fn(() => ({
      type: 'sine',
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: startMock,
      stop: stopMock,
    }))
    const createGainMock = vi.fn(() => ({
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    }))
    const createBiquadFilterMock = vi.fn(() => ({
      type: 'lowpass',
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      Q: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
    }))

    try {
      ;(window as unknown as { AudioContext?: unknown }).AudioContext = vi.fn(() => ({
        state: 'suspended',
        currentTime: 0,
        destination: {},
        resume: resumeMock,
        createOscillator: createOscillatorMock,
        createGain: createGainMock,
        createBiquadFilter: createBiquadFilterMock,
      }))

      // Muted -> should not start oscillators
      gameSounds.playGameSound('tieHorn', false, 0.8)
      expect(startMock).not.toHaveBeenCalled()

      // Enabled -> resumes context, applies lowpass cartoon horn filter, starts 3x2=6 horn oscillators
      gameSounds.playGameSound('tieHorn', true, 0.8)
      expect(resumeMock).toHaveBeenCalled()
      expect(createBiquadFilterMock).toHaveBeenCalledTimes(1)
      expect(createOscillatorMock).toHaveBeenCalledTimes(6)
      expect(startMock).toHaveBeenCalledTimes(6)
    } finally {
      ;(window as unknown as { AudioContext?: unknown }).AudioContext = origAudioCtx
    }
  })
})

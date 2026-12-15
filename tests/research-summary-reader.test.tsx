import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../src/context/DataContext';
import ResearchSummary from '../src/pages/ResearchSummary';

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Research Summary Word-by-Word Multilingual Reader', () => {
  const mockVoices: any[] = [
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', voiceURI: 'Neerja' },
    { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN', voiceURI: 'Swara' },
    { name: 'Microsoft Aarohi Online (Natural) - Marathi (India)', lang: 'mr-IN', voiceURI: 'Aarohi' },
    { name: 'Microsoft Tanishaa Online (Natural) - Bengali (India)', lang: 'bn-IN', voiceURI: 'Tanishaa' },
    { name: 'Microsoft Pallavi Online (Natural) - Tamil (India)', lang: 'ta-IN', voiceURI: 'Pallavi' },
    { name: 'Microsoft Shruti Online (Natural) - Telugu (India)', lang: 'te-IN', voiceURI: 'Shruti' },
    { name: 'Microsoft Dhwani Online (Natural) - Gujarati (India)', lang: 'gu-IN', voiceURI: 'Dhwani' },
    { name: 'Microsoft Elena Online (Natural) - Spanish (Spain)', lang: 'es-ES', voiceURI: 'Elena' },
  ];

  let spokenUtterances: any[] = [];

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    spokenUtterances = [];

    // Mock SpeechSynthesisUtterance constructor
    class MockUtterance {
      text: string;
      lang = 'en-US';
      voice: any = null;
      rate = 1;
      pitch = 1;
      volume = 1;
      onstart: ((ev?: any) => void) | null = null;
      onboundary: ((ev: any) => void) | null = null;
      onend: ((ev?: any) => void) | null = null;
      onerror: ((ev?: any) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);

    vi.stubGlobal('speechSynthesis', {
      getVoices: vi.fn().mockReturnValue(mockVoices),
      speak: vi.fn((utt: any) => {
        spokenUtterances.push(utt);
        utt.onstart?.();
      }),
      cancel: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      paused: false,
      speaking: false,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/tts/status')) {
          return mockJsonResponse({
            success: true,
            data: { activeEngine: 'web-speech-api', vaani: { isOnline: false, isModelLoaded: false }, sarvam: { isConfigured: false } },
          });
        }
        if (url.includes('/api/tts/synthesize')) {
          return mockJsonResponse({ success: true, data: { useWebSpeech: true, engine: 'web-speech-api' } });
        }
        if (url.includes('/api/auth/me')) return mockJsonResponse({ success: false }, 401);
        return mockJsonResponse({ success: true });
      })
    );
  });

  it('displays actual selected article content (not hardcoded DASH trial), switches across all languages with proper female voices, and reads word-by-word', async () => {
    render(
      <MemoryRouter initialEntries={['/research-summary']}>
        <DataProvider>
          <ResearchSummary />
        </DataProvider>
      </MemoryRouter>
    );

    // 1. Default Article 1 renders real Diabetic Bariatric Surgery study (not hardcoded DASH diet)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Long-term Outcomes in Diabetic Patients Following Bariatric Surgery/i);
    expect(screen.queryByText(/The DASH trial/i)).not.toBeInTheDocument();

    // Active Voice detected as Indian English Natural Female Voice (Neerja)
    await waitFor(() => {
      expect(screen.getByTestId('active-voice-label').textContent).toContain('Neerja');
    });

    // 2. Click Listen Aloud -> speaks first word-chunk in Word-by-Word mode & highlights active word on boundary
    fireEvent.click(screen.getByRole('button', { name: /Listen Aloud/i }));

    await waitFor(() => {
      expect(spokenUtterances.length).toBeGreaterThanOrEqual(1);
    });

    const firstUtt = spokenUtterances[0];
    expect(firstUtt.voice?.name).toContain('Neerja');
    expect(firstUtt.lang).toBe('en-IN');

    // Simulate word boundary firing at word 2 ("in" / "Outcomes")
    const secondSpaceIdx = firstUtt.text.indexOf(' ', firstUtt.text.indexOf(' ') + 1);
    if (secondSpaceIdx > 0) {
      await act(async () => {
        firstUtt.onboundary?.({ name: 'word', charIndex: secondSpaceIdx + 1 });
      });
      await waitFor(() => {
        expect(screen.getByTestId('reader-word-status').textContent).toContain('Word 3/');
        const highlighted = document.querySelectorAll('[data-word-active="true"]');
        expect(highlighted.length).toBe(1);
      });
    }

    // Pause, Resume, Stop
    fireEvent.click(screen.getByRole('button', { name: /Pause/i }));
    expect(screen.getByRole('button', { name: /Resume/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Stop/i }));
    expect(screen.getByRole('button', { name: /Listen Aloud/i })).toBeInTheDocument();

    // 3. Only the 4 supported languages (English, Hindi, Marathi, Bengali) are present without cluttered dropdown
    const langGroup = screen.getByRole('group', { name: /Reading languages/i });
    expect(langGroup.querySelectorAll('button')).toHaveLength(4);
    expect(screen.queryByRole('combobox', { name: /All reading languages/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'தமிழ்' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'తెలుగు' })).not.toBeInTheDocument();

    // Switch across Hindi, Marathi, and Bengali -> localizes content (including cohort/duration cards) and selects proper female voices
    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    await waitFor(() => {
      expect(screen.getByTestId('active-voice-label').textContent).toContain('Swara');
      expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('बैरिएट्रिक');
      expect(screen.getAllByText('500').length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('रोगी').length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'मराठी' }));
    await waitFor(() => {
      expect(screen.getByTestId('active-voice-label').textContent).toContain('Aarohi');
      expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('बॅरिएट्रिक');
    });

    fireEvent.click(screen.getByRole('button', { name: 'বাংলা' }));
    await waitFor(() => {
      expect(screen.getByTestId('active-voice-label').textContent).toContain('Tanishaa');
      expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('ব্যারিয়াট্রিক');
    });

    // Listen in Bengali -> picks Tanishaa (bn-IN) and speaks Bengali content properly
    spokenUtterances = [];
    fireEvent.click(screen.getByRole('button', { name: /Listen Aloud/i }));
    await waitFor(() => {
      expect(spokenUtterances.length).toBeGreaterThanOrEqual(1);
    });
    expect(spokenUtterances[0].voice?.name).toContain('Tanishaa');
    expect(spokenUtterances[0].lang).toBe('bn-IN');
  });

  it('loads Article 2 (Hypertension Guidelines) and pronounces <130/80 mmHg cleanly in Hindi/English', async () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/research-summary', state: { articleId: '2' } }]}>
        <DataProvider>
          <ResearchSummary />
        </DataProvider>
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Updated Guidelines for Hypertension Management/i);
    fireEvent.click(screen.getByRole('button', { name: /Listen Aloud/i }));

    await waitFor(() => {
      expect(spokenUtterances.length).toBeGreaterThanOrEqual(1);
    });

    // Click finding word 'mmHg' directly -> verifies clinical expansion to 'millimeters of mercury' & zero-scatter highlight
    fireEvent.click(screen.getAllByText('mmHg')[0]);
    await waitFor(() => {
      const hasExpandedMmhg = spokenUtterances.some((u) =>
        String(u.text).includes('millimeters of mercury')
      );
      expect(hasExpandedMmhg).toBe(true);
    });

    const activeSpan = document.querySelector('[data-word-active="true"]') as HTMLElement | null;
    expect(activeSpan).not.toBeNull();
    // Active word highlight uses pure box-shadow pill without padding/font-weight changes that scatter surrounding lines
    expect(activeSpan!.className).not.toMatch(/\bpx-|\bpy-|\bfont-semibold\b|\bfont-bold\b/);
    expect(activeSpan!.className).toContain('shadow-[0_0_0_2px_#1B3E2F]');
  });

  it('prevents backwards highlight jumps on sentence boundaries or long pauses between onboundary events', async () => {
    render(
      <MemoryRouter initialEntries={['/research-summary']}>
        <DataProvider>
          <ResearchSummary />
        </DataProvider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Listen Aloud/i }));
    await waitFor(() => {
      expect(spokenUtterances.length).toBeGreaterThanOrEqual(1);
    });

    const firstUtt = spokenUtterances[0];
    const thirdSpaceIdx = firstUtt.text.split(' ', 3).join(' ').length;
    await act(async () => {
      firstUtt.onboundary?.({ name: 'word', charIndex: thirdSpaceIdx + 1 });
    });

    await waitFor(() => {
      expect(screen.getByTestId('reader-word-status').textContent).toContain('Word 4/');
    });

    // Simulate a Chromium/Edge sentence boundary event at charIndex 0 or a 600ms pause
    await act(async () => {
      firstUtt.onboundary?.({ name: 'sentence', charIndex: 0 });
      await new Promise((r) => setTimeout(r, 600));
    });

    // Highlight must NOT jump backwards to Word 1, 2, or 3 (remains at Word 4 or advances forward monotonically)
    const statusText = screen.getByTestId('reader-word-status').textContent || '';
    expect(statusText).not.toContain('Word 1/');
    expect(statusText).not.toContain('Word 2/');
    expect(statusText).not.toContain('Word 3/');
    expect(statusText).toMatch(/Word [4-8]\//);
  });

  it('clearly distinguishes Word-by-Word mode (slower articulated single-word highlight) from Natural Flow mode (conversational sentence flow)', async () => {
    render(
      <MemoryRouter initialEntries={['/research-summary']}>
        <DataProvider>
          <ResearchSummary />
        </DataProvider>
      </MemoryRouter>
    );

    // Word-by-Word mode: slower deliberate rate + single dark-green active word
    fireEvent.click(screen.getByRole('button', { name: /Listen Aloud/i }));
    await waitFor(() => {
      expect(spokenUtterances.length).toBeGreaterThanOrEqual(1);
    });
    const wordModeUtt = spokenUtterances[0];
    expect(document.querySelectorAll('[data-word-active="true"]').length).toBe(1);
    expect(document.querySelectorAll('[data-sentence-active="true"]').length).toBe(0);

    // Switch live to Natural Flow -> faster conversational rate + smooth full-sentence highlight
    fireEvent.click(screen.getByRole('button', { name: /Natural Flow/i }));
    await waitFor(() => {
      expect(spokenUtterances.length).toBeGreaterThanOrEqual(2);
      expect(document.querySelectorAll('[data-sentence-active="true"]').length).toBeGreaterThan(1);
    });
    const naturalModeUtt = spokenUtterances[spokenUtterances.length - 1];
    expect(naturalModeUtt.rate).toBeGreaterThan(wordModeUtt.rate);
    expect(document.querySelectorAll('[data-word-active="true"]').length).toBe(0);
    expect(screen.getByTestId('reader-word-status').textContent).toContain('Continuous sentence reading');
  });

  it('holds at Word 1 while remote Online (Natural) voice buffers before sound starts', async () => {
    render(
      <MemoryRouter initialEntries={['/research-summary']}>
        <DataProvider>
          <ResearchSummary />
        </DataProvider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Listen Aloud/i }));
    await waitFor(() => {
      expect(spokenUtterances.length).toBeGreaterThanOrEqual(1);
      expect(screen.getByTestId('reader-word-status').textContent).toContain('Word 1/');
    });

    // Wait 550ms without any onboundary event (simulating remote cloud TTS audio buffering before sound begins)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 550));
    });

    // Highlight must still wait on Word 1 rather than racing ahead before audio starts
    expect(screen.getByTestId('reader-word-status').textContent).toContain('Word 1/');
  });
});

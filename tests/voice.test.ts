import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getFemaleSpeechVoice,
  formatSpokenToken,
  formatTokenForHindi,
  formatTokenForMarathi,
  formatTokenForBengali,
  formatRoomForHindi,
  formatRoomForMarathi,
  formatRoomForBengali,
  announcePatientCalling,
  transliterateBengaliForFallbackVoice,
  expandWordForSpeech,
  detectChunkScriptLanguage,
  buildWordAlignedChunks,
  resolveWordIndexAtCharOffset,
  adaptChunkForVoice,
  sliceChunkFromWordIndex,
  estimateWordDurationMs,
} from '../src/utils/speechAnnouncer';

describe('Voice Quality and Selection Suite', () => {
  const mockVoices: any[] = [
    // English voices
    { name: 'Microsoft David Desktop - English (United States)', lang: 'en-US', voiceURI: 'David' },
    { name: 'Microsoft Mark - English (United States)', lang: 'en-US', voiceURI: 'Mark' },
    { name: 'Microsoft Zira Desktop - English (United States)', lang: 'en-US', voiceURI: 'Zira' },
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', voiceURI: 'Neerja' },
    { name: 'Microsoft Priya Online (Natural) - English (India)', lang: 'en-IN', voiceURI: 'Priya' },
    { name: 'Google UK English Female', lang: 'en-GB', voiceURI: 'Google UK Female' },
    // Hindi voices
    { name: 'Microsoft Hemant - Hindi (India)', lang: 'hi-IN', voiceURI: 'Hemant' },
    { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN', voiceURI: 'Swara' },
    { name: 'Microsoft Kalpana - Hindi (India)', lang: 'hi-IN', voiceURI: 'Kalpana' },
    { name: 'Google हिन्दी', lang: 'hi-IN', voiceURI: 'Google Hindi' },
    // Marathi voices
    { name: 'Microsoft Aarohi Online (Natural) - Marathi (India)', lang: 'mr-IN', voiceURI: 'Aarohi' },
    { name: 'Google मराठी', lang: 'mr-IN', voiceURI: 'Google Marathi' },
    // Bengali voices
    { name: 'Microsoft Bashkar Online (Natural) - Bengali (India)', lang: 'bn-IN', voiceURI: 'Bashkar' },
    { name: 'Microsoft Tanishaa Online (Natural) - Bengali (India)', lang: 'bn-IN', voiceURI: 'Tanishaa' },
    { name: 'Microsoft Nabaneeta Online (Natural) - Bengali (Bangladesh)', lang: 'bn-BD', voiceURI: 'Nabaneeta' },
    { name: 'Google বাংলা', lang: 'bn-IN', voiceURI: 'Google Bengali' },
  ];

  beforeEach(() => {
    vi.stubGlobal('speechSynthesis', {
      getVoices: vi.fn().mockReturnValue(mockVoices),
      speak: vi.fn(),
      cancel: vi.fn(),
      paused: false,
      speaking: false,
    });
  });

  it('selects soft, natural Indian English female voice (Neerja) over robotic voices', () => {
    const voice = getFemaleSpeechVoice('en');
    expect(voice).not.toBeNull();
    expect(voice?.name).toBe('Microsoft Neerja Online (Natural) - English (India)');
    expect(voice?.lang).toBe('en-IN');
  });

  it('strictly excludes male voices for English', () => {
    const maleOnlyList = [
      { name: 'Microsoft David', lang: 'en-US' },
      { name: 'Microsoft Rishi', lang: 'en-IN' },
      { name: 'Microsoft Mark', lang: 'en-US' },
    ];
    (window.speechSynthesis.getVoices as any).mockReturnValue(maleOnlyList);
    const voice = getFemaleSpeechVoice('en');
    // None of the male voices should receive positive scores
    expect(voice?.name).toBe('Microsoft David'); // ultimate fallback only when zero females exist
  });

  it('selects natural Hindi female voice (Swara) over male voice (Hemant)', () => {
    const voice = getFemaleSpeechVoice('hi');
    expect(voice).not.toBeNull();
    expect(voice?.name).toBe('Microsoft Swara Online (Natural) - Hindi (India)');
    expect(voice?.lang).toBe('hi-IN');
  });

  it('selects Google हिन्दी in Chrome environment when Swara is not present', () => {
    const chromeVoices = mockVoices.filter(v => !v.name.includes('Swara'));
    (window.speechSynthesis.getVoices as any).mockReturnValue(chromeVoices);

    const voice = getFemaleSpeechVoice('hi');
    expect(voice).not.toBeNull();
    expect(voice?.name).toBe('Google हिन्दी');
  });

  it('selects natural Marathi female voice (Aarohi) when available', () => {
    const voice = getFemaleSpeechVoice('mr');
    expect(voice).not.toBeNull();
    expect(voice?.name).toBe('Microsoft Aarohi Online (Natural) - Marathi (India)');
    expect(voice?.lang).toBe('mr-IN');
  });

  it('gracefully falls back to high-quality Devanagari Hindi female voice when Marathi voice is absent', () => {
    const withoutMarathi = mockVoices.filter(v => !v.lang.startsWith('mr'));
    (window.speechSynthesis.getVoices as any).mockReturnValue(withoutMarathi);

    const voice = getFemaleSpeechVoice('mr');
    expect(voice).not.toBeNull();
    // Swara (Natural Hindi) is chosen for Marathi text to preserve authentic Devanagari pronunciation
    expect(voice?.name).toBe('Microsoft Swara Online (Natural) - Hindi (India)');
  });

  it('formats tokens clearly for natural clinical pronunciation', () => {
    expect(formatSpokenToken('001')).toBe('001');
    expect(formatSpokenToken('042')).toBe('042');
    expect(formatSpokenToken('GM-001')).toBe('G M 001');
    expect(formatSpokenToken('A-012')).toBe('A 012');
  });

  it('formats tokens into authentic Devanagari words for natural Hindi speech synthesis', () => {
    expect(formatTokenForHindi('001')).toBe('शून्य शून्य एक');
    expect(formatTokenForHindi('042')).toBe('शून्य चार दो');
    expect(formatTokenForHindi('A-012')).toBe('ए शून्य एक दो');
    expect(formatTokenForHindi('GM-001')).toBe('जी एम शून्य शून्य एक');
    expect(formatTokenForHindi('OPD-005')).toBe('ओ पी डी शून्य शून्य पाँच');
  });

  it('formats tokens into authentic Devanagari words for Marathi speech synthesis', () => {
    expect(formatTokenForMarathi('001')).toBe('शून्य शून्य एक');
    expect(formatTokenForMarathi('002')).toBe('शून्य शून्य दोन');
    expect(formatTokenForMarathi('A-012')).toBe('ए शून्य एक दोन');
    expect(formatTokenForMarathi('GM-006')).toBe('जी एम शून्य शून्य सहा');
  });

  it('formats room cleanly into respectful Hindi phrases', () => {
    expect(formatRoomForHindi('Room 02')).toBe('कमरा नंबर दो');
    expect(formatRoomForHindi('Room 1')).toBe('कमरा नंबर एक');
    expect(formatRoomForHindi('Counter 3')).toBe('काउंटर नंबर तीन');
    expect(formatRoomForHindi('Consultation Room 04')).toBe('परामर्श कक्ष चार');
    expect(formatRoomForHindi('the consultation room')).toBe('परामर्श कक्ष');
    expect(formatRoomForHindi(undefined)).toBe('परामर्श कक्ष');
  });

  it('generates polite, natural hospital announcement text in Hindi', async () => {
    const res = await announcePatientCalling({
      token: '001',
      patientName: 'Registered Patient',
      room: 'Room 02',
      language: 'hi',
    });

    expect(res.text).toBe('टोकन नंबर शून्य शून्य एक, कृपया कमरा नंबर दो में आइए।');
  });

  it('generates polite hospital announcement text in Marathi', async () => {
    const res = await announcePatientCalling({
      token: '002',
      patientName: 'Registered Patient',
      room: 'Room 02',
      language: 'mr',
    });

    expect(res.text).toBe('टोकन क्रमांक शून्य शून्य दोन, कृपया खोली क्रमांक दोन मध्ये या.');
  });

  it('selects natural Bengali female voice (Tanishaa) over male voice (Bashkar)', () => {
    const voice = getFemaleSpeechVoice('bn');
    expect(voice).not.toBeNull();
    expect(voice?.name).toBe('Microsoft Tanishaa Online (Natural) - Bengali (India)');
    expect(voice?.lang).toBe('bn-IN');
  });

  it('selects Google বাংলা in Chrome environment when Tanishaa is not present', () => {
    const withoutTanishaa = mockVoices.filter(v => !v.name.includes('Tanishaa') && !v.name.includes('Nabaneeta'));
    (window.speechSynthesis.getVoices as any).mockReturnValue(withoutTanishaa);

    const voice = getFemaleSpeechVoice('bn');
    expect(voice).not.toBeNull();
    expect(voice?.name).toBe('Google বাংলা');
  });

  it('strictly excludes male voices for Bengali (such as Bashkar)', () => {
    const maleOnlyBengali = [
      { name: 'Microsoft Bashkar Online (Natural) - Bengali (India)', lang: 'bn-IN' },
      { name: 'Microsoft Pradeep - Bengali (India)', lang: 'bn-IN' },
    ];
    (window.speechSynthesis.getVoices as any).mockReturnValue(maleOnlyBengali);

    const voice = getFemaleSpeechVoice('bn');
    // None of the male voices should be selected via positive scores
    expect(voice?.name).toBe('Microsoft Bashkar Online (Natural) - Bengali (India)'); // fallback only
  });

  it('gracefully falls back to high-quality Indic female voice when Bengali voice is absent', () => {
    const withoutBengali = mockVoices.filter(v => !v.lang.startsWith('bn'));
    (window.speechSynthesis.getVoices as any).mockReturnValue(withoutBengali);

    const voice = getFemaleSpeechVoice('bn');
    expect(voice).not.toBeNull();
    // Swara (Natural Hindi) is chosen as Indic phonetic fallback
    expect(voice?.name).toBe('Microsoft Swara Online (Natural) - Hindi (India)');
  });

  it('formats tokens into authentic Bengali words for natural Bengali speech synthesis', () => {
    expect(formatTokenForBengali('001')).toBe('শূন্য শূন্য এক');
    expect(formatTokenForBengali('042')).toBe('শূন্য চার দুই');
    expect(formatTokenForBengali('A-012')).toBe('এ শূন্য এক দুই');
    expect(formatTokenForBengali('GM-001')).toBe('জি এম শূন্য শূন্য এক');
    expect(formatTokenForBengali('OPD-005')).toBe('ও পি ডি শূন্য শূন্য পাঁচ');
  });

  it('formats room cleanly into respectful Bengali phrases', () => {
    expect(formatRoomForBengali('Room 02')).toBe('দুই নম্বর কক্ষে');
    expect(formatRoomForBengali('Room 1')).toBe('এক নম্বর কক্ষে');
    expect(formatRoomForBengali('Counter 3')).toBe('তিন নম্বর কাউন্টারে');
    expect(formatRoomForBengali('Consultation Room 04')).toBe('চার নম্বর পরামর্শ কক্ষে');
    expect(formatRoomForBengali('the consultation room')).toBe('পরামর্শ কক্ষে');
    expect(formatRoomForBengali(undefined)).toBe('পরামর্শ কক্ষে');
  });

  it('generates polite, privacy-safe hospital announcement text in Bengali without announcing patient names', async () => {
    const res = await announcePatientCalling({
      token: '001',
      patientName: 'Registered Patient',
      room: 'Room 02',
      language: 'bn',
    });

    expect(res.text).toBe('টোকেন নম্বর শূন্য শূন্য এক, দয়া করে দুই নম্বর কক্ষে আসুন।');
  });

  it('selects proper natural female voices across Tamil, Telugu, Gujarati, Kannada, Malayalam, Urdu, and global languages', () => {
    const extendedVoices: any[] = [
      ...mockVoices,
      { name: 'Microsoft Pallavi Online (Natural) - Tamil (India)', lang: 'ta-IN', voiceURI: 'Pallavi' },
      { name: 'Microsoft Valluvar Desktop - Tamil (India)', lang: 'ta-IN', voiceURI: 'Valluvar' },
      { name: 'Microsoft Shruti Online (Natural) - Telugu (India)', lang: 'te-IN', voiceURI: 'Shruti' },
      { name: 'Microsoft Mohan Desktop - Telugu (India)', lang: 'te-IN', voiceURI: 'Mohan' },
      { name: 'Microsoft Dhwani Online (Natural) - Gujarati (India)', lang: 'gu-IN', voiceURI: 'Dhwani' },
      { name: 'Microsoft Sapna Online (Natural) - Kannada (India)', lang: 'kn-IN', voiceURI: 'Sapna' },
      { name: 'Microsoft Sobhana Online (Natural) - Malayalam (India)', lang: 'ml-IN', voiceURI: 'Sobhana' },
      { name: 'Microsoft Gul Online (Natural) - Urdu (India)', lang: 'ur-IN', voiceURI: 'Gul' },
      { name: 'Microsoft Elena Online (Natural) - Spanish (Spain)', lang: 'es-ES', voiceURI: 'Elena' },
      { name: 'Google français Femme', lang: 'fr-FR', voiceURI: 'Google fr Female' },
    ];
    (window.speechSynthesis.getVoices as any).mockReturnValue(extendedVoices);

    expect(getFemaleSpeechVoice('ta')?.name).toContain('Pallavi');
    expect(getFemaleSpeechVoice('te')?.name).toContain('Shruti');
    expect(getFemaleSpeechVoice('gu')?.name).toContain('Dhwani');
    expect(getFemaleSpeechVoice('kn')?.name).toContain('Sapna');
    expect(getFemaleSpeechVoice('ml')?.name).toContain('Sobhana');
    expect(getFemaleSpeechVoice('ur')?.name).toContain('Gul');
    expect(getFemaleSpeechVoice('es')?.name).toContain('Elena');
    expect(getFemaleSpeechVoice('fr')?.lang).toBe('fr-FR');
  });

  it('normalizes clinical terms and preserves exact 1-to-1 word alignment for word-by-word highlighting', () => {
    expect(expandWordForSpeech('78%', 'en')).toBe('78 percent');
    expect(expandWordForSpeech('mmHg.', 'en')).toBe('millimeters of mercury.');
    expect(expandWordForSpeech('<130/80', 'en')).toBe('under 130 over 80');
    expect(expandWordForSpeech('52%', 'hi')).toBe('52 प्रतिशत');

    const displayText = 'Target <130/80 mmHg achieved in 78% of patients.';
    const chunks = buildWordAlignedChunks(displayText, 'en', 12);
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    const firstChunk = chunks[0];
    expect(firstChunk.spokenText).toContain('under 130 over 80 millimeters of mercury');
    expect(firstChunk.spokenText).toContain('78 percent');

    const mmhgMap = firstChunk.wordMappings.find((m) => m.displayText === 'mmHg');
    expect(mmhgMap).toBeDefined();
    const resolvedIdx = resolveWordIndexAtCharOffset(firstChunk, mmhgMap!.spokenStart);
    expect(resolvedIdx).toBe(mmhgMap!.displayWordIndex);
  });

  it('switches script language to English when an untranslated Latin medical chunk appears under an Indic preference', () => {
    expect(detectChunkScriptLanguage('சர்க்கரை நோய் கட்டுப்பாடு.', 'ta')).toBe('ta');
    expect(detectChunkScriptLanguage('Randomized multicenter clinical trial outcomes.', 'ta')).toBe('en');
  });

  it('speaks the full Bengali call announcement (not just patient name) even when system lacks a native bn-* voice', async () => {
    const bnSentence = 'টোকেন নম্বর জি এম শূন্য শূন্য তিন, Yukta Ravindra Thakur, দয়া করে দুই নম্বর কক্ষে আসুন।';
    expect(transliterateBengaliForFallbackVoice(bnSentence, 'hi-IN')).toBe(
      'टोकेन नॉम्बोर जी एम शुन्यो शुन्यो तीन, Yukta Ravindra Thakur, दोया कोरे दुई नॉम्बोर कोक्खे आशुन।'
    );
    expect(transliterateBengaliForFallbackVoice(bnSentence, 'en-IN')).toBe(
      'Token nombor G M shunno shunno teen, Yukta Ravindra Thakur, doya kore dui nombor kokkhe ashun.'
    );

    const spokenUtterances: any[] = [];
    class MockUtterance {
      text: string;
      lang = '';
      voice: any = null;
      rate = 1;
      pitch = 1;
      volume = 1;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    }
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);

    const englishOnlyVoices = mockVoices.filter((v) => v.lang.startsWith('en'));
    vi.stubGlobal('speechSynthesis', {
      getVoices: vi.fn().mockReturnValue(englishOnlyVoices),
      speak: vi.fn((u: any) => {
        spokenUtterances.push(u);
        u.onend?.();
      }),
      cancel: vi.fn(),
      paused: false,
      speaking: false,
    });

    const res = await announcePatientCalling({
      token: 'GM-003',
      patientName: 'Yukta Ravindra Thakur',
      room: 'Room 02',
      language: 'bn',
    });

    // Display text stays authentic Bengali while spoken utterance converts cleanly so English/Hindi voice speaks the whole sentence
    expect(res.text).toBe(bnSentence);
    expect(spokenUtterances.length).toBe(1);
    expect(spokenUtterances[0].text).toContain('Token nombor G M shunno shunno teen');
    expect(spokenUtterances[0].text).toContain('Yukta Ravindra Thakur');
    expect(spokenUtterances[0].text).toContain('doya kore dui nombor kokkhe ashun');
  });

  it('adapts Bengali chunks for Hindi fallback voice with exact 1-to-1 word mappings and realistic word duration estimates', () => {
    const chunks = buildWordAlignedChunks('রোগীদের জন্য গুরুত্বপূর্ণ ফলাফল।', 'bn', 14);
    expect(chunks.length).toBe(1);
    const adapted = adaptChunkForVoice(chunks[0], 'hi-IN');
    expect(adapted.wordMappings.length).toBe(chunks[0].wordMappings.length);
    expect(adapted.spokenText).not.toMatch(/[\u0980-\u09FF]/);
    expect(resolveWordIndexAtCharOffset(adapted, adapted.wordMappings[2].spokenStart)).toBe(
      adapted.wordMappings[2].displayWordIndex
    );

    const sliced = sliceChunkFromWordIndex(chunks[0], 2);
    expect(sliced.wordMappings[0].displayWordIndex).toBe(2);
    expect(estimateWordDurationMs('millimeters of mercury', 'mmHg', 1, 'word')).toBeGreaterThan(
      estimateWordDurationMs('in', 'in', 1, 'word')
    );
    expect(estimateWordDurationMs('500', '500', 1, 'word')).toBeGreaterThan(
      estimateWordDurationMs('and', 'and', 1, 'word')
    );
  });
});


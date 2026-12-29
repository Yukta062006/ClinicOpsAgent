import { apiTts } from './api';

export interface AnnouncePatientOptions {
  token: string;
  patientName: string;
  room?: string;
  doctorName?: string;
  language?: 'en' | 'hi' | 'mr' | 'bn';
  speed?: number;
  volume?: number;
  isMuted?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
}

export type SupportedSpeechLanguage = string;

const DEFAULT_LANG_TAG_MAP: Record<string, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
  bn: 'bn-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  gu: 'gu-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  pa: 'pa-IN',
  or: 'or-IN',
  as: 'as-IN',
  ur: 'ur-IN',
  sa: 'hi-IN',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  ar: 'ar-SA',
  ja: 'ja-JP',
  zh: 'zh-CN',
  pt: 'pt-BR',
  ko: 'ko-KR',
  ru: 'ru-RU',
  it: 'it-IT',
};

/**
 * Returns the canonical BCP-47 speech synthesis locale tag for any language code.
 */
export function getPreferredLangTag(lang: string): string {
  const clean = (lang || 'en').trim();
  if (clean.includes('-')) return clean;
  return DEFAULT_LANG_TAG_MAP[clean.toLowerCase()] || `${clean.toLowerCase()}-IN`;
}

/**
 * Waits briefly for browser speech synthesis voices to populate asynchronously (Chrome/Edge quirk).
 */
export function ensureSpeechVoicesLoaded(timeoutMs: number = 700): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve([]);
  }
  const existing = window.speechSynthesis.getVoices();
  if (existing && existing.length > 0) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener?.('voiceschanged', finish);
      resolve(window.speechSynthesis.getVoices() || []);
    };
    window.speechSynthesis.addEventListener?.('voiceschanged', finish);
    setTimeout(finish, timeoutMs);
  });
}

/**
 * Returns a high-quality, soft, pleasant and professional female voice for Web Speech across all languages.
 * Prioritizes modern Natural/Neural voices (e.g., Microsoft Neerja/Swara/Aarohi/Tanishaa/Pallavi/Shruti,
 * Google Indic/International Female, Apple Veena/Lekha) and strictly avoids harsh, robotic, or male voices.
 */
export function getFemaleSpeechVoice(lang: SupportedSpeechLanguage): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const normLang = (lang || 'en').trim().toLowerCase().replace(/_/g, '-');
  const baseLang = normLang.split('-')[0];

  // Explicit male identifiers to strictly disqualify
  const MALE_IDENTIFIERS = [
    'male', 'david', 'rishi', 'mark', 'george', 'james', 'guy', 'stefan',
    'daniel', 'richard', 'hemant', 'madhur', 'alex', 'fred', 'oliver',
    'rory', 'arthur', 'tom', 'lee', 'pradeep', 'anil', 'ravi',
    'bashkar', 'subhash', 'anupam', 'valluvar', 'mohan', 'niranjan',
    'prakash', 'balram', 'salman', 'farhan', 'naresh', 'harish',
    'carlos', 'diego', 'henri', 'hans', 'ichiro', 'keita', 'yunxi', 'kiran'
  ];

  // Preferred natural, soft, professional female voice keywords
  const PREFERRED_FEMALE_TOKENS = [
    'neerja', 'swara', 'aarohi', 'tanishaa', 'nabaneeta', 'priya', 'heera', 'kalpana', 'veena',
    'lekha', 'isha', 'sangeeta', 'jenny', 'aria', 'sonia', 'libby', 'samantha', 'serena',
    'victoria', 'karen', 'shree', 'pallavi', 'shruti', 'dhwani', 'sapna', 'sobhana',
    'gul', 'uzma', 'claire', 'amelie', 'elena', 'helena', 'laura', 'katja', 'hedda',
    'nanami', 'zariyah', 'salma', 'lucia', 'elsa', 'isabella', 'sunhi', 'xiaoxiao',
    'female', 'bengali', 'বাংলা', 'தமிழ்', 'తెలుగు', 'ગુજરાતી', 'ಕನ್ನಡ', 'മലയാളം', 'ਪੰਜਾਬੀ'
  ];

  const isExcludedMale = (name: string): boolean => {
    const lower = name.toLowerCase();
    // Do not flag words like "female" simply because they contain "male"
    if (lower.includes('female')) return false;
    return MALE_IDENTIFIERS.some(id => new RegExp(`\\b${id}\\b`, 'i').test(lower) || lower.includes(id));
  };

  const isPreferredFemale = (name: string): boolean => {
    const lower = name.toLowerCase();
    return PREFERRED_FEMALE_TOKENS.some(token => lower.includes(token));
  };

  const isNaturalOrNeural = (name: string): boolean => {
    const lower = name.toLowerCase();
    return lower.includes('natural') || lower.includes('online') || lower.includes('neural') || lower.includes('google');
  };

  const INDIC_CUSTOM_TOKENS: Record<string, { nativeNames: string[]; preferFemales: string[]; indicFallback?: string[] }> = {
    ta: { nativeNames: ['tamil', 'தமிழ்'], preferFemales: ['pallavi'] },
    te: { nativeNames: ['telugu', 'తెలుగు'], preferFemales: ['shruti'] },
    gu: { nativeNames: ['gujarati', 'ગુજરાતી'], preferFemales: ['dhwani'], indicFallback: ['hi'] },
    kn: { nativeNames: ['kannada', 'ಕನ್ನಡ'], preferFemales: ['sapna'] },
    ml: { nativeNames: ['malayalam', 'മലയാളം'], preferFemales: ['sobhana'] },
    pa: { nativeNames: ['punjabi', 'ਪੰਜਾਬੀ'], preferFemales: ['vaani'], indicFallback: ['hi'] },
    or: { nativeNames: ['odia', 'oriya', 'ଓଡ଼ିଆ'], preferFemales: [], indicFallback: ['bn', 'hi'] },
    as: { nativeNames: ['assamese', 'অসমীয়া'], preferFemales: ['tanishaa'], indicFallback: ['bn', 'hi'] },
    ur: { nativeNames: ['urdu', 'اردو'], preferFemales: ['gul', 'uzma'], indicFallback: ['hi'] },
    sa: { nativeNames: ['sanskrit', 'संस्कृत'], preferFemales: ['swara'], indicFallback: ['hi'] },
  };

  // Score candidate voices to select the softest, clearest, most professional female voice
  const scoreVoice = (v: SpeechSynthesisVoice, targetLang: string): number => {
    const name = ((v.name || '') + ' ' + ((v as any).voiceURI || '')).toLowerCase();
    const voiceLang = (v.lang || '').toLowerCase().replace(/_/g, '-');
    const targetBase = targetLang.split('-')[0];

    if (isExcludedMale(name)) return -1000;

    let score = 0;

    if (targetBase === 'hi') {
      const isHi = voiceLang === 'hi-in' || voiceLang.startsWith('hi') || name.includes('हिन्दी') || name.includes('hindi');
      if (!isHi) return -1000;
      score += 100;

      if (name.includes('swara') && isNaturalOrNeural(name)) {
        score += 95;
      } else if (name.includes('swara')) {
        score += 75;
      }
      if (name.includes('google') || name.includes('x-hie')) {
        score += 90;
      }
      if (name.includes('lekha') || name.includes('kavya') || name.includes('ananya')) {
        score += 80;
      }
      if (isNaturalOrNeural(name)) {
        score += 40;
      }
      if (name.includes('kalpana')) {
        score += 25;
      }
    } else if (targetBase === 'mr') {
      const isMr = voiceLang === 'mr-in' || voiceLang.startsWith('mr') || name.includes('मराठी') || name.includes('marathi');
      if (isMr) {
        score += 100;
        if (name.includes('aarohi') && isNaturalOrNeural(name)) score += 90;
        else if (name.includes('aarohi')) score += 70;
        if (name.includes('google')) score += 85;
        if (isNaturalOrNeural(name)) score += 35;
      } else if (voiceLang === 'hi-in' || voiceLang.startsWith('hi') || name.includes('हिन्दी') || name.includes('hindi')) {
        score += 55;
        if (name.includes('swara') && isNaturalOrNeural(name)) score += 35;
        if (name.includes('google')) score += 30;
      } else {
        return -1000;
      }
    } else if (targetBase === 'bn') {
      const isBn = voiceLang === 'bn-in' || voiceLang === 'bn-bd' || voiceLang.startsWith('bn') ||
                   name.includes('বাংলা') || name.includes('bengali') || name.includes('bangla');
      if (isBn) {
        score += 100;
        if (name.includes('tanishaa') && isNaturalOrNeural(name)) {
          score += 95;
        } else if (name.includes('tanishaa')) {
          score += 75;
        }
        if ((name.includes('nabaneeta') || name.includes('nabanita')) && isNaturalOrNeural(name)) {
          score += 90;
        } else if (name.includes('nabaneeta') || name.includes('nabanita')) {
          score += 70;
        }
        if (name.includes('google') || name.includes('x-bni')) {
          score += 85;
        }
        if (isNaturalOrNeural(name)) {
          score += 40;
        }
      } else if (voiceLang === 'hi-in' || voiceLang.startsWith('hi') || name.includes('हिन्दी') || name.includes('hindi')) {
        score += 55;
        if (name.includes('swara') && isNaturalOrNeural(name)) score += 35;
        if (name.includes('google')) score += 30;
      } else if (voiceLang === 'en-in' || name.includes('india')) {
        score += 40;
        if (name.includes('neerja') || name.includes('heera')) score += 20;
      } else {
        return -1000;
      }
    } else if (INDIC_CUSTOM_TOKENS[targetBase]) {
      const cfg = INDIC_CUSTOM_TOKENS[targetBase];
      const isExact = voiceLang.startsWith(`${targetBase}-`) || voiceLang === targetBase || cfg.nativeNames.some(n => name.includes(n));
      if (isExact) {
        score += 100;
        if (cfg.preferFemales.some(f => name.includes(f)) && isNaturalOrNeural(name)) score += 95;
        else if (cfg.preferFemales.some(f => name.includes(f))) score += 75;
        if (name.includes('google')) score += 85;
        if (isNaturalOrNeural(name)) score += 40;
      } else if (cfg.indicFallback?.some(fb => voiceLang.startsWith(fb))) {
        score += 45;
        if (isNaturalOrNeural(name)) score += 30;
      } else {
        return -1000;
      }
    } else if (targetBase === 'en') {
      // English: Prioritize Indian English (en-IN) or exact locale match, then natural international English
      if (voiceLang === targetLang) score += 105;
      else if (voiceLang === 'en-in') score += 100;
      else if (name.includes('india')) score += 90;
      else if (voiceLang.startsWith('en')) score += 45;
      else return -1000;

      if (isNaturalOrNeural(name)) score += 35;
      if (isPreferredFemale(name)) score += 30;
      if (name.includes('neerja') || name.includes('priya') || name.includes('heera') || name.includes('veena')) {
        score += 45;
      }
    } else {
      // Any international BCP-47 language (es, fr, de, ar, ja, zh, pt, ko, ru, it, etc.)
      const isExactLocale = voiceLang === targetLang;
      const isBaseMatch = voiceLang.startsWith(`${targetBase}-`) || voiceLang === targetBase;
      if (!isExactLocale && !isBaseMatch) return -1000;

      score += isExactLocale ? 105 : 95;
      if (isNaturalOrNeural(name)) score += 45;
      if (isPreferredFemale(name)) score += 35;
      if (name.includes('google')) score += 25;
    }

    // Minor penalty for legacy harsh desktop SAPI synthesizers
    if (name.includes('desktop') || name.includes('espeak')) {
      score -= 25;
    }

    return score;
  };

  const scored = voices
    .map(v => ({ voice: v, score: scoreVoice(v, normLang) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length > 0) {
    return scored[0].voice;
  }

  // Graceful multi-tiered fallback without breaking announcements
  const fbList = INDIC_CUSTOM_TOKENS[baseLang]?.indicFallback || [];
  const fallback =
    voices.find(v => v.lang.toLowerCase().startsWith(baseLang) && !isExcludedMale(v.name)) ||
    fbList.map(fb => voices.find(v => v.lang.toLowerCase().startsWith(fb) && !isExcludedMale(v.name))).find(Boolean) ||
    ((baseLang === 'mr' || baseLang === 'bn') ? voices.find(v => v.lang.toLowerCase().startsWith('hi') && !isExcludedMale(v.name)) : null) ||
    voices.find(v => v.lang.toLowerCase().startsWith('en') && !isExcludedMale(v.name)) ||
    voices[0] || null;

  return fallback;
}

/**
 * Plays a warm, professional hospital announcement chime (A5 880Hz -> E5 660Hz).
 */
export function playHospitalChime(volume: number = 0.9): Promise<void> {
  return new Promise((resolve) => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) {
        resolve();
        return;
      }
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const vol = Math.max(0.01, Math.min(volume, 1.0));

      // Bell chime tone 1: A5 (880 Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, now);
      gain1.gain.setValueAtTime(0.18 * vol, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.45);

      // Bell chime tone 2: E5 (659.25 Hz)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(659.25, now + 0.22);
      gain2.gain.setValueAtTime(0.20 * vol, now + 0.22);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.22);
      osc2.stop(now + 0.75);

      setTimeout(() => {
        resolve();
      }, 700);
    } catch {
      resolve();
    }
  });
}

let activeAudioElement: HTMLAudioElement | null = null;
let lastAnnouncementPayload: AnnouncePatientOptions | null = null;

/**
 * Cleanly cancels any ongoing voice playback or browser utterance.
 */
export function stopAnnouncement(): void {
  if (activeAudioElement) {
    activeAudioElement.pause();
    activeAudioElement.currentTime = 0;
    activeAudioElement = null;
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

// Pre-warm browser speech synthesis voice list if available
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      window.speechSynthesis.getVoices();
    });
  } catch {
    // Ignore in non-browser or test mock environments
  }
}

/**
 * Devanagari digit words for natural, fluent Hindi pronunciation.
 */
export const HINDI_DIGIT_WORDS: Record<string, string> = {
  '0': 'शून्य',
  '1': 'एक',
  '2': 'दो',
  '3': 'तीन',
  '4': 'चार',
  '5': 'पाँच',
  '6': 'छह',
  '7': 'सात',
  '8': 'आठ',
  '9': 'नौ',
};

/**
 * Devanagari phonetic representations of English alphabet letters for clinic tokens.
 */
export const HINDI_LETTER_WORDS: Record<string, string> = {
  a: 'ए',
  b: 'बी',
  c: 'सी',
  d: 'डी',
  e: 'ई',
  f: 'एफ़',
  g: 'जी',
  h: 'एच',
  i: 'आई',
  j: 'जे',
  k: 'के',
  l: 'एल',
  m: 'एम',
  n: 'एन',
  o: 'ओ',
  p: 'पी',
  q: 'क्यू',
  r: 'आर',
  s: 'एस',
  t: 'टी',
  u: 'यू',
  v: 'वी',
  w: 'डब्लू',
  x: 'एक्स',
  y: 'वाई',
  z: 'ज़ेड',
};

/**
 * Devanagari digit words for natural Marathi pronunciation.
 */
export const MARATHI_DIGIT_WORDS: Record<string, string> = {
  '0': 'शून्य',
  '1': 'एक',
  '2': 'दोन',
  '3': 'तीन',
  '4': 'चार',
  '5': 'पाच',
  '6': 'सहा',
  '7': 'सात',
  '8': 'आठ',
  '9': 'नऊ',
};

/**
 * Formats token string for authentic, natural Hindi spoken pronunciation.
 * E.g., '001' -> 'शून्य शून्य एक', '042' -> 'शून्य चार दो', 'GM-001' -> 'जी एम शून्य शून्य एक'
 */
export function formatTokenForHindi(rawToken: string): string {
  if (!rawToken) return 'शून्य शून्य एक';
  const cleaned = rawToken.trim().replace(/[-_/]/g, ' ');
  const words: string[] = [];

  for (const char of cleaned) {
    if (char === ' ') continue;
    const digit = HINDI_DIGIT_WORDS[char];
    if (digit) {
      words.push(digit);
      continue;
    }
    const letter = HINDI_LETTER_WORDS[char.toLowerCase()];
    if (letter) {
      words.push(letter);
      continue;
    }
    words.push(char);
  }

  return words.join(' ');
}

/**
 * Formats token string for authentic Marathi spoken pronunciation.
 * E.g., '002' -> 'शून्य शून्य दोन', 'A-012' -> 'ए शून्य एक दोन'
 */
export function formatTokenForMarathi(rawToken: string): string {
  if (!rawToken) return 'शून्य शून्य एक';
  const cleaned = rawToken.trim().replace(/[-_/]/g, ' ');
  const words: string[] = [];

  for (const char of cleaned) {
    if (char === ' ') continue;
    const digit = MARATHI_DIGIT_WORDS[char];
    if (digit) {
      words.push(digit);
      continue;
    }
    const letter = HINDI_LETTER_WORDS[char.toLowerCase()];
    if (letter) {
      words.push(letter);
      continue;
    }
    words.push(char);
  }

  return words.join(' ');
}

/**
 * Formats room for polite Hindi announcement.
 * E.g., 'Room 02' -> 'कमरा नंबर दो', 'Room 1' -> 'कमरा नंबर एक', 'Consultation Room' -> 'परामर्श कक्ष'
 */
export function formatRoomForHindi(room?: string): string {
  if (!room || room === 'the consultation room') {
    return 'परामर्श कक्ष';
  }
  const trimmed = room.trim();
  const roomMatch = trimmed.match(/^(?:room|कमरा)\s*(?:no\.?|number|नंबर)?\s*0?(\d+)$/i);
  if (roomMatch) {
    const num = roomMatch[1];
    const hindiNum = HINDI_DIGIT_WORDS[num] || num;
    return `कमरा नंबर ${hindiNum}`;
  }
  const counterMatch = trimmed.match(/^(?:counter|काउंटर)\s*(?:no\.?|number|नंबर)?\s*0?(\d+)$/i);
  if (counterMatch) {
    const num = counterMatch[1];
    const hindiNum = HINDI_DIGIT_WORDS[num] || num;
    return `काउंटर नंबर ${hindiNum}`;
  }
  const consultMatch = trimmed.match(/^consultation\s*room\s*0?(\d+)$/i);
  if (consultMatch) {
    const num = consultMatch[1];
    const hindiNum = HINDI_DIGIT_WORDS[num] || num;
    return `परामर्श कक्ष ${hindiNum}`;
  }
  return trimmed;
}

/**
 * Formats room for polite Marathi announcement.
 */
export function formatRoomForMarathi(room?: string): string {
  if (!room || room === 'the consultation room') {
    return 'तपासणी कक्षात';
  }
  const trimmed = room.trim();
  const roomMatch = trimmed.match(/^(?:room|खोली)\s*(?:no\.?|number|क्रमांक)?\s*0?(\d+)$/i);
  if (roomMatch) {
    const num = roomMatch[1];
    const marathiNum = MARATHI_DIGIT_WORDS[num] || num;
    return `खोली क्रमांक ${marathiNum} मध्ये`;
  }
  return 'तपासणी कक्षात';
}

/**
 * Bengali digit words for natural, authentic Bengali pronunciation.
 */
export const BENGALI_DIGIT_WORDS: Record<string, string> = {
  '0': 'শূন্য',
  '1': 'এক',
  '2': 'দুই',
  '3': 'তিন',
  '4': 'চার',
  '5': 'পাঁচ',
  '6': 'ছয়',
  '7': 'সাত',
  '8': 'আট',
  '9': 'নয়',
};

/**
 * Bengali phonetic representations of English alphabet letters for clinic tokens.
 */
export const BENGALI_LETTER_WORDS: Record<string, string> = {
  a: 'এ',
  b: 'বি',
  c: 'সি',
  d: 'ডি',
  e: 'ই',
  f: 'এফ',
  g: 'জি',
  h: 'এইচ',
  i: 'আই',
  j: 'জে',
  k: 'কে',
  l: 'এল',
  m: 'এম',
  n: 'এন',
  o: 'ও',
  p: 'পি',
  q: 'কিউ',
  r: 'আর',
  s: 'এস',
  t: 'টি',
  u: 'ইউ',
  v: 'ভি',
  w: 'ডাব্লিউ',
  x: 'এক্স',
  y: 'ওয়াই',
  z: 'জেড',
};

/**
 * Formats token string for authentic, natural Bengali spoken pronunciation.
 * E.g., '001' -> 'শূন্য শূন্য এক', '042' -> 'শূন্য চার দুই', 'GM-001' -> 'জি এম শূন্য শূন্য এক'
 */
export function formatTokenForBengali(rawToken: string): string {
  if (!rawToken) return 'শূন্য শূন্য এক';
  const cleaned = rawToken.trim().replace(/[-_/]/g, ' ');
  const words: string[] = [];

  for (const char of cleaned) {
    if (char === ' ') continue;
    const digit = BENGALI_DIGIT_WORDS[char];
    if (digit) {
      words.push(digit);
      continue;
    }
    const letter = BENGALI_LETTER_WORDS[char.toLowerCase()];
    if (letter) {
      words.push(letter);
      continue;
    }
    words.push(char);
  }

  return words.join(' ');
}

/**
 * Formats room for polite, authentic Bengali announcement.
 * E.g., 'Room 02' -> 'দুই নম্বর কক্ষে', 'Counter 3' -> 'তিন নম্বর কাউন্টারে', 'Consultation Room' -> 'পরামর্শ কক্ষে'
 */
export function formatRoomForBengali(room?: string): string {
  if (!room || room === 'the consultation room') {
    return 'পরামর্শ কক্ষে';
  }
  const trimmed = room.trim();
  const roomMatch = trimmed.match(/^(?:room|রুম|কক্ষ)\s*(?:no\.?|number|নম্বর)?\s*0?(\d+)$/i);
  if (roomMatch) {
    const num = roomMatch[1];
    const bnNum = BENGALI_DIGIT_WORDS[num] || num;
    return `${bnNum} নম্বর কক্ষে`;
  }
  const counterMatch = trimmed.match(/^(?:counter|কাউন্টার)\s*(?:no\.?|number|নম্বর)?\s*0?(\d+)$/i);
  if (counterMatch) {
    const num = counterMatch[1];
    const bnNum = BENGALI_DIGIT_WORDS[num] || num;
    return `${bnNum} নম্বর কাউন্টারে`;
  }
  const consultMatch = trimmed.match(/^consultation\s*room\s*0?(\d+)$/i);
  if (consultMatch) {
    const num = consultMatch[1];
    const bnNum = BENGALI_DIGIT_WORDS[num] || num;
    return `${bnNum} নম্বর পরামর্শ কক্ষে`;
  }
  return 'পরামর্শ কক্ষে';
}

/**
 * Formats token string for natural spoken clarity.
 * E.g., 'GM-001' -> 'G M 001', '001' -> '001', 'A-002' -> 'A 002'
 */
export function formatSpokenToken(rawToken: string): string {
  if (!rawToken) return '001';
  return rawToken
    .replace(/^([A-Za-z]+)-?(\d+)$/, '$1 $2')
    .replace(/([A-Z])/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converts Bengali announcement phrases & Bengali script segments into phonetic Devanagari (for hi/mr voices)
 * or phonetic Roman syllables (for English voices) when the browser has no native bn-* voice installed.
 * Prevents hi-IN / en-IN SAPI engines from silently skipping Bengali Unicode characters and speaking only ASCII names.
 */
export function transliterateBengaliForFallbackVoice(text: string, targetVoiceLang: string = ''): string {
  if (!text) return '';
  const langLower = targetVoiceLang.toLowerCase();
  const useDevanagari = langLower.startsWith('hi') || langLower.startsWith('mr');

  // Ordered longest-first so multi-character Bengali tokens/letters match cleanly before single chars
  const replacements: Array<[string, string, string]> = [
    ['টোকেন নম্বর', 'टोकेन नॉम्बोर', 'Token nombor'],
    ['দয়া করে', 'दोया कोरे', 'doya kore'],
    ['পরামর্শ কক্ষে', 'पोरामॉर्शो कोक्खे', 'poramorsho kokkhe'],
    ['নম্বর পরামর্শ কক্ষে', 'नॉम्बोर पोरामॉर्शो कोक्खे', 'nombor poramorsho kokkhe'],
    ['নম্বর কাউন্টারে', 'नॉम्बोर काउन्टारे', 'nombor counter e'],
    ['নম্বর কক্ষে', 'नॉम्बोर कोक्खे', 'nombor kokkhe'],
    ['আসুন', 'आशुन', 'ashun'],
    ['শূন্য', 'शुन्यो', 'shunno'],
    ['এক', 'एक', 'ek'],
    ['দুই', 'दुई', 'dui'],
    ['তিন', 'तीन', 'teen'],
    ['চার', 'चार', 'char'],
    ['পাঁচ', 'पाँच', 'paanch'],
    ['ছয়', 'छोय', 'chhoy'],
    ['সাত', 'सात', 'saat'],
    ['আট', 'आट', 'aat'],
    ['নয়', 'नोय', 'noy'],
    ['ডাব্লিউ', 'डब्लू', 'W'],
    ['ওয়াই', 'वाई', 'Y'],
    ['এইচ', 'एच', 'H'],
    ['এক্স', 'एक्स', 'X'],
    ['এফ', 'एफ', 'F'],
    ['আই', 'आई', 'I'],
    ['কিউ', 'क्यू', 'Q'],
    ['জেড', 'ज़ेड', 'Z'],
    ['আর', 'आर', 'R'],
    ['এস', 'एस', 'S'],
    ['এম', 'एम', 'M'],
    ['এন', 'एन', 'N'],
    ['এল', 'एल', 'L'],
    ['জি', 'जी', 'G'],
    ['বি', 'बी', 'B'],
    ['সি', 'सी', 'C'],
    ['ডি', 'डी', 'D'],
    ['জে', 'जे', 'J'],
    ['কে', 'के', 'K'],
    ['পি', 'पी', 'P'],
    ['টি', 'टी', 'T'],
    ['ইউ', 'यू', 'U'],
    ['ভি', 'वी', 'V'],
    ['এ', 'ए', 'A'],
    ['ই', 'ई', 'E'],
    ['ও', 'ओ', 'O'],
  ];

  let out = text;
  for (const [bn, deva, roman] of replacements) {
    out = out.split(bn).join(useDevanagari ? deva : roman);
  }

  if (useDevanagari) {
    // Transliterate any remaining Bengali Unicode characters (0x0980..0x09FF) to Devanagari
    return Array.from(out)
      .map((ch) => {
        const code = ch.charCodeAt(0);
        if (code === 0x09df) return 'य'; // য়
        if (code === 0x09dc) return 'ड़'; // ড়
        if (code === 0x09dd) return 'ढ़'; // ঢ়
        if (code === 0x09ce) return 'त'; // ৎ
        if (code >= 0x09e6 && code <= 0x09ef) return String(code - 0x09e6); // ০-৯ -> 0-9
        if (code >= 0x0981 && code <= 0x09d7) {
          return String.fromCharCode(code - 0x80);
        }
        return ch;
      })
      .join('');
  }

  return out
    .replace(/।/g, '.')
    .replace(/[\u0980-\u09FF]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Announces a patient call using Project Vaani TTS (or fallback) with natural female healthcare AI voice.
 */
export async function announcePatientCalling(options: AnnouncePatientOptions): Promise<{ engine: string; text: string }> {
  const {
    token,
    patientName,
    room,
    doctorName,
    language = 'en',
    speed = 0.95,
    volume = 0.95,
    isMuted = false,
    onStart,
    onEnd
  } = options;

  lastAnnouncementPayload = { ...options };

  // Stop previous announcements to avoid overlap
  stopAnnouncement();

  if (isMuted) {
    onEnd?.();
    return { engine: 'Muted', text: '' };
  }

  // Play announcement chime
  await playHospitalChime(volume);

  const spokenToken = formatSpokenToken(token);
  const roomName = room || 'the consultation room';

  let announcementText = '';
  if (language === 'hi') {
    const hindiToken = formatTokenForHindi(token);
    const hindiRoom = formatRoomForHindi(room);
    // Respectful, polite clinic announcement with 'आइए' (formal respectful imperative)
    announcementText = `टोकन नंबर ${hindiToken}, कृपया ${hindiRoom} में आइए।`;
    if (patientName && patientName !== 'Registered Patient') {
      announcementText = `टोकन नंबर ${hindiToken}, ${patientName}, कृपया ${hindiRoom} में आइए।`;
    }
  } else if (language === 'mr') {
    const marathiToken = formatTokenForMarathi(token);
    const marathiRoom = formatRoomForMarathi(room);
    announcementText = `टोकन क्रमांक ${marathiToken}, कृपया ${marathiRoom} या.`;
    if (patientName && patientName !== 'Registered Patient') {
      announcementText = `टोकन क्रमांक ${marathiToken}, ${patientName}, कृपया ${marathiRoom} या.`;
    }
  } else if (language === 'bn') {
    const bengaliToken = formatTokenForBengali(token);
    const bengaliRoom = formatRoomForBengali(room);
    announcementText = `টোকেন নম্বর ${bengaliToken}, দয়া করে ${bengaliRoom} আসুন।`;
    if (patientName && patientName !== 'Registered Patient') {
      announcementText = `টোকেন নম্বর ${bengaliToken}, ${patientName}, দয়া করে ${bengaliRoom} আসুন।`;
    }
  } else {
    // English template
    announcementText = `Token number ${spokenToken}, please proceed to ${roomName}.`;
    if (patientName && patientName !== 'Registered Patient') {
      announcementText = `Token number ${spokenToken}, ${patientName}, please proceed to ${roomName}.`;
    }
  }

  onStart?.();

  try {
    // 1. Synthesize via Project Vaani (DhVaani-0.5) backend
    const res = await apiTts.synthesize({
      text: announcementText,
      language,
      speed,
      voiceGender: 'female',
    });

    if (res.success && res.data?.audioBase64) {
      const audio = new Audio(`data:${res.data.format || 'audio/wav'};base64,${res.data.audioBase64}`);
      audio.volume = Math.max(0, Math.min(volume, 1.0));
      audio.playbackRate = Math.max(0.5, Math.min(speed, 2.0));
      activeAudioElement = audio;

      // Check for OmniVoice engine (primary), fall back to Vaani/Sarvam detection
      const engineName = res.data.engine === 'omnivoice'
        ? 'OmniVoice (600+ Languages AI Voice)'
        : res.data.engine === 'project-vaani-dhvaani-0.5'
          ? 'Project Vaani (DhVaani-0.5 Female AI Voice)'
          : 'Sarvam AI (Female AI Voice)';

      await new Promise<void>((resolve) => {
        audio.onended = () => {
          activeAudioElement = null;
          onEnd?.();
          resolve();
        };
        audio.onerror = () => {
          activeAudioElement = null;
          fallbackWebSpeech(announcementText, language, speed, volume, onEnd);
          resolve();
        };
        audio.play().catch(() => {
          activeAudioElement = null;
          fallbackWebSpeech(announcementText, language, speed, volume, onEnd);
          resolve();
        });
      });

      return { engine: engineName, text: announcementText };
    }
  } catch (err) {
    console.warn('Backend TTS announcement failed, using female Web Speech fallback:', err);
  }

  // 2. Client-side Natural Female Voice Fallback
  await ensureSpeechVoicesLoaded(600);
  fallbackWebSpeech(announcementText, language, speed, volume, onEnd);
  return { engine: 'Natural Female Voice (Local Fallback)', text: announcementText };
}

/**
 * Replays the most recent announcement.
 */
export async function replayLastAnnouncement(): Promise<{ engine: string; text: string } | null> {
  if (!lastAnnouncementPayload) return null;
  return announcePatientCalling(lastAnnouncementPayload);
}

function fallbackWebSpeech(
  text: string, 
  language: 'en' | 'hi' | 'mr' | 'bn', 
  speed: number = 0.95,
  volume: number = 0.95,
  onEnd?: () => void
) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  try {
    const femaleVoice = getFemaleSpeechVoice(language);
    const voiceLang = (femaleVoice?.lang || '').toLowerCase().replace(/_/g, '-');

    // If speaking Bengali on a system lacking a native bn-* voice, transliterate Bengali phrases
    // into phonetic Devanagari (for hi/mr voice) or phonetic Roman (for English voice) so the full line is spoken.
    let spokenText = text;
    if (language === 'bn' && !voiceLang.startsWith('bn')) {
      spokenText = transliterateBengaliForFallbackVoice(text, voiceLang);
    }

    const utterance = new SpeechSynthesisUtterance(spokenText);
    if (language === 'hi') utterance.lang = 'hi-IN';
    else if (language === 'mr') utterance.lang = 'mr-IN';
    else if (language === 'bn') utterance.lang = 'bn-IN';
    else utterance.lang = 'en-IN';

    if (femaleVoice) {
      utterance.voice = femaleVoice;
      if (femaleVoice.lang) {
        utterance.lang = femaleVoice.lang;
      }
    }

    // Tuning rate and pitch specifically for authentic language cadence
    if (language === 'hi') {
      // Natural conversational cadence for Hindi Devanagari phonetics (avoids dragging or rushing)
      utterance.rate = Math.max(0.85, Math.min(speed * 0.98, 1.15));
      utterance.pitch = 1.0;
    } else if (language === 'mr') {
      utterance.rate = Math.max(0.85, Math.min(speed * 0.96, 1.15));
      utterance.pitch = 1.0;
    } else if (language === 'bn') {
      utterance.rate = Math.max(0.85, Math.min(speed * 0.95, 1.15));
      utterance.pitch = 1.0;
    } else {
      utterance.rate = Math.max(0.80, Math.min(speed * 0.92, 1.25));
      utterance.pitch = 1.0;
    }
    utterance.volume = Math.max(0, Math.min(volume, 1.0));

    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onEnd?.();

    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume?.();
    }
    window.speechSynthesis.speak(utterance);
  } catch {
    onEnd?.();
  }
}


// =========================================================================
// RESEARCH SUMMARY WORD-BY-WORD SPEECH NORMALIZATION & SCRIPT DETECTION
// =========================================================================

export interface DisplayToken {
  text: string;
  isWhitespace: boolean;
  wordIndex: number; // -1 for whitespace
}

export interface SpokenWordMapping {
  displayWordIndex: number;
  spokenStart: number;
  spokenEnd: number;
  displayText: string;
}

export interface SpokenChunk {
  spokenText: string;
  wordMappings: SpokenWordMapping[];
  scriptLang: string;
}

const PERCENT_WORD: Record<string, string> = {
  en: 'percent',
  hi: 'प्रतिशत',
  mr: 'टक्के',
  bn: 'শতাংশ',
  ta: 'சதவீதம்',
  te: 'శాతం',
  gu: 'ટકા',
  kn: 'ಶೇಕಡಾ',
  ml: 'ശതമാനം',
  pa: 'ਫੀਸਦੀ',
  or: 'ପ୍ରତିଶତ',
  as: 'শতাংশ',
  ur: 'فیصد',
  es: 'por ciento',
  fr: 'pour cent',
  de: 'Prozent',
};

const MMHG_WORD: Record<string, string> = {
  en: 'millimeters of mercury',
  hi: 'मिलीमीटर ऑफ़ मर्करी',
  mr: 'मिलीमीटर ऑफ मर्क्युरी',
  bn: 'মিলিমিটার মার্কারি',
  ta: 'மில்லிமீட்டர் மெர்குரி',
  te: 'మిల్లీమీటర్ల మెర్క్యురీ',
  gu: 'મિલીમીટર ઓફ મર્ક્યુરી',
  kn: 'ಮಿಲಿಮೀಟರ್ ಪಾದರಸ',
  ml: 'മില്ലിമീറ്റർ മെർക്കുറി',
};

/**
 * Splits visible display text into whitespace-preserving tokens with sequential word indices.
 */
export function splitDisplayTokens(text: string): DisplayToken[] {
  if (!text) return [];
  const rawParts = text.split(/(\s+)/);
  let nextWordIdx = 0;
  const result: DisplayToken[] = [];
  for (const part of rawParts) {
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      result.push({ text: part, isWhitespace: true, wordIndex: -1 });
    } else {
      result.push({ text: part, isWhitespace: false, wordIndex: nextWordIdx++ });
    }
  }
  return result;
}

/**
 * Expands medical symbols, units, and dense shorthand into natural spoken words per language
 * without losing punctuation rhythm.
 */
export function expandWordForSpeech(word: string, lang: string): string {
  const baseLang = (lang || 'en').trim().toLowerCase().split('-')[0];
  let clean = word.trim();
  if (!clean) return '';

  // Pure bullet/divider glyph -> slight pause
  if (/^[•—–·|/\\-]+$/.test(clean)) return '';

  // Leading section labels 01..09 -> 1..9 so speech says "1" cleanly
  if (/^0[1-9]$/.test(clean)) return clean.slice(1);

  // Percentage like 78% or ३५%
  const pctMatch = clean.match(/^([<>~]?)([\d.,०-९০-৯]+)%([.,;:!?।]*)$/);
  if (pctMatch) {
    const prefix = pctMatch[1] === '<' ? (baseLang === 'en' ? 'under ' : '') : pctMatch[1] === '>' ? (baseLang === 'en' ? 'over ' : '') : '';
    const pctWord = PERCENT_WORD[baseLang] || PERCENT_WORD.en;
    return `${prefix}${pctMatch[2]} ${pctWord}${pctMatch[3]}`;
  }

  // Exact clinical units & abbreviations
  const trailingPunctMatch = clean.match(/^(.+?)([.,;:!?।)]*)$/);
  const stem = trailingPunctMatch ? trailingPunctMatch[1] : clean;
  const punct = trailingPunctMatch ? trailingPunctMatch[2] : '';

  const lowerStem = stem.toLowerCase();
  if (lowerStem === 'mmhg') {
    return `${MMHG_WORD[baseLang] || MMHG_WORD.en}${punct}`;
  }
  if (lowerStem === 'mg/day') {
    return `${baseLang === 'en' ? 'milligrams per day' : 'मिलीग्राम प्रति दिन'}${punct}`;
  }
  if (lowerStem === 'mg/dl') {
    return `milligrams per deciliter${punct}`;
  }
  if (lowerStem === 'mcg') {
    return `micrograms${punct}`;
  }
  if (lowerStem === 'hba1c') {
    return `H B A 1 C${punct}`;
  }
  if (lowerStem === 'yrs' || lowerStem === 'yrs)') {
    return `years${punct}`;
  }
  if (lowerStem === 'vs') {
    return `versus${punct}`;
  }
  if (lowerStem === 'gi') {
    return `gastrointestinal${punct}`;
  }
  if (lowerStem === 'igg') {
    return `immunoglobulin G${punct}`;
  }
  if (stem === 'DASH' || stem === '(DASH)') {
    return `${stem.startsWith('(') ? 'dash' : 'dash'}${punct}`;
  }

  // Blood pressure ratio or comparators like <130/80 or (>80
  if (baseLang === 'en') {
    clean = clean
      .replace(/^\(?<(\d+)\/(\d+)([.,;:!?)]*)$/, 'under $1 over $2$3')
      .replace(/^(\d+)\/(\d+)([.,;:!?)]*)$/, '$1 over $2$3')
      .replace(/^\(?<=(\d+)/, 'less than or equal to $1')
      .replace(/^\(?<(\d+)/, 'under $1')
      .replace(/^\(?>(\d+)/, 'over $1');
  } else if (baseLang === 'hi') {
    clean = clean
      .replace(/^\(?<(\d+)\/(\d+)([.,;:!?।)]*)$/, '$1 बटा $2 से कम$3')
      .replace(/^(\d+)\/(\d+)([.,;:!?।)]*)$/, '$1 बटा $2$3');
  } else if (baseLang === 'mr') {
    clean = clean
      .replace(/^\(?<(\d+)\/(\d+)([.,;:!?।)]*)$/, '$1 वर $2 पेक्षा कमी$3')
      .replace(/^(\d+)\/(\d+)([.,;:!?।)]*)$/, '$1 वर $2$3');
  } else if (baseLang === 'bn') {
    clean = clean
      .replace(/^\(?<([\d০-৯]+)\/([\d০-৯]+)([.,;:!?।)]*)$/, '$1 বাই $2 এর নিচে$3')
      .replace(/^([\d০-৯]+)\/([\d০-৯]+)([.,;:!?।)]*)$/, '$1 বাই $2$3');
  }

  // Remove wrapping quotes/brackets that occasionally stall local SAPI voices while keeping core word
  return clean.replace(/[()[\]"]/g, '');
}

/**
 * Detects whether a spoken chunk is purely Latin/English vs native regional script so an
 * English passage inside a regional view switches cleanly to a crisp English voice.
 */
export function detectChunkScriptLanguage(text: string, preferredLang: string): string {
  const basePref = (preferredLang || 'en').trim().toLowerCase().split('-')[0];
  if (basePref === 'en' || ['es', 'fr', 'de', 'pt', 'it'].includes(basePref)) {
    return preferredLang;
  }

  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const hasBengali = /[\u0980-\u09FF]/.test(text);
  const hasGurmukhi = /[\u0A00-\u0A7F]/.test(text);
  const hasGujarati = /[\u0A80-\u0AFF]/.test(text);
  const hasOdia = /[\u0B00-\u0B7F]/.test(text);
  const hasTamil = /[\u0B80-\u0BFF]/.test(text);
  const hasTelugu = /[\u0C00-\u0C7F]/.test(text);
  const hasKannada = /[\u0C80-\u0CFF]/.test(text);
  const hasMalayalam = /[\u0D00-\u0D7F]/.test(text);
  const hasArabic = /[\u0600-\u06FF]/.test(text);
  const hasCjkOrJp = /[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(text);

  if (
    hasDevanagari || hasBengali || hasGurmukhi || hasGujarati ||
    hasOdia || hasTamil || hasTelugu || hasKannada || hasMalayalam ||
    hasArabic || hasCjkOrJp
  ) {
    return preferredLang;
  }

  if (/[A-Za-z]/.test(text)) {
    return 'en';
  }
  return preferredLang;
}

/**
 * Builds browser-safe sequential chunks (~18-24 words max) where every spoken word maps
 * directly back to its exact displayed word index for real-time word-by-word highlighting.
 */
export function buildWordAlignedChunks(
  displayText: string,
  lang: string,
  maxChunkWords: number = 18
): SpokenChunk[] {
  const tokens = splitDisplayTokens(displayText).filter((t) => !t.isWhitespace);
  if (tokens.length === 0) return [];

  const chunks: SpokenChunk[] = [];
  let currentWords: Array<{ wordIndex: number; displayText: string; spokenText: string }> = [];

  const flushChunk = () => {
    if (currentWords.length === 0) return;
    let cursor = 0;
    const parts: string[] = [];
    const wordMappings: SpokenWordMapping[] = [];

    for (const item of currentWords) {
      const spoken = item.spokenText;
      if (!spoken) continue;
      if (parts.length > 0) cursor += 1; // single separating space
      const start = cursor;
      parts.push(spoken);
      cursor += spoken.length;
      wordMappings.push({
        displayWordIndex: item.wordIndex,
        spokenStart: start,
        spokenEnd: cursor,
        displayText: item.displayText,
      });
    }

    const joined = parts.join(' ').trim();
    if (joined) {
      chunks.push({
        spokenText: joined,
        wordMappings,
        scriptLang: detectChunkScriptLanguage(joined, lang),
      });
    }
    currentWords = [];
  };

  for (const tok of tokens) {
    const spokenWord = expandWordForSpeech(tok.text, lang);
    currentWords.push({
      wordIndex: tok.wordIndex,
      displayText: tok.text,
      spokenText: spokenWord,
    });

    const endsSentence = /[.?!।:]$/.test(tok.text);
    const endsClause = /[,;]$/.test(tok.text) && currentWords.length >= Math.floor(maxChunkWords * 0.65);

    if (endsSentence || endsClause || currentWords.length >= maxChunkWords) {
      flushChunk();
    }
  }
  flushChunk();

  return chunks;
}

/**
 * Adapts a SpokenChunk when a Bengali passage is spoken by a non-Bengali fallback voice
 * (e.g. Hindi/Marathi Devanagari) while preserving exact 1-to-1 wordMappings alignment.
 */
export function adaptChunkForVoice(chunk: SpokenChunk, voiceLang?: string): SpokenChunk {
  const normVoice = (voiceLang || '').toLowerCase().replace(/_/g, '-');
  const isBengaliChunk = (chunk.scriptLang || '').toLowerCase().startsWith('bn');
  if (!isBengaliChunk || !normVoice || normVoice.startsWith('bn')) {
    return chunk;
  }
  if (!normVoice.startsWith('hi') && !normVoice.startsWith('mr')) {
    return chunk;
  }

  let cursor = 0;
  const parts: string[] = [];
  const wordMappings: SpokenWordMapping[] = [];

  for (const m of chunk.wordMappings) {
    const rawWord = chunk.spokenText.slice(m.spokenStart, m.spokenEnd);
    const adapted = transliterateBengaliForFallbackVoice(rawWord, normVoice).trim() || rawWord;
    if (parts.length > 0) cursor += 1;
    const start = cursor;
    parts.push(adapted);
    cursor += adapted.length;
    wordMappings.push({
      displayWordIndex: m.displayWordIndex,
      spokenStart: start,
      spokenEnd: cursor,
      displayText: m.displayText,
    });
  }

  const joined = parts.join(' ').trim();
  return joined
    ? { spokenText: joined, wordMappings, scriptLang: chunk.scriptLang }
    : chunk;
}

/**
 * Slices a SpokenChunk so narration begins cleanly from `startWordIndex` onward
 * while preserving original displayWordIndex coordinates for highlighting.
 */
export function sliceChunkFromWordIndex(chunk: SpokenChunk, startWordIndex: number): SpokenChunk {
  const startIdx = chunk.wordMappings.findIndex((m) => m.displayWordIndex >= startWordIndex);
  if (startIdx <= 0) return chunk;

  let cursor = 0;
  const parts: string[] = [];
  const wordMappings: SpokenWordMapping[] = [];

  for (let i = startIdx; i < chunk.wordMappings.length; i++) {
    const m = chunk.wordMappings[i];
    const wordText = chunk.spokenText.slice(m.spokenStart, m.spokenEnd);
    if (!wordText) continue;
    if (parts.length > 0) cursor += 1;
    const start = cursor;
    parts.push(wordText);
    cursor += wordText.length;
    wordMappings.push({
      displayWordIndex: m.displayWordIndex,
      spokenStart: start,
      spokenEnd: cursor,
      displayText: m.displayText,
    });
  }

  const joined = parts.join(' ').trim();
  return joined
    ? { spokenText: joined, wordMappings, scriptLang: chunk.scriptLang }
    : chunk;
}

/**
 * Estimates realistic spoken duration (ms) for a single word mapping, accounting for
 * expanded spoken words (e.g. mmHg -> millimeters of mercury), multi-digit numbers, and punctuation pauses.
 */
export function estimateWordDurationMs(
  spokenWord: string,
  displayWord: string,
  effectiveRate: number,
  readingMode: 'word' | 'natural'
): number {
  const safeRate = Math.max(0.6, effectiveRate || 1);
  const text = (spokenWord || displayWord || '').trim();
  const digitMatches = text.match(/[\d०-९০-৯]/g);
  const digitCount = digitMatches ? digitMatches.length : 0;
  const nonDigitCount = Math.max(0, text.length - digitCount);
  const effectiveCharUnits = nonDigitCount + digitCount * 3.5;

  const baseMs = readingMode === 'word' ? 85 : 65;
  const msPerChar = 56 / safeRate;
  let totalMs = baseMs + effectiveCharUnits * msPerChar;

  const trimmedDisplay = (displayWord || '').trim();
  if (/[,;—–]$/.test(trimmedDisplay)) {
    totalMs += 135 / safeRate;
  } else if (/[.?!।:]$/.test(trimmedDisplay)) {
    totalMs += 210 / safeRate;
  }

  return Math.max(160, Math.round(totalMs));
}

/**
 * Resolves which displayed word index corresponds to a Web Speech `charIndex` inside a SpokenChunk.
 */
export function resolveWordIndexAtCharOffset(chunk: SpokenChunk, charIndex: number): number | null {
  if (!chunk || chunk.wordMappings.length === 0) return null;
  for (const m of chunk.wordMappings) {
    if (charIndex >= m.spokenStart && charIndex <= m.spokenEnd) {
      return m.displayWordIndex;
    }
  }
  // Find nearest prior mapping if boundary lands on space
  let best = chunk.wordMappings[0].displayWordIndex;
  for (const m of chunk.wordMappings) {
    if (m.spokenStart <= charIndex) {
      best = m.displayWordIndex;
    } else {
      break;
    }
  }
  return best;
}

"""
OmniVoice TTS Service - Multilingual Zero-Shot Text-to-Speech

Features:
- Singleton Model Manager for efficient model reuse.
- Integration with k2-fsa/OmniVoice (0.6B params, 600+ languages).
- Supports English, Hindi, Marathi, Bengali and 500+ other languages.
- Voice cloning mode using reference audio.
- In-memory audio caching for repeated requests.
"""

import io
import os
import base64
import logging
import time
import numpy as np
from typing import Optional, Dict, Any, Tuple
from pathlib import Path
from threading import Lock
import hashlib

# Configure logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("omnivoice_tts")

# Reference audio for voice cloning
REFERENCE_GENDER_MAP = {
    "female": None,
    "male": None,
}

SUPPORTED_LANGUAGES = [
    "en", "hi", "mr", "bn", "te", "ta", "gu", "kn",
    "ml", "pa", "or", "as", "ur", "sa", "ne", "si", "fa", "ar"
]

class OmniVoiceManager:
    _instance: Optional["OmniVoiceManager"] = None
    _instance_lock = Lock()

    def __init__(self):
        self.model = None
        self.device = "cpu"
        self.is_loaded = False
        self.load_error: Optional[str] = None
        self.sampling_rate = 24000
        self._init_device()
        self._load_model_on_init()
        
        # Audio cache: (text_hash, language, gender) -> (base64_audio, engine)
        self._audio_cache: Dict[str, Tuple[str, str]] = {}

    @classmethod
    def get_instance(cls) -> "OmniVoiceManager":
        """Thread-safe singleton access."""
        with cls._instance_lock:
            if cls._instance is None:
                cls._instance = OmniVoiceManager()
            return cls._instance

    def _init_device(self):
        """Initialize device (CPU or CUDA)."""
        try:
            import torch
            if torch.cuda.is_available():
                self.device = "cuda"
                logger.info(f"OmniVoice using CUDA device: {torch.cuda.get_device_name(0)}")
            else:
                self.device = "cpu"
                logger.info("OmniVoice using CPU (no CUDA available)")
        except ImportError:
            self.device = "cpu"
            logger.info("OmniVoice using CPU (torch not installed)")
        
        self.is_loaded = False

    def _load_model_on_init(self):
        """Load model on initialization (called from __init__)."""
        logger.info("Loading OmniVoice model...")
        self.load_model()

    def load_model(self) -> bool:
        """Loads OmniVoice model from Hugging Face."""
        if self.is_loaded:
            return True

        try:
            from omnivoice import OmniVoice
            import torch

            logger.info(f"Loading k2-fsa/OmniVoice onto {self.device}...")
            start_time = time.time()
            
            self.model = OmniVoice.from_pretrained(
                "k2-fsa/OmniVoice",
                device_map=self.device,
                dtype=torch.float16 if self.device == "cuda" else torch.float32
            )
            
            load_time = time.time() - start_time
            self.sampling_rate = 24000  # OmniVoice always uses 24kHz
            self.is_loaded = True
            self.load_error = None
            logger.info(f"Successfully loaded OmniVoice in {load_time:.2f}s at {self.sampling_rate} Hz")
            return True
        except Exception as e:
            self.load_error = f"Failed to load OmniVoice: {str(e)}"
            logger.error(self.load_error)
            return False

    def _generate_cache_key(self, text: str, language: str, gender: str) -> str:
        """Generate cache key for audio generation."""
        key_data = f"{text}|{language}|{gender}"
        return hashlib.md5(key_data.encode()).hexdigest()

    def synthesize(
        self,
        text: str,
        language: str = "en",
        speed: float = 1.0,
        reference_gender: str = "female"
    ) -> Dict[str, Any]:
        """
        Synthesizes speech from text using OmniVoice.
        Returns base64 encoded WAV audio.
        """
        if not self.is_loaded:
            loaded = self.load_model()
            if not loaded:
                raise RuntimeError(self.load_error or "Model not loaded")

        # Check cache first
        cache_key = self._generate_cache_key(text, language, reference_gender)
        if cache_key in self._audio_cache:
            logger.info(f"Cache hit for {language}: {text[:50]}...")
            return {
                "audioBase64": self._audio_cache[cache_key][0],
                "format": "audio/wav",
                "engine": "omnivoice",
                "sampling_rate": self.sampling_rate,
                "language": language,
                "speed": speed,
                "cached": True
            }

        try:
            import torch
            import soundfile as sf

            # Reference audio path (validate real RIFF/WAVE binary so placeholder text files never crash inference)
            ref_dir = Path(__file__).parent / "voices"
            ref_wav = ref_dir / f"{reference_gender}_ref.wav"
            valid_ref_wav = False
            if ref_wav.exists():
                try:
                    with open(ref_wav, "rb") as rf:
                        header = rf.read(12)
                    valid_ref_wav = len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WAVE"
                except OSError:
                    valid_ref_wav = False

            if not valid_ref_wav:
                logger.info(f"No valid WAV reference audio found for {reference_gender}, using auto voice mode")
                ref_wav = None

            # Generate audio
            start_time = time.time()
            
            if ref_wav is not None:
                # Voice cloning mode
                kwargs = {"text": text, "ref_audio": str(ref_wav)}
                
                with torch.no_grad():
                    audio_array = self.model.generate(**kwargs)
            else:
                # Auto voice mode (no reference)
                with torch.no_grad():
                    audio_array = self.model.generate(text=text)

            generate_time = time.time() - start_time
            
            # Convert to WAV bytes
            if hasattr(audio_array, "cpu"):
                audio_array = audio_array.cpu().numpy()

            # Ensure proper shape
            if isinstance(audio_array, list):
                audio_array = audio_array[0]
            if isinstance(audio_array, dict) and "waveform" in audio_array:
                audio_array = audio_array["waveform"]
            if hasattr(audio_array, "numpy"):
                audio_array = audio_array.numpy()
            if isinstance(audio_array, np.ndarray) and audio_array.ndim > 1:
                audio_array = audio_array.squeeze()

            buf = io.BytesIO()
            sf.write(buf, audio_array, self.sampling_rate, format="WAV")
            audio_bytes = buf.getvalue()
            b64_audio = base64.b64encode(audio_bytes).decode("utf-8")

            # Cache the result
            self._audio_cache[cache_key] = (b64_audio, "omnivoice")

            return {
                "audioBase64": b64_audio,
                "format": "audio/wav",
                "engine": "omnivoice",
                "sampling_rate": self.sampling_rate,
                "language": language,
                "speed": speed,
                "cached": False,
                "generation_time_ms": int(generate_time * 1000)
            }
        except Exception as e:
            logger.error(f"Error during OmniVoice synthesis: {str(e)}")
            raise e

    def clear_cache(self):
        """Clear the audio generation cache."""
        self._audio_cache.clear()
        logger.info("Audio cache cleared")

    def get_cache_stats(self) -> Dict[str, int]:
        """Get cache statistics."""
        return {"size": len(self._audio_cache)}
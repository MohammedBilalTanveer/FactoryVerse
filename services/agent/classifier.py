"""Deterministic multilingual text rules (no LLM).

Used by the offline orchestrator and the gateway's OFFLINE_TEXT intent router.
Covers English plus romanised (transliterated) Kannada and Hindi as typed or
spoken in Indian factories. These are keyword rules, not language models: they
are designed for the demo phrases and degrade to OTHER / NOT_FOUND / clarification
rather than guessing.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

FAULT_CATEGORIES = [
    "VIBRATION",
    "OVERHEATING",
    "NOISE",
    "PRESSURE",
    "STOPPAGE",
    "LEAK",
    "ELECTRICAL",
    "QUALITY_DEFECT",
    "OTHER",
]

# Phrases are matched on normalised text with word boundaries. Multi-word phrases allowed.
FAULT_KEYWORDS: dict[str, list[str]] = {
    "LEAK": [
        "leak", "leaks", "leaking", "leakage", "dripping", "drip", "oil on the floor", "oil on floor",
        "sorike", "soruttide", "sorutide", "soruthide", "sorta ide", "leak ho raha", "leak ho rahi",
        "tapak", "tapak raha", "tapakna", "risaav", "rissav",
    ],
    "STOPPAGE": [
        "stopped", "stopping", "stuck", "jammed", "jam", "not running", "not starting", "wont start",
        "won't start", "halted", "tripped", "shut down", "shutdown", "not moving", "not working",
        "nintide", "nintu hogide", "nintuhogide", "nillutilla", "band aagide", "band agide",
        "kelsa maadtilla", "kelsa madtilla", "ruk gaya", "ruk gayi", "ruka hua", "ruk gai",
        "band ho gaya", "band ho gayi", "band hai", "chal nahi raha", "chal nahi rahi", "kaam nahi kar raha",
    ],
    "OVERHEATING": [
        "overheat", "overheating", "overheated", "too hot", "very hot", "hot", "heat", "heating",
        "temperature", "temp", "burning smell", "smoke", "smoking",
        "bisi", "bisiyagide", "bisi aagide", "tumba bisi", "kaavu", "kavu",
        "garam", "garmi", "bahut garam", "tapmaan", "tapman", "jal raha",
    ],
    "PRESSURE": [
        "pressure", "pressure drop", "low pressure", "high pressure", "psi", "fluctuation", "fluctuating",
        "daba", "dabav", "dabaav", "dabaw", "ottada", "otthada", "pressure kammi", "pressure kam",
    ],
    "VIBRATION": [
        "vibration", "vibrations", "vibrating", "vibrate", "vibrates", "shaking", "shakes", "shake",
        "wobble", "wobbling", "chatter", "chattering",
        "kampana", "kampisuttide", "kampisutta", "kampistide", "alugaaduttide", "alugadutide",
        "hilta", "hil raha", "hil rahi", "hilna", "hil rahaa", "kaanp", "kaanp raha", "kampan", "thartharahat",
    ],
    "NOISE": [
        "noise", "noisy", "sound", "sounds", "grinding", "squeal", "squealing", "squeaking", "knocking",
        "rattling", "rattle", "humming", "whining", "loud", "banging", "clicking",
        "shabda", "sabda", "shabda barta", "shabda bartide", "sound barta",
        "awaaz", "aawaz", "avaaz", "awaz", "shor", "khadkhad", "khat khat",
    ],
    "ELECTRICAL": [
        "electrical", "electric", "spark", "sparks", "sparking", "short circuit", "shock", "power failure",
        "no power", "breaker", "fuse", "current", "karent", "bijli", "current illa", "current nahi",
    ],
    "QUALITY_DEFECT": [
        "defect", "defects", "defective", "out of tolerance", "tolerance", "dimension", "dimensions",
        "rejects", "rejected parts", "bad parts", "quality", "burr", "burrs", "surface finish", "finish",
        "measurement", "galat naap", "naap galat",
    ],
}

# Tie-break order when two categories match equally often.
_CATEGORY_PRIORITY = [
    "LEAK", "STOPPAGE", "OVERHEATING", "PRESSURE", "VIBRATION", "NOISE", "ELECTRICAL", "QUALITY_DEFECT",
]

KANNADA_MARKERS = {
    "alli", "ide", "jaasti", "jasti", "tumba", "barta", "bartide", "barthide", "aagide", "agide", "hogide",
    "nintide", "sorike", "bisi", "kampana", "maadi", "madi", "houdu", "haudu", "illa", "beda", "sari",
    "ellide", "hogu", "thorisu", "torisu", "alla", "kelsa", "swalpa",
}
HINDI_MARKERS = {
    "hai", "mein", "raha", "rahi", "gaya", "gayi", "nahi", "nahin", "garam", "awaaz", "aawaz", "haan",
    "haanji", "bahut", "zyada", "jyada", "kya", "karo", "dikhao", "chalo", "le", "ki", "ka", "ke", "se", "mujhe",
    "theek", "thik", "hil", "shor", "kaam",
}

_STOPWORDS = {
    # English
    "the", "is", "are", "was", "were", "be", "been", "there", "this", "that", "it", "its", "it's", "in", "on",
    "at", "of", "my", "our", "machine", "machines", "has", "have", "having", "had", "very", "too", "much", "lot",
    "lots", "some", "strange", "weird", "from", "with", "getting", "making", "coming", "i", "we", "think",
    "please", "hey", "hello", "hi", "near", "issue", "issues", "problem", "problems", "fault", "faults",
    "report", "reporting", "wait", "not", "meant", "mean", "sorry", "no", "actually", "take", "me", "to", "go",
    "show", "status", "what", "whats", "what's", "high", "low", "excessive", "abnormal", "unusual", "and",
    "again", "also", "extra", "started", "starting", "seems", "seem", "looks", "like", "an", "for", "about",
    "rising", "increasing", "big", "small", "now", "today", "just", "really", "so", "where", "navigate",
    "find", "open", "can", "you", "could", "would", "check", "tell", "of", "do", "does", "did", "unit",
    "but", "rather", "instead", "i'm", "im", "said", "one", "s",
    # Kannada (romanised)
    "alli", "ide", "jaasti", "jasti", "tumba", "barta", "bartide", "barthide", "aagide", "agide", "hogide",
    "ge", "ige", "ellide", "hogu", "thorisu", "torisu", "alla", "swalpa", "inda", "na", "nanna", "nodi",
    # Hindi (romanised)
    "hai", "mein", "me", "raha", "rahi", "ho", "bahut", "zyada", "jyada", "ka", "ki", "ke", "se", "mujhe",
    "par", "pe", "le", "chalo", "dikhao", "kya", "kahan", "batao", "wala", "wali", "nahi", "nahin", "ko",
    "kam", "kammi", "gaya", "gayi",
}

AFFIRMATIVE = [
    "yes", "yeah", "yep", "yup", "confirm", "confirmed", "submit", "submit it", "go ahead", "do it", "proceed",
    "ok submit", "okay submit", "correct", "that's right", "thats right", "sure",
    "haan", "haa", "haanji", "han ji", "ji haan", "theek hai", "thik hai", "kar do", "kardo",
    "houdu", "haudu", "sari", "maadi", "madi", "hogli", "aagli", "agli",
    "हां", "हाँ", "हा", "जी हां", "जी हाँ", "ठीक है", "कर दो", "सबमिट", "सबमिट करो", "कन्फर्म", "यस", "ओके",
    "ಹೌದು", "ಸರಿ", "ಆಯ್ತು", "ಮಾಡಿ", "ಸಬ್ಮಿಟ್", "ಕನ್ಫರ್ಮ್",
]
NEGATIVE = [
    "no", "nope", "cancel", "cancel it", "don't", "dont", "do not", "stop", "abort", "never mind", "nevermind",
    "nahi", "nahin", "mat karo", "rehne do", "cancel karo",
    "illa", "beda", "bedi", "cancel maadi", "beda bidi",
    "नहीं", "नही", "मत करो", "कैंसिल", "रद्द करो", "ಇಲ್ಲ", "ಬೇಡ", "ಕ್ಯಾನ್ಸಲ್",
]
CORRECTION_MARKERS = [
    "i meant", "i mean", "meant", "not the", "wait", "actually", "instead", "sorry", "wrong machine",
    "galti", "galat", "alla", "rather",
]

NAV_PATTERNS = [
    r"\btake me to\b", r"\bgo to\b", r"\bnavigate to\b", r"\bshow me\b", r"\bwhere is\b", r"\bwhere's\b",
    r"\bbring me to\b", r"\bguide me to\b", r"\bfly to\b",
    r"\bge hogu\b", r"\bge karkondu hogu\b", r"\bellide\b", r"\bthorisu\b", r"\btorisu\b",
    r"\bki taraf\b", r"\ble chalo\b", r"\bdikhao\b", r"\bkahan hai\b",
]
STATUS_PATTERNS = [
    r"\bstatus\b", r"\bwhat happened to\b", r"\bis it approved\b", r"\bapproved yet\b", r"\bwo-\d", r"\bmr-\d",
    r"\bsthiti\b", r"\bkya hua\b",
]


def normalise(text: str) -> str:
    t = text.lower()
    t = re.sub(r"[—–]", " , ", t)  # em/en dash → separator
    t = re.sub(r"[_]", " ", t)
    t = t.replace("।", " ").replace("॥", " ")
    t = re.sub(r"[^\w\s,'\u0900-\u097F\u0C80-\u0CFF-]", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def _contains_phrase(text: str, phrase: str) -> bool:
    return re.search(r"(?<![\w\u0900-\u097F\u0C80-\u0CFF-])" + re.escape(phrase) + r"(?![\w\u0900-\u097F\u0C80-\u0CFF-])", text) is not None


@dataclass
class FaultClassification:
    category: str
    matched: list[str]
    scores: dict[str, int]


def classify_fault(text: str) -> FaultClassification:
    t = normalise(text)
    scores: dict[str, int] = {}
    matched: list[str] = []
    for cat, phrases in FAULT_KEYWORDS.items():
        n = 0
        for p in phrases:
            if _contains_phrase(t, p):
                n += 1
                matched.append(p)
        if n:
            scores[cat] = n
    if not scores:
        return FaultClassification("OTHER", [], {})
    best = max(scores.values())
    for cat in _CATEGORY_PRIORITY:
        if scores.get(cat) == best:
            return FaultClassification(cat, matched, scores)
    return FaultClassification("OTHER", matched, scores)  # pragma: no cover


def detect_language(text: str) -> str:
    """Best-effort tag for romanised input: kn-IN, hi-IN or en-IN."""
    words = set(re.findall(r"[a-z']+", text.lower()))
    kn = len(words & KANNADA_MARKERS)
    hi = len(words & HINDI_MARKERS)
    if kn == 0 and hi == 0:
        return "en-IN"
    return "kn-IN" if kn >= hi else "hi-IN"


def _all_fault_phrases() -> list[str]:
    phrases = [p for ps in FAULT_KEYWORDS.values() for p in ps]
    return sorted(phrases, key=len, reverse=True)


_FAULT_PHRASES = _all_fault_phrases()


def extract_asset_phrase(text: str) -> str:
    """Strip fault words, fillers and stopwords; what remains is the machine phrase.

    "CNC Milling Centre A alli vibration jaasti ide" → "cnc milling centre a".
    """
    t = normalise(text).replace(",", " ")
    for p in _FAULT_PHRASES:
        t = re.sub(r"(?<![\w-])" + re.escape(p) + r"(?![\w-])", " ", t)
    tokens = [tok.strip("'-") for tok in t.split()]
    tokens = [tok for tok in tokens if tok and tok not in _STOPWORDS]
    # "a" is kept only as a trailing designator ("centre a", "cnc a").
    out = [tok for i, tok in enumerate(tokens) if tok != "a" or (i == len(tokens) - 1 and i > 0)]
    return " ".join(out).strip()


def _has_any(text: str, phrases: list[str]) -> bool:
    return any(_contains_phrase(text, p) for p in phrases)


def is_affirmative(text: str) -> bool:
    t = normalise(text)
    return _has_any(t, AFFIRMATIVE) and not _has_any(t, NEGATIVE)


def is_negative(text: str) -> bool:
    return _has_any(normalise(text), NEGATIVE)


def correction_target(text: str) -> Optional[str]:
    """If the utterance is a correction, return the phrase naming the corrected machine.

    Handles "wait, not CNC A — I meant the hydraulic press", "not the CNC, the press",
    "CNC alla, hydraulic press", "CNC nahi, hydraulic press", "actually it's the compressor".
    """
    t = normalise(text)
    if not _has_any(t, CORRECTION_MARKERS) and not re.search(r"\bnot\b", t) and not re.search(r"\bnahi\b", t):
        return None
    tail: Optional[str] = None
    m = re.search(r"\b(?:i meant|i mean|meant|actually|instead|rather|i said)\b(?:\s+it'?s)?\s+(.+)$", t)
    if m:
        tail = m.group(1)
    if tail is None:
        m = re.search(r"\bnot\s+[^,;]+[,;]\s*(?:but\s+)?(.+)$", t)
        if m:
            tail = m.group(1)
    if tail is None:
        m = re.search(r"^(.+?)\s+(?:alla|nahi|nahin)\b[\s,;]*(.+)$", t)
        if m:
            tail = m.group(2)
    if tail is None:
        return None
    phrase = extract_asset_phrase(tail)
    return phrase or None


def navigation_target(text: str) -> Optional[str]:
    t = normalise(text)
    if not any(re.search(p, t) for p in NAV_PATTERNS):
        return None
    phrase = extract_asset_phrase(re.sub("|".join(NAV_PATTERNS), " ", t))
    return phrase or None


def is_status_query(text: str) -> bool:
    t = normalise(text)
    return any(re.search(p, t) for p in STATUS_PATTERNS)

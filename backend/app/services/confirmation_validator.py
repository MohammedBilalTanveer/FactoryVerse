"""Deterministic multilingual confirmation classifier (API_CONTRACTS §2 rule 3).

AFFIRMATIVE only when the utterance contains an affirmative phrase, no negative phrase, no hedge and no
question. Covers English plus common Kannada and Hindi transliterations. Anything uncertain is AMBIGUOUS:
the safe default, because only AFFIRMATIVE changes state.
"""
from __future__ import annotations

import re
from typing import Literal

Classification = Literal["AFFIRMATIVE", "NEGATIVE", "AMBIGUOUS"]

AFFIRMATIVE_PHRASES = [
    # English
    "yes", "yeah", "yep", "yup", "ya", "ok", "okay", "sure", "confirm", "confirmed", "i confirm", "submit",
    "submit it", "go ahead", "proceed", "do it", "correct", "right", "that is right", "thats right", "affirmative",
    "please submit", "please confirm", "create it", "raise it", "send it", "approve it",
    # Hindi (transliterated)
    "haan", "haa", "han", "haanji", "haan ji", "ha ji", "ji haan", "ji", "theek hai", "thik hai", "theek", "thik",
    "sahi hai", "sahi", "kar do", "karo", "kardo", "bhej do", "bhejo", "chalega", "zaroor", "jaroor",
    # Kannada (transliterated)
    "houdu", "howdu", "haudu", "hoon", "hu", "sari", "saari", "sariyaagide", "maadi", "madi", "maadu",
    "aagli", "agli", "aaythu", "aytu", "kalisi", "submit maadi", "confirm maadi",
    # Hindi (Devanagari; speech transcripts usually arrive in this script). Not yet reviewed by a native speaker.
    "हां", "हाँ", "हा", "हाँ जी", "हां जी", "जी हां", "जी हाँ", "जी", "ठीक है", "सही है", "सही", "कर दो", "करो", "कीजिए",
    "कर दीजिए", "भेज दो", "सबमिट", "सबमिट करो", "सबमिट कीजिए", "सबमिट कर दो", "कन्फर्म", "कन्फ़र्म", "कन्फर्म करो",
    "कन्फर्म कीजिए", "यस", "ओके", "ओके सबमिट", "जरूर", "ज़रूर",
    # Kannada (script). Not yet reviewed by a native speaker.
    "ಹೌದು", "ಸರಿ", "ಸರಿ ಇದೆ", "ಆಯ್ತು", "ಆಗಲಿ", "ಮಾಡಿ", "ಮಾಡು", "ಸಬ್ಮಿಟ್", "ಸಬ್ಮಿಟ್ ಮಾಡಿ", "ಕನ್ಫರ್ಮ್", "ಕನ್ಫರ್ಮ್ ಮಾಡಿ", "ಯೆಸ್", "ಓಕೆ", "ಕಳುಹಿಸಿ",
]
NEGATIVE_PHRASES = [
    # English
    "no", "nope", "nah", "not", "dont", "do not", "don't", "never", "cancel", "cancel it", "stop", "abort",
    "reject", "negative", "do not submit", "dont submit", "don't submit",
    # Hindi
    "nahi", "nahin", "na", "mat", "mat karo", "mat bhejo", "rehne do", "ruko mat", "band karo", "cancel karo",
    # Kannada
    "illa", "beda", "bedaa", "beda beda", "maadbeda", "madbeda", "beku illa", "cancel maadi", "nillisi",
    # Hindi / Kannada (script)
    "नहीं", "नही", "ना", "मत", "मत करो", "मत भेजो", "कैंसिल", "कैंसल", "कैंसिल करो", "रद्द करो", "बंद करो",
    "ಇಲ್ಲ", "ಬೇಡ", "ಮಾಡಬೇಡ", "ಕ್ಯಾನ್ಸಲ್", "ನಿಲ್ಲಿಸಿ",
]
HEDGE_PHRASES = [
    # English hedges, corrections and deferrals
    "maybe", "perhaps", "probably", "possibly", "might", "not sure", "unsure", "i think", "i guess", "later",
    "wait", "hold on", "hang on", "let me", "hmm", "umm", "um", "uh", "but", "except", "instead", "actually",
    "change", "wrong", "meant", "which", "what", "why", "how", "should", "could", "would", "if",
    # Hindi
    "shayad", "pata nahi", "pata nahin", "baad mein", "ruko", "ek minute", "kya", "kyun", "lekin", "par",
    # Kannada
    "gottilla", "gotilla", "amele", "aamele", "swalpa iri", "yaake", "enu", "aadre", "beda ansutte",
    # Hindi / Kannada (script)
    "शायद", "पता नहीं", "बाद में", "रुको", "एक मिनट", "क्या", "क्यों", "लेकिन", "ಗೊತ್ತಿಲ್ಲ", "ಆಮೇಲೆ", "ಯಾಕೆ", "ಏನು", "ಆದರೆ",
]


WORD = r"\w\u0900-\u097F\u0C80-\u0CFF"  # \w misses Devanagari/Kannada vowel signs, so list the blocks explicitly


def _norm(text: str) -> str:
    t = text.lower().replace("’", "'").replace("`", "'").replace("।", " ").replace("॥", " ")
    t = re.sub(r"[^" + WORD + r"\s'?]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def _find(phrases: list[str], text: str) -> list[tuple[int, int, str]]:
    hits = []
    for p in sorted(phrases, key=len, reverse=True):
        for m in re.finditer(rf"(?<![{WORD}']){re.escape(p)}(?![{WORD}'])", text):
            hits.append((m.start(), m.end(), p))
    return hits


def _consume(text: str, hits: list[tuple[int, int, str]]) -> tuple[str, list[str]]:
    """Mark longest non-overlapping hits; return text with them blanked and the matched phrases."""
    taken: list[tuple[int, int]] = []
    matched: list[str] = []
    for s, e, p in sorted(hits, key=lambda h: (-(h[1] - h[0]), h[0])):
        if any(s < te and e > ts for ts, te in taken):
            continue
        taken.append((s, e))
        matched.append(p)
    chars = list(text)
    for s, e in taken:
        for i in range(s, e):
            chars[i] = " "
    return "".join(chars), matched


def classify(utterance: str | None) -> Classification:
    if utterance is None:
        return "AMBIGUOUS"
    t = _norm(utterance)
    if not t or "?" in t:
        return "AMBIGUOUS"
    t = t.replace("?", " ")
    # hedges are checked on the raw text first ("pata nahi" must not count as a plain negative)
    rest, hedges = _consume(t, _find(HEDGE_PHRASES, t))
    if hedges:
        return "AMBIGUOUS"
    # negation wins over the affirmative word it negates: "don't submit", "submit beda", "mat karo"
    neg_hits = _find(NEGATIVE_PHRASES, rest)
    aff_hits = _find(AFFIRMATIVE_PHRASES, rest)
    rest2, matched = _consume(rest, neg_hits + aff_hits)
    negs = [m for m in matched if m in NEGATIVE_PHRASES]
    affs = [m for m in matched if m in AFFIRMATIVE_PHRASES and m not in NEGATIVE_PHRASES]
    if negs and affs:
        if _negates(rest, negs, affs):
            return "NEGATIVE"
        return "AMBIGUOUS"
    if negs:
        return "NEGATIVE"
    if affs:
        # leftover content words (e.g. "yes the press one") make it uncertain
        leftovers = [w for w in rest2.split() if w not in {"it", "please", "the", "this", "that", "now", "ji",
                                                          "sir", "madam", "work", "order", "request", "go", "जी", "कृपया", "प्लीज", "इसे", "आप", "ಜೀ", "ದಯವಿಟ್ಟು"}]
        return "AFFIRMATIVE" if not leftovers else "AMBIGUOUS"
    return "AMBIGUOUS"


_PREFIX_NEGATORS = {"not", "dont", "don't", "do not", "never", "mat", "no", "मत", "नहीं", "नही"}
_SUFFIX_NEGATORS = {"beda", "bedaa", "illa", "nahi", "nahin", "mat", "maadbeda", "madbeda", "नहीं", "नही", "मत", "ಬೇಡ", "ಇಲ್ಲ"}


def _negates(text: str, negs: list[str], affs: list[str]) -> bool:
    """True when every affirmative word is directly negated (prefix or suffix negator)."""
    words = text.split()
    joined = " ".join(words)
    for a in affs:
        ok = False
        for n in _PREFIX_NEGATORS:
            if re.search(rf"(?<![{WORD}']){re.escape(n)} {re.escape(a)}(?![{WORD}'])", joined):
                ok = True
        for n in _SUFFIX_NEGATORS:
            if re.search(rf"(?<![{WORD}']){re.escape(a)} {re.escape(n)}(?![{WORD}'])", joined):
                ok = True
        if not ok:
            return False
    return True

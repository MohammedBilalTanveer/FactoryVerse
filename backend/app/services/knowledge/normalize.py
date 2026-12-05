"""Query normalisation for keyword retrieval (reviewed lexicon, not a translation model).

The retrieval index is English. A shop-floor query may be English, romanised Kannada/Hindi, native
Devanagari/Kannada script, or a loose paraphrase ("the head is shaking"). This module converts the query into
*concept groups*: each group is a set of alternative English index words for one thing the user said.
A chunk matches a group when it contains ANY alternative, so synonyms never dilute coverage.

Rules (all general; nothing is keyed to a particular test query):
  * Unicode NFKC, case-folding, removal of zero-width characters and Devanagari nukta (ज़ -> ज) so that the
    same word typed two ways maps to one key.
  * Tokenisation keeps combining marks (Python's ``\\w`` would split Indic words at vowel signs).
  * Native-script words are matched by *prefix* against the lexicon so inflected forms resolve
    (Kannada ಹೆಚ್ಚಾಗಿದೆ -> stem ಹೆಚ್ಚ). Prefixes need >= 3 code points to avoid accidental matches.
  * Function words in each language are dropped. Unknown native-script words are kept as *unmapped* groups:
    they cannot match the English index but they count against coverage, so a query that is mostly
    out-of-vocabulary cannot pass on one lucky word.
  * The original query is never modified; callers keep it for audit and for the embedding model, which is
    multilingual. Only the retrieval representation is normalised.

Extend the lexicon by adding entries to the dictionaries below and a test case to the golden set.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

_ZERO_WIDTH = dict.fromkeys(map(ord, "​‌‍⁠﻿"), None)
_NUKTA = "़"
_SPLIT = re.compile(r"[\s.,;:!?()\[\]{}\"'“”‘’|/\\।॥\-–—_]+")
_INDIC = re.compile(r"[ऀ-ॿಀ-೿]")

# English words that are retrieval noise (PostgreSQL's English stop list is applied separately in search.py).
EXTRA_STOP = {"alli", "ide", "hai", "hain", "mein", "ka", "ki", "ke", "ge", "nalli", "illi", "bahut", "problem",
              "issue", "please", "check", "tell", "show", "find", "sop", "procedure", "need", "help", "getting",
              "making", "seems", "showing", "having", "today", "now", "very", "really", "aur", "gaya", "gayi",
              "gaye", "hua", "hui", "huye", "raha", "rahi", "rahe", "ho", "hota", "hoti", "se", "ko", "par", "aa",
              "aagide", "aagi", "aagiddhe", "ide", "illa", "ondu", "mattu", "keeps", "going", "running", "like",
              "way", "thing", "things", "something", "machine", "kar", "kya", "kuch", "toh", "bhi", "yeh", "woh"}

# Function words and fillers in native script (matched as exact tokens or prefixes).
NATIVE_STOP = {
    "है", "हैं", "में", "का", "की", "के", "से", "को", "पर", "और", "गई", "गया", "गयी", "गए", "हो", "रहा", "रही", "रहे",
    "आज", "क्या", "कि", "यह", "वह", "बहुत", "थी", "था", "भी", "तो", "जा", "आ", "कर", "हुआ", "हुई", "कुछ", "बार",
    "ಇದೆ", "ಆಗಿದೆ", "ಆಗಿ", "ಮತ್ತು", "ಈ", "ಆ", "ಏನು", "ಇಂದು", "ಬರುತ್ತಿದೆ", "ಇಲ್ಲ", "ಒಂದು", "ಅದು", "ಇದು", "ಬಂದಿದೆ",
}

# word (or native prefix) -> alternative English index words. Empty list = drop the word.
# Romanised Kannada / Hindi
ROMANISED = {
    "jaasti": ["high"], "jasti": ["high"], "zyada": ["high"], "jyada": ["high"], "adhik": ["high"], "heccu": ["high"],
    "kampana": ["vibration"], "kampan": ["vibration"], "alugaata": ["vibration"], "thartharahat": ["vibration"],
    "shabda": ["noise"], "sadde": ["noise"], "awaaz": ["noise"], "aawaz": ["noise"], "avaaz": ["noise"],
    "awaz": ["noise"], "shor": ["noise"], "sound": ["noise"],
    "bisi": ["hot", "overheating", "temperature"], "garam": ["hot", "overheating", "temperature"],
    "garmi": ["hot", "overheating", "temperature"], "tapman": ["temperature"], "ushna": ["temperature"],
    "sorike": ["leak", "leaks", "weeping"], "tapakna": ["leak", "drip"], "risav": ["leak", "leaks", "weeping"],
    "nintide": ["stoppage", "stopped"], "ninthide": ["stoppage", "stopped"], "ruk": ["stoppage", "stopped"],
    "ruka": ["stoppage", "stopped"], "band": ["stoppage", "stopped"],
    "dabaav": ["pressure"], "dabav": ["pressure"], "otthada": ["pressure"], "ottada": ["pressure"],
    "tel": ["oil"], "ennai": ["oil"], "enne": ["oil"], "yenne": ["oil"],
    "upar": [], "neeche": [], "niche": [],
}
# Native script. Keys are matched as prefixes (>= 3 code points) or exact tokens.
NATIVE = {
    # symptoms (Devanagari)
    "कंपन": ["vibration"], "कम्पन": ["vibration"], "थरथराहट": ["vibration"], "झटके": ["vibration"],
    "आवाज": ["noise"], "शोर": ["noise"], "खड़खड़": ["noise"],
    "दबाव": ["pressure"], "प्रेशर": ["pressure"],
    "गर्म": ["hot", "overheating", "temperature"], "गरम": ["hot", "overheating", "temperature"],
    "गर्मी": ["hot", "overheating", "temperature"], "तापमान": ["temperature"], "ज्यादा": ["high"],
    "अधिक": ["high"], "तेज": ["high"],
    "रिसाव": ["leak", "leaks", "weeping"], "टपक": ["leak", "drip"], "लीक": ["leak", "leaks", "weeping"],
    "रुक": ["stoppage", "stopped"], "बंद": ["stoppage", "stopped"], "जाम": ["jam", "stoppage"],
    "तेल": ["oil"], "कूलेंट": ["coolant"], "शीतलक": ["coolant"],
    # equipment and parts (Devanagari spellings of English words)
    "हाइड्रोलिक": ["hydraulic"], "हाईड्रोलिक": ["hydraulic"], "प्रेस": ["press"], "कन्वेयर": ["conveyor"],
    "कनवेयर": ["conveyor"], "सीएनसी": ["cnc"], "स्पिंडल": ["spindle"], "मोटर": ["motor"], "बेल्ट": ["belt"],
    "कंप्रेसर": ["compressor"], "कम्प्रेसर": ["compressor"], "फोर्कलिफ्ट": ["forklift", "truck"],
    "वेल्डिंग": ["welding"], "रोबोट": ["robot"], "टॉर्च": ["torch"], "बेयरिंग": ["bearing"], "पंप": ["pump"],
    "वाल्व": ["valve"], "सिलेंडर": ["cylinder"], "होज": ["hose"], "बैटरी": ["battery"], "पैकेजिंग": ["packaging"],
    # Kannada
    "ಕಂಪನ": ["vibration"], "ನಡುಕ": ["vibration"], "ಶಬ್ದ": ["noise"], "ಸದ್ದು": ["noise"],
    "ಒತ್ತಡ": ["pressure"], "ಬಿಸಿ": ["hot", "overheating", "temperature"], "ಉಷ್ಣ": ["temperature"],
    "ಹೆಚ್ಚ": ["high"], "ಜಾಸ್ತಿ": ["high"], "ಸೋರಿಕೆ": ["leak", "leaks", "weeping"], "ಸೋರ": ["leak", "leaks", "weeping"],
    "ನಿಂತ": ["stoppage", "stopped"], "ನಿಲ್": ["stoppage", "stopped"], "ಎಣ್ಣೆ": ["oil"],
    "ಸ್ಪಿಂಡಲ್": ["spindle"], "ಪ್ರೆಸ್": ["press"], "ಕನ್ವೇಯರ್": ["conveyor"], "ಮೋಟಾರ್": ["motor"],
    "ಬೆಲ್ಟ್": ["belt"], "ಕಂಪ್ರೆಸರ್": ["compressor"], "ಹೈಡ್ರಾಲಿಕ್": ["hydraulic"], "ಫೋರ್ಕ್ಲಿಫ್ಟ್": ["forklift", "truck"],
    "ವೆಲ್ಡಿಂಗ್": ["welding"], "ರೋಬೋಟ್": ["robot"], "ಪಂಪ್": ["pump"], "ಬೇರಿಂಗ್": ["bearing"],
}
# English paraphrases: user wording -> index wording (alternatives).
PHRASES = [  # multi-word, applied to the lower-cased text before tokenising
    (r"\bup and down\b", " fluctuation hunting "),
    (r"\bgoing up and down\b", " fluctuation hunting "),
    (r"\bletting go of\b", " dropped drop "),
    (r"\blet go of\b", " dropped drop "),
    (r"\bnot (?:starting|working|moving)\b", " stoppage "),
    (r"\btoo hot\b", " hot "),
    (r"\bburning smell\b", " overheating burnt "),
]
SYNONYMS = {
    "shaking": ["vibration"], "shake": ["vibration"], "shakes": ["vibration"], "trembling": ["vibration"],
    "tremble": ["vibration"], "wobble": ["vibration"], "wobbling": ["vibration"], "judder": ["vibration"],
    "juddering": ["vibration"], "shudder": ["vibration"], "shuddering": ["vibration"], "vibrating": ["vibration"],
    "humming": ["noise", "humming"], "whining": ["noise", "whining"], "grinding": ["noise", "grinding"],
    "rattling": ["noise"], "buzzing": ["noise"], "noisy": ["noise"], "loud": ["noise"], "loudly": ["noise"],
    "squealing": ["noise", "squeal"], "screeching": ["noise", "squeal"], "knocking": ["noise", "knocking"],
    "dripping": ["leak", "leaks", "drip", "drips", "weeping"], "drip": ["leak", "leaks", "drips", "weeping"],
    "seeping": ["leak", "leaks", "weeping"], "oozing": ["leak", "leaks", "weeping"], "leaking": ["leak", "leaks"],
    "jammed": ["jam", "stoppage", "stopped"], "jam": ["jam", "stoppage"], "stuck": ["jam", "stoppage", "seized"],
    "seized": ["seized", "stoppage"], "halted": ["stoppage", "stopped"], "stopped": ["stoppage", "stopped"],
    "tripped": ["trips", "stoppage"], "dead": ["stoppage"],
    "hot": ["hot", "overheating", "temperature"], "overheating": ["overheating", "temperature", "hot"],
    "overheated": ["overheating", "temperature"], "burning": ["overheating", "burnt"], "heat": ["temperature", "overheating"],
    "fluctuating": ["fluctuation", "hunting"], "fluctuates": ["fluctuation", "hunting"], "unstable": ["fluctuation", "hunting"],
    "surging": ["fluctuation", "hunting"], "hunting": ["hunting", "fluctuation"], "unsteady": ["fluctuation", "hunting"],
    "boxes": ["carton", "cartons"], "box": ["carton", "cartons"], "dropping": ["drop", "dropped"],
    "falling": ["drop", "dropped"], "slipping": ["drop", "dropped"], "weak": ["low"], "lowering": ["low"],
    "cracked": ["cracking", "cracks"], "broken": ["damaged", "damage"], "worn": ["wear", "worn"],
    "pressure": ["pressure"], "vacuum": ["vacuum"], "suction": ["vacuum"],
}


def _fold_keys(d: dict) -> dict:
    return {_fold(k): v for k, v in d.items()}


@dataclass
class Group:
    """One concept the user expressed: a chunk satisfies it by containing any alternative word."""
    words: list[str]
    source: str                      # the user's token (for audit)
    unmapped: bool = False           # native-script word with no lexicon entry: counts against coverage only


@dataclass
class NormalizedQuery:
    original: str
    groups: list[Group] = field(default_factory=list)
    script: str = "latin"            # latin | devanagari | kannada | mixed
    rules: list[str] = field(default_factory=list)

    def audit(self) -> dict:
        return {"script": self.script, "terms": [{"source": g.source, "words": g.words, "unmapped": g.unmapped}
                                                  for g in self.groups], "rules": self.rules}


def _fold(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).translate(_ZERO_WIDTH).casefold()
    # decompose-compose only the nukta so क़/ज़/ड़ typed either way compare equal
    text = unicodedata.normalize("NFD", text).replace(_NUKTA, "")
    return unicodedata.normalize("NFC", text)


NATIVE = _fold_keys(NATIVE)
NATIVE_STOP = {_fold(w) for w in NATIVE_STOP}


def _script_of(tokens: list[str]) -> str:
    kinds = set()
    for t in tokens:
        if re.search(r"[ऀ-ॿ]", t):
            kinds.add("devanagari")
        elif re.search(r"[ಀ-೿]", t):
            kinds.add("kannada")
        elif re.search(r"[a-z]", t):
            kinds.add("latin")
    if len(kinds) > 1:
        return "mixed"
    return next(iter(kinds), "latin")


def _native_lookup(tok: str) -> tuple[bool, list[str]]:
    """(known, alternatives). Exact match first, then the longest lexicon key that is a prefix of the token."""
    if tok in NATIVE:
        return True, NATIVE[tok]
    best = None
    for key in NATIVE:
        if len(key) >= 3 and tok.startswith(key) and (best is None or len(key) > len(best)):
            best = key
    return (True, NATIVE[best]) if best else (False, [])


def normalize_query(query: str) -> NormalizedQuery:
    nq = NormalizedQuery(original=query)
    text = _fold(query)
    for pat, repl in PHRASES:
        new = re.sub(pat, repl, text)
        if new != text:
            nq.rules.append(f"phrase:{pat}")
            text = new
    tokens = [t for t in _SPLIT.split(text) if t]
    nq.script = _script_of(tokens)
    seen: set[str] = set()
    for tok in tokens:
        if _INDIC.search(tok):
            if tok in NATIVE_STOP:
                continue
            known, alts = _native_lookup(tok)
            if known:
                nq.rules.append("native-lexicon")
                words = list(alts)
                grp = Group(words, tok)
            else:
                grp = Group([], tok, unmapped=True)
        else:
            tok = re.sub(r"[^a-z0-9µ]+", "", tok)
            if not tok or tok in EXTRA_STOP:
                continue
            if tok in ROMANISED:
                words = ROMANISED[tok]
                if not words:
                    continue
                nq.rules.append("romanised-lexicon")
                grp = Group(list(words), tok)
            elif tok in SYNONYMS:
                nq.rules.append("synonym")
                grp = Group(list(SYNONYMS[tok]), tok)
            else:
                grp = Group([tok], tok)
        key = "|".join(grp.words) or grp.source
        if grp.words == [] and not grp.unmapped:
            continue
        if key in seen:
            continue
        seen.add(key)
        nq.groups.append(grp)
    return nq

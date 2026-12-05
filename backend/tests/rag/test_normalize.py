"""UNIT tests for query normalisation and the section-intent prior. These test the *general rules*
(script handling, prefix matching of inflected native words, synonym groups, unmapped words, stop words), not
specific golden queries."""
from __future__ import annotations

import pytest

from app.services.knowledge.normalize import normalize_query
from app.services.knowledge.search import section_class, section_intent, section_prior


def words(q: str) -> set[str]:
    return {w for g in normalize_query(q).groups for w in g.words}


def test_original_query_is_preserved_for_audit():
    q = "ಸ್ಪಿಂಡಲ್ ಕಂಪನ ಹೆಚ್ಚಾಗಿದೆ"
    nq = normalize_query(q)
    assert nq.original == q and nq.script == "kannada"
    assert nq.audit()["terms"][1] == {"source": "ಕಂಪನ", "words": ["vibration"], "unmapped": False}


@pytest.mark.parametrize("query,expected", [
    ("सीएनसी स्पिंडल में कंपन ज्यादा है", {"cnc", "spindle", "vibration", "high"}),
    ("कन्वेयर मोटर गर्म है", {"conveyor", "motor", "hot", "temperature"}),
    ("ಪ್ರೆಸ್ ಒತ್ತಡ ಹೆಚ್ಚಾಗಿದೆ", {"press", "pressure", "high"}),
    ("ಕನ್ವೇಯರ್ ಶಬ್ದ ಬರುತ್ತಿದೆ", {"conveyor", "noise"}),
])
def test_native_script_maps_to_index_terms(query, expected):
    assert expected <= words(query)


def test_inflected_kannada_form_resolves_by_prefix():
    assert "high" in words("ಹೆಚ್ಚಾಗಿದೆ") and "high" in words("ಹೆಚ್ಚು")


def test_nukta_variants_are_equivalent():
    assert words("ज़्यादा") == words("ज्यादा") == {"high"}
    assert words("आवाज़") == words("आवाज")


def test_zero_width_characters_do_not_break_matching():
    assert words("कं​पन") == words("कंपन") == {"vibration"}


def test_native_function_words_are_dropped():
    assert normalize_query("है और में").groups == []


def test_unknown_native_words_are_unmapped_not_stripped():
    nq = normalize_query("आज का क्रिकेट स्कोर क्या है")
    assert [g.unmapped for g in nq.groups] == [True, True]
    assert all(g.words == [] for g in nq.groups)


def test_romanised_words_and_stop_words():
    assert words("press mein dabaav zyada hai") == {"press", "pressure", "high"}
    assert words("conveyor motor bisi aagide") >= {"hot", "overheating"}


@pytest.mark.parametrize("phrase,concept", [
    ("the head is shaking", "vibration"), ("it keeps trembling", "vibration"),
    ("loud humming", "noise"), ("oil is dripping", "leak"), ("belt is jammed", "stoppage"),
    ("air pressure keeps going up and down", "fluctuation"), ("torch running too hot", "overheating"),
])
def test_english_paraphrases_map_to_concepts(phrase, concept):
    assert concept in words(phrase)


def test_synonyms_form_one_group_so_they_do_not_dilute_coverage():
    nq = normalize_query("shaking")
    assert len(nq.groups) == 1 and nq.groups[0].words == ["vibration"]


def test_duplicate_concepts_collapse():
    assert len(normalize_query("vibration vibration").groups) == 1


def test_plain_english_is_untouched():
    assert words("spindle bearing runout") == {"spindle", "bearing", "runout"}


def test_mixed_script_is_reported():
    assert normalize_query("press में दबाव").script == "mixed"


# ── section-intent prior ──
@pytest.mark.parametrize("heading,cls", [
    ("4. Diagnostic Steps — Torch Cooling", "procedure"), ("2. Safety and Lockout/Tagout", "safety"),
    ("3. Required Tools and Parts", "tools"), ("6. Acceptance Criteria", "acceptance"),
    ("7. Escalation", "escalation"), ("1. Scope", "scope"), ("Appendix", "other"),
])
def test_section_class(heading, cls):
    assert section_class(heading) == cls


def test_procedure_outranks_scope_unless_query_asks_for_scope_content():
    none = section_intent(normalize_query("coolant temperature high"))
    assert section_prior("4. Diagnostic Steps", none) > section_prior("1. Scope", none)


def test_query_intent_lifts_the_matching_section():
    q = section_intent(normalize_query("who do I inform, escalate to the supervisor"))
    assert section_prior("7. Escalation", q) >= section_prior("4. Diagnostic Steps", q)
    q = section_intent(normalize_query("lockout before opening"))
    assert section_prior("2. Safety and Lockout", q) >= 1.0

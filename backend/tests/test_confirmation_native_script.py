"""Hindi / Kannada confirmations arrive from speech transcription in native script and must be understood."""
import pytest

from app.services.confirmation_validator import classify


@pytest.mark.parametrize("text", [
    "जी हां।", "सबमिट", "यस, सबमिट।", "यस, कन्फर्म।", "हां, सबमिट कीजिए।", "हाँ", "ठीक है", "जी हाँ, सबमिट करो",
    "ಹೌದು", "ಸರಿ, ಸಬ್ಮಿಟ್ ಮಾಡಿ", "ಕನ್ಫರ್ಮ್",
])
def test_native_script_affirmatives(text):
    assert classify(text) == "AFFIRMATIVE", text


@pytest.mark.parametrize("text", ["नहीं", "सबमिट मत करो", "कैंसिल करो", "ಬೇಡ", "ಇಲ್ಲ", "सबमिट नहीं"])
def test_native_script_negatives(text):
    assert classify(text) == "NEGATIVE", text


@pytest.mark.parametrize("text", [
    "शायद", "पता नहीं", "क्या मैं सबमिट करूं?", "हां लेकिन दूसरी मशीन", "ಗೊತ್ತಿಲ್ಲ", "ಹೌದು ಆದರೆ ಬೇರೆ ಯಂತ್ರ", "सबमिट वो वाली मशीन", "",
])
def test_native_script_uncertain_stays_ambiguous(text):
    assert classify(text) == "AMBIGUOUS", text

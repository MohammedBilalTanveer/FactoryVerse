"""Lightweight secret scan over git-tracked files (CI gate and local check).

  python scripts/secret-scan.py            # scans `git ls-files`
  python scripts/secret-scan.py --staged   # scans files staged for commit

Exit code 1 when a likely credential is found. Prints file:line and the rule name only, never the matched value.
It complements, not replaces, a dedicated scanner (gitleaks / trufflehog) for a public repository.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

RULES = {
    "google-api-key": re.compile(r"AIza[0-9A-Za-z_\-]{35}"),
    "private-key-block": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----"),
    "jwt": re.compile(r"\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}"),
    "aws-access-key": re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    "github-token": re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b"),
    "slack-token": re.compile(r"\bxox[baprs]-[A-Za-z0-9\-]{10,}"),
    "env-assignment": re.compile(
        r"(?m)^\s*(?:GEMINI_API_KEY|GOOGLE_API_KEY|JWT_SECRET|SERVICE_API_TOKEN|DEMO_USER_PASSWORD|POSTGRES_PASSWORD)\s*=\s*"
        r"(?!\s*$|\$|<|\{|your|changeme|dev-only|test-|ci-|example)[^\s#]{12,}"),
    "service-account-json": re.compile(r'"private_key_id"\s*:'),
}
SKIP_SUFFIX = {".png", ".jpg", ".jpeg", ".glb", ".hdr", ".gif", ".woff", ".woff2", ".pdf", ".docx", ".lock", ".ico"}
SKIP_FILES = {"package-lock.json", "scripts/secret-scan.py", ".env.example"}  # .env.example holds placeholders only
ALLOW_PATHS = ("backend/tests/security/",)  # deliberate fake secrets used as redaction test fixtures


def tracked(staged: bool) -> list[str]:
    cmd = ["git", "diff", "--cached", "--name-only", "--diff-filter=ACM"] if staged else ["git", "ls-files"]
    return subprocess.run(cmd, capture_output=True, text=True, check=True).stdout.splitlines()


def main() -> int:
    hits: list[str] = []
    for rel in tracked("--staged" in sys.argv):
        p = Path(rel)
        if p.suffix.lower() in SKIP_SUFFIX or rel in SKIP_FILES or rel.startswith(ALLOW_PATHS) or not p.is_file():
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for name, rx in RULES.items():
            for m in rx.finditer(text):
                hits.append(f"{rel}:{text.count(chr(10), 0, m.start()) + 1}: {name}")
    for h in hits:
        print(h)
    print(f"secret-scan: {len(hits)} finding(s)")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())

"""Fail if anything key-shaped is about to be committed. Prints the file and rule, never the value.

    .venv/bin/python scripts/secret_scan.py          # scans files staged for commit (or all tracked files)
Also used as a git pre-commit hook and in CI.
"""
import re
import subprocess
import sys

RULES = {
    "google api key": re.compile(r"AIza[0-9A-Za-z_\-]{30,}"),
    "google token (AQ.)": re.compile(r"\bAQ\.[0-9A-Za-z_\-]{30,}"),
    "private key block": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "github token": re.compile(r"\bgh[pousr]_[0-9A-Za-z]{30,}"),
    "assigned secret": re.compile(r"(?i)\b(api[_-]?key|secret|token|password)\s*[=:]\s*['\"]?[0-9A-Za-z_\-\.]{24,}"),
}
FORBIDDEN_FILES = re.compile(r"(^|/)\.env($|\.(?!example$))|\.pem$|\.key$")


def files():
    staged = subprocess.run(["git", "diff", "--cached", "--name-only", "--diff-filter=ACM"],
                            capture_output=True, text=True).stdout.split()
    return staged or subprocess.run(["git", "ls-files"], capture_output=True, text=True).stdout.split()


def main():
    problems = []
    for path in files():
        if FORBIDDEN_FILES.search(path):
            problems.append(f"{path}: file type must never be committed")
            continue
        try:
            text = open(path, encoding="utf-8", errors="ignore").read()
        except (FileNotFoundError, IsADirectoryError):
            continue
        for name, rule in RULES.items():
            if rule.search(text):
                problems.append(f"{path}: looks like a {name}")
    if problems:
        print("secret scan FAILED:\n  " + "\n  ".join(problems))
        sys.exit(1)
    print(f"secret scan passed ({len(files())} files)")


if __name__ == "__main__":
    main()

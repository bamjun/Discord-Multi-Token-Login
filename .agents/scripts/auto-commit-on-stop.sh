#!/usr/bin/env python3
import json
import os
import subprocess
import sys


def main() -> None:
    raw = sys.stdin.read().strip()
    try:
        payload = json.loads(raw) if raw else {}
    except Exception:
        print("{}")
        return

    # Only run on normal turn completion when fully idle and not already continuing from a Stop hook
    if (
        payload.get("terminationReason") != "NO_TOOL_CALL"
        or payload.get("fullyIdle") is not True
        or payload.get("continuationActive") is True
    ):
        print("{}")
        return

    repo_dir = payload.get("cwd") or os.path.abspath(os.path.join(os.getcwd(), ".."))

    # Ensure we're inside a git repository
    rev = subprocess.run(
        ["git", "-C", repo_dir, "rev-parse", "--is-inside-work-tree"],
        capture_output=True,
        text=True,
    )
    if rev.returncode != 0 or rev.stdout.strip() != "true":
        print("{}")
        return

    # Check for uncommitted changes (staged, unstaged, or untracked non-ignored files)
    status = subprocess.run(
        ["git", "-C", repo_dir, "status", "--porcelain"],
        capture_output=True,
        text=True,
    )
    if status.returncode != 0 or not status.stdout.strip():
        print("{}")
        return

    changed_lines = status.stdout.strip().splitlines()
    preview = ", ".join(line.strip() for line in changed_lines[:10])
    if len(changed_lines) > 10:
        preview += f" 외 {len(changed_lines) - 10}개"

    result = {
        "decision": "continue",
        "reason": (
            f"커밋되지 않은 변경 사항이 있습니다 ({preview}). "
            "변경 내용을 확인한 뒤 적절한 커밋 메시지를 작성해 git add 및 git commit을 수행해 주세요. "
            "(민감한 토큰이나 백업 파일이 포함되지 않도록 주의하세요.)"
        ),
    }
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Scan watchdog must name the repository even when the job has no checkout.

The scheduled restart-scan-loop job runs `gh` without checking out the repo.
GitHub Actions sets GITHUB_REPOSITORY, but `gh` ignores that and looks for a
git remote or GH_REPO. This check fails if that step cannot identify the repo,
and it exercises the restart decision with a mocked `gh`.
"""

from __future__ import annotations

import json
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "hourly_scan.yml"
WATCHDOG_JOB = "restart-scan-loop"
SCAN_JOB = "hourly-scan"


def _job_block(workflow_text: str, job_name: str, next_job_name: str | None) -> str:
    start = workflow_text.index(f"  {job_name}:")
    if next_job_name is None:
        return workflow_text[start:]
    end = workflow_text.index(f"\n  {next_job_name}:")
    return workflow_text[start:end]


def _watchdog_job() -> str:
    return _job_block(WORKFLOW.read_text(encoding="utf-8"), WATCHDOG_JOB, SCAN_JOB)


def _watchdog_script() -> str:
    job = _watchdog_job()
    marker = "        run: |\n"
    start = job.index(marker) + len(marker)
    lines = []
    for line in job[start:].splitlines():
        if line.startswith("          "):
            lines.append(line[10:])
        elif line.strip() == "":
            lines.append("")
        else:
            break
    script = "\n".join(lines).strip() + "\n"
    if "gh run list" not in script or "gh workflow run" not in script:
        raise AssertionError("watchdog script no longer lists runs and restarts the workflow")
    return script


def _watchdog_sets_gh_repo() -> bool:
    job = _watchdog_job()
    return "GH_REPO:" in job and "github.repository" in job


def _write_mock_gh(directory: Path) -> Path:
    mock = directory / "gh"
    mock.write_text(
        """#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${GH_MOCK_LOG}"
if [[ -z "${GH_REPO:-}" && ! -d .git ]]; then
  echo "failed to determine base repo: failed to run git: fatal: not a git repository (or any of the parent directories): .git" >&2
  exit 1
fi
if [[ "${1:-}" == "run" && "${2:-}" == "list" ]]; then
  jq_expr=""
  prev=""
  for arg in "$@"; do
    if [[ "$prev" == "--jq" ]]; then
      jq_expr="$arg"
    fi
    prev="$arg"
  done
  if [[ -n "$jq_expr" ]]; then
    jq -c "$jq_expr" "${GH_MOCK_RUNS}"
  else
    cat "${GH_MOCK_RUNS}"
  fi
  exit 0
fi
if [[ "${1:-}" == "workflow" && "${2:-}" == "run" ]]; then
  echo dispatched >> "${GH_MOCK_LOG}"
  exit 0
fi
echo "unexpected gh invocation: $*" >&2
exit 1
""",
        encoding="utf-8",
    )
    mock.chmod(mock.stat().st_mode | stat.S_IEXEC)
    return mock


class ScanWatchdogTests(unittest.TestCase):
    def test_watchdog_job_names_the_repository_without_a_checkout(self):
        job = _watchdog_job()
        self.assertNotIn("actions/checkout", job)
        self.assertTrue(
            _watchdog_sets_gh_repo(),
            "restart-scan-loop runs gh with no checkout, so the step must set "
            "GH_REPO to ${{ github.repository }}. Without it, gh exits with "
            "'failed to determine base repo' and a stopped scan stays stopped.",
        )

    def test_gh_cannot_identify_the_repo_from_github_repository_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env.pop("GH_REPO", None)
            env["GITHUB_REPOSITORY"] = "elvisvans/us-stock-system"
            env["GH_TOKEN"] = "dummy"
            result = subprocess.run(
                ["gh", "run", "list", "--workflow", "hourly_scan.yml", "--limit", "1"],
                cwd=tmp,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("failed to determine base repo", result.stderr)

    def _run_watchdog(self, runs: list[dict], *, gh_repo: str | None) -> subprocess.CompletedProcess[str]:
        script = _watchdog_script()
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            mock_dir = tmp_path / "bin"
            mock_dir.mkdir()
            _write_mock_gh(mock_dir)
            runs_path = tmp_path / "runs.json"
            runs_path.write_text(json.dumps(runs), encoding="utf-8")
            log_path = tmp_path / "gh.log"
            log_path.write_text("", encoding="utf-8")
            env = os.environ.copy()
            env["PATH"] = f"{mock_dir}{os.pathsep}{env.get('PATH', '')}"
            env["GH_TOKEN"] = "dummy"
            env["GITHUB_REPOSITORY"] = "elvisvans/us-stock-system"
            env["GH_MOCK_RUNS"] = str(runs_path)
            env["GH_MOCK_LOG"] = str(log_path)
            if gh_repo is None:
                env.pop("GH_REPO", None)
            else:
                env["GH_REPO"] = gh_repo
            result = subprocess.run(
                ["bash", "-c", script],
                cwd=tmp,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            result.gh_log = log_path.read_text(encoding="utf-8")  # type: ignore[attr-defined]
            return result

    def test_missing_gh_repo_fails_before_the_watchdog_can_restart(self):
        result = self._run_watchdog([], gh_repo=None)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("failed to determine base repo", result.stderr)
        self.assertNotIn("dispatched", result.gh_log)  # type: ignore[attr-defined]

    def test_active_loop_is_left_running(self):
        result = self._run_watchdog(
            [{"status": "in_progress", "event": "workflow_dispatch"}],
            gh_repo="elvisvans/us-stock-system",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("already running or queued", result.stdout)
        self.assertNotIn("dispatched", result.gh_log)  # type: ignore[attr-defined]

    def test_queued_loop_is_left_alone(self):
        result = self._run_watchdog(
            [{"status": "queued", "event": "push"}],
            gh_repo="elvisvans/us-stock-system",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("dispatched", result.gh_log)  # type: ignore[attr-defined]

    def test_pending_loop_is_left_alone(self):
        result = self._run_watchdog(
            [{"status": "pending", "event": "repository_dispatch"}],
            gh_repo="elvisvans/us-stock-system",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("dispatched", result.gh_log)  # type: ignore[attr-defined]

    def test_schedule_watchdog_runs_do_not_count_as_the_scan_loop(self):
        result = self._run_watchdog(
            [{"status": "in_progress", "event": "schedule"}],
            gh_repo="elvisvans/us-stock-system",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("No scan loop is active", result.stdout)
        self.assertIn("dispatched", result.gh_log)  # type: ignore[attr-defined]

    def test_stopped_loop_is_restarted(self):
        result = self._run_watchdog(
            [{"status": "completed", "event": "workflow_dispatch"}],
            gh_repo="elvisvans/us-stock-system",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("No scan loop is active", result.stdout)
        self.assertIn("workflow run hourly_scan.yml --ref main", result.gh_log)  # type: ignore[attr-defined]
        self.assertIn("dispatched", result.gh_log)  # type: ignore[attr-defined]

    def test_empty_run_list_restarts_the_loop(self):
        result = self._run_watchdog([], gh_repo="elvisvans/us-stock-system")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("dispatched", result.gh_log)  # type: ignore[attr-defined]

    def test_workflow_env_is_enough_to_restart_without_a_checkout(self):
        gh_repo = "elvisvans/us-stock-system" if _watchdog_sets_gh_repo() else None
        result = self._run_watchdog([], gh_repo=gh_repo)
        self.assertEqual(
            result.returncode,
            0,
            "watchdog step env must let gh restart a stopped loop in a job with no checkout",
        )
        self.assertIn("dispatched", result.gh_log)  # type: ignore[attr-defined]


if __name__ == "__main__":
    unittest.main()

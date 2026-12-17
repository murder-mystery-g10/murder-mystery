"""Case library checks that need no database or AI service (CI has neither)."""

import json
import logging
import uuid
from pathlib import Path

import httpx
import pytest

from backend import interrogation, lobby
from backend.library import load_library_in_background, read_cases, validated_cases
from backend.models import CaseRecord, CaseSource, Player
from shared_schemas.ai_api import Severity, ValidateRequest, ValidationIssue, ValidationReport
from shared_schemas.case import Case, Difficulty

CASES_DIR = Path(__file__).parents[2] / "cases"
QUESTIONS = {Difficulty.EASY: 8, Difficulty.NORMAL: 6, Difficulty.HARD: 4}


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


class FakeAIClient:
    """Answers /validate without the AI service: cases whose id is in `rejected` fail."""

    def __init__(self, rejected: set[str] = frozenset(), reachable: bool = True) -> None:
        self.rejected = rejected
        self.reachable = reachable
        self.calls = 0

    async def validate(self, request: ValidateRequest) -> ValidationReport:
        self.calls += 1
        if not self.reachable:
            raise httpx.ConnectError("AI service is down")
        if request.case.case_id in self.rejected:
            issue = ValidationIssue(rule="rule_of_two", severity=Severity.ERROR, message="bad")
            return ValidationReport(valid=False, issues=[issue])
        return ValidationReport(valid=True)


def test_every_case_in_the_library_folder_is_read() -> None:
    cases = read_cases(CASES_DIR)
    assert len(cases) == len(list(CASES_DIR.glob("*.json")))
    assert "vornicu_1926" in {case.case_id for case in cases}


def test_a_broken_file_is_skipped(tmp_path: Path) -> None:
    (tmp_path / "good.json").write_bytes((CASES_DIR / "vornicu_1926.json").read_bytes())
    (tmp_path / "broken.json").write_text('{"title": "no case here"}', encoding="utf-8")
    (tmp_path / "notes.md").write_text("not a case", encoding="utf-8")
    assert [case.case_id for case in read_cases(tmp_path)] == ["vornicu_1926"]


@pytest.mark.anyio
async def test_only_cases_without_errors_are_kept() -> None:
    cases = read_cases(CASES_DIR)
    assert await validated_cases(cases, FakeAIClient()) == cases
    accepted = await validated_cases(cases, FakeAIClient(rejected={"vornicu_1926"}))
    assert accepted == [case for case in cases if case.case_id != "vornicu_1926"]


@pytest.mark.anyio
async def test_loading_gives_up_when_the_ai_service_stays_down(
    caplog: pytest.LogCaptureFixture,
) -> None:
    client = FakeAIClient(reachable=False)
    with caplog.at_level(logging.WARNING):
        await load_library_in_background(None, client, CASES_DIR, attempts=3, delay=0)
    assert client.calls == 3
    assert "gave up after 3 attempts" in caplog.text


def _three_cases(folder: Path) -> Path:
    base = json.loads((CASES_DIR / "vornicu_1926.json").read_text(encoding="utf-8"))
    for difficulty, questions in QUESTIONS.items():
        data = base | {
            "case_id": f"vornicu_{difficulty}",
            "title": f"Vornicu {difficulty}",
            "difficulty": difficulty,
            "questions_per_suspect": questions,
        }
        (folder / f"vornicu_{difficulty}.json").write_text(json.dumps(data), encoding="utf-8")
    return folder


def _record(case: Case) -> CaseRecord:
    return CaseRecord(
        id=case.case_id,
        title=case.title,
        theme=case.theme,
        difficulty=case.difficulty,
        player_count=case.player_count,
        source=CaseSource.LIBRARY,
        data=case.model_dump(mode="json"),
    )


@pytest.mark.anyio
async def test_three_cases_load_and_can_be_started(tmp_path: Path) -> None:
    cases = await validated_cases(read_cases(_three_cases(tmp_path)), FakeAIClient())
    assert sorted(case.case_id for case in cases) == [
        "vornicu_easy",
        "vornicu_hard",
        "vornicu_normal",
    ]
    for case in cases:
        players = [Player(id=uuid.uuid4(), name=f"P{i}") for i in range(case.player_count)]
        assert None not in lobby.assign_slots(case, players, solo=False)


def test_question_limits_follow_the_case(tmp_path: Path) -> None:
    for case in read_cases(_three_cases(tmp_path)):
        limit = QUESTIONS[case.difficulty]
        assert case.questions_per_suspect == limit
        assert interrogation.questions_left(case, 0) == limit
        assert interrogation.questions_left(case, limit - 1) == 1
        assert interrogation.questions_left(case, limit) == 0


def test_the_case_list_has_difficulty_and_player_range(tmp_path: Path) -> None:
    for case in read_cases(_three_cases(tmp_path)):
        summary = lobby.case_summary(_record(case))
        assert summary.difficulty == case.difficulty
        assert (summary.min_players, summary.max_players) == (case.player_count, case.player_count)


def test_a_game_plays_the_default_level_of_the_case() -> None:
    case = next(case for case in read_cases(CASES_DIR) if case.case_id == "vornicu_1926")
    game_case = _record(case).game_case()

    assert game_case.difficulty == case.difficulty
    assert game_case.questions_per_suspect == 6
    assert len(game_case.clues) < len(case.clues)  # the hard-only clues are left out


def test_suspect_cards_carry_the_portrait() -> None:
    case = next(case for case in read_cases(CASES_DIR) if case.case_id == "vornicu_1926")
    cards = lobby.suspect_cards(case)

    assert all(card.portrait and "{emotion}" in card.portrait for card in cards)

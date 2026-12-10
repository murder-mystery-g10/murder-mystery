from pathlib import Path

import pytest

from shared_schemas import Case
from shared_schemas.ai_api import Emotion
from shared_schemas.case import Difficulty, case_for_difficulty

ROOT = Path(__file__).resolve().parents[2]
CASES_DIR = ROOT / "cases"
CASE_FILES = sorted(CASES_DIR.glob("*.json"))


def test_library_is_not_empty() -> None:
    assert CASE_FILES, f"no cases found in {CASES_DIR}"


@pytest.mark.parametrize("path", CASE_FILES, ids=lambda path: path.name)
def test_case_file_matches_schema(path: Path) -> None:
    case = Case.model_validate_json(path.read_text(encoding="utf-8"))
    assert path.stem == case.case_id


def test_vornicu_case() -> None:
    case = Case.model_validate_json((CASES_DIR / "vornicu_1926.json").read_text(encoding="utf-8"))
    assert case.truth.culprit == "strat"
    assert len(case.suspects) == 4
    assert len(case.clues) == 28
    assert len(case_for_difficulty(case, Difficulty.NORMAL).clues) == 25
    assert len(case_for_difficulty(case, Difficulty.HARD).clues) == 28


@pytest.mark.parametrize("path", CASE_FILES, ids=lambda path: path.name)
def test_every_portrait_file_exists(path: Path) -> None:
    case = Case.model_validate_json(path.read_text(encoding="utf-8"))
    theme_dir = ROOT / "themes" / case.theme
    for suspect in case.suspects:
        if suspect.portrait is None:
            continue
        for emotion in Emotion:
            file = theme_dir / suspect.portrait.replace("{emotion}", emotion.value)
            assert file.is_file(), f"{suspect.id}: missing {file.relative_to(ROOT)}"

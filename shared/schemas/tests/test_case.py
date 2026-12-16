from collections.abc import Callable

import pytest
from pydantic import ValidationError

from shared_schemas import Case, ThemeMap, find_map_errors
from shared_schemas.case import DIFFICULTY_SETTINGS, Difficulty, case_for_difficulty


def test_valid_case_parses(case_data: dict) -> None:
    case = Case.model_validate(case_data)
    assert case.truth.culprit == "c"
    assert len(case.suspects[0].break_stages) == 2


@pytest.mark.parametrize(
    ("mutate", "message"),
    [
        (lambda d: d["truth"].update(culprit="nobody"), "is not a suspect"),
        (lambda d: d["suspects"][1].update(secret=None), "need a secret"),
        (lambda d: d["clues"][0].update(pillar="means"), "pillar is required"),
        (
            lambda d: d["suspects"][0]["break_stages"][0].update(triggers=[["ghost"]]),
            "unknown id 'ghost'",
        ),
        (lambda d: d["suspects"][2]["break_stages"][0].update(unlocks=["t1"]), "unlocks"),
        (lambda d: d["truth"]["timeline"][0].update(witnessed_by=["c"]), "did not witness"),
        (lambda d: d.update(player_count=4), "player_count is 4"),
        (lambda d: d["accusation"].update(correct_motive="m9"), "correct motive"),
        (lambda d: d["clues"][1].update(id="key"), "duplicate clue id"),
        (
            lambda d: d.update(object_texts=[{"object": "hall.coat_rack", "text": "A coat."}]),
            "has a clue",
        ),
        (
            lambda d: d.update(
                object_texts=[
                    {"object": "hall.mirror", "text": "A mirror."},
                    {"object": "hall.mirror", "text": "Again."},
                ]
            ),
            "duplicate object text",
        ),
    ],
)
def test_inconsistent_case_is_rejected(
    case_data: dict, mutate: Callable[[dict], None], message: str
) -> None:
    mutate(case_data)
    with pytest.raises(ValidationError, match=message):
        Case.model_validate(case_data)


def test_accusation_needs_four_options(case_data: dict) -> None:
    case_data["accusation"]["motive_options"].pop()
    with pytest.raises(ValidationError):
        Case.model_validate(case_data)


def test_case_matches_its_map(case_data: dict, map_data: dict) -> None:
    errors = find_map_errors(Case.model_validate(case_data), ThemeMap.model_validate(map_data))
    assert errors == []


def test_clue_on_missing_object_is_reported(case_data: dict, map_data: dict) -> None:
    case_data["clues"][0]["object"] = "hall.mirror"
    errors = find_map_errors(Case.model_validate(case_data), ThemeMap.model_validate(map_data))
    assert any("hall.mirror" in error for error in errors)


def test_object_text_on_missing_object_is_reported(case_data: dict, map_data: dict) -> None:
    case_data["object_texts"] = [{"object": "hall.mirror", "text": "A mirror."}]
    errors = find_map_errors(Case.model_validate(case_data), ThemeMap.model_validate(map_data))
    assert any("object text" in error and "hall.mirror" in error for error in errors)


# --- difficulty -----------------------------------------------------------------------


def _hard_content(case_data: dict) -> dict:
    """Adds a hard-only false lead over an object text, a hard-only deflection and a testimony
    gated on hard."""
    case_data["clues"].append(
        {
            "id": "fake",
            "object": "library.window",
            "type": "F",
            "icon": "item",
            "title": "Fake",
            "player_text": "A false trail.",
            "proves": "nothing",
            "from_difficulty": "hard",
        }
    )
    case_data["clues"][1]["refutes"] = ["fake"]
    case_data["object_texts"] = [{"object": "library.window", "text": "A window."}]
    case_data["suspects"][2]["deflects_to"] = [
        {"suspect": "i1", "claim": "Ask i1.", "from_difficulty": "hard"}
    ]
    case_data["suspects"][2]["testimonies"] = [
        {"id": "t2", "fact": "I heard c", "trigger": "c", "gated_from": "hard"}
    ]
    return case_data


@pytest.mark.parametrize("difficulty", list(Difficulty))
def test_case_for_difficulty_applies_settings(case_data: dict, difficulty: Difficulty) -> None:
    view = case_for_difficulty(Case.model_validate(case_data), difficulty)
    assert view.difficulty == difficulty
    assert view.questions_per_suspect == DIFFICULTY_SETTINGS[difficulty].questions_per_suspect


def test_lower_levels_drop_the_hard_content(case_data: dict) -> None:
    case = Case.model_validate(_hard_content(case_data))
    normal = case_for_difficulty(case, Difficulty.NORMAL)

    assert "fake" not in {clue.id for clue in normal.clues}
    assert normal.clues[1].refutes == []
    assert [text.object for text in normal.object_texts] == ["library.window"]
    assert normal.suspects[2].deflects_to == []
    assert normal.suspects[2].break_stages[0].unlocks == []


def test_hard_keeps_its_content_and_gates_testimonies(case_data: dict) -> None:
    case = Case.model_validate(_hard_content(case_data))
    hard = case_for_difficulty(case, Difficulty.HARD)

    assert "fake" in {clue.id for clue in hard.clues}
    assert hard.object_texts == []
    assert [d.suspect for d in hard.suspects[2].deflects_to] == ["i1"]
    assert hard.suspects[2].break_stages[0].unlocks == ["t2"]
    assert case_for_difficulty(hard, Difficulty.HARD) == hard


def test_lock_clue_must_exist_on_every_level(case_data: dict) -> None:
    case_data["clues"][0]["from_difficulty"] = "hard"
    with pytest.raises(ValidationError, match="must exist on every difficulty"):
        Case.model_validate(case_data)


def test_gated_testimony_cannot_also_be_unlocked(case_data: dict) -> None:
    case_data["suspects"][1]["testimonies"][0]["gated_from"] = "hard"
    with pytest.raises(ValidationError, match="gated_from is set"):
        Case.model_validate(case_data)


def test_portrait_needs_the_emotion_placeholder(case_data: dict) -> None:
    case_data["suspects"][0]["portrait"] = "portraits/c/c_calm.webp"
    with pytest.raises(ValidationError):
        Case.model_validate(case_data)

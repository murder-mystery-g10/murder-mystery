# Creating a new murder mystery case

A case is one JSON file in [the case library](../cases/README.md). Start from a
working example such as [The Second Wife](../cases/brad_1927.json) and use the
[case design rules](case-design.md) for clue counts and fairness requirements.

## Plan the story and portraits

1. Read the theme's `map.json`, `appearance.json` and room images. List the
   clickable object IDs, existing locks and visible details. IDs may describe
   a previous case (for example, `hall.victor_coat`), so use the established IDs
   and write new inspection text. Put new documents inside or alongside
   existing objects instead of adding visible props.
2. Decide the culprit, motive, method and chronology before drafting dialogue.
   Record who actually saw each event in `witnessed_by`, and which physical
   exhibits support it in `proven_by`. Distinguish what a clue establishes
   from what its reader might infer. In Brad, the 1918 certificate explains why
   Marta could not get a new inquiry; it does not prove how Elisabeta died.
3. Give each suspect a distinctive voice, an initial account and a believable
   private concern. For each innocent suspect, connect a real secret to a lie,
   an evidence-backed admission and a plausible deflection. Give the portrait
   artist each suspect's age, build, clothing, hair, distinguishing features and
   expression, with the same period, framing and style across the cast.
4. Generate or commission six matching WebP variants per suspect: `calm`,
   `nervous`, `angry`, `sad`, `arrogant` and `broken`. Coordinate framing and
   background with frontend (the current component keys out green backgrounds).
   Put the files under the theme's `portraits/<suspect>/` directory and set
   `portrait` to a theme-relative path such as
   `portraits/marta/marta_{emotion}.webp` once the complete set exists.
   Update descriptions, witness statements and costume clues to fit the final
   art. Leave the field unset while assets are pending. A mapped archetype
   reuses the theme portrait; use a distinct archetype if that would show a
   different character. Verify the frontend consumes the case portrait field.

## Build the playable case

1. Place independent physical evidence across rooms for the pillars of the
   solution. Count each clue by its primary type. Write what the player sees
   in `player_text` and the inference in `proves`. Use `refutes` to link each
   false lead to a physical refutation in another room. In Brad, the same
   signed treatment record refutes both the ordinary medication suspicion and
   the hard-only worksheet because it dates and explains both entries.
2. Write testimony facts with precise question triggers and link them to
   events the speaker witnessed. Keep lies, deflections and break admissions
   distinct. A break stage's outer trigger list represents alternatives; each
   inner list requires all its evidence. Put available evidence before the
   admissions and testimony it unlocks. Budget a separate question for a
   newly available testimony when the break prompt and testimony trigger are
   different. Brad's hard witnesses each need one pressure clue and one
   follow-up question to place Marta on the tea route.
3. Assign rooms so everyone starts with somewhere open, nobody can collect
   all four pillars alone, and at least one lock requires cross-player
   cooperation. Trace access from open rooms to each mandatory clue and verify
   who can collect each piece and who can enter the unlocked room. For Brad,
   the armchair key opens the bedroom, the kitchen board key opens the guest
   room, and the kitchen notebook and bedroom photograph together identify
   the greenhouse code for players assigned there.
4. Use one case file. `case_for_difficulty` applies
   `DIFFICULTY_SETTINGS` and filters clues and deflections by
   `from_difficulty`. Hard can add a second false lead per innocent and gate
   selected testimony with `gated_from: "hard"`, which adds it to the first
   break stage at that difficulty. Do not duplicate that unlock manually.
   Keep lock clues available on every level, and keep at least one reachable
   trigger alternative for every stage on every level. Count physical clues
   per room after filtering; plan hard-only slots before filling rooms.
5. Add a case-specific `object_texts` entry for every non-clue object. A
   higher-difficulty clue may replace its fallback, as Brad's greenhouse
   workbench does on hard. A clue present on every difficulty cannot overlap
   an object text. Check the visible object as well as its identifier.
6. Supply four distinct motive options and four distinct method options. Set
   the correct ID in each and make sure the physical exhibits distinguish
   them. Explain the solution, secrets and misleading exhibits in the final
   reveal. Build a route to the solution from collected evidence without
   requiring a confession.

## Validate and playtest

From the repository root, synchronize the locked workspace and validate the
case. Replace the filename for a different case. The validator checks its
automatic rules against all three difficulty views and reports any failing
levels. It does not check every narrative or access rule.

```bash
uv sync --locked --all-packages
uv run --package ai-service python -c "import sys; from pathlib import Path; from shared_schemas.case import Case; from ai_service.validation import build_validation_report; r = build_validation_report(Case.model_validate_json(Path(sys.argv[1]).read_bytes())); print('valid' if r.valid else 'INVALID'); [print(i.rule, i.message) for i in r.issues]; sys.exit(not r.valid)" cases/brad_1927.json
```

Walk the three filtered cases separately. Compare the union of active clue
objects and fallback objects to the map. Count each room's clues, trace key
and code dependencies, and find an independent cross-room refutation for
every active false lead. Then walk each suspect's evidence and testimony
sequence within that difficulty's question budget. Verify the accusation
from the players' evidence and confirm all six files for any portrait path.

Run the local checks in [CI](../.github/workflows/ci.yml):

```bash
uv run ruff check .
uv run ruff format --check .
uv run pytest shared/schemas
uv run pytest ai-service
uv run pytest backend
(
  cd frontend
  npm ci
  git status --short
  npm run gen:contracts
  git status --short
  git diff --exit-code -- src/contracts
  npm run lint
  npm run format:check
  npm test
  npm run build
)
```

CI also builds the three service images. With a local Docker daemon, use
`docker compose build` and follow the [local setup](../README.md) to start the
stack. In the lobby, select the case and select the difficulty when the
lobby supports it. At the current baseline, the lobby starts the case at
its stored default; use the filtered views to verify the other levels
locally until a difficulty selector is available. In solo mode, inspect
the rooms, open the locks, obtain the gated testimony and submit the
accusation. In a four-player run, check that each player can contribute and
has to share evidence, especially before opening the greenhouse. Check the
displayed title, year and portraits, and replay the reference case after any
shared asset integration. Keep a record of difficulty, discoveries,
interrogation behavior and the final outcome.

If a new case is missing from the lobby, check backend startup logs. The
backend can silently omit invalid cases from the lobby: it logs and skips
files that fail schema parsing or are rejected by `/validate`, and retries
when the AI service or database is unavailable. Also check the cases
directory, the filename and case ID, and the `GET /api/cases` response.
For a difficulty-only failure, inspect the filtered clues and stable trigger
alternatives. A passing schema check alone does not verify map IDs, a
playable lock route, or that a model gives the right testimony at the right
time.

## Completion checklist

- [ ] Truth, witnesses, suspect accounts and final reveal agree.
- [ ] All map objects are covered and every false lead has a cross-room refutation.
- [ ] Every difficulty passes validation and has a reachable evidence and lock route.
- [ ] Breaks and gated testimonies fit each difficulty's question budget.
- [ ] Portrait sets are complete, match the text and display for the correct suspects.
- [ ] Local CI checks pass without unexpected generated contract changes.
- [ ] The case appears in the lobby and a full game has been played.

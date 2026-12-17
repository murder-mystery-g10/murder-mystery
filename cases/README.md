# Cases

The library of ready-to-play cases, one JSON file per case. Every file follows the case schema
(`shared_schemas.case.Case`, exported to [docs/contracts/case.schema.json](../docs/contracts/case.schema.json))
and passes the checklist in [docs/case-design.md](../docs/case-design.md).

The backend loads these cases, and the host picks one in the lobby.

- [Death at Vornicu Manor](vornicu_1926.json)
- [The Second Wife](brad_1927.json)

`ai-service/tests/test_cases.py` checks that every file here matches the schema.
See the [case creation pipeline](../docs/case-pipeline.md) to add another case.
The AI team authors and validates the cases.

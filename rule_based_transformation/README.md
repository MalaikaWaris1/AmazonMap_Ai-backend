# Rule-Based Transformation (SRS 4.6)

Converts AI suggestions into exact Amazon-style values using fixed, versioned rules for units, allowed values, price and field formats. It contains no model calls, no randomness and no network access, so the same mapping and rule set always give the same result.

Pure Python 3.10+, standard library only.

## SRS 4.6.2 to code

| SRS stimulus / response | Where it happens |
|---|---|
| AI mapping completes -> engine loads the mapping and the active rule set | `RuleEngine.from_registry()` loads the active rule set, `engine.transform(mapping)` takes the mapping |
| A rule applies -> engine converts the value and logs original value, new value, rule name | each change is a `ChangeLogEntry(field, rule_name, original_value, new_value)` in `result.changes` |

## Use

```python
from rule_based_transformation import transform_mapping

result = transform_mapping(ai_mapping)   # active rule set from rulesets/manifest.json
result.data                              # transformed listing (input is never modified)
result.changes                           # what changed: original value, new value, rule name
result.warnings                          # values no rule could handle (left as the AI wrote them)
result.rule_set_version                  # store this with the listing for traceability
```

For a batch (e.g. the 200 test products): `RuleEngine.from_registry().transform_many(list_of_mappings)`.

Command line:

```
python -m rule_based_transformation examples/sample_mapping.json -o out.json --log changes.json
```

## Rule sets and versions

```
rulesets/
    manifest.json            {"active_version": "1.0.0"}
    ruleset_1.0.0.json
```

Never edit a released rule set. Copy it to `ruleset_1.1.0.json`, change it, then set `active_version` in the manifest. Rolling back is changing that one line. Every rule set is validated when loaded; a bad rule raises `RuleSetError` before any product is processed.

Each rule has a `name`, a `type`, the `fields` it applies to, and `params`. Field paths are dotted (`item_dimensions.length`), and `*` matches every list item (`bullet_point.*`, `attributes.item_name.*.value`). A field the AI did not produce is skipped silently. Rules run in file order. Set `"enabled": false` to switch one off.

| type | what it does | main params |
|---|---|---|
| `unit_conversion` | reads `"1,2 kg"` or `{"value": 900, "unit": "g"}`, outputs `{"value", "unit"}` in the target unit | `category` (weight/length/volume), `target_unit`, `precision`, `assume_unit` |
| `allowed_values` | maps spellings to an allowed value (case, spacing, `-`/`_` ignored) | `allowed`, `synonyms`, `on_unmatched` (`keep` or `default`), `default` |
| `price_format` | parses `"$1,299.50"`, `"1.299,50 EUR"`, `"Rs. 1,200"`; rounds half-up; outputs `{"value", "currency"}` | `precision`, `default_currency`, `allowed_currencies`, `currency_aliases` |
| `field_format` | ordered text ops: `strip_html`, `collapse_whitespace`, `trim`, `upper`, `lower`, `title_case`, `max_length`, `remove_chars`, `regex_replace` | `ops` |

New rule types can be added with `register_handler(name, validate, apply)` without touching the engine.

## Behaviour worth knowing

- A value already in the right form is not logged as a change.
- Running the engine on its own output changes nothing (idempotent). The tests check this.
- A value a rule cannot handle ("5 parsecs", a price of "free") is left as the AI wrote it and reported in `result.warnings`. It never stops the batch.
- Number parsing: `1,299.50` and `1.299,50` both work. A lone comma followed by exactly three digits is read as thousands (`1,299` is 1299); otherwise it is a decimal comma (`2,5` is 2.5).
- `$` is read as USD unless you override it in `currency_aliases`.
- The change log has no timestamp, to keep results identical across runs. Add one where you store the log.

## Needs your team's input

`rulesets/ruleset_1.0.0.json` is a starter. The target units (pounds, inches), allowed department/condition/country values, price currencies and length limits are placeholders. Replace them with the taxonomy your team agrees on (and with whatever the SRS says about these fields) before using the output.

## Tests

```
python -m unittest discover -s rule_based_transformation/tests -t .
```

(run from the folder that contains `rule_based_transformation/`)

import copy
import json
import tempfile
import unittest
from pathlib import Path

from rule_based_transformation import (
    RuleEngine,
    RuleSetError,
    RuleSetRegistry,
    parse_rule_set,
    register_handler,
    transform_mapping,
)
from rule_based_transformation.handlers import HANDLERS, Outcome

SAMPLE = Path(__file__).resolve().parent.parent / "examples" / "sample_mapping.json"


def make_rule_set(*rules, version="1.0.0"):
    return parse_rule_set({"name": "test", "version": version, "rules": list(rules)})


UPPER = {"name": "shout", "type": "field_format", "fields": ["title"], "params": {"ops": [{"op": "upper"}]}}


class EngineBehaviourTests(unittest.TestCase):
    def test_logs_original_value_new_value_and_rule_name(self):
        result = RuleEngine(make_rule_set(UPPER)).transform({"title": "abc"})
        self.assertEqual(result.data, {"title": "ABC"})
        self.assertEqual(len(result.changes), 1)
        change = result.changes[0]
        self.assertEqual(
            change.to_dict(),
            {"field": "title", "rule_name": "shout", "original_value": "abc", "new_value": "ABC"},
        )
        self.assertEqual(result.rule_set_version, "1.0.0")

    def test_value_already_conforming_is_not_logged(self):
        result = RuleEngine(make_rule_set(UPPER)).transform({"title": "ABC"})
        self.assertEqual(result.changes, [])

    def test_input_is_never_modified(self):
        mapping = json.loads(SAMPLE.read_text())
        before = copy.deepcopy(mapping)
        transform_mapping(mapping)
        self.assertEqual(mapping, before)

    def test_deterministic_same_input_same_output(self):
        mapping = json.loads(SAMPLE.read_text())
        runs = [transform_mapping(mapping).to_dict() for _ in range(5)]
        self.assertTrue(all(r == runs[0] for r in runs))

    def test_idempotent_second_pass_changes_nothing(self):
        first = transform_mapping(json.loads(SAMPLE.read_text()))
        second = transform_mapping(first.data)
        self.assertEqual(second.data, first.data)
        self.assertEqual(second.changes, [])
        self.assertEqual(second.warnings, [])

    def test_sample_mapping_end_to_end(self):
        result = transform_mapping(json.loads(SAMPLE.read_text()))
        d = result.data
        self.assertEqual(d["item_name"], "Nike Air Zoom Pegasus Running Shoes for Men (Black)")
        self.assertEqual(d["bullet_point"], ["Breathable mesh upper", "Cushioned midsole for all-day comfort"])
        self.assertEqual(d["item_weight"], {"value": 2.65, "unit": "pounds"})
        self.assertEqual(d["item_dimensions"]["height"], {"value": 12, "unit": "inches"})
        self.assertEqual(d["list_price"], {"value": 1299.5, "currency": "USD"})
        self.assertEqual((d["department"], d["condition_type"], d["country_of_origin"]), ("mens", "new_new", "PK"))
        self.assertEqual(len(result.changes), 14)
        self.assertEqual(result.warnings, [])

    def test_wildcards_reach_into_amazon_style_lists(self):
        rules = make_rule_set({
            "name": "names", "type": "field_format",
            "fields": ["attributes.item_name.*.value"], "params": {"ops": [{"op": "trim"}]},
        })
        mapping = {"attributes": {"item_name": [{"value": " A ", "language_tag": "en_US"},
                                                {"value": " B ", "language_tag": "en_GB"}]}}
        result = RuleEngine(rules).transform(mapping)
        self.assertEqual([i["value"] for i in result.data["attributes"]["item_name"]], ["A", "B"])
        self.assertEqual([c.field for c in result.changes],
                         ["attributes.item_name[0].value", "attributes.item_name[1].value"])

    def test_missing_fields_are_skipped_quietly(self):
        result = RuleEngine(make_rule_set(UPPER)).transform({"other": "x"})
        self.assertEqual((result.changes, result.warnings), ([], []))

    def test_unhandled_value_is_kept_and_reported_not_raised(self):
        rules = make_rule_set({"name": "w", "type": "unit_conversion", "fields": ["weight"],
                               "params": {"category": "weight", "target_unit": "kg"}})
        result = RuleEngine(rules).transform({"weight": "a lot"})
        self.assertEqual(result.data, {"weight": "a lot"})
        self.assertEqual(result.changes, [])
        self.assertEqual(result.warnings[0].rule_name, "w")
        self.assertEqual(result.warnings[0].field, "weight")

    def test_rules_run_in_rule_set_order(self):
        strip = {"name": "strip", "type": "field_format", "fields": ["t"], "params": {"ops": [{"op": "trim"}]}}
        up = {"name": "up", "type": "field_format", "fields": ["t"], "params": {"ops": [{"op": "upper"}]}}
        result = RuleEngine(make_rule_set(strip, up)).transform({"t": " a "})
        self.assertEqual([c.rule_name for c in result.changes], ["strip", "up"])
        self.assertEqual(result.changes[1].original_value, "a")

    def test_disabled_rule_does_not_run(self):
        result = RuleEngine(make_rule_set({**UPPER, "enabled": False})).transform({"title": "abc"})
        self.assertEqual(result.data, {"title": "abc"})

    def test_handler_crash_becomes_a_warning(self):
        def boom(value, params):
            raise RuntimeError("kaput")

        register_handler("test_boom", lambda name, params: params, boom)
        self.addCleanup(HANDLERS.pop, "test_boom")
        rules = make_rule_set({"name": "b", "type": "test_boom", "fields": ["x"]})
        result = RuleEngine(rules).transform({"x": 1})
        self.assertEqual(result.data, {"x": 1})
        self.assertIn("kaput", result.warnings[0].message)

    def test_custom_handler(self):
        register_handler("test_double", lambda name, params: params, lambda v, p: Outcome(v * 2))
        self.addCleanup(HANDLERS.pop, "test_double")
        rules = make_rule_set({"name": "d", "type": "test_double", "fields": ["n"]})
        self.assertEqual(RuleEngine(rules).transform({"n": 4}).data, {"n": 8})

    def test_batch(self):
        results = RuleEngine(make_rule_set(UPPER)).transform_many([{"title": "a"}, {"title": "b"}])
        self.assertEqual([r.data["title"] for r in results], ["A", "B"])

    def test_log_is_json_serialisable(self):
        result = transform_mapping(json.loads(SAMPLE.read_text()))
        json.dumps(result.to_dict())


class RuleSetValidationTests(unittest.TestCase):
    def bad(self, document):
        with self.assertRaises(RuleSetError):
            parse_rule_set(document)

    def test_structural_errors(self):
        self.bad([])
        self.bad({"rules": [UPPER]})                                   # no version
        self.bad({"version": "1", "rules": []})                        # no rules
        self.bad({"version": "1", "rules": [UPPER, UPPER]})            # duplicate name
        self.bad({"version": "1", "rules": [{**UPPER, "type": "magic"}]})
        self.bad({"version": "1", "rules": [{**UPPER, "fields": []}]})
        self.bad({"version": "1", "rules": [{**UPPER, "fields": ["a..b"]}]})
        self.bad({"version": "1", "rules": [{**UPPER, "enabled": "yes"}]})
        self.bad({"version": "1", "rules": [{**UPPER, "params": {"ops": [{"op": "nope"}]}}]})

    def test_shipped_rule_set_is_valid(self):
        engine = RuleEngine.from_registry()
        self.assertEqual(engine.rule_set.version, "1.0.0")
        self.assertGreater(len(engine.rule_set.rules), 0)


class RegistryTests(unittest.TestCase):
    def write_set(self, directory, version, op="upper"):
        doc = {"name": "t", "version": version, "rules": [
            {"name": "r", "type": "field_format", "fields": ["t"], "params": {"ops": [{"op": op}]}}]}
        (Path(directory) / f"ruleset_{version}.json").write_text(json.dumps(doc))

    def test_manifest_picks_the_active_version_and_rollback_is_one_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.write_set(tmp, "1.0.0", "upper")
            self.write_set(tmp, "1.10.0", "lower")
            self.write_set(tmp, "1.2.0", "trim")
            manifest = Path(tmp) / "manifest.json"
            registry = RuleSetRegistry(tmp)

            self.assertEqual(registry.available_versions(), ["1.0.0", "1.2.0", "1.10.0"])

            manifest.write_text(json.dumps({"active_version": "1.10.0"}))
            result = RuleEngine.from_registry(tmp).transform({"t": "Ab"})
            self.assertEqual((result.data["t"], result.rule_set_version), ("ab", "1.10.0"))

            manifest.write_text(json.dumps({"active_version": "1.0.0"}))
            result = RuleEngine.from_registry(tmp).transform({"t": "Ab"})
            self.assertEqual((result.data["t"], result.rule_set_version), ("AB", "1.0.0"))

    def test_explicit_version_overrides_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.write_set(tmp, "1.0.0", "upper")
            self.write_set(tmp, "2.0.0", "lower")
            (Path(tmp) / "manifest.json").write_text(json.dumps({"active_version": "1.0.0"}))
            result = RuleEngine.from_registry(tmp, version="2.0.0").transform({"t": "Ab"})
            self.assertEqual(result.data["t"], "ab")

    def test_missing_manifest_missing_file_and_mislabelled_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(RuleSetError):
                RuleSetRegistry(tmp).load()
            (Path(tmp) / "manifest.json").write_text(json.dumps({"active_version": "9.9.9"}))
            with self.assertRaises(RuleSetError):
                RuleSetRegistry(tmp).load()
            self.write_set(tmp, "1.0.0")
            (Path(tmp) / "ruleset_3.0.0.json").write_text((Path(tmp) / "ruleset_1.0.0.json").read_text())
            with self.assertRaises(RuleSetError):
                RuleSetRegistry(tmp).load("3.0.0")  # file says 1.0.0 inside

    def test_broken_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "manifest.json").write_text(json.dumps({"active_version": "1.0.0"}))
            (Path(tmp) / "ruleset_1.0.0.json").write_text("{not json")
            with self.assertRaises(RuleSetError):
                RuleSetRegistry(tmp).load()


if __name__ == "__main__":
    unittest.main()

import unittest

from rule_based_transformation.errors import RuleSetError
from rule_based_transformation.handlers import HANDLERS, parse_decimal


def run(rule_type, params, value, name="t"):
    handler = HANDLERS[rule_type]
    return handler.apply(value, handler.validate(name, params))


class ParseDecimalTests(unittest.TestCase):
    def test_number_styles(self):
        cases = {
            "1,299.50": "1299.50",
            "1.299,50": "1299.50",
            "1,234,567.89": "1234567.89",
            "1.234.567,89": "1234567.89",
            "2,5": "2.5",
            "12,50": "12.50",
            "1,299": "1299",
            "2.5": "2.5",
            "1.234.567": "1234567",
            "7.": "7",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(str(parse_decimal(text)), expected)

    def test_rejects_garbage(self):
        for text in ["abc", "", "1,23.4,5", "-5"]:
            with self.subTest(text=text):
                self.assertIsNone(parse_decimal(text))


class UnitConversionTests(unittest.TestCase):
    weight = {"category": "weight", "target_unit": "pounds", "precision": 2}

    def test_string_dict_and_comma_decimal(self):
        self.assertEqual(run("unit_conversion", self.weight, "1,2 kg").value, {"value": 2.65, "unit": "pounds"})
        self.assertEqual(run("unit_conversion", self.weight, "2.5lbs").value, {"value": 2.5, "unit": "pounds"})
        self.assertEqual(
            run("unit_conversion", self.weight, {"unit": "g", "value": 900}).value,
            {"unit": "pounds", "value": 1.98},
        )

    def test_extra_keys_are_kept(self):
        out = run("unit_conversion", self.weight, {"value": 1, "unit": "kg", "note": "x"}).value
        self.assertEqual(out["note"], "x")

    def test_oz_means_ounces_for_weight_and_fluid_ounces_for_volume(self):
        w = run("unit_conversion", {"category": "weight", "target_unit": "grams", "precision": 2}, "1 oz").value
        v = run("unit_conversion", {"category": "volume", "target_unit": "milliliters", "precision": 1}, "1 oz").value
        self.assertEqual(w, {"value": 28.35, "unit": "grams"})
        self.assertEqual(v, {"value": 29.6, "unit": "milliliters"})

    def test_length_symbols(self):
        p = {"category": "length", "target_unit": "centimeters", "precision": 1}
        self.assertEqual(run("unit_conversion", p, '10"').value, {"value": 25.4, "unit": "centimeters"})

    def test_half_up_rounding(self):
        p = {"category": "length", "target_unit": "meters", "precision": 2}
        self.assertEqual(run("unit_conversion", p, "1005 mm").value["value"], 1.01)

    def test_bare_number_needs_assume_unit(self):
        self.assertIsNotNone(run("unit_conversion", self.weight, 5).warning)
        p = {**self.weight, "assume_unit": "kg"}
        self.assertEqual(run("unit_conversion", p, 1).value, {"value": 2.2, "unit": "pounds"})

    def test_bad_values_come_back_unchanged_with_warning(self):
        for bad in ["heavy", "5 parsecs", {"value": "abc", "unit": "kg"}, {"value": -1, "unit": "kg"}, True, [1]]:
            with self.subTest(bad=bad):
                outcome = run("unit_conversion", self.weight, bad)
                self.assertEqual(outcome.value, bad)
                self.assertIsNotNone(outcome.warning)

    def test_tiny_value_that_rounds_to_zero_warns(self):
        self.assertIsNotNone(run("unit_conversion", self.weight, "1 mg").warning)

    def test_none_is_ignored(self):
        outcome = run("unit_conversion", self.weight, None)
        self.assertIsNone(outcome.value)
        self.assertIsNone(outcome.warning)

    def test_invalid_params(self):
        for params in [
            {"category": "speed", "target_unit": "kph"},
            {"category": "weight", "target_unit": "furlongs"},
            {"category": "weight", "target_unit": "kg", "precision": 9},
            {"category": "weight", "target_unit": "kg", "assume_unit": "stone"},
        ]:
            with self.subTest(params=params), self.assertRaises(RuleSetError):
                HANDLERS["unit_conversion"].validate("t", params)


class AllowedValuesTests(unittest.TestCase):
    params = {
        "allowed": ["mens", "baby-boys", "PK"],
        "synonyms": {"mens": ["Men", "men's"], "baby-boys": ["baby boy"], "PK": ["Pakistan"]},
    }

    def test_synonyms_case_and_separators(self):
        for raw, expected in [("Men", "mens"), ("  MEN'S ", "mens"), ("Baby Boys", "baby-boys"),
                              ("baby_boy", "baby-boys"), ("pakistan", "PK"), ("mens", "mens")]:
            with self.subTest(raw=raw):
                self.assertEqual(run("allowed_values", self.params, raw).value, expected)

    def test_unmatched_is_kept_with_warning(self):
        outcome = run("allowed_values", self.params, "Robots")
        self.assertEqual(outcome.value, "Robots")
        self.assertIn("not an allowed value", outcome.warning)

    def test_unmatched_default(self):
        p = {**self.params, "on_unmatched": "default", "default": "mens"}
        outcome = run("allowed_values", p, "Robots")
        self.assertEqual(outcome.value, "mens")
        self.assertIsNotNone(outcome.warning)

    def test_numbers_match_as_text(self):
        p = {"allowed": ["8", "9"]}
        self.assertEqual(run("allowed_values", p, 8).value, "8")
        self.assertEqual(run("allowed_values", p, 9.0).value, "9")

    def test_invalid_params(self):
        for params in [
            {},
            {"allowed": []},
            {"allowed": ["a"], "synonyms": {"b": ["x"]}},
            {"allowed": ["a", "b"], "synonyms": {"a": ["x"], "b": ["X"]}},  # same spelling, two targets
            {"allowed": ["a"], "on_unmatched": "default"},
            {"allowed": ["a"], "on_unmatched": "guess"},
        ]:
            with self.subTest(params=params), self.assertRaises(RuleSetError):
                HANDLERS["allowed_values"].validate("t", params)


class PriceFormatTests(unittest.TestCase):
    params = {"precision": 2, "default_currency": "USD", "allowed_currencies": ["USD", "PKR", "EUR"],
              "currency_aliases": {"rs": "PKR"}}

    def test_string_forms(self):
        cases = {
            "$1,299.50": {"value": 1299.5, "currency": "USD"},
            "PKR 12,500": {"value": 12500, "currency": "PKR"},
            "Rs. 1,200": {"value": 1200, "currency": "PKR"},
            "1.299,50 EUR": {"value": 1299.5, "currency": "EUR"},
            "19.99": {"value": 19.99, "currency": "USD"},
            "€5": {"value": 5, "currency": "EUR"},
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(run("price_format", self.params, raw).value, expected)

    def test_half_up_rounding_uses_exact_decimals(self):
        self.assertEqual(run("price_format", self.params, "10.005").value["value"], 10.01)
        self.assertEqual(run("price_format", self.params, 0.285).value["value"], 0.29)

    def test_dict_input_keeps_extra_keys_and_normalizes_currency(self):
        out = run("price_format", self.params, {"value": "49.999", "currency": "usd", "tax": "incl"}).value
        self.assertEqual(out, {"value": 50, "currency": "USD", "tax": "incl"})

    def test_without_default_currency_a_bare_number_stays_a_number(self):
        p = {"precision": 2}
        self.assertEqual(run("price_format", p, "19.999").value, 20)

    def test_disallowed_currency_warns_but_normalizes(self):
        outcome = run("price_format", self.params, "£10")
        self.assertEqual(outcome.value, {"value": 10, "currency": "GBP"})
        self.assertIn("not in the allowed list", outcome.warning)

    def test_bad_prices_come_back_unchanged_with_warning(self):
        for bad in ["free", "-$5", "approx $5", "", {"currency": "USD"}, True, [5]]:
            with self.subTest(bad=bad):
                outcome = run("price_format", self.params, bad)
                self.assertEqual(outcome.value, bad)
                self.assertIsNotNone(outcome.warning)

    def test_invalid_params(self):
        for params in [{"precision": 7}, {"default_currency": "DOLLARS"}, {"allowed_currencies": []},
                       {"currency_aliases": {"rs": "RUPEES"}}]:
            with self.subTest(params=params), self.assertRaises(RuleSetError):
                HANDLERS["price_format"].validate("t", params)


class FieldFormatTests(unittest.TestCase):
    def ops(self, *ops):
        return {"ops": list(ops)}

    def test_strip_html_and_whitespace(self):
        p = self.ops({"op": "strip_html"}, {"op": "collapse_whitespace"}, {"op": "trim"})
        out = run("field_format", p, "<p>Soft<br/>cotton &amp; wool</p>  <b>blend</b>").value
        self.assertEqual(out, "Soft cotton & wool blend")

    def test_less_than_sign_is_not_a_tag(self):
        p = self.ops({"op": "strip_html"})
        self.assertEqual(run("field_format", p, "under 5 <10 items").value, "under 5 <10 items")

    def test_title_case(self):
        p = self.ops({"op": "title_case", "preserve_words": ["USB", "LED"]})
        cases = {
            "the best usb-c cable for men's phones": "The Best USB-C Cable for Men's Phones",
            "NIKE AIR ZOOM": "Nike Air Zoom",
            "apple iPhone 15 case (black)": "Apple iPhone 15 Case (Black)",
            "4K led tv - 55 inch": "4K LED Tv - 55 Inch",
            "t-shirt of cotton": "T-Shirt of Cotton",
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(run("field_format", p, raw).value, expected)

    def test_max_length_cuts_at_a_word(self):
        p = self.ops({"op": "max_length", "length": 14})
        self.assertEqual(run("field_format", p, "Cotton shirt for summer").value, "Cotton shirt")
        self.assertEqual(run("field_format", p, "Cotton shirts, long").value, "Cotton shirts")  # boundary lands on a space

    def test_max_length_hard_cut(self):
        p = self.ops({"op": "max_length", "length": 5, "at_word_boundary": False})
        self.assertEqual(run("field_format", p, "abcdefgh").value, "abcde")

    def test_remove_chars_and_regex(self):
        p = self.ops({"op": "remove_chars", "chars": "™®©"},
                     {"op": "regex_replace", "pattern": r"\bfree shipping\b", "replacement": "", "flags": "i"},
                     {"op": "collapse_whitespace"}, {"op": "trim"})
        self.assertEqual(run("field_format", p, "Acme® Mug FREE SHIPPING ™").value, "Acme Mug")

    def test_case_ops(self):
        self.assertEqual(run("field_format", self.ops({"op": "upper"}), "abc").value, "ABC")
        self.assertEqual(run("field_format", self.ops({"op": "lower"}), "ABC").value, "abc")

    def test_non_text_is_left_alone_with_warning(self):
        outcome = run("field_format", self.ops({"op": "trim"}), 42)
        self.assertEqual(outcome.value, 42)
        self.assertIsNotNone(outcome.warning)

    def test_invalid_params(self):
        for params in [
            {}, {"ops": []}, {"ops": [{"op": "shout"}]}, {"ops": [{"op": "max_length"}]},
            {"ops": [{"op": "max_length", "length": 0}]}, {"ops": [{"op": "remove_chars"}]},
            {"ops": [{"op": "regex_replace", "pattern": "("}]},
            {"ops": [{"op": "title_case", "preserve_words": "USB"}]},
        ]:
            with self.subTest(params=params), self.assertRaises(RuleSetError):
                HANDLERS["field_format"].validate("t", params)


if __name__ == "__main__":
    unittest.main()

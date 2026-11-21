# Rule-Based Transformation — Node.js + Express 5

JavaScript/Node.js conversion of the original Python rule-based transformation package. It retains the versioned JSON rulesets, deterministic transformation engine, field-path wildcards, change logs, warnings, batch support, and the four built-in rule types. Express 5 exposes the engine as an HTTP API.

## Requirements
- Node.js 18 or newer
- npm

## Install and run
```bash
npm install
npm start
```
The API listens on `http://localhost:3000` by default. Set `PORT` to change the port and `RULES_DIR` to use another ruleset directory.

## API endpoints

### Health
`GET /health`

### Active and available rule sets
`GET /api/rulesets`

### Transform one product
`POST /api/transform`

You may send the mapping directly:
```json
{ "item_name": "  NIKE running shoes  " }
```
Or wrap it with an optional version:
```json
{ "mapping": { "item_name": "  NIKE running shoes  " }, "rule_set_version": "1.0.0" }
```
A specific version can also be selected with `?version=1.0.0`.

Response shape:
```json
{
  "data": { "item_name": "Nike Running Shoes" },
  "rule_set": { "name": "amazon-us-listing-rules", "version": "1.0.0" },
  "changes": [],
  "warnings": []
}
```

### Transform a batch
`POST /api/transform/batch`
```json
{
  "mappings": [
    { "item_name": "NIKE shoes" },
    { "item_name": "ADIDAS shoes" }
  ]
}
```

## Command line
```bash
npm run transform -- examples/sample_mapping.json -o output.json --log changes.json
```

## Use as a module
```js
const { transformMapping, RuleEngine } = require('./src');
const result = transformMapping({ item_name: '  NIKE shoes  ' });
console.log(result.data, result.changes, result.warnings);

const engine = RuleEngine.fromRegistry();
const batch = engine.transformMany([{ item_name: 'NIKE shoes' }]);
```

## Rule types
- `unit_conversion`: deterministic weight, length, and volume conversions. Uses exact decimal arithmetic with half-up rounding.
- `allowed_values`: maps spelling/case/spacing variants to configured canonical values.
- `price_format`: parses common decimal/thousands separators and currency labels/symbols.
- `field_format`: ordered operations including HTML stripping, whitespace cleanup, case conversion, title case, max length, character removal, and regex replacement.

Rule files remain in `rulesets/`. The active version is selected by `rulesets/manifest.json`. Do not edit a released ruleset in place; add a new version and update the manifest.

## Tests
```bash
npm test
```

## Important notes
The original Python README describes the shipped units, allowed values, currencies, and length limits as starter placeholders that require agreement with the project team/Amazon taxonomy. This conversion preserves those starter values; it does not claim they are final Amazon requirements. No AI/LLM calls or Amazon API calls are made by this module.

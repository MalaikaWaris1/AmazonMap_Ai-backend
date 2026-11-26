import * as amazonService from "./amazonService.js";

export const VALIDATION_SCHEMA_VERSION = "2020-09-01-v1.0";

// Marketplace-specific currency & rules
const MARKETPLACE_CONFIG = {
    ATVPDKIKX0DER: { name: "Amazon US", currency: "USD", minPrice: 0.01 },
    A1F83G8C2ARO7P: { name: "Amazon UK", currency: "GBP", minPrice: 0.01 },
    A1PA6795UKMFR9: { name: "Amazon DE", currency: "EUR", minPrice: 0.01 },
    A21TJRUUN4KGV: { name: "Amazon IN", currency: "INR", minPrice: 1.0 },
};

// Amazon Product-Type Definitions (Required fields, Types, Formats, Allowed Values & Conditional Rules)
const PRODUCT_TYPE_SCHEMAS = {
    DEFAULT: {
        requiredFields: ["item_name", "brand", "product_description", "standard_price", "quantity", "main_image_url"],
        fieldRules: {
            item_name: {
                type: "string",
                minLength: 5,
                maxLength: 200,
                disallowPlaceholders: ["untitled", "n/a", "unknown"],
            },
            brand: {
                type: "string",
                minLength: 2,
                maxLength: 50,
                disallowPlaceholders: ["standard vendor/generic", "n/a", "unknown", "null"],
            },
            product_description: {
                type: "string",
                minLength: 20,
                maxLength: 2000,
            },
            standard_price: {
                type: "number",
                min: 0.01,
            },
            quantity: {
                type: "number",
                min: 0,
            },
            main_image_url: {
                type: "string",
                pattern: /^https?:\/\/.+\.(jpg|jpeg|png|webp)(\?.*)?$/i,
                patternHint: "Must be a valid HTTPS image URL ending in .jpg, .jpeg, .png, or .webp",
            },
            condition_type: {
                type: "string",
                allowedValues: ["new_new", "used_like_new", "used_very_good", "used_good", "refurbished"],
            },
            bullet_points: {
                type: "array",
                maxItems: 5,
                recommendedMinItems: 3,
            },
            external_product_id: {
                type: "string",
                pattern: /^(\d{8}|\d{12}|\d{13}|\d{14})$/,
                patternHint: "Must be a valid 8, 12 (UPC), 13 (EAN), or 14 (GTIN) digit numeric barcode",
            },
        },
        // FR-VAL-003: Conditional Rules (Field B required/constrained when Field A has a specific value)
        conditionalRules: [
            {
                id: "COND_BATTERY_DETAILS",
                triggerField: "is_batteries_required",
                condition: (val) => val === true || val === "true",
                requiredFields: ["battery_type", "number_of_batteries"],
                reason: "Because 'is_batteries_required' is set to true, Amazon requires battery specifications.",
                suggestedFix: "Provide valid 'battery_type' (e.g., lithium_ion) and 'number_of_batteries'.",
            },
            {
                id: "COND_USED_CONDITION_NOTE",
                triggerField: "condition_type",
                condition: (val) => val && val !== "new_new",
                requiredFields: ["condition_note"],
                reason: "Items not in 'new_new' condition must include a condition description.",
                suggestedFix: "Add a clear 'condition_note' describing the item's physical state.",
            },
            {
                id: "COND_BRANDED_GTIN",
                triggerField: "brand",
                condition: (val) => typeof val === "string" && val.trim() !== "" && val.toLowerCase() !== "generic",
                requiredFields: ["external_product_id"],
                reason: "Branded products (non-Generic) require a valid UPC/EAN/GTIN barcode.",
                suggestedFix: "Enter a valid 12-digit UPC or 13-digit EAN in 'external_product_id', or set brand to 'Generic' if GTIN-exempt.",
            },
        ],
    },
    SHIRT: {
        extends: "DEFAULT",
        requiredFields: ["size", "color", "material_type", "department_name"],
        fieldRules: {
            department_name: {
                type: "string",
                allowedValues: ["mens", "womens", "boys", "girls", "unisex-adult"],
            },
        },
        conditionalRules: [],
    },
    SHOES: {
        extends: "DEFAULT",
        requiredFields: ["size", "color", "material_type", "outer_material_type"],
        fieldRules: {},
        conditionalRules: [],
    },
    ELECTRONICS: {
        extends: "DEFAULT",
        requiredFields: ["model_number", "manufacturer"],
        fieldRules: {},
        conditionalRules: [
            {
                id: "COND_ELEC_VOLTAGE",
                triggerField: "power_source_type",
                condition: (val) => val === "corded_electric",
                requiredFields: ["voltage"],
                reason: "Corded electronic devices require voltage rating for safety compliance.",
                suggestedFix: "Specify 'voltage' (e.g., 110V or 220V).",
            },
        ],
    },
};

// Helper: Merge base schema with product-type specific schema
const getResolvedSchema = (productType) => {
    const base = PRODUCT_TYPE_SCHEMAS.DEFAULT;
    const specific = PRODUCT_TYPE_SCHEMAS[productType?.toUpperCase()] || {};

    return {
        requiredFields: Array.from(new Set([...base.requiredFields, ...(specific.requiredFields || [])])),
        fieldRules: { ...base.fieldRules, ...(specific.fieldRules || {}) },
        conditionalRules: [...base.conditionalRules, ...(specific.conditionalRules || [])],
    };
};

// Helper: Check if value is empty
const isEmptyValue = (val) => {
    if (val === undefined || val === null) return true;
    if (typeof val === "string" && val.trim() === "") return true;
    if (Array.isArray(val) && val.length === 0) return true;
    return false;
};

/**
 * FR-VAL-008: Optional Amazon SP-API Sandbox Schema / Definitions Check
 * Separates Amazon API responses from local validation issues.
 */
const fetchAmazonSandboxSchemaIssues = async (productType, marketplaceId) => {
    const amazonIssues = [];

    // Agar sandbox credentials configured nahi hain toh skip karein
    if (!process.env.AMAZON_REFRESH_TOKEN || !process.env.AMAZON_CLIENT_ID) {
        return amazonIssues;
    }

    try {
        const { accessToken } = await amazonService.getGlobalAccessToken();
        const baseUrl = amazonService.getAmazonBaseUrl();
        const url = `${baseUrl}/definitions/2020-09-01/productTypes/${encodeURIComponent(productType)}?marketplaceIds=${marketplaceId}`;

        const response = await fetch(url, {
            method: "GET",
            headers: {
                "x-amz-access-token": accessToken,
                "Content-Type": "application/json",
            },
        });

        if (!response.ok && response.status === 404) {
            amazonIssues.push({
                field: "productType",
                severity: "warning",
                ruleCode: "AMAZON_PTD_NOT_FOUND",
                reason: `Amazon SP-API did not recognize product type '${productType}' for marketplace ${marketplaceId}.`,
                suggestedFix: "Verify the Amazon Product Type category or map to a supported Amazon category (e.g., SHIRT, SHOES, ELECTRONICS).",
                dependentFields: [],
            });
        }
    } catch (error) {
        // Network ya sandbox throttle ki surat mein local pipeline block na ho, sirf warning log ho
        amazonIssues.push({
            field: "system_amazon_api",
            severity: "warning",
            ruleCode: "AMAZON_SANDBOX_UNREACHABLE",
            reason: `Amazon Sandbox definition check could not complete (${error.message}). Local schema rules were enforced.`,
            suggestedFix: "Re-run validation once Amazon SP-API sandbox connection is active.",
            dependentFields: [],
        });
    }

    return amazonIssues;
};

/**
 * CORE VALIDATION ENGINE (FR-VAL-001 through FR-VAL-008)
 */
export const validateCandidatePayload = async ({
    candidatePayload = {},
    productType = "DEFAULT",
    marketplaceId = "ATVPDKIKX0DER",
    aiConfidenceScores = {}, // Intentionally ignored for pass/fail (FR-VAL-007)
    checkAmazonApi = false,
}) => {
    // FR-VAL-007: Explicitly ensure AI confidence score is NEVER used to bypass validation
    void aiConfidenceScores;

    const localIssues = [];
    const schema = getResolvedSchema(productType);
    const marketConfig = MARKETPLACE_CONFIG[marketplaceId] || MARKETPLACE_CONFIG.ATVPDKIKX0DER;

    // 1. Check Marketplace Currency Alignment (FR-VAL-002)
    if (candidatePayload.currency && candidatePayload.currency !== marketConfig.currency) {
        localIssues.push({
            field: "currency",
            severity: "error",
            ruleCode: "MARKETPLACE_CURRENCY_MISMATCH",
            reason: `${marketConfig.name} (${marketplaceId}) requires currency '${marketConfig.currency}', but '${candidatePayload.currency}' was provided.`,
            suggestedFix: `Convert price to ${marketConfig.currency} and set currency to '${marketConfig.currency}'.`,
            dependentFields: ["standard_price"],
        });
    }

    // 2. Check All Required Fields (FR-VAL-002)
    for (const reqField of schema.requiredFields) {
        const val = candidatePayload[reqField];
        if (isEmptyValue(val)) {
            localIssues.push({
                field: reqField,
                severity: "error",
                ruleCode: "REQUIRED_FIELD_MISSING",
                reason: `Required attribute '${reqField}' is missing or empty for product type '${productType}'.`,
                suggestedFix: `Provide a valid value for '${reqField}' before approving this listing.`,
                dependentFields: [],
            });
        }
    }

    // 3. Check Data Types, Formats, Lengths, and Allowed Enum Values (FR-VAL-002 & FR-VAL-004)
    for (const [field, rules] of Object.entries(schema.fieldRules)) {
        const val = candidatePayload[field];

        // Non-blocking warning if bullet points are fewer than recommended
        if (field === "bullet_points" && Array.isArray(val) && val.length > 0 && val.length < rules.recommendedMinItems) {
            localIssues.push({
                field,
                severity: "warning",
                ruleCode: "SUBOPTIMAL_BULLET_POINTS",
                reason: `Only ${val.length} bullet point(s) provided. Amazon listings perform best with at least ${rules.recommendedMinItems} bullet points.`,
                suggestedFix: "Add at least 3 descriptive feature bullet points.",
                dependentFields: [],
            });
        }

        if (isEmptyValue(val)) continue; // Already caught by requiredFields if mandatory

        // Type validation
        if (rules.type === "number" && (typeof val !== "number" || Number.isNaN(val))) {
            localIssues.push({
                field,
                severity: "error",
                ruleCode: "INVALID_DATA_TYPE",
                reason: `Attribute '${field}' must be a valid number, received '${typeof val}'.`,
                suggestedFix: `Enter a numeric value for '${field}' without currency symbols or text.`,
                dependentFields: [],
            });
            continue;
        }

        if (rules.type === "string" && typeof val !== "string") {
            localIssues.push({
                field,
                severity: "error",
                ruleCode: "INVALID_DATA_TYPE",
                reason: `Attribute '${field}' must be text (string).`,
                suggestedFix: `Convert '${field}' into plain text.`,
                dependentFields: [],
            });
            continue;
        }

        if (rules.type === "array" && !Array.isArray(val)) {
            localIssues.push({
                field,
                severity: "error",
                ruleCode: "INVALID_DATA_TYPE",
                reason: `Attribute '${field}' must be a list/array of items.`,
                suggestedFix: `Format '${field}' as a list of entries.`,
                dependentFields: [],
            });
            continue;
        }

        // Numeric range check
        if (rules.type === "number" && rules.min !== undefined && val < rules.min) {
            localIssues.push({
                field,
                severity: "error",
                ruleCode: "VALUE_BELOW_MINIMUM",
                reason: `Attribute '${field}' value (${val}) must be at least ${rules.min}.`,
                suggestedFix: `Update '${field}' to a value greater than or equal to ${rules.min}.`,
                dependentFields: [],
            });
        }

        // String length & placeholder check
        if (rules.type === "string") {
            const trimmed = val.trim();

            if (rules.minLength && trimmed.length < rules.minLength) {
                localIssues.push({
                    field,
                    severity: "error",
                    ruleCode: "STRING_TOO_SHORT",
                    reason: `Attribute '${field}' is too short (${trimmed.length} chars). Minimum required is ${rules.minLength} characters.`,
                    suggestedFix: `Expand '${field}' to at least ${rules.minLength} meaningful characters.`,
                    dependentFields: [],
                });
            }

            if (rules.maxLength && trimmed.length > rules.maxLength) {
                localIssues.push({
                    field,
                    severity: "error",
                    ruleCode: "STRING_EXCEEDS_MAX_LENGTH",
                    reason: `Attribute '${field}' exceeds Amazon's limit of ${rules.maxLength} characters (current: ${trimmed.length}).`,
                    suggestedFix: `Shorten '${field}' to ${rules.maxLength} characters or fewer.`,
                    dependentFields: [],
                });
            }

            if (rules.disallowPlaceholders && rules.disallowPlaceholders.includes(trimmed.toLowerCase())) {
                localIssues.push({
                    field,
                    severity: "error",
                    ruleCode: "PLACEHOLDER_VALUE_NOT_ALLOWED",
                    reason: `Attribute '${field}' contains a generic placeholder ('${val}') which Amazon rejects.`,
                    suggestedFix: `Replace '${val}' with the actual ${field.replace("_", " ")} of the product.`,
                    dependentFields: [],
                });
            }

            if (rules.pattern && !rules.pattern.test(trimmed)) {
                localIssues.push({
                    field,
                    severity: "error",
                    ruleCode: "INVALID_FORMAT",
                    reason: `Attribute '${field}' format is invalid. ${rules.patternHint || ""}`,
                    suggestedFix: rules.patternHint || `Correct the format of '${field}'.`,
                    dependentFields: [],
                });
            }

            if (rules.allowedValues && !rules.allowedValues.includes(trimmed)) {
                localIssues.push({
                    field,
                    severity: "error",
                    ruleCode: "INVALID_ALLOWED_VALUE",
                    reason: `Value '${val}' is not allowed for '${field}'. Allowed values: ${rules.allowedValues.join(", ")}.`,
                    suggestedFix: `Select one of the valid options: ${rules.allowedValues.join(", ")}.`,
                    dependentFields: [],
                });
            }
        }

        // Array max items check
        if (rules.type === "array" && rules.maxItems && val.length > rules.maxItems) {
            localIssues.push({
                field,
                severity: "error",
                ruleCode: "ARRAY_EXCEEDS_MAX_ITEMS",
                reason: `Attribute '${field}' has ${val.length} items, exceeding Amazon's maximum of ${rules.maxItems}.`,
                suggestedFix: `Trim '${field}' down to ${rules.maxItems} items.`,
                dependentFields: [],
            });
        }
    }

    // 4. Evaluate Conditional Rules (FR-VAL-003)
    for (const condRule of schema.conditionalRules) {
        const triggerVal = candidatePayload[condRule.triggerField];
        if (condRule.condition(triggerVal)) {
            for (const depField of condRule.requiredFields) {
                if (isEmptyValue(candidatePayload[depField])) {
                    localIssues.push({
                        field: depField,
                        severity: "error",
                        ruleCode: condRule.id,
                        reason: condRule.reason,
                        suggestedFix: condRule.suggestedFix,
                        dependentFields: [condRule.triggerField, ...condRule.requiredFields],
                    });
                }
            }
        }
    }

    // 5. Optional Amazon SP-API Sandbox Check (FR-VAL-008)
    const amazonIssues = checkAmazonApi
        ? await fetchAmazonSandboxSchemaIssues(productType, marketplaceId)
        : [];

    // 6. Aggregate Counts & Final Gate Decision (FR-VAL-004 & FR-VAL-005)
    const allIssues = [...localIssues, ...amazonIssues];
    const blockingErrorCount = allIssues.filter((i) => i.severity === "error").length;
    const warningCount = allIssues.filter((i) => i.severity === "warning").length;
    const isValid = blockingErrorCount === 0;
    const statusOutcome = isValid ? "READY_FOR_REVIEW" : "VALIDATION_FAILED";

    return {
        isValid,
        statusOutcome,
        schemaVersion: VALIDATION_SCHEMA_VERSION,
        marketplaceId,
        productType,
        localIssues,
        amazonIssues,
        blockingErrorCount,
        warningCount,
        validatedAt: new Date(),
    };
};
import crypto from "crypto";
import * as amazonService from "./amazonService.js";

const MARKETPLACE_DEFAULTS = {
  ATVPDKIKX0DER: { languageTag: "en_US", currency: "USD" }, // US
  A2EUQ1WTGCTBG2: { languageTag: "en_CA", currency: "CAD" }, // CA
  A1F83G8C2ARO7P: { languageTag: "en_GB", currency: "GBP" }, // UK
  A1PA6795UKMFR9: { languageTag: "de_DE", currency: "EUR" }, // DE
  A13V1IB3VIYZZH: { languageTag: "fr_FR", currency: "EUR" }, // FR
  APJ6JRA9NG5V4: { languageTag: "it_IT", currency: "EUR" }, // IT
  A1RKKUPIHCS9HS: { languageTag: "es_ES", currency: "EUR" }, // ES
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSandboxBaseUrl(baseUrl) {
  return /sandbox\.sellingpartnerapi/i.test(String(baseUrl || ""));
}

function isTimeoutError(error) {
  const name = String(error?.name || "");
  const message = String(error?.message || "");
  const causeCode = String(error?.cause?.code || "");
  const causeMsg = String(error?.cause?.message || "");
  return (
    name === "TimeoutError" ||
    name === "AbortError" ||
    /timeout|aborted/i.test(message) ||
    /timeout|aborted/i.test(causeMsg) ||
    /ETIMEDOUT|TIMEOUT/i.test(causeCode)
  );
}

function isTransientNetworkError(error) {
  if (isTimeoutError(error)) return true;
  const text = `${error?.message || ""} ${error?.cause?.code || ""} ${
    error?.cause?.message || ""
  }`.toLowerCase();
  return (
    text.includes("fetch failed") ||
    text.includes("econnreset") ||
    text.includes("econnrefused") ||
    text.includes("socket hang up") ||
    text.includes("und_err") ||
    text.includes("network")
  );
}

function formatErrorMessage(error) {
  const base = String(error?.message || "Unknown network error").trim();
  const causeCode = error?.cause?.code;
  if (causeCode && !base.includes(causeCode)) {
    return `${base} (${causeCode})`;
  }
  return base;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function executeSpApiRequest({
  url,
  method = "GET",
  body = null,
  timeoutMs = 20000,
  maxAttempts = 2,
}) {
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const { accessToken } = await amazonService.getGlobalAccessToken();
      const options = {
        method,
        headers: {
          "x-amz-access-token": accessToken,
          "Content-Type": "application/json",
        },
      };
      if (body !== null && body !== undefined) {
        options.body = JSON.stringify(body);
      }

      const response = await fetchWithTimeout(url, options, timeoutMs);

      if (
        (response.status === 429 || response.status >= 500) &&
        attempt < maxAttempts - 1
      ) {
        await sleep(1200);
        continue;
      }

      return response;
    } catch (error) {
      lastError = error;
      if (isTransientNetworkError(error) && attempt < maxAttempts - 1) {
        await sleep(1200);
        continue;
      }
      throw error;
    }
  }

  throw lastError || new Error("SP-API request failed after retries.");
}

function normalizeSpApiIssues(data, fallbackCode = "AMAZON_SP_API_ERROR") {
  const issues = [];

  if (Array.isArray(data?.issues)) {
    for (const i of data.issues) {
      const attrName = i?.attributeNames?.[0] || i?.attributeName || "general";
      issues.push({
        code: String(i?.code || fallbackCode),
        attributeName: attrName,
        severity: String(i?.severity || "ERROR").toUpperCase(),
        message: String(
          i?.message || "Amazon returned an issue for this listing."
        ),
        suggestedFix:
          attrName !== "general"
            ? `Review '${attrName}', re-validate, and re-approve before resubmitting.`
            : "Review the flagged detail, re-validate, and approve again.",
      });
    }
  }

  if (Array.isArray(data?.errors)) {
    for (const e of data.errors) {
      issues.push({
        code: String(e?.code || fallbackCode),
        attributeName: e?.details ? "request" : "general",
        severity: "ERROR",
        message:
          [e?.message, e?.details].filter(Boolean).join(" — ") ||
          "Amazon SP-API rejected the request.",
        suggestedFix:
          "Check your Amazon SP-API credentials, Seller ID, or payload details and try again.",
      });
    }
  }

  return issues;
}

function isStaticSandboxMismatch(httpStatus, data) {
  if (httpStatus === 404) return true;
  if (httpStatus !== 400) return false;
  const text = JSON.stringify(data || {}).toLowerCase();
  return (
    text.includes("could not find matching") ||
    (text.includes("sandbox") && text.includes("match"))
  );
}

const STATIC_SANDBOX_GET_ISSUE_CODES = new Set([
  "90220",
  "18027",
  "99300",
  "18155",
  "18742",
]);

function isStaticSandboxSampleIssues(errors = []) {
  return (
    errors.length > 0 &&
    errors.every((issue) =>
      STATIC_SANDBOX_GET_ISSUE_CODES.has(String(issue?.code || "").trim())
    )
  );
}

const WEIGHT_UNIT_MAP = {
  g: "grams",
  gram: "grams",
  grams: "grams",
  kg: "kilograms",
  kilogram: "kilograms",
  kilograms: "kilograms",
  oz: "ounces",
  ounce: "ounces",
  ounces: "ounces",
  lb: "pounds",
  lbs: "pounds",
  pound: "pounds",
  pounds: "pounds",
};

function parseItemWeight(rawWeight) {
  if (!rawWeight) return null;

  if (typeof rawWeight === "object" && "value" in rawWeight) {
    const val = Number(rawWeight.value);
    const unit = WEIGHT_UNIT_MAP[String(rawWeight.unit || "").trim().toLowerCase()];
    if (Number.isFinite(val) && val > 0 && unit) {
      return { value: val, unit };
    }
    return null;
  }

  const match = String(rawWeight)
    .trim()
    .match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)$/);
  if (!match) return null;

  const val = Number(match[1]);
  const unit = WEIGHT_UNIT_MAP[match[2].toLowerCase()];
  if (Number.isFinite(val) && val > 0 && unit) {
    return { value: val, unit };
  }
  return null;
}

function parseOfferPrice(rawPrice) {
  let raw = rawPrice;
  let currency = null;

  if (rawPrice && typeof rawPrice === "object" && "value" in rawPrice) {
    raw = rawPrice.value;
    currency = rawPrice.currency || null;
  }

  if (raw === null || raw === undefined || String(raw).trim() === "") {
    return { amount: NaN, currency };
  }

  const cleaned =
    typeof raw === "number" ? raw : Number(String(raw).replace(/[^0-9.-]/g, ""));

  return { amount: cleaned, currency };
}

function getRuntimeEnv() {
  const sellerId = String(
    process.env.AMAZON_SELLER_ID || "A2SANDBOXSELLER1"
  ).trim();
  const baseUrl = String(amazonService.getAmazonBaseUrl() || "").replace(
    /\/+$/,
    ""
  );
  const envFlag = String(process.env.AMAZON_ENV || "").trim().toLowerCase();
  const isSandboxEnv = envFlag === "sandbox" || isSandboxBaseUrl(baseUrl);
  const allowFallback =
    String(process.env.ALLOW_SANDBOX_FALLBACK || "").trim().toLowerCase() ===
    "true";

  return { sellerId, baseUrl, isSandboxEnv, allowFallback };
}

/**
- FR-LIST-002: Build official Amazon SP-API Listings Items v2021-08-01 payload
- from the exact seller-approved candidatePayload.
 */
export const buildSpApiListingPayload = ({
  approvedPayload = {},
  productType = "PRODUCT",
  marketplaceId = "ATVPDKIKX0DER",
}) => {
  const defaults = MARKETPLACE_DEFAULTS[marketplaceId] || {
    languageTag: "en_US",
    currency: "USD",
  };
  const languageTag = defaults.languageTag;

  const { amount: priceAmount, currency: priceCurrency } = parseOfferPrice(
    approvedPayload.standard_price
  );
  const currency =
    priceCurrency || approvedPayload.currency || defaults.currency;

  const rawQty = approvedPayload.quantity;
  const parsedQty =
    rawQty === null || rawQty === undefined || String(rawQty).trim() === ""
      ? 0
      : Number(rawQty);

  const attributes = {
    condition_type: [
      {
        value: String(approvedPayload.condition_type || "new_new").trim(),
        marketplace_id: marketplaceId,
      },
    ],
    fulfillment_availability: [
      {
        fulfillment_channel_code: "DEFAULT",
        quantity: Number.isFinite(parsedQty) ? Math.max(0, parsedQty) : 0,
        marketplace_id: marketplaceId,
      },
    ],
  };

  if (approvedPayload.item_name) {
    attributes.item_name = [
      {
        value: String(approvedPayload.item_name).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.brand) {
    attributes.brand = [
      {
        value: String(approvedPayload.brand).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.product_description) {
    attributes.product_description = [
      {
        value: String(approvedPayload.product_description).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (Number.isFinite(priceAmount) && priceAmount > 0) {
    attributes.purchasable_offer = [
      {
        currency,
        our_price: [
          {
            schedule: [
              {
                value_with_tax: Number(priceAmount.toFixed(2)),
              },
            ],
          },
        ],
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.main_image_url) {
    attributes.main_product_image_locator = [
      {
        media_location: String(approvedPayload.main_image_url).trim(),
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (
    approvedPayload.condition_note &&
    String(approvedPayload.condition_type || "new_new").toLowerCase() !==
      "new_new"
  ) {
    attributes.condition_note = [
      {
        value: String(approvedPayload.condition_note).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (Array.isArray(approvedPayload.bullet_points)) {
    const cleanBullets = approvedPayload.bullet_points
      .map((bp) => String(bp || "").trim())
      .filter(Boolean);
    if (cleanBullets.length > 0) {
      attributes.bullet_point = cleanBullets.map((bp) => ({
        value: bp,
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      }));
    }
  }

  const rawId = String(approvedPayload.external_product_id || "").trim();
  if (rawId) {
    if (rawId.toUpperCase() === "EXEMPT") {
      attributes.supplier_declared_has_product_identifier_exemption = [
        { value: true, marketplace_id: marketplaceId },
      ];
    } else {
      const digits = rawId.replace(/\D/g, "") || rawId;
      const idType =
        digits.length === 13 ? "ean" : digits.length === 14 ? "gtin" : "upc";
      attributes.externally_assigned_product_identifier = [
        {
          type: idType,
          value: digits,
          marketplace_id: marketplaceId,
        },
      ];
    }
  }

  if (approvedPayload.country_of_origin) {
    attributes.country_of_origin = [
      {
        value: String(approvedPayload.country_of_origin).trim().toUpperCase(),
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.color) {
    attributes.color = [
      {
        value: String(approvedPayload.color).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.size) {
    attributes.size = [
      {
        value: String(approvedPayload.size).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.material_type) {
    attributes.material = [
      {
        value: String(approvedPayload.material_type).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.department_name) {
    attributes.department = [
      {
        value: String(approvedPayload.department_name).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.model_number) {
    attributes.model_number = [
      {
        value: String(approvedPayload.model_number).trim(),
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (approvedPayload.manufacturer) {
    attributes.manufacturer = [
      {
        value: String(approvedPayload.manufacturer).trim(),
        language_tag: languageTag,
        marketplace_id: marketplaceId,
      },
    ];
  }

  const parsedWeight = parseItemWeight(approvedPayload.item_weight);
  if (parsedWeight) {
    attributes.item_weight = [
      {
        value: parsedWeight.value,
        unit: parsedWeight.unit,
        marketplace_id: marketplaceId,
      },
    ];
  }

  if (
    approvedPayload.number_of_items !== undefined &&
    approvedPayload.number_of_items !== null &&
    String(approvedPayload.number_of_items).trim() !== ""
  ) {
    const parsedItems = Number(approvedPayload.number_of_items);
    if (Number.isFinite(parsedItems) && parsedItems > 0) {
      attributes.number_of_items = [
        {
          value: Math.round(parsedItems),
          marketplace_id: marketplaceId,
        },
      ];
    }
  }

  return {
    productType: String(productType || "PRODUCT").toUpperCase(),
    requirements: "LISTING",
    attributes,
  };
};

/**
- Submit Listing to Amazon SP-API Sandbox
- (PUT /listings/2021-08-01/items/{sellerId}/{sku})
 */
export const submitToAmazonSpApiSandbox = async ({
  sku,
  marketplaceId,
  spApiPayload,
}) => {
  const { sellerId, baseUrl, isSandboxEnv, allowFallback } = getRuntimeEnv();

  try {
    const url = `${baseUrl}/listings/2021-08-01/items/${encodeURIComponent(
      sellerId
    )}/${encodeURIComponent(sku)}?marketplaceIds=${encodeURIComponent(
      marketplaceId
    )}`;

    const response = await executeSpApiRequest({
      url,
      method: "PUT",
      body: spApiPayload,
      timeoutMs: 20000,
      maxAttempts: 2,
    });

    const data = await response.json().catch(() => ({}));
    const allIssues = normalizeSpApiIssues(data, `HTTP_${response.status}`);
    const errorIssues = allIssues.filter((i) => i.severity === "ERROR");
    const warningIssues = allIssues.filter((i) => i.severity !== "ERROR");

    // 1. HTTP 2xx from Amazon SP-API
    if (response.ok) {
      const spApiStatus = String(data.status || "ACCEPTED").toUpperCase();
      const submissionId =
        data.submissionId ||
        `AMZ-SBX-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;

      // Amazon SP-API returns HTTP 200 even when status === "INVALID"
      if (spApiStatus === "INVALID" || errorIssues.length > 0) {
        return {
          accepted: false,
          retryable: false,
          mode: "sp_api_sandbox",
          httpStatus: response.status,
          spApiStatus,
          spApiSubmissionId: submissionId,
          issues:
            errorIssues.length > 0
              ? errorIssues
              : [
                  {
                    code: "SP_API_INVALID",
                    attributeName: "general",
                    severity: "ERROR",
                    message:
                      "Amazon SP-API Sandbox marked this submission as INVALID.",
                    suggestedFix:
                      "Review the listing fields, re-validate, and approve again.",
                  },
                ],
          warnings: warningIssues,
          responseMessage: `Amazon SP-API Sandbox rejected the listing (${spApiStatus}, HTTP ${
            response.status
          }) with ${errorIssues.length || 1} error(s).`,
          rawResponse: data,
          sandboxMeta: {
            mode: "sp_api_sandbox",
            httpStatus: response.status,
            spApiStatus,
            warningCount: warningIssues.length,
          },
        };
      }

      return {
        accepted: true,
        retryable: false,
        mode: "sp_api_sandbox",
        httpStatus: response.status,
        spApiStatus,
        spApiSubmissionId: submissionId,
        issues: [],
        warnings: warningIssues,
        responseMessage:
          warningIssues.length > 0
            ? `Accepted by Amazon SP-API Sandbox (HTTP ${response.status}, ${spApiStatus}) with ${warningIssues.length} warning(s). Awaiting processing result.`
            : `Accepted by Amazon SP-API Sandbox (HTTP ${response.status}, ${spApiStatus}). Awaiting processing result.`,
        rawResponse: data,
        sandboxMeta: {
          mode: "sp_api_sandbox",
          httpStatus: response.status,
          spApiStatus,
          warningCount: warningIssues.length,
        },
      };
    }

    // 2. Non-2xx: fallback transparently only for static sandbox mismatch or explicit env flag
    if (
      allowFallback ||
      (isSandboxEnv && isStaticSandboxMismatch(response.status, data))
    ) {
      const reason =
        errorIssues[0]?.message ||
        `HTTP ${response.status} from sandbox endpoint`;
      return {
        accepted: true,
        retryable: false,
        mode: "sandbox_fallback",
        httpStatus: response.status,
        spApiStatus: "SIMULATED_ACCEPTED",
        spApiSubmissionId: `AMZ-SBX-${crypto
          .randomBytes(6)
          .toString("hex")
          .toUpperCase()}`,
        issues: [],
        warnings: [],
        responseMessage: `Sandbox fallback active (SP-API returned HTTP ${response.status}: ${reason}). Simulated submission queued for processing.`,
        rawResponse: data,
        sandboxMeta: {
          mode: "sandbox_fallback",
          httpStatus: response.status,
          spApiStatus: "SIMULATED_ACCEPTED",
          fallbackReason: reason,
        },
      };
    }

    // 3. Transient or credential errors: keep listing APPROVED so seller can retry cleanly
    const isTransientOrAuth =
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      response.status >= 500;

    return {
      accepted: false,
      retryable: isTransientOrAuth,
      mode: "sp_api_sandbox",
      httpStatus: response.status,
      spApiStatus: isTransientOrAuth ? "RETRY_LATER" : "ERROR",
      spApiSubmissionId: `AMZ-ERR-${crypto
        .randomBytes(4)
        .toString("hex")
        .toUpperCase()}`,
      issues:
        errorIssues.length > 0
          ? errorIssues
          : [
              {
                code: `HTTP_${response.status}`,
                attributeName: isTransientOrAuth ? "connection" : "general",
                severity: "ERROR",
                message: `Amazon SP-API Sandbox rejected the request with HTTP ${response.status}.`,
                suggestedFix:
                  response.status === 401 || response.status === 403
                    ? "Verify AMAZON_SELLER_ID, LWA client/refresh token, and SP-API role permissions."
                    : isTransientOrAuth
                    ? "Amazon returned a temporary error. Wait a moment and retry submission."
                    : "Review the payload, re-validate, and approve again.",
              },
            ],
      warnings: warningIssues,
      responseMessage:
        errorIssues[0]?.message ||
        `Amazon SP-API Sandbox returned HTTP ${response.status}.`,
      rawResponse: data,
      sandboxMeta: {
        mode: "sp_api_sandbox",
        httpStatus: response.status,
        spApiStatus: isTransientOrAuth ? "RETRY_LATER" : "ERROR",
        warningCount: warningIssues.length,
      },
    };
  } catch (error) {
    const errText = formatErrorMessage(error);
    const timedOut = isTimeoutError(error);

    if (allowFallback) {
      return {
        accepted: true,
        retryable: false,
        mode: "sandbox_fallback",
        httpStatus: null,
        spApiStatus: "SIMULATED_ACCEPTED",
        spApiSubmissionId: `AMZ-SBX-${crypto
          .randomBytes(6)
          .toString("hex")
          .toUpperCase()}`,
        issues: [],
        warnings: [],
        responseMessage: `Sandbox fallback active (connection issue: ${errText}). Simulated submission queued for processing.`,
        rawResponse: { sandboxMode: true, error: errText },
        sandboxMeta: {
          mode: "sandbox_fallback",
          httpStatus: null,
          spApiStatus: "SIMULATED_ACCEPTED",
          fallbackReason: errText,
        },
      };
    }

    // Do not force ACTION_REQUIRED on a timeout or network drop
    return {
      accepted: false,
      retryable: true,
      mode: "sp_api_error",
      httpStatus: timedOut ? 504 : 502,
      spApiStatus: timedOut ? "TIMEOUT" : "CONNECTION_ERROR",
      spApiSubmissionId: null,
      issues: [
        {
          code: timedOut ? "SP_API_TIMEOUT" : "SP_API_CONNECTION_ERROR",
          attributeName: "connection",
          severity: "ERROR",
          message: timedOut
            ? `Submission to Amazon SP-API Sandbox timed out: ${errText}`
            : `Could not connect to Amazon SP-API Sandbox: ${errText}`,
          suggestedFix:
            "Listing stays APPROVED. Retry submission in a moment, or verify LWA/network connectivity.",
        },
      ],
      warnings: [],
      responseMessage: timedOut
        ? `Amazon SP-API Sandbox timed out (${errText}). Listing is still APPROVED — click Submit to retry.`
        : `Amazon SP-API Sandbox connection failed (${errText}). Listing is still APPROVED — click Submit to retry.`,
      rawResponse: { error: errText },
      sandboxMeta: {
        mode: "sp_api_error",
        httpStatus: timedOut ? 504 : 502,
        spApiStatus: timedOut ? "TIMEOUT" : "CONNECTION_ERROR",
      },
    };
  }
};

/**
- Poll Amazon SP-API Sandbox for Processing Result
- (GET /listings/2021-08-01/items/{sellerId}/{sku})
 */
export const checkAmazonProcessingResult = async ({ job, approvedPayload }) => {
  const { sellerId, baseUrl, isSandboxEnv, allowFallback } = getRuntimeEnv();

  // Preserve any real ERROR issues already returned during PUT submission
  const storedErrors = Array.isArray(job.amazonIssues)
    ? job.amazonIssues.filter(
        (i) => String(i?.severity || "").toUpperCase() === "ERROR"
      )
    : [];
  if (storedErrors.length > 0) {
    return {
      finalStatus: "ACTION_REQUIRED",
      retryable: false,
      mode: "sp_api_sandbox",
      httpStatus: null,
      responseMessage: `Amazon reported ${storedErrors.length} error(s) requiring action.`,
      issues: storedErrors,
      sandboxMeta: {
        mode: "sp_api_sandbox",
        httpStatus: null,
        spApiStatus: "INVALID",
      },
    };
  }

  let channelMode = "sp_api_sandbox";
  let httpStatus = null;
  let warnings = [];
  let fallbackNote = "";

  try {
    const url = `${baseUrl}/listings/2021-08-01/items/${encodeURIComponent(
      sellerId
    )}/${encodeURIComponent(job.sku)}?marketplaceIds=${encodeURIComponent(
      job.marketplaceId
    )}&includedData=summaries,issues`;

    const response = await executeSpApiRequest({
      url,
      method: "GET",
      timeoutMs: 20000,
      maxAttempts: 2,
    });

    httpStatus = response.status;
    const data = await response.json().catch(() => ({}));
    const allIssues = normalizeSpApiIssues(data, `HTTP_${response.status}`);
    const errors = allIssues.filter((i) => i.severity === "ERROR");
    warnings = allIssues.filter((i) => i.severity !== "ERROR");

    if (response.ok) {
      if (errors.length > 0) {
        if (isSandboxEnv && isStaticSandboxSampleIssues(errors)) {
          fallbackNote = `Static SP-API Sandbox returned ${errors.length} canned sample issue(s), ignored for sandbox processing check.`;
        } else {
          return {
            finalStatus: "ACTION_REQUIRED",
            retryable: false,
            mode: "sp_api_sandbox",
            httpStatus,
            responseMessage: `Amazon SP-API Sandbox returned ${errors.length} catalog error(s) requiring seller action.`,
            issues: errors,
            sandboxMeta: {
              mode: "sp_api_sandbox",
              httpStatus,
              spApiStatus: "ACTION_REQUIRED",
              warningCount: warnings.length,
            },
          };
        }
      }
    } else if (
      allowFallback ||
      (isSandboxEnv && isStaticSandboxMismatch(response.status, data))
    ) {
      channelMode = "sandbox_fallback";
      fallbackNote = `SP-API GET returned HTTP ${response.status}; completed via sandbox check.`;
    } else if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      response.status >= 500
    ) {
      // Transient or credential failure — keep PROCESSING, do not force re-validation
      return {
        finalStatus: "PROCESSING",
        retryable: true,
        mode: "sp_api_sandbox",
        httpStatus,
        responseMessage:
          errorMessageWithStatus(errors, response.status) ||
          `Amazon SP-API Sandbox returned HTTP ${response.status}. Listing is still processing — click Check Processing Result to retry.`,
        issues: [],
        sandboxMeta: {
          mode: "sp_api_sandbox",
          httpStatus,
          spApiStatus: "RETRY_LATER",
        },
      };
    } else {
      return {
        finalStatus: "ACTION_REQUIRED",
        retryable: false,
        mode: "sp_api_sandbox",
        httpStatus,
        responseMessage:
          errors[0]?.message ||
          `Amazon SP-API Sandbox status check failed (HTTP ${response.status}).`,
        issues:
          errors.length > 0
            ? errors
            : [
                {
                  code: `HTTP_${response.status}`,
                  attributeName: "status_check",
                  severity: "ERROR",
                  message: `Could not verify processing result on Amazon SP-API Sandbox (HTTP ${response.status}).`,
                  suggestedFix:
                    "Review the listing details, re-validate, and approve again.",
                },
              ],
        sandboxMeta: {
          mode: "sp_api_sandbox",
          httpStatus,
          spApiStatus: "ERROR",
        },
      };
    }
  } catch (error) {
    const errText = formatErrorMessage(error);
    const timedOut = isTimeoutError(error);

    if (allowFallback) {
      channelMode = "sandbox_fallback";
      fallbackNote = `SP-API status check unreachable (${errText}); completed via sandbox check.`;
    } else {
      // Keep listing in PROCESSING so seller can simply retry instead of reopening
      return {
        finalStatus: "PROCESSING",
        retryable: true,
        mode: "sp_api_error",
        httpStatus: timedOut ? 504 : 502,
        responseMessage: timedOut
          ? `Amazon SP-API Sandbox status check timed out (${errText}). Listing is still processing — click Check Processing Result to retry.`
          : `Could not poll Amazon SP-API Sandbox (${errText}). Listing is still processing — click Check Processing Result to retry.`,
        issues: [],
        sandboxMeta: {
          mode: "sp_api_error",
          httpStatus: timedOut ? 504 : 502,
          spApiStatus: timedOut ? "TIMEOUT" : "CONNECTION_ERROR",
        },
      };
    }
  }

  // Deterministic Sandbox Catalog Rules (for testing ACTION_REQUIRED cleanly)
  const detectedAmazonIssues = [];

  if (String(job.sku || "").toUpperCase().startsWith("ERR-")) {
    detectedAmazonIssues.push({
      code: "8541",
      attributeName: "sku",
      severity: "ERROR",
      message: `Amazon Catalog Conflict (Error 8541): SKU '${job.sku}' conflicts with an existing ASIN in marketplace ${job.marketplaceId}.`,
      suggestedFix:
        "Update SKU or product identifiers, re-validate, and approve again.",
    });
  }

  if (
    typeof approvedPayload?.item_name === "string" &&
    /replica|counterfeit|fake/i.test(approvedPayload.item_name)
  ) {
    detectedAmazonIssues.push({
      code: "90202",
      attributeName: "item_name",
      severity: "ERROR",
      message:
        "Amazon Policy Restriction (Error 90202): Product title contains restricted terms not permitted on Amazon.",
      suggestedFix:
        "Remove restricted keywords from Product Title, re-validate, and re-approve.",
    });
  }

  if (detectedAmazonIssues.length > 0) {
    return {
      finalStatus: "ACTION_REQUIRED",
      retryable: false,
      mode: channelMode,
      httpStatus,
      responseMessage: `Amazon processing completed with ${detectedAmazonIssues.length} issue(s). Action required.`,
      issues: detectedAmazonIssues,
      sandboxMeta: {
        mode: channelMode,
        httpStatus,
        spApiStatus: "ACTION_REQUIRED",
      },
    };
  }

  const baseSuccessMsg =
    channelMode === "sandbox_fallback"
      ? `Sandbox check succeeded — listing marked LISTED. ${fallbackNote}`
      : fallbackNote
      ? `Amazon SP-API Sandbox confirmed processing succeeded (HTTP ${
          httpStatus || 200
        }). Listing is now LISTED. (${fallbackNote})`
      : `Amazon SP-API Sandbox confirmed processing succeeded (HTTP ${
          httpStatus || 200
        }). Listing is now LISTED.`;

  return {
    finalStatus: "LISTED",
    retryable: false,
    mode: channelMode,
    httpStatus,
    responseMessage:
      warnings.length > 0
        ? `${baseSuccessMsg} (${warnings.length} non-blocking warning(s).)`
        : baseSuccessMsg,
    issues: warnings,
    sandboxMeta: {
      mode: channelMode,
      httpStatus,
      spApiStatus: "LISTED",
      warningCount: warnings.length,
    },
  };
};

function errorMessageWithStatus(errors, status) {
  if (errors?.[0]?.message) {
    return `Amazon SP-API Sandbox returned HTTP ${status}: ${errors[0].message} Listing is still processing — click Check Processing Result to retry.`;
  }
  return "";
}
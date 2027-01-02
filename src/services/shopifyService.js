const DEFAULT_SHOPIFY_API_VERSION = "2024-01";
const REQUEST_TIMEOUT_MS = 15000;
const MAX_LIMIT = 250;
const MAX_RETRIES = 2;

const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;
const NUMERIC_ID_RE = /^\d+$/;

// Reads env at call time so ESM import order never breaks dotenv loading
const getShopifyApiVersion = () => {
  const configured = String(process.env.SHOPIFY_API_VERSION || "").trim();
  return configured || DEFAULT_SHOPIFY_API_VERSION;
};

export const assertValidShopDomain = (shopDomain) => {
  const cleaned = String(shopDomain || "").trim().toLowerCase();
  if (!SHOP_DOMAIN_RE.test(cleaned)) {
    throw new Error("Invalid Shopify store domain.");
  }
  return cleaned;
};

export const assertValidProductId = (productId) => {
  const cleaned = String(productId || "").trim();
  if (!NUMERIC_ID_RE.test(cleaned)) {
    const err = new Error("Invalid Shopify product ID.");
    err.statusCode = 400;
    throw err;
  }
  return cleaned;
};

const clampLimit = (value, fallback = 50) => {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(num, MAX_LIMIT);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchWithTimeout = async (url, options, attempt = 0) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });

    if (response.status === 429 && attempt < MAX_RETRIES) {
      const retryAfterSec = Number.parseFloat(
        response.headers.get("Retry-After") || "1"
      );
      const waitMs = Math.min(Math.max(retryAfterSec * 1000, 500), 3000);
      await sleep(waitMs);
      return fetchWithTimeout(url, options, attempt + 1);
    }

    return response;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Shopify request timed out. Please try again.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
};

const readShopifyErrorDetail = async (response) => {
  const rawBody = await response.text().catch(() => "");
  if (!rawBody) return "No error body returned.";

  try {
    const parsed = JSON.parse(rawBody);
    if (typeof parsed?.errors === "string") return parsed.errors;
    if (Array.isArray(parsed?.errors)) {
      return parsed.errors
        .map((e) => e?.message || JSON.stringify(e))
        .join(" | ");
    }
    return parsed?.error_description || parsed?.error || rawBody.slice(0, 300);
  } catch {
    return rawBody.slice(0, 300);
  }
};

const createShopifyHttpError = (api, status, detail) => {
  const err = new Error(`Shopify ${api} request failed (${status}): ${detail}`);
  err.statusCode = status;
  if (
    status === 403 &&
    detail.toLowerCase().includes("non-expiring access tokens are no longer accepted")
  ) {
    err.code = "SHOPIFY_RECONNECT_REQUIRED";
  }
  return err;
};

// Server-side canonical mapping from Shopify's authoritative REST payload
export const extractCanonicalProductFields = (rawProduct, fallbackId) => {
  const variants = Array.isArray(rawProduct?.variants) ? rawProduct.variants : [];
  const firstVariant = variants[0] || {};
  const shopifyProductId = assertValidProductId(rawProduct?.id || fallbackId);

  const rawSku = String(firstVariant.sku || "").trim();
  const rawPrice = Number.parseFloat(firstVariant.price);
  const price = Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : 0;

  return {
    shopifyProductId,
    title: String(rawProduct?.title || "Untitled Product").trim(),
    sku: rawSku || "N/A",
    category: String(rawProduct?.product_type || "").trim() || "Uncategorized",
    inventory: Number.isFinite(Number(firstVariant.inventory_quantity))
      ? Number(firstVariant.inventory_quantity)
      : 0,
    price,
    imageUrl: rawProduct?.image?.src || rawProduct?.images?.[0]?.src || null,
  };
};

// 1. GRAPHQL: Live preview for All / Active / Latest with variables & pagination
export const getProductsFromShopify = async ({
  shopDomain,
  accessToken,
  scope = "all",
  limit = 50,
}) => {
  const validDomain = assertValidShopDomain(shopDomain);
  const apiVersion = getShopifyApiVersion();
  const safeScope = ["all", "active", "latest"].includes(scope) ? scope : "all";
  const targetCount = clampLimit(limit, safeScope === "latest" ? 25 : 50);

  const url = `https://${validDomain}/admin/api/${apiVersion}/graphql.json`;

  const graphqlQuery = `
    query GetProducts(
      $first: Int!
      $after: String
      $query: String
      $sortKey: ProductSortKeys
      $reverse: Boolean
    ) {
      products(
        first: $first
        after: $after
        query: $query
        sortKey: $sortKey
        reverse: $reverse
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        edges {
          node {
            id
            title
            status
            vendor
            productType
            images(first: 1) {
              edges {
                node {
                  url
                }
              }
            }
            variants(first: 1) {
              edges {
                node {
                  sku
                  price
                  inventoryQuantity
                }
              }
            }
          }
        }
      }
    }
  `;

  const searchFilter = safeScope === "active" ? "status:active" : null;
  const sortKey = safeScope === "latest" ? "CREATED_AT" : "UPDATED_AT";
  const reverse = true;

  const collected = [];
  let cursor = null;
  let hasMore = false;

  while (collected.length < targetCount) {
    const remaining = targetCount - collected.length;
    const pageSize = Math.min(remaining, 100);

    const response = await fetchWithTimeout(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": accessToken,
      },
      body: JSON.stringify({
        query: graphqlQuery,
        variables: {
          first: pageSize,
          after: cursor,
          query: searchFilter,
          sortKey,
          reverse,
        },
      }),
    });

    if (!response.ok) {
      const detail = await readShopifyErrorDetail(response);
      console.error("Shopify GraphQL HTTP error:", {
        status: response.status,
        shopDomain: validDomain,
        version: apiVersion,
        detail,
      });
      throw createShopifyHttpError("GraphQL", response.status, detail);
    }

    const payload = await response.json();

    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      throw new Error(payload.errors[0]?.message || "Shopify GraphQL error.");
    }

    const connection = payload?.data?.products;
    const edges = Array.isArray(connection?.edges) ? connection.edges : [];

    for (const edge of edges) {
      const node = edge?.node;
      if (!node?.id) continue;

      const variantNode = node.variants?.edges?.[0]?.node || {};
      const imageNode = node.images?.edges?.[0]?.node || {};
      const numericId = String(node.id).split("/").pop();

      if (!NUMERIC_ID_RE.test(numericId)) continue;

      collected.push({
        shopifyProductId: numericId,
        title: String(node.title || "Untitled Product").trim(),
        shopifyStatus: String(node.status || "active").toLowerCase(),
        vendor: String(node.vendor || "").trim(),
        sku: String(variantNode.sku || "").trim() || "N/A",
        category: String(node.productType || "").trim() || "Uncategorized",
        inventory: Number.isFinite(Number(variantNode.inventoryQuantity))
          ? Number(variantNode.inventoryQuantity)
          : 0,
        price: Number.parseFloat(variantNode.price) || 0,
        imageUrl: imageNode.url || null,
      });
    }

    hasMore = Boolean(connection?.pageInfo?.hasNextPage);
    cursor = connection?.pageInfo?.endCursor || null;

    if (!hasMore || !cursor || edges.length === 0) break;
  }

  return { products: collected, hasMore };
};

// 2. REST API: Authoritative deep product payload
export const getDeepProductData = async (shopDomain, accessToken, productId) => {
  const validDomain = assertValidShopDomain(shopDomain);
  const validId = assertValidProductId(productId);
  const apiVersion = getShopifyApiVersion();

  const url = `https://${validDomain}/admin/api/${apiVersion}/products/${validId}.json`;

  const response = await fetchWithTimeout(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": accessToken,
    },
  });

  if (!response.ok) {
    const detail = await readShopifyErrorDetail(response);
    console.error("Shopify REST HTTP error:", {
      status: response.status,
      shopDomain: validDomain,
      productId: validId,
      version: apiVersion,
      detail,
    });
    throw createShopifyHttpError("REST", response.status, detail);
  }

  const data = await response.json();
  if (!data?.product) {
    throw new Error(`Shopify returned empty data for product ${validId}.`);
  }

  return data.product;
};

// Store currency. Shopify product JSON has prices but no currency.
export const getShopCurrency = async (shopDomain, accessToken) => {
  const validDomain = assertValidShopDomain(shopDomain);
  const url = `https://${validDomain}/admin/api/${getShopifyApiVersion()}/shop.json?fields=currency`;
  const response = await fetchWithTimeout(url, {
    method: "GET",
    headers: { "X-Shopify-Access-Token": accessToken },
  });
  if (!response.ok) return null;
  const data = await response.json();
  return data?.shop?.currency || null;
};

// 3. OAUTH: Exchange Code for Expiring Offline Tokens
export const exchangeShopifyCodeForTokens = async ({ shopDomain, code }) => {
  const validDomain = assertValidShopDomain(shopDomain);
  const clientId = String(process.env.SHOPIFY_API_KEY || "").trim();
  const clientSecret = String(process.env.SHOPIFY_API_SECRET || "").trim();

  if (!clientId || !clientSecret) {
    throw new Error("Shopify OAuth credentials are not configured.");
  }

  const url = `https://${validDomain}/admin/oauth/access_token`;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code: String(code || "").trim(),
    expiring: "1",
  });

  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    const detail = await readShopifyErrorDetail(response);
    console.error("Shopify token exchange error:", {
      status: response.status,
      shopDomain: validDomain,
      detail,
    });
    const err = new Error(
      `Shopify token exchange failed (${response.status}): ${detail}`
    );
    err.status = response.status;
    throw err;
  }

  const data = await response.json().catch(() => ({}));
  if (!data?.access_token) {
    throw new Error("Shopify token exchange did not return an access_token.");
  }

  return {
    accessToken: data.access_token,
    expiresIn:
      data.expires_in != null &&
      Number.isFinite(Number(data.expires_in)) &&
      Number(data.expires_in) > 0
        ? Number(data.expires_in)
        : null,
    refreshToken:
      typeof data.refresh_token === "string" && data.refresh_token.trim()
        ? data.refresh_token.trim()
        : null,
    refreshTokenExpiresIn:
      data.refresh_token_expires_in != null &&
      Number.isFinite(Number(data.refresh_token_expires_in)) &&
      Number(data.refresh_token_expires_in) > 0
        ? Number(data.refresh_token_expires_in)
        : null,
    scope: data.scope || "",
  };
};

// 4. OAUTH: Refresh Expired Offline Access Token
export const refreshShopifyAccessToken = async ({
  shopDomain,
  refreshToken,
}) => {
  const validDomain = assertValidShopDomain(shopDomain);
  const clientId = String(process.env.SHOPIFY_API_KEY || "").trim();
  const clientSecret = String(process.env.SHOPIFY_API_SECRET || "").trim();
  const cleanRefresh = String(refreshToken || "").trim();

  if (!clientId || !clientSecret) {
    throw new Error("Shopify OAuth credentials are not configured.");
  }
  if (!cleanRefresh) {
    const err = new Error("Missing Shopify refresh token.");
    err.status = 401;
    throw err;
  }

  const url = `https://${validDomain}/admin/oauth/access_token`;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "refresh_token",
    refresh_token: cleanRefresh,
  });

  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    const detail = await readShopifyErrorDetail(response);
    console.error("Shopify token refresh error:", {
      status: response.status,
      shopDomain: validDomain,
      detail,
    });
    const err = new Error(
      `Shopify token refresh failed (${response.status}): ${detail}`
    );
    err.status = response.status;
    throw err;
  }

  const data = await response.json().catch(() => ({}));
  if (!data?.access_token) {
    throw new Error("Shopify token refresh did not return an access_token.");
  }

  return {
    accessToken: data.access_token,
    expiresIn:
      data.expires_in != null &&
      Number.isFinite(Number(data.expires_in)) &&
      Number(data.expires_in) > 0
        ? Number(data.expires_in)
        : null,
    refreshToken:
      typeof data.refresh_token === "string" && data.refresh_token.trim()
        ? data.refresh_token.trim()
        : null,
    refreshTokenExpiresIn:
      data.refresh_token_expires_in != null &&
      Number.isFinite(Number(data.refresh_token_expires_in)) &&
      Number(data.refresh_token_expires_in) > 0
        ? Number(data.refresh_token_expires_in)
        : null,
    scope: data.scope || "",
  };
};
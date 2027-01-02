import mongoose from "mongoose";
import { Store } from "../models/Store.js";
import { Product } from "../models/Product.js";
import { ImportLog } from "../models/ImportLog.js";
import { Workspace } from "../models/Workspace.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as shopifyService from "../services/shopifyService.js";
import {
  buildStoreTokenAad,
  decryptToken,
  encryptToken,
} from "../utils/tokenCrypto.js";

const VALID_SCOPES = new Set(["all", "active", "latest"]);
const MAX_IMPORT_LIMIT = 250;
const FETCH_CONCURRENCY = 4;
const REFRESH_BUFFER_MS = 2 * 60 * 1000; // Refresh 2 min before expiry
const inflightTokenRefreshes = new Map();

const getRequestUserId = (req) =>
  String(req.user?._id || req.user?.id || "").trim();

const resolveActorRole = (workspace, req) => {
  const userId = getRequestUserId(req);
  if (!userId) return null;

  if (workspace) {
    const ownerRef =
      workspace.ownerId ??
      workspace.userId ??
      workspace.owner ??
      workspace.createdBy;
    if (ownerRef && String(ownerRef) === userId) return "admin";

    if (Array.isArray(workspace.members)) {
      const member = workspace.members.find(
        (m) => String(m?.userId || m?.user?._id || m?.user || m) === userId
      );
      if (member && member.role) {
        return member.role === "admin" ? "admin" : "member";
      }
    }
  }

  return req.workspaceRole === "admin"
    ? "admin"
    : req.workspaceRole === "member"
      ? "member"
      : null;
};

const buildRefreshTokenAad = (workspaceId, shopDomain) =>
  `${buildStoreTokenAad(workspaceId, shopDomain)}:refresh`;

const ensureWorkspaceAccess = async (workspaceId, req, res) => {
  if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
    res.status(400).json({ error: "Invalid workspace ID." });
    return null;
  }

  const userId = getRequestUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Authentication required." });
    return null;
  }

  const workspace = await Workspace.findById(workspaceId).lean();
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found." });
    return null;
  }

  const ownerRef =
    workspace.ownerId ??
    workspace.userId ??
    workspace.owner ??
    workspace.createdBy;

  const isOwner = ownerRef && String(ownerRef) === userId;
  const isMember =
    Array.isArray(workspace.members) &&
    workspace.members.some(
      (m) => String(m?.userId || m?.user || m) === userId
    );

  if (!isOwner && !isMember) {
    res.status(403).json({ error: "You do not have access to this workspace." });
    return null;
  }

  return workspace;
};

const getDecryptedShopifyStore = async (workspaceId, res) => {
  const store = await Store.findOne({
    workspaceId,
    isActive: true,
    shopDomain: { $exists: true, $ne: "" },
  }).select("+accessToken +refreshToken");

  if (!store || !store.accessToken) {
    res.status(404).json({ error: "Shopify store not connected." });
    return null;
  }

  if (!store.refreshToken) {
    res.status(401).json({
      error:
        "Shopify connection uses an old non-expiring token. Please disconnect and reconnect Shopify in Settings.",
      reconnectRequired: true,
    });
    return null;
  }

  const baseAad = buildStoreTokenAad(store.workspaceId, store.shopDomain);
  const refreshAad = buildRefreshTokenAad(store.workspaceId, store.shopDomain);
  const expiresAtMs = store.accessTokenExpiresAt
    ? new Date(store.accessTokenExpiresAt).getTime()
    : 0;
  const needsRefresh =
    !expiresAtMs || Date.now() >= expiresAtMs - REFRESH_BUFFER_MS;

  try {
    if (!needsRefresh) {
      const accessToken = decryptToken(store.accessToken, baseAad);
      return {
        storeId: store._id,
        encryptedAccessToken: store.accessToken,
        shopDomain: store.shopDomain,
        accessToken,
      };
    }

    if (
      store.refreshTokenExpiresAt &&
      Date.now() >= new Date(store.refreshTokenExpiresAt).getTime()
    ) {
      res.status(401).json({
        error:
          "Shopify session expired. Please disconnect and reconnect your store in Settings.",
        reconnectRequired: true,
      });
      return null;
    }

    const storeKey = String(store._id);
    let refreshPromise = inflightTokenRefreshes.get(storeKey);

    if (!refreshPromise) {
      refreshPromise = (async () => {
        const currentRefreshToken = decryptToken(store.refreshToken, refreshAad);
        const refreshed = await shopifyService.refreshShopifyAccessToken({
          shopDomain: store.shopDomain,
          refreshToken: currentRefreshToken,
        });

        const nextRefreshToken = refreshed.refreshToken || currentRefreshToken;
        const encryptedAccessToken = encryptToken(refreshed.accessToken, baseAad);
        const encryptedRefreshToken = encryptToken(nextRefreshToken, refreshAad);

        const nextAccessExpiresAt = refreshed.expiresIn
          ? new Date(Date.now() + refreshed.expiresIn * 1000)
          : null;
        const nextRefreshExpiresAt = refreshed.refreshTokenExpiresIn
          ? new Date(Date.now() + refreshed.refreshTokenExpiresIn * 1000)
          : store.refreshTokenExpiresAt || null;

        await Store.findByIdAndUpdate(
          store._id,
          {
            $set: {
              accessToken: encryptedAccessToken,
              refreshToken: encryptedRefreshToken,
              accessTokenExpiresAt: nextAccessExpiresAt,
              refreshTokenExpiresAt: nextRefreshExpiresAt,
            },
          },
          { returnDocument: "after", runValidators: true }
        );

        return {
          accessToken: refreshed.accessToken,
          encryptedAccessToken,
        };
      })().finally(() => {
        inflightTokenRefreshes.delete(storeKey);
      });

      inflightTokenRefreshes.set(storeKey, refreshPromise);
    }

    const refreshedToken = await refreshPromise;
    return {
      storeId: store._id,
      encryptedAccessToken: refreshedToken.encryptedAccessToken,
      shopDomain: store.shopDomain,
      accessToken: refreshedToken.accessToken,
    };
  } catch (err) {
    console.error(
      "Shopify token auth/refresh error:",
      store._id.toString(),
      err.code || err.message
    );

    if (err.code === "TOKEN_KEY_MISSING") {
      res.status(500).json({
        error: "Server token encryption key is not configured.",
      });
      return null;
    }

    if (
      err.code === "TOKEN_DECRYPT_FAILED" ||
      err.code === "TOKEN_NOT_ENCRYPTED" ||
      err.status === 400 ||
      err.status === 401 ||
      err.status === 403
    ) {
      res.status(401).json({
        error:
          "Shopify connection needs to be refreshed. Please disconnect and reconnect your store in Settings.",
        reconnectRequired: true,
      });
      return null;
    }

    res.status(502).json({
      error: "Could not refresh Shopify access token. Please try again.",
    });
    return null;
  }
};

const handleShopifyRequestError = async (err, store, res) => {
  if (err.code === "SHOPIFY_RECONNECT_REQUIRED") {
    await Store.deleteOne({
      _id: store.storeId,
      accessToken: store.encryptedAccessToken,
    });
    return res.status(401).json({
      error:
        "Shopify rejected this retired access token. Please reconnect Shopify in Settings.",
      connected: false,
      reconnectRequired: true,
    });
  }

  console.error("Shopify product request failed:", err.message);
  return res.status(502).json({
    error:
      "Could not fetch products from Shopify. Check the store connection and permissions.",
  });
};

const clampImportLimit = (value, fallback) => {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(num, MAX_IMPORT_LIMIT);
};

const runInBatches = async (items, batchSize, worker) => {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    const settled = await Promise.allSettled(slice.map(worker));
    results.push(...settled);
  }
  return results;
};

// 1. Live Shopify preview (All / Active / Latest)
export const fetchShopifyProducts = asyncHandler(async (req, res) => {
  const { workspaceId, scope = "all", limit = 50 } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const safeScope = VALID_SCOPES.has(scope) ? scope : "all";
  const safeLimit = clampImportLimit(limit, safeScope === "latest" ? 25 : 50);

  const store = await getDecryptedShopifyStore(workspaceId, res);
  if (!store) return;

  let products;
  let hasMore;
  try {
    ({ products, hasMore } = await shopifyService.getProductsFromShopify({
      shopDomain: store.shopDomain,
      accessToken: store.accessToken,
      scope: safeScope,
      limit: safeLimit,
    }));
  } catch (err) {
    return handleShopifyRequestError(err, store, res);
  }

  res.status(200).json({
    message: "Products fetched successfully",
    scope: safeScope,
    total: products.length,
    hasMore,
    products,
  });
});

// 2. Saved MongoDB catalog IDs, mapped counts & latest ImportLog
export const getImportedCatalog = asyncHandler(async (req, res) => {
  const { workspaceId } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const [total, mappedTotal, importedShopifyIds, products, latestLog] =
    await Promise.all([
      Product.countDocuments({ workspaceId }),
      Product.countDocuments({
        workspaceId,
        "aiMapping.status": { $in: ["mapped", "approved"] },
      }),
      Product.distinct("shopifyProductId", { workspaceId }),
      Product.find({ workspaceId })
        .sort({ updatedAt: -1 })
        .limit(250)
        .select(
          "shopifyProductId title sku category inventory price imageUrl status cleaningBadge aiMapping.status importedBy importedByRole lastUpdatedBy lastUpdatedByRole updatedAt createdAt"
        )
        .lean(),
      ImportLog.findOne({ workspaceId }).sort({ createdAt: -1 }).lean(),
    ]);

  res.status(200).json({
    total,
    mappedTotal,
    importedShopifyIds: importedShopifyIds.map((id) => String(id)),
    products,
    latestLog: latestLog || null,
  });
});

// 3. Authoritative real import (skips already-saved products by default)
export const importSelectedProducts = asyncHandler(async (req, res) => {
  const {
    workspaceId,
    scope,
    limit,
    shopifyProductIds,
    selectedProducts,
    skipExisting = true,
  } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const actorId = req.user?._id || req.user?.id || null;
  const actorRole = resolveActorRole(workspace, req);

  const store = await getDecryptedShopifyStore(workspaceId, res);
  if (!store) return;

  let targetIds = [];
  let hasMore = false;
  let safeScope = null;

  if (typeof scope === "string") {
    if (!VALID_SCOPES.has(scope)) {
      return res.status(400).json({
        error: "Invalid import scope. Use all, active, or latest.",
      });
    }
    safeScope = scope;
    const safeLimit = clampImportLimit(
      limit,
      safeScope === "latest" ? 25 : MAX_IMPORT_LIMIT
    );

    let fetched;
    try {
      fetched = await shopifyService.getProductsFromShopify({
        shopDomain: store.shopDomain,
        accessToken: store.accessToken,
        scope: safeScope,
        limit: safeLimit,
      });
    } catch (err) {
      return handleShopifyRequestError(err, store, res);
    }

    targetIds = fetched.products.map((p) => String(p.shopifyProductId));
    hasMore = fetched.hasMore;
  } else {
    const rawList = Array.isArray(shopifyProductIds)
      ? shopifyProductIds
      : Array.isArray(selectedProducts)
        ? selectedProducts.map((item) => item?.shopifyProductId)
        : [];

    const uniqueIds = new Set();
    try {
      for (const id of rawList) {
        uniqueIds.add(String(shopifyService.assertValidProductId(id)));
      }
    } catch (validationErr) {
      return res.status(400).json({ error: validationErr.message });
    }

    targetIds = Array.from(uniqueIds).slice(0, MAX_IMPORT_LIMIT);
  }

  let createdCount = 0;
  let updatedCount = 0;
  let warningCount = 0;
  let failedCount = 0;

  if (targetIds.length === 0) {
    const importLog = await ImportLog.create({
      workspaceId,
      fetched: createdCount + updatedCount,
      created: createdCount,
      updated: updatedCount,
      warnings: warningCount,
      failed: failedCount,
      status: failedCount > 0 ? "PARTIAL" : "COMPLETED",
      importedBy: actorId,
      importedByRole: actorRole,
    });

    return res.status(200).json({
      message: "No products selected for import.",
      scope: safeScope,
      hasMore: false,
      failedCount: 0,
      skippedCount: 0,
      productIds: [],
      stats: importLog,
    });
  }

  const existingDocs = await Product.find({
    workspaceId,
    shopifyProductId: { $in: targetIds },
  })
    .select("_id shopifyProductId")
    .lean();

  const existingByShopifyId = new Map(
    existingDocs.map((doc) => [String(doc.shopifyProductId), doc])
  );

  const shouldSkipExisting = skipExisting !== false;
  const idsToProcess = shouldSkipExisting
    ? targetIds.filter((id) => !existingByShopifyId.has(String(id)))
    : targetIds;
  const skippedCount = shouldSkipExisting
    ? targetIds.length - idsToProcess.length
    : 0;

  if (idsToProcess.length === 0) {
    const importLog = await ImportLog.create({
      workspaceId,
      fetched: 0,
      created: 0,
      updated: 0,
      warnings: 0,
      failed: 0,
      status: "COMPLETED",
      importedBy: actorId,
      importedByRole: actorRole,
    });

    return res.status(200).json({
      message: `All ${skippedCount} selected product(s) are already saved.`,
      scope: safeScope,
      hasMore,
      failedCount: 0,
      skippedCount,
      productIds: [],
      stats: importLog,
    });
  }

  const importedProductIds = [];

  const currency = await shopifyService
    .getShopCurrency(store.shopDomain, store.accessToken)
    .catch(() => null);

  const batchResults = await runInBatches(
    idsToProcess,
    FETCH_CONCURRENCY,
    async (productId) => {
      const rawDeepData = await shopifyService.getDeepProductData(
        store.shopDomain,
        store.accessToken,
        productId
      );

      const canonical = shopifyService.extractCanonicalProductFields(
        rawDeepData,
        productId
      );

      const hasWarning = canonical.sku === "N/A" || canonical.price <= 0;
      const existing = existingByShopifyId.get(String(canonical.shopifyProductId));

      if (existing) {
        await Product.findByIdAndUpdate(
          existing._id,
          {
            $set: {
              ...canonical,
              rawShopifyData: { ...rawDeepData, currency },
              lastUpdatedBy: actorId,
              lastUpdatedByRole: actorRole,
            },
          },
          { runValidators: true }
        );
        return { outcome: "updated", productId: String(existing._id), hasWarning };
      }

      const created = await Product.create({
        ...canonical,
        workspaceId,
        rawShopifyData: { ...rawDeepData, currency },
        importedBy: actorId,
        importedByRole: actorRole,
        lastUpdatedBy: actorId,
        lastUpdatedByRole: actorRole,
      });
      return { outcome: "created", productId: String(created._id), hasWarning };
    }
  );

  const reconnectError = batchResults.find(
    (result) =>
      result.status === "rejected" &&
      result.reason?.code === "SHOPIFY_RECONNECT_REQUIRED"
  );
  if (reconnectError) {
    return handleShopifyRequestError(reconnectError.reason, store, res);
  }

  for (const result of batchResults) {
    if (result.status === "fulfilled") {
      if (result.value.outcome === "created") createdCount += 1;
      else updatedCount += 1;
      importedProductIds.push(result.value.productId);
      if (result.value.hasWarning) warningCount += 1;
    } else {
      failedCount += 1;
      console.error("Shopify import item failed:", result.reason?.message);
    }
  }
if (createdCount === 0 && updatedCount === 0 && failedCount > 0) {
    const importLog = await ImportLog.create({
      workspaceId,
      fetched: 0,
      created: 0,
      updated: 0,
      warnings: 0,
      failed: failedCount,
      status: "FAILED",
      importedBy: actorId,
      importedByRole: actorRole,
    });

    return res.status(502).json({
      error: "Import failed. Check Shopify store connection and permissions.",
      failedCount,
      skippedCount,
      stats: importLog,
    });
  }

  const importLog = await ImportLog.create({
    workspaceId,
    fetched: createdCount + updatedCount,
    created: createdCount,
    updated: updatedCount,
    warnings: warningCount,
    failed: failedCount,
    status: failedCount > 0 ? "PARTIAL" : "COMPLETED",
    importedBy: actorId,
    importedByRole: actorRole,
  });

  res.status(200).json({
    message:
      skippedCount > 0
        ? `Import complete (${skippedCount} already saved, skipped)`
        : "Import complete",
    scope: safeScope,
    hasMore,
    failedCount,
    skippedCount,
    productIds: importedProductIds,
    stats: importLog,
  });
});
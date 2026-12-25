import crypto from "crypto";
import mongoose from "mongoose";
import { Store } from "../models/Store.js";
import { Workspace } from "../models/Workspace.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { exchangeShopifyCodeForTokens } from "../services/shopifyService.js";
import {
    buildStoreTokenAad,
    encryptToken,
    isEncryptionKeyConfigured,
} from "../utils/tokenCrypto.js";

const SHOP_DOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const getFrontendBaseUrl = () =>
    (
        process.env.FRONTEND_URL ||
        process.env.CORS_ORIGIN?.split(",")[0] ||
        "http://localhost:5173"
    )
        .trim()
        .replace(/\/+$/, "");

const getBackendBaseUrl = () =>
    (process.env.BACKEND_URL || "http://localhost:5000").trim().replace(/\/+$/, "");

const normalizeShopDomain = (rawShop = "") => {
    const cleaned = String(rawShop)
        .toLowerCase()
        .trim()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, "");

    if (!cleaned) return "";
    return cleaned.includes(".myshopify.com") ? cleaned : `${cleaned}.myshopify.com`;
};

const isWorkspaceAdmin = (workspace, userId) => {
    if ((workspace.owner?._id || workspace.owner)?.toString() === userId) return true;
    return workspace.members.some(
        (m) => (m.user?._id || m.user)?.toString() === userId && m.role === "admin"
    );
};

const isWorkspaceMember = (workspace, userId) => {
    if (isWorkspaceAdmin(workspace, userId)) return true;
    return workspace.members.some((m) => (m.user?._id || m.user)?.toString() === userId);
};

const formatStore = (store) => ({
    _id: store._id,
    workspaceId: store.workspaceId,
    shopDomain: store.shopDomain,
    isActive: store.isActive,
    connectedAt: store.updatedAt || store.createdAt,
});

// Signed OAuth state token (prevents CSRF and raw workspaceId tampering)
const createOAuthState = ({ workspaceId, shop, userId }) => {
    const secret = process.env.SHOPIFY_API_SECRET;
    const payload = {
        workspaceId,
        shop,
        userId,
        exp: Date.now() + OAUTH_STATE_TTL_MS,
        nonce: crypto.randomBytes(8).toString("hex"),
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
    return `${encoded}.${sig}`;
};

const verifyOAuthState = (stateToken = "") => {
    const secret = process.env.SHOPIFY_API_SECRET;
    if (!secret || typeof stateToken !== "string") return null;

    const parts = stateToken.split(".");
    if (parts.length !== 2) return null;

    const [encoded, receivedSig] = parts;
    const expectedSig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");

    const receivedBuf = Buffer.from(receivedSig);
    const expectedBuf = Buffer.from(expectedSig);
    if (receivedBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(receivedBuf, expectedBuf)) return null;

    try {
        const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
        if (
            !payload?.workspaceId ||
            !mongoose.Types.ObjectId.isValid(payload.workspaceId) ||
            !payload?.shop ||
            !payload?.userId ||
            typeof payload.exp !== "number" ||
            payload.exp < Date.now()
        ) {
            return null;
        }
        return payload;
    } catch {
        return null;
    }
};

// Verify Shopify OAuth callback HMAC signature
const verifyShopifyHmac = (query = {}) => {
    const receivedHmac = String(query.hmac || "");
    const secret = process.env.SHOPIFY_API_SECRET || "";
    if (!receivedHmac || !secret || !/^[a-f0-9]{64}$/i.test(receivedHmac)) {
        return false;
    }

    const encodePart = (value, isKey = false) => {
        let encoded = String(value).replace(/%/g, "%25").replace(/&/g, "%26");
        if (isKey) encoded = encoded.replace(/=/g, "%3D");
        return encoded;
    };

    const message = Object.keys(query)
        .filter((key) => key !== "hmac" && key !== "signature")
        .sort()
        .map((key) => {
            const val = Array.isArray(query[key]) ? query[key].join(",") : query[key];
            return `${encodePart(key, true)}=${encodePart(val)}`;
        })
        .join("&");

    const computedHex = crypto
        .createHmac("sha256", secret)
        .update(message, "utf8")
        .digest("hex");

    const receivedBuf = Buffer.from(receivedHmac, "hex");
    const computedBuf = Buffer.from(computedHex, "hex");
    if (receivedBuf.length !== computedBuf.length) return false;
    return crypto.timingSafeEqual(receivedBuf, computedBuf);
};

// 1. CREATE SIGNED SHOPIFY OAUTH URL (POST /api/v1/shopify/auth-url)
export const createShopifyAuthUrl = asyncHandler(async (req, res) => {
    const { shop, workspaceId } = req.body || {};
    const shopDomain = normalizeShopDomain(shop);

    if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
        return res.status(400).json({ error: "A valid workspace ID is required." });
    }
    if (!SHOP_DOMAIN_REGEX.test(shopDomain)) {
        return res.status(400).json({
            error: "Please enter a valid Shopify store domain (e.g. your-store.myshopify.com).",
        });
    }

   if (
        !process.env.SHOPIFY_API_KEY ||
        !process.env.SHOPIFY_API_SECRET ||
        !process.env.SHOPIFY_SCOPES ||
        !isEncryptionKeyConfigured()
    ) {
        return res.status(500).json({
            error: "Shopify OAuth or token encryption environment variables are not configured on the server.",
        });
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
        return res.status(404).json({ error: "Workspace not found." });
    }
    if (!isWorkspaceAdmin(workspace, req.user._id.toString())) {
        return res.status(403).json({
            error: "Only workspace admins can connect a Shopify store.",
        });
    }

    const redirectUri = `${getBackendBaseUrl()}/api/v1/shopify/callback`;
    const state = createOAuthState({
        workspaceId: workspace._id.toString(),
        shop: shopDomain,
        userId: req.user._id.toString(),
    });

    const params = new URLSearchParams({
        client_id: process.env.SHOPIFY_API_KEY,
        scope: process.env.SHOPIFY_SCOPES,
        redirect_uri: redirectUri,
        state,
    });

    const installUrl = `https://${shopDomain}/admin/oauth/authorize?${params.toString()}`;

    return res.status(200).json({ installUrl });
});

// 2. SHOPIFY OAUTH CALLBACK (GET /api/v1/shopify/callback)
export const callbackShopify = asyncHandler(async (req, res) => {
    const frontendUrl = getFrontendBaseUrl();
    const failRedirect = () => res.redirect(`${frontendUrl}/onboarding?shopify_status=failed`);

    const shopDomain = normalizeShopDomain(req.query?.shop);
    const code = String(req.query?.code || "").trim();
    const state = String(req.query?.state || "").trim();

    if (!shopDomain || !code || !state || !SHOP_DOMAIN_REGEX.test(shopDomain)) {
        return failRedirect();
    }

    if (!verifyShopifyHmac(req.query)) {
        console.error("Shopify OAuth Error: HMAC verification failed.");
        return failRedirect();
    }

    const statePayload = verifyOAuthState(state);
    if (!statePayload || statePayload.shop !== shopDomain) {
        console.error("Shopify OAuth Error: Invalid or expired OAuth state.");
        return failRedirect();
    }

    const workspace = await Workspace.findById(statePayload.workspaceId);
    if (!workspace || !isWorkspaceAdmin(workspace, statePayload.userId)) {
        console.error("Shopify OAuth Error: Workspace not found or admin access revoked.");
        return failRedirect();
    }

    try {
        const tokenData = await exchangeShopifyCodeForTokens({
            shopDomain,
            code,
        });

        if (!tokenData.refreshToken) {
            console.error("Shopify OAuth did not return an expiring refresh_token.", {
                shopDomain,
                hasExpiresIn: Boolean(tokenData.expiresIn),
            });
            return failRedirect();
        }

        const baseAad = buildStoreTokenAad(workspace._id, shopDomain);
        const encryptedAccessToken = encryptToken(tokenData.accessToken, baseAad);
        const encryptedRefreshToken = encryptToken(
            tokenData.refreshToken,
            `${baseAad}:refresh`
        );

        const accessTokenExpiresAt = tokenData.expiresIn
            ? new Date(Date.now() + tokenData.expiresIn * 1000)
            : null;
        const refreshTokenExpiresAt = tokenData.refreshTokenExpiresIn
            ? new Date(Date.now() + tokenData.refreshTokenExpiresIn * 1000)
            : null;

        await Store.findOneAndUpdate(
            { workspaceId: workspace._id },
            {
                $set: {
                    shopDomain,
                    accessToken: encryptedAccessToken,
                    refreshToken: encryptedRefreshToken,
                    accessTokenExpiresAt,
                    refreshTokenExpiresAt,
                    isActive: true,
                },
            },
            { upsert: true, returnDocument: "after", runValidators: true }
        );

        return res.redirect(`${frontendUrl}/onboarding?shopify_status=success`);
    } catch (error) {
        console.error("Shopify OAuth Error:", error);
        return failRedirect();
    }
});

// 3. GET SHOPIFY CONNECTION STATUS (GET /api/v1/shopify/status?workspaceId=...)
export const getShopifyStatus = asyncHandler(async (req, res) => {
    const workspaceId = String(req.query?.workspaceId || "").trim();

    if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
        return res.status(400).json({ error: "A valid workspace ID is required." });
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
        return res.status(404).json({ error: "Workspace not found." });
    }
    if (!isWorkspaceMember(workspace, req.user._id.toString())) {
        return res.status(403).json({ error: "You do not have access to this workspace." });
    }

    const store = await Store.findOne({ workspaceId, isActive: true });
    if (!store) {
        return res.status(200).json({ connected: false, store: null });
    }

    return res.status(200).json({
        connected: true,
        store: formatStore(store),
    });
});

// 4. DISCONNECT SHOPIFY STORE (DELETE /api/v1/shopify/disconnect?workspaceId=...) — Used in Settings
export const disconnectShopifyStore = asyncHandler(async (req, res) => {
    const workspaceId = String(req.query?.workspaceId || req.body?.workspaceId || "").trim();

    if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
        return res.status(400).json({ error: "A valid workspace ID is required." });
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
        return res.status(404).json({ error: "Workspace not found." });
    }
    if (!isWorkspaceAdmin(workspace, req.user._id.toString())) {
        return res.status(403).json({
            error: "Only workspace admins can disconnect a Shopify store.",
        });
    }

    await Store.findOneAndDelete({ workspaceId });

    return res.status(200).json({
        message: "Shopify store disconnected successfully.",
        connected: false,
    });
});
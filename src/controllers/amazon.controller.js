import mongoose from "mongoose";
import { AmazonStore } from "../models/AmazonStore.js";
import { Workspace } from "../models/Workspace.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as amazonService from "../services/amazonService.js";

const MARKETPLACE_REGIONS = {
    ATVPDKIKX0DER: "US",
    A2EUQ1WTGCTBG2: "CA",
    A1F83G8C2ARO7P: "UK",
    A1PA6795UKMFR9: "DE",
    A2VIGQ35RCS4UG: "AE",
    A21TJRUUN4KGV: "IN",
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

// 1. CONNECT AMAZON STORE (POST /api/v1/amazon/connect)
export const connectAmazonSandbox = asyncHandler(async (req, res) => {
    const workspaceId = String(req.body?.workspaceId || "").trim();
    const marketplaceId = String(req.body?.marketplaceId || "").trim();
    const rawNickname = String(req.body?.nickname || "").replace(/\s+/g, " ").trim();

    if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
        return res.status(400).json({ error: "A valid workspace ID is required." });
    }
    if (!marketplaceId || !MARKETPLACE_REGIONS[marketplaceId]) {
        return res.status(400).json({ error: "Please select a valid Amazon marketplace." });
    }
    if (rawNickname.length > 60) {
        return res.status(400).json({ error: "Store nickname must be 60 characters or fewer." });
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
        return res.status(404).json({ error: "Workspace not found." });
    }
    if (!isWorkspaceAdmin(workspace, req.user._id.toString())) {
        return res.status(403).json({
            error: "Only workspace admins can connect an Amazon store.",
        });
    }

    const environment = amazonService.getAmazonEnvironment();

    // Verify SP-API credentials before persisting the connection
    try {
        await amazonService.getGlobalAccessToken();
    } catch (error) {
        console.error("Amazon SP-API Auth Error:", error);
        return res.status(502).json({
            error:
                error.message ||
                "Could not verify Amazon SP-API credentials. Please try again.",
        });
    }

    const defaultNickname = `${MARKETPLACE_REGIONS[marketplaceId]} ${
        environment === "sandbox" ? "Sandbox Store" : "Store"
    }`;
    const resolvedNickname = rawNickname || defaultNickname;

    const store = await AmazonStore.findOneAndUpdate(
        { workspaceId: workspace._id },
        {
            $set: {
                marketplaceId,
                nickname: resolvedNickname,
                isActive: true,
            },
        },
        { upsert: true, new: true, runValidators: true }
    );

    return res.status(200).json({
        message:
            environment === "sandbox"
                ? "Amazon SP-API sandbox connected successfully."
                : "Amazon SP-API connected successfully.",
        store: {
            _id: store._id,
            workspaceId: store.workspaceId,
            marketplaceId: store.marketplaceId,
            nickname: store.nickname,
            isActive: store.isActive,
            environment,
            updatedAt: store.updatedAt,
        },
    });
});

// 2. GET AMAZON CONNECTION STATUS (GET /api/v1/amazon/status?workspaceId=...)
export const getAmazonStatus = asyncHandler(async (req, res) => {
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

    const store = await AmazonStore.findOne({ workspaceId, isActive: true });
    if (!store) {
        return res.status(200).json({ connected: false });
    }

    return res.status(200).json({
        connected: true,
        marketplaceId: store.marketplaceId,
        nickname: store.nickname,
        environment: amazonService.getAmazonEnvironment(),
        updatedAt: store.updatedAt,
    });
});

// 3. DISCONNECT AMAZON STORE (DELETE /api/v1/amazon/disconnect?workspaceId=...) — Used in Settings
export const disconnectAmazonStore = asyncHandler(async (req, res) => {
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
            error: "Only workspace admins can disconnect an Amazon store.",
        });
    }

    await AmazonStore.findOneAndDelete({ workspaceId });

    return res.status(200).json({
        message: "Amazon store disconnected successfully.",
        connected: false,
    });
});
import { AmazonStore } from "../models/AmazonStore.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as amazonService from "../services/amazonService.js";

// 1. Connect Sandbox Store directly
export const connectAmazonSandbox = asyncHandler(async (req, res) => {
    const { workspaceId, marketplaceId, nickname } = req.body;

    if (!workspaceId || !marketplaceId) {
        return res.status(400).json({ error: "Workspace ID aur Marketplace ID required hain." });
    }

    // Test connection by fetching global token
    await amazonService.getGlobalAccessToken();

    // Database mein entry create ya update karein
    let store = await AmazonStore.findOne({ workspaceId });

    if (store) {
        store.marketplaceId = marketplaceId;
        if (nickname) store.nickname = nickname;
        store.isActive = true;
        await store.save();
    } else {
        store = await AmazonStore.create({
            workspaceId,
            marketplaceId,
            nickname: nickname || "Sandbox Store",
        });
    }

    res.status(200).json({
        message: "Sandbox environment successfully connected!",
        store
    });
});

// 2. Status Check API
export const getAmazonStatus = asyncHandler(async (req, res) => {
    const { workspaceId } = req.query;

    if (!workspaceId) return res.status(400).json({ error: "Workspace ID required" });

    const store = await AmazonStore.findOne({ workspaceId, isActive: true });

    if (!store) {
        return res.status(200).json({ connected: false });
    }

    res.status(200).json({
        connected: true,
        marketplaceId: store.marketplaceId,
        nickname: store.nickname,
        environment: process.env.AMAZON_ENV,
    });
});
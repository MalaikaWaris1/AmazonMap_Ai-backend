import mongoose from "mongoose";
import { Workspace } from "../models/Workspace.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const resolveWorkspaceAccess = (requireAdmin) =>
    asyncHandler(async (req, res, next) => {
        const workspaceId = String(
            req.params?.workspaceId ||
                req.body?.workspaceId ||
                req.query?.workspaceId ||
                ""
        ).trim();

        if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
            return res
                .status(400)
                .json({ error: "A valid workspace ID is required." });
        }

        const workspace = await Workspace.findById(workspaceId).select(
            "name slug owner members"
        );
        if (!workspace) {
            return res.status(404).json({ error: "Workspace not found." });
        }

        const userId = req.user._id.toString();
        const isOwner = workspace.owner?.toString() === userId;
        const membership = workspace.members.find(
            (m) => m.user?.toString() === userId
        );

        if (!isOwner && !membership) {
            return res
                .status(403)
                .json({ error: "You do not have access to this workspace." });
        }

        const isAdmin = isOwner || membership?.role === "admin";
        if (requireAdmin && !isAdmin) {
            return res.status(403).json({
                error: "Only workspace admins can perform this action.",
            });
        }

        req.workspace = workspace;
        req.workspaceRole = isAdmin ? "admin" : "member";
        next();
    });

export const requireWorkspaceMember = resolveWorkspaceAccess(false);
export const requireWorkspaceAdmin = resolveWorkspaceAccess(true);
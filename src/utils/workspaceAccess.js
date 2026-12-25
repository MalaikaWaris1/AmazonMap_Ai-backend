import mongoose from "mongoose";
import { Workspace } from "../models/Workspace.js";
import { Product } from "../models/Product.js";

export const isValidObjectId = (value) =>
  typeof value === "string"
    ? mongoose.isValidObjectId(value)
    : mongoose.isValidObjectId(String(value || ""));

export const getRequestUserId = (req) =>
  String(req.user?._id || req.user?.id || "").trim();

export const escapeRegex = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const isWorkspaceAdmin = (workspace, userId) => {
  const ownerRef =
    workspace?.owner ??
    workspace?.ownerId ??
    workspace?.userId ??
    workspace?.createdBy;
  if (ownerRef && String(ownerRef._id || ownerRef) === userId) return true;

  return (
    Array.isArray(workspace?.members) &&
    workspace.members.some((m) => {
      const memberId = m?.user?._id ?? m?.user ?? m?.userId ?? m;
      return String(memberId) === userId && m?.role === "admin";
    })
  );
};

export const isWorkspaceMember = (workspace, userId) => {
  if (isWorkspaceAdmin(workspace, userId)) return true;

  return (
    Array.isArray(workspace?.members) &&
    workspace.members.some((m) => {
      const memberId = m?.user?._id ?? m?.user ?? m?.userId ?? m;
      return String(memberId) === userId;
    })
  );
};

export const ensureWorkspaceAccess = async (
  workspaceId,
  req,
  res,
  { requireAdmin = false } = {}
) => {
  const cleanId = String(workspaceId || "").trim();
  if (!cleanId || !mongoose.isValidObjectId(cleanId)) {
    res.status(400).json({ error: "A valid workspace ID is required." });
    return null;
  }

  const userId = getRequestUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Authentication required." });
    return null;
  }

  const workspace = await Workspace.findById(cleanId).lean();
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found." });
    return null;
  }

  const allowed = requireAdmin
    ? isWorkspaceAdmin(workspace, userId)
    : isWorkspaceMember(workspace, userId);

  if (!allowed) {
    res.status(403).json({
      error: requireAdmin
        ? "Only workspace admins can perform this action."
        : "You do not have access to this workspace.",
    });
    return null;
  }

  return workspace;
};

export const ensureProductAccess = async (productId, req, res) => {
  const cleanId = String(productId || "").trim();
  if (!cleanId || !mongoose.isValidObjectId(cleanId)) {
    res.status(400).json({ error: "A valid product ID is required." });
    return null;
  }

  const product = await Product.findById(cleanId);
  if (!product) {
    res.status(404).json({ error: "Product not found." });
    return null;
  }

  const requestedWorkspaceId = String(
    req.body?.workspaceId || req.query?.workspaceId || ""
  ).trim();
  if (requestedWorkspaceId && requestedWorkspaceId !== String(product.workspaceId)) {
    res.status(403).json({ error: "Product does not belong to this workspace." });
    return null;
  }

  const workspace = await ensureWorkspaceAccess(product.workspaceId, req, res);
  if (!workspace) return null;

  return { product, workspace };
};
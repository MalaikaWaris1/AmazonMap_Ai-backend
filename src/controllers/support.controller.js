import crypto from "crypto";
import mongoose from "mongoose";
import SupportTicket from "../models/SupportTicket.js";
import { Workspace } from "../models/Workspace.js";
import { sendSupportEmails } from "../utils/supportMailer.js";

const ALLOWED_CATEGORIES = new Set([
  "connection",
  "import",
  "validation",
  "publishing",
  "feedback",
  "other",
]);

const ALLOWED_FEEDBACK_TYPES = new Set([
  "review",
  "feature",
  "improvement",
  "ux",
]);

function makeTicketId() {
  return `SUP-${crypto.randomInt(100000, 999999)}`;
}

const getRequestUserId = (req) =>
  String(req.user?._id || req.user?.id || "").trim();

const ensureWorkspaceAccess = async (workspaceId, req, res) => {
  if (!mongoose.isValidObjectId(workspaceId)) {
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

// POST /api/v1/support/tickets
export const createSupportTicket = async (req, res) => {
  try {
    const {
      category = "other",
      subject = "",
      message = "",
      sku = "",
      name = "",
      workspaceId = "",
      rating = null,
      feedbackType = "",
    } = req.body || {};

    const userId = getRequestUserId(req);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const userName = String(
      req.user?.fullName || req.user?.name || name || ""
    ).trim();

    const cleanSubject = String(subject || "").trim();
    const cleanMessage = String(message || "").trim();
    const safeCategory = ALLOWED_CATEGORIES.has(String(category))
      ? String(category)
      : "other";

    if (!userEmail) {
      return res.status(401).json({ error: "Authenticated email is required." });
    }
    if (!cleanSubject || !cleanMessage) {
      return res.status(400).json({
        error: "Subject and message are required.",
      });
    }
    if (cleanSubject.length > 160) {
      return res.status(400).json({
        error: "Subject must be 160 characters or fewer.",
      });
    }
    if (cleanMessage.length > 4000) {
      return res.status(400).json({
        error: "Message must be 4000 characters or fewer.",
      });
    }

    const rawWorkspaceId = String(workspaceId || "").trim();
    if (rawWorkspaceId) {
      const workspace = await ensureWorkspaceAccess(rawWorkspaceId, req, res);
      if (!workspace) return;
    }

    // Sirf feedback category ke liye valid 1–5 rating aur feedbackType save karo
    const rawRating = Number(rating);
    const safeRating =
      safeCategory === "feedback" &&
      Number.isFinite(rawRating) &&
      rawRating >= 1 &&
      rawRating <= 5
        ? Math.round(rawRating)
        : null;
    const safeFeedbackType =
      safeCategory === "feedback" &&
      ALLOWED_FEEDBACK_TYPES.has(String(feedbackType))
        ? String(feedbackType)
        : "";

    // 1. Pehle DB mein save karo (SMTP fail bhi ho to ticket lose nahi hoga)
    const ticket = await SupportTicket.create({
      ticketId: makeTicketId(),
      workspaceId: rawWorkspaceId,
      userId,
      userName,
      userEmail,
      category: safeCategory,
      subject: cleanSubject,
      message: cleanMessage,
      sku: String(sku || "").trim(),
      rating: safeRating,
      feedbackType: safeFeedbackType,
    });

    // 2. Emails bhejo aur delivery status DB mein save karo
    const emailStatus = await sendSupportEmails(ticket);
    ticket.emailStatus = emailStatus;
    await ticket.save();

    return res.status(201).json({
      ok: true,
      ticketId: ticket.ticketId,
      status: ticket.status,
      rating: ticket.rating,
      feedbackType: ticket.feedbackType,
      confirmationEmailSent: emailStatus.userConfirmed,
    });
  } catch (err) {
    console.error("Support ticket error:", err);
    return res.status(500).json({ error: "Could not submit your request." });
  }
};

// GET /api/v1/support/tickets
export const listSupportTickets = async (req, res) => {
  try {
    const rawWorkspaceId = String(req.query?.workspaceId || "").trim();
    const userId = getRequestUserId(req);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();

    let filter;
    if (rawWorkspaceId) {
      const workspace = await ensureWorkspaceAccess(rawWorkspaceId, req, res);
      if (!workspace) return;
      filter = { workspaceId: rawWorkspaceId };
    } else if (userId && userEmail) {
      filter = { $or: [{ userId }, { userEmail }] };
    } else if (userId) {
      filter = { userId };
    } else if (userEmail) {
      filter = { userEmail };
    } else {
      return res.status(401).json({ error: "Authentication required." });
    }

    const tickets = await SupportTicket.find(filter)
      .sort({ createdAt: -1 })
      .limit(50)
      .select(
        "ticketId category subject status sku rating feedbackType emailStatus.userConfirmed createdAt"
      );

    return res.json({ tickets });
  } catch (err) {
    console.error("List support tickets error:", err);
    return res.status(500).json({ error: "Could not load requests." });
  }
};
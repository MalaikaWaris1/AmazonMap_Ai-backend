import crypto from "crypto";
import express from "express";
import SupportTicket from "../models/SupportTicket.js";
import { sendSupportEmails } from "../utils/supportMailer.js";
// Apna existing auth middleware yahan import kar lena:
// import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

const ALLOWED_FEEDBACK_TYPES = new Set([
  "review",
  "feature",
  "improvement",
  "ux",
]); // <-- ADDED

function makeTicketId() {
  return `SUP-${crypto.randomInt(100000, 999999)}`;
}

// POST /api/v1/support/tickets
router.post("/tickets", /* requireAuth, */ async (req, res) => {
  try {
    const {
      category = "other",
      subject = "",
      message = "",
      sku = "",
      email = "",
      name = "",
      workspaceId = "",
      rating = null, // <-- ADDED
      feedbackType = "", // <-- ADDED
    } = req.body || {};

    const userEmail = String(req.user?.email || email).trim().toLowerCase();
    if (!subject.trim() || !message.trim() || !userEmail) {
      return res.status(400).json({
        error: "Subject, message, and email are required.",
      });
    }

    // Sirf feedback category ke liye valid 1–5 rating aur feedbackType save karo
    const rawRating = Number(rating); // <-- ADDED
    const safeRating =
      category === "feedback" &&
      Number.isFinite(rawRating) &&
      rawRating >= 1 &&
      rawRating <= 5
        ? Math.round(rawRating)
        : null; // <-- ADDED
    const safeFeedbackType =
      category === "feedback" &&
      ALLOWED_FEEDBACK_TYPES.has(String(feedbackType))
        ? String(feedbackType)
        : ""; // <-- ADDED

    // 1. Pehle DB mein save karo (SMTP fail bhi ho to ticket lose nahi hoga)
    const ticket = await SupportTicket.create({
      ticketId: makeTicketId(),
      workspaceId: String(req.user?.workspaceId || workspaceId || ""),
      userId: String(req.user?._id || ""),
      userName: String(req.user?.name || name || ""),
      userEmail,
      category,
      subject: subject.trim(),
      message: message.trim(),
      sku: String(sku || "").trim(),
      rating: safeRating, // <-- ADDED
      feedbackType: safeFeedbackType, // <-- ADDED
    });

    // 2. Emails bhejo aur delivery status DB mein save karo
    const emailStatus = await sendSupportEmails(ticket);
    ticket.emailStatus = emailStatus;
    await ticket.save();

    return res.status(201).json({
      ok: true,
      ticketId: ticket.ticketId,
      status: ticket.status,
      rating: ticket.rating, // <-- ADDED
      feedbackType: ticket.feedbackType, // <-- ADDED
      confirmationEmailSent: emailStatus.userConfirmed,
    });
  } catch (err) {
    console.error("Support ticket error:", err);
    return res.status(500).json({ error: "Could not submit your request." });
  }
});

// GET /api/v1/support/tickets (merchant ke "My requests" tab ke liye)
router.get("/tickets", /* requireAuth, */ async (req, res) => {
  try {
    const workspaceId = String(
      req.user?.workspaceId || req.query.workspaceId || ""
    );
    const userEmail = String(req.user?.email || "").toLowerCase();

    const filter = workspaceId ? { workspaceId } : { userEmail };
    const tickets = await SupportTicket.find(filter)
      .sort({ createdAt: -1 })
      .limit(50)
      .select(
        "ticketId category subject status sku rating feedbackType emailStatus.userConfirmed createdAt" // <-- rating feedbackType ADDED
      );

    return res.json({ tickets });
  } catch (err) {
    console.error("List support tickets error:", err);
    return res.status(500).json({ error: "Could not load requests." });
  }
});

export default router;
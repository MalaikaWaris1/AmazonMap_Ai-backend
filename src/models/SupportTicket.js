import mongoose from "mongoose";

const supportTicketSchema = new mongoose.Schema(
  {
    ticketId: { type: String, required: true, unique: true, index: true },
    workspaceId: { type: String, default: "", index: true },
    userId: { type: String, default: "" },
    userName: { type: String, default: "" },
    userEmail: { type: String, required: true, trim: true, lowercase: true },

    category: {
      type: String,
      enum: ["connection", "import", "validation", "publishing", "feedback", "other"],
      default: "other",
    },
    subject: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 4000 },
    sku: { type: String, default: "", trim: true },
    rating: { type: Number, min: 1, max: 5, default: null }, // <-- ADDED
    feedbackType: { type: String, default: "" }, // <-- ADDED
    // Mateen ke admin panel ke liye status & email tracking
    status: {
      type: String,
      enum: ["OPEN", "IN_PROGRESS", "WAITING_ON_USER", "RESOLVED"],
      default: "OPEN",
    },
    emailStatus: {
      adminNotified: { type: Boolean, default: false },
      userConfirmed: { type: Boolean, default: false },
      error: { type: String, default: "" },
      lastAttemptAt: { type: Date },
    },
    
    adminNote: { type: String, default: "" },
  },
  { timestamps: true }
);

export default mongoose.model("SupportTicket", supportTicketSchema);
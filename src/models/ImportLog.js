import mongoose, { Schema } from "mongoose";

const importLogSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    importedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    importedByRole: {
      type: String,
      enum: ["admin", "member", null],
      default: null,
    },
    fetched: { type: Number, default: 0, min: 0 },
    created: { type: Number, default: 0, min: 0 },
    updated: { type: Number, default: 0, min: 0 },
    warnings: { type: Number, default: 0, min: 0 },
    failed: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["COMPLETED", "PARTIAL", "FAILED"],
      default: "COMPLETED",
    },
  },
  { timestamps: true }
);

importLogSchema.index({ workspaceId: 1, createdAt: -1 });

export const ImportLog = mongoose.model("ImportLog", importLogSchema);
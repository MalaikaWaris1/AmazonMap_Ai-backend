import mongoose, { Schema } from "mongoose";

const dataCleaningAuditSchema = new Schema({
    workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
    totalProducts: { type: Number, default: 0 },
    missingValuesCount: { type: Number, default: 0 },
    missingValuesPercent: { type: Number, default: 0 },
    formattingNormalizedCount: { type: Number, default: 0 },
    formattingNormalizedPercent: { type: Number, default: 0 },
    skusReconciledCount: { type: Number, default: 0 },
    skusReconciledPercent: { type: Number, default: 0 }
}, { timestamps: true });

export const DataCleaningAudit = mongoose.model("DataCleaningAudit", dataCleaningAuditSchema);
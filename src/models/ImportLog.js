import mongoose, { Schema } from "mongoose";

const importLogSchema = new Schema({
    workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
    fetched: { type: Number, default: 0 },
    created: { type: Number, default: 0 },
    updated: { type: Number, default: 0 },
    warnings: { type: Number, default: 0 }
}, { timestamps: true });

export const ImportLog = mongoose.model("ImportLog", importLogSchema);
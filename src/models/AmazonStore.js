import mongoose, { Schema } from "mongoose";

const amazonStoreSchema = new Schema(
    {
        workspaceId: {
            type: Schema.Types.ObjectId,
            ref: "Workspace",
            required: true,
            unique: true,
        },
        marketplaceId: {
            type: String,
            required: true,
            trim: true,
        },
        nickname: {
            type: String,
            trim: true,
            maxlength: 60,
            default: "Sandbox Store",
        },
        isActive: {
            type: Boolean,
            default: true,
        },
    },
    { timestamps: true }
);

export const AmazonStore = mongoose.model("AmazonStore", amazonStoreSchema);
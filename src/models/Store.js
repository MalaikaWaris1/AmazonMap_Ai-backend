import mongoose, { Schema } from "mongoose";

const storeSchema = new Schema(
    {
        workspaceId: {
            type: Schema.Types.ObjectId,
            ref: "Workspace",
            required: true,
            unique: true,
        },
        shopDomain: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
        accessToken: {
            type: String,
            required: true,
            select: false,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
    },
    { timestamps: true }
);

export const Store = mongoose.model("Store", storeSchema);
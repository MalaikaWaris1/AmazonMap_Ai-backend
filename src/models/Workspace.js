import mongoose, { Schema } from "mongoose";

const workspaceSchema = new Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        owner: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        inviteToken: {
            type: String,
            required: true,
            unique: true,
        },
        members: [
            {
                user: {
                    type: Schema.Types.ObjectId,
                    ref: "User",
                    required: true,
                },
                role: {
                    type: String,
                    enum: ["admin", "member"],
                    default: "admin",
                },
            },
        ],
    },
    { timestamps: true }
);

workspaceSchema.index({ "members.user": 1 });

export const Workspace = mongoose.model("Workspace", workspaceSchema);
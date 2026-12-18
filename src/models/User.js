import mongoose, { Schema } from "mongoose";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";

const userSchema = new Schema(
    {
        fullName: {
            type: String,
            required: true,
            trim: true,
            index: true,
        },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        password: {
            type: String,
            // Password is optional for accounts created via Google OAuth
            required: function () {
                return !this.googleId;
            },
        },
        googleId: {
            type: String,
            sparse: true,
        },
        refreshToken: {
            type: String,
        },
        lastLogin: {
            type: Date,
        },
        forgotPasswordToken: {
            type: String,
        },
        forgotPasswordExpiry: {
            type: Date,
        },
    },
    { timestamps: true }
);

// Hash password before saving when it is newly set or modified
userSchema.pre("save", async function () {
    if (!this.isModified("password") || !this.password) return;
    this.password = await bcrypt.hash(this.password, 10);
});

// Compare plain-text password against stored hash
userSchema.methods.isPasswordCorrect = async function (password) {
    if (!this.password || !password) return false;
    return await bcrypt.compare(password, this.password);
};

// Validate jsonwebtoken timespan values (e.g. "15m", "1d", "10d", or positive seconds)
const resolveTokenExpiry = (rawValue, fallback, envName) => {
    const cleaned = String(rawValue ?? "").trim();

    if (/^[1-9]\d*$/.test(cleaned)) return Number(cleaned);
    if (/^[1-9]\d*(ms|s|m|h|d|w|y)$/i.test(cleaned)) return cleaned;

    console.warn(
        `[JWT] Invalid ${envName}: ${JSON.stringify(rawValue)}. Falling back to "${fallback}".`
    );
    return fallback;
};

// Generate short-lived access token
userSchema.methods.generateAccessToken = function () {
    const expiresIn = resolveTokenExpiry(
        process.env.ACCESS_TOKEN_EXPIRY,
        "1d",
        "ACCESS_TOKEN_EXPIRY"
    );

    return jwt.sign(
        { _id: this._id, email: this.email, fullName: this.fullName },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn }
    );
};

// Generate refresh token for session renewal
userSchema.methods.generateRefreshToken = function () {
    const expiresIn = resolveTokenExpiry(
        process.env.REFRESH_TOKEN_EXPIRY,
        "10d",
        "REFRESH_TOKEN_EXPIRY"
    );

    return jwt.sign(
        { _id: this._id },
        process.env.REFRESH_TOKEN_SECRET,
        { expiresIn }
    );
};

// Create SHA-256 hashed reset token (15-minute expiry) and return plain token for email link
userSchema.methods.createPasswordResetToken = function () {
    const resetToken = crypto.randomBytes(20).toString("hex");

    this.forgotPasswordToken = crypto
        .createHash("sha256")
        .update(resetToken)
        .digest("hex");
    this.forgotPasswordExpiry = Date.now() + 15 * 60 * 1000;

    return resetToken;
};

export const User = mongoose.model("User", userSchema);
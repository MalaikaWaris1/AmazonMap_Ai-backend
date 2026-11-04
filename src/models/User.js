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
            index: true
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
            required: function() { return !this.googleId; } // Google login walo ke liye password zaroori nahi
        },
        googleId: {
            type: String, // Jab Continue with Google use hoga
            sparse: true
        },
        refreshToken: {
            type: String
        },
        lastLogin: {
            type: Date 
        },
        // Forget Password ke liye nayi fields
        forgotPasswordToken: {
            type: String
        },
        forgotPasswordExpiry: {
            type: Date
        }
    },
    { timestamps: true }
);

// Password encrypt karna (Save hone se pehle)
userSchema.pre("save", async function (next) {
    if (!this.isModified("password")) return next();
    this.password = await bcrypt.hash(this.password, 10);
    next();
});

// Password check karna
userSchema.methods.isPasswordCorrect = async function (password) {
    return await bcrypt.compare(password, this.password);
};

// Access Token Generate
userSchema.methods.generateAccessToken = function () {
    return jwt.sign(
        { _id: this._id, email: this.email, fullName: this.fullName },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn: process.env.ACCESS_TOKEN_EXPIRY }
    );
};

// Refresh Token Generate
userSchema.methods.generateRefreshToken = function () {
    return jwt.sign(
        { _id: this._id },
        process.env.REFRESH_TOKEN_SECRET,
        { expiresIn: process.env.REFRESH_TOKEN_EXPIRY }
    );
};

// Password Reset Token Generate karna
userSchema.methods.createPasswordResetToken = function () {
    // 1. Ek random plain token banana (Yeh user ko email mein jayega)
    const resetToken = crypto.randomBytes(20).toString("hex");

    // 2. Token ko encrypt (hash) kar ke database mein save karna (Security ke liye)
    this.forgotPasswordToken = crypto.createHash("sha256").update(resetToken).digest("hex");
    
    // 3. Token ki expiry set karna (15 minutes = 15 * 60 * 1000 milliseconds)
    this.forgotPasswordExpiry = Date.now() + 15 * 60 * 1000; 

    return resetToken; // Plain token return kar rahe hain taake email mein bhej sakein
};

export const User = mongoose.model("User", userSchema);
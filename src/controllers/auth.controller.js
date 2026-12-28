import crypto from "crypto";
import { OAuth2Client } from "google-auth-library";
import { User } from "../models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendEmail } from "../utils/sendEmail.js";

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// Validation helpers matching frontend rules
const EMAIL_REGEX =
    /^[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,15}$/;
const FULL_NAME_REGEX = /^[A-Za-z][A-Za-z\s.'-]{1,49}$/;
const SAFE_USER_FIELDS =
    "-password -refreshToken -forgotPasswordToken -forgotPasswordExpiry";
const GENERIC_RESET_MESSAGE =
    "If an account exists with this email, a password reset link has been sent.";

const normalizeEmail = (email = "") => String(email).trim().toLowerCase();

const isValidEmail = (email = "") => {
    if (!email || email.includes("..")) return false;
    const [localPart] = email.split("@");
    if (!localPart || localPart.startsWith(".") || localPart.endsWith(".")) return false;
    return EMAIL_REGEX.test(email);
};

const isStrongPassword = (pwd = "") => {
    if (typeof pwd !== "string") return false;
    if (pwd.length < 8 || pwd.length > 64 || /\s/.test(pwd)) return false;
    return (
        /[A-Z]/.test(pwd) &&
        /[a-z]/.test(pwd) &&
        /[0-9]/.test(pwd) &&
        /[^A-Za-z0-9\s]/.test(pwd)
    );
};

// Use secure cross-site cookies in production and lax HTTP cookies on localhost
const getCookieOptions = () => {
    const isProduction = process.env.NODE_ENV === "production";
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
    };
};

// Generate and persist access/refresh tokens for a user
const generateAccessAndRefreshTokens = async (userId) => {
    const user = await User.findById(userId);
    const accessToken = user.generateAccessToken();
    const refreshToken = user.generateRefreshToken();

    user.refreshToken = refreshToken;
    user.lastLogin = Date.now();
    await user.save({ validateBeforeSave: false });

    return { accessToken, refreshToken };
};

// 1. REGISTER USER
export const registerUser = asyncHandler(async (req, res) => {
    const { fullName, email, password, confirmPassword } = req.body || {};
    const cleanName = String(fullName || "").trim();
    const cleanEmail = normalizeEmail(email);

    if (!cleanName || !cleanEmail || !password || !confirmPassword) {
        return res.status(400).json({ error: "All fields are required" });
    }
    if (!FULL_NAME_REGEX.test(cleanName)) {
        return res.status(400).json({
            error: "Please enter a valid full name (letters only, at least 2 characters)",
        });
    }
    if (!isValidEmail(cleanEmail)) {
        return res.status(400).json({
            error: "Please enter a valid email address (e.g. name@gmail.com)",
        });
    }
    if (!isStrongPassword(password)) {
        return res.status(400).json({
            error: "Password must be 8-64 characters with uppercase, lowercase, number, special character, and no spaces",
        });
    }
    if (password !== confirmPassword) {
        return res.status(400).json({ error: "Passwords do not match" });
    }

    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
        return res.status(409).json({ error: "User with email already exists" });
    }

    const user = await User.create({
        fullName: cleanName,
        email: cleanEmail,
        password,
    });
    const createdUser = await User.findById(user._id).select(SAFE_USER_FIELDS);

    return res.status(201).json({
        message: "User registered successfully",
        user: createdUser,
    });
});

// 2. LOGIN USER
export const loginUser = asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = normalizeEmail(email);

    if (!cleanEmail || !password) {
        return res.status(400).json({ error: "Email and password are required" });
    }
    if (!isValidEmail(cleanEmail)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
    }

   const user = await User.findOne({ email: cleanEmail });
    if (!user) {
        return res.status(401).json({ error: "Invalid credentials" });
    }
    if (!user.password && user.googleId) {
        return res.status(400).json({
            error: "This account uses Google Sign-In. Please continue with Google.",
        });
    }

    const isPasswordValid = await user.isPasswordCorrect(password);
    if (!isPasswordValid) {
        return res.status(401).json({ error: "Invalid credentials" });
    }

    const { accessToken, refreshToken } = await generateAccessAndRefreshTokens(user._id);
    const loggedInUser = await User.findById(user._id).select(SAFE_USER_FIELDS);
    const cookieOptions = getCookieOptions();

    return res
        .status(200)
        .cookie("accessToken", accessToken, cookieOptions)
        .cookie("refreshToken", refreshToken, cookieOptions)
        .json({
            message: "User logged in successfully",
            user: loggedInUser,
            accessToken,
        });
});

// 3. LOGOUT USER
export const logoutUser = asyncHandler(async (req, res) => {
    await User.findByIdAndUpdate(
        req.user._id,
        { $unset: { refreshToken: 1 } },
        { new: true }
    );

    const cookieOptions = getCookieOptions();
    return res
        .status(200)
        .clearCookie("accessToken", cookieOptions)
        .clearCookie("refreshToken", cookieOptions)
        .json({ message: "User logged out successfully" });
});

// 4. CONTINUE WITH GOOGLE
export const googleLogin = asyncHandler(async (req, res) => {
    const { token } = req.body || {};

    if (!token) {
        return res.status(400).json({ error: "Google token is required" });
    }
    if (!process.env.GOOGLE_CLIENT_ID) {
        return res.status(500).json({ error: "Google OAuth is not configured on the server" });
    }

    let payload;
    try {
        const ticket = await client.verifyIdToken({
            idToken: token,
            audience: process.env.GOOGLE_CLIENT_ID,
        });
        payload = ticket.getPayload();
    } catch {
        return res.status(401).json({ error: "Invalid or expired Google token" });
    }

    const cleanEmail = normalizeEmail(payload?.email);
    const name = String(payload?.name || "Seller").trim();
    const googleId = payload?.sub;

    if (!cleanEmail || !googleId) {
        return res.status(401).json({ error: "Unable to verify Google account details" });
    }

    let user = await User.findOne({ email: cleanEmail });

    if (!user) {
        user = await User.create({
            fullName: name,
            email: cleanEmail,
            googleId,
        });
    } else if (!user.googleId) {
        user.googleId = googleId;
        await user.save({ validateBeforeSave: false });
    }

    const { accessToken, refreshToken } = await generateAccessAndRefreshTokens(user._id);
    const loggedInUser = await User.findById(user._id).select(SAFE_USER_FIELDS);
    const cookieOptions = getCookieOptions();

    return res
        .status(200)
        .cookie("accessToken", accessToken, cookieOptions)
        .cookie("refreshToken", refreshToken, cookieOptions)
        .json({
            message: "Google login successful",
            user: loggedInUser,
            accessToken,
        });
});

// 5. FORGOT PASSWORD
export const forgotPassword = asyncHandler(async (req, res) => {
    const cleanEmail = normalizeEmail(req.body?.email);

    if (!cleanEmail || !isValidEmail(cleanEmail)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
    }

    // Return the same message whether or not the account exists to prevent email enumeration
    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
        return res.status(200).json({ message: GENERIC_RESET_MESSAGE });
    }

    const resetToken = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });

    // Strip any trailing slash and support comma-separated CORS origins
    const frontendBaseUrl = (
        process.env.FRONTEND_URL ||
        process.env.CORS_ORIGIN?.split(",")[0] ||
        "http://localhost:5173"
    )
        .trim()
        .replace(/\/+$/, "");

    const resetUrl = `${frontendBaseUrl}/reset-password/${resetToken}`;
    const message =
        `You requested a password reset for your AmazonMap AI account.\n\n` +
        `Click the link below to set a new password:\n${resetUrl}\n\n` +
        `This link will expire in 15 minutes. If you did not request this, please ignore this email.`;

    try {
        await sendEmail({
            email: user.email,
            subject: "AmazonMap AI - Password Reset Request",
            message,
        });

        return res.status(200).json({ message: GENERIC_RESET_MESSAGE });
    } catch {
        user.forgotPasswordToken = undefined;
        user.forgotPasswordExpiry = undefined;
        await user.save({ validateBeforeSave: false });

        return res.status(500).json({ error: "Email could not be sent. Please try again later." });
    }
});

// 6. RESET PASSWORD
export const resetPassword = asyncHandler(async (req, res) => {
    const token = String(req.params?.token || "").trim();
    const { newPassword } = req.body || {};

    if (!token) {
        return res.status(400).json({ error: "Reset token is required" });
    }
    if (!isStrongPassword(newPassword)) {
        return res.status(400).json({
            error: "New password must be 8-64 characters with uppercase, lowercase, number, special character, and no spaces",
        });
    }

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

    const user = await User.findOne({
        forgotPasswordToken: hashedToken,
        forgotPasswordExpiry: { $gt: Date.now() },
    });

    if (!user) {
        return res.status(400).json({ error: "Invalid or expired reset token" });
    }

    // Update password, clear reset fields, and revoke existing refresh token sessions
    user.password = newPassword;
    user.forgotPasswordToken = undefined;
    user.forgotPasswordExpiry = undefined;
    user.refreshToken = undefined;

    await user.save();

    const cookieOptions = getCookieOptions();
    return res
        .status(200)
        .clearCookie("accessToken", cookieOptions)
        .clearCookie("refreshToken", cookieOptions)
        .json({
            message: "Password reset successfully. You can now log in.",
        });
});
// PATCH /api/v1/auth/profile — Seller Full Name update
export const updateProfile = asyncHandler(async (req, res) => {
    const rawName = String(req.body?.fullName ?? "").trim();

    if (!rawName) {
        return res.status(400).json({ error: "Full name cannot be empty." });
    }
    if (rawName.length < 2 || rawName.length > 100) {
        return res.status(400).json({
            error: "Full name must be between 2 and 100 characters.",
        });
    }

    const updatedUser = await User.findByIdAndUpdate(
        req.user._id,
        { $set: { fullName: rawName } },
        { new: true, runValidators: true }
    ).select("-password -refreshToken -forgotPasswordToken -forgotPasswordExpiry");

    if (!updatedUser) {
        return res.status(404).json({ error: "User not found." });
    }

    return res.status(200).json({
        message: "Profile updated successfully.",
        user: updatedUser,
    });
});

// PATCH /api/v1/auth/change-password — Existing password verify karke update
export const changePassword = asyncHandler(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword ?? "");
    const newPassword = String(req.body?.newPassword ?? "");

    if (!currentPassword || !newPassword) {
        return res.status(400).json({
            error: "Current password and new password are required.",
        });
    }
    if (newPassword.length < 6) {
        return res.status(400).json({
            error: "New password must be at least 6 characters.",
        });
    }
    if (newPassword === currentPassword) {
        return res.status(400).json({
            error: "New password must be different from your current password.",
        });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
        return res.status(404).json({ error: "User not found." });
    }

    // Google OAuth account jis ka abhi password set nahi
    if (!user.password) {
        return res.status(400).json({
            error: "This account uses Google sign-in and has no password yet. Use Forgot Password to set one.",//may be change later...invalid credentials..
        });
    }

    const isMatch = await user.isPasswordCorrect(currentPassword);
    if (!isMatch) {
        return res.status(400).json({
            error: "Current password is incorrect.",
        });
    }

    // User.js ka pre("save") hook password ko khud bcrypt hash kar dega
    user.password = newPassword;
    await user.save();

    return res.status(200).json({
        message: "Password updated successfully.",
    });
});
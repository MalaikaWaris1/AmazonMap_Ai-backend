import { User } from "../models/User.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { OAuth2Client } from "google-auth-library";
import crypto from "crypto";
import { sendEmail } from "../utils/sendEmail.js";

// Google Auth Client setup
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// Helper function: Dono tokens generate karne ke liye
const generateAccessAndRefreshTokens = async (userId) => {
    const user = await User.findById(userId);
    const accessToken = user.generateAccessToken();
    const refreshToken = user.generateRefreshToken();

    user.refreshToken = refreshToken;
    user.lastLogin = Date.now();
    await user.save({ validateBeforeSave: false }); // DB mein refresh token save karein

    return { accessToken, refreshToken };
};

// 1. REGISTER
export const registerUser = asyncHandler(async (req, res) => {
    const { fullName, email, password } = req.body;

    if (!fullName || !email || !password) {
        return res.status(400).json({ error: "All fields are required" });
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
        return res.status(409).json({ error: "User with email already exists" });
    }

    const user = await User.create({ fullName, email, password });
    const createdUser = await User.findById(user._id).select("-password -refreshToken");

    res.status(201).json({ message: "User registered successfully", user: createdUser });
});

// 2. LOGIN
export const loginUser = asyncHandler(async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ error: "Email and password are required" });
    }

    const user = await User.findOne({ email });
    if (!user) {
        return res.status(404).json({ error: "User does not exist" });
    }

    const isPasswordValid = await user.isPasswordCorrect(password);
    if (!isPasswordValid) {
        return res.status(401).json({ error: "Invalid credentials" });
    }

    const { accessToken, refreshToken } = await generateAccessAndRefreshTokens(user._id);
    const loggedInUser = await User.findById(user._id).select("-password -refreshToken");

    // Strict Security: Tokens ko HTTP-only Cookies mein bhej rahe hain taake XSS attacks na hon
    const options = { httpOnly: true, secure: true };

    res.status(200)
        .cookie("accessToken", accessToken, options)
        .cookie("refreshToken", refreshToken, options)
        .json({ message: "User logged in successfully", user: loggedInUser, accessToken });
});

// 3. LOGOUT
export const logoutUser = asyncHandler(async (req, res) => {
    await User.findByIdAndUpdate(req.user._id, { $unset: { refreshToken: 1 } }, { new: true });

    const options = { httpOnly: true, secure: true };
    res.status(200)
        .clearCookie("accessToken", options)
        .clearCookie("refreshToken", options)
        .json({ message: "User logged out successfully" });
});

// 4. CONTINUE WITH GOOGLE
export const googleLogin = asyncHandler(async (req, res) => {
    const { token } = req.body; // Frontend se aane wala Google ID Token

    if (!token) {
        return res.status(400).json({ error: "Google token is required" });
    }

    // Google ke server se token verify karna
    const ticket = await client.verifyIdToken({
        idToken: token,
        audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    const { email, name, sub: googleId } = payload;

    // Database mein user talash karna
    let user = await User.findOne({ email });

    if (!user) {
        // Agar user pehli baar Google se aya hai, toh naya account banayen
        user = await User.create({
            fullName: name,
            email: email,
            googleId: googleId,
        });
    } else if (!user.googleId) {
        // Agar user ka account pehle se hai par Google se link nahi, toh link kar dein
        user.googleId = googleId;
        await user.save({ validateBeforeSave: false });
    }

    // Secure JWT tokens generate karein
    const { accessToken, refreshToken } = await generateAccessAndRefreshTokens(user._id);
    const loggedInUser = await User.findById(user._id).select("-password -refreshToken");

    const options = { httpOnly: true, secure: true };

    res.status(200)
        .cookie("accessToken", accessToken, options)
        .cookie("refreshToken", refreshToken, options)
        .json({ message: "Google login successful", user: loggedInUser, accessToken });
});
        // 5. FORGOT PASSWORD
export const forgotPassword = asyncHandler(async (req, res) => {
    const { email } = req.body;
    const user = await User.findOne({ email });

    if (!user) {
        return res.status(404).json({ error: "User not found with this email" });
    }

    const resetToken = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });

    // Frontend ka URL jahan user email link par click kar ke jayega
    const resetUrl = `${process.env.CORS_ORIGIN}/reset-password/${resetToken}`;
    const message = `Aapne password reset ki request ki hai. Apne password ko reset karne ke liye is link par click karein: \n\n ${resetUrl} \n\n Yeh link 15 minute mein expire ho jayega.`;

    try {
        await sendEmail({
            email: user.email,
            subject: "AmazonMap AI - Password Reset Request",
            message: message,
        });

        res.status(200).json({ message: "Password reset link sent to email" });
    } catch (error) {
        user.forgotPasswordToken = undefined;
        user.forgotPasswordExpiry = undefined;
        await user.save({ validateBeforeSave: false });

        return res.status(500).json({ error: "Email could not be sent. Try again later." });
    }
});

// 6. RESET PASSWORD
export const resetPassword = asyncHandler(async (req, res) => {
    const { token } = req.params; // URL se token nikalna
    const { newPassword } = req.body; // Form se naya password

    // URL wale plain token ko wapas encrypt kar ke database wale token se match karna
    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

    const user = await User.findOne({
        forgotPasswordToken: hashedToken,
        forgotPasswordExpiry: { $gt: Date.now() }, // Check karna ke expire toh nahi hua
    });

    if (!user) {
        return res.status(400).json({ error: "Invalid or expired reset token" });
    }

    // Naya password set karna
    user.password = newPassword;
    user.forgotPasswordToken = undefined;
    user.forgotPasswordExpiry = undefined;
    
    await user.save(); // pre('save') middleware automatically password ko hash kar dega

    res.status(200).json({ message: "Password reset successfully. You can now login." });
});

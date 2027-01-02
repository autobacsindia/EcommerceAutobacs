import { companyLoginClosed, loginPaused, LOGIN_PAUSED_MESSAGE } from '../services/staffAuthority.js';
import express from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { adminSessionContext } from "../utils/adminSessionContext.js";
import fetch from "node-fetch";
import { getRedisClient } from "../services/redisClient.js";
import User from "../models/User.js";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import { 
  validateRegister, 
  validateLogin, 
  validateForgotPassword,
  validateResetPassword,
  validateTokenQuery,
  validateRefreshTokenInput,
  validateResendVerification
} from "../middleware/validationMiddleware.js";
import { 
  registerRateLimit, 
  loginRateLimit, 
  authenticationRateLimit,
  failedLoginRateLimit,
  forgotPasswordRateLimit,
  resetPasswordRateLimit,
  resendVerificationRateLimit,
  verifyEmailRateLimit,
  refreshTokenRateLimit,
  magicLinkRequestRateLimit,
  magicLinkVerifyRateLimit
} from "../middleware/rateLimitMiddleware.js";
import { protect, optionalAuth } from "../middleware/authMiddleware.js";
import { parseSignupType, signupChangeRecord, shapeAccountType } from "../services/customerTypeService.js";
import { generateTokenPair as generateCryptoTokenPair, hashToken } from "../utils/tokenUtils.js";
import { passwordResetEmail, emailVerificationEmail, passwordChangedEmail } from "../utils/emailTemplates.js";
import { 
  requestMagicLink,
  verifyMagicLink,
  resendMagicLink
} from "../controllers/magicLinkController.js";
import emailHandler from "../services/emailHandler.js";
import { emailTrack } from '../services/customerMessageLog.js';
import { describeStaff } from "../services/staffService.js";
import sessionStore from "../services/sessionStore.js";
import { isTeamAppClient, tokenBody, ROAVION_APP_CLIENT } from "../utils/teamAppClient.js";
import { signInWithApple, AppleSignInError, revokeAppleGrant } from "../services/auth/appleSignIn.js";
import { deleteCustomerAccount, deletionPreview, AccountDeletionError } from "../services/account/accountDeletionService.js";
import auditLogger from "../services/auditLogger.js";
import { startOAuthState, finishOAuthState, rememberHandoff, isOwnHandoff } from "../utils/oauthState.js";
import {
  AppSignInError, exchangeAppCode, finishAppCallback, isAppState, startAppSignIn,
} from "../services/auth/appGoogleSignIn.js";
import { 
  generateTokenPair as generateSessionTokenPair,
  storeRefreshToken,
  validateRefreshToken,
  findUserByRefreshToken,
  revokeRefreshToken,
  revokeAllRefreshTokens,
  rotateRefreshToken,
  logLoginAttempt,
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
  setAccessTokenCookie,
  clearAccessTokenCookie,
  waitForRotationGrace
} from "../utils/sessionManager.js";

const router = express.Router();

const oauthRedis = getRedisClient();

// Send the welcome email exactly once, when an account first becomes verified.
// The `welcomeEmailSentAt` flag is claimed atomically so concurrent requests (or a
// double-clicked verify link) never send two. Best-effort and fire-and-forget:
// never blocks or fails the caller. A failed send does not retry (welcome is
// non-critical; the user still got their verification/login flow).
// Account emails are recorded in the customer message history for CUSTOMERS only:
// staff and admins reset passwords too, and those are not customer messages.
const customerOnly = (user) => (user && (!user.role || user.role === 'customer') ? user : null);
const accountTrack = (event, user) => (customerOnly(user) ? emailTrack(event, { user }) : undefined);

const sendWelcomeOnce = async (user) => {
  try {
    const claim = await User.updateOne(
      { _id: user._id, welcomeEmailSentAt: { $exists: false } },
      { $set: { welcomeEmailSentAt: new Date() } }
    );
    if (claim.modifiedCount !== 1) return; // already sent or claimed elsewhere

    const result = await emailHandler.sendWelcomeEmail(user.email, { name: user.name, user: customerOnly(user), record: !!customerOnly(user) });
    if (process.env.NODE_ENV !== 'test' && !result?.success) {
      console.error(`[Auth] Welcome email NOT sent to ${user.email}: ${result?.error || 'email service unavailable'}`);
    }
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[Auth] Failed to send welcome email:', error);
    }
  }
};

// @route   POST /auth/register
// @desc    Register a new user
// @access  Public
router.post("/register", registerRateLimit, validateRegister, asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;

  // "Business or personal?" (owner 2026-11-30). Validated BEFORE anything is
  // written, so a mistyped GSTIN never leaves a half-made account behind.
  // Absent → an older client (the phone app) that does not ask yet: the account
  // is personal and the website asks once after login.
  const signupType = parseSignupType(req.body);

  // Check if user exists
  const existingUser = await User.findOne({ email });
  if (existingUser) {
    return res.status(400).json({ 
      success: false,
      message: "User with this email already exists" 
    });
  }

  // Hash password
  const salt = await bcrypt.genSalt(10);
  const passwordHash = await bcrypt.hash(password, salt);

  // Generate verification token
  const { token: verificationToken, hashedToken: verificationTokenHash } = generateCryptoTokenPair();

  // Create user with verification token
  const newUser = new User({ 
    name: name.trim(), 
    email: email.toLowerCase(), 
    passwordHash,
    isVerified: false,
    verificationToken: verificationTokenHash,
    verificationTokenExpire: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
    ...(signupType
      ? {
        buyerType: signupType.buyerType,
        ...(signupType.businessProfile && { businessProfile: signupType.businessProfile }),
        buyerTypeChanges: [signupChangeRecord(signupType.buyerType, signupType.businessProfile)],
      }
      : { buyerTypePending: true }),
  });
  await newUser.save();

  // Generate JWT and refresh tokens for auto-login
  const ipAddress = req.ip || req.connection.remoteAddress;
  const userAgent = req.headers['user-agent'];
  const tokens = generateSessionTokenPair(newUser, ipAddress, userAgent);
  
  // Store refresh token
  await storeRefreshToken(
    newUser,
    tokens.refreshToken,
    tokens.refreshTokenExpiry,
    ipAddress,
    userAgent
  );
  
  // A phone app gets the pair in the body instead (utils/teamAppClient.js);
  // everyone else: BOTH tokens as httpOnly cookies (SECURE - XSS protected).
  const appClient = isTeamAppClient(req);
  if (!appClient) {
    setAccessTokenCookie(res, tokens.accessToken, tokens.accessTokenExpiry);
    setRefreshTokenCookie(res, tokens.refreshToken, tokens.refreshTokenExpiry);
  }

  // Log successful registration
  await logLoginAttempt(newUser, true, ipAddress, userAgent);

  // Create verification URL
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  const verifyUrl = `${frontendUrl}/verify-email?token=${verificationToken}`;

  // Send verification email
  const emailTemplate = emailVerificationEmail({
    name: newUser.name,
    verifyUrl,
    expiresInHours: 24
  });

  try {
    const result = await emailHandler.sendEmail({
      to: newUser.email,
      track: accountTrack('account_verification', newUser),
      subject: emailTemplate.subject,
      text: emailTemplate.text,
      html: emailTemplate.html
    });

    if (process.env.NODE_ENV !== 'test') {
      if (result?.success) {
        console.log(`[Auth] Verification email sent to ${newUser.email}`);
      } else {
        console.error(`[Auth] Verification email NOT sent to ${newUser.email}: ${result?.error || 'email service unavailable'}`);
      }
    }
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[Auth] Failed to send verification email:', error);
    }
    // Continue with registration even if email fails
  }

  // NOTE: the welcome email is intentionally NOT sent here. It goes out only once the
  // user verifies their email (see the /verify-email handler and sendWelcomeOnce), so
  // we never welcome an unconfirmed/typo'd address.

  res.status(201).json({
    success: true,
    message: "User registered successfully. Please check your email to verify your account",
    // NOTE: Tokens are now set as httpOnly cookies, not in response body
    user: {
      id: newUser._id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      isVerified: newUser.isVerified,
      avatar: newUser.avatar?.url || '',
      phone: newUser.phone || '',
      ...shapeAccountType(newUser)
    },
    ...(appClient ? tokenBody(tokens) : {})
  });
}));

// @route   POST /auth/login
// @desc    Authenticate user and get token
// @access  Public
router.post("/login", loginRateLimit, validateLogin, asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  // An email, or a company-account username (no '@'; see config/staff.js).
  const user = email.includes('@')
    ? await User.findOne({ email: email.toLowerCase() })
    : await User.findOne({ username: email.toLowerCase(), companyAccount: true });
  // A company account whose access was removed cannot sign in at all — it is the
  // company's login, not a personal shopping account to fall back to. Answered
  // exactly like a wrong password, so it reveals nothing about the account.
  const blocked = companyLoginClosed(user);
  if (!user || blocked) {
    // Log failed attempt (for IP tracking)
    return failedLoginRateLimit(req, res, async () => {
      return res.status(401).json({ 
        success: false,
        message: "Invalid email or password" 
      });
    });
  }

  // Migrated WooCommerce accounts (ADR-005) have no password — phpass hashes were not
  // carried over. Route them to set a password instead of a dead-end "invalid" error.
  // (Gate strictly on mustResetPassword: social-login users also have an empty passwordHash
  // but should not be told to "set a password".)
  if (user.mustResetPassword) {
    return res.status(403).json({
      success: false,
      message: "Welcome back! Your account moved to our new site — set a password to continue.",
      code: "PASSWORD_RESET_REQUIRED"
    });
  }

  // Compare password. A migrated customer who has since signed in with Google has the
  // gate above lifted but still no passwordHash. bcrypt throws on a missing hash (a 500),
  // so that is answered exactly like a wrong password; "Forgot password" sets one.
  const isMatch = Boolean(user.passwordHash) && await bcrypt.compare(password, user.passwordHash);
  const ipAddress = req.headers['cf-connecting-ip'] || req.ip || req.connection.remoteAddress;
  const userAgent = req.headers['user-agent'];
  
  if (!isMatch) {
    // Log failed login attempt
    await logLoginAttempt(user, false, ipAddress, userAgent);

    // Apply failed login rate limiting
    return failedLoginRateLimit(req, res, async () => {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password"
      });
    });
  }

  // Said only after the right password, so it tells a stranger nothing.
  if (loginPaused(user)) {
    await logLoginAttempt(user, false, ipAddress, userAgent);
    return res.status(403).json({ success: false, message: LOGIN_PAUSED_MESSAGE, code: 'LOGIN_PAUSED' });
  }

  // Generate tokens with session management
  const tokens = generateSessionTokenPair(user, ipAddress, userAgent);
  
  // Store refresh token
  await storeRefreshToken(
    user,
    tokens.refreshToken,
    tokens.refreshTokenExpiry,
    ipAddress,
    userAgent
  );
  
  // The Autobacs Team app gets the pair in the body instead (utils/teamAppClient.js);
  // everyone else: BOTH tokens as httpOnly cookies (SECURE - XSS protected).
  const appClient = isTeamAppClient(req);
  if (!appClient) {
    setAccessTokenCookie(res, tokens.accessToken, tokens.accessTokenExpiry);
    setRefreshTokenCookie(res, tokens.refreshToken, tokens.refreshTokenExpiry);
  }
  
  // Bind session context for admin accounts at login time (not on first API call)
  if (user.role === 'admin') {
    const adminContext = adminSessionContext(req);
    await User.updateOne(
      { _id: user._id },
      {
        lastAdminIPHash: adminContext.ipHash,
        lastAdminUAHash: adminContext.uaHash,
      }
    );
  }

  // Log successful login
  await logLoginAttempt(user, true, ipAddress, userAgent);

  res.json({
    success: true,
    message: "Login successful",
    // NOTE: accessToken is now set as httpOnly cookie, not in response body
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      avatar: user.avatar?.url || '',
      phone: user.phone || '',
      // Team profile for staff (null otherwise) — lets the client land staff on /team.
      staff: describeStaff(user),
      username: user.username || null,
      ...shapeAccountType(user)
    },
    ...(appClient ? tokenBody(tokens) : {})
  });
}));

// @route   GET /auth/me
// @desc    Get current user info (for server-side verification)
// @access  Private
router.get("/me", protect, asyncHandler(async (req, res) => {
  // req.user is set by protect middleware (verified JWT)
  res.json({
    success: true,
    user: {
      id: req.user._id,
      email: req.user.email,
      name: req.user.name,
      role: req.user.role,
      isVerified: req.user.isVerified,
      // Profile picture (Cloudinary URL); empty string when none uploaded.
      avatar: req.user.avatar?.url || '',
      // The person's own number: fills "Edit profile", checkout and enquiry forms in the app.
      phone: req.user.phone || '',
      // Used by the frontend cache invalidation logic — if this value changes
      // (ban, role change, force-logout), the client detects it on next background
      // revalidation and immediately updates state without waiting for TTL expiry.
      sessionVersion: req.user.sessionVersion ?? 0,
      staff: describeStaff(req.user),
      username: req.user.username || null,
      // Signed in with Apple at least once: the app asks Apple again on
      // "Delete my account" so the Apple grant can be revoked.
      appleLinked: !!req.user.appleSub,
      // Business (B2B) / personal account + company details; `accountTypePending`
      // = a new Google/Facebook sign-up the website should ask once.
      ...shapeAccountType(req.user)
    }
  });
}));

// @route   POST /auth/refresh
// @desc    Refresh access token using refresh token
// @access  Public (but rate limited to prevent abuse)
router.post("/refresh", refreshTokenRateLimit, validateRefreshTokenInput, asyncHandler(async (req, res) => {
  // The app sends its token in the body; a stale cookie from an older build must not shadow it.
  const refreshToken = isTeamAppClient(req)
    ? (req.body?.refreshToken || req.cookies.refreshToken)
    : (req.cookies.refreshToken || req.body.refreshToken);
  // Hash of the presented token — the key under which a just-rotated successor
  // may have been cached (see rotateRefreshToken / sessionStore grace window).
  const presentedHash = crypto.createHash('sha256').update(refreshToken).digest('hex');

  // Apply a token pair to httpOnly cookies + respond. Shared by the normal
  // rotation path and the grace-replay path so both emit identical responses.
  const respondWithTokens = (tokens) => {
    // Autobacs Team app: the pair goes in the body, no cookies (utils/teamAppClient.js).
    if (isTeamAppClient(req)) {
      return res.json({ success: true, message: 'Token refreshed successfully', ...tokenBody(tokens) });
    }
    setAccessTokenCookie(res, tokens.accessToken, tokens.accessTokenExpiry);
    // Grace-cached tokens come back through JSON, so refreshTokenExpiry is a
    // string — normalize to a Date for the cookie's `expires`.
    setRefreshTokenCookie(res, tokens.refreshToken, new Date(tokens.refreshTokenExpiry));
    return res.json({
      success: true,
      message: 'Token refreshed successfully'
      // NOTE: Tokens are set as httpOnly cookies, not in the response body.
    });
  };

  try {
    const ipAddress = req.ip || req.connection.remoteAddress;
    const userAgent = req.headers['user-agent'];

    // Find user by refresh token (optimized lookup)
    const user = await findUserByRefreshToken(User, refreshToken);

    // Token not in the active set, or expired. This is the COMMON concurrency
    // case: a lagging request arrives after another request already rotated
    // this token away. If the successor is still within the grace window, replay
    // it so the client stays logged in instead of bouncing to /login.
    // WAIT for it: the winner swaps the token out of the user document BEFORE it
    // publishes the successor, so a request landing in that gap would find
    // neither and sign a two-tab user out (CI flake 2026-12-16, run 49799288709).
    if (!user || !(await validateRefreshToken(user, refreshToken))) {
      const grace = await waitForRotationGrace(presentedHash);
      if (grace) {
        return respondWithTokens(grace);
      }
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh token'
      });
    }

    // Rotate refresh token (revoke old, generate new; caches the successor for
    // the grace window internally).
    const tokens = await rotateRefreshToken(user, refreshToken, ipAddress, userAgent);

    if (process.env.NODE_ENV !== 'test') {
      console.log(`[Auth] Token refreshed for user: ${user.email}`);
    }

    return respondWithTokens(tokens);
  } catch (error) {
    // SECURITY: Handle refresh token reuse detection. Even here, a concurrent
    // legitimate request may have produced a grace successor — replay it rather
    // than force a re-login on a benign race.
    if (error.message === 'REFRESH_TOKEN_REUSE_DETECTED') {
      const grace = await sessionStore.getRotationGrace(presentedHash);
      if (grace) {
        return respondWithTokens(grace);
      }
      return res.status(401).json({
        success: false,
        message: 'Session revoked due to suspicious activity. Please login again.'
      });
    }

    if (process.env.NODE_ENV !== 'test') {
      console.error('[Auth] Token refresh error:', error);
    }
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired refresh token'
    });
  }
}));

// @route   POST /auth/logout
// @desc    Logout user (revoke refresh token)
// @access  Public
router.post("/logout", asyncHandler(async (req, res) => {
  // The app sends its token in the body; a stale cookie from an older build must not shadow it.
  const refreshToken = isTeamAppClient(req)
    ? (req.body?.refreshToken || req.cookies.refreshToken)
    : (req.cookies.refreshToken || req.body.refreshToken);

  if (refreshToken) {
    try {
      const user = await findUserByRefreshToken(User, refreshToken);
      if (user) {
        await revokeRefreshToken(user, refreshToken);
      }
    } catch (error) {
      console.error('[Auth] Error revoking token during logout:', error);
      // Continue with logout (clear cookie) even if DB update fails
    }
  }
  
  // Clear BOTH token cookies (SECURE - XSS protected)
  clearAccessTokenCookie(res);  // Clear access token cookie
  clearRefreshTokenCookie(res);  // Clear refresh token cookie
  
  res.json({
    success: true,
    message: 'Logged out successfully'
  });
}));

// @route   POST /auth/logout-all
// @desc    Logout from all devices (revoke all refresh tokens)
// @access  Private
router.post("/logout-all", protect, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  
  if (!user) {
    return res.status(404).json({
      success: false,
      message: 'User not found'
    });
  }
  
  await revokeAllRefreshTokens(user);
  
  console.log(`[Auth] All sessions revoked for user: ${user.email}`);
  
  res.json({
    success: true,
    message: 'Logged out from all devices successfully'
  });
}));

// @route   GET /auth/sessions
// @desc    Get active sessions for current user
// @access  Private
router.get("/sessions", protect, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id).select('refreshTokens');
  
  if (!user) {
    return res.status(404).json({
      success: false,
      message: 'User not found'
    });
  }
  
  // Filter out expired tokens and format response
  const activeSessions = user.refreshTokens
    .filter(rt => rt.expiresAt > new Date())
    .map(rt => ({
      createdAt: rt.createdAt,
      expiresAt: rt.expiresAt,
      ipAddress: rt.ipAddress,
      deviceInfo: rt.deviceInfo
    }));
  
  res.json({
    success: true,
    sessions: activeSessions,
    count: activeSessions.length
  });
}));

// @route   POST /auth/forgot-password
// @desc    Request password reset
// @access  Public
router.post("/forgot-password", forgotPasswordRateLimit, validateForgotPassword, asyncHandler(async (req, res) => {
  const { email } = req.body;

  // Entry log: confirms the request reached the handler (i.e. passed rate-limit,
  // validation, CSRF). If you see nothing in the logs at all, the request never
  // got here. Logs are server-side only, so this does not leak enumeration.
  console.log(`[Auth] Password reset requested for ${email}`);

  // Find user by email
  const user = await User.findOne({ email: email.toLowerCase() });

  // Always return success to prevent email enumeration
  // Even if user doesn't exist, return success message
  const successMessage = 'If an account with that email exists, password reset instructions have been sent';

  // A company account (config/staff.js) is reset by an admin or team head only —
  // never by email, which is what keeps it the company's after someone leaves.
  if (!user || user.companyAccount) {
    // No account for this email — client still gets a generic success, but we log
    // it so "no email arrived" can be distinguished from a send failure.
    console.log(`[Auth] Password reset requested for non-existent account: ${email}`);
    return res.json({
      success: true,
      message: successMessage
    });
  }

  // CRITICAL: Check if user already has an active reset token (prevent multiple active tokens)
  if (user.resetPasswordToken && user.resetPasswordExpire > Date.now()) {
    console.log(`[Auth] User ${user.email} already has an active reset token, invalidating old token`);
    // Old token will be replaced below
  }

  // Generate reset token
  const { token, hashedToken } = generateCryptoTokenPair();
  
  // Set reset token and expiration (15 minutes - security best practice)
  user.resetPasswordToken = hashedToken;
  user.resetPasswordExpire = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
  user.resetPasswordUsed = false;
  await user.save();

  // Create reset URL
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  const resetUrl = `${frontendUrl}/reset-password?token=${token}`;

  // Send reset email
  const emailTemplate = passwordResetEmail({
    name: user.name,
    resetUrl,
    expiresInMinutes: 15
  });

  try {
    const result = await emailHandler.sendEmail({
      to: user.email,
      track: accountTrack('password_reset', user),
      subject: emailTemplate.subject,
      text: emailTemplate.text,
      html: emailTemplate.html
    });

    if (result?.success) {
      console.log(`[Auth] Password reset email sent to ${user.email}`);
    } else {
      // sendEmail returns { success: false } (rather than throwing) when the email
      // service is disabled or SendGrid rejects the send (e.g. unverified sender).
      // The error message is provider metadata, not token/PII, so it is safe to log
      // and is needed to diagnose silent delivery failures.
      console.error(`[Auth] Password reset email NOT sent to ${user.email}: ${result?.error || 'email service unavailable'}`);
    }
  } catch (err) {
    console.error(`[Auth] Failed to send password reset email to ${user.email}: ${err?.message || 'unknown error'}`);
    // Still return success to prevent email enumeration
  }

  res.json({
    success: true,
    message: successMessage
  });
}));

// @route   GET /auth/verify-reset-token
// @desc    Verify password reset token validity
// @access  Public
router.get("/verify-reset-token", validateTokenQuery, asyncHandler(async (req, res) => {
  const { token } = req.query;

  // Hash the provided token
  const hashedToken = hashToken(token);

  // Find user with this token
  const user = await User.findOne({
    resetPasswordToken: hashedToken,
    resetPasswordExpire: { $gt: Date.now() },
    resetPasswordUsed: false
  });

  if (!user) {
    return res.status(400).json({
      success: false,
      valid: false,
      message: 'Invalid or expired reset token'
    });
  }

  res.json({
    success: true,
    valid: true
  });
}));

// @route   POST /auth/reset-password
// @desc    Reset password with token
// @access  Public
router.post("/reset-password", resetPasswordRateLimit, validateResetPassword, asyncHandler(async (req, res) => {
  const { token, password } = req.body;

  // Hash the provided token
  const hashedToken = hashToken(token);

  // Find user with valid token
  const user = await User.findOne({
    resetPasswordToken: hashedToken,
    resetPasswordExpire: { $gt: Date.now() },
    resetPasswordUsed: false
  });

  if (!user) {
    return res.status(400).json({
      success: false,
      message: 'Invalid or expired reset token. Please request a new password reset'
    });
  }

  // Hash new password
  const salt = await bcrypt.genSalt(10);
  user.passwordHash = await bcrypt.hash(password, salt);

  // Mark token as used and clear reset fields
  user.resetPasswordUsed = true;
  user.resetPasswordToken = undefined;
  user.resetPasswordExpire = undefined;
  // Migrated accounts (ADR-005): now that they have a password, lift the forced-reset gate.
  user.mustResetPassword = false;

  await user.save();

  // CRITICAL: Atomic increment of session version (prevents race conditions)
  // This ensures user must login again with new password
  await User.updateOne(
    { _id: user._id },
    { $inc: { sessionVersion: 1 } }
  );

  // CRITICAL: Revoke every refresh token (Mongo + Redis). Bumping sessionVersion
  // only invalidates existing *access* tokens; the refresh path does not re-check
  // sessionVersion, so a stolen refresh token would otherwise survive the reset and
  // mint fresh access tokens. Password reset is the primary account-recovery lever
  // after compromise — it must evict all existing sessions.
  await revokeAllRefreshTokens(user);

  // Log security event
  console.log(`[Auth] Password reset successful for user: ${user.email} | Session invalidated`);
  const emailTemplate = passwordChangedEmail({ name: user.name });
  
  try {
    const result = await emailHandler.sendEmail({
      to: user.email,
      track: accountTrack('password_changed', user),
      subject: emailTemplate.subject,
      text: emailTemplate.text,
      html: emailTemplate.html
    });
    if (!result?.success) {
      console.error(`[Auth] Password changed email NOT sent to ${user.email}: ${result?.error || 'email service unavailable'}`);
    }
  } catch (err) {
    console.error(`[Auth] Failed to send password changed email to ${user.email}: ${err?.message || 'unknown error'}`);
    // Continue anyway, password was changed successfully
  }

  console.log(`[Auth] Password reset successful for user: ${user.email}`);

  res.json({
    success: true,
    message: 'Password reset successful. You can now login with your new password'
  });
}));

// @route   GET /auth/verify-email
// @desc    Verify email address with token
// @access  Public
router.get("/verify-email", verifyEmailRateLimit, validateTokenQuery, asyncHandler(async (req, res) => {
  const { token } = req.query;

  // Hash the provided token
  const hashedToken = hashToken(token);

  // Find user with this token
  const user = await User.findOne({
    verificationToken: hashedToken,
    verificationTokenExpire: { $gt: Date.now() }
  });

  if (!user) {
    return res.status(400).json({
      success: false,
      message: 'Invalid or expired verification token'
    });
  }

  // Already verified — idempotent success (user may click the link twice)
  if (user.isVerified) {
    return res.json({
      success: true,
      message: 'Email is already verified',
      user: {
        id: user._id,
        email: user.email,
        isVerified: true
      }
    });
  }

  // Mark email as verified
  user.isVerified = true;
  user.verifiedAt = new Date();
  user.verificationToken = undefined;
  user.verificationTokenExpire = undefined;

  await user.save();

  console.log(`[Auth] Email verified for user: ${user.email}`);

  /*
    Now that the address is PROVEN, adopt any affiliate application waiting under it.

    An affiliate is often a creator who has never shopped with us, so the usual order is
    apply-first, register-later — and `Affiliate.user` was written only at application
    time with nothing to backfill it, which orphaned every signed-out applicant from
    their own dashboard, ledger and payout history, permanently.

    Verification is the ONLY event in this system that evidences control of an inbox
    (login does not gate on isVerified), so it is the right and only place to do this.

    Best-effort: a failure here must never fail the verification the user is waiting on.
    The same link is retried at approval, and `scripts/backfill-affiliate-user-links.js`
    sweeps up anything both paths missed.
  */
  try {
    const { linkVerifiedUserToAffiliate } = await import('../services/affiliateService.js');
    await linkVerifiedUserToAffiliate(user);
  } catch (linkErr) {
    console.error(`[Auth] Affiliate link after verification failed for ${user.email}:`, linkErr.message);
  }

  // Now that the address is confirmed, send the one-time welcome email (non-blocking).
  void sendWelcomeOnce(user);

  res.json({
    success: true,
    message: 'Email verified successfully',
    user: {
      id: user._id,
      email: user.email,
      isVerified: user.isVerified
    }
  });
}));

// @route   POST /auth/resend-verification
// @desc    Resend verification email
// @access  Public or Private (optional auth)
router.post("/resend-verification", resendVerificationRateLimit, optionalAuth, validateResendVerification, asyncHandler(async (req, res) => {
  let email;

  // If authenticated, use user's email
  if (req.user) {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    email = user.email;
  } else {
    // If not authenticated, use email from body (validated)
    email = req.body.email;
  }

  // Find user
  const user = await User.findOne({ email: email.toLowerCase() });

  // Return generic success message to prevent email enumeration
  const successMessage = 'If your email is registered and unverified, verification instructions have been sent';

  if (!user) {
    return res.json({
      success: true,
      message: successMessage
    });
  }

  // Check if already verified
  if (user.isVerified) {
    return res.status(400).json({
      success: false,
      message: 'Email is already verified'
    });
  }

  // Generate new verification token
  const { token, hashedToken } = generateCryptoTokenPair();
  
  // Set verification token and expiration (24 hours)
  user.verificationToken = hashedToken;
  user.verificationTokenExpire = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
  await user.save();

  // Create verification URL
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
  const verifyUrl = `${frontendUrl}/verify-email?token=${token}`;

  // Send verification email
  const emailTemplate = emailVerificationEmail({
    name: user.name,
    verifyUrl,
    expiresInHours: 24
  });

  try {
    const result = await emailHandler.sendEmail({
      to: user.email,
      track: accountTrack('account_verification', user),
      subject: emailTemplate.subject,
      text: emailTemplate.text,
      html: emailTemplate.html
    });

    if (result?.success) {
      console.log(`[Auth] Verification email sent to ${user.email}`);
    } else {
      console.error(`[Auth] Verification email NOT sent to ${user.email}: ${result?.error || 'email service unavailable'}`);
    }
  } catch (error) {
    console.error('[Auth] Failed to send verification email:', error);
    // Still return success to prevent email enumeration
  }

  res.json({
    success: true,
    message: successMessage
  });
}));

// @route   GET /auth/verification-status
// @desc    Get email verification status for authenticated user
// @access  Private
router.get("/verification-status", protect, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id).select('email isVerified verifiedAt');
  
  if (!user) {
    return res.status(404).json({
      success: false,
      message: 'User not found'
    });
  }

  res.json({
    success: true,
    isVerified: user.isVerified || false,
    email: user.email,
    verifiedAt: user.verifiedAt
  });
}));

// Thrown when a social sign-in must not open the matched account. Callers turn
// it into a /login redirect with `code`, never a session.
export class SocialLoginRefused extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SocialLoginRefused';
    this.code = code;
  }
}

/**
 * Find the account for a social sign-in, or create one.
 *
 * Linking to an EXISTING account is a login without a password, so it needs proof
 * that the person owns the email:
 *  - the provider must assert the email is verified (`isVerified`), and
 *  - staff/admin accounts may only be opened by a provider whose verification we
 *    can check (`trustedForStaff`, i.e. Google's `email_verified`), never Facebook.
 * A company account whose access was removed is refused, exactly as password
 * login refuses it.
 */
export const findOrCreateSocialUser = async ({ name, email, isVerified, trustedForStaff = false }) => {
  if (!email) {
    throw new Error('Email is required for social login');
  }

  const normalizedEmail = email.toLowerCase();
  let user = await User.findOne({ email: normalizedEmail });

  if (user) {
    if (companyLoginClosed(user)) {
      throw new SocialLoginRefused('social_account_blocked', 'This account cannot sign in.');
    }
    if (loginPaused(user)) throw new SocialLoginRefused('login_paused', LOGIN_PAUSED_MESSAGE);
    if (!isVerified) {
      throw new SocialLoginRefused(
        'social_email_unverified',
        'Your sign-in provider has not verified this email. Please sign in with your password.'
      );
    }
    if ((user.role === 'admin' || user.role === 'staff') && !trustedForStaff) {
      throw new SocialLoginRefused(
        'social_staff_not_allowed',
        'Staff accounts cannot use this sign-in method. Please sign in with your password.'
      );
    }
  }

  if (!user) {
    const randomPassword = Math.random().toString(36).slice(-12) + Date.now().toString(36);
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(randomPassword, salt);

    user = new User({
      name: name?.trim() || normalizedEmail,
      email: normalizedEmail,
      passwordHash,
      isVerified: !!isVerified,
      // Google/Facebook skip the sign-up form, so they are asked "business or
      // personal?" once after their first login (owner 2026-11-30).
      buyerTypePending: true
    });
    await user.save();
    // Social signups are created already-verified by the provider, so welcome them now.
    if (user.isVerified) void sendWelcomeOnce(user);
  } else {
    let changed = false;
    let becameVerified = false;
    if (isVerified && !user.isVerified) {
      user.isVerified = true;
      changed = true;
      becameVerified = true;
    }
    // Migrated WooCommerce account (ADR-005): signing in via a social provider proves
    // email ownership, so lift the forced password-reset gate.
    if (user.mustResetPassword) {
      user.mustResetPassword = false;
      changed = true;
    }
    if (changed) await user.save();
    // Only welcome on the unverified→verified transition, never on normal re-login.
    if (becameVerified) void sendWelcomeOnce(user);
  }

  return user;
};

// Only allow internal, single-slash-rooted paths as post-login redirect targets
// (rejects absolute URLs and protocol-relative `//host`) to prevent open-redirect.
const safeInternalPath = (raw) =>
  typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//") ? raw : "";

// Resolve the frontend base URL for OAuth redirects. Production MUST set
// FRONTEND_URL — there is deliberately no hardcoded host fallback, because a
// stale host silently redirects users to the wrong site. In dev we fall back to
// localhost. Returns null when unset in production so callers can fail safe with
// a 500 instead of redirecting to a wrong host.
const resolveFrontendUrl = () => {
  const url = process.env.FRONTEND_URL;
  if (url) return url;
  if (process.env.NODE_ENV === "production") return null;
  return "http://localhost:3000";
};

/** The callback was not started by this browser, or over 10 minutes ago: start again. */
const redirectStateMismatch = (res, provider) => {
  console.warn(`[Auth] ${provider} callback refused: OAuth state missing, expired or from another browser`);
  const frontendUrl = resolveFrontendUrl();
  if (!frontendUrl) return res.status(403).json({ success: false, message: "Sign-in expired. Please try again." });
  return res.redirect(`${frontendUrl}/login?error=social_expired`);
};

/**
 * This provider has no app set up on this server. The visitor arrived by a full
 * page navigation, so a JSON reply would be the page they see: send them back to
 * the login form instead, and log it for us.
 */
const socialNotConfigured = (res, provider) => {
  console.error(`[Auth] ${provider} sign-in was opened, but its client ID is not configured`);
  const frontendUrl = resolveFrontendUrl();
  if (!frontendUrl) return res.status(503).json({ success: false, message: `${provider} sign-in is not available` });
  return res.redirect(`${frontendUrl}/login?error=social_unavailable`);
};

const redirectSocialRefusal = (res, error) => {
  const frontendUrl = resolveFrontendUrl();
  if (!frontendUrl) {
    return res.status(403).json({ success: false, code: error.code, message: error.message });
  }
  const q = new URLSearchParams({ error: error.code, message: error.message }).toString();
  return res.redirect(`${frontendUrl}/login?${q}`);
};

const completeSocialLogin = async (req, res, user, provider, redirectPath = "") => {
  const ipAddress = req.headers['cf-connecting-ip'] || req.ip || req.connection?.remoteAddress;
  const userAgent = req.headers["user-agent"];

  const tokens = generateSessionTokenPair(user, ipAddress, userAgent);

  // Store refresh token
  await storeRefreshToken(
    user,
    tokens.refreshToken,
    tokens.refreshTokenExpiry,
    ipAddress,
    userAgent
  );

  // Set refresh token cookie
  setRefreshTokenCookie(res, tokens.refreshToken, tokens.refreshTokenExpiry);

  // Bind session context for admin accounts (mirrors the password-login flow)
  if (user.role === 'admin') {
    const adminContext = adminSessionContext(req);
    await User.updateOne(
      { _id: user._id },
      {
        lastAdminIPHash: adminContext.ipHash,
        lastAdminUAHash: adminContext.uaHash,
      }
    );
  }

  // Log successful login
  await logLoginAttempt(user, true, ipAddress, userAgent);

  const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3001";
  console.log(`[Auth] FRONTEND_URL from env: ${process.env.FRONTEND_URL}`);
  console.log(`[Auth] Using frontendUrl: ${frontendUrl}`);
  console.log(`[Auth] Will redirect to: ${frontendUrl}/auth/social-callback?code=...`);
  
  // Force redeploy 2026-04-29

  // ── Secure: one-time code exchange (PKCE-lite) ──────────────────────────
  // Never send tokens in the URL — they would leak into browser history,
  // server logs, and Referer headers. Instead, store tokens server-side
  // behind a short-lived one-time code and let the frontend POST to exchange it.
  if (oauthRedis) {
    const code = crypto.randomBytes(32).toString('hex');
    await oauthRedis.set(
      `oauth:code:${code}`,
      JSON.stringify({ userId: String(user._id), provider }),
      'EX',
      60  // code valid for 60 seconds, one-time use
    );
    // Stash the actual tokens against the code so /exchange-code can return them
    await oauthRedis.set(
      `oauth:tokens:${code}`,
      JSON.stringify({
        accessToken: tokens.accessToken,
        expiresIn: tokens.accessTokenExpiry
      }),
      'EX',
      60
    );
    rememberHandoff(res, code);
    const redirectQuery = redirectPath ? `&redirect=${encodeURIComponent(redirectPath)}` : "";
    return res.redirect(`${frontendUrl}/auth/social-callback?code=${code}${redirectQuery}`);
  }

  // ── Fallback (no Redis): legacy hash fragment ─────────────────────────────
  // Only reached when Redis is not configured (local dev without Redis).
  // REDIS_URL must be set in production.
  console.warn('[Auth] REDIS_URL not set — falling back to insecure hash-fragment token delivery');
  const hashParams = new URLSearchParams({
    accessToken: tokens.accessToken,
    expiresIn: String(tokens.accessTokenExpiry),
    provider,
    ...(redirectPath ? { redirect: redirectPath } : {})
  }).toString();
  res.redirect(`${frontendUrl}/auth/social-callback#${hashParams}`);
};

router.get("/google", (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return socialNotConfigured(res, "Google");

  // Force exact callback URL from environment variable (no fallback)
  const redirectUri = process.env.GOOGLE_CALLBACK_URL;
  if (!redirectUri) {
    return res.status(500).json({
      success: false,
      message: "GOOGLE_CALLBACK_URL environment variable is not configured"
    });
  }

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: ["openid", "email", "profile"].join(" "),
    access_type: "offline",
    prompt: "consent"
  });

  // Carry the post-login redirect through the OAuth round-trip via `state`
  // (Google echoes it back to the callback). Sanitized to an internal path.
  // It also carries the nonce that ties the callback to this browser (utils/oauthState.js).
  params.set("state", startOAuthState(res, safeInternalPath(req.query.redirect)));

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

/**
 * Sign a phone-app user in: tokens in the BODY (the app keeps them in the
 * phone's secure store), the same session bookkeeping as the password login.
 * Shared by the Google and Apple app sign-ins.
 */
async function sendAppSession(req, res, user) {
  if (loginPaused(user)) return res.status(403).json({ success: false, message: LOGIN_PAUSED_MESSAGE, code: 'LOGIN_PAUSED' });
  const ipAddress = req.headers['cf-connecting-ip'] || req.ip || req.connection?.remoteAddress;
  const userAgent = req.headers['user-agent'];
  const tokens = generateSessionTokenPair(user, ipAddress, userAgent);
  await storeRefreshToken(user, tokens.refreshToken, tokens.refreshTokenExpiry, ipAddress, userAgent);

  // Bind session context for admin accounts (mirrors the password-login flow)
  if (user.role === 'admin') {
    const adminContext = adminSessionContext(req);
    await User.updateOne(
      { _id: user._id },
      {
        lastAdminIPHash: adminContext.ipHash,
        lastAdminUAHash: adminContext.uaHash,
      }
    );
  }
  await logLoginAttempt(user, true, ipAddress, userAgent);

  res.json({
    success: true,
    message: "Login successful",
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      avatar: user.avatar?.url || '',
      phone: user.phone || '',
      staff: describeStaff(user),
      username: user.username || null,
      appleLinked: !!user.appleSub,
      ...shapeAccountType(user)
    },
    ...tokenBody(tokens)
  });
}

// ── Google sign-in for the phone apps ──────────────────────────────────────
// See services/auth/appGoogleSignIn.js. Staff apps: existing staff accounts
// only, never creates an account. Customer app (roavion): same rule as the
// website's Google button. No token ever travels in a link.
const appSignInFailure = (res, err) => {
  if (err instanceof AppSignInError) {
    return res.status(err.status).json({ success: false, code: err.code, message: err.message });
  }
  throw err;
};

// @route   GET /auth/google/app/start?challenge=…&client=autobacs-team
// @desc    Step 1: send the phone's browser to Google
// @access  Public (rate limited)
router.get("/google/app/start", authenticationRateLimit, asyncHandler(async (req, res) => {
  try {
    res.redirect(await startAppSignIn({ client: req.query.client, challenge: req.query.challenge }));
  } catch (err) {
    appSignInFailure(res, err);
  }
}));

// @route   POST /auth/google/app/exchange  { code, verifier }
// @desc    Step 3: the app swaps its one-time code for a session
// @access  Public (rate limited); only for a client that takes tokens in the body
router.post("/google/app/exchange", loginRateLimit, asyncHandler(async (req, res) => {
  if (!isTeamAppClient(req)) {
    return res.status(400).json({ success: false, code: "BAD_CLIENT", message: "This app cannot use Google sign-in." });
  }
  let user;
  try {
    user = await exchangeAppCode({
      code: req.body?.code,
      verifier: req.body?.verifier,
      client: req.headers["x-client"],
    });
  } catch (err) {
    return appSignInFailure(res, err);
  }

  return sendAppSession(req, res, user);
}));

// ── Sign in with Apple for the customer app ─────────────────────────────────
// See services/auth/appleSignIn.js. iOS signs the person in natively and hands
// the app an Apple-signed token; we check it and open a session.

// @route   POST /auth/apple/app  { identityToken, nonce, fullName? }
// @desc    Customer app (X-Client: roavion) signs in with an Apple identity token
// @access  Public (rate limited)
router.post("/apple/app", loginRateLimit, asyncHandler(async (req, res) => {
  if (!isTeamAppClient(req) || String(req.headers["x-client"] || "").trim().toLowerCase() !== ROAVION_APP_CLIENT) {
    return res.status(400).json({ success: false, code: "BAD_CLIENT", message: "This app cannot use Apple sign-in." });
  }
  let user;
  try {
    user = await signInWithApple({
      identityToken: req.body?.identityToken,
      nonce: req.body?.nonce,
      fullName: req.body?.fullName,
      findOrCreateCustomer: findOrCreateSocialUser,
    });
  } catch (err) {
    if (err instanceof AppleSignInError) {
      return res.status(err.status).json({ success: false, code: err.code, message: err.message });
    }
    throw err;
  }
  return sendAppSession(req, res, user);
}));

// ── Delete my account (customer) ────────────────────────────────────────────
// See services/account/accountDeletionService.js. Orders are kept (financial
// records); the person is anonymised and every session ends.

// @route   GET /auth/me/deletion
// @desc    Can this account be deleted now, and what is lost (loyalty points)
// @access  Private
router.get("/me/deletion", protect, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await deletionPreview(req.user._id)) });
}));

// @route   POST /auth/me/delete  { confirm: "DELETE", appleAuthorizationCode? }
// @desc    Delete (anonymise) the signed-in customer's account
// @access  Private (rate limited)
router.post("/me/delete", authenticationRateLimit, protect, asyncHandler(async (req, res) => {
  if (req.body?.confirm !== "DELETE") {
    return res.status(400).json({ success: false, code: "CONFIRM_REQUIRED", message: "Please confirm that you want to delete your account." });
  }
  let appleRevoke = "skipped";
  try {
    await deleteCustomerAccount(req.user._id, {
      // Apple asks apps to revoke the Sign in with Apple grant on deletion. Best effort.
      onBeforeCommit: async () => {
        appleRevoke = await revokeAppleGrant(req.body?.appleAuthorizationCode);
      },
    });
  } catch (err) {
    if (err instanceof AccountDeletionError) {
      return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...err.extra });
    }
    throw err;
  }
  auditLogger
    .logAction(req, 'DELETE', 'User', req.user._id, { change: 'customer_deleted_own_account', appleRevoke })
    .catch((err) => console.error('[Auth] account deletion audit failed:', err?.message));
  clearAccessTokenCookie(res);
  clearRefreshTokenCookie(res);
  res.json({ success: true, message: "Your account has been deleted.", appleRevoke });
}));

router.get(
  "/google/callback",
  asyncHandler(async (req, res) => {
    // Step 2 of the phone app's sign-in comes back here too (same Google
    // client, same callback address). Its `state` starts with "app."; a
    // website `state` is a path. Handled apart so the website flow is untouched.
    if (isAppState(req.query.state)) {
      const back = await finishAppCallback({
        state: req.query.state,
        code: req.query.code,
        findOrCreateCustomer: findOrCreateSocialUser,
      });
      if (!back) {
        return res.status(400).type("text/plain").send("This sign-in has expired. Go back to the app and try again.");
      }
      return res.redirect(back);
    }

    console.log('========================================');
    console.log('[Google Callback] HIT! Route executed');
    console.log('[Google Callback] FRONTEND_URL:', process.env.FRONTEND_URL);
    console.log('========================================');
    
    const code = req.query.code;

    if (!code) {
      // Redirect back to login page with error message instead of JSON response
      const frontendUrl = resolveFrontendUrl();
      if (!frontendUrl) {
        console.error("[Auth] FRONTEND_URL not configured — cannot redirect after Google cancel");
        return res.status(500).json({ success: false, message: "Server configuration error" });
      }
      return res.redirect(`${frontendUrl}/login?error=google_cancelled&message=Google%20Sign-In%20was%20cancelled`);
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      return res.status(500).json({
        success: false,
        message: "Google OAuth credentials are not configured"
      });
    }

    const oauthState = finishOAuthState(req, res);
    if (!oauthState.ok) return redirectStateMismatch(res, "Google");

    const redirectUri =
      process.env.GOOGLE_CALLBACK_URL ||
      `${req.protocol}://${req.get("host")}/api/v1/auth/google/callback`;

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      })
    });

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok) {
      console.error("[Auth] Google token exchange failed:", tokenData);
      return res.status(400).json({
        success: false,
        message: "Failed to complete Google login"
      });
    }

    const idToken = tokenData.id_token;

    if (!idToken) {
      return res.status(400).json({
        success: false,
        message: "Invalid Google token response"
      });
    }

    const tokenInfoResponse = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${idToken}`
    );
    const tokenInfo = await tokenInfoResponse.json();

    if (!tokenInfoResponse.ok) {
      console.error("[Auth] Google token verification failed:", tokenInfo);
      return res.status(400).json({
        success: false,
        message: "Failed to verify Google token"
      });
    }

    const email = tokenInfo.email;
    const name = tokenInfo.name || email;
    const emailVerified =
      tokenInfo.email_verified === "true" || tokenInfo.email_verified === true;

    try {
      const user = await findOrCreateSocialUser({
        name,
        email,
        isVerified: emailVerified,
        trustedForStaff: emailVerified
      });

      await completeSocialLogin(req, res, user, "google", safeInternalPath(oauthState.path));
    } catch (error) {
      if (error instanceof SocialLoginRefused) return redirectSocialRefusal(res, error);
      console.error("[Auth] Google social login error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to complete Google social login"
      });
    }
  })
);

router.get("/facebook", (req, res) => {
  const clientId = process.env.FACEBOOK_CLIENT_ID;
  if (!clientId) return socialNotConfigured(res, "Facebook");

  const redirectUri =
    process.env.FACEBOOK_REDIRECT_URI ||
    `${req.protocol}://${req.get("host")}/auth/facebook/callback`;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: ["email", "public_profile"].join(",")
  });

  // Carry the post-login redirect through OAuth via `state` (echoed back at callback).
  // It also carries the nonce that ties the callback to this browser (utils/oauthState.js).
  params.set("state", startOAuthState(res, safeInternalPath(req.query.redirect)));

  res.redirect(`https://www.facebook.com/v19.0/dialog/oauth?${params.toString()}`);
});

router.get(
  "/facebook/callback",
  asyncHandler(async (req, res) => {
    const code = req.query.code;
    const frontendUrl = resolveFrontendUrl();
    if (!frontendUrl) {
      console.error("[Auth] FRONTEND_URL not configured — cannot handle Facebook callback redirect");
      return res.status(500).json({ success: false, message: "Server configuration error" });
    }

    if (!code) {
      return res.redirect(`${frontendUrl}/login?error=facebook_cancelled&message=Facebook%20Sign-In%20was%20cancelled`);
    }

    const clientId = process.env.FACEBOOK_CLIENT_ID;
    const clientSecret = process.env.FACEBOOK_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      return res.status(500).json({
        success: false,
        message: "Facebook OAuth credentials are not configured"
      });
    }

    const oauthState = finishOAuthState(req, res);
    if (!oauthState.ok) return redirectStateMismatch(res, "Facebook");

    const redirectUri =
      process.env.FACEBOOK_REDIRECT_URI ||
      `${req.protocol}://${req.get("host")}/auth/facebook/callback`;

    const tokenResponse = await fetch(
      "https://graph.facebook.com/v19.0/oauth/access_token?" +
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          code
        }).toString(),
      {
        method: "GET"
      }
    );

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok || !tokenData.access_token) {
      console.error("[Auth] Facebook token exchange failed:", tokenData);
      return res.status(400).json({
        success: false,
        message: "Failed to complete Facebook login"
      });
    }

    const userResponse = await fetch(
      "https://graph.facebook.com/me?" +
        new URLSearchParams({
          fields: "id,name,email",
          access_token: tokenData.access_token
        }).toString(),
      {
        method: "GET"
      }
    );

    const userData = await userResponse.json();

    if (!userResponse.ok) {
      console.error("[Auth] Facebook user fetch failed:", userData);
      return res.status(400).json({
        success: false,
        message: "Failed to fetch Facebook user profile"
      });
    }

    const email = userData.email;
    const name = userData.name;

    if (!email) {
      return res.redirect(
        `${frontendUrl}/login?error=facebook_no_email&message=Facebook%20did%20not%20provide%20an%20email%20address.%20Please%20use%20a%20different%20sign-in%20method.`
      );
    }

    try {
      // Facebook returns the profile's email but gives us no verified flag we can
      // check, so it may create or open a customer account, never a staff one.
      const user = await findOrCreateSocialUser({
        name,
        email,
        isVerified: true,
        trustedForStaff: false
      });

      await completeSocialLogin(req, res, user, "facebook", safeInternalPath(oauthState.path));
    } catch (error) {
      if (error instanceof SocialLoginRefused) return redirectSocialRefusal(res, error);
      console.error("[Auth] Facebook social login error:", error);
      res.status(500).json({
        success: false,
        message: "Failed to complete Facebook social login"
      });
    }
  })
);

// POST /exchange-code
// Exchanges a short-lived one-time OAuth code for an access token.
// The code was stored in Redis by completeSocialLogin (max 60 s, single use).
router.post(
  "/exchange-code",
  asyncHandler(async (req, res) => {
    const { code } = req.body;

    console.log('[Auth] Exchange-code request received');
    console.log('[Auth] Code format valid:', !!code && typeof code === 'string' && /^[a-f0-9]{64}$/.test(code));

    if (!code || typeof code !== 'string' || !/^[a-f0-9]{64}$/.test(code)) {
      return res.status(400).json({ success: false, message: 'Invalid code format' });
    }

    if (!oauthRedis) {
      console.error('[Auth] Redis not available for code exchange');
      return res.status(503).json({
        success: false,
        message: 'Code exchange unavailable — Redis not configured'
      });
    }

    // Same answer as an expired code: nothing is said about whose code it was.
    if (!isOwnHandoff(req, res, code)) {
      console.warn('[Auth] Exchange-code refused: the code was not given to this browser');
      return res.status(400).json({ success: false, message: 'Invalid or expired code' });
    }

    const codeKey   = `oauth:code:${code}`;
    const tokensKey = `oauth:tokens:${code}`;

    console.log('[Auth] Fetching code and tokens from Redis...');
    // Fetch both keys atomically before deleting
    const [codeData, tokensData] = await Promise.all([
      oauthRedis.get(codeKey),
      oauthRedis.get(tokensKey)
    ]);

    console.log('[Auth] Code data found:', !!codeData);
    console.log('[Auth] Tokens data found:', !!tokensData);

    if (!codeData || !tokensData) {
      console.error('[Auth] Invalid or expired code - data not found in Redis');
      return res.status(400).json({ success: false, message: 'Invalid or expired code' });
    }

    // Delete both keys — one-time use
    await Promise.all([
      oauthRedis.del(codeKey),
      oauthRedis.del(tokensKey)
    ]);

    let parsedCode, parsedTokens;
    try {
      parsedCode   = JSON.parse(codeData);
      parsedTokens = JSON.parse(tokensData);
    } catch {
      return res.status(500).json({ success: false, message: 'Malformed code data' });
    }

    console.log(`[Auth] OAuth code exchanged | user: ${parsedCode.userId} | provider: ${parsedCode.provider}`);
    console.log(`[Auth] DEPLOY CHECK: Cookie domain will be set to ${process.env.NODE_ENV === 'production' ? '.up.railway.app' : 'undefined'}`);
    console.log('[Auth] Setting access token cookie...');
    console.log('[Auth] Token exists:', !!parsedTokens.accessToken);
    console.log('[Auth] ExpiresIn:', parsedTokens.expiresIn);
    console.log('[Auth] NODE_ENV:', process.env.NODE_ENV);
    console.log('[Auth] Will set secure:', process.env.NODE_ENV === 'production');
    console.log('[Auth] Will set sameSite:', process.env.NODE_ENV === 'production' ? 'none' : 'lax');

    // Set access token as httpOnly cookie (SECURE - XSS protected)
    // parsedTokens should contain accessToken and expiresIn from social login
    if (parsedTokens.accessToken && parsedTokens.expiresIn) {
      console.log('[Auth] Calling setAccessTokenCookie...');
      setAccessTokenCookie(res, parsedTokens.accessToken, parsedTokens.expiresIn);
      console.log('[Auth] Access token cookie set successfully');
      
      // Manually check what headers are set
      const headers = res.getHeaders();
      console.log('[Auth] Response headers set:', Object.keys(headers));
      console.log('[Auth] Has set-cookie header:', 'set-cookie' in headers || 'Set-Cookie' in headers);
      if (headers['set-cookie'] || headers['Set-Cookie']) {
        console.log('[Auth] Set-Cookie value:', headers['set-cookie'] || headers['Set-Cookie']);
      }
    } else {
      console.error('[Auth] Missing accessToken or expiresIn in tokens data');
    }

    // Fetch and return user data so the frontend can hydrate auth state
    // immediately without a second GET /me round-trip.
    const user = await User.findById(parsedCode.userId)
      .select('_id name email role isVerified sessionVersion avatar buyerType buyerTypePending businessProfile')
      .lean();

    console.log('[Auth] Sending success response');
    return res.json({
      success: true,
      user: user
        ? {
            id: user._id,
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
            isVerified: user.isVerified,
            sessionVersion: user.sessionVersion ?? 0,
            avatar: user.avatar?.url || '',
            // Google/Facebook sign-ups land here: `accountTypePending` makes the
            // website ask "business or personal?" once.
            ...shapeAccountType(user),
          }
        : undefined,
    });
  })
);

// ========================================
// MAGIC LINK AUTHENTICATION ROUTES
// ========================================

// @route   POST /auth/magic-link/request
// @desc    Request magic link for guest order claiming
// @access  Public
router.post("/magic-link/request", magicLinkRequestRateLimit, asyncHandler(requestMagicLink));

// @route   POST /auth/magic-link/verify
// @desc    Verify magic link and claim account
// @access  Public
router.post("/magic-link/verify", magicLinkVerifyRateLimit, asyncHandler(verifyMagicLink));

// @route   POST /auth/magic-link/resend
// @desc    Resend magic link
// @access  Public
router.post("/magic-link/resend", magicLinkRequestRateLimit, asyncHandler(resendMagicLink));

export default router;

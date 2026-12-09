import mongoose, { Schema, Document, Model } from 'mongoose';

export type UserRole = 'super_admin' | 'studio_owner' | 'studio_team' | 'client';

export interface IRefreshTokenEntry {
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  createdAt: Date;
  lastActiveAt?: Date;
  userAgent?: string;
  deviceType?: string;
  browser?: string;
  ipAddress?: string;
}

export interface IUser extends Document {
  name: string;
  email: string;
  passwordHash?: string;
  supabaseUserId?: string;
  role: UserRole;
  studioId?: mongoose.Types.ObjectId;
  isSuspended: boolean;
  suspendedReason?: string;
  emailVerified: boolean;
  emailVerifyTokenHash?: string;
  emailVerifyExpiresAt?: Date;
  resetPasswordTokenHash?: string;
  resetPasswordExpiresAt?: Date;
  refreshTokens: IRefreshTokenEntry[];
  avatarUrl?: string;
  mfaEnabled: boolean;
  mfaSecretEncrypted?: string;
  mfaRecoveryCodeHashes: string[];
  mfaVerifiedAt?: Date;
  lastLoginAt?: Date;
  lastActivityAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const RefreshTokenSchema = new Schema<IRefreshTokenEntry>(
  {
    tokenHash: { type: String, required: true },
    familyId: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, default: Date.now },
    lastActiveAt: { type: Date, default: Date.now },
    userAgent: { type: String },
    deviceType: { type: String, default: 'Desktop' },
    browser: { type: String, default: 'Browser' },
    ipAddress: { type: String },
  },
  { _id: false }
);

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String },
    supabaseUserId: { type: String, unique: true, sparse: true },
    role: {
      type: String,
      enum: ['super_admin', 'studio_owner', 'studio_team', 'client'],
      default: 'studio_owner',
      index: true,
    },
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', index: true },
    isSuspended: { type: Boolean, default: false, index: true },
    suspendedReason: { type: String },
    emailVerified: { type: Boolean, default: false },
    emailVerifyTokenHash: { type: String },
    emailVerifyExpiresAt: { type: Date },
    resetPasswordTokenHash: { type: String },
    resetPasswordExpiresAt: { type: Date },
    refreshTokens: { type: [RefreshTokenSchema], default: [] },
    avatarUrl: { type: String },
    mfaEnabled: { type: Boolean, default: false },
    mfaSecretEncrypted: { type: String },
    mfaRecoveryCodeHashes: { type: [String], default: [] },
    mfaVerifiedAt: { type: Date },
    lastLoginAt: { type: Date },
    lastActivityAt: { type: Date },
  },
  { timestamps: true }
);

export const User: Model<IUser> = mongoose.models.User || mongoose.model<IUser>('User', UserSchema);

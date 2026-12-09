import mongoose, { Schema, Document, Model } from 'mongoose';

export type GalleryStatus = 'draft' | 'published' | 'archived';
export type GallerySelectionStatus = 'open' | 'submitted' | 'reopened';

export interface IGallery extends Document {
  studioId: mongoose.Types.ObjectId;
  clientId?: mongoose.Types.ObjectId;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  eventType?: string;
  eventDate?: Date;
  title: string;
  slug: string;
  description?: string;
  shareToken: string;
  coverPhotoId?: mongoose.Types.ObjectId;
  status: GalleryStatus;
  isPasswordProtected: boolean;
  passwordHash?: string;
  expiresAt?: Date;
  allowDownloads: boolean;
  allowFavorites: boolean;
  allowComments: boolean;
  allowSelection: boolean;
  selectionLimit?: number | null;
  selectionStatus: GallerySelectionStatus;
  submissionReference?: string;
  watermarkEnabled: boolean;
  whiteLabel: boolean;
  photoCount: number;
  totalSizeBytes: number;
  viewCount: number;
  viewedSessionIds: string[];
  lastAccessedAt?: Date;
  selectionSubmittedAt?: Date;
  selectionSubmittedBy?: string;
  selectionSubmittedEmail?: string;
  selectionMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

const GallerySchema = new Schema<IGallery>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', index: true },
    clientName: { type: String, trim: true, maxlength: 140 },
    clientEmail: { type: String, lowercase: true, trim: true, maxlength: 160 },
    clientPhone: { type: String, trim: true, maxlength: 50 },
    eventType: { type: String, trim: true, maxlength: 120 },
    eventDate: { type: Date },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    shareToken: { type: String, required: true, unique: true, index: true },
    coverPhotoId: { type: Schema.Types.ObjectId, ref: 'Photo' },
    status: { type: String, enum: ['draft', 'published', 'archived'], default: 'published', index: true },
    isPasswordProtected: { type: Boolean, default: false },
    passwordHash: { type: String },
    expiresAt: { type: Date },
    allowDownloads: { type: Boolean, default: true },
    allowFavorites: { type: Boolean, default: true },
    allowComments: { type: Boolean, default: true },
    allowSelection: { type: Boolean, default: true },
    selectionLimit: { type: Number, default: null, min: 1 },
    selectionStatus: {
      type: String,
      enum: ['open', 'submitted', 'reopened'],
      default: 'open',
      index: true,
    },
    submissionReference: { type: String, trim: true },
    watermarkEnabled: { type: Boolean, default: false },
    whiteLabel: { type: Boolean, default: false },
    photoCount: { type: Number, default: 0, min: 0 },
    totalSizeBytes: { type: Number, default: 0, min: 0 },
    viewCount: { type: Number, default: 0, min: 0 },
    viewedSessionIds: { type: [String], default: [] },
    lastAccessedAt: { type: Date },
    selectionSubmittedAt: { type: Date },
    selectionSubmittedBy: { type: String },
    selectionSubmittedEmail: { type: String },
    selectionMessage: { type: String },
  },
  { timestamps: true }
);

GallerySchema.index({ studioId: 1, slug: 1 });

export const Gallery: Model<IGallery> =
  mongoose.models.Gallery || mongoose.model<IGallery>('Gallery', GallerySchema);

import mongoose, { Document, Model, Schema } from 'mongoose';

export interface IFlipbookPage {
  photoId?: mongoose.Types.ObjectId;
  title?: string;
  storageProvider: 'r2' | 'local';
  storageKey: string;
  thumbnailKey?: string;
  order: number;
}

export interface IFlipbook extends Document {
  studioId: mongoose.Types.ObjectId;
  createdByUserId: mongoose.Types.ObjectId;
  galleryId?: mongoose.Types.ObjectId;
  title: string;
  subtitle?: string;
  shareToken: string;
  passwordHash?: string;
  status: 'draft' | 'published';
  pages: IFlipbookPage[];
  viewCount: number;
  lastViewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const FlipbookPageSchema = new Schema<IFlipbookPage>(
  {
    photoId: { type: Schema.Types.ObjectId, ref: 'Photo' },
    title: { type: String, trim: true, maxlength: 160 },
    storageProvider: { type: String, enum: ['r2', 'local'], default: 'local' },
    storageKey: { type: String, required: true },
    thumbnailKey: { type: String },
    order: { type: Number, default: 0 },
  },
  { _id: false }
);

const FlipbookSchema = new Schema<IFlipbook>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    galleryId: { type: Schema.Types.ObjectId, ref: 'Gallery', index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    subtitle: { type: String, trim: true, maxlength: 240 },
    shareToken: { type: String, required: true, unique: true, index: true },
    passwordHash: { type: String },
    status: { type: String, enum: ['draft', 'published'], default: 'published', index: true },
    pages: { type: [FlipbookPageSchema], default: [] },
    viewCount: { type: Number, default: 0, min: 0 },
    lastViewedAt: { type: Date },
  },
  { timestamps: true }
);

FlipbookSchema.index({ studioId: 1, createdAt: -1 });

export const Flipbook: Model<IFlipbook> =
  mongoose.models.Flipbook || mongoose.model<IFlipbook>('Flipbook', FlipbookSchema);

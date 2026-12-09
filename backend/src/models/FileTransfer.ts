import mongoose, { Document, Model, Schema } from 'mongoose';

export type FileTransferStatus = 'uploading' | 'completed' | 'failed';

export interface IFileTransfer extends Document {
  studioId: mongoose.Types.ObjectId;
  createdByUserId: mongoose.Types.ObjectId;
  title: string;
  message?: string;
  recipientEmail?: string;
  shareToken: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  storageProvider: 'r2' | 'local';
  storageKey: string;
  uploadId?: string;
  uploadStatus: FileTransferStatus;
  passwordHash?: string;
  expiresAt: Date;
  maxDownloads?: number;
  downloadCount: number;
  lastDownloadedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const FileTransferSchema = new Schema<IFileTransfer>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, trim: true, maxlength: 1000 },
    recipientEmail: { type: String, trim: true, lowercase: true, maxlength: 200 },
    shareToken: { type: String, required: true, unique: true, index: true },
    originalFilename: { type: String, required: true, trim: true, maxlength: 255 },
    mimeType: { type: String, default: 'application/octet-stream' },
    fileSizeBytes: { type: Number, required: true, min: 1 },
    storageProvider: { type: String, enum: ['r2', 'local'], default: 'r2' },
    storageKey: { type: String, required: true },
    uploadId: { type: String },
    uploadStatus: {
      type: String,
      enum: ['uploading', 'completed', 'failed'],
      default: 'uploading',
      index: true,
    },
    passwordHash: { type: String },
    expiresAt: { type: Date, required: true, index: true },
    maxDownloads: { type: Number, min: 1 },
    downloadCount: { type: Number, default: 0, min: 0 },
    lastDownloadedAt: { type: Date },
  },
  { timestamps: true }
);

FileTransferSchema.index({ studioId: 1, createdAt: -1 });

export const FileTransfer: Model<IFileTransfer> =
  mongoose.models.FileTransfer || mongoose.model<IFileTransfer>('FileTransfer', FileTransferSchema);

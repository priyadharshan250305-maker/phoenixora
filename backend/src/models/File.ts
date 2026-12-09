import mongoose, { Schema, Document, Model } from 'mongoose';
import { StorageProvider, UploadStatus } from './Photo';

export interface IFile extends Document {
  studioId: mongoose.Types.ObjectId;
  galleryId?: mongoose.Types.ObjectId;
  photoId?: mongoose.Types.ObjectId;
  storageKey: string;
  thumbnailKey?: string;
  originalFilename: string;
  fileSize: number;
  mimeType: string;
  storageProvider: StorageProvider;
  uploadStatus: UploadStatus;
  createdAt: Date;
  updatedAt: Date;
}

const FileSchema = new Schema<IFile>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    galleryId: { type: Schema.Types.ObjectId, ref: 'Gallery', index: true },
    photoId: { type: Schema.Types.ObjectId, ref: 'Photo', index: true },
    storageKey: { type: String, required: true, unique: true },
    thumbnailKey: { type: String },
    originalFilename: { type: String, required: true, trim: true },
    fileSize: { type: Number, required: true, min: 0 },
    mimeType: { type: String, required: true },
    storageProvider: { type: String, enum: ['r2', 'local'], default: 'local' },
    uploadStatus: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending', index: true },
  },
  { timestamps: true }
);

FileSchema.index({ studioId: 1, uploadStatus: 1, createdAt: -1 });

export const FileModel: Model<IFile> =
  mongoose.models.File || mongoose.model<IFile>('File', FileSchema);

export const File = FileModel;

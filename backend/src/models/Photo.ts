import mongoose, { Schema, Document, Model } from 'mongoose';

export type PhotoFileType = 'image' | 'raw';
export type UploadStatus = 'pending' | 'completed' | 'failed';
export type StorageProvider = 'r2' | 'local';

export interface IPhoto extends Document {
  studioId: mongoose.Types.ObjectId;
  supabasePhotoId?: string;
  galleryId?: mongoose.Types.ObjectId;
  galleryIds: mongoose.Types.ObjectId[];
  folderId?: mongoose.Types.ObjectId;
  uploadedBy: mongoose.Types.ObjectId;
  filename: string;
  originalFilename: string;
  mimeType: string;
  fileType: PhotoFileType;
  extension: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  storageProvider: StorageProvider;
  storageKey: string;
  thumbnailKey?: string;
  uploadStatus: UploadStatus;
  multipartUploadId?: string;
  exif?: Record<string, unknown>;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const PhotoSchema = new Schema<IPhoto>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    supabasePhotoId: {
      type: String,
      match: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      unique: true,
      sparse: true,
    },
    galleryId: { type: Schema.Types.ObjectId, ref: 'Gallery', index: true },
    galleryIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Gallery' }], default: [] },
    folderId: { type: Schema.Types.ObjectId, ref: 'Folder', default: null, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    filename: { type: String, required: true, trim: true },
    originalFilename: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true },
    fileType: { type: String, enum: ['image', 'raw'], default: 'image', index: true },
    extension: { type: String, required: true, lowercase: true },
    sizeBytes: { type: Number, required: true, min: 0 },
    width: { type: Number },
    height: { type: Number },
    storageProvider: { type: String, enum: ['r2', 'local'], default: 'local' },
    storageKey: { type: String, required: true, unique: true },
    thumbnailKey: { type: String },
    uploadStatus: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending', index: true },
    multipartUploadId: { type: String },
    exif: { type: Schema.Types.Mixed },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

PhotoSchema.index({ studioId: 1, galleryIds: 1 });
PhotoSchema.index({ studioId: 1, uploadStatus: 1, createdAt: -1 });
PhotoSchema.index({ studioId: 1, filename: 'text' });

export const Photo: Model<IPhoto> = mongoose.models.Photo || mongoose.model<IPhoto>('Photo', PhotoSchema);

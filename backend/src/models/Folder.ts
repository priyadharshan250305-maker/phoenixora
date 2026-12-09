import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IFolder extends Document {
  studioId: mongoose.Types.ObjectId;
  galleryId?: mongoose.Types.ObjectId;
  parentId?: mongoose.Types.ObjectId;
  name: string;
  path: string;
  createdAt: Date;
  updatedAt: Date;
}

const FolderSchema = new Schema<IFolder>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    galleryId: { type: Schema.Types.ObjectId, ref: 'Gallery', index: true },
    parentId: { type: Schema.Types.ObjectId, ref: 'Folder', default: null, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    path: { type: String, default: '/' },
  },
  { timestamps: true }
);

export const Folder: Model<IFolder> = mongoose.models.Folder || mongoose.model<IFolder>('Folder', FolderSchema);

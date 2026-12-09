import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IComment extends Document {
  studioId: mongoose.Types.ObjectId;
  galleryId: mongoose.Types.ObjectId;
  photoId: mongoose.Types.ObjectId;
  authorName: string;
  authorEmail?: string;
  authorRole: 'client' | 'studio';
  text: string;
  createdAt: Date;
  updatedAt: Date;
}

const CommentSchema = new Schema<IComment>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    galleryId: { type: Schema.Types.ObjectId, ref: 'Gallery', required: true, index: true },
    photoId: { type: Schema.Types.ObjectId, ref: 'Photo', required: true, index: true },
    authorName: { type: String, required: true, trim: true, maxlength: 100 },
    authorEmail: { type: String, lowercase: true, trim: true },
    authorRole: { type: String, enum: ['client', 'studio'], default: 'client' },
    text: { type: String, required: true, trim: true, maxlength: 1500 },
  },
  { timestamps: true }
);

export const Comment: Model<IComment> =
  mongoose.models.Comment || mongoose.model<IComment>('Comment', CommentSchema);

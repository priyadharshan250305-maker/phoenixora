import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IFavorite extends Document {
  studioId: mongoose.Types.ObjectId;
  galleryId: mongoose.Types.ObjectId;
  photoId: mongoose.Types.ObjectId;
  clientKey: string;
  clientSessionId: string;
  clientName?: string;
  clientEmail?: string;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

const FavoriteSchema = new Schema<IFavorite>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    galleryId: { type: Schema.Types.ObjectId, ref: 'Gallery', required: true, index: true },
    photoId: { type: Schema.Types.ObjectId, ref: 'Photo', required: true, index: true },
    clientKey: { type: String, required: true, default: 'guest' },
    clientSessionId: { type: String, required: true, default: 'guest', index: true },
    clientName: { type: String, trim: true },
    clientEmail: { type: String, lowercase: true, trim: true },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

FavoriteSchema.index({ galleryId: 1, photoId: 1, clientKey: 1 }, { unique: true });
FavoriteSchema.index({ galleryId: 1, clientSessionId: 1 });

export const Favorite: Model<IFavorite> =
  mongoose.models.Favorite || mongoose.model<IFavorite>('Favorite', FavoriteSchema);

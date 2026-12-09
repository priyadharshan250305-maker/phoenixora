import mongoose, { Schema, Document, Model } from 'mongoose';

export type SubmissionStatus = 'submitted' | 'reopened';

export interface ISubmission extends Document {
  studioId: mongoose.Types.ObjectId;
  galleryId: mongoose.Types.ObjectId;
  clientSessionId: string;
  clientName: string;
  clientEmail: string;
  message: string;
  selectedPhotoIds: mongoose.Types.ObjectId[];
  submissionStatus: SubmissionStatus;
  submissionReference: string;
  submittedAt: Date;
  reopenedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SubmissionSchema = new Schema<ISubmission>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    galleryId: { type: Schema.Types.ObjectId, ref: 'Gallery', required: true, index: true },
    clientSessionId: { type: String, required: true, default: 'guest' },
    clientName: { type: String, required: true, trim: true, maxlength: 140 },
    clientEmail: { type: String, required: true, lowercase: true, trim: true, maxlength: 160 },
    message: { type: String, default: '', maxlength: 2000 },
    selectedPhotoIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Photo' }], default: [] },
    submissionStatus: {
      type: String,
      enum: ['submitted', 'reopened'],
      default: 'submitted',
    },
    submissionReference: { type: String, required: true, unique: true, index: true },
    submittedAt: { type: Date, default: Date.now },
    reopenedAt: { type: Date },
  },
  { timestamps: true }
);

SubmissionSchema.index({ studioId: 1, galleryId: 1, submittedAt: -1 });
SubmissionSchema.index({ galleryId: 1, clientSessionId: 1 });

export const Submission: Model<ISubmission> =
  mongoose.models.Submission || mongoose.model<ISubmission>('Submission', SubmissionSchema);

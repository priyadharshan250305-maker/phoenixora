import mongoose from 'mongoose';
import { Event, Studio } from '../models';

export const DEFAULT_STUDIO_EVENTS: Array<{
  eventName: string;
  description: string;
  price?: number;
}> = [
  {
    eventName: 'Wedding',
    description: 'Full-day wedding photography & candid coverage',
    price: 75000,
  },
  {
    eventName: 'Pre-Wedding',
    description: 'Curated outdoor or destination pre-wedding shoot',
    price: 25000,
  },
  {
    eventName: 'Engagement',
    description: 'Ring ceremony & couple portraits',
    price: 22000,
  },
  {
    eventName: 'Reception',
    description: 'Evening reception candid and stage coverage',
    price: 30000,
  },
  {
    eventName: 'Birthday',
    description: 'Birthday celebration candid and family coverage',
    price: 12000,
  },
  {
    eventName: 'Baby Shoot',
    description: 'Newborn & milestone baby studio session',
    price: 10000,
  },
  {
    eventName: 'Maternity Shoot',
    description: 'Styled maternity portrait session',
    price: 14000,
  },
  {
    eventName: 'Outdoor Photography',
    description: 'Natural-light outdoor lifestyle & portrait session',
    price: 15000,
  },
  {
    eventName: 'Photoshop / Photo Editing',
    description: 'Color grading, skin retouching & album post-production',
    price: 8000,
  },
];

export async function ensureStudioDefaultEvents(studioId: string | mongoose.Types.ObjectId): Promise<void> {
  const studio = await Studio.findOneAndUpdate(
    { _id: studioId, eventsInitialized: { $ne: true } },
    { $set: { eventsInitialized: true } },
    { new: false }
  );

  if (!studio) {
    return;
  }

  try {
    await Event.insertMany(
      DEFAULT_STUDIO_EVENTS.map((ev) => ({
        studioId,
        eventName: ev.eventName,
        description: ev.description,
        price: ev.price,
        status: 'active',
        isDefault: true,
      })),
      { ordered: false }
    );
  } catch (err) {
    // Ignore duplicate key errors (11000) if seeded concurrently
    const code = (err as { code?: number })?.code;
    if (code !== 11000) {
      throw err;
    }
  }
}

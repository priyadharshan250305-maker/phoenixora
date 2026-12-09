import bcrypt from 'bcryptjs';
import fs from 'fs/promises';
import path from 'path';
import {
  ActivityLog,
  Booking,
  Client,
  Comment,
  Favorite,
  FileModel,
  Folder,
  Gallery,
  Invoice,
  Notification,
  Payment,
  Photo,
  PlatformInvoice,
  StorageUsage,
  Studio,
  Subscription,
  SystemConfig,
  User,
} from '../models';
import { CANONICAL_PLANS } from '../config/plans';
import { env } from '../config/env';
import { ensureStudioDefaultEvents } from './events';
import { encryptMfaSecret, generateRecoveryCodes } from '../services/mfa';

// Minimal valid 1x1 JPEG fallback if sharp SVG render is unavailable
const FALLBACK_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

async function createSampleImageFile(
  storageKey: string,
  thumbnailKey: string,
  label: string,
  bgHex: string,
  accentHex: string
): Promise<number> {
  const fullPath = path.join(env.LOCAL_STORAGE_DIR, storageKey);
  const thumbPath = path.join(env.LOCAL_STORAGE_DIR, thumbnailKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.mkdir(path.dirname(thumbPath), { recursive: true });

  let imageBuffer: Buffer;
  let thumbBuffer: Buffer;

  try {
    const sharp = (await import('sharp')).default;
    const svg = `<svg width="1200" height="800" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bgHex}"/>
          <stop offset="100%" stop-color="#080B14"/>
        </linearGradient>
      </defs>
      <rect width="1200" height="800" fill="url(#g)"/>
      <circle cx="920" cy="220" r="140" fill="${accentHex}" opacity="0.22"/>
      <circle cx="280" cy="580" r="190" fill="#3B82F6" opacity="0.16"/>
      <text x="80" y="700" font-family="Arial, sans-serif" font-size="38" fill="#F8FAFC" opacity="0.9">${label}</text>
      <text x="80" y="745" font-family="Arial, sans-serif" font-size="20" fill="#94A3B8">PHOENIXORA STUDIO CLOUD</text>
    </svg>`;
    imageBuffer = await sharp(Buffer.from(svg)).jpeg({ quality: 86 }).toBuffer();
    thumbBuffer = await sharp(imageBuffer).resize(480, 320, { fit: 'cover' }).jpeg({ quality: 78 }).toBuffer();
  } catch {
    imageBuffer = Buffer.from(FALLBACK_JPEG_BASE64, 'base64');
    thumbBuffer = imageBuffer;
  }

  await fs.writeFile(fullPath, imageBuffer);
  await fs.writeFile(thumbPath, thumbBuffer);
  return imageBuffer.length;
}

export async function seedDemoDataIfEmpty(): Promise<void> {
  const existingUsers = await User.countDocuments();
  if (existingUsers > 0) {
    return;
  }

  console.log('[Seed] Seeding PHOENIXORA demo data...');

  const passwordHashAdmin = await bcrypt.hash(env.ADMIN_SEED_PASSWORD, 10);
  const passwordHashStudio = await bcrypt.hash('Studio@123456', 10);
  const passwordHashTeam = await bcrypt.hash('Team@123456', 10);
  const passwordHashClient = await bcrypt.hash('Client@123456', 10);

  // 1. System Configs
  await SystemConfig.insertMany([
    {
      key: 'platform_settings',
      value: {
        maintenanceMode: false,
        allowPublicRegistration: true,
        maxUploadFileSizeMb: 500,
        gracePeriodDays: 7,
        trialPeriodDays: 14,
        defaultTrialPlan: 'free',
        defaultFreeStorageGb: 2,
      },
      description: 'Global PHOENIXORA platform runtime settings',
    },
    {
      key: 'saas_billing_settings',
      value: {
        companyName: 'PHOENIXORA Technologies Pvt. Ltd.',
        address: 'Bengaluru, Karnataka, India',
        gstRegistered: false,
        gstin: '',
        defaultTaxRate: 0,
        email: 'billing@phoenixora.io',
        phone: '+91 80 4123 9900',
        invoicePrefix: 'PHX-SAAS-',
        nextSeq: 2,
      },
      description: 'PHOENIXORA SaaS billing profile & invoice numbering settings',
    },
    {
      key: 'plan_overrides',
      value: CANONICAL_PLANS,
      description: 'Canonical subscription plan definitions & limits',
    },
  ]);

  // 2. Super Admin (with mandatory TOTP MFA; custom .env owner enrolls MFA on first sign-in)
  const isCustomSeedAdmin = Boolean(
    process.env.ADMIN_SEED_EMAIL && process.env.ADMIN_SEED_EMAIL.trim().toLowerCase() !== 'admin@phoenixora.io'
  );
  const { hashes: adminRecoveryHashes } = generateRecoveryCodes(6);
  const superAdmin = await User.create({
    name: isCustomSeedAdmin ? 'PHOENIXORA Platform Owner' : 'Vikram Menon (Super Admin)',
    email: env.ADMIN_SEED_EMAIL,
    passwordHash: passwordHashAdmin,
    role: 'super_admin',
    emailVerified: true,
    mfaEnabled: !isCustomSeedAdmin,
    ...(isCustomSeedAdmin
      ? {}
      : {
          mfaSecretEncrypted: encryptMfaSecret(env.ADMIN_SEED_TOTP_SECRET),
          mfaRecoveryCodeHashes: adminRecoveryHashes,
        }),
  });

  // 3. Studio Owner + Studio
  const studioOwner = await User.create({
    name: 'Aarav Kapoor',
    email: 'studio@phoenixora.io',
    passwordHash: passwordHashStudio,
    role: 'studio_owner',
    emailVerified: true,
  });

  const proPlan = CANONICAL_PLANS.professional;
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  const studio = await Studio.create({
    name: 'Aurelia Lens Studio',
    slug: 'aurelia-lens-studio',
    ownerId: studioOwner._id,
    planId: 'professional',
    billingCycle: 'monthly',
    subscriptionStatus: 'active',
    currentPeriodStart: now,
    currentPeriodEnd: nextMonth,
    storageUsedBytes: 0,
    storageQuotaBytes: proPlan.storageQuotaBytes,
    maxGalleries: proPlan.maxGalleries,
    whiteLabelEnabled: false,
    watermarkText: '© Aurelia Lens Studio',
    brandColor: '#F59E0B',
    contactEmail: 'studio@phoenixora.io',
    phone: '+91 98765 43210',
    address: 'Indiranagar, Bengaluru, India',
  });

  studioOwner.studioId = studio._id;
  await studioOwner.save();
  await ensureStudioDefaultEvents(studio._id);

  const primarySubscription = await Subscription.create({
    studioId: studio._id,
    planId: 'professional',
    status: 'active',
    billingCycle: 'monthly',
    currentPeriodStart: now,
    currentPeriodEnd: nextMonth,
  });

  // Studio Team Member
  await User.create({
    name: 'Meera Nair',
    email: 'team@phoenixora.io',
    passwordHash: passwordHashTeam,
    role: 'studio_team',
    studioId: studio._id,
    emailVerified: true,
  });

  // Client User
  const clientUser = await User.create({
    name: 'Ananya Sharma',
    email: 'client@phoenixora.io',
    passwordHash: passwordHashClient,
    role: 'client',
    studioId: studio._id,
    emailVerified: true,
  });

  // Second Demo Studio for Super Admin analytics realism
  const secondOwner = await User.create({
    name: 'Rohan Desai',
    email: 'rohan@luminaframes.in',
    passwordHash: passwordHashStudio,
    role: 'studio_owner',
    emailVerified: true,
  });
  const secondStudio = await Studio.create({
    name: 'Lumina Frames Collective',
    slug: 'lumina-frames-collective',
    ownerId: secondOwner._id,
    planId: 'business',
    billingCycle: 'annual',
    subscriptionStatus: 'active',
    currentPeriodStart: now,
    currentPeriodEnd: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
    storageUsedBytes: 18432000,
    storageQuotaBytes: CANONICAL_PLANS.business.storageQuotaBytes,
    maxGalleries: CANONICAL_PLANS.business.maxGalleries,
    whiteLabelEnabled: true,
    contactEmail: 'rohan@luminaframes.in',
  });
  secondOwner.studioId = secondStudio._id;
  await secondOwner.save();
  await ensureStudioDefaultEvents(secondStudio._id);

  const secondSub = await Subscription.create({
    studioId: secondStudio._id,
    planId: 'business',
    status: 'active',
    billingCycle: 'annual',
    currentPeriodStart: now,
    currentPeriodEnd: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
  });
  await StorageUsage.create({
    studioId: secondStudio._id,
    totalQuota: CANONICAL_PLANS.business.storageQuotaBytes,
    usedStorage: 18432000,
    reservedStorage: 0,
    remainingStorage: Math.max(0, CANONICAL_PLANS.business.storageQuotaBytes - 18432000),
  });

  // 4. CRM Clients
  const client1 = await Client.create({
    studioId: studio._id,
    userId: clientUser._id,
    name: 'Ananya & Siddharth Sharma',
    email: 'client@phoenixora.io',
    phone: '+91 98201 11223',
    company: 'Private Wedding',
    address: 'Udaipur & Mumbai',
    tags: ['Wedding', 'VIP', 'Album Add-on'],
    notes: 'Prefers warm golden-hour edits and candid monochrome shots.',
    reminders: [
      {
        id: 'rem-1',
        text: 'Send final 40-page coffee-table album proof',
        dueDate: new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000),
        completed: false,
      },
    ],
    totalSpend: 145000,
    lastInteractionAt: now,
  });

  const client2 = await Client.create({
    studioId: studio._id,
    name: 'Kiran Malhotra — Atelier Lookbook',
    email: 'kiran@ateliermalhotra.com',
    phone: '+91 99100 44556',
    company: 'Atelier Malhotra',
    address: 'Hauz Khas, New Delhi',
    tags: ['Commercial', 'Fashion'],
    notes: 'Requires high-res TIFF/RAW backups + web-ready exports.',
    reminders: [],
    totalSpend: 68000,
    lastInteractionAt: new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000),
  });

  // 5. Folders
  const weddingFolder = await Folder.create({
    studioId: studio._id,
    name: '2026 Weddings',
    path: '/2026 Weddings',
  });

  const commercialFolder = await Folder.create({
    studioId: studio._id,
    name: 'Editorial & Commercial',
    path: '/Editorial & Commercial',
  });

  // 6. Galleries (1 open demo gallery + 1 password-protected gallery)
  const gallery1 = await Gallery.create({
    studioId: studio._id,
    clientId: client1._id,
    clientName: client1.name,
    clientEmail: client1.email,
    clientPhone: client1.phone,
    eventType: 'Wedding',
    eventDate: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
    title: 'Ananya & Siddharth — Udaipur Royal Wedding',
    slug: 'ananya-siddharth-udaipur',
    description: 'Three days of celebrations overlooking Lake Pichola. Select your favorites for the heirloom album.',
    shareToken: 'demo-wedding-2026',
    status: 'published',
    isPasswordProtected: false,
    expiresAt: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000),
    allowDownloads: true,
    allowFavorites: true,
    allowComments: true,
    allowSelection: true,
    selectionLimit: 25,
    selectionStatus: 'open',
    watermarkEnabled: false,
    viewCount: 142,
  });

  const gallery2 = await Gallery.create({
    studioId: studio._id,
    clientId: client2._id,
    clientName: client2.name,
    clientEmail: client2.email,
    clientPhone: client2.phone,
    eventType: 'Outdoor Photography',
    eventDate: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
    title: 'Atelier Malhotra — Autumn Couture Lookbook',
    slug: 'atelier-malhotra-autumn',
    description: 'Password-protected commercial review gallery (demo password: "phoenix2026").',
    shareToken: 'demo-lookbook-locked',
    status: 'published',
    isPasswordProtected: true,
    passwordHash: await bcrypt.hash('phoenix2026', 10),
    expiresAt: new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000),
    allowDownloads: true,
    allowFavorites: true,
    allowComments: true,
    allowSelection: true,
    selectionStatus: 'open',
    watermarkEnabled: true,
    viewCount: 38,
  });

  // 7. Sample Photos (with real JPEG files in .local-storage)
  const sampleSpecs = [
    {
      gallery: gallery1,
      folder: weddingFolder,
      filename: '01-lake-pichola-golden-hour.jpg',
      label: 'Lake Pichola Golden Hour',
      bg: '#1E293B',
      accent: '#F59E0B',
      width: 1200,
      height: 800,
    },
    {
      gallery: gallery1,
      folder: weddingFolder,
      filename: '02-sangeet-courtyard-lights.jpg',
      label: 'Sangeet Courtyard Lights',
      bg: '#1E1B4B',
      accent: '#F59E0B',
      width: 1200,
      height: 800,
    },
    {
      gallery: gallery1,
      folder: weddingFolder,
      filename: '03-royal-baraat-procession.jpg',
      label: 'Royal Baraat Procession',
      bg: '#172554',
      accent: '#F59E0B',
      width: 1200,
      height: 800,
    },
    {
      gallery: gallery2,
      folder: commercialFolder,
      filename: 'atelier-silk-drape-01.jpg',
      label: 'Atelier Silk Drape 01',
      bg: '#0F172A',
      accent: '#3B82F6',
      width: 1200,
      height: 800,
    },
    {
      gallery: gallery2,
      folder: commercialFolder,
      filename: 'atelier-monochrome-portrait-02.jpg',
      label: 'Atelier Monochrome 02',
      bg: '#111827',
      accent: '#F59E0B',
      width: 1200,
      height: 800,
    },
  ];

  let totalStudioBytes = 0;
  const createdPhotos = [];

  for (let i = 0; i < sampleSpecs.length; i++) {
    const spec = sampleSpecs[i];
    const storageKey = `studios/${studio._id}/photos/seed-${i + 1}-${spec.filename}`;
    const thumbnailKey = `studios/${studio._id}/thumbs/seed-${i + 1}-${spec.filename}`;
    const sizeBytes = await createSampleImageFile(storageKey, thumbnailKey, spec.label, spec.bg, spec.accent);
    totalStudioBytes += sizeBytes;

    const photo = await Photo.create({
      studioId: studio._id,
      galleryId: spec.gallery._id,
      galleryIds: [spec.gallery._id],
      folderId: spec.folder._id,
      uploadedBy: studioOwner._id,
      filename: spec.filename,
      originalFilename: spec.filename,
      mimeType: 'image/jpeg',
      fileType: 'image',
      extension: 'jpg',
      sizeBytes,
      width: spec.width,
      height: spec.height,
      storageProvider: 'local',
      storageKey,
      thumbnailKey,
      uploadStatus: 'completed',
      sortOrder: i + 1,
    });
    createdPhotos.push(photo);
    await FileModel.create({
      studioId: studio._id,
      galleryId: spec.gallery._id,
      photoId: photo._id,
      storageKey,
      thumbnailKey,
      originalFilename: spec.filename,
      fileSize: sizeBytes,
      mimeType: 'image/jpeg',
      storageProvider: 'local',
      uploadStatus: 'completed',
    });
  }

  studio.storageUsedBytes = totalStudioBytes;
  await studio.save();
  await StorageUsage.create({
    studioId: studio._id,
    totalQuota: proPlan.storageQuotaBytes,
    usedStorage: totalStudioBytes,
    reservedStorage: 0,
    remainingStorage: Math.max(0, proPlan.storageQuotaBytes - totalStudioBytes),
  });

  gallery1.photoCount = 3;
  gallery1.coverPhotoId = createdPhotos[0]._id;
  gallery1.totalSizeBytes = createdPhotos.slice(0, 3).reduce((sum, p) => sum + p.sizeBytes, 0);
  await gallery1.save();

  gallery2.photoCount = 2;
  gallery2.coverPhotoId = createdPhotos[3]._id;
  gallery2.totalSizeBytes = createdPhotos.slice(3).reduce((sum, p) => sum + p.sizeBytes, 0);
  await gallery2.save();

  // Favorites & Comments
  await Favorite.create({
    studioId: studio._id,
    galleryId: gallery1._id,
    photoId: createdPhotos[0]._id,
    clientKey: 'client@phoenixora.io',
    clientSessionId: 'client@phoenixora.io',
    clientName: 'Ananya Sharma',
    clientEmail: 'client@phoenixora.io',
    note: 'Please make this the album cover!',
  });

  await Comment.create({
    studioId: studio._id,
    galleryId: gallery1._id,
    photoId: createdPhotos[0]._id,
    authorName: 'Ananya Sharma',
    authorEmail: 'client@phoenixora.io',
    authorRole: 'client',
    text: 'Love the warm golden sunset tones here!',
  });

  // 8. Bookings
  await Booking.insertMany([
    {
      studioId: studio._id,
      clientId: client1._id,
      title: 'Post-Wedding Heritage Portrait Session',
      eventType: 'Portrait',
      eventDate: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
      location: 'Bengaluru Palace Grounds',
      status: 'confirmed',
      amount: 35000,
      notes: 'Golden hour 4:30 PM – 7:00 PM',
    },
    {
      studioId: studio._id,
      clientId: client2._id,
      title: 'Winter Resort Campaign Shoot',
      eventType: 'Commercial',
      eventDate: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
      location: 'Coorg Estate',
      status: 'inquiry',
      amount: 85000,
      notes: '2-day shoot with drone and studio strobe kit',
    },
  ]);

  // 9. Invoices
  await Invoice.insertMany([
    {
      studioId: studio._id,
      clientId: client1._id,
      invoiceNumber: 'PNX-INV-0001',
      studioDetails: {
        studioName: studio.name,
        logoUrl: studio.logoUrl,
        address: studio.address,
        phone: studio.phone,
        email: studio.contactEmail,
      },
      customerDetails: {
        name: client1.name,
        phone: client1.phone,
        address: client1.address,
        email: client1.email,
      },
      eventName: 'Wedding',
      invoiceDate: new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000),
      eventDate: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
      serviceDescription: '3-Day Destination Wedding Coverage + Fine Art Heirloom Album',
      items: [
        { description: '3-Day Destination Wedding Coverage', quantity: 1, unitPrice: 120000, total: 120000 },
        { description: 'Fine Art Heirloom Album (40 spreads)', quantity: 1, unitPrice: 25000, total: 25000 },
      ],
      subtotal: 145000,
      tax: 0,
      total: 145000,
      totalAmount: 145000,
      advanceAmount: 145000,
      balanceAmount: 0,
      currency: 'INR',
      status: 'paid',
      paymentStatus: 'paid',
      paymentTerms: '100% settled upon final gallery delivery.',
      dueDate: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
      paidAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000),
    },
    {
      studioId: studio._id,
      clientId: client2._id,
      invoiceNumber: 'PNX-INV-0002',
      studioDetails: {
        studioName: studio.name,
        logoUrl: studio.logoUrl,
        address: studio.address,
        phone: studio.phone,
        email: studio.contactEmail,
      },
      customerDetails: {
        name: client2.name,
        phone: client2.phone,
        address: client2.address,
        email: client2.email,
      },
      eventName: 'Outdoor Photography',
      invoiceDate: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      eventDate: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
      serviceDescription: 'Autumn Couture Lookbook Production & Retouching',
      items: [{ description: 'Autumn Couture Lookbook Production', quantity: 1, unitPrice: 68000, total: 68000 }],
      subtotal: 68000,
      tax: 0,
      total: 68000,
      totalAmount: 68000,
      advanceAmount: 25000,
      balanceAmount: 43000,
      currency: 'INR',
      status: 'sent',
      paymentStatus: 'partially_paid',
      paymentTerms: '50% advance on booking; remaining balance prior to final RAW/JPEG handoff.',
      dueDate: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
    },
  ]);

  studio.invoiceSeq = 2;
  await studio.save();

  // 10. Subscription Payments (for billing & Super Admin MRR/revenue)
  await Payment.insertMany([
    {
      studioId: studio._id,
      subscriptionId: primarySubscription._id,
      userId: studioOwner._id,
      type: 'subscription',
      planId: 'professional',
      billingCycle: 'monthly',
      amount: 399,
      currency: 'INR',
      status: 'captured',
      paymentId: 'pay_seed_pro_001',
      paymentMethod: 'razorpay',
      razorpayOrderId: 'order_seed_pro_001',
      razorpayPaymentId: 'pay_seed_pro_001',
      invoiceNumber: 'PHX-SAAS-0001',
      verifiedAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
    },
    {
      studioId: secondStudio._id,
      subscriptionId: secondSub._id,
      userId: secondOwner._id,
      type: 'subscription',
      planId: 'business',
      billingCycle: 'annual',
      amount: 7990,
      currency: 'INR',
      status: 'captured',
      paymentId: 'pay_seed_biz_002',
      paymentMethod: 'razorpay',
      razorpayOrderId: 'order_seed_biz_002',
      razorpayPaymentId: 'pay_seed_biz_002',
      verifiedAt: new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000),
    },
  ]);

  await PlatformInvoice.create({
    invoiceNumber: 'PHX-SAAS-0001',
    studioId: studio._id,
    businessDetails: {
      companyName: 'PHOENIXORA Technologies Pvt. Ltd.',
      address: 'Bengaluru, Karnataka, India',
      gstin: '',
      email: 'billing@phoenixora.io',
      phone: '+91 80 4123 9900',
    },
    customerDetails: {
      studioName: studio.name,
      ownerName: studioOwner.name,
      email: studioOwner.email,
      billingAddress: studio.address || '',
      gstin: '',
    },
    invoiceDate: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
    dueDate: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
    planId: 'professional',
    billingCycle: 'monthly',
    subscriptionPeriod: `${now.toISOString().slice(0, 10)} to ${nextMonth.toISOString().slice(0, 10)}`,
    planAmount: 399,
    discount: 0,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: 399,
    amountPaid: 399,
    balanceDue: 0,
    currency: 'INR',
    paymentStatus: 'paid',
    paymentMethod: 'Razorpay',
    paymentReference: 'pay_seed_pro_001',
    paidAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
    notes: 'Professional monthly SaaS subscription settled via Razorpay.',
    createdBy: superAdmin._id,
  });

  // 11. Notifications & Activity Logs
  await Notification.insertMany([
    {
      studioId: studio._id,
      userId: studioOwner._id,
      type: 'comment_added',
      title: 'New comment on Udaipur Royal Wedding',
      message: 'Ananya Sharma commented on 01-lake-pichola-golden-hour.jpg',
      link: `/studio/galleries/${gallery1._id}`,
      isRead: false,
    },
    {
      studioId: studio._id,
      userId: studioOwner._id,
      type: 'payment_received',
      title: 'Invoice INV-2026-001 Paid',
      message: 'Payment of ₹1,45,000 recorded for Ananya & Siddharth Sharma.',
      link: '/studio/crm',
      isRead: true,
      readAt: now,
    },
  ]);

  await ActivityLog.insertMany([
    {
      studioId: studio._id,
      userId: studioOwner._id,
      actorEmail: studioOwner.email,
      actorRole: studioOwner.role,
      action: 'gallery.published',
      resourceType: 'Gallery',
      resourceId: String(gallery1._id),
      details: { title: gallery1.title, shareToken: gallery1.shareToken },
    },
    {
      studioId: studio._id,
      userId: studioOwner._id,
      actorEmail: studioOwner.email,
      actorRole: studioOwner.role,
      action: 'subscription.activated',
      resourceType: 'Studio',
      resourceId: String(studio._id),
      details: { planId: 'professional', billingCycle: 'monthly', amountInr: 399 },
    },
    {
      userId: superAdmin._id,
      actorEmail: superAdmin.email,
      actorRole: superAdmin.role,
      action: 'system.seeded',
      resourceType: 'SystemConfig',
      details: { message: 'Initial demo environment bootstrapped' },
    },
  ]);

  console.log('[Seed] Demo data seeded successfully.');
}

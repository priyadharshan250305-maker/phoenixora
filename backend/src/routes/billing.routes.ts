import crypto from 'crypto';
import { Request, Response, Router } from 'express';
import { z } from 'zod';
import { CANONICAL_PLANS, PLAN_ORDER } from '../config/plans';
import { isRazorpayConfigured } from '../config/env';
import { Payment, Studio } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { subscriptionLimiter } from '../middleware/rateLimiter';
import {
  activateStudioPlan,
  cancelStudioSubscription,
  computeRazorpayOrderSignature,
  computeRazorpaySubscriptionSignature,
  createCheckoutOrder,
  processRazorpayWebhook,
  resolveEffectiveSubscriptionState,
  verifyAndCaptureSubscriptionPayment,
} from '../services/razorpay';

const router = Router();
router.use(subscriptionLimiter);

const planCycleSchema = z.object({
  planId: z.enum(['free', 'starter', 'professional', 'business']),
  billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
});

// Public plans catalog
router.get('/plans', (_req, res) => {
  res.json({
    success: true,
    plans: PLAN_ORDER.map((id) => CANONICAL_PLANS[id]),
  });
});

router.get(
  '/subscription',
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const { studio, effectiveStatus } = await resolveEffectiveSubscriptionState(studioId);

    const payments = await Payment.find({ studioId, type: 'subscription' }).sort({ createdAt: -1 }).limit(20).lean();

    res.json({
      success: true,
      subscription: {
        studioId: String(studio._id),
        planId: studio.planId,
        plan: CANONICAL_PLANS[studio.planId],
        billingCycle: studio.billingCycle,
        status: effectiveStatus,
        currentPeriodStart: studio.currentPeriodStart,
        currentPeriodEnd: studio.currentPeriodEnd || null,
        gracePeriodEnd: studio.gracePeriodEnd || null,
        cancelAtPeriodEnd: studio.cancelAtPeriodEnd,
        canceledAt: studio.canceledAt || null,
        storageUsedBytes: studio.storageUsedBytes,
        storageQuotaBytes: studio.storageQuotaBytes,
        maxGalleries: studio.maxGalleries,
      },
      payments: payments.map((p) => ({ ...p, id: String(p._id) })),
    });
  })
);

router.post(
  '/subscribe',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = planCycleSchema.parse(req.body);

    if (body.planId === 'free') {
      throw new AppError(
        'The Free plan has been replaced by the 10-Day Free Starter Trial. Please select Starter, Professional, or Business.',
        400,
        'FREE_PLAN_REMOVED'
      );
    }

    const checkout = await createCheckoutOrder({
      studioId,
      userId: String(req.user!._id),
      planId: body.planId,
      billingCycle: body.billingCycle,
    });

    res.status(201).json({
      success: true,
      requiresPayment: true,
      checkout,
    });
  })
);

// Dev/Test-mode only helper to simulate a Razorpay checkout completion signature
// so /api/billing/verify still executes full HMAC-SHA256 verification without exposing secrets.
router.post(
  '/test-simulate-payment',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (isRazorpayConfigured) {
      throw new AppError('Test simulation disabled when live Razorpay keys are configured.', 403, 'SIMULATION_DISABLED');
    }
    const studioId = resolveStudioId(req);
    const { orderId } = z.object({ orderId: z.string().min(1) }).parse(req.body);
    const payment = await Payment.findOne({ studioId, razorpayOrderId: orderId, status: 'created' });
    if (!payment) {
      throw new AppError('Pending checkout order not found.', 404, 'ORDER_NOT_FOUND');
    }
    const paymentId = `pay_test_${crypto.randomBytes(6).toString('hex')}`;
    const signature = computeRazorpayOrderSignature(orderId, paymentId);
    res.json({
      success: true,
      razorpay_payment_id: paymentId,
      razorpay_order_id: orderId,
      razorpay_signature: signature,
    });
  })
);

router.post(
  '/verify',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        razorpay_payment_id: z.string().min(1),
        razorpay_order_id: z.string().nullish(),
        razorpay_subscription_id: z.string().nullish(),
        razorpay_signature: z.string().min(1),
        planId: z.enum(['free', 'starter', 'professional', 'business']),
        billingCycle: z.enum(['monthly', 'annual']),
      })
      .parse(req.body);

    const result = await verifyAndCaptureSubscriptionPayment({
      studioId,
      userId: String(req.user!._id),
      razorpay_payment_id: body.razorpay_payment_id,
      razorpay_order_id: body.razorpay_order_id ?? undefined,
      razorpay_subscription_id: body.razorpay_subscription_id ?? undefined,
      razorpay_signature: body.razorpay_signature,
      planId: body.planId,
      billingCycle: body.billingCycle,
    });

    res.json({
      success: true,
      verified: true,
      message: `Verified payment and activated ${CANONICAL_PLANS[body.planId].name} plan.`,
      studio: result.studio,
      invoiceNumber: result.invoiceNumber,
    });
  })
);

router.post(
  '/change-plan',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = planCycleSchema.parse(req.body);

    if (body.planId === 'free') {
      await activateStudioPlan({
        studioId,
        planId: 'free',
        billingCycle: 'monthly',
        userId: String(req.user!._id),
      });
      const studio = await Studio.findById(studioId).lean();
      res.json({
        success: true,
        requiresPayment: false,
        message: 'Downgraded to Free plan.',
        studio,
      });
      return;
    }

    // Never activate paid plans without verified Razorpay payment
    const checkout = await createCheckoutOrder({
      studioId,
      userId: String(req.user!._id),
      planId: body.planId,
      billingCycle: body.billingCycle,
    });

    res.json({
      success: true,
      requiresPayment: true,
      message: 'Checkout order created. Complete Razorpay verification to activate plan.',
      checkout,
    });
  })
);

router.post(
  '/cancel',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const { studio } = await cancelStudioSubscription({
      studioId,
      userId: String(req.user!._id),
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
    });

    res.json({
      success: true,
      message: 'Subscription marked for cancellation at period end.',
      subscriptionStatus: studio.subscriptionStatus,
      cancelAtPeriodEnd: studio.cancelAtPeriodEnd,
    });
  })
);

// Raw-body Razorpay webhook handler (mounted before express.json() in app.ts)
export const razorpayWebhookHandler = asyncHandler(async (req: Request, res: Response) => {
  const signature = req.headers['x-razorpay-signature'] as string | undefined;
  const eventIdHeader = req.headers['x-razorpay-event-id'] as string | undefined;
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

  const outcome = await processRazorpayWebhook({
    rawBody,
    signatureHeader: signature,
    eventIdHeader,
  });

  res.json({
    success: true,
    received: true,
    duplicate: outcome.duplicate,
    event: outcome.event,
    eventId: outcome.eventId,
    status: outcome.status,
  });
});

export default router;

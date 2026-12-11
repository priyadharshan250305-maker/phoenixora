import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServerClient, isSupabaseServerConfigured } from './supabaseServer';
import { ActivityLog, User } from '../models';
import { PlanId } from '../config/plans';

export interface SupabaseAdminUserSummary {
  id: string;
  name: string;
  username?: string | null;
  email: string;
  phoneNumber?: string | null;
  role: 'super_admin' | 'studio_owner' | 'studio_team' | 'client';
  studioId: string | null;
  studioName: string | null;
  planId: PlanId | null;
  subscriptionStatus: string | null;
  paymentStatus: string | null;
  subscriptionExpiryDate: string | null;
  accountStatus: 'active' | 'suspended';
  isSuspended: boolean;
  suspendedReason?: string | null;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
}

export async function listSupabaseAdminUsers(filters: {
  search?: string;
  role?: string;
  planId?: string;
  status?: string;
  subscriptionStatus?: string;
}): Promise<SupabaseAdminUserSummary[] | null> {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

  let profilesRes = await supabase
    .from('profiles')
    .select('id,email,full_name,username,phone_number,account_role,is_suspended,suspended_reason,created_at,updated_at')
    .order('created_at', { ascending: false });

  if (profilesRes.error && profilesRes.error.message.includes('username')) {
    profilesRes = (await supabase
      .from('profiles')
      .select('id,email,full_name,phone_number,account_role,is_suspended,suspended_reason,created_at,updated_at')
      .order('created_at', { ascending: false })) as typeof profilesRes;
  }

  const [authListRes, studiosRes, subsRes, paymentsRes] = await Promise.all([
    supabase.auth.admin.listUsers({ perPage: 1000 }),
    supabase
      .from('studios')
      .select('id,owner_id,name,plan_id,subscription_status,billing_cycle,current_period_end,storage_used_bytes,storage_quota_bytes'),
    supabase
      .from('subscriptions')
      .select('id,studio_id,plan_id,status,billing_cycle,current_period_start,current_period_end,cancel_at_period_end'),
    supabase
      .from('payments')
      .select('id,studio_id,user_id,plan_id,amount,status,paid_at,created_at')
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  if (profilesRes.error) {
    throw new Error(`Failed to load Supabase profiles: ${profilesRes.error.message}`);
  }

  const authMap = new Map<string, { last_sign_in_at?: string | null; email_confirmed_at?: string | null }>();
  for (const au of authListRes.data?.users || []) {
    authMap.set(au.id, {
      last_sign_in_at: au.last_sign_in_at || null,
      email_confirmed_at: au.email_confirmed_at || null,
    });
  }

  const studioByOwner = new Map<string, Record<string, unknown>>();
  for (const st of studiosRes.data || []) {
    studioByOwner.set(String(st.owner_id), st as unknown as Record<string, unknown>);
  }

  const subByStudio = new Map<string, Record<string, unknown>>();
  for (const sb of subsRes.data || []) {
    subByStudio.set(String(sb.studio_id), sb as unknown as Record<string, unknown>);
  }

  const latestPaymentByStudio = new Map<string, Record<string, unknown>>();
  for (const pay of paymentsRes.data || []) {
    const sid = String(pay.studio_id);
    if (!latestPaymentByStudio.has(sid)) {
      latestPaymentByStudio.set(sid, pay as unknown as Record<string, unknown>);
    }
  }

  const q = (filters.search || '').trim().toLowerCase();

  return (profilesRes.data || [])
    .map((p): SupabaseAdminUserSummary => {
      const authMeta = authMap.get(p.id);
      const studio = studioByOwner.get(p.id) || null;
      const studioId = studio ? String(studio.id) : null;
      const sub = studioId ? subByStudio.get(studioId) || null : null;
      const latestPay = studioId ? latestPaymentByStudio.get(studioId) || null : null;

      const planId = ((sub?.plan_id || studio?.plan_id || null) as PlanId | null);
      const subscriptionStatus = (sub?.status || studio?.subscription_status || null) as string | null;
      const expiry = (sub?.current_period_end || studio?.current_period_end || null) as string | null;

      return {
        id: String(p.id),
        name: String(p.full_name || p.email),
        username: (p as { username?: string | null }).username || null,
        email: String(p.email),
        phoneNumber: p.phone_number ? String(p.phone_number) : null,
        role: p.account_role as SupabaseAdminUserSummary['role'],
        studioId,
        studioName: studio ? String(studio.name || '') : null,
        planId,
        subscriptionStatus,
        paymentStatus: latestPay ? String(latestPay.status || 'none') : planId === 'free' ? 'free' : 'none',
        subscriptionExpiryDate: expiry,
        accountStatus: p.is_suspended ? 'suspended' : 'active',
        isSuspended: Boolean(p.is_suspended),
        suspendedReason: p.suspended_reason ? String(p.suspended_reason) : null,
        emailVerified: Boolean(authMeta?.email_confirmed_at),
        createdAt: String(p.created_at),
        lastLoginAt: authMeta?.last_sign_in_at || null,
        lastActivityAt: String(p.updated_at || authMeta?.last_sign_in_at || p.created_at),
      };
    })
    .filter((u) => {
      if (q) {
        const hay = `${u.id} ${u.name} ${u.username || ''} ${u.email} ${u.phoneNumber || ''} ${u.studioName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filters.role && filters.role !== 'all' && u.role !== filters.role) return false;
      if (filters.planId && filters.planId !== 'all' && u.planId !== filters.planId) return false;
      if (filters.status === 'suspended' && !u.isSuspended) return false;
      if (filters.status === 'active' && u.isSuspended) return false;
      if (filters.subscriptionStatus && filters.subscriptionStatus !== 'all') {
        if (filters.subscriptionStatus === 'free') {
          if (u.planId !== 'free') return false;
        } else if (u.subscriptionStatus !== filters.subscriptionStatus) {
          return false;
        }
      }
      return true;
    });
}

export async function getSupabaseAdminUserDetail(userId: string): Promise<Record<string, unknown> | null> {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

  let { data: profile, error } = await supabase
    .from('profiles')
    .select('id,email,full_name,username,phone_number,account_role,is_suspended,suspended_reason,created_at,updated_at')
    .eq('id', userId)
    .maybeSingle();

  if (error && error.message.includes('username')) {
    const fallback = await supabase
      .from('profiles')
      .select('id,email,full_name,phone_number,account_role,is_suspended,suspended_reason,created_at,updated_at')
      .eq('id', userId)
      .maybeSingle();
    profile = fallback.data as typeof profile;
    error = fallback.error;
  }

  if (error || !profile) return null;

  const [authUserRes, studioRes, mongoUser] = await Promise.all([
    supabase.auth.admin.getUserById(userId),
    supabase.from('studios').select('*').eq('owner_id', userId).maybeSingle(),
    User.findOne({ supabaseUserId: userId }).select('_id').lean(),
  ]);

  const studio = studioRes.data || null;
  const [subRes, paymentsRes, eventsRes, logs] = await Promise.all([
    studio ? supabase.from('subscriptions').select('*').eq('studio_id', studio.id).maybeSingle() : Promise.resolve({ data: null }),
    studio
      ? supabase.from('payments').select('*').eq('studio_id', studio.id).order('created_at', { ascending: false }).limit(30)
      : Promise.resolve({ data: [] }),
    studio
      ? supabase.from('subscription_events' as never).select('*').eq('studio_id', studio.id).order('created_at', { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
    mongoUser
      ? ActivityLog.find({ userId: mongoUser._id }).sort({ createdAt: -1 }).limit(30).lean()
      : Promise.resolve([]),
  ]);

  const sub = subRes.data || null;
  const payments = (paymentsRes.data || []) as Array<Record<string, unknown>>;

  return {
    user: {
      id: profile.id,
      name: profile.full_name || profile.email,
      username: (profile as { username?: string | null }).username || null,
      email: profile.email,
      phoneNumber: profile.phone_number || null,
      role: profile.account_role,
      accountStatus: profile.is_suspended ? 'suspended' : 'active',
      isSuspended: Boolean(profile.is_suspended),
      suspendedReason: profile.suspended_reason || null,
      emailVerified: Boolean(authUserRes.data?.user?.email_confirmed_at),
      lastLoginAt: authUserRes.data?.user?.last_sign_in_at || null,
      createdAt: profile.created_at,
      planId: sub?.plan_id || studio?.plan_id || null,
      subscriptionStatus: sub?.status || studio?.subscription_status || null,
      subscriptionExpiryDate: sub?.current_period_end || studio?.current_period_end || null,
    },
    studio: studio
      ? {
          ...studio,
          planId: studio.plan_id,
          subscriptionStatus: studio.subscription_status,
          billingCycle: studio.billing_cycle,
          storageUsedBytes: studio.storage_used_bytes,
          storageQuotaBytes: studio.storage_quota_bytes,
          currentPeriodEnd: sub?.current_period_end || studio.current_period_end,
        }
      : null,
    subscriptionHistory: payments.map((p) => ({
      ...p,
      planId: p.plan_id,
      billingCycle: p.billing_cycle,
      amountInr: Number(p.amount || 0),
      createdAt: p.created_at,
      razorpayPaymentId: p.provider_payment_id,
    })),
    subscriptionEvents: eventsRes.data || [],
    recentActivity: logs.map((l) => ({ ...l, id: String(l._id) })),
  };
}

export async function listSupabaseAdminPayments() {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

  const [paymentsRes, studiosRes] = await Promise.all([
    supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('studios').select('id,name,contact_email,plan_id'),
  ]);
  if (paymentsRes.error) return null;

  const studioMap = new Map<string, { name: string; contact_email?: string | null }>();
  for (const s of studiosRes.data || []) {
    studioMap.set(s.id, { name: s.name, contact_email: s.contact_email });
  }

  return (paymentsRes.data || []).map((p) => {
    const st = studioMap.get(p.studio_id);
    return {
      id: p.id,
      studioId: p.studio_id,
      studioName: st?.name || 'Studio',
      userEmail: st?.contact_email || null,
      planId: p.plan_id,
      billingCycle: p.billing_cycle,
      amountInr: Number(p.amount || 0),
      currency: p.currency || 'INR',
      status: p.status,
      paymentId: p.payment_id || p.provider_payment_id,
      razorpayPaymentId: p.provider_payment_id,
      razorpayOrderId: p.provider_order_id,
      razorpaySubscriptionId: p.provider_subscription_id,
      paymentMethod: p.payment_method,
      invoiceNumber: p.invoice_number,
      paidAt: p.paid_at,
      createdAt: p.created_at,
    };
  });
}

export function isVerifiedRealPayment(p: Record<string, unknown>): boolean {
  if (p.status !== 'captured') return false;
  if (!p.verified_at) return false;
  if (Number(p.amount || 0) <= 0) return false;
  const payId = String(p.provider_payment_id || p.payment_id || '').toLowerCase();
  const orderId = String(p.provider_order_id || '').toLowerCase();
  if (
    payId.startsWith('pay_test_') ||
    payId.startsWith('sim_') ||
    payId.startsWith('demo_') ||
    orderId.startsWith('order_test_')
  ) {
    return false;
  }
  return true;
}

const PLAN_PRICING: Record<PlanId, { monthly: number; annual: number }> = {
  free: { monthly: 0, annual: 0 },
  starter: { monthly: 1, annual: 1490 },
  professional: { monthly: 399, annual: 3990 },
  business: { monthly: 799, annual: 7990 },
};

export async function getSupabaseAdminOverview() {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
  const now = new Date();
  const yearStart = new Date(now.getFullYear(), 0, 1);

  const [authRes, profilesRes, studiosRes, subsRes, usageRes, galleriesRes, photosRes, paymentsRes] =
    await Promise.all([
      supabase.auth.admin.listUsers({ perPage: 1000 }),
      supabase.from('profiles').select('id,email,full_name,account_role,is_suspended,created_at'),
      supabase.from('studios').select('*'),
      supabase.from('subscriptions').select('*'),
      supabase.from('storage_usage').select('*'),
      supabase.from('galleries').select('id', { count: 'exact', head: true }),
      supabase.from('photos').select('id', { count: 'exact', head: true }).eq('upload_status', 'completed'),
      supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(500),
    ]);

  const profiles = (profilesRes.data || []) as Array<Record<string, unknown>>;
  const studios = (studiosRes.data || []) as Array<Record<string, unknown>>;
  const subscriptions = (subsRes.data || []) as Array<Record<string, unknown>>;
  const usages = (usageRes.data || []) as Array<Record<string, unknown>>;
  const payments = (paymentsRes.data || []) as Array<Record<string, unknown>>;
  const authUsers = authRes.data?.users || [];

  const subByStudio = new Map(subscriptions.map((s) => [String(s.studio_id), s]));
  const usageByStudio = new Map(usages.map((u) => [String(u.studio_id), u]));
  const ownerSuspendedMap = new Map(profiles.map((p) => [String(p.id), Boolean(p.is_suspended)]));
  const studioMap = new Map(studios.map((s) => [String(s.id), s]));

  const totalUsers = profiles.length;
  const suspendedUsers = profiles.filter((p) => Boolean(p.is_suspended)).length;
  const activeUsers = totalUsers - suspendedUsers;
  const sessionCutoff = now.getTime() - 24 * 60 * 60 * 1000;
  const activeSessions = authUsers.filter(
    (u) => u.last_sign_in_at && new Date(u.last_sign_in_at).getTime() >= sessionCutoff
  ).length;

  const verifiedPayments = payments.filter(isVerifiedRealPayment);
  const verifiedStudioIds = new Set(verifiedPayments.map((p) => String(p.studio_id)));
  const failedPayments = payments.filter((p) => p.status === 'failed');

  let mrrInr = 0;
  let totalStorageUsedBytes = 0;
  let totalStorageAllocatedBytes = 0;
  let activeStudios = 0;
  let freeSubscriptions = 0;
  let paidSubscriptions = 0;
  let activeStarterPlans = 0;
  let activeProfessionalPlans = 0;
  let activeBusinessPlans = 0;
  let expiredSubscriptions = 0;
  let canceledSubscriptions = 0;

  const planDistribution: Record<PlanId, number> = {
    free: 0,
    starter: 0,
    professional: 0,
    business: 0,
  };

  for (const s of studios) {
    const sid = String(s.id);
    const sub = subByStudio.get(sid);
    const usage = usageByStudio.get(sid);
    const planId = String(sub?.plan_id || s.plan_id || 'free') as PlanId;
    const status = String(sub?.status || s.subscription_status || 'active');
    const billingCycle = String(sub?.billing_cycle || s.billing_cycle || 'monthly');
    const usedBytes = Number(usage?.used_storage ?? s.storage_used_bytes ?? 0);
    const quotaBytes = Number(usage?.total_quota ?? s.storage_quota_bytes ?? 0);
    const ownerSuspended = ownerSuspendedMap.get(String(s.owner_id)) ?? false;

    if (!ownerSuspended && status !== 'expired' && status !== 'canceled') {
      activeStudios++;
    }

    totalStorageUsedBytes += usedBytes;
    totalStorageAllocatedBytes += quotaBytes;
    planDistribution[planId] = (planDistribution[planId] || 0) + 1;

    if (status === 'expired') expiredSubscriptions++;
    if (status === 'canceled') canceledSubscriptions++;

    const isActiveLike = status === 'active' || status === 'trialing' || status === 'grace_period';
    if (isActiveLike) {
      if (planId === 'free') {
        freeSubscriptions++;
      } else {
        paidSubscriptions++;
        if (planId === 'starter') activeStarterPlans++;
        if (planId === 'professional') activeProfessionalPlans++;
        if (planId === 'business') activeBusinessPlans++;

        if (verifiedStudioIds.has(sid)) {
          const pricing = PLAN_PRICING[planId];
          mrrInr += billingCycle === 'annual' ? Math.round(pricing.annual / 12) : pricing.monthly;
        }
      }
    }
  }

  const totalRevenueInr = verifiedPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const yearlyRevenueInr = verifiedPayments
    .filter((p) => new Date(String(p.verified_at || p.created_at)) >= yearStart)
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const failedPaymentsCount = failedPayments.length;
  const failedPaymentsAmountInr = failedPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const usedGb = totalStorageUsedBytes / (1024 * 1024 * 1024);
  const monthlyCloudCostEstimateUsd = Number((usedGb * 0.015).toFixed(4));
  const monthlyCloudCostEstimateInr = Number((monthlyCloudCostEstimateUsd * 84).toFixed(2));

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const revenueSeries: Array<{ month: string; mrrInr: number; newSubscribers: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const nextD = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const rev = verifiedPayments
      .filter((p) => {
        const dt = new Date(String(p.verified_at || p.created_at));
        return dt >= d && dt < nextD;
      })
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const newSubscribers = studios.filter((s) => {
      const dt = new Date(String(s.created_at));
      return dt >= d && dt < nextD;
    }).length;
    revenueSeries.push({
      month: monthNames[d.getMonth()],
      mrrInr: rev,
      newSubscribers,
    });
  }

  const storageByStudio = studios.map((s) => {
    const sid = String(s.id);
    const usage = usageByStudio.get(sid);
    const usedBytes = Number(usage?.used_storage ?? s.storage_used_bytes ?? 0);
    const reservedBytes = Number(usage?.reserved_storage ?? 0);
    const quotaBytes = Number(usage?.total_quota ?? s.storage_quota_bytes ?? 0);
    const percentUsed =
      quotaBytes > 0 ? Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(2))) : 0;
    return {
      studioId: sid,
      studioName: String(s.name || ''),
      name: String(s.name || ''),
      planId: String(s.plan_id || 'free') as PlanId,
      usedBytes,
      reservedBytes,
      quotaBytes,
      percentUsed,
    };
  });

  const storageAlerts = storageByStudio
    .filter((s) => s.percentUsed >= 75)
    .map((s) => ({
      studioId: s.studioId,
      studioName: s.studioName,
      planId: s.planId,
      usedBytes: s.usedBytes,
      quotaBytes: Math.max(1, s.quotaBytes),
      percentUsed: Number(s.percentUsed.toFixed(1)),
      severity: s.percentUsed >= 90 ? 'critical' : 'warning',
    }));

  const recentTransactions = payments.slice(0, 10).map((p) => {
    const st = studioMap.get(String(p.studio_id));
    return {
      ...p,
      id: String(p.id),
      studioName: st ? String(st.name || '—') : '—',
      userEmail: st ? String(st.contact_email || '—') : '—',
      amountInr: Number(p.amount || 0),
      paymentMethod: p.payment_method ? String(p.payment_method) : 'Razorpay',
      createdAt: String(p.created_at),
    };
  });

  return {
    overview: {
      totalUsers,
      activeUsers,
      suspendedUsers,
      totalStudios: studios.length,
      activeStudios,
      inactiveStudios: studios.length - activeStudios,
      totalSubscriptions: Math.max(subscriptions.length, studios.length),
      activeSessions,
      activeSubscriptions: paidSubscriptions + freeSubscriptions,
      freeSubscriptions,
      paidSubscriptions,
      activeStarterPlans,
      activeProfessionalPlans,
      activeBusinessPlans,
      expiredSubscriptions,
      canceledSubscriptions,
      totalGalleries: galleriesRes.count || 0,
      totalPhotos: photosRes.count || 0,
      mrrInr,
      arrInr: mrrInr * 12,
      yearlyRevenueInr,
      totalRevenueInr,
      failedPaymentsCount,
      failedPaymentsAmountInr,
      totalStorageUsedBytes,
      totalStorageBytes: totalStorageUsedBytes,
      totalStorageAllocatedBytes,
      monthlyCloudCostEstimateUsd,
      monthlyCloudCostEstimateInr,
      planDistribution,
      revenueSeries,
      storageAlerts,
      storageByStudio,
      recentTransactions,
    },
    storageAlerts,
    storageByStudio,
    recentTransactions,
  };
}

export async function listSupabaseAdminStudios(filters: { search?: string; planId?: string }) {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

  const [studiosRes, profilesRes, photosRes, galleriesRes] = await Promise.all([
    supabase.from('studios').select('*').order('created_at', { ascending: false }),
    supabase.from('profiles').select('id,full_name,email,is_suspended'),
    supabase.from('photos').select('studio_id').eq('upload_status', 'completed'),
    supabase.from('galleries').select('studio_id'),
  ]);
  if (studiosRes.error) return null;

  const profileMap = new Map(
    ((profilesRes.data || []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
  );
  const photoCounts = new Map<string, number>();
  for (const ph of (photosRes.data || []) as Array<Record<string, unknown>>) {
    const sid = String(ph.studio_id);
    photoCounts.set(sid, (photoCounts.get(sid) || 0) + 1);
  }
  const galleryCounts = new Map<string, number>();
  for (const g of (galleriesRes.data || []) as Array<Record<string, unknown>>) {
    const sid = String(g.studio_id);
    galleryCounts.set(sid, (galleryCounts.get(sid) || 0) + 1);
  }

  const q = (filters.search || '').trim().toLowerCase();

  return ((studiosRes.data || []) as Array<Record<string, unknown>>)
    .filter((s) => {
      if (filters.planId && filters.planId !== 'all' && s.plan_id !== filters.planId) return false;
      if (q) {
        const owner = profileMap.get(String(s.owner_id));
        const hay = `${s.name || ''} ${s.slug || ''} ${s.contact_email || ''} ${owner?.full_name || ''} ${owner?.email || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((s) => {
      const sid = String(s.id);
      const owner = profileMap.get(String(s.owner_id));
      return {
        id: sid,
        name: String(s.name || ''),
        slug: String(s.slug || ''),
        ownerName: String(owner?.full_name || owner?.email || '—'),
        ownerEmail: String(owner?.email || s.contact_email || '—'),
        phone: s.phone ? String(s.phone) : undefined,
        address: s.address ? String(s.address) : undefined,
        planId: String(s.plan_id || 'free') as PlanId,
        billingCycle: String(s.billing_cycle || 'monthly'),
        subscriptionStatus: String(s.subscription_status || 'active'),
        accountStatus: owner?.is_suspended ? 'suspended' : String(s.subscription_status || 'active'),
        storageUsedBytes: Number(s.storage_used_bytes || 0),
        storageQuotaBytes: Number(s.storage_quota_bytes || 0),
        galleryCount: galleryCounts.get(sid) || 0,
        totalGalleries: galleryCounts.get(sid) || 0,
        photoCount: photoCounts.get(sid) || 0,
        totalPhotos: photoCounts.get(sid) || 0,
        createdAt: String(s.created_at),
      };
    });
}

export async function listSupabaseAdminSubscriptions(filters: { status?: string; planId?: string }) {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

  const [subsRes, studiosRes, profilesRes] = await Promise.all([
    supabase.from('subscriptions').select('*').order('created_at', { ascending: false }),
    supabase.from('studios').select('id,owner_id,name,contact_email'),
    supabase.from('profiles').select('id,email,full_name'),
  ]);
  if (subsRes.error) return null;

  const studioMap = new Map(
    ((studiosRes.data || []) as Array<Record<string, unknown>>).map((s) => [String(s.id), s])
  );
  const profileMap = new Map(
    ((profilesRes.data || []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
  );

  return ((subsRes.data || []) as Array<Record<string, unknown>>)
    .filter((sub) => {
      if (filters.status && filters.status !== 'all' && sub.status !== filters.status) return false;
      if (filters.planId && filters.planId !== 'all' && sub.plan_id !== filters.planId) return false;
      return true;
    })
    .map((sub) => {
      const st = studioMap.get(String(sub.studio_id));
      const owner = st ? profileMap.get(String(st.owner_id)) : null;
      return {
        ...sub,
        id: String(sub.id),
        studioId: String(sub.studio_id),
        studioName: st ? String(st.name || '') : '—',
        ownerEmail: owner ? String(owner.email || '') : st ? String(st.contact_email || '—') : '—',
        planId: String(sub.plan_id || 'free'),
        billingCycle: String(sub.billing_cycle || 'monthly'),
        currentPeriodStart: sub.current_period_start,
        currentPeriodEnd: sub.current_period_end,
        cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
        razorpaySubscriptionId: sub.razorpay_subscription_id,
      };
    });
}

export async function listSupabaseAdminSessions() {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

  const [authRes, profilesRes] = await Promise.all([
    supabase.auth.admin.listUsers({ perPage: 1000 }),
    supabase.from('profiles').select('id,full_name,email,account_role'),
  ]);
  const profileMap = new Map(
    ((profilesRes.data || []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
  );

  return (authRes.data?.users || [])
    .filter((u) => Boolean(u.last_sign_in_at))
    .map((u) => {
      const prof = profileMap.get(u.id);
      return {
        userId: u.id,
        userName: String(prof?.full_name || u.email || ''),
        email: String(u.email || ''),
        userEmail: String(u.email || ''),
        role: String(prof?.account_role || 'studio_owner'),
        studioName: 'PHOENIXORA',
        sessionId: u.id,
        deviceType: 'Web',
        browser: 'Supabase Auth',
        ipAddress: '—',
        createdAt: u.created_at,
        loginAt: u.last_sign_in_at || u.created_at,
        lastActiveAt: u.last_sign_in_at,
        lastActivity: u.last_sign_in_at || u.created_at,
        expiresAt: new Date(new Date(u.last_sign_in_at!).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        status: 'active' as const,
      };
    });
}

export async function getSupabaseAdminStorageReport() {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
  const now = new Date();
  const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

  const [studiosRes, usageRes, photosRes] = await Promise.all([
    supabase.from('studios').select('*'),
    supabase.from('storage_usage').select('*'),
    supabase.from('photos').select('studio_id,size_bytes,created_at').eq('upload_status', 'completed'),
  ]);

  const studios = (studiosRes.data || []) as Array<Record<string, unknown>>;
  const usageByStudio = new Map(
    ((usageRes.data || []) as Array<Record<string, unknown>>).map((u) => [String(u.studio_id), u])
  );
  const photoCounts = new Map<string, { count: number; bytes: number }>();
  for (const ph of (photosRes.data || []) as Array<Record<string, unknown>>) {
    const sid = String(ph.studio_id);
    const cur = photoCounts.get(sid) || { count: 0, bytes: 0 };
    cur.count += 1;
    cur.bytes += Number(ph.size_bytes || 0);
    photoCounts.set(sid, cur);
  }

  let totalUsedBytes = 0;
  let totalAllocatedBytes = 0;
  let totalPhotos = 0;

  const byPlanMap: Record<PlanId, { planId: PlanId; studioCount: number; usedBytes: number; quotaBytes: number }> = {
    free: { planId: 'free', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
    starter: { planId: 'starter', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
    professional: { planId: 'professional', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
    business: { planId: 'business', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
  };

  const storageByStudio = studios.map((s) => {
    const sid = String(s.id);
    const usage = usageByStudio.get(sid);
    const pInfo = photoCounts.get(sid) || { count: 0, bytes: 0 };
    const planId = String(s.plan_id || 'free') as PlanId;
    const usedBytes = Number(usage?.used_storage ?? s.storage_used_bytes ?? pInfo.bytes ?? 0);
    const reservedBytes = Number(usage?.reserved_storage ?? 0);
    const quotaBytes = Math.max(1, Number(usage?.total_quota ?? s.storage_quota_bytes ?? 2147483648));
    totalUsedBytes += usedBytes;
    totalAllocatedBytes += quotaBytes;
    totalPhotos += pInfo.count;

    byPlanMap[planId].studioCount += 1;
    byPlanMap[planId].usedBytes += usedBytes;
    byPlanMap[planId].quotaBytes += quotaBytes;

    const percentUsed = Number(((usedBytes / quotaBytes) * 100).toFixed(2));
    return {
      studioId: sid,
      studioName: String(s.name || ''),
      name: String(s.name || ''),
      planId,
      usedBytes,
      reservedBytes,
      quotaBytes,
      remainingBytes: Math.max(0, quotaBytes - usedBytes - reservedBytes),
      percentUsed,
      photoCount: pInfo.count,
    };
  });

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthlyUploadGrowth: Array<{ month: string; uploadedBytes: number; uploadedCount: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const nextD = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const mPhotos = ((photosRes.data || []) as Array<Record<string, unknown>>).filter((ph) => {
      const dt = new Date(String(ph.created_at));
      return dt >= sixMonthsAgo && dt >= d && dt < nextD;
    });
    monthlyUploadGrowth.push({
      month: `${monthNames[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`,
      uploadedBytes: mPhotos.reduce((sum, ph) => sum + Number(ph.size_bytes || 0), 0),
      uploadedCount: mPhotos.length,
    });
  }

  const usedGb = totalUsedBytes / (1024 * 1024 * 1024);
  const estimatedMonthlyCostUsd = Number((usedGb * 0.015).toFixed(4));
  const alerts = storageByStudio.filter((s) => s.percentUsed >= 75);

  return {
    summary: {
      totalUsedBytes,
      totalAllocatedBytes,
      totalQuotaBytes: totalAllocatedBytes,
      totalPhotos,
      estimatedMonthlyCostUsd,
      estimatedMonthlyCostInr: Number((estimatedMonthlyCostUsd * 84).toFixed(2)),
    },
    storageByStudio,
    byStudio: storageByStudio,
    storageByPlan: (['free', 'starter', 'professional', 'business'] as PlanId[]).map((id) => byPlanMap[id]),
    monthlyUploadGrowth,
    alerts,
  };
}

export async function getSupabaseAdminAnalyticsReport(start: Date, end: Date) {
  if (!isSupabaseServerConfigured()) return null;
  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

  const [profilesRes, studiosRes, paymentsRes, photosRes] = await Promise.all([
    supabase.from('profiles').select('id,created_at').gte('created_at', start.toISOString()).lte('created_at', end.toISOString()),
    supabase.from('studios').select('id,plan_id,subscription_status,created_at'),
    supabase.from('payments').select('*').gte('created_at', start.toISOString()).lte('created_at', end.toISOString()),
    supabase.from('photos').select('id,size_bytes,created_at').eq('upload_status', 'completed').gte('created_at', start.toISOString()).lte('created_at', end.toISOString()),
  ]);

  const payments = (paymentsRes.data || []) as Array<Record<string, unknown>>;
  const verifiedPayments = payments.filter(isVerifiedRealPayment);
  const failedPayments = payments.filter((p) => p.status === 'failed');
  const photos = (photosRes.data || []) as Array<Record<string, unknown>>;
  const studios = (studiosRes.data || []) as Array<Record<string, unknown>>;
  const profiles = (profilesRes.data || []) as Array<Record<string, unknown>>;

  const spanDays = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));
  const useMonthly = spanDays > 65;
  const bucketKey = (d: Date) =>
    useMonthly ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : d.toISOString().slice(0, 10);

  const buckets = new Map<
    string,
    { label: string; users: number; studios: number; revenueInr: number; storageBytes: number }
  >();
  const cursor = new Date(start);
  while (cursor <= end) {
    const key = bucketKey(cursor);
    if (!buckets.has(key)) {
      buckets.set(key, { label: key, users: 0, studios: 0, revenueInr: 0, storageBytes: 0 });
    }
    if (useMonthly) cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + 1);
  }

  for (const u of profiles) {
    const b = buckets.get(bucketKey(new Date(String(u.created_at))));
    if (b) b.users += 1;
  }
  for (const s of studios) {
    const created = new Date(String(s.created_at));
    if (created >= start && created <= end) {
      const b = buckets.get(bucketKey(created));
      if (b) b.studios += 1;
    }
  }
  for (const p of verifiedPayments) {
    const b = buckets.get(bucketKey(new Date(String(p.verified_at || p.created_at))));
    if (b) b.revenueInr += Number(p.amount || 0);
  }
  for (const ph of photos) {
    const b = buckets.get(bucketKey(new Date(String(ph.created_at))));
    if (b) b.storageBytes += Number(ph.size_bytes || 0);
  }

  const planOrder: PlanId[] = ['free', 'starter', 'professional', 'business'];
  const planWiseRevenue: Record<PlanId, number> = { free: 0, starter: 0, professional: 0, business: 0 };
  for (const p of verifiedPayments) {
    if (p.plan_id) {
      const pid = String(p.plan_id) as PlanId;
      planWiseRevenue[pid] = (planWiseRevenue[pid] || 0) + Number(p.amount || 0);
    }
  }

  const subscriptionDistribution: Record<PlanId, number> = { free: 0, starter: 0, professional: 0, business: 0 };
  let activeStudiosCount = 0;
  let churnedStudiosCount = 0;
  for (const s of studios) {
    const pid = String(s.plan_id || 'free') as PlanId;
    subscriptionDistribution[pid] = (subscriptionDistribution[pid] || 0) + 1;
    if (s.subscription_status === 'canceled' || s.subscription_status === 'expired') churnedStudiosCount++;
    else activeStudiosCount++;
  }

  const capturedCount = verifiedPayments.length;
  const failedCount = failedPayments.length;
  const totalAttempts = capturedCount + failedCount;
  const paymentSuccessRate = totalAttempts > 0 ? Number(((capturedCount / totalAttempts) * 100).toFixed(1)) : 0;
  const churnRate =
    studios.length > 0 ? Number(((churnedStudiosCount / studios.length) * 100).toFixed(1)) : 0;

  return {
    range: { start: start.toISOString(), end: end.toISOString() },
    series: Array.from(buckets.values()),
    planWiseRevenue: planOrder.map((id) => ({ planId: id, revenueInr: planWiseRevenue[id] })),
    subscriptionDistribution: planOrder.map((id) => ({ planId: id, count: subscriptionDistribution[id] })),
    paymentSuccessRate,
    capturedCount,
    failedCount,
    churnRate,
    activeStudiosCount,
    churnedStudiosCount,
  };
}

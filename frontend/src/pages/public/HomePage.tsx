import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Cloud,
  CreditCard,
  FolderKanban,
  HardDrive,
  Heart,
  Image as ImageIcon,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Users,
  Zap,
} from 'lucide-react';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { CANONICAL_PLANS, cn, formatINR } from '@/lib/constants';
import { BillingCycle } from '@/types';

const PREVIEW_TABS = [
  {
    id: 'dashboard',
    label: 'Studio Dashboard',
    title: 'Real-time KPIs & Storage Telemetry',
    metrics: [
      { label: 'Active Galleries', value: '24' },
      { label: 'Photos Stored', value: '18,420' },
      { label: 'R2 Storage Used', value: '64.2 / 100 GB' },
      { label: 'Monthly Revenue', value: '₹1,42,500' },
    ],
    highlights: [
      'Live client selection notifications & approval feed',
      'Instant gallery engagement and download analytics',
      'Graceful quota monitoring across R2 buckets',
    ],
  },
  {
    id: 'cloud',
    label: 'Cloud Photo Manager',
    title: 'Resumable RAW & High-Res Uploads',
    metrics: [
      { label: 'Upload Engine', value: 'Multipart R2' },
      { label: 'Formats', value: 'JPG / PNG / RAW' },
      { label: 'Bulk Export', value: 'Streaming ZIP' },
      { label: 'Edge Delivery', value: 'Zero Egress' },
    ],
    highlights: [
      'Direct presigned R2 uploads with per-part resume',
      'Nested studio folders & album organization',
      'Keyboard-driven full-resolution lightbox preview',
    ],
  },
  {
    id: 'portal',
    label: 'Client Gallery Portal',
    title: 'Luxury Password-Gated Client Proofing',
    metrics: [
      { label: 'Share Link', value: '/g/aarav-meera' },
      { label: 'Access Gate', value: 'PIN / Password' },
      { label: 'Watermarking', value: 'Auto Overlay' },
      { label: 'Client Picks', value: '86 Favorites' },
    ],
    highlights: [
      'Zero sign-up friction — clients review via private link',
      'Heart favorites, leave retouching notes, submit selections',
      'Download curated ZIP of approved frames in one click',
    ],
  },
] as const;

const FEATURE_HIGHLIGHTS = [
  {
    icon: Cloud,
    title: 'Cloudflare R2 Photo Vault',
    desc: 'Store high-res JPG, PNG, and camera RAW files (.CR3, .NEF, .ARW, .DNG) with resumable multipart uploads and zero egress fees.',
    accent: 'text-[#3B82F6]',
  },
  {
    icon: Heart,
    title: 'Luxury Client Proofing',
    desc: 'Share minimal, mobile-ready galleries with password protection, expiry dates, watermarks, favorites, comments, and ZIP downloads.',
    accent: 'text-[#F59E0B]',
  },
  {
    icon: Users,
    title: 'Built-in Studio CRM',
    desc: 'Track leads, wedding/event bookings on an interactive calendar, client history drawers, and GST-ready invoices in one workspace.',
    accent: 'text-[#3B82F6]',
  },
  {
    icon: CreditCard,
    title: 'Razorpay Subscription Engine',
    desc: 'Upgrade storage seamlessly in INR with monthly or annual billing, instant verification, and automated grace-period protection.',
    accent: 'text-[#F59E0B]',
  },
  {
    icon: Lock,
    title: 'RBAC & Brand Protection',
    desc: 'Role-based workspace access for studio owners, team members, and invited clients with watermark toggles and signed media URLs.',
    accent: 'text-[#3B82F6]',
  },
  {
    icon: Zap,
    title: 'Streaming Bulk ZIPs',
    desc: 'Let clients or studio editors export selected shoots or entire galleries as streamed ZIP archives without waiting for pre-builds.',
    accent: 'text-[#F59E0B]',
  },
];

const HOW_IT_WORKS = [
  {
    step: '01',
    title: 'Create Your Studio Space',
    desc: 'Register your photography brand in seconds and organize shoots into structured folders and client projects.',
    icon: FolderKanban,
  },
  {
    step: '02',
    title: 'Upload Masters to R2',
    desc: 'Drag and drop hundreds of JPGs or heavy RAW files via resumable presigned uploads straight to Cloudflare R2.',
    icon: UploadCloud,
  },
  {
    step: '03',
    title: 'Share & Collect Selections',
    desc: 'Send a branded /g/:token link with optional password and watermark. Clients heart favorites and submit final picks.',
    icon: ImageIcon,
  },
  {
    step: '04',
    title: 'Invoice & Scale',
    desc: 'Convert bookings into paid invoices inside Studio CRM and expand storage anytime from 25 GB up to 300 GB.',
    icon: CalendarDays,
  },
];

const DEMO_TESTIMONIALS = [
  {
    name: 'Aarav Kulkarni',
    studio: 'Kulkarni Candid Collective, Pune',
    quote:
      'Replacing three separate tools with PHOENIXORA cut our wedding delivery turnaround in half. Clients love the minimal dark gallery.',
  },
  {
    name: 'Meera Nair',
    studio: 'Lumen & Grace Portraits, Kochi',
    quote:
      'Resumable RAW uploads and built-in INR Razorpay billing make scaling from 25 GB to 100 GB effortless during peak season.',
  },
  {
    name: 'Rohan & Dev Studio',
    studio: 'Apex Editorial, Bengaluru',
    quote:
      'Having the event calendar, client notes, and gallery proofing under one login keeps our multi-shooter team completely aligned.',
  },
];

const FAQS = [
  {
    q: 'Why does PHOENIXORA use Cloudflare R2 for photo storage?',
    a: 'Cloudflare R2 delivers S3-compatible durability with zero egress fees. That means when clients browse high-resolution galleries or download ZIP archives, your studio does not get hit with surprise bandwidth bills.',
  },
  {
    q: 'Do my clients need to create an account to view or select photos?',
    a: 'No. Every gallery generates a dedicated /g/:shareToken portal link. You can optionally enforce a gallery password, set an expiration date, and enable watermarks.',
  },
  {
    q: 'Which image formats are supported in the Cloud Photo Manager?',
    a: 'PHOENIXORA supports JPG, JPEG, PNG, and major camera RAW formats including CR2, CR3, NEF, ARW, DNG, RAF, ORF, and RW2, with resumable chunked uploads for large files.',
  },
  {
    q: 'Can I switch between Monthly and Annual plans anytime?',
    a: 'Yes. Every new studio owner starts with a 10-day free Starter trial (25 GB & 10 galleries) and can upgrade or switch cycles between Starter (₹149/mo), Professional (₹399/mo), and Business (₹799/mo) directly from Studio Billing.',
  },
];

export const HomePage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<(typeof PREVIEW_TABS)[number]['id']>('dashboard');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const currentPreview = PREVIEW_TABS.find((t) => t.id === activeTab) || PREVIEW_TABS[0];

  return (
    <div className="min-h-screen flex flex-col bg-[#080B14] text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-phoenix-glow pt-16 pb-20 sm:pt-24 sm:pb-28">
          <div className="absolute inset-0 bg-phoenix-grid bg-[size:48px_48px] opacity-25 pointer-events-none" />
          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45 }}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-medium text-[#FBBF24] mb-6"
            >
              <Sparkles className="w-3.5 h-3.5" />
              PHOENIXORA — Create. Store. Share. Grow.
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.05 }}
              className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.08] max-w-4xl mx-auto"
            >
              Your Photography Business.{' '}
              <span className="phoenix-gradient-text">One Powerful Platform.</span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.12 }}
              className="mt-6 text-base sm:text-lg text-[#94A3B8] max-w-2xl mx-auto leading-relaxed"
            >
              Upload RAW and high-res shoots straight to Cloudflare R2, deliver luxury password-protected
              client galleries, and manage bookings, CRM, and Razorpay subscriptions from a single dark studio OS.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.18 }}
              className="mt-9 flex flex-col sm:flex-row items-center justify-center gap-4"
            >
              <Link to="/register" className="btn-primary px-7 py-3.5 text-sm w-full sm:w-auto">
                Get Started Free
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link to="/features" className="btn-secondary px-7 py-3.5 text-sm w-full sm:w-auto">
                Explore Features
              </Link>
            </motion.div>

            {/* Interactive Dashboard Preview */}
            <motion.div
              initial={{ opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.25 }}
              className="mt-14 glass-panel p-4 sm:p-6 text-left border-white/15 bg-[#111827]/80"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80" />
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]/80" />
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
                  <span className="ml-2 text-xs font-mono text-[#94A3B8]">
                    phoenixora.app/studio/{activeTab}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PREVIEW_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={cn(
                        'px-3 py-1.5 rounded-lg text-xs font-semibold transition-all',
                        activeTab === tab.id
                          ? 'bg-[#F59E0B] text-[#080B14]'
                          : 'bg-white/5 text-[#94A3B8] hover:text-[#F8FAFC]'
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-[#F8FAFC]">{currentPreview.title}</h3>
                    <span className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/30">
                      Interactive Preview
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {currentPreview.metrics.map((m) => (
                      <div
                        key={m.label}
                        className="rounded-xl bg-[#080B14]/75 border border-white/10 p-3.5"
                      >
                        <p className="text-[11px] text-[#94A3B8]">{m.label}</p>
                        <p className="mt-1 text-base font-bold text-[#F8FAFC] font-mono">{m.value}</p>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl bg-[#080B14]/60 border border-white/10 p-4 grid grid-cols-3 gap-3">
                    {[1, 2, 3].map((slot) => (
                      <div
                        key={slot}
                        className="h-24 rounded-lg bg-gradient-to-br from-[#1E293B] via-[#111827] to-[#080B14] border border-white/10 flex flex-col justify-between p-2.5"
                      >
                        <div className="flex justify-between items-center">
                          <span className="text-[10px] font-mono text-[#F59E0B]">IMG_0{slot}42.CR3</span>
                          <Heart className="w-3.5 h-3.5 text-[#F59E0B]" />
                        </div>
                        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full bg-[#3B82F6]" style={{ width: `${65 + slot * 10}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl bg-[#080B14]/75 border border-white/10 p-5 flex flex-col justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#F59E0B] mb-3">
                      Included Capabilities
                    </p>
                    <ul className="space-y-3">
                      {currentPreview.highlights.map((h) => (
                        <li key={h} className="flex items-start gap-2.5 text-sm text-[#94A3B8]">
                          <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Link to="/register" className="btn-primary w-full justify-center mt-6 text-xs">
                    Launch Your Studio
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Feature Highlights */}
        <section className="py-20 border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto mb-14">
              <p className="text-xs font-bold uppercase tracking-widest text-[#F59E0B]">Platform Core</p>
              <h2 className="mt-2 text-3xl sm:text-4xl font-extrabold">
                Everything a modern photography studio needs
              </h2>
              <p className="mt-3 text-sm sm:text-base text-[#94A3B8]">
                Engineered for speed, security, and client delight — from RAW ingest to final payment.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {FEATURE_HIGHLIGHTS.map((feat) => {
                const Icon = feat.icon;
                return (
                  <div key={feat.title} className="glass-panel-hover p-6">
                    <div className="w-11 h-11 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center mb-4">
                      <Icon className={cn('w-5 h-5', feat.accent)} />
                    </div>
                    <h3 className="text-lg font-bold text-[#F8FAFC]">{feat.title}</h3>
                    <p className="mt-2 text-sm text-[#94A3B8] leading-relaxed">{feat.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section className="py-20 border-t border-white/10 bg-[#111827]/35">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto mb-14">
              <p className="text-xs font-bold uppercase tracking-widest text-[#3B82F6]">Workflow</p>
              <h2 className="mt-2 text-3xl sm:text-4xl font-extrabold">How PHOENIXORA Works</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {HOW_IT_WORKS.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.step} className="glass-panel p-6 relative">
                    <span className="text-xs font-mono font-bold text-[#F59E0B]">{item.step}</span>
                    <div className="mt-3 mb-4 w-10 h-10 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/25 flex items-center justify-center">
                      <Icon className="w-5 h-5 text-[#F59E0B]" />
                    </div>
                    <h3 className="text-base font-bold text-[#F8FAFC]">{item.title}</h3>
                    <p className="mt-2 text-xs sm:text-sm text-[#94A3B8] leading-relaxed">{item.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Cloudflare R2 Explanation */}
        <section className="py-20 border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="glass-panel p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center border-[#3B82F6]/25">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#3B82F6]/15 border border-[#3B82F6]/30 text-xs font-semibold text-[#60A5FA] mb-4">
                  <HardDrive className="w-3.5 h-3.5" />
                  Cloudflare R2 Edge Architecture
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold leading-tight">
                  Zero-egress cloud photo storage engineered for full-resolution masters
                </h2>
                <p className="mt-4 text-sm sm:text-base text-[#94A3B8] leading-relaxed">
                  Traditional clouds charge you every time a client views or downloads their gallery.
                  PHOENIXORA pairs direct-to-R2 presigned URLs with backend quota enforcement so your
                  JPG, PNG, and RAW archives stay fast, private, and predictable in cost.
                </p>
                <div className="mt-6 grid grid-cols-2 gap-4">
                  <div className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4">
                    <ShieldCheck className="w-5 h-5 text-emerald-400 mb-2" />
                    <p className="text-sm font-bold">Signed Access URLs</p>
                    <p className="text-xs text-[#94A3B8] mt-1">Short-lived presigned links keep raw buckets private.</p>
                  </div>
                  <div className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4">
                    <Layers className="w-5 h-5 text-[#F59E0B] mb-2" />
                    <p className="text-sm font-bold">Multipart Resume</p>
                    <p className="text-xs text-[#94A3B8] mt-1">Chunked upload support recovers cleanly on weak Wi-Fi.</p>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl bg-[#080B14]/85 border border-white/10 p-6 font-mono text-xs space-y-3">
                <div className="flex items-center justify-between text-[#94A3B8] border-b border-white/10 pb-2">
                  <span>R2 Pipeline Trace</span>
                  <span className="text-emerald-400">TLS 1.3 Verified</span>
                </div>
                <div className="space-y-2.5 text-[#94A3B8]">
                  <p><span className="text-[#3B82F6]">01.</span> POST /api/photos/presign → quota &amp; MIME validated</p>
                  <p><span className="text-[#F59E0B]">02.</span> PUT R2 presigned URL(s) → direct encrypted upload</p>
                  <p><span className="text-[#3B82F6]">03.</span> POST /api/photos/:id/complete → metadata committed</p>
                  <p><span className="text-emerald-400">04.</span> GET /g/:shareToken → watermarked &amp; PIN-gated stream</p>
                </div>
                <div className="pt-3 border-t border-white/10 flex items-center justify-between text-[11px]">
                  <span className="text-[#94A3B8]">Egress Cost on Client ZIP Downloads</span>
                  <span className="text-[#F59E0B] font-bold">₹0 / GB</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing Preview */}
        <section className="py-20 border-t border-white/10 bg-[#111827]/35">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#F59E0B]">Transparent INR Pricing</p>
                <h2 className="mt-2 text-3xl sm:text-4xl font-extrabold">Plans that grow with your studio</h2>
              </div>
              <div className="inline-flex items-center p-1 rounded-xl bg-[#080B14] border border-white/10 self-start">
                <button
                  type="button"
                  onClick={() => setBillingCycle('monthly')}
                  className={cn(
                    'px-4 py-1.5 rounded-lg text-xs font-semibold transition-all',
                    billingCycle === 'monthly' ? 'bg-[#F59E0B] text-[#080B14]' : 'text-[#94A3B8]'
                  )}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle('annual')}
                  className={cn(
                    'px-4 py-1.5 rounded-lg text-xs font-semibold transition-all',
                    billingCycle === 'annual' ? 'bg-[#F59E0B] text-[#080B14]' : 'text-[#94A3B8]'
                  )}
                >
                  Annual (2 months free)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {CANONICAL_PLANS.map((plan) => {
                const price = billingCycle === 'monthly' ? plan.monthlyPriceInr : plan.annualPriceInr;
                return (
                  <div
                    key={plan.id}
                    className={cn(
                      'glass-panel p-6 flex flex-col justify-between',
                      plan.popular && 'border-[#F59E0B]/60 shadow-amber'
                    )}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-lg font-bold">{plan.name}</h3>
                        {plan.popular && (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#F59E0B]/20 text-[#FBBF24] border border-[#F59E0B]/40">
                            POPULAR
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-xs text-[#94A3B8] min-h-[32px]">{plan.tagline}</p>
                      <div className="mt-5 flex items-baseline gap-1">
                        <span className="text-3xl font-extrabold">{formatINR(price)}</span>
                        <span className="text-xs text-[#94A3B8]">
                          /{billingCycle === 'monthly' ? 'mo' : 'yr'}
                        </span>
                      </div>
                      <div className="mt-3 text-xs font-mono text-[#60A5FA]">
                        {plan.storageLabel} • {plan.galleryLabel}
                      </div>
                      <ul className="mt-5 space-y-2.5">
                        {plan.features.slice(0, 4).map((f) => (
                          <li key={f} className="flex items-start gap-2 text-xs text-[#94A3B8]">
                            <Check className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <Link
                      to={`/register?plan=${plan.id}`}
                      className={cn(
                        'mt-6 w-full justify-center',
                        plan.popular ? 'btn-primary' : 'btn-secondary'
                      )}
                    >
                      {plan.id === 'starter' ? 'Start 10-Day Free Trial' : `Choose ${plan.name}`}
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Demo Testimonials */}
        <section className="py-20 border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-10">
              <div>
                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/5 border border-white/15 text-[#FBBF24]">
                  Demo Testimonials — Sample Studio Stories
                </span>
                <h2 className="mt-3 text-2xl sm:text-3xl font-extrabold">
                  Designed around real studio workflows
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {DEMO_TESTIMONIALS.map((t) => (
                <div key={t.name} className="glass-panel p-6 flex flex-col justify-between">
                  <p className="text-sm text-[#F8FAFC]/90 leading-relaxed">“{t.quote}”</p>
                  <div className="mt-6 pt-4 border-t border-white/10 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-[#F8FAFC]">{t.name}</p>
                      <p className="text-xs text-[#94A3B8]">{t.studio}</p>
                    </div>
                    <span className="text-[10px] font-mono text-[#94A3B8] uppercase">Demo</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="py-20 border-t border-white/10 bg-[#111827]/35">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-10">
              <p className="text-xs font-bold uppercase tracking-widest text-[#3B82F6]">FAQ</p>
              <h2 className="mt-2 text-3xl font-extrabold">Frequently Asked Questions</h2>
            </div>

            <div className="space-y-3">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q} className="glass-panel overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left"
                    >
                      <span className="text-sm font-semibold text-[#F8FAFC]">{item.q}</span>
                      <ChevronDown
                        className={cn(
                          'w-4 h-4 text-[#94A3B8] shrink-0 transition-transform',
                          isOpen && 'rotate-180 text-[#F59E0B]'
                        )}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm text-[#94A3B8] leading-relaxed border-t border-white/5 pt-3">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
};

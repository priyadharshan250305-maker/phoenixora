import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Calendar,
  CloudUpload,
  CreditCard,
  FileText,
  FolderTree,
  Heart,
  Lock,
  MessageSquare,
  Shield,
  Sparkles,
  Users,
} from 'lucide-react';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { PublicFooter } from '@/components/layout/PublicFooter';

const SECTIONS = [
  {
    badge: 'Cloud Photo Manager',
    title: 'Upload, organize, and export full-resolution shoots at edge speed',
    desc: 'Built around Cloudflare R2 presigned uploads so large RAW and JPEG shoots land directly in object storage without taxing your browser.',
    items: [
      { icon: CloudUpload, label: 'Drag & drop resumable multipart upload (JPG, PNG, RAW)' },
      { icon: FolderTree, label: 'Nested studio folders, album views, search & sort' },
      { icon: Sparkles, label: 'Keyboard lightbox, bulk select & streaming ZIP exports' },
    ],
  },
  {
    badge: 'Client Galleries & Proofing',
    title: 'Deliver a distraction-free, luxury portal to every client',
    desc: 'Share a clean /g/:shareToken link where clients review frames, heart favorites, leave retouching notes, and download approved ZIPs.',
    items: [
      { icon: Lock, label: 'Optional password lock, link expiry & watermark protection' },
      { icon: Heart, label: 'Interactive favorite selection & one-click submission' },
      { icon: MessageSquare, label: 'Per-photo client comments synced to your studio inbox' },
    ],
  },
  {
    badge: 'Studio CRM & Billing',
    title: 'Manage clients, event calendars, invoices, and subscriptions together',
    desc: 'Stop juggling spreadsheets. Keep your client history, upcoming wedding dates, GST invoices, and Razorpay plan in sync.',
    items: [
      { icon: Users, label: 'Client directory with full booking & gallery history drawer' },
      { icon: Calendar, label: 'Interactive monthly event calendar & package tracking' },
      { icon: FileText, label: 'Itemized invoice generator with paid/pending tracking' },
      { icon: CreditCard, label: 'Razorpay INR subscriptions with instant verification' },
      { icon: Shield, label: 'Role-based workspaces for studio owners, team members & clients' },
    ],
  },
];

export const FeaturesPage: React.FC = () => {
  return (
    <div className="min-h-screen flex flex-col bg-[#080B14] text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1 py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-widest text-[#F59E0B]">Capabilities</p>
            <h1 className="mt-3 text-4xl sm:text-5xl font-extrabold leading-tight">
              Built for every frame from <span className="phoenix-gradient-text">ingest to invoice</span>
            </h1>
            <p className="mt-4 text-base text-[#94A3B8] leading-relaxed">
              Explore how PHOENIXORA unifies cloud storage, client proofing, studio CRM, and recurring billing.
            </p>
          </div>

          <div className="mt-14 space-y-10">
            {SECTIONS.map((sec, idx) => (
              <div key={sec.badge} className="glass-panel p-8 sm:p-10 grid grid-cols-1 lg:grid-cols-2 gap-8 items-center">
                <div className={idx % 2 === 1 ? 'lg:order-2' : ''}>
                  <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/30">
                    {sec.badge}
                  </span>
                  <h2 className="mt-4 text-2xl sm:text-3xl font-bold">{sec.title}</h2>
                  <p className="mt-3 text-sm sm:text-base text-[#94A3B8] leading-relaxed">{sec.desc}</p>
                </div>

                <div className="space-y-3">
                  {sec.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div
                        key={item.label}
                        className="rounded-xl bg-[#080B14]/75 border border-white/10 p-4 flex items-center gap-3.5"
                      >
                        <div className="w-9 h-9 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/25 flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4 text-[#F59E0B]" />
                        </div>
                        <span className="text-sm font-medium text-[#F8FAFC]">{item.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-16 glass-panel p-8 sm:p-10 flex flex-col sm:flex-row items-center justify-between gap-6 border-[#F59E0B]/30">
            <div>
              <h3 className="text-2xl font-bold">Ready to elevate your photography workflow?</h3>
              <p className="text-sm text-[#94A3B8] mt-1">Start with a 10-day free Starter trial (25 GB Cloudflare R2 storage &amp; 10 galleries).</p>
            </div>
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <Link to="/pricing" className="btn-secondary flex-1 sm:flex-initial justify-center">
                View Pricing
              </Link>
              <Link to="/register" className="btn-primary flex-1 sm:flex-initial justify-center">
                Get Started Free
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};

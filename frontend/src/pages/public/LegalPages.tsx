import React from 'react';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { PublicFooter } from '@/components/layout/PublicFooter';

interface LegalSection {
  heading: string;
  body: string;
}

const LegalDocumentLayout: React.FC<{
  badge: string;
  title: string;
  updated: string;
  sections: LegalSection[];
}> = ({ badge, title, updated, sections }) => (
  <div className="min-h-screen flex flex-col bg-[#080B14] text-[#F8FAFC]">
    <PublicNavbar />
    <main className="flex-1 py-16 sm:py-24">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <p className="text-xs font-bold uppercase tracking-widest text-[#F59E0B]">{badge}</p>
        <h1 className="mt-2 text-3xl sm:text-4xl font-extrabold">{title}</h1>
        <p className="mt-2 text-xs text-[#94A3B8] font-mono">Last updated: {updated}</p>

        <div className="mt-10 space-y-6">
          {sections.map((sec) => (
            <section key={sec.heading} className="glass-panel p-6">
              <h2 className="text-base font-bold text-[#F8FAFC]">{sec.heading}</h2>
              <p className="mt-2 text-sm text-[#94A3B8] leading-relaxed">{sec.body}</p>
            </section>
          ))}
        </div>
      </div>
    </main>
    <PublicFooter />
  </div>
);

export const PrivacyPolicyPage: React.FC = () => (
  <LegalDocumentLayout
    badge="Legal"
    title="Privacy Policy"
    updated="December 2026"
    sections={[
      {
        heading: '1. Data We Collect',
        body: 'PHOENIXORA collects account details (name, email, studio name, encrypted password hash), studio CRM entries (client contacts, bookings, invoices), and media metadata (filenames, dimensions, byte sizes) required to deliver your studio workspace.',
      },
      {
        heading: '2. Photo Storage & Cloudflare R2 Security',
        body: 'Uploaded photographs remain strictly private in object storage. Media is accessed only via authenticated studio sessions or time-limited signed URLs and optional password-protected client gallery tokens.',
      },
      {
        heading: '3. Payment Processing',
        body: 'Subscription transactions are processed securely through Razorpay. PHOENIXORA stores payment verification IDs, plan tiers, and invoice status, and never stores raw credit card or UPI PIN credentials on frontend or application servers.',
      },
      {
        heading: '4. Cookies & Authentication',
        body: 'We use an httpOnly refresh token cookie and short-lived Bearer access token to protect studio sessions against CSRF and unauthorized access.',
      },
      {
        heading: '5. Data Retention & Deletion',
        body: 'Studios may delete photos, galleries, or CRM records at any time. Upon account deletion or expiration beyond grace periods, stored media objects are purged permanently.',
      },
    ]}
  />
);

export const TermsPage: React.FC = () => (
  <LegalDocumentLayout
    badge="Legal"
    title="Terms & Conditions"
    updated="December 2026"
    sections={[
      {
        heading: '1. Platform Scope',
        body: 'PHOENIXORA provides cloud photo management, client gallery proofing, studio CRM, and subscription billing services under the plans listed on our Pricing page.',
      },
      {
        heading: '2. Intellectual Property & Content Ownership',
        body: 'Photographers and studios retain 100% ownership and copyright over all uploaded JPG, PNG, and RAW assets. You grant PHOENIXORA only the limited technical right to store, resize, watermark (when enabled), and stream media to your authorized recipients.',
      },
      {
        heading: '3. Storage Quotas, Subscriptions & Grace Periods',
        body: 'Each plan enforces an allocated storage quota (25 GB Starter / 10-Day Trial, 100 GB Professional, 300 GB Business) and active gallery limit. If a trial or paid subscription lapses, upload creation is restricted until upgraded or renewed.',
      },
      {
        heading: '4. Acceptable Use',
        body: 'Accounts may not be used to host unlawful, infringing, or malicious content, or to circumvent storage quota enforcement or rate limits.',
      },
      {
        heading: '5. Limitation of Liability',
        body: 'While PHOENIXORA leverages resilient cloud object storage, studios are encouraged to maintain independent local archival backups of irreplaceable RAW wedding masters.',
      },
    ]}
  />
);

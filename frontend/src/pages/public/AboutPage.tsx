import React from 'react';
import { Link } from 'react-router-dom';
import { Camera, Cloud, HeartHandshake, ShieldCheck } from 'lucide-react';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';

const VALUES = [
  {
    icon: Camera,
    title: 'Craft-First Design',
    desc: 'Every surface uses calibrated dark tones (#080B14) so client photographs pop with accurate contrast rather than fighting bright UI chrome.',
  },
  {
    icon: Cloud,
    title: 'Zero-Egress Economics',
    desc: 'By building natively on Cloudflare R2, studios keep control of high-res masters and RAW backups without punitive download fees.',
  },
  {
    icon: ShieldCheck,
    title: 'Photographer-Owned Data',
    desc: 'Role-based isolation, encrypted transport, and watermark controls protect your studio intellectual property at every stage.',
  },
  {
    icon: HeartHandshake,
    title: 'Frictionless Client Experience',
    desc: 'Your clients never have to remember another password or install an app to heart favorites and download their wedding album.',
  },
];

export const AboutPage: React.FC = () => {
  return (
    <div className="min-h-screen flex flex-col bg-[#080B14] text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1 py-16 sm:py-24">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-14">
          <div>
            <PhoenixLogo size="lg" showTagline />
            <h1 className="mt-8 text-4xl sm:text-5xl font-extrabold leading-tight">
              Empowering studios to <span className="phoenix-gradient-text">Create. Store. Share. Grow.</span>
            </h1>
            <p className="mt-5 text-base text-[#94A3B8] leading-relaxed">
              PHOENIXORA was crafted for independent wedding photographers, portrait artists, and commercial
              studios tired of stitching together cloud drives, proofing websites, spreadsheets, and payment tools.
              Our mission is simple: give every photographer a fast, resilient, dark-tech operating system that
              lets them spend less time managing files and more time behind the lens.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {VALUES.map((v) => {
              const Icon = v.icon;
              return (
                <div key={v.title} className="glass-panel p-6">
                  <div className="w-10 h-10 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/25 flex items-center justify-center mb-4">
                    <Icon className="w-5 h-5 text-[#F59E0B]" />
                  </div>
                  <h2 className="text-lg font-bold">{v.title}</h2>
                  <p className="mt-2 text-sm text-[#94A3B8] leading-relaxed">{v.desc}</p>
                </div>
              );
            })}
          </div>

          <div className="glass-panel p-8 flex flex-col sm:flex-row items-center justify-between gap-6">
            <div>
              <h3 className="text-xl font-bold">Start building your studio archive today</h3>
              <p className="text-sm text-[#94A3B8] mt-1">
                10-day free Starter trial (25 GB &amp; 10 galleries) available immediately, or reach out with questions.
              </p>
            </div>
            <div className="flex gap-3">
              <Link to="/contact" className="btn-secondary">Contact Us</Link>
              <Link to="/register" className="btn-primary">Get Started Free</Link>
            </div>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};

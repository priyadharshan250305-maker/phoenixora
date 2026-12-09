import React from 'react';
import { Link } from 'react-router-dom';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';

export const PublicFooter: React.FC = () => {
  return (
    <footer className="border-t border-white/10 bg-[#080B14] pt-14 pb-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-10 pb-10 border-b border-white/10">
          <div className="md:col-span-1 space-y-3">
            <PhoenixLogo size="md" showTagline />
            <p className="text-xs text-[#94A3B8] leading-relaxed max-w-xs">
              Built for modern photography studios. Store RAW masters in Cloudflare R2, deliver
              luxury client galleries, and run your studio CRM in one unified platform.
            </p>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC] mb-3">Platform</h4>
            <ul className="space-y-2 text-sm text-[#94A3B8]">
              <li><Link to="/" className="hover:text-[#F59E0B] transition-colors">Home</Link></li>
              <li><Link to="/features" className="hover:text-[#F59E0B] transition-colors">Features</Link></li>
              <li><Link to="/pricing" className="hover:text-[#F59E0B] transition-colors">Pricing</Link></li>
              <li><Link to="/studio" className="hover:text-[#F59E0B] transition-colors">Studio Workspace</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC] mb-3">Company</h4>
            <ul className="space-y-2 text-sm text-[#94A3B8]">
              <li><Link to="/about" className="hover:text-[#F59E0B] transition-colors">About Us</Link></li>
              <li><Link to="/contact" className="hover:text-[#F59E0B] transition-colors">Contact</Link></li>
              <li><Link to="/login" className="hover:text-[#F59E0B] transition-colors">Studio Login</Link></li>
              <li><Link to="/register" className="hover:text-[#F59E0B] transition-colors">Create Account</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#F8FAFC] mb-3">Legal</h4>
            <ul className="space-y-2 text-sm text-[#94A3B8]">
              <li><Link to="/privacy" className="hover:text-[#F59E0B] transition-colors">Privacy Policy</Link></li>
              <li><Link to="/terms" className="hover:text-[#F59E0B] transition-colors">Terms &amp; Conditions</Link></li>
            </ul>
          </div>
        </div>

        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#94A3B8]">
          <p>© {new Date().getFullYear()} PHOENIXORA. All rights reserved.</p>
          <p className="font-mono text-[11px] text-[#94A3B8]/80">
            Create. Store. Share. Grow.
          </p>
        </div>
      </div>
    </footer>
  );
};

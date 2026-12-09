import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, HelpCircle } from 'lucide-react';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { CANONICAL_PLANS, cn, formatINR } from '@/lib/constants';
import { BillingCycle } from '@/types';

const COMPARISON_ROWS = [
  { label: 'Cloudflare R2 Storage', values: ['25 GB', '100 GB', '300 GB'] },
  { label: 'Active Client Galleries', values: ['10', 'Unlimited', 'Unlimited'] },
  { label: 'Client Photo Selection & Comments', values: ['Yes', 'Yes', 'Yes'] },
  { label: 'Streaming ZIP Downloads', values: ['Yes', 'Yes', 'Yes'] },
  { label: 'Password Protection & Link Expiry', values: ['—', 'Yes', 'Yes'] },
  { label: 'Custom Watermark Protection', values: ['—', 'Yes', 'Yes'] },
  { label: 'Team Members & White-Label Portal', values: ['—', '—', 'Yes'] },
  { label: 'Priority Support', values: ['Email', 'Priority Email', 'Dedicated SLA'] },
];

export const PricingPage: React.FC = () => {
  const [cycle, setCycle] = useState<BillingCycle>('monthly');

  return (
    <div className="min-h-screen flex flex-col bg-[#080B14] text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1 py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-xs font-bold uppercase tracking-widest text-[#F59E0B]">Pricing</p>
            <h1 className="mt-3 text-4xl sm:text-5xl font-extrabold">
              Simple INR pricing. Zero egress surprises.
            </h1>
            <p className="mt-4 text-sm sm:text-base text-[#94A3B8]">
              Start with a 10-day free Starter trial (25 GB &amp; 10 galleries) and upgrade seamlessly via Razorpay as your client archive grows.
            </p>

            <div className="mt-8 inline-flex items-center p-1 rounded-xl bg-[#111827] border border-white/10">
              <button
                type="button"
                onClick={() => setCycle('monthly')}
                className={cn(
                  'px-5 py-2 rounded-lg text-xs font-semibold transition-all',
                  cycle === 'monthly' ? 'bg-[#F59E0B] text-[#080B14]' : 'text-[#94A3B8]'
                )}
              >
                Monthly Billing
              </button>
              <button
                type="button"
                onClick={() => setCycle('annual')}
                className={cn(
                  'px-5 py-2 rounded-lg text-xs font-semibold transition-all',
                  cycle === 'annual' ? 'bg-[#F59E0B] text-[#080B14]' : 'text-[#94A3B8]'
                )}
              >
                Annual Billing (Save 2 Months)
              </button>
            </div>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
            {CANONICAL_PLANS.map((plan) => {
              const price = cycle === 'monthly' ? plan.monthlyPriceInr : plan.annualPriceInr;
              return (
                <div
                  key={plan.id}
                  className={cn(
                    'glass-panel p-6 flex flex-col justify-between',
                    plan.popular && 'border-[#F59E0B]/60 shadow-amber'
                  )}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <h2 className="text-xl font-bold">{plan.name}</h2>
                      {plan.popular && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#F59E0B]/20 text-[#FBBF24] border border-[#F59E0B]/40">
                          BEST VALUE
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-[#94A3B8] min-h-[34px]">{plan.tagline}</p>

                    <div className="mt-6 flex items-baseline gap-1">
                      <span className="text-4xl font-extrabold">{formatINR(price)}</span>
                      <span className="text-xs text-[#94A3B8]">/{cycle === 'monthly' ? 'month' : 'year'}</span>
                    </div>

                    <div className="mt-4 py-2 px-3 rounded-lg bg-[#080B14]/80 border border-white/10 text-xs font-mono text-[#60A5FA] flex items-center justify-between">
                      <span>{plan.storageLabel}</span>
                      <span>{plan.galleryLabel}</span>
                    </div>

                    <ul className="mt-6 space-y-3">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5 text-xs text-[#94A3B8]">
                          <Check className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    to={`/register?plan=${plan.id}`}
                    className={cn(
                      'mt-8 w-full justify-center',
                      plan.popular ? 'btn-primary' : 'btn-secondary'
                    )}
                  >
                    {plan.id === 'starter' ? 'Start 10-Day Free Trial' : `Select ${plan.name}`}
                  </Link>
                </div>
              );
            })}
          </div>

          {/* Comparison Table */}
          <div className="mt-16 glass-panel overflow-hidden">
            <div className="p-6 border-b border-white/10">
              <h3 className="text-lg font-bold">Plan Comparison</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#080B14]/70 text-xs uppercase text-[#94A3B8]">
                  <tr>
                    <th className="py-3.5 px-6">Capability</th>
                    {CANONICAL_PLANS.map((p) => (
                      <th key={p.id} className="py-3.5 px-6 font-bold text-[#F8FAFC]">
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.label} className="hover:bg-white/[0.02]">
                      <td className="py-3.5 px-6 text-[#94A3B8] font-medium">{row.label}</td>
                      {row.values.map((val, i) => (
                        <td key={i} className="py-3.5 px-6 text-[#F8FAFC] font-mono text-xs">
                          {val}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-10 glass-panel p-6 flex items-start gap-3">
            <HelpCircle className="w-5 h-5 text-[#3B82F6] shrink-0 mt-0.5" />
            <p className="text-xs sm:text-sm text-[#94A3B8]">
              Need custom enterprise storage above 300 GB or migration help?{' '}
              <Link to="/contact" className="text-[#F59E0B] hover:underline font-semibold">
                Contact our studio team
              </Link>
              .
            </p>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};

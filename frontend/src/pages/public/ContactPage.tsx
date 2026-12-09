import React, { useState } from 'react';
import { Mail, MapPin, Send, CheckCircle2, Clock } from 'lucide-react';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';

export const ContactPage: React.FC = () => {
  const { toast } = useToast();
  const [form, setForm] = useState({
    name: '',
    email: '',
    studioName: '',
    subject: '',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.publicContact(form);
      setSent(true);
      toast('Message sent', {
        description: 'Our team received your inquiry and will respond shortly.',
        variant: 'success',
      });
      setForm({ name: '', email: '', studioName: '', subject: '', message: '' });
    } catch (err) {
      toast('Could not send message', {
        description: err instanceof Error ? err.message : 'Please try again later.',
        variant: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#080B14] text-[#F8FAFC]">
      <PublicNavbar />

      <main className="flex-1 py-16 sm:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-5 gap-10">
          <div className="lg:col-span-2 space-y-6">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-[#F59E0B]">Contact</p>
              <h1 className="mt-2 text-3xl sm:text-4xl font-extrabold">Let’s talk about your studio</h1>
              <p className="mt-3 text-sm text-[#94A3B8] leading-relaxed">
                Questions about R2 storage migration, Razorpay annual plans, or custom white-label setups? Send us a note.
              </p>
            </div>

            <div className="space-y-4">
              <div className="glass-panel p-4 flex items-start gap-3">
                <Mail className="w-5 h-5 text-[#F59E0B] mt-0.5" />
                <div>
                  <p className="text-sm font-semibold">Studio Support</p>
                  <p className="text-xs text-[#94A3B8]">support@phoenixora.app</p>
                </div>
              </div>
              <div className="glass-panel p-4 flex items-start gap-3">
                <Clock className="w-5 h-5 text-[#3B82F6] mt-0.5" />
                <div>
                  <p className="text-sm font-semibold">Response Window</p>
                  <p className="text-xs text-[#94A3B8]">Mon–Sat, 9:00 AM – 7:00 PM IST</p>
                </div>
              </div>
              <div className="glass-panel p-4 flex items-start gap-3">
                <MapPin className="w-5 h-5 text-[#F59E0B] mt-0.5" />
                <div>
                  <p className="text-sm font-semibold">Headquarters</p>
                  <p className="text-xs text-[#94A3B8]">Bengaluru, Karnataka, India</p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-3">
            <div className="glass-panel p-6 sm:p-8">
              {sent ? (
                <div className="py-12 text-center space-y-4">
                  <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
                  <h2 className="text-2xl font-bold">Inquiry Received</h2>
                  <p className="text-sm text-[#94A3B8] max-w-md mx-auto">
                    Thank you for reaching out to PHOENIXORA. We will follow up at your email address soon.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSent(false)}
                    className="btn-secondary mt-2"
                  >
                    Send Another Message
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Your Name *</label>
                      <input
                        type="text"
                        required
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="Aarav Sharma"
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Email Address *</label>
                      <input
                        type="email"
                        required
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        placeholder="aarav@studio.in"
                        className="input-field"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Studio Name</label>
                      <input
                        type="text"
                        value={form.studioName}
                        onChange={(e) => setForm({ ...form, studioName: e.target.value })}
                        placeholder="Luminance Weddings"
                        className="input-field"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Subject *</label>
                      <input
                        type="text"
                        required
                        value={form.subject}
                        onChange={(e) => setForm({ ...form, subject: e.target.value })}
                        placeholder="Custom storage / Migration"
                        className="input-field"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Message *</label>
                    <textarea
                      required
                      rows={5}
                      value={form.message}
                      onChange={(e) => setForm({ ...form, message: e.target.value })}
                      placeholder="Tell us about your studio needs..."
                      className="input-field resize-none"
                    />
                  </div>

                  <button type="submit" disabled={submitting} className="btn-primary w-full justify-center py-3">
                    <Send className="w-4 h-4" />
                    {submitting ? 'Sending…' : 'Send Inquiry'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};

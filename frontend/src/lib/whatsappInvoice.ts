import { api } from '@/lib/api';
import { formatINR } from '@/lib/constants';
import { StudioInvoice } from '@/types';

export function formatWhatsAppPhone(rawPhone?: string): string | null {
  if (!rawPhone) return null;
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10) return null;

  if (hasPlus) {
    return digits;
  }
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return `91${digits.slice(1)}`;
  }
  return digits;
}

export function buildInvoiceWhatsAppMessage(invoice: StudioInvoice): string {
  const clientName = invoice.customerDetails?.name || 'Valued Client';
  const studioName = invoice.studioDetails?.studioName || 'PHOENIXORA Studio';
  const lines = [
    `Hello ${clientName},`,
    '',
    `Please find your invoice from *${studioName}*:`,
    `• Invoice Number: ${invoice.invoiceNumber}`,
    ...(invoice.eventName ? [`• Event: ${invoice.eventName}`] : []),
    `• Total Amount: ${formatINR(invoice.totalAmount)}`,
    ...(invoice.advanceAmount > 0 ? [`• Advance Paid: ${formatINR(invoice.advanceAmount)}`] : []),
    `• Pending Balance: ${formatINR(invoice.balanceAmount)}`,
    '',
    'Thank you for choosing us!',
  ];
  return lines.join('\n');
}

export type WhatsAppShareOutcome =
  | { mode: 'native_share'; filename: string; phone: string }
  | { mode: 'whatsapp_web_fallback'; filename: string; phone: string }
  | { mode: 'cancelled' };

export async function shareInvoiceViaWhatsApp(
  invoice: StudioInvoice,
  fallbackFilename: string
): Promise<WhatsAppShareOutcome> {
  const phone = formatWhatsAppPhone(invoice.customerDetails?.phone);
  if (!phone) {
    throw new Error('Client phone number is missing or invalid. Please add a valid phone number first.');
  }

  const id = invoice.id || invoice._id || '';
  if (!id) {
    throw new Error('Invoice ID is missing.');
  }

  const { blob, filename } = await api.invoices.fetchPdfBlob(id, fallbackFilename);
  const message = buildInvoiceWhatsAppMessage(invoice);
  const pdfFile = new File([blob], filename, { type: 'application/pdf' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [pdfFile] })
  ) {
    try {
      await navigator.share({
        title: `Invoice ${invoice.invoiceNumber}`,
        text: message,
        files: [pdfFile],
      });
      return { mode: 'native_share', filename, phone };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { mode: 'cancelled' };
      }
      // Fall through to desktop WhatsApp Web fallback if native share fails
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');

  return { mode: 'whatsapp_web_fallback', filename, phone };
}

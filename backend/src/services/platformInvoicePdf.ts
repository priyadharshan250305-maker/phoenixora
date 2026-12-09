import PDFDocument from 'pdfkit';
import { IPlatformInvoice } from '../models';

function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `Rs. ${safe.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(d?: Date | string | null): string {
  if (!d) return '—';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function statusBadge(status: string): { label: string; bg: string; fg: string } {
  if (status === 'paid') return { label: 'PAID', bg: '#DCFCE7', fg: '#166534' };
  if (status === 'partially_paid') return { label: 'PARTIALLY PAID', bg: '#FEF3C7', fg: '#92400E' };
  if (status === 'overdue') return { label: 'OVERDUE', bg: '#FEE2E2', fg: '#991B1B' };
  return { label: 'UNPAID', bg: '#E2E8F0', fg: '#334155' };
}

export async function generatePlatformInvoicePdfBuffer(inv: IPlatformInvoice): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      info: { Title: `PHOENIXORA SaaS Invoice ${inv.invoiceNumber}` },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width;
    const margin = 44;
    const contentWidth = pageWidth - margin * 2;

    // Header banner
    doc.rect(0, 0, pageWidth, 112).fill('#080B14');
    doc.rect(0, 108, pageWidth, 4).fill('#F59E0B');

    doc
      .fillColor('#F59E0B')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text('PHOENIXORA SAAS BILLING', margin, 22, { characterSpacing: 1.4 });

    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(17)
      .text(inv.businessDetails.companyName || 'PHOENIXORA', margin, 38, { width: 290 });

    const bizLines = [
      inv.businessDetails.address,
      [inv.businessDetails.email, inv.businessDetails.phone].filter(Boolean).join('  |  '),
      inv.businessDetails.gstin ? `GSTIN: ${inv.businessDetails.gstin}` : '',
    ].filter(Boolean);

    if (bizLines.length > 0) {
      doc
        .fillColor('#94A3B8')
        .font('Helvetica')
        .fontSize(8.5)
        .text(bizLines.join('\n'), margin, 62, { width: 300 });
    }

    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(20)
      .text('TAX INVOICE', pageWidth - margin - 180, 24, { width: 180, align: 'right' });
    doc
      .fillColor('#F59E0B')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text(inv.invoiceNumber, pageWidth - margin - 180, 50, { width: 180, align: 'right' });

    const badge = statusBadge(inv.paymentStatus);
    doc.roundedRect(pageWidth - margin - 115, 72, 115, 18, 4).fill(badge.bg);
    doc
      .fillColor(badge.fg)
      .font('Helvetica-Bold')
      .fontSize(8)
      .text(badge.label, pageWidth - margin - 115, 77, { width: 115, align: 'center' });

    // Customer & Subscription Meta boxes
    let y = 132;
    const colW = (contentWidth - 18) / 2;

    doc.roundedRect(margin, y, colW, 104, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('BILLED TO', margin + 14, y + 12);
    doc
      .fillColor('#0F172A')
      .font('Helvetica-Bold')
      .fontSize(11.5)
      .text(inv.customerDetails.studioName, margin + 14, y + 26, { width: colW - 28 });

    const custLines = [
      inv.customerDetails.ownerName ? `Attn: ${inv.customerDetails.ownerName}` : '',
      inv.customerDetails.email,
      inv.customerDetails.billingAddress || '',
      inv.customerDetails.gstin ? `GSTIN: ${inv.customerDetails.gstin}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    doc
      .fillColor('#334155')
      .font('Helvetica')
      .fontSize(8.5)
      .text(custLines || '—', margin + 14, y + 44, { width: colW - 28 });

    const rightX = margin + colW + 18;
    doc.roundedRect(rightX, y, colW, 104, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('SUBSCRIPTION DETAILS', rightX + 14, y + 12);

    const meta: Array<[string, string]> = [
      ['Invoice Date:', formatDate(inv.invoiceDate)],
      ['Due Date:', formatDate(inv.dueDate)],
      ['Plan:', `${inv.planId.toUpperCase()} (${inv.billingCycle})`],
      ['Period:', inv.subscriptionPeriod || '—'],
    ];

    let my = y + 28;
    for (const [k, v] of meta) {
      doc.fillColor('#64748B').font('Helvetica').fontSize(8.5).text(k, rightX + 14, my, { width: 80 });
      doc
        .fillColor('#0F172A')
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text(v, rightX + 95, my, { width: colW - 109, align: 'right' });
      my += 16;
    }

    y += 124;

    // Line Item Table
    doc.roundedRect(margin, y, contentWidth, 26, 4).fill('#0F172A');
    doc.fillColor('#F8FAFC').font('Helvetica-Bold').fontSize(8.5);
    doc.text('DESCRIPTION', margin + 12, y + 9, { width: 280 });
    doc.text('CYCLE', margin + 300, y + 9, { width: 80, align: 'right' });
    doc.text('AMOUNT', margin + 390, y + 9, { width: contentWidth - 402, align: 'right' });

    y += 32;
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10);
    doc.text(`PHOENIXORA ${inv.planId.toUpperCase()} Subscription Plan`, margin + 12, y, { width: 280 });
    doc.font('Helvetica').fontSize(9.5).text(inv.billingCycle.toUpperCase(), margin + 300, y, {
      width: 80,
      align: 'right',
    });
    doc.font('Helvetica-Bold').text(formatInr(inv.planAmount), margin + 390, y, {
      width: contentWidth - 402,
      align: 'right',
    });

    y += 28;
    doc.moveTo(margin, y).lineTo(margin + contentWidth, y).strokeColor('#E2E8F0').lineWidth(0.75).stroke();
    y += 18;

    // Left: Payment receipt / notes; Right: Totals
    if (inv.paymentReference || inv.paymentMethod || inv.notes) {
      doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('PAYMENT & NOTES', margin, y);
      const infoLines = [
        inv.paymentMethod ? `Method: ${inv.paymentMethod}` : '',
        inv.paymentReference ? `Reference: ${inv.paymentReference}` : '',
        inv.paidAt ? `Paid At: ${formatDate(inv.paidAt)}` : '',
        inv.notes || '',
      ]
        .filter(Boolean)
        .join('\n');
      doc.fillColor('#334155').font('Helvetica').fontSize(8.5).text(infoLines, margin, y + 14, { width: 250 });
    }

    const sumX = margin + contentWidth - 235;
    const sumW = 235;
    doc.roundedRect(sumX, y, sumW, 132, 6).fillAndStroke('#F8FAFC', '#CBD5E1');
    let sy = y + 12;

    const addRow = (label: string, val: string, bold = false, color = '#0F172A') => {
      doc
        .fillColor(bold ? color : '#475569')
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(bold ? 9.5 : 8.5)
        .text(label, sumX + 14, sy, { width: 110 });
      doc
        .fillColor(color)
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(bold ? 9.5 : 8.5)
        .text(val, sumX + 120, sy, { width: sumW - 134, align: 'right' });
      sy += 18;
    };

    addRow('Plan Amount', formatInr(inv.planAmount));
    if (inv.discount > 0) addRow('Discount', `- ${formatInr(inv.discount)}`, false, '#15803D');
    addRow(`Tax (${inv.taxRate || 0}%)`, formatInr(inv.taxAmount));
    addRow('Total Amount', formatInr(inv.totalAmount), true);
    addRow('Amount Paid', formatInr(inv.amountPaid), false, '#15803D');

    doc.rect(sumX, sy + 2, sumW, 28).fill('#0F172A');
    doc
      .fillColor('#F59E0B')
      .font('Helvetica-Bold')
      .fontSize(10)
      .text('BALANCE DUE', sumX + 14, sy + 10, { width: 100 });
    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .text(formatInr(inv.balanceDue), sumX + 115, sy + 10, { width: sumW - 129, align: 'right' });

    const footerY = Math.max(y + 165, doc.page.height - 86);
    doc
      .fillColor('#94A3B8')
      .font('Helvetica')
      .fontSize(8)
      .text(
        `${inv.businessDetails.companyName || 'PHOENIXORA'} — Official SaaS Platform Billing Document`,
        margin,
        footerY,
        { width: contentWidth, align: 'center' }
      );

    doc.end();
  });
}

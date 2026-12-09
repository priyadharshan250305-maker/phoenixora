import PDFDocument from 'pdfkit';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { IInvoice } from '../models';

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

function formatPaymentStatusLabel(status?: string): { text: string; bg: string; fg: string } {
  if (status === 'paid') return { text: 'PAID', bg: '#DCFCE7', fg: '#166534' };
  if (status === 'partially_paid') return { text: 'PARTIALLY PAID', bg: '#FEF3C7', fg: '#92400E' };
  return { text: 'UNPAID', bg: '#FEE2E2', fg: '#991B1B' };
}

async function resolveLogoBuffer(logoUrl?: string): Promise<Buffer | null> {
  if (!logoUrl || typeof logoUrl !== 'string') return null;

  try {
    const trimmed = logoUrl.trim();
    const dataMatch = trimmed.match(/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,(.+)$/i);
    if (dataMatch) {
      const mimeSub = dataMatch[1].toLowerCase();
      const rawBuf = Buffer.from(dataMatch[2], 'base64');
      if (mimeSub === 'png' || mimeSub === 'jpeg' || mimeSub === 'jpg') {
        return rawBuf;
      }
      // Convert webp/svg data URLs to PNG using sharp if available
      const sharp = (await import('sharp')).default;
      return await sharp(rawBuf).png().toBuffer();
    }

    // Local relative file path check (if stored on disk)
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      const resolved = path.resolve(process.cwd(), trimmed);
      if (existsSync(resolved)) {
        return await fs.readFile(resolved);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function generateInvoicePdfBuffer(invoice: IInvoice): Promise<Buffer> {
  const logoBuffer = await resolveLogoBuffer(invoice.studioDetails?.logoUrl);

  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 44, info: { Title: `Invoice ${invoice.invoiceNumber}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width; // 595.28
    const margin = 44;
    const contentWidth = pageWidth - margin * 2;

    // Top dark tech header band
    doc.rect(0, 0, pageWidth, 108).fill('#080B14');
    doc.rect(0, 104, pageWidth, 4).fill('#F59E0B');

    let leftTextX = margin;
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, margin, 22, { fit: [64, 64] });
        leftTextX = margin + 78;
      } catch {
        leftTextX = margin;
      }
    }

    const studioName = invoice.studioDetails?.studioName || 'PHOENIXORA Studio';
    doc
      .fillColor('#F59E0B')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text('PHOENIXORA STUDIO SUITE', leftTextX, 24, { characterSpacing: 1.4 });

    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(18)
      .text(studioName, leftTextX, 39, { width: 270 });

    const studioMetaLines = [
      invoice.studioDetails?.address,
      [invoice.studioDetails?.phone, invoice.studioDetails?.email].filter(Boolean).join('  |  '),
    ].filter(Boolean);

    if (studioMetaLines.length > 0) {
      doc
        .fillColor('#94A3B8')
        .font('Helvetica')
        .fontSize(8.5)
        .text(studioMetaLines.join('\n'), leftTextX, 64, { width: 280 });
    }

    // Right side INVOICE title & number
    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(22)
      .text('INVOICE', pageWidth - margin - 180, 26, { width: 180, align: 'right' });

    doc
      .fillColor('#F59E0B')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text(invoice.invoiceNumber, pageWidth - margin - 180, 54, { width: 180, align: 'right' });

    const badge = formatPaymentStatusLabel(invoice.paymentStatus);
    doc.roundedRect(pageWidth - margin - 110, 74, 110, 18, 4).fill(badge.bg);
    doc
      .fillColor(badge.fg)
      .font('Helvetica-Bold')
      .fontSize(8)
      .text(badge.text, pageWidth - margin - 110, 79, { width: 110, align: 'center' });

    // Customer & Invoice Metadata Section
    let y = 130;
    const colWidth = (contentWidth - 20) / 2;

    // Bill To Box
    doc.roundedRect(margin, y, colWidth, 94, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('BILL TO', margin + 14, y + 12);
    doc
      .fillColor('#0F172A')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text(invoice.customerDetails?.name || 'Valued Client', margin + 14, y + 26, { width: colWidth - 28 });

    const custDetails = [
      invoice.customerDetails?.phone ? `Phone: ${invoice.customerDetails.phone}` : '',
      invoice.customerDetails?.email ? `Email: ${invoice.customerDetails.email}` : '',
      invoice.customerDetails?.address ? `Address: ${invoice.customerDetails.address}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    doc
      .fillColor('#334155')
      .font('Helvetica')
      .fontSize(9)
      .text(custDetails || '—', margin + 14, y + 44, { width: colWidth - 28 });

    // Invoice Info Box
    const rightColX = margin + colWidth + 20;
    doc.roundedRect(rightColX, y, colWidth, 94, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('INVOICE & EVENT DETAILS', rightColX + 14, y + 12);

    const metaPairs: Array<[string, string]> = [
      ['Invoice Date:', formatDate(invoice.invoiceDate || invoice.createdAt)],
      ['Event Type:', invoice.eventName || 'Photography Services'],
      ['Event Date:', formatDate(invoice.eventDate)],
      ...(invoice.paymentMethod ? ([['Payment Method:', invoice.paymentMethod]] as Array<[string, string]>) : []),
      ...(invoice.paidAt ? ([['Payment Date:', formatDate(invoice.paidAt)]] as Array<[string, string]>) : []),
    ];

    let metaY = y + 28;
    for (const [label, val] of metaPairs) {
      doc.fillColor('#64748B').font('Helvetica').fontSize(9).text(label, rightColX + 14, metaY, { width: 85 });
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text(val, rightColX + 100, metaY, {
        width: colWidth - 114,
        align: 'right',
      });
      metaY += 15;
    }

    y += 112;

    if (invoice.serviceDescription) {
      doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('SERVICE OVERVIEW', margin, y);
      y += 13;
      doc
        .fillColor('#1E293B')
        .font('Helvetica')
        .fontSize(9.5)
        .text(invoice.serviceDescription, margin, y, { width: contentWidth });
      y = doc.y + 14;
    }

    // Line Items Table Header
    const tableHeaderY = y;
    doc.roundedRect(margin, tableHeaderY, contentWidth, 26, 4).fill('#0F172A');
    doc.fillColor('#F8FAFC').font('Helvetica-Bold').fontSize(8.5);
    doc.text('DESCRIPTION', margin + 12, tableHeaderY + 9, { width: 255 });
    doc.text('QTY', margin + 275, tableHeaderY + 9, { width: 45, align: 'right' });
    doc.text('RATE', margin + 330, tableHeaderY + 9, { width: 85, align: 'right' });
    doc.text('AMOUNT', margin + 420, tableHeaderY + 9, { width: contentWidth - 432, align: 'right' });

    y = tableHeaderY + 30;
    const totalAmt = invoice.totalAmount ?? invoice.total ?? 0;
    const items =
      invoice.items && invoice.items.length > 0
        ? invoice.items
        : [
            {
              description: invoice.eventName || invoice.serviceDescription || 'Photography Services',
              quantity: 1,
              unitPrice: totalAmt,
              total: totalAmt,
            },
          ];

    items.forEach((item, index) => {
      if (y > 670) {
        doc.addPage();
        y = 48;
      }
      if (index % 2 === 1) {
        doc.rect(margin, y - 4, contentWidth, 24).fill('#F8FAFC');
      }
      doc.fillColor('#0F172A').font('Helvetica').fontSize(9.5);
      doc.text(item.description, margin + 12, y + 2, { width: 255 });
      doc.text(String(item.quantity), margin + 275, y + 2, { width: 45, align: 'right' });
      doc.text(formatInr(item.unitPrice), margin + 330, y + 2, { width: 85, align: 'right' });
      doc.font('Helvetica-Bold').text(formatInr(item.total), margin + 420, y + 2, {
        width: contentWidth - 432,
        align: 'right',
      });
      y += 24;
      doc.moveTo(margin, y - 2).lineTo(margin + contentWidth, y - 2).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
    });

    y += 14;
    if (y > 640) {
      doc.addPage();
      y = 48;
    }

    // Totals Breakdown on Right + Payment Terms on Left
    const termsWidth = 250;
    if (invoice.paymentTerms || invoice.notes) {
      doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(8).text('PAYMENT TERMS & NOTES', margin, y);
      const termsText = [invoice.paymentTerms, invoice.notes].filter(Boolean).join('\n\n');
      doc
        .fillColor('#334155')
        .font('Helvetica')
        .fontSize(8.5)
        .text(termsText, margin, y + 14, { width: termsWidth });
    }

    const summaryX = margin + contentWidth - 230;
    const summaryWidth = 230;
    const advanceAmt = invoice.advanceAmount ?? 0;
    const balanceAmt = invoice.balanceAmount ?? Math.max(0, totalAmt - advanceAmt);

    doc.roundedRect(summaryX, y, summaryWidth, 108, 6).fillAndStroke('#F8FAFC', '#CBD5E1');
    let sy = y + 12;

    const addRow = (label: string, value: string, bold = false, color = '#0F172A') => {
      doc
        .fillColor(bold ? color : '#475569')
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(bold ? 10 : 9)
        .text(label, summaryX + 14, sy, { width: 105 });
      doc
        .fillColor(color)
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(bold ? 10 : 9)
        .text(value, summaryX + 115, sy, { width: summaryWidth - 129, align: 'right' });
      sy += 20;
    };

    addRow('Subtotal', formatInr(invoice.subtotal ?? totalAmt));
    if ((invoice.tax ?? 0) > 0 || (invoice.gstPercent ?? 0) > 0) {
      const gstLabel = (invoice.gstPercent ?? 0) > 0 ? `GST (${invoice.gstPercent}%)` : 'GST / Tax';
      addRow(gstLabel, formatInr(invoice.tax ?? 0));
    }
    addRow('Grand Total', formatInr(totalAmt), true, '#0F172A');
    addRow('Advance Paid', formatInr(advanceAmt), false, '#15803D');

    doc.rect(summaryX, sy - 2, summaryWidth, 28).fill('#0F172A');
    doc
      .fillColor('#F59E0B')
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .text('PENDING BALANCE', summaryX + 14, sy + 7, { width: 105 });
    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(11)
      .text(formatInr(balanceAmt), summaryX + 110, sy + 7, { width: summaryWidth - 124, align: 'right' });

    // Signature Footer
    const footerY = Math.max(y + 135, doc.page.height - 96);
    doc
      .moveTo(pageWidth - margin - 180, footerY)
      .lineTo(pageWidth - margin, footerY)
      .strokeColor('#94A3B8')
      .lineWidth(0.8)
      .stroke();
    doc
      .fillColor('#475569')
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text(`Authorized Signatory — ${studioName}`, pageWidth - margin - 180, footerY + 6, {
        width: 180,
        align: 'center',
      });

    doc
      .fillColor('#94A3B8')
      .font('Helvetica')
      .fontSize(8)
      .text('Generated by PHOENIXORA — Create. Store. Share. Grow.', margin, footerY + 6, {
        width: 280,
      });

    doc.end();
  });
}

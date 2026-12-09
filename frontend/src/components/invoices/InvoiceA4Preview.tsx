import React from 'react';
import { formatDate, formatINR } from '@/lib/constants';
import { StudioInvoice } from '@/types';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  paid: { label: 'PAID', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  partially_paid: { label: 'PARTIALLY PAID', cls: 'bg-amber-100 text-amber-800 border-amber-300' },
  unpaid: { label: 'UNPAID', cls: 'bg-rose-100 text-rose-800 border-rose-300' },
};

export const InvoiceA4Preview: React.FC<{ invoice: StudioInvoice }> = ({ invoice }) => {
  const statusInfo = STATUS_BADGE[invoice.paymentStatus] || STATUS_BADGE.unpaid;
  const items = invoice.items && invoice.items.length > 0 ? invoice.items : [];

  return (
    <div
      id="invoice-a4-print-area"
      className="bg-white text-slate-900 rounded-xl shadow-2xl border border-slate-200 p-6 sm:p-10 max-w-[794px] mx-auto font-sans"
    >
      {/* Top Brand & Studio Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 pb-6 border-b-2 border-slate-200">
        <div className="flex items-start gap-4">
          {invoice.studioDetails.logoUrl ? (
            <img
              src={invoice.studioDetails.logoUrl}
              alt={`${invoice.studioDetails.studioName || 'Studio'} Logo`}
              className="w-16 h-16 rounded-xl object-contain border border-slate-200 bg-slate-50 p-1 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-xl bg-slate-900 text-amber-400 font-extrabold text-xl flex items-center justify-center shrink-0">
              {(invoice.studioDetails.studioName || 'P').charAt(0).toUpperCase()}
            </div>
          )}
          <div className="space-y-1">
            <h2 className="text-xl font-extrabold text-slate-900">
              {invoice.studioDetails.studioName || 'Photography Studio'}
            </h2>
            {invoice.studioDetails.address && (
              <p className="text-xs text-slate-600 max-w-xs whitespace-pre-line">
                {invoice.studioDetails.address}
              </p>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
              {invoice.studioDetails.phone && <span>Ph: {invoice.studioDetails.phone}</span>}
              {invoice.studioDetails.email && <span>{invoice.studioDetails.email}</span>}
            </div>
          </div>
        </div>

        <div className="sm:text-right space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.2em] uppercase text-amber-600">
            PHOENIXORA INVOICE
          </div>
          <p className="text-2xl font-extrabold tracking-tight text-slate-900 font-mono">
            {invoice.invoiceNumber}
          </p>
          <div>
            <span
              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${statusInfo.cls}`}
            >
              {statusInfo.label}
            </span>
          </div>
        </div>
      </div>

      {/* Customer & Event Metadata */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 py-6 border-b border-slate-200">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Billed To</p>
          <p className="text-base font-bold text-slate-900">{invoice.customerDetails.name}</p>
          {invoice.customerDetails.email && (
            <p className="text-xs text-slate-600">{invoice.customerDetails.email}</p>
          )}
          {invoice.customerDetails.phone && (
            <p className="text-xs text-slate-600 font-mono">{invoice.customerDetails.phone}</p>
          )}
          {invoice.customerDetails.address && (
            <p className="text-xs text-slate-600 whitespace-pre-line">{invoice.customerDetails.address}</p>
          )}
        </div>

        <div className="sm:text-right space-y-1.5 text-xs">
          <div className="flex sm:justify-end gap-3">
            <span className="text-slate-500">Invoice Date:</span>
            <span className="font-semibold text-slate-900">{formatDate(invoice.invoiceDate)}</span>
          </div>
          {invoice.eventDate && (
            <div className="flex sm:justify-end gap-3">
              <span className="text-slate-500">Event Date:</span>
              <span className="font-semibold text-slate-900">{formatDate(invoice.eventDate)}</span>
            </div>
          )}
          {invoice.eventName && (
            <div className="flex sm:justify-end gap-3">
              <span className="text-slate-500">Event Type:</span>
              <span className="font-semibold text-amber-700">{invoice.eventName}</span>
            </div>
          )}
          {invoice.paymentMethod && (
            <div className="flex sm:justify-end gap-3">
              <span className="text-slate-500">Payment Method:</span>
              <span className="font-semibold text-slate-900">{invoice.paymentMethod}</span>
            </div>
          )}
          {invoice.paidAt && (
            <div className="flex sm:justify-end gap-3">
              <span className="text-slate-500">Payment Date:</span>
              <span className="font-semibold text-slate-900">{formatDate(invoice.paidAt)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Service Description & Line Items */}
      <div className="py-6 space-y-4">
        {invoice.serviceDescription && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Service Scope
            </p>
            <p className="text-xs text-slate-700 whitespace-pre-line">{invoice.serviceDescription}</p>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900 text-white uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-2.5 px-4">Description</th>
                <th className="py-2.5 px-4 text-right">Qty</th>
                <th className="py-2.5 px-4 text-right">Unit Price</th>
                <th className="py-2.5 px-4 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.length > 0 ? (
                items.map((item, idx) => (
                  <tr key={idx}>
                    <td className="py-3 px-4 font-medium text-slate-800">{item.description}</td>
                    <td className="py-3 px-4 text-right font-mono text-slate-600">{item.quantity}</td>
                    <td className="py-3 px-4 text-right font-mono text-slate-600">
                      {formatINR(item.unitPrice)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900">
                      {formatINR(item.quantity * item.unitPrice)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="py-3 px-4 font-medium text-slate-800">
                    {invoice.eventName ? `${invoice.eventName} Photography Package` : 'Photography Services'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-600">1</td>
                  <td className="py-3 px-4 text-right font-mono text-slate-600">
                    {formatINR(invoice.totalAmount)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900">
                    {formatINR(invoice.totalAmount)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment Breakdown */}
      <div className="flex flex-col sm:flex-row justify-between gap-6 pt-2 pb-8 border-b border-slate-200">
        <div className="sm:max-w-xs space-y-1.5">
          {invoice.paymentTerms && (
            <>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Payment Terms &amp; Notes
              </p>
              <p className="text-xs text-slate-600 whitespace-pre-line">{invoice.paymentTerms}</p>
            </>
          )}
        </div>

        <div className="w-full sm:w-64 space-y-2 text-xs">
          <div className="flex justify-between text-slate-600">
            <span>Subtotal</span>
            <span className="font-mono font-semibold text-slate-900">
              {formatINR(invoice.subtotal ?? invoice.totalAmount)}
            </span>
          </div>
          {((invoice.tax ?? 0) > 0 || (invoice.gstPercent ?? 0) > 0) && (
            <div className="flex justify-between text-slate-600">
              <span>GST {(invoice.gstPercent ?? 0) > 0 ? `(${invoice.gstPercent}%)` : ''}</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatINR(invoice.tax ?? 0)}
              </span>
            </div>
          )}
          <div className="flex justify-between text-slate-600">
            <span>Grand Total</span>
            <span className="font-mono font-semibold text-slate-900">
              {formatINR(invoice.totalAmount)}
            </span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Advance Paid</span>
            <span className="font-mono font-semibold text-emerald-700">
              - {formatINR(invoice.advanceAmount)}
            </span>
          </div>
          <div className="pt-2 border-t-2 border-slate-900 flex justify-between items-center text-sm font-extrabold text-slate-900">
            <span>Pending Balance</span>
            <span className="font-mono text-base text-amber-700">
              {formatINR(invoice.balanceAmount)}
            </span>
          </div>
        </div>
      </div>

      {/* Footer & Signature */}
      <div className="pt-6 flex flex-col sm:flex-row sm:items-end justify-between gap-6 text-xs text-slate-500">
        <div>
          <p className="font-semibold text-slate-700">Thank you for your business!</p>
          <p className="text-[11px] mt-0.5">Generated via PHOENIXORA Studio OS</p>
        </div>

        <div className="sm:text-right">
          <div className="w-44 border-b border-slate-400 mb-1.5 sm:ml-auto h-8" />
          <p className="text-[11px] font-semibold text-slate-700">Authorized Signature</p>
          <p className="text-[10px] text-slate-400">{invoice.studioDetails.studioName}</p>
        </div>
      </div>
    </div>
  );
};

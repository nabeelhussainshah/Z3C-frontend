/**
 * Proforma rule — mirrors the backend's proforma PDF route: a proforma can be
 * printed until the invoice is sent to ZATCA (queued, cleared, reported, or
 * rejected at clearance; see hasBeenReportedToZatca), and never for a credit
 * or debit note. A new, unsaved invoice (no _id) can always print one.
 */

import { hasBeenReportedToZatca } from './invoice-deletion.js';

const NOTE_TYPES = ['CREDIT_NOTE', 'DEBIT_NOTE'];

export const canPrintProforma = (invoice) => {
  if (!invoice?._id) return true;
  return !hasBeenReportedToZatca(invoice) && !NOTE_TYPES.includes(invoice.invoiceType);
};

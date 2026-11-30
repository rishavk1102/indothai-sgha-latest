function toMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * A credit note is a refund against one Issued invoice.
 *
 *  full   → remaining refundable amount (invoice total − prior credits).
 *  amount → one lump amount (tax stays 0; billing enters the refund amount).
 *  lines  → only the chosen invoice_line_ids.
 */
function resolveCreditNotePlan(sourceLines, options = {}) {
  const lines = Array.isArray(sourceLines) ? sourceLines : [];
  const mode = String(options.mode || 'full').toLowerCase();

  if (mode === 'amount') {
    const amount = toMoney(options.amount);
    if (!(amount > 0)) {
      throw new Error('Enter the credit amount');
    }
    return { type: 'amount', amount };
  }

  if (mode === 'lines') {
    const ids = new Set(
      (Array.isArray(options.line_ids) ? options.line_ids : [])
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
    );
    const picked = lines.filter((line) => ids.has(Number(line.invoice_line_id)));
    if (!picked.length) {
      throw new Error('Select at least one invoice line to credit');
    }
    return { type: 'lines', lines: picked };
  }

  if (!lines.length) {
    throw new Error('Source invoice has no lines');
  }
  return { type: 'lines', lines };
}

function creditAbsTotal(plan) {
  if (plan.type === 'amount') return toMoney(plan.amount);
  const lines = plan.lines || [];
  return toMoney(
    lines.reduce(
      (sum, line) =>
        sum + Number(line.amount || 0) + Number(line.tax || 0),
      0
    )
  );
}

/** Sum of credit notes (stored negative) as a positive number. */
function creditedTotal(creditNotes) {
  return toMoney(
    (creditNotes || []).reduce(
      (sum, inv) => sum + Math.abs(Number(inv.grand_total || 0)),
      0
    )
  );
}

/** Most that can still be credited: invoice total minus refunds already given. */
function refundableAmount(grandTotal, creditNotes) {
  return toMoney(
    Math.max(0, toMoney(grandTotal) - creditedTotal(creditNotes))
  );
}

/**
 * Where an invoice stands after credit notes.
 *  credited_total = credit notes (refunds) so far
 *  net_invoice    = invoice total − credit notes
 *  refundable     = how much more can still be credited
 */
function settlement(grandTotal, creditNotes) {
  const total = toMoney(grandTotal);
  const credited = creditedTotal(creditNotes);
  return {
    credited_total: credited,
    net_invoice: toMoney(total - credited),
    refundable: toMoney(Math.max(0, total - credited)),
  };
}

module.exports = {
  resolveCreditNotePlan,
  creditAbsTotal,
  creditedTotal,
  refundableAmount,
  settlement,
  toMoney,
};

function toMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * A credit note is a refund: money the client already paid that is given
 * back. It is issued against one Issued invoice and never records a payment.
 *
 *  full   → every invoice line, in full.
 *  amount → one lump amount (tax stays 0; billing enters the refund amount).
 *  lines  → only the chosen invoice_line_ids.
 */
function resolveCreditNotePlan(sourceLines, options = {}) {
  const lines = Array.isArray(sourceLines) ? sourceLines : [];
  const mode = String(options.mode || 'full').toLowerCase();

  if (mode === 'amount') {
    const amount = toMoney(options.amount);
    if (!(amount > 0)) {
      throw new Error('Enter the amount to refund');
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
      throw new Error('Select at least one invoice line to refund');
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

function receivedTotal(payments) {
  return toMoney(
    (payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0)
  );
}

/** Most that can still be refunded: paid so far minus refunds already given. */
function refundableAmount(payments, creditNotes) {
  return toMoney(
    Math.max(0, receivedTotal(payments) - creditedTotal(creditNotes))
  );
}

/**
 * Where an invoice stands.
 *  received_total  = payments from the client
 *  credited_total  = credit notes (refunds given back)
 *  net_received    = received − refunded
 *  net_invoice     = invoice total − credit notes
 *  balance_due     = what the client still owes (invoice total − received)
 *  refundable      = how much more could still be refunded
 */
function settlement(grandTotal, payments, creditNotes) {
  const total = toMoney(grandTotal);
  const received = receivedTotal(payments);
  const credited = creditedTotal(creditNotes);
  const balance = toMoney(Math.max(0, total - received));
  let payment_status = 'Unpaid';
  if (credited > 0 && received - credited <= 0) payment_status = 'Fully refunded';
  else if (received > 0 && balance === 0) payment_status = 'Paid';
  else if (received > 0) payment_status = 'Partially paid';
  return {
    received_total: received,
    credited_total: credited,
    net_received: toMoney(received - credited),
    net_invoice: toMoney(total - credited),
    balance_due: balance,
    refundable: toMoney(Math.max(0, received - credited)),
    payment_status,
  };
}

module.exports = {
  resolveCreditNotePlan,
  creditAbsTotal,
  creditedTotal,
  receivedTotal,
  refundableAmount,
  settlement,
  toMoney,
};

const { Op } = require('sequelize');
const sequelize = require('../config/database');
const FHR = require('../Models/FHR');
const Client = require('../Models/Client');
const Airport = require('../Models/Airport');
const Business = require('../Models/Business');
const ArrivalDetails = require('../Models/Arrival_Details');
const DepartureDetails = require('../Models/Departure_Details');
const Aircraft = require('../Models/Aircraft');
const Airline = require('../Models/Airlines');
const BasicDetails = require('../Models/Basic_Details');
const FhrRating = require('../NewModels/FhrRating');
const FhrChargeLine = require('../NewModels/FhrChargeLine');
const Invoice = require('../NewModels/Invoice');
const InvoiceLine = require('../NewModels/InvoiceLine');
const InvoiceFhr = require('../NewModels/InvoiceFhr');
const InvoicePayment = require('../NewModels/InvoicePayment');
const {
  resolveCreditNotePlan,
  creditAbsTotal,
  creditedTotal,
  receivedTotal,
  refundableAmount,
  settlement,
} = require('./creditNotePlan');

/** Header fields shown under the logo on Tax Invoice / FHR PDFs. */
function headerMetaFromFhr(fhr) {
  if (!fhr) return {};
  const basic = fhr.basic_details || {};
  return {
    category: fhr.Fhr_type || null,
    airline: fhr.airline?.airline_name || null,
    aircraft_type: fhr.aircraft?.type_name || null,
    ice_no: basic.ice_no || null,
    epcg_no: basic.epcg_no || null,
    country_of_origin_of_service: basic.country_of_origin_of_service || null,
    place_of_delivery_of_service: basic.place_of_delivery_of_service || null,
  };
}

function toMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/** Ad-hoc FHR extras land as Additional at 0 — billing must set a rate. */
function unpricedAdhocLines(lines = []) {
  return (lines || []).filter((line) => {
    if (String(line.line_type || '') !== 'Additional') return false;
    return !(toMoney(line.unit_rate) > 0);
  });
}

function fyLabel(date) {
  const d = date instanceof Date ? date : new Date(date);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function snapshotParty(row, extra = {}) {
  if (!row) return extra;
  return {
    name: row.name || null,
    gstin: row.gstin || null,
    pan: row.pan || null,
    address1: row.address1 || null,
    address2: row.address2 || null,
    city: row.city || null,
    state: row.state || null,
    pincode: row.pincode || null,
    country: row.country || null,
    email: row.email || null,
    phone: row.phone || null,
    bank: row.bank || null,
    branch: row.branch || null,
    account_no: row.account_no || null,
    ifsc: row.ifsc || null,
    swift_code: row.swift_code || null,
    cin: row.cin || null,
    ...extra,
  };
}

const invoiceInclude = [
  {
    model: InvoiceLine,
    as: 'lines',
    separate: true,
    order: [['invoice_line_id', 'ASC']],
  },
  {
    model: InvoiceFhr,
    as: 'fhrs',
    separate: true,
  },
  {
    model: Client,
    as: 'client',
    attributes: [
      'client_id',
      'name',
      'gstin',
      'pan',
      'address1',
      'address2',
      'city',
      'state',
      'pincode',
      'country',
      'email',
      'phone',
    ],
    required: false,
  },
  {
    model: Airport,
    as: 'airport',
    attributes: ['airport_id', 'name', 'iata'],
    required: false,
  },
  {
    model: Business,
    as: 'business',
    attributes: [
      'business_id',
      'name',
      'gstin',
      'pan',
      'address1',
      'address2',
      'city',
      'state',
      'pincode',
      'country',
      'email',
      'phone',
      'bank',
      'branch',
      'account_no',
      'ifsc',
      'swift_code',
      'cin',
    ],
    required: false,
  },
];

/** Serialise payments / credit notes on one invoice so totals cannot race. */
async function lockInvoice(invoiceId, transaction) {
  await Invoice.findByPk(Number(invoiceId), {
    attributes: ['invoice_id'],
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
}

async function liveInvoiceFhrIds(transaction) {
  const links = await InvoiceFhr.findAll({
    include: [
      {
        model: Invoice,
        as: 'invoice',
        attributes: ['invoice_id', 'status'],
        where: {
          status: { [Op.in]: ['Draft', 'Under review', 'Issued'] },
        },
        required: true,
      },
    ],
    transaction,
  });
  return new Set(links.map((row) => row.fhr_id));
}

async function nextInvoiceNo(businessId, transaction) {
  const fy = fyLabel(new Date());
  const prefix = `ITH-${businessId || 0}-${fy}-`;
  const rows = await Invoice.findAll({
    where: {
      [Op.or]: [
        { invoice_no: { [Op.like]: `${prefix}%` } },
        { invoice_no: { [Op.like]: `CN-${prefix}%` } },
      ],
    },
    attributes: ['invoice_no'],
    transaction,
  });
  let seq = 1;
  for (const row of rows) {
    const n = Number(String(row.invoice_no).split('-').pop());
    if (Number.isFinite(n) && n >= seq) seq = n + 1;
  }
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

async function listBillableFhrs() {
  const taken = await liveInvoiceFhrIds();
  const ratings = await FhrRating.findAll({
    where: { status: 'Rated' },
    include: [
      {
        model: FhrChargeLine,
        as: 'lines',
        separate: true,
        order: [['charge_line_id', 'ASC']],
      },
    ],
  });
  const fhrIds = ratings
    .map((r) => r.fhr_id)
    .filter((id) => !taken.has(id));
  if (!fhrIds.length) return [];

  const fhrs = await FHR.findAll({
    attributes: { exclude: ['category_id'] },
    where: { fhr_id: { [Op.in]: fhrIds }, status: 'Completed' },
    include: [
      { model: Client, as: 'client', attributes: ['client_id', 'name'] },
      {
        model: Airport,
        as: 'airport',
        attributes: ['airport_id', 'name', 'iata'],
      },
      { model: Business, as: 'business', attributes: ['business_id', 'name'] },
      { model: Aircraft, as: 'aircraft', attributes: ['aircraft_id', 'type_name'] },
      { model: ArrivalDetails, as: 'arrival_details' },
      { model: DepartureDetails, as: 'departure_details' },
    ],
    order: [['fhr_id', 'DESC']],
  });

  const ratingByFhr = new Map(ratings.map((r) => [r.fhr_id, r]));
  return fhrs.map((fhr) => {
    const rating = ratingByFhr.get(fhr.fhr_id);
    const lines = rating?.lines || [];
    const total = lines.reduce((sum, line) => sum + toMoney(line.amount), 0);
    return {
      fhr_id: fhr.fhr_id,
      type: fhr.type,
      Fhr_type: fhr.Fhr_type,
      client_id: fhr.client_id,
      business_id: fhr.business_id,
      airport_id: fhr.airport_id,
      client: fhr.client,
      airport: fhr.airport,
      business: fhr.business,
      aircraft: fhr.aircraft,
      rating_date: rating?.rating_date || null,
      currency: rating?.currency || 'INR',
      tariff_id: rating?.tariff_id || null,
      line_count: lines.length,
      total,
      lines,
    };
  });
}

async function createDraftInvoice(fhrIds, options = {}) {
  const ids = [...new Set((fhrIds || []).map(Number).filter((n) => n > 0))];
  if (!ids.length) throw new Error('Select at least one FHR');

  return sequelize.transaction(async (transaction) => {
    const taken = await liveInvoiceFhrIds(transaction);
    const overlap = ids.filter((id) => taken.has(id));
    if (overlap.length) {
      throw new Error(`Already on a live invoice: ${overlap.join(', ')}`);
    }

    const fhrs = await FHR.findAll({
      attributes: { exclude: ['category_id'] },
      where: { fhr_id: { [Op.in]: ids }, status: 'Completed' },
      include: [
        { model: Client, as: 'client' },
        { model: Airport, as: 'airport' },
        { model: Business, as: 'business' },
        { model: Airline, as: 'airline', attributes: ['airline_id', 'airline_name'] },
        { model: Aircraft, as: 'aircraft', attributes: ['aircraft_id', 'type_name'] },
        { model: BasicDetails, as: 'basic_details' },
      ],
      transaction,
    });
    if (fhrs.length !== ids.length) {
      throw new Error('Every FHR must exist and be Completed');
    }

    const clientId = fhrs[0].client_id;
    const airportId = fhrs[0].airport_id;
    const businessId = fhrs[0].business_id;
    const mixed = fhrs.find(
      (row) =>
        row.client_id !== clientId ||
        row.airport_id !== airportId ||
        row.business_id !== businessId
    );
    if (mixed) {
      throw new Error('All FHRs on one invoice must share client, airport and business');
    }

    const ratings = await FhrRating.findAll({
      where: { fhr_id: { [Op.in]: ids }, status: 'Rated' },
      include: [{ model: FhrChargeLine, as: 'lines' }],
      transaction,
    });
    if (ratings.length !== ids.length) {
      throw new Error('Every FHR must be Rated before invoicing');
    }

    const currencies = new Set(ratings.map((r) => r.currency || 'INR'));
    if (currencies.size > 1) {
      throw new Error('Cannot mix currencies on one invoice');
    }
    const currency = [...currencies][0] || 'INR';

    const dates = ratings
      .map((r) => r.rating_date)
      .filter(Boolean)
      .sort();
    const invoiceNo = await nextInvoiceNo(businessId, transaction);
    const headerMeta = headerMetaFromFhr(fhrs[0]);

    const invoice = await Invoice.create(
      {
        invoice_no: invoiceNo,
        client_id: clientId,
        business_id: businessId,
        airport_id: airportId,
        period_from: dates[0] || null,
        period_to: dates[dates.length - 1] || null,
        currency,
        subtotal: 0,
        tax_total: 0,
        grand_total: 0,
        status: 'Draft',
        bill_to: snapshotParty(fhrs[0].client),
        bill_from: snapshotParty(fhrs[0].business, {
          iata: fhrs[0].airport?.iata || null,
          airport: fhrs[0].airport?.name || null,
          ...headerMeta,
        }),
      },
      { transaction }
    );

    await InvoiceFhr.bulkCreate(
      ids.map((fhr_id) => ({ invoice_id: invoice.invoice_id, fhr_id })),
      { transaction }
    );

    const draftLines = [];
    for (const rating of ratings) {
      for (const line of rating.lines || []) {
        draftLines.push({
          invoice_id: invoice.invoice_id,
          fhr_id: rating.fhr_id,
          charge_line_id: line.charge_line_id,
          description: line.description,
          line_type: line.line_type,
          qty: toMoney(line.qty),
          unit: line.unit,
          unit_rate: toMoney(line.unit_rate),
          levy: line.levy != null ? toMoney(line.levy) : null,
          tax: line.tax != null ? toMoney(line.tax) : null,
          amount: toMoney(line.amount),
        });
      }
    }
    if (draftLines.length) {
      await InvoiceLine.bulkCreate(draftLines, { transaction });
    }

    const subtotal = draftLines.reduce((sum, line) => sum + toMoney(line.amount), 0);
    const taxTotal = draftLines.reduce((sum, line) => sum + toMoney(line.tax), 0);
    await invoice.update(
      {
        subtotal,
        tax_total: taxTotal,
        grand_total: toMoney(subtotal + taxTotal),
      },
      { transaction }
    );

    return Invoice.findByPk(invoice.invoice_id, {
      include: invoiceInclude,
      transaction,
    });
  });
}

async function approveInvoice(invoiceId, options = {}) {
  const id = Number(invoiceId);
  return sequelize.transaction(async (transaction) => {
    const invoice = await Invoice.findByPk(id, {
      include: invoiceInclude,
      transaction,
    });
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'Under review') {
      return invoice;
    }
    if (invoice.status !== 'Draft') {
      throw new Error('Only a Draft invoice can be approved for review');
    }
    if (!invoice.lines?.length) {
      throw new Error('Invoice has no lines');
    }
    const unpriced = unpricedAdhocLines(invoice.lines);
    if (unpriced.length) {
      const names = unpriced
        .map((line) => line.description || 'Ad-hoc service')
        .join(', ');
      throw new Error(
        `Set a unit rate on unpriced ad-hoc line(s) before approving: ${names}`
      );
    }

    await invoice.update(
      {
        status: 'Under review',
        approved_by: options.approved_by || null,
        approved_at: new Date(),
      },
      { transaction }
    );

    return Invoice.findByPk(id, { include: invoiceInclude, transaction });
  });
}

/** Send Under review back to Draft for line edits. */
async function returnInvoiceToDraft(invoiceId) {
  const id = Number(invoiceId);
  return sequelize.transaction(async (transaction) => {
    const invoice = await Invoice.findByPk(id, {
      include: invoiceInclude,
      transaction,
    });
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status !== 'Under review') {
      throw new Error('Only an Under review invoice can return to Draft');
    }
    await invoice.update(
      {
        status: 'Draft',
        approved_by: null,
        approved_at: null,
      },
      { transaction }
    );
    return Invoice.findByPk(id, { include: invoiceInclude, transaction });
  });
}

async function issueInvoice(invoiceId, options = {}) {
  const id = Number(invoiceId);
  return sequelize.transaction(async (transaction) => {
    const invoice = await Invoice.findByPk(id, {
      include: invoiceInclude,
      transaction,
    });
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'Issued') {
      return invoice;
    }
    if (invoice.status !== 'Under review') {
      throw new Error('Approve the draft first (Under review), then Issue');
    }
    if (!invoice.lines?.length) {
      throw new Error('Invoice has no lines');
    }

    await invoice.update(
      {
        status: 'Issued',
        issued_by: options.issued_by || null,
        issued_at: new Date(),
        unlocked_by: null,
        unlocked_at: null,
      },
      { transaction }
    );

    return Invoice.findByPk(id, { include: invoiceInclude, transaction });
  });
}

async function voidInvoice(invoiceId, options = {}) {
  const id = Number(invoiceId);
  return sequelize.transaction(async (transaction) => {
    const invoice = await Invoice.findByPk(id, {
      include: invoiceInclude,
      transaction,
    });
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'Voided') {
      return invoice;
    }
    if (invoice.status !== 'Issued') {
      throw new Error('Only an Issued invoice can be voided');
    }
    const [payments, credits] = await Promise.all([
      InvoicePayment.count({ where: { invoice_id: id }, transaction }),
      Invoice.count({
        where: { credits_invoice_id: id, status: 'Credit note' },
        transaction,
      }),
    ]);
    if (payments || credits) {
      throw new Error(
        'This invoice has payments or credit notes recorded, so it cannot be voided. Issue a credit note to refund the client instead.'
      );
    }
    await invoice.update(
      {
        status: 'Voided',
        unlocked_by: options.voided_by || null,
        unlocked_at: new Date(),
      },
      { transaction }
    );
    return Invoice.findByPk(id, { include: invoiceInclude, transaction });
  });
}

/**
 * A credit note is a refund of money the client already paid on an Issued
 * invoice. The invoice itself stays unchanged; the credit note is its own
 * document (own number + PDF) linked back to it.
 * Does not free FHRs — void the original if you need a replacement invoice.
 */
async function createCreditNote(invoiceId, options = {}) {
  const id = Number(invoiceId);
  await sequelize.transaction(async (transaction) => {
    await lockInvoice(id, transaction);
    const source = await Invoice.findByPk(id, {
      include: invoiceInclude,
      transaction,
    });
    if (!source) throw new Error('Invoice not found');
    if (source.status !== 'Issued') {
      throw new Error('Only an Issued invoice can receive a credit note');
    }
    if (!source.lines?.length) {
      throw new Error('Source invoice has no lines');
    }

    const reason = String(options.reason || '').trim();
    if (!reason) {
      throw new Error('Enter a reason for the credit note');
    }

    const [prior, payments] = await Promise.all([
      Invoice.findAll({
        where: { credits_invoice_id: source.invoice_id, status: 'Credit note' },
        attributes: ['grand_total'],
        transaction,
      }),
      InvoicePayment.findAll({
        where: { invoice_id: source.invoice_id },
        attributes: ['amount'],
        transaction,
      }),
    ]);
    const refundable = refundableAmount(payments, prior);
    if (!(refundable > 0)) {
      throw new Error(
        payments.length
          ? 'Everything the client paid has already been refunded'
          : 'No payment has been recorded on this invoice yet, so there is nothing to refund. Record the payment first.'
      );
    }

    const mode = String(options.mode || 'full').toLowerCase();
    const plan =
      mode === 'full'
        ? { type: 'amount', amount: refundable }
        : resolveCreditNotePlan(source.lines, options);
    const thisCredit = creditAbsTotal(plan);
    if (thisCredit > refundable + 0.009) {
      throw new Error(
        `A refund cannot exceed the ${refundable.toFixed(2)} the client has paid and not yet had refunded`
      );
    }

    const creditSubtotal =
      plan.type === 'amount'
        ? plan.amount
        : plan.lines.reduce((sum, line) => sum + Number(line.amount || 0), 0);
    const creditTax =
      plan.type === 'amount'
        ? 0
        : plan.lines.reduce((sum, line) => sum + Number(line.tax || 0), 0);

    const creditNo = await nextInvoiceNo(source.business_id, transaction);
    const credit = await Invoice.create(
      {
        invoice_no: `CN-${creditNo}`,
        client_id: source.client_id,
        business_id: source.business_id,
        airport_id: source.airport_id,
        period_from: source.period_from,
        period_to: source.period_to,
        currency: source.currency,
        subtotal: toMoney(-creditSubtotal),
        tax_total: toMoney(-creditTax),
        grand_total: toMoney(-(creditSubtotal + creditTax)),
        status: 'Credit note',
        bill_to: source.bill_to,
        bill_from: source.bill_from,
        credits_invoice_id: source.invoice_id,
        credit_reason: reason.slice(0, 512),
        issued_by: options.issued_by || null,
        issued_at: new Date(),
        approved_by: options.issued_by || null,
        approved_at: new Date(),
      },
      { transaction }
    );

    const creditLines =
      plan.type === 'amount'
        ? [
            {
              invoice_id: credit.invoice_id,
              fhr_id: source.lines[0]?.fhr_id || null,
              charge_line_id: null,
              description: `Refund against ${source.invoice_no}`,
              line_type: 'credit',
              qty: 1,
              unit: 'Each',
              unit_rate: toMoney(-plan.amount),
              levy: null,
              tax: 0,
              amount: toMoney(-plan.amount),
            },
          ]
        : plan.lines.map((line) => ({
            invoice_id: credit.invoice_id,
            fhr_id: line.fhr_id,
            charge_line_id: line.charge_line_id,
            description: `Credit: ${line.description}`,
            line_type: line.line_type,
            qty: toMoney(line.qty),
            unit: line.unit,
            unit_rate: toMoney(-Number(line.unit_rate || 0)),
            levy: line.levy != null ? toMoney(-Number(line.levy)) : null,
            tax: line.tax != null ? toMoney(-Number(line.tax)) : null,
            amount: toMoney(-Number(line.amount || 0)),
          }));
    if (creditLines.length) {
      await InvoiceLine.bulkCreate(creditLines, { transaction });
    }
  });
  return getInvoice(id);
}

function isoDate(value) {
  if (!value) return new Date().toISOString().slice(0, 10);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error('Enter a valid payment date');
  return d.toISOString().slice(0, 10);
}

/** Record money received from the client against an Issued invoice. */
async function recordPayment(invoiceId, payload = {}) {
  const id = Number(invoiceId);
  await sequelize.transaction(async (transaction) => {
    await lockInvoice(id, transaction);
    const invoice = await Invoice.findByPk(id, { transaction });
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status !== 'Issued') {
      throw new Error('Payments can only be recorded on an Issued invoice');
    }

    const amount = toMoney(payload.amount);
    if (!(amount > 0)) throw new Error('Enter the amount received');

    const existing = await InvoicePayment.findAll({
      where: { invoice_id: id },
      attributes: ['amount'],
      transaction,
    });
    const { balance_due } = settlement(invoice.grand_total, existing, []);
    if (!(balance_due > 0)) {
      throw new Error('This invoice is already fully paid');
    }
    if (amount > balance_due + 0.009) {
      throw new Error(
        `Amount cannot exceed the balance due of ${balance_due.toFixed(2)}`
      );
    }

    await InvoicePayment.create(
      {
        invoice_id: id,
        amount,
        received_on: isoDate(payload.received_on),
        method: payload.method ? String(payload.method).slice(0, 32) : null,
        reference: payload.reference
          ? String(payload.reference).slice(0, 128)
          : null,
        recorded_by: payload.recorded_by || null,
      },
      { transaction }
    );
  });
  return getInvoice(id);
}

/** Remove a mis-keyed payment. Blocked if a refund already relies on it. */
async function deletePayment(invoiceId, paymentId) {
  const id = Number(invoiceId);
  await sequelize.transaction(async (transaction) => {
    await lockInvoice(id, transaction);
    const invoice = await Invoice.findByPk(id, { transaction });
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status !== 'Issued') {
      throw new Error('Payments can only be changed on an Issued invoice');
    }
    const payment = await InvoicePayment.findOne({
      where: { payment_id: Number(paymentId), invoice_id: id },
      transaction,
    });
    if (!payment) throw new Error('Payment not found');

    const [payments, credits] = await Promise.all([
      InvoicePayment.findAll({
        where: { invoice_id: id },
        attributes: ['payment_id', 'amount'],
        transaction,
      }),
      Invoice.findAll({
        where: { credits_invoice_id: id, status: 'Credit note' },
        attributes: ['grand_total'],
        transaction,
      }),
    ]);
    const remaining = payments.filter(
      (row) => row.payment_id !== payment.payment_id
    );
    if (creditedTotal(credits) > receivedTotal(remaining) + 0.009) {
      throw new Error(
        'A credit note refunds money from this payment, so it cannot be removed'
      );
    }
    await payment.destroy({ transaction });
  });
  return getInvoice(id);
}

async function requireDraftInvoice(invoiceId, transaction) {
  const invoice = await Invoice.findByPk(Number(invoiceId), {
    include: invoiceInclude,
    transaction,
  });
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.status !== 'Draft') {
    throw new Error('Only a Draft invoice can be edited');
  }
  return invoice;
}

async function recalcInvoiceTotals(invoice, transaction) {
  const lines = await InvoiceLine.findAll({
    where: { invoice_id: invoice.invoice_id },
    transaction,
  });
  const subtotal = lines.reduce((sum, line) => sum + toMoney(line.amount), 0);
  const taxTotal = lines.reduce((sum, line) => sum + toMoney(line.tax), 0);
  await invoice.update(
    {
      subtotal,
      tax_total: taxTotal,
      grand_total: toMoney(subtotal + taxTotal),
    },
    { transaction }
  );
  return Invoice.findByPk(invoice.invoice_id, {
    include: invoiceInclude,
    transaction,
  });
}

async function updateInvoiceLine(invoiceId, lineId, patch = {}) {
  return sequelize.transaction(async (transaction) => {
    const invoice = await requireDraftInvoice(invoiceId, transaction);
    const line = await InvoiceLine.findOne({
      where: {
        invoice_line_id: Number(lineId),
        invoice_id: invoice.invoice_id,
      },
      transaction,
    });
    if (!line) throw new Error('Invoice line not found');

    const qty =
      patch.qty != null ? toMoney(patch.qty) : toMoney(line.qty);
    const unitRate =
      patch.unit_rate != null
        ? toMoney(patch.unit_rate)
        : toMoney(line.unit_rate);
    const amount =
      patch.amount != null ? toMoney(patch.amount) : toMoney(qty * unitRate);

    await line.update(
      {
        description:
          patch.description != null ? String(patch.description) : line.description,
        line_type:
          patch.line_type != null ? patch.line_type : line.line_type,
        qty,
        unit: patch.unit != null ? patch.unit : line.unit,
        unit_rate: unitRate,
        levy: patch.levy != null ? toMoney(patch.levy) : line.levy,
        tax: patch.tax != null ? toMoney(patch.tax) : line.tax,
        amount,
      },
      { transaction }
    );

    return recalcInvoiceTotals(invoice, transaction);
  });
}

async function deleteInvoiceLine(invoiceId, lineId) {
  return sequelize.transaction(async (transaction) => {
    const invoice = await requireDraftInvoice(invoiceId, transaction);
    const deleted = await InvoiceLine.destroy({
      where: {
        invoice_line_id: Number(lineId),
        invoice_id: invoice.invoice_id,
      },
      transaction,
    });
    if (!deleted) throw new Error('Invoice line not found');
    return recalcInvoiceTotals(invoice, transaction);
  });
}

async function addInvoiceLine(invoiceId, payload = {}) {
  return sequelize.transaction(async (transaction) => {
    const invoice = await requireDraftInvoice(invoiceId, transaction);
    const qty = toMoney(payload.qty != null ? payload.qty : 1);
    const unitRate = toMoney(payload.unit_rate != null ? payload.unit_rate : 0);
    const amount =
      payload.amount != null ? toMoney(payload.amount) : toMoney(qty * unitRate);
    if (!payload.description) throw new Error('description is required');

    await InvoiceLine.create(
      {
        invoice_id: invoice.invoice_id,
        fhr_id: payload.fhr_id != null ? Number(payload.fhr_id) : null,
        charge_line_id:
          payload.charge_line_id != null
            ? Number(payload.charge_line_id)
            : null,
        description: String(payload.description),
        line_type: payload.line_type || 'Additional',
        qty,
        unit: payload.unit || null,
        unit_rate: unitRate,
        levy: payload.levy != null ? toMoney(payload.levy) : null,
        tax: payload.tax != null ? toMoney(payload.tax) : null,
        amount,
      },
      { transaction }
    );

    return recalcInvoiceTotals(invoice, transaction);
  });
}

/**
 * Add a priced line from the invoice's linked FHR tariff (no invented rates).
 */
async function addInvoiceLineFromTariff(invoiceId, { tariff_line_id, fhr_id, qty }) {
  const SghaTariffLine = require('../NewModels/SghaTariffLine');
  return sequelize.transaction(async (transaction) => {
    const invoice = await requireDraftInvoice(invoiceId, transaction);
    const tariffLine = await SghaTariffLine.findByPk(Number(tariff_line_id), {
      transaction,
    });
    if (!tariffLine) throw new Error('Tariff line not found');

    let linkedFhrId = fhr_id != null ? Number(fhr_id) : null;
    if (!linkedFhrId && invoice.fhrs?.length === 1) {
      linkedFhrId = invoice.fhrs[0].fhr_id;
    }

    const q = toMoney(qty != null ? qty : 1);
    const unitRate = toMoney(tariffLine.rate);
    await InvoiceLine.create(
      {
        invoice_id: invoice.invoice_id,
        fhr_id: linkedFhrId,
        charge_line_id: null,
        description: tariffLine.description,
        line_type: tariffLine.line_type || 'Additional',
        qty: q,
        unit: tariffLine.unit || null,
        unit_rate: unitRate,
        levy: null,
        tax: null,
        amount: toMoney(q * unitRate),
      },
      { transaction }
    );

    return recalcInvoiceTotals(invoice, transaction);
  });
}

/**
 * Demoted: Issued invoices stay immutable. Prefer createCreditNote or voidInvoice.
 * Kept only for emergency elevated use; frontend no longer exposes it.
 */
async function unlockInvoice() {
  throw new Error(
    'Unlock is disabled. Create a credit note, or void the Issued invoice and raise a replacement draft.'
  );
}

async function getInvoice(invoiceId) {
  const invoice = await Invoice.findByPk(Number(invoiceId), {
    include: invoiceInclude,
  });
  if (!invoice) return null;

  const plain = invoice.toJSON();
  const from = plain.bill_from || {};
  const hasHeader =
    from.category ||
    from.airline ||
    from.aircraft_type ||
    from.ice_no ||
    from.epcg_no ||
    from.country_of_origin_of_service ||
    from.place_of_delivery_of_service;

  if (!hasHeader && plain.fhrs?.length) {
    const fhrId = plain.fhrs[0].fhr_id;
    const fhr = await FHR.findByPk(fhrId, {
      attributes: { exclude: ['category_id'] },
      include: [
        { model: Airline, as: 'airline', attributes: ['airline_id', 'airline_name'] },
        { model: Aircraft, as: 'aircraft', attributes: ['aircraft_id', 'type_name'] },
        { model: BasicDetails, as: 'basic_details' },
      ],
    });
    plain.header = headerMetaFromFhr(fhr);
  } else {
    plain.header = {
      category: from.category || null,
      airline: from.airline || null,
      aircraft_type: from.aircraft_type || null,
      ice_no: from.ice_no || null,
      epcg_no: from.epcg_no || null,
      country_of_origin_of_service: from.country_of_origin_of_service || null,
      place_of_delivery_of_service: from.place_of_delivery_of_service || null,
    };
  }

  // Fill sparse bill_to from live client so PDF "Service Provided To" is not blank.
  const billTo = plain.bill_to || {};
  if (!billTo.name && plain.client) {
    plain.bill_to = {
      ...billTo,
      name: plain.client.name || billTo.name || null,
      gstin: billTo.gstin || plain.client.gstin || null,
      pan: billTo.pan || plain.client.pan || null,
      address1: billTo.address1 || plain.client.address1 || null,
      address2: billTo.address2 || plain.client.address2 || null,
      city: billTo.city || plain.client.city || null,
      state: billTo.state || plain.client.state || null,
      pincode: billTo.pincode || plain.client.pincode || null,
      country: billTo.country || plain.client.country || null,
      email: billTo.email || plain.client.email || null,
      phone: billTo.phone || plain.client.phone || null,
    };
  }

  return attachSettlement(plain);
}

/**
 * Adds payments, credit notes (refunds) and the running settlement numbers
 * to an invoice's JSON. Credit notes carry their own lines so a credit note
 * PDF can be drawn from the invoice detail alone.
 */
async function attachSettlement(plain) {
  if (!plain?.invoice_id) return plain;
  if (plain.status === 'Credit note') {
    plain.payments = [];
    plain.credit_notes = [];
    Object.assign(plain, settlement(0, [], []));
    return plain;
  }

  const [payments, notes] = await Promise.all([
    InvoicePayment.findAll({
      where: { invoice_id: plain.invoice_id },
      order: [
        ['received_on', 'ASC'],
        ['payment_id', 'ASC'],
      ],
    }),
    Invoice.findAll({
      where: {
        credits_invoice_id: plain.invoice_id,
        status: 'Credit note',
      },
      attributes: [
        'invoice_id',
        'invoice_no',
        'subtotal',
        'tax_total',
        'grand_total',
        'issued_at',
        'currency',
        'credit_reason',
      ],
      include: [
        {
          model: InvoiceLine,
          as: 'lines',
          separate: true,
          order: [['invoice_line_id', 'ASC']],
        },
      ],
      order: [
        ['issued_at', 'ASC'],
        ['invoice_id', 'ASC'],
      ],
    }),
  ]);

  plain.payments = payments.map((row) => row.toJSON());
  plain.credit_notes = notes.map((row) => {
    const note = row.toJSON();
    const isAmount = (note.lines || []).some(
      (line) => String(line.line_type || '') === 'credit'
    );
    return { ...note, is_amount: isAmount };
  });
  Object.assign(
    plain,
    settlement(plain.grand_total, plain.payments, plain.credit_notes)
  );
  plain.has_amount_credit = plain.credit_notes.some((note) => note.is_amount);
  return plain;
}
async function listInvoices({ status } = {}) {
  const where = {};
  if (status) where.status = status;
  return Invoice.findAll({
    where,
    include: invoiceInclude,
    order: [['created_at', 'DESC']],
  });
}

module.exports = {
  listBillableFhrs,
  createDraftInvoice,
  approveInvoice,
  returnInvoiceToDraft,
  issueInvoice,
  voidInvoice,
  createCreditNote,
  recordPayment,
  deletePayment,
  unlockInvoice,
  updateInvoiceLine,
  deleteInvoiceLine,
  addInvoiceLine,
  addInvoiceLineFromTariff,
  getInvoice,
  listInvoices,
  attachSettlement,
};

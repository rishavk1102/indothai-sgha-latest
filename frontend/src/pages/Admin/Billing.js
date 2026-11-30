import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Badge, Card, Col, Form, Row, Table } from "react-bootstrap";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import api from "../../api/axios";
import GifLoder from "../../interfaces/GifLoder";
import {
  EmployeePageHeader,
  EmployeeRelatedLinks,
  EMPLOYEE_ROUTES,
  PAGE_PERMISSION_NAMES,
} from "../../components/EmployeePageChrome";
import { downloadCreditNotePdf, downloadInvoicePdf } from "../../utils/invoicePdf";

const PAGE_NAME = PAGE_PERMISSION_NAMES.billing;
const encodedPage = encodeURIComponent(PAGE_NAME);

const money = (value, currency = "INR") => {
  const n = Number(value);
  if (!Number.isFinite(n)) return "â";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${n.toFixed(2)}`;
  }
};

/** Free typing: "1", "1.", "10.5". Reject extra decimals / junk. */
const AMOUNT_RE = /^\d*\.?\d{0,2}$/;

const amountNumber = (raw) => {
  const v = String(raw ?? "").trim();
  if (!v || v === ".") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const amountIssue = (raw, max, currency, label = "an amount") => {
  const n = amountNumber(raw);
  if (n == null) return `Enter ${label}.`;
  if (!(n > 0)) return "Amount must be greater than 0.";
  if (max > 0 && n > max + 0.009) {
    return `Cannot exceed ${money(max, currency)}`;
  }
  return "";
};

const balanceDueOf = (invoice) => {
  if (invoice?.balance_due != null && Number.isFinite(Number(invoice.balance_due))) {
    return Math.max(0, Number(invoice.balance_due));
  }
  return Math.max(0, Number(invoice?.grand_total) || 0);
};

/** Paid so far minus refunds already given: the most a credit note can refund. */
const refundableOf = (invoice) =>
  Math.max(0, Number(invoice?.refundable) || 0);

const todayIso = () => new Date().toISOString().slice(0, 10);
const receivedDate = (value) => {
  if (!value) return "â";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const lineNeedsPrice = (line) =>
  String(line?.line_type || "") === "Additional" &&
  !(Number(line?.unit_rate) > 0);

const statusBadge = (status) => {
  switch (status) {
    case "Issued":
      return "success";
    case "Under review":
      return "info";
    case "Credit note":
      return "warning";
    case "Voided":
      return "danger";
    default:
      return "secondary";
  }
};

const Billing = () => {
  const navigate = useNavigate();
  const { invoice_id: invoiceIdParam } = useParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [queue, setQueue] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [listTab, setListTab] = useState("invoices");
  const [selected, setSelected] = useState({});
  const [detail, setDetail] = useState(null);
  const [tariffLines, setTariffLines] = useState([]);
  const [addOpen, setAddOpen] = useState(false);
  const [pickedLineId, setPickedLineId] = useState(null);
  const [pickedQty, setPickedQty] = useState(1);
  const [editLine, setEditLine] = useState(null);
  const [editQty, setEditQty] = useState(1);
  const [editRate, setEditRate] = useState(0);
  const [voidOpen, setVoidOpen] = useState(false);
  const [creditOpen, setCreditOpen] = useState(false);
  const [creditMode, setCreditMode] = useState(null);
  const [creditAmount, setCreditAmount] = useState("");
  const [creditLineIds, setCreditLineIds] = useState([]);
  const [creditReason, setCreditReason] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(todayIso());
  const [payMethod, setPayMethod] = useState("");
  const [payRef, setPayRef] = useState("");
  const [removePayment, setRemovePayment] = useState(null);

  const relatedLinks = [
    { label: "SGHA Tariffs", to: EMPLOYEE_ROUTES.sghaTariffs },
    { label: "Additional charges", to: EMPLOYEE_ROUTES.additionalCharges },
    { label: "Services price", to: EMPLOYEE_ROUTES.servicesPrice },
  ];

  const isDraft = detail?.status === "Draft";
  const isUnderReview = detail?.status === "Under review";
  const isIssued = detail?.status === "Issued";

  const loadLists = async () => {
    setLoading(true);
    setError("");
    try {
      const [queueRes, invRes] = await Promise.all([
        api.get(`/billing/queue/${encodedPage}`),
        api.get(`/billing/invoices/${encodedPage}`),
      ]);
      setQueue(Array.isArray(queueRes.data?.fhrs) ? queueRes.data.fhrs : []);
      setInvoices(
        Array.isArray(invRes.data?.invoices) ? invRes.data.invoices : []
      );
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Load failed");
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (invoiceId) => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get(
        `/billing/invoices/${encodedPage}/${invoiceId}`
      );
      setDetail(res.data?.invoice || null);
    } catch (err) {
      setDetail(null);
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (invoiceIdParam) return undefined;
    loadLists();
    return undefined;
  }, [invoiceIdParam]);

  useEffect(() => {
    if (!invoiceIdParam) {
      setDetail(null);
      setTariffLines([]);
      return undefined;
    }
    loadDetail(invoiceIdParam);
    return undefined;
  }, [invoiceIdParam]);

  useEffect(() => {
    if (detail?.status === "Credit note" && detail.credits_invoice_id) {
      navigate(
        `${EMPLOYEE_ROUTES.billing}/${detail.credits_invoice_id}`,
        { replace: true }
      );
    }
  }, [detail?.status, detail?.credits_invoice_id, navigate]);

  useEffect(() => {
    if (!detail?.invoice_id || detail.status !== "Draft") {
      setTariffLines([]);
      return undefined;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await api.get(
          `/billing/invoices/${encodedPage}/${detail.invoice_id}/tariff-lines`
        );
        if (!cancelled) {
          setTariffLines(Array.isArray(res.data?.lines) ? res.data.lines : []);
        }
      } catch {
        if (!cancelled) setTariffLines([]);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [detail?.invoice_id, detail?.status]);

  const toggle = (fhrId) => {
    setSelected((prev) => ({ ...prev, [fhrId]: !prev[fhrId] }));
  };

  const selectedIds = Object.keys(selected)
    .filter((id) => selected[id])
    .map(Number);

  const invoiceRows = invoices.filter((row) => row.status !== "Credit note");
  const creditNotes = invoices.filter((row) => row.status === "Credit note");
  const invoiceNoById = new Map(
    invoices.map((row) => [Number(row.invoice_id), row.invoice_no])
  );
  const visibleDocs = listTab === "credits" ? creditNotes : invoiceRows;

  const createInvoice = async () => {
    if (!selectedIds.length) return;
    setLoading(true);
    try {
      const res = await api.post(`/billing/invoices/${encodedPage}`, {
        fhr_ids: selectedIds,
      });
      setSelected({});
      navigate(`${EMPLOYEE_ROUTES.billing}/${res.data.invoice.invoice_id}`);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
      setLoading(false);
    }
  };

  const approve = async () => {
    if (!detail?.invoice_id) return;
    const unpriced = (detail.lines || []).filter(lineNeedsPrice);
    if (unpriced.length) {
      setError(
        `Set a unit rate on unpriced ad-hoc line(s) before approving: ${unpriced
          .map((line) => line.description || "Ad-hoc service")
          .join(", ")}`
      );
      return;
    }
    setLoading(true);
    try {
      const res = await api.post(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/approve`
      );
      setDetail(res.data.invoice);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const returnToDraft = async () => {
    if (!detail?.invoice_id) return;
    setLoading(true);
    try {
      const res = await api.post(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/return-to-draft`
      );
      setDetail(res.data.invoice);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const issue = async () => {
    if (!detail?.invoice_id) return;
    setLoading(true);
    try {
      const res = await api.post(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/issue`
      );
      setDetail(res.data.invoice);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const voidInvoice = async () => {
    if (!detail?.invoice_id) return;
    setLoading(true);
    try {
      const res = await api.post(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/void`
      );
      setDetail(res.data.invoice);
      setVoidOpen(false);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const createCreditNote = async () => {
    if (!detail?.invoice_id || !creditMode) return;
    const refundable = refundableOf(detail);
    if (creditMode === "amount") {
      const issue = amountIssue(
        creditAmount,
        refundable,
        detail?.currency,
        "the amount to refund"
      );
      if (issue) {
        setError(issue);
        return;
      }
    }
    if (creditMode === "lines" && !creditLineIds.length) {
      setError("Select at least one line to refund.");
      return;
    }
    if (!creditReason.trim()) {
      setError("Enter a reason for the credit note.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await api.post(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/credit-note`,
        {
          mode: creditMode,
          amount:
            creditMode === "amount" ? amountNumber(creditAmount) : undefined,
          line_ids: creditMode === "lines" ? creditLineIds : undefined,
          reason: creditReason.trim(),
        }
      );
      setCreditOpen(false);
      await loadDetail(detail.invoice_id);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const openCreditDialog = () => {
    setCreditMode(null);
    setCreditAmount("");
    setCreditLineIds([]);
    setCreditReason("");
    setError("");
    setCreditOpen(true);
  };

  const creditPreview = () => {
    if (creditMode === "full") return refundableOf(detail);
    if (creditMode === "amount") return amountNumber(creditAmount) || 0;
    if (creditMode === "lines") {
      return (detail?.lines || [])
        .filter((line) => creditLineIds.includes(line.invoice_line_id))
        .reduce(
          (sum, line) =>
            sum + Number(line.amount || 0) + Number(line.tax || 0),
          0
        );
    }
    return 0;
  };

  const balanceDue = balanceDueOf(detail);
  const refundable = refundableOf(detail);
  const showLineCredits = !detail?.has_amount_credit;
  const creditAmountOk =
    creditMode === "full"
      ? refundable > 0
      : creditMode === "amount"
        ? !amountIssue(creditAmount, refundable, detail?.currency)
        : creditMode === "lines"
          ? showLineCredits &&
            creditLineIds.length > 0 &&
            creditPreview() <= refundable + 0.009
          : false;
  const creditReady = creditAmountOk && Boolean(creditReason.trim());

  const toggleCreditLine = (lineId) => {
    setCreditLineIds((prev) =>
      prev.includes(lineId)
        ? prev.filter((id) => id !== lineId)
        : [...prev, lineId]
    );
  };

  const openPaymentDialog = () => {
    setPayAmount(balanceDueOf(detail) ? String(balanceDueOf(detail)) : "");
    setPayDate(todayIso());
    setPayMethod("");
    setPayRef("");
    setError("");
    setPayOpen(true);
  };

  const paymentReady =
    !amountIssue(payAmount, balanceDue, detail?.currency) && Boolean(payDate);

  const savePayment = async () => {
    if (!detail?.invoice_id) return;
    const issue = amountIssue(
      payAmount,
      balanceDue,
      detail?.currency,
      "the amount received"
    );
    if (issue) {
      setError(issue);
      return;
    }
    setError("");
    setLoading(true);
    try {
      await api.post(`/billing/invoices/${encodedPage}/${detail.invoice_id}/payments`, {
        amount: amountNumber(payAmount),
        received_on: payDate,
        method: payMethod.trim() || undefined,
        reference: payRef.trim() || undefined,
      });
      setPayOpen(false);
      await loadDetail(detail.invoice_id);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const confirmRemovePayment = async () => {
    if (!detail?.invoice_id || !removePayment) return;
    setLoading(true);
    try {
      const res = await api.delete(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/payments/${removePayment.payment_id}`
      );
      setDetail(res.data.invoice);
      setRemovePayment(null);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
      setRemovePayment(null);
    } finally {
      setLoading(false);
    }
  };

  const removeLine = async (lineId) => {
    if (!detail?.invoice_id) return;
    setLoading(true);
    try {
      const res = await api.delete(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/lines/${lineId}`
      );
      setDetail(res.data.invoice);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  const saveEditLine = async () => {
    if (!detail?.invoice_id || !editLine) return;
    setLoading(true);
    try {
      const res = await api.put(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/lines/${editLine.invoice_line_id}`,
        {
          qty: Number(editQty) || 1,
          unit_rate: Number(editRate) || 0,
        }
      );
      setDetail(res.data.invoice);
      setEditLine(null);
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  const addFromTariff = async () => {
    if (!detail?.invoice_id || !pickedLineId) return;
    setLoading(true);
    try {
      const res = await api.post(
        `/billing/invoices/${encodedPage}/${detail.invoice_id}/lines`,
        { tariff_line_id: pickedLineId, qty: pickedQty }
      );
      setDetail(res.data.invoice);
      setAddOpen(false);
      setPickedLineId(null);
      setPickedQty(1);
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setLoading(false);
    }
  };

  if (loading && !queue.length && !detail && !invoices.length) {
    return (
      <div className="loderDiv">
        <GifLoder />
      </div>
    );
  }

  if (invoiceIdParam && detail) {
    const tariffOptions = tariffLines.map((line) => ({
      label: `${line.line_type}: ${line.description || "Service"} â ${money(
        line.rate,
        detail.currency
      )}`,
      value: line.tariff_line_id,
    }));

    const unpricedAdhoc = (detail.lines || []).filter(lineNeedsPrice);

    return (
      <>
        <EmployeePageHeader
          title={detail.invoice_no}
          backTo={EMPLOYEE_ROUTES.billing}
          backLabel="Billing"
          items={[{ label: detail.invoice_no }]}
          extra={
            <>
              <Badge
                bg={statusBadge(detail.status)}
                className={`align-self-center${
                  detail.status === "Voided" ? " text-white" : ""
                }`}
              >
                {detail.status}
              </Badge>
              {isDraft ? (
                <Button
                  label="Approve for review"
                  onClick={approve}
                  disabled={unpricedAdhoc.length > 0}
                />
              ) : null}
              {isUnderReview ? (
                <>
                  <Button
                    label="Return to draft"
                    className="p-button-outlined"
                    onClick={returnToDraft}
                  />
                  <Button label="Issue invoice" onClick={issue} />
                </>
              ) : null}
              {isIssued ? (
                <>
                  {balanceDue > 0 ? (
                    <Button label="Record payment" onClick={openPaymentDialog} />
                  ) : null}
                  {refundable > 0 ? (
                    <Button
                      label="Credit note (refund)"
                      className="p-button-outlined p-button-warning"
                      onClick={openCreditDialog}
                    />
                  ) : null}
                  {!(Number(detail.received_total) > 0) &&
                  !(detail.credit_notes || []).length ? (
                    <Button
                      label="Void"
                      severity="danger"
                      onClick={() => setVoidOpen(true)}
                    />
                  ) : null}
                </>
              ) : null}
              {detail.status !== "Credit note" ? (
                <Button
                  label="Download PDF"
                  icon="pi pi-file-pdf"
                  className="p-button-outlined"
                  onClick={async () => {
                    try {
                      const res = await api.get(
                        `/billing/invoices/${encodedPage}/${detail.invoice_id}`
                      );
                      downloadInvoicePdf(res.data?.invoice || detail);
                    } catch {
                      downloadInvoicePdf(detail);
                    }
                  }}
                />
              ) : null}
            </>
          }
        />
        <EmployeeRelatedLinks links={relatedLinks} />

        {error ? <div className="alert alert-danger">{error}</div> : null}

        <Card className="mb-3 border-0 shadow-sm">
          <Card.Body>
            <Row className="g-3 small">
              <Col sm={6} md={4}>
                <div className="text-muted">Client</div>
                <div className="fw-semibold">
                  {detail.client?.name || detail.bill_to?.name || "â"}
                </div>
              </Col>
              <Col sm={6} md={4}>
                <div className="text-muted">Airport</div>
                <div className="fw-semibold">
                  {detail.airport?.iata || detail.bill_from?.iata || "â"}
                </div>
              </Col>
              <Col sm={6} md={4}>
                <div className="text-muted">Total</div>
                <div className="fw-semibold">
                  {money(detail.grand_total, detail.currency)}
                </div>
              </Col>
              {isIssued ? (
                <>
                  <Col sm={6} md={4}>
                    <div className="text-muted">Payment status</div>
                    <div className="fw-semibold">
                      {detail.payment_status || "Unpaid"}
                    </div>
                  </Col>
                  <Col sm={6} md={4}>
                    <div className="text-muted">Received</div>
                    <div className="fw-semibold">
                      {money(detail.received_total || 0, detail.currency)}
                    </div>
                  </Col>
                  <Col sm={6} md={4}>
                    <div className="text-muted">Balance due</div>
                    <div className="fw-semibold">
                      {money(balanceDue, detail.currency)}
                    </div>
                  </Col>
                  {(detail.credit_notes || []).length ? (
                    <>
                      <Col sm={6} md={4}>
                        <div className="text-muted">Refunded (credit notes)</div>
                        <div className="fw-semibold">
                          {money(detail.credited_total || 0, detail.currency)}
                        </div>
                      </Col>
                      <Col sm={6} md={4}>
                        <div className="text-muted">Net received</div>
                        <div className="fw-semibold">
                          {money(detail.net_received || 0, detail.currency)}
                        </div>
                      </Col>
                    </>
                  ) : null}
                </>
              ) : null}
            </Row>
          </Card.Body>
        </Card>

        <div className="pricing-section-card">
          <div className="pricing-section-card__head">
            <h6>
              {isDraft ? "Draft lines" : "Invoice lines"} (
              {detail.lines?.length || 0})
            </h6>
            {isDraft ? (
              <Button
                label="Add from tariff"
                icon="pi pi-plus"
                className="p-button-sm"
                onClick={() => {
                  setPickedLineId(null);
                  setPickedQty(1);
                  setAddOpen(true);
                }}
              />
            ) : null}
          </div>
          <div className="pricing-section-card__body">
            {isDraft && unpricedAdhoc.length ? (
              <div className="alert alert-warning py-2 px-3 mb-3">
                Ad-hoc FHR services have no rate yet. Edit each line and set the
                unit rate before approving.
              </div>
            ) : null}
            <div className="table-responsive">
              <Table striped hover className="align-middle mb-0 pricing-data-table">
                <thead>
                  <tr>
                    <th className="col-num">FHR</th>
                    <th>Description</th>
                    <th className="col-code">Type</th>
                    <th className="col-money text-end">Qty</th>
                    <th className="col-money text-end">Rate</th>
                    <th className="col-money text-end">Amount</th>
                    {isDraft ? <th className="col-actions" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {(detail.lines || []).map((line) => (
                    <tr key={line.invoice_line_id}>
                      <td className="col-num">
                        {line.fhr_id ? `#${line.fhr_id}` : "â"}
                      </td>
                      <td>{line.description}</td>
                      <td className="col-code">{line.line_type}</td>
                      <td className="col-money text-end">{line.qty}</td>
                      <td className="col-money text-end">
                        {lineNeedsPrice(line)
                          ? "â"
                          : money(line.unit_rate, detail.currency)}
                      </td>
                      <td className="col-money text-end">
                        {lineNeedsPrice(line)
                          ? "Set rate"
                          : money(line.amount, detail.currency)}
                      </td>
                      {isDraft ? (
                        <td className="col-actions text-end">
                          <Button
                            icon="pi pi-pencil"
                            className="p-button-text p-button-sm"
                            onClick={() => {
                              setEditLine(line);
                              setEditQty(Number(line.qty) || 1);
                              setEditRate(Number(line.unit_rate) || 0);
                            }}
                            aria-label="Edit line"
                          />
                          <Button
                            icon="pi pi-trash"
                            className="p-button-text p-button-danger p-button-sm"
                            onClick={() => removeLine(line.invoice_line_id)}
                            aria-label="Remove line"
                          />
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  {!(detail.lines || []).length && (
                    <tr>
                      <td
                        colSpan={isDraft ? 7 : 6}
                        className="text-center text-muted py-4"
                      >
                        No lines on this invoice.
                      </td>
                    </tr>
                  )}
                </tbody>
              </Table>
            </div>
          </div>
        </div>

        {isIssued ? (
          <div className="pricing-section-card">
            <div className="pricing-section-card__head">
              <h6>Payments received ({(detail.payments || []).length})</h6>
            </div>
            <div className="pricing-section-card__body">
              <div className="table-responsive">
                <Table striped hover className="align-middle mb-0 pricing-data-table">
                  <thead>
                    <tr>
                      <th>Received on</th>
                      <th>Method / reference</th>
                      <th className="col-money text-end">Amount</th>
                      <th className="col-actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {(detail.payments || []).map((payment) => (
                      <tr key={payment.payment_id}>
                        <td>{receivedDate(payment.received_on)}</td>
                        <td>
                          {[payment.method, payment.reference]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                        <td className="col-money text-end">
                          {money(payment.amount, detail.currency)}
                        </td>
                        <td className="col-actions text-end">
                          <Button
                            icon="pi pi-trash"
                            className="p-button-text p-button-danger p-button-sm"
                            onClick={() => setRemovePayment(payment)}
                            aria-label="Remove payment"
                          />
                        </td>
                      </tr>
                    ))}
                    {!(detail.payments || []).length ? (
                      <tr>
                        <td colSpan={4} className="text-center text-muted py-4">
                          No payments recorded against this invoice.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </Table>
              </div>
            </div>
          </div>
        ) : null}

        {isIssued ? (
          <div className="pricing-section-card">
            <div className="pricing-section-card__head">
              <h6>Credit notes / refunds ({(detail.credit_notes || []).length})</h6>
            </div>
            <div className="pricing-section-card__body">
              <div className="table-responsive">
                <Table striped hover className="align-middle mb-0 pricing-data-table">
                  <thead>
                    <tr>
                      <th>No.</th>
                      <th>Issued on</th>
                      <th>Reason</th>
                      <th className="col-money text-end">Refund</th>
                      <th className="col-actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {(detail.credit_notes || []).map((note) => (
                      <tr key={note.invoice_id}>
                        <td className="col-code">{note.invoice_no}</td>
                        <td>{receivedDate(note.issued_at)}</td>
                        <td>{note.credit_reason || "—"}</td>
                        <td className="col-money text-end">
                          {money(
                            Math.abs(Number(note.grand_total || 0)),
                            detail.currency
                          )}
                        </td>
                        <td className="col-actions text-end">
                          <Button
                            label="PDF"
                            icon="pi pi-file-pdf"
                            className="p-button-sm p-button-outlined"
                            onClick={() => downloadCreditNotePdf(detail, note)}
                          />
                        </td>
                      </tr>
                    ))}
                    {!(detail.credit_notes || []).length ? (
                      <tr>
                        <td colSpan={5} className="text-center text-muted py-4">
                          No credit notes issued against this invoice.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </Table>
              </div>
            </div>
          </div>
        ) : null}

        <Dialog
          header="Record payment"
          visible={payOpen}
          style={{ width: "32rem" }}
          modal
          closable={!loading}
          onHide={() => {
            if (!loading) setPayOpen(false);
          }}
          footer={
            <div className="d-flex justify-content-end gap-2">
              <Button
                label="Cancel"
                className="p-button-text"
                disabled={loading}
                onClick={() => setPayOpen(false)}
              />
              <Button
                label="Record payment"
                loading={loading}
                disabled={!paymentReady}
                onClick={savePayment}
              />
            </div>
          }
        >
          <p className="mb-3">
            Money received from the client for <strong>{detail.invoice_no}</strong>.
            Balance due is {money(balanceDue, detail.currency)}.
          </p>
          <Form.Group className="mb-3">
            <Form.Label>Amount received</Form.Label>
            <Form.Control
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={payAmount}
              isInvalid={Boolean(
                payAmount && amountIssue(payAmount, balanceDue, detail.currency)
              )}
              onChange={(e) => {
                const next = e.target.value.replace(/,/g, "");
                if (next === "" || AMOUNT_RE.test(next)) {
                  setPayAmount(next);
                  setError("");
                }
              }}
            />
            <Form.Control.Feedback type="invalid">
              {amountIssue(payAmount, balanceDue, detail.currency)}
            </Form.Control.Feedback>
          </Form.Group>
          <Form.Group className="mb-3">
            <Form.Label>Received on</Form.Label>
            <Form.Control
              type="date"
              value={payDate}
              max={todayIso()}
              onChange={(e) => setPayDate(e.target.value)}
            />
          </Form.Group>
          <Row className="g-2">
            <Col sm={5}>
              <Form.Label>Method (optional)</Form.Label>
              <Form.Control
                type="text"
                placeholder="e.g. NEFT"
                maxLength={32}
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
              />
            </Col>
            <Col sm={7}>
              <Form.Label>Reference (optional)</Form.Label>
              <Form.Control
                type="text"
                placeholder="UTR / cheque no."
                maxLength={128}
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
              />
            </Col>
          </Row>
          {error ? <div className="alert alert-danger mt-3 mb-0 py-2">{error}</div> : null}
        </Dialog>

        <Dialog
          header="Remove payment"
          visible={Boolean(removePayment)}
          style={{ width: "28rem" }}
          modal
          closable={!loading}
          onHide={() => {
            if (!loading) setRemovePayment(null);
          }}
          footer={
            <div className="d-flex justify-content-end gap-2">
              <Button
                label="Cancel"
                className="p-button-text"
                disabled={loading}
                onClick={() => setRemovePayment(null)}
              />
              <Button
                label="Remove"
                severity="danger"
                loading={loading}
                onClick={confirmRemovePayment}
              />
            </div>
          }
        >
          <p className="mb-0">
            Remove the payment of{" "}
            <strong>{money(removePayment?.amount, detail.currency)}</strong>{" "}
            received on {receivedDate(removePayment?.received_on)}? Use this only
            to fix a mistake.
          </p>
        </Dialog>

        <Dialog
          header="Credit note (refund)"
          visible={creditOpen}
          style={{ width: "36rem" }}
          className="credit-note-dialog"
          modal
          closable={!loading}
          onHide={() => {
            if (!loading) setCreditOpen(false);
          }}
          footer={
            <div className="d-flex justify-content-end gap-2">
              <Button
                label="Cancel"
                className="p-button-text"
                disabled={loading}
                onClick={() => setCreditOpen(false)}
              />
              <Button
                label="Issue credit note"
                severity="warning"
                loading={loading}
                disabled={!creditReady}
                onClick={createCreditNote}
              />
            </div>
          }
        >
          <p className="mb-2">
            Refund money the client already paid on{" "}
            <strong>{detail.invoice_no}</strong>. The invoice stays as issued; the
            credit note is a separate document with its own PDF.
          </p>
          <p className="mb-3 small text-muted">
            Received {money(detail.received_total || 0, detail.currency)}
            {Number(detail.credited_total) > 0
              ? `, already refunded ${money(detail.credited_total, detail.currency)}`
              : ""}
            . You can refund up to {money(refundable, detail.currency)}.
          </p>
          <Form.Check
            type="radio"
            name="credit-mode"
            id="credit-mode-full"
            className="mb-2"
            label={`Full refund · ${money(refundable, detail.currency)}`}
            checked={creditMode === "full"}
            onChange={() => setCreditMode("full")}
          />
          <Form.Check
            type="radio"
            name="credit-mode"
            id="credit-mode-amount"
            className={showLineCredits ? "mb-2" : "mb-3"}
            label="Partial refund · enter the amount"
            checked={creditMode === "amount"}
            onChange={() => setCreditMode("amount")}
          />
          {showLineCredits ? (
            <Form.Check
              type="radio"
              name="credit-mode"
              id="credit-mode-lines"
              className="mb-3"
              label="Specific line items · refund only these services"
              checked={creditMode === "lines"}
              onChange={() => setCreditMode("lines")}
            />
          ) : null}

          {creditMode === "amount" ? (
            <Form.Group className="mb-3">
              <Form.Label>Refund amount</Form.Label>
              <Form.Control
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="e.g. 10000 or 1500.50"
                value={creditAmount}
                isInvalid={Boolean(
                  creditAmount &&
                    amountIssue(creditAmount, refundable, detail.currency)
                )}
                onChange={(e) => {
                  const next = e.target.value.replace(/,/g, "");
                  if (next === "" || AMOUNT_RE.test(next)) {
                    setCreditAmount(next);
                    setError("");
                  }
                }}
              />
              <Form.Control.Feedback type="invalid">
                {amountIssue(creditAmount, refundable, detail.currency)}
              </Form.Control.Feedback>
            </Form.Group>
          ) : null}

          {showLineCredits && creditMode === "lines" ? (
            <>
              <div className="d-flex gap-2 mb-2">
                <Button
                  label="Select all"
                  className="p-button-text p-button-sm"
                  onClick={() =>
                    setCreditLineIds(
                      (detail.lines || []).map((line) => line.invoice_line_id)
                    )
                  }
                />
                <Button
                  label="Clear"
                  className="p-button-text p-button-sm"
                  onClick={() => setCreditLineIds([])}
                />
              </div>
              <div className="credit-note-lines border rounded p-2 mb-2">
                {(detail.lines || []).map((line) => (
                  <Form.Check
                    key={line.invoice_line_id}
                    type="checkbox"
                    className="mb-2"
                    id={`credit-line-${line.invoice_line_id}`}
                    checked={creditLineIds.includes(line.invoice_line_id)}
                    onChange={() => toggleCreditLine(line.invoice_line_id)}
                    label={`${line.description || "Line"} · ${money(
                      line.amount,
                      detail.currency
                    )}`}
                  />
                ))}
                {!detail.lines?.length ? (
                  <p className="text-muted small mb-0">
                    No lines on this invoice.
                  </p>
                ) : null}
              </div>
              {creditPreview() > refundable + 0.009 ? (
                <p className="text-danger small mb-2">
                  The selected lines come to more than the{" "}
                  {money(refundable, detail.currency)} that can be refunded.
                </p>
              ) : null}
            </>
          ) : null}

          <Form.Group className="mb-3">
            <Form.Label>Reason</Form.Label>
            <Form.Control
              as="textarea"
              rows={2}
              maxLength={512}
              placeholder="e.g. Service cancelled, overcharged, duplicate payment"
              value={creditReason}
              onChange={(e) => {
                setCreditReason(e.target.value);
                setError("");
              }}
            />
          </Form.Group>

          {creditMode ? (
            <p className="mb-2 fw-semibold">
              Refund {money(creditPreview(), detail.currency)}
            </p>
          ) : null}
          {error ? <div className="alert alert-danger mb-0 py-2">{error}</div> : null}
        </Dialog>

        <Dialog
          header="Void invoice"
          visible={voidOpen}
          style={{ width: "28rem" }}
          modal
          closable={!loading}
          onHide={() => {
            if (!loading) setVoidOpen(false);
          }}
          footer={
            <div className="d-flex justify-content-end gap-2">
              <Button
                label="Cancel"
                className="p-button-text"
                disabled={loading}
                onClick={() => setVoidOpen(false)}
              />
              <Button
                label="Void invoice"
                severity="danger"
                loading={loading}
                onClick={voidInvoice}
              />
            </div>
          }
        >
          <p className="mb-2">
            Void <strong>{detail.invoice_no}</strong>? Linked FHRs become
            available for a replacement draft invoice.
          </p>
          <p className="mb-0 text-muted small">
            Once a payment is recorded, use a credit note to refund the client
            instead of voiding.
          </p>
        </Dialog>

        <Dialog
          header="Add line from tariff"
          visible={addOpen}
          style={{ width: "36rem" }}
          modal
          onHide={() => setAddOpen(false)}
          footer={
            <div className="d-flex justify-content-end gap-2">
              <Button
                label="Cancel"
                className="p-button-text"
                onClick={() => setAddOpen(false)}
              />
              <Button
                label="Add"
                disabled={!pickedLineId || loading}
                loading={loading}
                onClick={addFromTariff}
              />
            </div>
          }
        >
          <div className="mb-3">
            <label className="form-label">Tariff line</label>
            {tariffOptions.length ? (
              <Dropdown
                value={pickedLineId}
                options={tariffOptions}
                onChange={(e) => setPickedLineId(e.value)}
                optionLabel="label"
                optionValue="value"
                placeholder="Select priced service"
                className="w-100 billing-tariff-dropdown"
                filter
                filterBy="label"
                showClear
                appendTo={typeof document !== "undefined" ? document.body : null}
                panelClassName="billing-tariff-dropdown-panel"
              />
            ) : (
              <div className="alert alert-warning mb-0 py-2 small">
                No Active tariff lines available for this invoice airport. Refresh
                walk-up / complete an SGHA tariff, then reopen this dialog.
              </div>
            )}
          </div>
          <div className="mb-0">
            <label className="form-label">Qty</label>
            <InputNumber
              value={pickedQty}
              onValueChange={(e) => setPickedQty(e.value || 1)}
              min={0.01}
              maxFractionDigits={2}
              className="w-100"
              inputClassName="w-100"
            />
          </div>
        </Dialog>

        <Dialog
          header="Edit line"
          visible={Boolean(editLine)}
          style={{ width: "28rem" }}
          modal
          onHide={() => setEditLine(null)}
          footer={
            <div className="d-flex justify-content-end gap-2">
              <Button
                label="Cancel"
                className="p-button-text"
                onClick={() => setEditLine(null)}
              />
              <Button
                label="Save"
                loading={loading}
                onClick={saveEditLine}
              />
            </div>
          }
        >
          <div className="mb-2 small text-muted">{editLine?.description}</div>
          <div className="mb-3">
            <label className="form-label">Qty</label>
            <InputNumber
              value={editQty}
              onValueChange={(e) => setEditQty(e.value || 1)}
              min={0.01}
              maxFractionDigits={2}
              className="w-100"
              inputClassName="w-100"
            />
          </div>
          <div className="mb-0">
            <label className="form-label">Unit rate</label>
            <InputNumber
              value={editRate}
              onValueChange={(e) => setEditRate(e.value ?? 0)}
              min={0}
              maxFractionDigits={2}
              className="w-100"
              inputClassName="w-100"
              mode="decimal"
              useGrouping={false}
            />
            {lineNeedsPrice(editLine) ? (
              <div className="text-muted small mt-1">
                This ad-hoc service was unpriced on the FHR. Enter the rate
                here.
              </div>
            ) : null}
          </div>
        </Dialog>
      </>
    );
  }

  return (
    <>
      <EmployeePageHeader
        title="Billing"
        items={[{ label: "Billing" }]}
        backLabel="Home"
      />
      <EmployeeRelatedLinks links={relatedLinks} />

      {error ? <div className="alert alert-danger">{error}</div> : null}

      <div className="pricing-section-card">
        <div className="pricing-section-card__head">
          <h6>Ready to invoice</h6>
          <Button
            label={`Create draft (${selectedIds.length})`}
            icon="pi pi-file"
            className="p-button-sm"
            disabled={!selectedIds.length || loading}
            onClick={createInvoice}
          />
        </div>
        <div className="pricing-section-card__body">
          <div className="table-responsive">
            <Table striped hover className="align-middle mb-0 pricing-data-table">
              <thead>
                <tr>
                  <th className="col-check" />
                  <th className="col-num">FHR</th>
                  <th>Client</th>
                  <th className="col-code">Airport</th>
                  <th>Aircraft</th>
                  <th className="col-code">Date</th>
                  <th className="col-money text-end">Amount</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((row) => (
                  <tr key={row.fhr_id}>
                    <td className="col-check">
                      <Form.Check
                        checked={Boolean(selected[row.fhr_id])}
                        onChange={() => toggle(row.fhr_id)}
                        aria-label={`Select FHR ${row.fhr_id}`}
                      />
                    </td>
                    <td className="col-num">#{row.fhr_id}</td>
                    <td>{row.client?.name || row.client_id}</td>
                    <td className="col-code">{row.airport?.iata || "â"}</td>
                    <td>{row.aircraft?.type_name || "â"}</td>
                    <td className="col-code">{row.rating_date || "â"}</td>
                    <td className="col-money text-end">
                      {money(row.total, row.currency)}
                    </td>
                  </tr>
                ))}
                {!queue.length && (
                  <tr>
                    <td colSpan={7} className="text-center text-muted py-4">
                      No rated FHRs waiting for invoice.
                    </td>
                  </tr>
                )}
              </tbody>
            </Table>
          </div>
        </div>
      </div>

      <div className="pricing-section-card">
        <div className="pricing-section-card__head">
          <div className="billing-list-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={listTab === "invoices"}
              className={listTab === "invoices" ? "is-active" : undefined}
              onClick={() => setListTab("invoices")}
            >
              Invoices
              <span className="billing-list-tabs__count">{invoiceRows.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={listTab === "credits"}
              className={listTab === "credits" ? "is-active" : undefined}
              onClick={() => setListTab("credits")}
            >
              Credit notes
              <span className="billing-list-tabs__count">{creditNotes.length}</span>
            </button>
          </div>
        </div>
        <div className="pricing-section-card__body">
          <div className="table-responsive">
            <Table
              striped
              hover
              className={`align-middle mb-0 pricing-data-table pricing-data-table--invoices${
                listTab === "credits" ? " pricing-data-table--credits" : ""
              }`}
            >
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Client</th>
                  {listTab === "credits" ? (
                    <th>Invoice</th>
                  ) : (
                    <th className="col-status">Status</th>
                  )}
                  <th className="col-money text-end">Total</th>
                  <th className="col-actions" />
                </tr>
              </thead>
              <tbody>
                {visibleDocs.map((row) => (
                  <tr key={row.invoice_id}>
                    <td className="col-code">{row.invoice_no}</td>
                    <td>{row.client?.name || row.bill_to?.name || "â"}</td>
                    {listTab === "credits" ? (
                      <td className="col-code">
                        {invoiceNoById.get(Number(row.credits_invoice_id)) || "â"}
                      </td>
                    ) : (
                      <td className="col-status">
                        <Badge
                          bg={statusBadge(row.status)}
                          className={
                            row.status === "Voided" ? "text-white" : undefined
                          }
                        >
                          {row.status}
                        </Badge>
                      </td>
                    )}
                    <td className="col-money text-end">
                      {money(row.grand_total, row.currency)}
                    </td>
                    <td className="col-actions text-end">
                      <Button
                        label="View"
                        className="p-button-sm p-button-outlined"
                        onClick={() =>
                          navigate(
                            `${EMPLOYEE_ROUTES.billing}/${
                              listTab === "credits" && row.credits_invoice_id
                                ? row.credits_invoice_id
                                : row.invoice_id
                            }`
                          )
                        }
                      />
                    </td>
                  </tr>
                ))}
                {!visibleDocs.length && (
                  <tr>
                    <td colSpan={5} className="text-center text-muted py-4">
                      {listTab === "credits"
                        ? "No credit notes yet."
                        : "No invoices yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </Table>
          </div>
        </div>
      </div>
    </>
  );
};

export default Billing;

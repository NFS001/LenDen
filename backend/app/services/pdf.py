from decimal import Decimal
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def money(value) -> str:
    return f"BDT {value:,.2f}"


def _render(story, title) -> bytes:
    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title=title,
        author="LenDen",
    )
    document.build(story)
    return buffer.getvalue()


def _heading(text, styles):
    return Paragraph(escape(text), styles["Heading2"])


def _lines(rows, styles, size=8):
    return [Paragraph(escape(str(value)), styles["BodyText"]) for value in rows]


def render_invoice_pdf(invoice, items, adjustments, verified_payments) -> bytes:
    styles = getSampleStyleSheet()
    small = ParagraphStyle("Small", parent=styles["BodyText"], fontSize=8, leading=10)
    story = [
        Paragraph("LenDen — Tax Invoice", styles["Title"]),
        Paragraph(escape(invoice.invoice_number), styles["Heading2"]),
        Paragraph(
            escape(
                f"Status: {invoice.status.upper()}   Issued: {invoice.issued_at:%d %b %Y}   "
                f"Due: {invoice.due_date.isoformat() if invoice.due_date else '—'}   "
                f"Currency: {invoice.currency}"
            ),
            small,
        ),
        Spacer(1, 6 * mm),
    ]

    parties = Table(
        [
            ["Supplier", "Retailer"],
            [
                f"{invoice.supplier_name}\n{invoice.supplier_address or '—'}\n"
                f"TIN: {invoice.supplier_tin or '—'}",
                f"{invoice.retailer_name}\n{invoice.retailer_address or '—'}\n"
                f"Area: {invoice.retailer_area or 'Unknown'}",
            ],
        ],
        colWidths=[85 * mm, 85 * mm],
    )
    parties.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
            ]
        )
    )
    story += [parties, Spacer(1, 5 * mm), _heading("Invoice lines", styles)]

    rows = [["Product", "Pack", "Units", "List", "Unit", "Gross", "Discount", "Total"]]
    for item in items:
        rows.append(
            [
                item.product_name + (" (replacement)" if item.is_replacement else ""),
                f"{item.pack_label} / {item.pack_size}",
                str(item.received_units),
                str(item.list_pack_price),
                str(item.unit_pack_price),
                str(item.gross_amount),
                str(item.discount_amount),
                str(item.line_total),
            ]
        )
    if len(rows) == 1:
        rows.append(["No receipted lines", "", "", "", "", "", "", ""])
    table = Table(rows, colWidths=[52 * mm, 24 * mm, 12 * mm, 18 * mm, 18 * mm, 19 * mm, 19 * mm, 19 * mm], repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 7),
                ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
                ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story += [table, Spacer(1, 4 * mm)]

    totals = Table(
        [
            ["Gross amount", money(invoice.gross_amount)],
            ["Offer discount", money(invoice.discount_amount)],
            ["Subtotal", money(invoice.subtotal_amount)],
            ["Return adjustments", money(invoice.adjustment_total)],
            ["Receipt quantity corrections", money(invoice.net_total + invoice.adjustment_total - invoice.subtotal_amount)],
            ["Net total", money(invoice.net_total)],
            ["Verified paid", money(invoice.paid_amount)],
            [
                "Balance due",
                money(max(invoice.net_total - invoice.paid_amount, Decimal("0.00"))),
            ],
        ],
        colWidths=[60 * mm, 40 * mm],
        hAlign="RIGHT",
    )
    totals.setStyle(
        TableStyle(
            [
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
                ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                ("FONTNAME", (0, 4), (-1, 6), "Helvetica-Bold"),
            ]
        )
    )
    story += [totals, Spacer(1, 5 * mm)]

    if adjustments:
        story += [_heading("Return adjustments", styles)]
        adjustment_rows = [["Return case", "Type", "Settlement reference", "Amount"]]
        for row in adjustments:
            adjustment_rows.append(
                [f"#{row.return_case_id}", row.adjustment_type, row.return_settlement_reference or "—", money(row.amount)]
            )
        table = Table(adjustment_rows, colWidths=[30 * mm, 30 * mm, 80 * mm, 30 * mm], repeatRows=1)
        table.setStyle(
            TableStyle(
                [
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 7),
                    ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
                ]
            )
        )
        story += [table, Spacer(1, 4 * mm)]

    story += [_heading("Payment reconciliation", styles)]
    if verified_payments:
        payment_rows = [["Reference", "Provider", "Phase", "Amount", "Receipt", "Confirmed"]]
        for payment in verified_payments:
            payment_rows.append(
                [
                    payment.payment_reference,
                    payment.provider,
                    payment.payment_phase,
                    money(payment.amount),
                    payment.receipt_number or "—",
                    payment.confirmed_at.strftime("%d %b %Y") if payment.confirmed_at else "—",
                ]
            )
        table = Table(payment_rows, colWidths=[45 * mm, 28 * mm, 22 * mm, 30 * mm, 25 * mm, 20 * mm], repeatRows=1)
        table.setStyle(
            TableStyle(
                [
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 7),
                    ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
                ]
            )
        )
        story += [table]
    else:
        story += [Paragraph("No verified live payment has been reconciled with this invoice.", small)]

    story += [
        Spacer(1, 5 * mm),
        Paragraph(
            "TEST payment confirmations are never counted as paid. Only verified live payments "
            "reduce the balance due.",
            small,
        ),
    ]
    return _render(story, invoice.invoice_number)


def render_receipt_pdf(invoice, payment, cumulative_paid, instalment_index, total_instalments) -> bytes:
    styles = getSampleStyleSheet()
    small = ParagraphStyle("Small", parent=styles["BodyStyle"] if "BodyStyle" in styles else styles["BodyText"], fontSize=9, leading=12)
    remaining = max(invoice.net_total - cumulative_paid, Decimal("0.00"))
    story = [
        Paragraph("LenDen — Instalment Receipt", styles["Title"]),
        Paragraph(escape(payment.receipt_number), styles["Heading2"]),
        Spacer(1, 4 * mm),
        Paragraph(
            "<br/>".join(
                [
                    escape(f"Invoice: {invoice.invoice_number} (supplier order #{invoice.supplier_order_id})"),
                    escape(f"Supplier: {invoice.supplier_name}"),
                    escape(f"Retailer: {invoice.retailer_name}"),
                ]
            ),
            small,
        ),
        Spacer(1, 4 * mm),
    ]
    rows = [
        ["Payment reference", payment.payment_reference],
        ["Provider", payment.provider],
        ["Payment phase", payment.payment_phase],
        ["Amount received", money(payment.amount)],
        ["Invoice net total", money(invoice.net_total)],
        ["Cumulative verified paid", money(cumulative_paid)],
        ["Remaining balance", money(remaining)],
        ["Instalment", f"{instalment_index} of {total_instalments}"],
        ["Confirmed at", payment.confirmed_at.strftime("%d %b %Y %H:%M") if payment.confirmed_at else "—"],
        ["Receipt issued at", payment.receipt_issued_at.strftime("%d %b %Y %H:%M") if payment.receipt_issued_at else "—"],
    ]
    table = Table(rows, colWidths=[70 * mm, 100 * mm])
    table.setStyle(
        TableStyle(
            [
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
                ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
                ("FONTNAME", (1, 3), (1, 6), "Helvetica-Bold"),
            ]
        )
    )
    story += [
        table,
        Spacer(1, 5 * mm),
        Paragraph(
            "This receipt confirms one verified live instalment. TEST confirmations never produce "
            "an official receipt.",
            small,
        ),
    ]
    return _render(story, payment.receipt_number)

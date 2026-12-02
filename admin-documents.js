(function setupAdminDocuments() {
    const apiBase = (window.RAYS_API_URL || "").replace(/\/$/, "");
    const token = function() { return sessionStorage.getItem("rays-admin-token") || ""; };
    const money = function(value) { return "KSh " + (Number(value) || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
    const escapeHtml = function(value) { return String(value ?? "").replace(/[&<>"']/g, function(char) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]; }); };
    const dateText = function(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
    const apiRequest = async function(path, options) {
        const response = await fetch(apiBase + path, {
            cache: "no-store",
            ...options,
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + token(), ...(options?.headers || {}) }
        });
        if (!response.ok) {
            const body = await response.json().catch(function() { return {}; });
            throw new Error(body.error || "The server could not complete this request.");
        }
        return response.status === 204 ? null : response.json();
    };
    const openPrintWindow = function() {
        const printWindow = window.open("", "_blank");
        if (!printWindow) showAdminMessage("Allow pop-ups for this site to print or save the document as PDF.", "error");
        return printWindow;
    };
    const printableHtml = function(kind, number, store, customer, provider, items, total, extra) {
        const rows = (Array.isArray(items) ? items : []).map(function(item) {
            const name = item.productName || item.name || "Product";
            const quantity = Number(item.quantity) || 0;
            const unit = Number(item.unitPrice ?? item.price) || 0;
            const line = Number(item.lineTotal) || quantity * unit;
            return `<tr><td>${escapeHtml(name)}</td><td>${quantity}</td><td>${money(unit)}</td><td>${money(line)}</td></tr>`;
        }).join("");
        const logoUrl = new URL("rays-enterprise-logo-new.jpg", window.location.href).href;
        const detail = extra || {};
        return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(kind)} ${escapeHtml(number)}</title><style>
            *{box-sizing:border-box}body{font:14px Arial,sans-serif;color:#172033;margin:0;padding:36px}main{max-width:820px;margin:auto}.brand{display:flex;align-items:center;gap:18px;border-bottom:2px solid #0f766e;padding-bottom:18px}.brand img{width:82px;height:82px;object-fit:contain}.brand h1{font-size:24px;margin:0 0 6px}.muted{color:#64748b;line-height:1.5}.title{display:flex;justify-content:space-between;align-items:flex-start;margin:28px 0 18px}.title h2{font-size:25px;margin:0}.facts{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:20px 0}.fact{padding:12px;background:#f8fafc;border-radius:8px}.fact strong{display:block;margin-bottom:6px}table{width:100%;border-collapse:collapse;margin-top:24px}th,td{padding:12px 8px;border-bottom:1px solid #dbe2ea;text-align:left}th{background:#f1f5f9}.total{text-align:right;font-size:20px;font-weight:bold;margin:22px 0}.note{white-space:pre-wrap;background:#f8fafc;padding:14px;border-radius:8px}.footer{margin-top:48px;border-top:1px solid #cbd5e1;padding-top:14px}.print{position:fixed;right:20px;top:16px;background:#0f766e;color:#fff;border:0;border-radius:8px;padding:12px 18px;font-weight:bold;cursor:pointer}@media print{body{padding:0}.print{display:none}main{max-width:none}.fact,.note{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
            </style></head><body><button class="print" onclick="window.print()">Download / Print PDF</button><main><header class="brand"><img src="${escapeHtml(logoUrl)}" alt=""><div><h1>${escapeHtml(store?.name || "Ray's Enterprise")}</h1><div class="muted">${escapeHtml(store?.address || "")}${store?.address && store?.phone ? " · " : ""}${escapeHtml(store?.phone || "")}${store?.email ? `<br>${escapeHtml(store.email)}` : ""}</div></div></header><div class="title"><div><h2>${escapeHtml(kind)}</h2><div class="muted">${escapeHtml(number)}</div></div><div class="muted">${escapeHtml(dateText(detail.date || detail.createdAt || detail.issuedAt || new Date().toISOString()))}</div></div><div class="facts"><div class="fact"><strong>Customer</strong>${escapeHtml(customer?.name || "Walk-in customer")}<br>${escapeHtml(customer?.phone || "")}${customer?.email ? `<br>${escapeHtml(customer.email)}` : ""}</div><div class="fact"><strong>${kind === "Receipt" ? provider ? "Served by" : "Sale" : "Prepared by"}</strong>${escapeHtml(provider || "")}${detail.reference ? `<br><span class="muted">${escapeHtml(detail.reference)}</span>` : ""}${detail.paymentMethod ? `<br>Payment: ${escapeHtml(detail.paymentMethod)}` : ""}${detail.paymentStatus ? `<br>Status: ${escapeHtml(detail.paymentStatus)}` : ""}</div></div><table><thead><tr><th>Product</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table><p class="total">Total: ${money(total)}</p>${detail.notes ? `<div class="note"><strong>Notes / terms</strong><br>${escapeHtml(detail.notes)}</div>` : ""}<footer class="footer muted">Thank you for choosing ${escapeHtml(store?.name || "Ray's Enterprise")}.</footer></main></body></html>`;
    };
    const writePrintWindow = function(printWindow, html) {
        if (!printWindow) return;
        printWindow.document.open();
        printWindow.document.write(html);
        printWindow.document.close();
    };
    const pdfSafeText = function(value) {
        return String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "?");
    };
    const pdfEscape = function(value) { return pdfSafeText(value).replace(/([\\()])/g, "\\$1"); };
    const pdfWrap = function(value, maxLength) {
        const words = pdfSafeText(value).split(/\s+/).filter(Boolean);
        const lines = [];
        let line = "";
        words.forEach(function(word) {
            while (word.length > maxLength) {
                if (line) { lines.push(line); line = ""; }
                lines.push(word.slice(0, maxLength));
                word = word.slice(maxLength);
            }
            if (line && (line + " " + word).length > maxLength) { lines.push(line); line = word; }
            else line = line ? line + " " + word : word;
        });
        if (line) lines.push(line);
        return lines.length ? lines : [""];
    };
    const buildPdfFile = function(doc) {
        const pages = [];
        let commands = [];
        let y = 0;
        const text = function(x, baseline, value, size, bold) {
            commands.push(`BT /${bold ? "F2" : "F1"} ${size || 10} Tf ${x} ${baseline} Td (${pdfEscape(value)}) Tj ET`);
        };
        const line = function(x1, y1, x2, y2) { commands.push(`0.72 w ${x1} ${y1} m ${x2} ${y2} l S`); };
        const startPage = function(first) {
            commands = [];
            pages.push(commands);
            y = 792;
            const store = doc.store || {};
            text(46, y, store.name || "Ray's Enterprise", 18, true);
            y -= 18;
            [store.address, store.phone && `Tel: ${store.phone}`, store.email && `Email: ${store.email}`].filter(Boolean).forEach(function(value) {
                pdfWrap(value, 88).forEach(function(part) { text(46, y, part, 9, false); y -= 12; });
            });
            y -= 4;
            line(46, y, 549, y);
            y -= 27;
            text(46, y, `${doc.kind} ${doc.number}${first ? "" : " (continued)"}`, 16, true);
            text(380, y, dateText(doc.date), 9, false);
            y -= 25;
            if (first) {
                const left = [doc.customer?.phone && `Phone: ${doc.customer.phone}`, doc.customer?.email && `Email: ${doc.customer.email}`].filter(Boolean);
                const right = [doc.provider && `${doc.kind === "Receipt" ? "Served by" : "Prepared by"}: ${doc.provider}`, doc.reference && `For: ${doc.reference}`, doc.paymentMethod && `Payment: ${doc.paymentMethod}`, doc.paymentStatus && `Status: ${doc.paymentStatus}`].filter(Boolean);
                text(46, y, `Customer: ${doc.customer?.name || "Walk-in customer"}`, 10, true);
                const top = y;
                left.forEach(function(value, index) { text(46, top - 15 - index * 14, value, 9, false); });
                right.forEach(function(value, index) { text(345, top - index * 14, pdfWrap(value, 40)[0], 9, false); });
                y = top - Math.max(left.length + 1, right.length) * 14 - 16;
            }
            text(46, y, "Product", 9, true);
            text(345, y, "Qty", 9, true);
            text(390, y, "Unit price", 9, true);
            text(482, y, "Amount", 9, true);
            y -= 8;
            line(46, y, 549, y);
            y -= 17;
        };
        const ensureSpace = function(height) {
            if (y - height < 60) startPage(false);
        };
        startPage(true);
        (Array.isArray(doc.items) ? doc.items : []).forEach(function(item) {
            const quantity = Number(item.quantity) || 0;
            const unit = Number(item.unitPrice ?? item.price) || 0;
            const amount = Number(item.lineTotal) || quantity * unit;
            const nameLines = pdfWrap(item.productName || item.name || "Product", 43);
            const rowHeight = nameLines.length * 14 + 8;
            ensureSpace(rowHeight);
            nameLines.forEach(function(part, index) { text(46, y - index * 13, part, 9, false); });
            text(345, y, String(quantity), 9, false);
            text(390, y, money(unit), 9, false);
            text(482, y, money(amount), 9, false);
            y -= rowHeight;
            line(46, y + 13, 549, y + 13);
        });
        ensureSpace(44);
        y -= 12;
        text(390, y, `Total: ${money(doc.total)}`, 13, true);
        y -= 25;
        if (doc.notes) {
            ensureSpace(32);
            text(46, y, "Notes / terms", 10, true);
            y -= 14;
            pdfWrap(doc.notes, 88).forEach(function(part) { ensureSpace(14); text(46, y, part, 9, false); y -= 13; });
        }
        ensureSpace(35);
        y -= 12;
        line(46, y, 549, y);
        text(46, y - 16, `Thank you for choosing ${(doc.store || {}).name || "Ray's Enterprise"}.`, 9, false);
        pages.forEach(function(page, index) { text(500, 28, `Page ${index + 1} of ${pages.length}`, 8, false); });

        const objects = [];
        objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
        const pageIds = pages.map((_, index) => 5 + index * 2);
        objects[1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
        objects[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
        objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
        pages.forEach(function(page, index) {
            const pageId = 5 + index * 2;
            const streamId = pageId + 1;
            const stream = page.join("\n");
            objects[pageId - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>`;
            objects[streamId - 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
        });
        let pdf = "%PDF-1.4\n";
        const offsets = [0];
        objects.forEach(function(object, index) { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
        const xrefOffset = pdf.length;
        pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        offsets.slice(1).forEach(offset => { pdf += `${String(offset).padStart(10, "0")} 00000 n \n`; });
        pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
        const bytes = Uint8Array.from(pdf, character => character.charCodeAt(0));
        const filename = `${doc.kind}-${doc.number}`.replace(/[^a-z0-9_-]+/gi, "-") + ".pdf";
        return new File([bytes], filename, { type: "application/pdf" });
    };
    const savePdfFile = function(file) {
        const url = URL.createObjectURL(file);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = file.name;
        anchor.click();
        setTimeout(function() { URL.revokeObjectURL(url); }, 60000);
    };
    const profileForm = document.getElementById("storeProfileForm");
    const profileStatus = document.getElementById("storeProfileStatus");
    const loadStoreProfile = async function() {
        const profile = await apiRequest("/api/store-profile");
        window.currentStoreProfile = profile;
        if (profileForm) Object.entries(profile).forEach(function([key, value]) { const field = profileForm.elements.namedItem(key); if (field) field.value = value || ""; });
    };
    profileForm?.addEventListener("submit", async function(event) {
        event.preventDefault();
        profileStatus.textContent = "Saving store details…";
        const data = new FormData(profileForm);
        try {
            const profile = await apiRequest("/api/store-profile", { method: "PUT", body: JSON.stringify({ name: data.get("name"), address: data.get("address"), phone: data.get("phone"), email: data.get("email") }) });
            window.currentStoreProfile = profile;
            profileStatus.textContent = "Saved. New receipts use these details.";
        } catch (error) { profileStatus.textContent = error.message; }
    });

    // The receipt window (admin-orders.js) prints and saves receipts with these.
    const receiptDocument = function(receipt) {
        const snapshot = receipt.snapshot || {};
        const sale = snapshot.sale || {};
        return { kind: "Receipt", number: receipt.receipt_number, date: receipt.created_at, customer: { name: sale.customerName, phone: sale.customerPhone, email: sale.customerEmail }, provider: snapshot.serviceProvider || receipt.service_provider, items: (sale.items || []).map(item => ({ ...item, productName: window.raysAdmin.niceName(item.productName) })), total: sale.total, reference: sale.reference, paymentMethod: sale.paymentMethod, paymentStatus: receipt.order_payment_status || sale.paymentStatus, store: snapshot.store };
    };
    const quotationDocument = function(quote) {
        return { kind: "Quotation", number: quote.quotation_number, date: quote.created_at, customer: { name: quote.customer_name, phone: quote.customer_phone, email: quote.customer_email }, provider: quote.service_provider, items: quote.items.map(item => ({ ...item, productName: window.raysAdmin.niceName(item.productName) })), total: quote.total, notes: quote.notes, store: quote.store_profile };
    };
    const printDocument = function(doc) { writePrintWindow(openPrintWindow(), printableHtml(doc.kind, doc.number, doc.store, doc.customer, doc.provider, doc.items, doc.total, doc)); };
    window.raysQuotations = { pdf: function(quote) { return buildPdfFile(quotationDocument(quote)); }, print: function(quote) { printDocument(quotationDocument(quote)); } };
    window.raysReceipts = {
        pdf: function(receipt) { return buildPdfFile(receiptDocument(receipt)); },
        save: savePdfFile,
        print: function(receipt) { printDocument(receiptDocument(receipt)); }
    };

    document.addEventListener("admin:view", function(event) {
        if (event.detail === "settings") loadStoreProfile().catch(error => { profileStatus.textContent = error.message; });
    });
})();

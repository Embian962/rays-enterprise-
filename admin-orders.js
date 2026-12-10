// Home, online orders, receipts, and the tabs that join related pages.
// Uses window.raysAdmin from admin-shop.js and the orders kept by admin.js.
(function setupOrderPages() {
    const { escape, money, icon, ICONS, niceName, photoTile, findProduct, getJson, timeText, dayText, todayNairobi, wordsOf, barChart } = window.raysAdmin;
    const CLOSE = '<button type="button" class="drawer-close" aria-label="Close">' + icon(ICONS.close) + "</button>";

    // ---------- Pages that belong together share one menu item and show tabs ----------
    const GROUPS = [
        [["offline", "New sale"], ["receipts", "Receipts"], ["quotations", "Quotations"]],
        [["products", "Products"], ["inventory", "Stock"]],
        [["customers", "Customers"], ["messages", "Messages"], ["feedback", "Reviews"]]
    ];
    const pageTabs = document.getElementById("page-tabs");
    const showTabs = function(view) {
        const found = GROUPS.find(function(pages) { return pages.some(function(page) { return page[0] === view; }); });
        const group = found && found.filter(function(page) { return !isCashier() || !MANAGER_PAGES.includes(page[0]); });
        pageTabs.hidden = !group || group.length < 2;
        if (group) pageTabs.innerHTML = group.map(function(page) { return '<button type="button" data-page="' + page[0] + '"' + (page[0] === view ? ' aria-current="page"' : "") + ">" + page[1] + "</button>"; }).join("");
        // The menu marks the first page of the group.
        const main = group ? group[0][0] : view;
        document.querySelectorAll(".admin-sidebar a[data-view], .admin-tabbar button[data-view]").forEach(function(item) {
            if (item.dataset.view === main) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
        });
        const more = document.getElementById("admin-more-button");
        if (document.querySelector('.admin-tabbar button[aria-current="page"]')) more.removeAttribute("aria-current"); else more.setAttribute("aria-current", "page");
    };
    pageTabs.addEventListener("click", function(event) { const tab = event.target.closest("[data-page]"); if (tab) window.showAdminView(tab.dataset.page); });

    // ---------- A table that becomes a simple list on a phone ----------
    const table = function(columns, rows, label, className) {
        return '<table class="plain-table' + (className ? " " + escape(className) : "") + '"><caption class="visually-hidden">' + escape(label) + "</caption><thead><tr>" + columns.map(function(column) { return "<th" + (column[1] ? ' class="' + column[1] + '"' : "") + ">" + escape(column[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
            rows.map(function(row) { return '<tr data-open="' + escape(row.id) + '">' + row.cells.map(function(cell, index) { return "<td" + (columns[index][1] ? ' class="' + columns[index][1] + '"' : "") + ">" + (index ? cell : '<button type="button" class="row-open" aria-label="' + escape(row.label) + '">' + cell + "</button>") + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table>";
    };
    const onRow = function(element, open) {
        element.addEventListener("click", function(event) {
            const row = event.target.closest("[data-open]");
            if (row && !event.target.closest("[data-stop-open]") && !window.getSelection().toString()) open(row.dataset.open);
        });
    };
    const drawer = function(className) {
        const dialog = document.createElement("dialog");
        dialog.className = className;
        document.body.appendChild(dialog);
        dialog.addEventListener("click", function(event) { if (event.target === dialog || event.target.closest(".drawer-close")) dialog.close(); });
        return dialog;
    };

    // ---------- Online orders ----------
    const STATUSES = [["Pending", "New"], ["Processing", "Processing"], ["Completed", "Completed"], ["Cancelled", "Cancelled"]];
    const statusOf = function(order) { return order.status || "Pending"; };
    const statusLabel = function(status) { return (STATUSES.find(function(item) { return item[0] === status; }) || [status, status])[1]; };
    const badge = function(status) { return '<span class="state state-' + escape(status.toLowerCase()) + '">' + escape(statusLabel(status)) + "</span>"; };
    const isPaid = function(order) { return order.paymentStatus === "Paid"; };
    const isPickup = function(order) { return order.deliveryMethod === "pickup"; };
    const placeOf = function(order) { return isPickup(order) ? "Collects from the shop" : [order.customerLocation, order.deliveryArea].filter(Boolean).join(", "); };
    const payment = function(order) { return (order.paymentMethod === "Pay on Order" ? "M-Pesa first" : isPickup(order) ? "Pays when collecting" : order.paymentMethod || "Not chosen"); };
    const ordersPanel = document.getElementById("orders-panel");
    ordersPanel.innerHTML = '<h2>Online orders</h2><div class="list-tools"><label class="till-search">' + icon(ICONS.search) + '<input type="search" placeholder="Search a name, phone, place or product" aria-label="Search orders" autocomplete="off"></label>' +
        '<select name="paid" aria-label="Payment"><option value="">Any payment</option><option value="unpaid">Not paid</option><option value="paid">Paid</option></select><select name="time" aria-label="Time"><option value="">Any time</option><option value="0">Today</option><option value="6">Last 7 days</option><option value="29">Last 30 days</option></select></div>' +
        '<div class="till-chips" role="group" aria-label="Status"></div><div class="order-list"></div><div class="till-more"></div>';
    const orderSearch = ordersPanel.querySelector("input");
    const orderPaid = ordersPanel.querySelector("[name=paid]");
    const orderTime = ordersPanel.querySelector("[name=time]");
    const orderDrawer = drawer("order-drawer");
    let orderStatus = "";
    let orderLimit = 40;
    let openOrder = null;

    const foundOrders = function() {
        const words = wordsOf(orderSearch.value);
        const from = orderTime.value === "" ? "" : todayNairobi(Number(orderTime.value));
        return sharedOrders.filter(function(order) {
            const text = [order.orderNumber, order.customerName, order.customerPhone, placeOf(order)].concat((order.products || []).map(function(item) { return item.name; })).join(" ").toLowerCase();
            return words.every(function(word) { return text.includes(word); }) &&
                (!orderPaid.value || isPaid(order) === (orderPaid.value === "paid")) &&
                (!from || new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(order.createdAt)) >= from);
        });
    };
    const drawOrders = function() {
        const found = foundOrders();
        ordersPanel.querySelector(".till-chips").innerHTML = [["", "All"]].concat(STATUSES).map(function(item) {
            const count = item[0] ? found.filter(function(order) { return statusOf(order) === item[0]; }).length : found.length;
            return '<button type="button" data-status="' + item[0] + '" aria-pressed="' + (item[0] === orderStatus) + '">' + item[1] + " <b>" + count + "</b></button>";
        }).join("");
        const shown = orderStatus ? found.filter(function(order) { return statusOf(order) === orderStatus; }) : found;
        ordersPanel.querySelector(".order-list").innerHTML = shown.length ? table([["Order"], ["Client", "is-main"], ["Items", "is-extra"], ["Payment", "is-payment"], ["Total", "is-number"], ["Status", "is-state"]], shown.slice(0, orderLimit).map(function(order) {
            const count = (order.products || []).reduce(function(sum, item) { return sum + (Number(item.quantity) || 0); }, 0);
            return { id: order.id, label: "Open order " + order.orderNumber + " of " + order.customerName, cells: [
                "<strong>" + escape(order.orderNumber) + "</strong><small>" + escape(timeText(order.createdAt)) + "</small>",
                "<strong>" + escape(order.customerName) + "</strong><small>" + escape(placeOf(order)) + "</small>",
                count + (count === 1 ? " item" : " items"),
                escape(payment(order)) + '<small class="' + (isPaid(order) ? "is-paid" : "is-unpaid") + '">' + (isPaid(order) ? "Paid" : "Not paid") + "</small>",
                "<strong>" + money(order.total) + "</strong>", badge(statusOf(order))
            ] };
        }), "Online orders") : '<p class="shop-empty">' + (sharedOrders.length ? "No order matches." : "No orders yet. New ones appear here by themselves.") + "</p>";
        const more = ordersPanel.querySelector(".till-more");
        more.replaceChildren();
        if (shown.length > orderLimit) more.appendChild(showMoreButton(shown.length - orderLimit, function() { orderLimit += 80; drawOrders(); }));
    };
    const drawOrder = function() {
        const order = sharedOrders.find(function(item) { return String(item.id) === String(openOrder); });
        if (!order) { orderDrawer.close(); return; }
        const status = statusOf(order);
        const digits = orderPhoneDigits(order.customerPhone);
        const hello = encodeURIComponent("Hello " + order.customerName + ", this is Ray's Enterprise about your order " + order.orderNumber + ".").replace(/'/g, "%27");
        const place = orderDrawer.scrollTop;
        const messages = orderDrawer.querySelectorAll(":scope > .admin-toast, :scope > .notice-card");
        orderDrawer.innerHTML = '<div class="drawer-inside"><div class="drawer-head"><div><h2>Order ' + escape(order.orderNumber) + "</h2><p>" + escape(timeText(order.createdAt)) + "</p></div>" + CLOSE + "</div>" +
            '<div class="order-steps" role="group" aria-label="Status">' + STATUSES.slice(0, 3).map(function(item) { return '<button type="button" data-set="' + item[0] + '" aria-pressed="' + (item[0] === status) + '">' + item[1] + "</button>"; }).join("") + "</div>" + (status === "Cancelled" ? '<p class="order-cancelled">This order was cancelled.</p>' : "") +
            '<section><h3>' + escape(order.customerName) + "</h3><p>" + escape(order.customerPhone || "No phone") + '</p><p class="order-place">' + escape(placeOf(order)) + "</p>" + (order.customerNotes ? '<p class="order-note">“' + escape(order.customerNotes) + "”</p>" : "") +
            (digits ? '<div class="order-contact"><a class="admin-call-button" href="tel:+' + digits + '">' + ADMIN_CALL_ICON + ' Call</a><a class="admin-whatsapp-button" target="_blank" rel="noopener" href="https://wa.me/' + digits + "?text=" + hello + '">' + ADMIN_CHAT_ICON + " WhatsApp</a></div>" : "") + "</section>" +
            '<section class="order-items">' + (order.products || []).map(function(item, index) {
                const product = findProduct(item.id) || { id: item.id, name: item.name, images: item.image ? [item.image] : [], image: item.image };
                return '<div class="order-item"><button type="button" data-photo="' + index + '" aria-label="See the photo of ' + escape(niceName(item.name)) + '">' + photoTile(product) + "</button><div><strong>" + escape(niceName(item.name)) + "</strong><span>" + (item.color ? escape(niceName(item.color)) + " · " : "") + escape(item.quantity) + " × " + money(item.price) + "</span></div><b>" + money(item.quantity * item.price) + "</b></div>";
            }).join("") + (isPickup(order) ? "" : '<p class="order-delivery"><span>Delivery' + (order.deliveryArea ? " to " + escape(order.deliveryArea) : "") + "</span><b>" + (order.deliveryFee ? money(order.deliveryFee) : order.deliveryArea && order.deliveryArea !== "Another area" ? "Free" : "Not added") + "</b></p>") + '<p class="order-total"><span>Total</span><strong>' + money(order.total) + "</strong></p></section>" +
            '<section class="order-payment"><div><strong>' + escape(payment(order)) + '</strong><span class="' + (isPaid(order) ? "is-paid" : "is-unpaid") + '">' + (isPaid(order) ? "Paid" : "Not paid yet") + "</span>" + (order.paymentReference ? "<span>M-Pesa code " + escape(order.paymentReference) + "</span>" : "") + "</div>" + (isPaid(order) || status === "Cancelled" ? "" : '<button type="button" class="soft-button" data-paid>Mark as paid</button>') + "</section>" +
            '<div class="drawer-actions">' + (status === "Completed" ? '<button type="button" class="till-primary" data-receipt>Receipt</button>' : "") + (status === "Cancelled" ? "" : '<button type="button" class="quiet-danger" data-set="Cancelled">Cancel order</button>') + (isCashier() ? "" : '<button type="button" class="quiet-danger" data-delete>Delete</button>') + "</div></div>";
        orderDrawer.append(...messages);
        orderDrawer.scrollTop = place;
    };
    const saveOrder = async function(order, change) {
        const updated = await getJson("/api/orders/" + order.id, { method: "PATCH", body: JSON.stringify(change) });
        if (change.status) showAdminMessage("Order " + order.orderNumber + " is " + { Pending: "marked new again.", Processing: "being prepared. The customer sees it in My Orders.", Completed: "completed." }[change.status]);
        sharedOrders = sharedOrders.map(function(item) { return Number(item.id) === Number(order.id) ? updated : item; });
        updateDashboard();
        renderSharedOrders();
        return updated;
    };
    const setStatus = async function(order, status) {
        if (statusOf(order) === status) return;
        if (status === "Cancelled") { await updateOrderStatusById(order.id, status); return; }
        const change = { status: status };
        if (status === "Completed") {
            if (!await askAdmin({ title: "Complete order " + order.orderNumber + "?", body: "The customer has their goods. It counts as a sale and its receipt is made.", yes: "Complete it", no: "Not yet" })) return;
            if (!isPaid(order) && await askAdmin({ title: "Did you receive " + money(order.total) + "?", yes: "Yes, it's paid", no: "Not yet" })) change.paymentStatus = "Paid";
        }
        await saveOrder(order, change);
        if (status === "Completed") showReceipt(await getJson("/api/receipts", { method: "POST", body: JSON.stringify({ sourceType: "online", sourceId: Number(order.id) }) }));
    };
    orderDrawer.addEventListener("click", async function(event) {
        const button = event.target.closest("button");
        const order = sharedOrders.find(function(item) { return String(item.id) === String(openOrder); });
        if (!button || !order || button.disabled || button.classList.contains("drawer-close")) return;
        const data = button.dataset;
        if (data.photo !== undefined) {
            const item = order.products[Number(data.photo)];
            window.raysAdmin.showPhotos(findProduct(item.id) || { id: item.id, name: item.name, price: item.price, images: item.image ? [item.image] : [] });
            return;
        }
        button.disabled = true;
        try {
            if (data.set) await setStatus(order, data.set);
            else if ("paid" in data) await markOrderPaid(order);
            else if ("delete" in data) await deleteOrderById(order.id);
            else if ("receipt" in data) showReceipt(await getJson("/api/receipts", { method: "POST", body: JSON.stringify({ sourceType: "online", sourceId: Number(order.id) }) }));
        } catch (error) { showAdminMessage(error.message, "error"); }
        button.disabled = false;
        if (orderDrawer.open) drawOrder();
    });
    ordersPanel.querySelector(".list-tools").addEventListener("input", function() { orderLimit = 40; drawOrders(); });
    ordersPanel.querySelector(".till-chips").addEventListener("click", function(event) { const chip = event.target.closest("button"); if (chip) { orderStatus = chip.dataset.status; orderLimit = 40; drawOrders(); } });
    const showOrder = function(id) { openOrder = id; drawOrder(); orderDrawer.scrollTop = 0; if (!orderDrawer.open) orderDrawer.showModal(); };
    onRow(ordersPanel.querySelector(".order-list"), showOrder);
    // New orders, payments and status changes arrive here.
    document.addEventListener("admin:orders", function() {
        drawOrders();
        if (orderDrawer.open) drawOrder();
        drawHome();
    });

    // ---------- Receipts ----------
    const receiptWindow = drawer("receipt-window");
    const receiptText = function(receipt) {
        const sale = receipt.snapshot.sale;
        return ["*" + (receipt.snapshot.store?.name || "Ray's Enterprise") + "*", "Receipt " + receipt.receipt_number + ", " + timeText(receipt.created_at), ""].concat((sale.items || []).map(function(item) { return niceName(item.productName) + " x" + item.quantity + ": " + money(item.lineTotal); }), ["", "*Total: " + money(sale.total) + "*", "Thank you for shopping with us!"]).join("\n");
    };
    const showReceipt = function(receipt, isNew) {
        const snapshot = receipt.snapshot || {};
        const sale = snapshot.sale || {};
        const store = snapshot.store || {};
        const served = snapshot.serviceProvider || receipt.service_provider;
        const paid = (receipt.order_payment_status || sale.paymentStatus) === "Paid" || receipt.source_type === "offline";
        const digits = orderPhoneDigits(sale.customerPhone);
        receiptWindow.innerHTML = '<div class="drawer-inside">' + (isNew ? '<p class="receipt-saved" role="status">' + icon(ICONS.check) + "Sale saved</p>" : "") + CLOSE +
            '<article class="receipt-paper"><img src="logo-clear.webp" width="440" height="381" alt="' + escape(store.name || "Ray's Enterprise") + '">' + ([store.address, store.phone].filter(Boolean).length ? "<p>" + escape([store.address, store.phone].filter(Boolean).join(" · ")) + "</p>" : "") +
            '<dl><div><dt>Receipt</dt><dd>' + escape(receipt.receipt_number) + "</dd></div><div><dt>Date</dt><dd>" + escape(timeText(receipt.created_at)) + "</dd></div><div><dt>For</dt><dd>" + escape(sale.reference) + "</dd></div>" + (sale.customerName ? "<div><dt>Customer</dt><dd>" + escape(sale.customerName) + "</dd></div>" : "") + (served ? "<div><dt>Served by</dt><dd>" + escape(served) + "</dd></div>" : "") + "</dl>" +
            "<ul>" + (sale.items || []).map(function(item) { return "<li><span>" + escape(niceName(item.productName)) + "<small>" + escape(item.quantity) + " × " + money(item.unitPrice) + "</small></span><b>" + money(item.lineTotal) + "</b></li>"; }).join("") + "</ul>" +
            '<p class="receipt-total"><span>Total</span><strong>' + money(sale.total) + "</strong></p><p>" + escape(sale.paymentMethod || "") + " · " + (paid ? "Paid" : "Not paid yet") + "</p>" + (receipt.order_status && receipt.order_status !== "Completed" ? '<p class="order-cancelled">This order is now ' + escape(statusLabel(receipt.order_status).toLowerCase()) + ".</p>" : "") + "<p>Thank you for shopping with us!</p></article>" +
            '<div class="receipt-actions"><button type="button" data-do="print">Print</button><a target="_blank" rel="noopener" href="https://wa.me/' + digits + "?text=" + encodeURIComponent(receiptText(receipt)).replace(/'/g, "%27") + '">' + ADMIN_CHAT_ICON + ' WhatsApp</a><button type="button" data-do="pdf">PDF</button>' + (isNew ? '<button type="button" class="till-primary drawer-close-text" data-do="close">New sale</button>' : "") + "</div></div>";
        receiptWindow.onclick = async function(event) {
            const action = event.target.closest("[data-do]")?.dataset.do;
            if (action === "close") receiptWindow.close();
            if (action === "print") window.raysReceipts.print(receipt);
            if (action !== "pdf") return;
            const file = window.raysReceipts.pdf(receipt);
            // Phones can hand the PDF straight to WhatsApp, email and so on.
            if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: "Receipt " + receipt.receipt_number }); } catch (error) { if (error.name !== "AbortError") window.raysReceipts.save(file); } }
            else { window.raysReceipts.save(file); showAdminMessage("Receipt downloaded."); }
        };
        if (!receiptWindow.open) receiptWindow.showModal();
        receiptWindow.scrollTop = 0;
    };
    window.raysAdmin.showReceipt = showReceipt;

    const receiptsPanel = document.getElementById("receipts-panel");
    receiptsPanel.innerHTML = '<h2>Receipts</h2><p class="page-hint">Every in-shop sale and completed order makes its receipt by itself.</p><div class="list-tools"><label class="till-search">' + icon(ICONS.search) + '<input type="search" placeholder="Search a receipt, customer or product" aria-label="Search receipts" autocomplete="off"></label></div><div class="till-chips" role="group" aria-label="Show"><button type="button" data-type="" aria-pressed="true">All</button><button type="button" data-type="offline" aria-pressed="false">In the shop</button><button type="button" data-type="online" aria-pressed="false">Online</button></div><div class="receipt-list"><p class="shop-empty">Loading receipts…</p></div><div class="till-more"></div>';
    const receiptSearch = receiptsPanel.querySelector("input");
    let receipts = [];
    let receiptType = "";
    let receiptLimit = 40;
    const drawReceipts = function() {
        const words = wordsOf(receiptSearch.value);
        const found = receipts.filter(function(receipt) {
            const sale = receipt.snapshot?.sale || {};
            const text = [receipt.receipt_number, sale.reference, sale.customerName || "walk-in", sale.customerPhone, receipt.service_provider].concat((sale.items || []).map(function(item) { return item.productName; })).join(" ").toLowerCase();
            return (!receiptType || receipt.source_type === receiptType) && words.every(function(word) { return text.includes(word); });
        });
        receiptsPanel.querySelector(".receipt-list").innerHTML = found.length ? table([["Receipt"], ["Customer", "is-main"], ["For", "is-extra"], ["Served by", "is-extra"], ["Total", "is-number"]], found.slice(0, receiptLimit).map(function(receipt) {
            const sale = receipt.snapshot?.sale || {};
            return { id: receipt.id, label: "Open receipt " + receipt.receipt_number, cells: ["<strong>" + escape(receipt.receipt_number) + "</strong><small>" + escape(timeText(receipt.created_at)) + "</small>", "<strong>" + escape(sale.customerName || "Walk-in customer") + "</strong><small>" + escape((sale.items || []).map(function(item) { return niceName(item.productName); }).join(", ")) + "</small>", escape(sale.reference || ""), escape(receipt.service_provider || ""), "<strong>" + money(sale.total) + "</strong>"] };
        }), "Receipts") : '<p class="shop-empty">' + (receipts.length ? "No receipt matches." : "No receipts yet. Make a sale and its receipt appears here.") + "</p>";
        const more = receiptsPanel.querySelector(".till-more");
        more.replaceChildren();
        if (found.length > receiptLimit) more.appendChild(showMoreButton(found.length - receiptLimit, function() { receiptLimit += 80; drawReceipts(); }));
    };
    const loadReceipts = async function() {
        try { receipts = await getJson("/api/receipts"); drawReceipts(); }
        catch (error) { receiptsPanel.querySelector(".receipt-list").innerHTML = '<p class="till-message">' + escape(error.message) + "</p>"; }
    };
    receiptSearch.addEventListener("input", function() { receiptLimit = 40; drawReceipts(); });
    receiptsPanel.querySelector(".till-chips").addEventListener("click", function(event) {
        const chip = event.target.closest("button");
        if (!chip) return;
        receiptType = chip.dataset.type;
        receiptsPanel.querySelectorAll("[data-type]").forEach(function(item) { item.setAttribute("aria-pressed", String(item === chip)); });
        drawReceipts();
    });
    onRow(receiptsPanel.querySelector(".receipt-list"), function(id) { showReceipt(receipts.find(function(receipt) { return String(receipt.id) === id; })); });

    // ---------- Home: what needs doing, then how the shop is doing ----------
    const home = document.getElementById("admin-dashboard");
    const AMOUNTS_KEY = "rays-admin-show-amounts";
    let showAmounts = false;
    try { showAmounts = localStorage.getItem(AMOUNTS_KEY) === "1"; } catch (error) { /* stay hidden */ }
    let week = null;
    const unreadMessages = function() { const count = document.getElementById("messages-unread-count"); return count && !count.hidden ? Number(count.textContent) || 0 : 0; };
    const drawHome = function() {
        if (home.hidden) return;
        const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", hour: "numeric", hour12: false }).format(new Date()));
        const count = function(status) { return sharedOrders.filter(function(order) { return statusOf(order) === status; }).length; };
        const low = products.filter(function(product) { return product.stock > 0 && product.stock <= window.raysAdmin.lowStock; }).length;
        const out = products.filter(function(product) { return !(product.stock > 0); }).length;
        const plural = function(number, one, many) { return "<strong>" + number + "</strong> " + (number === 1 ? one : many); };
        const jobs = [
            [count("Pending"), "new order to look at", "new orders to look at", "orders", "Pending", "is-urgent"],
            [count("Processing"), "order being prepared", "orders being prepared", "orders", "Processing", ""],
            [unreadMessages(), "new message", "new messages", "messages", "", "is-urgent"],
            [out, "product has finished", "products have finished", "inventory", "out", ""],
            [low, "product is running low", "products are running low", "inventory", "low", ""]
        ].filter(function(job) { return job[0]; });
        const amount = function(value) { return showAmounts ? money(value) : "KSh ••••"; };
        const today = week && week.days[week.days.length - 1];
        home.innerHTML = "<h2>" + (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening") + '</h2><p class="page-hint">' + escape(dayText(todayNairobi(), { weekday: "long", month: "long" })) + "</p>" +
            '<ul class="home-jobs">' + (jobs.map(function(job) { return '<li><button type="button" class="' + job[5] + '" data-go="' + job[3] + '" data-filter="' + job[4] + '"><span>' + plural(job[0], job[1], job[2]) + "</span>" + icon("M9 5l7 7-7 7") + "</button></li>"; }).join("") || '<li class="home-done">' + icon(ICONS.check) + "Nothing is waiting. Well done!</li>") + "</ul>" +
            '<div class="home-sell"><button type="button" class="till-primary" data-go="offline">New in-shop sale</button></div>' +
            (week ? '<section class="home-sales"><div class="home-sales-head"><h3>Sales</h3><button type="button" class="quiet-button" data-amounts aria-pressed="' + showAmounts + '">' + (showAmounts ? "Hide amounts" : "Show amounts") + "</button></div>" +
                '<dl class="line-facts"><div><dt>Today</dt><dd>' + amount(today.total) + "</dd></div><div><dt>Last 7 days</dt><dd>" + amount(week.totals.sales) + "</dd></div><div><dt>Sales today</dt><dd>" + today.count + "</dd></div></dl>" + (showAmounts ? barChart(week.days) : "") + "</section>" +
                (week.products.length ? '<section><h3>Selling best this week</h3><ol class="best-sellers">' + week.products.slice().sort(function(a, b) { return b.quantity - a.quantity; }).slice(0, 6).map(function(product) { return "<li>" + photoTile(findProduct(product.id) || { id: product.id, name: product.name, images: [] }) + "<span><strong>" + escape(niceName(product.name)) + "</strong>" + product.quantity + " sold</span></li>"; }).join("") + "</ol></section>" : "") : "");
    };
    const loadHome = async function() {
        drawHome();
        if (!adminToken) return;
        await adminRoleReady;
        // A cashier sees what needs doing, not what the shop earns.
        if (isCashier()) { week = null; drawHome(); return; }
        try { week = await getJson("/api/admin/report?from=" + todayNairobi(6) + "&to=" + todayNairobi()); drawHome(); } catch (error) { /* the list of jobs is still useful */ }
    };
    home.addEventListener("click", function(event) {
        const button = event.target.closest("button");
        if (!button) return;
        if ("amounts" in button.dataset) {
            showAmounts = !showAmounts;
            try { localStorage.setItem(AMOUNTS_KEY, showAmounts ? "1" : "0"); } catch (error) { /* only for now */ }
            drawHome();
            home.querySelector("[data-amounts]")?.focus();
            return;
        }
        if (button.dataset.go === "orders") { orderStatus = button.dataset.filter; orderSearch.value = ""; orderPaid.value = ""; orderTime.value = ""; }
        if (button.dataset.go === "inventory" && isCashier()) { window.raysAdmin.filterProducts(button.dataset.filter); window.showAdminView("products"); return; }
        if (button.dataset.go === "inventory") window.raysAdmin.filterStock(button.dataset.filter);
        window.showAdminView(button.dataset.go);
    });

    // ---------- Opening pages ----------
    document.addEventListener("admin:view", function(event) {
        const view = event.detail;
        showTabs(view);
        if (orderDrawer.open) orderDrawer.close();
        if (!adminToken) return;
        if (view === "dashboard") loadHome();
        if (view === "orders") drawOrders(); else orderStatus = "";
        if (view === "receipts") loadReceipts();
    });
    document.addEventListener("admin:products", drawHome);
    document.addEventListener("admin:role", function() { showTabs(document.body.dataset.adminView); });
    document.addEventListener("admin:messages", drawHome);
    // For admin-customers.js
    Object.assign(window.raysAdmin, { table: table, onRow: onRow, drawer: drawer, statusBadge: badge, openOrder: showOrder });
    showTabs("dashboard");
    loadHome();
}());

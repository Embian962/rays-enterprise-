// Checkout and the thank-you page. Loaded before script.js; uses shop-product.js.
(function setupCheckout() {
    const page = document.getElementById("order-checkout");
    const form = document.getElementById("orderForm");
    const summary = document.getElementById("order-summary");
    const done = document.getElementById("order-done");
    const areaSelect = document.getElementById("orderArea");
    const problem = document.getElementById("order-problem");
    const submit = document.getElementById("place-order-button");
    const field = function(id) { return document.getElementById(id); };
    const DETAILS_KEY = "rays-checkout-details";
    const OTHER_AREA = "Another area";
    let sending = false;

    const isPickup = function() { return form.elements.deliveryMethod.value === "pickup"; };
    const payNow = function() { return form.elements.paymentMethod.value === "order"; };
    const chosenArea = function() { return isPickup() ? null : shopInfo.deliveryAreas.find(function(area) { return area.name === areaSelect.value; }) || null; };
    const itemsTotal = function() { return cart.reduce(function(sum, item) { return sum + Number(item.price) * Number(item.quantity); }, 0); };
    const total = function() { const area = chosenArea(); return itemsTotal() + (area ? Number(area.price) : 0); };
    const itemCount = function() { return cart.reduce(function(sum, item) { return sum + Number(item.quantity); }, 0); };
    const productOf = function(item) { return catalogProducts.find(function(product) { return String(product.id) === String(item.id); }) || { id: item.id, name: item.name, images: item.image ? [item.image] : [] }; };
    const itemRows = function(items) {
        return "<ul>" + items.map(function(item) {
            return "<li>" + productPicture(productOf(item), null, 400) + "<span><strong>" + escapeProductHtml(displayName(item.name)) + "</strong><small>" + (item.color ? escapeProductHtml(displayName(item.color)) + " · " : "") + Number(item.quantity) + " × " + moneyText(item.price) + "</small></span><b>" + moneyText(item.price * item.quantity) + "</b></li>";
        }).join("") + "</ul>";
    };

    // ---------- What is being bought ----------
    const wide = window.matchMedia("(min-width: 900px)");
    const drawSummary = function() {
        if (page.style.display === "none") return;
        const open = summary.querySelector("details")?.open || wide.matches;
        const area = chosenArea();
        summary.innerHTML = "<details" + (open ? " open" : "") + "><summary><span>" + itemCount() + (itemCount() === 1 ? " item" : " items") + "</span><strong>" + moneyText(total()) + "</strong></summary><h2>Your order</h2>" + itemRows(cart) +
            "<dl><div><dt>Items</dt><dd>" + moneyText(itemsTotal()) + "</dd></div><div><dt>" + (isPickup() ? "Collect from the shop" : area ? "Delivery to " + escapeProductHtml(area.name) : "Delivery") + "</dt><dd>" + (isPickup() || (area && Number(area.price) === 0) ? "Free" : area ? moneyText(area.price) : shopInfo.deliveryAreas.length && !areaSelect.value ? "Choose your area" : "We'll tell you when we call") + '</dd></div><div class="is-total"><dt>Total</dt><dd>' + moneyText(total()) + '</dd></div></dl><button type="button" class="plain-link" data-edit-cart>Change my cart</button></details>';
        submit.textContent = "Place order · " + moneyText(total());
        field("mpesa-amount").textContent = moneyText(total()).slice(4);
    };
    // Called by displayCart() in script.js whenever the cart changes.
    window.updatePaymentAmount = drawSummary;
    summary.addEventListener("click", function(event) { if (event.target.closest("[data-edit-cart]")) showCart(); });

    const drawChoices = function() {
        field("delivery-choice").hidden = !shopInfo.pickup;
        if (!shopInfo.pickup) form.elements.deliveryMethod.value = "delivery";
        const pickup = isPickup();
        const before = areaSelect.value;
        areaSelect.innerHTML = '<option value="">Choose your area</option>' + shopInfo.deliveryAreas.concat({ name: OTHER_AREA, price: null }).map(function(area) { return '<option value="' + escapeProductHtml(area.name) + '">' + escapeProductHtml(area.name) + (area.price === null ? "" : Number(area.price) === 0 ? " · free" : " · " + moneyText(area.price)) + "</option>"; }).join("");
        areaSelect.value = Array.from(areaSelect.options).some(function(option) { return option.value === before; }) ? before : "";
        field("area-field").hidden = pickup || !shopInfo.deliveryAreas.length;
        field("location-field").hidden = pickup;
        field("pickup-note").hidden = !pickup;
        field("mpesa-payment").hidden = !payNow();
        field("pay-later-title").textContent = pickup ? "Pay when you collect" : "Pay on delivery";
        field("pay-later-text").textContent = pickup ? "Cash or M-Pesa at the shop." : "Cash or M-Pesa when it arrives.";
        drawSummary();
    };
    form.addEventListener("change", drawChoices);

    // ---------- Remembering the customer ----------
    const remembered = function() { try { return JSON.parse(localStorage.getItem(DETAILS_KEY) || "null"); } catch (error) { return null; } };
    const fillDetails = function() {
        const details = remembered();
        field("clear-details").hidden = !details;
        if (!details) return;
        [["customerName", "name"], ["customerPhone", "phone"], ["customerLocation", "location"]].forEach(function(pair) { if (!field(pair[0]).value) field(pair[0]).value = details[pair[1]] || ""; });
        if (!areaSelect.value) areaSelect.value = details.area || "";
        if (areaSelect.selectedIndex < 0) areaSelect.value = "";
        if (shopInfo.pickup && details.method === "pickup") form.elements.deliveryMethod.value = "pickup";
        ["customerName", "customerPhone", "customerLocation"].forEach(check);
    };
    field("clear-details").addEventListener("click", function() {
        try { localStorage.removeItem(DETAILS_KEY); } catch (error) { /* nothing saved */ }
        ["customerName", "customerPhone", "customerLocation"].forEach(function(id) { field(id).value = ""; check(id); });
        areaSelect.value = "";
        field("clear-details").hidden = true;
        drawChoices();
        field("customerName").focus();
    });

    // ---------- Checking what was typed ----------
    const mpesaCode = function() { return field("mpesaCode").value.toUpperCase().replace(/\s+/g, ""); };
    const wrong = {
        customerName: function() { return field("customerName").value.trim().length < 2 ? "Please enter your name." : ""; },
        customerPhone: function() { const phone = field("customerPhone").value.trim(); return !phone ? "Please enter your phone number." : normalizeKenyanPhone(phone) ? "" : "Please enter a Kenyan phone number, like 0712 345 678."; },
        orderArea: function() { return !isPickup() && shopInfo.deliveryAreas.length && !areaSelect.value ? "Please choose your area." : ""; },
        customerLocation: function() { return !isPickup() && field("customerLocation").value.trim().length < 3 ? "Please tell us the building or street." : ""; },
        mpesaCode: function() { return payNow() && !/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{10}$/.test(mpesaCode()) ? "Enter the 10-character code from your M-Pesa SMS, like SLK4H7Q2XZ." : ""; }
    };
    // Shows a tick when a box is right. Problems are only shown after it was left, or on ordering.
    const check = function(id, showProblem) {
        const input = field(id);
        const message = wrong[id]();
        input.closest(".field").classList.toggle("is-right", !message && Boolean(input.value.trim()));
        const note = field(id + "-error");
        if (!message || showProblem) { note.textContent = message; note.hidden = !message; input.setAttribute("aria-invalid", String(Boolean(message))); }
        return !message;
    };
    Object.keys(wrong).forEach(function(id) {
        field(id).addEventListener("input", function() { check(id); });
        field(id).addEventListener("blur", function() { if (field(id).value.trim()) check(id, true); });
    });
    const showProblem = function(message) { problem.textContent = message; problem.hidden = !message; if (message) problem.scrollIntoView({ block: "center" }); };

    // ---------- Opening ----------
    window.showCheckout = function(event) {
        if (event) event.preventDefault();
        if (!cart.length) { showShopToast("Your cart is empty. Add a product first.", null, null, "warning"); showProducts(); return; }
        hideAllSections();
        page.style.display = "block";
        showProblem("");
        drawChoices();
        shopInfoReady.then(function() { drawChoices(); fillDetails(); drawChoices(); });
        scrollToTop();
    };
    page.querySelector("[data-back-to-cart]").addEventListener("click", function() { showCart(); });

    // ---------- Ordering ----------
    form.addEventListener("submit", async function(event) {
        event.preventDefault();
        if (sending) return;
        showProblem("");
        if (!cart.length) { showProblem("Your cart is empty."); return; }
        const first = Object.keys(wrong).filter(function(id) { return !check(id, true); })[0];
        if (first) { field(first).scrollIntoView({ block: "center" }); field(first).focus({ preventScroll: true }); return; }
        sending = true;
        submit.disabled = true;
        submit.textContent = "Sending your order…";
        // The same number is sent again if the connection drops, so an order is never made twice.
        form.dataset.requestId = form.dataset.requestId || (window.crypto?.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random());
        const order = {
            customerName: field("customerName").value.trim(), customerPhone: normalizeKenyanPhone(field("customerPhone").value), customerEmail: window.raysCustomerSession?.user?.email || "",
            deliveryMethod: isPickup() ? "pickup" : "delivery", deliveryArea: isPickup() ? "" : areaSelect.value, customerLocation: isPickup() ? "" : field("customerLocation").value.trim(), customerNotes: field("customerNotes").value.trim(),
            paymentMethod: payNow() ? "Pay on Order" : "Pay on Delivery", mpesaCode: payNow() ? mpesaCode() : "",
            products: cart.map(function(item) { return { id: item.id, name: item.name, color: item.color || "", price: item.price, quantity: item.quantity }; }),
            total: total(), expectedTotal: total(), clientRequestId: form.dataset.requestId
        };
        let saved;
        try {
            let response;
            try { response = await fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(order) }); }
            catch (error) { throw new Error("Your order was not sent. Check your connection, then press the button again."); }
            saved = await response.json().catch(function() { return {}; });
            if (!response.ok) {
                // A price, the stock or an area changed: show the newest before they try again.
                if (response.status === 409) { await Promise.all([loadProducts({ newest: true }), fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/shop-info").then(function(answer) { return answer.json(); }).then(function(info) { shopInfo = info; })]).catch(function() { /* the message is still right */ }); drawChoices(); }
                throw new Error(saved.error || "Your order could not be sent. Please try again.");
            }
        } catch (error) {
            sending = false; submit.disabled = false;
            drawSummary();
            showProblem(error.message);
            return;
        }
        try {
            if (form.elements.remember.checked) localStorage.setItem(DETAILS_KEY, JSON.stringify({ name: order.customerName, phone: order.customerPhone, location: order.customerLocation || remembered()?.location || "", area: order.deliveryArea, method: order.deliveryMethod }));
            else localStorage.removeItem(DETAILS_KEY);
            // For "My Orders" on this device.
            saveOrders(getOrders().concat(saved));
        } catch (error) { /* storage full or blocked: the order itself is safe */ }
        cart = [];
        displayCart();
        form.reset();
        delete form.dataset.requestId;
        sending = false; submit.disabled = false;
        page.querySelectorAll(".is-right").forEach(function(item) { item.classList.remove("is-right"); });
        page.querySelector("details.add-note").open = false;
        loadProducts({ newest: true });
        showOrderConfirmation(saved);
    });

    // ---------- Thank you ----------
    window.showOrderConfirmation = function(order) {
        hideAllSections();
        const pickup = order.deliveryMethod === "pickup";
        const paidFirst = order.paymentMethod === "Pay on Order";
        const firstName = String(order.customerName || "").trim().split(/\s+/)[0];
        const phone = String(order.customerPhone || "").replace(/^(\d{4})(\d{3})(\d{3})$/, "$1 $2 $3");
        const at = { Processing: 1, Completed: 2 }[order.status] || 0;
        const steps = ["Order received", "Being prepared", pickup ? "Ready and collected" : "Delivered"];
        const noFee = !pickup && !order.deliveryFee && !(shopInfo.deliveryAreas.find(function(area) { return area.name === order.deliveryArea; }));
        done.innerHTML = '<div class="done-top"><span class="done-tick">' + lineIcon("M5 12.500l4.500 4.500L19 7.500") + "</span><h1>Thank you" + (firstName ? ", " + escapeProductHtml(firstName) : "") + '!</h1><p>We have your order <strong id="confirmation-order-number">' + escapeProductHtml(order.orderNumber) + "</strong>.</p></div>" +
            '<ol class="order-track">' + steps.map(function(step, index) { return '<li class="' + (index < at ? "is-past" : index === at ? "is-now" : "") + '"' + (index === at ? ' aria-current="step"' : "") + "><span>" + step + "</span></li>"; }).join("") + "</ol>" +
            '<ul class="done-next"><li>' + lineIcon("M6 3h3.500l1.500 5-2.200 1.600a12 12 0 0 0 5.600 5.600L16 13l5 1.500V18a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z") + "<span>We'll call you on <strong>" + escapeProductHtml(phone) + "</strong> to confirm" + (noFee ? " and tell you the delivery price" : "") + ".</span></li><li>" +
            lineIcon("M3 6h18v12H3zM3 10h18M7 14.500h4") + "<span>" + (paidFirst ? "We check your M-Pesa payment" + (order.paymentReference ? " (" + escapeProductHtml(order.paymentReference) + ")" : "") + " before we send your order." : pickup ? "Pay at the shop when you collect." : "Pay when it arrives. Check your items first.") + "</span></li><li>" +
            lineIcon("M12 21s7-6.200 7-11.500a7 7 0 0 0-14 0C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z") + "<span>" + (pickup ? "Collect at Amona Arcade, 1st Floor, Shop 14 &amp; 15. We're open every day, 8am to 8pm." : escapeProductHtml([order.customerLocation, order.deliveryArea === OTHER_AREA ? "" : order.deliveryArea].filter(Boolean).join(", "))) + "</span></li></ul>" +
            '<div class="done-actions"><button type="button" class="buy-button" data-do="shop">Continue shopping</button><a target="_blank" rel="noopener noreferrer" href="' + escapeProductHtml(whatsappLink("Hello Ray's Enterprise, I have a question about my order " + order.orderNumber + ".")) + '">' + lineIcon(WHATSAPP_ICON) + 'Ask about this order</a><button type="button" class="plain-link" data-do="orders">See my orders</button></div>' +
            '<details class="done-items" open><summary>What you ordered</summary>' + itemRows(order.products || []) + "<dl>" + (order.deliveryFee ? "<div><dt>Delivery to " + escapeProductHtml(order.deliveryArea) + "</dt><dd>" + moneyText(order.deliveryFee) + "</dd></div>" : "") + '<div class="is-total"><dt>Total</dt><dd>KSh <span id="confirmation-total">' + Number(order.total).toLocaleString("en-KE") + "</span></dd></div></dl></details>";
        done.style.display = "block";
        done.querySelector("h1").tabIndex = -1;
        scrollToTop();
        done.querySelector("h1").focus({ preventScroll: true });
    };
    done.addEventListener("click", function(event) {
        const action = event.target.closest("[data-do]")?.dataset.do;
        if (action === "shop") showCustomerDashboard();
        if (action === "orders") showMyOrders();
    });
}());

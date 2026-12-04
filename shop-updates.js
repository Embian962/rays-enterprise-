// Tells customers when something happens with an order made on this phone.
// Uses getOrders(), saveOrders() and showMyOrders() from script.js.
(function setupOrderUpdates() {
    const UPDATES_KEY = "rays-order-updates";
    const count = document.getElementById("order-updates-count");
    let updates = [];
    try { updates = JSON.parse(localStorage.getItem(UPDATES_KEY) || "[]"); } catch (error) { /* start empty */ }
    if (!Array.isArray(updates)) updates = [];
    const draw = function() {
        if (count) { count.textContent = updates.length; count.hidden = !updates.length; }
        document.body.classList.toggle("has-order-updates", updates.length > 0);
        document.getElementById("customer-menu-toggle")?.setAttribute("title", updates.length ? "There is news about your order" : "");
    };
    const keep = function() { try { localStorage.setItem(UPDATES_KEY, JSON.stringify(updates)); } catch (error) { /* only for now */ } draw(); };
    window.seenOrderUpdates = function() { updates = []; keep(); hideShopToast(); };

    const isOpen = function(order) { return order && order.id && order.customerPhone && order.status !== "Completed" && order.status !== "Cancelled"; };
    const newsOf = function(before, after) {
        const name = "Your order " + (after.orderNumber || "");
        if (before.status !== after.status) {
            if (after.status === "Processing") return name + " is being prepared";
            if (after.status === "Completed") return after.deliveryMethod === "pickup" ? name + " is complete. Thank you!" : name + " is delivered. Thank you!";
            if (after.status === "Cancelled") return name + " was cancelled";
        }
        if (before.paymentStatus !== "Paid" && after.paymentStatus === "Paid") return "We received your payment for " + (after.orderNumber || "your order");
        return "";
    };
    let checking = false;
    const check = async function() {
        const waiting = getOrders().filter(isOpen).slice(-5);
        if (!waiting.length || checking || document.hidden) return;
        checking = true;
        const news = [];
        const fresh = new Map();
        await Promise.all(waiting.map(async function(order) {
            try {
                const response = await fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/orders/track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: order.id, customerPhone: order.customerPhone }) });
                if (!response.ok) return;
                const now = await response.json();
                const text = newsOf(order, now);
                if (text) { news.push([order.id, text, now.status]); fresh.set(String(order.id), now); }
            } catch (error) { /* tried again later */ }
        }));
        checking = false;
        if (!news.length) return;
        saveOrders(getOrders().map(function(order) { return fresh.get(String(order.id)) || order; }));
        const ordersPage = document.getElementById("my-orders");
        if (ordersPage && ordersPage.style.display === "block") displayMyOrders();
        else { news.forEach(function(item) { if (!updates.includes(String(item[0]))) updates.push(String(item[0])); }); keep(); }
        showShopToast(news[news.length - 1][1], "See it", function() { showMyOrders(); }, news[news.length - 1][2] === "Cancelled" ? "warning" : null);
    };
    draw();
    setTimeout(check, 2500);
    setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
}());

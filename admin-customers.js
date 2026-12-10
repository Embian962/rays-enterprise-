// Customers, messages and reviews: each a table, with the details opening at the side.
(function setupCustomerPages() {
    const { escape, money, icon, ICONS, niceName, photoTile, getJson, timeText, wordsOf, table, onRow, drawer, statusBadge, openOrder } = window.raysAdmin;
    const CLOSE = '<button type="button" class="drawer-close" aria-label="Close">' + icon(ICONS.close) + "</button>";
    const side = drawer("order-drawer");
    const show = function(title, hint, body) {
        side.innerHTML = '<div class="drawer-inside"><div class="drawer-head"><div><h2>' + escape(title) + "</h2><p>" + escape(hint) + "</p></div>" + CLOSE + "</div>" + body + "</div>";
        side.scrollTop = 0;
        if (!side.open) side.showModal();
    };
    const contact = function(phone, hello) {
        const digits = orderPhoneDigits(phone);
        return digits ? '<div class="order-contact"><a class="admin-call-button" href="tel:+' + digits + '">' + ADMIN_CALL_ICON + ' Call</a><a class="admin-whatsapp-button" target="_blank" rel="noopener" href="https://wa.me/' + digits + "?text=" + encodeURIComponent(hello).replace(/'/g, "%27") + '">' + ADMIN_CHAT_ICON + " WhatsApp</a></div>" : "";
    };
    // One page: title, search, chips, table, "show more".
    const listPage = function(panel, options) {
        panel.innerHTML = "<h2>" + options.title + "</h2>" + (options.hint ? '<p class="page-hint">' + options.hint + "</p>" : "") + '<div data-top></div><div class="list-tools"><label class="till-search">' + icon(ICONS.search) + '<input type="search" placeholder="' + options.search + '" aria-label="' + options.search + '" autocomplete="off"></label></div><div class="till-chips" role="group" aria-label="Show"></div><div data-list><p class="shop-empty">Loading…</p></div><div class="till-more"></div>';
        const input = panel.querySelector("input");
        const chips = panel.querySelector(".till-chips");
        let filter = "";
        let limit = 40;
        const draw = function() {
            const words = wordsOf(input.value);
            const found = options.items().filter(function(item) { const text = options.text(item).toLowerCase(); return words.every(function(word) { return text.includes(word); }); });
            chips.innerHTML = [["", "All", function() { return true; }]].concat(options.filters).map(function(entry) { return '<button type="button" data-filter="' + entry[0] + '" aria-pressed="' + (entry[0] === filter) + '">' + entry[1] + " <b>" + found.filter(entry[2]).length + "</b></button>"; }).join("");
            const chosen = options.filters.find(function(entry) { return entry[0] === filter; });
            const shown = chosen ? found.filter(chosen[2]) : found;
            panel.querySelector("[data-list]").innerHTML = shown.length ? options.renderList ? options.renderList(shown.slice(0, limit)) : table(options.columns, shown.slice(0, limit).map(options.row), options.title, options.tableClass) : '<p class="shop-empty">' + (options.items().length ? "Nothing matches." : options.empty) + "</p>";
            const more = panel.querySelector(".till-more");
            more.replaceChildren();
            if (shown.length > limit) more.appendChild(showMoreButton(shown.length - limit, function() { limit += 80; draw(); }));
        };
        input.addEventListener("input", function() { limit = 40; draw(); });
        chips.addEventListener("click", function(event) { const chip = event.target.closest("button"); if (chip) { filter = chip.dataset.filter; limit = 40; draw(); } });
        onRow(panel.querySelector("[data-list]"), options.open);
        draw.filter = function(name) { filter = name; input.value = ""; limit = 40; };
        return draw;
    };
    window.raysAdmin.listPage = listPage;

    // ---------- Customers: everyone who ordered online, put together by phone number ----------
    const people = function() {
        const list = new Map();
        sharedOrders.forEach(function(order) {
            const key = orderPhoneDigits(order.customerPhone) || String(order.customerName).toLowerCase();
            // Orders come newest first, so the latest name and place are kept.
            const person = list.get(key) || { id: key, name: order.customerName, phone: order.customerPhone, place: order.customerLocation, email: order.customerEmail, last: order.createdAt, orders: [], spent: 0, open: 0 };
            person.orders.push(order);
            if (order.status === "Completed") person.spent += Number(order.total) || 0;
            if (order.status === "Pending" || order.status === "Processing") person.open++;
            list.set(key, person);
        });
        return Array.from(list.values());
    };
    const drawCustomers = listPage(document.getElementById("customers-panel"), {
        title: "Customers", hint: "Everyone who has ordered online.", search: "Search a name, phone or place", empty: "No customers yet. They appear here with their first order.",
        items: people, text: function(person) { return [person.name, person.phone, person.place].join(" "); },
        filters: [["again", "Ordered again", function(person) { return person.orders.length > 1; }], ["open", "Order open", function(person) { return person.open; }]],
        columns: [["Customer", "is-first-main"], ["Phone", "is-extra"], ["Orders", "is-extra"], ["Last order", "is-extra"], ["Bought for", "is-number"]],
        row: function(person) { return { id: person.id, label: "Open " + person.name, cells: ["<strong>" + escape(person.name) + "</strong><small>" + escape(person.place) + "</small>", escape(person.phone), person.orders.length + (person.open ? "<small>" + person.open + " open</small>" : ""), escape(timeText(person.last)), person.spent ? "<strong>" + money(person.spent) + "</strong>" : "<small>Nothing completed yet</small>"] }; },
        open: function(id) {
            const person = people().find(function(item) { return item.id === id; });
            show(person.name, person.orders.length + (person.orders.length === 1 ? " order" : " orders") + (person.spent ? " · bought for " + money(person.spent) : ""), "<section><p>" + escape(person.phone || "No phone") + "</p>" + (person.email ? "<p>" + escape(person.email) + "</p>" : "") + "<p>" + escape(person.place || "") + "</p>" + contact(person.phone, "Hello " + person.name + ", this is Ray's Enterprise.") + '</section><section class="side-list"><h3>Orders</h3>' + person.orders.map(function(order) {
                return '<button type="button" data-order="' + order.id + '"><span><strong>' + escape(order.orderNumber) + "</strong><small>" + escape(timeText(order.createdAt)) + "</small></span><span><strong>" + money(order.total) + "</strong>" + statusBadge(order.status || "Pending") + "</span></button>";
            }).join("") + "</section>");
        }
    });
    side.addEventListener("click", function(event) {
        const order = event.target.closest("[data-order]");
        if (order) { side.close(); openOrder(order.dataset.order); }
    });

    // ---------- Messages ----------
    let messages = [];
    let seen = 0; // what was new when the page was opened stays marked until it is opened again
    const isNew = function(item) { return new Date(item.created_at).getTime() > seen; };
    const drawMessages = listPage(document.getElementById("messages-inbox"), {
        title: "Messages", hint: "From the shop's Contact page. Reply with a call or on WhatsApp.", search: "Search a name or word", empty: "No messages yet.",
        items: function() { return messages; }, text: function(item) { return [item.customer_name, item.customer_phone, item.message].join(" "); },
        filters: [["new", "New", isNew]],
        columns: [["Customer", "is-first-main"], ["Message", "is-message"], ["Received", "is-when"]],
        row: function(item) { return { id: item.id, label: "Open the message of " + item.customer_name, cells: ["<strong>" + escape(item.customer_name) + "</strong><small>" + escape(item.customer_phone || "No phone") + "</small>", '<span class="one-line">' + escape(item.message) + "</span>", escape(timeText(item.created_at)) + (isNew(item) ? ' <span class="state state-pending">New</span>' : "")] }; },
        open: function(id) {
            const item = messages.find(function(message) { return String(message.id) === id; });
            show(item.customer_name, timeText(item.created_at), '<section><p class="side-message">' + escape(item.message) + "</p></section><section><p>" + escape(item.customer_phone || "No phone number. They were also asked to send it on WhatsApp.") + "</p>" + contact(item.customer_phone, "Hello " + item.customer_name + ", this is Ray's Enterprise. Thank you for your message.") + "</section>");
        }
    });
    document.addEventListener("admin:messages", function(event) { messages = event.detail.messages; seen = event.detail.seen; drawMessages(); });

    // ---------- Reviews ----------
    const reviewPanel = document.getElementById("feedback-inbox");
    let reviews = [];
    const rating = function(review) { return Math.min(5, Math.max(0, Math.round(Number(review.rating) || 0))); };
    const stars = function(number) { return '<span class="stars" role="img" aria-label="' + number + ' out of 5 stars"><span aria-hidden="true">' + "★".repeat(number) + "<i>" + "★".repeat(5 - number) + "</i></span></span>"; };
    const face = function(name) { return '<span class="review-face" style="background:' + ["#0f766e", "#b45309", "#8c4a32", "#3b5b92", "#6d4a8c"][name.length % 5] + '" aria-hidden="true">' + escape(name[0].toUpperCase()) + "</span>"; };
    const nameOf = function(review) { return String(review.name || "").trim() || "Customer"; };
    const productOf = function(review) { return products.find(function(item) { return String(item.name).toLowerCase() === String(review.product || "").toLowerCase(); }); };
    const drawReviewTable = listPage(reviewPanel, {
        title: "What customers say", search: "Search a name, product or word", empty: "No reviews yet. They appear here when customers write them in the shop.",
        items: function() { return reviews; }, text: function(review) { return [review.name, review.product, review.comment].join(" "); },
        filters: [["good", "4 and 5 stars", function(review) { return rating(review) >= 4; }], ["low", "3 stars or less", function(review) { return rating(review) <= 3; }]],
        columns: [["Customer", "is-first-main"], ["Review", "is-message"], ["Product", "is-extra"], ["Stars", "is-when"]],
        row: function(review) { return { id: review.id, label: "Open the review of " + nameOf(review), cells: ['<span class="with-face">' + face(nameOf(review)) + "<span><strong>" + escape(nameOf(review)) + "</strong><small>" + escape(review.date || "") + "</small></span></span>", '<span class="one-line">' + escape(review.comment) + "</span>", escape(niceName(review.product || "The shop in general")), stars(rating(review))] }; },
        open: function(id) {
            const review = reviews.find(function(item) { return String(item.id) === id; });
            const product = productOf(review);
            show(nameOf(review), review.date || "", "<section>" + stars(rating(review)) + '<p class="side-message">' + escape(review.comment) + '</p></section><section class="order-items"><div class="order-item">' + (product ? photoTile(product) : "") + "<div><strong>" + escape(niceName(review.product || "The shop in general")) + "</strong>" + (product ? "<span>" + money(window.raysAdmin.sellingPrice(product)) + "</span>" : "") + '</div></div></section><div class="drawer-actions for-managers"><button type="button" class="quiet-danger" data-delete-review="' + escape(review.id) + '">Delete review</button></div>');
        }
    });
    side.addEventListener("click", async function(event) {
        const button = event.target.closest("[data-delete-review]");
        if (!button) return;
        await deleteReview(button.dataset.deleteReview);
        if (!reviews.some(function(review) { return String(review.id) === button.dataset.deleteReview; })) side.close();
    });
    displayAdminReviews = async function() {
        try {
            const response = await fetch(getApiUrl() + "/api/reviews");
            if (!response.ok) throw new Error("Could not load the reviews.");
            reviews = await response.json();
        } catch (error) { return; }
        const top = reviewPanel.querySelector("[data-top]");
        const numbers = reviews.map(rating);
        const average = numbers.reduce(function(sum, number) { return sum + number; }, 0) / (numbers.length || 1);
        top.innerHTML = reviews.length ? '<div class="review-summary"><div><strong>' + average.toFixed(1) + "</strong>" + stars(Math.round(average)) + "<span>" + reviews.length + (reviews.length === 1 ? " review" : " reviews") + "</span></div><ul>" + [5, 4, 3, 2, 1].map(function(star) { const count = numbers.filter(function(number) { return number === star; }).length; return "<li><span>" + star + ' ★</span><i><b style="width:' + Math.round(count / numbers.length * 100) + '%"></b></i><span>' + count + "</span></li>"; }).join("") + "</ul></div>" : "";
        drawReviewTable();
    };

    document.addEventListener("admin:orders", drawCustomers);
    document.addEventListener("admin:view", function(event) {
        if (side.open) side.close();
        if (event.detail === "customers") drawCustomers();
        if (event.detail === "feedback" && adminToken) displayAdminReviews();
    });
}());

// In-shop sales, purchases, stock, reviews and reports.
// Uses products, adminRequest(), adminPhoto(), askAdmin(), showAdminMessage() and
// escapeAdminHtml() from admin.js and admin-ui.js.
(function setupShopPages() {
    const escape = escapeAdminHtml;
    const money = function(value) { return "KSh " + (Math.round((Number(value) || 0) * 100) / 100).toLocaleString("en-KE"); };
    const icon = function(path) { return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>'; };
    const ICONS = {
        search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500", zoom: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500M11 8v6M8 11h6",
        basket: "M4 9h16l-1.500 10h-13zM8 9l3-5M16 9l-3-5", close: "M6 6l12 12M18 6L6 18", download: "M12 4v11M7.500 11l4.500 4.500 4.500-4.500M5 20h14",
        check: "M5 12.500l4.500 4.500L19 7.500"
    };
    // The shop types most names in capitals; this is easier to read.
    const niceName = function(name) {
        const text = String(name || "").replace(/\s+/g, " ").trim();
        const letters = text.replace(/[^a-z]/gi, "");
        if (letters.replace(/[^A-Z]/g, "").length < letters.length * 0.6) return text;
        return text.toLowerCase().replace(/(^|[.(]\s*)([a-z])/g, function(match) { return match.toUpperCase(); });
    };
    const CATEGORIES = [["kitchenware", "Kitchenware"], ["electronics", "Electronics"], ["curtains", "Curtains & Curtain Rods"], ["bedding-and-linens", "Bedding & Linens"], ["carpets", "Carpets"], ["home-essentials", "Home Essentials"], ["home-decor-and-wall-decor", "Home Decor & Wall Decor"], ["mats-and-rugs", "Mats & Rugs"], ["flower-and-gardening", "Flower and Gardening"], ["bathroom", "Bathroom"], ["seat-covers", "Seat Covers"], ["gifts-and-packaging", "Gifts & Packaging"], ["storage-and-organization", "Storage & Organization"], ["cleaning-supplies", "Cleaning Supplies"], ["appliances", "Appliances"]];
    const categoryNames = new Map(CATEGORIES);
    const categoryName = function(slug) { return categoryNames.get(slug) || niceName(String(slug || "Other").replace(/-/g, " ").toUpperCase()); };
    // Some products were saved with the category's name instead of its short name.
    const categoryKey = function(slug) { return categoryName(slug).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim(); };
    // What a product sells for today: the sale price, when there is a real one.
    const isOnSale = function(product) { return Number(product.sale_price) > 0 && Number(product.sale_price) < Number(product.price); };
    const sellingPrice = function(product) { return Number(isOnSale(product) ? product.sale_price : product.price) || 0; };
    const findProduct = function(id) { return products.find(function(product) { return String(product.id) === String(id); }); };
    const matches = function(product, words) {
        const text = (product.name + " " + categoryName(product.category)).toLowerCase();
        return words.every(function(word) { return text.includes(word); });
    };
    const wordsOf = function(value) { return String(value || "").toLowerCase().split(/\s+/).filter(Boolean); };
    const todayNairobi = function(daysAgo) { return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - (daysAgo || 0) * 86400000)); };
    const dayText = function(day, options) { return new Date(day + "T12:00:00+03:00").toLocaleDateString("en-KE", Object.assign({ timeZone: "Africa/Nairobi", day: "numeric", month: "short" }, options)); };
    const timeText = function(value) { return new Date(value).toLocaleString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
    const newRequestId = function() { return Date.now().toString(36) + Math.random().toString(36).slice(2); };
    const getJson = async function(path, options) {
        const response = await adminRequest(path, options);
        if (!response) throw new Error("Please sign in again.");
        return response.status === 204 ? null : response.json();
    };
    let currentView = "dashboard";
    window.raysAdmin = { lowStock: 3 };

    // A product photo, with a coloured tile and first letters until it loads (or when there is none).
    const TILE_COLOURS = ["#dcefe9", "#fbe6c5", "#f6d9cf", "#dfe6f5", "#e9e1f3", "#e4edd3"];
    const photoTile = function(product, width) {
        const name = niceName(product.name);
        const colour = TILE_COLOURS[Math.abs(Number(product.id) || name.length) % TILE_COLOURS.length];
        const photo = adminPhoto(product, width || 400);
        return '<span class="photo-tile" style="background:' + colour + '"><span aria-hidden="true">' + escape(name.replace(/[^a-z0-9 ]/gi, "").split(" ").filter(Boolean).slice(0, 2).map(function(word) { return word[0]; }).join("").toUpperCase()) + "</span>" +
            (photo ? '<img src="' + escape(photo) + '" alt="" loading="lazy" decoding="async" onload="this.classList.add(\'is-ready\')" onerror="this.remove()">' : "") + "</span>";
    };

    // ---------- Buying prices (only for a signed-in admin) ----------
    let costs = {};
    let costsLoaded = false;
    const loadCosts = async function() {
        costs = await getJson("/api/admin/costs");
        costsLoaded = true;
    };

    // ---------- Large photo ----------
    const photoDialog = document.createElement("dialog");
    photoDialog.className = "photo-dialog";
    document.body.appendChild(photoDialog);
    photoDialog.addEventListener("click", function(event) { if (event.target === photoDialog) photoDialog.close(); });
    const showPhotos = window.raysAdmin.showPhotos = function(product, addLabel, onAdd) {
        const photos = getProductImages(product);
        let index = 0;
        const draw = function() {
            const photo = photos[index] || "";
            const place = (product.images || []).indexOf(photo);
            const src = /\/images\/\d+\?v=/.test(photo) ? photo + "&w=1200" : place >= 0 && /^https?:/.test(photo) ? getApiUrl() + "/api/products/" + encodeURIComponent(product.id) + "/images/" + place + "?v=" + encodeURIComponent(photo.slice(-40)) + "&w=1200" : photo;
            photoDialog.innerHTML = '<button type="button" class="photo-dialog-close" aria-label="Close">' + icon(ICONS.close) + "</button>" +
                '<div class="photo-dialog-picture">' + photoTile({ id: product.id, name: product.name, images: [] }) + (src ? '<img src="' + escape(src) + '" alt="' + escape(niceName(product.name)) + '" onerror="this.remove()">' : "") +
                (photos.length > 1 ? '<button type="button" class="photo-dialog-turn is-previous" aria-label="Previous photo">‹</button><button type="button" class="photo-dialog-turn is-next" aria-label="Next photo">›</button><span class="photo-dialog-count">' + (index + 1) + " / " + photos.length + "</span>" : "") + "</div>" +
                '<div class="photo-dialog-text"><h2>' + escape(niceName(product.name)) + "</h2><p><strong>" + (sellingPrice(product) ? money(sellingPrice(product)) : "No price yet") + "</strong>" + (isOnSale(product) ? " <s>" + money(product.price) + "</s>" : "") + " · " + (Number(product.stock) || 0) + " in stock</p>" +
                (Array.isArray(product.colors) && product.colors.length ? "<p>Colours: " + escape(product.colors.map(niceName).join(", ")) + "</p>" : "") +
                (product.description ? '<p class="photo-dialog-words">' + escape(product.description) + "</p>" : "") +
                (onAdd ? '<button type="button" class="till-primary">' + escape(addLabel) + "</button>" : "") + "</div>";
            photoDialog.querySelector(".photo-dialog-close").addEventListener("click", function() { photoDialog.close(); });
            photoDialog.querySelector(".till-primary")?.addEventListener("click", function() { onAdd(); photoDialog.close(); });
            photoDialog.querySelector(".is-previous")?.addEventListener("click", function() { index = (index - 1 + photos.length) % photos.length; draw(); });
            photoDialog.querySelector(".is-next")?.addEventListener("click", function() { index = (index + 1) % photos.length; draw(); });
        };
        draw();
        photoDialog.showModal();
    };

    // ---------- The counter: pictures on one side, the list being made on the other ----------
    // Used for in-shop sales and for purchases.
    function createCounter(root, settings) {
        root.innerHTML = '<div class="till">' +
            '<div class="till-shop"><h2>' + escape(settings.title) + "</h2>" +
            '<label class="till-search">' + icon(ICONS.search) + '<input type="search" placeholder="Search a product" aria-label="Search a product" autocomplete="off" enterkeyhint="search"></label>' +
            '<div class="till-chips" role="group" aria-label="Categories"></div><div class="till-grid" aria-live="polite"></div><div class="till-more"></div></div>' +
            '<button type="button" class="till-open" hidden></button>' +
            '<aside class="till-basket" aria-label="' + escape(settings.basketTitle) + '"><header><h3>' + escape(settings.basketTitle) + '</h3><button type="button" class="till-clear" hidden>Clear</button><button type="button" class="till-close" aria-label="Close">' + icon(ICONS.close) + "</button></header>" +
            '<div class="till-lines"></div><form class="till-form" hidden novalidate>' + settings.fields + '<p class="till-total"><span>Total</span><strong></strong></p><p class="till-message" role="alert" hidden></p><button type="submit" class="till-primary"></button></form></aside></div>';
        const search = root.querySelector(".till-search input");
        const chips = root.querySelector(".till-chips");
        const grid = root.querySelector(".till-grid");
        const more = root.querySelector(".till-more");
        const lines = root.querySelector(".till-lines");
        const form = root.querySelector(".till-form");
        const open = root.querySelector(".till-open");
        const message = root.querySelector(".till-message");
        const basketPanel = root.querySelector(".till-basket");
        const STEP = 30;
        let category = "";
        let limit = STEP;
        let requestId = newRequestId();
        let basket = [];
        try { basket = JSON.parse(sessionStorage.getItem(settings.key) || "[]"); } catch (error) { /* start empty */ }

        const keep = function() { try { sessionStorage.setItem(settings.key, JSON.stringify(basket)); } catch (error) { /* storage blocked */ } };
        const lineOf = function(id) { return basket.find(function(line) { return String(line.id) === String(id); }); };
        const total = function() { return basket.reduce(function(sum, line) { return sum + line.quantity * (Number(line.price) || 0); }, 0); };
        const count = function() { return basket.reduce(function(sum, line) { return sum + line.quantity; }, 0); };
        const setOpen = function(isOpen) { root.querySelector(".till").classList.toggle("is-basket-open", isOpen); document.body.classList.toggle("till-basket-open", isOpen); };
        const setMessage = function(text) { message.textContent = text || ""; message.hidden = !text; };

        const add = function(product) {
            const line = lineOf(product.id);
            if (line) line.quantity++;
            else basket.push({ id: String(product.id), quantity: 1, price: settings.priceOf(product) });
            changed();
        };
        // Numbers and totals only, so typing in a box is never interrupted.
        const drawTotals = function() {
            form.querySelector(".till-total strong").textContent = money(total());
            form.querySelector("button[type=submit]").textContent = settings.saveLabel + " · " + money(total());
            open.hidden = !basket.length;
            open.innerHTML = icon(ICONS.basket) + "<span>" + count() + (count() === 1 ? " item" : " items") + "</span><strong>" + money(total()) + "</strong>";
            root.querySelector(".till-clear").hidden = !basket.length;
            basket.forEach(function(line) { const sum = lines.querySelector('[data-line="' + line.id + '"] .till-line-total'); if (sum) sum.textContent = money(line.quantity * (Number(line.price) || 0)); });
            if (settings.onTotal) settings.onTotal(form, total());
        };
        const drawBadges = function() {
            grid.querySelectorAll("[data-item]").forEach(function(tile) {
                const line = lineOf(tile.dataset.item);
                tile.classList.toggle("is-chosen", Boolean(line));
                tile.querySelector(".till-item-count").textContent = line ? line.quantity : "";
            });
        };
        const drawLines = function() {
            basket = basket.filter(function(line) { return !products.length || findProduct(line.id); });
            form.hidden = !basket.length;
            lines.innerHTML = basket.length ? basket.map(function(line) {
                const product = findProduct(line.id) || { id: line.id, name: "Product", images: [] };
                const short = settings.checkStock && line.quantity > (Number(product.stock) || 0);
                return '<div class="till-line" data-line="' + escape(line.id) + '">' + photoTile(product) + '<div class="till-line-text"><strong>' + escape(niceName(product.name)) + "</strong>" +
                    '<label>' + escape(settings.priceLabel) + ' <input type="number" inputmode="decimal" min="0" step="any" value="' + escape(line.price) + '" aria-label="' + escape(settings.priceLabel + " of " + niceName(product.name)) + '"></label>' +
                    (short ? '<small class="till-short">Only ' + (Number(product.stock) || 0) + " in stock</small>" : "") + "</div>" +
                    '<div class="till-line-side"><span class="till-line-total"></span><span class="stepper"><button type="button" data-step="-1" aria-label="One less">−</button><input type="number" inputmode="numeric" min="1" step="1" value="' + line.quantity + '" aria-label="Quantity of ' + escape(niceName(product.name)) + '"><button type="button" data-step="1" aria-label="One more">+</button></span></div></div>';
            }).join("") : '<div class="till-empty">' + icon(ICONS.basket) + "<p>" + escape(settings.emptyText) + "</p></div>";
        };
        const changed = function() { setMessage(""); keep(); drawLines(); drawTotals(); drawBadges(); };

        const drawGrid = function() {
            const words = wordsOf(search.value);
            const found = products.filter(function(product) { return (!category || categoryKey(product.category) === category) && matches(product, words); });
            // With a photo and in stock first.
            const rank = function(product) { return (Number(product.stock) > 0 || !settings.checkStock ? 0 : 2) + (getProductImages(product).length ? 0 : 1); };
            found.sort(function(a, b) { return rank(a) - rank(b); });
            grid.innerHTML = found.slice(0, limit).map(function(product) {
                const stock = Number(product.stock) || 0;
                const name = escape(niceName(product.name));
                return '<div class="till-item' + (stock ? "" : " is-out") + '" data-item="' + escape(product.id) + '"><button type="button" class="till-item-add" aria-label="Add ' + name + '">' + photoTile(product) +
                    '<span class="till-item-stock' + (stock <= window.raysAdmin.lowStock ? " is-low" : "") + '">' + (stock ? stock + " left" : "None left") + '</span><span class="till-item-name">' + name + '</span><span class="till-item-price">' + escape(settings.tilePrice(product)) + '</span></button><span class="till-item-count" aria-hidden="true"></span><button type="button" class="till-item-zoom" aria-label="See photos of ' + name + '">' + icon(ICONS.zoom) + "</button></div>";
            }).join("") || '<p class="till-none">' + (products.length ? "No product matches. Try a shorter word." : "Loading products…") + "</p>";
            more.replaceChildren();
            if (found.length > limit) more.appendChild(showMoreButton(found.length - limit, function() { limit += STEP * 2; drawGrid(); }));
            drawBadges();
        };
        const drawChips = function() {
            const counts = new Map();
            products.forEach(function(product) { const key = categoryKey(product.category); const entry = counts.get(key) || [0, categoryName(product.category)]; entry[0]++; counts.set(key, entry); });
            const list = Array.from(counts).sort(function(a, b) { return b[1][0] - a[1][0]; });
            chips.innerHTML = [["", "All"]].concat(list.map(function(entry) { return [entry[0], entry[1][1]]; })).map(function(entry) {
                return '<button type="button" data-category="' + escape(entry[0]) + '" aria-pressed="' + (entry[0] === category) + '">' + escape(entry[1]) + "</button>";
            }).join("");
        };

        chips.addEventListener("click", function(event) {
            const chip = event.target.closest("button");
            if (!chip) return;
            category = chip.dataset.category; limit = STEP;
            chips.querySelectorAll("button").forEach(function(item) { item.setAttribute("aria-pressed", String(item === chip)); });
            drawGrid();
        });
        search.addEventListener("input", function() { limit = STEP; drawGrid(); });
        // Enter adds the product when the search leaves just one.
        search.addEventListener("keydown", function(event) {
            if (event.key !== "Enter") return;
            event.preventDefault();
            const tiles = grid.querySelectorAll("[data-item]");
            if (tiles.length === 1) { add(findProduct(tiles[0].dataset.item)); search.select(); }
        });
        grid.addEventListener("click", function(event) {
            const tile = event.target.closest("[data-item]");
            const product = tile && findProduct(tile.dataset.item);
            if (!product) return;
            if (event.target.closest(".till-item-zoom")) showPhotos(product, settings.addLabel, function() { add(product); });
            else if (event.target.closest(".till-item-add")) add(product);
        });
        lines.addEventListener("click", function(event) {
            const step = event.target.closest("[data-step]");
            if (!step) return;
            const line = lineOf(step.closest("[data-line]").dataset.line);
            line.quantity += Number(step.dataset.step);
            if (line.quantity < 1) basket = basket.filter(function(item) { return item !== line; });
            changed();
        });
        lines.addEventListener("input", function(event) {
            const line = lineOf(event.target.closest("[data-line]")?.dataset.line);
            if (!line) return;
            if (event.target.closest(".stepper")) line.quantity = Math.max(1, Math.floor(Number(event.target.value) || 1));
            else line.price = event.target.value;
            setMessage(""); keep(); drawTotals(); drawBadges();
        });
        lines.addEventListener("change", changed);
        form.addEventListener("input", function() { if (settings.onTotal) settings.onTotal(form, total()); });
        open.addEventListener("click", function() { setOpen(true); });
        root.querySelector(".till-close").addEventListener("click", function() { setOpen(false); });
        root.querySelector(".till-clear").addEventListener("click", async function() {
            if (!await askAdmin({ title: "Clear this list?", yes: "Clear it", no: "Keep it", danger: true })) return;
            basket = []; requestId = newRequestId(); changed(); setOpen(false);
        });
        form.addEventListener("submit", async function(event) {
            event.preventDefault();
            const button = form.querySelector("button[type=submit]");
            if (button.disabled) return;
            const wrong = settings.check(basket, form);
            if (wrong) { setMessage(wrong); return; }
            button.disabled = true; button.textContent = "Saving…";
            try {
                const saved = await settings.save(basket, form, requestId);
                const sum = total();
                basket = []; requestId = newRequestId(); form.reset(); changed(); setOpen(false);
                loadAdminProducts();
                settings.done(saved, sum);
            } catch (error) {
                setMessage(error.message || "Could not save. Please try again.");
            } finally {
                button.disabled = false; drawTotals();
            }
        });
        const refresh = function() { drawChips(); drawGrid(); drawLines(); drawTotals(); };
        refresh();
        return { refresh: refresh, close: function() { setOpen(false); }, count: function() { return basket.length; }, fill: function(list) { basket = list; requestId = newRequestId(); changed(); } };
    }

    // Who served is typed once on this device and remembered.
    const SERVER_KEY = "rays-admin-served-by";
    const savedServer = function() { try { return localStorage.getItem(SERVER_KEY) || ""; } catch (error) { return ""; } };
    const payWith = function(name) {
        return '<fieldset class="till-pay"><legend>' + escape(name) + "</legend>" + ["Cash", "M-Pesa", "Card", "Other"].map(function(method, index) {
            return '<label><input type="radio" name="payment" value="' + method + '"' + (index ? "" : " checked") + "><span>" + method + "</span></label>";
        }).join("") + "</fieldset>";
    };

    // ---------- In-shop sale ----------
    const saleCounter = createCounter(document.getElementById("offline-sale-section"), {
        key: "rays-sale-basket", title: "New in-shop sale", basketTitle: "This sale", addLabel: "Add to this sale", saveLabel: "Save sale", checkStock: true,
        priceLabel: "Price each", emptyText: "Tap a picture to add it.",
        priceOf: sellingPrice,
        tilePrice: function(product) { return sellingPrice(product) ? money(sellingPrice(product)) : "No price yet"; },
        fields: payWith("Paid with") +
            '<label>Served by (optional) <input name="servedBy" autocomplete="off" maxlength="200" value="' + escape(savedServer()) + '"></label><div class="till-change"><label>Cash received <input type="number" name="received" inputmode="decimal" min="0" step="any"></label><output name="change"></output></div>' +
            '<details><summary>Customer details (optional)</summary><label>Name <input name="customerName" autocomplete="off" maxlength="200"></label><label>Phone <input name="customerPhone" type="tel" autocomplete="off" maxlength="80"></label><label>Notes <textarea name="notes" rows="2" maxlength="1000"></textarea></label></details>',
        onTotal: function(form, sum) {
            const cash = form.elements.payment.value === "Cash";
            form.querySelector(".till-change").hidden = !cash;
            const received = form.elements.received.value;
            const change = Number(received) - sum;
            form.elements.change.textContent = !received ? "" : change >= 0 ? "Change: " + money(change) : money(-change) + " short";
            form.elements.change.classList.toggle("is-short", change < 0);
        },
        check: function(basket) {
            const free = basket.find(function(line) { return !(Number(line.price) > 0); });
            return free ? "Enter a price for " + niceName(findProduct(free.id)?.name) + "." : "";
        },
        save: function(basket, form, requestId) {
            const servedBy = form.elements.servedBy.value.trim();
            form.elements.servedBy.defaultValue = servedBy;
            try { localStorage.setItem(SERVER_KEY, servedBy); } catch (error) { /* only for now */ }
            return getJson("/api/offline-sales", { method: "POST", body: JSON.stringify({
                items: basket.map(function(line) { return { productId: Number(line.id), quantity: line.quantity, unitPrice: Number(line.price) }; }),
                paymentMethod: form.elements.payment.value, customerName: form.elements.customerName.value, customerPhone: form.elements.customerPhone.value, notes: form.elements.notes.value, servedBy: servedBy, clientRequestId: requestId
            }) });
        },
        done: function(sale) { window.raysAdmin.showReceipt(sale.receipt, true); }
    });

    // ---------- Purchases ----------
    const purchasesPanel = document.getElementById("purchases-panel");
    purchasesPanel.innerHTML = '<div class="shop-tabs" role="tablist" aria-label="Purchases"><button type="button" role="tab" data-tab="new" aria-selected="true">New purchase</button><button type="button" role="tab" data-tab="past" aria-selected="false">Past purchases</button></div><div data-panel="new"></div><div data-panel="past" hidden></div>';
    const purchaseCounter = createCounter(purchasesPanel.querySelector('[data-panel="new"]'), {
        key: "rays-purchase-basket", title: "Goods you bought for the shop", basketTitle: "This purchase", addLabel: "Add to this purchase", saveLabel: "Save purchase", checkStock: false,
        priceLabel: "Buying price each", emptyText: "Tap what you bought. Saving adds it to stock.",
        priceOf: function(product) { return costs[product.id] ?? ""; },
        tilePrice: function(product) { return costs[product.id] === undefined ? "No buying price" : "Bought at " + money(costs[product.id]); },
        fields: '<label>Supplier <input name="supplier" autocomplete="off" maxlength="160" list="supplier-names"></label><datalist id="supplier-names"></datalist><label>Day bought <input type="date" name="purchasedOn" required></label>' + payWith("Paid with") + '<details><summary>Notes (optional)</summary><label>Notes <textarea name="notes" rows="2" maxlength="1000"></textarea></label></details>',
        onTotal: function(form) {
            form.elements.purchasedOn.max = todayNairobi();
            if (!form.elements.purchasedOn.value) form.elements.purchasedOn.value = todayNairobi();
        },
        check: function(basket) {
            const free = basket.find(function(line) { return line.price === "" || !(Number(line.price) >= 0); });
            return free ? "Enter what you paid for each " + niceName(findProduct(free.id)?.name) + "." : "";
        },
        save: function(basket, form, requestId) {
            return getJson("/api/purchases", { method: "POST", body: JSON.stringify({
                items: basket.map(function(line) { return { productId: Number(line.id), quantity: line.quantity, unitCost: Number(line.price) }; }),
                supplier: form.elements.supplier.value, purchasedOn: form.elements.purchasedOn.value, paymentMethod: form.elements.payment.value, notes: form.elements.notes.value, clientRequestId: requestId
            }) });
        },
        done: function(purchase, sum) { showAdminMessage("Purchase saved: " + money(sum) + ". The stock is updated."); loadCosts().then(function() { purchaseCounter.refresh(); }); loadPurchases(); }
    });
    const pastPurchases = purchasesPanel.querySelector('[data-panel="past"]');
    const loadPurchases = async function() {
        try {
            const list = await getJson("/api/purchases");
            document.getElementById("supplier-names").innerHTML = Array.from(new Set(list.map(function(purchase) { return purchase.supplier; }).filter(Boolean))).map(function(name) { return '<option value="' + escape(name) + '">'; }).join("");
            pastPurchases.innerHTML = "<h2>Past purchases</h2>" + (list.length ? list.map(function(purchase) {
                return '<article class="record"><header><div><strong>' + escape(purchase.supplier || "Supplier not named") + "</strong><span>" + escape(dayText(purchase.purchased_on, { year: "numeric" })) + " · " + escape(purchase.payment_method) + "</span></div><b>" + money(purchase.total) + "</b></header><ul>" +
                    purchase.items.map(function(item) { return "<li><span>" + escape(niceName(item.name)) + " × " + item.quantity + "</span><span>" + money(item.unitCost) + " each</span></li>"; }).join("") + "</ul>" + (purchase.notes ? "<p>" + escape(purchase.notes) + "</p>" : "") +
                    '<button type="button" class="quiet-danger" data-undo="' + purchase.id + '">Undo this purchase</button></article>';
            }).join("") : '<p class="shop-empty">No purchases yet.</p>');
        } catch (error) { pastPurchases.innerHTML = "<p>" + escape(error.message) + "</p>"; }
    };
    pastPurchases.addEventListener("click", async function(event) {
        const button = event.target.closest("[data-undo]");
        if (!button || !await askAdmin({ title: "Undo this purchase?", body: "It is removed and the goods are taken out of stock again.", yes: "Undo it", no: "Keep it", danger: true })) return;
        try { await getJson("/api/purchases/" + button.dataset.undo, { method: "DELETE" }); showAdminMessage("Purchase removed."); loadPurchases(); loadAdminProducts(); } catch (error) { showAdminMessage(error.message, "error"); }
    });
    purchasesPanel.querySelector(".shop-tabs").addEventListener("click", function(event) {
        const tab = event.target.closest("[data-tab]");
        if (!tab) return;
        purchasesPanel.querySelectorAll("[data-tab]").forEach(function(item) { item.setAttribute("aria-selected", String(item === tab)); });
        purchasesPanel.querySelectorAll("[data-panel]").forEach(function(panel) { panel.hidden = panel.dataset.panel !== tab.dataset.tab; });
        purchaseCounter.close();
    });

    // ---------- Stock ----------
    const stockPanel = document.getElementById("inventory-workspace");
    stockPanel.innerHTML = '<h2>Stock</h2><label class="till-search">' + icon(ICONS.search) + '<input type="search" placeholder="Search a product" aria-label="Search a product" autocomplete="off"></label><div class="till-chips" role="group" aria-label="Show"></div><div class="stock-list"></div><div class="till-more"></div>';
    const stockSearch = stockPanel.querySelector("input");
    const stockList = stockPanel.querySelector(".stock-list");
    const STOCK_FILTERS = [
        ["all", "All", function() { return true; }],
        ["low", "Low", function(product) { return product.stock > 0 && product.stock <= window.raysAdmin.lowStock; }],
        ["out", "Finished", function(product) { return !(product.stock > 0); }],
        ["cost", "No buying price", function(product) { return costs[product.id] === undefined; }]
    ];
    let stockFilter = "all";
    let stockLimit = 24;
    const renderStock = function() {
        if (!stockPanel.contains(document.activeElement) || document.activeElement === stockSearch || document.activeElement.closest(".till-chips, .till-more")) drawStock();
    };
    const drawStock = function() {
        stockPanel.querySelector(".till-chips").innerHTML = STOCK_FILTERS.map(function(filter) {
            return '<button type="button" data-filter="' + filter[0] + '" aria-pressed="' + (filter[0] === stockFilter) + '">' + filter[1] + " <b>" + products.filter(filter[2]).length + "</b></button>";
        }).join("");
        const words = wordsOf(stockSearch.value);
        const found = products.filter(STOCK_FILTERS.find(function(filter) { return filter[0] === stockFilter; })[2]).filter(function(product) { return matches(product, words); });
        stockList.innerHTML = found.slice(0, stockLimit).map(function(product) {
            const stock = Number(product.stock) || 0;
            const name = escape(niceName(product.name));
            return '<form class="stock-card" data-stock="' + escape(product.id) + '">' + photoTile(product) + '<div class="stock-card-text"><strong>' + name + "</strong><span>" + escape(categoryName(product.category)) + " · sells at " + (sellingPrice(product) ? money(sellingPrice(product)) : "no price yet") + '</span><span class="stock-state ' + (stock ? stock <= window.raysAdmin.lowStock ? "is-low" : "" : "is-out") + '">' + (stock ? stock <= window.raysAdmin.lowStock ? "Low stock" : "In stock" : "Finished") + "</span></div>" +
                '<div class="stock-card-edit"><label>Buying price<input type="number" name="cost" inputmode="decimal" min="0" step="any" value="' + escape(costs[product.id] ?? "") + '" aria-label="Buying price of ' + name + '"></label><div><span>In stock</span><span class="stepper"><button type="button" data-step="-1" aria-label="One less">−</button><input type="number" name="stock" inputmode="numeric" min="0" step="1" value="' + stock + '" aria-label="Stock of ' + name + '"><button type="button" data-step="1" aria-label="One more">+</button></span></div><button type="submit" class="stock-save" disabled>Save</button></div></form>';
        }).join("") || '<p class="shop-empty">' + (products.length ? "Nothing here." : "Loading products…") + "</p>";
        const more = stockPanel.querySelector(".till-more");
        more.replaceChildren();
        if (found.length > stockLimit) more.appendChild(showMoreButton(found.length - stockLimit, function() { stockLimit += 48; drawStock(); }));
    };
    const stockChanged = function(card) {
        const product = findProduct(card.dataset.stock);
        const cost = card.elements.cost.value;
        card.querySelector(".stock-save").disabled = card.elements.stock.value === String(Number(product?.stock) || 0) && cost === String(costs[card.dataset.stock] ?? "");
    };
    stockSearch.addEventListener("input", function() { stockLimit = 24; drawStock(); });
    stockPanel.querySelector(".till-chips").addEventListener("click", function(event) { const chip = event.target.closest("button"); if (chip) { stockFilter = chip.dataset.filter; stockLimit = 24; drawStock(); } });
    stockList.addEventListener("input", function(event) { stockChanged(event.target.form); });
    stockList.addEventListener("click", function(event) {
        const step = event.target.closest("[data-step]");
        if (!step) return;
        const card = step.closest("form");
        card.elements.stock.value = Math.max(0, (Math.floor(Number(card.elements.stock.value)) || 0) + Number(step.dataset.step));
        stockChanged(card);
    });
    stockList.addEventListener("submit", async function(event) {
        event.preventDefault();
        const card = event.target;
        const id = card.dataset.stock;
        const stock = Number(card.elements.stock.value);
        const cost = card.elements.cost.value;
        if (card.elements.stock.value === "" || !Number.isInteger(stock) || stock < 0) { showAdminMessage("Enter a whole number for the stock.", "error"); return; }
        const button = card.querySelector(".stock-save");
        button.disabled = true; button.textContent = "Saving…";
        try {
            const saved = await getJson("/api/products/" + id + "/stock", { method: "PATCH", body: JSON.stringify({ stock: stock, costPrice: cost === "" ? null : Number(cost) }) });
            const product = findProduct(id);
            if (product) product.stock = saved.stock;
            if (saved.costPrice === null) delete costs[id]; else costs[id] = saved.costPrice;
            const state = card.querySelector(".stock-state");
            state.textContent = saved.stock ? saved.stock <= window.raysAdmin.lowStock ? "Low stock" : "In stock" : "Finished";
            state.className = "stock-state " + (saved.stock ? saved.stock <= window.raysAdmin.lowStock ? "is-low" : "" : "is-out");
            button.textContent = "Saved";
            setTimeout(function() { button.textContent = "Save"; }, 1600);
            updateDashboard();
        } catch (error) { button.disabled = false; button.textContent = "Save"; showAdminMessage(error.message, "error"); }
    });
    window.renderInventory = drawStock;

    // ---------- Reports ----------
    const reportPanel = document.getElementById("reports-panel");
    const PERIODS = {
        today: ["Today", function() { return [todayNairobi(), todayNairobi()]; }],
        yesterday: ["Yesterday", function() { return [todayNairobi(1), todayNairobi(1)]; }],
        week: ["Last 7 days", function() { return [todayNairobi(6), todayNairobi()]; }],
        month: ["This month", function() { return [todayNairobi().slice(0, 8) + "01", todayNairobi()]; }],
        last: ["Last month", function() { const end = new Date(todayNairobi().slice(0, 8) + "01T12:00:00Z"); end.setUTCDate(0); const day = end.toISOString().slice(0, 10); return [day.slice(0, 8) + "01", day]; }],
        custom: ["Choose days", null]
    };
    const KINDS = { sales: "Sales", profit: "Profit", purchases: "Purchases", stock: "Stock" };
    let period = "month";
    let kind = "sales";
    let report = null;
    reportPanel.innerHTML = '<h2>Reports</h2><div class="till-chips" role="group" aria-label="Days">' + Object.entries(PERIODS).map(function(entry) { return '<button type="button" data-period="' + entry[0] + '" aria-pressed="' + (entry[0] === period) + '">' + entry[1][0] + "</button>"; }).join("") + "</div>" +
        '<form class="report-days" hidden><label>From <input type="date" name="from" required></label><label>To <input type="date" name="to" required></label><button type="submit" class="till-primary">Show</button></form>' +
        '<div class="shop-tabs" role="tablist" aria-label="Report">' + Object.entries(KINDS).map(function(entry) { return '<button type="button" role="tab" data-kind="' + entry[0] + '" aria-selected="' + (entry[0] === kind) + '">' + entry[1] + "</button>"; }).join("") + "</div>" +
        '<div class="report-downloads"><button type="button" data-download="pdf">' + icon(ICONS.download) + 'PDF</button><button type="button" data-download="csv">' + icon(ICONS.download) + 'Excel</button></div><div class="report-body" aria-live="polite"></div>';
    const reportBody = reportPanel.querySelector(".report-body");
    const reportDays = reportPanel.querySelector(".report-days");

    const barChart = function(days) {
        let bars = days.map(function(day) { return { label: dayText(day.day), short: days.length > 10 ? String(Number(day.day.slice(8))) : dayText(day.day, { weekday: "short", day: undefined, month: undefined }), total: day.total, count: day.count }; });
        if (days.length > 31) {
            const months = new Map();
            days.forEach(function(day) { const key = day.day.slice(0, 7); const month = months.get(key) || { label: dayText(key + "-01", { day: undefined, year: "numeric" }), short: dayText(key + "-01", { day: undefined }), total: 0, count: 0 }; month.total += day.total; month.count += day.count; months.set(key, month); });
            bars = Array.from(months.values());
        }
        const highest = Math.max.apply(null, bars.map(function(bar) { return bar.total; }).concat([1]));
        return '<div class="bar-chart" role="img" aria-label="Sales for each ' + (days.length > 31 ? "month" : "day") + ". Highest: " + money(highest === 1 ? 0 : highest) + '">' + bars.map(function(bar, index) {
            const showLabel = bars.length <= 16 || index % Math.ceil(bars.length / 10) === 0;
            return '<span title="' + escape(bar.label + ": " + money(bar.total) + " from " + bar.count + (bar.count === 1 ? " sale" : " sales")) + '">' + (bars.length <= 7 ? "<em>" + (bar.total ? bar.total.toLocaleString("en-KE") : "") + "</em>" : "") + '<i style="height:' + Math.max(bar.total ? 3 : 0, Math.round(bar.total / highest * 100)) + '%"></i><small>' + (showLabel ? escape(bar.short) : "") + "</small></span>";
        }).join("") + "</div>";
    };

    // One description of each report, used for the screen, the PDF and the Excel file.
    const describe = function() {
        const days = report.from === report.to ? dayText(report.from, { year: "numeric" }) : dayText(report.from, { year: "numeric" }) + " to " + dayText(report.to, { year: "numeric" });
        const totals = report.totals;
        if (kind === "sales") return {
            title: "Sales report", days: days, chart: true, empty: "No sales in these days.",
            facts: [["Total sales", money(totals.sales)], ["Sales made", totals.count], ["In the shop", money(totals.inShop)], ["Online", money(totals.online)]].concat(totals.delivery ? [["Part of it for delivery", money(totals.delivery)]] : [],Object.entries(report.payments).map(function(entry) { return [entry[0], money(entry[1])]; })),
            note: "Online orders count on the day they are marked Completed.",
            columns: [["Date", 15], ["Sale", 16], ["Customer", 20], ["Items", 31], ["Total (KSh)", 18, true]],
            open: report.sales, hint: "Tap a sale to see its receipt.",
            rows: report.sales.map(function(sale) { return [timeText(sale.at), sale.reference, sale.customer, sale.items.map(function(item) { return niceName(item.name) + " x" + item.quantity; }).join(", "), sale.total]; })
        };
        if (kind === "profit") return {
            title: "Profit report", days: days, empty: "Nothing sold in these days.",
            facts: [["Profit", money(totals.profit)], ["From sales of", money(totals.costKnownSales)], ["The goods cost", money(totals.cost)], ["Not counted yet", money(totals.costUnknownSales)]],
            note: totals.costUnknownSales ? "“Not counted yet” are sales of goods that had no buying price when they were sold. Add buying prices under Stock or Purchases to count new sales. Rent, transport and other costs are not included." : "Rent, transport and other costs are not included.",
            columns: [["Product", 40], ["Sold", 10, true], ["Sales (KSh)", 17, true], ["Cost (KSh)", 16, true], ["Profit (KSh)", 17, true]],
            rows: report.products.map(function(product) { const known = product.costKnownSales > 0 || product.cost > 0; return [niceName(product.name), product.quantity, product.total, known ? product.cost : "?", known ? product.costKnownSales - product.cost : "?"]; })
        };
        if (kind === "purchases") return {
            title: "Purchases report", days: days, empty: "No purchases in these days.",
            facts: [["Money spent", money(report.purchasesTotal)], ["Purchases", report.purchases.length], ["Suppliers", new Set(report.purchases.map(function(purchase) { return purchase.supplier; }).filter(Boolean)).size]],
            columns: [["Date", 15], ["Supplier", 20], ["Paid with", 12], ["Items", 35], ["Total (KSh)", 18, true]],
            rows: report.purchases.map(function(purchase) { return [dayText(purchase.purchased_on, { year: "numeric" }), purchase.supplier || "Not named", purchase.payment_method, purchase.items.map(function(item) { return niceName(item.name) + " x" + item.quantity; }).join(", "), purchase.total]; })
        };
        const priced = products.filter(function(product) { return costs[product.id] !== undefined; });
        const sum = function(list, value) { return list.reduce(function(result, product) { return result + (Number(product.stock) || 0) * value(product); }, 0); };
        return {
            title: "Stock report", days: "Today, " + dayText(todayNairobi(), { year: "numeric" }), empty: "No products.",
            facts: [["Would sell for", money(sum(products, sellingPrice))], ["Cost to buy", money(sum(priced, function(product) { return costs[product.id]; }))], ["Running low", products.filter(STOCK_FILTERS[1][2]).length], ["Finished", products.filter(STOCK_FILTERS[2][2]).length]],
            note: priced.length < products.length ? "“Cost to buy” counts the " + priced.length + " of " + products.length + " products that have a buying price." : "",
            columns: [["Product", 40], ["Category", 22], ["In stock", 10, true], ["Buying (KSh)", 14, true], ["Selling (KSh)", 14, true]],
            rows: products.slice().sort(function(a, b) { return (Number(a.stock) || 0) - (Number(b.stock) || 0); }).map(function(product) { return [niceName(product.name), categoryName(product.category), Number(product.stock) || 0, costs[product.id] ?? "", sellingPrice(product) || ""]; })
        };
    };
    const cell = function(value) { return typeof value === "number" ? value.toLocaleString("en-KE") : String(value ?? ""); };
    let shownRows = 60;
    const drawReport = function() {
        if (!report) return;
        const view = describe();
        const best = kind === "sales" ? report.products.slice(0, 5) : [];
        reportBody.innerHTML = "<h3>" + escape(view.title) + " <small>" + escape(view.days) + '</small></h3><dl class="report-facts">' + view.facts.map(function(fact) { return "<div><dt>" + escape(fact[0]) + "</dt><dd>" + escape(fact[1]) + "</dd></div>"; }).join("") + "</dl>" + (view.note ? '<p class="report-note">' + escape(view.note) + "</p>" : "") +
            (view.chart && report.days.length > 1 ? barChart(report.days) : "") +
            (best.length ? '<h4>Best sellers</h4><ol class="best-sellers">' + best.map(function(product) { return "<li>" + photoTile(findProduct(product.id) || { id: product.id, name: product.name, images: [] }) + "<span><strong>" + escape(niceName(product.name)) + "</strong>" + product.quantity + " sold · " + money(product.total) + "</span></li>"; }).join("") + "</ol>" : "") +
            (view.hint && view.rows.length ? '<h4>Every sale</h4><p class="report-note">' + escape(view.hint) + "</p>" : "") + (view.rows.length ? '<div class="report-table"><table><thead><tr>' + view.columns.map(function(column) { return "<th" + (column[2] ? ' class="is-number"' : "") + ">" + escape(column[0]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
                view.rows.slice(0, shownRows).map(function(row, place) { return "<tr" + (view.open ? ' data-sale="' + place + '"' : "") + ">" + row.map(function(value, index) { const text = escape(cell(value)); return '<td data-label="' + escape(view.columns[index][0]) + '"' + (view.columns[index][2] ? ' class="is-number"' : "") + ">" + (view.open && index === 1 ? '<button type="button" class="row-open">' + text + "</button>" : text) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>" : '<p class="shop-empty">' + escape(view.empty) + "</p>");
        if (view.rows.length > shownRows) reportBody.appendChild(showMoreButton(view.rows.length - shownRows, function() { shownRows += 120; drawReport(); }));
    };
    const loadReport = async function() {
        const days = period === "custom" ? [reportDays.elements.from.value, reportDays.elements.to.value] : PERIODS[period][1]();
        if (!days[0] || !days[1]) return;
        reportPanel.classList.add("is-loading");
        try {
            const loaded = await Promise.all([getJson("/api/admin/report?from=" + days[0] + "&to=" + days[1]), costsLoaded ? null : loadCosts()]);
            report = loaded[0];
            const chosen = reportPanel.querySelector("[data-period][aria-pressed=true]");
            chosen.parentElement.scrollLeft = chosen.offsetLeft - chosen.parentElement.offsetLeft - 60;
            shownRows = 60;
            drawReport();
        } catch (error) { reportBody.innerHTML = '<p class="till-message">' + escape(error.message) + "</p>"; }
        finally { reportPanel.classList.remove("is-loading"); }
    };

    // A plain, dependency-free PDF: title, totals, then a table that continues over pages.
    const CHARACTER_WIDTHS = { " ": .278, ",": .278, ".": .278, "-": .333, "(": .333, ")": .333, i: .222, l: .222, t: .278, f: .278, r: .333, j: .222, I: .278, m: .833, w: .722, M: .833, W: .944 };
    const buildPdf = function(view) {
        const safe = function(value) { return String(value ?? "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—−]/g, "-").replace(/×/g, "x").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e]/g, "?"); };
        const widthOf = function(value, size) { return Array.from(value).reduce(function(sum, letter) { return sum + (CHARACTER_WIDTHS[letter] || (/[A-Z]/.test(letter) ? .68 : .556)); }, 0) * size; };
        const wrap = function(value, room, size) {
            const result = [];
            let line = "";
            safe(value).split(/\s+/).forEach(function(word) {
                while (widthOf(word, size) > room && word.length > 1) { let end = word.length - 1; while (end > 1 && widthOf(word.slice(0, end), size) > room) end--; if (line) { result.push(line); line = ""; } result.push(word.slice(0, end)); word = word.slice(end); }
                if (line && widthOf(line + " " + word, size) > room) { result.push(line); line = word; } else line = line ? line + " " + word : word;
            });
            result.push(line);
            return result;
        };
        const pages = [];
        let commands;
        let y;
        const text = function(x, value, size, bold) { commands.push("BT /" + (bold ? "F2" : "F1") + " " + size + " Tf " + x.toFixed(1) + " " + y.toFixed(1) + " Td (" + safe(value).replace(/([\\()])/g, "\\$1") + ") Tj ET"); };
        const rule = function() { commands.push("0.6 w 40 " + y.toFixed(1) + " m 555 " + y.toFixed(1) + " l S"); };
        const columnX = [];
        view.columns.reduce(function(x, column) { columnX.push(x); return x + column[1] / 100 * 515; }, 40);
        const room = function(index) { return view.columns[index][1] / 100 * 515 - 8; };
        const put = function(index, value, size, bold) { text(view.columns[index][2] ? columnX[index] + room(index) - widthOf(safe(value), size) : columnX[index], value, size, bold); };
        const header = function() { view.columns.forEach(function(column, index) { put(index, column[0], 8.5, true); }); y -= 6; rule(); y -= 13; };
        const page = function(first) {
            commands = []; pages.push(commands); y = 796;
            if (!first) { text(40, view.title + ", continued", 9, false); y -= 20; header(); }
        };
        page(true);
        const store = report.store || {};
        text(40, store.name || "Ray's Enterprise", 17, true); y -= 15;
        const contact = [store.address, store.phone, store.email].filter(Boolean).join("  |  ");
        if (contact) { text(40, contact, 9, false); y -= 14; }
        y -= 10; text(40, view.title, 15, true); y -= 15; text(40, view.days, 10, false); y -= 20;
        view.facts.forEach(function(fact) { text(40, fact[0], 10, false); text(190, String(fact[1]), 10, true); y -= 15; });
        if (view.note) { y -= 2; wrap(view.note, 515, 8.5).forEach(function(part) { text(40, part, 8.5, false); y -= 11; }); }
        y -= 12;
        if (view.rows.length) header(); else text(40, view.empty, 10, false);
        view.rows.forEach(function(row) {
            const cells = row.map(function(value, index) { return wrap(cell(value), room(index), 8.5); });
            const height = Math.max.apply(null, cells.map(function(part) { return part.length; })) * 11 + 4;
            if (y - Math.min(height, 680) < 50) page(false);
            const top = y;
            cells.forEach(function(parts, index) { y = top; parts.slice(0, 60).forEach(function(part) { put(index, part, 8.5, false); y -= 11; }); });
            y = top - Math.min(height, 680);
        });
        pages.forEach(function(list, index) { commands = list; y = 26; text(40, "Made " + timeText(new Date()), 8, false); text(500, "Page " + (index + 1) + " of " + pages.length, 8, false); });
        const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [" + pages.map(function(_, index) { return 5 + index * 2 + " 0 R"; }).join(" ") + "] /Count " + pages.length + " >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"];
        pages.forEach(function(list, index) { const stream = list.join("\n"); objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents " + (6 + index * 2) + " 0 R >>", "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream"); });
        let pdf = "%PDF-1.4\n";
        const places = objects.map(function(object, index) { const place = pdf.length; pdf += index + 1 + " 0 obj\n" + object + "\nendobj\n"; return place; });
        const start = pdf.length;
        pdf += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n" + places.map(function(place) { return String(place).padStart(10, "0") + " 00000 n \n"; }).join("") + "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + start + "\n%%EOF";
        return new Blob([pdf], { type: "application/pdf" });
    };
    const buildCsv = function(view) {
        // Text that starts with = + - or @ would be run as a formula by Excel.
        const quote = function(value) { const text = typeof value === "number" ? String(value) : String(value ?? "").replace(/^[=+\-@\t\r]/, "'$&"); return '"' + text.replace(/"/g, '""') + '"'; };
        const rows = [[view.title], [view.days]].concat(view.facts, [[]], [view.columns.map(function(column) { return column[0]; })], view.rows);
        return new Blob(["﻿" + rows.map(function(row) { return row.map(quote).join(","); }).join("\r\n")], { type: "text/csv;charset=utf-8" });
    };
    const download = function(blob, name) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function() { URL.revokeObjectURL(link.href); }, 30000);
    };
    reportPanel.addEventListener("click", async function(event) {
        const row = event.target.closest("[data-sale]");
        if (row) {
            const sale = report.sales[Number(row.dataset.sale)];
            try { window.raysAdmin.showReceipt(await getJson("/api/receipts", { method: "POST", body: JSON.stringify({ sourceType: sale.sourceType, sourceId: sale.sourceId }) })); } catch (error) { showAdminMessage(error.message, "error"); }
            return;
        }
        const button = event.target.closest("button");
        if (!button) return;
        if (button.dataset.period) {
            period = button.dataset.period;
            reportPanel.querySelectorAll("[data-period]").forEach(function(item) { item.setAttribute("aria-pressed", String(item === button)); });
            reportDays.hidden = period !== "custom";
            if (period === "custom") { reportDays.elements.from.max = reportDays.elements.to.max = todayNairobi(); if (!reportDays.elements.from.value && report) { reportDays.elements.from.value = report.from; reportDays.elements.to.value = report.to; } }
            else loadReport();
        } else if (button.dataset.kind) {
            kind = button.dataset.kind; shownRows = 60;
            reportPanel.querySelectorAll("[data-kind]").forEach(function(item) { item.setAttribute("aria-selected", String(item === button)); });
            drawReport();
        } else if (button.dataset.download && report) {
            const view = describe();
            const name = "Rays-" + view.title.replace(/ /g, "-") + "-" + (kind === "stock" ? todayNairobi() : report.from === report.to ? report.from : report.from + "-to-" + report.to);
            if (button.dataset.download === "pdf") download(buildPdf(view), name + ".pdf"); else download(buildCsv(view), name + ".csv");
            showAdminMessage(view.title + " downloaded.");
        }
    });
    reportDays.addEventListener("submit", function(event) { event.preventDefault(); loadReport(); });

    // ---------- Opening pages ----------
    document.addEventListener("admin:view", function(event) {
        currentView = event.detail;
        document.body.dataset.adminView = currentView;
        saleCounter.close(); purchaseCounter.close();
        if (!adminToken) return;
        if (currentView === "offline") saleCounter.refresh();
        if (currentView === "reports") loadReport();
        if (currentView === "purchases") { loadCosts().then(purchaseCounter.refresh).catch(function(error) { showAdminMessage(error.message, "error"); }); loadPurchases(); }
        if (currentView === "inventory") loadCosts().then(drawStock).catch(function(error) { showAdminMessage(error.message, "error"); });
    });
    document.addEventListener("admin:products", function() {
        if (currentView === "offline") saleCounter.refresh();
        if (currentView === "purchases") purchaseCounter.refresh();
        if (currentView === "inventory") renderStock();
        if (currentView === "reports" && kind === "stock") drawReport();
    });
    document.body.dataset.adminView = currentView;

    // For the other admin files
    Object.assign(window.raysAdmin, {
        CATEGORIES: CATEGORIES, categoryName: categoryName, categoryKey: categoryKey, isOnSale: isOnSale, sellingPrice: sellingPrice, createCounter: createCounter, saleCounter: saleCounter, savedServer: savedServer, SERVER_KEY: SERVER_KEY,
        loadCosts: loadCosts, costOf: function(id) { return costs[id]; }, setCost: function(id, cost) { if (cost === null) delete costs[id]; else costs[id] = cost; },
        escape: escape, money: money, icon: icon, ICONS: ICONS, niceName: niceName, photoTile: photoTile, findProduct: findProduct, getJson: getJson, timeText: timeText, dayText: dayText, todayNairobi: todayNairobi, wordsOf: wordsOf, barChart: barChart,
        setLowStock: function(level) {
            if (level === window.raysAdmin.lowStock) return;
            window.raysAdmin.lowStock = level;
            document.dispatchEvent(new CustomEvent("admin:products"));
        },
        filterStock: function(filter) { stockFilter = filter; stockLimit = 24; stockSearch.value = ""; }
    });
}());



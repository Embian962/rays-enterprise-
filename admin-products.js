// Products (the sell-card layout with admin details) and quotations.
(function setupProductPage() {
    const { escape, money, icon, ICONS, niceName, photoTile, findProduct, getJson, listPage, CATEGORIES, categoryName, categoryKey, isOnSale, sellingPrice, loadCosts, costOf, setCost, showPhotos } = window.raysAdmin;
    const panel = document.getElementById("products-panel");
    const hasPhoto = function(product) { return Boolean(product.has_image) || getProductImages(product).length > 0; };
    const stockOf = function(product) { return Number(product.stock) || 0; };
    let category = "";

    // ---------- Product cards, using the same visual layout as the Sell picker ----------
    const drawProducts = listPage(panel, {
        title: "Products", search: "Search a product", empty: "Loading products…",
        items: function() { return category ? products.filter(function(product) { return categoryKey(product.category) === category; }) : products; },
        text: function(product) { return [product.name, categoryName(product.category), (product.colors || []).join(" "), product.description || ""].join(" "); },
        filters: [
            ["sale", "On sale", isOnSale],
            ["photo", "No photo", function(product) { return !hasPhoto(product); }],
            ["price", "No price", function(product) { return !(Number(product.price) > 0); }],
            ["words", "No description", function(product) { return !product.description; }],
            ["low", "Running low", function(product) { return stockOf(product) > 0 && stockOf(product) <= window.raysAdmin.lowStock; }],
            ["out", "Finished", function(product) { return !stockOf(product); }]
        ],
        renderList: function(items) {
            return '<div class="till-grid product-card-grid">' + items.map(function(product) {
                const stock = stockOf(product);
                const name = niceName(product.name);
                const colors = product.colors && product.colors.length ? product.colors.map(niceName).join(", ") : "No colour options";
                return '<div class="till-item product-admin-item' + (stock ? "" : " is-out") + '" data-open="' + escape(product.id) + '"><button type="button" class="till-item-add" aria-label="Edit ' + escape(name) + '">' + photoTile(product) +
                    '<span class="till-item-stock' + (stock <= window.raysAdmin.lowStock ? " is-low" : "") + '">' + (stock ? stock + " in stock" : "None left") + '</span><span class="till-item-name">' + escape(name) + '</span><span class="till-item-price">' + (sellingPrice(product) ? money(sellingPrice(product)) + (isOnSale(product) ? ' <small><s>Was ' + money(product.price) + "</s></small>" : "") : '<span class="stock-low">No price yet</span>') + "</span>" +
                    '<span class="product-admin-description">' + escape(product.description || "No description added") + '</span><span class="product-admin-meta"><span><small>Category</small>' + escape(categoryName(product.category)) + '</span><span><small>Colour</small>' + escape(colors) + '</span></span></button><button type="button" class="till-item-zoom product-admin-zoom" data-stop-open data-product-photo="' + escape(product.id) + '" aria-label="See photos of ' + escape(name) + '">' + icon(ICONS.zoom) + '</button></div>';
            }).join("") + "</div>";
        },
        open: function(id) { const product = findProduct(id); if (product) { if (isCashier()) showPhotos(product); else openEditor(product); } }
    });
    panel.querySelector("[data-list]").addEventListener("click", function(event) {
        const button = event.target.closest("[data-product-photo]");
        const product = button && findProduct(button.dataset.productPhoto);
        if (product) showPhotos(product);
    });
    const tools = panel.querySelector(".list-tools");
    tools.insertAdjacentHTML("beforeend", '<select aria-label="Category"></select><button type="button" class="add-button for-managers">' + icon("M12 5v14M5 12h14") + "Add a product</button>");
    const categorySelect = tools.querySelector("select");
    categorySelect.addEventListener("change", function() { category = categorySelect.value; drawProducts(); });
    tools.querySelector(".add-button").addEventListener("click", function() { openEditor(null); });
    const drawCategories = function() {
        const names = new Map();
        products.forEach(function(product) { names.set(categoryKey(product.category), categoryName(product.category)); });
        categorySelect.innerHTML = '<option value="">All categories</option>' + Array.from(names).sort(function(a, b) { return a[1].localeCompare(b[1]); }).map(function(entry) { return '<option value="' + escape(entry[0]) + '">' + escape(entry[1]) + "</option>"; }).join("");
        categorySelect.value = names.has(category) ? category : category = "";
    };
    const draw = function() { drawCategories(); drawProducts(); };
    window.raysAdmin.openProduct = function(id) { const product = findProduct(id); if (!product) showAdminMessage("That product was deleted.", "error"); else if (isCashier()) showPhotos(product); else openEditor(product); };
    window.raysAdmin.filterProducts = function(filter) { category = ""; drawProducts.filter(filter); };

    // ---------- The editor ----------
    const DRAFT_KEY = "rays-admin-new-product";
    const FIELDS = ["name", "category", "price", "salePrice", "stock", "cost", "colors", "description"];
    const editor = document.createElement("dialog");
    editor.className = "order-drawer product-editor";
    editor.setAttribute("aria-label", "Product");
    document.body.appendChild(editor);
    let product = null; // null while adding a new one
    let photos = [];
    let before = "";
    let form = null;
    const readDraft = function() { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (error) { return null; } };
    const keepDraft = function(values) { try { if (values) localStorage.setItem(DRAFT_KEY, JSON.stringify(values)); else localStorage.removeItem(DRAFT_KEY); } catch (error) { /* storage blocked */ } };
    const values = function() { return Object.fromEntries(FIELDS.map(function(name) { return [name, form.elements[name].value]; })); };
    const now = function() { return JSON.stringify([values(), photos]); };
    const say = function(text) { const line = editor.querySelector(".till-message"); line.textContent = text || ""; line.hidden = !text; if (text) line.scrollIntoView({ block: "nearest" }); };
    const photoAddress = function(photo) { return product && !photo.startsWith("data:") ? adminPhoto(product, 400, photo) : photo; };

    const drawPhotos = function() {
        editor.querySelector(".editor-photos").innerHTML = photos.map(function(photo, index) {
            return '<li><img src="' + escape(photoAddress(photo)) + '" alt="Photo ' + (index + 1) + '"><button type="button" class="photo-remove" data-remove="' + index + '" aria-label="Remove photo ' + (index + 1) + '">' + icon(ICONS.close) + "</button>" + (index ? '<button type="button" class="photo-first" data-first="' + index + '">Show first</button>' : "<span>Shown first</span>") + "</li>";
        }).join("") + '<li class="editor-photo-add"><label><input type="file" accept="image/*" multiple aria-label="Add photos">' + icon("M12 5v14M5 12h14") + "<span>" + (photos.length ? "Add" : "Add photos") + "</span></label></li>";
    };
    const showSaving = function() {
        const price = Number(form.elements.price.value);
        const sale = Number(form.elements.salePrice.value);
        const cost = form.elements.cost.value;
        const hint = editor.querySelector("[data-price-hint]");
        const sells = sale > 0 && sale < price ? sale : price;
        const parts = [];
        if (sale > 0 && sale < price) parts.push("Customers see " + Math.round((1 - sale / price) * 100) + "% off.");
        if (form.elements.salePrice.value && sale >= price) parts.push("The sale price must be lower than the price.");
        if (cost !== "" && sells > 0) parts.push(sells >= Number(cost) ? "You earn " + money(sells - Number(cost)) + " on each one." : "You lose " + money(Number(cost) - sells) + " on each one.");
        hint.textContent = parts.join(" ");
        hint.classList.toggle("is-warning", (Boolean(form.elements.salePrice.value) && sale >= price) || (cost !== "" && sells > 0 && sells < Number(cost)));
    };
    const openEditor = async function(chosen) {
        product = chosen;
        photos = chosen ? getProductImages(chosen).slice() : [];
        const draft = chosen ? null : readDraft();
        const start = chosen ? { name: chosen.name, category: chosen.category, price: Number(chosen.price) || 0, salePrice: isOnSale(chosen) ? Number(chosen.sale_price) : "", stock: stockOf(chosen), cost: costOf(chosen.id) ?? "", colors: (chosen.colors || []).join(", "), description: chosen.description || "" } : Object.assign({ name: "", category: category || "", price: "", salePrice: "", stock: "", cost: "", colors: "", description: "" }, draft);
        const known = CATEGORIES.find(function(entry) { return entry[0] === start.category || categoryKey(entry[0]) === categoryKey(start.category); });
        const options = (known || !start.category ? [] : [[start.category, categoryName(start.category)]]).concat(CATEGORIES);
        editor.innerHTML = '<form class="drawer-inside" novalidate><div class="drawer-head"><div><h2>' + (chosen ? escape(niceName(chosen.name)) : "New product") + "</h2><p>" + (chosen ? "Change what you need, then save." : draft ? "We kept what you typed last time. Please add its photos again." : "It shows in the shop when you save.") + '</p></div><button type="button" class="drawer-close" data-close aria-label="Close">' + icon(ICONS.close) + "</button></div>" +
            '<ul class="editor-photos" aria-label="Photos"></ul>' +
            '<label>Name<input name="name" maxlength="200" autocomplete="off"></label>' +
            '<label>Category<select name="category"><option value="">Choose a category</option>' + options.map(function(entry) { return '<option value="' + escape(entry[0]) + '">' + escape(entry[1]) + "</option>"; }).join("") + "</select></label>" +
            '<div class="editor-pair"><label>Price (KSh)<input name="price" type="number" inputmode="decimal" min="0" step="any"></label><label>Sale price (optional)<input name="salePrice" type="number" inputmode="decimal" min="0" step="any"></label></div>' +
            '<div class="editor-pair"><label>In stock<input name="stock" type="number" inputmode="numeric" min="0" step="1"></label><label>Buying price (optional)<input name="cost" type="number" inputmode="decimal" min="0" step="any"></label></div>' +
            '<p class="editor-hint" data-price-hint aria-live="polite"></p>' +
            '<label>Description (optional)<textarea name="description" rows="5" maxlength="3000" placeholder="What is it made of? How big is it? How do you clean it?"></textarea></label>' +
            '<label>Colours (optional)<input name="colors" autocomplete="off" placeholder="Black, Blue, Red"></label><p class="editor-hint">Put a comma between colours.</p>' +
            '<p class="till-message" role="alert" hidden></p><div class="editor-save"><button type="submit" class="settings-save">' + (chosen ? "Save" : "Add to the shop") + "</button></div>" +
            (chosen ? '<button type="button" class="quiet-danger" data-delete>Delete this product</button>' : draft ? '<button type="button" class="quiet-danger" data-forget>Start again</button>' : "") + "</form>";
        form = editor.querySelector("form");
        FIELDS.forEach(function(name) { form.elements[name].value = start[name] ?? ""; });
        if (known) form.elements.category.value = known[0];
        drawPhotos(); showSaving();
        before = now();
        if (!editor.open) editor.showModal();
        editor.scrollTop = 0;
        if (chosen) editor.querySelector("[data-close]").focus({ preventScroll: true }); else form.elements.name.focus({ preventScroll: true });
        // Buying prices come separately, because customers must never get them.
        try {
            await loadCosts();
            if (product !== chosen || !chosen || form.elements.cost.value !== "" || costOf(chosen.id) === undefined) return;
            const untouched = now() === before;
            form.elements.cost.value = costOf(chosen.id);
            if (untouched) before = now();
            showSaving();
        } catch (error) { /* it can still be typed */ }
    };
    const closeEditor = async function() {
        if (product && now() !== before && !await askAdmin({ title: "Close without saving?", body: "Your changes to " + niceName(product.name) + " will be lost.", yes: "Close", no: "Keep editing", danger: true })) return;
        editor.close();
    };
    editor.addEventListener("cancel", function(event) { if (event.target === editor) { event.preventDefault(); closeEditor(); } });
    editor.addEventListener("input", function(event) {
        if (event.target.type === "file") return;
        say(""); showSaving();
        if (!product) keepDraft(values().name.trim() || values().price || values().description.trim() ? values() : null);
    });
    editor.addEventListener("change", async function(event) {
        if (event.target.type !== "file") return;
        const files = Array.from(event.target.files || []);
        if (!files.length) return;
        if (photos.length + files.length > MAX_PRODUCT_IMAGE_COUNT) { showAdminMessage("A product can have up to " + MAX_PRODUCT_IMAGE_COUNT + " photos.", "error"); event.target.value = ""; return; }
        if (!validateImageFiles(files)) { event.target.value = ""; return; }
        const word = editor.querySelector(".editor-photo-add span");
        const opened = form;
        word.textContent = "One moment…";
        try { const added = await readImageFiles(files); if (opened === form) photos = Array.from(new Set(photos.concat(added))); } catch (error) { showAdminMessage(error.message || "That photo could not be read.", "error"); }
        if (opened === form) drawPhotos();
    });
    editor.addEventListener("click", async function(event) {
        if (event.target === editor) { closeEditor(); return; }
        const button = event.target.closest("button");
        if (!button) return;
        const data = button.dataset;
        if ("close" in data) closeEditor();
        else if (data.remove) { photos.splice(Number(data.remove), 1); drawPhotos(); }
        else if (data.first) { photos.unshift(photos.splice(Number(data.first), 1)[0]); drawPhotos(); }
        else if ("forget" in data) { keepDraft(null); openEditor(null); }
        else if ("delete" in data) {
            if (!await askAdmin({ title: "Delete " + niceName(product.name) + "?", body: "It disappears from the shop. This can't be undone. Past sales and receipts stay.", yes: "Delete", no: "Keep it", danger: true })) return;
            try {
                await getJson("/api/products/" + product.id, { method: "DELETE" });
                products = products.filter(function(item) { return item !== product && String(item.id) !== String(product.id); });
                editor.close(); updateDashboard(); showAdminMessage("Deleted.");
            } catch (error) { say(error.message); }
        }
    });
    editor.addEventListener("submit", async function(event) {
        event.preventDefault();
        const button = form.querySelector("[type=submit]");
        if (button.disabled) return;
        const typed = values();
        const price = Number(typed.price);
        const wrong = !typed.name.trim() ? ["name", "Enter the product's name."] : !typed.category ? ["category", "Choose a category."] : typed.price === "" || !(price >= 0) ? ["price", "Enter the price."] :
            typed.salePrice !== "" && Number(typed.salePrice) !== 0 && !(Number(typed.salePrice) > 0 && Number(typed.salePrice) < price) ? ["salePrice", "The sale price must be lower than the price."] :
            typed.stock === "" || !Number.isInteger(Number(typed.stock)) || Number(typed.stock) < 0 ? ["stock", "Enter how many are in stock, as a whole number."] : typed.cost !== "" && !(Number(typed.cost) >= 0) ? ["cost", "Enter a buying price of zero or more."] : null;
        if (wrong) { say(wrong[1]); form.elements[wrong[0]].focus(); return; }
        const was = JSON.parse(before);
        const changed = function(name) { return !product || typed[name] !== was[0][name]; };
        // Only what was changed is sent, so a sale made meanwhile keeps its effect on the stock.
        const body = {};
        if (changed("name")) body.name = typed.name.trim();
        if (changed("category")) body.category = typed.category;
        if (changed("price")) body.price = price;
        if (changed("salePrice") || changed("price")) body.salePrice = Number(typed.salePrice) || null;
        if (changed("stock")) body.stock = Number(typed.stock);
        if (changed("description")) body.description = typed.description.trim();
        if (changed("colors")) body.colors = typed.colors.split(",").map(function(color) { return color.trim(); }).filter(Boolean);
        if (!product || JSON.stringify(photos) !== JSON.stringify(was[1])) { body.images = photos; body.clearImages = !photos.length; }
        const label = button.textContent;
        button.disabled = true; button.textContent = body.images && photos.some(function(photo) { return photo.startsWith("data:"); }) ? "Sending the photos…" : "Saving…"; say("");
        let saved = product;
        const isNew = !product;
        try {
            if (Object.keys(body).length) saved = await getJson("/api/products" + (product ? "/" + product.id : ""), { method: product ? "PUT" : "POST", body: JSON.stringify(body) });
            if (isNew) keepDraft(null);
            if (changed("cost") && (product || typed.cost !== "")) {
                const cost = typed.cost === "" ? null : Number(typed.cost);
                try { await getJson("/api/products/" + saved.id + "/stock", { method: "PATCH", body: JSON.stringify({ costPrice: cost }) }); setCost(saved.id, cost); }
                catch (error) { if (!isNew) throw error; showAdminMessage("The product is added, but its buying price was not saved: " + error.message, "error"); }
            }
            editor.close();
            showAdminMessage(isNew ? niceName(saved.name) + " is in the shop." : "Saved.");
            loadAdminProducts();
        } catch (error) { say(error.message); button.disabled = false; button.textContent = label; }
    });

    // ---------- Opening the page ----------
    document.addEventListener("admin:view", function(event) { if (event.detail === "products") draw(); });
    document.addEventListener("admin:products", function() { if (!panel.hidden && !panel.contains(document.activeElement?.closest("[data-list], select"))) draw(); });
}());

// ---------- Quotations: chosen from the pictures like a sale, then sent to the customer ----------
(function setupQuotations() {
    const { escape, money, icon, ICONS, niceName, getJson, timeText, listPage, createCounter, saleCounter, sellingPrice, drawer, savedServer, SERVER_KEY } = window.raysAdmin;
    const panel = document.getElementById("quotations-panel");
    panel.innerHTML = '<div class="shop-tabs" role="tablist" aria-label="Quotations"><button type="button" role="tab" data-tab="new" aria-selected="true">New quotation</button><button type="button" role="tab" data-tab="past" aria-selected="false">Past quotations</button></div><div data-panel="new"></div><div data-panel="past" hidden></div>';
    let quotes = [];
    const counter = createCounter(panel.querySelector('[data-panel="new"]'), {
        key: "rays-quotation-basket", title: "Prices for a customer", basketTitle: "This quotation", addLabel: "Add to this quotation", saveLabel: "Save quotation", checkStock: false,
        priceLabel: "Price each", emptyText: "Tap what the customer wants. Nothing is taken out of stock.",
        priceOf: function(product) { return sellingPrice(product) || ""; },
        tilePrice: function(product) { return sellingPrice(product) ? money(sellingPrice(product)) : "No price yet"; },
        fields: '<label>Customer\'s name <input name="customerName" autocomplete="off" maxlength="200"></label><label>Phone (optional) <input name="customerPhone" type="tel" autocomplete="off" maxlength="80"></label>' +
            '<details><summary>More details (optional)</summary><label>Email <input name="customerEmail" type="email" autocomplete="off" maxlength="200"></label><label>Prepared by <input name="preparedBy" autocomplete="off" maxlength="200" value="' + escape(savedServer()) + '"></label><label>Notes or terms <textarea name="notes" rows="3" maxlength="2000" placeholder="Like how long these prices stay"></textarea></label></details>',
        check: function(basket, form) {
            const free = basket.find(function(line) { return line.price === "" || !(Number(line.price) >= 0); });
            return free ? "Enter a price for every product." : form.elements.customerName.value.trim() ? "" : "Enter the customer's name.";
        },
        save: function(basket, form) {
            const preparedBy = form.elements.preparedBy.value.trim();
            form.elements.preparedBy.defaultValue = preparedBy;
            try { if (preparedBy) localStorage.setItem(SERVER_KEY, preparedBy); } catch (error) { /* only for now */ }
            return getJson("/api/quotations", { method: "POST", body: JSON.stringify({
                customerName: form.elements.customerName.value, customerPhone: form.elements.customerPhone.value, customerEmail: form.elements.customerEmail.value, serviceProvider: preparedBy, notes: form.elements.notes.value,
                items: basket.map(function(line) { return { productId: Number(line.id), quantity: line.quantity, unitPrice: Number(line.price) }; })
            }) });
        },
        done: function(quote) { quotes.unshift(quote); drawPast(); showQuote(quote, true); }
    });

    // ---------- The paper ----------
    const paper = drawer("receipt-window");
    const messageOf = function(quote) {
        return ["*" + (quote.store_profile?.name || "Ray's Enterprise") + "*", "Quotation " + quote.quotation_number + " for " + quote.customer_name, ""].concat(quote.items.map(function(item) { return niceName(item.productName) + " x" + item.quantity + ": " + money(item.lineTotal); }), ["", "*Total: " + money(quote.total) + "*"], quote.notes ? ["", quote.notes] : []).join("\n");
    };
    const showQuote = function(quote, isNew) {
        const store = quote.store_profile || {};
        const digits = orderPhoneDigits(quote.customer_phone);
        paper.innerHTML = '<div class="drawer-inside">' + (isNew ? '<p class="receipt-saved" role="status">' + icon(ICONS.check) + "Quotation saved</p>" : "") + '<button type="button" class="drawer-close" aria-label="Close">' + icon(ICONS.close) + "</button>" +
            '<article class="receipt-paper"><img src="logo-clear.webp" width="440" height="381" alt="' + escape(store.name || "Ray's Enterprise") + '">' + ([store.address, store.phone].filter(Boolean).length ? "<p>" + escape([store.address, store.phone].filter(Boolean).join(" · ")) + "</p>" : "") +
            "<dl><div><dt>Quotation</dt><dd>" + escape(quote.quotation_number) + "</dd></div><div><dt>Date</dt><dd>" + escape(timeText(quote.created_at)) + "</dd></div><div><dt>Customer</dt><dd>" + escape(quote.customer_name) + "</dd></div>" + (quote.service_provider ? "<div><dt>Prepared by</dt><dd>" + escape(quote.service_provider) + "</dd></div>" : "") + "</dl>" +
            "<ul>" + quote.items.map(function(item) { return "<li><span>" + escape(niceName(item.productName)) + "<small>" + escape(item.quantity) + " × " + money(item.unitPrice) + "</small></span><b>" + money(item.lineTotal) + "</b></li>"; }).join("") + "</ul>" +
            '<p class="receipt-total"><span>Total</span><strong>' + money(quote.total) + "</strong></p>" + (quote.notes ? '<p class="quote-notes">' + escape(quote.notes) + "</p>" : "") + "</article>" +
            '<div class="receipt-actions"><button type="button" data-do="print">Print</button><a target="_blank" rel="noopener" href="https://wa.me/' + digits + "?text=" + encodeURIComponent(messageOf(quote)).replace(/'/g, "%27") + '">' + ADMIN_CHAT_ICON + ' WhatsApp</a><button type="button" data-do="pdf">PDF</button><button type="button" class="till-primary drawer-close-text" data-do="sell">Sell this now</button></div></div>';
        paper.onclick = async function(event) {
            const action = event.target.closest("[data-do]")?.dataset.do;
            if (action === "print") window.raysQuotations.print(quote);
            if (action === "sell") {
                if (saleCounter.count() && !await askAdmin({ title: "Replace the sale you started?", body: "There are already products in the in-shop sale.", yes: "Replace it", no: "Keep it", danger: true })) return;
                saleCounter.fill(quote.items.filter(function(item) { return window.raysAdmin.findProduct(item.productId); }).map(function(item) { return { id: String(item.productId), quantity: item.quantity, price: item.unitPrice }; }));
                paper.close(); window.showAdminView("offline");
            }
            if (action !== "pdf") return;
            const file = window.raysQuotations.pdf(quote);
            if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: "Quotation " + quote.quotation_number }); } catch (error) { if (error.name !== "AbortError") window.raysReceipts.save(file); } }
            else { window.raysReceipts.save(file); showAdminMessage("Quotation downloaded."); }
        };
        if (!paper.open) paper.showModal();
        paper.scrollTop = 0;
    };

    // ---------- Past quotations ----------
    const weekAgo = function() { return Date.now() - 7 * 86400000; };
    const drawPast = listPage(panel.querySelector('[data-panel="past"]'), {
        title: "Past quotations", search: "Search a customer, number or product", empty: "No quotations yet.",
        items: function() { return quotes; },
        text: function(quote) { return [quote.quotation_number, quote.customer_name, quote.customer_phone, quote.service_provider].concat(quote.items.map(function(item) { return item.productName; })).join(" "); },
        filters: [["week", "Last 7 days", function(quote) { return new Date(quote.created_at).getTime() > weekAgo(); }]],
        columns: [["Quotation"], ["Customer", "is-main"], ["Prepared by", "is-extra"], ["Total", "is-number"]],
        row: function(quote) { return { id: quote.id, label: "Open quotation " + quote.quotation_number, cells: ["<strong>" + escape(quote.quotation_number) + "</strong><small>" + escape(timeText(quote.created_at)) + "</small>", "<strong>" + escape(quote.customer_name) + '</strong><small class="one-line">' + escape(quote.items.map(function(item) { return niceName(item.productName); }).join(", ")) + "</small>", escape(quote.service_provider || ""), "<strong>" + money(quote.total) + "</strong>"] }; },
        open: function(id) { showQuote(quotes.find(function(quote) { return String(quote.id) === id; })); }
    });
    const load = async function() { try { quotes = await getJson("/api/quotations"); drawPast(); } catch (error) { showAdminMessage(error.message, "error"); } };
    panel.querySelector(".shop-tabs").addEventListener("click", function(event) {
        const tab = event.target.closest("[data-tab]");
        if (!tab) return;
        panel.querySelectorAll("[data-tab]").forEach(function(item) { item.setAttribute("aria-selected", String(item === tab)); });
        panel.querySelectorAll("[data-panel]").forEach(function(part) { part.hidden = part.dataset.panel !== tab.dataset.tab; });
        counter.close();
    });
    document.addEventListener("admin:view", function(event) {
        counter.close();
        if (event.detail === "quotations" && adminToken) { counter.refresh(); load(); }
    });
    document.addEventListener("admin:products", function() { if (!panel.hidden) counter.refresh(); });
}());

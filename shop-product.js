// Prices, the small messages, and the product window.
// Loaded before script.js, which uses these functions.

// What a product costs today: the sale price, when there is a real one.
function productPrice(product) {
    const price = Number(product && product.price) || 0;
    const sale = Number(product && product.sale_price) || 0;
    return sale > 0 && sale < price ? sale : price;
}
function isOnSale(product) { return productPrice(product) < (Number(product && product.price) || 0); }
function moneyText(value) { return "KSh " + (Number(value) || 0).toLocaleString("en-KE"); }
function priceHtml(product) {
    const price = productPrice(product);
    if (!(price > 0)) return "Ask for price";
    return isOnSale(product) ? '<span class="price-now"><span class="visually-hidden">Sale price </span>' + moneyText(price) + '</span> <s><span class="visually-hidden">Was </span>' + moneyText(product.price) + "</s>" : moneyText(price);
}
function whatsappLink(text) { return "https://wa.me/254757598447?text=" + encodeURIComponent(text).replace(/'/g, "%27"); }
const WHATSAPP_ICON = "M12 4a8.500 8 0 0 0-7.200 12.200L3.500 20.500l4.600-1.200A8.500 8 0 1 0 12 4zM8.500 12h.01M12 12h.01M15.500 12h.01";

// A product photo over its category's drawing, which stays when there is no photo.
function productPicture(product, photo, width, eager) {
    const picture = photo || getProductImages(product)[0];
    return '<span class="picture"><span aria-hidden="true">' + lineIcon(categoryGroup(product && product.category).icon) + "</span>" + (picture ? '<img class="is-missing" src="' + escapeProductHtml(photoAt(product, picture, width)) + '" data-original="' + escapeProductHtml(picture) + '" alt="' + escapeProductHtml(displayName(product.name)) + '"' + (eager ? "" : ' loading="lazy"') + ' decoding="async" onload="this.classList.remove(\'is-missing\')" onerror="photoFailed(this)">' : "") + "</span>";
}

// ---------- Small messages at the bottom of the screen ----------
function hideShopToast() { document.getElementById("shop-toast")?.classList.remove("is-visible"); }
function showShopToast(message, actionLabel, action, tone, product) {
    let toast = document.getElementById("shop-toast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "shop-toast";
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");
    }
    // Inside the open product window, or it would be hidden behind it.
    (document.querySelector("dialog.product-window[open]") || document.body).appendChild(toast);
    toast.className = "shop-message" + (tone === "warning" ? " is-warning" : "");
    toast.innerHTML = (product ? productPicture(product, null, 400, true) : "") + "<span></span>";
    toast.querySelector(":scope > span:last-child").textContent = message;
    if (actionLabel && typeof action === "function") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = actionLabel;
        button.addEventListener("click", function() { hideShopToast(); action(); });
        toast.appendChild(button);
    }
    void toast.offsetWidth;
    toast.classList.add("is-visible");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(hideShopToast, actionLabel || tone === "warning" ? 5000 : 2500);
}

// ---------- Adding to the cart ----------
// Returns true when something was added.
function addToCart(productName, color, quantity) {
    const product = (catalogProducts.length ? catalogProducts : getProducts()).find(function(item) { return item.name === productName; });
    const stop = function(message) { showShopToast(message, null, null, "warning"); return false; };
    if (!product) return stop("This product could not be found. Please refresh the page.");
    const name = displayName(product.name);
    const price = productPrice(product);
    const stock = Number(product.stock) || 0;
    if (!(price > 0)) return stop("Please ask us for the price of " + name + " on WhatsApp.");
    if (stock <= 0) return stop(name + " is sold out.");
    const wanted = Math.max(1, Math.floor(Number(quantity) || 1));
    // The stock is shared by all colours of a product.
    const inCart = cart.reduce(function(sum, item) { return sum + (item.name === product.name ? Number(item.quantity) : 0); }, 0);
    const added = Math.min(wanted, stock - inCart);
    if (added <= 0) return stop("All we have of this one is already in your cart.");
    const line = cart.find(function(item) { return item.name === product.name && item.color === (color || ""); });
    if (line) line.quantity = Number(line.quantity) + added;
    else cart.push({ id: product.id, name: product.name, image: photoAt(product, getProductImages(product)[0], 400), price: price, quantity: added, stock: stock, color: color || "" });
    displayCart();
    document.querySelectorAll('a[href="#cart"]').forEach(function(link) { link.classList.remove("is-bouncing"); void link.offsetWidth; link.classList.add("is-bouncing"); });
    showShopToast(added < wanted ? "Added all we have of this one" : (added > 1 ? added + " × " : "") + name + " added", "View cart", function() { closeProductWindow(); showCart(); }, "", product);
    return true;
}
// The button says it worked, then goes back to normal.
function showAddToCartSuccess(button) {
    if (!button) return;
    button.classList.add("is-added");
    button.textContent = button.dataset.done || "✓ Added";
    clearTimeout(button._successTimer);
    button._successTimer = setTimeout(function() { button.classList.remove("is-added"); button.textContent = button.dataset.label || "Add to cart"; }, 1600);
}

// ---------- Delivery prices and collecting, from the shop's settings ----------
let shopInfo = { deliveryAreas: [], pickup: false };
const shopInfoReady = fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/shop-info").then(function(response) { return response.ok ? response.json() : null; }).then(function(info) {
    if (info) shopInfo = { deliveryAreas: Array.isArray(info.deliveryAreas) ? info.deliveryAreas : [], pickup: info.pickup === true };
}).catch(function() { /* the checkout then says that we confirm delivery by phone */ });
function deliveryText() {
    const prices = shopInfo.deliveryAreas.map(function(area) { return Number(area.price) || 0; });
    if (!prices.length) return "We confirm the delivery price when we call you";
    const lowest = Math.min.apply(null, prices);
    return lowest === 0 ? "Delivery: free in some areas" : "Delivery from " + moneyText(lowest);
}

// ---------- Product window ----------
function closeProductWindow() { document.querySelector("dialog.product-window[open]")?.close(); }
function openProductDetails(product) {
    if (!product) return;
    document.dispatchEvent(new CustomEvent("product:viewed", { detail: product.id }));
    let panel = document.querySelector("dialog.product-window");
    if (!panel) {
        panel = document.createElement("dialog");
        panel.className = "product-window";
        panel.setAttribute("aria-labelledby", "product-window-title");
        document.body.appendChild(panel);
        panel.addEventListener("click", function(event) { if (event.target === panel || event.target.closest(".window-close")) panel.close(); });
        panel.addEventListener("close", function() { document.body.classList.remove("product-window-open"); hideShopToast(); });
    }
    const photos = getProductImages(product);
    const name = displayName(product.name);
    const price = productPrice(product);
    const stock = Number(product.stock) || 0;
    const canBuy = price > 0 && stock > 0;
    const colors = Array.isArray(product.colors) ? product.colors : [];
    const group = categoryGroup(product.category);
    const photosFirst = function(list) { return list.sort(function(a, b) { return (getProductImages(b).length > 0) - (getProductImages(a).length > 0); }); };
    const similar = photosFirst(catalogProducts.filter(function(item) { return String(item.id) !== String(product.id) && Number(item.stock) > 0 && productPrice(item) > 0 && categoryGroup(item.category).slug === group.slug; })).slice(0, 8);
    panel.innerHTML = '<button type="button" class="window-close" aria-label="Close">' + lineIcon("M6 6l12 12M18 6L6 18") + '</button><div class="product-window-inside">' +
        '<div class="product-photos"><div class="product-photo-large">' + productPicture(product, photos[0], 1200, true) + (isOnSale(product) ? '<span class="sale-badge">-' + Math.round((1 - price / Number(product.price)) * 100) + "%</span>" : "") +
        (photos.length > 1 ? '<button type="button" class="photo-turn is-previous" aria-label="Previous photo">‹</button><button type="button" class="photo-turn is-next" aria-label="Next photo">›</button><span class="photo-count" aria-live="polite">1 / ' + photos.length + "</span>" : "") + "</div>" +
        (photos.length > 1 ? '<div class="product-photo-list">' + photos.map(function(photo, index) { return '<button type="button" data-photo="' + index + '" aria-label="Photo ' + (index + 1) + '" aria-pressed="' + (index === 0) + '">' + productPicture(product, photo, 400) + "</button>"; }).join("") + "</div>" : "") + "</div>" +
        '<div class="product-words"><button type="button" class="product-category-link">' + escapeProductHtml(group.label) + '</button><h2 id="product-window-title">' + escapeProductHtml(name) + '</h2><p class="product-price">' + priceHtml(product) + "</p>" +
        (stock <= 0 ? '<p class="stock-note is-out">Sold out</p>' : "") +
        (product.description ? '<p class="product-description">' + escapeProductHtml(product.description) + "</p>" : "") +
        (colors.length ? '<fieldset class="colour-choices"><legend>Colour</legend>' + colors.map(function(color, index) { return '<label><input type="radio" name="details-colour" value="' + escapeProductHtml(color) + '"' + (index ? "" : " checked") + "><span>" + escapeProductHtml(displayName(color)) + "</span></label>"; }).join("") + "</fieldset>" : "") +
        '<div class="product-buy">' + (canBuy ? '<span class="quantity" role="group" aria-label="Quantity"><button type="button" data-step="-1" aria-label="One less">−</button><output>1</output><button type="button" data-step="1" aria-label="One more">+</button></span><button type="button" class="add-to-cart product-details-add" data-label="Add to cart">Add to cart</button>' : "") + "</div>" +
        '<div class="product-more"><a target="_blank" rel="noopener noreferrer" href="' + escapeProductHtml(whatsappLink("Hello Ray's Enterprise, I have a question about " + name + (price > 0 ? " (" + moneyText(price) + ")" : "") + ".")) + '">' + lineIcon(WHATSAPP_ICON) + (price > 0 ? "Ask on WhatsApp" : "Ask for the price on WhatsApp") + '</a><button type="button" class="product-save" aria-pressed="' + myList.includes(product.name) + '">' + lineIcon("M12 20s-7.500-4.600-9-9.300C2 7.200 4.300 4.500 7.200 4.500c2 0 3.700 1.100 4.800 3 1.100-1.900 2.800-3 4.800-3 2.900 0 5.200 2.700 4.200 6.200C19.500 15.400 12 20 12 20z") + "<span></span></button></div>" +
        '<ul class="product-facts"><li data-delivery></li><li>Pay when you receive it, or by M-Pesa</li><li>See it at Amona Arcade, 1st Floor, Shop 14 &amp; 15</li></ul></div>' +
        (similar.length > 1 ? '<section class="product-similar"><h3>You may also like</h3><div>' + similar.map(function(item) { return '<button type="button" data-similar="' + escapeProductHtml(item.id) + '">' + productPicture(item, null, 400) + "<span>" + escapeProductHtml(displayName(item.name)) + "</span><strong>" + moneyText(productPrice(item)) + "</strong></button>"; }).join("") + "</div></section>" : "") + "</div>";

    const inside = panel.querySelector(".product-window-inside");
    const find = function(selector) { return inside.querySelector(selector); };
    const showDelivery = function() { find("[data-delivery]").textContent = deliveryText() + (shopInfo.pickup ? ", or collect from the shop for free" : ""); };
    showDelivery();
    shopInfoReady.then(function() { if (inside.isConnected) showDelivery(); });

    let photoIndex = 0;
    const showPhoto = function(index) {
        photoIndex = (index + photos.length) % photos.length;
        find(".product-photo-large .picture").outerHTML = productPicture(product, photos[photoIndex], 1200, true);
        find(".photo-count").textContent = photoIndex + 1 + " / " + photos.length;
        inside.querySelectorAll("[data-photo]").forEach(function(button) { button.setAttribute("aria-pressed", String(Number(button.dataset.photo) === photoIndex)); });
    };
    if (photos.length > 1) enableSwipe(find(".product-photo-large"), function() { showPhoto(photoIndex - 1); }, function() { showPhoto(photoIndex + 1); });

    let quantity = 1;
    const showSaved = function() { const saved = myList.includes(product.name); find(".product-save").setAttribute("aria-pressed", String(saved)); find(".product-save span").textContent = saved ? "Saved" : "Save"; };
    showSaved();
    inside.addEventListener("click", function(event) {
        const button = event.target.closest("button");
        if (!button) return;
        if (button.matches(".is-previous")) showPhoto(photoIndex - 1);
        else if (button.matches(".is-next")) showPhoto(photoIndex + 1);
        else if (button.dataset.photo) showPhoto(Number(button.dataset.photo));
        else if (button.dataset.step) {
            if (quantity + Number(button.dataset.step) > stock) showShopToast("That's all we have of this one right now.", null, null, "warning");
            quantity = Math.min(stock, Math.max(1, quantity + Number(button.dataset.step)));
            find(".quantity output").textContent = quantity;
            const add = find(".add-to-cart");
            add.dataset.label = quantity > 1 ? "Add " + quantity + " · " + moneyText(quantity * price) : "Add to cart";
            if (!add.classList.contains("is-added")) add.textContent = add.dataset.label;
        } else if (button.matches(".add-to-cart")) { if (addToCart(product.name, find('input[name="details-colour"]:checked')?.value || "", quantity)) showAddToCartSuccess(button); }
        else if (button.matches(".product-save")) { if (myList.includes(product.name)) removeFromMyList(product.name); else addToMyList(product.name); showSaved(); }
        else if (button.matches(".product-category-link")) { panel.close(); openCategory(group.slug); }
        else if (button.dataset.similar) openProductDetails(catalogProducts.find(function(item) { return String(item.id) === button.dataset.similar; }));
    });
    document.body.classList.add("product-window-open");
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
    panel.querySelector(".window-close").focus({ preventScroll: true });
}

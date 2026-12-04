// ==========================================
// RAY'S ENTERPRISE - ADMIN PANEL
// ==========================================


// ==========================================
// LOAD PRODUCTS
// ==========================================

let products = [];

let adminToken = sessionStorage.getItem("rays-admin-token") || "";
// owner, staff (a helper) or cashier. The server decides; this only keeps the pages tidy.
let adminRole = sessionStorage.getItem("rays-admin-role") || "";
const MANAGER_PAGES = ["inventory", "purchases", "reports"];
function isCashier() { return adminRole === "cashier"; }
function setAdminRole(role) {
    adminRole = role || "";
    try { if (adminRole) sessionStorage.setItem("rays-admin-role", adminRole); else sessionStorage.removeItem("rays-admin-role"); } catch (error) { /* asked again next time */ }
    document.body.classList.toggle("is-manager", adminRole === "owner" || adminRole === "staff");
    document.dispatchEvent(new CustomEvent("admin:role"));
}
setAdminRole(adminToken ? adminRole : "");
async function loadAdminRole() {
    if (!adminToken) return;
    try { const response = await adminRequest("/api/admin/me"); if (response) setAdminRole((await response.json()).role); } catch (error) { /* the pages that need it say so */ }
}
let adminRoleReady = loadAdminRole();
function syncAdminChrome() { document.body.classList.toggle("admin-signed-in", Boolean(adminToken)); }

// Customer names, notes, reviews and product names come from public forms.
// Escape them before putting them into innerHTML so they show as plain text.
function escapeAdminHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, function(char) {
        return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char];
    });
}

function getApiUrl() {
    return (window.RAYS_API_URL || "").replace(/\/$/, "");
}

function normalizeAdminProductCategory(category) {
    const value = String(category || "").trim().toLowerCase().replace(/&/g, "and").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    if (value === "kitchen dining" || value === "kitchen and dining") return "kitchenware";
    if (value === "furniture") return "seat-covers";
    if (value === "bedding" || value === "beddings" || value === "bedding linen" || value === "beddings and linens") return "bedding-and-linens";
    if (value === "home decor" || value === "wall decor" || value === "home decor and wall decor") return "home-decor-and-wall-decor";
    if (value === "mats rugs" || value === "mats and rugs") return "mats-and-rugs";
    return category;
}

async function adminRequest(path, options = {}) {
    if (!adminToken) {
        showAdminMessage("Sign in above before changing products.", "error");
        return null;
    }

    const response = await fetch(getApiUrl() + path, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + adminToken,
            ...(options.headers || {})
        }
    });

    if (!response.ok) {
        const body = await response.json().catch(function() { return {}; });
        if (response.status === 401) {
            sessionStorage.removeItem("rays-admin-token");
            adminToken = "";
            window.adminSessionExpired = true;
            updateAdminLoginStatus();
            if (adminLoginStatus) adminLoginStatus.textContent = "Please sign in again. Your unfinished work is still here.";
            throw new Error("Please sign in again.");
        }
        throw new Error(body.error || "The server could not save this change.");
    }

    return response;
}

async function fetchAdminProductList(path, timeoutMs) {
    const controller = new AbortController();
    const timeout = setTimeout(function() { controller.abort(); }, timeoutMs || 90000);
    try {
        const response = await fetch(path, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Could not load products.");
        return await response.json();
    } finally {
        clearTimeout(timeout);
    }
}

async function loadAdminProducts() {
    const apiUrl = getApiUrl();
    const base = (apiUrl || "") + "/api/products";
    try {
        const summaryProducts = await fetchAdminProductList(base + "?summary=1&v=" + Date.now(), 30000);
        products = summaryProducts.map(function(product) { return { ...product, category: normalizeAdminProductCategory(product.category) }; });
        updateDashboard();
        document.dispatchEvent(new CustomEvent("admin:products"));

        let fullProducts;
        try {
            fullProducts = await fetchAdminProductList(base + "?catalog=1&v=" + Date.now(), 30000);
        } catch (firstImageError) {
            await new Promise(function(resolve) { setTimeout(resolve, 1500); });
            fullProducts = await fetchAdminProductList(base + "?catalog=1&retry=1&v=" + Date.now(), 30000);
        }
        if (Array.isArray(fullProducts)) {
            products = fullProducts.map(function(product) {
                const resolveImageUrl = function(value) {
                    return typeof value === "string" && value.startsWith("/") ? apiUrl + value : value;
                };
                return {
                    ...product,
                    category: normalizeAdminProductCategory(product.category),
                    image: resolveImageUrl(product.image),
                    image_url: resolveImageUrl(product.image_url),
                    images: Array.isArray(product.images) ? product.images.map(resolveImageUrl) : []
                };
            });
            updateDashboard();
            document.dispatchEvent(new CustomEvent("admin:products"));
        }
    } catch (error) {
        console.warn("Could not load products from the store server.", error);
        if (!products.length) showAdminMessage("The products could not be loaded. Check your connection, then open this page again.", "error");
    }
}

const migrateProductImagesButton = document.getElementById("migrateProductImagesButton");
const productImageMigrationStatus = document.getElementById("productImageMigrationStatus");
if (migrateProductImagesButton) {
    migrateProductImagesButton.addEventListener("click", async function() {
        if (!adminToken) {
            showAdminMessage("Sign in above before moving product photos to Storage.", "error");
            return;
        }
        if (!await askAdmin({ title: "Move older photos?", body: "Every photo is kept. Make a database backup first. This can take several minutes.", yes: "Move photos" })) return;

        migrateProductImagesButton.disabled = true;
        if (productImageMigrationStatus) productImageMigrationStatus.textContent = "Starting image migration…";
        try {
            let remainingProducts = 1;
            let after = 0;
            let moved = 0;
            let waiting = 0;
            while (remainingProducts > 0) {
                const response = await adminRequest("/api/admin/migrate-images", {
                    method: "POST",
                    body: JSON.stringify({ limit: 5, after: after })
                });
                if (!response) return;
                const result = await response.json();
                remainingProducts = Number(result.remainingProducts) || 0;
                after = Number(result.lastId) || 0;
                moved += Number(result.migratedImages) || 0;
                waiting += Number(result.leftForLater) || 0;
                if (productImageMigrationStatus) productImageMigrationStatus.textContent = moved + " photos moved. " + remainingProducts.toLocaleString() + " products to go.";
            }
            if (productImageMigrationStatus) productImageMigrationStatus.textContent = moved + " photos moved." + (waiting ? " " + waiting + " can't be read right now and stay where they are. Try again later." : " All photos are in storage.");
            await loadAdminProducts();
        } catch (error) {
            if (productImageMigrationStatus) productImageMigrationStatus.textContent = error.message || "Image migration failed. Check the API logs.";
        } finally {
            migrateProductImagesButton.disabled = false;
        }
    });
}

const adminLoginForm = document.getElementById("adminLoginForm");
const adminLoginStatus = document.getElementById("adminLoginStatus");
const adminLogoutButton = document.getElementById("adminLogoutButton");
const adminLoginSection = document.getElementById("admin-login");

function updateAdminLoginStatus() {
    syncAdminChrome();
    if (adminLoginStatus) adminLoginStatus.textContent = adminToken ? "Signed in" : "";
    if (adminLogoutButton) adminLogoutButton.style.display = adminToken ? "inline-block" : "none";
    if (adminLoginSection) {
        if (adminToken) {
            adminLoginSection.classList.add("hidden");
            adminLoginSection.setAttribute("aria-hidden", "true");
        } else {
            adminLoginSection.classList.remove("hidden");
            adminLoginSection.setAttribute("aria-hidden", "false");
        }
    }
}

// Called by admin-login.js when the owner signs back in after a session ended.
window.resumeAdminSession = function(token) {
    adminToken = token;
    window.adminSessionExpired = false;
    updateAdminLoginStatus();
    adminRoleReady = loadAdminRole();
    loadSharedOrders();
    showAdminMessage("Signed in. You can carry on where you stopped.");
};

if (adminLogoutButton) {
    adminLogoutButton.addEventListener("click", async function() {
        // A signed-out device stops getting the shop's notifications.
        try { await window.raysAdmin.removeDevice(); } catch (error) { /* sign out anyway */ }
        sessionStorage.removeItem("rays-admin-token");
        adminToken = "";
        setAdminRole("");
        updateAdminLoginStatus();
    });
}


const MAX_PRODUCT_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_PRODUCT_IMAGE_COUNT = 8;
const MAX_PRODUCT_IMAGE_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_PRODUCT_IMAGE_PAYLOAD_BYTES = 16 * 1024 * 1024;
function getProductImages(product) {
    const images = Array.isArray(product && product.images) ? product.images : [];
    const legacy = product && (product.image_url || product.image);
    return [...new Set([legacy, ...images].filter(value => typeof value === "string" && value.trim()))];
}
function validateImageFiles(files) {
    if (files.length > MAX_PRODUCT_IMAGE_COUNT) { showAdminMessage("Please choose no more than " + MAX_PRODUCT_IMAGE_COUNT + " images.", "error"); return false; }
    if (files.some(file => !/^image\/(jpeg|png|webp|avif|gif|tiff|svg\+xml)$/i.test(file.type))) { showAdminMessage("Use JPEG, PNG, WebP, AVIF, GIF, TIFF, or SVG product images.", "error"); return false; }
    if (files.some(file => file.size > MAX_PRODUCT_IMAGE_BYTES)) { showAdminMessage("Each original image must be smaller than 15 MB.", "error"); return false; }
    if (files.reduce((sum, file) => sum + file.size, 0) > MAX_PRODUCT_IMAGE_TOTAL_BYTES) { showAdminMessage("The selected original images must total less than 40 MB.", "error"); return false; }
    return true;
}
async function readImageFiles(files) {
    function readDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = event => resolve(event.target.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    }

    async function optimize(file) {
        if (!/^image\/(jpeg|png|webp|avif)$/i.test(file.type)) return readDataUrl(file);

        const objectUrl = URL.createObjectURL(file);
        try {
            const source = await new Promise((resolve, reject) => {
                const image = new Image();
                image.onload = () => resolve(image);
                image.onerror = () => reject(new Error("Could not read the selected image."));
                image.src = objectUrl;
            });
            const maxDimension = 1400;
            const scale = Math.min(1, maxDimension / Math.max(source.naturalWidth, source.naturalHeight));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
            const context = canvas.getContext("2d");
            if (!context) return readDataUrl(file);
            context.drawImage(source, 0, 0, canvas.width, canvas.height);
            const optimized = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.82));
            return readDataUrl(optimized || file);
        } finally {
            URL.revokeObjectURL(objectUrl);
        }
    }

    const images = [];
    for (const file of files) images.push(await optimize(file));
    const payloadBytes = images.reduce(function(total, value) {
        const encoded = String(value).split(",", 2)[1] || "";
        return total + Math.floor(encoded.length * 0.75);
    }, 0);
    if (payloadBytes > MAX_PRODUCT_IMAGE_PAYLOAD_BYTES) {
        throw new Error("The optimized images are still too large to upload together. Choose fewer images or reduce their size.");
    }
    return images;
}

function adminPhoto(product, width, chosen) {
    const photo = chosen || getProductImages(product)[0] || product.image_url || product.image || "";
    if (/\/api\/products\/[^/]+\/images\/\d+\?v=/.test(photo)) return photo + "&w=" + width;
    const index = Array.isArray(product.images) ? product.images.indexOf(photo) : -1;
    if (index < 0 || !/^https?:/.test(photo)) return photo;
    return getApiUrl() + "/api/products/" + encodeURIComponent(product.id) + "/images/" + index + "?v=" + encodeURIComponent(photo.slice(-40)) + "&w=" + width;
}

function showMoreButton(remaining, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "admin-show-more";
    button.textContent = "Show more (" + remaining + " more)";
    button.addEventListener("click", onClick);
    return button;
}

// ==========================================
// ORDERS, MESSAGES AND REVIEWS
// ==========================================

let sharedOrders = [];
function renderSharedOrders() {
    document.dispatchEvent(new CustomEvent("admin:orders"));
}

async function loadSharedOrders() {
    if (!adminToken) return;
    try {
        const response = await adminRequest("/api/orders");
        if (!response) return;
        const latestOrders = await response.json();
        sharedOrders = latestOrders;
        renderSharedOrders();
        updateDashboard();
    } catch (error) {
        console.warn("Could not load shared orders.", error);
    }
}

function orderLabel(orderId) {
    const order = sharedOrders.find(function(item) { return Number(item.id) === Number(orderId); });
    return (order && order.orderNumber) || ("No." + String(orderId).padStart(3, "0"));
}

// Phone number for tel: and wa.me links (Kenyan 07xx/01xx -> 2547xx/2541xx).
function orderPhoneDigits(phone) {
    const digits = String(phone || "").replace(/\D/g, "");
    if (/^0[17]\d{8}$/.test(digits)) return "254" + digits.slice(1);
    return digits;
}

async function updateOrderStatusById(orderId, newStatus) {
    const order = sharedOrders.find(function(item) { return Number(item.id) === Number(orderId); });
    if (order && (order.status || "Pending") === newStatus) return;
    const question = newStatus === "Cancelled"
        ? { title: "Cancel order " + orderLabel(orderId) + "?", yes: "Cancel the order", no: "Keep the order", danger: true }
        : { title: "Change order " + orderLabel(orderId) + " to " + newStatus + "?", yes: "Yes, change it", no: "Not now" };
    if (!await askAdmin(question)) {
        renderSharedOrders();
        return;
    }
    const restock = newStatus === "Cancelled" && await askAdmin({ title: "Put the items back in stock?", body: "Choose yes if order " + orderLabel(orderId) + " never left the shop, or came back.", yes: "Yes, put back", no: "No" });
    try {
        const response = await adminRequest("/api/orders/" + orderId, {
            method: "PATCH",
            body: JSON.stringify({ status: newStatus, restock: restock })
        });
        if (!response) return;
        const updatedOrder = await response.json();
        sharedOrders = sharedOrders.map(function(order) {
            return Number(order.id) === Number(orderId) ? updatedOrder : order;
        });
        renderSharedOrders();
        updateDashboard();
        showAdminMessage("Order " + orderLabel(orderId) + (newStatus === "Cancelled" ? " is cancelled" + (restock ? " and its items are back in stock." : ".") : " is updated."));
    } catch (error) {
        showAdminMessage(error.message || "Could not update this order.", "error");
    }
}

// Customer messages inbox (from the shop's Contact page).
const MESSAGES_SEEN_KEY = "rays-admin-messages-seen";
async function loadContactMessages(markSeen) {
    if (!adminToken) return;
    try {
        const response = await adminRequest("/api/contact-messages");
        if (!response) return;
        const messages = await response.json();
        const lastSeen = Number(localStorage.getItem(MESSAGES_SEEN_KEY) || 0);
        const unread = messages.filter(function(item) { return new Date(item.created_at).getTime() > lastSeen; }).length;
        setAdminTabBadge("messages-unread-count", unread);
        setAdminTabBadge("tab-messages-count", unread);
        document.dispatchEvent(new CustomEvent("admin:messages", { detail: { messages: messages, seen: lastSeen } }));
        if (markSeen && messages.length) {
            localStorage.setItem(MESSAGES_SEEN_KEY, String(Date.now()));
            setAdminTabBadge("messages-unread-count", 0);
            setAdminTabBadge("tab-messages-count", 0);
        }
    } catch (error) {
        if (markSeen) showAdminMessage("Messages could not be loaded. Check your connection and try again.", "error");
    }
}
document.addEventListener("admin:view", function(event) { if (event.detail === "messages") loadContactMessages(true); });
setTimeout(function() { loadContactMessages(false); }, 1500);

async function markOrderPaid(order) {
    const label = order.orderNumber || ("No." + String(order.id).padStart(3, "0"));
    if (!await askAdmin({ title: "Mark order " + label + " as paid?", body: "KSh " + Number(order.total || 0).toLocaleString() + ". Only do this after you have seen the money arrive.", yes: "Mark as paid" })) return;
    try {
        const response = await adminRequest("/api/orders/" + order.id, {
            method: "PATCH",
            body: JSON.stringify({ paymentStatus: "Paid" })
        });
        if (!response) return;
        const updatedOrder = await response.json();
        sharedOrders = sharedOrders.map(function(item) {
            return Number(item.id) === Number(order.id) ? updatedOrder : item;
        });
        renderSharedOrders();
        showAdminMessage("Order " + label + " is marked as paid.");
    } catch (error) {
        showAdminMessage(error.message || "Could not update this order.", "error");
    }
}

async function deleteOrderById(orderId) {
    if (!await askAdmin({ title: "Delete order " + orderLabel(orderId) + "?", body: "This can't be undone.", yes: "Delete", danger: true })) return;
    const order = sharedOrders.find(function(item) { return Number(item.id) === Number(orderId); });
    const restock = order && order.status !== "Cancelled" && order.status !== "Completed"
        && await askAdmin({ title: "Put the items back in stock?", body: "Choose yes if the order never left the shop, or came back.", yes: "Yes, put back", no: "No" });
    try {
        const response = await adminRequest("/api/orders/" + orderId + (restock ? "?restock=1" : ""), { method: "DELETE" });
        if (!response) return;
        const label = orderLabel(orderId);
        sharedOrders = sharedOrders.filter(function(order) { return Number(order.id) !== Number(orderId); });
        renderSharedOrders();
        updateDashboard();
        showAdminMessage("Order " + label + " is deleted.");
    } catch (error) {
        showAdminMessage(error.message || "Could not delete this order.", "error");
    }
}

// Filled in by admin-customers.js.
let displayAdminReviews = async function() {};

async function deleteReview(reviewId) {
    if (!await askAdmin({ title: "Delete this review?", body: "This can't be undone.", yes: "Delete", danger: true })) return;
    try {
        const response = await adminRequest("/api/reviews/" + reviewId, { method: "DELETE" });
        if (response) { await displayAdminReviews(); showAdminMessage("The review is deleted."); }
    } catch (error) {
        showAdminMessage(error.message || "Could not delete this feedback.", "error");
    }
}

function updateDashboard() {
    const waiting = sharedOrders.filter(function(order) { return (order.status || "Pending") === "Pending"; }).length;
    setAdminTabBadge("tab-orders-count", waiting);
    setAdminTabBadge("menu-orders-count", waiting);
    ["tab-orders-count", "menu-orders-count"].forEach(function(id) { const badge = document.getElementById(id); if (badge) badge.title = waiting + (waiting === 1 ? " new order waiting" : " new orders waiting"); });
    document.dispatchEvent(new CustomEvent("admin:products"));
}

function loadSharedAdminData() {
    loadSharedOrders();
}

if (adminToken) loadSharedAdminData();
// Check for new orders only while someone is looking at this page.
setInterval(function() {
    if (adminToken && !document.hidden) loadSharedAdminData();
}, 30000);
document.addEventListener("visibilitychange", function() {
    if (adminToken && !document.hidden) loadSharedAdminData();
});


updateAdminLoginStatus();
loadAdminProducts();

// Manager navigation and appearance preferences
(function setupManagerLayout() {
    const panels = { dashboard: document.getElementById("admin-dashboard"), inventory: document.getElementById("inventory-workspace"), reports: document.getElementById("reports-panel"), purchases: document.getElementById("purchases-panel"), products: document.getElementById("products-panel"), offline: document.getElementById("offline-sale-section"), orders: document.getElementById("orders-panel"), quotations: document.getElementById("quotations-panel"), receipts: document.getElementById("receipts-panel"), customers: document.getElementById("customers-panel"), feedback: document.getElementById("feedback-inbox"), messages: document.getElementById("messages-inbox"), settings: document.getElementById("admin-settings") };
    const show = function(view) {
        if (isCashier() && MANAGER_PAGES.includes(view)) view = "dashboard";
        Object.values(panels).forEach(function(panel) { if (panel) panel.hidden = true; });
        if (panels[view]) panels[view].hidden = false;
        document.dispatchEvent(new CustomEvent("admin:view", { detail: view }));
    };
    window.showAdminView = show;
    show("dashboard");
    // Someone whose job was changed while this page was open.
    document.addEventListener("admin:role", function() { if (isCashier() && MANAGER_PAGES.includes(document.body.dataset.adminView)) show("dashboard"); });
    document.querySelectorAll(".admin-sidebar a").forEach(function(link) { link.addEventListener("click", function(event) { event.preventDefault(); show(link.dataset.view); }); });
    // Light or dark: the icon at the top and the choice in Settings do the same.
    const themeButton = document.getElementById("admin-theme");
    window.setAdminTheme = function(theme) {
        const dark = theme === "dark";
        document.body.classList.toggle("admin-dark", dark);
        try { localStorage.setItem("rays-admin-theme", theme); } catch (error) { /* only for now */ }
        const radio = document.querySelector('input[name="adminTheme"][value="' + theme + '"]'); if (radio) radio.checked = true;
        themeButton.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (dark ? "M12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400" : "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z") + '"/></svg>';
        themeButton.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
        themeButton.title = dark ? "Light mode" : "Dark mode";
    };
    let saved = "light"; try { saved = localStorage.getItem("rays-admin-theme") === "dark" ? "dark" : "light"; } catch (error) { /* light */ }
    window.setAdminTheme(saved);
    themeButton.addEventListener("click", function() { window.setAdminTheme(document.body.classList.contains("admin-dark") ? "light" : "dark"); });

})();



// ==========================================
// CUSTOMER GOOGLE SIGN-IN
// ==========================================

(function setupCustomerAuth() {
    const accountButton = document.getElementById("customer-auth-button");
    const page = document.getElementById("account-page");
    const back = document.getElementById("account-back-button");
    const status = document.getElementById("account-page-status");
    const title = document.getElementById("account-page-title");
    const signIn = document.getElementById("account-page-sign-in");
    const createAccount = document.getElementById("account-page-create");
    const signOut = document.getElementById("account-page-sign-out");
    if (!accountButton || !page) return;
    const supabaseUrl = window.RAYS_SUPABASE_URL || "https://tayhupalvkpxdnldyngl.supabase.co";
    const supabaseAnonKey = window.RAYS_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRheWh1cGFsdmtweGRubGR5bmdsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU5NjgwMzAsImV4cCI6MjEwMTU0NDAzMH0.Jh2fFqku86_5WVbwYB4u4nxoNcKolGD19nsME-D9CA";
    // The sign-in library is only downloaded for people who are signed in, are
    // coming back from Google, or open the account page.
    let client = null;
    let clientLoading = null;
    const loadClient = function() {
        if (!clientLoading) {
            clientLoading = new Promise(function(resolve) {
                const library = document.createElement("script");
                library.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
                library.onload = function() {
                    client = window.supabase && supabaseUrl && supabaseAnonKey ? window.supabase.createClient(supabaseUrl, supabaseAnonKey) : null;
                    if (client) {
                        client.auth.getSession().then(function(result) { update(result.data.session); });
                        client.auth.onAuthStateChange(function(_event, nextSession) { update(nextSession); });
                    }
                    resolve(client);
                };
                library.onerror = function() { clientLoading = null; library.remove(); resolve(null); };
                document.head.appendChild(library);
            });
        }
        return clientLoading;
    };
    let session = null;
    const update = function(nextSession) {
        session = nextSession;
        window.raysCustomerSession = session;
        const user = session && session.user;
        if (user) {
            const name = user.user_metadata?.full_name || user.email || "Customer";
            title.textContent = "Your account"; status.textContent = "Signed in as " + name;
            signIn.hidden = true; createAccount.hidden = true; signOut.hidden = false;
        } else {
            title.textContent = "Welcome"; status.textContent = "Sign in to save your list and view your orders.";
            signIn.hidden = false; createAccount.hidden = false; signOut.hidden = true;
        }
    };
    const openPage = function() { loadClient(); page.hidden = false; document.body.classList.add("account-page-open"); update(session); window.scrollTo(0, 0); };
    const closePage = function() { page.hidden = true; document.body.classList.remove("account-page-open"); };
    const startGoogle = async function() {
        await loadClient();
        if (!client) { showShopToast("Sign-in is temporarily unavailable. Please try again later.", null, null, "warning"); return; }
        const redirectBase = /^(localhost|127\.)/.test(window.location.hostname) ? "https://rays-enterprise-sw87.vercel.app" : window.location.origin;
        const result = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: redirectBase + window.location.pathname } });
        if (result.error) showShopToast("Google sign-in is not available yet. Please try again later.", null, null, "warning");
    };
    accountButton.addEventListener("click", openPage);
    back.addEventListener("click", closePage);
    signIn.addEventListener("click", startGoogle); createAccount.addEventListener("click", startGoogle);
    signOut.addEventListener("click", async function() { if (client) await client.auth.signOut(); update(null); });
    let signedInBefore = false;
    try { signedInBefore = Object.keys(localStorage).some(function(key) { return /^sb-.+-auth-token/.test(key); }); } catch (error) { /* storage blocked */ }
    if (signedInBefore || /[?&#](code|access_token|error_description)=/.test(location.href)) loadClient();
})();

// ==========================================
// RAY'S ENTERPRISE
// CUSTOMER CATALOG
// ==========================================


// ==========================================
// GLOBAL VARIABLES
// ==========================================

// The cart is kept on this device so it survives a refresh or closing the tab.
const CART_STORAGE_KEY = "rays-cart";

function loadSavedCart() {
    try {
        const saved = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || "[]");
        return Array.isArray(saved)
            ? saved.filter(function(item) { return item && item.name && Number(item.quantity) > 0; })
            : [];
    } catch (error) {
        return [];
    }
}

function saveCart() {
    try { localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart)); } catch (error) { /* storage full or blocked */ }
}

// Refresh saved cart items from the live catalog: current price and stock,
// quantities capped at what is in stock, and items no longer sold removed.
let catalogIsFresh = false;

function syncCartWithCatalog() {
    // The list saved from the last visit may be old, so it never changes the cart.
    if (!catalogProducts.length || !catalogIsFresh) return;
    cart = cart.filter(function(item) {
        const product = catalogProducts.find(function(entry) {
            return item.id != null ? String(entry.id) === String(item.id) : entry.name === item.name;
        });
        if (!product) return false;
        const stock = Number(product.stock) || 0;
        if (stock <= 0) return false;
        item.id = product.id;
        item.name = product.name;
        item.price = Number(product.price);
        item.image = photoAt(product, getProductImages(product)[0], 400);
        item.stock = stock;
        item.quantity = Math.min(Number(item.quantity) || 1, stock);
        return true;
    });
}

let cart = loadSavedCart();

let myList = getMyList();

let currentCategory = "all";
let catalogProducts = [];
// Customer-selectable light/dark storefront theme.
const themeToggle = document.getElementById("theme-toggle");
const savedTheme = localStorage.getItem("rays-theme") || "light";

function applyTheme(theme) {
    const darkMode = theme === "dark";
    document.body.classList.toggle("dark-mode", darkMode);
    if (themeToggle) {
        themeToggle.textContent = darkMode ? "Light mode" : "Dark mode";
        themeToggle.setAttribute("aria-label", darkMode ? "Switch to light mode" : "Switch to dark mode");
    }
}

applyTheme(savedTheme);
if (themeToggle) {
    themeToggle.addEventListener("click", function() {
        const nextTheme = document.body.classList.contains("dark-mode") ? "light" : "dark";
        localStorage.setItem("rays-theme", nextTheme);
        applyTheme(nextTheme);
    });
}


// ==========================================
// MPESA
// ==========================================

const MPESA_PAYBILL = "522533";
const MPESA_ACCOUNT = "8061372";


// ==========================================
// STORAGE
// ==========================================

function getProducts() {

    return JSON.parse(
        localStorage.getItem("products")
    ) || [];

}


function saveProducts(products) {

    localStorage.setItem(
        "products",
        JSON.stringify(products)
    );

}


function getOrders() {

    return JSON.parse(
        localStorage.getItem("orders")
    ) || [];

}


function saveOrders(orders) {

    localStorage.setItem(
        "orders",
        JSON.stringify(orders)
    );

}


// ==========================================
// CART TOTAL
// ==========================================

function getCartTotal() {

    let total = 0;

    cart.forEach(function(product) {

        total +=
            Number(product.price) *
            Number(product.quantity);

    });

    return total;

}


// ==========================================
// SHOW CHECKOUT
// ==========================================

// Kenyan mobile numbers: 07xx / 01xx, with or without +254 / 254.
// Returns the number as 07xxxxxxxx / 01xxxxxxxx, or "" if it isn't valid.
function normalizeKenyanPhone(value) {
    const digits = String(value || "").replace(/[\s().-]/g, "");
    const match = digits.match(/^(?:\+?254|0)?([17]\d{8})$/);
    return match ? "0" + match[1] : "";
}

function setFieldError(fieldId, message) {
    const field = document.getElementById(fieldId);
    const error = document.getElementById(fieldId + "-error");
    if (field) field.setAttribute("aria-invalid", message ? "true" : "false");
    if (error) {
        error.textContent = message || "";
        error.hidden = !message;
    }
}

// Order summary at the top of checkout, and the total on the Place order button.
function renderCheckoutSummary() {
    const summary = document.getElementById("checkout-summary");
    const placeOrderButton = document.getElementById("place-order-button");
    const total = getCartTotal();
    const itemCount = cart.reduce(function(sum, item) { return sum + Number(item.quantity || 0); }, 0);
    if (placeOrderButton && !placeOrderButton.disabled) {
        placeOrderButton.textContent = cart.length ? "Place order – KSh " + total.toLocaleString() : "Place order";
    }
    if (!summary) return;
    summary.innerHTML =
        "<h3>Order summary <span>" + itemCount + (itemCount === 1 ? " item" : " items") + "</span></h3>" +
        "<ul>" + cart.map(function(item) {
            const lineTotal = Number(item.price) * Number(item.quantity);
            return "<li><span>" + escapeProductHtml(displayName(item.name)) + (item.color ? " <small>(" + escapeProductHtml(displayName(item.color)) + ")</small>" : "") +
                " × " + Number(item.quantity) + "</span><strong>KSh " + lineTotal.toLocaleString() + "</strong></li>";
        }).join("") + "</ul>" +
        "<p class='checkout-summary-delivery'><span>Delivery</span><span>Confirmed when we call you</span></p>" +
        "<p class='checkout-summary-total'><span>Total for items</span><strong>KSh " + total.toLocaleString() + "</strong></p>" +
        "<button type='button' class='checkout-edit-cart' onclick='hideCheckout()'>Edit cart</button>";
}

function showCheckout(event) {
    if (event) event.preventDefault();
    if (cart.length === 0) {
        showShopToast("Your cart is empty – add a product first.", null, null, "warning");
        showProducts();
        return;
    }


    hideAllSections();


    const checkout =
        document.getElementById("checkout");


    if (!checkout) {
        return;
    }


        checkout.style.display = "block";
    updatePaymentAmount();
    updatePaymentMethod();
    renderCheckoutSummary();
    scrollToTop();

}


// ==========================================
// HIDE CHECKOUT
// ==========================================

function hideCheckout() {

    const checkout =
        document.getElementById("checkout");


    const cartSection =
        document.getElementById("cart");


    if (checkout) {

        checkout.style.display = "none";

    }


    if (cartSection) {

        cartSection.style.display = "block";


        scrollToTop();

    }

}


// ==========================================
// HIDE MAIN SECTIONS
// ==========================================

function scrollToTop() {
    window.scrollTo({ top: 0, behavior: "instant" });
    markActivePage();
}

function markActivePage() {
    const isShowing = function(id) {
        const section = document.getElementById(id);
        return Boolean(section && section.style.display !== "none" && section.offsetHeight);
    };
    [["customer-welcome", "#customer-dashboard-toggle"], ["my-list", 'a[href="#my-list"]'], ["my-orders", 'a[href="#my-orders"]'], ["reviews", 'a[href="#reviews"]'], ["contact", 'a[href="#contact"]']].forEach(function(page) {
        const link = document.querySelector("#customer-sidebar " + page[1]);
        if (!link) return;
        if (isShowing(page[0])) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
    });
    markActiveCategory(isShowing("products") && !(searchInput && searchInput.value.trim()) ? currentCategory : "");
}

function hideAllSections() {

    const sections = [

        "products",

        "cart",

        "my-list",

        "checkout",

        "order-confirmation",

        "my-orders",

        "reviews",

        "contact",

        "customer-trust",

        "customer-welcome"

    ];


    sections.forEach(function(id) {

        const section =
            document.getElementById(id);


        if (section) {

            section.style.display = "none";

        }

    });

}


function showContact(event) {
    if (event) event.preventDefault();
    hideAllSections();
    const contact = document.getElementById("contact");
    if (contact) { contact.style.display = "block"; scrollToTop(); }
}

function showReviews(event) {
    if (event) event.preventDefault();
    hideAllSections();
    const reviews = document.getElementById("reviews");
    if (reviews) { reviews.style.display = "block"; scrollToTop(); }
}

function showCustomerDashboard(event) {
    if (event) event.preventDefault();
    hideAllSections();
    const dashboard = document.getElementById("customer-welcome");
    if (dashboard) { dashboard.style.display = "block"; scrollToTop(); }
}

// ==========================================
// SHOW PRODUCTS
// ==========================================

function showProducts(event) {

    if (event) {

        event.preventDefault();

    }


    hideAllSections();


    const products =
        document.getElementById("products");


    if (products) {

        products.style.display = "block";

        scrollToTop();

    }

}


// ==========================================
// MY LIST (SAVED PRODUCTS)
// ==========================================

function showCart(event) {

    if (event) {
        event.preventDefault();
    }

    hideAllSections();
    displayCart();

    const section = document.getElementById("cart");

    if (section) {
        section.style.display = "block";
        scrollToTop();
    }

}

function showMyList(event) {

    if (event) {
        event.preventDefault();
    }

    hideAllSections();
    displayMyList();

    const section = document.getElementById("my-list");

    if (section) {
        section.style.display = "block";
        scrollToTop();
    }

}


function updateMyListCount() {
    myList = Array.from(new Set((Array.isArray(myList) ? myList : []).filter(Boolean)));
    const count = document.getElementById("my-list-count");
    if (count) count.textContent = String(myList.length);
    document.querySelectorAll(".tile-save").forEach(function(button) { button.setAttribute("aria-pressed", String(myList.includes(button.dataset.product))); });
}

function addToMyList(productName) {
    updateMyListCount();
    if (myList.includes(productName)) {
        showShopToast("Already in My List", "View list", function() { showMyList(); });
        return;
    }
    myList.push(productName);
    saveMyList();
    updateMyListCount();
    displayMyList();
    showShopToast("Saved to My List", "View list", function() { showMyList(); });
}

function removeFromMyList(productName) {
    myList = myList.filter(function(item) { return item !== productName; });
    saveMyList();
    updateMyListCount();
    displayMyList();
}
function displayMyList() {

    const items = document.getElementById("my-list-items");
    const count = document.getElementById("my-list-count");

    if (count) {
        count.textContent = myList.length;
    }

    if (!items) {
        return;
    }

    items.innerHTML = "";

    if (myList.length === 0) {
        items.innerHTML = `
            <div class="empty-cart">
                <h3>Your list is empty</h3>
                <p>Save products to find them easily later.</p>
            </div>
        `;
        return;
    }

    const products = catalogProducts.length ? catalogProducts : getProducts();
    if (catalogProducts.length) {
        const cleanedList = myList.filter(function(productName) { return products.some(function(product) { return product.name === productName; }); });
        if (cleanedList.length !== myList.length) { myList = cleanedList; saveMyList(); }
    }
    updateMyListCount();

    myList.forEach(function(productName) {

        const product = products.find(function(item) {
            return item.name === productName;
        });

        if (!product) {
            return;
        }

        const item = document.createElement("article");
        item.className = "my-list-item";
        item.innerHTML = `
            <img src="${escapeProductHtml(photoAt(product, getProductImages(product)[0], 400) || "product-placeholder.svg")}" alt="" onerror="this.onerror=null;this.src='product-placeholder.svg'"
                    loading="lazy"
                    decoding="async"
                >
            <div>
                <h3>${escapeProductHtml(displayName(product.name))}</h3>
                <p>${Number(product.price) > 0 ? "KSh " + Number(product.price).toLocaleString() : "Ask for price"}</p>
            </div>
            <div class="my-list-actions">
                <button type="button" class="my-list-add-button">Add to Cart</button>
                <button type="button" class="remove-cart-button">Remove</button>
            </div>
        `;

        item.querySelector(".my-list-add-button").addEventListener("click", function(event) {
            // Products with colours need a choice first.
            if (Array.isArray(product.colors) && product.colors.length) { openProductDetails(product); return; }
            if (addToCart(product.name, "")) showAddToCartSuccess(event.currentTarget);
        });

        item.querySelector(".remove-cart-button").addEventListener("click", function() {
            removeFromMyList(product.name);
        });

        items.appendChild(item);

    });

}


// ==========================================
// ADD TO CART
// ==========================================

function addToCart(productName, color) {

    const products = catalogProducts.length ? catalogProducts : getProducts();


    const product =
        products.find(function(item) {

            return item.name === productName;

        });


    if (!product) {

        showShopToast("This product could not be found. Please refresh the page.", null, null, "warning");

        return;
    }


        if (!(Number(product.price) > 0)) {
        showShopToast("Please ask us for the price of " + product.name + " on WhatsApp.", null, null, "warning");
        return;
    }
    const stock =
        Number(product.stock) || 0;
    if (stock <= 0) {

        showShopToast(product.name + " is currently out of stock.", null, null, "warning");

        return;
    }


    const existingProduct =
        cart.find(function(item) {

            return (
                item.name === productName &&
                item.color === color
            );

        });


    if (existingProduct) {

        if (
            stock > 0 && existingProduct.quantity >= stock
        ) {

            showShopToast("Sorry, only " + stock + " " + product.name + " available.", null, null, "warning");

            return;
        }


        existingProduct.quantity++;

    } else {

        cart.push({

            id:
                product.id,

            name:
                product.name,

            image:
                photoAt(product, getProductImages(product)[0], 400),

            price:
                Number(product.price),

            quantity:
                1,

            stock:
                stock,

            color:
                color || ""

        });

    }


    displayCart();
    return true;

}


// ==========================================
// DISPLAY CART
// ==========================================

function displayCart() {

    syncCartWithCatalog();
    saveCart();

    const summaryBar = document.getElementById("cart-summary");
    if (summaryBar) summaryBar.hidden = cart.length === 0;
    const itemWord = document.getElementById("cart-item-word");
    if (itemWord) itemWord.textContent = cart.reduce(function(sum, item) { return sum + Number(item.quantity); }, 0) === 1 ? "item" : "items";

    const cartItems =
        document.getElementById(
            "cart-items"
        );


    const cartTotal =
        document.getElementById(
            "cart-total"
        );
const cartItemCount =
        document.getElementById(
            "cart-item-count"
        );
    const topCartItemCount = document.getElementById("top-cart-item-count");


    if (!cartItems) {
        return;
    }


    cartItems.innerHTML = "";


    let total = 0;

    let itemCount = 0;


    if (cart.length === 0) {

        cartItems.innerHTML = `

            <div class="empty-cart">

                <h3>
                    Your cart is empty
                </h3>

                <p>
                    Add some products to get started.
                </p>

                <button type="button" class="home-primary" onclick="showProducts()">Browse products</button>

            </div>

        `;


        if (cartTotal) {

            cartTotal.textContent =
                "0";

        }


        if (cartItemCount) {

            cartItemCount.textContent =
                "0";
            if (topCartItemCount) topCartItemCount.textContent = "0";

        }


        updatePaymentAmount();

        return;
    }


    cart.forEach(function(product, index) {

        const item =
            document.createElement("div");


        item.className =
            "cart-item";


        const itemTotal =
            Number(product.price) *
            Number(product.quantity);


        total += itemTotal;

        itemCount +=
            Number(product.quantity);


        item.innerHTML = `

            <div class="cart-item-info">

                <strong>
                    ${escapeProductHtml(displayName(product.name))}
                </strong>

                <span>KSh ${Number(product.price).toLocaleString()} each${product.color ? " · " + escapeProductHtml(displayName(product.color)) : ""}</span>

            </div>


            <div class="cart-item-controls">

                <button
                    type="button"
                    aria-label="Reduce quantity"
                    onclick="decreaseQuantity(${index})"
                    ${Number(product.quantity) <= 1 ? "disabled" : ""}
                >
                    −
                </button>


                <span class="cart-quantity" aria-live="polite">
                    ${product.quantity}
                </span>


                <button
                    type="button"
                    aria-label="Increase quantity"
                    onclick="increaseQuantity(${index})"
                >
                    +
                </button>

            </div>


            <div class="cart-item-total">

                <strong>
                    KSh ${itemTotal.toLocaleString()}
                </strong>


                <button
                    type="button"
                    class="remove-cart-button"
                    onclick="removeFromCart(${index})"
                >
                    Remove
                </button>

            </div>

        `;

        const productImage = document.createElement("img");
        productImage.className = "cart-item-image";
        productImage.src = product.image || "product-placeholder.svg";
        productImage.alt = product.name || "Product";
        productImage.loading = "lazy";
        productImage.onerror = function() { this.onerror = null; this.src = "product-placeholder.svg"; };
        item.prepend(productImage);


        cartItems.appendChild(item);

    });


    if (cartTotal) {

        cartTotal.textContent =
            total.toLocaleString();

    }


    if (cartItemCount) {

        cartItemCount.textContent =
            itemCount;
        if (topCartItemCount) topCartItemCount.textContent = itemCount;

    }


    updatePaymentAmount();

}


// ==========================================
// REMOVE CART ITEM
// ==========================================

function removeFromCart(index) {

    if (!cart[index]) {
        return;
    }


    const removed = cart.splice(index, 1)[0];


    displayCart();

    showShopToast(removed.name + " removed from cart", "Undo", function() {
        cart.splice(Math.min(index, cart.length), 0, removed);
        displayCart();
    });

}


// Small message at the top of the screen instead of a blocking popup.
// Optional action button (e.g. Undo). Disappears on its own.
function showShopToast(message, actionLabel, action, tone) {
    let toast = document.getElementById("shop-toast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "shop-toast";
        toast.className = "shop-toast";
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");
        document.body.appendChild(toast);
    }
    toast.className = "shop-toast" + (tone === "warning" ? " is-warning" : "");
    toast.innerHTML = "";
    const text = document.createElement("span");
    text.textContent = message;
    toast.appendChild(text);
    if (actionLabel && typeof action === "function") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = actionLabel;
        button.addEventListener("click", function() {
            hide();
            action();
        });
        toast.appendChild(button);
    }
    const hide = function() { toast.classList.remove("is-visible"); };
    void toast.offsetWidth;
    toast.classList.add("is-visible");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(hide, actionLabel || tone === "warning" ? 5000 : 2500);
}


// ==========================================
// INCREASE QUANTITY
// ==========================================

function increaseQuantity(index) {

    const cartProduct =
        cart[index];


    if (!cartProduct) {
        return;
    }


    const products = catalogProducts.length ? catalogProducts : getProducts();


    const currentProduct =
        products.find(function(product) {

            return product.name ===
                cartProduct.name;

        });


    if (!currentProduct) {

        showShopToast("This product is no longer available.", null, null, "warning");

        removeFromCart(index);

        return;
    }


    const stock =
        Number(currentProduct.stock) || 0;


    if (
        cartProduct.quantity >= stock
    ) {

        showShopToast("Only " + stock + " available in stock.", null, null, "warning");

        return;
    }


    cartProduct.quantity++;

    cartProduct.stock =
        stock;


    displayCart();

}


// ==========================================
// DECREASE QUANTITY
// ==========================================

function decreaseQuantity(index) {

    const product =
        cart[index];


    if (!product) {
        return;
    }


    // − stops at 1; removing an item is only done with the Remove button.
    if (product.quantity <= 1) {
        return;
    }

    product.quantity--;


    displayCart();

}


// ==========================================
// SEARCH
// ==========================================

const searchInput =
    document.getElementById(
        "searchInput"
    );

// Search lives in the header, so it can be used from any screen: make sure the
// product list is showing before filtering it.
function showProductsForSearch() {
    const productsSection = document.getElementById("products");
    if (!productsSection || productsSection.style.display === "block") return;
    hideAllSections();
    productsSection.style.display = "block";
    scrollToTop();
}

const searchButton = document.getElementById("search-submit");
if (searchInput && searchButton) {
    searchInput.addEventListener("keydown", function(event) {
        if (event.key === "Enter") { event.preventDefault(); searchButton.click(); }
    });
}
if (searchButton) {
    searchButton.addEventListener("click", function() {
        showProductsForSearch();
        filterProducts(currentCategory);
        if (searchInput) searchInput.blur();
        updateSearchEmptyState();
    });
}


function normalizeProductCategory(category) {
    const value = String(category || "").trim().toLowerCase().replace(/&/g, "and").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    if (value === "kitchen dining" || value === "kitchen and dining") return "kitchenware";
    if (value === "furniture") return "seat-covers";
    if (value === "bedding" || value === "beddings" || value === "bedding linen" || value === "beddings and linens") return "bedding-and-linens";
    if (value === "home decor" || value === "wall decor" || value === "home decor and wall decor") return "home-decor-and-wall-decor";
    if (value === "mats rugs" || value === "mats and rugs") return "mats-and-rugs";
    return category;
}

function categorySlug(category) {
    return String(category || "").toLowerCase().trim().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// Catalogue view: sort order, how many products show (Load more), heading and count.
const CATALOG_PAGE_SIZE = 24;
let catalogVisibleLimit = CATALOG_PAGE_SIZE;
let catalogFilterKey = "";
let catalogSort = "recommended";

// Products have been saved under many spellings of the same category. Each group
// below collects those spellings, so every product appears in exactly one place.
// A category that isn't listed still shows up, under its own name.
const CATEGORY_GROUPS = [
    { slug: "kitchenware", label: "Kitchen & Dining", icon: "M5 10h14v7a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM3 10h18M2.500 13.500H5M19 13.500h2.500M9.500 7c0-1.200 1-1.300 1-2.500M14 7c0-1.200 1-1.300 1-2.500", includes: ["kitchen-and-dining", "kitchen-dining", "kitchen"] },
    { slug: "bedding-and-linens", label: "Bedding & Linens", icon: "M3 6v13M3 16h18v3M21 16v-2a3 3 0 0 0-3-3h-7v5M7 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", includes: ["bedding", "beddings", "bedding-linens"] },
    { slug: "electronics", label: "Electronics & Appliances", icon: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4", includes: ["appliances", "electronics-and-appliances"] },
    { slug: "flowers-and-gardening", label: "Flowers & Gardening", icon: "M7 15h10l-1.200 6H8.200zM12 15V9.500M12 10.500c0-3.200-2-5.500-5.500-5.500 0 3.500 2 5.500 5.500 5.500zM12 13c0-2.800 1.800-4.800 5.200-4.800 0 3.200-1.800 4.800-5.200 4.800z", includes: ["flower-and-gardening", "flowers", "gardening"] },
    { slug: "storage-and-organization", label: "Storage & Organization", icon: "M4 8.500h16V20H4zM3 4h18v4.500H3zM10 12.500h4", includes: ["storage", "storage-organization"] },
    { slug: "home-essentials", label: "Home Essentials", icon: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z", includes: [] },
    { slug: "home-decor-and-wall-decor", label: "Home & Wall Decor", icon: "M4 4h16v16H4zM4 16l4.500-4.500 4 4 2.500-2.500 5 4.500M15.500 8.500h.01", includes: ["home-decor", "wall-decor", "decor"] },
    { slug: "bathroom", label: "Bathroom", icon: "M3 12h18v2a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM6 12V6a2 2 0 0 1 4 0M7.500 19l-1 2M16.500 19l1 2", includes: [] },
    { slug: "curtains", label: "Curtains & Rods", icon: "M3 4h18M5 4v16c3.200-2.500 5-7.500 5-16M19 4v16c-3.200-2.500-5-7.500-5-16", includes: ["curtains-and-wall-decor", "curtains-and-curtain-rods"] },
    { slug: "mats-and-rugs", label: "Carpets, Mats & Rugs", icon: "M4 6.500h16v11H4zM7.500 9.500h9v5h-9zM6 17.500V20M10 17.500V20M14 17.500V20M18 17.500V20M6 4v2.500M10 4v2.500M14 4v2.500M18 4v2.500", includes: ["carpets", "mats", "rugs"] },
    { slug: "gifts-and-packaging", label: "Gifts & Packaging", icon: "M4.500 11.500h15V20h-15zM3 7.500h18v4H3zM12 7.500V20M12 7.500c-3 0-5-1-4.500-2.700S11 4 12 7.500c1-3.500 4-4.400 4.500-2.700S15 7.500 12 7.500z", includes: ["gifts"] },
    { slug: "clothing-and-accessories", label: "Clothing & Accessories", icon: "M8 4L3 7l2 4.200 2-1V20h10v-9.800l2 1L21 7l-5-3a4 4 0 0 1-8 0z", includes: ["clothing"] },
    { slug: "cleaning-supplies", label: "Cleaning Supplies", icon: "M9 11h6l1 3v7H8v-7zM10 11V7h4.500v4M10 7V3.500h6L17.500 7M20 4h.01M20 8h.01", includes: ["cleaning"] },
    { slug: "seat-covers", label: "Seat Covers", icon: "M7.500 3h9v9h-9zM5 12h14v3.500H5zM7 15.500V21M17 15.500V21", includes: ["furniture"] }
];

// One matching set of line icons (24 x 24). Paths come only from this file.
function lineIcon(path) {
    return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
}

function categoryGroup(category) {
    const slug = categorySlug(category);
    if (!slug || slug === "other" || slug === "uncategorized") return { slug: "other", label: "Other", icon: "M4 4h8l8.500 8.500-8 8L4 12zM8.500 8.500h.01" };
    const group = CATEGORY_GROUPS.find(function(item) { return item.slug === slug || item.includes.includes(slug); });
    if (group) return group;
    const label = slug.replace(/-/g, " ").replace(/\band\b/g, "&").replace(/(^|\s)\w/g, function(letter) { return letter.toUpperCase(); });
    return { slug: slug, label: label, icon: "M4 4h8l8.500 8.500-8 8L4 12zM8.500 8.500h.01" };
}

function categoryLabel(category) {
    return categoryGroup(category).label;
}

// Open a category from anywhere: the category bar, the menu or a product.
function openCategory(slug) {
    if (searchInput) searchInput.value = "";
    hideAllSections();
    const productsSection = document.getElementById("products");
    if (productsSection) productsSection.style.display = "block";
    document.body.classList.remove("customer-sidebar-open");
    filterProducts(slug);
    updateSearchEmptyState();
    scrollToTop();
}

// Categories that have products, largest first, in the bar and in the menu.
function renderCategoryNav(products) {
    const groups = new Map();
    products.forEach(function(product) {
        const group = categoryGroup(product.category);
        if (!groups.has(group.slug)) groups.set(group.slug, { group: group, count: 0 });
        groups.get(group.slug).count++;
    });
    const entries = Array.from(groups.values()).sort(function(a, b) {
        return (a.group.slug === "other") - (b.group.slug === "other") || b.count - a.count;
    });
    entries.unshift({ group: { slug: "all", label: "All products", icon: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" }, count: products.length });
    [document.getElementById("category-bar"), document.getElementById("sidebar-categories")].forEach(function(container) {
        if (!container) return;
        container.replaceChildren(...entries.map(function(entry) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "category-link";
            button.dataset.category = entry.group.slug;
            [["category-link-icon", entry.group.icon], ["category-link-label", entry.group.label], ["category-link-count", entry.count]].forEach(function(part) {
                const span = document.createElement("span");
                span.className = part[0];
                if (part[0] === "category-link-icon") span.innerHTML = lineIcon(part[1]); else span.textContent = part[1];
                button.appendChild(span);
            });
            button.addEventListener("click", function() { openCategory(entry.group.slug); });
            return button;
        }));
    });
    if (currentCategory !== "all" && !groups.has(currentCategory)) currentCategory = "all";
}

function markActiveCategory(slug) {
    document.querySelectorAll(".category-link").forEach(function(button) {
        if (button.dataset.category === slug) button.setAttribute("aria-current", "true");
        else button.removeAttribute("aria-current");
    });
    const bar = document.getElementById("category-bar");
    const active = bar && bar.querySelector('[aria-current="true"]');
    if (active && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
}

// Names are saved in capitals; show them as normal sentences, which are easier
// to read. Words with digits and known short forms keep their capitals.
const KEEP_CAPITALS = new Set(["LED", "TV", "USB", "PCS", "PVC", "BBQ", "UV", "DVD", "AC", "DC", "TC", "ML", "KG", "CM"]);
function displayName(name) {
    const text = String(name || "").replace(/\s+/g, " ").trim();
    const allLetters = text.replace(/[^a-z]/gi, "");
    if (allLetters.replace(/[^A-Z]/g, "").length < allLetters.length * 0.6) return text;
    const lower = text.split(" ").map(function(word) {
        const letters = word.replace(/[^A-Z]/g, "");
        return /\d/.test(word) || KEEP_CAPITALS.has(letters) ? word : word.toLowerCase();
    }).join(" ");
    return lower.replace(/[a-z]/i, function(letter) { return letter.toUpperCase(); });
}

function catalogColumns() {
    const container = document.getElementById("product-container");
    if (!container || !container.offsetWidth) return 1;
    return getComputedStyle(container).gridTemplateColumns.split(" ").length;
}

function applyCatalogView() {
    const container = document.getElementById("product-container");
    if (!container) return;
    finishCatalogCards();
    const cards = Array.from(container.querySelectorAll(".product-card"));
    const sorted = cards.slice().sort(function(a, b) {
        if (catalogSort === "newest") return Number(b.dataset.created) - Number(a.dataset.created);
        if (catalogSort === "price-asc") return Number(a.dataset.price) - Number(b.dataset.price);
        if (catalogSort === "price-desc") return Number(b.dataset.price) - Number(a.dataset.price);
        return Number(a.dataset.order) - Number(b.dataset.order);
    });
    sorted.forEach(function(card) { container.appendChild(card); });
    const message = container.querySelector(".no-search-results");
    if (message) container.appendChild(message);

    const matching = sorted.filter(function(card) { return card.dataset.matches !== "false"; });
    sorted.forEach(function(card) { card.style.display = "none"; });
    const columns = catalogColumns();
    const visibleLimit = Math.ceil(catalogVisibleLimit / columns) * columns;
    matching.slice(0, visibleLimit).forEach(function(card) { card.style.display = ""; });

    const query = searchInput ? searchInput.value.trim() : "";
    const title = document.getElementById("catalog-title");
    const count = document.getElementById("catalog-count");
    if (title) title.textContent = query ? "Results for \u201c" + query + "\u201d" : (currentCategory === "all" ? "All products" : categoryLabel(currentCategory));
    if (count) count.textContent = "(" + matching.length + ")";

    markActivePage();

    const loadMore = document.getElementById("load-more-products");
    if (loadMore) {
        const remaining = matching.length - visibleLimit;
        loadMore.hidden = remaining <= 0;
        loadMore.textContent = "Load more (" + remaining + " more)";
    }
}

(function keepRowsFull() {
    const container = document.getElementById("product-container");
    if (!container || !window.ResizeObserver) return;
    let columns = 0;
    new ResizeObserver(function() {
        const now = catalogColumns();
        if (!container.offsetWidth || now === columns) return;
        columns = now;
        applyCatalogView();
    }).observe(container);
})();

document.getElementById("load-more-products")?.addEventListener("click", function() {
    catalogVisibleLimit += CATALOG_PAGE_SIZE;
    applyCatalogView();
});

document.getElementById("catalog-sort")?.addEventListener("change", function(event) {
    catalogSort = event.target.value;
    catalogVisibleLimit = CATALOG_PAGE_SIZE;
    applyCatalogView();
});

function filterProducts(category) {
    finishCatalogCards();

    currentCategory =
        category;


    const searchText =
        searchInput
            ? searchInput.value
                .toLowerCase()
                .trim()
            : "";


    const productCards =
        document.querySelectorAll(
            ".product-card"
        );


    productCards.forEach(function(productCard) {

        const heading =
            productCard.querySelector("h3");


        if (!heading) {
            return;
        }


        const productName =
            heading.textContent
                .toLowerCase();


        // A product-name search is global; categories only filter a blank search.
        const matchesCategory =
            searchText.length > 0 ||
            category === "all" ||
            productCard.classList.contains(
                category
            );


        const matchesSearch =
            productName.includes(
                searchText
            );


                productCard.dataset.matches =
            matchesCategory && matchesSearch ? "true" : "false";

    });

    // A new category or search starts again from the first 24 products.
    const filterKey = category + "|" + searchText;
    if (filterKey !== catalogFilterKey) {
        catalogFilterKey = filterKey;
        catalogVisibleLimit = CATALOG_PAGE_SIZE;
    }
    applyCatalogView();

}


function updateSearchEmptyState() {
    const query = searchInput ? searchInput.value.trim() : "";
    const container = document.getElementById("product-container");
    if (!container) return;
    const oldMessage = container.querySelector(".no-search-results");
    if (oldMessage) oldMessage.remove();
    if (!query) return;
    const visibleCards = Array.from(container.querySelectorAll(".product-card"))
        .filter(function(card) { return card.style.display !== "none"; });
    if (visibleCards.length > 0) return;
    const message = document.createElement("div");
    message.className = "no-search-results";
    message.innerHTML = "<h3>No results found</h3><p>Try another product name or clear your search.</p><button type=\"button\">Clear search</button>";
    message.querySelector("button").addEventListener("click", function() {
        searchInput.value = "";
        filterProducts(currentCategory);
        searchInput.focus();
    });
    container.appendChild(message);
}
if (searchInput) {

    searchInput.addEventListener(
        "input",
        function() {

            showProductsForSearch();

            filterProducts(
                currentCategory
            );

            updateSearchEmptyState();

        }
    );

}


// ==========================================
// LOAD PRODUCTS
// ==========================================

function escapeProductHtml(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// Horizontal swipe on touch screens: left shows the next photo, right the
// previous one. Vertical movement is left to the page so scrolling still works.
function enableSwipe(element, onSwipeRight, onSwipeLeft) {
    if (!element) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    element.addEventListener("touchstart", function(event) {
        if (event.touches.length !== 1) { tracking = false; return; }
        startX = event.touches[0].clientX;
        startY = event.touches[0].clientY;
        tracking = true;
    }, { passive: true });
    element.addEventListener("touchend", function(event) {
        if (!tracking) return;
        tracking = false;
        const touch = event.changedTouches[0];
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        if (dx < 0) onSwipeLeft(); else onSwipeRight();
    }, { passive: true });
}

function openProductDetails(product) {
    document.dispatchEvent(new CustomEvent("product:viewed", { detail: product.id }));
    const images = getProductImages(product);
    const price = Number(product.price) || 0;
    const colors = Array.isArray(product.colors) ? product.colors : [];
    let panel = document.getElementById("product-details-modal");
    if (!panel) {
        panel = document.createElement("div");
        panel.id = "product-details-modal";
        panel.className = "product-details-modal";
        document.body.appendChild(panel);
    }
    const mainImage = images[0] || "product-placeholder.svg";
    panel.innerHTML = `
        <div class="product-details-dialog" role="dialog" aria-modal="true" aria-labelledby="product-details-title">
            <button type="button" class="product-details-close" aria-label="Close product details">×</button>
            <div class="product-details-gallery">
                <div class="product-details-main">
                    <img class="product-details-main-image" src="${escapeProductHtml(mainImage)}" alt="${escapeProductHtml(displayName(product.name))}" decoding="async" onerror="if(!this.src.endsWith('product-placeholder.svg'))this.src='product-placeholder.svg'">
                    ${images.length > 1 ? `<span class="gallery-counter product-details-counter" aria-hidden="true">1/${images.length}</span>` : ""}
                </div>
                <div class="product-details-thumbnails">
                    ${(images.length > 1 ? images : []).map(function(image, index) { return `<button type="button" class="product-details-thumb${index === 0 ? " is-active" : ""}" data-image-index="${index}" aria-label="Show image ${index + 1}"><img src="${escapeProductHtml(photoAt(product, image, 400))}" alt="" onerror="this.onerror=null;this.src='product-placeholder.svg'"></button>`; }).join("")}
                </div>
            </div>
            <div class="product-details-content">
                <span class="product-category">${escapeProductHtml(categoryLabel(product.category))}</span>
                <h2 id="product-details-title">${escapeProductHtml(displayName(product.name))}</h2>
                <p class="product-details-price">${price > 0 ? "KSh " + price.toLocaleString() : "Ask for price"}</p>
                ${product.description ? `<p class="product-details-description">${escapeProductHtml(product.description)}</p>` : ""}
                ${colors.length ? `<fieldset class="colour-choices"><legend>Colour</legend>${colors.map(function(color, index) { return `<label><input type="radio" name="details-colour" value="${escapeProductHtml(color)}"${index === 0 ? " checked" : ""}><span>${escapeProductHtml(displayName(color))}</span></label>`; }).join("")}</fieldset>` : ""}
                <div class="product-details-actions">
                    <button type="button" class="save-to-list-button product-details-save" aria-label="Save to My List">Save</button>
                    <button type="button" class="add-to-cart-button product-details-add">Add to Cart</button>
                </div>
            </div>
        </div>`;
    panel.classList.add("is-open");
    document.body.classList.add("product-details-open");
    const close = function() { panel.classList.remove("is-open"); document.body.classList.remove("product-details-open"); };
    panel.querySelector(".product-details-close").addEventListener("click", close);
    panel.onclick = function(event) { if (event.target === panel) close(); };
    const main = panel.querySelector(".product-details-main-image");
    let detailsIndex = 0;
    const showDetailsImage = function(index) {
        if (!images.length) return;
        detailsIndex = (index + images.length) % images.length;
        main.src = images[detailsIndex]; main.alt = product.name;
        panel.querySelectorAll(".product-details-thumb").forEach(function(item, itemIndex) { item.classList.toggle("is-active", itemIndex === detailsIndex); });
        const counter = panel.querySelector(".product-details-counter");
        if (counter) counter.textContent = (detailsIndex + 1) + "/" + images.length;
    };
    panel.querySelectorAll(".product-details-thumb").forEach(function(button) {
        button.addEventListener("click", function() { showDetailsImage(Number(button.dataset.imageIndex)); });
    });
    if (images.length > 1) {
        enableSwipe(panel.querySelector(".product-details-main"), function() { showDetailsImage(detailsIndex - 1); }, function() { showDetailsImage(detailsIndex + 1); });
    }
    panel.querySelector(".product-details-add").addEventListener("click", function(event) {
        if (addToCart(product.name, panel.querySelector('input[name="details-colour"]:checked')?.value || "")) showAddToCartSuccess(event.currentTarget);
    });
    panel.querySelector(".product-details-save").addEventListener("click", function() { addToMyList(product.name); });
    panel.querySelector(".product-details-close").focus();
}
function openProductImage(imageUrl, productName) {
    let lightbox = document.getElementById("product-lightbox");
    if (!lightbox) {
        lightbox = document.createElement("div");
        lightbox.id = "product-lightbox";
        lightbox.className = "product-lightbox";
        lightbox.innerHTML = "<button type=\"button\" class=\"lightbox-close\" aria-label=\"Close image preview\">&times;</button><img alt=\"\"><p></p>";
        document.body.appendChild(lightbox);
        lightbox.addEventListener("click", function(event) {
            if (event.target === lightbox || event.target.classList.contains("lightbox-close")) lightbox.classList.remove("is-open");
        });
    }
    const image = lightbox.querySelector("img");
    image.src = imageUrl;
    image.alt = productName;
    lightbox.querySelector("p").textContent = productName;
    lightbox.classList.add("is-open");
    lightbox.querySelector(".lightbox-close").focus();
}

document.addEventListener("keydown", function(event) {
    const lightbox = document.getElementById("product-lightbox");
    if (event.key === "Escape" && lightbox) lightbox.classList.remove("is-open");
    if (event.key === "Escape") { const details = document.getElementById("product-details-modal"); if (details) { details.classList.remove("is-open"); document.body.classList.remove("product-details-open"); } }
});
function getProductImages(product) {
    const images = Array.isArray(product && product.images) ? product.images : [];
    const legacy = product && (product.image_url || product.image);
    return [...new Set([...images, legacy].filter(value => typeof value === "string" && value.trim()))];
}
// The address of a product photo at the size it is shown: 400 for cards, 1200 for
// the product window. The server makes the small version once and browsers keep it.
function photoAt(product, photo, width) {
    if (typeof photo !== "string") return "";
    if (/\/api\/products\/[^/]+\/images\/\d+\?v=/.test(photo)) return photo + "&w=" + width;
    const index = Array.isArray(product && product.images) ? product.images.indexOf(photo) : -1;
    if (index < 0 || !/^https?:/.test(photo)) return photo;
    return (window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/products/" + encodeURIComponent(product.id) + "/images/" + index + "?v=" + encodeURIComponent(photo.slice(-40)) + "&w=" + width;
}

// If the small version can't be loaded, try the original once, then show the icon.
function photoFailed(image) {
    const original = image.dataset.original;
    image.removeAttribute("data-original");
    if (original && original !== image.getAttribute("src")) { image.src = original; return; }
    image.classList.add("is-missing");
}

// One product card, used by the catalogue and by the rows on the home page.
// onePhoto: in a row that slides sideways, swiping moves the row, not the photo.
function createProductCard(product, options) {
    const productCard =
        document.createElement("div");


            productCard.className =
        "product-card tile " +
        categoryGroup(product.category).slug +
        (Number(product.stock) > 0 ? "" : " is-sold-out");
    productCard.dataset.price = String(Number(product.price) || 0);
    productCard.dataset.created = String(new Date(product.created_at || 0).getTime() || 0);


    const stock =
        Number(product.stock) || 0;


    const price =
        Number(product.price) || 0;

    const colors =
        Array.isArray(product.colors)
            ? product.colors
            : [];


            // Products without a price can't be bought online; customers ask on WhatsApp.
    const hasPrice =
        price > 0;

    const isAvailable =
        stock > 0 && hasPrice;


    const photos = getProductImages(product).slice(0, options && options.onePhoto ? 1 : undefined);
    const isSaved = myList.includes(product.name);
    const safeName = escapeProductHtml(displayName(product.name));
    const buyButton = !hasPrice
        ? `<a class="tile-add" href="https://wa.me/254757598447?text=${encodeURIComponent("Hello Ray's Enterprise, what is the price of " + product.name + "?")}" target="_blank" rel="noopener noreferrer" aria-label="Ask for the price of ${safeName} on WhatsApp">Ask</a>`
        : stock <= 0
            ? ""
            : `<button type="button" class="tile-add" data-label="${colors.length > 1 ? "Choose" : "Add"}" data-done="\u2713 Added" aria-label="${colors.length > 1 ? "Choose a colour for" : "Add to cart:"} ${safeName}">${colors.length > 1 ? "Choose" : "Add"}</button>`;

    productCard.innerHTML = `
        <div class="tile-photo product-gallery">
            <span class="tile-fallback" aria-hidden="true">${lineIcon(categoryGroup(product.category).icon)}</span>
            ${photos.length ? `<img class="product-gallery-main is-missing" src="${escapeProductHtml(photoAt(product, photos[0], 400))}" data-original="${escapeProductHtml(photos[0])}" alt="${safeName}" width="400" height="400" loading="lazy" decoding="async" onerror="photoFailed(this)" onload="this.classList.remove('is-missing')">` : ""}
            ${stock <= 0 ? '<span class="stock-badge is-out">Sold out</span>' : stock <= 3 ? '<span class="stock-badge">Only ' + stock + ' left</span>' : ""}
            ${photos.length > 1 ? `
                <button type="button" class="gallery-nav gallery-prev" aria-label="Previous image">\u2039</button>
                <button type="button" class="gallery-nav gallery-next" aria-label="Next image">\u203a</button>
                <span class="gallery-counter" aria-hidden="true">1/${photos.length}</span>` : ""}
            <button type="button" class="tile-save" data-product="${escapeProductHtml(product.name)}" aria-pressed="${isSaved}" aria-label="Save ${safeName} to My List"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7.5-4.6-9-9.3C2 7.2 4.3 4.5 7.2 4.5c2 0 3.700 1.100 4.800 3 1.100-1.900 2.800-3 4.800-3 2.900 0 5.200 2.700 4.200 6.200C19.500 15.400 12 20 12 20z"/></svg></button>
        </div>
        <div class="tile-body">
            <h3>${safeName}</h3>
            <p class="tile-options">${colors.length > 1 ? colors.length + " colours" : colors.length === 1 ? escapeProductHtml(displayName(colors[0])) : ""}</p>
            <div class="tile-buy">
                <p class="tile-price">${hasPrice ? "KSh " + price.toLocaleString() : "Ask for price"}</p>
                ${buyButton}
            </div>
        </div>
    `;


    const productHeading = productCard.querySelector("h3");
    if (productHeading) {
        productHeading.tabIndex = 0;
        productHeading.setAttribute("role", "button");
        productHeading.setAttribute("aria-label", "View details for " + product.name);
        productHeading.addEventListener("click", function() { openProductDetails(product); });
        productHeading.addEventListener("keydown", function(event) { if (event.key === "Enter" || event.key === " ") openProductDetails(product); });
    }

    const galleryImages = photos;
    const productImage = productCard.querySelector(".product-gallery-main");
    let galleryIndex = 0;
    const updateGallery = function(index) {
        if (!productImage || !galleryImages.length) return;
        galleryIndex = (index + galleryImages.length) % galleryImages.length;
        productImage.dataset.original = galleryImages[galleryIndex];
        productImage.src = photoAt(product, galleryImages[galleryIndex], 400);
        productImage.alt = product.name + " image " + (galleryIndex + 1);
        productCard.querySelectorAll(".gallery-dot").forEach(function(dot, dotIndex) { dot.classList.toggle("is-active", dotIndex === galleryIndex); });
        const counter = productCard.querySelector(".gallery-counter");
        if (counter) counter.textContent = (galleryIndex + 1) + "/" + galleryImages.length;
    };
    if (galleryImages.length > 1) {
        enableSwipe(productCard.querySelector(".product-gallery"), function() { updateGallery(galleryIndex - 1); }, function() { updateGallery(galleryIndex + 1); });
    }
    // The whole photo area opens the product, with or without a photo.
    productCard.querySelector(".tile-photo").addEventListener("click", function(event) {
        if (!event.target.closest("button")) openProductDetails(product);
    });
    productCard.querySelector(".gallery-prev")?.addEventListener("click", function(event) { event.stopPropagation(); updateGallery(galleryIndex - 1); });
    productCard.querySelector(".gallery-next")?.addEventListener("click", function(event) { event.stopPropagation(); updateGallery(galleryIndex + 1); });
    productCard.querySelector(".tile-save").addEventListener("click", function() {
        if (myList.includes(product.name)) removeFromMyList(product.name); else addToMyList(product.name);
    });

    const addButton = productCard.querySelector("button.tile-add:not(:disabled)");
    if (addButton) {
        addButton.addEventListener("click", function() {
            if (colors.length > 1) { openProductDetails(product); return; }
            if (addToCart(product.name, colors[0] || "")) showAddToCartSuccess(addButton);
        });
    }

    return productCard;
}

async function loadProducts(options) {

    // Show the products from the last visit at once; the newest list replaces
    // them as soon as it arrives. Prices and stock are checked again at checkout.
    let saved = [];
    try { saved = getProducts(); } catch (error) { /* nothing usable saved */ }
    const savedText = Array.isArray(saved) && saved.length ? JSON.stringify(saved) : "";
    if (savedText && !catalogProducts.length) renderCatalog(saved);

    const catalogContainer = document.getElementById("product-container");
    if (catalogContainer && !savedText) {
        catalogContainer.className = "products product-loading";
        catalogContainer.innerHTML = "<div class=\"product-skeleton\"></div>".repeat(4);
    }

    const apiUrl = (window.RAYS_API_URL || "").replace(/\/$/, "");
    let fetchedProducts = null;

    {
        try {
            const response = await fetch(apiUrl + "/api/products?catalog=1" + (options && options.newest ? "&v=" + Date.now() : ""));

            if (!response.ok) {
                throw new Error("Could not load products from the store server.");
            }

            fetchedProducts = await response.json();
            // "Age" says how long ago Vercel made this copy. If it is not recent, show
            // it now and fetch the newest list straight after.
            const isOld = Number(response.headers.get("age")) > 30;
            if (isOld && !(options && options.newest)) {
                if (savedText) return loadProducts({ newest: true });
                setTimeout(function() { loadProducts({ newest: true }); }, 0);
            }
            catalogIsFresh = !isOld;
            const resolveCatalogImageUrl = function(imageUrl) {
                return typeof imageUrl === "string" && imageUrl.startsWith("/")
                    ? apiUrl + imageUrl
                    : imageUrl;
            };
            fetchedProducts = fetchedProducts.map(function(product) {
                return {
                    ...product,
                    image: resolveCatalogImageUrl(product.image),
                    image_url: resolveCatalogImageUrl(product.image_url),
                    images: Array.isArray(product.images) ? product.images.map(resolveCatalogImageUrl) : []
                };
            });
            try { saveProducts(fetchedProducts); } catch (storageError) { console.warn("Catalog loaded but could not be cached locally.", storageError); }
        } catch (error) {
            console.warn("Using saved catalog because the store server is unavailable.", error);
        }
    }

    // Nothing changed since the last visit: leave the page as it is.
    if (savedText && (!fetchedProducts || JSON.stringify(fetchedProducts) === savedText)) {
        displayCart(); // refresh the saved cart with live prices and stock
        return;
    }
    renderCatalog(fetchedProducts || []);
}

// The catalogue has hundreds of cards. While the customer is on another page they
// are made a few at a time; anything that needs them finishes the rest first.
let waitingCards = [];

function makeWaitingCards(howMany) {
    if (!waitingCards.length) return;
    const container = document.getElementById("product-container");
    const cards = document.createDocumentFragment();
    waitingCards.splice(0, howMany).forEach(function(item) {
        const card = createProductCard(item.product);
        card.dataset.order = String(item.order);
        // Hidden until the list is filtered, so no photos load too early.
        card.style.display = "none";
        cards.appendChild(card);
    });
    container.appendChild(cards);
}

function finishCatalogCards() {
    makeWaitingCards(waitingCards.length);
}

const whenIdle = window.requestIdleCallback
    ? function(task) { window.requestIdleCallback(task, { timeout: 1500 }); }
    : function(task) { setTimeout(task, 60); };

function makeCardsWhenIdle() {
    if (!waitingCards.length) return;
    makeWaitingCards(12);
    if (waitingCards.length) whenIdle(makeCardsWhenIdle);
    else filterProducts(currentCategory);
}

function renderCatalog(list) {
    const productContainer =
        document.getElementById(
            "product-container"
        );


    if (!productContainer) {
        return;
    }


    const products = list.map(function(product) { return { ...product, category: normalizeProductCategory(product.category) }; });
    catalogProducts = products;
    displayCart(); // refresh the saved cart with live prices and stock

    renderCategoryNav(products);
    displayMyList();
    populateReviewProducts();

    productContainer.className = "products";

    productContainer.innerHTML = "";
    waitingCards = [];


    if (products.length === 0) {

        productContainer.innerHTML = `

            <div class="no-products">

                <h3>
                    No products available
                </h3>

                <p>
                    Products will appear here
                    once they are added.
                </p>

            </div>

        `;

        document.dispatchEvent(new CustomEvent("catalog:ready"));
        return;
    }


    products.sort(function(a, b) {
        const aHasImage = getProductImages(a).length > 0;
        const bHasImage = getProductImages(b).length > 0;
        return Number(bHasImage) - Number(aHasImage);
    });

    waitingCards = products.map(function(product, index) { return { product: product, order: index }; });

    document.dispatchEvent(new CustomEvent("catalog:ready"));

    if (productContainer.offsetWidth) filterProducts(currentCategory);
    else whenIdle(makeCardsWhenIdle);

}


// ==========================================
// PAYMENT METHOD
// ==========================================

function updatePaymentMethod() {

    const selected =
        document.querySelector(
            'input[name="paymentMethod"]:checked'
        );


    const mpesaPayment =
        document.getElementById(
            "mpesa-payment"
        );


    const paymentMade =
        document.getElementById(
            "paymentMade"
        );


    if (!selected) {
        return;
    }


    if (
        selected.value === "order"
    ) {

        if (mpesaPayment) {

            mpesaPayment.style.display =
                "block";

        }


        updatePaymentAmount();

    } else {

        if (mpesaPayment) {

            mpesaPayment.style.display =
                "none";

        }


        if (paymentMade) {

            paymentMade.checked =
                false;

        }

    }

}


// ==========================================
// PAYMENT AMOUNT
// ==========================================

function updatePaymentAmount() {
    renderCheckoutSummary();

    const amountElement =
        document.getElementById(
            "mpesa-amount"
        );


    const paybillElement =
        document.getElementById(
            "mpesa-paybill"
        );

    const accountElement =
        document.getElementById(
            "mpesa-account"
        );


    if (amountElement) {

        amountElement.textContent =
            getCartTotal().toLocaleString();

    }


    if (paybillElement) {

        paybillElement.textContent =
            MPESA_PAYBILL;

    }

    if (accountElement) {

        accountElement.textContent =
            MPESA_ACCOUNT;

    }

}


// ==========================================
// PAYMENT RADIO BUTTONS
// ==========================================

const paymentMethods =
    document.querySelectorAll(
        'input[name="paymentMethod"]'
    );


paymentMethods.forEach(function(method) {

    method.addEventListener(
        "change",
        function() {

            updatePaymentMethod();

        }
    );

});


// ==========================================
// ORDER CONFIRMATION
// ==========================================

// "What happens next" on the confirmation screen.
function fillConfirmationNextSteps(order) {
    const callPhone = document.getElementById("confirmation-call-phone");
    const paymentStep = document.getElementById("confirmation-payment-step");
    const whatsapp = document.getElementById("confirmation-whatsapp");
    if (callPhone) callPhone.textContent = order.customerPhone || "your number";
    if (paymentStep) {
        paymentStep.textContent = order.paymentMethod === "Pay on Order"
            ? "We check your M-Pesa payment" + (order.paymentReference ? " (code " + order.paymentReference + ")" : "") + " before sending your order."
            : "You pay when your order is delivered – check your items before paying.";
    }
    if (whatsapp) {
        const message = "Hello Ray's Enterprise, I have a question about my order " + (order.orderNumber || "") + ".";
        whatsapp.href = "https://wa.me/254757598447?text=" + encodeURIComponent(message);
    }
}

function showOrderConfirmation(order) {
    hideAllSections();
    fillConfirmationNextSteps(order || {});
    scrollToTop();


    const confirmation =
        document.getElementById(
            "order-confirmation"
        );


    if (!confirmation) {
        return;
    }


    const orderNumber =
        document.getElementById(
            "confirmation-order-number"
        );


    const customerName =
        document.getElementById(
            "confirmation-customer-name"
        );


    const customerPhone =
        document.getElementById(
            "confirmation-customer-phone"
        );


    const customerLocation =
        document.getElementById(
            "confirmation-location"
        );


    const paymentMethod =
        document.getElementById(
            "confirmation-payment-method"
        );


    const confirmationStatus =
        document.getElementById(
            "confirmation-status"
        );


    const confirmationTotal =
        document.getElementById(
            "confirmation-total"
        );


    const confirmationProducts =
        document.getElementById(
            "confirmation-products"
        );


    if (orderNumber) {

        orderNumber.textContent =
            order.orderNumber || ("No." + String(order.id).padStart(3, "0"));

    }


    if (customerName) {

        customerName.textContent =
            order.customerName;

    }


    if (customerPhone) {

        customerPhone.textContent =
            order.customerPhone;

    }


    if (customerLocation) {

        customerLocation.textContent =
            order.customerLocation;

    }


    if (paymentMethod) {

        paymentMethod.textContent =
            order.paymentMethod;

    }


    if (confirmationStatus) {

        confirmationStatus.textContent =
            order.status;

    }


    if (confirmationTotal) {

        confirmationTotal.textContent =
            Number(
                order.total
            ).toLocaleString();

    }


    if (confirmationProducts) {

        confirmationProducts.innerHTML =
            "";


        if (
            order.products &&
            order.products.length > 0
        ) {

            order.products.forEach(
                function(product) {

                    const row =
                        document.createElement(
                            "div"
                        );


                    row.className =
                        "confirmation-product";

                    const productImage = document.createElement("img");
                    productImage.className = "order-product-image";
                    productImage.src = product.image || product.image_url || (Array.isArray(product.images) && product.images[0]) || "product-placeholder.svg";
                    productImage.alt = product.name || "Product";
                    productImage.loading = "lazy";
                    productImage.onerror = function() { this.onerror = null; this.src = "product-placeholder.svg"; };


                    const itemTotal =
                        Number(product.price) *
                        Number(product.quantity);


                    row.innerHTML = `

                        <div
                            class="confirmation-product-info"
                        >

                            <strong>
                                ${product.name}
                            </strong>

                            <span>
                                KSh ${Number(
                                    product.price
                                ).toLocaleString()}
                                ×
                                ${product.quantity}
                            </span>
                            ${product.color ? `<span>Colour: ${product.color}</span>` : ""}

                        </div>


                        <strong>
                            KSh ${itemTotal.toLocaleString()}
                        </strong>

                    `;

                    row.prepend(productImage);


                    confirmationProducts.appendChild(
                        row
                    );

                }
            );

        }

    }


    confirmation.style.display =
        "block";


    scrollToTop();

}


// ==========================================
// CONTINUE SHOPPING
// ==========================================

function continueShopping() {

    showProducts();

}


// ==========================================
// SHOW MY ORDERS
// ==========================================

function showMyOrders(event) {

    if (event) {

        event.preventDefault();

    }


    hideAllSections();


    const myOrders =
        document.getElementById(
            "my-orders"
        );


    if (!myOrders) {
        return;
    }


    myOrders.style.display =
        "block";


    displayMyOrders();

    refreshCustomerOrderStatuses();


    scrollToTop();

}


// Refresh status for orders saved in this browser. The API validates the phone
// number, so one customer cannot retrieve another customer's order details.
async function refreshCustomerOrderStatuses() {
    const savedOrders = getOrders();
    if (!savedOrders.length) return;

    const apiUrl = (window.RAYS_API_URL || "").replace(/\/$/, "");
    let fetchedProducts = null;
    let ordersForRefresh = savedOrders;
    const session = window.raysCustomerSession;
    if (session?.access_token) {
        try {
            const accountResponse = await fetch(apiUrl + "/api/orders/mine", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token } });
            if (accountResponse.ok) {
                const accountOrders = await accountResponse.json();
                saveOrders(accountOrders);
                ordersForRefresh = accountOrders;
            }
        } catch (error) { console.warn("Could not load account orders.", error); }
    }
    const refreshedOrders = await Promise.all(ordersForRefresh.map(async function(order) {
        if (!order.id || !order.customerPhone) return order;
        try {
            const response = await fetch(apiUrl + "/api/orders/track", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ orderId: order.id, customerPhone: order.customerPhone })
            });
            if (!response.ok) return order;
            return await response.json();
        } catch (error) {
            console.warn("Could not refresh this order status.", error);
            return order;
        }
    }));

    saveOrders(refreshedOrders.filter(Boolean));
    displayMyOrders();
}
// ==========================================
// DISPLAY MY ORDERS
// ==========================================

const CUSTOMER_COMPLETED_ORDER_RETENTION_MS = 24 * 60 * 60 * 1000;
function isCompletedOrderExpired(order) {
    const status = String(order && order.status || "").trim().toLowerCase();
    if (status !== "completed") return false;
    const completedAt = order.completedAt || order.completed_at || order.updatedAt || order.updated_at || order.createdAt || order.created_at || order.date;
    const timestamp = new Date(completedAt).getTime();
    return Number.isFinite(timestamp) && Date.now() - timestamp >= CUSTOMER_COMPLETED_ORDER_RETENTION_MS;
}
function displayMyOrders() {

    const ordersContainer =
        document.getElementById(
            "orders-container"
        );


    if (!ordersContainer) {
        return;
    }


    const orders =
        getOrders().filter(function(order) { return !isCompletedOrderExpired(order); });


    ordersContainer.innerHTML =
        "";


    if (orders.length === 0) {

        ordersContainer.innerHTML = `

            <div class="no-orders">

                <h3>
                    No Orders Yet
                </h3>

                <p>
                    Your orders and receipts will
                    appear here after you place an order.
                </p>

            </div>

        `;

        return;
    }


    // Newest orders first

    const reversedOrders =
        [...orders].reverse();


    reversedOrders.forEach(
        function(order) {

            const orderCard =
                document.createElement(
                    "div"
                );


            orderCard.className =
                "order-card";

            orderCard.classList.add("status-" + String(order.status || "Pending").toLowerCase());


            let productsHTML =
                "";


            if (
                order.products &&
                order.products.length > 0
            ) {

                order.products.forEach(
                    function(product) {

                        const imageUrl = product.image || product.image_url || (Array.isArray(product.images) && product.images[0]) || "product-placeholder.svg";
                        const safeImageUrl = String(imageUrl).replace(/&/g, "&amp;").replace(/\"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
                        const safeProductName = String(product.name || "Product").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

                        const itemTotal =
                            Number(product.price) *
                            Number(product.quantity);


                        productsHTML += `

                            <div
                                class="my-order-product"
                            >

                                <img class="order-product-image" src="${safeImageUrl}" alt="${safeProductName}" loading="lazy" onerror="this.onerror=null;this.src='product-placeholder.svg'">

                                <div>

                                    <strong>
                                        ${safeProductName}
                                    </strong>

                                    <span>
                                        KSh ${Number(
                                            product.price
                                        ).toLocaleString()}
                                        ×
                                        ${product.quantity}
                                    </span>
                                    ${product.color ? `<span>Colour: ${product.color}</span>` : ""}

                                </div>


                                <strong>
                                    KSh ${itemTotal.toLocaleString()}
                                </strong>

                            </div>

                        `;

                    }
                );

            } else {

                productsHTML = `

                    <p>
                        No product details available.
                    </p>

                `;

            }


            orderCard.innerHTML = `

                <div
                    class="order-card-header"
                >

                    <div>

                        <span>
                            Order Number
                        </span>

                        <strong>
                            ${order.orderNumber || ("No." + String(order.id).padStart(3, "0"))}
                        </strong>

                    </div>


                    <span
                        class="order-status"
                    >
                        ${order.status}
                    </span>

                </div>


                <div
                    class="order-date"
                >

                    <strong>
                        Date:
                    </strong>

                    ${order.date}

                </div>


                <div
                    class="my-order-products"
                >

                    <h3>
                        Items
                    </h3>

                    ${productsHTML}

                </div>


                <div
                    class="my-order-details"
                >

                    <p>

                        <strong>
                            Payment:
                        </strong>

                        ${order.paymentMethod}

                    </p>


                    <p>

                        <strong>
                            Delivery:
                        </strong>

                        ${order.customerLocation}

                    </p>

                </div>


                <div
                    class="my-order-total"
                >

                    <span>
                        Total
                    </span>


                    <strong>
                        KSh ${Number(
                            order.total
                        ).toLocaleString()}
                    </strong>

                </div>

            `;


            ordersContainer.appendChild(
                orderCard
            );

        }
    );

}


// ==========================================
// CHECKOUT FORM
// ==========================================

const checkoutForm =
    document.getElementById(
        "checkoutForm"
    );


if (checkoutForm) {

    let checkoutSubmitting = false;

    checkoutForm.addEventListener(
        "submit",
        async function(event) {

            event.preventDefault();

            if (checkoutSubmitting) return;


                        // CART CHECK

            if (cart.length === 0) {

                showShopToast("Your cart is empty – add a product first.", null, null, "warning");

                return;
            }


            // CUSTOMER DETAILS

            const customerName =
                document.getElementById(
                    "customerName"
                ).value.trim();


            const customerPhone =
                document.getElementById(
                    "customerPhone"
                ).value.trim();


            const customerLocation =
                document.getElementById(
                    "customerLocation"
                ).value.trim();


            const customerNotes =
                document.getElementById(
                    "customerNotes"
                ).value.trim();


            // PAYMENT

            const selectedPayment =
                document.querySelector(
                    'input[name="paymentMethod"]:checked'
                );


                        if (!selectedPayment) {

                showShopToast("Please choose how you'd like to pay.", null, null, "warning");

                return;
            }


            const paymentMethod =
                selectedPayment.value;


                        // CUSTOMER VALIDATION (messages appear under each field)

            const normalizedPhone = normalizeKenyanPhone(customerPhone);
            const mpesaCodeInput = document.getElementById("mpesaCode");
            const mpesaCode = mpesaCodeInput ? mpesaCodeInput.value.trim().toUpperCase().replace(/\s+/g, "") : "";
            const fieldErrors = {
                customerName: customerName.length < 2 ? "Please enter your name." : "",
                customerPhone: !customerPhone
                    ? "Please enter your phone number."
                    : !normalizedPhone ? "Please enter a valid Kenyan phone number, e.g. 0712 345 678." : "",
                customerLocation: customerLocation.length < 3 ? "Please tell us where to deliver (area and building or street)." : "",
                mpesaCode: paymentMethod === "order" && !/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{10}$/.test(mpesaCode)
                    ? "Enter the 10-character code from your M-Pesa SMS, e.g. SLK4H7Q2XZ."
                    : ""
            };
            Object.keys(fieldErrors).forEach(function(fieldId) { setFieldError(fieldId, fieldErrors[fieldId]); });
            const firstProblem = Object.keys(fieldErrors).find(function(fieldId) { return fieldErrors[fieldId]; });
            if (firstProblem) {
                const field = document.getElementById(firstProblem);
                if (field) {
                    field.scrollIntoView({ block: "center" });
                    field.focus({ preventScroll: true });
                }
                return;
            }


            // PRODUCTS

            // Validate against the current server inventory instead of the browser cache.
            // Product records can exceed local storage limits when they include large images.
            let products;
            try {
                const apiUrl = (window.RAYS_API_URL || "").replace(/\/$/, "");
                const response = await fetch(apiUrl + "/api/products?summary=1", { cache: "no-store" });
                if (!response.ok) throw new Error("Could not check current inventory.");
                products = await response.json();
                if (!Array.isArray(products)) throw new Error("The inventory response was invalid.");
            } catch (error) {
                showShopToast("We couldn't check product availability right now. Please try again in a moment.", null, null, "warning");
                return;
            }


            // STOCK CHECK

            for (
                let i = 0;
                i < cart.length;
                i++
            ) {

                const cartProduct =
                    cart[i];


                const currentProduct =
                    products.find(
                        function(product) {

                            return cartProduct.id != null
                                ? String(product.id) === String(cartProduct.id)
                                : product.name === cartProduct.name;

                        }
                    );


                if (!currentProduct) {

                    showShopToast(cartProduct.name +
                        " is no longer available.", null, null, "warning");


                    return;
                }


                const currentStock =
                    Number(
                        currentProduct.stock
                    ) || 0;


                if (
                    cartProduct.quantity >
                    currentStock
                ) {

                    showShopToast(cartProduct.name +
                        " only has " +
                        currentStock +
                        " left in stock.", null, null, "warning");

                    loadProducts({ newest: true });

                    return;
                }

            }


            // TOTAL

            const orderTotal =
                getCartTotal();


            


            // CREATE ORDER

            const clientRequestId = checkoutForm.dataset.requestId || crypto.randomUUID();
            checkoutForm.dataset.requestId = clientRequestId;
            checkoutSubmitting = true;
            const placeOrderButton = document.getElementById("place-order-button");
            if (placeOrderButton) {
                placeOrderButton.disabled = true;
                placeOrderButton.setAttribute("aria-busy", "true");
            }

            let order = {

                id:
                    Date.now(),

                customerName:
                    customerName,

                                customerPhone:
                    normalizedPhone,

                mpesaCode:
                    paymentMethod === "order" ? mpesaCode : "",

                customerLocation:
                    customerLocation,

                customerNotes:
                    customerNotes,

                products:
                    cart.map(
                        function(product) {

                            return {

                                id: product.id,

                                name:
                                    product.name,

                                image:
                                    product.image || product.image_url || (Array.isArray(product.images) && product.images[0]) || "",

                                color:
                                    product.color || "",

                                price:
                                    product.price,

                                quantity:
                                    product.quantity

                            };

                        }
                    ),

                total:
                    orderTotal,

                paymentMethod:
                    paymentMethod === "order"
                        ? "Pay on Order"
                        : "Pay on Delivery",

                

                status:
                    "Pending",

                clientRequestId:
                    clientRequestId,

                customerEmail:
                    window.raysCustomerSession?.user?.email || "",

                date:
                    new Date().toLocaleString()

            };

            // Save to the shared server first. This makes the order visible
            // to administrators on every signed-in phone and PC.
            try {
                const response = await fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/orders", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(order)
                });
                const body = await response.json().catch(function() { return {}; });
                if (!response.ok) throw new Error(body.error || "Could not save your order.");
                order = body;
            } catch (error) {
                showShopToast(error.message || "Your order could not be sent. Please try again.", null, null, "warning");
                checkoutSubmitting = false;
                if (placeOrderButton) {
                    placeOrderButton.disabled = false;
                    placeOrderButton.removeAttribute("aria-busy");
                }
                return;
            }

            // Keep a local copy only for the customer's order-history view.
            const orders =
                getOrders();


            orders.push(order);


            saveOrders(orders);


            // Update the local cache only as a best-effort convenience.
            // The server has already applied the authoritative stock update.
            try {
                const cachedProducts = getProducts();
                cart.forEach(function(cartProduct) {
                    const product = cachedProducts.find(function(item) {
                        return cartProduct.id != null
                            ? String(item.id) === String(cartProduct.id)
                            : item.name === cartProduct.name;
                    });
                    if (product) product.stock = Math.max(0, Number(product.stock) - Number(cartProduct.quantity));
                });
                saveProducts(cachedProducts);
            } catch (storageError) {
                console.warn("Order completed; local stock cache could not be updated.", storageError);
            }


            // CLEAR CART

            cart = [];


            displayCart();


            // RESET FORM

            checkoutForm.reset();
            delete checkoutForm.dataset.requestId;
            checkoutSubmitting = false;
            if (placeOrderButton) {
                placeOrderButton.disabled = false;
                placeOrderButton.removeAttribute("aria-busy");
            }


            // HIDE MPESA

            const mpesaPayment =
                document.getElementById(
                    "mpesa-payment"
                );


            if (mpesaPayment) {

                mpesaPayment.style.display =
                    "none";

            }


            // REFRESH PRODUCTS

            loadProducts({ newest: true });


            // SHOW RECEIPT

            showOrderConfirmation(
                order
            );

        }
    );

}


function getMyList() {

    return JSON.parse(
        localStorage.getItem("my-list")
    ) || [];

}


function saveMyList() {

    localStorage.setItem(
        "my-list",
        JSON.stringify(myList)
    );

}


// ==========================================
// CUSTOMER REVIEWS
// ==========================================

function populateReviewProducts() {

    const productSelect =
        document.getElementById("reviewProduct");


    if (!productSelect) {
        return;
    }


    productSelect.length = 1; // keep "General feedback"
    catalogProducts.slice().sort(function(a, b) { return a.name.localeCompare(b.name); }).forEach(function(product) {

        const option = document.createElement("option");

        option.value = product.name;
        option.textContent = product.name;

        productSelect.appendChild(option);

    });

}


const reviewForm =
    document.getElementById("reviewForm");


if (reviewForm) {

    let reviewSubmitting = false;

    reviewForm.addEventListener("submit", async function(event) {
        event.preventDefault();
        if (reviewSubmitting) return;
        const clientRequestId = reviewForm.dataset.requestId || crypto.randomUUID();
        reviewForm.dataset.requestId = clientRequestId;
        reviewSubmitting = true;
        const sendFeedbackButton = reviewForm.querySelector('button[type="submit"]');
        if (sendFeedbackButton) {
            sendFeedbackButton.disabled = true;
            sendFeedbackButton.setAttribute("aria-busy", "true");
        }
        const feedback = {
            customerName: document.getElementById("reviewName").value.trim(),
            productName: document.getElementById("reviewProduct").value,
            rating: Number(document.getElementById("reviewRating").value),
            comment: document.getElementById("reviewComment").value.trim(),
            clientRequestId: clientRequestId
        };
        try {
            const response = await fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/reviews", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(feedback)
            });
            const body = await response.json().catch(function() { return {}; });
            if (!response.ok) throw new Error(body.error || "Could not send feedback.");
            reviewForm.reset();
            delete reviewForm.dataset.requestId;
            showShopToast("Thank you for your review!");
            reviewForm.closest("details")?.removeAttribute("open");
            scrollToTop();
            loadPublicDashboardReviews();
        } catch (error) {
            showShopToast(error.message || "Your feedback could not be sent. Please try again.", null, null, "warning");
        } finally {
            reviewSubmitting = false;
            if (sendFeedbackButton) {
                sendFeedbackButton.disabled = false;
                sendFeedbackButton.removeAttribute("aria-busy");
            }
        }
    });

}


// ==========================================
// CONTACT / WHATSAPP
// ==========================================

const contactForm =
    document.getElementById("contactForm");


if (contactForm) {

    contactForm.addEventListener("submit", function(event) {

        event.preventDefault();


        const name =
            document.getElementById("contactName").value.trim();

        const message =
            document.getElementById("contactMessage").value.trim();

        const phoneInput = document.getElementById("contactPhone");
        const phone = phoneInput ? normalizeKenyanPhone(phoneInput.value) || phoneInput.value.trim() : "";


        // Keep a copy for the owner's Messages inbox in the admin panel.
        fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/contact-messages", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ customerName: name, customerPhone: phone, message: message })
        }).catch(function() { /* WhatsApp still opens; the inbox copy is best-effort */ });


        const whatsappMessage =
            "Hello Ray's Enterprise,\n\n" +
            "My name is " + name + ".\n\n" +
            "Inquiry: " + message;


        window.open(
            "https://wa.me/254757598447?text=" +
            encodeURIComponent(whatsappMessage),
            "_blank",
            "noopener"
        );


        contactForm.reset();

    });

}


function reviewStars(rating) {
    const full = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    return `<span class="review-stars" role="img" aria-label="${full} out of 5 stars">${"\u2605".repeat(full)}${"\u2606".repeat(5 - full)}</span>`;
}

async function loadPublicDashboardReviews() {
    const latest = document.getElementById("dashboard-review-list");
    const all = document.getElementById("all-reviews");
    const fill = function(html) { [latest, all].forEach(function(list) { if (list) list.innerHTML = html; }); };
    try {
        const response = await fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/reviews");
        if (!response.ok) throw new Error("Review request failed");
        const reviews = await response.json();
        if (!reviews.length) { fill("<p>No reviews yet. Be the first to share your experience.</p>"); return; }
        const average = reviews.reduce(function(total, review) { return total + (Number(review.rating) || 0); }, 0) / reviews.length;
        const summary = `<p class="review-summary"><strong>${average.toFixed(1)}</strong> ${reviewStars(average)} <span>${reviews.length} review${reviews.length === 1 ? "" : "s"}</span></p>`;
        const cards = reviews.map(function(review) {
            return `<article class="review-card">${reviewStars(review.rating)}<p>${escapeProductHtml(review.comment)}</p><strong>${escapeProductHtml(review.name || "Customer")}</strong>${review.product ? `<small>${escapeProductHtml(review.product)}</small>` : ""}</article>`;
        });
        if (latest) latest.innerHTML = summary + cards.slice(0, 3).join("");
        if (all) all.innerHTML = summary + cards.join("");
    } catch (error) { fill("<p>Reviews can't be loaded right now.</p>"); }
}
// ==========================================
// INITIALIZE
// ==========================================

loadProducts();

loadPublicDashboardReviews();

displayCart();

hideAllSections();
// The shop opens on the home page.
showCustomerDashboard();

displayMyList();

displayCart();

updatePaymentMethod();


// Copy buttons for the Paybill and account numbers.
document.addEventListener("click", function(event) {
    const button = event.target.closest(".copy-button");
    if (!button) return;
    const source = document.getElementById(button.dataset.copyTarget);
    const text = source ? source.textContent.trim() : "";
    if (!text) return;
    const done = function() { showShopToast("Copied " + text); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function() { showShopToast(text, null, null); });
    } else {
        showShopToast(text);
    }
});

// Clear a checkout field's error as soon as the customer edits it.
["customerName", "customerPhone", "customerLocation", "mpesaCode"].forEach(function(fieldId) {
    const field = document.getElementById(fieldId);
    if (field) field.addEventListener("input", function() { setFieldError(fieldId, ""); });
});

function showAddToCartSuccess(button) {
    const topCartLink = document.querySelector("a[href=\"#cart\"]");
    if (topCartLink) { topCartLink.classList.remove("is-bouncing"); void topCartLink.offsetWidth; topCartLink.classList.add("is-bouncing"); }
    const cartCount = document.getElementById("cart-item-count");
    button.classList.remove("is-added");
    void button.offsetWidth;
    button.classList.add("is-added");
    button.textContent = button.dataset.done || "✓ Added to Cart";
    showShopToast("Added to cart", "View cart", function() { showCart(); });
    if (cartCount) {
        cartCount.classList.remove("cart-count-pop");
        void cartCount.offsetWidth;
        cartCount.classList.add("cart-count-pop");
    }
    clearTimeout(button._successTimer);
    button._successTimer = setTimeout(function() {
        button.classList.remove("is-added");
        button.textContent = button.dataset.label || "Add to Cart";
    }, 1600);
}














// Trust information side dashboard
(function setupTrustPanel() {
    const panel = document.getElementById("customer-trust");
    const open = document.getElementById("customer-trust-toggle");
    const close = document.getElementById("close-customer-trust");
    if (!panel || !open || !close) return;
    const setOpen = function(value) { panel.hidden = !value; document.body.classList.toggle("trust-panel-open", value); open.setAttribute("aria-expanded", String(value)); };
    open.addEventListener("click", function() { setOpen(true); });
    close.addEventListener("click", function() { setOpen(false); });
})();

// Customer mobile sidebar navigation
(function setupCustomerSidebar() {
    const toggle = document.getElementById("customer-menu-toggle");
    const sidebar = document.getElementById("customer-sidebar");
    const closeButton = document.getElementById("customer-sidebar-close");
    if (!toggle || !sidebar || !closeButton) return;
    const laptop = window.matchMedia("(min-width: 990px)");
    const page = document.documentElement;

    const describe = function() {
        const open = laptop.matches ? !page.classList.contains("menu-collapsed") : document.body.classList.contains("customer-sidebar-open");
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", open ? "Hide menu" : "Show menu");
    };
    const closeDrawer = function() { document.body.classList.remove("customer-sidebar-open"); describe(); };

    toggle.addEventListener("click", function() {
        if (laptop.matches) {
            const collapsed = page.classList.toggle("menu-collapsed");
            try { localStorage.setItem("rays-menu-collapsed", collapsed ? "1" : "0"); } catch (error) { /* storage blocked */ }
        } else {
            document.body.classList.toggle("customer-sidebar-open");
        }
        describe();
    });
    closeButton.addEventListener("click", closeDrawer);
    sidebar.addEventListener("click", function(event) { if (event.target.closest("a") || event.target.closest("#customer-dashboard-toggle")) closeDrawer(); });
    document.addEventListener("keydown", function(event) { if (event.key === "Escape") closeDrawer(); });
    document.addEventListener("click", function(event) { if (document.body.classList.contains("customer-sidebar-open") && !sidebar.contains(event.target) && !toggle.contains(event.target)) closeDrawer(); });
    laptop.addEventListener("change", closeDrawer);
    describe();
})();

// Customer dashboard navigation
(function setupCustomerDashboard() {
    const button = document.getElementById("customer-dashboard-toggle");
    if (button) button.addEventListener("click", showCustomerDashboard);
})();

// "Shop by category" opens the category list inside the menu.
(function setupSidebarCategories() {
    const toggle = document.getElementById("customer-categories-toggle");
    const list = document.getElementById("sidebar-categories");
    if (!toggle || !list) return;
    toggle.addEventListener("click", function() {
        list.hidden = !list.hidden;
        toggle.setAttribute("aria-expanded", String(!list.hidden));
    });
})();

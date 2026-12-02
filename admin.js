// ==========================================
// RAY'S ENTERPRISE - ADMIN PANEL
// ==========================================


// ==========================================
// LOAD PRODUCTS
// ==========================================

let products = [];

let adminToken = sessionStorage.getItem("rays-admin-token") || "";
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
        displayAdminProducts();
        updateDashboard();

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
            try { saveProducts(fullProducts); } catch (storageError) { console.warn("Products loaded but could not be cached locally.", storageError); }
            displayAdminProducts();
            updateDashboard();
        }
    } catch (error) {
        console.warn("Could not load products from the store server.", error);
        try {
            const cachedProducts = getProducts();
            if (Array.isArray(cachedProducts) && cachedProducts.length) {
                products = cachedProducts.map(function(product) { return { ...product, category: normalizeAdminProductCategory(product.category) }; });
                displayAdminProducts();
                updateDashboard();
            }
        } catch (cacheError) { console.warn("Could not load cached products.", cacheError); }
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

// The filter currently selected from the dashboard. Keeping this value means
// a status update refreshes the same view instead of unexpectedly switching
// the administrator to a different category.
let activeOrderFilter = "all-orders";

const adminLoginForm = document.getElementById("adminLoginForm");
const adminLoginStatus = document.getElementById("adminLoginStatus");
const adminLogoutButton = document.getElementById("adminLogoutButton");
const adminLoginSection = document.getElementById("admin-login");

function updateAdminLoginStatus() {
    syncAdminChrome();
    if (adminLoginStatus) adminLoginStatus.textContent = adminToken ? "Signed in" : "Sign in to add, edit, or delete products.";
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

    try {
        console.debug("updateAdminLoginStatus:", {
            tokenLength: adminToken ? adminToken.length : 0,
            adminLoginSectionFound: !!adminLoginSection,
            adminLogoutButtonFound: !!adminLogoutButton
        });
    } catch (e) {
        /* ignore */
    }
}

// Called by admin-login.js when the owner signs back in after a session ended.
window.resumeAdminSession = function(token) {
    adminToken = token;
    window.adminSessionExpired = false;
    updateAdminLoginStatus();
    loadSharedOrders();
    showAdminMessage("Signed in. You can carry on where you stopped.");
};

if (adminLogoutButton) {
    adminLogoutButton.addEventListener("click", function() {
        sessionStorage.removeItem("rays-admin-token");
        adminToken = "";
        updateAdminLoginStatus();
    });
}


// ==========================================
// ADD PRODUCT
// ==========================================

const productForm =
    document.getElementById("productForm");
const addProductSection = document.getElementById("add-product-section");
const openProductFormButton = document.getElementById("openProductFormButton");
const cancelProductFormButton = document.getElementById("cancelProductFormButton");

if (openProductFormButton && addProductSection) {
    openProductFormButton.addEventListener("click", function() {
        addProductSection.hidden = false;
        addProductSection.scrollIntoView({ behavior: "smooth", block: "start" });
        setTimeout(function() { document.getElementById("productName")?.focus(); }, 350);
    });
}

if (cancelProductFormButton && addProductSection && productForm) {
    cancelProductFormButton.addEventListener("click", function() {
        productForm.reset();
        addProductSection.hidden = true;
        openProductFormButton?.focus();
    });
}

// The API accepts up to 25 MB of JSON. A base64 data URL is about 33% larger
// than the source image, so cap the selected image before trying to upload it.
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

productForm.addEventListener("submit", async function(event) {
    event.preventDefault();
    if (productForm.dataset.submitting === "true") return;
    productForm.dataset.submitting = "true";
    const submitButton = productForm.querySelector("button[type=\"submit\"]");
    if (submitButton) { submitButton.disabled = true; submitButton.textContent = "Adding…"; }
    const name = document.getElementById("productName").value.trim();
    const price = Number(document.getElementById("productPrice").value);
    const stock = Number(document.getElementById("productStock").value);
    const category = document.getElementById("productCategory").value;
    const colors = document.getElementById("productColors").value.split(",").map(color => color.trim()).filter(Boolean);
    const files = Array.from(document.getElementById("productImage").files || []);
    if (!validateImageFiles(files)) { productForm.dataset.submitting = "false"; if (submitButton) { submitButton.disabled = false; submitButton.textContent = "Add Product"; } return; }
    try {
        const images = await readImageFiles(files);
        const product = { name, price, stock, category, colors, image: "", images };
        const response = await adminRequest("/api/products", { method: "POST", body: JSON.stringify(product) });
        if (!response) return;
        products.unshift(await response.json());
        showAdminMessage(images.length ? "Product added successfully!" : "Product added successfully without an image. You can add images later.");
        productForm.reset(); displayAdminProducts(); updateDashboard();
    } catch (error) { console.warn("API product save failed:", error); showAdminMessage(error.message, "error"); }
    finally { productForm.dataset.submitting = "false"; if (submitButton) { submitButton.disabled = false; submitButton.textContent = "Add Product"; } }
});
// DISPLAY PRODUCTS
// ==========================================

// Long lists are shown a part at a time, so the admin stays quick on a phone.
const ADMIN_LIST_STEP = 24;
let adminProductLimit = ADMIN_LIST_STEP;

function adminPhoto(product, width) {
    const photo = getProductImages(product)[0] || product.image_url || product.image || "";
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

function displayAdminProducts() {

    const productList =
        document.getElementById("admin-product-list");


    if (!productList) {
        return;
    }


    if (!document.getElementById("admin-product-search")) {
        const searchWrap = document.createElement("div");
        searchWrap.className = "admin-product-search";
        searchWrap.innerHTML = '<label for="admin-product-search">Search products</label><input type="search" id="admin-product-search" placeholder="Search by name, category, or ID" autocomplete="off">';
        productList.parentElement?.insertBefore(searchWrap, productList);
        searchWrap.querySelector("input")?.addEventListener("input", function() { adminProductLimit = ADMIN_LIST_STEP; displayAdminProducts(); });
    }    productList.innerHTML = "";
    const seenProductIds = new Set();
    const search = (document.getElementById("admin-product-search")?.value || "").toLowerCase().trim();
    const visibleProducts = products.filter(function(product) {
        return !search || [product.name, product.category, product.id].some(function(value) {
            return String(value || "").toLowerCase().includes(search);
        });
    });


    if (products.length === 0) {

        productList.innerHTML =
            "<p>No products added yet.</p>";

        return;
    }


    if (visibleProducts.length === 0) { productList.innerHTML = "<p>No matching products found.</p>"; return; }

    visibleProducts.sort(function(a, b) {
        const aHasImage = Boolean(a.has_image) || getProductImages(a).length > 0;
        const bHasImage = Boolean(b.has_image) || getProductImages(b).length > 0;
        return Number(bHasImage) - Number(aHasImage);
    });

    visibleProducts.slice(0, adminProductLimit).forEach(function(product) {
        const productKey = String(product.id || "");
        if (productKey && seenProductIds.has(productKey)) return;
        if (productKey) seenProductIds.add(productKey);
        const index = products.indexOf(product);

        const productItem =
            document.createElement("div");


        productItem.className =
            "admin-product";


        const stock =
            Number(product.stock) || 0;


        productItem.innerHTML = `

            <img
                src="${escapeAdminHtml(adminPhoto(product, 400) || "product-placeholder.svg")}"
                onerror="this.onerror=null;this.src='product-placeholder.svg'"
                alt="${escapeAdminHtml(product.name)}"
                loading="lazy"
                decoding="async"
                style="
                    width: 150px;
                    height: 150px;
                    object-fit: cover;
                "
            >

            <h3>
                ${escapeAdminHtml(product.name)}
            </h3>

            <p>
                KSh ${Number(product.price).toLocaleString()}
            </p>

            <p>
                Category: ${escapeAdminHtml(product.category)}
            </p>

            <p>
                Colours: ${
                    Array.isArray(product.colors) &&
                    product.colors.length > 0
                        ? escapeAdminHtml(product.colors.join(", "))
                        : "Not specified"
                }
            </p>

            <p>
                Stock: ${stock}
            </p>

            <button
                onclick="editProduct(${index})"
            >
                Edit
            </button>

            <button onclick="addProductImage(${index})">Add Image</button>

            <button
                onclick="deleteProduct(${index})"
            >
                Delete
            </button>

        `;


        productList.appendChild(productItem);

    });

    const remaining = visibleProducts.length - adminProductLimit;
    if (remaining > 0) productList.appendChild(showMoreButton(remaining, function() { adminProductLimit += ADMIN_LIST_STEP; displayAdminProducts(); }));

}


// ==========================================
// DELETE PRODUCT
// ==========================================

async function deleteProduct(index) {

    const product = products[index];
    if (!await askAdmin({ title: "Delete " + (product ? product.name : "this product") + "?", body: "It will disappear from the shop. This can't be undone.", yes: "Delete", danger: true })) return;

    if (!product || !product.id) {
        showAdminMessage("This product has not been saved to the shop yet.", "error");
        return;
    }

    try {
        const response = await adminRequest("/api/products/" + product.id, {
            method: "DELETE"
        });

        if (!response) return;

        products.splice(index, 1);
    } catch (error) {
        showAdminMessage(error.message, "error");
        return;
    }


    displayAdminProducts();

    updateDashboard();

}


// ==========================================
// EDIT PRODUCT
// ==========================================

function editProduct(index) {

    const product =
        products[index];


    if (!product) {
        return;
    }


    document.getElementById(
        "editProductIndex"
    ).value = index;


    document.getElementById(
        "editProductName"
    ).value = product.name;


    document.getElementById(
        "editProductPrice"
    ).value = product.price;


    document.getElementById(
        "editProductStock"
    ).value =
        Number(product.stock) || 0;


    document.getElementById(
        "editProductCategory"
    ).value =
        product.category;

    document.getElementById(
        "editProductColors"
    ).value =
        Array.isArray(product.colors)
            ? product.colors.join(", ")
            : "";


    document.getElementById(
        "editProductImage"
    ).value = "";


    const editSection = document.getElementById("edit-section");
    editSection.style.display = "block";
    editSection.hidden = false;
    editSection.style.zIndex = "2000";
    document.body.classList.remove("image-editor-open");
    document.body.classList.add("edit-editor-open");
    document.getElementById("editProductName")?.focus();

}


// ==========================================
// SAVE EDITED PRODUCT
// ==========================================

const editProductForm =
    document.getElementById("editProductForm");


editProductForm.addEventListener(
    "submit",
    function(event) {

        event.preventDefault();


        const index =
            Number(
                document.getElementById(
                    "editProductIndex"
                ).value
            );


        const product =
            products[index];


        if (!product) {
            return;
        }


        product.name =
            document.getElementById(
                "editProductName"
            ).value.trim();


        product.price =
            Number(
                document.getElementById(
                    "editProductPrice"
                ).value
            );


        product.stock =
            Number(
                document.getElementById(
                    "editProductStock"
                ).value
            );


        product.category =
            document.getElementById(
                "editProductCategory"
            ).value;


        product.colors =
            document.getElementById(
                "editProductColors"
            ).value
                .split(",")
                .map(function(color) {
                    return color.trim();
                })
                .filter(function(color) {
                    return color !== "";
                });


        const imageFiles = Array.from(document.getElementById("editProductImage").files || []);
        if (!validateImageFiles(imageFiles)) return;
        if (imageFiles.length) {
            readImageFiles(imageFiles).then(function(images) {
                product.images = images;
                product.image = images[0] || "";
                saveEditedProduct(index);
            }).catch(function(error) { showAdminMessage(error.message || "Could not process the selected images.", "error"); });
        } else {
            saveEditedProduct(index);
        }

    }
);


// ==========================================
// SAVE EDITED PRODUCT
// ==========================================

async function saveEditedProduct(index) {

    const product = products[index];

    if (!product || !product.id) {
        showAdminMessage("This product has not been saved to the shop yet.", "error");
        return;
    }

    try {
        const response = await adminRequest("/api/products/" + product.id, {
            method: "PUT",
            body: JSON.stringify({ ...product, image: "", images: getProductImages(product) })
        });

        if (!response) return;

        products[index] = await response.json();
    } catch (error) {
        showAdminMessage(error.message, "error");
        return;
    }


    displayAdminProducts();

    updateDashboard();


    document.getElementById(
        "editProductForm"
    ).reset();


    document.getElementById("edit-section").hidden = true;
    // Closing the editor must also unlock page scrolling (it stayed locked before).
    document.body.classList.remove("edit-editor-open", "image-editor-open");
    document.body.style.overflow = "";


    showAdminMessage("Product updated successfully!");

}


// ==========================================
// CANCEL EDIT
// ==========================================

function cancelEdit() {
    const section = document.getElementById("edit-section");
    if (section) { section.hidden = true; section.style.display = "none"; }
    document.body.classList.remove("edit-editor-open", "image-editor-open");
    document.body.style.overflow = "";
}
window.cancelEdit = cancelEdit;


// ==========================================
// DISPLAY CUSTOMER ORDERS
// ==========================================

displayOrders = function() {

    activeOrderFilter = "all-orders";

    const ordersList =
        document.getElementById("orders-list");


    if (!ordersList) {
        return;
    }


    const orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    ordersList.innerHTML = "";


    if (orders.length === 0) {

        ordersList.innerHTML =
            "<p>No orders yet.</p>";

        return;
    }


    // Newest orders first

    orders
        .slice()
        .reverse()
        .forEach(function(order, reversedIndex) {


            const actualIndex =
                orders.length -
                1 -
                reversedIndex;


            const orderItem =
                document.createElement("div");


            orderItem.className =
                "admin-order";


            // ==================================
            // PRODUCTS IN ORDER
            // ==================================

            let productsHTML = "";


            if (order.products) {

                order.products.forEach(
                    function(product) {

                        const itemTotal =
                            Number(product.price) *
                            Number(product.quantity);


                        productsHTML += `

                            <p>
                                ${escapeAdminHtml(product.name)}
                                × ${escapeAdminHtml(product.quantity)}
                                —
                                KSh ${itemTotal.toLocaleString()}
                            </p>

                        `;

                    }
                );

            }


            // ==================================
            // ORDER STATUS
            // ==================================

            const orderStatus =
                order.status || "Pending";


            // ==================================
            // ORDER CARD
            // ==================================

            orderItem.innerHTML = `

                <h3>
                    Order #${escapeAdminHtml(order.id)}
                </h3>


                <p>
                    <strong>Customer:</strong>
                    ${escapeAdminHtml(order.customerName || "N/A")}
                </p>


                <p>
                    <strong>Phone:</strong>
                    ${escapeAdminHtml(order.customerPhone || "N/A")}
                </p>


                <p>
                    <strong>Location:</strong>
                    ${escapeAdminHtml(order.customerLocation || "N/A")}
                </p>


                <p>
                    <strong>Notes:</strong>
                    ${escapeAdminHtml(order.customerNotes || "None")}
                </p>


                <h4>
                    Products
                </h4>


                ${productsHTML}


                <p>
                    <strong>Total:</strong>
                    KSh ${Number(order.total || 0).toLocaleString()}
                </p>


                <p>
                    <strong>Date:</strong>
                    ${escapeAdminHtml(order.date || "N/A")}
                </p>


                <p>
                    <strong>Status:</strong>
                    ${escapeAdminHtml(orderStatus)}
                </p>


                <label>
                    Update Status
                </label>


                <select
                    onchange="
                        updateOrderStatus(
                            ${actualIndex},
                            this.value
                        )
                    "
                >

                    <option
                        value="Pending"
                        ${orderStatus === "Pending"
                            ? "selected"
                            : ""}
                    >
                        Pending
                    </option>


                    <option
                        value="Processing"
                        ${orderStatus === "Processing"
                            ? "selected"
                            : ""}
                    >
                        Processing
                    </option>


                    <option
                        value="Completed"
                        ${orderStatus === "Completed"
                            ? "selected"
                            : ""}
                    >
                        Completed
                    </option>


                    <option
                        value="Cancelled"
                        ${orderStatus === "Cancelled"
                            ? "selected"
                            : ""}
                    >
                        Cancelled
                    </option>

                </select>


                <br>
                <br>


                <button
                    onclick="
                        deleteOrder(${actualIndex})
                    "
                >
                    Delete Order
                </button>

            `;


            ordersList.appendChild(orderItem);

        });

}


// ==========================================
// UPDATE ORDER STATUS
// ==========================================

function updateOrderStatus(
    index,
    newStatus
) {

    const orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    if (!orders[index]) {

        showAdminMessage("Order could not be found.", "error");

        return;
    }


    orders[index].status =
        newStatus;


    localStorage.setItem(
        "orders",
        JSON.stringify(orders)
    );


    displayOrders();

    updateDashboard();


    showAdminMessage("Order status updated to " +
        newStatus);

}


// ==========================================
// DELETE ORDER
// ==========================================

function deleteOrder(index) {

    const confirmDelete =
        confirm(
            "Are you sure you want to delete this order?"
        );


    if (!confirmDelete) {
        return;
    }


    const orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    orders.splice(index, 1);


    localStorage.setItem(
        "orders",
        JSON.stringify(orders)
    );


    displayOrders();

    updateDashboard();

}


// ==========================================
// DASHBOARD STATISTICS
// ==========================================

function showSaleDetails(item) {
    const existing = document.getElementById("sale-details-modal"); if (existing) existing.remove();
    const modal = document.createElement("div"); modal.id = "sale-details-modal"; modal.className = "sale-details-modal";
    const source = item.label === "In-shop sale" ? offlineSalesCache : sharedOrders;
    const record = source.find(function(entry) { return item.label === "In-shop sale" ? Number(entry.id) === Number(item.id) : Number(entry.id) === Number(item.id); });
    const customer = escapeAdminHtml(record ? (record.customer_name || record.customerName || "Not provided") : "Not available");
    const phone = String(record ? (record.customer_phone || record.customerPhone || "") : "");
    const telPhone = phone.replace(/[^\d+]/g, "");
    modal.innerHTML = `<div class="sale-details-card"><button type="button" class="panel-close-button" aria-label="Close sale details">×</button><h2>${escapeAdminHtml(item.label)}</h2><p><strong>Date:</strong> ${new Date(item.date).toLocaleString()}</p><p><strong>Total:</strong> KSh ${item.total.toLocaleString()}</p><p><strong>Customer:</strong> ${customer}</p>${phone ? `<p><strong>Phone:</strong> <a href="tel:${telPhone}">${escapeAdminHtml(phone)}</a> &nbsp; <a href="https://wa.me/${phone.replace(/\D/g, "")}" target="_blank" rel="noopener">WhatsApp</a></p>` : ""}<button type="button" class="sale-details-close">Close</button></div>`;
    document.body.appendChild(modal); modal.querySelector(".panel-close-button").addEventListener("click", function() { modal.remove(); }); modal.querySelector(".sale-details-close").addEventListener("click", function() { modal.remove(); });
}
let offlineSalesCache = [];
let monthlySalesReportCache = { order_count: 0, order_counts: { Pending: 0, Processing: 0, Completed: 0 }, completed_online_orders: 0, offline_sale_count: 0, online_sales: 0, offline_sales: 0, total_sales: 0, transactions: [] };
let dashboardDetailsRequest = null;
async function refreshDashboardDetails() {
    const lowStock = document.getElementById("low-stock-list");
    const recent = document.getElementById("recent-sales-list");
    if (lowStock) {
        const alerts = products.filter(function(product) { return Number(product.stock) <= 3; }).slice(0, 8);
        lowStock.innerHTML = alerts.length ? alerts.map(function(product) { return `<div class="dashboard-list-row"><span>${escapeAdminHtml(product.name)}</span><strong>${Number(product.stock) || 0} left</strong></div>`; }).join("") : "<p>All products have healthy stock.</p>";
    }
    if (!adminToken || dashboardDetailsRequest) return dashboardDetailsRequest;
    dashboardDetailsRequest = Promise.all([adminRequest("/api/offline-sales"), adminRequest("/api/admin/sales-report")]).then(async function(responses) {
        const sales = responses[0] ? await responses[0].json() : [];
        monthlySalesReportCache = responses[1] ? await responses[1].json() : monthlySalesReportCache;
        offlineSalesCache = Array.isArray(sales) ? sales : [];
        const periodStart = new Date(monthlySalesReportCache.period_start || 0).getTime();
        const periodEnd = new Date(monthlySalesReportCache.period_end || Date.now()).getTime();
        const activity = sharedOrders.map(function(order) { return { id: order.id, date: (order.status === "Completed" && order.completedAt) || order.createdAt || order.created_at, label: "Online order", total: Number(order.total) || 0 }; }).concat(offlineSalesCache.map(function(sale) { return { id: sale.id, date: sale.created_at, label: "In-shop sale", total: Number(sale.total) || 0 }; })).filter(function(item) { const time = new Date(item.date).getTime(); return time >= periodStart && time <= periodEnd; }).sort(function(a,b) { return new Date(b.date) - new Date(a.date); }).slice(0, 6);
        if (recent) { recent.innerHTML = activity.length ? activity.map(function(item, itemIndex) { return `<button type="button" class="dashboard-list-row dashboard-sale-row" data-sale-type="${item.label === "In-shop sale" ? "offline" : "online"}" data-sale-index="${itemIndex}"><span>${item.label}<small>${new Date(item.date).toLocaleString()}</small></span><strong>KSh ${item.total.toLocaleString()}</strong></button>`; }).join("") : "<p>No sales recorded yet.</p>"; recent.querySelectorAll(".dashboard-sale-row").forEach(function(row) { row.addEventListener("click", function() { const item = activity[Number(row.dataset.saleIndex)]; if (item) showSaleDetails(item); }); }); }
        updateDashboard();
    }).catch(function() { if (recent) recent.innerHTML = "<p>Sales activity unavailable.</p>"; }).finally(function() { dashboardDetailsRequest = null; });
    return dashboardDetailsRequest;
}
updateDashboard = function() {

    const orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    // ======================================
    // TOTAL PRODUCTS
    // ======================================

    const totalProducts =
        products.length;


    // ======================================
    // ORDER COUNTS
    // ======================================

    let pendingOrders = 0;

    let processingOrders = 0;

    let completedOrders = 0;


    // ======================================
    // TOTAL SALES
    // ======================================

    let totalSales = 0;


    orders.forEach(function(order) {

        const status =
            order.status || "Pending";


        if (status === "Pending") {

            pendingOrders++;

        }


        if (status === "Processing") {

            processingOrders++;

        }


        if (status === "Completed") {

            completedOrders++;


            totalSales +=
                Number(order.total) || 0;

        }

    });


    // ======================================
    // UPDATE HTML
    // ======================================

    const totalProductsElement =
        document.getElementById(
            "total-products"
        );


    const totalOrdersElement =
        document.getElementById(
            "total-orders"
        );


    const pendingOrdersElement =
        document.getElementById(
            "pending-orders"
        );


    const processingOrdersElement =
        document.getElementById(
            "processing-orders"
        );


    const completedOrdersElement =
        document.getElementById(
            "completed-orders"
        );


    const totalSalesElement =
        document.getElementById(
            "total-sales"
        );


    if (totalProductsElement) {

        totalProductsElement.textContent =
            totalProducts;

    }


    if (totalOrdersElement) {

        totalOrdersElement.textContent =
            orders.length;

    }


    if (pendingOrdersElement) {

        pendingOrdersElement.textContent =
            pendingOrders;

    }


    if (processingOrdersElement) {

        processingOrdersElement.textContent =
            processingOrders;

    }


    if (completedOrdersElement) {

        completedOrdersElement.textContent =
            completedOrders;

    }


    if (totalSalesElement) {

        totalSalesElement.textContent =
            totalSales.toLocaleString();

    }

}


// ==========================================
// INITIAL LOAD
// ==========================================

displayAdminProducts();

displayOrders();

updateDashboard();

updateAdminLoginStatus();

loadAdminProducts();
// ==========================================
// DASHBOARD CARD FILTERING
// ==========================================

function showAdminSection(filter) {

    const ordersSection =
        document.querySelector(".admin-orders");

    const productsSection =
        document.querySelector(".admin-products");


    // ======================================
    // PRODUCTS
    // ======================================

    if (filter === "products") {

        if (productsSection) {

            productsSection.scrollIntoView({
                behavior: "smooth"
            });

        }

        return;
    }


    // ======================================
    // ORDERS
    // ======================================

    if (!ordersSection) {
        return;
    }


    // Show orders section

    ordersSection.scrollIntoView({
        behavior: "smooth"
    });


    // ======================================
    // GET ORDERS
    // ======================================

    const orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    const ordersList =
        document.getElementById("orders-list");


    if (!ordersList) {
        return;
    }


    ordersList.innerHTML = "";


    // ======================================
    // FILTER
    // ======================================

    let filteredOrders;


    if (filter === "all-orders") {

        filteredOrders = orders;

    } else {

        filteredOrders =
            orders.filter(function(order) {

                return (
                    (order.status || "Pending") ===
                    filter
                );

            });

    }


    // ======================================
    // NO ORDERS
    // ======================================

    if (filteredOrders.length === 0) {

        ordersList.innerHTML = `

            <div class="no-filtered-orders">

                <h3>
                    No ${filter === "all-orders"
                        ? ""
                        : filter.toLowerCase()
                    } orders found
                </h3>

                <p>
                    There are currently no orders
                    in this category.
                </p>

            </div>

        `;

        return;
    }


    // ======================================
    // DISPLAY FILTERED ORDERS
    // ======================================

    filteredOrders
        .slice()
        .reverse()
        .forEach(function(order) {

            let productsHTML = "";


            if (
                order.products &&
                order.products.length > 0
            ) {

                order.products.forEach(
                    function(product) {

                        const itemTotal =
                            Number(product.price) *
                            Number(product.quantity);


                        productsHTML += `

                            <p>
                                ${escapeAdminHtml(product.name)}
                                × ${escapeAdminHtml(product.quantity)}
                                —
                                KSh
                                ${itemTotal.toLocaleString()}
                            </p>

                        `;

                    }
                );

            }


            const orderStatus =
                order.status || "Pending";


            ordersList.innerHTML += `

                <div class="admin-order">

                    <h3>
                        Order #${escapeAdminHtml(order.id)}
                    </h3>


                    <p>
                        <strong>Customer:</strong>
                        ${escapeAdminHtml(order.customerName || "N/A")}
                    </p>


                    <p>
                        <strong>Phone:</strong>
                        ${escapeAdminHtml(order.customerPhone || "N/A")}
                    </p>


                    <p>
                        <strong>Location:</strong>
                        ${escapeAdminHtml(order.customerLocation || "N/A")}
                    </p>


                    <p>
                        <strong>Notes:</strong>
                        ${escapeAdminHtml(order.customerNotes || "None")}
                    </p>


                    <h4>
                        Products
                    </h4>


                    ${productsHTML}


                    <p>
                        <strong>Total:</strong>
                        KSh
                        ${Number(
                            order.total || 0
                        ).toLocaleString()}
                    </p>


                    <p>
                        <strong>Date:</strong>
                        ${escapeAdminHtml(order.date || "N/A")}
                    </p>


                    <p>
                        <strong>Status:</strong>
                        ${escapeAdminHtml(orderStatus)}
                    </p>

                </div>

            `;

        });

}
// ==========================================
// DASHBOARD CARD NAVIGATION
// ==========================================

function openAdminPanel(section) {

    const productsSection =
        document.querySelector(".admin-products");

    const ordersSection =
        document.querySelector(".admin-orders");

    // ======================================
    // PRODUCTS
    // ======================================

    if (section === "products") {

        if (productsSection) {

            productsSection.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });

        }

        return;
    }


    // ======================================
    // ORDERS
    // ======================================

    if (
        section === "all-orders" ||
        section === "Pending" ||
        section === "Processing" ||
        section === "Completed"
    ) {

        if (!ordersSection) {

            showAdminMessage("Orders panel could not be found.", "error");

            return;
        }


        // Show the orders section

        ordersSection.style.display = "block";


        // Filter and display the selected orders

        displayOrdersByStatus(section);


        // Scroll to the orders panel

        setTimeout(function() {

            ordersSection.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });

        }, 100);

    }

}


// ==========================================
// DISPLAY ORDERS BY STATUS
// ==========================================

displayOrdersByStatus = function(filter) {

    activeOrderFilter = filter;

    const ordersList =
        document.getElementById("orders-list");

    if (!ordersList) {
        return;
    }


    const orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    let filteredOrders;


    // ======================================
    // ALL ORDERS
    // ======================================

    if (filter === "all-orders") {

        filteredOrders = orders;

    }

    // ======================================
    // SPECIFIC STATUS
    // ======================================

    else {

        filteredOrders =
            orders.filter(function(order) {

                return (
                    (order.status || "Pending") ===
                    filter
                );

            });

    }


    // Clear previous orders

    ordersList.innerHTML = "";


    // ======================================
    // NO ORDERS
    // ======================================

    if (filteredOrders.length === 0) {

        ordersList.innerHTML = `

            <div class="no-filtered-orders">

                <h3>
                    No ${
                        filter === "all-orders"
                            ? ""
                            : filter.toLowerCase()
                    } orders
                </h3>

                <p>
                    There are currently no orders
                    in this category.
                </p>

            </div>

        `;

        return;
    }


    // ======================================
    // NEWEST FIRST
    // ======================================

    filteredOrders
        .slice()
        .reverse()
        .forEach(function(order) {

            let productsHTML = "";


            if (
                order.products &&
                order.products.length > 0
            ) {

                order.products.forEach(
                    function(product) {

                        const itemTotal =
                            Number(product.price) *
                            Number(product.quantity);


                        productsHTML += `

                            <div class="order-product-row">

                                <span>
                                    ${escapeAdminHtml(product.name)}
                                    × ${escapeAdminHtml(product.quantity)}
                                </span>

                                <strong>
                                    KSh
                                    ${itemTotal.toLocaleString()}
                                </strong>

                            </div>

                        `;

                    }
                );

            }


            const orderStatus =
                order.status || "Pending";


            // ==================================
            // ORDER CARD
            // ==================================

            const orderItem =
                document.createElement("div");


            orderItem.className =
                "admin-order";


            orderItem.innerHTML = `

                <h3>
                    Order #${escapeAdminHtml(order.id)}
                </h3>


                <p>
                    <strong>Customer:</strong>
                    ${escapeAdminHtml(order.customerName || "N/A")}
                </p>


                <p>
                    <strong>Phone:</strong>
                    ${escapeAdminHtml(order.customerPhone || "N/A")}
                </p>


                <p>
                    <strong>Location:</strong>
                    ${escapeAdminHtml(order.customerLocation || "N/A")}
                </p>


                <p>
                    <strong>Notes:</strong>
                    ${escapeAdminHtml(order.customerNotes || "None")}
                </p>


                <h4>
                    Products
                </h4>


                <div class="order-products">

                    ${productsHTML}

                </div>


                <p>
                    <strong>Total:</strong>
                    KSh
                    ${Number(
                        order.total || 0
                    ).toLocaleString()}
                </p>


                <p>
                    <strong>Date:</strong>
                    ${escapeAdminHtml(order.date || "N/A")}
                </p>


                <p>
                    <strong>Status:</strong>
                    ${escapeAdminHtml(orderStatus)}
                </p>


                <label>
                    Update Status
                </label>


                <select
                    onchange="
                        updateOrderStatusById(
                            ${escapeAdminHtml(order.id)},
                            this.value
                        )
                    "
                >

                    <option
                        value="Pending"
                        ${
                            orderStatus === "Pending"
                                ? "selected"
                                : ""
                        }
                    >
                        Pending
                    </option>


                    <option
                        value="Processing"
                        ${
                            orderStatus === "Processing"
                                ? "selected"
                                : ""
                        }
                    >
                        Processing
                    </option>


                    <option
                        value="Completed"
                        ${
                            orderStatus === "Completed"
                                ? "selected"
                                : ""
                        }
                    >
                        Completed
                    </option>


                    <option
                        value="Cancelled"
                        ${
                            orderStatus === "Cancelled"
                                ? "selected"
                                : ""
                        }
                    >
                        Cancelled
                    </option>

                </select>


                <br>
                <br>


                <button
                    type="button"
                    onclick="
                        deleteOrderById(${escapeAdminHtml(order.id)})
                    "
                >
                    Delete Order
                </button>

            `;


            ordersList.appendChild(orderItem);

        });

}


// ==========================================
// UPDATE ORDER STATUS BY ID
// ==========================================

function updateOrderStatusById(
    orderId,
    newStatus
) {

    const orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    const order =
        orders.find(function(item) {

            return Number(item.id) ===
                Number(orderId);

        });


    if (!order) {

        showAdminMessage("Order could not be found.", "error");

        return;
    }


    order.status = newStatus;


    localStorage.setItem(
        "orders",
        JSON.stringify(orders)
    );


    updateDashboard();


    // Keep the admin on the category they selected. For example, changing a
    // Pending order to Completed removes it from the Pending list rather than
    // unexpectedly switching the whole screen to Completed orders.

    displayOrdersByStatus(activeOrderFilter);


    showAdminMessage("Order #" +
        orderId +
        " updated to " +
        newStatus, "error");

}


// ==========================================
// DELETE ORDER BY ID
// ==========================================

function deleteOrderById(orderId) {

    const confirmed =
        confirm(
            "Are you sure you want to delete Order #" +
            orderId +
            "?"
        );


    if (!confirmed) {
        return;
    }


    let orders =
        JSON.parse(
            localStorage.getItem("orders")
        ) || [];


    orders =
        orders.filter(function(order) {

            return Number(order.id) !==
                Number(orderId);

        });


    localStorage.setItem(
        "orders",
        JSON.stringify(orders)
    );


    updateDashboard();


    displayOrdersByStatus(activeOrderFilter);

}


// ==========================================
// CLOSE ORDERS PANEL
// ==========================================

function hideOrdersPanel() {

    const ordersSection =
        document.querySelector(".admin-orders");


    if (ordersSection) {

        ordersSection.style.display = "none";

    }

}


// ==========================================
// CUSTOMER REVIEWS
// ==========================================

displayAdminReviews = function() {

    const reviewList =
        document.getElementById("admin-review-list");


    if (!reviewList) {
        return;
    }


    const reviews =
        JSON.parse(localStorage.getItem("reviews")) || [];


    reviewList.innerHTML = "";


    if (reviews.length === 0) {

        reviewList.innerHTML = "<p>No customer feedback yet.</p>";

        return;
    }


    reviews.forEach(function(review) {

        const reviewItem =
            document.createElement("article");

        reviewItem.className = "admin-review";

        reviewItem.innerHTML = `
            <h3>${escapeAdminHtml(review.name)}</h3>
            <p class="review-stars">${"★".repeat(Number(review.rating) || 0)}${"☆".repeat(5 - (Number(review.rating) || 0))}</p>
            <p><strong>Product:</strong> ${escapeAdminHtml(review.product || "General feedback")}</p>
            <p>${escapeAdminHtml(review.comment)}</p>
            <p><small>${escapeAdminHtml(review.date || "")}</small></p>
            <button type="button" onclick="deleteReview(${Number(review.id)})">Delete Feedback</button>
        `;

        reviewList.appendChild(reviewItem);

    });

}


deleteReview = function(reviewId) {

    if (!confirm("Delete this customer feedback?")) {
        return;
    }


    const reviews =
        (JSON.parse(localStorage.getItem("reviews")) || [])
            .filter(function(review) {
                return Number(review.id) !== Number(reviewId);
            });


    localStorage.setItem("reviews", JSON.stringify(reviews));

    displayAdminReviews();

}


displayAdminReviews();


// ==========================================
// SHARED ORDERS AND CUSTOMER FEEDBACK
// ==========================================

let sharedOrders = [];let notificationBaselineReady = false;
let knownOrderIds = new Set();
const notificationButton = document.getElementById("enable-order-notifications");
const notificationStatus = document.getElementById("notification-status");

async function enableOrderNotifications() {
    if (!("Notification" in window)) {
        if (notificationStatus) notificationStatus.textContent = "Browser notifications are not supported.";
        return;
    }
    const permission = await Notification.requestPermission();
    if (notificationStatus) notificationStatus.textContent = permission === "granted" ? "Notifications enabled." : "Notifications are blocked.";
    if (notificationButton) notificationButton.style.display = permission === "granted" ? "none" : "inline-block";
}

function notifyNewOrders(orders) {
    if (!notificationBaselineReady) {
        knownOrderIds = new Set(orders.map(function(order) { return String(order.id); }));
        notificationBaselineReady = true;
        return;
    }
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    orders.forEach(function(order) {
        const id = String(order.id);
        if (knownOrderIds.has(id)) return;
        knownOrderIds.add(id);
        const notification = new Notification("New order " + (order.orderNumber || ("No." + id.padStart(3, "0"))), {
            body: (order.customerName || "A customer") + " placed an order for KSh " + Number(order.total || 0).toLocaleString() + ".",
            icon: "rays-enterprise-logo-new.jpg",
            tag: "order-" + id
        });
        notification.onclick = function() { window.focus(); notification.close(); };
    });
}

if (notificationButton) notificationButton.addEventListener("click", enableOrderNotifications);


function renderSharedOrders(filter = activeOrderFilter) {
    activeOrderFilter = filter;
    const ordersList = document.getElementById("orders-list");
    if (!ordersList) return;

    const visibleOrders = filter === "all-orders"
        ? sharedOrders
        : sharedOrders.filter(function(order) { return (order.status || "Pending") === filter; });

    ordersList.innerHTML = "";
    if (!visibleOrders.length) {
        ordersList.innerHTML = "<p>No orders in this category yet.</p>";
        return;
    }

    visibleOrders.forEach(function(order) {
        const productsHtml = (order.products || []).map(function(product) {
            const image = product.image || product.image_url || (Array.isArray(product.images) && product.images[0]) || "product-placeholder.svg";
            const safeImage = String(image).replace(/&/g, "&amp;").replace(/\"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            const safeName = String(product.name || "Product").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            return "<div class='admin-order-item'><img class='admin-order-item-image' src=\"" + safeImage + "\" alt=\"" + safeName + "\" loading='lazy' onerror=\"this.onerror=null;this.src='product-placeholder.svg'\"><div><strong>" + safeName + "</strong><span> × " + escapeAdminHtml(product.quantity) + " — KSh " +
                (Number(product.price) * Number(product.quantity)).toLocaleString() + "</span></div></div>";
        }).join("");

        const card = document.createElement("article");
        card.className = "admin-order status-" + String(order.status || "Pending").toLowerCase();
        const orderNumber = order.orderNumber || ("No." + String(order.id).padStart(3, "0"));
        const orderStatus = order.status || "Pending";
        card.innerHTML =
            "<div class='admin-order-header'>" +
                "<div><span class='admin-order-label'>Order</span><h3>" + escapeAdminHtml(orderNumber) + "</h3></div>" +
                "<span class='admin-order-status'>" + escapeAdminHtml(orderStatus) + "</span>" +
            "</div>" +
            "<div class='admin-order-meta'><span>Placed " + escapeAdminHtml(order.date || "N/A") + "</span></div>" +
            "<div class='admin-order-grid'>" +
                "<section class='admin-order-panel'><h4>Customer</h4>" +
                                        "<p><strong>" + escapeAdminHtml(order.customerName || "N/A") + "</strong></p>" +
                    "<p>" + escapeAdminHtml(order.customerPhone || "No phone") + "</p>" +
                    (orderPhoneDigits(order.customerPhone)
                        ? "<p class='admin-order-contact'><a class='admin-call-button' href='tel:+" + orderPhoneDigits(order.customerPhone) + "'>" + ADMIN_CALL_ICON + " Call</a>" +
                          "<a class='admin-whatsapp-button' target='_blank' rel='noopener' href='https://wa.me/" + orderPhoneDigits(order.customerPhone) + "?text=" +
                          encodeURIComponent("Hello " + (order.customerName || "") + ", this is Ray's Enterprise about your order " + (order.orderNumber || "") + ".").replace(/'/g, "%27") + "'>" + ADMIN_CHAT_ICON + " WhatsApp</a></p>"
                        : "") +
                "</section>" +
                "<section class='admin-order-panel'><h4>Delivery</h4>" +
                    "<p>" + escapeAdminHtml(order.customerLocation || "N/A") + "</p>" +
                    "<p class='admin-order-notes'><strong>Note:</strong> " + escapeAdminHtml(order.customerNotes || "None") + "</p>" +
                "</section>" +
            "</div>" +
            "<section class='admin-order-items'><h4>Items ordered</h4>" + productsHtml + "</section>" +
            "<div class='admin-order-footer'>" +
                "<div><span class='admin-order-label'>Order total</span><strong>KSh " + Number(order.total || 0).toLocaleString() + "</strong></div>" +
                "<div><span class='admin-order-label'>Payment</span><strong>" + escapeAdminHtml(order.paymentMethod || "N/A") + "</strong>" +
                    "<span class='admin-order-payment-status'>" + escapeAdminHtml(order.paymentStatus || "Pending") + "</span>" +
                    (order.paymentReference ? "<span class='admin-order-payment-code'>M-Pesa code: <strong>" + escapeAdminHtml(order.paymentReference) + "</strong></span>" : "") +
                    (order.paymentStatus === "Paid" ? "" : "<button type='button' data-mark-paid='" + Number(order.id) + "'>Mark as paid</button>") +
                "</div>" +
            "</div>" +
            "<div class='admin-order-actions'><label>Update status <select data-order-id='" + order.id + "'>" +
                ["Pending", "Processing", "Completed", "Cancelled"].map(function(status) {
                    return "<option value='" + status + "'" + (orderStatus === status ? " selected" : "") + ">" + status + "</option>";
                }).join("") +
            "</select></label><button type='button' data-delete-order='" + order.id + "'>Delete order</button></div>";

        const statusSelect = card.querySelector("select");
        statusSelect.addEventListener("change", function() {
            updateOrderStatusById(order.id, statusSelect.value);
        });
        card.querySelector("[data-delete-order]").addEventListener("click", function() {
            deleteOrderById(order.id);
        });
        card.querySelector("[data-mark-paid]")?.addEventListener("click", function() {
            markOrderPaid(order);
        });
        ordersList.appendChild(card);
    });
}

async function loadSharedOrders() {
    if (!adminToken) return;
    try {
        const response = await adminRequest("/api/orders");
        if (!response) return;
        const latestOrders = await response.json();
        notifyNewOrders(latestOrders);
        sharedOrders = latestOrders;
        renderSharedOrders(activeOrderFilter);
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

updateOrderStatusById = async function(orderId, newStatus) {
    const order = sharedOrders.find(function(item) { return Number(item.id) === Number(orderId); });
    if (order && (order.status || "Pending") === newStatus) return;
    const question = newStatus === "Cancelled"
        ? { title: "Cancel order " + orderLabel(orderId) + "?", yes: "Cancel the order", no: "Keep the order", danger: true }
        : { title: "Change order " + orderLabel(orderId) + " to " + newStatus + "?", yes: "Yes, change it", no: "Not now" };
    if (!await askAdmin(question)) {
        renderSharedOrders(activeOrderFilter);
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
        renderSharedOrders(activeOrderFilter);
        updateDashboard();
    } catch (error) {
        showAdminMessage(error.message || "Could not update this order.", "error");
    }
}

// Customer messages inbox (from the shop's Contact page).
const MESSAGES_SEEN_KEY = "rays-admin-messages-seen";
async function loadContactMessages(markSeen) {
    const list = document.getElementById("messages-list");
    if (!adminToken) return;
    try {
        const response = await adminRequest("/api/contact-messages");
        if (!response) return;
        const messages = await response.json();
        const lastSeen = Number(localStorage.getItem(MESSAGES_SEEN_KEY) || 0);
        const unread = messages.filter(function(item) { return new Date(item.created_at).getTime() > lastSeen; }).length;
        setAdminTabBadge("messages-unread-count", unread);
        setAdminTabBadge("tab-messages-count", unread);
        if (list) {
            list.innerHTML = messages.length ? messages.map(function(item) {
                const isNew = new Date(item.created_at).getTime() > lastSeen;
                const digits = orderPhoneDigits(item.customer_phone);
                return "<article class='admin-review admin-message" + (isNew ? " is-new" : "") + "'>" +
                    "<h3>" + escapeAdminHtml(item.customer_name) + (isNew ? " <span class='admin-message-new'>New</span>" : "") + "</h3>" +
                    "<p>" + escapeAdminHtml(item.message) + "</p>" +
                    "<p><small>" + escapeAdminHtml(new Date(item.created_at).toLocaleString()) + (item.customer_phone ? " \u00b7 " + escapeAdminHtml(item.customer_phone) : " \u00b7 no phone given (they also sent it by WhatsApp)") + "</small></p>" +
                    (digits ? "<p class='admin-order-contact'><a class='admin-call-button' href='tel:+" + digits + "'>" + ADMIN_CALL_ICON + " Call</a><a class='admin-whatsapp-button' target='_blank' rel='noopener' href='https://wa.me/" + digits + "'>" + ADMIN_CHAT_ICON + " WhatsApp</a></p>" : "") +
                    "</article>";
            }).join("") : "<p>No messages yet.</p>";
        }
        if (markSeen && messages.length) {
            localStorage.setItem(MESSAGES_SEEN_KEY, String(Date.now()));
            setAdminTabBadge("messages-unread-count", 0);
            setAdminTabBadge("tab-messages-count", 0);
        }
    } catch (error) {
        if (list) list.innerHTML = "<p>Messages could not be loaded. Check your connection and try again.</p>";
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
        renderSharedOrders(activeOrderFilter);
    } catch (error) {
        showAdminMessage(error.message || "Could not update this order.", "error");
    }
}

deleteOrderById = async function(orderId) {
    if (!await askAdmin({ title: "Delete order " + orderLabel(orderId) + "?", body: "This can't be undone.", yes: "Delete", danger: true })) return;
    const order = sharedOrders.find(function(item) { return Number(item.id) === Number(orderId); });
    const restock = order && order.status !== "Cancelled" && order.status !== "Completed"
        && await askAdmin({ title: "Put the items back in stock?", body: "Choose yes if the order never left the shop, or came back.", yes: "Yes, put back", no: "No" });
    try {
        const response = await adminRequest("/api/orders/" + orderId + (restock ? "?restock=1" : ""), { method: "DELETE" });
        if (!response) return;
        sharedOrders = sharedOrders.filter(function(order) { return Number(order.id) !== Number(orderId); });
        renderSharedOrders(activeOrderFilter);
        updateDashboard();
    } catch (error) {
        showAdminMessage(error.message || "Could not delete this order.", "error");
    }
}

displayOrders = function() {
    activeOrderFilter = "all-orders";
    renderSharedOrders(activeOrderFilter);
}

displayOrdersByStatus = function(filter) {
    renderSharedOrders(filter);
}

displayAdminReviews = function() {
    const reviewList = document.getElementById("admin-review-list");
    if (!reviewList) return;

    fetch(getApiUrl() + "/api/reviews")
        .then(function(response) {
            if (!response.ok) throw new Error("Could not load customer feedback.");
            return response.json();
        })
        .then(function(reviews) {
            reviewList.innerHTML = "";
            if (!reviews.length) {
                reviewList.innerHTML = "<p>No customer feedback yet.</p>";
                return;
            }
            reviews.forEach(function(review) {
                const card = document.createElement("article");
                card.className = "admin-review";
                card.innerHTML =
                    "<h3>" + escapeAdminHtml(review.name) + "</h3>" +
                    "<p class='review-stars'>" + "★".repeat(Number(review.rating) || 0) + "☆".repeat(5 - (Number(review.rating) || 0)) + "</p>" +
                    "<p><strong>Product:</strong> " + escapeAdminHtml(review.product || "General feedback") + "</p>" +
                    "<p>" + escapeAdminHtml(review.comment) + "</p><p><small>" + escapeAdminHtml(review.date || "") + "</small></p>" +
                    "<button type='button'>Delete Feedback</button>";
                card.querySelector("button").addEventListener("click", function() { deleteReview(review.id); });
                reviewList.appendChild(card);
            });
        })
        .catch(function(error) { console.warn("Could not load shared feedback.", error); });
}

deleteReview = async function(reviewId) {
    if (!await askAdmin({ title: "Delete this review?", body: "This can't be undone.", yes: "Delete", danger: true })) return;
    try {
        const response = await adminRequest("/api/reviews/" + reviewId, { method: "DELETE" });
        if (response) displayAdminReviews();
    } catch (error) {
        showAdminMessage(error.message || "Could not delete this feedback.", "error");
    }
}

updateDashboard = function() {
    setAdminTabBadge("tab-orders-count", sharedOrders.filter(function(order) { return (order.status || "Pending") === "Pending"; }).length);
    const report = monthlySalesReportCache;
    const counts = report.order_counts || { Pending: 0, Processing: 0, Completed: 0 };
    const values = {
        "total-products": products.length,
        "total-orders": Number(report.order_count) || 0,
        "pending-orders": counts.Pending,
        "processing-orders": counts.Processing,
        "completed-orders": counts.Completed,
        "total-sales": (Number(report.total_sales) || 0).toLocaleString(),
        "offline-sales-total": (Number(report.offline_sales) || 0).toLocaleString(),
        "online-sales-total": (Number(report.online_sales) || 0).toLocaleString()
    };
    refreshDashboardDetails();
    Object.keys(values).forEach(function(id) {
        const element = document.getElementById(id);
        if (element) element.textContent = values[id];
    });
    const periodLabel = document.getElementById("sales-period-label");
    if (periodLabel && report.month) {
        const [year, monthNumber] = report.month.split("-").map(Number);
        const monthName = new Intl.DateTimeFormat("en-KE", { month: "short", timeZone: "Africa/Nairobi" }).format(new Date(`${report.month}-01T00:00:00+03:00`));
        const firstDay = new Intl.DateTimeFormat("en-KE", { day: "numeric", timeZone: "Africa/Nairobi" }).format(new Date(report.period_start));
        const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
        const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
        const resetDate = new Intl.DateTimeFormat("en-KE", { day: "numeric", month: "short", timeZone: "Africa/Nairobi" }).format(new Date(`${nextMonth}-01T00:00:00+03:00`));
        periodLabel.textContent = `Evaluation totals · ${firstDay}–${lastDay} ${monthName} ${year} · resets ${resetDate}`;
    }
}

function loadSharedAdminData() {
    loadSharedOrders();
    displayAdminReviews();
}

if (adminToken) loadSharedAdminData();
// Check for new orders only while someone is looking at this page.
setInterval(function() {
    if (adminToken && !document.hidden) loadSharedAdminData();
}, 30000);
document.addEventListener("visibilitychange", function() {
    if (adminToken && !document.hidden) loadSharedAdminData();
});


// Feedback inbox: unread review IDs are remembered on this admin device.
const feedbackInboxButton = document.getElementById("feedbackInboxButton");
const feedbackInbox = document.getElementById("feedback-inbox");
const feedbackUnreadCount = document.getElementById("feedbackUnreadCount");
const feedbackReadKey = "rays-read-feedback-ids";

function getReadFeedbackIds() {
    return new Set(JSON.parse(localStorage.getItem(feedbackReadKey) || "[]").map(String));
}

function updateFeedbackUnreadCount(reviews) {
    const readIds = getReadFeedbackIds();
    const unread = reviews.filter(function(review) { return !readIds.has(String(review.id)); }).length;
    if (feedbackUnreadCount) {
        feedbackUnreadCount.hidden = unread === 0;
        feedbackUnreadCount.textContent = unread;
    }
}

function refreshFeedbackUnreadCount() {
    fetch(getApiUrl() + "/api/reviews")
        .then(function(response) { if (!response.ok) throw new Error("Could not load feedback."); return response.json(); })
        .then(updateFeedbackUnreadCount)
        .catch(function(error) { console.warn("Could not update feedback badge.", error); });
}

if (feedbackInboxButton && feedbackInbox) {
    feedbackInboxButton.addEventListener("click", function() {
        feedbackInbox.hidden = false;
        fetch(getApiUrl() + "/api/reviews")
            .then(function(response) { return response.ok ? response.json() : []; })
            .then(function(reviews) {
                localStorage.setItem(feedbackReadKey, JSON.stringify(reviews.map(function(review) { return String(review.id); })));
                updateFeedbackUnreadCount(reviews);
            });
        displayAdminReviews();
        feedbackInbox.scrollIntoView({ behavior: "smooth", block: "start" });
    });
}

const displayAdminReviewsWithInboxBadge = displayAdminReviews;
displayAdminReviews = function() {
    displayAdminReviewsWithInboxBadge();
    refreshFeedbackUnreadCount();
};

if (adminToken) refreshFeedbackUnreadCount();

const closeFeedbackInboxButton = document.getElementById("closeFeedbackInboxButton");
if (closeFeedbackInboxButton && feedbackInbox) {
    closeFeedbackInboxButton.addEventListener("click", function() {
        feedbackInbox.hidden = true;
        feedbackInboxButton?.focus();
    });
}


let salesBalanceVisible = false;
const toggleSalesBalanceButton = document.getElementById("toggleSalesBalanceButton");

function syncSalesBalanceVisibility() {
    const sales = document.getElementById("total-sales");
    if (!sales) return;
    if (!salesBalanceVisible) {
        if (sales.textContent.trim() !== "*******") sales.dataset.balance = sales.textContent.trim();
        sales.textContent = "*******";
    } else {
        sales.textContent = sales.dataset.balance || "0";
    }
    if (toggleSalesBalanceButton) {
        toggleSalesBalanceButton.textContent = salesBalanceVisible ? "Hide balance" : "Show balance";
        toggleSalesBalanceButton.setAttribute("aria-pressed", String(salesBalanceVisible));
    }
}

if (toggleSalesBalanceButton) {
    toggleSalesBalanceButton.addEventListener("click", function(event) {
        event.stopPropagation();
        salesBalanceVisible = !salesBalanceVisible;
        syncSalesBalanceVisibility();
    });
}

const updateDashboardWithBalanceMask = updateDashboard;
updateDashboard = function() {
    updateDashboardWithBalanceMask();
    syncSalesBalanceVisibility();
};
syncSalesBalanceVisibility();


let imageDraft = [];
function renderImageGalleryManager() {
    const box = document.getElementById("imageGalleryManager"); if (!box) return;
    box.innerHTML = imageDraft.length ? imageDraft.map(function(url, imageIndex) { return `<div class="image-manager-item"><img src="${escapeAdminHtml(url)}" alt="Product image ${imageIndex + 1}"><strong>${imageIndex === 0 ? "Main image" : ""}</strong><button type="button" data-remove-image="${imageIndex}">Remove</button>${imageIndex ? `<button type="button" data-main-image="${imageIndex}">Make main</button>` : ""}</div>`; }).join("") : "<p>No images saved yet.</p>";
    box.querySelectorAll("[data-remove-image]").forEach(function(button) { button.addEventListener("click", function() { imageDraft.splice(Number(button.dataset.removeImage), 1); renderImageGalleryManager(); }); });
    box.querySelectorAll("[data-main-image]").forEach(function(button) { button.addEventListener("click", function() { const image = imageDraft.splice(Number(button.dataset.mainImage), 1)[0]; imageDraft.unshift(image); renderImageGalleryManager(); }); });
}
function addProductImage(index) {
    const product = products[index];
    if (!product) return;
    document.getElementById("imageProductIndex").value = index;
    document.getElementById("image-product-name").textContent = "Managing images for: " + product.name;
    imageDraft = getProductImages(product).slice();
    renderImageGalleryManager();
    document.getElementById("image-section").hidden = false;
    document.body.classList.remove("edit-editor-open");
    document.body.classList.add("image-editor-open");
    document.getElementById("imageFile")?.focus();
}

const imageForm = document.getElementById("imageForm");
if (imageForm) imageForm.addEventListener("submit", async function(event) {
    event.preventDefault();
    const index = Number(document.getElementById("imageProductIndex").value);
    const product = products[index];
    const files = Array.from(document.getElementById("imageFile").files || []);
    if (!product || !files.length || !validateImageFiles(files)) return;
    try {
        const newImages = await readImageFiles(files);
        const images = [...new Set([...imageDraft, ...newImages])];
        const response = await adminRequest("/api/products/" + product.id, { method: "PUT", body: JSON.stringify({ ...product, image: "", images }) });
        if (!response) return;
        products[index] = await response.json();
        displayAdminProducts();
        imageForm.reset();
        document.getElementById("image-section").hidden = true;
        document.body.classList.remove("image-editor-open");
    } catch (error) { showAdminMessage(error.message, "error"); }
});
document.getElementById("cancelImageButton")?.addEventListener("click", function() {
    document.getElementById("imageForm").reset();
    document.getElementById("image-section").hidden = true;
    document.body.classList.remove("image-editor-open", "edit-editor-open");
    document.getElementById("imageFile")?.blur();
});

const adminProductSearch = document.getElementById("admin-product-search");
if (adminProductSearch) adminProductSearch.addEventListener("input", displayAdminProducts);




















// In-shop sales entry
(function setupOfflineSaleForm() {
    const open = document.getElementById("openOfflineSaleButton");
    const section = document.getElementById("offline-sale-section");
    const form = document.getElementById("offlineSaleForm");
    const select = document.getElementById("offlineSaleProduct");
    const chooseButton = document.getElementById("chooseProductButton");
    const picker = document.getElementById("offlineProductPicker");
    const productList = document.getElementById("offlineProductList");
    const search = document.getElementById("offlineSaleSearch");
    const qty = document.getElementById("offlineSaleQuantity");
    const price = document.getElementById("offlineSalePrice");
    const total = document.getElementById("offlineSaleTotal");
    const status = document.getElementById("offlineSaleStatus");
    if (!open || !section || !form || !select) return;
    const populate = function() {
        const term = (search?.value || "").toLowerCase().trim();
        const matches = products.filter(function(product) { return !term || String(product.name || "").toLowerCase().includes(term) || String(product.id || "").includes(term); });
        productList.innerHTML = matches.map(function(product) { return `<button type="button" class="offline-product-option" data-id="${escapeAdminHtml(product.id)}" data-price="${Number(product.price) || 0}">${escapeAdminHtml(product.name)} <span>— KSh ${Number(product.price || 0).toLocaleString()}</span></button>`; }).join("") || '<p class="offline-product-empty">No matching products</p>';
        productList.querySelectorAll(".offline-product-option").forEach(function(option) { option.addEventListener("click", function() { select.innerHTML = `<option value="${escapeAdminHtml(option.dataset.id)}">${escapeAdminHtml(option.textContent)}</option>`; select.value = option.dataset.id; chooseButton.textContent = option.textContent; price.value = option.dataset.price; picker.hidden = true; updateTotal(); }); });
    };
    const updateTotal = function() { total.textContent = (Math.max(0, Number(qty.value) || 0) * Math.max(0, Number(price.value) || 0)).toLocaleString(); };
    open.addEventListener("click", function() { populate(); section.hidden = false; section.scrollIntoView({ behavior: "smooth", block: "start" }); });
    chooseButton?.addEventListener("click", function() { populate(); picker.hidden = !picker.hidden; if (!picker.hidden) search?.focus(); });
    document.getElementById("cancelOfflineSaleButton")?.addEventListener("click", function() { form.reset(); section.hidden = true; });
    document.getElementById("closeOfflineSaleTop")?.addEventListener("click", function() { form.reset(); section.hidden = true; });
    const history = document.getElementById("offlineSaleHistoryList");
    const loadHistory = async function() { if (!history) return; try { const response = await adminRequest("/api/offline-sales"); if (!response) return; const sales = await response.json(); history.innerHTML = sales.length ? sales.map(function(sale) { return `<article class="offline-sale-history-item"><strong>Sale #${escapeAdminHtml(sale.id)}</strong><span>${new Date(sale.created_at).toLocaleString()}</span><span>${escapeAdminHtml(sale.payment_method)} · KSh ${Number(sale.total).toLocaleString()}</span><small>${(sale.items || []).map(function(item) { return `${escapeAdminHtml(item.product_name)} × ${escapeAdminHtml(item.quantity)}`; }).join(", ")}</small></article>`; }).join("") : "<p>No in-shop sales recorded yet.</p>"; } catch (error) { history.innerHTML = "<p>Could not load in-shop sales.</p>"; } };
    open.addEventListener("click", loadHistory);
    document.querySelector("a[href=\"#offline-history-section\"]")?.addEventListener("click", loadHistory);
    search?.addEventListener("input", populate);
    select.addEventListener("change", function() { const option = select.options[select.selectedIndex]; price.value = option?.dataset.price || ""; updateTotal(); });
    qty.addEventListener("input", updateTotal); price.addEventListener("input", updateTotal);
    form.addEventListener("submit", async function(event) {
        event.preventDefault();
        if (!select.value) { if (status) status.textContent = "Choose a product before saving."; return; }
        const button = form.querySelector("button[type=submit]"); if (button) button.disabled = true;
        try {
            const response = await adminRequest("/api/offline-sales", { method: "POST", body: JSON.stringify({ customerName: document.getElementById("offlineSaleCustomer").value, customerPhone: document.getElementById("offlineSaleCustomerPhone").value, notes: document.getElementById("offlineSaleNotes").value, paymentMethod: document.getElementById("offlineSalePayment").value, items: [{ productId: Number(select.value), quantity: Number(qty.value), unitPrice: Number(price.value) }] }) });
            if (!response) return;
            const sale = await response.json();
            if (status) status.textContent = "In-shop sale saved and stock updated." + (sale.items?.[0]?.shortage ? " Shortage recorded: " + sale.items[0].shortage : "");
            form.reset(); section.hidden = true; await loadAdminProducts();
        } catch (error) { if (status) status.textContent = error.message || "Could not save the in-shop sale."; showAdminMessage(error.message, "error"); } finally { if (button) button.disabled = false; }
    });
})();




// Manager navigation and appearance preferences
(function setupManagerLayout() {
    const panels = { dashboard: document.getElementById("admin-dashboard"), details: document.getElementById("dashboard-details"), inventory: document.getElementById("inventory-workspace"), reports: document.getElementById("dashboard-details"), products: document.getElementById("products-panel"), offline: document.getElementById("offline-sale-section"), offlineHistory: document.getElementById("offline-history-section"), orders: document.getElementById("orders-panel"), quotations: document.getElementById("quotations-panel"), receipts: document.getElementById("receipts-panel"), feedback: document.getElementById("feedback-inbox"), messages: document.getElementById("messages-inbox"), settings: document.getElementById("admin-settings") };
    const welcome = document.getElementById("admin-welcome");
    const extra = [document.getElementById("add-product-section"), document.getElementById("edit-section"), document.getElementById("image-section")];
    const offlineButton = document.getElementById("openOfflineSaleButton");
    const feedbackButton = document.getElementById("feedbackInboxButton");
    const show = function(view) { document.querySelectorAll("main > section").forEach(function(section) { section.hidden = true; }); Object.values(panels).forEach(function(panel) { if (panel) panel.hidden = true; }); extra.forEach(function(panel) { if (panel) panel.hidden = true; }); if (welcome) welcome.hidden = view !== "dashboard"; if (offlineButton) offlineButton.hidden = view !== "offline"; if (feedbackButton) feedbackButton.hidden = view !== "feedback"; if (view === "welcome") return; const panel = panels[view]; if (panel) { panel.hidden = false; panel.style.display = ""; } if (view === "dashboard" && panels.details) panels.details.hidden = false; if (view === "inventory" && window.renderInventory) window.renderInventory(); if (view === "orders") displayOrdersByStatus("all-orders"); document.dispatchEvent(new CustomEvent("admin:view", { detail: view })); };
    window.showAdminView = show;
    show("dashboard");
    document.querySelectorAll(".admin-sidebar a").forEach(function(link) { link.addEventListener("click", function(event) { event.preventDefault(); const id = link.getAttribute("href").slice(1); const view = id === "admin-dashboard" ? "dashboard" : id === "inventory-panel" ? "inventory" : id === "sales-reports" ? "reports" : id === "products-panel" ? "products" : id === "offline-history-section" ? "offlineHistory" : id === "offline-sale-section" ? "offline" : id === "orders-panel" ? "orders" : id === "quotations-panel" ? "quotations" : id === "receipts-panel" ? "receipts" : id === "feedback-inbox" ? "feedback" : id === "messages-inbox" ? "messages" : "settings"; show(view); }); });
    window.openAdminPanel = function(section) { show(section === "products" ? "products" : section === "all-orders" || section === "Pending" || section === "Processing" || section === "Completed" ? "orders" : "dashboard"); };
    const saved = localStorage.getItem("rays-admin-theme") || "light"; document.body.classList.toggle("admin-dark", saved === "dark"); const radio = document.querySelector(`input[name="adminTheme"][value="${saved}"]`); if (radio) radio.checked = true;
    document.getElementById("saveThemeButton")?.addEventListener("click", function() { const choice = document.querySelector("input[name=adminTheme]:checked")?.value || "light"; localStorage.setItem("rays-admin-theme", choice); document.body.classList.toggle("admin-dark", choice === "dark"); showAdminMessage("Appearance saved."); });
})();








(function setupInventoryWorkspace() {
    const body = document.getElementById("inventoryTableBody");
    const search = document.getElementById("inventorySearch");
    if (!body) return;
    let limit = ADMIN_LIST_STEP * 2;
    const render = function() {
        const term = (search?.value || "").toLowerCase().trim();
        const matches = products.filter(function(product) { return !term || String(product.name || "").toLowerCase().includes(term) || String(product.id || "").includes(term); });
body.innerHTML = matches.slice(0, limit).map(function(product) {
            const stock = Math.max(0, Number(product.stock) || 0);
            const status = stock === 0 ? "Out of stock" : stock <= 3 ? "Low stock" : "Available";
            return "<tr><td>" + escapeAdminHtml(product.name) + "<small>#" + escapeAdminHtml(product.id) + "</small></td><td>" + escapeAdminHtml(product.category) + "</td><td><div class=\"inventory-stock-editor\"><input type=\"number\" min=\"0\" step=\"1\" value=\"" + stock + "\" class=\"inventory-stock-input\" data-stock-product-id=\"" + escapeAdminHtml(product.id) + "\" aria-label=\"Stock for " + escapeAdminHtml(product.name) + "\"><button type=\"button\" class=\"inventory-stock-save\" data-stock-save-id=\"" + escapeAdminHtml(product.id) + "\">Save</button></div></td><td><span class=\"inventory-status inventory-" + status.toLowerCase().replace(/\s/g, "-") + "\">" + status + "</span></td></tr>";
        }).join("") || '<tr><td colspan="4">No matching products.</td></tr>';
        const wrap = body.closest(".inventory-table-wrap");
        wrap.parentElement.querySelector(".admin-show-more")?.remove();
        if (matches.length > limit) wrap.after(showMoreButton(matches.length - limit, function() { limit += ADMIN_LIST_STEP * 2; render(); }));
    };
body.addEventListener("click", async function(event) {
        const button = event.target.closest("[data-stock-save-id]");
        if (!button) return;
        const product = products.find(function(item) { return String(item.id) === String(button.dataset.stockSaveId); });
        const input = Array.from(body.querySelectorAll("[data-stock-product-id]")).find(function(item) { return String(item.dataset.stockProductId) === String(button.dataset.stockSaveId); });
        const value = Number(input && input.value);
        if (!product || !input || !Number.isInteger(value) || value < 0) { showAdminMessage("Enter a whole stock number of zero or more.", "error"); return; }
        button.disabled = true;
        button.textContent = "Saving...";
        try {
            const response = await adminRequest("/api/products/" + product.id, { method: "PUT", body: JSON.stringify({ name: product.name, price: product.price, stock: value, category: product.category, colors: product.colors || [], image: "", images: getProductImages(product), featured: Boolean(product.featured), salePrice: product.sale_price ?? product.salePrice ?? null }) });
            if (!response) return;
            const updated = await response.json();
            Object.assign(product, updated);
            render();
            updateDashboard();
        } catch (error) {
            showAdminMessage(error.message || "Could not update stock.", "error");
            button.disabled = false;
            button.textContent = "Save";
        }
    });
    search?.addEventListener("input", function() { limit = ADMIN_LIST_STEP * 2; render(); });
    window.renderInventory = render;
})();











// Shared admin interface: messages, questions, the phone tab bar and drafts.
// Loaded before admin.js, which calls showAdminMessage() and askAdmin().

const ADMIN_CALL_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h3.500l1.500 5-2.200 1.600a12 12 0 0 0 5.600 5.600L16 13l5 1.500V18a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z"/></svg>';
const ADMIN_CHAT_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4a8.500 8 0 0 0-7.200 12.200L3.500 20.500l4.600-1.200A8.500 8 0 1 0 12 4zM8.500 12h.01M12 12h.01M15.500 12h.01"/></svg>';

// Small message at the top of the screen. tone: "success" or "error".
function showAdminMessage(message, tone) {
    let box = document.getElementById("admin-message");
    if (!box) {
        box = document.createElement("div");
        box.id = "admin-message";
        box.className = "admin-toast";
        document.body.appendChild(box);
    }
    const isError = tone === "error";
    box.setAttribute("role", isError ? "alert" : "status");
    box.classList.toggle("is-error", isError);
    box.textContent = String(message || "Something went wrong. Please try again.");
    void box.offsetWidth;
    box.classList.add("is-visible");
    clearTimeout(box._timer);
    box._timer = setTimeout(function() { box.classList.remove("is-visible"); }, isError ? 6000 : 3000);
}

// Question with clearly named buttons. Resolves to true for the first button.
function askAdmin(question) {
    return new Promise(function(resolve) {
        const dialog = document.createElement("dialog");
        dialog.className = "admin-dialog";
        const title = document.createElement("h2");
        title.textContent = question.title;
        dialog.appendChild(title);
        if (question.body) {
            const body = document.createElement("p");
            body.textContent = question.body;
            dialog.appendChild(body);
        }
        const actions = document.createElement("div");
        actions.className = "admin-dialog-actions";
        [[question.no || "Cancel", false], [question.yes, true]].forEach(function(choice) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = choice[0];
            button.className = choice[1] ? (question.danger ? "is-danger" : "is-primary") : "";
            button.addEventListener("click", function() { dialog.close(choice[1] ? "yes" : "no"); });
            actions.appendChild(button);
        });
        dialog.appendChild(actions);
        dialog.addEventListener("close", function() {
            const answer = dialog.returnValue === "yes";
            dialog.remove();
            resolve(answer);
        });
        document.body.appendChild(dialog);
        dialog.showModal();
    });
}

// Phone tab bar: four main jobs, and More for everything else.
(function setupAdminTabBar() {
    const bar = document.getElementById("admin-tabbar");
    const more = document.getElementById("admin-more-button");
    const sidebar = document.querySelector(".admin-sidebar");
    if (!bar || !more || !sidebar) return;

    const setMore = function(open) {
        document.body.classList.toggle("admin-more-open", open);
        more.setAttribute("aria-expanded", String(open));
    };
    bar.querySelectorAll("[data-view]").forEach(function(button) {
        button.addEventListener("click", function() { setMore(false); window.showAdminView(button.dataset.view); });
    });
    more.addEventListener("click", function() { setMore(!document.body.classList.contains("admin-more-open")); });
    sidebar.addEventListener("click", function(event) { if (event.target.closest("a")) setMore(false); });
    document.getElementById("admin-more-backdrop")?.addEventListener("click", function() { setMore(false); });
    document.addEventListener("keydown", function(event) { if (event.key === "Escape") setMore(false); });

    document.addEventListener("admin:view", function(event) {
        const view = event.detail;
        let inBar = false;
        bar.querySelectorAll("[data-view]").forEach(function(button) {
            const active = button.dataset.view === view;
            inBar = inBar || active;
            if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
        });
        if (inBar) more.removeAttribute("aria-current"); else more.setAttribute("aria-current", "page");
        sidebar.querySelectorAll("a[data-view]").forEach(function(link) {
            if (link.dataset.view === view) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
        });
        window.scrollTo({ top: 0, behavior: "instant" });
    });
}());

function setAdminTabBadge(id, count) {
    const badge = document.getElementById(id);
    if (!badge) return;
    badge.textContent = count > 99 ? "99+" : count;
    badge.hidden = !count;
}

// Keep an unfinished new product on this phone until it is saved or cancelled.
// Photos can't be kept by the browser, so they need choosing again.
(function setupProductDraft() {
    const form = document.getElementById("productForm");
    const KEY = "rays-admin-product-draft";
    if (!form) return;
    const fields = function() { return Array.from(form.querySelectorAll("input[id]:not([type=file]):not([type=hidden]), select[id], textarea[id]")); };
    const note = document.createElement("p");
    note.className = "admin-draft-note";
    note.hidden = true;
    note.textContent = "We kept the product you hadn't finished. Please choose its photos again.";
    form.prepend(note);

    try {
        const draft = JSON.parse(localStorage.getItem(KEY) || "null");
        if (draft) {
            fields().forEach(function(field) {
                if (!(field.id in draft)) return;
                if (field.type === "checkbox") field.checked = draft[field.id]; else field.value = draft[field.id];
            });
            note.hidden = false;
        }
    } catch (error) { /* ignore an unreadable draft */ }

    form.addEventListener("input", function() {
        const draft = {};
        fields().forEach(function(field) { draft[field.id] = field.type === "checkbox" ? field.checked : field.value; });
        const typed = fields().some(function(field) { return field.tagName !== "SELECT" && field.type !== "checkbox" && field.value.trim(); });
        try { if (typed) localStorage.setItem(KEY, JSON.stringify(draft)); else localStorage.removeItem(KEY); } catch (error) { /* storage unavailable */ }
    });
    // Fires after a successful save and when the owner cancels.
    form.addEventListener("reset", function() {
        note.hidden = true;
        try { localStorage.removeItem(KEY); } catch (error) { /* storage unavailable */ }
    });
}());

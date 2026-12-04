// The bell: what happened in the shop, and notifications on this phone or computer.
(function setupNotifications() {
    const { escape, icon, ICONS, getJson, drawer, openOrder, dayText, todayNairobi } = window.raysAdmin;
    const bell = document.getElementById("admin-bell");
    const badge = document.getElementById("admin-bell-count");
    const KINDS = {
        order: ["M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", "is-orange"], cancelled: [ICONS.close, "is-red"], "order-step": ["M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", "is-green"], paid: [ICONS.check, "is-green"],
        message: ["M4 5h16v11H9l-5 4z", "is-orange"], review: ["M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1.100 5.900L12 16.800l-5.300 2.900 1.100-5.900L3.500 9.700l5.900-.8z", "is-yellow"], stock: ["M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8", "is-red"],
        sale: [ICONS.basket, "is-green"], purchase: [ICONS.download, "is-green"], product: ["M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8", "is-green"], quotation: ["M6 3h9l4 4v14H6zM9 12h7M9 16h7", "is-green"],
        person: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20.500a7.500 7.500 0 0 1 15 0", "is-green"], settings: ["M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M10 15v4", "is-green"]
    };
    const LOUD = ["order", "message", "review", "stock", "person"];
    let items = [];
    let unread = 0;
    let newest = null; // the newest one this page knows about
    const sounds = function() { try { return localStorage.getItem("rays-admin-sound") !== "off"; } catch (error) { return true; } };

    const timeOf = function(value) {
        const minutes = Math.max(0, Math.round((Date.now() - new Date(value)) / 60000));
        return minutes < 1 ? "just now" : minutes < 60 ? minutes + " min ago" : new Date(value).toLocaleTimeString("en-KE", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" });
    };
    const dayOf = function(value) {
        const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
        return day === todayNairobi() ? "Today" : day === todayNairobi(1) ? "Yesterday" : dayText(day, { weekday: "long", month: "long" });
    };
    const drawBadge = function() {
        badge.textContent = unread > 99 ? "99+" : unread;
        badge.hidden = !unread;
        bell.setAttribute("aria-label", unread ? "Notifications, " + unread + " new" : "Notifications");
        document.title = (unread ? "(" + unread + ") " : "") + "Ray's Enterprise - Admin";
        if (navigator.setAppBadge) (unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge()).catch(function() { /* not installed */ });
    };

    // ---------- Going to what it is about ----------
    const go = async function(item) {
        if (panel.open) panel.close();
        if (item.view === "inventory" && isCashier()) { window.raysAdmin.filterProducts(item.target); window.showAdminView("products"); return; }
        if (item.view === "inventory") window.raysAdmin.filterStock(item.target);
        window.showAdminView(item.view || "dashboard");
        if (item.view === "orders" && item.target) {
            if (!sharedOrders.some(function(order) { return String(order.id) === String(item.target); })) await loadSharedOrders();
            if (sharedOrders.some(function(order) { return String(order.id) === String(item.target); })) openOrder(item.target); else showAdminMessage("That order was deleted.", "error");
        }
        if (item.view === "products" && item.target) window.raysAdmin.openProduct(item.target);
    };

    // ---------- The list ----------
    const panel = drawer("order-drawer notice-drawer");
    const drawList = function() {
        let day = "";
        const messages = panel.querySelectorAll(":scope > .admin-toast, :scope > .notice-card");
        panel.innerHTML = '<div class="drawer-inside"><div class="drawer-head"><div><h2>Notifications</h2><p>' + (unread ? unread + " new" : "Nothing new") + '</p></div><button type="button" class="drawer-close" aria-label="Close">' + icon(ICONS.close) + "</button></div>" +
            (items.length ? "<ul>" + items.map(function(item) {
                const kind = KINDS[item.kind] || KINDS.settings;
                const heading = dayOf(item.created_at);
                const line = heading === day ? "" : '<li class="notice-day">' + escape(heading) + "</li>";
                day = heading;
                return line + '<li><button type="button" data-notice="' + item.id + '" class="' + (item.unread ? "is-unread" : "") + '"><span class="notice-icon ' + kind[1] + '">' + icon(kind[0]) + "</span><span><strong>" + escape(item.title) + "</strong><small>" + escape(item.body) + "</small></span><time>" + escape(timeOf(item.created_at)) + "</time>" + (item.unread ? '<span class="visually-hidden">New</span>' : "") + "</button></li>";
            }).join("") + "</ul>" : '<p class="shop-empty">Nothing has happened yet. New orders, messages, sales and stock that runs low appear here.</p>') +
            '<button type="button" class="soft-button" data-notice-settings>Notifications on this device</button></div>';
        panel.append(...messages);
    };
    const seen = async function() {
        if (!unread || !items.length) return;
        unread = 0;
        drawBadge();
        try { await getJson("/api/admin/notifications/seen", { method: "POST", body: JSON.stringify({ id: items[0].id }) }); } catch (error) { /* they stay new */ }
    };
    bell.addEventListener("click", async function() {
        drawList();
        panel.showModal();
        panel.scrollTop = 0;
        await load();
        if (!panel.open) return;
        drawList();
        seen();
    });
    panel.addEventListener("click", function(event) {
        const row = event.target.closest("[data-notice]");
        if (row) go(items.find(function(item) { return String(item.id) === row.dataset.notice; }));
        if (event.target.closest("[data-notice-settings]")) { panel.close(); window.showAdminView("settings"); setTimeout(function() { document.getElementById("device-settings").scrollIntoView({ block: "start" }); }, 600); }
    });

    // ---------- Something new while the admin is open ----------
    const chime = function() {
        if (!sounds()) return;
        try {
            const audio = chime.audio = chime.audio || new (window.AudioContext || window.webkitAudioContext)();
            [[660, 0], [880, .16]].forEach(function(note) {
                const sound = audio.createOscillator(), volume = audio.createGain(), start = audio.currentTime + note[1];
                sound.frequency.value = note[0];
                volume.gain.setValueAtTime(.0001, start);
                volume.gain.exponentialRampToValueAtTime(.16, start + .02);
                volume.gain.exponentialRampToValueAtTime(.0001, start + .38);
                sound.connect(volume).connect(audio.destination);
                sound.start(start); sound.stop(start + .4);
            });
        } catch (error) { /* no sound on this device */ }
    };
    const card = document.createElement("div");
    card.className = "notice-card";
    card.setAttribute("role", "status");
    const showCard = function(fresh) {
        const item = fresh.find(function(notice) { return notice.kind === "order"; }) || fresh[0];
        const kind = KINDS[item.kind] || KINDS.settings;
        card.innerHTML = '<button type="button" class="notice-card-main"><span class="notice-icon ' + kind[1] + '">' + icon(kind[0]) + "</span><span><strong>" + escape(item.title) + "</strong><small>" + escape(fresh.length > 1 ? "and " + (fresh.length - 1) + " more" : item.body) + '</small></span></button><button type="button" class="notice-card-close" aria-label="Close">' + icon(ICONS.close) + "</button>";
        card.querySelector(".notice-card-main").onclick = function() { hideCard(); if (fresh.length > 1) bell.click(); else go(item); };
        card.querySelector(".notice-card-close").onclick = hideCard;
        (Array.from(document.querySelectorAll("dialog[open]")).pop() || document.body).appendChild(card);
        void card.offsetWidth;
        card.classList.add("is-visible");
        clearTimeout(card.timer);
        card.timer = setTimeout(hideCard, 9000);
    };
    const hideCard = function() { card.classList.remove("is-visible"); };

    const load = async function() {
        if (!adminToken) return;
        let answer;
        try { answer = await getJson("/api/admin/notifications"); } catch (error) { return; }
        items = answer.items; unread = answer.unread;
        const fresh = newest === null ? [] : items.filter(function(item) { return item.id > newest && item.unread; });
        newest = items.length ? items[0].id : 0;
        drawBadge();
        if (!fresh.length) return;
        if (panel.open) { drawList(); seen(); } else showCard(fresh);
        if (fresh.some(function(item) { return LOUD.includes(item.kind); })) chime();
        const kinds = fresh.map(function(item) { return item.kind; });
        if (kinds.some(function(kind) { return ["order", "order-step", "paid", "cancelled"].includes(kind); })) loadSharedOrders();
        if (kinds.includes("message")) loadContactMessages(document.body.dataset.adminView === "messages");
        if (kinds.includes("review") && document.body.dataset.adminView === "feedback") displayAdminReviews();
        if (kinds.some(function(kind) { return ["order", "sale", "stock", "product", "purchase"].includes(kind); })) loadAdminProducts();
    };
    load();
    setInterval(function() { if (!document.hidden) load(); }, 15000);
    document.addEventListener("visibilitychange", function() { if (!document.hidden) load(); });

    // ---------- Opened from a notification on the phone ----------
    const openFrom = function(text) {
        const parts = new URLSearchParams(text);
        if (parts.get("go") && adminToken) go({ view: parts.get("go"), target: parts.get("id") || "" });
    };
    if (/^#go=/.test(location.hash)) { const asked = location.hash.slice(1); history.replaceState(null, "", location.pathname); openFrom(asked); }
    navigator.serviceWorker?.addEventListener("message", function(event) { if (event.data?.type === "open-notice") { openFrom(event.data.go); load(); } });

    // ---------- Notifications on this device ----------
    const box = document.getElementById("device-notices");
    const state = box.querySelector("[data-state]");
    const button = box.querySelector("[data-turn]");
    const tryIt = box.querySelector("[data-try]");
    const sound = box.querySelector("[name=sound]");
    const isPhoneApple = /iphone|ipad/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isInstalled = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const subscription = async function() { const worker = await navigator.serviceWorker.getRegistration("/"); return worker ? worker.pushManager.getSubscription() : null; };
    const say = function(text, isError) { state.textContent = text; state.classList.toggle("is-error", Boolean(isError)); };
    const drawDevice = async function() {
        sound.checked = sounds();
        const on = supported && Notification.permission === "granted" && await subscription().catch(function() { return null; });
        tryIt.hidden = !on;
        button.hidden = !supported || Notification.permission === "denied";
        button.dataset.turn = on ? "off" : "on";
        button.textContent = on ? "Turn off" : "Turn on";
        if (!supported) say(isPhoneApple && !isInstalled ? "On an iPhone, first add the admin to your home screen: tap Share, then Add to Home Screen. Open it from there and come back here." : "This browser can't get notifications. Try Chrome.");
        else if (Notification.permission === "denied") say("Blocked by this browser. Tap the sign beside the web address, allow notifications, then refresh.", true);
        else say(on ? "On. This device tells you about new orders, messages, reviews and stock that runs low, also when the admin is closed." : "Off. Turn it on to hear about new orders and messages, also when the admin is closed.");
    };
    const keyBytes = function(text) { return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=")), function(letter) { return letter.charCodeAt(0); }); };
    button.addEventListener("click", async function() {
        button.disabled = true;
        const turnOn = button.dataset.turn === "on";
        try {
            if (turnOn) {
                if (await Notification.requestPermission() !== "granted") { await drawDevice(); button.disabled = false; return; }
                const worker = await navigator.serviceWorker.register("/admin-service-worker.js", { scope: "/" });
                await navigator.serviceWorker.ready;
                const key = (await getJson("/api/admin/devices/key")).key;
                const old = await worker.pushManager.getSubscription();
                if (old) await old.unsubscribe();
                const made = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
                await getJson("/api/admin/devices", { method: "POST", body: JSON.stringify(made) });
                showAdminMessage("Notifications are on for this device.");
            } else { await removeDevice(); showAdminMessage("Notifications are off for this device."); }
            await drawDevice();
        } catch (error) { await drawDevice(); say(/push service|AbortError/i.test(error.name + error.message) ? "This browser could not connect to its notification service. Check your internet, or try Chrome." : error.message, true); }
        button.disabled = false;
    });
    const removeDevice = async function() {
        const made = supported && await subscription().catch(function() { return null; });
        if (!made) return;
        await getJson("/api/admin/devices/remove", { method: "POST", body: JSON.stringify({ endpoint: made.endpoint }) }).catch(function() { /* it stops working below */ });
        await made.unsubscribe();
    };
    window.raysAdmin.removeDevice = removeDevice;
    tryIt.addEventListener("click", async function() {
        tryIt.disabled = true;
        try { await getJson("/api/admin/devices/test", { method: "POST", body: JSON.stringify({ endpoint: (await subscription()).endpoint }) }); showAdminMessage("Sent. It should appear in a moment."); } catch (error) { showAdminMessage(error.message, "error"); }
        tryIt.disabled = false;
    });
    sound.addEventListener("change", function() { try { localStorage.setItem("rays-admin-sound", sound.checked ? "on" : "off"); } catch (error) { /* only for now */ } if (sound.checked) chime(); });
    document.addEventListener("admin:view", function(event) { if (event.detail === "settings") drawDevice(); });
    // Browsers only allow sound after the first tap.
    document.addEventListener("pointerdown", function() { try { chime.audio = chime.audio || new (window.AudioContext || window.webkitAudioContext)(); chime.audio.resume(); } catch (error) { /* no sound */ } }, { once: true });
}());

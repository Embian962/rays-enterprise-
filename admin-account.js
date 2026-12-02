// The sign-in page (password, Google, invitations) and Settings.
(function setupSignIn() {
    const form = document.getElementById("adminLoginForm");
    const status = document.getElementById("adminLoginStatus");
    const apiUrl = (window.RAYS_API_URL || "").replace(/\/$/, "");
    const post = async function(path, body) {
        let response;
        try { response = await fetch(apiUrl + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
        catch (error) { throw new Error("The shop can't be reached. Check your connection and try again."); }
        const answer = await response.json().catch(function() { return {}; });
        if (!response.ok) throw new Error(answer.error || "Something went wrong. Please try again.");
        return answer;
    };
    const enter = function(token) {
        sessionStorage.setItem("rays-admin-token", token);
        window.location.replace(window.location.pathname);
    };
    const wireShow = function(box) {
        box.querySelectorAll("[data-show-password]").forEach(function(button) {
            button.addEventListener("click", function() {
                const field = button.parentElement.querySelector("input");
                const visible = field.type === "password";
                field.type = visible ? "text" : "password";
                button.textContent = visible ? "Hide" : "Show";
                button.setAttribute("aria-pressed", String(visible));
                field.focus();
            });
        });
    };
    wireShow(form);

    // ---------- Google ----------
    const googleButton = document.getElementById("adminGoogleButton");
    const supabaseUrl = window.RAYS_ADMIN_SUPABASE_URL || window.RAYS_SUPABASE_URL;
    let googleClient = null;
    const loadGoogle = async function() {
        if (googleClient) return googleClient;
        await new Promise(function(resolve, reject) {
            const library = document.createElement("script");
            library.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js";
            library.onload = resolve;
            library.onerror = function() { library.remove(); reject(new Error("Google sign-in couldn't load. Check your connection.")); };
            document.head.appendChild(library);
        });
        // Kept apart from the customers' sign-in on the same website.
        googleClient = window.supabase.createClient(supabaseUrl, window.RAYS_SUPABASE_ANON_KEY || "", { auth: { storageKey: "rays-admin-google", storage: window.sessionStorage, autoRefreshToken: false, detectSessionInUrl: false } });
        return googleClient;
    };
    googleButton.addEventListener("click", async function() {
        googleButton.disabled = true;
        status.textContent = "Opening Google…";
        try {
            const client = await loadGoogle();
            try { sessionStorage.setItem("rays-admin-google-started", "1"); } catch (error) { /* only used for a clearer message */ }
            const result = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin + "/admin", queryParams: { prompt: "select_account" } } });
            if (result.error) throw result.error;
        } catch (error) { status.textContent = error.message; googleButton.disabled = false; }
    });

    const parts = new URLSearchParams(window.location.hash.slice(1));
    const clearAddress = function() { history.replaceState(null, "", window.location.pathname); };

    if (parts.get("access_token")) {
        // Back from Google. Only a sign-in started on this page is used.
        const accessToken = parts.get("access_token");
        clearAddress();
        let started = false;
        try { started = sessionStorage.getItem("rays-admin-google-started") === "1"; sessionStorage.removeItem("rays-admin-google-started"); } catch (error) { /* treated as not started */ }
        if (started && !sessionStorage.getItem("rays-admin-token")) {
            status.textContent = "Signing you in…";
            post("/api/admin/google", { accessToken: accessToken }).then(function(answer) { enter(answer.token); }).catch(function(error) { status.textContent = error.message; });
        }
    } else if (parts.get("error_description")) {
        clearAddress();
        status.textContent = "Google sign-in did not finish. Please try again.";
    }

    // A link opened while this page is already open only changes the part after the #.
    window.addEventListener("hashchange", function() { if (/^#(invite|access_token)=/.test(window.location.hash)) window.location.reload(); });

    // ---------- Accepting an invitation ----------
    const inviteForm = document.getElementById("adminInviteForm");
    const invite = parts.get("invite");
    if (invite) {
        clearAddress();
        document.body.classList.add("has-invite");
        const note = inviteForm.querySelector("[role=status]");
        const fields = inviteForm.querySelector("[data-fields]");
        wireShow(inviteForm);
        form.hidden = true;
        inviteForm.hidden = false;
        fields.hidden = true;
        note.textContent = "Checking your invitation…";
        post("/api/admin/invites/check", { token: invite }).then(function(answer) {
            note.textContent = "";
            inviteForm.querySelector("[data-email]").textContent = "For " + answer.email + ". Choose how you will sign in from now on.";
            fields.hidden = false;
            inviteForm.elements.username.focus();
        }).catch(function(error) { note.textContent = error.message; });
        inviteForm.addEventListener("submit", async function(event) {
            event.preventDefault();
            const button = inviteForm.querySelector("button[type=submit]");
            if (inviteForm.elements.password.value !== inviteForm.elements.again.value) { note.textContent = "The two passwords are not the same."; return; }
            button.disabled = true;
            note.textContent = "Creating your sign-in…";
            try { enter((await post("/api/admin/invites/accept", { token: invite, username: inviteForm.elements.username.value, password: inviteForm.elements.password.value })).token); }
            catch (error) { note.textContent = error.message; button.disabled = false; }
        });
        inviteForm.querySelector("[data-back]").addEventListener("click", function() { document.body.classList.remove("has-invite"); inviteForm.hidden = true; form.hidden = false; });
    }
}());

(function setupSettings() {
    const { escape, getJson, timeText, icon, ICONS } = window.raysAdmin;
    const panel = document.getElementById("admin-settings");
    let me = null;
    let settings = null;
    let people = null;
    const isOwner = function() { return me && me.role === "owner"; };
    const note = function(form, text, isError) {
        const line = form.querySelector("[role=status]");
        line.textContent = text;
        line.classList.toggle("is-error", Boolean(isError));
    };
    // Runs a save with the button showing what is happening and the answer beside it.
    const save = async function(form, work) {
        const button = form.querySelector("button[type=submit]");
        const label = button.textContent;
        button.disabled = true; button.textContent = "Saving…"; note(form, "");
        try { note(form, await work()); } catch (error) { note(form, error.message, true); }
        button.disabled = false; button.textContent = label;
    };
    const jsonBody = function(method, body) { return { method: method, body: JSON.stringify(body) }; };

    // ---------- Daily summary ----------
    const summaryForm = document.getElementById("summaryForm");
    const drawSummary = function() {
        summaryForm.closest("section").hidden = !isOwner();
        if (!isOwner()) return;
        summaryForm.elements.enabled.checked = settings.summaryEnabled;
        summaryForm.elements.time.value = settings.summaryTime;
        summaryForm.elements.emails.value = settings.summaryEmails.join(", ");
        summaryForm.elements.lowStock.value = settings.lowStock;
        summaryForm.querySelector("[data-details]").hidden = !settings.summaryEnabled;
        const state = document.getElementById("summaryState");
        state.className = settings.emailReady ? settings.error ? "is-error" : "" : "is-warning";
        state.textContent = !settings.emailReady ? "Emails are not connected yet, so nothing is sent. You can still set it up and see how it will look." : settings.error ? "The last one was not sent: " + settings.error : settings.sentAt ? "Last sent " + timeText(settings.sentAt) + "." : settings.summaryEnabled ? "The first one is sent at " + settings.summaryTime + "." : "";
    };
    summaryForm.elements.enabled.addEventListener("change", function() { summaryForm.querySelector("[data-details]").hidden = !summaryForm.elements.enabled.checked; });
    const saveSummary = async function() {
        const form = summaryForm.elements;
        settings = await getJson("/api/admin/settings", jsonBody("PUT", { summaryEnabled: form.enabled.checked, summaryTime: form.time.value, summaryEmails: form.emails.value.split(/[\s,;]+/).filter(Boolean), lowStock: form.lowStock.value === "" ? null : Number(form.lowStock.value) }));
        window.raysAdmin.setLowStock(settings.lowStock);
        drawSummary();
    };
    summaryForm.addEventListener("submit", function(event) {
        event.preventDefault();
        save(summaryForm, async function() { await saveSummary(); return settings.summaryEnabled ? "Saved. It is sent every day at " + settings.summaryTime + "." : "Saved. The daily summary is off."; });
    });
    const preview = document.createElement("dialog");
    preview.className = "summary-preview";
    document.body.appendChild(preview);
    preview.addEventListener("click", function(event) { if (event.target === preview || event.target.closest(".drawer-close")) preview.close(); });
    document.getElementById("summaryPreview").addEventListener("click", async function(event) {
        event.target.disabled = true;
        try {
            const summary = await getJson("/api/admin/summary");
            preview.innerHTML = '<div class="drawer-head"><div><h2>Today so far</h2><p>' + escape(summary.subject) + '</p></div><button type="button" class="drawer-close" aria-label="Close">' + icon(ICONS.close) + '</button></div><iframe sandbox title="Daily summary"></iframe>';
            preview.querySelector("iframe").srcdoc = summary.html;
            preview.showModal();
        } catch (error) { note(summaryForm, error.message, true); }
        event.target.disabled = false;
    });
    document.getElementById("summarySend").addEventListener("click", async function(event) {
        event.target.disabled = true;
        note(summaryForm, "Sending…");
        try { await saveSummary(); note(summaryForm, "Sent to " + (await getJson("/api/admin/summary/send", { method: "POST" })).sentTo.join(", ") + "."); } catch (error) { note(summaryForm, error.message, true); }
        event.target.disabled = false;
    });

    // ---------- People ----------
    const inviteForm = document.getElementById("invitePersonForm");
    const peopleList = document.getElementById("peopleList");
    const ROLES = [["cashier", "Cashier"], ["staff", "Helper"], ["owner", "Owner"]];
    const roleName = function(role) { return (ROLES.find(function(item) { return item[0] === role; }) || ["", "Helper"])[1]; };
    const hoursLeft = function(until) { const minutes = Math.max(0, Math.round((new Date(until) - Date.now()) / 60000)); return minutes >= 60 ? Math.ceil(minutes / 60) + " hours left" : minutes + " minutes left"; };
    const drawPeople = function() {
        inviteForm.closest("section").hidden = !isOwner();
        if (!isOwner() || !people) return;
        peopleList.innerHTML = "<ul>" + people.people.map(function(person) {
            return "<li><div><strong>" + escape(person.email) + "</strong><small>" + roleName(person.role) + (person.username ? " · username " + escape(person.username) : " · signs in with Google") + " · " + (person.last_sign_in_at ? "last here " + escape(timeText(person.last_sign_in_at)) : "not signed in yet") + "</small></div>" +
                (person.id === me.id ? "<span>You</span>" : '<span class="people-actions"><select data-person="' + person.id + '" aria-label="What ' + escape(person.email) + ' can do">' + ROLES.map(function(item) { return '<option value="' + item[0] + '"' + (item[0] === person.role ? " selected" : "") + ">" + item[1] + "</option>"; }).join("") + "</select>" + (person.username ? '<button type="button" class="quiet-button" data-again="' + escape(person.email) + '" data-role="' + person.role + '">New password</button>' : "") + '<button type="button" class="quiet-danger" data-remove="' + person.id + '" data-email="' + escape(person.email) + '">Remove</button></span>') + "</li>";
        }).join("") + people.invites.map(function(invite) {
            return "<li><div><strong>" + escape(invite.email) + "</strong><small>" + roleName(invite.role) + " · " + (invite.expired ? "invitation expired" : "invited, waiting · " + hoursLeft(invite.expires_at)) + '</small></div><span class="people-actions"><button type="button" class="quiet-button" data-again="' + escape(invite.email) + '" data-role="' + invite.role + '">Invite again</button><button type="button" class="quiet-danger" data-cancel="' + invite.id + '">' + (invite.expired ? "Clear" : "Cancel") + "</button></span></li>";
        }).join("") + "</ul>";
    };
    const loadPeople = async function() { people = await getJson("/api/admin/people"); drawPeople(); };
    const showLink = function(invite) {
        const box = document.getElementById("inviteLink");
        const message = "Hello! You're invited to help run Ray's Enterprise. Open this link and choose your username and password. It works for 24 hours: " + invite.link;
        box.hidden = false;
        box.innerHTML = "<p><strong>" + (invite.emailed ? "Invitation sent to " + escape(invite.email) + "." : "Send this link to " + escape(invite.email) + " yourself.") + "</strong> It works once, for 24 hours. " + (invite.emailed ? "You can also share the link:" : "") + '</p><input readonly aria-label="Invitation link" value="' + escape(invite.link) + '"><div><button type="button" class="soft-button" data-copy>Copy link</button><a class="admin-whatsapp-button" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(message).replace(/'/g, "%27") + '">' + ADMIN_CHAT_ICON + " WhatsApp</a></div>";
        box.querySelector("[data-copy]").addEventListener("click", async function(event) {
            const field = box.querySelector("input");
            try { await navigator.clipboard.writeText(field.value); event.target.textContent = "Copied"; } catch (error) { field.select(); event.target.textContent = "Press Ctrl + C"; }
        });
    };
    const sendInvite = async function(email, role, reset) {
        const invite = await getJson("/api/admin/invites", jsonBody("POST", { email: email, role: role, reset: reset }));
        showLink(invite);
        await loadPeople();
    };
    inviteForm.addEventListener("submit", function(event) {
        event.preventDefault();
        save(inviteForm, async function() { await sendInvite(inviteForm.elements.email.value, inviteForm.elements.role.value); inviteForm.reset(); return ""; });
    });
    peopleList.addEventListener("click", async function(event) {
        const button = event.target.closest("button");
        if (!button) return;
        const data = button.dataset;
        try {
            if (data.again) { if (await askAdmin({ title: "Send " + data.again + " a new link?", body: "They choose a new username and password with it. Any earlier link stops working.", yes: "Make the link", no: "Not now" })) await sendInvite(data.again, data.role, true); }
            else if (data.cancel) { await getJson("/api/admin/invites/" + data.cancel, { method: "DELETE" }); document.getElementById("inviteLink").hidden = true; await loadPeople(); }
            else if (data.remove && await askAdmin({ title: "Remove " + data.email + "?", body: "They are signed out and can't come back unless you invite them again.", yes: "Remove", no: "Keep", danger: true })) { await getJson("/api/admin/people/" + data.remove, { method: "DELETE" }); await loadPeople(); }
        } catch (error) { showAdminMessage(error.message, "error"); }
    });

    peopleList.addEventListener("change", async function(event) {
        const select = event.target.closest("[data-person]");
        if (!select) return;
        select.disabled = true;
        try { await getJson("/api/admin/people/" + select.dataset.person, jsonBody("PATCH", { role: select.value })); showAdminMessage("Saved. They are a" + (select.value === "owner" ? "n owner" : select.value === "staff" ? " helper" : " cashier") + " now."); } catch (error) { showAdminMessage(error.message, "error"); }
        loadPeople().catch(function() { select.disabled = false; });
    });

    // ---------- Delivery ----------
    const deliveryForm = document.getElementById("deliveryForm");
    const areaList = document.getElementById("deliveryAreas");
    const addArea = function(area) {
        const row = document.createElement("div");
        row.innerHTML = '<label>Area<input name="areaName" maxlength="60" autocomplete="off" placeholder="Like Westlands"></label><label>Price (KSh)<input name="areaPrice" type="number" inputmode="numeric" min="0" step="1"></label><button type="button" class="drawer-close" aria-label="Remove this area">' + icon(ICONS.close) + "</button>";
        row.querySelector("[name=areaName]").value = area ? area.name : "";
        row.querySelector("[name=areaPrice]").value = area ? area.price : "";
        row.querySelector("button").addEventListener("click", function() { row.remove(); note(deliveryForm, "Press Save to keep this change."); });
        areaList.appendChild(row);
        return row;
    };
    const drawDelivery = function() {
        deliveryForm.closest("section").hidden = !isOwner();
        if (!isOwner()) return;
        deliveryForm.elements.pickup.checked = settings.pickupEnabled;
        areaList.replaceChildren();
        settings.deliveryAreas.forEach(addArea);
        if (!settings.deliveryAreas.length) addArea();
    };
    document.getElementById("addDeliveryArea").addEventListener("click", function() { addArea().querySelector("input").focus(); });
    deliveryForm.addEventListener("submit", function(event) {
        event.preventDefault();
        save(deliveryForm, async function() {
            const areas = Array.from(areaList.children).map(function(row) { return { name: row.querySelector("[name=areaName]").value, price: row.querySelector("[name=areaPrice]").value }; });
            settings = await getJson("/api/admin/delivery", jsonBody("PUT", { deliveryAreas: areas, pickupEnabled: deliveryForm.elements.pickup.checked }));
            drawDelivery();
            return "Saved. Customers see it within a minute.";
        });
    });

    // ---------- This device ----------
    const themes = panel.querySelectorAll("input[name=adminTheme]");
    themes.forEach(function(choice) {
        choice.addEventListener("change", function() {
            document.body.classList.toggle("admin-dark", choice.value === "dark");
            try { localStorage.setItem("rays-admin-theme", choice.value); } catch (error) { /* only for now */ }
        });
    });
    const bell = document.getElementById("enable-order-notifications");
    const bellNote = document.getElementById("notification-status");
    const drawBell = function() {
        const state = "Notification" in window ? Notification.permission : "none";
        bell.style.display = "";
        bell.hidden = state !== "default";
        bellNote.textContent = state === "granted" ? "On. This device tells you about new orders while the admin is open." : state === "denied" ? "Blocked by this browser. Tap the lock beside the web address, then allow notifications." : state === "none" ? "This browser can't show notifications." : "Get a message on this device when an order comes in, while the admin is open.";
    };
    bell.addEventListener("click", function() { setTimeout(drawBell, 0); if ("Notification" in window) Promise.resolve(Notification.requestPermission()).then(drawBell); });
    const passwordForm = document.getElementById("changePasswordForm");
    passwordForm.addEventListener("submit", function(event) {
        event.preventDefault();
        save(passwordForm, async function() {
            const answer = await getJson("/api/admin/password", jsonBody("POST", { current: passwordForm.elements.current.value, password: passwordForm.elements.password.value }));
            sessionStorage.setItem("rays-admin-token", answer.token);
            window.resumeAdminSession(answer.token);
            passwordForm.reset();
            return "Your password is changed. Other devices are signed out.";
        });
    });

    // ---------- Opening ----------
    const load = async function() {
        try {
            const answers = await Promise.all([getJson("/api/admin/me"), getJson("/api/admin/settings")]);
            me = answers[0]; settings = answers[1];
            window.raysAdmin.setLowStock(settings.lowStock);
        } catch (error) { return; }
        document.getElementById("signedInAs").textContent = me.id ? "You are signed in as " + (me.username || me.email) + "." : "You are signed in with the shop's main login. Its password is changed on the server.";
        passwordForm.closest("details").hidden = !me.hasPassword;
        panel.querySelector(".admin-advanced.is-owner").hidden = !isOwner();
        setAdminRole(me.role);
        drawSummary();
        drawDelivery();
        drawBell();
        if (isOwner()) loadPeople().catch(function(error) { peopleList.textContent = error.message; });
    };
    document.addEventListener("admin:view", function(event) {
        if (event.detail !== "settings" || !adminToken) return;
        document.getElementById("inviteLink").hidden = true;
        load();
    });
    // The low-stock level is also used on Home and Stock.
    if (adminToken) getJson("/api/admin/settings").then(function(answer) { window.raysAdmin.setLowStock(answer.lowStock); }).catch(function() { /* the usual level stays */ });
}());

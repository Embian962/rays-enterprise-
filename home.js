// Home page: sliding banner, category tiles and product rows.
// Uses the catalogue, product cards and openCategory() from script.js.
(function setupHomePage() {
    const home = document.getElementById("customer-welcome");
    const bannerTrack = document.getElementById("home-banner-track");
    const tiles = document.getElementById("home-categories");
    const rows = document.getElementById("home-rows");
    if (!home || !bannerTrack || !tiles || !rows) return;

    const ROW_SIZE = 12;
    const RECENT_KEY = "rays-recently-viewed";
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const slideBehavior = function() { return reducedMotion.matches ? "instant" : "smooth"; };

    // Each photo fills its slide, with the words on top of it. "photo" is the first
    // part of the file name: banner-kitchen-wide.webp (words go on the left) and
    // banner-kitchen-phone.webp (words go at the bottom).
    const BANNER_SLIDES = [
        { title: "Cook something good", text: "Pots, pans, plates and everything around the stove.", button: "Shop kitchen", category: "kitchenware", tone: "green", photo: "banner-kitchen" },
        { title: "Sleep better", text: "Duvets, blankets, pillows and bedding sets.", button: "Shop bedding", category: "bedding-and-linens", tone: "green", photo: "banner-bedding" },
        { title: "Make it home", text: "Curtains that change the whole room.", button: "Shop curtains", category: "curtains", tone: "green", photo: "banner-curtains" }
    ];

    // Rows from top to bottom. A row with fewer than four products is left out.
    const ROWS = [
        { title: "On sale", sale: true },
        { title: "New arrivals", newest: true },
        { title: "Best sellers", best: true },
        { category: "kitchenware" },
        { category: "bedding-and-linens" },
        { category: "home-decor-and-wall-decor" },
        { category: "electronics" },
        { category: "flowers-and-gardening" }
    ];

    // ---------- Banner ----------

    bannerTrack.innerHTML = BANNER_SLIDES.map(function(slide, index) {
        return '<article class="banner-slide tone-' + slide.tone + (slide.photo ? " has-photo" : "") + '" aria-roledescription="slide" aria-label="' + (index + 1) + " of " + BANNER_SLIDES.length + '">' +
            (slide.photo
                ? '<picture><source media="(max-width: 599px)" srcset="' + slide.photo + '-phone.webp"><img class="banner-photo" src="' + slide.photo + '-wide.webp" alt="" decoding="async"' + (index ? ' loading="lazy"' : ' fetchpriority="high"') + "></picture>"
                : '<span class="banner-art">' + lineIcon(categoryGroup(slide.category).icon) + "</span>") +
            '<div class="banner-text"><h2>' + escapeProductHtml(slide.title) + "</h2><p>" + escapeProductHtml(slide.text) + "</p>" +
            '<button type="button" class="home-primary" data-open-category="' + slide.category + '">' + escapeProductHtml(slide.button) + "</button></div></article>";
    }).join("");

    const banner = document.getElementById("home-banner");
    const dots = document.getElementById("home-banner-dots");
    const pauseButton = document.getElementById("home-banner-pause");
    dots.innerHTML = BANNER_SLIDES.map(function(slide, index) {
        return '<button type="button" data-slide="' + index + '" aria-label="Show slide ' + (index + 1) + ": " + escapeProductHtml(slide.title) + '"></button>';
    }).join("");

    let playing = !reducedMotion.matches;
    let hovering = false;
    let onScreen = true;

    const currentSlide = function() { return Math.round(bannerTrack.scrollLeft / Math.max(1, bannerTrack.clientWidth)); };
    const showSlide = function(index) {
        const next = (index + BANNER_SLIDES.length) % BANNER_SLIDES.length;
        bannerTrack.scrollTo({ left: next * bannerTrack.clientWidth, behavior: slideBehavior() });
    };
    const markSlide = function() {
        const current = currentSlide();
        dots.querySelectorAll("button").forEach(function(dot, index) {
            if (index === current) dot.setAttribute("aria-current", "true"); else dot.removeAttribute("aria-current");
        });
    };
    const setPlaying = function(value) {
        playing = value;
        banner.classList.toggle("is-playing", playing);
        pauseButton.setAttribute("aria-label", playing ? "Pause the banner" : "Play the banner");
    };

    bannerTrack.addEventListener("scroll", markSlide, { passive: true });
    dots.addEventListener("click", function(event) {
        const dot = event.target.closest("[data-slide]");
        if (!dot) return;
        setPlaying(false);
        showSlide(Number(dot.dataset.slide));
    });
    pauseButton.addEventListener("click", function() { setPlaying(!playing); });
    // Touching the banner stops it for good: the customer is in charge now.
    bannerTrack.addEventListener("pointerdown", function() { setPlaying(false); });
    bannerTrack.addEventListener("focusin", function() { setPlaying(false); });
    banner.addEventListener("mouseenter", function() { hovering = true; });
    banner.addEventListener("mouseleave", function() { hovering = false; });
    if (window.IntersectionObserver) {
        new IntersectionObserver(function(entries) { onScreen = entries[0].isIntersecting; }, { threshold: 0.4 }).observe(banner);
    }
    window.setInterval(function() {
        if (playing && onScreen && !hovering && !document.hidden) showSlide(currentSlide() + 1);
    }, 6000);
    // Keep the same slide in view when the window or the menu changes size.
    if (window.ResizeObserver) {
        let width = 0;
        let slide = 0;
        bannerTrack.addEventListener("scroll", function() { if (bannerTrack.clientWidth === width) slide = currentSlide(); }, { passive: true });
        new ResizeObserver(function() {
            if (!bannerTrack.clientWidth || bannerTrack.clientWidth === width) return;
            width = bannerTrack.clientWidth;
            bannerTrack.scrollTo({ left: slide * width, behavior: "instant" });
        }).observe(bannerTrack);
    }
    setPlaying(playing);
    markSlide();

    // ---------- Products ----------

    const canBuy = function(product) { return Number(product.stock) > 0 && productPrice(product) > 0; };
    const photosFirst = function(list) {
        return list.slice().sort(function(a, b) { return (getProductImages(b).length > 0) - (getProductImages(a).length > 0); });
    };
    const newestFirst = function(list) {
        return list.slice().sort(function(a, b) { return new Date(b.created_at || 0) - new Date(a.created_at || 0); });
    };

    function renderTiles(products) {
        const groups = new Map();
        products.forEach(function(product) {
            const group = categoryGroup(product.category);
            if (!groups.has(group.slug)) groups.set(group.slug, { group: group, count: 0, photos: [] });
            const entry = groups.get(group.slug);
            entry.count++;
            const photo = getProductImages(product)[0];
            if (photo && entry.photos.length < 2) entry.photos.push(photoAt(product, photo, 400));
        });
        const entries = Array.from(groups.values()).sort(function(a, b) {
            return (a.group.slug === "other") - (b.group.slug === "other") || b.count - a.count;
        });
        entries.push({ group: { slug: "all", label: "All products", icon: "M5 12h14M13 6l6 6-6 6" }, photos: [] });

        tiles.replaceChildren.apply(tiles, entries.map(function(entry) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "category-tile";
            button.dataset.openCategory = entry.group.slug;
            const picture = document.createElement("span");
            picture.className = "category-tile-picture";
            picture.innerHTML = lineIcon(entry.group.icon);
            if (entry.photos.length) {
                // The icon shows until a photo loads, and stays if none does.
                const image = document.createElement("img");
                image.alt = "";
                image.loading = "lazy";
                image.decoding = "async";
                image.addEventListener("load", function() { image.classList.add("is-ready"); });
                image.addEventListener("error", function() {
                    const next = entry.photos.indexOf(image.getAttribute("src")) + 1;
                    if (entry.photos[next]) image.src = entry.photos[next]; else image.remove();
                });
                image.src = entry.photos[0];
                picture.appendChild(image);
            }
            const label = document.createElement("span");
            label.className = "category-tile-label";
            label.textContent = entry.group.label;
            button.append(picture, label);
            return button;
        }));
    }

    function createRow(title, products, seeAll) {
        const section = document.createElement("section");
        section.className = "home-row";
        section.setAttribute("aria-label", title);

        const heading = document.createElement("div");
        heading.className = "home-row-heading";
        const name = document.createElement("h3");
        name.className = "home-heading";
        name.textContent = title;
        heading.appendChild(name);

        const track = document.createElement("div");
        track.className = "home-row-track";
        products.forEach(function(product) { track.appendChild(createProductCard(product, { onePhoto: true })); });

        if (seeAll) {
            const link = document.createElement("button");
            link.type = "button";
            link.className = "home-see-all";
            link.textContent = "See all";
            link.addEventListener("click", seeAll);
            heading.appendChild(link);

            const last = document.createElement("button");
            last.type = "button";
            last.className = "home-row-end";
            last.innerHTML = lineIcon("M5 12h14M13 6l6 6-6 6");
            const text = document.createElement("span");
            text.textContent = "See all " + (title === "New arrivals" ? "new products" : title === "On sale" ? "sale prices" : title);
            last.appendChild(text);
            last.addEventListener("click", seeAll);
            track.appendChild(last);
        }

        // Arrows for people using a mouse; phones and tablets swipe.
        const frame = document.createElement("div");
        frame.className = "home-row-frame";
        // A second click while the row is still sliding continues from where it was heading.
        let target = null;
        const slideRow = function(direction) {
            const from = target === null ? track.scrollLeft : target;
            const end = track.scrollWidth - track.clientWidth;
            target = Math.max(0, Math.min(end, from + direction * track.clientWidth * 0.8));
            track.scrollTo({ left: target, behavior: slideBehavior() });
            clearTimeout(slideRow.timer);
            slideRow.timer = setTimeout(function() { target = null; }, 1200);
        };
        const arrows = [["Previous", -1, "M15 5l-7 7 7 7"], ["Next", 1, "M9 5l7 7-7 7"]].map(function(item) {
            const arrow = document.createElement("button");
            arrow.type = "button";
            arrow.className = "home-row-arrow " + (item[1] < 0 ? "is-previous" : "is-next");
            arrow.setAttribute("aria-label", item[0] + " products in " + title);
            arrow.innerHTML = lineIcon(item[2]);
            arrow.addEventListener("click", function() { slideRow(item[1]); });
            return arrow;
        });
        const updateArrows = function() {
            arrows[0].disabled = track.scrollLeft < 4;
            arrows[1].disabled = track.scrollLeft + track.clientWidth > track.scrollWidth - 4;
        };
        track.addEventListener("scroll", updateArrows, { passive: true });
        if (window.ResizeObserver) new ResizeObserver(updateArrows).observe(track);
        frame.append(arrows[0], track, arrows[1]);
        section.append(heading, frame);
        return section;
    }

    function openNewest() {
        const sort = document.getElementById("catalog-sort");
        if (sort) { sort.value = "newest"; sort.dispatchEvent(new Event("change")); }
        openCategory("all");
    }

    function recentlyViewed() {
        let ids = [];
        try { ids = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch (error) { /* unreadable list */ }
        return (Array.isArray(ids) ? ids : []).map(function(id) {
            return catalogProducts.find(function(product) { return String(product.id) === String(id); });
        }).filter(Boolean);
    }

    function renderRecentlyViewed() {
        document.getElementById("home-recent")?.remove();
        const products = recentlyViewed();
        if (!products.length) return;
        const row = createRow("Recently viewed", products, null);
        row.id = "home-recent";
        rows.appendChild(row);
    }

    // Which products sell most comes from the shop's own sales, best first.
    let bestSellers = [];
    fetch((window.RAYS_API_URL || "").replace(/\/$/, "") + "/api/best-sellers").then(function(response) { return response.ok ? response.json() : []; }).then(function(ids) {
        bestSellers = Array.isArray(ids) ? ids.map(String) : [];
        if (bestSellers.length && catalogProducts.length) renderRows(catalogProducts);
    }).catch(function() { /* the page is fine without this row */ });

    function renderRows(products) {
        rows.replaceChildren();
        const available = products.filter(canBuy);
        const used = new Set();
        ROWS.forEach(function(row) {
            const pool = row.sale
                ? available.filter(isOnSale).sort(function(a, b) { return productPrice(a) / a.price - productPrice(b) / b.price; })
                : row.best
                ? photosFirst(bestSellers.map(function(id) { return available.find(function(product) { return String(product.id) === id; }); }).filter(Boolean))
                : row.newest
                ? photosFirst(newestFirst(available).slice(0, 60))
                : photosFirst(available.filter(function(product) { return categoryGroup(product.category).slug === row.category; }));
            const chosen = pool.filter(function(product) { return !used.has(product.id); }).slice(0, ROW_SIZE);
            if (chosen.length < (row.sale ? 2 : 4)) return;
            chosen.forEach(function(product) { used.add(product.id); });
            rows.appendChild(createRow(
                row.title || categoryLabel(row.category),
                chosen,
                row.best ? null : row.newest ? openNewest : function() { openCategory(row.sale ? "on-sale" : row.category); }
            ));
        });
        renderRecentlyViewed();
    }

    function renderHome() {
        if (!catalogProducts.length) {
            tiles.replaceChildren();
            rows.innerHTML = '<p class="home-problem">Products can’t be loaded right now. Please check your connection and refresh the page.</p>';
            return;
        }
        renderTiles(catalogProducts);
        renderRows(catalogProducts);
    }

    home.addEventListener("click", function(event) {
        const button = event.target.closest("[data-open-category]");
        if (button) openCategory(button.dataset.openCategory);
    });
    document.addEventListener("catalog:ready", renderHome);
    document.addEventListener("product:viewed", function(event) {
        const id = String(event.detail);
        const ids = recentlyViewed().map(function(product) { return String(product.id); }).filter(function(item) { return item !== id; });
        try { localStorage.setItem(RECENT_KEY, JSON.stringify([id].concat(ids).slice(0, ROW_SIZE))); } catch (error) { /* storage blocked */ }
        renderRecentlyViewed();
    });
    if (catalogProducts.length) renderHome();
}());

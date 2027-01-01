(function () {
    'use strict';

    // ---- Settings -------------------------------------------------------
    // Look of the bookmark bar and drawer: 'cyber', 'ww-frequency', 'ww-echo',
    // 'ww-halo' or 'ww-resonance' (also change data-sb-style on <html> in index.html).
    var BAR_STYLE = 'cyber';
    // Logos in the drawer. The site name of each bookmark is sent to this service.
    // Set to '' for plain outline icons instead.
    var FAVICON_URL = 'https://icons.duckduckgo.com/ip3/{host}.ico';
    // ---------------------------------------------------------------------

    var root = document.documentElement;
    root.setAttribute('data-sb-style', BAR_STYLE);

    var nav = document.getElementById('link-container');

    var SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    var GLOBE = SVG_OPEN + '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/>' +
        '<path d="M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/></svg>';

    var PROTO = /^[a-z][a-z0-9+.-]*:\/\//i;

    function hostOf(url) {
        try {
            return new URL(PROTO.test(url) ? url : 'https://' + url).hostname.replace(/^www\./, '');
        } catch (e) { return ''; }
    }

    function prettyUrl(url) {
        return String(url).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '');
    }

    function faviconFor(url) {
        if (!FAVICON_URL) return '';
        var h = hostOf(url);
        // never send local or private addresses to a third party
        if (!h || h.indexOf('.') === -1 || /^\d+(\.\d+){3}$/.test(h) || /\.(local|internal|lan|localhost)$/.test(h)) return '';
        return FAVICON_URL.replace('{host}', encodeURIComponent(h));
    }

    // ---- Theme background colour (used for solid parts of the bars) -------
    function themeBg() {
        var els = [document.body, document.documentElement];
        for (var i = 0; i < els.length; i++) {
            var c = getComputedStyle(els[i]).backgroundColor;
            if (c && c !== 'transparent' && !/,\s*0\)$/.test(c)) return c;
        }
        return '#151515';
    }
    root.style.setProperty('--sb-bg', themeBg());

    // ---- Accent colours from the wallpaper ---------------------------------
    // Picks the wallpaper's dominant colours and exposes them as --sb-c1 / --sb-c2
    // (bar edges, logos) and --sb-hue (logo tint). Text colour is derived from them.
    var accentUrl = '';

    function bgUrl() {
        var els = [document.body, document.documentElement];
        var pseudos = [null, '::before', '::after'];
        var re = /url\(\s*["']?([^"')]+)["']?\s*\)/i;
        var m, i, k, v;
        for (i = 0; i < els.length; i++) {
            for (k = 0; k < pseudos.length; k++) {
                v = getComputedStyle(els[i], pseudos[k]).backgroundImage;
                if (v && (m = re.exec(v))) return new URL(m[1], document.baseURI).href;
            }
            v = getComputedStyle(els[i]).getPropertyValue('--bg-image');
            if (v && (m = re.exec(v))) return new URL(m[1], document.baseURI).href;
        }
        return '';
    }

    function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn, h = 0, s = 0;
        if (d) {
            s = d / (1 - Math.abs(2 * l - 1));
            if (mx === r) h = ((g - b) / d) % 6;
            else if (mx === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h *= 60;
            if (h < 0) h += 360;
        }
        return [h, s, l];
    }

    function pretty(h, s, l) {
        s = Math.max(s, 0.6);
        l = Math.min(Math.max(l, 0.58), 0.68);
        return 'hsl(' + Math.round(h) + ' ' + Math.round(s * 100) + '% ' + Math.round(l * 100) + '%)';
    }

    function dominantColors(img) {
        var S = 40;
        var cv = document.createElement('canvas');
        cv.width = cv.height = S;
        var ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, S, S);
        var d = ctx.getImageData(0, 0, S, S).data;   // throws if the image host blocks CORS
        var B = 12, w = [], R = [], G = [], Bl = [], i;
        for (i = 0; i < B; i++) { w[i] = 0; R[i] = 0; G[i] = 0; Bl[i] = 0; }
        for (i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 128) continue;
            var chroma = (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 255;
            if (chroma < 0.08) continue;
            var hsl = rgbToHsl(d[i], d[i + 1], d[i + 2]);
            var bi = Math.floor(hsl[0] / 30) % B;
            w[bi] += chroma; R[bi] += d[i] * chroma; G[bi] += d[i + 1] * chroma; Bl[bi] += d[i + 2] * chroma;
        }
        var top = 0;
        for (i = 1; i < B; i++) if (w[i] > w[top]) top = i;
        if (w[top] < 1) return null;                  // basically a grayscale image

        function bucketColor(b) { return rgbToHsl(R[b] / w[b], G[b] / w[b], Bl[b] / w[b]); }
        var c1 = bucketColor(top);
        var second = -1;
        for (i = 0; i < B; i++) {
            var dist = Math.min(Math.abs(i - top), B - Math.abs(i - top));
            if (dist >= 2 && w[i] >= 0.3 * w[top] && (second < 0 || w[i] > w[second])) second = i;
        }
        var c2 = second >= 0 ? bucketColor(second) : [(c1[0] + 50) % 360, c1[1], c1[2]];
        return { c1: pretty(c1[0], c1[1], c1[2]), c2: pretty(c2[0], c2[1], c2[2]) };
    }

    function applyAccent(col) {
        if (col) {
            root.style.setProperty('--sb-c1', col.c1);
            root.style.setProperty('--sb-c2', col.c2);
            var hm = /hsl\(\s*(\d+)/.exec(col.c1);
            if (hm) root.style.setProperty('--sb-hue', hm[1]);
        } else {
            root.style.removeProperty('--sb-c1');
            root.style.removeProperty('--sb-c2');
            root.style.removeProperty('--sb-hue');
        }
    }

    function updateAccent() {
        var url = bgUrl();
        if (!url) { accentUrl = ''; applyAccent(null); return; }
        if (url === accentUrl) return;
        accentUrl = url;

        try {
            var cached = JSON.parse(localStorage.getItem('sb-accent'));
            if (cached && cached.url === url) { applyAccent(cached); return; }
        } catch (err) { /* ignore */ }

        var img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = function () {
            if (url !== accentUrl) return;
            try {
                var col = dominantColors(img);
                applyAccent(col);
                if (col) {
                    try { localStorage.setItem('sb-accent', JSON.stringify({ url: url, c1: col.c1, c2: col.c2 })); }
                    catch (err) { /* ignore */ }
                }
            } catch (err) {
                console.warn('[dock] could not read the wallpaper colours (image host blocks CORS?)', err);
                applyAccent(null);
            }
        };
        img.onerror = function () {
            console.warn('[dock] wallpaper failed to load with CORS, using default colours:', url);
            applyAccent(null);
        };
        img.src = url;
    }

    updateAccent();
    window.addEventListener('load', function () { root.style.setProperty('--sb-bg', themeBg()); updateAccent(); });
    var accentTimer = 0;
    new MutationObserver(function () {
        clearTimeout(accentTimer);
        accentTimer = setTimeout(function () {
            root.style.setProperty('--sb-bg', themeBg());
            updateAccent();
        }, 120);
    }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] });

    // ---- Clock one-liner (top left) ----------------------------------------
    // Mirrors the page's own clock and date, so its settings still apply.
    var srcClock = document.getElementById('clock');
    var srcDate = document.getElementById('date');
    if (srcClock && srcDate) {
        var line = document.createElement('div');
        line.id = 'dock-clock';
        document.body.appendChild(line);

        var mirror = function () {
            var t = (srcClock.textContent || '').replace(/\s+/g, '');
            var d = (srcDate.textContent || '').replace(/\s+/g, ' ').trim();
            var parts = (t + ' // ' + d).split('//').map(function (s) { return s.trim(); }).filter(Boolean);
            line.textContent = '';
            parts.forEach(function (p, i) {
                if (i) {
                    var sep = document.createElement('span');
                    sep.className = 'sep';
                    sep.textContent = '//';
                    line.appendChild(sep);
                }
                line.appendChild(document.createTextNode(p));
            });
        };
        mirror();
        var mo = new MutationObserver(mirror);
        [srcClock, srcDate].forEach(function (el) {
            mo.observe(el, { childList: true, characterData: true, subtree: true });
        });
    }

    if (!nav) return;

    // ---- Tint the bookmark bar icons ---------------------------------------
    var LOGO_FILTER = 'grayscale(1) sepia(1) saturate(2.5) hue-rotate(calc(var(--sb-hue, 195) * 1deg - 45deg)) brightness(1.35) contrast(1.05)';
    var LOGO_TILE = 'color-mix(in srgb, var(--sb-a, var(--sb-c1, currentColor)) 22%, transparent)';

    function iconElOf(a) {
        var el = a.querySelector('img, svg, canvas');
        if (el) return el;
        var all = a.querySelectorAll('*');
        for (var i = 0; i < all.length; i++) {
            var bg = getComputedStyle(all[i]).backgroundImage;
            if (bg && bg !== 'none' && /url\(/i.test(bg)) return all[i];
        }
        return null;
    }

    function tintLinkIcons() {
        var links = nav.querySelectorAll('a');
        var found = 0;
        Array.prototype.forEach.call(links, function (a) {
            var el = iconElOf(a);
            if (!el) return;
            found++;
            if (el.dataset.sbTint) return;
            el.dataset.sbTint = '1';
            el.style.setProperty('filter', LOGO_FILTER, 'important');
            el.style.setProperty('background-color', LOGO_TILE, 'important');
            el.style.setProperty('border-radius', '4px');
        });
        if (links.length && !found && !window.__dockIconWarned) {
            window.__dockIconWarned = 1;
            console.info('[dock] could not find the icon element inside the bookmark bar links');
        }
    }
    tintLinkIcons();
    new MutationObserver(tintLinkIcons).observe(nav, { childList: true, subtree: true });
    window.addEventListener('load', function () { tintLinkIcons(); setTimeout(tintLinkIcons, 500); });

    // If an ancestor traps position:fixed (transform/filter), move the bar to <body>.
    var moved = false;
    function checkFixed() {
        if (moved) return;
        var nb = nav.getBoundingClientRect();
        if (!nb.height) return;
        if (Math.abs(nb.bottom - (window.innerHeight - 22)) > 6) {
            document.body.appendChild(nav);
            moved = true;
        }
    }
    window.addEventListener('load', function () { checkFixed(); setTimeout(checkFixed, 300); });

    // ---- "More bookmarks" drawer (diamond on the bar's top edge, opens upward)
    var cfg = window.MORE_CONFIG;
    if (!cfg || !Array.isArray(cfg.links) || !cfg.links.length) return;

    var CHEVRON = SVG_OPEN + '<path d="M6 15l6-6 6 6"/></svg>';
    var wrap = document.createElement('div');
    wrap.className = 'more-wrap';
    wrap.style.setProperty('--more-cols', String(Math.max(1, Math.min(8, parseInt(cfg.columns, 10) || 5))));
    wrap.innerHTML =
        '<button type="button" class="more-dm" aria-expanded="false" aria-controls="more-drawer" aria-label="More bookmarks">' + CHEVRON + '</button>' +
        '<span class="more-lbl" aria-hidden="true"></span>' +
        '<div class="more-drawer" id="more-drawer" role="region" aria-label="More bookmarks">' +
        '<div class="more-hd"><span>More bookmarks</span><em></em></div><div class="more-grid"></div></div>';
    var btn = wrap.querySelector('.more-dm');
    var grid = wrap.querySelector('.more-grid');
    var count = 0;

    cfg.links.forEach(function (l) {
        if (!l || typeof l.url !== 'string' || !/^https?:\/\//i.test(l.url)) return;
        count++;
        var a = document.createElement('a');
        a.className = 'more-chip';
        a.href = l.url;
        a.rel = 'noopener';
        a.title = prettyUrl(l.url);
        var k = document.createElement('span');
        k.className = 'k';
        k.innerHTML = GLOBE;   // constant markup
        var n = document.createElement('span');
        n.className = 'n';
        n.textContent = l.name || prettyUrl(l.url);
        a.appendChild(k);
        a.appendChild(n);
        var src = faviconFor(l.url);
        if (src) {
            var img = new Image();
            img.alt = '';
            img.referrerPolicy = 'no-referrer';
            img.onload = function () { k.textContent = ''; k.appendChild(img); k.classList.add('fav'); };
            img.src = src;
        }
        grid.appendChild(a);
    });
    if (!count) return;

    wrap.querySelector('.more-hd em').textContent = String(count);
    wrap.querySelector('.more-lbl').textContent = 'More \u00b7 ' + count;
    document.body.appendChild(wrap);
    root.setAttribute('data-more', '1');

    var open = false;

    // keep the drawer exactly on the bookmark bar's top edge, same width
    function sync() {
        var nb = nav.getBoundingClientRect();
        if (!nb.width || !nb.height) {
            wrap.hidden = true;
            if (open) setOpen(false);
            return;
        }
        wrap.hidden = false;
        wrap.style.width = nb.width + 'px';
        wrap.style.left = '0px';
        wrap.style.top = '0px';
        var o = wrap.getBoundingClientRect();
        wrap.style.left = (nb.left - o.left) + 'px';
        wrap.style.top = (nb.top - o.top) + 'px';
    }

    function setOpen(v) {
        open = v;
        wrap.classList.toggle('open', v);
        btn.setAttribute('aria-expanded', v ? 'true' : 'false');
        if (v) sync();
    }

    btn.addEventListener('click', function () { setOpen(!open); });
    document.addEventListener('mousedown', function (e) {
        if (open && !wrap.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && open) setOpen(false);
        else if (e.key === 'F4') { e.preventDefault(); setOpen(!open); }
    });

    sync();
    if (window.ResizeObserver) {
        var ro = new ResizeObserver(sync);
        ro.observe(nav);
        ro.observe(document.body);
    }
    window.addEventListener('resize', sync);
    window.addEventListener('load', function () { sync(); setTimeout(sync, 300); });
})();

(function () {
    'use strict';

    // ---- Settings -------------------------------------------------------
    var SEARCH_URL = 'https://www.google.com/search?q=';
    // Live search suggestions while typing. This sends what you type to
    // Google. Set to '' to turn it off (local suggestions still work).
    var SUGGEST_URL = 'https://suggestqueries.google.com/complete/search?client=firefox&q=';
    var MAX_LOCAL = 4;
    var MAX_REMOTE = 4;
    // What may appear in the dropdown besides history and the built-in site list:
    var SHOW_LINKBAR = false;    // the links on your bookmark bar
    var SHOW_BOOKMARKS = false;  // Firefox bookmarks (from the helper add-on)
    // Site logos in the dropdown. Rows for your bookmark-bar links reuse your page's own icons;
    // other rows ask this service for the site's icon (only the domain name is sent).
    // Set to '' to switch it off and keep only the outline icons.
    var FAVICON_URL = 'https://icons.duckduckgo.com/ip3/{host}.ico';
    var MAX_EXT = 3;     // rows from your real Firefox history/bookmarks (needs the helper add-on)
    var STORE_KEY = 'sb-history';
    // Sites suggested before you have any history of your own.
    var DEFAULT_SITES = [
        'youtube.com', 'github.com', 'reddit.com', 'wikipedia.org', 'google.com',
        'amazon.de', 'twitch.tv', 'netflix.com', 'spotify.com', 'stackoverflow.com',
        'chatgpt.com', 'claude.ai', 'x.com', 'instagram.com', 'ebay.de'
    ];
    // ---------------------------------------------------------------------

    var form = document.getElementById('search-form');
    var input = document.getElementById('search-input');
    var list = document.getElementById('search-suggest');
    if (!form || !input || !list) return;

    var PROTO = /^[a-z][a-z0-9+.-]*:\/\//i;
    var typed = '';      // what the user actually typed (without inline completion)
    var local = [];
    var remote = [];
    var ext = [];        // results from the helper add-on
    var extReq = 0;
    var extTimer = 0;
    var items = [];
    var active = -1;
    var timer = 0;
    var reqId = 0;

    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'both');
    input.setAttribute('aria-controls', 'search-suggest');
    input.setAttribute('aria-expanded', 'false');

    // ---- Style switcher (press F2 to cycle; your pick is remembered) ----
    // When you've decided, set DEFAULT_STYLE and delete this block.
    var STYLES = ['pill', 'underline', 'glass', 'float', 'terminal', 'glow',
        'neon', 'aurora', 'brutal', 'command', 'cyber',
        'ww-resonance', 'ww-frequency', 'ww-echo', 'ww-halo'];
    var DEFAULT_STYLE = 'cyber';
    var styleName = DEFAULT_STYLE;
    var basePlaceholder = input.placeholder;
    var flashTimer = 0;

    function applyStyle(name) {
        document.documentElement.setAttribute('data-sb-style', name);
        document.documentElement.style.setProperty('--sb-bg', themeBg());
        if (name === 'pill') form.removeAttribute('data-style');
        else form.setAttribute('data-style', name);
    }

    try {
        var savedStyle = localStorage.getItem('sb-style');
        if (STYLES.indexOf(savedStyle) !== -1) styleName = savedStyle;
    } catch (err) { /* ignore */ }
    applyStyle(styleName);
    console.info('[searchbar] v20 loaded, style:', styleName);

    document.addEventListener('keydown', function (ev) {
        if (ev.key !== 'F2') return;
        ev.preventDefault();
        styleName = STYLES[(STYLES.indexOf(styleName) + 1) % STYLES.length];
        applyStyle(styleName);
        try { localStorage.setItem('sb-style', styleName); } catch (err) { /* ignore */ }
        input.placeholder = 'style: ' + styleName;
        clearTimeout(flashTimer);
        flashTimer = setTimeout(function () { input.placeholder = basePlaceholder; }, 1500);
    });

    // ---- Accent colours from the background image -----------------------
    // Finds the page's background image, picks its dominant colours and
    // exposes them to the CSS as --sb-c1 / --sb-c2 (used by the cyber style).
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

        function bucketColor(b) {
            var h = rgbToHsl(R[b] / w[b], G[b] / w[b], Bl[b] / w[b]);
            return h;
        }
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
            document.documentElement.style.setProperty('--sb-c1', col.c1);
            document.documentElement.style.setProperty('--sb-c2', col.c2);
            var hm = /hsl\(\s*(\d+)/.exec(col.c1);
            if (hm) document.documentElement.style.setProperty('--sb-hue', hm[1]);
        } else {
            document.documentElement.style.removeProperty('--sb-c1');
            document.documentElement.style.removeProperty('--sb-c2');
            document.documentElement.style.removeProperty('--sb-hue');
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
                console.warn('[searchbar] could not read the background image colours (image host blocks CORS?)', err);
                applyAccent(null);
            }
        };
        img.onerror = function () {
            console.warn('[searchbar] background image failed to load with CORS, using default colours:', url);
            applyAccent(null);
        };
        img.src = url;
    }

    updateAccent();
    window.addEventListener('load', updateAccent);
    var accentTimer = 0;
    new MutationObserver(function () {
        clearTimeout(accentTimer);
        accentTimer = setTimeout(updateAccent, 120);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });

    // ---- Tint the bookmark bar icons ------------------------------------
    // Finds each link's icon (img, svg or a CSS background element) whatever
    // the page's markup looks like, and gives it the same theme tint as the
    // dropdown logos. Re-runs whenever the bar is rebuilt.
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
        var links = document.querySelectorAll('#link-container a');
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
        if (links.length && !found && !window.__sbIconWarned) {
            window.__sbIconWarned = 1;
            console.info('[searchbar] could not find the icon element inside the bookmark bar links');
        }
    }

    var linkBar = document.getElementById('link-container');
    if (linkBar) {
        tintLinkIcons();
        new MutationObserver(tintLinkIcons).observe(linkBar, { childList: true, subtree: true });
        window.addEventListener('load', function () {
            tintLinkIcons();
            setTimeout(tintLinkIcons, 500);
        });
    }

    // ---- Focus ----------------------------------------------------------
    function focusInput() {
        document.documentElement.style.setProperty('--sb-bg', themeBg());
        input.focus({ preventScroll: true });
    }

    focusInput();
    window.addEventListener('load', function () {
        focusInput();
        setTimeout(focusInput, 50);
        setTimeout(focusInput, 250);
    });
    window.addEventListener('pageshow', focusInput);
    window.addEventListener('focus', focusInput);
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) focusInput();
    });

    // Typing while focus is elsewhere on the page still goes into the bar.
    document.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
        var t = document.activeElement;
        var inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
        if (!inField) focusInput();
    });

    // ---- History (stored in this page's localStorage) -------------------
    function loadHistory() {
        try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; }
    }

    function saveHistory(h) {
        try {
            var keys = Object.keys(h);
            if (keys.length > 200) {
                keys.sort(function (a, b) { return h[b] - h[a]; });
                keys.slice(200).forEach(function (k) { delete h[k]; });
            }
            localStorage.setItem(STORE_KEY, JSON.stringify(h));
        } catch (e) { /* storage unavailable: autocomplete just won't learn */ }
    }

    function hostOf(url) {
        try {
            return new URL(PROTO.test(url) ? url : 'https://' + url).hostname.replace(/^www\./, '');
        } catch (e) { return ''; }
    }

    // host + path, without protocol, "www." or trailing slash (e.g. reddit.com/user/foo)
    function keyOf(url) {
        try {
            var u = new URL(PROTO.test(url) ? url : 'https://' + url);
            return u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '');
        } catch (e) { return ''; }
    }

    function remember(url) {
        var host = hostOf(url);
        if (!host) return;
        var key = keyOf(url);
        var h = loadHistory();
        h[host] = (h[host] || 0) + 1;
        if (key && key !== host) h[key] = (h[key] || 0) + 1;
        saveHistory(h);
    }

    // Clicking one of your saved links counts as a visit too.
    document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('#link-container a[href]');
        if (a) remember(a.href);
    });

    // ---- Local matching -------------------------------------------------
    function candidates() {
        var map = {};
        function add(key, name, url, score, saved, icon) {
            if (!key) return;
            var c = map[key] || (map[key] = { key: key, name: '', url: 'https://' + key, score: 0 });
            c.score += score;
            if (name && !c.name) c.name = name;
            if (url) c.url = url;
            if (saved) c.saved = true;
            if (icon && !c.icon) c.icon = icon;
        }
        DEFAULT_SITES.forEach(function (h) { add(h, '', '', 0); });
        var hist = loadHistory();
        Object.keys(hist).forEach(function (k) { add(k, '', '', hist[k]); });
        if (SHOW_LINKBAR) {
            document.querySelectorAll('#link-container a[href]').forEach(function (a) {
                add(keyOf(a.href), (a.textContent || '').trim(), a.href, 5, true, iconUrlOf(a));
            });
        }
        return Object.keys(map).map(function (k) { return map[k]; });
    }

    // The logo your page already shows for a bookmark-bar link (img, or a CSS background/mask).
    function iconUrlOf(a) {
        var im = a.querySelector('img');
        if (im && (im.currentSrc || im.src)) return im.currentSrc || im.src;
        var els = [a].concat(Array.prototype.slice.call(a.querySelectorAll('*')));
        for (var i = 0; i < els.length; i++) {
            var cs = getComputedStyle(els[i]);
            var v = cs.backgroundImage;
            if (!v || v === 'none') v = cs.maskImage || cs.webkitMaskImage || '';
            var m = /url\(\s*["']?([^"')]+)["']?\s*\)/i.exec(v);
            if (m) return new URL(m[1], document.baseURI).href;
        }
        return '';
    }

    function localMatches(q) {
        q = q.toLowerCase();
        if (!q || /\s/.test(q)) return [];
        var out = [];
        candidates().forEach(function (c) {
            var key = c.key.toLowerCase();
            var name = c.name.toLowerCase();
            var segs = key.split('/').slice(1);
            var rank = 0;
            if (key.indexOf(q) === 0) rank = 4;                                    // site or full address starts with it
            else if (name && name.indexOf(q) === 0) rank = 3;                      // link name starts with it
            else if (segs.some(function (s) { return s.indexOf(q) === 0; })) rank = 3; // a path part starts with it (profile names)
            else if (key.indexOf(q) !== -1) rank = 1;
            if (rank) { c.rank = rank; out.push(c); }
        });
        out.sort(function (a, b) {
            return (b.rank - a.rank) || (b.score - a.score) || (a.key.length - b.key.length);
        });
        return out;
    }

    // ---- Remote suggestions ---------------------------------------------
    function fetchRemote(q) {
        clearTimeout(timer);
        if (!SUGGEST_URL || !q.trim()) { remote = []; return; }
        timer = setTimeout(function () {
            var id = ++reqId;
            fetch(SUGGEST_URL + encodeURIComponent(q))
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (id !== reqId) return;
                    function textOf(x) {
                        if (typeof x === 'string') return x;
                        return (x && (x.q || x.phrase || x.query || x.text)) || '';
                    }
                    var arr = [];
                    if (Array.isArray(d)) arr = Array.isArray(d[1]) ? d[1] : d;
                    else if (d && Array.isArray(d.results)) arr = d.results;
                    var s = arr.map(function (x) { return textOf(x).replace(/[\ue000\ue001]/g, ''); });
                    remote = s.filter(Boolean).slice(0, MAX_REMOTE);
                    render();
                })
                .catch(function () { /* offline or blocked: ignore */ });
        }, 150);
    }

    // ---- Helper add-on bridge (real history + bookmarks) ----------------
    // Talks to the "Tricopage History Helper" Firefox add-on through the content
    // script it injects into this page. Without the add-on nothing happens.
    function fullKey(url) {
        return String(url).replace(/^https?:\/\/(www\.)?/i, '').replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
    }

    function prettyUrl(url) {
        return String(url).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '');
    }

    function fetchExt(q) {
        clearTimeout(extTimer);
        if (!q || q.trim().length < 2) { ext = []; return; }
        extTimer = setTimeout(function () {
            window.postMessage({ type: 'sb-ext-query', id: ++extReq, q: q.trim() }, location.origin);
        }, 120);
    }

    window.addEventListener('message', function (e) {
        if (e.source !== window || e.origin !== location.origin) return;
        var d = e.data;
        if (!d || d.type !== 'sb-ext-result' || d.id !== extReq || !Array.isArray(d.results)) return;
        ext = d.results.filter(function (r) {
            return r && typeof r.url === 'string' && /^https?:\/\//i.test(r.url) && (SHOW_BOOKMARKS || !r.bookmark);
        }).slice(0, 8).map(function (r) {
            return { url: r.url, title: typeof r.title === 'string' ? r.title : '', bookmark: !!r.bookmark };
        });
        render();
    });

    function faviconFor(url) {
        if (!FAVICON_URL) return '';
        var h = hostOf(url);
        // never send local or private addresses to a third party
        if (!h || h.indexOf('.') === -1 || /^\d+(\.\d+){3}$/.test(h) || /\.(local|internal|lan|localhost)$/.test(h)) return '';
        return FAVICON_URL.replace('{host}', encodeURIComponent(h));
    }

    // ---- Row icons (small outline icons, coloured from the theme) --------
    var SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    var ICONS = {
        bookmark: SVG_OPEN + '<path d="M18 7v14l-6-4-6 4V7a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4z"/></svg>',
        history: SVG_OPEN + '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
        globe: SVG_OPEN + '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/>' +
            '<path d="M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/></svg>',
        search: SVG_OPEN + '<circle cx="10" cy="10" r="7"/><path d="M21 21l-6-6"/></svg>'
    };

    // ---- Dropdown -------------------------------------------------------
    function themeBg() {
        var els = [document.body, document.documentElement];
        for (var i = 0; i < els.length; i++) {
            var c = getComputedStyle(els[i]).backgroundColor;
            if (c && c !== 'transparent' && !/,\s*0\)$/.test(c)) return c;
        }
        return '#151515';
    }

    function close() {
        list.hidden = true;
        active = -1;
        input.setAttribute('aria-expanded', 'false');
    }

    function setActive(i) {
        active = i;
        Array.prototype.forEach.call(list.children, function (li, idx) {
            li.classList.toggle('active', idx === i);
            li.setAttribute('aria-selected', idx === i ? 'true' : 'false');
        });
    }

    function render() {
        items = [];
        local.slice(0, MAX_LOCAL).forEach(function (c) {
            items.push({
                kind: 'site', icon: c.saved ? 'bookmark' : 'globe', fav: c.icon || faviconFor(c.url), label: c.key, url: c.url,
                sub: c.name && c.name.toLowerCase() !== c.key ? c.name : ''
            });
        });
        var seen = {};
        items.forEach(function (it) { seen[fullKey(it.url)] = 1; });
        var extShown = 0;
        ext.forEach(function (x) {
            var k = fullKey(x.url);
            if (extShown >= MAX_EXT || seen[k]) return;
            seen[k] = 1;
            extShown++;
            var label = prettyUrl(x.url);
            items.push({
                kind: 'site', icon: x.bookmark ? 'bookmark' : 'history', fav: faviconFor(x.url), label: label, url: x.url,
                sub: x.title && x.title.toLowerCase() !== label.toLowerCase() ? x.title : ''
            });
        });
        remote.forEach(function (s) {
            if (s.toLowerCase() !== typed.toLowerCase()) {
                items.push({ kind: 'search', icon: 'search', label: s, url: SEARCH_URL + encodeURIComponent(s), sub: '' });
            }
        });

        if (!items.length || !typed.trim() || document.activeElement !== input) { close(); return; }

        list.style.setProperty('--sb-bg', themeBg());
        list.innerHTML = '';
        items.forEach(function (it, idx) {
            var li = document.createElement('li');
            li.className = 'searchbar-item';
            li.setAttribute('role', 'option');
            var k = document.createElement('span');
            k.className = 'k';
            k.innerHTML = ICONS[it.icon] || ICONS.globe;   // constant markup defined above, never user text
            if (it.fav) {
                (function (kk, src) {
                    var img = new Image();
                    img.alt = '';
                    img.referrerPolicy = 'no-referrer';
                    img.onload = function () {
                        kk.textContent = '';
                        kk.appendChild(img);
                        kk.classList.add('fav');
                    };
                    img.onerror = function () { if (!window.__sbLogoWarned) { window.__sbLogoWarned = 1; console.info('[searchbar] logo could not load:', src); } };
                    img.src = src;
                })(k, it.fav);
            }
            var t = document.createElement('span');
            t.className = 't';
            t.textContent = it.label;
            li.appendChild(k);
            li.appendChild(t);
            if (it.sub) {
                var s = document.createElement('span');
                s.className = 's';
                s.textContent = it.sub;
                li.appendChild(s);
            }
            // mousedown (not click) so the input never loses focus
            li.addEventListener('mousedown', function (e) {
                e.preventDefault();
                choose(idx, false);
            });
            list.appendChild(li);
        });
        list.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        setActive(-1);
    }

    // ---- Navigation -----------------------------------------------------
    function looksLikeUrl(v) {
        if (/\s/.test(v)) return false;
        if (PROTO.test(v)) return true;
        if (/^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?(\/.*)?$/i.test(v)) return true;
        return /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([\/?#].*)?$/i.test(v);
    }

    function resolve(v) {
        if (looksLikeUrl(v)) return PROTO.test(v) ? v : 'https://' + v;
        return SEARCH_URL + encodeURIComponent(v);
    }

    function go(url, newTab) {
        if (looksLikeUrl(url)) remember(url);
        if (newTab) window.open(url, '_blank', 'noopener');
        else window.location.href = url;
    }

    function choose(idx, newTab) {
        var it = items[idx];
        if (it) go(it.url, newTab);
    }

    function submit(newTab) {
        var v = input.value.trim();
        if (!v) return;
        if (active >= 0 && items[active]) choose(active, newTab);
        else go(resolve(v), newTab);
    }

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        submit(false);
    });

    // ---- Typing: inline completion + suggestions ------------------------
    input.addEventListener('input', function (e) {
        typed = input.value;
        var q = typed;
        local = localMatches(q);

        var isTyping = e.inputType && e.inputType.indexOf('insert') === 0 && !e.isComposing;
        var atEnd = input.selectionStart === q.length && input.selectionEnd === q.length;
        if (isTyping && atEnd && !/\s/.test(q)) {
            var lq = q.toLowerCase();
            var best = null;
            for (var n = 0; n < local.length; n++) {
                var ck = local[n].key.toLowerCase();
                if (ck.indexOf(lq) === 0 && ck.length > lq.length && (lq.indexOf('/') !== -1 || ck.indexOf('/') === -1)) {
                    best = local[n];
                    break;
                }
            }
            if (best) {
                input.value = q + best.key.slice(q.length);
                input.setSelectionRange(q.length, best.key.length);
            }
        }

        if (!q.trim()) remote = [];
        fetchRemote(q);
        fetchExt(q);
        render();
    });

    input.addEventListener('keydown', function (e) {
        var open = !list.hidden && items.length;
        if (e.key === 'ArrowDown' && open) {
            e.preventDefault();
            setActive(active + 1 >= items.length ? -1 : active + 1);
        } else if (e.key === 'ArrowUp' && open) {
            e.preventDefault();
            setActive(active - 1 < -1 ? items.length - 1 : active - 1);
        } else if (e.key === 'Tab' && input.selectionStart !== input.selectionEnd && input.selectionEnd === input.value.length) {
            // accept the inline completion instead of moving focus
            e.preventDefault();
            input.setSelectionRange(input.value.length, input.value.length);
            typed = input.value;
            local = localMatches(typed);
            render();
        } else if (e.key === 'Enter' && (e.ctrlKey || e.altKey)) {
            e.preventDefault();
            submit(true);
        } else if (e.key === 'Escape') {
            input.value = '';
            typed = '';
            remote = [];
            ext = [];
            close();
        }
    });

    input.addEventListener('blur', close);
    input.addEventListener('focus', function () { if (input.value) render(); });

    // ---- "More bookmarks" drawer ------------------------------------------
    // A diamond button centred on the bottom edge of the bookmark bar opens a
    // drawer exactly as wide as the bar. The list lives in more-links.js.
    (function () {
        var cfg = window.MORE_CONFIG;
        var nav = document.getElementById('link-container');
        if (!cfg || !Array.isArray(cfg.links) || !cfg.links.length || !nav) return;

        var CHEVRON = SVG_OPEN + '<path d="M6 9l6 6 6-6"/></svg>';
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
            k.innerHTML = ICONS.globe;   // constant markup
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
            a.addEventListener('click', function () { remember(l.url); });
            grid.appendChild(a);
        });
        if (!count) return;

        wrap.querySelector('.more-hd em').textContent = String(count);
        wrap.querySelector('.more-lbl').textContent = 'More \u00b7 ' + count;
        document.body.appendChild(wrap);
        document.documentElement.setAttribute('data-more', '1');

        var open = false;

        // keep the drawer exactly under the bookmark bar, same width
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
            wrap.style.top = (nb.bottom - o.top) + 'px';
        }

        function setOpen(v) {
            open = v;
            wrap.classList.toggle('open', v);
            btn.setAttribute('aria-expanded', v ? 'true' : 'false');
            if (v) sync();
        }

        btn.addEventListener('click', function () { setOpen(!open); });
        document.addEventListener('mousedown', function (e) {
            if (!open || wrap.contains(e.target)) return;
            setOpen(false);
            if (!e.target.closest || !e.target.closest('a, button, input, textarea, select')) focusInput();
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && open) { setOpen(false); focusInput(); }
            else if (e.key === 'F4') { e.preventDefault(); setOpen(!open); }
        });
        input.addEventListener('focus', function () { if (open) setOpen(false); });

        sync();
        if (window.ResizeObserver) {
            var ro = new ResizeObserver(sync);
            ro.observe(nav);
            ro.observe(document.body);
        }
        window.addEventListener('resize', sync);
        window.addEventListener('scroll', sync, { passive: true });
        window.addEventListener('load', function () { sync(); setTimeout(sync, 300); });
    })();
})();

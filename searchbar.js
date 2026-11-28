(function () {
    'use strict';

    // ---- Settings -------------------------------------------------------
    var SEARCH_URL = 'https://search.brave.com/search?q=';
    // Live search suggestions while typing. This sends what you type to
    // Brave Search. Set to '' to turn it off (local suggestions still work).
    var SUGGEST_URL = 'https://search.brave.com/api/suggest?q=';
    var MAX_LOCAL = 4;
    var MAX_REMOTE = 4;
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
        'neon', 'aurora', 'brutal', 'command', 'cyber'];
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
    console.info('[searchbar] v5 loaded, style:', styleName);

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
        } else {
            document.documentElement.style.removeProperty('--sb-c1');
            document.documentElement.style.removeProperty('--sb-c2');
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

    function remember(url) {
        var host = hostOf(url);
        if (!host) return;
        var h = loadHistory();
        h[host] = (h[host] || 0) + 1;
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
        function add(host, name, url, score) {
            if (!host) return;
            var c = map[host] || (map[host] = { host: host, name: '', url: 'https://' + host, score: 0 });
            c.score += score;
            if (name && !c.name) c.name = name;
            if (url) c.url = url;
        }
        DEFAULT_SITES.forEach(function (h) { add(h, '', '', 0); });
        var hist = loadHistory();
        Object.keys(hist).forEach(function (h) { add(h, '', '', hist[h]); });
        document.querySelectorAll('#link-container a[href]').forEach(function (a) {
            add(hostOf(a.href), (a.textContent || '').trim(), a.href, 5);
        });
        return Object.keys(map).map(function (k) { return map[k]; });
    }

    function localMatches(q) {
        q = q.toLowerCase();
        if (!q || /\s/.test(q) || q.indexOf('/') !== -1) return [];
        var out = [];
        candidates().forEach(function (c) {
            var host = c.host.toLowerCase();
            var name = c.name.toLowerCase();
            var rank = 0;
            if (host.indexOf(q) === 0) rank = 4;
            else if (name && name.indexOf(q) === 0) rank = 3;
            else if (host.indexOf(q) !== -1) rank = 1;
            if (rank) { c.rank = rank; out.push(c); }
        });
        out.sort(function (a, b) {
            return (b.rank - a.rank) || (b.score - a.score) || (a.host.length - b.host.length);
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
                kind: 'site', label: c.host, url: c.url,
                sub: c.name && c.name.toLowerCase() !== c.host ? c.name : ''
            });
        });
        remote.forEach(function (s) {
            if (s.toLowerCase() !== typed.toLowerCase()) {
                items.push({ kind: 'search', label: s, url: SEARCH_URL + encodeURIComponent(s), sub: '' });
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
            k.textContent = it.kind === 'site' ? '\u2197' : '\u2315';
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
        if (isTyping && atEnd && q.indexOf('/') === -1 && !/\s/.test(q)) {
            var best = local[0];
            if (best && best.host.toLowerCase().indexOf(q.toLowerCase()) === 0 && best.host.length > q.length) {
                input.value = q + best.host.slice(q.length);
                input.setSelectionRange(q.length, best.host.length);
            }
        }

        if (!q.trim()) remote = [];
        fetchRemote(q);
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
            close();
        }
    });

    input.addEventListener('blur', close);
    input.addEventListener('focus', function () { if (input.value) render(); });
})();

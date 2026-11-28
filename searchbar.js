(function () {
    'use strict';

    // ---- Settings -------------------------------------------------------
    var SEARCH_URL = 'https://duckduckgo.com/?q=';
    // Live search suggestions while typing. This sends what you type to
    // DuckDuckGo. Set to '' to turn it off (local suggestions still work).
    var SUGGEST_URL = 'https://duckduckgo.com/ac/?type=list&q=';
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

    // ---- Focus ----------------------------------------------------------
    function focusInput() {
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
                    var s = [];
                    if (Array.isArray(d) && d.length && typeof d[0] === 'object' && !Array.isArray(d[0])) {
                        s = d.map(function (x) { return x.phrase; });
                    } else if (Array.isArray(d) && Array.isArray(d[1])) {
                        s = d[1];
                    }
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

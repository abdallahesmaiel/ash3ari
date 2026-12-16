p = 'app.js'
s = open(p, encoding='utf-8').read()

# ---- 1) robust duration reading ----
old = """        const url = URL.createObjectURL(f);
        // أداة القص تظهر فوراً، والفريمات والمقابض تتملي لما نعرف مدة الفيديو
        if (vidEl) { vidEl.src = url; vidEl.load(); }
        if (imgEl) imgEl.removeAttribute('src');
        if (prev) { prev.classList.add('has-video'); prev.classList.remove('has-img'); }
        app.statusTrimLoading('جاري قراءة الفيديو...');
        const probe = document.createElement('video');"""
assert s.count(old) == 1
new = """        const url = URL.createObjectURL(f);
        // أداة القص تظهر فوراً، والفريمات والمقابض تتملي لما نعرف مدة الفيديو
        if (vidEl) { vidEl.src = url; vidEl.load(); }
        if (imgEl) imgEl.removeAttribute('src');
        if (prev) { prev.classList.add('has-video'); prev.classList.remove('has-img'); }
        app.statusTrimLoading('جاري قراءة مدة الفيديو...');
        app.statusReadVideo(url).then((dur) => {
            if (!dur || !isFinite(dur) || dur <= 0) { app.statusPrepareOnServer(f); return; }
            app._stMedia = { kind: 'video', dataUrl: url, duration: Math.round(dur * 10) / 10 };
            app.statusOpenTrimmer(app._stMedia);
        }).catch(() => { app.statusPrepareOnServer(f); });
        return;
    },
    // قراءة مدة الفيديو: بنجرب أكتر من مصدر وبنسيب وقت كافي، لأن الملفات الطويلة
    // من الموبايل بترجع مدة ناقصة أو غير معروفة في أول لحظة، وده اللي كان بيخلي
    // المقطع دقيقتين يطلع 6 ثواني. بناخد أكبر مدة بنلاقيها، مش أول واحدة.
    statusReadVideo(url) {
        return new Promise((resolve) => {
            const v = document.createElement('video');
            v.preload = 'auto';
            v.muted = true;
            v.playsInline = true;
            v.setAttribute('playsinline', '');
            v.setAttribute('webkit-playsinline', '');
            v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
            document.body.appendChild(v);
            let best = 0, done = false, timer = null;
            const cleanup = () => {
                clearTimeout(timer);
                try { v.pause(); } catch (e) {}
                try { v.removeAttribute('src'); v.load(); } catch (e) {}
                try { v.remove(); } catch (e) {}
            };
            const consider = () => {
                const d = Number(v.duration);
                if (isFinite(d) && d > best) best = d;
                try {
                    if (v.seekable && v.seekable.length) {
                        const end = Number(v.seekable.end(v.seekable.length - 1));
                        if (isFinite(end) && end > best) best = end;
                    }
                } catch (e) {}
            };
            const finish = (val) => {
                if (done) return;
                done = true;
                cleanup();
                resolve(Number(val) || 0);
            };
            const attempt = () => {
                consider();
                if (best > 0.5) { finish(best); return; }
                try { v.currentTime = 1e9; } catch (e) {}
            };
            v.onloadedmetadata = attempt;
            v.onloadeddata = attempt;
            v.ondurationchange = () => { consider(); if (best > 0.5) finish(best); };
            v.onseeked = () => { consider(); if (best > 0.5) finish(best); };
            v.onerror = () => finish(best);
            timer = setTimeout(() => finish(best), 12000);
            v.src = url;
            try { v.load(); } catch (e) {}
        });
    },
    _unusedProbe() {
        const probe = document.createElement('video');"""
s = s.replace(old, new, 1)

# ---- 2) the old probe body is dead code now: strip it out cleanly ----
start = s.index("    _unusedProbe() {")
end = s.index("    async publishStatus() {")
s = s[:start] + s[end:]

# ---- 3) filmstrip: fewer frames, longer per-frame wait, never blocks the handles ----
old3 = """        strip.innerHTML = '';
        app.statusTrimScroll();
        const frames = 8;"""
assert s.count(old3) == 1
s = s.replace(old3, """        strip.innerHTML = '';
        app.statusTrimScroll();
        const frames = 6;""", 1)

old4 = """                    v.onseeked = res;
                    try { v.currentTime = Math.min(target, Math.max(0, media.duration - 0.08)); } catch (e) {}
                    setTimeout(res, 700);"""
assert s.count(old4) == 1
s = s.replace(old4, """                    v.onseeked = res;
                    try { v.currentTime = Math.min(target, Math.max(0, media.duration - 0.08)); } catch (e) {}
                    setTimeout(res, 1200);""", 1)

# ---- 4) server fallback: give a long clip real time to report its length ----
old5 = """    videoDurationFromUrl(url) {
        return new Promise((resolve) => {
            const v = document.createElement('video');
            v.preload = 'metadata';
            v.muted = true;
            v.playsInline = true;
            let done = false;
            const fin = (val) => { if (done) return; done = true; resolve(val); };
            v.onloadedmetadata = () => fin(isFinite(v.duration) && v.duration > 0 ? v.duration : 0);
            v.ondurationchange = () => { if (isFinite(v.duration) && v.duration > 0) fin(v.duration); };
            v.onerror = () => fin(0);
            setTimeout(() => fin(0), 9000);
            v.src = url;
        });
    },"""
assert s.count(old5) == 1
new5 = """    videoDurationFromUrl(url) {
        return new Promise((resolve) => {
            const v = document.createElement('video');
            v.preload = 'auto';
            v.muted = true;
            v.playsInline = true;
            let done = false, best = 0;
            const fin = (val) => { if (done) return; done = true; resolve(Number(val) || 0); };
            const consider = () => {
                const d = Number(v.duration);
                if (isFinite(d) && d > best) best = d;
                if (best > 0.5) fin(best);
            };
            v.onloadedmetadata = consider;
            v.onloadeddata = consider;
            v.ondurationchange = consider;
            v.onseeked = consider;
            v.onerror = () => fin(best);
            try { v.currentTime = 1e9; } catch (e) {}
            // الملفات الطويلة على السيرفر بتاخد وقت أطول في قراءة المدة
            setTimeout(() => fin(best), 20000);
            v.src = url;
        });
    },"""
s = s.replace(old5, new5, 1)

open(p, 'w', encoding='utf-8').write(s)

# ---- 5) CSS: the selection shadow must stay inside the filmstrip ----
p2 = 'index.html'
h = open(p2, encoding='utf-8').read()
o = ".st-trim-track { position: relative; height: 54px; margin-top: -54px; touch-action: none; }"
assert h.count(o) == 1
h = h.replace(o, ".st-trim-track { position: relative; height: 54px; margin-top: -54px; touch-action: none; overflow: hidden; border-radius: 10px; }", 1)
open(p2, 'w', encoding='utf-8').write(h)
print('duration reading + filmstrip + dimming fixed')

p = 'app.js'
s = open(p, encoding='utf-8').read()

# 1) cut from the visible editor video when it is showing the same clip
old = """            const v = document.createElement('video');
            let srcUrl = media.dataUrl;
            let ownUrl = false;
            if (/^https?:/i.test(srcUrl)) v.crossOrigin = 'anonymous';
            if (media.blob && media.blob.size) {
                try { srcUrl = URL.createObjectURL(media.blob); ownUrl = true; } catch (e) { srcUrl = media.dataUrl; }
            }
            v.src = srcUrl;
            v.playsInline = true;
            v.setAttribute('playsinline', '');
            v.setAttribute('webkit-playsinline', '');
            v.preload = 'auto';
            v.muted = true;
            v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
            document.body.appendChild(v);"""
assert s.count(old) == 1
new = """            // بنسجّل من فيديو المحرر الظاهر نفسه لو بيشغّل نفس المقطع، لأن عنصر مخفي
            // على أندرويد ممكن مايفكّش الفريمات خالص (videoWidth = 0) والتسجيل يفشل.
            const ved = document.getElementById('vedVideo');
            const visibleSrc = ved ? String(ved.currentSrc || ved.src || '') : '';
            const useVisible = !!(ved && visibleSrc && media.dataUrl && visibleSrc.indexOf(media.dataUrl) === 0);
            let srcUrl = media.dataUrl;
            let ownUrl = false;
            const v = useVisible ? ved : document.createElement('video');
            if (!useVisible) {
                if (/^https?:/i.test(srcUrl)) v.crossOrigin = 'anonymous';
                if (media.blob && media.blob.size) {
                    try { srcUrl = URL.createObjectURL(media.blob); ownUrl = true; } catch (e) { srcUrl = media.dataUrl; }
                }
                v.src = srcUrl;
                v.playsInline = true;
                v.setAttribute('playsinline', '');
                v.setAttribute('webkit-playsinline', '');
                v.preload = 'auto';
                v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
                document.body.appendChild(v);
            }
            v.muted = true;
            try { v.pause(); } catch (e) {}"""
s = s.replace(old, new, 1)

old = """                try { v.removeAttribute('src'); v.load(); } catch (e) {}
                try { v.remove(); } catch (e) {}
                if (ownUrl) { try { URL.revokeObjectURL(srcUrl); } catch (e) {} }"""
assert s.count(old) == 1
new = """                if (!useVisible) {
                    try { v.removeAttribute('src'); v.load(); } catch (e) {}
                    try { v.remove(); } catch (e) {}
                }
                if (ownUrl) { try { URL.revokeObjectURL(srcUrl); } catch (e) {} }"""
s = s.replace(old, new, 1)

# 2) never show a cut failure: when the cut cannot run, go straight to the whole-file route
old = """                    let seg = null;
                    app.statusDiag('', '', '');
                    if (app.statusCanCutLocally()) {
                        try {
                            seg = await app.statusCutLocally(media, tr.start, tr.end, (p) => {
                                app.statusSetProgress(3 + Math.round(p * 0.5), 'جاري قص المقطع... ' + p + '%');
                            });
                        } catch (e) {
                            seg = null;
                            const why = String((e && e.message) || e || '').slice(0, 90);
                            app.statusDiag('القص', why || 'cut', 'التسجيل فشل على الجهاز');
                        }
                    } else {
                        app.statusDiag('القص', 'nocut', 'المتصفح مش بيدعم قص الفيديو');
                    }"""
assert s.count(old) == 1
new = """                    let seg = null;
                    app.statusDiag('', '', '');
                    // لو الجهاز مش بيدعم التسجيل من الأصل، مش بنحاول ومش بنعرض فشل قص
                    if (app.statusCanCutLocally()) {
                        try {
                            seg = await app.statusCutLocally(media, tr.start, tr.end, (p) => {
                                app.statusSetProgress(3 + Math.round(p * 0.5), 'جاري قص المقطع... ' + p + '%');
                            });
                        } catch (e) { seg = null; }
                    }"""
s = s.replace(old, new, 1)

old = """                    } else if (!seg) {
                        app.statusDiag(app._stDiag && app._stDiag.stage ? app._stDiag.stage : 'القص', (app._stDiag || {}).code, (app._stDiag || {}).msg);
                    }"""
assert s.count(old) == 1
s = s.replace(old, "", 1)

open(p, 'w', encoding='utf-8').write(s)
print('visible-element cut + no cut failure surfaced')


firebase.initializeApp({
    apiKey: "AIzaSyCKbEAIcSnw70CqUflBVFuv7KUq1VMjgTA",
    authDomain: "pump-station-system.firebaseapp.com",
    databaseURL: "https://pump-station-system-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "pump-station-system",
    storageBucket: "pump-station-system.firebasestorage.app",
    messagingSenderId: "734880960614",
    appId: "1:734880960614:web:ef432e1bdce58aac181da7"
});
const auth = firebase.auth();
const db = firebase.database();

// فرق ساعة السيرفر عن ساعة الجهاز. بنكتب الأوقات كأرقام مصحّحة بالفرق ده،
// مش {".sv":"timestamp"}، عشان أي حد يقرا الرسالة قبل ما تتأكد الكتابة (كاش محلي
// أو كتابة معلّقة) يلاقي رقم ويتعامل معاه صح. لو الفرق لسه مجاش، الرقم بيبقى
// ساعة الجهاز وبيتصحح أول ما السيرفر يرد.
let SRV_OFFSET = 0;
try {
    db.ref('.info/serverTimeOffset').on('value', (s) => { SRV_OFFSET = Number(s.val()) || 0; });
} catch (e) {}

const ADMIN_EMAIL = "abdallahalsbrawy1111@gmail.com";
const PUSH_PUBLIC_KEY = "BLR3sjPyZXsq912qrILhyegtYbYcqDZi0PQpFuAvbCWtjujZGAQazXwFRFqDTF-MdIolwD--fKAJZAszAfw7Q0g";

const app = {
    currentUser: null,
    allPosts: [],
    allNotifs: [],
    adminRequests: [],
    adminFilter: 'all',
    searchMode: 'type',
    uploadedPostImageBase64: '',
    hasShownWelcome: false,

    init() {
        // لو الرابط جاي من مشاركة (?post=<id>) نفتح الرئيسية ونودّيه على القصيدة نفسها
        const deepMatch = (location.search || '').match(/[?&]post=([^&]+)/);
        app._deepLinkPost = deepMatch ? decodeURIComponent(deepMatch[1]) : '';
        const chatMatch = (location.search || '').match(/[?&]chat=([^&]+)/);
        const msgMatch = (location.search || '').match(/[?&]msg=([^&]+)/);
        if (chatMatch) {
            app._deepLinkChat = { cid: decodeURIComponent(chatMatch[1]), mid: msgMatch ? decodeURIComponent(msgMatch[1]) : '' };
            try { history.replaceState(history.state, '', location.pathname + '#home'); } catch (e) {}
        }
        const poetMatch = (location.search || '').match(/[?&]poet=([^&]+)/);
        if (poetMatch) app._poetUid = decodeURIComponent(poetMatch[1]);

        // الجلسة بتفضل محفوظة على الجهاز: Firebase بيخزّنها في المتصفح ويفتح الموقع
        // على الفيد زي فيسبوك. الاختيار هنا قبل أي تسجيل دخول، عشان الجلسة المحفوظة
        // تترجع من التخزين الدائم مش من جلسة التاب.
        app._persistReady = (function () {
            try { return auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {}); }
            catch (e) { return Promise.resolve(); }
        })();
        // شاشة تحميل قصيرة لحد ما نعرف فيه جلسة محفوظة ولا لأ، عشان شاشة الدخول
        // ما تظهرش لحظة وتختفي
        // لو شاشة الدخول ظهرت خلاص من الـ HTML، مش محتاجين شاشة التحميل ولا المؤقت الاحتياطي
        const earlyLogin = document.documentElement.getAttribute('data-early-login') === '1';
        if (!earlyLogin) {
            app.bootSplash(true);
            setTimeout(() => {
                if (!app.currentUser) {
                    app.bootSplash(false);
                    const lp = document.getElementById('page-login');
                    if (lp) lp.classList.add('active');
                }
            }, 2500);
        }
        // تحديث التوكن في الخلفية من غير ما نلمس الجلسة: الشبكة لما تقطع مش معناها خروج
        const quietRefresh = () => { try { if (auth.currentUser) auth.currentUser.getIdToken().catch(() => {}); } catch (e) {} };
        setInterval(quietRefresh, 20 * 60 * 1000);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') quietRefresh(); });
        window.addEventListener('online', quietRefresh);

        // مكان الوقوف في الفيد بيتحفظ، عشان الريفريش ما يرجّعوش لأول الصفحة
        let homeYSave = 0;
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && app.currentUser) { try { app.ensurePushFresh(); } catch (e) {} }
            if (document.visibilityState === 'visible' && app.currentUser) { try { app.checkForUpdate(); } catch (e) {} }
        });
        window.addEventListener('scroll', () => {
            if (app._currentPage !== 'home') return;
            const now = Date.now();
            if (now - homeYSave < 400) return;
            homeYSave = now;
            try { sessionStorage.setItem('ash3ari_home_y', String(Math.round(window.scrollY || 0))); } catch (e) {}
        }, { passive: true });

        // منع قائمة النسخ/البحث/التحديد بتاعة المتصفح في كل الموقع — صناديق الكتابة بس هي المستثناة
        document.addEventListener('contextmenu', (e) => {
            const t = e.target;
            if (t && t.closest && t.closest('input, textarea, [contenteditable="true"]')) return;
            e.preventDefault();
        });
        document.addEventListener('selectstart', (e) => {
            const t = e.target;
            if (t && t.closest && t.closest('input, textarea, [contenteditable="true"]')) return;
            e.preventDefault();
        });
        document.addEventListener('dragstart', (e) => {
            const t = e.target;
            if (t && t.closest && t.closest('input, textarea, [contenteditable="true"]')) return;
            e.preventDefault();
        });
        // قائمة الإشارة اللي بتفتح مع @
        document.addEventListener('input', app.onCommentInput);
        document.addEventListener('keydown', app.onCommentKeydown);
        window.addEventListener('scroll', () => { if (app._mentionCtx) app.showMentionMenu(); }, true);
        window.addEventListener('resize', () => { if (app._mentionCtx) app.showMentionMenu(); });
        // لو الكيبورد فتح أو الصفحة اتحركت، القائمة تفضل فوق الخانة
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', () => { if (app._mentionCtx) app.showMentionMenu(); });
            window.visualViewport.addEventListener('scroll', () => { if (app._mentionCtx) app.showMentionMenu(); });
        }

        // زر الرجوع في الموبايل يرجع للصفحة السابقة داخل التطبيق
        window.addEventListener('popstate', (e) => {
            if (!app.currentUser) return;
            // علامة «الرجوع ده بتاعنا» لازم تكون لسه طازة. لو قعدت شغالة، بناكل ضغطة رجوع
            // حقيقية واللي بعدها بيطلع من الموقع
            if (app._ovSkip && Date.now() - (app._ovSkipAt || 0) < 800) { app._ovSkip = false; return; }
            app._ovSkip = false;
            // نفس الترتيب في كل مرة، وأي طبقة اتقفلت بنرجّع حالة للتاريخ
            // عشان الضغطة اللي بعدها تلاقي طبقة تانية تقفلها
            const closedKind = app.handleBack();
            if (closedKind) {
                // الطبقات اللي بتحجز سجل تاريخ (ovPush) أو اللي بتتنقل لصفحة بتحجز سجل بنفسها،
                // فمش بنزوّد سجل جديد — غير كده زرار الرجوع كان بيلف في مكانه ومش بيخرج من الصفحة
                if (closedKind === 'sel' || closedKind === 'sheet' || closedKind === 'page') {
                    try { history.pushState({ page: app._currentPage }, '', '#' + app._currentPage); } catch (err) {}
                }
                return;
            }
            const stack = app._ovStack || [];
            if (stack.length) {
                const id = stack.pop();
                app._ovFromHistory = true;
                try { app.closeOverlayById(id); } catch (err) {}
                app._ovFromHistory = false;
                return;
            }
            const st = e.state || {};
            // 1) الرجوع يلغي الرد الجاري الأول
            const replying = Object.keys(app._replyTargets || {});
            if (replying.length && !st.reply) {
                replying.forEach(k => {
                    const cut = k.indexOf(':');
                    const scope = k.slice(0, cut), postId = k.slice(cut + 1);
                    app.cancelReply(postId, scope, true, true);
                });
                return;
            }
            // 2) وبعدها يقفل التعليقات المفتوحة
            const openSects = Array.from(document.querySelectorAll('.comments-section.open'));
            if (openSects.length && !st.comments) {
                openSects.forEach(el => el.classList.remove('open'));
                return;
            }
            if (st.comments && st.comments.postId) {
                const sect = document.getElementById('comments-' + st.comments.scope + '-' + st.comments.postId);
                if (sect && !sect.classList.contains('open')) { sect.classList.add('open'); app.loadComments(st.comments.postId, st.comments.scope); }
                return;
            }
            const page = (e.state && e.state.page) || (location.hash || '').replace('#', '') || 'home';
            // لو السجل خلص وإحنا جوه محادثة: الرجوع ينزل لقايمة الرسايل بدل ما يقفل الموقع
            if (app._currentPage === 'chat' && (page === 'chat' || !e.state)) { app.navigate('chats', true); return; }
            // خطوة سجل قديمة بتاعة محادثة: ممنوع تفتح شاشة محادثة فاضية بعد ما خرجنا منها
            if (page === 'chat' && app._currentPage !== 'chat') {
                try { history.pushState({ page: app._currentPage }, '', '#' + app._currentPage); } catch (err) {}
                return;
            }
            if (document.getElementById('page-' + page)) app.navigate(page, true);
        });

        // لو التطبيق مفتوح والدوسة جت من إشعار الموبايل، الـ service worker بيبعتلنا الرابط
        if (navigator.serviceWorker) {
            navigator.serviceWorker.addEventListener('message', (e) => {
                const d = e.data || {};
                if (d.type === 'ash3ari-open' && d.url) app.openDeepLink(d.url);
            });
        }

        // مفيش جلسة محفوظة على الجهاز: شاشة الدخول تظهر على طول، مش بعد ما فايربيز يرد
        try {
            if (!localStorage.getItem('currentUser')) {
                document.getElementById('page-login').classList.add('active');
                app.bootSplash(false);
            }
        } catch (e) {}
        auth.onAuthStateChanged(async (user) => {
            if (user) {
                // الهيكل يظهر من الكاش فوراً، وسجل الحساب يتحمّل بعده في الخلفية
                try {
                    const cached = JSON.parse(localStorage.getItem('currentUser') || 'null');
                    if (cached && cached.uid === user.uid && !app.currentUser) {
                        app.currentUser = Object.assign({ uid: user.uid, email: user.email, username: 'شاعر', profileImage: '', verified: false }, cached);
                        app.showMainUI();
                        app._firstNav = true;
                        app.navigate('home');
                        app.bootSplash(false);
                    }
                } catch (e) {}
                // حساب مختلف على نفس الجهاز؟ كل اللي متخزن (آخر صفحة، آخر بحث، ثيمات المحادثات،
                // مسودات، اشتراك الإشعارات) بيتشال قبل ما نبدأ
                try {
                    const lastUid = localStorage.getItem('lastUid');
                    if (lastUid && lastUid !== user.uid) {
                        app.clearDeviceState();
                        app._pendingRestore = undefined;
                        app._homeScroll = 0;
                        app._poetUid = null;
                    }
                    localStorage.setItem('lastUid', user.uid);
                } catch (e) {}
                await app.loadCurrentUser(user);
                app.saveDeviceUid(user.uid);
                // تأكيد اشتراك الإشعارات عند كل دخول: الخروج بيمسح اشتراك الحساب القديم،
                // ولو الاشتراك ما اتحفظش تاني، الإشعارات كلها بتقف (رسايل وتفاعلات وتعليقات)
                setTimeout(() => { try { app.ensurePushFresh(); } catch (e) {} }, 1500);
                app.showMainUI();
                app.listenToUnreadNotificationsCount();
                app.listenToAdminAlerts();
                app.loadFriends();
                app.listenFollowing();
                app.listenUsersLive();
                app.listenFeedPrefs();
                app.loadChats();
                app.bindCommentFocus();
                app.loadPeople();
                app.listenFavs();
                app._firstNav = true;
                // أي فتح جديد للموقع بيبدأ من الفيد. المسار اللي كان محفوظ في الهاش
                // (زي #chat أو #comments) مش بيتسترجع، عشان ما يفتحش على الرسايل لوحده.
                app._poetUid = null;
                app.navigate('home');
                // إشعار الموبايل: نفتح المحادثة وننط للرسالة اللي عليها التفاعل
                if (app._deepLinkChat) {
                    const dl = app._deepLinkChat; app._deepLinkChat = null;
                    setTimeout(() => { app.openChat(dl.cid); if (dl.mid) setTimeout(() => app.jumpToMessage(dl.mid), 1400); }, 350);
                }
                try { history.replaceState({ page: app._currentPage }, '', '#' + app._currentPage); } catch (e) {}
                // ولو كان واقف في نص الفيد، نرجّعه لنفس المكان
                const bootY = Number((function () { try { return sessionStorage.getItem('ash3ari_home_y') || 0; } catch (e) { return 0; } })());
                if (bootY > 0) app._pendingRestore = bootY;
                
                app.bootSplash(false);
                // رسالة الترحيب تظهر بعد تسجيل دخول حقيقي بس، مش كل ما يفتح الموقع
                // وهو داخل أصلاً، عشان يفتح على الفيد مباشرة
                if (app._freshLogin && !app.hasShownWelcome) {
                    app.showCustomPopup('welcome', 'مرحباً بك', `مرحبا بك في منصة أشعاري ${app.currentUser.username}`);
                    app.hasShownWelcome = true;
                    setTimeout(() => { app.closeCustomPopup(); }, 3000);
                }
            } else {
                app.currentUser = null;
                app._freshLogin = false;
                app.bootSplash(false);
                app.hasShownWelcome = false;
                document.getElementById('mainTopBar').style.display = 'none';
                document.getElementById('bottomNav').style.display = 'none';
                document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
                document.getElementById('page-login').classList.add('active');
                app.setPasswordFields('login');
            }
        });
    },

    // ============ نظام النوافذ المنبثقة الجذابة المخصصة ============
    showCustomPopup(type, title, desc, onConfirm = null) {
        const overlay = document.getElementById('customPopupOverlay');
        const iconWrap = document.getElementById('popupIconWrap');
        const titleEl = document.getElementById('popupTitle');
        const descEl = document.getElementById('popupDesc');
        const btnsWrap = document.getElementById('popupBtns');

        // تنظيف الفئات والأزرار السابقة
        iconWrap.className = 'popup-icon-wrap ' + type;
        btnsWrap.innerHTML = '';

        // تحديد الأيقونة المناسبة للنوع
        if (type === 'success') iconWrap.innerHTML = '<i class="fas fa-circle-check"></i>';
        else if (type === 'error') iconWrap.innerHTML = '<i class="fas fa-circle-xmark"></i>';
        else if (type === 'confirm') iconWrap.innerHTML = '<i class="fas fa-triangle-exclamation"></i>';
        else if (type === 'welcome') iconWrap.innerHTML = '<i class="fas fa-hand-holding-hand"></i>';
        else if (type === 'progress') iconWrap.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

        titleEl.textContent = title;
        descEl.textContent = desc;

        if (type === 'progress') {
            btnsWrap.innerHTML = '';
        } else if (type === 'confirm' && onConfirm) {
            btnsWrap.innerHTML = `
                <button class="btn btn-secondary" onclick="app.closeCustomPopup()">إلغاء</button>
                <button class="btn btn-danger" id="popupConfirmBtn">تأكيد الحذف</button>
            `;
            document.getElementById('popupConfirmBtn').onclick = () => {
                onConfirm();
                app.closeCustomPopup();
            };
        } else {
            btnsWrap.innerHTML = `<button class="btn btn-primary" style="padding: 8px 30px;" onclick="app.closeCustomPopup()">حسناً</button>`;
        }

        overlay.classList.add('active');
    },

    closeCustomPopup() {
        document.getElementById('customPopupOverlay').classList.remove('active');
    },

    // تحميل html2canvas عند الحاجة فقط (بدل تحميله في كل زيارة)
    loadHtml2Canvas() {
        if (window.html2canvas) return Promise.resolve();
        if (app._h2cPromise) return app._h2cPromise;
        app._h2cPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'html2canvas.min.js';
            s.async = true;
            s.onload = resolve;
            s.onerror = () => { app._h2cPromise = null; reject(new Error('html2canvas')); };
            document.head.appendChild(s);
        });
        return app._h2cPromise;
    },

    // ضغط الصور قبل رفعها حتى لا تتحول القصيدة أو الصورة الشخصية إلى ميغابايتات في قاعدة البيانات
    compressImage(file, maxDim = 1400, quality = 0.82) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onerror = () => resolve('');
            reader.onload = (e) => {
                const dataUrl = e.target.result;
                const img = new Image();
                img.onerror = () => resolve(dataUrl);
                img.onload = () => {
                    let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
                    if (!w || !h) return resolve(dataUrl);
                    const scale = Math.min(1, maxDim / Math.max(w, h));
                    if (scale === 1 && dataUrl.length < 400000) return resolve(dataUrl);
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(w * scale);
                    canvas.height = Math.round(h * scale);
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    let out = dataUrl;
                    try { out = canvas.toDataURL('image/jpeg', quality); } catch (err) { out = dataUrl; }
                    resolve(out.length < dataUrl.length ? out : dataUrl);
                };
                img.src = dataUrl;
            };
            reader.readAsDataURL(file);
        });
    },

    // ===== رفع الصور إلى Cloudinary: التوقيع يأتي من دالة على فيرسل، والمفتاح السري لا يصل للمتصفح =====
    async uploadPhoto(blob) {
        if (!blob || !auth.currentUser) return null;
        try {
            const idToken = await auth.currentUser.getIdToken();
            const signRes = await fetch('https://ash3ari.vercel.app/api/sign-upload', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind: 'image', bytes: blob.size })
            });
            if (!signRes.ok) return null;
            const sign = await signRes.json();
            const form = new FormData();
            form.append('file', blob);
            form.append('api_key', sign.api_key);
            form.append('timestamp', sign.timestamp);
            form.append('folder', sign.folder);
            form.append('signature', sign.signature);
            const upRes = await fetch('https://api.cloudinary.com/v1_1/' + sign.cloud_name + '/image/upload', { method: 'POST', body: form });
            if (!upRes.ok) return null;
            const out = await upRes.json();
            if (!out || !out.secure_url || !out.public_id) return null;
            return { url: out.secure_url, publicId: out.public_id };
        } catch (e) {
            return null;
        }
    },

    async uploadAudio(blob) {
        if (!blob || !auth.currentUser) return null;
        try {
            const idToken = await auth.currentUser.getIdToken();
            const signRes = await fetch('https://ash3ari.vercel.app/api/sign-upload', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind: 'video', bytes: blob.size })
            });
            if (!signRes.ok) return null;
            const sign = await signRes.json();
            const form = new FormData();
            form.append('file', blob);
            form.append('api_key', sign.api_key);
            form.append('timestamp', sign.timestamp);
            form.append('folder', sign.folder);
            form.append('signature', sign.signature);
            // الصوت في كلاوديناري بيتخزن تحت نوع video
            const upRes = await fetch('https://api.cloudinary.com/v1_1/' + sign.cloud_name + '/video/upload', { method: 'POST', body: form });
            if (!upRes.ok) return null;
            const out = await upRes.json();
            if (!out || !out.secure_url) return null;
            return { url: out.secure_url, publicId: out.public_id };
        } catch (e) {
            return null;
        }
    },

    // رابط الصورة بالمقاس المطلوب (ضغط ونسق تلقائي من Cloudinary)
    cdnUrl(secureUrl, width) {
        if (!secureUrl) return '';
        return secureUrl.replace('/upload/', '/upload/f_auto,q_auto,w_' + width + '/');
    },

    // الاسم والصورة والشارة محفوظين كنسخة على كل قصيدة وكل تعليق.
    // لما الشاعر يغيّر اسمه أو صورته (أو يتوثّق) لازم النسخ القديمة تتحدّث، وإلا القصايد تفضل بالاسم القديم.
    async syncAuthorCopies(uid, fields) {
        if (!uid) return;
        const updates = {};
        try {
            if (fields.name !== undefined || fields.image !== undefined || fields.verified !== undefined) {
                const mine = await db.ref('posts').orderByChild('userId').equalTo(uid).once('value');
                mine.forEach(c => {
                    if (fields.name !== undefined) updates['posts/' + c.key + '/username'] = fields.name;
                    if (fields.image !== undefined) updates['posts/' + c.key + '/userImage'] = fields.image;
                    if (fields.verified !== undefined) updates['posts/' + c.key + '/verified'] = !!fields.verified;
                });
            }
            if (fields.name !== undefined || fields.image !== undefined) {
                const all = await db.ref('posts').once('value');
                all.forEach(p => {
                    const comments = p.val().comments || {};
                    Object.keys(comments).forEach(cid => {
                        if (comments[cid].userId !== uid) return;
                        if (fields.name !== undefined) updates['posts/' + p.key + '/comments/' + cid + '/username'] = fields.name;
                        if (fields.image !== undefined) updates['posts/' + p.key + '/comments/' + cid + '/userImage'] = fields.image;
                    });
                });
            }
            if (Object.keys(updates).length) await db.ref().update(updates);
        } catch (e) {}
    },

    async dataUrlToBlob(dataUrl) {
        try {
            const res = await fetch(dataUrl);
            return await res.blob();
        } catch (e) {
            return null;
        }
    },

    // فتح الموقع من إشعار الموبايل: ?chat=<cid>&msg=<mid>
    openDeepLink(url) {
        try {
            const u = new URL(url || location.href, location.href);
            const cid = u.searchParams.get('chat');
            const mid = u.searchParams.get('msg');
            const post = u.searchParams.get('post');
            if (cid) {
                app.openChat(cid);
                if (mid) setTimeout(() => app.jumpToMessage(mid), 1400);
                return true;
            }
            if (post) { app._deepLinkPost = post; app.navigate('home'); app.loadPosts(true); return true; }
        } catch (e) {}
        return false;
    },
    navigate(page, fromHistory = false) {
        // شريط التفاعل العائم بيتشال أول ما نسيب المحادثة
        if (page !== 'chat') { app.hideReactBar(); if (app._emojiMode === 'insert') app.closeEmojiPanel(); }
        // مكان الفيد بيتسجل قبل إخفاء الصفحة، لأن إخفاءها بيرجّع التمرير لأولها
        if (app._currentPage === 'home' && page !== 'home') app._homeScroll = window.scrollY;
        if (app._currentPage === 'chat' && page !== 'chat') app.stopChatAll();
        if (page === 'admin' && app.currentUser && app.currentUser.email !== ADMIN_EMAIL) {
            app.showCustomPopup('error', 'غير مصرح', 'غير مصرح لك بالدخول إلى لوحة التحكم الإدارية');
            return;
        }
        // رابط قديم أو هاش غلط ميسبش الشاشة فاضية
        if (!document.getElementById('page-' + page)) page = 'home';

        document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
        const el = document.getElementById('page-' + page);
        if (el) el.classList.add('active');
        const nav = document.getElementById('bottomNav');
        if (nav) nav.style.display = (page === 'chat' || page === 'comments') ? 'none' : 'flex';
        // الدردشة فل سكرين زي واتساب: شريط الموقع بيختفي ويفضل هيدر المحادثة بس
        const topBar = document.getElementById('mainTopBar');
        if (topBar) topBar.style.display = (page === 'chat' || !app.currentUser) ? 'none' : 'flex';
        if (page === 'chat') { app.ensureChatLayoutCss(); app.layoutChat(); setTimeout(app.layoutChat, 120); }
        else document.body.style.overflow = '';
        
        document.querySelectorAll('.bottom-nav .nav-item').forEach(n => n.classList.remove('active'));
        const navItem = document.querySelector(`.nav-item[data-page="${page}"]`);
        if (navItem) navItem.classList.add('active');
        
        document.querySelectorAll('.sidebar-menu a').forEach(a => a.classList.remove('active'));
        const sideItem = document.getElementById('lnk-' + page);
        if (sideItem) sideItem.classList.add('active');
        
        app.closeMenu();

        // كل انتقال يبدأ من أول الصفحة. الرجوع بالزر للرئيسية بس هو اللي بيرجّعه لمكانه القديم.
        app._currentPage = page;
        if (page !== 'chat') app._chatGuardOn = false;
        if (page === 'home' && fromHistory) {
            // بنأجل الرجوع لمكانه لحد ما القصايد تترسم تاني، وإلا الصفحة لسه قصيرة والمكان بيضيع
            app._pendingRestore = app._homeScroll || 0;
        } else {
            app._pendingRestore = undefined;
            window.scrollTo(0, 0);
        }

        // نفس الصفحة اللي هو فيها (زرار الرئيسية مثلاً): تحديث من غير ما نكدّس سجل جديد
        const samePage = app._currentPage === page && page === 'home';
        // عنوان الصفحة في شريط العنوان + زر الرجوع في الموبايل
        if (!fromHistory && !samePage) {
            try {
                const url = '#' + page;
                if (location.hash !== url) {
                    // التابات (الرئيسية، الرسايل، الأصدقاء، الإشعارات، حسابي، مفضلتي) كلها نفس المستوى،
                    // فبتاخد نفس خطوة السجل. كده الرجوع من قايمة الرسايل هو اللي بيخرج من الموقع،
                    // ومش بيرجع للرئيسية الأول زي الأول.
                    if (app._firstNav) history.replaceState({ page }, '', url);
                    else history.pushState({ page }, '', url);
                }
            } catch (e) {}
        }
        app._firstNav = false;

        if (page === 'home') { app.loadPosts(true); app.loadStatuses(); }
        if (page === 'profile') app.loadProfile();
        if (page === 'notifications') { app.loadNotifications(); app.renderPushCard(); app.ensurePushFresh(); }
        if (page === 'friends') { app.loadFriends(); app.loadFriendsPosts(); if (app._friendsTab === 'suggest') app.renderFriendSuggestions(); }
        if (page === 'chats') app.loadChats();
        if (page === 'favs') app.loadFavs();
        if (page === 'poet') app.loadPoet();
        if (page === 'verification') app.checkVerifStatus();
        if (page === 'admin') { app.loadAdminRequests(); app.markAdminAlertsRead(); app.refreshAdminCounts(); }
        if (page === 'search') app.loadAllPostsForSearch();
    },

    toggleMenu() { document.getElementById('sidebar').classList.toggle('active'); document.getElementById('sidebarOverlay').classList.toggle('active'); },
    closeMenu() { document.getElementById('sidebar').classList.remove('active'); document.getElementById('sidebarOverlay').classList.remove('active'); },

    switchAuthTab(tab) {
        document.querySelectorAll('#page-login .tab').forEach((t, i) => t.classList.toggle('active', (tab === 'login' && i === 0) || (tab === 'register' && i === 1)));
        document.getElementById('loginForm').style.display = tab === 'login' ? 'block' : 'none';
        document.getElementById('registerForm').style.display = tab === 'register' ? 'block' : 'none';
        app.hideAlerts();
    },
    togglePass(inputId, btn) {
        const input = document.getElementById(inputId);
        const icon = btn.querySelector('i');
        input.type = input.type === 'password' ? 'text' : 'password';
        icon.classList.toggle('fa-eye'); icon.classList.toggle('fa-eye-slash');
    },
    showError(msg) { document.getElementById('errorText').textContent = msg; document.getElementById('alertError').classList.add('show'); },
    showSuccess(msg) { document.getElementById('successText').textContent = msg; document.getElementById('alertSuccess').classList.add('show'); },
    hideAlerts() { document.getElementById('alertError').classList.remove('show'); document.getElementById('alertSuccess').classList.remove('show'); },

    // ستايل فقاعات الشات الجديد (التفاعل تحت الفقاعة) بيتحقن من الكود كمان،
    // عشان لو المتصفح عنده نسخة قديمة من index.html الشات مايبقاش مكسور
    ensureChatLayoutCss() {
        if (document.getElementById('chatLayoutCss')) return;
        const css = '.msg-wrap{display:flex;flex-direction:column;max-width:100%;}' +
            '.msg-wrap.me{align-self:flex-end;align-items:flex-end;}' +
            '.msg-wrap.them{align-self:flex-start;align-items:flex-start;}' +
            '.msg-wrap .msg{max-width:100%;}' +
            '.msg-wrap.has-react .msg{margin-bottom:2px;}' +
            '.msg-wrap.has-react{margin-bottom:8px;}' +
            '.mreact-out{position:relative;z-index:2;margin-top:-7px;margin-right:10px;margin-left:10px;display:inline-flex;align-items:center;gap:3px;background:#fff;border:1px solid #efe6da;border-radius:999px;padding:0 8px;font-size:12.5px;line-height:1.7;box-shadow:0 1px 2px rgba(0,0,0,.07);}' +
            '.mreact-out b{font-size:10.5px;font-weight:700;color:#6b6257;}';
        const st = document.createElement('style');
        st.id = 'chatLayoutCss';
        st.textContent = css;
        document.head.appendChild(st);
    },
    bootSplash(on) {
        const el = document.getElementById('bootSplash');
        if (el) el.style.display = on ? 'flex' : 'none';
    },
    async login() {
        const email = document.getElementById('loginEmail').value.trim();
        const password = document.getElementById('loginPassword').value;
        // الجلسة بتتحفظ على الجهاز دايماً، زي فيسبوك وواتساب: مفيش خيار جلسة مؤقتة
        const rememberMe = true;
        if (!email || !password) return app.showError('يرجى إدخال جميع البيانات المطلوبة');
        const btn = document.getElementById('loginBtn'); btn.disabled = true;
        try {
            if (app._persistReady) await app._persistReady;
            try { await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL); } catch (e) {}
            app._freshLogin = true;
            const result = await auth.signInWithEmailAndPassword(email, password);
            // لا نخزّن كلمة المرور في الجهاز — Firebase يحفظ الجلسة بنفسه عند اختيار "تذكرني"
            if (!rememberMe) localStorage.removeItem('savedCredentials');
            else localStorage.removeItem('savedCredentials');
            await app.loadCurrentUser(result.user);
            app.showMainUI();
            app.navigate('home');
        } catch (e) {
            const msgs = { 'auth/user-not-found': 'البريد الإلكتروني غير مسجل مسبقاً', 'auth/wrong-password': 'كلمة المرور المدخلة غير صحيحة', 'auth/invalid-credential': 'بيانات الاعتماد غير صالحة', 'auth/too-many-requests': 'محاولات كتير غلط. استنى دقيقة وجرّب تاني', 'auth/network-request-failed': 'النت واقع. اتأكد من الاتصال وجرّب تاني', 'auth/user-disabled': 'الحساب ده متوقف. كلّم الإدارة' };
            app.showError(msgs[e.code] || 'حدث خطأ أثناء تسجيل الدخول، يرجى المحاولة لاحقاً');
        }
        btn.disabled = false;
    },

    async register() {
        const username = document.getElementById('regUsername').value.trim();
        const email = document.getElementById('regEmail').value.trim();
        const password = document.getElementById('regPassword').value;
        const confirm = document.getElementById('regConfirmPassword').value;
        if (!username || !email || !password) return app.showError('يرجى ملء كافة الحقول لإتمام التسجيل');
        if (username.length < 3) return app.showError('يجب ألا يقل اسم المستخدم عن 3 أحرف');
        if (password.length < 6) return app.showError('كلمة المرور يجب أن تكون من 6 خانات على الأقل');
        if (password !== confirm) return app.showError('كلمتا المرور غير متطابقتين');
        const btn = document.getElementById('registerBtn'); btn.disabled = true;
        try {
            const result = await auth.createUserWithEmailAndPassword(email, password);
            // الإيميل مش بيتخزن في قاعدة البيانات: بيتقري من جلسة الدخول نفسها، عشان مايبقاش مقروء لأي حد
            await db.ref('users/' + result.user.uid).set({ uid: result.user.uid, username, profileImage: '', verified: false, createdAt: new Date().toISOString() });
            app.showSuccess('تم إنشاء حسابك الأدبي بنجاح! جاري التحويل...');
            setTimeout(() => { app.switchAuthTab('login'); document.getElementById('loginEmail').value = email; }, 1200);
        } catch (e) {
            app.showError(e.code === 'auth/email-already-in-use' ? 'هذا البريد الإلكتروني مستخدم لحساب آخر بالفعل' : 'عذراً، تعذر إنشاء الحساب حالياً');
        }
        btn.disabled = false;
    },

    async loadCurrentUser(user) {
        app.currentUser = { uid: user.uid, email: user.email, username: 'شاعر', profileImage: '', verified: false };
        let rec = null;
        try { const snap = await db.ref('users/' + user.uid).once('value'); if (snap.exists()) { rec = snap.val(); Object.assign(app.currentUser, rec); } } catch (e) {}
        // سجل ناقص (اتمسح أو لسه ما اتعملش أو مفيهوش اسم): منسيبوش يلف في الموقع باسم «شاعر»
        if (!rec || !rec.username) {
            const base = String(user.email || '').split('@')[0].replace(/[^A-Za-z0-9\u0600-\u06FF]/g, '').slice(0, 20) || 'شاعر';
            try {
                await db.ref('users/' + user.uid).update({
                    uid: user.uid, username: base,
                    profileImage: (rec && rec.profileImage) || '',
                    verified: !!(rec && rec.verified),
                    createdAt: (rec && rec.createdAt) || new Date().toISOString()
                });
                app.currentUser.username = base;
                setTimeout(() => app.toast('كمّل اسمك من صفحة حسابي'), 1600);
            } catch (e) {
                app.currentUser = null;
                try { await auth.signOut(); } catch (err) {}
                setTimeout(() => app.showCustomPopup('error', 'حسابك مش مكتمل', 'سجل حسابك ناقص ومقدرناش نكمله. جرّب تسجل تاني أو كلّم الإدارة.'), 700);
                return;
            }
        }
        localStorage.setItem('currentUser', JSON.stringify({ uid: app.currentUser.uid, email: app.currentUser.email, username: app.currentUser.username, verified: app.currentUser.verified }));
        
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzYiIGhlaWdodD0iMzYiIHZpZXdCb3g9IjAgMCAzNiAzNiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIxOCIgY3k9IjE4IiByPSIxOCIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        document.getElementById('userMini').innerHTML = `<img src="${app.escapeHtml(app.currentUser.profileImage || dImg)}" onerror="this.src='${dImg}'"><span>${app.escapeHtml(app.currentUser.username)}</span>`;
        document.getElementById('adminMenuLink').style.display = (app.currentUser.email === ADMIN_EMAIL) ? 'flex' : 'none';
        if (app.currentUser.email === ADMIN_EMAIL) app.claimAdminRecord();
    },
    // حساب الأدمن بيعرّف نفسه: علامة isAdmin (عشان uid يبقى معروف من غير ما نخزن إيميلات)،
    // ونسخ الاسم والصورة والعلامة من حساب الأدمن القديم لو الحساب الجديد لسه فاضي.
    async claimAdminRecord() {
        const me = app.currentUser;
        if (!me || !me.uid) return;
        const upd = { isAdmin: true };
        const displayName = 'منصة أشعاري';
        if (!me.adminNameSet) { upd.username = displayName; upd.adminNameSet = true; }
        if (!me.adminPhotoSet) { upd.profileImage = 'https://ash3ari.vercel.app/logo-mark.png'; upd.adminPhotoSet = true; }
        try {
            await db.ref('users/' + me.uid).update(upd);
            Object.assign(app.currentUser, upd);
            // اسم الشاعر متخزّن نسخة عند كل صاحب في قائمة أصدقائه، فبنحدّث النسخ دي بالاسم الجديد
            if (upd.username || upd.profileImage) {
                try {
                    const fr = await db.ref('friends/' + me.uid).once('value');
                    const list = fr.val() || {};
                    const patch = {};
                    if (upd.username) patch.name = upd.username;
                    if (upd.profileImage) patch.image = upd.profileImage;
                    const jobs = Object.keys(list).map(fuid => db.ref('friends/' + fuid + '/' + me.uid).update(patch).catch(() => {}));
                    await Promise.all(jobs);
                } catch (e) {}
                // قصايده القديمة بتحمل نسخة من الصورة، فبنحدّثها هي كمان
                try {
                    const mine = await db.ref('posts').orderByChild('userId').equalTo(me.uid).once('value');
                    const jobs2 = [];
                    mine.forEach(c => { jobs2.push(db.ref('posts/' + c.key + '/userImage').set(upd.profileImage).catch(() => {})); });
                    await Promise.all(jobs2);
                } catch (e) {}
            }
        } catch (e) {}
        // العلامة verified محتاجة الأدمن uid في القواعد؛ لو لسه مش منشور بتترفض وبتتحاول تاني كل دخول
        if (!me.verified) {
            try { await db.ref('users/' + me.uid + '/verified').set(true); app.currentUser.verified = true; } catch (e) {}
        }
    },

    // كروم بيعتبر أي input type=password في الصفحة فورم دخول، فبنخليها نص عادي وهو داخل
    setPasswordFields(mode) {
        const loginIds = ['loginPassword', 'regPassword', 'regConfirmPassword'];
        loginIds.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            if (mode === 'login') {
                el.type = 'password';
                el.setAttribute('autocomplete', id === 'loginPassword' ? 'current-password' : 'new-password');
            } else {
                el.type = 'text';
                el.value = '';
                el.setAttribute('autocomplete', 'off');
            }
        });
        const edit = document.getElementById('editPassword');
        if (edit && mode !== 'login') { edit.type = 'text'; edit.value = ''; edit.setAttribute('autocomplete', 'off'); }
    },
    showMainUI() {
        const stampEl = document.getElementById('appBuildStamp');
        if (stampEl) stampEl.textContent = 'إصدار ' + app.BUILD;
        document.getElementById('page-login').classList.remove('active');
        document.getElementById('mainTopBar').style.display = 'flex';
        document.getElementById('bottomNav').style.display = 'flex';
        app.startGlobalPresence();
        app.startFeedWatch();
        app.bindReactionBoxes();
        app.setPasswordFields('off');
        app.checkForUpdate();
    },
    // النسخة اللي شغالة في التاب مقابل النسخة اللي على السيرفر: لو السيرفر أحدث بنعمل
    // تحديث واحد بس، عشان التاب القديم ما يفضلش شغال بكود قديم. حماية من اللوب:
    // تحديث واحد لكل نسخة، والشرط إن نسخة السيرفر أحدث فعلاً
    checkForUpdate() {
        try {
            const running = String(app.BUILD || '');
            const num = s => { const m = String(s).match(/a(\d+)/); return m ? +m[1] : 0; };
            fetch('version.json?t=' + Date.now(), { cache: 'no-store' })
                .then(r => r.ok ? r.json() : null)
                .then(v => {
                    const srv = String((v || {}).build || '');
                    if (!srv || !running || num(srv) <= num(running)) return;
                    if (sessionStorage.getItem('ash3ariUpd') === srv) return;
                    sessionStorage.setItem('ash3ariUpd', srv);
                    location.reload();
                })
                .catch(() => {});
        } catch (e) {}
    },

    // كل اللي بيتخزن على الجهاز وبيخص الحساب: بيتشال عند الخروج، عشان الحساب التاني ما يورثوش
    // بنسجّل الحساب اللي داخل على الجهاز في كاش يقدر الـ service worker يقراه وهو مقفول،
    // عشان ما يعرضش إشعار حساب تاني
    async saveDeviceUid(uid) {
        try { const c = await caches.open('ash3ari-state'); await c.put('/uid', new Response(String(uid || ''))); } catch (e) {}
    },
    clearDeviceState() {
        try {
            const kill = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (!k) continue;
                if (k === 'currentUser' || k === 'lastUid' || k === 'pushUid' || k === 'savedCredentials' ||
                    k.indexOf('ash3ari_') === 0 || k.indexOf('EMOJI_RECENT') === 0) kill.push(k);
            }
            kill.forEach(k => localStorage.removeItem(k));
            sessionStorage.removeItem('ash3ari_home_y');
            sessionStorage.removeItem('ash3ari_welcome');
            app.saveDeviceUid('');
        } catch (e) {}
    },
    async logout() {
        app.closeMenu();
        app.stopChatAll();
        app.stopGlobalPresence();
        if (app._chatIndexRef) { try { app._chatIndexRef.off(); } catch(e) {} app._chatIndexRef = null; }
        app._chatIndex = {}; app._chatCid = null; app._chatMeta = {};
        // اشتراك الإشعارات بتاع الجهاز ده لازم يتشال من الحساب اللي بيخرج،
        // وإلا إشعارات الحساب القديم تفضل توصله وهو داخل بحساب تاني
        try {
            if (app.currentUser && app.pushSupported()) {
                const reg = await navigator.serviceWorker.getRegistration();
                const sub = reg && await reg.pushManager.getSubscription();
                if (sub) await app.removePushSubscription(sub);
            }
        } catch (e) {}
        app.clearDeviceState();
        try { await auth.signOut(); } catch (e) {}
        // إعادة تحميل الصفحة: الحساب الجديد يبدأ من الرئيسية بذاكرة فاضية، مش بورقة الحساب القديم
        try { location.replace(location.pathname + '#home'); return; } catch (e) {}
        document.getElementById('mainTopBar').style.display = 'none';
        document.getElementById('bottomNav').style.display = 'none';
        document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
        document.getElementById('page-login').classList.add('active');
    },

    // ============ المنشورات والصفحة الرئيسية ============
    loadPosts(forceRender) {
        // لا نحمّل جدول المستخدمين بالكامل (صورهم الشخصية كبيرة) — بيانات الشاعر موجودة مع القصيدة
        const skel = document.getElementById('postsContainer');
        if (skel && !skel.querySelector('.post-card') && !skel.querySelector('.empty-state')) {
            skel.innerHTML = [1, 2, 3].map(() => '<div class="post-skeleton"><div class="sk-head"><span class="sk-av"></span><span class="sk-lines"><span class="sk-l1"></span><span class="sk-l2"></span></span></div><div class="sk-body"></div><div class="sk-body short"></div></div>').join('');
        }
        app.ensureVerifiedMap();
        db.ref('posts').orderByChild('timestamp').limitToLast(60).on('value', (snap) => {
            const prevIds = (app.allPosts || []).map(p => p.id);
            const prevTop = app._renderedTop || 0;
            app.allPosts = [];
            if (snap.exists()) {
                const postsList = [];
                const testUids = app.TEST_UIDS || [];
                snap.forEach(c => {
                    const v = c.val() || {};
                    // قصايد حسابات التجربة مش بتظهر للقرّاء خالص
                    if (testUids.indexOf(v.userId) !== -1) return;
                    postsList.push({ id: c.key, ...v });
                });
                app.allPosts = postsList;
                app.allPosts.reverse();
            }
            const newTop = Number((app.allPosts[0] || {}).timestamp || 0);
            const onlyAddedOnTop = prevTop && newTop > prevTop && prevIds.length && prevIds.every(id => app.allPosts.some(p => p.id === id));
            // الدوس على الرئيسية بيجيب الجديد ويعرضه على طول؛ الانتظار التلقائي بس
            // هو اللي بيسيب الفيد مكانه ويعرض الشارة
            if (!forceRender && onlyAddedOnTop && app._currentPage === 'home' && document.getElementById('postsContainer').querySelector('.post-card')) {
                // قصايد جديدة وصلت: منقفزش في وش القارئ، بنطلع شريط زي فيسبوك
                app.showNewPill(app.allPosts.filter(p => Number(p.timestamp || 0) > prevTop).length);
                return;
            }
            app._renderedTop = newTop;
            app.hideNewPill();
            app.renderPosts();
        }, (err) => {
            const container = document.getElementById('postsContainer');
            if (container) container.innerHTML = '<div class="empty-state"><i class="fas fa-triangle-exclamation"></i><p>تعذر تحميل القصائد. تأكد من اتصالك بالإنترنت.</p><button class="btn btn-primary" style="margin-top:12px;" onclick="app.loadPosts()">إعادة المحاولة</button></div>';
        });
    },

    // العدد بقى شارة على زرار الرئيسية في البار السفلي، زي فيسبوك
    showNewPill(n) {
        const num = Number(n) || 0;
        const badge = document.getElementById('navNewBadge');
        if (!num) { app.hideNewPill(); return; }
        if (badge) {
            badge.textContent = num > 99 ? '99+' : String(num);
            badge.classList.add('show');
        }
        const pill = document.getElementById('newPostsPill');
        if (pill) pill.classList.remove('show');
    },
    hideNewPill() {
        const badge = document.getElementById('navNewBadge');
        if (badge) { badge.classList.remove('show'); badge.textContent = '0'; }
        const pill = document.getElementById('newPostsPill');
        if (pill) pill.classList.remove('show');
    },
    showNewPosts() {
        app.hideNewPill();
        app._renderedTop = Number(((app.allPosts || [])[0] || {}).timestamp || 0);
        app.renderPosts();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    startFeedWatch() {
        if (app._feedWatch) clearInterval(app._feedWatch);
        app._feedWatch = setInterval(() => {
            if (document.visibilityState !== 'visible' || !app._renderedTop) return;
            // لو الطلب اللي فات لسه مرجعش (نت ضعيف) منبعتش واحد تاني فوقه
            if (app._feedWatchBusy) return;
            app._feedWatchBusy = true;
            const testUids = app.TEST_UIDS || [];
            db.ref('posts').orderByChild('timestamp').startAt(app._renderedTop + 1).once('value').then(snap => {
                // قصايد حسابات التجربة مش بتظهر في الفيد، فمش بتتحسب "جديد" هنا كمان
                let n = 0;
                snap.forEach(c => {
                    const v = c.val() || {};
                    if (testUids.indexOf(v.userId) !== -1) return;
                    if (Number(v.timestamp || 0) > app._renderedTop) n++;
                });
                if (n > 0) app.showNewPill(n); else app.hideNewPill();
                app._feedWatchBusy = false;
            }).catch(() => { app._feedWatchBusy = false; });
        }, 5000);
    },
    getReactionDetails(post) {
        if (!app.currentUser) return { activeClass: '', btnText: 'تفاعل', iconClass: 'far fa-heart' };
        const userReact = post.likes && post.likes[app.currentUser.uid];
        
        if (!userReact) return { activeClass: '', btnText: 'تفاعل', iconClass: 'far fa-heart' };
        if (userReact === true || userReact === 'like') return { activeClass: ' liked like', btnText: 'أعجبني', iconClass: 'fas fa-thumbs-up' };
        if (userReact === 'love') return { activeClass: ' liked love', btnText: 'أحببته', iconClass: 'fas fa-heart' };
        if (userReact === 'support') return { activeClass: ' liked support', btnText: 'أدعمه', iconClass: 'fas fa-hands-holding-child' };
        if (userReact === 'haha') return { activeClass: ' liked haha', btnText: 'هاها', iconClass: 'fas fa-face-laugh-squint' };
        if (userReact === 'wow') return { activeClass: ' liked wow', btnText: 'واو', iconClass: 'fas fa-face-surprise' };
        if (userReact === 'sad') return { activeClass: ' liked sad', btnText: 'أحزنني', iconClass: 'fas fa-face-sad-tear' };
        
        return { activeClass: '', btnText: 'تفاعل', iconClass: 'far fa-heart' };
    },

    postDateText(ts) {
        const n = Number(ts) || 0;
        if (!n) return '';
        const d = new Date(n);
        const now = new Date();
        if (d.toDateString() === now.toDateString()) {
            try { return 'اليوم ' + d.toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' }); } catch (e) { return 'اليوم'; }
        }
        try { return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' }); } catch (e) { return d.toISOString().slice(0, 10); }
    },
    // «مع فلان و آخرين» جانب اسم الشاعر، زي فيسبوك
    taggedLineHtml(p) {
        const tagged = p && p.tagged ? p.tagged : null;
        if (!tagged) return '';
        const names = Object.keys(tagged).map(uid => ({ uid: uid, name: String(tagged[uid] || '') })).filter(x => x.name);
        if (!names.length) return '';
        const first = names[0];
        const link = '<a href="javascript:void(0)" onclick="event.stopPropagation();app.openPoet(\'' + first.uid + '\')">' + app.escapeHtml(first.name) + '</a>';
        return ' <span class="with-line">مع ' + link + (names.length > 1 ? ' و آخرين' : '') + '</span>';
    },
    // أول تعليق تحت المنشور، زي فيسبوك
    topCommentHtml(p, scope) {
        const all = p && p.comments ? p.comments : null;
        if (!all) return '';
        const list = Object.keys(all).map(k => Object.assign({ id: k }, all[k] || {}));
        if (!list.length) return '';
        const tops = list.filter(c => !c.parentId);
        if (!tops.length) return '';
        tops.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const c = tops[0];
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzAiIGhlaWdodD0iMzAiIHZpZXdCb3g9IjAgMCAzMCAzMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIxNSIgY3k9IjE1IiByPSIxNSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        const text = String(c.text || '').slice(0, 160);
        return '<div class="top-comment">' +
                '<img src="' + app.escapeHtml(c.userImage || dImg) + '" alt="" loading="lazy" decoding="async" onerror="this.src=\'' + dImg + '\'" onclick="app.openPoet(\'' + (c.userId || '') + '\')">' +
                '<div class="tc-body">' +
                    '<div class="tc-name" onclick="app.openPoet(\'' + (c.userId || '') + '\')">' + app.escapeHtml(c.username || '') + '</div>' +
                    '<div class="tc-text">' + app.escapeHtml(text) + (String(c.text || '').length > 160 ? '…' : '') + '</div>' +
                    '<button class="tc-reply" onclick="app.openCommentsOverlay(\'' + p.id + '\')">رد</button>' +
                '</div>' +
            '</div>';
    },
    togglePostText(postId, scope) {
        scope = scope || 'feed';
        const el = document.getElementById('pcontent-' + scope + '-' + postId);
        if (!el) return;
        const clamped = el.classList.toggle('clamped');
        const btn = document.querySelector('[data-more="' + scope + '-' + postId + '"]');
        if (btn) btn.textContent = clamped ? 'شاهد المزيد' : 'عرض أقل';
    },
    quickCommentHtml(p) {
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDIiIGhlaWdodD0iNDIiIHZpZXdCb3g9IjAgMCA0MiA0MiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIyMSIgY3k9IjIxIiByPSIyMSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        const me = app.currentUser || {};
        return '<div class="quick-comment">' +
                '<img src="' + app.escapeHtml(me.profileImage || dImg) + '" alt="" onerror="this.src=\'' + dImg + '\'">' +
                '<button class="qc-field" onclick="app.openCommentsOverlay(\'' + p.id + '\')"><span>اكتب تعليقًا...</span></button>' +
                '<button class="qc-plus" onclick="app.openCommentsOverlay(\'' + p.id + '\')" aria-label="تعليق"><i class="fas fa-plus"></i></button>' +
            '</div>';
    },
    postCardHtml(p, scope, opts) {
        scope = scope || 'feed';
        opts = opts || {};
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDIiIGhlaWdodD0iNDIiIHZpZXdCb3g9IjAgMCA0MiA0MiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIyMSIgY3k9IjIxIiByPSIyMSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        const reactDetails = app.getReactionDetails(p);
        let uniqueReactions = [];
        if (p.likes) {
            Object.values(p.likes).forEach(r => {
                let symbol = '👍';
                if (r === 'love') symbol = '❤️';
                if (r === 'support') symbol = '🤝';
                if (r === 'haha') symbol = '😆';
                if (r === 'wow') symbol = '😮';
                if (r === 'sad') symbol = '😢';
                if (!uniqueReactions.includes(symbol)) uniqueReactions.push(symbol);
            });
        }
        const likesCount = Number(p.likesCount || 0);
        const commentsCount = Number(p.commentsCount || (p.comments ? Object.keys(p.comments).length : 0));
        const mine = app.currentUser && p.userId === app.currentUser.uid;
        const cardId = scope === 'feed' ? ('post-card-' + p.id) : ('post-card-' + scope + '-' + p.id);
        const commentBtn = opts.overlay ? 'app.focusOvComposer()' : "app.openCommentsOverlay('" + p.id + "')";
        return `<div class="post-card${(p.image || p.imageUrl) ? ' has-image' : ''}" id="${cardId}">
                <div class="post-header">
                    <div class="ph-id">
                        <img src="${app.escapeHtml(app.liveImage(p.userId, p.userImage) || dImg)}" loading="lazy" decoding="async" onerror="this.src='${dImg}'" role="button" tabindex="0" aria-label="ملف الشاعر" onclick="app.openPoet('${p.userId}')" onkeydown="if(event.key==='Enter'){app.openPoet('${p.userId}');}">
                        <div class="info">
                            <div class="name" role="button" tabindex="0" onclick="app.openPoet('${p.userId}')" onkeydown="if(event.key==='Enter'){app.openPoet('${p.userId}');}"><span class="pname">${app.escapeHtml(app.liveName(p.userId, p.username))}</span>${app.verifiedBadgeHtml(p.userId, p.verified)}${app.taggedLineHtml(p)}</div>
                            <div class="pmeta"><span>${app.postDateText(p.timestamp)}</span><svg class="meta-globe" viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-2.4a15.6 15.6 0 0 0-1.3-3.4A8 8 0 0 1 18.9 8zM12 4c.8 1 1.5 2.4 1.9 4h-3.8C10.5 6.4 11.2 5 12 4zM4.3 14a8 8 0 0 1 0-4h2.6a17 17 0 0 0 0 4H4.3zm.8 2h2.4c.3 1.2.7 2.4 1.3 3.4A8 8 0 0 1 5.1 16zm2.4-8H5.1a8 8 0 0 1 3.7-3.4A15.6 15.6 0 0 0 7.5 8zM12 20c-.8-1-1.5-2.4-1.9-4h3.8c-.4 1.6-1.1 3-1.9 4zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4zm.9 5.4c.6-1 1-2.2 1.3-3.4h2.4a8 8 0 0 1-3.7 3.4zm1.6-5.4a17 17 0 0 0 0-4h2.6a8 8 0 0 1 0 4h-2.6z"/></svg><span class="ptype">${app.escapeHtml(p.type || '')}</span></div>
                        </div>
                    </div>
${(!mine && app.currentUser && !((app._following || {})[p.userId])) ? `<button class="follow-btn" data-follow-uid="${p.userId}" data-follow-name="${app.escapeHtml(p.username)}" onclick="event.stopPropagation();app.followFromCard(this)">متابعة</button>` : ''}
                    <button class="poem-menu-btn" onclick="event.stopPropagation();app.poemMenu(event,'${p.id}')" title="خيارات">⋮</button>
                </div>
                <h3 class="post-title">${app.escapeHtml(p.title)}</h3>
                <div class="post-content${String(p.content || '').length > 420 ? ' clamped' : ''}" id="pcontent-${scope}-${p.id}">${app.postContentHtml(p)}</div>
                ${String(p.content || '').length > 420 ? `<button class="post-more" data-more="${scope}-${p.id}" onclick="app.togglePostText('${p.id}','${scope}')">شاهد المزيد</button>` : ''}
                ${(p.image || p.imageUrl) ? `<img src="${app.escapeHtml(p.image || p.imageUrl)}" class="post-image" alt="${app.escapeHtml(p.title || 'قصيدة')}" loading="lazy" decoding="async" onclick="app.openMediaViewer(this.getAttribute('src'))">` : ''}

                <div class="post-stats">
                    <div class="rx-cluster">${uniqueReactions.length ? '<span class="rx-icons">' + uniqueReactions.slice(0, 3).join('') + '</span>' : ''}<span class="rx-count">${likesCount ? likesCount + ' تفاعل' : 'لسه مفيش تفاعل'}</span></div>
                    <div class="stats-right"><span class="stat-comments" onclick="${commentBtn}">${commentsCount} تعليق</span><span class="stat-views"><i class="fas fa-eye"></i> <span data-views-for="${p.id}">${app.viewCount((app._views || {})[p.id])}</span> قراءة</span></div>
                </div>

                <div class="post-actions">
                    <div class="like-btn-container">
                        <button class="action-btn${reactDetails.activeClass}" onclick="app.likeButtonTap('${p.id}')">
                            <i class="${reactDetails.iconClass}"></i> <span>${reactDetails.btnText}</span>
                        </button>
                        <div class="reactions-box">
                            <span class="reaction-icon" title="أعجبني" onclick="event.stopPropagation(); app.pickReaction('${p.id}', 'like')">👍</span>
                            <span class="reaction-icon" title="أحببته" onclick="event.stopPropagation(); app.pickReaction('${p.id}', 'love')">❤️</span>
                            <span class="reaction-icon" title="أدعمه" onclick="event.stopPropagation(); app.pickReaction('${p.id}', 'support')">🤝</span>
                            <span class="reaction-icon" title="هاها" onclick="event.stopPropagation(); app.pickReaction('${p.id}', 'haha')">😆</span>
                            <span class="reaction-icon" title="واو" onclick="event.stopPropagation(); app.pickReaction('${p.id}', 'wow')">😮</span>
                            <span class="reaction-icon" title="أحزنني" onclick="event.stopPropagation(); app.pickReaction('${p.id}', 'sad')">😢</span>
                        </div>
                    </div>
                    <button class="action-btn" onclick="${commentBtn}"><i class="far fa-comment"></i> التعليقات (<span data-comment-count="${p.id}">${commentsCount}</span>)</button>
                    <button class="action-btn" onclick="app.toggleFav('${p.id}')"><i class="fas fa-floppy-disk"></i> <span data-fav-label="${p.id}">حفظ</span></button>
                    <button class="action-btn" onclick="app.openShareModal('${p.id}')"><i class="fas fa-share-nodes"></i> مشاركة</button>
                </div>
                ${opts.overlay ? '' : app.topCommentHtml(p, scope)}
                ${opts.overlay ? '' : app.quickCommentHtml(p)}
            </div>`;
    },

    renderPosts() {
        app.watchUsers((app.allPosts || []).map(p => p.userId));
        const container = document.getElementById('postsContainer');
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDIiIGhlaWdodD0iNDIiIHZpZXdCb3g9IjAgMCA0MiA0MiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIyMSIgY3k9IjIxIiByPSIyMSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        if (!app.allPosts.length) {
            container.innerHTML = '<div class="empty-state empty-feed"><i class="fas fa-feather-alt"></i>' +
                '<p>الديوان فاضي دلوقتي. أول قصيدة تبقى بداية المكان.</p>' +
                '<button class="btn btn-primary" style="margin-top:14px;" onclick="app.openAddPostModal()"><i class="fas fa-pen-nib"></i> انشر أول قصيدة</button></div>';
            return;
        }
        const openCommentSections = Array.from(document.querySelectorAll('#postsContainer .comments-section.open')).map(el => el.id);
        const keepScroll = window.scrollY;
        // اللي اتخفت منشوراته (شخص معيّن أو الأصدقاء) مش بتظهر في الفيد
        const prefs = app._feedPrefs || {};
        const hiddenUsers = prefs.hiddenUsers || {};
        const hideFriends = prefs.hideFriends === true;
        const friendsMap = app._friends || {};
        const hiddenPosts = prefs.hiddenPosts || {};
        const isHidden = (p) => !!hiddenPosts[p.id] || !!hiddenUsers[p.userId] || (hideFriends && !!friendsMap[p.userId]);
        const hiddenCount = app.allPosts.filter(isHidden).length;
        const feedPosts = hiddenCount ? app.allPosts.filter(p => !isHidden(p)) : app.allPosts;
        const hiddenNote = hiddenCount
            ? '<div class="feed-hidden-note"><i class="fas fa-eye-slash"></i> مخفي عندك ' + hiddenCount + ' قصيدة <button onclick="app.clearFeedHidden()">إظهار</button></div>'
            : '';
        container.innerHTML = hiddenNote + feedPosts.map((p, index) => {
            return app.postCardHtml(p, 'feed');
        }).join('');

        // قصيدة مفتوحة من رابط مشاركة: ننزل عليها وننوّرها
        if (app._deepLinkPost) {
            const wanted = app._deepLinkPost;
            app._deepLinkPost = '';
            const card = document.getElementById('post-card-' + wanted);
            if (card) {
                requestAnimationFrame(() => requestAnimationFrame(() => {
                    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    card.classList.add('post-highlight');
                    setTimeout(() => card.classList.remove('post-highlight'), 2600);
                }));
            } else {
                app.showCustomPopup('error', 'القصيدة مش موجودة', 'يمكن الرابط قديم أو القصيدة اتحذفت.');
            }
        }

        app.observeViews();
        app.loadViews();
        app.syncFavLabels();

        // التعليقات اللي كانت مفتوحة تفضل مفتوحة، والمكان مايتنطش
        openCommentSections.forEach(id => {
            const m = String(id).match(/^comments-feed-(.+)$/);
            const sect = document.getElementById(id);
            if (m && sect) { sect.classList.add('open'); app.loadComments(m[1], 'feed'); }
        });
        if (app._pendingRestore === undefined && keepScroll > 0) {
            requestAnimationFrame(() => window.scrollTo(0, keepScroll));
        }

        // لو رجعنا بالزر للرئيسية، نرجّع المكان بعد ما القصايد تترسم
        if (app._pendingRestore !== undefined) {
            const restoreTo = app._pendingRestore;
            app._pendingRestore = undefined;
            // بنرجّع المكان أكتر من مرة: الصفحة بترسم على مراحل والكروت بتاخد ارتفاعها
            // بعدين، فالتمريرة الواحدة كانت بترجع لأول الصفحة
            const put = () => { try { window.scrollTo(0, restoreTo); } catch (e) {} };
            requestAnimationFrame(() => requestAnimationFrame(put));
            setTimeout(put, 220);
            setTimeout(put, 600);
        }
    },

    // عدد القراءات: كل حساب بيتحسب مرة واحدة بس لكل قصيدة، مربوط بالـ uid
    // القارئ بيتحسب مرة واحدة بس: المفتاح هو uid بتاعه، فمهما فتح القصيدة تاني
    // بيفضل قارئ واحد. المفاتيح اللي مش uid (بقايا تجارب قديمة) وحسابات التجربة
    // مش بتتحسب. وقراية صاحب القصيدة نفسه بتتحسب زي أي قارئ، مرة واحدة بس.
    viewCount(v) {
        if (v == null) return 0;
        if (typeof v === 'number') return v;
        if (typeof v !== 'object') return 0;
        const test = app.TEST_UIDS || [];
        const u = v.u || {};
        let n = 0;
        Object.keys(u).forEach((uid) => {
            if (!u[uid]) return;
            if (String(uid).length < 20) return;
            if (test.indexOf(uid) !== -1) return;
            n++;
        });
        return n;
    },
    countView(postId) {
        if (!postId) return;
        const me = app.currentUser;
        if (!me || !me.uid) return;
        const post = app.findPost(postId)
            || (app.allPostsStatic || []).filter((x) => x.id === postId)[0]
            || (app._profilePosts || []).filter((x) => x.id === postId)[0];
        // القصيدة اللي مش معروفة لسه: منعدّهاش، أحسن ما نعدّ قراءة مش حقيقية
        if (!post) return;
        // مرة واحدة في الجلسة دي عشان مش نكتب نفس الحاجة كل ما القصيدة تظهر
        app._viewedNow = app._viewedNow || {};
        if (app._viewedNow[postId]) return;
        app._viewedNow[postId] = true;
        db.ref('views/' + postId + '/u/' + me.uid).set(true).then(() => app.loadViews()).catch(() => {});
    },
    observeViews() {
        if (!('IntersectionObserver' in window)) return;
        try { if (app._viewObserver) app._viewObserver.disconnect(); } catch(e) {}
        app._viewObserver = new IntersectionObserver((entries) => {
            entries.forEach(e => {
                if (!e.isIntersecting) return;
                const id = (e.target.id || '').replace('post-card-', '');
                app.countView(id);
                try { app._viewObserver.unobserve(e.target); } catch(err) {}
            });
        }, { threshold: 0.6 });
        document.querySelectorAll('#postsContainer .post-card').forEach(c => app._viewObserver.observe(c));
    },
    loadViews() {
        db.ref('views').once('value').then((snap) => {
            app._views = snap.val() || {};
            document.querySelectorAll('[data-views-for]').forEach(el => {
                el.textContent = app.viewCount(app._views[el.getAttribute('data-views-for')]);
            });
            app.renderMostRead();
        }).catch(() => {});
    },
    renderMostRead() {
        const box = document.getElementById('mostRead');
        if (!box) return;
        const views = app._views || {};
        const list = (app.allPosts || [])
            .map(p => Object.assign({}, p, { views: app.viewCount(views[p.id]) }))
            .filter(p => p.views > 0)
            .sort((a, b) => b.views - a.views)
            .slice(0, 3);
        if (list.length < 2) { box.innerHTML = ''; return; }
        box.innerHTML = '<div class="most-read"><h4><i class="fas fa-eye"></i> الأكثر قراءة</h4>' +
            list.map((p, i) => '<div class="most-read-row" onclick="app.jumpToPost(\'' + p.id + '\')">' +
                '<span class="mr-views">' + (i + 1) + '.</span>' +
                '<span class="mr-title">' + app.escapeHtml(p.title || '') + '<span class="mr-by"> — ' + app.escapeHtml(p.username || '') + '</span></span>' +
                '<span class="mr-views"><i class="fas fa-eye"></i> ' + p.views + '</span>' +
            '</div>').join('') + '</div>';
    },
    jumpToPost(postId) {
        const card = document.getElementById('post-card-' + postId);
        if (!card) return;
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('post-highlight');
        setTimeout(() => card.classList.remove('post-highlight'), 2400);
    },
    // ===== صندوق التفاعلات: يفتح بالضغط المطوّل على الموبايل، ويقفل أول ما تختار أو تدوس برة =====
    bindReactionBoxes() {
        if (app._rxBound) return;
        app._rxBound = true;
        const clearTimer = () => { if (app._rxTimer) { clearTimeout(app._rxTimer); app._rxTimer = null; } };
        document.addEventListener('touchstart', (e) => {
            const box = e.target && e.target.closest ? e.target.closest('.like-btn-container') : null;
            if (!box) { app.closeReactionBoxes(); return; }
            clearTimer();
            app._rxTimer = setTimeout(() => {
                app._rxTimer = null;
                app._rxLongPressed = true;
                app.closeReactionBoxes();
                box.classList.add('open');
                if (navigator.vibrate) { try { navigator.vibrate(10); } catch (err) {} }
            }, 380);
        }, { passive: true });
        document.addEventListener('touchend', clearTimer);
        document.addEventListener('touchcancel', clearTimer);
        document.addEventListener('touchmove', clearTimer, { passive: true });
        document.addEventListener('click', (e) => {
            if (!e.target || !e.target.closest) { app.closeReactionBoxes(); return; }
            if (!e.target.closest('.like-btn-container')) app.closeReactionBoxes();
        }, true);
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            app.closeReactionBoxes();
            app.closePostPopovers();
            const mv = document.getElementById('mediaViewer');
            if (mv && mv.classList.contains('show')) app.closeMediaViewer();
        });
    },
    closeReactionBoxes() {
        document.querySelectorAll('.like-btn-container.open').forEach(el => el.classList.remove('open'));
    },
    closePostPopovers() {
        const menu = document.getElementById('poemMenu'); if (menu) menu.classList.remove('show');
        const type = document.getElementById('typeSelect'); if (type) type.classList.remove('open');
        const share = document.getElementById('sharePostModal'); if (share) share.classList.remove('active');
    },
    likeButtonTap(postId) {
        if (app._rxLongPressed) { app._rxLongPressed = false; return; }
        app.closeReactionBoxes();
        app.toggleLike(postId, 'like');
    },
    pickReaction(postId, type) {
        app._rxLongPressed = false;
        app.closeReactionBoxes();
        app.toggleLike(postId, type);
    },
    async toggleLike(postId, reactionType = 'like') {
        app.closeReactionBoxes();
        if (!app.currentUser) return;
        const snap = await db.ref(`posts/${postId}/likes`).once('value');
        const likes = snap.val() || {};
        
        if(likes[app.currentUser.uid] && likes[app.currentUser.uid] === reactionType) {
            delete likes[app.currentUser.uid];
        } else {
            likes[app.currentUser.uid] = reactionType;
            const postSnap = await db.ref(`posts/${postId}`).once('value');
            if(postSnap.exists() && postSnap.val().userId !== app.currentUser.uid) {
                const reactNotifId = String(Date.now());
                const reactBody = app.currentUser.username + ' تفاعل مع قصيدتك' + (postSnap.val().title ? ' — «' + postSnap.val().title + '»' : '');
                db.ref(`notifications/${postSnap.val().userId}/${reactNotifId}`).set({
                    type: reactionType, fromUser: app.currentUser.username, postId: postId, postTitle: postSnap.val().title || '', read: false, createdAt: new Date().toISOString()
                }).then(() => app.pushNotify(postSnap.val().userId, { notificationId: reactNotifId, body: reactBody })).catch(() => {});
            }
        }
        const likesCount = Object.keys(likes).length;
        await db.ref(`posts/${postId}`).update({ likes, likesCount: likesCount });
        app.applyLocalLikes(postId, likes, likesCount);
        // التحديث في مكانه؛ إعادة الرسم بس لو الكارت مش موجود في الصفحة الحالية
        if (!app.updatePostLikesInPlace(postId, likes, likesCount)) app.repaintPosts();
    },

    async openShareModal(postId) {
        let post = app.findPost(postId);
        if (!post) {
            try { const snap = await db.ref('posts/' + postId).once('value'); post = snap.exists() ? { id: postId, ...snap.val() } : null; } catch (e) {}
        }
        if (!post) return;
        
        const container = document.getElementById('shareOptionsContainer');
        container.innerHTML = `
            <div class="share-option-item" onclick="app.sharePoemNative('${postId}')">
                <i class="fas fa-share-nodes"></i> مشاركة عبر واتساب أو أي تطبيق
            </div>
            <div class="share-option-item" onclick="app.copyPoemLink('${postId}')">
                <i class="fas fa-link"></i> نسخ رابط القصيدة
            </div>
            <div class="share-option-item" onclick="app.shareAsImage('${postId}')">
                <i class="fas fa-image"></i> مشاركة القصيدة كصورة جمالية
            </div>
            <div class="share-option-item" onclick="app.copyPostLink('${postId}')">
                <i class="fas fa-copy"></i> نسخ نص القصيدة بالكامل
            </div>
        `;
        document.getElementById('sharePostModal').classList.add('active');
    },

    sharePostUrl(postId) { return 'https://ash3ari.vercel.app/p/' + postId; },

    sharePoemNative(postId) {
        const post = app.findPost(postId);
        const url = app.sharePostUrl(postId);
        document.getElementById('sharePostModal').classList.remove('active');
        const title = (post && post.title) || 'قصيدة';
        const author = (post && post.username) || 'شاعر';
        const content = (post && post.content) || '';
        if (navigator.share) {
            navigator.share({ title: title, text: `قصيدة: ${title}\nللشاعر: ${author}\n\n${content}`, url: url }).catch(() => {});
        } else {
            app.copyPoemLink(postId);
        }
    },

    // «نسخ» في قائمة النقط التلاتة: بينسخ لينك القصيدة ويطلّع رسالة صغيرة
    async copyPostLinkToast(postId) {
        const menu = document.getElementById('poemMenu');
        if (menu) menu.classList.remove('show');
        const url = app.sharePostUrl(postId);
        let ok = false;
        try { await navigator.clipboard.writeText(url); ok = true; } catch (e) { ok = false; }
        if (!ok) {
            // طريقة قديمة بتشتغل على متصفحات من غير clipboard API
            try {
                const ta = document.createElement('textarea');
                ta.value = url;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.top = '-1000px';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                ta.setSelectionRange(0, url.length);
                ok = document.execCommand('copy');
                ta.remove();
            } catch (e) { ok = false; }
        }
        app.toast(ok ? 'اتنسخ لينك القصيدة' : 'مش قادر أنسخ، اللينك: ' + url);
    },
    // تنزيل صورة على الجهاز (بتستخدمها قائمة عارض الصور)
    imageFileName(src) {
        let name = 'ash3ari.jpg';
        try {
            const clean = String(src).split('?')[0].split('#')[0];
            const last = decodeURIComponent(clean.substring(clean.lastIndexOf('/') + 1));
            if (last && /\.(jpe?g|png|webp|gif|avif)$/i.test(last)) name = last;
            else if (last && last.indexOf('.') === -1) name = last + '.jpg';
        } catch (e) {}
        return name;
    },
    async downloadImage(src) {
        if (!src) return;
        const name = app.imageFileName(src);
        app.toast('بننزّل الصورة...');
        try {
            const r = await fetch(src, { mode: 'cors' });
            if (!r.ok) throw new Error('http ' + r.status);
            const blob = await r.blob();
            const url = URL.createObjectURL(blob);
            const a2 = document.createElement('a');
            a2.href = url;
            a2.download = name;
            a2.rel = 'noopener';
            document.body.appendChild(a2);
            a2.click();
            a2.remove();
            setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 8000);
            app.toast('اتنزلت الصورة');
        } catch (e) {
            try { window.open(src, '_blank'); } catch (err) {}
            app.toast('لو مش اتنزلت، اضغط مطوّل على الصورة واختار حفظ');
        }
    },
    // ============ إخفاء منشورات من الفيد (محفوظ لحسابه) ============
    listenFeedPrefs() {
        if (!app.currentUser) return;
        if (app._feedPrefsRef) { try { app._feedPrefsRef.off(); } catch (e) {} }
        app._feedPrefsRef = db.ref('users/' + app.currentUser.uid + '/feedPrefs');
        app._feedPrefsRef.on('value', (snap) => {
            app._feedPrefs = snap.val() || {};
            if (app._currentPage === 'home') app.renderPosts();
        });
    },
    async hidePostsFrom(uid) {
        const menu = document.getElementById('poemMenu');
        if (menu) menu.classList.remove('show');
        if (!uid || !app.currentUser) return;
        try {
            await db.ref('users/' + app.currentUser.uid + '/feedPrefs/hiddenUsers/' + uid).set(true);
            app.toast('اتخفت منشوراته من الفيد');
        } catch (e) { app.failAction('الإخفاء ماحصلش', e); }
    },
    shareFromMenu(postId) {
        const menu = document.getElementById('poemMenu');
        if (menu) menu.classList.remove('show');
        app.openShareModal(postId);
    },
    // إخفاء قصيدة واحدة بس من الفيد
    async hideSinglePost(postId) {
        const menu = document.getElementById('poemMenu');
        if (menu) menu.classList.remove('show');
        if (!postId || !app.currentUser) return;
        try {
            await db.ref('users/' + app.currentUser.uid + '/feedPrefs/hiddenPosts/' + postId).set(true);
            app.toast('اتخفت القصيدة من الفيد');
        } catch (e) { app.failAction('الإخفاء ماحصلش', e); }
    },
    async hideFriendsPosts() {
        const menu = document.getElementById('poemMenu');
        if (menu) menu.classList.remove('show');
        if (!app.currentUser) return;
        try {
            await db.ref('users/' + app.currentUser.uid + '/feedPrefs/hideFriends').set(true);
            app.toast('اتخفت منشورات الأصدقاء من الفيد');
        } catch (e) { app.failAction('الإخفاء ماحصلش', e); }
    },
    async clearFeedHidden() {
        if (!app.currentUser) return;
        try {
            await db.ref('users/' + app.currentUser.uid + '/feedPrefs').remove();
            app.toast('رجعت المنشورات المخفية');
        } catch (e) { app.failAction('ماحصلش', e); }
    },
    async copyPoemLink(postId) {
        document.getElementById('sharePostModal').classList.remove('active');
        const url = app.sharePostUrl(postId);
        try {
            await navigator.clipboard.writeText(url);
            app.showCustomPopup('success', 'تم نسخ الرابط', 'الصق الرابط في واتساب أو فيسبوك، وهيظهر بعنوان القصيدة وصورتها.');
        } catch (e) {
            app.showCustomPopup('error', 'رابط القصيدة', url);
        }
    },

    async copyPostLink(postId) {
        const post = app.findPost(postId);
        if (!post) return;
        try {
            await navigator.clipboard.writeText(`قصيدة: ${post.title}\nللشاعر: ${post.username}\n\n${post.content}\n\n${app.sharePostUrl(postId)}`);
            app.showCustomPopup('success', 'تم النسخ', 'اتنسخ نص القصيدة ومعاه رابطها بالكامل.');
        } catch(e) {
            app.showCustomPopup('error', 'فشل النسخ', 'تعذر النسخ التلقائي للنص');
        }
    },

    // ============ نشر قصيدة جديدة ============
    openAddPostModal() {
        app._editingPostId = null;
        app._tagToken = '';
        app._tagQuery = '';
        app._tagPickerManual = false;
        const btn = document.getElementById('publishBtn');
        if (btn) { btn.textContent = 'نشر'; btn.disabled = true; }
        const head = document.getElementById('cmpHeadTitle');
        if (head) head.textContent = 'إنشاء منشور';
        const picker = document.getElementById('tagPicker');
        if (picker) picker.classList.remove('show');
        app.cmpFillMe();
        document.getElementById('addPostModal').classList.add('active');
        document.body.classList.add('composer-open');
        app.ovPush('composer');
        app.cmpAutoGrow();
        app.cmpSyncPublish();
        setTimeout(() => { const t = document.getElementById('postTitle'); if (t) t.focus(); }, 150);
    },
    // صورة الحساب واسمه في أول المحرر
    cmpFillMe() {
        const me = app.currentUser || {};
        const img = document.getElementById('cmpAvatar');
        const name = document.getElementById('cmpName');
        if (img) img.src = me.profileImage || 'logo-mark.png';
        if (name) name.textContent = me.username || 'أنت';
    },
    // مربع الكتابة بيكبر مع الكلام، لحد نص الشاشة تقريباً
    cmpAutoGrow() {
        const ta = document.getElementById('postContent');
        if (!ta) return;
        ta.style.height = 'auto';
        const cap = Math.round(window.innerHeight * 0.45);
        ta.style.height = Math.max(150, Math.min(ta.scrollHeight, cap)) + 'px';
    },
    // زر النشر مايشتغلش غير لما العنوان والأبيات يتكتبوا
    cmpSyncPublish() {
        const btn = document.getElementById('publishBtn');
        if (!btn) return;
        const t = String((document.getElementById('postTitle') || {}).value || '').trim();
        const c = String((document.getElementById('postContent') || {}).value || '').trim();
        btn.disabled = !(t && c);
    },
    // كتابة الإشارة جوّه النص: أول حروف من اسم صاحبك بتفتح لستة الأصدقاء
    cmpInput() {
        app.cmpAutoGrow();
        app.cmpSyncPublish();
        const ta = document.getElementById('postContent');
        const picker = document.getElementById('tagPicker');
        if (!ta || !picker) return;
        const caret = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
        const before = ta.value.slice(0, caret);
        const m = before.match(/([^\s\n@]{2,})$/);
        const token = m ? m[1] : '';
        app._tagToken = token;
        if (token && Object.keys(app._friends || {}).length) {
            app._tagQuery = token;
            app.renderTagPicker();
            const list = document.getElementById('tagList');
            const has = !!(list && list.querySelector('.tag-item'));
            if (has) picker.classList.add('show');
            else if (!app._tagPickerManual) picker.classList.remove('show');
        } else if (!app._tagPickerManual) {
            picker.classList.remove('show');
        }
    },
    poemMenu(ev, postId) {
        const menu = document.getElementById('poemMenu');
        if (!menu) return;
        // «نسخ» لأي قصيدة، والإخفاء لأي قصيدة مش بتاعتك، والتعديل والحذف لصاحبها بس
        const post = app.findPost(postId) || {};
        const mine = !!(app.currentUser && post.userId === app.currentUser.uid);
        const authorName = app.escapeHtml(post.username || 'صاحب القصيدة');
        const hideBtn = (!mine && post.userId)
            ? '<button data-hide-uid="' + post.userId + '" onclick="app.hidePostsFrom(this.getAttribute(\'data-hide-uid\'))"><i class="fas fa-eye-slash"></i> إخفاء المنشورات من ' + authorName + '</button>'
            : '';
        const shareBtn = '<button onclick="app.shareFromMenu(\'' + postId + '\')"><i class="fas fa-share-nodes"></i> مشاركة</button>';
        const hideOneBtn = (!mine && postId)
            ? '<button onclick="app.hideSinglePost(\'' + postId + '\')"><i class="fas fa-eye-slash"></i> إخفاء القصيدة دي بس</button>'
            : '';
        menu.innerHTML = '<button onclick="app.copyPostLinkToast(\'' + postId + '\')"><i class="fas fa-link"></i> نسخ</button>' +
            shareBtn +
            hideOneBtn +
            hideBtn +
            (mine ? '' : '<button onclick="app.hideFriendsPosts()"><i class="fas fa-user-group"></i> إخفاء المنشورات من الأصدقاء</button>') +
            (mine ? '<button onclick="app.editPost(\'' + postId + '\')"><i class="fas fa-pen"></i> تعديل القصيدة</button>' +
                '<button class="danger" onclick="app.confirmDeletePost(\'' + postId + '\')"><i class="fas fa-trash-can"></i> حذف القصيدة</button>' : '');
        const r = (ev.currentTarget || ev.target).getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(window.innerWidth - 150, r.right - 140)) + 'px';
        menu.style.top = Math.min(window.innerHeight - 240, r.bottom + 6) + 'px';
        menu.classList.add('show');
        app.ovPush('poemmenu');
        const close = (e) => { if (!menu.contains(e.target)) { menu.classList.remove('show'); document.removeEventListener('click', close, true); } };
        setTimeout(() => document.addEventListener('click', close, true), 10);
    },
    async editPost(postId) {
        document.getElementById('poemMenu').classList.remove('show');
        let post = app.findPost(postId);
        if (!post) {
            try { const snap = await db.ref('posts/' + postId).once('value'); post = snap.val() ? Object.assign({ id: postId }, snap.val()) : null; } catch (e) { post = null; }
        }
        if (!post) { app.showCustomPopup('error', 'القصيدة مش موجودة', 'ممكن تكون اتحذفت. حدّث الصفحة وجرب تاني.'); return; }
        app._editingPostId = postId;
        app.openAddPostModal();
        app._editingPostId = postId;
        document.getElementById('postTitle').value = post.title || '';
        document.getElementById('postContent').value = post.content || '';
        app._postTags = Object.assign({}, post.tagged || {});
        app.renderTagChips();
        const typeSel = document.getElementById('postType');
        if (typeSel && post.type) {
            typeSel.value = post.type;
            const opt = document.querySelector('#typeMenu .type-opt[data-value="' + post.type + '"]');
            if (opt) app.pickType(opt);
        }
        const imgSrc = post.imageUrl || post.image || '';
        app.uploadedPostImageBase64 = '';
        const box = document.getElementById('imgPick');
        const img = document.getElementById('postImgPreview');
        if (imgSrc && img) { img.src = imgSrc; if (box) box.classList.add('has-img'); }
        else if (box) box.classList.remove('has-img');
        const btn = document.getElementById('publishBtn');
        if (btn) { btn.textContent = 'حفظ'; btn.disabled = false; }
        const head = document.getElementById('cmpHeadTitle');
        if (head) head.textContent = 'تعديل القصيدة';
        app.cmpFillMe();
        app.cmpAutoGrow();
        app.cmpSyncPublish();
    },
    topSearch() {
        const input = document.getElementById('topSearchInput');
        const q = (input && input.value || '').trim();
        app.navigate('search');
        app.switchSearchTab('verse');
        const verse = document.getElementById('verseSearch');
        if (verse) verse.value = q;
        if (q) app.performSearch();
    },
    closeAddPostModal() {
        document.getElementById('addPostModal').classList.remove('active');
        document.body.classList.remove('composer-open');
        app.ovPop('composer');
        document.getElementById('postTitle').value = '';
        document.getElementById('postContent').value = '';
        app._postTags = {};
        app._tagToken = '';
        app._tagQuery = '';
        app._tagPickerManual = false;
        app.renderTagChips();
        const tp = document.getElementById('tagPicker'); if (tp) tp.classList.remove('show');
        const list = document.getElementById('tagList'); if (list) list.innerHTML = '';
        const ta = document.getElementById('postContent'); if (ta) ta.style.height = '';
        const btn = document.getElementById('publishBtn');
        if (btn) { btn.textContent = 'نشر'; btn.disabled = true; }
        const head = document.getElementById('cmpHeadTitle'); if (head) head.textContent = 'إنشاء منشور';
        app.clearPostImage();
    },
    async previewPostImage(input) {
        if (!input.files || !input.files[0]) return;
        const box = document.getElementById('imgPick');
        const img = document.getElementById('postImgPreview');
        app.imageProcessing = true;
        if (box) box.classList.add('loading');
        try {
            app.uploadedPostImageBase64 = await app.compressImage(input.files[0], 1400, 0.82);
            if (img) img.src = app.uploadedPostImageBase64;
            if (box) box.classList.add('has-img');
        } catch (e) {
            app.uploadedPostImageBase64 = '';
            app.showCustomPopup('error', 'صورة غير مقروءة', 'تعذر قراءة الصورة، جرّب صورة أخرى.');
        }
        if (box) box.classList.remove('loading');
        app.imageProcessing = false;
    },
    // ============ الإشارة لأصدقاء في المنشور ============
    async openTagPicker() {
        app._postTags = app._postTags || {};
        if (!app._friends && app.currentUser) {
            try { const fs = await db.ref('friends/' + app.currentUser.uid).once('value'); app._friends = fs.val() || {}; } catch (e) { app._friends = {}; }
        }
        app._tagPickerManual = true;
        app._tagQuery = '';
        app._tagToken = '';
        const picker = document.getElementById('tagPicker');
        if (picker) picker.classList.toggle('show');
        app.renderTagPicker();
    },
    renderTagPicker() {
        const list = document.getElementById('tagList');
        if (!list) return;
        const q = String(app._tagQuery || '').trim().toLowerCase();
        const friends = app._friends || {};
        const rows = Object.keys(friends).map(uid => ({ uid: uid, name: String((friends[uid] || {}).name || ''), image: (friends[uid] || {}).image || '' }))
            .filter(f => f.name && (!q || f.name.toLowerCase().indexOf(q) !== -1));
        if (!rows.length) {
            list.innerHTML = '<div class="tag-empty">' + (Object.keys(friends).length ? 'مفيش اسم بالشكل ده.' : 'لسه مفيش أصدقاء. ابعت طلب صداقة الأول.') + '</div>';
            return;
        }
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzAiIGhlaWdodD0iMzAiIHZpZXdib3g9IjAgMCAzMCAzMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIxNSIgY3k9IjE1IiByPSIxNSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        list.innerHTML = rows.slice(0, 40).map(f =>
            '<div class="tag-item" onclick="app.pickTag(\'' + f.uid + '\')">' +
                '<img src="' + app.escapeHtml(f.image || dImg) + '" alt="" onerror="this.src=\'' + dImg + '\'">' +
                '<span>' + app.escapeHtml(f.name) + '</span>' +
            '</div>').join('');
    },
    pickTag(uid) {
        const f = (app._friends || {})[uid] || {};
        const name = String(f.name || '').trim();
        if (!uid || !name) return;
        app._postTags = app._postTags || {};
        app._postTags[uid] = name;
        const ta = document.getElementById('postContent');
        if (ta) {
            const tag = '@' + name + ' ';
            const at = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
            const before = ta.value.slice(0, at);
            const after = ta.value.slice(at);
            const token = app._tagToken || '';
            if (token && before.slice(-token.length) === token) {
                // الاسم اللي كان بيتكتب بيتحوّل للاسم الكامل في مكانه
                const cut = before.length - token.length;
                const pad = (cut > 0 && !/\s$/.test(before.slice(0, cut))) ? ' ' : '';
                const insert = pad + tag;
                ta.value = before.slice(0, cut) + insert + after;
                const caret = cut + insert.length;
                ta.focus();
                ta.selectionStart = ta.selectionEnd = caret;
            } else if (ta.value.indexOf('@' + name) === -1) {
                const pad = (before && !/\s$/.test(before)) ? ' ' : '';
                ta.value = before + pad + tag + after;
                const caret = (before + pad + tag).length;
                ta.focus();
                ta.selectionStart = ta.selectionEnd = caret;
            }
        }
        app._tagToken = '';
        app._tagQuery = '';
        app._tagPickerManual = false;
        const picker = document.getElementById('tagPicker');
        if (picker) picker.classList.remove('show');
        app.renderTagChips();
        app.cmpAutoGrow();
        app.cmpSyncPublish();
    },
    removeTag(uid) {
        if (app._postTags) delete app._postTags[uid];
        app.renderTagChips();
    },
    renderTagChips() {
        const box = document.getElementById('tagChips');
        if (!box) return;
        const tags = app._postTags || {};
        box.innerHTML = Object.keys(tags).map(uid =>
            '<span class="tag-chip">' + app.escapeHtml(tags[uid]) +
            '<button type="button" onclick="app.removeTag(\'' + uid + '\')" aria-label="شيل">×</button></span>').join('');
    },
    // النص مع إبراز الأسماء اللي اتشار ليها
    postContentHtml(p) {
        let html = app.escapeHtml(p && p.content != null ? p.content : '');
        const tagged = (p && p.tagged) || {};
        Object.keys(tagged).forEach(uid => {
            const name = String(tagged[uid] || '').trim();
            if (!name) return;
            const needle = app.escapeHtml('@' + name);
            // زي فيسبوك: الاسم نفسه هو اللي بيتلوّن، من غير علامة @ ولا إطار
            const chip = '<span class="mention" onclick="event.stopPropagation();app.openPoet(\'' + uid + '\')">' + app.escapeHtml(name) + '</span>';
            html = html.split(needle).join(chip);
        });
        return html;
    },
    async publishPost() {
        const title = document.getElementById('postTitle').value.trim();
        const type = document.getElementById('postType').value;
        const content = document.getElementById('postContent').value.trim();
        if (app.imageProcessing) {
            app.showCustomPopup('error', 'لحظة من فضلك', 'جاري تجهيز الصورة وضغطها، انتظر ثانية ثم اضغط نشر.');
            return;
        }
        if(!title || !content) {
            app.showCustomPopup('error', 'بيانات ناقصة', 'يرجى إدخال عنوان القصيدة وأبياتها أولاً');
            return;
        }
        try {
            let imageFields = { image: '', imageUrl: '', imagePublicId: '' };
            if (app.uploadedPostImageBase64) {
                const blob = await app.dataUrlToBlob(app.uploadedPostImageBase64);
                const uploaded = blob ? await app.uploadPhoto(blob) : null;
                if (uploaded) {
                    imageFields = { image: '', imageUrl: app.cdnUrl(uploaded.url, 1000), imagePublicId: uploaded.publicId };
                } else {
                    // لو رفع الصورة فشل لأي سبب: نحفظها في قاعدة البيانات زي الأول، والنشر مايتوقفش
                    imageFields = { image: app.uploadedPostImageBase64, imageUrl: '', imagePublicId: '' };
                }
            }
            if (app._editingPostId) {
                const upd = { title: title, type: type, content: content, tagged: (app._postTags && Object.keys(app._postTags).length) ? app._postTags : null, editedAt: Date.now() };
                if (imageFields.imageUrl) { upd.imageUrl = imageFields.imageUrl; upd.image = ''; upd.imagePublicId = imageFields.imagePublicId || ''; }
                await db.ref('posts/' + app._editingPostId).update(upd);
                app._editingPostId = null;
                app.closeAddPostModal();
                app.showCustomPopup('success', 'تم التعديل', 'تم حفظ تعديلات القصيدة.');
                if (app._currentPage === 'profile') app.loadProfile();
                if (app._currentPage === 'home') app.loadPosts();
                return;
            }
            const newPostRef = db.ref('posts').push();
            await newPostRef.set({
                userId: app.currentUser.uid,
                username: app.currentUser.username,
                userImage: app.currentUser.profileImage || '',
                title: title,
                type: type,
                content: content,
                tagged: (app._postTags && Object.keys(app._postTags).length) ? app._postTags : null,
                ...imageFields,
                likesCount: 0,
                commentsCount: 0,
                timestamp: firebase.database.ServerValue.TIMESTAMP
            });
            const taggedUids = Object.keys(app._postTags || {}).filter(u => u && u !== app.currentUser.uid);
            app.closeAddPostModal();
            if (taggedUids.length) app.notifyPostMention(newPostRef.key, title, taggedUids);
            app.showCustomPopup('success', 'تم النشر', 'تم نشر قصيدتك بنجاح في الديوان العام!');
        } catch(e) {
            app.showCustomPopup('error', 'خطأ', 'فشل نشر القصيدة، يرجى المحاولة لاحقاً');
        }
    },

    // ============ التعليقات والردود ============
    // نفس البلوك بيستخدم في الفيد وفي صفحة الحساب وفي صفحة الشاعر، عشان مايبقاش فيه نسختين يتفرقوا.
    commentsSectionHtml(postId, scope) {
        scope = scope || 'feed';
        const sortMode = app._commentSort || 'relevant';
        return '<div class="comments-section" id="comments-' + scope + '-' + postId + '">' +
                    '<div class="comments-sort">' +
                        '<button class="' + (sortMode !== 'newest' ? 'active' : '') + '" onclick="app.setCommentSort(\'relevant\',\'' + postId + '\',\'' + scope + '\')">الأكثر ملاءمة</button>' +
                        '<button class="' + (sortMode === 'newest' ? 'active' : '') + '" onclick="app.setCommentSort(\'newest\',\'' + postId + '\',\'' + scope + '\')">الأحدث أولاً</button>' +
                    '</div>' +
                    '<div class="comments-list" id="commentsList-' + scope + '-' + postId + '"></div>' +
                    '<div class="reply-chip" id="replyChip-' + scope + '-' + postId + '"></div>' +
                    '<div class="mention-pick" id="mentionPick-' + scope + '-' + postId + '"></div>' +
                    '<div class="comment-input-wrap">' +
                        '<input type="text" enterkeyhint="send" id="commentInput-' + scope + '-' + postId + '" placeholder="اكتب ردك... واكتب @ لإشارة صاحب">' +
                        '<button onclick="app.addComment(\'' + postId + '\',\'' + scope + '\')"><i class="fas fa-paper-plane"></i></button>' +
                    '</div>' +
                '</div>';
    },
    toggleComments(postId, scope) {
        // التعليقات بقت تفتح في شاشة كاملة زي فيسبوك، مش تحت المنشور
        app.openCommentsOverlay(postId);
    },
    openCommentsOverlay(postId) {
        const p = app.findPost(postId);
        if (!p) return;
        app._ovPostId = postId;
        app._ovFrom = app._currentPage === 'comments' ? (app._ovFrom || 'home') : app._currentPage;
        const postEl = document.getElementById('ovPost');
        if (postEl) postEl.innerHTML = app.postCardHtml(p, 'overlay', { overlay: true });
        const listEl = document.getElementById('ovComments');
        if (listEl) listEl.innerHTML = app.commentsSectionHtml(postId, 'overlay');
        const cnt = document.getElementById('ovCount');
        if (cnt) cnt.textContent = String(p.commentsCount || (p.comments ? Object.keys(p.comments).length : 0));
        app.navigate('comments');
        const sc = document.getElementById('ovScroll');
        if (sc) sc.scrollTop = 0;
        app.loadComments(postId, 'overlay');
        // فتح القصيدة من لينك أو من الشيت بيعدّ قراءة على طول، والرقم بيتحدّث في نفس اللحظة
        app.countView(postId);
    },
    closeCommentsOverlay() {
        const postId = app._ovPostId;
        if (postId) {
            const k = 'overlay:' + postId;
            const ref = (app._commentRefs || {})[k];
            if (ref) { try { ref.ref.off('value', ref.cb); } catch (e) {} delete app._commentRefs[k]; }
        }
        app._ovPostId = null;
        const backY = app._homeScroll || 0;
        if (history.state && history.state.page === 'comments') {
            try { history.replaceState({ page: 'home' }, '', '#home'); } catch (e) {}
        }
        app.navigate('home');
        if (backY > 0) {
            app._pendingRestore = backY;
            // شبكة أمان: لو الرسم اتأخر، بنرجّع المكان بعد ما الصفحة تهدى
            setTimeout(() => {
                if (app._pendingRestore !== undefined) {
                    const y = app._pendingRestore;
                    app._pendingRestore = undefined;
                    try { window.scrollTo(0, y); } catch (e) {}
                    setTimeout(() => { try { window.scrollTo(0, y); } catch (e) {} }, 260);
                }
            }, 600);
        }
    },
    focusOvComposer() {
        const input = document.querySelector('#page-comments .comment-input-wrap input');
        if (input) { input.focus(); input.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    },
    escapeHtml(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    commentTextHtml(text, names) {
        let raw = String(text == null ? '' : text);
        const tokens = [];
        (names || []).filter(Boolean).sort((a, b) => b.length - a.length).forEach(n => {
            const needle = '@' + n;
            if (raw.indexOf(needle) !== -1) {
                const key = '\u0001' + tokens.length + '\u0001';
                tokens.push(n);
                raw = raw.split(needle).join(key);
            }
        });
        let html = app.escapeHtml(raw);
        tokens.forEach((n, i) => {
            const person = (app._people || {})[String(n).toLowerCase()];
            const chip = person
                ? '<span class="mention" onclick="app.openPoet(\'' + person.uid + '\')">' +
                    (person.image ? '<img src="' + app.escapeHtml(person.image) + '" alt="" onerror="this.style.display=\'none\'">' : '<i class="fas fa-user" style="font-size:9px;"></i>') +
                    '@' + app.escapeHtml(n) + '</span>'
                : '<span class="mention">@' + app.escapeHtml(n) + '</span>';
            html = html.split('\u0001' + i + '\u0001').join(chip);
        });
        html = html.replace(/(^|[\s])@([^\s<]{1,30})/g, (m, pre, name) => pre + '<span class="mention">@' + name + '</span>');
        return html.replace(/\n/g, '<br>');
    },
    commentHtml(postId, c, scope, replies) {
        scope = scope || 'feed';
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzAiIGhlaWdodD0iMzAiIHZpZXdCb3g9IjAgMCAzMCAzMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIxNSIgY3k9IjE1IiByPSIxNSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        const thread = (replies && replies.length) ? '<div class="comment-thread">' + replies.map(r => app.replyRow(postId, r, scope)).join('') + '</div>' : '';
        return '<div class="comment-wrapper" id="comment-' + scope + '-' + c.id + '">' +
            '<div class="comment-main">' +
                '<img src="' + app.escapeHtml(app.liveImage(c.userId, c.userImage) || dImg) + '" class="comment-img" loading="lazy" decoding="async" onclick="app.openPoet(\'' + (c.userId || '') + '\')" onerror="this.src=\'' + dImg + '\'">' +
                '<div class="comment-bubble">' +
                    '<div class="comment-username" onclick="app.openPoet(\'' + (c.userId || '') + '\')"><span>' + app.escapeHtml(app.liveName(c.userId, c.username)) + '</span>' + app.verifiedBadgeHtml(c.userId, c.verified) + '</div>' +
                    '<div class="comment-text" id="ctext-' + scope + '-' + c.id + '">' + app.commentTextHtml(c.text, c.mentionNames) + '</div>' +
                    app.commentActionsHtml(postId, c, scope) +
                    thread +
                '</div>' +
            '</div>' +
        '</div>';
    },
    setCommentSort(mode, postId, scope) {
        app._commentSort = mode;
        const sect = document.getElementById('comments-' + scope + '-' + postId);
        if (sect) {
            const buttons = sect.querySelectorAll('.comments-sort button');
            if (buttons[0]) buttons[0].classList.toggle('active', mode !== 'newest');
            if (buttons[1]) buttons[1].classList.toggle('active', mode === 'newest');
        }
        app.loadComments(postId, scope);
    },
    reactionEmoji(type) {
        return ({ like: '👍', love: '❤️', support: '🤝', haha: '😆', wow: '😮', sad: '😢' })[type] || '👍';
    },
    commentActionsHtml(postId, c, scope) {
        const me = app.currentUser ? app.currentUser.uid : '';
        const mine = !!me && c.userId === me;
        const myReaction = (c.likes && c.likes[me]) || '';
        const count = Number(c.likesCount || 0);
        let html = '<div class="comment-actions">';
        html += '<button class="ca-react' + (myReaction ? ' on' : '') + '" onclick="app.openCommentReactions(this,\'' + postId + '\',\'' + c.id + '\',\'' + scope + '\')">' +
            app.reactionEmoji(myReaction) + ' تفاعل' + (count ? ' <span class="ca-count">' + count + '</span>' : '') + '</button>';
        html += '<button onclick="app.startReply(\'' + postId + '\',\'' + c.id + '\',\'' + scope + '\')"><i class="fas fa-comment"></i> رد</button>';
        if (mine) {
            html += '<button onclick="app.startCommentEdit(\'' + postId + '\',\'' + c.id + '\',\'' + scope + '\')">تعديل</button>';
            html += '<button onclick="app.confirmDeleteComment(\'' + postId + '\',\'' + c.id + '\',\'' + scope + '\')">حذف</button>';
        }
        html += '<span class="c-time">' + app.notifTime(c.createdAt) + (c.updatedAt ? ' • تم التعديل' : '') + '</span>';
        return html + '</div>';
    },
    openCommentReactions(btn, postId, commentId, scope) {
        app.closeReactionPopover();
        const pop = document.createElement('div');
        pop.id = 'reactionPopover';
        pop.className = 'reaction-pop';
        pop.innerHTML = ['like', 'love', 'support', 'haha', 'wow', 'sad'].map(t =>
            '<button onclick="app.reactToComment(\'' + postId + '\',\'' + commentId + '\',\'' + scope + '\',\'' + t + '\')">' + app.reactionEmoji(t) + '</button>').join('');
        document.body.appendChild(pop);
        const r = btn.getBoundingClientRect();
        pop.style.top = Math.max(8, Math.round(r.top - 52)) + 'px';
        pop.style.left = Math.max(8, Math.min(Math.round(r.left), window.innerWidth - 250)) + 'px';
        pop.classList.add('show');
        setTimeout(() => { document.addEventListener('click', app.closeReactionPopover, { once: true }); }, 10);
    },
    closeReactionPopover() {
        const pop = document.getElementById('reactionPopover');
        if (pop) pop.remove();
    },
    async reactToComment(postId, commentId, scope, type) {
        app.closeReactionPopover();
        if (!app.currentUser) return;
        const me = app.currentUser.uid;
        const ref = db.ref('posts/' + postId + '/comments/' + commentId);
        let c = null;
        try { const snap = await ref.once('value'); c = snap.val(); } catch(e) {}
        if (!c) return;
        const likes = Object.assign({}, c.likes || {});
        if (likes[me] === type) delete likes[me]; else likes[me] = type;
        try { await ref.update({ likes: likes, likesCount: Object.keys(likes).length }); } catch(e) { app.failAction('التفاعل ماتسجّلش', e); return; }
        if (likes[me] && c.userId && c.userId !== me) app.notifyCommentReaction(postId, c, commentId);
    },
    async notifyCommentReaction(postId, c, commentId) {
        const me = app.currentUser;
        if (!me || !c.userId || c.userId === me.uid) return;
        const post = app.findPost(postId) || {};
        const now = new Date().toISOString();
        const nid = Date.now() + '-cl-' + me.uid.slice(-4);
        const rec = { type: 'comment_like', fromUser: me.username || '', postId: postId, postTitle: post.title || '', commentId: commentId, read: false, createdAt: now };
        try { await db.ref('notifications/' + c.userId + '/' + nid).set(rec); } catch(e) { return; }
        app.pushNotify(c.userId, { notificationId: nid, body: (me.username || '') + ' تفاعل مع تعليقك' + (post.title ? ' — «' + post.title + '»' : '') });
    },
    startCommentEdit(postId, commentId, scope) {
        const k = scope + ':' + postId;
        const c = (app._commentIndex && app._commentIndex[k]) ? app._commentIndex[k][commentId] : null;
        if (!c || !app.currentUser || c.userId !== app.currentUser.uid) return;
        const box = document.getElementById('ctext-' + scope + '-' + commentId);
        if (!box || box.dataset.editing === '1') return;
        box.dataset.editing = '1';
        box.innerHTML = '<input class="comment-edit-input" id="cedit-' + scope + '-' + commentId + '" value="' + app.escapeHtml(c.text || '') + '">' +
            '<div class="comment-edit-actions">' +
                '<button onclick="app.saveCommentEdit(\'' + postId + '\',\'' + commentId + '\',\'' + scope + '\')">حفظ</button>' +
                '<button class="ghost" onclick="app.cancelCommentEdit(\'' + postId + '\',\'' + commentId + '\',\'' + scope + '\')">إلغاء</button>' +
            '</div>';
        const inp = document.getElementById('cedit-' + scope + '-' + commentId);
        if (inp) { inp.focus(); try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch(e) {} }
    },
    cancelCommentEdit(postId, commentId, scope) {
        const k = scope + ':' + postId;
        const c = (app._commentIndex && app._commentIndex[k]) ? app._commentIndex[k][commentId] : null;
        const box = document.getElementById('ctext-' + scope + '-' + commentId);
        if (!box) return;
        box.dataset.editing = '';
        box.innerHTML = app.commentTextHtml(c ? c.text : '', c ? c.mentionNames : []);
    },
    async saveCommentEdit(postId, commentId, scope) {
        const k = scope + ':' + postId;
        const c = (app._commentIndex && app._commentIndex[k]) ? app._commentIndex[k][commentId] : null;
        if (!c || !app.currentUser || c.userId !== app.currentUser.uid) return;
        const inp = document.getElementById('cedit-' + scope + '-' + commentId);
        const text = (inp ? inp.value : '').trim();
        if (!text) { app.showCustomPopup('error', 'تعليق فاضي', 'التعليق مش ينفع يكون فاضي.'); return; }
        const mentions = await app.resolveMentions(text);
        const upd = {
            text: text,
            updatedAt: new Date().toISOString(),
            mentions: mentions.ids.length ? mentions.ids : null,
            mentionNames: mentions.names.length ? mentions.names : null
        };
        try { await db.ref('posts/' + postId + '/comments/' + commentId).update(upd); }
        catch(e) { app.showCustomPopup('error', 'ماحصلتش', 'جرّب تعديله تاني بعد لحظة.'); }
    },
    confirmDeleteComment(postId, commentId, scope) {
        const k = scope + ':' + postId;
        const all = (app._commentIndex && app._commentIndex[k]) || {};
        const c = all[commentId];
        if (!c || !app.currentUser || c.userId !== app.currentUser.uid) return;
        const kids = Object.keys(all).filter(id => all[id].parentId === commentId).length;
        app.showCustomPopup('confirm', 'حذف التعليق', kids ? 'هيتحذف التعليق ومعاه ' + kids + ' رد تحته. متأكد؟' : 'هيتحذف التعليق نهائياً. متأكد؟',
            () => app.deleteComment(postId, commentId, scope));
    },
    async deleteComment(postId, commentId, scope) {
        const k = scope + ':' + postId;
        const all = (app._commentIndex && app._commentIndex[k]) || {};
        const c = all[commentId];
        if (!c || !app.currentUser || c.userId !== app.currentUser.uid) return;
        const updates = {};
        updates['posts/' + postId + '/comments/' + commentId] = null;
        Object.keys(all).forEach(id => { if (all[id].parentId === commentId) updates['posts/' + postId + '/comments/' + id] = null; });
        try { await db.ref().update(updates); } catch(e) { app.showCustomPopup('error', 'ماحصلتش', 'جرّب تاني.'); return; }
        try {
            const snap = await db.ref('posts/' + postId + '/comments').once('value');
            await db.ref('posts/' + postId).update({ commentsCount: snap.numChildren() });
        } catch(e) {}
        app.showCustomPopup('success', 'اتحذف', 'التعليق اتشال.');
    },
    replyRow(postId, r, scope) {
        scope = scope || 'feed';
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzAiIGhlaWdodD0iMzAiIHZpZXdCb3g9IjAgMCAzMCAzMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIxNSIgY3k9IjE1IiByPSIxNSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        const answered = (r.replyTo && r.replyTo.name) ? ' <span class="reply-to">↳ ' + app.escapeHtml(r.replyTo.name) + '</span>' : '';
        return '<div class="comment-reply-row" id="comment-' + scope + '-' + r.id + '">' +
            '<img src="' + app.escapeHtml(app.liveImage(r.userId, r.userImage) || dImg) + '" class="comment-img-sm" loading="lazy" decoding="async" onclick="app.openPoet(\'' + (r.userId || '') + '\')" onerror="this.src=\'' + dImg + '\'">' +
            '<div class="comment-reply-body">' +
                '<div class="comment-username" onclick="app.openPoet(\'' + (r.userId || '') + '\')"><span>' + app.escapeHtml(app.liveName(r.userId, r.username)) + answered + '</span>' + app.verifiedBadgeHtml(r.userId, r.verified) + '</div>' +
                '<div class="comment-text" id="ctext-' + scope + '-' + r.id + '">' + app.commentTextHtml(r.text, r.mentionNames) + '</div>' +
                app.commentActionsHtml(postId, r, scope) +
            '</div>' +
        '</div>';
    },
    async loadComments(postId, scope) {
        scope = scope || 'feed';
        app.ensureVerifiedMap();
        const k = scope + ':' + postId;
        if (!app._people && !app._peopleLoading) app._peopleLoading = app.loadPeople();
        if (app._peopleLoading) { try { await app._peopleLoading; } catch(e) {} }
        const ref = db.ref(`posts/${postId}/comments`);
        app._commentRefs = app._commentRefs || {};
        const prev = app._commentRefs[k];
        if (prev) { try { prev.ref.off('value', prev.cb); } catch(e) {} }
        const cb = (snap) => {
            const wrap = document.getElementById('commentsList-' + scope + '-' + postId);
            if (!wrap) return;
            if(!snap.exists()) { wrap.innerHTML = ''; app.renderMentionPick(postId, app.mentionPeopleFor(postId, scope).slice(0, 6), scope); return; }
            const list = []; snap.forEach(c => { list.push({ id: c.key, ...(c.val() || {}) }); });
            list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
            app._commentIndex = app._commentIndex || {};
            const idx = app._commentIndex[k] = {};
            list.forEach(c => { idx[c.id] = c; });
            const kids = {};
            list.filter(c => c.parentId).forEach(c => { (kids[c.parentId] = kids[c.parentId] || []).push(c); });
            const tops = list.filter(c => !c.parentId);
            const me = app.currentUser ? app.currentUser.uid : '';
            const relevance = (c) => {
                const likes = Number(c.likesCount || 0);
                const replies = (kids[c.id] || []).length;
                const mentionsMe = (c.mentions || []).indexOf(me) !== -1 ? 5 : 0;
                const answersMe = (c.replyTo && c.replyTo.uid === me) ? 6 : 0;
                return likes * 3 + replies * 2 + mentionsMe + answersMe;
            };
            if ((app._commentSort || 'relevant') === 'newest') {
                tops.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
            } else {
                tops.sort((a, b) => (relevance(b) - relevance(a)) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
            }
            wrap.innerHTML = tops.map(c => app.commentHtml(postId, c, scope, kids[c.id] || [])).join('');
            if (scope === 'overlay') {
                const oc = document.getElementById('ovCount');
                if (oc) oc.textContent = String(list.length);
            }
            // صف الإشارة السريعة تحت صندوق التعليق: أصدقائي كلهم، مش اللي علّقوا بس
            app.renderMentionPick(postId, app.mentionPeopleFor(postId, scope).slice(0, 6), scope);

            // الرقم اللي جانب زر التعليقات بيتصلّح لوحده لو كان قديم
            const known = (app.allPosts || []).find(x => x.id === postId);
            if (known && (known.commentsCount || 0) !== list.length) {
                known.commentsCount = list.length;
                try { db.ref('posts/' + postId).update({ commentsCount: list.length }); } catch(e) {}
                document.querySelectorAll('[data-comment-count="' + postId + '"]').forEach(el => { el.textContent = list.length; });
            }
        };
        app._commentRefs[k] = { ref: ref, cb: cb };
        ref.on('value', cb);
    },
    // قائمة الإشارة: أصدقائي كلهم في أي قصيدة، وبعدهم الحسابات الموثقة، وبعدهم اللي علّقوا هنا
    mentionPeopleFor(postId, scope) {
        const k = scope + ':' + postId;
        const idx = (app._commentIndex || {})[k] || {};
        const seen = {};
        const people = [];
        const me = (app.currentUser || {}).uid;
        const verified = app._verifiedByUid || {};
        const add = (uid, name, image, isVerified) => {
            const clean = String(name || '').trim();
            if (!uid || !clean || seen[uid] || uid === me) return;
            seen[uid] = 1;
            people.push({ uid: uid, name: clean, image: image || '', verified: !!isVerified });
        };
        Object.keys(app._friends || {}).forEach(uid => {
            const f = app._friends[uid] || {};
            add(uid, f.name, f.image, verified[uid]);
        });
        Object.keys(app._people || {}).forEach(key => {
            const p = app._people[key] || {};
            if (verified[p.uid]) add(p.uid, p.name, p.image, true);
        });
        Object.keys(idx).forEach(id => {
            const c = idx[id] || {};
            add(c.userId, c.username, c.userImage, verified[c.userId]);
        });
        return people;
    },
    onCommentInput(e) {
        const input = e && e.target;
        if (!input || !input.id || input.id.indexOf('commentInput-') !== 0) return;
        const rest = input.id.slice('commentInput-'.length);
        const cut = rest.indexOf('-');
        const scope = rest.slice(0, cut);
        const postId = rest.slice(cut + 1);
        const caret = (input.selectionStart == null) ? input.value.length : input.selectionStart;
        const upto = input.value.slice(0, caret);
        const m = upto.match(/@([^@\s]{0,30})$/);
        if (!m) { app.closeMentionMenu(); return; }
        const q = app.normalizeArabic(m[1]);
        const all = app.mentionPeopleFor(postId, scope);
        const people = all.filter(p => {
            if (!q) return true;
            const name = app.normalizeArabic(p.name);
            if (name.indexOf(q) !== -1) return true;
            return name.split(' ').some(w => w.indexOf(q) === 0);
        });
        app._mentionIdx = 0;
        app._mentionCtx = { input: input, scope: scope, postId: postId, tokenStart: caret - m[0].length, people: people };
        app.showMentionMenu();
    },
    showMentionMenu() {
        const ctx = app._mentionCtx;
        if (!ctx || !ctx.people.length) { app.closeMentionMenu(); return; }
        let menu = document.getElementById('mentionMenu');
        if (!menu) { menu = document.createElement('div'); menu.id = 'mentionMenu'; menu.className = 'mention-menu'; document.body.appendChild(menu); }
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzAiIGhlaWdodD0iMzAiIHZpZXdCb3g9IjAgMCAzMCAzMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIxNSIgY3k9IjE1IiByPSIxNSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        const idx = app._mentionIdx || 0;
        menu.innerHTML = ctx.people.slice(0, 8).map((p, i) =>
            '<div class="mention-item' + (i === idx ? ' active' : '') + '" data-uid="' + p.uid + '">' +
                '<img src="' + app.escapeHtml(p.image || dImg) + '" alt="" onerror="this.src=\'' + dImg + '\'">' +
                '<span class="mi-name">' + app.escapeHtml(p.name) + '</span>' +
            '</div>').join('');
        menu.querySelectorAll('.mention-item').forEach(el => {
            el.addEventListener('click', (ev) => { ev.preventDefault(); app.pickMention(el.getAttribute('data-uid')); });
            el.addEventListener('touchstart', (ev) => { ev.preventDefault(); app.pickMention(el.getAttribute('data-uid')); }, { passive: false });
        });
        const r = ctx.input.getBoundingClientRect();
        const h = Math.min(240, Math.min(8, ctx.people.length) * 44 + 12);
        const width = Math.min(Math.max(r.width, 200), window.innerWidth - 20);
        let top = r.top - h - 8;
        if (top < 10) top = Math.min(r.bottom + 8, window.innerHeight - h - 10);
        menu.style.top = Math.round(top) + 'px';
        menu.style.left = Math.round(Math.min(Math.max(10, r.left), window.innerWidth - width - 10)) + 'px';
        menu.style.width = Math.round(width) + 'px';
        menu.classList.add('show');
    },
    pickMention(uid) {
        const ctx = app._mentionCtx;
        if (!ctx) return;
        const person = (ctx.people || []).find(p => p.uid === uid);
        if (!person) return;
        const input = ctx.input;
        const caret = (input.selectionStart == null) ? input.value.length : input.selectionStart;
        const before = input.value.slice(0, ctx.tokenStart);
        const after = input.value.slice(caret);
        const insert = '@' + person.name + (/^\s/.test(after) ? '' : ' ');
        input.value = before + insert + after;
        const pos = (before + insert).length;
        try { input.setSelectionRange(pos, pos); } catch(e) {}
        input.focus();
        app.closeMentionMenu();
    },
    closeMentionMenu() {
        const menu = document.getElementById('mentionMenu');
        if (menu) menu.classList.remove('show');
        app._mentionCtx = null;
        app._mentionIdx = 0;
    },
    onCommentKeydown(e) {
        if (!app._mentionCtx) {
            // من غير قائمة إشارة: زر الإرسال في كيبورد الموبايل يبعت التعليق
            const inp = e.target;
            if (e.key !== 'Enter' || !inp || !inp.id || inp.id.indexOf('commentInput-') !== 0) return;
            e.preventDefault();
            const rest = inp.id.slice('commentInput-'.length);
            const cut = rest.indexOf('-');
            if (cut < 1) return;
            app.addComment(rest.slice(cut + 1), rest.slice(0, cut));
            return;
        }
        const list = app._mentionCtx.people || [];
        if (e.key === 'ArrowDown') { e.preventDefault(); app._mentionIdx = Math.min((app._mentionIdx || 0) + 1, list.length - 1); app.showMentionMenu(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); app._mentionIdx = Math.max((app._mentionIdx || 0) - 1, 0); app.showMentionMenu(); }
        else if (e.key === 'Enter') { const p = list[app._mentionIdx || 0]; if (p) { e.preventDefault(); app.pickMention(p.uid); } }
        else if (e.key === 'Escape') { app.closeMentionMenu(); }
    },
    renderMentionPick(postId, people, scope) {
        scope = scope || 'feed';
        const box = document.getElementById('mentionPick-' + scope + '-' + postId);
        if (!box) return;
        app._mentionPeople = app._mentionPeople || {};
        app._mentionPeople[scope + ':' + postId] = people;
        if (!people.length) { box.innerHTML = ''; return; }
        box.innerHTML = '<span style="font-size:11px; color:var(--gray); align-self:center;">إشارة سريعة:</span>' +
            people.map(p => '<button onclick="app.insertMention(\'' + postId + '\',\'' + p.uid + '\',\'' + scope + '\')">@' + app.escapeHtml(p.name) + '</button>').join('');
    },
    insertMention(postId, uid, scope) {
        scope = scope || 'feed';
        const people = (app._mentionPeople && app._mentionPeople[scope + ':' + postId]) || [];
        const person = people.find(x => x.uid === uid);
        if (!person) return;
        const input = document.getElementById('commentInput-' + scope + '-' + postId);
        if (!input) return;
        const add = '@' + person.name + ' ';
        if (input.value.indexOf(add) === -1) input.value = input.value + add;
        input.focus();
    },
    startReply(postId, commentId, scope) {
        scope = scope || 'feed';
        const k = scope + ':' + postId;
        const rec = app._commentIndex && app._commentIndex[k] ? app._commentIndex[k][commentId] : null;
        if (!rec) return;
        app._replyTargets = app._replyTargets || {};
        app._replyTargets[k] = { parentId: rec.parentId || commentId, targetUid: rec.userId || '', targetName: rec.username || '' };
        const chip = document.getElementById('replyChip-' + scope + '-' + postId);
        if (chip) {
            chip.innerHTML = '<i class="fas fa-comment"></i><span>بترد على <b>' + app.escapeHtml(rec.username || '') + '</b></span><button onclick="app.cancelReply(\'' + postId + '\',\'' + scope + '\')">إلغاء</button>';
            chip.classList.add('show');
        }
        const input = document.getElementById('commentInput-' + scope + '-' + postId);
        if (input) {
            const mention = '@' + (rec.username || '') + ' ';
            if (input.value.indexOf(mention) === -1) input.value = mention + input.value;
            input.focus();
        }
        try { history.pushState({ page: app._currentPage, comments: { postId: postId, scope: scope }, reply: { postId: postId, scope: scope } }, '', location.hash); } catch(e) {}
    },
    cancelReply(postId, scope, clearMention, fromHistory) {
        scope = scope || 'feed';
        const k = scope + ':' + postId;
        const target = (app._replyTargets || {})[k];
        delete (app._replyTargets || {})[k];
        const chip = document.getElementById('replyChip-' + scope + '-' + postId);
        if (chip) { chip.classList.remove('show'); chip.innerHTML = ''; }
        const input = document.getElementById('commentInput-' + scope + '-' + postId);
        if (input && clearMention && target && target.targetName) {
            input.value = input.value.replace('@' + target.targetName + ' ', '').trim();
        }
        if (!fromHistory) {
            const st = history.state || {};
            if (st.reply && st.reply.postId === postId && st.reply.scope === scope) history.back();
        }
    },
    async loadPeople() {
        try {
            const users = (await app.usersOnce()) || {};
            const byName = {};
            const verified = {};
            const testUids = app.TEST_UIDS || [];
            Object.keys(users).forEach(uid => {
                if (testUids.indexOf(uid) !== -1) return; // حسابات التجربة مش بتظهر في الإشارات
                const u = users[uid] || {};
                if (u.verified === true) verified[uid] = true;
                const name = String(u.username || '').trim();
                if (!name) return;
                byName[name.toLowerCase()] = { uid: uid, name: name, image: u.profileImage || '' };
            });
            app._people = byName;
            app._verifiedByUid = verified;
            app._usersAll = users;
        } catch(e) {}
    },
    // شارة التوثيق: من خريطة المستخدمين المحدّثة، ولو مش معروف بنستخدم النسخة المخزنة مع المنشور
    verifiedBadgeHtml(uid, fallback) {
        const known = app._verifiedByUid || {};
        const on = uid ? (known[uid] === true) : !!fallback;
        if (!on) return '';
        return ' <svg class="verified-badge" title="موثّق" aria-hidden="true"><use href="#vbadge"/></svg>';
    },
    ensureVerifiedMap() {
        if (app._verifiedByUid) return;
        if (app._verifiedMapLoading) return;
        app._verifiedMapLoading = true;
        app.usersOnce().then(users => {
            const verified = {};
            Object.keys(users).forEach(uid => { if ((users[uid] || {}).verified === true) verified[uid] = true; });
            app._verifiedByUid = verified;
            app._verifiedMapLoading = false;
            // الشارة بتيجي بعد رسم الديوان: نعيد الرسم مرة واحدة بس عشان تظهر من غير ما نعمل ريفريش
            if (!app._verifiedRerendered) {
                app._verifiedRerendered = true;
                if (app._currentPage === 'home' && document.getElementById('postsContainer') && (app.allPosts || []).length) app.renderPosts();
            }
        }).catch(() => { app._verifiedMapLoading = false; });
    },
    async resolveMentions(text) {
        const ids = []; const names = [];
        try {
            const users = (await app.usersOnce()) || {};
            const list = [];
            const testUids2 = app.TEST_UIDS || [];
            Object.keys(users).forEach(uid => { if (testUids2.indexOf(uid) !== -1) return; const n = ((users[uid] || {}).username || '').trim(); if (n) list.push({ uid, name: n }); });
            list.sort((a, b) => b.name.length - a.name.length);
            list.forEach(u => {
                if (u.uid === app.currentUser.uid || ids.indexOf(u.uid) !== -1) return;
                if (text.indexOf('@' + u.name) !== -1) { ids.push(u.uid); names.push(u.name); }
            });
        } catch(e) {}
        return { ids, names };
    },
    async addComment(postId, scope) {
        scope = scope || 'feed';
        const k = scope + ':' + postId;
        const input = document.getElementById('commentInput-' + scope + '-' + postId);
        if (!input) return;
        const text = input.value.trim();
        if(!text) return;
        const target = (app._replyTargets || {})[k] || null;
        try {
            const commentsRef = db.ref(`posts/${postId}/comments`);
            const mentions = await app.resolveMentions(text);
            const rec = {
                userId: app.currentUser.uid,
                username: app.currentUser.username,
                userImage: app.currentUser.profileImage || '',
                text: text,
                createdAt: new Date().toISOString()
            };
            if (target) { rec.parentId = target.parentId; rec.replyTo = { uid: target.targetUid, name: target.targetName }; }
            if (mentions.ids.length) { rec.mentions = mentions.ids; rec.mentionNames = mentions.names; }
            const pushed = await commentsRef.push(rec);
            input.value = '';
            app.cancelReply(postId, scope, true);
            const snap = await commentsRef.once('value');
            await db.ref(`posts/${postId}`).update({ commentsCount: snap.numChildren() });
            const postSnap = await db.ref(`posts/${postId}`).once('value');
            await app.notifyComment(postId, postSnap.exists() ? postSnap.val() : {}, text, {
                commentId: pushed.key,
                parentId: rec.parentId || null,
                replyToUid: rec.replyTo ? rec.replyTo.uid : null,
                replyToName: rec.replyTo ? rec.replyTo.name : null,
                mentions: mentions.ids
            });
        } catch(e){ app.failAction('التعليق ماتبعتش', e, 'النص اللي كتبته لسه في الخانة.'); }
    },

    // ============ صور وأصدقاء صفحة الشاعر ============
    photosGridHtml(poems) {
        const shots = (poems || []).filter(p => p && (p.imageUrl || p.image));
        if (!shots.length) return '<div class="empty-mini">لسه مفيش صور على القصايد.</div>';
        return '<div class="photo-grid">' + shots.slice(0, 18).map(p =>
            '<img src="' + app.escapeHtml(p.imageUrl || p.image) + '" alt="' + app.escapeHtml(p.title || '') + '" loading="lazy" decoding="async" onclick="app.goToPoemFromSearch(\'' + p.id + '\')">').join('') + '</div>';
    },
    friendsStripHtml(friends) {
        const list = Object.keys(friends || {}).map(uid => Object.assign({ uid: uid }, friends[uid] || {}));
        if (!list.length) return '<div class="empty-mini">لسه مفيش أصدقاء.</div>';
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iOTAiIGhlaWdodD0iOTAiIHZpZXdCb3g9IjAgMCA5MCA5MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSI0NSIgY3k9IjQ1IiByPSI0NSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        return '<div class="friends-strip">' + list.slice(0, 24).map(f =>
            '<div class="friend-chip" onclick="app.openPoet(\'' + f.uid + '\')">' +
                '<img src="' + app.escapeHtml(f.image || dImg) + '" alt="" loading="lazy" decoding="async" onerror="this.src=\'' + dImg + '\'">' +
                '<span>' + app.escapeHtml(f.name || 'شاعر') + '</span>' +
            '</div>').join('') + '</div>';
    },
    async renderPoetExtras(uid, poems, photosId, friendsId) {
        const photosEl = document.getElementById(photosId);
        const friendsEl = document.getElementById(friendsId);
        if (photosEl) photosEl.innerHTML = app.photosGridHtml(poems);
        if (!friendsEl) return;
        let friends = null;
        if (app.currentUser && uid === app.currentUser.uid) friends = app._friends;
        if (!friends) {
            try { const snap = await db.ref('friends/' + uid).once('value'); friends = snap.val() || {}; } catch(e) { friends = {}; }
        }
        friendsEl.innerHTML = app.friendsStripHtml(friends);
    },

    // ============ مفضلتي ============
    loadFavs() {
        if (!app.currentUser) return;
        app.renderFavs();
    },
    listenFavs() {
        if (!app.currentUser) return;
        db.ref('favorites/' + app.currentUser.uid).on('value', (snap) => {
            app._favs = snap.val() || {};
            app.syncFavLabels();
            if (document.getElementById('page-favs') && document.getElementById('page-favs').classList.contains('active')) app.renderFavs();
        });
    },
    syncFavLabels() {
        document.querySelectorAll('[data-fav-label]').forEach(el => {
            const id = el.getAttribute('data-fav-label');
            el.textContent = (app._favs && app._favs[id]) ? 'محفوظة' : 'حفظ';
        });
    },
    async toggleFav(postId) {
        if (!app.currentUser || !postId) return;
        app._favs = app._favs || {};
        const saved = !!app._favs[postId];
        try {
            if (saved) await db.ref('favorites/' + app.currentUser.uid + '/' + postId).remove();
            else await db.ref('favorites/' + app.currentUser.uid + '/' + postId).set({ at: new Date().toISOString() });
            app.showCustomPopup('success', saved ? 'اتشالت من مفضلتي' : 'اتحفظت في مفضلتي', saved ? 'مش هتلاقيها في القائمة تاني.' : 'هتلاقيها في «مفضلتي» من أي جهاز تدخل منه.');
        } catch(e) {
            app.showCustomPopup('error', 'ماحصلتش', 'جرّب تاني بعد لحظة.');
        }
    },
    async renderFavs() {
        const wrap = document.getElementById('favsList');
        if (!wrap) return;
        const ids = Object.keys(app._favs || {});
        if (!ids.length) {
            wrap.innerHTML = '<div class="empty-state"><i class="fas fa-floppy-disk"></i><p>لسه محفظتش قصايد. اضغط «حفظ» تحت أي قصيدة عشان تلاقيها هنا من أي جهاز.</p></div>';
            return;
        }
        wrap.innerHTML = '<div class="loading-spinner"><i class="fas fa-circle-notch fa-spin"></i></div>';
        const posts = [];
        await Promise.all(ids.map(id => db.ref('posts/' + id).once('value').then(snap => {
            if (snap.exists()) posts.push({ id: id, ...(snap.val() || {}) });
        }).catch(() => {})));
        posts.sort((a, b) => (Number(app._favs[b.id] && app._favs[b.id].at ? 1 : 0)) - 0);
        if (!posts.length) {
            wrap.innerHTML = '<div class="empty-state"><i class="fas fa-feather"></i><p>القصايد اللي كانت محفوظة اتشالت من الموقع.</p></div>';
            return;
        }
        wrap.innerHTML = posts.map(p => `
            <div class="result-card poem-card">
                ${(p.image || p.imageUrl) ? `<img src="${p.image || p.imageUrl}" class="poem-card-img" alt="${app.escapeHtml(p.title || '')}" loading="lazy" decoding="async">` : ''}
                <div class="poem-card-body">
                    <div class="search-wrapper-fields">
                        <strong style="color:var(--primary-dark); font-size:16px; font-family:Amiri;">${app.escapeHtml(p.title || '')}</strong>
                        <span style="font-size:11px; color:var(--gray); margin-top:4px;">${app.escapeHtml(p.username || '')} • ${app.escapeHtml(p.type || '')}</span>
                    </div>
                    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                        <button class="btn btn-secondary" style="padding:6px 12px; border-radius:12px; font-size:11px;" onclick="app.goToPoemFromSearch('${p.id}')"><i class="fas fa-book-open"></i> افتح</button>
                        <button class="btn btn-secondary" style="padding:6px 12px; border-radius:12px; font-size:11px;" onclick="app.toggleFav('${p.id}')"><i class="fas fa-floppy-disk"></i> <span data-fav-label="${p.id}">محفوظة</span></button>
                    </div>
                </div>
            </div>`).join('');
        app.syncFavLabels();
    },

    // ============ صفحة الشاعر العامة ============
    openPoet(uid) {
        if (!uid) return;
        if (app.currentUser && uid === app.currentUser.uid) { app.navigate('profile'); return; }
        app._poetUid = uid;
        app.navigate('poet');
    },
    async loadPoet() {
        const uid = app._poetUid;
        if (!uid) return;
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iOTAiIGhlaWdodD0iOTAiIHZpZXdCb3g9IjAgMCA5MCA5MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSI0NSIgY3k9IjQ1IiByPSI0NSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        const nameEl = document.getElementById('poetName');
        const imgEl = document.getElementById('poetImg');
        const badgeEl = document.getElementById('poetBadge');
        const postsEl = document.getElementById('poetPosts');
        if (postsEl) postsEl.innerHTML = '<div class="loading-spinner"><i class="fas fa-circle-notch fa-spin"></i><p>جاري تحميل الديوان...</p></div>';
        let user = null;
        try { const uSnap = await db.ref('users/' + uid).once('value'); user = uSnap.val(); } catch(e) {}
        let list = [];
        try {
            const pSnap = await db.ref('posts').orderByChild('userId').equalTo(uid).once('value');
            pSnap.forEach(c => { const v = c.val() || {}; if (v.userId === uid) list.push({ id: c.key, ...v }); });
        } catch(e) {}
        list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        const name = ((user && user.username) || (list[0] && list[0].username) || 'شاعر').trim();
        const image = (user && user.profileImage) || (list[0] && list[0].userImage) || '';
        const verified = !!(user && user.verified);
        app._poet = { uid: uid, name: name, image: image, verified: verified, count: list.length };
        if (nameEl) nameEl.textContent = name;
        if (imgEl) imgEl.src = image || dImg;
        if (badgeEl) badgeEl.style.display = verified ? 'inline-flex' : 'none';
        document.getElementById('poetPostsCount').textContent = list.length;
        document.getElementById('poetLikes').textContent = list.reduce((sum, p) => sum + (Number(p.likesCount) || 0), 0);
        if (postsEl) {
            postsEl.innerHTML = list.length ? list.map(p => app.postCardHtml(p, 'poet')).join('') : '<div class="empty-state"><i class="fas fa-feather"></i><p>لسه منشرش قصايد.</p></div>';
            app.loadViews();
        }
        app.renderPoetExtras(uid, list, 'poetPhotos', 'poetFriends');
        app.updatePoetFriendBtn();
        app.refreshUsersAll().then(() => app.updatePoetFollowBtn());
        app.updatePoetFollowBtn();
        app.syncFavLabels();
    },
    openPoetPoem(postId) {
        app._deepLinkPost = postId;
        app.navigate('home');
    },
    updatePoetFriendBtn() {
        const btn = document.getElementById('poetFriendBtn');
        const uid = app._poetUid;
        if (!btn || !uid) return;
        const isFriend = !!(app._friends && app._friends[uid]);
        const incoming = !!(app._friendReqs && app._friendReqs[uid]);
        const sent = !!(app._friendSent && app._friendSent[uid]);
        app._poetFriendState = isFriend ? 'friend' : (incoming ? 'accept' : (sent ? 'sent' : 'add'));
        if (isFriend) btn.innerHTML = '<i class="fas fa-user-check"></i> صديق';
        else if (incoming) btn.innerHTML = '<i class="fas fa-user-plus"></i> قبول طلبه';
        else if (sent) btn.innerHTML = '<i class="fas fa-user-plus"></i> طلب مرسل';
        else btn.innerHTML = '<i class="fas fa-user-plus"></i> إضافة صديق';
    },
    async poetFriendAction() {
        const uid = app._poetUid;
        const state = app._poetFriendState || 'add';
        if (!uid) return;
        const name = (app._poet || {}).name || 'الشاعر';
        if (state === 'friend') {
            app.showCustomPopup('confirm', 'إلغاء الصداقة', 'عايز تلغي الصداقة مع ' + name + '؟', async () => {
                await app.removeFriend(uid);
                app.updatePoetFriendBtn();
            });
            return;
        }
        if (state === 'sent') {
            app.showCustomPopup('confirm', 'إلغاء طلب الصداقة', 'عايز تلغي طلب الصداقة اللي بعتّه لـ ' + name + '؟', async () => {
                await app.cancelFriendRequest(uid);
                app.updatePoetFriendBtn();
            });
            return;
        }
        if (state === 'accept') await app.acceptFriend(uid);
        else await app.sendFriendRequest(uid);
        app.updatePoetFriendBtn();
    },
    async cancelFriendRequest(uid) {
        const me = app.currentUser;
        if (!me || !uid) return;
        try {
            await db.ref('friendRequestsSent/' + me.uid + '/' + uid).remove();
            await db.ref('friendRequests/' + uid + '/' + me.uid).remove();
            app._friendSent = app._friendSent || {};
            delete app._friendSent[uid];
            app.toast('طلب الصداقة اتلغى');
        } catch (e) { app.failAction('إلغاء الطلب ماحصلش', e); }
    },
    sharePoet() {
        const poet = app._poet || {};
        const url = 'https://ash3ari.vercel.app/u/' + (app._poetUid || '');
        const text = 'صفحة ' + (poet.name || 'الشاعر') + ' على أشعاري';
        if (navigator.share) { navigator.share({ title: poet.name || 'أشعاري', text: text, url: url }).catch(() => {}); return; }
        if (navigator.clipboard) {
            navigator.clipboard.writeText(url).then(() => {
                app.showCustomPopup('success', 'تم نسخ الرابط', 'الصق الرابط في واتساب، وهيفتح صفحته بصورته وقصائده.');
            }).catch(() => app.showCustomPopup('error', 'رابط الصفحة', url));
        }
    },

    // ============ المتابعة ============
    listenFollowing() {
        if (!app.currentUser) return;
        if (app._followingRef) { try { app._followingRef.off(); } catch (e) {} }
        app._followingRef = db.ref('users/' + app.currentUser.uid + '/following');
        app._followingRef.on('value', (snap) => {
            app._following = snap.val() || {};
            app.syncFollowButtons();
            if (app._currentPage === 'profile') app.renderFollowLists();
            if (app._currentPage === 'poet') app.updatePoetFollowBtn();
        });
    },
    // قراءة كل المستخدمين مرة واحدة (المتابعين بيتحسبوا منها)
    async refreshUsersAll() {
        try {
            app._usersAll = Object.assign({}, app._usersAll || {}, (await app.usersOnce()) || {});
        } catch (e) { app._usersAll = app._usersAll || {}; }
        return app._usersAll;
    },
    followersOf(uid) {
        const users = app._usersAll || {};
        const out = [];
        Object.keys(users).forEach(u => {
            const row = users[u] || {};
            const f = row.following || {};
            if (f[uid]) out.push({ uid: u, name: row.username || (f[uid] && f[uid].name) || 'شاعر', image: row.profileImage || '', at: (f[uid] || {}).at || '' });
        });
        return out;
    },
    followingList() {
        const f = app._following || {};
        const users = app._usersAll || {};
        return Object.keys(f).map(uid => ({
            uid,
            name: (users[uid] && users[uid].username) || (f[uid] && f[uid].name) || 'شاعر',
            image: (users[uid] && users[uid].profileImage) || '',
            at: (f[uid] || {}).at || ''
        }));
    },
    async followUser(uid, name) {
        const me = app.currentUser;
        if (!me || !uid || uid === me.uid) return false;
        try {
            await db.ref('users/' + me.uid + '/following/' + uid).set({ at: new Date().toISOString(), name: name || '' });
            app._following = app._following || {};
            app._following[uid] = { at: new Date().toISOString(), name: name || '' };
            app.syncFollowButtons();
            return true;
        } catch (e) { app.failAction('المتابعة ماحصلتش', e); return false; }
    },
    async unfollowUser(uid) {
        const me = app.currentUser;
        if (!me || !uid) return false;
        try {
            await db.ref('users/' + me.uid + '/following/' + uid).remove();
            if (app._following) delete app._following[uid];
            app.syncFollowButtons();
            return true;
        } catch (e) { app.failAction('إلغاء المتابعة ماحصلش', e); return false; }
    },
    // الزرار اللي جنب الاسم: «متابعة» → «تمت المتابعة» → يختفي
    async followFromCard(btn) {
        if (!btn || btn.getAttribute('data-busy') === '1') return;
        const uid = btn.getAttribute('data-follow-uid');
        const name = btn.getAttribute('data-follow-name') || '';
        btn.setAttribute('data-busy', '1');
        btn.textContent = 'تمت المتابعة';
        btn.classList.add('done');
        const ok = await app.followUser(uid, name);
        if (!ok) { btn.textContent = 'متابعة'; btn.classList.remove('done'); btn.removeAttribute('data-busy'); return; }
        app.toast('بقيت بتتابع ' + name);
        setTimeout(() => {
            document.querySelectorAll('[data-follow-uid="' + uid + '"]').forEach(b => b.remove());
        }, 1200);
    },
    // يخلي كل الأزرار على الشاشة متوافقة مع حالة المتابعة
    syncFollowButtons() {
        const f = app._following || {};
        document.querySelectorAll('[data-follow-uid]').forEach(b => {
            // الزرار اللي لسه بيتعرض «تمت المتابعة» نسيبه لحد ما يختفي لوحده
            if (f[b.getAttribute('data-follow-uid')] && !b.classList.contains('done')) b.remove();
        });
    },
    updatePoetFollowBtn() {
        const btn = document.getElementById('poetFollowBtn');
        const uid = app._poetUid;
        if (!btn) return;
        if (!uid || (app.currentUser && uid === app.currentUser.uid)) { btn.style.display = 'none'; return; }
        btn.style.display = 'inline-flex';
        const on = !!(app._following && app._following[uid]);
        app._poetFollowState = on ? 'following' : 'none';
        btn.innerHTML = on ? '<i class="fas fa-check"></i> بتتابعه' : '<i class="fas fa-plus"></i> متابعة';
        btn.classList.toggle('ghost', on);
    },
    async poetFollowAction() {
        const uid = app._poetUid;
        const name = (app._poet || {}).name || '';
        if (!uid) return;
        if (app._poetFollowState === 'following') {
            if (await app.unfollowUser(uid)) app.toast('بطلت متابعة ' + name);
        } else {
            if (await app.followUser(uid, name)) app.toast('بقيت بتتابع ' + name);
        }
        app.updatePoetFollowBtn();
    },
    followRowHtml(p) {
        const when = p.at ? 'من ' + app.notifTime(p.at) : '';
        // الحالة بتتحسب من المتابعة الفعلية، مش من القايمة اللي هو فيها
        const following = !!(app._following || {})[p.uid];
        return app.friendRow(
            { uid: p.uid, name: p.name, image: p.image, sub: when },
            following
                ? '<button class="friend-btn ghost" onclick="app.unfollowFromList(\'' + p.uid + '\')">إلغاء المتابعة</button>'
                : '<button class="friend-btn ghost" onclick="app.followBack(\'' + p.uid + '\')">متابعة</button>'
        );
    },
    async followBack(uid) {
        const users = app._usersAll || {};
        const name = (users[uid] && users[uid].username) || '';
        if (await app.followUser(uid, name)) { app.toast('بقيت بتتابع ' + name); app.renderFollowLists(); }
    },
    async unfollowFromList(uid) {
        if (await app.unfollowUser(uid)) { app.toast('بطلت المتابعة'); app.renderFollowLists(); }
    },
    renderFollowLists() {
        const tF = document.getElementById('tileFollowers');
        const tG = document.getElementById('tileFollowing');
        const fEl = document.getElementById('profileFollowers');
        const gEl = document.getElementById('profileFollowing');
        const following = app.followingList();
        const followers = app.followersOf(app.currentUser ? app.currentUser.uid : '');
        if (tF) tF.textContent = followers.length;
        if (tG) tG.textContent = following.length;
        if (fEl) fEl.innerHTML = followers.length ? followers.map(p => app.followRowHtml(p)).join('') : '<p class="friends-hint">لسه مفيش حد بيتابعك.</p>';
        if (gEl) gEl.innerHTML = following.length ? following.map(p => app.followRowHtml(p)).join('') : '<p class="friends-hint">لسه مش بتتابع حد.</p>';
    },
    // تبويبات صفحة الأصدقاء: الأصدقاء / اقتراح أصدقاء
    friendsTab(name) {
        app._friendsTab = name || 'friends';
        document.querySelectorAll('#page-friends .friends-tabs .ftab').forEach(b => b.classList.toggle('on', b.getAttribute('data-ftab') === app._friendsTab));
        document.querySelectorAll('#page-friends .fpane').forEach(pn => pn.classList.toggle('show', pn.getAttribute('data-fpane') === app._friendsTab));
        if (app._friendsTab === 'suggest') app.renderFriendSuggestions();
    },
    // اقتراحات مبنية على الحقيقة: أصدقاء مشتركين وناس بنتابعهم نفسهم
    // الاقتراحات كلها من علاقات حقيقية: أصدقاء مشتركين، أو أصدقائي أنا اللي بيتابعوا الحساب ده.
    // ومكتوب تحت كل اقتراح أسماء أصدقائي اللي بينهم وبينه حاجة، زي فيسبوك.
    // حساب الاقتراحات: دالة نقية بتاخد البيانات وترجّع الصفوف — عشان تتختبر لوحدها
    buildFriendSuggestions(users, allFriends, me, opts) {
        opts = opts || {};
        users = users || {}; allFriends = allFriends || {};
        const myFriends = allFriends[me] || {};
        const myFriendUids = Object.keys(myFriends).filter(u => u && u !== me);
        const myFollowing = (users[me] || {}).following || {};
        const dismissed = (users[me] || {}).dismissedSuggestions || {};
        const sent = opts.sent || {};
        const reqs = opts.reqs || {};
        const testUids = app.TEST_UIDS || [];
        const rows = [];
        Object.keys(users).forEach(uid => {
            if (!uid || uid === me || myFriends[uid] || dismissed[uid] || sent[uid] || reqs[uid]) return;
            const u = users[uid] || {};
            if (u.isTest === true || testUids.indexOf(uid) !== -1) return;
            const theirFriends = allFriends[uid] || {};
            const theirFollowing = u.following || {};
            const viaFriends = myFriendUids.filter(f => theirFriends[f]);            // أصدقائي اللي بينهم وبينه صداقة
            // أصدقائي اللي بيتابعوه: بنبص على متابعة كل صديق ليّ، مش على متابعة الحساب نفسه
            const viaFollow = myFriendUids.filter(f => (((users[f] || {}).following) || {})[uid]);
            const connected = viaFriends.concat(viaFollow.filter(f => viaFriends.indexOf(f) === -1));
            const common = Object.keys(myFollowing).filter(f => theirFollowing[f]).length;
            if (!connected.length && !common) return;
            rows.push({
                uid: uid,
                name: String(u.username || '').trim() || 'شاعر',
                image: u.profileImage || '',
                connected: connected,
                mutual: viaFriends.length,
                common: common,
                score: viaFriends.length * 4 + viaFollow.length * 3 + common * 2
            });
        });
        rows.sort((a, b) => b.score - a.score);
        return rows;
    },
    // سطر السبب: أسماء أصدقائي اللي بينهم وبين الحساب ده حاجة، وكل اسم بيتفتح حسابه
    suggestionWhyHtml(row, nameOf) {
        if (!row || !row.connected || !row.connected.length) {
            const n = Number(row && row.common || 0);
            return app.escapeHtml('بتتابعوا ' + n + (n === 1 ? ' شخص نفسه' : ' أشخاص نفسهم'));
        }
        const shown = row.connected.slice(0, 2).map(u => '<span class="sug-name" onclick="event.stopPropagation();app.openPoet(\'' + u + '\')">' + app.escapeHtml(nameOf(u)) + '</span>');
        const more = row.connected.length - shown.length;
        const rest = more > 0 ? (' و' + more + ' ' + (more === 1 ? 'آخر' : 'آخرين')) : '';
        const tail = row.mutual
            ? (row.connected.length === 1 ? ' صديق مشترك' : ' أصدقاء مشتركين')
            : ' بيتابعوه';
        return shown.join(' و') + rest + tail;
    },
    async renderFriendSuggestions() {
        const wrap = document.getElementById('friendSuggestions');
        if (!wrap || !app.currentUser) return;
        wrap.innerHTML = '<div class="loading-spinner"><i class="fas fa-circle-notch fa-spin"></i></div>';
        try {
            const [fSnap, users] = await Promise.all([db.ref('friends').once('value'), app.usersOnce()]);
            const allFriends = fSnap.val() || {};
            app._usersAll = Object.assign({}, users, app._usersAll || {});
            const me = app.currentUser.uid;
            const myFriends = allFriends[me] || {};
            const nameOf = (uid) => {
                const u = users[uid] || {};
                return String(u.username || (myFriends[uid] || {}).name || '').trim() || 'شاعر';
            };
            const rows = app.buildFriendSuggestions(users, allFriends, me, { sent: app._friendSent || {}, reqs: app._friendReqs || {} });
            const top = rows.slice(0, 15);
            if (!top.length) {
                wrap.innerHTML = '<p class="friends-hint">مفيش اقتراحات دلوقتي. الاقتراحات بتيجي من أصدقائك: لما يكون لك أصدقاء وبيتابعوا حد أو بينهم وبينه صداقة، هيظهر هنا.</p>';
                return;
            }
            const dImg2 = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iOTAiIGhlaWdodD0iOTAiIHZpZXdCb3g9IjAgMCA5MCA5MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSI0NSIgY3k9IjQ1IiByPSI0NSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
            wrap.innerHTML = top.map(s2 =>
                '<div class="sug-card">' +
                    '<img class="sug-img" src="' + app.escapeHtml(s2.image || dImg2) + '" alt="" loading="lazy" decoding="async" onerror="this.src=\'' + dImg2 + '\'" onclick="app.openPoet(\'' + s2.uid + '\')">' +
                    '<div class="sug-main"><strong onclick="app.openPoet(\'' + s2.uid + '\')">' + app.escapeHtml(s2.name) + '</strong><span class="sug-why">' + app.suggestionWhyHtml(s2, nameOf) + '</span></div>' +
                    '<div class="sug-actions">' +
                        '<button class="friend-btn" onclick="app.suggestAddFriend(\'' + s2.uid + '\')"><i class="fas fa-user-plus"></i> إضافة صديق</button>' +
                        '<button class="friend-btn ghost" onclick="app.suggestFollow(\'' + s2.uid + '\')"><i class="fas fa-plus"></i> متابعة</button>' +
                        '<button class="friend-btn ghost" onclick="app.dismissSuggestion(\'' + s2.uid + '\')">إزالة</button>' +
                    '</div>' +
                '</div>').join('');
        } catch (e) {
            wrap.innerHTML = '<p class="friends-hint">مش قادر أجيب الاقتراحات دلوقتي.</p>';
        }
    },
    async suggestAddFriend(uid) {
        await app.sendFriendRequest(uid);
        app.toast('اتبعت طلب صداقة');
        app.renderFriendSuggestions();
    },
    async suggestFollow(uid) {
        const users = app._usersAll || {};
        const name = (users[uid] && users[uid].username) || '';
        if (await app.followUser(uid, name)) { app.toast('بقيت بتتابع ' + name); app.renderFriendSuggestions(); }
    },
    async dismissSuggestion(uid) {
        if (!app.currentUser || !uid) return;
        try {
            await db.ref('users/' + app.currentUser.uid + '/dismissedSuggestions/' + uid).set(true);
            app.renderFriendSuggestions();
        } catch (e) { app.failAction('ماحصلش', e); }
    },
    // ============ الأصدقاء ============
    loadFriends() {
        if (!app.currentUser) return;
        db.ref('friends/' + app.currentUser.uid).on('value', (snap) => {
            app._friends = snap.val() || {};
            app.renderFriendsList();
        });
        db.ref('friendRequests/' + app.currentUser.uid).on('value', (snap) => {
            app._friendReqs = snap.val() || {};
            app.renderFriendRequests();
            app.updateFriendBadge();
        });
        db.ref('friendRequestsSent/' + app.currentUser.uid).on('value', (snap) => {
            app._friendSent = snap.val() || {};
        });
    },
    updateFriendBadge() {
        const n = Object.keys(app._friendReqs || {}).length;
        ['friendBadge', 'friendNavBadge'].forEach(id => {
            const b = document.getElementById(id);
            if (b) { b.textContent = n; b.style.display = n ? 'inline-flex' : 'none'; }
        });
    },
    friendRow(u, actionHtml) {
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iOTAiIGhlaWdodD0iOTAiIHZpZXdCb3g9IjAgMCA5MCA5MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSI0NSIgY3k9IjQ1IiByPSI0NSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        // من غير uid مفيش فتح حساب — بنشيل المؤشر والضغطة عشان مايبقاش فيه زرار بيعمل حاجة فاضية
        const uid = u.uid || '';
        const openAttr = uid ? (' onclick="app.openPoet(\'' + uid + '\')" style="cursor:pointer"') : ' style="cursor:default"';
        return '<div class="friend-card">' +
            '<img src="' + app.escapeHtml(u.image || dImg) + '" alt="" loading="lazy" decoding="async"' + openAttr + ' onerror="this.src=\'' + dImg + '\'">' +
            '<div class="friend-info"' + openAttr + '><strong>' + app.escapeHtml(u.name || '') + (u.verified ? ' <i class="fas fa-circle-check" style="color:#1877F2; font-size:11px;"></i>' : '') + '</strong>' +
            '<span>' + app.escapeHtml(u.sub || '') + '</span></div>' + (actionHtml || '') + '</div>';
    },
    renderFriendsList() {
        const wrap = document.getElementById('friendsList');
        if (!wrap) return;
        const list = Object.keys(app._friends || {}).map(uid => Object.assign({ uid: uid }, app._friends[uid] || {}));
        if (!list.length) { wrap.innerHTML = '<p class="friends-hint">لسه مفيش أصدقاء. دوّر على اسم شاعر فوق وابعتله طلب صداقة.</p>'; return; }
        app.watchUsers(list.map(f => f.uid));
        wrap.innerHTML = '<h3 class="friends-title">أصدقائي (' + list.length + ')</h3>' + list.map(f => app.friendRow(
            { uid: f.uid, name: f.name, image: f.image, sub: f.since ? 'صديق من ' + app.notifTime(f.since) : 'صديق' },
            '<button class="friend-btn ghost" onclick="app.openDirectChat(\'' + f.uid + '\')"><i class="fas fa-comment"></i></button>' +
            '<button class="friend-btn ghost" onclick="app.removeFriend(\'' + f.uid + '\')">إزالة</button>')).join('');
    },
    renderFriendRequests() {
        const wrap = document.getElementById('friendRequests');
        if (!wrap) return;
        const list = Object.keys(app._friendReqs || {}).map(uid => Object.assign({ uid: uid }, app._friendReqs[uid] || {}));
        if (!list.length) { wrap.innerHTML = '<p class="friends-hint">مفيش طلبات صداقة جديدة.</p>'; return; }
        wrap.innerHTML = '<h3 class="friends-title">طلبات صداقة (' + list.length + ')</h3>' + list.map(r => app.friendRow(
            { uid: r.uid, name: r.fromName, image: r.fromImage, sub: 'عايز يضيفك كصديق' },
            '<button class="friend-btn" onclick="app.acceptFriend(\'' + r.uid + '\')">قبول</button>' +
            '<button class="friend-btn ghost" onclick="app.declineFriend(\'' + r.uid + '\')">رفض</button>')).join('');
    },
    async loadFriendsPosts() {
        const wrap = document.getElementById('friendsPosts');
        const holder = document.getElementById('friendsPostsWrap');
        if (!wrap || !holder) return;
        const friends = Object.keys(app._friends || {});
        if (!friends.length) { holder.style.display = 'none'; return; }
        try {
            const snap = await db.ref('posts').orderByChild('timestamp').limitToLast(60).once('value');
            const list = [];
            snap.forEach(c => {
                const v = c.val() || {};
                if (friends.indexOf(v.userId) !== -1) list.push(Object.assign({ id: c.key }, v));
            });
            list.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
            if (!list.length) {
                holder.style.display = 'block';
                wrap.innerHTML = '<div class="empty-mini">أصدقاؤك لسه منشروش قصايد.</div>';
                return;
            }
            holder.style.display = 'block';
            wrap.innerHTML = list.slice(0, 5).map(p => app.postCardHtml(p, 'friends')).join('');
        } catch (e) { holder.style.display = 'none'; }
    },
    async searchFriends() {
        const input = document.getElementById('friendSearchInput');
        const box = document.getElementById('friendSearchResults');
        if (!input || !box) return;
        const q = (input.value || '').trim();
        if (q.length < 2) { box.innerHTML = '<p class="friends-hint">اكتب حرفين على الأقل من اسمه.</p>'; return; }
        box.innerHTML = '<p class="friends-hint">بيدوّر...</p>';
        let users = {};
        try { users = (await app.usersOnce()) || {}; } catch(e) {}
        const mine = app._friends || {}, reqs = app._friendReqs || {}, sent = app._friendSent || {};
        const results = [];
        const testUids = app.TEST_UIDS || [];
        Object.keys(users).forEach(uid => {
            if (uid === app.currentUser.uid) return;
            if (testUids.indexOf(uid) !== -1) return; // حسابات التجربة مش بتظهر في البحث
            const u = users[uid] || {};
            const name = String(u.username || '');
            if (!name || name.toLowerCase().indexOf(q.toLowerCase()) === -1) return;
            results.push({ uid: uid, name: name, image: u.profileImage || '', verified: !!u.verified });
        });
        if (!results.length) { box.innerHTML = '<p class="friends-hint">مفيش حد بالاسم ده. جرّب جزء من الاسم.</p>'; return; }
        box.innerHTML = '<h3 class="friends-title">نتيجة البحث</h3>' + results.slice(0, 20).map(u => {
            let action;
            if (mine[u.uid]) action = '<button class="friend-btn ghost" disabled>صديق</button>';
            else if (reqs[u.uid]) action = '<button class="friend-btn" onclick="app.acceptFriend(\'' + u.uid + '\')">قبول طلبه</button>';
            else if (sent[u.uid]) action = '<button class="friend-btn ghost" disabled>طلب مرسل</button>';
            else action = '<button class="friend-btn" onclick="app.sendFriendRequest(\'' + u.uid + '\')">إضافة</button>';
            return app.friendRow(u, action);
        }).join('');
    },
    async sendFriendRequest(uid) {
        const me = app.currentUser;
        if (!uid || !me || uid === me.uid) return;
        const now = new Date().toISOString();
        const nid = Date.now() + '-fr-' + me.uid.slice(-4);
        const updates = {};
        updates['friendRequests/' + uid + '/' + me.uid] = { from: me.uid, fromName: me.username || '', fromImage: me.profileImage || '', at: now };
        updates['friendRequestsSent/' + me.uid + '/' + uid] = { at: now };
        updates['notifications/' + uid + '/' + nid] = { type: 'friend_request', fromUser: me.username || '', read: false, createdAt: now };
        try { await db.ref().update(updates); } catch(e) { app.failAction('طلب الصداقة ماتبعتش', e); return; }
        app.pushNotify(uid, { notificationId: nid, body: (me.username || '') + ' بعتلك طلب صداقة' });
        app.showCustomPopup('success', 'تم إرسال الطلب', 'هيوصله إشعار بطلبك، ولما يقبل هتلاقيه في قائمة أصدقائك.');
        app.searchFriends();
    },
    async acceptFriend(fromUid) {
        const me = app.currentUser;
        const req = (app._friendReqs || {})[fromUid];
        if (!req || !me) return;
        const now = new Date().toISOString();
        const nid = Date.now() + '-fa-' + me.uid.slice(-4);
        const updates = {};
        updates['friends/' + me.uid + '/' + fromUid] = { since: now, name: req.fromName || '', image: req.fromImage || '' };
        updates['friends/' + fromUid + '/' + me.uid] = { since: now, name: me.username || '', image: me.profileImage || '' };
        updates['friendRequests/' + me.uid + '/' + fromUid] = null;
        updates['friendRequestsSent/' + fromUid + '/' + me.uid] = null;
        updates['notifications/' + fromUid + '/' + nid] = { type: 'friend_accept', fromUser: me.username || '', read: false, createdAt: now };
        try { await db.ref().update(updates); } catch(e) { app.failAction('القبول ماحصلش', e); return; }
        app.pushNotify(fromUid, { notificationId: nid, body: (me.username || '') + ' قبل طلب صداقتك' });
        app.showCustomPopup('success', 'بقتوا أصدقاء', 'اتضاف في قائمة أصدقائك.');
        if (document.getElementById('friendSearchResults')) app.searchFriends();
    },
    async declineFriend(fromUid) {
        const me = app.currentUser;
        if (!me) return;
        const updates = {};
        updates['friendRequests/' + me.uid + '/' + fromUid] = null;
        updates['friendRequestsSent/' + fromUid + '/' + me.uid] = null;
        try { await db.ref().update(updates); } catch(e) { app.failAction('الرفض ماحصلش', e); }
    },
    async removeFriend(uid) {
        const me = app.currentUser;
        if (!me) return;
        const updates = {};
        updates['friends/' + me.uid + '/' + uid] = null;
        updates['friends/' + uid + '/' + me.uid] = null;
        try { await db.ref().update(updates); } catch(e) { app.failAction('الحذف من الأصدقاء ماحصلش', e); }
        if (app._currentPage === 'profile') app.loadProfile();
    },

    // ============ الملف الشخصي وإدارة قصائد الشاعر ============
    loadProfile() {
        if(!app.currentUser) return;
        const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iOTAiIGhlaWdodD0iOTAiIHZpZXdCb3g9IjAgMCA5MCA5MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSI0NSIgY3k9IjQ1IiByPSI0NSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
        document.getElementById('profileImg').src = app.currentUser.profileImage || dImg;
        document.getElementById('profileName').textContent = app.currentUser.username;
        document.getElementById('profileBadge').style.display = app.currentUser.verified ? 'inline-flex' : 'none';
        app.statusPaintPrivacy();
        
        db.ref('posts').orderByChild('userId').equalTo(app.currentUser.uid).once('value', async (snap) => {
            let uCount = 0, uLikes = 0;
            const list = [];
            if(snap.exists()) {
                snap.forEach(c => {
                    const post = c.val();
                    if(post.userId === app.currentUser.uid) {
                        uCount++;
                        uLikes += (post.likesCount || 0);
                        list.push({ id: c.key, ...post });
                    }
                });
            }
            document.getElementById('postsCount').textContent = uCount;
            document.getElementById('totalLikes').textContent = uLikes;
            const photos = list.filter(p => p.image || p.imageUrl).length;
            const tP = document.getElementById('tilePhotos'); if (tP) tP.textContent = photos;
            const tPo = document.getElementById('tilePoems'); if (tPo) tPo.textContent = uCount;
            app.renderUserPosts(list);
            const photosEl = document.getElementById('profilePhotos');
            if (photosEl) photosEl.innerHTML = app.photosGridHtml(list);
            if (!app._friends) {
                try { const fs = await db.ref('friends/' + app.currentUser.uid).once('value'); app._friends = fs.val() || {}; } catch(e) { app._friends = {}; }
            }
            const tF = document.getElementById('tileFriends'); if (tF) tF.textContent = Object.keys(app._friends || {}).length;
            const frEl = document.getElementById('profileFriends');
            if (frEl) frEl.innerHTML = app.profileFriendsHtml();
            await app.refreshUsersAll();
            app.renderFollowLists();
            app.profileTab(app._profileTab || 'poems');
        });
    },
    renderUserPosts(posts) {
        const wrap = document.getElementById('userPosts');
        if (!wrap) return;
        app._profilePosts = posts.slice();
        if (!posts.length) { wrap.innerHTML = '<div class="empty-state"><i class="fas fa-feather"></i><p>لم تقم بنشر أي قصائد في ديوانك الخاص بعد.</p></div>'; return; }
        const openSections = Array.from(wrap.querySelectorAll('.comments-section.open')).map(el => el.id);
        wrap.innerHTML = posts.slice().reverse().map(p => app.postCardHtml(p, 'profile')).join('');
        wrap.querySelectorAll('[data-views-for]').forEach(el => {
            el.textContent = app.viewCount((app._views || {})[el.getAttribute('data-views-for')]);
        });
        openSections.forEach(id => {
            const m = String(id).match(/^comments-profile-(.+)$/);
            const sect = document.getElementById(id);
            if (m && sect) { sect.classList.add('open'); app.loadComments(m[1], 'profile'); }
        });
        app.syncFavLabels();
    },
    profileTab(name) {
        app._profileTab = name || 'poems';
        document.querySelectorAll('#page-profile .profile-tiles .ptile').forEach(b => b.classList.toggle('on', b.getAttribute('data-ptab') === app._profileTab));
        document.querySelectorAll('#page-profile .ptab-pane').forEach(pn => pn.classList.toggle('show', pn.getAttribute('data-pane') === app._profileTab));
    },
    profileFriendsHtml() {
        const list = Object.keys(app._friends || {}).map(uid => Object.assign({ uid: uid }, app._friends[uid] || {}));
        if (!list.length) return '<p class="friends-hint">لسه مفيش أصدقاء. دوّر على اسم شاعر من صفحة الأصدقاء وابعتله طلب صداقة.</p>';
        return list.map(f => app.friendRow(
            { uid: f.uid, name: f.name, image: f.image, sub: f.since ? 'صديق من ' + app.notifTime(f.since) : 'صديق' },
            '<button class="friend-btn ghost" onclick="app.openDirectChat(\'' + f.uid + '\')"><i class="fas fa-comment"></i></button>' +
            '<button class="friend-btn ghost" onclick="app.removeFriend(\'' + f.uid + '\')">إزالة</button>')).join('');
    },
    findPost(postId) {
        return (app.allPosts || []).find(p => p.id === postId) || (app._profilePosts || []).find(p => p.id === postId) || null;
    },
    // تحديث التفاعل جوه الكارت نفسه بدل إعادة رسم الفيد كله.
    // إعادة الرسم كانت بتشيل المحتوى وترجّعه، فالصفحة كانت بتنط لأولها عند أي لايك.
    updatePostLikesInPlace(postId, likes, likesCount) {
        const card = document.getElementById('post-card-' + postId) || document.getElementById('post-card-profile-' + postId);
        if (!card) return false;
        const d = app.getReactionDetails({ likes: likes });
        const btn = card.querySelector('.like-btn-container .action-btn');
        if (btn) {
            btn.className = 'action-btn' + (d.activeClass || '');
            btn.innerHTML = '<i class="' + d.iconClass + '"></i> <span>' + d.btnText + '</span>';
        }
        const icons = [];
        Object.values(likes || {}).forEach((r) => {
            let sym = '👍';
            if (r === 'love') sym = '❤️';
            else if (r === 'support') sym = '🤝';
            else if (r === 'haha') sym = '😆';
            else if (r === 'wow') sym = '😮';
            else if (r === 'sad') sym = '😢';
            if (icons.indexOf(sym) === -1) icons.push(sym);
        });
        const cluster = card.querySelector('.rx-cluster');
        if (cluster) {
            cluster.innerHTML = (icons.length ? '<span class="rx-icons">' + icons.slice(0, 3).join('') + '</span>' : '') +
                '<span class="rx-count">' + (likesCount ? likesCount + ' تفاعل' : 'لسه مفيش تفاعل') + '</span>';
        }
        return true;
    },
    applyLocalLikes(postId, likes, likesCount) {
        const apply = (list) => (list || []).forEach(x => { if (x.id === postId) { x.likes = likes; x.likesCount = likesCount; } });
        apply(app.allPosts);
        apply(app._profilePosts);
    },
    repaintPosts() {
        // أي إعادة رسم بتحفظ مكان الوقوف وترجّعه، عشان الصفحة ما تنطش لأولها
        const y = window.scrollY;
        if (y > 0) app._pendingRestore = y;
        if (app._currentPage === 'home' && document.getElementById('postsContainer')) app.renderPosts();
        if (app._currentPage === 'profile' && app._profilePosts) app.renderUserPosts(app._profilePosts);
    },
    confirmDeletePost(postId) {
        app.closePostPopovers();
        app.showCustomPopup('confirm', 'تأكيد الحذف', 'هل أنت متأكد من حذف هذه القصيدة نهائياً من منصة أشعاري وديوانك؟', () => {
            app.deletePost(postId);
        });
    },
    async deletePost(postId) {
        try {
            await db.ref(`posts/${postId}`).remove();
            app.loadProfile();
            app.showCustomPopup('success', 'تم الحذف', 'تم حذف القصيدة بنجاح من المنصة.');
        } catch(e) {
            app.showCustomPopup('error', 'خطأ', 'تعذر حذف القصيدة، يرجى المحاولة لاحقاً');
        }
    },
    // ===== نوع القصيدة: قائمة منسدلة =====
    toggleTypeMenu(ev) {
        if (ev) ev.stopPropagation();
        const box = document.getElementById('typeSelect');
        if (box) {
            const open = box.classList.toggle('open');
            if (open) app.ovPush('type'); else app.ovPop('type');
        }
        if (!app._typeOutsideBound) {
            app._typeOutsideBound = true;
            document.addEventListener('click', () => { const b = document.getElementById('typeSelect'); if (b) b.classList.remove('open'); });
        }
    },
    pickType(btn) {
        const value = btn.getAttribute('data-value');
        const label = btn.querySelector('span').textContent.trim();
        const ico = btn.getAttribute('data-ico') || 'fa-feather';
        const hidden = document.getElementById('postType'); if (hidden) hidden.value = value;
        const labelEl = document.getElementById('typeLabel'); if (labelEl) labelEl.textContent = label;
        const icoEl = document.querySelector('#typeSelect .type-ico'); if (icoEl) icoEl.className = 'fas ' + ico + ' type-ico';
        document.querySelectorAll('#typeMenu .type-opt').forEach(b => b.classList.toggle('selected', b === btn));
        const box = document.getElementById('typeSelect'); if (box) box.classList.remove('open');
        app.ovPop('type');
    },
    clearPostImage() {
        app.uploadedPostImageBase64 = '';
        const input = document.getElementById('postImage'); if (input) input.value = '';
        const img = document.getElementById('postImgPreview'); if (img) img.removeAttribute('src');
        const box = document.getElementById('imgPick'); if (box) box.classList.remove('has-img');
    },

    // ===== محرر الصورة الشخصية: تكبير وقص وإطار =====
    openCrop(file) {
        if (!file) return;
        const modal = document.getElementById('cropModal');
        const img = document.getElementById('cropImg');
        if (!modal || !img) return;
        modal.classList.add('active');
        app.bindCropGestures();
        const url = URL.createObjectURL(file);
        img.onload = () => { app.cropState = { img: img, url: url, zoom: 1, x: 0, y: 0, frame: 'none' }; app.resetCropView(); };
        img.onerror = () => { app.closeCrop(); app.showCustomPopup('error', 'صورة غير مقروءة', 'تعذر قراءة الصورة، جرّب صورة أخرى.'); };
        img.src = url;
        const z = document.getElementById('cropZoom'); if (z) z.value = 1;
        document.querySelectorAll('#cropFrames .frame-opt').forEach(b => b.classList.toggle('selected', b.getAttribute('data-frame') === 'none'));
    },
    closeCrop() {
        const modal = document.getElementById('cropModal'); if (modal) modal.classList.remove('active');
        const s = app.cropState;
        if (s && s.url) { try { URL.revokeObjectURL(s.url); } catch (e) {} }
        app.cropState = null;
    },
    bindCropGestures() {
        const stage = document.getElementById('cropStage');
        if (!stage || stage._bound) return;
        stage._bound = true;
        let drag = false, lastX = 0, lastY = 0, pinch0 = 0, zoom0 = 1;
        const start = (x, y) => { drag = true; lastX = x; lastY = y; };
        const move = (x, y) => { const s = app.cropState; if (!s || !drag) return; s.x += x - lastX; s.y += y - lastY; lastX = x; lastY = y; app.applyCrop(); };
        const stop = () => { drag = false; };
        stage.addEventListener('mousedown', e => { e.preventDefault(); start(e.clientX, e.clientY); });
        window.addEventListener('mousemove', e => { if (drag) move(e.clientX, e.clientY); });
        window.addEventListener('mouseup', stop);
        stage.addEventListener('touchstart', e => {
            const s = app.cropState; if (!s) return;
            if (e.touches.length === 1) start(e.touches[0].clientX, e.touches[0].clientY);
            else if (e.touches.length === 2) { drag = false; pinch0 = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); zoom0 = s.zoom; }
        }, { passive: true });
        stage.addEventListener('touchmove', e => {
            const s = app.cropState; if (!s) return;
            if (e.touches.length === 2 && pinch0) {
                e.preventDefault();
                const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
                app.setCropZoom(zoom0 * (d / pinch0));
            } else if (e.touches.length === 1) {
                e.preventDefault();
                move(e.touches[0].clientX, e.touches[0].clientY);
            }
        }, { passive: false });
        stage.addEventListener('touchend', e => {
            if (e.touches.length === 0) { stop(); pinch0 = 0; }
            else if (e.touches.length === 1) { start(e.touches[0].clientX, e.touches[0].clientY); pinch0 = 0; }
        });
        stage.addEventListener('wheel', e => { const s = app.cropState; if (!s) return; e.preventDefault(); app.setCropZoom(s.zoom - e.deltaY * 0.0015); }, { passive: false });
    },
    resetCropView() {
        const s = app.cropState; if (!s) return;
        const stage = document.getElementById('cropStage');
        const W = stage.clientWidth || 320, H = stage.clientHeight || 320;
        s.base = Math.max(W / s.img.naturalWidth, H / s.img.naturalHeight);
        s.zoom = 1; s.x = 0; s.y = 0;
        app.applyCrop();
    },
    applyCrop() {
        const s = app.cropState; if (!s) return;
        const stage = document.getElementById('cropStage');
        const W = stage.clientWidth || 320, H = stage.clientHeight || 320;
        const scale = s.base * s.zoom;
        const dw = s.img.naturalWidth * scale, dh = s.img.naturalHeight * scale;
        const maxX = Math.max(0, (dw - W) / 2), maxY = Math.max(0, (dh - H) / 2);
        s.x = Math.min(maxX, Math.max(-maxX, s.x));
        s.y = Math.min(maxY, Math.max(-maxY, s.y));
        s.img.style.width = dw + 'px';
        s.img.style.height = dh + 'px';
        s.img.style.left = ((W - dw) / 2 + s.x) + 'px';
        s.img.style.top = ((H - dh) / 2 + s.y) + 'px';
        const z = document.getElementById('cropZoom'); if (z && document.activeElement !== z) z.value = s.zoom;
    },
    setCropZoom(v) {
        const s = app.cropState; if (!s) return;
        s.zoom = Math.min(3, Math.max(1, Number(v) || 1));
        app.applyCrop();
    },
    pickFrame(btn) {
        const s = app.cropState; if (!s) return;
        s.frame = btn.getAttribute('data-frame');
        document.querySelectorAll('#cropFrames .frame-opt').forEach(b => b.classList.toggle('selected', b === btn));
    },
    cropToCanvas(size) {
        const s = app.cropState; if (!s) return null;
        size = size || 420;
        const stage = document.getElementById('cropStage');
        const W = stage.clientWidth || 320, H = stage.clientHeight || 320;
        const scale = s.base * s.zoom;
        const dw = s.img.naturalWidth * scale, dh = s.img.naturalHeight * scale;
        const left = (W - dw) / 2 + s.x, top = (H - dh) / 2 + s.y;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FDF5E6'; ctx.fillRect(0, 0, size, size);
        ctx.drawImage(s.img, (-left) / scale, (-top) / scale, W / scale, H / scale, 0, 0, size, size);
        const frame = s.frame || 'none';
        const ring = (radius, width, color) => { ctx.beginPath(); ctx.lineWidth = width; ctx.strokeStyle = color; ctx.arc(size / 2, size / 2, radius, 0, Math.PI * 2); ctx.stroke(); };
        if (frame === 'gold') ring(size / 2 - size * 0.03, size * 0.06, '#C5A572');
        if (frame === 'double') { ring(size / 2 - size * 0.028, size * 0.022, '#C5A572'); ring(size / 2 - size * 0.072, size * 0.016, '#C5A572'); }
        if (frame === 'ivory') ring(size / 2 - size * 0.05, size * 0.1, '#EAD9BC');
        return canvas;
    },
    async saveCrop() {
        const s = app.cropState; if (!s) return;
        const btn = document.getElementById('cropSave'); if (btn) btn.disabled = true;
        try {
            const canvas = app.cropToCanvas(420);
            const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.86));
            let stored = '';
            const uploaded = blob ? await app.uploadPhoto(blob) : null;
            if (uploaded) stored = app.cdnUrl(uploaded.url, 160);
            else stored = app.cropToCanvas(160).toDataURL('image/jpeg', 0.8);
            await db.ref(`users/${app.currentUser.uid}`).update({ profileImage: stored });
            app.currentUser.profileImage = stored;
            await app.loadCurrentUser(auth.currentUser);
            await app.syncAuthorCopies(app.currentUser.uid, { image: stored });
            app.closeCrop();
            app.loadProfile();
            app.showCustomPopup('success', 'تم التحديث', 'تم تحديث صورتك الشخصية بنجاح.');
        } catch (e) {
            app.showCustomPopup('error', 'خطأ', 'تعذر حفظ الصورة، جرّب مرة أخرى.');
        }
        if (btn) btn.disabled = false;
    },

    // ===== استعادة كلمة المرور =====
    openResetModal() {
        const typed = (document.getElementById('loginEmail').value || '').trim();
        const input = document.getElementById('resetEmail');
        if (input) input.value = typed;
        const msg = document.getElementById('resetMsg');
        if (msg) { msg.style.display = 'none'; msg.textContent = ''; }
        document.getElementById('resetModal').classList.add('active');
        setTimeout(() => { const i = document.getElementById('resetEmail'); if (i && !i.value) i.focus(); }, 200);
    },
    closeResetModal() { const m = document.getElementById('resetModal'); if (m) m.classList.remove('active'); },
    async sendResetLink() {
        const email = (document.getElementById('resetEmail').value || '').trim();
        const msg = document.getElementById('resetMsg');
        const btn = document.getElementById('resetSendBtn');
        const show = (text, ok) => { msg.textContent = text; msg.className = 'reset-msg ' + (ok ? 'ok' : 'warn'); msg.style.display = 'block'; };
        const neutral = 'لو البريد ده مسجل عندنا، هيوصلك رابط لتغيير كلمة المرور. اتفقد صندوق الوارد والسبام كمان.';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { show('اكتب بريد إلكتروني صحيح أول.', false); return; }
        if (btn) btn.disabled = true;
        try {
            await auth.sendPasswordResetEmail(email);
            show(neutral, true);
        } catch (e) {
            if (e && e.code === 'auth/too-many-requests') show('محاولات كتيرة في وقت قصير، جرّب بعد شوية.', false);
            else if (e && e.code === 'auth/invalid-email') show('اكتب بريد إلكتروني صحيح أول.', false);
            else show(neutral, true);
        }
        if (btn) btn.disabled = false;
    },

    // ===== إشعارات الموبايل (Web Push) =====
    pushSupported() { return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window); },
    async pushState() {
        if (!app.pushSupported()) return 'unsupported';
        if (Notification.permission === 'denied') return 'denied';
        try {
            const reg = await navigator.serviceWorker.getRegistration();
            const sub = reg && await reg.pushManager.getSubscription();
            return sub ? 'on' : 'off';
        } catch (e) { return 'off'; }
    },
    pushKeyToBytes(base64String) {
        const padding = '='.repeat((4 - base64String.length % 4) % 4);
        const b64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
        const raw = atob(b64);
        const out = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out;
    },
    pushSubKey(sub) {
        const json = sub && sub.toJSON ? sub.toJSON() : (sub || {});
        return String(json.endpoint || '').replace(/[^A-Za-z0-9]/g, '').slice(-24) || 'device';
    },
    async savePushSubscription(sub) {
        const json = sub.toJSON ? sub.toJSON() : sub;
        await db.ref('pushSubscriptions/' + app.currentUser.uid + '/' + app.pushSubKey(sub)).set({
            endpoint: json.endpoint,
            keys: json.keys || {},
            createdAt: new Date().toISOString(),
            ua: (navigator.userAgent || '').slice(0, 90)
        });
    },
    async removePushSubscription(sub) {
        try { await db.ref('pushSubscriptions/' + app.currentUser.uid + '/' + app.pushSubKey(sub)).remove(); } catch (e) {}
    },
    async enablePush() {
        if (!app.pushSupported()) { app.showCustomPopup('error', 'غير مدعوم', 'المتصفح ده مش بيدعم إشعارات الموبايل.'); return; }
        try {
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') { app.renderPushCard(); return; }
            const reg = await navigator.serviceWorker.ready;
            let sub = await reg.pushManager.getSubscription();
            if (!sub) {
                sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: app.pushKeyToBytes(PUSH_PUBLIC_KEY) });
            }
            await app.savePushSubscription(sub);
            app.renderPushCard();
            app.showCustomPopup('success', 'تم التفعيل', 'هيوصلك إشعار على الموبايل لما حد يتفاعل مع قصايدك.');
        } catch (e) {
            app.showCustomPopup('error', 'تعذر التفعيل', 'جرّب تفتح الموقع من كروم وتضغط تفعيل تاني.');
        }
    },
    // الاشتراك ممكن يموت من غير ما حد يعرف (تحديث كروم، مسح بيانات الموقع، انتهاء صلاحية).
    // بنتأكد كل ما يفتح صفحة الإشعارات: لو الإذن مفتوح ومفيش اشتراك، بنعمل واحد، ولو فيه بنحدّثه في الداتابيز.
    async ensurePushFresh() {
        try {
            if (!app.pushSupported() || Notification.permission !== 'granted') return;
            const reg = await navigator.serviceWorker.ready;
            let sub = await reg.pushManager.getSubscription();
            if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: app.pushKeyToBytes(PUSH_PUBLIC_KEY) });
            if (sub) await app.savePushSubscription(sub);
        } catch (e) {}
    },
    // إشعار تجريبي للجهاز ده نفسه — بيبعت لنفس اشتراكه ويقول النتيجة بصراحة
    async testPush() {
        try {
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription();
            if (!sub) { app.showCustomPopup('error', 'مفيش اشتراك', 'فعّل إشعارات الموبايل الأول.'); return; }
            const token = await auth.currentUser.getIdToken();
            const r = await fetch('https://ash3ari.vercel.app/api/push', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                body: JSON.stringify({ toUid: app.currentUser.uid, notificationId: 'test-' + Date.now(), self: true, title: 'أشعاري', body: 'إشعار تجريبي — لو وصلك، إشعارات الموبايل شغالة.', subscriptions: [sub.toJSON()] })
            });
            const j = await r.json().catch(() => ({}));
            if (j && j.sent > 0) app.showCustomPopup('success', 'اتبعت', 'لو مظهرش على الشاشة خلال ثواني، الإشعارات مقفولة من إعدادات كروم أو النظام.');
            else app.showCustomPopup('error', 'مابعتش', 'السيرفر رد بـ ' + r.status + (j && j.error ? ' (' + j.error + ')' : '') + '. ابعتلي الرسالة دي.');
        } catch (e) {
            app.showCustomPopup('error', 'مابعتش', 'حصل خطأ في الاتصال بالسيرفر.');
        }
    },
    async disablePush() {
        try {
            const reg = await navigator.serviceWorker.getRegistration();
            const sub = reg && await reg.pushManager.getSubscription();
            if (sub) { await app.removePushSubscription(sub); await sub.unsubscribe(); }
        } catch (e) {}
        app.renderPushCard();
    },
    async renderPushCard() {
        const box = document.getElementById('pushCard');
        if (!box || !app.currentUser) return;
        // لو آخر إشعار حاولنا نبعته فشل، بنقول السبب هنا بدل ما يضيع
        app._pushDiag = (function () {
            const l = app._lastPush;
            if (!l) return '';
            if (l.error) return 'آخر محاولة إشعار: خطأ في الاتصال (' + l.error + ')';
            const w = l.web || {}, f = l.fcm || {};
            const rw = w.result || {}, rf = f.result || {};
            if ((rw.sent || 0) + (rf.sent || 0) > 0) return '';
            const parts = [];
            if (w.error) parts.push('متصفح: ' + w.error);
            else if (w.status) parts.push('متصفح ' + w.status + (rw.error ? ' (' + rw.error + ')' : (rw.reason ? ' (' + rw.reason + ')' : '')));
            if (f.error) parts.push('تطبيق: ' + f.error);
            else if (f.status) parts.push('تطبيق ' + f.status + (rf.error ? ' (' + rf.error + ')' : (rf.reason ? ' (' + rf.reason + ')' : '')));
            if (!parts.length) return '';
            return 'آخر محاولة إشعار مابعتتش: ' + parts.join(' — ');
        })();
        const state = await app.pushState();
        if (state === 'unsupported') { box.innerHTML = ''; return; }
        if (state === 'on') {
            box.innerHTML = '<div class="push-card on"><i class="fas fa-bell"></i><div><strong>إشعارات الموبايل مفعّلة</strong><span>هيوصلك إشعار على الجهاز ده لما حد يتفاعل مع قصايدك.</span></div><button onclick="app.testPush()">جرّب</button><button onclick="app.disablePush()">إيقاف</button></div>';
            if (app._pushDiag) box.innerHTML += '<div class="push-card" style="margin-top:8px"><i class="fas fa-triangle-exclamation"></i><div><strong>تشخيص الإشعارات</strong><span>' + app.escapeHtml(app._pushDiag) + '</span></div></div>';
        } else if (state === 'denied') {
            box.innerHTML = '<div class="push-card"><i class="fas fa-bell-slash"></i><div><strong>الإشعارات متوقفة من إعدادات المتصفح</strong><span>افتح إعدادات الموقع في كروم واسمح بالإشعارات، وبعدها ارجع هنا.</span></div></div>';
        } else {
            box.innerHTML = '<div class="push-card"><i class="fas fa-bell"></i><div><strong>فعّل إشعارات الموبايل</strong><span>دوسة واحدة، وهيوصلك إشعار على الجهاز لما حد يعلّق أو يتفاعل مع قصايدك.</span></div><button onclick="app.enablePush()">تفعيل</button></div>';
        }
    },
    // إشعار الطرف التاني على قناتين مستقلتين: المتصفح (Web Push) والتطبيق (FCM).
    // كل واحدة بتتبعت لوحدها، وفشل واحدة مابيمنعش التانية.
    async pushNotify(toUid, payload) {
        if (!toUid || !payload || !payload.notificationId) return;
        if (!app.currentUser || toUid === app.currentUser.uid) return;
        if (!auth.currentUser) return;
        const title = payload.title || 'أشعاري';
        const text = payload.body || '';
        const url = payload.url || './index.html#notifications';
        const out = { at: Date.now(), to: toUid, web: null, fcm: null };
        let token = '';
        try { token = await auth.currentUser.getIdToken(); } catch (e) { out.error = 'token'; app._lastPush = out; return; }

        // 1) المتصفح: الاشتراكات بتتقرا من هنا لأن السيرفر مالوش صلاحية قراءة بعد ما نقفل القاعدة
        try {
            const snap = await db.ref('pushSubscriptions/' + toUid).once('value');
            const subs = snap.val();
            const list = subs ? Object.keys(subs).map(k => subs[k]).filter(s => s && s.endpoint && s.keys) : [];
            if (list.length) {
                const r = await fetch('https://ash3ari.vercel.app/api/push', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                    body: JSON.stringify({ toUid: toUid, notificationId: payload.notificationId, title: title, body: text, url: url, subscriptions: list })
                });
                out.web = { status: r.status, result: await r.json().catch(() => ({})) };
            }
        } catch (e) { out.web = { error: String(e && e.message || e) }; }

        // 2) التطبيق: السيرفر بيقرا توكنات الجهاز من users/{uid}/fcmTokens بنفسه
        try {
            const r = await fetch('https://ash3ari.vercel.app/api/push-fcm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                body: JSON.stringify({ toUid: toUid, title: title, body: text, data: { url: url, notificationId: payload.notificationId } })
            });
            out.fcm = { status: r.status, result: await r.json().catch(() => ({})) };
        } catch (e) { out.fcm = { error: String(e && e.message || e) }; }

        app._lastPush = out;
        const sentWeb = (out.web && out.web.result && out.web.result.sent) || 0;
        const sentFcm = (out.fcm && out.fcm.result && out.fcm.result.sent) || 0;
        if (!sentWeb && !sentFcm) { try { console.warn('push not sent', toUid, JSON.stringify(out)); } catch (e) {} }
    },

    changePhoto() { document.getElementById('editImage').click(); document.getElementById('editImage').onchange = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) app.openCrop(f); }; },
    async uploadProfileImg(file) {
        try {
            const dataUrl = await app.compressImage(file, 400, 0.85);
            let stored = dataUrl;
            const blob = await app.dataUrlToBlob(dataUrl);
            const uploaded = blob ? await app.uploadPhoto(blob) : null;
            if (uploaded) stored = app.cdnUrl(uploaded.url, 160);
            await db.ref(`users/${app.currentUser.uid}`).update({ profileImage: stored });
            app.currentUser.profileImage = stored;
            await app.loadCurrentUser(auth.currentUser);
            await app.syncAuthorCopies(app.currentUser.uid, { image: stored });
            app.loadProfile();
            app.showCustomPopup('success', 'تم التحديث', 'تم تحديث صورتك الشخصية بنجاح.');
        } catch(err){}
    },
    openEditModal() {
        const em = document.getElementById('editEmail');
        if (em) em.textContent = app.currentUser.email || '';
        document.getElementById('editUsername').value = app.currentUser.username;
        const pass = document.getElementById('editPassword');
        if (pass) { pass.value = ''; pass.type = 'password'; pass.setAttribute('autocomplete', 'new-password'); }
        document.getElementById('editModal').classList.add('active');
    },
    closeEditModal() {
        document.getElementById('editModal').classList.remove('active');
        const pass = document.getElementById('editPassword');
        if (pass) { pass.value = ''; pass.type = 'text'; pass.setAttribute('autocomplete', 'off'); }
    },
    async saveProfile() {
        const name = document.getElementById('editUsername').value.trim();
        const pass = document.getElementById('editPassword').value;
        if(!name) return;
        try {
            await db.ref(`users/${app.currentUser.uid}`).update({ username: name });
            if(pass && pass.length >= 6) { await auth.currentUser.updatePassword(pass); }
            app.closeEditModal();
            await app.loadCurrentUser(auth.currentUser);
            await app.syncAuthorCopies(app.currentUser.uid, { name: name });
            app.loadProfile();
            app.showCustomPopup('success', 'تم الحفظ', 'تم حفظ التعديلات وتحديث بياناتك بنجاح.');
        } catch(e) { app.showCustomPopup('error', 'خطأ', 'حدث خطأ أثناء حفظ البيانات الجديدة.'); }
    },
    deleteAccount() {
        app.showCustomPopup('confirm', 'حذف الحساب نهائياً', 'هل أنت متأكد جداً من رغبتك في مسح حسابك الأدبي بالكامل ومعه كافة قصائدك وتفاعلاتك؟ لا يمكن التراجع!', async () => {
            try {
                const uid = app.currentUser.uid;
                // حذف قصائد المستخدم
                const postsSnap = await db.ref('posts').orderByChild('userId').equalTo(uid).once('value');
                if(postsSnap.exists()){
                    postsSnap.forEach(c => { db.ref(`posts/${c.key}`).remove(); });
                }
                // الحالات بتتشال واحدة واحدة (القواعد بتسمح لصاحبها يمسح كل حالة لوحدها)
                try {
                    const stSnap = await db.ref('statuses/' + uid).once('value');
                    const jobs = [];
                    stSnap.forEach(c => jobs.push(db.ref('statuses/' + uid + '/' + c.key).remove().catch(() => {})));
                    await Promise.all(jobs);
                } catch (e) {}
                await db.ref(`users/${uid}`).remove();
                await db.ref(`notifications/${uid}`).remove();
                await db.ref(`verifications/${uid}`).remove();
                await auth.currentUser.delete();
                app.showCustomPopup('success', 'تم الحذف', 'تم مسح الحساب نهائياً، نأمل بلقائك مجدداً.');
            } catch(e) {
                app.showCustomPopup('error', 'خطأ في العملية', 'لحماية حسابك، يرجى إعادة تسجيل الدخول مجدداً ثم محاولة حذف الحساب.');
            }
        });
    },

    // حذف حساب أي شاعر (للأدمن بس). بنمسح الحاجات المتربطة الأول وسجل الحساب آخر حاجة،
    // وبنقول بالظبط ايه اللي اتشال و ايه اللي القواعد منعته، بدل ما نقول "تم" وهو محصلش.
    adminDeleteUser() {
        const poet = app._poet || {};
        const uid = poet.uid;
        if (!uid || !app.currentUser || !app.currentUser.isAdmin || uid === app.currentUser.uid) return;
        const name = poet.name || 'الشاعر';
        app.showCustomPopup('confirm', 'حذف حساب نهائي', 'هيتشال حساب «' + app.escapeHtml(name) + '» وكل حاجة متربطة بيه: قصايده، إشعاراته، أصدقاؤه، محادثاته، وتوثيقه. مش هينفع نرجّعه. متأكد؟', async () => {
            const done = [], failed = [];
            let poems = 0;
            const kill = async (path, label) => {
                try {
                    const s = await db.ref(path).once('value');
                    if (!s.exists()) return;
                    await db.ref(path).remove();
                    done.push(label);
                } catch (e) { failed.push(label); }
            };
            await kill('verifications/' + uid, 'طلب التوثيق');
            await kill('notifications/' + uid, 'الإشعارات');
            await kill('friends/' + uid, 'الأصدقاء');
            await kill('userConversations/' + uid, 'المحادثات');
            await kill('favorites/' + uid, 'المفضلة');
            await kill('pushSubscriptions/' + uid, 'إشعارات الموبايل');
            await kill('presence/' + uid, 'سجل الحضور');
            await kill('friendRequests/' + uid, 'طلبات الصداقة');
            await kill('friendRequestsSent/' + uid, 'طلبات الصداقة المرسلة');
            try {
                const snap = await db.ref('posts').once('value');
                const jobs = [];
                snap.forEach(c => {
                    const v = c.val() || {};
                    if (v.userId === uid) jobs.push(db.ref('posts/' + c.key).remove().then(() => { poems++; }).catch(() => { failed.push('قصيدة'); }));
                });
                await Promise.all(jobs);
            } catch (e) { failed.push('القصايد'); }
            await kill('users/' + uid, 'سجل الحساب');
            const removed = done.slice();
            const line = (removed.length || poems ? 'اتشال: ' + (poems ? poems + ' قصيدة، ' : '') + (removed.length ? removed.join('، ') : 'مفيش حاجات متربطة') + '. ' : 'مفيش حاجة اتشالت. ')
                + (failed.length ? 'القواعد منعت: ' + failed.join('، ') + '. الحساب لسه موجود، ومحتاج تعديل في القواعد عشان يتمسح.' : 'الحساب مش موجود في الموقع خلاص.');
            app.showCustomPopup(failed.length ? 'error' : 'success', failed.length ? 'الحذف ما كملش' : 'اتحذف', line);
            if (!failed.length) { app.navigate('home'); }
        });
    },

    // ============ شيت الإضافة: منشور أو حالة ============
    openAddSheet() {
        if (!app.currentUser) { app.showCustomPopup('error', 'تسجيل الدخول', 'سجّل دخول الأول عشان تضيف حاجة.'); return; }
        const el = document.getElementById('addSheet');
        if (!el) return;
        el.classList.add('show');
        app.ovPush('addsheet');
    },
    closeAddSheet() {
        const el = document.getElementById('addSheet');
        if (el) el.classList.remove('show');
        app.ovPop('addsheet');
    },
    pickAddMode(mode) {
        app.closeAddSheet();
        setTimeout(() => {
            if (mode === 'status') app.openStatusAdd();
            else app.openAddPostModal();
        }, 80);
    },

    // ============ الحالات (تختفي بعد 24 ساعة) ============
    STATUS_TTL: 24 * 60 * 60 * 1000,
    STATUS_COLORS: ['#7a4a1e', '#1f6f5c', '#284b7a', '#6a2f5e', '#8a2f2f', '#2f2f33'],
    MSG_REACTIONS: ['👍', '❤️', '😂', '😮', '😢', '🙏'],
    BUILD: '2026-12-20 a94',
    STATUS_PRIV_LABEL: { friends: 'الأصدقاء', all: 'الجميع', me: 'أنا فقط' },
    statusDImg: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iOTAiIGhlaWdodD0iOTAiIHZpZXdCb3g9IjAgMCA5MCA5MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSI0NSIgY3k9IjQ1IiByPSI0NSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==',
    statusAgo(ts) {
        const n = Number(ts) || 0;
        if (!n) return '';
        const diff = Math.max(0, Date.now() - n);
        const m = Math.floor(diff / 60000);
        if (m < 1) return 'الآن';
        if (m < 60) return 'من ' + m + ' دقيقة';
        const h = Math.floor(m / 60);
        return 'من ' + h + ' ساعة';
    },
    // «شفت الحالة» بقت محفوظة في سجل الحساب نفسه، مش على الجهاز،
    // عشان تفضل موجودة بعد الخروج والدخول ومن أي جهاز تاني
    statusSeenMap() {
        const fromUser = (app.currentUser && app.currentUser.statusSeen) || {};
        let local = {};
        try { local = JSON.parse(localStorage.getItem('ash3ari_seen_status') || '{}') || {}; } catch (e) {}
        return Object.assign({}, local, fromUser);
    },
    statusMarkSeen(sid) {
        if (!sid || !app.currentUser) return;
        app.currentUser.statusSeen = app.currentUser.statusSeen || {};
        if (app.currentUser.statusSeen[sid]) return;
        app.currentUser.statusSeen[sid] = true;
        try { localStorage.setItem('ash3ari_seen_status', JSON.stringify(app.currentUser.statusSeen)); } catch (e) {}
        try { db.ref('users/' + app.currentUser.uid + '/statusSeen/' + sid).set(true).catch(() => {}); } catch (e) {}
    },

    // ===== خصوصية الحالة =====
    statusPrivacyValue() {
        const v = (app.currentUser || {}).statusPrivacy;
        return (v === 'all' || v === 'me') ? v : 'friends';
    },
    statusPaintPrivacy() {
        const l1 = document.getElementById('statusPrivacyLabel');
        if (l1) l1.textContent = app.STATUS_PRIV_LABEL[app.statusPrivacyValue()];
        const l2 = document.getElementById('stAddPrivacy');
        if (l2) l2.textContent = app.STATUS_PRIV_LABEL[app.statusPrivacyValue()];
    },
    openStatusPrivacy() {
        const box = document.getElementById('statusPrivacy');
        if (!box) return;
        const cur = app.statusPrivacyValue();
        Array.prototype.forEach.call(box.querySelectorAll('.sheet-opt'), o => {
            o.classList.toggle('on', o.getAttribute('data-priv') === cur);
        });
        box.classList.add('show');
        app.ovPush('statuspriv');
    },
    closeStatusPrivacy() {
        const b = document.getElementById('statusPrivacy');
        if (b) b.classList.remove('show');
        app.ovPop('statuspriv');
    },
    async setStatusPrivacy(v) {
        if (!app.currentUser) return;
        if (['friends', 'all', 'me'].indexOf(v) === -1) return;
        try {
            await db.ref('users/' + app.currentUser.uid + '/statusPrivacy').set(v);
        } catch (e) {
            app.showCustomPopup('error', 'ماحصلش', 'خصوصية الحالة ماتغيرتش، جرّب تاني.');
            return;
        }
        app.currentUser.statusPrivacy = v;
        app.statusPaintPrivacy();
        app.closeStatusPrivacy();
        app.loadStatuses();
    },

    // هل الحالة دي تظهر للمشاهد؟ الجمهور بيتحدد وقت النشر في حقل privacy
    // (all / friends / me). الحالة القديمة اللي ملهاش privacy بتمشي على
    // الخصوصية الحالية لصاحبها، زي ما كان بيحصل قبل كده.
    statusVisibleTo(it, ownerUid, viewerUid, isFriend, ownerPrivacyNow) {
        if (!it) return false;
        if (ownerUid === viewerUid) return true;
        const p = (typeof it.privacy === 'string') ? it.privacy : '';
        if (p === 'me') return false;
        if (p === 'friends') return !!isFriend;
        if (p === 'all') return true;
        const cur = (ownerPrivacyNow === 'all' || ownerPrivacyNow === 'me') ? ownerPrivacyNow : 'friends';
        if (cur === 'me') return false;
        if (cur === 'all') return true;
        return !!isFriend;
    },

    // ===== تحميل الحالات ورسم الشريط =====
    async loadStatuses() {
        const bar = document.getElementById('statusBar');
        if (!bar) return;
        app.statusPaintPrivacy();
        if (!app.currentUser) { bar.innerHTML = ''; return; }
        const me = app.currentUser.uid;
        const now = Date.now();
        const expired = [];
        let friends = {};
        try { const f = await db.ref('friends/' + me).once('value'); friends = f.val() || {}; } catch (e) {}
        const grab = async (uid) => {
            const live = [];
            try {
                const snap = await db.ref('statuses/' + uid).once('value');
                const items = [];
                snap.forEach(c => items.push(Object.assign({ id: c.key }, c.val() || {})));
                // الحالات القديمة اللي اتنشرت قبل ما الجمهور يتسجّل معاها ملهاش privacy،
                // فبتتحسب بالخصوصية الحالية لصاحبها زي الأول — بنقراها مرة واحدة بس لو محتاجينها.
                let ownerPrivacy = null;
                if (items.some(it => !it.privacy)) {
                    try { const p = await db.ref('users/' + uid + '/statusPrivacy').once('value'); ownerPrivacy = p.val(); } catch (e) {}
                }
                items.forEach(it => {
                    if (!(Number(it.expiresAt || 0) > now)) { expired.push({ uid: uid, id: it.id }); return; }
                    if (!app.statusVisibleTo(it, uid, me, !!friends[uid], ownerPrivacy)) return;
                    live.push(it);
                });
            } catch (e) {}
            live.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
            return live;
        };
        app._statusMine = await grab(me);
        const uids = Object.keys(friends).filter(u => u && u !== me);
        const rows = await Promise.all(uids.map(async (uid) => {
            const live = await grab(uid);
            if (!live.length) return null;
            const f = friends[uid] || {};
            return { uid: uid, name: f.name || live[0].username || 'شاعر', image: f.image || live[0].userImage || '', items: live };
        }));
        app._statusFriends = rows.filter(Boolean);
        app.renderStatusBar();
        // اللي عدّت عليه 24 ساعة بيتشال فعلاً من قاعدة البيانات، مش بيتخبّى بس
        expired.forEach(x => {
            db.ref('statuses/' + x.uid + '/' + x.id).remove()
                .then(() => db.ref('statusViews/' + x.uid + '/' + x.id).remove().catch(() => {}))
                .catch(() => {});
        });
    },
    renderStatusBar() {
        const bar = document.getElementById('statusBar');
        if (!bar) return;
        if (!app.currentUser) { bar.innerHTML = ''; return; }
        const seen = app.statusSeenMap();
        const dImg = app.statusDImg;
        const mine = app._statusMine || [];
        let html = '';
        const meImg = app.currentUser.profileImage || dImg;
        if (mine.length) {
            const allSeen = mine.every(s => seen[s.id]);
            html += '<div class="st-item" onclick="app.openStatusViewer(\'' + app.currentUser.uid + '\')">'
                + '<div class="st-ring ' + (allSeen ? '' : 'unseen') + '"><img src="' + app.escapeHtml(meImg) + '" alt="" onerror="this.src=\'' + dImg + '\'"></div>'
                + '<div class="st-plus" onclick="event.stopPropagation();app.openStatusAdd()"><i class="fas fa-plus"></i></div>'
                + '<div class="st-name mine">حالتي</div></div>';
        } else {
            html += '<div class="st-item" onclick="app.openStatusAdd()"><div class="st-add"><i class="fas fa-plus"></i></div><div class="st-name mine">حالتي</div></div>';
        }
        (app._statusFriends || []).forEach(g => {
            const unseen = g.items.some(s => !seen[s.id]);
            html += '<div class="st-item" onclick="app.openStatusViewer(\'' + g.uid + '\')">'
                + '<div class="st-ring ' + (unseen ? 'unseen' : '') + '"><img src="' + app.escapeHtml(g.image || dImg) + '" alt="" onerror="this.src=\'' + dImg + '\'"></div>'
                + '<div class="st-name">' + app.escapeHtml(g.name) + '</div></div>';
        });
        bar.innerHTML = html;
    },

    // ===== إضافة حالة =====
    openStatusAdd() {
        if (!app.currentUser) { app.showCustomPopup('error', 'تسجيل الدخول', 'سجّل دخول الأول عشان تضيف حالة.'); return; }
        app._stBg = app.STATUS_COLORS[0];
        app._stImage = null;
        app._stMedia = null;
        const ta = document.getElementById('stAddText');
        if (ta) ta.value = '';
        const prev = document.getElementById('stAddPreview');
        if (prev) { prev.classList.remove('has-img', 'has-video'); prev.style.background = app._stBg; }
        const img = document.getElementById('stAddImg');
        if (img) img.src = '';
        const vid = document.getElementById('stAddVideo');
        if (vid) { try { vid.pause(); } catch (e) {} vid.removeAttribute('src'); }
        app._stTrim = null;
        app._stUploaded = null;
        const trim = document.getElementById('stTrim');
        if (trim) trim.classList.remove('show');
        const strip = document.getElementById('stTrimStrip');
        if (strip) strip.innerHTML = '';
        const file = document.getElementById('stAddFile');
        if (file) file.value = '';
        app.statusPaintColors();
        app.statusPaintPrivacy();
        const box = document.getElementById('statusAdd');
        if (box) { box.classList.add('show'); app.ovPush('statusadd'); }
        setTimeout(() => { const t = document.getElementById('stAddText'); if (t) t.focus(); }, 140);
    },
    closeStatusAdd() {
        const b = document.getElementById('statusAdd');
        if (b) b.classList.remove('show');
        const ed = document.getElementById('videoEdit');
        const v = document.getElementById('vedVideo');
        if (v) { try { v.pause(); } catch (e) {} }
        if (ed) ed.classList.remove('show');
        app.ovPop('statusadd');
    },
    statusPaintColors() {
        const box = document.getElementById('stColors');
        if (!box) return;
        box.innerHTML = app.STATUS_COLORS.map(c =>
            '<button type="button" class="' + (c === app._stBg ? 'on' : '') + '" style="background:' + c + '" onclick="app.pickStatusColor(\'' + c + '\')" aria-label="لون"></button>'
        ).join('');
    },
    pickStatusColor(c) {
        app._stBg = c;
        const prev = document.getElementById('stAddPreview');
        if (prev && !app._stImage) prev.style.background = c;
        app.statusPaintColors();
    },
    // اختيار واحد للصورة والفيديو. الفيديو أقصى مدته 15 ثانية، ولو أطول بنرفضه برسالة واضحة.
    // نوع الملف على أندرويد بييجي فاضي أحياناً من المعرض، فبنحكم بالامتداد
    // وبعدين بنجرب نشغّله كفيديو. مش بنحول أي حاجة لمسار الصور قبل ما نتأكد.
    statusProbeVideo(f) {
        return new Promise((res) => {
            let u = '';
            try { u = URL.createObjectURL(f); } catch (e) { res(false); return; }
            const v = document.createElement('video');
            v.preload = 'metadata';
            v.muted = true;
            v.playsInline = true;
            let done = false;
            const fin = (ok) => {
                if (done) return;
                done = true;
                try { URL.revokeObjectURL(u); } catch (e) {}
                res(ok);
            };
            v.onloadedmetadata = () => fin(!!v.videoWidth);
            v.onloadeddata = () => fin(!!v.videoWidth);
            v.onerror = () => fin(false);
            setTimeout(() => fin(!!v.videoWidth), 3500);
            v.src = u;
        });
    },
    async statusAddPick(input) {
        const f = input && input.files && input.files[0];
        if (!f) return;
        const prev = document.getElementById('stAddPreview');
        const imgEl = document.getElementById('stAddImg');
        const vidEl = document.getElementById('stAddVideo');
        const name = String(f.name || '');
        const type = String(f.type || '');
        const extVideo = /\.(mp4|mov|webm|m4v|3gp|mkv|avi|hevc|ts)$/i.test(name);
        const extImage = /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(name);
        let isVideo = /^video\//.test(type) || extVideo;
        if (!isVideo && !/^image\//.test(type) && !extImage) {
            // نوع مش معروف ولا امتداد معروف: بنجرب نشغّله، ولو اشتغل يبقى فيديو
            isVideo = await app.statusProbeVideo(f);
        }
        app._stBranch = isVideo ? 'video' : 'image';
        if (!isVideo) {
            const reader = new FileReader();
            reader.onload = (e) => {
                app._stMedia = { kind: 'image', dataUrl: e.target.result };
                if (imgEl) imgEl.src = e.target.result;
                if (vidEl) { try { vidEl.pause(); } catch (err) {} vidEl.removeAttribute('src'); }
                if (prev) { prev.classList.add('has-img'); prev.classList.remove('has-video'); }
            };
            reader.readAsDataURL(f);
            return;
        }
        // نسخة خاصة بينا من الملف، مش مرجع للـ input اللي المتصفح ممكن يفرغه
        let blob = f;
        try { blob = f.slice ? f.slice(0, f.size, f.type || 'video/mp4') : f; } catch (e) { blob = f; }
        app._stFileBlob = blob;
        app._stFileName = name || ('clip.' + (/webm/i.test(type) ? 'webm' : 'mp4'));
        app._stFileKey = 'st-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
        app._upState = null;
        app.statusStoreFile(app._stFileKey, blob);
        const url = URL.createObjectURL(blob);
        // أداة القص تظهر فوراً، والفريمات والمقابض تتملي لما نعرف مدة الفيديو
        if (vidEl) { vidEl.src = url; vidEl.load(); }
        if (imgEl) imgEl.removeAttribute('src');
        if (prev) { prev.classList.add('has-video'); prev.classList.remove('has-img'); }
        app.openVideoEdit(url);
        app.statusTrimLoading('جاري قراءة مدة الفيديو...');
        app.statusReadVideo(url).then((dur) => {
            if (!dur || !isFinite(dur) || dur <= 0) { app.statusPrepareOnServer(blob); return; }
            app._stMedia = { kind: 'video', dataUrl: url, blob: blob, duration: Math.round(dur * 10) / 10 };
            app.statusOpenTrimmer(app._stMedia);
        }).catch(() => { app.statusPrepareOnServer(blob); });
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
    async publishStatus() {
        const me = app.currentUser;
        if (!me) return;
        // لو النشر شغال بالفعل، الضغط التاني بيتجاهل: الرفع بيكمل لوحده،
        // والضغط الزيادة كان بيعمل رفع تاني من الأول وحالة مكررة
        if (app._pubBusy) return;
        app._pubBusy = true;
        const ta = document.getElementById('stAddText');
        const text = String((ta && ta.value) || '').trim();
        const media = app._stMedia || (app._stImage ? { kind: 'image', dataUrl: app._stImage } : null);
        if (!text && !media) {
            app.showCustomPopup('error', 'حالة فاضية', 'اكتب حاجة أو اختار صورة أو فيديو الأول.');
            return;
        }
        app.statusSetProgress(3, 'جاري النشر...');
        try {
            let kind = 'text', imageUrl = '', videoUrl = '', duration = 0;
            if (media && media.kind === 'image') {
                const blob = await app.dataUrlToBlob(media.dataUrl);
                const up = blob ? await app.uploadPhoto(blob) : null;
                if (up && up.url) { kind = 'image'; imageUrl = app.cdnUrl(up.url, 1000); }
            } else if (media && media.kind === 'video') {
                const tr = app._stTrim || { start: 0, end: Math.min(15, media.duration || 15) };
                const len = Math.round((tr.end - tr.start) * 10) / 10;
                if (media.remote && app._stUploaded) {
                    // المقطع اللي الموبايل مش قادر يقراه: اترفع وقت الاختيار، وبنقصه على كلاوديناري
                    videoUrl = app.statusTrimUrl(app._stUploaded.url, tr.start, tr.end);
                    duration = len;
                    app.statusSetProgress(90, 'جاري نشر الحالة...');
                } else {
                    // الأساسي: بنقص على الموبايل، واللي بيترفع هو الجزء المختار بس
                    // القص بقى على السيرفر دايماً: بنرفع الفيديو مرة واحدة، وكلاوديناري
                    // بيقص الجزء اللي اختاره وقت العرض. مفيش اعتماد على تسجيل على الموبايل.
                    let up = null;
                    app.statusDiag('', '', '');
                    {
                        const hintEl = document.querySelector('.st-trim-max');
                        if (hintEl) hintEl.textContent = 'الفيديو بيترفع مرة واحدة، والقص بيتم على السيرفر';
                    }
                    if (!videoUrl) {
                        // لو القص على الموبايل فشل: بنرفع المقطع كله ونقصه على كلاوديناري (خطة احتياطية)
                        const blob = await app.statusRecoverFile(media);
                        if (blob && blob.size) {
                            for (let attempt = 0; attempt < 3 && !(up && up.url); attempt++) {
                                // لو الأجزاء نفسها استنفدت محاولاتها، مفيش فايدة نعيد اللفة كلها:
                                // الحالة محفوظة، فالرسالة بتطلب منه يدوس نشر تاني ويكمل من نفس المكان
                                if (up && up.resumeAt !== undefined) break;
                                if (attempt) app.statusSetProgress(3, 'الشبكة قطعت، بنعيد الرفع... محاولة ' + (attempt + 1));
                                up = await app.uploadVideoWithProgress(blob, (p) => {
                                    app.statusSetProgress(3 + Math.round(p * 0.92), 'جاري رفع الفيديو كله... ' + p + '%');
                                });
                            }
                            if (up && up.error) {
                                // بنحتفظ بأول فشل (هو الأهم) وبنضيف فشل الخطة الاحتياطية جنبه
                                const prev = app._stDiag || {};
                                const extra = 'الاحتياطي: ' + (up.error.status || '') + ' ' + (up.error.message || '');
                                if (prev.stage) app.statusDiag(prev.stage, prev.code, (prev.msg ? prev.msg + ' · ' : '') + extra);
                                else app.statusDiag('الرفع', up.error.status, up.error.message);
                            }
                        } else {
                            app.statusDiag('قراءة الفيديو', 'nofile', 'الملف اتشال من ذاكرة المتصفح، اختار الفيديو تاني');
                        }
                        if (up && up.url) { videoUrl = app.statusTrimUrl(up.url, tr.start, tr.end); duration = len; }
                    }
                }
                if (!videoUrl) {
                    app.statusSetProgress(null);
                    const d = app._stDiag || {};
                    const parts = [];
                    if (d.stage) parts.push('المرحلة: ' + d.stage);
                    if (d.code) parts.push('الكود: ' + d.code);
                    if (d.msg) parts.push(d.msg);
                    const us = app._upState;
                    if (us && us.total && us.offset > 0) parts.push('اترفع ' + Math.round((us.offset / us.total) * 100) + '٪ ومحفوظ، هيكمل من نفس المكان');
                    parts.push('دوس نشر تاني');
                    app.showCustomPopup('error', 'الفيديو ماترفعش', parts.join(' · '));
                    return;
                }
                kind = 'video';
            }
            app.statusSetProgress(96, 'جاري نشر الحالة...');
            const ref = db.ref('statuses/' + me.uid).push();
            const now = Date.now();
            await ref.set({
                userId: me.uid,
                username: me.username || 'شاعر',
                userImage: me.profileImage || '',
                kind: kind,
                text: text,
                imageUrl: imageUrl,
                videoUrl: videoUrl,
                duration: duration,
                bg: app._stBg || app.STATUS_COLORS[0],
                // الجمهور وقت النشر نفسه: تغيير الخصوصية بعد كده مش بيغيّر حالة اتنشرت خلاص.
                privacy: app.statusPrivacyValue(),
                createdAt: now,
                expiresAt: now + app.STATUS_TTL
            });
            app._stImage = null;
            app._stMedia = null;
            app._stTrim = null;
            app._stUploaded = null;
            app._upState = null;
            app.statusDropFile(app._stFileKey);
            app._stFileKey = null;
            app.closeStatusAdd();
            await app.loadStatuses();
            app.openStatusViewer(me.uid);
        } catch (e) {
            app.showCustomPopup('error', 'الحالة ماتنشرتش', 'جرّب تاني بعد لحظة.');
        } finally {
            app._pubBusy = false;
        }
        app.statusSetProgress(null);
    },

    // ===== عارض الحالة =====
    openStatusViewer(uid) {
        if (!app.currentUser || !uid) return;
        const isMine = uid === app.currentUser.uid;
        const group = isMine
            ? { uid: uid, name: 'حالتي', image: app.currentUser.profileImage || '', items: app._statusMine || [] }
            : (app._statusFriends || []).filter(g => g.uid === uid)[0];
        if (!group || !group.items || !group.items.length) return;
        app._stvGroup = group;
        app._stvMine = isMine;
        app._stvIndex = 0;
        const el = document.getElementById('statusViewer');
        if (!el) return;
        el.classList.add('show');
        app.statusBindGestures();
        app.ovPush('statusv');
        const del = document.getElementById('stvDel');
        if (del) del.style.display = isMine ? 'flex' : 'none';
        app.renderStatusAt(0);
    },
    renderStatusAt(i) {
        const g = app._stvGroup;
        if (!g) return;
        const items = g.items;
        if (i < 0) i = 0;
        if (i >= items.length) { app.closeStatusViewer(); return; }
        app._stvIndex = i;
        const it = items[i];
        const bars = document.getElementById('stvBars');
        if (bars) bars.innerHTML = items.map((x, k) => '<div class="stv-bar"><i class="' + (k < i ? 'done' : '') + '" id="stvbar-' + k + '"></i></div>').join('');
        const avatar = document.getElementById('stvAvatar');
        if (avatar) avatar.src = g.image || it.userImage || app.statusDImg;
        const nameEl = document.getElementById('stvName');
        if (nameEl) nameEl.textContent = app._stvMine ? 'حالتي' : (g.name || it.username || 'شاعر');
        const timeEl = document.getElementById('stvTime');
        if (timeEl) timeEl.textContent = app.statusAgo(it.createdAt);
        const body = document.getElementById('stvBody');
        app.stopStatusMedia();
        if (body) {
            if (it.kind === 'video' && it.videoUrl) {
                body.style.background = '#101010';
                body.innerHTML = '<video id="stvVideo" src="' + app.escapeHtml(it.videoUrl) + '" autoplay playsinline></video>'
                    + (it.text ? '<div class="stv-cap">' + app.escapeHtml(it.text) + '</div>' : '');
                const v = document.getElementById('stvVideo');
                if (v) {
                    // لو المتصفح رفض التشغيل التلقائي بالصوت، بنشغله من غير صوت ونخلي الضغطة ترجّع الصوت
                    v.onclick = (ev) => {
                        ev.stopPropagation();
                        try {
                            if (v.muted) { v.muted = false; v.play(); }
                            else if (v.paused) v.play();
                            else v.pause();
                        } catch (e) {}
                    };
                    v.onerror = () => {
                        body.innerHTML = '<div class="stv-hint" style="text-align:center;padding:0 24px;line-height:1.8;">الفيديو مش بيتشغل على الجهاز ده.<br>جرّب تفتح الحالة من متصفح تاني.</div>';
                    };
                    const p = v.play();
                    if (p && p.catch) p.catch(() => { v.muted = true; const q = v.play(); if (q && q.catch) q.catch(() => {}); });
                }
            } else if (it.kind === 'image' && it.imageUrl) {
                body.style.background = '#101010';
                body.innerHTML = '<img src="' + app.escapeHtml(it.imageUrl) + '" alt="">'
                    + (it.text ? '<div class="stv-cap">' + app.escapeHtml(it.text) + '</div>' : '');
            } else {
                body.style.background = it.bg || '#7a4a1e';
                body.innerHTML = '<div>' + app.escapeHtml(it.text || '') + '</div>';
            }
        }
        const foot = document.getElementById('stvFoot');
        if (foot) {
            foot.innerHTML = app._stvMine
                ? '<div class="stv-bar-foot"><button type="button" class="stv-viewers" onclick="app.showStatusViewers()"><i class="fas fa-eye"></i> <span id="stvViewCount">...</span></button></div>'
                : '<div class="stv-bar-foot"><span class="stv-hint">اضغط يمين أو شمال للتنقل</span></div>';
        }
        if (app._stvMine) app.statusPaintViewCount(it.id);
        else app.markStatusSeen(g.uid, it.id);
        const bar = document.getElementById('stvbar-' + i);
        const ms = app.statusDuration(it);
        if (bar) {
            bar.style.transitionDuration = ms + 'ms';
            requestAnimationFrame(() => bar.classList.add('fill'));
        }
        clearTimeout(app._stvTimer);
        app._stvMs = ms;
        app._stvFullMs = ms;
        app._stvRemain = ms;
        app._stvStartAt = Date.now();
        app._stvPaused = false;
        app._stvTimer = setTimeout(() => app.statusNext(), ms);
    },
    // وقت عرض الحالة بيتحسب على قد كلامها: 2.5 ثانية + 60 مللي لكل حرف،
    // وأقل حاجة 3 ثواني للنص و5 ثواني للصورة، وأكتر حاجة 15 ثانية.
    // رفع المقطع لكلاوديناري وقراءة مدته من النسخة المحوّلة، لما الموبايل نفسه ميقدرش يقراه
    async statusPrepareOnServer(file) {
        const btn = document.getElementById('stAddPickBtn');
        if (btn) { btn.disabled = true; btn.textContent = 'جاري تجهيز الفيديو...'; }
        app.statusTrimLoading('الجهاز مش بيقرا الفيديو ده، جاري تجهيزه...');
        try {
            const up = await app.uploadVideoWithProgress(file, (p) => {
                app.statusSetProgress(Math.round(p * 0.85), 'جاري رفع الفيديو... ' + p + '%');
            });
            if (!up || !up.url) {
                const e = (up && up.error) || {};
                app.statusDiag('رفع الفيديو', e.status || '', e.message || 'الرفع ما رجعش رابط');
                const d = app._stDiag || {};
                const parts = [];
                if (d.stage) parts.push('المرحلة: ' + d.stage);
                if (d.code) parts.push('الكود: ' + d.code);
                if (d.msg) parts.push(d.msg);
                const us2 = app._upState;
                if (us2 && us2.total && us2.offset > 0) parts.push('اترفع ' + Math.round((us2.offset / us2.total) * 100) + '٪ ومحفوظ، هيكمل من نفس المكان');
                app.showCustomPopup('error', 'الفيديو ماترفعش', parts.join(' · '));
                return;
            }
            app.statusSetProgress(90, 'جاري تحويل الفيديو...');
            const playUrl = up.url.replace('/upload/', '/upload/f_mp4,vc_h264,ac_aac,q_auto,w_720/');
            const dur = await app.videoDurationFromUrl(playUrl);
            if (!dur) {
                app.showCustomPopup('error', 'مدة الفيديو مش معروفة', 'جرّب مقطع تاني أو صورة.');
                return;
            }
            app._stUploaded = up;
            app._stMedia = { kind: 'video', dataUrl: playUrl, duration: Math.round(dur * 10) / 10, remote: true };
            app.openVideoEdit(playUrl);
            const vidEl = document.getElementById('stAddVideo');
            if (vidEl) { vidEl.src = playUrl; vidEl.load(); }
            const imgEl = document.getElementById('stAddImg');
            if (imgEl) imgEl.removeAttribute('src');
            const prev = document.getElementById('stAddPreview');
            if (prev) { prev.classList.add('has-video'); prev.classList.remove('has-img'); }
            app.statusOpenTrimmer(app._stMedia);
        } finally {
            app.statusSetProgress(null);
            if (btn) { btn.disabled = false; btn.textContent = 'اختر من المعرض'; }
        }
    },
    videoDurationFromUrl(url) {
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
    },
    // أداة القص بتظهر فوراً بعد ما يختار الفيديو، قبل أي قراءة أو رفع، عشان ما يبقاش
    // فيه لحظة بيشوف فيها الفيديو من غير أداة قص.
    // ===== محرر حالة الفيديو على الشاشة كلها، زي واتساب =====
    openVideoEdit(src) {
        const box = document.getElementById('videoEdit');
        const v = document.getElementById('vedVideo');
        if (!box || !v) return;
        if (src) { v.src = src; try { v.load(); } catch (e) {} }
        v.muted = true;
        box.classList.add('show');
        app.ovPush('videoedit');
        const sheet = document.getElementById('statusAdd');
        if (sheet) sheet.classList.remove('show');
        const play = document.getElementById('vedPlay');
        if (play) { play.classList.remove('hide'); play.innerHTML = '<span class="ved-tri"></span>'; }
        const wave = document.getElementById('vedSoundWave');
        const slash = document.getElementById('vedSoundSlash');
        if (wave) wave.style.display = 'none';
        if (slash) slash.style.display = '';
        const txt = document.getElementById('vedText');
        const sheetText = document.getElementById('stAddText');
        if (txt && sheetText && !txt.value) txt.value = sheetText.value || '';
        const stamp = document.getElementById('vedBuild');
        if (stamp) stamp.textContent = 'إصدار ' + app.BUILD;
        app.statusPaintTrim();
    },
    closeVideoEdit() {
        const box = document.getElementById('videoEdit');
        const v = document.getElementById('vedVideo');
        if (v) { try { v.pause(); } catch (e) {} }
        if (box) box.classList.remove('show');
        app.ovPop('videoedit');
        const sheet = document.getElementById('statusAdd');
        if (sheet) sheet.classList.add('show');
    },
    toggleVideoPlay() {
        const v = document.getElementById('vedVideo');
        const play = document.getElementById('vedPlay');
        if (!v) return;
        if (v.paused) {
            const p = v.play();
            if (p && p.catch) p.catch(() => {});
            if (play) { play.innerHTML = '<span class="ved-bars"></span>'; setTimeout(() => { const vv = document.getElementById('vedVideo'); if (play && vv && !vv.paused) play.classList.add('hide'); }, 600); }
        } else {
            v.pause();
            if (play) { play.classList.remove('hide'); play.innerHTML = '<span class="ved-tri"></span>'; }
        }
    },
    toggleVideoSound() {
        const v = document.getElementById('vedVideo');
        const btn = document.getElementById('vedSound');
        if (!v) return;
        v.muted = !v.muted;
        const wave = document.getElementById('vedSoundWave');
        const slash = document.getElementById('vedSoundSlash');
        if (wave) wave.style.display = v.muted ? 'none' : '';
        if (slash) slash.style.display = v.muted ? '' : 'none';
        if (btn) btn.setAttribute('aria-label', v.muted ? 'تشغيل الصوت' : 'كتم الصوت');
    },
    publishVideoStatus() {
        const txt = document.getElementById('vedText');
        const sheetText = document.getElementById('stAddText');
        if (txt && sheetText) sheetText.value = txt.value || '';
        app.publishStatus();
    },
    statusTrimLoading(msg) {
        const box = document.getElementById('stTrim');
        if (box) box.classList.add('show');
        const strip = document.getElementById('stTrimStrip');
        if (strip) strip.innerHTML = '<div class="st-trim-wait">' + app.escapeHtml(msg || 'جاري قراءة الفيديو...') + '</div>';
        ['stTrimSel', 'stTrimStart', 'stTrimEnd'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });
        const len = document.getElementById('stTrimLen');
        if (len) len.textContent = msg || 'جاري قراءة الفيديو...';
        app.statusTrimScroll();
    },
    statusTrimScroll() {
        const box = document.getElementById('stTrim');
        if (!box) return;
        setTimeout(() => {
            try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { try { box.scrollIntoView(); } catch (e2) {} }
        }, 120);
    },
    // ===== قص الفيديو زي واتساب: شريط فريمات ومقابض ونافذة 15 ثانية =====
    async statusOpenTrimmer(media) {
        app._stTrim = { start: 0, end: Math.min(15, media.duration), total: media.duration };
        const box = document.getElementById('stTrim');
        if (box) box.classList.add('show');
        ['stTrimSel', 'stTrimStart', 'stTrimEnd'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.style.display = '';
        });
        const maxEl = document.querySelector('.st-trim-max');
        if (maxEl) maxEl.textContent = media.remote ? 'الجهاز مش بيقرا الصيغة دي، فالفيديو بيرفع كله مرة واحدة والقص على السيرفر' : 'أقصى مدة 15 ثانية';
        app.statusPaintTrim();
        app.statusTrimBind();
        const strip = document.getElementById('stTrimStrip');
        if (!strip) return;
        strip.innerHTML = '';
        app.statusTrimScroll();
        const frames = 6;
        // بناخد الفريمات من فيديو المحرر الظاهر نفسه. عنصر مخفي مش في الصفحة
        // مايفكّش فريمات على أندرويد، وده اللي كان بيسيب الشريط فاضي أسود.
        const ved = document.getElementById('vedVideo');
        const useVisible = !!(ved && media.dataUrl && String(ved.currentSrc || ved.src || '').indexOf(media.dataUrl) === 0);
        const v = useVisible ? ved : document.createElement('video');
        if (!useVisible) {
            v.src = media.dataUrl;
            v.muted = true;
            v.playsInline = true;
            v.setAttribute('playsinline', '');
            v.preload = 'auto';
            v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
            document.body.appendChild(v);
        }
        const wasPlaying = !v.paused;
        try { v.pause(); } catch (e) {}
        for (let i = 0; i < 25 && !v.videoWidth; i++) await new Promise((r) => setTimeout(r, 200));
        let drawn = 0;
        for (let i = 0; i < frames; i++) {
            const target = (media.duration * (i + 0.5)) / frames;
            const c = document.createElement('canvas');
            c.width = 64;
            c.height = 54;
            const ctx = c.getContext('2d');
            if (v.videoWidth) {
                try {
                    await new Promise((res) => {
                        let done = false;
                        const fin = () => { if (done) return; done = true; res(); };
                        try { v.addEventListener('seeked', fin, { once: true }); } catch (e) { fin(); }
                        try { v.currentTime = Math.min(target, Math.max(0, media.duration - 0.08)); } catch (e) { fin(); }
                        setTimeout(fin, 1500);
                    });
                    ctx.drawImage(v, 0, 0, 64, 54);
                    drawn++;
                } catch (e) {}
            }
            strip.appendChild(c);
        }
        app._stStripFrames = drawn;
        if (useVisible) {
            try { v.currentTime = app._stTrim ? app._stTrim.start : 0; } catch (e) {}
            if (wasPlaying) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
        } else {
            try { v.removeAttribute('src'); v.load(); v.remove(); } catch (e) {}
        }
    },
    statusPaintTrim() {
        const t = app._stTrim;
        if (!t) return;
        const pct = (val) => (val / t.total) * 100;
        const left = pct(t.start);
        const right = pct(t.end);
        const sel = document.getElementById('stTrimSel');
        const hs = document.getElementById('stTrimStart');
        const he = document.getElementById('stTrimEnd');
        if (sel) { sel.style.left = left + '%'; sel.style.width = Math.max(0, right - left) + '%'; }
        if (hs) hs.style.left = left + '%';
        if (he) he.style.left = right + '%';
        const len = document.getElementById('stTrimLen');
        const dur = Math.round((t.end - t.start) * 10) / 10;
        if (len) len.textContent = dur + ' ثانية';
        const badge = document.getElementById('vedDur');
        if (badge) badge.textContent = dur;
    },
    statusTrimBind() {
        const track = document.getElementById('stTrimTrack');
        if (!track || track._bound) return;
        track._bound = true;
        const posToSec = (ev) => {
            const r = track.getBoundingClientRect();
            const x = Math.min(Math.max(ev.clientX - r.left, 0), r.width);
            return (x / r.width) * app._stTrim.total;
        };
        let dragging = null;
        const apply = (ev) => {
            const t = app._stTrim;
            if (!t || !dragging) return;
            const sec = posToSec(ev);
            if (dragging === 'start') {
                t.start = Math.max(0, Math.min(sec, t.end - 1));
                if (t.end - t.start > 15) t.start = t.end - 15;
            } else {
                t.end = Math.min(t.total, Math.max(sec, t.start + 1));
                if (t.end - t.start > 15) t.end = t.start + 15;
            }
            app.statusPaintTrim();
        };
        const down = (ev) => {
            const t = app._stTrim;
            if (!t) return;
            const sec = posToSec(ev);
            dragging = Math.abs(sec - t.start) <= Math.abs(sec - t.end) ? 'start' : 'end';
            try { track.setPointerCapture(ev.pointerId); } catch (e) {}
            apply(ev);
            ev.preventDefault();
        };
        const move = (ev) => { if (dragging) { apply(ev); ev.preventDefault(); } };
        const up = () => { if (dragging) { dragging = null; app.statusTrimPlaySelection(); } };
        track.addEventListener('pointerdown', down);
        track.addEventListener('pointermove', move);
        track.addEventListener('pointerup', up);
        track.addEventListener('pointercancel', up);
    },
    // يشغّل الجزء المختار في مربع المعاينة عشان يبان اللي هيترفع
    statusTrimPlaySelection() {
        const t = app._stTrim;
        const v = document.getElementById('stAddVideo');
        if (!t || !v) return;
        try { v.currentTime = t.start; } catch (e) {}
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
        clearTimeout(app._stTrimTimer);
        app._stTrimTimer = setTimeout(() => {
            try { v.pause(); v.currentTime = t.start; } catch (e) {}
        }, Math.max(400, (t.end - t.start) * 1000));
    },
    // شريط التقدم في شيت الحالة: بيوري إن الرفع شغال فعلاً وقد إيه فاضل
    statusSetProgress(pct, label) {
        const wrap = document.getElementById('stProg');
        const bar = document.getElementById('stProgBar');
        const txt = document.getElementById('stProgTxt');
        const btn = document.getElementById('stSendBtn');
        if (pct === null || pct === undefined) {
            if (wrap) wrap.classList.remove('show');
            if (bar) bar.style.width = '0%';
            if (txt) txt.textContent = '';
            if (btn) { btn.disabled = false; btn.classList.remove('busy'); btn.textContent = 'نشر الحالة'; }
            const vprog0 = document.getElementById('vedProg');
            const vbar0 = document.getElementById('vedProgBar');
            const vtxt0 = document.getElementById('vedProgTxt');
            const vsend0 = document.getElementById('vedSend');
            if (vprog0) vprog0.classList.remove('show');
            if (vbar0) vbar0.style.width = '0%';
            if (vtxt0) vtxt0.textContent = '';
            if (vsend0) vsend0.disabled = false;
            return;
        }
        const vprog = document.getElementById('vedProg');
        const vbar = document.getElementById('vedProgBar');
        const vtxt = document.getElementById('vedProgTxt');
        const vsend = document.getElementById('vedSend');
        if (vprog) vprog.classList.add('show');
        if (vbar) vbar.style.width = Math.max(2, Math.min(100, Math.round(pct))) + '%';
        if (vtxt) vtxt.textContent = String(label || '').replace(/\s*\d+%\s*$/, '');
        if (vsend) vsend.disabled = true;
        if (wrap) wrap.classList.add('show');
        if (bar) bar.style.width = Math.max(2, Math.min(100, Math.round(pct))) + '%';
        // الشريط بيوري المرحلة بس، والزرار بيوري النسبة عشان مفيش رقم مكرر مرتين
        if (txt) txt.textContent = String(label || '').replace(/\s*\d+%\s*$/, '');
        if (btn) { btn.disabled = true; btn.classList.add('busy'); btn.textContent = label || 'جاري النشر...'; }
    },
    // صيغ التسجيل اللي المتصفح بيقول إنه بيدعمها، بالترتيب. isTypeSupported مش كفاية
    // لوحده: بعض المتصفحات بتقول أيوه وبعدين ترفض تعمل MediaRecorder، فبنجرب واحدة ورا التانية.
    statusRecorderMimes() {
        if (!window.MediaRecorder) return [];
        // على أندرويد مسجّل mp4 في كروم بيسجّل ملفات ناقصة، فبنبدأ بـ webm هناك
        const android = /Android/i.test(navigator.userAgent || '');
        const list = android
            ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2']
            : ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus',
                'video/webm;codecs=vp8,opus', 'video/webm'];
        const ok = [];
        for (let i = 0; i < list.length; i++) {
            try { if (MediaRecorder.isTypeSupported(list[i])) ok.push(list[i]); } catch (e) {}
        }
        return ok;
    },
    statusRecorderMime() {
        const ok = app.statusRecorderMimes();
        return ok.length ? ok[0] : '';
    },
    // بيحفظ آخر سبب فشل عشان يظهر في الرسالة للمستخدم بدل كلام عام
    statusDiag(stage, code, msg) {
        app._stDiag = { stage: stage || '', code: String(code || '').slice(0, 140), msg: String(msg || '').slice(0, 140) };
    },
    // بنحفظ نسخة من الملف اللي اختاره في IndexedDB، لأن أندرويد بيفقد مرجع الملف
    // اللي جاي من المعرض لما الصفحة تتبعت للخلفية، وده اللي كان بيخلي النشر يفشل
    // بـ «مقدرناش نقرا الملف من الجهاز» بعد ما الشيت يقعد مفتوح شوية.
    statusFileDb() {
        return new Promise((res) => {
            try {
                const r = indexedDB.open('ash3ari-status-files', 1);
                r.onupgradeneeded = () => {
                    const d = r.result;
                    if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
                };
                r.onsuccess = () => res(r.result);
                r.onerror = () => res(null);
                setTimeout(() => res(null), 4000);
            } catch (e) { res(null); }
        });
    },
    async statusStoreFile(key, blob) {
        if (!key || !blob) return false;
        const dbx = await app.statusFileDb();
        if (!dbx) return false;
        return new Promise((res) => {
            try {
                const tx = dbx.transaction('files', 'readwrite');
                tx.objectStore('files').put(blob, key);
                tx.oncomplete = () => res(true);
                tx.onerror = () => res(false);
            } catch (e) { res(false); }
        });
    },
    async statusLoadFile(key) {
        if (!key) return null;
        const dbx = await app.statusFileDb();
        if (!dbx) return null;
        return new Promise((res) => {
            try {
                const tx = dbx.transaction('files', 'readonly');
                const rq = tx.objectStore('files').get(key);
                rq.onsuccess = () => res(rq.result || null);
                rq.onerror = () => res(null);
            } catch (e) { res(null); }
        });
    },
    async statusDropFile(key) {
        app._stFileBlob = null;
        if (!key) return;
        const dbx = await app.statusFileDb();
        if (!dbx) return;
        try { dbx.transaction('files', 'readwrite').objectStore('files').delete(key); } catch (e) {}
    },
    // بيرجّع الملف من أي مكان متاح: النسخة اللي في الذاكرة، أو اللي في IndexedDB، أو الرابط
    async statusRecoverFile(media) {
        if (app._stFileBlob && app._stFileBlob.size) return app._stFileBlob;
        const stored = await app.statusLoadFile(app._stFileKey);
        if (stored && stored.size) { app._stFileBlob = stored; return stored; }
        const url = media && media.dataUrl;
        if (url && !/^https?:/i.test(url)) {
            const b = await fetch(url).then((r) => r.blob()).catch(() => null);
            if (b && b.size) { app._stFileBlob = b; return b; }
        }
        return null;
    },
    statusCanCutLocally() {
        try {
            return !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && app.statusRecorderMime());
        } catch (e) { return false; }
    },
    // قص المقطع على الموبايل نفسه: بنرسم فريمات الفيديو على كانفس ونسجّل الصوت والصورة
    // بـ MediaRecorder، فاللي بيطلع ملف صغير فيه الجزء المختار بس (مش الفيديو كله).
    // التكلفة: القص بياخد وقت المقطع نفسه (15 ثانية كأقصى حد) لأن التسجيل بيحصل في الزمن الحقيقي.
    statusCutLocally(media, start, end, onProgress) {
        return new Promise((resolve, reject) => {
            const cands = app.statusRecorderMimes();
            if (!cands.length || !window.MediaRecorder) {
                app.statusDiag('القص', 'norecorder', 'المتصفح مش بيدعم تسجيل الفيديو');
                reject(new Error('norecorder'));
                return;
            }
            // بنسجّل من فيديو المحرر الظاهر نفسه لو بيشغّل نفس المقطع، لأن عنصر مخفي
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
            try { v.pause(); } catch (e) {}
            let finished = false, rec = null, elemStream = null, canvasStream = null;
            const cleanup = () => {
                try { v.pause(); } catch (e) {}
                try { if (elemStream) elemStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
                try { if (canvasStream) canvasStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
                if (!useVisible) {
                    try { v.removeAttribute('src'); v.load(); } catch (e) {}
                    try { v.remove(); } catch (e) {}
                }
                if (ownUrl) { try { URL.revokeObjectURL(srcUrl); } catch (e) {} }
            };
            const fail = (why) => { if (finished) return; finished = true; cleanup(); reject(new Error(why || 'cut')); };
            const done = (blob) => { if (finished) return; finished = true; cleanup(); resolve(blob); };
            const seekTo = (t) => new Promise((res) => {
                let d = false;
                const fin = () => { if (d) return; d = true; res(); };
                try { v.addEventListener('seeked', fin, { once: true }); } catch (e) {}
                try { v.currentTime = t; } catch (e) { fin(); }
                setTimeout(fin, 6000);
            });
            // بنتأكد إن الملف اللي طلع بيتشغل فعلاً وبمدة معقولة قبل ما نعتبره ناجح
            const probeBlob = (blob) => new Promise((res) => {
                let u = '';
                try { u = URL.createObjectURL(blob); } catch (e) { res(0); return; }
                const el = document.createElement('video');
                el.preload = 'metadata';
                let d = false;
                const fin = (val) => { if (d) return; d = true; try { URL.revokeObjectURL(u); } catch (e) {} res(Number(val) || 0); };
                el.onloadedmetadata = () => fin(el.duration);
                el.onerror = () => fin(0);
                setTimeout(() => fin(el.duration), 5000);
                el.src = u;
            });
            const recordOnce = async (mime, realStart, span) => {
                try {
                    elemStream = v.captureStream ? v.captureStream() : (v.mozCaptureStream ? v.mozCaptureStream() : null);
                } catch (e) { elemStream = null; }
                const useElement = !!(elemStream && elemStream.getVideoTracks && elemStream.getVideoTracks().length);
                let recStream = elemStream;
                let canvas = null, ctx = null;
                if (!useElement) {
                    const scale = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
                    canvas = document.createElement('canvas');
                    canvas.width = Math.max(2, Math.round(v.videoWidth * scale / 2) * 2);
                    canvas.height = Math.max(2, Math.round(v.videoHeight * scale / 2) * 2);
                    ctx = canvas.getContext('2d');
                    try { ctx.drawImage(v, 0, 0, canvas.width, canvas.height); } catch (e) {}
                    canvasStream = canvas.captureStream(24);
                    let audio = [];
                    try { audio = elemStream ? elemStream.getAudioTracks() : []; } catch (e) {}
                    recStream = new MediaStream([].concat(canvasStream.getVideoTracks(), audio));
                }
                rec = null;
                try { rec = new MediaRecorder(recStream, { mimeType: mime, videoBitsPerSecond: 1600000 }); } catch (e) { rec = null; }
                if (!rec) { try { rec = new MediaRecorder(recStream, { videoBitsPerSecond: 1600000 }); } catch (e) { throw new Error('norecorder'); } }
                const chunks = [];
                rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
                const stopped = new Promise((r) => { rec.onstop = r; });
                rec.start(250);
                await v.play();
                await new Promise((res) => {
                    const t0 = Date.now();
                    const tick = () => {
                        if (finished) return res();
                        if (ctx) { try { ctx.drawImage(v, 0, 0, canvas.width, canvas.height); } catch (e) {} }
                        const at = v.currentTime - realStart;
                        if (onProgress) onProgress(Math.min(99, Math.max(0, Math.round((at / span) * 100))));
                        if (v.ended || at >= span - 0.04) return res();
                        if (Date.now() - t0 > (span * 2500) + 3000) return res();
                        setTimeout(tick, ctx ? 33 : 60);
                    };
                    tick();
                });
                try { v.pause(); } catch (e) {}
                await new Promise((r) => setTimeout(r, 150));
                try { rec.stop(); } catch (e) {}
                await stopped;
                try { if (elemStream) elemStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
                try { if (canvasStream) canvasStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
                elemStream = null;
                canvasStream = null;
                const type = String(rec.mimeType || mime || 'video/webm').split(';')[0];
                return new Blob(chunks, { type: type });
            };
            const run = async () => {
                if (v.readyState < 2) {
                    await new Promise((res) => { v.onloadeddata = res; setTimeout(res, 6000); });
                }
                if (!v.videoWidth) throw new Error('nodims');
                const span = Math.max(0.2, end - start);
                const tries = cands.slice(0, 2);
                let last = '';
                for (let i = 0; i < tries.length; i++) {
                    await seekTo(Math.max(0, start));
                    const realStart = Number(v.currentTime) || 0;
                    try {
                        const blob = await recordOnce(tries[i], realStart, span);
                        const dur = await probeBlob(blob);
                        if (blob.size > 2048 && dur > Math.min(1, span * 0.4)) { done(blob); return; }
                        last = 'ملف ناقص: ' + blob.size + ' بايت / ' + (Math.round(dur * 10) / 10) + ' ث';
                    } catch (e) {
                        last = String((e && e.message) || e) + ' / ' + tries[i];
                    }
                    if (finished) return;
                }
                app.statusDiag('القص', last || 'cut', 'التسجيل فشل على الجهاز');
                throw new Error(last || 'cut');
            };
            run().catch((e) => fail(e && e.message));
        });
    },
    // الرفع على أجزاء مع استكمال من آخر جزء وصل.
    // كلاوديناري بيرفض أي جزء مش أخير لو حجمه 5 ميجا أو أقل، فبنبعت 6.25 ميجا.
    // كل جزء بيتعاد لوحده، ولو الشبكة قطعت بنكمل من آخر جزء اتأكد عند كلاوديناري،
    // مش من أول الملف. الجلسة بتتحدد بـ X-Unique-Upload-Id، وكل جزء بيتبعت
    // بـ Content-Range، والمتصفح مسموح له يبعت الهيدرين دول مباشرة.
    statusUpChunkSize() { return 6 * 1024 * 1024 + 262144; },
    async statusUploadSign(kind, bytes) {
        try {
            const idToken = await auth.currentUser.getIdToken();
            const r = await fetch('https://ash3ari.vercel.app/api/sign-upload', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind: kind || 'video', bytes: Number(bytes) || 0 })
            });
            if (!r.ok) return null;
            const j = await r.json();
            return j && j.signature ? j : null;
        } catch (e) { return null; }
    },
    // حالة الرفع بتتحفظ في الذاكرة طول ما الصفحة مفتوحة، فإعادة المحاولة
    // (سواء لوحدها أو لما يدوس نشر تاني) بتكمل من نفس البايت
    statusUpState(key, total) {
        const cur = app._upState;
        if (cur && cur.key === key && cur.total === total && cur.offset < total) return cur;
        const st = { key: key, total: total, offset: 0, fail: 0, upId: 'st-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9) };
        app._upState = st;
        return st;
    },
    statusSendChunk(blob, st, sign, onProgress) {
        const CH = app.statusUpChunkSize();
        const total = st.total;
        const start = st.offset;
        const end = Math.min(start + CH, total);
        const form = new FormData();
        form.append('file', blob.slice(start, end), app.videoFileName(blob));
        form.append('api_key', sign.api_key);
        form.append('timestamp', String(sign.timestamp));
        form.append('folder', sign.folder);
        form.append('signature', sign.signature);
        return new Promise((resolve) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', 'https://api.cloudinary.com/v1_1/' + sign.cloud_name + '/video/upload');
            try {
                xhr.setRequestHeader('X-Unique-Upload-Id', st.upId);
                xhr.setRequestHeader('Content-Range', 'bytes ' + start + '-' + (end - 1) + '/' + total);
            } catch (e) {}
            xhr.timeout = 120000;
            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable && onProgress) onProgress(Math.min(99, Math.round(((start + e.loaded) / total) * 100)));
            };
            xhr.onload = () => {
                let out = null;
                try { out = JSON.parse(xhr.responseText); } catch (e) {}
                if (xhr.status >= 200 && xhr.status < 300 && out) { resolve({ ok: true, out: out }); return; }
                const m = (out && out.error && (out.error.message || out.error)) || ('كود ' + xhr.status);
                resolve({ ok: false, status: xhr.status, message: String(m).slice(0, 140) });
            };
            xhr.onerror = () => resolve({ ok: false, status: 0, message: 'الشبكة قطعت الرفع' });
            xhr.ontimeout = () => resolve({ ok: false, status: 0, message: 'الجزء خد وقت أطول من المسموح' });
            xhr.onabort = () => resolve({ ok: false, status: 0, message: 'الرفع اتوقف' });
            xhr.send(form);
        });
    },
    async uploadVideoWithProgress(blob, onProgress) {
        if (!blob || !auth.currentUser) return null;
        const CH = app.statusUpChunkSize();
        const total = blob.size;
        const st = app.statusUpState(app._stFileKey || ('st-' + total), total);
        let sign = await app.statusUploadSign('video', total);
        if (!sign) return { error: { status: 0, message: 'توقيع الرفع مارجعش من السيرفر' } };
        let signAt = Date.now();
        let restarted = 0;
        while (st.offset < total) {
            if (Date.now() - signAt > 45 * 60000) {
                const s2 = await app.statusUploadSign('video', total);
                if (s2) { sign = s2; signAt = Date.now(); }
            }
            const r = await app.statusSendChunk(blob, st, sign, onProgress);
            if (r.ok) {
                st.offset = Math.min(st.offset + CH, total);
                st.fail = 0;
                if (r.out && r.out.secure_url) {
                    app._upState = null;
                    return { url: r.out.secure_url, publicId: r.out.public_id };
                }
                continue;
            }
            st.fail = (st.fail || 0) + 1;
            app.statusDiag('الرفع', r.status || '', r.message || 'الشبكة قطعت الرفع');
            if (r.status === 401 || r.status === 403) {
                const s2 = await app.statusUploadSign('video', total);
                if (s2) { sign = s2; signAt = Date.now(); }
            }
            if ((r.status === 400 || r.status === 413) && restarted < 1) {
                // الجلسة نفسها اترفضت: نبدأ جلسة جديدة من الأول مرة واحدة بس
                restarted++;
                st.offset = 0;
                st.fail = 0;
                st.upId = 'st-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
                continue;
            }
            if (st.fail > 5) return { error: { status: r.status || 0, message: r.message || 'الشبكة قطعت الرفع' }, resumeAt: st.offset, total: total };
            if (onProgress) onProgress(Math.min(99, Math.round((st.offset / total) * 100)));
            await new Promise((res) => setTimeout(res, Math.min(12000, Math.round(800 * Math.pow(1.9, st.fail)))));
        }
        return { error: { status: 0, message: 'الرفع خلص من غير رابط' } };
    },
    videoFileName(blob) {
        const src = String((blob && blob.name) || app._stFileName || '');
        const m = src.match(/\.([a-z0-9]{2,5})$/i);
        if (m) return 'status.' + m[1].toLowerCase();
        const t = String((blob && blob.type) || '').toLowerCase();
        if (t.indexOf('webm') >= 0) return 'status.webm';
        if (t.indexOf('quicktime') >= 0) return 'status.mov';
        if (t.indexOf('3gpp') >= 0) return 'status.3gp';
        if (t.indexOf('matroska') >= 0) return 'status.mkv';
        return 'status.mp4';
    },
    uploadChunked(blob, url, chunkSize, onProgress) {
        return new Promise((resolve) => {
            const total = blob.size;
            const uid = 'st-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
            let offset = 0;
            const step = () => {
                if (offset >= total) return;
                const end = Math.min(offset + chunkSize, total);
                const chunk = blob.slice(offset, end);
                let tries = 0;
                const send = () => {
                    const xhr = new XMLHttpRequest();
                    xhr.open('POST', url);
                    xhr.setRequestHeader('X-Unique-Upload-Id', uid);
                    xhr.setRequestHeader('Content-Range', 'bytes ' + offset + '-' + (end - 1) + '/' + total);
                    xhr.onload = () => {
                        if (xhr.status >= 200 && xhr.status < 300) {
                            offset = end;
                            if (onProgress) onProgress(Math.round((offset / total) * 100));
                            if (offset >= total) {
                                try {
                                    const out = JSON.parse(xhr.responseText);
                                    if (out && out.secure_url) resolve({ url: out.secure_url, publicId: out.public_id });
                                    else resolve({ error: { status: xhr.status, message: 'رد غير مكتمل من كلاوديناري' } });
                                } catch (e) { resolve({ error: { status: xhr.status, message: 'رد غير مقروء من كلاوديناري' } }); }
                                return;
                            }
                            step();
                            return;
                        }
                        if (xhr.status >= 400 && xhr.status < 500) {
                            let m = '';
                            try { const o = JSON.parse(xhr.responseText); m = (o.error && (o.error.message || o.error)) || ''; } catch (e) {}
                            resolve({ error: { status: xhr.status, message: String(m).slice(0, 120) || 'رفض من كلاوديناري' } });
                            return;
                        }
                        again();
                    };
                    const again = () => {
                        tries++;
                        if (tries > 5) {
                            resolve({ error: { status: 0, message: 'الشبكة قطعت الرفع بعد ' + tries + ' محاولات' } });
                            return;
                        }
                        setTimeout(send, 700 * tries);
                    };
                    xhr.onerror = again;
                    xhr.ontimeout = again;
                    xhr.send(chunk);
                };
                send();
            };
            step();
        });
    },
    // رابط المقطع اللي اترفع بعد القص: بنخليه mp4 عشان يتشغل على أي موبايل
    // كل حالة فيديو بتتسلّم mp4 بترميز h264 وصوت aac مهما كانت صيغة الملف المرفوع،
    // لأن موبايلات كتير مش بتقرا h265 ولا mov ولا 3gp.
    statusVideoUrl(secureUrl) {
        if (!secureUrl) return '';
        return secureUrl.replace('/upload/', '/upload/f_mp4,vc_h264,ac_aac,q_auto,w_720/');
    },
    // رابط التقطيع على كلاوديناري: بيتسلّم المقاطع المختارة بس، من غير إعادة ترميز على الموبايل
    statusTrimUrl(secureUrl, start, end) {
        if (!secureUrl) return '';
        const s = Math.max(0, Math.round(start * 10) / 10);
        const e = Math.max(s + 0.5, Math.round(end * 10) / 10);
        // لو المقطع كله هو المختار (فيديو أقصر من 15 ثانية) مفيش داعي لأي قص
        const dur = Number(app._stMedia && app._stMedia.duration) || 0;
        if (s <= 0.2 && dur > 0 && e >= dur - 0.3) {
            return secureUrl.replace('/upload/', '/upload/f_mp4,vc_h264,ac_aac,q_auto,w_720/');
        }
        const t = 'so_' + s + ',eo_' + e + ',f_mp4,vc_h264,ac_aac,q_auto,w_720';
        return secureUrl.replace('/upload/', '/upload/' + t + '/');
    },

    statusDuration(it) {
        if (it && it.kind === 'video') {
            const secs = Number(it.duration) || 15;
            return Math.max(1500, Math.min(15000, Math.round(secs * 1000)));
        }
        const chars = String((it && it.text) || '').trim().length;
        const base = 2500 + chars * 60;
        const floor = (it && it.kind === 'image') ? 5000 : 3000;
        return Math.max(floor, Math.min(15000, base));
    },
    stopStatusMedia() {
        const v = document.getElementById('stvVideo');
        if (v) { try { v.pause(); } catch (e) {} }
    },
    // إيقاف الحالة مؤقتاً: الشريط بيقف مكانه والفيديو بيقف، وبعدين يكمّل من نفس النقطة.
    // بيستخدمها ضغط الصباع على الحالة، وفتح قائمة المشاهدين.
    statusPause() {
        if (app._stvPaused) return;
        app._stvPaused = true;
        clearTimeout(app._stvTimer);
        app._stvRemain = Math.max(200, (app._stvMs || 0) - (Date.now() - (app._stvStartAt || 0)));
        const bar = document.getElementById('stvbar-' + app._stvIndex);
        if (bar) {
            // النسبة بتتحسب من الوقت اللي فات، مش من عرض الشريط، عشان تقف بالظبط مكانها
            const full = app._stvFullMs || app._stvMs || 1;
            const pct = Math.max(0, Math.min(100, 100 * (1 - app._stvRemain / full)));
            bar.style.transition = 'none';
            bar.classList.remove('fill');
            bar.style.width = pct + '%';
        }
        const v = document.getElementById('stvVideo');
        if (v) {
            app._stvVideoWasPlaying = !v.paused;
            try { v.pause(); } catch (e) {}
        }
    },
    statusResume() {
        if (!app._stvPaused) return;
        app._stvPaused = false;
        const remain = Math.max(200, app._stvRemain || 0);
        app._stvMs = remain;
        app._stvStartAt = Date.now();
        const bar = document.getElementById('stvbar-' + app._stvIndex);
        if (bar) {
            requestAnimationFrame(() => {
                bar.style.transition = 'width ' + remain + 'ms linear';
                bar.style.width = '100%';
                bar.classList.add('fill');
            });
        }
        clearTimeout(app._stvTimer);
        app._stvTimer = setTimeout(() => app.statusNext(), remain);
        const v = document.getElementById('stvVideo');
        if (v && app._stvVideoWasPlaying) {
            const p = v.play();
            if (p && p.catch) p.catch(() => {});
        }
    },
    // ضغط الصباع: وقفة، ورفعه: كمّل. الضغطة السريعة تفضل تنقّل زي الأول.
    statusBindGestures() {
        const nav = document.querySelector('.stv-nav');
        if (!nav || nav._bound) return;
        nav._bound = true;
        let holdTimer = null, held = false;
        const start = () => {
            held = false;
            clearTimeout(holdTimer);
            holdTimer = setTimeout(() => { held = true; app.statusPause(); }, 180);
        };
        const end = () => {
            clearTimeout(holdTimer);
            if (held) {
                held = false;
                app._stvHoldReleasedAt = Date.now();
                app.statusResume();
            }
        };
        nav.addEventListener('pointerdown', start);
        nav.addEventListener('pointerup', end);
        nav.addEventListener('pointercancel', end);
        nav.addEventListener('pointerleave', end);
        nav.addEventListener('click', (ev) => {
            // لو كان ضغط مطوّل، الرفع مش المفروض ينقّل لحالة تانية
            if (Date.now() - (app._stvHoldReleasedAt || 0) < 400) { ev.preventDefault(); return; }
            const btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
            if (!btn) return;
            if (btn.classList.contains('stv-prev')) app.statusPrev();
            else app.statusNext();
        });
    },
    statusNext() {
        const g = app._stvGroup;
        if (!g) return;
        if (app._stvIndex + 1 < g.items.length) app.renderStatusAt(app._stvIndex + 1);
        else app.closeStatusViewer();
    },
    statusPrev() {
        if (app._stvIndex > 0) app.renderStatusAt(app._stvIndex - 1);
        else app.renderStatusAt(0);
    },
    closeStatusViewer() {
        clearTimeout(app._stvTimer);
        app.stopStatusMedia();
        const el = document.getElementById('statusViewer');
        if (el) el.classList.remove('show');
        app.ovPop('statusv');
        app._stvGroup = null;
        app._stvPaused = false;
    },
    async markStatusSeen(ownerUid, sid) {
        if (!app.currentUser || !ownerUid || ownerUid === app.currentUser.uid) return;
        app.statusMarkSeen(sid);
        try {
            // لو هو شافها قبل كده، منكتبش الوقت من جديد — أول مشاهدة بس هي اللي بتتسجل
            const ref = db.ref('statusViews/' + ownerUid + '/' + sid + '/' + app.currentUser.uid);
            const ex = await ref.once('value');
            if (!ex.exists()) {
                await ref.set({
                    at: Date.now(),
                    name: app.currentUser.username || '',
                    image: app.currentUser.profileImage || ''
                });
            }
        } catch (e) {}
        app.renderStatusBar();
    },
    async statusPaintViewCount(sid) {
        const el = document.getElementById('stvViewCount');
        if (!el || !app.currentUser) return;
        try {
            const s = await db.ref('statusViews/' + app.currentUser.uid + '/' + sid).once('value');
            const seen = {};
            s.forEach(c => {
                const uid = String(c.key || '');
                if (uid.length < 20 || seen[uid]) return;
                if ((app.TEST_UIDS || []).indexOf(uid) !== -1) return;
                seen[uid] = true;
            });
            const n = Object.keys(seen).length;
            el.textContent = n ? (n + ' مشاهدة') : 'لسه محدش شاف';
        } catch (e) { el.textContent = 'لسه محدش شاف'; }
    },
    async showStatusViewers() {
        const g = app._stvGroup;
        if (!g || !app._stvMine || !app.currentUser) return;
        app.statusPause();
        const it = g.items[app._stvIndex];
        if (!it) return;
        let rows = [];
        try {
            const s = await db.ref('statusViews/' + app.currentUser.uid + '/' + it.id).once('value');
            const seen = {};
            s.forEach(c => {
                const uid = String(c.key || '');
                // مفتاح واحد لكل حساب: أي تكرار لنفس الحساب بيتحسب مرة واحدة
                if (uid.length < 20 || seen[uid]) return;
                if ((app.TEST_UIDS || []).indexOf(uid) !== -1) return;
                seen[uid] = true;
                rows.push(Object.assign({ uid: uid }, c.val() || {}));
            });
        } catch (e) {}
        rows.sort((a, b) => (b.at || 0) - (a.at || 0));
        const dImg = app.statusDImg;
        const cnt = document.getElementById('stvCount');
        if (cnt) cnt.textContent = rows.length;
        const list = document.getElementById('stvList');
        if (list) {
            list.innerHTML = rows.length
                ? rows.map(r => '<div class="stv-row"><img src="' + app.escapeHtml(r.image || dImg) + '" alt="" onerror="this.src=\'' + dImg + '\'"><div class="n">' + app.escapeHtml(r.name || 'شاعر') + '</div><div class="t">' + app.statusAgo(r.at) + '</div></div>').join('')
                : '<div style="padding:18px 6px;color:#9a8b7a;font-size:13px;">لسه محدش شاف الحالة دي.</div>';
        }
        const box = document.getElementById('statusViewers');
        if (box) { box.classList.add('show'); app.ovPush('stvlist'); }
    },
    closeStatusViewers() {
        const b = document.getElementById('statusViewers');
        if (b) b.classList.remove('show');
        app.ovPop('stvlist');
        app.statusResume();
    },
    deleteStatus() {
        const g = app._stvGroup;
        if (!g || !app._stvMine || !app.currentUser) return;
        const it = g.items[app._stvIndex];
        if (!it) return;
        app.showCustomPopup('confirm', 'حذف الحالة', 'هتتشال من عندك ومن عند اللي شافوها. متأكد؟', async () => {
            try {
                await db.ref('statuses/' + app.currentUser.uid + '/' + it.id).remove();
                db.ref('statusViews/' + app.currentUser.uid + '/' + it.id).remove().catch(() => {});
            } catch (e) {
                app.showCustomPopup('error', 'ماحصلش', 'الحالة ماتحذفتش، جرّب تاني.');
                return;
            }
            app.closeStatusViewer();
            await app.loadStatuses();
        });
    },


    // ============ البحث المتقدم ============
    loadAllPostsForSearch() {
        // البحث يجري باستعلام مباشر على Firebase وقت البحث (انظر performSearch)
        app.allPostsStatic = app.allPosts || [];
    },
    switchSearchTab(mode) {
        app.searchMode = mode;
        document.getElementById('btnSearchType').classList.toggle('active', mode === 'type');
        document.getElementById('btnSearchUser').classList.toggle('active', mode === 'user');
        document.getElementById('btnSearchVerse').classList.toggle('active', mode === 'verse');
        document.getElementById('searchByType').style.display = mode === 'type' ? 'block' : 'none';
        document.getElementById('searchByUser').style.display = mode === 'user' ? 'block' : 'none';
        document.getElementById('searchByVerse').style.display = mode === 'verse' ? 'block' : 'none';
    },
    normalizeArabic(t) {
        return String(t == null ? '' : t)
            .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
            .replace(/[\u0623\u0625\u0622]/g, '\u0627')
            .replace(/\u0649/g, '\u064A')
            .replace(/\u0629/g, '\u0647')
            .replace(/[\u0624\u0626]/g, '\u0648')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    },
    async performSearch() {
        const resWrap = document.getElementById('searchResults');
        const info = document.getElementById('resultsInfo');
        resWrap.innerHTML = '<div class="loading-spinner"><i class="fas fa-circle-notch fa-spin"></i></div>';
        
        if(app.searchMode === 'type') {
            const val = document.getElementById('poetryType').value;
            let source = app.allPosts || [];
            if (!source.length) {
                try {
                    const snap = await db.ref('posts').once('value');
                    source = [];
                    if (snap.exists()) snap.forEach(c => { source.push({ id: c.key, ...c.val() }); });
                } catch (e) { source = []; }
            }
            const filtered = val ? source.filter(p => p.type === val) : source;
            info.style.display = 'block'; info.textContent = `تم العثور على (${filtered.length}) قصيدة مصنفة.`;
            if(!filtered.length) { resWrap.innerHTML = '<div class="empty-state"><i class="fas fa-magnifying-glass"></i><p>لم نجد نتائج تطابق هذا التصنيف الشعري.</p></div>'; return; }
            resWrap.innerHTML = filtered.map(p => `
                <div class="result-card" onclick="app.navigate('home'); setTimeout(()=>{document.getElementById('post-card-'+'${p.id}').scrollIntoView({behavior:'smooth'});},300)">
                    <div class="search-wrapper-fields">
                        <strong style="color:var(--primary-dark); font-size:15px; font-family:Amiri;">${app.escapeHtml(p.title)}</strong>
                        <span style="font-size:12px; color:var(--gray); margin-top:2px;">الشاعر: ${app.escapeHtml(app.liveName(p.userId, p.username))} • غرض: ${app.escapeHtml(p.type || '')}</span>
                    </div>
                    <i class="fas fa-angle-left" style="color:var(--secondary);"></i>
                </div>
            `).join('');
        } else if (app.searchMode === 'user') {
            const val = document.getElementById('usernameSearch').value.trim().toLowerCase();
            if(!val) { app.showCustomPopup('error', 'حقل فارغ', 'يرجى كتابة اسم الشاعر أو المستخدم المراد البحث عنه أولاً.'); resWrap.innerHTML=''; return; }
            const usersMap = await app.usersOnce();
            const matches = [];
            Object.keys(usersMap || {}).forEach(k => {
                const u = usersMap[k] || {};
                if ((((u.username || '') + ' ' + (u.email || '')).toLowerCase()).indexOf(val) !== -1) matches.push(Object.assign({ uid: k }, u));
            });
            info.style.display = 'block'; info.textContent = `تم العثور على (${matches.length}) حساب أدبي مطابق.`;
            if(!matches.length) { resWrap.innerHTML = '<div class="empty-state"><i class="fas fa-user-slash"></i><p>لم نجد أي شاعر مسجل بهذا الاسم.</p></div>'; return; }
            const dImg = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDQiIGhlaWdodD0iNDQiIHZpZXdCb3g9IjAgMCA0MiA0MiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSIyMSIgY3k9IjIxIiByPSIyMSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==';
            resWrap.innerHTML = matches.map(u => `
                <div class="search-user-item" style="cursor:pointer;" onclick="app.openPoet('${u.uid || u.userId || ''}')">
                    <img src="${u.profileImage || dImg}" onerror="this.src='${dImg}'">
                    <div class="u-details">
                        <div class="u-name">${app.escapeHtml(u.username)} ${app.verifiedBadgeHtml(u.uid, u.verified)}</div>
                    </div>
                </div>
            `).join('');
        } else if (app.searchMode === 'verse') {
            const q = document.getElementById('verseSearch').value.trim();
            if (q.length < 2) { app.showCustomPopup('error', 'حقل قصير', 'اكتب كلمتين على الأقل من البيت اللي تفتكره.'); resWrap.innerHTML = ''; return; }
            if (!app._versePosts) {
                try {
                    const snap = await db.ref('posts').orderByChild('timestamp').limitToLast(300).once('value');
                    app._versePosts = [];
                    snap.forEach(c => { app._versePosts.push({ id: c.key, ...(c.val() || {}) }); });
                } catch(e) { app._versePosts = []; }
            }
            const nq = app.normalizeArabic(q);
            const hits = [];
            app._versePosts.forEach(p => {
                const content = String(p.content || '');
                const inContent = app.normalizeArabic(content).indexOf(nq) !== -1;
                const inTitle = app.normalizeArabic(p.title || '').indexOf(nq) !== -1;
                if (!inContent && !inTitle) return;
                const lines = content.split('\n');
                const line = lines.find(l => app.normalizeArabic(l).indexOf(nq) !== -1) || lines[0] || '';
                hits.push({ p: p, line: line.trim() });
            });
            info.style.display = 'block';
            info.textContent = 'لقينا (' + hits.length + ') قصيدة فيها «' + q + '».';
            if (!hits.length) { resWrap.innerHTML = '<div class="empty-state"><i class="fas fa-magnifying-glass"></i><p>مفيش قصيدة فيها الكلمة دي. جرّب كلمة أقصر.</p></div>'; return; }
            resWrap.innerHTML = hits.map(h => `
                <div class="result-card" onclick="app.goToPoemFromSearch('${h.p.id}')">
                    <div class="search-wrapper-fields">
                        <strong style="color:var(--primary-dark); font-size:15px; font-family:Amiri;">${app.escapeHtml(h.p.title || '')}</strong>
                        <span style="font-size:12px; color:var(--gray); margin-top:2px;">${app.escapeHtml(app.liveName(h.p.userId, h.p.username))}</span>
                        <span style="font-size:12.5px; color:var(--dark); margin-top:6px; font-family:Amiri;">${app.escapeHtml(h.line)}</span>
                    </div>
                    <i class="fas fa-angle-left" style="color:var(--secondary);"></i>
                </div>
            `).join('');
        }
    },
    goToPoemFromSearch(postId) {
        app._deepLinkPost = postId;
        app.navigate('home');
    },

    // الاسم والصورة بيتقروا من بيانات الحساب الحالية، مش من نسخة قديمة متخزنة
    liveName(uid, fallback) {
        const u = (app._usersAll || {})[uid];
        const n = u && String(u.username || '').trim();
        return n || fallback || '';
    },
    liveImage(uid, fallback) {
        const u = (app._usersAll || {})[uid];
        return (u && u.profileImage) || fallback || '';
    },
    // عقدة المستخدمين كانت بتتنزّل كاملة مع كل كتابة اتصال (ومعاها صور الحسابات)، وده اللي كان
    // بيخلّي أول فتح بطيء. دلوقتي بنقراها مرة واحدة ونحتفظ بالنتيجة، وبنعمل مستمع صغير
    // لكل مستخدم ظاهر على الشاشة بس.
    usersOnce() {
        if (!app._usersPromise) {
            app._usersPromise = db.ref('users').once('value').then(s => (s.val() || {})).catch(() => ({}));
        }
        return app._usersPromise;
    },
    usersCached(uid) { return (app._usersAll || {})[uid] || {}; },
    watchUsers(uids) {
        app._userWatch = app._userWatch || {};
        (uids || []).forEach(uid => {
            if (!uid || app._userWatch[uid]) return;
            if (Object.keys(app._userWatch).length >= 150) return;
            const ref = db.ref('users/' + uid);
            const cb = (snap) => {
                const v = snap.val() || {};
                app._usersAll = app._usersAll || {};
                const old = app._usersAll[uid] || {};
                app._usersAll[uid] = v;
                if ((old.username || '') !== (v.username || '') || (old.profileImage || '') !== (v.profileImage || '')) {
                    clearTimeout(app._usersTimer);
                    app._usersTimer = setTimeout(() => { try { app.onUsersChanged(); } catch (e) {} }, 150);
                }
            };
            try { ref.on('value', cb); } catch (e) { return; }
            app._userWatch[uid] = true;
        });
    },
    listenUsersLive() {
        if (!app.currentUser) return;
        // مفيش مستمع على العقدة كلها خلاص — بناخد نسخة مرة واحدة عشان الأسماء تبان فوراً
        app.usersOnce().then(all => {
            app._usersAll = Object.assign({}, all, app._usersAll || {});
            if (app._currentPage === 'chats') app.renderChatList();
        });
    },
    // أي تغيير في الأسماء: نعيد رسم اللي ظاهر قدام المستخدم على طول
    onUsersChanged() {
        const page = app._currentPage;
        try {
            if (page === 'chats') app.renderChatList();
            else if (page === 'chat') {
                app.paintChatTitle();
                if (app._chatRows) app.renderChatMessages(Object.keys(app._chatRows).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})));
            } else if (page === 'home') app.renderPosts();
            else if (page === 'profile') { app.renderFollowLists(); }
            else if (page === 'friends') { if (app._friendsTab === 'suggest') app.renderFriendSuggestions(); }
            else if (page === 'search') { const r = document.getElementById('searchResults'); if (r && r.innerHTML.trim()) app.performSearch(); }
            else if (page === 'poet' && app._poetUid) app.loadPoet();
        } catch (e) {}
    },
    paintChatTitle() {
        const m = app._chatMeta || {};
        const titleEl = document.getElementById('chatTitle');
        if (!titleEl) return;
        if (m.type === 'group') { titleEl.textContent = m.title || 'مجموعة'; return; }
        const other = app.chatOtherUids()[0];
        titleEl.textContent = app.liveName(other, m.title) || 'محادثة';
        const avEl = document.getElementById('chatAvatar');
        if (avEl && other) avEl.innerHTML = '<img src="' + app.escapeHtml(app.liveImage(other, m.image) || app._chatDImg) + '" alt="" onerror="this.src=\'' + app._chatDImg + '\'">';
    },

    // ============ الدردشة ============
    _chatDImg: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iOTAiIGhlaWdodD0iOTAiIHZpZXdCb3g9IjAgMCA5MCA5MCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48Y2lyY2xlIGN4PSI0NSIgY3k9IjQ1IiByPSI0NSIgZmlsbD0iI0Q0QTU3NCIvPjwvc3ZnPg==',
    chatCidFor(a, b) { return 'd_' + [a, b].sort().join('_'); },
    loadChats() {
        if (!app.currentUser) return;
        if (!app._chatIndexRef) {
            app._chatIndexRef = db.ref('userConversations/' + app.currentUser.uid);
            app._chatIndexRef.on('value', (snap) => {
                app._chatIndex = snap.val() || {};
                app.renderChatList();
                // وصلت للجهاز: بنعلّم على آخر رسالة وصلت في كل محادثة (مش رسايلي أنا)
                const me = app.currentUser && app.currentUser.uid;
                if (!me) return;
                Object.keys(app._chatIndex).forEach(cid => {
                    const c = app._chatIndex[cid] || {};
                    const at = Number(c.previewMsgAt || 0);
                    if (!at || c.senderId === me) return;
                    if (Number((app._deliveredMarked || {})[cid] || 0) >= at) return;
                    app._deliveredMarked = app._deliveredMarked || {};
                    app._deliveredMarked[cid] = at;
                    db.ref('conversations/' + cid + '/meta/delivered/' + me).set(at).catch(() => {});
                });
            }, () => {});
        } else {
            app.renderChatList();
        }
    },
    chatUnreadCount() {
        const list = app._chatIndex || {};
        const me = (app.currentUser || {}).uid;
        return Object.keys(list).filter(cid => {
            const c = list[cid] || {};
            if (c.muted || c.hidden) return false;
            return c.senderId && c.senderId !== me && Number(c.previewAt || 0) > Number(c.lastReadAt || 0);
        }).length;
    },
    renderChatList() {
        const wrap = document.getElementById('chatList');
        const badge = document.getElementById('chatNavBadge');
        const n = app.chatUnreadCount();
        if (badge) { badge.textContent = n; badge.style.display = n ? 'inline-flex' : 'none'; }
        if (!wrap) return;
        const list = app._chatIndex || {};
        const rows = Object.keys(list).map(cid => Object.assign({ cid: cid }, list[cid] || {})).filter(c => !c.hidden);
        rows.sort((a, b) => (Number(b.previewAt) || 0) - (Number(a.previewAt) || 0));
        app.watchUsers(rows.map(c => c.type === 'group' ? '' : (Object.keys(c.members || {}).find(u => u !== app.currentUser.uid) || '')));
        if (!rows.length) {
            wrap.innerHTML = '<div class="chat-empty"><i class="fas fa-comment-slash" style="font-size:26px;color:var(--secondary);"></i><br>لسه مفيش رسائل.<br>افتح صفحة شاعر أو صاحبك من قائمة الأصدقاء وابدأ من زرار «مراسلة».</div>';
            return;
        }
        wrap.innerHTML = rows.map(c => {
            const unread = c.senderId && c.senderId !== app.currentUser.uid && Number(c.previewAt || 0) > Number(c.lastReadAt || 0);
            const otherUid = c.type === 'group' ? '' : (Object.keys(c.members || {}).find(u => u !== app.currentUser.uid) || '');
            const av = c.type === 'group'
                ? '<div class="grp"><i class="fas fa-user-plus"></i></div>'
                : '<img src="' + app.escapeHtml(app.liveImage(otherUid, c.image) || app._chatDImg) + '" alt="" loading="lazy" decoding="async" onerror="this.src=\'' + app._chatDImg + '\'">';
            const name = c.type === 'group' ? (c.title || 'مجموعة') : (app.liveName(otherUid, c.title) || 'شاعر');
            const prev = c.preview ? (c.senderId === app.currentUser.uid ? 'أنت: ' : '') + c.preview : 'ابدأ الكلام';
            return '<div class="chat-row" onclick="app.openChat(\'' + c.cid + '\')">' + av +
                '<div class="cmeta"><div class="cname">' + app.escapeHtml(name) + '</div><div class="cprev">' + app.escapeHtml(prev) + '</div></div>' +
                '<div class="cside"><span class="ctime">' + (c.previewAt ? app.notifTime(c.previewAt) : '') + '</span>' + (unread ? '<span class="cdot"></span>' : '') + '</div></div>';
        }).join('');
    },
    // الضغط على اسم أو صورة اللي بتكلمه في الهيدر بيفتح حسابه، زي واتساب
    openChatProfile() {
        const m = app._chatMeta || {};
        if (m.type === 'group') return;
        const other = app.chatOtherUids()[0];
        if (other) app.openPoet(other);
    },
    openChat(cid) {
        if (!cid || !app.currentUser) return;
        if (app._chatCid !== cid) { app.clearChatReply(); app.clearMsgSel(); }
        app._chatCid = cid;
        const idx = (app._chatIndex || {})[cid] || {};
        app._chatMeta = Object.assign({}, idx);
        const titleEl = document.getElementById('chatTitle');
        const memEl = document.getElementById('chatMembers');
        const avEl = document.getElementById('chatAvatar');
        const paint = () => {
            const m = app._chatMeta || {};
            const isGroup = m.type === 'group';
            if (titleEl) titleEl.textContent = m.title || (isGroup ? 'مجموعة' : 'محادثة');
            if (avEl) avEl.innerHTML = isGroup
                ? '<div class="grp"><i class="fas fa-user-plus"></i></div>'
                : '<img src="' + app.escapeHtml(m.image || app._chatDImg) + '" alt="" onerror="this.src=\'' + app._chatDImg + '\'">';
            if (memEl) {
                const names = Object.values(m.members || {}).filter(Boolean);
                memEl.textContent = isGroup ? (names.length ? names.join('، ') : '') : '';
            }
            app.paintChatTitle();
        };
        paint();
        app.watchUsers(Object.keys((app._chatMeta || {}).members || {}));
        app._chatEntryFrom = app._currentPage;
        app._chatStick = true;
        app._chatForceBottomUntil = Date.now() + 2600;
        // الصفحة اللي جاي منها لازم يكون ليها خطوة في السجل، والمحادثة تضيف خطوة فوقها،
        // وإلا أول ضغطة رجوع من المحادثة بتخرج من الموقع
        try {
            const from = app._currentPage || 'home';
            // لو فتح المحادثة من غير قايمة الرسايل (إشعار مثلاً)، قايمة الرسايل بتتحط في السجل تحتها،
            // فالرجوع يمشي: المحادثة → قايمة الرسايل → الصفحة اللي كان فيها
            if (from !== 'chats' && from !== 'chat') history.pushState({ page: 'chats' }, '', '#chats');
        } catch (e) {}
        app._firstNav = false;
        app.navigate('chat');
        app.ensureChatHistory();
        app.scrollChatBottom();
        app.applyChatTheme();
        db.ref('conversations/' + cid + '/meta').once('value').then(s => {
            const meta = s.val() || {};
            if (meta.title) app._chatMeta.title = meta.title;
            paint();
        }).catch(() => {});
        db.ref('conversations/' + cid + '/members').once('value').then(s => {
            const members = s.val() || {};
            const names = Object.keys(members).map(uid => (app._chatMeta.members || {})[uid] || '');
            app._chatMeta.members = {};
            Object.keys(members).forEach((uid, i) => { app._chatMeta.members[uid] = names[i] || ''; });
            paint();
        }).catch(() => {});
        app._theirBlocks = app._theirBlocks || {};
        if (app._chatMeta.type !== 'group') {
            const other = app.chatOtherUids()[0];
            app.watchOtherPresence(other);
            app.refreshTheirBlock(other);
        } else {
            app.watchOtherPresence(null);
        }
        try { app._chatCleared = app._chatCleared || {}; const savedClear = Number(localStorage.getItem('ash3ari_cleared_' + cid) || 0); if (savedClear) app._chatCleared[cid] = savedClear; } catch (e) {}
        app.applyChatBlockedUI();
        app.startChatPresence(cid);
        app.listenChatMeta(cid);
        app.listenChatMessages(cid);
        app.bindChatLongPress();
        app.bindChatSelection();
        app.bindChatSwipe();
    },
    listenChatMeta(cid) {
        app.stopChatMeta();
        app._chatPresence = {}; app._chatTyping = {}; app._chatReads = {}; app._chatDelivered = {};
        const paint = () => { app.paintChatHeader(); if (app._chatRows) app.renderChatMessages(Object.keys(app._chatRows).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {}))); };
        const pRef = db.ref('conversations/' + cid + '/meta/presence');
        const tRef = db.ref('conversations/' + cid + '/meta/typing');
        const rRef = db.ref('conversations/' + cid + '/meta/reads');
        const dRef = db.ref('conversations/' + cid + '/meta/delivered');
        // الحضور والكتابة بيغيروا الهيدر بس، فمش محتاجين نعيد رسم كل الرسايل مع كل نبضة
        pRef.on('value', s => { app._chatPresence = s.val() || {}; app.paintChatHeader(); });
        tRef.on('value', s => { app._chatTyping = s.val() || {}; app.paintChatHeader(); });
        rRef.on('value', s => { app._chatReads = s.val() || {}; paint(); });
        dRef.on('value', s => { app._chatDelivered = s.val() || {}; paint(); });
        app._chatMetaRefs = [pRef, tRef, rRef, dRef];
        if (app._chatHeadTimer) clearInterval(app._chatHeadTimer);
        app._chatHeadTimer = setInterval(() => app.paintChatHeader(), 5000);
        if (!app._chatVpBound) {
            app._chatVpBound = true;
            if (window.visualViewport) {
                window.visualViewport.addEventListener('resize', () => app.layoutChat());
                window.visualViewport.addEventListener('scroll', () => app.layoutChat());
            }
            window.addEventListener('resize', app.layoutChat);
        }
    },
    stopChatMeta() {
        (app._chatMetaRefs || []).forEach(r => { try { r.off(); } catch (e) {} });
        app._chatMetaRefs = [];
        if (app._chatHeadTimer) { clearInterval(app._chatHeadTimer); app._chatHeadTimer = null; }
    },
    startChatPresence(cid) {
        app.stopChatPresence();
        const me = app.currentUser.uid;
        const ref = db.ref('conversations/' + cid + '/meta/presence/' + me);
        app._chatPresenceRef = ref;
        const arm = () => {
            ref.set({ online: true, at: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
            ref.onDisconnect().set({ online: false, at: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
        };
        arm();
        app._chatConnRef = db.ref('.info/connected');
        app._chatConnRef.on('value', (snap) => { if (snap.val() === true) arm(); });
    },
    stopChatPresence() {
        try { if (app._chatPresenceRef) { app._chatPresenceRef.onDisconnect().cancel(); app._chatPresenceRef.set({ online: false, at: firebase.database.ServerValue.TIMESTAMP }); } } catch (e) {}
        if (app._chatConnRef) { try { app._chatConnRef.off(); } catch (e) {} app._chatConnRef = null; }
        app._chatPresenceRef = null;
    },
    markTyping() {
        const cid = app._chatCid, me = app.currentUser && app.currentUser.uid;
        if (!cid || !me) return;
        const now = Date.now();
        if (now - (app._lastTypingWrite || 0) < 2500) return;
        app._lastTypingWrite = now;
        db.ref('conversations/' + cid + '/meta/typing/' + me).set(firebase.database.ServerValue.TIMESTAMP).catch(() => {});
    },
    agoText(at) {
        const diff = Math.max(0, Date.now() - Number(at || 0)) / 1000;
        if (diff < 60) return 'لحظات';
        const m = Math.floor(diff / 60);
        if (m === 1) return 'دقيقة';
        if (m === 2) return 'دقيقتين';
        if (m < 60) return m + ' دقيقة';
        const h = Math.floor(m / 60);
        if (h === 1) return 'ساعة';
        if (h === 2) return 'ساعتين';
        if (h < 24) return h + ' ساعات';
        const d = Math.floor(h / 24);
        if (d === 1) return 'يوم';
        if (d === 2) return 'يومين';
        if (d < 30) return d + ' أيام';
        try { return new Date(Number(at)).toLocaleDateString('ar-EG'); } catch (e) { return 'مدة'; }
    },
    async chatMembers(cid) {
        const cached = Object.keys((app._chatMeta || {}).members || {});
        if (cached.length) return (app._chatMeta || {}).members || {};
        try {
            const snap = await db.ref('conversations/' + cid + '/members').once('value');
            const members = snap.val() || {};
            const names = {};
            Object.keys(members).forEach(uid => { names[uid] = ((app._chatMeta || {}).members || {})[uid] || ''; });
            app._chatMeta = app._chatMeta || {};
            app._chatMeta.members = names;
            app.paintChatHeader();
            return names;
        } catch (e) { return {}; }
    },
    chatOtherUids() {
        const me = (app.currentUser || {}).uid;
        return Object.keys((app._chatMeta || {}).members || {}).filter(u => u !== me);
    },
    // ننزل لآخر رسالة، ونفضل ننزل تاني لحد ما الصور والوسايط تخلص تحميل
    scrollChatBottom(force) {
        const apply = () => {
            const s = document.getElementById('chatMsgs');
            if (!s) return;
            const forced = force || Date.now() < (app._chatForceBottomUntil || 0);
            // لو المستخدم طالع يقرا فوق، مفيش سحب لتحت خالص
            if (!forced && app._chatStick === false) return;
            const near = (s.scrollHeight - s.scrollTop - s.clientHeight) < 220;
            if (forced || near) s.scrollTop = s.scrollHeight;
        };
        apply();
        [50, 150, 350, 700, 1200, 2000].forEach(t => setTimeout(apply, t));
    },
    // بنتابع مكان المستخدم: قريب من آخر الرسايل = ملزوق فيهم، طالع فوق = بنسيبه في حاله
    trackChatScroll() {
        if (app._chatScrollTick) return;
        app._chatScrollTick = true;
        requestAnimationFrame(() => {
            app._chatScrollTick = false;
            const s = document.getElementById('chatMsgs');
            if (!s) return;
            const near = (s.scrollHeight - s.scrollTop - s.clientHeight) < 140;
            app._chatStick = near;
            if (!near) app._chatForceBottomUntil = 0;
        });
    },
    layoutChat() {
        const el = document.getElementById('page-chat');
        if (!el || !el.classList.contains('active')) return;
        const bar = document.getElementById('mainTopBar');
        const barH = (bar && bar.style.display !== 'none') ? Math.round(bar.getBoundingClientRect().height) : 0;
        const vv = window.visualViewport;
        const h = vv ? vv.height : window.innerHeight;
        el.style.top = barH + 'px';
        el.style.height = Math.max(220, Math.round(h - barH)) + 'px';
        // الكيبورد مفتوح: الحقل يلزق فيه من غير فراغ
        const kbOpen = (window.innerHeight - h) > 120;
        el.classList.toggle('kb-open', kbOpen);
        // مش بنسحب لآخر الشات هنا: الدالة دي بتتنادى مع كل حركة في الشاشة (شريط العنوان بيفتح ويقفل)،
        // وكانت بترجّع المستخدم لتحت كل ما يطلع يقرا الرسايل القديمة
        app.scrollChatBottom();
    },
    positionAttachSheet(sheet, anchor) {
        if (!sheet) return;
        sheet.style.maxHeight = '';
        sheet.classList.add('show');
        const r = anchor.getBoundingClientRect();
        const w = sheet.offsetWidth || 190;
        const h = sheet.offsetHeight || 220;
        const vvH = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
        const maxLeft = Math.max(8, window.innerWidth - w - 8);
        let left = Math.min(Math.max(8, r.left), maxLeft);
        let bottom = vvH - r.top + 8;
        const roomAbove = vvH - r.top - 12;
        if (h > roomAbove && roomAbove > 120) {
            sheet.style.maxHeight = Math.round(roomAbove) + 'px';
            sheet.style.overflowY = 'auto';
        }
        if (bottom + Math.min(h, roomAbove) > vvH - 8) bottom = 8;
        sheet.style.left = left + 'px';
        sheet.style.right = 'auto';
        sheet.style.bottom = bottom + 'px';
    },
    toggleAttach() {
        const sheet = document.getElementById('attachSheet');
        const btn = document.getElementById('chatAttach');
        if (!sheet) return;
        if (sheet.classList.contains('show')) { sheet.classList.remove('show'); return; }
        app.positionAttachSheet(sheet, btn);
        const close = (e) => { if (!sheet.contains(e.target) && e.target !== btn) { sheet.classList.remove('show'); document.removeEventListener('click', close, true); } };
        setTimeout(() => document.addEventListener('click', close, true), 10);
    },
    attachPhoto() {
        document.getElementById('attachSheet').classList.remove('show');
        const i = document.getElementById('chatPhotoInput'); i.value = ''; i.click();
    },
    attachCamera() {
        document.getElementById('attachSheet').classList.remove('show');
        const i = document.getElementById('chatCameraInput'); i.value = ''; i.click();
    },
    attachFile() {
        document.getElementById('attachSheet').classList.remove('show');
        const i = document.getElementById('chatFileInput'); i.value = ''; i.click();
    },
    // فقاعة مؤقتة بتفضل في الشات لحد ما الصورة ترفع، بدل ما الشات يبقى فاضي
    addPendingBubble(localSrc) {
        const id = 'pending-' + Date.now();
        app._pendingMsgs = app._pendingMsgs || {};
        app._pendingMsgs[id] = { id: id, senderId: (app.currentUser || {}).uid, text: '', createdAt: Date.now(), imageUrl: localSrc, pending: true };
        app.paintPending();
        return id;
    },
    paintPending() {
        if (!app._chatRows) return;
        const rows = Object.keys(app._chatRows).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {}));
        const pend = Object.values(app._pendingMsgs || {});
        app.renderChatMessages(rows.concat(pend));
    },
    removePendingBubble(id) {
        if (app._pendingMsgs) delete app._pendingMsgs[id];
        app.paintPending();
    },
    async sendChatPhoto(input) {
        const file = input.files && input.files[0];
        if (!file) return;
        let pendingId = '';
        try {
            const dataUrl = await app.compressImage(file, 1200, 0.85);
            pendingId = app.addPendingBubble(dataUrl);
            const blob = await app.dataUrlToBlob(dataUrl);
            const up = blob ? await app.uploadPhoto(blob) : null;
            if (!up || !up.url) { app.removePendingBubble(pendingId); app.showCustomPopup('error', 'الصورة مارفعتش', 'جرّب تاني بعد لحظة.'); return; }
            await app.sendChatMessage({ imageUrl: app.cdnUrl(up.url, 900) });
        } catch (e) {
            app.showCustomPopup('error', 'الصورة مارفعتش', 'جرّب تاني بعد لحظة.');
        }
        if (pendingId) app.removePendingBubble(pendingId);
        if (input) input.value = '';
    },
    attachVideo() {
        document.getElementById('attachSheet').classList.remove('show');
        document.getElementById('chatVideoInput').click();
    },
    async sendChatVideo(input) {
        const file = input.files && input.files[0];
        if (!file) return;
        if (file.size > 25 * 1024 * 1024) { app.showCustomPopup('error', 'الفيديو كبير', 'أقصى حجم 25 ميجا.'); input.value = ''; return; }
        app.showChatBusy('بترفع الفيديو...');
        try {
            // الفيديو بيترفع على كلاوديناري تحت نوع video عشان يتشغل في المتصفح، مش raw
            const up = await app.uploadAudio(file);
            app.hideChatBusy();
            if (!up || !up.url) { app.showCustomPopup('error', 'الفيديو مارفعش', 'جرّب تاني بعد لحظة.'); input.value = ''; return; }
            await app.sendChatMessage({ videoUrl: up.url, fileName: file.name || 'فيديو', fileSize: file.size || 0 });
        } catch (e) {
            app.hideChatBusy();
            app.showCustomPopup('error', 'الفيديو مارفعش', 'جرّب تاني بعد لحظة.');
        }
        input.value = '';
    },
    // عارض الصور والفيديو: بيفتح على الشاشة كلها وبيسحب بين صور المحادثة
    mediaList() {
        if (app._currentPage !== 'chat') return [];
        const me = app.currentUser && app.currentUser.uid;
        const rows = Object.keys(app._chatRows || {}).sort().map(k => app._chatRows[k] || {});
        return rows.filter(m => m && m.imageUrl && !m.deletedForAll && !(m.hiddenFor && m.hiddenFor[me])).map(m => m.imageUrl);
    },
    toggleMvMenu() {
        const m = document.getElementById('mvMenu');
        if (m) m.classList.toggle('show');
    },
    downloadCurrentImage() {
        const list = app._mvList || [];
        const src = list[app._mvIndex] || app._mvSrc || '';
        const m = document.getElementById('mvMenu');
        if (m) m.classList.remove('show');
        app.downloadImage(src);
    },
    openMediaViewer(src) {
        if (!src) return;
        app._mvList = app.mediaList();
        if (app._mvList.indexOf(src) === -1) app._mvList.push(src);
        app._mvIndex = app._mvList.indexOf(src);
        const box = document.getElementById('mediaViewer');
        const stage = document.getElementById('mvStage');
        if (!box || !stage) return;
        stage.innerHTML = '<img src="' + app.escapeHtml(src) + '" alt="">';
        app._mvSrc = src;
        const mm = document.getElementById('mvMenu');
        if (mm) mm.classList.remove('show');
        box.classList.add('show');
        box.classList.toggle('multi', app._mvList.length > 1);
        app.ovPush('media');
        app.paintMvCount();
        app.bindMvSwipe();
    },
    paintMvCount() {
        const c = document.getElementById('mvCount');
        if (!c) return;
        const n = (app._mvList || []).length;
        c.textContent = n > 1 ? ((app._mvIndex || 0) + 1) + ' / ' + n : '';
    },
    mvStep(dir) {
        const list = app._mvList || [];
        if (list.length < 2) return;
        app._mvIndex = (app._mvIndex + dir + list.length) % list.length;
        const stage = document.getElementById('mvStage');
        if (stage) stage.innerHTML = '<img src="' + app.escapeHtml(list[app._mvIndex]) + '" alt="">';
        app.paintMvCount();
    },
    bindMvSwipe() {
        const stage = document.getElementById('mvStage');
        if (!stage || stage._bound) return;
        stage._bound = true;
        let x0 = 0, y0 = 0;
        stage.addEventListener('touchstart', (e) => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; }, { passive: true });
        stage.addEventListener('touchend', (e) => {
            const t = e.changedTouches[0];
            const dx = t.clientX - x0, dy = t.clientY - y0;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) app.mvStep(dx > 0 ? -1 : 1);
        }, { passive: true });
    },
    closeMediaViewer() {
        const box = document.getElementById('mediaViewer');
        const stage = document.getElementById('mvStage');
        if (box) box.classList.remove('show');
        if (stage) stage.innerHTML = '';
        app.ovPop('media');
    },
    async sendChatFile(input) {
        const file = input.files && input.files[0];
        if (!file) return;
        if (file.size > 15 * 1024 * 1024) { app.showCustomPopup('error', 'الملف كبير', 'أقصى حجم 15 ميجا.'); return; }
        app.showChatBusy('بترفع الملف...');
        const up = await app.uploadRaw(file);
        app.hideChatBusy();
        if (!up || !up.url) { app.showCustomPopup('error', 'الملف مارفعش', 'جرّب تاني بعد لحظة.'); return; }
        app.sendChatMessage({ fileUrl: up.url, fileName: file.name || 'ملف', fileSize: file.size || 0 });
    },
    attachLocation() {
        document.getElementById('attachSheet').classList.remove('show');
        if (!navigator.geolocation) { app.showCustomPopup('error', 'مش مدعوم', 'جهازك مبيسمحش بتحديد الموقع من الموقع.'); return; }
        app.showChatBusy('بنجيب موقعك...');
        navigator.geolocation.getCurrentPosition((pos) => {
            app.hideChatBusy();
            app.sendChatMessage({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) });
        }, () => {
            app.hideChatBusy();
            app.showCustomPopup('error', 'الموقع مقفول', 'لازم تسمح للموقع يعرف مكانك من إعدادات المتصفح.');
        }, { enableHighAccuracy: true, timeout: 12000 });
    },
    async attachContact() {
        document.getElementById('attachSheet').classList.remove('show');
        if (navigator.contacts && typeof navigator.contacts.select === 'function') {
            try {
                const picked = await navigator.contacts.select(['name', 'tel'], { multiple: false });
                if (picked && picked.length) {
                    const c = picked[0] || {};
                    const name = (c.name && c.name[0]) || '';
                    const tel = (c.tel && c.tel[0]) || '';
                    if (name || tel) { app.sendChatMessage({ contactName: name || tel, contactTel: tel }); return; }
                }
                return;
            } catch (e) {
                if (String(e && e.name) === 'InvalidStateError') return;
            }
        }
        app.showFriendContactSheet();
    },
    showFriendContactSheet() {
        const list = Object.keys(app._friends || {}).map(uid => Object.assign({ uid: uid }, app._friends[uid] || {}));
        const sheet = document.getElementById('attachSheet');
        if (!list.length) { app.showCustomPopup('info', 'مفيش أصدقاء', 'المتصفح ده مبيسمحش بقراءة دفتر التليفون، ومفيش أصدقاء في أشعاري كمان. ضيف صديق من صفحة الأصدقاء.'); return; }
        sheet.innerHTML = list.slice(0, 30).map(f =>
            '<button onclick="app.sendContactCard(\'' + f.uid + '\')"><img src="' + app.escapeHtml(f.image || app._chatDImg) + '" style="width:18px;height:18px;border-radius:50%;object-fit:cover"> ' + app.escapeHtml(f.name || '') + '</button>').join('');
        app.positionAttachSheet(sheet, document.getElementById('chatAttach'));
    },
    sendContactCard(uid) {
        const sheet = document.getElementById('attachSheet');
        sheet.classList.remove('show');
        const f = (app._friends || {})[uid] || {};
        app.sendChatMessage({ contactUid: uid, contactName: f.name || '', contactImage: f.image || '' });
        setTimeout(() => { sheet.innerHTML = app.attachSheetDefaultHtml(); }, 200);
    },
    attachSheetDefaultHtml() {
        return '<button onclick="app.attachPhoto()"><i class="fas fa-image"></i> صورة من المعرض</button>' +
            '<button onclick="app.attachCamera()"><i class="fas fa-camera"></i> كاميرا</button>' +
            '<button onclick="app.attachFile()"><i class="fas fa-folder-open"></i> ملف من التليفون</button>' +
            '<button onclick="app.attachLocation()"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 14.5 9 2.5 2.5 0 0 1 12 11.5z"/></svg> الموقع</button>' +
            '<button onclick="app.attachContact()"><i class="fas fa-address-card"></i> جهة اتصال</button>';
    },
    async uploadRaw(file) {
        try {
            const idToken = await auth.currentUser.getIdToken();
            const signRes = await fetch('https://ash3ari.vercel.app/api/sign-upload', { method: 'POST', headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'raw', bytes: file.size }) });
            if (!signRes.ok) return null;
            const sign = await signRes.json();
            const form = new FormData();
            form.append('file', file);
            form.append('api_key', sign.api_key);
            form.append('timestamp', sign.timestamp);
            form.append('folder', sign.folder);
            form.append('signature', sign.signature);
            const upRes = await fetch('https://api.cloudinary.com/v1_1/' + sign.cloud_name + '/raw/upload', { method: 'POST', body: form });
            if (!upRes.ok) return null;
            const out = await upRes.json();
            return out && out.secure_url ? { url: out.secure_url } : null;
        } catch (e) { return null; }
    },
    showChatBusy(text) {
        let el = document.getElementById('chatBusy');
        if (!el) {
            el = document.createElement('div');
            el.id = 'chatBusy';
            el.className = 'chat-rec show';
            el.style.background = '#fff8ec';
            el.style.color = 'var(--primary)';
            el.style.borderColor = 'rgba(139,69,19,.2)';
            const foot = document.querySelector('.chat-foot');
            if (foot) foot.insertBefore(el, foot.firstChild);
        }
        el.innerHTML = '<span class="dot" style="background:var(--primary)"></span><span>' + app.escapeHtml(text) + '</span>';
    },
    hideChatBusy() {
        const el = document.getElementById('chatBusy');
        if (el) el.remove();
    },
    // الوقت المصحّح بساعة السيرفر
    srvNow() { return Date.now() + (SRV_OFFSET || 0); },
    // وقت الرسالة: الحقل لو رقم، وإلا من مفتاح الرسالة نفسه (مفاتيح Firebase
    // بتبدأ بـ٨ حروف فيهم وقت الإنشاء)، فمفيش رسالة تضيع أو تتلغبط لو الوقت مش رقم
    pushIdTime(id) {
        const PUSH = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
        const str = String(id || '');
        if (str.length < 8) return 0;
        let t = 0;
        for (let i = 0; i < 8; i++) {
            const k = PUSH.indexOf(str.charAt(i));
            if (k < 0) return 0;
            t = t * 64 + k;
        }
        return t;
    },
    msgAt(m) {
        const v = Number((m || {}).createdAt);
        if (isFinite(v) && v > 0) return v;
        return app.pushIdTime((m || {}).id);
    },
    msgWithinEditWindow(m) {
        const at = app.msgAt(m);
        if (!at) return false;
        return (app.srvNow() - at) < 10 * 60 * 1000;
    },
    bindChatSwipe() {
        if (app._chatSwipeBound) return;
        app._chatSwipeBound = true;
        const box = document.getElementById('chatInner');
        if (!box) return;
        let el = null, mid = null, startX = 0, startY = 0, dx = 0, active = false;
        const reset = () => {
            if (el) { el.classList.remove('swiping', 'swipe-ready'); el.style.transform = ''; }
            el = null; mid = null; dx = 0; active = false;
        };
        box.addEventListener('touchstart', (e) => {
            const bubble = e.target && e.target.closest ? e.target.closest('.msg') : null;
            if (!bubble || e.touches.length !== 1) { reset(); return; }
            el = bubble; mid = bubble.getAttribute('data-mid');
            const t = e.touches[0];
            startX = t.clientX; startY = t.clientY; dx = 0; active = false;
        }, { passive: true });
        box.addEventListener('touchmove', (e) => {
            if (!el) return;
            const t = e.touches[0];
            const mx = t.clientX - startX;
            const my = t.clientY - startY;
            if (!active) {
                if (Math.abs(mx) < 12) return;
                // لو الحركة رأسية أكتر، دي مش سحبة رد
                if (Math.abs(mx) < Math.abs(my) * 1.15) { reset(); return; }
                active = true;
                el.classList.add('swiping');
            }
            dx = Math.max(0, Math.min(mx, 92));
            el.style.transform = 'translateX(' + dx + 'px)';
            el.classList.toggle('swipe-ready', dx > 58);
        }, { passive: true });
        const end = () => {
            if (!el) { reset(); return; }
            const id = mid;
            const moved = dx;
            const target = el;
            target.classList.remove('swiping', 'swipe-ready');
            target.style.transform = '';
            el = null; mid = null; dx = 0; active = false;
            if (moved > 58 && id) {
                app.setChatReply(id);
                if (navigator.vibrate) { try { navigator.vibrate(12); } catch (err) {} }
            }
        };
        box.addEventListener('touchend', end);
        box.addEventListener('touchcancel', end);
    },
    bindChatSelection() {
        if (app._chatSelBound) return;
        app._chatSelBound = true;
        document.addEventListener('selectionchange', () => {
            if (app._currentPage !== 'chat') return;
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount) return;
            const r = sel.getRangeAt(0);
            let el = r.commonAncestorContainer;
            if (el.nodeType !== 1) el = el.parentElement;
            const bubble = el && el.closest ? el.closest('#chatInner .msg') : null;
            if (!bubble) return;
            const mid = bubble.getAttribute('data-mid');
            if (mid && mid !== app._selMsg) app.selectMsg(mid);
        });
    },
    bindChatLongPress() {
        if (app._chatLpBound) return;
        app._chatLpBound = true;
        const box = document.getElementById('chatInner');
        if (!box) return;
        let timer = null, startX = 0, startY = 0, downAt = 0, moved = false, longFired = false, tapTimer = null, tapMid = null;
        const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
        const begin = (e) => {
            const isTouch = !!e.touches;
            if (isTouch) app._lpTouchAt = Date.now();
            // كروم على الموبايل بيبعت أحداث ماوس زيادة بعد كل لمسة (مش لمسة تانية).
            // لما خدناها بجد، الضغطة العادية كانت بتتحسب ضغطة طويلة وقايمة الرسالة
            // كانت بتفتح لوحدها، والدبل تاب كان بيتحسب من لمسة واحدة
            else if (Date.now() - (app._lpTouchAt || 0) < 1500) return;
            const bubble = e.target && e.target.closest ? e.target.closest('.msg') : null;
            if (!bubble) return;
            if (isTouch && e.touches.length !== 1) return;
            const t = e.touches ? e.touches[0] : e;
            startX = t.clientX; startY = t.clientY;
            clear();
            if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
            longFired = false; moved = false; downAt = Date.now(); tapMid = bubble.getAttribute('data-mid');
            // دبل تاب على الرسالة = تفاعل بالقلب زي واتساب (ونفس القلب تاني بيشيله)
            const mid = bubble.getAttribute('data-mid');
            const now = Date.now();
            if (isTouch && app._lastTapMid === mid && now - (app._lastTapAt || 0) < 320) {
                app._lastTapMid = null; app._lastTapAt = 0;
                if (navigator.vibrate) { try { navigator.vibrate(14); } catch (err) {} }
                app.reactToMsg(mid, '❤️');
                return;
            }
            if (isTouch) { app._lastTapMid = mid; app._lastTapAt = now; }
            timer = setTimeout(() => {
                timer = null;
                longFired = true;
                if (navigator.vibrate) { try { navigator.vibrate(12); } catch (err) {} }
                const mid = bubble.getAttribute('data-mid');
                // ضغطة طويلة زي واتساب: شريط التفاعل فوق وقايمة الرسالة تحته
                app.selectMsg(mid);
                if (!app._selMsg) return;
                app.msgMenuForSelected();
            }, 500);
        };
        const move = (e) => {
            const t = e.touches ? e.touches[0] : e;
            if (Math.abs(t.clientX - startX) > 12 || Math.abs(t.clientY - startY) > 12) { moved = true; clear(); }
        };
        // دوسة واحدة سريعة من غير سحب: بعد مهلة قصيرة عشان الدبل تاب يلحق ياخدها قبله
        const end = () => {
            clear();
            if (!longFired && !moved && tapMid && Date.now() - downAt < 450) {
                const id = tapMid;
                if (tapTimer) clearTimeout(tapTimer);
                tapTimer = setTimeout(() => { tapTimer = null; app.tapMsg(id); }, 330);
            }
            tapMid = null;
        };
        const cancel = () => { clear(); if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; } tapMid = null; };
        box.addEventListener('touchstart', begin, { passive: true });        box.addEventListener('touchmove', move, { passive: true });
        box.addEventListener('touchend', end);
        box.addEventListener('touchcancel', cancel);
        box.addEventListener('mousedown', begin);
        box.addEventListener('mousemove', move);
        box.addEventListener('mouseup', end);
        box.addEventListener('mouseleave', cancel);
        box.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('.msg')) e.preventDefault(); });
        // الشريط العائم يفضل ملزوق بالرسالة لو المستخدم سكرول أو لف الموبايل
        const scroller = document.getElementById('chatMsgs');
        if (scroller) scroller.addEventListener('scroll', () => { if (app._selMsg) app.positionReactBar(); app.trackChatScroll(); }, { passive: true });
        window.addEventListener('resize', () => { if (app._selMsg) app.positionReactBar(); });
        // مفيش تحديد نص من المتصفح جوه الرسايل، ولا سحب للصور، على أندرويد وآيفون
        if (!app._msgNoSelBound) {
            app._msgNoSelBound = true;
            document.addEventListener('selectstart', (e) => {
                const t = e.target;
                if (t && t.closest && t.closest('#chatInner .msg')) e.preventDefault();
            });
            document.addEventListener('dragstart', (e) => {
                const t = e.target;
                if (t && t.closest && t.closest('#chatInner .msg')) e.preventDefault();
            });
        }
    },
    // وضع التحديد زي واتساب: الضغط الطويل بيحدد الرسالة والشريط العلوي بيتحول لأزرار
    // التحديد بيلوّن الرسالة بس. الهيدر بيفضل زي ما هو، والتلات نقط بتتصرف
    // حسب الحالة: رسالة محددة = قائمة الرسالة، مفيش تحديد = قائمة المحادثة.
    selectMsg(id) {
        const m = (app._chatRows || {})[id];
        if (!m) return;
        app._selMsg = id;
        document.querySelectorAll('#chatInner .msg').forEach(el => el.classList.toggle('sel', el.getAttribute('data-mid') === id));
        if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) {} }
        app.showReactBar();
    },
    // زر الرجوع طبقات، طبقة في كل ضغطة:
    // 1) أي قائمة أو شيت مفتوح يتقفل، 2) تحديد الرسالة يتلغي،
    // 3) من المحادثة لقائمة الرسايل، 4) من الرسايل للفيد. ومش بيروح للأصدقاء أبداً.
    handleBack() {
        const ov = document.getElementById('msgSheetOv');
        if (ov && ov.classList.contains('show')) {
            ov.classList.remove('show');
            app._msgSheetId = null;
            app._ovStack = (app._ovStack || []).filter(id => id !== 'msgmenu' && id !== 'chatmenu');
            return 'sheet';
        }
        // البحث جوه المحادثة بيتقفل الأول زي واتساب، ومش بياكل خطوة الصفحة
        const cs = document.getElementById('chatSearch');
        if (cs && cs.classList.contains('show')) { app.closeChatSearch(); return 'sel'; }
        const stack = app._ovStack || [];
        if (stack.length) {
            const id = stack.pop();
            app._ovFromHistory = true;
            try { app.closeOverlayById(id); } catch (e) {}
            app._ovFromHistory = false;
            // الطبقات دي بتحجز سجل تاريخ بنفسها (ovPush)، فالرجوع بياخده ومش محتاجين نزوّد واحد
            return 'ov';
        }
        if (app._selMsg) { app.clearMsgSel(); return 'sel'; }
        // من المحادثة لقايمة الرسايل، ومن غير ما نضيف خطوة جديدة (الخطوة اللي رجعناها هي بتاعت المحادثة)
        if (app._currentPage === 'chat') { app.navigate('chats', true); return 'page'; }
        return '';
    },
    // زر الرجوع اللي جوه المحادثة بيمشي بنفس الترتيب
    chatBack() {
        if (!app.handleBack()) app.navigate('chats');
    },
    // لازم تحت المحادثة سجل للرسايل وتحته الرئيسية، عشان زرار الرجوع ما يخرجش من الموقع
    // وإحنا لسه جوه المحادثة. أي باب دخل منه غير قايمة الرسايل بيتحوّل لقايمة الرسايل.
    ensureChatHistory() {
        try {
            if (location.hash !== '#chat') history.pushState({ page: 'chat' }, '', '#chat');
            // خطوة سجل احتياطية فوق المحادثة: أول ضغطة رجوع بتاخدها وإحنا لسه جوه الموقع.
            // من غيرها، لو المحادثة كانت أول خطوة في السجل (فتح من إشعار أو لينك)،
            // الرجوع بيخرج من الموقع على طول
            if (!app._chatGuardOn) {
                app._chatGuardOn = true;
                history.pushState({ page: 'chat', guard: true }, '', '#chat');
            }
        } catch (e) {}
    },
    clearMsgSel() {        app._selMsg = null;
        document.querySelectorAll('#chatInner .msg.sel').forEach(el => el.classList.remove('sel'));
        app.hideReactBar();
    },
    // شريط التفاعل العائم فوق الرسالة المحددة (زي واتساب)
    reactBarEl() {
        let el = document.getElementById('msgReactBar');
        if (!el) {
            el = document.createElement('div');
            el.id = 'msgReactBar';
            el.className = 'msg-react-bar';
            document.body.appendChild(el);
        }
        return el;
    },
    showReactBar() {
        const id = app._selMsg;
        if (!id || app._currentPage !== 'chat') { app.hideReactBar(); return; }
        const bubble = document.querySelector('#chatInner .msg.sel');
        if (!bubble) { app.hideReactBar(); return; }
        const m = (app._chatRows || {})[id] || {};
        const mineReaction = (m.reactions || {})[(app.currentUser || {}).uid] || '';
        const list = app.MSG_REACTIONS || ['👍', '❤️', '😂', '😮', '😢', '🙏'];
        const el = app.reactBarEl();
        el.innerHTML = list.map(e => '<button class="mr-emo' + (mineReaction === e ? ' on' : '') + '" data-emo="' + e + '">' + e + '</button>').join('') + '<button class="mr-more" title="كل الإيموجي">+</button>';
        el.classList.add('show');
        el.querySelectorAll('.mr-emo').forEach(b => {
            b.onclick = (ev) => {
                ev.stopPropagation();
                const emo = b.getAttribute('data-emo');
                app.clearMsgSel();
                app.reactToMsg(id, emo);
            };
        });
        const more = el.querySelector('.mr-more');
        if (more) more.onclick = (ev) => {
            ev.stopPropagation();
            app.hideReactBar();
            app.openEmojiPanel('react', id);
        };
        app.positionReactBar(bubble, el);
    },
    // مكان الشريط: فوق الرسالة، ولو مفيش مكان فوق (رسالة في أول الشات) ينزل تحتها،
    // وفي الحالتين يفضل جوه الشاشة بالكامل
    positionReactBar(bubble, el) {
        el = el || document.getElementById('msgReactBar');
        bubble = bubble || document.querySelector('#chatInner .msg.sel');
        if (!el || !bubble || !el.classList.contains('show')) return;
        const b = bubble.getBoundingClientRect();
        const w = el.offsetWidth, h = el.offsetHeight;
        const gap = 8, pad = 8;
        let top = b.top - h - gap;
        if (top < pad) top = Math.min(b.bottom + gap, window.innerHeight - h - pad);
        if (top < pad) top = pad;
        let left = b.left + (b.width / 2) - (w / 2);
        left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
        el.style.top = Math.round(top) + 'px';
        el.style.left = Math.round(left) + 'px';
    },
    hideReactBar() {
        const el = document.getElementById('msgReactBar');
        if (el) { el.classList.remove('show'); el.innerHTML = ''; }
    },
    selAction(kind) {
        const id = app._selMsg;
        if (!id) return;
        if (kind === 'reply') { app.setChatReply(id); app.clearMsgSel(); return; }
        if (kind === 'fwd') { app.clearMsgSel(); app.closeMsgSheet(true); app.openForward(id, true); return; }
        if (kind === 'del') { app.askDeleteMsg(id); return; }
        if (kind === 'star') { app.toggleMsgPin(id); app.clearMsgSel(); return; }
        if (kind === 'info') { app.clearMsgSel(); app.showMsgInfo(id); return; }
        app.clearMsgSel();
    },
    // قائمة الرسالة اللي بتفتح من التلات نقط وهو محدد رسالة، زي واتساب
    msgMenuForSelected() {
        const id = app._selMsg;
        const m = (app._chatRows || {})[id];
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!m || !sheet || !ov) return;
        const mine = m.senderId === (app.currentUser || {}).uid;
        const fresh = app.msgWithinEditWindow(m);
        const hasText = !!String(m.text || '').trim();
        const pinned = !!(m.pinnedBy && m.pinnedBy[(app.currentUser || {}).uid]);
        const items = [];
        if (!m.deletedForAll) items.push({ k: 'reply', icon: 'fa-reply', text: 'رد' });
        if (!m.deletedForAll) items.push({ k: 'fwd', icon: 'fa-share', text: 'إعادة توجيه' });
        if (hasText && !m.deletedForAll) items.push({ k: 'copy', icon: 'fa-copy', text: 'نسخ' });
        items.push({ k: 'pin', icon: 'fa-thumbtack', text: pinned ? 'إلغاء التثبيت' : 'تثبيت' });
        items.push({ k: 'info', icon: 'fa-circle-info', text: 'معلومات' });
        if (mine && fresh && hasText && !m.deletedForAll) items.push({ k: 'edit', icon: 'fa-pen-nib', text: 'تعديل' });
        items.push({ k: 'del', icon: 'fa-trash-can', text: 'حذف', danger: true });
        sheet.innerHTML = app.msgReactRowHtml(id) + items.map(it => '<button onclick="app.msgAction(\'' + it.k + '\', \'' + id + '\')"><i class="fas ' + it.icon + '"></i> ' + it.text + '</button>').join('');
        app.msgSheetOpen();
        app.ovPush('chatmenu');
    },
    // رمز الأمان: بصمة ثابتة من الحسابين، والرسايل بتتخزن على السيرفر (مش تشفير طرف لطرف)
    showSecurityCode() {
        const uids = [app.currentUser && app.currentUser.uid].concat(app.chatOtherUids()).filter(Boolean).sort();
        const src = uids.join('|');
        let h = 5381;
        for (let i = 0; i < src.length; i++) h = ((h * 33) ^ src.charCodeAt(i)) >>> 0;
        const code = String(h).padStart(10, '0').match(/.{1,5}/g).join(' ');
        app.showCustomPopup('success', 'التحقق من رمز الأمان', 'رمز المحادثة: ' + code + '\nالرسايل بتتخزن على سيرفر الموقع، مفيش تشفير طرف لطرف.');
    },
    openMsgActions(el, id) {
        if (!app.currentUser || !id) return;
        const m = (app._chatRows || {})[id];
        if (!m) return;
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!sheet || !ov) return;
        app._msgSheetId = id;
        const mine = m.senderId === app.currentUser.uid;
        const hasText = !!String(m.text || '').trim() && !m.imageUrl && !m.fileUrl && !m.audioUrl && m.lat === undefined;
        const pinned = !!(m.pinnedBy && m.pinnedBy[app.currentUser.uid]);
        const fresh = app.msgWithinEditWindow(m);
        const items = [];
        if (!m.deletedForAll) items.push({ k: 'reply', icon: 'fa-reply', text: 'رد' });
        if (!m.deletedForAll) items.push({ k: 'fwd', icon: 'fa-share', text: 'إعادة توجيه' });
        if (hasText && !m.deletedForAll) items.push({ k: 'copy', icon: 'fa-copy', text: 'نسخ' });
        if (!m.deletedForAll) items.push({ k: 'pin', icon: 'fa-thumbtack', text: pinned ? 'إلغاء التثبيت' : 'تثبيت' });
        items.push({ k: 'info', icon: 'fa-circle-info', text: 'معلومات' });
        if (mine && fresh && hasText && !m.deletedForAll) items.push({ k: 'edit', icon: 'fa-pen-nib', text: 'تعديل' });
        items.push({ k: 'del', icon: 'fa-trash-can', text: 'حذف', danger: true });
        sheet.innerHTML = items.map(it => '<button class="' + (it.danger ? 'danger' : '') + '" onclick="app.msgAction(\'' + it.k + '\', \'' + id + '\')"><i class="fas ' + it.icon + '"></i> ' + it.text + '</button>').join('');
        app.msgSheetOpen();
        app.ovPush('msgmenu');
    },
    // تفاعل على رسالة: كل حساب له تفاعل واحد، والدوسة على نفس التفاعل بتشيله
    async reactToMsg(id, emoji) {
        const m = (app._chatRows || {})[id];
        const cid = app._chatCid, me = app.currentUser && app.currentUser.uid;
        if (!m || !cid || !me || !emoji) return;
        m.reactions = m.reactions || {};
        const had = !!m.reactions[me];
        const same = m.reactions[me] === emoji;
        if (same) delete m.reactions[me]; else m.reactions[me] = emoji;
        app.closeMsgSheet();
        try {
            await db.ref('messages/' + cid + '/' + id + '/reactions/' + me).set(same ? null : emoji);
        } catch (e) { app.failAction('التفاعل ماتسجّلش', e); }
        // إشعار لصاحب الرسالة: مرة واحدة لكل رسالة، ومش على رسايل نفسه
        if (!same && !had && !m.deletedForAll && m.senderId && m.senderId !== me) app.notifyMsgReaction(id, m, emoji);
        app.renderChatMessages(Object.keys(app._chatRows || {}).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})));
    },
    // إشعار «فلان تفاعل مع رسالتك»: جوه التطبيق + على التليفون
    notifyMsgReaction(id, m, emoji) {
        const me = app.currentUser || {};
        const cid = app._chatCid;
        const nid = Date.now() + '-rx-' + String(me.uid || '').slice(-4);
        // إشعار موبايل بس: مش بيتسجل في صفحة الإشعارات ومش بيتحسب في عدادها
        const msgId = id || m.id;
        const url = './index.html?chat=' + encodeURIComponent(cid) + '&msg=' + encodeURIComponent(msgId);
        app.pushNotify(m.senderId, { notificationId: nid, body: (me.username || '') + ' تفاعل ' + emoji + ' مع رسالتك', url: url });
    },
    // الشيت بيتنقل لآخر body، عشان ما يتربطش بأي أصل متحوّل جوه صفحة الشات
    // ويطلع فوق خالص ملزوق في أول الشاشة
    msgSheetOpen() {
        const ov = document.getElementById('msgSheetOv');
        const sheet = document.getElementById('msgSheet');
        if (!ov || !sheet) return null;
        if (ov.parentElement !== document.body) document.body.appendChild(ov);
        ov.classList.add('show');
        sheet.scrollTop = 0;
        // الشريط العائم بيختفي والشيت مفتوح، ويرجع لو التحديد لسه موجود
        app.hideReactBar();
        return sheet;
    },
    // silent = بنقفل الشيت من غير history.back، لأن طبقة تانية هتاخد مكانه في نفس سجل التاريخ.
    // من غير كده كنا بنعمل history.back وبعدها history.pushState في نفس اللحظة، والاتنين بيتلخبطوا
    // وزر الرجوع يقف مكانه أو يخرج من الموقع.
    closeMsgSheet(silent) {
        const ov = document.getElementById('msgSheetOv');
        if (ov) ov.classList.remove('show');
        app._msgSheetId = null;
        if (silent) {
            app._ovStack = (app._ovStack || []).filter(id => id !== 'msgmenu' && id !== 'chatmenu');
        } else {
            app.ovPop('msgmenu');
        }
        if (app._selMsg && app._currentPage === 'chat') app.showReactBar();
    },
    // النص قبل التعديل: بيتخزن في prevText مع كل تعديل
    showPrevText(id) {
        const m = (app._chatRows || {})[id];
        if (!m || !m.editedAt) return;
        const prev = String(m.prevText || '').trim();
        if (!prev) {
            app.showCustomPopup('success', 'قبل التعديل', 'النسخة القديمة مش محفوظة للرسالة دي.');
            return;
        }
        app.showCustomPopup('success', 'قبل التعديل', prev);
    },
    // دوسة واحدة على رسالة: لو معدّلة بتوريك النص القديم، وغير كده مفيش حاجة بتحصل
    tapMsg(id) {
        const m = (app._chatRows || {})[id];
        if (!m || !m.editedAt) return;
        app.showPrevText(id);
    },
    msgReactRowHtml(id) {
        const m = (app._chatRows || {})[id] || {};
        const mineReaction = (m.reactions || {})[app.currentUser.uid] || '';
        const list = app.MSG_REACTIONS || ['👍', '❤️', '😂', '😮', '😢', '🙏'];
        return '<div class="ms-react">' + list.map(e => '<button class="ms-emo' + (mineReaction === e ? ' on' : '') + '" onclick="app.reactToMsg(\'' + id + '\', \'' + e + '\')">' + e + '</button>').join('') + '</div>';
    },
    msgAction(kind, id) {
        // إعادة التوجيه بتفتح طبقة جديدة فوق الشيت، فبنقفل الشيت من غير سجل تاريخ ونسيب الطبقة الجديدة تاخده
        app.closeMsgSheet(kind === 'fwd');
        const menu = document.getElementById('msgMenu');
        if (menu) menu.classList.remove('show');
        if (kind === 'reply') return app.setChatReply(id);
        if (kind === 'fwd') { app.clearMsgSel(); return app.openForward(id, true); }
        if (kind === 'copy') return app.copyMsgText(id);
        if (kind === 'edit') return app.openMsgEdit(id);
        if (kind === 'pin') return app.toggleMsgPin(id);
        if (kind === 'info') return app.showMsgInfo(id);
        if (kind === 'del') return app.askDeleteMsg(id);
        if (kind === 'all') return app.deleteMsgForAll(id);
        return app.hideMsgForMe(id);
    },
    // تثبيت الرسالة: بيتحفظ على حساب اللي ثبّتها، زي واتساب
    async toggleMsgPin(id) {
        const m = (app._chatRows || {})[id];
        const cid = app._chatCid, me = app.currentUser && app.currentUser.uid;
        if (!m || !cid || !me) return;
        const on = !!(m.pinnedBy && m.pinnedBy[me]);
        m.pinnedBy = m.pinnedBy || {};
        if (on) delete m.pinnedBy[me]; else m.pinnedBy[me] = true;
        try {
            await db.ref('messages/' + cid + '/' + id + '/pinnedBy/' + me).set(on ? null : true);
        } catch (e) { app.failAction('التثبيت ماحصلش', e); }
        app.renderChatMessages(Object.keys(app._chatRows || {}).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})));
    },
    // معلومات الرسالة: مين بعتها وإمتى ووصلت ولا اتقرت
    showMsgInfo(id) {
        const m = (app._chatRows || {})[id];
        if (!m) return;
        const me = app.currentUser && app.currentUser.uid;
        const mine = m.senderId === me;
        const d = new Date(Number(m.createdAt) || 0);
        const when = isNaN(d.getTime()) ? '' : d.toLocaleString('ar-EG', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
        const who = mine ? 'إنت' : ((app._chatMeta || {}).title || 'الطرف التاني');
        const ticks = app.chatTickHtml(m);
        const state = ticks.indexOf('read') !== -1 ? 'اتقرت' : (ticks.indexOf('✓✓') !== -1 ? 'وصلت' : 'اتبعتت');
        const lines = ['من: ' + who, 'التاريخ: ' + when, 'الحالة: ' + state];
        if (m.editedAt) lines.push('اتعدلت');
        // عدّاد مرات التحويل: بيتقرا من forwardCount لو موجود ورقم
        const fc = Number(m.forwardCount);
        if (m.forwarded && isFinite(fc) && fc > 0) {
            lines.push('اتحوّلت ' + (fc === 1 ? 'مرة واحدة' : fc === 2 ? 'مرتين' : fc + ' مرات'));
        }
        app.showCustomPopup('success', 'معلومات الرسالة', lines.join('\n'));
    },
    // حذف: واتساب بيسأل عندي ولا عند الجميع
    askDeleteMsg(id) {
        const m = (app._chatRows || {})[id];
        if (!m) return;
        const mine = m.senderId === (app.currentUser || {}).uid;
        const fresh = app.msgWithinEditWindow(m);
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!sheet || !ov) return;
        sheet.innerHTML = '<div class="ms-head">حذف الرسالة</div>' +
            (mine && fresh ? '<button class="danger" onclick="app.msgAction(\'all\', \'' + id + '\')"><i class="fas fa-trash-can"></i> حذف عند الجميع</button>' : '') +
            '<button class="danger" onclick="app.msgAction(\'me\', \'' + id + '\')"><i class="fas fa-circle-xmark"></i> حذف عندي</button>';
        ov.classList.add('show');
    },
    setChatReply(id) {
        const m = (app._chatRows || {})[id];
        if (!m) return;
        const mine = m.senderId === app.currentUser.uid;
        // الرد على صورة لازم يبان فيه الصورة نفسها مش كلمة «صورة»
        app._chatReply = {
            id: id,
            name: mine ? 'إنت' : ((app._chatMeta || {}).title || 'الطرف التاني'),
            text: String(m.text || (m.imageUrl ? '' : m.fileUrl ? 'ملف' : m.audioUrl ? 'رسالة صوتية' : '')).slice(0, 90),
            image: m.imageUrl || ''
        };
        const chip = document.getElementById('chatReplyChip');
        if (chip) {
            const rp = app._chatReply;
            chip.innerHTML = (rp.image ? '<img class="rc-img" src="' + app.escapeHtml(rp.image) + '" alt="">' : '') +
                '<div class="rc-body"><span class="rc-name">' + app.escapeHtml(rp.name) + '</span><span class="rc-text">' + app.escapeHtml(rp.text || (rp.image ? 'صورة' : '')) + '</span></div><button class="rc-x" onclick="app.clearChatReply()" aria-label="إلغاء">×</button>';
            chip.classList.add('show');
        }
        const input = document.getElementById('chatInput');
        if (input) input.focus();
    },
    clearChatReply() {
        app._chatReply = null;
        const chip = document.getElementById('chatReplyChip');
        if (chip) { chip.classList.remove('show'); chip.innerHTML = ''; }
    },
    copyMsgText(id) {
        const m = (app._chatRows || {})[id];
        if (!m) return;
        const text = String(m.text || '');
        if (!text) { app.showCustomPopup('error', 'مفيش نص', 'الرسالة دي مش نص، فمفيش حاجة تتنسخ.'); return; }
        const done = () => app.showCustomPopup('success', 'اتنسخت', 'نص الرسالة بقى في الحافظة، تقدر تلزقه في أي مكان.');
        const oldWay = () => {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.top = '-1000px';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                ta.setSelectionRange(0, text.length);
                const ok = document.execCommand('copy');
                document.body.removeChild(ta);
                return ok;
            } catch (e) { return false; }
        };
        const failed = () => app.showCustomPopup('error', 'النسخ ماحصلش', 'النص: ' + text.slice(0, 140));
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(() => { if (oldWay()) done(); else failed(); });
        } else if (oldWay()) { done(); } else { failed(); }
    },
    async hideMsgForMe(id) {
        const cid = app._chatCid, me = app.currentUser && app.currentUser.uid;
        if (!cid || !me || !id) return;
        try { await db.ref('userConversations/' + me + '/' + cid + '/hiddenMsgs/' + id).set(true); }
        catch (e) { app.showCustomPopup('error', 'ماحصلتش', 'جرّب تاني بعد لحظة.'); return; }
        app.renderChatMessages(Object.keys(app._chatRows || {}).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})));
    },
    async deleteMsgForAll(id) {
        const cid = app._chatCid;
        const m = (app._chatRows || {})[id];
        if (!cid || !m) return;
        if (!app.msgWithinEditWindow(m)) {
            app.showCustomPopup('error', 'مش متاح', 'الحذف عند الجميع والتعديل متاحين أول 10 دقايق بس بعد الإرسال. بعد كده تقدر تحذفها عندك.');
            return;
        }
        app.showCustomPopup('confirm', 'حذف عند الجميع', 'الرسالة هتتشال عندك وعند الطرف التاني، وهيفضل مكانها «تم حذف هذه الرسالة».', async () => {
            try {
                await db.ref('messages/' + cid + '/' + id).update({ deletedForAll: true, text: '', imageUrl: '', fileUrl: '', audioUrl: '', fileName: '', lat: null, lng: null, editedAt: null });
            } catch (e) { app.showCustomPopup('error', 'الحذف ماحصلش', 'جرّب تاني بعد لحظة.'); return; }
            const idx = (app._chatIndex || {})[cid];
            if (idx && Number(idx.previewMsgAt) === Number(m.createdAt)) {
                db.ref('userConversations/' + app.currentUser.uid + '/' + cid + '/preview').set('رسالة محذوفة').catch(() => {});
            }
        });
    },
    openMsgEdit(id) {
        document.getElementById('msgMenu').classList.remove('show');
        const m = (app._chatRows || [])[id];
        if (!m) return;
        if (!app.msgWithinEditWindow(m)) {
            app.showCustomPopup('error', 'التعديل مقفول', 'تعديل الرسالة متاح أول 10 دقايق بس بعد الإرسال. بعد كده تقدر تحذفها عندك.');
            return;
        }
        app._editMsgId = id;
        document.getElementById('msgEditText').value = m.text || '';
        document.getElementById('msgEdit').classList.add('show');
        setTimeout(() => document.getElementById('msgEditText').focus(), 100);
    },
    closeMsgEdit() {
        app._editMsgId = null;
        document.getElementById('msgEdit').classList.remove('show');
    },
    async saveMsgEdit() {
        const id = app._editMsgId, cid = app._chatCid;
        const text = (document.getElementById('msgEditText').value || '').trim();
        if (!id || !cid) return;
        if (!text) { app.showCustomPopup('error', 'الرسالة فاضية', 'اكتب نص الرسالة الأول.'); return; }
        try {
            await db.ref('messages/' + cid + '/' + id).update({ text: text.slice(0, 4000), editedAt: Date.now() });
        } catch (e) {
            app.showCustomPopup('error', 'التعديل ماحصلش', 'جرّب تاني بعد لحظة.');
            return;
        }
        app.closeMsgEdit();
    },
    deleteMsg(id) {
        document.getElementById('msgMenu').classList.remove('show');
        const cid = app._chatCid;
        const m = (app._chatRows || {})[id];
        if (!cid || !m) return;
        app.showCustomPopup('confirm', 'حذف الرسالة', 'الرسالة هتتشال من عندك وعند الطرف التاني كمان.', async () => {
            try { await db.ref('messages/' + cid + '/' + id).remove(); } catch (e) { return; }
            const idx = (app._chatIndex || {})[cid];
            if (idx && Number(idx.previewMsgAt) === Number(m.createdAt)) {
                db.ref('userConversations/' + app.currentUser.uid + '/' + cid + '/preview').set('رسالة محذوفة').catch(() => {});
            }
        });
    },
    bindCommentFocus() {
        if (app._commentFocusBound) return;
        app._commentFocusBound = true;
        document.addEventListener('focusin', (e) => { if (e.target && e.target.closest && e.target.closest('.comments-section')) document.body.classList.add('comment-focus'); });
        document.addEventListener('focusout', (e) => { if (e.target && e.target.closest && e.target.closest('.comments-section')) setTimeout(() => document.body.classList.remove('comment-focus'), 200); });
    },
    paintChatHeader() {
        const el = document.getElementById('chatMembers');
        const m = app._chatMeta || {};
        if (!el) return;
        if (m.type === 'group') {
            const names = Object.values(m.members || {}).filter(Boolean);
            el.textContent = names.join('، ');
            el.className = '';
            return;
        }
        const other = app.chatOtherUids()[0];
        if (!other) { el.textContent = ''; return; }
        const typ = Number((app._chatTyping || {})[other] || 0);
        if (typ && Date.now() - typ < 7000) { el.textContent = 'يكتب الآن...'; el.className = 'typing'; return; }
        el.className = '';
        const p = app._otherPresence || (app._chatPresence || {})[other];
        if (p && p.online) { el.textContent = 'متصل الآن'; return; }
        if (p && p.at) { el.textContent = 'آخر ظهور منذ ' + app.agoText(p.at); return; }
        el.textContent = 'مش متصل';
    },
    chatTickHtml(m) {
        if (!m || m.senderId !== (app.currentUser || {}).uid) return '';
        const others = app.chatOtherUids();
        if (!others.length) return '';
        const reads = app._chatReads || {}, deliv = app._chatDelivered || {};
        const at = Number(m.createdAt || 0);
        const allRead = others.every(u => Number(reads[u] || 0) >= at && at > 0);
        const allDeliv = others.every(u => Number(deliv[u] || 0) >= at && at > 0);
        if (allRead) return '<span class="ticks read">✓✓</span>';
        if (allDeliv) return '<span class="ticks">✓✓</span>';
        return '<span class="ticks">✓</span>';
    },
    markChatRead() {
        const cid = app._chatCid, me = app.currentUser && app.currentUser.uid;
        if (!cid || !me || !app._chatRows) return;
        let maxAt = 0;
        Object.keys(app._chatRows).forEach(k => { const v = app._chatRows[k] || {}; const at = app.msgAt(v); if (at > maxAt && v.senderId !== me) maxAt = at; });
        if (!maxAt) return;
        if (Number((app._chatReads || {})[me] || 0) >= maxAt) return;
        db.ref('conversations/' + cid + '/meta/reads/' + me).set(maxAt).catch(() => {});
    },
    listenChatMessages(cid) {
        app.stopChatMessages();
        app._chatRows = {};
        const box = document.getElementById('chatInner');
        if (box) box.innerHTML = '<div class="chat-empty"><i class="fas fa-circle-notch fa-spin"></i></div>';
        // قراءة الأحداث الفرعية مش snapshot كامل: استعلام limitToLast بيرجّع نسخة قديمة مع حدث value،
        // لكنه بيبعت child_added صح لكل رسالة جديدة.
        const q = db.ref('messages/' + cid).limitToLast(60);
        app._chatMsgRef = q;
        let pending = false, lastMark = 0;
        const paint = () => {
            const rows = Object.keys(app._chatRows).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {}));
            app.renderChatMessages(rows);
            const page = document.getElementById('page-chat');
            if (page && page.classList.contains('active') && Date.now() - lastMark > 3000) {
                lastMark = Date.now();
                db.ref('userConversations/' + app.currentUser.uid + '/' + cid + '/lastReadAt').set(lastMark).catch(() => {});
                app.markChatRead();
            }
        };
        const schedule = () => { if (pending) return; pending = true; setTimeout(() => { pending = false; paint(); }, 30); };
        q.on('child_added', (snap) => { app._chatRows[snap.key] = snap.val() || {}; schedule(); });
        q.on('child_changed', (snap) => { app._chatRows[snap.key] = snap.val() || {}; schedule(); });
        q.on('child_removed', (snap) => { delete app._chatRows[snap.key]; schedule(); });
        setTimeout(() => { if (!Object.keys(app._chatRows).length) app.renderChatMessages([]); }, 4000);
    },
    stopChatMessages() {
        if (app._chatMsgRef) { try { app._chatMsgRef.off(); } catch(e) {} app._chatMsgRef = null; }
    },
    stopChatAll() {
        app.stopChatMessages();
        app.stopChatMeta();
        app.stopChatPresence();
    },
    async jumpToMessage(mid) {
        // النطة لرسالة معيّنة بتلغي النزول لآخر الشات، وإلا الشات هيسحبنا لتحت تاني
        app._chatForceBottomUntil = 0;
        const cid = app._chatCid;
        if (!cid || !mid) return;
        const findEl = () => document.querySelector('#chatInner .msg[data-mid="' + mid + '"]');
        const flash = (el) => {
            el.classList.remove('flash');
            void el.offsetWidth;
            el.classList.add('flash');
            setTimeout(() => el.classList.remove('flash'), 1800);
        };
        let row = (app._chatRows || {})[mid];
        let el = findEl();
        if (!row || !el) {
            // الأصلية أقدم من اللي متحمّل: نجيبها هي واللي قبلها من الداتابيز
            try {
                const snap = await db.ref('messages/' + cid).orderByKey().endAt(mid).limitToLast(40).once('value');
                const older = {};
                snap.forEach(c => { older[c.key] = c.val() || {}; });
                // مش موجودة في الداتابيز خالص: مفيش حاجة نروحلها
                if (!older[mid]) return;
                app._chatRows = Object.assign({}, older, app._chatRows || {});
                app.renderChatMessages(Object.keys(app._chatRows).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})));
                el = findEl();
            } catch (e) { return; }
        }
        if (!el) return;
        // نوسّط الرسالة أكتر من مرة: الصور اللي بتحمّل بعد الرسم بتغيّر الطول والرسالة بتزح
        const center = () => { const e2 = findEl(); if (e2) e2.scrollIntoView({ block: 'center', behavior: 'auto' }); };
        center();
        [120, 400, 900, 1600, 2400].forEach(t => setTimeout(center, t));
        flash(el);
    },
    renderChatMessages(rows) {
        const box = document.getElementById('chatInner');
        const scroller = document.getElementById('chatMsgs');
        if (!box) return;
        // لو المستخدم راجع فوق يقرا، مفيش داعي نرجّعه لتحت مع كل تحديث
        const forced = Date.now() < (app._chatForceBottomUntil || 0);
        const nearBottom = app._chatStick === false ? false
            : (forced || !scroller || (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) < 120);
        const keepTop = scroller ? scroller.scrollTop : 0;
        if (!rows.length) { box.innerHTML = '<div class="chat-empty">لسه مفيش رسائل هنا. اكتب أول رسالة.</div>'; return; }
        const me = app.currentUser.uid;
        const isGroup = (app._chatMeta || {}).type === 'group';
        const clearedAt = (app._chatCleared || {})[app._chatCid] || 0;
        const vanishSec = app.chatDisappear();
        const vanishBefore = vanishSec ? (Date.now() - vanishSec * 1000) : 0;
        if (clearedAt) rows = rows.filter(m => app.msgAt(m) > clearedAt);
        const hiddenForMe = ((app._chatIndex || {})[app._chatCid] || {}).hiddenMsgs || {};
        // hiddenFor: إخفاء الرسالة لحساب واحد بس، والتطبيق بيكتبها على الرسالة نفسها
        rows = rows.filter(m => !hiddenForMe[m.id] && !(m.hiddenFor && m.hiddenFor[me]));
        // الرسائل ذاتية الاختفاء: الأقدم من المدة المختارة مش بتتعرض
        if (vanishBefore) rows = rows.filter(m => app.msgAt(m) >= vanishBefore);
        if (!rows.length) { box.innerHTML = '<div class="chat-empty">لسه مفيش رسائل هنا. اكتب أول رسالة.</div>'; return; }
        let lastDay = '';
        box.innerHTML = rows.map(m => {
            const mine = m.senderId === me;
            let who = (isGroup && !mine) ? (() => { const nm = app.liveName(m.senderId, m.senderName); return nm ? '<span class="mwho">' + app.escapeHtml(nm) + '</span>' : ''; })() : '';
            let body;
            if (m.pending) {
                body = '<div class="mmedia"><img src="' + app.escapeHtml(m.imageUrl || '') + '" alt=""><span class="spin"><i class="fas fa-circle-notch fa-spin"></i></span></div>';
            } else if (m.imageUrl) {
                body = '<div class="mmedia" data-src="' + app.escapeHtml(m.imageUrl) + '" onclick="event.stopPropagation();app.openMediaViewer(this.getAttribute(\'data-src\'))"><img src="' + app.escapeHtml(m.imageUrl) + '" alt="" loading="lazy"></div>' + (m.text ? '<div class="mcap">' + app.escapeHtml(m.text) + '</div>' : '');
            } else if (m.videoUrl) {
                body = '<div class="mmedia"><video src="' + app.escapeHtml(m.videoUrl) + '" preload="metadata" playsinline controls onclick="event.stopPropagation()"></video></div>' + (m.text ? '<div class="mcap">' + app.escapeHtml(m.text) + '</div>' : '');
            } else if (m.fileUrl) {
                body = '<a class="mfile" href="' + app.escapeHtml(m.fileUrl) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()"><i class="fas fa-folder-open"></i><span><span class="fname">' + app.escapeHtml(m.fileName || 'ملف') + '</span><br><span class="fsize">' + app.humanSize(m.fileSize || 0) + '</span></span></a>';
            } else if (m.lat !== undefined && m.lng !== undefined) {
                body = '<a class="mloc" href="https://maps.google.com/?q=' + m.lat + ',' + m.lng + '" target="_blank" rel="noopener" onclick="event.stopPropagation()"><span class="pin"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 14.5 9 2.5 2.5 0 0 1 12 11.5z"/></svg></span><span>الموقع<br><span style="font-size:10px;opacity:.8">اضغط تفتح الخريطة</span></span></a>';
            } else if (m.contactTel) {
                body = '<a class="mcontact" href="tel:' + app.escapeHtml(m.contactTel) + '" onclick="event.stopPropagation()"><span class="pin"><i class="fas fa-address-card"></i></span><span><span class="cname">' + app.escapeHtml(m.contactName || m.contactTel) + '</span><br><span style="font-size:11px;opacity:.85" dir="ltr">' + app.escapeHtml(m.contactTel) + '</span></span></a>';
            } else if (m.contactUid) {
                body = '<a class="mcontact" onclick="event.stopPropagation();app.openPoet(\'' + m.contactUid + '\')"><img src="' + app.escapeHtml(m.contactImage || app._chatDImg) + '" alt=""><span><span class="cname">' + app.escapeHtml(m.contactName || 'شاعر') + '</span><br><span style="font-size:10px;opacity:.8">جهة اتصال</span></span></a>';
            } else if (m.audioUrl) {
                const dur = Number(m.audioDur || 0);
                body = '<div class="voice"><button class="vplay" onclick="app.playVoice(this)"><span class="tri"></span></button>' +
                    '<span class="vbar"><span class="vfill"></span></span>' +
                    '<span class="vdur">' + app.voiceDur(dur) + '</span>' +
                    '<audio preload="metadata" src="' + app.escapeHtml(m.audioUrl) + '"></audio></div>';
            } else {
                body = app.escapeHtml(m.text || '');
            }
            if (m.deletedForAll) { who = ''; body = '<span class="mdeleted">تم حذف هذه الرسالة</span>'; }
            // forwarded و forwardCount بيكتبهم التطبيق، والرسائل القديمة مش عندها الحقول دي
            if (m.forwarded && !m.deletedForAll) body = '<span class="mfwd"><i class="fas fa-share"></i> أُعيد توجيهها</span>' + body;
            // التفاعل بيتحط تحت الفقاعة من برّه، مش جواها (زي واتساب)
            let reactHtml = '';
            if (m.reactions && !m.deletedForAll) {
                const emo = {};
                Object.keys(m.reactions).forEach(k => { const e = m.reactions[k]; if (e) emo[e] = (emo[e] || 0) + 1; });
                const keys = Object.keys(emo);
                if (keys.length) reactHtml = '<span class="mreact-out">' + keys.slice(0, 4).map(e => '<span>' + e + (emo[e] > 1 ? '<b>' + emo[e] + '</b>' : '') + '</span>').join('') + '</span>';
            }
            if (m.pinnedBy && Object.keys(m.pinnedBy).length && !m.deletedForAll) body = '<span class="mpin" title="مثبتة"><i class="fas fa-thumbtack"></i></span>' + body;
            if (m.replyTo && !m.deletedForAll) {
                // الدوسة على الرد بتوديك للرسالة الأصلية، زي واتساب
                const rid = String(m.replyTo.id || '').replace(/[^A-Za-z0-9_\-]/g, '');
                const rimg = m.replyTo.image ? '<img class="mr-img" src="' + app.escapeHtml(m.replyTo.image) + '" alt="">' : '';
                body = '<span class="mreply"' + (rid ? ' data-reply-to="' + rid + '" onclick="event.stopPropagation();app.jumpToMessage(\'' + rid + '\')"' : '') + '>' + rimg + '<b>' + app.escapeHtml(m.replyTo.name || '') + '</b>' + app.escapeHtml(String(m.replyTo.text || (m.replyTo.image ? 'صورة' : '')).slice(0, 90)) + '</span>' + body;
            }
            const isMedia = !!(m.imageUrl || m.videoUrl || m.pending);
            let daySep = '';
            const d = new Date(app.msgAt(m) || 0);
            const dayKey = isNaN(d.getTime()) ? '' : d.toDateString();
            if (dayKey && dayKey !== lastDay) {
                lastDay = dayKey;
                const today = new Date(); const yest = new Date(Date.now() - 86400000);
                let label;
                if (dayKey === today.toDateString()) label = 'اليوم';
                else if (dayKey === yest.toDateString()) label = 'أمس';
                else label = d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' });
                daySep = '<div class="chat-day">' + app.escapeHtml(label) + '</div>';
            }
            return daySep + '<div class="msg-wrap ' + (mine ? 'me' : 'them') + (reactHtml ? ' has-react' : '') + '">' +
                '<div class="msg ' + (mine ? 'me' : 'them') + (m.deletedForAll ? ' deleted' : '') + (isMedia ? ' media' : '') + (m.pending ? ' pending' : '') + '" data-mid="' + m.id + '">' + who + body +
                '<span class="mt">' + (m.editedAt ? '<span class="medited" onclick="event.stopPropagation();app.showPrevText(\'' + m.id + '\')">تم التعديل</span>' : '') + '<span class="mtime">' + app.notifTime(app.msgAt(m)) + '</span>' + app.chatTickHtml(m) + '</span><i class="mtail"></i></div>' +
                reactHtml + '</div>';
        }).join('');
        if (scroller) { if (nearBottom) app.scrollChatBottom(); else scroller.scrollTop = keepTop; }
        app.paintChatPin(rows);
    },
    // شريط الرسالة المثبتة فوق الشات، زي واتساب
    paintChatPin(rows) {
        const box = document.getElementById('chatPin');
        if (!box) return;
        const me = app.currentUser && app.currentUser.uid;
        const pinned = (rows || []).filter(r => r.pinnedBy && r.pinnedBy[me] && !r.deletedForAll);
        if (!pinned.length) { box.classList.remove('show'); box.innerHTML = ''; return; }
        const m = pinned[pinned.length - 1];
        const txt = String(m.text || (m.imageUrl ? 'صورة' : m.fileUrl ? 'ملف' : m.audioUrl ? 'رسالة صوتية' : '')).slice(0, 80);
        box.innerHTML = '<i class="fas fa-thumbtack"></i><div class="cp-body"><span class="cp-t">رسالة مثبتة</span><span class="cp-x">' + app.escapeHtml(txt) + '</span></div><button onclick="app.toggleMsgPin(\'' + m.id + '\')" aria-label="إلغاء التثبيت">×</button>';
        box.classList.add('show');
    },
    humanSize(bytes) {
        const n = Number(bytes) || 0;
        if (n < 1024) return n + ' بايت';
        if (n < 1024 * 1024) return Math.round(n / 1024) + ' كيلو';
        return (Math.round(n / (1024 * 1024) * 10) / 10) + ' ميجا';
    },
    voiceDur(sec) {
        const n = Math.max(0, Math.round(Number(sec) || 0));
        return Math.floor(n / 60) + ':' + ('0' + (n % 60)).slice(-2);
    },
    // ===== الحضور: متصل الآن / آخر ظهور =====
    startGlobalPresence() {
        const me = app.currentUser && app.currentUser.uid;
        if (!me) return;
        app.stopGlobalPresence();
        const ref = db.ref('users/' + me + '/presence');
        app._presenceRef = ref;
        const arm = () => {
            ref.set({ online: true, at: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
            ref.onDisconnect().set({ online: false, at: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
        };
        arm();
        app._presenceConn = db.ref('.info/connected');
        app._presenceConn.on('value', s => { if (s.val() === true) arm(); });
        if (app._presenceBeat) clearInterval(app._presenceBeat);
        app._presenceBeat = setInterval(() => { if (document.visibilityState !== 'hidden') arm(); }, 60000);
        app.loadBlocks();
    },
    stopGlobalPresence() {
        try {
            if (app._presenceRef) { app._presenceRef.onDisconnect().cancel(); app._presenceRef.set({ online: false, at: firebase.database.ServerValue.TIMESTAMP }); }
        } catch (e) {}
        if (app._presenceConn) { try { app._presenceConn.off(); } catch (e) {} app._presenceConn = null; }
        if (app._presenceBeat) { clearInterval(app._presenceBeat); app._presenceBeat = null; }
        app._presenceRef = null;
    },
    watchOtherPresence(otherUid) {
        if (app._otherPresenceRef) { try { app._otherPresenceRef.off(); } catch (e) {} app._otherPresenceRef = null; }
        app._otherPresence = null;
        if (!otherUid) return;
        const ref = db.ref('users/' + otherUid + '/presence');
        app._otherPresenceRef = ref;
        ref.on('value', s => { app._otherPresence = s.val() || null; app.paintChatHeader(); });
    },
    loadBlocks() {
        const me = app.currentUser && app.currentUser.uid;
        if (!me) return;
        if (app._blocksRef) { try { app._blocksRef.off(); } catch (e) {} }
        app._blocksRef = db.ref('users/' + me + '/blocks');
        app._blocksRef.on('value', s => {
            app._myBlocks = s.val() || {};
            if (app._currentPage === 'chat') app.applyChatBlockedUI();
            app.renderChatList();
        });
    },
    async chatBlockState() {
        const me = app.currentUser && app.currentUser.uid;
        const other = app.chatOtherUids()[0];
        if (!me || !other) return null;
        if ((app._myBlocks || {})[other]) return 'me';
        if (app._theirBlocks === undefined) app._theirBlocks = {};
        if (app._theirBlocks[other]) return 'them';
        return null;
    },
    refreshTheirBlock(otherUid) {
        if (app._theirBlockRef) { try { app._theirBlockRef.off(); } catch (e) {} app._theirBlockRef = null; }
        app._theirBlocks = app._theirBlocks || {};
        if (!otherUid || !app.currentUser) return;
        const ref = db.ref('users/' + otherUid + '/blocks/' + app.currentUser.uid);
        app._theirBlockRef = ref;
        ref.on('value', snap => {
            app._theirBlocks[otherUid] = !!snap.exists();
            if (app._currentPage === 'chat') app.applyChatBlockedUI();
        });
    },
    applyChatBlockedUI() {
        const banner = document.getElementById('chatBlocked');
        const input = document.getElementById('chatInput');
        const act = document.getElementById('chatSend');
        const att = document.getElementById('chatAttach');
        if (!banner) return;
        const other = app.chatOtherUids()[0];
        const mine = !!(other && (app._myBlocks || {})[other]);
        const theirs = !!(other && (app._theirBlocks || {})[other]);
        if (mine || theirs) {
            banner.textContent = mine ? 'إنت حاظر المستخدم ده. الرسايل مش هتتبعت لحد ما تلغي الحظر.' : 'المستخدم ده حاظرك، مش هتقدر تبعتله رسايل.';
            banner.classList.add('show');
            if (input) { input.disabled = true; input.placeholder = 'مش متاح'; }
            if (act) act.disabled = true;
            if (att) att.disabled = true;
        } else {
            banner.classList.remove('show');
            if (input) { input.disabled = false; input.placeholder = 'مراسلة'; }
            if (act) act.disabled = false;
            if (att) att.disabled = false;
        }
    },
    // خيارات المحادثة زي واتساب، بشكل شيت من تحت وبألوان الموقع
    chatMenu(ev) {
        if (ev) ev.stopPropagation();
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!sheet || !ov) return;
        if (app._selMsg) { app.msgMenuForSelected(); return; }
        const isGroup = (app._chatMeta || {}).type === 'group';
        const muted = !!((app._chatIndex || {})[app._chatCid] || {}).muted;
        const other = app.chatOtherUids()[0];
        const blocked = !!(other && (app._myBlocks || {})[other]);
        const items = [
            { k: isGroup ? 'groupinfo' : 'contact', icon: 'fa-address-card', text: isGroup ? 'معلومات المجموعة' : 'عرض جهة الاتصال' },
            { k: 'search', icon: 'fa-magnifying-glass', text: 'بحث' },
            { k: 'media', icon: 'fa-image', text: 'وسائط وروابط ومستندات' },
            { k: 'mute', icon: muted ? 'fa-bell' : 'fa-bell-slash', text: muted ? 'تشغيل الإشعارات' : 'كتم الإشعارات' },
            { k: 'disappear', icon: 'fa-clock', text: 'الرسائل ذاتية الاختفاء' },
            { k: 'theme', icon: 'fa-droplet', text: 'سمة الدردشة' }
        ];
        if (!isGroup && other) items.push({ k: 'block', icon: blocked ? 'fa-circle-check' : 'fa-user-slash', text: blocked ? 'إلغاء الحظر' : 'حظر', danger: !blocked });
        items.push({ k: 'more', icon: 'fa-chevron-down', text: 'المزيد' });
        sheet.innerHTML = '<div class="ms-head">خيارات المحادثة</div>' + items.map(it => '<button onclick="app.chatMenuPick(\'' + it.k + '\')"><i class="fas ' + it.icon + '"></i> ' + it.text + '</button>').join('');
        app.msgSheetOpen();
        app.ovPush('chatmenu');
    },
    // بحث داخل المحادثة: بيفلتر الرسايل ويقول عدد النتايج
    openChatSearch() {
        const bar = document.getElementById('chatSearch');
        if (!bar) return;
        bar.classList.add('show');
        const inp = document.getElementById('chatSearchInput');
        if (inp) { inp.value = ''; inp.focus(); }
        app.runChatSearch('');
    },
    closeChatSearch() {
        const bar = document.getElementById('chatSearch');
        if (bar) bar.classList.remove('show');
        document.querySelectorAll('#chatInner .msg').forEach(m => { m.style.display = ''; m.classList.remove('hit'); });
        const c = document.getElementById('chatSearchCount');
        if (c) c.textContent = '';
    },
    runChatSearch(q) {
        const term = String(q || '').trim();
        const countEl = document.getElementById('chatSearchCount');
        let n = 0;
        document.querySelectorAll('#chatInner .msg').forEach(m => {
            const hit = term && (m.innerText || '').indexOf(term) !== -1;
            m.style.display = (!term || hit) ? '' : 'none';
            m.classList.toggle('hit', !!hit);
            if (hit) n++;
        });
        if (countEl) countEl.textContent = term ? (n ? n + ' نتيجة' : 'مفيش نتيجة') : '';
    },
    // وسائط وروابط ومستندات المحادثة
    showChatMedia() {
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!sheet || !ov) return;
        const rows = Object.keys(app._chatRows || {}).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})).filter(m => !m.deletedForAll);
        const imgs = rows.filter(m => m.imageUrl);
        const vids = rows.filter(m => m.videoUrl);
        const files = rows.filter(m => m.fileUrl);
        const links = [];
        rows.forEach(m => { const t = String(m.text || ''); const re = /(https?:\/\/[^\s]+)/g; let x; while ((x = re.exec(t))) links.push(x[1]); });
        let html = '<div class="ms-head">وسائط وروابط ومستندات</div>';
        html += '<div class="ms-media"><b>صور (' + imgs.length + ')</b><div class="mm-grid">' + (imgs.length ? imgs.slice(-9).map(m => '<img src="' + app.escapeHtml(m.imageUrl) + '" alt="">').join('') : '<span class="mm-none">مفيش صور</span>') + '</div></div>';
        html += '<div class="ms-media"><b>فيديو (' + vids.length + ')</b>' + (vids.length ? '<div class="mm-row">فيديو</div>' : '<span class="mm-none">مفيش فيديو</span>') + '</div>';
        html += '<div class="ms-media"><b>مستندات (' + files.length + ')</b>' + (files.length ? files.map(m => '<div class="mm-row">' + app.escapeHtml(String(m.fileName || 'ملف')) + '</div>').join('') : '<span class="mm-none">مفيش مستندات</span>') + '</div>';
        html += '<div class="ms-media"><b>روابط (' + links.length + ')</b>' + (links.length ? links.slice(-9).map(l => '<div class="mm-row mm-link">' + app.escapeHtml(l.slice(0, 60)) + '</div>').join('') : '<span class="mm-none">مفيش روابط</span>') + '</div>';
        sheet.innerHTML = html;
        app.msgSheetOpen();
        app.ovPush('chatmenu');
    },
    // سمة الدردشة: درجات من ألوان الموقع
    openChatTheme() {
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!sheet || !ov) return;
        const themes = [['#f7f4f0', 'فاتح'], ['#f3ead9', 'بيج'], ['#efe2cd', 'رملي'], ['#fdf6ee', 'دافئ'], ['#efe9f6', 'هادئ']];
        const cur = app.chatTheme();
        sheet.innerHTML = '<div class="ms-head">سمة الدردشة</div><div class="ms-themes">' + themes.map(t => '<button class="ms-theme' + (cur === t[0] ? ' on' : '') + '" style="background:' + t[0] + '" onclick="app.setChatTheme(\'' + t[0] + '\')"><span>' + t[1] + '</span></button>').join('') + '</div>';
        app.msgSheetOpen();
        app.ovPush('chatmenu');
    },
    chatTheme() {
        try { return localStorage.getItem('ash3ari_chat_theme_' + app._chatCid) || '#f7f4f0'; } catch (e) { return '#f7f4f0'; }
    },
    applyChatTheme() {
        const box = document.getElementById('chatMsgs');
        if (box) box.style.background = app.chatTheme();
    },
    setChatTheme(color) {
        try { localStorage.setItem('ash3ari_chat_theme_' + app._chatCid, color); } catch (e) {}
        app.applyChatTheme();
        app.closeMsgSheet();
    },
    // الرسائل ذاتية الاختفاء: بنختار مدة، والرسايل الأقدم منها بتختفي من العرض
    openChatDisappear() {
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!sheet || !ov) return;
        const cur = Number(app.chatDisappear());
        const opts = [[0, 'متوقف'], [86400, '٢٤ ساعة'], [604800, '٧ أيام'], [7776000, '٩٠ يوم']];
        sheet.innerHTML = '<div class="ms-head">الرسائل ذاتية الاختفاء</div>' + opts.map(o =>
            '<button class="' + (cur === o[0] ? 'on' : '') + '" onclick="app.setChatDisappear(' + o[0] + ')"><i class="fas ' + (cur === o[0] ? 'fa-circle-check' : 'fa-clock') + '"></i> ' + o[1] + '</button>').join('');
        app.msgSheetOpen();
        app.ovPush('chatmenu');
    },
    chatDisappear() {
        try { return Number(localStorage.getItem('ash3ari_chat_disappear_' + app._chatCid) || 0) || 0; } catch (e) { return 0; }
    },
    setChatDisappear(sec) {
        try { localStorage.setItem('ash3ari_chat_disappear_' + app._chatCid, String(Number(sec) || 0)); } catch (e) {}
        app.closeMsgSheet();
        app.renderChatMessages(Object.keys(app._chatRows || {}).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})));
        app.showCustomPopup('success', 'اتظبط', sec ? 'الرسايل الأقدم من ' + (sec === 86400 ? '٢٤ ساعة' : sec === 604800 ? '٧ أيام' : '٩٠ يوم') + ' مش هتظهر عندك.' : 'الرسائل ذاتية الاختفاء اتقفلت.');
    },
    // المزيد: حظر ومسح وحذف وخروج من المجموعة
    openChatMore() {
        const sheet = document.getElementById('msgSheet');
        const ov = document.getElementById('msgSheetOv');
        if (!sheet || !ov) return;
        const isGroup = (app._chatMeta || {}).type === 'group';
        const other = app.chatOtherUids()[0];
        const blocked = !!(other && (app._myBlocks || {})[other]);
        const items = [];
        if (!isGroup && other) items.push({ k: 'block', icon: blocked ? 'fa-circle-check' : 'fa-user-slash', text: blocked ? 'إلغاء الحظر' : 'حظر المستخدم', danger: !blocked });
        items.push({ k: 'clear', icon: 'fa-circle-xmark', text: 'مسح المحادثة من عندي' });
        if (isGroup) items.push({ k: 'leave', icon: 'fa-right-from-bracket', text: 'الخروج من المجموعة', danger: true });
        else items.push({ k: 'delete', icon: 'fa-trash-can', text: 'حذف المحادثة', danger: true });
        sheet.innerHTML = '<div class="ms-head">المزيد</div>' + items.map(it => '<button class="' + (it.danger ? 'danger' : '') + '" onclick="app.chatMenuPick(\'' + it.k + '\')"><i class="fas ' + it.icon + '"></i> ' + it.text + '</button>').join('');
        app.msgSheetOpen();
        app.ovPush('chatmenu');
    },
    async chatMenuPick(kind) {
        app.closeMsgSheet();
        const menu = document.getElementById('chatMenu');
        if (menu) menu.classList.remove('show');
        app.ovPop('chatmenu');
        const cid = app._chatCid, me = app.currentUser && app.currentUser.uid;
        if (!cid || !me) return;
        const other = app.chatOtherUids()[0];
        if (kind === 'contact') { if (other) app.openPoet(other); return; }
        if (kind === 'groupinfo') {
            const names = Object.values((app._chatMeta || {}).members || {}).filter(Boolean);
            app.showCustomPopup('success', 'أعضاء المجموعة', names.length ? names.join('، ') : 'مفيش أعضاء معروفين');
            return;
        }
        if (kind === 'search') { app.openChatSearch(); return; }
        if (kind === 'media') { app.showChatMedia(); return; }
        if (kind === 'theme') { app.openChatTheme(); return; }
        if (kind === 'more') { app.openChatMore(); return; }
        if (kind === 'disappear') { app.openChatDisappear(); return; }
        if (kind === 'mute') {
            const muted = !!((app._chatIndex || {})[cid] || {}).muted;
            await db.ref('userConversations/' + me + '/' + cid + '/muted').set(!muted).catch(() => {});
            app.showCustomPopup('success', muted ? 'الإشعارات رجعت' : 'المحادثة اتكتمت', muted ? 'هتوصلك إشعارات المحادثة دي تاني.' : 'مش هتشوف عدّاد ولا إشعار من المحادثة دي جوه التطبيق.');
            return;
        }
        if (kind === 'block') {
            if (!other) return;
            const blocked = !!(app._myBlocks || {})[other];
            if (blocked) { await db.ref('users/' + me + '/blocks/' + other).remove().catch(() => {}); }
            else { await db.ref('users/' + me + '/blocks/' + other).set({ at: Date.now(), name: (app._chatMeta || {}).title || '' }).catch(() => {}); }
            app.applyChatBlockedUI();
            app.showCustomPopup('success', blocked ? 'اتلغى الحظر' : 'اتحظر', blocked ? 'تقدر تكلمه تاني.' : 'مش هتقدر تبعتله رسايل لحد ما تلغي الحظر.');
            return;
        }
        if (kind === 'clear') {
            app._chatCleared = app._chatCleared || {};
            app._chatCleared[cid] = Date.now();
            try { localStorage.setItem('ash3ari_cleared_' + cid, String(app._chatCleared[cid])); } catch (e) {}
            app.renderChatMessages(Object.keys(app._chatRows || {}).sort().map(k => Object.assign({ id: k }, app._chatRows[k] || {})));
            await db.ref('userConversations/' + me + '/' + cid).update({ preview: '', previewAt: 0, senderId: '' }).catch(() => {});
            app.showCustomPopup('success', 'اتمسحت', 'المحادثة فضيت عندك إنت بس، ورسايل الطرف التاني زي ما هي عنده.');
            return;
        }
        if (kind === 'delete') {
            await db.ref('userConversations/' + me + '/' + cid).update({ hidden: true }).catch(() => {});
            app._chatCid = null;
            app.navigate('chats');
            app.showCustomPopup('success', 'اتشالت من القائمة', 'المحادثة اختفت من عندك. لو وصلك منها رسالة جديدة هترجع تظهر.');
            return;
        }
        if (kind === 'leave') {
            await db.ref('conversations/' + cid + '/members/' + me).remove().catch(() => {});
            await db.ref('userConversations/' + me + '/' + cid).remove().catch(() => {});
            app._chatCid = null;
            app.navigate('chats');
            app.showCustomPopup('success', 'خرجت من المجموعة', 'مش هتوصلك رسايلها تاني.');
            return;
        }
    },
    async onChatAction() {
        // اللي بيبعت رسالة عايز يشوفها، فنرجعه لآخر الشات
        app._chatStick = true;
        app._chatForceBottomUntil = Date.now() + 1500;
        const state = await app.chatBlockState();
        if (state) {
            app.showCustomPopup('error', state === 'me' ? 'إنت حاظره' : 'مش قادر تبعت', state === 'me' ? 'لغي الحظر من الثلاث نقاط فوق عشان تكلمه.' : 'المستخدم ده حاظرك، فمش هتقدر تبعتله رسايل.');
            return;
        }
        const input = document.getElementById('chatInput');
        const hasText = input && (input.value || '').trim().length > 0;
        if (hasText) { app.sendChatMessage(); return; }
        app.toggleVoice();
    },
    chatInputChanged() {
        const input = document.getElementById('chatInput');
        const act = document.getElementById('chatSend');
        if (input) { input.style.height = 'auto'; input.style.height = Math.min(110, input.scrollHeight) + 'px'; }
        const hasText = input && (input.value || '').trim().length > 0;
        const cam = document.getElementById('chatCameraBtn');
        if (cam) cam.style.display = hasText ? 'none' : 'flex';
        if (act) {
            act.innerHTML = hasText ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/></svg>' : '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V22h2v-3.08A7 7 0 0 0 19 12h-2z"/></svg>';
            act.style.background = '';
            act.title = hasText ? 'إرسال' : 'رسالة صوتية';
        }
        app.markTyping();    },
    // زرار الإيموجي في الشات: بيفتح اللوحة والكيبورد بيقفل، والزرار نفسه بيتحول لكيبورد.
    // الضغط عليه تاني وهو كيبورد بيقفل اللوحة ويرجّع الكيبورد.
    toggleEmoji() {
        const el = document.getElementById('emojiPanel');
        const open = !!(el && el.classList.contains('show') && app._emojiMode === 'insert');
        if (open) { app.closeEmojiPanel(true); return; }
        app.openEmojiPanel('insert');
    },
    EMOJI_BTN_ICON: '<svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm-3.5-9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm7 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 17.5c2.3 0 4.2-1.4 4.9-3.5H7.1c.7 2.1 2.6 3.5 4.9 3.5z"/></svg>',
    KEYBOARD_BTN_ICON: '<svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M20 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zM11 8h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zm-1 5H5v-2h2v2zm0-3H5v-2h2v2zm0-3H5V8h2v2zm9 6h-6v-2h6v2zm0-3h-2v-2h2v2zm0-3h-2V8h2v2zm3 6h-2v-2h2v2zm0-3h-2v-2h2v2zm0-3h-2V8h2v2z"/></svg>',
    setEmojiBtnMode(mode) {
        const btn = document.getElementById('chatEmojiBtn');
        if (!btn) return;
        btn.innerHTML = mode === 'keyboard' ? app.KEYBOARD_BTN_ICON : app.EMOJI_BTN_ICON;
        btn.title = mode === 'keyboard' ? 'الكيبورد' : 'إيموجي';
    },
    // ===== لوحة الإيموجي الكاملة (أقسام + الأخيرة) =====
    EMOJI_RECENT_KEY: 'ash3ari_emoji_recent',
    emojiRecent() {
        try { return JSON.parse(localStorage.getItem(app.EMOJI_RECENT_KEY) || '[]').filter(Boolean).slice(0, 24); } catch (e) { return []; }
    },
    pushEmojiRecent(e) {
        try {
            const list = app.emojiRecent().filter(x => x !== e);
            list.unshift(e);
            localStorage.setItem(app.EMOJI_RECENT_KEY, JSON.stringify(list.slice(0, 24)));
        } catch (err) {}
    },
    loadEmojiData() {
        if (window.EMOJI_DATA) return Promise.resolve(window.EMOJI_DATA);
        if (app._emojiDataP) return app._emojiDataP;
        app._emojiDataP = new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = 'emoji-data.js?v=20261216a18';
            s.onload = () => resolve(window.EMOJI_DATA || null);
            s.onerror = () => { app._emojiDataP = null; resolve(null); };
            document.head.appendChild(s);
        });
        return app._emojiDataP;
    },
    emojiPanelEl() {
        let el = document.getElementById('emojiPanel');
        if (!el) { el = document.createElement('div'); el.id = 'emojiPanel'; el.className = 'emoji-panel'; document.body.appendChild(el); }
        return el;
    },
    async openEmojiPanel(mode, msgId) {
        app._emojiMode = mode || 'insert';
        app._emojiMsg = msgId || null;
        if (app._emojiMode === 'insert') {
            // اللوحة والكيبورد مش بيتفتحوا مع بعض: نقفل الكيبورد الأول
            const inp = document.getElementById('chatInput');
            if (inp && document.activeElement === inp) inp.blur();
            app.setEmojiBtnMode('keyboard');
        }
        const el = app.emojiPanelEl();
        el.innerHTML = '<div class="ep-load">بجهّز الإيموجي...</div>';
        el.classList.add('show');
        const data = await app.loadEmojiData();
        if (!el.classList.contains('show')) return;
        if (!data) { el.innerHTML = '<div class="ep-load">مش قادر أحمّل الإيموجي. جرّب تاني.</div>'; return; }
        // أول ما تفتح، اللوحة بتبدأ من «الأخيرة» لو فيه إيموجي مستخدم قبل كده، وإلا من الوجوه.
        // (القسم اللي هو واقف عليه جوّه اللوحة مبيتغيرش لما يختار إيموجي، لكن إعادة الفتح بتبدأ من الأخيرة)
        const startTab = app.emojiRecent().length ? 'recent' : 'smileys';
        app.renderEmojiPanel(startTab);
        setTimeout(() => {
            if (app._emojiOutside) document.removeEventListener('pointerdown', app._emojiOutside, true);
            app._emojiOutside = (ev) => {
                const p = document.getElementById('emojiPanel');
                if (!p || !p.classList.contains('show')) return;
                const t = ev.target;
                if (p.contains(t)) return;
                if (t && t.closest && (t.closest('#chatEmojiBtn') || t.closest('.msg-react-bar'))) return;
                app.closeEmojiPanel();
            };
            document.addEventListener('pointerdown', app._emojiOutside, true);
        }, 250);
    },
    closeEmojiPanel(focusInput) {
        const el = document.getElementById('emojiPanel');
        if (el) el.classList.remove('show');
        app.setEmojiBtnMode('emoji');
        if (focusInput) {
            const inp = document.getElementById('chatInput');
            if (inp) { try { inp.focus(); } catch (e) {} }
        }
        if (app._emojiOutside) { document.removeEventListener('pointerdown', app._emojiOutside, true); app._emojiOutside = null; }
        const wasReact = app._emojiMode === 'react';
        app._emojiMode = null;
        app._emojiMsg = null;
        // لو كنا بنختار تفاعل، شريط التفاعل يرجع زي ما كان
        if (wasReact && app._selMsg && app._currentPage === 'chat') app.showReactBar();
    },
    renderEmojiPanel(tab) {
        const data = window.EMOJI_DATA;
        if (!data) return;
        app._emojiTab = tab || 'recent';
        const el = app.emojiPanelEl();
        const reactMode = app._emojiMode === 'react';
        const tabs = [{ k: 'recent', n: 'الأخيرة' }].concat(data.groups.map(g => ({ k: g.k, n: g.n })));
        let chars = [];
        if (app._emojiTab === 'recent') chars = app.emojiRecent();
        else { const g = data.groups.filter(x => x.k === app._emojiTab)[0]; chars = g ? g.s.split('|') : []; }
        // مكان الشريط الحالي بيتحفظ قبل إعادة الرسم، عشان ما يرجعش لأوله
        const prevTabs = el.querySelector('.ep-tabs');
        if (prevTabs) app._emojiTabsScroll = prevTabs.scrollLeft;
        const head = '<div class="ep-react-head"><span>' + (reactMode ? 'اختار تفاعل للرسالة' : 'إيموجي') + '</span><button class="ep-x" onclick="app.closeEmojiPanel()">×</button></div>';
        el.innerHTML = head +
            '<div class="ep-tabs">' + tabs.map(t => '<button class="ep-tab' + (t.k === app._emojiTab ? ' on' : '') + '" onclick="app.renderEmojiPanel(\'' + t.k + '\')">' + t.n + '</button>').join('') + '</div>' +
            '<div class="ep-grid">' + (chars.length ? chars.map(e => '<button class="ep-emo" data-e="' + e + '">' + e + '</button>').join('') : '<div class="ep-empty">لسه مستخدمتش إيموجي. اختار من الأقسام اللي فوق.</div>') + '</div>';
        el.querySelectorAll('.ep-emo').forEach(b => { b.onclick = () => app.pickEmoji(b.getAttribute('data-e')); });
        // الشريط يفضل على القسم المختار وظاهر في النص (بعد ما المتصفح يرسم الشريط الجديد)
        const placeTabs = (tries) => {
            const rowEl = el.querySelector('.ep-tabs');
            const on = el.querySelector('.ep-tab.on');
            if (!rowEl || !on) return;
            // لسه ما اترسمش: نجرب تاني بعد شوية
            if (rowEl.scrollWidth <= rowEl.clientWidth + 1) { if (tries > 0) setTimeout(() => placeTabs(tries - 1), 120); return; }
            const tr = rowEl.getBoundingClientRect();
            const ar = on.getBoundingClientRect();
            const delta = (ar.left + ar.width / 2) - (tr.left + tr.width / 2);
            if (Math.abs(delta) < 2) return;
            const maxScroll = -(rowEl.scrollWidth - rowEl.clientWidth);
            rowEl.scrollLeft = Math.max(maxScroll, Math.min(0, rowEl.scrollLeft + delta));
            app._emojiTabsScroll = rowEl.scrollLeft;
        };
        placeTabs(8);
    },
    pickEmoji(e) {
        if (!e) return;
        app.pushEmojiRecent(e);
        const mode = app._emojiMode, mid = app._emojiMsg;
        if (mode === 'react' && mid) {
            app.closeEmojiPanel();
            app.clearMsgSel();
            app.reactToMsg(mid, e);
            return;
        }
        app.insertEmoji(e);
        // القسم اللي هو واقف عليه مايتغيّرش لما يختار إيموجي.
        // بنعيد الرسم بس لو هو أصلاً في «الأخيرة»، عشان الإيموجي الجديد يبان في أولها
        if (app._emojiTab === 'recent') app.renderEmojiPanel('recent');
    },
    insertEmoji(e) {
        const input = document.getElementById('chatInput');
        if (!input) return;
        const start = input.selectionStart === null ? input.value.length : input.selectionStart;
        const end = input.selectionEnd === null ? input.value.length : input.selectionEnd;
        input.value = input.value.slice(0, start) + e + input.value.slice(end);
        const pos = start + e.length;
        try { input.setSelectionRange(pos, pos); } catch (err) {}
        app.chatInputChanged();
        // اللوحة مفتوحة؟ منفتحش الكيبورد فوقها — اللوحة تفضل زي واتساب
        const panel = document.getElementById('emojiPanel');
        if (!(panel && panel.classList.contains('show'))) input.focus();
    },
    toggleVoice() {
        if (app._rec && app._rec.state === 'recording') { app.stopVoice(true); return; }
        app.startVoice();
    },
    async startVoice() {
        if (!navigator.mediaDevices || !window.MediaRecorder) { app.showCustomPopup('error', 'مش مدعوم', 'جهازك أو المتصفح ده مبيسمحش بتسجيل الصوت من الموقع.'); return; }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
            const mime = types.find(t => window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
            const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
            app._recStream = stream;
            app._recChunks = [];
            app._recStart = Date.now();
            rec.ondataavailable = (e) => { if (e.data && e.data.size) app._recChunks.push(e.data); };
            rec.start();
            app._rec = rec;
            const bar = document.getElementById('chatRec');
            const mic = document.getElementById('chatSend');
            if (bar) bar.classList.add('show');
            if (mic) mic.classList.add('rec');
            if (app._recTimer) clearInterval(app._recTimer);
            app._recTimer = setInterval(() => {
                const el = document.getElementById('chatRecTime');
                if (el) el.textContent = app.voiceDur((Date.now() - app._recStart) / 1000);
            }, 500);
        } catch (e) {
            app.showCustomPopup('error', 'المايك مقفول', 'لازم تسمح للموقع يستخدم المايك من إعدادات المتصفح.');
        }
    },
    stopVoice(send) {
        const rec = app._rec;
        if (!rec) return;
        const secs = Math.max(1, Math.round((Date.now() - app._recStart) / 1000));
        const finish = async () => {
            if (app._recTimer) { clearInterval(app._recTimer); app._recTimer = null; }
            const bar = document.getElementById('chatRec');
            const mic = document.getElementById('chatSend');
            if (bar) bar.classList.remove('show');
            if (mic) mic.classList.remove('rec');
            if (app._recStream) { app._recStream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} }); app._recStream = null; }
            app._rec = null;
            if (!send) return;
            const blob = new Blob(app._recChunks || [], { type: (rec.mimeType || 'audio/webm') });
            app._recChunks = [];
            if (!blob.size) { app.showCustomPopup('error', 'مفيش تسجيل', 'جرّب تسجل تاني.'); return; }
            const up = await app.uploadAudio(blob);
            if (!up || !up.url) { app.showCustomPopup('error', 'الصوت مارفعش', 'جرّب تاني بعد لحظة.'); return; }
            app.sendChatMessage({ audioUrl: up.url, audioDur: secs });
        };
        try { rec.onstop = finish; rec.stop(); } catch (e) { finish(); }
    },
    playVoice(btn) {
        const wrap = btn.closest('.voice');
        if (!wrap) return;
        const audio = wrap.querySelector('audio');
        const fill = wrap.querySelector('.vfill');
        if (!audio) return;
        if (!audio.paused) { audio.pause(); btn.innerHTML = '<span class="tri"></span>'; return; }
        document.querySelectorAll('.voice audio').forEach(a => { if (a !== audio) { a.pause(); const b = a.closest('.voice'); const bb = b && b.querySelector('.vplay'); if (bb) bb.innerHTML = '<span class="tri"></span>'; } });
        audio.play().then(() => { btn.innerHTML = '<span class="pause"></span>'; }).catch(() => {});
        audio.onended = () => { btn.innerHTML = '<span class="tri"></span>'; if (fill) fill.style.width = '0'; };
        audio.ontimeupdate = () => { if (fill && audio.duration) fill.style.width = Math.min(100, (audio.currentTime / audio.duration) * 100) + '%'; };
    },
    async sendChatMessage(extra) {
        const input = document.getElementById('chatInput');
        const cid = app._chatCid;
        const me = app.currentUser;
        if (!cid || !me) return;
        const text = input ? (input.value || '').trim() : '';
        if (!extra && !text) return;
        const clean = extra ? '' : text.slice(0, 4000);
        const now = Date.now();
        let preview = clean.slice(0, 60);
        if (extra && extra.audioUrl) preview = '🎤 رسالة صوتية';
        else if (extra && extra.imageUrl) preview = '📷 صورة';
        else if (extra && extra.videoUrl) preview = '🎬 فيديو';
        else if (extra && extra.fileUrl) preview = '📎 ' + (extra.fileName || 'ملف');
        else if (extra && extra.lat !== undefined) preview = '📍 الموقع';
        else if (extra && extra.contactTel) preview = '👤 ' + (extra.contactName || extra.contactTel);
        else if (extra && extra.contactUid) preview = '👤 ' + (extra.contactName || 'جهة اتصال');
        if (input) input.value = '';
        app.chatInputChanged();
        // وقت الرسالة من ساعة السيرفر: ساعة أي جهاز ممكن تكون غلط، والترتيب
        // وعلامات ✓✓ والرسائل ذاتية الاختفاء كلهم معتمدين على الوقت ده
        const msg = { senderId: me.uid, senderName: me.username || '', text: clean, createdAt: app.srvNow() };
        if (app._chatReply) msg.replyTo = { id: app._chatReply.id, name: app._chatReply.name, text: app._chatReply.text, image: app._chatReply.image || '' };
        if (extra) Object.assign(msg, extra);
        try {
            await db.ref('messages/' + cid).push(msg);
        } catch (e) {
            if (input) input.value = text;
            app.showCustomPopup('error', 'الرسالة ماوصلتش', 'حاول تاني بعد لحظة.');
            return;
        }
        app.clearChatReply();
        await app.deliverChatBookkeeping(cid, preview, now);
    },
    // تحديث آخر رسالة والمعاينة والإشعار، مشترك بين الإرسال وإعادة التوجيه
    async deliverChatBookkeeping(cid, preview, now) {
        const me = app.currentUser;
        if (!cid || !me) return;
        let members = [];
        try { members = Object.keys(await app.chatMembers(cid)); } catch (e) { members = []; }
        // نفس السبب: وقت المعاينة وآخر رسالة من السيرفر، وساعة الجهاز بتتستخدم
        // بس في توليد معرّف الإشعار لأنه نص مش وقت
        const srvNow = app.srvNow();
        const localNow = Date.now();
        const upd = {};
        upd['conversations/' + cid + '/meta/updatedAt'] = srvNow;
        upd['conversations/' + cid + '/meta/lastMessage'] = { text: preview, senderId: me.uid, senderName: me.username || '', at: srvNow };
        const others = [];
        members.forEach(m => {
            upd['userConversations/' + m + '/' + cid + '/preview'] = preview;
            upd['userConversations/' + m + '/' + cid + '/previewAt'] = srvNow;
            upd['userConversations/' + m + '/' + cid + '/senderId'] = me.uid;
            upd['userConversations/' + m + '/' + cid + '/senderName'] = me.username || '';
            upd['userConversations/' + m + '/' + cid + '/previewMsgAt'] = srvNow;
            // الرسائل مالهاش إشعار في تاب الإشعارات: ليها تابها وعدّادها لوحدها
            if (m === me.uid) return;
            const nid = localNow + '-' + m.slice(-4);
            others.push({ uid: m, nid: nid });
        });
        try { await db.ref().update(upd); } catch (e) {}
        others.forEach(o => app.pushNotify(o.uid, { notificationId: o.nid, body: (me.username || '') + ': ' + preview }));
    },
    // ===== إعادة توجيه رسالة، زي واتساب =====
    // ===== إعادة التوجيه زي واتساب: اختيار مستلمين (لحد 5) ثم تأكيد ثم إرسال =====
    fwdRecipients() {
        const me = (app.currentUser || {}).uid;
        const idx = app._chatIndex || {};
        const rows = Object.keys(idx).map(cid => Object.assign({ cid: cid }, idx[cid] || {})).filter(c => !c.hidden);
        rows.sort((a, b) => (Number(b.previewAt) || 0) - (Number(a.previewAt) || 0));
        const out = [];
        const seen = {};
        rows.forEach(c => {
            if (c.type === 'group') {
                const key = 'g:' + c.cid;
                if (seen[key]) return; seen[key] = 1;
                out.push({ key: key, name: c.title || 'مجموعة', image: '', group: true });
                return;
            }
            const other = Object.keys(c.members || {}).find(u => u !== me) || '';
            if (!other) return;
            const key = 'u:' + other;
            if (seen[key]) return; seen[key] = 1;
            out.push({ key: key, name: app.liveName(other, c.title) || 'شاعر', image: app.liveImage(other, c.image) || '', group: false });
        });
        return out;
    },
    async openForward(id, reuseHistory) {
        const m = (app._chatRows || {})[id];
        if (!m || m.deletedForAll) return;
        app._fwdMsgId = id;
        app._fwdPicked = {};
        if (!app._chatIndex || !Object.keys(app._chatIndex).length) {
            try { const ci = await db.ref('userConversations/' + app.currentUser.uid).once('value'); app._chatIndex = ci.val() || {}; } catch (e) {}
        }
        const search = document.getElementById('fwdSearch'); if (search) search.value = '';
        const cap = document.getElementById('fwdCaption'); if (cap) cap.value = '';
        app.fwdShowStep('pick');
        const box = document.getElementById('fwdModal');
        if (box) box.classList.add('active');
        app.hideReactBar();
        app.ovPush('fwd', reuseHistory);
        app.renderFwdList();
    },
    fwdShowStep(step) {
        app._fwdStep = step;
        const pick = document.getElementById('fwdPick'), conf = document.getElementById('fwdConfirm');
        const title = document.getElementById('fwdTitle');
        if (pick) pick.style.display = step === 'pick' ? '' : 'none';
        if (conf) conf.style.display = step === 'confirm' ? '' : 'none';
        if (title) title.textContent = step === 'confirm' ? 'تأكيد الإعادة' : 'إعادة التوجيه إلى';
        if (step === 'confirm') app.renderFwdConfirm();
    },
    fwdNext() {
        if (!Object.keys(app._fwdPicked || {}).length) return;
        app.fwdShowStep('confirm');
    },
    // الرجوع: من التأكيد لاختيار المستلمين، ومن الاختيار يقفل الطبقة — ومفيش إرسال
    fwdBack() {
        if (app._fwdStep === 'confirm') { app.fwdShowStep('pick'); return; }
        app.closeForward();
    },
    closeForward() {
        app._fwdMsgId = null;
        app._fwdPicked = {};
        app._fwdStep = 'pick';
        const box = document.getElementById('fwdModal');
        if (box) box.classList.remove('active');
        app.ovPop('fwd');
    },
    renderFwdList() {
        const list = document.getElementById('fwdList');
        if (!list) return;
        const q = String((document.getElementById('fwdSearch') || {}).value || '').trim().toLowerCase();
        const all = app.fwdRecipients();
        const rows = all.filter(r => !q || r.name.toLowerCase().indexOf(q) !== -1);
        if (!rows.length) {
            list.innerHTML = '<div class="tag-empty">' + (all.length ? 'مفيش اسم بالشكل ده.' : 'لسه مفيش محادثات. ابدأ محادثة الأول وبعدين ابعت.') + '</div>';
            app.fwdUpdateFoot();
            return;
        }
        list.innerHTML = rows.map(r => {
            const on = !!app._fwdPicked[r.key];
            return '<button type="button" class="fwd-row' + (on ? ' on' : '') + '" onclick="app.fwdToggle(\'' + r.key + '\')">' +
                '<img src="' + app.escapeHtml(r.image || app._chatDImg) + '" alt="">' +
                '<span>' + app.escapeHtml(r.name) + '</span>' +
                '<i class="' + (on ? 'fas fa-circle-check' : 'far fa-circle') + ' fwd-tick"></i>' +
            '</button>';
        }).join('');
        app.fwdUpdateFoot();
    },
    fwdToggle(key) {
        app._fwdPicked = app._fwdPicked || {};
        if (app._fwdPicked[key]) delete app._fwdPicked[key];
        else {
            if (Object.keys(app._fwdPicked).length >= 5) { app.toast('أقصى عدد 5 في المرة'); return; }
            app._fwdPicked[key] = true;
        }
        app.renderFwdList();
    },
    fwdUpdateFoot() {
        const n = Object.keys(app._fwdPicked || {}).length;
        const btn = document.getElementById('fwdNextBtn');
        const c = document.getElementById('fwdCount');
        if (btn) { btn.disabled = !n; btn.classList.toggle('on', !!n); }
        if (c) c.textContent = n ? ('تم اختيار ' + n) : 'اختر مستلماً واحداً أو أكثر';
    },
    renderFwdConfirm() {
        const m = (app._chatRows || {})[app._fwdMsgId] || {};
        const all = app.fwdRecipients();
        const names = Object.keys(app._fwdPicked || {}).map(k => { const r = all.find(x => x.key === k); return r ? r.name : ''; }).filter(Boolean);
        const t = document.getElementById('fwdTargets');
        if (t) t.textContent = names.length > 2 ? (names.slice(0, 2).join('، ') + ' +' + (names.length - 2)) : names.join('، ');
        const box = document.getElementById('fwdPreview');
        if (!box) return;
        let inner = '<div class="fwd-bubble">';
        inner += '<span class="mfwd"><i class="fas fa-share"></i> أُعيد توجيهها</span>';
        if (m.imageUrl) inner += '<img class="fwd-img" src="' + app.escapeHtml(m.imageUrl) + '" alt="">';
        else if (m.videoUrl) inner += '<video class="fwd-img" src="' + app.escapeHtml(m.videoUrl) + '" muted playsinline></video>';
        if (m.audioUrl) inner += '<div class="fwd-audio"><i class="fas fa-microphone"></i> رسالة صوتية</div>';
        if (m.text) inner += '<div class="fwd-text">' + app.escapeHtml(m.text) + '</div>';
        inner += '</div>';
        box.innerHTML = inner;
    },
    async fwdSend() {
        const me = app.currentUser, mid = app._fwdMsgId, m = (app._chatRows || {})[mid];
        const keys = Object.keys(app._fwdPicked || {});
        if (!me || !m || !keys.length) return;
        const cap = String((document.getElementById('fwdCaption') || {}).value || '').trim();
        // نقفل الطبقة على طول زي واتساب، وبعدها نبعت
        app.closeForward();
        let done = 0;
        for (const key of keys) {
            const isGroup = key.slice(0, 2) === 'g:';
            const target = key.slice(2);
            let cid = null;
            try { cid = isGroup ? target : await app.ensureDirectConversation(target); } catch (e) { cid = null; }
            if (!cid) continue;
            const now = Date.now();
            const msg = { senderId: me.uid, senderName: me.username || '', text: String(m.text || ''), createdAt: app.srvNow(), forwarded: true };
            ['imageUrl', 'videoUrl', 'fileUrl', 'fileName', 'fileSize', 'audioUrl', 'audioDur', 'lat', 'lng', 'contactTel', 'contactUid', 'contactName', 'contactImage'].forEach(k => {
                if (m[k] !== undefined && m[k] !== null && m[k] !== '') msg[k] = m[k];
            });
            if (cap) msg.text = cap + (msg.text ? '\n' + msg.text : '');
            let preview = String(msg.text || '').slice(0, 60);
            if (msg.audioUrl) preview = '🎤 رسالة صوتية';
            else if (msg.imageUrl) preview = '📷 صورة';
            else if (msg.fileUrl) preview = '📎 ' + (msg.fileName || 'ملف');
            else if (msg.lat !== undefined) preview = '📍 الموقع';
            if (!preview) preview = 'رسالة محوّلة';
            try { await db.ref('messages/' + cid).push(msg); done++; } catch (e) { continue; }
            try { app.deliverChatBookkeeping(cid, preview, now); } catch (e) {}
        }
        if (done) app.toast('تمت إعادة التوجيه');
        else app.showCustomPopup('error', 'المحوّلة ماوصلتش', 'حاول تاني بعد لحظة.');
    },
    // شريط صغير بيظهر تحت زي واتساب
    toast(text) {
        let el = document.getElementById('appToast');
        if (!el) { el = document.createElement('div'); el.id = 'appToast'; document.body.appendChild(el); }
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(app._toastT);
        app._toastT = setTimeout(() => el.classList.remove('show'), 1900);
    },
    // لما حاجة المستخدم دوسها تفشل: نقول له السبب، مش نسكت
    failAction(title, e, hint) {
        const code = String((e && (e.code || e.message)) || '');
        const denied = /PERMISSION_DENIED|permission|unauthorized/i.test(code);
        let msg = denied ? 'الصلاحيات رفضت العملية فماحصلتش.' : 'العملية ماحصلتش. جرّب تاني بعد لحظة.';
        if (hint) msg += ' ' + hint;
        if (code) msg += ' (' + code.replace(/^Error: /, '').slice(0, 60) + ')';
        app.showCustomPopup('error', title, msg);
    },
    messagePoet() {
        if (app._poetUid) app.openDirectChat(app._poetUid);
    },
    async openDirectChat(otherUid) {
        const me = app.currentUser;
        if (!otherUid || !me || otherUid === me.uid) return;
        const friends = app._friends || {};
        if (!friends[otherUid]) {
            app.showCustomPopup('info', 'محتاجين نتعرف الأول', 'المراسلة بتفتح بعد ما تبقوا أصدقاء. ابعتله طلب صداقة، وأول ما يقبل تقدر تكلمه من هنا.');
            return;
        }
        const f = friends[otherUid] || {};
        const cid = await app.ensureDirectConversation(otherUid);
        app.openChat(cid);
    },
    async ensureDirectConversation(otherUid) {
        const me = app.currentUser;
        if (!me || !otherUid) return '';
        const f = (app._friends || {})[otherUid] || {};
        const cid = app.chatCidFor(me.uid, otherUid);
        if (!(app._chatIndex || {})[cid]) {
            // مفيش قراءة قبل الإنشاء: قاعدة القراءة بترفض أي محادثة إنت مش عضو فيها، والمحادثة الجديدة مش موجودة أصلاً.
            // بنحاول ننشئها، ولو كانت موجودة أصلاً (الطرف التاني بدأ) قاعدة الكتابة بترفض وده عادي.
            const now = Date.now();
            const members = {}; members[me.uid] = true; members[otherUid] = true;
            try { await db.ref('conversations/' + cid).set({ type: 'direct', members: members, meta: { createdAt: now, updatedAt: now } }); } catch (e) {}
            try {
                const names = {}; names[me.uid] = me.username || ''; names[otherUid] = f.name || '';
                const upd = {};
                upd['userConversations/' + me.uid + '/' + cid] = { type: 'direct', title: f.name || '', image: f.image || '', members: names, previewAt: 0 };
                upd['userConversations/' + otherUid + '/' + cid] = { type: 'direct', title: me.username || '', image: me.profileImage || '', members: names, previewAt: 0 };
                await db.ref().update(upd);
            } catch (e) {}
        }
        return cid;
    },
    openNewGroup() {
        if (!app.currentUser) return;
        const list = Object.keys(app._friends || {}).map(uid => Object.assign({ uid: uid }, app._friends[uid] || {}));
        const wrap = document.getElementById('groupFriends');
        const nameInput = document.getElementById('groupName');
        if (nameInput) nameInput.value = '';
        if (wrap) {
            wrap.innerHTML = list.length ? list.map(f =>
                '<label class="grp-pick"><input type="checkbox" value="' + f.uid + '" data-name="' + app.escapeHtml(f.name || '') + '">' +
                '<img src="' + app.escapeHtml(f.image || app._chatDImg) + '" alt="" onerror="this.src=\'' + app._chatDImg + '\'">' +
                '<span>' + app.escapeHtml(f.name || '') + '</span></label>').join('')
                : '<p class="friends-hint">محتاج تضيف أصدقاء الأول من صفحة الأصدقاء.</p>';
        }
        app.navigate('newgroup');
    },
    async createGroup() {
        const me = app.currentUser;
        if (!me) return;
        const name = ((document.getElementById('groupName') || {}).value || '').trim();
        if (name.length < 2) { app.showCustomPopup('error', 'اسم المجموعة', 'اكتب اسم للمجموعة الأول.'); return; }
        const boxes = Array.prototype.slice.call(document.querySelectorAll('#groupFriends input[type=checkbox]:checked'));
        if (!boxes.length) { app.showCustomPopup('error', 'مفيش أعضاء', 'اختار صديق واحد على الأقل.'); return; }
        const members = {}; const names = {};
        members[me.uid] = true; names[me.uid] = me.username || '';
        boxes.forEach(b => { members[b.value] = true; names[b.value] = b.getAttribute('data-name') || ''; });
        const ref = db.ref('conversations').push();
        const cid = ref.key;
        const now = Date.now();
        try {
            await ref.set({ type: 'group', members: members, meta: { title: name, createdBy: me.uid, createdAt: now, updatedAt: now } });
            const upd = {};
            Object.keys(members).forEach(uid => {
                upd['userConversations/' + uid + '/' + cid] = { type: 'group', title: name, image: '', members: names, previewAt: 0 };
            });
            await db.ref().update(upd);
        } catch (e) {
            app.showCustomPopup('error', 'المجموعة مفتحتش', 'حاول تاني بعد لحظة.');
            return;
        }
        app._chatIndex = app._chatIndex || {};
        app._chatIndex[cid] = { type: 'group', title: name, members: names, previewAt: 0 };
        app.openChat(cid);
    },

    // ===== أوفرلايات بترجع بزرار الرجوع في الموبايل =====
    // reuse = الطبقة اللي قبلها اتقفلت من غير history.back، فالطبقة دي بتاخد نفس سجل التاريخ
    ovPush(id, reuse) {
        app._ovStack = app._ovStack || [];
        if (app._ovStack.indexOf(id) !== -1) return;
        app._ovStack.push(id);
        app._ovNoHist = app._ovNoHist || {};
        // الطبقة اللي بتاخد سجل الطبقة اللي قبلها مالهاش سجل خاص بيها
        if (reuse) { app._ovNoHist[id] = true; return; }
        delete app._ovNoHist[id];
        try { history.pushState({ ov: id }, ''); } catch (e) {}
    },
    ovPop(id) {
        const st = app._ovStack || [];
        const i = st.lastIndexOf(id);
        if (i === -1) return;
        st.splice(i, 1);
        // طبقة من غير سجل تاريخ خاص: مينفعش نعمل history.back، وإلا بنرجع خطوة مش بتاعتها
        // وده اللي كان بيطلّع من الصفحة أو يخرج من الموقع بدل ما يقفل الطبقة
        delete (app._ovNoHist || {})[id];
        if (app._ovFromHistory) return;
        app._ovSkip = true;
        app._ovSkipAt = Date.now();
        try { history.back(); } catch (e) { app._ovSkip = false; }
    },
    closeOverlayById(id) {
        if (id === 'media') return app.closeMediaViewer();
        if (id === 'composer') return app.closeAddPostModal();
        if (id === 'fwd') return app.fwdBack();
        if (id === 'type') { const b = document.getElementById('typeSelect'); if (b) b.classList.remove('open'); return; }
        if (id === 'msgmenu' || id === 'chatmenu') {
            const ov = document.getElementById('msgSheetOv');
            if (ov) ov.classList.remove('show');
            app._msgSheetId = null;
            const m = document.getElementById(id === 'msgmenu' ? 'msgMenu' : 'chatMenu');
            if (m) m.classList.remove('show');
            return;
        }
        if (id === 'poemmenu') { const m = document.getElementById('poemMenu'); if (m) m.classList.remove('show'); return; }
        if (id === 'attach') { const m = document.getElementById('attachSheet'); if (m) m.classList.remove('show'); return; }
        if (id === 'addsheet') return app.closeAddSheet();
        if (id === 'statusadd') return app.closeStatusAdd();
        if (id === 'statusv') return app.closeStatusViewer();
        if (id === 'stvlist') return app.closeStatusViewers();
        if (id === 'statuspriv') return app.closeStatusPrivacy();
    },
    // ============ نظام الإشعارات ============
    listenToUnreadNotificationsCount() {
        if(!app.currentUser) return;
        db.ref(`notifications/${app.currentUser.uid}`).on('value', (snap) => {
            let count = 0, latest = null;
            if(snap.exists()) {
                snap.forEach(c => {
                    const v = c.val() || {};
                    // العدّاد بيعدّ نفس اللي اللستة بتعرضه بالظبط
                    if (!app.notifIsVisible(v)) return;
                    if(v.read === false) { count++; if(!latest || String(v.createdAt) > String(latest.createdAt)) latest = v; }
                });
            }
            const badge = document.getElementById('notifBadge');
            badge.textContent = count; badge.classList.toggle('show', count > 0);
            const previous = app._unreadCount;
            app._unreadCount = count;
            if(previous !== undefined && count > previous && latest) app.showNotifToast(latest);
        });
    },
    notifIconClass(type) {
        const t = String(type || '');
        if (t === 'message') return 'fas fa-comment';
        if (t === 'post_mention') return 'fas fa-tag';
        if (t === 'comment' || t === 'mention' || t === 'reply') return 'far fa-comment';
        if (t === 'comment_like') return 'fas fa-heart';
        if (t === 'msg_reaction') return 'fas fa-heart';
        if (t === 'friend_request' || t === 'friend_accept' || t === 'follow') return 'fas fa-user-plus';
        if (t === 'approved' || t === 'rejected') return 'fas fa-certificate';
        return 'fas fa-heart';
    },
    // إشعارات الرسايل مالهاش مكان هنا: ليها تابها وعدّادها
    notifIsVisible(v) {
        if (!v || !v.type) return false;
        return v.type !== 'message' && v.type !== 'msg_reaction';
    },
    notifTime(value) {
        const d = new Date(value);
        if(!value || isNaN(d.getTime())) return '';
        return d.toLocaleDateString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    },
    showNotifToast(n) {
        const el = document.getElementById('notifToast');
        if(!el || !n) return;
        const inbox = document.getElementById('page-notifications');
        if(inbox && inbox.classList.contains('active')) return;
        const lines = { msg_reaction: 'تفاعل مع رسالتك', post_mention: 'أشار إليك في قصيدة', message: 'بعتلك رسالة', comment_like: 'تفاعل مع تعليقك', friend_request: 'طلب صداقة جديد', friend_accept: 'قبل طلب صداقتك', follow: 'بدأ يتابعك', comment: 'رد جديد على قصيدتك', reply: 'رد على تعليقك', mention: 'أشار إليك في تعليق', approved: 'تم توثيق حسابك', rejected: 'تم رفض طلب التوثيق' };
        el.innerHTML = '<i class="fas fa-bell"></i><div><strong>' + (n.fromUser || 'الإدارة') + '</strong><span>' + (lines[n.type] || 'تفاعل جديد على قصيدتك') + (n.type === 'msg_reaction' ? ' ' + (n.emoji || '') + (n.msgText ? ' — «' + n.msgText + '»' : '') : '') + (n.postTitle ? ' — «' + n.postTitle + '»' : '') + '</span></div>';
        el.classList.add('show');
        clearTimeout(app._notifToastTimer);
        app._notifToastTimer = setTimeout(() => el.classList.remove('show'), 4500);
        el.onclick = () => { el.classList.remove('show'); app.navigate('notifications'); };
    },
    listenToAdminAlerts() {
        if(!app.currentUser) return;
        db.ref('adminNotifications').on('value', (snap) => {
            let count = 0;
            if(snap.exists()) snap.forEach(c => { if((c.val() || {}).read === false) count++; });
            const link = document.getElementById('adminMenuLink');
            if(link) link.classList.toggle('has-alert', count > 0);
        });
    },
    async markAdminAlertsRead() {
        try {
            const snap = await db.ref('adminNotifications').once('value');
            if(!snap.exists()) return;
            const updates = {};
            snap.forEach(c => { if((c.val() || {}).read === false) updates['adminNotifications/' + c.key + '/read'] = true; });
            if(Object.keys(updates).length) await db.ref().update(updates);
        } catch(e) {}
    },
    async notifyComment(postId, post, text, opts) {
        const me = app.currentUser;
        if(!me) return;
        opts = opts || {};
        const targets = new Map();
        if (post.userId && post.userId !== me.uid) targets.set(post.userId, opts.parentId ? 'reply' : 'comment');
        if (opts.replyToUid && opts.replyToUid !== me.uid && !targets.has(opts.replyToUid)) targets.set(opts.replyToUid, 'reply');
        (opts.mentions || []).forEach(uid => { if (uid && uid !== me.uid && !targets.has(uid)) targets.set(uid, 'mention'); });
        if(!targets.size) return;
        const when = new Date().toISOString();
        const stamp = Date.now();
        const updates = {};
        let i = 0;
        targets.forEach((type, uid) => {
            const nid = stamp + '-' + i + '-' + uid.slice(-4); i++;
            const rec = {
                type: type,
                fromUser: me.username,
                postId: postId,
                postTitle: post.title || '',
                text: String(text).slice(0, 90),
                read: false,
                createdAt: when
            };
            if (opts.commentId) rec.commentId = opts.commentId;
            if (opts.parentId) rec.parentId = opts.parentId;
            updates['notifications/' + uid + '/' + nid] = rec;
        });
        try { await db.ref().update(updates); } catch(e) {}
        Object.keys(updates).forEach(path => {
            const parts = path.split('/');
            const uid = parts[1], rec = updates[path];
            const body = rec.type === 'reply'
                ? rec.fromUser + ' رد على تعليقك' + (rec.postTitle ? ' — «' + rec.postTitle + '»' : '')
                : (rec.type === 'mention'
                    ? rec.fromUser + ' أشار إليك في تعليق' + (rec.postTitle ? ' — «' + rec.postTitle + '»' : '')
                    : rec.fromUser + ' علّق على قصيدتك' + (rec.postTitle ? ' — «' + rec.postTitle + '»' : ''));
            app.pushNotify(uid, { notificationId: parts[2], body: body });
        });
    },
    // حد أشير إليه في قصيدة
    async notifyPostMention(postId, title, uids) {
        const me = app.currentUser;
        if (!me || !me.uid || !postId || !uids || !uids.length) return;
        const when = new Date().toISOString();
        const stamp = Date.now();
        const updates = {};
        const recs = [];
        uids.forEach((uid, i) => {
            if (!uid || uid === me.uid) return;
            const nid = stamp + '-m' + i + '-' + uid.slice(-4);
            updates['notifications/' + uid + '/' + nid] = {
                type: 'post_mention', fromUser: me.username || '', fromUid: me.uid,
                postId: postId, postTitle: title || '', text: '', read: false, createdAt: when
            };
            recs.push({ uid: uid, nid: nid });
        });
        if (!Object.keys(updates).length) return;
        try { await db.ref().update(updates); } catch (e) { return; }
        recs.forEach(r => app.pushNotify(r.uid, { notificationId: r.nid, body: (me.username || '') + ' أشار إليك في قصيدة' + (title ? ' — «' + title + '»' : '') }));
    },
    loadNotifications() {
        if (!app.currentUser) return;
        // من غير orderByChild: الترتيب بيحصل هنا، عشان مايتعلّقش على فهرس في القواعد
        db.ref(`notifications/${app.currentUser.uid}`).once('value', (snap) => {
            app.allNotifs = []; const wrap = document.getElementById('notifList');
            if(!snap.exists()) { wrap.innerHTML = '<div class="empty-state"><i class="fas fa-bell-slash"></i><p>صندوق إشعاراتك فارغ تماماً حالياً.</p></div>'; return; }
            snap.forEach(c => {
                const v = c.val() || {};
                if(!app.notifIsVisible(v)) return; // إشعارات الرسائل القديمة ماتظهرش هنا
                app.allNotifs.push({ id: c.key, ...v });
            });
            app.allNotifs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
            
            const txts = { msg_reaction: 'تفاعل مع رسالتك', post_mention: 'أشار إليك في قصيدة.', message: 'بعتلك رسالة.', comment_like: 'تفاعل مع تعليقك.', friend_request: 'بعتلك طلب صداقة.', friend_accept: 'قبل طلب صداقتك.', follow: 'بدأ يتابعك.', reply: 'رد على تعليقك.', mention: 'أشار إليك في تعليق.', like: 'تفاعل مع قصيدتك عبر إعجاب 👍', love: 'عبّر عن حبه لقصيدتك ❤️', support: 'قدّم الدعم لقصيدتك 🤝', haha: 'تفاعل بـ ضحك على مشاركتك 😆', wow: 'أبدى اندهاشه بقصيدتك واو 😮', sad: 'تفاعل بحزن مع قصيدتك 😢', comment: 'أضاف رداً وتعليقاً جديداً على أثرك الشعري.', approved: 'تهانينا! تم قبول طلب توثيق ديوانك ومنحك الشارة الزرقاء 🎉', rejected: 'عذراً، تم رفض طلب التوثيق المرفوع لعدم كفاية الأدلة.' };
            wrap.innerHTML = app.allNotifs.map(n => `
                <div class="notif-card${n.read ? '':' unread'}" onclick="app.readNotif('${n.id}', '${n.postId || ''}', '${n.commentId || ''}', '${n.type || ''}', '${n.conversationId || ''}', '${n.msgId || ''}', '${n.fromUid || ''}')">
                    <div class="notif-icon ${n.type}"><i class="${app.notifIconClass(n.type)}"></i></div>
                    <div class="notif-body">
                        <div class="text"><strong>${app.escapeHtml(n.fromUser || 'الإدارة')}</strong> ${txts[n.type] || 'أرسل تنبيهاً جديداً.'}${n.type === 'msg_reaction' ? ' ' + app.escapeHtml(n.emoji || '') + (n.msgText ? ' <span class="notif-post">«' + app.escapeHtml(n.msgText) + '»</span>' : '') : ''}${n.postTitle ? ' <span class="notif-post">«' + app.escapeHtml(n.postTitle) + '»</span>' : ''}</div>
                        <div class="time">${app.notifTime(n.createdAt)}</div>
                    </div>
                </div>
            `).join('');
        });
    },
    async readNotif(id, postId, commentId, type, conversationId, msgId, fromUid) {
        try { await db.ref(`notifications/${app.currentUser.uid}/${id}`).update({ read: true }); } catch (e) {}
        if (type === 'friend_request' || type === 'friend_accept') { app.navigate('friends'); return; }
        // متابعة: الدوسة تفتح صفحة اللي تابعك (نفس صفحة الشاعر)
        if (type === 'follow') { if (fromUid) app.openPoet(fromUid); return; }
        // تفاعل على رسالة: نفتح المحادثة ونوديه للرسالة نفسها
        if (type === 'msg_reaction') {
            if (!conversationId) { app.navigate('chats'); return; }
            app.navigate('chats');
            setTimeout(() => {
                app.openChat(conversationId);
                if (msgId) setTimeout(() => app.jumpToMessage(msgId), 1100);
            }, 250);
            return;
        }
        if (type === 'message') {
            app.navigate('chats');
            if (conversationId) setTimeout(() => app.openChat(conversationId), 200);
            return;
        }
        if (postId) {
            app.navigate('home');
            setTimeout(async () => {
                let el = document.getElementById('post-card-' + postId);
                // القصيدة مش في الصفحة (أقدم من اللي محمّل): نجيبها من الداتابيز بدل ما الدوسة تبقى من غير أي نتيجة
                if (!el) {
                    try {
                        const snap = await db.ref('posts/' + postId).once('value');
                        if (snap.exists()) {
                            app.allPosts = [Object.assign({ id: postId }, snap.val())].concat(app.allPosts || []);
                            app.renderPosts();
                            el = document.getElementById('post-card-' + postId);
                        }
                    } catch (e) {}
                }
                if (el) el.scrollIntoView({ behavior: 'smooth' });
                if (commentId) app.openCommentsOverlay(postId);
                else if (!el) app.toast('القصيدة دي مش موجودة، يمكن اتمسحت');
                if (commentId) {
                    setTimeout(() => {
                        const c = document.getElementById('comment-feed-' + commentId);
                        if (c) { c.scrollIntoView({ behavior: 'smooth', block: 'center' }); c.classList.add('post-highlight'); setTimeout(() => c.classList.remove('post-highlight'), 2400); }
                    }, 900);
                }
            }, 350);
        }
        else { app.loadNotifications(); }
    },
    async markAllRead() {
        if (!app.currentUser) return;
        const uid = app.currentUser.uid;
        try {
            // بنقرا القايمة كلها من جديد ونعلّم كل اللي لسه مقروءش، حتى اللي مش ظاهر في اللستة
            const snap = await db.ref('notifications/' + uid).once('value');
            const updates = {};
            snap.forEach(c => {
                const v = c.val() || {};
                if (v.read === false) updates['notifications/' + uid + '/' + c.key + '/read'] = true;
            });
            if (!Object.keys(updates).length) { app.toast('مفيش إشعارات مش مقروءة'); return; }
            await db.ref().update(updates);
            app.loadNotifications();
            app.toast('تم تعليم الكل كمقروء');
        } catch (e) {
            app.toast('ماحصلش، جرّب تاني بعد لحظة');
        }
    },

    // ============ نظام طلبات التوثيق الزرقاء للشاعر ============
    previewIdImage(input) {
        if (!input.files || !input.files[0]) return;
        const file = input.files[0];
        app.compressImage(file, 1600, 0.8).then((dataUrl) => {
            app.verifIdImageBase64 = dataUrl;
            const img = document.getElementById('idPreview');
            img.src = dataUrl;
            img.style.display = 'block';
        });
    },
    async submitVerification() {
        const fileInput = document.getElementById('idImage');
        const notes = document.getElementById('verifNotes').value.trim();
        if(!fileInput.files || !fileInput.files[0]) { app.showCustomPopup('error', 'ملف مفقود', 'يرجى اختيار صورة الهوية أو الوثيقة الأدبية لرفعها أولاً.'); return; }
        const image = app.verifIdImageBase64 || await app.compressImage(fileInput.files[0], 1600, 0.8);
        try {
            await db.ref(`verifications/${app.currentUser.uid}`).set({
                userId: app.currentUser.uid, username: app.currentUser.username, email: app.currentUser.email,
                idCardImage: image, notes: notes, status: 'pending', createdAt: new Date().toISOString()
            });
            await db.ref(`adminNotifications/${Date.now()}`).set({
                type: 'verification_request', fromUser: app.currentUser.username,
                userId: app.currentUser.uid, read: false, createdAt: new Date().toISOString()
            });
            app.checkVerifStatus();
            app.showCustomPopup('success', 'تم الإرسال', 'تم إرسال مستنداتك للإدارة بنجاح، جاري فحص طلب التوثيق.');
        } catch(err){ app.failAction('الطلب ماتبعتش', err, 'جرّب ترفع الصورة تاني.'); }
    },
    checkVerifStatus() {
        if (!app.currentUser) return;
        db.ref(`verifications/${app.currentUser.uid}`).on('value', (snap) => {
            const form = document.getElementById('verifForm');
            const statusWrap = document.getElementById('verifStatus');
            if (!form || !statusWrap) return;
            const badge = '<svg class="verified-badge" style="margin:0" aria-hidden="true"><use href="#vbadge"/></svg>';
            const name = app.escapeHtml(app.currentUser.username || 'اسمك');
            if (!snap.exists()) {
                if (app.currentUser.verified) {
                    form.style.display = 'none';
                    statusWrap.innerHTML = '<div class="status-card approved"><div class="badge-preview">' + name + badge + '</div><h3>حسابك موثّق</h3><p>العلامة الزرقاء ظاهرة جنب اسمك في حسابك وقصايدك وتعليقاتك وردودك.</p></div>';
                } else {
                    form.style.display = 'block'; statusWrap.innerHTML = '';
                }
                return;
            }
            form.style.display = 'none';
            const v = snap.val() || {};
            if (v.status === 'pending') {
                statusWrap.innerHTML = '<div class="status-card pending"><i class="fas fa-hourglass-half"></i><h3>طلبك تحت المراجعة</h3><p>وصلنا طلبك وبنراجعه بإيدينا. أول ما يخلص هتلاقي العلامة الزرقاء ظهرت جنب اسمك، ومش محتاج تعمل حاجة تانية.</p><p style="font-size:11.5px; margin-top:8px;">مستني؟ تقدر تكلّم إدارة الموقع من صفحة الرسايل.</p></div>';
            } else if (v.status === 'approved') {
                statusWrap.innerHTML = '<div class="status-card approved"><div class="badge-preview">' + name + badge + '</div><h3>تم توثيق حسابك</h3><p>العلامة الزرقاء ظاهرة جنب اسمك في حسابك وقصايدك وتعليقاتك وردودك.</p></div>';
            } else if (v.status === 'rejected') {
                const why = v.reason ? app.escapeHtml(v.reason) : 'الصورة مكانتش واضحة أو مش بتأكد اسمك.';
                statusWrap.innerHTML = '<div class="status-card rejected"><i class="fas fa-circle-xmark"></i><h3>طلب التوثيق اترفض</h3><p>السبب: ' + why + '</p><p style="font-size:11.5px; margin-top:6px;">تقدر تقدم تاني بصورة أوضح في أي وقت.</p><button class="btn btn-primary" style="margin-top:14px;" onclick="app.resetVerification()">تقديم طلب جديد</button></div>';
            }
        });
    },
    resetVerification() {
        if (!app.currentUser) return;
        db.ref('verifications/' + app.currentUser.uid).remove().then(() => {
            app.showCustomPopup('success', 'جاهز لطلب جديد', 'ارفع صورة أوضح وابعت الطلب تاني.');
        }).catch(() => {});
    },

    // ============ لوحة التحكم والتحجيم الإداري ============
    loadAdminRequests() {
        if (app._adminRef) { try { app._adminRef.off(); } catch (e) {} }
        app._adminRef = db.ref('verifications');
        app._adminRef.on('value', (snap) => {
            app.adminRequests = []; if(snap.exists()) { snap.forEach(c => { app.adminRequests.push(c.val()); }); }
            app.renderAdminRequests();
        }, () => {
            // القراءة مرفوضة: منعرضش «مفيش طلبات» كذب، بنقول الحقيقة
            app.adminRequests = [];
            app.renderAdminRequests();
            const wrap = document.getElementById('adminRequests');
            if (wrap) wrap.innerHTML = '<div class="empty-state"><i class="fas fa-triangle-exclamation"></i><p>مش قادر أقرا طلبات التوثيق من قاعدة البيانات. صلاحية القراءة محتاجة تتظبط في القواعد.</p></div>';
        });
    },
    filterAdmin(f) { app.adminFilter = f; app.renderAdminRequests(); },
    renderAdminRequests() {
        const wrap = document.getElementById('adminRequests');
        const filtered = app.adminRequests.filter(r => app.adminFilter === 'all' || r.status === app.adminFilter);
        
        let p=0, a=0, r=0; app.adminRequests.forEach(x => { if(x.status==='pending')p++; if(x.status==='approved')a++; if(x.status==='rejected')r++; });
        document.getElementById('adminTotal').textContent = app.adminRequests.length;
        document.getElementById('adminPending').textContent = p;
        document.getElementById('adminApproved').textContent = a;
        document.getElementById('adminRejected').textContent = r;

        if(!filtered.length) { wrap.innerHTML='<div class="empty-state"><i class="fas fa-folder-open"></i><p>لا توجد طلبات توثيق مدرجة تحت هذا الفرز.</p></div>'; return; }
        
        const lbls = { pending: 'معلق تحت الفحص', approved: 'مقبول وموثق', rejected: 'مرفوض ومستبعد' };
        wrap.innerHTML = filtered.map(req => `
            <div class="request-card ${req.status}">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <strong>الشاعر: ${app.escapeHtml(req.username)}</strong><span style="font-size:12px; font-weight:700;">${lbls[req.status]}</span>
                </div>
                <p style="font-size:12px; color:var(--gray); margin-bottom:8px;">${req.email ? 'إيميل: ' + app.escapeHtml(req.email) + ' • ' : ''}تاريخ: ${app.adminDate(req.createdAt)}</p>
                ${req.notes ? `<p style="font-size:13px; background:#f9f9f9; padding:8px; border-radius:6px; margin-bottom:10px;">نبذة: ${req.notes}</p>`:''}
                <img src="${req.idCardImage}" style="width:100%; max-height:160px; object-fit:contain; border-radius:6px; background:#fafafa; margin-bottom:12px; cursor:pointer;" onclick="window.open(this.src)">
                
                ${req.status === 'pending' ? `
                    <div style="display:flex; gap:8px; justify-content:flex-end;">
                        <button class="btn btn-danger" style="padding:6px 14px; font-size:11px;" onclick="app.actionAdmin('${req.userId}', 'rejected')">رفض الطلب</button>
                        <button class="btn btn-approve" style="padding:6px 14px; font-size:11px;" onclick="app.actionAdmin('${req.userId}', 'approved')">قبول وتوثيق</button>
                    </div>
                ` : `
                    <div style="display:flex; justify-content:flex-end;">
                        <button class="btn btn-secondary" style="padding:6px 14px; font-size:11px;" onclick="app.deleteVerifRequest('${req.userId}', '${app.escapeHtml(req.username || '')}')"><i class="fas fa-trash-can"></i> حذف الطلب من اللوحة</button>
                    </div>
                `}
            </div>
        `).join('');
    },
    // حسابات التجربة اللي اتعملت أثناء بناء الموقع (مش حسابات حقيقية)
    TEST_UIDS: ["0ZcJfjM1RSOwqADvLEWW6YEtBxI2", "3jCAbdwPK6VVRGpd4fV4dnI6N0X2", "4c1Sv0FRpgWIzLHYH1ejmDO4xGH2", "AHvqGNNHuoWAKSsJsvJT1J7pKs43", "GXpa6uHklkfLQ43ZLpkV94Yjp7i2", "PbKxRuexfcbBPE6sq4HxhwQrYLz2", "TdjV76oHUAZh8mykcjxoIeWOQIi1", "dRBm9QuzGRNX4CqZPKaWA9etcy93", "g7qfL6LC6ZVWeIBLMMqZBv5e9kV2", "iIBCAyL0ZPgDW7WXh6v2lHmyuL12", "iYYhbrmjUkMIx61Ty5cclzQJSBe2", "jgiF2ddijFOGRLpWxyzE7VSjEy03", "pMOy1c5oytbW4wJIPMULo3V5sEe2", "uALv5QDFSAX4ZNK4IqHBxl5AjW12", "wUN0qR6kfQSovFW7lhnrzmR7MiG3", "xfV6smdFT8hYhOHh08C1B2qeNes2", "nWMZjEgtEedNO5esHivaI8eC8N02", "VqdZBxVSsKQHXRnQv3lrSwX5odc2", "xRDoBXQ80ST1wbR3L03poihdXC42", "gRqpn55khjR023Dl6xgPdLCNRsQ2", "jVB985gWYOXoLjBvtDI1yREDhoq2", "U6i66tMWpUPpjYp3CDlb4uU6SMh1", "V87IAHLDySS5j99ryDAdxlNwdHl2", "LmwYsuKmWMerXMW1NoJhJUoAo1B3", "rbreV5q6OgOn7cBRHtgVUrLbR6A3", "5pR8fSpqR8ggOb5Mt7zOqjW801O2", "JYAcOHiPS6VKuyfkbAx8TojRyko2", "HE12m2OUZkgIaIU5qzkKFw8RIMO2", "jDNThVFngBY4csWOFUYbX1RXmo03", "d65Ae4tUK0O6ho6sZV2mWmT61YW2", "q4X7bABNzBUdUXVlNtgzEhcG5S82", "cMTS5reLYCgI06JWKNr2GypstR12", "PzFVFhidejUAHQ46A6XTR51TTfy1", "8tmPP9zramSNf64l8pKqOv5EMv43", "zFeSOmbW4cU1VcEzlin71UoIYJ12", "cv710LOB69Rvqa5tIGeLqXgcnID3", "3TsKmeMdUNREuPKVIKitKewAvKF2", "NgExUUS4X4Pkjv3f6tloXOq4Xxz1", "8s7F4Ou6hDSD8fYYcLlbYaSaYQH3", "y3XV7jyrQIQdT7WduBCKOj02VTn2", "L2YtXpv4q5ebiRdbqxtixwPBDKb2", "oMaxJzSwFZPmrVBr42cNHqKq2wv2", "YEOw3w5UZxZ0JyP3Knepc4cuwCf1", "AcmaPGjZUfXBoeCvv0GVCaP97sO2", "RHIVlVxrE0ddV5CVEXX5VMje1qY2", "JdOYTyMYOlTS3NLbcQbGNT1bo3E2", "sjTeTDgjnTW28rVjwmP2MqLIqrT2", "LblYXVhBcVTrzvX7MieINFFU4EE2", "s32DeC6vyCh5ycO6nwgeD8ayflg2", "lU5B1V1caKVokGnHEFfTiGnzbSo2", "mUvScje9FAbOQNjqnrhIJC5Vc442", "YNp1TJwqtQYUsoXV8ayEv1GpRJp1", "HS7cksW5waUZ94Uqd4yfZdySZ9B2", "6BQXmicVMRdXtFbaLl7VfreFcYA2", "6x5tTk2q4qZZaUJrXtcjyCtRD172", "89FV31kH7JOrJClkUhp6aUhUQ9n1", "8XDxyihxrNMjx4Ss9EGj1eCWiVF3", "8aymfQ9OYIMqvNRkLigDA55yLj62", "AvZmyYJiiRZOR7F6MwB0OXyTqDB2", "AwWBPL5lwnhPc6WxIj0fQpHGBBE3", "DwOImOEWrNbSIpbVMt6HUWe4BV92", "E6o881xObNRKdRjqcL2yztXCYjl2", "IThoTpfwEZbbWusVU6erdem4B3Z2", "KQR2x4XmmJNgqdbvVNDercsrCLx2", "RGWMpmGwqJcFiqur3BEv5rut6Gk2", "RbN2iEI6BHhpEsLhhVXBR1jukMM2", "RtY128Gzx7ZUTbxKZ1yEPxQ6KtE3", "T17D12aee2hZS0yUOCt6geWS7L53", "TVzJA6TCFvWzZe3fve9WK5AWRX72", "TsoTtwomOAcWxshYHaIll7xFNpD2", "Wn9SD2PqjSYtZpSN1GGrcO1PV6v2", "XdVEQ0VsRHgq7q2zg2u6bfoo8EE3", "ZueqPXehCAYlch5Yie4sIJ54jZ03", "bvCLgFLSGVcVCwHRSc1FuBiV9X52", "ejYE3OBR6zZkCuFtS12qaZxgY7I2", "hqqHWxQrbAR4qgALTIJMuJfoflj2", "ipMXi7HlJzdZ3N06qoLAcMwHhSh1", "iyq5XrXJZZcRIfphS3WpR3fAU3d2", "jhjM99xy1IXnKXiyfoZwmHJSeN43", "knXbtlNQ0HRz9XhVM6TOiF2G1G43", "lqY4onDan2cPhnQGxLsqU5zUvp93", "m0Q2o1xpcbQ2NkOrnwogyUI6aLz1", "ncVKZU17T2PfCt5MBBnfchmrnwA2", "qRUqxOWbqxcQtP2B4r1dN9P1OfF2", "r1jHzH98S9ZFgDnqzJBmECBrm0b2", "wKBDdyAnKBQNB2UMdO2uFMfQkhn2", "x9vu0vLGDWYkJrm0UH1QzVXcPA63", "xkLaiElND6O1mIErqtfI3jbJ5i33", "yH4QpLWAoiPUTMKnM2HQ8vN5Ydj1", "z55GXGIS7oTl1VPzn6s9o9nazpL2", "0xjBE1o2DwTCPMuul6W0pFVRpiD2", "UnPz48OFfMWGyw2Bfhk3qS1zs3u1", "fVJH2eqmZDQww40tEUnv1DrYevl2", "0WzAQ9GqDkXxFXjZPzMs915r00A2", "441ey8Vq3DM4SrAur211JJquQKm2", "4xBAry1W0YYT0nPFzK6hgniRF0h2", "9DGvvSHGkBNlSj4UDfZl5vjKG4J2", "AMUx3cTFM5bTBQlcQIH6gsJnbaC2", "MVE3vZvtMsSzQVLbMNibdnFwk1t1", "QFRFYgIIvnSXMKsNPsW7nXbG3bu2", "sXyR1NAs5XRoVlj215N2bRakrux1", "3XLTy24CEHZYh4gZCUdj4KFSwFI3", "D2w26VuIEWXEMb8eIUErQAb9sj22", "HQIKwfqWeXVHTWXUnYuAUdmRHew2", "J94ScXFoH7Sm6lYiU9A3QbLL3hs2", "JvKQ7ih9j4awIE0usCNPd508KMv1", "TFHHjtwKy7OsnISu2avvT0FSAVy1", "YsG10baHN1RIlIS8kMZOrp8XdPJ3", "oocA2JRlaqPYK1rqdif176F9ZdL2", "yhCMAHaIwwb7xbOu5sfjOUjJNpY2", "0bzAmpkIEvVSQyEEO5RlZ27e1Pu2", "tngEGSmOllcFD8zZxKCxW39WW2j2","3AY3jSeEu0OnfJPLBEDKu5sDFzv2","4rmyn8TPm2WkCFcRf4abhF0HIf43","7oeljQXJ1bhXnoHIB11jVhKgGtr2","9C9r37I7Qzf0J4I7RM5xJcvYLFf1","JC54QvS22iQN1uV1xSG2gHsRTbS2","MgE97MdSzfOh0EfbYKJ4Hd3GsEl2","O04hjsZRFRSG9AVYEdGvefY8qE03","SNvXzqEUlIO6Fc9sOF36wKv4ZCv1","TMQabAbKvRNgdTzdDwkn14CTZbw1","UUzvtsB7ikW0u5dZnz2obRcTOw42","UcV5BItJ5xVnaFkqnhxUAxInQs33","bsraDR8cIYOWMK9GKPWMjxsEUMA3","cg8KRdH7Y6d73UhI6QAW1kQL3UM2","dQxa2oaae4VriRluVakpStyg04x2","eOZRIp4mvMOQL5VzUIC8ULc577J2","hxOPEi29InViqvFCBsmxY6nl1zY2","jcQ2IBsICsRcZMqpbv4UaCBUp3f2","n1wYPZNJ7QT4SlZIreeQ5afWdvC2","nXCw0ZL5UJhAesYWX9Nw5UNHbqI2","nlA9TAIXkqW0IUh3Y29q4fxLR602","qJth5DuHLlecaiMl5982eSjY8uN2","sOzjOnN4B9VvoUrapyk8muNzO2D2","ui9SYFuindaAxfYKTTUdslBaBHx1","wXZh8hTBuLNuFp7yNgbGElWi43z2","yNwZNxEpFObz40GKB3ztmuNbxy82","zZrL4UNnCmagYIqejhOr1HWsYVU2","zoeji0XTsNeDSfMAkqIVc4aLqpy2","zvecfWxUGINqq5Ju5UJ0QbsLwAy2",],
    TEST_POST_IDS: ["-P8qxomVWGPXZbJvPOuS", "bta1797314779347", "btnew1797314810180", "bdg1797315850552", "bdg21797315875425", "bshape1797315822393"],
    // الحسابات الحقيقية اللي مش هيلمسها التنظيف أبداً
    PROTECTED_UIDS: ["V3w3LuhP4RNKwMkgBrFX7J3CBRx2", "hcqolqYWtuc5DWKmeqDkalAED6I3", "OzSdqhFOXdXKtGmR0CwS4EFZSQ02"],
    // حساب تجريبي: uid في القايمة، أو سجل حضور يتيمه لحساب اتحذف (مفيهوش اسم ولا تاريخ إنشاء)
    isTestAccount(uid, v) {
        if (app.PROTECTED_UIDS.indexOf(uid) !== -1) return false;
        if (v && v.isAdmin === true) return false;
        if ((app.TEST_UIDS || []).indexOf(uid) !== -1) return true;
        // أي حساب بيتعلّم نفسه isTest وقت الإنشاء (حسابات الاختبار) بيتحسب تجربة على طول
        if (v && v.isTest === true) return true;
        const keys = v ? Object.keys(v) : [];
        return keys.length === 1 && keys[0] === 'presence';
    },
    // الأرقام الحقيقية من قاعدة البيانات
    async adminDataSnapshot() {
        const usersSnap = await db.ref('users').once('value'); /* الأدمن محتاج أرقام حية */
        const users = usersSnap.val() || {};
        const testUids = Object.keys(users).filter(u => app.isTestAccount(u, users[u]));
        const postsSnap = await db.ref('posts').once('value');
        const posts = postsSnap.val() || {};
        const testPosts = Object.keys(posts).filter(pid => (app.TEST_POST_IDS || []).indexOf(pid) !== -1 || testUids.indexOf((posts[pid] || {}).userId) !== -1);
        return { users: users, testUids: testUids, posts: posts, testPosts: testPosts };
    },
    async refreshAdminCounts() {
        const el = document.getElementById('adminDataCounts');
        if (!el) return;
        el.textContent = 'بقرا الأرقام من قاعدة البيانات...';
        try {
            const s = await app.adminDataSnapshot();
            const total = Object.keys(s.users).length;
            const real = total - s.testUids.length;
            const ptotal = Object.keys(s.posts).length;
            el.innerHTML = '<i class="fas fa-circle-info"></i> الحسابات: <b>' + total + '</b> — منها <b>' + real + '</b> حقيقية و<b>' + s.testUids.length + '</b> تجربة · القصايد: <b>' + ptotal + '</b> — منها <b>' + (ptotal - s.testPosts.length) + '</b> حقيقية و<b>' + s.testPosts.length + '</b> تجربة';
        } catch (e) {
            el.innerHTML = '<i class="fas fa-triangle-exclamation"></i> مش قادر أقرا الحسابات من قاعدة البيانات (' + (e.code || e.message) + ')';
        }
    },
    async cleanTestData() {
        // الأرقام اللي هتظهر في التأكيد بتتقرا من قاعدة البيانات، مش من قايمة مكتوبة في الكود
        let s;
        try { s = await app.adminDataSnapshot(); }
        catch (e) {
            app.showCustomPopup('error', 'مش قادر أقرا قاعدة البيانات', 'القراءة اترفضت (' + (e.code || e.message) + '). مفيش أي حاجة اتغيرت، ومش هعدك بحذف مش متأكد منه.');
            return;
        }
        const total = Object.keys(s.users).length;
        const testCount = s.testUids.length;
        const realCount = total - testCount;
        if (!testCount && !s.testPosts.length) {
            app.showCustomPopup('success', 'مفيش حاجة تتنضف', 'قاعدة البيانات فيها ' + total + ' حساب كلهم حقيقيين، ومفيش قصايد تجريبية.');
            return;
        }
        app.showCustomPopup('confirm', 'تنظيف بيانات التجربة', 'هيتشال ' + testCount + ' حساب تجريبي و' + s.testPosts.length + ' قصيدة تجريبية. هيفضل ' + realCount + ' حساب حقيقي زي ما هو. متأكد؟', async () => {
            const failed = [];
            let doneUsers = 0, donePosts = 0;
            const del = async (path) => {
                try { await db.ref(path).remove(); return true; }
                catch (e) { failed.push(path + ' ← ' + (e.code || e.message)); return false; }
            };
            const children = ['verifications', 'friends', 'notifications', 'userConversations', 'favorites', 'friendRequests', 'friendRequestsSent', 'pushSubscriptions', 'statuses', 'statusViews'];
            app.showCustomPopup('progress', 'بننضف', 'بنمسح 0 من ' + testCount + ' حساب...');
            const chunk = 5;
            for (let i = 0; i < s.testUids.length; i += chunk) {
                const batch = s.testUids.slice(i, i + chunk);
                await Promise.all(batch.map(async (uid) => {
                    await Promise.all(children.map(async (c) => {
                        try { const r = await db.ref(c + '/' + uid).once('value'); if (r.exists()) await del(c + '/' + uid); } catch (e) {}
                    }));
                    if (await del('users/' + uid)) doneUsers++;
                }));
                const desc = document.getElementById('popupDesc');
                if (desc) desc.textContent = 'بنمسح ' + Math.min(i + chunk, testCount) + ' من ' + testCount + ' حساب...';
            }
            // قراءات حسابات التجربة: القواعد الجديدة بتسمح للأدمن يمسحها (مسح بس)
            let viewsDone = 0, viewsRefused = 0;
            try {
                const vs = await db.ref('views').once('value');
                const jobs = [];
                // سطر قراءة يتشال لو صاحبه حساب تجريبي، أو حسابه مش موجود في users خالص
                // (حساب اتمسح من زمان). حساباتك الحقيقية مستثناة.
                const rowDeletable = (uid) => app.PROTECTED_UIDS.indexOf(uid) === -1 && (s.testUids.indexOf(uid) !== -1 || !s.users[uid]);
                vs.forEach(post => { post.child('u').forEach(u => { if (rowDeletable(u.key)) jobs.push((async () => { try { await db.ref('views/' + post.key + '/u/' + u.key).remove(); viewsDone++; } catch (e) { viewsRefused++; } })()); }); });
                await Promise.all(jobs);
            } catch (e) {}
            for (const pid of s.testPosts) { if (await del('posts/' + pid)) donePosts++; }
            // بعد الحذف: الأرقام بتتقرا من قاعدة البيانات تاني، مش من نتيجة العملية
            let after = null;
            try { after = await app.adminDataSnapshot(); } catch (e) { failed.push('إعادة القراءة ← ' + (e.code || e.message)); }
            app.refreshAdminCounts();
            app.loadAdminRequests();
            let msg = 'اتشال ' + doneUsers + ' حساب و' + donePosts + ' قصيدة.';
            if (viewsDone) msg += ' و' + viewsDone + ' قراءة كانت مسجلة من حسابات تجربة.';
            if (viewsRefused) msg += ' و' + viewsRefused + ' قراءة قديمة لسه محتاجة ملف القواعد الجديد عشان تمسح.';
            if (after) {
                const left = Object.keys(after.users).length;
                msg += ' باقي في قاعدة البيانات ' + left + ' حساب: ' + (left - after.testUids.length) + ' حقيقي و' + after.testUids.length + ' تجربة.';
                if (after.testUids.length) msg += ' اللي فاضل القواعد منعت مسحه، والسبب مكتوب تحت.';
            }
            if (failed.length) {
                const denied = failed.filter(f => f.indexOf('PERMISSION_DENIED') !== -1).length;
                if (denied === failed.length) msg += ' القواعد رفضت ' + failed.length + ' عملية حذف (PERMISSION_DENIED) — يعني الحساب اللي داخل بيه مش مسموح له يمسح في القواعد المنشورة.';
                else msg += ' فشل ' + failed.length + ' عنصر: ' + failed.slice(0, 2).join(' | ');
            }
            console.warn('[cleanup] failures', failed);
            app.showCustomPopup((failed.length || (after && after.testUids.length)) ? 'error' : 'success', 'خلص التنظيف', msg);
        });
    },
    adminDate(v) {
        if (v === undefined || v === null || v === '') return '—';
        let d = new Date(v);
        if (isNaN(d.getTime())) d = new Date(Number(v));
        if (isNaN(d.getTime())) return '—';
        try { return d.toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' }); }
        catch (e) { return d.toISOString().slice(0, 10); }
    },
    deleteVerifRequest(uid, name) {
        if (!uid) return;
        app.showCustomPopup('confirm', 'حذف الطلب من اللوحة', 'الطلب هيتشال من اللوحة نهائياً' + (name ? ' (' + name + ')' : '') + '. علامة التوثيق على حساب الشاعر مش هتتغير، وهو مش هيحتاج يبعت تاني.', async () => {
            try { await db.ref('verifications/' + uid).remove(); }
            catch (e) { app.showCustomPopup('error', 'الحذف ماحصلش', 'جرّب تاني بعد لحظة.'); return; }
            app.adminRequests = (app.adminRequests || []).filter(r => r.userId !== uid);
            app.renderAdminRequests();
        });
    },
    async actionAdmin(targetUid, nextStatus) {
        try {
            await db.ref(`verifications/${targetUid}`).update({ status: nextStatus });
            if(nextStatus === 'approved') { await db.ref(`users/${targetUid}`).update({ verified: true }); }
            else { await db.ref(`users/${targetUid}`).update({ verified: false }); }
            await app.syncAuthorCopies(targetUid, { verified: nextStatus === 'approved' });
            
            const adminNotifId = String(Date.now());
            await db.ref(`notifications/${targetUid}/${adminNotifId}`).set({
                type: nextStatus, fromUser: 'الإدارة والرقابة', postId: '', read: false, createdAt: new Date().toISOString()
            });
            app.pushNotify(targetUid, { notificationId: adminNotifId, body: nextStatus === 'approved' ? 'تم قبول توثيق ديوانك 🎉' : 'تم رفض طلب التوثيق' });
            app.loadAdminRequests();
            app.showCustomPopup('success', 'اكتمل الإجراء', 'تم تحديث حالة طلب التوثيق وإرسال إشعار فوري للشاعر.');
        } catch(e){ app.failAction('الإجراء ماحصلش', e, 'حالة الطلب زي ما هي.'); }
    },

    // ============ تحويل القصيدة إلى صورة جمالية ومشاركتها (استكمال الكود المقطوع) ============
    shareAsImage(postId) {
        document.getElementById('sharePostModal').classList.remove('active');

        // الصورة بتتصور من كارت القصيدة في الرئيسية، فلو احنا في صفحة تانية نروح للرئيسية الأول
        if (!document.getElementById('post-card-' + postId)) {
            app.navigate('home');
            setTimeout(() => app.shareAsImage(postId), 1200);
            return;
        }
        
        const pBar = document.getElementById('progressBar');
        const pFill = document.getElementById('progressFill');
        const pText = document.getElementById('progressText');
        
        // إظهار شريط التحميل
        pBar.classList.add('active');
        pFill.style.width = '20%';
        pText.style.display = 'block';
        pText.textContent = 'جاري تهيئة الأبيات...';

        app.loadHtml2Canvas().catch(() => {});

        setTimeout(() => {
            pFill.style.width = '50%';
            pText.textContent = 'جاري التقاط التنسيق الجمالي...';
            
            const postCard = document.getElementById('post-card-' + postId);
            // إخفاء الأزرار الفرعية مؤقتاً أثناء التصوير حتى لا تظهر في الصورة الناتجة
            const actions = postCard.querySelector('.post-actions');
            const cmts = postCard.querySelector('.comments-section');
            if(actions) actions.style.display = 'none';
            if(cmts) cmts.style.display = 'none';

            app.loadHtml2Canvas().then(() => html2canvas(postCard, {
                useCORS: true,
                backgroundColor: '#f7f4f0',
                scale: 2
            })).then(canvas => {
                // إرجاع العناصر المخفية
                if(actions) actions.style.display = 'flex';
                if(cmts) cmts.style.display = 'block';
                
                pFill.style.width = '90%';
                pText.textContent = 'جاري إعداد الملف للتحميل...';

                canvas.toBlob(async (blob) => {
                    const post = app.findPost(postId) || {};
                    let shared = false;
                    try {
                        if (blob && navigator.canShare) {
                            const safeTitle = String(post.title || 'قصيدة').replace(/[\\/:*?"<>|]/g, '-');
                            const file = new File([blob], 'قصيدة-' + safeTitle + '.png', { type: 'image/png' });
                            if (navigator.canShare({ files: [file] })) {
                                await navigator.share({ files: [file], title: post.title || 'قصيدة', text: `قصيدة: ${post.title || ''} — للشاعر: ${post.username || ''}\n${app.sharePostUrl(postId)}` });
                                shared = true;
                            }
                        }
                    } catch (e) { shared = false; }
                    if (!shared && blob) {
                        const link = document.createElement('a');
                        link.download = `قصيدة-${postId}.png`;
                        link.href = URL.createObjectURL(blob);
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
                    }

                    // إنهاء شريط التحميل وعرض النجاح
                    pFill.style.width = '100%';
                    setTimeout(() => {
                        pBar.classList.remove('active');
                        pText.style.display = 'none';
                        if (shared) app.showCustomPopup('success', 'تمت المشاركة', 'اتفتحت قائمة التطبيقات وانت اخترت فين تبعتها.');
                        else app.showCustomPopup('success', 'تم الحفظ', 'اتحفظت صورة القصيدة في جهازك، تقدر تبعتها لأي حد.');
                    }, 400);
                }, 'image/png');
            }).catch(() => {
                if(actions) actions.style.display = 'flex';
                if(cmts) cmts.style.display = 'block';
                pBar.classList.remove('active');
                pText.style.display = 'none';
                app.showCustomPopup('error', 'خطأ في التصدير', 'عذراً، فشل تحويل القصيدة إلى صورة.');
            });
        }, 600);
    }
};

// تشغيل التطبيق بالكامل عند تحميل الصفحة
window.onload = () => {
    app.init();
    // يجعل الموقع قابلًا للتثبيت كتطبيق، ولا يخزّن أي شيء حتى لا تظهر نسخة قديمة
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
    }
};

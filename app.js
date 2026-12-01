(
function () {
  const LIB = window.LIB || { sections: [], artists: {} };
  const $ = (s) => document.querySelector(s);
  const view = $('#view'), player = $('#player'), ytwrap = $('#ytwrap'), sheet = $('#sheet');

  const A = LIB.artists;
  const SECTIONS = LIB.sections;
  const allIds = Object.keys(A);

  const norm = (s) => (s || '')
    .replace(/[\u064B-\u0652\u0640\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[ؤئ]/g, 'ء').replace(/\s+/g, ' ').trim().toLowerCase();

  function cleanTitle(t) {
    let s = String(t || '');
    s = s.split('|')[0];
    s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
    s = s.replace(/مهرجان|كليب|حصريا|حصرياً|أغنية|اغنية|جديد|توزيع|إنتاج|انتاج|Official|Video|Lyrics|Audio|Music|HD|Exclusive|Remix/gi, ' ');
    s = s.replace(/["“”«»\-–—]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length > 72) s = s.slice(0, 72).trim();
    return s || String(t).slice(0, 72);
  }

  // ---------- library normalization: clean titles, drop duplicates ----------
  allIds.forEach((aid) => {
    const a = A[aid];
    const seen = new Set();
    const out = [];
    (a.songs || []).forEach((item) => {
      if (item && !Array.isArray(item) && item.src) {
        const k = norm(item.title);
        if (!k || seen.has(k)) return;
        seen.add(k);
        out.push(item);
        return;
      }
      const [vid, raw] = item;
      let t = cleanTitle(raw);
      if (a.name) t = t.split(a.name).join(' ');
      t = t.replace(/\s+/g, ' ').trim();
      const tt = t || cleanTitle(raw);
      const key = norm(tt);
      if (!key || key.length < 2 || seen.has(key)) return;
      seen.add(key);
      out.push({ vid, raw, title: tt });
    });
    a.songs = out;
  });

  // ---------- state ----------
  const store = {
    get likes() { try { return JSON.parse(localStorage.getItem('agn_likes') || '[]'); } catch (e) { return []; } },
    set likes(v) { try { localStorage.setItem('agn_likes', JSON.stringify(v)); } catch (e) {} }
  };
  const S = { queue: [], qi: -1, current: null, playing: false, yt: null, ytReady: false, timer: null, dragging: false, mode: 'yt', audio: null };

  // ---- native audio fallback (APK 1.5+): same interface as the <audio> element, plays through Android MediaPlayer ----
  const NB = (typeof window.AghanynaNative !== 'undefined' && window.AghanynaNative.aAvail) ? window.AghanynaNative : null;
  const natOn = () => !!NB && localStorage.getItem('agn_native') === '1';
  const NA = { src: '', paused: true, duration: 0, _t: 0, _h: {}, _started: false,
    addEventListener(e, f) { (this._h[e] = this._h[e] || []).push(f); },
    _emit(e) { (this._h[e] || []).forEach((f) => { try { f(); } catch (x) {} }); },
    get currentTime() { return this._t; },
    set currentTime(v) { this._t = v; if (this._started && NB) NB.aSeek(Math.round(v * 1000)); },
    play() { if (!NB) return Promise.reject(); if (!this._started) { this._started = true; NB.aPlay(this.src); } else NB.aResume(); return Promise.resolve(); },
    pause() { if (NB && this._started) NB.aPause(); this.paused = true; },
    removeAttribute() { this.src = ''; this._started = false; this.paused = true; if (NB) NB.aStop(); },
    canPlayType() { return 'maybe'; } };
  window.__nat = { on(evt, pos, dur, pl) {
    if (S.audio !== NA) return;
    NA._t = pos / 1000; if (dur > 0) NA.duration = dur / 1000;
    if (evt === 'play') { NA.paused = false; NA._emit('play'); }
    else if (evt === 'pause') { NA.paused = true; NA._emit('pause'); }
    else if (evt === 'ended') { NA.paused = true; NA._emit('ended'); }
    else if (evt === 'error') { NA.paused = true; NA._started = false; NA._emit('pause'); }
  } };
  function useAudioEl(native) {
    if (!S.AEL) return;
    if (native) { try { S.AEL.pause(); } catch (e) {} S.audio = NA; }
    else { if (S.audio === NA) { NA.removeAttribute(); } S.audio = S.AEL; }
  }
function setAudioSrc(u) {
  useAudioEl(natOn());
  const a = S.audio;
  if (a === NA) { NA.removeAttribute(); NA.src = u; NA._started = false; NA._t = 0; NA.play(); return; }
  if (S.hls) { try { S.hls.destroy(); } catch (e) {} S.hls = null; }
  const isHls = /\.m3u8(\?|$)/i.test(u);
  if (isHls && !a.canPlayType('application/vnd.apple.mpegurl')) {
    const go = () => {
      if (!window.Hls || !window.Hls.isSupported()) { a.src = u; a.play().catch(() => {}); return; }
      const h = new window.Hls({ lowLatencyMode: false });
      S.hls = h; h.loadSource(u); h.attachMedia(a);
      h.on(window.Hls.Events.MANIFEST_PARSED, () => { a.play().catch(() => {}); });
    };
    if (window.Hls) go(); else { const sc = document.createElement('script'); sc.src = 'hls.min.js'; sc.onload = go; document.head.appendChild(sc); }
    return;
  }
  a.src = u; a.currentTime = 0; a.play().catch(() => {});
}


  // ---- SoundCloud (official widget) ----
  const SCW = { w: null, playing: false, title: '' };
  function scLoadApi(cb) {
    if (window.SC && window.SC.Widget) return cb();
    const el = document.createElement('script'); el.src = 'https://w.soundcloud.com/player/api.js'; el.onload = cb; document.head.appendChild(el);
  }
  function pauseApp() {
    try { if (S.audio) S.audio.pause(); } catch (e) {}
    try { if (S.yt && S.yt.pauseVideo && S.mode === 'yt') S.yt.pauseVideo(); } catch (e) {}
    S.playing = false; try { paint(); } catch (e) {}
  }
  function scOpen(aid) { const a = A[aid]; if (a && a.sc) scOpenUrl(a.sc, a.name); }
  function scOpenUrl(url, title) {
    pauseApp();
    const wrap = $('#scwrap'), fr = $('#scframe');
    SCW.title = title || 'SoundCloud'; SCW.w = null; SCW.playing = false;
    fr.src = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(url) + '&auto_play=true&hide_related=true&show_comments=false&show_reposts=false&visual=false&color=%23ff8a3d';
    wrap.hidden = false;
    scLoadApi(() => {
      const w = window.SC.Widget(fr); SCW.w = w;
      w.bind(window.SC.Widget.Events.PLAY, () => { SCW.playing = true; pauseApp(); nativeSync(); });
      w.bind(window.SC.Widget.Events.PAUSE, () => { SCW.playing = false; nativeSync(); });
      w.bind(window.SC.Widget.Events.FINISH, () => { SCW.playing = false; scAutoNext(); });
    });
    nativeSync();
  }
  // auto-next for SoundCloud: next row in the list the user played from, else a related track
  const SCQ = { ids: [], i: -1, cur: null };
  const scById = (id) => SCI.find((x) => String(x[1]) === String(id));
  function scAutoNext() {
    let x = null;
    if (SCQ.ids.length && SCQ.i >= 0 && SCQ.i + 1 < SCQ.ids.length) { SCQ.i++; x = scById(SCQ.ids[SCQ.i]); }
    if (!x && SCQ.cur) {
      const cur = scById(SCQ.cur);
      const aid = cur ? cur[2] : null;
      let pool = aid ? SCI.filter((y) => y[2] === aid && String(y[1]) !== String(SCQ.cur)) : [];
      if (pool.length < 3 && aid) {
        const sec = SECTIONS.find((z) => z.artists.includes(aid));
        if (sec) { const set = new Set(sec.artists); pool = SCI.filter((y) => set.has(y[2]) && String(y[1]) !== String(SCQ.cur)); }
      }
      if (!pool.length) pool = SCI;
      x = pool[Math.floor(Math.random() * pool.length)];
      SCQ.ids = [x[1]]; SCQ.i = 0;
    }
    if (!x) return;
    SCQ.cur = x[1];
    scOpenUrl('https://api.soundcloud.com/tracks/' + x[1], x[0]);
  }
  window.__agn = { scAutoNext, SCQ, get S() { return S; }, next: (a) => next(a) };
  function scClose() {
    const wrap = $('#scwrap'); const fr = $('#scframe');
    try { if (SCW.w) SCW.w.pause(); } catch (e) {}
    SCW.playing = false; fr.src = 'about:blank'; wrap.hidden = true; nativeSync();
  }


  // ---- SoundCloud track index (metadata only, played via official widget) ----
  const SCI = window.SCI || [];
  const scRow = (x) => `<div class="song"><span class="idx">☁</span><span class="t" data-scid="${x[1]}" data-sct="${x[0].replace(/"/g, '&quot;').replace(/</g, '&lt;')}" style="cursor:pointer"><b>${x[0].replace(/</g, '&lt;')}</b><small>${A[x[2]] ? A[x[2]].name : ''} · SoundCloud</small></span></div>`;
  function scSearch(nq) {
    const out = []; const words = nq.split(' ').filter(Boolean);
    for (const x of SCI) { const hay = norm(x[0] + ' ' + (A[x[2]] ? A[x[2]].name : '') + ' ' + (x[3] || []).map((e) => (A[e] ? A[e].name : '')).join(' ')); if (words.every((w) => hay.includes(w))) { out.push(x); if (out.length >= 80) break; } }
    return out;
  }
  const SCN = {}; SCI.forEach((x) => { SCN[x[2]] = (SCN[x[2]] || 0) + 1; (x[3] || []).forEach((e) => { SCN[e] = (SCN[e] || 0) + 1; }); });
  function scOfArtist(aid) { return SCI.filter((x) => x[2] === aid || (x[3] && x[3].includes(aid))).slice(0, aid === 'dj-mixes' ? 400 : 200); }
  // ---- paste any SoundCloud link ----
  const SCH = { get: () => { try { return JSON.parse(localStorage.getItem('agn_sc') || '[]'); } catch (e) { return []; } }, set: (v) => localStorage.setItem('agn_sc', JSON.stringify(v.slice(0, 100))) };
  function scValid(u) { try { const x = new URL(u); return /(^|\.)soundcloud\.com$/.test(x.hostname) && x.pathname.length > 1; } catch (e) { return false; } }
  function scName(u) { try { return decodeURIComponent(new URL(u).pathname.replace(/^\//, '').replace(/\//g, ' · ')); } catch (e) { return u; } }
  function scView() {
    const h = SCH.get();
    const row = (x, i) => `<div class="song"><span class="idx">${x.fav ? '★' : '♪'}</span><span class="t" data-scplay="${i}" style="cursor:pointer"><b>${x.title.replace(/</g, '&lt;')}</b><small>${x.url.replace(/</g, '&lt;')}</small></span><button class="like${x.fav ? ' on' : ''}" data-scfav="${i}" aria-label="مفضلة">${x.fav ? '♥' : '♡'}</button><button class="like" data-scdel="${i}" aria-label="حذف">✕</button></div>`;
    const favs = h.map((x, i) => [x, i]).filter(([x]) => x.fav), rest = h.map((x, i) => [x, i]).filter(([x]) => !x.fav);
    return `<div class="h-row"><h2>ساوند كلاود: الصق أي رابط</h2></div>
      <form id="scform" style="display:flex;gap:8px;padding:0 16px 8px"><input id="scurl" type="url" inputmode="url" placeholder="https://soundcloud.com/..." style="flex:1;padding:12px;border-radius:12px;background:var(--bg3);color:var(--ink);border:1px solid var(--line);direction:ltr"><button class="btn btn-primary" type="submit">▶ تشغيل</button></form>
      <div class="meta" style="padding:0 16px 12px;line-height:1.7">الصق رابط أغنية أو قائمة أو فنان من SoundCloud (من تطبيق ساوند كلاود: مشاركة ثم نسخ الرابط). بيشتغل بالمشغّل الرسمي. السجل والمفضلة محفوظين على جهازك بس.</div>
      ${favs.length ? `<div class="h-row"><h2>المفضلة</h2></div><div class="songs">${favs.map(([x, i]) => row(x, i)).join('')}</div>` : ''}
      <div class="h-row"><h2>آخر ما شغّلت</h2><span class="more">${rest.length}</span></div>
      <div class="songs">${rest.map(([x, i]) => row(x, i)).join('') || '<div class="empty">لسه مفيش حاجة.</div>'}</div>`;
  }
  function scToast(m) { const t = document.getElementById('toast'); t.textContent = m; t.hidden = false; setTimeout(() => { t.hidden = true; }, 2500); }
  function scPlayLink(u) {
    u = (u || '').trim();
    if (!scValid(u)) { scToast('الرابط لازم يكون من soundcloud.com'); return; }
    const url = u.split('?')[0]; const h = SCH.get().filter((x) => x.url !== url);
    const old = SCH.get().find((x) => x.url === url);
    h.unshift({ url, title: scName(url), fav: old ? old.fav : false }); SCH.set(h);
    scOpenUrl(url, scName(url)); if (location.hash.startsWith('#/sc')) render();
  }
  // ---- native background keep-alive (Android app wrapper) ----
  const NATIVE = (typeof window.AghanynaNative !== 'undefined') ? window.AghanynaNative : null;
  let nativeKey = '';
  function nativeSync() {
    if (!NATIVE) return;
    const scOn = SCW.playing;
    const on = scOn || (S.mode === 'audio' && S.current && S.current.src);
    const T = scOn ? SCW.title : (S.current && S.current.title) || '', AR = scOn ? 'SoundCloud' : (S.current && S.current.artist) || '', PL = scOn ? true : !!S.playing;
    const key = on ? ('on|' + T + '|' + AR + '|' + (PL ? 1 : 0)) : 'off';
    if (key === nativeKey) return;
    nativeKey = key;
    try {
      if (on) {
        if (NATIVE.sync) NATIVE.sync(T, AR, PL);
        else if (PL) NATIVE.start(T, AR);
        else NATIVE.stop();
      } else NATIVE.stop();
    } catch (e) { nativeKey = ''; }
  }
  window.__agnCmd = function (c) {
    try {
      if (SCW.playing || (SCW.w && c === 'toggle')) { if (c === 'toggle' || c === 'stop') { SCW.w.toggle(); } return; }
      const b = document.getElementById('p-play');
      if (!b) return;
      if (c === 'toggle') b.click();
      else if (c === 'stop' && S.playing) b.click();
      else if (c === 'next') next();
      else if (c === 'prev') prev();
    } catch (e) {}
  };

  // ---------- جهازي: audio files from the phone ----------
  const LOC = { items: [], artist: '', base: '', n: 0 };
  const unk = 'فنان غير معروف';
  function locLoad() {
    if (!(NATIVE && NATIVE.localList)) return;
    try {
      LOC.base = NATIVE.localBase() || '';
      const raw = JSON.parse(NATIVE.localList() || '[]');
      LOC.items = raw.map((o) => ({
        vid: 'loc-' + o.id, id: o.id, title: o.title, artist: o.artist, album: o.album || '', dur: o.dur || 0,
        src: LOC.base + '/f/' + o.id, art: o.art ? LOC.base + '/c/' + o.id : '', aid: null, local: true
      }));
    } catch (e) {}
  }
  locLoad();
  window.__agnLocalChanged = function (n) {
    locLoad();
    if (/^#\/device/.test(location.hash)) render();
    const t = document.getElementById('toast');
    if (t) { t.textContent = n ? ('اتضاف ' + n + ' أغنية') : 'مفيش أغاني جديدة'; t.hidden = false; setTimeout(() => { t.hidden = true; }, 2600); }
  };
  function locFiltered() {
    return LOC.artist ? LOC.items.filter((x) => x.artist === LOC.artist) : LOC.items.slice();
  }
  const NOART = 'data:image/svg+xml;utf8,' + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' fill='#2a2326'/><text x='32' y='44' font-size='34' text-anchor='middle' fill='#ff8a5c'>♪</text></svg>");
  const artOf = (s) => (s && (s.art || (A[s.aid] && A[s.aid].photo))) || NOART;
  function resolveLike(l) {
    if (!l.loc) return l;
    return LOC.items.find((x) => x.id === l.loc) || null;
  }
  const likeEntry = (s) => (s.local ? { vid: s.vid, title: s.title, artist: s.artist, aid: null, loc: s.id } : { vid: s.vid, title: s.title, artist: s.artist, aid: s.aid });
  function deviceView() {
    const native = !!(NATIVE && NATIVE.localPick);
    const items = locFiltered();
    const artists = Array.from(new Set(LOC.items.map((x) => x.artist))).sort((a, b) => a.localeCompare(b, 'ar'));
    const pick = native
      ? `<button class="btn btn-primary" data-locpick="1">＋ أضف أغاني من الموبايل</button>`
      : `<label class="btn btn-primary filebtn">＋ اختار ملفات صوت<input id="locfile" type="file" accept="audio/*" multiple hidden></label>`;
    if (!LOC.items.length) {
      return `<div class="h-row"><h2>جهازي</h2></div>
        <div class="empty">شغّل أغانيك المخزنة على الموبايل، لأي مطرب.<br>اختار ملفات mp3 أو أي صوت، وهتفضل في المكتبة${native ? ' وتشتغل والشاشة مقفولة' : ' (في المتصفح لحد ما تقفل الصفحة؛ التطبيق بيحفظها)'}.</div>
        <div class="actions" style="justify-content:center">${pick}</div>`;
    }
    return `<div class="h-row"><h2>جهازي</h2><span class="more">${LOC.items.length} أغنية · ${artists.length} فنان</span></div>
      <div class="actions">
        ${pick}
        <button class="btn btn-ghost" data-locall="1">▶ تشغيل ${LOC.artist ? 'الفنان' : 'الكل'}</button>
        <button class="btn btn-ghost" data-locshuffle="1">⤨ عشوائي</button>
      </div>
      <div class="chips"><button class="chip${LOC.artist ? '' : ' on'}" data-locf="">الكل</button>${artists.map((a) => `<button class="chip${LOC.artist === a ? ' on' : ''}" data-locf="${a.replace(/"/g, '&quot;')}">${a}</button>`).join('')}</div>
      <div class="songs">${items.map((s, i) => `<div class="song${S.current && S.current.vid === s.vid ? ' active' : ''}" data-loc="${s.id}">
        <span class="idx">${S.current && S.current.vid === s.vid && S.playing ? '♪' : i + 1}</span>
        <span class="t"><b>${s.title}</b><small>${s.artist}${s.dur ? ' · ' + fmt(s.dur) : ''}</small></span>
        <button class="like${isLiked(s.vid) ? ' on' : ''}" data-loclike="${s.id}" aria-label="مفضلة">${isLiked(s.vid) ? '♥' : '♡'}</button>
        ${native ? `<button class="like" data-locdel="${s.id}" aria-label="شيل من القائمة">×</button>` : ''}
      </div>`).join('')}</div>`;
  }
  document.addEventListener('change', (e) => {
    const f = e.target.closest('#locfile');
    if (!f) return;
    Array.from(f.files || []).forEach((file) => {
      const id = 'b' + (++LOC.n) + '_' + file.size;
      if (LOC.items.some((x) => x.id === id)) return;
      LOC.items.push({ vid: 'loc-' + id, id, title: file.name.replace(/\.[A-Za-z0-9]{2,4}$/, '').replace(/_/g, ' '), artist: unk, album: '', dur: 0,
        src: URL.createObjectURL(file), art: '', aid: null, local: true });
    });
    render();
  });

  const songOf = (aid, i) => {
    const a = A[aid]; if (!a || !a.songs || !a.songs[i]) return null;
    const s = a.songs[i];
    return { vid: s.vid, raw: s.raw, title: s.title, artist: a.name, aid,
             src: s.src || null, credit: s.credit || null, license: s.license || null,
             licenseUrl: s.licenseUrl || null, page: s.page || null, live: !!s.live };
  };
  const isLiked = (vid) => store.likes.some((x) => x.vid === vid);

  // ---------- views ----------
  function home() {
    const songs = allIds.reduce((n, id) => n + (A[id].songs || []).length, 0);
    const top = allIds.slice().sort((x, y) => (A[y].songs || []).length - (A[x].songs || []).length).slice(0, 24);
    return `
      <section class="hero">
        <h1>أغانينا</h1>
        <p>مكتبة أغاني عربية: اختار قسم، ادخل على المطرب، وشغّل اللي انت عايزه.</p>
        <div class="stats"><span><b>${songs.toLocaleString('ar-EG')}</b> أغنية</span><span><b>${allIds.length}</b> مطرب</span><span><b>${SECTIONS.length}</b> أقسام</span></div>
      </section>
      ${NB ? `<a class="devcard" data-natoggle="1"><b>🔊 المشغل الداخلي: ${natOn() ? 'شغال' : 'مقفول'}</b><small>بيشغل الراديو والأغاني الحرة بمشغل أندرويد نفسه (احتياطي للخلفية). اضغط للتبديل</small></a>` : ''}
      <a class="devcard" href="#/sc"><b>☁ ساوند كلاود: الصق أي رابط</b><small>شغّل أي أغنية أو قائمة من SoundCloud في الخلفية</small></a>
      <a class="devcard" href="#/device"><b>📱 جهازي</b><small>شغّل الأغاني المخزنة على موبايلك${LOC.items.length ? ' · ' + LOC.items.length + ' أغنية' : ''}</small></a>
      <div class="h-row"><h2>الأقسام</h2></div>
      <div class="cards">
        ${SECTIONS.map((s) => `<a class="card" href="#/s/${s.id}" style="--c:${s.color || '#ffb35c'}"><b>${s.name}</b><small>${s.artists.length} ${s.unit || 'مطرب'}</small></a>`).join('')}
      </div>
      <div class="h-row"><h2>مطربين مختارين</h2></div>
      <div class="strip">${top.map((id) => circle(id)).join('')}</div>
    `;
  }

  function circle(id) {
    const a = A[id];
    const img = a.photo ? `<img loading="lazy" src="${a.photo}" alt="" onerror="this.outerHTML='<div class=&quot;ph&quot; style=&quot;display:grid;place-items:center;font-size:34px;font-weight:700;color:#20120f;background:linear-gradient(135deg,var(--accent),var(--accent2))&quot;>'+(this.dataset.n||'?')+'</div>'" data-n="${(a.name || '?').trim().charAt(0)}">` : `<div class="ph" style="display:grid;place-items:center;font-size:34px;font-weight:700;color:#20120f;background:linear-gradient(135deg,var(--accent),var(--accent2))">${(a.name || '?').trim().charAt(0)}</div>`;
    const n = SCN[id] || 0;
    return `<a class="acircle" href="#/a/${id}">${img}${n ? `<i class="scb">☁ ${n}</i>` : ''}<span>${a.name}</span></a>`;
  }

  const RAD = { type: '', cc: '' };
  const RTYPES = { music: 'أغاني ومنوعات', local: 'إذاعات محلية', news: 'أخبار وحوارات', relig: 'دينية' };
  const CNAMES = { EG: 'مصر', SA: 'السعودية', AE: 'الإمارات', KW: 'الكويت', QA: 'قطر', BH: 'البحرين', OM: 'عُمان', JO: 'الأردن', LB: 'لبنان', SY: 'سوريا', IQ: 'العراق', PS: 'فلسطين', YE: 'اليمن', LY: 'ليبيا', TN: 'تونس', DZ: 'الجزائر', MA: 'المغرب', SD: 'السودان', INT: 'دولية' };
  function radioView(s) {
    const all = s.artists.filter((id) => A[id]);
    const types = Object.keys(RTYPES).filter((t) => all.some((id) => A[id].rtype === t));
    const ccs = Object.keys(CNAMES).filter((c) => all.some((id) => A[id].cc === c));
    const list = all.filter((id) => (!RAD.type || A[id].rtype === RAD.type) && (!RAD.cc || A[id].cc === RAD.cc));
    const chip = (k, v, label, on) => `<button class="chip${on ? ' on' : ''}" data-rad${k}="${v}">${label}</button>`;
    const groups = {};
    list.forEach((id) => { (groups[A[id].cc] = groups[A[id].cc] || []).push(id); });
    const body = Object.keys(CNAMES).filter((c) => groups[c]).map((c) => `
      <div class="h-row"><h2>${CNAMES[c]}</h2><span class="more">${groups[c].length} محطة</span></div>
      <div class="agrid">${groups[c].map((id) => circle(id)).join('')}</div>`).join('');
    return `<div class="h-row"><h2>${s.name}</h2><span class="more">${list.length} محطة</span></div>
      <div class="chips">${chip('type', '', 'كل الأنواع', !RAD.type)}${types.map((t) => chip('type', t, RTYPES[t], RAD.type === t)).join('')}</div>
      <div class="chips">${chip('cc', '', 'كل الدول', !RAD.cc)}${ccs.map((c) => chip('cc', c, CNAMES[c], RAD.cc === c)).join('')}</div>
      ${body || '<div class="empty">مفيش محطات بالفلتر ده.</div>'}`;
  }

  function sectionView(sid, tab) {
    const s = SECTIONS.find((x) => x.id === sid);
    if (!s) return `<div class="empty">القسم مش موجود.</div>`;
    if (sid === 'radio') return radioView(s);
    const set = new Set(s.artists);
    const scl = SCI.filter((x) => set.has(x[2]) || (x[3] && x[3].some((e) => set.has(e))));
    const tabs = scl.length ? `<div class="chips"><a class="chip${tab === 'sc' ? '' : ' on'}" style="text-decoration:none" href="#/s/${sid}">المطربين (${s.artists.length})</a><a class="chip${tab === 'sc' ? ' on' : ''}" style="text-decoration:none" href="#/s/${sid}?t=sc">☁ ساوند كلاود (${scl.length})</a></div>` : '';
    if (tab === 'sc' && scl.length) {
      return `<div class="h-row"><h2>${s.name}</h2><span class="more">ساوند كلاود</span></div>${tabs}
      <div class="songs">${scl.slice(0, 400).map(scRow).join('')}</div>${scl.length > 400 ? `<div class="meta" style="padding:12px 16px">أول 400 من ${scl.length}. ادخل على المطرب أو دوّر باسمه لباقي الأغاني.</div>` : ''}`;
    }
    return `
      <div class="h-row"><h2>${s.name}</h2><span class="more">${s.artists.length} ${s.unit || 'مطرب'}</span></div>${tabs}
      <div class="agrid">${s.artists.map((id) => circle(id)).join('')}</div>`;
  }

  function artistView(aid, tab) {
    const a = A[aid];
    if (!a) return `<div class="empty">المطرب مش موجود.</div>`;
    const songs = (a.songs || []).map((_, i) => songRow(aid, i)).join('');
    const scr = scOfArtist(aid);
    const hasYt = (a.songs || []).length > 0 && !a.sc;
    const showSc = scr.length && (tab === 'sc' || !hasYt);
    const tabs = scr.length ? `<div class="chips" style="padding:8px 16px">${hasYt ? `<a class="chip${showSc ? '' : ' on'}" style="text-decoration:none" href="#/a/${aid}">الأغاني (${a.songs.length})</a>` : ''}<a class="chip${showSc ? ' on' : ''}" style="text-decoration:none" href="#/a/${aid}?t=sc">☁ ساوند كلاود (${scr.length})</a></div>` : '';
    if (tab === 'sc' && hasYt) {
      return `<div class="artist-hero">${a.photo ? `<img src="${a.photo}" alt="${a.name}">` : '<div class="ph"></div>'}<div><h1>${a.name}</h1><div class="meta">${scr.length} أغنية على ساوند كلاود</div></div></div>${tabs}<div class="songs">${scr.map(scRow).join('')}</div>`;
    }
    return `
      <div class="artist-hero">
        ${a.photo ? `<img src="${a.photo}" alt="${a.name}">` : '<div class="ph"></div>'}
        <div><h1>${a.name}</h1><div class="meta">${a.sc ? 'SoundCloud' : (a.songs || []).length + ' أغنية'}</div></div>
      </div>
      ${tabs}
      ${a.sc ? `<div class="actions"><button class="btn btn-primary" data-sc="${aid}">▶ تشغيل على ساوند كلاود</button></div>
      <div class="meta" style="padding:8px 16px;line-height:1.7">التشغيل عن طريق مشغّل SoundCloud الرسمي (بيشتغل في الخلفية). الأغاني ملك أصحابها على <a href="${a.sc}" target="_blank" rel="noopener">SoundCloud</a>، ومش كلها بتتيح التشغيل.</div>` : `<div class="actions">
        <button class="btn btn-primary" data-playall="${aid}">▶ تشغيل الكل</button>
        <button class="btn btn-ghost" data-shuffle="${aid}">⤨ عشوائي</button>
      </div>`}
      ${hasYt ? '' : (() => { const r = scOfArtist(aid); return r.length ? `<div class="h-row"><h2>على ساوند كلاود</h2><span class="more">${r.length} أغنية</span></div><div class="songs">${r.map(scRow).join('')}</div>` : ''; })()}
      ${a.sc ? '' : `<div class="songs">${songs || '<div class="empty">مفيش أغاني متاحة.</div>'}</div>`}`;
  }

  function songRow(aid, i) {
    const s = songOf(aid, i);
    const on = S.current && S.current.vid === s.vid;
    return `<div class="song${on ? ' active' : ''}" data-a="${aid}" data-i="${i}">
      <span class="idx">${on && S.playing ? '♪' : i + 1}</span>
      <span class="t"><b>${s.title}</b><small>${s.artist}${s.live ? ' · <span class="cc">LIVE</span>' : (s.license ? ' · <span class="cc">CC</span>' : (s.src ? '' : ' · <span class="cc" style="opacity:.75">▶ يوتيوب</span>'))}</small></span>
      <button class="like${isLiked(s.vid) ? ' on' : ''}" data-like="${s.vid}" data-a="${aid}" data-i="${i}" aria-label="مفضلة">${isLiked(s.vid) ? '♥' : '♡'}</button>
    </div>`;
  }

  function libraryView() {
    const likes = store.likes;
    if (!likes.length) return `<div class="h-row"><h2>مكتبتي</h2></div><div class="empty">لسه مفيش أغاني في المفضلة.<br>دوس على القلب جنب أي أغنية.</div>`;
    return `<div class="h-row"><h2>مكتبتي</h2><span class="more">${likes.length} أغنية</span></div>
      <div class="actions"><button class="btn btn-primary" data-playlikes="1">▶ تشغيل المفضلة</button></div>
      <div class="songs">${likes.map((s, i) => `<div class="song" data-liked="${i}">
        <span class="idx">${i + 1}</span>
        <span class="t"><b>${s.title}</b><small>${s.artist}</small></span>
        <button class="like on" data-unlike="${s.vid}" aria-label="شيل من المفضلة">♥</button>
      </div>`).join('')}</div>`;
  }

  function searchView(q) {
    const nq = norm(q);
    if (!nq) return `<div class="empty">اكتب اسم مطرب أو أغنية.</div>`;
    const arts = allIds.filter((id) => norm(A[id].name).includes(nq) || (A[id].alt && norm(A[id].alt).includes(nq))).slice(0, 48);
    const hits = [];
    for (const id of allIds) {
      const a = A[id];
      (a.songs || []).forEach((s, i) => {
        if (hits.length < 80 && norm(s.title).includes(nq)) hits.push({ aid: id, i });
      });
    }
    return `
      ${arts.length ? `<div class="h-row"><h2>مطربين</h2></div><div class="agrid">${arts.map((id) => circle(id)).join('')}</div>` : ''}
      <div class="h-row"><h2>أغاني</h2><span class="more">${hits.length} نتيجة</span></div>
      <div class="songs">${hits.map((h) => songRow(h.aid, h.i)).join('') || '<div class="empty">مفيش نتيجة بالأغنية دي. جرّب اسم المطرب.</div>'}</div>
      ${(() => { const r = scSearch(nq); return r.length ? `<div class="h-row"><h2>من ساوند كلاود</h2><span class="more">${r.length} نتيجة</span></div><div class="songs">${r.map(scRow).join('')}</div>` : ''; })()}
      <div class="meta" style="padding:12px 16px"><a href="#/sc">مش لاقي؟ الصق رابط من ساوند كلاود</a></div>`;
  }

  // ---------- render ----------
  function render() {
    const h = location.hash.replace(/^#\/?/, '') || 'home';
    const [path, qs] = h.split('?');
    const parts = path.split('/');
    let html = '';
    if (parts[0] === 's') html = sectionView(parts[1], new URLSearchParams(qs || '').get('t'));
    else if (parts[0] === 'a') html = artistView(parts[1], new URLSearchParams(qs || '').get('t'));
    else if (parts[0] === 'library') html = libraryView();
    else if (parts[0] === 'device') html = deviceView();
    else if (parts[0] === 'sc') html = scView();
    else if (parts[0] === 'search') html = searchView(new URLSearchParams(qs || '').get('q') || '');
    else html = home();
    view.innerHTML = html;
    $('#nav-library').classList.toggle('active', parts[0] === 'library');
    const nd = $('#nav-device'); if (nd) nd.classList.toggle('active', parts[0] === 'device');
    window.scrollTo(0, 0);
  }

  // ---------- youtube ----------
  window.onYouTubeIframeAPIReady = function () {
    S.yt = new YT.Player('ytplayer', {
      width: 200, height: 200, videoId: '',
      playerVars: { autoplay: 0, controls: 1, rel: 0, modestbranding: 1, playsinline: 1, origin: location.origin },
      events: {
        onReady: () => { S.ytReady = true; },
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.ENDED) next(true);
          if (e.data === YT.PlayerState.PLAYING) { S.playing = true; paint(); }
          if (e.data === YT.PlayerState.PAUSED) { S.playing = false; paint(); }
        },
        onError: () => { setTimeout(next, 800); }
      }
    });
  };

  function playQueue(list, idx) {
    if (!list.length) return;
    S.queue = list; S.qi = idx; load();
  }
  function load() {
    const s = S.queue[S.qi];
    if (!s) return;
    if (SCW.playing && SCW.w) { try { SCW.w.pause(); } catch (e) {} SCW.playing = false; }
    S.current = s;
    S.dragging = false;
    document.querySelectorAll('[data-cur]').forEach((el) => { el.textContent = '0:00'; });
    document.querySelectorAll('[data-dur]').forEach((el) => { el.textContent = '0:00'; });
    if (s.src) {
      S.mode = 'audio';
      if (s.live) document.querySelectorAll('[data-dur]').forEach((el) => { el.textContent = 'مباشر'; });
      ytwrap.hidden = true;
      if (S.yt && S.ytReady && S.yt.stopVideo) { try { S.yt.stopVideo(); } catch (e) {} }
      if (S.audio) { setAudioSrc(s.src); }
    } else {
      S.mode = 'yt';
      if (S.audio) { S.audio.pause(); S.audio.removeAttribute('src'); }
      ytwrap.hidden = false;
      setYtBig(false);
      syncDockBtn();
      if (S.yt && S.ytReady) { S.yt.loadVideoById(s.vid); S.yt.playVideo(); }
      else setTimeout(() => { if (S.yt && S.ytReady) { S.yt.loadVideoById(s.vid); S.yt.playVideo(); } }, 900);
    }
    S.playing = false; // set true only when the player reports it started
    paint(); render();
  }

  function miniSize() { return innerWidth <= 560 ? 88 : (innerWidth >= 820 ? 180 : 160); }

  function syncDockBtn() {
    const label = ytwrap.hidden ? 'إظهار الفيديو'
      : (ytwrap.classList.contains('big') ? 'تصغير الفيديو' : 'تكبير الفيديو');
    const b = document.querySelector('[data-dock]');
    if (b) b.textContent = '▣ ' + label;
    const v = document.getElementById('ytbtn');
    if (v) { v.title = label; v.setAttribute('aria-label', label); }
  }

  function setYtBig(big) {
    if (!ytwrap) return;
    ytwrap.classList.toggle('big', !!big);
    try {
      const m = miniSize();
      if (S.yt && S.yt.setSize) S.yt.setSize(big ? Math.min(420, innerWidth - 40) : m, big ? Math.min(236, Math.round((innerWidth - 40) * 0.5625)) : m);
    } catch (e) {}
    syncDockBtn();
  }

  function next(auto) {
    if (!S.queue.length) return;
    if (auto === true && S.qi + 1 >= S.queue.length && S.current && !S.current.live) {
      // end of the list: move on to another artist from the same section instead of repeating
      const aid = S.current.aid;
      const sec = SECTIONS.find((z) => z.artists.includes(aid) && z.id !== 'radio');
      const cands = sec ? sec.artists.filter((id) => id !== aid && A[id] && (A[id].songs || []).length > 1 && !A[id].sc) : [];
      if (cands.length) {
        const nid = cands[Math.floor(Math.random() * cands.length)];
        const list = A[nid].songs.map((_, k) => songOf(nid, k)).filter(Boolean);
        S.queue = list; S.qi = Math.floor(Math.random() * list.length); load(); return;
      }
    }
    S.qi = (S.qi + 1) % S.queue.length; load();
  }
  function prev() {
    if (!S.queue.length) return;
    S.qi = (S.qi - 1 + S.queue.length) % S.queue.length; load();
  }
  function toggle() {
    if (S.mode === 'audio') {
      if (!S.audio) return;
      if (S.audio.paused) { S.audio.play().catch(() => {}); S.playing = true; }
      else { S.audio.pause(); S.playing = false; }
      paint(); return;
    }
    if (!S.yt) return;
    const st = S.yt.getPlayerState ? S.yt.getPlayerState() : (S.playing ? 1 : 2);
    if (st === 1) { S.yt.pauseVideo(); S.playing = false; } else { S.yt.playVideo(); S.playing = true; }
    paint();
  }

  function paint() {
    if (!S.current) { player.hidden = true; nativeSync(); return; }
    player.hidden = false;
    const s = S.current;
    const art = artOf(s);
    $('#p-img').src = art; $('#p-img').alt = s.artist;
    $('#p-title').textContent = s.title;
    $('#p-artist').textContent = s.artist;
    $('#p-play').textContent = S.playing ? '❚❚' : '▶';
    const lb = $('#p-like');
    if (lb) { lb.classList.toggle('on', isLiked(s.vid)); lb.textContent = isLiked(s.vid) ? '♥' : '♡'; }
    nativeSync();
  }
  // ---------- seek / time ----------
  function dur() {
    if (S.mode === 'audio') { const d0 = S.audio && S.audio.duration; return (d0 && isFinite(d0)) ? d0 : 0; }
    return (S.yt && S.ytReady && S.yt.getDuration) ? (S.yt.getDuration() || 0) : 0;
  }
  function cur() {
    if (S.mode === 'audio') return (S.audio && S.audio.currentTime) || 0;
    return (S.yt && S.ytReady && S.yt.getCurrentTime) ? (S.yt.getCurrentTime() || 0) : 0;
  }
  function fmt(s) {
    s = Math.max(0, Math.round(s || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function syncSeek(t, d) {
    const pct = d ? Math.max(0, Math.min(100, (t / d) * 100)) : 0;
    document.querySelectorAll('.seek').forEach((el) => {
      if (!(el === document.activeElement && S.dragging)) el.value = d ? Math.round(pct * 10) : 0;
      el.style.background = 'linear-gradient(to right, #ff8a5c ' + pct.toFixed(1) + '%, rgba(255,255,255,.16) ' + pct.toFixed(1) + '%)';
    });
    document.querySelectorAll('[data-cur]').forEach((el) => { el.textContent = fmt(t); });
    document.querySelectorAll('[data-dur]').forEach((el) => { el.textContent = fmt(d); });
  }
  function seekTo(t) {
    const d = dur();
    if (!d) return;
    t = Math.min(Math.max(0, t), Math.max(0, d - 0.6));
    if (S.mode === 'audio') { if (S.audio) S.audio.currentTime = t; }
    else if (S.yt && S.ytReady && S.yt.seekTo) S.yt.seekTo(t, true);
    S.dragging = false;
    syncSeek(t, d);
  }
  function seekBy(delta) { seekTo(cur() + delta); }
  function tick() {
    const d = dur();
    if (!d) return;
    if (S.dragging) { document.querySelectorAll('[data-dur]').forEach((el) => { el.textContent = fmt(d); }); return; }
    syncSeek(cur(), d);
  }

  // ---------- queue sheet ----------
  function openSheet(kind) {
    const body = $('#sheet-body');
    if (kind === 'queue') {
      body.innerHTML = `<h3>قائمة التشغيل</h3><div class="songs">${S.queue.map((s, i) => `
        <div class="song${i === S.qi ? ' active' : ''}" data-qjump="${i}">
          <span class="idx">${i === S.qi ? '♪' : i + 1}</span>
          <span class="t"><b>${s.title}</b><small>${s.artist}</small></span>
        </div>`).join('') || '<div class="empty">مفيش حاجة في القائمة.</div>'}</div>`;
    } else if (kind === 'full') {
      const s = S.current;
      if (!s) return;
      const liked = isLiked(s.vid);
      body.innerHTML = `<h3>بيتشغّل دلوقتي</h3>
        <img class="bigart" src="${artOf(s)}" alt="${s.artist}">
        <div class="fp-title">${s.title}</div>
        <div class="fp-artist">${s.artist}</div>
        ${s.license ? `<div class="fp-credit">${s.live ? '📻 بث مباشر رسمي' : '🎵 من مكتبتنا'} · ${s.page ? `<a href="${s.page}" target="_blank" rel="noopener">${s.credit || s.artist}</a>` : (s.credit || s.artist)} · <a href="${s.licenseUrl}" target="_blank" rel="noopener">${s.license}</a></div>` : ''}
        <div class="p-seek fp-seek">
          <span data-cur>${fmt(S.yt && S.yt.getCurrentTime ? S.yt.getCurrentTime() : 0)}</span>
          <input class="seek" type="range" min="0" max="1000" value="0" step="1" aria-label="موضع التشغيل">
          <span data-dur>${fmt(dur())}</span>
        </div>
        <div class="fp-controls">
          <button class="pbtn" data-prev="1" aria-label="السابق">⏮</button>
          <button class="pbtn pbtn-skip" data-seek="-10" aria-label="ارجع ١٠ ثواني">↺10</button>
          <button class="pbtn pbtn-main" data-toggle="1" aria-label="تشغيل/إيقاف">${S.playing ? '❚❚' : '▶'}</button>
          <button class="pbtn pbtn-skip" data-seek="10" aria-label="قدّم ١٠ ثواني">10↻</button>
          <button class="pbtn" data-next="1" aria-label="التالي">⏭</button>
        </div>
        <div class="actions">
          <button class="btn btn-ghost" data-likefull="1">${liked ? '♥ في المفضلة' : '♡ أضف للمفضلة'}</button>
          ${s.src ? '' : `<button class="btn btn-ghost" data-dock="1">▣ ${ytwrap.hidden ? 'إظهار الفيديو' : 'إخفاء الفيديو'}</button>`}
        </div>
        <div class="h-row"><h2>بعد كده في القائمة</h2></div>
        <div class="songs">${S.queue.slice(S.qi + 1, S.qi + 6).map((q, k) => `
          <div class="song" data-qjump="${S.qi + 1 + k}">
            <span class="idx">${k + 1}</span>
            <span class="t"><b>${q.title}</b><small>${q.artist}</small></span>
          </div>`).join('') || '<div class="empty">آخر أغنية في القائمة.</div>'}</div>`;
    }
    sheet.hidden = false;
  }

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-natoggle],[data-a],[data-radtype],[data-radcc],[data-loc],[data-locpick],[data-locf],[data-locall],[data-locshuffle],[data-loclike],[data-locdel],[data-sc],[data-scid],[data-scplay],[data-scfav],[data-scdel],[data-playall],[data-shuffle],[data-playlikes],[data-qjump],[data-liked],[data-unlike],[data-toggle],[data-next],[data-prev],[data-seek],[data-dock],[data-likefull],.pbtn,.p-art');
    if (!t) return;

    if (t.matches('.p-art')) { openSheet('full'); return; }
    if (t.id === 'p-play') { toggle(); return; }
    if (t.id === 'p-next') { next(); return; }
    if (t.id === 'p-prev') { prev(); return; }
    if (t.id === 'p-queue') { openSheet('queue'); return; }
    if (t.id === 'p-like') {
      const s = S.current; if (!s) return;
      const likes = store.likes, i = likes.findIndex((x) => x.vid === s.vid);
      if (i >= 0) likes.splice(i, 1); else likes.unshift(likeEntry(s));
      store.likes = likes; paint(); render(); return;
    }
    if (t.dataset.like) {
      e.stopPropagation();
      const s = songOf(t.dataset.a, +t.dataset.i);
      const likes = store.likes, i = likes.findIndex((x) => x.vid === s.vid);
      if (i >= 0) likes.splice(i, 1); else likes.unshift(likeEntry(s));
      store.likes = likes; render(); return;
    }
    if (t.dataset.unlike) {
      store.likes = store.likes.filter((x) => x.vid !== t.dataset.unlike); render(); return;
    }
    if (t.dataset.playall) {
      const a = A[t.dataset.playall];
      playQueue((a.songs || []).map((_, i) => songOf(t.dataset.playall, i)).filter(Boolean), 0); return;
    }
    if (t.dataset.shuffle) {
      const a = A[t.dataset.shuffle];
      const list = (a.songs || []).map((_, i) => songOf(t.dataset.shuffle, i)).filter(Boolean);
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      playQueue(list, 0); return;
    }
    if (t.dataset.playlikes) {
      playQueue(store.likes.map(resolveLike).filter(Boolean), 0); return;
    }
    if (t.dataset.liked) {
      const l = store.likes.map((x) => ({ x, r: resolveLike(x) }));
      const list = l.filter((o) => o.r).map((o) => o.r);
      const pos = list.indexOf(l[+t.dataset.liked].r);
      if (pos >= 0) playQueue(list, pos); return;
    }
    if (t.dataset.radtype !== undefined) { RAD.type = t.dataset.radtype; render(); return; }
    if (t.dataset.radcc !== undefined) { RAD.cc = t.dataset.radcc; render(); return; }
    if (t.dataset.locpick) { try { NATIVE.localPick(); } catch (er) {} return; }
    if (t.dataset.locf !== undefined) { LOC.artist = t.dataset.locf; render(); return; }
    if (t.dataset.locall) { playQueue(locFiltered(), 0); return; }
    if (t.dataset.locshuffle) {
      const list = locFiltered();
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      playQueue(list, 0); return;
    }
    if (t.dataset.loclike) {
      e.stopPropagation();
      const s = LOC.items.find((x) => x.id === t.dataset.loclike); if (!s) return;
      const likes = store.likes, i = likes.findIndex((x) => x.vid === s.vid);
      if (i >= 0) likes.splice(i, 1); else likes.unshift(likeEntry(s));
      store.likes = likes; render(); return;
    }
    if (t.dataset.locdel) {
      e.stopPropagation();
      try { NATIVE.localRemove(t.dataset.locdel); } catch (er) {}
      locLoad(); render(); return;
    }
    if (t.dataset.loc) {
      const list = locFiltered(); const i = list.findIndex((x) => x.id === t.dataset.loc);
      if (i >= 0) playQueue(list, i); return;
    }
    if (t.dataset.qjump !== undefined) { S.qi = +t.dataset.qjump; load(); sheet.hidden = true; return; }
    if (t.dataset.seek) { seekBy(+t.dataset.seek); return; }
    if (t.dataset.sc) { scOpen(t.dataset.sc); return; }
    if (t.dataset.scid) {
      const box = t.closest('.songs'); const ids = box ? [...box.querySelectorAll('[data-scid]')].map((e) => e.dataset.scid) : [t.dataset.scid];
      SCQ.ids = ids; SCQ.i = ids.indexOf(t.dataset.scid); SCQ.cur = t.dataset.scid;
      scOpenUrl('https://api.soundcloud.com/tracks/' + t.dataset.scid, t.dataset.sct); return;
    }
    if (t.dataset.scplay !== undefined) { const x = SCH.get()[+t.dataset.scplay]; if (x) scOpenUrl(x.url, x.title); return; }
    if (t.dataset.scfav !== undefined) { const h = SCH.get(); h[+t.dataset.scfav].fav = !h[+t.dataset.scfav].fav; SCH.set(h); render(); return; }
    if (t.dataset.scdel !== undefined) { const h = SCH.get(); h.splice(+t.dataset.scdel, 1); SCH.set(h); render(); return; }
    if (t.dataset.dock) { ytwrap.hidden = false; setYtBig(!ytwrap.classList.contains('big')); if (!sheet.hidden) openSheet('full'); return; }
    if (t.dataset.toggle) { toggle(); if (!sheet.hidden) openSheet('full'); return; }
    if (t.dataset.next) { next(); if (!sheet.hidden) openSheet('full'); return; }
    if (t.dataset.prev) { prev(); if (!sheet.hidden) openSheet('full'); return; }
    if (t.dataset.likefull) {
      const s = S.current; if (!s) return;
      const likes = store.likes, i = likes.findIndex((x) => x.vid === s.vid);
      if (i >= 0) likes.splice(i, 1); else likes.unshift(likeEntry(s));
      store.likes = likes; paint(); render(); openSheet('full'); return;
    }
    if (t.dataset.natoggle) { localStorage.setItem('agn_native', natOn() ? '0' : '1'); try { S.audio && S.audio.pause(); } catch (e) {} render(); return; }
    if (t.dataset.a) {
      const aid = t.dataset.a, i = +t.dataset.i;
      const list = (A[aid].songs || []).map((_, k) => songOf(aid, k)).filter(Boolean);
      playQueue(list, i);
      return;
    }
  });

  S.AEL = document.getElementById('agn-audio'); S.audio = S.AEL;
  [NA].forEach((n) => { n.addEventListener('play', () => { S.playing = true; paint(); }); n.addEventListener('pause', () => { S.playing = false; paint(); }); n.addEventListener('ended', () => { next(true); }); });
  if (S.audio) {
    S.audio.addEventListener('error', () => { if (NB && S.mode === 'audio' && S.current && S.current.src && S.audio === S.AEL && !S.hls) { useAudioEl(true); NA.removeAttribute(); NA.src = S.current.src; NA.play(); } });
    S.audio.addEventListener('play', () => { S.playing = true; paint(); });
    S.audio.addEventListener('pause', () => { S.playing = false; paint(); });
    S.audio.addEventListener('ended', () => { next(true); });
  }
  document.addEventListener('pointerdown', (e) => { if (e.target.closest('.seek')) S.dragging = true; });
  document.addEventListener('input', (e) => {
    const r = e.target.closest('.seek');
    if (!r) return;
    S.dragging = true;
    const d = dur();
    const t = (r.value / 1000) * d;
    document.querySelectorAll('[data-cur]').forEach((el) => { el.textContent = fmt(t); });
    document.querySelectorAll('[data-dur]').forEach((el) => { el.textContent = fmt(d); });
  });
  document.addEventListener('change', (e) => {
    const r = e.target.closest('.seek');
    if (!r) return;
    const d = dur();
    seekTo((r.value / 1000) * d);
  });
  document.addEventListener('submit', (e) => { if (e.target.id === 'scform') { e.preventDefault(); scPlayLink($('#scurl').value); } });
  $('#scclose').addEventListener('click', scClose);
  $('#scbig').addEventListener('click', () => $('#scwrap').classList.toggle('big'));
  $('#ytclose').addEventListener('click', () => { ytwrap.hidden = true; syncDockBtn(); });
  const ytbtn = $('#ytbtn');
  if (ytbtn) ytbtn.addEventListener('click', () => {
    if (ytwrap.hidden) { ytwrap.hidden = false; setYtBig(false); return; }
    setYtBig(!ytwrap.classList.contains('big'));
  });
  $('#sheet-close').addEventListener('click', () => { sheet.hidden = true; });
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.hidden = true; });

  let tmr = null;
  $('#search').addEventListener('input', (e) => {
    const v = e.target.value.trim();
    clearTimeout(tmr);
    tmr = setTimeout(() => {
      if (v) location.hash = '#/search?q=' + encodeURIComponent(v);
      else if (location.hash.startsWith('#/search')) location.hash = '#/home';
    }, 220);
  });

  window.addEventListener('hashchange', render);
  S.timer = setInterval(tick, 500);
  render();

  if (location.search.indexOf('autotest') >= 0) {
    setTimeout(function () {
      const aid = allIds.find(function (id) { return (A[id].songs || []).length; });
      const list = (A[aid].songs || []).map(function (_, i) { return songOf(aid, i); });
      playQueue(list, 0);
      let n = 0;
      const iv = setInterval(function () {
        n++;
        const st = (S.yt && S.yt.getPlayerState) ? S.yt.getPlayerState() : 'no-yt';
        const t = (S.yt && S.yt.getCurrentTime) ? S.yt.getCurrentTime() : -1;
        document.title = 'TEST ' + JSON.stringify({ st: st, t: Math.round(t * 10) / 10, ready: S.ytReady, cur: S.current && S.current.vid });
        if (n > 24) clearInterval(iv);
      }, 500);
    }, 1500);
  }

})();

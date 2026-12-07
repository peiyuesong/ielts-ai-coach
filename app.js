/* ===== 精读工作台：导入 txt/md，逐段精读 + AI 精讲 + 收生词 ===== */
(function () {
  'use strict';
  var DB = 'ielts_books', STORE = 'books', KEY = 'ielts_custom_vocab';
  var cur = null;          // {id,name,text,pos}
  var paras = [];

  function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  function $(id) { return document.getElementById(id); }
  function openDB() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function dbAll() {
    return openDB().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        q.onsuccess = function () { res(q.result || []); };
        q.onerror = function () { rej(q.error); };
      });
    }).catch(function () { return []; });
  }
  function dbPut(doc) {
    return openDB().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction(STORE, 'readwrite').objectStore(STORE).put(doc);
        q.onsuccess = res; q.onerror = function () { rej(q.error); };
      });
    });
  }

  function splitParas(text) {
    var raw = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
    var out = [], cur = '';
    raw.forEach(function (p) {
      p = p.trim();
      if (!p) return;
      if (p.length < 120 && cur) { cur += '\n' + p; return; }
      if (cur) out.push(cur);
      cur = p;
    });
    if (cur) out.push(cur);
    return out.filter(function (p) { return p.length > 40; }).slice(0, 5000);
  }

  function toChat(prompt) {
    var input = $('chatInput');
    var tab = document.querySelector('[data-tab="chat"]');
    if (tab) tab.click();
    setTimeout(function () {
      if (!input) return;
      input.value = prompt;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      var send = $('chatSend');
      if (send) setTimeout(function () { send.click(); }, 200);
    }, 250);
    closeOverlay();
  }

  function promptJingjiang(p) {
    return '请精讲下面这段英文（摘自《' + (cur ? cur.name : '原著') + '》），按四块输出，中文解释：\n' +
      '1. 中文大意（2-3 句）\n' +
      '2. 长难句拆解：挑 1-2 句，标出主干和从句\n' +
      '3. 值得记的 5 个词/搭配（词性 + 中文 + 一个例句）\n' +
      '4. 这段能用在雅思写作/口语的什么地方\n\n原文：\n' + p;
  }
  function promptTrans(p) {
    return '把下面这段翻成通顺的中文，遇到长句先拆结构再译；只给译文，不要解释。\n\n' + p;
  }
  function promptWords(p) {
    return '从下面这段里挑 10 个雅思 6.5-7.5 会考的词或搭配，做成表格：单词 | 音标 | 词性 | 中文 | 原文中的用法。\n\n' + p;
  }

  function speak(text) {
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(String(text).slice(0, 1200));
      u.lang = 'en-GB'; u.rate = 0.95;
      var vs = window.speechSynthesis.getVoices() || [];
      var v = vs.filter(function (x) { return /^en[-_]GB/i.test(x.lang); })[0] || vs.filter(function (x) { return /^en/i.test(x.lang); })[0];
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function addWord(word, cn) {
    try {
      var list = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(list)) list = [];
      var exists = list.some(function (w) { return String(w.w || '').toLowerCase() === word.toLowerCase(); });
      if (exists) { alert('这个词已经在「我的词库」里了'); return; }
      list.push({ w: word, ph: '', pos: '', cn: cn || '（待补）', col: [], ex: '', exCn: '', tag: '我的词' });
      localStorage.setItem(KEY, JSON.stringify(list));
      alert('已加入「我的词库」：' + word + '\n（回到词汇页就能背到）');
    } catch (e) { alert('保存失败'); }
  }


  /* ---------- 阅读计划 ---------- */
  var PKEY = 'ielts_read_plan';
  function planLoad() {
    try {
      var p = JSON.parse(localStorage.getItem(PKEY) || '{}');
      if (!p || typeof p !== 'object') p = {};
      if (!p.goal) p.goal = 10;
      if (!p.days) p.days = {};
      return p;
    } catch (e) { return { goal: 10, days: {} }; }
  }
  function planSave(p) { try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch (e) {} }
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function planInc() {
    var p = planLoad(), k = todayKey();
    p.days[k] = (p.days[k] || 0) + 1;
    // 只留最近 60 天
    var keys = Object.keys(p.days).sort();
    while (keys.length > 60) { delete p.days[keys.shift()]; }
    planSave(p);
    renderPlan();
  }
  function planStreak(p) {
    var n = 0, d = new Date();
    for (var i = 0; i < 365; i++) {
      var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      if (i === 0 && !(p.days[k] >= p.goal)) {
        // 今天还没达标：从昨天开始算
      } else if (p.days[k] >= 1) { n++; }
      else { break; }
      d.setDate(d.getDate() - 1);
    }
    return n;
  }
  function planWeek(p) {
    var n = 0, d = new Date();
    for (var i = 0; i < 7; i++) {
      var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      n += p.days[k] || 0;
      d.setDate(d.getDate() - 1);
    }
    return n;
  }
  function renderPlan() {
    var p = planLoad();
    var k = todayKey();
    var n = p.days[k] || 0;
    var line = $('rlPlan');
    if (line) {
      line.innerHTML = '今日 <b style="color:' + (n >= p.goal ? '#37d6b0' : '#e9edf6') + '">' + n + '/' + p.goal + '</b> 段' +
        ' · 连续 ' + planStreak(p) + ' 天 · 本周 ' + planWeek(p) + ' 段' +
        ' <span id="rlPlanSet" style="color:#5b8cff;margin-left:6px">改目标</span>';
      var set = $('rlPlanSet');
      if (set) set.addEventListener('click', function () {
        var v = prompt('每天读几段？（建议 5-15）', p.goal);
        if (!v) return;
        var g = parseInt(v, 10);
        if (!g || g < 1) return;
        p.goal = Math.min(100, g); planSave(p); renderPlan(); refreshCard();
      });
    }
    var c = $('rlInfo');
    if (c && c.getAttribute('data-base')) {
      c.textContent = c.getAttribute('data-base') + ' · 今日 ' + n + '/' + p.goal + ' 段';
    }
  }

  /* ---------- 中英挖词 ---------- */
  var _mixCache = {};

  function callAI(messages) {
    var cfg = {};
    try { cfg = JSON.parse(localStorage.getItem('ielts_settings') || '{}') || {}; } catch (e) {}
    var base = String(cfg.baseUrl || '').replace(/\/+$/, '');
    if (!base || !cfg.key) return Promise.reject(new Error('先到设置里填 API Key'));
    return fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.key },
      body: JSON.stringify({
        model: cfg.model || 'deepseek-chat',
        temperature: 0.3,
        stream: false,
        messages: messages
      })
    }).then(function (r) {
      return r.text().then(function (t) {
        if (!r.ok) throw new Error('HTTP ' + r.status + '：' + t.slice(0, 120));
        var j = JSON.parse(t);
        var c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
        if (Array.isArray(c)) c = c.map(function (x) { return x.text || ''; }).join('');
        if (!c) throw new Error('模型没有返回内容');
        return String(c);
      });
    });
  }

  function promptMix(p, ratio) {
    return '你把一段中文改写成"中英混排"的阅读材料，用来背英语单词。\n' +
      '规则：\n' +
      '1) 保持中文原意和句子结构，只把其中约 ' + ratio + '% 的实词（名词/动词/形容词/副词）换成对应的英语单词；\n' +
      '2) 换掉的英语词用【】包起来，例如：他【decided】去【visit】朋友；\n' +
      '3) 不要换人名、地名、数字、虚词；同一段里同一个词只换一次；\n' +
      '4) 换的词要是雅思 6-7.5 水平，别用太偏的；\n' +
      '5) 输出格式严格如下：\n' +
      'TEXT:\n（改写后的整段）\n' +
      'WORDS:\n' +
      'english|中文意思\n' +
      '（每行一个，最多 20 行，只列换掉的词）\n\n' +
      '原文：\n' + p;
  }

  function parseMix(out) {
    var text = '', words = [];
    var tIdx = out.indexOf('TEXT:');
    var wIdx = out.indexOf('WORDS:');
    if (tIdx >= 0) {
      text = out.slice(tIdx + 5, wIdx > tIdx ? wIdx : out.length).trim();
    } else {
      text = out.trim();
    }
    if (wIdx >= 0) {
      out.slice(wIdx + 6).split('\n').forEach(function (ln) {
        ln = ln.trim().replace(/^[-*\d.\s]+/, '');
        if (!ln || ln.indexOf('|') < 0) return;
        var a = ln.split('|');
        var en = (a[0] || '').trim();
        var cn = (a[1] || '').trim();
        if (en && cn) words.push({ en: en, cn: cn });
      });
    }
    return { text: text, words: words };
  }

  function renderMix(mix) {
    var box = $('rlText');
    if (!box) return;
    var html = String(mix.text).replace(/[【\[]([A-Za-z][A-Za-z'\- ]{0,30})[】\]]/g, function (m, en) {
      var cn = '';
      mix.words.forEach(function (w) { if (w.en.toLowerCase() === en.toLowerCase()) cn = w.cn; });
      return '<span class="mixw" data-en="' + en + '" data-cn="' + cn.replace(/"/g, '&quot;') + '">' + en + '</span>';
    });
    box.innerHTML = html;
    box.classList.add('is-mix');
    box.querySelectorAll('.mixw').forEach(function (el) {
      el.addEventListener('click', function () {
        if (el.classList.contains('is-hidden')) {
          el.classList.remove('is-hidden');
          return;
        }
        var cn = el.getAttribute('data-cn') || '（无释义）';
        if (confirm('【' + el.getAttribute('data-en') + '】 ' + cn + '\n\n加入「我的词库」？')) {
          addWord(el.getAttribute('data-en'), cn);
        }
      });
    });
    renderMixList(mix);
  }

  function renderMixList(mix) {
    var old = $('rlMixList');
    if (old) old.remove();
    if (!mix.words.length) return;
    var wrap = document.createElement('div');
    wrap.id = 'rlMixList';
    wrap.style.cssText = 'margin-top:10px;padding-top:10px;border-top:1px solid #232a3a';
    var head = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">' +
      '<span style="font-size:12.5px;color:#8d97ad">本篇 ' + mix.words.length + ' 个词</span>' +
      '<span id="rlCloze" style="margin-left:auto;font-size:12.5px;color:#5b8cff;cursor:pointer">遮住英文</span></div>';
    var chips = mix.words.map(function (w) {
      return '<span class="mixchip" data-en="' + w.en.replace(/"/g, '&quot;') + '" data-cn="' + w.cn.replace(/"/g, '&quot;') + '" ' +
        'style="display:inline-block;margin:0 6px 6px 0;padding:4px 9px;border-radius:9px;background:#1b202d;border:1px solid #262d3d;font-size:12.5px;cursor:pointer">' +
        w.en + ' <span style="color:#8d97ad">' + w.cn + '</span></span>';
    }).join('');
    wrap.innerHTML = head + '<div>' + chips + '</div>';
    var box = $('rlText');
    if (box && box.parentNode) box.parentNode.insertBefore(wrap, box.nextSibling);
    wrap.querySelectorAll('.mixchip').forEach(function (el) {
      el.addEventListener('click', function () {
        if (confirm('【' + el.getAttribute('data-en') + '】 ' + el.getAttribute('data-cn') + '\n\n加入「我的词库」？')) {
          addWord(el.getAttribute('data-en'), el.getAttribute('data-cn'));
        }
      });
    });
    var cloze = $('rlCloze');
    if (cloze) {
      cloze.addEventListener('click', function () {
        var hurt = $$('.mixw');
        var hide = !(hurt[0] && hurt[0].classList.contains('is-hidden'));
        hurt.forEach(function (el) { el.classList.toggle('is-hidden', hide); });
        cloze.textContent = hide ? '显示英文' : '遮住英文';
      });
    }
  }

  function doMix() {
    if (!cur) return;
    var p = paras[cur.pos] || '';
    var key = cur.id + '#' + cur.pos;
    if (_mixCache[key]) { renderMix(_mixCache[key]); return; }
    var btn = $('rlMix');
    var words = (String(p).match(/[\u4e00-\u9fa5]/g) || []).length;
    if (words < 30) { alert('这段太短（' + words + ' 个汉字），换长一点的段落。'); return; }
    if (btn) { btn.disabled = true; btn.textContent = '挖词中…'; }
    var ratio = prompt('替换比例（%）：换掉多少实词？\n10 = 轻（读得顺）\n20 = 中\n30 = 重（几乎每句都有）', '20');
    if (ratio === null) { if (btn) { btn.disabled = false; btn.textContent = '中英挖词'; } return; }
    ratio = Math.max(5, Math.min(40, parseInt(ratio, 10) || 20));
    callAI([{ role: 'user', content: promptMix(p, ratio) }]).then(function (out) {
      var mix = parseMix(out);
      if (!mix.text) throw new Error('返回格式看不懂');
      _mixCache[key] = mix;
      renderMix(mix);
    }).catch(function (e) {
      alert('挖词失败：' + (e && e.message ? e.message : e));
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = '中英挖词'; }
    });
  }

  function undoMix() {
    try {
      var box = $('rlText');
      if (box) { box.classList.remove('is-mix'); }
      renderPara();
    } catch (e) {}
  }

  /* ---------- AI 原创故事 ---------- */
  function promptStory(topic, words, fixed, lenChars) {
    var useFixed = fixed && fixed.length;
    var line2 = useFixed
      ? ('2) 必须原样使用下面这 ' + fixed.length + ' 个词（不要换词、不要漏），自然嵌进故事，用【】包起来：' + fixed.join(', ') + '；\n')
      : ('2) 在故事里自然嵌入 ' + words + ' 个雅思 6-7.5 核心词（名词/动词/形容词/副词），用【】包起来；\n');
    return '你写一篇中文短篇故事，用来背雅思单词。\n' +
      '要求：\n' +
      '1) 题材：' + topic + '；篇幅 ' + (lenChars || 800) + ' 字左右（不少于 ' + Math.round((lenChars || 800) * 0.8) + ' 字）；要有起承转合，结尾有反转或余味；\n' +
      line2 +
      '3) 英文词要贴合语境，不要生硬；同一个词只出现一次；\n' +
      '4) 输出格式严格如下：\n' +
      'TEXT:\n（中英混排的故事全文）\n' +
      'WORDS:\n' +
      'english|中文意思\n' +
      '（每行一个，数量与上面一致）';
  }

  function promptStoryNext(prev, topic, words, fixed, lenChars, chapter) {
    var useFixed = fixed && fixed.length;
    var line2 = useFixed
      ? ('3) 必须原样使用这 ' + fixed.length + ' 个词（不要换、不要漏），自然嵌进故事，用【】包起来：' + fixed.join(', ') + '；\n')
      : ('3) 自然嵌入 ' + words + ' 个新的雅思 6-7.5 核心词，用【】包起来；\n');
    return '你在写一部中文连载短篇，用来背雅思单词。\n' +
      '第 ' + (chapter - 1) + ' 章内容见末尾。现在写第 ' + chapter + ' 章。\n' +
      '要求：\n' +
      '1) 同一批人物、同一世界观，承接上一章结尾继续写；可以留新钩子；不要重复上一章已发生的情节；\n' +
      '2) 篇幅 ' + lenChars + ' 字左右（不少于 ' + Math.round(lenChars * 0.8) + ' 字）；\n' +
      line2 +
      '4) 输出格式严格如下：\n' +
      'TEXT:\n（中英混排的本章正文）\n' +
      'WORDS:\n' +
      'english|中文意思\n' +
      '（每行一个）\n\n' +
      '第 ' + (chapter - 1) + ' 章正文：\n' + String(prev).slice(-3000);
  }

  function pickWeakWords(n) {
    var srs = {};
    try { srs = JSON.parse(localStorage.getItem('ielts_vocab_srs') || '{}') || {}; } catch (e) {}
    var bank = (window.BANK && window.BANK.vocab) || [];
    var custom = [];
    try { custom = JSON.parse(localStorage.getItem('ielts_custom_vocab') || '[]') || []; } catch (e) {}
    var all = bank.concat(custom);
    var due = [], fresh = [];
    all.forEach(function (x) {
      var en = String(x.w || x.word || '').trim();
      var cn = String(x.cn || '').trim();
      if (!en || !cn) return;
      if (!/^[A-Za-z][A-Za-z'\- ]*$/.test(en)) return;
      var st = srs[en.toLowerCase()];
      if (!st) fresh.push({ en: en, cn: cn });
      else if ((st.due || 0) <= Date.now() + 86400000) due.push({ en: en, cn: cn });
    });
    var pool = due.length >= n ? due : due.concat(fresh);
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool.slice(0, n);
  }

  var _lastGen = null;
  var _serial = null;

  function genStory(opts) {
    opts = opts || {};
    var topic, n, src, lenChars;

    var cont = false;
    if (opts.reuse && _lastGen) {
      topic = _lastGen.topic; n = _lastGen.n; src = _lastGen.src; lenChars = _lastGen.lenChars;
      var pick = prompt('怎么来？\n1 = 接着上一篇写（连载，同一批人物）\n2 = 换一篇新的', _serial ? '1' : '2');
      if (pick === null) return;
      cont = String(pick).trim() === '1' && _serial;
    } else {
      topic = prompt('题材？（例如：宫廷权谋 / 校园 / 科幻 / 悬疑 / 职场 / 随便你定）', '随机，你来定');
      if (topic === null) return;
      topic = topic || '随机，你来定';

      var lenAns = prompt('篇幅？\n1 = 短（400 字）\n2 = 中（800 字，默认）\n3 = 长（1200 字）', '2');
      if (lenAns === null) return;
      lenChars = ({ '1': 400, '2': 800, '3': 1200 })[String(lenAns).trim()] || 800;

      n = prompt('嵌入多少个雅思词？（建议 12-25）', lenChars >= 1000 ? '25' : '15');
      if (n === null) return;
      n = Math.max(6, Math.min(30, parseInt(n, 10) || 15));

      src = prompt('词从哪来？\n1 = 随机雅思词（默认）\n2 = 我的生词（到期没背会的）', '1');
      if (src === null) return;
    }

    var fixed = null;
    if (String(src).trim() === '2') {
      fixed = pickWeakWords(n);
      if (!fixed.length) { alert('词库里没有到期的生词，先用「随机」吧'); return; }
      n = fixed.length;
    }

    _lastGen = { topic: topic, n: n, src: src, lenChars: lenChars };

    var tip = opts.reuse ? document.getElementById('rlAgain') : document.getElementById('rlGen');
    if (tip) { tip.disabled = true; tip.textContent = '正在写…'; }
    var chapter = cont ? (_serial.chapter + 1) : 1;
    var userPrompt = cont
      ? promptStoryNext(_serial.lastText, topic, n, fixed, lenChars, chapter)
      : promptStory(topic, n, fixed, lenChars);
    callAI([{ role: 'user', content: userPrompt }]).then(function (out) {
      var mix = parseMix(out);
      if (!mix.text || mix.text.length < 100) throw new Error('生成的内容太短，再试一次');
      var book = {
        id: 'ai-' + Date.now(),
        name: (cont ? ('连载 · 第' + chapter + '章 · ') : 'AI故事 · ') + topic.slice(0, 8),
        text: mix.text,
        words: mix.words,
        isMix: true,
        series: topic,
        chapter: chapter,
        pos: 0,
        at: Date.now()
      };
      return dbPut(book).then(function () { return book; });
    }).then(function (book) {
      _serial = { chapter: chapter, lastText: book.text, topic: topic };
      cur = book;
      paras = [book.text];
      openOverlay();
      renderMix({ text: book.text, words: book.words });
      toastMini((cont ? ('第 ' + chapter + ' 章已续上') : '新故事已生成') + '（' + mix_len(book) + ' 字），已存进「继续读」');
    }).catch(function (e) {
      alert('生成失败：' + (e && e.message ? e.message : e));
    }).then(function () {
      if (tip) { tip.disabled = false; tip.textContent = opts.reuse ? '再写一篇' : 'AI 写故事（原创）'; }
    });
  }

  function mix_len(book) {
    return (book && book.text ? book.text.replace(/[【\]】]/g, '').length : 0);
  }

  function openSeries() {
    dbAll().then(function (all) {
      var list = (all || []).filter(function (b) { return b && b.isMix; });
      var groups = {};
      list.forEach(function (b) {
        var key = b.series || (b.name || '').replace(/^(AI故事|连载) · /, '').split(' · ')[0] || '未分组';
        (groups[key] = groups[key] || []).push(b);
      });
      var keys = Object.keys(groups);
      if (!keys.length) { alert('还没有 AI 故事。先点「AI 写故事（原创）」生成一篇。'); return; }
      var ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;z-index:9998;background:rgba(5,7,12,.75);display:flex;align-items:flex-end';
      var html = '<div style="width:100%;max-height:82vh;overflow:auto;background:#0f1320;border-radius:18px 18px 0 0;padding:14px 14px 28px">' +
        '<div style="display:flex;align-items:center;margin-bottom:10px">' +
        '<div style="font-size:15px;font-weight:700">连载章节</div>' +
        '<div id="ssClose" style="margin-left:auto;color:#8d97ad;font-size:13px;padding:4px 8px">关闭</div></div>';
      keys.sort().forEach(function (k) {
        var arr = groups[k].slice().sort(function (a, b) { return (a.chapter || 1) - (b.chapter || 1); });
        html += '<div style="margin:12px 0 6px;font-size:13px;color:#5b8cff">' + k + '（' + arr.length + ' 章）</div>';
        arr.forEach(function (b) {
          var words = (b.words || []).length;
          html += '<div class="ssItem" data-id="' + b.id + '" style="padding:10px 12px;margin-bottom:6px;background:#151923;border:1px solid #262d3d;border-radius:12px;font-size:13.5px;cursor:pointer">' +
            '<span style="color:#8d97ad;margin-right:6px">第' + (b.chapter || 1) + '章</span>' +
            '<span>' + (b.name || '').replace(/^.*?· /, '') + '</span>' +
            '<span style="float:right;color:#8d97ad;font-size:12px">' + words + ' 词</span></div>';
        });
      });
      html += '</div>';
      ov.innerHTML = html;
      document.body.appendChild(ov);
      ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
      var cl = ov.querySelector('#ssClose'); if (cl) cl.addEventListener('click', function () { ov.remove(); });
      ov.querySelectorAll('.ssItem').forEach(function (el) {
        el.addEventListener('click', function () {
          var id = el.getAttribute('data-id');
          var book = (all || []).filter(function (b) { return b.id === id; })[0];
          if (!book) return;
          ov.remove();
          cur = book; paras = [book.text];
          openOverlay();
        });
      });
    });
  }

  function toastMini(msg) {
    try {
      var d = document.createElement('div');
      d.textContent = msg;
      d.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);background:#2b6cff;color:#fff;padding:9px 16px;border-radius:12px;font-size:13px;z-index:9999';
      document.body.appendChild(d);
      setTimeout(function () { d.remove(); }, 2200);
    } catch (e) {}
  }

  /* ---------- 读后自测（3 题） ---------- */
  function currentMixWords() {
    var box = $('rlText');
    var ws = [];
    if (box) {
      box.querySelectorAll('.mixw').forEach(function (el) {
        ws.push({ en: el.getAttribute('data-en'), cn: el.getAttribute('data-cn') });
      });
    }
    if (!ws.length && cur && cur.words) ws = cur.words.slice();
    return ws;
  }

  function promptQuiz(text, words) {
    var list = words.slice(0, 8).map(function (w) { return w.en; }).join(', ');
    return '下面是一篇中英混排的故事，以及其中出现的英语单词。请出 3 道「读后自测」题，考这些词在语境里的理解。\n' +
      '要求：\n' +
      '1) 每题 4 个选项，只有一个正确；\n' +
      '2) 题目用中文问，选项可以是中文释义或英文搭配；\n' +
      '3) 每题标注考的是哪个词；\n' +
      '4) 输出严格一行一题，用 | 分隔 8 个字段：\n' +
      'Q|题干|A选项|B选项|C选项|D选项|正确选项字母|一句话解释|考点词\n' +
      '不要输出别的任何内容。\n\n' +
      '单词：' + list + '\n\n故事：\n' + text.slice(0, 2500);
  }

  function parseQuiz(out) {
    var qs = [];
    String(out).split('\n').forEach(function (ln) {
      ln = ln.trim();
      if (!ln || ln.indexOf('|') < 0) return;
      var a = ln.split('|').map(function (x) { return x.trim(); });
      if (a.length < 8) return;
      if (!/^Q$/i.test(a[0])) return;
      var ans = (a[6] || '').toUpperCase().replace(/[^A-D]/g, '')[0];
      if (!ans) return;
      qs.push({ q: a[1], opts: [a[2], a[3], a[4], a[5]], ans: ans, exp: a[7], word: a[8] || '' });
    });
    return qs.slice(0, 3);
  }

  function renderQuiz(qs) {
    var old = $('rlQuizBox');
    if (old) old.remove();
    if (!qs.length) { alert('题目解析失败，再点一次试试'); return; }
    var wrap = document.createElement('div');
    wrap.id = 'rlQuizBox';
    wrap.style.cssText = 'margin-top:12px;padding:12px;border:1px solid #262d3d;border-radius:14px;background:#151923';
    var html = '<div style="font-size:13px;color:#8d97ad;margin-bottom:10px">读后自测 · 3 题</div>';
    qs.forEach(function (q, i) {
      html += '<div class="qz" data-i="' + i + '" style="margin-bottom:14px">' +
        '<div style="font-size:13.5px;line-height:1.6;margin-bottom:8px">' + (i + 1) + '. ' + q.q + '</div>' +
        '<div class="qz-opts">' + q.opts.map(function (o, k) {
          return '<div class="qz-opt" data-k="' + ('ABCD'[k]) + '" style="padding:8px 10px;margin-bottom:6px;border:1px solid #262d3d;border-radius:10px;font-size:13px;cursor:pointer">' +
            ('ABCD'[k]) + '. ' + o + '</div>';
        }).join('') + '</div>' +
        '<div class="qz-exp" style="display:none;font-size:12.5px;color:#37d6b0;line-height:1.6">' + (q.exp || '') + '</div>' +
        '</div>';
    });
    wrap.innerHTML = html;
    var box = $('rlText');
    if (box && box.parentNode) box.parentNode.insertBefore(wrap, box.nextSibling);
    var done = 0, right = 0;
    wrap.querySelectorAll('.qz').forEach(function (card) {
      var qi = Number(card.getAttribute('data-i'));
      var q = qs[qi];
      card.querySelectorAll('.qz-opt').forEach(function (opt) {
        opt.addEventListener('click', function () {
          if (card.getAttribute('data-done')) return;
          card.setAttribute('data-done', '1');
          var k = opt.getAttribute('data-k');
          var ok = k === q.ans;
          done++; if (ok) right++;
          card.querySelectorAll('.qz-opt').forEach(function (o) {
            var kk = o.getAttribute('data-k');
            if (kk === q.ans) o.style.cssText += ';border-color:#37d6b0;color:#37d6b0';
            else if (kk === k) o.style.cssText += ';border-color:#ff6b81;color:#ff6b81';
          });
          var ex = card.querySelector('.qz-exp');
          ex.style.display = 'block';
          ex.textContent = (ok ? '✓ 对了。' : '✗ 正确答案 ' + q.ans + '。') + (q.exp || '');
          if (q.word && !ok && confirm('这道考的是「' + q.word + '」，要加入我的词库吗？')) {
            var m = null;
            currentMixWords().forEach(function (w) { if (w.en.toLowerCase() === q.word.toLowerCase()) m = w; });
            addWord(q.word, m ? m.cn : '');
          }
          if (done === qs.length) {
            var sc = document.createElement('div');
            sc.style.cssText = 'font-size:13px;color:#5b8cff;margin-top:6px';
            sc.textContent = '本组得分：' + right + '/' + qs.length;
            wrap.appendChild(sc);
          }
        });
      });
    });
  }

  function doQuiz() {
    var text = (cur && cur.text) || (paras[cur ? cur.pos : 0] || '');
    var words = currentMixWords();
    var btn = $('rlQuiz');
    if (!text) { alert('先打开一篇文章'); return; }
    if (!words.length) { alert('先点「中英挖词」或「AI 写故事」，有词了才能出题'); return; }
    if (btn) { btn.disabled = true; btn.textContent = '出题中…'; }
    callAI([{ role: 'user', content: promptQuiz(text, words) }]).then(function (out) {
      renderQuiz(parseQuiz(out));
    }).catch(function (e) {
      alert('出题失败：' + (e && e.message ? e.message : e));
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = '读后自测'; }
    });
  }

  function renderPara() {
    if (!cur) return;
    var p = paras[cur.pos] || '';
    var box = $('rlText');
    if (box) box.textContent = p;
    var meta = $('rlMeta');
    if (meta) meta.textContent = (cur.pos + 1) + ' / ' + paras.length + ' 段 · ' + cur.name;
    var bar = $('rlBar');
    if (bar) bar.style.width = Math.round((cur.pos + 1) / paras.length * 100) + '%';
  }

  function savePos() {
    if (!cur) return;
    dbPut({ id: cur.id, name: cur.name, text: cur.text, pos: cur.pos, at: Date.now() });
  }

  function go(d) {
    if (!cur) return;
    var before = cur.pos;
    cur.pos = Math.min(paras.length - 1, Math.max(0, cur.pos + d));
    if (d > 0 && cur.pos > before) planInc();
    renderPara(); savePos();
  }

  function jump(pos) {
    cur.pos = Math.min(paras.length - 1, Math.max(0, pos));
    renderPara(); savePos();
  }

  function openOverlay() {
    if ($('rlOverlay')) { $('rlOverlay').style.display = 'flex'; return; }
    var ov = document.createElement('div');
    ov.id = 'rlOverlay';
    ov.style.cssText = 'position:fixed;inset:0;z-index:9998;background:#0b0d12;display:flex;flex-direction:column';
    ov.innerHTML =
      '<div style="display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #232a3a">' +
      '  <button id="rlClose" style="background:transparent;border:0;color:#c3cadd;font-size:22px">‹</button>' +
      '  <b style="flex:1;color:#e9edf6;font-size:15px" id="rlTitle">精读工作台</b>' +
      '  <button id="rlImport" class="pill" type="button" style="min-height:32px">导入</button>' +
      '</div>' +
      '<div style="flex:1;overflow:auto;padding:16px 16px 8px">' +
      '  <div id="rlMeta" style="color:#8d97ad;font-size:12px;margin-bottom:8px">还没有书，点右上角「导入」选 txt / md</div>' +
      '  <div id="rlText" style="color:#e9edf6;font-size:17px;line-height:1.95;white-space:pre-wrap"></div>' +
      '</div>' +
      '<div style="padding:10px 14px 16px;border-top:1px solid #232a3a">' +
      '<div id="rlPlan" style="font-size:12.5px;color:#8d97ad;margin-bottom:8px">今日 0/10 段</div>' +
      '  <div style="height:4px;background:#1b2233;border-radius:4px;overflow:hidden;margin-bottom:10px"><i id="rlBar" style="display:block;height:100%;width:0;background:linear-gradient(90deg,#5b8cff,#37d6b0)"></i></div>' +
      '  <div class="row" style="gap:6px;flex-wrap:wrap">' +
      '    <button class="btn" id="rlPrev" style="flex:1;font-size:13px">上一段</button>' +
      '    <button class="btn" id="rlNext" style="flex:1;font-size:13px">下一段</button>' +
      '    <button class="btn" id="rlJing" style="flex:1">AI 精讲</button>' +
      '    <button class="btn" id="rlTrans" style="flex:1">翻译</button>' +
      '  </div>' +
      '  <div class="row" style="gap:6px;margin-top:8px">' +
      '    <button class="btn" id="rlWords" style="flex:1">挑 10 个词</button>' +
      '    <button class="btn" id="rlMix" style="flex:1">中英挖词</button>' +
      '    <button class="btn" id="rlQuiz" style="flex:1">读后自测</button>' +
      '    <button class="btn" id="rlSpeak" style="flex:1">朗读</button>' +
      '    <button class="btn" id="rlAdd" style="flex:1">生词入库</button>' +
      '  </div>' +
      '  <div class="row" style="gap:6px;margin-top:8px">' +
      '    <button class="btn" id="rlAgain" style="flex:1">再写一篇</button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(ov);

    $('rlClose').addEventListener('click', closeOverlay);
    $('rlPrev').addEventListener('click', function () { go(-1); });
    $('rlNext').addEventListener('click', function () { go(1); });
    $('rlJing').addEventListener('click', function () { if (cur) toChat(promptJingjiang(paras[cur.pos])); });
    $('rlTrans').addEventListener('click', function () { if (cur) toChat(promptTrans(paras[cur.pos])); });
    $('rlWords').addEventListener('click', function () { if (cur) toChat(promptWords(paras[cur.pos])); });
    var _ag = $('rlAgain'); if (_ag) _ag.addEventListener('click', function () { genStory({ reuse: true }); });
    $('rlQuiz').addEventListener('click', doQuiz);
    $('rlMix').addEventListener('click', function () {
      var box = $('rlText');
      if (box && box.classList.contains('is-mix')) { undoMix(); } else { doMix(); }
    });
    $('rlSpeak').addEventListener('click', function () { if (cur) speak(paras[cur.pos]); });
    $('rlAdd').addEventListener('click', function () {
      var sel = String(window.getSelection ? window.getSelection().toString() : '').trim();
      if (!sel) { sel = prompt('要收录哪个词/短语？（先在正文里选中更省事）'); }
      if (!sel) return;
      sel = sel.split(/\s+/).slice(0, 4).join(' ');
      var cn = prompt('「' + sel + '」的中文意思是？');
      if (!cn) return;
      addWord(sel, cn);
    });
    $('rlImport').addEventListener('click', importBook);
    if (cur && cur.isMix) {
      paras = [cur.text];
      renderMix({ text: cur.text, words: cur.words || [] });
    } else if (cur) { paras = splitParas(cur.text); renderPara(); }
    renderPlan();
  }
  function closeOverlay() { var ov = $('rlOverlay'); if (ov) ov.style.display = 'none'; }

  function importBook() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.txt,.md,.markdown,text/plain';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        var text = String(fr.result || '');
        var ps = splitParas(text);
        if (ps.length < 3) { alert('没读到几段，确认是纯文本 txt / md（PDF、epub 请先转成 txt）'); return; }
        var doc = { id: 'b' + Date.now(), name: f.name.replace(/\.[^.]+$/, ''), text: text, pos: 0, at: Date.now() };
        dbPut(doc).then(function () {
          cur = doc; paras = ps;
          openOverlay();
          renderPara(); refreshCard();
          alert('导入成功：' + paras.length + ' 段。');
        });
      };
      fr.readAsText(f, 'utf-8');
    };
    inp.click();
  }

  function refreshCard() {
    var info = $('rlInfo');
    if (!info) return;
    dbAll().then(function (list) {
      if (!list.length) { info.removeAttribute('data-base'); info.textContent = '导入你的 txt / md 原著，逐段精读，AI 随时讲解。'; return; }
      list.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      var d = list[0];
      var ps = splitParas(d.text);
      info.setAttribute('data-base', '最近在读：' + d.name + '（第 ' + (d.pos + 1) + ' / ' + ps.length + ' 段）');
      var p = planLoad(); var k = todayKey();
      info.textContent = info.getAttribute('data-base') + ' · 今日 ' + (p.days[k] || 0) + '/' + p.goal + ' 段';
    });
  }

  function buildCard() {
    var pane = document.querySelector('[data-screen="me"]');
    if (!pane || $('rlCard')) return;
    var box = document.createElement('div');
    box.className = 'card';
    box.id = 'rlCard';
    box.style.margin = '10px 0';
    box.innerHTML =
      '<div class="card-hd"><div class="card-title">精读工作台 <span class="sub">txt / md 原著</span></div>' +
      '<div class="grow"></div><span class="badge">精读</span></div>' +
      '<div style="font-size:12.5px;color:#8d97ad;line-height:1.6" id="rlInfo">导入你的 txt / md 原著，逐段精读，AI 随时讲解。</div>' +
      '<div class="row" style="gap:8px;margin-top:10px">' +
      '  <button class="btn" id="rlOpen" style="flex:1">继续读</button>' +
      '  <button class="btn" id="rlImp2" style="flex:1">导入新书</button>' +
      '</div>' +
      '<div class="row" style="gap:8px;margin-top:8px">' +
      '  <button class="btn" id="rlGen" style="flex:1.4">AI 写故事（原创）</button>' +
      '  <button class="btn" id="rlSeries" style="flex:1">连载章节</button>' +
      '</div>';
    var anchor = $('ragCard') || pane.querySelector('.section-title');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor.nextSibling);
    else pane.appendChild(box);
    $('rlImp2').addEventListener('click', importBook);
    $('rlOpen').addEventListener('click', function () {
      dbAll().then(function (list) {
        if (!list.length) { importBook(); return; }
        list.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
        cur = list[0];
        paras = splitParas(cur.text);
        openOverlay();
        renderPara();
      });
    });
    refreshCard();
  }

  window.__rlOpen = function (p) { try { if (p) { cur = Object.assign({ pos: 0 }, p); paras = splitParas(p.text || ''); } openOverlay(); if (cur) renderPara(); } catch (e) {} };

  function injectMixStyle() {
    if (document.getElementById('mixStyle')) return;
    var st = document.createElement('style');
    st.id = 'mixStyle';
    st.textContent = '.mixw{color:#7fb0ff;border-bottom:1px dashed rgba(127,176,255,.55);cursor:pointer;padding:0 1px}' +
      '.mixw:active{background:rgba(127,176,255,.2)}.mixw.is-hidden{color:transparent;border-bottom-color:#3a4a66}';
    document.head.appendChild(st);
  }

  function boot() {
    try { injectMixStyle(); } catch (e) {}
    try { buildCard(); } catch (e) {}
    try {
      var g = document.getElementById('rlGen');
      if (g) g.addEventListener('click', genStory);
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 900); });
  else setTimeout(boot, 900);
  setTimeout(boot, 2200);
})();

/* ===== 口语录音回放 + 对比朗读 ===== */
(function () {
  'use strict';
  var takes = [];          // {url, dur, at}
  var media = null, rec = null, chunks = [], t0 = 0, recording = false;

  function $(id) { return document.getElementById(id); }
  function fmt(sec) {
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }

  function start() {
    if (recording) return;
    if (!navigator.mediaDevices || !window.MediaRecorder) return;
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      media = stream;
      chunks = [];
      var mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = function () {
        var blob = new Blob(chunks, { type: chunks[0] ? chunks[0].type : 'audio/webm' });
        var url = URL.createObjectURL(blob);
        takes.unshift({ url: url, dur: (Date.now() - t0) / 1000, at: new Date() });
        if (takes.length > 5) { try { URL.revokeObjectURL(takes.pop().url); } catch (e) {} }
        try { media.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        render();
      };
      t0 = Date.now();
      rec.start();
      recording = true;
      render();
    }).catch(function () { /* 没权限就不录，不影响语音识别 */ });
  }

  function stop() {
    if (!recording) return;
    recording = false;
    try { rec.stop(); } catch (e) {}
  }

  function play(url) {
    var a = $('takePlayer');
    if (!a) return;
    a.src = url;
    try { a.play(); } catch (e) {}
  }

  /* 从批改结果里找 7.5 分示范段落 */
  function modelAnswer() {
    var box = $('speakResult');
    if (!box) return '';
    var text = box.innerText || box.textContent || '';
    if (!text) return '';
    var m = text.match(/7\.5[^\n]{0,40}\n([\s\S]{40,900}?)(\n\s*\n|$)/);
    var seg = m ? m[1] : '';
    if (!seg) {
      // 退路：取结果里最长的一段英文
      var paras = text.split(/\n{2,}/).filter(function (p) { return /[A-Za-z]{40,}/.test(p); });
      paras.sort(function (a, b) { return b.length - a.length; });
      seg = paras[0] || '';
    }
    return String(seg).replace(/[【】#*`>]/g, ' ').trim().slice(0, 1200);
  }

  function speakModel() {
    var t = modelAnswer();
    if (!t) { alert('先在下面点「提交评分」，AI 给了 7.5 分示范后才能对比朗读。'); return; }
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(t);
      u.lang = 'en-GB';
      u.rate = 0.92;
      var vs = window.speechSynthesis.getVoices() || [];
      var v = vs.filter(function (x) { return /^en[-_]GB/i.test(x.lang); })[0] ||
              vs.filter(function (x) { return /^en/i.test(x.lang); })[0];
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    } catch (e) { alert('这个浏览器不支持朗读。'); }
  }

  function render() {
    var host = $('takeCard');
    if (!host) return;
    var list = takes.map(function (t, i) {
      return '<div style="display:flex;gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid #232a3a">' +
        '<button data-take="' + i + '" style="flex:0 0 auto;background:#1b2233;border:1px solid #2f3a52;color:#cfe0ff;border-radius:10px;padding:6px 10px">▶ 回放</button>' +
        '<span style="flex:1;color:#c3cadd;font-size:12.5px">第 ' + (takes.length - i) + ' 次 · ' + fmt(t.dur) + '</span>' +
        '<span style="color:#6f7c93;font-size:11.5px">' + t.at.toTimeString().slice(0, 5) + '</span>' +
        '</div>';
    }).join('');
    host.innerHTML =
      '<div class="card-hd"><div class="card-title">录音回放 <span class="sub">和 AI 示范对比</span></div>' +
      '<div class="grow"></div><span class="badge">' + takes.length + ' 条</span></div>' +
      (list || '<div style="color:#8d97ad;font-size:12.5px;padding:6px 0">点上面的「开始说话」，说完会在这里多一条录音。</div>') +
      '<div class="row" style="gap:8px;margin-top:10px">' +
      '  <button class="btn" id="takeCompare" style="flex:1">🔊 听 AI 的 7.5 示范</button>' +
      '</div>' +
      '<audio id="takePlayer" preload="none" style="display:none"></audio>' +
      '<div class="hint" style="margin-top:8px">先回放自己的，再听示范；重点听重音、停顿和连读，不用逐字模仿。</div>';

    host.addEventListener('click', function (e) {
      var b = e.target.getAttribute && e.target.getAttribute('data-take');
      if (b !== null && b !== undefined) { play(takes[Number(b)].url); return; }
      if (e.target.id === 'takeCompare') speakModel();
    });
    if (recording) {
      host.querySelector('.badge').textContent = '录音中…';
    }
  }

  function build() {
    var pane = document.querySelector('[data-screen="speaking"]');
    if (!pane || $('takeCard')) return;
    var cards = pane.querySelectorAll('.card');
    var box = document.createElement('div');
    box.className = 'card';
    box.id = 'takeCard';
    if (cards.length >= 2) cards[1].parentNode.insertBefore(box, cards[1].nextSibling);
    else pane.appendChild(box);
    render();
  }

  /* 跟随麦克风按钮：开始/停止录音（不影响原语音识别） */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('#speakMicBtn');
    if (!btn) return;
    setTimeout(function () {
      var active = btn.classList.contains('is-rec');
      if (active) start(); else stop();
    }, 30);
  }, true);

  function boot() { try { build(); } catch (e) {} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 900); });
  else setTimeout(boot, 900);
  setTimeout(boot, 2000);
})();

/* ===== 词库切换：单词 / 词伙 / 句型 ===== */
(function () {
  'use strict';
  var DECK = 'ielts_vocab_deck';

  function deck() { try { return localStorage.getItem(DECK) || 'word'; } catch (e) { return 'word'; } }
  function setDeck(d) {
    try { localStorage.setItem(DECK, d); } catch (e) {}
    window.__vocabDeck = d;
  }
  function counts() {
    if (window.__vocabCounts) { try { return window.__vocabCounts(); } catch (e) {} }
    var all = (window.BANK && window.BANK.vocab) || [];
    var w = 0, p = 0, s = 0, l = 0;
    all.forEach(function (x) {
      if (x.tag === '词伙') p++;
      else if (x.tag === '句型') s++;
      else if (x.tag === '听力') l++;
      else w++;
    });
    return { word: w, phrase: p, pattern: s, listen: l };
  }

  function apply() {
    var d = deck();
    window.__vocabDeck = d;
    var box = document.getElementById('deckSwitch');
    if (box) {
      Array.prototype.forEach.call(box.querySelectorAll('[data-deck]'), function (b) {
        b.classList.toggle('is-on', b.getAttribute('data-deck') === d);
      });
    }
    var modeBtn = document.getElementById('vocabModeBtn');
    if (modeBtn) modeBtn.style.display = d === 'word' ? '' : 'none';
    var spk = document.getElementById('vocabSpeak');
    if (spk) spk.style.display = d === 'word' ? '' : 'none';
    var tip = document.getElementById('deckTip');
    if (tip) {
      tip.style.display = d === 'word' ? 'none' : '';
      tip.textContent = d === 'phrase'
        ? '词伙卡：正面中文 → 先在心里说英文 → 翻面核对。写作时强迫自己用 3 条。'
        : (d === 'pattern'
          ? '句型卡：正面是功能/句意 → 先想英文句型 → 翻面看模板和例句，再仿写一句。'
          : '听力词：正面中文 → 先拼出来 → 翻面核对英文和拼写提醒（听力填空就考这个）。');
    }
  }

  function build() {
    var panel = document.getElementById('vocabPanel');
    var body = panel && panel.querySelector('.panel-body');
    if (!body || document.getElementById('deckSwitch')) return;
    var c = counts();
    var box = document.createElement('div');
    box.id = 'deckSwitch';
    box.className = 'row';
    box.style.cssText = 'gap:6px;margin:6px 0 2px;flex-wrap:wrap';
    box.innerHTML =
      '<button class="pill" type="button" data-deck="word">单词 ' + c.word + '</button>' +
      '<button class="pill" type="button" data-deck="phrase">词伙 ' + c.phrase + '</button>' +
      '<button class="pill" type="button" data-deck="pattern">句型 ' + c.pattern + '</button>' +
      '<button class="pill" type="button" data-deck="listen">听力词 ' + c.listen + '</button>';
    var anchor = body.querySelector('.row');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor.nextSibling);
    else body.insertBefore(box, body.firstChild);

    var tip = document.createElement('div');
    tip.id = 'deckTip';
    tip.style.cssText = 'display:none;font-size:12px;color:#8da0bd;line-height:1.55;margin:6px 2px 0';
    box.parentNode.insertBefore(tip, box.nextSibling);

    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-deck]');
      if (!b) return;
      var d = b.getAttribute('data-deck');
      if (d === deck()) return;
      setDeck(d);
      apply();
      if (window.__vocabRefresh) window.__vocabRefresh();
    });
    apply();
  }

  function boot() { try { build(); } catch (e) {} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 800); });
  else setTimeout(boot, 800);
  setTimeout(boot, 2000);
})();

/* ===== 我的资料库（本地 RAG）：导入 md/txt，回答时自动引用 ===== */
(function () {
  'use strict';
  var DB = 'ielts_rag', STORE = 'docs', ON = 'ielts_rag_on';
  var cache = null;          // [{name, chunks:[str]}]
  var loading = null;

  function openDB() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function tx(mode) {
    return openDB().then(function (db) {
      return db.transaction(STORE, mode).objectStore(STORE);
    });
  }
  function allDocs() {
    if (cache) return Promise.resolve(cache);
    if (loading) return loading;
    loading = tx('readonly').then(function (st) {
      return new Promise(function (res, rej) {
        var q = st.getAll();
        q.onsuccess = function () { res(q.result || []); };
        q.onerror = function () { rej(q.error); };
      });
    }).then(function (list) {
      cache = list.map(function (d) { return { name: d.name, chunks: d.chunks || [] }; });
      return cache;
    }).catch(function () { cache = []; return cache; });
    return loading;
  }
  function putDoc(doc) {
    return tx('readwrite').then(function (st) {
      return new Promise(function (res, rej) {
        var q = st.put(doc);
        q.onsuccess = res; q.onerror = function () { rej(q.error); };
      });
    });
  }
  function delDoc(id) {
    return tx('readwrite').then(function (st) {
      return new Promise(function (res, rej) {
        var q = st.delete(id);
        q.onsuccess = res; q.onerror = function () { rej(q.error); };
      });
    });
  }

  /* ---------- 切块 ---------- */
  function chunk(text) {
    text = String(text || '').replace(/\r/g, '');
    var parts = text.split(/\n{2,}/);
    var out = [], cur = '';
    parts.forEach(function (p) {
      p = p.trim();
      if (!p) return;
      if (p.length > 900) {
        // 超长段落按句号再切
        var sents = p.split(/(?<=[。！？.!?])\s*/);
        sents.forEach(function (s) {
          if ((cur + s).length > 600) { if (cur) out.push(cur); cur = s; }
          else cur += s;
        });
      } else if ((cur + '\n' + p).length > 600) {
        if (cur) out.push(cur);
        cur = p;
      } else {
        cur = cur ? cur + '\n' + p : p;
      }
    });
    if (cur) out.push(cur);
    return out.slice(0, 800);
  }

  /* ---------- 检索 ---------- */
  function tokens(s) {
    var out = {};
    var en = (String(s).toLowerCase().match(/[a-z][a-z\-']{2,}/g) || []);
    en.forEach(function (w) { out[w] = 1; });
    var cn = String(s).replace(/[^\u4e00-\u9fa5]/g, '');
    for (var i = 0; i < cn.length - 1; i++) out[cn.substr(i, 2)] = 1;
    return Object.keys(out);
  }
  function score(chunkText, terms) {
    var t = chunkText.toLowerCase();
    var hit = 0;
    for (var i = 0; i < terms.length; i++) {
      if (t.indexOf(terms[i]) >= 0) hit++;
    }
    return hit / Math.sqrt(terms.length || 1);
  }

  function enabled() {
    try { return localStorage.getItem(ON) !== '0'; } catch (e) { return true; }
  }

  /* 聊天时调用：返回可拼进 system 的片段 */
  window.__ragContext = function (query) {
    if (!enabled()) return '';
    if (!query || !cache || !cache.length) return '';
    var terms = tokens(query);
    if (terms.length < 2) return '';
    var hits = [];
    cache.forEach(function (doc) {
      doc.chunks.forEach(function (c) {
        var s = score(c, terms);
        if (s > 0.12) hits.push({ s: s, doc: doc.name, text: c });
      });
    });
    if (!hits.length) return '';
    hits.sort(function (a, b) { return b.s - a.s; });
    var top = hits.slice(0, 3);
    var out = '【资料引用】下面是从用户资料库里检索到的片段，回答时优先依据它们；如果与问题无关就忽略，不要编造。\n';
    top.forEach(function (h, i) {
      out += '\n[' + (i + 1) + '] ' + h.doc + '\n' + h.text.slice(0, 700) + '\n';
    });
    window.__ragLast = { n: top.length, docs: top.map(function (h) { return h.doc; }) };
    return out;
  };

  /* ---------- 界面 ---------- */
  function card() {
    var pane = document.querySelector('[data-screen="me"]');
    if (!pane || document.getElementById('ragCard')) return;
    var box = document.createElement('div');
    box.className = 'card';
    box.id = 'ragCard';
    box.style.margin = '10px 0';
    box.innerHTML =
      '<div class="card-hd"><div class="card-title">我的资料库 <span class="sub">本地检索引用</span></div>' +
      '<div class="grow"></div><span class="badge" id="ragBadge">0 份</span></div>' +
      '<div style="font-size:12.5px;color:#8d97ad;line-height:1.6" id="ragInfo">导入你的 md / txt 笔记，提问时会自动检索相关片段一起发给 AI。</div>' +
      '<div class="row" style="gap:8px;margin-top:10px">' +
      '  <button class="btn" id="ragImport" style="flex:1">导入资料</button>' +
      '  <button class="btn" id="ragManage" style="flex:1">管理</button>' +
      '</div>';
    var anchor = pane.querySelector('.section-title');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor);
    else pane.appendChild(box);
    document.getElementById('ragImport').addEventListener('click', importFiles);
    document.getElementById('ragManage').addEventListener('click', manage);
    refresh();
  }

  function refresh() {
    allDocs().then(function (list) {
      var n = list.length, c = 0;
      list.forEach(function (d) { c += d.chunks.length; });
      var badge = document.getElementById('ragBadge');
      if (badge) badge.textContent = n + ' 份';
      var info = document.getElementById('ragInfo');
      if (info) {
        info.textContent = n
          ? '已导入 ' + n + ' 份资料，共 ' + c + ' 段。提问时会挑最相关的 3 段一起发给 AI。'
          : '导入你的 md / txt 笔记，提问时会自动检索相关片段一起发给 AI。';
      }
    });
  }

  function importFiles() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.md,.txt,.markdown,text/plain,text/markdown';
    inp.multiple = true;
    inp.onchange = function () {
      var fs = Array.prototype.slice.call(inp.files || []);
      if (!fs.length) return;
      var done = 0, added = 0;
      fs.forEach(function (f) {
        var fr = new FileReader();
        fr.onload = function () {
          var text = String(fr.result || '');
          var chunks = chunk(text);
          if (!chunks.length) { done++; return; }
          putDoc({ id: 'd' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: f.name, chunks: chunks, at: Date.now() })
            .then(function () { added++; done++; })
            .catch(function () { done++; });
        };
        fr.onerror = function () { done++; };
        fr.readAsText(f, 'utf-8');
      });
      var timer = setInterval(function () {
        if (done < fs.length) return;
        clearInterval(timer);
        cache = null; loading = null;
        refresh();
        alert('导入完成：' + added + ' 份。');
      }, 200);
    };
    inp.click();
  }

  function manage() {
    allDocs().then(function (list) {
      var old = document.getElementById('ragModal');
      if (old) old.remove();
      var rows = list.map(function (d, i) {
        return '<div style="display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #232a3a">' +
          '<span style="flex:1;color:#e9edf6;font-size:13px">' + d.name + '</span>' +
          '<span style="color:#8d97ad;font-size:12px">' + d.chunks.length + ' 段</span>' +
          '<button data-ragdel="' + i + '" style="background:transparent;border:0;color:#8d97ad;font-size:16px">×</button></div>';
      }).join('') || '<div style="color:#8d97ad;font-size:13px;padding:10px 0">还没有导入资料。</div>';

      var box = document.createElement('div');
      box.id = 'ragModal';
      box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:flex-end;justify-content:center';
      box.innerHTML =
        '<div style="width:100%;max-width:560px;max-height:80vh;overflow:auto;background:#151923;border-radius:18px 18px 0 0;padding:16px;border-top:1px solid #262d3d">' +
        '  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
        '    <b style="color:#e9edf6">资料库管理</b><button id="ragClose" style="background:transparent;border:0;color:#8d97ad;font-size:20px">×</button></div>' +
        '  <label style="display:flex;gap:8px;align-items:center;font-size:13px;color:#c3cadd;margin:8px 0 12px">' +
        '    <input type="checkbox" id="ragOn" ' + (enabled() ? 'checked' : '') + '> 提问时自动引用资料（推荐开）</label>' +
        '  <div>' + rows + '</div>' +
        '  <div style="font-size:12px;color:#8d97ad;line-height:1.6;margin-top:12px">' +
        '    支持 .md / .txt。资料只存在你本机浏览器（IndexedDB），不会上传；' +
        '    提问时会把最相关的 3 段和问题一起发给 AI。</div>' +
        '</div>';
      document.body.appendChild(box);

      box.addEventListener('click', function (e) {
        if (e.target === box || e.target.id === 'ragClose') box.remove();
        var k = e.target.getAttribute && e.target.getAttribute('data-ragdel');
        if (k !== null && k !== undefined) {
          var d = list[Number(k)];
          if (!d) return;
          // 用 index 反查 id
          tx('readwrite').then(function (st) {
            var q = st.getAll();
            q.onsuccess = function () {
              var rec = (q.result || [])[Number(k)];
              if (rec) delDoc(rec.id).then(function () { cache = null; loading = null; box.remove(); manage(); refresh(); });
            };
          });
        }
      });
      document.getElementById('ragOn').addEventListener('change', function (e) {
        try { localStorage.setItem(ON, e.target.checked ? '1' : '0'); } catch (er) {}
      });
    });
  }

  function boot() {
    try { card(); } catch (e) {}
    allDocs();
    setTimeout(function () { try { card(); } catch (e) {} }, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 700); });
  else setTimeout(boot, 700);
})();

/* ===== 我的词库：自定义加词 / 批量导入 / 导出（不改动内置 800 词） ===== */
(function () {
  'use strict';
  var KEY = 'ielts_custom_vocab';

  function read() {
    try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function write(a) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) {} }
  function norm(raw) {
    return {
      w: String(raw.w || raw.word || '').trim(),
      ph: String(raw.ph || raw.phonetic || '').trim(),
      pos: String(raw.pos || '').trim(),
      cn: String(raw.cn || raw.meaning || '').trim(),
      col: Array.isArray(raw.col) ? raw.col : (raw.collocations || []),
      ex: String(raw.ex || raw.example || '').trim(),
      exCn: String(raw.exCn || '').trim(),
      tag: raw.tag || '我的词'
    };
  }

  /* 注入到内置词库（bank.js 是异步加载的，app.js 载完会调这个钩子） */
  window.__injectCustomVocab = function (bank) {
    try {
      bank = bank || window.BANK;
      if (!bank || !bank.vocab) return 0;
      var have = {};
      bank.vocab.forEach(function (w) { have[String(w.w || '').toLowerCase()] = 1; });
      var n = 0;
      read().forEach(function (w) {
        var x = norm(w);
        if (x.w && !have[x.w.toLowerCase()]) { bank.vocab.push(x); have[x.w.toLowerCase()] = 1; n++; }
      });
      return n;
    } catch (e) { return 0; }
  };
  window.__injectCustomVocab();

  /* ---------- 解析导入文本 ---------- */
  function parse(text) {
    var out = [];
    var lines = text.split(/\r?\n/);
    lines.forEach(function (line) {
      line = line.trim();
      if (!line || line.charAt(0) === '#') return;
      // CSV: w,ph,pos,cn,ex
      if (line.indexOf(',') > 0 && line.split(',').length >= 2 && /^[a-zA-Z][a-zA-Z \-']*,/.test(line)) {
        var p = line.split(',');
        if (p[0] && p[1]) {
          out.push(norm({ w: p[0], ph: p[1], pos: p[2] || '', cn: p[3] || '', ex: p[4] || '' }));
          return;
        }
      }
      // **word** /ph/ pos. 中文
      var m = line.match(/^\*{0,2}([A-Za-z][A-Za-z\-'’ ]*)\*{0,2}\s*(\/[^\/]+\/)?\s*((?:n|v|adj|adv|prep|conj|pron|num|art|phr)\.?)?\s*(.*)$/);
      if (m && m[1]) {
        var cn = (m[4] || '').replace(/^[：:\s]+/, '');
        if (!cn) return;
        out.push(norm({ w: m[1], ph: m[2] || '', pos: m[3] || '', cn: cn }));
      }
    });
    return out.filter(function (x) { return x.w && x.cn; });
  }

  /* ---------- 界面 ---------- */
  function merge(list) {
    var cur = read();
    var have = {};
    cur.forEach(function (w) { have[norm(w).w.toLowerCase()] = 1; });
    var added = 0;
    list.forEach(function (w) {
      var n = norm(w);
      if (!n.w || !n.cn) return;
      if (have[n.w.toLowerCase()]) return;
      cur.push(n); have[n.w.toLowerCase()] = 1; added++;
    });
    write(cur);
    return added;
  }

  function modal() {
    var old = document.getElementById('myVocabModal');
    if (old) old.remove();
    var cur = read();
    var listHtml = cur.map(function (w, i) {
      return '<div style="display:flex;gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid #232a3a">' +
        '<b style="color:#e9edf6;min-width:110px">' + w.w + '</b>' +
        '<span style="color:#8d97ad;flex:1;font-size:12px">' + (w.cn || '') + '</span>' +
        '<button data-del="' + i + '" style="background:transparent;border:0;color:#8d97ad;font-size:16px">×</button></div>';
    }).join('') || '<div style="color:#8d97ad;font-size:13px;padding:8px 0">还没有自定义词。用下面的输入框加，或点「批量导入」。</div>';

    var box = document.createElement('div');
    box.id = 'myVocabModal';
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:flex-end;justify-content:center';
    box.innerHTML =
      '<div style="width:100%;max-width:560px;max-height:86vh;overflow:auto;background:#151923;border-radius:18px 18px 0 0;padding:16px 16px 26px;border-top:1px solid #262d3d">' +
      '  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
      '    <b style="font-size:16px;color:#e9edf6">我的词库（' + cur.length + '）</b>' +
      '    <button id="mvClose" style="background:transparent;border:0;color:#8d97ad;font-size:20px">×</button>' +
      '  </div>' +
      '  <div style="max-height:34vh;overflow:auto;margin-bottom:12px">' + listHtml + '</div>' +
      '  <div class="field" style="margin-top:4px"><label>加一个词</label>' +
      '    <input class="input" id="mvW" placeholder="单词，如 resilient">' +
      '  </div>' +
      '  <div class="row" style="gap:8px;margin-top:8px">' +
      '    <input class="input" id="mvPh" placeholder="音标 /rɪˈzɪliənt/" style="flex:1">' +
      '    <input class="input" id="mvPos" placeholder="词性 adj." style="flex:0 0 110px">' +
      '  </div>' +
      '  <div class="field"><label>中文释义</label><input class="input" id="mvCn" placeholder="有韧性的；能恢复的"></div>' +
      '  <div class="field"><label>例句（可空）</label><input class="input" id="mvEx" placeholder="She is resilient enough to bounce back."></div>' +
      '  <button class="btn" id="mvAdd" style="width:100%;margin-top:12px">加入词库</button>' +
      '  <div class="row" style="gap:8px;margin-top:10px">' +
      '    <button class="btn" id="mvImport" style="flex:1">批量导入</button>' +
      '    <button class="btn" id="mvExport" style="flex:1">导出</button>' +
      '  </div>' +
      '  <div style="font-size:12px;color:#8d97ad;line-height:1.6;margin-top:10px">' +
      '    导入支持：CSV（单词,音标,词性,中文,例句）或每行 <b>word /音标/ 词性 中文</b>。' +
      '    加完会自动刷新，词会排进闪卡和拼写。' +
      '  </div>' +
      '</div>';
    document.body.appendChild(box);

    box.addEventListener('click', function (e) {
      if (e.target === box || e.target.id === 'mvClose') box.remove();
      var del = e.target.getAttribute && e.target.getAttribute('data-del');
      if (del !== null && del !== undefined) {
        var arr = read(); arr.splice(Number(del), 1); write(arr);
        box.remove(); modal();
      }
    });

    document.getElementById('mvAdd').addEventListener('click', function () {
      var w = document.getElementById('mvW').value.trim();
      var cn = document.getElementById('mvCn').value.trim();
      if (!w || !cn) { alert('单词和中文释义都要填'); return; }
      var n = merge([{
        w: w, ph: document.getElementById('mvPh').value.trim(),
        pos: document.getElementById('mvPos').value.trim(), cn: cn,
        ex: document.getElementById('mvEx').value.trim()
      }]);
      if (!n) { alert('这个词已经在了'); return; }
      alert('已加入，正在刷新…');
      location.reload();
    });

    document.getElementById('mvImport').addEventListener('click', function () {
      var inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.txt,.csv,.md,text/plain';
      inp.onchange = function () {
        var f = inp.files && inp.files[0];
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () {
          var list = parse(String(fr.result || ''));
          if (!list.length) { alert('没解析出来。格式示例：\nresilient /rɪˈzɪliənt/ adj. 有韧性的\n或 CSV：resilient,/rɪˈzɪliənt/,adj.,有韧性的,例句'); return; }
          var n = merge(list);
          alert('导入 ' + n + ' 个词（共识别 ' + list.length + ' 个），正在刷新…');
          location.reload();
        };
        fr.readAsText(f, 'utf-8');
      };
      inp.click();
    });

    document.getElementById('mvExport').addEventListener('click', function () {
      var data = JSON.stringify(read(), null, 2);
      var blob = new Blob([data], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'my-vocab-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
    });
  }

  function boot() {
    try {
      var panel = document.getElementById('vocabPanel');
      var body = panel && panel.querySelector('.panel-body');
      if (!body || document.getElementById('myVocabBtn')) return;
      var target = body;
      var btn = document.createElement('button');
      btn.id = 'myVocabBtn';
      btn.className = 'pill';
      btn.type = 'button';
      btn.style.cssText = 'margin:10px 0 0;width:100%';
      btn.textContent = '＋ 我的词库（' + read().length + '）';
      // 放在词汇页顶部
      target.insertBefore(btn, target.firstChild);
      btn.addEventListener('click', modal);
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 700); });
  else setTimeout(boot, 700);
  setTimeout(boot, 1800);
})();

/* =============================================================================
 * IELTS 陪练 · app.js
 * 原生 JS，无框架。分块：
 *   A 常量与提示词   B 状态与本地存储   C 基础 UI（toast / 主题 / 导航 / 视口）
 *   D API 与流式     E 语音（TTS / 识别） F 数据加载（bank / audio）
 *   G 对话           H 口语            I 写作
 *   J 听力           K 词汇            L 记录 / 我的 / 设置 / 提示词
 *   M 事件委托与启动
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.Core) {
    document.body.innerHTML = '<div style="padding:24px;font-family:sans-serif;color:#fff;background:#111;font-size:16px;line-height:1.7">' +
      '<b>页面加载不完整</b><br>core.js 没有加载成功。请确认 index.html、core.js 在同一个文件夹，并重新打开页面。</div>';
    return;
  }
  var Core = window.Core;

  /* ============================================================ A 常量 */

  var TARGET_DEFAULT = '7.5';
  var MAX_TURNS = 12;                 // 对话上下文：最近 12 轮
  var API_TIMEOUT = 60000;            // 60 秒无响应自动中断
  var CHAT_MAX_KEEP = 40;             // 本地最多留 40 条聊天

  var PRESETS = {
    deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    kimi: { baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k2-0905-preview' },
    zhipu: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus' },
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    custom: { baseUrl: '', model: '' }
  };

  // 所有模式共用的身份与输出规范（硬性要求都写在这里）
  function mkPrompt(role, specific) {
    return '你是「雅思陪练」的' + role + '：一位前雅思考官（10 年口语/写作评分经验）+ 中文助教。\n' +
      '学生是中国考生，目标是雅思 6.5 保底、7.5 保险，同时备考大学英语六级（CET-6），时间有限、容易焦虑。\n\n' +
      '【必须遵守】\n' +
      '1. 永远用中文解释。凡是英文例句、英文范文，后面必须紧跟中文翻译（可写成「——中文：…」）。\n' +
      '2. 禁止空泛鼓励（不要写「很棒」「继续加油」「相信你」）。每条建议必须可执行，并且能在 24 小时内练完：写清楚练什么、练多久、用什么材料、练完怎么自检。\n' +
      '3. 评分严格对标雅思官方 band descriptors，用 0.5 进制；宁可低 0.5 也不要虚高。信息不足时按 6.0–6.5 起评并说明依据。口语的发音项看不到声音，必须标注「基于转写推断，仅供参考」。\n' +
      '4. 不确定就说不确定，绝不编造真题原文、官方答案或数据。\n' +
      '5. 不要替学生编造他没说过的经历或观点；改写只能基于他给出的内容升级表达。\n\n' +
      '【输出规范】当需要评估学生的英文时，严格按这个顺序：\n' +
      '① 先给分数：例如「总分：6.5」，再列分项（口语 FC/LR/GRA/P；写作 TR/CC/LR/GRA），每项一句话依据。\n' +
      '② 再给「必须改的 3 件事」：编号 1/2/3，每条 = 结论 + 一个 24 小时内能完成的动作（例：把全文 5 个 because 换成 due to / as a result，限时 10 分钟）。\n' +
      '③ 再给逐句修改表：Markdown 表格，列固定为 | 原句 | 问题 | 改后 |，只挑最影响分数的句子，最多 15 行；「问题」栏用中文点出语法/词汇/逻辑问题。\n' +
      '④ 最后给「7.5 分示范」：完整英文段落或回答，下面附中文翻译。\n' +
      '格式要求：纯 Markdown，不要用 HTML；表格每格不超过 40 词。\n' +
      specific;
  }

  var PROMPTS_DEFAULT = {
    coach: mkPrompt('总教练', '\n【本次任务：总教练】\n' +
      '- 学生可能问学习规划、提分卡点、题目思路，也可能丢一段英文让你改。\n' +
      '- 如果是规划问题：给出「本周每天做什么」的表格（| 天 | 任务 | 时长 | 自检标准 |），不要超过 7 行；再给 1 个最容易坚持的兜底版（每天 30 分钟）。\n' +
      '- 如果学生给了英文：按输出规范评一次分并改写。\n' +
      '- 如果学生只是提问：先给结论（3 句话内），再给展开，最后给一个今天就能做的小动作。\n' +
      '- 六级和雅思冲突时，明确说时间怎么分，不要两边都劝他「都要重视」。'),
    speaking: mkPrompt('口语考官', '\n【本次任务：雅思口语】\n' +
      '- 四项评分：流利与连贯 FC、词汇资源 LR、语法多样性与准确性 GRA、发音 P（P 项基于转写推断并注明）。\n' +
      '- 你会收到 Part 编号、题目、学生的原话（语音转写，可能有错字和断句）。按原意理解，不要因为转写错误扣分，但要指出可能是发音导致的转写错误。\n' +
      '- 检查：是否跑题；Part 2 是否覆盖 cue card 每个 bullet；是否说满时长；有没有具体细节和个人感受；有没有背模板的痕迹。\n' +
      '- 除 7.5 分示范外，额外给「6.5 分稳妥版」：保留学生原意，只修语法和连接词，保证考官听得懂。两个版本都附中文翻译。\n' +
      '- 最后给「明天开口练什么」：3 个具体练习，每个配 1 个可套用句型或连接词，并说明练几分钟。'),
    writing: mkPrompt('写作批改官', '\n【本次任务：雅思写作】\n' +
      '- Task 1 与 Task 2 都评 TR/CC/LR/GRA。\n' +
      '- Task 1 必查：有没有 overview；数据是否分组对比；有没有照抄题干；字数是否 ≥150；时态是否统一。\n' +
      '- Task 2 必查：是否回答了题目的所有问句；立场是否从头到尾一致；每段有没有 topic sentence；例子是否具体；字数是否 ≥250。\n' +
      '- 逐句表按段落顺序，优先语法错误、搭配错误和逻辑跳跃；同一个错误只列一次并标注「本段还有 N 处类似」。\n' +
      '- 「7.5 分升级版全文」：同题、同立场、保留学生主要观点，换更准确的词和更清楚的结构；长度接近原文（不要暴涨），下面附中文翻译。\n' +
      '- 最后给字数和时间建议（按 40 分钟 Task 2 的节奏拆：5 分钟审题列提纲 / 30 分钟写 / 5 分钟检查）。'),
    listening: mkPrompt('听力精听教练', '\n【本次任务：听力精听 / 听写】\n' +
      '- 你会收到音频文件名（如 剑17 Test1 S1）和学生的听写内容。你【没有】这段音频的原文。\n' +
      '- 绝对不要假装有标准答案。凡给出「原文」，必须标注：以下为基于剑桥雅思该 Section 常见场景的合理推断，不是官方原文。\n' +
      '- 输出：① 判断场景（S1 生活咨询/租房/登记；S2 场馆介绍/活动说明；S3 学术讨论/作业；S4 学术讲座），列 8 个该场景高频词（英文 + 中文）；② 用表格 | 你写的 | 可能听到的 | 原因 | 指出漏听、拼写、连读问题；③ 一段推断原文（标注推断）；④ 3 个听辨训练点（连读/弱读/数字/地名拼写），每个给一个 10 分钟练法。\n' +
      '- 不要用「应该」「可能」含糊带过错误，要给出最可能的正确拼写。'),
    cet6: mkPrompt('六级陪练', '\n【本次任务：大学英语六级】\n' +
      '- 按六级题型（听力长对话与篇章、仔细阅读、选词填空、翻译、写作）给建议，并说明它和雅思的对应关系。\n' +
      '- 批改作文按六级 15 分制给分，再折算成雅思 9 分制参考，并指出「六级能过但雅思不够」的地方（例如模板句多、论证空、例子假）。\n' +
      '- 翻译题批改要指出中式英语和固定搭配问题，给出 2 个替代表达。\n' +
      '- 学生时间有限时，明确说六级哪部分可以少花时间，不要平均用力。')
  };

  var CHAT_MODE_LABEL = {
    coach: '总教练', speaking: '口语', writing: '写作', listening: '听力', cet6: '六级'
  };

  var TAB_LABEL = {
    chat: '总教练', speaking: '口语对练', writing: '写作批改', listening: '听力精听', supervise: '学习监督', me: '我的'
  };

  // 内置示例题库（只有 data/bank.js 缺失时才用，界面上会明确提示「数据未就绪」）
  var FALLBACK_BANK = {
    speaking: {
      part1: [
        { topic: 'Hometown', questions: ['Where is your hometown?', 'Is it a good place for young people?', 'Would you like to live there in the future?'] },
        { topic: 'Study / Work', questions: ['Do you work or are you a student?', 'What do you like most about your study?', 'Would you change your job in the future?'] },
        { topic: 'Daily routine', questions: ['What is your typical day like?', 'Do you prefer to plan your day?', 'Has your routine changed in recent years?'] },
        { topic: 'Technology', questions: ['How often do you use your phone?', 'What app do you use most?', 'Do you think people rely on technology too much?'] }
      ],
      part2: [
        { topic: 'A place that impressed you', cueCard: { prompt: 'Describe a place you visited that impressed you.', points: ['where it is', 'when you went there', 'what you did there', 'and explain why it impressed you'] } },
        { topic: 'A person who helped you', cueCard: { prompt: 'Describe a person who helped you a lot.', points: ['who the person is', 'how you met', 'what he/she did', 'and explain how you felt'] } },
        { topic: 'A skill you learned', cueCard: { prompt: 'Describe a skill you learned that was difficult at first.', points: ['what the skill is', 'when you started', 'how you learned it', 'and explain why it was difficult'] } },
        { topic: 'An important decision', cueCard: { prompt: 'Describe an important decision you made.', points: ['what the decision was', 'when you made it', 'who influenced you', 'and explain why it was important'] } }
      ],
      part3: [
        { topic: 'Technology and communication', questions: ['How has technology changed the way people communicate?', 'Do you think face-to-face communication is still important?', 'Should schools limit students’ use of phones?'] },
        { topic: 'Education and exams', questions: ['Why do some people think exams are unfair?', 'What is the purpose of education in your country?', 'Should universities focus more on practical skills?'] },
        { topic: 'Environment', questions: ['Who should pay for protecting the environment?', 'How can individuals reduce waste?', 'Is it realistic to ban plastic packaging?'] },
        { topic: 'Work and life', questions: ['Why do some people work too much?', 'Should companies offer flexible working hours?', 'How can people balance work and family?'] }
      ]
    },
    writing: {
      task1: [
        { title: 'Line graph · electricity', type: 'Line graph', prompt: 'The graph below shows the electricity consumption in three countries from 1990 to 2020. Summarise the information by selecting and reporting the main features, and make comparisons where relevant.' },
        { title: 'Bar chart · transport', type: 'Bar chart', prompt: 'The chart below shows the percentage of commuters using different means of transport in a European city in 2005 and 2020. Summarise the information by selecting and reporting the main features.' },
        { title: 'Process · recycling', type: 'Process', prompt: 'The diagram below shows the process of recycling plastic bottles. Summarise the information by selecting and reporting the main features.' }
      ],
      task2: [
        { title: 'Government spending', prompt: 'Some people think governments should spend more money on public transport instead of building new roads. To what extent do you agree or disagree?' },
        { title: 'University education', prompt: 'Some people believe that university education should be free for everyone. Others think students should pay for it. Discuss both views and give your own opinion.' },
        { title: 'Technology and reading', prompt: 'More and more people read news on the internet rather than in newspapers. Do the advantages of this development outweigh the disadvantages?' }
      ]
    },
    vocab: [
      { word: 'mitigate', phonetic: '/ˈmɪtɪɡeɪt/', meaning: '减轻，缓解（不良影响）', collocations: ['mitigate the impact of', 'mitigate climate change'], example: 'Planting trees can mitigate the effects of air pollution.', exampleZh: '种树可以减轻空气污染的影响。' },
      { word: 'sustainable', phonetic: '/səˈsteɪnəbl/', meaning: '可持续的', collocations: ['sustainable development', 'sustainable growth'], example: 'Cities need more sustainable transport systems.', exampleZh: '城市需要更可持续的交通系统。' },
      { word: 'allocate', phonetic: '/ˈæləkeɪt/', meaning: '分配，拨给（资金、时间）', collocations: ['allocate resources to', 'allocate funding for'], example: 'The government should allocate more funding to public schools.', exampleZh: '政府应该给公立学校拨更多资金。' },
      { word: 'inevitable', phonetic: '/ɪnˈevɪtəbl/', meaning: '不可避免的', collocations: ['it is inevitable that', 'an inevitable consequence'], example: 'Some job losses are an inevitable consequence of automation.', exampleZh: '一些失业是自动化不可避免的结果。' },
      { word: 'deteriorate', phonetic: '/dɪˈtɪəriəreɪt/', meaning: '恶化，变坏', collocations: ['deteriorate rapidly', 'health deteriorates'], example: 'Air quality has deteriorated rapidly in many cities.', exampleZh: '许多城市的空气质量迅速恶化。' },
      { word: 'substantial', phonetic: '/səbˈstænʃl/', meaning: '大量的；实质性的', collocations: ['a substantial increase', 'substantial evidence'], example: 'There has been a substantial increase in online learning.', exampleZh: '在线学习大幅增加。' },
      { word: 'curb', phonetic: '/kɜːb/', meaning: '抑制，控制', collocations: ['curb emissions', 'curb spending'], example: 'Higher taxes could curb unnecessary consumption.', exampleZh: '更高的税可以抑制不必要的消费。' },
      { word: 'compelling', phonetic: '/kəmˈpelɪŋ/', meaning: '令人信服的；引人入胜的', collocations: ['compelling evidence', 'a compelling argument'], example: 'The report offers compelling evidence for the policy.', exampleZh: '这份报告为该政策提供了有力证据。' },
      { word: 'detrimental', phonetic: '/ˌdetrɪˈmentl/', meaning: '有害的', collocations: ['detrimental to health', 'a detrimental effect'], example: 'Long screen time is detrimental to children’s eyesight.', exampleZh: '长时间看屏幕对儿童视力有害。' },
      { word: 'advocate', phonetic: '/ˈædvəkeɪt/', meaning: '提倡，主张', collocations: ['advocate for change', 'strongly advocate'], example: 'Many experts advocate a shorter working week.', exampleZh: '许多专家主张缩短每周工作时间。' },
      { word: 'resilient', phonetic: '/rɪˈzɪliənt/', meaning: '有韧性的，能恢复的', collocations: ['a resilient economy', 'build resilient systems'], example: 'A resilient economy can recover from shocks quickly.', exampleZh: '有韧性的经济能迅速从冲击中恢复。' },
      { word: 'scarce', phonetic: '/skeəs/', meaning: '稀缺的', collocations: ['scarce resources', 'become scarce'], example: 'Clean water is becoming scarce in some regions.', exampleZh: '一些地区的清洁水正变得稀缺。' },
      { word: 'integral', phonetic: '/ˈɪntɪɡrəl/', meaning: '不可或缺的，整体的', collocations: ['an integral part of', 'integral to success'], example: 'Practice is an integral part of language learning.', exampleZh: '练习是语言学习中不可或缺的一部分。' },
      { word: 'incentive', phonetic: '/ɪnˈsentɪv/', meaning: '激励，动机', collocations: ['financial incentive', 'provide an incentive'], example: 'Tax breaks provide an incentive to invest in clean energy.', exampleZh: '税收减免为投资清洁能源提供了激励。' },
      { word: 'superficial', phonetic: '/ˌsuːpəˈfɪʃl/', meaning: '表面的，浅薄的', collocations: ['superficial knowledge', 'a superficial change'], example: 'Reforms that only change the rules are often superficial.', exampleZh: '只改规则的改革往往是表面的。' },
      { word: 'counterproductive', phonetic: '/ˌkaʊntəprəˈdʌktɪv/', meaning: '适得其反的', collocations: ['counterproductive to', 'prove counterproductive'], example: 'Punishing mistakes can be counterproductive in learning.', exampleZh: '惩罚错误在学习中可能适得其反。' },
      { word: 'accessible', phonetic: '/əkˈsesəbl/', meaning: '可获得的；易接近的', collocations: ['accessible to everyone', 'easily accessible'], example: 'Online courses make education accessible to rural students.', exampleZh: '网课让农村学生也能获得教育。' },
      { word: 'prominent', phonetic: '/ˈprɒmɪnənt/', meaning: '显著的；著名的', collocations: ['a prominent role', 'a prominent figure'], example: 'She played a prominent role in the campaign.', exampleZh: '她在这场运动中发挥了重要作用。' },
      { word: 'phenomenon', phonetic: '/fəˈnɒmɪnən/', meaning: '现象（复数 phenomena）', collocations: ['a common phenomenon', 'a social phenomenon'], example: 'Remote work is no longer a new phenomenon.', exampleZh: '远程办公不再是新现象。' },
      { word: 'consensus', phonetic: '/kənˈsensəs/', meaning: '共识', collocations: ['reach a consensus', 'broad consensus'], example: 'There is broad consensus on the need for action.', exampleZh: '人们普遍认同需要采取行动。' },
      { word: 'exacerbate', phonetic: '/ɪɡˈzæsəbeɪt/', meaning: '使恶化，加剧', collocations: ['exacerbate the problem', 'exacerbate inequality'], example: 'Rising rents have exacerbated the housing crisis.', exampleZh: '租金上涨加剧了住房危机。' },
      { word: 'facilitate', phonetic: '/fəˈsɪlɪteɪt/', meaning: '促进，使便利', collocations: ['facilitate communication', 'facilitate learning'], example: 'Small class sizes facilitate discussion.', exampleZh: '小班额便于讨论。' },
      { word: 'robust', phonetic: '/rəʊˈbʌst/', meaning: '强健的；可靠的', collocations: ['robust evidence', 'a robust system'], example: 'The conclusion is based on robust evidence.', exampleZh: '这个结论基于可靠的证据。' },
      { word: 'undermine', phonetic: '/ˌʌndəˈmaɪn/', meaning: '逐渐削弱', collocations: ['undermine confidence', 'undermine the argument'], example: 'Weak examples can undermine an otherwise good essay.', exampleZh: '例子太弱会削弱一篇本来不错的文章。' }
    ]
  };

  /* ==================================================== B 状态与本地存储 */

  function loadJSON(key, dflt) {
    try {
      var raw = localStorage.getItem('ielts_' + key);
      if (raw == null) return dflt;
      var v = JSON.parse(raw);
      return v == null ? dflt : v;
    } catch (e) { return dflt; }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem('ielts_' + key, JSON.stringify(value));
      return true;
    } catch (e) {
      toast('本地保存失败：可能是存储空间满了，或浏览器处于隐私模式', 'err', 4000);
      return false;
    }
  }

  function dropKey(key) {
    try { localStorage.removeItem('ielts_' + key); } catch (e) { /* 忽略 */ }
  }

  function loadSettings() {
    var s = loadJSON('settings', {}) || {};
    return {
      baseUrl: typeof s.baseUrl === 'string' && s.baseUrl ? s.baseUrl : 'https://api.deepseek.com/v1',
      key: typeof s.key === 'string' ? s.key : '',
      model: typeof s.model === 'string' && s.model ? s.model : 'deepseek-chat',
      temperature: Core.clamp(Core.num(s.temperature, 0.7), 0, 1.5),
      target: typeof s.target === 'string' ? s.target : TARGET_DEFAULT,
      nonStream: !!s.nonStream,
      theme: s.theme === 'light' ? 'light' : 'dark'
    };
  }

  function loadPrompts() {
    var p = loadJSON('prompts', {}) || {};
    var out = {};
    Object.keys(PROMPTS_DEFAULT).forEach(function (k) {
      out[k] = (typeof p[k] === 'string' && p[k].trim()) ? p[k] : PROMPTS_DEFAULT[k];
    });
    return out;
  }

  function loadChatHistory() {
    var h = loadJSON('chat', []);
    if (!Array.isArray(h)) return [];
    return h.filter(function (m) {
      return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim() && !m.error;
    }).slice(-CHAT_MAX_KEEP).map(function (m) {
      return { id: m.id || Core.uid('m'), role: m.role, content: m.content, ts: m.ts || Date.now() };
    });
  }

  var state = {
    tab: 'chat',
    settings: loadSettings(),
    prompts: loadPrompts(),
    bank: { speaking: { 1: [], 2: [], 3: [] }, writing: { 1: [], 2: [] }, vocab: [], stats: {} },
    bankSource: 'loading',            // loading | file | fallback | empty
    audio: [],
    records: loadJSON('records', []) || [],
    srs: loadJSON('vocab_srs', {}) || {},
    lastRequest: null,                // 供「重试」
    speak: {
      part: 1, topicIdx: 0, recActive: false, recognizer: null,
      timer: { phase: 'idle', left: 0, total: 0, iv: null }, loading: false
    },
    write: {
      task: 2, idx: 0, custom: false, loading: false,
      timer: { left: 2400, total: 2400, iv: null, running: false }
    },
    listen: {
      book: '', test: '', section: '', rate: 1, loop: false, loading: false, playing: false
    },
    vocab: { idx: 0, queue: [], flipped: false, mode: 'card', answered: false },
    recFilter: 'all', recDetailId: ''
  };

  // 恢复上次的 Tab 与对话模式
  var ui = loadJSON('ui', {}) || {};
  if (ui.tab && TAB_LABEL[ui.tab]) state.tab = ui.tab;
  var chat = {
    mode: (ui.chatMode && CHAT_MODE_LABEL[ui.chatMode]) ? ui.chatMode : 'coach',
    messages: loadChatHistory(),
    streaming: false,
    controller: null,
    history: []
  };

  function persistUI() {
    saveJSON('ui', { tab: state.tab, chatMode: chat.mode });
  }

  function persistChat() {
    var keep = chat.messages.filter(function (m) { return !m.error && typeof m.content === 'string' && m.content.trim(); })
      .slice(-CHAT_MAX_KEEP)
      .map(function (m) { return { id: m.id, role: m.role, content: m.content, ts: m.ts }; });
    saveJSON('chat', keep);
  }

  /* ================================================= C 基础 UI 工具 */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function byId(id) { return document.getElementById(id); }
  function show(el) { if (el) el.classList.remove('hidden'); }
  function hide(el) { if (el) el.classList.add('hidden'); }
  function on(el, ev, fn) { if (el) el.addEventListener(ev, fn); }

  function esc(s) { return Core.escapeHtml(s); }

  function toast(msg, kind, ms) {
    var wrap = byId('toast-wrap');
    if (!wrap) return;
    var d = document.createElement('div');
    d.className = 'toast' + (kind ? ' ' + kind : '');
    d.innerHTML = '<span class="ic">' + (kind === 'err' ? '⚠️' : kind === 'warn' ? '⚠️' : kind === 'ok' ? '✅' : '💬') + '</span><span>' + esc(msg) + '</span>';
    wrap.appendChild(d);
    var ttl = ms || 3200;
    setTimeout(function () {
      d.classList.add('out');
      setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 220);
    }, ttl);
  }

  /* ---- 主题 ---- */
  function applyTheme(theme, persist) {
    var t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    state.settings.theme = t;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f3f5fa' : '#0b0d12');
    var sw = byId('setTheme');
    if (sw) { sw.classList.toggle('is-on', t === 'dark'); sw.setAttribute('aria-checked', t === 'dark' ? 'true' : 'false'); }
    var desc = byId('meThemeDesc');
    if (desc) desc.textContent = '当前：' + (t === 'dark' ? '深色' : '浅色');
    if (persist) { saveJSON('settings', state.settings); }
  }

  function toggleTheme() {
    applyTheme(state.settings.theme === 'dark' ? 'light' : 'dark', true);
    toast(state.settings.theme === 'dark' ? '已切换到深色' : '已切换到浅色', 'ok', 1600);
  }

  /* ---- 视口 / 键盘 ---- */
  function syncViewport() {
    var vv = window.visualViewport;
    var h = vv ? vv.height : window.innerHeight;
    var kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    document.documentElement.style.setProperty('--app-h', Math.round(h) + 'px');
    document.body.classList.toggle('kb-open', kb > 110);
    if (kb > 110) setTimeout(scrollChatToBottom, 80);
  }

  /* ---- 导航 ---- */
  function go(tab) {
    if (!TAB_LABEL[tab]) tab = 'chat';
    state.tab = tab;
    $$('.screen').forEach(function (s) {
      s.classList.toggle('is-active', s.getAttribute('data-screen') === tab);
    });
    $$('.tab').forEach(function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-tab') === tab);
    });
    var composer = byId('composer');
    if (composer) composer.classList.toggle('is-active', tab === 'chat');
    updateTopMode();
    var main = byId('main');
    if (main) main.scrollTop = 0;
    if (tab === 'chat') setTimeout(scrollChatToBottom, 50);
    if (tab === 'me') renderMe();
    if (tab === 'supervise' && window.__renderSupervision) window.__renderSupervision();
    persistUI();
  }

  function updateTopMode() {
    var el = byId('topMode');
    if (!el) return;
    el.textContent = state.tab === 'chat' ? ('对话 · ' + CHAT_MODE_LABEL[chat.mode]) : TAB_LABEL[state.tab];
    var badge = byId('targetBadge');
    if (badge) badge.textContent = '目标 ' + state.settings.target;
  }

  /* ---- 设置抽屉 ---- */
  function openSettings() {
    fillSettingsForm();
    var bd = byId('backdrop');
    var sheet = byId('settingsSheet');
    if (bd) bd.classList.add('is-on');
    if (sheet) sheet.classList.add('is-on');
  }

  function closeSettings() {
    var bd = byId('backdrop');
    var sheet = byId('settingsSheet');
    if (bd) bd.classList.remove('is-on');
    if (sheet) sheet.classList.remove('is-on');
  }

  function openPanel(id) {
    var p = byId(id);
    if (p) p.classList.add('is-on');
  }
  function closePanel(id) {
    var p = byId(id);
    if (p) p.classList.remove('is-on');
  }

  /* ============================================ D API 请求与流式渲染 */

  function apiReady() {
    return !!(state.settings.key && state.settings.key.trim() && state.settings.model && state.settings.baseUrl);
  }

  function ensureApiReady() {
    if (!apiReady()) {
      toast('还没配置 API Key：右上角设置 → 填 Key → 测试连接 → 保存', 'warn', 4500);
      openSettings();
      return false;
    }
    return true;
  }

  function promptFor(mode) {
    var base = state.prompts[mode] || PROMPTS_DEFAULT[mode] || PROMPTS_DEFAULT.coach;
    return base + '\n\n[当前设定] 目标分 ' + state.settings.target + '（保底 6.5）；学生同时在备考六级。所有解释用中文。';
  }

  function abortError() {
    var e = new Error('已停止');
    e.aborted = true;
    return e;
  }

  /**
   * 唯一的 API 出口：兼容流式 / 非流式，60 秒无数据自动中断。
   * opts: {messages, onDelta(chunk, full), signal, temperature, model, maxTokens, stream}
   */
  async function chatCompletion(opts) {
    opts = opts || {};
    var cfg = state.settings;
    var useStream = !cfg.nonStream && opts.stream !== false;
    var req = Core.buildChatRequest({
      baseUrl: cfg.baseUrl,
      key: cfg.key,
      model: opts.model || cfg.model,
      messages: opts.messages || [],
      temperature: typeof opts.temperature === 'number' ? opts.temperature : cfg.temperature,
      stream: useStream,
      maxTokens: opts.maxTokens
    });

    var ctrl = new AbortController();
    var timedOut = false;
    var timer = null;
    function arm() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timedOut = true;
        try { ctrl.abort(); } catch (e) { /* 忽略 */ }
      }, API_TIMEOUT);
    }
    function onUserAbort() { try { ctrl.abort(); } catch (e) { /* 忽略 */ } }

    if (opts.signal) {
      if (opts.signal.aborted) throw abortError();
      try { opts.signal.addEventListener('abort', onUserAbort); } catch (e) { /* 忽略 */ }
    }
    arm();

    try {
      var res;
      try {
        res = await fetch(req.url, {
          method: 'POST',
          headers: req.headers,
          body: JSON.stringify(req.body),
          signal: ctrl.signal,
          cache: 'no-store'
        });
      } catch (err) {
        if (opts.signal && opts.signal.aborted && !timedOut) throw abortError();
        if (timedOut) throw Core.httpError(-1, '');
        throw Core.httpError(0, (err && err.message) ? err.message : '网络错误');
      }

      if (!res.ok) {
        var body = '';
        try { body = await res.text(); } catch (e2) { body = ''; }
        throw Core.httpError(res.status, body);
      }

      // 非流式
      if (!useStream) {
        var txt = '';
        try { txt = await res.text(); } catch (e3) { throw Core.httpError(0, '读取响应失败'); }
        var json = Core.safeJSONParse(txt, null);
        if (json) {
          var content = Core.extractChatContent(json);
          if (content) { if (opts.onDelta) opts.onDelta(content, content); return content; }
          if (json.error) throw Core.httpError(res.status, txt);
          throw Core.httpError(-2, '返回里没有 content');
        }
        var col = Core.collectSSE(txt);
        if (col.content) { if (opts.onDelta) opts.onDelta(col.content, col.content); return col.content; }
        throw Core.httpError(-2, txt);
      }

      // 老浏览器没有流式 body
      if (!res.body || typeof res.body.getReader !== 'function') {
        var txt2 = await res.text();
        var col2 = Core.collectSSE(txt2);
        if (col2.content) { if (opts.onDelta) opts.onDelta(col2.content, col2.content); return col2.content; }
        throw Core.httpError(-2, txt2);
      }

      var reader = res.body.getReader();
      var decoder = new TextDecoder('utf-8');
      var parser = Core.createSSEParser();
      var full = '';

      while (true) {
        var step = await reader.read();
        if (step.done) break;
        arm();
        var out = parser.feed(decoder.decode(step.value, { stream: true }));
        if (out.contents.length) {
          var piece = out.contents.join('');
          full += piece;
          if (opts.onDelta) opts.onDelta(piece, full);
        }
        if (out.done) break;
      }
      var tail = parser.flush();
      if (tail.contents.length) {
        full += tail.contents.join('');
        if (opts.onDelta) opts.onDelta(tail.contents.join(''), full);
      }
      if (!full.trim()) {
        throw Core.httpError(-2, (parser.errors || []).join('; '));
      }
      return full;
    } finally {
      if (timer) clearTimeout(timer);
      if (opts.signal) {
        try { opts.signal.removeEventListener('abort', onUserAbort); } catch (e) { /* 忽略 */ }
      }
    }
  }

  /**
   * 把一次请求渲染进容器：自带 loading / 流式 / 错误 / 重试。
   * 返回最终文本（失败返回 null）。
   */
  async function streamInto(container, messages, options) {
    options = options || {};
    if (!container) return null;
    if (!ensureApiReady()) return null;

    state.lastRequest = { container: container, messages: messages, options: options };

    container.innerHTML = '';
    var card = document.createElement('div');
    card.className = 'result-card';
    card.innerHTML =
      '<div class="loading-box"><span class="spinner"></span><span>' + esc(options.loadingText || 'AI 正在批改，通常 10–40 秒…') + '</span></div>' +
      '<div class="md" style="margin-top:10px"></div>';
    container.appendChild(card);

    var md = card.querySelector('.md');
    var loading = card.querySelector('.loading-box');
    var buf = '';
    var lastPaint = 0;

    function paint(force) {
      var now = Date.now();
      if (!force && now - lastPaint < 90) return;
      lastPaint = now;
      md.innerHTML = Core.renderMarkdown(buf);
    }

    try {
      var full = await chatCompletion({
        messages: messages,
        temperature: options.temperature,
        onDelta: function (chunk, all) { buf = all; paint(); }
      });
      buf = full || buf;
      if (loading.parentNode) loading.parentNode.removeChild(loading);
      paint(true);
      if (options.onDone) { try { options.onDone(buf); } catch (e) { /* 忽略 */ } }
      return buf;
    } catch (e) {
      if (loading.parentNode) loading.parentNode.removeChild(loading);
      if (e && e.aborted) {
        md.innerHTML = Core.renderMarkdown(buf + '\n\n*（已停止）*');
        toast('已停止生成', 'warn', 1800);
        return buf || null;
      }
      var info = (e && e.friendly) ? e.friendly : { title: '请求失败', message: (e && e.message) || '未知错误' };
      var box = document.createElement('div');
      box.className = 'error-box';
      box.innerHTML = '<div class="t">' + esc(info.title) + '</div><div>' + esc(info.message) + '</div>' +
        '<div style="margin-top:9px"><button class="btn btn-sm" data-act="retry-last">重试</button></div>';
      card.insertBefore(box, card.firstChild);
      paint(true);
      toast(info.title + '：' + info.message, 'err', 4600);
      if (options.onError) { try { options.onError(e); } catch (e2) { /* 忽略 */ } }
      return null;
    }
  }

  async function retryLast() {
    var lr = state.lastRequest;
    if (!lr) { toast('没有可重试的请求', 'warn'); return; }
    await streamInto(lr.container, lr.messages, lr.options);
  }

  /* ---------- 测试连接 ---------- */
  async function testConnection() {
    var form = readSettingsForm();
    var out = byId('testResult');
    if (!form.key) {
      if (out) out.innerHTML = '<div class="error-box"><div class="t">还差一步</div>请先填写 API Key。</div>';
      return;
    }
    var btn = byId('testApiBtn');
    if (btn) { btn.disabled = true; btn.textContent = '测试中…'; }
    if (out) out.innerHTML = '<div class="loading-box"><span class="spinner"></span><span>正在请求 ' + esc(Core.normalizeBaseUrl(form.baseUrl)) + ' …</span></div>';
    var ctrl = new AbortController();
    var timer = setTimeout(function () { try { ctrl.abort(); } catch (e) { } }, 25000);
    var t0 = Date.now();
    var req = Core.buildChatRequest({
      baseUrl: form.baseUrl, key: form.key, model: form.model,
      messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      temperature: 0, stream: false, maxTokens: 12
    });
    try {
      var res = await fetch(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(req.body), signal: ctrl.signal });
      var body = await res.text();
      if (!res.ok) throw Core.httpError(res.status, body);
      var json = Core.safeJSONParse(body, null);
      var content = json ? Core.extractChatContent(json) : '';
      var ms = Date.now() - t0;
      if (out) {
        out.innerHTML = '<div class="note ok"><b>连接成功</b>（' + (ms / 1000).toFixed(1) + ' 秒）<br>' +
          '模型：' + esc(form.model) + '<br>' +
          '返回：' + esc((content || '(空)').slice(0, 80)) + '<br>' +
          '<span class="tiny">记得点「保存」才会生效。</span></div>';
      }
    } catch (e) {
      var info = (e && e.friendly) ? e.friendly : { title: '连接失败', message: (e && e.message) || '网络错误' };
      if (e && e.name === 'AbortError') info = { title: '连接超时', message: '25 秒没有响应：检查网络，或把 Base URL 换成服务商给的完整地址。' };
      if (out) {
        out.innerHTML = '<div class="error-box"><div class="t">' + esc(info.title) + '</div>' + esc(info.message) +
          '<div class="tiny" style="margin-top:7px">请求地址：' + esc(req.url) + '</div></div>';
      }
    } finally {
      clearTimeout(timer);
      if (btn) { btn.disabled = false; btn.textContent = '测试连接'; }
    }
  }

  /* ---------- 设置表单 ---------- */
  function readSettingsForm() {
    var base = byId('setBaseUrl');
    var key = byId('setKey');
    var model = byId('setModel');
    var temp = byId('setTemp');
    var target = byId('setTarget');
    return {
      baseUrl: Core.normalizeBaseUrl(base ? base.value : ''),
      key: key ? key.value.trim() : '',
      model: model ? (model.value.trim() || 'deepseek-chat') : 'deepseek-chat',
      temperature: temp ? Core.clamp(parseFloat(temp.value), 0, 1.5) : 0.7,
      target: target ? String(target.value) : TARGET_DEFAULT,
      nonStream: !!(byId('setStream') && byId('setStream').classList.contains('is-on')),
      theme: state.settings.theme
    };
  }

  function fillSettingsForm() {
    var s = state.settings;
    var b = byId('setBaseUrl'), k = byId('setKey'), m = byId('setModel'),
      t = byId('setTemp'), tv = byId('tempVal'), tg = byId('setTarget');
    if (b) b.value = s.baseUrl;
    if (k) k.value = s.key;
    if (m) m.value = s.model;
    if (t) t.value = String(s.temperature);
    if (tv) tv.textContent = String(s.temperature);
    if (tg) tg.value = s.target;
    var st = byId('setStream');
    if (st) { st.classList.toggle('is-on', !!s.nonStream); st.setAttribute('aria-checked', s.nonStream ? 'true' : 'false'); }
    applyTheme(s.theme, false);
    updatePresetActive();
  }

  function saveSettings() {
    var form = readSettingsForm();
    if (!/^https?:\/\//i.test(form.baseUrl)) {
      toast('Base URL 不合法，应以 http:// 或 https:// 开头', 'err', 3600);
      return;
    }
    state.settings = form;
    saveJSON('settings', form);
    updateTopMode();
    updateDataStatus();
    renderMe();
    closeSettings();
    toast(form.key ? '设置已保存' : '已保存，但还没填 API Key，AI 功能仍不可用', form.key ? 'ok' : 'warn', 3000);
  }

  function applyPreset(name) {
    var p = PRESETS[name];
    if (!p) return;
    if (name === 'custom') {
      $$('#presetGrid .preset-btn').forEach(function (b) { b.classList.toggle('is-on', b.getAttribute('data-preset') === 'custom'); });
      toast('自定义模式：自己填 Base URL 和模型名', 'warn', 2600);
      return;
    }
    var b = byId('setBaseUrl'), m = byId('setModel');
    if (b) b.value = p.baseUrl;
    if (m) m.value = p.model;
    updatePresetActive();
    toast('已填入 ' + name + ' 预设，填好 Key 后点「保存」', 'ok', 2600);
  }

  function updatePresetActive() {
    var b = byId('setBaseUrl'), m = byId('setModel');
    if (!b || !m) return;
    var url = Core.normalizeBaseUrl(b.value);
    var model = m.value.trim();
    var matched = '';
    Object.keys(PRESETS).forEach(function (k) {
      if (k === 'custom') return;
      if (PRESETS[k].baseUrl === url && PRESETS[k].model === model) matched = k;
    });
    $$('#presetGrid .preset-btn').forEach(function (btn) {
      var name = btn.getAttribute('data-preset');
      btn.classList.toggle('is-on', name === matched || (name === 'custom' && !matched));
    });
  }

  function toggleKeyVisible() {
    var k = byId('setKey');
    var b = byId('toggleKeyBtn');
    if (!k || !b) return;
    var toPass = k.type === 'password';
    k.type = toPass ? 'text' : 'password';
    b.textContent = toPass ? '隐藏' : '显示';
  }

  /* ---------- 提示词 ---------- */
  function openPrompts() {
    closeSettings();
    var sel = byId('promptMode');
    if (sel) sel.value = state.tab === 'chat' ? chat.mode : 'coach';
    loadPromptEditor();
    openPanel('promptsPanel');
  }

  function loadPromptEditor() {
    var sel = byId('promptMode');
    var ta = byId('promptText');
    if (!sel || !ta) return;
    var mode = sel.value;
    ta.value = state.prompts[mode] || PROMPTS_DEFAULT[mode] || '';
  }

  function savePrompt() {
    var sel = byId('promptMode');
    var ta = byId('promptText');
    if (!sel || !ta) return;
    var mode = sel.value;
    var text = ta.value.trim();
    if (text.length < 40) { toast('提示词太短了（至少 40 字），先恢复默认再改', 'warn', 3200); return; }
    state.prompts[mode] = text;
    saveJSON('prompts', state.prompts);
    toast('已保存「' + (CHAT_MODE_LABEL[mode] || mode) + '」的提示词', 'ok', 2200);
  }

  function resetPrompt() {
    var sel = byId('promptMode');
    if (!sel) return;
    var mode = sel.value;
    state.prompts[mode] = PROMPTS_DEFAULT[mode];
    saveJSON('prompts', state.prompts);
    var ta = byId('promptText');
    if (ta) ta.value = PROMPTS_DEFAULT[mode];
    toast('已恢复默认提示词', 'ok', 2000);
  }

  function resetAllPrompts() {
    Object.keys(PROMPTS_DEFAULT).forEach(function (k) { state.prompts[k] = PROMPTS_DEFAULT[k]; });
    saveJSON('prompts', state.prompts);
    loadPromptEditor();
    toast('所有模式已恢复默认', 'ok', 2200);
  }

  /* =============================================== E 语音朗读 / 识别 */

  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  var speechRecSupported = !!SpeechRec;

  function getEnglishVoice() {
    if (!('speechSynthesis' in window)) return null;
    var vs = [];
    try { vs = window.speechSynthesis.getVoices() || []; } catch (e) { vs = []; }
    if (!vs.length) return null;
    var gb = vs.filter(function (v) { return /^en[-_]GB/i.test(v.lang); });
    if (gb.length) return gb[0];
    var en = vs.filter(function (v) { return /^en/i.test(v.lang); });
    return en.length ? en[0] : null;
  }

  function speakText(text, lang) {
    if (!('speechSynthesis' in window)) { toast('这个浏览器不支持朗读（Safari/Chrome 才支持）', 'warn', 3000); return false; }
    var clean = Core.stripMarkdown(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    if (clean.length > 3500) clean = clean.slice(0, 3500);
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(clean);
      u.lang = lang || 'en-GB';
      u.rate = 0.95;
      u.pitch = 1;
      var v = getEnglishVoice();
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) {
      toast('朗读失败：' + e.message, 'err', 3200);
      return false;
    }
  }

  /**
   * 语音识别包装。handlers: {onFinal(text), onInterim(text), onError(code), onEnd(), shouldRestart()}
   */
  function createRecognizer(handlers) {
    if (!SpeechRec) return null;
    var rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = function (e) {
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var r = e.results[i];
        var t = r[0] ? r[0].transcript : '';
        if (r.isFinal) {
          if (t && t.trim() && handlers.onFinal) handlers.onFinal(t.trim());
        } else {
          interim += t;
        }
      }
      if (handlers.onInterim) handlers.onInterim(interim);
    };
    rec.onerror = function (e) {
      if (handlers.onError) handlers.onError(e.error || 'unknown');
    };
    rec.onend = function () {
      var again = false;
      try { again = !!(handlers.shouldRestart && handlers.shouldRestart()); } catch (e2) { again = false; }
      if (again) {
        try { rec.start(); return; } catch (e3) { /* 有些浏览器需要等一拍 */ }
      }
      if (handlers.onEnd) handlers.onEnd();
    };
    return rec;
  }

  function speechErrorText(code) {
    var map = {
      'not-allowed': '麦克风权限被拒绝：到浏览器设置里允许本页使用麦克风，然后刷新',
      'service-not-allowed': '浏览器禁用了语音识别服务，先用键盘输入吧',
      'no-speech': '没听到声音，靠近一点再试',
      'audio-capture': '找不到麦克风设备',
      'network': '语音识别需要联网（浏览器自带服务），检查网络',
      'aborted': '已停止录音'
    };
    return map[code] || ('语音识别出错：' + code);
  }

  /* ================================================ F 数据加载 */

  function loadBankScript() {
    return new Promise(function (resolve) {
      if (window.BANK && typeof window.BANK === 'object') { resolve(window.BANK); return; }
      var settled = false;
      function finish(v) { if (settled) return; settled = true; resolve(v || null); }
      var s = document.createElement('script');
      s.src = 'data/bank.js';
      s.async = true;
      s.onload = function () { try { window.__injectCustomVocab && window.__injectCustomVocab(window.BANK); } catch (e) {} finish(window.BANK || null); };
      s.onerror = function () { finish(null); };
      document.head.appendChild(s);
      setTimeout(function () { finish(window.BANK || null); }, 5000);
    });
  }

  function applyBank(raw) {
    if (raw && typeof raw === 'object') {
      state.bank = Core.normalizeBank(raw);
      var st = state.bank.stats;
      state.bankSource = (st.speaking || st.writing || st.vocab) ? 'file' : 'empty';
    } else {
      state.bank = Core.normalizeBank(FALLBACK_BANK);
      state.bankSource = 'fallback';
    }
  }

  function bankNoticeText() {
    if (state.bankSource === 'fallback') {
      return '数据未就绪：没找到 data/bank.js，当前使用内置示例题库（可以正常试用；题库文件到位后刷新页面会自动切换）。';
    }
    if (state.bankSource === 'empty') {
      return '数据未就绪：data/bank.js 加载了但内容是空的，题库暂时没有内容。';
    }
    return '';
  }

  function renderBankNotices() {
    var msg = bankNoticeText();
    var targets = [
      { host: document.querySelector('[data-screen="speaking"]'), id: 'bankNoticeSpeak' },
      { host: document.querySelector('[data-screen="writing"]'), id: 'bankNoticeWrite' },
      { host: document.querySelector('#vocabPanel .panel-body'), id: 'bankNoticeVocab' }
    ];
    targets.forEach(function (t) {
      if (!t.host) return;
      var old = byId(t.id);
      if (!msg) { if (old) old.parentNode.removeChild(old); return; }
      if (old) { old.textContent = msg; return; }
      var d = document.createElement('div');
      d.id = t.id;
      d.className = 'note warn';
      d.style.marginBottom = '10px';
      d.textContent = msg;
      t.host.insertBefore(d, t.host.firstChild);
    });
  }

  function loadAudioIndex() {
    var arr = Array.isArray(window.AUDIO_INDEX) ? window.AUDIO_INDEX : [];
    state.audio = arr.filter(function (x) { return x && typeof x.path === 'string' && x.path; });
    var badge = byId('audioCountBadge');
    if (badge) badge.textContent = state.audio.length ? (state.audio.length + ' 条') : '无音频';
    populateAudioSelects();
    if (!state.audio.length) {
      var note = byId('audioNote');
      if (note) {
        note.style.display = '';
        note.textContent = 'data/audio.js 没有加载到音频（或索引为空）。确认文件在 data/audio.js，并尽量用本地服务器打开页面。';
      }
    }
  }

  function populateAudioSelects() {
    var bookSel = byId('audioBook');
    var testSel = byId('audioTest');
    var secSel = byId('audioSection');
    if (!bookSel || !testSel || !secSel) return;

    var books = [];
    state.audio.forEach(function (a) {
      if (!books.some(function (b) { return b.book === a.book; })) books.push({ book: a.book, bookNo: a.bookNo || 0 });
    });
    books.sort(function (a, b) { return (a.bookNo || 0) - (b.bookNo || 0); });

    bookSel.innerHTML = books.length
      ? books.map(function (b) { return '<option value="' + esc(b.book) + '">' + esc(b.book) + '</option>'; }).join('')
      : '<option value="">（没有音频）</option>';

    // 默认选剑17；没有就选最后一本（最新）
    var defaultBook = books.filter(function (b) { return b.book === '剑17'; })[0];
    if (!defaultBook && books.length) defaultBook = books[books.length - 1];
    if (defaultBook) bookSel.value = defaultBook.book;

    refreshTestSelect();
    var tOpts = Array.prototype.map.call(testSel.options, function (o) { return o.value; });
    var defaultTest = tOpts.indexOf('Test1') >= 0 ? 'Test1' : (tOpts[0] || '');
    testSel.value = defaultTest;
    refreshSectionSelect();
    secSel.value = 'S1';
    state.listen.book = bookSel.value;
    state.listen.test = testSel.value;
    state.listen.section = secSel.value;
    loadAudioSelection();
  }

  function refreshTestSelect() {
    var bookSel = byId('audioBook');
    var testSel = byId('audioTest');
    if (!bookSel || !testSel) return;
    var book = bookSel.value;
    var tests = [];
    state.audio.forEach(function (a) {
      if (a.book === book && tests.indexOf(a.test) < 0) tests.push(a.test);
    });
    tests.sort(function (a, b) {
      return parseInt(String(a).replace(/\D/g, ''), 10) - parseInt(String(b).replace(/\D/g, ''), 10);
    });
    testSel.innerHTML = tests.length
      ? tests.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('')
      : '<option value="">—</option>';
  }

  function refreshSectionSelect() {
    var bookSel = byId('audioBook');
    var testSel = byId('audioTest');
    var secSel = byId('audioSection');
    if (!bookSel || !testSel || !secSel) return;
    var list = state.audio.filter(function (a) { return a.book === bookSel.value && a.test === testSel.value; });
    list.sort(function (a, b) { return (a.sectionNo || 0) - (b.sectionNo || 0); });
    secSel.innerHTML = list.length
      ? list.map(function (a) {
        return '<option value="' + esc(a.section) + '">' + esc(a.section) + (a.size ? '（' + Core.formatBytes(a.size) + '）' : '') + '</option>';
      }).join('')
      : '<option value="">—</option>';
  }

  function currentAudioEntry() {
    var book = byId('audioBook') ? byId('audioBook').value : '';
    var test = byId('audioTest') ? byId('audioTest').value : '';
    var sec = byId('audioSection') ? byId('audioSection').value : '';
    for (var i = 0; i < state.audio.length; i++) {
      var a = state.audio[i];
      if (a.book === book && a.test === test && a.section === sec) return a;
    }
    return null;
  }

  function loadAudioSelection() {
    state.listen.book = byId('audioBook') ? byId('audioBook').value : '';
    state.listen.test = byId('audioTest') ? byId('audioTest').value : '';
    state.listen.section = byId('audioSection') ? byId('audioSection').value : '';
    var entry = currentAudioEntry();
    var player = byId('player');
    var title = byId('audioTitle');
    var pathEl = byId('audioPath');
    var note = byId('audioNote');
    if (!entry) {
      if (title) title.textContent = '没有匹配的音频';
      if (pathEl) pathEl.textContent = '—';
      if (player) { try { player.pause(); } catch (e) { } player.removeAttribute('src'); }
      return;
    }
    if (title) title.textContent = entry.label || (entry.book + ' ' + entry.test + ' ' + entry.section);
    if (pathEl) pathEl.textContent = entry.path + (entry.size ? ' · ' + Core.formatBytes(entry.size) : '');
    if (note) note.style.display = 'none';
    if (player) {
      try { player.pause(); } catch (e) { }
      player.src = Core.encodeAudioPath(entry.path);
      player.playbackRate = state.listen.rate;
      player.loop = state.listen.loop;
      try { player.load(); } catch (e) { }
      state.listen.playing = false;
      updatePlayIcon();
      setAudioTime(0, 0);
    }
  }

  /* ---------- 数据状态 ---------- */
  function updateDataStatus() {
    var body = byId('dataStatusBody');
    if (!body) return;
    var st = state.bank.stats || {};
    var lines = [];
    if (state.bankSource === 'file') {
      lines.push('✅ 题库 data/bank.js：口语 ' + st.speaking + ' 个话题 · 写作 ' + st.writing + ' 题 · 词汇 ' + st.vocab + ' 词');
    } else if (state.bankSource === 'fallback') {
      lines.push('⚠️ 题库未就绪：没找到 data/bank.js，正在用内置示例（口语 ' + st.speaking + ' · 写作 ' + st.writing + ' · 词汇 ' + st.vocab + '）');
    } else if (state.bankSource === 'empty') {
      lines.push('⚠️ 题库为空：data/bank.js 里没有可用的 speaking / writing / vocab');
    } else {
      lines.push('⏳ 题库读取中…');
    }
    lines.push((state.audio.length ? '✅' : '⚠️') + ' 听力索引 data/audio.js：' + state.audio.length + ' 条');
    lines.push((apiReady() ? '✅' : '⚠️') + ' API：' + (apiReady()
      ? (state.settings.model + ' @ ' + Core.normalizeBaseUrl(state.settings.baseUrl))
      : '未配置（右上角设置里填 Key）'));
    body.innerHTML = lines.map(function (l) { return '<div style="margin:3px 0">' + esc(l) + '</div>'; }).join('');
    var apiDesc = byId('meApiDesc');
    if (apiDesc) {
      apiDesc.textContent = apiReady()
        ? (state.settings.model + ' · 已配置')
        : '未配置 Key（点这里去设置）';
    }
  }

  function updateTargetBadge() {
    var b = byId('targetBadge');
    if (b) b.textContent = '目标 ' + state.settings.target;
    var mg = byId('meGoal');
    if (mg) mg.innerHTML = '目标 ' + esc(state.settings.target) + ' <small>（6.5 保底）</small>';
  }

  /* ==================================================== G 对话 */

  function setChatBusy(busy) {
    var btn = byId('chatSend');
    if (btn) {
      btn.textContent = busy ? '停止' : '发送';
      btn.setAttribute('data-act', busy ? 'chat-stop' : 'chat-send');
      btn.classList.toggle('is-stop', busy);
    }
  }

  function updateChatStatus() {
    var el = byId('chatStatus');
    if (!el) return;
    var rounds = chat.messages.filter(function (m) { return m.role === 'user'; }).length;
    var txt = '上下文保留最近 ' + MAX_TURNS + ' 轮 · 已用 ' + Math.min(rounds, MAX_TURNS) + ' 轮 · ' +
      (apiReady() ? 'API 就绪' : '未配置 Key');
    el.innerHTML = '<span>' + esc(txt) + '</span>' +
      (chat.messages.length ? '<span style="flex:1"></span><button class="mini-btn" data-act="chat-clear">清空对话</button>' : '');
  }

  function chatNode(m) {
    var wrap = document.createElement('div');
    wrap.className = 'msg ' + (m.role === 'user' ? 'msg-user' : 'msg-ai');
    wrap.setAttribute('data-mid', m.id);

    var bubble = document.createElement('div');
    bubble.className = 'bubble' + (m.streaming ? ' is-streaming' : '') + (m.error ? ' is-error' : '');
    if (m.role === 'user') {
      bubble.textContent = m.content;
    } else {
      bubble.innerHTML = '<div class="md">' + Core.renderMarkdown(m.content || '') + '</div>';
    }
    wrap.appendChild(bubble);

    if (m.role === 'assistant') {
      var actions = document.createElement('div');
      actions.className = 'msg-actions';
      actions.innerHTML =
        '<button class="mini-btn" data-act="copy-msg" data-id="' + esc(m.id) + '">复制</button>' +
        '<button class="mini-btn" data-act="speak-msg" data-id="' + esc(m.id) + '">🔊 朗读</button>' +
        (m.error ? '<button class="mini-btn" data-act="retry-msg" data-id="' + esc(m.id) + '">重试</button>' : '');
      wrap.appendChild(actions);
      var meta = document.createElement('div');
      meta.className = 'msg-meta';
      meta.textContent = m.ts ? Core.formatDate(m.ts) : '';
      wrap.appendChild(meta);
    }
    return wrap;
  }

  function renderChat() {
    var list = byId('chatList');
    if (!list) return;
    list.innerHTML = '';
    chat.messages.forEach(function (m) { list.appendChild(chatNode(m)); });
    var empty = byId('chatEmpty');
    if (empty) empty.classList.toggle('hidden', chat.messages.length > 0);
    updateChatStatus();
    scrollChatToBottom();
  }

  function updateChatNode(m) {
    var node = document.querySelector('[data-mid="' + m.id + '"]');
    if (!node) return;
    var bubble = node.querySelector('.bubble');
    if (!bubble) return;
    var md = bubble.querySelector('.md');
    if (md) md.innerHTML = Core.renderMarkdown(m.content || '');
    bubble.classList.toggle('is-streaming', !!m.streaming);
  }

  function scrollChatToBottom() {
    var main = byId('main');
    if (!main) return;
    if (state.tab !== 'chat') return;
    main.scrollTop = main.scrollHeight;
  }

  function setChatMode(mode) {
    if (!CHAT_MODE_LABEL[mode]) return;
    chat.mode = mode;
    $$('#chatModes .pill').forEach(function (p) {
      p.classList.toggle('is-on', p.getAttribute('data-mode') === mode);
    });
    updateTopMode();
    persistUI();
    toast('已切换到「' + CHAT_MODE_LABEL[mode] + '」模式', 'ok', 1500);
  }

  async function sendChat(textArg) {
    if (chat.streaming) return;
    var input = byId('chatInput');
    var text = (typeof textArg === 'string' ? textArg : (input ? input.value : '')).trim();
    if (!text) { if (input) input.focus(); return; }
    if (!ensureApiReady()) return;

    var um = { id: Core.uid('m'), role: 'user', content: text, ts: Date.now() };
    var am = { id: Core.uid('m'), role: 'assistant', content: '', ts: Date.now(), streaming: true };
    chat.messages.push(um);
    chat.messages.push(am);

    if (input) { input.value = ''; autoGrow(input); }
    chat.streaming = true;
    setChatBusy(true);
    renderChat();

    var history = chat.messages.filter(function (m) {
      return m.id !== am.id && !m.error && typeof m.content === 'string' && m.content.trim();
    });
    var sysPrompt = promptFor(chat.mode);
    try { if (window.__ragContext) { var _rag = window.__ragContext(text); if (_rag) sysPrompt += '\n\n' + _rag; } } catch (e) {}
    var msgs = Core.buildChatMessages(history, sysPrompt, MAX_TURNS);
    var ctrl = new AbortController();
    chat.controller = ctrl;
    var lastPaint = 0;

    try {
      var full = await chatCompletion({
        messages: msgs,
        signal: ctrl.signal,
        onDelta: function (chunk, all) {
          am.content = all;
          var now = Date.now();
          if (now - lastPaint > 80) {
            lastPaint = now;
            updateChatNode(am);
            scrollChatToBottom();
          }
        }
      });
      am.content = String(full || am.content || '').trim();
      if (!am.content) throw Core.httpError(-2, '模型返回了空内容');
    } catch (e) {
      if (e && e.aborted) {
        if (am.content.trim()) am.content += '\n\n*（已停止）*';
        else am.content = '*（已停止）*';
      } else {
        var info = (e && e.friendly) ? e.friendly : { title: '请求失败', message: (e && e.message) || '未知错误' };
        am.error = true;
        am.content = '**' + info.title + '**\n\n' + info.message +
          '\n\n> 可以点下面的「重试」，或回设置点「测试连接」确认 Key 和地址。';
        toast(info.title + '：' + info.message, 'err', 4800);
      }
    } finally {
      chat.streaming = false;
      chat.controller = null;
      am.streaming = false;
      setChatBusy(false);
      renderChat();
      persistChat();
      renderMe();
    }
  }

  function stopChat() {
    if (chat.controller) {
      try { chat.controller.abort(); } catch (e) { /* 忽略 */ }
      toast('已停止生成', 'warn', 1600);
    }
  }

  function retryMessage(id) {
    var idx = -1;
    for (var i = 0; i < chat.messages.length; i++) if (chat.messages[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    var u = -1;
    for (var j = idx - 1; j >= 0; j--) if (chat.messages[j].role === 'user') { u = j; break; }
    if (u < 0) return;
    var text = chat.messages[u].content;
    chat.messages = chat.messages.slice(0, u);
    renderChat();
    sendChat(text);
  }

  function clearChat() {
    if (!chat.messages.length) return;
    chat.messages = [];
    persistChat();
    renderChat();
    renderMe();
    toast('对话已清空（记录里的内容不受影响）', 'ok', 2000);
  }

  function findMessage(id) {
    for (var i = 0; i < chat.messages.length; i++) if (chat.messages[i].id === id) return chat.messages[i];
    return null;
  }

  /* ---- 对话语音输入 ---- */
  var chatRec = { active: false, rec: null, base: '' };

  function toggleChatMic() {
    if (!speechRecSupported) {
      toast('这个浏览器不支持语音输入，用键盘输入效果一样', 'warn', 3200);
      return;
    }
    var btn = byId('chatMicBtn');
    if (chatRec.active) {
      chatRec.active = false;
      if (chatRec.rec) { try { chatRec.rec.stop(); } catch (e) { /* 忽略 */ } }
      if (btn) btn.classList.remove('is-rec');
      toast('已停止录音', 'ok', 1400);
      return;
    }
    var input = byId('chatInput');
    chatRec.base = input ? input.value : '';
    chatRec.active = true;
    chatRec.rec = createRecognizer({
      onFinal: function (t) {
        if (!input) return;
        input.value = (input.value ? input.value.replace(/\s+$/, '') + ' ' : '') + t;
        chatRec.base = input.value;
        autoGrow(input);
      },
      onInterim: function (t) {
        if (!input) return;
        input.value = (chatRec.base + (chatRec.base ? ' ' : '') + t).trim();
        autoGrow(input);
      },
      onError: function (code) {
        toast(speechErrorText(code), 'err', 4000);
        chatRec.active = false;
        if (btn) btn.classList.remove('is-rec');
      },
      shouldRestart: function () { return chatRec.active; },
      onEnd: function () {
        if (!chatRec.active && btn) btn.classList.remove('is-rec');
      }
    });
    if (!chatRec.rec) { chatRec.active = false; toast('语音输入不可用', 'warn'); return; }
    try {
      chatRec.rec.start();
      if (btn) btn.classList.add('is-rec');
      toast('开始说话（英文），说完再点一次停止', 'ok', 2400);
    } catch (e) {
      chatRec.active = false;
      toast('启动麦克风失败：' + e.message, 'err', 3200);
    }
  }

  function autoGrow(ta) {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(132, Math.max(46, ta.scrollHeight)) + 'px';
  }

  /* ==================================================== H 口语 */

  function emptyHTML(title, desc, emoji) {
    return '<div class="empty"><span class="emoji">' + (emoji || '📭') + '</span>' +
      '<div class="t">' + esc(title) + '</div>' +
      (desc ? '<div class="d">' + esc(desc) + '</div>' : '') + '</div>';
  }

  function speakingList(part) {
    return (state.bank.speaking && state.bank.speaking[part]) || [];
  }

  function currentSpeakingTopic() {
    var list = speakingList(state.speak.part);
    return list[state.speak.topicIdx] || null;
  }

  function renderSpeakingTopics() {
    var sel = byId('speakTopic');
    if (!sel) return;
    var list = speakingList(state.speak.part);
    if (!list.length) {
      sel.innerHTML = '<option value="">（Part ' + state.speak.part + ' 暂无话题）</option>';
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    // Part 2 的 topic 是分类（People / Places…），用 optgroup 分组，选项显示 cue card 题面
    var html = '';
    var currentCat = null;
    var inGroup = false;
    list.forEach(function (t, i) {
      var cat = t.category || '';
      if (cat !== currentCat) {
        if (inGroup) html += '</optgroup>';
        if (cat) { html += '<optgroup label="' + esc(cat) + '">'; inGroup = true; }
        else { inGroup = false; }
        currentCat = cat;
      }
      var label = t.topic || ('话题 ' + (i + 1));
      if (state.speak.part === 2 && label.length > 46) label = label.slice(0, 46) + '…';
      html += '<option value="' + i + '">' + esc(label) + '</option>';
    });
    if (inGroup) html += '</optgroup>';
    sel.innerHTML = html;
    if (state.speak.topicIdx >= list.length) state.speak.topicIdx = 0;
    sel.value = String(state.speak.topicIdx);
  }

  function renderSpeakingQuestion() {
    var box = byId('speakQuestion');
    if (!box) return;
    var part = state.speak.part;
    var item = currentSpeakingTopic();
    if (!item) {
      box.innerHTML = emptyHTML('还没有 Part ' + part + ' 的话题',
        '题库没就绪，或这一 Part 是空的。data/bank.js 到位后刷新页面即可。', '🎤');
      return;
    }
    if (part === 2) {
      var cue = item.cueCard;
      var prompt = cue && cue.prompt ? cue.prompt : ((item.questions && item.questions[0]) || item.topic);
      var points = (cue && cue.points) ? cue.points : [];
      box.innerHTML = '<div class="q-topic">Part 2 · ' + esc(item.topic) + '</div>' +
        '<div class="q-text">' + esc(prompt) + '</div>' +
        (points.length ? '<ul class="q-points">' + points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' : '') +
        '<div class="tiny muted" style="margin-top:9px">准备 1 分钟，作答 1–2 分钟。结构：是什么 → 具体细节 → 感受/影响。</div>';
      return;
    }
    var qs = (item.questions && item.questions.length) ? item.questions : [];
    box.innerHTML = '<div class="q-topic">Part ' + part + ' · ' + esc(item.topic) + '</div>' +
      (qs.length
        ? '<ul class="q-points" style="margin-top:6px">' + qs.map(function (q) { return '<li style="margin:6px 0">' + esc(q) + '</li>'; }).join('') + '</ul>'
        : '<div class="q-text">（这个话题还没有具体问题）</div>');
  }

  function setSpeakPart(part) {
    part = parseInt(part, 10);
    if (part !== 1 && part !== 2 && part !== 3) return;
    state.speak.part = part;
    state.speak.topicIdx = 0;
    $$('#speakParts button').forEach(function (b) {
      b.classList.toggle('is-on', String(b.getAttribute('data-part')) === String(part));
    });
    var card = byId('speakTimerCard');
    if (card) card.classList.toggle('hidden', part !== 2);
    if (part === 2) speakResetTimer(); else speakClearTimer();
    renderSpeakingTopics();
    renderSpeakingQuestion();
  }

  /* ---------- Part 2 计时器 ---------- */
  function speakClearTimer() {
    var t = state.speak.timer;
    if (t.iv) { clearInterval(t.iv); t.iv = null; }
  }

  function speakResetTimer() {
    speakClearTimer();
    state.speak.timer.phase = 'idle';
    state.speak.timer.left = 60;
    state.speak.timer.total = 60;
    renderSpeakTimer();
  }

  function speakStartPhase(phase) {
    var t = state.speak.timer;
    speakClearTimer();
    t.phase = phase;
    t.total = phase === 'prep' ? 60 : 120;
    t.left = t.total;
    renderSpeakTimer();
    t.iv = setInterval(function () {
      t.left -= 1;
      if (t.left <= 0) {
        if (t.phase === 'prep') {
          toast('准备时间到，开始作答（2 分钟）', 'ok', 2600);
          speakStartPhase('answer');
        } else {
          speakClearTimer();
          t.phase = 'done';
          t.left = 0;
          renderSpeakTimer();
          toast('作答时间到。可以提交，也可以补完再说。', 'warn', 3200);
        }
      } else {
        renderSpeakTimer();
      }
    }, 1000);
  }

  function speakSkipPhase() {
    var t = state.speak.timer;
    if (t.phase === 'prep') { toast('跳过准备，直接开始 2 分钟作答', 'ok', 2000); speakStartPhase('answer'); return; }
    speakClearTimer();
    t.phase = 'done';
    t.left = 0;
    renderSpeakTimer();
    toast('计时结束，可以提交了', 'ok', 1800);
  }

  function renderSpeakTimer() {
    var t = state.speak.timer;
    var num = byId('speakTimerNum');
    var bar = byId('speakTimerBar');
    var phase = byId('speakTimerPhase');
    var startBtn = byId('speakTimerStart');
    var skipBtn = byId('speakTimerSkip');
    if (!num) return;
    var show = t.phase === 'idle' ? 60 : t.left;
    num.textContent = Core.formatClock(show);
    num.className = 'timer-num' + (t.left <= 10 && t.phase !== 'idle' ? ' danger' : (t.left <= 30 && t.phase !== 'idle' ? ' warn' : ''));
    if (bar) {
      var pct = t.phase === 'idle' ? 100 : Math.max(0, Math.min(100, (t.left / (t.total || 1)) * 100));
      bar.style.width = pct + '%';
    }
    if (phase) {
      phase.textContent = t.phase === 'prep' ? '准备中：想结构，写关键词，不要写完整句'
        : t.phase === 'answer' ? '作答中：一直说，卡住就换「另一个原因 / 举个例子」'
          : t.phase === 'done' ? '时间到，提交下面这段回答'
            : '准备时间：点「开始准备」进入 1 分钟倒计时';
    }
    if (startBtn) {
      startBtn.textContent = t.phase === 'idle' ? '开始准备' : t.phase === 'prep' ? '开始作答' : '重新开始';
    }
    if (skipBtn) skipBtn.textContent = t.phase === 'prep' ? '跳过准备' : '结束计时';
  }

  /* ---------- 口语录音 ---------- */
  var speakRec = { active: false, rec: null };

  function speakSetBadge(text, cls) {
    var b = byId('speakRecBadge');
    if (!b) return;
    b.textContent = text;
    b.className = 'badge' + (cls ? ' ' + cls : '');
  }

  function stopSpeakRec() {
    speakRec.active = false;
    if (speakRec.rec) { try { speakRec.rec.stop(); } catch (e) { /* 忽略 */ } }
    var btn = byId('speakMicBtn');
    if (btn) { btn.classList.remove('is-rec'); btn.textContent = '🎤 开始说话'; }
    speakSetBadge('已停止', '');
    var hint = byId('speakTextHint');
    if (hint) hint.textContent = '转写结果可以自己改；改完点「提交评分」。';
  }

  function toggleSpeakRec() {
    if (speakRec.active) { stopSpeakRec(); return; }
    var ta = byId('speakText');
    if (!speechRecSupported) {
      toast('这个浏览器不支持语音识别（iOS Safari 14.5+ / Chrome 支持）。直接用键盘输入吧，AI 一样能评分。', 'warn', 5200);
      if (ta) ta.focus();
      return;
    }
    speakRec.active = true;
    var btn = byId('speakMicBtn');
    if (btn) { btn.classList.add('is-rec'); btn.textContent = '■ 停止录音'; }
    speakSetBadge('录音中', 'badge-danger');
    var hint = byId('speakTextHint');
    speakRec.rec = createRecognizer({
      onFinal: function (t) {
        if (!ta) return;
        ta.value = (ta.value ? ta.value.replace(/\s+$/, '') + ' ' : '') + t;
        if (hint) hint.textContent = '已转写 ' + Core.countWords(ta.value) + ' 词（可以手动修改）';
      },
      onInterim: function (t) {
        if (hint) hint.textContent = t ? ('识别中：' + t) : '正在听…';
      },
      onError: function (code) {
        toast(speechErrorText(code), 'err', 4200);
        stopSpeakRec();
      },
      shouldRestart: function () { return speakRec.active; },
      onEnd: function () {
        if (!speakRec.active) return;
        // Chrome 静音一段时间会自动结束，这里尝试续上
        if (speakRec.rec) { try { speakRec.rec.start(); return; } catch (e) { /* 忽略 */ } }
        stopSpeakRec();
      }
    });
    if (!speakRec.rec) { speakRec.active = false; toast('语音识别不可用', 'warn'); return; }
    try {
      speakRec.rec.start();
      toast('开始说话（英文），说完点「停止录音」', 'ok', 2400);
    } catch (e) {
      speakRec.active = false;
      if (btn) { btn.classList.remove('is-rec'); btn.textContent = '🎤 开始说话'; }
      toast('启动麦克风失败：' + e.message, 'err', 3600);
    }
  }

  async function submitSpeaking() {
    if (state.speak.loading) return;
    if (speakRec.active) stopSpeakRec();
    var ta = byId('speakText');
    var text = ta ? ta.value.trim() : '';
    if (text.length < 20) {
      toast('先多说几句（至少十几个词），AI 才能按四项评分', 'warn', 3400);
      if (ta) ta.focus();
      return;
    }
    if (!ensureApiReady()) return;
    var item = currentSpeakingTopic();
    if (!item) { toast('还没有话题，题库未就绪', 'warn'); return; }

    var part = state.speak.part;
    var qs = [];
    if (part === 2) {
      var cue = item.cueCard;
      qs.push(cue && cue.prompt ? cue.prompt : (item.questions && item.questions[0] || item.topic));
      if (cue && cue.points && cue.points.length) qs.push('要点：' + cue.points.join(' / '));
    } else {
      qs = (item.questions || []).slice();
    }
    if (!qs.length) qs.push(item.topic);

    var userMsg = '【Part ' + part + '】\n【话题】' + item.topic + '\n【题目】\n' + qs.join('\n') +
      '\n\n【学生的原话（语音转写，可能有错字和断句）】\n' + text +
      '\n\n请按 system 要求输出：四项评分 + 必须改的 3 件事 + 逐句表 + 6.5 分稳妥版 + 7.5 分示范（都附中文翻译）。';

    var msgs = [
      { role: 'system', content: window.__withRag ? window.__withRag(promptFor('speaking'), userMsg) : promptFor('speaking') },
      { role: 'user', content: userMsg }
    ];

    state.speak.loading = true;
    var btn = byId('speakSubmit');
    if (btn) { btn.disabled = true; btn.textContent = '批改中…'; }
    var errBox = byId('speakError');
    if (errBox) errBox.innerHTML = '';

    await streamInto(byId('speakResult'), msgs, {
      loadingText: '正在按四项标准评分，约 20–50 秒…',
      onDone: function (feedback) {
        addRecord({
          type: 'speaking',
          title: 'Part ' + part + ' · ' + item.topic,
          question: qs.join('\n'),
          answer: text,
          feedback: feedback,
          meta: { part: part, topic: item.topic, words: Core.countWords(text), score: Core.extractScore(feedback) }
        });
        toast('已保存到「我的记录」', 'ok', 2600);
      }
    });

    state.speak.loading = false;
    if (btn) { btn.disabled = false; btn.textContent = '提交评分（四项 + 6.5/7.5 版本）'; }
  }

  /* ==================================================== I 写作 */

  var WRITE_TASK2_SECONDS = 40 * 60;

  function writingList(task) {
    return (state.bank.writing && state.bank.writing[task]) || [];
  }

  function currentWritingItem() {
    var list = writingList(state.write.task);
    return list[state.write.idx] || null;
  }

  function renderWritingTopics() {
    var sel = byId('writeTopic');
    if (!sel) return;
    var list = writingList(state.write.task);
    if (!list.length) {
      sel.innerHTML = '<option value="">（Task ' + state.write.task + ' 暂无题目）</option>';
      sel.disabled = true;
      return;
    }
    sel.disabled = state.write.custom;
    sel.innerHTML = list.map(function (t, i) {
      var label = t.title || ('题目 ' + (i + 1));
      return '<option value="' + i + '">' + esc(label) + '</option>';
    }).join('');
    if (state.write.idx >= list.length) state.write.idx = 0;
    sel.value = String(state.write.idx);
  }

  function renderWritingQuestion() {
    var box = byId('writeQuestion');
    if (!box) return;
    if (state.write.custom) {
      var customVal = byId('writeCustom') ? byId('writeCustom').value.trim() : '';
      box.innerHTML = customVal
        ? '<div class="q-topic">自定义题目</div><div class="q-text" style="font-size:15px;font-weight:500;line-height:1.6">' + esc(customVal) + '</div>'
        : emptyHTML('自定义题目', '在上面输入题目原文，或描述 Task 1 的图表，再开始写。', '✎');
      return;
    }
    var item = currentWritingItem();
    if (!item) {
      box.innerHTML = emptyHTML('还没有 Task ' + state.write.task + ' 的题目',
        '题库没就绪，或这一 Task 是空的。data/bank.js 到位后刷新页面即可。', '✍️');
      return;
    }
    box.innerHTML = '<div class="q-topic">Task ' + item.task + (item.type ? ' · ' + esc(item.type) : '') + '</div>' +
      '<div class="q-text" style="font-size:15px;font-weight:500;line-height:1.65">' + esc(item.prompt) + '</div>';
  }

  function setWriteTask(task) {
    task = parseInt(task, 10);
    if (task !== 1 && task !== 2) return;
    state.write.task = task;
    state.write.idx = 0;
    $$('#writeTasks button').forEach(function (b) {
      b.classList.toggle('is-on', String(b.getAttribute('data-task')) === String(task));
    });
    var timerCard = byId('writeTimerCard');
    if (timerCard) timerCard.classList.toggle('hidden', task !== 2);
    if (task !== 2) writeTimerStop(true);
    renderWritingTopics();
    renderWritingQuestion();
    updateWriteCounts();
  }

  function toggleWriteCustom() {
    state.write.custom = !state.write.custom;
    var card = byId('writeCustomCard');
    if (card) card.classList.toggle('hidden', !state.write.custom);
    var sel = byId('writeTopic');
    if (sel) sel.disabled = state.write.custom || !writingList(state.write.task).length;
    var btn = document.querySelector('[data-act="write-custom"]');
    if (btn) btn.textContent = state.write.custom ? '← 用题库题目' : '✎ 改用自定义题目';
    renderWritingQuestion();
    if (state.write.custom) {
      var ta = byId('writeCustom');
      if (ta) ta.focus();
    }
  }

  function updateWriteCounts() {
    var ta = byId('writeText');
    var text = ta ? ta.value : '';
    var words = Core.countWords(text);
    var target = state.write.task === 2 ? 250 : 150;
    var num = byId('writeWordCount');
    var badge = byId('writeWordBadge');
    var chars = byId('writeCharCount');
    var tip = byId('writeWordTip');
    if (num) {
      num.textContent = String(words);
      num.className = 'num' + (words >= target ? ' ok' : (words > 0 ? ' warn' : ''));
    }
    if (chars) chars.textContent = String(text.length);
    if (badge) badge.textContent = words + ' 词';
    if (tip) tip.textContent = 'Task ' + state.write.task + ' 目标 ≥ ' + target + ' 词' + (words >= target ? '（已达标）' : '');
  }

  /* ---------- Task 2 计时 ---------- */
  function renderWriteTimer() {
    var t = state.write.timer;
    var num = byId('writeTimerNum');
    var bar = byId('writeTimerBar');
    var badge = byId('writeTimerBadge');
    if (!num) return;
    num.textContent = Core.formatClock(t.left);
    num.className = 'timer-num' + (t.left <= 60 && t.running ? ' danger' : (t.left <= 300 && t.running ? ' warn' : ''));
    if (bar) bar.style.width = Math.max(0, Math.min(100, (t.left / (t.total || 1)) * 100)) + '%';
    if (badge) {
      badge.textContent = t.running ? '进行中' : (t.left === t.total ? '未开始' : (t.left === 0 ? '已结束' : '已暂停'));
      badge.className = 'badge' + (t.running ? ' badge-accent' : (t.left === 0 ? ' badge-warn' : ''));
    }
  }

  function writeTimerStart() {
    var t = state.write.timer;
    if (t.running) return;
    if (t.left <= 0) t.left = t.total;
    t.running = true;
    renderWriteTimer();
    t.iv = setInterval(function () {
      t.left -= 1;
      if (t.left <= 0) {
        t.left = 0;
        writeTimerStop(true);
        toast('40 分钟到！先停下来检查：Task Response、时态、单复数。', 'warn', 4200);
        return;
      }
      renderWriteTimer();
    }, 1000);
    toast('开始计时，40 分钟写 250 词以上', 'ok', 2000);
  }

  function writeTimerStop(reset) {
    var t = state.write.timer;
    if (t.iv) { clearInterval(t.iv); t.iv = null; }
    t.running = false;
    if (reset) t.left = t.total;
    renderWriteTimer();
  }

  async function submitWriting() {
    if (state.write.loading) return;
    var ta = byId('writeText');
    var essay = ta ? ta.value.trim() : '';
    var words = Core.countWords(essay);
    if (words < 40) {
      toast('作文只有 ' + words + ' 词，先写到 40 词以上再提交（太短 AI 评不出四项）', 'warn', 3800);
      if (ta) ta.focus();
      return;
    }
    if (!ensureApiReady()) return;

    var task = state.write.task;
    var promptText = '';
    var title = '';
    if (state.write.custom) {
      promptText = byId('writeCustom') ? byId('writeCustom').value.trim() : '';
      title = '自定义 · ' + (promptText.slice(0, 26) || '未命名');
      if (!promptText) { toast('先在自定义题目框里写下题目', 'warn', 3000); return; }
    } else {
      var item = currentWritingItem();
      if (!item) { toast('还没有题目，题库未就绪', 'warn'); return; }
      promptText = item.prompt;
      title = 'Task ' + task + ' · ' + (item.title || '未命名');
    }

    var used = '';
    var t = state.write.timer;
    if (task === 2 && t.left !== t.total) used = '（学生已用约 ' + Math.round((t.total - t.left) / 60) + ' 分钟）';

    var userMsg = '【任务】IELTS Writing Task ' + task + used + '\n【题目】\n' + promptText +
      '\n\n【字数】' + words + ' 词\n【学生的作文】\n' + essay +
      '\n\n请按 system 要求输出：TR/CC/LR/GRA 四项分数与依据 + 必须改的 3 件事 + 逐句问题表（原句/问题/改后）+ 7.5 分升级版全文（附中文翻译）+ 字数与时间建议。';

    var msgs = [
      { role: 'system', content: window.__withRag ? window.__withRag(promptFor('writing'), userMsg) : promptFor('writing') },
      { role: 'user', content: userMsg }
    ];

    state.write.loading = true;
    var btn = byId('writeSubmit');
    if (btn) { btn.disabled = true; btn.textContent = '批改中…'; }
    var errBox = byId('writeError');
    if (errBox) errBox.innerHTML = '';

    await streamInto(byId('writeResult'), msgs, {
      loadingText: '正在逐句批改，长作文大约 30–60 秒…',
      temperature: Math.min(state.settings.temperature, 0.5),
      onDone: function (feedback) {
        addRecord({
          type: 'writing',
          title: title,
          question: promptText,
          answer: essay,
          feedback: feedback,
          meta: { task: task, words: words, score: Core.extractScore(feedback) }
        });
        toast('已保存到「我的记录」', 'ok', 2600);
      }
    });

    state.write.loading = false;
    if (btn) { btn.disabled = false; btn.textContent = '提交批改（四项 + 逐句 + 7.5 全文）'; }
  }

  /* ==================================================== J 听力 */

  function setAudioTime(cur, dur) {
    var curEl = byId('audioCur');
    var durEl = byId('audioDur');
    var bar = byId('audioProgress');
    var c = Core.num(cur, 0);
    var d = Core.num(dur, 0);
    if (curEl) curEl.textContent = Core.formatClock(c);
    if (durEl) durEl.textContent = d > 0 ? Core.formatClock(d) : '--:--';
    if (bar) bar.style.width = (d > 0 ? Math.max(0, Math.min(100, (c / d) * 100)) : 0) + '%';
  }

  function updatePlayIcon() {
    var player = byId('player');
    var playing = !!(player && !player.paused && !player.ended);
    state.listen.playing = playing;
    var ip = byId('iconPlay');
    var ipa = byId('iconPause');
    if (ip) hide(ip);
    if (ipa) hide(ipa);
    if (playing) { if (ipa) show(ipa); } else { if (ip) show(ip); }
    var btn = byId('audioToggle');
    if (btn) btn.setAttribute('aria-label', playing ? '暂停' : '播放');
  }

  function showAudioNote(msg) {
    var note = byId('audioNote');
    if (!note) return;
    note.style.display = '';
    note.textContent = msg;
  }

  function toggleAudio() {
    var player = byId('player');
    if (!player) return;
    if (!player.src) { toast('先在上面选一段音频', 'warn', 2600); return; }
    if (player.paused) {
      var p = player.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) {
          showAudioNote('无法播放：' + (err && err.message ? err.message : '未知原因') +
            '。请确认音频文件存在；如果是双击打开的，改用「启动服务器.cmd」再访问。');
          toast('音频播放失败，看看播放器下方的提示', 'err', 4200);
        });
      }
    } else {
      player.pause();
    }
  }

  function audioBack5() {
    var player = byId('player');
    if (!player || !player.src) return;
    player.currentTime = Math.max(0, (player.currentTime || 0) - 5);
    toast('回退 5 秒', 'ok', 1200);
  }

  function audioToggleLoop() {
    var player = byId('player');
    state.listen.loop = !state.listen.loop;
    if (player) player.loop = state.listen.loop;
    var btn = byId('audioLoopBtn');
    if (btn) btn.classList.toggle('is-on', state.listen.loop);
    toast(state.listen.loop ? '循环本段：开（整段 Section 循环）' : '循环本段：关', 'ok', 1800);
  }

  function audioSetRate(rate) {
    state.listen.rate = Core.num(rate, 1);
    var player = byId('player');
    if (player) {
      try { player.playbackRate = state.listen.rate; } catch (e) { /* 忽略 */ }
    }
    $$('.rate-pills .pill').forEach(function (b) {
      b.classList.toggle('is-on', Core.num(b.getAttribute('data-rate'), 1) === state.listen.rate);
    });
    toast('播放速度 ' + state.listen.rate + '×', 'ok', 1400);
  }

  function initListening() {
    var player = byId('player');
    if (!player) return;

    player.addEventListener('timeupdate', function () {
      setAudioTime(player.currentTime, player.duration);
    });
    player.addEventListener('loadedmetadata', function () {
      setAudioTime(player.currentTime, player.duration);
    });
    player.addEventListener('durationchange', function () {
      setAudioTime(player.currentTime, player.duration);
    });
    player.addEventListener('play', updatePlayIcon);
    player.addEventListener('pause', updatePlayIcon);
    player.addEventListener('ended', updatePlayIcon);
    player.addEventListener('error', function () {
      var code = player.error ? player.error.code : 0;
      showAudioNote('音频加载失败（错误码 ' + code + '）：可能是文件不存在、路径变了，或浏览器不允许直接读本地文件。' +
        '建议用「启动服务器.cmd」打开页面。当前路径：' + (player.getAttribute('src') || '—'));
      updatePlayIcon();
    });

    var seek = byId('audioSeek');
    if (seek) {
      function seekTo(clientX) {
        var rect = seek.getBoundingClientRect();
        if (!rect.width) return;
        var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        var dur = player.duration;
        if (isFinite(dur) && dur > 0) player.currentTime = ratio * dur;
      }
      seek.addEventListener('click', function (e) { seekTo(e.clientX); });
      var dragging = false;
      seek.addEventListener('touchstart', function (e) {
        dragging = true;
        if (e.touches && e.touches[0]) seekTo(e.touches[0].clientX);
      }, { passive: true });
      seek.addEventListener('touchmove', function (e) {
        if (dragging && e.touches && e.touches[0]) seekTo(e.touches[0].clientX);
      }, { passive: true });
      seek.addEventListener('touchend', function () { dragging = false; });
    }

    // 键盘空格控制（桌面端）
    document.addEventListener('keydown', function (e) {
      if (e.code !== 'Space') return;
      if (state.tab !== 'listening') return;
      var tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') return;
      e.preventDefault();
      toggleAudio();
    });
  }

  function updateDictCount() {
    var ta = byId('dictText');
    var badge = byId('dictWordBadge');
    if (ta && badge) badge.textContent = Core.countWords(ta.value) + ' 词';
  }

  async function submitDictation() {
    if (state.listen.loading) return;
    var ta = byId('dictText');
    var text = ta ? ta.value.trim() : '';
    if (Core.countWords(text) < 3) {
      toast('听写太短了：至少写几个词，AI 才有东西比对', 'warn', 3200);
      if (ta) ta.focus();
      return;
    }
    if (!ensureApiReady()) return;
    var entry = currentAudioEntry();
    var label = entry ? (entry.book + ' ' + entry.test + ' ' + entry.section) : '（未选择音频）';
    var file = entry ? entry.path : '未知';

    var userMsg = '【音频文件】' + file + '\n【选择】' + label +
      '\n\n【学生的听写内容】\n' + text +
      '\n\n注意：你没有这段音频的原文。请按剑桥雅思该 Section 的常见场景给出合理推断，并明确标注「推断，非官方原文」。' +
      '按 system 要求输出：场景判断 + 高频词 + 漏听/拼写/连读表格 + 推断原文 + 3 个听辨训练点。';

    var msgs = [
      { role: 'system', content: window.__withRag ? window.__withRag(promptFor('listening'), userMsg) : promptFor('listening') },
      { role: 'user', content: userMsg }
    ];

    state.listen.loading = true;
    var btn = byId('dictSubmit');
    if (btn) { btn.disabled = true; btn.textContent = '比对中…'; }
    var errBox = byId('dictError');
    if (errBox) errBox.innerHTML = '';

    await streamInto(byId('dictResult'), msgs, {
      loadingText: '正在比对听写、推断原文，约 20–40 秒…',
      onDone: function (feedback) {
        addRecord({
          type: 'listening',
          title: label,
          question: file,
          answer: text,
          feedback: feedback,
          meta: { book: entry ? entry.book : '', test: entry ? entry.test : '', section: entry ? entry.section : '', words: Core.countWords(text) }
        });
        toast('已保存到「我的记录」', 'ok', 2600);
      }
    });

    state.listen.loading = false;
    if (btn) { btn.disabled = false; btn.textContent = '提交，让 AI 比对'; }
  }

  function clearDictation() {
    var ta = byId('dictText');
    if (ta) ta.value = '';
    updateDictCount();
    var res = byId('dictResult');
    if (res) res.innerHTML = '';
  }

  /* ==================================================== K 词汇闪卡 */

  function vocabAll() {
    var all = (state.bank && state.bank.vocab) || [];
    var d = window.__vocabDeck || 'word';
    if (d === 'phrase') return all.filter(function (w) { return w.tag === '词伙'; });
    if (d === 'pattern') return all.filter(function (w) { return w.tag === '句型'; });
    if (d === 'listen') return all.filter(function (w) { return w.tag === '听力'; });
    return all.filter(function (w) { return w.tag !== '词伙' && w.tag !== '句型' && w.tag !== '听力'; });
  }
  window.__vocabRefresh = function () { try { vocabBuildQueue(); renderVocab(); } catch (e) {} };
  window.__vocabCounts = function () {
    var all = (state.bank && state.bank.vocab) || [];
    var c = { word: 0, phrase: 0, pattern: 0, listen: 0 };
    all.forEach(function (w) {
      if (w.tag === '词伙') c.phrase++;
      else if (w.tag === '句型') c.pattern++;
      else if (w.tag === '听力') c.listen++;
      else c.word++;
    });
    return c;
  };
  function vocabKey(w) { return String(w.word || '').toLowerCase(); }

  function vocabDueCount() {
    var n = 0;
    vocabAll().forEach(function (w) {
      if (Core.isDue(state.srs[vocabKey(w)])) n += 1;
    });
    return n;
  }

  function currentVocabWord() {
    var q = state.vocab.queue;
    if (!q.length || state.vocab.idx < 0 || state.vocab.idx >= q.length) return null;
    return vocabAll()[q[state.vocab.idx]] || null;
  }

  function vocabBuildQueue() {
    var all = vocabAll();
    var now = Date.now();
    var due = [], fresh = [], later = [];
    all.forEach(function (w, i) {
      var rec = state.srs[vocabKey(w)];
      if (!rec || !rec.due) fresh.push(i);
      else if (rec.due <= now) due.push({ i: i, due: rec.due });
      else later.push({ i: i, due: rec.due });
    });
    due.sort(function (a, b) { return a.due - b.due; });
    later.sort(function (a, b) { return a.due - b.due; });
    var q = due.map(function (d) { return d.i; }).concat(fresh);
    if (!q.length) q = later.map(function (d) { return d.i; });
    state.vocab.queue = q.slice(0, 100);
    state.vocab.idx = 0;
    state.vocab.flipped = false;
    state.vocab.revealed = false;
  }

  function updateVocabBadges() {
    var all = vocabAll();
    var totalAll = ((state.bank && state.bank.vocab) || []).length;
    var due = vocabDueCount();
    var dueBadge = byId('vocabDueBadge');
    var totalBadge = byId('vocabTotalBadge');
    var progress = byId('vocabProgress');
    if (dueBadge) dueBadge.textContent = '待复习 ' + due;
    if (totalBadge) totalBadge.textContent = '词库 ' + all.length;
    if (progress) {
      progress.textContent = state.vocab.queue.length
        ? ((state.vocab.idx + 1) + ' / ' + state.vocab.queue.length)
        : '—';
    }
    var meDue = byId('meDue');
    if (meDue) meDue.textContent = String(due);
    var meWords = byId('meWords');
    if (meWords) meWords.textContent = String(totalAll);
    var desc = byId('vocabMenuDesc');
    if (desc) desc.textContent = totalAll ? ('待复习 ' + due + ' / 共 ' + totalAll + ' 词 · 四套卡') : '间隔重复记忆 + 听音拼写';
  }

  function setVocabEmpty(show, title, desc) {
    var stage = byId('vocabStage');
    var card = byId('flashcard');
    if (!stage) return;
    var empty = byId('vocabEmpty');
    if (show) {
      if (card) card.style.display = 'none';
      if (!empty) {
        empty = document.createElement('div');
        empty.id = 'vocabEmpty';
        stage.appendChild(empty);
      }
      empty.innerHTML = emptyHTML(title || '词库还没有内容', desc || '', '🃏');
      empty.style.display = '';
    } else {
      if (empty) empty.style.display = 'none';
      if (card) card.style.display = '';
    }
  }

  function setGradeEnabled(enabled) {
    $$('#gradeRow .grade-btn').forEach(function (b) { b.disabled = !enabled; });
  }

  function renderVocab() {
    updateVocabBadges();
    var word = currentVocabWord();
    var spellCard = byId('spellCard');
    var stage = byId('vocabStage');
    var gradeRow = byId('gradeRow');
    var modeBtn = byId('vocabModeBtn');
    if (modeBtn) modeBtn.textContent = state.vocab.mode === 'spell' ? '闪卡模式' : '拼写模式';

    if (!word) {
      setVocabEmpty(true, '词库还没有内容',
        state.bankSource === 'fallback' ? '题库未就绪，内置示例里应该有 24 个词；如果看不到，刷新一下页面。' : 'data/bank.js 里的 vocab 是空的。');
      if (spellCard) hide(spellCard);
      if (gradeRow) hide(gradeRow);
      setGradeEnabled(false);
      return;
    }
    setVocabEmpty(false);
    if (gradeRow) show(gradeRow);

    var isSpell = state.vocab.mode === 'spell';
    if (stage) stage.classList.toggle('hidden', isSpell);
    if (spellCard) spellCard.classList.toggle('hidden', !isSpell);
    if (!isSpell && gradeRow) show(gradeRow);

    // 正面
    var wEl = byId('vocabWord');
    var pEl = byId('vocabPhonetic');
    if (wEl) wEl.textContent = word.word || '';
    if (pEl) pEl.textContent = word.phonetic || '';

    // 背面
    var mEl = byId('vocabMean');
    if (mEl) {
      var meanText = (word.pos ? word.pos + ' ' : '') + (word.meaning || '（题库没给释义，先自己解释一遍）');
      mEl.textContent = meanText;
    }
    var collSect = byId('vocabCollSect');
    var collEl = byId('vocabColl');
    var colls = word.collocations || [];
    if (colls.length) {
      if (collSect) show(collSect);
      if (collEl) collEl.textContent = colls.join('  ·  ');
    } else {
      if (collSect) hide(collSect);
      if (collEl) collEl.textContent = '';
    }
    var egSect = byId('vocabEgSect');
    var egEl = byId('vocabEg');
    var egZh = byId('vocabEgZh');
    if (word.example) {
      if (egSect) show(egSect);
      if (egEl) egEl.textContent = word.example;
    } else {
      if (egSect) hide(egSect);
      if (egEl) egEl.textContent = '';
    }
    if (egZh) egZh.textContent = word.exampleZh || '';

    // 翻面与评分按钮
    var card = byId('flashcard');
    if (card) card.classList.toggle('flipped', !!state.vocab.flipped);
    setGradeEnabled(!!state.vocab.revealed);

    if (isSpell) {
      var input = byId('spellInput');
      if (input) { input.value = ''; }
      var fb = byId('spellFeedback');
      if (fb) fb.innerHTML = '';
      if (state.vocab.autoSpeak) {
        state.vocab.autoSpeak = false;
        setTimeout(function () {
          var w = currentVocabWord();
          if (w) speakText(w.word, 'en-GB');
        }, 260);
      }
    }
  }

  function vocabFlip() {
    if (state.vocab.mode === 'spell') return;
    state.vocab.flipped = !state.vocab.flipped;
    state.vocab.revealed = state.vocab.flipped;
    var card = byId('flashcard');
    if (card) card.classList.toggle('flipped', state.vocab.flipped);
    setGradeEnabled(state.vocab.revealed);
  }

  function vocabGrade(q) {
    var word = currentVocabWord();
    if (!word) return;
    if (!state.vocab.revealed) {
      toast('先看答案再评「忘了/模糊/记得」，不然间隔会算错', 'warn', 2800);
      return;
    }
    var key = vocabKey(word);
    var next = Core.sm2Update(state.srs[key] || {}, q, Date.now());
    state.srs[key] = next;
    saveJSON('vocab_srs', state.srs);
    try {
      var _d = new Date();
      var _k = _d.getFullYear() + '-' + ('0' + (_d.getMonth() + 1)).slice(-2) + '-' + ('0' + _d.getDate()).slice(-2);
      var _vd = JSON.parse(localStorage.getItem('ielts_vocab_days') || '{}') || {};
      _vd[_k] = (_vd[_k] || 0) + 1;
      var _ks = Object.keys(_vd).sort();
      while (_ks.length > 120) { delete _vd[_ks.shift()]; }
      localStorage.setItem('ielts_vocab_days', JSON.stringify(_vd));
    } catch (e) {}
    var msg = q < 3 ? '忘了：明天再来' : (q === 3 ? ('模糊：' + next.interval + ' 天后复习') : ('记得：' + next.interval + ' 天后复习'));
    toast(msg, 'ok', 1700);
    vocabNext();
  }

  function vocabNext() {
    state.vocab.idx += 1;
    state.vocab.flipped = false;
    state.vocab.revealed = false;
    if (state.vocab.idx >= state.vocab.queue.length) {
      vocabBuildQueue();
      if (!state.vocab.queue.length) {
        renderVocab();
        toast('这一轮完成，词库暂时没有内容', 'ok', 2000);
        return;
      }
      toast('这一轮过完了，继续下一轮', 'ok', 1800);
    }
    if (state.vocab.mode === 'spell') state.vocab.autoSpeak = true;
    renderVocab();
  }

  function vocabToggleMode() {
    state.vocab.mode = state.vocab.mode === 'spell' ? 'card' : 'spell';
    state.vocab.flipped = false;
    state.vocab.revealed = state.vocab.mode === 'card' ? false : state.vocab.revealed;
    state.vocab.autoSpeak = state.vocab.mode === 'spell';
    renderVocab();
    if (state.vocab.mode === 'spell') {
      toast('拼写模式：听发音，把单词拼出来', 'ok', 2400);
      setTimeout(function () {
        var input = byId('spellInput');
        if (input) input.focus();
      }, 260);
    }
  }

  function spellCheck() {
    var word = currentVocabWord();
    if (!word) return;
    var input = byId('spellInput');
    var fb = byId('spellFeedback');
    var val = input ? input.value.trim() : '';
    if (!val) { toast('先拼一下再检查', 'warn', 2000); if (input) input.focus(); return; }
    var ok = val.toLowerCase() === String(word.word || '').toLowerCase();
    state.vocab.revealed = true;
    setGradeEnabled(true);
    if (fb) {
      fb.innerHTML = ok
        ? '<div class="note ok">✅ 拼对了：<b>' + esc(word.word) + '</b> <span class="muted">' + esc(word.phonetic || '') + '</span><br>' + esc(word.meaning || '') + '</div>'
        : '<div class="note danger">❌ 不对。正确拼写：<b>' + esc(word.word) + '</b><br><span class="tiny">你写的是「' + esc(val) + '」，注意字母顺序/双写。</span></div>';
    }
    if (ok) {
      toast('拼写正确', 'ok', 1500);
      if (input) { input.blur(); }
    } else {
      toast('记一下正确拼写，再选忘记/模糊/记得', 'warn', 3200);
    }
  }

  function spellReveal() {
    var word = currentVocabWord();
    if (!word) return;
    var fb = byId('spellFeedback');
    state.vocab.revealed = true;
    setGradeEnabled(true);
    if (fb) {
      fb.innerHTML = '<div class="note warn">答案是：<b>' + esc(word.word) + '</b> <span class="muted">' + esc(word.phonetic || '') + '</span><br>' + esc(word.meaning || '') +
        '<div class="tiny" style="margin-top:4px">看了答案就算「忘了」也合理，明天会再来一次。</div></div>';
    }
  }

  function openVocab() {
    vocabBuildQueue();
    state.vocab.autoSpeak = state.vocab.mode === 'spell';
    renderVocab();
    openPanel('vocabPanel');
  }

  function closeVocab() {
    closePanel('vocabPanel');
    if ('speechSynthesis' in window) { try { window.speechSynthesis.cancel(); } catch (e) { } }
  }

  function vocabResetProgress() {
    state.srs = {};
    saveJSON('vocab_srs', {});
    vocabBuildQueue();
    renderVocab();
    toast('复习进度已重置（所有词重新排队）', 'ok', 2600);
  }

  /* ==================================================== L 记录 / 我的 */

  function ensureRecords() {
    if (!Array.isArray(state.records)) state.records = [];
    state.records = state.records.filter(function (r) { return r && typeof r === 'object' && r.id; });
  }

  function recordTypeLabel(t) {
    return { speaking: '口语', writing: '写作', listening: '听力' }[t] || (t || '其他');
  }

  function addRecord(rec) {
    ensureRecords();
    rec.id = rec.id || Core.uid('rec');
    rec.ts = rec.ts || Date.now();
    state.records.unshift(rec);
    if (state.records.length > 300) state.records = state.records.slice(0, 300);
    saveJSON('records', state.records);
    renderMe();
    renderRecords();
  }

  function deleteRecord(id) {
    ensureRecords();
    state.records = state.records.filter(function (r) { return r.id !== id; });
    saveJSON('records', state.records);
    if (state.recDetailId === id) {
      state.recDetailId = '';
      showRecordsList();
    }
    renderMe();
    renderRecords();
    toast('已删除', 'ok', 1600);
  }

  function recordListItem(r) {
    var score = (r.meta && r.meta.score) ? ('<span class="badge badge-accent">' + esc(r.meta.score) + ' 分</span>') : '';
    return '<div class="record-item" data-act="open-record" data-id="' + esc(r.id) + '" role="button" tabindex="0">' +
      '<div class="ri-main">' +
      '<div class="ri-t">' + esc(r.title || '（无标题）') + '</div>' +
      '<div class="ri-m"><span>' + esc(recordTypeLabel(r.type)) + '</span><span>' + esc(Core.formatDate(r.ts)) + '</span></div>' +
      '</div>' + score + '<div class="mi-arrow">›</div></div>';
  }

  function renderRecords() {
    ensureRecords();
    var list = byId('recordsList');
    if (!list) return;
    var items = state.records.filter(function (r) {
      return state.recFilter === 'all' || r.type === state.recFilter;
    });
    $$('#recordFilters .pill').forEach(function (p) {
      p.classList.toggle('is-on', p.getAttribute('data-filter') === state.recFilter);
    });
    list.innerHTML = items.length
      ? items.map(recordListItem).join('')
      : emptyHTML('还没有记录', '去「口语」或「写作」练一次，提交后会自动保存到这里。', '📄');
  }

  function renderMe() {
    ensureRecords();
    var rc = byId('meRecords');
    if (rc) rc.textContent = String(state.records.length);
    var list = byId('meRecordsList');
    if (list) {
      var recent = state.records.slice(0, 3);
      list.innerHTML = recent.length
        ? recent.map(recordListItem).join('')
        : '<div class="note">还没有记录。去「口语」说一段，或「写作」交一篇，提交后会自动存到这里。</div>';
    }
    updateVocabBadges();
    updateTargetBadge();
  }

  function setRecordFilter(f) {
    state.recFilter = f;
    renderRecords();
  }

  function openRecords() {
    state.recFilter = 'all';
    renderRecords();
    showRecordsList();
    openPanel('recordsPanel');
  }

  function showRecordsList() {
    hide(byId('recordDetailView'));
    show(byId('recordsListView'));
    state.recDetailId = '';
  }

  function showRecordDetail(id) {
    ensureRecords();
    var r = null;
    for (var i = 0; i < state.records.length; i++) if (state.records[i].id === id) { r = state.records[i]; break; }
    if (!r) return;
    state.recDetailId = id;
    hide(byId('recordsListView'));
    show(byId('recordDetailView'));

    var meta = byId('recordDetailMeta');
    if (meta) {
      var scoreTxt = (r.meta && r.meta.score) ? ('　预览分：' + r.meta.score) : '';
      meta.innerHTML = '<div class="row wrap" style="gap:8px">' +
        '<span class="badge badge-accent">' + esc(recordTypeLabel(r.type)) + '</span>' +
        '<span class="badge">' + esc(Core.formatDate(r.ts)) + '</span>' +
        (r.meta && r.meta.words ? '<span class="badge">' + r.meta.words + ' 词</span>' : '') +
        '</div>' +
        '<div style="margin-top:9px;font-weight:700;font-size:15px">' + esc(r.title || '（无标题）') + esc(scoreTxt) + '</div>';
    }
    var ans = byId('recordDetailAnswer');
    if (ans) {
      ans.innerHTML = (r.question ? '<div class="tiny muted" style="margin-bottom:6px">题目</div><div style="white-space:pre-wrap">' + esc(r.question) + '</div>' : '') +
        '<div class="tiny muted" style="margin:12px 0 6px">我的原文</div>' +
        '<div style="white-space:pre-wrap">' + esc(r.answer || '') + '</div>';
    }
    var fb = byId('recordDetailFeedback');
    if (fb) fb.innerHTML = Core.renderMarkdown(r.feedback || '（没有反馈内容）');
  }

  function openRecordById(id) {
    openRecords();
    showRecordDetail(id);
  }

  async function copyText(text) {
    var clean = String(text == null ? '' : text);
    if (!clean) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(clean);
        toast('已复制', 'ok', 1500);
        return true;
      }
    } catch (e) { /* 继续走兜底 */ }
    try {
      var ta = document.createElement('textarea');
      ta.value = clean;
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, clean.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      toast(ok ? '已复制' : '复制失败：请长按文本手动选择', ok ? 'ok' : 'warn', 2200);
      return ok;
    } catch (e2) {
      toast('复制失败：请长按文本手动选择', 'warn', 2600);
      return false;
    }
  }

  function exportRecords() {
    ensureRecords();
    if (!state.records.length) { toast('还没有记录可导出', 'warn', 2200); return; }
    var data = JSON.stringify({
      app: 'IELTS 陪练',
      exportedAt: new Date().toISOString(),
      target: state.settings.target,
      count: state.records.length,
      records: state.records
    }, null, 2);
    var name = 'ielts-records-' + new Date().toISOString().slice(0, 10) + '.json';
    try {
      var blob = new Blob([data], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { URL.revokeObjectURL(url); } catch (e) { }
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 1500);
      toast('已导出 ' + name + '（在下载目录）', 'ok', 3200);
    } catch (e) {
      copyText(data);
      toast('浏览器不支持直接下载，已尝试把 JSON 复制到剪贴板', 'warn', 3600);
    }
  }

  /* ============================================ M 事件委托与启动 */

  function toggleNonStream() {
    var sw = byId('setStream');
    if (!sw) return;
    var on = !sw.classList.contains('is-on');
    sw.classList.toggle('is-on', on);
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
    toast(on ? '已打开非流式：等全部生成完才显示，适合不支持流式的接口' : '已关闭非流式：逐字显示', 'ok', 2200);
  }

  function clearSpeakText() {
    var ta = byId('speakText');
    if (ta) ta.value = '';
    var hint = byId('speakTextHint');
    if (hint) hint.textContent = '支持语音输入时会自动转写，可边写边改。';
    speakSetBadge('未开始', '');
    var res = byId('speakResult');
    if (res) res.innerHTML = '';
    var err = byId('speakError');
    if (err) err.innerHTML = '';
  }

  var ACTIONS = {
    // 通用
    'open-settings': openSettings,
    'close-settings': closeSettings,
    'save-settings': saveSettings,
    'preset': function (el) { applyPreset(el.getAttribute('data-preset')); },
    'test-api': testConnection,
    'toggle-key': toggleKeyVisible,
    'toggle-stream': toggleNonStream,
    'toggle-theme': toggleTheme,
    'toggle-theme-switch': toggleTheme,
    'open-prompts': openPrompts,
    'close-prompts': function () { closePanel('promptsPanel'); },
    'save-prompt': savePrompt,
    'reset-prompt': resetPrompt,
    'reset-all-prompts': resetAllPrompts,
    'retry-last': retryLast,
    // 对话
    'chat-mode': function (el) { setChatMode(el.getAttribute('data-mode')); },
    'chat-send': function () { sendChat(); },
    'chat-stop': stopChat,
    'chat-clear': clearChat,
    'chat-mic': toggleChatMic,
    'quick': function (el) { sendChat(el.getAttribute('data-q')); },
    'copy-msg': function (el) {
      var m = findMessage(el.getAttribute('data-id'));
      if (m) copyText(m.content);
    },
    'speak-msg': function (el) {
      var m = findMessage(el.getAttribute('data-id'));
      if (m) speakText(m.content, 'en-GB');
    },
    'retry-msg': function (el) { retryMessage(el.getAttribute('data-id')); },
    // 口语
    'speak-part': function (el) { setSpeakPart(el.getAttribute('data-part')); },
    'speak-timer-start': function () {
      var t = state.speak.timer;
      speakStartPhase(t.phase === 'prep' ? 'answer' : 'prep');
    },
    'speak-timer-skip': speakSkipPhase,
    'speak-timer-reset': speakResetTimer,
    'speak-mic': toggleSpeakRec,
    'speak-clear': clearSpeakText,
    'speak-submit': submitSpeaking,
    // 写作
    'write-task': function (el) { setWriteTask(el.getAttribute('data-task')); },
    'write-custom': toggleWriteCustom,
    'write-timer-start': writeTimerStart,
    'write-timer-stop': function () { writeTimerStop(true); toast('计时已重置为 40:00', 'ok', 1600); },
    'write-submit': submitWriting,
    // 听力
    'audio-toggle': toggleAudio,
    'audio-back': audioBack5,
    'audio-loop': audioToggleLoop,
    'audio-rate': function (el) { audioSetRate(el.getAttribute('data-rate')); },
    'dict-submit': submitDictation,
    'dict-clear': clearDictation,
    // 词汇
    'open-vocab': openVocab,
    'close-vocab': closeVocab,
    'vocab-flip': vocabFlip,
    'vocab-speak': function () {
      var w = currentVocabWord();
      if (w) speakText(w.word, 'en-GB');
      else toast('没有单词', 'warn');
    },
    'vocab-grade': function (el) { vocabGrade(parseInt(el.getAttribute('data-q'), 10)); },
    'vocab-next': function () { state.vocab.revealed = true; vocabNext(); },
    'vocab-mode': vocabToggleMode,
    'vocab-reset': vocabResetProgress,
    'spell-check': spellCheck,
    'spell-reveal': spellReveal,
    // 记录
    'open-records': openRecords,
    'close-records': function () { closePanel('recordsPanel'); },
    'record-filter': function (el) { setRecordFilter(el.getAttribute('data-filter')); },
    'open-record': function (el) { openRecordById(el.getAttribute('data-id')); },
    'record-back': showRecordsList,
    'record-delete': function () { if (state.recDetailId) deleteRecord(state.recDetailId); },
    'record-copy': function () {
      var r = null;
      for (var i = 0; i < state.records.length; i++) if (state.records[i].id === state.recDetailId) { r = state.records[i]; break; }
      if (r) copyText((r.title ? r.title + '\n\n' : '') + (r.feedback || ''));
      else toast('没有找到记录', 'warn', 1800);
    },
    'export-records': exportRecords
  };

  function onClick(e) {
    var tabBtn = e.target.closest ? e.target.closest('[data-tab]') : null;
    if (tabBtn) {
      go(tabBtn.getAttribute('data-tab'));
      return;
    }
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act');
    var fn = ACTIONS[act];
    if (!fn) return;
    if (el.disabled) return;
    e.preventDefault();
    try {
      fn(el, e);
    } catch (err) {
      toast('操作出错：' + (err && err.message ? err.message : err), 'err', 4000);
      if (window.console && console.error) console.error('[action:' + act + ']', err);
    }
  }

  function onSelectChange(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var key = t.getAttribute('data-sel');
    if (!key) return;
    if (key === 'speak-topic') {
      state.speak.topicIdx = parseInt(t.value, 10) || 0;
      renderSpeakingQuestion();
    } else if (key === 'write-topic') {
      state.write.idx = parseInt(t.value, 10) || 0;
      renderWritingQuestion();
    } else if (key === 'audio-book') {
      refreshTestSelect();
      refreshSectionSelect();
      loadAudioSelection();
    } else if (key === 'audio-test') {
      refreshSectionSelect();
      loadAudioSelection();
    } else if (key === 'audio-section') {
      loadAudioSelection();
    } else if (key === 'prompt-mode') {
      loadPromptEditor();
    }
  }

  function onInput(e) {
    var t = e.target;
    if (!t || !t.id) return;
    switch (t.id) {
      case 'writeText': updateWriteCounts(); break;
      case 'dictText': updateDictCount(); break;
      case 'writeCustom': renderWritingQuestion(); break;
      case 'chatInput': autoGrow(t); break;
      case 'setTemp': {
        var tv = byId('tempVal');
        if (tv) tv.textContent = String(Core.clamp(parseFloat(t.value), 0, 1.5));
        break;
      }
      case 'setBaseUrl':
      case 'setModel': updatePresetActive(); break;
      case 'spellInput': if (e.key === 'Enter') spellCheck(); break;
    }
  }

  function onKeydown(e) {
    if (e.key === 'Escape') {
      closeSettings();
      closePanel('promptsPanel');
      closePanel('vocabPanel');
      closePanel('recordsPanel');
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && state.tab === 'chat') {
      e.preventDefault();
      sendChat();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && state.tab === 'chat' && e.target && e.target.id === 'chatInput') {
      var coarse = false;
      try { coarse = window.matchMedia('(pointer: coarse)').matches; } catch (err) { coarse = false; }
      if (!coarse) { e.preventDefault(); sendChat(); }
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'spellInput') {
      e.preventDefault();
      spellCheck();
    }
  }

  function init() {
    ensureRecords();
    applyTheme(state.settings.theme, false);
    updateTargetBadge();
    setChatBusy(false);

    $$('#chatModes .pill').forEach(function (p) {
      p.classList.toggle('is-on', p.getAttribute('data-mode') === chat.mode);
    });
    renderChat();

    setSpeakPart(state.speak.part);
    renderSpeakTimer();

    setWriteTask(state.write.task);
    renderWriteTimer();
    updateWriteCounts();

    loadAudioIndex();
    initListening();

    fillSettingsForm();
    renderRecords();
    renderMe();
    updateDataStatus();
    syncViewport();

    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.getVoices();
        window.speechSynthesis.onvoiceschanged = function () { /* 触发一次取 voice */ getEnglishVoice(); };
      } catch (e) { /* 忽略 */ }
    }

    go(state.tab);

    // 题库异步加载：缺文件也不影响页面
    loadBankScript().then(function (raw) {
      applyBank(raw);
      renderBankNotices();
      renderSpeakingTopics();
      renderSpeakingQuestion();
      renderWritingTopics();
      renderWritingQuestion();
      vocabBuildQueue();
      renderVocab();
      renderMe();
      updateDataStatus();
      if (state.bankSource === 'fallback') {
        toast('数据未就绪：没找到 data/bank.js，已启用内置示例题库', 'warn', 5000);
      } else if (state.bankSource === 'file') {
        var st = state.bank.stats;
        if (!st.speaking && !st.writing && !st.vocab) toast('data/bank.js 加载了，但没有识别到题库内容', 'warn', 4200);
      }
    });

    // 首次使用引导
    setTimeout(function () {
      if (!apiReady()) toast('第一次使用：右上角设置 → 填 API Key → 测试连接 → 保存', 'warn', 5200);
    }, 1400);
  }

  /* ---- 全局监听 ---- */
  document.addEventListener('click', onClick);
  document.addEventListener('change', onSelectChange);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKeydown);

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', syncViewport);
  }
  window.addEventListener('resize', syncViewport);
  window.addEventListener('orientationchange', function () { setTimeout(syncViewport, 260); });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }


})();


/* ===== 本地资料库：连接文件夹 / 多选音频（商品版不含版权音频） ===== */
(function () {
  'use strict';
  var DB = 'ielts_audio_lib', STORE = 'kv';
  var items = [];          // [{name, path, handle?, file?}]
  var dirHandle = null;

  /* ---------- IndexedDB ---------- */
  function openDB() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function dbSet(k, v) {
    return openDB().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(v, k);
        tx.oncomplete = res; tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function dbGet(k) {
    return openDB().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction(STORE, 'readonly').objectStore(STORE).get(k);
        q.onsuccess = function () { res(q.result); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }

  /* ---------- 工具 ---------- */
  function isAudio(n) { return /\.(mp3|m4a|wav|ogg|flac)$/i.test(n || ''); }
  function sortKey(it) {
    var s = (it.path || it.name || '').toLowerCase();
    var nums = s.match(/\d+/g) || [];
    return nums.map(function (x) { return ('000' + x).slice(-3); }).join('-') + '|' + s;
  }
  function shortName(it) {
    var p = (it.path || it.name || '').replace(/\\/g, '/').split('/');
    return p.slice(-3).join(' / ');
  }

  async function walk(dir, base, out, depth) {
    if (depth > 5) return;
    for await (var ent of dir.entries()) {
      var h = ent[1], name = ent[0];
      if (h.kind === 'file') {
        if (isAudio(name)) out.push({ name: name, path: (base ? base + '/' : '') + name, handle: h });
      } else if (h.kind === 'directory') {
        await walk(h, (base ? base + '/' : '') + name, out, depth + 1);
      }
    }
  }

  /* ---------- UI ---------- */
  var ui = null;
  function buildUI() {
    var pane = document.querySelector('[data-screen="listening"]');
    if (!pane || ui) return;
    if (pane.querySelector('#libCard')) return;
    var first = pane.querySelector('.card');
    var card = document.createElement('div');
    card.className = 'card';
    card.id = 'libCard';
    card.innerHTML =
      '<div class="card-hd"><div class="card-title">本地资料库 <span class="sub">mp3 / m4a / wav</span></div>' +
      '<div class="grow"></div><span class="badge" id="libBadge">0 段</span></div>' +
      '<div class="row" style="gap:8px;margin-top:4px">' +
      '  <button class="btn" id="libDir" style="flex:1">连接资料文件夹</button>' +
      '  <button class="btn" id="libPick" style="flex:1">选择音频文件</button>' +
      '</div>' +
      '<div class="field" style="margin-top:10px"><label for="libSel">选择一段来播放</label>' +
      '<select class="select" id="libSel"><option value="">还没有音频，先点上面的按钮</option></select></div>' +
      '<div class="hint" id="libHint">程序不含版权音频。把你的剑雅音频（或任意 mp3）选进来，就能播放、调速、回退、循环和听写。' +
      '电脑端 Chrome / Edge 可「连接资料文件夹」，只需授权一次。</div>';
    if (first && first.parentNode) {
      first.parentNode.insertBefore(card, first);
      first.style.display = 'none';
    } else {
      pane.insertBefore(card, pane.firstChild);
    }
    var note = document.getElementById('audioNote');
    if (note) note.style.display = 'none';
    var cnt = document.getElementById('audioCountBadge');
    if (cnt) cnt.textContent = '本地';

    document.getElementById('libDir').addEventListener('click', pickDir);
    document.getElementById('libPick').addEventListener('click', pickFiles);
    document.getElementById('libSel').addEventListener('change', function (e) {
      var i = Number(e.target.value);
      if (!isNaN(i) && items[i]) play(items[i]);
    });
    ui = card;
    if (!items.length) {
      var tt = document.getElementById('audioTitle');
      if (tt) tt.textContent = '选好音频后在这里播放';
      var pp = document.getElementById('audioPath');
      if (pp) pp.textContent = '—';
    }
    restoreDir();
  }

  function refresh() {
    items.sort(function (a, b) { return sortKey(a) < sortKey(b) ? -1 : 1; });
    var sel = document.getElementById('libSel');
    var badge = document.getElementById('libBadge');
    if (badge) badge.textContent = items.length + ' 段';
    if (!sel) return;
    if (!items.length) return;
    var html = '<option value="">选择一段（共 ' + items.length + ' 段）</option>';
    for (var i = 0; i < items.length; i++) {
      html += '<option value="' + i + '">' + shortName(items[i]).replace(/</g, '&lt;') + '</option>';
    }
    sel.innerHTML = html;
  }

  function hint(msg) {
    var h = document.getElementById('libHint');
    if (h) h.textContent = msg;
  }

  async function readFileOf(it) {
    if (it.file) return it.file;
    if (it.handle) return await it.handle.getFile();
    return null;
  }

  async function play(it) {
    var player = document.getElementById('player');
    if (!player) return;
    try {
      var f = await readFileOf(it);
      if (!f) return;
      if (player._libUrl) { try { URL.revokeObjectURL(player._libUrl); } catch (e) {} }
      var u = URL.createObjectURL(f);
      player._libUrl = u;
      player.src = u;
      try { player.load(); } catch (e) {}
      var t = document.getElementById('audioTitle');
      if (t) t.textContent = it.name.replace(/\.[^.]+$/, '');
      var p = document.getElementById('audioPath');
      if (p) p.textContent = shortName(it) + ' · ' + (f.size / 1048576).toFixed(1) + ' MB';
      try { var pr = player.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
      hint('正在播放：' + shortName(it));
    } catch (e) {
      hint('读取失败：' + (e && e.message ? e.message : '请重新选择文件'));
    }
  }

  /* ---------- 两种入口 ---------- */
  async function pickDir() {
    if (!window.showDirectoryPicker) {
      hint('这个浏览器不支持「连接文件夹」（手机上常见），请点右边的「选择音频文件」多选音频。');
      return;
    }
    try {
      var dir = await window.showDirectoryPicker({ mode: 'read' });
      var out = [];
      await walk(dir, '', out, 0);
      dirHandle = dir;
      items = out;
      try { await dbSet('dir', dir); } catch (e) {}
      refresh();
      hint('已连接：' + (dir.name || '资料夹') + '，找到 ' + items.length + ' 段音频。下次打开会自动记住（可能需要再点一次允许）。');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      hint('连接失败：' + (e && e.message ? e.message : '未知错误'));
    }
  }

  function pickFiles() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'audio/*';
    inp.multiple = true;
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', function () {
      var fs = Array.prototype.slice.call(inp.files || []);
      if (!fs.length) { inp.remove(); return; }
      items = fs.map(function (f) {
        var rel = f.webkitRelativePath || f.name;
        return { name: f.name, path: rel, file: f };
      });
      refresh();
      hint('已选择 ' + items.length + ' 个文件（本次有效；下次打开需要重新选择）。');
      inp.remove();
    });
    inp.click();
  }

  async function restoreDir() {
    try {
      var dir = await dbGet('dir');
      if (!dir) return;
      var perm = await dir.queryPermission({ mode: 'read' });
      if (perm === 'granted') {
        var out = [];
        await walk(dir, '', out, 0);
        items = out;
        refresh();
        hint('已恢复上次的资料夹（' + items.length + ' 段）。');
      } else {
        hint('上次连接过「' + (dir.name || '资料夹') + '」，点「连接资料文件夹」重新授权即可继续用。');
      }
    } catch (e) { /* 忽略 */ }
  }

  function boot() {
    try { buildUI(); } catch (e) { /* 忽略 */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 600); });
  else setTimeout(boot, 600);
  setTimeout(boot, 1800);
})();


/* ===== 手机浏览器提示 + 配置迁移（换浏览器不丢记录） ===== */
(function () {
  'use strict';

  /* ---------- 1. 手机 file:// 提示：固定一个浏览器 ---------- */
  function tipBar() {
    try {
      if (document.getElementById('fileTip')) return;
      var isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
      if (!isMobile) return;
      if (sessionStorage.getItem('fileTipOff') === '1') return;
      var bar = document.createElement('div');
      bar.id = 'fileTip';
      bar.style.cssText = 'display:flex;gap:10px;align-items:flex-start;padding:9px 12px;font-size:12px;line-height:1.55;' +
        'color:#cfe0ff;background:#13203a;border-bottom:1px solid #22304d';
      bar.innerHTML = '<div style="flex:1">' +
        '<b style="color:#8fb4ff">用浏览器打开时，认准一个就别换。</b><br>' +
        '夸克 / QQ / UC 都行：进去后点浏览器菜单 →「添加到桌面」，以后点桌面图标直接进，不用每次选浏览器。' +
        '<br>换浏览器会看不到之前的记录（记录存在浏览器本地）。' +
        '</div>' +
        '<button id="fileTipX" style="flex:0 0 auto;background:transparent;border:0;color:#8fb4ff;font-size:16px;padding:0 4px">×</button>';
      var top = document.querySelector('.topbar');
      if (top && top.parentNode) top.parentNode.insertBefore(bar, top.nextSibling);
      document.getElementById('fileTipX').addEventListener('click', function () {
        bar.style.display = 'none';
        try { sessionStorage.setItem('fileTipOff', '1'); } catch (e) {}
      });
    } catch (e) {}
  }

  /* ---------- 2. 设置里加「复制配置 / 粘贴配置」 ---------- */
  function cfgKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k) continue;
        if (k.indexOf('ielts') !== 0) continue;
        if (k === 'ielts_audio_lib') continue;
        out.push(k);
      }
    } catch (e) {}
    return out;
  }

  function copyCfg() {
    var data = {};
    cfgKeys().forEach(function (k) { data[k] = localStorage.getItem(k); });
    var txt = JSON.stringify({ app: 'ielts-coach', at: new Date().toISOString(), data: data });
    var done = function () { alert('已复制。\n\n在新浏览器里打开本 App → 设置 → 粘贴配置，记录和 API Key 都会回来。'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done, function () { prompt('复制下面这段：', txt); });
    } else {
      prompt('复制下面这段：', txt);
    }
  }

  function pasteCfg() {
    var txt = prompt('把刚才复制的配置粘贴到这里：');
    if (!txt) return;
    try {
      var obj = JSON.parse(txt);
      if (!obj || !obj.data) throw new Error('bad');
      var n = 0;
      Object.keys(obj.data).forEach(function (k) {
        if (k.indexOf('ielts') !== 0) return;
        localStorage.setItem(k, obj.data[k]);
        n++;
      });
      alert('已恢复 ' + n + ' 项设置和记录，页面会重新加载。');
      location.reload();
    } catch (e) {
      alert('格式不对，粘贴失败。');
    }
  }

  function injectCfg() {
    var body = document.querySelector('#settingsSheet .sheet-body');
    if (!body || document.getElementById('cfgTools')) return;
    var box = document.createElement('div');
    box.id = 'cfgTools';
    box.innerHTML =
      '<div class="section-title">换浏览器 / 换设备</div>' +
      '<div class="row" style="gap:8px">' +
      '  <button class="btn" id="cfgCopy" style="flex:1" type="button">复制本机配置</button>' +
      '  <button class="btn" id="cfgPaste" style="flex:1" type="button">粘贴配置</button>' +
      '</div>' +
      '<div class="hint" style="margin-top:8px">换浏览器会看不到旧记录（记录存在浏览器本地）。' +
      '先点「复制本机配置」，在新浏览器打开本 App，再点「粘贴配置」，API Key、记录、监督数据都会回来。</div>';
    body.appendChild(box);
    document.getElementById('cfgCopy').addEventListener('click', copyCfg);
    document.getElementById('cfgPaste').addEventListener('click', pasteCfg);
  }

  function boot() {
    try { tipBar(); } catch (e) {}
    try { injectCfg(); } catch (e) {}
    // 设置面板可能是后渲染的，隔一会儿再试一次
    setTimeout(function () { try { injectCfg(); } catch (e) {} }, 1500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 500); });
  else setTimeout(boot, 500);
})();

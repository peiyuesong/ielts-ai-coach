/* =============================================================================
 * IELTS 陪练 · core.js
 * 纯函数层（不接触 DOM），浏览器挂到 window.Core，Node 下可直接 require 测试。
 * 内容：URL 规范化 / 请求体构造 / 上下文截断 / SSE 解析 / SM-2 / 银行数据归一化
 *       Markdown 渲染 / 字数统计 / 错误映射 / 音频路径编码
 * ========================================================================== */
var Core = (function () {
  'use strict';

  /* ------------------------------------------------------------ 0. 小工具 */

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function num(v, dflt) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : dflt;
  }

  function clamp(v, min, max) {
    v = num(v, min);
    return Math.min(max, Math.max(min, v));
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function safeJSONParse(text, fallback) {
    if (typeof text !== 'string') return fallback;
    try { return JSON.parse(text); } catch (e) { return fallback; }
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function firstString() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (isNum(v)) return String(v);
    }
    return '';
  }

  /* ------------------------------------------------------------ 1. 格式化 */

  /** 秒 → mm:ss（负数按 0 处理） */
  function formatClock(sec) {
    var s = Math.max(0, Math.round(num(sec, 0)));
    var m = Math.floor(s / 60);
    return pad2(m) + ':' + pad2(s % 60);
  }

  /** 时间戳 → 2026-12-04 18:20 */
  function formatDate(ts) {
    var d = new Date(isNum(ts) ? ts : Date.now());
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function formatBytes(n) {
    var b = num(n, 0);
    if (!b) return '';
    if (b >= 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
    return Math.round(b / 1024) + ' KB';
  }

  /* ------------------------------------------------------- 2. API 请求构造 */

  /**
   * 规范化 Base URL：
   *  - 去空格、去末尾斜杠、去掉误粘贴的 /chat/completions
   *  - 没有协议时补 https://
   *  - 只有域名（没有路径）时补 /v1
   */
  function normalizeBaseUrl(url) {
    var u = String(url == null ? '' : url).replace(/\s+/g, '').trim();
    if (!u) u = 'https://api.deepseek.com/v1';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/chat\/completions$/i, '');
    u = u.replace(/\/+$/, '');
    var rest = u.replace(/^https?:\/\//i, '');
    if (rest.indexOf('/') === -1) u += '/v1';
    return u;
  }

  /**
   * 构造 OpenAI 兼容的 chat/completions 请求
   * @returns {{url:string, method:string, headers:Object, body:Object}}
   */
  function buildChatRequest(opts) {
    opts = opts || {};
    var base = normalizeBaseUrl(opts.baseUrl);
    var body = {
      model: String(opts.model || 'deepseek-chat').trim(),
      messages: Array.isArray(opts.messages) ? opts.messages.slice() : [],
      temperature: isNum(opts.temperature) ? opts.temperature : num(opts.temperature, 0.7),
      stream: opts.stream !== false
    };
    if (isNum(opts.maxTokens) && opts.maxTokens > 0) body.max_tokens = Math.round(opts.maxTokens);
    var headers = { 'Content-Type': 'application/json' };
    var key = String(opts.key == null ? '' : opts.key).trim();
    if (key) headers.Authorization = 'Bearer ' + key;
    return {
      url: base + '/chat/completions',
      method: 'POST',
      headers: headers,
      body: body
    };
  }

  /** 最近 maxTurns 轮（1 轮 = user + assistant），system 置顶，超长自动截断 */
  function buildChatMessages(history, systemPrompt, maxTurns) {
    var turns = isNum(maxTurns) && maxTurns > 0 ? Math.floor(maxTurns) : 12;
    var clean = [];
    (Array.isArray(history) ? history : []).forEach(function (m) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) return;
      var c = typeof m.content === 'string' ? m.content : '';
      if (!c.trim()) return;
      clean.push({ role: m.role, content: c });
    });

    var max = turns * 2;
    if (clean.length > max) clean = clean.slice(clean.length - max);
    while (clean.length && clean[0].role !== 'user') clean.shift(); // 不留下孤立的 assistant

    // 相邻同角色合并（部分接口不接受连续同角色）
    var merged = [];
    clean.forEach(function (m) {
      var last = merged[merged.length - 1];
      if (last && last.role === m.role) last.content += '\n\n' + m.content;
      else merged.push({ role: m.role, content: m.content });
    });

    // 字符预算兜底：约 24000 字符，从最旧的一轮开始丢
    var budget = 24000;
    function totalChars() {
      return merged.reduce(function (n, m) { return n + m.content.length; }, 0);
    }
    while (merged.length > 0 && totalChars() > budget && merged.length > 2) {
      merged.shift();               // 丢一条
      if (merged.length && merged[0].role === 'assistant') merged.shift(); // 保证以 user 开头
    }

    var out = [];
    if (systemPrompt) out.push({ role: 'system', content: String(systemPrompt) });
    return out.concat(merged);
  }

  function truncateHistory(history, maxTurns) {
    return buildChatMessages(history, '', maxTurns).filter(function (m) { return m.role !== 'system'; });
  }

  /* ------------------------------------------------------- 3. SSE 解析 */

  function contentToString(v) {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) {
      return v.map(function (p) {
        if (typeof p === 'string') return p;
        if (p && typeof p.text === 'string') return p.text;
        return '';
      }).join('');
    }
    return '';
  }

  function extractDelta(json) {
    var out = { content: '', finishReason: null, role: null };
    if (!json || typeof json !== 'object') return out;
    var choices = json.choices;
    if (!Array.isArray(choices) || !choices.length) return out;
    var c = choices[0] || {};
    out.finishReason = c.finish_reason || null;
    if (c.delta && typeof c.delta === 'object') {
      out.role = c.delta.role || null;
      out.content = contentToString(c.delta.content);
    }
    // 少数网关会把非流式结果混在流里
    if (!out.content && c.message) out.content = contentToString(c.message.content);
    return out;
  }

  /**
   * 增量 SSE 解析器：
   *   var p = createSSEParser();
   *   p.feed('data: {"choices":[{"delta":{"content":"你"}}]}\n') -> {contents:['你'], done:false}
   * 支持：跨 chunk 半行、CRLF、一行多个事件、注释行、[DONE]、坏 JSON 容错。
   */
  function createSSEParser() {
    var buf = '';
    var finished = false;
    var errors = [];
    var finishReason = null;

    function handleLine(line) {
      var res = { contents: [], done: false };
      if (!line) return res;
      if (line.charAt(0) === ':') return res;                 // 心跳注释
      if (line.slice(0, 5) !== 'data:') return res;           // event: / id: / retry: 忽略
      var payload = line.slice(5).trim();
      if (!payload) return res;
      if (payload === '[DONE]') { finished = true; res.done = true; return res; }
      var json = safeJSONParse(payload, null);
      if (!json) { errors.push('bad-json: ' + payload.slice(0, 80)); return res; }
      if (json.error) {
        var msg = (json.error && (json.error.message || json.error.msg)) || (typeof json.error === 'string' ? json.error : '');
        errors.push('api-error: ' + (msg || 'unknown'));
        return res;
      }
      var d = extractDelta(json);
      if (d.finishReason) finishReason = d.finishReason;
      if (d.content) res.contents.push(d.content);
      return res;
    }

    return {
      feed: function (chunk) {
        var out = { contents: [], done: false };
        if (finished) { out.done = true; return out; }
        buf += (chunk == null ? '' : String(chunk));
        var idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          var line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
          var r = handleLine(line);
          if (r.contents.length) out.contents = out.contents.concat(r.contents);
          if (r.done) { out.done = true; finished = true; return out; }
        }
        return out;
      },
      /** 处理还剩在缓冲区里、没有换行结尾的最后一行 */
      flush: function () {
        var out = { contents: [], done: false };
        if (finished) { out.done = true; return out; }
        if (buf) {
          var line = buf.replace(/\r$/, '');
          buf = '';
          var r = handleLine(line);
          if (r.contents.length) out.contents = out.contents.concat(r.contents);
          if (r.done) { out.done = true; finished = true; }
        }
        return out;
      },
      get done() { return finished; },
      get errors() { return errors.slice(); },
      get finishReason() { return finishReason; }
    };
  }

  /** 非流式响应里取正文 */
  function extractChatContent(json) {
    if (!json || typeof json !== 'object') return '';
    var choices = json.choices;
    if (!Array.isArray(choices) || !choices.length) return '';
    var c = choices[0] || {};
    if (c.message) return contentToString(c.message.content);
    if (typeof c.text === 'string') return c.text;
    return '';
  }

  /** 把完整 SSE 文本一次性吃掉（非流式兜底/测试用） */
  function collectSSE(text) {
    var p = createSSEParser();
    var a = p.feed(text);
    var b = p.flush();
    return { content: a.contents.concat(b.contents).join(''), done: a.done || b.done, errors: p.errors };
  }

  /* ------------------------------------------------------------ 4. SM-2 */

  var DAY = 24 * 60 * 60 * 1000;

  /**
   * 简化版 SM-2。
   * quality: 0–5（界面上 忘了=0 / 模糊=3 / 记得=5）
   * 返回新的 {ease, interval(天), reps, lapses, due(时间戳), lastReviewed, lastQuality}
   */
  function sm2Update(card, quality, now) {
    card = card || {};
    now = isNum(now) ? now : Date.now();
    var q = clamp(Math.round(num(quality, 0)), 0, 5);
    var ease = clamp(num(card.ease, 2.5), 1.3, 2.8);
    var interval = Math.max(0, Math.round(num(card.interval, 0)));
    var reps = Math.max(0, Math.round(num(card.reps, 0)));
    var lapses = Math.max(0, Math.round(num(card.lapses, 0)));
    var prev = interval;

    if (q < 3) {
      // 忘了：重新排队，明天再来
      reps = 0;
      lapses += 1;
      interval = 1;
    } else {
      reps += 1;
      if (reps === 1) interval = 1;
      else if (reps === 2) interval = 3;
      else interval = Math.max(prev + 1, Math.round(prev * ease));
      if (q === 3 && reps >= 3) interval = Math.max(prev + 1, Math.round(interval * 0.6)); // 模糊：涨幅收窄
    }

    // SM-2 的 ease 公式：q=5 +0.1 / q=4 不变 / q=3 -0.14 / q<3 明显下降
    ease = ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
    ease = Math.round(clamp(ease, 1.3, 2.8) * 100) / 100;

    return {
      ease: ease,
      interval: interval,
      reps: reps,
      lapses: lapses,
      due: now + interval * DAY,
      lastReviewed: now,
      lastQuality: q
    };
  }

  function isDue(card, now) {
    now = isNum(now) ? now : Date.now();
    if (!card) return true;
    var due = num(card.due, 0);
    return !due || due <= now;
  }

  function sortByDue(list, now) {
    now = isNum(now) ? now : Date.now();
    return (Array.isArray(list) ? list.slice() : []).sort(function (a, b) {
      var da = a && isNum(a.due) ? a.due : 0;
      var db = b && isNum(b.due) ? b.due : 0;
      if (da === db) return 0;
      return da - db;
    });
  }

  /* ------------------------------------------------- 5. BANK 数据归一化 */

  function toPart(v) {
    if (isNum(v)) {
      var n = Math.round(v);
      return n >= 1 && n <= 3 ? n : 0;
    }
    var m = /[1-3]/.exec(String(v == null ? '' : v));
    return m ? parseInt(m[0], 10) : 0;
  }

  function toTask(v) {
    if (isNum(v)) {
      var n = Math.round(v);
      return n === 1 || n === 2 ? n : 0;
    }
    var m = /[12]/.exec(String(v == null ? '' : v));
    return m ? parseInt(m[0], 10) : 0;
  }

  function asArray(v) { return Array.isArray(v) ? v : (v == null ? [] : [v]); }

  function pickString(obj) {
    if (!obj || typeof obj !== 'object') return '';
    return firstString(
      obj.text, obj.q, obj.question, obj.prompt, obj.title, obj.content, obj.en
    );
  }

  function normCueCard(v, fallbackTitle) {
    if (!v) return null;
    if (typeof v === 'string') return { title: fallbackTitle || '', prompt: v, points: [] };
    if (typeof v !== 'object') return null;
    var points = [];
    var rawPts = v.points || v.bullets || v.items || v.ideas || [];
    asArray(rawPts).forEach(function (p) {
      if (typeof p === 'string' && p.trim()) points.push(p.trim());
      else if (p && typeof p === 'object') {
        var s = firstString(p.text, p.point, p.content, p.title);
        if (s) points.push(s);
      }
    });
    var prompt = firstString(v.prompt, v.describe, v.text, v.title, v.card, v.question);
    if (!prompt && !points.length) return null;
    return { title: fallbackTitle || firstString(v.title), prompt: prompt, points: points };
  }

  function normSpeakingItem(it, forcedPart, idx) {
    if (it == null) return null;
    if (typeof it === 'string') {
      return { id: 'sp_' + (forcedPart || 1) + '_' + idx, part: forcedPart || 1, topic: 'Topic ' + (idx + 1), category: '', questions: [it.trim()], cueCard: null };
    }
    if (typeof it !== 'object') return null;

    var part = forcedPart || toPart(it.part != null ? it.part : (it.partNo != null ? it.partNo : it.section));
    if (!part) part = 1;

    var rawTopic = firstString(it.topic, it.name, it.theme, it.category);
    var rawTitle = firstString(it.title);

    // 题目：兼容 questions / question / q / prompts
    var questions = [];
    var rawQ = it.questions != null ? it.questions
      : (it.question != null ? it.question : (it.q != null ? it.q : it.prompts));
    asArray(rawQ).forEach(function (q) {
      if (typeof q === 'string' && q.trim()) questions.push(q.trim());
      else if (q && typeof q === 'object') {
        var s = pickString(q);
        if (s) questions.push(s);
      }
    });

    // Cue card：兼容 cueCard / cue / card，以及「title + points」的平铺写法
    var cue = normCueCard(it.cueCard, rawTitle || rawTopic) ||
      normCueCard(it.cue, rawTitle || rawTopic) ||
      normCueCard(it.card, rawTitle || rawTopic);
    if (!cue && part === 2) {
      var prompt = firstString(it.title, it.prompt, it.describe, it.cueCardPrompt);
      var points = [];
      var rawPts = it.points != null ? it.points : (it.bullets != null ? it.bullets : it.ideas);
      asArray(rawPts).forEach(function (p) {
        if (typeof p === 'string' && p.trim()) points.push(p.trim());
        else if (p && typeof p === 'object') {
          var s2 = firstString(p.text, p.point, p.content);
          if (s2) points.push(s2);
        }
      });
      if (prompt || points.length) cue = { title: rawTitle || rawTopic || '', prompt: prompt, points: points };
    }

    // Part 2 用 cue card 题面做显示名，原 topic（People/Places…）作为分类
    var topic = part === 2
      ? ((cue && cue.prompt) ? cue.prompt : (rawTitle || rawTopic))
      : (rawTopic || rawTitle);
    if (!topic) topic = 'Topic ' + (idx + 1);
    var category = part === 2 ? rawTopic : '';

    if (!questions.length && cue && part !== 2 && cue.prompt) questions.push(cue.prompt);
    if (!questions.length && typeof it.describe === 'string' && part !== 2) questions.push(it.describe);

    if (!questions.length && !cue) return null;
    return {
      id: firstString(it.id) || ('sp_' + part + '_' + idx),
      part: part,
      topic: topic,
      category: category,
      questions: questions,
      cueCard: cue
    };
  }

  function normWritingItem(it, forcedTask, idx) {
    if (it == null) return null;
    if (typeof it === 'string') {
      return { id: 'wr_' + (forcedTask || 2) + '_' + idx, task: forcedTask || 2, title: it.slice(0, 34), prompt: it.trim(), type: '', topic: '' };
    }
    if (typeof it !== 'object') return null;
    var task = forcedTask || toTask(it.task != null ? it.task : (it.taskNo != null ? it.taskNo : it.part));
    if (!task) task = 2;

    // 题目正文：题目字段优先，其次 q（本题库 Task 2 用 q），最后才用 title/topic
    var prompt = firstString(it.prompt, it.question, it.q, it.text, it.statement, it.description, it.title);
    if (!prompt) prompt = firstString(it.topic);
    if (!prompt) return null;

    var type = firstString(it.type, it.chartType, it.kind);
    var topic = firstString(it.topic);
    var title = firstString(it.title);
    if (!title) {
      var shortPrompt = prompt.length > 30 ? prompt.slice(0, 30) + '…' : prompt;
      title = topic ? (topic + ' · ' + shortPrompt) : (type ? (type + ' · ' + shortPrompt) : shortPrompt);
    }

    return {
      id: firstString(it.id) || ('wr_' + task + '_' + idx),
      task: task,
      title: title,
      prompt: prompt,
      type: type,
      topic: topic
    };
  }

  function normVocabItem(it, key) {
    if (it == null) return null;
    if (typeof it === 'string') {
      return { word: it.trim(), phonetic: '', meaning: '', collocations: [], example: '', exampleZh: '', pos: '', tag: '' };
    }
    if (typeof it !== 'object') return null;
    var word = firstString(it.word, it.w, it.term, it.headword, it.text, it.name, key);
    if (!word) return null;
    var meaning = firstString(it.meaning, it.meaningZh, it.zh, it.cn, it.definition, it.translation, it.def);
    var phonetic = firstString(it.phonetic, it.ph, it.ipa, it.pron, it.phonetics, it.pronunciation, it.uk);
    var pos = firstString(it.pos, it.partOfSpeech, it.part_of_speech);
    var tag = firstString(it.tag);
    if (!tag && Array.isArray(it.tags)) tag = it.tags.join(' · ');
    var coll = [];
    var rawColl = it.collocations != null ? it.collocations
      : (it.collocation != null ? it.collocation : (it.col != null ? it.col : it.phrases));
    if (typeof rawColl === 'string') {
      rawColl.split(/[;；\n]/).forEach(function (s) { if (s.trim()) coll.push(s.trim()); });
    } else {
      asArray(rawColl).forEach(function (c) {
        if (typeof c === 'string' && c.trim()) coll.push(c.trim());
        else if (c && typeof c === 'object') {
          var s = firstString(c.text, c.collocation, c.phrase, c.en);
          if (s) coll.push(s);
        }
      });
    }
    return {
      word: word,
      phonetic: phonetic,
      meaning: meaning,
      collocations: coll,
      example: firstString(it.example, it.ex, it.sentence, it.exampleEn, it.en),
      exampleZh: firstString(it.exampleZh, it.exCn, it.zhExample, it.exampleCn, it.translationExample, it.example_cn),
      pos: pos,
      tag: tag
    };
  }

  function dedupe(list, keyFn) {
    var seen = Object.create(null);
    return list.filter(function (x) {
      var k = keyFn(x);
      if (!k || seen[k]) return false;
      seen[k] = true;
      return true;
    });
  }

  /**
   * 把第三方生成的 BANK 归一化成界面固定要用的结构。
   * 容忍：array / {part1:[]} / {parts:{1:[]}} / {words:[]} / 以单词为 key 的对象 等写法。
   */
  function normalizeBank(raw) {
    var bank = raw && typeof raw === 'object' ? raw : {};
    var speaking = { 1: [], 2: [], 3: [] };
    var writing = { 1: [], 2: [] };
    var vocab = [];

    var SKIP_KEYS = { meta: 1, total: 1, count: 1, version: 1, description: 1, source: 1, updated: 1, generatedAt: 1 };

    function hasArrayValue(obj) {
      if (!obj || typeof obj !== 'object') return false;
      var keys = Object.keys(obj);
      for (var i = 0; i < keys.length; i++) if (Array.isArray(obj[keys[i]])) return true;
      return false;
    }

    /* --- speaking --- */
    var sp = bank.speaking != null ? bank.speaking : (bank.speakingTopics != null ? bank.speakingTopics : bank.oral);
    var spCandidates = [];

    function looksLikeSpeakingItem(v) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
      if (v.topic || v.questions || v.q || v.cueCard || v.describe) return true;
      if (v.title && (v.points || v.q)) return true;
      if ((v.title || v.name) && !hasArrayValue(v)) return true;
      return false;
    }

    function collectSpeaking(val, forcedPart, depth) {
      if (val == null || depth > 4) return;
      if (Array.isArray(val)) {
        val.forEach(function (it, i) {
          if (it && typeof it === 'object' && !Array.isArray(it) && !looksLikeSpeakingItem(it) && hasArrayValue(it)) {
            collectSpeaking(it, forcedPart, depth + 1);
          } else {
            spCandidates.push({ item: it, part: forcedPart, idx: i });
          }
        });
        return;
      }
      if (typeof val !== 'object') return;
      if (looksLikeSpeakingItem(val)) {
        spCandidates.push({ item: val, part: forcedPart, idx: spCandidates.length });
        return;
      }
      Object.keys(val).forEach(function (k) {
        if (SKIP_KEYS[k]) return;
        collectSpeaking(val[k], forcedPart || toPart(k), depth + 1);
      });
    }
    collectSpeaking(sp, 0, 0);

    var spList = [];
    spCandidates.forEach(function (c, i) {
      var item = normSpeakingItem(c.item, c.part, i);
      if (item) spList.push(item);
    });

    // 本题库 part1/part3 是「一题一条」，这里按 topic 合并成一个话题 + 多道题
    var spGrouped = [];
    var spIndex = Object.create(null);
    spList.forEach(function (item) {
      var key = item.part + '|' + (item.part === 2 ? (item.category + '|' + item.topic) : item.topic.toLowerCase());
      var target = spIndex[key];
      if (!target) {
        spIndex[key] = item;
        spGrouped.push(item);
        return;
      }
      item.questions.forEach(function (q) {
        if (target.questions.indexOf(q) === -1) target.questions.push(q);
      });
      if (!target.cueCard && item.cueCard) target.cueCard = item.cueCard;
    });
    spList = spGrouped;
    spList.forEach(function (item) { speaking[item.part].push(item); });

    /* --- writing --- */
    var wr = bank.writing != null ? bank.writing : (bank.writingTopics != null ? bank.writingTopics : bank.essay);
    var wrCandidates = [];

    function looksLikeWritingItem(v) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
      if (v.prompt || v.question || v.q || v.text || v.description || v.statement) return true;
      if (v.title && !hasArrayValue(v)) return true;
      return false;
    }

    function collectWriting(val, forcedTask, depth) {
      if (val == null || depth > 4) return;
      if (Array.isArray(val)) {
        val.forEach(function (it, i) {
          if (it && typeof it === 'object' && !Array.isArray(it) && !looksLikeWritingItem(it) && hasArrayValue(it)) {
            collectWriting(it, forcedTask, depth + 1);
          } else {
            wrCandidates.push({ item: it, task: forcedTask, idx: i });
          }
        });
        return;
      }
      if (typeof val !== 'object') return;
      if (looksLikeWritingItem(val)) {
        wrCandidates.push({ item: val, task: forcedTask, idx: wrCandidates.length });
        return;
      }
      Object.keys(val).forEach(function (k) {
        if (SKIP_KEYS[k]) return;
        collectWriting(val[k], forcedTask || toTask(k), depth + 1);
      });
    }
    collectWriting(wr, 0, 0);

    var wrList = [];
    wrCandidates.forEach(function (c, i) {
      var item = normWritingItem(c.item, c.task, i);
      if (item) wrList.push(item);
    });
    wrList = dedupe(wrList, function (x) { return x.task + '|' + x.prompt.slice(0, 50); });
    wrList.forEach(function (item) { writing[item.task].push(item); });

    /* --- vocab --- */
    var vc = bank.vocab != null ? bank.vocab : (bank.vocabulary != null ? bank.vocabulary : bank.words);
    var vcItems = [];

    function looksLikeVocabItem(v) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
      return !!(v.word || v.w || v.term || v.headword || v.meaning || v.cn || v.definition || v.phonetic || v.ph);
    }

    function collectVocab(val, keyHint, depth) {
      if (val == null || depth > 4) return;
      if (Array.isArray(val)) {
        val.forEach(function (it) { vcItems.push(normVocabItem(it, '')); });
        return;
      }
      if (typeof val !== 'object') return;
      if (looksLikeVocabItem(val)) { vcItems.push(normVocabItem(val, keyHint)); return; }
      Object.keys(val).forEach(function (k) {
        if (SKIP_KEYS[k]) return;
        var v = val[k];
        if (Array.isArray(v)) {
          v.forEach(function (it) { vcItems.push(normVocabItem(it, '')); });
        } else if (v && typeof v === 'object') {
          if (looksLikeVocabItem(v)) vcItems.push(normVocabItem(v, k));
          else collectVocab(v, k, depth + 1);
        }
      });
    }
    collectVocab(vc, '', 0);

    vocab = dedupe(vcItems.filter(Boolean), function (x) { return x.word.toLowerCase(); });

    var stats = {
      speaking: spList.length,
      speakingByPart: { 1: speaking[1].length, 2: speaking[2].length, 3: speaking[3].length },
      writing: wrList.length,
      writingByTask: { 1: writing[1].length, 2: writing[2].length },
      vocab: vocab.length
    };

    return { speaking: speaking, writing: writing, vocab: vocab, stats: stats };
  }

  /* -------------------------------------------------------- 6. Markdown */

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function inline(text) {
    var s = escapeHtml(text);
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/\n/g, '<br>');
    return s;
  }

  function splitTableRow(line) {
    var s = String(line).trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }

  var TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

  /** 轻量 Markdown → HTML；先整体转义，只输出白名单标签（防 XSS） */
  function renderMarkdown(src) {
    var text = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    var lines = text.split('\n');
    var out = [];
    var para = [];
    var listType = null;
    var i = 0;

    function flushPara() {
      if (para.length) { out.push('<p>' + inline(para.join('\n')) + '</p>'); para = []; }
    }
    function closeList() {
      if (listType) { out.push('</' + listType + '>'); listType = null; }
    }
    function flushAll() { flushPara(); closeList(); }

    while (i < lines.length) {
      var line = lines[i];

      // 代码块
      if (/^\s*```/.test(line)) {
        flushAll();
        i++;
        var code = [];
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
        i++; // 跳过结束围栏
        out.push('<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>');
        continue;
      }

      // 表格
      if (line.indexOf('|') !== -1 && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
        flushAll();
        var head = splitTableRow(line);
        var aligns = splitTableRow(lines[i + 1]).map(function (c) {
          var l = c.charAt(0) === ':';
          var r = c.charAt(c.length - 1) === ':';
          if (l && r) return 'center';
          if (r) return 'right';
          return 'left';
        });
        i += 2;
        var body = [];
        while (i < lines.length && lines[i].indexOf('|') !== -1 && lines[i].trim()) {
          body.push(splitTableRow(lines[i]));
          i++;
        }
        var html = '<div class="table-wrap"><table><thead><tr>';
        head.forEach(function (h, ci) {
          html += '<th style="text-align:' + (aligns[ci] || 'left') + '">' + inline(h) + '</th>';
        });
        html += '</tr></thead><tbody>';
        body.forEach(function (row) {
          html += '<tr>';
          for (var ci2 = 0; ci2 < head.length; ci2++) {
            html += '<td style="text-align:' + (aligns[ci2] || 'left') + '">' + inline(row[ci2] || '') + '</td>';
          }
          html += '</tr>';
        });
        html += '</tbody></table></div>';
        out.push(html);
        continue;
      }

      // 空行
      if (!line.trim()) { flushAll(); i++; continue; }

      // 分隔线
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flushAll(); out.push('<hr>'); i++; continue; }

      // 标题
      var hm = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
      if (hm) {
        flushAll();
        var lvl = hm[1].length;
        out.push('<h' + lvl + '>' + inline(hm[2].trim()) + '</h' + lvl + '>');
        i++;
        continue;
      }

      // 引用
      if (/^\s{0,3}>/.test(line)) {
        flushAll();
        var quoted = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
          quoted.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + inline(quoted.join('\n')) + '</blockquote>');
        continue;
      }

      // 无序列表
      var um = /^\s{0,3}[-*+]\s+(.*)$/.exec(line);
      if (um) {
        flushPara();
        if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul'; }
        out.push('<li>' + inline(um[1]) + '</li>');
        i++;
        continue;
      }

      // 有序列表
      var om = /^\s{0,3}(\d{1,3})[.)]\s+(.*)$/.exec(line);
      if (om) {
        flushPara();
        if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol'; }
        out.push('<li>' + inline(om[2]) + '</li>');
        i++;
        continue;
      }

      // 普通段落
      closeList();
      para.push(line);
      i++;
    }
    flushAll();
    return out.join('');
  }

  /** 去掉 Markdown 标记，用于 TTS 朗读 */
  function stripMarkdown(src) {
    return String(src == null ? '' : src)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d{1,3}[.)]\s+/gm, '')
      .replace(/\*\*([^*]*)\*\*/g, '$1')
      .replace(/_{1,2}([^_]+)_{1,2}/g, '$1')
      .replace(/\*([^*\n]*)\*/g, '$1')
      .replace(/~~([^~]*)~~/g, '$1')
      .replace(/\|/g, ' ')
      .replace(/^\s*[-: ]{3,}\s*$/gm, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /* --------------------------------------------------------- 7. 字数统计 */

  /** 英文词数（连字符算一个词，纯符号不计） */
  function countWords(text) {
    var t = String(text == null ? '' : text).replace(/[\u2018\u2019]/g, "'");
    var tokens = t.split(/\s+/);
    var n = 0;
    for (var i = 0; i < tokens.length; i++) {
      if (/[A-Za-z0-9\u00C0-\u024F]/.test(tokens[i])) n++;
    }
    return n;
  }

  /** 从 AI 反馈里尽量抽出总分（找不到返回 ''） */
  function extractScore(text) {
    var s = String(text == null ? '' : text);
    var patterns = [
      /(?:总分|总成绩|总评|Overall(?:\s*Band)?)\s*[:：]?\s*([0-9](?:\.[05])?)/i,
      /(?:预估|估计)\s*(?:总分|分数)?\s*[:：]\s*([0-9](?:\.[05])?)/i
    ];
    for (var i = 0; i < patterns.length; i++) {
      var m = patterns[i].exec(s);
      if (m) return m[1];
    }
    return '';
  }

  /* --------------------------------------------------------- 8. 错误映射 */

  function extractErrorDetail(bodyText) {
    if (!bodyText) return '';
    var s = String(bodyText).trim();
    var json = safeJSONParse(s, null);
    if (json) {
      var msg = (json.error && (json.error.message || json.error.msg || json.error.type)) ||
        json.message || json.msg || '';
      if (typeof msg === 'string' && msg) return msg.slice(0, 200);
    }
    if (/^\s*</.test(s)) return ''; // HTML 错误页不展示
    return s.slice(0, 200);
  }

  /** HTTP 状态 / 网络错误 → 中文友好提示 */
  function classifyError(status, bodyText) {
    var detail = extractErrorDetail(bodyText);
    var suffix = detail ? '（服务器原文：' + detail + '）' : '';
    var st = num(status, 0);
    var title = '请求失败';
    var message = '未知错误' + suffix;
    var retryable = false;

    if (st === 401) { title = 'API Key 无效'; message = 'Key 错误或已失效，请到设置里核对（注意不要多复制空格）' + suffix; }
    else if (st === 402) { title = '账户余额不足'; message = '请先到服务商后台充值后再试' + suffix; }
    else if (st === 403) { title = '没有访问权限'; message = 'Key 没有该模型的权限，或账号被限制' + suffix; }
    else if (st === 404) { title = '接口或模型不存在'; message = '检查 Base URL 是否要带 /v1、模型名是否拼错' + suffix; retryable = true; }
    else if (st === 413) { title = '内容太长'; message = '作文或对话超出模型上下文，请分段提交' + suffix; }
    else if (st === 422) { title = '参数不被接受'; message = '可能是模型不支持当前参数（如 temperature），换个模型试试' + suffix; }
    else if (st === 429) { title = '请求太频繁或被限流'; message = '等 10–30 秒再试，或到后台看看是否超了配额' + suffix; retryable = true; }
    else if (st === 408 || st === 504) { title = '请求超时'; message = '网络慢或服务端排队，稍后重试' + suffix; retryable = true; }
    else if (st >= 500) { title = '服务端出错'; message = '服务商临时故障（' + st + '），稍等再试' + suffix; retryable = true; }
    else if (st === 0) { title = '网络不通'; message = '连不上 API：检查网络、Base URL 是否写错；如果是 http 页面调用 https 接口一般没问题，反过来可能被浏览器拦截。' + suffix; retryable = true; }
    else if (st === -1) { title = '等待超时'; message = '60 秒没有收到新数据，已自动停止。可直接重试。' + suffix; retryable = true; }
    else if (st === -2) { title = '响应不是合法流'; message = '接口可能不支持流式输出，去设置打开「非流式」再试' + suffix; retryable = true; }

    return { title: title, message: message, status: st, retryable: retryable, detail: detail };
  }

  function httpError(status, bodyText) {
    var info = classifyError(status, bodyText);
    var err = new Error(info.title + '：' + info.message);
    err.friendly = info;
    err.status = info.status;
    return err;
  }

  /* ------------------------------------------------------- 9. 音频路径 */

  /** 中文/空格路径 → 合法 URL（保留 ../ 和 /） */
  function encodeAudioPath(p) {
    var s = String(p == null ? '' : p);
    if (!s) return '';
    var encoded;
    try { encoded = encodeURI(s); } catch (e) { encoded = s; }
    return encoded.replace(/#/g, '%23').replace(/\?/g, '%3F');
  }

  /* ----------------------------------------------------------- 10. 导出 */

  return {
    // 工具
    isNum: isNum, num: num, clamp: clamp, safeJSONParse: safeJSONParse, uid: uid,
    formatClock: formatClock, formatDate: formatDate, formatBytes: formatBytes,
    // API
    normalizeBaseUrl: normalizeBaseUrl,
    buildChatRequest: buildChatRequest,
    buildChatMessages: buildChatMessages,
    truncateHistory: truncateHistory,
    // SSE
    createSSEParser: createSSEParser,
    collectSSE: collectSSE,
    extractChatContent: extractChatContent,
    extractDelta: extractDelta,
    // SRS
    sm2Update: sm2Update,
    isDue: isDue,
    sortByDue: sortByDue,
    DAY: DAY,
    // 数据
    normalizeBank: normalizeBank,
    // Markdown / 文本
    escapeHtml: escapeHtml,
    renderMarkdown: renderMarkdown,
    stripMarkdown: stripMarkdown,
    countWords: countWords,
    extractScore: extractScore,
    // 错误
    classifyError: classifyError,
    httpError: httpError,
    // 音频
    encodeAudioPath: encodeAudioPath
  };
})();

if (typeof window !== 'undefined') window.Core = Core;
if (typeof module !== 'undefined' && module.exports) module.exports = Core;

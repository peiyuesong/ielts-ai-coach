/* ============================================================
 * supervision.js —— 学习监督（原生版，和 App 同一套设计语言）
 * 目标 / 考试倒计时 / 连续打卡 / 今日任务 / 番茄钟 /
 * 双周模考（自动折算雅思分）/ 错题统计 / 成就 / 设置
 * 数据：localStorage['ielts_sup_v1']
 * ============================================================ */
(function () {
  'use strict';

  var KEY = 'ielts_sup_v1';
  var BAND_L = [[39, 9], [37, 8.5], [35, 8], [32, 7.5], [30, 7], [26, 6.5], [23, 6], [18, 5.5], [16, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [0, 2]];
  var BAND_R = [[39, 9], [37, 8.5], [35, 8], [33, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5], [15, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [0, 2]];
  var L_TYPES = ['拼写错', '单复数', '数字/日期', '同替没反应', '连读吞音', '走神漏听', '词性/语法', '过度纠结'];
  var R_TYPES = ['TFNG', 'Heading', 'Matching', '填空', '选择', '段落信息', '时间不够', '同替没看出'];
  var ACH = [
    ['first', '🌱', '迈出第一步', '完成第一条任务'],
    ['s3', '🔥', '连续 3 天', '连续打卡 3 天'],
    ['s7', '⚡', '连续 7 天', '连续打卡 7 天'],
    ['s14', '🏅', '连续 14 天', '连续打卡两周'],
    ['f60', '⏱', '专注 60 分钟', '单日专注满 60 分钟'],
    ['t20', '✅', '完成任务 20 条', '累计完成 20 条任务'],
    ['m1', '📝', '第一次模考', '记录一次双周模考'],
    ['m65', '🎯', '模考 6.5', '总分达到 6.5'],
    ['m70', '🚀', '模考 7.0', '总分达到 7.0']
  ];

  var D = null, today = '', timer = null, root = null;

  /* ---------------- 数据 ---------------- */
  function def() {
    return {
      goal: 7.5,
      examDate: '2027-03-07',
      days: {},
      mocks: [],
      errors: { listen: {}, read: {} },
      ach: [],
      template: ['听力精听 1 段', '阅读 1 篇（计时）', '写作 1 篇 / 主体段', '口语 1 张卡录音', '词汇真经 1 章'],
      pomo: { len: 25, left: 25 * 60, running: false }
    };
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) { D = JSON.parse(raw); }
    } catch (e) { D = null; }
    if (!D || typeof D !== 'object') D = def();
    var base = def();
    Object.keys(base).forEach(function (k) { if (D[k] === undefined) D[k] = base[k]; });
    D.pomo = D.pomo || base.pomo;
    D.pomo.running = false;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (e) {}
  }
  function normDate(v) {
    v = String(v || '').trim();
    if (!v) return '';
    var m = v.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
    if (!m) return v;
    return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  }

  function dayKey(d) {
    var x = d || new Date();
    return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayObj(k) {
    var key = k || today;
    if (!D.days[key]) D.days[key] = { focus: 0, tasks: [] };
    if (!Array.isArray(D.days[key].tasks)) D.days[key].tasks = [];
    return D.days[key];
  }
  function todayObj() { return dayObj(today); }

  function hasActivity(k) {
    var d = D.days[k];
    if (!d) return false;
    if (Number(d.focus) > 0) return true;
    return (d.tasks || []).some(function (t) { return t.done; });
  }
  function streakDays() {
    var n = 0, d = new Date();
    if (!hasActivity(today)) d.setDate(d.getDate() - 1);
    while (true) {
      var k = dayKey(d);
      if (!hasActivity(k)) break;
      n++;
      d.setDate(d.getDate() - 1);
      if (n > 1000) break;
    }
    return n;
  }
  function totalDone() {
    var n = 0;
    Object.keys(D.days).forEach(function (k) {
      (D.days[k].tasks || []).forEach(function (t) { if (t.done) n++; });
    });
    return n;
  }
  function daysToExam() {
    if (!D.examDate) return null;
    var t = new Date(D.examDate + 'T00:00:00');
    if (isNaN(t.getTime())) return null;
    var n = new Date();
    var a = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    return Math.round((t - a) / 86400000);
  }

  /* ---------------- 分数 ---------------- */
  function bandOf(raw, table) {
    raw = Math.max(0, Math.min(40, Math.round(Number(raw) || 0)));
    for (var i = 0; i < table.length; i++) if (raw >= table[i][0]) return table[i][1];
    return 2;
  }
  function roundHalf(x) { return Math.round(x * 2) / 2; }
  function mockBands(m) {
    var l = m.l === '' || m.l == null ? null : bandOf(m.l, BAND_L);
    var r = m.r === '' || m.r == null ? null : bandOf(m.r, BAND_R);
    var w = (m.w && m.w.filter(function (x) { return x !== '' && x != null; }).length === 4)
      ? roundHalf(m.w.reduce(function (a, b) { return a + Number(b); }, 0) / 4) : null;
    var s = (m.s && m.s.filter(function (x) { return x !== '' && x != null; }).length === 4)
      ? roundHalf(m.s.reduce(function (a, b) { return a + Number(b); }, 0) / 4) : null;
    var vals = [l, r, w, s].filter(function (x) { return x != null; });
    var overall = vals.length === 4 ? roundHalf(vals.reduce(function (a, b) { return a + b; }, 0) / 4) : null;
    return { l: l, r: r, w: w, s: s, overall: overall };
  }
  function latestMock() {
    if (!D.mocks.length) return null;
    var m = D.mocks[D.mocks.length - 1];
    return mockBands(m);
  }

  /* ---------------- 成就 ---------------- */
  function unlock(id) {
    if (D.ach.indexOf(id) >= 0) return false;
    D.ach.push(id);
    save();
    var a = ACH.filter(function (x) { return x[0] === id; })[0];
    if (a) toast(a[1] + ' 解锁成就：' + a[2]);
    return true;
  }
  function checkAch() {
    if (totalDone() >= 1) unlock('first');
    var st = streakDays();
    if (st >= 3) unlock('s3');
    if (st >= 7) unlock('s7');
    if (st >= 14) unlock('s14');
    if (Number(todayObj().focus) >= 60) unlock('f60');
    if (totalDone() >= 20) unlock('t20');
    if (D.mocks.length >= 1) unlock('m1');
    var lb = latestMock();
    if (lb && lb.overall != null) {
      if (lb.overall >= 6.5) unlock('m65');
      if (lb.overall >= 7) unlock('m70');
    }
  }

  /* ---------------- 提示 ---------------- */
  function toast(msg) {
    var el = document.getElementById('supToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'supToast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('on'); }, 2200);
  }

  /* ---------------- 渲染 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function renderHero() {
    var days = daysToExam();
    var goal = Number(D.goal) || 7.5;
    var lb = latestMock();
    var cur = lb && lb.overall != null ? lb.overall : null;
    var gap = cur != null ? (goal - cur) : null;
    var dayText = days == null ? '未设考试日期' : (days >= 0 ? days + ' 天后考试' : '考试日期已过');
    var sub = D.examDate ? fmtDate(D.examDate) : '在设置里填考试日期';
    if (gap != null) sub += ' · 当前模考 ' + cur.toFixed(1) + (gap > 0 ? '，差 ' + gap.toFixed(1) + ' 分' : '，已达目标');

    return '' +
      '<div class="sup-hero">' +
      '  <div class="sup-hero-top"><span>学习监督</span><span class="sup-goal">目标 ' + goal.toFixed(1) + '</span></div>' +
      '  <div class="sup-hero-days">' + (days == null ? '—' : days) + '<i>天</i></div>' +
      '  <div class="sup-hero-sub">' + esc(dayText) + ' · ' + esc(sub) + ' <span data-act="gotoDate" style="color:#5b8cff;margin-left:6px">改日期</span></div>' +
      '  <div class="sup-hero-bar"><i style="width:' + (cur != null ? Math.min(100, cur / 9 * 100) : 0) + '%"></i></div>' +
      '</div>';
  }

  function renderStats() {
    var t = todayObj();
    var done = t.tasks.filter(function (x) { return x.done; }).length;
    return '<div class="sup-stats">' +
      stat(streakDays() + ' 天', '连续打卡') +
      stat(t.focus + ' 分钟', '今日专注') +
      stat(done + '/' + t.tasks.length, '今日任务') +
      stat(D.ach.length + '/' + ACH.length, '已解锁成就') +
      '</div>';
  }
  function stat(v, k) {
    return '<div class="sup-stat"><div class="v">' + esc(v) + '</div><div class="k">' + esc(k) + '</div></div>';
  }

  function renderTasks() {
    var t = todayObj();
    var done = t.tasks.filter(function (x) { return x.done; }).length;
    var pct = t.tasks.length ? Math.round(done / t.tasks.length * 100) : 0;
    var list = t.tasks.map(function (x, i) {
      return '<div class="sup-task' + (x.done ? ' is-done' : '') + '" data-i="' + i + '">' +
        '<button class="sup-check" data-act="tgl" data-i="' + i + '" aria-label="完成">' + (x.done ? '✓' : '') + '</button>' +
        '<span class="sup-task-t">' + esc(x.text) + '</span>' +
        '<button class="sup-del" data-act="del" data-i="' + i + '" aria-label="删除">×</button>' +
        '</div>';
    }).join('');
    return '<div class="card sup-card">' +
      '<div class="sup-cardhead"><span>今日任务</span><span class="sup-dim">' + done + '/' + t.tasks.length + '</span></div>' +
      '<div class="sup-progress"><i style="width:' + pct + '%"></i></div>' +
      (list || '<div class="sup-empty">今天还没有任务。点下面「按模板生成」或自己加一条。</div>') +
      '<div class="sup-addrow">' +
      '  <input class="input sup-input" id="supNewTask" placeholder="加一条今天的任务" maxlength="40">' +
      '  <button class="btn sup-btn-sm" data-act="add">添加</button>' +
      '</div>' +
      '<div class="sup-addrow">' +
      '  <button class="pill sup-pill" data-act="gen">按模板生成</button>' +
      '  <button class="pill sup-pill" data-act="clearDone">清掉已完成</button>' +
      '</div>' +
      '</div>';
  }

  function renderPomo() {
    var p = D.pomo;
    var mm = Math.floor(p.left / 60), ss = p.left % 60;
    return '<div class="card sup-card sup-pomo">' +
      '<div class="sup-cardhead"><span>专注番茄钟</span><span class="sup-dim">今日 ' + todayObj().focus + ' 分钟</span></div>' +
      '<div class="sup-clock">' + pad(mm) + ':' + pad(ss) + '</div>' +
      '<div class="sup-pomo-btns">' +
      '  <button class="btn sup-btn-main" data-act="pomo">' + (p.running ? '暂停' : '开始专注') + '</button>' +
      '  <button class="pill sup-pill" data-act="pomoReset">重置</button>' +
      '  <button class="pill sup-pill" data-act="pomoLen">' + p.len + ' 分钟</button>' +
      '</div>' +
      '<div class="sup-dim sup-pomo-tip">计时结束会把这段时间记进「今日专注」；切到别的页面也会继续走。</div>' +
      '</div>';
  }

  function renderMocks() {
    var list = D.mocks.slice(-4).reverse().map(function (m, idx) {
      var b = mockBands(m);
      var real = D.mocks.length - 1 - idx;
      var parts = [];
      if (b.l != null) parts.push('L ' + b.l);
      if (b.r != null) parts.push('R ' + b.r);
      if (b.w != null) parts.push('W ' + b.w);
      if (b.s != null) parts.push('S ' + b.s);
      return '<div class="sup-mockrow">' +
        '<div class="sup-mockdate">' + esc(m.date || '') + '</div>' +
        '<div class="sup-mockbands">' + esc(parts.join('  ')) + '</div>' +
        '<div class="sup-mocktotal">' + (b.overall == null ? '—' : b.overall.toFixed(1)) + '</div>' +
        '<button class="sup-del" data-act="m del" data-i="' + real + '">×</button>' +
        '</div>';
    }).join('');
    return '<div class="card sup-card">' +
      '<div class="sup-cardhead"><span>双周模考</span><span class="sup-dim">自动折算分数</span></div>' +
      '<div class="sup-grid2">' +
      '  <label class="sup-f"><span>听力对题 /40</span><input class="input" type="number" min="0" max="40" id="supL"></label>' +
      '  <label class="sup-f"><span>阅读对题 /40</span><input class="input" type="number" min="0" max="40" id="supR"></label>' +
      '</div>' +
      '<div class="sup-frow"><span>写作</span>' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="TR" id="supW0">' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="CC" id="supW1">' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="LR" id="supW2">' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="GRA" id="supW3">' +
      '</div>' +
      '<div class="sup-frow"><span>口语</span>' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="FC" id="supS0">' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="LR" id="supS1">' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="GRA" id="supS2">' +
      '  <input class="input sup-mini" type="number" step="0.5" min="0" max="9" placeholder="P" id="supS3">' +
      '</div>' +
      '<button class="btn sup-btn-main" data-act="mockSave">保存这次模考</button>' +
      (list ? '<div class="sup-mocklist">' + list + '</div>' : '<div class="sup-empty">还没有模考记录。做完一套填进来，会自动算四个单科和一个总分。</div>') +
      '</div>';
  }

  function renderErrors() {
    function group(kind, types, title) {
      var box = types.map(function (t) {
        var n = (D.errors[kind] && D.errors[kind][t]) || 0;
        return '<button class="sup-chip' + (n ? ' has' : '') + '" data-act="err" data-k="' + kind + '" data-t="' + esc(t) + '">' +
          esc(t) + '<i>' + n + '</i></button>';
      }).join('');
      return '<div class="sup-errdrop"><div class="sup-dim">' + title + '</div><div class="sup-chips">' + box + '</div></div>';
    }
    return '<div class="card sup-card">' +
      '<div class="sup-cardhead"><span>错题统计</span><span class="sup-dim">点一下 +1</span></div>' +
      group('listen', L_TYPES, '听力') + group('read', R_TYPES, '阅读') +
      '</div>';
  }

  function renderAch() {
    var got = D.ach || [];
    var items = ACH.map(function (a) {
      var on = got.indexOf(a[0]) >= 0;
      return '<div class="sup-ach' + (on ? ' is-on' : '') + '" title="' + esc(a[3]) + '">' +
        '<div class="ic">' + a[1] + '</div><div class="nm">' + esc(a[2]) + '</div></div>';
    }).join('');
    return '<div class="card sup-card">' +
      '<div class="sup-cardhead"><span>成就</span><span class="sup-dim">' + got.length + '/' + ACH.length + '</span></div>' +
      '<div class="sup-achs">' + items + '</div></div>';
  }

  function renderSettings() {
    var goals = [5.5, 6, 6.5, 7, 7.5, 8];
    return '<div class="card sup-card">' +
      '<div class="sup-cardhead"><span>设置</span><span class="sup-dim">存在本机</span></div>' +
      '<label class="sup-f"><span>目标总分</span><select class="select" id="supGoal">' +
      goals.map(function (g) { return '<option value="' + g + '"' + (Number(D.goal) === g ? ' selected' : '') + '>' + g.toFixed(1) + '</option>'; }).join('') +
      '</select></label>' +
      '<label class="sup-f"><span>考试日期（直接输入，如 2027-03-07）</span><input class="input" type="text" inputmode="numeric" placeholder="2027-03-07" id="supExamDate" value="' + esc(D.examDate || '') + '"></label>' +
      '<label class="sup-f"><span>每日任务模板（一行一条）</span><textarea class="textarea" id="supTpl" rows="5">' + esc((D.template || []).join('\n')) + '</textarea></label>' +
      '<button class="btn sup-btn-main" data-act="saveSet">保存设置</button>' +
      '<div class="sup-addrow" style="margin-top:10px">' +
      '  <button class="pill sup-pill" data-act="export">导出数据</button>' +
      '  <button class="pill sup-pill" data-act="import">导入</button>' +
      '  <button class="pill sup-pill sup-danger" data-act="reset">清空</button>' +
      '</div>' +
      '<div class="sup-dim sup-set-tip">导出是一段 JSON，换手机时复制过去点「导入」就能恢复；清空只清这个模块的数据。</div>' +
      '</div>';
  }

  function fmtDate(s) {
    if (!s) return '';
    var p = String(s).split('-');
    if (p.length !== 3) return s;
    return p[0] + '.' + p[1] + '.' + p[2];
  }


  /* ---------------- 周报 ---------------- */
  function weekRange() {
    var end = new Date(), start = new Date();
    start.setDate(start.getDate() - 6);
    return { start: dayKey(start), end: dayKey(end) };
  }
  function inWeek(k, r) { return k >= r.start && k <= r.end; }

  function readWeek() {
    try {
      var p = JSON.parse(localStorage.getItem('ielts_read_plan') || '{}') || {};
      var days = p.days || {};
      var n = 0, d = new Date();
      for (var i = 0; i < 7; i++) {
        var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        n += days[k] || 0;
        d.setDate(d.getDate() - 1);
      }
      return n;
    } catch (e) { return 0; }
  }
  function vocabWeek() {
    try {
      var vd = JSON.parse(localStorage.getItem('ielts_vocab_days') || '{}') || {};
      var n = 0, d = new Date();
      for (var i = 0; i < 7; i++) {
        var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        n += vd[k] || 0;
        d.setDate(d.getDate() - 1);
      }
      return n;
    } catch (e) { return 0; }
  }

  function reportData() {
    var r = weekRange();
    var focus = 0, done = 0, total = 0;
    Object.keys(D.days || {}).forEach(function (k) {
      if (!inWeek(k, r)) return;
      var d = D.days[k];
      focus += Number(d.focus) || 0;
      (d.tasks || []).forEach(function (t) { total++; if (t.done) done++; });
    });
    var mocks = (D.mocks || []).filter(function (m) { return inWeek(m.date || '', r); });
    var bands = mocks.map(function (m) { return mockBands(m).overall; }).filter(function (x) { return x != null; });
    var latest = bands.length ? bands[bands.length - 1] : null;
    var prev = bands.length > 1 ? bands[bands.length - 2] : null;
    var lb = mocks.length ? mockBands(mocks[mocks.length - 1]) : null;
    var weakest = null;
    if (lb) {
      var arr = [['l', lb.l, '听力'], ['r', lb.r, '阅读'], ['w', lb.w, '写作'], ['s', lb.s, '口语']]
        .filter(function (x) { return x[1] != null; });
      arr.sort(function (a, b) { return a[1] - b[1]; });
      weakest = arr[0] || null;
    }
    var errs = [];
    ['listen', 'read'].forEach(function (k) {
      Object.keys((D.errors || {})[k] || {}).forEach(function (t) {
        errs.push({ k: k, t: t, n: D.errors[k][t] });
      });
    });
    errs.sort(function (a, b) { return b.n - a.n; });
    return { r: r, focus: focus, done: done, total: total, mocks: mocks.length,
             read: readWeek(), vocab: vocabWeek(),
             latest: latest, prev: prev, weakest: weakest, errs: errs.slice(0, 3) };
  }

  function reportText(d) {
    var lines = [];
    lines.push('雅思周报（' + d.r.start + ' ~ ' + d.r.end + '）');
    if (d.mocks) {
      var gap = d.latest != null ? (Number(D.goal) - d.latest).toFixed(1) : '—';
      var delta = (d.latest != null && d.prev != null) ? (d.latest - d.prev) : null;
      lines.push('模考 ' + d.mocks + ' 次，最新总分 ' + (d.latest == null ? '—' : d.latest.toFixed(1)) +
        (delta == null ? '' : '（' + (delta >= 0 ? '+' : '') + delta.toFixed(1) + '）') +
        (d.latest == null ? '' : '，距目标还差 ' + gap));
    } else {
      lines.push('本周没有模考记录，周末做一套再来看报告。');
    }
    if (d.weakest) lines.push('最弱单科：' + d.weakest[2] + ' ' + d.weakest[1].toFixed(1));
    if (d.errs.length) lines.push('高频错误：' + d.errs.map(function (e) { return e.t + ' ' + e.n; }).join(' · '));
    lines.push('阅读 ' + d.read + ' 段 · 背词 ' + d.vocab + ' 张 · 模考 ' + d.mocks + ' 次');
    lines.push('任务 ' + d.done + '/' + d.total + '，专注 ' + d.focus + ' 分钟');
    lines.push('建议：' + advise(d));
    return lines.join('\n');
  }

  function advise(d) {
    if (!d.mocks) return '本周先补一套模考，四项分数出来才好定位。';
    if (d.weakest) {
      var m = { l: '听力：每天 1 段听写 + 错因归类（拼写/单复数/连读）。',
                r: '阅读：限时 1 篇，做完只整理同替，不查全部生词。',
                w: '写作：用「句型卡」+ 逐句改，本周至少 2 篇 Task2。',
                s: '口语：每天 1 张 Part2，录音后回放，再听 AI 示范对比。' };
      if (m[d.weakest[0]]) return m[d.weakest[0]];
    }
    return '保持节奏，下周加一次模考看趋势。';
  }

  function renderReport() {
    var d = reportData();
    var delta = (d.latest != null && d.prev != null) ? (d.latest - d.prev) : null;
    var weak = d.weakest ? (d.weakest[2] + ' ' + d.weakest[1].toFixed(1)) : '—';
    var errText = d.errs.length ? d.errs.map(function (e) { return e.t + ' ' + e.n; }).join(' · ') : '还没有错题记录';
    return '<div class="card sup-card" style="border-color:rgba(91,140,255,.35)">' +
      '<div class="sup-cardhead"><span>本周弱项报告</span><span class="sup-dim">' + d.r.start.slice(5) + ' ~ ' + d.r.end.slice(5) + '</span></div>' +
      '<div class="sup-stats" style="margin-top:0">' +
        stat(d.latest == null ? '—' : d.latest.toFixed(1) + (delta == null ? '' : '（' + (delta >= 0 ? '+' : '') + delta.toFixed(1) + '）'), '最新模考') +
        stat(weak, '最弱单科') +
        stat(d.done + '/' + d.total, '本周任务') +
        stat(d.focus + ' 分钟', '本周专注') +
      '</div>' +
      '<div class="sup-dim" style="margin-top:10px;line-height:1.7">本周：阅读 <b style="color:#e9edf6">' + d.read + '</b> 段 · 背词 <b style="color:#e9edf6">' + d.vocab + '</b> 张 · 模考 <b style="color:#e9edf6">' + d.mocks + '</b> 次</div>' +
      '<div class="sup-dim" style="margin-top:6px;line-height:1.6">高频错误：' + esc(errText) + '</div>' +
      '<div class="sup-dim" style="margin-top:6px;line-height:1.65">建议：' + esc(advise(d)) + '</div>' +
      '<div class="sup-addrow"><button class="pill sup-pill" data-act="copyReport">复制报告</button></div>' +
      '</div>';
  }

  function render() {
    if (!root) return;
    root.innerHTML =
      renderReport() +
      renderHero() +
      renderStats() +
      renderTasks() +
      renderPomo() +
      renderMocks() +
      renderErrors() +
      renderAch() +
      renderSettings();
  }

  /* ---------------- 动作 ---------------- */
  function addTask(text) {
    text = String(text || '').trim();
    if (!text) return;
    todayObj().tasks.push({ text: text.slice(0, 60), done: false });
    save(); checkAch(); render();
  }
  function toggleTask(i) {
    var t = todayObj().tasks[i];
    if (!t) return;
    t.done = !t.done;
    save(); checkAch(); render();
  }
  function delTask(i) {
    todayObj().tasks.splice(i, 1);
    save(); render();
  }
  function genFromTemplate() {
    var t = todayObj();
    var have = t.tasks.map(function (x) { return x.text; });
    (D.template || []).forEach(function (x) {
      if (x && have.indexOf(x) < 0) t.tasks.push({ text: x, done: false });
    });
    save(); render();
  }
  function saveMock() {
    var num = function (id) { var el = document.getElementById(id); return el && el.value !== '' ? Number(el.value) : ''; };
    var m = {
      date: today,
      l: num('supL'), r: num('supR'),
      w: [num('supW0'), num('supW1'), num('supW2'), num('supW3')],
      s: [num('supS0'), num('supS1'), num('supS2'), num('supS3')]
    };
    if (m.l === '' && m.r === '' && m.w.filter(function (x) { return x !== ''; }).length === 0) {
      toast('至少填听力和阅读的对题数');
      return;
    }
    D.mocks.push(m);
    save(); checkAch(); render();
    toast('已记录，总分 ' + (mockBands(m).overall == null ? '—' : mockBands(m).overall.toFixed(1)));
  }
  function saveSet() {
    var g = document.getElementById('supGoal');
    var e = document.getElementById('supExamDate');
    var tp = document.getElementById('supTpl');
    if (g) D.goal = Number(g.value) || 7.5;
    if (e) D.examDate = normDate(e.value);
    if (tp) D.template = String(tp.value || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    save(); checkAch(); render();
    toast('设置已保存');
  }
  function exportData() {
    var txt = JSON.stringify(D);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { toast('数据已复制到剪贴板'); }, function () { prompt('复制下面这段：', txt); });
    } else {
      prompt('复制下面这段：', txt);
    }
  }
  function importData() {
    var s = prompt('把导出的 JSON 粘贴到这里：');
    if (!s) return;
    try {
      var v = JSON.parse(s);
      if (!v || typeof v !== 'object') throw new Error('bad');
      D = v;
      var base = def();
      Object.keys(base).forEach(function (k) { if (D[k] === undefined) D[k] = base[k]; });
      save(); render(); toast('导入成功');
    } catch (e) { toast('格式不对，导入失败'); }
  }
  function resetAll() {
    if (!confirm('清空监督系统的全部数据（目标、任务、模考、成就）？')) return;
    D = def(); save(); render(); toast('已清空');
  }

  /* ---------------- 番茄钟 ---------------- */
  function pomoTick() {
    var p = D.pomo;
    if (!p.running) return;
    p.left--;
    if (p.left <= 0) {
      p.running = false;
      p.left = p.len * 60;
      todayObj().focus += p.len;
      save(); checkAch(); render();
      toast('专注 ' + p.len + ' 分钟，已记入今日');
      return;
    }
    var el = document.getElementById('supClock');
    if (el) el.textContent = pad(Math.floor(p.left / 60)) + ':' + pad(p.left % 60);
    var clk = document.querySelector('.sup-clock');
    if (clk) clk.textContent = pad(Math.floor(p.left / 60)) + ':' + pad(p.left % 60);
  }
  function togglePomo() {
    D.pomo.running = !D.pomo.running;
    save(); render();
  }
  function resetPomo() {
    D.pomo.running = false;
    D.pomo.left = D.pomo.len * 60;
    save(); render();
  }
  function cycleLen() {
    var opts = [25, 45, 60];
    var i = opts.indexOf(Number(D.pomo.len));
    D.pomo.len = opts[(i + 1) % opts.length];
    D.pomo.left = D.pomo.len * 60;
    D.pomo.running = false;
    save(); render();
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    document.addEventListener('click', function (e) {
      var jump = e.target.closest('[data-act="open-supervision"]');
      if (jump) {
        var tb = document.querySelector('.tab[data-tab="supervise"]');
        if (tb) tb.click();
        return;
      }
      var t = e.target.closest('[data-act]');
      if (!t) return;
      var act = t.getAttribute('data-act');
      if (act === 'gotoDate') {
        var el = document.getElementById('supExamDate');
        if (el) {
          try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
          setTimeout(function () { try { el.focus(); } catch (e) {} }, 300);
        }
        return;
      }
      if (act === 'tgl') { toggleTask(Number(t.getAttribute('data-i'))); }
      else if (act === 'del') { delTask(Number(t.getAttribute('data-i'))); }
      else if (act === 'add') { addTask(document.getElementById('supNewTask').value); }
      else if (act === 'gen') { genFromTemplate(); }
      else if (act === 'clearDone') { todayObj().tasks = todayObj().tasks.filter(function (x) { return !x.done; }); save(); render(); }
      else if (act === 'pomo') { togglePomo(); }
      else if (act === 'pomoReset') { resetPomo(); }
      else if (act === 'pomoLen') { cycleLen(); }
      else if (act === 'mockSave') { saveMock(); }
      else if (act === 'm del') { var i = Number(t.getAttribute('data-i')); D.mocks.splice(i, 1); save(); render(); }
      else if (act === 'err') {
        var k = t.getAttribute('data-k'), ty = t.getAttribute('data-t');
        D.errors[k] = D.errors[k] || {};
        D.errors[k][ty] = (D.errors[k][ty] || 0) + 1;
        save(); render();
      }
      else if (act === 'copyReport') {
        var txt = reportText(reportData());
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () { toast('周报已复制'); }, function () { prompt('复制下面这段：', txt); });
        } else { prompt('复制下面这段：', txt); }
      }
      else if (act === 'saveSet') { saveSet(); }
      else if (act === 'export') { exportData(); }
      else if (act === 'import') { importData(); }
      else if (act === 'reset') { resetAll(); }
    });
    document.addEventListener('change', function (e) {
      var id = e.target && e.target.id;
      if (id === 'supExamDate') {
        D.examDate = normDate(e.target.value);
        save(); render(); toast(D.examDate ? ('考试日期已保存：' + D.examDate) : '已清空考试日期');
      } else if (id === 'supGoal') {
        D.goal = Number(e.target.value) || 7.5;
        save(); render(); toast('目标分已保存：' + D.goal.toFixed(1));
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var el = document.getElementById('supNewTask');
      if (el && document.activeElement === el) { e.preventDefault(); addTask(el.value); }
    });
  }

  /* ---------------- 入口 ---------------- */
  function bootData() {
    today = dayKey();
    load();
    if (!D.days[today]) dayObj();
    save();
  }

  function init() {
    root = document.getElementById('supRoot');
    if (!root) return false;
    bootData();
    if (!timer) timer = setInterval(pomoTick, 1000);
    render();
    return true;
  }

  window.__renderSupervision = function () {
    if (!root) { if (!init()) return; }
    today = dayKey();
    if (!D.days[today]) { dayObj(); save(); }
    render();
  };
  window.__supInit = init;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(init, 300); });
  } else {
    setTimeout(init, 300);
  }
  bind();
})();

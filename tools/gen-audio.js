/*
 * 生成 data/audio.js
 * 扫描 ./audio/<书>/<Test 目录>/<S*.mp3>，输出音频索引。
 *
 * 用法：
 *   node tools/gen-audio.js            # 扫描 ./audio
 *   node tools/gen-audio.js D:\mp3     # 扫描指定目录
 *
 * 目录约定（不强制，能识别的都识别）：
 *   audio/剑01/Test1/S1.mp3
 *   audio/剑21/Test3/S2.mp3
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'audio'));
const OUT = path.resolve(__dirname, '..', 'data', 'audio.js');

function walk(dir, cb) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, cb);
    else cb(p, ent.name);
  }
}

const books = [];
const byBook = new Map();

if (!fs.existsSync(ROOT)) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, '/* 未找到 audio 目录，索引为空 */\nwindow.AUDIO_INDEX = [];\n', 'utf8');
  console.log('audio 目录不存在，已写入空索引：', ROOT);
  process.exit(0);
}

walk(ROOT, (full, name) => {
  if (!/\.(mp3|m4a|wav|ogg)$/i.test(name)) return;
  const rel = path.relative(ROOT, full).split(path.sep);
  const book = rel[0] || '未分类';
  const test = rel.length > 2 ? rel[1] : 'Test1';
  const section = (name.match(/^S(\d+)/i) || [])[1] || '';
  const no = (book.match(/(\d+)/) || [])[1];
  const entry = {
    id: `${book}-${test}-${section || name}`,
    book,
    bookNo: no ? parseInt(no, 10) : 0,
    test,
    section: section ? parseInt(section, 10) : 0,
    name,
    file: 'audio/' + rel.join('/')
  };
  if (!byBook.has(book)) { byBook.set(book, []); books.push(book); }
  byBook.get(book).push(entry);
});

const all = [];
for (const b of books) {
  byBook.get(b).sort((x, y) => (x.test + x.section).localeCompare(y.test + y.section));
  all.push(...byBook.get(b));
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT,
  '/* 由 tools/gen-audio.js 生成，请勿手改 */\n' +
  'window.AUDIO_INDEX = ' + JSON.stringify(all, null, 1) + ';\n',
  'utf8');

console.log(`写入 ${all.length} 条音频索引，共 ${books.length} 本书 → ${OUT}`);

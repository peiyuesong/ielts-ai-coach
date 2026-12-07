#!/usr/bin/env node
/* =============================================================================
 * server.js —— 零依赖本地静态服务器（「启动服务器.cmd」的 Node 分支）
 *
 * 关键点：本文件在 G:\英语\AI陪练\ 里，但页面里的音频路径是
 *   ../01-听力/01-剑雅真题听力/剑17/Test1/S1.mp3
 * 所以服务根目录必须是上一级 G:\英语\，页面地址是 http://localhost:8080/AI陪练/
 * 这样 ../01-听力/... 才会解析成 /01-听力/... 而不是跳出根目录。
 *
 * 用法：node server.js [端口]
 * 特性：中文路径、Range（音频可拖动）、目录跳转、只放行 AI陪练/ 与 01-听力/
 * ========================================================================== */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const url = require('url');

const APP_DIR = path.basename(__dirname);          // "AI陪练"
const ROOT = path.resolve(__dirname, '..');        // "G:\英语"
const PORT = parseInt(process.argv[2], 10) || 8080;
const APP_URL = '/' + encodeURIComponent(APP_DIR) + '/';

// 只暴露本应用和听力素材，避免把 G:\英语 下的其他资料也放到局域网上
const ALLOW_PREFIX = [APP_DIR + '/', '资料/01-听力/', '资料/09-可检索文本/'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function lanIPs() {
  const out = [];
  const ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach((name) => {
    (ifaces[name] || []).forEach((info) => {
      if (info.family === 'IPv4' && !info.internal) out.push({ name, address: info.address });
    });
  });
  const score = (ip) => {
    if (/^192\.168\./.test(ip)) return 0;
    if (/^10\./.test(ip)) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
    return 3;
  };
  out.sort((a, b) => score(a.address) - score(b.address));
  return out;
}

function sendText(res, code, text) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(text);
}

function serveFile(req, res, abs, st) {
  const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range + '');
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (isNaN(start)) start = 0;
      if (isNaN(end) || end >= st.size) end = st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + st.size });
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache'
      });
      fs.createReadStream(abs, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': st.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(abs).pipe(res);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, '只支持 GET / HEAD');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.parse(req.url).pathname || '/');
  } catch (e) {
    sendText(res, 400, '400 路径编码错误');
    return;
  }
  pathname = pathname.replace(/\\/g, '/');

  // 根路径直接跳到应用目录（Location 用 %E9... 编码，任何浏览器都能跟）
  if (pathname === '/') {
    res.writeHead(302, {
      Location: APP_URL,
      'Content-Type': 'text/html; charset=utf-8'
    });
    res.end('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=' + APP_URL + '">' +
      '<a href="' + APP_URL + '">进入雅思陪练</a>');
    return;
  }

  // 白名单：AI陪练/ 与 01-听力/
  const rel = pathname.replace(/^\/+/, '');
  const allowed = ALLOW_PREFIX.some((p) => rel === p.replace(/\/$/, '') || rel.startsWith(p));
  if (!allowed) {
    sendText(res, 403, '403 服务器只允许访问 ' + APP_DIR + '/ 和 01-听力/ 目录（音频素材）。\n当前请求：' + pathname);
    return;
  }

  const abs = path.resolve(ROOT, rel);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) {
    sendText(res, 403, '403 不允许访问该路径');
    return;
  }

  fs.stat(abs, (err, st) => {
    if (err) {
      sendText(res, 404, '404 找不到：' + pathname);
      console.log('[' + new Date().toTimeString().slice(0, 8) + '] 404 ' + pathname);
      return;
    }

    if (st.isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { Location: encodeURI(pathname) + '/' });
        res.end();
        return;
      }
      const indexFile = path.join(abs, 'index.html');
      fs.stat(indexFile, (err2, st2) => {
        if (err2 || !st2.isFile()) {
          sendText(res, 404, '404 这个目录里没有 index.html：' + pathname);
          return;
        }
        serveFile(req, res, indexFile, st2);
      });
      return;
    }

    if (!st.isFile()) {
      sendText(res, 404, '404 不是文件：' + pathname);
      return;
    }
    serveFile(req, res, abs, st);
  });
});

server.on('error', (err) => {
  console.log('');
  console.log('启动失败：' + err.message);
  if (err.code === 'EADDRINUSE') console.log('端口 ' + PORT + ' 被占用了，换一个：node server.js 8081');
  process.exitCode = 1;
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIPs();
  console.log('');
  console.log('==============================================');
  console.log('  雅思陪练 · 本地服务器已启动');
  console.log('==============================================');
  console.log('  服务根目录：' + ROOT);
  console.log('');
  console.log('  电脑打开：http://localhost:' + PORT + APP_URL);
  if (ips.length) {
    ips.forEach((ip) => console.log('  手机打开：http://' + ip.address + ':' + PORT + APP_URL));
    console.log('  （手机和电脑连同一个 Wi-Fi；首次访问可能要允许防火墙）');
  } else {
    console.log('  没检测到局域网 IP：确认电脑已连 Wi-Fi。');
  }
  console.log('----------------------------------------------');
  console.log('  关闭这个窗口 = 停止服务');
  console.log('==============================================');
  console.log('');
});

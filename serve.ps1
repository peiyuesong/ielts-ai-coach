# 雅思陪练 · 零依赖本地服务器（PowerShell 版）
# 任何 Windows 10/11 都能跑，不需要 Node / Python
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here          # 上一级（让 /AI陪练/ 能访问）
$appName = Split-Path $here -Leaf

$port = 8080
if ($args.Count -ge 1 -and $args[0]) { $port = [int]$args[0] }

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.htm' = 'text/html; charset=utf-8';
  '.js' = 'application/javascript; charset=utf-8'; '.mjs' = 'application/javascript; charset=utf-8';
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8';
  '.md' = 'text/markdown; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8';
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg';
  '.gif' = 'image/gif'; '.webp' = 'image/webp'; '.ico' = 'image/x-icon';
  '.mp3' = 'audio/mpeg'; '.m4a' = 'audio/mp4'; '.wav' = 'audio/wav'; '.ogg' = 'audio/ogg';
  '.mp4' = 'video/mp4'; '.woff' = 'font/woff'; '.woff2' = 'font/woff2'; '.map' = 'application/json'
}

function Write-Text($res, $code, $text) {
  $buf = [Text.Encoding]::UTF8.GetBytes($text)
  $res.StatusCode = $code
  $res.ContentType = 'text/plain; charset=utf-8'
  $res.ContentLength64 = $buf.Length
  $res.OutputStream.Write($buf, 0, $buf.Length)
  $res.Close()
}

$listener = $null
for ($p = $port; $p -lt $port + 12; $p++) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    $l.Prefixes.Add("http://127.0.0.1:$p/")
    $l.Start()
    $listener = $l; $port = $p; break
  } catch { }
}
if ($null -eq $listener) {
  Write-Host '[错误] 8080-8091 端口都被占用了，请关掉别的服务再试。'
  Read-Host '按回车退出'; exit 1
}

$url = "http://localhost:$port/$([uri]::EscapeDataString($appName))/"
Write-Host ''
Write-Host '=============================================='
Write-Host '  雅思陪练 · 本地服务器已启动（PowerShell 版）'
Write-Host '=============================================='
Write-Host ("  电脑打开：" + $url)
# 局域网地址
try {
  $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
         Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
         Select-Object -First 1).IPAddress
  if ($ip) { Write-Host ("  手机打开：http://" + $ip + ":$port/$([uri]::EscapeDataString($appName))/" + "（需同一 WiFi，可能要在防火墙点允许）") }
} catch { }
Write-Host '  关闭这个窗口 = 停止服务'
Write-Host '=============================================='
Write-Host ''

while ($listener.IsListening) {
  try {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      $path = [uri]::UnescapeDataString($req.Url.AbsolutePath)
      $rel = $path.TrimStart('/').Replace('/', '\')
      $full = [IO.Path]::GetFullPath((Join-Path $root $rel))

      if (-not $full.StartsWith([IO.Path]::GetFullPath($root), [StringComparison]::OrdinalIgnoreCase)) {
        Write-Text $res 403 '403'; continue
      }
      if (Test-Path $full -PathType Container) {
        if (-not $path.EndsWith('/')) { $path += '/' }
        $idx = Join-Path $full 'index.html'
        if (Test-Path $idx) { $full = $idx } else { Write-Text $res 403 '目录不可浏览'; continue }
      }
      if (-not (Test-Path $full -PathType Leaf)) { Write-Text $res 404 '404 Not Found'; continue }

      $ext = [IO.Path]::GetExtension($full).ToLower()
      $type = $mime[$ext]; if (-not $type) { $type = 'application/octet-stream' }
      $fs = [IO.File]::Open($full, 'Open', 'Read', 'ReadWrite')
      $len = $fs.Length
      $res.ContentType = $type
      $res.AddHeader('Accept-Ranges', 'bytes')
      $res.AddHeader('Cache-Control', 'no-cache')

      $start = 0; $end = $len - 1; $partial = $false
      $range = $req.Headers['Range']
      if ($range -and $range -match 'bytes=(\d+)-(\d*)') {
        $start = [int64]$Matches[1]
        if ($Matches[2]) { $end = [int64]$Matches[2] } else { $end = $len - 1 }
        if ($start -ge $len) { $res.StatusCode = 416; $res.Close(); $fs.Close(); continue }
        if ($end -ge $len) { $end = $len - 1 }
        $partial = $true
      }

      $count = $end - $start + 1
      if ($partial) {
        $res.StatusCode = 206
        $res.AddHeader('Content-Range', "bytes $start-$end/$len")
      } else {
        $res.StatusCode = 200
      }
      $res.ContentLength64 = $count

      if ($req.HttpMethod -ne 'HEAD') {
        $fs.Position = $start
        $buf = New-Object byte[] 65536
        $left = $count
        while ($left -gt 0) {
          $n = $fs.Read($buf, 0, [Math]::Min($buf.Length, $left))
          if ($n -le 0) { break }
          $res.OutputStream.Write($buf, 0, $n)
          $left -= $n
        }
      }
      $res.Close(); $fs.Close()
    } catch {
      try { $res.Abort() } catch { }
    }
  } catch {
    # 单个请求出错不影响服务
  }
}

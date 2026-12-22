#!/bin/bash
# Double-click: starts a local server in this folder and opens the demo in the browser.
# To stop it, close the terminal window.
cd "$(dirname "$0")" || exit 1

port=8765
while (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; do port=$((port + 1)); done
url="http://localhost:$port/"

show() {
  sleep 1
  if [ -d "/Applications/Google Chrome.app" ]; then open -a "Google Chrome" "$url"; else open "$url"; fi
}

echo "AR Music: $url"
echo "Close this window to stop."
show &

python="$(command -v python3)"
if [ -n "$python" ] && { [ "$python" != "/usr/bin/python3" ] || xcode-select -p >/dev/null 2>&1; }; then
  exec "$python" -m http.server "$port" --bind 127.0.0.1 >/dev/null 2>&1
elif command -v node >/dev/null; then
  exec node -e '
    const http = require("http"), fs = require("fs"), path = require("path"), root = process.cwd();
    const type = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
    http.createServer((q, r) => {
      const p = path.join(root, path.normalize(decodeURIComponent(q.url.split("?")[0])).replace(/\/$/, "/index.html"));
      if (!p.startsWith(root)) { r.writeHead(403); r.end(); return; }
      fs.readFile(p, (e, d) => { r.writeHead(e ? 404 : 200, { "Content-Type": type[path.extname(p)] || "application/octet-stream" }); r.end(d); });
    }).listen(Number(process.argv[1]), "127.0.0.1");' "$port"
else
  exec ruby -run -e httpd . -p "$port" -b 127.0.0.1
fi

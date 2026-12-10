import http from "http";
import fs from "fs";
import path from "path";
const root = "c:/Work/loom_clone/fixtures";
http.createServer((q,s) => {
  let u = q.url.split("?")[0];
  if (u === "/") u = "/login-mask-test.html";
  const f = path.normalize(path.join(root, decodeURIComponent(u)));
  if (!f.startsWith(path.normalize(root))) { s.writeHead(403); return s.end(); }
  fs.readFile(f, (e,b) => {
    if (e) { s.writeHead(404); return s.end(String(e)); }
    s.writeHead(200, {"Content-Type":"text/html; charset=utf-8"});
    s.end(b);
  });
}).listen(8765, "127.0.0.1", () => console.log("listening 8765"));

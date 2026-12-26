// 토스(앱인토스)용 묶음 만들기: ../game → dist  (그다음 `npx ait build` 로 .ait 생성)
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const GAME = process.env.LC_GAME_DIR || path.resolve("../game");
const DIST = path.resolve("dist");
const SKIP = new Set(["test_play.html", "README.md", "run_game.bat", "sw.js"]);

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
for (const name of fs.readdirSync(GAME)) {
  if (SKIP.has(name) || name.startsWith(".")) continue;
  fs.cpSync(path.join(GAME, name), path.join(DIST, name), { recursive: true });
}

let html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
const m = html.match(/<script src="\.\/main\.js\?v=(\d+)"><\/script>/);
if (!m) throw new Error("index.html에서 main.js 태그를 못 찾았어요");
const version = m[1];
// 일반 웹용 스크립트(전체화면 요청, 파일 직접 실행 경고)는 토스에선 필요 없음
html = html.replace(/<script>\s*\/\/ 첫 터치 때 전체화면[\s\S]*?<\/script>\s*/, "");
html = html.replace(/<script>\s*if \(location\.protocol === "file:"\)[\s\S]*?<\/script>\s*/, "");
html = html.replace(/<script>\s*\/\/ 설치형 웹앱\(PWA\)용 서비스 워커[\s\S]*?<\/script>\s*/, "");
fs.rmSync(path.join(DIST, "asset/ui/store"), { recursive: true, force: true });
html = html.replace(m[0], `<script src="./toss-bridge.js?v=${version}"></script>`);
html = html.replace('<link rel="manifest" href="./manifest.webmanifest" />', "");
fs.writeFileSync(path.join(DIST, "index.html"), html);
fs.rmSync(path.join(DIST, "manifest.webmanifest"), { force: true });

// 게임 버전을 연결 파일에 넣음
const cfgPath = path.resolve("src/toss-config.js");
fs.writeFileSync(cfgPath, fs.readFileSync(cfgPath, "utf8").replace(/version: "\d+"/, `version: "${version}"`));

await build({
  entryPoints: ["src/toss-bridge.js"],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: true,
  outfile: path.join(DIST, "toss-bridge.js")
});
const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
console.log(`dist 준비 완료 · 게임 v${version} · ${(size(DIST) / 1048576).toFixed(1)} MB`);

set -eu
root=$PWD
d=$(mktemp -d)
cp tools/tiger-trials/{manage.mjs,store.mjs,*.cmd,README.txt} "$d"
(cd apps/sterile-processing && node_modules/.bin/vite build --outDir "$d/web")
sed -i 's/lang="es-PE"/lang="en"/;s/Ruby · Instrumental/Tiger · Partner trial/' "$d/web/index.html"
node_modules/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild tools/tiger-trials/server.mjs --bundle --platform=node --format=esm --target=node24 --banner:js='import {createRequire as makeRequire} from "node:module";const require=makeRequire(import.meta.url);' --outfile="$d/server.mjs"
cd "$d"
zip -qr Tiger-Trials.zip web *.cmd *.mjs README.txt
cp Tiger-Trials.zip "$root/downloads/"

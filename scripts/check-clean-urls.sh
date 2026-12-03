#!/usr/bin/env bash
# Archivo: /scripts/check-clean-urls.sh
# URLs limpias: la barra de direcciones nunca debe mostrar "index" ni ".html".
# Falla (y el deploy no publica) si:
#   1. algún enlace o redirección usa una página con ".html" o "./index"
#      (se escribe ./product?id=…, ./cart… y ./ para el inicio);
#   2. alguna página .html no carga js/cleanUrl.js en su <head>.
# Revisa solo archivos versionados. Uso: bash scripts/check-clean-urls.sh
set -u
cd "$(dirname "$0")/.."
status=0

# Las líneas "Archivo: /x.html" son la cabecera de cada archivo, no enlaces
links=$(git grep -nE '[A-Za-z0-9_-]\.html([^A-Za-z0-9_]|$)|\./index([^A-Za-z0-9_.-]|$)' \
  -- '*.html' '*.js' '*.ts' | grep -v 'Archivo: /')
if [ -n "$links" ]; then
  echo "$links"
  echo "::error::Enlaces con .html o ./index: usa ./pagina (sin extensión) y ./ para el inicio."
  status=1
fi

for page in $(git ls-files '*.html'); do
  if ! grep -q 'src="./js/cleanUrl.js"' "$page"; then
    echo "::error file=$page::Falta <script src=\"./js/cleanUrl.js\"></script> en el <head>."
    status=1
  fi
done

[ "$status" -eq 0 ] && echo "URLs limpias: OK"
exit "$status"

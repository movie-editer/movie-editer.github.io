#!/usr/bin/env bash
set -euo pipefail

echo "▶ Building mobile-timeline-editor..."
npm run build

if [ -n "$(git status --porcelain)" ]; then
  MSG="${1:-chore: update mobile-timeline-editor}"
  git add -A
  git commit -m "$MSG"
fi

echo "▶ Pushing main to fork (ohikarubasuke-pixel/movie-editer.github.io)..."
git push fork main

echo "✅ Pushed to fork! GitHub Actions on movie-editer/movie-editer.github.io will automatically sync and deploy https://movie-editer.github.io/."

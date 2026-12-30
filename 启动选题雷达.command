#!/bin/zsh
cd "/Users/yangming/AIProjects/演示demo还原/topic-radar"
if [ -d ".git" ] && git remote get-url origin >/dev/null 2>&1; then
  git pull --rebase --autostash >/tmp/topic_radar_git.log 2>&1 || true
fi
if ! lsof -i :3888 >/dev/null 2>&1; then
  nohup node server.mjs --fetch-now >/tmp/topic_radar.log 2>&1 &
  sleep 1.2
fi
open "http://127.0.0.1:3888"

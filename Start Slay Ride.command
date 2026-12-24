#!/bin/zsh
# Double-click this file to start the game.
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then
  echo "Slay Ride needs Node.js. Install it from https://nodejs.org, then try again."
  read -k 1 "?Press any key to close."
  exit 1
fi
node server.js
read -k 1 "?The game has stopped. Press any key to close."

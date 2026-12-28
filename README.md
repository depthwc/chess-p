# Chess-P

A chess analysis app for Windows, powered by Stockfish 19.

## Features

- Every legal move rated and grouped by type, the way Chess.com's Game Review grades
  moves: book, brilliant, great, best, excellent, good, tricky, inaccuracy, mistake,
  miss and blunder
- Click any move to see why it is rated that way: every reply to it, best first and
  graded by Stockfish, then open any reply to see what follows, shown as moves or as
  boards, with an explanation in plain words
- Move list with ratings, and a game review with accuracy and an evaluation graph
- Board editor: place pieces anywhere, set the side to move and castling, load a FEN
- Load a position from a screenshot of a board
- Opening names and a searchable library of about 3,400 openings
- Light and dark modes

## Install

Download the installer (`Chess-P_<version>_x64-setup.exe`) from the
[latest release](https://github.com/depthwc/chess-p/releases/latest) and run it.

The installer is not code-signed, so Windows SmartScreen may warn the first time.
Choose **More info**, then **Run anyway**.

## Build from source

You need Node.js 20+, Rust (stable, MSVC), Visual Studio Build Tools with C++, and
WebView2 (included in Windows 11).

```powershell
npm install
npm run app:dev     # run the app in development
npm run app:build   # build the installer
```

The first run downloads the official Stockfish 19 build and checks its SHA-256.

## License

[MIT](LICENSE). The installer also includes Stockfish and the shakmaty library, both
GPL-3.0, so the compiled app is distributed under GPL-3.0 terms. Opening names come
from the Lichess chess-openings data set (CC0). Piece artwork by Colin M. L. Burnett.

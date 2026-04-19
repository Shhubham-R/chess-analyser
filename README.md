# Chess PGN Analyser

A professional chess game analyser that runs entirely in the browser — no backend, no server, no account needed.

## Features

- Paste any PGN and instantly navigate through the game
- Stockfish engine analysis runs locally in your browser (WebAssembly)
- Accuracy scores for both White and Black (Chess.com methodology)
- Move classification: Best / Excellent / Good / Inaccuracy / Mistake / Blunder
- Board outline color changes per move (green = best, red = blunder)
- Evaluation bar showing position advantage
- Depth selector: Fast / Normal / Deep analysis
- Keyboard navigation with arrow keys
- Fully offline after first load

## Tech Stack

- Pure HTML, CSS, JavaScript — zero frameworks, zero build step
- chess.js for PGN parsing and move validation
- Stockfish compiled to WebAssembly for in-browser engine analysis

## Usage

1. Open the live site: https://Shhubham-R.github.io/chess-analyser
2. Paste a PGN into the text box
3. Select analysis depth (Normal recommended)
4. Click Analyse PGN
5. Step through moves with Prev/Next buttons or arrow keys

## Accuracy Methodology

Uses the win-probability sigmoid curve to compute per-move accuracy, then averages across all moves per side — the same methodology used by Chess.com and Lichess.

## Local Development

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

No npm. No build step. Just serve the files statically.

## License

MIT

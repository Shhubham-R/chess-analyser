/*
 * Chess PGN Analyser
 * Phase 2: Stockfish WASM engine analysis layered on top of the existing app
 */

const SAMPLE_PGN = `[Event "Opera Game"]
[Site "Paris"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const PIECE_IMAGES = {
  p: 'assets/pieces/bp.png', r: 'assets/pieces/br.png', n: 'assets/pieces/bn.png', b: 'assets/pieces/bb.png', q: 'assets/pieces/bq.png', k: 'assets/pieces/bk.png',
  P: 'assets/pieces/wp.png', R: 'assets/pieces/wr.png', N: 'assets/pieces/wn.png', B: 'assets/pieces/wb.png', Q: 'assets/pieces/wq.png', K: 'assets/pieces/wk.png'
};

const CLASSIFICATION_SYMBOLS = {
  best: '!!',
  excellent: '!!',
  good: '!',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??'
};

const state = {
  parsedMoves: [],
  currentPly: 0,
  headers: { White: 'White', Black: 'Black' },
  analysisDurationMs: 0,
  logs: [],
  evals: [],
  cpLoss: [],
  classifications: [],
  moveAccuracies: [],
  whiteAccuracy: null,
  blackAccuracy: null,
  engineReady: false,
  analysisDepth: 13,
  engine: null,
  evalCache: new Map(),
  engineBusy: false,
  currentAnalysisToken: 0,
  pendingEvalResolver: null,
  currentEval: 0
};

const el = {
  board: document.getElementById('board'),
  boardOverlay: document.getElementById('board-overlay'),
  overlayText: document.getElementById('overlay-text'),
  statusPill: document.getElementById('status-pill'),
  whitePlayerName: document.getElementById('white-player-name'),
  blackPlayerName: document.getElementById('black-player-name'),
  whiteAccuracy: document.getElementById('white-accuracy'),
  blackAccuracy: document.getElementById('black-accuracy'),
  whitePlayerCard: document.getElementById('white-player-card'),
  blackPlayerCard: document.getElementById('black-player-card'),
  prevBtn: document.getElementById('prev-btn'),
  nextBtn: document.getElementById('next-btn'),
  moveIndicator: document.getElementById('move-indicator'),
  turnIndicator: document.getElementById('turn-indicator'),
  analysisTime: document.getElementById('analysis-time'),
  movesParsed: document.getElementById('moves-parsed'),
  moveList: document.getElementById('move-list'),
  pgnInput: document.getElementById('pgn-input'),
  analyseBtn: document.getElementById('analyse-btn'),
  resetBtn: document.getElementById('reset-btn'),
  successBox: document.getElementById('success-box'),
  errorBox: document.getElementById('error-box'),
  debugLog: document.getElementById('debug-log'),
  clearLogBtn: document.getElementById('clear-log-btn'),
  progressBar: document.getElementById('progress-bar'),
  depthSelect: document.getElementById('depth-select'),
  evalFill: document.getElementById('eval-fill')
};

function nowTime() {
  return new Date().toLocaleTimeString();
}

function addLog(message, level = 'info') {
  const line = `[${nowTime()}] ${message}`;
  state.logs.push({ line, level });
  if (state.logs.length > 300) state.logs.shift();
  if (!el.debugLog) return;
  el.debugLog.innerHTML = state.logs.map((entry) => `<div class="log-line log-${entry.level}"><span class="log-time">${entry.line.slice(0, entry.line.indexOf(']') + 1)}</span> <span>${entry.line.slice(entry.line.indexOf(']') + 2)}</span></div>`).join('');
  el.debugLog.scrollTop = el.debugLog.scrollHeight;
}

function setProgress(percent) {
  if (el.progressBar) el.progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
}

function setStatus(text, kind = 'idle') {
  el.statusPill.textContent = text;
  el.statusPill.className = 'status-pill';
  if (kind !== 'idle') el.statusPill.classList.add(kind);
}

function showOverlay(text) {
  el.overlayText.textContent = text;
  el.boardOverlay.classList.remove('hidden');
}

function hideOverlay() {
  el.boardOverlay.classList.add('hidden');
}

function showSuccess(message) {
  el.successBox.textContent = message;
  el.successBox.classList.remove('hidden');
  el.errorBox.classList.add('hidden');
}

function showError(message) {
  el.errorBox.textContent = message;
  el.errorBox.classList.remove('hidden');
  el.successBox.classList.add('hidden');
}

function clearMessages() {
  el.successBox.classList.add('hidden');
  el.errorBox.classList.add('hidden');
  el.successBox.textContent = '';
  el.errorBox.textContent = '';
}

function renderBoardFromFen(fen = 'start') {
  let placement = fen;
  if (fen === 'start') {
    placement = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  } else {
    placement = fen.split(' ')[0];
  }

  const rows = placement.split('/');
  const html = [];
  for (let rank = 0; rank < 8; rank++) {
    let file = 0;
    for (const ch of rows[rank]) {
      if (/\d/.test(ch)) {
        const emptyCount = Number(ch);
        for (let i = 0; i < emptyCount; i++) {
          const isLight = (rank + file) % 2 === 0;
          html.push(`<div class="square ${isLight ? 'light' : 'dark'}"></div>`);
          file += 1;
        }
      } else {
        const isLight = (rank + file) % 2 === 0;
        const pieceSrc = PIECE_IMAGES[ch] || '';
        html.push(`<div class="square ${isLight ? 'light' : 'dark'}">${pieceSrc ? `<img class="piece-img" src="${pieceSrc}" alt="${ch}">` : ''}</div>`);
        file += 1;
      }
    }
  }
  el.board.innerHTML = html.join('');
}

function initBoard() {
  addLog('Initialising built-in HTML board renderer...', 'info');
  renderBoardFromFen('start');
  addLog('Board renderer initialised successfully.', 'ok');
}

function updateEvalBar(evalCp = 0) {
  const clamped = Math.max(-9999, Math.min(9999, evalCp));
  const normalized = clamped / 1000;
  const ratio = Math.max(-1, Math.min(1, normalized));
  const whitePercent = 50 + ratio * 50;
  el.evalFill.style.height = `${Math.max(0, Math.min(100, whitePercent))}%`;
  el.evalFill.style.bottom = '0';
  el.evalFill.style.background = '#f8fafc';
}

function extractHeaders(pgn) {
  const headers = { White: 'White', Black: 'Black' };
  const white = pgn.match(/^\[White\s+"([^"]*)"\]/m);
  const black = pgn.match(/^\[Black\s+"([^"]*)"\]/m);
  if (white?.[1]?.trim()) headers.White = white[1].trim();
  if (black?.[1]?.trim()) headers.Black = black[1].trim();
  return headers;
}

function parsePgn(pgnText) {
  const clean = pgnText.trim();
  addLog(`Starting PGN parse (${clean.length} chars)...`, 'info');
  if (!clean) throw new Error('Please paste a PGN before clicking Analyse.');

  if (typeof Chess !== 'function') {
    addLog('Chess.js library is missing in the browser.', 'error');
    throw new Error('Chess.js failed to load. Refresh the page and try again.');
  }

  const chess = new Chess();
  const loaded = chess.load_pgn(clean, { sloppy: true });
  if (!loaded) {
    addLog('PGN parser rejected the input.', 'error');
    throw new Error('Invalid PGN. Please check the PGN formatting.');
  }

  const verbose = chess.history({ verbose: true });
  const replay = new Chess();
  const parsedMoves = [];

  verbose.forEach((move, index) => {
    replay.move(move);
    parsedMoves.push({
      ply: index + 1,
      moveNumber: Math.ceil((index + 1) / 2),
      san: move.san,
      color: move.color,
      from: move.from,
      to: move.to,
      fen: replay.fen(),
      turnAfterMove: replay.turn()
    });
  });

  addLog(`PGN parsed successfully. Found ${parsedMoves.length} ply.`, 'ok');
  return { headers: extractHeaders(clean), parsedMoves };
}

function classifyMove(cpLoss, movingPOVBefore, movingPOVAfter) {
  if (movingPOVBefore > 150 && movingPOVAfter < -150) return 'blunder';
  if (cpLoss === 0) return 'best';
  if (cpLoss <= 10) return 'excellent';
  if (cpLoss <= 25) return 'good';
  if (cpLoss <= 50) return 'inaccuracy';
  if (cpLoss <= 100) return 'mistake';
  return 'blunder';
}

function cpToWinProb(cp) {
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

function moveAccuracy(evalBefore, evalAfter, color) {
  const before = color === 'w' ? evalBefore : -evalBefore;
  const after = color === 'w' ? evalAfter : -evalAfter;
  const wBefore = cpToWinProb(before);
  const wAfter = cpToWinProb(after);
  const loss = Math.max(0, wBefore - wAfter);
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss * 1000) - 3.1669));
}

function cpLossToAccuracy(avgCpLoss) {
  const accuracy = 103.1668 * Math.exp(-0.04354 * avgCpLoss) - 3.1669;
  return Math.min(100, Math.max(0, Math.round(accuracy * 10) / 10));
}

function average(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function initEngine() {
  if (state.engine) return;
  try {
    state.engine = new Worker('engine/stockfish.js');
    state.engine.onmessage = (e) => {
      const msg = String(e.data);
      if (msg === 'readyok') {
        state.engineReady = true;
        addLog('Engine ready.', 'ok');
      }
      if (msg.includes('score cp') || msg.includes('score mate')) {
        const pending = state.pendingEvalResolver;
        if (!pending) return;
        const cpMatch = msg.match(/score cp (-?\d+)/);
        if (cpMatch) pending.bestEval = parseInt(cpMatch[1], 10);
        const mateMatch = msg.match(/score mate (-?\d+)/);
        if (mateMatch) pending.bestEval = Number(mateMatch[1]) > 0 ? 9999 : -9999;
      }
      if (msg.startsWith('bestmove')) {
        const pending = state.pendingEvalResolver;
        if (pending) {
          const resolve = pending.resolve;
          const bestEval = pending.bestEval ?? 0;
          state.pendingEvalResolver = null;
          resolve(bestEval);
        }
      }
    };
    state.engine.onerror = (error) => {
      addLog(`Engine worker error: ${error.message || error}`, 'error');
    };
    state.engine.postMessage('uci');
    state.engine.postMessage('isready');
    addLog('Engine worker started.', 'info');
  } catch (error) {
    addLog(`Failed to start engine: ${error.message || error}`, 'error');
  }
}

async function waitForEngineReady(timeoutMs = 15000) {
  const start = performance.now();
  while (!state.engineReady && performance.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!state.engineReady) {
    throw new Error('Engine loading timed out.');
  }
}

function normalizeEvalForWhitePerspective(evalCp, fen) {
  const sideToMove = fen === 'start' ? 'w' : (fen.split(' ')[1] || 'w');
  return sideToMove === 'b' ? evalCp * -1 : evalCp;
}

async function getEval(fen, depth = 14) {
  const cacheKey = `${depth}::${fen}`;
  if (state.evalCache.has(cacheKey)) return state.evalCache.get(cacheKey);
  if (!state.engineReady) {
    addLog('Engine not ready yet, waiting...', 'warn');
    await waitForEngineReady();
  }

  const value = await new Promise((resolve) => {
    state.pendingEvalResolver = { resolve, bestEval: 0 };
    const positionCmd = fen === 'start' ? 'position startpos' : `position fen ${fen}`;
    state.engine.postMessage(positionCmd);
    state.engine.postMessage(`go depth ${depth}`);
  });

  const normalized = normalizeEvalForWhitePerspective(value, fen);
  state.evalCache.set(cacheKey, normalized);
  return normalized;
}

async function evaluateAllPositions(parsedMoves, depth, token, onProgress) {
  const evals = [];
  const startFen = 'start';
  evals.push(await getEval(startFen, depth));
  onProgress(0, parsedMoves.length);

  for (let i = 0; i < parsedMoves.length; i++) {
    if (token !== state.currentAnalysisToken) throw new Error('Analysis cancelled');
    const fen = parsedMoves[i].fen;
    const evalCp = await getEval(fen, depth);
    evals.push(evalCp);
    onProgress(i + 1, parsedMoves.length);
  }

  return evals;
}

function computeMoveAnalysis() {
  state.cpLoss = [];
  state.classifications = [];
  state.moveAccuracies = [];

  for (let i = 0; i < state.parsedMoves.length; i++) {
    const move = state.parsedMoves[i];
    const evalBefore = state.evals[i] ?? 0;
    const evalAfter = state.evals[i + 1] ?? evalBefore;

    const movingPOVBefore = move.color === 'w' ? evalBefore : -evalBefore;
    const movingPOVAfter = move.color === 'w' ? evalAfter : -evalAfter;

    let cpLoss = Math.max(0, movingPOVBefore - movingPOVAfter);

    if (Math.abs(evalBefore) >= 9000 && Math.abs(evalAfter) >= 9000) {
      cpLoss = 0;
    }

    state.cpLoss[i] = Math.round(cpLoss);
    state.classifications[i] = classifyMove(state.cpLoss[i], movingPOVBefore, movingPOVAfter);
    state.moveAccuracies[i] = moveAccuracy(evalBefore, evalAfter, move.color);
  }

  const whiteMoveAcc = state.parsedMoves
    .map((m, i) => (m.color === 'w' ? state.moveAccuracies[i] : null))
    .filter(v => v !== null);
  const blackMoveAcc = state.parsedMoves
    .map((m, i) => (m.color === 'b' ? state.moveAccuracies[i] : null))
    .filter(v => v !== null);

  state.whiteAccuracy = whiteMoveAcc.length ? Math.round(average(whiteMoveAcc) * 10) / 10 : 0;
  state.blackAccuracy = blackMoveAcc.length ? Math.round(average(blackMoveAcc) * 10) / 10 : 0;

  const whiteACPL = average(state.parsedMoves.map((m,i) => m.color==='w' ? state.cpLoss[i] : null).filter(v=>v!==null));
  const blackACPL = average(state.parsedMoves.map((m,i) => m.color==='b' ? state.cpLoss[i] : null).filter(v=>v!==null));
  addLog(`White ACPL: ${whiteACPL.toFixed(1)}, accuracy: ${state.whiteAccuracy.toFixed(1)}%`, 'info');
  addLog(`Black ACPL: ${blackACPL.toFixed(1)}, accuracy: ${state.blackAccuracy.toFixed(1)}%`, 'info');
}

function evaluatePosition(fen) {
  const index = fen === 'start' ? 0 : state.parsedMoves.findIndex((move) => move.fen === fen) + 1;
  const evalCp = index >= 0 ? (state.evals[index] ?? 0) : 0;
  state.currentEval = evalCp;
  updateEvalBar(evalCp);
  return evalCp;
}

const BOARD_OUTLINE_CLASSES = [
  'outline-best', 'outline-excellent', 'outline-good',
  'outline-inaccuracy', 'outline-mistake', 'outline-blunder'
];

function updateBoardOutline(classification) {
  const frame = document.querySelector('.board-frame');
  if (!frame) return;
  BOARD_OUTLINE_CLASSES.forEach(c => frame.classList.remove(c));
  if (classification) frame.classList.add(`outline-${classification}`);
}

function updateBoard() {
  const move = state.parsedMoves[state.currentPly - 1];
  const fen = move ? move.fen : 'start';
  renderBoardFromFen(fen);
  addLog(`Board updated to ply ${state.currentPly}.`, 'info');
  evaluatePosition(fen);
  const classification = state.currentPly > 0 ? state.classifications[state.currentPly - 1] : null;
  updateBoardOutline(classification);
}

function updatePlayers() {
  el.whitePlayerName.textContent = state.headers.White;
  el.blackPlayerName.textContent = state.headers.Black;
  // TODO: Phase 2 — populate accuracy scores for white and black
  el.whiteAccuracy.textContent = state.whiteAccuracy === null ? '—' : `${state.whiteAccuracy.toFixed(1)}%`;
  el.blackAccuracy.textContent = state.blackAccuracy === null ? '—' : `${state.blackAccuracy.toFixed(1)}%`;
}

function updateTurn() {
  const nextTurn = state.currentPly === 0 ? 'w' : state.parsedMoves[state.currentPly - 1].turnAfterMove;
  const whiteToMove = nextTurn === 'w';
  el.turnIndicator.textContent = whiteToMove ? 'White to move' : 'Black to move';
  el.whitePlayerCard.classList.toggle('active', whiteToMove);
  el.blackPlayerCard.classList.toggle('active', !whiteToMove);
}

function badgeClassFor(classification) {
  return classification ? `badge-${classification}` : '';
}

function renderMoveList() {
  if (!state.parsedMoves.length) {
    el.moveList.innerHTML = '<div class="empty-state">Paste a PGN and click Analyse.</div>';
    return;
  }

  const rows = [];
  for (let i = 0; i < state.parsedMoves.length; i += 2) {
    const white = state.parsedMoves[i];
    const black = state.parsedMoves[i + 1];
    const whiteClass = state.classifications[i];
    const blackClass = black ? state.classifications[i + 1] : null;

    rows.push(`
      <div class="move-row-grid">
        <div class="move-no">${white.moveNumber}.</div>
        <button class="move-btn ${state.currentPly === white.ply ? 'current' : ''}" data-ply="${white.ply}">
          ${whiteClass ? `<span class="move-badge ${badgeClassFor(whiteClass)}">${CLASSIFICATION_SYMBOLS[whiteClass]}</span>` : ''}
          <span>${white.san}</span>
        </button>
        ${black
          ? `<button class="move-btn ${state.currentPly === black.ply ? 'current' : ''}" data-ply="${black.ply}">
              ${blackClass ? `<span class="move-badge ${badgeClassFor(blackClass)}">${CLASSIFICATION_SYMBOLS[blackClass]}</span>` : ''}
              <span>${black.san}</span>
            </button>`
          : '<div class="move-btn empty"></div>'}
      </div>
    `);
  }

  el.moveList.innerHTML = rows.join('');
  el.moveList.querySelectorAll('[data-ply]').forEach((btn) => {
    btn.addEventListener('click', () => goToPly(Number(btn.dataset.ply)));
  });
}

function updateCounters() {
  const totalMoves = Math.ceil(state.parsedMoves.length / 2);
  const currentMove = state.currentPly === 0 ? 0 : Math.ceil(state.currentPly / 2);
  el.moveIndicator.textContent = `Move ${currentMove} / ${totalMoves}`;
  el.movesParsed.textContent = String(state.parsedMoves.length);
  el.analysisTime.textContent = state.analysisDurationMs ? `${state.analysisDurationMs} ms` : '—';
  el.prevBtn.disabled = state.currentPly === 0;
  el.nextBtn.disabled = state.currentPly >= state.parsedMoves.length;
}

function updateUi() {
  updatePlayers();
  updateTurn();
  renderMoveList();
  updateCounters();
}

function goToPly(ply) {
  state.currentPly = Math.max(0, Math.min(ply, state.parsedMoves.length));
  updateBoard();
  updateUi();
}

function resetState() {
  state.parsedMoves = [];
  state.currentPly = 0;
  state.headers = { White: 'White', Black: 'Black' };
  state.analysisDurationMs = 0;
  state.evals = [];
  state.cpLoss = [];
  state.classifications = [];
  state.moveAccuracies = [];
  state.whiteAccuracy = null;
  state.blackAccuracy = null;
  state.currentEval = 0;
  renderBoardFromFen('start');
  updateEvalBar(0);
  updateBoardOutline(null);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runEngineAnalysis(token) {
  if (!state.parsedMoves.length) return;
  state.engineBusy = true;
  setStatus('Engine analysing…', 'loading');
  addLog(`Starting engine analysis at depth ${state.analysisDepth}.`, 'info');

  try {
    if (!state.engineReady) {
      addLog('Engine loading…', 'warn');
      await waitForEngineReady();
    }

    const evals = await evaluateAllPositions(state.parsedMoves, state.analysisDepth, token, (current, total) => {
      if (token !== state.currentAnalysisToken) return;
      const progress = total === 0 ? 100 : Math.round((current / total) * 100);
      setProgress(progress);
      const displayCurrent = Math.min(current + 1, total + 1);
      el.overlayText.textContent = `Analysing position ${displayCurrent} / ${total + 1}…`;
      addLog(`Engine progress: ${displayCurrent}/${total + 1}`, 'info');
    });

    if (token !== state.currentAnalysisToken) return;

    state.evals = evals;
    computeMoveAnalysis();
    updateUi();
    updateBoard();
    setStatus('Engine complete', 'success');
    addLog('Engine analysis complete.', 'ok');
    showSuccess(`Loaded successfully in ${state.analysisDurationMs} ms. Engine analysis complete at depth ${state.analysisDepth}.`);
  } catch (error) {
    if (String(error.message || error).includes('cancelled')) {
      addLog('Previous engine analysis cancelled.', 'warn');
    } else {
      addLog(`Engine analysis failed: ${error.message || error}`, 'error');
      showError(error.message || 'Engine analysis failed.');
      setStatus('Engine error', 'error');
    }
  } finally {
    if (token === state.currentAnalysisToken) {
      state.engineBusy = false;
      hideOverlay();
      setProgress(100);
    }
  }
}

async function analysePgn() {
  clearMessages();
  addLog('Analyse button clicked.', 'info');

  if (state.engineBusy && state.engine) {
    state.currentAnalysisToken += 1;
    state.engine.postMessage('stop');
    addLog('Stopped previous engine analysis.', 'warn');
  }

  state.currentAnalysisToken += 1;
  const token = state.currentAnalysisToken;

  setProgress(8);
  setStatus('Analysing…', 'loading');
  showOverlay('Parsing PGN and preparing board…');
  el.analyseBtn.disabled = true;
  state.analysisDepth = Number(el.depthSelect?.value || 13);

  const started = performance.now();

  try {
    addLog('Step 1/4: waiting briefly to show loading state.', 'info');
    await sleep(120);
    setProgress(25);
    addLog('Step 2/4: parsing PGN input.', 'info');
    const result = parsePgn(el.pgnInput.value);
    setProgress(55);
    addLog('Step 3/4: updating app state.', 'info');
    state.headers = result.headers;
    state.parsedMoves = result.parsedMoves;
    state.currentPly = 0;
    state.evals = [];
    state.cpLoss = [];
    state.classifications = [];
    state.moveAccuracies = [];
    state.whiteAccuracy = null;
    state.blackAccuracy = null;
    updateBoard();
    updateUi();
    setProgress(85);
    addLog('Step 4/4: finalising UI render.', 'info');
    state.analysisDurationMs = Math.round(performance.now() - started);
    updateCounters();
    hideOverlay();
    setProgress(100);
    setStatus('Ready', 'success');
    addLog(`Phase 1 completed in ${state.analysisDurationMs} ms.`, 'ok');
    showSuccess(`Loaded successfully in ${state.analysisDurationMs} ms. Starting engine analysis...`);
    showOverlay('Analysing with engine…');
    runEngineAnalysis(token);
  } catch (error) {
    resetState();
    updateUi();
    hideOverlay();
    setProgress(100);
    setStatus('Error', 'error');
    addLog(`Analysis failed: ${error.message || error}`, 'error');
    showError(error.message || 'Something went wrong while analysing the PGN.');
  } finally {
    el.analyseBtn.disabled = false;
  }
}

function resetApp() {
  clearMessages();
  if (state.engineBusy && state.engine) {
    state.currentAnalysisToken += 1;
    state.engine.postMessage('stop');
    state.engineBusy = false;
  }
  resetState();
  updateUi();
  setProgress(0);
  setStatus('Idle');
  el.pgnInput.value = SAMPLE_PGN;
  addLog('Application reset. Sample PGN loaded.', 'warn');
}

function bindEvents() {
  el.prevBtn.addEventListener('click', () => goToPly(state.currentPly - 1));
  el.nextBtn.addEventListener('click', () => goToPly(state.currentPly + 1));
  el.analyseBtn.addEventListener('click', analysePgn);
  el.resetBtn.addEventListener('click', resetApp);
  el.clearLogBtn.addEventListener('click', () => {
    state.logs = [];
    el.debugLog.innerHTML = '';
    addLog('Runtime log cleared.', 'warn');
  });
  el.depthSelect?.addEventListener('change', () => {
    state.analysisDepth = Number(el.depthSelect.value || 13);
    addLog(`Analysis depth changed to ${state.analysisDepth}.`, 'info');
  });

  document.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT';

    if (typing) {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        analysePgn();
      }
      return;
    }

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goToPly(state.currentPly - 1);
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      goToPly(state.currentPly + 1);
    }
  });
}

function bootstrap() {
  addLog('Boot sequence started.', 'info');
  addLog(`Chess.js available: ${typeof Chess === 'function'}`, typeof Chess === 'function' ? 'ok' : 'error');
  addLog('Built-in HTML board renderer enabled.', 'ok');
  initBoard();
  bindEvents();
  resetApp();
  initEngine();
  addLog('Boot sequence completed.', 'ok');
}

window.addEventListener('DOMContentLoaded', bootstrap);

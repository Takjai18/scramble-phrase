// ============================================================================
// 《翻方言》 (scramble-phrase) — Single Cloudflare Worker + Durable Object
// Mode C Authoritative Multiplayer Engine + Static Assets Server
// ============================================================================

export const GAME_CONFIG = Object.freeze({
  SLUG: 'scramble-phrase',
  DEPLOY_URL: 'https://scramble-phrase.ymtwill.workers.dev/',
  DEFAULT_ROUNDS: 10,
  MIN_ROUNDS: 1,
  MAX_ROUNDS: 30,
  DEFAULT_TIME_LIMIT_SEC: 45,
  MIN_TIME_LIMIT_SEC: 15,
  MAX_TIME_LIMIT_SEC: 120,
  DEFAULT_HINT_INTERVAL_SEC: 12,
  MIN_HINT_INTERVAL_SEC: 0,
  MAX_HINT_INTERVAL_SEC: 30,
  BASE_SCORE: 100,
  SPEED_BONUS_MAX: 100,
  FIRST_SOLVER_BONUS: 50,
  COMBO_TIERS: Object.freeze([
    Object.freeze({ minStreak: 6, mult: 2.0 }),
    Object.freeze({ minStreak: 4, mult: 1.5 }),
    Object.freeze({ minStreak: 2, mult: 1.2 }),
  ]),
  WRONG_COOLDOWN_MS: 1200,
  MAX_PLAYERS: 60,
  MAX_PROMPTS: 200,
  MAX_HINT_RATIO: 0.65,
  PING_INTERVAL_MS: 20000,
  INTRO_DURATION_MS: 2200,
});

export const PHASES = Object.freeze({
  LOBBY: 'LOBBY',
  ROUND_INTRO: 'ROUND_INTRO',
  PLAYING: 'PLAYING',
  ROUND_REVEAL: 'ROUND_REVEAL',
  SETTLEMENT: 'SETTLEMENT',
});

/**
 * Strip whitespace and common punctuation so tile matching is fair and unambiguous.
 */
export function normalizePhrase(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/[\s，,。\.、！？!\?；;：:「」『』《》〈〉（）\(\)""''—\-…·]+/g, '');
}

export function charLength(str) {
  return Array.from(str || '').length;
}

/**
 * Fisher-Yates shuffle that guarantees the scrambled order is NEVER identical
 * to the original phrase (provided at least 2 distinct characters exist).
 */
export function scramblePhrase(cleanText, rng = Math.random) {
  const chars = Array.from(cleanText);
  const n = chars.length;
  if (n <= 1) return chars.map((ch, idx) => ({ id: `t${idx}`, char: ch }));

  const uniqueCount = new Set(chars).size;
  if (uniqueCount <= 1) {
    return chars.map((ch, idx) => ({ id: `t${idx}`, char: ch }));
  }

  let best = null;
  let bestDisplaced = -1;

  for (let attempt = 0; attempt < 24; attempt++) {
    const arr = chars.slice();
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    const joined = arr.join('');
    if (joined !== cleanText) {
      let displaced = 0;
      for (let i = 0; i < n; i++) {
        if (arr[i] !== chars[i]) displaced++;
      }
      if (displaced === n) {
        best = arr;
        break;
      }
      if (displaced > bestDisplaced) {
        bestDisplaced = displaced;
        best = arr;
      }
    }
  }

  // Deterministic fallback if random attempts somehow matched original
  if (!best || best.join('') === cleanText) {
    best = chars.slice(1).concat(chars[0]);
    if (best.join('') === cleanText) {
      const swapIdx = chars.findIndex((c) => c !== chars[0]);
      best = chars.slice();
      if (swapIdx > 0) {
        best[0] = chars[swapIdx];
        best[swapIdx] = chars[0];
      }
    }
  }

  return best.map((ch, idx) => ({ id: `t${idx}`, char: ch }));
}

/**
 * Compute progressive hint reveal order: first char, last char, then spaced interior anchors.
 */
export function computeHintOrder(length) {
  if (length <= 0) return [];
  if (length === 1) return [0];
  const order = [0, length - 1];
  const visited = new Set(order);

  const queue = [[0, length - 1]];
  while (queue.length > 0 && order.length < length) {
    const [left, right] = queue.shift();
    if (right - left <= 1) continue;
    const mid = Math.floor((left + right) / 2);
    if (!visited.has(mid)) {
      visited.add(mid);
      order.push(mid);
    }
    queue.push([left, mid], [mid, right]);
  }
  return order;
}

export function getComboMultiplier(streak) {
  for (const tier of GAME_CONFIG.COMBO_TIERS) {
    if (streak >= tier.minStreak) return tier.mult;
  }
  return 1.0;
}

/**
 * Deterministic tie-breaking leaderboard:
 * 1. score DESC
 * 2. average solve time ASC (solvers ahead of non-solvers on tie)
 * 3. maxStreak DESC
 * 4. joinedAt ASC
 */
export function computeRankings(playersIterable) {
  const list = Array.from(playersIterable).map((p) => {
    const avgSolveMs = p.solvedCount > 0 ? Math.round(p.totalSolveMs / p.solvedCount) : Number.MAX_SAFE_INTEGER;
    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      score: p.score,
      streak: p.streak,
      maxStreak: p.maxStreak,
      solvedCount: p.solvedCount,
      avgSolveMs: p.solvedCount > 0 ? avgSolveMs : null,
      _sortAvg: avgSolveMs,
      connected: Boolean(p.connected),
      joinedAt: p.joinedAt || 0,
    };
  });

  list.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a._sortAvg !== b._sortAvg) return a._sortAvg - b._sortAvg;
    if (b.maxStreak !== a.maxStreak) return b.maxStreak - a.maxStreak;
    return a.joinedAt - b.joinedAt;
  });

  return list.map(({ _sortAvg, ...rest }, index) => ({
    ...rest,
    rank: index + 1,
  }));
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeText(str, maxLen) {
  if (typeof str !== 'string') return '';
  return Array.from(str.replace(/[\u0000-\u001F\u007F]/g, '').trim()).slice(0, maxLen).join('');
}

// ============================================================================
// Durable Object: ScrambleRoom
// ============================================================================
export class ScrambleRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.nowFn = () => Date.now();
    this.rngFn = () => Math.random();

    this.sockets = new Map(); // ws -> { role: 'host'|'player', playerId?: string, hostToken?: string }
    this.hostToken = null;
    this.roomPin = '';

    this.config = {
      rounds: GAME_CONFIG.DEFAULT_ROUNDS,
      timeLimitSec: GAME_CONFIG.DEFAULT_TIME_LIMIT_SEC,
      hintIntervalSec: GAME_CONFIG.DEFAULT_HINT_INTERVAL_SEC,
    };

    this.phase = PHASES.LOBBY;
    this.players = new Map(); // playerId -> playerObj
    this.promptDeck = []; // sanitized prompts provided by host on start
    this.usedPromptIds = new Set();

    this.currentRound = 0;
    this.totalRounds = GAME_CONFIG.DEFAULT_ROUNDS;
    this.currentRoundId = null;
    this.currentPrompt = null; // { id, text, category, note }
    this.currentCleanText = '';
    this.scrambledTiles = [];
    this.hintOrder = [];
    this.revealedHintCount = 0;

    this.roundStartMs = 0;
    this.roundEndsAt = 0;
    this.nextHintAt = 0;
    this.paused = false;
    this.pausedAt = 0;
    this.pausedAccumMs = 0;

    this.roundSolved = new Map(); // playerId -> solveRecord
    this.roundSolvedOrder = [];
    this.lastEventNote = '';
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response(JSON.stringify({ ok: true, phase: this.phase, players: this.players.size }), {
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const role = url.searchParams.get('role') === 'host' ? 'host' : 'player';
    const pin = sanitizeText(url.searchParams.get('pin') || '', 8).toUpperCase();
    if (pin && !this.roomPin) this.roomPin = pin;

    const hostToken = sanitizeText(url.searchParams.get('token') || '', 64);
    const playerId = sanitizeText(url.searchParams.get('playerId') || '', 64);

    server.accept();

    if (role === 'host') {
      if (!this.hostToken) {
        this.hostToken = hostToken || crypto.randomUUID();
      } else if (hostToken !== this.hostToken) {
        // Reject ANY missing or mismatched token whenever a live host is connected
        const hasLiveHost = Array.from(this.sockets.values()).some((m) => m.role === 'host');
        if (hasLiveHost) {
          this._safeSend(server, {
            type: 'ERROR',
            code: 'HOST_OCCUPIED',
            message: '呢個房間已經有主持連線緊，請開新房或用返原本主持裝置。',
          });
          server.close(4003, 'Host occupied');
          return new Response(null, { status: 101, webSocket: client });
        }
        // Reclaiming abandoned room: rotate token cleanly
        this.hostToken = hostToken || crypto.randomUUID();
      }
      this.sockets.set(server, { role: 'host', hostToken: this.hostToken });
    } else {
      this.sockets.set(server, { role: 'player', playerId: playerId || null });
    }

    server.addEventListener('message', (event) => {
      this.handleMessage(server, event.data).catch((err) => {
        this._safeSend(server, {
          type: 'ERROR',
          code: 'INTERNAL_ERROR',
          message: `伺服器處理訊息時出錯：${err?.message || '未知錯誤'}`,
        });
      });
    });

    const onDisconnect = () => {
      this.handleDisconnect(server).catch(() => {});
    };
    server.addEventListener('close', onDisconnect);
    server.addEventListener('error', onDisconnect);

    this._safeSend(server, this.buildStatePayload(role, playerId || null));

    return new Response(null, { status: 101, webSocket: client });
  }

  async handleDisconnect(ws) {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    this.sockets.delete(ws);

    if (meta.role === 'player' && meta.playerId && this.players.has(meta.playerId)) {
      const stillConnected = Array.from(this.sockets.values()).some(
        (m) => m.role === 'player' && m.playerId === meta.playerId
      );
      if (!stillConnected) {
        const p = this.players.get(meta.playerId);
        p.connected = false;
        const advanced = await this._checkAllConnectedSolved();
        if (!advanced) this.broadcastState();
      }
    }
  }

  async handleMessage(ws, rawData) {
    let msg;
    try {
      msg = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
    } catch {
      this._safeSend(ws, { type: 'ERROR', code: 'BAD_JSON', message: '無效的訊息格式。' });
      return;
    }
    if (!msg || typeof msg.type !== 'string') {
      this._safeSend(ws, { type: 'ERROR', code: 'MISSING_TYPE', message: '訊息缺少類型欄位。' });
      return;
    }

    const meta = this.sockets.get(ws);
    if (!meta) return;

    if (msg.type === 'PING') {
      this._safeSend(ws, { type: 'PONG', serverNow: this.nowFn() });
      return;
    }

    if (msg.type === 'PLAYER_JOIN') {
      this._handlePlayerJoin(ws, meta, msg);
      return;
    }

    if (msg.type === 'SUBMIT') {
      await this._handlePlayerSubmit(ws, meta, msg);
      return;
    }

    if (msg.type.startsWith('HOST_')) {
      if (meta.role !== 'host' || !meta.hostToken || meta.hostToken !== this.hostToken) {
        this._safeSend(ws, { type: 'ERROR', code: 'UNAUTHORIZED', message: '只有主持可以執行此操作。' });
        return;
      }
      await this._handleHostCommand(ws, msg);
      return;
    }

    this._safeSend(ws, { type: 'ERROR', code: 'UNKNOWN_TYPE', message: `未支援的指令：${msg.type}` });
  }

  _handlePlayerJoin(ws, meta, msg) {
    const pid = sanitizeText(msg.playerId || meta.playerId || '', 64) || `p_${this.nowFn()}_${Math.floor(this.rngFn() * 1e6)}`;
    const name = sanitizeText(msg.name || '', 16) || '匿名團友';
    const avatar = sanitizeText(msg.avatar || '🦊', 4) || '🦊';

    if (!this.players.has(pid) && this.players.size >= GAME_CONFIG.MAX_PLAYERS) {
      this._safeSend(ws, { type: 'ERROR', code: 'ROOM_FULL', message: `房間已滿（上限 ${GAME_CONFIG.MAX_PLAYERS} 人）。` });
      return;
    }

    meta.role = 'player';
    meta.playerId = pid;

    const existing = this.players.get(pid);
    if (existing) {
      existing.name = name;
      existing.avatar = avatar;
      existing.connected = true;
    } else {
      this.players.set(pid, {
        id: pid,
        name,
        avatar,
        score: 0,
        streak: 0,
        maxStreak: 0,
        solvedCount: 0,
        totalSolveMs: 0,
        cooldownUntil: 0,
        connected: true,
        joinedAt: this.nowFn(),
      });
    }

    this._safeSend(ws, { type: 'JOIN_ACK', playerId: pid, name, avatar });
    this.broadcastState();
  }

  async _handlePlayerSubmit(ws, meta, msg) {
    if (meta.role !== 'player' || !meta.playerId || !this.players.has(meta.playerId)) {
      this._safeSend(ws, { type: 'SUBMIT_RESULT', ok: false, reason: 'NOT_JOINED', message: '請先輸入暱稱加入房間。' });
      return;
    }

    const player = this.players.get(meta.playerId);
    const now = this.nowFn();

    if (this.phase !== PHASES.PLAYING || this.paused) {
      this._safeSend(ws, { type: 'SUBMIT_RESULT', ok: false, reason: 'NOT_PLAYING', message: '依家未開始作答或已暫停。' });
      return;
    }

    if (msg.roundId !== this.currentRoundId) {
      this._safeSend(ws, { type: 'SUBMIT_RESULT', ok: false, reason: 'STALE_ROUND', message: '呢題已經完咗喇！' });
      return;
    }

    if (now > this.roundEndsAt) {
      await this._transitionToReveal('時間到！');
      this._safeSend(ws, { type: 'SUBMIT_RESULT', ok: false, reason: 'TIME_UP', message: '時間剛剛好到咗！' });
      return;
    }

    if (this.roundSolved.has(player.id)) {
      this._safeSend(ws, { type: 'SUBMIT_RESULT', ok: false, reason: 'ALREADY_SOLVED', message: '你呢題已經破譯成功！' });
      return;
    }

    if (now < (player.cooldownUntil || 0)) {
      const waitMs = player.cooldownUntil - now;
      this._safeSend(ws, {
        type: 'SUBMIT_RESULT',
        ok: false,
        reason: 'COOLDOWN',
        waitMs,
        message: '慢少少再試，差啲就中！',
      });
      return;
    }

    const submitted = normalizePhrase(msg.answer || '');
    if (!submitted || submitted !== this.currentCleanText) {
      player.cooldownUntil = now + GAME_CONFIG.WRONG_COOLDOWN_MS;
      this._safeSend(ws, {
        type: 'SUBMIT_RESULT',
        ok: false,
        reason: 'WRONG',
        cooldownMs: GAME_CONFIG.WRONG_COOLDOWN_MS,
        message: '次序仲差少少，再調整下字塊！',
      });
      return;
    }

    // Atomic Correct Solve!
    const totalMs = this.config.timeLimitSec * 1000;
    const elapsedMs = Math.max(50, Math.min(totalMs, now - this.roundStartMs - this.pausedAccumMs));
    const speedRatio = Math.max(0, (totalMs - elapsedMs) / totalMs);
    const speedBonus = Math.round(GAME_CONFIG.SPEED_BONUS_MAX * speedRatio);
    const isFirst = this.roundSolvedOrder.length === 0;
    const firstBonus = isFirst ? GAME_CONFIG.FIRST_SOLVER_BONUS : 0;

    player.streak += 1;
    if (player.streak > player.maxStreak) player.maxStreak = player.streak;
    player.solvedCount += 1;
    player.totalSolveMs += elapsedMs;

    const mult = getComboMultiplier(player.streak);
    const points = Math.round((GAME_CONFIG.BASE_SCORE + speedBonus + firstBonus) * mult);
    player.score += points;

    const solveRecord = {
      playerId: player.id,
      name: player.name,
      avatar: player.avatar,
      rank: this.roundSolvedOrder.length + 1,
      elapsedMs,
      points,
      base: GAME_CONFIG.BASE_SCORE,
      speedBonus,
      firstBonus,
      streak: player.streak,
      mult,
    };

    this.roundSolved.set(player.id, solveRecord);
    this.roundSolvedOrder.push(solveRecord);

    this._safeSend(ws, { type: 'SUBMIT_RESULT', ok: true, solve: solveRecord });
    this._broadcast({ type: 'PLAYER_SOLVED', solve: solveRecord });

    const allSolved = await this._checkAllConnectedSolved();
    if (!allSolved) {
      this.broadcastState();
    }
  }

  async _checkAllConnectedSolved() {
    if (this.phase !== PHASES.PLAYING) return false;
    const connectedPlayers = Array.from(this.players.values()).filter((p) => p.connected);
    if (connectedPlayers.length > 0 && connectedPlayers.every((p) => this.roundSolved.has(p.id))) {
      await this._transitionToReveal('全場所有團友都破譯成功！');
      return true;
    }
    return false;
  }

  async _handleHostCommand(ws, msg) {
    switch (msg.type) {
      case 'HOST_UPDATE_CONFIG': {
        if (msg.config) {
          this.config.rounds = clampInt(msg.config.rounds, GAME_CONFIG.MIN_ROUNDS, GAME_CONFIG.MAX_ROUNDS, this.config.rounds);
          this.config.timeLimitSec = clampInt(msg.config.timeLimitSec, GAME_CONFIG.MIN_TIME_LIMIT_SEC, GAME_CONFIG.MAX_TIME_LIMIT_SEC, this.config.timeLimitSec);
          this.config.hintIntervalSec = clampInt(msg.config.hintIntervalSec, GAME_CONFIG.MIN_HINT_INTERVAL_SEC, GAME_CONFIG.MAX_HINT_INTERVAL_SEC, this.config.hintIntervalSec);
        }
        this.broadcastState();
        break;
      }

      case 'HOST_START': {
        if (this.phase !== PHASES.LOBBY && this.phase !== PHASES.SETTLEMENT) {
          return;
        }
        if (msg.config) {
          this.config.rounds = clampInt(msg.config.rounds, GAME_CONFIG.MIN_ROUNDS, GAME_CONFIG.MAX_ROUNDS, this.config.rounds);
          this.config.timeLimitSec = clampInt(msg.config.timeLimitSec, GAME_CONFIG.MIN_TIME_LIMIT_SEC, GAME_CONFIG.MAX_TIME_LIMIT_SEC, this.config.timeLimitSec);
          this.config.hintIntervalSec = clampInt(msg.config.hintIntervalSec, GAME_CONFIG.MIN_HINT_INTERVAL_SEC, GAME_CONFIG.MAX_HINT_INTERVAL_SEC, this.config.hintIntervalSec);
        }
        const rawPrompts = Array.isArray(msg.prompts) ? msg.prompts : [];
        const cleanDeck = [];
        const seenTexts = new Set();
        for (let i = 0; i < rawPrompts.length && cleanDeck.length < GAME_CONFIG.MAX_PROMPTS; i++) {
          const item = rawPrompts[i];
          const text = normalizePhrase(item?.text || '');
          const chars = Array.from(text);
          if (chars.length < 2 || chars.length > 28) continue;
          if (new Set(chars).size < 2) continue;
          if (seenTexts.has(text)) continue;
          seenTexts.add(text);
          cleanDeck.push({
            id: sanitizeText(String(item.id || `q_${i}`), 48),
            text,
            category: sanitizeText(String(item.category || '自訂題目'), 24),
            note: sanitizeText(String(item.note || ''), 80),
          });
        }

        if (cleanDeck.length === 0) {
          this._safeSend(ws, { type: 'ERROR', code: 'EMPTY_DECK', message: '題庫無有效題目，請先揀選最少一個分類或貼上自訂句子。' });
          return;
        }

        for (const p of this.players.values()) {
          p.score = 0;
          p.streak = 0;
          p.maxStreak = 0;
          p.solvedCount = 0;
          p.totalSolveMs = 0;
          p.cooldownUntil = 0;
        }

        for (let i = cleanDeck.length - 1; i > 0; i--) {
          const j = Math.floor(this.rngFn() * (i + 1));
          const tmp = cleanDeck[i];
          cleanDeck[i] = cleanDeck[j];
          cleanDeck[j] = tmp;
        }

        this.promptDeck = cleanDeck;
        this.usedPromptIds.clear();
        this.currentRound = 0;
        this.totalRounds = Math.min(this.config.rounds, cleanDeck.length);
        await this._startNextRoundIntro();
        break;
      }

      case 'HOST_BEGIN_PLAY': {
        if (this.phase === PHASES.ROUND_INTRO) {
          await this._beginPlayingRound();
        }
        break;
      }

      case 'HOST_NEXT_ROUND': {
        if (this.phase === PHASES.ROUND_REVEAL) {
          if (this.currentRound >= this.totalRounds || this.promptDeck.length === 0) {
            await this._transitionToSettlement();
          } else {
            await this._startNextRoundIntro();
          }
        } else if (this.phase === PHASES.ROUND_INTRO) {
          await this._beginPlayingRound();
        }
        break;
      }

      case 'HOST_REVEAL': {
        if (this.phase === PHASES.PLAYING || this.phase === PHASES.ROUND_INTRO) {
          await this._transitionToReveal('主持揭曉答案');
        }
        break;
      }

      case 'HOST_SKIP': {
        if (this.phase === PHASES.PLAYING || this.phase === PHASES.ROUND_INTRO) {
          await this._transitionToReveal('主持跳過此題');
        }
        break;
      }

      case 'HOST_HINT': {
        if (this.phase === PHASES.PLAYING) {
          this._revealOneMoreHint();
          this.broadcastState();
        }
        break;
      }

      case 'HOST_PAUSE': {
        if (this.phase === PHASES.PLAYING && !this.paused) {
          this.paused = true;
          this.pausedAt = this.nowFn();
          await this._clearAlarm();
          this.broadcastState();
        }
        break;
      }

      case 'HOST_RESUME': {
        if (this.phase === PHASES.PLAYING && this.paused) {
          const now = this.nowFn();
          const delta = Math.max(0, now - this.pausedAt);
          this.pausedAccumMs += delta;
          this.roundEndsAt += delta;
          if (this.nextHintAt > 0) this.nextHintAt += delta;
          this.paused = false;
          this.pausedAt = 0;
          await this._scheduleNextAlarm();
          this.broadcastState();
        }
        break;
      }

      case 'HOST_ADJUST_SCORE': {
        const targetId = sanitizeText(msg.playerId || '', 64);
        const delta = clampInt(msg.delta, -1000, 1000, 0);
        if (this.players.has(targetId) && delta !== 0) {
          const p = this.players.get(targetId);
          p.score = Math.max(0, p.score + delta);
          this.broadcastState();
        }
        break;
      }

      case 'HOST_KICK': {
        const targetId = sanitizeText(msg.playerId || '', 64);
        if (this.players.has(targetId)) {
          this.players.delete(targetId);
          for (const [sock, m] of this.sockets.entries()) {
            if (m.role === 'player' && m.playerId === targetId) {
              this._safeSend(sock, { type: 'KICKED', message: '主持已將你移出房間。' });
              try { sock.close(4001, 'Kicked'); } catch {}
              this.sockets.delete(sock);
            }
          }
          const advanced = await this._checkAllConnectedSolved();
          if (!advanced) this.broadcastState();
        }
        break;
      }

      case 'HOST_SETTLE': {
        await this._transitionToSettlement();
        break;
      }

      case 'HOST_RESET': {
        this.phase = PHASES.LOBBY;
        this.currentRound = 0;
        this.currentRoundId = null;
        this.currentPrompt = null;
        this.currentCleanText = '';
        this.scrambledTiles = [];
        this.hintOrder = [];
        this.revealedHintCount = 0;
        this.paused = false;
        this.pausedAt = 0;
        this.pausedAccumMs = 0;
        this.roundSolved.clear();
        this.roundSolvedOrder = [];
        this.usedPromptIds.clear();
        for (const p of this.players.values()) {
          p.score = 0;
          p.streak = 0;
          p.maxStreak = 0;
          p.solvedCount = 0;
          p.totalSolveMs = 0;
          p.cooldownUntil = 0;
        }
        await this._clearAlarm();
        this.broadcastState();
        break;
      }

      default:
        this._safeSend(ws, { type: 'ERROR', code: 'UNKNOWN_HOST_CMD', message: `未知的主持指令：${msg.type}` });
    }
  }

  async _startNextRoundIntro() {
    // Mutate state & phase synchronously BEFORE any await to prevent double-click re-entrancy races
    let prompt = null;
    while (this.promptDeck.length > 0) {
      const candidate = this.promptDeck.shift();
      if (!this.usedPromptIds.has(candidate.id)) {
        this.usedPromptIds.add(candidate.id);
        prompt = candidate;
        break;
      }
    }

    if (!prompt) {
      await this._transitionToSettlement();
      return;
    }

    this.phase = PHASES.ROUND_INTRO;
    this.currentRound += 1;
    const now = this.nowFn();
    this.currentRoundId = `r${this.currentRound}_${now}`;
    this.currentPrompt = prompt;
    this.currentCleanText = normalizePhrase(prompt.text);
    this.scrambledTiles = scramblePhrase(this.currentCleanText, this.rngFn);
    this.hintOrder = computeHintOrder(charLength(this.currentCleanText));
    this.revealedHintCount = 0;
    this.roundSolved.clear();
    this.roundSolvedOrder = [];
    this.paused = false;
    this.pausedAt = 0;
    this.pausedAccumMs = 0;
    this.lastEventNote = '';
    this.roundStartMs = now + GAME_CONFIG.INTRO_DURATION_MS;

    await this._clearAlarm();
    await this._setAlarm(this.roundStartMs);
    this.broadcastState();
  }

  async _beginPlayingRound() {
    if (this.phase !== PHASES.ROUND_INTRO) return;
    const now = this.nowFn();
    this.phase = PHASES.PLAYING;
    this.roundStartMs = now;
    this.paused = false;
    this.pausedAt = 0;
    this.pausedAccumMs = 0;
    this.roundEndsAt = now + this.config.timeLimitSec * 1000;
    this.nextHintAt =
      this.config.hintIntervalSec > 0
        ? now + this.config.hintIntervalSec * 1000
        : 0;

    await this._scheduleNextAlarm();
    this.broadcastState();
  }

  _getMaxHints() {
    const len = charLength(this.currentCleanText);
    if (len <= 2) return 0;
    return Math.max(1, Math.min(len - 1, Math.floor(len * GAME_CONFIG.MAX_HINT_RATIO)));
  }

  _revealOneMoreHint() {
    const maxHints = this._getMaxHints();
    if (this.revealedHintCount < maxHints && this.revealedHintCount < this.hintOrder.length) {
      this.revealedHintCount += 1;
      return true;
    }
    return false;
  }

  async _transitionToReveal(reasonNote = '') {
    if (this.phase === PHASES.ROUND_REVEAL || this.phase === PHASES.SETTLEMENT) return;
    this.phase = PHASES.ROUND_REVEAL;
    this.paused = false;
    this.lastEventNote = reasonNote;

    for (const p of this.players.values()) {
      if (!this.roundSolved.has(p.id)) {
        p.streak = 0;
      }
    }

    await this._clearAlarm();
    this.broadcastState();
  }

  async _transitionToSettlement() {
    this.phase = PHASES.SETTLEMENT;
    this.paused = false;
    await this._clearAlarm();
    this.broadcastState();
  }

  async alarm() {
    const now = this.nowFn();

    if (this.phase === PHASES.ROUND_INTRO) {
      await this._beginPlayingRound();
      return;
    }

    if (this.phase !== PHASES.PLAYING || this.paused) return;

    if (now >= this.roundEndsAt) {
      await this._transitionToReveal('時間到！');
      return;
    }

    if (this.config.hintIntervalSec > 0 && this.nextHintAt > 0 && now >= this.nextHintAt) {
      const revealed = this._revealOneMoreHint();
      if (revealed && this.revealedHintCount < this._getMaxHints()) {
        this.nextHintAt = now + this.config.hintIntervalSec * 1000;
      } else {
        this.nextHintAt = 0;
      }
      this.broadcastState();
    }

    await this._scheduleNextAlarm();
  }

  async _scheduleNextAlarm() {
    if (this.phase !== PHASES.PLAYING || this.paused) return;
    let nextTs = this.roundEndsAt;
    if (
      this.config.hintIntervalSec > 0 &&
      this.nextHintAt > 0 &&
      this.nextHintAt < nextTs &&
      this.revealedHintCount < this._getMaxHints()
    ) {
      nextTs = this.nextHintAt;
    }
    await this._setAlarm(nextTs);
  }

  async _setAlarm(ts) {
    if (this.state && this.state.storage && typeof this.state.storage.setAlarm === 'function') {
      await this.state.storage.setAlarm(ts);
    }
  }

  async _clearAlarm() {
    if (this.state && this.state.storage && typeof this.state.storage.deleteAlarm === 'function') {
      await this.state.storage.deleteAlarm();
    }
  }

  getRevealedHints() {
    const chars = Array.from(this.currentCleanText);
    const hints = [];
    for (let i = 0; i < this.revealedHintCount && i < this.hintOrder.length; i++) {
      const pos = this.hintOrder[i];
      if (pos >= 0 && pos < chars.length) {
        hints.push({ index: pos, char: chars[pos] });
      }
    }
    return hints;
  }

  buildStatePayload(role, playerId) {
    const now = this.nowFn();
    const isRevealed = this.phase === PHASES.ROUND_REVEAL || this.phase === PHASES.SETTLEMENT;
    const rankings = computeRankings(this.players.values());
    const remainingMs =
      this.phase === PHASES.PLAYING
        ? Math.max(0, this.roundEndsAt - (this.paused ? this.pausedAt : now))
        : 0;
    const nextHintMs =
      this.phase === PHASES.PLAYING && this.nextHintAt > 0 && this.revealedHintCount < this._getMaxHints()
        ? Math.max(0, this.nextHintAt - (this.paused ? this.pausedAt : now))
        : 0;

    const mySolve = playerId && this.roundSolved.has(playerId) ? this.roundSolved.get(playerId) : null;
    const me = playerId && this.players.has(playerId) ? this.players.get(playerId) : null;

    return {
      type: 'STATE_SYNC',
      serverNow: now,
      roomPin: this.roomPin,
      phase: this.phase,
      paused: this.paused,
      config: { ...this.config },
      currentRound: this.currentRound,
      totalRounds: this.totalRounds,
      currentRoundId: this.currentRoundId,
      remainingMs,
      nextHintMs,
      lastEventNote: this.lastEventNote,
      prompt: this.currentPrompt
        ? {
            category: this.currentPrompt.category,
            length: charLength(this.currentCleanText),
            scrambledTiles: this.scrambledTiles,
            revealedHints: this.getRevealedHints(),
            maxHints: this._getMaxHints(),
            answer: isRevealed ? this.currentCleanText : null,
            note: isRevealed ? this.currentPrompt.note : null,
          }
        : null,
      solvedOrder: this.roundSolvedOrder,
      solvedCount: this.roundSolvedOrder.length,
      connectedCount: rankings.filter((p) => p.connected).length,
      rankings,
      me: me
        ? {
            id: me.id,
            name: me.name,
            avatar: me.avatar,
            score: me.score,
            streak: me.streak,
            maxStreak: me.maxStreak,
            solvedThisRound: Boolean(mySolve),
            solveRecord: mySolve,
          }
        : null,
      hostToken: role === 'host' ? this.hostToken : undefined,
    };
  }

  broadcastState() {
    for (const [ws, meta] of this.sockets.entries()) {
      this._safeSend(ws, this.buildStatePayload(meta.role, meta.playerId || null));
    }
  }

  _broadcast(payload) {
    const str = JSON.stringify(payload);
    for (const ws of this.sockets.keys()) {
      try {
        ws.send(str);
      } catch {
        // Disconnect handler will clean up dead sockets
      }
    }
  }

  _safeSend(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Socket closed mid-send; ignore safely
    }
  }
}

// ============================================================================
// Worker Entrypoint
// ============================================================================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return new Response(
        JSON.stringify({ status: 'ok', game: GAME_CONFIG.SLUG, ts: Date.now() }),
        { headers: { 'content-type': 'application/json; charset=utf-8' } }
      );
    }

    const roomMatch = url.pathname.match(/^\/api\/room\/([A-Za-z0-9]{4,8})$/);
    if (roomMatch) {
      const pin = roomMatch[1].toUpperCase();
      const id = env.SCRAMBLE_ROOMS.idFromName(pin);
      const stub = env.SCRAMBLE_ROOMS.get(id);
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set('pin', pin);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};

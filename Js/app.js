/**
 * THE LOOP — app.js
 * -------------------------------------------------------
 * A single-file state machine that renders every screen of
 * the game into #app. No framework, no build step, no
 * network calls — everything needed to play lives in this
 * bundle plus words.js.
 *
 * Screens (S.screen):
 *   setup -> handoff -> reveal -> (repeat per player) -> discussion
 *   -> voteHandoff -> vote -> (repeat per voter) -> tieDefense?
 *   -> challengeHandoff -> challenge -> gameOver
 *
 * See README.md for how to extend the word bank or tweak rules.
 */

(() => {
  "use strict";

  /* ============================= Constants ============================= */

  const MIN_PLAYERS = 3;
  const MAX_PLAYERS = 12;
  const DEFAULT_DISCUSSION_MINUTES = 3;
  const MIN_DISCUSSION_MINUTES = 1;
  const MAX_DISCUSSION_MINUTES = 15;
  const CUSTOM_CATEGORIES_KEY = "loop_custom_categories_v1";
  const LAST_SETUP_KEY = "loop_last_setup_v1";

  const SENSITIVE_SCREENS = ["reveal", "vote", "challenge"];
  const COVER_FOR = { reveal: "handoff", vote: "voteHandoff", challenge: "challengeHandoff" };

  /* ============================= App state ============================== */

  /** @type {any} */
  let S = freshSetupState();

  function freshSetupState() {
    return {
      screen: "setup",
      playerCount: 6,
      names: defaultNames(6),
      mode: "manual", // 'manual' | 'random' | 'chaos'
      manualImposterCount: 1,
      category: null, // null = random category each game
      manageOpen: false,
      manageSelectedCategory: null,
      manageNewCategoryName: "",
      manageNewWords: "",

      // populated once the game starts
      players: [], // [{name, isImposter}]
      secretWord: "",
      categoryUsed: "",
      imposterCount: 0,

      revealIndex: 0,

      timerDurationMinutes: DEFAULT_DISCUSSION_MINUTES,
      timerSeconds: DEFAULT_DISCUSSION_MINUTES * 60,
      timerRunning: false,
      timerId: null,
      currentQuestion: "",
      questionTarget: 0,
      questionRounds: 3,
      questionRound: 1,
      questionAsker: 0,
      usedQuestions: [],

      voterIndex: 0,
      votes: {}, // voterIdx -> targetIdx
      voteRound: 1,
      eligibleVoterOrder: [], // player indices who still vote, in order
      tiedIndices: [],

      eliminatedIndex: null,
      outcome: null, // see endGame() for the set of outcome codes
    };
  }

  function defaultNames(n) {
    const arr = [];
    for (let i = 0; i < n; i++) arr.push("");
    return arr;
  }

  /* ============================ Word bank merge ========================== */

  function loadCustomCategories() {
    try {
      const raw = localStorage.getItem(CUSTOM_CATEGORIES_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveCustomCategories(data) {
    try {
      localStorage.setItem(CUSTOM_CATEGORIES_KEY, JSON.stringify(data));
    } catch (e) {
      /* storage unavailable — fail silently, game still works this session */
    }
  }

  function allCategories() {
    const custom = loadCustomCategories();
    const merged = {};
    CATEGORY_ORDER.forEach((c) => (merged[c] = WORD_BANK[c]));
    Object.keys(custom).forEach((c) => {
      merged[c] = (merged[c] || []).concat(custom[c]);
    });
    return merged;
  }

  function categoryNames() {
    const all = allCategories();
    return Object.keys(all).filter((c) => all[c] && all[c].length > 0);
  }

  /* ============================== Utilities ============================== */

  function randInt(minInclusive, maxInclusive) {
    return Math.floor(Math.random() * (maxInclusive - minInclusive + 1)) + minInclusive;
  }

  function shuffledIndices(n) {
    const arr = Array.from({ length: n }, (_, i) => i);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = randInt(0, i);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function pick(arr) {
    return arr[randInt(0, arr.length - 1)];
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtClock(totalSeconds) {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  }

  function playerName(i) {
    return escapeHtml(S.players[i].name);
  }

  /* ============================ Setup actions ============================ */

  function setPlayerCount(n) {
    n = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, n));
    const oldNames = S.names;
    const newNames = defaultNames(n);
    for (let i = 0; i < Math.min(n, oldNames.length); i++) newNames[i] = oldNames[i];
    S.playerCount = n;
    S.names = newNames;
    if (S.mode === "manual" && S.manualImposterCount > n - 1) {
      S.manualImposterCount = Math.max(0, n - 1);
    }
    render();
  }

  function setMode(mode) {
    S.mode = mode;
    render();
  }

  function setManualImposterCount(n) {
    S.manualImposterCount = Math.max(0, Math.min(S.playerCount, n));
    render();
  }

  function setCategory(cat) {
    S.category = cat; // null for "Surprise Me"
    render();
  }

  function validateSetup() {
    const errors = [];
    const trimmed = S.names.map((n) => n.trim());
    if (trimmed.some((n) => n.length === 0)) {
      // not an error — we auto-fill blanks with "Player N" at game start
    }
    if (S.playerCount < MIN_PLAYERS) errors.push(`You need at least ${MIN_PLAYERS} players.`);
    return errors;
  }

  /* ========================== Starting the game =========================== */

  function computeImposterCount(mode, playerCount) {
    if (mode === "manual") {
      return S.manualImposterCount;
    }
    if (mode === "random") {
      const cap = Math.max(1, Math.floor(playerCount / 3));
      return randInt(1, cap);
    }
    // chaos: anywhere from zero imposters to every single player
    return randInt(0, playerCount);
  }

  function startGame() {
    const names = S.names.map((n, i) => (n.trim() ? n.trim() : `Player ${i + 1}`));
    const n = S.playerCount;
    const imposterCount = computeImposterCount(S.mode, n);

    const cats = categoryNames();
    const chosenCategory = S.category && cats.includes(S.category) ? S.category : pick(cats);
    const wordPool = allCategories()[chosenCategory];
    const secretWord = pick(wordPool);

    const imposterSet = new Set(shuffledIndices(n).slice(0, imposterCount));
    const players = names.map((name, i) => ({ name, isImposter: imposterSet.has(i) }));

    S.players = players;
    S.secretWord = secretWord;
    S.categoryUsed = chosenCategory;
    S.imposterCount = imposterCount;
    S.revealIndex = 0;
    S.timerSeconds = S.timerDurationMinutes * 60;
    S.timerRunning = false;
    S.currentQuestion = "";
    S.questionTarget = n > 1 ? 1 : 0;
    S.questionRound = 1;
    S.questionAsker = 0;
    S.usedQuestions = [];
    S.voterIndex = 0;
    S.votes = {};
    S.voteRound = 1;
    S.eligibleVoterOrder = shuffledIndices(n);
    S.tiedIndices = [];
    S.eliminatedIndex = null;
    S.outcome = null;

    persistLastSetup();
    S.screen = "handoff";
    render();
  }

  function persistLastSetup() {
    try {
      localStorage.setItem(
        LAST_SETUP_KEY,
        JSON.stringify({ playerCount: S.playerCount, names: S.names, mode: S.mode, manualImposterCount: S.manualImposterCount, category: S.category, questionRounds: S.questionRounds, timerDurationMinutes: S.timerDurationMinutes })
      );
    } catch (e) {}
  }

  function restoreLastSetup() {
    try {
      const raw = localStorage.getItem(LAST_SETUP_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && saved.playerCount) {
        S.playerCount = saved.playerCount;
        S.names = saved.names && saved.names.length === saved.playerCount ? saved.names : defaultNames(saved.playerCount);
        S.mode = saved.mode || "manual";
        S.manualImposterCount = typeof saved.manualImposterCount === "number" ? saved.manualImposterCount : 1;
        S.category = saved.category || null;
        S.questionRounds = Math.max(1, Math.min(10, Number(saved.questionRounds) || 3));
        S.timerDurationMinutes = Math.max(MIN_DISCUSSION_MINUTES, Math.min(MAX_DISCUSSION_MINUTES, Number(saved.timerDurationMinutes) || DEFAULT_DISCUSSION_MINUTES));
      }
    } catch (e) {}
  }

  /* ========================= Role reveal sequence ========================= */

  function advanceReveal() {
    if (S.revealIndex < S.players.length - 1) {
      S.revealIndex += 1;
      S.screen = "handoff";
    } else {
      // Every mode, including Chaos, gets the same discussion and question rounds.
      beginDiscussion();
      return;
    }
    render();
  }

  /* ============================== Discussion ============================= */

  function beginDiscussion() {
    S.screen = "discussion";
    S.timerSeconds = S.timerDurationMinutes * 60;
    S.timerRunning = true;
    S.currentQuestion = "";
    S.usedQuestions = [];
    S.questionRound = 1;
    S.questionAsker = 0;
    S.questionTarget = S.players.length > 1 ? 1 : 0;
    render();
    startTimerTick();
  }

  function startTimerTick() {
    clearInterval(S.timerId);
    S.timerId = setInterval(() => {
      if (!S.timerRunning) return;
      S.timerSeconds -= 1;
      if (S.timerSeconds <= 0) {
        S.timerSeconds = 0;
        S.timerRunning = false;
        clearInterval(S.timerId);
        updateTimerDom();
        return;
      }
      updateTimerDom();
    }, 1000);
  }

  function updateTimerDom() {
    const digits = document.getElementById("timer-digits");
    const ring = document.getElementById("timer-ring-fg");
    if (!digits || !ring) return; // screen changed
    digits.textContent = fmtClock(S.timerSeconds);
    const pct = S.timerSeconds / (S.timerDurationMinutes * 60);
    const circumference = 2 * Math.PI * 100;
    ring.style.strokeDashoffset = String(circumference * (1 - pct));
    ring.classList.toggle("low", S.timerSeconds <= 20);
  }

  function toggleTimerPause() {
    S.timerRunning = !S.timerRunning;
    render();
  }

  const QUESTION_BANK = {
    "Movies": [
      "Would you rather watch this at home or in a cinema? Why?",
      "What kind of person would enjoy this most?",
      "Would this be better as a comedy, drama, or action story?",
      "What is the first thing that comes to mind when you think of this?",
      "Would you recommend this to a child? Explain your answer.",
      "What would make this more interesting?",
      "Would you watch or experience this more than once? Why?"
    ],
    "Celebrities": [
      "What do you think makes someone in this category memorable?",
      "Would you rather meet someone like this or watch them perform?",
      "What talent or quality would make this person stand out?",
      "What kind of place would you expect to see someone like this?",
      "What question would you ask a famous person like this?",
      "Do you think someone like this has more influence online or in real life?"
    ],
    "Animals": [
      "Would you want this as a pet? Why or why not?",
      "Where in the world would you expect to find this?",
      "What feature would help it survive?",
      "Would you rather observe it in the wild or in a zoo?",
      "What other animal do you think it has something in common with?",
      "Would you be comfortable being near one? Explain."
    ],
    "Food": [
      "Would you eat this for breakfast, lunch, or supper?",
      "What drink would go well with this?",
      "Would you rather make this at home or buy it?",
      "What ingredient or topping would improve it?",
      "Would you share this with friends or keep it to yourself?",
      "What occasion would be perfect for eating this?"
    ]
  };

  function generateDiscussionQuestion() {
    const bank = QUESTION_BANK[S.categoryUsed] || [
      "What is the first thing that comes to mind when you hear this category?",
      "Where would you most likely encounter something like this?",
      "What is one interesting fact or detail about something in this category?",
      "Would you choose this over an alternative? Why?",
      "Describe it without saying its name."
    ];
    let available = bank.filter((q) => !S.usedQuestions.includes(q));
    if (!available.length) { S.usedQuestions = []; available = bank.slice(); }
    S.currentQuestion = pick(available);
    S.usedQuestions.push(S.currentQuestion);
    S.questionTarget = (S.questionAsker + 1) % S.players.length;
    render();
  }

  function completeQuestionTurn() {
    if (!S.currentQuestion) return;
    if (S.questionAsker < S.players.length - 1) {
      S.questionAsker += 1;
      S.currentQuestion = "";
      S.questionTarget = (S.questionAsker + 1) % S.players.length;
    } else if (S.questionRound < S.questionRounds) {
      S.questionRound += 1;
      S.questionAsker = 0;
      S.currentQuestion = "";
      S.questionTarget = 1;
    } else {
      // Chaos can produce rounds with no imposters or with everyone an imposter.
      // Let the full question sequence play before showing that special result.
      if (S.mode === "chaos" && S.imposterCount === 0) {
        endGame("coop_no_imposters");
      } else if (S.mode === "chaos" && S.imposterCount === S.players.length) {
        endGame("coop_all_imposters");
      } else {
        goToVoting();
      }
      return;
    }
    render();
  }

  /* ================================ Voting ================================ */

  function goToVoting() {
    clearInterval(S.timerId);
    S.voterIndex = 0;
    S.votes = {};
    S.screen = "voteHandoff";
    render();
  }

  function advanceToVoteScreen() {
    S.screen = "vote";
    render();
  }

  function castVote(targetIndex) {
    const voter = S.eligibleVoterOrder[S.voterIndex];
    S.votes[voter] = targetIndex;
    if (S.voterIndex < S.eligibleVoterOrder.length - 1) {
      S.voterIndex += 1;
      S.screen = "voteHandoff";
      render();
    } else {
      tallyVotes();
    }
  }

  function tallyVotes() {
    const counts = new Array(S.players.length).fill(0);
    Object.values(S.votes).forEach((target) => (counts[target] += 1));
    const maxCount = Math.max(...counts);
    const top = counts.map((c, i) => (c === maxCount ? i : -1)).filter((i) => i !== -1);

    S.lastTallyCounts = counts;

    if (top.length === 1) {
      S.eliminatedIndex = top[0];
      S.screen = "voteResults";
      render();
    } else if (S.voteRound === 1) {
      S.tiedIndices = top;
      S.screen = "tieDefense";
      render();
    } else {
      // Second round tied again — fallback rule: no one is eliminated,
      // and the imposter(s) win by remaining undetected.
      S.tiedIndices = top;
      endGame("inconclusive_vote");
    }
  }

  function startRevote() {
    S.voteRound += 1;
    S.voterIndex = 0;
    S.votes = {};
    S.eligibleVoterOrder = shuffledIndices(S.players.length);
    S.screen = "voteHandoff";
    render();
  }

  function proceedFromVoteResults() {
    const eliminated = S.players[S.eliminatedIndex];
    if (eliminated.isImposter) {
      S.screen = "challengeHandoff";
      render();
    } else {
      endGame("imposter_win_wrong_vote");
    }
  }

  /* ========================= Imposter final guess ========================= */

  function advanceToChallengeScreen() {
    S.screen = "challenge";
    render();
    setTimeout(() => {
      const el = document.getElementById("guess-input");
      if (el) el.focus();
    }, 50);
  }

  function submitGuess(rawGuess) {
    const guess = (rawGuess || "").trim().toLowerCase();
    const correct = guess.length > 0 && guess === S.secretWord.trim().toLowerCase();
    endGame(correct ? "imposter_win_correct_guess" : "normal_win_wrong_guess");
  }

  /* ================================ Game over ============================= */

  function endGame(outcome) {
    S.outcome = outcome;
    S.screen = "gameOver";
    render();
  }

  function playAgainSamePlayers() {
    const keep = { playerCount: S.playerCount, names: S.names, mode: S.mode, manualImposterCount: S.manualImposterCount, category: S.category, questionRounds: S.questionRounds, timerDurationMinutes: S.timerDurationMinutes };
    S = freshSetupState();
    S.playerCount = keep.playerCount;
    S.names = keep.names;
    S.mode = keep.mode;
    S.manualImposterCount = keep.manualImposterCount;
    S.category = keep.category;
    S.screen = "setup";
    render();
  }

  function resetToSetup() {
    const keep = { playerCount: S.playerCount, names: S.names, mode: S.mode, manualImposterCount: S.manualImposterCount, category: S.category, questionRounds: S.questionRounds, timerDurationMinutes: S.timerDurationMinutes };
    S = freshSetupState();
    Object.assign(S, keep);
    render();
  }

  /* ============================================================
     RENDERING
     ============================================================ */

  function render() {
    const app = document.getElementById("app");
    app.innerHTML = renderScreen();
    afterRender();
  }

  function renderScreen() {
    switch (S.screen) {
      case "setup":
        return S.manageOpen ? renderManageCategories() : renderSetup();
      case "handoff":
        return renderHandoff();
      case "reveal":
        return renderReveal();
      case "discussion":
        return renderDiscussion();
      case "voteHandoff":
        return renderVoteHandoff();
      case "vote":
        return renderVote();
      case "voteResults":
        return renderVoteResults();
      case "tieDefense":
        return renderTieDefense();
      case "challengeHandoff":
        return renderChallengeHandoff();
      case "challenge":
        return renderChallenge();
      case "gameOver":
        return renderGameOver();
      default:
        return `<div class="screen">Unknown screen.</div>`;
    }
  }

  function brandMark() {
    return `<div class="brand"><span class="brand-mark">THE LOOP</span></div>`;
  }

  /* ---------------------------- Setup screen ---------------------------- */

  function renderSetup() {
    const cats = categoryNames();
    return `
    <div class="screen screen-setup">
      ${brandMark()}
      <div class="screen-title" style="margin-top:18px;">New round</div>
      <p class="screen-subtitle">One phone, one secret word, one or more imposters hiding in plain sight.</p>

      <div class="card">
        <div class="field-label">Players</div>
        <div class="stepper">
          <button class="stepper-btn" data-action="player-count-dec">−</button>
          <div class="stepper-value">${S.playerCount}</div>
          <button class="stepper-btn" data-action="player-count-inc">+</button>
        </div>
        <div class="stepper-caption">${MIN_PLAYERS}–${MAX_PLAYERS} players, passing one phone around</div>
      </div>

      <div class="card">
        <div class="field-label">Question rounds</div>
        <div class="stepper">
          <button class="stepper-btn" data-action="question-rounds-dec">−</button>
          <div class="stepper-value">${S.questionRounds}</div>
          <button class="stepper-btn" data-action="question-rounds-inc">+</button>
        </div>
        <div class="stepper-caption">Each player asks the next player once per round · ${S.playerCount * S.questionRounds} questions total</div>
      </div>

      <div class="card">
        <div class="field-label">Discussion timer</div>
        <div class="stepper">
          <button class="stepper-btn" data-action="timer-duration-dec" aria-label="Decrease discussion timer">−</button>
          <div class="stepper-value">${S.timerDurationMinutes} min</div>
          <button class="stepper-btn" data-action="timer-duration-inc" aria-label="Increase discussion timer">+</button>
        </div>
        <div class="stepper-caption">${MIN_DISCUSSION_MINUTES}–${MAX_DISCUSSION_MINUTES} minutes per discussion · starts automatically</div>
      </div>

      <div class="card">
        <div class="field-label">Names</div>
        <div class="name-list">
          ${S.names
            .map(
              (name, i) => `
            <div class="name-row">
              <span class="seat-no">${i + 1}</span>
              <input type="text" data-name-index="${i}" maxlength="18"
                     placeholder="Player ${i + 1}" value="${escapeHtml(name)}" autocomplete="off">
            </div>`
            )
            .join("")}
        </div>
      </div>

      <div class="card">
        <div class="field-label">Imposter mode</div>
        <div class="segmented">
          <button class="${S.mode === "manual" ? "active" : ""}" data-action="set-mode" data-mode="manual">Manual</button>
          <button class="${S.mode === "random" ? "active" : ""}" data-action="set-mode" data-mode="random">Random</button>
          <button class="${S.mode === "chaos" ? "active" : ""}" data-action="set-mode" data-mode="chaos">Chaos</button>
        </div>
        ${renderModeDesc()}
      </div>

      <div class="card">
        <div class="field-label">Category</div>
        <div class="category-grid">
          ${cats
            .map(
              (c) => `<button class="category-chip ${S.category === c ? "active" : ""}" data-action="set-category" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
            )
            .join("")}
          <button class="category-chip wide ${S.category === null ? "active" : ""}" data-action="set-category" data-cat="">🎲 Surprise me (random category)</button>
        </div>
      </div>

      <button class="text-link" data-action="open-manage" style="margin: 0 auto;">+ Add words &amp; categories</button>

      <div class="btn-stack">
        <button class="btn btn-amber" data-action="start-game">Reveal roles</button>
      </div>
    </div>`;
  }

  function renderModeDesc() {
    if (S.mode === "manual") {
      return `
        <div class="mode-desc">You choose exactly how many imposters are in the round.</div>
        <div class="stepper" style="margin-top:12px;">
          <button class="stepper-btn" data-action="imposter-count-dec">−</button>
          <div class="stepper-value">${S.manualImposterCount}</div>
          <button class="stepper-btn" data-action="imposter-count-inc">+</button>
        </div>
        <div class="stepper-caption">${S.manualImposterCount === 0 ? "No imposters — a cooperative round" : S.manualImposterCount === S.playerCount ? "Every player is an imposter" : "imposter" + (S.manualImposterCount === 1 ? "" : "s")}</div>`;
    }
    if (S.mode === "random") {
      return `<div class="mode-desc">The game secretly rolls the number of imposters for you. Could be one, could be more.</div>`;
    }
    return `<div class="mode-desc">Total chaos: there might be zero imposters, one, several, or every single player. Nobody is told the count — not even you.</div>`;
  }

  /* ---------------------------- Manage categories ------------------------ */

  function renderManageCategories() {
    const all = allCategories();
    const custom = loadCustomCategories();
    const names = Object.keys(all);
    const selected = S.manageSelectedCategory && names.includes(S.manageSelectedCategory) ? S.manageSelectedCategory : names[0];

    return `
    <div class="screen">
      <div class="top-bar">
        <button class="icon-btn" data-action="close-manage">‹</button>
        <div class="screen-title" style="font-size:1.2rem;">Words &amp; categories</div>
        <span style="width:38px;"></span>
      </div>

      <div class="card scroll-area" style="max-height: 38vh;">
        ${names
          .map(
            (n) => `
          <div class="manage-cat-row">
            <div>
              <div class="manage-cat-name">${escapeHtml(n)}</div>
              <div class="manage-cat-count">${all[n].length} words${custom[n] ? " · custom" : ""}</div>
            </div>
            <button class="btn btn-outline btn-sm" data-action="manage-select" data-cat="${escapeHtml(n)}">${selected === n ? "Selected" : "Select"}</button>
          </div>`
          )
          .join("")}
      </div>

      <div class="card">
        <div class="field-label">Add words to “${escapeHtml(selected || "")}”</div>
        <textarea class="guess-input" id="manage-words-input" placeholder="Comma or newline separated, e.g. Lion, Zebra, Shark">${escapeHtml(S.manageNewWords)}</textarea>
        <div class="btn-row" style="margin-top:12px;">
          <button class="btn btn-amber" data-action="manage-add-words" data-cat="${escapeHtml(selected || "")}">Add words</button>
        </div>
      </div>

      <div class="card">
        <div class="field-label">Create a new category</div>
        <input class="text-input" id="manage-new-cat-name" type="text" maxlength="24" placeholder="Category name" value="${escapeHtml(S.manageNewCategoryName)}">
        <textarea class="guess-input" id="manage-new-cat-words" placeholder="Starting words, comma or newline separated"></textarea>
        <div class="btn-row" style="margin-top:12px;">
          <button class="btn btn-outline" data-action="manage-create-category">Create category</button>
        </div>
      </div>

      <div class="btn-stack">
        <button class="btn btn-amber" data-action="close-manage">Done</button>
      </div>
    </div>`;
  }

  /* ---------------------------- Handoff screens --------------------------- */

  function renderProgressDots(current, total) {
    let dots = "";
    for (let i = 0; i < total; i++) {
      const cls = i < current ? "done" : i === current ? "current" : "";
      dots += `<span class="${cls}"></span>`;
    }
    return `<div class="progress-dots">${dots}</div>`;
  }

  function renderHandoff() {
    const i = S.revealIndex;
    const name = playerName(i);
    return `
    <div class="screen">
      <div class="handoff-screen">
        <div class="eye-mark"></div>
        <div class="handoff-kicker">Pass the phone to</div>
        <div class="handoff-name">${name}</div>
        <p class="handoff-instructions">Make sure no one else can see the screen. Only ${name} should look.</p>
        ${renderProgressDots(i, S.players.length)}
        <div style="width:100%; margin-top: 10px;">
          <button class="btn btn-amber" data-action="reveal-show">I'm ${name} — show my role</button>
        </div>
      </div>
    </div>`;
  }

  function renderReveal() {
    const i = S.revealIndex;
    const p = S.players[i];
    const isLast = i === S.players.length - 1;
    return `
    <div class="screen">
      <div class="reveal-screen">
        ${
          p.isImposter
            ? `<div class="stamp stamp-imposter">
                 <div class="stamp-label">Your role</div>
                 <div class="stamp-value">YOU ARE THE IMPOSTER</div>
                 <div class="stamp-category">You don't get a word. Blend in and bluff.</div>
               </div>`
            : `<div class="stamp stamp-word">
                 <div class="stamp-label">The secret word is</div>
                 <div class="stamp-value">${escapeHtml(S.secretWord)}</div>
                 <div class="stamp-category">Category: ${escapeHtml(S.categoryUsed)}</div>
               </div>`
        }
        <p class="handoff-instructions">Memorize it, then hide the screen before you pass the phone on.</p>
        <div style="width:100%;">
          <button class="btn btn-outline" data-action="reveal-hide">Hide &amp; pass ${isLast ? "— start discussion" : "to the next player"}</button>
        </div>
      </div>
    </div>`;
  }

  /* ----------------------------- Discussion ------------------------------ */

  function renderDiscussion() {
    const circumference = 2 * Math.PI * 100;
    const pct = S.timerSeconds / (S.timerDurationMinutes * 60);
    const offset = circumference * (1 - pct);
    const asker = S.players[S.questionAsker];
    const target = S.players[(S.questionAsker + 1) % S.players.length];
    const completed = (S.questionRound - 1) * S.players.length + S.questionAsker;
    const total = S.questionRounds * S.players.length;
    return `
    <div class="screen">
      ${brandMark()}
      <div class="timer-wrap">
        <div class="center-col">
          <div class="screen-title">Question round ${S.questionRound} of ${S.questionRounds}</div>
          <p class="screen-subtitle" style="margin-bottom:0;">${completed} of ${total} questions completed</p>
        </div>
        <div class="timer-ring-box">
          <svg viewBox="0 0 220 220">
            <circle class="timer-ring-bg" cx="110" cy="110" r="100"></circle>
            <circle id="timer-ring-fg" class="timer-ring-fg ${S.timerSeconds <= 20 ? "low" : ""}" cx="110" cy="110" r="100" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"></circle>
          </svg>
          <div class="timer-center"><div class="timer-digits" id="timer-digits">${fmtClock(S.timerSeconds)}</div><div class="timer-caption">${S.timerRunning ? "discussing" : "paused"}</div></div>
        </div>
      </div>
      <div class="card question-card" style="margin-top:18px;">
        <div class="field-label">PLAYER ${S.questionAsker + 1} ASKS PLAYER ${(S.questionAsker + 1) % S.players.length + 1}</div>
        <div style="display:flex;justify-content:space-between;gap:12px;margin:8px 0 14px;">
          <div><div class="field-label">Asking</div><strong>${escapeHtml(asker.name)}</strong></div>
          <div style="text-align:right;"><div class="field-label">Answering</div><strong>${escapeHtml(target.name)}</strong></div>
        </div>
        ${S.currentQuestion ? `<div style="border:1px solid var(--amber);background:var(--amber-soft);border-radius:16px;padding:16px;margin:10px 0 14px;"><div class="field-label" style="color:var(--amber);">ASK ${escapeHtml(target.name)}</div><div style="font-family:var(--font-display);font-size:1.25rem;line-height:1.4;">“${escapeHtml(S.currentQuestion)}”</div></div>` : `<div style="padding:12px;border:1px dashed var(--line);border-radius:14px;color:var(--text-faint);font-size:.9rem;margin-bottom:12px;">Generate a question for ${escapeHtml(asker.name)} to ask ${escapeHtml(target.name)}.</div>`}
        ${S.currentQuestion ? `<button class="btn btn-amber" data-action="question-next">${completed + 1 >= total ? "Finish questions & vote" : (S.questionAsker === S.players.length - 1 && S.questionRound < S.questionRounds ? "Finish round & start next" : "Question asked — next player")}</button>` : `<button class="btn btn-amber" data-action="generate-question">Generate question</button>`}
      </div>
      <div class="btn-stack">
        <button class="btn btn-outline" data-action="toggle-timer">${S.timerRunning ? "Pause timer" : "Resume timer"}</button>
        <button class="btn btn-outline" data-action="skip-to-vote">Skip remaining questions &amp; vote</button>
      </div>
    </div>`;
  }

  /* ------------------------------- Voting --------------------------------- */

  function renderVoteHandoff() {
    const voter = S.eligibleVoterOrder[S.voterIndex];
    const name = playerName(voter);
    return `
    <div class="screen">
      <div class="handoff-screen">
        <div class="eye-mark"></div>
        <div class="handoff-kicker">${S.voteRound > 1 ? "Re-vote — pass the phone to" : "Pass the phone to"}</div>
        <div class="handoff-name">${name}</div>
        <p class="handoff-instructions">Vote privately. No one else should see your pick.</p>
        ${renderProgressDots(S.voterIndex, S.eligibleVoterOrder.length)}
        <div style="width:100%; margin-top: 10px;">
          <button class="btn btn-amber" data-action="vote-show">I'm ${name} — cast my vote</button>
        </div>
      </div>
    </div>`;
  }

  function renderVote() {
    const voter = S.eligibleVoterOrder[S.voterIndex];
    const options = S.players
      .map((p, i) => ({ p, i }))
      .filter(({ i }) => i !== voter);
    return `
    <div class="screen">
      <div class="screen-title">Who's the imposter?</div>
      <p class="screen-subtitle">Tap a name to vote. You can't vote for yourself.</p>
      <div class="vote-grid">
        ${options
          .map(
            ({ p, i }) => `
          <button class="vote-option" data-action="cast-vote" data-target="${i}">
            <span>${escapeHtml(p.name)}</span><span class="vote-check">✓</span>
          </button>`
          )
          .join("")}
      </div>
    </div>`;
  }

  function renderTieDefense() {
    const names = S.tiedIndices.map((i) => escapeHtml(S.players[i].name));
    return `
    <div class="screen">
      <div class="screen-title">It's a tie</div>
      <p class="screen-subtitle">${names.join(" and ")} received the most votes. Each of them gets a moment to defend themselves out loud before everyone votes again.</p>
      <div class="card">
        <div class="reveal-list">
          ${names.map((n) => `<div class="reveal-list-row"><span>${n}</span><span class="chip">on trial</span></div>`).join("")}
        </div>
      </div>
      <p class="screen-subtitle">${S.voteRound === 1 ? "If the next vote ties again, no one will be eliminated and the imposter(s) win by default." : ""}</p>
      <div class="btn-stack">
        <button class="btn btn-amber" data-action="start-revote">Start the re-vote</button>
      </div>
    </div>`;
  }

  /* ----------------------------- Vote results ----------------------------- */

  function renderVoteResultsAsCard() {
    const counts = S.lastTallyCounts || [];
    const maxCount = Math.max(...counts, 1);
    return `
      <div class="card">
        ${S.players
          .map((p, i) => {
            const c = counts[i] || 0;
            const isOut = i === S.eliminatedIndex;
            return `
            <div class="tally-row">
              <div class="tally-top"><span>${escapeHtml(p.name)}</span><span>${c} vote${c === 1 ? "" : "s"}</span></div>
              <div class="tally-bar-track"><div class="tally-bar-fill ${isOut ? "out" : ""}" style="width:${(c / maxCount) * 100}%"></div></div>
            </div>`;
          })
          .join("")}
      </div>`;
  }

  function renderVoteResults() {
    const eliminated = S.players[S.eliminatedIndex];
    return `
    <div class="screen">
      <div class="screen-title">The votes are in</div>
      <p class="screen-subtitle"><strong>${escapeHtml(eliminated.name)}</strong> received the most votes and is eliminated from the round.</p>
      ${renderVoteResultsAsCard()}
      <div class="btn-stack">
        <button class="btn btn-amber" data-action="proceed-after-results">Reveal their role</button>
      </div>
    </div>`;
  }

  /* --------------------------- Imposter challenge -------------------------- */

  function renderChallengeHandoff() {
    const name = playerName(S.eliminatedIndex);
    return `
    <div class="screen">
      <div class="handoff-screen">
        <div class="eye-mark"></div>
        <div class="handoff-kicker">Pass the phone to</div>
        <div class="handoff-name">${name}</div>
        <p class="handoff-instructions">${name} was caught — the group just doesn't know it yet. Hide the screen from everyone else.</p>
        <div style="width:100%; margin-top: 10px;">
          <button class="btn btn-danger" data-action="challenge-show">I'm ${name} — face the verdict</button>
        </div>
      </div>
    </div>`;
  }

  function renderChallenge() {
    const name = playerName(S.eliminatedIndex);
    return `
    <div class="screen">
      <div class="challenge-screen">
        <div class="stamp stamp-imposter" style="width:100%;">
          <div class="stamp-label">Busted</div>
          <div class="stamp-value" style="font-size:1.6rem;">You were the imposter, ${name}.</div>
          <div class="stamp-category">One last chance: guess the secret word to steal the win.</div>
        </div>
        <input id="guess-input" class="guess-input" type="text" placeholder="Type your guess" autocomplete="off">
        <div style="width:100%;">
          <button class="btn btn-amber" data-action="submit-guess">Lock in guess</button>
        </div>
      </div>
    </div>`;
  }

  /* -------------------------------- Game over ------------------------------ */

  const OUTCOME_COPY = {
    coop_no_imposters: {
      tone: "win",
      title: "Everyone wins",
      sub: "There were no imposters this round. Every player knew the word — a round with nothing to hide.",
    },
    coop_all_imposters: {
      tone: "neutral",
      title: "Total chaos — it's a draw",
      sub: "Every single player was an imposter. No one knew the real word, so no one can take the win.",
    },
    imposter_win_wrong_vote: {
      tone: "lose",
      title: "The imposter(s) win",
      sub: "The group voted out someone innocent. The real imposter(s) got away with it.",
    },
    imposter_win_correct_guess: {
      tone: "lose",
      title: "The imposter(s) win",
      sub: "Caught — but they guessed the secret word correctly and stole the win anyway.",
    },
    normal_win_wrong_guess: {
      tone: "win",
      title: "The crew wins",
      sub: "The imposter was caught and failed to guess the secret word.",
    },
    inconclusive_vote: {
      tone: "lose",
      title: "No one eliminated — imposter(s) win",
      sub: "The second vote tied again, so no one was eliminated. The imposter(s) win by staying hidden.",
    },
  };

  function renderGameOver() {
    const copy = OUTCOME_COPY[S.outcome] || { tone: "neutral", title: "Round over", sub: "" };
    return `
    <div class="screen scroll-area">
      ${brandMark()}
      <div class="verdict-banner ${copy.tone}" style="margin-top:18px;">
        <div class="verdict-title">${copy.title}</div>
        <div class="verdict-sub">${copy.sub}</div>
      </div>

      <div class="card">
        <div class="field-label">The secret word was</div>
        <div class="stamp-value" style="font-size:1.4rem;">${S.imposterCount === S.players.length ? "— none, everyone was an imposter —" : escapeHtml(S.secretWord)}</div>
        <div class="stamp-category" style="margin-top:6px;">Category: ${escapeHtml(S.categoryUsed)}</div>
      </div>

      <div class="card">
        <div class="field-label">Every role, revealed</div>
        <div class="reveal-list">
          ${S.players
            .map(
              (p, i) => `
            <div class="reveal-list-row">
              <span>${escapeHtml(p.name)}${i === S.eliminatedIndex ? " (eliminated)" : ""}</span>
              <span class="role-tag ${p.isImposter ? "imposter" : "normal"}">${p.isImposter ? "Imposter" : "Normal"}</span>
            </div>`
            )
            .join("")}
        </div>
      </div>

      <div class="btn-stack">
        <button class="btn btn-amber" data-action="play-again">Play again — same players</button>
        <button class="btn btn-outline" data-action="new-setup">New setup</button>
      </div>
    </div>`;
  }

  /* ============================================================
     EVENT HANDLING
     ============================================================ */

  function afterRender() {
    updateTimerDom();
  }

  function onClick(e) {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-action");

    switch (action) {
      case "player-count-dec":
        setPlayerCount(S.playerCount - 1);
        break;
      case "player-count-inc":
        setPlayerCount(S.playerCount + 1);
        break;
      case "question-rounds-dec": S.questionRounds = Math.max(1, S.questionRounds - 1); render(); break;
      case "question-rounds-inc": S.questionRounds = Math.min(10, S.questionRounds + 1); render(); break;
      case "timer-duration-dec": S.timerDurationMinutes = Math.max(MIN_DISCUSSION_MINUTES, S.timerDurationMinutes - 1); persistLastSetup(); render(); break;
      case "timer-duration-inc": S.timerDurationMinutes = Math.min(MAX_DISCUSSION_MINUTES, S.timerDurationMinutes + 1); persistLastSetup(); render(); break;
      case "set-mode":
        setMode(btn.getAttribute("data-mode"));
        break;
      case "imposter-count-dec":
        setManualImposterCount(S.manualImposterCount - 1);
        break;
      case "imposter-count-inc":
        setManualImposterCount(S.manualImposterCount + 1);
        break;
      case "set-category":
        setCategory(btn.getAttribute("data-cat") || null);
        break;
      case "open-manage":
        S.manageOpen = true;
        render();
        break;
      case "close-manage":
        S.manageOpen = false;
        render();
        break;
      case "manage-select":
        S.manageSelectedCategory = btn.getAttribute("data-cat");
        S.manageNewWords = "";
        render();
        break;
      case "manage-add-words": {
        const cat = btn.getAttribute("data-cat");
        const textarea = document.getElementById("manage-words-input");
        addWordsToCategory(cat, textarea ? textarea.value : "");
        break;
      }
      case "manage-create-category": {
        const nameEl = document.getElementById("manage-new-cat-name");
        const wordsEl = document.getElementById("manage-new-cat-words");
        createCategory(nameEl ? nameEl.value : "", wordsEl ? wordsEl.value : "");
        break;
      }
      case "start-game":
        startGame();
        break;
      case "reveal-show":
        S.screen = "reveal";
        render();
        break;
      case "reveal-hide":
        advanceReveal();
        break;
      case "toggle-timer":
        toggleTimerPause();
        break;
      case "generate-question": generateDiscussionQuestion(); break;
      case "question-next": completeQuestionTurn(); break;
      case "skip-to-vote":
        goToVoting();
        break;
      case "vote-show":
        advanceToVoteScreen();
        break;
      case "cast-vote":
        castVote(parseInt(btn.getAttribute("data-target"), 10));
        break;
      case "start-revote":
        startRevote();
        break;
      case "proceed-after-results":
        proceedFromVoteResults();
        break;
      case "challenge-show":
        advanceToChallengeScreen();
        break;
      case "submit-guess": {
        const input = document.getElementById("guess-input");
        submitGuess(input ? input.value : "");
        break;
      }
      case "play-again":
        playAgainSamePlayers();
        break;
      case "new-setup":
        resetToSetup();
        break;
    }
  }

  function onInput(e) {
    const t = e.target;
    if (t.matches("[data-name-index]")) {
      const idx = parseInt(t.getAttribute("data-name-index"), 10);
      S.names[idx] = t.value;
    } else if (t.id === "question-target") {
      S.questionTarget = Math.max(0, Math.min(S.players.length - 1, parseInt(t.value, 10) || 0));
    } else if (t.id === "manage-words-input") {
      S.manageNewWords = t.value;
    } else if (t.id === "manage-new-cat-name") {
      S.manageNewCategoryName = t.value;
    }
  }

  function onKeydown(e) {
    if (e.key === "Enter" && e.target && e.target.id === "guess-input") {
      submitGuess(e.target.value);
    }
  }

  function addWordsToCategory(categoryName, rawText) {
    const words = parseWordList(rawText);
    if (!categoryName || words.length === 0) return;
    const custom = loadCustomCategories();
    const isBuiltIn = CATEGORY_ORDER.includes(categoryName);
    if (isBuiltIn) {
      // Built-in categories get extended via the custom-store overlay too,
      // so the original words.js file never needs to change for this to work.
      custom[categoryName] = (custom[categoryName] || []).concat(words);
    } else {
      custom[categoryName] = (custom[categoryName] || []).concat(words);
    }
    saveCustomCategories(custom);
    S.manageNewWords = "";
    render();
  }

  function createCategory(name, rawText) {
    name = (name || "").trim();
    if (!name) return;
    const words = parseWordList(rawText);
    const custom = loadCustomCategories();
    custom[name] = (custom[name] || []).concat(words);
    saveCustomCategories(custom);
    S.manageNewCategoryName = "";
    S.manageSelectedCategory = name;
    render();
  }

  function parseWordList(raw) {
    return (raw || "")
      .split(/[,\n]/)
      .map((w) => w.trim())
      .filter((w) => w.length > 0);
  }

  /* ============================================================
     PRIVACY GUARD — auto-cover sensitive screens when the app
     is backgrounded, so a secret can't be left on screen.
     ============================================================ */

  function guardEl() {
    return document.getElementById("privacy-guard");
  }

  function showGuard() {
    const el = guardEl();
    if (el) el.classList.add("visible");
  }

  function hideGuard() {
    const el = guardEl();
    if (el) el.classList.remove("visible");
  }

  function onPossibleBackground() {
    const isHidden = document.hidden || !document.hasFocus();
    if (!isHidden) return;
    if (SENSITIVE_SCREENS.includes(S.screen)) {
      S.screen = COVER_FOR[S.screen];
      render();
    }
    showGuard();
  }

  /* ============================================================
     BOOT
     ============================================================ */

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      // Relative path so this also works if the game is hosted in a sub-folder.
      navigator.serviceWorker.register("sw.js").catch(() => {
        /* offline install step failed silently — game still works online */
      });
    }
  }

  function init() {
    restoreLastSetup();
    document.getElementById("app").addEventListener("click", onClick);
    document.addEventListener("input", onInput);
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("visibilitychange", onPossibleBackground);
    window.addEventListener("blur", onPossibleBackground);
    const resumeBtn = document.getElementById("privacy-resume-btn");
    if (resumeBtn) resumeBtn.addEventListener("click", hideGuard);
    render();
    registerServiceWorker();
  }

  document.addEventListener("DOMContentLoaded", init);
})();

const data = window.QUIZ_DATA || { questions: [] };
const allQuestions = Array.isArray(data.questions) ? data.questions : [];

const els = {
  search: document.getElementById("search"),
  filters: document.getElementById("filters"),
  total: document.getElementById("stat-total"),
  visible: document.getElementById("stat-visible"),
  page: document.getElementById("stat-page"),
  prev: document.getElementById("prev-btn"),
  next: document.getElementById("next-btn"),
  shuffle: document.getElementById("shuffle-btn"),
  questionMeta: document.getElementById("question-meta"),
  typeMeta: document.getElementById("type-meta"),
  progressFill: document.getElementById("progress-fill"),
  progressText: document.getElementById("progress-text"),
  card: document.getElementById("question-card"),
};

const STORAGE = {
  index: "ccna.quiz.index",
  mode: "ccna.quiz.mode",
};

const filterDefs = [
  { id: "all", label: "Tout" },
  { id: "mcq", label: "QCM" },
  { id: "association", label: "Association" },
  { id: "image", label: "Images" },
];

const state = {
  mode: localStorage.getItem(STORAGE.mode) || "home",
  filter: "all",
  search: "",
  deck: [],
  currentIndex: Number(localStorage.getItem(STORAGE.index) || 0),
  selected: {},
  verified: {},
  results: {},
  sessionSize: Math.min(20, allQuestions.length),
};

const STOPWORDS = new Set([
  "le", "la", "les", "de", "des", "du", "un", "une", "et", "ou", "a", "à", "en", "dans", "sur",
  "pour", "par", "avec", "sans", "au", "aux", "ce", "cet", "cette", "ces", "il", "elle", "ils", "elles",
  "qui", "que", "quoi", "dont", "est", "sont", "être", "d", "l", "ne", "pas", "plus", "moins", "sur", "se",
  "son", "sa", "ses", "leur", "leurs", "dans", "quel", "quelle", "quels", "quelles", "quand", "comment"
]);

const QUESTION_OVERRIDES = {
  3: {
    type: "association",
    prompt: "Reliez chaque description au terme correspondant. (Les options ne sont pas toutes utilisées.)",
    leftItems: [
      "Dimensionnement des messages",
      "Encapsulation des messages",
      "Codage des messages",
    ],
    rightItems: [
      "Processus consistant à décomposer un message long en parties distinctes avant de les envoyer sur le réseau",
      "Processus consistant à placer un format de message à l’intérieur d’un autre",
      "Processus permettant de convertir des informations dans un format acceptable pour la transmission",
    ],
    mapping: [0, 1, 2],
    unusedRight: [],
  },
  116: {
    type: "association",
    prompt: "Associez les protocoles d’application aux protocoles de transport corrects.",
    leftItems: ["FTP", "HTTP", "SMTP", "DHCP", "TFTP"],
    rightItems: ["TCP", "UDP"],
    mapping: [0, 0, 0, 1, 1],
    unusedRight: [],
    groupedRight: true,
  },
  117: {
    type: "association",
    prompt: "Faire correspondre la fonction du pare-feu au type de protection contre les menaces qu’il fournit au réseau. (Les propositions ne doivent pas être toutes utilisées.)",
    leftItems: [
      "empêche l’accès par numéro de port",
      "empêche l’accès selon l’adresse IP ou MAC",
      "empêche les sessions entrantes non sollicitées",
      "empêche l’accès aux sites Web",
    ],
    rightItems: [
      "filtrage des paquets",
      "Filtrage des URL",
      "Traduction des adresses de réseau",
      "Filtrage dynamique de paquets (SPI)",
      "Filtrage des applications",
    ],
    mapping: [4, 0, 3, 1],
    unusedRight: [2],
  },
};

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function compact(text) {
  return normalize(text).replace(/\s+/g, " ").trim();
}

function tokenize(text) {
  return compact(text)
    .replace(/[^a-z0-9:./-]+/g, " ")
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token && !STOPWORDS.has(token));
}

function saveState() {
  localStorage.setItem(STORAGE.mode, state.mode);
  localStorage.setItem(STORAGE.index, String(state.currentIndex));
}

function renderFilters() {
  els.filters.innerHTML = "";
  for (const filter of filterDefs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `filter-chip${state.filter === filter.id ? " active" : ""}`;
    btn.textContent = filter.label;
    btn.addEventListener("click", () => {
      state.filter = filter.id;
      render();
    });
    els.filters.appendChild(btn);
  }
}

function isFooterLine(line) {
  const n = normalize(line);
  return (
    !/[A-Za-zÀ-ÿ0-9]/.test(line) ||
    n.includes("ccna 1 examen") ||
    n.includes("ccna 1 itn") ||
    n.includes("itnv7") ||
    n.includes("reponses francais") ||
    n.includes("contents") ||
    n.includes("examen final") ||
    n.includes("cours itnv7") ||
    n.includes("ccnareponses.com") ||
    /^\d+\/\d+$/.test(line.trim()) ||
    /^\d{1,2}\/\d{1,2}\/\d{2,4},/.test(line.trim())
  );
}

function splitPromptAndChoices(lines, type) {
  const clean = (lines || []).map((line) => line.trim()).filter(Boolean).filter((line) => !isFooterLine(line));
  if (!clean.length) return { prompt: "", choices: [] };

  if (type === "association") {
    return { prompt: clean[0], choices: clean.slice(1) };
  }

  let promptEnd = 0;
  let sawPromptMarker = false;
  for (let i = 0; i < clean.length; i += 1) {
    const line = clean[i];
    if (/\?$/.test(line) || /^\(Choisissez/.test(line) || /^Reliez /.test(line) || /^Associez /.test(line)) {
      promptEnd = i + 1;
      sawPromptMarker = true;
      continue;
    }
    if (sawPromptMarker && /^[A-Z0-9À-ÿ]/.test(line)) {
      promptEnd = i;
      break;
    }
  }

  const promptLines = clean.slice(0, promptEnd || 1);
  const choiceLines = clean.slice(promptEnd || 1);
  const prompt = promptLines.join(" ");

  const choices = [];
  let current = "";
  for (const line of choiceLines) {
    const startsNewChoice = /^[A-Z0-9À-ÿ]/.test(line) && !/^(et|ou|d’|d'|de|du|des|la|le|les)\b/i.test(line);
    if (startsNewChoice && current) {
      choices.push(current.trim());
      current = line;
    } else {
      current = current ? `${current} ${line}` : line;
    }
  }
  if (current.trim()) choices.push(current.trim());

  return { prompt, choices };
}

function filteredQuestions() {
  const needle = compact(state.search);
  return allQuestions.filter((question) => {
    const typeOk = state.filter === "all" || question.type === state.filter;
    if (!typeOk) return false;
    if (!needle) return true;
    const hay = compact([question.id, question.page, question.type, question.raw, question.explanation].join(" "));
    return hay.includes(needle);
  });
}

function sampleQuestions(source, count) {
  const pool = [...source];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(1, Math.min(count, pool.length)));
}

function questionLabel(question) {
  return QUESTION_OVERRIDES[question.id]?.prompt || splitPromptAndChoices(question.lines || [], question.type).prompt;
}

function expectedMultiCount(question) {
  const text = compact(question.raw);
  const match = text.match(/choisissez\s+(deux|trois|quatre|cinq)/);
  if (!match) return 1;
  const map = { deux: 2, trois: 3, quatre: 4, cinq: 5 };
  return map[match[1]] || 1;
}

function getAssociationSpec(question) {
  const override = QUESTION_OVERRIDES[question.id];
  if (override?.type === "association") return override;

  if (Array.isArray(question.pairs) && question.pairs.length) {
    return {
      type: "association",
      prompt: questionLabel(question),
      leftItems: question.pairs.map((pair) => pair.left),
      rightItems: question.pairs.map((pair) => pair.right),
      mapping: question.pairs.map((_, idx) => idx),
      unusedRight: [],
    };
  }

  return null;
}

function inferCorrectIndexes(question) {
  const assoc = getAssociationSpec(question);
  if (assoc) {
    return assoc.mapping;
  }

  const { choices } = splitPromptAndChoices(question.lines || [], "mcq");
  if (!choices.length) return [];

  const prompt = compact(question.raw);
  const explanation = compact(question.explanation);
  const context = `${prompt} ${explanation}`;
  const count = expectedMultiCount(question);

  const portMap = new Map([
    [21, "ftp"],
    [22, "ssh"],
    [23, "telnet"],
    [25, "smtp"],
    [53, "dns"],
    [67, "dhcp"],
    [68, "dhcp"],
    [69, "tftp"],
    [80, "http"],
    [110, "pop3"],
    [143, "imap"],
    [443, "https"],
  ]);

  const rules = [];
  for (const [port, service] of portMap.entries()) {
    if (prompt.includes(` ${port}`) || prompt.includes(`${port}.`) || prompt.includes(`${port}?`) || prompt.includes(`port de destination du paquet est ${port}`) || prompt.includes(`port destination du paquet est ${port}`)) {
      rules.push(service);
    }
  }
  if (/service password-encryption/.test(prompt)) rules.push("chiffre les mots de passe");
  if (/ip default-gateway/.test(prompt)) rules.push("géré à distance");
  if (/glissement de fenêtre tcp/.test(prompt)) rules.push("réduire la vitesse");
  if (/ttl/.test(prompt) && /voyager sans fin/.test(prompt)) rules.push("time exceeded");
  if (/csma\/ca/.test(prompt) || /réseau sans fil/.test(prompt)) rules.push("csma/ca");
  if (/slaac/.test(prompt)) rules.push("sollicitation de voisin");
  if (/ff02::2/.test(prompt)) rules.push("routeurs ipv6 configurés sur la liaison locale");
  if (/protocoles propriétaires/.test(prompt)) rules.push("contrôlent leur définition");
  if (/norme ouverte/.test(prompt)) rules.push("favorise la compétitivité");
  if (/https/.test(prompt)) rules.push("sécuriser l’échange");
  if (/show startup-config/.test(prompt)) rules.push("configuration enregistrée");
  if (/show ip interface brief/.test(prompt) && /quelles sont les deux informations/.test(prompt)) rules.push("adresses ip", "statuts de la couche 1");
  if (/commande banner motd/.test(prompt)) rules.push("exit");
  if (/récupère le courrier électronique/.test(explanation) || /pop3/.test(prompt)) rules.push("récupère le courrier électronique");
  if (/telnet/.test(prompt) && /accès à distance/.test(prompt)) rules.push("accès à distance");
  if (/dhcp/.test(prompt) && /port de destination/.test(prompt)) rules.push("dhcp");
  if (/port de destination du paquet est 80/.test(prompt)) rules.push("http");

  function scoreChoice(choice) {
    const c = compact(choice);
    let score = 0;
    for (const token of tokenize(c)) {
      if (context.includes(token)) score += 2;
      if (rules.some((rule) => token.includes(rule) || rule.includes(token))) score += 4;
    }
    if (context.includes(c)) score += 8;
    if (rules.some((rule) => c.includes(rule))) score += 10;
    if (/255\.255\.255\./.test(c) && /réseau local/.test(prompt)) {
      const maskMatch = c.match(/255\.255\.255\.(\d+)/);
      const mask = maskMatch ? Number(maskMatch[1]) : 0;
      const usable = maskToUsableHosts(mask);
      const needed = Number((prompt.match(/(\d+)\s+périphériques?/) || [])[1] || (prompt.match(/(\d+)\s+terminaux?/) || [])[1] || 0);
      if (needed && usable >= needed) score += 20 - usable / 10;
      else score -= 5;
    }
    return score;
  }

  const scored = choices.map((choice, idx) => ({ idx, score: scoreChoice(choice), choice }));
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, Math.max(1, count)).map((item) => item.idx).sort((a, b) => a - b);
}

function maskToUsableHosts(lastOctet) {
  const map = {
    0: 16777214,
    128: 8388606,
    192: 4194302,
    224: 2097150,
    240: 1048574,
    248: 254,
    252: 62,
    254: 2,
  };
  return map[lastOctet] || 0;
}

function evaluateQuestion(question, selection) {
  const assoc = getAssociationSpec(question);
  if (assoc) {
    const mapping = assoc.mapping;
    let correctRows = 0;
    const perRow = [];
    for (let i = 0; i < mapping.length; i += 1) {
      const expected = mapping[i];
      const got = selection?.[i] === "" || selection?.[i] === undefined ? null : Number(selection[i]);
      const ok = got === expected;
      if (ok) correctRows += 1;
      perRow.push({ expected, got, ok });
    }
    return {
      type: "association",
      correct: correctRows === mapping.length,
      score: correctRows === mapping.length ? 1 : 0,
      total: 1,
      correctRows,
      rowCount: mapping.length,
      perRow,
      spec: assoc,
    };
  }

  const expected = inferCorrectIndexes(question);
  const chosen = Array.isArray(selection) ? selection.map(Number).sort((a, b) => a - b) : [];
  const good = expected.length === chosen.length && expected.every((idx, i) => idx === chosen[i]);
  return {
    type: "mcq",
    correct: good,
    score: good ? 1 : 0,
    total: 1,
    expected,
    chosen,
    spec: null,
  };
}

function renderHome() {
  const min = 1;
  const max = allQuestions.length;
  els.card.innerHTML = `
    <section class="home">
      <div class="home-hero">
        <div class="eyebrow">Quiz interactif</div>
        <h2>CCNA 1 - Examen final</h2>
        <p>Choisis combien de questions tu veux travailler, lance le quiz, puis vérifie chaque correction avec le bouton dédié.</p>
      </div>

      <div class="home-grid">
        <div class="home-panel">
          <label class="search-label" for="session-size">Nombre de questions</label>
          <input id="session-size" type="range" min="${min}" max="${max}" value="${state.sessionSize}" />
          <div class="home-range-value"><strong id="session-size-value">${state.sessionSize}</strong> questions</div>
          <p class="home-note">Le quiz prendra des questions aléatoires dans la banque de ${allQuestions.length} questions.</p>
        </div>

        <div class="home-panel">
          <button class="accent start-btn" id="start-quiz" type="button">Commencer le quiz</button>
          <button class="ghost start-btn" id="start-max" type="button">Utiliser toutes les questions</button>
        </div>
      </div>
    </section>
  `;

  const input = document.getElementById("session-size");
  const value = document.getElementById("session-size-value");
  input.addEventListener("input", () => {
    state.sessionSize = Number(input.value);
    value.textContent = String(state.sessionSize);
  });

  document.getElementById("start-quiz").addEventListener("click", () => {
    startQuiz(state.sessionSize);
  });

  document.getElementById("start-max").addEventListener("click", () => {
    state.sessionSize = allQuestions.length;
    startQuiz(state.sessionSize);
  });

  els.questionMeta.textContent = "Accueil";
  els.typeMeta.textContent = "Prêt";
  els.progressFill.style.width = "0%";
  els.progressText.textContent = "Choisis le nombre de questions pour démarrer.";
}

function startQuiz(count) {
  state.deck = sampleQuestions(allQuestions, count);
  state.currentIndex = 0;
  state.mode = "quiz";
  state.selected = {};
  state.verified = {};
  state.results = {};
  saveState();
  render();
}

function renderAssociation(question, spec) {
  const current = state.selected[question.id] || [];
  const verified = Boolean(state.verified[question.id]);
  const rows = spec.leftItems
    .map(
      (left, idx) => `
        <div class="assoc-row">
          <div class="assoc-left">
            <span class="assoc-label">Élément ${idx + 1}</span>
            <div class="assoc-term">${left}</div>
          </div>
          <div class="assoc-right">
            <label class="assoc-label" for="assoc-${question.id}-${idx}">Correspondance</label>
            <select id="assoc-${question.id}-${idx}" data-assoc-select="${idx}" ${verified ? "disabled" : ""}>
              <option value="">Choisir une réponse</option>
              ${spec.rightItems
                .map(
                  (option, optionIdx) => `
                    <option value="${optionIdx}" ${String(current[idx] ?? "") === String(optionIdx) ? "selected" : ""}>${option}</option>
                  `
                )
                .join("")}
            </select>
            ${verified ? renderRowResult(spec.mapping[idx], current[idx]) : ""}
          </div>
        </div>
      `
    )
    .join("");

  const unused = spec.unusedRight?.length
    ? `<div class="assoc-empty"><strong>Non utilisé</strong><p>${spec.unusedRight.map((idx) => spec.rightItems[idx]).join(" · ")}</p></div>`
    : "";

  return `
    <div class="assoc-matcher">
      ${rows}
      ${unused}
    </div>
  `;
}

function renderRowResult(expected, got) {
  const ok = String(expected) === String(got);
  return `<div class="assoc-status ${ok ? "good" : "bad"}">${ok ? "Correct" : "Incorrect"}</div>`;
}

function renderMcqChoices(question, choices) {
  const current = state.selected[question.id] || [];
  const verified = Boolean(state.verified[question.id]);
  const multi = expectedMultiCount(question) > 1;
  return `
    <div class="choices">
      ${choices
        .map(
          (choice, idx) => `
            <button
              class="choice${current.includes(idx) ? " selected" : ""}"
              data-choice="${idx}"
              type="button"
              ${verified ? "disabled" : ""}
            >
              ${choice}
            </button>
          `
        )
        .join("")}
    </div>
    <div class="choices-hint">${multi ? "Sélection multiple possible." : "Sélectionne une seule réponse."}</div>
  `;
}

function renderCorrection(question, evaluation) {
  const assoc = getAssociationSpec(question);
  if (assoc) {
    const current = state.selected[question.id] || [];
    const rows = assoc.leftItems
      .map((left, idx) => {
        const expected = assoc.mapping[idx];
        const got = current[idx] === "" || current[idx] === undefined ? null : Number(current[idx]);
        const expectedText = assoc.rightItems[expected] || "Aucune réponse";
        const gotText = got === null ? "Aucune réponse" : assoc.rightItems[got] || "Réponse inconnue";
        return `
          <div class="assoc-correction-row">
            <strong>${left}</strong>
            <span>→</span>
            <span class="${got === expected ? "good" : "bad"}">${gotText}</span>
          </div>
          <div class="assoc-correction-row">
            <span class="muted">Corrigé</span>
            <span>→</span>
            <span>${expectedText}</span>
          </div>
        `;
      })
      .join("");

    return `
      <div class="assoc-score">${evaluation.correctRows}/${evaluation.rowCount} paires correctes</div>
      <div class="assoc-correction">
        <h3>Ta réponse et le corrigé</h3>
        ${rows}
      </div>
    `;
  }

  const { choices } = splitPromptAndChoices(question.lines || [], "mcq");
  const expected = evaluation.expected || [];
  const current = state.selected[question.id] || [];

  return `
    <div class="assoc-score">${evaluation.correct ? "1/1 question correcte" : "0/1 question correcte"}</div>
    <div class="assoc-correction">
      <h3>Ta réponse</h3>
      <p>${current.length ? current.map((idx) => choices[idx] || `Choix ${idx + 1}`).join(" ; ") : "Aucune réponse sélectionnée"}</p>
      <h3>Bonne réponse</h3>
      <p>${expected.length ? expected.map((idx) => choices[idx] || `Choix ${idx + 1}`).join(" ; ") : "Corrigé indisponible"}</p>
    </div>
  `;
}

function renderQuiz() {
  const question = state.deck[state.currentIndex];
  if (!question) {
    renderResult();
    return;
  }

  const assoc = getAssociationSpec(question);
  const { prompt, choices } = splitPromptAndChoices(question.lines || [], question.type);
  const verified = Boolean(state.verified[question.id]);
  const evaluation = state.results[question.id] || null;
  const isImage = Boolean(question.image);

  const questionBody = assoc
    ? renderAssociation(question, assoc)
    : renderMcqChoices(question, choices);
  const nextLabel = state.currentIndex >= state.deck.length - 1 ? "Terminer" : "Question suivante";

  const explanation = verified
    ? (question.explanation || "Aucune explication détaillée n’est fournie dans le PDF pour cette question.")
    : "Choisis ta réponse, puis clique sur « Vérifier la correction ».";

  els.card.innerHTML = `
    <div class="question-head">
      <div>
        <div class="question-number">Question ${question.id} <small>page ${question.page}</small></div>
      </div>
      <div class="badges">
        <span class="badge">${assoc ? "Association" : expectedMultiCount(question) > 1 ? "QCM multiple" : "QCM"}</span>
        ${isImage ? `<span class="badge">Illustration</span>` : ""}
        ${verified ? `<span class="badge">Correction affichée</span>` : `<span class="badge">En attente</span>`}
      </div>
    </div>

    <p class="prompt">${assoc?.prompt || prompt}</p>
    ${isImage ? `<figure class="media"><img src="./${question.image}" alt="Illustration question ${question.id}" /></figure>` : ""}
    ${questionBody}

    <div class="explanation">
      <h3>Correction</h3>
      <div class="explanation-body">${verified && evaluation ? renderCorrection(question, evaluation) : `<p>${explanation}</p>`}</div>
      <div class="quiz-actions">
        <button class="accent" id="check-btn" type="button">${verified ? "Revoir la correction" : "Vérifier la correction"}</button>
        <button class="ghost" id="next-btn-local" type="button">${nextLabel}</button>
        <button class="ghost" id="exit-btn" type="button">Retour à l’accueil</button>
      </div>
    </div>
  `;

  if (assoc) {
    els.card.querySelectorAll("[data-assoc-select]").forEach((select) => {
      select.addEventListener("change", (event) => {
        const idx = Number(event.target.getAttribute("data-assoc-select"));
        const value = event.target.value;
        const current = Array.isArray(state.selected[question.id]) ? [...state.selected[question.id]] : [];
        current[idx] = value;
        state.selected[question.id] = current;
        saveState();
      });
    });
  } else {
    els.card.querySelectorAll("[data-choice]").forEach((button) => {
      button.addEventListener("click", () => {
        const idx = Number(button.getAttribute("data-choice"));
        const current = Array.isArray(state.selected[question.id]) ? [...state.selected[question.id]] : [];
        const multi = expectedMultiCount(question) > 1;
        if (multi) {
          const pos = current.indexOf(idx);
          if (pos >= 0) current.splice(pos, 1);
          else current.push(idx);
          current.sort((a, b) => a - b);
        } else {
          current.length = 0;
          current.push(idx);
        }
        state.selected[question.id] = current;
        saveState();
        render();
      });
    });
  }

  document.getElementById("check-btn").addEventListener("click", () => {
    const evaluationNow = evaluateQuestion(question, state.selected[question.id] || []);
    state.verified[question.id] = true;
    state.results[question.id] = evaluationNow;
    saveState();
    render();
  });

  document.getElementById("next-btn-local").addEventListener("click", () => {
    if (state.currentIndex >= state.deck.length - 1) {
      state.mode = "result";
      saveState();
      render();
      return;
    }
    state.currentIndex = Math.min(state.deck.length - 1, state.currentIndex + 1);
    saveState();
    render();
  });

  document.getElementById("exit-btn").addEventListener("click", () => {
    state.mode = "home";
    saveState();
    render();
  });

  updateStatus();
}

function renderResult() {
  const correctCount = Object.values(state.results).filter((result) => result && result.correct).length;
  const total = state.deck.length;
  const wrong = state.deck.filter((question) => !state.results[question.id]?.correct);

  els.card.innerHTML = `
    <section class="result">
      <div class="home-hero">
        <div class="eyebrow">Résultat</div>
        <h2>${correctCount}/${total} réponses correctes</h2>
        <p>Tu peux revoir les questions ratées ou relancer un nouveau quiz.</p>
      </div>
      <div class="result-grid">
        <div class="result-panel">
          <strong>Score</strong>
          <span>${Math.round((correctCount / Math.max(1, total)) * 100)}%</span>
        </div>
        <div class="result-panel">
          <strong>Questions à revoir</strong>
          <span>${wrong.length}</span>
        </div>
      </div>
      <div class="quiz-actions">
        <button class="accent" id="restart-btn" type="button">Recommencer</button>
        <button class="ghost" id="home-btn" type="button">Accueil</button>
      </div>
      ${wrong.length ? `<div class="wrong-list">${wrong.map((q) => `<div class="wrong-item">Question ${q.id}</div>`).join("")}</div>` : ""}
    </section>
  `;

  document.getElementById("restart-btn").addEventListener("click", () => {
    startQuiz(state.sessionSize);
  });
  document.getElementById("home-btn").addEventListener("click", () => {
    state.mode = "home";
    saveState();
    render();
  });

  els.questionMeta.textContent = "Résultat";
  els.typeMeta.textContent = "Terminé";
  els.progressFill.style.width = "100%";
  els.progressText.textContent = `${correctCount} bonne(s) réponse(s) sur ${total}.`;
}

function updateStatus() {
  if (state.mode !== "quiz") return;
  const total = state.deck.length;
  const current = state.currentIndex + 1;
  const verifiedCount = Object.keys(state.results).length;
  const correctCount = Object.values(state.results).filter((result) => result && result.correct).length;
  els.total.textContent = String(total);
  els.visible.textContent = String(verifiedCount);
  els.page.textContent = String(state.deck[state.currentIndex]?.page || 0);
  els.questionMeta.textContent = `Question ${current} / ${total}`;
  els.typeMeta.textContent = `${correctCount} correcte(s)`;
  els.progressFill.style.width = `${(current / Math.max(1, total)) * 100}%`;
  els.progressText.textContent = `${current} sur ${total} questions`;
}

function renderSidebarForHome() {
  els.total.textContent = String(allQuestions.length);
  els.visible.textContent = String(allQuestions.length);
  els.page.textContent = "1";
  els.questionMeta.textContent = "Accueil";
  els.typeMeta.textContent = "Choix";
  els.progressFill.style.width = "0%";
  els.progressText.textContent = "Choisis le nombre de questions puis démarre.";
}

function render() {
  renderFilters();

  if (state.mode === "home") {
    renderSidebarForHome();
    renderHome();
    els.prev.disabled = true;
    els.next.disabled = true;
    els.shuffle.disabled = true;
    return;
  }

  if (state.mode === "result") {
    renderResult();
    els.prev.disabled = true;
    els.next.disabled = true;
    els.shuffle.disabled = true;
    return;
  }

  if (!state.deck.length) {
    startQuiz(state.sessionSize);
    return;
  }

  els.prev.disabled = state.currentIndex <= 0;
  els.next.disabled = state.currentIndex >= state.deck.length - 1;
  els.shuffle.disabled = false;

  const list = filteredQuestions();
  els.total.textContent = String(state.deck.length);
  els.visible.textContent = String(Object.keys(state.results).length);
  els.page.textContent = String(state.deck[state.currentIndex]?.page || 0);
  renderQuiz();
}

els.search.addEventListener("input", (event) => {
  state.search = event.target.value;
  render();
});

els.prev.addEventListener("click", () => {
  if (state.mode !== "quiz") return;
  state.currentIndex = Math.max(0, state.currentIndex - 1);
  saveState();
  render();
});

els.next.addEventListener("click", () => {
  if (state.mode !== "quiz") return;
  state.currentIndex = Math.min(state.deck.length - 1, state.currentIndex + 1);
  saveState();
  render();
});

els.shuffle.addEventListener("click", () => {
  if (state.mode !== "quiz") return;
  state.currentIndex = Math.floor(Math.random() * state.deck.length);
  saveState();
  render();
});

if (state.mode !== "quiz") {
  state.mode = "home";
  saveState();
}

render();

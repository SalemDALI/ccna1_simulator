const data = window.QUIZ_DATA || { questions: [] };
const questions = data.questions || [];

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

const state = {
  index: Number(localStorage.getItem("ccna.quiz.index") || 0),
  filter: "all",
  search: "",
  revealed: new Set(JSON.parse(localStorage.getItem("ccna.quiz.revealed") || "[]")),
  selections: JSON.parse(localStorage.getItem("ccna.quiz.selections") || "{}"),
};

const filterDefs = [
  { id: "all", label: "Tout" },
  { id: "mcq", label: "QCM" },
  { id: "association", label: "Association" },
  { id: "image", label: "Images" },
];

function saveState() {
  localStorage.setItem("ccna.quiz.index", String(state.index));
  localStorage.setItem("ccna.quiz.revealed", JSON.stringify([...state.revealed]));
  localStorage.setItem("ccna.quiz.selections", JSON.stringify(state.selections));
}

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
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
  let sawPromptMark = false;
  for (let i = 0; i < clean.length; i += 1) {
    const line = clean[i];
    const next = clean[i + 1] || "";
    if (/\?$/.test(line) || /^\(Choisissez/.test(line) || /^Reliez /.test(line) || /^Associez /.test(line)) {
      promptEnd = i + 1;
      sawPromptMark = true;
      continue;
    }
    if (sawPromptMark && /^[A-Z0-9À-ÿ]/.test(line) && next && /^[A-Z0-9À-ÿ]/.test(next)) {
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
  const needle = normalize(state.search);
  return questions.filter((question) => {
    const typeOk = state.filter === "all" || question.type === state.filter;
    if (!typeOk) return false;
    if (!needle) return true;
    const hay = normalize(
      [
        question.id,
        question.page,
        question.type,
        question.raw,
        question.explanation,
      ].join(" ")
    );
    return hay.includes(needle);
  });
}

function ensureVisibleIndex(list) {
  if (!list.length) return 0;
  const currentQuestionId = questions[state.index]?.id;
  const filteredIndex = list.findIndex((question) => question.id === currentQuestionId);
  if (filteredIndex >= 0) return filteredIndex;
  state.index = questions.findIndex((q) => q.id === list[0].id);
  return 0;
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
      saveState();
    });
    els.filters.appendChild(btn);
  }
}

function renderQuestion(question) {
  const { prompt, choices } = splitPromptAndChoices(question.lines || [], question.type);
  const selectionKey = String(question.id);
  const currentSelection = state.selections[selectionKey] || [];
  const isMulti = /Choisissez\s+(deux|trois|quatre)/i.test(question.raw || "");
  const reveal = state.revealed.has(question.id);

  const choiceMarkup = choices.length
    ? `<div class="choices">${choices
        .map(
          (choice, idx) => `
            <button class="choice${currentSelection.includes(idx) ? " selected" : ""}" data-choice="${idx}" type="button">
              ${choice}
            </button>
          `
        )
        .join("")}</div>`
    : "";

  const associationMarkup =
    question.type === "association"
      ? `
        <div class="assoc-grid">
          <div class="assoc-col">
            <h3>Éléments</h3>
            ${question.lines
              .slice(1)
              .filter((line) => line.length)
              .map((line) => `<div class="assoc-item">${line}</div>`)
              .join("")}
          </div>
          <div class="assoc-col">
            <h3>Lecture guidée</h3>
            <div class="assoc-item">Utilise les paires du texte pour relier les éléments.</div>
            <div class="assoc-item">La version interactive peut être enrichie ensuite avec du glisser-déposer si tu veux une correction automatique.</div>
          </div>
        </div>
      `
      : "";

  const imageMarkup = question.image
    ? `<figure class="media"><img src="./${question.image}" alt="Illustration de la question ${question.id}" /></figure>`
    : "";

  els.card.innerHTML = `
    <div class="question-head">
      <div>
        <div class="question-number">Question ${question.id} <small>page ${question.page}</small></div>
      </div>
      <div class="badges">
        <span class="badge">${question.type === "mcq" ? (isMulti ? "QCM multiple" : "QCM") : question.type === "association" ? "Association" : "Schéma"}</span>
        ${question.image ? `<span class="badge">Illustration</span>` : ""}
        <span class="badge">${reveal ? "Correction affichée" : "Correction masquée"}</span>
      </div>
    </div>

    <p class="prompt">${prompt}</p>
    ${imageMarkup}
    ${associationMarkup}
    ${question.type !== "association" ? choiceMarkup : ""}

    <div class="explanation">
      <h3>Explication détaillée</h3>
      <p>${reveal ? question.explanation || "Aucune explication disponible dans le PDF pour cette question." : "Clique sur “Révéler la correction” pour afficher l'explication après ta réponse."}</p>
      <div style="margin-top:14px;">
        <button class="ghost" id="reveal-btn" type="button">${reveal ? "Masquer la correction" : "Révéler la correction"}</button>
      </div>
    </div>
  `;

  els.card.querySelectorAll("[data-choice]").forEach((button) => {
    button.addEventListener("click", () => {
      const idx = Number(button.getAttribute("data-choice"));
      const existing = new Set(state.selections[selectionKey] || []);
      if (isMulti) {
        if (existing.has(idx)) existing.delete(idx);
        else existing.add(idx);
        state.selections[selectionKey] = [...existing].sort((a, b) => a - b);
      } else {
        state.selections[selectionKey] = [idx];
      }
      saveState();
      render();
    });
  });

  const revealBtn = document.getElementById("reveal-btn");
  if (revealBtn) {
    revealBtn.addEventListener("click", () => {
      if (state.revealed.has(question.id)) state.revealed.delete(question.id);
      else state.revealed.add(question.id);
      saveState();
      render();
    });
  }
}

function render() {
  renderFilters();
  els.total.textContent = String(questions.length);

  const list = filteredQuestions();
  els.visible.textContent = String(list.length);

  if (!list.length) {
    els.card.innerHTML = `
      <div class="empty-state">
        <div>
          <h2>Aucune question ne correspond à ce filtre.</h2>
          <p>Essaie un autre mot-clé ou remets le filtre sur “Tout”.</p>
        </div>
      </div>
    `;
    els.questionMeta.textContent = "Aucun résultat";
    els.typeMeta.textContent = "Filtre actif";
    els.progressFill.style.width = "0%";
    els.progressText.textContent = "";
    return;
  }

  const visibleIndex = ensureVisibleIndex(list);
  const question = questions[state.index] || list[visibleIndex];
  if (!question) return;

  els.page.textContent = String(question.page);
  els.questionMeta.textContent = `Question ${question.id} / ${questions.length}`;
  els.typeMeta.textContent = question.type === "mcq" ? "QCM" : question.type === "association" ? "Association" : "Schéma";
  els.progressFill.style.width = `${((visibleIndex + 1) / list.length) * 100}%`;
  els.progressText.textContent = `${visibleIndex + 1} question${visibleIndex === 0 ? "" : "s"} affichée${list.length > 1 ? ` sur ${list.length}` : ""}`;

  renderQuestion(question);

  els.prev.disabled = state.index <= 0;
  els.next.disabled = state.index >= questions.length - 1;
}

els.search.addEventListener("input", (event) => {
  state.search = event.target.value;
  render();
});

els.prev.addEventListener("click", () => {
  state.index = Math.max(0, state.index - 1);
  saveState();
  render();
});

els.next.addEventListener("click", () => {
  state.index = Math.min(questions.length - 1, state.index + 1);
  saveState();
  render();
});

els.shuffle.addEventListener("click", () => {
  if (!questions.length) return;
  state.index = Math.floor(Math.random() * questions.length);
  saveState();
  render();
});

if (!questions.length) {
  els.card.innerHTML = `
    <div class="empty-state">
      <div>
        <h2>Jeu de données introuvable</h2>
        <p>Lance d’abord <code>python3 build_dataset.py</code> pour extraire les questions du PDF.</p>
      </div>
    </div>
  `;
} else {
  state.index = Math.min(Math.max(0, state.index), questions.length - 1);
  render();
}

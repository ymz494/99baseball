"use strict";

const difficulties = {
  regional: { name: "地区選抜", seconds: 4, minFactor: 1 },
  koshien: { name: "甲子園", seconds: 3, minFactor: 2 },
  jleague: { name: "Ｊリーグ", seconds: 2, minFactor: 3 },
  major: { name: "メジャーリーグ", seconds: 1.5, minFactor: 3 },
};

const opponentScore = 10;
const windupDuration = 2000;
const strikeDisplayDuration = 2000;
const get = (id) => document.getElementById(id);
const stage = get("stage");
const pitcher = get("pitcher");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const pitchPanel = get("pitch-panel");
const answer = get("answer");
const resultPanel = get("result-panel");
const finishPanel = get("finish-panel");
const startButton = get("start-button");
const stopButton = get("stop-button");
const difficultyInputs = [...document.querySelectorAll('input[name="difficulty"]')];
const fieldBases = [...document.querySelectorAll(".field-base")];
const mapBases = [...document.querySelectorAll(".base-map [data-base]")];
const strikeLamps = [...document.querySelectorAll("#strikes i")];
const outLamps = [...document.querySelectorAll("#outs i")];

let game;
let difficulty;
let phase = "idle";
let deck = [];
let problem;
let deadline;
let validAnswer = "";
let frame;
let phaseTimeout;
let soundOn = true;
let audioContext;

function newGame() {
  return { score: 0, strikes: 0, outs: 0, bases: 0, batter: 1 };
}

function recordPitch(game, correct) {
  if (correct) {
    const scored = Boolean(game.bases & 4);
    game.score += Number(scored);
    game.bases = ((game.bases << 1) | 1) & 7;
    game.strikes = 0;
    game.batter += 1;
    return { scored, struckOut: false };
  }

  game.strikes += 1;
  const struckOut = game.strikes === 3;
  if (struckOut) {
    game.outs += 1;
    game.strikes = 0;
    game.batter += 1;
  }
  return { scored: false, struckOut };
}

function nextProblem() {
  if (deck.length === 0) {
    const previous = problem;
    const { minFactor } = difficulty;
    for (let left = minFactor; left <= 9; left += 1) {
      for (let right = minFactor; right <= 9; right += 1) {
        deck.push([left, right]);
      }
    }
    for (let end = deck.length - 1; end > 0; end -= 1) {
      const pick = Math.floor(Math.random() * (end + 1));
      [deck[end], deck[pick]] = [deck[pick], deck[end]];
    }
    const last = deck.length - 1;
    if (previous && deck[last][0] === previous[0] && deck[last][1] === previous[1]) {
      [deck[last], deck[0]] = [deck[0], deck[last]];
    }
  }
  return deck.pop();
}

function setPhase(next) {
  phase = next;
  stage.dataset.phase = next;
}

function setStatus(text, detail) {
  get("field-status").textContent = text;
  get("batter-label").textContent = detail;
}

function setGameControls(playing) {
  stopButton.disabled = !playing;
  difficultyInputs.forEach((option) => { option.disabled = playing; });
}

function showScore(scored = false) {
  get("player-score").textContent = game.score;
  get("stadium-score").textContent = game.score;

  const playerTeam = get("player-score").parentElement;
  playerTeam.classList.remove("score-pop");
  if (scored) {
    void playerTeam.offsetWidth;
    playerTeam.classList.add("score-pop");
  }

  strikeLamps.forEach((lamp, position) => lamp.classList.toggle("on", position < game.strikes));
  outLamps.forEach((lamp, position) => lamp.classList.toggle("on", position < game.outs));
  get("strikes").setAttribute("aria-label", "ストライク " + game.strikes + "個");
  get("outs").setAttribute("aria-label", "アウト " + game.outs + "個");

  for (const marker of [...fieldBases, ...mapBases]) {
    const mask = 1 << (Number(marker.dataset.base) - 1);
    marker.classList.toggle("occupied", Boolean(game.bases & mask));
  }
  const baseNames = ["一塁", "二塁", "三塁"].filter((_, i) => game.bases & (1 << i));
  get("base-map").setAttribute("aria-label",
    baseNames.length ? "ランナー " + baseNames.join("、") : "ランナーなし");
}

function beginGame() {
  if (phase !== "idle" && phase !== "finish") return;
  readyAudio();
  difficulty = difficulties[difficultyInputs.find((option) => option.checked).value];
  game = newGame();
  deck = [];
  problem = undefined;
  startButton.hidden = true;
  finishPanel.hidden = true;
  pitchPanel.hidden = false;
  get("active-difficulty").hidden = false;
  get("active-difficulty").textContent = difficulty.name + " ・ " + difficulty.seconds + "秒";
  setGameControls(true);
  showScore();
  preparePitch();
  answer.focus({ preventScroll: true });
}

function stopGame() {
  window.clearTimeout(phaseTimeout);
  window.cancelAnimationFrame(frame);
  setPhase("idle");
  showPitcherPose("pitcher");
  delete stage.dataset.reaction;
  pitchPanel.hidden = true;
  resultPanel.hidden = true;
  answer.value = "";
  validAnswer = "";
  startButton.hidden = false;
  get("active-difficulty").hidden = true;
  setGameControls(false);
  game = newGame();
  showScore();
  setStatus("試合を中止しました", "試合開始で新しい試合が始まります");
  startButton.focus({ preventScroll: true });
}

function preparePitch() {
  resultPanel.hidden = true;
  delete stage.dataset.reaction;
  setPhase("windup");
  showPitcherPose("pitcher");
  setStatus("投球準備", game.batter + "人目の打者");

  const started = performance.now();
  function showWindup(now) {
    const elapsed = now - started;
    if (elapsed >= windupDuration) return;
    if (elapsed >= 1250) {
      showPitcherPose("pitcherStride");
    } else if (elapsed >= 380) {
      showPitcherPose("pitcherLift");
    }
    frame = window.requestAnimationFrame(showWindup);
  }

  if (!reducedMotion.matches) frame = window.requestAnimationFrame(showWindup);
  phaseTimeout = window.setTimeout(throwPitch, windupDuration);
}

function throwPitch() {
  window.cancelAnimationFrame(frame);
  showPitcherPose("pitcherThrow");
  problem = nextProblem();
  get("question").textContent = problem.join(" × ");
  answer.value = "";
  validAnswer = "";
  const allotted = difficulty.seconds * 1000;
  deadline = performance.now() + allotted;
  setPhase("pitch");
  setStatus("九九に答えよう！", game.batter + "人目の打者");
  answer.focus({ preventScroll: true });
  playSound("pitch");

  function showTime() {
    const remaining = Math.max(0, deadline - performance.now());
    const fill = get("timer-fill");
    fill.style.transform = "scaleX(" + remaining / allotted + ")";
    fill.classList.toggle("urgent", remaining <= 750);
    get("timer-number").textContent = (Math.ceil(remaining / 100) / 10).toFixed(1);
    if (remaining > 0) frame = window.requestAnimationFrame(showTime);
  }

  showTime();
  phaseTimeout = window.setTimeout(judgePitch, allotted);
}

function updateAnswer() {
  if (phase === "pitch" && performance.now() <= deadline) {
    validAnswer = answer.value.normalize("NFKC").replace(/[^0-9]/g, "").slice(0, 2);
  }
  if (answer.value !== validAnswer) answer.value = validAnswer;
}

function judgePitch() {
  if (phase !== "pitch") return;
  window.clearTimeout(phaseTimeout);
  window.cancelAnimationFrame(frame);
  setPhase("result");
  const expected = problem[0] * problem[1];
  const correct = Number(validAnswer) === expected;
  const { scored, struckOut } = recordPitch(game, correct);
  showScore(scored);

  const kind = correct ? "hit" : "strike";
  let title = "ストライク！";
  let result = (validAnswer ? "不正解" : "無回答") + " ・ 正解は " + expected;
  if (correct) {
    title = "ヒット！";
    result = scored ? "満塁から1点追加！" : game.bases === 7 ? "満塁！" : "打者は一塁へ";
  } else if (struckOut) {
    title = "三振アウト！";
  }
  const label = correct ? "安打" : "ストライク";
  get("result-label").textContent = label;
  get("result-title").textContent = title;
  get("result-detail").textContent = result;
  resultPanel.dataset.kind = kind;
  stage.dataset.reaction = kind;
  resultPanel.hidden = false;
  setStatus(title, result);
  playSound(kind);

  const gameOver = game.score > opponentScore || game.outs === 3;
  const hitDisplayDuration = gameOver ? 1720 : 1500;
  const resultDuration = correct ? hitDisplayDuration : strikeDisplayDuration;
  phaseTimeout = window.setTimeout(gameOver ? finishGame : preparePitch, resultDuration);
}

function finishGame() {
  setPhase("finish");
  resultPanel.hidden = true;
  pitchPanel.hidden = true;
  finishPanel.hidden = false;
  setGameControls(false);

  const won = game.score > opponentScore;
  const tied = game.score === opponentScore;
  const title = won ? "逆転サヨナラ勝ち！" : tied ? "引き分け！" : "敗戦";
  const detail = won ? "11点目が決勝点！" : "3アウトで九回裏が終了しました。";
  get("finish-title").textContent = title;
  get("final-player").textContent = game.score;
  get("finish-detail").textContent = detail;
  setStatus(title, "あなた " + game.score + " 対 " + opponentScore + " 相手");
  get("finish-title").focus({ preventScroll: true });
  if (won) playSound("win");
}

function readyAudio() {
  if (!soundOn) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  audioContext ??= new Audio();
  if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
}

function playSound(kind) {
  if (!soundOn || audioContext?.state !== "running") return;
  const tones = {
    pitch: [[640, 0, .09, "sine", 270]],
    hit: [[190, 0, .08, "square", 71], [520, .035, .11, "triangle"], [780, .11, .14, "triangle"]],
    strike: [[140, 0, .12, "triangle", 45]],
    win: [[523, 0, .18, "triangle"], [659, .14, .18, "triangle"], [784, .28, .32, "triangle"]],
  };
  const now = audioContext.currentTime;
  for (const [frequency, delay, duration, type, endFrequency] of tones[kind]) {
    const oscillator = audioContext.createOscillator();
    const volume = audioContext.createGain();
    const start = now + delay;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    volume.gain.setValueAtTime(.075, start);
    volume.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(volume).connect(audioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }
}

const pixels = {
  ball: [
    "......kkkk......",
    "....kkwwwwkk....",
    "...kwswwwwssk...",
    "..kwwrwwwwrrwk..",
    ".kwwrwwwwrwwsdk.",
    ".kwwsrwwrwswddk.",
    "kwwwwrwwrwddssdk",
    "kwwsrwwwrwwsssdk",
    "kwrrrrwwrwssdddk",
    "kwwrwwwwrddddddk",
    ".ksrwwssdrdddkk.",
    ".kwwsssddrdddk.",
    "..ksssddddrdk..",
    "...kdddddddk...",
    "....kkdddkk....",
    "......kkkk.....",
  ],
  batter: [
    "....................",
    "....................",
    ".tt.....kkkkk.......",
    ".tyt...khgggkk......",
    "..tyt.khhggggkk.....",
    "...ty.kggggggggk....",
    "....ty.kknnnkk......",
    ".....ty.kppnmk......",
    "......tykpppnk......",
    ".......tkgnnk.......",
    ".......kwwgknk......",
    "......kwwsggnnk.....",
    "......kwssgknppk....",
    "......kwsswk.kk.....",
    "......kggggk........",
    "......kwwsskk.......",
    ".....kwwskswk.......",
    ".....kwwk.kwsk......",
    "....kwwk..kssk......",
    "....kgk....kgk......",
    "...kggk....kggk.....",
    "...kkkk....kkkkk....",
    ".....z......z.......",
    "...zzzzzzzzzzz......",
  ],
  pitcher: [
    "............................",
    "............................",
    "..............kkkk..........",
    "............kkbbbbk.........",
    "...........kbbbbbkk.........",
    "..........kbbbbbbbk.........",
    "...........kknnnkk..........",
    "..........kmnpnpk...........",
    "..........knpppk............",
    "..........kknnkk............",
    ".........kwwbswk............",
    "........kwwwbsswk...........",
    "......kkknnwwsswk...........",
    ".....ktyttknswwwk...........",
    "......kttkkkwwsswk..........",
    ".........kbbbswk............",
    ".........kwwsswk............",
    "........kwwksswk............",
    "........ksk.kssk............",
    ".......kwwk.kwwk............",
    ".......kbk...kbk............",
    "......kbbk...kbbk...........",
    "......kbbk...kbbk...........",
    ".....kkkkk...kkkkk..........",
    "......zzzzzzzzzzzz..........",
    "............................",
  ],
  pitcherLift: [
    "............................",
    "...............kkkk.........",
    ".............kkbbbbk........",
    "............kbbbbbkk........",
    "...........kbbbbbbkk........",
    "............kknnnkk.........",
    "...........kmnpnpk..........",
    "......kk...knpppk...........",
    ".....ktyk.kknnkk............",
    ".....kttknkwwbswk...........",
    "......kttnnnwwbsswk.........",
    ".......kkknnwwsswwk.........",
    "........kkkkwwwsswk.........",
    "......kkwwskwsswk...........",
    ".....kwwwwkbbbk.............",
    ".....kwwkwwsswk.............",
    ".....kbk.ksswwk.............",
    "....kbbk.ksswk..............",
    "....kkkk..kwwk..............",
    ".............kwwk...........",
    "..............kbk...........",
    "..............kbk...........",
    "..............kbbk..........",
    ".............kkkkk..........",
    "...........zzzzzzzzz........",
    "............................",
  ],
  pitcherStride: [
    "......................kk....",
    ".....................kwwk...",
    ".....................kwsnk..",
    "....................knpnk...",
    "............kkkk.knpk.......",
    "..........kkbbbbknk.........",
    ".........kbbbbbbnnk.........",
    "........kbbbbbbknk..........",
    ".........kknnnkwwk..........",
    "........kmnpnwssk...........",
    ".......kknppkwwwsk..........",
    ".....ktykknwwsswk...........",
    "....ktytnwwwbsswk...........",
    "...kttkkkwwssswk............",
    "....kk...kbbbswk............",
    "........kwwwwsswk...........",
    ".......kwwskswwwk...........",
    "......kwwk..kswwk...........",
    ".....kwwk....kswwk..........",
    "....kwwk......kswwk.........",
    "....kbk.........kbk.........",
    "...kbbk.........kbbk........",
    "..kbbk...........kbk........",
    ".kkkkk..........kkkk........",
    "..zzzzzzzzzzzzzzzzzzz.......",
    "............................",
  ],
  pitcherThrow: [
    "............................",
    "............................",
    "............................",
    "..kk........................",
    ".knnk...kkkk................",
    "..knpk.kkbbbbk..............",
    "...knpnkbbbbbbkk............",
    "....knpnkbbbbbbbk...........",
    ".....knnwkknnnkk............",
    ".....kwwwwkmnpnpk...........",
    "......kswwsknppnk...........",
    ".......kksswwknnkk..........",
    "........kwwbwwssswk.........",
    ".........kwwbsswwktkk.......",
    ".........kwwssswknktyk......",
    "........kwwbssbk.kkttk......",
    ".......kwwwwsk...kkkk....kk.",
    "......kwwwwsk.......kkkkbk..",
    ".....kwwksswk...kkkwwsbkk...",
    "....kwwk.ksskkkkwwswwk......",
    "....kbk...kwwsswwskkk.......",
    "...kbbk...kkkkkkk...........",
    "..kbbk......................",
    ".kkkkk......................",
    "..zzzzzzzzzzzzzzzzzzzz......",
    "............................",
  ],
  catcher: [
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "....................",
    "..........kkkk......",
    ".........kbbbbk.....",
    "........kbbbbbkk....",
    "........kwkbkwbk....",
    "........kknpnbk.....",
    ".....kk..kwkbk......",
    "....kyttkwbbbbk.....",
    "...ktytkpbbssbkk....",
    "....kk.kwbssbwsk....",
    "......kssbbbsssk....",
    ".....kwwkbsbsswk....",
    "....kwsk.kkkbssk....",
    "...kbsk....kwbk.....",
    "..kbbk.....kbk......",
    "..kkkk.....kkkk.....",
    ".....z......z.......",
    "...zzzzzzzzzzzz.....",
  ],
  runner: [
    "....................",
    ".........kkkk.......",
    "........khgggk......",
    ".......khggggkk.....",
    ".......kgggggggk....",
    "........knnnkk......",
    "........knpnk.......",
    ".......kwnnkk.......",
    "......kwwggwnk......",
    ".....knggwwknnk.....",
    ".....kpkwwsk.kk.....",
    "......kkwwwk........",
    ".......kgggsk.......",
    "......kwwkswk.......",
    "......ksk.kswk......",
    ".....kwsk..kssk.....",
    ".....kgk....kgk.....",
    "....kggk....kggk....",
    "....kkkk....kkkkk...",
    "......zzzzzzzz......",
  ],
  sound: [
    ".......ii.......",
    "......iii..i....",
    ".....iiii...i...",
    "..iiiiiii....i..",
    "..iiiiiii..i..i.",
    "..iiiiiii...i.i.",
    "..iiiiiii...i.i.",
    "..iiiiiii..i..i.",
    "..iiiiiii....i..",
    ".....iiii...i...",
    "......iii..i....",
    ".......ii.......",
  ],
  mute: [
    ".......ii.......",
    "......iii.......",
    ".....iiii.......",
    "..iiiiiii..i..i.",
    "..iiiiiii...ii..",
    "..iiiiiii...ii..",
    "..iiiiiii..i..i.",
    "..iiiiiii.......",
    "..iiiiiii.......",
    ".....iiii.......",
    "......iii.......",
    ".......ii.......",
  ],
};

const palette = {
  k: "#242321", w: "#fff4dc", s: "#c6c0ad", d: "#d5bd9d",
  r: "#b94831", h: "#88b64b", g: "#256847", b: "#456788",
  n: "#e59c67", p: "#ffca85", m: "#38334a", t: "#9c562b",
  y: "#efa950", z: "#18281e55", i: "#202b24",
};

function drawSprite(canvas, name) {
  const sprite = pixels[name];
  canvas.width = Math.max(...sprite.map((line) => line.length));
  canvas.height = sprite.length;
  const context = canvas.getContext("2d");
  if (!context) return;
  sprite.forEach((line, y) => {
    [...line].forEach((pixel, x) => {
      if (pixel === ".") return;
      context.fillStyle = palette[pixel];
      context.fillRect(x, y, 1, 1);
    });
  });
}

function showPitcherPose(pose) {
  if (pitcher.dataset.sprite === pose) return;
  drawSprite(pitcher, pose);
  pitcher.dataset.sprite = pose;
}

document.querySelectorAll("[data-sprite]").forEach((canvas) => drawSprite(canvas, canvas.dataset.sprite));
game = newGame();
showScore();
startButton.addEventListener("click", beginGame);
stopButton.addEventListener("click", stopGame);
get("replay-button").addEventListener("click", beginGame);
answer.addEventListener("beforeinput", (event) => {
  if (phase !== "pitch" || performance.now() > deadline) event.preventDefault();
});
answer.addEventListener("input", updateAnswer);
get("pitch-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (event.submitter?.matches("button")) answer.focus({ preventScroll: true });
  judgePitch();
});
get("sound-toggle").addEventListener("click", (event) => {
  soundOn = !soundOn;
  event.currentTarget.setAttribute("aria-pressed", String(soundOn));
  drawSprite(event.currentTarget.querySelector("canvas"), soundOn ? "sound" : "mute");
  readyAudio();
  if (soundOn) playSound("pitch");
});

for (const art of ["hit", "strike"]) {
  const preload = new Image();
  preload.src = "assets/" + art + ".png";
}

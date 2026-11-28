(() => {
  "use strict";
  type Position = { x: number; y: number };
  type ProjectionInput = { spawnAt: number; lane: number };
  type DrawingNote = ProjectionInput & { color: string; targetAt?: number; hit?: boolean; missed?: boolean };
  type Note = DrawingNote & { id: number; targetAt: number; hit: boolean; missed: boolean };
  type Pointer = Position & { angle: number; id: number; active: boolean; pointerType: string; down?: boolean };
  type Star = Position & { r: number; tw: number };
  type Trail = { x1: number; y1: number; x2: number; y2: number; age: number; life: number; color: string };
  type Particle = Position & { vx: number; vy: number; age: number; life: number; r: number; color: string };
  type AudioSession = { audio: AudioContext; master: GainNode; noiseBuffer: AudioBuffer };
  type RunMode = "ready" | "running" | "paused" | "complete";
  type GameState = {
    mode: RunMode;
    startAt: number; pausedAt: number; elapsed: number;
    score: number; combo: number; bestCombo: number; hits: number; misses: number;
    chart: Note[]; trails: Trail[]; particles: Particle[]; beat: number; musicStep: number;
    muted: boolean; audioSession: AudioSession | null; audioStartAt: number;
    shake: number; judgeUntil: number; lastTimingHintAt: number; lastNow: number;
    pointer: Pointer | null; stars: Star[]; saberGlow: number; runId: number;
  };

  function $(id: string): HTMLElement {
    const element = document.getElementById(id);
    if (!element) throw new Error("Missing game element: " + id);
    return element;
  }
  function sceneContext(element: HTMLElement): [HTMLCanvasElement, CanvasRenderingContext2D] {
    if (!(element instanceof HTMLCanvasElement)) throw new Error("Game scene must be a canvas");
    const context = element.getContext("2d", { alpha: false });
    if (!context) throw new Error("Game scene requires a 2D canvas context");
    return [element, context];
  }
  const [canvas, ctx] = sceneContext($("scene"));
  const DURATION = 75;
  const BPM = 90;
  const BEAT = 60 / BPM;
  const BLOCK_TRAVEL = BEAT * 3;
  const BLOCK_EVERY_BEATS = 2;
  const HIT_WINDOW = .14;
  const NOTE_COLORS = ["#ff477e", "#39e6ff"];
  const state: GameState = {
    mode: "ready", startAt: 0, pausedAt: 0, elapsed: 0, score: 0, combo: 0, bestCombo: 0,
    hits: 0, misses: 0, chart: [], trails: [], particles: [], beat: -1, musicStep: -1,
    muted: false, audioSession: null, audioStartAt: 0, shake: 0, judgeUntil: 0, lastTimingHintAt: -1, lastNow: 0, pointer: null,
    stars: [], saberGlow: 0, runId: 0
  };
  const palette = ["#39e6ff", "#63a6ff", "#b275ff", "#ff6c9c", "#ffbb62", "#b9ff78"];

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!state.stars.length) {
      state.stars = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.25 + .2, tw: Math.random() * 7 }));
    }
  }
  window.addEventListener("resize", resize, { passive: true });
  resize();

  function makeChart(runId: number) {
    let seed = (runId * 92821 + 0x6d2b79f5) >>> 0;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const notes: Note[] = [];
    const firstTargetBeat = Math.ceil(BLOCK_TRAVEL / BEAT) + 1;
    for (let targetBeat = firstTargetBeat; targetBeat * BEAT < DURATION - HIT_WINDOW; targetBeat += BLOCK_EVERY_BEATS) {
      const color = NOTE_COLORS[Math.floor(random() * NOTE_COLORS.length)];
      const targetAt = targetBeat * BEAT;
      notes.push({ id: notes.length, spawnAt: targetAt - BLOCK_TRAVEL, targetAt, color, lane: Math.floor(random() * 3) - 1, hit: false, missed: false });
    }
    return notes;
  }

  function fmtScore(score: number) { return Math.max(0, score).toString().padStart(6, "0"); }
  function updateBestLabel() {
    let best = 0;
    try { best = Number(localStorage.getItem("neon-cut-best") || 0); } catch (_) {}
    $("best-score").textContent = best ? fmtScore(best) : "—";
  }
  function accuracy() {
    const total = state.hits + state.misses;
    return total ? Math.round((state.hits / total) * 100) : 100;
  }
  function updateHud() {
    $("score").textContent = fmtScore(state.score);
    $("combo").textContent = String(state.combo);
    $("combo-large").textContent = String(state.combo);
    $("accuracy").textContent = `${accuracy()}%`;
    const p = Math.max(0, Math.min(1, state.elapsed / DURATION));
    $("progress-fill").style.width = `${p * 100}%`;
    const remain = Math.max(0, DURATION - state.elapsed);
    $("time-left").textContent = `${String(Math.floor(remain / 60)).padStart(2,"0")}:${String(Math.floor(remain % 60)).padStart(2,"0")}`;
    $("run-state").textContent = state.mode === "running" ? "LIVE · HIT ON THE BEAT" : state.mode === "paused" ? "RUN PAUSED" : state.mode === "complete" ? "TRACK COMPLETE" : "READY WHEN YOU ARE";
    $("combo-wrap").classList.toggle("show", state.mode === "running" && state.combo >= 4);
  }

  async function ensureAudio() {
    if (!state.audioSession) {
      const AudioContext = window.AudioContext || (window as Window & { webkitAudioContext?: typeof window.AudioContext }).webkitAudioContext;
      if (!AudioContext) return;
      const audio = new AudioContext();
      const master = audio.createGain();
      master.gain.value = state.muted ? 0 : .3;
      master.connect(audio.destination);
      const noiseBuffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
      const noise = noiseBuffer.getChannelData(0);
      for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
      state.audioSession = { audio, master, noiseBuffer };
    }
    const { audio } = state.audioSession;
    if (audio.state === "suspended") await audio.resume();
  }
  function tone(freq: number, duration: number, type: OscillatorType, volume: number, endFreq: number, pan = 0, when: number | null = null) {
    if (!state.audioSession || state.muted) return;
    const { audio, master } = state.audioSession;
    const t = when !== null && Number.isFinite(when) ? when : audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const panner = audio.createStereoPanner ? audio.createStereoPanner() : null;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(18, endFreq), t + duration);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    if (panner) { panner.pan.value = pan; osc.connect(gain); gain.connect(panner); panner.connect(master); }
    else { osc.connect(gain); gain.connect(master); }
    osc.start(t); osc.stop(t + duration + .03);
  }
  function noiseBurst(duration: number, volume: number, cutoff: number, when: number | null = null) {
    if (!state.audioSession || state.muted) return;
    const { audio, master, noiseBuffer } = state.audioSession;
    const t = when !== null && Number.isFinite(when) ? when : audio.currentTime;
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    source.buffer = noiseBuffer;
    filter.type = "highpass";
    filter.frequency.setValueAtTime(cutoff, t);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    source.connect(filter); filter.connect(gain); gain.connect(master);
    source.start(t); source.stop(t + duration);
  }
  function musicStep(index: number) {
    if (state.muted || !state.audioSession) return;
    const when = state.audioStartAt + index * (BEAT / 2);
    if (when < state.audioSession.audio.currentTime + .005) return;
    const roots = [110, 98, 82.4, 92.5];
    const melody = [4, 4.8, 6, 8, 6, 4.8, 3, 4.8];
    const stepInBar = index % 8;
    const beatInBar = Math.floor(stepInBar / 2);
    const root = roots[Math.floor(index / 8) % roots.length];

    if (stepInBar === 0) {
      tone(root * 2, BEAT * 3.7, "triangle", .045, root * 2 * .995, -.25, when);
      tone(root * 2.4, BEAT * 3.7, "triangle", .035, root * 2.4 * .995, 0, when);
      tone(root * 3, BEAT * 3.7, "triangle", .03, root * 3 * .995, .25, when);
    }
    if (index % 2 === 0) {
      tone(root / 2, .3, "triangle", .09, root / 2 * .94, 0, when);
      noiseBurst(.035, beatInBar % 2 === 0 ? .045 : .025, 6200, when);
      if (beatInBar === 0) tone(140, .25, "sine", .28, 42, 0, when);
      if (beatInBar === 2) {
        noiseBurst(.14, .12, 1200, when);
        tone(185, .13, "triangle", .08, 105, 0, when);
      }
    } else {
      noiseBurst(.025, .024, 7200, when);
    }
    const note = root * melody[stepInBar];
    tone(note, .15, "sine", .045, note * .995, (stepInBar - 3.5) / 7, when);
  }
  function popSound() {
    tone(660, .16, "triangle", .16, 1040);
    tone(980, .1, "sine", .055, 1480);
  }
  async function startRun() {
    await ensureAudio();
    state.runId++;
    state.chart = makeChart(state.runId);
    state.mode = "running";
    const leadIn = .1;
    state.startAt = performance.now() / 1000 + leadIn;
    state.audioStartAt = state.audioSession ? state.audioSession.audio.currentTime + leadIn : 0;
    state.elapsed = 0; state.score = 0; state.combo = 0; state.bestCombo = 0;
    state.hits = 0; state.misses = 0; state.beat = -1; state.musicStep = -1; state.lastTimingHintAt = -1;
    state.trails = []; state.particles = []; state.shake = 0; state.saberGlow = 0;
    state.pointer = null;
    $("start-overlay").classList.add("hidden");
    $("pause-overlay").classList.add("hidden");
    $("result-overlay").classList.add("hidden");
    updateHud();
    if (document.documentElement.requestFullscreen && !document.fullscreenElement && window.innerWidth > 720) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }
  function pauseRun() {
    if (state.mode !== "running") return;
    state.mode = "paused"; state.pausedAt = performance.now() / 1000;
    $("pause-overlay").classList.remove("hidden");
    updateHud();
  }
  function resumeRun() {
    if (state.mode !== "paused") return;
    const now = performance.now() / 1000;
    state.startAt += now - state.pausedAt;
    if (state.audioSession) state.audioStartAt += now - state.pausedAt;
    state.mode = "running";
    $("pause-overlay").classList.add("hidden");
    updateHud();
  }
  function endRun() {
    state.mode = "complete";
    state.combo = 0;
    let best = 0;
    try {
      best = Number(localStorage.getItem("neon-cut-best") || 0);
      if (state.score > best) { best = state.score; localStorage.setItem("neon-cut-best", String(best)); }
    } catch (_) { best = state.score; }
    $("final-score").textContent = fmtScore(state.score);
    $("final-accuracy").textContent = `${accuracy()}%`;
    $("final-best").textContent = String(state.bestCombo);
    $("final-hits").textContent = String(state.hits);
    $("result-kicker").textContent = state.score > 0 && accuracy() >= 90 ? "TRACK COMPLETE · CLEAN RUN" : "TRACK COMPLETE";
    $("result-title").innerHTML = accuracy() >= 75 ? "NICE<br><em>RUN.</em>" : "KEEP<br><em>GOING.</em>";
    $("result-overlay").classList.remove("hidden");
    updateBestLabel();
    updateHud();
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }

  function showJudge(label: string, miss = false) {
    const el = $("judge");
    el.textContent = label;
    el.classList.toggle("miss", miss);
    el.classList.add("show");
    state.judgeUntil = performance.now() / 1000 + .45;
  }
  function burst(x: number, y: number, color: string, count = 12) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 55 + Math.random() * 220;
      state.particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: .38 + Math.random() * .42, age: 0, r: 1 + Math.random() * 3, color });
    }
  }
  function projectNote(note: ProjectionInput, now: number) {
    const age = now - note.spawnAt;
    const depth = Math.max(0, Math.min(1.1, age / BLOCK_TRAVEL));
    const w = window.innerWidth;
    const h = window.innerHeight;
    const horizon = h * .29;
    const travel = h * .49;
    const perspective = .22 + depth * .84;
    const x = w / 2 + note.lane * Math.min(w * .15, 152) * perspective;
    const y = horizon + travel * depth;
    const size = (42 + Math.min(w, h) * .035) * perspective;
    return { x, y, size, depth, age };
  }
  function popBlock(note: Note, timingError: number) {
    if (state.mode !== "running") return;
    const now = state.elapsed;
    if (note.hit || note.missed) return;
    note.hit = true;
    state.hits++;
    state.combo++;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    state.score += 100 + Math.min(state.combo, 40) * 5;
    state.saberGlow = .22;
    state.shake = Math.max(state.shake, 1.2);
    const pos = projectNote(note, now);
    burst(pos.x, pos.y, note.color, 14);
    popSound();
    showJudge(timingError <= .055 ? "ON BEAT" : "GOOD");
    updateHud();
  }
  function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
    const dx = x2 - x1, dy = y2 - y1;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSquared)) : 0;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }
  function popAlongSegment(x1: number, y1: number, x2: number, y2: number, giveTimingHint = false) {
    if (state.mode !== "running") return;
    for (const note of state.chart) {
      if (note.hit || note.missed) continue;
      const pos = projectNote(note, state.elapsed);
      if (distanceToSegment(pos.x, pos.y, x1, y1, x2, y2) > pos.size * .58 + 10) continue;
      const timingError = Math.abs(note.targetAt - state.elapsed);
      if (timingError <= HIT_WINDOW) popBlock(note, timingError);
      else if (giveTimingHint && note.targetAt > state.elapsed && note.targetAt - state.elapsed <= .55 && state.elapsed - state.lastTimingHintAt > .45) {
        state.lastTimingHintAt = state.elapsed;
        showJudge("WAIT FOR THE BEAT");
      }
    }
  }
  function addMouseTrail(x1: number, y1: number, x2: number, y2: number) {
    state.trails.push({
      age: 0, life: .23, color: "#d9ff6a",
      x1, y1, x2, y2
    });
  }

  function tick(now: number) {
    if (state.mode !== "running") return;
    state.elapsed = Math.max(0, now - state.startAt);
    const beat = Math.floor(state.elapsed / BEAT);
    const currentMusicStep = Math.floor((state.elapsed + .12) / (BEAT / 2));
    if (currentMusicStep > state.musicStep) {
      for (let i = state.musicStep + 1; i <= currentMusicStep; i++) musicStep(i);
      state.musicStep = currentMusicStep;
    }
    if (beat > state.beat) {
      for (let i = state.beat + 1; i <= beat; i++) {
        if (i % 4 === 0) {
          const pulse = $("beat-pulse");
          pulse.classList.remove("pop"); void pulse.offsetWidth; pulse.classList.add("pop");
        }
      }
      state.beat = beat;
    }
    if (state.pointer?.active) popAlongSegment(state.pointer.x, state.pointer.y, state.pointer.x, state.pointer.y);
    for (const note of state.chart) {
      if (!note.hit && !note.missed && state.elapsed > note.targetAt + HIT_WINDOW) {
        note.missed = true;
        state.misses++;
        state.combo = 0;
        state.shake = Math.max(state.shake, 1.4);
        showJudge("GOT AWAY", true);
      }
    }
    if (state.elapsed >= DURATION) { state.elapsed = DURATION; endRun(); }
    if (state.judgeUntil && now > state.judgeUntil) { $("judge").classList.remove("show"); state.judgeUntil = 0; }
    updateHud();
  }

  function line(x1: number, y1: number, x2: number, y2: number, color: string, alpha = 1, width = 1) {
    ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.globalAlpha = 1;
  }
  function drawTunnel(now: number) {
    const w = window.innerWidth, h = window.innerHeight;
    const horizon = h * .29;
    const paletteIndex = Math.floor(Math.max(0, state.elapsed) / (BEAT * 8)) % palette.length;
    const accent = palette[paletteIndex];
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#0b1020"); grad.addColorStop(.44, "#11192d"); grad.addColorStop(1, "#090d19");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w/2, horizon, 5, w/2, horizon, Math.max(w,h)*.68);
    glow.addColorStop(0, `${accent}18`); glow.addColorStop(.55, `${accent}08`); glow.addColorStop(1, "transparent");
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    for (const star of state.stars) {
      const twinkle = .18 + (Math.sin(now * 1.4 + star.tw) + 1) * .14;
      ctx.fillStyle = `rgba(183,205,255,${twinkle})`;
      ctx.fillRect(star.x * w, star.y * h * .78, star.r, star.r);
    }
    const beatPhase = state.mode === "running" ? (state.elapsed % BEAT) / BEAT : 0;
    const gridOffset = beatPhase * 36;
    for (let i = 0; i < 14; i++) {
      const d = ((i / 14 + gridOffset / 500) % 1);
      const y = horizon + Math.pow(d, 1.55) * h * .73;
      const alpha = .035 + d * .17;
      line(0, y, w, y, accent, alpha, 1);
    }
    const vanX = w / 2;
    for (let i = -7; i <= 7; i++) {
      const x = vanX + i * w * .115;
      line(vanX, horizon, x, h * 1.08, i % 3 === 0 ? accent : "#91a7db", i % 3 === 0 ? .2 : .08, 1);
    }
    const wallL = vanX - w * .53, wallR = vanX + w * .53;
    line(vanX, horizon, wallL, h * .92, accent, .2, 1.2);
    line(vanX, horizon, wallR, h * .92, accent, .2, 1.2);
    for (let side = 0; side < 2; side++) {
      const x = side ? w * .91 : w * .09;
      const phase = (state.elapsed * .7) % 1;
      for (let i = 0; i < 5; i++) {
        const d = (i / 5 + phase) % 1;
        const y = horizon + Math.pow(d, 1.6) * h * .63;
        const size = 3 + d * 15;
        ctx.save(); ctx.translate(x + (side ? -1 : 1) * d * w * .27, y); ctx.rotate(now * .3 + i);
        ctx.strokeStyle = side ? NOTE_COLORS[1] : NOTE_COLORS[0]; ctx.globalAlpha = .08 + d * .18;
        ctx.strokeRect(-size, -size, size * 2, size * 2); ctx.restore();
      }
    }
    const horizonGlow = ctx.createLinearGradient(0, horizon - 1, 0, horizon + 44);
    horizonGlow.addColorStop(0, `${accent}00`); horizonGlow.addColorStop(.35, `${accent}35`); horizonGlow.addColorStop(1, `${accent}00`);
    ctx.fillStyle = horizonGlow; ctx.fillRect(0, horizon - 1, w, 45);
  }

  function drawBlock(note: DrawingNote, now: number) {
    const p = projectNote(note, now);
    const size = p.size;
    const x = p.x, y = p.y;
    const col = note.color;
    const half = size / 2;
    const depthX = size * .2, depthY = -size * .2;
    const targetAt = note.targetAt ?? NaN;
    const timingError = Math.abs(targetAt - now);
    const onBeat = timingError <= HIT_WINDOW;
    const front = ctx.createLinearGradient(x - half, y - half, x + half, y + half);
    front.addColorStop(0, "#ffffff"); front.addColorStop(.16, col); front.addColorStop(1, col);
    ctx.save();
    ctx.globalAlpha = note.hit || note.missed ? .12 : Math.min(1, .38 + p.depth * .9);
    ctx.shadowColor = onBeat ? "#d9ff6a" : col; ctx.shadowBlur = 10 + p.depth * 24 + (onBeat ? 28 : 0);
    ctx.lineWidth = Math.max(1, size * .035);
    ctx.beginPath(); ctx.moveTo(x - half, y - half); ctx.lineTo(x - half + depthX, y - half + depthY);
    ctx.lineTo(x + half + depthX, y - half + depthY); ctx.lineTo(x + half, y - half); ctx.closePath();
    ctx.fillStyle = "#d7f7ff"; ctx.strokeStyle = col; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + half, y - half); ctx.lineTo(x + half + depthX, y - half + depthY);
    ctx.lineTo(x + half + depthX, y + half + depthY); ctx.lineTo(x + half, y + half); ctx.closePath();
    ctx.fillStyle = "#112239"; ctx.strokeStyle = col; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.rect(x - half, y - half, size, size);
    ctx.fillStyle = front; ctx.strokeStyle = "#eafcff"; ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0; ctx.globalAlpha *= .52; ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(x, y, Math.max(2, size * .09), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (!note.hit && !note.missed && targetAt - now < .55) {
      ctx.save(); ctx.globalAlpha = onBeat ? .92 : .3; ctx.strokeStyle = onBeat ? "#efffb4" : col; ctx.lineWidth = onBeat ? 2.5 : 1;
      ctx.strokeRect(x - half * 1.3, y - half * 1.3, size * 1.3, size * 1.3); ctx.restore();
    }
  }

  function drawStrikeZone() {
    const w = window.innerWidth, h = window.innerHeight;
    const phase = (state.elapsed % BEAT) / BEAT;
    const pulse = Math.pow(1 - phase, 4);
    const marker = projectNote({ spawnAt: state.elapsed - BLOCK_TRAVEL, lane: 0 }, state.elapsed);
    const half = marker.size * .56;
    const spacing = Math.min(w * .15, 152) * 1.06;
    ctx.save();
    ctx.strokeStyle = "#d9ff6a";
    ctx.shadowColor = "#d9ff6a";
    ctx.shadowBlur = 8 + pulse * 22;
    ctx.lineWidth = 1.2 + pulse * 1.8;
    ctx.globalAlpha = .2 + pulse * .48;
    for (let lane = -1; lane <= 1; lane++) {
      const x = w / 2 + lane * spacing;
      ctx.strokeRect(x - half, marker.y - half, half * 2, half * 2);
    }
    ctx.restore();
  }

  function drawSaber() {
    const w = window.innerWidth, h = window.innerHeight;
    const pointer = state.pointer?.active ? state.pointer : null;
    if (!pointer) { state.saberGlow = Math.max(0, state.saberGlow - .016); return; }
    const x = pointer ? pointer.x : w / 2;
    const y = pointer ? pointer.y : h * .8;
    const angle = pointer?.angle ?? -.4;
    const glow = state.saberGlow;
    const length = Math.min(w, h) * .1;
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    ctx.globalAlpha = .9;
    ctx.shadowColor = "#d9ff6a"; ctx.shadowBlur = 16 + glow * 68;
    ctx.strokeStyle = "#efffb4"; ctx.lineWidth = 4 + glow * 8; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -length); ctx.stroke();
    ctx.globalAlpha = .92; ctx.fillStyle = "#d9ff6a";
    ctx.beginPath(); ctx.arc(0, 0, 5 + glow * 11, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    state.saberGlow = Math.max(0, glow - .016);
  }

  function drawTrails(dt: number) {
    for (let i = state.trails.length - 1; i >= 0; i--) {
      const t = state.trails[i]; t.age += dt;
      const life = 1 - t.age / t.life;
      if (life <= 0) { state.trails.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = life * .75; ctx.strokeStyle = t.color; ctx.lineWidth = 3 + life * 7; ctx.shadowColor = t.color; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.moveTo(t.x1, t.y1); ctx.lineTo(t.x2, t.y2); ctx.stroke(); ctx.restore();
    }
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i]; p.age += dt;
      if (p.age >= p.life) { state.particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= .975; p.vy = p.vy * .975 + 22 * dt;
      ctx.globalAlpha = 1 - p.age / p.life; ctx.fillStyle = p.color; ctx.shadowColor = p.color; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    }
  }

  function frame(ts: number) {
    const now = ts / 1000;
    const dt = Math.min(.05, state.lastNow ? now - state.lastNow : .016);
    state.lastNow = now;
    tick(now);
    drawTunnel(now);
    drawStrikeZone();
    if (state.shake > .1) {
      ctx.save();
      const ox = (Math.random() - .5) * state.shake, oy = (Math.random() - .5) * state.shake;
      state.shake *= .84;
      ctx.translate(ox, oy);
    }
    if (state.mode === "running" || state.mode === "paused") {
      for (const note of state.chart) {
        const age = state.elapsed - note.spawnAt;
        if (age >= 0 && age <= BLOCK_TRAVEL + HIT_WINDOW) drawBlock(note, state.elapsed);
      }
    } else {
      const idle = [{ spawnAt: -3.8, color: NOTE_COLORS[0], lane: -1 }, { spawnAt: -4.8, color: NOTE_COLORS[1], lane: 1 }, { spawnAt: -2.8, color: NOTE_COLORS[0], lane: 0 }];
      idle.forEach(n => drawBlock(n, 0));
    }
    drawSaber();
    drawTrails(dt);
    if (state.shake > .1) ctx.restore();
    requestAnimationFrame(frame);
  }

  canvas.addEventListener("pointermove", (event) => {
    if (state.mode !== "running") return;
    if (event.pointerType !== "mouse" && !state.pointer?.down) return;
    const from = state.pointer?.active ? state.pointer : { x: event.clientX, y: event.clientY, angle: -.4 };
    const dx = event.clientX - from.x, dy = event.clientY - from.y;
    state.pointer = { ...from, x: event.clientX, y: event.clientY, angle: Math.hypot(dx, dy) > 2 ? Math.atan2(dx, -dy) : from.angle, id: event.pointerId, active: true, pointerType: event.pointerType };
    if (Math.hypot(dx, dy) > 7) addMouseTrail(from.x, from.y, event.clientX, event.clientY);
    popAlongSegment(from.x, from.y, event.clientX, event.clientY, true);
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (state.mode !== "running") return;
    state.pointer = { x: event.clientX, y: event.clientY, angle: state.pointer?.angle ?? -.4, id: event.pointerId, active: true, down: true, pointerType: event.pointerType };
    canvas.setPointerCapture?.(event.pointerId);
    popAlongSegment(event.clientX, event.clientY, event.clientX, event.clientY, true);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!state.pointer?.down || state.pointer.id !== event.pointerId) return;
    popAlongSegment(state.pointer.x, state.pointer.y, event.clientX, event.clientY, true);
    state.pointer = event.pointerType === "mouse"
      ? { ...state.pointer, x: event.clientX, y: event.clientY, down: false }
      : null;
  });
  canvas.addEventListener("pointercancel", (event) => {
    if (state.pointer?.id === event.pointerId && event.pointerType !== "mouse") state.pointer = null;
  });

  function toggleMute() {
    state.muted = !state.muted;
    if (state.audioSession) state.audioSession.master.gain.setTargetAtTime(state.muted ? 0 : .3, state.audioSession.audio.currentTime, .025);
    $("volume-icon").innerHTML = state.muted
      ? '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 5 6m0-6-5 6"/>'
      : '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>';
    $("mute-btn").setAttribute("aria-label", state.muted ? "Enable audio" : "Mute audio");
    $("toast").textContent = state.muted ? "AUDIO MUTED" : "AUDIO ON";
    $("toast").classList.add("show");
    setTimeout(() => $("toast").classList.remove("show"), 850);
  }

  $("start-btn").addEventListener("click", startRun);
  $("again-btn").addEventListener("click", startRun);
  $("resume-btn").addEventListener("click", resumeRun);
  $("restart-btn").addEventListener("click", startRun);
  $("pause-btn").addEventListener("click", () => { if (state.mode === "running") pauseRun(); else if (state.mode === "paused") resumeRun(); });
  $("mute-btn").addEventListener("click", toggleMute);
  updateBestLabel();
  updateHud();
  requestAnimationFrame(frame);
})();

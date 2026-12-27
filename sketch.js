const THREE = window.THREE;
if (!THREE) {
  document.getElementById('engine-load-error').classList.add('active');
  throw new Error('Unable to load Three.js from the configured CDNs.');
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (character === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field === '') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error('questions.csv contains an unclosed quoted field.');
  if (field.length || row.length) {
    row.push(field.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows;
}

async function loadQuestionBank() {
  const response = await fetch('questions.csv');
  if (!response.ok) throw new Error('Unable to load questions.csv: HTTP ' + response.status);
  const rows = parseCsv((await response.text()).replace(/^\uFEFF/, ''));
  const expectedHeader = ['question', 'difficulty', 'hint', 'option_a', 'option_b', 'option_c', 'option_d', 'answer', 'explanation'];
  if (!rows.length || expectedHeader.some((column, index) => rows[0][index] !== column) || rows[0].length !== expectedHeader.length) {
    throw new Error('questions.csv has an invalid header.');
  }
  const answerIndexes = { A: 0, B: 1, C: 2, D: 3 };
  const questions = rows.slice(1).filter(row => row.some(value => value !== '')).map((row, index) => {
    if (row.length !== expectedHeader.length || !Object.prototype.hasOwnProperty.call(answerIndexes, row[7])) {
      throw new Error('questions.csv has invalid data on row ' + (index + 2) + '.');
    }
    return {
      q: row[0],
      difficulty: row[1],
      hint: row[2],
      opts: row.slice(3, 7),
      ans: answerIndexes[row[7]],
      exp: row[8]
    };
  });
  const difficultyAnswerCounters = { 易: 0, 中: 0, 難: 0 };
  questions.forEach((question) => {
    const targetAnswerIndex = difficultyAnswerCounters[question.difficulty] % 4;
    difficultyAnswerCounters[question.difficulty]++;
    const correctOption = question.opts[question.ans];
    const wrongOptions = question.opts.filter((_, index) => index !== question.ans);
    const reorderedOptions = [];
    let wrongIndex = 0;
    for (let index = 0; index < 4; index++) {
      if (index === targetAnswerIndex) reorderedOptions[index] = correctOption;
      else reorderedOptions[index] = wrongOptions[wrongIndex++];
    }
    question.opts = reorderedOptions.map((option, index) =>
      `${String.fromCharCode(65 + index)}. ${option.replace(/^[A-D]\.\s*/, '')}`
    );
    question.ans = targetAnswerIndex;
  });
  for (const difficulty of ['易', '中', '難']) {
    if (questions.filter(question => question.difficulty === difficulty).length < 10) {
      throw new Error('questions.csv needs at least 10 questions for difficulty ' + difficulty + '.');
    }
  }
  return questions;
}

(async function initializeGame() {
  const QUESTION_BANK = await loadQuestionBank();
// ================= Web Audio API 音效引擎 =================
    class SoundEngine {
      constructor() {
        this.ctx = null;
        this.muted = false;
        this.engineAudio = new Audio('背景音樂/賽車加速.mp3');
        this.engineAudio.loop = true;
        this.engineAudio.preload = 'auto';
        this.engineAudio.volume = 0;
        this.enginePlayRequested = false;
        this.menuMusicAudio = new Audio('背景音樂/開場音樂.mp3');
        this.menuMusicAudio.loop = true;
        this.menuMusicAudio.preload = 'auto';
        this.menuMusicAudio.volume = 0.10;
        this.musicAudio = new Audio('背景音樂/背景音樂.mp3');
        this.musicAudio.loop = true;
        this.musicAudio.preload = 'auto';
        this.musicAudio.volume = 0.10;
        this.fireworkAudio = new Audio('背景音樂/放煙火.mp3');
        this.fireworkAudio.preload = 'auto';
        this.fireworkAudio.volume = 0.68;
        this.fireworkVoices = [];
        this.musicDucked = false;
        this.musicScene = 'menu';
      }
      ensure() {
        if (this.muted) return;
        if (!this.ctx) {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          this.ctx = new AudioCtx();
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
        this.startMusic();
      }
      startMusic() {
        if (this.muted) return;
        const activeAudio = this.musicScene === 'menu' ? this.menuMusicAudio : this.musicAudio;
        const inactiveAudio = this.musicScene === 'menu' ? this.musicAudio : this.menuMusicAudio;
        inactiveAudio.pause();
        activeAudio.volume = this.musicDucked ? 0.016 : 0.10;
        if (activeAudio.paused) {
          activeAudio.play().catch((error) => {
            console.error(`${this.musicScene} music playback failed.`, error);
          });
        }
      }
      setMusicScene(scene) {
        if (this.musicScene === scene) return;
        const previousAudio = this.musicScene === 'menu' ? this.menuMusicAudio : this.musicAudio;
        previousAudio.pause();
        previousAudio.currentTime = 0;
        this.musicScene = scene;
        if (this.ctx && !this.muted) this.startMusic();
      }
      setMusicDucked(ducked) {
        this.musicDucked = ducked;
        if (this.muted) return;
        const activeAudio = this.musicScene === 'menu' ? this.menuMusicAudio : this.musicAudio;
        activeAudio.volume = ducked ? 0.016 : 0.10;
      }
      stopMusic() {
        this.menuMusicAudio.pause();
        this.musicAudio.pause();
      }
      setEngine(speedRatio, active) {
        if (this.muted || !active) {
          this.engineAudio.pause();
          this.enginePlayRequested = false;
          return;
        }
        const speed = Math.min(Math.abs(speedRatio), 1);
        this.engineAudio.playbackRate = 0.75 + speed * 0.8;
        this.engineAudio.volume = 0.08 + speed * 0.24;
        if (this.engineAudio.paused && !this.enginePlayRequested) {
          this.enginePlayRequested = true;
          this.engineAudio.play().catch((error) => {
            if (error.name !== 'AbortError') console.error('Racing acceleration sound playback failed.', error);
          });
        }
      }
      tone(freq, dur = 0.14, type = 'triangle', vol = 0.12) {
        if (this.muted) return;
        this.ensure();
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = type;
        o.frequency.value = freq;
        g.gain.setValueAtTime(vol, this.ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
        o.connect(g);
        g.connect(this.ctx.destination);
        o.start();
        o.stop(this.ctx.currentTime + dur);
      }
      click() { this.tone(540, 0.07, 'sine', 0.1); }
      bump() { this.tone(120, 0.16, 'square', 0.12); }
      tunnelIn() {
        this.tone(330, 0.14, 'sine', 0.12);
        setTimeout(() => this.tone(440, 0.18, 'sine', 0.12), 110);
      }
      correct() {
        this.tone(587.33, 0.12, 'triangle', 0.14);
        setTimeout(() => this.tone(880, 0.24, 'triangle', 0.14), 110);
      }
      wrong() {
        this.tone(240, 0.18, 'sawtooth', 0.12);
        setTimeout(() => this.tone(175, 0.26, 'sawtooth', 0.12), 150);
      }
      firework() {
        if (this.muted) return;
        const voice = this.fireworkAudio.cloneNode();
        voice.volume = this.fireworkAudio.volume;
        this.fireworkVoices.push(voice);
        const releaseVoice = () => {
          const voiceIndex = this.fireworkVoices.indexOf(voice);
          if (voiceIndex >= 0) this.fireworkVoices.splice(voiceIndex, 1);
        };
        voice.addEventListener('ended', releaseVoice, { once: true });
        voice.addEventListener('error', releaseVoice, { once: true });
        voice.play().catch((error) => {
          releaseVoice();
          if (error.name !== 'AbortError') console.error('Firework sound playback failed.', error);
        });
      }
      stopFireworkSounds() {
        this.fireworkVoices.forEach((voice) => {
          voice.pause();
          voice.currentTime = 0;
        });
        this.fireworkVoices = [];
      }
    }
    const sfx = new SoundEngine();

    const CHARACTER_SPEECH_STYLES = {
      馬力歐: { pitch: 1.15, rate: 1.02, voiceIndex: 0 },
      嘿呵: { pitch: 1.55, rate: 1.15, voiceIndex: 1 },
      瓦路易吉: { pitch: 0.88, rate: 0.9, voiceIndex: 2 },
      李白: { pitch: 1.3, rate: 0.9, voiceIndex: 0 },
      蘇軾: { pitch: 1.05, rate: 1, voiceIndex: 1 },
      陶淵明: { pitch: 0.93, rate: 0.84, voiceIndex: 2 },
      劉姥姥: { pitch: 1.52, rate: 1.1, voiceIndex: 1 }
    };
    let hostSpeechRun = 0;
    function speakHost(host, text, onComplete) {
      if (sfx.muted || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        if (onComplete) onComplete();
        return;
      }
      const speech = window.speechSynthesis;
      const run = ++hostSpeechRun;
      speech.cancel();

      const chunks = text.match(/[^，。！？；：]+[，。！？；：]?/g) || [text];
      const characterStyle = CHARACTER_SPEECH_STYLES[host.name];
      const basePitch = characterStyle ? characterStyle.pitch : ({
        猴子: 1.3, 公主: 1.4, 庫巴: 1.16, 烏龜: 1.32, 小精靈: 1.5,
        馬力歐: 1.18, 嘿呵: 1.42, 瓦路易吉: 1.12
      }[host.name] || 1.3);
      const baseRate = characterStyle ? characterStyle.rate
        : host.name === '小精靈' || host.name === '嘿呵' ? 1.1
        : host.name === '猴子' ? 1.08
          : host.name === '公主' || host.name === '馬力歐' ? 1.02
            : 1.04;
      const voices = speech.getVoices();
      const taiwaneseVoices = voices.filter((item) => item.lang.toLowerCase() === 'zh-tw');
      const chineseVoices = taiwaneseVoices.length
        ? taiwaneseVoices
        : voices.filter((item) => item.lang.toLowerCase().startsWith('zh'));
      const voice = characterStyle && chineseVoices.length
        ? chineseVoices[characterStyle.voiceIndex % chineseVoices.length]
        : chineseVoices[0];
      let chunkIndex = 0;
      sfx.setMusicDucked(true);
      const speakNextChunk = () => {
        if (run !== hostSpeechRun) return;
        if (chunkIndex >= chunks.length) {
          sfx.setMusicDucked(false);
          if (onComplete) onComplete();
          return;
        }
        const chunk = chunks[chunkIndex];
        const pitchShift = /[！？]/.test(chunk) ? 0.14 : chunkIndex % 2 === 0 ? 0.04 : -0.04;
        const utterance = new window.SpeechSynthesisUtterance(chunk);
        utterance.lang = 'zh-TW';
        utterance.rate = baseRate + (/[！？]/.test(chunk) ? 0.04 : 0);
        utterance.pitch = Math.max(0.85, Math.min(1.65, basePitch + pitchShift));
        if (voice) utterance.voice = voice;
        utterance.onend = () => {
          if (run !== hostSpeechRun) return;
          chunkIndex++;
          window.setTimeout(speakNextChunk, /[！？。]/.test(chunk) ? 130 : 70);
        };
        utterance.onerror = (event) => {
          if (run === hostSpeechRun) {
            sfx.setMusicDucked(false);
            if (onComplete) onComplete();
          }
          console.warn('Question host speech failed.', event.error);
        };
        speech.speak(utterance);
      };
      speakNextChunk();
    }

    function stopHostSpeech() {
      hostSpeechRun++;
      playerDialogueRun++;
      if (playerDialogue) playerDialogue.classList.remove('active');
      if (window.speechSynthesis) window.speechSynthesis.cancel();
      sfx.setMusicDucked(false);
    }

    // ================= 國文題庫（各難度 15 題，每局隨機抽 10 題） =================


    const HOST_PROFILES = [
      { name: '庫巴', kind: 'dragon', image: '圖檔/庫巴.png', aspect: 1.133, trim: 0xf2b544 },
      { name: '公主', kind: 'royal', image: '圖檔/公主.jpg', aspect: 0.671, trim: 0xf06aa9 },
      { name: '猴子', kind: 'gorilla', image: '圖檔/猴子.jpeg', aspect: 0.865, trim: 0xc76a3d },
      { name: '烏龜', kind: 'turtle', image: '圖檔/烏龜.png', aspect: 0.667, trim: 0x55bb72 },
      { name: '庫巴', kind: 'dragon', image: '圖檔/庫巴.png', aspect: 1.133, trim: 0xf2b544 },
      { name: '公主', kind: 'royal', image: '圖檔/公主.jpg', aspect: 0.671, trim: 0xf06aa9 },
      { name: '猴子', kind: 'gorilla', image: '圖檔/猴子.jpeg', aspect: 0.865, trim: 0xc76a3d },
      { name: '烏龜', kind: 'turtle', image: '圖檔/烏龜.png', aspect: 0.667, trim: 0x55bb72 },
      { name: '庫巴', kind: 'dragon', image: '圖檔/庫巴.png', aspect: 1.133, trim: 0xf2b544 },
      { name: '公主', kind: 'royal', image: '圖檔/公主.jpg', aspect: 0.671, trim: 0xf06aa9 }
    ];

    const CHAR_SPECS = {
      mario: {
        name: '馬力歐', image: '圖檔/馬力歐.png',
        intro: '迎賓大道已經開跑，奇諾比奧也在等著看誰會先失手。聽說隧道盡頭藏著十道舊考題，而城堡那頭……好像有人在等一位答得夠漂亮的旅人。',
        color: 0xef4444, accel: 34, maxSpeed: 24, turn: 2.5, bounce: 0.45
      },
      shyguy: {
        name: '嘿呵', image: '圖檔/嘿呵.jpeg',
        intro: '嘿嘿，我才不怕繞路！先閃過那些愛巡邏的小傢伙，等我鑽進黑漆漆的隧道聽聽裡面藏了什麼怪聲，說不定過了紅線還有一場沒寫在請柬上的派對。',
        color: 0xf97316, accel: 42, maxSpeed: 23, turn: 3.1, bounce: 0.42
      },
      waluigi: {
        name: '瓦路易吉', image: '圖檔/瓦路易吉.jpeg',
        intro: '護欄算什麼？這場賽道只是暖身。我要先拿走隧道裡的十個答案，再看看那座大門後頭到底守著什麼關卡——敢攔我的，最好都準備好題目。',
        color: 0x7c3aed, accel: 36, maxSpeed: 28, turn: 2.6, bounce: 0.22
      }
    };
    const DIFF_SPECS = {
      easy:   { name: '簡單', speedMult: 0.9 },
      normal: { name: '中等', speedMult: 1.0 },
      hard:   { name: '困難', speedMult: 1.14 }
    };

    // ================= Three.js 場景初始化 =================
    const canvas = document.getElementById('game-canvas');
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    } catch (error) {
      const errorPanel = document.getElementById('engine-load-error');
      errorPanel.querySelector('h1').textContent = '無法啟動遊戲畫面';
      errorPanel.querySelector('p').textContent =
        '瀏覽器無法建立 WebGL 畫布，請使用支援 WebGL 的瀏覽器並確認硬體加速已開啟。';
      errorPanel.classList.add('active');
      console.error('WebGL renderer initialization failed.', error);
      throw error;
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.Fog(0x87ceeb, 85, 360);

    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 600);

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x8f8068, 0.78);
    scene.add(hemiLight);
    const dirLight = new THREE.DirectionalLight(0xfffbeb, 1.25);
    dirLight.position.set(45, 70, 35);
    dirLight.castShadow = true;
    scene.add(dirLight);

    // 賽道常數（隧道內 10 位關主單一直線且間隔 15 步，1 步 = 2 單位）
    const TRACK_HALF_W = 9.5;
    const START_Z = 0;
    const TUNNEL_GATE_Z = -88;
    const TUNNEL_START_Z = -96;
    const STEP_UNITS = 2;
    const HOST_SPACING = 15 * STEP_UNITS;
    const TUNNEL_END_Z = TUNNEL_START_Z - HOST_SPACING * 10 - 12;
    const RAINBOW_START_Z = TUNNEL_END_Z - 6;
    const RAINBOW_RUNOUT = 76;
    const FINISH_RED_LINE_Z = RAINBOW_START_Z - RAINBOW_RUNOUT;
    const ROAD_START_Z = 25;
    const ROAD_END_Z = FINISH_RED_LINE_Z - 25;
    const ROAD_LENGTH = ROAD_START_Z - ROAD_END_Z;
    const ROAD_CENTER_Z = (ROAD_START_Z + ROAD_END_Z) / 2;

    // 地面與跑道
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(500, ROAD_LENGTH + 320),
      new THREE.MeshStandardMaterial({ color: 0x5b8c4a, roughness: 0.9 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.05, ROAD_CENTER_Z + 40);
    scene.add(ground);

    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(TRACK_HALF_W * 2, ROAD_LENGTH),
      new THREE.MeshStandardMaterial({ color: 0x27364b, roughness: 0.82, metalness: 0.08 })
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.02, ROAD_CENTER_Z);
    scene.add(road);

    const shoulderMat = new THREE.MeshBasicMaterial({ color: 0x35445a });
    [-1, 1].forEach((side) => {
      const shoulder = new THREE.Mesh(new THREE.PlaneGeometry(1.15, ROAD_LENGTH), shoulderMat);
      shoulder.rotation.x = -Math.PI / 2;
      shoulder.position.set(side * 8.15, 0.04, ROAD_CENTER_Z);
      scene.add(shoulder);
    });

    function addRoadStripe(x, z, width, length, color, y = 0.065) {
      const stripe = new THREE.Mesh(
        new THREE.PlaneGeometry(width, length),
        new THREE.MeshBasicMaterial({ color, toneMapped: false })
      );
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(x, y, z);
      scene.add(stripe);
    }

    const edgeLineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    [-8.85, 8.85].forEach((x) => {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.22, ROAD_LENGTH), edgeLineMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(x, 0.055, ROAD_CENTER_Z);
      scene.add(line);
    });
    for (let z = 6; z >= FINISH_RED_LINE_Z; z -= 10) {
      const dash = new THREE.Mesh(
        new THREE.PlaneGeometry(0.2, 4.6),
        new THREE.MeshBasicMaterial({ color: 0xfde68a })
      );
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(0, 0.06, z);
      scene.add(dash);
    }
    for (let z = 6; z >= FINISH_RED_LINE_Z; z -= 12) {
      [-3.15, 3.15].forEach((x) => addRoadStripe(x, z, 0.14, 3.6, 0xe2e8f0));
    }

    const curbMaterials = [
      new THREE.MeshBasicMaterial({ color: 0xef4444, toneMapped: false }),
      new THREE.MeshBasicMaterial({ color: 0xf8fafc, toneMapped: false })
    ];
    for (let z = 6, index = 0; z >= FINISH_RED_LINE_Z; z -= 6, index++) {
      [-1, 1].forEach((side) => {
        const curb = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 3.0), curbMaterials[index % 2]);
        curb.rotation.x = -Math.PI / 2;
        curb.position.set(side * 8.15, 0.075, z);
        scene.add(curb);
      });
    }

    const edgeLightMaterials = [
      new THREE.MeshBasicMaterial({ color: 0x67e8f9, toneMapped: false }),
      new THREE.MeshBasicMaterial({ color: 0xfef3c7, toneMapped: false })
    ];
    for (let z = 2, index = 0; z >= FINISH_RED_LINE_Z; z -= 16, index++) {
      [-1, 1].forEach((side) => {
        const marker = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.9), edgeLightMaterials[index % 2]);
        marker.position.set(side * 8.88, 0.12, z);
        scene.add(marker);
      });
    }

    for (let i = 0; i < 14; i++) {
      addRoadStripe(
        -TRACK_HALF_W + (i + 0.5) * (TRACK_HALF_W * 2 / 14),
        -5,
        TRACK_HALF_W * 2 / 14,
        1.15,
        i % 2 === 0 ? 0xf8fafc : 0x172033,
        0.07
      );
    }

    // 彩虹地板（最後一段隧道出口後）
    const rainbowColors = [0xff4d4d, 0xffa94d, 0xffe066, 0x69db7c, 0x4dabf7, 0x9775fa];
    rainbowColors.forEach((col, i) => {
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(TRACK_HALF_W * 2, (RAINBOW_START_Z - FINISH_RED_LINE_Z) / rainbowColors.length),
        new THREE.MeshBasicMaterial({ color: col })
      );
      strip.rotation.x = -Math.PI / 2;
      const len = (RAINBOW_START_Z - FINISH_RED_LINE_Z) / rainbowColors.length;
      strip.position.set(0, 0.05, RAINBOW_START_Z - (i + 0.5) * len);
      scene.add(strip);
    });

    // 終點紅線（必須碰到或越過才算過關）
    const redLine = new THREE.Mesh(
      new THREE.PlaneGeometry(TRACK_HALF_W * 2, 2.2),
      new THREE.MeshBasicMaterial({ color: 0xff002b })
    );
    redLine.rotation.x = -Math.PI / 2;
    redLine.position.set(0, 0.12, FINISH_RED_LINE_Z);
    scene.add(redLine);

    // 兩側紅白護欄與反光路標
    for (let z = 10; z >= FINISH_RED_LINE_Z - 10; z -= 6) {
      const isRed = Math.abs(Math.floor(z / 6)) % 2 === 0;
      const mat = new THREE.MeshStandardMaterial({ color: isRed ? 0xef4444 : 0xf8fafc });
      [-TRACK_HALF_W - 0.5, TRACK_HALF_W + 0.5].forEach((x) => {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(1, 1.3, 5.6), mat);
        rail.position.set(x, 0.65, z);
        scene.add(rail);

        const reflector = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.28, 0.42),
          new THREE.MeshBasicMaterial({ color: isRed ? 0xffc857 : 0x7dd3fc })
        );
        reflector.position.set(x - Math.sign(x) * 0.52, 0.92, z);
        scene.add(reflector);
      });
    }

    // 賽道兩側的田園與市集
    const windmillRotors = [];
    const paddySoilMaterial = new THREE.MeshStandardMaterial({ color: 0x765235, roughness: 0.95 });
    const paddyWaterMaterial = new THREE.MeshStandardMaterial({
      color: 0x87b8d3, roughness: 0.28, metalness: 0.12
    });
    const riceRowMaterial = new THREE.MeshStandardMaterial({ color: 0xc3a257, roughness: 0.88 });
    const riceHeadMaterial = new THREE.MeshStandardMaterial({ color: 0xe8c65b, roughness: 0.82 });
    const riceHeadGeometry = new THREE.ConeGeometry(0.13, 0.62, 5);

    function addRicePaddy(x, z) {
      const field = new THREE.Group();
      field.position.set(x, 0, z);

      const soil = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.28, 21.2), paddySoilMaterial);
      soil.position.y = 0.12;
      field.add(soil);

      const water = new THREE.Mesh(new THREE.PlaneGeometry(12.7, 20.7), paddyWaterMaterial);
      water.rotation.x = -Math.PI / 2;
      water.position.y = 0.27;
      field.add(water);

      const rowGeometry = new THREE.BoxGeometry(0.32, 0.18, 19.2);
      for (let row = 0; row < 6; row++) {
        const riceRow = new THREE.Mesh(rowGeometry, riceRowMaterial);
        riceRow.position.set(-5 + row * 2, 0.39, 0);
        field.add(riceRow);
      }

      const riceHeads = new THREE.InstancedMesh(riceHeadGeometry, riceHeadMaterial, 30);
      const riceTransform = new THREE.Object3D();
      let riceIndex = 0;
      for (let row = 0; row < 6; row++) {
        for (let clump = 0; clump < 5; clump++) {
          riceTransform.position.set(-5 + row * 2, 0.78, -7.5 + clump * 3.75);
          riceTransform.rotation.z = (row + clump) % 2 ? 0.12 : -0.12;
          riceTransform.scale.set(1, 0.8 + (clump % 3) * 0.12, 1);
          riceTransform.updateMatrix();
          riceHeads.setMatrixAt(riceIndex++, riceTransform.matrix);
        }
      }
      riceHeads.instanceMatrix.needsUpdate = true;
      field.add(riceHeads);
      scene.add(field);
    }

    function addWindmill(x, z) {
      const windmill = new THREE.Group();
      windmill.position.set(x, 0, z);

      const tower = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 1.0, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xf2e2bc, roughness: 0.86 })
      );
      tower.position.y = 4;
      windmill.add(tower);

      const cap = new THREE.Mesh(
        new THREE.ConeGeometry(1.15, 1.5, 8),
        new THREE.MeshStandardMaterial({ color: 0xb84d3e, roughness: 0.78 })
      );
      cap.position.y = 8.5;
      windmill.add(cap);

      const rotor = new THREE.Group();
      rotor.position.set(0, 7.65, 0.72);
      const bladeMaterial = new THREE.MeshStandardMaterial({
        color: 0xf8f1dc, roughness: 0.68, metalness: 0.05
      });
      const bladeGeometry = new THREE.BoxGeometry(0.56, 3.6, 0.3);
      for (let blade = 0; blade < 4; blade++) {
        const angle = blade * Math.PI / 2;
        const vane = new THREE.Mesh(bladeGeometry, bladeMaterial);
        vane.position.set(-Math.sin(angle) * 1.8, Math.cos(angle) * 1.8, 0);
        vane.rotation.z = angle;
        rotor.add(vane);
      }
      const hub = new THREE.Mesh(
        new THREE.SphereGeometry(0.48, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xc88d3b, metalness: 0.18, roughness: 0.55 })
      );
      rotor.add(hub);
      windmill.add(rotor);
      scene.add(windmill);
      windmillRotors.push(rotor);
    }

    const poemLines = [
      ['採菊東籬下，', '悠然見南山。'],
      ['晨興理荒穢，', '帶月荷鋤歸。']
    ];
    const poemSignMaterials = poemLines.map((lines) => {
      const signCanvas = document.createElement('canvas');
      signCanvas.width = 768;
      signCanvas.height = 256;
      const context = signCanvas.getContext('2d');
      context.fillStyle = '#fff3cf';
      context.fillRect(0, 0, signCanvas.width, signCanvas.height);
      context.strokeStyle = '#8b5e34';
      context.lineWidth = 14;
      context.strokeRect(8, 8, signCanvas.width - 16, signCanvas.height - 16);
      context.fillStyle = '#513b25';
      context.font = 'bold 72px "Microsoft JhengHei", sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(lines[0], signCanvas.width / 2, 82);
      context.fillText(lines[1], signCanvas.width / 2, 174);
      const texture = new THREE.CanvasTexture(signCanvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
    });

    function addScarecrow(x, z, poemIndex) {
      const scarecrow = new THREE.Group();
      scarecrow.position.set(x, 0, z);
      const woodMaterial = new THREE.MeshStandardMaterial({ color: 0x76502f, roughness: 0.9 });
      const strawMaterial = new THREE.MeshStandardMaterial({ color: 0xe5bd58, roughness: 0.9 });

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 4.9, 7), woodMaterial);
      post.position.y = 2.45;
      scarecrow.add(post);
      const shirt = new THREE.Mesh(
        new THREE.BoxGeometry(1.05, 1.25, 0.58),
        new THREE.MeshStandardMaterial({ color: 0x9f4d37, roughness: 0.85 })
      );
      shirt.position.y = 1.7;
      scarecrow.add(shirt);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.58, 12, 10), strawMaterial);
      head.position.y = 2.8;
      scarecrow.add(head);
      [-1, 1].forEach((side) => {
        const eye = new THREE.Mesh(
          new THREE.SphereGeometry(0.07, 8, 6),
          new THREE.MeshBasicMaterial({ color: 0x29251c })
        );
        eye.position.set(side * 0.2, 2.87, 0.5);
        scarecrow.add(eye);
      });
      const hatBrim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.85, 0.85, 0.14, 12),
        strawMaterial
      );
      hatBrim.position.y = 3.35;
      scarecrow.add(hatBrim);
      const hatTop = new THREE.Mesh(
        new THREE.ConeGeometry(0.55, 0.7, 8),
        new THREE.MeshStandardMaterial({ color: 0x9b6a35, roughness: 0.88 })
      );
      hatTop.position.y = 3.75;
      scarecrow.add(hatTop);

      const arms = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 0.16), woodMaterial);
      arms.position.set(0, 3.92, 0.12);
      scarecrow.add(arms);
      const signFrame = new THREE.Mesh(
        new THREE.BoxGeometry(4.1, 1.48, 0.16),
        woodMaterial
      );
      signFrame.position.set(0, 4.7, 0.38);
      scarecrow.add(signFrame);
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(3.85, 1.22),
        poemSignMaterials[poemIndex]
      );
      sign.position.set(0, 4.7, 0.48);
      scarecrow.add(sign);
      scene.add(scarecrow);
    }

    const crowdPeople = [];
    const personSkinMaterial = new THREE.MeshStandardMaterial({ color: 0xf2c3a0, roughness: 0.82 });
    const personEyeMaterial = new THREE.MeshBasicMaterial({ color: 0x29251c });
    const personShirts = [0x2563eb, 0xef4444, 0x16a34a, 0x9333ea, 0xf97316, 0x0891b2]
      .map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
    const farmerShirts = [0x6b7f3a, 0x8b5e34].map((color) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.88 })
    );
    const personPantsMaterials = [0x334155, 0x475569, 0x7c3aed].map((color) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.88 })
    );
    const personHatMaterials = [0xef4444, 0x2563eb, 0x15803d, 0xf97316].map((color) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.78 })
    );
    const strawHatMaterial = new THREE.MeshStandardMaterial({ color: 0xe4bd62, roughness: 0.92 });
    const vendorApronMaterial = new THREE.MeshStandardMaterial({ color: 0xf4e8c1, roughness: 0.9 });
    const basketMaterial = new THREE.MeshStandardMaterial({ color: 0xb7773f, roughness: 0.9 });
    const hoeMaterial = new THREE.MeshStandardMaterial({ color: 0x76502f, roughness: 0.9 });
    const personGeometries = {
      torso: new THREE.BoxGeometry(0.78, 0.98, 0.52),
      head: new THREE.SphereGeometry(0.38, 12, 10),
      eye: new THREE.SphereGeometry(0.055, 8, 6),
      leg: new THREE.BoxGeometry(0.25, 0.74, 0.32),
      shoe: new THREE.BoxGeometry(0.34, 0.18, 0.44),
      arm: new THREE.BoxGeometry(0.22, 0.72, 0.24),
      hand: new THREE.SphereGeometry(0.14, 8, 6),
      cap: new THREE.SphereGeometry(0.4, 12, 8),
      capBrim: new THREE.BoxGeometry(0.58, 0.09, 0.42),
      strawBrim: new THREE.CylinderGeometry(0.62, 0.62, 0.12, 12),
      strawCrown: new THREE.ConeGeometry(0.4, 0.48, 8),
      hoeHandle: new THREE.CylinderGeometry(0.045, 0.055, 1.45, 6),
      hoeBlade: new THREE.BoxGeometry(0.62, 0.14, 0.18),
      apron: new THREE.BoxGeometry(0.58, 0.68, 0.07),
      shoppingBag: new THREE.BoxGeometry(0.44, 0.42, 0.3),
      bagHandle: new THREE.TorusGeometry(0.17, 0.035, 6, 10, Math.PI)
    };

    function addPerson(x, z, role, appearance = 0) {
      const person = new THREE.Group();
      person.position.set(x, 0, z);
      person.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2;
      const shirtMaterial = role === 'farmer'
        ? farmerShirts[appearance % farmerShirts.length]
        : personShirts[appearance % personShirts.length];
      const pantsMaterial = personPantsMaterials[appearance % personPantsMaterials.length];

      const torso = new THREE.Mesh(personGeometries.torso, shirtMaterial);
      torso.position.y = 1.3;
      if (role === 'farmer') torso.rotation.x = -0.12;
      person.add(torso);
      [-1, 1].forEach((side) => {
        const leg = new THREE.Mesh(personGeometries.leg, pantsMaterial);
        leg.position.set(side * 0.21, 0.43, 0);
        person.add(leg);
        const shoe = new THREE.Mesh(personGeometries.shoe, hoeMaterial);
        shoe.position.set(side * 0.21, 0.1, 0.08);
        person.add(shoe);
      });

      const head = new THREE.Mesh(personGeometries.head, personSkinMaterial);
      head.position.set(0, 2.12, 0.02);
      person.add(head);
      [-1, 1].forEach((side) => {
        const eye = new THREE.Mesh(personGeometries.eye, personEyeMaterial);
        eye.position.set(side * 0.13, 2.17, 0.36);
        person.add(eye);
      });

      const hatMaterial = role === 'farmer' ? strawHatMaterial : personHatMaterials[appearance % personHatMaterials.length];
      if (role === 'farmer') {
        const brim = new THREE.Mesh(personGeometries.strawBrim, strawHatMaterial);
        brim.position.y = 2.48;
        person.add(brim);
        const crown = new THREE.Mesh(personGeometries.strawCrown, strawHatMaterial);
        crown.position.y = 2.76;
        person.add(crown);
      } else {
        const cap = new THREE.Mesh(personGeometries.cap, hatMaterial);
        cap.scale.set(1, 0.42, 0.9);
        cap.position.y = 2.46;
        person.add(cap);
        const brim = new THREE.Mesh(personGeometries.capBrim, hatMaterial);
        brim.position.set(0, 2.43, 0.2);
        person.add(brim);
      }

      const makeArm = (side, waving) => {
        const arm = new THREE.Group();
        arm.position.set(side * 0.47, 1.68, 0);
        const sleeve = new THREE.Mesh(personGeometries.arm, shirtMaterial);
        sleeve.position.y = waving ? 0.35 : -0.34;
        arm.add(sleeve);
        const hand = new THREE.Mesh(personGeometries.hand, personSkinMaterial);
        hand.position.set(0, waving ? 0.76 : -0.72, 0.02);
        arm.add(hand);
        if (waving) arm.rotation.z = -0.72;
        person.add(arm);
        return arm;
      };
      makeArm(-1, false);
      const rightArm = makeArm(1, role === 'supporter');

      if (role === 'farmer') {
        const hoeHandle = new THREE.Mesh(personGeometries.hoeHandle, hoeMaterial);
        hoeHandle.position.set(0.62, 0.86, 0.28);
        hoeHandle.rotation.z = -0.38;
        person.add(hoeHandle);
        const hoeBlade = new THREE.Mesh(personGeometries.hoeBlade, hoeMaterial);
        hoeBlade.position.set(0.9, 0.18, 0.28);
        person.add(hoeBlade);
      } else if (role === 'vendor') {
        const apron = new THREE.Mesh(personGeometries.apron, vendorApronMaterial);
        apron.position.set(0, 1.1, 0.3);
        person.add(apron);
      } else if (role === 'shopper') {
        const bag = new THREE.Mesh(personGeometries.shoppingBag, basketMaterial);
        bag.position.set(0.62, 0.88, 0.25);
        person.add(bag);
        const handle = new THREE.Mesh(personGeometries.bagHandle, hoeMaterial);
        handle.position.set(0.62, 1.12, 0.25);
        person.add(handle);
      }

      scene.add(person);
      if (role === 'supporter') {
        crowdPeople.push({ arm: rightArm, phase: appearance * 1.37 });
      }
      return person;
    }

    const stallLanternMaterial = new THREE.MeshStandardMaterial({
      color: 0xef4444, emissive: 0xb91c1c, emissiveIntensity: 0.75, roughness: 0.52
    });
    function addMarketStall(x, z, canopyColor) {
      const stall = new THREE.Group();
      stall.position.set(x, 0, z);
      const wood = new THREE.MeshStandardMaterial({ color: 0x805331, roughness: 0.9 });
      const canopy = new THREE.MeshStandardMaterial({
        color: canopyColor, roughness: 0.78, side: THREE.DoubleSide
      });

      const counter = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.15, 1.25), wood);
      counter.position.set(0, 0.68, 0);
      stall.add(counter);
      const tentRoof = new THREE.Mesh(new THREE.ConeGeometry(3.15, 1.25, 4), canopy);
      tentRoof.rotation.y = Math.PI / 4;
      tentRoof.position.y = 3.35;
      stall.add(tentRoof);

      [-1.75, 1.75].forEach((postX) => {
        [-1.15, 1.15].forEach((postZ) => {
          const post = new THREE.Mesh(
            new THREE.CylinderGeometry(0.07, 0.09, 2.8, 6),
            wood
          );
          post.position.set(postX, 1.85, postZ);
          stall.add(post);
        });
      });

      const lanternCord = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.025, 0.42, 6),
        wood
      );
      lanternCord.position.set(0, 2.72, 1.18);
      stall.add(lanternCord);
      const lantern = new THREE.Mesh(
        new THREE.BoxGeometry(0.48, 0.62, 0.42),
        stallLanternMaterial
      );
      lantern.position.set(0, 2.25, 1.18);
      stall.add(lantern);
      const lanternLight = new THREE.PointLight(0xffa94d, 0.65, 7);
      lanternLight.position.copy(lantern.position);
      stall.add(lanternLight);

      const produceColors = [0xef4444, 0xf59e0b, 0x65a30d, 0x8b5cf6];
      produceColors.forEach((color, index) => {
        const produce = new THREE.Mesh(
          new THREE.SphereGeometry(0.27, 10, 8),
          new THREE.MeshStandardMaterial({ color, roughness: 0.72 })
        );
        produce.position.set(-1.2 + index * 0.8, 1.43, 0.42);
        stall.add(produce);
      });
      addPerson(x, z - 1.3, 'vendor', Math.round(Math.abs(x)));
      scene.add(stall);
    }

    function addMarketCluster(side, z) {
      const innerX = side * 17.2;
      addMarketStall(innerX, z, 0xc84b42);
      addMarketStall(side * 21.9, z - 5.2, 0x3d8c73);
      addPerson(side * 13.8, z + 1.5, 'shopper', side + 2);
      addPerson(side * 25.5, z - 3.6, 'shopper', side + 4);
    }

    function addWelcomeArch() {
      const archZ = -21;
      const poleMaterial = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 });
      [-12.2, 12.2].forEach((x) => {
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.18, 0.26, 8, 8),
          poleMaterial
        );
        pole.position.set(x, 4, archZ);
        scene.add(pole);

        const finial = new THREE.Mesh(
          new THREE.SphereGeometry(0.42, 12, 10),
          new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.3, roughness: 0.45 })
        );
        finial.position.set(x, 8.2, archZ);
        scene.add(finial);
      });

      const balloonColors = [0xef4444, 0xf97316, 0xfacc15, 0x22c55e, 0x3b82f6, 0x8b5cf6];
      const balloonGeometry = new THREE.SphereGeometry(0.68, 14, 10);
      const balloonMaterials = balloonColors.map((color) => new THREE.MeshStandardMaterial({
        color, emissive: color, emissiveIntensity: 0.12, roughness: 0.44
      }));
      const archPoints = [];
      const balloonCount = 19;
      for (let i = 0; i < balloonCount; i++) {
        const angle = 0.08 + (Math.PI - 0.16) * i / (balloonCount - 1);
        const x = Math.cos(angle) * 11.5;
        const y = 0.95 + Math.sin(angle) * 8.7;
        archPoints.push(new THREE.Vector3(x, y, archZ));

        const balloon = new THREE.Group();
        balloon.position.set(x, y, archZ);
        const body = new THREE.Mesh(balloonGeometry, balloonMaterials[i % balloonMaterials.length]);
        body.scale.set(0.9, 1.12, 0.9);
        balloon.add(body);
        const knot = new THREE.Mesh(
          new THREE.ConeGeometry(0.15, 0.24, 6),
          balloonMaterials[i % balloonMaterials.length]
        );
        knot.position.y = -0.72;
        knot.rotation.z = Math.PI;
        balloon.add(knot);
        scene.add(balloon);
      }

      const balloonString = new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(archPoints),
          48,
          0.055,
          6,
          false
        ),
        new THREE.MeshStandardMaterial({ color: 0xfff1c2, roughness: 0.75 })
      );
      balloonString.position.z = -0.35;
      scene.add(balloonString);

      const flagColors = [0xef4444, 0xf59e0b, 0x22c55e, 0x3b82f6, 0x8b5cf6];
      const flagShape = new THREE.Shape();
      flagShape.moveTo(0, 0);
      flagShape.lineTo(1.25, 0);
      flagShape.lineTo(0.625, -1.1);
      flagShape.closePath();
      const flagGeometry = new THREE.ShapeGeometry(flagShape);
      const buntingLine = new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([
            new THREE.Vector3(-11.5, 7.45, -13.5),
            new THREE.Vector3(0, 6.9, -13.5),
            new THREE.Vector3(11.5, 7.45, -13.5)
          ]),
          32,
          0.055,
          6,
          false
        ),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.75 })
      );
      scene.add(buntingLine);
      for (let i = 0; i < 16; i++) {
        const x = -10.3 + i * 1.37;
        const flag = new THREE.Mesh(
          flagGeometry,
          new THREE.MeshStandardMaterial({
            color: flagColors[i % flagColors.length],
            side: THREE.DoubleSide,
            roughness: 0.72
          })
        );
        flag.position.set(x, 7.35 - (1 - Math.abs(x) / 11.5) * 0.52, -13.5);
        scene.add(flag);
      }
    }

    const driftingClouds = [];
    function addDistantLandscape() {
      const hillGeometry = new THREE.SphereGeometry(1, 18, 12);
      const hillColors = [0x789779, 0x829d7d, 0x718b83, 0x8aa184];
      const hillDepth = ROAD_END_Z - 42;
      const overlapsBallroom = (x, z, width, depth) =>
        x + width > -BALLROOM_HALF_WIDTH &&
        x - width < BALLROOM_HALF_WIDTH &&
        z + depth > BALLROOM_BACK_Z &&
        z - depth < BALLROOM_FRONT_Z;
      [
        [-155, 4, 42, 9, 20, 0],
        [-105, 5, 38, 11, 22, -5],
        [-54, 3.5, 36, 8, 19, 3],
        [-4, 4.5, 40, 10, 21, -2],
        [50, 3.8, 42, 9, 20, 4],
        [105, 5, 40, 11, 23, -4],
        [158, 3.6, 38, 8, 19, 2]
      ].forEach(([x, y, width, height, depth, offsetZ], index) => {
        const z = hillDepth + offsetZ;
        if (overlapsBallroom(x, z, width, depth)) return;
        const hill = new THREE.Mesh(
          hillGeometry,
          new THREE.MeshStandardMaterial({ color: hillColors[index % hillColors.length], roughness: 1 })
        );
        hill.position.set(x, y - 1, z);
        hill.scale.set(width, height, depth);
        scene.add(hill);
      });

      const silhouette = new THREE.Group();
      const stone = new THREE.MeshStandardMaterial({ color: 0x60778d, roughness: 1 });
      const roof = new THREE.MeshStandardMaterial({ color: 0x4b627b, roughness: 1 });
      const addPart = (geometry, material, x, y, z) => {
        const part = new THREE.Mesh(geometry, material);
        part.position.set(x, y, z);
        silhouette.add(part);
      };
      addPart(new THREE.BoxGeometry(22, 10, 3), stone, 0, 5, 0);
      addPart(new THREE.BoxGeometry(8, 17, 3), stone, 0, 12, 0);
      [-7, 7].forEach((x) => {
        addPart(new THREE.CylinderGeometry(2.5, 2.8, 17, 8), stone, x, 8.5, 0);
        addPart(new THREE.ConeGeometry(3.25, 7, 8), roof, x, 20.5, 0);
      });
      addPart(new THREE.ConeGeometry(4.2, 7.5, 4), roof, 0, 24, 0);
      for (let i = -4; i <= 4; i += 2) {
        addPart(new THREE.BoxGeometry(1.6, 1.4, 3.2), stone, i * 2.2, 10.7, 0);
      }
      silhouette.position.set(39, 0, ROAD_END_Z - 48);
      scene.add(silhouette);

      const cloudGeometry = new THREE.SphereGeometry(1, 12, 8);
      const cloudMaterial = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 1 });
      const addCloud = (x, y, z, size, phase) => {
        const cloud = new THREE.Group();
        [
          [-2.2, 0, 0, 1.7, 0.9, 1],
          [-0.7, 0.45, 0, 2.0, 1.2, 1],
          [1.3, 0.25, 0, 2.2, 1.1, 1],
          [2.8, -0.05, 0, 1.5, 0.8, 1]
        ].forEach(([px, py, pz, sx, sy, sz]) => {
          const puff = new THREE.Mesh(cloudGeometry, cloudMaterial);
          puff.position.set(px, py, pz);
          puff.scale.set(sx, sy, sz);
          cloud.add(puff);
        });
        cloud.position.set(x, y, z);
        cloud.scale.setScalar(size);
        scene.add(cloud);
        driftingClouds.push({ group: cloud, baseX: x, phase, drift: 3 + size * 2 });
      };
      [
        [-60, 42, -55, 1.1], [55, 48, -108, 1.25],
        [-84, 53, -168, 1.35], [78, 40, -224, 1.05],
        [-56, 47, -284, 1.2], [92, 55, -338, 1.35],
        [-110, 43, -394, 1.05], [118, 51, -442, 1.25]
      ].forEach(([x, y, z, size], index) => addCloud(x, y, z, size, index * 0.9));
    }

    const flowerSwayMaterials = [];
    function scatterFlowers(supporterRows, paddyLocations) {
      const protectedZones = [
        ...paddyLocations.map(([x, z]) => ({ x, z, radiusX: 11, radiusZ: 14 })),
        { x: 30, z: -48, radiusX: 10, radiusZ: 12 },
        { x: -30, z: FINISH_RED_LINE_Z + 43, radiusX: 10, radiusZ: 12 },
        { x: -20, z: -50, radiusX: 16, radiusZ: 13 },
        { x: 20, z: RAINBOW_START_Z - 30, radiusX: 16, radiusZ: 13 },
        { x: -13.8, z: -78, radiusX: 6, radiusZ: 7 },
        { x: 13.8, z: -24, radiusX: 6, radiusZ: 7 },
        { x: -13.8, z: FINISH_RED_LINE_Z + 12, radiusX: 6, radiusZ: 7 },
        { x: 13.8, z: RAINBOW_START_Z - 8, radiusX: 6, radiusZ: 7 },
        { x: 0, z: FINISH_RED_LINE_Z - 25, radiusX: 28, radiusZ: 20 }
      ];

      const isOpenGrass = (x, z) => {
        if (Math.abs(x) < TRACK_HALF_W + 4) return false;
        if (protectedZones.some((zone) =>
          Math.abs(x - zone.x) < zone.radiusX && Math.abs(z - zone.z) < zone.radiusZ
        )) return false;
        if (supporterRows.some((rowZ) =>
          Math.abs(z - rowZ) < 3 && Math.abs(x) > 12 && Math.abs(x) < 21
        )) return false;
        return !(Math.abs(z + 17) < 12 && Math.abs(x) < 18);
      };

      const sampleSpots = (count, minZ, maxZ) => {
        const spots = [];
        for (let i = 0; i < count; i++) {
          for (let attempt = 0; attempt < 80; attempt++) {
            const side = Math.random() < 0.5 ? -1 : 1;
            const x = side * (14 + Math.random() * 110);
            const z = minZ + Math.random() * (maxZ - minZ);
            if (isOpenGrass(x, z)) {
              spots.push({ x, z });
              break;
            }
          }
        }
        return spots;
      };

      const transform = new THREE.Object3D();
      const flowerColors = [0xfacc15, 0xf472b6, 0xa78bfa, 0x38bdf8].map((color) =>
        new THREE.Color(color)
      );
      // Animate instanced flowers in the vertex shader instead of updating thousands of matrices per frame.
      const createFlowerSwayMaterial = (options, bendAtBase = false) => {
        const material = new THREE.MeshStandardMaterial(options);
        material.userData.windUniforms = [];
        material.onBeforeCompile = (shader) => {
          shader.uniforms.uFlowerWindTime = { value: 0 };
          material.userData.windUniforms.push(shader.uniforms.uFlowerWindTime);
          shader.vertexShader = shader.vertexShader.replace(
            '#include <common>',
            '#include <common>\nuniform float uFlowerWindTime;'
          );
          const bend = bendAtBase ? 'clamp(position.y + 0.5, 0.0, 1.0)' : '1.0';
          const swayCode = `float flowerWindPhase = uFlowerWindTime * 1.7 + instanceMatrix[3][0] * 0.07 + instanceMatrix[3][2] * 0.05;
            float flowerSway = sin(flowerWindPhase) * 0.16;
            float flowerBend = ${bend};
            float flowerScaleX = max(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), 0.0001);
            transformed.x += flowerSway * flowerBend * instanceMatrix[0][0] / flowerScaleX;`;
          shader.vertexShader = shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>\n${swayCode}`
          );
        };
        material.customProgramCacheKey = () => bendAtBase ? 'flower-stem-sway' : 'flower-sway';
        flowerSwayMaterials.push(material);
        return material;
      };
      const flowerSections = [
        { minZ: TUNNEL_GATE_Z, maxZ: ROAD_START_Z - 4 },
        { minZ: TUNNEL_END_Z, maxZ: TUNNEL_GATE_Z },
        { minZ: FINISH_RED_LINE_Z, maxZ: TUNNEL_END_Z },
        { minZ: ROAD_END_Z + 4, maxZ: FINISH_RED_LINE_Z }
      ];
      const flowersPerSection = 450;
      const flowerSpots = [];
      flowerSections.forEach((section, colorIndex) => {
        sampleSpots(flowersPerSection, section.minZ, section.maxZ).forEach((spot) => {
          flowerSpots.push({ ...spot, colorIndex });
        });
      });
      const petalsPerFlower = 5;
      const flowerPetals = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.14, 8, 6),
        createFlowerSwayMaterial({ color: 0xffffff, roughness: 0.82 }),
        flowerSpots.length * petalsPerFlower
      );
      const flowerCenters = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.09, 8, 6),
        createFlowerSwayMaterial({ color: 0xffd447, roughness: 0.78 }),
        flowerSpots.length
      );
      const flowerStems = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.025, 0.045, 1, 6),
        createFlowerSwayMaterial({ color: 0x3f7f3a, roughness: 0.86 }, true),
        flowerSpots.length
      );
      flowerSpots.forEach((spot, index) => {
        const size = 1 + Math.random() * 0.55;
        const flowerY = 0.28 + 0.06 * size;
        for (let petal = 0; petal < petalsPerFlower; petal++) {
          const angle = petal * Math.PI * 2 / petalsPerFlower;
          const petalIndex = index * petalsPerFlower + petal;
          const petalRadius = 0.13 * size;
          transform.position.set(
            spot.x + Math.cos(angle) * petalRadius,
            flowerY,
            spot.z + Math.sin(angle) * petalRadius
          );
          transform.rotation.set(0, -angle, 0);
          transform.scale.set(size, size * 0.55, size * 0.82);
          transform.updateMatrix();
          flowerPetals.setMatrixAt(petalIndex, transform.matrix);
          flowerPetals.setColorAt(petalIndex, flowerColors[spot.colorIndex]);
        }

        transform.position.set(spot.x, flowerY + 0.02 * size, spot.z);
        transform.rotation.set(0, 0, 0);
        transform.scale.setScalar(size);
        transform.updateMatrix();
        flowerCenters.setMatrixAt(index, transform.matrix);

        const stemBaseY = -0.05;
        const stemLength = flowerY - stemBaseY;
        transform.position.set(spot.x, (flowerY + stemBaseY) / 2, spot.z);
        transform.scale.set(1, stemLength, 1);
        transform.updateMatrix();
        flowerStems.setMatrixAt(index, transform.matrix);
      });
      flowerPetals.instanceMatrix.needsUpdate = true;
      flowerCenters.instanceMatrix.needsUpdate = true;
      flowerStems.instanceMatrix.needsUpdate = true;
      if (flowerPetals.instanceColor) flowerPetals.instanceColor.needsUpdate = true;
      scene.add(flowerStems, flowerPetals, flowerCenters);
    }

    const ricePaddyLocations = [
      [-30, -28], [30, -70],
      [-30, RAINBOW_START_Z - 14], [30, FINISH_RED_LINE_Z + 18]
    ];
    ricePaddyLocations.forEach(([x, z], index) => {
      addRicePaddy(x, z);
      [[-3, -5], [3, 0], [-3, 5]].forEach(([offsetX, offsetZ], farmerIndex) => {
        addPerson(x + offsetX, z + offsetZ, 'farmer', index * 3 + farmerIndex);
      });
    });
    addWindmill(30, -48);
    addWindmill(-30, FINISH_RED_LINE_Z + 43);
    addScarecrow(-13.8, -78, 0);
    addScarecrow(13.8, -24, 1);
    addScarecrow(-13.8, FINISH_RED_LINE_Z + 12, 0);
    addScarecrow(13.8, RAINBOW_START_Z - 8, 1);
    addMarketCluster(-1, -48);
    addMarketCluster(1, RAINBOW_START_Z - 28);
    addWelcomeArch();
    const supporterRows = [-8, -38, -66, RAINBOW_START_Z - 42, FINISH_RED_LINE_Z - 3];
    supporterRows.forEach((z, row) => {
      [-1, 1].forEach((side) => {
        [13.4, 15.5, 17.6].forEach((offset, column) => {
          const appearance = row * 6 + (side > 0 ? 3 : 0) + column;
          addPerson(side * offset, z, 'supporter', appearance);
        });
      });
    });
    scatterFlowers(supporterRows, ricePaddyLocations);

    // 暗色圓拱隧道，內部以小型壁燈照明
    const tunnelLen = TUNNEL_START_Z - TUNNEL_END_Z;
    const tunnelGroup = new THREE.Group();
    const archMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.92,
      metalness: 0.12,
      side: THREE.DoubleSide
    });
    const arch = new THREE.Mesh(
      new THREE.CylinderGeometry(10.2, 10.2, tunnelLen, 40, 1, true, -Math.PI / 2, Math.PI),
      archMat
    );
    arch.rotation.x = -Math.PI / 2;
    arch.position.set(0, 0, (TUNNEL_START_Z + TUNNEL_END_Z) / 2);
    tunnelGroup.add(arch);

    const tunnelFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(TRACK_HALF_W * 2, tunnelLen),
      new THREE.MeshBasicMaterial({ color: 0x101827 })
    );
    tunnelFloor.rotation.x = -Math.PI / 2;
    tunnelFloor.position.set(0, 0.045, (TUNNEL_START_Z + TUNNEL_END_Z) / 2);
    tunnelGroup.add(tunnelFloor);

    for (let z = TUNNEL_START_Z - 10; z >= TUNNEL_END_Z + 6; z -= 20) {
      [-6.4, 6.4].forEach((x) => {
        const lamp = new THREE.Mesh(
          new THREE.SphereGeometry(0.24, 12, 8),
          new THREE.MeshStandardMaterial({
            color: 0xffe6a3,
            emissive: 0xffb52e,
            emissiveIntensity: 1.6
          })
        );
        lamp.position.set(x, 7.55, z);
        tunnelGroup.add(lamp);

        const light = new THREE.PointLight(0xffca68, 1.25, 23, 1.7);
        light.position.set(x, 7.35, z);
        tunnelGroup.add(light);
      });
    }

    const entranceArch = new THREE.Mesh(
      new THREE.TorusGeometry(9.85, 0.48, 12, 48, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.5 })
    );
    entranceArch.position.set(0, 0.12, TUNNEL_START_Z + 0.5);
    tunnelGroup.add(entranceArch);
    scene.add(tunnelGroup);

    // 終點豪華城堡
    const castle = new THREE.Group();
    const CASTLE_Z = FINISH_RED_LINE_Z - 25;
    const CASTLE_SCALE = 1.28;
    const BALLROOM_HALF_WIDTH = 27;
    const BALLROOM_FRONT_Z = CASTLE_Z - 11;
    const BALLROOM_BACK_Z = CASTLE_Z - 110;
    const BALLROOM_CENTER_Z = (BALLROOM_FRONT_Z + BALLROOM_BACK_Z) / 2;
    const BALLROOM_ENTRY_Z = BALLROOM_FRONT_Z - 2;
    const BALLROOM_EXIT_Z = BALLROOM_BACK_Z - 31;
    const BALLROOM_FOUNTAIN_Z = BALLROOM_EXIT_Z - 48;
    addDistantLandscape();
    castle.position.z = CASTLE_Z;
    castle.scale.setScalar(CASTLE_SCALE);
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xf3e7d0, roughness: 0.72 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xffd76a, metalness: 0.62, roughness: 0.24 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x8e3156, roughness: 0.62 });
    const windowMat = new THREE.MeshStandardMaterial({
      color: 0xfff0a8,
      emissive: 0xffb83f,
      emissiveIntensity: 1.35
    });
    const castlePart = (geometry, material, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z - CASTLE_Z);
      castle.add(mesh);
      return mesh;
    };

    const gateOpeningHalfWidth = 3.3;
    const castleWallSideWidth = (25 - gateOpeningHalfWidth * 2) / 2;
    castlePart(
      new THREE.BoxGeometry(castleWallSideWidth, 20, 15),
      stoneMat,
      -(gateOpeningHalfWidth + castleWallSideWidth / 2), 10, CASTLE_Z
    );
    castlePart(
      new THREE.BoxGeometry(castleWallSideWidth, 20, 15),
      stoneMat,
      gateOpeningHalfWidth + castleWallSideWidth / 2, 10, CASTLE_Z
    );
    castlePart(
      new THREE.BoxGeometry(gateOpeningHalfWidth * 2, 11.5, 15),
      stoneMat,
      0, 14.25, CASTLE_Z
    );
    castlePart(new THREE.BoxGeometry(10, 14, 13), stoneMat, -16, 7, CASTLE_Z);
    castlePart(new THREE.BoxGeometry(10, 14, 13), stoneMat, 16, 7, CASTLE_Z);
    castlePart(new THREE.BoxGeometry(27, 0.65, 16), trimMat, 0, 19.8, CASTLE_Z);

    const mainRoof = castlePart(new THREE.ConeGeometry(13, 9, 4), roofMat, 0, 24.2, CASTLE_Z);
    mainRoof.rotation.y = Math.PI / 4;
    const castleGateDoors = [];
    const gateLeafWidth = 3.3;
    const gateDoorMaterial = new THREE.MeshStandardMaterial({ color: 0x43263d, roughness: 0.5 });
    [-1, 1].forEach((side) => {
      const closedX = side * gateLeafWidth / 2;
      const door = castlePart(
        new THREE.BoxGeometry(gateLeafWidth, 8.5, 0.7),
        gateDoorMaterial,
        closedX, 4.25, CASTLE_Z + 7.85
      );
      castleGateDoors.push({ mesh: door, closedX, openX: side * gateLeafWidth * 1.5 });
    });
    castlePart(new THREE.BoxGeometry(7.5, 0.55, 0.9), trimMat, 0, 8.8, CASTLE_Z + 7.8);
    const gateArch = castlePart(
      new THREE.TorusGeometry(3.55, 0.42, 10, 32, Math.PI),
      trimMat, 0, 8.45, CASTLE_Z + 8.05
    );

    [-7.8, 7.8].forEach((x) => {
      castlePart(new THREE.BoxGeometry(2.2, 4.2, 0.5), windowMat, x, 12.2, CASTLE_Z + 7.7);
      castlePart(new THREE.BoxGeometry(2.7, 0.35, 0.7), trimMat, x, 14.35, CASTLE_Z + 7.65);
      castlePart(new THREE.BoxGeometry(0.28, 4.5, 0.65), trimMat, x, 12.1, CASTLE_Z + 7.4);
    });

    for (let i = -4; i <= 4; i++) {
      castlePart(
        new THREE.BoxGeometry(1.7, 1.15, 1.3),
        trimMat,
        i * 2.8, 20.7, CASTLE_Z + 7.8
      );
    }

    [-16, -11, 11, 16].forEach((x, index) => {
      const frontZ = CASTLE_Z + (Math.abs(x) > 14 ? 4.8 : 5.7);
      castlePart(new THREE.CylinderGeometry(2.2, 2.55, 25, 16), stoneMat, x, 12.5, frontZ);
      castlePart(new THREE.CylinderGeometry(2.38, 2.38, 0.55, 16), trimMat, x, 24.8, frontZ);
      const towerRoof = castlePart(new THREE.ConeGeometry(3.05, 6.4, 8), roofMat, x, 28.1, frontZ);
      towerRoof.rotation.y = Math.PI / 8;
      castlePart(new THREE.SphereGeometry(0.34, 12, 10), trimMat, x, 31.3, frontZ);

      const window = castlePart(
        new THREE.BoxGeometry(0.72, 2.2, 0.22),
        windowMat,
        x, 12.8, frontZ + 2.18
      );
      window.rotation.z = index % 2 ? 0.04 : -0.04;
    });

    for (let i = -2; i <= 2; i++) {
      castlePart(
        new THREE.BoxGeometry(2.8, 1.1, 1.3),
        stoneMat,
        i * 4.7, 21, CASTLE_Z + 0.2
      );
    }
    castlePart(new THREE.SphereGeometry(1.05, 16, 12), trimMat, 0, 16.4, CASTLE_Z + 8.1);
    const castleGlow = new THREE.PointLight(0xffc857, 1.6, 42);
    castleGlow.position.set(0, 13.5, 10);
    castle.add(castleGlow);
    scene.add(castle);

    // 5 隻奇諾比奧障礙（含中央車道配置，實體碰撞）
    const toads = [];
    const toadCoords = [
      [0, -24], [-4.5, -40], [4.2, -55], [0, -68], [-3.8, -79]
    ];
    toadCoords.forEach(([x, z]) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.95, 16, 16), new THREE.MeshStandardMaterial({ color: 0xffffff }));
      body.scale.set(1, 0.9, 0.9);
      body.position.y = 0.9;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1.25, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.6), new THREE.MeshStandardMaterial({ color: 0xef4444 }));
      cap.position.y = 1.65;
      g.add(body, cap);
      const eyeWhite = new THREE.MeshStandardMaterial({ color: 0xffffff });
      const pupil = new THREE.MeshStandardMaterial({ color: 0x172033 });
      const blush = new THREE.MeshStandardMaterial({ color: 0xfda4af });
      const shoeMat = new THREE.MeshStandardMaterial({ color: 0x8b5e3c, roughness: 0.85 });
      [-1, 1].forEach((side) => {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), eyeWhite);
        eye.position.set(side * 0.28, 1.13, 0.91);
        g.add(eye);
        const eyePupil = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), pupil);
        eyePupil.position.set(side * 0.28, 1.12, 1.1);
        g.add(eyePupil);
        const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), blush);
        cheek.scale.set(1.25, 0.75, 0.45);
        cheek.position.set(side * 0.58, 0.9, 0.75);
        g.add(cheek);
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.27, 10, 8), eyeWhite);
        hand.position.set(side * 1.0, 0.88, 0.08);
        g.add(hand);
        const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 8), shoeMat);
        shoe.scale.set(1.2, 0.7, 1.4);
        shoe.position.set(side * 0.48, 0.16, 0.15);
        g.add(shoe);
      });
      const smile = new THREE.Mesh(
        new THREE.TorusGeometry(0.2, 0.035, 6, 14, Math.PI),
        new THREE.MeshBasicMaterial({ color: 0x713f3f })
      );
      smile.rotation.z = Math.PI;
      smile.position.set(0, 0.91, 0.99);
      g.add(smile);
      [-1, 1].forEach((side) => {
        const spot = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), eyeWhite);
        spot.scale.set(1, 0.72, 0.38);
        spot.position.set(side * 0.64, 2.12, 1.16);
        g.add(spot);
      });
      g.position.set(x, 0, z);
      scene.add(g);
      const moveRange = Math.min(2.8, TRACK_HALF_W - 1.55 - Math.abs(x));
      toads.push({
        group: g,
        radius: 1.55,
        baseX: x,
        moveRange,
        phase: toads.length * 1.3
      });
    });

    const hostPortraitTextures = new Map();
    function makeHostPortrait(profile, idx) {
      const group = new THREE.Group();
      const podium = new THREE.Mesh(
        new THREE.CylinderGeometry(1.35, 1.5, 0.45, 24),
        new THREE.MeshStandardMaterial({ color: profile.trim, metalness: 0.38, roughness: 0.34 })
      );
      podium.position.y = 0.24;
      group.add(podium);

      const portraitHeight = 4.5;
      const portraitWidth = portraitHeight * profile.aspect;
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(portraitWidth + 0.36, portraitHeight + 0.36, 0.16),
        new THREE.MeshStandardMaterial({
          color: profile.trim,
          emissive: profile.trim,
          emissiveIntensity: 0.12,
          metalness: 0.28,
          roughness: 0.38
        })
      );
      frame.position.set(0, 2.8, -0.16);
      group.add(frame);

      const backing = new THREE.Mesh(
        new THREE.PlaneGeometry(portraitWidth, portraitHeight),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      backing.position.set(0, 2.8, -0.06);
      group.add(backing);

      let texture = hostPortraitTextures.get(profile.image);
      if (!texture) {
        texture = new THREE.TextureLoader().load(
          profile.image,
          undefined,
          undefined,
          (error) => console.error(`Unable to load host portrait: ${profile.image}`, error)
        );
        texture.colorSpace = THREE.SRGBColorSpace;
        hostPortraitTextures.set(profile.image, texture);
      }
      const portrait = new THREE.Mesh(
        new THREE.PlaneGeometry(portraitWidth, portraitHeight),
        new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          alphaTest: 0.02,
          side: THREE.DoubleSide,
          depthWrite: false
        })
      );
      portrait.position.set(0, 2.8, 0.04);
      group.add(portrait);

      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 256;
      labelCanvas.height = 72;
      const labelContext = labelCanvas.getContext('2d');
      labelContext.fillStyle = 'rgba(15,23,42,0.92)';
      labelContext.fillRect(8, 8, 240, 56);
      labelContext.strokeStyle = '#facc15';
      labelContext.lineWidth = 4;
      labelContext.strokeRect(8, 8, 240, 56);
      labelContext.fillStyle = '#fff';
      labelContext.font = 'bold 28px sans-serif';
      labelContext.textAlign = 'center';
      labelContext.textBaseline = 'middle';
      labelContext.fillText(`${idx + 1}. ${profile.name}`, 128, 36);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(labelCanvas),
        depthWrite: false
      }));
      label.scale.set(4.2, 1.18, 1);
      label.position.set(0, 5.58, 0.18);
      group.add(label);

      const z = TUNNEL_START_Z - 14 - idx * HOST_SPACING;
      group.position.set(0, 0, z);
      scene.add(group);
      return { idx, name: profile.name, image: profile.image, mesh: group, z, answered: false, radius: 2.35 };
    }

    // 隧道關主優先使用專案提供的角色圖，無圖片時保留程序化造型備援
    function makeHostCharacter(profile, idx, isGuard = false) {
      if (profile.image) return makeHostPortrait(profile, idx);

      const group = new THREE.Group();
      if (!isGuard) {
        const podium = new THREE.Mesh(
          new THREE.CylinderGeometry(1.35, 1.5, 0.45, 24),
          new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.35, roughness: 0.55 })
        );
        podium.position.y = 0.24;
        group.add(podium);
      }

      const addPart = (geometry, color, position, scale) => {
        const part = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({ color, roughness: 0.72 })
        );
        part.position.set(position[0], position[1], position[2]);
        part.scale.set(scale[0], scale[1], scale[2]);
        group.add(part);
        return part;
      };

      if (profile.kind === 'dragon') {
        const bodyColor = isGuard ? 0x76415c : 0x16a085;
        const headColor = isGuard ? 0xa65068 : 0x41b883;
        addPart(new THREE.SphereGeometry(1, 18, 14), bodyColor, [0, 1.05, 0], [1.05, 1.05, 0.85]);
        addPart(new THREE.SphereGeometry(0.9, 18, 14), headColor, [0, 2.45, 0.12], [0.95, 0.9, 0.85]);
        addPart(new THREE.SphereGeometry(0.48, 16, 12), 0xf3c979, [0, 2.18, 0.82], [1.1, 0.58, 0.55]);
        addPart(new THREE.SphereGeometry(0.78, 16, 12), 0x8e5a3c, [0, 1.55, -0.62], [1.12, 1.0, 0.38]);
        [-1, 1].forEach((side) => {
          const horn = new THREE.Mesh(
            new THREE.ConeGeometry(0.27, 0.82, 8),
            new THREE.MeshStandardMaterial({ color: 0xffe6a3, roughness: 0.7 })
          );
          horn.position.set(side * 0.62, 3.16, 0.05);
          horn.rotation.z = side * -0.35;
          group.add(horn);
          addPart(new THREE.SphereGeometry(0.16, 10, 8), 0xf8fafc, [side * 0.3, 2.57, 0.82], [0.17, 0.2, 0.1]);
          addPart(new THREE.SphereGeometry(0.08, 8, 8), 0x172033, [side * 0.3, 2.57, 0.92], [0.07, 0.1, 0.05]);
          const spike = new THREE.Mesh(
            new THREE.ConeGeometry(0.24, 0.65, 8),
            new THREE.MeshStandardMaterial({ color: 0xf4c95d, roughness: 0.7 })
          );
          spike.position.set(side * 0.9, 1.35, -0.45);
          spike.rotation.z = side * -Math.PI / 2;
          group.add(spike);
        });
      } else if (profile.kind === 'royal') {
        addPart(new THREE.ConeGeometry(1.12, 2.05, 20), 0xd96bb5, [0, 1.12, 0], [1, 1, 0.82]);
        addPart(new THREE.SphereGeometry(0.82, 18, 14), 0xffd5bd, [0, 2.55, 0.08], [0.85, 0.96, 0.78]);
        addPart(new THREE.SphereGeometry(0.38, 14, 12), 0xf4c95d, [0, 2.97, -0.02], [1.9, 0.5, 0.86]);
        [-0.62, 0.62].forEach((side) => {
          addPart(new THREE.SphereGeometry(0.33, 12, 10), 0xf2c85b, [side * 0.78, 2.52, -0.2], [0.62, 1.15, 0.62]);
          const crownPoint = new THREE.Mesh(
            new THREE.ConeGeometry(0.17, 0.48, 6),
            new THREE.MeshStandardMaterial({ color: 0xffd44f, metalness: 0.35 })
          );
          crownPoint.position.set(side * 0.34, 3.28, 0.02);
          group.add(crownPoint);
        });
      } else if (profile.kind === 'gorilla') {
        addPart(new THREE.SphereGeometry(1, 18, 14), 0x754c35, [0, 1.3, 0], [1.35, 1.18, 0.95]);
        addPart(new THREE.SphereGeometry(0.86, 18, 14), 0x754c35, [0, 2.62, 0.05], [1.0, 0.95, 0.86]);
        addPart(new THREE.SphereGeometry(0.56, 16, 12), 0xd7b28b, [0, 2.39, 0.76], [1.1, 0.64, 0.38]);
        addPart(new THREE.BoxGeometry(0.62, 0.62, 0.18), 0x39a6a3, [0, 1.9, 0.86], [1, 1, 1]);
        [-1, 1].forEach((side) => {
          addPart(new THREE.SphereGeometry(0.55, 14, 12), 0x754c35, [side * 1.05, 1.35, 0.02], [0.75, 1.25, 0.8]);
        });
      } else {
        addPart(new THREE.SphereGeometry(0.95, 18, 14), 0x53a66f, [0, 1.12, 0], [1.0, 0.95, 0.82]);
        addPart(new THREE.SphereGeometry(0.82, 18, 14), 0x7bc96f, [0, 2.4, 0.1], [0.92, 0.88, 0.84]);
        addPart(new THREE.SphereGeometry(0.8, 16, 12), 0x26734d, [0, 1.45, -0.56], [1.2, 1.15, 0.44]);
        addPart(new THREE.SphereGeometry(0.42, 14, 10), 0xf1d28c, [0, 2.18, 0.8], [1.1, 0.54, 0.42]);
        [-1, 1].forEach((side) => {
          addPart(new THREE.SphereGeometry(0.42, 12, 10), 0x53a66f, [side * 0.95, 0.55, 0], [0.8, 0.65, 0.9]);
        });
      }

      const faceStyle = {
        dragon: { centerY: 2.45, centerZ: 0.12, radiusX: 0.95, radiusY: 0.9, radiusZ: 0.85, eyeY: 2.63, eyeX: 0.3, cheekY: 2.26, cheekX: 0.62, noseY: 2.22, noseZ: 1.27, noseColor: 0xf3c979, mouthY: 1.98, mouthZ: 1.22 },
        royal: { centerY: 2.55, centerZ: 0.08, radiusX: 0.697, radiusY: 0.787, radiusZ: 0.64, eyeY: 2.7, eyeX: 0.25, cheekY: 2.34, cheekX: 0.48, noseY: 2.36, noseColor: 0xf0a9a9, mouthY: 2.13 },
        gorilla: { centerY: 2.62, centerZ: 0.05, radiusX: 0.86, radiusY: 0.817, radiusZ: 0.74, eyeY: 2.83, eyeX: 0.3, cheekY: 2.24, cheekX: 0.64, noseY: 2.43, noseZ: 1.13, noseColor: 0x9b6b48, mouthY: 2.17, mouthZ: 1.08 },
        turtle: { centerY: 2.4, centerZ: 0.1, radiusX: 0.754, radiusY: 0.722, radiusZ: 0.689, eyeY: 2.62, eyeX: 0.25, cheekY: 2.12, cheekX: 0.5, noseY: 2.18, noseZ: 0.98, noseColor: 0xf1d28c, mouthY: 1.99, mouthZ: 0.95 }
      }[profile.kind];
      const faceSurfaceZ = (x, y) => {
        const depth = 1 - (x / faceStyle.radiusX) ** 2 -
          ((y - faceStyle.centerY) / faceStyle.radiusY) ** 2;
        return faceStyle.centerZ + faceStyle.radiusZ * Math.sqrt(Math.max(0.12, depth));
      };
      [-1, 1].forEach((side) => {
        const eyeX = side * faceStyle.eyeX;
        const eyeZ = faceSurfaceZ(eyeX, faceStyle.eyeY);
        addPart(new THREE.SphereGeometry(0.15, 12, 10), 0xf8fafc, [eyeX, faceStyle.eyeY, eyeZ + 0.025], [1, 1.15, 0.62]);
        addPart(new THREE.SphereGeometry(0.075, 10, 8), 0x172033, [eyeX, faceStyle.eyeY, eyeZ + 0.12], [0.82, 1, 0.58]);
        const cheekX = side * faceStyle.cheekX;
        addPart(
          new THREE.SphereGeometry(0.17, 10, 8),
          0xf59aa8,
          [cheekX, faceStyle.cheekY, faceSurfaceZ(cheekX, faceStyle.cheekY) + 0.035],
          [1.15, 0.72, 0.38]
        );
      });
      const noseZ = faceStyle.noseZ || faceSurfaceZ(0, faceStyle.noseY) + 0.04;
      addPart(new THREE.SphereGeometry(0.11, 12, 10), faceStyle.noseColor, [0, faceStyle.noseY, noseZ], [0.9, 0.72, 0.82]);
      const smileZ = faceStyle.mouthZ || faceSurfaceZ(0, faceStyle.mouthY) + 0.025;
      const smile = addPart(
        new THREE.TorusGeometry(0.23, 0.035, 6, 14, Math.PI),
        0x713f3f,
        [0, faceStyle.mouthY, smileZ],
        [1, 1, 1]
      );
      smile.rotation.z = Math.PI;

      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 256;
      labelCanvas.height = 72;
      const labelContext = labelCanvas.getContext('2d');
      labelContext.fillStyle = 'rgba(15,23,42,0.9)';
      labelContext.fillRect(8, 8, 240, 56);
      labelContext.strokeStyle = '#facc15';
      labelContext.lineWidth = 4;
      labelContext.strokeRect(8, 8, 240, 56);
      labelContext.fillStyle = '#fff';
      labelContext.font = 'bold 28px sans-serif';
      labelContext.textAlign = 'center';
      labelContext.textBaseline = 'middle';
      labelContext.fillText(isGuard ? profile.name : `${idx + 1}. ${profile.name}`, 128, 36);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(labelCanvas),
        depthWrite: false
      }));
      label.scale.set(4.8, 1.35, 1);
      label.position.y = 4.45;
      group.add(label);

      const z = TUNNEL_START_Z - 14 - idx * HOST_SPACING;
      group.position.set(0, 0, z);
      scene.add(group);
      return { idx, name: profile.name, image: profile.image, mesh: group, z, answered: false, radius: 2.35 };
    }

    const hosts = HOST_PROFILES.map((profile, idx) => makeHostCharacter(profile, idx));

    // 城堡入口兩側的奇兵守衛
    const castleSideGuards = [-1, 1].map((side) => {
      const guard = makeHostCharacter({
        ...HOST_PROFILES[0],
        name: '城堡奇兵',
        image: ''
      }, side < 0 ? 0 : 1, true);
      guard.mesh.position.set(side * 6.8, 0, CASTLE_Z + 12.8);
      guard.mesh.scale.setScalar(1.45);
      guard.mesh.rotation.y = side * -0.28;
      guard.mesh.visible = true;
      return guard;
    });

    // 文華舞廳與四位可互動賓客
    const BALLROOM_GUEST_PROFILES = [
      {
        name: '李白', persona: '醉醺醺', kind: 'libai', color: 0x315c8c, x: -18,
        funnyLine: '我沒醉，是月亮一直在轉，害我站不穩啦！',
        z: BALLROOM_FRONT_Z - 18,
        questions: [
          {
            q: '李白在《靜夜思》中「舉頭望明月，低頭思故鄉」表達哪種情感？',
            difficulty: '易', hint: '他看著月亮，就想起遠方的家',
            opts: ['A. 思念故鄉', 'B. 讚美戰功', 'C. 期待春雨', 'D. 惜別友人'],
            ans: 0, exp: '詩人由月色引發思鄉之情'
          },
          {
            q: '「飛流直下三千尺，疑是銀河落九天」是哪位詩人的詩句？',
            difficulty: '中', hint: '這位詩人想像力豐富，常被稱為「詩仙」',
            opts: ['A. 李白', 'B. 蘇軾', 'C. 陶淵明', 'D. 杜甫'],
            ans: 0, exp: '這是李白描寫廬山瀑布的詩句，以誇飾寫出瀑布飛流直下的氣勢'
          }
        ]
      },
      {
        name: '蘇軾', persona: '東坡肉大師', kind: 'sushi', color: 0x9f3546, x: 18,
        funnyLine: '答對有獎勵，東坡肉只能看不能吃，聞一下也要排隊！',
        z: BALLROOM_FRONT_Z - 18,
        questions: [
          {
            q: '「但願人長久，千里共嬋娟」中的「嬋娟」指什麼？',
            difficulty: '易', hint: '詩句祝福遠方親友能一起欣賞它',
            opts: ['A. 美麗的月亮', 'B. 一座高山', 'C. 清澈的河水', 'D. 盛開的菊花'],
            ans: 0, exp: '「嬋娟」在這裡指明月'
          },
          {
            q: '蘇軾寫《水調歌頭·明月幾時有》時，藉中秋明月主要寄託什麼心情？',
            difficulty: '中', hint: '想想中秋節時，離家的人最掛念誰',
            opts: ['A. 思念親人並盼望彼此祝福', 'B. 盼望出征建功', 'C. 埋怨春天太短', 'D. 描寫農夫收割'],
            ans: 0, exp: '作品在中秋望月，表達對弟弟的思念與祝願'
          }
        ]
      },
      {
        name: '陶淵明', persona: '睡衣詩人', kind: 'taoyuanming', color: 0x79638c, x: -18,
        funnyLine: '我本來在午睡，答對了就不能裝睡了嗎？',
        z: BALLROOM_FRONT_Z - 72,
        questions: [
          {
            q: '「採菊東籬下，悠然見南山」呈現陶淵明哪種生活情趣？',
            difficulty: '易', hint: '詩人遠離喧鬧，在田園中悠閒生活',
            opts: ['A. 追逐名利', 'B. 閒適自在的田園生活', 'C. 戰場上的豪情', 'D. 熱鬧繁華的市集'],
            ans: 1, exp: '詩句表現親近自然、悠然自得的田園情趣'
          },
          {
            q: '《桃花源記》中「阡陌交通」的「交通」是什麼意思？',
            difficulty: '中', hint: '想想「阡陌」指田間小路，這裡不是現代的交通工具',
            opts: ['A. 田間小路交錯相通', 'B. 馬車與人潮很多', 'C. 官府修建道路', 'D. 朋友互相來往'],
            ans: 0, exp: '「交通」在此指田間小路交錯相通，和現代常說的交通意思不同'
          }
        ]
      },
      {
        name: '劉姥姥', persona: '搞笑賓客', kind: 'granny', color: 0xb44572, x: 18,
        funnyLine: '我在大觀園看過大場面，這題我可是靠運氣答對的！',
        z: BALLROOM_FRONT_Z - 72,
        questions: [
          {
            q: '下列成語、俗語或歇後語的解釋，哪一個正確？',
            difficulty: '易', hint: '劉姥姥第一次進大觀園，看到新奇事物時大開眼界',
            opts: ['A. 畫蛇添足：形容恰到好處', 'B. 劉姥姥進大觀園：形容初到新奇環境、大開眼界', 'C. 竹籃打水—一舉兩得', 'D. 雪中送炭：比喻多此一舉'],
            ans: 1, exp: '「劉姥姥進大觀園」常用來形容初到陌生環境時對新奇事物大開眼界'
          },
          {
            q: '歇後語「竹籃打水—一場空」常用來形容什麼？',
            difficulty: '中', hint: '「一場空」提示最後沒有得到想要的結果',
            opts: ['A. 做事有始有終', 'B. 白費力氣，沒有收穫', 'C. 借機得到好處', 'D. 動作非常迅速'],
            ans: 1, exp: '竹籃裝不住水，所以用來比喻白費力氣、沒有收穫'
          }
        ]
      }
    ];

    let ballroomAnswerCounter = 0;
    BALLROOM_GUEST_PROFILES.forEach((guest) => {
      guest.questions.forEach((question) => {
        const targetAnswerIndex = ballroomAnswerCounter % 4;
        ballroomAnswerCounter++;
        const correctOption = question.opts[question.ans];
        const wrongOptions = question.opts.filter((_, index) => index !== question.ans);
        const reorderedOptions = [];
        let wrongIndex = 0;
        for (let index = 0; index < 4; index++) {
          reorderedOptions[index] = index === targetAnswerIndex
            ? correctOption
            : wrongOptions[wrongIndex++];
        }
        question.opts = reorderedOptions.map((option, index) =>
          `${String.fromCharCode(65 + index)}. ${option.replace(/^[A-D]\.\s*/, '')}`
        );
        question.ans = targetAnswerIndex;
      });
    });

    const BALLROOM_TOTAL_QUESTIONS = BALLROOM_GUEST_PROFILES.reduce(
      (total, guest) => total + guest.questions.length,
      0
    );
    const BALLROOM_REQUIRED_STAMPS = 8;
    const BALLROOM_UNLOCK_STAMPS = 6;
    if (
      BALLROOM_GUEST_PROFILES.length !== 4 ||
      BALLROOM_TOTAL_QUESTIONS !== 8 ||
      BALLROOM_GUEST_PROFILES.some((guest) => guest.questions.length !== 2)
    ) {
      throw new Error('The ballroom must have four guests with exactly two questions each.');
    }

    const ballroomGroup = new THREE.Group();
    const ballroomBackDoors = [];
    const ballroomLength = BALLROOM_FRONT_Z - BALLROOM_BACK_Z;
    const ballroomFloorMaterial = new THREE.MeshStandardMaterial({
      color: 0x421c35, roughness: 0.42, metalness: 0.12
    });
    const ballroomWallMaterial = new THREE.MeshStandardMaterial({
      color: 0x542643, roughness: 0.7, metalness: 0.12
    });
    const ballroomGoldMaterial = new THREE.MeshStandardMaterial({
      color: 0xffd76a, roughness: 0.26, metalness: 0.65, emissive: 0x5a3308
    });
    const ballroomTrimMaterial = new THREE.MeshStandardMaterial({
      color: 0xd89f4d, roughness: 0.34, metalness: 0.48
    });
    const ballroomCenterZ = BALLROOM_CENTER_Z;
    function addBallroomPart(geometry, material, x, y, z, parent = ballroomGroup) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    }

    addBallroomPart(
      new THREE.BoxGeometry(BALLROOM_HALF_WIDTH * 2, 0.5, ballroomLength),
      ballroomFloorMaterial, 0, -0.25, ballroomCenterZ
    );
    addBallroomPart(
      new THREE.BoxGeometry(1, 25, ballroomLength),
      ballroomWallMaterial, -BALLROOM_HALF_WIDTH, 12.5, ballroomCenterZ
    );
    addBallroomPart(
      new THREE.BoxGeometry(1, 25, ballroomLength),
      ballroomWallMaterial, BALLROOM_HALF_WIDTH, 12.5, ballroomCenterZ
    );
    const ballroomExitHalfWidth = 6.5;
    const ballroomBackWallSegmentWidth = BALLROOM_HALF_WIDTH - ballroomExitHalfWidth;
    [-1, 1].forEach((side) => {
      addBallroomPart(
        new THREE.BoxGeometry(ballroomBackWallSegmentWidth, 25, 1),
        ballroomWallMaterial,
        side * (ballroomExitHalfWidth + ballroomBackWallSegmentWidth / 2),
        12.5,
        BALLROOM_BACK_Z
      );
    });
    addBallroomPart(
      new THREE.BoxGeometry(ballroomExitHalfWidth * 2, 14, 1),
      ballroomWallMaterial, 0, 18, BALLROOM_BACK_Z
    );
    [-1, 1].forEach((side) => {
      addBallroomPart(
        new THREE.BoxGeometry(0.42, 11.5, 1.25),
        ballroomGoldMaterial,
        side * ballroomExitHalfWidth,
        5.75,
        BALLROOM_BACK_Z + 0.1
      );
    });
    addBallroomPart(
      new THREE.BoxGeometry(ballroomExitHalfWidth * 2 + 0.8, 0.48, 1.25),
      ballroomGoldMaterial, 0, 11.4, BALLROOM_BACK_Z + 0.1
    );
    const ballroomExitDoorMaterial = new THREE.MeshStandardMaterial({
      color: 0x713047, roughness: 0.42, metalness: 0.2
    });
    [-1, 1].forEach((side) => {
      const door = new THREE.Group();
      const closedX = side * ballroomExitHalfWidth / 2;
      door.position.set(closedX, 0, BALLROOM_BACK_Z + 0.72);
      ballroomGroup.add(door);
      const addDoorPart = (geometry, material, x, y, z) =>
        addBallroomPart(geometry, material, x, y, z, door);
      addDoorPart(
        new THREE.BoxGeometry(ballroomExitHalfWidth, 10.8, 0.42),
        ballroomExitDoorMaterial, 0, 5.4, 0
      );
      [-1, 1].forEach((trimSide) => {
        addDoorPart(
          new THREE.BoxGeometry(0.12, 10.1, 0.08),
          ballroomGoldMaterial,
          trimSide * (ballroomExitHalfWidth / 2 - 0.38),
          5.4,
          0.25
        );
      });
      [-1, 1].forEach((trimSide) => {
        addDoorPart(
          new THREE.BoxGeometry(ballroomExitHalfWidth - 0.45, 0.12, 0.08),
          ballroomGoldMaterial,
          0,
          trimSide < 0 ? 0.65 : 10.15,
          0.25
        );
      });
      addDoorPart(
        new THREE.SphereGeometry(0.22, 12, 10),
        ballroomGoldMaterial,
        -side * 2.5,
        5.2,
        0.34
      );
      ballroomBackDoors.push({
        mesh: door,
        closedX,
        openX: side * (ballroomExitHalfWidth * 1.5 + 0.2)
      });
    });
    addBallroomPart(
      new THREE.BoxGeometry(BALLROOM_HALF_WIDTH * 2, 1, ballroomLength),
      ballroomWallMaterial, 0, 26, ballroomCenterZ
    );
    const grassExitRoad = addBallroomPart(
      new THREE.BoxGeometry(15, 0.32, BALLROOM_BACK_Z - BALLROOM_FOUNTAIN_Z + 18),
      ballroomFloorMaterial,
      0,
      0.08,
      (BALLROOM_BACK_Z + BALLROOM_FOUNTAIN_Z) / 2
    );
    addBallroomPart(
      new THREE.BoxGeometry(
        15,
        0.16,
        BALLROOM_BACK_Z - BALLROOM_FOUNTAIN_Z + 24
      ),
      ballroomFloorMaterial,
      0,
      0.22,
      (BALLROOM_BACK_Z + 6 + BALLROOM_FOUNTAIN_Z) / 2
    );

    const fountainPlatformLength = BALLROOM_EXIT_Z - BALLROOM_FOUNTAIN_Z + 34;
    const fountainPlatformCenterZ =
      (BALLROOM_EXIT_Z + BALLROOM_FOUNTAIN_Z) / 2;
    const fountainPlatformWidth = 24;
    addBallroomPart(
      new THREE.BoxGeometry(
        fountainPlatformWidth,
        0.32,
        fountainPlatformLength
      ),
      ballroomFloorMaterial,
      0,
      0.08,
      fountainPlatformCenterZ
    );
    const fountainTileMaterials = [
      new THREE.MeshStandardMaterial({
        color: 0x8f3150, roughness: 0.34, metalness: 0.12
      }),
      new THREE.MeshStandardMaterial({
        color: 0xc18b53, roughness: 0.4, metalness: 0.18
      })
    ];
    for (let row = -9; row <= 9; row++) {
      for (let column = -3; column <= 3; column++) {
        if (Math.abs(column) === 1) continue;
        const tile = new THREE.Mesh(
          new THREE.BoxGeometry(3.25, 0.035, 3.25),
          fountainTileMaterials[(row + column + 20) % 2]
        );
        tile.position.set(
          column * 3.45,
          0.26,
          fountainPlatformCenterZ + row * 3.45
        );
        tile.receiveShadow = true;
        ballroomGroup.add(tile);
      }
    }
    addBallroomPart(
      new THREE.BoxGeometry(4.2, 0.045, fountainPlatformLength - 2),
      new THREE.MeshStandardMaterial({
        color: 0xb52b4d,
        roughness: 0.58,
        emissive: 0x350711,
        emissiveIntensity: 0.12
      }),
      0,
      0.29,
      fountainPlatformCenterZ
    );

    const fountainRailMat = new THREE.MeshStandardMaterial({
      color: 0xffd76a,
      metalness: 0.72,
      roughness: 0.22,
      emissive: 0x5a3308,
      emissiveIntensity: 0.18
    });
    [-1, 1].forEach((side) => {
      const railX = side * (fountainPlatformWidth / 2 - 0.45);
      addBallroomPart(
        new THREE.BoxGeometry(0.22, 1.25, fountainPlatformLength),
        fountainRailMat,
        railX,
        1.18,
        fountainPlatformCenterZ
      );
      addBallroomPart(
        new THREE.BoxGeometry(0.26, 0.18, fountainPlatformLength),
        fountainRailMat,
        railX,
        1.82,
        fountainPlatformCenterZ
      );
      for (
        let z = fountainPlatformCenterZ - fountainPlatformLength / 2 + 2.5;
        z <= fountainPlatformCenterZ + fountainPlatformLength / 2 - 2.5;
        z += 4.2
      ) {
        addBallroomPart(
          new THREE.CylinderGeometry(0.09, 0.09, 1.65, 8),
          fountainRailMat,
          railX,
          0.85,
          z
        );
      }
    });

    const exitBalconyGoldMat = new THREE.MeshStandardMaterial({
      color: 0xffd76a,
      metalness: 0.68,
      roughness: 0.24
    });
    const exitBalconyWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xf8ead1,
      roughness: 0.72
    });
    const exitPlanterMat = new THREE.MeshStandardMaterial({
      color: 0xc75d52,
      roughness: 0.76
    });
    const exitFlowerMat = new THREE.MeshStandardMaterial({
      color: 0xf472b6,
      roughness: 0.68
    });

    [-1, 1].forEach((side) => {
      const innerRailX = side * 7.25;
      const planterX = side * 5.15;
      const balconyStartZ = BALLROOM_BACK_Z + 3;
      const balconyEndZ = BALLROOM_FOUNTAIN_Z - 18;

      addBallroomPart(
        new THREE.BoxGeometry(0.12, 0.12, balconyStartZ - balconyEndZ),
        exitBalconyGoldMat,
        innerRailX,
        1.55,
        (balconyStartZ + balconyEndZ) / 2
      );
      addBallroomPart(
        new THREE.BoxGeometry(0.12, 0.12, balconyStartZ - balconyEndZ),
        exitBalconyWhiteMat,
        innerRailX,
        0.72,
        (balconyStartZ + balconyEndZ) / 2
      );

      for (
        let z = balconyStartZ;
        z >= balconyEndZ;
        z -= 8.5
      ) {
        if (
          planterX * planterX + (z - BALLROOM_FOUNTAIN_Z) ** 2 < 8.5 ** 2
        ) continue;
        addBallroomPart(
          new THREE.CylinderGeometry(0.09, 0.09, 1.8, 8),
          exitBalconyGoldMat,
          innerRailX,
          0.9,
          z
        );

        const planter = addBallroomPart(
          new THREE.CylinderGeometry(0.72, 0.58, 0.8, 18),
          exitPlanterMat,
          planterX,
          0.68,
          z
        );
        planter.castShadow = true;
        addBallroomPart(
          new THREE.CylinderGeometry(0.62, 0.62, 0.08, 18),
          new THREE.MeshStandardMaterial({ color: 0x765235, roughness: 0.95 }),
          planterX,
          1.12,
          z
        );

        for (let petal = 0; petal < 5; petal++) {
          const angle = petal * Math.PI * 2 / 5;
          addBallroomPart(
            new THREE.SphereGeometry(0.16, 8, 6),
            exitFlowerMat,
            planterX + Math.cos(angle) * 0.28,
            1.42,
            z + Math.sin(angle) * 0.28
          );
        }
        addBallroomPart(
          new THREE.SphereGeometry(0.08, 8, 6),
          new THREE.MeshStandardMaterial({ color: 0xffd447, roughness: 0.7 }),
          planterX,
          1.44,
          z
        );
      }
    });


    const tileGeometry = new THREE.BoxGeometry(6.45, 0.08, 6.2);
    const ballroomTileMaterials = [
      new THREE.MeshStandardMaterial({ color: 0x8f3150, roughness: 0.34, metalness: 0.12 }),
      new THREE.MeshStandardMaterial({ color: 0xc18b53, roughness: 0.4, metalness: 0.18 })
    ];
    for (let row = 0; row < 14; row++) {
      for (let column = 0; column < 8; column++) {
        const tile = new THREE.Mesh(tileGeometry, ballroomTileMaterials[(row + column) % 2]);
        tile.position.set(
          -23.6 + column * 6.75,
          0.035,
          BALLROOM_FRONT_Z - 4 - row * 6.7
        );
        ballroomGroup.add(tile);
      }
    }

    for (let i = 0; i < 5; i++) {
      const z = BALLROOM_FRONT_Z - 9 - i * 18;
      [-25.4, 25.4].forEach((x) => {
        addBallroomPart(new THREE.BoxGeometry(1.5, 24, 1.8), ballroomGoldMaterial, x, 12, z);
        const panel = new THREE.MeshStandardMaterial({
          color: i % 2 ? 0x2c7692 : 0x8c467d,
          emissive: i % 2 ? 0x12354a : 0x3d1537,
          roughness: 0.28
        });
        addBallroomPart(
          new THREE.BoxGeometry(0.16, 10, 7.2),
          panel, x < 0 ? -26.36 : 26.36, 14, z - 8
        );
        addBallroomPart(
          new THREE.BoxGeometry(0.22, 11, 0.4),
          ballroomTrimMaterial, x < 0 ? -26.2 : 26.2, 14, z - 8
        );
      });
    }

    for (let i = 0; i < 3; i++) {
      const z = BALLROOM_FRONT_Z - 17 - i * 32;
      addBallroomPart(new THREE.CylinderGeometry(0.1, 0.16, 4.2, 10), ballroomGoldMaterial, 0, 23.2, z);
      const chandelierRing = addBallroomPart(
        new THREE.TorusGeometry(2.6, 0.16, 10, 36),
        ballroomGoldMaterial, 0, 20.8, z
      );
      chandelierRing.rotation.x = Math.PI / 2;
      for (let lightIndex = 0; lightIndex < 8; lightIndex++) {
        const angle = (lightIndex / 8) * Math.PI * 2;
        addBallroomPart(
          new THREE.SphereGeometry(0.36, 12, 10),
          new THREE.MeshBasicMaterial({ color: 0xffe7a0 }),
          Math.cos(angle) * 2.6, 20.65, z + Math.sin(angle) * 2.6
        );
      }
      const chandelierLight = new THREE.PointLight(0xffca72, 1.5, 38);
      chandelierLight.position.set(0, 19.8, z);
      ballroomGroup.add(chandelierLight);
    }

    const ballroomSignCanvas = document.createElement('canvas');
    ballroomSignCanvas.width = 512;
    ballroomSignCanvas.height = 128;
    const ballroomSignContext = ballroomSignCanvas.getContext('2d');
    ballroomSignContext.fillStyle = '#4b1739';
    ballroomSignContext.fillRect(0, 0, 512, 128);
    ballroomSignContext.strokeStyle = '#ffd76a';
    ballroomSignContext.lineWidth = 10;
    ballroomSignContext.strokeRect(8, 8, 496, 112);
    ballroomSignContext.fillStyle = '#fff1b8';
    ballroomSignContext.font = 'bold 58px sans-serif';
    ballroomSignContext.textAlign = 'center';
    ballroomSignContext.textBaseline = 'middle';
    ballroomSignContext.fillText('文華舞廳', 256, 65);
    const ballroomSign = new THREE.Sprite(new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(ballroomSignCanvas),
      depthWrite: false,
      depthTest: false
    }));
    ballroomSign.position.set(0, 19, BALLROOM_BACK_Z + 1);
    ballroomSign.scale.set(16, 4, 1);
    ballroomSign.renderOrder = 10;
    ballroomSign.visible = false;
    ballroomGroup.add(ballroomSign);
    scene.add(ballroomGroup);

    const ballroomFountain = new THREE.Group();
    ballroomFountain.position.z = BALLROOM_FOUNTAIN_Z;
    const fountainStone = new THREE.MeshStandardMaterial({
      color: 0xf8ecd0,
      roughness: 0.38,
      metalness: 0.08
    });
    const fountainWater = new THREE.MeshStandardMaterial({
      color: 0x51c8e8, emissive: 0x087da0, emissiveIntensity: 0.48,
      transparent: true, opacity: 0.86, roughness: 0.2
    });
    const fountainGold = new THREE.MeshStandardMaterial({
      color: 0xffd76a,
      metalness: 0.72,
      roughness: 0.22,
      emissive: 0x5a3308,
      emissiveIntensity: 0.2
    });
    const fountainBasin = new THREE.Mesh(
      new THREE.CylinderGeometry(8.0, 8.6, 1.05, 40),
      fountainStone
    );
    fountainBasin.position.y = 0.5;
    ballroomFountain.add(fountainBasin);
    const fountainWaterSurface = new THREE.Mesh(
      new THREE.CircleGeometry(7.55, 40),
      fountainWater
    );
    fountainWaterSurface.rotation.x = -Math.PI / 2;
    fountainWaterSurface.position.y = 1.05;
    ballroomFountain.add(fountainWaterSurface);
    const fountainRim = new THREE.Mesh(
      new THREE.TorusGeometry(8.0, 0.36, 12, 48),
      fountainGold
    );
    fountainRim.rotation.x = Math.PI / 2;
    fountainRim.position.y = 1.05;
    ballroomFountain.add(fountainRim);
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI * 2 / 16;
      const jewel = new THREE.Mesh(
        new THREE.SphereGeometry(0.15, 10, 8),
        i % 2
          ? new THREE.MeshStandardMaterial({
              color: 0xffc857,
              emissive: 0xd97706,
              emissiveIntensity: 0.7,
              roughness: 0.25
            })
          : new THREE.MeshStandardMaterial({
              color: 0xf472b6,
              emissive: 0x831843,
              emissiveIntensity: 0.45,
              roughness: 0.3
            })
      );
      jewel.position.set(Math.cos(angle) * 8.05, 1.08, Math.sin(angle) * 8.05);
      ballroomFountain.add(jewel);
    }
    const fountainPedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.65, 2.25, 20),
      fountainStone
    );
    fountainPedestal.position.y = 2.05;
    ballroomFountain.add(fountainPedestal);
    const fountainUpperBowl = new THREE.Mesh(
      new THREE.CylinderGeometry(2.6, 1.75, 0.72, 32),
      fountainStone
    );
    fountainUpperBowl.position.y = 3.58;
    ballroomFountain.add(fountainUpperBowl);
    const fountainUpperWater = new THREE.Mesh(
      new THREE.CircleGeometry(2.28, 32),
      fountainWater
    );
    fountainUpperWater.rotation.x = -Math.PI / 2;
    fountainUpperWater.position.y = 3.95;
    ballroomFountain.add(fountainUpperWater);
    const fountainJet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.34, 2.35, 14),
      fountainWater
    );
    fountainJet.position.y = 5.05;
    ballroomFountain.add(fountainJet);
    const fountainTop = new THREE.Mesh(
      new THREE.SphereGeometry(0.62, 16, 14),
      fountainWater
    );
    fountainTop.position.y = 6.3;
    ballroomFountain.add(fountainTop);
    [-1, 1].forEach((side) => {
      const sideJet = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.18, 1.55, 10),
        fountainWater
      );
      sideJet.position.set(side * 1.95, 4.75, 0);
      sideJet.rotation.z = side * -0.48;
      ballroomFountain.add(sideJet);
    });
    const fountainCrown = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.12, 10, 28),
      fountainGold
    );
    fountainCrown.rotation.x = Math.PI / 2;
    fountainCrown.position.y = 6.75;
    ballroomFountain.add(fountainCrown);
    scene.add(ballroomFountain);

    const fountainSupporters = [];
    [
      [-9.5, -12, 0xef4444],
      [-9.5, -4, 0x2563eb],
      [-9.5, 4, 0xfacc15],
      [-9.5, 12, 0xf472b6],
      [-9.5, 20, 0x22c55e],
      [9.5, -12, 0x2563eb],
      [9.5, -4, 0xfacc15],
      [9.5, 4, 0xef4444],
      [9.5, 12, 0x22c55e],
      [9.5, 20, 0xf472b6],
      [-5.5, 24, 0x38bdf8],
      [5.5, 24, 0xf97316]
    ].forEach(([x, offsetZ, flagColor], index) => {
      const z = BALLROOM_FOUNTAIN_Z + offsetZ;
      const supporter = addPerson(x, z, 'supporter', index);
      supporter.rotation.y = x < 0 ? -Math.PI / 2 : Math.PI / 2;
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 2.5, 8),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 })
      );
      pole.position.set(x < 0 ? -0.5 : 0.5, 2.15, 0.02);
      pole.rotation.z = x < 0 ? -0.12 : 0.12;
      supporter.add(pole);
      const flag = new THREE.Mesh(
        new THREE.PlaneGeometry(1.05, 0.62),
        new THREE.MeshBasicMaterial({
          color: flagColor,
          side: THREE.DoubleSide
        })
      );
      flag.position.set(x < 0 ? -1.0 : 1.0, 3.15, 0.02);
      flag.rotation.z = x < 0 ? 0.18 : -0.18;
      supporter.add(flag);
      fountainSupporters.push({ supporter, flag, pole, phase: index * 0.58 });
    });

    const fountainSprayParticles = [];
    const fountainSprayGeometry = new THREE.SphereGeometry(0.075, 6, 5);
    const fountainSprayMaterial = new THREE.MeshBasicMaterial({
      color: 0x87dfff,
      transparent: true,
      opacity: 0.82,
      toneMapped: false
    });
    let fountainSprayTimer = 0;
    function updateFountainSpray(dt) {
      fountainSprayTimer -= dt;
      if (fountainSprayTimer <= 0) {
        fountainSprayTimer = 0.035;
        for (let i = 0; i < 5; i++) {
          const angle = Math.random() * Math.PI * 2;
          const spread = 0.12 + Math.random() * 0.65;
          const droplet = new THREE.Mesh(fountainSprayGeometry, fountainSprayMaterial);
          droplet.position.set(
            Math.cos(angle) * 0.18,
            6.45,
            BALLROOM_FOUNTAIN_Z + Math.sin(angle) * 0.18
          );
          droplet.scale.setScalar(0.7 + Math.random() * 0.8);
          scene.add(droplet);
          fountainSprayParticles.push({
            mesh: droplet,
            velocity: new THREE.Vector3(
              Math.cos(angle) * spread,
              7.2 + Math.random() * 4.2,
              Math.sin(angle) * spread
            ),
            life: 1.25 + Math.random() * 0.65,
            maxLife: 1.9
          });
        }
      }
      for (let i = fountainSprayParticles.length - 1; i >= 0; i--) {
        const droplet = fountainSprayParticles[i];
        droplet.life -= dt;
        droplet.velocity.y -= 11.5 * dt;
        droplet.mesh.position.addScaledVector(droplet.velocity, dt);
        if (droplet.life <= 0 || droplet.mesh.position.y < 0.72) {
          scene.remove(droplet.mesh);
          fountainSprayParticles.splice(i, 1);
        }
      }
    }

    function makeBallroomGuest(profile, idx) {
      const group = new THREE.Group();
      const podium = addBallroomPart(
        new THREE.CylinderGeometry(2.3, 2.55, 0.42, 28),
        new THREE.MeshStandardMaterial({ color: 0x3a233b, metalness: 0.32, roughness: 0.45 }),
        0, 0.21, 0, group
      );
      podium.receiveShadow = true;
      const marker = addBallroomPart(
        new THREE.TorusGeometry(2.2, 0.1, 8, 32),
        new THREE.MeshStandardMaterial({
          color: 0xffd76a, emissive: 0xa7670d, emissiveIntensity: 0.8,
          metalness: 0.45, roughness: 0.28
        }),
        0, 0.48, 0, group
      );
      marker.rotation.x = Math.PI / 2;

      const figure = new THREE.Group();
      group.add(figure);
      const danceArms = [];
      const danceLegs = [];
      let heldAccessory = null;
      let headBaseTilt = 0;
      const skinMaterial = new THREE.MeshStandardMaterial({ color: profile.kind === 'granny' ? 0xe8bb93 : 0xffd3ad, roughness: 0.8 });
      const robeMaterial = new THREE.MeshStandardMaterial({ color: profile.color, roughness: 0.68 });
      const hairMaterial = new THREE.MeshStandardMaterial({
        color: profile.kind === 'libai' ? 0x302b39 : profile.kind === 'taoyuanming' ? 0xf3eee0 : 0x35252a,
        roughness: 0.78
      });
      const silverHairMaterial = new THREE.MeshStandardMaterial({ color: 0xe5ddd0, roughness: 0.84 });
      const eyeMaterial = new THREE.MeshStandardMaterial({ color: 0x172033, roughness: 0.5 });
      const gold = new THREE.MeshStandardMaterial({ color: 0xffd76a, metalness: 0.5, roughness: 0.3 });
      const addDollPart = (geometry, material, x, y, z, scale) => {
        const part = new THREE.Mesh(geometry, material);
        part.position.set(x, y, z);
        if (scale) part.scale.set(scale[0], scale[1], scale[2]);
        part.castShadow = true;
        figure.add(part);
        return part;
      };

      addDollPart(new THREE.SphereGeometry(0.76, 18, 16), robeMaterial, 0, 1.38, 0, [1, 0.95, 0.82]);
      addDollPart(new THREE.CylinderGeometry(0.2, 0.24, 0.48, 12), skinMaterial, 0, 2.1, 0.48);
      const head = addDollPart(new THREE.SphereGeometry(0.82, 20, 18), skinMaterial, 0, 2.55, 0.05, [1, 1.05, 0.9]);
      addDollPart(new THREE.SphereGeometry(0.78, 20, 16), hairMaterial, 0, 3.08, -0.02, [1.02, 0.62, 0.95]);
      addDollPart(new THREE.SphereGeometry(0.48, 14, 10), hairMaterial, 0, 3.03, 0.62, [1.25, 0.38, 0.3]);
      [-0.36, 0, 0.36].forEach((x, index) => {
        const fringe = addDollPart(
          new THREE.SphereGeometry(0.24, 12, 10),
          hairMaterial,
          x,
          2.98,
          0.66,
          [1.2, 0.58, 0.55]
        );
        fringe.rotation.z = (index - 1) * 0.12;
      });
      [-1, 1].forEach((side) => {
        addDollPart(
          new THREE.SphereGeometry(0.24, 12, 10),
          profile.kind === 'granny' ? silverHairMaterial : hairMaterial,
          side * 0.68, 2.62, 0.42, [0.82, 1.35, 0.9]
        );
      });
      addDollPart(new THREE.SphereGeometry(0.11, 10, 8), eyeMaterial, -0.28, 2.62, 0.76);
      addDollPart(new THREE.SphereGeometry(0.11, 10, 8), eyeMaterial, 0.28, 2.62, 0.76);
      addDollPart(
        new THREE.SphereGeometry(0.13, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xe78e83 }),
        0, 2.38, 0.78
      );
      const smile = addDollPart(
        new THREE.TorusGeometry(0.22, 0.035, 6, 16, Math.PI),
        new THREE.MeshStandardMaterial({ color: 0x713f3f }),
        0, 2.22, 0.72
      );
      smile.rotation.z = Math.PI;
      addDollPart(new THREE.SphereGeometry(0.16, 12, 10), new THREE.MeshStandardMaterial({ color: 0xf49aaa }), -0.55, 2.36, 0.62, [1.3, 0.75, 0.35]);
      addDollPart(new THREE.SphereGeometry(0.16, 12, 10), new THREE.MeshStandardMaterial({ color: 0xf49aaa }), 0.55, 2.36, 0.62, [1.3, 0.75, 0.35]);

      [-1, 1].forEach((side) => {
        const arm = new THREE.Group();
        arm.position.set(side * 0.58, 1.68, 0.05);
        const upperArm = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 10), robeMaterial);
        upperArm.scale.set(0.78, 1.5, 0.82);
        upperArm.position.set(side * 0.12, -0.16, 0);
        upperArm.rotation.z = side * 0.36;
        arm.add(upperArm);
        const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.34, 10), robeMaterial);
        forearm.position.set(side * 0.25, -0.43, 0.04);
        forearm.rotation.z = side * 0.3;
        arm.add(forearm);
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), skinMaterial);
        hand.position.set(side * 0.31, -0.65, 0.08);
        arm.add(hand);
        [-1, 0, 1].forEach((finger) => {
          const fingertip = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), skinMaterial);
          fingertip.position.set(side * 0.31 + finger * 0.075, -0.76, 0.1);
          arm.add(fingertip);
        });
        figure.add(arm);
        danceArms.push(arm);

        const leg = new THREE.Group();
        leg.position.set(side * 0.34, 0.98, 0.04);
        const upperLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.38, 10), robeMaterial);
        upperLeg.position.y = -0.17;
        leg.add(upperLeg);
        const lowerLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.12, 0.28, 10), skinMaterial);
        lowerLeg.position.set(0, -0.45, 0.02);
        leg.add(lowerLeg);
        const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), gold);
        shoe.scale.set(1.2, 0.72, 1.45);
        shoe.position.set(0, -0.4, 0.16);
        leg.add(shoe);
        figure.add(leg);
        danceLegs.push(leg);
      });

      if (profile.kind === 'libai') {
        const cap = addDollPart(new THREE.SphereGeometry(0.6, 16, 12), hairMaterial, 0, 3.19, -0.08, [1.05, 0.55, 0.88]);
        cap.rotation.z = -0.18;
        addDollPart(new THREE.ConeGeometry(0.28, 0.58, 8), new THREE.MeshStandardMaterial({ color: 0xf4eee1 }), 0, 1.83, 0.66, [1, 1, 0.7]);
        const gourd = addDollPart(new THREE.SphereGeometry(0.35, 14, 12), new THREE.MeshStandardMaterial({ color: 0x8b4b2b }), -1.08, 1.48, 0.46, [0.76, 1.15, 0.76]);
        gourd.rotation.z = -0.28;
        heldAccessory = gourd;
        addDollPart(new THREE.CylinderGeometry(0.11, 0.16, 0.34, 10), new THREE.MeshStandardMaterial({ color: 0x8b4b2b }), -1.08, 1.87, 0.46);
        headBaseTilt = -0.15;
        head.rotation.z = headBaseTilt;
      } else if (profile.kind === 'sushi') {
        addDollPart(new THREE.CylinderGeometry(0.67, 0.7, 0.16, 20), hairMaterial, 0, 3.28, 0.02);
        addDollPart(new THREE.BoxGeometry(0.72, 0.12, 0.42), hairMaterial, 0, 3.34, 0.02);
        addDollPart(new THREE.CylinderGeometry(0.62, 0.75, 0.3, 18), gold, 0, 1.55, 0.95);
        [
          [-0.22, 1.76, 0.98], [0.12, 1.78, 1.02], [0.35, 1.73, 0.9]
        ].forEach(([x, y, z]) => {
          addDollPart(
            new THREE.BoxGeometry(0.32, 0.24, 0.3),
            new THREE.MeshStandardMaterial({ color: 0x9b4b36, roughness: 0.54 }),
            x, y, z
          );
        });
      } else if (profile.kind === 'taoyuanming') {
        const nightcap = addDollPart(new THREE.ConeGeometry(0.43, 1.0, 12), new THREE.MeshStandardMaterial({ color: 0xeaf3e7 }), 0, 3.38, -0.02);
        nightcap.rotation.z = -0.35;
        addDollPart(new THREE.SphereGeometry(0.18, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffe9a8 }), -0.27, 3.82, -0.02);
        addDollPart(new THREE.BoxGeometry(0.12, 0.9, 0.04), new THREE.MeshStandardMaterial({ color: 0xe9d8a6 }), -0.34, 1.1, 0.63);
        addDollPart(new THREE.BoxGeometry(0.12, 0.9, 0.04), new THREE.MeshStandardMaterial({ color: 0xe9d8a6 }), 0.34, 1.1, 0.63);
      } else {
        const scarf = addDollPart(new THREE.SphereGeometry(0.73, 16, 12), new THREE.MeshStandardMaterial({ color: 0x7b2c52 }), 0, 3.0, -0.02, [1.08, 0.52, 0.92]);
        scarf.rotation.z = 0.1;
        addDollPart(new THREE.SphereGeometry(0.22, 12, 10), skinMaterial, 0, 2.43, 0.86, [1.25, 0.85, 0.72]);
        const fan = addDollPart(new THREE.SphereGeometry(0.6, 14, 12), new THREE.MeshStandardMaterial({ color: 0xffd76a }), 1.12, 1.7, 0.58, [1, 0.82, 0.14]);
        fan.rotation.z = -0.28;
        heldAccessory = fan;
      }

      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 384;
      labelCanvas.height = 88;
      const labelContext = labelCanvas.getContext('2d');
      labelContext.fillStyle = 'rgba(42,18,43,0.94)';
      labelContext.fillRect(6, 6, 372, 76);
      labelContext.strokeStyle = '#ffd76a';
      labelContext.lineWidth = 5;
      labelContext.strokeRect(8, 8, 368, 72);
      labelContext.fillStyle = '#fff4d1';
      labelContext.font = 'bold 34px sans-serif';
      labelContext.textAlign = 'center';
      labelContext.textBaseline = 'middle';
      labelContext.fillText(profile.name, 192, 44);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(labelCanvas),
        depthWrite: false
      }));
      label.position.set(0, 4.5, 0);
      label.scale.set(7, 1.6, 1);
      group.add(label);
      group.position.set(profile.x, 0, profile.z);
      scene.add(group);
      return {
        idx, name: profile.name, persona: profile.persona, kind: profile.kind, x: profile.x, z: profile.z,
        radius: 3.2, questions: profile.questions, questionIndex: 0,
        correctQuestions: new Array(profile.questions.length).fill(false),
        answeredQuestions: new Array(profile.questions.length).fill(false),
        wrongQuestions: new Array(profile.questions.length).fill(false),
        started: false, retryMode: false, stamped: false, answered: false, introSpoken: false, funnyLine: profile.funnyLine,
        mesh: group, figure, marker, danceArms, danceLegs, head,
        headBaseTilt, heldAccessory, dancePhase: idx * 1.1
      };
    }

    const ballroomGuests = BALLROOM_GUEST_PROFILES.map(makeBallroomGuest);

    function makeBallroomDancer(index, x, z, color, role, facing, phase) {
      const group = new THREE.Group();
      const clothes = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
      const skin = new THREE.MeshStandardMaterial({ color: 0xffd0ab, roughness: 0.8 });
      const gold = new THREE.MeshStandardMaterial({ color: 0xffd76a, metalness: 0.5, roughness: 0.3 });
      const hair = new THREE.MeshStandardMaterial({ color: role === 'princess' ? 0x55352d : 0x332735, roughness: 0.78 });
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.48, 14, 12), skin);
      head.position.y = 2.2;
      group.add(head);

      if (role === 'princess') {
        const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.78, 1.55, 16), clothes);
        skirt.position.y = 1.03;
        group.add(skirt);
        const bodice = new THREE.Mesh(new THREE.SphereGeometry(0.39, 12, 10), clothes);
        bodice.scale.set(0.9, 1.1, 0.7);
        bodice.position.y = 1.72;
        group.add(bodice);
        const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 12), hair);
        hairCap.scale.set(1.08, 0.48, 0.92);
        hairCap.position.set(0, 2.48, -0.04);
        group.add(hairCap);
        [-1, 1].forEach((side) => {
          const braid = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), hair);
          braid.position.set(side * 0.44, 2.05, -0.02);
          group.add(braid);
          const crownPoint = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.32, 6), gold);
          crownPoint.position.set(side * 0.18, 2.85, 0.02);
          group.add(crownPoint);
        });
        const crownBand = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.055, 6, 16), gold);
        crownBand.position.set(0, 2.61, 0.02);
        group.add(crownBand);
      } else {
        const cape = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.3, 0.14), hair);
        cape.position.set(0, 1.32, -0.42);
        group.add(cape);
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.56, 14, 12), clothes);
        body.scale.set(0.82, 1.25, 0.7);
        body.position.y = 1.3;
        group.add(body);
        const belt = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.72), gold);
        belt.position.set(0, 1.12, 0.08);
        group.add(belt);
        const crownBand = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.13, 8), gold);
        crownBand.position.y = 2.62;
        group.add(crownBand);
        [-1, 0, 1].forEach((point) => {
          const crownPoint = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.28, 6), gold);
          crownPoint.position.set(point * 0.2, 2.81, 0);
          group.add(crownPoint);
        });
        const fringe = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), hair);
        fringe.scale.set(1, 0.3, 0.8);
        fringe.position.set(0, 2.52, 0.12);
        group.add(fringe);
      }

      const legs = [-1, 1].map((side) => {
        const leg = new THREE.Mesh(
          new THREE.CylinderGeometry(0.14, 0.18, 0.62, 10),
          role === 'princess' ? skin : clothes
        );
        leg.position.set(side * 0.22, 0.34, 0);
        group.add(leg);
        const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), gold);
        shoe.scale.set(1.2, 0.65, 1.5);
        shoe.position.set(side * 0.22, 0.07, 0.14);
        group.add(shoe);
        return leg;
      });
      const arms = [-1, 1].map((side) => {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.4, 1.72, 0.03);
        const arm = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), clothes);
        arm.scale.set(0.8, 2.1, 0.8);
        arm.position.y = -0.35;
        pivot.add(arm);
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), skin);
        hand.position.y = -0.69;
        pivot.add(hand);
        group.add(pivot);
        return pivot;
      });
      group.position.set(x, 0, z);
      group.rotation.y = facing;
      scene.add(group);
      return { group, arms, legs, phase, baseRotation: facing, partnerIndex: index };
    }

    const dancerColors = [0xd94a6a, 0x7544a0, 0xe2a43b, 0x4583c4, 0xb44572, 0x9f3546];
    const ballroomDancers = [];
    const ballroomDanceRows = [
      { z: BALLROOM_FRONT_Z - 13, centers: [-21, 21] },
      { z: BALLROOM_FRONT_Z - 32, centers: [-21, -9, 9, 21] },
      { z: BALLROOM_FRONT_Z - 53, centers: [-21, -9, 9, 21] },
      { z: BALLROOM_FRONT_Z - 74, centers: [-21, 21] }
    ];
    let dancerPairIndex = 0;
    ballroomDanceRows.forEach(({ z, centers }) => {
      centers.forEach((centerX) => {
        const princessOnLeft = dancerPairIndex % 2 === 0;
        const princessX = centerX + (princessOnLeft ? -1.8 : 1.8);
        const princeX = centerX + (princessOnLeft ? 1.8 : -1.8);
        const phase = dancerPairIndex * 0.46;
        ballroomDancers.push(makeBallroomDancer(
          dancerPairIndex * 2,
          princessX,
          z,
          dancerColors[dancerPairIndex % dancerColors.length],
          'princess',
          princessOnLeft ? Math.PI / 2 : -Math.PI / 2,
          phase
        ));
        ballroomDancers.push(makeBallroomDancer(
          dancerPairIndex * 2 + 1,
          princeX,
          z,
          dancerColors[(dancerPairIndex + 2) % dancerColors.length],
          'prince',
          princessOnLeft ? -Math.PI / 2 : Math.PI / 2,
          phase + 0.35
        ));
        dancerPairIndex++;
      });
    });

    // 有包圍車身與明確前後方向的卡丁車
    const kart = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({ color: 0xdc2345, metalness: 0.58, roughness: 0.24 });
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.72, 3.15), paint);
    chassis.position.y = 0.62;
    kart.add(chassis);

    const underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.8, 2.7),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.set(0, 0.08, 0.05);
    kart.add(underglow);
    const kartGlow = new THREE.PointLight(0x22d3ee, 1.2, 5);
    kartGlow.position.set(0, 0.25, 0.05);
    kart.add(kartGlow);

    const sidePodMat = new THREE.MeshStandardMaterial({
      color: 0x991b35,
      metalness: 0.48,
      roughness: 0.3
    });
    const neonMat = new THREE.MeshStandardMaterial({
      color: 0x67e8f9,
      emissive: 0x0891b2,
      emissiveIntensity: 1.5,
      metalness: 0.25,
      roughness: 0.24
    });
    [-1, 1].forEach((side) => {
      const sidePod = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 1.65), sidePodMat);
      sidePod.position.set(side * 0.96, 0.57, 0.12);
      kart.add(sidePod);

      const sideStripe = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.07, 1.22), neonMat);
      sideStripe.position.set(side * 1.135, 0.62, 0.1);
      kart.add(sideStripe);
    });

    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(1.45, 0.32, 1.25),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.25, roughness: 0.3 })
    );
    nose.position.set(0, 0.95, -0.82);
    kart.add(nose);
    const bumper = new THREE.Mesh(
      new THREE.BoxGeometry(2.15, 0.2, 0.28),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.65, roughness: 0.25 })
    );
    bumper.position.set(0, 0.35, -1.68);
    kart.add(bumper);

    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88 });
    const hubMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.78, roughness: 0.24 });
    [-1, 1].forEach((side) => {
      [-1, 1].forEach((axle) => {
        const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.34, 20), tireMat);
        tire.rotation.z = Math.PI / 2;
        tire.position.set(side * 1.08, 0.43, axle * 1.03);
        kart.add(tire);
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.37, 16), hubMat);
        hub.rotation.z = Math.PI / 2;
        hub.position.copy(tire.position);
        kart.add(hub);

        const rimGlow = new THREE.Mesh(
          new THREE.TorusGeometry(0.29, 0.035, 8, 24),
          neonMat
        );
        rimGlow.rotation.y = Math.PI / 2;
        rimGlow.position.set(side * 1.26, 0.43, axle * 1.03);
        kart.add(rimGlow);
      });
    });

    const seat = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 0.92, 0.62),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 })
    );
    seat.position.set(0, 0.96, 0.56);
    kart.add(seat);
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, 0.46), paint);
    spoiler.position.set(0, 1.4, 1.48);
    kart.add(spoiler);
    [-1, 1].forEach((side) => {
      const support = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.38, 0.14), hubMat);
      support.position.set(side * 0.6, 1.2, 1.43);
      kart.add(support);

      const endPlate = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.4), neonMat);
      endPlate.position.set(side * 0.96, 1.4, 1.48);
      kart.add(endPlate);
    });
    const spoilerStripe = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.035, 0.06), neonMat);
    spoilerStripe.position.set(0, 1.49, 1.48);
    kart.add(spoilerStripe);

    const exhaustMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 1.7,
      metalness: 0.3,
      roughness: 0.28
    });
    [-0.58, 0.58].forEach((side) => {
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.42, 16), hubMat);
      exhaust.rotation.x = Math.PI / 2;
      exhaust.position.set(side, 0.48, 1.72);
      kart.add(exhaust);

      const exhaustCore = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.12, 0.035, 16), exhaustMat);
      exhaustCore.rotation.x = Math.PI / 2;
      exhaustCore.position.set(side, 0.48, 1.94);
      kart.add(exhaustCore);
    });
    [-0.62, 0.62].forEach((x) => {
      const lens = new THREE.Mesh(
        new THREE.SphereGeometry(0.19, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xfff7cc, emissive: 0xffd166, emissiveIntensity: 1.2 })
      );
      lens.position.set(x, 0.77, -1.58);
      kart.add(lens);
    });

    const headlightSpots = [];
    const headlightBeams = [];
    [-0.62, 0.62].forEach((x) => {
      const target = new THREE.Object3D();
      target.position.set(x * 1.25, 0.05, -16);
      kart.add(target);
      const spot = new THREE.SpotLight(0xffe6a3, 0, 34, Math.PI / 7, 0.7, 1.5);
      spot.position.set(x, 0.72, -1.48);
      spot.target = target;
      kart.add(spot);
      headlightSpots.push(spot);

      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(2.3, 0.08, 13, 24, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xffe6a3, transparent: true, opacity: 0.055, side: THREE.DoubleSide, depthWrite: false })
      );
      beam.rotation.x = -Math.PI / 2;
      beam.position.set(x, 0.22, -8);
      beam.visible = false;
      kart.add(beam);
      headlightBeams.push(beam);
    });
    let headlightsOn = false;

    function makeDriver(character) {
      const driver = new THREE.Group();
      const skin = new THREE.MeshStandardMaterial({ color: 0xffd3ad, roughness: 0.8 });
      const shirtColor = character === 'mario' ? 0x2563eb : character === 'shyguy' ? 0xef4444 : 0x7c3aed;
      const hatColor = character === 'mario' ? 0xdc2626 : character === 'shyguy' ? 0xf97316 : 0x6d28d9;
      const shirt = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.72 });
      const hatMat = new THREE.MeshStandardMaterial({ color: hatColor, roughness: 0.7 });

      const torso = new THREE.Mesh(new THREE.SphereGeometry(0.92, 18, 16), shirt);
      torso.scale.set(1.0, 0.95, 0.72);
      torso.position.y = 1.0;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.94, 20, 16), skin);
      head.scale.set(1, 1, 0.9);
      head.position.y = 2.08;
      driver.add(torso, head);

      [-0.79, 0.79].forEach((x) => {
        const arm = new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 12), shirt);
        arm.scale.set(0.74, 1.0, 0.8);
        arm.position.set(x, 1.22, -0.12);
        driver.add(arm);
        const glove = new THREE.Mesh(
          new THREE.SphereGeometry(0.26, 12, 10),
          new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.78 })
        );
        glove.position.set(x * 1.14, 1.13, -0.35);
        driver.add(glove);
      });

      if (character === 'mario') {
        [-1, 1].forEach((side) => {
          const strap = new THREE.Mesh(
            new THREE.BoxGeometry(0.2, 0.78, 0.1),
            new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.72 })
          );
          strap.position.set(side * 0.38, 1.36, 0.63);
          driver.add(strap);
          const button = new THREE.Mesh(
            new THREE.SphereGeometry(0.12, 10, 8),
            new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.25 })
          );
          button.position.set(side * 0.38, 1.72, 0.7);
          driver.add(button);
        });
        const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), hatMat);
        cap.scale.set(1.05, 0.48, 0.95);
        cap.position.set(0, 2.75, 0.02);
        const brim = new THREE.Mesh(new THREE.SphereGeometry(0.75, 18, 12), hatMat);
        brim.scale.set(1.15, 0.15, 0.62);
        brim.position.set(0, 2.62, -0.58);
        driver.add(cap, brim);
      } else if (character === 'shyguy') {
        const hood = new THREE.Mesh(new THREE.SphereGeometry(1.05, 18, 16), hatMat);
        hood.scale.set(1.08, 1.0, 0.95);
        hood.position.y = 2.18;
        const hoodSeam = new THREE.Mesh(
          new THREE.TorusGeometry(0.68, 0.075, 8, 24),
          new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.7 })
        );
        hoodSeam.position.set(0, 2.12, 1.0);
        driver.add(hoodSeam);
        const mask = new THREE.Mesh(
          new THREE.SphereGeometry(0.7, 18, 14),
          new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 })
        );
        mask.scale.set(0.9, 1.0, 0.24);
        mask.position.set(0, 2.1, -0.82);
        driver.add(hood, mask);
      } else {
        const capProfile = [
          new THREE.Vector2(0.78, 0),
          new THREE.Vector2(0.86, 0.12),
          new THREE.Vector2(0.82, 0.26),
          new THREE.Vector2(0.7, 0.43),
          new THREE.Vector2(0.55, 0.65),
          new THREE.Vector2(0.41, 0.88),
          new THREE.Vector2(0.3, 1.1),
          new THREE.Vector2(0.18, 1.29),
          new THREE.Vector2(0, 1.38)
        ];
        const cap = new THREE.Mesh(new THREE.LatheGeometry(capProfile, 24), hatMat);
        cap.position.set(0, 2.42, 0.02);
        cap.rotation.z = -0.16;
        const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 0.98, 0.14, 24), hatMat);
        brim.position.set(0, 2.48, 0.02);
        driver.add(cap, brim);

        const badge = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 16, 12),
          new THREE.MeshStandardMaterial({ color: 0xfff7ed, roughness: 0.55 })
        );
        badge.scale.set(1, 1.05, 0.22);
        badge.position.set(0, 2.99, 0.62);
        driver.add(badge);

        const emblemMat = new THREE.MeshStandardMaterial({ color: 0x6d28d9, roughness: 0.65 });
        const emblemPoints = [
          new THREE.Vector3(-0.15, 3.12, 0.69),
          new THREE.Vector3(-0.08, 2.87, 0.69),
          new THREE.Vector3(0, 3.05, 0.69),
          new THREE.Vector3(0.08, 2.87, 0.69),
          new THREE.Vector3(0.15, 3.12, 0.69)
        ];
        for (let i = 0; i < emblemPoints.length - 1; i++) {
          const start = emblemPoints[i];
          const end = emblemPoints[i + 1];
          const direction = end.clone().sub(start);
          const stroke = new THREE.Mesh(
            new THREE.CylinderGeometry(0.035, 0.035, direction.length(), 8),
            emblemMat
          );
          stroke.position.copy(start).add(end).multiplyScalar(0.5);
          stroke.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
          driver.add(stroke);
        }
      }

      driver.scale.setScalar(0.56);
      driver.position.set(0, 0.78, 0.05);
      return driver;
    }

    let driver = makeDriver('mario');
    kart.add(driver);
    kart.position.set(0, 0, START_Z);
    scene.add(kart);

    // 彩帶與煙火粒子
    const particles = [];
    const fireworkColors = [0xff1744, 0xff9100, 0xffea00, 0x00e676, 0x00b0ff, 0xd500f9, 0xffffff];
    const fireworkGeometry = new THREE.SphereGeometry(0.62, 10, 8);
    const fireworkMaterials = new Map(
      fireworkColors.map((color) => [color, new THREE.MeshBasicMaterial({ color })])
    );
    let fireworkColorIndex = 0;
    function spawnConfetti(origin, count = 45) {
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(0.28, 0.28, 0.1),
          new THREE.MeshBasicMaterial({ color: rainbowColors[i % rainbowColors.length] })
        );
        m.position.copy(origin);
        scene.add(m);
        particles.push({
          mesh: m,
          vel: new THREE.Vector3((Math.random() - 0.5) * 14, 5 + Math.random() * 10, (Math.random() - 0.5) * 14),
          life: 1.6
        });
      }
    }
    function spawnFirework() {
      sfx.firework();
      const center = new THREE.Vector3((Math.random() - 0.5) * 30, 30 + Math.random() * 12, CASTLE_Z - 22);
      const mainColor = fireworkColors[fireworkColorIndex % (fireworkColors.length - 1)];
      const accentColor = fireworkColors[(fireworkColorIndex + 3) % (fireworkColors.length - 1)];
      fireworkColorIndex++;
      for (let i = 0; i < 132; i++) {
        const color = i % 5 === 0 ? 0xffffff : (Math.random() < 0.72 ? mainColor : accentColor);
        const m = new THREE.Mesh(fireworkGeometry, fireworkMaterials.get(color));
        const baseScale = 1.1 + Math.random() * 0.9;
        m.scale.setScalar(baseScale);
        m.position.copy(center);
        scene.add(m);
        const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
          .normalize()
          .multiplyScalar(20 + Math.random() * 17);
        const life = 1.7 + Math.random() * 0.5;
        particles.push({ mesh: m, vel: dir, life, maxLife: life, baseScale });
      }
    }

    const exhaustParticles = [];
    const exhaustGeometry = new THREE.SphereGeometry(0.24, 8, 6);
    let exhaustEmissionTimer = 0;
    function emitExhaustPuffs() {
      const rearDirection = new THREE.Vector3(0, 0, 1).applyQuaternion(kart.quaternion).normalize();
      const forwardDirection = rearDirection.clone().negate();
      [-0.58, 0.58].forEach((side) => {
        const position = kart.localToWorld(new THREE.Vector3(side, 0.48, 2.02));
        const material = new THREE.MeshBasicMaterial({
          color: 0xcbd5e1,
          transparent: true,
          opacity: 0.42,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(exhaustGeometry, material);
        const baseScale = 0.55 + Math.random() * 0.25;
        mesh.position.copy(position);
        mesh.scale.setScalar(baseScale);
        scene.add(mesh);

        const velocity = forwardDirection.clone()
          .multiplyScalar(kartSpeed * 0.22)
          .addScaledVector(rearDirection, kartSpeed * 0.12 + 0.9)
          .add(new THREE.Vector3(
            (Math.random() - 0.5) * 0.55,
            0.35 + Math.random() * 0.3,
            (Math.random() - 0.5) * 0.4
          ));
        const life = 0.75 + Math.random() * 0.3;
        exhaustParticles.push({ mesh, velocity, life, maxLife: life, baseScale });
      });
    }

    function updateExhaustPuffs(dt) {
      if ((mode === 'race' || mode === 'tunnel' || mode === 'ballroomEntry' || mode === 'ballroom') && kartSpeed > 0.5) {
        exhaustEmissionTimer -= dt;
        if (exhaustEmissionTimer <= 0) {
          emitExhaustPuffs();
          exhaustEmissionTimer = Math.max(0.11, 0.2 - Math.min(kartSpeed, 30) * 0.0025);
        }
      } else {
        exhaustEmissionTimer = 0;
      }

      for (let i = exhaustParticles.length - 1; i >= 0; i--) {
        const puff = exhaustParticles[i];
        puff.life -= dt;
        puff.mesh.position.addScaledVector(puff.velocity, dt);
        puff.velocity.multiplyScalar(Math.pow(0.55, dt));
        const lifeRatio = Math.max(0, puff.life / puff.maxLife);
        const growth = 1.25 - lifeRatio * 0.25;
        puff.mesh.scale.setScalar(puff.baseScale * growth);
        puff.mesh.material.opacity = 0.42 * lifeRatio;
        if (puff.life <= 0) {
          scene.remove(puff.mesh);
          puff.mesh.material.dispose();
          exhaustParticles.splice(i, 1);
        }
      }
    }

    // ================= 狀態管理 =================
    let selectedChar = 'mario';
    let selectedDiff = 'easy';
    const DIFFICULTY_LEVELS = { easy: '易', normal: '中', hard: '難' };
    let currentQuestions = [];
    let activeHintText = '';
    let mode = 'select'; // select | map | race | tunnel | quiz | finish | ballroomEntry | ballroom
    let mapZoom = 1.0;
    let mapTarget = new THREE.Vector3(0, 0, -40);
    let mapSectionIndex = 0;
    let currentHostIndex = 0;
    let correctCount = 0;
    let finishedGoal = false;
    let finishSequenceStarted = false;
    let finishChallengeType = null;
    let finishChallengeQuestions = [];
    let finishChallengeIndex = 0;
    let finishQuestionCorrect = false;
    let finishGuard = null;
    let finishGuardRunning = false;
    let finishGuardPath = [];
    let gateOpen = false;
    let fireworksContinuous = false;
    let fireworksRemaining = 0;
    let tunnelCompleted = false;
    let ballroomEntryPending = false;
    let ballroomStarted = false;
    let ballroomExitUnlocked = false;
    let ballroomCorrectCount = 0;
    let activeBallroomGuest = null;
    let ballroomGuestCooldown = 0;
    let ballroomQuestionAnswered = false;
    let ballroomQuestionCorrect = false;
    let ballroomChallengeFailed = false;
    let activeBallroomEliminatedOptions = new Set();
    let fireworkTimer = 0;

    let kartSpeed = 0;
    let kartYaw = 0;
    const keys = {};

    const selectScreen = document.getElementById('select-screen');
    const mapHud = document.getElementById('map-hud');
    const raceHud = document.getElementById('race-hud');
    const quizModal = document.getElementById('quiz-modal');

    let previousRunQuestionSet = [];
    function selectQuestionsForRun() {
      const level = DIFFICULTY_LEVELS[selectedDiff];
      const pool = QUESTION_BANK.filter((question) => question.difficulty === level);
      if (pool.length < 15) {
        throw new Error(`題庫「${level}」不足 15 題，目前只有 ${pool.length} 題。`);
      }
      const shuffled = pool.slice();
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const selectedQuestions = shuffled.slice(0, 10);
      if (previousRunQuestionSet.length === selectedQuestions.length &&
          selectedQuestions.every((question) => previousRunQuestionSet.includes(question))) {
        const replacement = pool.find((question) =>
          !selectedQuestions.includes(question) && !previousRunQuestionSet.includes(question)
        );
        if (!replacement) throw new Error(`題庫「${level}」沒有可用的新題目。`);
        const replaceIndex = Math.floor(Math.random() * selectedQuestions.length);
        selectedQuestions[replaceIndex] = replacement;
      }
      previousRunQuestionSet = selectedQuestions.slice();
      return selectedQuestions;
    }

    // 選角與難度事件
    document.querySelectorAll('#char-cards .card').forEach((card) => {
      card.addEventListener('click', () => {
        sfx.click();
        document.querySelectorAll('#char-cards .card').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        selectedChar = card.dataset.char;
      });
    });
    document.querySelectorAll('#diff-cards .card').forEach((card) => {
      card.addEventListener('click', () => {
        sfx.click();
        document.querySelectorAll('#diff-cards .card').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        selectedDiff = card.dataset.diff;
      });
    });

    const SECTIONS = [
      { title: '01・起跑迎賓大道', desc: '兩側紅白護欄與中央奇諾比奧障礙，考驗閃躲與起步。', z: -20 },
      { title: '02・奇諾比奧迷陣', desc: '5 隻實體碰撞奇諾比奧會快速左右巡邏，切勿硬闖。', z: -65 },
      { title: '03・國文挑戰隧道', desc: '庫巴、公主、猴子、烏龜輪流提問，每隔 15 步一位，共 10 題。', z: (TUNNEL_START_Z + TUNNEL_END_Z) / 2 },
      { title: '04・七彩彩虹路段', desc: '完成隧道 10 題後駛出，沿彩虹跑道衝刺。', z: (RAINBOW_START_Z + FINISH_RED_LINE_Z) / 2 },
      { title: '05・城堡終點紅線', desc: '保留賽車關卡的城門評分與補答流程，通過後開入文華舞廳。', z: FINISH_RED_LINE_Z },
      { title: '06・文華舞廳', desc: '尋找賓客答題，集滿愛心舞帖後抵達噴水池即可通關。', z: BALLROOM_CENTER_Z }
    ];

    document.getElementById('to-map-btn').addEventListener('click', () => {
      sfx.click();
      selectScreen.classList.remove('active');
      mapHud.classList.add('active');
      mode = 'map';
      const spec = CHAR_SPECS[selectedChar];
      kart.position.set(0, 0, START_Z);
      kartYaw = 0;
      kart.rotation.y = 0;
      kartSpeed = 0;
      kart.remove(driver);
      driver = makeDriver(selectedChar);
      kart.add(driver);
      document.getElementById('player-dialogue').classList.remove('active');
      mapZoom = 1;
      mapSectionIndex = 0;
      document.querySelectorAll('.map-btn[data-sec]').forEach((btn, index) => {
        btn.classList.toggle('active', index === 0);
      });
      mapTarget.set(kart.position.x, 0, kart.position.z);
      document.getElementById('sec-title').textContent = SECTIONS[0].title;
      document.getElementById('sec-desc').textContent = SECTIONS[0].desc;
      chassis.material.color.setHex(spec.color);
      document.getElementById('map-summary').textContent = `車手：${spec.name}｜難度：${DIFF_SPECS[selectedDiff].name}`;
    });

    document.querySelectorAll('.map-btn[data-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sfx.click();
        document.querySelectorAll('.map-btn[data-sec]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const idx = Number(btn.dataset.sec);
        mapSectionIndex = idx;
        mapTarget.set(0, 0, SECTIONS[idx].z);
        document.getElementById('sec-title').textContent = SECTIONS[idx].title;
        document.getElementById('sec-desc').textContent = SECTIONS[idx].desc;
      });
    });
    document.getElementById('zoom-in').addEventListener('click', () => { mapZoom = Math.max(0.6, mapZoom - 0.15); });
    document.getElementById('zoom-out').addEventListener('click', () => { mapZoom = Math.min(1.8, mapZoom + 0.15); });

    function resetRun() {
      document.getElementById('player-dialogue').classList.remove('active');
      kart.position.set(0, 0, START_Z);
      kartYaw = 0;
      kartSpeed = 0;
      exhaustEmissionTimer = 0;
      currentHostIndex = 0;
      currentQuestions = selectQuestionsForRun();
      correctCount = 0;
      finishedGoal = false;
      finishSequenceStarted = false;
      finishChallengeType = null;
      finishChallengeQuestions = [];
      finishChallengeIndex = 0;
      finishQuestionCorrect = false;
      finishGuardRunning = false;
      finishGuardPath = [];
      if (finishGuard) finishGuard.mesh.visible = false;
      gateOpen = false;
      castleGateDoors.forEach((door) => { door.mesh.position.x = door.closedX; });
      windowMat.emissiveIntensity = 1.35;
      castleGlow.intensity = 1.6;
      fireworksContinuous = false;
      fireworksRemaining = 0;
      sfx.stopFireworkSounds();
      tunnelCompleted = false;
      ballroomEntryPending = false;
      ballroomStarted = false;
      ballroomExitUnlocked = false;
      ballroomCorrectCount = 0;
      ballroomBackDoors.forEach((door) => { door.mesh.position.x = door.closedX; });
      activeBallroomGuest = null;
      ballroomGuestCooldown = 0;
      ballroomQuestionAnswered = false;
      ballroomQuestionCorrect = false;
      ballroomChallengeFailed = false;
      activeBallroomEliminatedOptions = new Set();
      ballroomGuests.forEach((guest) => {
        guest.answered = false;
        guest.introSpoken = false;
        guest.questionIndex = 0;
        guest.stamped = false;
        guest.correctQuestions.fill(false);
        guest.answeredQuestions.fill(false);
        guest.wrongQuestions.fill(false);
        guest.started = false;
        guest.retryMode = false;
        guest.marker.visible = true;
      });
      castleSideGuards.forEach((guard, i) => {
        const side = i === 0 ? -1 : 1;
        guard.mesh.visible = true;
        guard.mesh.position.set(side * 6.8, 0, CASTLE_Z + 12.8);
        guard.mesh.scale.setScalar(1.45);
        guard.mesh.rotation.y = side * -0.28;
      });
      fireworkTimer = 0;
      hosts.forEach((h) => { h.answered = false; });
    }

    document.getElementById('start-race-btn').addEventListener('click', () => {
      stopHostSpeech();
      sfx.tunnelIn();
      resetRun();
      kart.remove(driver);
      driver = makeDriver(selectedChar);
      kart.add(driver);
      setHeadlights(false);
      mapHud.classList.remove('active');
      raceHud.classList.add('active');
      mode = 'race';
      sfx.setMusicScene('race');
      updateHud();
      showPlayerDialogue(CHAR_SPECS[selectedChar].intro);
    });

    function setHeadlights(enabled) {
      headlightsOn = enabled;
      headlightSpots.forEach((light) => { light.intensity = enabled ? 10 : 0; });
      headlightBeams.forEach((beam) => { beam.visible = enabled; });
    }

    function enterTunnel() {
      if (mode !== 'race') return;
      sfx.tunnelIn();
      setHeadlights(true);
      mode = 'tunnel';
      kart.position.set(0, 0, TUNNEL_START_Z - 2);
      kartYaw = 0;
      kartSpeed = 4;
      updateHud();
    }

    document.getElementById('enter-tunnel-btn').addEventListener('click', enterTunnel);
    document.getElementById('mute-btn').addEventListener('click', (e) => {
      sfx.muted = !sfx.muted;
      if (sfx.muted) {
        stopHostSpeech();
        sfx.stopMusic();
        sfx.stopFireworkSounds();
      } else {
        sfx.ensure();
      }
      e.target.textContent = sfx.muted ? '聲音：關' : '聲音：開';
    });
    document.getElementById('back-select-btn').addEventListener('click', () => {
      sfx.click();
      sfx.setEngine(0, false);
      stopHostSpeech();
      quizModal.classList.remove('active');
      raceHud.classList.remove('active');
      mapHud.classList.remove('active');
      playerDialogue.classList.remove('active');
      selectScreen.classList.add('active');
      mode = 'select';
      sfx.setMusicScene('menu');
    });

    window.addEventListener('keydown', (e) => {
      keys[e.key.toLowerCase()] = true;
      if (mode === 'race' || mode === 'tunnel' || mode === 'ballroomEntry' || mode === 'ballroom') {
        if (e.key.startsWith('Arrow')) e.preventDefault();
      }
      if (e.key === '1' && mode === 'race' && !tunnelCompleted && kart.position.z <= TUNNEL_GATE_Z + 6) {
        enterTunnel();
      }
    });
    window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
    document.querySelectorAll('.drive-btn').forEach((button) => {
      const control = button.dataset.control;
      const release = () => {
        keys[control] = false;
        button.classList.remove('pressed');
      };
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        keys[control] = true;
        button.classList.add('pressed');
        button.setPointerCapture(event.pointerId);
      });
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
    });
    window.addEventListener('blur', () => {
      Object.keys(keys).forEach((key) => { keys[key] = false; });
      document.querySelectorAll('.drive-btn').forEach((button) => button.classList.remove('pressed'));
    });

    function openQuiz(host, isFinishQuestion = false, isBallroomQuestion = false) {
      mode = 'quiz';
      kartSpeed = 0;
      sfx.setEngine(0, false);
      const item = isFinishQuestion
        ? finishChallengeQuestions[finishChallengeIndex]
        : isBallroomQuestion
          ? host.questions[host.questionIndex]
          : currentQuestions[host.idx];
      activeHintText = item.hint;
      const hostImage = document.getElementById('quiz-host-image');
      hostImage.hidden = !host.image;
      if (host.image) hostImage.src = host.image;
      else hostImage.removeAttribute('src');
      hostImage.alt = isFinishQuestion ? host.name : isBallroomQuestion ? `${host.name}文華舞廳賓客` : `${host.name}關主`;
      document.getElementById('quiz-host').textContent = isFinishQuestion
        ? finishChallengeType === 'light'
          ? '點燈題 1/1・點燈精靈'
          : `補答題 ${finishChallengeIndex + 1}/2・城堡守衛`
        : isBallroomQuestion
          ? `文華舞廳賓客 ${host.idx + 1}/4・${host.name}`
          : `關主 ${host.idx + 1}/10・${host.name}（相距 15 步）`;
      const difficultyTag = document.getElementById('quiz-difficulty');
      const difficultyClass = { 易: 'easy', 中: 'medium', 難: 'hard' }[item.difficulty];
      difficultyTag.textContent = `題目難度：${item.difficulty}`;
      difficultyTag.className = `quiz-difficulty ${difficultyClass}`;
      document.getElementById('quiz-hint').textContent = '';
      document.getElementById('quiz-q').textContent = item.q;
      const optsEl = document.getElementById('quiz-opts');
      const fbEl = document.getElementById('quiz-feedback');
      const nextBtn = document.getElementById('quiz-next');
      const guestLine = document.getElementById('quiz-guest-line');
      guestLine.hidden = true;
      guestLine.textContent = '';
      fbEl.className = 'quiz-feedback';
      fbEl.textContent = '';
      nextBtn.className = 'quiz-next';
      nextBtn.disabled = false;
      optsEl.innerHTML = '';

      item.opts.forEach((opt, i) => {
        const b = document.createElement('button');
        b.className = 'quiz-opt';
        b.textContent = opt;
        if (
          isBallroomQuestion &&
          activeBallroomEliminatedOptions.has(i)
        ) {
          b.hidden = true;
          b.disabled = true;
        }
        b.addEventListener('click', () => {
          optsEl.querySelectorAll('button').forEach((btn) => (btn.disabled = true));
          const isRight = i === item.ans;
          if (isRight) {
            if (isBallroomQuestion) {
              host.correctQuestions[host.questionIndex] = true;
              host.wrongQuestions[host.questionIndex] = false;
              if (host.answeredQuestions[host.questionIndex] === false &&
                  ballroomCorrectCount < BALLROOM_REQUIRED_STAMPS) {
                host.answeredQuestions[host.questionIndex] = true;
                ballroomCorrectCount = Math.min(
                  BALLROOM_REQUIRED_STAMPS,
                  ballroomCorrectCount + 1
                );
              }
              ballroomQuestionCorrect = true;
            }
            else if (!isFinishQuestion) correctCount++;
            sfx.correct();
            spawnConfetti(kart.position.clone().add(new THREE.Vector3(0, 3.2, 0)), 45);
            fbEl.className = 'quiz-feedback show ok';
            fbEl.textContent = isBallroomQuestion
              ? `答對了！${item.exp}`
              : `答對了！${item.exp}`;
            speakHost(host, `答對了！${item.exp}`);
          } else {
            if (isBallroomQuestion) ballroomQuestionCorrect = false;
            if (isBallroomQuestion) host.wrongQuestions[host.questionIndex] = true;
            sfx.wrong();
            fbEl.className = 'quiz-feedback show bad';
            fbEl.textContent = `答錯了！正確答案是 ${item.opts[item.ans]}。${item.exp}`;
            speakHost(host, `答錯了。${item.exp}`);
            if (isBallroomQuestion) {
              if (!host.retryMode) {
                const wrongOptionIndexes = item.opts
                  .map((_, optionIndex) => optionIndex)
                  .filter((optionIndex) =>
                    optionIndex !== item.ans &&
                    !activeBallroomEliminatedOptions.has(optionIndex)
                  );
                if (wrongOptionIndexes.length > 0) {
                  const eliminatedIndex = wrongOptionIndexes[
                    Math.floor(Math.random() * wrongOptionIndexes.length)
                  ];
                  activeBallroomEliminatedOptions.add(eliminatedIndex);
                  host.retryMode = true;
                  fbEl.textContent = '答錯了！已刪去一個錯誤選項，只有一次重答機會。';
                  nextBtn.disabled = true;
                  window.setTimeout(() => {
                    if (mode !== 'quiz' || activeBallroomGuest !== host) return;
                    openBallroomQuestion(host, true);
                  }, 900);
                }
              } else {
                fbEl.textContent = '答錯了！兩次機會都已用完，此賓客挑戰結束。';
              }
            }
          }
          if (isBallroomQuestion) {
            ballroomQuestionAnswered = true;
            nextBtn.textContent = '繼續';
          } else if (isFinishQuestion) {
            finishQuestionCorrect = isRight;
            if (isRight) {
              nextBtn.textContent = finishChallengeIndex + 1 < finishChallengeQuestions.length
                ? `繼續補答第 ${finishChallengeIndex + 2} 題`
                : finishChallengeType === 'light' ? '點燈完成，開啟城門' : '補答完成，開啟城門';
            } else {
              nextBtn.textContent = '答錯了，再試一次';
            }
          } else {
            host.answered = true;
            currentHostIndex++;
            nextBtn.textContent = currentHostIndex < 10 ? '繼續前進迎戰下一位關主' : '完成 10 題！駛出隧道衝向紅線';
          }
          updateHud();
          nextBtn.className = 'quiz-next show';
        });
        optsEl.appendChild(b);
      });

      quizModal.classList.add('active');
    }

    function openBallroomQuestion(guest, retryMode = false) {
      activeBallroomGuest = guest;
      ballroomQuestionAnswered = false;
      ballroomQuestionCorrect = false;
      if (!guest.started) {
        guest.started = true;
        guest.retryMode = false;
        guest.questionIndex = 0;
        activeBallroomEliminatedOptions = new Set();
      } else if (retryMode) {
        guest.retryMode = true;
      } else {
        guest.retryMode = false;
        activeBallroomEliminatedOptions = new Set();
      }
      const shouldSpeakLine = !guest.introSpoken;
      guest.introSpoken = true;
      openQuiz(guest, false, true);
      if (shouldSpeakLine) {
        const guestLine = document.getElementById('quiz-guest-line');
        guestLine.textContent = guest.funnyLine;
        guestLine.hidden = false;
        speakHost(guest, guest.funnyLine);
      }
    }

    function openFinishQuestion() {
      const isLightQuestion = finishChallengeType === 'light';
      const host = {
        name: isLightQuestion ? '點燈精靈' : '城堡守衛',
        image: isLightQuestion ? '圖檔/公主.jpg' : '圖檔/庫巴.png'
      };
      finishQuestionCorrect = false;
      openQuiz(host, true);
    }

    function startFinishGuardArrival() {
      if (!finishGuard) {
        const guardProfile = { ...HOST_PROFILES[0], name: '城堡守衛', image: '' };
        finishGuard = makeHostCharacter(guardProfile, 0, true);
      }

      const side = kart.position.x <= 0 ? 1 : -1;
      const targetX = Math.max(
        -TRACK_HALF_W + 2.2,
        Math.min(TRACK_HALF_W - 2.2, kart.position.x + side * 3.4)
      );
      finishGuardPath = [
        { x: 24, z: CASTLE_Z + 16 },
        { x: targetX, z: kart.position.z + 0.6 }
      ];
      finishGuard.mesh.visible = true;
      finishGuard.mesh.position.set(24, 0, CASTLE_Z - 26);
      finishGuard.mesh.rotation.y = 0;
      finishGuardRunning = true;
    }

    function startFinishChallenge(type) {
      const questionCount = type === 'light' ? 1 : 2;
      const level = DIFFICULTY_LEVELS[selectedDiff];
      const availableQuestions = QUESTION_BANK.filter((question) =>
        question.difficulty === level && !currentQuestions.includes(question)
      );
      if (availableQuestions.length < questionCount) {
        throw new Error(`題庫「${level}」沒有足夠的終點補答題。`);
      }

      finishChallengeType = type;
      finishChallengeQuestions = [];
      finishChallengeIndex = 0;
      for (let i = 0; i < questionCount; i++) {
        const questionIndex = Math.floor(Math.random() * availableQuestions.length);
        finishChallengeQuestions.push(availableQuestions.splice(questionIndex, 1)[0]);
      }

      if (type === 'light') {
        windowMat.emissiveIntensity = 0.2;
        castleGlow.intensity = 0.18;
        openFinishQuestion();
      } else {
        startFinishGuardArrival();
      }
      updateHud();
    }

    function beginFinishSequence() {
      finishSequenceStarted = true;
      kartSpeed = 0;
      mode = 'finish';
      sfx.setEngine(0, false);

      if (correctCount >= 8) {
        gateOpen = true;
        fireworksContinuous = true;
        fireworkTimer = 0;
        ballroomEntryPending = true;
        updateHud();
        return;
      }

      startFinishChallenge(correctCount >= 5 ? 'light' : 'makeup');
    }

    function completeFinishChallenge() {
      const completedChallenge = finishChallengeType;
      finishChallengeType = null;
      finishChallengeQuestions = [];
      finishChallengeIndex = 0;
      finishQuestionCorrect = false;
      gateOpen = true;
      ballroomEntryPending = true;
      mode = 'finish';
      if (finishGuard) finishGuard.mesh.visible = false;
      quizModal.classList.remove('active');

      if (completedChallenge === 'light') {
        windowMat.emissiveIntensity = 1.35;
        castleGlow.intensity = 1.6;
        fireworksRemaining = 3;
        fireworkTimer = 0;
      }
      updateHud();
    }

    function unlockBallroomExit() {
      if (finishedGoal || ballroomExitUnlocked || ballroomCorrectCount < BALLROOM_UNLOCK_STAMPS) return;
      ballroomExitUnlocked = true;
      ballroomGuests.forEach((guest) => { guest.marker.visible = false; });
      kartSpeed = 0;
      updateHud();
      showPlayerDialogue('愛心舞帖已集滿！舞廳後門打開了，開到噴水池就闖關成功！');
    }

    function completeBallroom() {
      if (finishedGoal || !ballroomExitUnlocked || ballroomCorrectCount < BALLROOM_UNLOCK_STAMPS) return;
      finishedGoal = true;
      ballroomStarted = true;
      kartSpeed = 0;
      fireworksContinuous = false;
      fireworksRemaining = 0;
      updateHud();
      const resultLine = correctCount >= 8
        ? '我們抵達噴水池了！文華舞廳闖關成功，噴水池也太漂亮了！'
        : correctCount >= 5
          ? '我們抵達噴水池了！文華舞廳闖關成功，城堡燈光真美！'
          : '我們抵達噴水池了！文華舞廳闖關成功，城堡守衛也替我開心！';
      showPlayerDialogue(resultLine);
    }

    const playerDialogue = document.getElementById('player-dialogue');
    const playerDialogueSpeaker = document.getElementById('player-dialogue-speaker');
    const playerDialogueLine = document.getElementById('player-dialogue-line');
    let playerDialogueRun = 0;
    function showPlayerDialogue(text) {
      const run = ++playerDialogueRun;
      const player = CHAR_SPECS[selectedChar];
      playerDialogueSpeaker.textContent = `${player.name}:`;
      playerDialogueLine.textContent = text;
      playerDialogue.classList.add('active');
      speakHost({ name: player.name }, text, () => {
        if (run === playerDialogueRun) {
          playerDialogue.classList.remove('active');
        }
      });
    }

    function updatePlayerDialoguePosition() {
      if (!playerDialogue.classList.contains('active')) return;
      const side = kart.position.x <= 0 ? 1 : -1;
      const anchor = driver.localToWorld(new THREE.Vector3(side * 2.2, 3.2, 0));
      camera.updateMatrixWorld();
      anchor.project(camera);
      const anchorVisible = anchor.z >= -1 && anchor.z <= 1;
      const mapAnchorVisible = anchorVisible && Math.abs(anchor.x) <= 1 && Math.abs(anchor.y) <= 1;
      if (mode === 'map' && !mapAnchorVisible) {
        playerDialogue.style.visibility = 'hidden';
        return;
      }
      playerDialogue.style.visibility = anchorVisible ? 'visible' : 'hidden';

      const screenX = (anchor.x * 0.5 + 0.5) * window.innerWidth;
      const screenY = (-anchor.y * 0.5 + 0.5) * window.innerHeight;
      const placeBelowPlayer = screenY < playerDialogue.offsetHeight + 32;
      playerDialogue.classList.toggle('below-player', placeBelowPlayer);
      const horizontalMargin = playerDialogue.offsetWidth / 2 + 12;
      const left = Math.max(horizontalMargin, Math.min(window.innerWidth - horizontalMargin, screenX));
      const top = placeBelowPlayer
        ? Math.max(12, Math.min(window.innerHeight - playerDialogue.offsetHeight - 18, screenY))
        : Math.max(playerDialogue.offsetHeight + 18, Math.min(window.innerHeight - 12, screenY));
      playerDialogue.style.left = `${left}px`;
      playerDialogue.style.top = `${top}px`;
    }

    document.getElementById('quiz-hint-button').addEventListener('click', () => {
      if (mode !== 'quiz') return;
      document.getElementById('quiz-hint').textContent = activeHintText;
      speakHost({ name: '小精靈' }, activeHintText);
    });

    document.getElementById('quiz-next').addEventListener('click', () => {
      sfx.click();
      stopHostSpeech();
      if (activeBallroomGuest) {
        if (!ballroomQuestionAnswered) return;
        const guest = activeBallroomGuest;
        if (
          !ballroomChallengeFailed &&
          !guest.wrongQuestions[guest.questionIndex] &&
          guest.questionIndex + 1 < guest.questions.length
        ) {
          guest.questionIndex++;
          ballroomQuestionAnswered = false;
          openBallroomQuestion(guest);
          return;
        }
        guest.answered = true;
        guest.marker.visible = false;
        activeBallroomGuest = null;
        ballroomQuestionAnswered = false;
        ballroomQuestionCorrect = false;
        ballroomGuestCooldown = 1.5;
        activeHintText = '';
        quizModal.classList.remove('active');
        mode = 'ballroom';
        kartSpeed = 0;
        if (ballroomGuests.every((ballroomGuest) => ballroomGuest.answered)) {
          if (ballroomCorrectCount >= BALLROOM_UNLOCK_STAMPS) {
            unlockBallroomExit();
          } else {
            ballroomChallengeFailed = true;
            ballroomGuests.forEach((ballroomGuest) => {
              ballroomGuest.marker.visible = false;
            });
            updateHud();
          }
        } else {
          updateHud();
        }
        return;
      }
      if (finishChallengeType) {
        if (!finishQuestionCorrect) {
          openFinishQuestion();
          return;
        }
        finishChallengeIndex++;
        if (finishChallengeIndex < finishChallengeQuestions.length) {
          openFinishQuestion();
          return;
        }
        completeFinishChallenge();
        return;
      }
      activeHintText = '';
      quizModal.classList.remove('active');
      mode = 'tunnel';
      kartSpeed = 5;
      updateHud();
    });

    function updateHud() {
      const nearGate = mode === 'race' && !tunnelCompleted && kart.position.z <= TUNNEL_GATE_Z + 6;
      document.getElementById('tunnel-entry-prompt').classList.toggle('active', nearGate);

      let stage = '賽道前進';
      let tip = '使用螢幕按鈕或方向鍵駕駛｜閃避障礙並前往隧道入口';
      if (ballroomChallengeFailed && mode === 'ballroom') {
        stage = '文華舞廳挑戰失敗';
        tip = `挑戰失敗！未集滿六個愛心印章（目前 ${Math.min(ballroomCorrectCount, BALLROOM_REQUIRED_STAMPS)}/8），請重新開始遊戲`;
      } else if (mode === 'finish' && finishGuardRunning) {
        stage = '終點補答準備';
        tip = '即將開始終點補答';
      } else if (mode === 'quiz' && finishChallengeType) {
        stage = finishChallengeType === 'light' ? '城堡點燈挑戰' : '警衛補答挑戰';
        tip = finishChallengeType === 'light'
          ? '答對點燈題，才能打開城堡大門'
          : `補答題 ${finishChallengeIndex + 1}/2，兩題都答對才能通過警衛`;
      } else if (mode === 'quiz' && activeBallroomGuest) {
        stage = `文華舞廳賓客 ${activeBallroomGuest.idx + 1}/4・${activeBallroomGuest.name}`;
        tip = `答對即可蓋愛心印章：${Math.min(ballroomCorrectCount, BALLROOM_REQUIRED_STAMPS)}/8（集滿 6 枚即可過關）`;
      } else if (mode === 'finish') {
        stage = '城門開啟';
        tip = '第一關完成，準備開入文華舞廳';
      } else if (mode === 'ballroomEntry') {
        stage = '第二關・文華舞廳入口';
        tip = '按住前進，開入文華舞廳';
      } else if (mode === 'ballroom' && !finishedGoal) {
        if (ballroomExitUnlocked) {
          stage = '文華舞廳';
          tip = '前往噴水池';
        } else {
          stage = '第二關・文華舞廳';
          tip = '尋找賓客';
        }
      } else if (mode === 'tunnel' || mode === 'quiz') {
        stage = `隧道挑戰（關主 ${Math.min(currentHostIndex + 1, 10)}/10）`;
        tip = '每位關主前都會攔停出題，答題後才能前往下一位';
      } else if (currentHostIndex >= 10 && !finishedGoal) {
        stage = '彩虹衝刺';
        tip = '提醒：必須開到終點紅線並觸碰/越過紅線才算過關！';
      } else if (finishedGoal) {
        stage = '兩關挑戰完成';
        tip = `已抵達噴水池，兩關挑戰完成！愛心舞帖 ${BALLROOM_REQUIRED_STAMPS}/${BALLROOM_REQUIRED_STAMPS}`;
      } else if (mode === 'race' && kart.position.z <= TUNNEL_GATE_Z + 6) {
        tip = '已抵達隧道入口：按下「開啟大燈並進入隧道」按鈕';
      }
      const progress = ballroomStarted
        ? `愛心舞帖：${Math.min(ballroomCorrectCount, BALLROOM_REQUIRED_STAMPS)}/${BALLROOM_REQUIRED_STAMPS}`
        : `答對：${correctCount}/10`;
      document.getElementById('hud-status').textContent = `階段：${stage}｜${progress}`;
      const ticket = document.getElementById('ballroom-ticket');
      const stampCount = Math.min(ballroomCorrectCount, BALLROOM_REQUIRED_STAMPS);
      ticket.classList.toggle('active', ballroomStarted);
      ticket.setAttribute('aria-label', `文華舞帖，已蓋章 ${stampCount}/${BALLROOM_REQUIRED_STAMPS} 枚`);
      ticket.querySelectorAll('.ballroom-stamp').forEach((stamp, index) => {
        const stamped = index < stampCount;
        stamp.classList.toggle('stamped', stamped);
        stamp.textContent = stamped ? '♥' : '♡';
      });
      document.getElementById('ballroom-ticket-count').textContent =
        `${stampCount} / ${BALLROOM_REQUIRED_STAMPS}`;
      const reminder = document.getElementById('reminder-banner');
      reminder.textContent = tip;
      reminder.classList.toggle('result-banner', finishedGoal || ballroomChallengeFailed);
      reminder.classList.toggle('ticket-full', ballroomExitUnlocked && !finishedGoal);
    }

    function segmentTouchesCircle(startX, startZ, endX, endZ, centerX, centerZ, radius) {
      const dx = endX - startX;
      const dz = endZ - startZ;
      const offsetX = startX - centerX;
      const offsetZ = startZ - centerZ;
      const c = offsetX * offsetX + offsetZ * offsetZ - radius * radius;
      if (c <= 0) return true;

      const a = dx * dx + dz * dz;
      if (a === 0) return false;
      const b = 2 * (offsetX * dx + offsetZ * dz);
      const discriminant = b * b - 4 * a * c;
      if (discriminant < 0) return false;

      const firstContact = (-b - Math.sqrt(discriminant)) / (2 * a);
      return firstContact >= 0 && firstContact <= 1;
    }

    // ================= 主迴圈 =================
    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      if (ballroomGuestCooldown > 0) {
        ballroomGuestCooldown = Math.max(0, ballroomGuestCooldown - dt);
      }
      updateFountainSpray(dt);
      if ((mode === 'ballroomEntry' || mode === 'ballroom') && finishGuard) {
        finishGuard.mesh.visible = false;
      }
      const castleGateOpened = gateOpen && castleGateDoors.every((door) =>
        Math.abs(door.openX - door.mesh.position.x) < 0.01
      );
      ballroomSign.visible = castleGateOpened && (
        mode === 'finish' ||
        mode === 'ballroomEntry' ||
        mode === 'ballroom'
      );
      windmillRotors.forEach((rotor, index) => {
        rotor.rotation.z = t * (0.42 + index * 0.08);
      });
      driftingClouds.forEach(({ group, baseX, phase, drift }) => {
        group.position.x = baseX + Math.sin(t * 0.035 + phase) * drift;
      });
      flowerSwayMaterials.forEach((material) => {
        material.userData.windUniforms.forEach((uniform) => {
          uniform.value = t;
        });
      });
      ballroomBackDoors.forEach((door) => {
        const targetX = ballroomExitUnlocked ? door.openX : door.closedX;
        door.mesh.position.x += (targetX - door.mesh.position.x) * Math.min(1, dt * 2.5);
      });
      crowdPeople.forEach(({ arm, phase }) => {
        arm.rotation.z = -0.72 + Math.sin(t * 4.6 + phase) * 0.28;
      });
      fountainSupporters.forEach(({ supporter, flag, phase }) => {
        supporter.position.y = Math.abs(Math.sin(t * 3.2 + phase)) * 0.12;
        flag.rotation.y = Math.sin(t * 4.2 + phase) * 0.35;
        flag.scale.x = 0.9 + Math.sin(t * 5.2 + phase) * 0.12;
      });
      ballroomDancers.forEach(({ group, arms, legs, phase, baseRotation, partnerIndex }) => {
        const danceBeat = t * 3.5 + phase;
        group.position.y = Math.abs(Math.sin(danceBeat)) * 0.12;
        group.rotation.y = baseRotation + Math.sin(t * 1.6 + phase) * 0.12;
        arms[0].rotation.z = 0.48 + Math.sin(danceBeat) * 0.62;
        arms[1].rotation.z = -0.48 - Math.sin(danceBeat + Math.PI + 0.4) * 0.62;
        legs[0].rotation.x = Math.sin(danceBeat + partnerIndex) * 0.22;
        legs[1].rotation.x = Math.sin(danceBeat + partnerIndex + Math.PI) * 0.22;
      });
      ballroomGuests.forEach(({ figure, marker, answered, danceArms, danceLegs, head, headBaseTilt, heldAccessory, kind, dancePhase }) => {
        const danceBeat = t * 3.3 + dancePhase;
        figure.position.y = 0.04 + Math.abs(Math.sin(danceBeat)) * 0.12;
        figure.rotation.y = Math.sin(t * 1.4 + dancePhase) * 0.18;
        figure.rotation.z = Math.sin(t * 2.2 + dancePhase) * (kind === 'libai' ? 0.14 : 0.055);
        danceArms[0].rotation.z = -0.28 + Math.sin(danceBeat) * 0.72;
        danceArms[1].rotation.z = 0.28 + Math.sin(danceBeat + Math.PI) * 0.72;
        danceLegs[0].rotation.z = Math.sin(danceBeat) * 0.12;
        danceLegs[1].rotation.z = Math.sin(danceBeat + Math.PI) * 0.12;
        head.rotation.z = headBaseTilt + Math.sin(t * 2.4 + dancePhase) * 0.07;
        if (heldAccessory) heldAccessory.rotation.x = Math.sin(danceBeat) * 0.18;
        if (!answered) marker.rotation.y = t * 0.45;
      });

      // 角色可愛呼吸搖擺
      hosts.forEach((h, i) => {
        h.mesh.position.y = 0.03 + Math.abs(Math.sin(t * 2.6 + i)) * 0.05;
      });
      castleSideGuards.forEach((guard, i) => {
        const side = i === 0 ? -1 : 1;
        guard.mesh.position.y = Math.abs(Math.sin(t * 2.2 + i * 1.7)) * 0.08;
        guard.mesh.rotation.y = side * -0.28 + Math.sin(t * 1.3 + i) * 0.08;
      });
      if (finishGuardRunning && finishGuard && finishGuardPath.length) {
        const waypoint = finishGuardPath[0];
        const dx = waypoint.x - finishGuard.mesh.position.x;
        const dz = waypoint.z - finishGuard.mesh.position.z;
        const distance = Math.hypot(dx, dz);
        const travel = Math.min(20 * dt, distance);
        finishGuard.mesh.position.x += dx / distance * travel;
        finishGuard.mesh.position.z += dz / distance * travel;
        finishGuard.mesh.position.y = Math.abs(Math.sin(t * 12)) * 0.16;
        finishGuard.mesh.rotation.y = Math.atan2(dx, dz);
        if (travel >= distance) {
          finishGuard.mesh.position.set(waypoint.x, 0, waypoint.z);
          finishGuardPath.shift();
          if (!finishGuardPath.length) {
            finishGuardRunning = false;
            openFinishQuestion();
            updateHud();
          }
        }
      }
      toads.forEach((toad, i) => {
        toad.group.position.x = toad.baseX + Math.sin(t * 1.8 + toad.phase) * toad.moveRange;
        toad.group.position.y = Math.abs(Math.sin(t * 2.2 + i)) * 0.045;
      });
      driver.position.y = 0.78 + Math.sin(t * 2.4) * 0.025;
      kartGlow.intensity = 1.1 + Math.sin(t * 5) * 0.2 + Math.min(Math.abs(kartSpeed) / 24, 1) * 0.6;
      underglow.material.opacity = 0.32 + Math.sin(t * 5) * 0.08;

      if (mode === 'map') {
        const camPos = mapSectionIndex === 5
          ? new THREE.Vector3(0, 20 * mapZoom, mapTarget.z + 28 * mapZoom)
          : new THREE.Vector3(44 * mapZoom, 48 * mapZoom, mapTarget.z + 44 * mapZoom);
        camera.position.lerp(camPos, 0.08);
        camera.lookAt(mapTarget);
        sfx.setEngine(0, false);
      } else if (mode === 'race' || mode === 'tunnel' || mode === 'ballroomEntry' || mode === 'ballroom') {
        const spec = CHAR_SPECS[selectedChar];
        const diff = DIFF_SPECS[selectedDiff];
        const throttle = finishedGoal
          ? 0
          : (keys['w'] || keys['arrowup'] ? 1 : 0)
            - (keys['s'] || keys['arrowdown'] ? 0.6 : 0);
        const previousKartX = kart.position.x;
        const previousKartZ = kart.position.z;

        if (throttle !== 0) {
          kartSpeed += throttle * spec.accel * dt;
        } else {
          kartSpeed *= Math.pow(0.18, dt);
        }
        const maxSpd = spec.maxSpeed * diff.speedMult;
        kartSpeed = Math.max(-maxSpd * 0.4, Math.min(maxSpd, kartSpeed));

        // 左右鍵只旋轉賽車前頭；以鏡頭右方和左方為螢幕方向基準。
        const screenRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        screenRight.y = 0;
        screenRight.normalize();
        const screenSteer = (keys['d'] || keys['arrowright'] ? 1 : 0)
          - (keys['a'] || keys['arrowleft'] ? 1 : 0);
        if (screenSteer !== 0) {
          const desiredDirection = screenRight.clone().multiplyScalar(screenSteer);
          const forwardX = -Math.sin(kartYaw);
          const forwardZ = -Math.cos(kartYaw);
          const crossDirection = forwardX * desiredDirection.z - forwardZ * desiredDirection.x;
          if (Math.abs(crossDirection) > 0.001) {
            kartYaw -= Math.sign(crossDirection) * spec.turn * dt;
          }
        }

        kart.rotation.y = kartYaw;
        kart.position.x -= Math.sin(kartYaw) * kartSpeed * dt;
        kart.position.z -= Math.cos(kartYaw) * kartSpeed * dt;

        // 賽道護欄限制；舞廳入口與室內改用室內範圍限制
        if ((mode === 'race' || mode === 'tunnel') && Math.abs(kart.position.x) > TRACK_HALF_W - 1.1) {
          kart.position.x = Math.sign(kart.position.x) * (TRACK_HALF_W - 1.1);
          kartSpeed = -kartSpeed * spec.bounce;
          sfx.bump();
        }
        if (mode === 'ballroomEntry') {
          kart.position.x = Math.max(-2.15, Math.min(2.15, kart.position.x));
          kart.position.y = 0;
        } else if (mode === 'ballroom') {
          let ballroomExitLimit = BALLROOM_HALF_WIDTH - 3;
          if (ballroomExitUnlocked) {
            if (kart.position.z >= BALLROOM_EXIT_Z) {
                ballroomExitLimit = 5.15;
            } else if (kart.position.z >= BALLROOM_FOUNTAIN_Z) {
              ballroomExitLimit = 11.1;
            } else {
              ballroomExitLimit = 10.8;
            }
          }
          kart.position.x = Math.max(-ballroomExitLimit, Math.min(ballroomExitLimit, kart.position.x));
          const rearLimit = ballroomExitUnlocked ? BALLROOM_FOUNTAIN_Z - 8 : BALLROOM_BACK_Z + 5;
          kart.position.z = Math.min(BALLROOM_ENTRY_Z, Math.max(rearLimit, kart.position.z));
          kart.position.y = 0;
        }
        if (
          mode === 'ballroom' &&
          ballroomExitUnlocked &&
          ((previousKartZ > BALLROOM_BACK_Z && kart.position.z <= BALLROOM_BACK_Z) ||
            (previousKartZ < BALLROOM_BACK_Z && kart.position.z >= BALLROOM_BACK_Z)) &&
          Math.abs(kart.position.x) > ballroomExitHalfWidth - 1
        ) {
          const crossedFromInside = previousKartZ > BALLROOM_BACK_Z;
          kart.position.z = BALLROOM_BACK_Z + (crossedFromInside ? 1.65 : -1.65);
          kartSpeed = -kartSpeed * spec.bounce;
          sfx.bump();
        }

        // 奇諾比奧實體碰撞
        if (mode === 'race') {
          toads.forEach((toad) => {
            const dx = kart.position.x - toad.group.position.x;
            const dz = kart.position.z - toad.group.position.z;
            const dist = Math.hypot(dx, dz);
            const minD = toad.radius + 1.05;
            if (dist < minD && dist > 0.001) {
              const nx = dx / dist;
              const nz = dz / dist;
              kart.position.x = toad.group.position.x + nx * minD;
              kart.position.z = toad.group.position.z + nz * minD;
              kartSpeed = -Math.max(4, Math.abs(kartSpeed) * spec.bounce);
              sfx.bump();
            }
          });
          if (kart.position.z <= TUNNEL_GATE_Z + 6) updateHud();
        }

        // 隧道內：碰到提問者即出題（免穿過）
        if (mode === 'tunnel') {
          if (currentHostIndex < hosts.length) {
            const targetHost = hosts[currentHostIndex];
            const triggerZ = targetHost.z + targetHost.radius + 1.65;
            const crossedHostGate = previousKartZ > triggerZ && kart.position.z <= triggerZ;
            const touchedHost = segmentTouchesCircle(
              previousKartX,
              previousKartZ,
              kart.position.x,
              kart.position.z,
              targetHost.mesh.position.x,
              targetHost.mesh.position.z,
              targetHost.radius + 1.45
            );
            if (crossedHostGate || touchedHost) {
              kart.position.z = Math.max(kart.position.z, triggerZ);
              kartSpeed = 0;
              openQuiz(targetHost);
            }
          } else if (kart.position.z <= TUNNEL_END_Z) {
            tunnelCompleted = true;
            mode = 'race';
            updateHud();
          }
        }

        if (mode === 'ballroomEntry' && kart.position.z <= BALLROOM_ENTRY_Z) {
          kart.position.z = BALLROOM_ENTRY_Z;
          mode = 'ballroom';
          ballroomStarted = true;
          kartSpeed = 0;
          updateHud();
        }

        if (mode === 'ballroom' && !finishedGoal && !ballroomExitUnlocked && !ballroomChallengeFailed && ballroomGuestCooldown <= 0) {
          const touchedGuest = ballroomGuests.find((guest) =>
            !guest.answered &&
            segmentTouchesCircle(
              previousKartX,
              previousKartZ,
              kart.position.x,
              kart.position.z,
              guest.mesh.position.x,
              guest.mesh.position.z,
              guest.radius + 1.5
            )
          );
          if (touchedGuest) {
            kartSpeed = 0;
            ballroomGuestCooldown = 1.2;
            activeBallroomEliminatedOptions = new Set();
            openBallroomQuestion(touchedGuest, touchedGuest.started);
          }
        }
        if (
          mode === 'ballroom' &&
          ballroomExitUnlocked &&
          !finishedGoal
        ) {
          const kartNoseLength = 2.2;
          const forwardX = -Math.sin(kartYaw);
          const forwardZ = -Math.cos(kartYaw);
          const previousNoseX = previousKartX + forwardX * kartNoseLength;
          const previousNoseZ = previousKartZ + forwardZ * kartNoseLength;
          const noseX = kart.position.x + forwardX * kartNoseLength;
          const noseZ = kart.position.z + forwardZ * kartNoseLength;
          const fountainRadius = 8.9;
          const noseTouchedFountain = segmentTouchesCircle(
            previousNoseX,
            previousNoseZ,
            noseX,
            noseZ,
            ballroomFountain.position.x,
            BALLROOM_FOUNTAIN_Z,
            fountainRadius
          );

          if (noseTouchedFountain) {
            let dx = noseX - ballroomFountain.position.x;
            let dz = noseZ - BALLROOM_FOUNTAIN_Z;
            const noseDistance = Math.hypot(dx, dz);
            if (noseDistance < 0.001) {
              dx = -forwardX;
              dz = -forwardZ;
            } else {
              dx /= noseDistance;
              dz /= noseDistance;
            }
            const boundaryNoseX = ballroomFountain.position.x + dx * fountainRadius;
            const boundaryNoseZ = BALLROOM_FOUNTAIN_Z + dz * fountainRadius;
            kart.position.x = boundaryNoseX - forwardX * kartNoseLength;
            kart.position.z = boundaryNoseZ - forwardZ * kartNoseLength;
            kartSpeed = 0;
            completeBallroom();
          }
        }

        const finishLineTouched = mode === 'race' &&
          tunnelCompleted &&
          kart.position.z - 1.6 <= FINISH_RED_LINE_Z &&
          Math.abs(kart.position.x) <= TRACK_HALF_W - 1.05;
        if (mode === 'race' && !tunnelCompleted && kart.position.z - 1.6 <= FINISH_RED_LINE_Z) {
          kart.position.z = FINISH_RED_LINE_Z + 1.61;
          kartSpeed = 0;
        }
        if (!finishSequenceStarted && finishLineTouched) beginFinishSequence();

        // 攝影機持續跟隨車尾，隧道出口與終點都不切離賽車
        const ballroomCamera = mode === 'ballroomEntry' || mode === 'ballroom';
        const ballroomFollowDistance = 8.5;
        const desiredCam = ballroomCamera
          ? new THREE.Vector3(
            kart.position.x + Math.sin(kartYaw) * ballroomFollowDistance,
            5.3,
            kart.position.z + Math.cos(kartYaw) * ballroomFollowDistance
          )
          : new THREE.Vector3(
            kart.position.x * 0.72,
            mode === 'tunnel' ? 5.6 : 6.4,
            kart.position.z + (mode === 'tunnel' ? 11.5 : 12.5)
          );
        if (mode === 'tunnel') {
          desiredCam.z = Math.min(TUNNEL_START_Z - 2, Math.max(TUNNEL_END_Z + 8, desiredCam.z));
        }
        camera.position.lerp(desiredCam, ballroomCamera ? 0.24 : 0.12);
        const lookZ = mode === 'tunnel'
          ? Math.min(TUNNEL_START_Z - 6, Math.max(TUNNEL_END_Z + 2, kart.position.z - 10))
          : kart.position.z - 12;
        if (ballroomCamera) {
          camera.lookAt(
            kart.position.x - Math.sin(kartYaw) * 7,
            2.2,
            kart.position.z - Math.cos(kartYaw) * 7
          );
        } else {
          camera.lookAt(kart.position.x * 0.5, 2.0, lookZ);
        }
        sfx.setEngine(kartSpeed / maxSpd, mode === 'race' || mode === 'tunnel' || mode === 'ballroomEntry' || mode === 'ballroom');
      } else if (mode === 'finish') {
        if (fireworksContinuous || fireworksRemaining > 0) {
          fireworkTimer -= dt;
          if (fireworkTimer <= 0) {
            spawnFirework();
            if (!fireworksContinuous) fireworksRemaining--;
            fireworkTimer = fireworksContinuous ? 0.38 : 0.9;
          }
        }
        if (gateOpen) {
          castleGateDoors.forEach((door) => {
            const remaining = door.openX - door.mesh.position.x;
            door.mesh.position.x += Math.sign(remaining) * Math.min(Math.abs(remaining), dt * 1.4);
          });
          if (ballroomEntryPending && castleGateDoors.every((door) => Math.abs(door.openX - door.mesh.position.x) < 0.01)) {
            ballroomEntryPending = false;
            mode = 'ballroomEntry';
            kart.position.x = 0;
            kartYaw = 0;
            kart.rotation.y = 0;
            kartSpeed = 0;
            if (finishGuard) finishGuard.mesh.visible = false;
            fireworksContinuous = false;
            fireworksRemaining = 0;
            updateHud();
          }
        }
        const finishCamera = new THREE.Vector3(kart.position.x * 0.72, 6.0, kart.position.z + 12.5);
        camera.position.lerp(finishCamera, 0.12);
        camera.lookAt(kart.position.x * 0.5, 7.5, kart.position.z - 20);
      }

      updateExhaustPuffs(dt);

      // 粒子更新
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        p.vel.y -= 9.8 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        if (p.maxLife) p.mesh.scale.setScalar(p.baseScale * Math.max(0.08, p.life / p.maxLife));
        if (p.life <= 0) {
          scene.remove(p.mesh);
          particles.splice(i, 1);
        }
      }

      updatePlayerDialoguePosition();
      renderer.render(scene, camera);
    }

    function resizeGame() {
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.fov = width <= 760 && height > width ? 68 : 60;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
    }
    window.addEventListener('resize', resizeGame);
    window.addEventListener('orientationchange', resizeGame);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', resizeGame);
    resizeGame();

    animate();
})().catch((error) => {
  console.error('Unable to initialize the game.', error);
  const errorPanel = document.getElementById('engine-load-error');
  errorPanel.querySelector('h1').textContent = '遊戲載入失敗';
  errorPanel.querySelector('p').textContent = '請確認題庫格式正確，並使用本機伺服器開啟遊戲後重新整理。';
  errorPanel.classList.add('active');
});

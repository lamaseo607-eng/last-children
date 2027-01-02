(() => {
  // UI 배치 좌표계(논리 해상도). 실제 렌더링은 RENDER_W×RENDER_H(1920×1080)로 그리고
  // UI 카메라를 UI_ZOOM 배율로 확대해 선명하게 표시한다.
  const GAME_W = 1024;
  const GAME_H = 576;
  /**
   * 로딩 측정(스프린트 1): 주소 뒤 ?perf=1 일 때만 화면 왼쪽 아래에 작은 표 + 콘솔 기록. 평소엔 아무 일도 안 함.
   * 타이틀 도달 시간 · 타이틀 전 내려받은 양 · 첫 이동/공격까지 시간
   */
  const PERF_ON = (() => {
    try {
      return /[?&]perf=1\b/.test(location.search);
    } catch {
      return false;
    }
  })();
  const PERF = { title: null, kb: null, cachedN: 0, totalN: 0, firstInput: null, el: null };
  if (PERF_ON) {
    try {
      performance.setResourceTimingBufferSize(2000); // 기본 250개면 에셋 수(약 210개+)를 다 못 담을 수 있음
    } catch {
      /* ignore */
    }
  }
  function perfRender() {
    if (!PERF_ON) return;
    try {
      if (!PERF.el) {
        PERF.el = document.createElement("div");
        PERF.el.style.cssText =
          "position:fixed;left:6px;bottom:6px;z-index:10000;pointer-events:none;font:11px/1.35 monospace;color:#d8ccff;background:rgba(10,6,20,.72);padding:4px 7px;border-radius:6px;white-space:pre";
        document.body.appendChild(PERF.el);
      }
      const f = (v, u) => (v == null ? "-" : `${Math.round(v)}${u}`);
      PERF.el.textContent =
        `[perf] 타이틀까지 ${f(PERF.title, "ms")}\n` +
        `타이틀 전 받은 양 ${f(PERF.kb, "KB")} (캐시 ${PERF.cachedN}/${PERF.totalN}개)\n` +
        `첫 이동/공격 ${f(PERF.firstInput, "ms")}`;
    } catch {
      /* ignore */
    }
  }
  function perfMark(kind) {
    if (!PERF_ON) return;
    try {
      const now = performance.now(); // 페이지 탐색 시작 기준(ms)
      if (kind === "title" && PERF.title == null) {
        PERF.title = now;
        let bytes = 0;
        const entries = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")];
        entries.forEach((e) => {
          bytes += e.transferSize || 0;
          // transferSize 0인데 내용이 있으면 브라우저 캐시에서 읽은 것
          if (!e.transferSize && (e.decodedBodySize || 0) > 0) PERF.cachedN += 1;
        });
        PERF.totalN = entries.length;
        PERF.kb = bytes / 1024;
        console.log(`[perf] title ${Math.round(now)}ms · transferred ${Math.round(PERF.kb)}KB · cached ${PERF.cachedN}/${PERF.totalN}`);
      } else if (kind === "input" && PERF.firstInput == null) {
        PERF.firstInput = now;
        console.log(`[perf] first move/attack ${Math.round(now)}ms`);
      } else return;
      perfRender();
    } catch {
      /* ignore */
    }
  }
  // 휴대폰·태블릿은 1280×720으로 그려서 부담을 절반 이하로 (화면 배치는 같음)
  const LOW_GFX = (() => {
    try {
      return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (window.matchMedia?.("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 900);
    } catch {
      return false;
    }
  })();
  const RENDER_W = LOW_GFX ? 1280 : 1920;
  const RENDER_H = LOW_GFX ? 720 : 1080;
  const UI_ZOOM = RENDER_W / GAME_W;
  /** 월드 확대 배율: PSD 게임화면처럼 캐릭터가 화면 높이의 약 28%가 되도록 */
  const WORLD_VIEW_ZOOM = 1.52;
  const WORLD_ZOOM = UI_ZOOM * WORLD_VIEW_ZOOM;
  const TEXT_RESOLUTION = LOW_GFX ? 2 : 3;
  /** 시야(줌) 배율: 1 = 기존 화면. 작을수록 넓게 보임. 휠/핀치로 조절, 마지막 값 저장 */
  const VIEW_KEY = "lastChildren_viewZoom";
  const VIEW_MIN = 0.62; // 기존보다 약 1.6배 넓게까지
  const VIEW_MAX = 1.15;
  const VIEW_DEFAULT = 0.82; // 기본도 조금 넓게
  function loadViewMul() {
    try {
      const v = parseFloat(localStorage.getItem(VIEW_KEY));
      if (isFinite(v)) return Math.min(VIEW_MAX, Math.max(VIEW_MIN, v));
    } catch {
      /* ignore */
    }
    return VIEW_DEFAULT;
  }
  function saveViewMul(v) {
    try {
      localStorage.setItem(VIEW_KEY, String(Math.round(v * 1000) / 1000));
    } catch {
      /* ignore */
    }
  }
  // 맵: 가로 2배 확장 — 왼쪽(시작) → 가운데 큰 검은 물 → 오른쪽 끝 유령 상점
  const WORLD_W = 4800;
  /** 위쪽 들판(기존 맵) + 아래쪽 '유령 묘지' 지역 */
  const FIELD_H = 1500;
  const GRAVE_H = 1300;
  const WORLD_H = FIELD_H + GRAVE_H;
  const FENCE_Y = FIELD_H + 30;
  const GRAVE_GATES = [1300, 3500];
  const GRAVE_CRYPT = { x: 2400, y: FIELD_H + 700 };
  /** 유령 묘지는 누적 경험치가 쌓여야 열림(영구) */
  const GRAVE_UNLOCK_XP = 200;
  function inGraveyard(y) {
    return y > FENCE_Y + 10;
  }
  const PLAYER_START_X = 1300;
  const PLAYER_START_Y = FIELD_H / 2;
  /** 가운데 큰 검은 물(타르 호수): 표시 크기 */
  const TAR_LAKE = { x: 2650, y: 760, w: 1300, h: 830 };
  /** 유령 상점: 오른쪽 끝 */
  const SHOP_X = WORLD_W - 330;
  const SHOP_BASE_Y = FIELD_H / 2 + 60;
  const SHOP_H = 300;
  function inTarLake(x, y, pad = 0) {
    const rx = TAR_LAKE.w * 0.4 + pad;
    const ry = TAR_LAKE.h * 0.37 + pad;
    const dx = (x - TAR_LAKE.x) / rx;
    const dy = (y - TAR_LAKE.y) / ry;
    return dx * dx + dy * dy <= 1;
  }
  function inShopArea(x, y, pad = 0) {
    return x > SHOP_X - 250 - pad && Math.abs(y - (SHOP_BASE_Y - 70)) < 240 + pad;
  }
  /** 오브젝트·몬스터를 두지 않는 자리(호수·상점) */
  function isReservedSpot(x, y, pad = 0) {
    return inTarLake(x, y, pad) || inShopArea(x, y, pad);
  }
  // 게임화면_가방열림.psd 기준: 하단 단축 슬롯 6칸 + 가방 12칸(3×4)
  const SLOT_COUNT = 6;
  const BAG_COUNT = 12;
  const SLOT_STEP = (171 * 1024) / 2560;
  const SLOT_Y = (1333 * 1024) / 2560;
  /** 불(기존·설치) 근처에서만 제작 UI·재료 소모 허용 */
  const FIRE_CRAFT_RADIUS = 140;
  /** 설치하려는 위치가 다른 불과 너무 가까우면 거절 */
  const PLACED_FIRE_MIN_GAP = 76;
  /** 플레이어~버섯 최대 거리(월드 px). 뷰 1024×576 대각선(~1174)보다 작으면 화면에 보여도 채집이 막힘 */
  const MUSHROOM_GATHER_RANGE = 1200;
  /** E 키 자동 채집은 가까운 버섯만 허용 */
  const MUSHROOM_GATHER_KEY_RANGE = 210;
  /** 클릭~버섯 중심 최대 거리(월드 px) */
  const MUSHROOM_CLICK_WORLD_R = 175;
  /** 플레이어가 이 거리 안이면, 버섯 픽셀 밖을 눌러도 가장 가까운 버섯 채집 시도 */
  const MUSHROOM_STAND_GATHER_R = 200;
  /** 버섯 1개 채집 시 HP 회복량 */
  const MUSHROOM_HP_HEAL = 2;
  /** 몬스터 리젠: 플레이어 근처 즉시 생성 방지 최소 거리 */
  const MONSTER_RESPAWN_SAFE_DISTANCE = 260;
  /** 몬스터 리젠: 최대 시도 횟수 */
  const MONSTER_RESPAWN_TRIES = 18;
  /** 오브젝트 리젠: 플레이어 근처 즉시 생성 방지 최소 거리 */
  const OBJECT_RESPAWN_SAFE_DISTANCE = 230;
  /** 오브젝트 리젠: 최대 시도 횟수 */
  const OBJECT_RESPAWN_TRIES = 16;
  /** 버섯 리젠: 사이클 완료 후 다음 무리 생성 주기(ms) */
  const MUSHROOM_RESPAWN_INTERVAL_MS = 22000;
  const MUSHROOM_RESPAWN_TRIES = 18;
  /** 드롭 아이템끼리 최소 간격 */
  const DROP_MIN_GAP = 34;
  /** 드롭과 월드 오브젝트 최소 간격 */
  const DROP_OBJECT_MIN_GAP = 46;
  const DROP_PLACE_TRIES = 16;
  const DAY_PHASE_SECONDS = 60;
  const NIGHT_PHASE_SECONDS = 50;
  const CYCLE_TOTAL_SECONDS = DAY_PHASE_SECONDS + NIGHT_PHASE_SECONDS;
  /** 단계 목표: DAY 20 시작까지 버티면 탈출, 매일 밤 나이트 습격(DAY 10 만월 밤은 쉼), DAY 5·15 발광나방, DAY 19 발광나방 여왕 */
  const ESCAPE_DAY = 20;
  const BOSS_DAYS = [5, 10, 15];
  /** 나이트 습격 편성: [발광벌레 Lv1 수, 발광벌레 Lv2 수, 발광나방] (DAY 19는 발광나방 여왕) */
  const NIGHT_RAID = {
    1: [3, 0], 2: [4, 0], 3: [4, 1], 4: [5, 2], 5: [4, 2, 1],
    6: [6, 3], 7: [6, 4], 8: [7, 4], 9: [7, 5], 10: [5, 4, 1],
    11: [8, 5], 12: [8, 6], 13: [9, 6], 14: [9, 7], 15: [6, 6, 1],
    16: [10, 7], 17: [10, 8], 18: [11, 8], 19: [7, 8, 1]
  };
  function nightRaidPlan(day) {
    const d = Phaser.Math.Clamp(Math.floor(day), 1, 19);
    if (day >= 20) return [12, 10];
    return NIGHT_RAID[d] || [4, 0];
  }
  /** 맵에 깔린(낮) 몬스터 수 비율: DAY 1 60%, DAY 2 80%, DAY 3 92%, DAY 4부터 100% (초반 적응 구간) */
  function fieldMonsterDensity(dayIdx) {
    return dayIdx <= 0 ? 0.6 : dayIdx === 1 ? 0.8 : dayIdx === 2 ? 0.92 : 1;
  }
  /** 전체 난이도 완화 배율 (몬스터 체력·공격력, 배고픔·목마름 감소 속도) */
  const EASE_HP = 0.86;
  const EASE_ATK = 0.8;
  const EASE_DRAIN = 0.8;
  /** 초반 적응 구간: DAY 1~3 몬스터는 더 약하게 (체력·공격력 배율) */
  function earlyDayEase(dayIdx) {
    return dayIdx <= 0 ? 0.75 : dayIdx === 1 ? 0.85 : dayIdx === 2 ? 0.93 : 1;
  }
  /** 발광벌레 능력치: 날이 갈수록 체력·공격력이 조금씩 오름 */
  function glowBugStats(key, day, easy) {
    const hpMul = (1 + (day - 1) * 0.045) * (easy ? 0.85 : 1);
    const atkMul = (1 + (day - 1) * 0.03) * (easy ? 0.85 : 1);
    const b = key === "glow2" ? { level: 2, hp: 66, atk: 8, speed: 54 } : { level: 1, hp: 44, atk: 6, speed: 44 };
    return { key, level: b.level, hp: Math.round(b.hp * hpMul), atk: Math.round(b.atk * atkMul), speed: Math.round(b.speed * (1 + Math.min(0.25, (day - 1) * 0.012))) };
  }
  /** 방향별 그림 [프레임, 좌우반전]: d 아래 · dl/dr 아래 대각 · l/r 옆 · u 위 · ul/ur 위 대각 */
  const DIR_FRAMES = {
    glow1: { d: [0], dl: [1], dr: [1, true], l: [2], r: [2, true], u: [4], ur: [3], ul: [5] },
    glow2: { d: [0], dl: [1], dr: [1, true], l: [2], r: [2, true], u: [4], ur: [5], ul: [3] },
    bug1: { d: [0], dl: [1], dr: [1, true], l: [2], r: [4], u: [3], ul: [3], ur: [3] },
    bug2: { d: [0], dl: [1], dr: [1, true], l: [2], r: [4], u: [3], ul: [3], ur: [3] },
    fish1: { d: [0], dl: [5], dr: [1], l: [4], r: [2], u: [3], ul: [3], ur: [3] },
    fish2: { d: [0], dl: [5], dr: [1], l: [4], r: [2], u: [3], ul: [3], ur: [3] },
    fish3: { d: [0], dl: [5], dr: [1], l: [4], r: [2], u: [3], ul: [3], ur: [3] }
  };
  /** 달라피쉬 공격 시트(오른쪽을 보고 덥석 무는 동작): [키, 폭, 높이, 쓸 프레임, 무는 순간(ms), 버전] */
  const FISH_ATK_SHEETS = {
    fish1: ["mob_fish1_atk", 159, 153, [1, 2, 3, 4, 5, 6], 230, 1],
    fish2: ["mob_fish2_atk", 189, 254, [1, 2, 3, 4, 5, 6], 230, 1],
    fish3: ["mob_fish3_atk", 270, 372, [1, 2, 3, 4, 5, 6, 7, 8, 9], 290, 2]
  };
  /** 배타벌레 진액 발사 시트(오른쪽을 봄): [키, 폭, 높이, 쓸 프레임, 진액이 나가는 순간(ms)] */
  const BUG_ATK_SHEETS = {
    bug1: ["mob_bug1_atk", 181, 130, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 360],
    bug2: ["mob_bug2_atk", 166, 218, [1, 2, 3, 4, 5, 6, 7, 8, 9], 290]
  };
  /** 방향 시트가 있는 일반 몬스터: 몬스터 키 → [시트 키, 프레임 폭, 높이] */
  const MOB_SHEETS = {
    bug1: ["mob_bug1", 131, 100],
    bug2: ["mob_bug2", 109, 168, 2],
    fish1: ["mob_fish1", 151, 117],
    fish2: ["mob_fish2", 158, 196],
    fish3: ["mob_fish3", 204, 286]
  };
  const FINAL_BOSS_DAY = 19;
  const ESCAPE_REWARD = 200;
  const ESCAPE_COUNT_KEY = "lastChildren_escapes";
  /** 엔딩 종류: 위에서부터 조건을 먼저 채운 엔딩이 나옴 */
  const ENDINGS = [
    {
      id: "flawless", name: "무결점 엔딩", color: "#9ef5ff", hint: "한 번도 기절하지 않고 탈출",
      cond: (r) => r.stuns === 0,
      line: { lala: "한 번도 쓰러지지 않은 아이. 외계인들은 라라를 '작은 전사'라고 불렀다…", hyunsu: "끝까지 버텨 낸 현수를 보고, 외계인들이 조용히 고개를 숙였다…" }
    },
    {
      id: "hunter", name: "사냥꾼 엔딩", color: "#ffb36b", hint: "한 판에 몬스터 250마리 처치",
      cond: (r) => r.kills >= 250,
      line: { lala: "숲의 괴물들이 자취를 감추자, 외계인들이 라라를 지켜보기 시작했다…", hyunsu: "수많은 괴물을 쓰러뜨린 현수에게 외계인들이 큰 관심을 보였다…" }
    },
    {
      id: "explorer", name: "탐험가 엔딩", color: "#9ef5b8", hint: "몬스터 도감 8종 이상 모은 뒤 탈출",
      cond: (r) => r.bookCount >= 8,
      line: { lala: "괴물을 빼곡히 적은 라라의 수첩이 외계인의 손에 들어갔다…", hyunsu: "현수의 도감을 펼쳐 본 외계인이 고개를 갸웃했다…" }
    },
    {
      id: "normal", name: "납치 엔딩", color: "#e6d6ff", hint: "DAY 20 탈출",
      cond: () => true,
      line: { lala: "눈을 떠 보니 둥근 창밖으로 지구가 멀어지고 있었다…", hyunsu: "현수는 마스크를 꼭 쥐었다. 이번엔 어디로 끌려가는 걸까…" }
    }
  ];
  const ENDINGS_KEY = "lastChildren_endings";
  const ESCAPE_BY_CHAR_KEY = "lastChildren_escapeByChar";
  const ESCAPE_BEST_KILLS_KEY = "lastChildren_escapeBestKills";
  function readJsonKey(k) {
    try {
      const o = JSON.parse(localStorage.getItem(k) || "{}");
      return o && typeof o === "object" ? o : {};
    } catch {
      return {};
    }
  }
  function writeJsonKey(k, o) {
    try {
      localStorage.setItem(k, JSON.stringify(o));
    } catch {
      /* ignore */
    }
  }
  /** 맵 곳곳의 쪽지: DAY 20에 일어날 '사건'을 암시 */
  const NOTES_READ_KEY = "lastChildren_notesRead";
  const STORY_NOTES = [
    { id: "n1", x: PLAYER_START_X - 330, y: PLAYER_START_Y + 120, from: "이름 모를 생존자", text: "하늘에 이상한 불빛이 떠다닌다.\n밤마다 조금씩, 조금씩 가까워진다.\n...나만 보이는 걸까?" },
    { id: "n2", x: 880, y: 330, from: "찢어진 라디오 메모", text: "라디오에서 마지막으로 들린 말.\n'...스무 번째 날... 하늘을... 보지 마...'\n그 뒤로는 지지직거리는 잡음뿐이었다." },
    { id: "n3", x: TAR_LAKE.x - TAR_LAKE.w * 0.58, y: TAR_LAKE.y + 300, from: "과학 선생님의 수첩", text: "검은 물은 땅에서 솟은 게 아니다.\n그날의 굉음과 함께 하늘에서 떨어졌다.\n...무언가가 우리를 '시험'하고 있다." },
    { id: "n4", x: 3700, y: 1260, from: "누군가의 일기 D-13", text: "오늘도 원반 모양 그림자가 숲을 지나갔다.\n빛을 따라간 사람들은 돌아오지 않았다.\n남은 날을 세어 본다. 13일." },
    { id: "n5", x: SHOP_X - 300, y: SHOP_BASE_Y + 210, from: "유령 상인", text: "히히, 20일만 버티면 '마중'이 온대.\n좋은 일인지 나쁜 일인지는... 몰라~\n그래도 물건은 많이 사 가렴!" },
    { id: "n6", x: 1700, y: FIELD_H + 520, from: "묘지기의 경고문", text: "이 묘지의 무덤 몇 개는 비어 있다.\n시체가 땅속이 아니라\n'위로' 사라졌다는 소문이 있다." },
    { id: "n7", x: GRAVE_CRYPT.x + 230, y: GRAVE_CRYPT.y + 130, from: "피 묻은 쪽지", text: "스무 번째 밤이 지나면 그들이 온다.\n살아남은 아이들을... '표본'으로.\n도망쳐. 아니, 도망칠 곳 따윈 없어." },
    { id: "n8", x: 320, y: 1180, from: "현수의 메모(?)", text: "관찰 기록: 변이 생물들이 매일 같은 시각,\n같은 방향의 하늘을 올려다본다.\n마치 무언가를 기다리는 것처럼." }
  ];
  function getNotesRead() {
    try {
      const a = JSON.parse(localStorage.getItem(NOTES_READ_KEY) || "[]");
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  }

  const TUTORIAL_STORAGE_KEY = "lastChildren_tutorialSeen_v1";
  const SETTINGS_STORAGE_KEY = "lastChildren_settings_v1";
  /** 게임 내 하루 기준 일일 과제 풀(하루마다 4개 조합) */
  const DAILY_QUEST_POOL = [
    { id: "tree", label: "나무 베기", min: 6, max: 12 },
    { id: "mushroom", label: "버섯 채집", min: 6, max: 12 },
    { id: "rock", label: "돌 캐기(바위)", min: 4, max: 9 },
    { id: "monster", label: "몬스터 처치", min: 6, max: 14 },
    { id: "crystal", label: "크리스탈 파괴", min: 2, max: 6 },
    { id: "craft", label: "제작 성공", min: 2, max: 5 }
  ];
  const DAILY_QUEST_SLOTS = 2;
  const DAILY_QUEST_XP_BONUS = 35;

  function defaultGameSettings() {
    return {
      masterVolume: 1
    };
  }

  function loadGameSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return defaultGameSettings();
      const s = JSON.parse(raw);
      return {
        // 하위호환: 구버전 설정(bgm/sfx 분리) 저장값이 있으면 평균값으로 마스터 볼륨 계산
        masterVolume: Phaser.Math.Clamp(
          Number(s?.masterVolume ?? ((Number(s?.bgmVolume ?? 1) + Number(s?.sfxVolume ?? 1)) * 0.5)),
          0,
          1.2
        )
      };
    } catch {
      return defaultGameSettings();
    }
  }

  let GAME_SETTINGS = defaultGameSettings();

  function getGameSettings() {
    return GAME_SETTINGS;
  }

  function saveGameSettings(next) {
    GAME_SETTINGS = {
      masterVolume: Phaser.Math.Clamp(Number(next?.masterVolume ?? 1), 0, 1.2)
    };
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(GAME_SETTINGS));
    } catch {
      /* ignore */
    }
  }

  function questTargetScaleForMask(maskLevel) {
    if (maskLevel <= 1) return 0.78;
    if (maskLevel >= 4) return 1.4;
    if (maskLevel >= 3) return 1.22;
    return 1.0;
  }

  function buildDailyQuestsForDay(dayIndex, maskLevel = 2) {
    const day = Math.max(0, Math.floor(dayIndex || 0));
    const scale = questTargetScaleForMask(maskLevel);
    const quests = [];
    const used = new Set();
    for (let i = 0; i < DAILY_QUEST_SLOTS; i++) {
      let idx = (day * 2 + i * 3) % DAILY_QUEST_POOL.length;
      while (used.has(idx)) idx = (idx + 1) % DAILY_QUEST_POOL.length;
      used.add(idx);
      const def = DAILY_QUEST_POOL[idx];
      const span = Math.max(1, def.max - def.min + 1);
      const rawTarget = def.min + ((day * 5 + i * 7) % span);
      const target = Math.max(1, Math.floor(rawTarget * scale));
      quests.push({ id: def.id, label: def.label, target });
    }
    return quests;
  }

  const ASSETS = {
    startBg: "asset/ui/start/start_bg.webp",
    startTitle: "asset/ui/start/start_title.webp",
    title: "asset/ui/start/start_title.webp",
    btnStart: "asset/ui/start/btn_start.png",
    btnStartHover: "asset/ui/start/btn_start_hover.png",
    btnPause: "asset/ui/btns/btn_pause.png",
    btnPauseHover: "asset/ui/btns/btn_pause_hover.png",
    slotEmpty: "asset/ui/btns/slot_empty.png",
    slotSelected: "asset/ui/btns/slot_select.png",
    slotItem: "asset/ui/btns/slot_empty.png",
    iconHp: "asset/ui/icons/icon_fill_hp.png",
    iconHungry: "asset/ui/icons/icon_fill_hungry.png",
    iconThirsty: "asset/ui/icons/icon_fill_thirsty.png",
    barBg: "asset/ui/icons/icon_bar_bg.png",
    barFillHp: "asset/ui/icons/icon_fill_hp.png",
    barFillHungry: "asset/ui/icons/icon_fill_hungry.png",
    barFillThirsty: "asset/ui/icons/icon_fill_thirsty.png",
    itemFood: "asset/ui/icons/item/item_food.png",
    itemTree: "asset/ui/icons/item/item_tree.png",
    itemRock: "asset/ui/icons/item/item_rock.png",
    itemBone: "asset/ui/icons/item/item_bone.png",
    itemWater: "asset/ui/icons/item/item_water.png",
    tileGround: "asset/world/tiles/tile_iso_ground_01.png",
    tileGrass: "asset/world/tiles/tile_iso_grass_01.png",
    // 1025_게임화면_.psd '맵' 그룹에서 뽑은 바닥 장식(원본 해상도)
    gGrass1: "asset/world/ground/grass_1.png",
    gGrass2: "asset/world/ground/grass_2.png",
    gGrass3: "asset/world/ground/grass_3.png",
    gGrass4: "asset/world/ground/grass_4.png",
    gGrass5: "asset/world/ground/grass_5.png",
    gGrass6: "asset/world/ground/grass_6.png",
    gGrass7: "asset/world/ground/grass_7.png",
    gGrass8: "asset/world/ground/grass_8.png",
    gPuddle1: "asset/world/ground/puddle_1.png",
    gTarLake: "asset/world/ground/tar_lake.webp",
    shopBack: "asset/world/shop/shop_back.webp",
    graveGate: "asset/world/grave/grave_gate.png",
    storyUfo: "asset/world/story/ufo.webp",
    storyNote: "asset/world/story/note.png",
    graveGateLocked: "asset/world/grave/grave_gate_locked.webp",
    graveFence: "asset/world/grave/grave_fence.png",
    graveChest: "asset/world/grave/grave_chest.png",
    graveChestOpen: "asset/world/grave/grave_chest_open.png",
    graveCrypt: "asset/world/grave/grave_crypt.png",
    graveCandles: "asset/world/grave/grave_candles.png",
    shopFront: "asset/world/shop/shop_front.webp",
    shopSign: "asset/world/shop/shop_sign.png",
    decoGhost: "asset/ink/world/decor/deco_ghost_02.webp",
    ghostPurple: "asset/ink/world/decor/shop_ghost_friendly.webp?v=2",
    decoGrave1: "asset/ink/world/decor/deco_gravestone_01.webp",
    decoGrave2: "asset/ink/world/decor/deco_gravestone_02.webp",
    decoLog: "asset/ink/world/decor/deco_log_02.png",
    decoRog: "asset/ink/world/decor/deco_rog_01.png",
    fxNight: "asset/world/fx/fx_dark_night.webp",
    fxFireGlow: "asset/world/fx/fx_fire_glow.webp",
    objBones1: "asset/ink/world/objects/0bj_bones_01.png",
    objBones2: "asset/ink/world/objects/0bj_bones_02.png",
    objBones3: "asset/ink/world/objects/0bj_bones_03.png",
    objBones4: "asset/ink/world/objects/0bj_bones_04.png",
    objBones5: "asset/ink/world/objects/0bj_bones_05.png",
    objCrystal1: "asset/ink/world/objects/0bj_crystal_01.webp",
    objCrystal2: "asset/ink/world/objects/0bj_crystal_02.png",
    objCrystal3: "asset/ink/world/objects/0bj_crystal_03.webp",
    objFire: "asset/ink/world/objects/0bj_fire.webp",
    objMushroom1: "asset/ink/world/objects/0bj_mushroom_01.png",
    objMushroom2: "asset/ink/world/objects/0bj_mushroom_02.png",
    objMushroom3: "asset/ink/world/objects/0bj_mushroom_03.png",
    objMushroom4: "asset/ink/world/objects/0bj_mushroom_04.png",
    objRock1: "asset/ink/world/objects/0bj_rock_01.webp",
    objTree3: "asset/ink/world/objects/0bj_tree_03.webp",
    objTree4: "asset/ink/world/objects/0bj_tree_04.webp",
    objRock2: "asset/ink/world/objects/obj_rock_02.png",
    objRock3: "asset/ink/world/objects/obj_rock_03.png",
    body: "asset/ink/characters/lala/lala_body.webp",
    mask1: "asset/ink/characters/lala/lala_body_mask_lv1.webp",
    mask2: "asset/ink/characters/lala/lala_body_mask_lv2.webp",
    mask3: "asset/ink/characters/lala/lala_body_mask_lv3.webp",
    mask4: "asset/ink/characters/lala/lala_body_mask_lv4.webp",
    hyunsuBody: "asset/ink/characters/hyunsu/hyunsu_body.webp",
    hyunsuMask1: "asset/ink/characters/hyunsu/hyunsu_mask_lv1.webp",
    hyunsuMask2: "asset/ink/characters/hyunsu/hyunsu_mask_lv2.webp",
    hyunsuMask3: "asset/ink/characters/hyunsu/hyunsu_mask_lv3.webp",
    hyunsuMask4: "asset/ink/characters/hyunsu/hyunsu_mask_lv3.webp",
    lalaDie: "asset/ink/characters/lala/lala_die.webp",
    fish1: "asset/ink/monsters/mob_fishmutant_lv1.webp",
    fish2: "asset/ink/monsters/mob_fishmutant_lv2.webp",
    fish3: "asset/ink/monsters/mob_fishmutant_lv3.webp",
    bug1: "asset/ink/monsters/mob_bugmutant_lv1.webp",
    bug2: "asset/ink/monsters/mob_bugmutant_lv2.webp",
    // 피격 표정(눈을 질끈 감은 얼굴)
    fish1Hurt: "asset/ink/monsters/mob_fishmutant_lv1_hurt.webp",
    fish2Hurt: "asset/ink/monsters/mob_fishmutant_lv2_hurt.webp",
    fish3Hurt: "asset/ink/monsters/mob_fishmutant_lv3_hurt.webp",
    bug1Hurt: "asset/ink/monsters/mob_bugmutant_lv1_hurt.webp",
    bug2Hurt: "asset/ink/monsters/mob_bugmutant_lv2_hurt.webp",
    // 무기: 1115_무기정리.psd 기준 (Lv.1~11)
    wStick1: "asset/ink/weapons/v2/stick_lv1.png",
    wStick2: "asset/ink/weapons/v2/fish_lv2.png",
    wWrench3: "asset/ink/weapons/v2/wrench_lv3.png",
    wKnife2: "asset/ink/weapons/v2/cleaver_lv4.png",
    wToolPick: "asset/ink/weapons/v2/pickaxe_lv5.png",
    wToolAxe: "asset/ink/weapons/v2/axe_lv6.png",
    wBat2: "asset/ink/weapons/v2/bat_lv7.png",
    wKatana8: "asset/ink/weapons/v2/katana_lv8.png",
    wCross1: "asset/ink/weapons/v2/crossbow_lv9.png",
    wGun2: "asset/ink/weapons/v2/gun_lv10.png",
    wChainsaw11: "asset/ink/weapons/v2/chainsaw_lv11.png",
    wKnife5: "asset/ink/weapons/v2/dynamite.png",
    wBomb: "asset/ink/weapons/v2/bomb.png",

    // ── 원본 PSD(source_original)에서 추출한 디자인 리소스 ──
    dTitleBg: "asset/ui/design/title_bg.jpg?v=32",
    dTitleFull: "asset/ui/design/title_full.jpg?v=33",
    dTitleLogo: "asset/ui/design/title_logo.webp",
    dTitleStart: "asset/ui/design/title_start.png",
    dCharScreenLala: "asset/ui/design/char_screen_lala.jpg",
    dCharScreenHyunsu: "asset/ui/design/char_screen_hyunsu.jpg",
    dCharBg: "asset/ui/design/char_bg.jpg",
    dCharArrow: "asset/ui/design/char_arrow.png",
    dPillCoin: "asset/ui/design/pill_coin.png",
    dPillGem: "asset/ui/design/pill_gem.png",
    dLockCircle: "asset/ui/design/lock_circle.png",
    dHudPause: "asset/ui/design/hud_pause.png",
    dHudGuide: "asset/ui/design/hud_guide.png",
    dHudDial: "asset/ui/design/hud_dial.png",
    dHudBag: "asset/ui/design/hud_bag.png",
    dBagPanel: "asset/ui/design/bag_panel.png",
    dSlotBg: "asset/ui/design/slot_bg.png",
    dSlotSel: "asset/ui/design/slot_sel.png",
    dGaugeHungerEmpty: "asset/ui/design/gauge_hunger_empty.png",
    dGaugeHungerFill: "asset/ui/design/gauge_hunger_fill.png",
    dGaugeHungerIcon: "asset/ui/design/gauge_hunger_icon.png",
    dGaugeThirstEmpty: "asset/ui/design/gauge_thirst_empty.png",
    dGaugeThirstFill: "asset/ui/design/gauge_thirst_fill.png",
    dGaugeThirstIcon: "asset/ui/design/gauge_thirst_icon.png",
    dGaugeHpEmpty: "asset/ui/design/gauge_hp_empty.png",
    dGaugeHpFill: "asset/ui/design/gauge_hp_fill.png",
    dGaugeHpIcon: "asset/ui/design/gauge_hp_icon.png",
    dIconAxe: "asset/ui/design/icon_axe.png",
    dIconBat: "asset/ui/design/icon_bat.png",
    dIconCan: "asset/ui/design/icon_can.png",
    dIconCrossbow: "asset/ui/design/icon_crossbow.png",
    dIconPickaxe: "asset/ui/design/icon_pickaxe.png",
    dIconStick: "asset/ui/design/icon_stick.png",
    dIconWater: "asset/ui/design/icon_water.png",
    dIconWoodPurple: "asset/ui/design/icon_wood_purple.png",
    dIconMedkit: "asset/ui/design/icon_medkit.png",
    dIconBandage: "asset/ui/design/icon_bandage.png",
    dCoin: "asset/ui/design/coin.png",
    dIconPotion: "asset/ui/design/icon_potion.png",
    dIconFence: "asset/ui/design/icon_fence.png",
    dIconFenceStone: "asset/ui/design/icon_fence_stone.png",
    dIconLantern: "asset/ui/design/icon_lantern.png",
    dIconTrap: "asset/ui/design/icon_trap.png",
    dIconArrow: "asset/ui/design/icon_arrow.png",
    dIconBullet: "asset/ui/design/icon_bullet.png",
    dGem: "asset/ui/design/gem.png",
    placedFence: "asset/world/craft/placed_fence.png",
    placedFenceV: "asset/world/craft/placed_fence_v.png",
    placedLantern: "asset/world/craft/placed_lantern.png",
    ghostPeddler: "asset/world/npc/ghost_peddler.png",
    dailyBoard: "asset/ui/daily/daily_board.png",
    dailySign: "asset/ui/daily/daily_sign.png",
    dailyStamp: "asset/ui/daily/daily_stamp.png",
    dailyCloud: "asset/ui/daily/daily_cloud.png",
    dailyIconCard: "asset/ui/daily/icon_card.png",
    dailyIconGift: "asset/ui/daily/icon_gift.png",
    placedFenceStone: "asset/world/craft/placed_fence_stone.png",
    placedFenceVStone: "asset/world/craft/placed_fence_v_stone.png",
    placedTrap: "asset/world/craft/placed_trap.png",
    placedTrap2: "asset/world/craft/placed_trap2.png",
    placedCatapult: "asset/world/craft/placed_catapult.png",
    dIconTrap2: "asset/ui/design/icon_trap2.png",
    dIconCatapult: "asset/ui/design/icon_catapult.png"
  };

  /** PSD 좌표(2560×1440) → 게임 좌표(1024×576) 변환 배율 */
  const PSD_SCALE = 1024 / 2560;
  const psd = (v) => v * PSD_SCALE;
  const UI_FONT = "Maplestory, 'Malgun Gothic', sans-serif";

  // ───────── 디자인 키트: PSD(캐릭터.psd 정보 패널 · 타이틀 START 버튼) 스타일 공용 UI ─────────
  const UI_PURPLE = 0x8f2df2;
  const UI_PURPLE_HI = 0xa24dff;
  const UI_INK = 0x1e1126;

  /** 반투명 어두운 패널 + 얇은 흰 테두리 (+ 선택: 제목과 구분선) */
  function drawUiPanel(scene, w, h, opts = {}) {
    const g = scene.add.graphics();
    const r = opts.radius ?? 18;
    g.fillStyle(0x000000, 0.35);
    g.fillRoundedRect(-w / 2 + 4, -h / 2 + 8, w, h, r);
    g.fillStyle(opts.fill ?? 0x1b1028, opts.alpha ?? 0.94);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, r);
    g.fillStyle(0xffffff, 0.05);
    g.fillRoundedRect(-w / 2 + 3, -h / 2 + 3, w - 6, Math.min(70, h * 0.3), { tl: r - 2, tr: r - 2, bl: 0, br: 0 });
    g.lineStyle(1.5, 0xffffff, 0.22);
    g.strokeRoundedRect(-w / 2 + 0.75, -h / 2 + 0.75, w - 1.5, h - 1.5, r);
    if (opts.lineY != null) {
      g.fillStyle(0xffffff, 0.45);
      g.fillRect(-w / 2 + 28, opts.lineY, w - 56, 1.5);
    }
    return g;
  }

  /** START 버튼과 같은 알약 버튼(흰 테두리 + 보라 + 광택). variant: primary | secondary | danger */
  function makePillButton(scene, x, y, w, h, label, opts = {}) {
    const variant = opts.variant || "primary";
    const fills = {
      primary: [UI_PURPLE, UI_PURPLE_HI, "#3a1460"],
      secondary: [0x3b2c55, 0x4b3a6b, "#140a22"],
      danger: [0xd23f6c, 0xe5577f, "#4a0d22"]
    }[variant];
    const c = scene.add.container(x, y);
    const g = scene.add.graphics();
    const draw = (hover, down) => {
      g.clear();
      const rr = h / 2;
      g.fillStyle(0x000000, 0.3);
      g.fillRoundedRect(-w / 2, -h / 2 + 4, w, h, rr);
      g.fillStyle(0xffffff, 1);
      g.fillRoundedRect(-w / 2 - 3, -h / 2 - 3, w + 6, h + 6, rr + 3);
      g.fillStyle(hover ? fills[1] : fills[0], 1);
      g.fillRoundedRect(-w / 2, -h / 2 + (down ? 1 : 0), w, h, rr);
      g.fillStyle(0xffffff, down ? 0.06 : 0.16);
      g.fillRoundedRect(-w / 2 + 8, -h / 2 + 4, w - 16, h * 0.42, { tl: rr - 4, tr: rr - 4, bl: 6, br: 6 });
    };
    draw(false, false);
    const t = uiText(scene, 0, 0, label, opts.size || Math.round(h * 0.42), {
      stroke: fills[2],
      strokeThickness: 5
    }).setOrigin(0.5);
    c.add([g, t]);
    c.setSize(w + 6, h + 6);
    c.btnDraw = draw;
    c.btnText = t;
    if (opts.onClick) {
      c.setInteractive({ useHandCursor: true });
      c.on("pointerover", () => draw(true, false));
      c.on("pointerout", () => draw(false, false));
      c.on("pointerdown", () => draw(true, true));
      c.on("pointerup", () => {
        draw(true, false);
        opts.onClick();
      });
    }
    return c;
  }

  /** 메뉴 화면: 1024×576 좌표 그대로, 카메라 확대로 1920×1080 렌더 */
  function setupMenuCamera(scene) {
    scene.cameras.main.setOrigin(0, 0).setZoom(UI_ZOOM).setScroll(0, 0);
  }

  /** 슬롯/가방에 표시할 아이콘 (PSD 디자인 아이콘이 있으면 그것을 사용) */
  function slotIconKeyForEntry(ent) {
    if (!ent) return null;
    if (ent.slotKind === "weapon") {
      if (ent.id === "stick_lv1") return "dIconStick";
      if (ent.id === "bat_lv2") return "dIconBat";
      if (ent.id === "cross_lv1") return "dIconCrossbow";
      if (ent.id === "axe_lv1") return "dIconAxe";
      if (ent.id === "pickaxe_lv1") return "dIconPickaxe";
      return ent.key;
    }
    if (ent.itemId === "food") return "dIconCan";
    if (ent.itemId === "water") return "dIconWater";
    if (ent.itemId === "wood") return "dIconWoodPurple";
    if (ent.itemId === "medkit") return "dIconMedkit";
    if (ent.itemId === "bandage") return "dIconBandage";
    if (ent.itemId === "potion") return "dIconPotion";
    if (ent.itemId === "fence") return "dIconFence";
    if (ent.itemId === "stonefence") return "dIconFenceStone";
    if (ent.itemId === "lantern") return "dIconLantern";
    if (ent.itemId === "trap") return "dIconTrap";
    if (ent.itemId === "trap2") return "dIconTrap2";
    if (ent.itemId === "catapult") return "dIconCatapult";
    if (ent.itemId === "arrow") return "dIconArrow";
    if (ent.itemId === "bullet") return "dIconBullet";
    return ent.key || itemTextureKeyForId(ent.itemId);
  }

  /** PSD 텍스트 스타일(메이플스토리 Bold, 흰색 + 어두운 외곽선) */
  function uiText(scene, x, y, str, size, opts = {}) {
    return scene.add.text(x, y, str, {
      fontFamily: UI_FONT,
      fontSize: `${size}px`,
      fontStyle: opts.light ? "normal" : "bold",
      color: opts.color || "#ffffff",
      stroke: opts.stroke || "#00000000",
      strokeThickness: opts.strokeThickness || 0,
      align: opts.align || "left",
      lineSpacing: opts.lineSpacing || 0,
      wordWrap: opts.wrap ? { width: opts.wrap, useAdvancedWrap: true } : undefined
    });
  }

  /** 화면에 보여줄 아이템·무기 이름 */
  const ITEM_NAMES = {
    bone: "뼛조각",
    stick_lv1: "나뭇가지",
    stick_lv2: "말린물고기",
    wrench_lv3: "스패너",
    knife_lv2: "식칼",
    pickaxe_lv1: "곡괭이",
    axe_lv1: "도끼",
    bat_lv2: "야구방망이",
    katana_lv8: "일본도",
    cross_lv1: "석궁",
    gun_lv2: "권총",
    chainsaw_lv11: "전기톱",
    knife_lv5: "다이너마이트",
    bullet: "권총 총알",
    bomb: "폭탄",
    dynamite: "다이너마이트",
    food: "통조림",
    water: "생수",
    wood: "나무",
    rock: "돌",
    campfire: "모닥불 키트",
    mushroom_medley: "버섯 모둠",
    bandage: "붕대",
    potion: "회복약",
    fence: "나무 울타리",
    stonefence: "돌 울타리",
    lantern: "등불",
    trap: "곰덫 함정",
    trap2: "강화 덫",
    catapult: "투석기",
    arrow: "화살",
    medkit: "구급상자"
  };
  function displayName(idOrEntry) {
    if (!idOrEntry) return "";
    const id = typeof idOrEntry === "string" ? idOrEntry : idOrEntry.slotKind === "weapon" ? idOrEntry.id : idOrEntry.itemId;
    return ITEM_NAMES[id] || id;
  }

  // 제작 패널 위치/크기 (UI 좌표)
  const CRAFT_MENU_W = 360;
  const CRAFT_MENU_H = 292;
  const CRAFT_MENU_X = GAME_W - 16 - CRAFT_MENU_W / 2;
  const CRAFT_MENU_Y = 196 + CRAFT_MENU_H / 2;

  const BEST_DAY_KEY = "lastChildren_bestDay";
  function getBestDay() {
    try {
      const n = parseInt(localStorage.getItem(BEST_DAY_KEY) || "0", 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }
  /** 한 판 최다 처치(죽었든 탈출했든) */
  const BEST_KILLS_ANY_KEY = "lastChildren_bestKillsAny";
  function getBestKillsAny() {
    try {
      const a = parseInt(localStorage.getItem(BEST_KILLS_ANY_KEY) || "0", 10) || 0;
      const b = parseInt(localStorage.getItem("lastChildren_escapeBestKills") || "0", 10) || 0;
      return Math.max(a, b);
    } catch {
      return 0;
    }
  }
  function recordBestKillsAny(n) {
    try {
      if ((n || 0) > getBestKillsAny()) localStorage.setItem(BEST_KILLS_ANY_KEY, String(n));
    } catch {
      /* ignore */
    }
  }

  /** 타이틀 '엔딩 · 기록' 창: 엔딩 4칸(본 것만 열림) + 최고 기록 */
  // ── 한 판 강화 카드: 이번 판 경험치가 차면 3장 중 1장 고르기 (판이 끝나면 사라짐) ──
  const RUN_CARDS = [
    { id: "atk", name: "날카로운 손", desc: "공격력 +12%", max: 5, color: 0xff6b6b },
    { id: "spd", name: "가벼운 발", desc: "이동 속도 +8%", max: 3, color: 0x6be1ff },
    { id: "hp", name: "튼튼한 몸", desc: "최대 HP +15\n바로 HP +15", max: 4, color: 0xff8fb1 },
    { id: "belly", name: "알뜰한 배", desc: "배고픔·목마름이\n12% 느리게 줄어요", max: 3, color: 0xffc46b },
    { id: "gather", name: "채집 손재주", desc: "나무·돌·뼈를 1개 더\n얻을 확률 +25%", max: 3, color: 0x9be36b },
    { id: "leech", name: "흡혈 이빨", desc: "몬스터를 잡을 때마다\nHP +3", max: 3, color: 0xd06bff },
    { id: "luck", name: "행운의 손", desc: "골드 획득 +20%", max: 3, color: 0xffe36b },
    { id: "haste", name: "연타", desc: "공격 속도 +12%", max: 3, color: 0xff9a4d },
    { id: "regen", name: "회복 체질", desc: "5초마다 HP +1", max: 3, color: 0x7dffb0 },
    { id: "lamp", name: "반딧불 눈", desc: "밤 어둠이\n18% 옅어져요", max: 2, color: 0xb6a6ff },
    { id: "supply", name: "보급 상자", desc: "식량 1개 + 물 1개\n바로 받기", max: 99, color: 0xc8b08a }
  ];
  /** n번째 카드까지 필요한 이번 판 경험치 (50, 80, 110 …) */
  function runCardNeed(n) {
    return 50 + 30 * n;
  }
  function applyRunBuffStats(stats, b) {
    const s = { ...stats };
    b = b || {};
    s.atkMul = (s.atkMul || 1) * Math.pow(1.12, b.atk || 0);
    s.maxHp = Math.round(s.maxHp + 15 * (b.hp || 0));
    s.hungerMul = (s.hungerMul || 1) * Math.pow(0.88, b.belly || 0);
    s.thirstMul = (s.thirstMul || 1) * Math.pow(0.88, b.belly || 0);
    s.goldMul = (s.goldMul || 1) * Math.pow(1.2, b.luck || 0);
    return s;
  }

  // ── 매일 도전(실제 날짜 기준) · 출석 보상: 보상은 골드(영구 강화에 사용) ──
  const DAILY_CH_KEY = "lastChildren_dailyCh_v1";
  const ATTEND_KEY = "lastChildren_attend_v1";
  const DAILY_CH_POOL = [
    { id: "kill", target: 30, label: (n) => `몬스터 ${n}마리 처치` },
    { id: "wood", target: 20, label: (n) => `나무 ${n}번 베기` },
    { id: "mush", target: 6, label: (n) => `버섯 ${n}개 먹기` },
    { id: "day", target: 4, label: (n) => `DAY ${n}까지 살아남기` },
    { id: "night", target: 2, label: (n) => `나이트 습격 ${n}번 버티기` },
    { id: "craft", target: 5, label: (n) => `물건 ${n}번 제작하기` },
    { id: "fence", target: 3, label: (n) => `울타리 ${n}개 세우기` },
    { id: "card", target: 3, label: (n) => `강화 카드 ${n}장 고르기` }
  ];
  const DAILY_CH_REWARD = 20;
  const ATTEND_REWARDS = [10, 15, 20, 25, 30, 40, 100];
  function localDateStr(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function yesterdayStr() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return localDateStr(d);
  }
  function getDailyCh() {
    const t = localDateStr();
    let o = readJsonKey(DAILY_CH_KEY);
    if (o.date !== t || !Array.isArray(o.list)) {
      let h = 7;
      for (const c of t) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
      const idx = [];
      while (idx.length < 3) {
        const i = h % DAILY_CH_POOL.length;
        if (!idx.includes(i)) idx.push(i);
        h = (Math.imul(h, 1103515245) + 12345) >>> 0;
      }
      o = { date: t, list: idx.map((i) => ({ id: DAILY_CH_POOL[i].id, target: DAILY_CH_POOL[i].target, prog: 0, claimed: false })) };
      writeJsonKey(DAILY_CH_KEY, o);
    }
    return o;
  }
  function dailyChLabel(m) {
    const d = DAILY_CH_POOL.find((p) => p.id === m.id);
    return d ? d.label(m.target) : m.id;
  }
  /** 매일 도전 진행. asMax면 최댓값으로 기록(DAY 도달). 새로 완료된 도전 이름 배열을 돌려줌 */
  function bumpDailyCh(id, n = 1, asMax = false) {
    const o = getDailyCh();
    const done = [];
    let changed = false;
    o.list.forEach((m) => {
      if (m.id !== id || m.prog >= m.target) return;
      m.prog = Math.min(m.target, asMax ? Math.max(m.prog, n) : m.prog + n);
      changed = true;
      if (m.prog >= m.target) done.push(dailyChLabel(m));
    });
    if (changed) writeJsonKey(DAILY_CH_KEY, o);
    return done;
  }
  function claimDailyCh(i, mul = 1) {
    const o = getDailyCh();
    const m = o.list[i];
    if (!m || m.claimed || m.prog < m.target) return 0;
    m.claimed = true;
    writeJsonKey(DAILY_CH_KEY, o);
    const g = DAILY_CH_REWARD * mul;
    setGold(getGold() + g);
    return g;
  }

  /**
   * 보상형 광고. 안드로이드 앱(Capacitor + AdMob)이 window.LCAds = { show(placement) → Promise<boolean> }를 넣어주면 켜짐.
   * 웹·스팀 버전에서는 버튼이 안 보임(스팀은 광고 보상 금지). 주소에 ?adtest=1을 붙이면 3초짜리 테스트 화면으로 확인 가능.
   */
  function rewardedAdAvailable() {
    try {
      if (window.LCAds && typeof window.LCAds.show === "function") return window.LCAds.available ? !!window.LCAds.available() : true;
      return /[?&]adtest=1/.test(location.search);
    } catch {
      return false;
    }
  }
  function showRewardedAd(scene, placement, onReward) {
    if (window.LCAds && typeof window.LCAds.show === "function") {
      // 광고가 재생되는 동안 배경음 멈춤 (토스 검수 항목)
      try {
        scene.sound.pauseAll();
      } catch {
        /* ignore */
      }
      const resume = () => {
        try {
          scene.sound.resumeAll();
        } catch {
          /* ignore */
        }
      };
      Promise.resolve(window.LCAds.show(placement))
        .then((ok) => {
          resume();
          if (ok) onReward();
          else scene.flashInfo?.("광고를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
        })
        .catch(resume);
      return;
    }
    const D = 400;
    const bg = scene.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x000000, 0.93).setScrollFactor(0).setDepth(D).setInteractive();
    const t = uiText(scene, GAME_W / 2, GAME_H / 2, "광고 자리 (테스트)\n3", 22, { align: "center", lineSpacing: 8 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 1);
    let n = 3;
    const tick = () => {
      n--;
      if (!t.active) return;
      t.setText(`광고 자리 (테스트)\n${n}`);
      if (n <= 0) {
        bg.destroy();
        t.destroy();
        onReward();
      } else setTimeout(tick, 1000);
    };
    setTimeout(tick, 1000);
  }
  function getAttend() {
    const a = readJsonKey(ATTEND_KEY);
    return { streak: a.streak || 0, last: a.last || "" };
  }
  function attendCanClaim() {
    return getAttend().last !== localDateStr();
  }
  /** 오늘 받을 출석 칸(1~7). 어제 받았으면 이어서, 아니면 1일부터 */
  function attendNextDay() {
    const a = getAttend();
    return a.last === yesterdayStr() ? (a.streak % 7) + 1 : 1;
  }
  function claimAttend() {
    if (!attendCanClaim()) return 0;
    const day = attendNextDay();
    const g = ATTEND_REWARDS[day - 1];
    writeJsonKey(ATTEND_KEY, { streak: day, last: localDateStr() });
    setGold(getGold() + g);
    return g;
  }
  /** 메뉴 화면용 짧은 알림 (위쪽 가운데에 잠깐) */
  function showMiniToast(scene, msg) {
    const t = uiText(scene, GAME_W / 2, 74, msg, 17, { color: "#ffffff", stroke: "#24123d", strokeThickness: 5 }).setOrigin(0.5).setDepth(9999);
    const w = t.width + 36;
    const bg = scene.add.graphics().setDepth(9998);
    bg.fillStyle(0x2a1446, 0.92);
    bg.fillRoundedRect(GAME_W / 2 - w / 2, 74 - 20, w, 40, 20);
    bg.lineStyle(2, 0xffd86a, 0.9);
    bg.strokeRoundedRect(GAME_W / 2 - w / 2, 74 - 20, w, 40, 20);
    scene.tweens.add({ targets: [t, bg], alpha: 0, delay: 2200, duration: 500, onComplete: () => (t.destroy(), bg.destroy()) });
  }
  /** 처음 온 사람 환영 선물 (친구 초대로 들어온 친구도 받아요). 기기당 1번 */
  const WELCOME_KEY = "lastChildren_welcomeGift_v1";
  const WELCOME_GOLD = 50;
  function claimWelcomeGift() {
    try {
      if (localStorage.getItem(WELCOME_KEY) === "1") return 0;
      localStorage.setItem(WELCOME_KEY, "1");
      setGold(getGold() + WELCOME_GOLD);
      return WELCOME_GOLD;
    } catch {
      return 0;
    }
  }
  /** 출석 미리보기 문구: 오늘 받을 것 / 내일 받을 것 (7일째는 큰 보상 강조) */
  function attendPreviewText() {
    if (attendCanClaim()) {
      const d = attendNextDay();
      return d === 7 ? `🎁 오늘 7일째! +${ATTEND_REWARDS[6]}G` : `오늘 출석 +${ATTEND_REWARDS[d - 1]}G`;
    }
    const tomorrow = (getAttend().streak % 7) + 1;
    return tomorrow === 7 ? `🎁 내일 7일째 +${ATTEND_REWARDS[6]}G!` : `내일 출석 +${ATTEND_REWARDS[tomorrow - 1]}G`;
  }
  function dailyHasReward() {
    return attendCanClaim() || getDailyCh().list.some((m) => m.prog >= m.target && !m.claimed);
  }

  /** 타이틀 '매일 도전' 창: 7일 출석 + 오늘의 도전 3개 (골드는 영구 강화에 사용) */
  const DAILY_CH_ICON = { kill: "dIconBat", wood: "itemTree", mush: "objMushroom4", day: "dHudDial", night: "dIconLantern", craft: "dIconPickaxe", fence: "dIconFence", card: "dailyIconCard" };
  function openDailyPanel(scene, onClose) {
    const depth = 300;
    const root = scene.add.container(GAME_W / 2, GAME_H / 2).setDepth(depth);
    const block = scene.add.zone(GAME_W / 2, GAME_H / 2, GAME_W, GAME_H).setInteractive().setDepth(depth - 1);
    const PW = 800;
    const PH = 470;
    const BROWN = "#7a3f17";
    root.add(scene.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x0b0516, 0.72));
    // 나무 액자 + 양피지
    root.add(scene.add.image(0, 8, "dailyBoard").setDisplaySize(PW, PH));
    // 엿보는 보따리장수 유령
    const ghost = scene.add.image(-PW / 2 + 52, -PH / 2 + 34, "ghostPeddler").setAngle(-12);
    fitToHeight(ghost, 108);
    root.add(ghost);
    scene.tweens.add({ targets: ghost, y: ghost.y - 5, angle: -8, duration: 1300, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    // 나무 간판 제목
    root.add(scene.add.image(0, -PH / 2 + 18, "dailySign").setDisplaySize(372, 74));
    root.add(uiText(scene, 0, -PH / 2 + 17, "매일 도전 · 출석", 30, { color: "#fff6e2", stroke: "#4a2410", strokeThickness: 7 }).setOrigin(0.5));
    // 구름 장식
    const c1 = scene.add.image(-PW / 2 + 36, PH / 2 + 4, "dailyCloud").setScale(0.46);
    const c2 = scene.add.image(PW / 2 - 30, PH / 2 + 8, "dailyCloud").setScale(0.42).setFlipX(true);
    root.add([c1, c2]);
    const zones = [];
    let body = null;
    /** 도장 쾅! + 날짜 칸이 금빛으로 빛남 */
    const stampFx = (x, by, day) => {
      const BW = 88;
      const BH = 84;
      const ang = -12 + ((day * 37) % 20);
      const st = scene.add.image(x, by + 10, "dailyStamp").setAngle(ang + 18).setAlpha(0);
      const endScale = 62 / st.width;
      st.setScale(endScale * 2.6);
      body.add(st);
      playSfx(scene, "sfxPaper", 0.5);
      scene.tweens.add({
        targets: st,
        scale: endScale,
        angle: ang,
        alpha: 1,
        duration: 210,
        ease: "Cubic.easeIn",
        onComplete: () => {
          playSfx(scene, "sfxCoin", 0.55);
          // 칸 전체가 번쩍
          const glow = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
          glow.fillStyle(0xffe27a, 1);
          glow.fillRoundedRect(-BW / 2 - 4, -BH / 2 - 4, BW + 8, BH + 8, 16);
          glow.setPosition(x, by);
          body.add(glow);
          scene.tweens.add({ targets: glow, alpha: { from: 0.85, to: 0 }, scale: { from: 1, to: 1.25 }, duration: 650, ease: "Quad.easeOut", onComplete: () => glow.destroy() });
          // 테두리 빛 링
          const ring = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
          ring.lineStyle(5, 0xffd34d, 1);
          ring.strokeRoundedRect(-BW / 2, -BH / 2, BW, BH, 14);
          ring.setPosition(x, by);
          body.add(ring);
          scene.tweens.add({ targets: ring, alpha: { from: 1, to: 0.35 }, duration: 380, yoyo: true, repeat: 2, onComplete: () => ring.destroy() });
          // 반짝이 퍼짐
          for (let k = 0; k < 10; k++) {
            const a = (k / 10) * Math.PI * 2 + Math.random() * 0.3;
            const sp = uiText(scene, x, by, "✦", 12 + Math.random() * 10, { color: k % 2 ? "#ffe27a" : "#ffffff" }).setOrigin(0.5);
            body.add(sp);
            const r = 58 + Math.random() * 30;
            scene.tweens.add({ targets: sp, x: x + Math.cos(a) * r, y: by + Math.sin(a) * r * 0.8, alpha: 0, scale: 0.4, duration: 620 + Math.random() * 200, ease: "Quad.easeOut", onComplete: () => sp.destroy() });
          }
          // 판이 살짝 흔들림
          scene.tweens.add({ targets: root, x: { from: GAME_W / 2 + 4, to: GAME_W / 2 }, duration: 160, ease: "Bounce.easeOut" });
        }
      });
    };
    const header = (y, text) => {
      body.add(uiText(scene, 0, y, `✦ ${text} ✦`, 16, { color: BROWN, stroke: "#fff4dc", strokeThickness: 3 }).setOrigin(0.5));
    };
    const render = (justDay = 0) => {
      zones.forEach((z) => z.destroy());
      zones.length = 0;
      body?.destroy();
      body = scene.add.container(0, 0);
      root.add(body);
      // 보유 골드 (오른쪽 위)
      const gp = scene.add.graphics();
      gp.fillStyle(0x2a1446, 0.92);
      gp.fillRoundedRect(PW / 2 - 186, -PH / 2 - 2, 170, 36, 18);
      gp.lineStyle(2, 0x6b4aa0, 1);
      gp.strokeRoundedRect(PW / 2 - 186, -PH / 2 - 2, 170, 36, 18);
      body.add(gp);
      const coin = scene.add.image(PW / 2 - 166, -PH / 2 + 16, "dCoin");
      fitToHeight(coin, 24);
      body.add(coin);
      body.add(uiText(scene, PW / 2 - 148, -PH / 2 + 16, `보유 골드 ${getGold().toLocaleString("en-US")}G`, 14, { color: "#ffe39a" }).setOrigin(0, 0.5));
      // 출석 7칸
      const can = attendCanClaim();
      const a = getAttend();
      const next = can ? attendNextDay() : 0;
      const got = can ? next - 1 : a.streak;
      header(-PH / 2 + 84, can ? "출석 보상 · 오늘 칸을 눌러 도장을 받으세요" : `출석 보상 · 오늘은 받았어요. 내일은 +${ATTEND_REWARDS[(a.streak % 7)]}G!`);
      const BW = 88;
      const BH = 84;
      const by = -PH / 2 + 154;
      ATTEND_REWARDS.forEach((g, i) => {
        const day = i + 1;
        const x = (i - 3) * (BW + 10);
        const done = day <= got;
        const today = can && day === next;
        const big = day === 7;
        const gr = scene.add.graphics();
        if (today) {
          gr.fillStyle(0xffe27a, 0.35);
          gr.fillRoundedRect(x - BW / 2 - 7, by - BH / 2 - 7, BW + 14, BH + 14, 18);
        }
        gr.fillStyle(0x24123d, 1);
        gr.fillRoundedRect(x - BW / 2, by - BH / 2 + 3, BW, BH, 14);
        gr.fillStyle(done ? 0xf7e6ea : today ? 0x7b4fd0 : big ? 0x5a2a86 : 0x4a3278, 1);
        gr.fillRoundedRect(x - BW / 2, by - BH / 2, BW, BH, 14);
        gr.fillStyle(0xffffff, done ? 0.35 : 0.1);
        gr.fillRoundedRect(x - BW / 2 + 5, by - BH / 2 + 4, BW - 10, 14, 7);
        gr.lineStyle(3, today ? 0xffd34d : big ? 0xff8fd8 : done ? 0xe6c3cf : 0x2a1446, 1);
        gr.strokeRoundedRect(x - BW / 2, by - BH / 2, BW, BH, 14);
        body.add(gr);
        body.add(uiText(scene, x, by - 24, `${day}일`, 14, { color: done ? "#8a5a6a" : "#f2e8ff", stroke: done ? "#fff7f9" : "#24123d", strokeThickness: 3 }).setOrigin(0.5));
        if (done && day === justDay) {
          stampFx(x, by, day);
        } else if (done) {
          const st = scene.add.image(x, by + 10, "dailyStamp").setDisplaySize(62, 62).setAngle(-12 + ((day * 37) % 20));
          body.add(st);
        } else {
          body.add(uiText(scene, x, by + 8, `${g}G`, big ? 22 : 20, { color: big ? "#ffd0f0" : "#ffd86a", stroke: "#24123d", strokeThickness: 4 }).setOrigin(0.5));
          if (today) body.add(uiText(scene, x, by + 31, "받기!", 12, { color: "#ffffff" }).setOrigin(0.5));
        }
        if (big) {
          const gift = scene.add.image(x + 22, by - BH / 2 - 6, "dailyIconGift");
          fitToHeight(gift, 34);
          body.add(gift);
          scene.tweens.add({ targets: gift, angle: { from: -8, to: 8 }, duration: 700, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        }
        if (today) {
          scene.tweens.add({ targets: gr, alpha: { from: 1, to: 0.8 }, duration: 600, yoyo: true, repeat: -1 });
          const z = scene.add.zone(GAME_W / 2 + x, GAME_H / 2 + by, BW, BH).setInteractive({ useHandCursor: true }).setDepth(depth + 2);
          z.on("pointerup", () => {
            const n = claimAttend();
            if (!n) return;
            render(day);
          });
          zones.push(z);
        }
      });
      // 오늘의 도전 3개
      const o = getDailyCh();
      const my = -PH / 2 + 232;
      header(my, "오늘의 도전 · 게임을 하면 자동으로 채워져요");
      const RW = 700;
      o.list.forEach((m, i) => {
        const y = my + 40 + i * 46;
        const ok = m.prog >= m.target;
        const gr = scene.add.graphics();
        gr.fillStyle(0x24123d, 1);
        gr.fillRoundedRect(-RW / 2, y - 19, RW, 42, 21);
        gr.fillStyle(0x45306e, 1);
        gr.fillRoundedRect(-RW / 2, y - 21, RW, 40, 20);
        gr.lineStyle(2.5, 0x24123d, 1);
        gr.strokeRoundedRect(-RW / 2, y - 21, RW, 40, 20);
        body.add(gr);
        const ik = DAILY_CH_ICON[m.id];
        if (ik && scene.textures.exists(ik)) {
          const ic = scene.add.image(-RW / 2 + 32, y - 1, ik);
          fitToHeight(ic, 30);
          if (ic.displayWidth > 34) ic.setDisplaySize(34, (34 * ic.height) / ic.width);
          body.add(ic);
        }
        body.add(uiText(scene, -RW / 2 + 60, y - 1, dailyChLabel(m), 15, { color: "#ffffff" }).setOrigin(0, 0.5));
        const bx = -80;
        const bw = 130;
        const bar = scene.add.graphics();
        bar.fillStyle(0x140a22, 1);
        bar.fillRoundedRect(bx, y - 7, bw, 12, 6);
        bar.fillStyle(ok ? 0x8eff9a : 0xffd34d, 1);
        bar.fillRoundedRect(bx, y - 7, Math.max(6, bw * Math.min(1, m.prog / m.target)), 12, 6);
        body.add(bar);
        body.add(uiText(scene, bx + bw + 12, y - 1, `${m.prog}/${m.target}`, 15, { color: "#d9ccf2" }).setOrigin(0, 0.5));
        const btnX = RW / 2 - 60;
        const label = m.claimed ? "완료" : ok ? `받기 ${DAILY_CH_REWARD}G` : `${DAILY_CH_REWARD}G`;
        const bg2 = scene.add.graphics();
        bg2.fillStyle(m.claimed ? 0x3a2c55 : ok ? 0x9b3df5 : 0x7d63b8, 1);
        bg2.fillRoundedRect(btnX - 54, y - 16, 108, 30, 15);
        bg2.fillStyle(0xffffff, m.claimed ? 0.05 : 0.16);
        bg2.fillRoundedRect(btnX - 48, y - 14, 96, 10, 5);
        body.add(bg2);
        body.add(uiText(scene, btnX, y - 1, label, 15, { color: m.claimed ? "#8c7fa8" : "#ffffff", stroke: "#2a1446", strokeThickness: m.claimed ? 0 : 3 }).setOrigin(0.5));
        if (ok && !m.claimed) {
          const z = scene.add.zone(GAME_W / 2 + btnX, GAME_H / 2 + y, 112, 34).setInteractive({ useHandCursor: true }).setDepth(depth + 2);
          z.on("pointerup", () => {
            if (claimDailyCh(i)) playSfx(scene, "sfxCoin", 0.5);
            render();
          });
          zones.push(z);
          // 광고 보고 2배 (안드로이드 앱에서만)
          if (rewardedAdAvailable()) {
            const ax = btnX - 116;
            const ag = scene.add.graphics();
            ag.fillStyle(0x2f9e5a, 1);
            ag.fillRoundedRect(ax - 52, y - 16, 104, 30, 15);
            body.add(ag);
            body.add(uiText(scene, ax, y - 1, `▶ 광고 ${DAILY_CH_REWARD * 2}G`, 13, { color: "#ffffff" }).setOrigin(0.5));
            const az = scene.add.zone(GAME_W / 2 + ax, GAME_H / 2 + y, 108, 34).setInteractive({ useHandCursor: true }).setDepth(depth + 2);
            az.on("pointerup", () =>
              showRewardedAd(scene, "daily_x2", () => {
                if (claimDailyCh(i, 2)) playSfx(scene, "sfxCoin", 0.6);
                render();
              })
            );
            zones.push(az);
          }
        }
      });
      let canInvite = false;
      try {
        canInvite = !!(window.LCToss && window.LCToss.inviteAvailable && window.LCToss.inviteAvailable());
      } catch {
        canInvite = false;
      }
      if (canInvite) {
        // 토스 공유 리워드: 친구에게 보낼 때마다 골드
        const iy = PH / 2 - 54;
        const ig = scene.add.graphics();
        ig.fillStyle(0x24123d, 1);
        ig.fillRoundedRect(-150, iy - 16, 300, 36, 18);
        ig.fillStyle(0x3d7bff, 1);
        ig.fillRoundedRect(-150, iy - 18, 300, 36, 18);
        ig.fillStyle(0xffffff, 0.16);
        ig.fillRoundedRect(-142, iy - 15, 284, 11, 6);
        body.add(ig);
        body.add(uiText(scene, 0, iy, "👥 친구 초대하고 골드 받기", 15, { color: "#ffffff", stroke: "#12224a", strokeThickness: 3 }).setOrigin(0.5));
        const iz = scene.add.zone(GAME_W / 2, GAME_H / 2 + iy, 300, 38).setInteractive({ useHandCursor: true }).setDepth(depth + 2);
        iz.on("pointerup", () => {
          let total = 0;
          window.LCToss.invite(
            (amount) => {
              if (amount > 0) {
                total += amount;
                setGold(getGold() + amount);
              }
            },
            (sent) => {
              if (total > 0) playSfx(scene, "sfxCoin", 0.6);
              render();
              if (sent > 0) showMiniToast(scene, total > 0 ? `친구 ${sent}명에게 보냈어요! +${total}G` : `친구 ${sent}명에게 보냈어요!`);
            }
          );
        });
        zones.push(iz);
      } else {
        body.add(uiText(scene, 0, PH / 2 - 52, "◆ 매일 자정에 새 도전이 열려요 · 골드는 캐릭터 화면의 영구 강화에 써요 ◆", 12, { color: "#8a5a3a" }).setOrigin(0.5));
      }
    };
    render();
    const closeY = GAME_H / 2 + PH / 2 - 6;
    const close = makePillButton(scene, GAME_W / 2, closeY, 170, 46, "닫기", { size: 19 }).setDepth(depth + 1);
    const closeZone = scene.add.zone(GAME_W / 2, closeY, 180, 52).setInteractive({ useHandCursor: true }).setDepth(depth + 2);
    root.setAlpha(0).setScale(0.96);
    scene.tweens.add({ targets: root, alpha: 1, scale: 1, duration: 220, ease: "Back.easeOut" });
    const done = () => {
      zones.forEach((z) => z.destroy());
      root.destroy();
      block.destroy();
      close.destroy();
      closeZone.destroy();
      scene.input.keyboard?.off("keydown-ESC", done);
      onClose?.();
    };
    closeZone.on("pointerup", () => {
      playSfx(scene, "sfxPaper", 0.4);
      done();
    });
    scene.input.keyboard?.once("keydown-ESC", done);
  }

  function openRecordsPanel(scene, onClose) {
    const depth = 300;
    const root = scene.add.container(GAME_W / 2, GAME_H / 2).setDepth(depth);
    const block = scene.add.zone(GAME_W / 2, GAME_H / 2, GAME_W, GAME_H).setInteractive().setDepth(depth - 1);
    const dim = scene.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.7);
    const PW = 780;
    const PH = 470;
    const bg = drawUiPanel(scene, PW, PH, { lineY: -PH / 2 + 58 });
    root.add([dim, bg]);
    root.add(uiText(scene, 0, -PH / 2 + 30, "엔딩 · 기록", 24, { stroke: "#140a22", strokeThickness: 5 }).setOrigin(0.5));
    const seen = readJsonKey(ENDINGS_KEY);
    const nSeen = ENDINGS.filter((e) => seen[e.id]).length;
    root.add(uiText(scene, -PW / 2 + 32, -PH / 2 + 80, `엔딩 수집  ${nSeen} / ${ENDINGS.length}`, 16, { color: "#ffd86a" }).setOrigin(0, 0.5));
    const CW = 170;
    const CH = 150;
    const cy = -PH / 2 + 180;
    ENDINGS.forEach((e, i) => {
      const cx = (i - (ENDINGS.length - 1) / 2) * (CW + 16);
      const got = !!seen[e.id];
      const g = scene.add.graphics();
      g.fillStyle(got ? 0x2e2048 : 0x120b1c, 0.95);
      g.fillRoundedRect(cx - CW / 2, cy - CH / 2, CW, CH, 14);
      g.lineStyle(2, got ? Phaser.Display.Color.HexStringToColor(e.color).color : 0x4a3d63, got ? 0.9 : 0.6);
      g.strokeRoundedRect(cx - CW / 2, cy - CH / 2, CW, CH, 14);
      root.add(g);
      root.add(uiText(scene, cx, cy - 40, got ? "★" : "?", got ? 30 : 34, { color: got ? e.color : "#5d4f78", stroke: "#140a22", strokeThickness: 4 }).setOrigin(0.5));
      root.add(uiText(scene, cx, cy + 4, got ? e.name : "???", 15, { color: got ? e.color : "#8c7fa8" }).setOrigin(0.5));
      root.add(uiText(scene, cx, cy + 38, e.hint, 11, { light: true, color: got ? "#e8dcf5" : "#a89ac2", align: "center", wrap: CW - 20 }).setOrigin(0.5));
      if (got) root.add(uiText(scene, cx, cy + CH / 2 - 14, `${seen[e.id]}번 봄`, 10, { light: true, color: "#c9bde0" }).setOrigin(0.5));
    });
    // 최고 기록
    const ry = cy + CH / 2 + 34;
    root.add(uiText(scene, -PW / 2 + 32, ry, "최고 기록", 16, { color: "#ffd86a" }).setOrigin(0, 0.5));
    const byChar = readJsonKey(ESCAPE_BY_CHAR_KEY);
    const best = getBestDay();
    const rank = getDayRankInfo(Math.max(1, best));
    const recs = [
      ["최고 생존", best > 0 ? `DAY ${best}` : "-"],
      ["최고 칭호", best > 0 ? `「${rank.title}」` : "-"],
      ["한 판 최다 처치", `${getBestKillsAny()}마리`],
      ["탈출 횟수", `라라 ${byChar.lala || 0}번 · 현수 ${byChar.hyunsu || 0}번`]
    ];
    recs.forEach(([k, v], i) => {
      const x = (i % 2 === 0 ? -1 : 1) * (PW / 4);
      const y = ry + 34 + Math.floor(i / 2) * 32;
      root.add(uiText(scene, x - 150, y, k, 14, { light: true, color: "#c9bde0" }).setOrigin(0, 0.5));
      root.add(uiText(scene, x + 150, y, v, 15, { color: "#ffffff" }).setOrigin(1, 0.5));
    });
    const close = makePillButton(scene, GAME_W / 2, GAME_H / 2 + PH / 2 - 34, 150, 40, "닫기", { size: 17, variant: "secondary" }).setDepth(depth + 1);
    const closeZone = scene.add.zone(GAME_W / 2, GAME_H / 2 + PH / 2 - 34, 160, 46).setInteractive({ useHandCursor: true }).setDepth(depth + 2);
    root.setAlpha(0).setScale(0.96);
    scene.tweens.add({ targets: root, alpha: 1, scale: 1, duration: 220, ease: "Back.easeOut" });
    const done = () => {
      root.destroy();
      block.destroy();
      close.destroy();
      closeZone.destroy();
      scene.input.keyboard?.off("keydown-ESC", done);
      onClose?.();
    };
    closeZone.on("pointerup", () => {
      playSfx(scene, "sfxPaper", 0.4);
      done();
    });
    scene.input.keyboard?.once("keydown-ESC", done);
  }

  function recordBestDay(day) {
    try {
      if (day > getBestDay()) localStorage.setItem(BEST_DAY_KEY, String(day));
    } catch {
      /* ignore */
    }
  }

  const AUDIO = {
    bgmMenu: "asset/music/bg_music_game_start.mp3",
    bgmPlay: "asset/music/bg_music_play.mp3",
    bgmGameover: "asset/music/bg_music_gameover2.mp3",
    bgmGrave: "asset/music/bg_music_grave.mp3",
    bgmRaid: "asset/music/bg_music_raid.mp3",
    bgmBoss: "asset/music/bg_music_boss.mp3",
    sfxStartBtn: "asset/music/sound_effect_start_btn.mp3",
    sfxMonsterDie: "asset/music/sound_effect_monster_die.mp3",
    // 타격감용 효과음(합성)
    sfxSwing: "asset/music/sfx_swing.mp3",
    sfxSwingHeavy: "asset/music/sfx_swing_heavy.mp3",
    sfxHitBlunt: "asset/music/sfx_hit_blunt.mp3",
    sfxHitBlunt2: "asset/music/sfx_hit_blunt2.mp3",
    sfxHitSharp: "asset/music/sfx_hit_sharp.mp3",
    sfxHitArrow: "asset/music/sfx_hit_arrow.mp3",
    sfxBow: "asset/music/sfx_bow.mp3",
    sfxMonsterHurt: "asset/music/sfx_monster_hurt.mp3",
    sfxMonsterHurt2: "asset/music/sfx_monster_hurt2.mp3",
    sfxBreakWood: "asset/music/sfx_break_wood.mp3",
    sfxBreakRock: "asset/music/sfx_break_rock.mp3",
    sfxPickup: "asset/music/sfx_pickup.mp3",
    sfxPickupWeapon: "asset/music/sfx_pickup_weapon.mp3",
    sfxStep: "asset/music/sfx_step.mp3",
    sfxCoin: "asset/music/sfx_coin.mp3",
    sfxBuy: "asset/music/sfx_buy.mp3",
    sfxDeny: "asset/music/sfx_deny.mp3",
    sfxTar: "asset/music/sfx_tar.mp3",
    sfxBubble: "asset/music/sfx_bubble.mp3",
    sfxBoom: "asset/music/sfx_boom.mp3",
    sfxUfo: "asset/music/sfx_ufo.mp3",
    sfxLevelUp: "asset/music/sfx_levelup.mp3",
    sfxSlamWarn: "asset/music/sfx_slam_warn.mp3",
    sfxSlam: "asset/music/sfx_slam.mp3",
    sfxStun: "asset/music/sfx_stun.mp3",
    sfxTitle: "asset/music/sfx_title.mp3",
    sfxBeam: "asset/music/sfx_beam.mp3",
    sfxPaper: "asset/music/sfx_paper.mp3",
    sfxThrow: "asset/music/sfx_throw.mp3",
    sfxFuse: "asset/music/sfx_fuse.mp3",
    sfxBossSiren: "asset/music/sfx_boss_siren.mp3",
    sfxSpit: "asset/music/sfx_spit.mp3",
    sfxPluck: "asset/music/sfx_pluck.mp3",
    sfxChomp: "asset/music/sfx_chomp.mp3",
    sfxEat: "asset/music/sfx_eat.mp3",
    sfxDrink: "asset/music/sfx_drink.mp3",
    sfxHeal: "asset/music/sfx_heal.mp3",
    sfxBandage: "asset/music/sfx_bandage.mp3",
    sfxPlace: "asset/music/sfx_place.mp3",
    sfxIgnite: "asset/music/sfx_ignite.mp3",
    sfxCraft: "asset/music/sfx_craft.mp3"
  };

  const BGM_KEYS = ["bgmMenu", "bgmPlay", "bgmGameover", "bgmGrave", "bgmRaid", "bgmBoss"];
  /** 배경음 기본 음량: 파일은 모두 비슷한 크기(약 -14 LUFS)로 맞춰 두어서 같은 값으로 재생 */
  const BGM_VOL = { bgmMenu: 0.4, bgmPlay: 0.4, bgmGameover: 0.38, bgmGrave: 0.4, bgmRaid: 0.4, bgmBoss: 0.4 };

  function stopAllBgm(scene) {
    if (!scene.sound) return;
    BGM_KEYS.forEach((k) => {
      if (scene.cache.audio.exists(k)) scene.sound.stopByKey(k);
    });
  }

  function playBgm(scene, key, volume = 0.4) {
    if (!scene.sound || !scene.cache.audio.exists(key)) return;
    const cur = scene.sound.get(key);
    if (cur && cur.isPlaying) return;
    stopAllBgm(scene);
    const settings = getGameSettings();
    scene.sound.play(key, { loop: true, volume: volume * settings.masterVolume });
    const snd = scene.sound.get(key);
    if (snd) snd.__baseVol = volume; // 볼륨 바꿀 때 지금 나오는 배경음에도 바로 적용하려고 기본값 기억
  }

  /** 배경음을 부드럽게 바꾸기: 지금 곡은 줄이며 멈추고, 새 곡은 0에서 키움 */
  function crossfadeBgm(scene, key, fadeMs = 1200) {
    if (!scene.sound || !scene.cache.audio.exists(key)) return;
    const base = BGM_VOL[key] ?? 0.4;
    const master = getGameSettings().masterVolume;
    BGM_KEYS.forEach((k) => {
      if (k === key) return;
      scene.sound.getAll(k).forEach((snd) => {
        if (!snd.isPlaying || snd.__fadingOut) return;
        snd.__fadingOut = true;
        snd.__baseVol = null;
        scene.tweens.add({ targets: snd, volume: 0, duration: fadeMs, onComplete: () => (snd.stop(), (snd.__fadingOut = false)) });
      });
    });
    let cur = scene.sound.get(key);
    if (cur && cur.isPlaying && !cur.__fadingOut) return;
    if (cur && cur.__fadingOut) {
      scene.tweens.killTweensOf(cur);
      cur.__fadingOut = false;
    } else {
      cur = scene.sound.add(key, { loop: true, volume: 0 });
      cur.play();
    }
    cur.__baseVol = base;
    scene.tweens.add({ targets: cur, volume: base * master, duration: fadeMs });
  }

  /** 전체 볼륨을 바꾸면 이미 재생 중(일시정지 포함)인 배경음에도 바로 반영 */
  function applyMasterVolumeToPlaying(scene) {
    const vol = getGameSettings().masterVolume;
    (scene?.sound?.sounds || []).forEach((snd) => {
      if (snd && snd.__baseVol != null && typeof snd.setVolume === "function") snd.setVolume(snd.__baseVol * vol);
    });
  }

  function playSfx(scene, key, volume = 0.55) {
    if (!scene.sound || !scene.cache.audio.exists(key)) return;
    const settings = getGameSettings();
    scene.sound.play(key, { volume: volume * settings.masterVolume });
  }

  /**
   * 무기 (1115_무기정리.psd): lv = 표시 레벨, level = 전투 등급(몬스터 레벨 대비 배율)
   * 내구성은 레벨이 오를수록 높아짐. 곡괭이(돌·크리스탈)·도끼(나무)는 채집 특화 대신 내구성 낮음.
   */
  /** 무기 사거리는 항상 최신 WEAPONS 표 기준(예전 저장 데이터 보정) */
  function weaponRangeOf(w) {
    if (!w) return 60;
    if (w.fist) return w.range;
    const t = WEAPONS.find((x) => x.id === w.id);
    return t ? t.range : w.range || 60;
  }
  const WEAPONS = [
    { id: "stick_lv1", key: "wStick1", lv: 1, level: 1, power: 12, range: 88, durability: 40 },
    { id: "stick_lv2", key: "wStick2", lv: 2, level: 1, power: 14, range: 92, durability: 50 },
    { id: "wrench_lv3", key: "wWrench3", lv: 3, level: 1, power: 16, range: 94, durability: 60 },
    { id: "knife_lv2", key: "wKnife2", lv: 5, level: 2, power: 21, range: 98, durability: 80 },
    { id: "pickaxe_lv1", key: "wToolPick", lv: 2, level: 1, power: 14, range: 96, durability: 55 },
    { id: "axe_lv1", key: "wToolAxe", lv: 2, level: 1, power: 15, range: 98, durability: 55 },
    { id: "bat_lv2", key: "wBat2", lv: 7, level: 3, power: 25, range: 107, durability: 130, lalaOnly: true },
    { id: "katana_lv8", key: "wKatana8", lv: 8, level: 3, power: 27, range: 117, durability: 110 },
    { id: "cross_lv1", key: "wCross1", lv: 9, level: 3, power: 26, range: 160, durability: 120 },
    { id: "gun_lv2", key: "wGun2", lv: 10, level: 3, power: 36, range: 200, durability: 140 },
    { id: "chainsaw_lv11", key: "wChainsaw11", lv: 11, level: 3, power: 44, range: 113, durability: 160 },
    { id: "knife_lv5", key: "wKnife5", lv: 5, level: 2, power: 22, range: 98, durability: 40 }
  ];
  /** 맨손: 무기가 없을 때도 때릴 수 있게 (나뭇가지 power 12·range 88보다 조금 약하게, 닳지 않음) */
  const FIST_WEAPON = { id: "fist", key: null, lv: 0, level: 1, power: 10, range: 74, durability: Infinity, slotKind: "weapon", fist: true };
  function weaponLv(id) {
    return WEAPONS.find((w) => w.id === id)?.lv || 1;
  }

  const XP_STORAGE_KEY = "lastChildren_totalXp";
  // 마스크 해금 = 캐릭터 레벨 (LV2 마스크 → 캐릭터 Lv.4, LV3 → Lv.8, LV4 → Lv.10)
  const MASK_UNLOCK_CHAR_LV = { 2: 4, 3: 8, 4: 10 };
  const XP_REQUIRED_MASK2 = 600; // 캐릭터 Lv.4
  const XP_REQUIRED_MASK3 = 2560; // 캐릭터 Lv.8
  const XP_REQUIRED_MASK4 = 4200; // 캐릭터 Lv.10 · LV4 LED 사이버 마스크 (라라 전용)
  function maxMaskLevelFor(characterId) {
    return characterId === "hyunsu" ? 3 : 4;
  }

  /** 경험치는 캐릭터마다 따로 (라라·현수 공유 안 함). 지금 경험치를 쓰는 캐릭터 */
  let XP_CID = "lala";
  function setXpCharacter(cid) {
    XP_CID = cid === "hyunsu" ? "hyunsu" : "lala";
  }
  function xpKeyFor(cid) {
    return `${XP_STORAGE_KEY}_${cid === "hyunsu" ? "hyunsu" : "lala"}`;
  }
  // 레벨 곡선을 4배로 늘린 v90: 기존 경험치도 한 번 4배로 바꿔 지금 레벨·해금은 그대로 유지
  function migrateXpCurveV2() {
    try {
      if (localStorage.getItem("lastChildren_xpCurveV2") === "1") return;
      ["lala", "hyunsu"].forEach((c) => {
        // 아직 캐릭터별 값이 없으면 예전 공용 경험치에서 시작
        const raw = localStorage.getItem(xpKeyFor(c)) ?? localStorage.getItem(XP_STORAGE_KEY);
        if (raw != null) localStorage.setItem(xpKeyFor(c), String((parseInt(raw, 10) || 0) * 4));
      });
      localStorage.setItem("lastChildren_xpCurveV2", "1");
    } catch {
      /* ignore */
    }
  }
  function getStoredTotalXp(cid = XP_CID) {
    migrateXpCurveV2();
    try {
      let raw = localStorage.getItem(xpKeyFor(cid));
      if (raw == null) {
        // 예전 공용 경험치가 있으면 두 캐릭터 모두 그 값에서 시작
        raw = localStorage.getItem(XP_STORAGE_KEY) || "0";
        localStorage.setItem(xpKeyFor(cid), raw);
      }
      const n = parseInt(raw || "0", 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  function addStoredXp(amount, cid = XP_CID) {
    const next = getStoredTotalXp(cid) + Math.max(0, Math.floor(amount));
    try {
      localStorage.setItem(xpKeyFor(cid), String(next));
    } catch {
      /* ignore */
    }
    return next;
  }


  // ── 골드(상점 화폐): 런이 끝나도 유지 ──
  const GOLD_STORAGE_KEY = "lastChildren_gold";
  const GOLD_START = 50;
  function getGold() {
    try {
      const raw = localStorage.getItem(GOLD_STORAGE_KEY);
      if (raw == null) {
        localStorage.setItem(GOLD_STORAGE_KEY, String(GOLD_START));
        return GOLD_START;
      }
      const n = parseInt(raw, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  }
  function setGold(n) {
    try {
      localStorage.setItem(GOLD_STORAGE_KEY, String(Math.max(0, Math.floor(n))));
    } catch {
      /* ignore */
    }
  }
  function goldRewardForMonster(meta) {
    if (!meta) return 0;
    if (meta.isBoss || meta.level >= 3) return 40 + Math.floor(Math.random() * 11);
    if (meta.level === 2) return 11 + Math.floor(Math.random() * 4);
    return 4 + Math.floor(Math.random() * 3);
  }
  const DAILY_QUEST_GOLD_BONUS = 30;
  /** 메인 과제: 기간 제한 없이 게임 진행 순서대로 하나씩 (필수 퀘스트) */
  const MAIN_QUESTS = [
    { id: "tool", label: "도끼 또는 곡괭이 만들기", hint: "모닥불 곁 · 나무 1 + 바위 1~2", gold: 30, xp: 20 },
    { id: "fence", label: "나무 울타리(벽) 4개 만들기", hint: "모닥불 곁 · 울타리 1개 = 나무 3", need: 4, gold: 30, xp: 20 },
    { id: "shop", label: "유령 상점 찾기", hint: "맵 오른쪽 끝으로 쭉 →", gold: 20, xp: 10 },
    { id: "buy", label: "골드를 모아 무기 구매하기", hint: "상점 '무기' 탭 · 몬스터·과제로 골드 모으기", gold: 0, xp: 40, gems: 3 },
    { id: "trap", label: "곰덫 함정 2개 만들기", hint: "덫 1개 = 뼛조각 2 + 바위 2 + 나무 1", need: 2, gold: 40, xp: 30 },
    { id: "region", label: "경험치를 쌓아 유령 묘지 해금", hint: "", gold: 50, xp: 0, gems: 5 },
    { id: "day20", label: "DAY 20 · 그날의 비밀", hint: "", gold: 0, xp: 0 }
  ];

  /** 메인 과제 진행도: 죽어도 초기화되지 않게 캐릭터별로 따로 보관 */
  const MAIN_QUEST_KEY = "lastChildren_mainQuest_v1";
  function loadMainQuestProgress(cid) {
    const o = readJsonKey(MAIN_QUEST_KEY);
    return o && o[cid] ? o[cid] : null;
  }
  function storeMainQuestProgress(cid, p) {
    const o = readJsonKey(MAIN_QUEST_KEY) || {};
    o[cid] = p;
    writeJsonKey(MAIN_QUEST_KEY, o);
  }

  /** 상점 판매 목록 */
  // 탭 0: 생존 용품 / 탭 1: 무기 (cur: "gem"이면 보석으로 구매)
  const SHOP_ITEMS = [
    { tab: 0, id: "water", kind: "item", price: 12, desc: "목마름 +20" },
    { tab: 0, id: "food", kind: "item", price: 15, desc: "배고픔 +18" },
    { tab: 0, id: "bandage", kind: "item", price: 20, desc: "HP +15" },
    { tab: 0, id: "potion", kind: "item", price: 28, desc: "HP +30" },
    { tab: 0, id: "medkit", kind: "item", price: 45, desc: "HP +40" },
    { tab: 0, id: "campfire", kind: "item", price: 30, desc: "설치형 모닥불" },
    { tab: 0, id: "arrow", kind: "item", price: 10, count: 10, desc: "석궁 화살 10발" },
    { tab: 0, id: "bullet", kind: "item", price: 10, count: 10, cur: "gem", desc: "권총 총알 10발" },
    { tab: 1, id: "stick_lv1", kind: "weapon", price: 25, desc: "기본 무기" },
    { tab: 1, id: "pickaxe_lv1", kind: "weapon", price: 65, desc: "공격 14 · 돌·크리스탈" },
    { tab: 1, id: "axe_lv1", kind: "weapon", price: 70, desc: "공격 15 · 나무 특화" },
    { tab: 1, id: "wrench_lv3", kind: "weapon", price: 100, desc: "공격력 16" },
    { tab: 1, id: "knife_lv2", kind: "weapon", price: 200, desc: "공격력 21" },
    { tab: 1, id: "bat_lv2", kind: "weapon", price: 50, cur: "gem", desc: "라라 전용 · 공격 25", lalaOnly: true },
    { tab: 1, id: "katana_lv8", kind: "weapon", price: 420, desc: "공격력 27" },
    { tab: 1, id: "cross_lv1", kind: "weapon", price: 560, desc: "원거리 · 화살 필요" },
    { tab: 1, id: "gun_lv2", kind: "weapon", price: 100, cur: "gem", desc: "원거리 · 총알 필요" },
    { tab: 1, id: "chainsaw_lv11", kind: "weapon", price: 300, cur: "gem", desc: "공격력 44 · 나무 특화" },
    { tab: 1, id: "bomb", kind: "item", price: 90, count: 3, desc: "보조무기 · 우클릭 투척" },
    { tab: 1, id: "dynamite", kind: "item", price: 180, count: 2, desc: "보조무기 · 큰 폭발" }
  ];
  /** 부활권: 보유 수는 기기에 저장. 결제는 안드로이드 앱이 window.LCPay = { buy(productId) → Promise<boolean> }를 넣어주면 켜짐 */
  const REVIVE_KEY = "lastChildren_reviveTickets";
  const REVIVE_MAX_PER_RUN = 3;
  const REVIVE_PRODUCTS = [
    { id: "revive_1", count: 1, price: "1,298원" },
    { id: "revive_3", count: 3, price: "3,300원", listPrice: "3,894원" }
  ];
  /** 결제 쪽(토스 등)이 알려준 실제 판매가(LCPay.prices). 첫 구매 할인처럼 정가와 다르면 할인가로 봐요 */
  function reviveLivePrice(pr) {
    try {
      const m = window.LCPay && window.LCPay.prices;
      return m && m[pr.id] ? String(m[pr.id]) : null;
    } catch {
      return null;
    }
  }
  function reviveDiscountPrice(pr) {
    const live = reviveLivePrice(pr);
    const norm = (v) => String(v).replace(/[^0-9]/g, "");
    return live && norm(live) && norm(live) !== norm(pr.price) ? live : null;
  }
  function reviveProductLabel(pr) {
    const price = reviveLivePrice(pr) || pr.price;
    return pr.tag ? `${price} · ${pr.tag}` : price;
  }
  /** 결과 공유: 토스 안이면 토스 공유 시트, 아니면 휴대폰 공유창, 그것도 없으면 클립보드 복사 */
  const SHARE_URL = "https://lamaseo607-eng.github.io/last-children/";
  async function shareResultText(text) {
    try {
      if (window.LCToss && typeof window.LCToss.share === "function") {
        if (await window.LCToss.share(text)) return "shared";
      }
    } catch {
      /* 다음 방법으로 */
    }
    try {
      if (navigator.share) {
        await navigator.share({ title: "남겨진 아이들", text, url: SHARE_URL });
        return "shared";
      }
    } catch (e) {
      if (e && e.name === "AbortError") return "cancel";
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${SHARE_URL}`);
      return "copied";
    } catch {
      return "fail";
    }
  }
  /** 계정(기기)당 딱 한 번 주는 무료 부활 */
  const FREE_REVIVE_KEY = "lastChildren_freeReviveUsed";
  function freeReviveAvailable() {
    try {
      return localStorage.getItem(FREE_REVIVE_KEY) !== "1";
    } catch {
      return false;
    }
  }
  function useFreeRevive() {
    try {
      localStorage.setItem(FREE_REVIVE_KEY, "1");
    } catch {
      /* ignore */
    }
  }
  function getReviveTickets() {
    try {
      return Math.max(0, parseInt(localStorage.getItem(REVIVE_KEY) || "0", 10) || 0);
    } catch {
      return 0;
    }
  }
  function setReviveTickets(n) {
    try {
      localStorage.setItem(REVIVE_KEY, String(Math.max(0, n | 0)));
    } catch {
      /* ignore */
    }
  }
  function purchaseAvailable() {
    try {
      if (window.LCPay && typeof window.LCPay.buy === "function") return true;
      return /[?&]paytest=1/.test(location.search);
    } catch {
      return false;
    }
  }
  /** 결제 성공 시 onDone(true). 실제 결제는 LCPay(Google Play 결제)가 처리, ?paytest=1 은 테스트 화면 */
  /** 상품 지급: 결제 직후(또는 미지급 주문 복구 때) 호출. 부활권을 보유 수에 더함 */
  function grantProduct(productId) {
    const pr = REVIVE_PRODUCTS.find((p) => p.id === productId);
    if (!pr) return false;
    setReviveTickets(getReviveTickets() + pr.count);
    return true;
  }
  window.LCGrantProduct = grantProduct;

  function buyProduct(scene, product, onDone) {
    if (window.LCPay && typeof window.LCPay.buy === "function") {
      // 결제 중 배경음 멈춤 (토스 검수 항목)
      try {
        scene.sound.pauseAll();
      } catch {
        /* ignore */
      }
      const done = (ok) => {
        try {
          scene.sound.resumeAll();
        } catch {
          /* ignore */
        }
        onDone(!!ok);
      };
      Promise.resolve(window.LCPay.buy(product.id, () => grantProduct(product.id)))
        .then(done)
        .catch(() => done(false));
      return;
    }
    const D = 2600;
    const bg = scene.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x000000, 0.85).setScrollFactor(0).setDepth(D).setInteractive();
    const t = uiText(scene, GAME_W / 2, GAME_H / 2, `테스트 결제\n부활권 ${product.count}장 · ${product.price}`, 20, { align: "center", lineSpacing: 8 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 1);
    scene.assignCameraLayers?.();
    setTimeout(() => {
      bg.destroy();
      t.destroy();
      grantProduct(product.id);
      onDone(true);
    }, 1500);
  }

  /** 만월 밤 보따리장수 유령의 스페셜 상품 (한 밤에 하나씩만) */
  const PEDDLER_ITEMS = [
    { id: "moonpotion", name: "달빛 물약", price: 60, desc: "HP·배고픔·목마름\n모두 가득", icon: "potion", color: 0x9fb4ff },
    { id: "luckycard", name: "행운 카드", price: 90, desc: "강화 카드 1장을\n바로 골라요", icon: null, color: 0xffd86a },
    { id: "dynapack", name: "다이너마이트\n꾸러미", price: 120, desc: "다이너마이트 ×3\n(상점보다 싸요)", icon: "dynamite", color: 0xff8a6a },
    { id: "lanternset", name: "등불 세트", price: 40, desc: "등불 ×2\n몬스터를 느리게", icon: "lantern", color: 0xffc56a }
  ];
  /** 보조무기: 우클릭(모바일은 전용 버튼)으로 던짐 */
  const SUB_WEAPONS = {
    bomb: { dmg: 45, r: 95, fuse: 650, objDmg: 0, key: "wBomb", h: 26 },
    dynamite: { dmg: 85, r: 140, fuse: 900, objDmg: 60, key: "wKnife5", h: 28 }
  };

  // ── 보석(💎): 크리스탈·보스·습격 격퇴·보물상자·탈출 보상, 영구 유지 ──
  const GEM_STORAGE_KEY = "lastChildren_gems";
  function getGems() {
    try {
      const n = parseInt(localStorage.getItem(GEM_STORAGE_KEY) || "0", 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  }
  function setGems(n) {
    try {
      localStorage.setItem(GEM_STORAGE_KEY, String(Math.max(0, Math.floor(n))));
    } catch {
      /* ignore */
    }
  }

  /** 누적 경험치 구간 → 랭크 (min 오름차순, 높은 등급이 배열 앞) */
  const XP_RANK_TIERS = [
    { min: 8000, code: "SSS", name: "신화", color: "#ffd966" },
    { min: 5000, code: "SS", name: "레전드", color: "#ff9de2" },
    { min: 3000, code: "S", name: "엘리트", color: "#c9b3ff" },
    { min: 1500, code: "A", name: "베테랑", color: "#7ad8ff" },
    { min: 800, code: "B", name: "숙련", color: "#9ef5b8" },
    { min: 400, code: "C", name: "생도", color: "#c8e6c9" },
    { min: 120, code: "D", name: "생존자", color: "#d1c4e9" },
    { min: 40, code: "E", name: "견습", color: "#b0bec5" },
    { min: 0, code: "F", name: "신입", color: "#90a4ae" }
  ];

  /** 캐릭터 레벨: 누적 경험치로 오름. 무기는 자기 Lv 이상이어야 살 수 있음 */
  // v90 밸런스: 첫 판(DAY 20)에 Lv10~11, 두 번째 판에 Lv14 정도가 되도록 예전 곡선의 4배
  const CHAR_LEVEL_XP = [0, 120, 320, 600, 960, 1400, 1920, 2560, 3320, 4200, 5200, 6400, 8000, 10000, 12800];
  function getCharLevel(totalXp) {
    const xp = Math.max(0, Math.floor(Number(totalXp) || 0));
    let lv = 1;
    for (let i = 0; i < CHAR_LEVEL_XP.length; i++) if (xp >= CHAR_LEVEL_XP[i]) lv = i + 1;
    const next = CHAR_LEVEL_XP[lv] ?? null;
    return { lv, next, need: next == null ? 0 : next - xp, max: next == null };
  }

  function getXpRankInfo(totalXp) {
    const xp = Math.max(0, Math.floor(Number(totalXp) || 0));
    let idx = XP_RANK_TIERS.length - 1;
    // 높은 등급부터 확인해 처음 만족하는 등급(이전엔 항상 F로 나오던 버그 수정)
    for (let i = 0; i < XP_RANK_TIERS.length; i++) {
      if (xp >= XP_RANK_TIERS[i].min) {
        idx = i;
        break;
      }
    }
    const cur = XP_RANK_TIERS[idx];
    const next = idx > 0 ? XP_RANK_TIERS[idx - 1] : null;
    const needNext = next ? Math.max(0, next.min - xp) : 0;
    return { xp, code: cur.code, name: cur.name, color: cur.color, min: cur.min, next, needNext };
  }

  /** 랭크: 이번 판에 도달한 DAY 기준 (DAY 20 탈출 = 최고 등급) */
  const DAY_RANK_TIERS = [
    { min: 20, code: "SSS", name: "신화", color: "#ffd966" },
    { min: 17, code: "SS", name: "레전드", color: "#ff9de2" },
    { min: 14, code: "S", name: "엘리트", color: "#c9b3ff" },
    { min: 11, code: "A", name: "베테랑", color: "#7ad8ff" },
    { min: 9, code: "B", name: "숙련", color: "#9ef5b8" },
    { min: 7, code: "C", name: "생도", color: "#c8e6c9" },
    { min: 5, code: "D", name: "생존자", color: "#d1c4e9" },
    { min: 3, code: "E", name: "견습", color: "#b0bec5" },
    { min: 1, code: "F", name: "신입", color: "#90a4ae" }
  ];
  /** 몬스터 도감: 처음 잡으면 등록 + 작은 보상, 다 모으면 큰 보상 */
  const BESTIARY = [
    { id: "bug1", tex: "mob_bug1", frame: 0, name: "꼬마 배타벌레", desc: "“…퉤-” 독 진액을\n뱉는 변이 애벌레." },
    { id: "bug2", tex: "mob_bug2", frame: 0, name: "으른 배타벌레", desc: "자라면 몸을 세워요.\n진액이 더 멀리 와요!" },
    { id: "fish1", tex: "mob_fish1", frame: 0, name: "아기 달라피쉬", desc: "검은 물에서 나온\n약하지만 잽싼 물고기." },
    { id: "fish2", tex: "mob_fish2", frame: 0, name: "꼬마 달라피쉬", desc: "날카로운 이빨로 물어요.\n가까이 가면 위험!" },
    { id: "fish3", tex: "mob_fish3", frame: 0, name: "으른 달라피쉬", desc: "검은 물 호수의 주인.\n물속에서 솟아올라요." },
    { id: "ghost", tex: "decoGhost", name: "묘지 유령", desc: "유령 묘지를 떠도는 혼.\n울타리도 통과해요." },
    { id: "glow1", tex: "glow1", frame: 0, name: "발광벌레 Lv1", desc: "매일 밤 기어 오는\n애벌레. 수가 많아요." },
    { id: "glow2", tex: "glow2", frame: 0, name: "발광벌레 Lv2", desc: "DAY 3부터 날아와요.\n빠르고 더 아파요." },
    { id: "raid", tex: "boss_moth", frame: 8, iconMul: 1.6, name: "발광나방", desc: "DAY 5·15 밤 보스.\nDAY 10은 만월이라 쉬어요.\n빨간 원을 피하세요!" },
    { id: "final", tex: "boss_moth", frame: 8, iconMul: 1.6, tint: 0xffc8e6, name: "발광나방 여왕", desc: "DAY 19 마지막 밤 보스.\n넘기면 탈출이에요!" }
  ];
  const BESTIARY_KEY = "lastChildren_bestiary";
  const BESTIARY_FIRST_GOLD = 20;
  const BESTIARY_FIRST_GEM = 1;
  const BESTIARY_ALL_GOLD = 150;
  const BESTIARY_ALL_GEM = 10;
  function getBestiary() {
    try {
      const o = JSON.parse(localStorage.getItem(BESTIARY_KEY) || "{}");
      return o && typeof o === "object" ? o : {};
    } catch {
      return {};
    }
  }
  function setBestiary(o) {
    try {
      localStorage.setItem(BESTIARY_KEY, JSON.stringify(o));
    } catch {
      /* ignore */
    }
  }
  function bestiaryIdOf(sprite) {
    if (sprite.getData("final")) return "final";
    if (sprite.getData("raid")) return "raid";
    if (sprite.getData("ghost")) return "ghost";
    const k = sprite.getData("faceKey");
    return BESTIARY.some((b) => b.id === k) ? k : null;
  }

  /** 업적: 조건을 처음 채우면 보상. 기록은 판이 끝나도 남음 */
  const ACHIEVEMENTS = [
    { id: "first_kill", name: "첫 사냥", desc: "몬스터 1마리 처치", c: "kills", n: 1, gold: 20 },
    { id: "hunter100", name: "숲의 사냥꾼", desc: "몬스터 누적 100마리", c: "kills", n: 100, gem: 5 },
    { id: "hunter500", name: "전설의 사냥꾼", desc: "몬스터 누적 500마리", c: "kills", n: 500, gem: 15 },
    { id: "trap10", name: "덫의 달인", desc: "함정으로 10마리 처치", c: "trapKills", n: 10, gem: 5 },
    { id: "boss3", name: "보스 사냥꾼", desc: "발광나방 누적 3마리", c: "bosses", n: 3, gem: 8 },
    { id: "boss_clean", name: "날렵한 생존자", desc: "기절하지 않고 보스 처치", gem: 10 },
    { id: "crystal20", name: "크리스탈 광부", desc: "하루에 크리스탈 20개 캐기", gem: 5 },
    { id: "craft30", name: "만능 손재주", desc: "제작 누적 30번", c: "crafts", n: 30, gem: 5 },
    { id: "night3", name: "이상한 밤", desc: "특별한 밤 3번 겪기", c: "nightEvent", n: 3, gem: 5 },
    { id: "day10", name: "열흘 버티기", desc: "DAY 10 도달", gold: 100 },
    { id: "bestiary", name: "도감 완성", desc: "몬스터 도감 모두 채우기", gem: 5 },
    { id: "escape", name: "마지막 아이", desc: "DAY 20 탈출 성공", gem: 20 }
  ];
  const ACH_KEY = "lastChildren_achievements";
  function getAch() {
    try {
      const o = JSON.parse(localStorage.getItem(ACH_KEY) || "{}");
      return { done: o.done || {}, c: o.c || {} };
    } catch {
      return { done: {}, c: {} };
    }
  }
  function setAch(o) {
    try {
      localStorage.setItem(ACH_KEY, JSON.stringify(o));
    } catch {
      /* ignore */
    }
  }

  /** 최고 랭크 칭호 */
  const RANK_TITLES = {
    F: "길 잃은 아이",
    E: "겁 많은 탐험가",
    D: "모닥불 지킴이",
    C: "버텨낸 아이",
    B: "숲의 사냥꾼",
    A: "검은 물을 건넌 자",
    S: "보스 사냥꾼",
    SS: "마지막 밤의 용사",
    SSS: "마지막 아이"
  };
  /** 최고 랭크 시작 보너스 (새 판을 시작할 때 받음) */
  const RANK_START_BONUS = {
    F: [],
    E: [["water", 1]],
    D: [["water", 1], ["food", 1]],
    C: [["water", 1], ["food", 1], ["bandage", 1]],
    B: [["water", 2], ["food", 1], ["potion", 1]],
    A: [["water", 2], ["food", 2], ["potion", 1], ["w:wrench_lv3", 1]],
    S: [["water", 2], ["food", 2], ["potion", 1], ["w:wrench_lv3", 1], ["bomb", 3]],
    SS: [["water", 2], ["food", 2], ["potion", 2], ["w:knife_lv2", 1], ["bomb", 3]],
    SSS: [["water", 2], ["food", 2], ["potion", 2], ["w:knife_lv2", 1], ["bomb", 3], ["dynamite", 2]]
  };
  function getDayRankInfo(day) {
    const d = Math.max(1, Math.floor(Number(day) || 1));
    let idx = DAY_RANK_TIERS.findIndex((t) => d >= t.min);
    if (idx < 0) idx = DAY_RANK_TIERS.length - 1;
    const cur = DAY_RANK_TIERS[idx];
    const next = idx > 0 ? DAY_RANK_TIERS[idx - 1] : null;
    return { day: d, code: cur.code, name: cur.name, color: cur.color, min: cur.min, next, needNext: next ? next.min - d : 0, tier: DAY_RANK_TIERS.length - idx, title: RANK_TITLES[cur.code] };
  }

  function getMaxUnlockedMaskLevel() {
    const xp = getStoredTotalXp();
    if (xp >= XP_REQUIRED_MASK4) return 4;
    if (xp >= XP_REQUIRED_MASK3) return 3;
    if (xp >= XP_REQUIRED_MASK2) return 2;
    return 1;
  }

  function xpRequiredForMask(level) {
    if (level <= 1) return 0;
    if (level === 2) return XP_REQUIRED_MASK2;
    if (level === 3) return XP_REQUIRED_MASK3;
    return XP_REQUIRED_MASK4;
  }

  function xpRewardForMonster(meta) {
    if (!meta) return 6;
    if (meta.isBoss) return 48;
    if (meta.level >= 3) return 34;
    if (meta.level === 2) return 15;
    return 9;
  }

  function xpRewardForObjectBreak(objType) {
    if (objType === "bone") return 3;
    if (objType === "crystal") return 6;
    if (objType === "rock") return 5;
    return 4;
  }

  const RUN_SAVE_KEY = "lastChildren_runSave";
  const RUN_SAVE_VERSION = 1;

  /** 캐릭터·마스크별로 따로 저장: lastChildren_runSave_lala_m1 … (마스크마다 한 판씩) */
  const RUN_SAVE_MASKS = [1, 2, 3, 4];
  function runSaveKey(cid, lv) {
    return RUN_SAVE_KEY + "_" + (cid || "lala") + "_m" + (lv || 1);
  }

  // 예전 저장(공용 1칸 / 캐릭터별 1칸)을 해당 캐릭터·마스크 칸으로 옮김
  function migrateLegacyRunSave() {
    try {
      const move = (oldKey) => {
        const raw = localStorage.getItem(oldKey);
        if (!raw) return;
        const o = JSON.parse(raw);
        const cid = (o && o.characterId) || "lala";
        const k = runSaveKey(cid, (o && o.maskLevel) || 1);
        if (!localStorage.getItem(k)) localStorage.setItem(k, raw);
        localStorage.removeItem(oldKey);
      };
      move(RUN_SAVE_KEY);
      move(RUN_SAVE_KEY + "_lala");
      move(RUN_SAVE_KEY + "_hyunsu");
    } catch {
      /* ignore */
    }
  }

  function readRunSaveSlot(cid, lv) {
    try {
      const raw = localStorage.getItem(runSaveKey(cid, lv));
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (!o || o.v !== RUN_SAVE_VERSION || typeof o.maskLevel !== "number") return null;
      if (o.characterId && cid && o.characterId !== cid) return null;
      // 쓰러진 상태로 저장된 판은 이어하지 않아요 (이어하기 → 바로 사망 방지)
      if (typeof o.hp === "number" && o.hp <= 0) {
        try {
          localStorage.removeItem(runSaveKey(cid || o.characterId, lv));
        } catch {
          /* ignore */
        }
        return null;
      }
      return o;
    } catch {
      return null;
    }
  }

  /** lv를 주면 그 마스크 판, 안 주면 그 캐릭터의 가장 최근 판 */
  function loadRunSave(cid, lv) {
    migrateLegacyRunSave();
    if (lv) return readRunSaveSlot(cid, lv);
    let best = null;
    RUN_SAVE_MASKS.forEach((m) => {
      const o = readRunSaveSlot(cid, m);
      if (o && (!best || (o.savedAt || 0) > (best.savedAt || 0))) best = o;
    });
    return best;
  }

  function hasRunSave(cid, lv) {
    return loadRunSave(cid, lv) != null;
  }

  /** 그 마스크 판만 지움 (lv 없으면 아무것도 안 지움) */
  function clearRunSave(cid, lv) {
    if (!lv) return;
    try {
      localStorage.removeItem(runSaveKey(cid, lv));
    } catch {
      /* ignore */
    }
  }

  function persistRunSave(payload) {
    try {
      localStorage.setItem(runSaveKey(payload.characterId, payload.maskLevel), JSON.stringify({ v: RUN_SAVE_VERSION, ...payload, savedAt: Date.now() }));
    } catch {
      /* ignore */
    }
  }


  function formatElapsedShort(seconds) {
    const s = Math.max(0, Math.floor(seconds || 0));
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    const mm = m % 60;
    if (h > 0) return `${h}시간 ${mm}분`;
    return `${Math.max(0, m)}분`;
  }

  function itemTextureKeyForId(itemId) {
    if (itemId === "food") return "itemFood";
    if (itemId === "water") return "itemWater";
    if (itemId === "wood") return "itemTree";
    if (itemId === "rock") return "itemRock";
    if (itemId === "bone") return "itemBone";
    if (itemId === "campfire") return "objFire";
    if (itemId === "mushroom_medley") return "objMushroom4";
    if (itemId === "medkit") return "dIconMedkit";
    if (itemId === "bandage") return "dIconBandage";
    if (itemId === "potion") return "dIconPotion";
    if (itemId === "fence") return "dIconFence";
    if (itemId === "stonefence") return "dIconFenceStone";
    if (itemId === "lantern") return "dIconLantern";
    if (itemId === "trap") return "dIconTrap";
    if (itemId === "trap2") return "dIconTrap2";
    if (itemId === "catapult") return "dIconCatapult";
    if (itemId === "arrow") return "dIconArrow";
    if (itemId === "bullet") return "dIconBullet";
    if (itemId === "bomb") return "wBomb";
    if (itemId === "dynamite") return "wKnife5";
    return "itemFood";
  }

  function getBodyTextureKeyByCharacterId(characterId) {
    if (characterId === "hyunsu") return "hyunsuBody";
    return "body";
  }

  function getMaskTextureKeyByCharacterId(characterId, level) {
    if (characterId === "hyunsu") {
      if (level === 1) return "hyunsuMask1";
      if (level === 2) return "hyunsuMask2";
      if (level === 3) return "hyunsuMask3";
      return "hyunsuMask4";
    }
    if (level === 1) return "mask1";
    if (level === 2) return "mask2";
    if (level === 3) return "mask3";
    return "mask4";
  }

  function countItemInInventory(inv, itemId) {
    let n = 0;
    inv.forEach((e) => {
      if (e && e.slotKind === "item" && e.itemId === itemId) n += e.count || 1;
    });
    return n;
  }

  /** 임의 재료(단축 슬롯 기준): 재료 충분하면 사용 후 빈 칸 수, 부족하면 null */
  function genericCostState(inv, costs) {
    const slots = inv.map((e) => (e ? { ...e, count: e.count || 1 } : null));
    for (const [id, need0] of Object.entries(costs)) {
      let need = need0;
      for (let i = 0; i < slots.length && need > 0; i++) {
        const e = slots[i];
        if (!e || e.slotKind !== "item" || e.itemId !== id) continue;
        const t = Math.min(e.count, need);
        e.count -= t;
        need -= t;
        if (e.count <= 0) slots[i] = null;
      }
      if (need > 0) return null;
    }
    return { nulls: slots.filter((x) => x == null).length, slots };
  }
  function payGenericCosts(inv, costs) {
    for (const [id, need0] of Object.entries(costs)) {
      let need = need0;
      for (let i = 0; i < inv.length && need > 0; i++) {
        const e = inv[i];
        if (!e || e.slotKind !== "item" || e.itemId !== id) continue;
        const c = e.count || 1;
        const t = Math.min(c, need);
        e.count = c - t;
        need -= t;
        if (e.count <= 0) inv[i] = null;
      }
    }
  }
  /** 단축 슬롯 + 가방 재료를 함께 계산: 단축 슬롯에서 먼저 쓰고 모자라면 가방에서. 부족하면 null */
  function simulateCostsAcross(inv, bag, costs) {
    const cl = (arr) => (arr || []).map((e) => (e ? { ...e, count: e.count || 1 } : null));
    const a = cl(inv);
    const b = cl(bag);
    for (const [id, need0] of Object.entries(costs)) {
      let need = need0;
      for (const arr of [a, b]) {
        for (let i = 0; i < arr.length && need > 0; i++) {
          const e = arr[i];
          if (!e || e.slotKind !== "item" || e.itemId !== id) continue;
          const t = Math.min(e.count, need);
          e.count -= t;
          need -= t;
          if (e.count <= 0) arr[i] = null;
        }
      }
      if (need > 0) return null;
    }
    return { inv: a, bag: b, invNulls: a.filter((x) => x == null).length, bagNulls: b.filter((x) => x == null).length };
  }
  function payCostsAcross(inv, bag, costs) {
    for (const [id, need0] of Object.entries(costs)) {
      let need = need0;
      for (const arr of [inv, bag || []]) {
        for (let i = 0; i < arr.length && need > 0; i++) {
          const e = arr[i];
          if (!e || e.slotKind !== "item" || e.itemId !== id) continue;
          const c = e.count || 1;
          const t = Math.min(c, need);
          e.count = c - t;
          need -= t;
          if (e.count <= 0) arr[i] = null;
        }
      }
    }
  }
  /** 새 제작법(모닥불 곁) */
  const EXTRA_RECIPES = {
    potion: { label: "회복약", costs: { water: 1, wood: 1 }, out: "potion", n: 1, msg: "약초를 달여 회복약을 만들었어요!" },
    fence: { label: "나무 울타리", costs: { wood: 3 }, out: "fence", n: 1, msg: "나무 울타리를 만들었어요! 바라보는 방향에 설치돼요 · 옆에 치면 이어져요" },
    stonefence: { label: "돌 울타리", costs: { rock: 3, wood: 1 }, out: "stonefence", n: 1, msg: "돌 울타리를 만들었어요! 나무 울타리보다 2.5배 튼튼해요" },
    lantern: { label: "등불", costs: { wood: 2, rock: 1 }, out: "lantern", n: 1, msg: "등불을 만들었어요! 빛 안에 들어온 몬스터는 느려져요" },
    trap: { label: "곰덫 함정", costs: { bone: 2, rock: 2, wood: 1 }, out: "trap", n: 1, msg: "곰덫 함정을 만들었어요! 사용하면 앞에 설치돼요" },
    arrow: { label: "화살 ×5", costs: { rock: 1, wood: 1 }, out: "arrow", n: 5, msg: "돌 1 + 나무 1 → 석궁 화살 5발!" },
    // ── 현수 전용 ──
    trap2: { label: "강화 덫", costs: { bone: 3, rock: 3, wood: 2 }, out: "trap2", n: 1, hyunsuOnly: true, msg: "현수표 강화 덫 완성! 전기가 흘러 3번까지 작동해요" },
    catapult: { label: "투석기", costs: { wood: 6, rock: 4 }, out: "catapult", n: 1, hyunsuOnly: true, msg: "현수표 투석기 완성! 설치하면 가까운 몬스터에게 돌을 날려요" }
  };

  /** 제작 후 빈 칸 개수. 재료 부족이면 null */
  function inventoryStateAfterCosts(inv, costs) {
    const needW = costs.wood || 0;
    const needR = costs.rock || 0;
    const slots = inv.map((e) => {
      if (!e) return null;
      if (e.slotKind === "item" && e.itemId === "wood") return { id: "wood", c: e.count || 1 };
      if (e.slotKind === "item" && e.itemId === "rock") return { id: "rock", c: e.count || 1 };
      return { fixed: true };
    });
    let nw = needW;
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = slots[i];
      if (!s || s.fixed || s.id !== "wood" || nw <= 0) continue;
      const t = Math.min(s.c, nw);
      s.c -= t;
      nw -= t;
      if (s.c <= 0) slots[i] = null;
    }
    let nr = needR;
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = slots[i];
      if (!s || s.fixed || s.id !== "rock" || nr <= 0) continue;
      const t = Math.min(s.c, nr);
      s.c -= t;
      nr -= t;
      if (s.c <= 0) slots[i] = null;
    }
    if (nw > 0 || nr > 0) return null;
    return { nulls: slots.filter((x) => x == null).length };
  }

  function applyResourceCosts(inv, costs) {
    let nw = costs.wood || 0;
    let nr = costs.rock || 0;
    for (let i = 0; i < SLOT_COUNT && nw > 0; i++) {
      const e = inv[i];
      if (!e || e.slotKind !== "item" || e.itemId !== "wood") continue;
      const c = e.count || 1;
      const t = Math.min(c, nw);
      e.count = c - t;
      nw -= t;
      if (e.count <= 0) inv[i] = null;
    }
    for (let i = 0; i < SLOT_COUNT && nr > 0; i++) {
      const e = inv[i];
      if (!e || e.slotKind !== "item" || e.itemId !== "rock") continue;
      const c = e.count || 1;
      const t = Math.min(c, nr);
      e.count = c - t;
      nr -= t;
      if (e.count <= 0) inv[i] = null;
    }
  }

  function createItemStack(itemId, textureKey, count = 1) {
    return {
      slotKind: "item",
      itemId,
      key: textureKey || itemTextureKeyForId(itemId),
      count: Math.max(1, count)
    };
  }

  function canAddItemStack(inv, itemId, maxStack = 99) {
    const stackIdx = inv.findIndex(
      (e) => e && e.slotKind === "item" && e.itemId === itemId && (e.count || 1) < maxStack
    );
    if (stackIdx >= 0) return true;
    return inv.some((x) => x == null);
  }

  function addItemStackToInventory(inv, itemId, textureKey, count = 1, maxStack = 99) {
    let left = Math.max(1, Math.floor(count || 1));
    let firstTouchedSlot = -1;
    while (left > 0) {
      const stackIdx = inv.findIndex(
        (e) => e && e.slotKind === "item" && e.itemId === itemId && (e.count || 1) < maxStack
      );
      if (stackIdx >= 0) {
        const cur = inv[stackIdx].count || 1;
        const add = Math.min(left, maxStack - cur);
        inv[stackIdx].count = cur + add;
        if (firstTouchedSlot < 0) firstTouchedSlot = stackIdx;
        left -= add;
        continue;
      }
      const empty = inv.findIndex((x) => x == null);
      if (empty < 0) break;
      const add = Math.min(left, maxStack);
      inv[empty] = createItemStack(itemId, textureKey, add);
      if (firstTouchedSlot < 0) firstTouchedSlot = empty;
      left -= add;
    }
    return { ok: left <= 0, slot: firstTouchedSlot, remaining: left };
  }

  /**
   * 단축 슬롯 + 가방에 아이템 넣기: 같은 아이템 묶음이 있으면 어디에 있든 먼저 합침
   * (단축 슬롯 묶음 → 가방 묶음 → 단축 슬롯 빈 칸 → 가방 빈 칸)
   */
  function addItemAcross(inv, bag, itemId, textureKey, count = 1, maxStack = 99) {
    let left = Math.max(1, Math.floor(count || 1));
    let toBag = false;
    let slot = -1;
    const fill = (arr, isBag) => {
      for (let i = 0; i < arr.length && left > 0; i++) {
        const e = arr[i];
        if (!e || e.slotKind !== "item" || e.itemId !== itemId) continue;
        const cur = e.count || 1;
        if (cur >= maxStack) continue;
        const add = Math.min(left, maxStack - cur);
        e.count = cur + add;
        left -= add;
        if (isBag) toBag = true;
        else if (slot < 0) slot = i;
      }
    };
    const empty = (arr, isBag) => {
      for (let i = 0; i < arr.length && left > 0; i++) {
        if (arr[i] != null) continue;
        const add = Math.min(left, maxStack);
        arr[i] = createItemStack(itemId, textureKey, add);
        left -= add;
        if (isBag) toBag = true;
        else if (slot < 0) slot = i;
      }
    };
    fill(inv, false);
    fill(bag || [], true);
    empty(inv, false);
    empty(bag || [], true);
    return { ok: left <= 0, remaining: left, toBag, slot };
  }

  function serializeInventorySlots(inv) {
    return inv.map((e) => {
      if (!e) return null;
      if (e.slotKind === "weapon") {
        return { k: "w", id: e.id, durability: Math.floor(e.durability), m: e.maxDurability };
      }
      if (e.slotKind === "item") {
        return { k: "i", itemId: e.itemId, key: e.key, count: e.count || 1 };
      }
      if (e.id && WEAPONS.some((w) => w.id === e.id)) {
        return { k: "w", id: e.id, durability: Math.floor(e.durability) };
      }
      return null;
    });
  }

  function deserializeInventorySlots(arr, length = SLOT_COUNT) {
    if (!Array.isArray(arr)) return null;
    let padded = [...arr];
    while (padded.length < length) padded.push(null);
    if (padded.length > length) padded = padded.slice(0, length);
    return padded.map((entry) => {
      if (!entry) return null;
      if (entry.k === "i" && entry.itemId) {
        return createItemStack(entry.itemId, entry.key, entry.count || 1);
      }
      if (entry.k === "w" || (!entry.k && entry.id)) {
        const t = WEAPONS.find((x) => x.id === entry.id);
        if (!t) return null;
        const inst = createWeaponInstance(t);
        if (entry.m > inst.maxDurability) inst.maxDurability = entry.m;
        inst.durability = Phaser.Math.Clamp(entry.durability ?? inst.maxDurability, 0, inst.maxDurability);
        return inst;
      }
      return null;
    });
  }

  function dist(a, b) {
    return Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
  }

  /** 라라 프레임 애니메이션 (대기·걷기·근접 공격 × 정면/옆면/뒷면 × 마스크 LV1~4) */
  const LALA_ANIM = { fw: 384, fh: 320, footY: 308, charH: 280 };
  const LALA_ANIMS = {
    idle: { n: 4, fps: 5 },
    walk: { n: 6, fps: 11 },
    attack: { n: 6, fps: 18 },
    // 원거리 무기(권총·석궁)를 든 모션: 무기가 그림 안에 있음
    walkgun: { n: 6, fps: 11 },
    shootgun: { n: 8, fps: 24 },
    walkcross: { n: 6, fps: 11 },
    shootcross: { n: 8, fps: 24 },
    hit: { n: 6, fps: 16 },
    use: { n: 6, fps: 12 },
    gather: { n: 6, fps: 16 },
    die: { n: 6, fps: 8 },
    faint: { n: 6, fps: 8 }
  };
  /** 원거리 무기 대기 = 사격 시트 1번째 프레임(무기 든 준비 자세) */
  const LALA_IDLE_FROM = { idlegun: "shootgun", idlecross: "shootcross" };
  function lalaRangedKind(weaponId) {
    return weaponId === "gun_lv2" ? "gun" : weaponId === "cross_lv1" ? "cross" : "";
  }
  /** 현수 프레임 애니메이션 (뒷모습도 마스크 LV별) */
  const HYUN_ANIMS = {
    idle: { n: 4, fps: 5 },
    walk: { n: 7, fps: 12 },
    attack: { n: 6, fps: 18 },
    shootgun: { n: 6, fps: 18 },
    hit: { n: 4, fps: 12 },
    die: { n: 6, fps: 8 },
    use: { n: 6, fps: 12 },
    gather: { n: 6, fps: 16 },
    shootcross: { n: 6, fps: 18 },
    faint: { n: 4, fps: 6 },
    walkgun: { n: 6, fps: 11 },
    walkcross: { n: 6, fps: 11 }
  };
  function charAnimDefs(cid) {
    return cid === "hyunsu" ? HYUN_ANIMS : LALA_ANIMS;
  }
  function charMaskLevels(cid, dir) {
    if (cid === "hyunsu") return [1, 2, 3];
    return dir === "back" ? [0] : [1, 2, 3, 4];
  }
  function charSheetKey(cid, act, dir, lv) {
    if (cid === "hyunsu") return `hy_${act}_${dir}_m${lv}`;
    return lalaSheetKey(act, dir, lv);
  }
  function lalaSheetKey(act, dir, lv) {
    return dir === "back" ? `la_${act}_back` : `la_${act}_${dir}_m${lv}`;
  }
  function lalaSheetFile(act, dir, lv) {
    return dir === "back" ? `lala_${act}_back` : `lala_${act}_${dir}_m${lv}`;
  }

  /** 울타리 격자 한 칸 크기(px): 이 격자선 위에 울타리가 놓여 옆 울타리와 끝이 이어짐 */
  const FENCE_GRID = 72;
  /** 날씨: DAY 4~19 중 비 2번·눈 1번(DAY 10 제외), DAY 10은 밤이 환한 만월 */
  const WEATHER_INFO = {
    rain: { short: "비", name: "비 오는 날", desc: "빗물 덕분에 목마름이 줄지 않아요 · 대신 걸음이 조금 느려요" },
    snow: { short: "눈", name: "눈 오는 날", desc: "추워서 배가 빨리 고파요 · 걸음도 느려져요" },
    moon: { short: "만월", name: "만월의 날", desc: "오늘 밤은 보름달이 떠서 밤이 대낮처럼 환해요" }
  };
  function rollWeatherDays() {
    const pool = [];
    for (let d = 4; d <= 19; d++) if (d !== 10) pool.push(d);
    Phaser.Utils.Array.Shuffle(pool);
    return { rain: pool.slice(0, 2).sort((a, b) => a - b), snow: [pool[2]], moon: [10] };
  }
  function weatherOfDay(w, day) {
    if (!w) return null;
    if ((w.moon || []).includes(day)) return "moon";
    if ((w.rain || []).includes(day)) return "rain";
    if ((w.snow || []).includes(day)) return "snow";
    return null;
  }
  /** 등불 빛 반경(px) */
  const LANTERN_R = 170;

  function fitToHeight(image, targetHeight) {
    const w = image.width || 1;
    const h = image.height || 1;
    image.setDisplaySize((w / h) * targetHeight, targetHeight);
    return image;
  }

  function clampDisplaySize(image, maxW, maxH) {
    if (!image) return image;
    const dw = Math.max(1, image.displayWidth || image.width || 1);
    const dh = Math.max(1, image.displayHeight || image.height || 1);
    if (dw <= maxW && dh <= maxH) return image;
    const s = Math.min(maxW / dw, maxH / dh);
    image.setDisplaySize(Math.max(1, dw * s), Math.max(1, dh * s));
    return image;
  }

  /** 석궁 발사 시 목표로 날아가는 볼트(화살) 연출 — 별도 텍스처 없이 도형으로 표현 */
  function playCrossbowBoltFx(scene, fromX, fromY, toX, toY) {
    const dx = toX - fromX;
    const dy = toY - fromY;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = dx / len;
    const ny = dy / len;
    const startPad = 22;
    const sx = fromX + nx * startPad;
    const sy = fromY + ny * startPad;
    const angle = Math.atan2(dy, dx);

    const bolt = scene.add.container(sx, sy);
    const fletch = scene.add.rectangle(-2, 0, 6, 12, 0x2a4d38, 0.95).setOrigin(1, 0.5);
    const shaft = scene.add.rectangle(10, 0, 28, 4, 0x4e3424, 1).setOrigin(0, 0.5);
    const tip = scene.add.triangle(38, 0, 0, -5, 11, 0, 0, 5, 0x8a8a8a, 1);
    bolt.add([fletch, shaft, tip]);
    bolt.setRotation(angle);
    bolt.setDepth(920);

    const endX = toX - nx * 10;
    const endY = toY - ny * 10;
    const travel = Phaser.Math.Distance.Between(sx, sy, endX, endY);
    const duration = Phaser.Math.Clamp(55 + travel * 0.32, 65, 155);

    scene.tweens.add({
      targets: bolt,
      x: endX,
      y: endY,
      duration,
      ease: "Cubic.easeIn",
      onComplete: () => {
        bolt.destroy();
      }
    });
  }

  /** 몬스터 타격 시 짧은 스파크 연출 */
  function playMonsterHitFx(scene, x, y) {
    const fxMul = 1;
    if (fxMul <= 0) return;
    const fx = scene.add.container(x, y).setDepth(965);
    const core = scene.add.circle(0, 0, 4, 0xffe9a8, 0.95 * fxMul);
    const ring = scene.add.circle(0, 0, 8, 0xffc96b, 0.2 * fxMul).setStrokeStyle(2, 0xffcc7a, 0.9 * fxMul);
    fx.add([ring, core]);
    for (let i = 0; i < 5; i++) {
      const a = (Math.PI * 2 * i) / 5 + Math.random() * 0.3;
      const p = scene.add.rectangle(Math.cos(a) * 6, Math.sin(a) * 6, 7, 2, 0xfff2b0, 0.95 * fxMul);
      p.setRotation(a);
      fx.add(p);
      scene.tweens.add({
        targets: p,
        x: Math.cos(a) * (14 + Math.random() * 10),
        y: Math.sin(a) * (14 + Math.random() * 10),
        alpha: 0,
        duration: 160 + Math.random() * 90,
        ease: "Cubic.easeOut"
      });
    }
    scene.tweens.add({
      targets: [core, ring],
      alpha: 0,
      scaleX: { from: 1, to: 1.45 },
      scaleY: { from: 1, to: 1.45 },
      duration: 180,
      ease: "Cubic.easeOut",
      onComplete: () => fx.destroy()
    });
  }

  /** 무기별 손에 쥐는 자세: (x,y)=손 위치, (ox,oy)=그림에서 손이 닿는 지점, mirror=그림이 왼쪽을 향함 */
  // 무기 손잡이(쥐는 곳)를 손끝에 맞춤: ox/oy = 그림 속 손잡이 위치(0~1), 회전은 그 점을 중심으로
  const WEAPON_HOLDS = {
    default: { ox: 0.24, oy: 0.82, angle: 0, mirror: false, h: 28, maxW: 58, maxH: 34 },
    stick_lv1: { ox: 0.22, oy: 0.86, angle: 0, mirror: false, h: 30, maxW: 58, maxH: 36 },
    stick_lv2: { ox: 0.22, oy: 0.82, angle: 0, mirror: false, h: 30, maxW: 58, maxH: 36 },
    wrench_lv3: { ox: 0.22, oy: 0.84, angle: 0, mirror: false, h: 30, maxW: 58, maxH: 36 },
    // 식칼: 그림에서 손잡이가 위쪽이라 뒤집어서 칼날이 위로
    knife_lv2: { ox: 0.8, oy: 0.17, angle: 180, mirror: false, h: 30, maxW: 58, maxH: 36 },
    pickaxe_lv1: { ox: 0.2, oy: 0.86, angle: 0, mirror: false, h: 32, maxW: 58, maxH: 38 },
    axe_lv1: { ox: 0.18, oy: 0.86, angle: 0, mirror: false, h: 32, maxW: 58, maxH: 38 },
    bat_lv2: { ox: 0.2, oy: 0.88, angle: 0, mirror: false, h: 40, maxW: 40, maxH: 42 },
    katana_lv8: { ox: 0.3, oy: 0.86, angle: 0, mirror: false, h: 56, maxW: 40, maxH: 58 },
    chainsaw_lv11: { ox: 0.16, oy: 0.3, angle: 0, mirror: false, h: 26, maxW: 74, maxH: 30 },
    knife_lv5: { ox: 0.45, oy: 0.62, angle: 0, mirror: false, h: 26, maxW: 40, maxH: 30 },
    gun_lv2: { ox: 0.26, oy: 0.72, angle: 0, mirror: false, h: 26, maxW: 46, maxH: 30 },
    // 석궁: 나무 개머리(방아쇠 뒤)를 오른손에, 활 부분이 앞쪽을 향하게
    cross_lv1: { ox: 0.66, oy: 0.63, angle: 10, mirror: true, h: 30, maxW: 62, maxH: 40 }
  };
  /** 캐릭터 그림에서 잰 오른손 끝 위치(몸 중심 기준 월드 단위, 오른쪽을 볼 때) — 방향별 */
  const HAND_POS = {
    hyunsu: { front: { x: 15, y: 29 }, side: { x: 11, y: 28 }, back: { x: 15, y: 25 } },
    lala: { front: { x: 17, y: 32 }, side: { x: -2, y: 31 }, back: { x: 17, y: 30 } }
  };
  function weaponHold(id, characterId) {
    const h = WEAPON_HOLDS[id] || WEAPON_HOLDS.default;
    const hp = (HAND_POS[characterId] || HAND_POS.lala).front;
    return Object.assign({}, h, { x: hp.x, y: hp.y });
  }
  /** 좌우 반전 시 손잡이 기준점도 같이 반전 */
  function setWeaponGrip(w, hold, flip) {
    w.flipX = flip;
    w.setOrigin(flip ? 1 - hold.ox : hold.ox, hold.oy);
  }

  // ───────── 타격감 공용 함수 ─────────
  function isRangedWeapon(id) {
    return id === "cross_lv1" || id === "gun_lv2";
  }

  /** 맞은 자리 이펙트: 하얀 섬광 + 별 모양 충격 + 사방으로 튀는 조각 */
  function playImpactBurst(scene, x, y, opts = {}) {
    const big = !!opts.big;
    const strong = !!opts.strong;
    const s = (big ? 1.6 : strong ? 1.25 : 1) * (opts.small ? 0.75 : 1);
    const fx = scene.add.container(x, y).setDepth(970);
    // 섬광 원
    const flash = scene.add.circle(0, 0, 13 * s, 0xffffff, 0.95);
    // 만화풍 충격 별(뾰족한 별 모양 + 노란 속)
    const star = scene.add.graphics();
    const spikes = 8;
    const outer = 22 * s;
    const inner = 9 * s;
    const pts = [];
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outer * (0.8 + Math.random() * 0.35) : inner;
      const a = (Math.PI * i) / spikes + Math.random() * 0.12;
      pts.push(new Phaser.Math.Vector2(Math.cos(a) * r, Math.sin(a) * r));
    }
    star.fillStyle(0xffffff, 1);
    star.fillPoints(pts, true);
    star.fillStyle(strong ? 0xffd23a : 0xfff1a8, 1);
    star.fillPoints(pts.map((p) => p.clone().scale(0.62)), true);
    star.lineStyle(2, 0x1e1126, 0.9);
    star.strokePoints(pts, true);
    star.setRotation(Math.random() * Math.PI);
    fx.add([star, flash]);
    star.setScale(0.4);
    scene.tweens.add({ targets: star, scale: 1, duration: 70, ease: "Back.easeOut" });
    scene.tweens.add({ targets: star, alpha: 0, scale: 1.2, delay: 90, duration: 140, ease: "Quad.easeIn" });
    scene.tweens.add({ targets: flash, alpha: 0, scale: 1.9, duration: 150, ease: "Quad.easeOut" });
    // 속도선
    for (let i = 0; i < (big ? 10 : 6); i++) {
      const a = Math.random() * Math.PI * 2;
      const line = scene.add.rectangle(Math.cos(a) * 12 * s, Math.sin(a) * 12 * s, 14 * s, 2.4, 0xffffff, 1).setRotation(a);
      fx.add(line);
      scene.tweens.add({
        targets: line,
        x: Math.cos(a) * 34 * s,
        y: Math.sin(a) * 34 * s,
        scaleX: 0.3,
        alpha: 0,
        duration: 170 + Math.random() * 80,
        ease: "Cubic.easeOut"
      });
    }
    // 몸 색 조각(중력)
    const col = opts.color ?? 0xffa53a;
    for (let i = 0; i < (big ? 12 : strong ? 7 : 4); i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
      const sp = (40 + Math.random() * 50) * s;
      const chip = scene.add.circle(0, 0, (2 + Math.random() * 2.5) * s, col, 1).setStrokeStyle(1.2, 0x1e1126, 0.9);
      fx.add(chip);
      const dx = Math.cos(a) * sp;
      const dy = Math.sin(a) * sp;
      scene.tweens.add({ targets: chip, x: dx, duration: 420, ease: "Linear" });
      scene.tweens.add({ targets: chip, y: { from: 0, to: dy + 46 * s }, duration: 420, ease: "Quad.easeIn" });
      scene.tweens.add({ targets: chip, alpha: 0, delay: 260, duration: 160 });
    }
    scene.time.delayedCall(560, () => fx.destroy());
  }

  /** 무기에 맞는 타격음 + 몬스터 비명 */
  function playHitSounds(scene, weaponId, isMonster, objType) {
    const vol = getGameSettings().masterVolume;
    if (!scene.sound || vol <= 0) return;
    const play = (key, v, rate = 1, detune = 0) => {
      if (scene.cache.audio.exists(key)) scene.sound.play(key, { volume: v * vol, rate, detune });
    };
    const r = () => 0.92 + Math.random() * 0.16;
    if (weaponId === "cross_lv1" || weaponId === "gun_lv2") play("sfxHitArrow", 0.5, r());
    else if (weaponId === "knife_lv2" || weaponId === "knife_lv5" || weaponId === "axe_lv1" || weaponId === "katana_lv8" || weaponId === "chainsaw_lv11") play("sfxHitSharp", 0.42, r());
    else play(Math.random() < 0.5 ? "sfxHitBlunt" : "sfxHitBlunt2", 0.6, r());
    if (isMonster) {
      if (Math.random() < 0.75) play(Math.random() < 0.5 ? "sfxMonsterHurt" : "sfxMonsterHurt2", 0.3, 0.9 + Math.random() * 0.35);
    } else if (objType === "rock" || objType === "crystal" || objType === "bone") {
      play("sfxBreakRock", 0.16, 1.35 + Math.random() * 0.2);
    } else if (objType === "tree") {
      play("sfxBreakWood", 0.14, 1.4 + Math.random() * 0.2);
    }
  }

  function playBreakSound(scene, objType) {
    const vol = getGameSettings().masterVolume;
    if (!scene.sound || vol <= 0) return;
    const key = objType === "tree" ? "sfxBreakWood" : "sfxBreakRock";
    if (scene.cache.audio.exists(key)) scene.sound.play(key, { volume: 0.55 * vol, rate: objType === "crystal" ? 1.25 : 1 });
  }

  /** 무기 종류별 몬스터 타격음 톤 */
  function playMonsterHitSfx(scene, weaponId) {
    if (!scene.sound || !scene.cache.audio.exists("sfxMonsterDie")) return;
    const sfxMul = getGameSettings().masterVolume;
    if (sfxMul <= 0) return;
    let volume = 0.14;
    let rateBase = 2.0;
    let detuneMin = -120;
    let detuneMax = 120;
    if (weaponId === "cross_lv1" || weaponId === "gun_lv2") {
      // 원거리: 날카롭고 가벼운 톤
      volume = 0.12;
      rateBase = 2.26;
      detuneMin = 40;
      detuneMax = 260;
    } else if (weaponId === "knife_lv2" || weaponId === "knife_lv5") {
      // 투척/칼류: 선명한 금속성
      volume = 0.13;
      rateBase = 2.18;
      detuneMin = 10;
      detuneMax = 220;
    } else if (weaponId === "axe_lv1" || weaponId === "pickaxe_lv1") {
      // 도구류: 조금 무겁지만 찰진 타격
      volume = 0.16;
      rateBase = 1.82;
      detuneMin = -220;
      detuneMax = 20;
    } else if (weaponId === "bat_lv2" || weaponId === "stick_lv1" || weaponId === "stick_lv2") {
      // 둔기류: 둔탁한 느낌
      volume = 0.17;
      rateBase = 1.68;
      detuneMin = -280;
      detuneMax = -30;
    }
    scene.sound.play("sfxMonsterDie", {
      volume: volume * sfxMul,
      rate: rateBase + Math.random() * 0.18,
      detune: Phaser.Math.Between(detuneMin, detuneMax)
    });
  }

  /** 플레이어 피격 효과음 */
  function playPlayerHitSfx(scene) {
    if (!scene.sound || !scene.cache.audio.exists("sfxMonsterDie")) return;
    const sfxMul = getGameSettings().masterVolume;
    if (sfxMul <= 0) return;
    scene.sound.play("sfxMonsterDie", {
      volume: 0.17 * sfxMul,
      rate: 0.92 + Math.random() * 0.08,
      detune: Phaser.Math.Between(-420, -180)
    });
  }

  function createWeaponInstance(template) {
    return {
      slotKind: "weapon",
      id: template.id,
      key: template.key,
      level: template.level,
      power: template.power,
      range: template.range,
      maxDurability: template.durability || 40,
      durability: template.durability || 40
    };
  }

  /** 고른 캐릭터·마스크 레벨의 동작 시트만 불러오기 목록에 올림 */
  function queueCharSheets(scene, cid, maskLv) {
    let n = 0;
    if (cid === "hyunsu") {
      const lv = Math.max(1, Math.min(3, maskLv || 1));
      Object.keys(HYUN_ANIMS).forEach((act) =>
        ["front", "side", "back"].forEach((dir) => {
          const k = charSheetKey("hyunsu", act, dir, lv);
          if (scene.textures.exists(k)) return;
          scene.load.spritesheet(k, `asset/ink/characters/hyunsu/anim/hyunsu_${act}_${dir}_m${lv}.webp?v=6`, { frameWidth: LALA_ANIM.fw, frameHeight: LALA_ANIM.fh });
          n++;
        })
      );
    } else {
      const lv = Math.max(1, Math.min(4, maskLv || 1));
      Object.keys(LALA_ANIMS).forEach((act) =>
        ["front", "side", "back"].forEach((dir) => {
          const l = dir === "back" ? 0 : lv;
          const k = lalaSheetKey(act, dir, l);
          if (scene.textures.exists(k)) return;
          scene.load.spritesheet(k, `asset/ink/characters/lala/anim/${lalaSheetFile(act, dir, l)}.webp?v=7`, { frameWidth: LALA_ANIM.fw, frameHeight: LALA_ANIM.fh });
          n++;
        })
      );
    }
    return n;
  }

  class BootScene extends Phaser.Scene {
    constructor() {
      // 타이틀 로고는 로딩 화면에 써야 하므로 다른 리소스보다 먼저 받아 둔다
      super({ key: "Boot", pack: { files: [{ type: "image", key: "dTitleLogo", url: ASSETS.dTitleLogo }] } });
    }
    preload() {
      setupMenuCamera(this);
      try {
        document.fonts?.load("bold 20px Maplestory", "가A1");
      } catch {
        /* ignore */
      }
      // 로딩 화면: 어두운 보라 배경 + START 버튼 색의 진행 바
      this.cameras.main.setBackgroundColor("#140b1f");
      const g = this.add.graphics();
      const bw = 360;
      const bh = 14;
      const bx = GAME_W / 2 - bw / 2;
      const by = GAME_H / 2 + 62;
      // 타이틀 화면 좌측 상단 로고(1108_타이틀2.psd '타잍틀') — 살짝 숨쉬는 애니메이션
      const logo = this.add.image(GAME_W / 2, GAME_H / 2 - 78, "dTitleLogo");
      logo.setScale((psd(896) * 0.82 * 1.2) / logo.width);
      const ls = logo.scale;
      this.tweens.add({ targets: logo, scale: ls * 1.03, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const pct = this.add.text(GAME_W / 2, by + 34, "0%", { fontSize: "14px", color: "#bfb1dc" }).setOrigin(0.5);
      const draw = (p) => {
        g.clear();
        g.fillStyle(0xffffff, 0.12);
        g.fillRoundedRect(bx, by, bw, bh, bh / 2);
        g.fillStyle(0xffffff, 1);
        g.fillRoundedRect(bx - 2, by - 2, Math.max(bh + 4, (bw + 4) * p), bh + 4, (bh + 4) / 2);
        g.fillStyle(UI_PURPLE, 1);
        g.fillRoundedRect(bx, by, Math.max(bh, bw * p), bh, bh / 2);
        pct.setText(`${Math.round(p * 100)}%`);
      };
      draw(0);
      this.load.on("progress", draw);
      // itch.io HTML CDN은 잘못된 절대 URL 시 403을 반환하는 경우가 많음 → 상대 경로만 사용
      // UFO 납치 엔딩 애니메이션 (9프레임 스프라이트시트)
      ["ufo", "beam", "particles", "lala", "alien", "hyunsu"].forEach((n) => {
        const k = "end_" + n;
        if (!this.textures.exists(k)) this.load.spritesheet(k, `asset/ending/end_${n}.webp`, { frameWidth: 323, frameHeight: 304 });
      });
      // 캐릭터 동작 시트는 여기서 받지 않음 → 게임에 들어갈 때 고른 캐릭터·마스크 것만 받음 (queueCharSheets)
      Object.entries(ASSETS).forEach(([k, v]) => {
        if (!this.textures.exists(k)) this.load.image(k, v);
      });
      Object.entries(AUDIO).forEach(([k, v]) => this.load.audio(k, v));
    }
    create() {
      saveGameSettings(loadGameSettings());
      // 디자인 서체(메이플스토리)가 로드된 뒤 화면을 그려야 글자가 기본 서체로 찍히지 않음
      let started = false;
      const go = () => {
        if (started) return;
        started = true;
        this.scene.start("Start");
      };
      try {
        if (document.fonts && document.fonts.load) {
          Promise.all([
            document.fonts.load("bold 20px Maplestory", "가A1"),
            document.fonts.load("normal 20px Maplestory", "가A1")
          ]).then(go, go);
          this.time.delayedCall(3000, go);
          return;
        }
      } catch {
        /* ignore */
      }
      go();
    }
  }

  /** 오프닝 영상(story.psd 기반, 60초) — DOM <video> 오버레이, 스킵 가능 */
  const OPENING_SEEN_KEY = "lastChildren_openingSeen_v1";
  function playOpeningVideo(scene, onDone) {
    stopAllBgm(scene);
    const wrap = document.createElement("div");
    wrap.id = "opening-video";
    wrap.style.cssText = "position:fixed;inset:0;z-index:9999;background:#000;display:flex;align-items:center;justify-content:center;";
    const v = document.createElement("video");
    v.src = "asset/opening/opening.mp4?v=12";
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    v.preload = "auto";
    v.style.cssText = "width:100%;height:100%;object-fit:contain;background:#000;";
    v.volume = Math.min(1, getGameSettings().masterVolume ?? 1);
    const skip = document.createElement("button");
    skip.textContent = "SKIP ▶▶";
    skip.style.cssText =
      "position:absolute;right:max(18px,env(safe-area-inset-right));bottom:18px;padding:10px 22px;border-radius:999px;border:2px solid rgba(255,255,255,.7);" +
      "background:rgba(30,16,48,.55);color:#fff;font:bold 16px Maplestory,sans-serif;letter-spacing:1px;cursor:pointer;backdrop-filter:blur(4px);opacity:0;transition:opacity .4s";
    wrap.appendChild(v);
    wrap.appendChild(skip);
    document.body.appendChild(wrap);
    setTimeout(() => (skip.style.opacity = "1"), 600);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        localStorage.setItem(OPENING_SEEN_KEY, "1");
      } catch {
        /* ignore */
      }
      try {
        v.pause();
      } catch {
        /* ignore */
      }
      wrap.style.transition = "opacity .35s";
      wrap.style.opacity = "0";
      setTimeout(() => wrap.remove(), 380);
      onDone && onDone();
    };
    skip.addEventListener("click", (e) => {
      e.stopPropagation();
      finish();
    });
    const onKey = (e) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        window.removeEventListener("keydown", onKey);
        finish();
      }
    };
    window.addEventListener("keydown", onKey);
    v.addEventListener("ended", finish);
    v.addEventListener("error", finish);
    // 소리 켜기 버튼: 브라우저가 소리 재생을 막아 음소거로 틀어졌을 때만 보임
    const snd = document.createElement("button");
    snd.textContent = "🔊 소리 켜기";
    snd.style.cssText =
      "position:absolute;left:50%;bottom:22px;transform:translateX(-50%);padding:12px 26px;border-radius:999px;border:2px solid #fff;" +
      "background:rgba(255,79,120,.92);color:#fff;font:bold 18px Maplestory,sans-serif;cursor:pointer;display:none;box-shadow:0 4px 14px rgba(0,0,0,.4)";
    wrap.appendChild(snd);
    const unmute = (e) => {
      e && e.stopPropagation();
      v.muted = false;
      v.volume = Math.min(1, getGameSettings().masterVolume ?? 1) || 1;
      const pp = v.play();
      if (pp && pp.catch) pp.catch(() => {});
      snd.style.display = "none";
    };
    snd.addEventListener("click", unmute);
    // 영상 아무 곳이나 눌러도 소리가 켜짐 (음소거 상태일 때)
    v.addEventListener("click", () => v.muted && unmute());
    const showSoundBtn = () => {
      if (!done && v.muted) snd.style.display = "block";
    };
    const p = v.play();
    if (p && p.catch) {
      p.catch(() => {
        // 소리 자동재생이 막히면 음소거로 재생하고 "소리 켜기" 버튼을 보여 줌
        v.muted = true;
        v.play()
          .then(showSoundBtn)
          .catch(finish);
      });
    }
    // 일부 브라우저는 오류 없이 소리만 막음 → 시작 후에도 확인
    setTimeout(showSoundBtn, 800);
  }

  class StartScene extends Phaser.Scene {
    constructor() {
      super("Start");
    }
    create() {
      setupMenuCamera(this);
      perfMark("title");
      playBgm(this, "bgmMenu");
      // source_original/title.jpg 를 그대로 사용 (로고·START 버튼 포함된 완성 이미지)
      this.add.image(GAME_W / 2, GAME_H / 2, "dTitleFull").setDisplaySize(GAME_W, GAME_H).setDepth(0);
      // START 버튼 위치 (2560 기준 약 (742,1124)-(1822,1328))에 투명 클릭 영역
      const btnW = psd(1080);
      const btnH = psd(204);
      const bx = psd(742) + btnW / 2;
      const by = psd(1124) + btnH / 2;
      const glow = this.add.graphics().setDepth(5).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0);
      glow.fillStyle(0xffffff, 0.22);
      glow.fillRoundedRect(bx - btnW / 2, by - btnH / 2, btnW, btnH, btnH / 2);
      const pulse = this.tweens.add({ targets: glow, alpha: { from: 0, to: 0.6 }, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const startBtn = this.add.zone(bx, by, btnW, btnH).setInteractive({ useHandCursor: true }).setDepth(10);
      let leaving = false;
      startBtn.on("pointerover", () => {
        if (leaving) return;
        pulse.pause();
        glow.setAlpha(1);
      });
      startBtn.on("pointerout", () => {
        if (!leaving) pulse.resume();
      });
      const begin = () => {
        if (leaving) return;
        leaving = true;
        playSfx(this, "sfxStartBtn");
        pulse.stop();
        glow.setAlpha(1);
        let seen = false;
        try {
          seen = localStorage.getItem(OPENING_SEEN_KEY) === "1";
        } catch {
          /* ignore */
        }
        if (seen) this.time.delayedCall(90, () => this.scene.start("CharacterSelect"));
        else playOpeningVideo(this, () => this.scene.start("CharacterSelect"));
      };
      // 모바일 브라우저는 '손가락을 뗄 때'만 소리 있는 영상 재생을 허용 → pointerup 에서 시작
      startBtn.on("pointerup", begin);
      // 오프닝 다시 보기 (오른쪽 아래 작은 버튼)
      const ob = this.add.container(GAME_W - 78, GAME_H - 26).setDepth(20);
      const obg = this.add.graphics();
      obg.fillStyle(0x1e1030, 0.55);
      obg.fillRoundedRect(-62, -15, 124, 30, 15);
      obg.lineStyle(1.5, 0xffffff, 0.6);
      obg.strokeRoundedRect(-62, -15, 124, 30, 15);
      ob.add([obg, uiText(this, 0, 0, "▶ 오프닝 보기", 13).setOrigin(0.5)]);
      const obz = this.add.zone(GAME_W - 78, GAME_H - 26, 124, 30).setInteractive({ useHandCursor: true }).setDepth(21);
      obz.on("pointerup", () => {
        if (leaving) return;
        playSfx(this, "sfxStartBtn");
        playOpeningVideo(this, () => playBgm(this, "bgmMenu"));
      });
      // 엔딩 · 기록 (오프닝 보기 왼쪽)
      let recOpen = false;
      const rb = this.add.container(GAME_W - 78 - 132, GAME_H - 26).setDepth(20);
      const rbg = this.add.graphics();
      rbg.fillStyle(0x1e1030, 0.55);
      rbg.fillRoundedRect(-62, -15, 124, 30, 15);
      rbg.lineStyle(1.5, 0xffd86a, 0.8);
      rbg.strokeRoundedRect(-62, -15, 124, 30, 15);
      const nSeen = ENDINGS.filter((e) => readJsonKey(ENDINGS_KEY)[e.id]).length;
      rb.add([rbg, uiText(this, 0, 0, `★ 엔딩 ${nSeen}/${ENDINGS.length} · 기록`, 13, { color: "#ffe9a8" }).setOrigin(0.5)]);
      const rbz = this.add.zone(GAME_W - 78 - 132, GAME_H - 26, 124, 30).setInteractive({ useHandCursor: true }).setDepth(21);
      rbz.on("pointerup", () => {
        if (leaving || recOpen) return;
        recOpen = true;
        playSfx(this, "sfxPaper", 0.4);
        openRecordsPanel(this, () => this.time.delayedCall(50, () => (recOpen = false)));
      });
      // 매일 도전 · 출석 (엔딩·기록 왼쪽). 받을 보상이 있으면 빨간 점, 오늘 출석 전이면 자동으로 한 번 열림
      const dbx = 78; // START 버튼과 겹치지 않게 왼쪽 아래로
      const db = this.add.container(dbx, GAME_H - 26).setDepth(20);
      const dbg = this.add.graphics();
      dbg.fillStyle(0x1e1030, 0.55);
      dbg.fillRoundedRect(-62, -15, 124, 30, 15);
      dbg.lineStyle(1.5, 0x8eff9a, 0.85);
      dbg.strokeRoundedRect(-62, -15, 124, 30, 15);
      const dot = this.add.circle(56, -12, 6, 0xff4d6d, 1).setStrokeStyle(2, 0xffffff, 0.9);
      db.add([dbg, uiText(this, 0, 0, "◆ 매일 도전 · 출석", 13, { color: "#c8ffcf" }).setOrigin(0.5), dot]);
      // 버튼 위 말풍선: 오늘/내일 받을 출석 보상 미리보기
      const tipBg = this.add.graphics();
      const tipT = uiText(this, 0, -34, "", 11, { color: "#3a2300" }).setOrigin(0.5);
      db.add([tipBg, tipT]);
      const refreshTip = () => {
        tipT.setText(attendPreviewText());
        const w = tipT.width + 16;
        tipBg.clear();
        tipBg.fillStyle(0xffd86a, 1);
        tipBg.fillRoundedRect(-w / 2, -44, w, 20, 10);
        tipBg.fillTriangle(-5, -24.5, 5, -24.5, 0, -19);
      };
      refreshTip();
      this.tweens.add({ targets: [tipBg, tipT], y: "-=3", duration: 700, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const refreshDot = () => {
        dot.setVisible(dailyHasReward());
        refreshTip();
      };
      refreshDot();
      const dbz = this.add.zone(dbx, GAME_H - 26, 124, 30).setInteractive({ useHandCursor: true }).setDepth(21);
      const openDaily = () => {
        if (leaving || recOpen) return;
        recOpen = true;
        playSfx(this, "sfxPaper", 0.4);
        openDailyPanel(this, () => {
          refreshDot();
          this.time.delayedCall(50, () => (recOpen = false));
        });
      };
      dbz.on("pointerup", openDaily);
      const welcome = claimWelcomeGift();
      if (welcome) this.time.delayedCall(400, () => showMiniToast(this, `🎁 환영해요! 첫 방문 선물 +${welcome}G`));
      if (attendCanClaim()) this.time.delayedCall(welcome ? 2600 : 700, openDaily);
      const keyBegin = () => {
        if (recOpen) return;
        begin();
      };
      this.input.keyboard?.on("keydown-ENTER", keyBegin);
      this.input.keyboard?.on("keydown-SPACE", keyBegin);
    }
  }

  /** 캐릭터.psd 공통 요소: 상단 헤더 바 + 재화 표시(코인=누적 경험치, 보석=최고 생존 DAY) */
  function drawMenuHeader(scene, title, onBack, bakedInBackground = false) {
    // '사각형 1' (−22,36)-(1143,129): 왼쪽이 어둡고 오른쪽으로 사라지는 띠
    const hx = 0;
    const hy = psd(37);
    const hw = psd(1142);
    const hh = psd(91);
    if (bakedInBackground) {
      // 제목은 배경에 그려져 있으니 뒤로가기 화살표만 얹음 (MASK 화면과 같은 위치)
      const back = scene.add.image(psd(52), hy + hh / 2, "dCharArrow").setDisplaySize(psd(30), psd(35)).setFlipX(true).setAlpha(0.85).setDepth(21);
      const hit = scene.add.zone(psd(300), hy + hh / 2, psd(600), hh).setDepth(22).setInteractive({ useHandCursor: true });
      hit.on("pointerover", () => back.setAlpha(1).setTint(0xffe7ff));
      hit.on("pointerout", () => back.setAlpha(0.85).clearTint());
      hit.on("pointerdown", onBack);
      return null;
    }
    const g = scene.add.graphics().setDepth(20);
    const steps = 48;
    for (let i = 0; i < steps; i++) {
      const a = 0.6 * (1 - i / steps);
      g.fillStyle(0x000000, a);
      g.fillRect(hx + (hw / steps) * i, hy, hw / steps + 0.5, hh);
    }
    // 'CHARACTER' 텍스트 (102,54)-(517,113)
    const t = uiText(scene, psd(102), hy + hh / 2, title, 25).setOrigin(0, 0.5).setDepth(21);
    try {
      const grd = t.context.createLinearGradient(0, 0, 0, t.height);
      grd.addColorStop(0.15, "#f4efff");
      grd.addColorStop(0.9, "#9d90b8");
      t.setFill(grd);
    } catch {
      /* ignore */
    }
    if (onBack) {
      const back = scene.add
        .image(psd(52), hy + hh / 2, "dCharArrow")
        .setDisplaySize(psd(30), psd(35))
        .setFlipX(true)
        .setAlpha(0.85)
        .setDepth(21);
      const hit = scene.add
        .zone(hx + hw / 2, hy + hh / 2, hw, hh)
        .setDepth(22)
        .setInteractive({ useHandCursor: true });
      hit.on("pointerover", () => back.setAlpha(1).setTint(0xffe7ff));
      hit.on("pointerout", () => back.setAlpha(0.85).clearTint());
      hit.on("pointerdown", onBack);
      t.x = psd(102);
    }
    return t;
  }

  function drawMenuCurrency(scene, withPills) {
    // '돈' 그룹: 코인 알약 (1796,53)-(2172,126), 보석 알약 (2194,53)-(2446,126)
    if (withPills) {
      scene.add.image(psd(1796), psd(53), "dPillCoin").setOrigin(0, 0).setDisplaySize(psd(377), psd(74)).setDepth(20);
      scene.add.image(psd(2194), psd(53), "dPillGem").setOrigin(0, 0).setDisplaySize(psd(253), psd(74)).setDepth(20);
    }
    const cy = psd(92);
    const coin = uiText(scene, psd(2092), cy, getGold().toLocaleString("en-US"), 19).setOrigin(1, 0.5).setDepth(21);
    const gem = uiText(scene, psd(2367), cy, getGems().toLocaleString("en-US"), 19).setOrigin(1, 0.5).setDepth(21);
    // 마우스를 올리면 무엇을 뜻하는지 표시
    const tip = uiText(scene, psd(2446), psd(150), "", 12, { light: true, color: "#e6dcff" })
      .setOrigin(1, 0)
      .setDepth(25)
      .setVisible(false);
    const addTip = (x, w, msg) => {
      const z = scene.add.zone(x + w / 2, psd(90), w, psd(74)).setDepth(24).setInteractive();
      z.on("pointerover", () => tip.setText(msg).setVisible(true));
      z.on("pointerout", () => tip.setVisible(false));
    };
    addTip(psd(1796), psd(377), "골드 · 상점에서 사용");
    addTip(psd(2194), psd(253), `보석 · 권총·전기톱·총알 구매 (최고 DAY ${getBestDay()})`);
    return { coin, gem };
  }

  /**
   * 캐릭터 설명 화면의 스탯을 실제 능력치로 반영 (라라 80%를 기준 100으로 환산)
   * 라라: 체력 80% · 공격력 80% → 최대 HP 100, 공격 ×1.0 / 허기를 금방 느낌 → 배고픔 1.4배 빠름
   * 현수: 체력 60% · 공격력 50% → 최대 HP 75, 공격 ×0.625 / 허기를 잘 참음 → 배고픔 0.6배,
   *       만들기에 특출남 → 직접 만든 도구 내구도 +60%
   */
  const CHARACTER_STATS = {
    lala: { maxHp: 100, atkMul: 1, hungerMul: 1.4, crafter: false },
    hyunsu: { maxHp: 75, atkMul: 0.625, hungerMul: 0.6, crafter: true }
  };
  function charStats(id) {
    const base = CHARACTER_STATS[id] || CHARACTER_STATS.lala;
    // 영구 강화 반영
    const hp = upgradeLevel("hp");
    const atk = upgradeLevel("atk");
    const belly = upgradeLevel("belly");
    return {
      ...base,
      maxHp: Math.round(base.maxHp * (1 + 0.08 * hp)),
      atkMul: base.atkMul * (1 + 0.08 * atk),
      hungerMul: base.hungerMul * (1 - 0.08 * belly),
      thirstMul: 1 - 0.08 * belly,
      goldMul: 1 + 0.1 * upgradeLevel("luck")
    };
  }

  // ── 영구 강화(골드 사용, 런이 끝나도 유지) ──
  const UPGRADE_KEY = "lastChildren_upgrades";
  const UPGRADES = [
    { id: "hp", name: "튼튼한 몸", icon: "dGaugeHpIcon", max: 5, costs: [80, 160, 260, 380, 520], desc: (lv) => `최대 HP +${lv * 8}%` },
    { id: "atk", name: "힘 훈련", icon: "dIconBat", max: 5, costs: [80, 160, 260, 380, 520], desc: (lv) => `공격력 +${lv * 8}%` },
    { id: "belly", name: "든든한 배", icon: "dIconCan", max: 5, costs: [60, 120, 200, 300, 420], desc: (lv) => `배고픔·목마름 감소 -${lv * 8}%` },
    { id: "kit", name: "생존 가방", icon: "dHudBag", max: 3, costs: [100, 220, 400], desc: (lv) => ["시작 지급품 없음", "시작 시 생수·통조림", "+ 붕대", "+ 도끼"][lv] },
    { id: "luck", name: "행운의 동전", icon: "dCoin", max: 5, costs: [100, 200, 320, 460, 620], desc: (lv) => `골드 획득 +${lv * 10}%` }
  ];
  function getUpgrades() {
    try {
      const o = JSON.parse(localStorage.getItem(UPGRADE_KEY) || "{}");
      return o && typeof o === "object" ? o : {};
    } catch {
      return {};
    }
  }
  function upgradeLevel(id) {
    const n = Math.floor(getUpgrades()[id] || 0);
    const def = UPGRADES.find((u) => u.id === id);
    return Phaser.Math.Clamp(n, 0, def ? def.max : 0);
  }
  function setUpgradeLevel(id, lv) {
    const o = getUpgrades();
    o[id] = lv;
    try {
      localStorage.setItem(UPGRADE_KEY, JSON.stringify(o));
    } catch {
      /* ignore */
    }
  }

  const LAST_CHAR_KEY = "lastChildren_lastCharacter";
  function getLastCharacter() {
    try {
      const v = localStorage.getItem(LAST_CHAR_KEY);
      return v === "hyunsu" || v === "lala" ? v : "lala";
    } catch {
      return "lala";
    }
  }
  function setLastCharacter(id) {
    try {
      localStorage.setItem(LAST_CHAR_KEY, id);
    } catch {
      /* ignore */
    }
  }

  /** 마스크마다 고유 능력 (LV1은 쉬운 난이도, 높을수록 몬스터가 강해지는 대신 능력이 생김) */
  const MASK_PERKS = {
    lala: [
      { name: "기본 마스크", perk: "", line: "쉬운 모드 · 몬스터가 약해요", diff: 1 },
      { name: "방역 마스크", perk: "tarImmune", line: "검은 물 면역 · 끈적한 물에서도 안 느려져요", diff: 2 },
      { name: "화려한 방역 마스크", perk: "lifesteal", line: "흡혈 · 몬스터를 잡을 때마다 체력 +6", diff: 3 },
      { name: "LED 사이버 마스크", perk: "nightVision", line: "야간 투시 · 밤에도 밝고 공격력 +20%", diff: 4 }
    ],
    hyunsu: [
      { name: "기본 마스크", perk: "", line: "쉬운 모드 · 몬스터가 약해요", diff: 1 },
      { name: "가죽 새부리 마스크", perk: "gatherer", line: "채집 달인 · 나무 1개 더 · 바위 돌 2개 확률 UP", diff: 2 },
      { name: "레이저 로봇 마스크", perk: "autoLaser", line: "자동 레이저 · 5초마다 가까운 적을 저격", diff: 3 }
    ]
  };
  function maskPerkOf(cid, lv) {
    const list = MASK_PERKS[cid] || MASK_PERKS.lala;
    return list[Math.max(0, Math.min(list.length - 1, (lv || 1) - 1))];
  }
  /** 캐릭터 고유 특성 (아이콘 칩으로 표시) */
  const CHARACTER_TRAITS = {
    lala: [
      { icon: "dIconBat", text: "야구배트로 시작", good: true },
      { icon: "dGaugeHpIcon", text: "체력·공격 강함", good: true },
      { icon: "dIconCan", text: "배고픔 1.4배 빠름", good: false }
    ],
    hyunsu: [
      { icon: "dIconCan", text: "배고픔 천천히", good: true },
      { icon: "wToolAxe", text: "만든 도구 내구도 +60%", good: true },
      { icon: "dIconTrap2", text: "강화 덫·투석기 제작", good: true }
    ]
  };

  const CHARACTER_INFO = {
    lala: { screen: "dCharScreenLala", other: "hyunsu", name: "라라" },
    hyunsu: { screen: "dCharScreenHyunsu", other: "lala", name: "현수" }
  };

  class CharacterSelectScene extends Phaser.Scene {
    constructor() {
      super("CharacterSelect");
    }

    create(data) {
      setupMenuCamera(this);
      playBgm(this, "bgmMenu");
      this.characterId = CHARACTER_INFO[data?.characterId] ? data.characterId : getLastCharacter();
      setXpCharacter(this.characterId);
      this.leaving = false;

      // 캐릭터.psd 대지 1(라라) / 대지 1 복사(현수)를 그대로 화면 배경으로 사용
      this.screenImg = this.add
        .image(GAME_W / 2, GAME_H / 2, CHARACTER_INFO[this.characterId].screen)
        .setDisplaySize(GAME_W, GAME_H)
        .setDepth(0);
      drawMenuHeader(this, "CHARACTER", () => this.goBack(), true);
      drawMenuCurrency(this, false);

      // 선택 링 위 하이라이트(호버용)
      this.hoverRing = this.add.graphics().setDepth(12);

      // 위쪽 동그라미(다른 캐릭터) — '그룹 1 복사' (92,278)-(364,551)
      this.makeCircleHit(psd(228), psd(414.5), psd(137), () => this.switchCharacter());
      // 가운데(선택된 캐릭터) — '그룹 1' (172,601)-(444,874) + 링 '타원 7'
      this.makeCircleHit(psd(308), psd(737.5), psd(146), () => this.confirm());
      // 잠금 캐릭터 — '그룹 1 복사 2' (92,935)-(364,1207)
      this.makeCircleHit(psd(228), psd(1071), psd(137), () => this.showTip("새로운 아이는 곧 만나요!"));

      // ▶ 화살표 '다각형 1' (498,717)-(544,770) — 이 캐릭터로 시작
      const arrowZone = this.add
        .zone(psd(521), psd(743), psd(110), psd(110))
        .setDepth(14)
        .setInteractive({ useHandCursor: true });
      this.arrowGlow = this.add.circle(psd(521), psd(743), psd(42), 0xffffff, 0).setDepth(11);
      arrowZone.on("pointerover", () => this.arrowGlow.setFillStyle(0xffffff, 0.16));
      arrowZone.on("pointerout", () => this.arrowGlow.setFillStyle(0xffffff, 0));
      arrowZone.on("pointerdown", () => this.confirm());
      this.tweens.add({
        targets: this.arrowGlow,
        scale: { from: 0.85, to: 1.15 },
        duration: 700,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut"
      });

      // 큰 캐릭터 그림 영역 클릭 → 시작
      const artZone = this.add
        .zone(psd(1040), psd(750), psd(760), psd(1080))
        .setDepth(13)
        .setInteractive({ useHandCursor: true });
      artZone.on("pointerdown", () => this.confirm());

      this.drawTraits();

      this.tipText = uiText(this, psd(1020), GAME_H - 26, "", 15, {
        color: "#ffffff",
        stroke: "#1b0f2b",
        strokeThickness: 4
      })
        .setOrigin(0.5)
        .setDepth(40)
        .setAlpha(0);

      const kb = this.input.keyboard;
      if (kb) {
        ["UP", "DOWN", "W", "S", "LEFT", "TAB"].forEach((k) =>
          kb.on(`keydown-${k}`, (ev) => {
            ev?.preventDefault?.();
            this.switchCharacter();
          })
        );
        kb.on("keydown-ENTER", () => this.confirm());
        kb.on("keydown-SPACE", () => this.confirm());
        kb.on("keydown-RIGHT", () => this.confirm());
        kb.on("keydown-ESC", () => this.goBack());
      }
    }

    /** 정보 패널 안: 고유 특성 칩 / 패널 아래: 마스크로 배울 능력 미리보기 */
    drawTraits() {
      if (this.traitLayer) {
        this.tweens.killTweensOf(this.traitLayer.list);
        this.traitLayer.destroy();
      }
      const L = this.add.container(0, 0).setDepth(16);
      this.traitLayer = L;
      const cid = this.characterId;
      // 정보 패널(psd 1609~2442, 2560 기준) 안, 소개글과 체력바 사이
      const x0 = psd(1648);
      const wAll = psd(736);
      const y = psd(826);
      const traits = CHARACTER_TRAITS[cid] || [];
      const gap = 5;
      const cw = (wAll - gap * (traits.length - 1)) / traits.length;
      traits.forEach((t, i) => {
        const cx = x0 + i * (cw + gap);
        const g = this.add.graphics();
        g.fillStyle(t.good ? 0x2c1d48 : 0x4a1a2c, 0.92);
        g.fillRoundedRect(cx, y - 12, cw, 24, 12);
        g.lineStyle(1, t.good ? 0xbfa4ff : 0xff8aa6, 0.7);
        g.strokeRoundedRect(cx, y - 12, cw, 24, 12);
        const ic = this.add.image(cx + 14, y, t.icon);
        ic.setScale(17 / Math.max(ic.width, ic.height));
        const tx = uiText(this, cx + 26, y, t.text, 10, { color: t.good ? "#f1e9ff" : "#ffd0dc" }).setOrigin(0, 0.5);
        if (tx.width > cw - 30) tx.setScale((cw - 30) / tx.width);
        L.add([g, ic, tx]);
      });
      // 라라 = 초보자 추천 배지 (선택 중이면 가운데 동그라미, 아니면 위쪽 동그라미에)
      const lalaHere = cid === "lala";
      const bx = lalaHere ? psd(308) : psd(228);
      const by = lalaHere ? psd(737.5 - 146) : psd(414.5 - 137);
      const badge = this.add.container(bx, by + 2);
      const bt = uiText(this, 0, 0, "★ 초보자 추천", lalaHere ? 13 : 11, { color: "#3a2300" }).setOrigin(0.5);
      const bw = bt.width + 20;
      const bh = lalaHere ? 26 : 22;
      const bg = this.add.graphics();
      bg.fillStyle(0x2a1240, 0.45);
      bg.fillRoundedRect(-bw / 2, -bh / 2 + 2, bw, bh, bh / 2);
      bg.fillStyle(0xffd86a, 1);
      bg.fillRoundedRect(-bw / 2, -bh / 2, bw, bh, bh / 2);
      bg.lineStyle(2, 0xffffff, 0.9);
      bg.strokeRoundedRect(-bw / 2, -bh / 2, bw, bh, bh / 2);
      badge.add([bg, bt]);
      L.add(badge);
      this.tweens.add({ targets: badge, scale: 1.06, duration: 650, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    }

    makeCircleHit(x, y, r, onClick) {
      const z = this.add
        .zone(x, y, r * 2, r * 2)
        .setDepth(14)
        .setInteractive(new Phaser.Geom.Circle(r, r, r), Phaser.Geom.Circle.Contains);
      if (z.input) z.input.cursor = "pointer";
      z.on("pointerover", () => {
        this.hoverRing.clear();
        this.hoverRing.lineStyle(3, 0xffffff, 0.55);
        this.hoverRing.strokeCircle(x, y, r - 2);
        this.hoverRing.fillStyle(0xffffff, 0.07);
        this.hoverRing.fillCircle(x, y, r - 3);
      });
      z.on("pointerout", () => this.hoverRing.clear());
      z.on("pointerdown", onClick);
      return z;
    }

    switchCharacter() {
      if (this.leaving) return;
      this.characterId = CHARACTER_INFO[this.characterId].other;
      setXpCharacter(this.characterId);
      this.hoverRing.clear();
      playSfx(this, "sfxStartBtn", 0.35);
      const next = this.add
        .image(GAME_W / 2, GAME_H / 2, CHARACTER_INFO[this.characterId].screen)
        .setDisplaySize(GAME_W, GAME_H)
        .setDepth(1)
        .setAlpha(0);
      this.tweens.add({
        targets: next,
        alpha: 1,
        duration: 220,
        ease: "Quad.easeOut",
        onComplete: () => {
          this.screenImg.destroy();
          this.screenImg = next.setDepth(0);
        }
      });
      this.drawTraits();
    }

    showTip(msg) {
      this.tipText.setText(msg);
      this.tweens.killTweensOf(this.tipText);
      this.tipText.setAlpha(1);
      this.tweens.add({ targets: this.tipText, alpha: 0, delay: 1600, duration: 500 });
    }

    confirm() {
      if (this.leaving) return;
      this.leaving = true;
      playSfx(this, "sfxStartBtn");
      this.cameras.main.fadeOut(180, 10, 6, 18);
      this.time.delayedCall(190, () => this.scene.start("MaskSelect", { characterId: this.characterId }));
    }

    goBack() {
      if (this.leaving) return;
      this.leaving = true;
      this.scene.start("Start");
    }
  }

  class MaskSelectScene extends Phaser.Scene {
    constructor() {
      super("MaskSelect");
    }

    create(data) {
      setupMenuCamera(this);
      playBgm(this, "bgmMenu");
      this.characterId = CHARACTER_INFO[data?.characterId] ? data.characterId : getLastCharacter();
      setXpCharacter(this.characterId);
      this.cameras.main.fadeIn(180, 10, 6, 18);
      this.add.image(GAME_W / 2, GAME_H / 2, "dCharBg").setDisplaySize(GAME_W, GAME_H).setDepth(0);
      const goBack = () => this.scene.start("CharacterSelect", { characterId: this.characterId });
      drawMenuHeader(this, "MASK", goBack);
      drawMenuCurrency(this, true);
      this.input.keyboard?.on("keydown-ESC", () => (this.upgradePanel ? this.closeUpgrades() : goBack()));

      const totalXp = getStoredTotalXp();
      const maxUnlocked = getMaxUnlockedMaskLevel();
      const who = CHARACTER_INFO[this.characterId].name;

      uiText(this, GAME_W / 2, 92, `${who}에게 씌울 마스크를 골라 주세요`, 22).setOrigin(0.5).setDepth(5);
      const rk = getDayRankInfo(getBestDay());
      uiText(this, GAME_W / 2, 120, `캐릭터 Lv.${getCharLevel(totalXp).lv} · 누적 경험치 ${totalXp.toLocaleString("en-US")} XP · 최고 랭크 ${rk.code} 「${rk.title}」 (DAY ${rk.day})  —  ${totalXp < GRAVE_UNLOCK_XP ? `유령 묘지 개방까지 ${GRAVE_UNLOCK_XP - totalXp} XP` : "유령 묘지 개방됨"}`, 14, {
        light: true,
        color: "#d9cdef"
      })
        .setOrigin(0.5)
        .setDepth(5);

      // 카드: 캐릭터.psd 정보 패널('사각형 10')과 같은 반투명 박스 스타일
      const maskLevels = Array.from({ length: maxMaskLevelFor(this.characterId) }, (_, i) => i + 1);
      const cardW = maskLevels.length >= 4 ? 196 : 212;
      const cardH = 318;
      const gap = maskLevels.length >= 4 ? 22 : 36;
      const cy = 318;
      const startX = GAME_W / 2 - ((maskLevels.length - 1) / 2) * (cardW + gap);

      this.tipText = uiText(this, GAME_W / 2, 482, "", 15, { stroke: "#1b0f2b", strokeThickness: 4 })
        .setOrigin(0.5)
        .setDepth(40)
        .setAlpha(0);

      maskLevels.forEach((lv, i) => {
        const cx = startX + i * (cardW + gap);
        const locked = lv > maxUnlocked;
        const need = xpRequiredForMask(lv);
        const card = this.add.container(cx, cy).setDepth(10);
        const bg = this.add.graphics();
        const drawBg = (hover) => {
          bg.clear();
          bg.fillStyle(0x000000, hover && !locked ? 0.38 : 0.27);
          bg.fillRect(-cardW / 2, -cardH / 2, cardW, cardH);
          bg.lineStyle(1, 0xffffff, hover && !locked ? 0.5 : 0.14);
          bg.strokeRect(-cardW / 2 + 0.5, -cardH / 2 + 0.5, cardW - 1, cardH - 1);
        };
        drawBg(false);
        const key = getMaskTextureKeyByCharacterId(this.characterId, lv);
        const tex = this.textures.exists(key) ? key : getMaskTextureKeyByCharacterId("lala", lv);
        const shadow = this.add.ellipse(0, 78, 120, 22, 0x000000, 0.28);
        const body = fitToHeight(this.add.image(0, -10, tex), 176);
        const title = uiText(this, -cardW / 2 + 18, -cardH / 2 + 14, `LV ${lv}`, 22).setOrigin(0, 0);
        const line = this.add.rectangle(0, -cardH / 2 + 50, cardW - 32, 1, 0xffffff, 0.45);
        const sub = uiText(this, 0, cardH / 2 - 16, locked ? `${CHARACTER_INFO[this.characterId]?.name || (this.characterId === "hyunsu" ? "현수" : "라라")} Lv${MASK_UNLOCK_CHAR_LV[lv]} 도달시 해금` : "착용 가능", 15, {
          light: true,
          color: locked ? "#ffb7c8" : "#d8ffe6"
        }).setOrigin(0.5);
        const mp = maskPerkOf(this.characterId, lv);
        const nameT = uiText(this, 0, cardH / 2 - 80, mp.name, 15, { color: "#ffffff" }).setOrigin(0.5);
        const parts = mp.line.split(" · ");
        const perkG = this.add.graphics();
        perkG.fillStyle(mp.perk ? 0x8f2df2 : 0x3a2c55, mp.perk ? 0.55 : 0.7);
        perkG.fillRoundedRect(-cardW / 2 + 10, cardH / 2 - 66, cardW - 20, 34, 8);
        const perkT = uiText(this, 0, cardH / 2 - 57, parts[0], 12, { color: mp.perk ? "#ffe27a" : "#d9cdef" }).setOrigin(0.5);
        const perkD = uiText(this, 0, cardH / 2 - 41, parts[1] || "", 10, { light: true, color: "#efe6ff" }).setOrigin(0.5);
        const diff = uiText(this, cardW / 2 - 14, -cardH / 2 + 26, "★".repeat(mp.diff), 12, { color: "#ff9db4" }).setOrigin(1, 0.5);
        card.add([bg, shadow, body, line, title, diff, nameT, perkG, perkT, perkD, sub]);
        if (locked) {
          body.setTint(0x2a2238).setAlpha(0.8);
          const lock = this.add.image(0, -14, "dLockCircle").setDisplaySize(78, 78);
          card.add(lock);
        }
        const hit = this.add
          .zone(cx, cy, cardW, cardH)
          .setDepth(20)
          .setInteractive({ useHandCursor: !locked });
        hit.on("pointerover", () => {
          drawBg(true);
          if (!locked) this.tweens.add({ targets: body, y: -18, duration: 160, ease: "Quad.easeOut" });
        });
        hit.on("pointerout", () => {
          drawBg(false);
          if (!locked) this.tweens.add({ targets: body, y: -10, duration: 160, ease: "Quad.easeOut" });
        });
        hit.on("pointerdown", () => {
          if (locked) {
            this.showTip(`${this.characterId === "hyunsu" ? "현수" : "라라"} Lv${MASK_UNLOCK_CHAR_LV[lv]} 도달시 해금 · 지금 Lv${getCharLevel(totalXp).lv} (${totalXp}/${need} XP)`);
            return;
          }
          playSfx(this, "sfxStartBtn");
          const slot = loadRunSave(this.characterId, lv);
          if (slot) this.openMaskSaveChoice(lv, slot);
          else this.scene.start("Play", { maskLevel: lv, characterId: this.characterId });
        });
        // 이 마스크로 하던 판이 있으면 카드에 표시
        const slot = !locked && loadRunSave(this.characterId, lv);
        if (slot) {
          const dayN = Math.floor((slot.elapsed || 0) / CYCLE_TOTAL_SECONDS) + 1;
          const tg = this.add.graphics();
          tg.fillStyle(0x8f2df2, 1);
          tg.fillRoundedRect(-58, -cardH / 2 - 14, 116, 26, 13);
          tg.lineStyle(2, 0xffffff, 0.9);
          tg.strokeRoundedRect(-58, -cardH / 2 - 14, 116, 26, 13);
          card.add([tg, uiText(this, 0, -cardH / 2 - 1, `저장됨 · DAY ${dayN}`, 13, { color: "#ffffff" }).setOrigin(0.5)]);
        }
      });

      // 이어하기: 타이틀 START 버튼과 같은 보라색 알약 버튼
      const runSave = loadRunSave(this.characterId);
      if (runSave) {
        const by = GAME_H - 60;
        const bw = 300;
        const bh = 50;
        const btn = this.add.graphics().setDepth(30);
        const drawBtn = (hover) => {
          btn.clear();
          btn.fillStyle(0xffffff, 1);
          btn.fillRoundedRect(GAME_W / 2 - bw / 2 - 3, by - bh / 2 - 3, bw + 6, bh + 6, (bh + 6) / 2.6);
          btn.fillStyle(hover ? 0xa24dff : 0x8f2df2, 1);
          btn.fillRoundedRect(GAME_W / 2 - bw / 2, by - bh / 2, bw, bh, bh / 2.6);
          btn.fillStyle(0xffffff, 0.12);
          btn.fillRoundedRect(GAME_W / 2 - bw / 2 + 6, by - bh / 2 + 4, bw - 12, bh / 2 - 4, bh / 4);
        };
        drawBtn(false);
        uiText(
          this,
          GAME_W / 2,
          by,
          `이어하기 · LV${runSave.maskLevel} · ${formatElapsedShort(runSave.elapsed)}`,
          20,
          { stroke: "#3a1460", strokeThickness: 5 }
        )
          .setOrigin(0.5)
          .setDepth(31);
        const hit = this.add.zone(GAME_W / 2, by, bw, bh).setDepth(32).setInteractive({ useHandCursor: true });
        hit.on("pointerover", () => drawBtn(true));
        hit.on("pointerout", () => drawBtn(false));
        hit.on("pointerdown", () => {
          playSfx(this, "sfxStartBtn");
          this.scene.start("Play", { fromSave: true, characterId: runSave.characterId || this.characterId, maskLevel: runSave.maskLevel });
        });
      }
      this.createUpgradeButton();
    }

    /** 저장된 판이 있는 마스크를 고르면: 이어하기 / 새로 시작(그 마스크 저장만 삭제) */
    openMaskSaveChoice(lv, slot) {
      const D = 500;
      const parts = [];
      const dayN = Math.floor((slot.elapsed || 0) / CYCLE_TOTAL_SECONDS) + 1;
      const close = () => parts.forEach((o) => o.destroy());
      parts.push(this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x07040d, 0.7).setDepth(D).setInteractive());
      parts.push(drawUiPanel(this, 460, 250).setPosition(GAME_W / 2, GAME_H / 2).setDepth(D + 1));
      parts.push(uiText(this, GAME_W / 2, GAME_H / 2 - 82, `LV ${lv} 마스크로 하던 판이 있어요`, 22, { color: "#ffe9a8" }).setOrigin(0.5).setDepth(D + 2));
      parts.push(uiText(this, GAME_W / 2, GAME_H / 2 - 48, `DAY ${dayN} · ${formatElapsedShort(slot.elapsed)} 진행`, 15, { light: true, color: "#e9dcff" }).setOrigin(0.5).setDepth(D + 2));
      const mk = (x, y, w, label, variant, fn) => {
        const b = makePillButton(this, x, y, w, 46, label, { size: 18, variant, onClick: fn }).setDepth(D + 2);
        parts.push(b);
      };
      mk(GAME_W / 2, GAME_H / 2 + 6, 300, "이어하기", "primary", () => {
        this.scene.start("Play", { fromSave: true, characterId: this.characterId, maskLevel: lv });
      });
      mk(GAME_W / 2 - 78, GAME_H / 2 + 68, 148, "새로 시작", "secondary", () => {
        close();
        // 한 번 더 확인
        const p2 = [];
        p2.push(this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x07040d, 0.6).setDepth(D + 10).setInteractive());
        p2.push(drawUiPanel(this, 420, 200).setPosition(GAME_W / 2, GAME_H / 2).setDepth(D + 11));
        p2.push(uiText(this, GAME_W / 2, GAME_H / 2 - 50, `LV ${lv} 저장(DAY ${dayN})을 지우고\n처음부터 시작할까요?`, 18, { align: "center", lineSpacing: 6, color: "#ffd0da" }).setOrigin(0.5).setDepth(D + 12));
        const b1 = makePillButton(this, GAME_W / 2 - 90, GAME_H / 2 + 46, 160, 44, "지우고 시작", {
          size: 17,
          onClick: () => {
            clearRunSave(this.characterId, lv);
            this.scene.start("Play", { maskLevel: lv, characterId: this.characterId });
          }
        }).setDepth(D + 12);
        const b2 = makePillButton(this, GAME_W / 2 + 90, GAME_H / 2 + 46, 160, 44, "취소", { size: 17, variant: "secondary", onClick: () => p2.forEach((o) => o.destroy()) }).setDepth(D + 12);
        p2.push(b1, b2);
      });
      mk(GAME_W / 2 + 78, GAME_H / 2 + 68, 148, "취소", "secondary", close);
    }

    createUpgradeButton() {
      const bx = GAME_W - 132;
      const by = GAME_H - 60;
      makePillButton(this, bx, by, 196, 48, "영구 강화", { size: 19, variant: "secondary", onClick: () => this.openUpgrades() }).setDepth(30);
      const ic = this.add.image(bx - 70, by, "dCoin").setDepth(31);
      fitToHeight(ic, 22);
      // 살 수 있는 강화가 있으면 알림 점
      const gold = getGold();
      const can = UPGRADES.some((u) => upgradeLevel(u.id) < u.max && gold >= u.costs[upgradeLevel(u.id)]);
      if (can) {
        const dot = this.add.circle(bx + 92, by - 20, 7, 0xff4f78).setStrokeStyle(2, 0xffffff).setDepth(32);
        this.tweens.add({ targets: dot, scale: 1.3, yoyo: true, repeat: -1, duration: 500 });
      }
    }

    openUpgrades() {
      this.upgradePanel?.destroy();
      const PW = 640;
      const PH = 470;
      const o = this.add.container(GAME_W / 2, GAME_H / 2).setDepth(100);
      this.upgradePanel = o;
      // 바깥(어두운 배경)을 누르면 닫히고, 패널 안쪽 빈 곳은 눌러도 안 닫히게 막아요
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.7).setInteractive();
      dim.on("pointerup", () => this.closeUpgrades());
      const panelBlock = this.add.rectangle(0, 0, PW, PH, 0x000000, 0.001).setInteractive();
      const panel = drawUiPanel(this, PW, PH, { lineY: -PH / 2 + 70 });
      const title = uiText(this, -PW / 2 + 32, -PH / 2 + 36, "영구 강화", 26, { stroke: "#2a0f45", strokeThickness: 6 }).setOrigin(0, 0.5);
      const sub = uiText(this, -PW / 2 + 168, -PH / 2 + 38, "한 번 강화하면 모든 판에 계속 적용돼요", 13, { light: true, color: "#d9cdef" }).setOrigin(0, 0.5);
      const gold = getGold();
      const gg = this.add.graphics();
      gg.fillStyle(0x000000, 0.45);
      gg.fillRoundedRect(PW / 2 - 168, -PH / 2 + 18, 140, 36, 18);
      gg.lineStyle(1.5, 0xffd84a, 0.6);
      gg.strokeRoundedRect(PW / 2 - 168, -PH / 2 + 18, 140, 36, 18);
      const gc = this.add.image(PW / 2 - 146, -PH / 2 + 36, "dCoin");
      fitToHeight(gc, 24);
      const gt = uiText(this, PW / 2 - 40, -PH / 2 + 36, gold.toLocaleString("en-US"), 19, { color: "#ffe27a", stroke: "#3a2300", strokeThickness: 4 }).setOrigin(1, 0.5);
      o.add([dim, panelBlock, panel, title, sub, gg, gc, gt]);
      const rowH = 62;
      const y0 = -PH / 2 + 70 + 12 + rowH / 2;
      UPGRADES.forEach((u, i) => {
        const lv = upgradeLevel(u.id);
        const maxed = lv >= u.max;
        const cost = maxed ? 0 : u.costs[lv];
        const afford = !maxed && gold >= cost;
        const y = y0 + i * (rowH + 6);
        const g = this.add.graphics();
        g.fillStyle(0x2a1b42, 1);
        g.fillRoundedRect(-PW / 2 + 24, y - rowH / 2, PW - 48, rowH, 12);
        g.fillStyle(0x000000, 0.28);
        g.fillRoundedRect(-PW / 2 + 32, y - rowH / 2 + 7, 50, rowH - 14, 10);
        o.add(g);
        const ic = this.add.image(-PW / 2 + 57, y, u.icon);
        ic.setScale(40 / Math.max(ic.width, ic.height));
        o.add(ic);
        o.add(uiText(this, -PW / 2 + 96, y - 13, u.name, 17).setOrigin(0, 0.5));
        o.add(
          uiText(this, -PW / 2 + 96, y + 13, maxed ? u.desc(lv) : `${u.desc(lv)}  →  ${u.desc(lv + 1)}`, 12, {
            light: true,
            color: "#cbbfe3"
          }).setOrigin(0, 0.5)
        );
        for (let k = 0; k < u.max; k++) {
          const pip = this.add.graphics();
          pip.fillStyle(k < lv ? 0xffd84a : 0x000000, k < lv ? 1 : 0.4);
          pip.fillRoundedRect(PW / 2 - 262 + k * 18, y - 5, 14, 10, 4);
          o.add(pip);
        }
        const btn = makePillButton(this, PW / 2 - 92, y, 112, 36, maxed ? "MAX" : `${cost} G`, {
          size: 15,
          variant: afford ? "primary" : "secondary",
          onClick: () => {
            if (maxed) return;
            const now = getGold();
            if (now < cost) {
              playSfx(this, "sfxDeny", 0.4);
              this.showTip(`골드가 ${cost - now} G 부족해요 · 게임에서 몬스터를 잡아 모아요`);
              return;
            }
            setGold(now - cost);
            setUpgradeLevel(u.id, lv + 1);
            playSfx(this, "sfxBuy", 0.45);
            this.openUpgrades();
          }
        });
        if (!afford && !maxed) btn.setAlpha(0.6);
        o.add(btn);
      });
      // 닫기: 버튼을 키우고 누르는 순간(pointerdown)에도 닫히게 해서 손가락이 살짝 움직여도 확실히 닫혀요
      const closeBtn = makePillButton(this, 0, PH / 2 - 30, 180, 44, "닫기", { variant: "secondary", size: 17, onClick: () => this.closeUpgrades() });
      closeBtn.on("pointerdown", () => this.time.delayedCall(120, () => this.closeUpgrades()));
      o.add(closeBtn);
      // 오른쪽 위 ✕ 버튼도
      const xBtn = makePillButton(this, PW / 2 - 4, -PH / 2 + 4, 40, 40, "✕", { variant: "secondary", size: 18, onClick: () => this.closeUpgrades() });
      o.add(xBtn);
      this.input.keyboard?.once("keydown-ESC", () => this.closeUpgrades());
      this.tipText.setDepth(120);
    }

    closeUpgrades() {
      if (!this.upgradePanel) return;
      this.upgradePanel.destroy();
      this.upgradePanel = null;
      this.scene.restart({ characterId: this.characterId });
    }

    showTip(msg) {
      this.tipText.setText(msg);
      this.tweens.killTweensOf(this.tipText);
      this.tipText.setAlpha(1);
      this.tweens.add({ targets: this.tipText, alpha: 0, delay: 2200, duration: 500 });
    }
  }

  class PlayScene extends Phaser.Scene {
    constructor() {
      super("Play");
    }

    preload() {
      // 이번 판 캐릭터·마스크의 동작 시트만 받음 (처음 한 번만 받고 이후엔 캐시)
      const data = this.sys.settings.data || {};
      const saved = data.fromSave ? loadRunSave(data.characterId || getLastCharacter(), data.maskLevel) : null;
      const cid = saved?.characterId || data.characterId || getLastCharacter() || "lala";
      const lv = saved ? saved.maskLevel : data.maskLevel || 1;
      // 일반 몬스터(배타벌레·달라피쉬) 방향 6장 시트
      Object.values(MOB_SHEETS).forEach(([k, w, h, v]) => {
        if (!this.textures.exists(k)) this.load.spritesheet(k, `asset/ink/monsters/${k}.webp?v=${v || 1}`, { frameWidth: w, frameHeight: h });
      });
      // 배타벌레 진액 발사 12장
      Object.values(BUG_ATK_SHEETS).forEach(([k, w, h]) => {
        if (!this.textures.exists(k)) this.load.spritesheet(k, `asset/ink/monsters/${k}.webp?v=1`, { frameWidth: w, frameHeight: h });
      });
      // 달라피쉬 공격(덥석 물기) 8장
      Object.entries(FISH_ATK_SHEETS).forEach(([, [k, w, h, , , v]]) => {
        if (!this.textures.exists(k)) this.load.spritesheet(k, `asset/ink/monsters/${k}.webp?v=${v || 1}`, { frameWidth: w, frameHeight: h });
      });
      // 나이트 습격: 발광벌레 Lv1·Lv2 (방향 6장)
      if (!this.textures.exists("glow1")) this.load.spritesheet("glow1", "asset/ink/monsters/glow1.webp?v=1", { frameWidth: 157, frameHeight: 172 });
      if (!this.textures.exists("glow2")) this.load.spritesheet("glow2", "asset/ink/monsters/glow2.webp?v=1", { frameWidth: 157, frameHeight: 126 });
      // 보스: 발광나방 (등장 4 · 날기/공격 4 · 정면/옆/뒤 3)
      if (!this.textures.exists("boss_moth")) this.load.spritesheet("boss_moth", "asset/ink/monsters/boss_moth.webp?v=2", { frameWidth: 337, frameHeight: 291 });
      const n = queueCharSheets(this, cid, lv);
      if (!n) return;
      this.cameras.main.setBackgroundColor("#120a1c");
      const t = this.add.text(GAME_W / 2, GAME_H / 2, "캐릭터 준비 중… 0%", { fontSize: "18px", color: "#d9cdef" }).setOrigin(0.5);
      this.load.on("progress", (p) => t.setText(`캐릭터 준비 중… ${Math.round(p * 100)}%`));
      this.load.once("complete", () => t.destroy());
    }

    create(data) {
      // 장면을 다시 시작할 때 이전 판의 상태가 남지 않도록 초기화
      Object.assign(this, {
        shopPanel: null, shopCards: [], shopItems: [], shopTab: 0, isShopOpen: false, nearShop: false, _onShopMove: null,
        shopBubble: null, shopGreetAt: 0, zoneBanner: null,
        _graveSpawned: false, _inGrave: undefined, graveRespawnMs: 0,
        tutorialActive: false, tutCrafted: false, tutPanel: null,
        hintPanel: null, hintBg: null, hintText: null, _hintCur: null, _hintQueue: [], _hintTimer: null, _shopTipPending: false,
        _survHint: null, duskArrow: null, _duskArrowUntil: 0, _buzzAt: 0, _hintHoldUntil: 0,
        waveActive: false, waveMonsters: [], tWave: null, waveBg: null,
        isEscapeOpen: false, runaway: false, _cardUi: null, lanterns: [], reviveOpen: false, revivesUsed: 0, adReviveUsed: false, reviveShieldUntil: 0, _shieldHp: 0, peddler: null, peddlerOpen: false, nearPeddler: false, peddlerPrompt: null, _peddlerUi: null, peddlerBought: null, _peddlerDay: null, _peddlerBoughtDay: null, weather: null, weatherNow: null, wxFx: null, _dcDay: null, _regenMs: 0, _cardNextAt: 0, runCardBar: null, spits: [], _bgmWant: null, _bgmWant0: false, _bgmCheckAt: 0, fenceMap: null, fencePreview: null, _dangerFxReady: false, dangerVig: null, dangerBlur: null, _dangerTinted: false, escResult: null, escResultParts: null, escPage: 0, tGoal: null, _goalMsg: null,
        tarWarned: false, _gooLake: undefined, tarSink: 0, tarStick: 0,
        attackPointerId: null, joyPointerId: null, targetRingG: null, _glowObj: null, _glowFx: null, _pinching: false, occluders: [], tGem: null, subHud: null, subHudGeom: null, subBtnPos: null, subBtnG: null,
        isNoteOpen: false, nearNote: null, noteOverlay: null, noteSprites: null, quitMainBtn: null, quitHitGeom: null, _quitting: false, _mqShopFound: false, _mqBoughtWeapon: false, _mqFenceMade: 0, _mqTrapMade: 0, _mqToolMade: false, mainQuestIdx: 0, _mqCheckAt: 0, guideArrow: null, guideLabel: null, _guideTarget: null, mm: null, mmParts: null, explored: null, lvBadge: null, _bossWarnDay: 0, lalaAnimOn: false, _animOverride: null, lalaDir: "front", lalaAttackDir: null, _lalaKey: null, viewResetBtn: null, viewResetGeom: null, viewResetText: null, _pinch: null
      });
      saveGameSettings(loadGameSettings());
      const saved = data?.fromSave ? loadRunSave(data?.characterId || getLastCharacter(), data?.maskLevel) : null;
      if (data?.fromSave && !saved) {
        this.scene.start("MaskSelect", { characterId: data?.characterId });
        return;
      }

      if (this._onPlayPointerDown) {
        this.input.off("pointerdown", this._onPlayPointerDown);
        this._onPlayPointerDown = undefined;
      }
      if (this._slotDragStartCb) {
        this.input.off("dragstart", this._slotDragStartCb);
        this.input.off("drag", this._slotDragCb);
        this.input.off("dragend", this._slotDragEndCb);
        this.input.off("pointerup", this._slotPointerUpCb);
        this.input.off("pointermove", this._slotManualMoveCb);
        this.input.off("pointerup", this._slotManualUpCb);
        this._slotDragStartCb = undefined;
        this._slotDragCb = undefined;
        this._slotDragEndCb = undefined;
        this._slotPointerUpCb = undefined;
        this._slotManualMoveCb = undefined;
        this._slotManualUpCb = undefined;
        this.slotDragHooksBound = false;
      }

      this.isGameOver = false;
      this.autosaveMs = 0;
      this.secondsPerDay = CYCLE_TOTAL_SECONDS;
      this.isPaused = false;
      this.lastAttackAt = 0;
      this.fireHealElapsed = 0;
      this.monsterRespawnElapsed = 0;
      this.objectRespawnElapsed = 0;
      this.mushroomRespawnElapsed = 0;
      this.lowHpWarnElapsed = 0;
      this.lowHpWarnActive = false;
      this.isDiscardConfirmOpen = false;
      this.pendingDiscardSlot = -1;
      this.isMobile = this.sys.game.device.input.touch;
      this.touchMove = { x: 0, y: 0 };
      this.playerFacingLeft = false;
      this.tutorialBlocksPlay = false;

      this._loadedFromSave = !!saved;
      this._bestDayAtStart = getBestDay();
      // 이번 판 강화 카드 (이어하기면 저장된 것 그대로)
      this.runBuffs = saved?.runBuffs ? { ...saved.runBuffs } : {};
      this.runXp = saved?.runXp || 0;
      this.runCardLv = saved?.runCardLv || 0;
      this.revivesUsed = saved?.revivesUsed || 0;
      this.adReviveUsed = !!saved?.adReviveUsed;
      this.cardPending = 0;
      this.cardPickOpen = false;
      this._savedWeather = saved?.weather || null;
      this._savedPeddler = saved?.peddlerBought ? { list: saved.peddlerBought, day: saved.peddlerBoughtDay } : null;
      if (saved) {
        this.characterId = saved.characterId || data?.characterId || "lala";
        setXpCharacter(this.characterId);
        this.maskLevel = saved.maskLevel;
        this.elapsed = typeof saved.elapsed === "number" ? saved.elapsed : 0;
        this.stats = applyRunBuffStats(charStats(this.characterId), this.runBuffs);
        this.maxHp = this.stats.maxHp;
        this.hp = Math.min(this.maxHp, typeof saved.hp === "number" ? saved.hp : this.maxHp);
        this.hunger = typeof saved.hunger === "number" ? saved.hunger : 100;
        this.thirst = typeof saved.thirst === "number" ? saved.thirst : 100;
      } else {
        this.characterId = data?.characterId || getLastCharacter();
        setXpCharacter(this.characterId);
        this.maskLevel = data?.maskLevel || 1;
        this.elapsed = 0;
        this.stats = applyRunBuffStats(charStats(this.characterId), this.runBuffs);
        this.maxHp = this.stats.maxHp;
        this.hp = this.maxHp;
        setLastCharacter(this.characterId);
        this.hunger = 100;
        this.thirst = 100;
      }
      this.maskPerk = maskPerkOf(this.characterId, this.maskLevel);
      this.perk = this.maskPerk.perk;
      if (this.perk === "nightVision") this.stats.atkMul *= 1.2;
      this._laserAt = 0;

      this.worldObjects = this.add.group();
      this.mushroomPickups = [];
      this.mushroomsOnMapTotal = 0;
      this.mushroomsGatheredCount = 0;
      this.buildWorld();

      let px = saved && saved.playerX != null ? saved.playerX : PLAYER_START_X;
      let py = saved && saved.playerY != null ? saved.playerY : PLAYER_START_Y;
      if (isReservedSpot(px, py, 40)) {
        px = PLAYER_START_X;
        py = PLAYER_START_Y;
      }
      this.player = this.add.container(px, py);
      const bodyKey = getBodyTextureKeyByCharacterId(this.characterId);
      const acid = this.characterId === "hyunsu" ? "hyunsu" : "lala";
      const animLv = Math.max(1, Math.min(acid === "hyunsu" ? 3 : 4, this.maskLevel || 1));
      this.lalaAnimOn = this.textures.exists(charSheetKey(acid, "idle", "front", animLv));
      if (this.lalaAnimOn) {
        this.ensureLalaAnims();
        this.lalaDir = "front";
        this._lalaKey = null;
        const sc = 108 / LALA_ANIM.charH;
        this.playerBody = this.add.sprite(0, 0, charSheetKey(acid, "idle", "front", animLv), 0);
        this.playerBody.setOrigin(0.5, (LALA_ANIM.footY - 54 / sc) / LALA_ANIM.fh).setScale(sc);
        // 컨테이너 안의 스프라이트는 애니메이션이 자동으로 갱신되지 않음 → 업데이트 목록에 직접 등록
        this.sys.updateList.add(this.playerBody);
      } else {
        this.playerBody = fitToHeight(this.add.image(0, 0, this.textures.exists(bodyKey) ? bodyKey : "body"), 108);
      }
      this.updateMask();
      this.playerWeapon = fitToHeight(this.add.image(28, 12, "wStick1"), 28);
      // 검은 물에 발이 잠긴 모습(물 속에서만 보임)
      // 발목을 감싸는 끈적한 검은 물(울퉁불퉁한 가장자리 + 광택, 부드럽게 녹아드는 테두리)
      if (!this.textures.exists("fxTarGoo")) {
        const W = 192;
        const H = 84;
        const cv = this.textures.createCanvas("fxTarGoo", W, H);
        const ctx = cv.getContext();
        const grd = ctx.createLinearGradient(0, 18, 0, H);
        grd.addColorStop(0, "rgba(98,88,118,0.95)");
        grd.addColorStop(0.35, "rgba(62,55,78,0.97)");
        grd.addColorStop(1, "rgba(40,34,52,0.9)");
        ctx.fillStyle = grd;
        // 울퉁불퉁한 덩어리: 겹친 원 + 아래 타원
        ctx.beginPath();
        ctx.ellipse(W / 2, 54, 86, 24, 0, 0, Math.PI * 2);
        ctx.fill();
        [[36, 44, 18], [62, 36, 20], [92, 33, 22], [124, 36, 20], [152, 44, 17], [78, 42, 18], [112, 42, 18]].forEach(([x, y, r]) => {
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        });
        // 위로 늘어진 끈적한 실
        [[58, 14, 6], [100, 8, 7], [138, 18, 5]].forEach(([x, top, w]) => {
          ctx.beginPath();
          ctx.moveTo(x - w, 36);
          ctx.quadraticCurveTo(x - w * 0.4, top + 10, x, top);
          ctx.quadraticCurveTo(x + w * 0.4, top + 10, x + w, 36);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.arc(x, top + 2, w * 0.75, 0, Math.PI * 2);
          ctx.fill();
        });
        // 광택
        ctx.strokeStyle = "rgba(220,212,240,0.55)";
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(66, 40, 12, Math.PI * 1.15, Math.PI * 1.65);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(100, 36, 13, Math.PI * 1.2, Math.PI * 1.6);
        ctx.stroke();
        ctx.fillStyle = "rgba(235,228,250,0.65)";
        ctx.beginPath();
        ctx.ellipse(132, 38, 5, 3, -0.4, 0, Math.PI * 2);
        ctx.fill();
        // 가장자리를 부드럽게(아래·양옆으로 갈수록 투명)
        ctx.globalCompositeOperation = "destination-in";
        const mask = ctx.createRadialGradient(W / 2, 46, 20, W / 2, 46, 100);
        mask.addColorStop(0, "rgba(0,0,0,1)");
        mask.addColorStop(0.75, "rgba(0,0,0,0.95)");
        mask.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = mask;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = "source-over";
        cv.refresh();
      }
      this.tarRing = this.add.image(0, 50, "fxTarGoo").setDisplaySize(80, 24).setVisible(false);
      this.tarRingHi = this.add.ellipse(0, 54, 84, 16, 0x000000, 0.18).setVisible(false);
      this.player.add([this.tarRingHi, this.playerBody, this.playerWeapon, this.tarRing]);
      this.tarStick = 0;
      this.physics.add.existing(this.player);
      this.player.body.setSize(46, 66);
      // 충돌 상자를 캐릭터 발밑 쪽(허리~발)에 맞춤: 노점·경계에 자연스럽게 막힘
      this.player.body.setOffset(-23, -12);
      this.player.body.setCollideWorldBounds(true);

      this.physics.world.setBounds(0, 0, WORLD_W, WORLD_H);
      this.cameras.main.setBounds(0, 0, WORLD_W, WORLD_H);
      this.viewMul = loadViewMul();
      this.viewMulTarget = this.viewMul;
      this.cameras.main.setZoom(WORLD_ZOOM * this.viewMul);
      this.cameras.main.startFollow(this.player, true, 0.1, 0.1);
      this.setupViewZoomInput();
      this.cameras.main.roundPixels = false;
      // PSD 게임화면 톤: 월드만 살짝 어둡게 + 가장자리 비네팅
      // (모바일 성능을 위해 셰이더 대신 화면 고정 이미지 2장으로 처리, HUD 아래에 깔림)
      // 낮: 따뜻한 햇빛(가산 합성) / 밤: 푸른 어둠 — 알파는 매 프레임 낮밤 비율로 조절
      this.daySun = this.add
        .rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0xfff0c8, 0)
        .setScrollFactor(0)
        .setDepth(879)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.nightBlue = this.add
        .rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x0b1440, 0)
        .setScrollFactor(0)
        .setDepth(880);
      if (!this.textures.exists("fxVignette")) {
        const cv = this.textures.createCanvas("fxVignette", 512, 288);
        const ctx = cv.getContext();
        const grd = ctx.createRadialGradient(256, 144, 60, 256, 144, 300);
        grd.addColorStop(0, "rgba(10,4,20,0)");
        grd.addColorStop(0.55, "rgba(10,4,20,0.08)");
        grd.addColorStop(1, "rgba(10,4,20,0.62)");
        ctx.fillStyle = grd;
        ctx.fillRect(0, 0, 512, 288);
        cv.refresh();
      }
      this.moodVignette = this.add
        .image(GAME_W / 2, GAME_H / 2, "fxVignette")
        .setDisplaySize(GAME_W + 4, GAME_H + 4)
        .setScrollFactor(0)
        .setDepth(881);
      // UI 전용 카메라: scrollFactor 0 인 모든 오브젝트는 이 카메라가 1024×576 좌표로 확대 렌더
      this.uiCam = this.cameras.add(0, 0, RENDER_W, RENDER_H).setOrigin(0, 0).setZoom(UI_ZOOM);
      this.uiCam.setName("ui");
      this.events.on("prerender", this.assignCameraLayers, this);

      this.monsters = this.physics.add.group();
      this.spawnMonsters(this.maskLevel);
      this.drops = this.add.group();
      this.spawnDrops(this.maskLevel);
      // 설치형 방어물: 울타리(몬스터 차단) · 함정(밟으면 피해+기절)
      this.defFences = this.physics.add.staticGroup();
      this.defTraps = this.physics.add.staticGroup();
      this.physics.add.collider(this.monsters, this.defFences, (a, b) => this.onMonsterHitsFence(a, b), (a, b) => {
        const m = a.getData?.("monster") ? a : b;
        return !m.getData("ghost");
      });
      this.physics.add.overlap(this.monsters, this.defTraps, (a, b) => {
        const m = a.getData?.("monster") ? a : b;
        const t = m === a ? b : a;
        this.onMonsterTrap(m, t);
      });

      // 이전 버전(단축 슬롯 7칸) 저장분은 넘치는 칸을 가방으로 옮김
      const savedInv = Array.isArray(saved?.inventory) ? saved.inventory : null;
      const restored = savedInv ? deserializeInventorySlots(savedInv.slice(0, SLOT_COUNT)) : null;
      const bagSrc = [
        ...(Array.isArray(saved?.bag) ? saved.bag : []),
        ...(savedInv ? savedInv.slice(SLOT_COUNT) : [])
      ].filter((x) => !!x);
      this.bag = deserializeInventorySlots(bagSrc, BAG_COUNT) || Array.from({ length: BAG_COUNT }, () => null);
      this.bagOpen = false;
      const hasRestoredItems = restored && restored.some((x) => !!x);
      if (hasRestoredItems) {
        this.inventory = restored;
        this.equippedSlot = Phaser.Math.Clamp(saved.equippedSlot ?? 0, 0, SLOT_COUNT - 1);
        if (!this.inventory[this.equippedSlot]) {
          const fi = this.inventory.findIndex((x) => !!x);
          this.equippedSlot = fi >= 0 ? fi : 0;
        }
        const eq = this.inventory[this.equippedSlot];
        this.equippedWeapon = eq && eq.slotKind === "weapon" ? eq : null;
      } else {
        // 시작 무기: 라라는 전용 야구방망이, 현수는 Lv.1 나뭇가지 (더 좋은 무기는 상점에서)
        const startWeapon = (this.characterId || "lala") === "lala" ? WEAPONS.find((w) => w.id === "bat_lv2") : WEAPONS[0];
        this.inventory = Array.from({ length: SLOT_COUNT }, (_, i) => (i === 0 ? createWeaponInstance(startWeapon) : null));
        this.equippedSlot = 0;
        this.equippedWeapon = this.inventory[0];
        // 영구 강화 '생존 가방' 시작 지급품
        const kit = upgradeLevel("kit");
        if (kit >= 1) {
          addItemAcross(this.inventory, this.bag, "water", itemTextureKeyForId("water"), 1);
          addItemAcross(this.inventory, this.bag, "food", itemTextureKeyForId("food"), 1);
        }
        if (kit >= 2) addItemAcross(this.inventory, this.bag, "bandage", itemTextureKeyForId("bandage"), 1);
        if (kit >= 3) {
          const axeTpl = WEAPONS.find((w) => w.id === "axe_lv1");
          const si = this.inventory.findIndex((x) => !x);
          if (axeTpl && si >= 0) this.inventory[si] = createWeaponInstance(axeTpl);
        }
      }
      this.installFistAttack();

      {
        const curDay = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS);
        const qp = saved?.questProgress;
        const savedSet = Array.isArray(saved?.dailyQuestSet) ? saved.dailyQuestSet : null;
        const savedSameDay = saved && typeof saved.questDayIndex === "number" && saved.questDayIndex === curDay;
        const ok = savedSameDay && qp;
        if (ok) {
          this.questDayIndex = curDay;
          this.dailyQuestSet =
            savedSet &&
            savedSet.length > 0 &&
            savedSet.every((q) => q && typeof q.id === "string" && typeof q.target === "number" && q.target > 0)
              ? savedSet.map((q) => ({ id: q.id, label: q.label || q.id, target: Math.max(1, Math.floor(q.target)) }))
              : buildDailyQuestsForDay(curDay, this.maskLevel);
          this.questProgress = {};
          this.dailyQuestSet.forEach((q) => {
            const legacy = typeof qp[q.id] === "number" ? qp[q.id] : 0;
            this.questProgress[q.id] = Phaser.Math.Clamp(Math.floor(legacy), 0, q.target);
          });
          this.questDayCompleteRewarded = !!saved.questDayCompleteRewarded;
        } else {
          this.questDayIndex = curDay;
          this.dailyQuestSet = buildDailyQuestsForDay(curDay, this.maskLevel);
          this.questProgress = {};
          this.dailyQuestSet.forEach((q) => {
            this.questProgress[q.id] = 0;
          });
          this.questDayCompleteRewarded = false;
        }
      }

      this.escaped = !!saved?.escaped;
      {
        // 퀘스트 id로 저장 (예전 저장은 옛 순서의 번호 → id로 변환)
        const OLD_ORDER = ["tool", "shop", "buy", "region", "day20"];
        // 새 판이면 이전 판에서 이어온 메인 과제 진행도부터
        const kept = loadMainQuestProgress(this.characterId || "lala");
        const mq = saved || (kept?.id ? { mainQuestId: kept.id, mqFence: kept.fence || 0, mqTrap: kept.trap || 0 } : null);
        const qid = mq?.mainQuestId || OLD_ORDER[mq?.mainQuestIdx || 0] || "tool";
        let idx = MAIN_QUESTS.findIndex((q) => q.id === qid);
        if (idx < 0) idx = 0;
        // 예전 저장으로 이미 지나간 단계에 새로 끼워 넣은 과제는 완료로 처리
        if (!mq?.mainQuestId && idx > 0) {
          if (MAIN_QUESTS.findIndex((q) => q.id === "fence") < idx) this._mqFenceMade = 99;
          if (MAIN_QUESTS.findIndex((q) => q.id === "trap") < idx) this._mqTrapMade = 99;
        }
        this.mainQuestIdx = idx;
        if (mq?.mainQuestId) {
          this._mqFenceMade = mq.mqFence || 0;
          this._mqTrapMade = mq.mqTrap || 0;
        }
      }
      this.explored = null;
      if (saved?.explored) {
        try {
          const bin = atob(saved.explored);
          this.explored = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) this.explored[i] = bin.charCodeAt(i);
        } catch {
          this.explored = null;
        }
      }
      this.runKills = saved?.runKills || 0;
      this.runGold = saved?.runGold || 0;
      this.runBosses = saved?.runBosses || 0;
      this.runNights = saved?.runNights || 0;
      this.runCrafts = saved?.runCrafts || 0;
      this.runStuns = saved?.runStuns || 0;
      this.runNewBook = Array.isArray(saved?.runNewBook) ? saved.runNewBook.slice() : [];
      this.runNewAch = Array.isArray(saved?.runNewAch) ? saved.runNewAch.slice() : [];
      this.createHud();
      this.createShopUi();
      this.createGoalHud();
      this.createEscapeHud();
      this.createGameOverHud();
      if (this.shopBlock) this.physics.add.collider(this.player, this.shopBlock);
      if (!saved)
        this.time.delayedCall(4500, () => {
          if (this.isGameOver || this.isEscapeOpen) return;
          this.flashInfo(
            this.stats.crafter
              ? "현수: 체력·공격력은 낮지만 배고픔을 잘 참고, 손재주로 강화 덫·투석기를 만들 수 있어요"
              : "라라: 체력·공격력이 높지만 배가 금방 고파요"
          );
        });
      if (!saved)
        this.time.delayedCall(9000, () => {
          if (this.isGameOver || this.isEscapeOpen) return;
          // 튜토리얼 중이면 끝난 뒤로 미룸(finishTutorial에서 표시)
          if (this.tutorialActive) this._shopTipPending = true;
          else this.flashInfo("오른쪽 끝으로 쭉 가면 유령 상점이 있어요 → 골드로 물건을 사요!");
        });
      this.updateWeaponInHand();
      if (!saved) {
        this.time.delayedCall(300, () => this.saveRunToStorage());
      }
      if (this.isMobile) this.createTouchControls();

      if (this.input.keyboard) {
        this.cursors = this.input.keyboard.createCursorKeys();
        this.wasd = this.input.keyboard.addKeys("W,A,S,D");
        this.slotKeys = [49, 50, 51, 52, 53, 54].map((code) => this.input.keyboard.addKey(code));
        // 가방: 키 이벤트로 즉시 토글(프레임 타이밍과 무관)
        this.input.keyboard.on("keydown-Q", () => this.cycleSub());
        // 스페이스: 가장 가까운 대상 자동 공격 (없으면 바라보는 방향으로 휘두르기)
        this.input.keyboard.on("keydown-SPACE", () => {
          if (this.tutorialBlocksPlay || this.tutorialOverlayParts || this.isPaused || this.isGameOver || this.isEscapeOpen || this.isShopOpen || this.isNoteOpen) return;
          this.tryAutoAttackNearest();
        });
        // 빠른 사용: 슬롯을 고르지 않고 핫바·가방에서 바로 먹기(F) · 마시기(R) · 회복(G)
        this.input.keyboard.on("keydown-F", () => this.quickUse("hunger"));
        this.input.keyboard.on("keydown-R", () => this.quickUse("thirst"));
        this.input.keyboard.on("keydown-G", () => this.quickUse("hp"));
        this.input.keyboard.on("keydown-B", () => {
          if (!this.isPaused && !this.isGameOver && !this.tutorialBlocksPlay && !this.isShopOpen) this.toggleBag();
        });
        this.useItemKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.E);
        this.pauseKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.ESC);
        this.discardKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.DELETE);
      } else {
        this.cursors = null;
        this.wasd = null;
        this.slotKeys = [];
        this.useItemKey = null;
        this.pauseKey = null;
        this.discardKey = null;
      }

      this.input.mouse?.disableContextMenu();
      this._onPlayPointerDown = (pointer, gameObjects) => {
        if (this.tutorialBlocksPlay) return;
        if (pointer.rightButtonDown && pointer.rightButtonDown()) {
          if (this.isShopOpen || this.isPaused || this.isGameOver || this.isEscapeOpen) return;
          const wp = pointer.positionToCamera(this.cameras.main);
          this.throwSub(wp.x, wp.y);
          return;
        }
        if (this.subHudGeom && Phaser.Geom.Rectangle.Contains(this.subHudGeom, pointer.x / UI_ZOOM, pointer.y / UI_ZOOM)) {
          this.cycleSub();
          return;
        }
        if (this.tutorialActive && this.tutSkipGeom && Phaser.Geom.Rectangle.Contains(this.tutSkipGeom, pointer.x / UI_ZOOM, pointer.y / UI_ZOOM)) {
          this.finishTutorial(true);
          return;
        }
        if (this.isNoteOpen) {
          this.closeNote();
          return;
        }
        if (this.isEscapeOpen) {
          const ex = pointer.x / UI_ZOOM;
          const ey = pointer.y / UI_ZOOM;
          if (!this.escPage && this.escOverlay?.visible && Phaser.Geom.Rectangle.Contains(this.escResultGeom, ex, ey)) this.showEscapeResult();
          return;
        }
        if (this.isShopOpen) {
          this.handleShopPointer(pointer.x / UI_ZOOM, pointer.y / UI_ZOOM);
          return;
        }
        if (
          this.shopPrompt &&
          this.shopPrompt.visible &&
          Phaser.Geom.Rectangle.Contains(this.shopPromptGeom, pointer.x / UI_ZOOM, pointer.y / UI_ZOOM)
        ) {
          this.openShop();
          return;
        }
        if (this.peddlerPrompt?.visible && this.peddlerPromptGeom && Phaser.Geom.Rectangle.Contains(this.peddlerPromptGeom, pointer.x / UI_ZOOM, pointer.y / UI_ZOOM)) {
          this.openPeddler();
          return;
        }
        if (this.isDiscardConfirmOpen) {
          if (
            this.discardConfirmYesHitGeom &&
            Phaser.Geom.Rectangle.Contains(this.discardConfirmYesHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))
          ) {
            const idx = this.pendingDiscardSlot;
            this.closeDiscardConfirm(false);
            if (idx != null && idx >= 0) this.discardSlot(idx);
            return;
          }
          if (
            this.discardConfirmNoHitGeom &&
            Phaser.Geom.Rectangle.Contains(this.discardConfirmNoHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))
          ) {
            this.closeDiscardConfirm(true);
            return;
          }
          return;
        }
        if (this.isGameOver) {
          if (
            this.goRestartHitGeom &&
            Phaser.Geom.Rectangle.Contains(this.goRestartHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))
          ) {
            this.scene.restart({ maskLevel: this.maskLevel, characterId: this.characterId });
            return;
          }
          if (this.goMenuHitGeom && Phaser.Geom.Rectangle.Contains(this.goMenuHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))) {
            this.scene.start("MaskSelect", { characterId: this.characterId });
            return;
          }
          if (this.goShareHitGeom && Phaser.Geom.Rectangle.Contains(this.goShareHitGeom, pointer.x / UI_ZOOM, pointer.y / UI_ZOOM)) {
            this.shareGameOver();
            return;
          }
          return;
        }
        if (this.isPaused) {
          if (this.quitHitGeom && Phaser.Geom.Rectangle.Contains(this.quitHitGeom, pointer.x / UI_ZOOM, pointer.y / UI_ZOOM)) {
            this.quitToTitle();
            return;
          }
          if (this.viewResetGeom && Phaser.Geom.Rectangle.Contains(this.viewResetGeom, pointer.x / UI_ZOOM, pointer.y / UI_ZOOM)) {
            this.setViewTarget(VIEW_DEFAULT);
            this.viewMul = VIEW_DEFAULT;
            this.cameras.main.setZoom(WORLD_ZOOM * VIEW_DEFAULT);
            this.viewResetText?.setText("시야 초기화 · 지금 " + Math.round((1 / VIEW_DEFAULT) * 100) + "%");
            playSfx(this, "sfxStartBtn", 0.4);
            return;
          }
          if (this.saveHitGeom && Phaser.Geom.Rectangle.Contains(this.saveHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))) {
            this.saveRunToStorage();
            this.flashInfo("저장되었습니다. 마스크 화면에서 이어하기를 눌러주세요.");
            return;
          }
          if (
            this.settingsMasterHitGeom &&
            Phaser.Geom.Rectangle.Contains(this.settingsMasterHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))
          ) {
            this.cycleMasterVolumeSetting();
            return;
          }
          if (
            this.resumeHitGeom &&
            Phaser.Geom.Rectangle.Contains(this.resumeHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))
          ) {
            this.togglePause();
          }
          return;
        }
        if (
          this.craftMenuHitGeom &&
          this.craftMenuWrap &&
          this.craftMenuWrap.visible &&
          Phaser.Geom.Rectangle.Contains(this.craftMenuHitGeom, (pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))
        ) {
          let craftHits = [];
          if (Array.isArray(gameObjects) && gameObjects.length > 0) {
            craftHits = gameObjects;
          } else if (gameObjects && !Array.isArray(gameObjects)) {
            craftHits = [gameObjects];
          } else if (typeof this.input.hitTestPointer === "function") {
            craftHits = this.input.hitTestPointer(pointer) || [];
          }
          const craftTarget = craftHits.find((go) => go && go.getData && go.getData("craftMenuItemId"));
          if (craftTarget) {
            this.tryCraftFromMenu(craftTarget.getData("craftMenuItemId"));
            return;
          }
          // fallback: 일부 환경에서 hitTest 결과가 비는 경우가 있어 좌표로 행 계산
          if (this.craftMenuRows && this.craftMenuRows.length > 0) {
            const localY = (pointer.y / UI_ZOOM) - this.craftMenuWrap.y;
            let picked = null;
            let best = Infinity;
            this.craftMenuRows.forEach((row, i) => {
              const rowY = -CRAFT_MENU_H / 2 + 60 + i * 33;
              const d = Math.abs(localY - rowY);
              if (d <= 20 && d < best) {
                best = d;
                picked = row;
              }
            });
            if (picked && picked.id) this.tryCraftFromMenu(picked.id);
          }
          return;
        }
        if (this.isJoyZone(pointer) || this.isActionBtnZone(pointer)) return;
        if (this.tryPickMushroomAtPointer(pointer)) return;

        let hits = [];
        if (Array.isArray(gameObjects) && gameObjects.length > 0) {
          hits = gameObjects;
        } else if (gameObjects && !Array.isArray(gameObjects)) {
          hits = [gameObjects];
        } else if (typeof this.input.hitTestPointer === "function") {
          hits = this.input.hitTestPointer(pointer) || [];
        }

        // UI(화면 고정) 요소를 누른 경우는 공격하지 않음
        if (hits && hits.some((h) => h && h.scrollFactorX === 0)) return;
        const top = hits && hits[0];
        if (top && top.getData && top.getData("note")) return;
        if (top && top.getData && top.getData("drop")) {
          this.tryPickup(top);
          return;
        }
        if (this._pinching) return;
        // 모바일은 공격 버튼으로 공격 (화면 탭은 핀치 줌과 겹치지 않게 공격 안 함)
        if (this.isMobile || pointer.wasTouch) {
          const tm = top?.getData?.("monsterSprite");
          const to = top?.getData?.("objectSprite");
          if (tm) this.tryHitMonster(tm);
          else if (to) this.tryHitObject(to);
          return;
        }
        // 어디를 눌러도 그 방향으로 공격 (가까운 대상 자동 조준)
        const wp = pointer.positionToCamera(this.cameras.main);
        this.attackToward(wp.x, wp.y, top);
      };
      this.input.on("pointerdown", this._onPlayPointerDown);
      playBgm(this, "bgmPlay");
      this.createTutorialIfNeeded();
      if (!this._loadedFromSave) this.time.delayedCall(900, () => this.applyRankStartBonus());
      if (this.perk && !this.tutorialActive)
        this.time.delayedCall(1400, () => {
          const [a, b] = this.maskPerk.line.split(" · ");
          if (!this.isGameOver) this.showZoneBanner(`마스크 능력 · ${a}`, b || "");
        });
      this.applyYSortToWorld();
    }

    /** 아래쪽(발밑)이 화면 아래에 있을수록 앞에 그려지도록 깊이 지정 */
    ySort(obj) {
      if (!obj || !obj.active) return obj;
      const foot = obj.y + (obj.displayHeight || 0) * (1 - (obj.originY ?? 0.5));
      obj.setDepth(100 + foot * 0.1);
      return obj;
    }

    applyYSortToWorld() {
      this.occluders = [];
      this.children.list.forEach((o) => {
        if (!o || o === this.player || o.scrollFactorX !== 1) return;
        if (o.type !== "Image" && o.type !== "Sprite") return;
        if (o.depth !== 0) return;
        if (o.getData && o.getData("monster")) return;
        this.ySort(o);
        if ((o.displayHeight || 0) > 95) this.occluders.push(o);
      });
    }

    /** 몬스터·캐릭터가 큰 나무·건물 뒤에 가려지면 그 나무를 반투명하게 */
    updateOccluders(dt) {
      this._occMs = (this._occMs || 0) + dt;
      if (this._occMs < 120 || !this.occluders) return;
      this._occMs = 0;
      const cam = this.cameras.main.worldView;
      const actors = [this.player];
      this.monsters.getChildren().forEach((m) => {
        if (m.active && m.x > cam.x - 100 && m.x < cam.right + 100 && m.y > cam.y - 100 && m.y < cam.bottom + 200) actors.push(m);
      });
      this.occluders = this.occluders.filter((o) => o && o.active);
      this.occluders.forEach((o) => {
        if (o.x < cam.x - 200 || o.x > cam.right + 200 || o.y < cam.y - 300 || o.y > cam.bottom + 300) return;
        const w = o.displayWidth * 0.8;
        const left = o.x - w / 2;
        const right = o.x + w / 2;
        const top = o.y - o.displayHeight * o.originY;
        const bottom = o.y + o.displayHeight * (1 - o.originY);
        let hide = false;
        for (let i = 0; i < actors.length && !hide; i++) {
          const a = actors[i];
          if (a.depth >= o.depth) continue;
          const ay = a === this.player ? a.y : a.y;
          if (a.x > left && a.x < right && ay > top && ay < bottom) hide = true;
        }
        const target = hide ? 0.42 : o.getData("baseAlpha") ?? 0.95;
        if (o.getData("baseAlpha") == null) o.setData("baseAlpha", o.alpha || 0.95);
        if (Math.abs(o.alpha - target) > 0.01) o.setAlpha(Phaser.Math.Linear(o.alpha, target, 0.5));
      });
    }

    /** 불 스프라이트마다 fx_fire_glow(및 코어)를 항상 붙입니다. */
    attachFxFireGlow(obj, targetH) {
      const dGlow = 3;
      const dFire = 5;
      const dCore = 6;
      obj.setDepth(dFire);
      this.fireSources.push({ x: obj.x, y: obj.y });
      const glow = fitToHeight(
        this.add.image(obj.x, obj.y + targetH * 0.02, "fxFireGlow"),
        targetH * 1.9
      )
        .setAlpha(0.42)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(dGlow);
      glow.setData("baseScaleX", glow.scaleX);
      glow.setData("baseScaleY", glow.scaleY);
      glow.setData("seed", Math.random() * Math.PI * 2);
      this.fireEffects.push(glow);
      this.tweens.add({
        targets: glow,
        alpha: { from: 0.26, to: 0.62 },
        duration: 420 + Math.random() * 380,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut"
      });
      const core = this.add
        .circle(obj.x, obj.y + targetH * 0.05, 8 + Math.random() * 4, 0xffb05a, 0.9)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(dCore);
      this.tweens.add({
        targets: core,
        alpha: { from: 0.35, to: 0.95 },
        scale: { from: 0.8, to: 1.25 },
        duration: 260 + Math.random() * 220,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut"
      });
    }

    buildWorld() {
      // 바닥: PSD 타일 윗면 색의 단색(어떤 배율에서도 선명) + PSD 원본 해상도 잔디·웅덩이 장식
      this.add.rectangle(WORLD_W / 2, FIELD_H / 2, WORLD_W, FIELD_H, 0x6a4e8a).setDepth(-2);
      this.buildTarLake();
      this.buildGroundDecals();
      this.fireEffects = [];
      this.fireSources = [];
      this.mushroomPickups = [];
      this.mushroomsOnMapTotal = 0;
      this.mushroomRespawnElapsed = 0;
      this.breakableSpawnPool = [];
      this.breakableSpawnTarget = 0;

      const objectKeys = [
        "objTree3",
        "objTree4",
        "objRock1",
        "objRock2",
        "objRock3",
        "objCrystal1",
        "objCrystal2",
        "objCrystal3",
        "objMushroom1",
        "objMushroom2",
        "objMushroom3",
        "objMushroom4",
        "objBones1",
        "objBones2",
        "objBones3",
        "objBones4",
        "objBones5",
        "decoLog",
        "decoRog"
      ];

      // PSD 게임화면처럼 바위·크리스탈·버섯이 촘촘한 숲 (확대된 시야에 맞춰 밀도 증가)
      for (let i = 0; i < 300; i++) {
        const key = objectKeys[i % objectKeys.length];
        let ox = 0;
        let oy = 0;
        for (let tries = 0; tries < 20; tries++) {
          ox = 80 + Math.random() * (WORLD_W - 160);
          oy = 80 + Math.random() * (FIELD_H - 160);
          if (!isReservedSpot(ox, oy, 70) && Phaser.Math.Distance.Between(ox, oy, PLAYER_START_X, PLAYER_START_Y) > 90) break;
        }
        if (isReservedSpot(ox, oy, 70)) continue;
        const obj = this.add.image(ox, oy, key);
        const tall = key.includes("objTree") || key.includes("decoGhost") || key.includes("decoGrave");
        const crystal = key.includes("objCrystal");
        const fire = key.includes("objFire");
        const isBones = key.includes("objBones");
        const isMushroom = key.includes("objMushroom");
        let targetH = isBones
          ? 38 + Math.random() * 10
          : tall
            ? 120 + Math.random() * 30
            : crystal
              ? 70 + Math.random() * 14
              : fire
                ? 90
                : 52 + Math.random() * 20;
        if (key.includes("decoRog")) targetH *= 0.8;
        if (key === "decoLog") targetH *= 0.85;
        if (key.includes("objTree")) targetH *= 1.2 * 1.15;
        if (key === "objRock1" || key === "objRock2") targetH *= 1.35;
        // PSD 게임화면 비율에 맞춤: 묘비·유령·크리스탈은 캐릭터 대비 작게
        if (key.includes("decoGrave")) targetH *= 0.68;
        if (key.includes("decoGhost")) targetH *= 0.6;
        if (crystal) targetH *= 0.68;
        fitToHeight(obj, targetH).setAlpha(0.95);
        if (fire) this.attachFxFireGlow(obj, targetH);
        const isTree = key.includes("objTree");
        const isRock = key.includes("objRock");
        const isCrystal = key.includes("objCrystal");
        if (isMushroom) {
          this.registerMushroomPickup(obj);
        }
        // 나무 밑동·부서진 통나무도 캐면 나무가 나옴 (나무보다 빨리 캐짐)
        const isLog = key === "decoLog" || key === "decoRog";
        const isBreakable = isTree || isRock || isCrystal || isBones || isLog;
        if (isBreakable) {
          const hp = isLog ? 24 : isTree ? 40 : isRock ? 58 : isBones ? 22 : 50;
          const objType = isTree || isLog ? "tree" : isRock ? "rock" : isBones ? "bone" : "crystal";
          this.breakableSpawnPool.push({
            key,
            objType,
            hp,
            targetH: Math.max(30, Math.round(targetH))
          });
          obj.setInteractive();
          obj.setData("objectSprite", obj);
          obj.setData("breakable", true);
          obj.setData("objType", objType);
          obj.setData("hp", hp);
          obj.setData("maxHp", hp);
          this.worldObjects.add(obj);
        }
      }
      this.breakableSpawnTarget = this.breakableSpawnPool.length;
      const minInitialMushrooms = 18;
      if ((this.mushroomsOnMapTotal || 0) < minInitialMushrooms) {
        const need = minInitialMushrooms - (this.mushroomsOnMapTotal || 0);
        for (let i = 0; i < need; i++) {
          const pos = this.pickMushroomRespawnPoint();
          if (!pos) break;
          this.spawnSingleMushroomAt(pos.x, pos.y);
        }
      }

      // 몬스터가 아닌 장식 유령은 보랏빛(몬스터 유령은 파란색)
      const graveClusterKeys = ["ghostPurple", "decoGrave1", "decoGrave2"];
      for (let c = 0; c < 8; c++) {
        let cx = 0;
        let cy = 0;
        for (let tries = 0; tries < 20; tries++) {
          cx = 140 + Math.random() * (WORLD_W - 280);
          cy = 140 + Math.random() * (FIELD_H - 280);
          if (!isReservedSpot(cx, cy, 140)) break;
        }
        const clusterOff = [
          { dx: 0, dy: 0 },
          { dx: -(36 + Math.random() * 28), dy: 16 + Math.random() * 20 },
          { dx: 38 + Math.random() * 30, dy: 12 + Math.random() * 18 }
        ];
        for (let g = 0; g < 3; g++) {
          const gkey = graveClusterKeys[g];
          const obj = this.add.image(cx + clusterOff[g].dx, cy + clusterOff[g].dy, gkey);
          const targetH = (120 + Math.random() * 30) * (gkey === "ghostPurple" ? 0.6 : 0.68);
          // 장식(부서지지 않는 묘비·유령)은 살짝 어둡게 해서 배경으로 물러나게
          fitToHeight(obj, targetH).setAlpha(0.9).setTint(0xa49cb8);
        }
      }

      // 기본 설치 모닥불은 맵 전체 2개로 고정
      const baseFireH = 92;
      const baseFires = [
        { x: PLAYER_START_X - 240, y: PLAYER_START_Y - 120 },
        { x: PLAYER_START_X + 240, y: PLAYER_START_Y + 120 },
        { x: SHOP_X - 330, y: SHOP_BASE_Y + 150 }
      ];
      baseFires.forEach((f) => {
        const fire = this.add.image(f.x, f.y, "objFire");
        fitToHeight(fire, baseFireH).setAlpha(0.95);
        this.attachFxFireGlow(fire, baseFireH);
      });
      this.buildShop();
      this.buildGraveyard();
      this.buildStoryNotes();

      const nightW = Math.ceil(GAME_W * 1.4);
      const nightH = Math.ceil(GAME_H * 1.4);
      this.nightFx = this.add
        .tileSprite(GAME_W / 2, GAME_H / 2, nightW, nightH, "fxNight")
        .setScrollFactor(0)
        .setOrigin(0.5, 0.5)
        .setDepth(850)
        .setAlpha(0)
        .disableInteractive();
      this.nightShade = this.add
        .rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x000000, 0)
        .setScrollFactor(0)
        .setDepth(845)
        .disableInteractive();
      this.ensureNightVignetteTexture();
      this.nightVignette = this.add
        .image(GAME_W / 2, GAME_H / 2, "nightVignette")
        .setDisplaySize(GAME_W + 40, GAME_H + 40)
        .setScrollFactor(0)
        .setDepth(846)
        .setAlpha(0)
        .disableInteractive();
    }

    ensureNightVignetteTexture() {
      if (this.textures.exists("nightVignette")) return;
      const w = 512;
      const h = 512;
      const canvas = this.textures.createCanvas("nightVignette", w, h);
      const ctx = canvas.getContext();
      ctx.clearRect(0, 0, w, h);
      const gx = w * 0.5;
      const gy = h * 0.5;
      const inner = Math.min(w, h) * 0.2;
      const outer = Math.max(w, h) * 0.62;
      const grad = ctx.createRadialGradient(gx, gy, inner, gx, gy, outer);
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(0.55, "rgba(0,0,0,0.18)");
      grad.addColorStop(0.82, "rgba(0,0,0,0.5)");
      grad.addColorStop(1, "rgba(0,0,0,0.85)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      canvas.refresh();
    }

    registerMushroomPickup(obj) {
      if (!obj) return;
      this.mushroomsOnMapTotal += 1;
      const dw = Math.max(36, obj.displayWidth);
      const dh = Math.max(36, obj.displayHeight);
      const mush = obj.setDepth(120).setInteractive(
        new Phaser.Geom.Rectangle(-dw * 0.5, -dh * 0.5, dw, dh),
        Phaser.Geom.Rectangle.Contains,
        { useHandCursor: true }
      );
      mush.setData("mushroomPickup", true);
      this.addPickupGlow(mush, 0.75);
      mush.on("pointerdown", (_ptr, _lx, _ly, ev) => {
        if (this.isPaused || this.isGameOver) return;
        if (this.isPointerOnHud((_ptr.x / UI_ZOOM), (_ptr.y / UI_ZOOM))) return;
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        this.tryGatherMushroom(mush, true);
      });
      this.tweens.add({
        targets: mush,
        alpha: { from: 0.84, to: 1 },
        duration: 560 + Math.random() * 260,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut"
      });
      this.mushroomPickups.push(mush);
    }

    spawnSingleMushroomAt(x, y) {
      const keys = ["objMushroom1", "objMushroom2", "objMushroom3", "objMushroom4"];
      const key = keys[Phaser.Math.Between(0, keys.length - 1)];
      const obj = this.add.image(x, y, key);
      const targetH = 62 + Math.random() * 20;
      fitToHeight(obj, targetH).setAlpha(0.96);
      this.registerMushroomPickup(obj);
      return obj;
    }

    createHud() {
      this.ui = this.add.container(0, 0).setScrollFactor(0).setDepth(1000);
      this.ensureSlotGlyphTextures();

      this.slotSprites = [];
      this.slotIcons = [];
      this.slotDurTexts = [];
      this.slotDurBars = [];
      // '템칸' 그룹: 슬롯 중심 x = 854.5 + i·171 (PSD), y = 1333
      const sx = GAME_W / 2 - ((SLOT_COUNT - 1) * SLOT_STEP) / 2;
      this.slotBarSx = sx;
      this.slotStripGeom = new Phaser.Geom.Rectangle(psd(760), psd(1236), psd(1040), psd(194));
      const slotSize = psd(174);
      for (let i = 0; i < SLOT_COUNT; i++) {
        const x = sx + i * SLOT_STEP;
        const slot = this.add.image(x, SLOT_Y, "dSlotBg").setDisplaySize(slotSize, slotSize).setInteractive();
        const icon = this.add.image(x, SLOT_Y, "dIconStick").setVisible(false);
        icon.setData("slotIndex", i);
        icon.setData("homeX", x);
        icon.setData("homeY", SLOT_Y);
        // 수량: 슬롯 우하단 (PSD '그룹 8' 숫자 위치)
        const dText = uiText(this, x + psd(56), SLOT_Y + psd(56), "", 14, {
          stroke: "#1a0f24",
          strokeThickness: 3
        })
          .setOrigin(1, 1)
          .setVisible(false);
        // 내구도 바: '사각형 8'(트랙) + '레이어 34'(노란 채움)
        const durTrack = this.add
          .rectangle(x - psd(65.5), SLOT_Y + psd(54.5), psd(136), psd(14), 0x22102c, 0.85)
          .setStrokeStyle(1, 0x000000, 0.35)
          .setOrigin(0, 0.5)
          .setVisible(false);
        const durFill = this.add
          .rectangle(x - psd(65.5), SLOT_Y + psd(54.5), psd(136), psd(14), 0xfff221, 1)
          .setOrigin(0, 0.5)
          .setVisible(false);
        this.slotDurBars.push({ track: durTrack, fill: durFill });
        slot.on("pointerdown", () => this.selectSlot(i));
        icon.on("pointerdown", () => {
          this.selectSlot(i);
          if (!this.isPaused && !this.isGameOver && this.inventory[i]) {
            this.manualDragIcon = icon;
            icon.setData("draggingSlot", i);
            icon.setData("lastDragX", icon.x);
            icon.setData("lastDragY", icon.y);
          }
        });
        this.ui.add([slot, icon, durTrack, durFill, dText]);
        this.slotSprites.push(slot);
        this.slotIcons.push(icon);
        this.slotDurTexts.push(dText);
      }

      this.input.dragDistanceThreshold = 4;
      if (!this.slotDragHooksBound) {
        this.slotDragHooksBound = true;
        this._handleSlotDragRelease = (pointer, gameObject) => {
          if (!this.slotIcons || !this.slotIcons.includes(gameObject)) return;
          const idx = gameObject.getData("draggingSlot");
          if (idx == null) return;
          gameObject.setData("draggingSlot", undefined);
          const hx = gameObject.getData("homeX");
          const hy = gameObject.getData("homeY");
          const lx = gameObject.getData("lastDragX");
          const ly = gameObject.getData("lastDragY");
          const dragDiscardCandidate = !!gameObject.getData("dragDiscardCandidate");
          gameObject.setData("lastDragX", undefined);
          gameObject.setData("lastDragY", undefined);
          gameObject.setData("dragStartX", undefined);
          gameObject.setData("dragStartY", undefined);
          gameObject.setData("dragDiscardCandidate", false);
          if (!this.isPaused && !this.isGameOver) {
            const objectX = Number.isFinite(lx)
              ? lx
              : Number.isFinite(gameObject?.x)
                ? gameObject.x
                : Number.isFinite(hx)
                  ? hx
                  : 0;
            const objectY = Number.isFinite(ly)
              ? ly
              : Number.isFinite(gameObject?.y)
                ? gameObject.y
                : Number.isFinite(hy)
                  ? hy
                  : 0;
            const pointerX = Number.isFinite(pointer?.x) ? (pointer.x / UI_ZOOM) : objectX;
            const pointerY = Number.isFinite(pointer?.y) ? (pointer.y / UI_ZOOM) : objectY;
            const movedByObjectOrPointer =
              hx == null || hy == null
                ? true
                : Math.max(
                    Phaser.Math.Distance.Between(pointerX, pointerY, hx, hy),
                    Phaser.Math.Distance.Between(objectX, objectY, hx, hy)
                  ) > 2;
            const movedByPointerTravel =
              Number.isFinite(pointer?.downX) && Number.isFinite(pointer?.downY)
                ? Phaser.Math.Distance.Between(pointer.downX / UI_ZOOM, pointer.downY / UI_ZOOM, pointerX, pointerY) > 6
                : false;
            const movedFarEnough = movedByObjectOrPointer || movedByPointerTravel;
            const dropSlot = this.hotbarSlotAt(pointerX, pointerY);
            const dropBag = this.bagCellAt(pointerX, pointerY);
            if (dropSlot >= 0 && dropSlot !== idx) {
              // 다른 슬롯 위에 놓으면 자리 바꾸기
              this.swapHotbarSlots(idx, dropSlot);
            } else if (dropBag >= 0) {
              // 열린 가방 칸 위에 놓으면 가방으로 이동
              this.swapHotbarBag(idx, dropBag);
            } else if (dropSlot === idx) {
              // 제자리에 놓음 → 아무것도 안 함
            } else if (movedFarEnough || dragDiscardCandidate) {
              // 바깥으로 끌어내 놓으면 버리기(확인창)
              this.discardSlot(idx);
            }
          }
          if (hx != null && hy != null) gameObject.setPosition(hx, hy);
          this.updateWeaponInHand();
        };
        this._slotDragStartCb = (_pointer, gameObject) => {
          if (!this.slotIcons || !this.slotIcons.includes(gameObject)) return;
          const idx = gameObject.getData("slotIndex");
          if (idx == null || !this.inventory[idx]) return;
          gameObject.setData("draggingSlot", idx);
          gameObject.setData("dragStartX", gameObject.x);
          gameObject.setData("dragStartY", gameObject.y);
          gameObject.setData("lastDragX", gameObject.x);
          gameObject.setData("lastDragY", gameObject.y);
          gameObject.setData("dragDiscardCandidate", false);
        };
        this._slotDragCb = (_pointer, gameObject, dragX, dragY) => {
          if (!this.slotIcons || !this.slotIcons.includes(gameObject)) return;
          if (gameObject.getData("draggingSlot") == null) return;
          gameObject.setPosition(dragX, dragY);
          gameObject.setData("lastDragX", dragX);
          gameObject.setData("lastDragY", dragY);
          const hx = gameObject.getData("homeX");
          const hy = gameObject.getData("homeY");
          const outsideSlotBar = !Phaser.Geom.Rectangle.Contains(this.slotStripGeom, dragX, dragY);
          const movedFarEnough =
            hx == null || hy == null ? true : Phaser.Math.Distance.Between(dragX, dragY, hx, hy) > 24;
          if (outsideSlotBar && movedFarEnough) {
            gameObject.setData("dragDiscardCandidate", true);
          }
        };
        this._slotDragEndCb = (pointer, gameObject) => {
          this._handleSlotDragRelease(pointer, gameObject);
        };
        this._slotPointerUpCb = (pointer) => {
          if (!this.slotIcons) return;
          this.slotIcons.forEach((icon) => {
            if (icon && icon.getData && icon.getData("draggingSlot") != null) {
              this._handleSlotDragRelease(pointer, icon);
            }
          });
        };
        this.input.on("dragstart", this._slotDragStartCb);
        this.input.on("drag", this._slotDragCb);
        this.input.on("dragend", this._slotDragEndCb);
        this.input.on("pointerup", this._slotPointerUpCb);
        // 환경에 따라 Phaser drag 이벤트가 누락되는 경우를 위한 수동 드래그 fallback
        this._slotManualMoveCb = (pointer) => {
          if (!this.manualDragIcon || this.isPaused || this.isGameOver) return;
          if (!pointer || !pointer.isDown) return;
          const icon = this.manualDragIcon;
          const idx = icon.getData("slotIndex");
          if (idx == null || !this.inventory[idx]) return;
          icon.setPosition((pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM));
          icon.setData("lastDragX", (pointer.x / UI_ZOOM));
          icon.setData("lastDragY", (pointer.y / UI_ZOOM));
          const hx = icon.getData("homeX");
          const hy = icon.getData("homeY");
          const moved = hx == null || hy == null ? true : Phaser.Math.Distance.Between((pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM), hx, hy) > 6;
          if (moved) icon.setData("dragDiscardCandidate", true);
        };
        this._slotManualUpCb = (pointer) => {
          if (!this.manualDragIcon) return;
          const icon = this.manualDragIcon;
          this.manualDragIcon = null;
          this._handleSlotDragRelease(pointer, icon);
        };
        this.input.on("pointermove", this._slotManualMoveCb);
        this.input.on("pointerup", this._slotManualUpCb);
      }

      // '일시정지' 그룹 (21,21)-(122,122)
      const pauseC = psd(71.5);
      this.pauseBtn = this.add.image(pauseC, pauseC, "dHudPause").setDisplaySize(psd(101), psd(101));
      const pauseSx = this.pauseBtn.scaleX;
      this.pauseBtn.setDepth(1200).setScrollFactor(0);
      this.ui.add(this.pauseBtn);
      // 이미지 클릭 이슈 대비: 별도 고정 핫존(투명)으로 일시정지 보장
      this.pauseHitZone = this.add
        .rectangle(pauseC, pauseC, psd(120), psd(120), 0x000000, 0.001)
        .setScrollFactor(0)
        .setDepth(1300)
        .setInteractive({ useHandCursor: true });
      this.pauseHitZone.on("pointerover", () => this.pauseBtn.setScale(pauseSx * 1.07).setTint(0xf3e6ff));
      this.pauseHitZone.on("pointerout", () => this.pauseBtn.setScale(pauseSx).clearTint());
      this.pauseHitZone.on("pointerdown", () => this.togglePause());

      // '플레이 가이드' 버튼: 일시정지 바로 오른쪽, 같은 스타일
      const guideC = psd(71.5 + 101 + 22);
      this.guideBtn = this.add.image(guideC, pauseC, "dHudGuide").setDisplaySize(psd(101), psd(101));
      const guideSx = this.guideBtn.scaleX;
      this.guideBtn.setDepth(1200).setScrollFactor(0);
      this.ui.add(this.guideBtn);
      this.guideHitZone = this.add
        .rectangle(guideC, pauseC, psd(120), psd(120), 0x000000, 0.001)
        .setScrollFactor(0)
        .setDepth(1300)
        .setInteractive({ useHandCursor: true });
      this.guideHitZone.on("pointerover", () => this.guideBtn.setScale(guideSx * 1.07).setTint(0xf3e6ff));
      this.guideHitZone.on("pointerout", () => this.guideBtn.setScale(guideSx).clearTint());
      this.guideHitZone.on("pointerdown", () => {
        if (this.isGameOver || this.isPaused || this.tutorialOverlayParts) return;
        if (this.isShopOpen) this.closeShop();
        if (this.bagOpen) this.toggleBag(false);
        this.openGuide(false);
      });

      // '상태창' 원형 게이지: 배고픔(1133.5) · 목마름(1312.5) · 체력(1488.5), y = 102.5
      this.gauges = {};
      [
        ["hunger", "Hunger", 1133.5],
        ["thirst", "Thirst", 1312.5],
        ["hp", "Hp", 1488.5]
      ].forEach(([id, k, px]) => {
        const gx = psd(px);
        const gy = psd(102.5);
        const size = psd(163);
        const empty = this.add.image(gx, gy, `dGauge${k}Empty`).setDisplaySize(size, size);
        const fill = this.add.image(gx, gy, `dGauge${k}Fill`).setDisplaySize(size, size);
        const icon = this.add.image(gx, gy, `dGauge${k}Icon`).setDisplaySize(size, size);
        this.ui.add([empty, fill, icon]);
        this.gauges[id] = { empty, fill, icon, last: -1, x: gx, y: gy, r: size / 2 };
        // 아이콘만으로는 얼마나 남았는지 몰라서 숫자도 같이 (현재/최대)
        const numStroke = id === "hp" ? "#3a0a1c" : id === "thirst" ? "#0a2440" : "#3a2300";
        const numT = uiText(this, gx, gy + size * 0.36, "", 11, { color: "#ffffff", stroke: numStroke, strokeThickness: 4 }).setOrigin(0.5);
        this.ui.add(numT);
        this.gaugeNums = this.gaugeNums || {};
        this.gaugeNums[id] = numT;
        if (id === "hp") this.hpNumText = numT;
        // 게이지를 누르면 빠른 사용 (PC는 키 안내도 표시)
        if (!this.isMobile) {
          const keyLbl = { hunger: "F 먹기", thirst: "R 마시기", hp: "G 회복" }[id];
          const kt = uiText(this, gx, gy + size / 2 + 6, keyLbl, 10, { light: true, color: "#f4ecff", stroke: "#140a22", strokeThickness: 3 }).setOrigin(0.5);
          this.ui.add(kt);
        }
      });
      this.updateGauges();
      this.input.on("pointerdown", (p) => {
        if (this.isGameOver || this.isPaused || this.isShopOpen || this.tutorialBlocksPlay || this.tutorialOverlayParts) return;
        const x = p.x / UI_ZOOM;
        const y = p.y / UI_ZOOM;
        for (const id of ["hunger", "thirst", "hp"]) {
          const g = this.gauges?.[id];
          if (g && Phaser.Math.Distance.Between(x, y, g.x, g.y) <= g.r * 0.8) {
            this.quickUse(id);
            return;
          }
        }
      });
      // fill 아이콘류는 원본 이미지 특성상 겹쳐 보일 수 있어 표시 제외
      this.hitFlash = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W, GAME_H, 0xff4d6d, 0).setScrollFactor(0).setDepth(1600);
      this.lowHpWarnText = this.add
        .text(GAME_W / 2, SLOT_Y - 104, "위험!", {
          fontFamily: UI_FONT,
          fontSize: "22px",
          color: "#ff7f9a",
          fontStyle: "bold",
          stroke: "#2a0612",
          strokeThickness: 5
        })
        .setOrigin(0.5)
        .setScrollFactor(0)
        .setDepth(1605)
        .setVisible(false);
      this.ui.add(this.lowHpWarnText);

      // '낮밤' 원판 (2307,56)-(2494,243) + 시간 표시 바늘
      this.dialX = psd(2400);
      this.dialY = psd(149.5);
      this.dialR = psd(95);
      this.dial = this.add.image(this.dialX, this.dialY, "dHudDial").setDisplaySize(psd(190), psd(190));
      this.dialHand = this.add.graphics();
      // '날짜' 알약 (2037,272)-(2517,345): DAY / 시:분:초
      const pillG = this.add.graphics();
      pillG.fillStyle(0x000000, 0.54);
      pillG.fillRoundedRect(psd(2037), psd(272), psd(480), psd(73), psd(36.5));
      this.tClock = uiText(this, psd(2082), psd(310.5), "DAY 1", 18).setOrigin(0, 0.5);
      // 오늘 날씨 (비·눈·만월): DAY 알약 왼쪽
      this.wxLabel = uiText(this, psd(2082) - 22, psd(310.5), "", 14, { color: "#cfe3ff", stroke: "#140a22", strokeThickness: 4 }).setOrigin(1, 0.5);
      this.tTime = uiText(this, psd(2488), psd(310.5), "0 : 00 : 00", 18).setOrigin(1, 0.5);
      // 아래 재화 알약: 코인 = 누적 경험치 (가방이 열리면 가려짐 — PSD와 동일)
      this.add
        .image(psd(2141), psd(352), "dPillCoin")
        .setOrigin(0, 0)
        .setDisplaySize(psd(377), psd(74))
        .setScrollFactor(0)
        .setDepth(1000)
        .setName("xpPill");
      this.tTotalXp = uiText(this, psd(2437), psd(391.5), "", 18).setOrigin(1, 0.5);
      // 보석 알약 (PSD: 골드 아래)
      this.add
        .image(psd(2265), psd(432), "dPillGem")
        .setOrigin(0, 0)
        .setDisplaySize(psd(253), psd(74))
        .setScrollFactor(0)
        .setDepth(1000)
        .setName("gemPill");
      this.ui.add(this.children.getByName("gemPill"));
      this.tGem = uiText(this, psd(2437), psd(471.5), getGems().toLocaleString("en-US"), 18).setOrigin(1, 0.5);
      this.ui.add(this.tGem);
      // 누적 경험치·랭크 (보석 알약 아래)
      this.tXpLine = uiText(this, psd(2517), psd(532), "", 12, { color: "#e9e1ff", stroke: "#140a22", strokeThickness: 4 }).setOrigin(1, 0.5);
      this.ui.add(this.tXpLine);
      this.refreshXpLine();
      this.tTotalXp.setText(getGold().toLocaleString("en-US"));
      this.tCycle = null;
      // 안내 메시지: 슬롯 위 가운데 알약 토스트(잠시 뒤 사라짐)
      this.tInfoBg = this.add.graphics();
      this.tInfo = uiText(this, GAME_W / 2, SLOT_Y - 64, "", 15, { color: "#ffffff" }).setOrigin(0.5);
      this.ui.add([this.dial, this.dialHand, pillG, this.tClock, this.wxLabel, this.tTime, this.tTotalXp, this.tInfoBg, this.tInfo]);
      this.ui.add(this.children.getByName("xpPill"));
      this.lastNight = null;
      this.updateDayDial();

      // '가방' 버튼 (1798,1226)-(2002,1429) + '그룹 9' 가방 창
      this.createBagHud();

      // 상단 제작 설명 박스는 제거: 제작 탭만 표시
      this.craftHintBg = null;
      this.craftHintText = null;
      this.createCraftMenuHud();
      this.updateCraftUiLayout();
      if (this._onResizeUi) {
        this.scale.off("resize", this._onResizeUi);
      }
      this._onResizeUi = () => this.updateCraftUiLayout();
      this.scale.on("resize", this._onResizeUi);

      // ── 일시정지: PSD 패널 + START 스타일 버튼 ──
      this.pauseOverlay = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(1990).setVisible(false);
      const pDim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x0a0612, 0.66);
      const pPanel = drawUiPanel(this, 400, 470, { lineY: -150 });
      const pTitle = uiText(this, 0, -188, "PAUSE", 40, { stroke: "#2a0f45", strokeThickness: 6 }).setOrigin(0.5);
      try {
        const grd = pTitle.context.createLinearGradient(0, 0, 0, pTitle.height);
        grd.addColorStop(0.2, "#ffffff");
        grd.addColorStop(0.9, "#c9b5f0");
        pTitle.setFill(grd);
      } catch {
        /* ignore */
      }
      const pSub = uiText(this, 0, -128, "잠시 숨을 돌려요", 15, { light: true, color: "#d9cdef" }).setOrigin(0.5);
      this.pauseOverlay.add([pDim, pPanel, pTitle, pSub]);

      const btnW = 236;
      const resumeCy = GAME_H / 2 - 76;
      const saveCy = GAME_H / 2 - 16;
      const volumeCy = GAME_H / 2 + 38;
      const viewCy = GAME_H / 2 + 88;
      const quitCy = GAME_H / 2 + 146;
      this.resumeHitGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - btnW / 2, resumeCy - 27, btnW, 54);
      this.saveHitGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - btnW / 2, saveCy - 25, btnW, 50);
      this.settingsMasterHitGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - btnW / 2, volumeCy - 20, btnW, 40);
      this.quitHitGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - btnW / 2, quitCy - 24, btnW, 48);
      // 시야 초기화 (기본 시야로)
      this.viewResetGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - btnW / 2, viewCy - 18, btnW, 36);
      this.viewResetBtn = this.add.container(GAME_W / 2, viewCy).setScrollFactor(0).setDepth(2000).setVisible(false);
      const vG = this.add.graphics();
      vG.fillStyle(0x2a1a44, 0.9);
      vG.fillRoundedRect(-btnW / 2, -17, btnW, 34, 17);
      vG.lineStyle(2, 0xcdb8ff, 0.9);
      vG.strokeRoundedRect(-btnW / 2, -17, btnW, 34, 17);
      this.viewResetText = uiText(this, 0, 0, "시야 초기화", 15, { color: "#efe6ff" }).setOrigin(0.5);
      this.viewResetBtn.add([vG, this.viewResetText]);
      // 게임 종료(타이틀로): 붉은 톤 버튼
      this.quitMainBtn = this.add.container(GAME_W / 2, quitCy).setScrollFactor(0).setDepth(2000).setVisible(false);
      const qG = this.add.graphics();
      qG.fillStyle(0xffffff, 1);
      qG.fillRoundedRect(-btnW / 2 - 2, -24, btnW + 4, 48, 24);
      qG.fillStyle(0xe2476a, 1);
      qG.fillRoundedRect(-btnW / 2 + 2, -20, btnW - 4, 40, 20);
      qG.fillStyle(0xffffff, 0.18);
      qG.fillRoundedRect(-btnW / 2 + 10, -17, btnW - 20, 14, 7);
      this.quitMainBtn.add([qG, uiText(this, 0, 0, "게임 종료", 19, { stroke: "#7a1030", strokeThickness: 3 }).setOrigin(0.5)]);

      this.resumeMainBtn = makePillButton(this, GAME_W / 2, resumeCy, btnW, 54, "계속하기", { size: 22 })
        .setScrollFactor(0)
        .setDepth(2000)
        .setVisible(false);
      this.resumeMainText = this.resumeMainBtn.btnText;
      this.saveMainBtn = makePillButton(this, GAME_W / 2, saveCy, btnW, 48, "저장하기", { variant: "secondary", size: 19 })
        .setScrollFactor(0)
        .setDepth(2000)
        .setVisible(false);
      this.saveMainText = this.saveMainBtn.btnText;
      // 볼륨: 슬라이더 모양 칩(누를 때마다 단계 변경)
      this.settingsMasterBtn = this.add.container(GAME_W / 2, volumeCy).setScrollFactor(0).setDepth(2000).setVisible(false);
      const volG = this.add.graphics();
      volG.fillStyle(0x000000, 0.35);
      volG.fillRoundedRect(-btnW / 2, -18, btnW, 36, 18);
      volG.lineStyle(1, 0xffffff, 0.25);
      volG.strokeRoundedRect(-btnW / 2, -18, btnW, 36, 18);
      this.settingsMasterText = uiText(this, 0, 0, "", 15, { color: "#efe8ff" }).setOrigin(0.5);
      this.settingsMasterBtn.add([volG, this.settingsMasterText]);
      this.refreshMasterVolumeLabel();

      // ── 아이템 버리기 확인 ──
      this.discardConfirmOverlay = this.add
        .container(GAME_W / 2, GAME_H / 2)
        .setScrollFactor(0)
        .setDepth(2060)
        .setVisible(false);
      const dcBgDim = this.add.rectangle(0, 0, GAME_W + 30, GAME_H + 30, 0x0a0612, 0.6);
      const dcBg = drawUiPanel(this, 420, 230, { lineY: -48 });
      const dcTitle = uiText(this, 0, -76, "아이템 버리기", 26, { stroke: "#2a0f45", strokeThickness: 5 }).setOrigin(0.5);
      this.discardConfirmText = uiText(this, 0, -12, "정말 버릴까요?", 17, { light: true, color: "#f2ecff", align: "center" }).setOrigin(0.5);
      const yesW = 150;
      const yesH = 50;
      const noW = 150;
      const noH = 50;
      const yesCy = 62;
      const noCy = 62;
      const yesCx = -86;
      const noCx = 86;
      const dcYes = makePillButton(this, yesCx, yesCy, yesW - 6, yesH - 6, "버리기", { variant: "danger", size: 19 });
      const dcNo = makePillButton(this, noCx, noCy, noW - 6, noH - 6, "취소", { variant: "secondary", size: 19 });
      this.discardConfirmOverlay.add([dcBgDim, dcBg, dcTitle, this.discardConfirmText, dcYes, dcNo]);
      this.discardConfirmYesHitGeom = new Phaser.Geom.Rectangle(
        GAME_W / 2 + yesCx - yesW / 2,
        GAME_H / 2 + yesCy - yesH / 2,
        yesW,
        yesH
      );
      this.discardConfirmNoHitGeom = new Phaser.Geom.Rectangle(
        GAME_W / 2 + noCx - noW / 2,
        GAME_H / 2 + noCy - noH / 2,
        noW,
        noH
      );
      this.flashInfo(
        this.isMobile
          ? "왼쪽 화면을 끌어서 이동 · 공격 버튼을 누르고 있으면 연속 공격 · 사용 버튼으로 먹기/제작"
          : "WASD 이동 · 1~6 슬롯 · B 가방 · E 사용 · F 먹기 · R 마시기 · G 회복"
      );
      // 창을 닫거나 다른 탭으로 갈 때 즉시 저장
      if (this._onPageHide) {
        window.removeEventListener("pagehide", this._onPageHide);
        window.removeEventListener("beforeunload", this._onPageHide);
        document.removeEventListener("visibilitychange", this._onVisSave);
      }
      this._onPageHide = () => {
        try {
          if (this.sys?.isActive() && !this.isGameOver && !this.escaped) this.saveRunToStorage();
        } catch {
          /* ignore */
        }
      };
      this._onVisSave = () => {
        if (document.visibilityState === "hidden") this._onPageHide();
      };
      window.addEventListener("pagehide", this._onPageHide);
      window.addEventListener("beforeunload", this._onPageHide);
      document.addEventListener("visibilitychange", this._onVisSave);
      this.events.once("shutdown", () => {
        window.removeEventListener("pagehide", this._onPageHide);
        window.removeEventListener("beforeunload", this._onPageHide);
        document.removeEventListener("visibilitychange", this._onVisSave);
        this._onPageHide = null;
      });
      this.createLevelBadge();
      this.createRunCardBar();
      this.createQuestHud();
      this.updateQuestHud();
      this.checkMainQuest(true);
      this.createMinimap();
      this.createViewZoomButtons();
      // 컨테이너만 화면 고정이면 자식의 클릭 판정이 카메라 이동만큼 어긋남 → 자식까지 고정
      [this.ui, this.bagPanel].forEach((c) => c?.list?.forEach((ch) => ch.setScrollFactor?.(0)));
    }

    /** 오른쪽 끝 유령 상점: 노점(뒤) → 유령 상인 → 계산대(앞) 순서로 겹침 */
    buildShop() {
      const base = this.textures.get("shopBack").getSourceImage();
      const sc = SHOP_H / base.height;
      const oy = 0.943;
      this.shopParts = [];
      const back = this.add.image(SHOP_X, SHOP_BASE_Y, "shopBack").setOrigin(0.5, oy).setScale(sc);
      // 상점 유령: 보랏빛으로 몬스터 유령(파란색)과 구분
      const ghost = this.add.image(SHOP_X, SHOP_BASE_Y - SHOP_H * 0.35, "ghostPurple");
      fitToHeight(ghost, SHOP_H * 0.34);
      ghost.setAlpha(0.92);
      this.tweens.add({ targets: ghost, y: ghost.y - 6, duration: 1300, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const front = this.add.image(SHOP_X, SHOP_BASE_Y, "shopFront").setOrigin(0.5, oy).setScale(sc);
      this.shopParts = [back, ghost, front];
      this.shopGhost = ghost;
      // 랜턴 불빛(밤에 더 밝게)
      if (!this.textures.exists("fxWarmGlow")) {
        const cv = this.textures.createCanvas("fxWarmGlow", 128, 128);
        const ctx = cv.getContext();
        const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
        g.addColorStop(0, "rgba(255,226,140,0.95)");
        g.addColorStop(0.35, "rgba(255,190,90,0.45)");
        g.addColorStop(1, "rgba(255,160,60,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
        cv.refresh();
      }
      const lx = SHOP_X + (404 / 960) * SHOP_H;
      const ly = SHOP_BASE_Y - (565 / 960) * SHOP_H;
      this.shopLanternGlow = this.add.image(lx, ly, "fxWarmGlow").setDisplaySize(120, 120).setBlendMode(Phaser.BlendModes.ADD).setDepth(870);
      this.shopFloorGlow = this.add
        .image(SHOP_X, SHOP_BASE_Y + 10, "fxWarmGlow")
        .setDisplaySize(SHOP_H * 1.5, SHOP_H * 0.55)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(-0.8)
        .setAlpha(0.25);
      this.tweens.add({ targets: this.shopLanternGlow, alpha: { from: 0.75, to: 1 }, duration: 900, yoyo: true, repeat: -1 });
      // 노점 몸체 충돌(계산대·기둥을 통과하지 못하게)
      const block = this.add.zone(SHOP_X, SHOP_BASE_Y - 62, SHOP_H * 0.88, 92);
      this.physics.add.existing(block, true);
      this.shopBlock = block;
      // 상점 표지판: 노점 왼쪽 앞에 하나만
      const sign = this.add.image(SHOP_X - SHOP_H * 0.68, SHOP_BASE_Y + 30, "shopSign").setOrigin(0.5, 0.95);
      fitToHeight(sign, 92);
    }

    /** 상점 근처 판정·안내 버튼·말풍선·앞뒤 겹침 */
    updateShop() {
      if (!this.player || !this.shopParts) return;
      const px = this.player.x;
      const py = this.player.y;
      // 뒤쪽으로 돌아가면 노점이 캐릭터를 가림
      const behind = py + 50 < SHOP_BASE_Y - 30 && Math.abs(px - SHOP_X) < SHOP_H * 0.6;
      // 앞에 서 있을 때는 노점이 캐릭터보다 항상 아래(뒤)에 그려짐
      const d0 = behind ? (this.player.depth || 0) + 1 : -0.5;
      this.shopParts.forEach((o, i) => o.setDepth(d0 + i * 0.01));
      const near = !behind && Math.abs(px - SHOP_X) < SHOP_H * 0.62 && py > SHOP_BASE_Y - 90 && py < SHOP_BASE_Y + 170;
      this.nearShop = near;
      if (near) this._mqShopFound = true;
      if (this.shopPrompt) this.shopPrompt.setVisible(near && !this.isShopOpen && !this.isPaused && !this.isGameOver);
      // 다가오면 유령 상인이 인사
      const dd = Phaser.Math.Distance.Between(px, py, SHOP_X, SHOP_BASE_Y);
      if (dd < 420 && this.time.now > (this.shopGreetAt || 0)) {
        this.shopGreetAt = this.time.now + 15000;
        this.shopSay(Phaser.Utils.Array.GetRandom(["어서 와~ 골드만 있으면 뭐든 팔지!", "히히, 오늘은 뭘 사 갈래?", "밤이 오기 전에 준비해 둬~"]));
      }
      if (this.shopLanternGlow) {
        const dk = this.getDarkness(this.getCycleInfo());
        this.shopFloorGlow.setAlpha(0.12 + 0.4 * dk);
        this.shopLanternGlow.setScale(this.shopLanternGlow.scaleX, this.shopLanternGlow.scaleY);
      }
    }

    shopSay(msg) {
      if (!this.shopGhost) return;
      this.shopBubble?.destroy();
      const t = this.add
        .text(0, 0, msg, { fontSize: "13px", color: "#2a1840", fontStyle: "bold", align: "center" })
        .setOrigin(0.5);
      const w = t.width + 22;
      const h = t.height + 12;
      const g = this.add.graphics();
      g.fillStyle(0x000000, 0.25);
      g.fillRoundedRect(-w / 2 + 2, -h / 2 + 3, w, h, h / 2);
      g.fillStyle(0xfff7e6, 1);
      g.lineStyle(3, 0x24132f, 1);
      g.fillRoundedRect(-w / 2, -h / 2, w, h, h / 2);
      g.strokeRoundedRect(-w / 2, -h / 2, w, h, h / 2);
      g.fillTriangle(-6, h / 2 - 1, 6, h / 2 - 1, 0, h / 2 + 8);
      g.lineBetween(-6, h / 2 + 0.5, 0, h / 2 + 8);
      g.lineBetween(6, h / 2 + 0.5, 0, h / 2 + 8);
      const c = this.add.container(SHOP_X, SHOP_BASE_Y - SHOP_H * 0.62, [g, t]).setDepth(955).setScale(0.3).setAlpha(0);
      this.shopBubble = c;
      this.tweens.add({ targets: c, scale: 1, alpha: 1, duration: 260, ease: "Back.easeOut" });
      this.tweens.add({ targets: c, alpha: 0, delay: 3200, duration: 400, onComplete: () => c.destroy() });
    }

    createShopUi() {
      // 상점 근처 안내 버튼(모바일 터치 겸용)
      const pw = 196;
      const ph = 42;
      const pY = SLOT_Y - 112;
      this.shopPrompt = makePillButton(this, GAME_W / 2, pY, pw, ph, this.isMobile ? "상점 열기" : "상점 열기  (E)", { size: 17 }).setScrollFactor(0).setDepth(1500).setVisible(false);
      this.shopPrompt.list.forEach((ch) => ch.setScrollFactor?.(0));
      this.tweens.add({ targets: this.shopPrompt, y: pY - 4, duration: 600, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      this.shopPromptGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - pw / 2 - 4, pY - ph / 2 - 8, pw + 8, ph + 14);
    }

    /** 지금 탭에 보일 상품(라라 전용 무기는 라라일 때만) */
    shopListForTab(tab) {
      return SHOP_ITEMS.filter((it) => it.tab === tab && (!it.lalaOnly || this.characterId === "lala"));
    }

    buildShopPanel(tab = this.shopTab || 0) {
      this.shopTab = tab;
      this.shopItems = this.shopListForTab(tab);
      const PW = 620;
      const PH = 520;
      const o = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(2050).setVisible(false);
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x0a0612, 0.62);
      const panel = drawUiPanel(this, PW, PH, { lineY: -PH / 2 + 74 });
      const ghost = this.add.image(-PW / 2 + 54, -PH / 2 + 40, "ghostPurple");
      fitToHeight(ghost, 58);
      this.tweens.add({ targets: ghost, y: ghost.y - 3, duration: 1100, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const title = uiText(this, -PW / 2 + 92, -PH / 2 + 26, "유령 상점", 26, { stroke: "#2a0f45", strokeThickness: 6 }).setOrigin(0, 0.5);
      const sub = uiText(this, -PW / 2 + 94, -PH / 2 + 54, "골드·보석으로 물건을 사세요", 13, { light: true, color: "#d9cdef" }).setOrigin(0, 0.5);
      // 보유 골드·보석
      const gg = this.add.graphics();
      const pill = (x, color) => {
        gg.fillStyle(0x000000, 0.45);
        gg.fillRoundedRect(x, -PH / 2 + 22, 116, 34, 17);
        gg.lineStyle(1.5, color, 0.6);
        gg.strokeRoundedRect(x, -PH / 2 + 22, 116, 34, 17);
      };
      pill(PW / 2 - 262, 0xffd84a);
      pill(PW / 2 - 140, 0xe07bff);
      const gc = this.add.image(PW / 2 - 242, -PH / 2 + 39, "dCoin");
      fitToHeight(gc, 22);
      const gm = this.add.image(PW / 2 - 120, -PH / 2 + 39, "dGem");
      fitToHeight(gm, 22);
      this.shopGoldText = uiText(this, PW / 2 - 154, -PH / 2 + 39, "0", 17, { color: "#ffe27a", stroke: "#3a2300", strokeThickness: 4 }).setOrigin(1, 0.5);
      this.shopGemText = uiText(this, PW / 2 - 32, -PH / 2 + 39, "0", 17, { color: "#f6b8ff", stroke: "#2a0838", strokeThickness: 4 }).setOrigin(1, 0.5);
      o.add([dim, panel, ghost, title, sub, gg, gc, gm, this.shopGoldText, this.shopGemText]);
      // 탭
      const tabY = -PH / 2 + 98;
      const tabs = ["생존 용품", "무기"];
      this.shopTabGeoms = [];
      tabs.forEach((label, ti) => {
        const tx = (ti - 0.5) * 170;
        const btn = makePillButton(this, tx, tabY, 160, 34, label, { size: 15, variant: ti === tab ? "primary" : "secondary" });
        if (ti !== tab) btn.setAlpha(0.75);
        o.add(btn);
        this.shopTabGeoms.push(new Phaser.Geom.Rectangle(GAME_W / 2 + tx - 82, GAME_H / 2 + tabY - 19, 164, 38));
      });
      // 상품 카드 3열
      const CW = 184;
      const CH = 70;
      const gapX = 10;
      const gapY = 9;
      const x0 = -(CW + gapX);
      const y0 = tabY + 30 + CH / 2;
      this.shopCards = [];
      this.shopItems.forEach((it, i) => {
        const col = i % 3;
        const row = Math.floor(i / 3);
        const cx = x0 + col * (CW + gapX);
        const cy = y0 + row * (CH + gapY);
        const card = this.add.container(cx, cy);
        const bg = this.add.graphics();
        const wtpl = it.kind === "weapon" ? WEAPONS.find((w) => w.id === it.id) : null;
        const icon = this.add.image(-CW / 2 + 36, 0, slotIconKeyForEntry(wtpl ? { slotKind: "weapon", id: it.id, key: wtpl.key } : { slotKind: "item", itemId: it.id }));
        const s = Math.min(50 / icon.width, 50 / icon.height);
        icon.setScale(s);
        const nm = (wtpl ? `Lv.${wtpl.lv} ` : "") + displayName(it.id) + (it.count > 1 ? ` ×${it.count}` : "");
        const name = uiText(this, -CW / 2 + 70, -14, nm, nm.length > 9 ? 13 : 15).setOrigin(0, 0.5);
        const desc = uiText(this, -CW / 2 + 70, 6, it.desc, 11, { light: true, color: it.lalaOnly ? "#9fd8ff" : "#cbbfe3" }).setOrigin(0, 0.5);
        const gem = it.cur === "gem";
        const coin = this.add.image(-CW / 2 + 76, 25, gem ? "dGem" : "dCoin");
        fitToHeight(coin, gem ? 16 : 14);
        const price = uiText(this, -CW / 2 + 87, 25, String(it.price), 14, gem ? { color: "#f6b8ff", stroke: "#2a0838", strokeThickness: 3 } : { color: "#ffe27a", stroke: "#3a2300", strokeThickness: 3 }).setOrigin(0, 0.5);
        const needLv = wtpl ? wtpl.lv : 0;
        const buy = uiText(this, CW / 2 - 12, 25, "구매", 12, { color: "#ffffff" }).setOrigin(1, 0.5);
        card.needLv = needLv;
        card.add([bg, icon, name, desc, coin, price, buy]);
        card.priceText = price;
        card.buyText = buy;
        o.add(card);
        this.shopCards.push({
          card,
          geom: new Phaser.Geom.Rectangle(GAME_W / 2 + cx - CW / 2, GAME_H / 2 + cy - CH / 2, CW, CH),
          draw: (afford, hover) => {
            bg.clear();
            bg.fillStyle(0x000000, 0.3);
            bg.fillRoundedRect(-CW / 2, -CH / 2 + 3, CW, CH, 12);
            bg.fillStyle(hover ? 0x3c2860 : gem ? 0x2f1a46 : 0x2a1b42, 1);
            bg.fillRoundedRect(-CW / 2, -CH / 2, CW, CH, 12);
            bg.fillStyle(0x000000, 0.28);
            bg.fillRoundedRect(-CW / 2 + 8, -CH / 2 + 8, 56, CH - 16, 10);
            const edge = gem ? 0xe07bff : 0xffe27a;
            bg.lineStyle(1.5, afford ? (hover ? edge : gem ? 0xe07bff : 0xffffff) : 0xffffff, afford ? (hover ? 0.9 : gem ? 0.45 : 0.22) : 0.1);
            bg.strokeRoundedRect(-CW / 2, -CH / 2, CW, CH, 12);
            bg.fillStyle(afford ? (gem ? 0xb045e0 : UI_PURPLE) : 0x4a4058, 1);
            bg.fillRoundedRect(CW / 2 - 50, 25 - 10, 42, 20, 10);
          }
        });
      });
      const closeY = PH / 2 - 30;
      const closeBtn = makePillButton(this, 0, closeY, 160, 38, this.isMobile ? "닫기" : "닫기  (ESC)", { variant: "secondary", size: 16 });
      o.add(closeBtn);
      this.shopCloseGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - 84, GAME_H / 2 + closeY - 22, 168, 44);
      this.shopPanel = o;
      o.list.forEach((ch) => ch.setScrollFactor?.(0));
      o.list.forEach((ch) => ch.list?.forEach((cc) => cc.setScrollFactor?.(0)));
    }

    switchShopTab(tab) {
      if (tab === this.shopTab) return;
      this.shopPanel?.destroy();
      this.buildShopPanel(tab);
      this.shopPanel.setVisible(true).setAlpha(1).setScale(1);
      this.shopHoverIdx = -1;
      this.refreshShopPanel();
      playSfx(this, "sfxPickup", 0.25);
    }

    refreshShopPanel(hoverIdx = this.shopHoverIdx ?? -1) {
      if (!this.shopPanel) return;
      const gold = getGold();
      const gems = getGems();
      this.shopGoldText.setText(gold.toLocaleString("en-US"));
      this.shopGemText.setText(gems.toLocaleString("en-US"));
      const myLv = getCharLevel(getStoredTotalXp()).lv;
      this.shopCards.forEach((c, i) => {
        const it = this.shopItems[i];
        const locked = (c.card.needLv || 0) > myLv;
        const afford = !locked && (it.cur === "gem" ? gems : gold) >= it.price;
        c.draw(afford, i === hoverIdx);
        c.card.priceText.setColor(afford ? (it.cur === "gem" ? "#f6b8ff" : "#ffe27a") : "#ff8fa3");
        c.card.buyText.setText(locked ? `Lv.${c.card.needLv}` : "구매");
        c.card.buyText.setAlpha(afford || locked ? 1 : 0.5);
        c.card.buyText.setColor(locked ? "#ffb3c1" : "#ffffff");
        c.card.setAlpha(locked ? 0.62 : 1);
      });
    }

    openShop() {
      if (this.isShopOpen || this.isPaused || this.isGameOver) return;
      if (!this.shopPanel) this.buildShopPanel(0);
      if (this.bagOpen) this.toggleBag(false);
      this.isShopOpen = true;
      this.player?.body?.setVelocity(0, 0);
      this.shopHoverIdx = -1;
      this.refreshShopPanel();
      this.shopPanel.setVisible(true).setAlpha(0);
      this.shopPanel.setScale(0.92);
      this.tweens.add({ targets: this.shopPanel, alpha: 1, scale: 1, duration: 200, ease: "Back.easeOut" });
      playSfx(this, "sfxCoin", 0.3);
      if (this.shopPrompt) this.shopPrompt.setVisible(false);
      if (!this._onShopMove) {
        this._onShopMove = (p) => {
          if (!this.isShopOpen) return;
          const x = p.x / UI_ZOOM;
          const y = p.y / UI_ZOOM;
          const idx = this.shopCards.findIndex((c) => Phaser.Geom.Rectangle.Contains(c.geom, x, y));
          if (idx !== this.shopHoverIdx) {
            this.shopHoverIdx = idx;
            this.refreshShopPanel(idx);
          }
        };
        this.input.on("pointermove", this._onShopMove);
      }
    }

    closeShop() {
      if (!this.isShopOpen) return;
      this.isShopOpen = false;
      this.tweens.add({
        targets: this.shopPanel,
        alpha: 0,
        scale: 0.94,
        duration: 140,
        onComplete: () => this.shopPanel.setVisible(false)
      });
    }

    /** 상점 클릭 처리 — 처리했으면 true */
    handleShopPointer(x, y) {
      if (!this.isShopOpen) return false;
      if (Phaser.Geom.Rectangle.Contains(this.shopCloseGeom, x, y)) {
        this.closeShop();
        return true;
      }
      const ti = (this.shopTabGeoms || []).findIndex((g) => Phaser.Geom.Rectangle.Contains(g, x, y));
      if (ti >= 0) {
        this.switchShopTab(ti);
        return true;
      }
      const idx = this.shopCards.findIndex((c) => Phaser.Geom.Rectangle.Contains(c.geom, x, y));
      if (idx >= 0) this.buyShopItem(idx);
      return true;
    }

    buyShopItem(i) {
      const it = this.shopItems?.[i];
      const cardRef = this.shopCards[i]?.card;
      if (!it) return;
      const isGem = it.cur === "gem";
      const gold = isGem ? getGems() : getGold();
      const shake = () => {
        if (!cardRef) return;
        const bx = cardRef.getData("homeX") ?? cardRef.x;
        cardRef.setData("homeX", bx);
        this.tweens.killTweensOf(cardRef);
        cardRef.x = bx;
        this.tweens.add({ targets: cardRef, x: { from: bx - 6, to: bx }, duration: 260, ease: "Elastic.easeOut" });
      };
      const wNeed = it.kind === "weapon" ? WEAPONS.find((w) => w.id === it.id)?.lv || 0 : 0;
      const myLv = getCharLevel(getStoredTotalXp()).lv;
      if (wNeed > myLv) {
        playSfx(this, "sfxDeny", 0.4);
        shake();
        this.flashInfo(`캐릭터 Lv.${wNeed}부터 살 수 있어요 · 지금 Lv.${myLv} (경험치를 더 모아요)`);
        return;
      }
      if (gold < it.price) {
        playSfx(this, "sfxDeny", 0.4);
        shake();
        this.flashInfo(isGem ? `보석이 부족해요 · ${it.price - gold}개 더 필요해요 (크리스탈·보스에서 얻어요)` : `골드가 부족해요 · ${it.price - gold} G 더 필요해요`);
        return;
      }
      let ok = false;
      let toBag = false;
      if (it.kind === "weapon") {
        const tpl = WEAPONS.find((w) => w.id === it.id);
        if (!tpl) return;
        this._mqBoughtWeapon = true;
        const si = this.inventory.findIndex((x) => !x);
        if (si >= 0) {
          this.inventory[si] = createWeaponInstance(tpl);
          ok = true;
        } else {
          const bi = this.bag.findIndex((x) => !x);
          if (bi >= 0) {
            this.bag[bi] = createWeaponInstance(tpl);
            ok = toBag = true;
          }
        }
      } else {
        const cnt = it.count || 1;
        const tex = itemTextureKeyForId(it.id);
        // 단축 슬롯+가방에 다 들어갈 때만 구매
        const room = (inv) =>
          inv.reduce((n, e) => n + (!e ? 99 : e.slotKind === "item" && e.itemId === it.id ? 99 - (e.count || 1) : 0), 0);
        if (room(this.inventory) + room(this.bag) >= cnt) {
          const r = addItemAcross(this.inventory, this.bag, it.id, tex, cnt);
          toBag = r.toBag;
          ok = true;
        }
      }
      if (!ok) {
        playSfx(this, "sfxDeny", 0.4);
        shake();
        this.flashInfo("빈 칸이 없어요! 슬롯이나 가방을 정리해 주세요.");
        return;
      }
      if (isGem) setGems(gold - it.price);
      else setGold(gold - it.price);
      playSfx(this, "sfxBuy", 0.45);
      if (this.tGem) this.tGem.setText(getGems().toLocaleString("en-US"));
      const eq = this.inventory[this.equippedSlot];
      this.equippedWeapon = eq && eq.slotKind === "weapon" ? eq : null;
      this.reconcileEquippedSlotAfterChange();
      this.updateWeaponInHand();
      if (this.bagOpen || toBag) this.refreshBagHud();
      if (this.tTotalXp) this.tTotalXp.setText(getGold().toLocaleString("en-US"));
      this.refreshShopPanel();
      // 골드는 바로 저장되므로 산 물건도 바로 저장 (껐다 켜도 남도록)
      this.saveRunToStorage();
      this.flashInfo(`${displayName(it.id)}${it.count > 1 ? ` ×${it.count}` : ""} 구매!${toBag ? " → 가방" : ""}`);
      if (cardRef) {
        const s0 = cardRef.scale;
        this.tweens.add({ targets: cardRef, scale: { from: s0 * 1.06, to: s0 }, duration: 220, ease: "Back.easeOut" });
        const fly = uiText(this, cardRef.x, cardRef.y - 10, isGem ? `-${it.price} 보석` : `-${it.price} G`, 16, { color: isGem ? "#f6b8ff" : "#ffe27a", stroke: "#3a2300", strokeThickness: 4 }).setOrigin(0.5);
        this.shopPanel.add(fly);
        fly.setScrollFactor(0);
        this.tweens.add({ targets: fly, y: fly.y - 34, alpha: 0, duration: 650, onComplete: () => fly.destroy() });
      }
      this.saveRunToStorage();
    }

    /** 가운데 호수의 레벨3 주황 몬스터(물에서 솟아오름) */
    spawnLakeMonster(withFx) {
      // 두 마리가 겹치지 않게 호수 왼쪽/오른쪽에 번갈아 자리 잡음
      this.lakeSide = (this.lakeSide || 0) + 1;
      const a = (this.lakeSide % 2 ? Math.PI : 0) + Phaser.Math.FloatBetween(-0.7, 0.7);
      const rr = Phaser.Math.FloatBetween(0.35, 0.7);
      const x = TAR_LAKE.x + Math.cos(a) * TAR_LAKE.w * 0.36 * rr;
      const y = TAR_LAKE.y + Math.sin(a) * TAR_LAKE.h * 0.32 * rr;
      const easy = this.maskLevel <= 1;
      const sprite = this.spawnMonsterEntity(
        { key: "fish3", level: 3, hp: easy ? 80 : 110, atk: easy ? 9 : 14, speed: easy ? 46 : 55, x, y, noAlert: true },
        false
      );
      if (!sprite) return null;
      sprite.setData("lake", true);
      sprite.setData("home", { x, y });
      if (withFx) {
        const sy = sprite.scaleY;
        const sx = sprite.scaleX;
        sprite.setData("emergeUntil", this.time.now + 900);
        this.tweens.add({ targets: sprite, scaleY: { from: sy * 0.15, to: sy }, scaleX: { from: sx * 1.3, to: sx }, alpha: { from: 0.2, to: 1 }, duration: 900, ease: "Back.easeOut" });
        for (let i = 0; i < 10; i++) {
          const b = this.add.circle(x, y + 60, Phaser.Math.Between(5, 11), 0x2c2638, 1).setStrokeStyle(2, 0x8a80a0, 0.8).setDepth(940);
          this.tweens.add({
            targets: b,
            x: x + Phaser.Math.Between(-70, 70),
            y: { from: y + 60, to: y + 60 - Phaser.Math.Between(20, 70) },
            alpha: 0,
            duration: Phaser.Math.Between(500, 800),
            ease: "Quad.easeOut",
            onComplete: () => b.destroy()
          });
        }
        if (Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y) < 700) {
          playSfx(this, "sfxBubble", 0.4);
          this.cameras.main.shake(200, 0.002);
        }
      }
      return sprite;
    }

    /** 끈적이는 검은 물: 발밑 물결·튀는 방울·발자국 */
    updateTar(dt, moving) {
      const feetY = this.player.y + 48;
      const inTar = this.isInTar(this.player.x, feetY);
      const k = Math.min(1, dt / 1000);
      if (inTar && this.perk !== "tarImmune") this.tarStick = Math.min(1, this.tarStick + k * 4);
      else this.tarStick = Math.max(0, this.tarStick - k * 1.6);
      this.inTarNow = inTar;
      const sink = inTar ? 1 : 0;
      this.tarSink = Phaser.Math.Linear(this.tarSink || 0, sink, Math.min(1, dt * 0.01));
      const vis = this.tarSink > 0.05;
      this.tarRing.setVisible(vis);
      this.tarRingHi.setVisible(vis);
      if (vis) {
        // 출렁이는 느낌: 살짝 늘었다 줄었다
        const w = Math.sin(this.time.now * 0.008);
        const bx = 80 / 192;
        const by = 24 / 84;
        // 큰 호수(더 어두움)·작은 웅덩이 색에 맞춤
        const lake = inTarLake(this.player.x, feetY);
        if (lake !== this._gooLake) {
          this._gooLake = lake;
          this.tarRing.setTint(lake ? 0x8a80a0 : 0xffffff);
        }
        this.tarRing.setScale(bx * (1 + w * 0.05), by * (1 - w * 0.07)).setAlpha(this.tarSink);
        this.tarRingHi.setAlpha(0.18 * this.tarSink).setScale(1 + w * 0.06, 1);
        // 바닥에 퍼지는 잔물결
        this.tarRippleMs = (this.tarRippleMs || 0) + dt;
        if (inTar && this.tarRippleMs > (moving ? 420 : 900)) {
          this.tarRippleMs = 0;
          const rp = this.add
            .ellipse(this.player.x, this.player.y + 54, 60, 16, 0x000000, 0)
            .setStrokeStyle(2, 0x9a90b2, 0.55)
            .setDepth(-0.85);
          this.tweens.add({ targets: rp, scaleX: 2, scaleY: 2, alpha: 0, duration: 900, ease: "Quad.easeOut", onComplete: () => rp.destroy() });
        }
      }
      if (inTar && !this.tarWarned) {
        this.tarWarned = true;
        this.flashInfo("끈적한 검은 물! 발이 달라붙어 느려져요");
      }
      // 끈적한 실·방울
      if (moving && this.tarStick > 0.3) {
        this.tarDripMs = (this.tarDripMs || 0) + dt;
        if (this.tarDripMs > (inTar ? 160 : 260)) {
          this.tarDripMs = 0;
          const x = this.player.x + Phaser.Math.Between(-16, 16);
          const y = feetY + Phaser.Math.Between(-4, 4);
          if (inTar) {
            const blob = this.add.ellipse(x, y - 4, 8, 10, 0x2c2638, 1).setDepth((this.player.depth || 0) + 0.2);
            this.tweens.add({
              targets: blob,
              y: y - Phaser.Math.Between(12, 24),
              scaleY: 1.9,
              scaleX: 0.6,
              duration: 220,
              yoyo: true,
              ease: "Quad.easeOut",
              onComplete: () => blob.destroy()
            });
          } else {
            // 물 밖으로 나온 직후: 검은 발자국
            const fp = this.add.ellipse(x, feetY + 2, 13, 6, 0x2c2638, 0.75 * this.tarStick).setDepth(-0.95);
            this.tweens.add({ targets: fp, alpha: 0, delay: 1200, duration: 1500, onComplete: () => fp.destroy() });
          }
        }
      }
    }

    /** 맵 곳곳의 쪽지(가까이 가서 E/사용/클릭으로 읽기) */
    buildStoryNotes() {
      const read = getNotesRead();
      this.noteSprites = STORY_NOTES.map((n) => {
        const img = this.add.image(n.x, n.y, "storyNote").setOrigin(0.5, 0.85).setInteractive({ useHandCursor: true });
        fitToHeight(img, 38);
        this.ySort(img);
        img.setData("note", n);
        const unread = !read.includes(n.id);
        const mark = this.add.text(n.x, n.y - 46, "!", { fontFamily: UI_FONT, fontSize: "22px", color: "#ffe27a", fontStyle: "bold", stroke: "#24132f", strokeThickness: 5 }).setOrigin(0.5).setDepth(940);
        mark.setVisible(unread);
        this.tweens.add({ targets: mark, y: mark.y - 6, duration: 600, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        img.setData("mark", mark);
        img.on("pointerdown", (p) => {
          if (p.rightButtonDown && p.rightButtonDown()) return;
          if (Phaser.Math.Distance.Between(this.player.x, this.player.y + 40, img.x, img.y) < 160) this.openNote(n);
          else this.flashInfo("쪽지가 있어요. 가까이 가서 읽어 보세요.");
        });
        return img;
      });
    }

    updateNotes() {
      if (!this.noteSprites) return;
      let near = null;
      for (const img of this.noteSprites) {
        if (Phaser.Math.Distance.Between(this.player.x, this.player.y + 40, img.x, img.y) < 75) {
          near = img.getData("note");
          break;
        }
      }
      if (near && near !== this.nearNote && !getNotesRead().includes(near.id)) this.flashInfo(this.isMobile ? "쪽지 발견! '사용' 버튼으로 읽기" : "쪽지 발견! E 키로 읽기");
      this.nearNote = near;
    }

    openNote(n) {
      if (this.isNoteOpen) return;
      this.isNoteOpen = true;
      this.player.body.setVelocity(0, 0);
      playSfx(this, "sfxPaper", 0.6);
      const read = getNotesRead();
      const first = !read.includes(n.id);
      if (first) {
        read.push(n.id);
        try {
          localStorage.setItem(NOTES_READ_KEY, JSON.stringify(read));
        } catch {
          /* ignore */
        }
        this.noteSprites.find((s) => s.getData("note") === n)?.getData("mark")?.setVisible(false);
      }
      const o = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(2100);
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.6);
      const g = this.add.graphics();
      const W = 470;
      const H = 300;
      g.fillStyle(0x000000, 0.35);
      g.fillRoundedRect(-W / 2 + 6, -H / 2 + 10, W, H, 10);
      g.fillStyle(0xf6ecd6, 1);
      g.fillRoundedRect(-W / 2, -H / 2, W, H, 10);
      g.lineStyle(4, 0x24132f, 1);
      g.strokeRoundedRect(-W / 2, -H / 2, W, H, 10);
      g.lineStyle(1.5, 0xd9c7a4, 1);
      for (let y = -H / 2 + 86; y < H / 2 - 40; y += 34) g.lineBetween(-W / 2 + 24, y, W / 2 - 24, y);
      g.fillStyle(0xff5a7a, 1);
      g.fillCircle(0, -H / 2 + 8, 11);
      g.lineStyle(3, 0x24132f, 1);
      g.strokeCircle(0, -H / 2 + 8, 11);
      const idx = STORY_NOTES.indexOf(n) + 1;
      const title = uiText(this, 0, -H / 2 + 42, `낡은 쪽지 ${idx}/${STORY_NOTES.length} · ${n.from}`, 16, { color: "#5a2f6e" }).setOrigin(0.5);
      const body = uiText(this, 0, 4, n.text, 18, { light: true, color: "#2a1838", align: "center", lineSpacing: 14 }).setOrigin(0.5);
      const hint = uiText(this, 0, H / 2 - 22, first ? "새 쪽지! 경험치 +6 · 아무 곳이나 눌러 닫기" : "아무 곳이나 눌러 닫기", 12, { light: true, color: "#8a6a9a" }).setOrigin(0.5);
      o.add([dim, g, title, body, hint]);
      o.list.forEach((c) => c.setScrollFactor(0));
      o.setScale(0.85).setAlpha(0);
      this.tweens.add({ targets: o, scale: 1, alpha: 1, duration: 220, ease: "Back.easeOut" });
      this.noteOverlay = o;
      this._noteOpenedAt = this.time.now;
      if (first) this.grantXp(6);
      this.updateGoalHud();
      this._goalMsg = null;
      this.updateGoalHud();
      if (getNotesRead().length === STORY_NOTES.length && first) this.time.delayedCall(600, () => this.showZoneBanner("쪽지를 모두 모았어요", "20번째 날… 무언가가 온다."));
    }

    closeNote() {
      if (!this.isNoteOpen) return;
      if (this.time.now - (this._noteOpenedAt || 0) < 250) return;
      this.isNoteOpen = false;
      const o = this.noteOverlay;
      this.noteOverlay = null;
      if (o) this.tweens.add({ targets: o, alpha: 0, duration: 150, onComplete: () => o.destroy() });
    }

    /** 아래쪽 '유령 묘지' 지역: 울타리·정문·납골당·묘비·촛불·안개·보물상자·유령 */
    buildGraveyard() {
      const top = FENCE_Y;
      // 바닥: 들판보다 어둡고 푸르스름한 땅
      this.add.rectangle(WORLD_W / 2, FIELD_H + GRAVE_H / 2, WORLD_W, GRAVE_H, 0x4b3c66).setDepth(-2);
      this.add.rectangle(WORLD_W / 2, FIELD_H + 6, WORLD_W, 12, 0x5a4878).setDepth(-1.9);
      const PSD_TO_WORLD = (RENDER_W / 2560) / WORLD_ZOOM;
      const rnd = (a, b) => a + Math.random() * (b - a);
      const okSpot = (x, y, pad = 0) =>
        Phaser.Math.Distance.Between(x, y, GRAVE_CRYPT.x, GRAVE_CRYPT.y) > 240 + pad &&
        GRAVE_GATES.every((gx) => Phaser.Math.Distance.Between(x, y, gx, top + 90) > 150 + pad) &&
        y > top + 70;
      // 잔디(어둡게)
      const grassKeys = ["gGrass1", "gGrass2", "gGrass3", "gGrass4", "gGrass5", "gGrass6", "gGrass7", "gGrass8"];
      for (let i = 0; i < 150; i++) {
        const x = rnd(40, WORLD_W - 40);
        const y = rnd(top + 40, WORLD_H - 30);
        this.add
          .image(x, y, Phaser.Utils.Array.GetRandom(grassKeys))
          .setScale(PSD_TO_WORLD * rnd(0.8, 1.1))
          .setTint(0x8f9bb0)
          .setDepth(-1)
          .setFlipX(Math.random() < 0.5);
      }
      // 검은 물 웅덩이 몇 개(끈적함 적용)
      for (let i = 0; i < 10; i++) {
        const x = rnd(200, WORLD_W - 200);
        const y = rnd(top + 160, WORLD_H - 120);
        if (!okSpot(x, y, 60)) continue;
        const sc = PSD_TO_WORLD * rnd(1.1, 1.5);
        const img = this.add.image(x, y, "gPuddle1").setScale(sc).setDepth(-1);
        this.tarPools.push({ x, y: y + img.displayHeight * 0.04, rx: img.displayWidth * 0.33, ry: img.displayHeight * 0.26 });
      }
      // 울타리 + 정문 2곳
      this.graveDepthParts = [];
      const fenceH = 118;
      const fTex = this.textures.get("graveFence").getSourceImage();
      const fW = (fTex.width / fTex.height) * fenceH * (400 / 440);
      const gateW = 280;
      for (let x = 0; x < WORLD_W; x += fW) {
        const cx = x + fW / 2;
        if (GRAVE_GATES.some((gx) => Math.abs(cx - gx) < gateW / 2 + fW / 2 - 10)) continue;
        const f = this.add.image(cx, top, "graveFence").setOrigin(0.5, 0.95);
        fitToHeight(f, fenceH);
        this.graveDepthParts.push(f);
      }
      this.graveUnlocked = getStoredTotalXp() >= GRAVE_UNLOCK_XP;
      this.graveGateImgs = [];
      GRAVE_GATES.forEach((gx) => {
        const g = this.add.image(gx, top + 4, this.graveUnlocked ? "graveGate" : "graveGateLocked").setOrigin(0.5, 0.94);
        fitToHeight(g, 270);
        this.graveDepthParts.push(g);
        this.graveGateImgs.push(g);
      });
      // 잠긴 정문: 통로까지 막음
      this.graveGateBlocks = this.physics.add.staticGroup();
      if (!this.graveUnlocked) {
        GRAVE_GATES.forEach((gx) => {
          const z = this.add.zone(gx, top - 8, 130, 26);
          this.graveGateBlocks.add(z);
        });
      }
      // 울타리 충돌(정문 통로만 열려 있음)
      this.graveBlocks = [];
      const addBlock = (x0, x1, y, h) => {
        if (x1 - x0 < 4) return;
        const z = this.add.zone((x0 + x1) / 2, y, x1 - x0, h);
        this.physics.add.existing(z, true);
        this.graveBlocks.push(z);
      };
      const gap = 62; // 통로 반폭
      const gs = [...GRAVE_GATES].sort((a, b) => a - b);
      let cur = 0;
      gs.forEach((gx) => {
        addBlock(cur, gx - gap, top - 8, 26);
        cur = gx + gap;
      });
      addBlock(cur, WORLD_W, top - 8, 26);
      // 납골당(가운데 랜드마크)
      const crypt = this.add.image(GRAVE_CRYPT.x, GRAVE_CRYPT.y, "graveCrypt").setOrigin(0.5, 0.95);
      fitToHeight(crypt, 300);
      this.graveCrypt = crypt;
      addBlock(GRAVE_CRYPT.x - 125, GRAVE_CRYPT.x + 125, GRAVE_CRYPT.y - 45, 70);
      // 묘비·뼈·죽은 나무
      for (let i = 0; i < 110; i++) {
        const x = rnd(80, WORLD_W - 80);
        const y = rnd(top + 90, WORLD_H - 60);
        if (!okSpot(x, y)) continue;
        const r = Math.random();
        const key = r < 0.42 ? "decoGrave1" : r < 0.78 ? "decoGrave2" : r < 0.9 ? "objBones" + Phaser.Math.Between(1, 5) : "objTree3";
        const o = this.add.image(x, y, key).setOrigin(0.5, 0.9);
        fitToHeight(o, key.startsWith("decoGrave") ? rnd(70, 92) : key === "objTree3" ? rnd(150, 180) : rnd(30, 40));
        if (key === "objTree3") o.setTint(0x6f6688);
        if (key.startsWith("decoGrave")) o.setTint(0xa49cb8); // 장식 묘비는 배경으로
        if (Math.random() < 0.5) o.setFlipX(true);
        if (key.startsWith("objBones")) {
          fitToHeight(o, rnd(38, 48));
          o.setInteractive();
          o.setData("objectSprite", o);
          o.setData("breakable", true);
          o.setData("objType", "bone");
          o.setData("grave", true);
          o.setData("hp", 22);
          o.setData("maxHp", 22);
          this.worldObjects.add(o);
        }
      }
      // 촛불(은은한 불빛)
      for (let i = 0; i < 26; i++) {
        const x = rnd(120, WORLD_W - 120);
        const y = rnd(top + 120, WORLD_H - 80);
        if (!okSpot(x, y)) continue;
        const c = this.add.image(x, y, "graveCandles").setOrigin(0.5, 0.92);
        fitToHeight(c, 40);
        const glow = this.add.image(x, y - 22, "fxWarmGlow").setDisplaySize(110, 110).setBlendMode(Phaser.BlendModes.ADD).setDepth(870).setAlpha(0.5);
        this.tweens.add({ targets: glow, alpha: { from: 0.35, to: 0.7 }, duration: Phaser.Math.Between(500, 900), yoyo: true, repeat: -1 });
      }
      // 안개
      if (!this.textures.exists("fxFog")) {
        const cv = this.textures.createCanvas("fxFog", 256, 128);
        const ctx = cv.getContext();
        const gr = ctx.createRadialGradient(128, 64, 4, 128, 64, 120);
        gr.addColorStop(0, "rgba(220,230,255,0.55)");
        gr.addColorStop(1, "rgba(220,230,255,0)");
        ctx.fillStyle = gr;
        ctx.save();
        ctx.scale(1, 0.5);
        ctx.fillRect(0, 0, 256, 256);
        ctx.restore();
        cv.refresh();
      }
      for (let i = 0; i < 34; i++) {
        const x = rnd(0, WORLD_W);
        const y = rnd(top + 60, WORLD_H);
        const f = this.add.image(x, y, "fxFog").setDisplaySize(rnd(380, 620), rnd(140, 220)).setAlpha(rnd(0.18, 0.32)).setDepth(800);
        this.tweens.add({ targets: f, x: x + rnd(-160, 160), duration: rnd(9000, 16000), yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      }
      // 묘지 안에서만 깔리는 어스름(화면 고정)
      this.graveShade = this.add
        .rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x10223a, 0)
        .setScrollFactor(0)
        .setDepth(878);
      this.graveChests = [];
      this.refillGraveChests(true);
    }

    /** 보물상자: 묘지 곳곳 5개, 아침마다 다시 채워짐 */
    refillGraveChests(initial) {
      if (!this.graveChests) return;
      this.graveChests = this.graveChests.filter((c) => c && c.active);
      const need = 5 - this.graveChests.length;
      for (let i = 0; i < need; i++) {
        let pos = null;
        for (let t = 0; t < 40; t++) {
          const x = 200 + Math.random() * (WORLD_W - 400);
          const y = FENCE_Y + 200 + Math.random() * (GRAVE_H - 320);
          if (Phaser.Math.Distance.Between(x, y, GRAVE_CRYPT.x, GRAVE_CRYPT.y) < 260) continue;
          if (this.player && Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y) < 260) continue;
          pos = { x, y };
          break;
        }
        if (!pos) continue;
        const c = this.add.image(pos.x, pos.y, "graveChest").setOrigin(0.5, 0.86).setInteractive();
        fitToHeight(c, 58);
        c.setData("objectSprite", c);
        c.setData("breakable", true);
        c.setData("objType", "chest");
        c.setData("grave", true);
        c.setData("hp", 40);
        c.setData("maxHp", 40);
        this.worldObjects.add(c);
        this.ySort(c);
        this.graveChests.push(c);
        // 반짝임
        const sp = this.add.star(pos.x + 18, pos.y - 34, 4, 3, 8, 0xfff2a8).setDepth(830).setAlpha(0);
        this.tweens.add({ targets: sp, alpha: { from: 0, to: 1 }, scale: { from: 0.6, to: 1.2 }, duration: 700, yoyo: true, repeat: -1, repeatDelay: Phaser.Math.Between(400, 1400) });
        c.setData("sparkle", sp);
      }
      if (!initial && need > 0 && this.player && inGraveyard(this.player.y)) this.flashInfo("묘지에 새 보물상자가 나타났어요!");
    }

    openGraveChest(chest) {
      const x = chest.x;
      const y = chest.y;
      chest.getData("sparkle")?.destroy();
      this.worldObjects.remove(chest);
      chest.destroy();
      const open = this.add.image(x, y, "graveChestOpen").setOrigin(0.5, 0.86);
      open.setDepth(chest.depth || 0);
      fitToHeight(open, 58 * (198 / 198) * 1.0);
      this.tweens.add({ targets: open, scaleX: { from: open.scaleX * 1.2, to: open.scaleX }, scaleY: { from: open.scaleY * 0.8, to: open.scaleY }, duration: 300, ease: "Back.easeOut" });
      this.tweens.add({ targets: open, alpha: 0, delay: 15000, duration: 1200, onComplete: () => open.destroy() });
      playSfx(this, "sfxBuy", 0.45);
      this.grantGold(25 + Math.floor(Math.random() * 21), x, y - 40);
      this.grantGems(2 + Math.floor(Math.random() * 3), x + 20, y - 56);
      this.grantXp(8, x, y);
      // 랜덤 보상(무기는 드물게)
      const r = Math.random();
      const drop =
        r < 0.3
          ? { kind: "consumable", id: "bandage", key: "dIconBandage" }
          : r < 0.45
            ? { kind: "consumable", id: "medkit", key: "dIconMedkit" }
            : r < 0.65
              ? { kind: "consumable", id: "food", key: "itemFood" }
              : r < 0.85
                ? { kind: "consumable", id: "water", key: "itemWater" }
                : r < 0.99
                  ? { kind: "consumable", id: "bandage", key: "dIconBandage" }
                  : { kind: "weapon", id: "knife_lv2", key: "wKnife2" };
      this.spawnDropSprite(x + 30, y + 10, drop, drop.kind === "weapon" ? 26 : 24);
      this.flashInfo("보물상자를 열었어요!");
    }

    /** 묘지 몬스터(유령 위주): 처음 배치 + 일정하게 다시 나타남 */
    spawnGraveMonster(fromAway) {
      let pos = null;
      for (let t = 0; t < 30; t++) {
        const x = 150 + Math.random() * (WORLD_W - 300);
        const y = FENCE_Y + 180 + Math.random() * (GRAVE_H - 260);
        if (Phaser.Math.Distance.Between(x, y, GRAVE_CRYPT.x, GRAVE_CRYPT.y) < 200) continue;
        if (fromAway && this.player && Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y) < 420) continue;
        pos = { x, y };
        break;
      }
      if (!pos) return null;
      const r = Math.random();
      const def =
        r < 0.7
          ? { key: "decoGhost", level: 2, hp: 46, atk: 8, speed: 58 }
          : r < 0.85
            ? { key: "bug2", level: 2, hp: 70, atk: 9, speed: 44 }
            : { key: "fish2", level: 2, hp: 64, atk: 9, speed: 48, weakTier: true };
      const sp = this.spawnMonsterEntity({ ...def, x: pos.x, y: pos.y, noAlert: true }, false);
      if (!sp) return null;
      sp.setData("grave", true);
      if (def.key === "decoGhost") {
        sp.setData("ghost", true);
        sp.setAlpha(0.85);
        this.tweens.add({ targets: sp, alpha: { from: 0.55, to: 0.92 }, duration: Phaser.Math.Between(700, 1100), yoyo: true, repeat: -1 });
      }
      return sp;
    }

    updateGraveyard(dt) {
      if (!this.player || !this.graveDepthParts) return;
      // 울타리·정문·납골당 앞뒤 겹침은 y정렬(ySort)로 자동 처리
      // 처음 배치 + 다시 나타남
      if (!this._graveSpawned) {
        this._graveSpawned = true;
        this.physics.add.collider(this.player, this.graveBlocks);
        this.physics.add.collider(this.player, this.graveGateBlocks);
        // 유령이 아닌 몬스터도 울타리를 넘지 못함
        const notGhost = (a, b) => !(a.getData?.("ghost") || b.getData?.("ghost"));
        this.physics.add.collider(this.monsters, this.graveBlocks, null, notGhost);
        this.physics.add.collider(this.monsters, this.graveGateBlocks, null, notGhost);
        for (let i = 0; i < 14; i++) this.spawnGraveMonster(false);
      }
      this.graveRespawnMs = (this.graveRespawnMs || 0) + dt;
      if (this.graveRespawnMs > 6000) {
        this.graveRespawnMs = 0;
        const dayIdx = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS);
        const target = Math.round(14 * (1 + Math.min(dayIdx, ESCAPE_DAY - 1) * 0.05) * (this.getCycleInfo().isNight ? 1.4 : 1));
        let alive = 0;
        this.monsters.getChildren().forEach((m) => m.active && m.getData("grave") && alive++);
        if (alive < target) this.spawnGraveMonster(true);
      }
      // 잠긴 정문 앞 안내
      if (!this.graveUnlocked && this.time.now > (this._gateHintAt || 0)) {
        const nearGate = GRAVE_GATES.some((gx) => Phaser.Math.Distance.Between(this.player.x, this.player.y, gx, FENCE_Y - 60) < 170);
        if (nearGate) {
          this._gateHintAt = this.time.now + 7000;
          const xp = getStoredTotalXp();
          this.flashInfo(`유령 묘지는 누적 경험치 ${GRAVE_UNLOCK_XP} XP부터 열려요 (지금 ${xp} XP · ${GRAVE_UNLOCK_XP - xp} 남음)`);
        }
      }
      // 지역 안내 + 어스름
      const inG = inGraveyard(this.player.y);
      if (this.graveShade) this.graveShade.setAlpha(Phaser.Math.Linear(this.graveShade.alpha, inG ? 0.2 : 0, Math.min(1, dt * 0.004)));
      if (this._inGrave !== undefined && inG !== this._inGrave) {
        this.showZoneBanner(inG ? "유령 묘지" : "어둠의 들판", inG ? "유령이 떠도는 곳 · 몬스터 골드 1.5배 · 보물상자" : "");
      }
      this._inGrave = inG;
    }

    unlockGraveyard() {
      if (this.graveUnlocked) return;
      this.graveUnlocked = true;
      this.graveGateBlocks?.clear(true, true);
      (this.graveGateImgs || []).forEach((g) => {
        const h = g.displayHeight;
        g.setTexture("graveGate");
        fitToHeight(g, h);
        this.tweens.add({ targets: g, scaleX: { from: g.scaleX * 1.08, to: g.scaleX }, duration: 400, ease: "Back.easeOut" });
      });
      playSfx(this, "sfxBuy", 0.6);
      this.cameras.main.flash(400, 200, 255, 220);
      this.showZoneBanner("유령 묘지가 열렸어요!", "아래쪽 정문으로 들어가 보세요 · 보물상자 · 골드 1.5배");
    }

    /** 보스 등장 경고: 사이렌 + 붉은 화면 깜빡임 + 큰 경고 문구 (phase: "day" 아침 예고 / "night" 실제 등장) */
    showBossWarning(final, phase) {
      if (this.isGameOver || this.escaped) return;
      const night = phase === "night";
      const name = final ? "발광나방 여왕" : "발광나방";
      playSfx(this, "sfxBossSiren", night ? 0.6 : 0.45);
      if (night) this.time.delayedCall(2000, () => !this.isGameOver && playSfx(this, "sfxBossSiren", 0.45));
      this.cameras.main.shake(night ? 420 : 200, night ? 0.006 : 0.003);
      const depth = 1720;
      const red = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0xff1e3c, 0).setScrollFactor(0).setDepth(depth);
      this.tweens.add({ targets: red, alpha: { from: 0, to: night ? 0.22 : 0.14 }, duration: 250, yoyo: true, repeat: night ? 5 : 3, onComplete: () => red.destroy() });
      const c = this.add.container(GAME_W / 2, GAME_H / 2 - 70).setScrollFactor(0).setDepth(depth + 1);
      const bw = 420;
      const bh = 92;
      const g = this.add.graphics();
      g.fillStyle(0x2a0410, 0.88);
      g.fillRoundedRect(-bw / 2, -bh / 2, bw, bh, 18);
      g.lineStyle(3, 0xff4a62, 1);
      g.strokeRoundedRect(-bw / 2, -bh / 2, bw, bh, 18);
      // 위아래 경고 줄무늬
      g.fillStyle(0xffd23f, 0.95);
      for (let x = -bw / 2 + 12; x < bw / 2 - 20; x += 26) {
        g.fillTriangle(x, -bh / 2 + 4, x + 12, -bh / 2 + 4, x + 6, -bh / 2 + 11);
        g.fillTriangle(x, bh / 2 - 4, x + 12, bh / 2 - 4, x + 6, bh / 2 - 11);
      }
      const t1 = uiText(this, 0, -12, "⚠ 보스 등장 ⚠", 32, { color: "#ffe1e6", stroke: "#5a0012", strokeThickness: 7 }).setOrigin(0.5);
      const t2 = uiText(this, 0, 24, night ? `${name}이 나타났어요! 빨간 원을 피하세요` : `오늘 밤 ${name}이 나타나요 · 무기와 체력을 준비하세요`, 13, { color: "#ffd0d8", stroke: "#2a0410", strokeThickness: 4 }).setOrigin(0.5);
      c.add([g, t1, t2]);
      c.list.forEach((ch) => ch.setScrollFactor(0));
      c.setScale(0.6).setAlpha(0);
      this.tweens.add({ targets: c, scale: 1, alpha: 1, duration: 320, ease: "Back.easeOut" });
      this.tweens.add({ targets: t1, scale: { from: 1, to: 1.08 }, duration: 260, yoyo: true, repeat: 5 });
      this.tweens.add({ targets: c, alpha: 0, y: c.y - 20, delay: night ? 3200 : 2800, duration: 500, onComplete: () => c.destroy() });
    }

    showZoneBanner(title, sub) {
      this.zoneBanner?.destroy();
      const c = this.add.container(GAME_W / 2, 150).setScrollFactor(0).setDepth(1700);
      const t = uiText(this, 0, 0, `— ${title} —`, 30, { stroke: "#140a22", strokeThickness: 7 }).setOrigin(0.5);
      c.add(t);
      if (sub) c.add(uiText(this, 0, 30, sub, 13, { light: true, color: "#d6ffe2", stroke: "#140a22", strokeThickness: 4 }).setOrigin(0.5));
      c.list.forEach((ch) => ch.setScrollFactor(0));
      c.setAlpha(0);
      this.zoneBanner = c;
      this.tweens.add({ targets: c, alpha: 1, y: 140, duration: 400 });
      this.tweens.add({ targets: c, alpha: 0, delay: 2600, duration: 600, onComplete: () => c.destroy() });
    }

    buildGroundDecals() {
      // PSD 1px = 화면 0.75px(1920 기준) = 월드 0.75 / WORLD_ZOOM
      const PSD_TO_WORLD = (RENDER_W / 2560) / WORLD_ZOOM;
      const placed = [];
      const farEnough = (x, y, r) => placed.every((p) => Phaser.Math.Distance.Between(x, y, p.x, p.y) > r + p.r);
      const put = (key, scaleMul, minGap) => {
        for (let tries = 0; tries < 12; tries++) {
          const x = Phaser.Math.Between(40, WORLD_W - 40);
          const y = Phaser.Math.Between(40, FIELD_H - 40);
          const tex = this.textures.get(key).getSourceImage();
          const w = tex.width * PSD_TO_WORLD * scaleMul;
          const h = tex.height * PSD_TO_WORLD * scaleMul;
          const r = w * 0.42;
          const isPuddle = key === "gPuddle1";
          if (isReservedSpot(x, y, isPuddle ? r + 40 : 10)) continue;
          if (isPuddle && Phaser.Math.Distance.Between(x, y, PLAYER_START_X, PLAYER_START_Y) < r + 120) continue;
          if (!farEnough(x, y, r * minGap)) continue;
          const img = this.add.image(x, y, key).setScale(PSD_TO_WORLD * scaleMul).setDepth(-1);
          if (Math.random() < 0.5) img.setFlipX(true);
          placed.push({ x, y, r });
          // 검은 물 웅덩이: 밟으면 끈적하게 느려지는 영역(원본 그림의 물 부분 타원)
          if (isPuddle) this.tarPools.push({ x, y: y + h * 0.04, rx: w * 0.33, ry: h * 0.26 });
          return img;
        }
        return null;
      };
      // 진흙 웅덩이 먼저(크게), 그다음 잔디 무더기
      this.tarPools = this.tarPools || [];
      for (let i = 0; i < 46; i++) put("gPuddle1", Phaser.Math.FloatBetween(1.1, 1.7), 1.2);
      const grassKeys = ["gGrass1", "gGrass2", "gGrass3", "gGrass4", "gGrass5", "gGrass6", "gGrass7", "gGrass8"];
      for (let i = 0; i < 300; i++) put(Phaser.Utils.Array.GetRandom(grassKeys), Phaser.Math.FloatBetween(0.85, 1.15), 0.6);
      // 큰 검은 물 가장자리에 수풀 둘레
      for (let i = 0; i < 34; i++) {
        const a = (i / 34) * Math.PI * 2 + Math.random() * 0.12;
        const k = 1.04 + Math.random() * 0.1;
        const gx = TAR_LAKE.x + Math.cos(a) * TAR_LAKE.w * 0.47 * k;
        const gy = TAR_LAKE.y + Math.sin(a) * TAR_LAKE.h * 0.44 * k;
        this.add
          .image(gx, gy, Phaser.Utils.Array.GetRandom(grassKeys))
          .setScale(PSD_TO_WORLD * Phaser.Math.FloatBetween(0.9, 1.25))
          .setDepth(-1)
          .setFlipX(Math.random() < 0.5);
      }
    }

    /** 가운데 큰 검은 물: 바닥 그림 + 보글보글 거품 */
    buildTarLake() {
      this.tarPools = [];
      this.add.image(TAR_LAKE.x, TAR_LAKE.y, "gTarLake").setDisplaySize(TAR_LAKE.w, TAR_LAKE.h).setDepth(-1.5);
      this.time.addEvent({
        delay: 420,
        loop: true,
        callback: () => {
          if (!this.player || this.isPaused) return;
          // 화면 근처일 때만 거품 연출
          if (Math.abs(this.player.x - TAR_LAKE.x) > 1300) return;
          const a = Math.random() * Math.PI * 2;
          const rr = Math.sqrt(Math.random()) * 0.85;
          const bx = TAR_LAKE.x + Math.cos(a) * TAR_LAKE.w * 0.38 * rr;
          const by = TAR_LAKE.y + Math.sin(a) * TAR_LAKE.h * 0.34 * rr;
          const size = Phaser.Math.Between(6, 14);
          const b = this.add.circle(bx, by, size, 0x3a3348, 1).setStrokeStyle(2, 0x9a90b2, 0.8).setDepth(-0.9).setScale(0.2);
          const hi = this.add.circle(bx - size * 0.35, by - size * 0.35, size * 0.25, 0xcfc6e6, 0.8).setDepth(-0.89).setScale(0.2);
          this.tweens.add({
            targets: [b, hi],
            scale: 1,
            duration: Phaser.Math.Between(500, 900),
            ease: "Sine.easeOut",
            onComplete: () => {
              hi.destroy();
              const ring = this.add.ellipse(bx, by, size * 2, size, 0x000000, 0).setStrokeStyle(2, 0x9a90b2, 0.7).setDepth(-0.9);
              this.tweens.add({ targets: ring, scaleX: 2.2, scaleY: 2.2, alpha: 0, duration: 380, onComplete: () => ring.destroy() });
              b.destroy();
              if (Math.random() < 0.25 && Phaser.Math.Distance.Between(bx, by, this.player.x, this.player.y) < 420) playSfx(this, "sfxBubble", 0.12);
            }
          });
        }
      });
    }

    /** 발밑이 검은 물(웅덩이 또는 큰 호수) 안인지 */
    isInTar(x, y) {
      if (inTarLake(x, y)) return true;
      const pools = this.tarPools || [];
      for (let i = 0; i < pools.length; i++) {
        const p = pools[i];
        const dx = (x - p.x) / p.rx;
        const dy = (y - p.y) / p.ry;
        if (dx * dx + dy * dy <= 1) return true;
      }
      return false;
    }

    /** 월드 카메라 / UI 카메라 분리: 화면 고정(scrollFactor 0) 오브젝트는 UI 카메라만 그린다 */
    assignCameraLayers() {
      const main = this.cameras.main;
      const ui = this.uiCam;
      if (!ui) return;
      const list = this.children.list;
      // 화면 밖 월드 그림(풀·나무·돌·묘비 등 1,000개 이상)은 그리지 않음: 렌더 부담을 크게 줄임
      const wv = main.worldView;
      const M = 160;
      const L = wv.x - M;
      const R = wv.right + M;
      const T = wv.y - M;
      const B = wv.bottom + M;
      const both = main.id | ui.id;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (o.scrollFactorX === 0) {
          o.cameraFilter = main.id;
          continue;
        }
        const ty = o.type;
        if ((ty === "Image" || ty === "Sprite") && wv.width > 0) {
          const w = o.displayWidth || 0;
          const h = o.displayHeight || 0;
          const x0 = o.x - w * (o.originX ?? 0.5);
          const y0 = o.y - h * (o.originY ?? 0.5);
          if (x0 > R || x0 + w < L || y0 > B || y0 + h < T) {
            o.cameraFilter = both;
            continue;
          }
        }
        o.cameraFilter = ui.id;
      }
    }

    /** 화면 좌표가 HUD(슬롯·가방·일시정지·게이지) 위인지 — 월드 클릭 처리 차단용 */
    isPointerOnHud(x, y) {
      if (y >= psd(1226) - 6) return true; // 하단 슬롯 줄
      if (x <= psd(270) && y <= psd(140)) return true; // 일시정지 · 플레이 가이드
      if (y <= psd(190) && x >= psd(1040) && x <= psd(1580)) return true; // 게이지
      if (x >= psd(2290) && y <= psd(430)) return true; // 낮밤·날짜
      if (this.bagOpen && x >= psd(1972) && y <= psd(780)) return true; // 가방 창
      if (this.isShopOpen) return true; // 상점 창
      if (this.mm && x >= this.mm.x0 - 6 && x <= this.mm.x0 + this.mm.MW + 6 && y >= this.mm.y0 - 6 && y <= this.mm.y0 + this.mm.MH + 6) return true; // 미니맵
      if (this.subHudGeom && Phaser.Geom.Rectangle.Contains(this.subHudGeom, x, y)) return true;
      if (this.zoomBtnGeom && Phaser.Geom.Rectangle.Contains(this.zoomBtnGeom, x, y)) return true; // 시야 버튼
      if (this.tutorialActive && this.tutSkipGeom && Phaser.Geom.Rectangle.Contains(this.tutSkipGeom, x, y)) return true;
      if (this.shopPrompt?.visible && this.shopPromptGeom && Phaser.Geom.Rectangle.Contains(this.shopPromptGeom, x, y)) return true;
      return false;
    }

    hotbarSlotAt(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
      if (Math.abs(y - SLOT_Y) > psd(90)) return -1;
      const sx = this.slotBarSx ?? GAME_W / 2 - ((SLOT_COUNT - 1) * SLOT_STEP) / 2;
      const i = Math.round((x - sx) / SLOT_STEP);
      if (i < 0 || i >= SLOT_COUNT) return -1;
      return Math.abs(x - (sx + i * SLOT_STEP)) <= psd(86) ? i : -1;
    }

    bagCellCenter(j) {
      const col = j % 3;
      const row = Math.floor(j / 3);
      return { x: psd(2087 + col * 164), y: psd([167.5, 328.5, 491.5, 652.5][row]) };
    }

    bagCellAt(x, y) {
      if (!this.bagOpen || !Number.isFinite(x) || !Number.isFinite(y)) return -1;
      for (let j = 0; j < BAG_COUNT; j++) {
        const c = this.bagCellCenter(j);
        if (Math.abs(x - c.x) <= psd(80) && Math.abs(y - c.y) <= psd(80)) return j;
      }
      return -1;
    }

    /** 같은 아이템 묶음이면 합치고, 아니면 자리 바꿈 */
    mergeOrSwap(arrA, ia, arrB, ib) {
      const a = arrA[ia];
      const b = arrB[ib];
      if (a && b && a.slotKind === "item" && b.slotKind === "item" && a.itemId === b.itemId) {
        const total = (a.count || 1) + (b.count || 1);
        b.count = Math.min(99, total);
        const left = total - b.count;
        if (left > 0) a.count = left;
        else arrA[ia] = null;
        return;
      }
      arrA[ia] = b || null;
      arrB[ib] = a || null;
    }

    swapHotbarSlots(i, k) {
      if (i === k || i < 0 || k < 0) return;
      const wasEquipped = this.equippedSlot === i;
      this.mergeOrSwap(this.inventory, i, this.inventory, k);
      if (wasEquipped) this.equippedSlot = this.inventory[i] ? i : k;
      this.reconcileEquippedSlotAfterChange();
      this.updateWeaponInHand();
    }

    swapHotbarBag(slotIdx, bagIdx) {
      if (slotIdx < 0 || bagIdx < 0 || !this.bag) return;
      this.mergeOrSwap(this.inventory, slotIdx, this.bag, bagIdx);
      this.reconcileEquippedSlotAfterChange();
      this.updateWeaponInHand();
      this.refreshBagHud();
    }

    createBagHud() {
      if (!this.bag) this.bag = Array.from({ length: BAG_COUNT }, () => null);
      const bx = psd(1900);
      const by = psd(1327.5);
      this.bagBtn = this.add.image(bx, by, "dHudBag").setDisplaySize(psd(198), psd(198));
      const bagSx = this.bagBtn.scaleX;
      // 가방 열림 표시: '타원 7' 흰색 분할 링
      this.bagRing = this.add.graphics().setVisible(false);
      const rr = psd(103);
      this.bagRing.lineStyle(psd(9), 0xffffff, 1);
      [-62, 28, 118, 208].forEach((deg) => {
        this.bagRing.beginPath();
        this.bagRing.arc(bx, by, rr, Phaser.Math.DegToRad(deg), Phaser.Math.DegToRad(deg + 54), false);
        this.bagRing.strokePath();
      });
      const hit = this.add
        .circle(bx, by, psd(104), 0x000000, 0.001)
        .setInteractive({ useHandCursor: true });
      hit.on("pointerover", () => this.bagBtn.setScale(bagSx * 1.05));
      hit.on("pointerout", () => this.bagBtn.setScale(bagSx));
      hit.on("pointerdown", () => this.toggleBag());
      this.ui.add([this.bagRing, this.bagBtn, hit]);

      // 가방 창 '그룹 9' (1971,34)-(2526,780) — 월드 위, 다른 HUD보다 앞
      this.bagPanel = this.add.container(0, 0).setScrollFactor(0).setDepth(1050).setVisible(false);
      const panel = this.add
        .image(psd(1972), psd(36), "dBagPanel")
        .setOrigin(0, 0)
        .setDisplaySize(psd(553), psd(743))
        .setInteractive();
      this.bagPanel.add(panel);
      this.bagCellIcons = [];
      this.bagCellTexts = [];
      this.bagCellHi = [];
      for (let j = 0; j < BAG_COUNT; j++) {
        const c = this.bagCellCenter(j);
        const hi = this.add
          .rectangle(c.x, c.y, psd(156), psd(156), 0xffffff, 0)
          .setStrokeStyle(2, 0xffffff, 0)
          .setInteractive({ useHandCursor: true });
        const icon = this.add.image(c.x, c.y, "dIconStick").setVisible(false);
        const cnt = uiText(this, c.x + psd(62), c.y + psd(62), "", 14, { stroke: "#1a0f24", strokeThickness: 3 })
          .setOrigin(1, 1)
          .setVisible(false);
        hi.on("pointerover", () => hi.setFillStyle(0xffffff, 0.07).setStrokeStyle(2, 0xffffff, 0.35));
        hi.on("pointerout", () => hi.setFillStyle(0xffffff, 0).setStrokeStyle(2, 0xffffff, 0));
        hi.on("pointerdown", () => {
          if (this.isPaused || this.isGameOver || this.isDiscardConfirmOpen) return;
          // 가방 칸 클릭 → 선택된 단축 슬롯과 교환
          const had = this.bag[j];
          this.swapHotbarBag(this.equippedSlot, j);
          if (had) this.flashInfo(`${displayName(had)} → ${this.equippedSlot + 1}번 슬롯`);
        });
        this.bagPanel.add([hi, icon, cnt]);
        this.bagCellIcons.push(icon);
        this.bagCellTexts.push(cnt);
        this.bagCellHi.push(hi);
      }
      const hint = uiText(this, psd(2248), psd(760), "칸 클릭: 선택 슬롯과 교환", 11, { light: true, color: "#cfc3e8" }).setOrigin(
        0.5,
        1
      );
      this.bagPanel.add(hint);
      this.refreshBagHud();
    }

    toggleBag(force) {
      if (this.isGameOver) return;
      this.bagOpen = typeof force === "boolean" ? force : !this.bagOpen;
      this.tXpLine?.setVisible(!this.bagOpen);
      this.tGem?.setVisible(!this.bagOpen);
      this.children.getByName("gemPill")?.setVisible(!this.bagOpen);
      this.bagPanel?.setVisible(this.bagOpen);
      this.bagRing?.setVisible(this.bagOpen);
      if (this.bagOpen) this.refreshBagHud();
    }

    /** 슬롯/가방 칸 안에 아이콘 맞추기 */
    fitSlotIcon(icon, ent, box) {
      let key = slotIconKeyForEntry(ent);
      if (!key || !this.textures.exists(key)) key = ent.key;
      icon.setTexture(key).clearTint();
      const w = icon.width || 1;
      const h = icon.height || 1;
      const s = Math.min(box / w, box / h);
      icon.setDisplaySize(w * s, h * s);
    }

    refreshBagHud() {
      if (!this.bagCellIcons || !this.bag) return;
      for (let j = 0; j < BAG_COUNT; j++) {
        const ent = this.bag[j];
        const icon = this.bagCellIcons[j];
        const cnt = this.bagCellTexts[j];
        if (!ent) {
          icon.setVisible(false);
          cnt.setVisible(false);
          continue;
        }
        icon.setVisible(true);
        this.fitSlotIcon(icon, ent, psd(124));
        if (ent.slotKind === "item" && (ent.count || 1) > 1) cnt.setText(String(ent.count)).setVisible(true);
        else if (ent.slotKind === "weapon") cnt.setText(`${Math.round((ent.durability / ent.maxDurability) * 100)}%`).setVisible(true);
        else cnt.setVisible(false);
      }
    }

    updateGauges() {
      if (!this.gauges) return;
      const vals = { hunger: this.hunger, thirst: this.thirst, hp: (this.hp / (this.maxHp || 100)) * 100 };
      if (this.gaugeNums) {
        const pairs = { hp: [this.hp, this.maxHp || 100], hunger: [this.hunger, 100], thirst: [this.thirst, 100] };
        this._gaugeNumLast = this._gaugeNumLast || {};
        Object.keys(this.gaugeNums).forEach((id) => {
          const t = this.gaugeNums[id];
          const pr = pairs[id];
          if (!t || !pr) return;
          const cur = Math.max(0, Math.ceil(pr[0] || 0));
          const mx = Math.round(pr[1]);
          const key = cur * 10000 + mx;
          if (this._gaugeNumLast[id] === key) return;
          this._gaugeNumLast[id] = key;
          t.setText(`${cur}/${mx}`);
          const r = cur / mx;
          t.setColor(r <= 0.3 ? "#ff8fa8" : r <= 0.6 ? "#ffe27a" : "#ffffff");
        });
      }
      Object.entries(this.gauges).forEach(([id, g]) => {
        const p = Phaser.Math.Clamp((vals[id] ?? 0) / 100, 0, 1);
        const q = Math.round(p * 200) / 200;
        if (q === g.last) return;
        g.last = q;
        const th = g.fill.height;
        const tw = g.fill.width;
        // 아래부터 차오르는 형태(PSD에서 위쪽이 어둡게 비는 모양)
        g.fill.setCrop(0, th * (1 - q), tw, th * q);
      });
    }

    getTimeText() {
      const s = Math.floor(this.elapsed % CYCLE_TOTAL_SECONDS);
      const hh = Math.floor(s / 3600);
      const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
      const ss = String(s % 60).padStart(2, "0");
      return `${hh} : ${mm} : ${ss}`;
    }

    updateDayDial() {
      if (!this.dialHand) return;
      const cycle = this.getCycleInfo();
      const dayFrac = DAY_PHASE_SECONDS / CYCLE_TOTAL_SECONDS;
      // 낮: 원판 위쪽(해) 반원을 왼→오, 밤: 아래쪽(달) 반원을 오→왼
      const ang = cycle.isNight
        ? ((cycle.ratio - dayFrac) / (1 - dayFrac)) * Math.PI
        : Math.PI + (cycle.ratio / dayFrac) * Math.PI;
      const r = this.dialR - 1;
      const tipR = r - psd(30);
      const cx = this.dialX;
      const cy = this.dialY;
      const ux = Math.cos(ang);
      const uy = Math.sin(ang);
      const px = -uy;
      const py = ux;
      const w = psd(16);
      const g = this.dialHand;
      g.clear();
      g.fillStyle(0xffffff, 1);
      g.lineStyle(1.5, 0x2a0d45, 0.9);
      g.beginPath();
      g.moveTo(cx + ux * tipR, cy + uy * tipR);
      g.lineTo(cx + ux * (r + 2) + px * w, cy + uy * (r + 2) + py * w);
      g.lineTo(cx + ux * (r + 2) - px * w, cy + uy * (r + 2) - py * w);
      g.closePath();
      g.fillPath();
      g.strokePath();
      if (this.tClock) this.tClock.setText(`DAY ${Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1}`);
      if (this.tTime) this.tTime.setText(this.getTimeText());
      if (this.lastNight !== null && this.lastNight !== cycle.isNight) {
        const dIdx = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS);
        this.flashInfo(
          cycle.isNight
            ? this.isMoonNight()
              ? "만월의 밤 — 오늘은 습격이 쉬어가요. 보따리장수 유령이 찾아왔어요!"
              : "밤이 되었어요 — 몬스터가 강해져요!"
            : dIdx > 0 && !this.escaped
              ? `DAY ${dIdx + 1} 아침 — 몬스터가 점점 늘어나고 있어요…`
              : "아침이 밝았어요."
        );
        if (!cycle.isNight) this.refillGraveChests();
        const dayNow = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
        // 낮/밤이 바뀔 때마다 바로 저장
        this.saveRunToStorage();
        if (!cycle.isNight && !this.escaped && dayNow >= 10) this.achUnlock("day10");
        // 새 날 아침: 도달한 DAY로 랭크가 오르면 축하 + 보상
        if (!cycle.isNight && !this.escaped && dayNow > 1) {
          const rNow = getDayRankInfo(dayNow);
          const rPrev = getDayRankInfo(dayNow - 1);
          if (rNow.code !== rPrev.code) {
            this.time.delayedCall(1800, () => {
              if (this.isGameOver) return;
              const prevBest = getDayRankInfo(this._bestDayAtStart || 1);
              const isNewBest = dayNow > (this._bestDayAtStart || 1) && rNow.tier > prevBest.tier;
              this.showZoneBanner(`랭크 업! ${rNow.code} · 「${rNow.title}」`, `DAY ${dayNow} 도달 · 보상 +${20 * rNow.tier} G · 보석 +${rNow.tier * 2}${isNewBest ? " · 다음 판부터 새 시작 보너스!" : ""}`);
              this.grantGold(20 * rNow.tier);
              this.grantGems(rNow.tier * 2);
              playSfx(this, "sfxTitle", 0.6);
            });
          }
          this.refreshXpLine();
        }
        if (cycle.isNight && !this.escaped && this.isMoonNight(dayNow)) {
          // 만월 밤: 습격·보스·밤 이벤트 없음 (보따리장수는 updateWeather에서 등장)
        } else if (cycle.isNight && !this.escaped) {
          if (dayNow === FINAL_BOSS_DAY) this.spawnRaidBoss(true);
          else if (BOSS_DAYS.includes(dayNow)) this.spawnRaidBoss(false);
          // 나이트 습격: DAY 1부터 매일 밤 발광벌레 무리 (보스 밤에는 발광나방과 함께)
          this.time.delayedCall(dayNow === 1 ? 12000 : 7000, () => this.startNightWave());
          // 랜덤 밤 이벤트: DAY 3부터, 보스 없는 밤에 35% 확률
          if (dayNow >= 3 && !BOSS_DAYS.includes(dayNow) && dayNow !== FINAL_BOSS_DAY && Math.random() < 0.35) this.startNightEvent();
        }
        if (!cycle.isNight) {
          this.endNightWave(true);
          this.endNightEvent();
        }
      }
      this.lastNight = cycle.isNight;
      this.updateGoalHud();
      if (!this.escaped && !this.isGameOver && Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1 >= ESCAPE_DAY) this.triggerEscape();
    }

    refreshMasterVolumeLabel() {
      if (!this.settingsMasterText) return;
      const s = getGameSettings();
      const pct = Math.round(s.masterVolume * 100);
      const bars = Math.round(s.masterVolume * 5);
      this.settingsMasterText.setText(`볼륨  ${"●".repeat(bars)}${"○".repeat(5 - bars)}  ${pct}%`);
    }

    cycleMasterVolumeSetting() {
      const s = getGameSettings();
      const levels = [0, 0.3, 0.6, 0.85, 1];
      const idx = levels.findIndex((x) => Math.abs(x - s.masterVolume) < 0.02);
      const next = levels[(idx + 1) % levels.length];
      saveGameSettings({ ...s, masterVolume: next });
      applyMasterVolumeToPlaying(this);
      this.refreshMasterVolumeLabel();
      this.flashInfo(`전체 볼륨 ${Math.round(next * 100)}%`);
    }

    ensureSlotGlyphTextures() {
      const make = (key, drawFn) => {
        if (this.textures.exists(key)) return;
        const g = this.add.graphics();
        drawFn(g);
        g.generateTexture(key, 24, 24);
        g.destroy();
      };
      make("slotGlyphCampfire", (g) => {
        g.fillStyle(0x3a2a18, 1).fillRect(3, 16, 18, 4);
        g.fillStyle(0xff9c46, 1).fillCircle(12, 12, 6);
        g.fillStyle(0xffd27a, 1).fillCircle(12, 11, 3);
      });
      make("slotGlyphPickaxe", (g) => {
        g.fillStyle(0x8ea2b7, 1).fillRect(4, 6, 14, 5);
        g.fillStyle(0x6b4c2f, 1).fillRect(10, 8, 4, 12);
      });
      make("slotGlyphAxe", (g) => {
        g.fillStyle(0x6b4c2f, 1).fillRect(10, 6, 4, 14);
        g.fillStyle(0xc8d2db, 1).fillRect(6, 5, 8, 7);
      });
    }

    createCraftMenuHud() {
      // 모닥불 곁 제작 패널(PSD 패널 스타일) — 화면 오른쪽, 시계 아래
      const w = CRAFT_MENU_W;
      // 돌 울타리·등불 2줄 추가(+66), 현수 전용 2줄(+66). 화면 아래로 넘치지 않게 위로 올림
      const h = CRAFT_MENU_H + 66 + (this.stats?.crafter ? 66 : 0);
      const cx = CRAFT_MENU_X;
      const cy = Math.min(196, GAME_H - 12 - h) + h / 2;
      this.craftMenuH = h;
      this.craftMenuY = cy;
      this.craftMenuHitGeom = new Phaser.Geom.Rectangle(cx - w / 2, cy - h / 2, w, h);
      this.craftMenuWrap = this.add.container(cx, cy).setScrollFactor(0).setDepth(1180).setVisible(false);
      const bg = drawUiPanel(this, w, h, { lineY: -h / 2 + 40, radius: 16 });
      const flame = this.add.image(-w / 2 + 26, -h / 2 + 21, "objFire");
      flame.setScale(22 / flame.height);
      const title = uiText(this, -w / 2 + 44, -h / 2 + 21, "모닥불 곁 제작", 16).setOrigin(0, 0.5);
      const hint = uiText(this, w / 2 - 18, -h / 2 + 21, "클릭해서 만들기", 11, { light: true, color: "#cfc3e8" }).setOrigin(1, 0.5);
      this.craftMenuWrap.add([bg, flame, title, hint]);

      const defs = [
        {
          id: "campfire",
          label: "휴대 모닥불",
          cost: "나무 x3",
          iconKey: "objFire",
          iconH: 26,
          reqs: [{ itemId: "wood", key: "itemTree", count: 3 }]
        },
        {
          id: "pickaxe",
          label: "곡괭이",
          cost: "나무 x1 + 바위 x2",
          iconKey: "dIconPickaxe",
          iconH: 26,
          reqs: [
            { itemId: "wood", key: "itemTree", count: 1 },
            { itemId: "rock", key: "itemRock", count: 2 }
          ]
        },
        {
          id: "axe",
          label: "도끼",
          cost: "나무 x1 + 바위 x1",
          iconKey: "dIconAxe",
          iconH: 26,
          reqs: [
            { itemId: "wood", key: "itemTree", count: 1 },
            { itemId: "rock", key: "itemRock", count: 1 }
          ]
        },
        {
          id: "potion",
          label: "회복약",
          iconKey: "dIconPotion",
          iconH: 26,
          reqs: [
            { itemId: "water", key: "itemWater", count: 1 },
            { itemId: "wood", key: "itemTree", count: 1 }
          ]
        },
        {
          id: "fence",
          label: "나무 울타리",
          iconKey: "dIconFence",
          iconH: 26,
          reqs: [{ itemId: "wood", key: "itemTree", count: 3 }]
        },
        {
          id: "stonefence",
          label: "돌 울타리",
          iconKey: "dIconFenceStone",
          iconH: 26,
          reqs: [
            { itemId: "rock", key: "itemRock", count: 3 },
            { itemId: "wood", key: "itemTree", count: 1 }
          ]
        },
        {
          id: "lantern",
          label: "등불",
          iconKey: "dIconLantern",
          iconH: 28,
          reqs: [
            { itemId: "wood", key: "itemTree", count: 2 },
            { itemId: "rock", key: "itemRock", count: 1 }
          ]
        },
        {
          id: "trap",
          label: "곰덫 함정",
          iconKey: "dIconTrap",
          iconH: 18,
          reqs: [
            { itemId: "bone", key: "itemBone", count: 2 },
            { itemId: "rock", key: "itemRock", count: 2 },
            { itemId: "wood", key: "itemTree", count: 1 }
          ]
        },
        {
          id: "arrow",
          label: "화살 ×5",
          iconKey: "dIconArrow",
          iconH: 24,
          reqs: [
            { itemId: "rock", key: "itemRock", count: 1 },
            { itemId: "wood", key: "itemTree", count: 1 }
          ]
        }
      ];
      // 현수 전용 제작 (손재주)
      if (this.stats?.crafter) {
        defs.push(
          {
            id: "trap2",
            label: "강화 덫 ★",
            iconKey: "dIconTrap2",
            iconH: 22,
            reqs: [
              { itemId: "bone", key: "itemBone", count: 3 },
              { itemId: "rock", key: "itemRock", count: 3 },
              { itemId: "wood", key: "itemTree", count: 2 }
            ]
          },
          {
            id: "catapult",
            label: "투석기 ★",
            iconKey: "dIconCatapult",
            iconH: 24,
            reqs: [
              { itemId: "wood", key: "itemTree", count: 6 },
              { itemId: "rock", key: "itemRock", count: 4 }
            ]
          }
        );
      }
      this.craftMenuRows = [];
      defs.forEach((d, i) => {
        const y = -h / 2 + 60 + i * 33;
        const rw = w - 24;
        const rowBg = this.add.rectangle(0, y, rw, 29, 0x000000, 0.3).setStrokeStyle(1, 0xffffff, 0.12);
        const iconX = -(rw / 2) + 22;
        const rowIcon = fitToHeight(this.add.image(iconX, y, d.iconKey), d.iconH);
        const rowText = uiText(this, -(rw / 2) + 44, y, "", 15).setOrigin(0, 0.5);
        const rowBtn = this.add.rectangle(rw / 2 - 40, y, 64, 23, UI_PURPLE, 1).setStrokeStyle(2, 0xffffff, 0.9);
        const rowBtnText = uiText(this, rw / 2 - 40, y, "제작", 13, { stroke: "#3a1460", strokeThickness: 3 }).setOrigin(0.5);
        const rowHit = this.add.rectangle(0, y, rw, 29, 0x000000, 0.001).setInteractive({ useHandCursor: true });
        rowBg.setInteractive({ useHandCursor: true });
        rowBtn.setInteractive({ useHandCursor: true });
        rowHit.setData("craftMenuItemId", d.id);
        const click = (_p, _lx, _ly, ev) => {
          if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
          this.tryCraftFromMenu(d.id);
        };
        rowBg.on("pointerdown", click);
        rowBtn.on("pointerdown", click);
        rowHit.on("pointerdown", click);
        const reqBadges = [];
        // 재료 칩은 제작 버튼 왼쪽에 오른쪽 정렬(이름이 길어도 겹치지 않게)
        const nReq = (d.reqs || []).length;
        (d.reqs || []).forEach((rq, ri) => {
          const bx = (w - 24) / 2 - 101 - (nReq - 1 - ri) * 52;
          const chip = this.add.rectangle(bx, y, 48, 22, 0x000000, 0.35).setStrokeStyle(1, 0xffffff, 0.2);
          const chipIcon = this.add.image(bx - 14, y, slotIconKeyForEntry({ slotKind: "item", itemId: rq.itemId, key: rq.key }));
          chipIcon.setScale(18 / Math.max(chipIcon.width, chipIcon.height));
          const chipText = uiText(this, bx + 9, y, `x${rq.count}`, 12).setOrigin(0.5);
          this.craftMenuWrap.add([chip, chipIcon, chipText]);
          reqBadges.push({ itemId: rq.itemId, need: rq.count, chip, chipIcon, chipText });
        });
        this.craftMenuWrap.add([rowBg, rowIcon, rowText, rowBtn, rowBtnText, rowHit]);
        this.craftMenuRows.push({
          id: d.id,
          label: d.label,
          cost: d.cost,
          rowBg,
          rowIcon,
          rowText,
          rowBtn,
          rowBtnText,
          rowHit,
          reqBadges
        });
      });
      this.ui.add(this.craftMenuWrap);
    }

    updateCraftUiLayout() {
      // UI 좌표계(1024×576) 고정 — 캔버스 실제 크기(1920×1080)와 무관
      const mh = this.craftMenuH || CRAFT_MENU_H;
      // 모바일: 오른쪽은 미니맵·사용/투척/공격 버튼이 있어서 패널을 왼쪽 위(과제 칸 자리)로
      const mx = this.isMobile ? 12 + CRAFT_MENU_W / 2 : CRAFT_MENU_X;
      const my = this.isMobile ? 58 + mh / 2 : this.craftMenuY || CRAFT_MENU_Y;
      if (this.craftMenuWrap) this.craftMenuWrap.setPosition(mx, my);
      this.craftMenuHitGeom = new Phaser.Geom.Rectangle(mx - CRAFT_MENU_W / 2, my - mh / 2, CRAFT_MENU_W, mh);
    }

    getCraftStateById(id) {
      if (!this.isNearCraftingFire()) return { canCraft: false, reason: "fire" };
      const bag = this.bag || [];
      // 결과물이 들어갈 자리: 같은 아이템 묶음에 더하거나, 단축 슬롯/가방 빈 칸
      const fits = (st, out) => {
        if (!out) return st.invNulls > 0 || st.bagNulls > 0;
        const stack = (arr) => arr.some((e) => e && e.slotKind === "item" && e.itemId === out && e.count < 99);
        return stack(st.inv) || stack(st.bag) || st.invNulls > 0 || st.bagNulls > 0;
      };
      const costsOf = { campfire: { wood: 3 }, pickaxe: { wood: 1, rock: 2 }, axe: { wood: 1, rock: 1 } };
      if (costsOf[id]) {
        const st = simulateCostsAcross(this.inventory, bag, costsOf[id]);
        if (!st) return { canCraft: false, reason: "need" };
        if (!fits(st, id === "campfire" ? "campfire" : null)) return { canCraft: false, reason: "full" };
        return { canCraft: true, reason: "ok" };
      }
      if (EXTRA_RECIPES[id]) {
        const r = EXTRA_RECIPES[id];
        if (r.hyunsuOnly && !this.stats?.crafter) return { canCraft: false, reason: "need" };
        const st = simulateCostsAcross(this.inventory, bag, r.costs);
        if (!st) return { canCraft: false, reason: "need" };
        if (!fits(st, r.out)) return { canCraft: false, reason: "full" };
        return { canCraft: true, reason: "ok" };
      }
      return { canCraft: false, reason: "need" };
    }

    /** 제작한 무기를 단축 슬롯 빈 칸(없으면 가방)에 넣고, 단축 슬롯이면 바로 장착 */
    putCraftedWeapon(def) {
      const inst = this.craftedWeapon(def);
      const slot = this.inventory.findIndex((x) => x == null);
      if (slot >= 0) {
        this.inventory[slot] = inst;
        this.equippedSlot = slot;
        this.equippedWeapon = inst;
        return "ok";
      }
      const bi = (this.bag || []).findIndex((x) => x == null);
      if (bi < 0) return "full";
      this.bag[bi] = inst;
      this.flashInfo("단축 슬롯이 꽉 차서 가방에 넣었어요.");
      return "ok";
    }

    /** 회복약·울타리·함정 제작 (현수는 울타리·함정 2개씩) */
    tryCraftExtra(id) {
      const r = EXTRA_RECIPES[id];
      const st = this.getCraftStateById(id);
      if (!st.canCraft) return st.reason;
      payCostsAcross(this.inventory, this.bag, r.costs);
      let n = r.n;
      const boosted = !!this.stats?.crafter && (id === "fence" || id === "trap");
      if (boosted) n = 2;
      addItemAcross(this.inventory, this.bag, r.out, itemTextureKeyForId(r.out), n);
      this.bumpQuestCraft();
      if (id === "fence") this._mqFenceMade = (this._mqFenceMade || 0) + n;
      if (id === "trap" || id === "trap2") this._mqTrapMade = (this._mqTrapMade || 0) + n;
      this._mqCheckAt = 0;
      this.updateMainQuestHud();
      this.flashInfo(boosted ? `현수의 손재주! ${r.label} 2개 완성!` : r.msg);
      return "ok";
    }

    tryCraftFromMenu(id) {
      if (this.isPaused || this.isGameOver || this.tutorialBlocksPlay || this.isDiscardConfirmOpen) return;
      if (!this.craftMenuWrap || !this.craftMenuWrap.visible) return;
      let crafted = false;
      if (id === "campfire") {
        const r = this.tryCraftCampfire();
        if (r === "ok") {
          crafted = true;
          this.flashInfo("나무 3개로 휴대 모닥불을 만들었어요!");
        }
        else if (r === "full") this.flashInfo("빈 슬롯이 필요해요.");
        else if (r === "fire") this.flashInfo("불 근처에서만 제작할 수 있어요.");
        else this.flashInfo("나무가 3개 필요해요.");
      } else if (id === "pickaxe") {
        const r = this.tryCraftPickaxe();
        if (r === "ok") {
          crafted = true;
          this.flashInfo("나무 1 + 바위 2 → 곡괭이!");
        }
        else if (r === "full") this.flashInfo("빈 슬롯이 없어요.");
        else if (r === "fire") this.flashInfo("불 근처에서만 제작할 수 있어요.");
        else this.flashInfo("곡괭이 재료가 부족해요. (나무1·바위2)");
      } else if (id === "axe") {
        const r = this.tryCraftAxe();
        if (r === "ok") {
          crafted = true;
          this.flashInfo("나무 1 + 바위 1 → 도끼!");
        }
        else if (r === "full") this.flashInfo("빈 슬롯이 없어요.");
        else if (r === "fire") this.flashInfo("불 근처에서만 제작할 수 있어요.");
        else this.flashInfo("도끼 재료가 부족해요. (나무1·바위1)");
      } else if (EXTRA_RECIPES[id]) {
        const r = this.tryCraftExtra(id);
        if (r === "ok") crafted = true;
        else if (r === "full") this.flashInfo("빈 슬롯이 필요해요.");
        else if (r === "fire") this.flashInfo("불 근처에서만 제작할 수 있어요.");
        else {
          const c = EXTRA_RECIPES[id].costs;
          this.flashInfo(`${EXTRA_RECIPES[id].label} 재료가 부족해요. (${Object.entries(c).map(([k, v]) => `${displayName(k)} ${v}`).join(" · ")})`);
        }
      }
      this.reconcileEquippedSlotAfterChange();
      this.updateWeaponInHand();
      this.refreshCraftMenuHud();
      if (this.bagOpen) this.refreshBagHud();
      if (crafted) {
        this.playCraftSuccessFx(id);
        playSfx(this, "sfxCraft", 0.55);
      }
    }

    playCraftSuccessFx(id) {
      const row = this.craftMenuRows?.find((r) => r.id === id);
      if (!row || !row.rowBg || !row.rowBg.active) return;
      const fx = this.add
        .rectangle(this.craftMenuWrap.x + row.rowBg.x, this.craftMenuWrap.y + row.rowBg.y, row.rowBg.width, row.rowBg.height, 0xfff2b0, 0)
        .setScrollFactor(0)
        .setDepth((this.craftMenuWrap.depth || 1180) + 3);
      this.tweens.add({
        targets: fx,
        alpha: { from: 0.6, to: 0 },
        scaleX: { from: 0.98, to: 1.03 },
        scaleY: { from: 0.9, to: 1.06 },
        duration: 240,
        ease: "Cubic.easeOut",
        onComplete: () => fx.destroy()
      });
      this.tweens.add({
        targets: [row.rowBg, row.rowBtn],
        duration: 140,
        yoyo: true,
        repeat: 1,
        ease: "Sine.easeInOut",
        scaleX: { from: 1, to: 1.04 },
        scaleY: { from: 1, to: 1.04 },
        onStart: () => {
          if (row.rowBg) row.rowBg.setStrokeStyle(2, 0xfff4be, 0.95);
          if (row.rowBtn) row.rowBtn.setStrokeStyle(2, 0xfff4be, 0.9);
        },
        onComplete: () => {
          this.refreshCraftMenuHud();
        }
      });
    }

    refreshCraftMenuHud() {
      if (!this.craftMenuWrap || !this.craftMenuRows) return;
      const shouldShow =
        !this.isGameOver &&
        !this.isPaused &&
        !this.tutorialBlocksPlay &&
        !this.isDiscardConfirmOpen &&
        this.isNearCraftingFire();
      if (this.isMobile && shouldShow !== !!this._craftShownMobile) {
        this._craftShownMobile = shouldShow;
        if (shouldShow) {
          this.updateCraftUiLayout();
          this.ui?.bringToTop?.(this.craftMenuWrap);
        }
        // 패널이 열린 동안 왼쪽 과제 칸은 잠시 숨김
        const qp = [this.questHudBg, this.questHudLine, this.mainQuestBg, this.tMainTitle, this.tMainBody, this.tMainHint, this.tQuestTitle, this.tQuestBody];
        if (shouldShow) {
          this._craftHidQuest = qp.filter((o) => o && o.visible);
          this._craftHidQuest.forEach((o) => o.setVisible(false));
        } else {
          (this._craftHidQuest || []).forEach((o) => o && o.active && o.setVisible(true));
          this._craftHidQuest = null;
        }
      }
      this.craftMenuWrap.setVisible(shouldShow);
      if (!shouldShow) return;
      this.craftMenuRows.forEach((row) => {
        const st = this.getCraftStateById(row.id);
        if (row.rowIcon) fitToHeight(row.rowIcon, row.id === "trap" ? 16 : row.id === "trap2" ? 19 : 22);
        const reasonLabel =
          st.canCraft ? "제작 가능" : st.reason === "full" ? "슬롯 부족" : st.reason === "fire" ? "불 근처 필요" : "재료 부족";
        const btnLabel = st.canCraft ? "제작" : st.reason === "full" ? "슬롯" : st.reason === "fire" ? "거리" : "재료";
        const reasonColor = st.canCraft ? "#caffd1" : st.reason === "full" ? "#ffe0a8" : "#ffd3d3";
        const titleColor = st.canCraft ? "#ffffff" : "#f1e9ff";
        row.rowText.setText(row.label);
        row.rowText.setColor(titleColor);
        row.rowBtnText.setText(btnLabel);
        row.rowBtnText.setColor(reasonColor);
        if (st.canCraft) {
          row.rowBg.setFillStyle(0x3a1a5c, 0.75);
          row.rowBg.setStrokeStyle(1, 0xc9a6ff, 0.5);
          row.rowBtn.setFillStyle(UI_PURPLE, 1);
          row.rowBtn.setStrokeStyle(2, 0xffffff, 0.95);
          row.rowBtnText.setColor("#ffffff");
          if (row.rowIcon) row.rowIcon.setAlpha(1);
        } else {
          row.rowBg.setFillStyle(0x000000, 0.3);
          row.rowBg.setStrokeStyle(1, 0xffffff, 0.12);
          row.rowBtn.setFillStyle(0x3a3150, 1);
          row.rowBtn.setStrokeStyle(2, 0xffffff, 0.25);
          if (row.rowIcon) row.rowIcon.setAlpha(0.55);
        }
        (row.reqBadges || []).forEach((b) => {
          const have = countItemInInventory(this.inventory, b.itemId) + countItemInInventory(this.bag || [], b.itemId);
          const ok = have >= b.need;
          b.chipText.setText(`${have}/${b.need}`);
          b.chipText.setColor(ok ? "#caffd1" : "#ffd3d3");
          b.chip.setFillStyle(ok ? 0x1d3a2a : 0x3a1a24, 0.8);
          b.chip.setStrokeStyle(1, ok ? 0xbef6cd : 0xffc0c0, 0.35);
          b.chipIcon.setAlpha(ok ? 1 : 0.62);
        });
      });
    }

    createQuestHud() {
      // PSD 정보 패널('사각형 10')과 같은 반투명 박스 + 메이플스토리 서체
      // 모바일은 화면이 작아 글자를 1.25배로 키우고 상자도 같이 키움
      const k = this.isMobile ? 1.25 : 1;
      const x = 10;
      const y = psd(150);
      const W = Math.round(240 * k);
      const H = Math.round(144 * k);
      this.questHudBg = this.add
        .rectangle(x + W / 2, y + H / 2 - 2 * k, W, H, 0x000000, 0.36)
        .setStrokeStyle(1, 0xffffff, 0.14)
        .setScrollFactor(0)
        .setDepth(1050);
      // 메인 과제 (노란 강조)
      this.mainQuestBg = this.add.rectangle(x + W / 2, y + 30 * k, W - 4, 58 * k, 0xffc83a, 0.14).setStrokeStyle(1, 0xffd86a, 0.55).setScrollFactor(0).setDepth(1050);
      const fs = (n) => Math.round(n * k);
      this.tMainTitle = uiText(this, x + 10, y + 5 * k, "★ 메인 과제", fs(12), { color: "#ffd86a" }).setScrollFactor(0).setDepth(1051);
      this.tMainBody = uiText(this, x + 10, y + 21 * k, "", fs(13), { color: "#ffffff" }).setScrollFactor(0).setDepth(1051);
      this.tMainHint = uiText(this, x + 10, y + 40 * k, "", fs(11), { light: true, color: "#ffe9b0" }).setScrollFactor(0).setDepth(1051);
      this.tQuestTitle = uiText(this, x + 10, y + 66 * k, "", fs(12)).setScrollFactor(0).setDepth(1051);
      this.questHudLine = this.add
        .rectangle(x + W / 2, y + 84 * k, W - 20, 1, 0xffffff, 0.35)
        .setScrollFactor(0)
        .setDepth(1051);
      this.tQuestBody = uiText(this, x + 10, y + 90 * k, "", fs(12), { light: true, color: "#e4dcf5", lineSpacing: Math.round(5 * k) })
        .setScrollFactor(0)
        .setDepth(1051);
      this.ui.add([this.questHudBg, this.mainQuestBg, this.tMainTitle, this.tMainBody, this.tMainHint, this.questHudLine, this.tQuestTitle, this.tQuestBody]);
    }

    /** 메인 과제 진행 확인 (0.5초마다) */
    checkMainQuest(force) {
      if (this.mainQuestIdx == null) this.mainQuestIdx = 0;
      if (!force && this.time.now < (this._mqCheckAt || 0)) return;
      this._mqCheckAt = this.time.now + 500;
      if (this.isGameOver || this.isEscapeOpen) return;
      let changed = false;
      for (let guard = 0; guard < MAIN_QUESTS.length; guard++) {
        const q = MAIN_QUESTS[this.mainQuestIdx];
        if (!q || q.id === "day20") break;
        let done = false;
        if (q.id === "tool") {
          const has = (inv) => (inv || []).some((e) => e && (e.id === "axe_lv1" || e.id === "pickaxe_lv1"));
          done = has(this.inventory) || has(this.bag) || this._mqToolMade;
        } else if (q.id === "fence") done = (this._mqFenceMade || 0) >= q.need;
        else if (q.id === "trap") done = (this._mqTrapMade || 0) >= q.need;
        else if (q.id === "shop") done = !!this._mqShopFound;
        else if (q.id === "buy") done = !!this._mqBoughtWeapon;
        else if (q.id === "region") done = !!this.graveUnlocked || getStoredTotalXp() >= GRAVE_UNLOCK_XP;
        if (!done) break;
        this.mainQuestIdx++;
        changed = true;
        if (!force) {
          if (q.gold) this.grantGold(q.gold, this.player.x, this.player.y - 24);
          if (q.xp) this.grantXp(q.xp, this.player.x, this.player.y);
          if (q.gems) this.grantGems?.(q.gems, this.player.x, this.player.y - 40);
          const next = MAIN_QUESTS[this.mainQuestIdx];
          const rw = [q.gold ? `골드 +${q.gold}` : "", q.xp ? `경험치 +${q.xp}` : "", q.gems ? `보석 +${q.gems}` : ""].filter(Boolean).join(" · ");
          this.showZoneBanner(`메인 과제 완료! ${q.label}`, `${rw}${rw ? "  →  " : ""}다음: ${next ? next.label : ""}`);
          playSfx(this, "sfxBuy", 0.5);
        }
      }
      const cur = MAIN_QUESTS[this.mainQuestIdx]?.id;
      if (changed) this.keepMainQuestProgress();
      if (changed || force || cur === "region" || cur === "day20") this.updateMainQuestHud();
    }

    /** 메인 과제 진행도를 판 저장과 따로 보관 (더 앞선 진행만 덮어씀) */
    keepMainQuestProgress() {
      const cid = this.characterId || "lala";
      const idx = this.mainQuestIdx || 0;
      const prev = loadMainQuestProgress(cid);
      const prevIdx = prev ? MAIN_QUESTS.findIndex((q) => q.id === prev.id) : -1;
      if (prevIdx > idx) return;
      const fence = Math.max(this._mqFenceMade || 0, prevIdx === idx ? prev.fence || 0 : 0);
      const trap = Math.max(this._mqTrapMade || 0, prevIdx === idx ? prev.trap || 0 : 0);
      storeMainQuestProgress(cid, { id: MAIN_QUESTS[idx]?.id || "tool", fence, trap });
    }

    hasItemAnywhere(id) {
      const f = (inv) => (inv || []).some((e) => e && (e.itemId === id || e.id === id));
      return f(this.inventory) || f(this.bag);
    }

    updateMainQuestHud() {
      if (!this.tMainBody) return;
      const q = MAIN_QUESTS[Math.min(this.mainQuestIdx || 0, MAIN_QUESTS.length - 1)];
      const step = `${Math.min((this.mainQuestIdx || 0) + 1, MAIN_QUESTS.length)}/${MAIN_QUESTS.length}`;
      this.tMainTitle.setText(`★ 메인 과제 ${step}`);
      this.tMainBody.setText(q.label);
      let hint = q.hint;
      if (q.id === "fence") hint = `만든 울타리 ${Math.min(this._mqFenceMade || 0, q.need)}/${q.need} · 1개 = 나무 3`;
      if (q.id === "trap") hint = `만든 곰덫 ${Math.min(this._mqTrapMade || 0, q.need)}/${q.need} · 1개 = 뼛조각 2 + 바위 2 + 나무 1`;
      if (q.id === "region") hint = `경험치 ${Math.min(getStoredTotalXp(), GRAVE_UNLOCK_XP)}/${GRAVE_UNLOCK_XP} → 맵 아래쪽 묘지 문이 열려요`;
      if (q.id === "day20") {
        const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
        hint = `DAY ${Math.min(day, ESCAPE_DAY)}/${ESCAPE_DAY} 생존 · 쪽지 ${getNotesRead().length}/${STORY_NOTES.length}`;
      }
      if (this.tMainHint.text !== hint) this.tMainHint.setText(hint);
    }

    updateQuestHud() {
      if (!this.tQuestBody || !this.tQuestTitle) return;
      const p = this.questProgress;
      const list = this.dailyQuestSet || [];
      const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
      this.tQuestTitle.setText(`오늘의 과제 · DAY ${day}`);
      const row = (done, label, cur, max) => `${done ? "✓" : "·"} ${label}  ${Math.min(cur, max)}/${max}`;
      this.tQuestBody.setText(list.map((q) => row((p[q.id] || 0) >= q.target, q.label, p[q.id] || 0, q.target)).join("\n"));
    }

    bumpQuest(id) {
      if (!this.questProgress || !this.dailyQuestSet || !id) return;
      const q = this.dailyQuestSet.find((x) => x.id === id);
      if (!q) return;
      const cur = this.questProgress[id] || 0;
      if (cur >= q.target) return;
      this.questProgress[id] = cur + 1;
      this.updateQuestHud();
      this.tryAwardDailyQuestCompletion();
    }

    bumpQuestTree() {
      this.bumpQuest("tree");
    }

    bumpQuestMushroom() {
      this.bumpQuest("mushroom");
    }

    bumpQuestRock() {
      this.bumpQuest("rock");
    }

    bumpQuestMonster() {
      this.bumpQuest("monster");
    }

    bumpQuestCrystal() {
      this.bumpQuest("crystal");
      const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS);
      if (this._crystalDay !== day) {
        this._crystalDay = day;
        this._crystalsToday = 0;
      }
      this._crystalsToday += 1;
      if (this._crystalsToday >= 20) this.achUnlock("crystal20");
    }

    bumpQuestCraft() {
      this.achBump("crafts", 1);
      this.runCrafts = (this.runCrafts || 0) + 1;
      this.bumpDaily("craft");
      this.tutCrafted = true;
      this.bumpQuest("craft");
    }

    tryAwardDailyQuestCompletion() {
      if (this.questDayCompleteRewarded || !this.questProgress || !this.player) return;
      const list = this.dailyQuestSet || [];
      if (list.length === 0) return;
      const complete = list.every((q) => (this.questProgress[q.id] || 0) >= q.target);
      if (!complete) return;
      this.questDayCompleteRewarded = true;
      this.flashInfo(`일일 과제 완료! 경험치 +${DAILY_QUEST_XP_BONUS} · 골드 +${DAILY_QUEST_GOLD_BONUS}`);
      this.grantXp(DAILY_QUEST_XP_BONUS, this.player.x, this.player.y);
      this.grantGold(DAILY_QUEST_GOLD_BONUS, this.player.x, this.player.y - 24);
    }

    syncDailyQuestToNewDay() {
      const d = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS);
      if (d === this.questDayIndex) return;
      this.questDayIndex = d;
      this.dailyQuestSet = buildDailyQuestsForDay(d, this.maskLevel);
      this.questProgress = {};
      this.dailyQuestSet.forEach((q) => {
        this.questProgress[q.id] = 0;
      });
      this.questDayCompleteRewarded = false;
      this.updateQuestHud();
      this.flashInfo(`DAY ${d + 1} — 일일 과제가 새로 갱신되었어요.`);
    }

    createTutorialIfNeeded() {
      let seen = false;
      try {
        seen = localStorage.getItem(TUTORIAL_STORAGE_KEY) === "1";
      } catch {
        seen = false;
      }
      if (seen) return;
      // 이어하기로 들어온 판에서는 튜토리얼을 다시 띄우지 않음(시간이 멈춰 DAY가 안 넘어가던 문제)
      if (this._loadedFromSave) {
        try {
          localStorage.setItem(TUTORIAL_STORAGE_KEY, "1");
        } catch {
          /* ignore */
        }
        return;
      }
      // 처음 플레이: 카드 대신 직접 따라 하는 튜토리얼(건너뛰기 가능)
      this.time.delayedCall(600, () => this.startTutorial());
    }

    startTutorial() {
      if (this.tutorialActive || this.isGameOver) return;
      const m = this.isMobile;
      this.tutorialActive = true;
      this.tutStep = -1;
      this.tutStartPos = { x: this.player.x, y: this.player.y };
      this.tutKills0 = this.runKills || 0;
      this.tutSteps = [
        {
          title: "움직여 보기",
          text: m ? "왼쪽 화면을 끌어서 걸어 보세요" : "WASD 또는 방향키로 걸어 보세요",
          done: () => Phaser.Math.Distance.Between(this.player.x, this.player.y, this.tutStartPos.x, this.tutStartPos.y) > 150
        },
        {
          title: "나무 구하기",
          text: m ? "나무 옆에서 공격 버튼을 눌러 베고, 떨어진 나무를 주워요" : "나무를 클릭해 베고, 떨어진 나무를 클릭해 주워요",
          target: () => this.tutNearest((o) => o.getData("objType") === "tree", this.worldObjects),
          done: () => countItemInInventory(this.inventory, "wood") + countItemInInventory(this.bag || [], "wood") >= 1
        },
        {
          title: "모닥불 찾기",
          text: "화살표를 따라 모닥불 곁으로 가세요 (불 옆에선 체력도 회복돼요)",
          target: () => this.tutNearestPoint(this.fireSources || []),
          done: () => this.isNearCraftingFire(),
          onDone: () => {
            // 보상의 맛: 회복약 재료 선물
            addItemAcross(this.inventory, this.bag, "water", itemTextureKeyForId("water"), 1);
            addItemAcross(this.inventory, this.bag, "wood", itemTextureKeyForId("wood"), 1);
            this.updateWeaponInHand();
            this.flashInfo("선물: 생수 1 · 나무 1 을 받았어요!");
          }
        },
        {
          title: "만들어 보기",
          text: m ? "왼쪽 위 '모닥불 곁 제작'에서 회복약(생수+나무)을 만들어요" : "오른쪽 '모닥불 곁 제작'에서 회복약(생수+나무)을 만들어요",
          done: () => !!this.tutCrafted
        },
        {
          title: "게이지 눌러 바로 쓰기",
          text: m
            ? "위쪽 배고픔·목마름·체력 아이콘을 누르면 음식·물·회복약을 바로 써요"
            : "위쪽 배고픔·목마름·체력 아이콘을 누르면(F·R·G 키) 음식·물·회복약을 바로 써요",
          onStart: () => {
            this.tutGaugeTapped = false;
            addItemAcross(this.inventory, this.bag, "food", itemTextureKeyForId("food"), 1);
            this.updateWeaponInHand();
            this.flashInfo("선물: 식량 1 을 받았어요! 배고픔 아이콘을 눌러 먹어 보세요");
          },
          done: () => !!this.tutGaugeTapped
        },
        {
          title: "버섯 먹기",
          text: m ? "버섯 옆에 가서 '사용' 버튼을 누르면 채집해서 먹어요 (체력 회복)" : "버섯 옆에 가서 E 키 또는 버섯을 클릭하면 채집해서 먹어요 (체력 회복)",
          onStart: () => {
            this.tutMush0 = this.mushroomsGatheredCount || 0;
          },
          target: () => this.tutNearestPoint((this.mushroomPickups || []).filter((o) => o && o.active)),
          done: () => (this.mushroomsGatheredCount || 0) > (this.tutMush0 || 0)
        },
        {
          title: "상점 찾기",
          text: m ? "화살표를 따라 유령 상인 상점으로! 골드로 무기·물건을 살 수 있어요" : "화살표를 따라 유령 상인 상점으로! 골드로 무기·물건을 사요 (E 키로 열기)",
          target: () => ({ x: SHOP_X, y: SHOP_BASE_Y + 60 }),
          done: () => !!this.nearShop
        },
        {
          title: "첫 사냥",
          text: m ? "몬스터에게 다가가 공격 버튼으로 1마리 잡아요" : "몬스터를 클릭해서 1마리 잡아요",
          target: () => this.tutNearest((mm) => !mm.getData("grave") && !mm.getData("lake") && !mm.getData("monster")?.isBoss, this.monsters),
          done: () => (this.runKills || 0) > this.tutKills0
        }
      ];
      // 상단 목표 패널
      const c = this.add.container(GAME_W / 2, 158).setScrollFactor(0).setDepth(1690);
      this.tutBg = this.add.graphics();
      this.tutTitle = uiText(this, 0, -12, "", 17, { color: "#ffe27a", stroke: "#140a22", strokeThickness: 5 }).setOrigin(0.5);
      this.tutText = uiText(this, 0, 12, "", 13, { color: "#ffffff", stroke: "#140a22", strokeThickness: 4 }).setOrigin(0.5);
      this.tutSkip = makePillButton(this, 0, 46, 132, 26, "튜토리얼 건너뛰기", { variant: "secondary", size: 12 });
      c.add([this.tutBg, this.tutTitle, this.tutText, this.tutSkip]);
      c.list.forEach((ch) => {
        ch.setScrollFactor?.(0);
        ch.list?.forEach((cc) => cc.setScrollFactor?.(0));
      });
      this.tutPanel = c;
      this.tutSkipGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - 70, 158 + 46 - 16, 140, 32);
      // 월드 화살표 + 목표 표시 링
      this.tutArrow = this.add.triangle(0, 0, 0, -12, 26, 0, 0, 12, 0xffe27a, 1).setStrokeStyle(3, 0x24132f).setDepth(960).setVisible(false);
      this.tutRing = this.add.circle(0, 0, 34, 0xffe27a, 0).setStrokeStyle(4, 0xffe27a, 0.9).setDepth(959).setVisible(false);
      this.tweens.add({ targets: this.tutRing, scale: { from: 0.8, to: 1.25 }, alpha: { from: 1, to: 0.3 }, duration: 700, yoyo: true, repeat: -1 });
      this.flashInfo("처음 오셨나요? 위쪽 목표를 차례로 따라 하면 기본은 끝!");
      this.nextTutorialStep();
    }

    tutNearest(filter, group) {
      let best = null;
      let bd = Infinity;
      (group?.getChildren?.() || []).forEach((o) => {
        if (!o.active || !filter(o)) return;
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, o.x, o.y);
        if (d < bd) {
          bd = d;
          best = o;
        }
      });
      return best;
    }

    tutNearestPoint(list) {
      let best = null;
      let bd = Infinity;
      list.forEach((o) => {
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, o.x, o.y);
        if (d < bd) {
          bd = d;
          best = o;
        }
      });
      return best;
    }

    nextTutorialStep() {
      this.tutStep += 1;
      if (this.tutStep >= this.tutSteps.length) return this.finishTutorial(false);
      const st = this.tutSteps[this.tutStep];
      if (st.onStart) st.onStart();
      this.tutTitle.setText(`${this.tutStep + 1}/${this.tutSteps.length} · ${st.title}`);
      this.tutText.setText(st.text);
      const w = Math.max(this.tutTitle.width, this.tutText.width) + 40;
      this.tutBg.clear();
      this.tutBg.fillStyle(0x1b1028, 0.88);
      this.tutBg.fillRoundedRect(-w / 2, -30, w, 60, 16);
      this.tutBg.lineStyle(2, 0xffe27a, 0.8);
      this.tutBg.strokeRoundedRect(-w / 2, -30, w, 60, 16);
      this.tutPanel.setScale(0.9);
      this.tweens.add({ targets: this.tutPanel, scale: 1, duration: 240, ease: "Back.easeOut" });
    }

    updateTutorial() {
      if (!this.tutorialActive) return;
      const st = this.tutSteps[this.tutStep];
      if (!st) return;
      const t = st.target ? st.target() : null;
      if (t) {
        const a = Phaser.Math.Angle.Between(this.player.x, this.player.y, t.x, t.y);
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, t.x, t.y);
        const r = Math.min(80, Math.max(0, d - 20));
        this.tutArrow.setVisible(d > 90).setPosition(this.player.x + Math.cos(a) * r, this.player.y + Math.sin(a) * r).setRotation(a);
        this.tutRing.setVisible(true).setPosition(t.x, t.y);
      } else {
        this.tutArrow.setVisible(false);
        this.tutRing.setVisible(false);
      }
      if (st.done()) {
        st.onDone?.();
        playSfx(this, "sfxCoin", 0.45);
        this.grantXp(5, this.player.x, this.player.y - 40);
        this.nextTutorialStep();
      }
    }

    finishTutorial(skipped) {
      if (!this.tutorialActive) return;
      this.tutorialActive = false;
      try {
        localStorage.setItem(TUTORIAL_STORAGE_KEY, "1");
      } catch {
        /* ignore */
      }
      this.tutPanel?.destroy();
      this.tutArrow?.destroy();
      this.tutRing?.destroy();
      // 튜토리얼 동안 기다리던 위쪽 안내(배고픔·목마름·해질녘)를 이어서 보여줌
      this._hintHoldUntil = this.time.now + (skipped ? 600 : 3600);
      if (skipped) {
        this.flashInfo("튜토리얼을 건너뛰었어요. 왼쪽 위 책 아이콘에서 언제든 가이드를 볼 수 있어요.");
        if (this._shopTipPending) {
          this._shopTipPending = false;
          this.time.delayedCall(4200, () => !this.isGameOver && this.flashInfo("오른쪽 끝으로 쭉 가면 유령 상점이 있어요 → 골드로 물건을 사요!"));
        }
        return;
      }
      this._shopTipPending = false; // 완료 안내(아래 4.2초 뒤)에 상점 안내가 포함됨
      this.showZoneBanner("튜토리얼 완료!", "보상 +50 G · 붕대 1 · DAY 20까지 살아남아요… 무언가가 온대요");
      this.grantGold(50, this.player.x, this.player.y - 60);
      addItemAcross(this.inventory, this.bag, "bandage", itemTextureKeyForId("bandage"), 1);
      this.updateWeaponInHand();
      playSfx(this, "sfxBuy", 0.5);
      this.time.delayedCall(4200, () => this.flashInfo("골드는 오른쪽 끝 유령 상점에서 써요 · 밤에는 몬스터 무리가 몰려와요!"));
    }

    /**
     * 위쪽 안내 채널(스프린트 1): 튜토리얼 · 배고픔/목마름 · 해질녘 안내를 화면 위쪽에 한 번에 하나만.
     * priority 숫자가 작을수록 먼저. 튜토리얼 중에는 대기했다가 끝난 뒤 표시. 입력·시간을 막지 않음.
     * opts.valid(): 대기 후 보여줄 때 아직 유효한지, opts.onShow(): 실제로 보일 때 실행
     */
    showGuideHint(id, text, priority = 5, opts = {}) {
      if (this.isGameOver) return;
      this._hintQueue = this._hintQueue || [];
      if (this._hintCur?.id === id || this._hintQueue.some((h) => h.id === id)) return;
      const h = { id, text, priority, valid: opts.valid, onShow: opts.onShow };
      const cur = this._hintCur;
      if (this.hintBlocked() || (cur && !cur._expired && cur.priority <= priority)) {
        this._hintQueue.push(h);
        this._hintQueue.sort((a, b) => a.priority - b.priority);
        return;
      }
      if (cur && !cur._expired) this._hintQueue.unshift(cur); // 더 급한 안내가 오면 지금 것은 뒤로(거의 다 본 것은 버림)
      this.renderGuideHint(h);
    }

    /** 위쪽 안내를 지금 띄우면 안 되는 상황: 튜토리얼·가이드·상점·일시정지·쪽지·탈출 화면, 튜토리얼 직후 잠깐, 구역 배너 표시 중 */
    hintBlocked() {
      return (
        this.isGameOver ||
        this.tutorialActive ||
        this.tutorialBlocksPlay ||
        this.isPaused ||
        this.isShopOpen ||
        this.isNoteOpen ||
        this.isEscapeOpen ||
        this.time.now < (this._hintHoldUntil || 0) ||
        !!this.zoneBanner?.active
      );
    }

    renderGuideHint(h) {
      this._hintCur = h;
      if (!this.hintPanel) {
        const c = this.add.container(GAME_W / 2, 158).setScrollFactor(0).setDepth(1690);
        this.hintBg = this.add.graphics().setScrollFactor(0);
        this.hintText = uiText(this, 0, 0, "", this.isMobile ? 14 : 15, { color: "#ffffff", stroke: "#140a22", strokeThickness: 4, align: "center", wrap: 712 })
          .setOrigin(0.5)
          .setScrollFactor(0);
        c.add([this.hintBg, this.hintText]);
        this.hintPanel = c;
      }
      this.hintText.setText(h.text);
      const w = Math.min(760, this.hintText.width + 44);
      const hh = Math.max(44, this.hintText.height + 20);
      this.hintBg.clear();
      this.hintBg.fillStyle(0x1b1028, 0.85);
      this.hintBg.fillRoundedRect(-w / 2, -hh / 2, w, hh, 16);
      this.hintBg.lineStyle(2, 0xffe27a, 0.8);
      this.hintBg.strokeRoundedRect(-w / 2, -hh / 2, w, hh, 16);
      this.tweens.killTweensOf(this.hintPanel);
      this.hintPanel.setVisible(true).setAlpha(1).setScale(0.9);
      this.tweens.add({ targets: this.hintPanel, scale: 1, duration: 240, ease: "Back.easeOut" });
      playSfx(this, "sfxPaper", 0.3);
      h.onShow?.();
      this._hintTimer?.remove(false);
      const fadeOut = () => {
        if (!this.hintPanel || this._hintCur !== h) return;
        // 상점·일시정지 등으로 가려져 있으면 닫힐 때까지 기다렸다가 사라짐
        if (this.isPaused || this.isShopOpen || this.isNoteOpen || this.isEscapeOpen || this.tutorialBlocksPlay) {
          this._hintTimer = this.time.delayedCall(500, fadeOut);
          return;
        }
        h._expired = true;
        this.tweens.add({
          targets: this.hintPanel,
          alpha: 0,
          duration: 300,
          onComplete: () => {
            if (this._hintCur !== h) return;
            this.hintPanel?.setVisible(false);
            this._hintCur = null;
            this.flushGuideHints();
          }
        });
      };
      this._hintTimer = this.time.delayedCall(4500, fadeOut);
    }

    flushGuideHints() {
      if (this._hintCur || this.hintBlocked()) return;
      const q = this._hintQueue || [];
      while (q.length) {
        const next = q.shift();
        if (next.valid && !next.valid()) {
          // 기다리는 사이 상황이 바뀌었으면 버림. 배고픔·목마름 안내는 다시 안내할 수 있게 되돌림
          const g = next.id.startsWith("surv_") ? next.id.slice(5) : null;
          if (g && this._survHint?.[g]) Object.assign(this._survHint[g], { armed: true, t: 0 });
          continue;
        }
        this.renderGuideHint(next);
        return;
      }
    }

    /** 배고픔·목마름 안내 문구: 핫바에 있으면 슬롯 번호, 가방에만 있으면 가방 안내, 없으면 null */
    survivalHintText(itemId, label) {
      const inv = this.inventory || [];
      const isIt = (e) => e && e.slotKind === "item" && e.itemId === itemId;
      let slot = isIt(inv[this.equippedSlot]) ? this.equippedSlot : inv.findIndex(isIt);
      const m = this.isMobile;
      const has = slot >= 0 || countItemInInventory(this.bag || [], itemId) > 0;
      if (!has) return null;
      const key = itemId === "water" ? "R" : "F";
      return m ? `${label}이 낮아요! 위쪽 ${label} 게이지를 누르면 바로 ${itemId === "water" ? "마셔요" : "먹어요"}.` : `${label}이 낮아요! ${key} 키를 누르면 바로 ${itemId === "water" ? "마셔요" : "먹어요"}.`;
    }

    /** 상황별 안내(스프린트 1): 배고픔·목마름 35 이하 1.5초 → 먹고 마시는 법, 첫날 45초 → 밤 예고 + 모닥불 화살표 */
    updateSurvivalHints(dt) {
      if (this.isGameOver || this.escaped || !this.player) return;
      if (!this._hintCur && this._hintQueue?.length) this.flushGuideHints();
      const st = (this._survHint = this._survHint || { hunger: { t: 0, armed: true }, thirst: { t: 0, armed: true }, dusk: false });
      const gauges = [
        ["thirst", "water", "목마름"],
        ["hunger", "food", "배고픔"]
      ].sort((a, b) => this[a[0]] - this[b[0]]); // 더 낮은 쪽 먼저
      gauges.forEach(([g, itemId, label]) => {
        const s = st[g];
        const v = this[g];
        if (v > 60) s.armed = true; // 충분히 회복하면 다음에 다시 안내 가능
        if (!s.armed || v > 35) {
          s.t = 0;
          return;
        }
        s.t += dt;
        if (s.t < 1500) return;
        const msg = this.survivalHintText(itemId, label);
        if (!msg) return; // 먹을 것/마실 것이 없으면 안내하지 않음(기존 위험 경고만)
        s.armed = false;
        this.showGuideHint("surv_" + g, msg, 2, {
          valid: () => this[g] <= 60 && !!this.survivalHintText(itemId, label)
        });
      });
      // 첫날 해질녘 예고 (게임 시간 45초, 밤은 60초부터)
      if (!st.dusk && this.elapsed >= DAY_PHASE_SECONDS - 15 && this.elapsed < DAY_PHASE_SECONDS) {
        st.dusk = true;
        this.showGuideHint("dusk1", "곧 밤이 와요. 모닥불 쪽으로 이동하세요.", 3, {
          valid: () => this.elapsed < DAY_PHASE_SECONDS,
          onShow: () => {
            this._duskArrowUntil = this.time.now + 5000;
            this.time.delayedCall(5100, () => {
              this.duskArrow?.destroy();
              this.duskArrow = null;
            });
          }
        });
      }
      if (this.elapsed >= DAY_PHASE_SECONDS) st.dusk = true;
      // 모닥불 방향 화살표 (5초)
      const showArrow = this.time.now < (this._duskArrowUntil || 0);
      const fire = showArrow ? this.tutNearestPoint(this.fireSources || []) : null;
      if (fire) {
        if (!this.duskArrow) this.duskArrow = this.add.triangle(0, 0, 0, -12, 26, 0, 0, 12, 0xffe27a, 1).setStrokeStyle(3, 0x24132f).setDepth(960);
        const a = Phaser.Math.Angle.Between(this.player.x, this.player.y, fire.x, fire.y);
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, fire.x, fire.y);
        const r = Math.min(80, Math.max(0, d - 20));
        this.duskArrow
          .setVisible(d > 90)
          .setPosition(this.player.x + Math.cos(a) * r, this.player.y + Math.sin(a) * r)
          .setRotation(a);
      } else if (this.duskArrow) {
        this.duskArrow.destroy();
        this.duskArrow = null;
      }
    }

    /** 플레이 가이드(처음 실행 시 자동 + 왼쪽 위 버튼으로 언제든) */
    openGuide(first) {
      if (this.tutorialOverlayParts) return;
      this.tutorialBlocksPlay = true;
      if (this.physics?.world) this.physics.world.pause();
      if (this.player?.body) this.player.body.setVelocity(0, 0);

      // ── 플레이 가이드: PSD 패널 위에 6장의 그림 카드 ──
      const depth = 2800;
      const root = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(depth);
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.78).setInteractive();
      const panel = drawUiPanel(this, 880, 478, { lineY: -180 });
      const title = uiText(this, 0, -208, "플레이 가이드", 28, { stroke: "#2a0f45", strokeThickness: 6 }).setOrigin(0.5);
      try {
        const grd = title.context.createLinearGradient(0, 0, 0, title.height);
        grd.addColorStop(0.2, "#ffffff");
        grd.addColorStop(0.95, "#cdb8f5");
        title.setFill(grd);
      } catch {
        /* ignore */
      }
      root.add([dim, panel, title]);

      const mobile = !!this.isMobile;
      const cards = [
        { t: "이동", d: mobile ? "왼쪽 화면 아무 곳이나\n끌어서 움직여요." : "WASD 또는 방향키로\n움직여요.", icon: "keys" },
        { t: "공격 · 채집", d: mobile ? "공격 버튼을 누르고 있으면\n가까운 대상을 연속 공격!" : "무기를 들고 나무·바위·\n몬스터를 가까이서 클릭!", icon: "dIconStick" },
        { t: "생존 게이지", d: mobile ? "위쪽 게이지 아이콘을\n누르면 음식·물·약을\n바로 써요." : "위쪽 게이지 클릭 또는\nF·R·G 키로 음식·물·\n회복약을 바로 써요.", icon: "gauges" },
        { t: "모닥불 · 제작", d: "불 옆에서 도구·회복약·\n울타리·함정을 만들어요.", icon: "objFire" },
        { t: "슬롯 · 가방", d: "1~6으로 들고, 가득 차면\n가방(B)으로! 끌어서 정리해요.", icon: "dHudBag" },
        { t: "버섯 · 상점", d: mobile ? "버섯 옆에서 '사용'\n버튼 = 채집·체력 회복\n상점에선 골드로 구매!" : "버섯 옆에서 E 키\n= 채집·체력 회복\n상점에선 골드로 구매!", icon: "objMushroom1" }
      ];
      const cw = 262;
      const ch = 122;
      const gap = 16;
      const x0 = -(cw * 3 + gap * 2) / 2 + cw / 2;
      const y0 = -98;
      const cardObjs = [];
      cards.forEach((c, i) => {
        const cx = x0 + (i % 3) * (cw + gap);
        const cy = y0 + Math.floor(i / 3) * (ch + gap);
        const card = this.add.container(cx, cy);
        const g = this.add.graphics();
        g.fillStyle(0x000000, 0.32);
        g.fillRoundedRect(-cw / 2, -ch / 2, cw, ch, 14);
        g.lineStyle(1, 0xffffff, 0.14);
        g.strokeRoundedRect(-cw / 2 + 0.5, -ch / 2 + 0.5, cw - 1, ch - 1, 14);
        g.fillStyle(0xffffff, 0.06);
        g.fillCircle(-cw / 2 + 52, 0, 38);
        card.add(g);
        const ix = -cw / 2 + 52;
        const iy = 0;
        if (c.icon === "keys") {
          const kg = this.add.graphics();
          const key = (kx, ky, label) => {
            kg.fillStyle(0xffffff, 1);
            kg.fillRoundedRect(kx - 13, ky - 13 + 2, 26, 26, 6);
            kg.fillStyle(UI_PURPLE, 1);
            kg.fillRoundedRect(kx - 12, ky - 12, 24, 24, 6);
            card.add(uiText(this, kx, ky, label, 13).setOrigin(0.5));
          };
          card.add(kg);
          if (mobile) {
            kg.fillStyle(0xffffff, 0.18);
            kg.fillCircle(ix, iy, 30);
            kg.lineStyle(2, 0xffffff, 0.6);
            kg.strokeCircle(ix, iy, 30);
            kg.fillStyle(0xffffff, 0.75);
            kg.fillCircle(ix + 9, iy - 7, 13);
          } else {
            key(ix, iy - 15, "W");
            key(ix - 28, iy + 14, "A");
            key(ix, iy + 14, "S");
            key(ix + 28, iy + 14, "D");
          }
        } else if (c.icon === "gauges") {
          [["dGaugeHungerFill", "dGaugeHungerIcon", -26], ["dGaugeThirstFill", "dGaugeThirstIcon", 0], ["dGaugeHpFill", "dGaugeHpIcon", 26]].forEach(([f, ic, dx]) => {
            card.add(this.add.image(ix + dx, iy, f).setDisplaySize(34, 34));
            card.add(this.add.image(ix + dx, iy, ic).setDisplaySize(34, 34));
          });
        } else {
          const im = this.add.image(ix, iy, c.icon);
          const sc = Math.min(64 / im.width, 64 / im.height);
          im.setScale(sc);
          card.add(im);
        }
        card.add(uiText(this, -cw / 2 + 100, -ch / 2 + 16, c.t, 17).setOrigin(0, 0));
        card.add(this.add.rectangle(-cw / 2 + 100 + 70, -ch / 2 + 42, 140, 1, 0xffffff, 0.35));
        card.add(
          uiText(this, -cw / 2 + 100, -ch / 2 + 50, c.d, 12, { light: true, color: "#e4dcf5", lineSpacing: 5 }).setOrigin(0, 0)
        );
        card.setAlpha(0).setScale(0.92);
        this.tweens.add({ targets: card, alpha: 1, scale: 1, delay: 120 + i * 70, duration: 260, ease: "Back.easeOut" });
        cardObjs.push(card);
        root.add(card);
      });
      const tip = uiText(this, 0, 146, "DAY 20에 무슨 일이…? 맵의 쪽지를 모아 보세요 · 우클릭: 폭탄 투척 · 경험치 200이면 묘지 개방", 13, {
        light: true,
        color: "#d9cdef"
      }).setOrigin(0.5);
      root.add(tip);
      if (!first && !this.tutorialActive) {
        // 따라 하는 튜토리얼을 언제든 다시 (토스·다른 기기에서 기록이 넘어와 처음에 안 떴을 때도)
        root.add(
          makePillButton(this, 330, -208, 150, 32, "튜토리얼 다시 하기", {
            variant: "secondary",
            size: 13,
            onClick: () => {
              close();
              this.time.delayedCall(260, () => {
                this.tutPanel?.destroy();
                this.startTutorial();
              });
            }
          })
        );
      }

      const close = () => {
        if (!this.tutorialOverlayParts) return;
        try {
          localStorage.setItem(TUTORIAL_STORAGE_KEY, "1");
        } catch {
          /* ignore */
        }
        this.tutorialOverlayParts = null;
        this.input.keyboard?.off("keydown-ENTER", close);
        this.input.keyboard?.off("keydown-SPACE", close);
        this.input.keyboard?.off("keydown-ESC", close);
        this.tweens.add({
          targets: [root, btn],
          alpha: 0,
          duration: 200,
          onComplete: () => {
            root.destroy();
            btn.destroy();
            this.tutorialBlocksPlay = false;
            if (this.physics?.world) this.physics.world.resume();
            // 가이드를 닫을 때 누른 키가 일시정지·사용으로 이어지지 않게 소모
            [this.pauseKey, this.useItemKey].forEach((k) => k && Phaser.Input.Keyboard.JustDown(k));
          }
        });
      };
      const btn = makePillButton(this, GAME_W / 2 + (first ? 0 : 230), GAME_H / 2 + 194, first ? 250 : 200, 50, first ? "알겠어요 · 시작!" : "닫기", { size: 20, onClick: close })
        .setScrollFactor(0)
        .setDepth(depth + 5);
      if (!first) {
        // 가이드 → 몬스터 도감
        const bk = getBestiary();
        const bookBtn = makePillButton(this, GAME_W / 2 - 230, GAME_H / 2 + 194, 200, 50, `몬스터 도감 ${BESTIARY.filter((b) => bk[b.id]).length}/${BESTIARY.length}`, {
          variant: "secondary",
          size: 17,
          onClick: () => {
            close();
            this.time.delayedCall(230, () => this.openBestiary());
          }
        })
          .setScrollFactor(0)
          .setDepth(depth + 5);
        const ac = getAch();
        const achBtn = makePillButton(this, GAME_W / 2, GAME_H / 2 + 194, 200, 50, `업적 ${ACHIEVEMENTS.filter((x) => ac.done[x.id]).length}/${ACHIEVEMENTS.length}`, {
          variant: "secondary",
          size: 17,
          onClick: () => {
            close();
            this.time.delayedCall(230, () => this.openAchievements());
          }
        })
          .setScrollFactor(0)
          .setDepth(depth + 5);
        root.once("destroy", () => {
          bookBtn.destroy();
          achBtn.destroy();
        });
        this.tweens.add({ targets: [bookBtn, achBtn], alpha: { from: 0, to: 1 }, duration: 220 });
      }
      this.input.keyboard?.once("keydown-ENTER", close);
      this.input.keyboard?.once("keydown-SPACE", close);
      if (!first) this.input.keyboard?.once("keydown-ESC", close);
      root.setAlpha(0);
      this.tweens.add({ targets: root, alpha: 1, duration: 220 });
      this.tutorialOverlayParts = { root, btn };
    }

    setQuestHudVisible(v) {
      if (this.questHudBg) this.questHudBg.setVisible(v);
      if (this.lvBadge) this.lvBadge.c.setVisible(v);
      if (this.questHudLine) this.questHudLine.setVisible(v);
      [this.mainQuestBg, this.tMainTitle, this.tMainBody, this.tMainHint].forEach((o) => o && o.setVisible(v));
      (this.mmParts || []).forEach((o) => o && o.setVisible(v));
      if (this.tQuestTitle) this.tQuestTitle.setVisible(v);
      if (this.tQuestBody) this.tQuestBody.setVisible(v);
    }

    collectRunSavePayload() {
      return {
        characterId: this.characterId || "lala",
        maskLevel: this.maskLevel,
        elapsed: this.elapsed,
        hp: this.hp,
        hunger: this.hunger,
        thirst: this.thirst,
        playerX: this.player ? this.player.x : WORLD_W / 2,
        playerY: this.player ? this.player.y : FIELD_H / 2,
        equippedSlot: this.equippedSlot,
        inventory: serializeInventorySlots(this.inventory),
        bag: serializeInventorySlots(this.bag || []),
        questDayIndex: this.questDayIndex,
        questProgress: { ...this.questProgress },
        dailyQuestSet: (this.dailyQuestSet || []).map((q) => ({ id: q.id, label: q.label, target: q.target })),
        questDayCompleteRewarded: this.questDayCompleteRewarded,
        escaped: !!this.escaped,
        mainQuestIdx: this.mainQuestIdx || 0,
        mainQuestId: MAIN_QUESTS[this.mainQuestIdx || 0]?.id || "tool",
        mqFence: this._mqFenceMade || 0,
        mqTrap: this._mqTrapMade || 0,
        explored: this.explored ? btoa(String.fromCharCode.apply(null, Array.from(this.explored))) : null,
        runKills: this.runKills || 0,
        runGold: this.runGold || 0,
        runBosses: this.runBosses || 0,
        runNights: this.runNights || 0,
        runCrafts: this.runCrafts || 0,
        runStuns: this.runStuns || 0,
        runNewBook: this.runNewBook || [],
        runNewAch: this.runNewAch || [],
        runBuffs: { ...(this.runBuffs || {}) },
        runXp: this.runXp || 0,
        runCardLv: this.runCardLv || 0,
        weather: this.weather || null,
        peddlerBought: this.peddlerBought || null,
        peddlerBoughtDay: this._peddlerBoughtDay || null,
        revivesUsed: this.revivesUsed || 0,
        adReviveUsed: !!this.adReviveUsed
      };
    }

    saveRunToStorage() {
      // 게임오버·부활 선택 중·체력 0이면 저장하지 않아요 (쓰러진 상태가 저장되는 문제)
      if (this.isGameOver || this.reviveOpen || !(this.hp > 0)) return;
      persistRunSave(this.collectRunSavePayload());
    }

    createGameOverHud() {
      // ── 게임오버: 어두운 배경 + PSD 패널 + 랭크 + START 스타일 버튼 ──
      this.goOverlay = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(2100).setVisible(false);
      const goDim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.72);
      const goBg = drawUiPanel(this, 520, 400, { lineY: -96 });
      const goTitle = uiText(this, 0, -140, "GAME OVER", 46, { stroke: "#3b0d24", strokeThickness: 7 }).setOrigin(0.5);
      try {
        const grd = goTitle.context.createLinearGradient(0, 0, 0, goTitle.height);
        grd.addColorStop(0.2, "#ffe1ea");
        grd.addColorStop(0.95, "#ff6d93");
        goTitle.setFill(grd);
      } catch {
        /* ignore */
      }
      this.goSurvived = uiText(this, 0, -70, "", 17, { light: true, color: "#efe7ff" }).setOrigin(0.5);
      this.goRankTitle = uiText(this, 0, -26, "", 30, { stroke: "#140a22", strokeThickness: 6 }).setOrigin(0.5);
      this.goRankDetail = uiText(this, 0, 28, "", 15, { light: true, color: "#e8dcf5", align: "center", lineSpacing: 6 }).setOrigin(0.5);
      this.goOverlay.add([goDim, goBg, goTitle, this.goSurvived, this.goRankTitle, this.goRankDetail]);

      const by = GAME_H / 2 + 110;
      const bw = 200;
      const bh = 52;
      this.goRestartHitGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - 112 - bw / 2, by - bh / 2, bw, bh);
      this.goMenuHitGeom = new Phaser.Geom.Rectangle(GAME_W / 2 + 112 - bw / 2, by - bh / 2, bw, bh);
      this.goRestartBtn = makePillButton(this, GAME_W / 2 - 112, by, bw - 6, bh - 6, "다시 하기", { size: 20 })
        .setScrollFactor(0)
        .setDepth(2101)
        .setVisible(false);
      this.goRestartText = this.goRestartBtn.btnText;
      this.goMenuBtn = makePillButton(this, GAME_W / 2 + 112, by, bw - 6, bh - 6, "마스크 선택", { variant: "secondary", size: 19 })
        .setScrollFactor(0)
        .setDepth(2101)
        .setVisible(false);
      this.goMenuText = this.goMenuBtn.btnText;
      // 결과 공유 버튼 (DAY 몇까지 버텼는지)
      const sy = by + 50;
      this.goShareHitGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - 90, sy - 20, 180, 40);
      this.goShareBtn = makePillButton(this, GAME_W / 2, sy, 170, 36, "📤 결과 공유하기", { variant: "secondary", size: 15 })
        .setScrollFactor(0)
        .setDepth(2101)
        .setVisible(false);
      this.goShareText = this.goShareBtn.btnText;
    }

    shareGameOver() {
      if (this._sharing) return;
      this._sharing = true;
      const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
      const rank = getDayRankInfo(day);
      const who = this.characterId === "hyunsu" ? "현수" : "라라";
      const text = `🌙 남겨진 아이들 — ${who}와 함께 DAY ${day}까지 버텼어요! 랭크 ${rank.code} 「${rank.title}」\n나보다 오래 살아남을 수 있어요?`;
      shareResultText(text).then((r) => {
        this._sharing = false;
        if (r === "copied") this.flashInfo("공유 문구를 복사했어요. 친구에게 붙여 넣어 보내세요!");
        else if (r === "fail") this.flashInfo("이 기기에서는 공유를 쓸 수 없어요.");
      });
    }

    /** 화면 위쪽 가운데: 탈출 목표 · 다음 보스 */
    createGoalHud() {
      this.goalBg = this.add.graphics().setScrollFactor(0).setDepth(1040);
      this.tGoal = uiText(this, GAME_W / 2, 96, "", 12, { color: "#f4ecff" }).setOrigin(0.5).setScrollFactor(0).setDepth(1041);
      this.ui?.add([this.goalBg, this.tGoal]);
      this.updateGoalHud();
    }

    /** 상단 목표 문구는 없애고, 발광나방이 오기 전날에만 알림 한 번 */
    updateGoalHud() {
      if (this.tGoal) this.tGoal.setVisible(false);
      if (this.goalBg) this.goalBg.setVisible(false);
      if (this.escaped || this.isGameOver || !this.player) return;
      const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
      if (this._bossWarnDay === day) return;
      this._bossWarnDay = day;
      // 발광나방이 오는 날: 아침에 경고음 + 보스 등장 예고
      if ((day === FINAL_BOSS_DAY || BOSS_DAYS.includes(day)) && !this.isMoonNight(day)) this.time.delayedCall(4200, () => this.showBossWarning(day === FINAL_BOSS_DAY, "day"));
      const tomorrow = day + 1;
      if (tomorrow === FINAL_BOSS_DAY) this.showZoneBanner("내일 밤, 발광나방 여왕이 옵니다!", `DAY ${FINAL_BOSS_DAY} 나이트 습격 · 무기와 체력을 준비하세요`);
      else if (this.isMoonNight(tomorrow)) this.time.delayedCall(2600, () => this.showZoneBanner("내일 밤은 만월!", "습격이 쉬어가고, 보따리장수 유령이 스페셜 물건을 팔러 와요"));
      else if (BOSS_DAYS.includes(tomorrow)) this.showZoneBanner("내일 밤, 발광나방이 옵니다!", `DAY ${tomorrow} 나이트 습격 · 무기와 체력을 준비하세요`);
    }

    /** 나이트 습격: 그날 편성대로 발광벌레 무리가 몇 차례에 나눠 몰려옴, 아침 전에 전부 잡으면 보상 */
    startNightWave() {
      if (this.isGameOver || this.escaped || this.waveActive) return;
      if (!this.getCycleInfo().isNight) return;
      const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
      const plan = nightRaidPlan(day);
      const mul = this.nightEvent === "blood" ? 1.5 : 1;
      const n1 = Math.round(plan[0] * mul);
      const n2 = Math.round(plan[1] * mul);
      // 섞어서 한 무리에 최대 8마리씩, 6초 간격으로
      const keys = [];
      for (let i = 0; i < n1; i++) keys.push("glow1");
      for (let i = 0; i < n2; i++) keys.push("glow2");
      Phaser.Utils.Array.Shuffle(keys);
      const groups = [];
      for (let i = 0; i < keys.length; i += 8) groups.push(keys.slice(i, i + 8));
      this.waveMonsters = [];
      this.waveTimers = [];
      this.waveActive = true;
      this.waveTotal = keys.length;
      this.waveLeft = keys.length;
      this.waveDay = day;
      groups.forEach((g, gi) => {
        const run = () => {
          if (!this.waveActive || this.isGameOver) return;
          this.spawnRaidGroup(g, day, gi === 0);
        };
        if (gi === 0) run();
        else this.waveTimers.push(this.time.delayedCall(gi * 6000, run));
      });
      this.updateWaveHud();
    }

    pickRaidDir() {
      const dirs = [
        { a: -Math.PI / 2, name: "북쪽" },
        { a: Math.PI / 2, name: "남쪽" },
        { a: Math.PI, name: "서쪽" },
        { a: 0, name: "동쪽" }
      ];
      // 맵 끝이나 다른 구역으로 넘어가지 않는 방향만
      const ok = dirs.filter((d) => {
        const x = this.player.x + Math.cos(d.a) * 560;
        const y = this.player.y + Math.sin(d.a) * 560;
        return x > 100 && x < WORLD_W - 100 && y > 100 && y < WORLD_H - 100 && inGraveyard(y) === inGraveyard(this.player.y) && !inShopArea(x, y, 100);
      });
      return Phaser.Utils.Array.GetRandom(ok.length ? ok : dirs);
    }

    spawnRaidGroup(keys, day, first) {
      const dir = this.pickRaidDir();
      const easy = this.maskLevel <= 1;
      const perp = dir.a + Math.PI / 2;
      const count = keys.length;
      keys.forEach((key, i) => {
        const spread = (i - (count - 1) / 2) * 50;
        const dist0 = 560 + Math.random() * 120;
        const x = Phaser.Math.Clamp(this.player.x + Math.cos(dir.a) * dist0 + Math.cos(perp) * spread, 60, WORLD_W - 60);
        let y = Phaser.Math.Clamp(this.player.y + Math.sin(dir.a) * dist0 + Math.sin(perp) * spread, 60, WORLD_H - 60);
        if (inGraveyard(this.player.y) !== inGraveyard(y)) y = this.player.y;
        const sp = this.spawnMonsterEntity({ ...glowBugStats(key, day, easy), x, y, noAlert: true }, false);
        if (!sp) {
          this.waveLeft = Math.max(0, this.waveLeft - 1);
          this.waveTotal = Math.max(0, this.waveTotal - 1);
          return;
        }
        sp.setData("wave", true);
        sp.setAlpha(0);
        this.tweens.add({ targets: sp, alpha: 1, duration: 500, delay: i * 60 });
        this.waveMonsters.push(sp);
      });
      this.showWaveWarning(dir, first);
      this.updateWaveHud();
    }

    showWaveWarning(dir, first = true) {
      playSfx(this, "sfxMonsterHurt2", 0.5);
      this.cameras.main.shake(260, 0.003);
      if (first) this.showZoneBanner(`나이트 습격 · DAY ${this.waveDay || 1}`, `발광벌레 ${this.waveTotal}마리 · 아침 전에 모두 물리치면 보상!`);
      this.flashInfo(first ? `${dir.name}에서 발광벌레 무리가 몰려와요!` : `${dir.name}에서 발광벌레가 더 몰려와요!`);
      // 화면 가장자리 붉은 화살표
      const cx = GAME_W / 2 + Math.cos(dir.a) * (GAME_W / 2 - 70);
      const cy = GAME_H / 2 + Math.sin(dir.a) * (GAME_H / 2 - 70);
      const arrow = this.add.triangle(cx, cy, 0, -22, 40, 0, 0, 22, 0xff3b5c, 0.95).setStrokeStyle(3, 0xffffff).setScrollFactor(0).setDepth(1650).setRotation(dir.a);
      const glow = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0xff1e3c, 0).setScrollFactor(0).setDepth(1640);
      this.tweens.add({ targets: arrow, alpha: { from: 1, to: 0.2 }, yoyo: true, repeat: 5, duration: 250, onComplete: () => arrow.destroy() });
      this.tweens.add({ targets: glow, alpha: { from: 0.18, to: 0 }, duration: 900, onComplete: () => glow.destroy() });
    }

    updateWaveHud() {
      if (!this.tWave) {
        this.waveBg = this.add.graphics().setScrollFactor(0).setDepth(1040);
        this.tWave = uiText(this, GAME_W / 2, 122, "", 13, { color: "#ffd0d8" }).setOrigin(0.5).setScrollFactor(0).setDepth(1041);
        this.ui?.add([this.waveBg, this.tWave]);
      }
      const show = !!this.waveActive;
      this.tWave.setVisible(show);
      this.waveBg.setVisible(show);
      if (!show) return;
      this.tWave.setText(`나이트 습격 · 남은 발광벌레 ${this.waveLeft}/${this.waveTotal}`);
      const w = this.tWave.width + 24;
      this.waveBg.clear();
      this.waveBg.fillStyle(0x5a0a1e, 0.75);
      this.waveBg.fillRoundedRect(GAME_W / 2 - w / 2, 122 - 12, w, 24, 12);
      this.waveBg.lineStyle(1.5, 0xff6d87, 0.8);
      this.waveBg.strokeRoundedRect(GAME_W / 2 - w / 2, 122 - 12, w, 24, 12);
    }

    onWaveMonsterKilled() {
      if (!this.waveActive) return;
      this.waveLeft = Math.max(0, this.waveLeft - 1);
      this.updateWaveHud();
      if (this.waveLeft > 0) return;
      const bonus = 20 + (this.waveDay || 1) * 4;
      this.waveActive = false;
      this.updateWaveHud();
      this.showZoneBanner("나이트 습격 격퇴!", `보상 +${bonus} G · 보석 +2 · 경험치 +${10 + (this.waveDay || 1)}`);
      this.grantGold(bonus, this.player.x, this.player.y - 70);
      this.grantGems(2, this.player.x + 30, this.player.y - 80);
      this.grantXp(10 + (this.waveDay || 1), this.player.x, this.player.y - 40);
      playSfx(this, "sfxBuy", 0.5);
    }

    /** 아침이 되면 남은 습격 무리는 흩어짐 */
    endNightWave(dawn) {
      if (!this.waveActive) return;
      this.waveActive = false;
      (this.waveTimers || []).forEach((t) => t?.remove(false));
      this.waveTimers = [];
      (this.waveMonsters || []).forEach((m) => {
        if (!m || !m.active || m.getData("monster")?.dying) return;
        m.disableBody?.(true, false);
        this.tweens.add({
          targets: m,
          alpha: 0,
          duration: 700,
          onComplete: () => {
            m.getData("hpBar")?.destroy();
            m.destroy();
          }
        });
      });
      this.waveMonsters = [];
      this.updateWaveHud();
      if (dawn) this.time.delayedCall(1200, () => this.flashInfo("아침이 되자 발광벌레들이 흩어졌어요."));
    }

    /** 나이트 습격의 보스 발광나방: 플레이어 근처 화면 밖에서 등장 */
    spawnRaidBoss(final) {
      let pos = null;
      for (let i = 0; i < 30; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 380 + Math.random() * 120;
        const x = Phaser.Math.Clamp(this.player.x + Math.cos(a) * r, 120, WORLD_W - 120);
        const y = Phaser.Math.Clamp(this.player.y + Math.sin(a) * r, 120, WORLD_H - 120);
        if (!isReservedSpot(x, y, 60) && inGraveyard(y) === inGraveyard(this.player.y) && Math.abs(y - FENCE_Y) > 80) {
          pos = { x, y };
          break;
        }
      }
      if (!pos) pos = { x: Phaser.Math.Clamp(this.player.x - 420, 120, WORLD_W - 120), y: this.player.y };
      const easy = this.maskLevel <= 1;
      const count = 1;
      for (let i = 0; i < count; i++) {
        const sprite = this.spawnMonsterEntity(
          {
            key: i === 0 ? "boss_moth" : "bug2",
            level: 3,
            hp: (easy ? 85 : 115) * (final && i === 0 ? 1.8 : 1),
            atk: easy ? 10 : 15,
            speed: easy ? 48 : 56,
            x: pos.x + i * 90,
            y: pos.y + i * 40,
            noAlert: true
          },
          false
        );
        if (!sprite) continue;
        sprite.setData("raid", true);
        sprite.setData("stunsAtSpawn", this._stunCount || 0);
        // 보스 패턴: DAY 5 = 강타, DAY 10·15 = 강타 + 발광벌레 소환, DAY 19 여왕 = 강타 + 소환 + 검은 물 웅덩이
        const bossDay = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
        sprite.setData("bossDay", bossDay);
        sprite.setData("bossKind", final ? "final" : bossDay >= 10 ? "summon" : "slam");
        if (final && i === 0) {
          sprite.setData("final", true);
          sprite.setScale(sprite.scaleX * 1.25, sprite.scaleY * 1.25);
          sprite.setData("baseSX", sprite.scaleX);
          sprite.setData("baseSY", sprite.scaleY);
          sprite.setTint(0xffc8e6);
        }
      }
      this.showBossAlert(this.player.x, this.player.y - 40);
      this.cameras.main.shake(300, 0.004);
      this.showBossWarning(final, "night");
    }

    createEscapeHud() {
      this.ensureEndingAnims();
      const o = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(2150).setVisible(false);
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.72);
      // 보라 패널 (소스팩 엔딩 화면 구성 참고)
      const PW = 430;
      const PH = 548;
      const g = this.add.graphics();
      g.fillStyle(0x000000, 0.35);
      g.fillRoundedRect(-PW / 2 + 6, -PH / 2 + 10, PW, PH, 26);
      g.fillGradientStyle(0x3b1d78, 0x3b1d78, 0x170a32, 0x170a32, 1);
      g.fillRoundedRect(-PW / 2, -PH / 2, PW, PH, 26);
      g.lineStyle(3, 0xb48cff, 0.85);
      g.strokeRoundedRect(-PW / 2, -PH / 2, PW, PH, 26);
      // 별
      for (let i = 0; i < 26; i++) {
        g.fillStyle(0xffffff, Phaser.Math.FloatBetween(0.3, 0.9));
        g.fillCircle(Phaser.Math.Between(-PW / 2 + 16, PW / 2 - 16), Phaser.Math.Between(-PH / 2 + 14, -10), Phaser.Math.FloatBetween(0.8, 2));
      }
      o.add([dim, g]);
      // 일러스트: UFO + 빛줄기 + 빨려가는 두 사람
      const ufoArt = this.add.sprite(0, -130, "end_ufo", 8).setScale(0.9);
      const beamArt = this.add.sprite(0, -172, "end_beam", 6).setOrigin(0.5, 0).setScale(1.35, 0.92).setAlpha(0.85);
      const lalaArt = this.add.sprite(-72, -4, "end_lala", 3).setScale(0.55).setAngle(-12);
      const hyunArt = this.add.sprite(72, -20, "end_hyunsu", 3).setScale(0.58).setAngle(10);
      const partArt = this.add.sprite(0, -40, "end_particles", 0).setScale(1.1).setBlendMode(Phaser.BlendModes.ADD);
      this.escArt = { ufoArt, beamArt, lalaArt, hyunArt, partArt };
      o.add([beamArt, ufoArt, partArt, lalaArt, hyunArt]);
      // 타이틀
      const title = uiText(this, 0, 44, "ENDING · 납치", 46, { stroke: "#3a1470", strokeThickness: 8 }).setOrigin(0.5);
      try {
        const grd = title.context.createLinearGradient(0, 0, 0, title.height);
        grd.addColorStop(0.2, "#ffffff");
        grd.addColorStop(0.95, "#e6d6ff");
        title.setFill(grd);
      } catch {
        /* ignore */
      }
      // 부제 알약
      const subG = this.add.graphics();
      subG.fillStyle(0x1b0d3a, 0.9);
      subG.fillRoundedRect(-180, 76, 360, 34, 17);
      subG.lineStyle(2, 0xd9c6ff, 0.9);
      subG.strokeRoundedRect(-180, 76, 360, 34, 17);
      this.escSub = uiText(this, 0, 93, "", 14, { color: "#ffffff" }).setOrigin(0.5);
      // 보상 박스
      const rwG = this.add.graphics();
      rwG.fillStyle(0x140830, 0.85);
      rwG.fillRoundedRect(-180, 120, 360, 62, 14);
      rwG.lineStyle(2, 0x7d5cc8, 0.8);
      rwG.strokeRoundedRect(-180, 120, 360, 62, 14);
      const rwT = uiText(this, 0, 129, "획득 보상", 13, { color: "#e8dcff" }).setOrigin(0.5);
      const coin = this.add.image(-118, 160, "dCoin").setDisplaySize(26, 26);
      const goldT = uiText(this, -98, 160, `+${ESCAPE_REWARD}G`, 20, { color: "#ffffff" }).setOrigin(0, 0.5);
      const gem = this.add.image(46, 160, "dGem").setDisplaySize(24, 24);
      const gemT = uiText(this, 66, 160, "+30", 20, { color: "#ffffff" }).setOrigin(0, 0.5);
      // 납치된 횟수
      const abG = this.add.graphics();
      abG.fillStyle(0x0e1a3a, 0.9);
      abG.fillRoundedRect(-180, 190, 360, 36, 18);
      abG.lineStyle(2, 0x5fd0ff, 0.8);
      abG.strokeRoundedRect(-180, 190, 360, 36, 18);
      const alienIc = this.add.sprite(-152, 207, "end_alien", 4).setScale(0.13);
      const abT = uiText(this, -126, 208, "납치된 횟수", 15, { color: "#ffffff" }).setOrigin(0, 0.5);
      this.escCount = uiText(this, 160, 208, "", 17, { color: "#ffffff" }).setOrigin(1, 0.5);
      this.escStats = uiText(this, 0, -PH / 2 + 14, "", 11, { light: true, color: "#cbb8f0" }).setOrigin(0.5, 0).setVisible(false);
      title.setVisible(false);
      // 말풍선: 라라 "아악!!", 현수 "살려줘!!"
      const bubble = (bx, by, text, tailX, tailY, col) => {
        const t = uiText(this, 0, 0, text, 17, { color: "#2a1446" }).setOrigin(0.5);
        const w = t.width + 24;
        const h = 34;
        const bg = this.add.graphics();
        bg.fillStyle(0x000000, 0.25);
        bg.fillRoundedRect(-w / 2 + 2, -h / 2 + 3, w, h, 16);
        bg.fillStyle(0xffffff, 1);
        bg.fillTriangle(tailX - 7, h / 2 - 2, tailX + 7, h / 2 - 2, tailX + tailY * 0.35, h / 2 + tailY);
        bg.fillRoundedRect(-w / 2, -h / 2, w, h, 16);
        bg.lineStyle(2.5, col, 1);
        bg.strokeRoundedRect(-w / 2, -h / 2, w, h, 16);
        const c = this.add.container(bx, by, [bg, t]);
        return c;
      };
      const bubL = bubble(-148, -92, "아악!!", 22, 14, 0x4fb0ff);
      const bubH = bubble(150, -108, "살려줘!!", -24, 14, 0xff6a5a);
      this.escBubbles = [bubL, bubH];
      o.add([bubL, bubH]);
      o.add([title, subG, this.escSub, rwG, rwT, coin, goldT, gem, gemT, abG, alienIc, abT, this.escCount, this.escStats]);
      // 버튼: 보라 '다시 도전' / 하늘색 '마스크 선택'
      const by = 250;
      const bw = 176;
      const bh = 48;
      const mkBtn = (x, label, top, bot, edge) => {
        const c = this.add.container(x, by);
        const bg = this.add.graphics();
        bg.fillStyle(0xffffff, 1);
        bg.fillRoundedRect(-bw / 2 - 2, -bh / 2 - 2, bw + 4, bh + 4, 16);
        bg.fillGradientStyle(top, top, bot, bot, 1);
        bg.fillRoundedRect(-bw / 2 + 2, -bh / 2 + 2, bw - 4, bh - 4, 13);
        bg.fillStyle(0xffffff, 0.22);
        bg.fillRoundedRect(-bw / 2 + 10, -bh / 2 + 5, bw - 20, 12, 6);
        c.add([bg, uiText(this, 0, 1, label, 19, { stroke: edge, strokeThickness: 4 }).setOrigin(0.5)]);
        return c;
      };
      const resBtn = mkBtn(0, "결과 보기 ▶", 0xffd36b, 0xf09a1f, "#7a3d00");
      o.add(resBtn);
      this.escResBtn = resBtn;
      o.list.forEach((ch) => {
        ch.setScrollFactor?.(0);
        ch.list?.forEach((cc) => cc.setScrollFactor?.(0));
      });
      this.escResultGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - bw / 2, GAME_H / 2 + by - bh / 2, bw, bh);
      this.escPage = 0;
      this.escOverlay = o;
    }

    triggerEscape() {
      if (this.escaped) return;
      this.escaped = true;
      this.achUnlock("escape");
      this.isEscapeOpen = true;
      if (this.isShopOpen) this.closeShop();
      if (this.isNoteOpen) this.closeNote();
      if (this.bagOpen) this.toggleBag(false);
      this.player.body.setVelocity(0, 0);
      clearRunSave(this.characterId, this.maskLevel);
      // 무결점 엔딩은 외계인을 따돌리고 달려서 도망침, 나머지는 납치
      this.runaway = (this.runStuns || 0) === 0;
      this.submitLeaderboard(FINAL_BOSS_DAY + 1);
      if (this.runaway) this.playUfoRunaway(() => this.showAbductionEnding());
      else this.playUfoAbduction(() => this.showAbductionEnding());
    }

    /** 무결점 엔딩 장면: UFO가 내려와 빛을 쏘지만, 아이는 먼저 알아채고 달려서 도망친다 */
    playUfoRunaway(done) {
      this.ensureEndingAnims();
      const cam = this.cameras.main;
      const px = this.player.x;
      const py = this.player.y;
      const cid = (this.characterId || "lala") === "hyunsu" ? "hyunsu" : "lala";
      const shade = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x10062a, 0).setScrollFactor(0).setDepth(1500);
      this.tweens.add({ targets: shade, alpha: 0.38, duration: 1200 });
      this.flashInfo("…하늘이 이상해요. 무언가가 내려오고 있어요!");
      cam.shake(1400, 0.002);
      cam.stopFollow();
      cam.pan(px + 120, py - 120, 1400, "Sine.easeInOut");
      playSfx(this, "sfxUfo", 0.55);
      const hoverY = py - 205;
      const ufo = this.add.sprite(px, py - 700, "end_ufo", 0).setDepth(992).setScale(0.8);
      this.tweens.add({ targets: ufo, y: hoverY, duration: 2200, ease: "Sine.easeOut" });
      this.tweens.add({ targets: ufo, angle: { from: -3, to: 3 }, duration: 700, yoyo: true, repeat: 6, ease: "Sine.easeInOut" });
      const feetY = py + 50;
      // 처음엔 놀라는 모습
      const kid = this.add.sprite(px, feetY, `end_${cid}`, 0).setOrigin(0.5, 0.86).setDepth(991).setScale(0.62);
      kid.play(cid === "lala" ? "endLalaShock" : "endHyunsuShock");
      this.player.setVisible(false);
      if (this.playerWeapon) this.playerWeapon.setVisible(false);
      this.monsters.getChildren().forEach((m) => {
        if (!m.active || Phaser.Math.Distance.Between(m.x, m.y, px, py) > 650) return;
        m.getData("hpBar")?.setVisible(false);
        const a = Phaser.Math.Angle.Between(px, py, m.x, m.y);
        this.tweens.add({ targets: m, x: m.x + Math.cos(a) * 320, y: m.y + Math.sin(a) * 180, alpha: 0, duration: 1500, delay: 700, ease: "Quad.easeIn" });
      });
      // 빛줄기가 내려오기 직전, "지금이야!" 하고 달려 나감
      this.time.delayedCall(1900, () => {
        const say = this.add.text(px, feetY - 150, "지금이야, 뛰어!", { fontFamily: UI_FONT, fontSize: "20px", color: "#ffffff", fontStyle: "bold", stroke: "#24132f", strokeThickness: 5 }).setOrigin(0.5).setDepth(996);
        this.tweens.add({ targets: say, y: say.y - 16, alpha: 0, delay: 700, duration: 500, onComplete: () => say.destroy() });
        const lv = Math.max(1, Math.min(cid === "hyunsu" ? 3 : 4, this.maskLevel || 1));
        const walkKey = charSheetKey(cid, "walk", "side", lv);
        kid.destroy();
        let runner;
        if (this.anims.exists(walkKey)) {
          // 플레이어 그림은 컨테이너 안(0,0)에 있으므로 월드 좌표 = 플레이어 위치
          runner = this.add.sprite(px, py + (this.playerBody?.y || 0), this.anims.get(walkKey).frames[0].textureKey, 0).setDepth(991);
          runner.setScale(this.playerBody?.scaleX || 0.4, this.playerBody?.scaleY || 0.4).setOrigin(this.playerBody?.originX ?? 0.5, this.playerBody?.originY ?? 0.5);
          runner.play({ key: walkKey, frameRate: 18, repeat: -1 });
        } else {
          runner = this.add.sprite(px, feetY, `end_${cid}`, 0).setOrigin(0.5, 0.86).setDepth(991).setScale(0.62);
        }
        this.tweens.add({ targets: runner, x: px + 760, duration: 2300, ease: "Quad.easeIn" });
        const dust = this.time.addEvent({
          delay: 110,
          repeat: 18,
          callback: () => {
            const d = this.add.circle(runner.x - 14, feetY - 4, Phaser.Math.Between(6, 11), 0xd8d0ea, 0.75).setDepth(990);
            this.tweens.add({ targets: d, x: d.x - 26, y: d.y - 8, alpha: 0, scale: 1.8, duration: 480, onComplete: () => d.destroy() });
          }
        });
        playSfx(this, "sfxStep", 0.5);
        // 빛줄기는 텅 빈 자리에 떨어짐
        this.time.delayedCall(500, () => {
          ufo.play("endUfoGlow");
          playSfx(this, "sfxBeam", 0.55);
          const ufoBottom = hoverY + 304 * 0.8 * 0.12;
          const span = feetY - ufoBottom;
          const bs = span / (304 * 0.65);
          const beam = this.add.sprite(px, ufoBottom - 304 * bs * 0.25, "end_beam", 0).setOrigin(0.5, 0).setScale(bs * 1.1, bs).setDepth(990).setAlpha(0.92);
          beam.play("endBeamOn");
          beam.once("animationcomplete", () => beam.play("endBeamLoop"));
          // 외계인 당황
          this.time.delayedCall(1300, () => {
            const q = this.add.text(px, hoverY - 70, "??", { fontFamily: UI_FONT, fontSize: "34px", color: "#d8ffb0", fontStyle: "bold", stroke: "#24132f", strokeThickness: 6 }).setOrigin(0.5).setDepth(996);
            this.tweens.add({ targets: q, scale: { from: 0.6, to: 1.15 }, duration: 260, yoyo: true, repeat: 2, onComplete: () => q.destroy() });
            this.tweens.add({ targets: ufo, x: ufo.x + 18, duration: 90, yoyo: true, repeat: 5 });
          });
          this.time.delayedCall(2700, () => {
            dust.remove();
            runner.destroy();
            beam.play("endBeamOff");
            beam.once("animationcomplete", () => beam.destroy());
            this.time.delayedCall(500, () => {
              playSfx(this, "sfxThrow", 0.6);
              this.tweens.add({
                targets: ufo,
                y: ufo.y - 620,
                scale: 0.15,
                duration: 800,
                ease: "Quad.easeIn",
                onComplete: () => {
                  ufo.destroy();
                  this.time.delayedCall(700, () => done && done());
                }
              });
            });
          });
        });
      });
    }

    /** 엔딩 애니메이션 등록 (한 번만) */
    ensureEndingAnims() {
      const mk = (key, tex, frames, rate, repeat) => {
        if (this.anims.exists(key) || !this.textures.exists(tex)) return;
        this.anims.create({ key, frames: this.anims.generateFrameNumbers(tex, { frames }), frameRate: rate, repeat });
      };
      mk("endUfoGlow", "end_ufo", [0, 1, 2, 3, 4], 6, 0);
      mk("endBeamOn", "end_beam", [0, 1, 2, 3, 4, 5, 6], 8, 0);
      mk("endBeamLoop", "end_beam", [5, 6], 5, -1);
      mk("endBeamOff", "end_beam", [7, 8], 6, 0);
      mk("endParticles", "end_particles", [0, 1, 2, 3, 4, 5, 6, 7, 8], 7, -1);
      mk("endLalaShock", "end_lala", [0, 1, 0, 1], 5, -1);
      mk("endLalaUp", "end_lala", [2, 3, 4, 5, 6, 7, 8], 5, 0);
      mk("endHyunsuShock", "end_hyunsu", [0, 1, 0, 1], 5, -1);
      mk("endHyunsuUp", "end_hyunsu", [2, 3, 4, 5, 6, 7, 8], 5, 0);
      mk("endAlien", "end_alien", [0, 1, 2, 3, 4, 5, 6, 7, 8], 6, -1);
    }

    /** DAY 20: 하늘에서 UFO가 내려와 초록 빛줄기를 쏘고 캐릭터를 빨아올림 (엔딩 소스팩 연출) */
    playUfoAbduction(done) {
      this.ensureEndingAnims();
      const cam = this.cameras.main;
      const px = this.player.x;
      const py = this.player.y;
      const cid = (this.characterId || "lala") === "hyunsu" ? "hyunsu" : "lala";
      const shade = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x10062a, 0).setScrollFactor(0).setDepth(1500);
      this.tweens.add({ targets: shade, alpha: 0.42, duration: 1200 });
      this.flashInfo("…하늘이 이상해요. 무언가가 내려오고 있어요!");
      cam.shake(1600, 0.002);
      cam.stopFollow();
      cam.pan(px, py - 150, 1400, "Sine.easeInOut");
      playSfx(this, "sfxUfo", 0.55);
      // ① UFO 하강
      const hoverY = py - 205;
      const ufo = this.add.sprite(px, py - 700, "end_ufo", 0).setDepth(992).setScale(0.8);
      this.tweens.add({ targets: ufo, y: hoverY, duration: 2200, ease: "Sine.easeOut" });
      this.tweens.add({ targets: ufo, angle: { from: -3, to: 3 }, duration: 700, yoyo: true, repeat: 6, ease: "Sine.easeInOut" });
      // 캐릭터: 놀란 애니메이션으로 교체
      const feetY = py + 50;
      const kid = this.add.sprite(px, feetY, `end_${cid}`, 0).setOrigin(0.5, 0.86).setDepth(991).setScale(0.62);
      kid.play(cid === "lala" ? "endLalaShock" : "endHyunsuShock");
      this.player.setVisible(false);
      if (this.playerWeapon) this.playerWeapon.setVisible(false);
      // 몬스터: 겁먹고 도망 (! 표시 후 흩어짐)
      this.monsters.getChildren().forEach((m) => {
        if (!m.active || Phaser.Math.Distance.Between(m.x, m.y, px, py) > 650) return;
        m.getData("hpBar")?.setVisible(false);
        const ex = this.add.text(m.x, m.y - m.displayHeight * 0.6, "!!", { fontFamily: UI_FONT, fontSize: "26px", color: "#ffe14a", fontStyle: "bold", stroke: "#24132f", strokeThickness: 5 }).setOrigin(0.5).setDepth(985);
        this.tweens.add({ targets: ex, y: ex.y - 18, duration: 300, yoyo: true, repeat: 1, onComplete: () => this.tweens.add({ targets: ex, alpha: 0, duration: 300, onComplete: () => ex.destroy() }) });
        const a = Phaser.Math.Angle.Between(px, py, m.x, m.y);
        this.tweens.add({ targets: m, x: m.x + Math.cos(a) * 320, y: m.y + Math.sin(a) * 180, alpha: 0, duration: 1500, delay: 700, ease: "Quad.easeIn" });
        // 먼지
        this.time.delayedCall(700, () => {
          for (let i = 0; i < 3; i++) {
            const d = this.add.circle(m.x + Phaser.Math.Between(-10, 10), m.y + 20, Phaser.Math.Between(6, 10), 0xd8d0ea, 0.7).setDepth(984);
            this.tweens.add({ targets: d, x: d.x - Math.cos(a) * 30, alpha: 0, scale: 1.8, duration: 500, delay: i * 120, onComplete: () => d.destroy() });
          }
        });
      });
      // ② 불빛 켜짐 → 빛줄기 조사
      this.time.delayedCall(2300, () => {
        ufo.play("endUfoGlow");
        playSfx(this, "sfxBeam", 0.6);
        const ufoBottom = hoverY + 304 * 0.8 * 0.12;
        // 빔 프레임: 원뿔 꼭대기 ≈ 프레임 y 0.25, 바닥 고리 ≈ 0.9 → 꼭대기를 UFO 바닥, 고리를 발밑에 맞춤
        const span = feetY - ufoBottom;
        const bs = span / (304 * 0.65);
        const beam = this.add.sprite(px, ufoBottom - 304 * bs * 0.25, "end_beam", 0).setOrigin(0.5, 0).setScale(bs * 1.1, bs).setDepth(990).setAlpha(0.92);
        beam.play("endBeamOn");
        beam.once("animationcomplete", () => beam.play("endBeamLoop"));
        const parts = this.add.sprite(px, feetY - 90, "end_particles", 0).setDepth(993).setScale(0.9).setBlendMode(Phaser.BlendModes.ADD);
        parts.play("endParticles");
        // 흡입 회오리: 초록 고리들이 캐릭터 주위를 돌며 위로
        const rings = this.time.addEvent({
          delay: 260,
          loop: true,
          callback: () => {
            const r = this.add.ellipse(kid.x, kid.y - 10, 110, 30, 0x000000, 0).setStrokeStyle(4, 0x9bff5a, 0.9).setDepth(994).setBlendMode(Phaser.BlendModes.ADD);
            this.tweens.add({ targets: r, y: kid.y - 120, scaleX: 0.55, scaleY: 0.55, alpha: 0, duration: 900, ease: "Sine.easeIn", onComplete: () => r.destroy() });
          }
        });
        // ③ 빨려 올라가기
        this.time.delayedCall(900, () => {
          kid.play(cid === "lala" ? "endLalaUp" : "endHyunsuUp");
          playSfx(this, "sfxBeam", 0.4);
          this.tweens.add({
            targets: [kid, parts],
            y: ufoBottom + 30,
            duration: 2300,
            ease: "Quad.easeIn"
          });
          this.tweens.add({ targets: kid, scale: 0.18, duration: 2300, ease: "Quad.easeIn" });
          this.time.delayedCall(2300, () => {
            kid.destroy();
            parts.destroy();
            rings.remove();
            beam.play("endBeamOff");
            beam.once("animationcomplete", () => beam.destroy());
            const fl = this.add.circle(px, ufoBottom, 40, 0xd8ffb0, 0.9).setDepth(995).setBlendMode(Phaser.BlendModes.ADD);
            this.tweens.add({ targets: fl, scale: 2.4, alpha: 0, duration: 380, onComplete: () => fl.destroy() });
            // UFO 휙 이탈
            this.time.delayedCall(600, () => {
              playSfx(this, "sfxThrow", 0.6);
              this.tweens.add({
                targets: ufo,
                x: ufo.x + 900,
                y: ufo.y - 560,
                scale: 0.12,
                angle: 20,
                duration: 750,
                ease: "Quad.easeIn",
                onComplete: () => {
                  ufo.destroy();
                  const st = this.add.star(GAME_W - 120, 80, 4, 4, 18, 0xd8ffb0).setScrollFactor(0).setDepth(1510);
                  this.tweens.add({ targets: st, scale: 2.2, alpha: 0, angle: 90, duration: 500, onComplete: () => st.destroy() });
                  this.time.delayedCall(900, () => done && done());
                }
              });
            });
          });
        });
      });
    }

    showAbductionEnding() {
      let escapes = 0;
      setGold(getGold() + ESCAPE_REWARD);
      setGems(getGems() + 30);
      if (this.tGem) this.tGem.setText(getGems().toLocaleString("en-US"));
      if (this.tTotalXp) this.tTotalXp.setText(getGold().toLocaleString("en-US"));
      try {
        escapes = parseInt(localStorage.getItem(ESCAPE_COUNT_KEY) || "0", 10) + 1;
        localStorage.setItem(ESCAPE_COUNT_KEY, String(escapes));
      } catch {
        /* ignore */
      }
      this.recordEscapeResult(escapes);
      const who = CHARACTER_INFO[this.characterId]?.name || "";
      this.escSub.setText(`${ESCAPE_DAY}일을 버텼지만… 찾아온 건 구조대가 아니었다`);
      this.escCount.setText(`${escapes}회`);
      if (this.runaway) this.setupRunawayPanel();
      this.escStats.setText(`${who} · 처치 ${this.runKills || 0}마리 · 모은 골드 ${(this.runGold || 0).toLocaleString("en-US")}G · To be continued…`);
      // 일러스트 애니메이션
      const A = this.escArt;
      if (A) {
        A.partArt.play("endParticles");
        this.tweens.add({ targets: A.ufoArt, y: A.ufoArt.y - 6, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        this.tweens.add({ targets: A.lalaArt, y: A.lalaArt.y - 14, angle: -4, duration: 1100, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        this.tweens.add({ targets: A.hyunArt, y: A.hyunArt.y - 12, angle: 16, duration: 1000, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        this.tweens.add({ targets: A.beamArt, alpha: { from: 0.7, to: 0.95 }, duration: 500, yoyo: true, repeat: -1 });
      }
      (this.escBubbles || []).forEach((b, i) => {
        if (!b.visible) return;
        b.setScale(0);
        this.tweens.add({ targets: b, scale: 1, duration: 260, delay: 450 + i * 220, ease: "Back.easeOut" });
        this.tweens.add({ targets: b, angle: { from: -3, to: 3 }, duration: 160 + i * 30, yoyo: true, repeat: -1, delay: 750 + i * 220 });
      });
      this.escOverlay.setVisible(true).setAlpha(0).setScale(0.9);
      this.tweens.add({ targets: this.escOverlay, alpha: 1, scale: 1, duration: 420, ease: "Back.easeOut" });
      playSfx(this, "sfxBeam", 0.4);
      this.cameras.main.flash(500, 210, 255, 180);
      // 별가루
      const colors = [0x9cffe8, 0xe8fff8, 0x7fd0ff, 0xb06bff, 0xffffff];
      for (let i = 0; i < 60; i++) {
        const c = this.add
          .rectangle(Phaser.Math.Between(0, GAME_W), -20, Phaser.Math.Between(6, 10), Phaser.Math.Between(10, 16), Phaser.Utils.Array.GetRandom(colors))
          .setScrollFactor(0)
          .setDepth(2160)
          .setAngle(Phaser.Math.Between(0, 360));
        this.tweens.add({
          targets: c,
          y: GAME_H + 30,
          x: c.x + Phaser.Math.Between(-80, 80),
          angle: c.angle + Phaser.Math.Between(180, 720),
          duration: Phaser.Math.Between(1800, 3200),
          delay: Phaser.Math.Between(0, 900),
          onComplete: () => c.destroy()
        });
      }
      this.updateGoalHud();
    }

    /** 무결점 엔딩: 엔딩 카드를 '도주' 버전으로 (빈 빛줄기 + 달려가는 아이 + 도망친 횟수) */
    setupRunawayPanel() {
      const o = this.escOverlay;
      const A = this.escArt;
      if (!o || !A) return;
      A.lalaArt.setVisible(false);
      A.hyunArt.setVisible(false);
      (this.escBubbles || []).forEach((b) => b.setVisible(false));
      A.beamArt.setAlpha(0.55);
      const title = o.list.find((c) => c.type === "Text" && c.text === "ENDING · 납치");
      title?.setText("ENDING · 도주");
      this.escSub.setText("외계인이 찾아왔지만… 이번엔 달려서 도망쳤다!");
      const lbl = o.list.find((c) => c.type === "Text" && c.text === "납치된 횟수");
      lbl?.setText("도망친 횟수");
      let runs = 1;
      try {
        runs = parseInt(localStorage.getItem("lastChildren_runaways") || "0", 10) + 1;
        localStorage.setItem("lastChildren_runaways", String(runs));
      } catch {
        /* ignore */
      }
      this.escCount.setText(`${runs}회`);
      // 달려가는 아이
      const cid = this.characterId === "hyunsu" ? "hyunsu" : "lala";
      const lv = Math.max(1, Math.min(cid === "hyunsu" ? 3 : 4, this.maskLevel || 1));
      const walkKey = charSheetKey(cid, "walk", "side", lv);
      let kid;
      if (this.anims.exists(walkKey)) {
        kid = this.add.sprite(70, -20, this.anims.get(walkKey).frames[0].textureKey, 0).setScale(0.5);
        kid.play({ key: walkKey, frameRate: 16, repeat: -1 });
      } else {
        kid = this.add.sprite(70, -20, `end_${cid}`, 0).setScale(0.5);
      }
      kid.setScrollFactor(0);
      o.add(kid);
      this.tweens.add({ targets: kid, x: 110, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      this.escRunDust = this.time.addEvent({
        delay: 160,
        loop: true,
        callback: () => {
          if (!o.visible || !kid.active) return;
          const d = this.add.circle(kid.x - 34, 40, Phaser.Math.Between(5, 9), 0xe6dcff, 0.7).setScrollFactor(0);
          o.add(d);
          this.tweens.add({ targets: d, x: d.x - 30, y: d.y - 6, alpha: 0, scale: 1.7, duration: 520, onComplete: () => d.destroy() });
        }
      });
      // 말풍선
      const t = uiText(this, 0, 0, "휴, 살았다!", 16, { color: "#2a1446" }).setOrigin(0.5);
      const w = t.width + 24;
      const bg = this.add.graphics();
      bg.fillStyle(0xffffff, 1);
      bg.fillTriangle(-8, 15, 8, 15, -4, 28);
      bg.fillRoundedRect(-w / 2, -17, w, 34, 16);
      bg.lineStyle(2.5, 0x4fb0ff, 1);
      bg.strokeRoundedRect(-w / 2, -17, w, 34, 16);
      const bub = this.add.container(120, -110, [bg, t]);
      bub.list.forEach((c) => c.setScrollFactor(0));
      bub.setScrollFactor(0);
      o.add(bub);
      this.tweens.add({ targets: bub, angle: { from: -3, to: 3 }, duration: 220, yoyo: true, repeat: -1 });
      // 당황한 UFO
      const q = uiText(this, 0, -205, "??", 26, { color: "#d8ffb0", stroke: "#24132f", strokeThickness: 5 }).setOrigin(0.5).setScrollFactor(0);
      o.add(q);
      this.tweens.add({ targets: q, scale: { from: 0.85, to: 1.15 }, duration: 380, yoyo: true, repeat: -1 });
    }

    /** 탈출 결과 기록: 엔딩 종류·캐릭터별 탈출 횟수·최다 처치 */
    recordEscapeResult(escapes) {
      if (this.escResult) return this.escResult;
      const cid = this.characterId === "hyunsu" ? "hyunsu" : "lala";
      const book = getBestiary();
      const r = {
        cid,
        kills: this.runKills || 0,
        gold: this.runGold || 0,
        bosses: this.runBosses || 0,
        nights: this.runNights || 0,
        crafts: this.runCrafts || 0,
        stuns: this.runStuns || 0,
        bookAll: BESTIARY.every((b) => book[b.id]),
        bookCount: BESTIARY.filter((b) => book[b.id]).length,
        escapes
      };
      const ending = ENDINGS.find((e) => e.cond(r)) || ENDINGS[ENDINGS.length - 1];
      const seen = readJsonKey(ENDINGS_KEY);
      r.ending = ending;
      r.endingNew = !seen[ending.id];
      seen[ending.id] = (seen[ending.id] || 0) + 1;
      writeJsonKey(ENDINGS_KEY, seen);
      r.endingsSeen = seen;
      const byChar = readJsonKey(ESCAPE_BY_CHAR_KEY);
      byChar[cid] = (byChar[cid] || 0) + 1;
      writeJsonKey(ESCAPE_BY_CHAR_KEY, byChar);
      r.byChar = byChar;
      let best = 0;
      try {
        best = parseInt(localStorage.getItem(ESCAPE_BEST_KILLS_KEY) || "0", 10) || 0;
        if (r.kills > best) localStorage.setItem(ESCAPE_BEST_KILLS_KEY, String(r.kills));
      } catch {
        /* ignore */
      }
      recordBestKillsAny(r.kills);
      r.killRecord = r.kills > best && best > 0;
      r.bestKills = Math.max(best, r.kills);
      this.escResult = r;
      return r;
    }

    /** 엔딩 2페이지: 이번 판 결과 화면 (칭호 · 기록 · 도감 · 업적 · 엔딩 수집) */
    showEscapeResult() {
      if (this.escPage === 1) return;
      this.escPage = 1;
      const r = this.escResult || this.recordEscapeResult(0);
      playSfx(this, "sfxTitle", 0.5);
      this.tweens.add({ targets: this.escOverlay, alpha: 0, scale: 0.96, duration: 220, onComplete: () => this.escOverlay.setVisible(false) });
      const depth = 2170;
      const root = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(depth);
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.8);
      const PW = 820;
      const PH = 506;
      const g = this.add.graphics();
      g.fillStyle(0x000000, 0.35);
      g.fillRoundedRect(-PW / 2 + 6, -PH / 2 + 10, PW, PH, 26);
      g.fillGradientStyle(0x3b1d78, 0x3b1d78, 0x150930, 0x150930, 1);
      g.fillRoundedRect(-PW / 2, -PH / 2, PW, PH, 26);
      g.lineStyle(3, 0xb48cff, 0.85);
      g.strokeRoundedRect(-PW / 2, -PH / 2, PW, PH, 26);
      for (let i = 0; i < 34; i++) {
        g.fillStyle(0xffffff, Phaser.Math.FloatBetween(0.25, 0.8));
        g.fillCircle(Phaser.Math.Between(-PW / 2 + 16, PW / 2 - 16), Phaser.Math.Between(-PH / 2 + 12, -PH / 2 + 110), Phaser.Math.FloatBetween(0.7, 1.8));
      }
      root.add([dim, g]);
      const card = (x, y, w, h, edge) => {
        const c = this.add.graphics();
        c.fillStyle(0x12072a, 0.82);
        c.fillRoundedRect(x - w / 2, y - h / 2, w, h, 16);
        c.lineStyle(2, edge ?? 0x7d5cc8, 0.75);
        c.strokeRoundedRect(x - w / 2, y - h / 2, w, h, 16);
        root.add(c);
      };
      const T = (x, y, str, size, opts) => {
        const t = uiText(this, x, y, str, size, opts || {});
        root.add(t);
        return t;
      };
      const newTag = (x, y, size = 11) => {
        const c = this.add.container(x, y);
        const t = uiText(this, 0, 0, "NEW", size, { color: "#ffffff" }).setOrigin(0.5);
        const w = t.width + 10;
        const h = t.height + 2;
        const bg = this.add.graphics();
        bg.fillStyle(0xff4f8a, 1);
        bg.fillRoundedRect(-w / 2, -h / 2, w, h, h / 2);
        c.add([bg, t]);
        root.add(c);
        return c;
      };
      T(0, -PH / 2 + 30, "탈출 기록", 30, { stroke: "#2a0f45", strokeThickness: 6 }).setOrigin(0.5);
      // 엔딩 이름
      const en = r.ending;
      const enCol = Phaser.Display.Color.HexStringToColor(en.color).color;
      const eg = this.add.graphics();
      eg.fillStyle(0x1b0d3a, 0.95);
      eg.fillRoundedRect(-170, -192, 340, 38, 19);
      eg.lineStyle(2.5, enCol, 1);
      eg.strokeRoundedRect(-170, -192, 340, 38, 19);
      root.add(eg);
      T(0, -173, `✦ ${en.name} ✦`, 20, { color: en.color, stroke: "#1b0d3a", strokeThickness: 4 }).setOrigin(0.5);
      if (r.endingNew) {
        const nb = newTag(160, -192, 12);
        this.tweens.add({ targets: nb, scale: { from: 0.9, to: 1.12 }, duration: 420, yoyo: true, repeat: -1 });
      }
      T(0, -138, en.line[r.cid] || en.line.lala, 14, { light: true, color: "#e4dcf5" }).setOrigin(0.5);
      // 왼쪽: 칭호 카드
      const rank = getDayRankInfo(ESCAPE_DAY);
      card(-215, -38, 340, 150, 0xffd966);
      T(-215, -88, rank.code, 46, { color: rank.color, stroke: "#3a2200", strokeThickness: 7 }).setOrigin(0.5);
      T(-215, -46, `${rank.name} 칭호 「${rank.title}」`, 16, { color: "#fff3c4" }).setOrigin(0.5);
      const who = CHARACTER_INFO[r.cid]?.name || "";
      T(-215, -18, `${who} · 마스크 Lv${this.maskLevel || 1}`, 14, { light: true, color: "#e4dcf5" }).setOrigin(0.5);
      const bc = r.byChar || {};
      T(-215, 12, `총 탈출 ${r.escapes || 0}회  (${CHARACTER_INFO.lala?.name || "라라"} ${bc.lala || 0} · ${CHARACTER_INFO.hyunsu?.name || "현수"} ${bc.hyunsu || 0})`, 12, { light: true, color: "#cbb8f0" }).setOrigin(0.5);
      // 오른쪽: 이번 판 기록
      card(185, -38, 420, 150);
      T(185, -101, "이번 판 기록", 14, { color: "#e8dcff" }).setOrigin(0.5);
      const stats = [
        ["처치", `${r.kills.toLocaleString("en-US")}마리`, r.killRecord ? "최고 기록!" : `최고 ${r.bestKills.toLocaleString("en-US")}`],
        ["보스 처치", `${r.bosses}마리`],
        ["모은 골드", `${r.gold.toLocaleString("en-US")}G`],
        ["특별한 밤", `${r.nights}번`],
        ["제작", `${r.crafts}번`],
        ["기절", `${r.stuns}번`, r.stuns === 0 ? "무결점!" : ""]
      ];
      stats.forEach((st, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = 185 - 200 + 18 + col * 205;
        const y = -70 + row * 34;
        T(x, y, st[0], 13, { light: true, color: "#bfaee6" }).setOrigin(0, 0.5);
        T(x + 180, y, st[1], 16, { color: "#ffffff" }).setOrigin(1, 0.5);
        if (st[2]) T(x + 180, y + 14, st[2], 10, { light: true, color: st[2].endsWith("!") ? "#ffe27a" : "#9b8cc0" }).setOrigin(1, 0.5);
      });
      // 도감 줄
      const book = getBestiary();
      const found = BESTIARY.filter((b) => book[b.id]).length;
      card(0, 76, 780, 78);
      T(-372, 64, "몬스터 도감", 13, { light: true, color: "#bfaee6" }).setOrigin(0, 0.5);
      T(-372, 88, `${found}/${BESTIARY.length}`, 20, { color: found === BESTIARY.length ? "#ffe27a" : "#ffffff" }).setOrigin(0, 0.5);
      const newBook = new Set(this.runNewBook || []);
      BESTIARY.forEach((b, i) => {
        const x = -236 + i * 60;
        const has = !!book[b.id];
        if (this.textures.exists(b.tex)) {
          const im = this.add.image(x, 76, b.tex, b.frame);
          im.setScale(Math.min(48 / im.width, 48 / im.height) * (b.iconMul || 1));
          if (!has) im.setTintFill(0x1a1026).setAlpha(0.85);
          else if (b.tint) im.setTint(b.tint);
          root.add(im);
          if (has) {
            im.setScale(0);
            this.tweens.add({ targets: im, scale: Math.min(48 / im.width, 48 / im.height) * (b.iconMul || 1), delay: 300 + i * 70, duration: 260, ease: "Back.easeOut" });
          }
        }
        if (newBook.has(b.id)) newTag(x, 48, 10);
      });
      // 업적 + 엔딩 수집
      const ach = getAch();
      const achN = ACHIEVEMENTS.filter((a) => ach.done[a.id]).length;
      card(-195, 158, 390, 62);
      T(-380, 146, "업적", 13, { light: true, color: "#bfaee6" }).setOrigin(0, 0.5);
      T(-380, 170, `${achN}/${ACHIEVEMENTS.length}`, 20, { color: "#ffffff" }).setOrigin(0, 0.5);
      const newAch = (this.runNewAch || []).map((id) => ACHIEVEMENTS.find((a) => a.id === id)?.name).filter(Boolean);
      const achLine = newAch.length ? `이번 판 새 업적: ${newAch.slice(0, 3).join(", ")}${newAch.length > 3 ? ` 외 ${newAch.length - 3}개` : ""}` : "이번 판 새 업적 없음";
      T(-310, 158, achLine, 12, { light: true, color: newAch.length ? "#ffe27a" : "#9b8cc0", wordWrap: { width: 290 } }).setOrigin(0, 0.5);
      card(205, 158, 370, 62);
      const seen = r.endingsSeen || {};
      const seenN = ENDINGS.filter((e) => seen[e.id]).length;
      T(32, 146, "엔딩 수집", 13, { light: true, color: "#bfaee6" }).setOrigin(0, 0.5);
      T(32, 170, `${seenN}/${ENDINGS.length}`, 20, { color: seenN === ENDINGS.length ? "#ffe27a" : "#ffffff" }).setOrigin(0, 0.5);
      ENDINGS.forEach((e, i) => {
        const x = 136 + i * 66;
        const has = !!seen[e.id];
        const c = Phaser.Display.Color.HexStringToColor(e.color).color;
        const dot = this.add.graphics();
        dot.fillStyle(has ? c : 0x2a1d45, has ? 0.95 : 1);
        dot.fillCircle(x, 150, 10);
        dot.lineStyle(2, has ? 0xffffff : 0x4a3a6b, has ? 0.9 : 1);
        dot.strokeCircle(x, 150, 10);
        root.add(dot);
        T(x, 150, has ? "✓" : "?", 11, { color: has ? "#1b0d3a" : "#7a6f90" }).setOrigin(0.5);
        T(x, 173, has ? e.name.replace(" 엔딩", "") : "???", 11, { light: true, color: has ? e.color : "#7a6f90" }).setOrigin(0.5);
      });
      root.setAlpha(0).setScale(0.94);
      this.tweens.add({ targets: root, alpha: 1, scale: 1, duration: 360, delay: 120, ease: "Back.easeOut" });
      const btnY = GAME_H / 2 + 222;
      const again = makePillButton(this, GAME_W / 2 - 130, btnY, 230, 46, "↻ 다시 도전", {
        size: 19,
        onClick: () => {
          clearRunSave(this.characterId, this.maskLevel);
          this.scene.restart({ maskLevel: this.maskLevel, characterId: this.characterId });
        }
      });
      const menu = makePillButton(this, GAME_W / 2 + 130, btnY, 230, 46, "∞ 마스크 선택", {
        size: 19,
        variant: "secondary",
        onClick: () => {
          clearRunSave(this.characterId, this.maskLevel);
          this.scene.start("MaskSelect", { characterId: this.characterId });
        }
      });
      [again, menu].forEach((b) => {
        b.setScrollFactor(0).setDepth(depth + 5).setAlpha(0);
        this.tweens.add({ targets: b, alpha: 1, duration: 300, delay: 500 });
      });
      this.escResultParts = [root, again, menu];
    }

    closeEscape() {
      this.isEscapeOpen = false;
      this.tweens.add({ targets: this.escOverlay, alpha: 0, duration: 200, onComplete: () => this.escOverlay.setVisible(false) });
      this.flashInfo("무한 생존 모드! 얼마나 더 버틸 수 있을까요?");
    }

    triggerGameOver() {
      if (this.isGameOver) return;
      this.isGameOver = true;
      this.submitLeaderboard();
      this.isPaused = false;
      this.physics.world.isPaused = true;
      this.keepMainQuestProgress();
      clearRunSave(this.characterId, this.maskLevel);
      recordBestKillsAny(this.runKills || 0);
      if (this.player && this.player.body) {
        this.player.body.setVelocity(0, 0);
      }
      if (this.playerWeapon) this.playerWeapon.setVisible(false);
      if (this.playerBody) {
        const dieKey = charSheetKey(this.characterId === "hyunsu" ? "hyunsu" : "lala", "die", this.lalaDir || "front", Math.min(this.characterId === "hyunsu" ? 3 : 4, this.maskLevel || 1));
        if (this.lalaAnimOn && this.anims.exists(dieKey)) {
          // 라라·현수: 쓰러지는 6프레임 사망 동작
          this.playerBody.play(dieKey);
        } else if ((this.characterId || "lala") === "lala") {
          this.playerBody.anims?.stop?.();
          this.playerBody.setOrigin(0.5);
          this.playerBody.setTexture("lalaDie");
          fitToHeight(this.playerBody, 108);
        } else if (this.lalaAnimOn && this.anims.exists(charSheetKey("hyunsu", "die", this.lalaDir || "front", Math.min(3, this.maskLevel || 1)))) {
          // 현수: 쓰러지는 6프레임 사망 동작
          this.playerBody.play(charSheetKey("hyunsu", "die", this.lalaDir || "front", Math.min(3, this.maskLevel || 1)));
        } else {
          this.playerBody.setTint(0x8a8296);
          this.tweens.add({ targets: this.playerBody, angle: 82, y: this.playerBody.y + 30, duration: 420, ease: "Quad.easeIn" });
        }
      }
      if (this.pauseOverlay) this.pauseOverlay.setVisible(false);
      if (this.saveMainBtn) this.saveMainBtn.setVisible(false);
      if (this.saveMainText) this.saveMainText.setVisible(false);
      if (this.resumeMainBtn) this.resumeMainBtn.setVisible(false);
      if (this.resumeMainText) this.resumeMainText.setVisible(false);
      if (this.goOverlay) this.goOverlay.setVisible(true);
      if (this.goRestartBtn) this.goRestartBtn.setVisible(true);
      if (this.goRestartText) this.goRestartText.setVisible(true);
      if (this.goMenuBtn) this.goMenuBtn.setVisible(true);
      if (this.goMenuText) this.goMenuText.setVisible(true);
      if (this.goShareBtn) this.goShareBtn.setVisible(true);
      if (this.goShareText) this.goShareText.setVisible(true);
      const rank = getDayRankInfo(Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1);
      if (this.goRankTitle) {
        this.goRankTitle.setText(`랭크 ${rank.code} · ${rank.name}  「${rank.title}」`);
        this.goRankTitle.setColor(rank.color);
      }
      if (this.goSurvived) {
        const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
        this.goSurvived.setText(`DAY ${day} · ${this.getTimeText()} 동안 살아남았어요`);
      }
      if (this.goOverlay) {
        this.goOverlay.setAlpha(0).setScale(0.94);
        this.tweens.add({ targets: this.goOverlay, alpha: 1, scale: 1, duration: 360, ease: "Back.easeOut" });
      }
      if (this.goRankDetail) {
        const bestR = getDayRankInfo(getBestDay());
        let d = `DAY ${rank.day} 도달 · 최고 칭호 「${bestR.title}」`;
        if (rank.next) d += `\n다음 [${rank.next.code} · ${rank.next.name}] 은 DAY ${rank.next.min}부터`;
        else d += "\n최고 등급입니다!";
        this.goRankDetail.setText(d);
      }
      this.slotIcons?.forEach((ic) => {
        if (ic && ic.input) this.input.setDraggable(ic, false);
      });
      this.setQuestHudVisible(false);
      playBgm(this, "bgmGameover", BGM_VOL.bgmGameover);
      this.flashInfo("HP가 0이 되었습니다.");
    }

    /** 모바일: 왼쪽 화면 어디든 누르면 그 자리에 조이스틱이 생기는 플로팅 조이스틱 + 오른쪽 공격/사용 버튼 */
    createTouchControls() {
      this.input.addPointer(3); // 이동 + 공격 동시 터치
      const R = 64;
      this.joyR = R;
      this.joyHome = { x: 120, y: GAME_H - 118 };
      this.joyBase = this.add.circle(this.joyHome.x, this.joyHome.y, R, 0x0b0612, 0.28).setScrollFactor(0).setDepth(1400);
      this.joyBase.setStrokeStyle(3, 0xffffff, 0.35);
      this.joyKnob = this.add.circle(this.joyHome.x, this.joyHome.y, 28, 0xffffff, 0.5).setScrollFactor(0).setDepth(1401);
      this.joyKnob.setStrokeStyle(3, 0xffffff, 0.8);
      this.joyArrow = this.add.triangle(this.joyHome.x, this.joyHome.y, 0, -9, 16, 0, 0, 9, 0xffffff, 0.85).setScrollFactor(0).setDepth(1402).setVisible(false);
      this.joyBase.setAlpha(0.55);
      this.joyKnob.setAlpha(0.55);
      this.joyPointerId = null;

      const ux = (p) => p.x / UI_ZOOM;
      const uy = (p) => p.y / UI_ZOOM;
      const blocked = () =>
        this.isPaused || this.isGameOver || this.tutorialBlocksPlay || this.isShopOpen || this.isDiscardConfirmOpen;
      const setKnob = (p) => {
        const dx = ux(p) - this.joyBase.x;
        const dy = uy(p) - this.joyBase.y;
        const len = Math.hypot(dx, dy);
        const r = Math.min(R, len);
        const nx = len > 0 ? dx / len : 0;
        const ny = len > 0 ? dy / len : 0;
        this.joyKnob.setPosition(this.joyBase.x + nx * r, this.joyBase.y + ny * r);
        // 데드존 이후 0~1, 손가락 방향 그대로(360°)
        const mag = Phaser.Math.Clamp((len - 8) / (R - 8), 0, 1);
        this.touchMove.x = nx * mag;
        this.touchMove.y = ny * mag;
        this.joyArrow
          .setVisible(mag > 0.05)
          .setPosition(this.joyBase.x + nx * (R + 14), this.joyBase.y + ny * (R + 14))
          .setRotation(Math.atan2(ny, nx));
        // 손가락을 많이 벗어나면 조이스틱이 따라옴
        if (len > R * 1.6) {
          this.joyBase.x += nx * (len - R * 1.6);
          this.joyBase.y += ny * (len - R * 1.6);
        }
      };
      const release = () => {
        this.joyPointerId = null;
        this.touchMove.x = 0;
        this.touchMove.y = 0;
        this.joyBase.setPosition(this.joyHome.x, this.joyHome.y).setAlpha(0.55);
        this.joyKnob.setPosition(this.joyHome.x, this.joyHome.y).setAlpha(0.55);
        this.joyArrow.setVisible(false);
      };
      this.input.on("pointerdown", (p) => {
        if (this.joyPointerId != null || blocked()) return;
        if (!this.isJoyZone(p)) return;
        this.joyPointerId = p.id;
        const x = Phaser.Math.Clamp(ux(p), R + 6, GAME_W * 0.5);
        const y = Phaser.Math.Clamp(uy(p), R + 6, GAME_H - R - 6);
        this.joyBase.setPosition(x, y).setAlpha(1);
        this.joyKnob.setPosition(x, y).setAlpha(1);
        setKnob(p);
      });
      this.input.on("pointermove", (p) => {
        if (p.id !== this.joyPointerId) return;
        if (blocked()) return release();
        setKnob(p);
      });
      const up = (p) => {
        if (p.id === this.joyPointerId) release();
        if (p.id === this.attackPointerId) {
          this.attackPointerId = null;
          this.attackBtnG?.setScale(1);
        }
      };
      this.input.on("pointerup", up);
      this.input.on("pointerupoutside", up);
      this.input.on("gameout", () => release());

      // 오른쪽: 공격(누르고 있으면 연속) · 사용 버튼
      const makeRoundBtn = (x, y, r, color, label, size, iconKey) => {
        const c = this.add.container(x, y).setScrollFactor(0).setDepth(1400);
        const g = this.add.graphics();
        g.fillStyle(0x000000, 0.3);
        g.fillCircle(0, 4, r);
        g.fillStyle(0xffffff, 1);
        g.fillCircle(0, 0, r + 3);
        g.fillStyle(color, 1);
        g.fillCircle(0, 0, r);
        g.fillStyle(0xffffff, 0.18);
        g.fillEllipse(0, -r * 0.42, r * 1.3, r * 0.6);
        c.add(g);
        if (iconKey && this.textures.exists(iconKey)) {
          const ic = this.add.image(0, -size * 0.45, iconKey);
          ic.setScale((r * 0.9) / Math.max(ic.width, ic.height));
          c.add(ic);
        }
        const t = uiText(this, 0, iconKey ? r * 0.45 : 0, label, size, { stroke: "#2a0f45", strokeThickness: 4 }).setOrigin(0.5);
        c.add(t);
        c.list.forEach((ch) => ch.setScrollFactor(0));
        return c;
      };
      // 오른쪽 큰 공격 버튼 + 그 왼쪽에 사용(위)·투척(아래)을 세로로
      this.attackBtnPos = { x: GAME_W - 78, y: GAME_H - 124, r: 51 };
      this.useBtnPos = { x: GAME_W - 169, y: GAME_H - 156, r: 29 };
      this.subBtnPos = { x: GAME_W - 168, y: GAME_H - 88, r: 28 };
      this.attackBtnG = makeRoundBtn(this.attackBtnPos.x, this.attackBtnPos.y, 51, 0xff4f78, "공격", 18, "dIconStick");
      this.useBtnG = makeRoundBtn(this.useBtnPos.x, this.useBtnPos.y, 29, UI_PURPLE, "사용", 13);
      this.subBtnG = makeRoundBtn(this.subBtnPos.x, this.subBtnPos.y, 28, 0xe0682a, "투척", 11, "wBomb");
      this.input.on("pointerdown", (p) => {
        if (blocked()) return;
        const x = ux(p);
        const y = uy(p);
        const A = this.attackBtnPos;
        const U = this.useBtnPos;
        if (Phaser.Math.Distance.Between(x, y, A.x, A.y) <= A.r + 16) {
          this.attackPointerId = p.id;
          this.attackBtnG.setScale(0.92);
          this.nextAutoAttackAt = this.time.now + 380;
          this.tryAutoAttackNearest();
        } else if (Phaser.Math.Distance.Between(x, y, U.x, U.y) <= U.r + 12) {
          this.useBtnG.setScale(0.9);
          this.time.delayedCall(120, () => this.useBtnG.setScale(1));
          this.handleUseAction();
        } else if (this.subBtnPos && Phaser.Math.Distance.Between(x, y, this.subBtnPos.x, this.subBtnPos.y) <= this.subBtnPos.r + 12) {
          this.subBtnG.setScale(0.9);
          this.time.delayedCall(120, () => this.subBtnG.setScale(1));
          // 모바일: 가장 가까운 몬스터 쪽(없으면 바라보는 방향)으로 투척
          const m = this.tutNearest((mm) => !mm.getData("monster")?.dying, this.monsters);
          if (m && Phaser.Math.Distance.Between(m.x, m.y, this.player.x, this.player.y) < 320) this.throwSub(m.x, m.y + m.displayHeight * 0.3);
          else this.throwSub(this.player.x + (this.playerFacingLeft ? -220 : 220), this.player.y + 30);
        }
      });
    }

    /** 왼쪽 절반(HUD 제외)은 이동 조이스틱 영역 */
    isJoyZone(p) {
      if (!this.isMobile || !p) return false;
      const x = p.x / UI_ZOOM;
      const y = p.y / UI_ZOOM;
      if (x > GAME_W * 0.45) return false;
      if (this.isPointerOnHud(x, y)) return false;
      if (y < psd(400) && x < psd(1150)) return false; // 왼쪽 위 과제 패널 쪽은 제외
      // 모바일 제작 패널(왼쪽)이 열려 있으면 그 위 터치는 조이스틱이 아님
      if (this.craftMenuWrap?.visible && this.craftMenuHitGeom && Phaser.Geom.Rectangle.Contains(this.craftMenuHitGeom, x, y)) return false;
      return true;
    }

    isActionBtnZone(p) {
      if (!this.isMobile || !p || !this.attackBtnPos) return false;
      const x = p.x / UI_ZOOM;
      const y = p.y / UI_ZOOM;
      const A = this.attackBtnPos;
      const U = this.useBtnPos;
      const SB = this.subBtnPos;
      return (
        Phaser.Math.Distance.Between(x, y, A.x, A.y) <= A.r + 16 ||
        Phaser.Math.Distance.Between(x, y, U.x, U.y) <= U.r + 12 ||
        (SB && Phaser.Math.Distance.Between(x, y, SB.x, SB.y) <= SB.r + 12)
      );
    }

    /** E 키 / 모바일 사용 버튼 공통 */
    handleUseAction() {
      try {
        if (this.isNoteOpen) {
          this.closeNote();
        } else if (this.nearNote) {
          this.openNote(this.nearNote);
        } else if (this.isShopOpen) {
          this.closeShop();
        } else if (this.nearShop && !this.isPaused) {
          this.openShop();
        } else if (this.nearPeddler && !this.isPaused && !this.peddlerOpen) {
          this.openPeddler();
        } else if (this.shouldPriorityCraftWithE()) {
          this.useEquippedItem();
        } else if (!this.tryGatherNearestMushroomWithKey()) {
          this.useEquippedItem();
        }
      } catch (err) {
        console.error("use action", err);
        this.flashInfo("사용 처리 중 오류가 났어요. 슬롯을 바꿔 보세요.");
      }
    }

    /** 모바일: 공격 버튼 누르고 있으면 연속 공격, 아이템은 밟으면 자동 획득 */
    updateMobileActions() {
      if (this.attackPointerId != null && this.time.now >= (this.nextAutoAttackAt || 0)) {
        const p = this.input.manager.pointers.find((pp) => pp.id === this.attackPointerId);
        if (!p || !p.isDown) {
          this.attackPointerId = null;
          this.attackBtnG?.setScale(1);
        } else {
          this.nextAutoAttackAt = this.time.now + 380;
          this.tryAutoAttackNearest();
        }
      }
    }

    /** PC·모바일 공통: 떨어진 아이템은 밟으면 자동 획득 (못 주우면 잠깐 쉬었다 다시 시도) */
    autoPickupDrops() {
      if (!this.player || this.isPaused || this.isGameOver) return;
      const now = this.time.now;
      this.drops?.getChildren()?.forEach((d) => {
        if (!d.active || !d.getData("drop")) return;
        if ((d.getData("autoTryAt") || 0) > now) return;
        if (dist(this.player, { x: d.x, y: d.y - 40 }) >= 46) return;
        d.setData("autoTryAt", now + 1500);
        this.tryPickup(d);
      });
    }

    // ───────── 보조무기(폭탄·다이너마이트) ─────────
    subCount(id) {
      return countItemInInventory(this.inventory || [], id) + countItemInInventory(this.bag || [], id);
    }

    currentSub() {
      const sel = this.subSel || "bomb";
      if (this.subCount(sel) > 0) return sel;
      const other = sel === "bomb" ? "dynamite" : "bomb";
      return this.subCount(other) > 0 ? other : null;
    }

    cycleSub() {
      const next = (this.currentSub() || this.subSel || "bomb") === "bomb" ? "dynamite" : "bomb";
      if (this.subCount(next) > 0 || !this.currentSub()) this.subSel = next;
      this.refreshSubHud();
      playSfx(this, "sfxPickup", 0.2);
    }

    /** 단축 슬롯 왼쪽: 보조무기 칸(아이콘 + 개수). 클릭/Q로 종류 바꾸기 */
    refreshSubHud() {
      if (!this.ui || !this.slotSprites) return;
      if (!this.subHud) {
        const x = GAME_W / 2 - ((SLOT_COUNT - 1) * SLOT_STEP) / 2 - SLOT_STEP * 0.98;
        const y = SLOT_Y + 4;
        const c = this.add.container(x, y).setScrollFactor(0).setDepth(1001);
        const g = this.add.graphics();
        g.fillStyle(0x000000, 0.35);
        g.fillCircle(0, 3, 27);
        g.fillStyle(0x2a1b42, 0.95);
        g.fillCircle(0, 0, 27);
        g.lineStyle(2, 0xff9a5a, 0.85);
        g.strokeCircle(0, 0, 27);
        const icon = this.add.image(0, -2, "wBomb");
        const cnt = uiText(this, 17, 15, "0", 13, { stroke: "#140a22", strokeThickness: 4 }).setOrigin(0.5);
        const lab = uiText(this, 0, -36, this.isMobile ? "보조" : "우클릭", 11, { color: "#ffd2b0", stroke: "#140a22", strokeThickness: 4 }).setOrigin(0.5);
        c.add([g, icon, cnt, lab]);
        c.list.forEach((ch) => ch.setScrollFactor(0));
        this.ui.add(c);
        this.subHud = { c, icon, cnt };
        this.subHudGeom = new Phaser.Geom.Rectangle(x - 30, y - 44, 60, 74);
      }
      const id = this.currentSub() || this.subSel || "bomb";
      const n = this.subCount(id);
      const def = SUB_WEAPONS[id];
      this.subHud.icon.setTexture(def.key);
      this.subHud.icon.setScale(34 / Math.max(this.subHud.icon.width, this.subHud.icon.height));
      this.subHud.icon.setAlpha(n > 0 ? 1 : 0.35);
      this.subHud.cnt.setText(String(n)).setColor(n > 0 ? "#ffffff" : "#ff8fa3");
      if (this.subBtnG) this.subBtnG.setAlpha(n > 0 ? 1 : 0.55);
    }

    useSubItem(id) {
      for (const inv of [this.inventory, this.bag || []]) {
        const i = inv.findIndex((e) => e && e.slotKind === "item" && e.itemId === id && (e.count || 1) > 0);
        if (i < 0) continue;
        inv[i].count = (inv[i].count || 1) - 1;
        if (inv[i].count <= 0) inv[i] = null;
        if (inv === this.bag && this.bagOpen) this.refreshBagHud();
        this.reconcileEquippedSlotAfterChange?.();
        this.updateWeaponInHand();
        return true;
      }
      return false;
    }

    throwSub(tx, ty) {
      if (this.isGameOver || this.tutorialBlocksPlay) return;
      if (this.time.now < (this.subReadyAt || 0)) return;
      const id = this.currentSub();
      if (!id) {
        if (this.time.now > (this._noSubAt || 0)) {
          this._noSubAt = this.time.now + 1500;
          this.flashInfo("보조무기가 없어요! 상점 '무기' 탭에서 폭탄·다이너마이트를 살 수 있어요");
          playSfx(this, "sfxDeny", 0.35);
        }
        return;
      }
      if (!this.useSubItem(id)) return;
      this.subReadyAt = this.time.now + 550;
      const def = SUB_WEAPONS[id];
      // 사거리 제한
      const sx = this.player.x;
      const sy = this.player.y - 10;
      let dx = tx - sx;
      let dy = ty - sy;
      const d = Math.hypot(dx, dy) || 1;
      const maxD = 300;
      if (d > maxD) {
        dx = (dx / d) * maxD;
        dy = (dy / d) * maxD;
      }
      const ex = sx + dx;
      const ey = sy + dy;
      this.playerFacingLeft = dx < 0;
      this.applyWeaponHold?.();
      this.playAttackMotion?.(null);
      playSfx(this, "sfxThrow", 0.5);
      const proj = this.add.image(sx, sy, def.key).setDepth(950);
      fitToHeight(proj, def.h);
      const dur = 380 + Math.min(1, d / maxD) * 220;
      const arc = 70 + Math.min(1, d / maxD) * 50;
      const st = { t: 0 };
      this.tweens.add({
        targets: st,
        t: 1,
        duration: dur,
        ease: "Linear",
        onUpdate: () => {
          proj.x = sx + dx * st.t;
          proj.y = sy + dy * st.t - Math.sin(Math.PI * st.t) * arc;
          proj.angle += 14;
        },
        onComplete: () => {
          proj.setPosition(ex, ey).setDepth(100 + ey * 0.1);
          // 도화선: 깜빡이며 치익
          playSfx(this, "sfxFuse", 0.35);
          this.tweens.add({ targets: proj, scale: proj.scale * 1.15, yoyo: true, repeat: Math.max(1, Math.round(def.fuse / 160)), duration: 80 });
          const blink = this.time.addEvent({ delay: 110, loop: true, callback: () => (proj.isTinted ? proj.clearTint() : proj.setTintFill(0xff4040)) });
          this.time.delayedCall(def.fuse, () => {
            blink.remove();
            proj.destroy();
            this.explodeAt(ex, ey, def, id);
          });
        }
      });
    }

    explodeAt(x, y, def, id) {
      playSfx(this, "sfxBoom", id === "dynamite" ? 0.75 : 0.6);
      this.cameras.main.shake(id === "dynamite" ? 380 : 260, id === "dynamite" ? 0.012 : 0.007);
      const R = def.r;
      // 그을음
      const scorch = this.add.ellipse(x, y + 6, R * 1.2, R * 0.55, 0x1a1020, 0.45).setDepth(-0.85);
      this.tweens.add({ targets: scorch, alpha: 0, delay: 5000, duration: 2000, onComplete: () => scorch.destroy() });
      // 섬광·화염구·충격파
      const flash = this.add.circle(x, y - 10, R * 0.55, 0xfff4c0, 0.95).setDepth(975).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: flash, scale: 1.8, alpha: 0, duration: 260, onComplete: () => flash.destroy() });
      [0xffb03a, 0xff6a2a, 0xff3b2a].forEach((col, i) => {
        const fb = this.add.circle(x + Phaser.Math.Between(-12, 12), y - 14 - i * 8, R * (0.42 - i * 0.08), col, 0.9).setDepth(974);
        this.tweens.add({ targets: fb, scale: 1.7, alpha: 0, y: fb.y - 30, duration: 420 + i * 120, ease: "Quad.easeOut", onComplete: () => fb.destroy() });
      });
      const ring = this.add.ellipse(x, y, R * 0.6, R * 0.3, 0x000000, 0).setStrokeStyle(5, 0xffe0a0, 0.9).setDepth(973);
      this.tweens.add({ targets: ring, scaleX: 3.4, scaleY: 3.4, alpha: 0, duration: 420, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * Math.PI * 2;
        const smk = this.add.circle(x, y - 10, Phaser.Math.Between(8, 16), 0x4a3a5a, 0.75).setDepth(972);
        this.tweens.add({
          targets: smk,
          x: x + Math.cos(a) * R * 0.8,
          y: y - 10 + Math.sin(a) * R * 0.4 - 20,
          scale: 1.8,
          alpha: 0,
          duration: Phaser.Math.Between(600, 1000),
          ease: "Quad.easeOut",
          onComplete: () => smk.destroy()
        });
      }
      // 몬스터 피해
      this.monsters.getChildren().slice().forEach((m) => {
        const meta = m.getData("monster");
        if (!m.active || !meta || meta.dying) return;
        const dd = Phaser.Math.Distance.Between(x, y, m.x, m.y + m.displayHeight * 0.3);
        if (dd > R + m.displayWidth * 0.3) return;
        const dmg = Math.round(def.dmg * (1 - 0.4 * Math.min(1, dd / R)) * (this.stats?.atkMul || 1) ** 0.5);
        meta.hp -= dmg;
        meta.stunUntil = this.time.now + 600;
        this.damageText(m.x, m.y - m.displayHeight * 0.4, `${dmg}`, "crit");
        if (meta.hp <= 0) this.killMonster(m);
        else this.monsterHitReaction?.(m, true);
      });
      // 다이너마이트: 나무·바위·크리스탈도 부숨
      if (def.objDmg > 0) {
        this.worldObjects.getChildren().slice().forEach((o) => {
          if (!o.active || !o.getData("breakable")) return;
          if (Phaser.Math.Distance.Between(x, y, o.x, o.y) > R) return;
          const hp = (o.getData("hp") || 0) - def.objDmg;
          o.setData("hp", hp);
          if (hp <= 0) this.breakWorldObject(o);
        });
      }
      // 너무 가까우면 나도 살짝 데임
      if (Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y + 40) < R * 0.45) {
        this.hp = Math.max(0, this.hp - 6);
        this.damageText(this.player.x, this.player.y - 60, "-6", "player");
        this.flashInfo("앗 뜨거! 너무 가까이 던졌어요");
      }
    }

    /** 시야 조절 입력: PC 마우스 휠 / 모바일 두 손가락 핀치 */
    setupViewZoomInput() {
      this.input.on("wheel", (p, objs, dx, dy) => {
        if (this.isPaused || this.isGameOver || this.isEscapeOpen || this.tutorialBlocksPlay) return;
        if (!dy) return;
        this.setViewTarget(this.viewMulTarget * (dy > 0 ? 0.9 : 1.1));
      });
      // 브라우저 확대(Ctrl+휠, 트랙패드 핀치)는 막고 게임 시야만 바뀌게
      if (!window.__lcWheelGuard) {
        window.__lcWheelGuard = true;
        window.addEventListener(
          "wheel",
          (e) => {
            if (e.ctrlKey) e.preventDefault();
          },
          { passive: false }
        );
      }
      this.input.addPointer(2);
      this._pinch = null;
      const freeTouch = (p) => p.isDown && !this.isJoyZone(p) && !this.isActionBtnZone(p) && p.id !== this.joyPointerId && p.id !== this.attackPointerId;
      const tryStart = () => {
        const ps = this.input.manager.pointers.filter((p) => p && freeTouch(p));
        if (ps.length >= 2 && !this._pinch) {
          const [a, b] = ps;
          this._pinch = { a: a.id, b: b.id, d0: Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y) || 1, m0: this.viewMulTarget };
          this._pinching = true;
        }
      };
      this.input.on("pointerdown", () => {
        if (!this.isMobile) return;
        tryStart();
      });
      this.input.on("pointermove", () => {
        if (!this._pinch) return;
        const a = this.input.manager.pointers.find((p) => p.id === this._pinch.a);
        const b = this.input.manager.pointers.find((p) => p.id === this._pinch.b);
        if (!a || !b || !a.isDown || !b.isDown) return;
        const d = Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
        this.setViewTarget(this._pinch.m0 * (d / this._pinch.d0), true);
      });
      this.input.on("pointerup", () => {
        if (!this._pinch) return;
        const a = this.input.manager.pointers.find((p) => p.id === this._pinch.a);
        const b = this.input.manager.pointers.find((p) => p.id === this._pinch.b);
        if (!a || !b || !a.isDown || !b.isDown) {
          this._pinch = null;
          saveViewMul(this.viewMulTarget);
          // 손가락을 뗀 직후의 탭이 공격으로 이어지지 않게 잠깐 유지
          this.time.delayedCall(200, () => (this._pinching = false));
        }
      });
    }

    /** 시야 버튼: 미니맵 오른쪽 반투명 세로 캡슐 [＋ 가까이 / － 멀리] */
    createViewZoomButtons() {
      if (!this.mm) return;
      const W = 32;
      const H = Math.min(82, this.mm.MH);
      const cx = this.mm.x0 + this.mm.MW + 8 + W / 2;
      const cy = this.mm.y0 + this.mm.MH / 2;
      const depth = 1060;
      const g = this.add.graphics().setScrollFactor(0).setDepth(depth);
      g.fillStyle(0x1b1028, 0.38);
      g.fillRoundedRect(cx - W / 2, cy - H / 2, W, H, W / 2);
      g.lineStyle(1.5, 0xffffff, 0.35);
      g.strokeRoundedRect(cx - W / 2, cy - H / 2, W, H, W / 2);
      g.lineStyle(1, 0xffffff, 0.2);
      g.lineBetween(cx - W / 2 + 7, cy, cx + W / 2 - 7, cy);
      const hl = this.add.graphics().setScrollFactor(0).setDepth(depth + 1);
      const mkHalf = (dir) => {
        const y = cy + dir * (H / 4);
        const t = uiText(this, cx, y + 1, dir < 0 ? "＋" : "－", 19, { stroke: "#2a0f45", strokeThickness: 3 }).setOrigin(0.5).setScrollFactor(0).setDepth(depth + 2).setAlpha(0.8);
        const z = this.add.rectangle(cx, y, W + 10, H / 2 + 4, 0x000000, 0.001).setScrollFactor(0).setDepth(depth + 3).setInteractive({ useHandCursor: true });
        const flash = () => {
          hl.clear();
          hl.fillStyle(0xb48cff, 0.45);
          if (dir < 0) hl.fillRoundedRect(cx - W / 2 + 2, cy - H / 2 + 2, W - 4, H / 2 - 3, { tl: W / 2 - 2, tr: W / 2 - 2, bl: 4, br: 4 });
          else hl.fillRoundedRect(cx - W / 2 + 2, cy + 1, W - 4, H / 2 - 3, { tl: 4, tr: 4, bl: W / 2 - 2, br: W / 2 - 2 });
          this.time.delayedCall(140, () => hl.clear());
        };
        z.on("pointerover", () => t.setScale(1.15).setAlpha(1));
        z.on("pointerout", () => t.setScale(1).setAlpha(0.8));
        z.on("pointerdown", () => {
          if (this.isPaused || this.isGameOver || this.isEscapeOpen || this.tutorialBlocksPlay) return;
          flash();
          this.stepViewZoom(dir < 0 ? 1 : -1);
        });
        return [t, z];
      };
      const parts = [g, hl, ...mkHalf(-1), ...mkHalf(1)];
      this.zoomLabel = uiText(this, cx - 30, cy - H / 2 - 6, "", 13, { stroke: "#1b1028", strokeThickness: 4 }).setOrigin(0.5, 1).setScrollFactor(0).setDepth(depth + 2).setAlpha(0);
      parts.push(this.zoomLabel);
      this.zoomBtnParts = parts;
      this.zoomBtnGeom = new Phaser.Geom.Rectangle(cx - W / 2 - 6, cy - H / 2 - 4, W + 12, H + 8);
      // 키보드: + / - 로도 조절
      this.input.keyboard?.on("keydown", (e) => {
        if (this.isPaused || this.isGameOver || this.isEscapeOpen || this.tutorialBlocksPlay || this.isShopOpen) return;
        if (e.key === "+" || e.key === "=") this.stepViewZoom(1);
        else if (e.key === "-" || e.key === "_") this.stepViewZoom(-1);
      });
    }

    /** 한 단계 확대(+1)·축소(-1). 끝에 닿으면 살짝 튕기는 느낌 */
    stepViewZoom(dir) {
      const before = this.viewMulTarget;
      this.setViewTarget(before * (dir > 0 ? 1.12 : 1 / 1.12));
      const atEdge = Math.abs(this.viewMulTarget - before) < 0.001;
      playSfx(this, atEdge ? "sfxDeny" : "sfxPaper", 0.3);
      const pct = Math.round((this.viewMulTarget / VIEW_DEFAULT) * 100);
      const L = this.zoomLabel;
      if (!L) return;
      L.setText(atEdge ? (dir > 0 ? "최대로 가까이" : "최대로 멀리") : `${dir > 0 ? "가까이" : "멀리"} ${pct}%`);
      this.tweens.killTweensOf(L);
      L.setAlpha(1);
      this.tweens.add({ targets: L, alpha: 0, delay: 900, duration: 400 });
    }

    setViewTarget(v, noSave) {
      this.viewMulTarget = Phaser.Math.Clamp(v, VIEW_MIN, VIEW_MAX);
      if (!noSave) saveViewMul(this.viewMulTarget);
    }

    updateViewZoom(dt) {
      if (this.viewMul == null || this.isEscapeOpen) return;
      const t = this.viewMulTarget;
      if (Math.abs(t - this.viewMul) < 0.0008) {
        if (this.viewMul !== t) {
          this.viewMul = t;
          this.cameras.main.setZoom(WORLD_ZOOM * t);
        }
        return;
      }
      this.viewMul += (t - this.viewMul) * Math.min(1, dt * 0.012);
      this.cameras.main.setZoom(WORLD_ZOOM * this.viewMul);
    }

    /** 메인 과제 길잡이: 캐릭터 주변에 다음 목적지를 가리키는 화살표 + 이름 */
    updateGuideArrow() {
      if (!this.player) return;
      if (!this.guideArrow) {
        const c = this.add.container(0, 0).setDepth(965);
        const g = this.add.graphics();
        g.fillStyle(0xffd84a, 1);
        g.fillTriangle(16, 0, -6, -11, -6, 11);
        g.fillStyle(0xffffff, 0.55);
        g.fillTriangle(12, 0, -2, -5, -2, 3);
        const t = this.add.text(0, 0, "", { fontFamily: UI_FONT, fontSize: "11px", color: "#fff6c8", stroke: "#24132f", strokeThickness: 4 }).setOrigin(0.5).setResolution(TEXT_RESOLUTION);
        c.add(g);
        this.guideArrow = c;
        this.guideArrowG = g;
        this.guideLabel = t.setDepth(966);
      }
      const hide = () => {
        this.guideArrow.setVisible(false);
        this.guideLabel.setVisible(false);
      };
      if (this.isGameOver || this.isEscapeOpen || this.isShopOpen || this.isPaused || this.tutorialBlocksPlay) return hide();
      if (this.time.now > (this._guideCalcAt || 0)) {
        this._guideCalcAt = this.time.now + 400;
        this._guideTarget = this.computeGuideTarget();
      }
      // 메인 과제 길잡이 화살표: 목적지가 화면 밖일 만큼 멀 때만 (가까우면 숨김)
      const tg = this._guideTarget;
      if (!tg) return hide();
      const px = this.player.x;
      const py = this.player.y - 10;
      const d = Phaser.Math.Distance.Between(px, py, tg.x, tg.y);
      if (d < 320) return hide();
      const a = Phaser.Math.Angle.Between(px, py, tg.x, tg.y);
      const R = 62 + Math.sin(this.time.now / 180) * 4;
      this.guideArrow.setVisible(true).setPosition(px + Math.cos(a) * R, py + Math.sin(a) * R).setRotation(a);
      this.guideLabel
        .setVisible(true)
        .setText(`${tg.label}  ${Math.round(d / 10)}m`)
        .setPosition(px + Math.cos(a) * (R + 30), py + Math.sin(a) * (R + 30) - 8);
    }

    computeGuideTarget() {
      const q = MAIN_QUESTS[Math.min(this.mainQuestIdx || 0, MAIN_QUESTS.length - 1)];
      const nearest = (list, filt) => {
        let best = null;
        let bd = Infinity;
        list.forEach((o) => {
          if (!o || (o.active === false) || (filt && !filt(o))) return;
          const dd = Phaser.Math.Distance.Between(this.player.x, this.player.y, o.x, o.y);
          if (dd < bd) {
            bd = dd;
            best = o;
          }
        });
        return best;
      };
      const objs = this.worldObjects.getChildren();
      const cnt = (id) => countItemInInventory(this.inventory, id) + countItemInInventory(this.bag || [], id);
      if (q.id === "tool") {
        if (cnt("wood") < 1) {
          const t = nearest(objs, (o) => o.getData("objType") === "tree");
          return t && { x: t.x, y: t.y, label: "나무 베기" };
        }
        if (cnt("rock") < 1) {
          const r = nearest(objs, (o) => o.getData("objType") === "rock");
          return r && { x: r.x, y: r.y, label: "바위 캐기" };
        }
        const f = nearest(this.fireSources || []);
        return f && { x: f.x, y: f.y, label: "모닥불에서 제작" };
      }
      if (q.id === "fence" || q.id === "trap") {
        const need = q.id === "fence" ? { wood: 3 } : { bone: 2, rock: 2, wood: 1 };
        const objFor = { wood: "tree", rock: "rock", bone: "bone" };
        for (const [k, v] of Object.entries(need)) {
          if (cnt(k) < v) {
            const o = nearest(objs, (x) => x.getData("objType") === objFor[k]);
            return o && { x: o.x, y: o.y, label: { wood: "나무 베기", rock: "바위 캐기", bone: "뼈 모으기" }[k] || k };
          }
        }
        const f = nearest(this.fireSources || []);
        return f && { x: f.x, y: f.y, label: "모닥불에서 제작" };
      }
      if (q.id === "shop" || q.id === "buy") return { x: SHOP_X, y: SHOP_BASE_Y, label: q.id === "shop" ? "유령 상점" : "상점에서 무기 사기" };
      if (q.id === "region") {
        const m = nearest(this.monsters.getChildren(), (o) => !o.getData("monster")?.dying && o.alpha > 0.3);
        return m && { x: m.x, y: m.y, label: "몬스터 처치로 경험치" };
      }
      if (q.id === "day20") {
        const read = getNotesRead();
        const n = nearest(STORY_NOTES.filter((x) => !read.includes(x.id)));
        return n && { x: n.x, y: n.y, label: "쪽지" };
      }
      return null;
    }

    /** 미니맵: 가본 곳만 밝혀지는 안개 지도 (왼쪽 위 과제 패널 아래) */
    createMinimap() {
      const MW = 140;
      const MH = Math.round((MW * WORLD_H) / WORLD_W);
      // 오른쪽 아래: PC는 하단 슬롯 줄 위, 모바일은 공격·투척 버튼 위
      // 오른쪽에 시야 ＋/－ 버튼 자리(40)를 남김
      const x0 = GAME_W - MW - 12 - 40;
      const y0 = this.isMobile ? GAME_H - 253 - MH : GAME_H - MH - 12;
      this.mm = { MW, MH, x0, y0, sx: MW / WORLD_W, sy: MH / WORLD_H, cell: 80 };
      // 모바일: 경험치·랭크 줄은 미니맵 바로 위, 오른쪽 정렬
      if (this.isMobile && this.tXpLine) this.tXpLine.setPosition(GAME_W - 12, y0 - 12);
      const gw = Math.ceil(WORLD_W / 80);
      const gh = Math.ceil(WORLD_H / 80);
      this.mm.gw = gw;
      this.mm.gh = gh;
      if (!this.explored || this.explored.length !== gw * gh) this.explored = new Uint8Array(gw * gh);
      // 바탕 지형 (해상도 2배로 그려 선명하게)
      const K = 2;
      const keyB = "mmBase_" + this.characterId;
      if (this.textures.exists(keyB)) this.textures.remove(keyB);
      const cb = this.textures.createCanvas(keyB, MW * K, MH * K);
      const c = cb.getContext();
      const S = (v) => v * this.mm.sx * K;
      const T = (v) => v * this.mm.sy * K;
      c.fillStyle = "#5b4480";
      c.fillRect(0, 0, MW * K, T(FIELD_H));
      c.fillStyle = "#3a3052";
      c.fillRect(0, T(FIELD_H), MW * K, T(GRAVE_H));
      c.fillStyle = "#2a2140";
      c.fillRect(0, T(FENCE_Y) - 1, MW * K, 2);
      // 검은 호수
      c.fillStyle = "#120a1c";
      c.beginPath();
      c.ellipse(S(TAR_LAKE.x), T(TAR_LAKE.y), S(TAR_LAKE.w / 2), T(TAR_LAKE.h / 2), 0, 0, Math.PI * 2);
      c.fill();
      // 나무·바위·크리스탈 점
      this.worldObjects.getChildren().forEach((o) => {
        const ty = o.getData("objType");
        c.fillStyle = ty === "tree" ? "#8c6ccf" : ty === "rock" ? "#9a95ae" : ty === "crystal" ? "#e07aff" : ty === "bone" ? "#d9d4e8" : "#7d6aa0";
        c.beginPath();
        c.arc(S(o.x), T(o.y), ty === "tree" ? 2.4 : 1.8, 0, Math.PI * 2);
        c.fill();
      });
      cb.refresh();
      const keyF = "mmFog_" + this.characterId;
      if (this.textures.exists(keyF)) this.textures.remove(keyF);
      this.mmFogTex = this.textures.createCanvas(keyF, MW * K, MH * K);
      this.mm.K = K;
      const frame = this.add.graphics().setScrollFactor(0).setDepth(1049);
      frame.fillStyle(0x000000, 0.45);
      frame.fillRoundedRect(x0 - 4, y0 - 4, MW + 8, MH + 8, 8);
      frame.lineStyle(1.5, 0xd9c6ff, 0.6);
      frame.strokeRoundedRect(x0 - 4, y0 - 4, MW + 8, MH + 8, 8);
      const base = this.add.image(x0, y0, keyB).setOrigin(0).setDisplaySize(MW, MH).setScrollFactor(0).setDepth(1050);
      const fog = this.add.image(x0, y0, keyF).setOrigin(0).setDisplaySize(MW, MH).setScrollFactor(0).setDepth(1051);
      this.mmMarks = this.add.graphics().setScrollFactor(0).setDepth(1052);
      this.mmParts = [frame, base, fog, this.mmMarks];
      if (this.perk) {
        const nm = this.maskPerk.line.split(" · ")[0];
        // 모바일은 미니맵 위가 보석 칸과 겹쳐서 미니맵 왼쪽에 둠
        const t = uiText(this, this.isMobile ? x0 - 8 : x0 + MW, this.isMobile ? y0 + 28 : y0 - 14, `마스크 능력 · ${nm}`, 11, { color: "#ffe27a", stroke: "#24132f", strokeThickness: 4 })
          .setOrigin(1, 0.5)
          .setScrollFactor(0)
          .setDepth(1053);
        this.mmParts.push(t);
      }
      this.ui?.add?.(this.mmParts);
      this.revealAround(this.player.x, this.player.y, true);
    }

    revealAround(wx, wy, force) {
      if (!this.mm) return;
      const { cell, gw, gh } = this.mm;
      const R = 4; // 주변 4칸(약 320px) 밝힘
      const cx = Math.floor(wx / cell);
      const cy = Math.floor(wy / cell);
      let changed = !!force;
      for (let y = cy - R; y <= cy + R; y++) {
        for (let x = cx - R; x <= cx + R; x++) {
          if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
          if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > R * R) continue;
          const i = y * gw + x;
          if (!this.explored[i]) {
            this.explored[i] = 1;
            changed = true;
          }
        }
      }
      if (changed) this.redrawFog();
    }

    redrawFog() {
      const { MW, MH, gw, gh, cell, K } = this.mm;
      const c = this.mmFogTex.getContext();
      c.globalCompositeOperation = "source-over";
      c.clearRect(0, 0, MW * K, MH * K);
      c.fillStyle = "#07040d";
      c.fillRect(0, 0, MW * K, MH * K);
      c.globalCompositeOperation = "destination-out";
      const cw = (cell * MW * K) / WORLD_W;
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          if (!this.explored[y * gw + x]) continue;
          const px = (x + 0.5) * cw;
          const py = (y + 0.5) * ((cell * MH * K) / WORLD_H);
          const r = cw * 1.25;
          const grd = c.createRadialGradient(px, py, 0, px, py, r);
          grd.addColorStop(0, "rgba(0,0,0,1)");
          grd.addColorStop(0.6, "rgba(0,0,0,0.9)");
          grd.addColorStop(1, "rgba(0,0,0,0)");
          c.fillStyle = grd;
          c.fillRect(px - r, py - r, r * 2, r * 2);
        }
      }
      c.globalCompositeOperation = "source-over";
      this.mmFogTex.refresh();
    }

    isExplored(wx, wy) {
      if (!this.mm) return false;
      const x = Math.floor(wx / this.mm.cell);
      const y = Math.floor(wy / this.mm.cell);
      return !!this.explored[y * this.mm.gw + x];
    }

    updateMinimap() {
      if (!this.mm || !this.player) return;
      if (this.time.now < (this._mmAt || 0)) return;
      this._mmAt = this.time.now + 200;
      this.revealAround(this.player.x, this.player.y);
      const { x0, y0, sx, sy } = this.mm;
      const g = this.mmMarks;
      g.clear();
      const M = (wx, wy) => [x0 + wx * sx, y0 + wy * sy];
      // 상점·모닥불·묘지 입구 (가본 곳만)
      if (this.isExplored(SHOP_X, SHOP_BASE_Y)) {
        const [a, b] = M(SHOP_X, SHOP_BASE_Y);
        g.fillStyle(0xffd84a, 1);
        g.fillRoundedRect(a - 4, b - 4, 8, 8, 2);
      }
      (this.fireSources || []).forEach((f) => {
        if (!this.isExplored(f.x, f.y)) return;
        const [a, b] = M(f.x, f.y);
        g.fillStyle(0xff8a3a, 1);
        g.fillCircle(a, b, 2.4);
      });
      GRAVE_GATES.forEach((gx) => {
        if (!this.isExplored(gx, FENCE_Y)) return;
        const [a, b] = M(gx, FENCE_Y);
        g.fillStyle(this.graveUnlocked ? 0x9cff6a : 0xff5a6a, 1);
        g.fillRect(a - 3, b - 1.5, 6, 3);
      });
      // 다음 목적지(메인 과제) 표시
      const tg = this._guideTarget;
      if (tg) {
        const [a, b] = M(tg.x, tg.y);
        const pul = 0.5 + 0.5 * Math.sin(this.time.now / 200);
        g.lineStyle(1.5, 0xffd84a, 0.6 + 0.4 * pul);
        g.strokeCircle(a, b, 3 + pul * 2);
      }
      // 플레이어
      const [pxm, pym] = M(this.player.x, this.player.y);
      g.fillStyle(0xffffff, 1);
      g.fillCircle(pxm, pym, 3.4);
      g.fillStyle(this.characterId === "hyunsu" ? 0xff6a5a : 0x4fb0ff, 1);
      g.fillCircle(pxm, pym, 2.3);
    }

    /** 공격 가능한 대상 강조: 사정거리 근처 대상 발밑에 링, 다음에 맞을 대상은 빛나는 테두리 */
    updateTargetHighlight() {
      if (!this.player || this.isGameOver || this.isEscapeOpen) {
        this.targetRingG?.clear();
        return;
      }
      if (!this.targetRingG) this.targetRingG = this.add.graphics().setDepth(99);
      const g = this.targetRingG;
      g.clear();
      const w = this.equippedWeapon;
      const range = w ? weaponRangeOf(w) : 70;
      const near = [];
      const feet = (o) => o.y + (o.displayHeight || 0) * (1 - (o.originY ?? 0.5));
      this.monsters.getChildren().forEach((m) => {
        if (!m.active || m.getData("monster")?.dying || m.alpha < 0.3) return;
        const d = dist(this.player, m);
        if (d <= range + 80) near.push({ o: m, d, kind: "mon" });
      });
      this.worldObjects.getChildren().forEach((o) => {
        if (!o.active || !o.getData("breakable")) return;
        const d = dist(this.player, o);
        if (d <= range + 60) near.push({ o, d, kind: o.getData("objType") });
      });
      near.sort((a, b) => a.d - b.d);
      // 다음 공격 대상(스페이스/공격 버튼 기준): 사정거리 안 몬스터 우선, 없으면 자원
      const primary = near.find((n) => n.kind === "mon" && n.d <= range + 12) || near.find((n) => n.kind !== "mon" && n.d <= range + 12) || null;
      const pulse = 0.5 + 0.5 * Math.sin(this.time.now / 160);
      near.slice(0, 6).forEach((n) => {
        const o = n.o;
        const col = n.kind === "mon" ? 0xff5a6a : n.kind === "crystal" ? 0xd07aff : n.kind === "tree" ? 0x9cff6a : n.kind === "bone" ? 0xf2ecff : 0xffd84a;
        const inRange = n.d <= range + 12;
        const rw = Math.max(34, (o.displayWidth || 40) * 0.62);
        const fy = feet(o) - 4;
        const isP = primary && primary.o === o;
        g.lineStyle(isP ? 4 : 2.5, col, isP ? 0.65 + 0.35 * pulse : inRange ? 0.55 : 0.25);
        g.strokeEllipse(o.x, fy, rw * (isP ? 1 + 0.08 * pulse : 1), rw * 0.34);
        if (isP) {
          g.fillStyle(col, 0.14 + 0.1 * pulse);
          g.fillEllipse(o.x, fy, rw, rw * 0.34);
        }
      });
      // 빛나는 테두리(WebGL preFX)는 주 대상 하나에만
      const pObj = primary ? primary.o : null;
      if (this._glowObj !== pObj) {
        if (this._glowObj && this._glowFx) {
          try {
            this._glowObj.preFX?.remove(this._glowFx);
          } catch {
            /* ignore */
          }
        }
        this._glowObj = null;
        this._glowFx = null;
        // 모바일 일부 GPU에서 glow 셰이더가 분홍 네모로 깨져 보여서 모바일에선 끔(바닥 링만 표시)
        if (pObj && pObj.preFX && !this.isMobile) {
          try {
            const col = primary.kind === "mon" ? 0xff6a7a : primary.kind === "crystal" ? 0xe0a0ff : 0xfff07a;
            this._glowFx = pObj.preFX.addGlow(col, 3, 0, false, 0.1, 10);
            this._glowObj = pObj;
          } catch {
            this._glowFx = null;
          }
        }
      }
    }

    /**
     * 클릭/탭한 방향으로 공격. 사정거리 안에서 그 방향(원뿔) 가까이 있는 대상을 자동 조준하고,
     * 없으면 그 방향으로 헛스윙(원거리는 빈 곳으로 발사).
     */
    attackToward(wx, wy, clicked) {
      if (this.isPaused || !this.equippedWeapon) return;
      if (this.isStunned()) return;
      if (PERF_ON) perfMark("input");
      const w = this.equippedWeapon;
      const range = weaponRangeOf(w);
      const ranged = isRangedWeapon(w.id);
      const ang = Phaser.Math.Angle.Between(this.player.x, this.player.y, wx, wy);
      const cone = ranged ? 0.42 : 1.15;
      const score = (o, extra) => {
        const d = dist(this.player, o);
        if (d > range + extra) return Infinity;
        const a = Phaser.Math.Angle.Between(this.player.x, this.player.y, o.x, o.y);
        const diff = Math.abs(Phaser.Math.Angle.Wrap(a - ang));
        if (diff > cone && d > 46) return Infinity;
        return d * (1 + diff * 0.8);
      };
      // 직접 누른 대상이 사정거리 안이면 그것부터
      const cm = clicked?.getData?.("monsterSprite");
      if (cm && cm.active && dist(this.player, cm) <= range + 12) return this.tryHitMonster(cm);
      const co = clicked?.getData?.("objectSprite");
      if (co && co.active && co.getData("breakable") && dist(this.player, co) <= range + 10) return this.tryHitObject(co);
      let best = null;
      let bs = Infinity;
      this.monsters.getChildren().forEach((m) => {
        if (!m.active || m.getData("monster")?.dying) return;
        const sc = score(m, 14);
        if (sc < bs) {
          bs = sc;
          best = m;
        }
      });
      if (best) return this.tryHitMonster(best);
      let bo = null;
      let bos = Infinity;
      this.worldObjects.getChildren().forEach((o) => {
        if (!o.active || !o.getData("breakable")) return;
        const sc = score(o, 12);
        if (sc < bos) {
          bos = sc;
          bo = o;
        }
      });
      if (bo) return this.tryHitObject(bo);
      this.whiffAttack(ang);
    }

    /** 대상 없이 휘두르기 / 빈 곳으로 발사 */
    whiffAttack(ang) {
      if (!this.equippedWeapon) return;
      if (this.isStunned()) return;
      if (this.time.now - this.lastAttackAt < this.attackCd()) return;
      const w = this.equippedWeapon;
      const ranged = isRangedWeapon(w.id);
      if (ranged && !this.canAttackWithWeapon()) return;
      if (!ranged && w.id === "bat_lv2" && this.characterId !== "lala") return this.canAttackWithWeapon();
      this.lastAttackAt = this.time.now;
      const fx = this.player.x + Math.cos(ang) * 40;
      const fy = this.player.y + Math.sin(ang) * 40;
      this.playAttackMotion({ x: fx, y: fy });
      if (ranged) {
        const L = weaponRangeOf(w) + 140;
        const tx = this.player.x + Math.cos(ang) * L;
        const ty = this.player.y - 18 + Math.sin(ang) * L;
        if (w.id === "cross_lv1") playCrossbowBoltFx(this, this.player.x, this.player.y - 18, tx, ty);
        else {
          const tr = this.add.line(0, 0, this.player.x, this.player.y - 18, tx, ty, 0xfff2a0, 0.9).setOrigin(0, 0).setLineWidth(3).setDepth(960);
          this.tweens.add({ targets: tr, alpha: 0, duration: 140, onComplete: () => tr.destroy() });
        }
        this.consumeDurability?.(1);
      }
    }

    tryAutoAttackNearest() {
      if (this.isPaused || !this.equippedWeapon) return;
      let nearestMonster = null;
      let nearestDist = Infinity;
      this.monsters.getChildren().forEach((m) => {
        if (!m.active) return;
        const d = dist(this.player, m);
        if (d < nearestDist) {
          nearestDist = d;
          nearestMonster = m;
        }
      });
      if (nearestMonster && nearestDist <= weaponRangeOf(this.equippedWeapon) + 12) {
        this.tryHitMonster(nearestMonster);
        return;
      }
      let nearestObject = null;
      let nearestObjDist = Infinity;
      this.worldObjects.getChildren().forEach((o) => {
        if (!o.active || !o.getData("breakable")) return;
        const d = dist(this.player, o);
        if (d < nearestObjDist) {
          nearestObjDist = d;
          nearestObject = o;
        }
      });
      if (nearestObject && nearestObjDist <= weaponRangeOf(this.equippedWeapon) + 12) {
        this.tryHitObject(nearestObject);
        return;
      }
      // 근처에 대상이 없으면 바라보는 방향으로 헛스윙/발사
      this.whiffAttack(this.playerFacingLeft ? Math.PI : 0);
    }

    spawnDrops(maskLevel) {
      const all = [
        { key: "itemFood", kind: "consumable", id: "food", x: 1080, y: 760 },
        { key: "itemWater", kind: "consumable", id: "water", x: 1260, y: 810 },
        { key: "itemTree", kind: "consumable", id: "wood", x: 1350, y: 710 },
        { key: "wStick2", kind: "weapon", id: "stick_lv2", x: 1120, y: 930 },
        { key: "wBat2", kind: "weapon", id: "bat_lv2", x: 1410, y: 970 },
        { key: "wCross1", kind: "weapon", id: "cross_lv1", x: 1510, y: 990 },
        { key: "wGun2", kind: "weapon", id: "gun_lv2", x: 1540, y: 880 },
        { key: "wKnife2", kind: "weapon", id: "knife_lv2", x: 1660, y: 940 },
        { key: "wKnife5", kind: "weapon", id: "knife_lv5", x: 1760, y: 760 },
        { key: "wStick1", kind: "weapon", id: "stick_lv1", x: 1090, y: 900 }
      ];
      // 시작 맵에 떨어진 무기는 기본 나뭇가지만(좋은 무기는 상점에서 구매)
      const drops = all.filter((d) => d.kind === "consumable" || d.id === "stick_lv1");
      drops.forEach((d) => {
        this.spawnDropSprite(d.x, d.y, d, d.kind === "weapon" ? 30 : 24);
      });
    }

    pickNonOverlappingDropPosition(baseX, baseY) {
      let best = { x: baseX, y: baseY };
      for (let i = 0; i < DROP_PLACE_TRIES; i++) {
        const cand =
          i === 0
            ? { x: baseX, y: baseY }
            : {
                x: Phaser.Math.Clamp(baseX + Phaser.Math.Between(-56, 56), 24, WORLD_W - 24),
                y: Phaser.Math.Clamp(baseY + Phaser.Math.Between(-56, 56), 24, WORLD_H - 24)
              };
        let overlap = false;
        this.drops?.getChildren()?.forEach((ex) => {
          if (!ex || !ex.active || overlap) return;
          const d = Phaser.Math.Distance.Between(cand.x, cand.y, ex.x, ex.y);
          if (d < DROP_MIN_GAP) overlap = true;
        });
        this.worldObjects?.getChildren()?.forEach((obj) => {
          if (!obj || !obj.active || overlap) return;
          const d = Phaser.Math.Distance.Between(cand.x, cand.y, obj.x, obj.y);
          if (d < DROP_OBJECT_MIN_GAP) overlap = true;
        });
        (this.mushroomPickups || []).forEach((m) => {
          if (!m || !m.active || overlap) return;
          const d = Phaser.Math.Distance.Between(cand.x, cand.y, m.x, m.y);
          if (d < DROP_OBJECT_MIN_GAP) overlap = true;
        });
        (this.fireSources || []).forEach((f) => {
          if (!f || overlap) return;
          const d = Phaser.Math.Distance.Between(cand.x, cand.y, f.x, f.y);
          if (d < DROP_OBJECT_MIN_GAP) overlap = true;
        });
        if (!overlap) return cand;
        best = cand;
      }
      return best;
    }

    spawnDropSprite(baseX, baseY, dropData, targetHeight = 24) {
      // 보석으로 사는 무기(권총·전기톱·야구방망이)는 필드/몬스터 드랍 금지 → 상점 전용
      if (dropData?.kind === "weapon" && SHOP_ITEMS.some((it) => it.id === dropData.id && it.cur === "gem")) return null;
      const pos = this.pickNonOverlappingDropPosition(baseX, baseY);
      const s = this.add.image(pos.x, pos.y, dropData.key).setInteractive();
      fitToHeight(s, targetHeight);
      s.setData("drop", dropData);
      this.drops.add(s);
      this.addPickupGlow(s, 1);
      return s;
    }

    /** 주울 수 있는 것 강조: 발밑에 은은하게 숨쉬는 빛 (주우면 같이 사라짐) */
    addPickupGlow(s, strength = 1) {
      if (!s) return;
      const w = Math.max(30, s.displayWidth * 1.3);
      const glow = this.add.ellipse(s.x, s.y + s.displayHeight * 0.32, w, w * 0.4, 0xfff3b0, 0.5 * strength).setDepth((s.depth || 0) - 0.5).setStrokeStyle(2, 0xfff3b0, 0.7 * strength);
      this.tweens.add({ targets: glow, alpha: 0.18 * strength, scaleX: 0.85, scaleY: 0.85, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      s.setData("pickupGlow", glow);
      s.once("destroy", () => glow.destroy());
    }

    spawnMonsters(maskLevel) {
      let defs;
      // 들판 몬스터 수는 마스크 레벨과 상관없이 같게 (Lv2 이상은 같은 구성에 능력치만 강화)
      if (true) {
        defs = [];
        for (let i = 0; i < 18; i++) {
          defs.push({
            key: "bug1",
            level: 1,
            hp: 52,
            atk: 7,
            x: 380 + Math.random() * (WORLD_W - 760),
            y: 320 + Math.random() * (FIELD_H - 640),
            speed: 40
          });
        }
        defs.push(
          { key: "fish1", level: 1, hp: 45, atk: 6, x: 720 + Math.random() * 120, y: 600 + Math.random() * 140, speed: 42 },
          { key: "fish1", level: 1, hp: 45, atk: 6, x: 1380 + Math.random() * 160, y: 880 + Math.random() * 120, speed: 42 },
          { key: "fish1", level: 1, hp: 45, atk: 6, x: 3600 + Math.random() * 300, y: 300 + Math.random() * 200, speed: 42 },
          { key: "bug2", level: 2, hp: 64, atk: 8, speed: 42, x: 3500 + Math.random() * 500, y: 1000 + Math.random() * 300 },
          {
            key: "bug2",
            level: 2,
            hp: 64,
            atk: 8,
            speed: 42,
            x: 900 + Math.random() * (WORLD_W - 1400),
            y: 480 + Math.random() * (FIELD_H - 960)
          },
          {
            key: "fish2",
            level: 2,
            hp: 58,
            atk: 7,
            speed: 44,
            x: 520 + Math.random() * (WORLD_W - 1040),
            y: 400 + Math.random() * (FIELD_H - 800),
            weakTier: true
          }
        );
      } else {
        defs = [
          { key: "fish1", level: 1, hp: 45, atk: 6, x: 700, y: 620, speed: 42 },
          { key: "fish2", level: 2, hp: 72, atk: 10, x: 1500, y: 700, speed: 52 },
          { key: "fish3", level: 3, hp: 110, atk: 14, x: 1750, y: 980, speed: 55 },
          { key: "bug1", level: 1, hp: 52, atk: 7, x: 920, y: 1070, speed: 40 },
          { key: "bug2", level: 2, hp: 82, atk: 11, x: 1320, y: 1160, speed: 48 }
        ];
        // 넓어진 오른쪽 구역에도 배치
        defs.push(
          { key: "fish1", level: 1, hp: 45, atk: 6, x: 3500, y: 300, speed: 42 },
          { key: "fish2", level: 2, hp: 72, atk: 10, x: 3800, y: 1200, speed: 52 },
          { key: "bug1", level: 1, hp: 52, atk: 7, x: 3400, y: 1250, speed: 40 },
          { key: "bug2", level: 2, hp: 82, atk: 11, x: 3950, y: 420, speed: 48 },
          { key: "bug1", level: 1, hp: 52, atk: 7, x: 2100, y: 250, speed: 40 }
        );
      }
      if (maskLevel >= 2) {
        const hpMul = 1 + 0.2 * (maskLevel - 1);
        const atkMul = 1 + 0.15 * (maskLevel - 1);
        defs.forEach((m) => {
          m.hp = Math.round(m.hp * hpMul);
          m.atk = Math.round(m.atk * atkMul);
          m.speed = Math.round(m.speed * (1 + 0.05 * (maskLevel - 1)));
        });
      }
      // 호수·상점·시작 지점 근처에는 두지 않음
      defs.forEach((m) => {
        for (let t = 0; t < 30; t++) {
          const bad = isReservedSpot(m.x, m.y, 90) || Phaser.Math.Distance.Between(m.x, m.y, PLAYER_START_X, PLAYER_START_Y) < 260;
          if (!bad) break;
          m.x = 140 + Math.random() * (WORLD_W - 280);
          m.y = 140 + Math.random() * (FIELD_H - 280);
        }
      });
      this.monsterSpawnPool = defs.map((m) => ({ ...m }));
      this.monsterSpawnTarget = defs.length;
      // LV1은 난이도 급상승을 막기 위해 리젠 템포를 조금 느리게
      this.monsterRespawnIntervalMs = maskLevel === 1 ? 7000 : 6000;
      // DAY 1·2는 맵에 깔린 몬스터 수를 줄여서 시작 (DAY 1 절반 · DAY 2 3/4)
      const startN = Math.max(3, Math.round(defs.length * fieldMonsterDensity(Math.floor((this.elapsed || 0) / CYCLE_TOTAL_SECONDS))));
      Phaser.Utils.Array.Shuffle(defs.slice()).slice(0, startN).forEach((m) => this.spawnMonsterEntity(m, false));
      // 가운데 큰 검은 물: 레벨3 주황 몬스터 2마리
      for (let i = 0; i < 2; i++) this.spawnLakeMonster(false);
      this.lakeRespawnAt = 0;
    }

    spawnMonsterEntity(def, fromRespawn) {
      const m = { ...def };
      if (fromRespawn) {
        const pos = this.pickRespawnPoint();
        if (!pos) return null;
        m.x = pos.x;
        m.y = pos.y;
      }
      const isMoth = m.key === "boss_moth";
      const isGlow = m.key === "glow1" || m.key === "glow2";
      const mobSheet = MOB_SHEETS[m.key] && this.textures.exists(MOB_SHEETS[m.key][0]) ? MOB_SHEETS[m.key][0] : null;
      const sprite = (isMoth
        ? this.physics.add.sprite(m.x, m.y, m.key, 4)
        : isGlow
          ? this.physics.add.sprite(m.x, m.y, m.key, 0)
          : mobSheet
            ? this.physics.add.sprite(m.x, m.y, mobSheet, 0)
            : this.physics.add.image(m.x, m.y, m.key)
      ).setInteractive();
      if (mobSheet) sprite.setData("dirSheet", true);
      const isBoss = m.level >= 3;
      // 크기 비율: 게임화면 PSD 기준(캐릭터 108 대비) — 걷는 물고기≈0.92, 헤엄 물고기≈0.4, 벌레≈0.45
      let targetH = m.key === "fish1" ? 44 : m.key === "bug2" ? 92 : m.level === 1 ? 50 : m.level === 2 ? 98 : 168;
      if (this.maskLevel === 1 && m.key === "fish2" && m.weakTier) {
        targetH = Math.round(targetH * 1.24);
      } else if (m.weakTier && m.level === 2) {
        targetH = Math.round(targetH * 0.88);
      }
      if (this.maskLevel === 1 && m.key === "bug2") targetH = Math.round(targetH * 1.2);
      if (m.key === "decoGhost") targetH = 82;
      if (isMoth) targetH = 232;
      if (mobSheet && m.key === "bug1") targetH = Math.round(targetH * 1.1);
      if (mobSheet && m.key === "fish1") targetH = Math.round(targetH * 1.15);
      if (m.key === "glow1") targetH = 64;
      if (m.key === "glow2") targetH = 66;
      fitToHeight(sprite, targetH);
      if (isMoth) {
        this.ensureMothAnims();
        // 그림 여백(빛 번짐)을 빼고 몸통에만 충돌 판정
        sprite.body.setSize(150, 140).setOffset((337 - 150) / 2, 240 - 140);
        sprite.setData("barY", 98);
        sprite.setData("tagY", 122);
        sprite.setData("feetPad", 40);
        sprite.setData("mothBusy", true);
        sprite.play("mothAppear");
        sprite.once("animationcomplete", () => {
          sprite.setData("mothBusy", false);
          if (sprite.active) sprite.play("mothFly");
        });
      }
      // fishmutant lv1: 통통 튀는 느낌의 반복 모션
      sprite.setData("baseSX", sprite.scaleX);
      sprite.setData("baseSY", sprite.scaleY);
      sprite.setData("faceKey", m.key);
      if (m.key === "glow2") {
        // 날아다니는 발광벌레: 둥실둥실
        const idle = this.tweens.add({ targets: sprite, scaleY: { from: sprite.scaleY * 0.95, to: sprite.scaleY * 1.05 }, duration: 380, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        sprite.setData("idleTween", idle);
      }
      if (m.key === "fish1") {
        const baseScaleX = sprite.scaleX;
        const baseScaleY = sprite.scaleY;
        const idle = this.tweens.add({
          targets: sprite,
          scaleY: { from: baseScaleY * 0.92, to: baseScaleY * 1.08 },
          scaleX: { from: baseScaleX * 1.06, to: baseScaleX * 0.94 },
          duration: 260,
          yoyo: true,
          repeat: -1,
          ease: "Sine.easeInOut"
        });
        sprite.setData("idleTween", idle);
      }
      const hpBar = this.createMonsterHpBar(m.x, m.y - (sprite.getData("barY") || (isBoss ? 78 : 42)));
      // 전체 난이도 완화(체력 -14%, 공격력 -20%) + 초반 DAY 1~3은 추가로 약하게
      const early = isBoss ? 1 : earlyDayEase(Math.floor((this.elapsed || 0) / CYCLE_TOTAL_SECONDS));
      const mHp = Math.max(1, Math.round((isBoss ? m.hp * 2.3 : m.hp) * EASE_HP * early));
      const mAtk = (isBoss ? Math.floor(m.atk * 1.8) : m.atk) * EASE_ATK * early;
      sprite.setData("monster", {
        level: m.level,
        hp: mHp,
        maxHp: mHp,
        atk: mAtk,
        baseSpeed: isBoss ? Math.floor(m.speed * 1.15) : m.speed,
        isBoss,
        canHitAt: 0
      });
      sprite.setData("hpBar", hpBar);
      sprite.setData("monsterSprite", sprite);
      this.monsters.add(sprite);
      if (isBoss) {
        const bossTag = this.add
          .text(sprite.x, sprite.y - (sprite.getData("tagY") || 105), "BOSS", {
            fontSize: "20px",
            color: "#ffb3cf",
            fontStyle: "bold"
          })
          .setOrigin(0.5)
          .setDepth(950);
        sprite.setData("bossTag", bossTag);
        if (!isMoth) this.tweens.add({
          targets: sprite,
          scaleX: { from: sprite.scaleX * 0.6, to: sprite.scaleX },
          scaleY: { from: sprite.scaleY * 0.6, to: sprite.scaleY },
          alpha: { from: 0, to: 1 },
          duration: 420,
          ease: "Back.easeOut"
        });
        this.tweens.add({
          targets: bossTag,
          alpha: { from: 0.45, to: 1 },
          yoyo: true,
          repeat: -1,
          duration: 500
        });
        if (!fromRespawn && !m.noAlert) this.showBossAlert(sprite.x, sprite.y);
      }
      return sprite;
    }

    pickRespawnPoint() {
      const px = this.player ? this.player.x : WORLD_W / 2;
      const py = this.player ? this.player.y : FIELD_H / 2;
      for (let i = 0; i < MONSTER_RESPAWN_TRIES; i++) {
        const x = 140 + Math.random() * (WORLD_W - 280);
        const y = 140 + Math.random() * (FIELD_H - 280);
        if (Phaser.Math.Distance.Between(px, py, x, y) < MONSTER_RESPAWN_SAFE_DISTANCE) continue;
        if (isReservedSpot(x, y, 90)) continue;
        return { x, y };
      }
      return null;
    }

    pickObjectRespawnPoint() {
      const px = this.player ? this.player.x : WORLD_W / 2;
      const py = this.player ? this.player.y : FIELD_H / 2;
      for (let i = 0; i < OBJECT_RESPAWN_TRIES; i++) {
        const x = 120 + Math.random() * (WORLD_W - 240);
        const y = 120 + Math.random() * (FIELD_H - 240);
        if (Phaser.Math.Distance.Between(px, py, x, y) < OBJECT_RESPAWN_SAFE_DISTANCE) continue;
        if (isReservedSpot(x, y, 70)) continue;
        const nearFire = (this.fireSources || []).some((f) => Phaser.Math.Distance.Between(f.x, f.y, x, y) < 80);
        if (nearFire) continue;
        return { x, y };
      }
      return null;
    }

    spawnBreakableObjectFromTemplate(tpl) {
      if (!tpl || !tpl.key || !tpl.objType) return null;
      const pos = this.pickObjectRespawnPoint();
      if (!pos) return null;
      const obj = this.add.image(pos.x, pos.y, tpl.key);
      const varMul = 0.9 + Math.random() * 0.2;
      fitToHeight(obj, Math.max(28, Math.round((tpl.targetH || 56) * varMul))).setAlpha(0.95);
      const hp = tpl.hp || (tpl.objType === "tree" ? 40 : tpl.objType === "rock" ? 58 : tpl.objType === "bone" ? 22 : 50);
      obj.setInteractive();
      obj.setData("objectSprite", obj);
      obj.setData("breakable", true);
      obj.setData("objType", tpl.objType);
      obj.setData("hp", hp);
      obj.setData("maxHp", hp);
      this.ySort(obj);
      if (obj.displayHeight > 95 && this.occluders) this.occluders.push(obj);
      this.worldObjects.add(obj);
      this.tweens.add({
        targets: obj,
        alpha: { from: 0, to: 0.95 },
        duration: 220,
        ease: "Cubic.easeOut"
      });
      return obj;
    }

    pickMushroomRespawnPoint() {
      const px = this.player ? this.player.x : WORLD_W / 2;
      const py = this.player ? this.player.y : FIELD_H / 2;
      for (let i = 0; i < MUSHROOM_RESPAWN_TRIES; i++) {
        const x = 110 + Math.random() * (WORLD_W - 220);
        const y = 110 + Math.random() * (FIELD_H - 220);
        if (Phaser.Math.Distance.Between(px, py, x, y) < 170) continue;
        if (isReservedSpot(x, y, 60)) continue;
        const nearFire = (this.fireSources || []).some((f) => Phaser.Math.Distance.Between(f.x, f.y, x, y) < 70);
        if (nearFire) continue;
        return { x, y };
      }
      return null;
    }

    tryRespawnMushrooms(dt) {
      // 기존 "맵 버섯 모두 채집 보상" 사이클을 유지하기 위해
      // 보상 후(total=0) 다음 무리를 일정 시간 뒤 새로 생성
      if (!this.mushroomPickups || this.mushroomPickups.length > 0) return;
      if ((this.mushroomsOnMapTotal || 0) !== 0) return;
      this.mushroomRespawnElapsed += dt;
      if (this.mushroomRespawnElapsed < MUSHROOM_RESPAWN_INTERVAL_MS) return;
      this.mushroomRespawnElapsed = 0;
      const spawnCount = this.maskLevel <= 1 ? 6 : 8;
      for (let i = 0; i < spawnCount; i++) {
        const pos = this.pickMushroomRespawnPoint();
        if (!pos) continue;
        this.spawnSingleMushroomAt(pos.x, pos.y);
      }
      if (this.mushroomsOnMapTotal > 0) {
        this.flashInfo("새로운 버섯 무리가 자라났어요.");
      }
    }

    tryRespawnMonster(dt) {
      if (!this.monsters || !this.monsterSpawnPool || this.monsterSpawnPool.length === 0) return;
      // DAY 20에 가까울수록 몬스터 수 증가(DAY 20 무렵 약 2.1배) + 다시 나타나는 속도도 빨라짐
      const dayIdx = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS);
      const growth = 1 + Math.min(dayIdx, ESCAPE_DAY - 1) * 0.06;
      const target = Math.round((this.monsterSpawnTarget || this.monsterSpawnPool.length) * growth * fieldMonsterDensity(dayIdx));
      // 호수 몬스터는 따로 관리
      let alive = 0;
      this.monsters.getChildren().forEach((m) => {
        if (m.active && !m.getData("lake") && !m.getData("raid") && !m.getData("grave") && !m.getData("wave")) alive++;
      });
      this.tryRespawnLakeMonster();
      if (alive >= target) {
        this.monsterRespawnElapsed = 0;
        return;
      }
      this.monsterRespawnElapsed += dt;
      if (this.monsterRespawnElapsed < this.monsterRespawnIntervalMs * Math.max(0.45, 1 - dayIdx * 0.03)) return;
      this.monsterRespawnElapsed = 0;
      const missing = Math.max(1, target - alive);
      const maxStep = Math.max(1, Math.ceil(target * 0.34));
      const spawnCount = Math.min(missing, maxStep);
      for (let i = 0; i < spawnCount; i++) {
        const base = Phaser.Utils.Array.GetRandom(this.monsterSpawnPool);
        if (!base) break;
        this.spawnMonsterEntity(base, true);
      }
    }

    tryRespawnBreakableObjects(dt) {
      if (!this.worldObjects || !this.breakableSpawnPool || this.breakableSpawnPool.length === 0) return;
      const target = this.breakableSpawnTarget || this.breakableSpawnPool.length;
      let alive = 0;
      this.worldObjects.getChildren().forEach((o) => {
        if (o && o.active && o.getData && o.getData("breakable") && !o.getData("grave")) alive++;
      });
      if (alive >= target) {
        this.objectRespawnElapsed = 0;
        return;
      }
      this.objectRespawnElapsed += dt;
      const interval = this.maskLevel <= 1 ? 6200 : 4700;
      if (this.objectRespawnElapsed < interval) return;
      this.objectRespawnElapsed = 0;
      const missing = Math.max(1, target - alive);
      const spawnCount = Math.min(missing, Math.max(1, Math.ceil(target * 0.18)));
      for (let i = 0; i < spawnCount; i++) {
        const tpl = Phaser.Utils.Array.GetRandom(this.breakableSpawnPool);
        if (!tpl) break;
        this.spawnBreakableObjectFromTemplate(tpl);
      }
    }

    tryRespawnLakeMonster() {
      if (!this.lakeRespawnAt || this.time.now < this.lakeRespawnAt) return;
      let n = 0;
      this.monsters.getChildren().forEach((m) => {
        if (m.active && m.getData("lake") && !m.getData("monster")?.dying) n++;
      });
      if (n >= 2) {
        this.lakeRespawnAt = 0;
        return;
      }
      this.lakeRespawnAt = this.time.now + 35000;
      this.spawnLakeMonster(true);
    }

    showBossAlert(x, y) {
      const alert = this.add
        .text(x, y - 150, "BOSS 등장!", {
          fontSize: "34px",
          color: "#ff9ec5",
          fontStyle: "bold"
        })
        .setOrigin(0.5)
        .setDepth(980);
      this.tweens.add({
        targets: alert,
        y: y - 190,
        alpha: 0,
        duration: 1300,
        onComplete: () => alert.destroy()
      });
    }

    createMonsterHpBar(x, y) {
      const wrap = this.add.container(x, y);
      const bg = this.add.rectangle(0, 0, 42, 7, 0x1a1a1a, 0.85).setStrokeStyle(1, 0xffffff, 0.25);
      const fill = this.add.rectangle(-20, 0, 38, 5, 0xff6b6b, 1).setOrigin(0, 0.5);
      wrap.add([bg, fill]);
      wrap.setDepth(900);
      wrap.setData("fill", fill);
      return wrap;
    }

    discardSlot(i) {
      if (i < 0 || i >= SLOT_COUNT || !this.inventory[i]) return;
      this.inventory[i] = null;
      if (this.equippedSlot === i) {
        const nw = this.inventory.findIndex((e) => e && e.slotKind === "weapon");
        const na = this.inventory.findIndex((e) => !!e);
        if (nw >= 0) this.equippedSlot = nw;
        else if (na >= 0) this.equippedSlot = na;
        else this.equippedSlot = 0;
      }
      const ent = this.inventory[this.equippedSlot];
      this.equippedWeapon = ent && ent.slotKind === "weapon" ? ent : null;
      this.flashInfo("버렸어요.");
    }

    openDiscardConfirm(slotIndex) {
      if (this.isPaused || this.isGameOver || this.tutorialBlocksPlay) return;
      if (slotIndex == null || slotIndex < 0 || slotIndex >= SLOT_COUNT || !this.inventory[slotIndex]) return;
      this.pendingDiscardSlot = slotIndex;
      const ent = this.inventory[slotIndex];
      const cnt = ent?.slotKind === "item" && (ent.count || 1) > 1 ? ` ×${ent.count}` : "";
      if (this.discardConfirmText) this.discardConfirmText.setText(`「${displayName(ent)}${cnt}」을(를)\n정말 버릴까요?`);
      if (this.discardConfirmOverlay) this.discardConfirmOverlay.setVisible(true);
      this.isDiscardConfirmOpen = true;
      if (this.physics?.world) this.physics.world.isPaused = true;
      this.slotIcons?.forEach((ic) => {
        if (ic && ic.input) this.input.setDraggable(ic, false);
      });
    }

    closeDiscardConfirm(cancelled) {
      if (!this.isDiscardConfirmOpen) return;
      if (this.discardConfirmOverlay) this.discardConfirmOverlay.setVisible(false);
      this.isDiscardConfirmOpen = false;
      this.pendingDiscardSlot = -1;
      if (this.physics?.world && !this.isPaused && !this.isGameOver && !this.tutorialBlocksPlay) {
        this.physics.world.isPaused = false;
      }
      this.updateWeaponInHand();
      if (cancelled) this.flashInfo("버리기를 취소했어요.");
    }

    selectSlot(i) {
      this.equippedSlot = Phaser.Math.Clamp(i, 0, SLOT_COUNT - 1);
      const ent = this.inventory[this.equippedSlot];
      this.equippedWeapon = ent && ent.slotKind === "weapon" ? ent : null;
      this.updateWeaponInHand();
    }

    isMushroomWorldObject(go) {
      if (!go || !go.active || !go.texture || !go.texture.key) return false;
      const k = go.texture.key;
      return k === "objMushroom1" || k === "objMushroom2" || k === "objMushroom3" || k === "objMushroom4";
    }

    /** 월드 클릭 지점에 가장 가까운 버섯 1회 채집(카메라 getWorldPoint + 화면 bounds, 플레이어 거리 무시) */
    tryPickMushroomAtPointer(pointer) {
      if (this.isPaused || this.isGameOver) return false;
      if (this.isPointerOnHud((pointer.x / UI_ZOOM), (pointer.y / UI_ZOOM))) return false;
      if (this.isMobile) {
        if ((pointer.x / UI_ZOOM) < 210 && (pointer.y / UI_ZOOM) > GAME_H - 210) return false;
        if ((pointer.x / UI_ZOOM) > GAME_W - 210 && (pointer.y / UI_ZOOM) > GAME_H - 210) return false;
      }
      const cam = this.cameras.main;
      if (!cam || !this.player) return false;
      const wp = cam.getWorldPoint(pointer.x, pointer.y);
      const wx = wp.x;
      const wy = wp.y;

      let list = this.mushroomPickups;
      if (!list || list.length === 0) {
        list = this.children.list.filter((ch) => this.isMushroomWorldObject(ch) && ch.getData && ch.getData("mushroomPickup"));
      }

      let best = null;
      let bestClickD = Infinity;
      const pad = 14;
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!this.isMushroomWorldObject(m) || !m.getData("mushroomPickup")) continue;
        let hit = false;
        try {
          const b = m.getBounds();
          hit =
            wx >= b.x - pad &&
            wx <= b.x + b.width + pad &&
            wy >= b.y - pad &&
            wy <= b.y + b.height + pad;
        } catch {
          hit = false;
        }
        const pickR = Math.max(140, Math.max(m.displayWidth || 56, m.displayHeight || 56) * 0.75);
        const dClick = Phaser.Math.Distance.Between(wx, wy, m.x, m.y);
        // 버섯 그림을 직접 눌렀을 때만 줍기 (그 외 클릭은 공격으로)
        if (!hit || dClick > pickR) continue;
        if (dClick < bestClickD) {
          bestClickD = dClick;
          best = m;
        }
      }

      if (!best && false) {
        let nearD = Infinity;
        for (let i = 0; i < list.length; i++) {
          const m = list[i];
          if (!this.isMushroomWorldObject(m) || !m.getData("mushroomPickup")) continue;
          const dp = dist(this.player, m);
          if (dp <= MUSHROOM_STAND_GATHER_R && dp < nearD) {
            nearD = dp;
            best = m;
          }
        }
      }

      if (!best) return false;
      return this.tryGatherMushroom(best, true);
    }

    /** E 키: 채집 거리 안에서 가장 가까운 버섯(01~04) */
    tryGatherNearestMushroomWithKey() {
      if (this.isPaused || this.isGameOver || !this.player) return false;
      let list = this.mushroomPickups;
      if (!list || list.length === 0) {
        list = this.children.list.filter(
          (ch) => this.isMushroomWorldObject(ch) && ch.getData && ch.getData("mushroomPickup")
        );
      }
      let best = null;
      let bestD = Infinity;
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!this.isMushroomWorldObject(m) || !m.getData("mushroomPickup")) continue;
        const d = dist(this.player, m);
        if (d <= MUSHROOM_GATHER_KEY_RANGE && d < bestD) {
          bestD = d;
          best = m;
        }
      }
      if (!best) return false;
      return this.tryGatherMushroom(best, false);
    }

    mushroomHealFloat() {
      const t = this.add
        .text(this.player.x, this.player.y - 56, `+${MUSHROOM_HP_HEAL}`, {
          fontSize: "20px",
          color: "#8eff9a",
          fontStyle: "bold"
        })
        .setOrigin(0.5)
        .setDepth(960);
      this.tweens.add({
        targets: t,
        y: this.player.y - 76,
        alpha: 0,
        duration: 650,
        ease: "Cubic.easeOut",
        onComplete: () => t.destroy()
      });
    }

    /** 맵에 남은 버섯을 모두 채집하면 objMushroom4 아이콘 아이템 1개 */
    tryGatherMushroom(sprite, fromPointerOrClick = false) {
      if (this.isPaused || this.isGameOver) return false;
      if (!sprite || !sprite.active || !sprite.getData("mushroomPickup")) return false;
      if (!fromPointerOrClick && dist(this.player, sprite) > MUSHROOM_GATHER_RANGE) {
        this.flashInfo("가까이 가서 클릭해 주세요.");
        return false;
      }
      const total = this.mushroomsOnMapTotal || 0;
      const next = this.mushroomsGatheredCount + 1;
      const completes = total > 0 && next >= total;
      if (completes && this.inventory.every((x) => x != null)) {
        this.flashInfo("보상을 넣을 빈 슬롯이 필요해요.");
        return false;
      }
      const arr = this.mushroomPickups;
      if (arr) {
        const ix = arr.indexOf(sprite);
        if (ix !== -1) arr.splice(ix, 1);
      }
      sprite.disableInteractive();
      if (sprite.data && typeof sprite.data.remove === "function") {
        sprite.data.remove("mushroomPickup");
      } else if (typeof sprite.removeData === "function") {
        sprite.removeData("mushroomPickup");
      }
      this.hp = Math.min(this.maxHp, this.hp + MUSHROOM_HP_HEAL);
      this.updateGauges();
      this.mushroomHealFloat();
      this.bumpDaily("mush");
      // 버섯 채취: '뽁' 뽑는 소리 → 이어서 먹는 소리
      playSfx(this, "sfxPluck", 0.6);
      this.time.delayedCall(120, () => playSfx(this, "sfxEat", 0.4));
      this.tweens.add({
        targets: sprite,
        alpha: 0,
        scaleX: sprite.scaleX * 0.55,
        scaleY: sprite.scaleY * 0.55,
        duration: 180,
        ease: "Cubic.easeIn",
        onComplete: () => sprite.destroy()
      });
      this.mushroomsGatheredCount = next;
      this.bumpQuestMushroom();
      if (completes) {
        const slot = this.inventory.findIndex((x) => x == null);
        if (slot < 0) {
          this.flashInfo("슬롯이 가득 찼어요.");
          return false;
        }
        this.inventory[slot] = createItemStack("mushroom_medley", "objMushroom4", 1);
        this.mushroomsGatheredCount = 0;
        this.mushroomsOnMapTotal = 0;
        this.flashInfo("맵의 버섯을 모두 채집했어요! (인벤: 산나물 꾸러미)");
        this.updateWeaponInHand();
        return true;
      }
      this.flashInfo(`버섯 채집 ${this.mushroomsGatheredCount}/${total} · HP +${MUSHROOM_HP_HEAL}`);
      return true;
    }

    tryPickup(dropSprite) {
      const d = dropSprite.getData("drop");
      if (!d) return;
      if (dist(this.player, dropSprite) > 95) return this.flashInfo("가까이 가서 클릭해 주세요.");

      if (d.kind === "weapon") {
        const weapon = WEAPONS.find((w) => w.id === d.id);
        if (!weapon) return;
        const slot = this.inventory.findIndex((x) => x == null);
        if (slot >= 0) {
          this.inventory[slot] = createWeaponInstance(weapon);
          this.flashInfo(`${displayName(weapon.id)} 획득!`);
        } else {
          const bagSlot = this.bag.findIndex((x) => x == null);
          if (bagSlot < 0) return this.flashInfo("슬롯과 가방이 모두 가득 찼어요.");
          this.bag[bagSlot] = createWeaponInstance(weapon);
          this.flashInfo(`${displayName(weapon.id)} 획득 → 가방`);
          this.refreshBagHud();
        }
      } else {
        const texKey = d.key || itemTextureKeyForId(d.id);
        const had = countItemInInventory(this.inventory, d.id) + countItemInInventory(this.bag || [], d.id);
        const add = addItemAcross(this.inventory, this.bag, d.id, texKey, 1);
        if (!add.ok) return this.flashInfo("슬롯과 가방이 모두 가득 찼어요.");
        this.flashInfo(had > 0 ? `${displayName(d.id)} +1${add.toBag ? " (가방)" : ""}` : `${displayName(d.id)} 획득!${add.toBag ? " → 가방" : ""}`);
        if (add.toBag || this.bagOpen) this.refreshBagHud();
      }
      // 획득 연출: 효과음 + 캐릭터 쪽으로 쏙 빨려 들어감
      playSfx(this, d.kind === "weapon" ? "sfxPickupWeapon" : "sfxPickup", 0.45);
      dropSprite.disableInteractive();
      dropSprite.setData("drop", null);
      this.drops?.remove(dropSprite);
      this.tweens.add({
        targets: dropSprite,
        x: this.player.x,
        y: this.player.y - 20,
        scaleX: dropSprite.scaleX * 0.3,
        scaleY: dropSprite.scaleY * 0.3,
        alpha: 0.2,
        duration: 220,
        ease: "Back.easeIn",
        onComplete: () => dropSprite.destroy()
      });
      this.updateWeaponInHand();
    }

    isNearCraftingFire() {
      return (this.fireSources || []).some((f) =>
        Phaser.Math.Distance.Between(this.player.x, this.player.y, f.x, f.y) <= FIRE_CRAFT_RADIUS
      );
    }

    reconcileEquippedSlotAfterChange() {
      if (this.inventory[this.equippedSlot]) return;
      const fi = this.inventory.findIndex((e) => !!e);
      this.equippedSlot = fi >= 0 ? fi : 0;
      const ent = this.inventory[this.equippedSlot];
      this.equippedWeapon = ent && ent.slotKind === "weapon" ? ent : null;
    }

    /** 나무 3개 → 휴대용 모닥불. 불 근처만. (가방 재료도 사용) */
    tryCraftCampfire() {
      const st = this.getCraftStateById("campfire");
      if (!st.canCraft) return st.reason;
      payCostsAcross(this.inventory, this.bag, { wood: 3 });
      const add = addItemAcross(this.inventory, this.bag, "campfire", itemTextureKeyForId("campfire"), 1);
      if (!add.ok) return "full";
      if (add.slot >= 0) this.equippedSlot = add.slot;
      this.bumpQuestCraft();
      return "ok";
    }

    /** 나무 1 + 바위 1 → 도끼. 불 근처만. (가방 재료도 사용) */
    tryCraftAxe() {
      const axeDef = WEAPONS.find((x) => x.id === "axe_lv1");
      if (!axeDef) return "need";
      const st = this.getCraftStateById("axe");
      if (!st.canCraft) return st.reason;
      payCostsAcross(this.inventory, this.bag, { wood: 1, rock: 1 });
      const r = this.putCraftedWeapon(axeDef);
      if (r === "ok") this.bumpQuestCraft();
      return r;
    }

    /** 나무 1 + 바위 2 → 곡괭이. 불 근처만. (가방 재료도 사용) */
    tryCraftPickaxe() {
      const def = WEAPONS.find((x) => x.id === "pickaxe_lv1");
      if (!def) return "need";
      const st = this.getCraftStateById("pickaxe");
      if (!st.canCraft) return st.reason;
      payCostsAcross(this.inventory, this.bag, { wood: 1, rock: 2 });
      const r = this.putCraftedWeapon(def);
      if (r === "ok") this.bumpQuestCraft();
      return r;
    }

    /** 직접 만든 도구: 현수는 손재주로 내구도 +60% */
    craftedWeapon(def) {
      const inst = createWeaponInstance(def);
      if (this.stats?.crafter) {
        inst.maxDurability = Math.round(inst.maxDurability * 1.6);
        inst.durability = inst.maxDurability;
        this.time.delayedCall(1300, () => this.flashInfo(`현수의 손재주! ${displayName(def.id)} 내구도 +60%`));
      }
      return inst;
    }

    /** 곡괭이(1나무+2바위) 우선 → 안 되면 도끼(1+1). 나무/바위 어느 슬롯에서 E 써도 동일. */
    tryCraftPickaxeThenAxe() {
      let r = this.tryCraftPickaxe();
      if (r === "ok") return "pickaxe";
      const pickFail = r;
      r = this.tryCraftAxe();
      if (r === "ok") return "axe";
      if (r === "full" || pickFail === "full") return "full";
      if (r === "fire" || pickFail === "fire") return "fire";
      return "need";
    }

    /** 휴대 모닥불 아이템 설치 → 맵에 불 추가 */
    tryPlaceCampfire() {
      const d = 52;
      const px = this.player.x + (this.playerFacingLeft ? -d : d);
      const py = this.player.y + 10;
      if (
        (this.fireSources || []).some(
          (f) => Phaser.Math.Distance.Between(px, py, f.x, f.y) < PLACED_FIRE_MIN_GAP
        )
      ) {
        return "tooclose";
      }
      this.decrementEquippedItemStack(1);
      const img = this.add.image(px, py, "objFire");
      fitToHeight(img, 86).setAlpha(0.95);
      this.attachFxFireGlow(img, 86);
      this.reconcileEquippedSlotAfterChange();
      return "ok";
    }

    /** 울타리/함정을 캐릭터 앞에 설치 */
    /**
     * 울타리 칸 계산: 바라보는 방향 앞의 격자선 위에 한 칸(72px)짜리 울타리.
     * 위·아래를 보면 가로 울타리, 옆을 보면 세로 울타리. 격자 위에 놓이므로 옆에 치면 끝끼리 이어짐.
     */
    fenceSlotAhead() {
      const G = FENCE_GRID;
      const fx = this.player.x;
      const fy = this.player.y + 40;
      const dir = this.lalaDir || "front";
      if (dir === "side") {
        const right = !this.playerFacingLeft;
        const lx = right ? Math.ceil((fx + 22) / G) * G : Math.floor((fx - 22) / G) * G;
        const r = Math.floor(fy / G);
        return { o: "v", x: lx, y0: r * G, key: `v:${lx}:${r * G}`, cx: lx, cy: r * G + G / 2 };
      }
      const down = dir !== "back";
      const ly = down ? Math.ceil((fy + 14) / G) * G : Math.floor((fy - 30) / G) * G;
      const c = Math.floor(fx / G);
      return { o: "h", x0: c * G, y: ly, key: `h:${c * G}:${ly}`, cx: c * G + G / 2, cy: ly };
    }

    /** 울타리를 들고 있으면 설치될 자리를 반투명으로 미리 보여줌 (이미 있으면 붉게) */
    updateFencePreview() {
      const ent = this.inventory?.[this.equippedSlot];
      const show = ent && ent.slotKind === "item" && (ent.itemId === "fence" || ent.itemId === "stonefence") && !this.isGameOver && !this.isPaused;
      if (!show) {
        if (this.fencePreview) this.fencePreview.setVisible(false);
        return;
      }
      const slot = this.fenceSlotAhead();
      const G = FENCE_GRID;
      const tex = slot.o === "h" ? "placedFence" : "placedFenceV";
      if (!this.fencePreview) this.fencePreview = this.add.image(0, 0, tex).setAlpha(0.45);
      const pv = this.fencePreview.setVisible(true);
      if (pv.texture.key !== tex) pv.setTexture(tex);
      if (slot.o === "h") pv.setOrigin(0.5, 0.92).setScale((G + 6) / pv.width).setPosition(slot.cx, slot.y);
      else pv.setOrigin(0.5, (215 + 176) / 413).setScale(G / 215).setPosition(slot.x, slot.y0 + G);
      const bad = !!this.fenceMap?.get(slot.key)?.active || Math.abs(slot.cy - FENCE_Y) < 50;
      if (bad) pv.setTint(0xff6b6b);
      else pv.setTint(ent.itemId === "stonefence" ? 0xc9d0e0 : 0xfff6c8);
      pv.setDepth(100 + (pv.y + 2) * 0.1);
    }

    /** 등불: 빛 반경 안의 몬스터는 55% 속도로 느려짐. 최대 4개(넘으면 가장 오래된 것부터 꺼짐) */
    placeLantern(px, py) {
      this.lanterns = this.lanterns || [];
      if (this.lanterns.length >= 4) {
        const old = this.lanterns.shift();
        [old.img, old.glow, old.ring].forEach((o) => o?.destroy());
        this.flashInfo("등불은 4개까지예요 · 가장 오래된 등불이 꺼졌어요");
      }
      const img = this.add.image(px, py, "placedLantern").setOrigin(0.5, 0.92);
      fitToHeight(img, 58);
      this.ySort(img);
      const glow = fitToHeight(this.add.image(px, py - 22, "fxFireGlow"), 150).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.5).setTint(0xfff0a0).setDepth(3);
      this.tweens.add({ targets: glow, alpha: { from: 0.32, to: 0.6 }, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const ring = this.add.ellipse(px, py, LANTERN_R * 2, LANTERN_R * 1.2, 0xfff0a0, 0.05).setStrokeStyle(2, 0xfff0a0, 0.22).setDepth(2);
      img.setScale(img.scaleX * 0.6, img.scaleY * 1.2);
      this.tweens.add({ targets: img, scaleX: img.scaleX / 0.6, scaleY: img.scaleY / 1.2, duration: 260, ease: "Back.easeOut" });
      this.lanterns.push({ x: px, y: py, img, glow, ring });
    }

    inLanternLight(m) {
      const L = this.lanterns;
      if (!L || !L.length) return false;
      for (let i = 0; i < L.length; i++) {
        const dx = m.x - L[i].x;
        const dy = (m.y - L[i].y) / 0.6;
        if (dx * dx + dy * dy < LANTERN_R * LANTERN_R) return true;
      }
      return false;
    }

    placeFenceAt(slot, stone = false) {
      const G = FENCE_GRID;
      this.fenceMap = this.fenceMap || new Map();
      let img;
      let z;
      if (slot.o === "h") {
        img = this.add.image(slot.cx, slot.y, stone ? "placedFenceStone" : "placedFence").setOrigin(0.5, 0.92);
        img.setScale((G + 6) / img.width);
        z = this.add.zone(slot.cx, slot.y - 8, G, 20);
      } else {
        img = this.add.image(slot.x, slot.y0 + G, stone ? "placedFenceVStone" : "placedFenceV").setOrigin(0.5, (215 + 176) / 413);
        img.setScale(G / 215);
        z = this.add.zone(slot.x, slot.y0 + G / 2 - 4, 20, G + 4);
      }
      this.ySort(img);
      this.defFences.add(z);
      z.setData("img", img);
      z.setData("fenceKey", slot.key);
      z.setData("stone", !!stone);
      z.setData("hp", (this.stats?.crafter ? 120 : 80) * (stone ? 2.5 : 1));
      z.setData("maxHp", z.getData("hp"));
      this.fenceMap.set(slot.key, z);
      const sx = img.scaleX;
      const sy = img.scaleY;
      img.setScale(sx * 0.6, sy * 1.2);
      this.tweens.add({ targets: img, scaleX: sx, scaleY: sy, duration: 260, ease: "Back.easeOut" });
    }

    placeDefense(id) {
      if (id === "lantern") {
        const px = this.player.x + (this.playerFacingLeft ? -62 : 62);
        const py = this.player.y + 40;
        if (inShopArea(px, py) || Math.abs(py - FENCE_Y) < 40) return "no";
        this.decrementEquippedItemStack(1);
        this.placeLantern(px, py);
        this.reconcileEquippedSlotAfterChange();
        return "ok";
      }
      if (id === "fence" || id === "stonefence") {
        const slot = this.fenceSlotAhead();
        if (this.fenceMap?.get(slot.key)?.active) return "dup";
        if (isReservedSpot(slot.cx, slot.cy, 0) && inShopArea(slot.cx, slot.cy)) return "no";
        if (Math.abs(slot.cy - FENCE_Y) < 50) return "no";
        if (slot.cx < 40 || slot.cx > WORLD_W - 40 || slot.cy < 40 || slot.cy > WORLD_H - 40) return "no";
        this.decrementEquippedItemStack(1);
        this.placeFenceAt(slot, id === "stonefence");
        this.bumpDaily("fence");
        playSfx(this, "sfxBreakWood", 0.3);
        this.reconcileEquippedSlotAfterChange();
        return "ok";
      }
      const d = 62;
      const px = this.player.x + (this.playerFacingLeft ? -d : d);
      const py = this.player.y + 40;
      if (Math.abs(py - FENCE_Y) < 40) return "no";
      this.decrementEquippedItemStack(1);
      if (id === "catapult") {
        this.placeCatapult(px, py);
      } else if (id === "trap2") {
        const img = this.add.image(px, py, "placedTrap2").setOrigin(0.5, 0.6).setDepth(-0.6);
        img.setScale(70 / img.width);
        const z = this.add.zone(px, py, 56, 28);
        this.defTraps.add(z);
        z.setData("img", img);
        z.setData("armed", true);
        z.setData("reinforced", true);
        z.setData("uses", 3);
        this.tweens.add({ targets: img, alpha: { from: 0, to: 1 }, duration: 200 });
        // 은은한 전기 빛
        const glow = this.add.ellipse(px, py, 80, 34, 0x7ff6ff, 0.18).setDepth(-0.65).setBlendMode(Phaser.BlendModes.ADD);
        this.tweens.add({ targets: glow, alpha: { from: 0.08, to: 0.28 }, duration: 600, yoyo: true, repeat: -1 });
        z.setData("glow", glow);
      } else {
        const img = this.add.image(px, py, "placedTrap").setOrigin(0.5, 0.6).setDepth(-0.6);
        img.setScale(64 / img.width);
        const z = this.add.zone(px, py, 50, 26);
        this.defTraps.add(z);
        z.setData("img", img);
        z.setData("armed", true);
        this.tweens.add({ targets: img, alpha: { from: 0, to: 1 }, duration: 200 });
      }
      playSfx(this, "sfxBreakWood", 0.3);
      this.reconcileEquippedSlotAfterChange();
      return "ok";
    }

    onMonsterHitsFence(a, b) {
      const m = a.getData?.("monster") ? a : b;
      const z = m === a ? b : a;
      if (!z.active) return;
      const meta = m.getData("monster");
      if (!meta || meta.dying) return;
      if (this.time.now < (m.getData("fenceHitAt") || 0)) return;
      m.setData("fenceHitAt", this.time.now + 800);
      const hp = (z.getData("hp") || 0) - Math.max(4, meta.atk);
      z.setData("hp", hp);
      const img = z.getData("img");
      if (img) {
        img.setTintFill(0xffffff);
        const bt = z.getData("baseTint");
        this.time.delayedCall(60, () => img.active && (bt ? img.setTint(bt) : img.clearTint()));
        img.setAlpha(0.5 + 0.5 * Math.max(0, hp) / (z.getData("maxHp") || 80));
      }
      if (hp <= 0) {
        if (z.getData("fenceKey")) this.fenceMap?.delete(z.getData("fenceKey"));
        playBreakSound(this, z.getData("stone") ? "rock" : "tree");
        if (img) this.tweens.add({ targets: img, alpha: 0, angle: 20, y: img.y + 8, duration: 260, onComplete: () => img.destroy() });
        z.destroy();
      }
    }

    onMonsterTrap(m, z) {
      if (!z.active || !z.getData("armed")) return;
      const meta = m.getData("monster");
      if (!meta || meta.dying) return;
      if (z.getData("reinforced")) {
        this.triggerReinforcedTrap(m, z, meta);
        return;
      }
      z.setData("armed", false);
      const img = z.getData("img");
      const dmg = meta.isBoss ? 30 : 45;
      meta.hp -= dmg;
      meta.stunUntil = this.time.now + 2200;
      m.setVelocity(0, 0);
      this.damageText(m.x, m.y - 40, `${dmg}`, "crit");
      playSfx(this, "sfxHitSharp", 0.6);
      this.cameras.main.shake(120, 0.003);
      if (img) {
        img.setTint(0xff8a8a);
        this.tweens.add({ targets: img, scaleY: img.scaleY * 0.6, yoyo: true, duration: 90 });
        this.tweens.add({ targets: img, alpha: 0, delay: 1400, duration: 500, onComplete: () => img.destroy() });
      }
      this.time.delayedCall(10, () => z.active && z.destroy());
      if (meta.hp <= 0) {
        this._killByTrap = true;
        this.killMonster(m);
      }
    }

    /** 현수 전용 강화 덫: 큰 피해 + 3초 기절 + 주변 전기 충격, 3번까지 재장전 */
    triggerReinforcedTrap(m, z, meta) {
      z.setData("armed", false);
      const img = z.getData("img");
      const dmg = meta.isBoss ? 45 : 70;
      meta.hp -= dmg;
      meta.stunUntil = this.time.now + 3000;
      m.setVelocity(0, 0);
      this.damageText(m.x, m.y - 40, `${dmg}`, "crit");
      playSfx(this, "sfxHitSharp", 0.65);
      playSfx(this, "sfxBeam", 0.25);
      this.cameras.main.shake(140, 0.004);
      // 전기 충격: 주변 몬스터에게 번지는 번개
      const zx = z.x;
      const zy = z.y;
      const g = this.add.graphics().setDepth(980).setBlendMode(Phaser.BlendModes.ADD);
      const bolt = (x1, y1, x2, y2) => {
        g.lineStyle(4, 0x9ff8ff, 1);
        g.beginPath();
        g.moveTo(x1, y1);
        const n = 6;
        for (let i = 1; i < n; i++) {
          const t = i / n;
          g.lineTo(x1 + (x2 - x1) * t + Phaser.Math.Between(-12, 12), y1 + (y2 - y1) * t + Phaser.Math.Between(-12, 12));
        }
        g.lineTo(x2, y2);
        g.strokePath();
      };
      bolt(zx, zy, m.x, m.y - 20);
      this.monsters.getChildren().slice().forEach((o) => {
        const om = o.getData("monster");
        if (o === m || !o.active || !om || om.dying) return;
        if (Phaser.Math.Distance.Between(zx, zy, o.x, o.y) > 130) return;
        const d2 = om.isBoss ? 14 : 24;
        om.hp -= d2;
        om.stunUntil = this.time.now + 1200;
        bolt(zx, zy, o.x, o.y - 20);
        this.damageText(o.x, o.y - 40, `${d2}`, "normal");
        if (om.hp <= 0) this.killMonster(o);
      });
      this.tweens.add({ targets: g, alpha: 0, duration: 260, onComplete: () => g.destroy() });
      const spark = this.add.circle(zx, zy, 30, 0xcffcff, 0.9).setDepth(979).setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: spark, scale: 2.4, alpha: 0, duration: 300, onComplete: () => spark.destroy() });
      if (img) {
        img.setTint(0xbffcff);
        this.tweens.add({ targets: img, scaleY: img.scaleY * 0.6, yoyo: true, duration: 90 });
      }
      const uses = (z.getData("uses") || 1) - 1;
      z.setData("uses", uses);
      if (uses > 0) {
        // 1.6초 뒤 재장전
        this.time.delayedCall(1600, () => {
          if (!z.active) return;
          z.setData("armed", true);
          if (img && img.active) {
            img.clearTint();
            img.setAlpha(0.55 + 0.15 * uses);
          }
        });
      } else {
        const glow = z.getData("glow");
        if (glow) this.tweens.add({ targets: glow, alpha: 0, duration: 400, onComplete: () => glow.destroy() });
        if (img) this.tweens.add({ targets: img, alpha: 0, delay: 1000, duration: 500, onComplete: () => img.destroy() });
        this.time.delayedCall(10, () => z.active && z.destroy());
      }
      if (meta.hp <= 0) {
        this._killByTrap = true;
        this.killMonster(m);
      }
    }

    /** 현수 전용 투석기: 몬스터에게 막히는 구조물 + 사거리 안 몬스터에게 자동으로 돌 투척 (25발) */
    placeCatapult(px, py) {
      const img = this.add.image(px, py, "placedCatapult").setOrigin(0.5, 0.9);
      fitToHeight(img, 84);
      this.ySort(img);
      const z = this.add.zone(px, py - 10, 74, 28);
      this.defFences.add(z);
      z.setData("img", img);
      z.setData("hp", 150);
      z.setData("maxHp", 150);
      z.setData("ammo", 25);
      img.setScale(img.scaleX * 0.6, img.scaleY * 1.2);
      this.tweens.add({ targets: img, scaleX: img.scaleX / 0.6, scaleY: img.scaleY / 1.2, duration: 260, ease: "Back.easeOut" });
      const ev = this.time.addEvent({
        delay: 1500,
        loop: true,
        callback: () => {
          if (!z.active || !img.active) {
            ev.remove();
            return;
          }
          if (this.isPaused || this.isGameOver) return;
          let best = null;
          let bd = 360;
          this.monsters.getChildren().forEach((o) => {
            const om = o.getData("monster");
            if (!o.active || !om || om.dying) return;
            const d = Phaser.Math.Distance.Between(px, py, o.x, o.y);
            if (d < bd) {
              bd = d;
              best = o;
            }
          });
          if (!best) return;
          this.fireCatapult(z, img, px, py, best);
        }
      });
    }

    fireCatapult(z, img, px, py, target) {
      const ammo = (z.getData("ammo") || 0) - 1;
      z.setData("ammo", ammo);
      // 발사 반동
      const sx = img.scaleX;
      const sy = img.scaleY;
      this.tweens.add({ targets: img, scaleY: sy * 0.88, scaleX: sx * 1.06, yoyo: true, duration: 90 });
      playSfx(this, "sfxThrow", 0.4);
      const tx = target.x + (target.body?.velocity?.x || 0) * 0.35;
      const ty = target.y + (target.body?.velocity?.y || 0) * 0.35;
      const sx0 = px;
      const sy0 = py - 60;
      const rock = this.add.circle(sx0, sy0, 9, 0x9a95ae, 1).setDepth(985);
      const hl = this.add.circle(sx0 - 3, sy0 - 3, 3, 0xffffff, 0.7).setDepth(986);
      const sh = this.add.ellipse(sx0, py, 18, 7, 0x000000, 0.25).setDepth(-0.7);
      const dur = 520;
      const peak = 120;
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: dur,
        onUpdate: (tw) => {
          const t = tw.getValue();
          const x = sx0 + (tx - sx0) * t;
          const yb = sy0 + (ty - sy0) * t;
          const y = yb - Math.sin(t * Math.PI) * peak;
          rock.setPosition(x, y);
          hl.setPosition(x - 3, y - 3);
          sh.setPosition(x, py + (ty - py) * t + 10);
        },
        onComplete: () => {
          rock.destroy();
          hl.destroy();
          sh.destroy();
          this.catapultImpact(tx, ty);
        }
      });
      if (ammo <= 0) {
        this.flashInfo("투석기 돌이 다 떨어졌어요.");
        this.tweens.add({ targets: img, alpha: 0, delay: 600, duration: 500, onComplete: () => img.destroy() });
        this.time.delayedCall(10, () => z.active && z.destroy());
      } else {
        img.setAlpha(0.6 + 0.4 * (ammo / 25));
      }
    }

    catapultImpact(x, y) {
      playSfx(this, "sfxBreakRock", 0.35);
      const dust = this.add.ellipse(x, y + 8, 60, 22, 0xd6cfe6, 0.6).setDepth(-0.6);
      this.tweens.add({ targets: dust, scaleX: 1.8, scaleY: 1.6, alpha: 0, duration: 380, onComplete: () => dust.destroy() });
      for (let i = 0; i < 6; i++) {
        const c = this.add.circle(x, y, Phaser.Math.Between(3, 5), 0x9a95ae, 1).setDepth(975);
        const a = Math.random() * Math.PI * 2;
        this.tweens.add({ targets: c, x: x + Math.cos(a) * 40, y: y + Math.sin(a) * 18 - 14, alpha: 0, duration: 380, onComplete: () => c.destroy() });
      }
      this.monsters.getChildren().slice().forEach((m) => {
        const meta = m.getData("monster");
        if (!m.active || !meta || meta.dying) return;
        if (Phaser.Math.Distance.Between(x, y, m.x, m.y) > 62 + m.displayWidth * 0.25) return;
        const dmg = meta.isBoss ? 16 : 26;
        meta.hp -= dmg;
        meta.stunUntil = this.time.now + 300;
        this.damageText(m.x, m.y - m.displayHeight * 0.4, `${dmg}`, "normal");
        if (meta.hp <= 0) this.killMonster(m);
        else this.monsterHitReaction?.(m, false);
      });
    }

    /** 불 근처에서 E: 나무/바위/모닥불은 제작·설치 우선 (버섯 E보다 먼저 처리) */
    shouldPriorityCraftWithE() {
      const ent = this.inventory[this.equippedSlot];
      if (!ent || ent.slotKind !== "item") return false;
      const id = ent.itemId;
      // 모닥불 설치는 어디서든 즉시 반응해야 하므로 E 우선 처리
      if (id === "campfire" || id === "fence" || id === "stonefence" || id === "lantern" || id === "trap" || id === "trap2" || id === "catapult" || id === "potion") return true;
      if (!this.isNearCraftingFire()) return false;
      return id === "wood" || id === "rock" || id === "campfire";
    }

    /** 빠른 사용: 게이지 종류에 맞는 아이템을 핫바 → 가방 순으로 찾아 바로 사용 (들고 있는 무기는 그대로) */
    quickUse(kind) {
      if (this.isPaused || this.isGameOver || this.isShopOpen || this.isEscapeOpen || this.isNoteOpen || this.tutorialBlocksPlay || this.tutorialOverlayParts) return;
      if (this.tutorialActive) this.tutGaugeTapped = true;
      const inv = this.inventory || [];
      const bag = this.bag || [];
      const find = (ids) => {
        for (const iid of ids) {
          const i = inv.findIndex((e) => e && e.slotKind === "item" && e.itemId === iid);
          if (i >= 0) return { list: inv, i, id: iid };
          const j = bag.findIndex((e) => e && e.slotKind === "item" && e.itemId === iid);
          if (j >= 0) return { list: bag, i: j, id: iid };
        }
        return null;
      };
      let ids;
      let none;
      if (kind === "hunger") {
        if (this.hunger >= 100) return this.flashInfo("배가 불러요.");
        ids = ["food"];
        none = "먹을 식량이 없어요.";
      } else if (kind === "thirst") {
        if (this.thirst >= 100) return this.flashInfo("목마르지 않아요.");
        ids = ["water"];
        none = "마실 물이 없어요.";
      } else {
        if (this.hp >= this.maxHp) return this.flashInfo("HP가 이미 가득해요.");
        // 모자란 만큼에 맞는 가장 작은 회복템부터 (붕대 15 · 회복약 30 · 구급상자 40)
        const miss = this.maxHp - this.hp;
        const order = [
          ["bandage", 15],
          ["potion", 30],
          ["medkit", 40]
        ];
        const fit = order.filter(([, h]) => h >= miss).map(([k]) => k);
        const rest = order.filter(([, h]) => h < miss).map(([k]) => k).reverse();
        ids = [...fit, ...rest];
        none = "회복 아이템이 없어요.";
      }
      const hit = find(ids);
      if (!hit) {
        this.flashInfo(none);
        playSfx(this, "sfxDeny", 0.3);
        return;
      }
      const ent = hit.list[hit.i];
      ent.count = (ent.count || 1) - 1;
      if (ent.count <= 0) hit.list[hit.i] = null;
      this.playAnimOverride("use", 500);
      const id = hit.id;
      if (id === "food") {
        this.hunger = Math.min(100, this.hunger + 18);
        this.flashInfo("식량을 먹었어요.");
        playSfx(this, "sfxEat", 0.6);
      } else if (id === "water") {
        this.thirst = Math.min(100, this.thirst + 20);
        this.flashInfo("물을 마셨어요.");
        playSfx(this, "sfxDrink", 0.6);
      } else {
        const heal = { bandage: 15, potion: 30, medkit: 40 }[id];
        this.hp = Math.min(this.maxHp, this.hp + heal);
        this.damageText(this.player.x, this.player.y - 62, `+${heal}`, "heal");
        this.flashInfo({ bandage: "붕대를 감았어요. HP +15", potion: "회복약을 마셨어요! HP +30", medkit: "구급상자로 치료했어요! HP +40" }[id]);
        if (id === "potion") {
          playSfx(this, "sfxDrink", 0.45);
          this.time.delayedCall(260, () => playSfx(this, "sfxHeal", 0.45));
        } else {
          playSfx(this, "sfxBandage", 0.55);
          if (id === "medkit") this.time.delayedCall(320, () => playSfx(this, "sfxHeal", 0.4));
        }
      }
      this.reconcileEquippedSlotAfterChange();
      this.updateWeaponInHand();
      if (this.bagOpen) this.refreshBagHud();
    }

    useEquippedItem() {
      if (this.isPaused || this.isGameOver) return;
      if (!this.inventory || this.equippedSlot < 0 || this.equippedSlot >= SLOT_COUNT) return;
      const ent = this.inventory[this.equippedSlot];
      if (!ent || ent.slotKind !== "item") return;
      const id = ent.itemId;
      if (id === "food") {
        this.hunger = Math.min(100, this.hunger + 18);
        this.decrementEquippedItemStack(1);
        this.flashInfo("식량을 먹었어요.");
        playSfx(this, "sfxEat", 0.6);
      } else if (id === "mushroom_medley") {
        this.hp = Math.min(this.maxHp, this.hp + 9);
        this.decrementEquippedItemStack(1);
        this.flashInfo("산나물 꾸러미를 먹고 HP를 조금 회복했어요.");
        playSfx(this, "sfxEat", 0.6);
      } else if (id === "potion") {
        if (this.hp >= this.maxHp) {
          this.flashInfo("HP가 이미 가득해요.");
        } else {
          this.hp = Math.min(this.maxHp, this.hp + 30);
          this.decrementEquippedItemStack(1);
          this.damageText(this.player.x, this.player.y - 62, "+30", "heal");
          this.flashInfo("회복약을 마셨어요! HP +30");
          playSfx(this, "sfxDrink", 0.45);
          this.time.delayedCall(260, () => playSfx(this, "sfxHeal", 0.45));
        }
      } else if (id === "fence" || id === "stonefence" || id === "lantern" || id === "trap" || id === "trap2" || id === "catapult") {
        const r = this.placeDefense(id);
        const msgs = {
          fence: "울타리를 세웠어요! 몬스터를 막아줘요",
          stonefence: "돌 울타리를 세웠어요! 아주 튼튼해요",
          lantern: "등불을 놓았어요! 빛 안의 몬스터는 느려져요",
          trap: "함정을 설치했어요! 몬스터가 밟으면 큰 피해",
          trap2: "강화 덫 설치! 전기 충격으로 주변까지 3번 작동해요",
          catapult: "투석기 설치! 가까운 몬스터에게 자동으로 돌을 날려요"
        };
        if (r === "ok") {
          this.flashInfo(msgs[id]);
          playSfx(this, "sfxPlace", 0.6);
        } else if (r === "dup") {
          this.flashInfo("이미 울타리가 있어요. 방향을 바꾸거나 옆으로 옮겨 보세요.");
          playSfx(this, "sfxDeny", 0.35);
        } else {
          this.flashInfo("여기엔 설치할 수 없어요.");
          playSfx(this, "sfxDeny", 0.35);
        }
      } else if (id === "bandage" || id === "medkit") {
        const heal = id === "medkit" ? 40 : 15;
        if (this.hp >= this.maxHp) {
          this.flashInfo("HP가 이미 가득해요.");
        } else {
          this.hp = Math.min(this.maxHp, this.hp + heal);
          this.decrementEquippedItemStack(1);
          this.damageText(this.player.x, this.player.y - 62, `+${heal}`, "heal");
          this.flashInfo(id === "medkit" ? "구급상자로 치료했어요! HP +40" : "붕대를 감았어요. HP +15");
          playSfx(this, "sfxBandage", 0.55);
          if (id === "medkit") this.time.delayedCall(320, () => playSfx(this, "sfxHeal", 0.4));
        }
      } else if (id === "water") {
        this.thirst = Math.min(100, this.thirst + 20);
        this.decrementEquippedItemStack(1);
        this.flashInfo("물을 마셨어요.");
        playSfx(this, "sfxDrink", 0.6);
      } else if (id === "campfire") {
        const pr = this.tryPlaceCampfire();
        if (pr === "ok") {
          this.flashInfo("모닥불을 설치했어요.");
          playSfx(this, "sfxIgnite", 0.6);
        }
        else if (pr === "tooclose") this.flashInfo("다른 불과 너무 가깝습니다.");
        else this.flashInfo("설치할 수 없어요.");
      } else if (id === "wood") {
        if (!this.isNearCraftingFire()) {
          this.flashInfo("불 근처에서만 제작할 수 있어요.");
        } else if (countItemInInventory(this.inventory, "wood") + countItemInInventory(this.bag || [], "wood") >= 3) {
          const c = this.tryCraftCampfire();
          if (c === "ok") {
            this.flashInfo("나무 3개로 휴대 모닥불을 만들었어요!");
            playSfx(this, "sfxCraft", 0.55);
          } else if (c === "fire") this.flashInfo("불 근처에서만 제작할 수 있어요.");
          else if (c === "full") this.flashInfo("빈 슬롯이 필요해요.");
          else this.flashInfo("나무가 3개 필요해요.");
        } else {
          const t = this.tryCraftPickaxeThenAxe();
          if (t === "pickaxe" || t === "axe") playSfx(this, "sfxCraft", 0.55);
          if (t === "pickaxe") this.flashInfo("나무 1 + 바위 2 → 곡괭이!");
          else if (t === "axe") this.flashInfo("나무 1 + 바위 1 → 도끼!");
          else if (t === "full") this.flashInfo("빈 슬롯이 없어요.");
          else if (t === "fire") this.flashInfo("불 근처에서만 제작할 수 있어요.");
          else this.flashInfo("곡괭이(나무1·바위2) 또는 도끼(나무1·바위1) 재료가 부족해요.");
        }
      } else if (id === "rock") {
        if (!this.isNearCraftingFire()) {
          this.flashInfo("불 근처에서만 제작할 수 있어요.");
        } else {
          const t = this.tryCraftPickaxeThenAxe();
          if (t === "pickaxe" || t === "axe") playSfx(this, "sfxCraft", 0.55);
          if (t === "pickaxe") this.flashInfo("나무 1 + 바위 2 → 곡괭이!");
          else if (t === "axe") this.flashInfo("나무 1 + 바위 1 → 도끼!");
          else if (t === "full") this.flashInfo("빈 슬롯이 없어요.");
          else if (t === "fire") this.flashInfo("불 근처에서만 제작할 수 있어요.");
          else this.flashInfo("곡괭이(나무1·바위2) 또는 도끼(나무1·바위1) 재료가 부족해요.");
        }
      } else {
        this.flashInfo("재료 아이템은 사용할 수 없어요.");
      }
      this.reconcileEquippedSlotAfterChange();
      this.updateWeaponInHand();
    }

    decrementEquippedItemStack(n) {
      this.playAnimOverride("use", 500);
      const ent = this.inventory[this.equippedSlot];
      if (!ent || ent.slotKind !== "item") return;
      ent.count = (ent.count || 1) - n;
      if (ent.count <= 0) this.inventory[this.equippedSlot] = null;
    }

    /** 무기별 탄약: 석궁=화살, 권총=총알 */
    ammoFor(wid) {
      return wid === "cross_lv1" ? "arrow" : wid === "gun_lv2" ? "bullet" : null;
    }

    /** 원거리 무기 탄약 확인 + 라라 전용 무기 체크. 공격 가능하면 true */
    /**
     * 무기가 없으면 공격하는 동안만 '맨손'을 임시로 쥐어요.
     * (공격 코드가 equippedWeapon을 기준으로 돌아가서, 호출이 끝나면 다시 빈손으로 되돌려요)
     */
    installFistAttack() {
      if (this._fistInstalled) return;
      this._fistInstalled = true;
      ["attackToward", "whiffAttack", "tryAutoAttackNearest", "tryHitMonster", "tryHitObject"].forEach((name) => {
        const orig = this[name].bind(this);
        this[name] = (...args) => {
          if (this.equippedWeapon) return orig(...args);
          this.equippedWeapon = FIST_WEAPON;
          try {
            return orig(...args);
          } finally {
            if (this.equippedWeapon === FIST_WEAPON) this.equippedWeapon = null;
          }
        };
      });
    }

    canAttackWithWeapon() {
      const w = this.equippedWeapon;
      if (!w) return false;
      if (w.id === "bat_lv2" && this.characterId !== "lala") {
        if (this.time.now > (this._lalaOnlyAt || 0)) {
          this._lalaOnlyAt = this.time.now + 1500;
          this.flashInfo("야구방망이는 라라 전용 무기예요!");
        }
        return false;
      }
      const ammo = this.ammoFor(w.id);
      if (ammo === "arrow") return this.useArrow();
      if (ammo === "bullet") return this.useBullet();
      return true;
    }

    useBullet() {
      for (const inv of [this.inventory, this.bag || []]) {
        const i = inv.findIndex((e) => e && e.slotKind === "item" && e.itemId === "bullet" && (e.count || 1) > 0);
        if (i < 0) continue;
        inv[i].count = (inv[i].count || 1) - 1;
        if (inv[i].count <= 0) inv[i] = null;
        this.updateWeaponInHand();
        if (inv === this.bag && this.bagOpen) this.refreshBagHud();
        const left = countItemInInventory(this.inventory, "bullet") + countItemInInventory(this.bag || [], "bullet");
        if (left === 3 || left === 1) this.flashInfo(`총알이 ${left}발 남았어요!`);
        return true;
      }
      if (this.time.now > (this._noArrowMsgAt || 0)) {
        this._noArrowMsgAt = this.time.now + 1500;
        this.flashInfo("총알이 없어요! 상점에서 보석 10개로 10발을 살 수 있어요");
        playSfx(this, "sfxDeny", 0.35);
      }
      return false;
    }

    /** 석궁 화살 1발 소모(단축 슬롯 → 가방 순). 없으면 false */
    useArrow() {
      for (const inv of [this.inventory, this.bag || []]) {
        const i = inv.findIndex((e) => e && e.slotKind === "item" && e.itemId === "arrow" && (e.count || 1) > 0);
        if (i < 0) continue;
        inv[i].count = (inv[i].count || 1) - 1;
        if (inv[i].count <= 0) inv[i] = null;
        this.updateWeaponInHand();
        if (inv === this.bag && this.bagOpen) this.refreshBagHud();
        const left = this.arrowCount();
        if (left === 3 || left === 1) this.flashInfo(`화살이 ${left}발 남았어요!`);
        return true;
      }
      if (this.time.now > (this._noArrowMsgAt || 0)) {
        this._noArrowMsgAt = this.time.now + 1500;
        this.flashInfo("화살이 없어요! 모닥불 곁에서 돌 1 + 나무 1로 5발 제작 · 상점에서도 팔아요");
        playSfx(this, "sfxDeny", 0.35);
      }
      return false;
    }

    arrowCount() {
      return countItemInInventory(this.inventory, "arrow") + countItemInInventory(this.bag || [], "arrow");
    }

    tryHitMonster(monsterSprite) {
      const meta = monsterSprite.getData("monster");
      if (!meta || !this.equippedWeapon) return;
      if (this.isStunned()) return;
      if (this.time.now - this.lastAttackAt < this.attackCd()) return;
      this.lastAttackAt = this.time.now;
      if (dist(this.player, monsterSprite) > weaponRangeOf(this.equippedWeapon) + 14) {
        this.lastAttackAt = 0;
        return this.whiffAttack(Phaser.Math.Angle.Between(this.player.x, this.player.y, monsterSprite.x, monsterSprite.y));
      }
      if (!this.canAttackWithWeapon()) return;
      if (this.equippedWeapon.id === "cross_lv1") {
        playCrossbowBoltFx(
          this,
          this.player.x,
          this.player.y - 20,
          monsterSprite.x,
          monsterSprite.y - (monsterSprite.displayHeight ? monsterSprite.displayHeight * 0.25 : 24)
        );
      }
      const levelRatio = (this.equippedWeapon.level + 1) / (meta.level + 1);
      const levelMul = Phaser.Math.Clamp(levelRatio, 0.35, 1.8);
      const damage = Math.max(1, Math.floor(this.equippedWeapon.power * levelMul * (this.stats?.atkMul || 1)));
      meta.hp -= damage;
      this.consumeDurability(1);
      const wid = this.equippedWeapon.id;
      const strong = damage >= Math.max(8, meta.maxHp * 0.3);
      this.playAttackMotion(monsterSprite);
      // 원거리는 화살이 닿는 순간에 맞도록 살짝 늦게
      const delay = isRangedWeapon(wid) ? 110 : 40;
      this.time.delayedCall(delay, () => {
        if (!monsterSprite.active) return;
        const fy = monsterSprite.y - (monsterSprite.displayHeight ? monsterSprite.displayHeight * 0.25 : 20);
        playImpactBurst(this, monsterSprite.x, fy, { strong, color: monsterSprite.getData("faceKey") === "boss_moth" ? 0xc89bff : monsterSprite.getData("faceKey")?.startsWith("glow") ? 0x9ef0ff : monsterSprite.getData("faceKey")?.startsWith("bug") ? 0x9cff57 : 0xffa53a });
        playHitSounds(this, wid, true);
        this.damageText(monsterSprite.x, fy - 18, `${damage}`, strong ? "crit" : "hit");
        if (meta.hp <= 0) return this.killMonster(monsterSprite);
        this.monsterHitReaction(monsterSprite, strong);
      });
    }

    tryHitObject(objectSprite) {
      if (!objectSprite || !objectSprite.active || !this.equippedWeapon) return;
      if (this.isStunned()) return;
      if (!objectSprite.getData("breakable")) return;
      if (this.time.now - this.lastAttackAt < this.attackCd()) return;
      this.lastAttackAt = this.time.now;
      if (dist(this.player, objectSprite) > weaponRangeOf(this.equippedWeapon) + 10) {
        this.lastAttackAt = 0;
        return this.whiffAttack(Phaser.Math.Angle.Between(this.player.x, this.player.y, objectSprite.x, objectSprite.y));
      }
      if (!this.canAttackWithWeapon()) return;

      if (this.equippedWeapon.id === "cross_lv1") {
        playCrossbowBoltFx(
          this,
          this.player.x,
          this.player.y - 18,
          objectSprite.x,
          objectSprite.y - (objectSprite.displayHeight ? objectSprite.displayHeight * 0.2 : 20)
        );
      }

      const objType = objectSprite.getData("objType");
      const base = this.equippedWeapon.power;
      const wid = this.equippedWeapon.id;
      // 도구 느낌: 스틱은 약하고 상위 무기일수록 오브젝트 파괴가 빨라짐
      let typeMul = objType === "rock" ? 0.9 : objType === "crystal" ? 0.85 : 1.0;
      if (wid === "axe_lv1" && objType === "tree") typeMul *= 2.85;
      if (wid === "chainsaw_lv11" && objType === "tree") typeMul *= 2.2;
      if (wid === "pickaxe_lv1" && (objType === "rock" || objType === "crystal")) typeMul *= 2.75;
      const levelMul = Phaser.Math.Clamp(this.equippedWeapon.level * 0.35 + 0.65, 0.8, 2.2);
      const damage = Math.max(1, Math.floor(base * typeMul * levelMul * 0.55));

      const nextHp = Math.max(0, (objectSprite.getData("hp") || 0) - damage);
      objectSprite.setData("hp", nextHp);
      this.consumeDurability(1);
      this.playAttackMotion(objectSprite);
      // 현수: 나무·돌·뼈 등을 캘 때는 채집 모션
      this._gatherUntil = this.time.now + 380;
      if (!isRangedWeapon(wid)) this.time.delayedCall(170, () => this.playGatherSparkle(objectSprite));
      this.time.delayedCall(isRangedWeapon(wid) ? 110 : 40, () => {
        if (!objectSprite.active) return;
        const oy = objectSprite.y - (objectSprite.displayHeight ? objectSprite.displayHeight * 0.3 : 20);
        playImpactBurst(this, objectSprite.x, oy, {
          strong: false,
          color: objType === "tree" ? 0xb07a4a : objType === "crystal" ? 0xe070ff : 0xb9b3c9,
          small: true
        });
        playHitSounds(this, wid, false, objType);
        this.damageText(objectSprite.x, oy - 14, `${damage}`, "obj");
        // 오브젝트도 맞으면 흔들림
        const ox = objectSprite.x;
        this.tweens.killTweensOf(objectSprite);
        objectSprite.setTintFill(0xffffff);
        this.time.delayedCall(45, () => objectSprite.active && objectSprite.clearTint());
        this.tweens.add({ targets: objectSprite, x: { from: ox + 4, to: ox }, duration: 160, ease: "Elastic.easeOut" });
        if (nextHp <= 0) {
          playBreakSound(this, objType);
          this.breakWorldObject(objectSprite);
        }
      });
    }

    breakWorldObject(objectSprite) {
      const objType = objectSprite.getData("objType") || "tree";
      if (objType === "chest") return this.openGraveChest(objectSprite);
      const isLogObj = objectSprite.texture?.key === "decoLog" || objectSprite.texture?.key === "decoRog";
      this.flashInfo(objType === "bone" ? "뼛조각을 캤어요!" : isLogObj ? "통나무에서 나무를 얻었어요!" : `${{ tree: "나무", rock: "바위", crystal: "크리스탈" }[objType] || objType} 파괴!`);
      this.grantXp(xpRewardForObjectBreak(objType), objectSprite.x, objectSprite.y);
      if (objType === "crystal") this.grantGems(1 + (Math.random() < 0.4 ? 1 : 0), objectSprite.x + 16, objectSprite.y - 30);
      this.grantGold(1 + Math.floor(Math.random() * 3), objectSprite.x, objectSprite.y - 20);
      this.tweens.add({
        targets: objectSprite,
        alpha: 0,
        scaleX: objectSprite.scaleX * 0.7,
        scaleY: objectSprite.scaleY * 0.7,
        y: objectSprite.y + 10,
        duration: 220,
        onComplete: () => objectSprite.destroy()
      });
      // 파괴 보상 드랍: 나무→나무 아이템, 바위→돌 아이템(항상), 그 외(크리스탈 등)→기존 랜덤
      let dropKey;
      let dropId;
      if (objType === "tree") {
        dropKey = "itemTree";
        dropId = "wood";
      } else if (objType === "rock") {
        dropKey = "itemRock";
        dropId = "rock";
      } else if (objType === "bone") {
        dropKey = "itemBone";
        dropId = "bone";
        if (Math.random() < 0.35) this.spawnDropSprite(objectSprite.x - 20, objectSprite.y + 12, { kind: "consumable", id: "bone", key: "itemBone" }, 24);
      } else {
        dropKey = Math.random() < 0.5 ? "itemFood" : "itemWater";
        dropId = dropKey === "itemFood" ? "food" : "water";
      }
      this.spawnDropSprite(objectSprite.x + 4, objectSprite.y + 8, { kind: "consumable", id: dropId, key: dropKey }, 24);
      // 바위: 돌 1개는 항상 + 40% 확률로 1개 더 (최대 2개 · 채집 달인 마스크는 70%)
      if (objType === "rock" && Math.random() < (this.perk === "gatherer" ? 0.7 : 0.4))
        this.spawnDropSprite(objectSprite.x - 22, objectSprite.y + 14, { kind: "consumable", id: "rock", key: "itemRock" }, 24);
      if (this.perk === "gatherer" && (objType === "tree" || objType === "bone"))
        this.spawnDropSprite(objectSprite.x - 22, objectSprite.y + 14, { kind: "consumable", id: dropId, key: dropKey }, 24);
      // 강화 카드 '채집 손재주': 나무·돌·뼈 1개 더
      if (this.runBuffs?.gather && (objType === "tree" || objType === "rock" || objType === "bone") && Math.random() < 0.25 * this.runBuffs.gather)
        this.spawnDropSprite(objectSprite.x + 22, objectSprite.y + 16, objType === "rock" ? { kind: "consumable", id: "rock", key: "itemRock" } : { kind: "consumable", id: dropId, key: dropKey }, 24);
      if (objType === "tree") this.bumpDaily("wood");
      if (objType === "tree") this.bumpQuestTree();
      else if (objType === "rock") this.bumpQuestRock();
      else if (objType === "crystal") this.bumpQuestCrystal();
    }

    /** 레이저 로봇 마스크: 5초마다 가까운 적 저격 */
    updateAutoLaser() {
      if (this.perk !== "autoLaser" || !this.player || this.isGameOver || this.isEscapeOpen || this.isPaused) return;
      if (this.time.now < this._laserAt) return;
      let best = null;
      let bd = 330;
      this.monsters.getChildren().forEach((m) => {
        const meta = m.getData("monster");
        if (!m.active || !meta || meta.dying || m.alpha < 0.3) return;
        const d = dist(this.player, m);
        if (d < bd) {
          bd = d;
          best = m;
        }
      });
      if (!best) {
        this._laserAt = this.time.now + 400;
        return;
      }
      this._laserAt = this.time.now + 5000;
      const meta = best.getData("monster");
      const sx = this.player.x + (this.playerFacingLeft ? -8 : 8);
      const sy = this.player.y - 62;
      const tx = best.x;
      const ty = best.y - (best.displayHeight || 40) * 0.3;
      const g = this.add.graphics().setDepth(970);
      g.lineStyle(7, 0xff2a4a, 0.35);
      g.lineBetween(sx, sy, tx, ty);
      g.lineStyle(2.5, 0xffd0d8, 1);
      g.lineBetween(sx, sy, tx, ty);
      g.fillStyle(0xff4a64, 0.9);
      g.fillCircle(sx, sy, 5);
      this.tweens.add({ targets: g, alpha: 0, duration: 260, delay: 60, onComplete: () => g.destroy() });
      playSfx(this, "sfxBeam", 0.3);
      const dmg = Math.max(4, Math.round(14 * (this.stats?.atkMul || 1)));
      meta.hp -= dmg;
      playImpactBurst(this, tx, ty, { strong: false, color: 0xff4a64 });
      this.damageText(tx, ty - 18, `${dmg}`, "hit");
      if (meta.hp <= 0) this.killMonster(best);
      else this.monsterHitReaction(best, false);
    }

    killMonster(monsterSprite) {
      playSfx(this, "sfxMonsterDie", 0.5);
      // 처치 순간: 아픈 얼굴 + 하얀 번쩍 + 짧은 정지(히트스톱) + 강한 흔들림
      const faceKey = monsterSprite.getData("faceKey");
      if (faceKey && !monsterSprite.getData("dirSheet") && this.textures.exists(`${faceKey}Hurt`)) monsterSprite.setTexture(`${faceKey}Hurt`);
      monsterSprite.getData("idleTween")?.stop();
      monsterSprite.setTintFill(0xffffff);
      this.time.delayedCall(70, () => monsterSprite.active && monsterSprite.clearTint());
      this.hitStop(70);
      this.cameras.main.shake(140, 0.0035);
      playImpactBurst(this, monsterSprite.x, monsterSprite.y - monsterSprite.displayHeight * 0.3, {
        strong: true,
        big: true,
        color: faceKey === "boss_moth" ? 0xc89bff : faceKey?.startsWith("glow") ? 0x9ef0ff : faceKey?.startsWith("bug") ? 0x9cff57 : 0xffa53a
      });
      const level = monsterSprite.getData("monster").level;
      const meta = monsterSprite.getData("monster");
      if (meta) meta.dying = true;
      const hpBar = monsterSprite.getData("hpBar");
      const bossTag = monsterSprite.getData("bossTag");
      const bName = BESTIARY.find((x) => x.id === bestiaryIdOf(monsterSprite))?.name;
      this.flashInfo(bName ? `${bName} 처치!` : `Lv.${level} 몬스터 처치`);
      this.recordBestiaryKill(monsterSprite);
      this.achBump("kills", 1);
      if (this._killByTrap) this.achBump("trapKills", 1);
      this._killByTrap = false;
      if (monsterSprite.getData("raid")) {
        this.achBump("bosses", 1);
        this.runBosses = (this.runBosses || 0) + 1;
        if ((this._stunCount || 0) === (monsterSprite.getData("stunsAtSpawn") || 0)) this.achUnlock("boss_clean");
      }
      this.bumpQuestMonster();
      this.grantXp(xpRewardForMonster(meta), monsterSprite.x, monsterSprite.y);
      this.grantGold(goldRewardForMonster(meta) * (monsterSprite.getData("grave") ? 1.5 : 1), monsterSprite.x, monsterSprite.y - 22);
      if (monsterSprite.getData("lake")) this.lakeRespawnAt = this.time.now + 35000;
      this.runKills = (this.runKills || 0) + 1;
      if (this.runBuffs?.leech && this.hp > 0 && this.hp < this.maxHp) {
        const h = Math.min(3 * this.runBuffs.leech, this.maxHp - this.hp);
        this.hp += h;
        this.damageText(this.player.x, this.player.y - 88, `+${h}`, "heal");
      }
      this.bumpDaily("kill");
      if (this.perk === "lifesteal" && this.hp > 0 && this.hp < this.maxHp) {
        const h = Math.min(6, this.maxHp - this.hp);
        this.hp += h;
        this.damageText(this.player.x, this.player.y - 70, `+${h}`, "heal");
      }
      if (monsterSprite.getData("wave") && !monsterSprite.getData("summoned")) this.onWaveMonsterKilled();
      if (monsterSprite.getData("lake")) this.grantGems(3, monsterSprite.x + 20, monsterSprite.y - 50);
      if (monsterSprite.getData("raid")) {
        this.grantGold(monsterSprite.getData("final") ? 120 : 40, monsterSprite.x, monsterSprite.y - 60);
        this.grantGems(monsterSprite.getData("final") ? 25 : 8, monsterSprite.x + 24, monsterSprite.y - 70);
        this.flashInfo(monsterSprite.getData("final") ? "발광나방 여왕 처치! 탈출이 코앞이에요!" : "발광나방 처치! 보너스 골드!");
      }
      // 사망 애니메이션: 짧게 튕기고 사라짐
      this.tweens.add({
        targets: monsterSprite,
        scaleX: monsterSprite.scaleX * 1.25,
        scaleY: monsterSprite.scaleY * 1.25,
        angle: Phaser.Math.Between(-20, 20),
        alpha: 0,
        y: monsterSprite.y - 16,
        duration: 260,
        ease: "Cubic.easeOut",
        onComplete: () => monsterSprite.destroy()
      });
      if (hpBar) {
        this.tweens.add({
          targets: hpBar,
          alpha: 0,
          y: hpBar.y - 8,
          duration: 220,
          onComplete: () => hpBar.destroy()
        });
      }
      if (bossTag) {
        this.tweens.add({
          targets: bossTag,
          alpha: 0,
          y: bossTag.y - 12,
          duration: 200,
          onComplete: () => bossTag.destroy()
        });
      }
      this.damageText(monsterSprite.x, monsterSprite.y - 46, "DOWN");
      this.buzz(20);
      const killDrops = [];
      const spawnDrop = (ox, oy, drop) => {
        const s = this.spawnDropSprite(
          monsterSprite.x + ox,
          monsterSprite.y + oy,
          drop,
          drop.kind === "weapon" ? 24 : 20
        );
        if (s) killDrops.push(s);
      };
      // Lv.2 말린물고기: 달라피쉬 드랍 (보석 무기는 절대 드랍되지 않음 → spawnDropSprite에서 차단)
      // 달라피쉬 Lv.2는 15%, 그 외 달라피쉬는 6%
      const fishDropChance = meta?.level === 2 && !meta?.isBoss ? 0.15 : 0.06;
      if (monsterSprite.texture?.key?.startsWith("fish") && Math.random() < fishDropChance) spawnDrop(-26, 6, { kind: "weapon", id: "stick_lv2", key: "wStick2" });
      if (meta?.isBoss) {
        // 보스는 확정 1개 + 추가 보상 1개
        const baseKey = Math.random() < 0.5 ? "itemFood" : "itemWater";
        const baseId = baseKey === "itemFood" ? "food" : "water";
        spawnDrop(10, 8, { kind: "consumable", id: baseId, key: baseKey });
        // 무기 드랍 확률 대폭 낮춤(무기는 주로 상점에서): 호수 보스 3% · 습격 보스 10% · 최종 보스 30%
        // 무기 종류도 가중치(배트 60% · 권총 30% · 날 선 단검 10%)
        const rareChance = monsterSprite.getData("final") ? 0.3 : monsterSprite.getData("raid") ? 0.1 : 0.03;
        if (Math.random() < rareChance) {
          const r = Math.random();
          const rare =
            r < 0.6
              ? { kind: "weapon", id: "wrench_lv3", key: "wWrench3" }
              : r < 0.9
                ? { kind: "weapon", id: "knife_lv2", key: "wKnife2" }
                : { kind: "weapon", id: "katana_lv8", key: "wKatana8" };
          spawnDrop(28, 4, rare);
        } else {
          const extraKey = Math.random() < 0.5 ? "itemFood" : "itemWater";
          const extraId = extraKey === "itemFood" ? "food" : "water";
          spawnDrop(28, 4, { kind: "consumable", id: extraId, key: extraKey });
        }
      } else if (Math.random() < 0.45) {
        const key = Math.random() < 0.5 ? "itemFood" : "itemWater";
        const id = key === "itemFood" ? "food" : "water";
        spawnDrop(12, 8, { kind: "consumable", id, key });
      }
      this.magnetKillDrops(killDrops);
      // 물리 그룹에서 즉시 제외
      this.monsters.remove(monsterSprite, false, false);
      monsterSprite.disableBody(true, false);
    }

    /**
     * 처치 드롭 흡수(스프린트 1): 0.35초 뒤 플레이어에게 날아와 tryPickup. 가방이 꽉 차면 발밑에 남음.
     * 채집(나무·바위) 드롭은 이 함수를 거치지 않으므로 기존처럼 바닥에 남음.
     */
    magnetKillDrops(sprites) {
      if (!sprites?.length) return;
      sprites.forEach((s) => s.setData("autoTryAt", this.time.now + 99999)); // 비행 중 자동 줍기와 겹치지 않게
      this.time.delayedCall(350, () => {
        sprites.forEach((s, i) => {
          if (!s.active || !s.getData("drop")) return;
          s.getData("pickupGlow")?.destroy();
          this.tweens.add({
            targets: s,
            x: () => this.player.x,
            y: () => this.player.y - 20,
            delay: Math.min(i * 30, 210),
            duration: 180 + Math.min(i * 20, 60),
            ease: "Quad.easeIn",
            onComplete: () => {
              if (!s.active || !s.getData("drop")) return;
              s.setData("autoTryAt", 0);
              if (this.isGameOver || !this.player) return;
              this.tryPickup(s);
              if (s.getData("drop")) {
                // 못 주웠음(가득 참): 발밑에 내려놓아 기존처럼 걸어가거나 클릭해서 줍기
                // 자동 줍기 판정(46px) 밖인 옆 60px에 둬서 "가득 찼어요"가 1.5초마다 반복되지 않게
                const side = Math.random() < 0.5 ? -1 : 1;
                s.setPosition(this.player.x + side * 60, this.player.y + 10);
                s.setData("autoTryAt", this.time.now + 1500);
              } else {
                const spark = this.add.circle(this.player.x, this.player.y - 20, 10, 0xfff3b0, 0.9).setDepth(this.player.depth + 2);
                this.tweens.add({ targets: spark, scale: 2.2, alpha: 0, duration: 100, onComplete: () => spark.destroy() });
              }
            }
          });
        });
      });
    }

    /** 짧은 진동(지원 기기만, 0.3초 안 중복 무시). 실패해도 게임에 영향 없음 */
    buzz(ms = 20) {
      if (!this.isMobile) return;
      const now = this.time.now;
      if (now - (this._buzzAt || 0) < 300) return;
      this._buzzAt = now;
      try {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(ms);
      } catch {
        /* ignore */
      }
    }

    updateWeaponInHand() {
      this.refreshSubHud?.();
      const barSx = this.slotBarSx ?? GAME_W / 2 - ((SLOT_COUNT - 1) * SLOT_STEP) / 2;
      const slotSize = psd(174);
      this.slotSprites.forEach((slot, i) => {
        slot.setTexture(i === this.equippedSlot ? "dSlotSel" : "dSlotBg").setDisplaySize(slotSize, slotSize);
      });
      this.slotIcons.forEach((icon, i) => {
        const ent = this.inventory[i];
        const dText = this.slotDurTexts[i];
        const bar = this.slotDurBars?.[i];
        const hx = barSx + i * SLOT_STEP;
        const hy = SLOT_Y;
        icon.setData("homeX", hx);
        icon.setData("homeY", hy);
        if (ent) {
          icon.setVisible(true);
          this.fitSlotIcon(icon, ent, psd(124));
          icon.setPosition(hx, hy);
          if (!icon.input || !icon.input.enabled) {
            icon.setInteractive({ useHandCursor: true });
          }
          this.input.setDraggable(icon, false);
          if (ent.slotKind === "weapon") {
            // 석궁 칸에는 남은 화살 수 표시
            if (ent.id === "cross_lv1" || ent.id === "gun_lv2") {
              const n =
                ent.id === "cross_lv1"
                  ? this.arrowCount()
                  : countItemInInventory(this.inventory, "bullet") + countItemInInventory(this.bag || [], "bullet");
              dText.setVisible(true).setText(`${n}`).setColor(n > 0 ? "#ffffff" : "#ff8fa3");
            } else dText.setVisible(false);
            const p = Phaser.Math.Clamp(ent.durability / Math.max(1, ent.maxDurability), 0, 1);
            if (bar) {
              const sel = i === this.equippedSlot;
              bar.track.setVisible(true).setFillStyle(sel ? 0x55216a : 0x22102c, 0.85);
              bar.fill
                .setVisible(p > 0)
                .setFillStyle(p > 0.3 ? 0xfff221 : 0xff5d6e, 1)
                .setSize(psd(136) * p, psd(14));
            }
          } else {
            const c = ent.count || 1;
            dText.setVisible(c > 1).setText(String(c)).setColor("#ffffff");
            if (bar) {
              bar.track.setVisible(false);
              bar.fill.setVisible(false);
            }
          }
        } else {
          if (icon.input) this.input.setDraggable(icon, false);
          icon.disableInteractive();
          icon.clearTint();
          icon.setVisible(false);
          dText.setVisible(false);
          if (bar) {
            bar.track.setVisible(false);
            bar.fill.setVisible(false);
          }
          icon.setPosition(hx, hy);
        }
      });
      const ent = this.inventory[this.equippedSlot];
      if (ent && ent.slotKind === "weapon") {
        this.equippedWeapon = ent;
        this.playerWeapon.setTexture(ent.key);
        const hold = weaponHold(ent.id, this.characterId);
        fitToHeight(this.playerWeapon, hold.h);
        clampDisplaySize(this.playerWeapon, hold.maxW, hold.maxH);
        this.playerWeapon.setVisible(true);
        this.applyWeaponHold();
      } else {
        this.equippedWeapon = null;
        this.playerWeapon.setVisible(false);
      }
    }

    consumeDurability(amount) {
      if (!this.equippedWeapon || this.equippedWeapon.fist) return;
      this.equippedWeapon.durability = Math.max(0, this.equippedWeapon.durability - amount);
      if (this.equippedWeapon.durability <= 0) {
        this.inventory[this.equippedSlot] = null;
        this.flashInfo("무기가 파손됐어요!");
        const nextSlot = this.inventory.findIndex((w) => w && w.slotKind === "weapon");
        if (nextSlot >= 0) {
          this.equippedSlot = nextSlot;
          this.equippedWeapon = this.inventory[nextSlot];
        } else {
          this.equippedWeapon = null;
          this.playerWeapon.setVisible(false);
        }
      } else if (!this.playerWeapon.visible) {
        this.playerWeapon.setVisible(true);
      }
      this.updateWeaponInHand();
    }

    updateMask() {
      if (this.isGameOver && this.playerBody && this.lalaAnimOn && /_die(_|$)/.test(this.playerBody.anims?.currentAnim?.key || "")) return;
      if (this.isGameOver && this.playerBody) {
        this.playerBody.anims?.stop?.();
        this.playerBody.setOrigin(0.5);
        this.playerBody.setTexture("lalaDie");
        fitToHeight(this.playerBody, 108);
        return;
      }
      // 라라 프레임 애니메이션은 updateLalaAnim이 마스크 레벨까지 반영 (매 프레임 idle로 되돌리지 않음)
      if (this.lalaAnimOn) return;
      const key = getMaskTextureKeyByCharacterId(this.characterId || "lala", this.maskLevel);
      const fallback = this.maskLevel === 1 ? "mask1" : this.maskLevel === 2 ? "mask2" : this.maskLevel === 3 ? "mask3" : "mask4";
      this.playerBody.setTexture(this.textures.exists(key) ? key : fallback);
      fitToHeight(this.playerBody, 108);
    }

    /** 게임 종료: 진행 상황을 자동 저장하고 타이틀로 */
    quitToTitle() {
      if (this._quitting) return;
      this._quitting = true;
      try {
        if (!this.isGameOver && !this.escaped) this.saveRunToStorage();
      } catch {
        /* ignore */
      }
      playSfx(this, "sfxStartBtn");
      this.physics.world.isPaused = false;
      this.cameras.main.fadeOut(220, 10, 6, 18);
      const go = () => {
        if (!this.scene.isActive()) return;
        stopAllBgm(this);
        this.scene.start("Start");
      };
      // 실제 시간 기준으로 전환 (일시정지/느린 프레임에도 확실히 이동)
      window.setTimeout(go, 240);
    }

    togglePause() {
      if (this.cardPickOpen || this.reviveOpen) return;
      if (this.peddlerOpen) {
        this.closePeddler();
        return;
      }
      if (this.isShopOpen) this.closeShop();
      if (this.isGameOver || this.tutorialBlocksPlay) return;
      if (this.isDiscardConfirmOpen) {
        this.closeDiscardConfirm(true);
        return;
      }
      this.isPaused = !this.isPaused;
      this.physics.world.isPaused = this.isPaused;
      // 일시정지할 때도 저장(그 상태로 앱을 닫는 경우가 많음)
      if (this.isPaused) this.saveRunToStorage();
      if (this.pauseOverlay) this.pauseOverlay.setVisible(this.isPaused);
      if (this.saveMainBtn) this.saveMainBtn.setVisible(this.isPaused);
      if (this.saveMainText) this.saveMainText.setVisible(this.isPaused);
      if (this.resumeMainBtn) this.resumeMainBtn.setVisible(this.isPaused);
      if (this.resumeMainText) this.resumeMainText.setVisible(this.isPaused);
      if (this.settingsMasterBtn) this.settingsMasterBtn.setVisible(this.isPaused);
      if (this.settingsMasterText) this.settingsMasterText.setVisible(this.isPaused);
      if (this.quitMainBtn) this.quitMainBtn.setVisible(this.isPaused);
      if (this.viewResetBtn) {
        this.viewResetBtn.setVisible(this.isPaused);
        this.viewResetText?.setText(`시야 초기화 · 지금 ${Math.round((1 / (this.viewMulTarget || 1)) * 100)}%`);
      }
      if (this.isPaused) {
        this.refreshMasterVolumeLabel();
        this.flashInfo("일시정지 · 저장 또는 재생");
        this.slotIcons?.forEach((ic) => {
          if (ic && ic.input) this.input.setDraggable(ic, false);
        });
      } else {
        if (!this.isMobile) this.flashInfo("WASD 이동 · 1~6 슬롯 · B 가방 · E 사용(식량/물/불·제작) · 불 근처 나무3→모닥불 · Delete로 버리기");
        this.updateWeaponInHand();
      }
    }

    flashInfo(msg) {
      if (!this.tInfo) return;
      const text = msg == null ? "" : String(msg);
      this.tInfo.setText(text);
      const g = this.tInfoBg;
      this.tweens.killTweensOf([this.tInfo, g]);
      if (!text) {
        g?.clear();
        return;
      }
      if (g) {
        const w = this.tInfo.displayWidth + 36;
        const h = 32;
        g.clear();
        g.fillStyle(0x000000, 0.55);
        g.fillRoundedRect(this.tInfo.x - w / 2, this.tInfo.y - h / 2, w, h, h / 2);
        g.lineStyle(1, 0xffffff, 0.18);
        g.strokeRoundedRect(this.tInfo.x - w / 2, this.tInfo.y - h / 2, w, h, h / 2);
        g.setAlpha(1);
      }
      this.tInfo.setAlpha(1);
      this.tweens.add({ targets: [this.tInfo, g].filter(Boolean), alpha: 0, delay: 3200, duration: 600 });
    }

    /** 골드 획득: 코인이 튀어올라 HUD 코인 알약 쪽으로 빨려 들어감 */
    grantGold(amount, worldX, worldY) {
      const n = Math.max(0, Math.round(amount * (this.stats?.goldMul || 1) * (this.nightEvent === "blood" ? 1.5 : 1)));
      this.runGold = (this.runGold || 0) + n;
      if (n <= 0) return;
      setGold(getGold() + n);
      playSfx(this, "sfxCoin", 0.32);
      const refresh = () => {
        if (!this.tTotalXp) return;
        this.tTotalXp.setText(getGold().toLocaleString("en-US"));
        this.tweens.killTweensOf(this.tTotalXp);
        this.tTotalXp.setScale(1.25);
        this.tweens.add({ targets: this.tTotalXp, scale: 1, duration: 220, ease: "Back.easeOut" });
      };
      if (worldX == null || worldY == null) return refresh();
      const coins = Math.min(5, 1 + Math.floor(n / 8));
      for (let i = 0; i < coins; i++) {
        const c = this.add.image(worldX, worldY, "dCoin").setDepth(965);
        fitToHeight(c, 15);
        const tx = worldX + Phaser.Math.Between(-26, 26);
        this.tweens.add({
          targets: c,
          x: tx,
          y: { from: worldY, to: worldY - Phaser.Math.Between(18, 34) },
          duration: 260,
          delay: i * 45,
          ease: "Quad.easeOut",
          onComplete: () => {
            this.tweens.add({
              targets: c,
              y: worldY + 6,
              duration: 220,
              ease: "Bounce.easeOut",
              onComplete: () => {
                this.tweens.add({
                  targets: c,
                  alpha: 0,
                  scale: c.scale * 0.4,
                  y: c.y - 30,
                  duration: 260,
                  delay: 120,
                  onComplete: () => {
                    c.destroy();
                    if (i === coins - 1) refresh();
                  }
                });
              }
            });
          }
        });
      }
      const t = this.add
        .text(worldX, worldY - 24, `+${n} G`, { fontSize: "16px", color: "#ffd84a", fontStyle: "bold", stroke: "#3a2300", strokeThickness: 4 })
        .setOrigin(0.5)
        .setDepth(966);
      this.tweens.add({ targets: t, y: worldY - 52, alpha: 0, delay: 250, duration: 700, onComplete: () => t.destroy() });
    }

    /** 보석 획득: 보라 보석이 튀어올랐다 HUD로 */
    grantGems(amount, worldX, worldY) {
      const n = Math.max(0, Math.floor(amount));
      if (n <= 0) return;
      setGems(getGems() + n);
      playSfx(this, "sfxCoin", 0.35, 1.35);
      const refresh = () => {
        if (!this.tGem) return;
        this.tGem.setText(getGems().toLocaleString("en-US"));
        this.tweens.killTweensOf(this.tGem);
        this.tGem.setScale(1.3);
        this.tweens.add({ targets: this.tGem, scale: 1, duration: 240, ease: "Back.easeOut" });
      };
      if (worldX == null) return refresh();
      const g = this.add.image(worldX, worldY, "dGem").setDepth(966);
      fitToHeight(g, 20);
      this.tweens.add({ targets: g, y: worldY - 34, angle: 20, duration: 300, ease: "Quad.easeOut", yoyo: true, onComplete: () => {
        this.tweens.add({ targets: g, alpha: 0, y: g.y - 30, duration: 300, onComplete: () => { g.destroy(); refresh(); } });
      } });
      const t = this.add
        .text(worldX + 14, worldY - 30, `+${n}`, { fontSize: "16px", color: "#f08cff", fontStyle: "bold", stroke: "#2a0838", strokeThickness: 4 })
        .setOrigin(0, 0.5)
        .setDepth(966);
      this.tweens.add({ targets: t, y: worldY - 58, alpha: 0, delay: 250, duration: 700, onComplete: () => t.destroy() });
    }

    refreshXpLine() {
      if (!this.tXpLine) return;
      const r = getXpRankInfo(getStoredTotalXp());
      const goal =
        r.xp < GRAVE_UNLOCK_XP
          ? `  ·  묘지 개방 ${r.xp}/${GRAVE_UNLOCK_XP}`
          : r.xp < XP_REQUIRED_MASK3
            ? `  ·  다음 마스크 ${r.xp}/${r.xp < XP_REQUIRED_MASK2 ? XP_REQUIRED_MASK2 : XP_REQUIRED_MASK3}`
            : r.next
              ? `  (다음 랭크 ${r.needNext})`
              : "";
      const L = getCharLevel(r.xp);
      const dr = getDayRankInfo(Math.floor((this.elapsed || 0) / CYCLE_TOTAL_SECONDS) + 1);
      this.tXpLine.setText(`Lv.${L.lv}${L.max ? " (MAX)" : `  (다음 Lv ${L.need} XP)`}  ·  랭크 ${dr.code} · ${r.xp.toLocaleString("en-US")} XP`);
      this.refreshLevelBadge();
      void goal;
      this.tXpLine.setColor(dr.color);
    }

    /** 왼쪽 위(가이드 버튼 옆) 캐릭터 레벨 배지 */
    createLevelBadge() {
      const x = psd(71.5 + 101 + 22 + 64);
      const y = psd(71.5);
      const c = this.add.container(x, y).setScrollFactor(0).setDepth(1200);
      const bg = this.add.graphics();
      bg.fillStyle(0x1a0f2c, 0.82);
      bg.fillRoundedRect(0, -21, 132, 42, 21);
      bg.lineStyle(2, 0xffd86a, 0.85);
      bg.strokeRoundedRect(0, -21, 132, 42, 21);
      const name = uiText(this, 14, -9, this.characterId === "hyunsu" ? "현수" : "라라", 11, { color: "#e9dcff" }).setOrigin(0, 0.5);
      const lv = uiText(this, 14, 7, "Lv.1", 17, { color: "#ffd86a", stroke: "#2a1446", strokeThickness: 3 }).setOrigin(0, 0.5);
      const barBg = this.add.rectangle(66, 8, 54, 7, 0x000000, 0.55).setOrigin(0, 0.5);
      const bar = this.add.rectangle(66, 8, 54, 7, 0xffd86a, 1).setOrigin(0, 0.5);
      const xpT = uiText(this, 66, -8, "", 10, { light: true, color: "#cbbfe3" }).setOrigin(0, 0.5);
      c.add([bg, name, lv, barBg, bar, xpT]);
      c.list.forEach((o) => o.setScrollFactor?.(0));
      this.ui?.add?.(c);
      this.lvBadge = { c, lv, bar, xpT };
      this.refreshLevelBadge();
    }

    refreshLevelBadge() {
      if (!this.lvBadge) return;
      const xp = getStoredTotalXp();
      const L = getCharLevel(xp);
      const prev = CHAR_LEVEL_XP[L.lv - 1] || 0;
      const p = L.max ? 1 : (xp - prev) / Math.max(1, L.next - prev);
      this.lvBadge.lv.setText(`Lv.${L.lv}`);
      this.lvBadge.bar.width = 54 * Math.max(0.02, Math.min(1, p));
      this.lvBadge.xpT.setText(L.max ? "MAX" : `${xp - prev}/${L.next - prev}`);
    }

    /** 레벨 업 축하: 효과음 + 캐릭터 위 LEVEL UP! + 빛 고리·반짝이 + 배지 반짝 */
    celebrateLevelUp(lv, opened, delay = 0) {
      this.time.delayedCall(delay, () => {
        if (!this.player || this.isGameOver) return;
        playSfx(this, "sfxLevelUp", 0.7);
        const px = this.player.x;
        const py = this.player.y - 70;
        const ring = this.add.circle(px, this.player.y + 30, 20, 0xffd86a, 0).setStrokeStyle(5, 0xffe9a0, 1).setDepth(964);
        this.tweens.add({ targets: ring, radius: 110, alpha: 0, duration: 700, ease: "Cubic.easeOut", onUpdate: () => ring.setStrokeStyle(5 * ring.alpha + 1, 0xffe9a0, ring.alpha), onComplete: () => ring.destroy() });
        const glow = this.add.circle(px, this.player.y, 70, 0xfff2b0, 0.35).setDepth(963).setBlendMode(Phaser.BlendModes.ADD);
        this.tweens.add({ targets: glow, alpha: 0, scale: 1.6, duration: 650, onComplete: () => glow.destroy() });
        for (let i = 0; i < 16; i++) {
          const a = (Math.PI * 2 * i) / 16;
          const sp = this.add.star(px, py + 40, 5, 3, 7, i % 2 ? 0xffd86a : 0xffffff).setDepth(966);
          this.tweens.add({
            targets: sp,
            x: px + Math.cos(a) * Phaser.Math.Between(60, 110),
            y: py + 40 + Math.sin(a) * Phaser.Math.Between(50, 90) - 20,
            angle: 180,
            alpha: 0,
            duration: Phaser.Math.Between(600, 900),
            ease: "Cubic.easeOut",
            onComplete: () => sp.destroy()
          });
        }
        const t = this.add
          .text(px, py, "LEVEL UP!", { fontFamily: UI_FONT, fontSize: "26px", color: "#ffd86a", stroke: "#3a1a00", strokeThickness: 6 })
          .setOrigin(0.5)
          .setResolution(TEXT_RESOLUTION)
          .setDepth(967)
          .setScale(0.3);
        const t2 = this.add
          .text(px, py + 26, `Lv.${lv}`, { fontFamily: UI_FONT, fontSize: "18px", color: "#ffffff", stroke: "#2a1446", strokeThickness: 5 })
          .setOrigin(0.5)
          .setResolution(TEXT_RESOLUTION)
          .setDepth(967)
          .setAlpha(0);
        this.tweens.add({ targets: t, scale: 1, duration: 320, ease: "Back.easeOut" });
        this.tweens.add({ targets: t2, alpha: 1, duration: 300, delay: 200 });
        this.tweens.add({ targets: [t, t2], y: "-=34", alpha: 0, delay: 1500, duration: 600, onComplete: () => (t.destroy(), t2.destroy()) });
        if (this.lvBadge) {
          this.refreshLevelBadge();
          this.tweens.add({ targets: this.lvBadge.c, scale: { from: 1.25, to: 1 }, duration: 500, ease: "Back.easeOut" });
        }
        this.time.delayedCall(900, () =>
          this.showZoneBanner(`레벨 업! Lv.${lv}`, opened.length ? `이제 살 수 있어요: ${opened.join(", ")}` : "더 강한 무기에 한 걸음 더!")
        );
      });
    }

    /** 경험치 목표 달성 알림: 랭크 업 보상 · 마스크 해금 · 묘지 개방 */
    checkXpMilestones(before, after, rankBefore) {
      const r = getXpRankInfo(after);
      const lb = getCharLevel(before).lv;
      const la = getCharLevel(after).lv;
      if (la > lb) {
        const opened = WEAPONS.filter((w) => w.lv > lb && w.lv <= la && SHOP_ITEMS.some((it) => it.id === w.id) && (!w.lalaOnly || this.characterId !== "hyunsu"))
          .map((w) => displayName(w.id));
        this.celebrateLevelUp(la, opened, 0);
      }
      void rankBefore;
      [
        [XP_REQUIRED_MASK2, "새 마스크 LV2가 열렸어요 · 다음 판에 골라 보세요"],
        [XP_REQUIRED_MASK3, "새 마스크 LV3가 열렸어요 · 다음 판에 골라 보세요"],
        ...(this.characterId === "hyunsu" ? [] : [[XP_REQUIRED_MASK4, "라라 전용 LV4 'LED 사이버 마스크'가 열렸어요!"]])
      ].forEach(([need, msg]) => {
        if (before < need && after >= need) this.time.delayedCall(1800, () => this.flashInfo(msg));
      });
      if (before < GRAVE_UNLOCK_XP && after >= GRAVE_UNLOCK_XP) this.time.delayedCall(0, () => this.unlockGraveyard());
    }

    attackCd() {
      return 300 / (1 + 0.12 * (this.runBuffs?.haste || 0));
    }

    /** 매일 도전 진행 + 완료 알림 */
    bumpDaily(id, n = 1, asMax = false) {
      const done = bumpDailyCh(id, n, asMax);
      done.forEach((label, i) =>
        this.time.delayedCall(400 + i * 1600, () => {
          if (this.isGameOver) return;
          playSfx(this, "sfxCoin", 0.45);
          this.showZoneBanner("매일 도전 완료!", `${label} · 타이틀의 매일 도전에서 ${DAILY_CH_REWARD}G 받기`);
        })
      );
    }

    /** 이번 판 경험치: 차면 강화 카드 대기열에 추가 */
    addRunXp(n) {
      this.runXp = (this.runXp || 0) + n;
      let need = runCardNeed((this.runCardLv || 0) + (this.cardPending || 0));
      while (this.runXp >= need) {
        this.runXp -= need;
        this.cardPending = (this.cardPending || 0) + 1;
        need = runCardNeed((this.runCardLv || 0) + this.cardPending);
      }
      this.refreshRunCardBar();
    }

    createRunCardBar() {
      const x = psd(71.5 + 101 + 22 + 64);
      const y = psd(71.5) + 26;
      const bg = this.add.rectangle(x, y, 132, 6, 0x000000, 0.55).setOrigin(0, 0.5).setScrollFactor(0).setDepth(1200);
      const fill = this.add.rectangle(x, y, 2, 6, 0x8eff9a, 1).setOrigin(0, 0.5).setScrollFactor(0).setDepth(1201);
      const t = uiText(this, x + 136, y, "", 9, { light: true, color: "#c8ffcf" }).setOrigin(0, 0.5).setScrollFactor(0).setDepth(1201);
      this.ui?.add?.([bg, fill, t]);
      this.runCardBar = { fill, t };
      this.refreshRunCardBar();
    }

    refreshRunCardBar() {
      if (!this.runCardBar) return;
      const need = runCardNeed((this.runCardLv || 0) + (this.cardPending || 0));
      this.runCardBar.fill.width = Math.max(2, 132 * Math.min(1, (this.runXp || 0) / need));
      this.runCardBar.t.setText(this.cardPending ? "강화!" : `강화 ${this.runCardLv || 0}`);
    }

    /** 매 프레임: 카드 고를 수 있으면 열기 · 회복 체질 · DAY 도달 도전 */
    updateRunCardsTick(dt) {
      if (this.cardPending > 0 && !this.cardPickOpen) this.tryOpenCardPick();
      const regen = this.runBuffs?.regen || 0;
      if (regen && this.hp > 0) {
        this._regenMs = (this._regenMs || 0) + dt;
        if (this._regenMs >= 5000) {
          this._regenMs = 0;
          if (this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + regen);
        }
      }
      const day = Math.floor((this.elapsed || 0) / CYCLE_TOTAL_SECONDS) + 1;
      if (day !== this._dcDay) {
        this._dcDay = day;
        this.bumpDaily("day", day, true);
      }
      this.updateWeather(day);
    }

    updateWeather(day) {
      if (!this.weather) this.weather = this._savedWeather || rollWeatherDays();
      const w = this.escaped ? null : weatherOfDay(this.weather, day);
      if (w !== this.weatherNow) this.setWeather(w);
      // 만월: 밤에만 은은한 푸른 달빛
      const night = this.getCycleInfo().isNight;
      if (this.wxFx?.moonTint) this.wxFx.moonTint.setAlpha(night ? 1 : 0);
      // 만월 밤: 보따리장수 유령 (아침이 되면 떠남)
      if (w === "moon" && night && !this.peddler && !this.isGameOver) this.spawnPeddler(day);
      else if (this.peddler && (w !== "moon" || !night)) this.leavePeddler();
      if (this.peddler) this.updatePeddler();
    }

    isMoonNight(day) {
      const d = day ?? Math.floor((this.elapsed || 0) / CYCLE_TOTAL_SECONDS) + 1;
      const w = this.weather || this._savedWeather;
      return !!w && weatherOfDay(w, d) === "moon";
    }

    spawnPeddler(day) {
      if (this._savedPeddler) {
        if (this._savedPeddler.day === day) {
          this.peddlerBought = this._savedPeddler.list.slice();
          this._peddlerBoughtDay = day;
        }
        this._savedPeddler = null;
      }
      if (this._peddlerBoughtDay !== day) {
        this.peddlerBought = [];
        this._peddlerBoughtDay = day;
      }
      this._peddlerDay = day;
      // 플레이어 근처의 빈 자리(호수·상점 피해서)
      const p = this.player;
      let x = p.x + 230;
      let y = p.y - 30;
      const tries = [[230, -30], [-230, -30], [0, -200], [0, 200], [300, 120], [-300, 120]];
      for (const [dx, dy] of tries) {
        const tx = Phaser.Math.Clamp(p.x + dx, 120, WORLD_W - 120);
        const ty = Phaser.Math.Clamp(p.y + dy, 140, WORLD_H - 120);
        if (!isReservedSpot(tx, ty, 80) && Math.abs(ty - FENCE_Y) > 60) {
          x = tx;
          y = ty;
          break;
        }
      }
      const glow = this.add.image(x, y + 6, "fxWarmGlow").setDisplaySize(230, 120).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0).setDepth(-0.7);
      const img = this.add.image(x, y, "ghostPeddler").setOrigin(0.42, 0.96);
      fitToHeight(img, 112);
      this.ySort?.(img);
      img.setAlpha(0);
      this.tweens.add({ targets: img, alpha: 0.96, duration: 900 });
      this.tweens.add({ targets: glow, alpha: 0.5, duration: 900 });
      this.tweens.add({ targets: img, y: y - 7, duration: 1400, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const tag = uiText(this, x, y - 132, "보따리장수", 13, { color: "#ffe9a8", stroke: "#2a1446", strokeThickness: 4 }).setOrigin(0.5).setDepth(950);
      this.peddler = { x, y, img, glow, tag, sayAt: 0 };
      if (!this.peddlerPrompt) {
        const pw = 210;
        const ph = 42;
        const pY = SLOT_Y - 112;
        this.peddlerPrompt = makePillButton(this, GAME_W / 2, pY, pw, ph, this.isMobile ? "보따리 열기" : "보따리 열기  (E)", { size: 17 }).setScrollFactor(0).setDepth(1500).setVisible(false);
        this.peddlerPrompt.list.forEach((ch) => ch.setScrollFactor?.(0));
        this.assignCameraLayers?.();
        this.peddlerPromptGeom = new Phaser.Geom.Rectangle(GAME_W / 2 - pw / 2 - 4, pY - ph / 2 - 8, pw + 8, ph + 14);
      }
      this.time.delayedCall(1200, () => this.peddlerSay("만월에만 오는 보따리장수야~ 구경하고 가!"));
    }

    leavePeddler() {
      const pd = this.peddler;
      if (!pd) return;
      this.peddler = null;
      this.nearPeddler = false;
      if (this.peddlerOpen) this.closePeddler();
      this.peddlerPrompt?.setVisible(false);
      this.peddlerSay("해가 뜨네… 다음 만월에 또 보자~", pd);
      [pd.img, pd.glow, pd.tag].forEach((o) => {
        this.tweens.killTweensOf(o);
        this.tweens.add({ targets: o, alpha: 0, y: o.y - 30, duration: 1400, delay: 600, onComplete: () => o.destroy() });
      });
    }

    peddlerSay(msg, pdArg) {
      const pd = pdArg || this.peddler;
      if (!pd) return;
      pd.bubble?.destroy();
      const t = this.add.text(0, 0, msg, { fontSize: "13px", color: "#2a1840", fontStyle: "bold", align: "center" }).setOrigin(0.5);
      const w = t.width + 22;
      const h = t.height + 12;
      const g = this.add.graphics();
      g.fillStyle(0xfff7e6, 1);
      g.lineStyle(3, 0x24132f, 1);
      g.fillRoundedRect(-w / 2, -h / 2, w, h, h / 2);
      g.strokeRoundedRect(-w / 2, -h / 2, w, h, h / 2);
      g.fillTriangle(-6, h / 2 - 1, 6, h / 2 - 1, 0, h / 2 + 8);
      const c = this.add.container(pd.x, pd.y - 160, [g, t]).setDepth(955).setScale(0.3).setAlpha(0);
      pd.bubble = c;
      this.tweens.add({ targets: c, scale: 1, alpha: 1, duration: 260, ease: "Back.easeOut" });
      this.tweens.add({ targets: c, alpha: 0, delay: 3200, duration: 400, onComplete: () => c.destroy() });
    }

    updatePeddler() {
      const pd = this.peddler;
      if (!pd || !this.player) return;
      const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, pd.x, pd.y);
      this.nearPeddler = d < 120;
      if (pd.img.active) this.ySort?.(pd.img);
      this.peddlerPrompt?.setVisible(this.nearPeddler && !this.peddlerOpen && !this.isPaused && !this.isGameOver && !this.isShopOpen);
      if (d < 360 && !this.nearPeddler && this.time.now > pd.sayAt) {
        pd.sayAt = this.time.now + 14000;
        this.peddlerSay(Phaser.Utils.Array.GetRandom(["이쪽이야~ 귀한 물건 있어!", "오늘 밤만 파는 거야, 히히", "달빛 물약 한 병 어때?"]));
      }
    }

    openPeddler() {
      if (!this.peddler || this.peddlerOpen || this.isGameOver || this.cardPickOpen) return;
      if (this.bagOpen) this.toggleBag(false);
      this.peddlerOpen = true;
      this.isPaused = true;
      this.physics.world.isPaused = true;
      this.player?.body?.setVelocity(0, 0);
      this.peddlerPrompt?.setVisible(false);
      playSfx(this, "sfxCoin", 0.35);
      const D = 2300;
      const parts = [];
      const zones = [];
      parts.push(this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x07040d, 0.72).setScrollFactor(0).setDepth(D).setInteractive());
      const face = this.add.image(GAME_W / 2 - 200, GAME_H / 2 - 168, "ghostPeddler").setScrollFactor(0).setDepth(D + 1);
      fitToHeight(face, 80);
      parts.push(face);
      parts.push(uiText(this, GAME_W / 2 + 20, GAME_H / 2 - 186, "보따리장수 유령", 26, { color: "#ffe9a8", stroke: "#2a1446", strokeThickness: 6 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 1));
      parts.push(uiText(this, GAME_W / 2 + 20, GAME_H / 2 - 154, "만월의 밤에만 파는 스페셜 물건 · 하나씩만 살 수 있어요", 13, { light: true, color: "#e9dcff" }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 1));
      const goldT = uiText(this, GAME_W / 2 + 20, GAME_H / 2 - 128, "", 15, { color: "#ffd86a" }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 1);
      parts.push(goldT);
      const CW = 196;
      const CH = 238;
      const cards = [];
      PEDDLER_ITEMS.forEach((it, i) => {
        const cx = GAME_W / 2 + (i - 1.5) * (CW + 14);
        const cy = GAME_H / 2 + 34;
        const ct = this.add.container(cx, cy).setScrollFactor(0).setDepth(D + 1);
        const g = this.add.graphics();
        const icon = it.icon ? this.add.image(0, -CH / 2 + 84, itemTextureKeyForId(it.icon)) : uiText(this, 0, -CH / 2 + 84, "★", 40, { color: "#ffd86a", stroke: "#2a1446", strokeThickness: 6 }).setOrigin(0.5);
        if (it.icon) fitToHeight(icon, 52);
        const title = uiText(this, 0, -CH / 2 + 30, it.name, it.name.includes("\n") ? 15 : 18, { color: "#1b0f22", align: "center", lineSpacing: 2 }).setOrigin(0.5);
        const desc = uiText(this, 0, 14, it.desc, 14, { color: "#ffffff", align: "center", lineSpacing: 5 }).setOrigin(0.5);
        const btn = this.add.graphics();
        const btnT = uiText(this, 0, CH / 2 - 30, "", 16, { color: "#ffffff" }).setOrigin(0.5);
        ct.add([g, icon, title, desc, btn, btnT]);
        ct.setScale(0.6).setAlpha(0);
        this.tweens.add({ targets: ct, scale: 1, alpha: 1, duration: 260, delay: 70 * i, ease: "Back.easeOut" });
        parts.push(ct);
        cards.push({ it, ct, g, btn, btnT });
        const z = this.add.zone(cx, cy, CW, CH).setScrollFactor(0).setDepth(D + 2).setInteractive({ useHandCursor: true });
        z.on("pointerup", () => this.buyPeddlerItem(it, ct));
        zones.push(z);
      });
      const closeY = GAME_H / 2 + 200;
      const cb = makePillButton(this, GAME_W / 2, closeY, 150, 40, this.isMobile ? "닫기" : "닫기 (E)", { size: 16, variant: "secondary" }).setScrollFactor(0).setDepth(D + 1);
      cb.list?.forEach((ch) => ch.setScrollFactor?.(0));
      parts.push(cb);
      const cz = this.add.zone(GAME_W / 2, closeY, 160, 46).setScrollFactor(0).setDepth(D + 2).setInteractive({ useHandCursor: true });
      cz.on("pointerup", () => this.closePeddler());
      zones.push(cz);
      const keyFn = () => this.closePeddler();
      this.input.keyboard?.on("keydown-E", keyFn);
      this.input.keyboard?.on("keydown-ESC", keyFn);
      const render = () => {
        const gold = getGold();
        goldT.setText(`보유 골드 ${gold.toLocaleString("en-US")} G`);
        cards.forEach(({ it, g, btn, btnT }) => {
          const sold = (this.peddlerBought || []).includes(it.id);
          g.clear();
          g.fillStyle(0x1e1030, 0.97);
          g.fillRoundedRect(-CW / 2, -CH / 2, CW, CH, 18);
          g.fillStyle(it.color, sold ? 0.35 : 0.92);
          g.fillRoundedRect(-CW / 2, -CH / 2, CW, 56, { tl: 18, tr: 18, bl: 0, br: 0 });
          g.lineStyle(3, it.color, sold ? 0.35 : 1);
          g.strokeRoundedRect(-CW / 2, -CH / 2, CW, CH, 18);
          btn.clear();
          const can = !sold && gold >= it.price;
          btn.fillStyle(sold ? 0x3a3048 : can ? 0x7b3fe4 : 0x4a3a5e, 1);
          btn.fillRoundedRect(-62, CH / 2 - 47, 124, 34, 17);
          btnT.setText(sold ? "구매 완료" : `${it.price} G`);
          btnT.setColor(sold ? "#a99bbd" : can ? "#ffffff" : "#ff9f9f");
        });
      };
      render();
      this._peddlerUi = { parts, zones, keyFn, render, openedAt: this.time.now };
      this.assignCameraLayers?.();
    }

    closePeddler() {
      const u = this._peddlerUi;
      if (!u) return;
      if (this.time.now - u.openedAt < 250) return;
      u.parts.forEach((o) => o.destroy());
      u.zones.forEach((o) => o.destroy());
      this.input.keyboard?.off("keydown-E", u.keyFn);
      this.input.keyboard?.off("keydown-ESC", u.keyFn);
      this._peddlerUi = null;
      this.peddlerOpen = false;
      this.isPaused = false;
      this.physics.world.isPaused = false;
      this._cardNextAt = this.time.now + 300;
    }

    buyPeddlerItem(it, ct) {
      const u = this._peddlerUi;
      if (!u || this.time.now - u.openedAt < 300) return;
      this.peddlerBought = this.peddlerBought || [];
      if (this.peddlerBought.includes(it.id)) return;
      const gold = getGold();
      const deny = (msg) => {
        playSfx(this, "sfxDeny", 0.4);
        this.tweens.add({ targets: ct, x: { from: ct.x - 6, to: ct.x }, duration: 260, ease: "Elastic.easeOut" });
        this.flashInfo(msg);
      };
      if (gold < it.price) return deny(`골드가 부족해요 · ${it.price - gold} G 더 필요해요`);
      const room = (id, cnt) => {
        const r = (inv) => inv.reduce((n, e) => n + (!e ? 99 : e.slotKind === "item" && e.itemId === id ? 99 - (e.count || 1) : 0), 0);
        return r(this.inventory) + r(this.bag) >= cnt;
      };
      if (it.id === "moonpotion") {
        this.hp = this.maxHp;
        this.hunger = 100;
        this.thirst = 100;
      } else if (it.id === "luckycard") {
        this.cardPending = (this.cardPending || 0) + 1;
      } else {
        const id = it.id === "dynapack" ? "dynamite" : "lantern";
        const n = it.id === "dynapack" ? 3 : 2;
        if (!room(id, n)) return deny("빈 칸이 없어요! 슬롯이나 가방을 정리해 주세요.");
        addItemAcross(this.inventory, this.bag, id, itemTextureKeyForId(id), n);
        this.reconcileEquippedSlotAfterChange();
        if (this.bagOpen) this.refreshBagHud();
      }
      setGold(gold - it.price);
      if (this.tTotalXp) this.tTotalXp.setText(getGold().toLocaleString("en-US"));
      this.peddlerBought.push(it.id);
      playSfx(this, "sfxBuy", 0.5);
      this.tweens.add({ targets: ct, scale: { from: 1.07, to: 1 }, duration: 220, ease: "Back.easeOut" });
      this.flashInfo(it.id === "luckycard" ? "행운 카드! 창을 닫으면 강화 카드를 골라요" : `${it.name.replace(/\n/g, " ")} 구매!`);
      u.render();
      this.saveRunToStorage();
    }

    setWeather(w) {
      if (this.wxFx) {
        const fx = this.wxFx;
        this.wxFx = null;
        [fx.emitter, fx.overlay, fx.moonTint].forEach((o) => {
          if (!o) return;
          if (o.stop) o.stop();
          this.tweens.add({ targets: o, alpha: 0, duration: 1500, onComplete: () => o.destroy() });
        });
      }
      this.weatherNow = w;
      if (this.wxLabel) this.wxLabel.setText(w ? WEATHER_INFO[w].short : "");
      if (!w) return;
      if (!this.textures.exists("wxRain")) {
        const g = this.make.graphics({ x: 0, y: 0, add: false });
        g.fillStyle(0xd6e6ff, 1).fillRect(0, 0, 2, 18);
        g.generateTexture("wxRain", 2, 18);
        g.clear();
        g.fillStyle(0xffffff, 1).fillCircle(4, 4, 4);
        g.generateTexture("wxSnow", 8, 8);
        g.destroy();
      }
      const fx = {};
      const D = 942;
      if (w === "rain") {
        fx.emitter = this.add.particles(0, 0, "wxRain", {
          x: { min: -40, max: GAME_W + 160 },
          y: -30,
          lifespan: 950,
          speedY: { min: 680, max: 860 },
          speedX: { min: -170, max: -130 },
          rotate: 11,
          alpha: { start: 0.5, end: 0.3 },
          scaleY: { min: 0.8, max: 1.3 },
          quantity: 3,
          frequency: 22
        });
        fx.overlay = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x1b2a48, 0.16);
      } else if (w === "snow") {
        fx.emitter = this.add.particles(0, 0, "wxSnow", {
          x: { min: -40, max: GAME_W + 40 },
          y: -16,
          lifespan: 9000,
          speedY: { min: 40, max: 85 },
          speedX: { min: -28, max: 28 },
          scale: { min: 0.5, max: 1.3 },
          alpha: { min: 0.55, max: 0.95 },
          quantity: 2,
          frequency: 55
        });
        fx.overlay = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0xe6eeff, 0.12);
      } else if (w === "moon") {
        fx.moonTint = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x8fa0ff, 0.1).setAlpha(0);
      }
      [fx.emitter, fx.overlay, fx.moonTint].forEach((o) => o && o.setScrollFactor(0).setDepth(D));
      if (fx.overlay) {
        const a = fx.overlay.fillAlpha;
        fx.overlay.setFillStyle(fx.overlay.fillColor, a).setAlpha(0);
        this.tweens.add({ targets: fx.overlay, alpha: 1, duration: 2000 });
      }
      this.wxFx = fx;
      this.time.delayedCall(2600, () => {
        if (this.isGameOver || this.weatherNow !== w) return;
        this.showZoneBanner(`✦ ${WEATHER_INFO[w].name} ✦`, WEATHER_INFO[w].desc);
      });
    }

    tryOpenCardPick() {
      if (this.isGameOver || this.peddlerOpen || this.isPaused || this.isShopOpen || this.isEscapeOpen || this.isNoteOpen || this.escaped || this.runaway) return;
      if (this.tutorialActive || this.tutorialBlocksPlay || this.tutorialOverlayParts || this.isDiscardConfirmOpen) return;
      if (this.time.now < (this._cardNextAt || 0)) return;
      this.openCardPick();
    }

    openCardPick() {
      const b = this.runBuffs || (this.runBuffs = {});
      let pool = RUN_CARDS.filter((c) => c.id !== "supply" && (b[c.id] || 0) < c.max);
      Phaser.Utils.Array.Shuffle(pool);
      const picks = pool.slice(0, 3);
      while (picks.length < 3) picks.push(RUN_CARDS.find((c) => c.id === "supply"));
      // 배고프거나 목마르면 보급 상자가 한 장 섞일 수 있음
      if ((this.hunger < 30 || this.thirst < 30) && !picks.some((c) => c.id === "supply") && Math.random() < 0.6) picks[2] = RUN_CARDS.find((c) => c.id === "supply");
      this.cardPickOpen = true;
      this.isPaused = true;
      this.physics.world.isPaused = true;
      this.player?.body?.setVelocity(0, 0);
      playSfx(this, "sfxLevelUp", 0.6);
      const parts = [];
      const zones = [];
      const D = 2300;
      const dim = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x07040d, 0.72).setScrollFactor(0).setDepth(D).setInteractive();
      parts.push(dim);
      parts.push(uiText(this, GAME_W / 2, GAME_H / 2 - 178, "강화 카드!", 26, { color: "#ffd86a", stroke: "#2a1446", strokeThickness: 6 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 1));
      parts.push(uiText(this, GAME_W / 2, GAME_H / 2 - 146, "이번 판에만 적용돼요 · 하나를 골라요", 14, { light: true, color: "#e9dcff" }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 1));
      const CW = 196;
      const CH = 236;
      picks.forEach((c, i) => {
        const cx = GAME_W / 2 + (i - 1) * (CW + 22);
        const cy = GAME_H / 2 + 18;
        const ct = this.add.container(cx, cy).setScrollFactor(0).setDepth(D + 1);
        const g = this.add.graphics();
        g.fillStyle(0x1e1030, 0.97);
        g.fillRoundedRect(-CW / 2, -CH / 2, CW, CH, 18);
        g.fillStyle(c.color, 0.9);
        g.fillRoundedRect(-CW / 2, -CH / 2, CW, 54, { tl: 18, tr: 18, bl: 0, br: 0 });
        g.lineStyle(3, c.color, 1);
        g.strokeRoundedRect(-CW / 2, -CH / 2, CW, CH, 18);
        const lvNow = b[c.id] || 0;
        const title = uiText(this, 0, -CH / 2 + 27, c.name, 19, { color: "#1b0f22" }).setOrigin(0.5);
        const desc = uiText(this, 0, -6, c.desc, 15, { color: "#ffffff", align: "center", lineSpacing: 6 }).setOrigin(0.5);
        const lvT = uiText(this, 0, CH / 2 - 58, c.id === "supply" ? "즉시 받기" : `단계 ${lvNow} → ${lvNow + 1} (최대 ${c.max})`, 12, { light: true, color: "#cbbfe3" }).setOrigin(0.5);
        const key = uiText(this, 0, CH / 2 - 26, this.isMobile ? "눌러서 고르기" : `${i + 1}번 키 · 클릭`, 12, { color: "#ffd86a" }).setOrigin(0.5);
        ct.add([g, title, desc, lvT, key]);
        ct.setScale(0.6).setAlpha(0);
        this.tweens.add({ targets: ct, scale: 1, alpha: 1, duration: 260, delay: 80 * i, ease: "Back.easeOut" });
        parts.push(ct);
        const z = this.add.zone(cx, cy, CW, CH).setScrollFactor(0).setDepth(D + 2).setInteractive({ useHandCursor: true });
        z.on("pointerover", () => ct.setScale(1.05));
        z.on("pointerout", () => ct.setScale(1));
        z.on("pointerup", () => this.pickCard(c));
        zones.push(z);
      });
      const keys = ["ONE", "TWO", "THREE"];
      const keyFns = keys.map((k, i) => {
        const fn = () => this.pickCard(picks[i]);
        this.input.keyboard?.on(`keydown-${k}`, fn);
        return [k, fn];
      });
      this._cardUi = { parts, zones, keyFns, openedAt: this.time.now };
    }

    pickCard(c) {
      const u = this._cardUi;
      if (!u || !this.cardPickOpen) return;
      if (this.time.now - u.openedAt < 350) return; // 열리자마자 누른 공격 클릭이 바로 골라지지 않게
      u.parts.forEach((o) => o.destroy());
      u.zones.forEach((o) => o.destroy());
      u.keyFns.forEach(([k, fn]) => this.input.keyboard?.off(`keydown-${k}`, fn));
      this._cardUi = null;
      const b = this.runBuffs || (this.runBuffs = {});
      if (c.id === "supply") {
        addItemAcross(this.inventory, this.bag, "food", itemTextureKeyForId("food"), 1);
        addItemAcross(this.inventory, this.bag, "water", itemTextureKeyForId("water"), 1);
        if (this.bagOpen) this.refreshBagHud();
      } else {
        b[c.id] = (b[c.id] || 0) + 1;
        const prevMax = this.maxHp;
        const st = applyRunBuffStats(charStats(this.characterId), b);
        if (this.perk === "nightVision") st.atkMul *= 1.2;
        this.stats = st;
        this.maxHp = st.maxHp;
        if (c.id === "hp") this.hp = Math.min(this.maxHp, this.hp + (this.maxHp - prevMax));
      }
      this.cardPending = Math.max(0, (this.cardPending || 0) - 1);
      this.runCardLv = (this.runCardLv || 0) + 1;
      this.cardPickOpen = false;
      this.isPaused = false;
      this.physics.world.isPaused = false;
      this._cardNextAt = this.time.now + 500;
      playSfx(this, "sfxCraft", 0.55);
      this.flashInfo(`${c.name}! ${c.desc.replace(/\n/g, " ")}`);
      this.refreshRunCardBar();
      this.bumpDaily("card");
      this.saveRunToStorage();
    }

    grantXp(amount, worldX, worldY) {
      const n = Math.max(0, Math.floor(amount * (this.nightEvent === "fog" ? 1.5 : 1)));
      if (n <= 0) return;
      const before = getStoredTotalXp();
      const rankBefore = getXpRankInfo(before).code;
      addStoredXp(n);
      this.addRunXp(n);
      const after = getStoredTotalXp();
      this.refreshXpLine();
      this.checkXpMilestones(before, after, rankBefore);
      if (worldX != null && worldY != null) {
        const t = this.add
          .text(worldX, worldY - 36, `+${n} XP`, { fontSize: "16px", color: "#8eff9a", fontStyle: "bold" })
          .setOrigin(0.5)
          .setDepth(960);
        this.tweens.add({
          targets: t,
          y: worldY - 58,
          alpha: 0,
          duration: 780,
          ease: "Cubic.easeOut",
          onComplete: () => t.destroy()
        });
      }
    }

    damageText(x, y, msg, kind = "player") {
      // kind: hit(몬스터 피해) · crit(강타) · obj(오브젝트) · player(내가 받은 피해/회복)
      const styles = {
        hit: { size: 15, color: "#ffffff", stroke: "#3b0d24" },
        crit: { size: 19, color: "#ffe14d", stroke: "#5a1a00" },
        obj: { size: 12, color: "#efe6ff", stroke: "#24123a" },
        poison: { size: 13, color: "#b6ff5a", stroke: "#1b2a10" },
        player: { size: 14, color: String(msg).startsWith("+") ? "#9dffb4" : "#ff7f9a", stroke: "#2a0612" }
      };
      const st = styles[kind] || styles.player;
      const t = this.add
        .text(x + Phaser.Math.Between(-6, 6), y, msg, {
          fontSize: `${st.size}px`,
          fontStyle: "bold",
          color: st.color,
          stroke: st.stroke,
          strokeThickness: Math.max(3, Math.round(st.size * 0.28))
        })
        .setOrigin(0.5)
        .setDepth(980)
        .setScale(kind === "crit" ? 1.9 : 1.5);
      this.tweens.add({ targets: t, scale: 1, duration: 140, ease: "Back.easeOut" });
      this.tweens.add({
        targets: t,
        y: y - (kind === "crit" ? 30 : 22),
        alpha: 0,
        delay: 260,
        duration: 420,
        ease: "Quad.easeIn",
        onComplete: () => t.destroy()
      });
    }

    /** 짧은 히트스톱: 물리·트윈을 잠깐 느리게 해 '딱' 멈추는 느낌 */
    hitStop(ms = 45) {
      if (this.isGameOver) return;
      const w = this.physics?.world;
      if (!w) return;
      w.timeScale = 6;
      this.tweens.timeScale = 0.15;
      clearTimeout(this._hitStopTimer);
      this._hitStopTimer = setTimeout(() => {
        if (w) w.timeScale = 1;
        if (this.tweens) this.tweens.timeScale = 1;
      }, ms);
    }

    /** 몬스터 피격 반응: 하얀 번쩍 → 일그러진 표정 + 찌그러짐 + 넉백 */
    monsterHitReaction(m, strong) {
      const meta = m.getData("monster");
      const bx = m.getData("baseSX") || m.scaleX;
      const by = m.getData("baseSY") || m.scaleY;
      const faceKey = m.getData("faceKey");
      const hurtKey = faceKey && !m.getData("dirSheet") ? `${faceKey}Hurt` : null;
      const idle = m.getData("idleTween");
      idle?.pause();
      m.getData("hitTween")?.stop();
      m.setTintFill(0xffffff);
      this.time.delayedCall(55, () => m.active && m.clearTint());
      if (hurtKey && this.textures.exists(hurtKey)) {
        m.setTexture(hurtKey);
        m.getData("faceTimer")?.remove(false);
        m.setData(
          "faceTimer",
          this.time.delayedCall(strong ? 420 : 300, () => {
            if (m.active && faceKey) m.setTexture(faceKey);
          })
        );
      }
      // 찌그러짐(가로로 퍼지고 세로로 눌림) → 탄성 있게 복원
      m.setScale(bx * (strong ? 1.34 : 1.24), by * (strong ? 0.7 : 0.78));
      const ht = this.tweens.add({
        targets: m,
        scaleX: bx,
        scaleY: by,
        duration: strong ? 360 : 280,
        ease: "Elastic.easeOut",
        easeParams: [1.1, 0.45],
        onComplete: () => {
          if (idle && m.active) idle.resume();
        }
      });
      m.setData("hitTween", ht);
      // 넉백: 잠깐 멈췄다가(히트스톱) 플레이어 반대쪽으로 튕김
      if (meta && m.body) {
        const ang = Phaser.Math.Angle.Between(this.player.x, this.player.y, m.x, m.y);
        const power = (strong ? 330 : 230) / (meta.isBoss ? 2.6 : 1);
        meta.stunUntil = this.time.now + (strong ? 300 : 210);
        m.body.setVelocity(0, 0);
        this.time.delayedCall(40, () => {
          if (m.active && m.body) m.body.setVelocity(Math.cos(ang) * power, Math.sin(ang) * power);
        });
      }
      this.hitStop(strong ? 65 : 40);
      this.cameras.main.shake(strong ? 110 : 70, strong ? 0.0028 : 0.0014);
    }

    /** 걷기 모션: 걸음마다 통통 튀고 좌우로 뒤뚱 + 발밑 먼지와 발소리 (무기도 함께 흔들림) */
    updateWalkAnim(dt, moving) {
      const body = this.playerBody;
      const w = this.playerWeapon;
      if (!body || this.isGameOver) return;
      const attacking = this.time.now < (this.attackAnimUntil || 0);
      const stick = this.tarStick || 0;
      if (moving) this.walkT = (this.walkT || 0) + dt * 0.0115 * (1 - 0.45 * stick);
      this.walkAmt = Phaser.Math.Linear(this.walkAmt || 0, moving ? 1 : 0, Math.min(1, dt * 0.014));
      const amt = this.walkAmt;
      const s = Math.sin(this.walkT || 0);
      const hop = Math.abs(s);
      // 몸의 통통·뒤뚱은 공격 중에도 유지(공격 모션은 x·크기만 움직임)
      if (this.lalaAnimOn) {
        body.y = 7 * (this.tarSink || 0);
        body.angle = 0;
      } else {
        body.y = -hop * 5 * amt * (1 - 0.6 * stick) + 7 * (this.tarSink || 0);
        body.angle = s * 5 * amt;
      }
      // 발이 땅에 닿는 순간(반주기마다) 먼지 + 발소리
      const step = Math.floor((this.walkT || 0) / Math.PI);
      if (moving && step !== this.lastWalkStep) {
        this.lastWalkStep = step;
        if (this.inTarNow) {
          const vol = getGameSettings().masterVolume;
          if (vol > 0 && this.cache.audio.exists("sfxTar")) this.sound.play("sfxTar", { volume: 0.3 * vol, rate: Phaser.Math.FloatBetween(0.85, 1.1) });
        } else this.spawnStepDust(step % 2 === 0 ? -1 : 1);
        if (!this.inTarNow && this.cache.audio.exists("sfxStep")) {
          const vol = getGameSettings().masterVolume;
          if (vol > 0) this.sound.play("sfxStep", { volume: 0.16 * vol, rate: step % 2 === 0 ? 0.95 : 1.08 });
        }
      }
      // 무기는 손을 따라 위아래로, 걸음에 맞춰 살짝 흔들림
      if (w && w.visible && !attacking) {
        const hold = weaponHold(this.equippedWeapon?.id, this.characterId);
        const dir = this.playerFacingLeft ? -1 : 1;
        const off = this.lalaHoldOff();
        w.x = (hold.x + off.x) * dir;
        w.y = hold.y + off.y + body.y;
        w.angle = hold.angle * dir + s * 7 * amt * dir;
      }
    }

    spawnStepDust(side) {
      const x = this.player.x + side * 9 + Phaser.Math.Between(-2, 2);
      const y = this.player.y + 52;
      for (let i = 0; i < 3; i++) {
        const p = this.add
          .ellipse(x + Phaser.Math.Between(-4, 4), y, Phaser.Math.Between(7, 11), Phaser.Math.Between(4, 6), 0xd9c9ee, 0.55)
          .setDepth((this.player.depth || 0) - 0.1);
        this.tweens.add({
          targets: p,
          x: p.x + Phaser.Math.Between(-10, 10),
          y: y - Phaser.Math.Between(3, 8),
          scaleX: 1.8,
          scaleY: 1.5,
          alpha: 0,
          duration: Phaser.Math.Between(260, 380),
          ease: "Quad.easeOut",
          onComplete: () => p.destroy()
        });
      }
    }

    /** 들고 있는 무기를 손 위치/방향에 맞춤 */
    applyWeaponHold() {
      const w = this.playerWeapon;
      if (!w) return;
      const hold = weaponHold(this.equippedWeapon?.id, this.characterId);
      const left = !!this.playerFacingLeft;
      const dir = left ? -1 : 1;
      setWeaponGrip(w, hold, hold.mirror ? !left : left);
      const off = this.lalaHoldOff();
      w.setPosition((hold.x + off.x) * dir, hold.y + off.y);
      w.setAngle(hold.angle * dir);
      // 석궁처럼 손 아래로 내려오는 무기는 몸 앞에 보이게
      if (this.player && this.playerBody) {
        const list = this.player.list;
        const wi = list.indexOf(w);
        const bi = list.indexOf(this.playerBody);
        if (wi < bi && !(this.lalaAnimOn && this.lalaDir === "back")) this.player.moveAbove(w, this.playerBody);
      }
    }

    /** 옆모습일 때 무기를 얼굴 앞이 아닌 손 높이로 */
    lalaHoldOff() {
      // 방향(정면/옆/뒤)별 손 위치 차이
      if (!this.lalaAnimOn) return { x: 0, y: 0 };
      const hp = HAND_POS[this.characterId] || HAND_POS.lala;
      const d = hp[this.lalaDir] || hp.front;
      return { x: d.x - hp.front.x, y: d.y - hp.front.y };
    }

    ensureLalaAnims() {
      if (this.characterId === "hyunsu") {
        Object.entries(HYUN_ANIMS).forEach(([act, cfg]) =>
          ["front", "side", "back"].forEach((dir) =>
            [1, 2, 3].forEach((lv) => {
              const k = charSheetKey("hyunsu", act, dir, lv);
              if (this.anims.exists(k) || !this.textures.exists(k)) return;
              this.anims.create({
                key: k,
                frames: this.anims.generateFrameNumbers(k, { start: 0, end: cfg.n - 1 }),
                frameRate: cfg.fps,
                repeat: ["idle", "walk", "walkgun", "walkcross"].includes(act) ? -1 : 0,
                yoyo: act === "idle"
              });
            })
          )
        );
        // 무기 든 채 서 있기 = 무기 든 걷기 첫 프레임
        [["idlegun", "walkgun"], ["idlecross", "walkcross"]].forEach(([act, src]) =>
          ["front", "side", "back"].forEach((dir) =>
            [1, 2, 3].forEach((lv) => {
              const k = charSheetKey("hyunsu", act, dir, lv);
              const tex = charSheetKey("hyunsu", src, dir, lv);
              if (this.anims.exists(k) || !this.textures.exists(tex)) return;
              this.anims.create({ key: k, frames: [{ key: tex, frame: 0 }], frameRate: 1, repeat: -1 });
            })
          )
        );
        return;
      }
      Object.entries(LALA_IDLE_FROM).forEach(([act, src]) =>
        ["front", "side", "back"].forEach((dir) =>
          (dir === "back" ? [0] : [1, 2, 3, 4]).forEach((lv) => {
            const k = lalaSheetKey(act, dir, lv);
            const tex = lalaSheetKey(src, dir, lv);
            if (this.anims.exists(k) || !this.textures.exists(tex)) return;
            this.anims.create({ key: k, frames: [{ key: tex, frame: 0 }], frameRate: 1, repeat: -1 });
          })
        )
      );
      Object.entries(LALA_ANIMS).forEach(([act, cfg]) =>
        ["front", "side", "back"].forEach((dir) =>
          (dir === "back" ? [0] : [1, 2, 3, 4]).forEach((lv) => {
            const k = lalaSheetKey(act, dir, lv);
            if (this.anims.exists(k) || !this.textures.exists(k)) return;
            this.anims.create({
              key: k,
              frames: this.anims.generateFrameNumbers(k, { start: 0, end: cfg.n - 1 }),
              frameRate: cfg.fps,
              repeat: ["attack", "hit", "use", "gather", "die", "faint"].includes(act) ? 0 : -1,
              yoyo: act === "idle"
            });
          })
        )
      );
    }

    /** 짧은 동작 재생 (피격·사용) — 그 캐릭터 시트에 있을 때만 */
    playAnimOverride(act, ms) {
      if (!this.lalaAnimOn || this.isGameOver) return;
      if (!charAnimDefs(this.characterId === "hyunsu" ? "hyunsu" : "lala")[act]) return;
      // 시트 길이만큼은 끝까지 재생(짧게 잘려 무기가 도중에 다시 보이는 문제 방지)
      const def = charAnimDefs(this.characterId === "hyunsu" ? "hyunsu" : "lala")[act];
      const full = def ? Math.ceil((def.n / def.fps) * 1000) : ms;
      this._animOverride = { act, until: this.time.now + Math.max(ms, full) };
      this._lalaKey = null;
      this.updateLalaAnim(false);
    }

    /** 방향(dx,dy)을 정면/옆면/뒷면으로 */
    lalaDirOf(dx, dy) {
      if (Math.abs(dy) > Math.abs(dx) * 1.15) return dy < 0 ? "back" : "front";
      return "side";
    }

    updateLalaAnim(moving) {
      if (!this.lalaAnimOn || !this.playerBody || this.isGameOver || !this.playerBody.anims) return;
      const attacking = this.time.now < (this.attackAnimUntil || 0);
      const isHy = this.characterId === "hyunsu";
      // 권총·석궁: 라라·현수 모두 무기를 든 걷기/대기/사격 시트
      const rk = lalaRangedKind(this.equippedWeapon?.id);
      // 권총·석궁은 그림 속 무기를 쓰므로 손에 붙는 무기 이미지는 숨김
      if (this.playerWeapon) this.playerWeapon.setAlpha(rk ? 0 : 1);
      // 무기 종류가 바뀌어 그림 세트가 바뀔 때: 살짝 튀는 연출로 자연스럽게
      if (this._lalaKind !== undefined && this._lalaKind !== rk) {
        const body = this.playerBody;
        const sx = 108 / LALA_ANIM.charH;
        const sy = sx;
        this.tweens.killTweensOf(body);
        body.setScale(sx * 1.08, sy * 0.9);
        this.tweens.add({ targets: body, scaleX: sx, scaleY: sy, duration: 220, ease: "Back.easeOut" });
        for (let i = 0; i < 8; i++) {
          const a = (Math.PI * 2 * i) / 8;
          const p = this.add.circle(this.player.x, this.player.y + 10, 4, 0xfff4d0, 0.85).setDepth(this.player.depth + 1);
          this.tweens.add({ targets: p, x: p.x + Math.cos(a) * 34, y: p.y + Math.sin(a) * 18 - 6, alpha: 0, scale: 0.4, duration: 320, onComplete: () => p.destroy() });
        }
      }
      this._lalaKind = rk;
      let act = rk ? (attacking ? `shoot${rk}` : moving ? `walk${rk}` : `idle${rk}`) : attacking ? "attack" : moving ? "walk" : "idle";
      const hyGun = isHy && this.equippedWeapon?.id === "gun_lv2";
      const hyCross = isHy && this.equippedWeapon?.id === "cross_lv1";
      if (isHy && attacking && hyGun) act = "shootgun";
      else if (isHy && attacking && hyCross) act = "shootcross";
      else if (!rk && attacking && this.time.now < (this._gatherUntil || 0)) act = "gather";
      // 피격·아이템 사용 같은 짧은 동작 (현수 전용 시트)
      const ov = this._animOverride;
      if (ov && this.time.now < ov.until && !attacking) act = ov.act;
      if (this.playerWeapon) this.playerWeapon.setAlpha(rk || act === "shootgun" || act === "shootcross" || act === "use" || act === "hit" || act === "die" || act === "faint" ? 0 : 1);
      const dir = attacking ? this.lalaAttackDir || this.lalaDir : this.lalaDir;
      const lv = Math.max(1, Math.min(isHy ? 3 : 4, this.maskLevel || 1));
      let key = charSheetKey(isHy ? "hyunsu" : "lala", act, dir, lv);
      if (!this.anims.exists(key)) key = charSheetKey(isHy ? "hyunsu" : "lala", moving ? "walk" : "idle", dir, lv);
      if (key === this._lalaKey) return;
      this._lalaKey = key;
      if (this.anims.exists(key)) this.playerBody.play(key, true);
      // 뒷모습일 때는 무기를 몸 뒤로
      const w = this.playerWeapon;
      if (w && this.player && this.player.list.includes(w)) {
        if (dir === "back") this.player.moveBelow(w, this.playerBody);
        else this.player.moveAbove(w, this.playerBody);
      }
    }

    /** 채집 반짝임: 손끝(대상 쪽)에서 노란 선 3개가 톡 튀어나옴 (채집 시트의 노란 효과) */
    playGatherSparkle(target) {
      if (!this.player || this.isGameOver) return;
      const p = this.player;
      const tx = target ? target.x : p.x + (this.playerFacingLeft ? -1 : 1) * 30;
      const ty = target ? target.y : p.y;
      const dx = tx - p.x, dy = ty - p.y;
      const len = Math.max(1, Math.hypot(dx, dy));
      const reach = Math.min(30, len * 0.6);
      const cx = p.x + (dx / len) * reach;
      const cy = p.y + 14 + (dy / len) * reach * 0.4;
      const base = Math.atan2(dy, dx);
      const depth = p.depth + 2;
      [-0.75, 0, 0.75].forEach((off, i) => {
        const a = base + off;
        const g = this.add.rectangle(cx + Math.cos(a) * 6, cy + Math.sin(a) * 6, 10, 3, 0xffd23a, 1)
          .setRotation(a).setDepth(depth).setStrokeStyle(1, 0xfff6c0, 0.9).setScale(0.3, 1);
        this.tweens.add({
          targets: g,
          x: cx + Math.cos(a) * 16,
          y: cy + Math.sin(a) * 16,
          scaleX: 1.2,
          duration: 130,
          delay: i * 25,
          ease: "Quad.easeOut",
          onComplete: () => this.tweens.add({ targets: g, alpha: 0, scaleX: 0.4, duration: 140, onComplete: () => g.destroy() })
        });
      });
      const star = this.add.star(cx, cy, 4, 1.5, 5, 0xfff3a0, 1).setDepth(depth);
      this.tweens.add({ targets: star, scale: 1.8, alpha: 0, angle: 45, duration: 260, onComplete: () => star.destroy() });
    }

    /** 플레이어 공격 모션: 근접은 크게 휘두르기 + 앞으로 내딛기, 원거리는 반동 */
    playAttackMotion(target) {
      const w = this.playerWeapon;
      const body = this.playerBody;
      if (!w || !body || !this.equippedWeapon) return;
      const wid = this.equippedWeapon.id;
      const toLeft = target ? target.x < this.player.x : this.playerFacingLeft;
      this._gatherUntil = 0;
      if (this.lalaAnimOn) {
        this.lalaAttackDir = target ? this.lalaDirOf(target.x - this.player.x, target.y - this.player.y) : this.lalaDir;
        this._lalaKey = null;
      }
      // 공격 방향을 바라보게
      this.playerFacingLeft = toLeft;
      body.flipX = toLeft;
      const hold = weaponHold(wid, this.characterId);
      const dir = toLeft ? -1 : 1;
      const off = this.lalaHoldOff();
      const restX = (hold.x + off.x) * dir;
      const restY = hold.y + off.y;
      const restA = hold.angle * dir;
      setWeaponGrip(w, hold, hold.mirror ? !toLeft : toLeft);
      if (body.getData("bsx") == null) {
        body.setData("bsx", body.scaleX);
        body.setData("bsy", body.scaleY);
      }
      const bsx = body.getData("bsx");
      const bsy = body.getData("bsy");
      this.tweens.killTweensOf([w, body]);
      this.attackAnimUntil = this.time.now + 340;
      w.setPosition(restX, restY).setAngle(restA);
      body.setPosition(0, 0).setScale(bsx, bsy);
      if (isRangedWeapon(wid)) {
        playSfx(this, wid === "cross_lv1" ? "sfxBow" : "sfxHitArrow", 0.32);
        // 반동: 뒤로 밀리며 총구가 들림
        w.setPosition(restX - 7 * dir, restY - 2).setAngle(restA - 14 * dir);
        this.tweens.add({ targets: w, x: restX, y: restY, angle: restA, duration: 200, ease: "Back.easeOut" });
        body.setScale(bsx * 0.96, bsy * 1.03);
        this.tweens.add({ targets: body, scaleX: bsx, scaleY: bsy, duration: 160, ease: "Quad.easeOut" });
        return;
      }
      const heavy = wid === "bat_lv2" || wid === "axe_lv1" || wid === "pickaxe_lv1" || wid === "chainsaw_lv11" || wid === "wrench_lv3";
      playSfx(this, heavy ? "sfxSwingHeavy" : "sfxSwing", 0.38);
      // 1) 뒤로 젖히기 → 2) 앞으로 크게 휘두르기 → 3) 제자리
      this.tweens.chain({
        targets: w,
        tweens: [
          { angle: -95 * dir, x: restX - 6 * dir, y: restY - 14, duration: 60, ease: "Quad.easeOut" },
          { angle: 70 * dir, x: restX + 10 * dir, y: restY + 6, duration: 90, ease: "Cubic.easeIn" },
          { angle: restA, x: restX, y: restY, duration: 160, ease: "Back.easeOut" }
        ]
      });
      // 몸: 살짝 웅크렸다가 앞으로 내딛음
      this.tweens.chain({
        targets: body,
        tweens: [
          { scaleX: bsx * 0.94, scaleY: bsy * 1.05, x: -3 * dir, duration: 60, ease: "Quad.easeOut" },
          { scaleX: bsx * 1.07, scaleY: bsy * 0.94, x: 7 * dir, duration: 90, ease: "Quad.easeIn" },
          { scaleX: bsx, scaleY: bsy, x: 0, duration: 180, ease: "Back.easeOut" }
        ]
      });
      // 휘두른 궤적(하얀 초승달)
      const arc = this.add.graphics().setDepth(this.player.depth + 1);
      const cx = this.player.x + 14 * dir;
      const cy = this.player.y + 2;
      const r = Math.max(30, (weaponRangeOf(this.equippedWeapon) || 60) * 0.45);
      const a0 = toLeft ? Math.PI + 1.1 : -1.1;
      const a1 = toLeft ? Math.PI - 1.0 : 1.0;
      arc.lineStyle(7, 0xffffff, 0.85);
      arc.beginPath();
      arc.arc(cx, cy, r, Math.min(a0, a1), Math.max(a0, a1), false);
      arc.strokePath();
      arc.lineStyle(3, 0xfff4b0, 0.9);
      arc.beginPath();
      arc.arc(cx, cy, r - 6, Math.min(a0, a1) + 0.15, Math.max(a0, a1) - 0.1, false);
      arc.strokePath();
      arc.setAlpha(0);
      this.tweens.add({ targets: arc, alpha: { from: 1, to: 0 }, delay: 60, duration: 200, onComplete: () => arc.destroy() });
    }

    /** 업적 카운터 올리기 + 달성 확인 */
    achBump(counter, n = 1) {
      const a = getAch();
      a.c[counter] = (a.c[counter] || 0) + n;
      setAch(a);
      ACHIEVEMENTS.forEach((x) => {
        if (x.c === counter && !a.done[x.id] && a.c[counter] >= x.n) this.achUnlock(x.id);
      });
    }

    achUnlock(id) {
      const a = getAch();
      if (a.done[id]) return;
      a.done[id] = true;
      setAch(a);
      (this.runNewAch = this.runNewAch || []).push(id);
      const x = ACHIEVEMENTS.find((q) => q.id === id);
      if (!x) return;
      this._achQueue = (this._achQueue || 0) + 1;
      const delay = 400 + (this._achQueue - 1) * 2600;
      this.time.delayedCall(delay, () => {
        this._achQueue = Math.max(0, (this._achQueue || 1) - 1);
        if (this.isGameOver && id !== "escape") return;
        if (x.gold) this.grantGold(x.gold);
        if (x.gem) this.grantGems(x.gem);
        const rw = [x.gold ? `+${x.gold} G` : "", x.gem ? `보석 +${x.gem}` : ""].filter(Boolean).join(" · ");
        this.showZoneBanner(`🏆 업적 달성! 「${x.name}」`, `${x.desc} · ${rw}`);
        playSfx(this, "sfxTitle", 0.55);
      });
    }

    /** 업적 화면 */
    openAchievements() {
      if (this.tutorialOverlayParts) return;
      this.tutorialBlocksPlay = true;
      if (this.physics?.world) this.physics.world.pause();
      if (this.player?.body) this.player.body.setVelocity(0, 0);
      const depth = 2800;
      const a = getAch();
      const doneN = ACHIEVEMENTS.filter((x) => a.done[x.id]).length;
      const root = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(depth);
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.78).setInteractive();
      const panel = drawUiPanel(this, 880, 478, { lineY: -180 });
      const title = uiText(this, 0, -208, `업적  ${doneN}/${ACHIEVEMENTS.length}`, 28, { stroke: "#2a0f45", strokeThickness: 6 }).setOrigin(0.5);
      root.add([dim, panel, title]);
      const cw = 270;
      const ch = 70;
      const gx = 10;
      const gy = 8;
      const x0 = -(cw * 3 + gx * 2) / 2 + cw / 2;
      const y0 = -132;
      ACHIEVEMENTS.forEach((x, i) => {
        const done = !!a.done[x.id];
        const cx = x0 + (i % 3) * (cw + gx);
        const cy = y0 + Math.floor(i / 3) * (ch + gy);
        const card = this.add.container(cx, cy);
        const g = this.add.graphics();
        g.fillStyle(done ? 0x3a2a10 : 0x000000, done ? 0.55 : 0.4);
        g.fillRoundedRect(-cw / 2, -ch / 2, cw, ch, 12);
        g.lineStyle(1, done ? 0xffd86a : 0xffffff, done ? 0.7 : 0.12);
        g.strokeRoundedRect(-cw / 2 + 0.5, -ch / 2 + 0.5, cw - 1, ch - 1, 12);
        g.fillStyle(done ? 0xffd86a : 0x3a3050, 1);
        g.fillCircle(-cw / 2 + 30, 0, 18);
        card.add(g);
        card.add(uiText(this, -cw / 2 + 30, 0, done ? "★" : "?", 18, { color: done ? "#5a3a00" : "#8a7fa0" }).setOrigin(0.5));
        card.add(uiText(this, -cw / 2 + 58, -14, x.name, 15, { color: done ? "#ffe9a8" : "#ffffff" }).setOrigin(0, 0.5));
        let prog = "";
        if (!done && x.c) prog = `  ${Math.min(x.n, a.c[x.c] || 0)}/${x.n}`;
        card.add(uiText(this, -cw / 2 + 58, 6, `${x.desc}${prog}`, 11, { light: true, color: done ? "#e8d8b0" : "#b8acd0" }).setOrigin(0, 0.5));
        const rw = [x.gold ? `${x.gold} G` : "", x.gem ? `보석 ${x.gem}` : ""].filter(Boolean).join(" · ");
        card.add(uiText(this, -cw / 2 + 58, 24, done ? "달성!" : `보상 ${rw}`, 10, { light: true, color: done ? "#ffd86a" : "#8a7fa0" }).setOrigin(0, 0.5));
        card.setAlpha(0);
        this.tweens.add({ targets: card, alpha: 1, delay: 60 + i * 35, duration: 220 });
        root.add(card);
      });
      const close = () => {
        if (!this.tutorialOverlayParts) return;
        this.tutorialOverlayParts = null;
        this.input.keyboard?.off("keydown-ESC", close);
        root.destroy();
        btn.destroy();
        this.tutorialBlocksPlay = false;
        if (this.physics?.world) this.physics.world.resume();
        [this.pauseKey, this.useItemKey].forEach((k) => k && Phaser.Input.Keyboard.JustDown(k));
      };
      const btn = makePillButton(this, GAME_W / 2, GAME_H / 2 + 194, 220, 50, "닫기", { size: 20, onClick: close })
        .setScrollFactor(0)
        .setDepth(depth + 5);
      this.input.keyboard?.once("keydown-ESC", close);
      root.setAlpha(0);
      this.tweens.add({ targets: root, alpha: 1, duration: 200 });
      this.tutorialOverlayParts = { root, btn };
    }

    /** 랜덤 밤 이벤트 시작: 안개의 밤 / 보물의 밤 / 붉은 달의 밤 */
    startNightEvent() {
      if (this.isGameOver || this.escaped || this.nightEvent) return;
      const kinds = [
        { id: "fog", name: "안개의 밤", desc: "앞이 더 어두워요 · 대신 경험치 ×1.5" },
        { id: "treasure", name: "보물의 밤", desc: "근처에 보물상자 4개가 나타났어요!" },
        { id: "blood", name: "붉은 달의 밤", desc: "몬스터가 더 많이 몰려와요 · 대신 골드 ×1.5" }
      ];
      const ev = Phaser.Utils.Array.GetRandom(kinds);
      this.nightEvent = ev.id;
      this.achBump?.("nightEvent", 1);
      this.runNights = (this.runNights || 0) + 1;
      this.bumpDaily("night");
      this.time.delayedCall(2200, () => {
        if (this.isGameOver || this.nightEvent !== ev.id) return;
        this.showZoneBanner(`✦ ${ev.name} ✦`, ev.desc);
        playSfx(this, ev.id === "treasure" ? "sfxTitle" : "sfxSlamWarn", 0.5);
      });
      if (ev.id === "blood") {
        this.bloodTint = this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0xff1a2a, 0).setScrollFactor(0).setDepth(940);
        this.ui?.add?.(this.bloodTint);
        this.tweens.add({ targets: this.bloodTint, fillAlpha: 0.12, duration: 2500 });
      }
      if (ev.id === "treasure") {
        this.nightChests = [];
        for (let i = 0; i < 4; i++) {
          let pos = null;
          for (let t = 0; t < 40; t++) {
            const a = Math.random() * Math.PI * 2;
            const r = 260 + Math.random() * 520;
            const x = this.player.x + Math.cos(a) * r;
            const y = this.player.y + Math.sin(a) * r;
            if (x < 120 || x > WORLD_W - 120 || y < 120 || y > WORLD_H - 120) continue;
            if (isReservedSpot(x, y, 60) || inGraveyard(y) !== inGraveyard(this.player.y) || this.isInTar(x, y)) continue;
            pos = { x, y };
            break;
          }
          if (!pos) continue;
          const c = this.add.image(pos.x, pos.y, "graveChest").setOrigin(0.5, 0.86).setInteractive();
          fitToHeight(c, 54);
          c.setData("objectSprite", c);
          c.setData("breakable", true);
          c.setData("objType", "chest");
          c.setData("hp", 30);
          c.setData("maxHp", 30);
          this.worldObjects.add(c);
          this.ySort(c);
          const sp = this.add.star(pos.x + 18, pos.y - 32, 4, 3, 8, 0xfff2a8).setDepth(830).setAlpha(0);
          this.tweens.add({ targets: sp, alpha: { from: 0, to: 1 }, scale: { from: 0.6, to: 1.2 }, duration: 700, yoyo: true, repeat: -1, repeatDelay: Phaser.Math.Between(300, 900) });
          c.setData("sparkle", sp);
          this.nightChests.push(c);
        }
      }
    }

    endNightEvent() {
      if (!this.nightEvent) return;
      const was = this.nightEvent;
      this.nightEvent = null;
      if (this.bloodTint) {
        const t = this.bloodTint;
        this.bloodTint = null;
        this.tweens.add({ targets: t, fillAlpha: 0, duration: 2000, onComplete: () => t.destroy() });
      }
      // 열지 못한 보물상자는 아침에 사라짐
      (this.nightChests || []).forEach((c) => {
        if (!c.active) return;
        c.getData("sparkle")?.destroy();
        this.worldObjects.remove(c);
        this.tweens.add({ targets: c, alpha: 0, duration: 600, onComplete: () => c.destroy() });
      });
      this.nightChests = null;
      if (was === "treasure") this.flashInfo("아침이 되자 남은 보물상자가 사라졌어요.");
    }

    /** 도감 기록: 처음 잡은 몬스터면 등록 배너 + 보상 */
    recordBestiaryKill(sprite) {
      const id = bestiaryIdOf(sprite);
      if (!id) return;
      const book = getBestiary();
      const first = !book[id];
      book[id] = (book[id] || 0) + 1;
      setBestiary(book);
      if (!first) return;
      (this.runNewBook = this.runNewBook || []).push(id);
      const entry = BESTIARY.find((b) => b.id === id);
      const all = BESTIARY.every((b) => book[b.id]);
      this.time.delayedCall(600, () => {
        if (this.isGameOver) return;
        this.grantGold(BESTIARY_FIRST_GOLD);
        this.grantGems(BESTIARY_FIRST_GEM);
        this.showZoneBanner(`도감 등록! 「${entry.name}」`, `처음 처치 보상 +${BESTIARY_FIRST_GOLD} G · 보석 +${BESTIARY_FIRST_GEM}  (${BESTIARY.filter((b) => book[b.id]).length}/${BESTIARY.length})`);
        playSfx(this, "sfxTitle", 0.45);
        if (all) {
          this.achUnlock("bestiary");
          this.time.delayedCall(2600, () => {
            if (this.isGameOver) return;
            this.grantGold(BESTIARY_ALL_GOLD);
            this.grantGems(BESTIARY_ALL_GEM);
            this.showZoneBanner("도감 완성!", `모든 몬스터 발견 · +${BESTIARY_ALL_GOLD} G · 보석 +${BESTIARY_ALL_GEM}`);
            playSfx(this, "sfxTitle", 0.6);
          });
        }
      });
    }

    /** 몬스터 도감 화면 */
    openBestiary() {
      if (this.tutorialOverlayParts) return;
      this.tutorialBlocksPlay = true;
      if (this.physics?.world) this.physics.world.pause();
      if (this.player?.body) this.player.body.setVelocity(0, 0);
      const depth = 2800;
      const book = getBestiary();
      const found = BESTIARY.filter((b) => book[b.id]).length;
      const root = this.add.container(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(depth);
      const dim = this.add.rectangle(0, 0, GAME_W + 40, GAME_H + 40, 0x07040d, 0.78).setInteractive();
      const panel = drawUiPanel(this, 880, 478, { lineY: -180 });
      const title = uiText(this, 0, -208, `몬스터 도감  ${found}/${BESTIARY.length}`, 28, { stroke: "#2a0f45", strokeThickness: 6 }).setOrigin(0.5);
      root.add([dim, panel, title]);
      const cols = 5;
      const cw = 160;
      const ch = 140;
      const gap = 10;
      const x0 = -(cw * cols + gap * (cols - 1)) / 2 + cw / 2;
      const y0 = -100;
      BESTIARY.forEach((b, i) => {
        const has = !!book[b.id];
        const cx = x0 + (i % cols) * (cw + gap);
        const cy = y0 + Math.floor(i / cols) * (ch + gap);
        const card = this.add.container(cx, cy);
        const g = this.add.graphics();
        g.fillStyle(0x000000, has ? 0.32 : 0.45);
        g.fillRoundedRect(-cw / 2, -ch / 2, cw, ch, 14);
        g.lineStyle(1, has ? 0xffe27a : 0xffffff, has ? 0.45 : 0.12);
        g.strokeRoundedRect(-cw / 2 + 0.5, -ch / 2 + 0.5, cw - 1, ch - 1, 14);
        card.add(g);
        if (this.textures.exists(b.tex)) {
          const im = this.add.image(0, -ch / 2 + 36, b.tex, b.frame);
          im.setScale(Math.min(64 / im.width, 54 / im.height) * (b.iconMul || 1));
          if (!has) im.setTintFill(0x1a1026).setAlpha(0.85);
          else if (b.tint) im.setTint(b.tint);
          card.add(im);
        }
        card.add(uiText(this, 0, -ch / 2 + 76, has ? b.name : "???", 15, { color: has ? "#ffffff" : "#8a7fa0" }).setOrigin(0.5));
        card.add(
          uiText(this, 0, -ch / 2 + 108, has ? b.desc : "아직 만나지 못했어요", 11, {
            light: true,
            color: has ? "#e4dcf5" : "#7a6f90",
            align: "center",
            lineSpacing: 3
          }).setOrigin(0.5)
        );
        if (has) card.add(uiText(this, cw / 2 - 10, -ch / 2 + 10, `${book[b.id]}마리`, 11, { color: "#ffe27a" }).setOrigin(1, 0));
        card.setAlpha(0).setScale(0.92);
        this.tweens.add({ targets: card, alpha: 1, scale: 1, delay: 80 + i * 50, duration: 240, ease: "Back.easeOut" });
        root.add(card);
      });
      root.add(
        uiText(this, 0, 146, `처음 잡을 때마다 +${BESTIARY_FIRST_GOLD} G · 보석 +${BESTIARY_FIRST_GEM}  ·  모두 모으면 +${BESTIARY_ALL_GOLD} G · 보석 +${BESTIARY_ALL_GEM}`, 13, {
          light: true,
          color: "#d9cdef"
        }).setOrigin(0.5)
      );
      const close = () => {
        if (!this.tutorialOverlayParts) return;
        this.tutorialOverlayParts = null;
        this.input.keyboard?.off("keydown-ESC", close);
        root.destroy();
        btn.destroy();
        this.tutorialBlocksPlay = false;
        if (this.physics?.world) this.physics.world.resume();
        [this.pauseKey, this.useItemKey].forEach((k) => k && Phaser.Input.Keyboard.JustDown(k));
      };
      const btn = makePillButton(this, GAME_W / 2, GAME_H / 2 + 194, 220, 50, "닫기", { size: 20, onClick: close })
        .setScrollFactor(0)
        .setDepth(depth + 5);
      this.input.keyboard?.once("keydown-ESC", close);
      root.setAlpha(0);
      this.tweens.add({ targets: root, alpha: 1, duration: 200 });
      this.tutorialOverlayParts = { root, btn };
    }

    /** 최고 랭크 시작 보너스: 새 판 시작 시 준비물 지급 */
    applyRankStartBonus() {
      if (this.isGameOver || !this.player) return;
      const best = getDayRankInfo(getBestDay());
      const list = RANK_START_BONUS[best.code] || [];
      if (!list.length) return;
      const got = [];
      list.forEach(([id, n]) => {
        if (id.startsWith("w:")) {
          const tpl = WEAPONS.find((w) => w.id === id.slice(2));
          if (!tpl) return;
          const si = this.inventory.findIndex((x) => !x);
          const bi = this.bag.findIndex((x) => !x);
          if (si >= 0) this.inventory[si] = createWeaponInstance(tpl);
          else if (bi >= 0) this.bag[bi] = createWeaponInstance(tpl);
          else return;
          got.push(displayName(tpl.id));
        } else {
          const tex = itemTextureKeyForId(id);
          addItemAcross(this.inventory, this.bag, id, tex, n);
          got.push(`${displayName(id)}${n > 1 ? ` ×${n}` : ""}`);
        }
      });
      this.reconcileEquippedSlotAfterChange();
      this.updateWeaponInHand();
      this.refreshSubHud?.();
      if (this.bagOpen) this.refreshBagHud();
      this.showZoneBanner(`「${best.title}」 시작 보너스`, got.join(" · "));
      playSfx(this, "sfxTitle", 0.55);
      this.saveRunToStorage();
    }

    isStunned() {
      return this.time.now < (this.stunUntil || 0);
    }

    /** 보스 강타: 0.75초 경고 후 범위 안이면 큰 피해 + 기절 */
    ensureMothAnims() {
      if (this.anims.exists("mothFly") || !this.textures.exists("boss_moth")) return;
      const mk = (key, frames, rate, repeat) => this.anims.create({ key, frames: this.anims.generateFrameNumbers("boss_moth", { frames }), frameRate: rate, repeat });
      mk("mothAppear", [0, 0, 1, 2, 3], 5, 0);
      mk("mothFly", [4, 5], 4, -1);
      mk("mothAttack", [6, 7, 6, 7], 6, 0);
    }

    /** 발광벌레: 움직이는 방향(8방향)에 맞는 그림 */
    updateDirFrame(m) {
      const F = DIR_FRAMES[m.getData("faceKey")];
      if (!F || !m.setFrame) return;
      const mm = m.getData("monster");
      if (this.time.now < (mm?.biteHoldUntil || 0) || this.time.now < (mm?.spitHoldUntil || 0)) return;
      const vx = m.body.velocity.x;
      const vy = m.body.velocity.y;
      if (vx * vx + vy * vy < 30) return;
      const sec = Math.round(Math.atan2(vy, vx) / (Math.PI / 4)); // 0 오른쪽, 2 아래, -2 위
      const k = { 0: "r", 1: "dr", 2: "d", 3: "dl", 4: "l", "-4": "l", "-3": "ul", "-2": "u", "-1": "ur" }[sec] || "d";
      const [f, flip] = F[k] || F.d;
      if (m.frame.name !== f) m.setFrame(f);
      m.flipX = !!flip;
    }

    /** 발광나방: 움직이는 방향에 따라 정면(날갯짓)·옆·뒤 그림 */
    updateMothFacing(m) {
      if (m.getData("mothBusy") || m.getData("slamming")) return;
      const vx = m.body.velocity.x;
      const vy = m.body.velocity.y;
      const moving = vx * vx + vy * vy > 30;
      let face = "front";
      if (moving && Math.abs(vy) > Math.abs(vx) * 1.3) face = vy < 0 ? "back" : "front";
      else if (moving) face = "side";
      if (face === "front") {
        m.flipX = false;
        if (m.anims.currentAnim?.key !== "mothFly" || !m.anims.isPlaying) m.play("mothFly");
      } else {
        m.anims.stop();
        m.setFrame(face === "side" ? 9 : 10);
        m.flipX = face === "side" && vx < 0;
      }
    }

    /** 몬스터가 플레이어를 발견한 순간: 머리 위 "!" + 깡총 */
    showAggroMark(m) {
      const ex = this.add.text(m.x, m.y - m.displayHeight * 0.62, "!", { fontFamily: UI_FONT, fontSize: "26px", color: "#ffe14a", fontStyle: "bold", stroke: "#24132f", strokeThickness: 6 }).setOrigin(0.5).setDepth(985).setScale(0.3);
      this.tweens.add({ targets: ex, scale: 1, duration: 140, ease: "Back.easeOut" });
      this.tweens.add({ targets: ex, alpha: 0, y: ex.y - 14, delay: 520, duration: 260, onComplete: () => ex.destroy() });
      const by = m.getData("baseSY") || m.scaleY;
      const bx = m.getData("baseSX") || m.scaleX;
      this.tweens.add({ targets: m, scaleY: by * 1.12, scaleX: bx * 0.92, duration: 90, yoyo: true });
    }

    /** 달라피쉬 물기: 뒤로 젖힘(예비 동작) → 앞으로 덥석 → 아직 가까우면 피해 */
    fishBite(m, meta, nightMul) {
      const fk = m.getData("faceKey");
      const atk = FISH_ATK_SHEETS[fk];
      const hasSheet = atk && this.textures.exists(atk[0]) && m.play;
      meta.biteHoldUntil = this.time.now + (hasSheet ? Math.round((atk[3].length / 14) * 1000) + 80 : 520);
      m.setVelocity(0, 0);
      const bx = m.getData("baseSX") || m.scaleX;
      const by = m.getData("baseSY") || m.scaleY;
      const a = Phaser.Math.Angle.Between(m.x, m.y, this.player.x, this.player.y);
      const ox = m.x;
      const oy = m.y;
      if (hasSheet) {
        // 공격 시트: 오른쪽을 보고 그려져 있음 → 플레이어가 왼쪽이면 뒤집기
        const key = `${fk}Bite`;
        if (!this.anims.exists(key)) this.anims.create({ key, frames: this.anims.generateFrameNumbers(atk[0], { frames: atk[3] }), frameRate: 14, repeat: 0 });
        m.flipX = this.player.x < m.x;
        m.play(key);
        m.once("animationcomplete", () => {
          if (!m.active) return;
          const ms = MOB_SHEETS[fk];
          if (ms && this.textures.exists(ms[0])) m.setTexture(ms[0], 0);
        });
        this.tweens.add({ targets: m, x: ox + Math.cos(a) * 14, y: oy + Math.sin(a) * 8, duration: 150, delay: atk[4] - 70, ease: "Quad.easeIn", yoyo: true, hold: 80 });
      } else {
        // 공격 시트가 없으면: 뒤로 젖혔다가 앞으로
        if (m.setFrame && DIR_FRAMES[fk]) {
          const F = DIR_FRAMES[fk];
          const [f, flip] = Math.abs(Math.cos(a)) > 0.5 ? (Math.cos(a) > 0 ? F.r : F.l) : Math.sin(a) > 0 ? F.d : F.u;
          m.setFrame(f);
          m.flipX = !!flip;
        }
        this.tweens.add({ targets: m, x: ox - Math.cos(a) * 10, y: oy - Math.sin(a) * 6, scaleX: bx * 0.9, scaleY: by * 1.1, duration: 170, ease: "Sine.easeOut" });
        this.time.delayedCall(190, () => {
          if (!m.active) return;
          this.tweens.add({ targets: m, x: ox + Math.cos(a) * 22, y: oy + Math.sin(a) * 12, scaleX: bx * 1.16, scaleY: by * 0.86, duration: 90, ease: "Quad.easeIn", yoyo: true, hold: 60, onComplete: () => m.active && m.setScale(bx, by) });
        });
      }
      // 공격 예고: 무는 순간까지 붉은 범위가 차오름 (공격 타이밍은 그대로)
      this.attackWarnZone(m.x, m.y, 84, hasSheet ? atk[4] : 190, 0xff4d6d);
      // 덥석! 하는 순간에 피해
      this.time.delayedCall(hasSheet ? atk[4] : 190, () => {
        if (!m.active || meta.dying || this.isGameOver) return;
        playSfx(this, "sfxChomp", 0.55);
        const cx = Phaser.Math.Linear(m.x, this.player.x, 0.6);
        const cy = Phaser.Math.Linear(m.y, this.player.y, 0.6) - 20;
        this.chompFx(cx, cy, !hasSheet);
        if (Phaser.Math.Distance.Between(m.x, m.y, this.player.x, this.player.y) > 84 || this.isShopOpen) return;
        const damage = meta.atk * nightMul;
        this.hp = Math.max(0, this.hp - damage);
        playPlayerHitSfx(this);
        this.playPlayerHitFx(m);
        this.damageText(this.player.x, this.player.y - 50, `-${Math.floor(damage)}`);
      });
    }

    /** 위아래 이빨이 딱 닫히는 효과 */
    chompFx(x, y, teeth = true) {
      const mk = (top) => {
        const g = this.add.graphics().setDepth(975);
        g.fillStyle(0xffffff, 1);
        g.lineStyle(2, 0x2a1030, 1);
        for (let i = 0; i < 4; i++) {
          const tx = -21 + i * 14;
          if (top) {
            g.fillTriangle(tx, 0, tx + 12, 0, tx + 6, 12);
            g.strokeTriangle(tx, 0, tx + 12, 0, tx + 6, 12);
          } else {
            g.fillTriangle(tx, 0, tx + 12, 0, tx + 6, -12);
            g.strokeTriangle(tx, 0, tx + 12, 0, tx + 6, -12);
          }
        }
        g.setPosition(x, top ? y - 22 : y + 22);
        this.tweens.add({ targets: g, y: top ? y - 6 : y + 6, duration: 90, ease: "Quad.easeIn", onComplete: () => this.tweens.add({ targets: g, alpha: 0, duration: 220, delay: 80, onComplete: () => g.destroy() }) });
      };
      if (teeth) {
        mk(true);
        mk(false);
      }
      const t = this.add.text(x, y - 34, "덥석!", { fontFamily: UI_FONT, fontSize: "15px", color: "#ffd08a", fontStyle: "bold", stroke: "#3a1600", strokeThickness: 4 }).setOrigin(0.5).setDepth(976);
      this.tweens.add({ targets: t, y: t.y - 14, alpha: 0, delay: 200, duration: 380, onComplete: () => t.destroy() });
    }

    /** 배타벌레의 독 진액 뱉기: 잠깐 멈춤 → "퉤-" → 포물선으로 날아가 맞으면 피해 + 짧은 중독 */
    bugSpit(m, meta, nightMul, big) {
      const fk = m.getData("faceKey");
      const atk = BUG_ATK_SHEETS[fk];
      const hasSheet = atk && this.textures.exists(atk[0]) && m.play;
      const animMs = hasSheet ? Math.round((atk[3].length / 14) * 1000) : 0;
      meta.spitHoldUntil = this.time.now + (hasSheet ? animMs + 80 : 420);
      m.setVelocity(0, 0);
      if (hasSheet) {
        const key = `${fk}Spit`;
        if (!this.anims.exists(key)) this.anims.create({ key, frames: this.anims.generateFrameNumbers(atk[0], { frames: atk[3] }), frameRate: 14, repeat: 0 });
        m.flipX = this.player.x < m.x;
        m.play(key);
        m.once("animationcomplete", () => {
          if (!m.active) return;
          const ms = MOB_SHEETS[fk];
          if (ms && this.textures.exists(ms[0])) m.setTexture(ms[0], 0);
        });
        this.attackWarnMark(m, atk[4], "#c8ff6a");
        this.time.delayedCall(atk[4], () => {
          if (!m.active || meta.dying || this.isGameOver) return;
          this.launchSpit(m, meta, nightMul, big, true);
        });
      } else {
        const bx = m.getData("baseSX") || m.scaleX;
        const by = m.getData("baseSY") || m.scaleY;
        this.tweens.add({ targets: m, scaleX: bx * 1.12, scaleY: by * 0.88, duration: 140, yoyo: true });
        this.launchSpit(m, meta, nightMul, big, false);
      }
    }

    launchSpit(m, meta, nightMul, big, fromMouth) {
      playSfx(this, "sfxSpit", 0.6);
      const say = this.add.text(m.x, m.y - m.displayHeight * 0.55, "퉤-", { fontFamily: UI_FONT, fontSize: "15px", color: "#c8ff6a", fontStyle: "bold", stroke: "#1b2a10", strokeThickness: 4 }).setOrigin(0.5).setDepth(965);
      this.tweens.add({ targets: say, y: say.y - 16, alpha: 0, delay: 250, duration: 400, onComplete: () => say.destroy() });
      const dir = m.flipX ? -1 : 1;
      const sx = fromMouth ? m.x + dir * m.displayWidth * 0.3 : m.x;
      const sy = fromMouth ? m.y - m.displayHeight * (big ? 0.22 : 0.08) : m.y - m.displayHeight * 0.2;
      const tx = this.player.x;
      const ty = this.player.y + 10;
      // 떨어질 자리 예고: 초록 원 안이 차오르면 떨어짐 (이 원 밖으로 피하면 안 맞음)
      const rr = big ? 40 : 34;
      const warn = this.add.circle(tx, ty, rr, 0x9cff3a, 0.12).setStrokeStyle(3, 0x9cff3a, 0.85).setDepth(6);
      const warnIn = this.add.circle(tx, ty, rr, 0x9cff3a, 0.35).setDepth(6).setScale(0.05);
      const blob = this.add.circle(sx, sy, big ? 9 : 7, 0x9cff3a, 1).setStrokeStyle(3, 0x1f3a10, 1).setDepth(970);
      const shine = this.add.circle(sx - 2, sy - 2, big ? 3 : 2.5, 0xeaffc8, 1).setDepth(971);
      const dur = 380 + Phaser.Math.Distance.Between(sx, sy, tx, ty) * 0.9;
      const arc = 40 + Phaser.Math.Distance.Between(sx, sy, tx, ty) * 0.18;
      // 날아가는 진액: 게임 시계 기준으로 직접 움직임 (updateSpits)
      (this.spits = this.spits || []).push({
        blob, shine, sx, sy, tx, ty, arc, t0: this.time.now, dur,
        warnIn,
        land: () => {
          blob.destroy();
          shine.destroy();
          warn.destroy();
          warnIn.destroy();
          // 떨어진 자리에 독 웅덩이 (잠깐)
          const pud = this.add.ellipse(tx, ty + 20, big ? 46 : 36, big ? 18 : 14, 0x7fe82a, 0.55).setDepth(4);
          this.tweens.add({ targets: pud, alpha: 0, scaleX: 1.3, duration: 1400, onComplete: () => pud.destroy() });
          if (this.isGameOver || this.escaped || !m.active) return;
          if (Phaser.Math.Distance.Between(this.player.x, this.player.y + 10, tx, ty) > (big ? 40 : 34)) return;
          const dmg = Math.max(1, Math.round(meta.atk * nightMul * 0.6));
          this.hp = Math.max(0, this.hp - dmg);
          playPlayerHitSfx(this);
          this.playPlayerHitFx({ x: sx, y: sy });
          this.damageText(this.player.x, this.player.y - 50, `-${dmg}`);
          // 독: 1초마다 조금씩 3번
          (this._poisonTimer || null)?.remove(false);
          let n = 0;
          this._poisonTimer = this.time.addEvent({
            delay: 1000,
            repeat: 2,
            callback: () => {
              if (this.isGameOver) return;
              n++;
              const pd = big ? 2 : 1;
              this.hp = Math.max(0, this.hp - pd);
              this.damageText(this.player.x + 14, this.player.y - 60, `독 -${pd}`, "poison");
              this.playerBody?.setTint(0x9cff3a);
              this.time.delayedCall(160, () => !this._dangerTinted && this.playerBody?.clearTint());
            }
          });
          if (!this._bugTipShown) {
            this._bugTipShown = true;
            this.flashInfo("TIP · 배타벌레에게 가까이 가지 말고 빠르게 도망가세요!");
          }
                }
      });
    }

    /** 공격 예고 범위: ms 동안 안쪽이 차오르고, 다 차는 순간이 공격 타이밍 */
    attackWarnZone(x, y, r, ms, color) {
      const ring = this.add.circle(x, y, r, color, 0.08).setStrokeStyle(3, color, 0.7).setDepth(6);
      const fill = this.add.circle(x, y, r, color, 0.28).setDepth(6).setScale(0.05);
      this.tweens.add({ targets: fill, scale: 1, duration: Math.max(60, ms), ease: "Linear" });
      this.time.delayedCall(Math.max(60, ms), () => {
        this.tweens.add({ targets: [ring, fill], alpha: 0, duration: 160, onComplete: () => (ring.destroy(), fill.destroy()) });
      });
    }

    /** 몬스터 머리 위 짧은 '!' 예고 (공격 준비 중) */
    attackWarnMark(m, ms, color) {
      const t = this.add.text(m.x, m.y - m.displayHeight * 0.62, "!", { fontFamily: UI_FONT, fontSize: "22px", color, fontStyle: "bold", stroke: "#1b0f22", strokeThickness: 5 }).setOrigin(0.5).setDepth(966);
      this.tweens.add({ targets: t, scale: { from: 0.6, to: 1.15 }, duration: Math.min(160, ms), ease: "Back.easeOut" });
      this.time.delayedCall(Math.max(80, ms), () => this.tweens.add({ targets: t, alpha: 0, duration: 140, onComplete: () => t.destroy() }));
    }

    updateSpits() {
      if (!this.spits || !this.spits.length) return;
      const now = this.time.now;
      this.spits = this.spits.filter((p) => {
        const t = Math.min(1, (now - p.t0) / p.dur);
        const x = Phaser.Math.Linear(p.sx, p.tx, t);
        const y = Phaser.Math.Linear(p.sy, p.ty, t) - Math.sin(t * Math.PI) * p.arc;
        p.blob.setPosition(x, y);
        p.shine.setPosition(x - 2, y - 2);
        p.warnIn?.setScale(Math.max(0.05, t));
        if (t < 1) return true;
        p.land();
        return false;
      });
    }

    bossSlam(m, meta, nightMul) {
      const R = 120;
      const cx = m.x;
      // 보스 발밑 기준
      const cy = m.y + m.displayHeight * (1 - (m.originY ?? 0.5)) - 10 - (m.getData("feetPad") || 0);
      m.setData("slamming", true);
      if (m.getData("faceKey") === "boss_moth") {
        m.setData("mothBusy", true);
        m.flipX = false;
        m.play("mothAttack");
        this.time.delayedCall(900, () => {
          if (!m.active) return;
          m.setData("mothBusy", false);
          m.play("mothFly");
        });
      }
      const ring = this.add.ellipse(cx, cy, R * 2, R * 0.9, 0xff2a48, 0.18).setStrokeStyle(4, 0xff4a62, 0.9).setDepth(5).setScale(0.2);
      this.tweens.add({ targets: ring, scale: 1, duration: 750, ease: "Quad.easeOut" });
      playSfx(this, "sfxSlamWarn", 0.55);
      // 몸을 웅크렸다가(예비 동작)
      const sx = m.getData("baseSX") || m.scaleX;
      const sy = m.getData("baseSY") || m.scaleY;
      this.tweens.add({ targets: m, scaleX: sx * 1.12, scaleY: sy * 0.86, duration: 650, yoyo: true, hold: 100, ease: "Sine.easeInOut" });
      this.time.delayedCall(750, () => {
        m.setData("slamming", false);
        ring.setFillStyle(0xff2a48, 0.45);
        this.tweens.add({ targets: ring, alpha: 0, duration: 260, onComplete: () => ring.destroy() });
        if (!m.active || meta.dying || this.isGameOver) return;
        this.cameras.main.shake(220, 0.008);
        playSfx(this, "sfxSlam", 0.75);
        for (let i = 0; i < 10; i++) {
          const a = (Math.PI * 2 * i) / 10;
          const p = this.add.circle(cx, cy, Phaser.Math.Between(4, 7), 0x6a5a7a, 0.9).setDepth(6);
          this.tweens.add({ targets: p, x: cx + Math.cos(a) * R * 0.9, y: cy + Math.sin(a) * R * 0.4, alpha: 0, duration: 380, onComplete: () => p.destroy() });
        }
        const dx = (this.player.x - cx) / R;
        const dy = (this.player.y + 50 - cy) / (R * 0.55);
        if (dx * dx + dy * dy > 1 || this.isShopOpen) return;
        const damage = Math.round(meta.atk * nightMul * 1.6);
        this.hp = Math.max(0, this.hp - damage);
        meta.canHitAt = this.time.now + 900;
        playPlayerHitSfx(this);
        this.damageText(this.player.x, this.player.y - 50, `-${damage}`);
        this.stunPlayer(1000);
      });
    }

    /** DAY 10·15·19 발광나방: 날갯짓하며 발광벌레 졸개 3마리 소환 */
    bossSummon(m) {
      if (!m.active) return;
      playSfx(this, "sfxSlamWarn", 0.5);
      this.cameras.main.shake(160, 0.004);
      const ring = this.add.circle(m.x, m.y, 30, 0x7fe8ff, 0.25).setStrokeStyle(3, 0x9ef0ff, 0.8).setDepth(5);
      this.tweens.add({ targets: ring, scale: 4, alpha: 0, duration: 600, onComplete: () => ring.destroy() });
      const t = this.add.text(m.x, m.y - m.displayHeight * 0.45, "얘들아, 나와라!", { fontSize: "16px", color: "#c8f6ff", fontStyle: "bold", stroke: "#1b1028", strokeThickness: 4 }).setOrigin(0.5).setDepth(965);
      this.tweens.add({ targets: t, y: t.y - 20, alpha: 0, delay: 600, duration: 500, onComplete: () => t.destroy() });
      const easy = this.maskLevel <= 1;
      for (let i = 0; i < 3; i++) {
        const a = (Math.PI * 2 * i) / 3 + Math.random() * 0.6;
        const x = Phaser.Math.Clamp(m.x + Math.cos(a) * 80, 60, WORLD_W - 60);
        const y = Phaser.Math.Clamp(m.y + Math.sin(a) * 50, 60, WORLD_H - 60);
        const day = m.getData("bossDay") || 10;
        const sp = this.spawnMonsterEntity({ ...glowBugStats(i === 2 && day >= 15 ? "glow2" : "glow1", day, easy), x, y, noAlert: true }, false);
        if (!sp) continue;
        sp.setData("wave", true);
        sp.setData("summoned", true);
        sp.setScale(sp.scaleX * 0.2, sp.scaleY * 0.2);
        this.tweens.add({ targets: sp, scaleX: sp.scaleX * 5, scaleY: sp.scaleY * 5, duration: 320, ease: "Back.easeOut" });
      }
    }

    /** 최종 보스: 발밑에 검은 물 웅덩이(6초) — 밟으면 느려짐 */
    bossPuddle(m) {
      if (!m.active) return;
      const x = m.x;
      const y = m.y + m.displayHeight * (1 - (m.originY ?? 0.5)) - 6;
      const rx = 92;
      const ry = 42;
      const g = this.add.ellipse(x, y, rx * 2, ry * 2, 0x14081c, 0.82).setStrokeStyle(3, 0x5a2a7a, 0.7).setDepth(3).setScale(0.1);
      this.tweens.add({ targets: g, scale: 1, duration: 420, ease: "Quad.easeOut" });
      playSfx(this, "sfxTar", 0.4);
      const pool = { x, y, rx, ry, temp: true };
      this.tarPools = this.tarPools || [];
      this.tarPools.push(pool);
      this.time.delayedCall(6000, () => {
        this.tarPools = (this.tarPools || []).filter((p) => p !== pool);
        this.tweens.add({ targets: g, alpha: 0, scale: 0.8, duration: 400, onComplete: () => g.destroy() });
      });
    }

    /** 기절: 움직이거나 공격할 수 없음. 현수는 기절 시트, 라라는 피격 동작 + 머리 위 별 */
    stunPlayer(ms) {
      if (this.isGameOver) return;
      this.stunUntil = this.time.now + ms;
      this._stunCount = (this._stunCount || 0) + 1;
      this.runStuns = (this.runStuns || 0) + 1;
      playSfx(this, "sfxStun", 0.6);
      this.player?.body?.setVelocity(0, 0);
      this.cameras.main.flash(120, 255, 240, 200);
      // 라라·현수 모두 어질어질 기절 시트(머리 위 별 포함)
      if (this.lalaAnimOn) this.playAnimOverride("faint", ms);
      else {
        this.playAnimOverride("hit", ms);
        const stars = [];
        for (let i = 0; i < 3; i++) stars.push(this.add.star(0, 0, 5, 3, 7, 0xffe25a, 1).setStrokeStyle(1.5, 0x5a3a10).setDepth(this.player.depth + 3));
        const t0 = this.time.now;
        const ev = this.time.addEvent({
          delay: 16,
          loop: true,
          callback: () => {
            const k = (this.time.now - t0) / 1000;
            stars.forEach((st, i) => {
              const a = k * 6 + (i * Math.PI * 2) / 3;
              st.setPosition(this.player.x + Math.cos(a) * 22, this.player.y - 62 + Math.sin(a) * 7).setAngle(k * 300);
            });
            if (this.time.now > this.stunUntil || this.isGameOver) {
              ev.remove();
              stars.forEach((st) => st.destroy());
            }
          }
        });
      }
      const t = this.add.text(this.player.x, this.player.y - 92, "기절!", { fontSize: "18px", color: "#ffe25a", fontStyle: "bold", stroke: "#3a1a10", strokeThickness: 4 }).setOrigin(0.5).setDepth(965);
      this.tweens.add({ targets: t, y: t.y - 18, alpha: 0, delay: 500, duration: 500, onComplete: () => t.destroy() });
    }

    playPlayerHitFx(src) {
      if (src && this.player) this.showHitDirection(src.x, src.y);
      this.playAnimOverride("hit", 330);
      const fxMul = 1;
      if (fxMul <= 0) return;
      if (this.playerBody) {
        // 실루엣을 지우지 않는 붉은 틴트 + 움찔하는 찌그러짐
        const pb = this.playerBody;
        pb.setTint(0xff5a78);
        this.time.delayedCall(140, () => {
          if (pb && pb.active) pb.clearTint();
        });
        if (pb.getData("bsx") == null) {
          pb.setData("bsx", pb.scaleX);
          pb.setData("bsy", pb.scaleY);
        }
        const bsx = pb.getData("bsx");
        const bsy = pb.getData("bsy");
        pb.setScale(bsx * 1.08, bsy * 0.92);
        this.tweens.add({ targets: pb, scaleX: bsx, scaleY: bsy, duration: 220, ease: "Back.easeOut" });
      }
      if (this.hitFlash) {
        this.hitFlash.setAlpha(0.22 * fxMul);
        this.tweens.add({
          targets: this.hitFlash,
          alpha: 0,
          duration: 180 + Math.round((1 - fxMul) * 40),
          ease: "Cubic.easeOut"
        });
      }
      if (this.cameras?.main) {
        this.cameras.main.shake(95, 0.0022 * fxMul, false);
      }
    }

    /** 맞은 방향 표시(스프린트 1): 공격이 온 쪽 화면 가장자리에 분홍 반달 0.25초 (밤 습격은 빨간 삼각 화살표라 구분됨) */
    showHitDirection(wx, wy) {
      const a = Phaser.Math.Angle.Between(this.player.x, this.player.y, wx, wy);
      // 맵 끝에서 카메라가 멈추면 플레이어가 화면 중앙이 아니므로, 실제 화면 위치에서 가장자리 쪽으로
      const cam = this.cameras.main;
      const wv = cam.worldView;
      const px = wv.width > 0 ? Phaser.Math.Clamp(((this.player.x - wv.x) / wv.width) * GAME_W, 60, GAME_W - 60) : GAME_W / 2;
      const py = wv.height > 0 ? Phaser.Math.Clamp(((this.player.y - wv.y) / wv.height) * GAME_H, 60, GAME_H - 60) : GAME_H / 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const tx = ca > 0 ? (GAME_W - 46 - px) / ca : ca < 0 ? (46 - px) / ca : Infinity;
      const ty = sa > 0 ? (GAME_H - 46 - py) / sa : sa < 0 ? (46 - py) / sa : Infinity;
      const t = Math.max(0, Math.min(tx, ty));
      const ex = px + ca * t;
      const ey = py + sa * t;
      const g = this.add.graphics().setScrollFactor(0).setDepth(1645).setPosition(ex, ey);
      g.lineStyle(9, 0xff8fc8, 0.95);
      g.beginPath();
      g.arc(-Math.cos(a) * 34, -Math.sin(a) * 34, 46, a - 0.75, a + 0.75, false);
      g.strokePath();
      g.lineStyle(3, 0xffffff, 0.7);
      g.beginPath();
      g.arc(-Math.cos(a) * 34, -Math.sin(a) * 34, 46, a - 0.5, a + 0.5, false);
      g.strokePath();
      this.tweens.add({ targets: g, alpha: 0, delay: 120, duration: 130, onComplete: () => g.destroy() });
    }

    /** 위험 상태(HP 30% 이하 · 배고픔/목마름 20 이하): 화면 가장자리가 붉게 흐려지고 캐릭터가 붉게 깜빡임 */
    updateLowHpWarning(dt) {
      if (!this.lowHpWarnText) return;
      const hpPct = (this.hp / (this.maxHp || 100)) * 100;
      const parts = [];
      if (hpPct <= 30) parts.push("체력");
      if (this.thirst <= 20) parts.push("목마름");
      if (this.hunger <= 20) parts.push("배고픔");
      const low = parts.length > 0 && !this.isGameOver && !this.escaped;
      // 위험 정도 0~1 (가장 나쁜 수치 기준)
      const sev = low ? Math.min(1, Math.max(hpPct <= 30 ? (30 - hpPct) / 30 : 0, this.thirst <= 20 ? (20 - this.thirst) / 20 : 0, this.hunger <= 20 ? (20 - this.hunger) / 20 : 0) * 0.7 + 0.3) : 0;
      this.ensureDangerFx();
      this.lowHpWarnText.setVisible(low);
      if (!low) {
        this.lowHpWarnElapsed = 0;
        this.lowHpWarnActive = false;
        this.lowHpWarnText.setAlpha(1);
        if (this.dangerVig) this.dangerVig.setAlpha(Math.max(0, this.dangerVig.alpha - dt * 0.003));
        if (this.dangerBlur) {
          this.dangerBlur.strength = Math.max(0, this.dangerBlur.strength - dt * 0.004);
          if (this.dangerBlur.strength <= 0.01) {
            try {
              this.cameras.main.postFX.remove(this.dangerBlur);
            } catch {
              /* ignore */
            }
            this.dangerBlur = null;
          }
        }
        if (this._dangerTinted) {
          this._dangerTinted = false;
          this.playerBody?.clearTint();
        }
        return;
      }
      const t = this.time.now;
      const beat = Math.abs(Math.sin(t * 0.0055)); // 심장 박동처럼 두근두근
      this.lowHpWarnText.setText(`위험! ${parts.join(" · ")}이 낮아요`);
      this.lowHpWarnText.setAlpha(0.55 + 0.45 * beat);
      // 화면 가장자리 붉은 안개 + (PC) 시야 흐림
      if (this.dangerVig) this.dangerVig.setAlpha(Phaser.Math.Linear(this.dangerVig.alpha, (0.45 + 0.5 * beat) * (0.6 + 0.4 * sev), 0.25));
      if (!this.dangerBlur && this._blurOk) {
        try {
          this.dangerBlur = this.cameras.main.postFX.addBlur(0, 1, 1, 0);
        } catch {
          this._blurOk = false;
        }
      }
      if (this.dangerBlur) this.dangerBlur.strength = (0.45 + 0.55 * beat) * sev * 2.2;
      // 캐릭터 붉게 깜빡임
      if (this.playerBody && !this.isStunned?.()) {
        const on = Math.floor(t / 260) % 2 === 0;
        if (on) this.playerBody.setTint(0xff4a5a);
        else this.playerBody.clearTint();
        this._dangerTinted = true;
      }
      this.lowHpWarnElapsed += dt;
      if (!this.lowHpWarnActive || this.lowHpWarnElapsed >= 5000) {
        this.lowHpWarnActive = true;
        this.lowHpWarnElapsed = 0;
        const tip = [hpPct <= 30 ? "버섯·회복약으로 체력" : "", this.thirst <= 20 ? "물로 목마름" : "", this.hunger <= 20 ? "음식으로 배고픔" : ""].filter(Boolean).join(", ");
        this.flashInfo(`위험! ${tip}을 채우세요!`);
      }
    }

    ensureDangerFx() {
      if (this._dangerFxReady) return;
      this._dangerFxReady = true;
      // 가장자리만 붉고 가운데는 투명한 비네트
      const key = "dangerVignette";
      if (!this.textures.exists(key)) {
        const ct = this.textures.createCanvas(key, 512, 288);
        const c = ct.getContext();
        const g = c.createRadialGradient(256, 144, 60, 256, 144, 290);
        g.addColorStop(0, "rgba(150,0,24,0)");
        g.addColorStop(0.45, "rgba(170,0,30,0.3)");
        g.addColorStop(0.8, "rgba(130,0,20,0.75)");
        g.addColorStop(1, "rgba(80,0,12,1)");
        c.fillStyle = g;
        c.fillRect(0, 0, 512, 288);
        ct.refresh();
      }
      this.dangerVig = this.add.image(GAME_W / 2, GAME_H / 2, key).setDisplaySize(GAME_W + 4, GAME_H + 4).setScrollFactor(0).setDepth(990).setAlpha(0);
      this.assignCameraLayers?.();
      // 시야 흐림: PC(WebGL)에서만. 모바일은 성능·표시 문제로 붉은 안개만
      // 시야 흐림 효과는 위험할 때만 붙였다가(setDangerBlur) 끝나면 떼어 냄: 평소엔 부담 0
      this._blurOk = !this.isMobile && !LOW_GFX && this.game.renderer?.type === Phaser.WEBGL && !!this.cameras.main.postFX?.addBlur;
    }

    getCycleInfo() {
      // 주야 판정: 낮 DAY_PHASE_SECONDS(60초) → 밤 NIGHT_PHASE_SECONDS(50초), 하루 110초
      const cycleSec = ((this.elapsed % CYCLE_TOTAL_SECONDS) + CYCLE_TOTAL_SECONDS) % CYCLE_TOTAL_SECONDS;
      const r = cycleSec / CYCLE_TOTAL_SECONDS;
      return { isNight: cycleSec >= DAY_PHASE_SECONDS, ratio: r, cycleSec };
    }

    /** 낮 색보정(월드 카메라만): 밝게 + 보라 채도를 덜어서 '낮'처럼. k=1 한낮, 0 밤 */
    applyDayGrade(k) {
      const cam = this.cameras.main;
      if (!cam.postFX) return;
      const q = Math.round(k * 20) / 20;
      if (q === this._dayGradeK) return;
      this._dayGradeK = q;
      try {
        if (!this._dayGrade) this._dayGrade = cam.postFX.addColorMatrix();
        const cm = this._dayGrade;
        cm.reset();
        if (q <= 0) return;
        cm.brightness(1 + 0.14 * q, true);
        cm.saturate(-0.22 * q, true);
      } catch {
        /* 캔버스 렌더러 등 */
      }
    }

    /** 어둠 정도: 낮 0 → 해질녘(밤 5초 전부터) 서서히 → 밤 1 → 새벽(밤 끝 4초)에 다시 밝아짐 */
    getDarkness(cycle) {
      const c = cycle || this.getCycleInfo();
      const t = c.cycleSec;
      const DUSK = 5;
      const DAWN = 4;
      const ss = (x) => {
        const k = Phaser.Math.Clamp(x, 0, 1);
        return k * k * (3 - 2 * k);
      };
      if (t < DAY_PHASE_SECONDS - DUSK) return 0;
      if (t < DAY_PHASE_SECONDS) return ss((t - (DAY_PHASE_SECONDS - DUSK)) / DUSK) * 0.85;
      if (t > CYCLE_TOTAL_SECONDS - DAWN) return 1 - ss((t - (CYCLE_TOTAL_SECONDS - DAWN)) / DAWN);
      return Math.min(1, 0.85 + (t - DAY_PHASE_SECONDS) * 0.15);
    }

    getClockText() {
      const day = Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1;
      const s = Math.floor(this.elapsed % CYCLE_TOTAL_SECONDS);
      const hh = String(Math.floor(s / 3600)).padStart(2, "0");
      const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
      const ss = String(s % 60).padStart(2, "0");
      return `DAY ${day}  ${hh}:${mm}:${ss}`;
    }

    /** 상황별 배경음: 보스전 > 유령 묘지 안 > 기본(낮·밤 같은 곡) */
    updateBgmByState() {
      if (this.isGameOver || this.escaped || this.runaway) return;
      if (this.time.now < (this._bgmCheckAt || 0)) return;
      this._bgmCheckAt = this.time.now + 400;
      let want = "bgmPlay";
      const bossAlive = this.monsters?.getChildren().some((m) => m.active && m.getData("bossKind") && !m.getData("monster")?.dying);
      // 밤(나이트 습격 포함)에도 낮 배경음을 그대로 유지. 보스가 나오면 보스전 곡
      if (bossAlive) want = "bgmBoss";
      else if (this.graveUnlocked && this.player && inGraveyard(this.player.y)) want = "bgmGrave";
      if (want !== this._bgmWant) {
        this._bgmWant = want;
        crossfadeBgm(this, want, this._bgmWant0 ? 1200 : 0);
        this._bgmWant0 = true;
      }
    }

    update(_, dt) {
      if (this.pauseKey && Phaser.Input.Keyboard.JustDown(this.pauseKey) && !this.isGameOver && !this.tutorialBlocksPlay) {
        if (this.isNoteOpen) this.closeNote();
        else if (this.isShopOpen) this.closeShop();
        else this.togglePause();
      }
      // 일부 환경에서 pointerup 이벤트가 누락될 수 있어 수동 드래그 해제 보정
      if (this.manualDragIcon && this.input?.activePointer && !this.input.activePointer.isDown) {
        const icon = this.manualDragIcon;
        this.manualDragIcon = null;
        this._handleSlotDragRelease?.(this.input.activePointer, icon);
      }
      if (!this.isGameOver && !this.tutorialBlocksPlay) {
        this.slotKeys.forEach((key, i) => {
          if (key && Phaser.Input.Keyboard.JustDown(key) && !this.cardPickOpen && !this.peddlerOpen) this.selectSlot(i);
        });

        if (this.discardKey && Phaser.Input.Keyboard.JustDown(this.discardKey) && !this.isPaused) {
          this.discardSlot(this.equippedSlot);
        }
        if (this.useItemKey && Phaser.Input.Keyboard.JustDown(this.useItemKey)) this.handleUseAction();
        if (!this.isPaused && this.player) {
          const ap = this.input.activePointer;
          if (ap && ap.justDown && !this.isShopOpen) {
            if (!this.isPointerOnHud((ap.x / UI_ZOOM), (ap.y / UI_ZOOM))) {
              const blockJoy = this.isJoyZone(ap) || this.isActionBtnZone(ap);
              if (!blockJoy) this.tryPickMushroomAtPointer(ap);
            }
          }
        }
      }
      this.updateMask();

      if (this.tutorialBlocksPlay) {
        if (this.touchMove) this.touchMove.x = this.touchMove.y = 0;
        return;
      }

      this.refreshCraftMenuHud();

      if (this.isGameOver) return;
      if (!this.isPaused && !this.isGameOver) this.updateRunCardsTick(dt);
      if (this.isPaused) return;
      if (this.isDiscardConfirmOpen) return;
      if (this.isEscapeOpen) {
        this.player.body.setVelocity(0, 0);
        return;
      }
      if (this.isNoteOpen) {
        this.player.body.setVelocity(0, 0);
        return;
      }
      this.updateShop();
      this.updateGraveyard(dt);
      this.updateNotes();
      this.updateTargetHighlight();
      this.updateViewZoom(dt);
      if (this.isShopOpen) {
        this.player.body.setVelocity(0, 0);
        this.updateWalkAnim(dt, false);
        return;
      }

      this.autosaveMs += dt;
      if (this.autosaveMs >= 15000) {
        this.autosaveMs = 0;
        this.saveRunToStorage();
      }

      // 튜토리얼 중엔 시간을 잠시 멈추되, 90초가 지나면 그냥 흐르게(튜토리얼에 막혀 DAY가 안 넘어가지 않게)
      if (this.tutorialActive) this._tutFrozenMs = (this._tutFrozenMs || 0) + dt;
      if (!this.tutorialActive || this._tutFrozenMs > 90000) this.elapsed += dt / 1000;
      this.syncDailyQuestToNewDay();
      this.updateSurvivalHints(dt);

      const cycle = this.getCycleInfo();
      {
        // 낮/밤 밝기: 0(한낮) ~ 1(한밤), 해질녘·새벽은 부드럽게 전환
        const d = Math.min(1.25, this.getDarkness(cycle) * (this.perk === "nightVision" ? 0.4 : 1) * (1 - 0.18 * (this.runBuffs?.lamp || 0)) * (this.nightEvent === "fog" ? 1.3 : 1) * (this.weatherNow === "moon" ? 0.12 : 1));
        if (this.nightFx) this.nightFx.setAlpha(0.9 * d);
        if (this.nightShade) this.nightShade.setAlpha(0.72 * d);
        if (this.nightVignette) this.nightVignette.setAlpha(0.85 * d);
        if (this.nightBlue) this.nightBlue.setAlpha(0.34 * d);
        // 낮은 확실히 밝게(따뜻한 햇빛 + 가장자리 어둠 줄임) → 밤과 대비가 커져요
        if (this.daySun) this.daySun.setAlpha(0.24 * (1 - d));
        if (this.moodVignette) this.moodVignette.setAlpha(0.1 + 0.9 * d);
        this.applyDayGrade(Math.max(0, 1 - d));
      }

      this.updateDayDial();
      recordBestDay(Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) + 1);

      let vx = 0;
      let vy = 0;
      if (this.cursors?.left?.isDown || this.wasd?.A?.isDown) vx -= 1;
      if (this.cursors?.right?.isDown || this.wasd?.D?.isDown) vx += 1;
      if (this.cursors?.up?.isDown || this.wasd?.W?.isDown) vy -= 1;
      if (this.cursors?.down?.isDown || this.wasd?.S?.isDown) vy += 1;
      if (this.isMobile) {
        vx += this.touchMove.x;
        vy += this.touchMove.y;
      }
      if (this.isStunned()) {
        vx = 0;
        vy = 0;
      }
      const v = new Phaser.Math.Vector2(vx, vy);
      if (v.lengthSq() < 1e-6) {
        this.player.body.setVelocity(0, 0);
      } else {
        // 검은 물: 끈적하게 느려짐(나온 뒤에도 잠깐 달라붙음)
        v.normalize().scale(230 * (1 + 0.08 * (this.runBuffs?.spd || 0)) * (this.weatherNow === "rain" ? 0.92 : this.weatherNow === "snow" ? 0.88 : 1) * (1 - 0.58 * (this.tarStick || 0)));
        this.player.body.setVelocity(v.x, v.y);
        if (PERF_ON) perfMark("input");
      }
      this.updateTar(dt, v.lengthSq() >= 1e-6);
      this.updateTutorial();
      this.player.setDepth(100 + (this.player.y + 54) * 0.1);
      this.updateOccluders(dt);
      if (this.isMobile) this.updateMobileActions();
      this.autoPickupDrops();
      if (vx !== 0) {
        const left = vx < 0;
        if (left !== this.playerFacingLeft) {
          this.playerFacingLeft = left;
          this.playerBody.flipX = left;
          this.applyWeaponHold();
        }
      }
      if (this.lalaAnimOn && v.lengthSq() >= 1e-6) this.lalaDir = this.lalaDirOf(vx, vy);
      if (this._wDir !== this.lalaDir) {
        this._wDir = this.lalaDir;
        this.applyWeaponHold();
      }
      this.updateWalkAnim(dt, v.lengthSq() >= 1e-6);
      this.updateLalaAnim(v.lengthSq() >= 1e-6);

      // 날씨: 눈 오는 날은 배가 1.4배 빨리 고프고, 비 오는 날은 목마름이 줄지 않음
      this.hunger = Math.max(0, this.hunger - 0.005 * EASE_DRAIN * (this.stats?.hungerMul || 1) * (this.weatherNow === "snow" ? 1.4 : 1) * (dt / 16.67));
      this.thirst = Math.max(0, this.thirst - 0.006 * EASE_DRAIN * (this.stats?.thirstMul || 1) * (this.weatherNow === "rain" ? 0 : 1) * (dt / 16.67));
      if (this.hunger <= 0 || this.thirst <= 0) this.hp = Math.max(0, this.hp - 0.02 * (dt / 16.67));

      this.updateGauges();
      this.updateLowHpWarning(dt);

      // 화면(시야) 범위: 여기 보이는 몬스터는 거리와 상관없이 무조건 쫓아와 공격
      const vw = this.cameras.main.worldView;
      const inSight = (m) => m.x > vw.x - 20 && m.x < vw.right + 20 && m.y > vw.y - 20 && m.y < vw.bottom + 20;
      this.monsters.getChildren().forEach((m) => {
        const meta = m.getData("monster");
        const hpBar = m.getData("hpBar");
        if (!meta) return;
        m.setDepth(100 + (m.y + m.displayHeight * 0.5) * 0.1);
        const d = dist(this.player, m);
        const nightMul = cycle.isNight ? 1.4 : 1.0;
        if (meta.stunUntil && this.time.now < meta.stunUntil) {
          // 넉백 중: 쫓아오지 않고 미끄러지듯 감속
          m.body.velocity.scale(0.86);
        } else {
          const isLake = m.getData("lake");
          // 상점 창을 연 동안만 몬스터가 멈춤 (상점 근처라고 멈추지 않음)
          const playerSafe = !!this.isShopOpen;
          if (playerSafe) {
            m.setVelocity(0, 0);
          } else if (isLake) {
            // 호수 몬스터: 물 근처에 들어온 플레이어만 쫓고, 멀어지면 물로 돌아감
            const home = m.getData("home") || TAR_LAKE;
            if (this.time.now < (m.getData("emergeUntil") || 0)) m.setVelocity(0, 0);
            else if (d < 460 && inTarLake(this.player.x, this.player.y, 230)) this.physics.moveToObject(m, this.player, meta.baseSpeed * nightMul);
            else if (Phaser.Math.Distance.Between(m.x, m.y, home.x, home.y) > 20) this.physics.moveTo(m, home.x, home.y, meta.baseSpeed * 0.7);
            else m.setVelocity(0, 0);
            // DAY 1: 호수 보스는 검은 물 밖으로 나오지 않음 (DAY 2부터 자유롭게)
            if (Math.floor(this.elapsed / CYCLE_TOTAL_SECONDS) === 0) {
              const rx = TAR_LAKE.w * 0.4 - 30;
              const ry = TAR_LAKE.h * 0.37 - 30;
              const ex = (m.x - TAR_LAKE.x) / rx;
              const ey = (m.y - TAR_LAKE.y) / ry;
              const r = Math.sqrt(ex * ex + ey * ey);
              if (r > 1) {
                m.x = TAR_LAKE.x + (ex / r) * rx;
                m.y = TAR_LAKE.y + (ey / r) * ry;
                // 바깥쪽으로 향하는 속도는 지움(가장자리에서 멈춰 노려봄)
                const vx = m.body.velocity.x;
                const vy = m.body.velocity.y;
                if (vx * ex / rx + vy * ey / ry > 0) m.setVelocity(0, 0);
              }
            }
          } else if (m.getData("wave") && !playerSafe) {
            // 습격 무리는 거리와 상관없이 플레이어를 향해 몰려옴
            this.physics.moveToObject(m, this.player, meta.baseSpeed * nightMul * 1.1);
          } else if (m.getData("grave") && !inGraveyard(this.player.y)) {
            m.setVelocity(0, 0);
          } else if ((d < (meta.aggro ? 480 : 400) || inSight(m)) && !playerSafe) {
            // 처음 발견: "!" 표시 + 깡총 + 잠깐 빠르게 돌진
            if (!meta.aggro) {
              meta.aggro = true;
              meta.rushUntil = this.time.now + 1400;
              this.showAggroMark(m);
            }
            // 다른 몬스터는 검은 물 안에서 느려짐
            const slow = !m.getData("ghost") && this.isInTar(m.x, m.y + m.displayHeight * 0.4) ? 0.5 : 1;
            const rush = this.time.now < (meta.rushUntil || 0) ? 1.6 : 1.25;
            this.physics.moveToObject(m, this.player, meta.baseSpeed * nightMul * slow * rush);
          } else {
            m.setVelocity(0, 0);
            if (meta.aggro && d > 560 && !inSight(m)) meta.aggro = false;
          }
          // 등불 빛 안에서는 느려짐 (호수 몬스터 제외)
          if (!isLake && this.lanterns?.length && this.inLanternLight(m)) m.body.velocity.scale(0.55);
          m.flipX = m.body.velocity.x < 0;
        }
        if (m.getData("faceKey") === "boss_moth" && !meta.dying) this.updateMothFacing(m);
        else if (DIR_FRAMES[m.getData("faceKey")] && !meta.dying) this.updateDirFrame(m);
        // 다리 달린 몬스터는 움직일 때 뒤뚱뒤뚱
        if (!meta.dying && m.getData("faceKey") !== "fish1") {
          let seed = m.getData("walkSeed");
          if (seed == null) {
            seed = Math.random() * 10;
            m.setData("walkSeed", seed);
          }
          const moving = m.body.velocity.lengthSq() > 30;
          const target = moving ? Math.sin(this.time.now * 0.013 + seed) * (meta.isBoss ? 4 : 7) : 0;
          m.angle = Phaser.Math.Linear(m.angle, target, 0.35);
        }
        if (hpBar && hpBar.active) {
          hpBar.setPosition(m.x, m.y - (m.getData("barY") || (meta.isBoss ? 78 : 42)));
          const fill = hpBar.getData("fill");
          if (fill) fill.width = 38 * Phaser.Math.Clamp(meta.hp / meta.maxHp, 0, 1);
        }
        const bossTag = m.getData("bossTag");
        if (bossTag && bossTag.active) bossTag.setPosition(m.x, m.y - (m.getData("tagY") || 105));
        // 배타벌레: 일정 거리에서 멈춰 "퉤-" 독 진액을 뱉음
        const fk = m.getData("faceKey");
        if ((fk === "bug1" || fk === "bug2") && !meta.dying) {
          const far = fk === "bug2" ? 240 : 180;
          if (this.time.now < (meta.spitHoldUntil || 0)) m.setVelocity(0, 0);
          else if (d > 70 && d < far && this.time.now > (meta.spitAt || 0) && !this.isShopOpen && !this.isEscapeOpen) {
            meta.spitAt = this.time.now + (fk === "bug2" ? 2600 : 3200) + Math.random() * 900;
            this.bugSpit(m, meta, nightMul, fk === "bug2");
          }
        }
        // 습격 보스: 가끔 땅을 내리찍는 강타(빨간 원 경고 → 맞으면 큰 피해 + 1초 기절)
        if (m.getData("raid") && !meta.dying && d < 170 && this.time.now > (meta.slamAt || 0) && !this.isShopOpen) {
          meta.slamAt = this.time.now + (m.getData("final") ? 4200 : 5600);
          this.bossSlam(m, meta, nightMul);
        }
        if ((m.getData("bossKind") === "summon" || m.getData("bossKind") === "final") && !meta.dying && d < 520 && this.time.now > (meta.summonAt || this.time.now + 1)) {
          meta.summonAt = this.time.now + 11000;
          this.bossSummon(m);
        }
        if ((m.getData("bossKind") === "summon" || m.getData("bossKind") === "final") && !meta.summonAt) meta.summonAt = this.time.now + 4000;
        if (m.getData("bossKind") === "final" && !meta.dying && d < 600 && this.time.now > (meta.puddleAt || 0)) {
          meta.puddleAt = this.time.now + 6500;
          this.bossPuddle(m);
        }
        // 달라피쉬: 몸을 젖혔다가 덥석 무는 공격 동작
        const isFish = (fk || "").startsWith("fish");
        if (isFish && this.time.now < (meta.biteHoldUntil || 0)) m.setVelocity(0, 0);
        if (isFish && d < 82 && this.time.now > meta.canHitAt && !meta.dying && !this.isShopOpen) {
          meta.canHitAt = this.time.now + 1150;
          this.fishBite(m, meta, nightMul);
        } else if (!isFish && d < 62 && this.time.now > meta.canHitAt && !meta.dying && !this.isShopOpen) {
          meta.canHitAt = this.time.now + 850;
          const damage = meta.atk * nightMul;
          this.hp = Math.max(0, this.hp - damage);
          playPlayerHitSfx(this);
          this.playPlayerHitFx(m);
          this.damageText(this.player.x, this.player.y - 50, `-${Math.floor(damage)}`);
        }
      });

      this.tryRespawnMonster(dt);
      this.checkMainQuest();
      this.updateGuideArrow();
      this.updateMinimap();
      this.updateAutoLaser();
      this.updateSpits();
      this.updateBgmByState();
      this.updateFencePreview();
      this.tryRespawnBreakableObjects(dt);
      this.tryRespawnMushrooms(dt);

      // 모닥불 근처 회복: 3초마다 HP +2
      this.fireHealElapsed += dt;
      if (this.fireHealElapsed >= 3000) {
        this.fireHealElapsed = 0;
        const nearFire = (this.fireSources || []).some((f) => Phaser.Math.Distance.Between(this.player.x, this.player.y, f.x, f.y) <= 120);
        if (nearFire && this.hp < this.maxHp) {
          this.hp = Math.min(this.maxHp, this.hp + 2);
          this.damageText(this.player.x, this.player.y - 62, "+2");
        }
      }

      if (this.fireEffects && this.fireEffects.length > 0) {
        const t = this.elapsed * 6.2;
        this.fireEffects.forEach((g) => {
          if (!g.active) return;
          const seed = g.getData("seed") || 0;
          const baseX = g.getData("baseScaleX") || g.scaleX;
          const baseY = g.getData("baseScaleY") || g.scaleY;
          const wave = Math.sin(t + seed);
          g.setScale(baseX * (1 + wave * 0.05), baseY * (1 - wave * 0.03));
        });
      }

      // 튜토리얼 중에는 무적 (배우는 동안 쓰러지지 않게)
      if (this.tutorialActive && this.maxHp) this.hp = Math.max(this.hp, this.maxHp);
      // 부활 직후 잠깐 무적
      if (this.time.now < (this.reviveShieldUntil || 0)) this.hp = Math.max(this.hp, this._shieldHp || 1);
      if (this.hp <= 0) {
        this.hp = 0;
        this.updateGauges();
        if ((this.revivesUsed || 0) < REVIVE_MAX_PER_RUN && !this.escaped) this.openRevive();
        else this.triggerGameOver();
      }
    }

    openRevive() {
      if (this.reviveOpen || this.isGameOver) return;
      this.reviveOpen = true;
      if (this.peddlerOpen) this.closePeddler?.();
      if (this.isShopOpen) this.closeShop?.();
      if (this.bagOpen) this.toggleBag?.(false);
      this.isPaused = true;
      this.physics.world.isPaused = true;
      this.player?.body?.setVelocity(0, 0);
      this.playerBody?.setTint(0x8a8296);
      playSfx(this, "sfxDeny", 0.5);
      const D = 2300;
      const parts = [];
      const zones = [];
      let busy = false;
      let left = 10;
      parts.push(this.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x12030a, 0.78).setScrollFactor(0).setDepth(D).setInteractive());
      parts.push(drawUiPanel(this, 560, 420).setPosition(GAME_W / 2, GAME_H / 2).setScrollFactor(0).setDepth(D + 1));
      parts.push(uiText(this, GAME_W / 2, GAME_H / 2 - 176, "쓰러졌어요…", 30, { color: "#ffb3c2", stroke: "#2a0d1a", strokeThickness: 6 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 2));
      parts.push(uiText(this, GAME_W / 2, GAME_H / 2 - 140, "부활권을 쓰면 지금 이 자리에서 다시 일어나요", 14, { light: true, color: "#e9dcff" }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 2));
      const timerT = uiText(this, GAME_W / 2 + 236, GAME_H / 2 - 176, "10", 22, { color: "#ffd86a", stroke: "#2a0d1a", strokeThickness: 5 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 2);
      parts.push(timerT);
      const tickets = getReviveTickets();
      const leftRuns = REVIVE_MAX_PER_RUN - (this.revivesUsed || 0);
      parts.push(uiText(this, GAME_W / 2, GAME_H / 2 - 108, `보유 부활권 ${tickets}장 · 이번 판 남은 부활 ${leftRuns}번`, 14, { color: "#ffd86a" }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 2));
      const btn = (x, y, w, h, label, color, enabled, onClick, sub) => {
        const g = this.add.graphics().setScrollFactor(0).setDepth(D + 2);
        g.fillStyle(0x12081f, 0.6);
        g.fillRoundedRect(x - w / 2, y - h / 2 + 3, w, h, h / 2);
        g.fillStyle(enabled ? color : 0x3a2c55, 1);
        g.fillRoundedRect(x - w / 2, y - h / 2, w, h, h / 2);
        g.fillStyle(0xffffff, enabled ? 0.16 : 0.05);
        g.fillRoundedRect(x - w / 2 + 8, y - h / 2 + 4, w - 16, h * 0.3, h * 0.15);
        parts.push(g);
        parts.push(uiText(this, x, sub ? y - 8 : y, label, 17, { color: enabled ? "#ffffff" : "#8c7fa8", stroke: "#1a0c2a", strokeThickness: enabled ? 4 : 0 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 3));
        if (sub) parts.push(uiText(this, x, y + 12, sub, 11, { light: true, color: enabled ? "#fff3c4" : "#8c7fa8" }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 3));
        if (!enabled) return;
        const z = this.add.zone(x, y, w, h).setScrollFactor(0).setDepth(D + 4).setInteractive({ useHandCursor: true });
        z.on("pointerup", () => {
          if (busy) return;
          onClick();
        });
        zones.push(z);
      };
      const cx = GAME_W / 2;
      const cy = GAME_H / 2;
      const close = () => {
        timer?.remove();
        this.tweens.killTweensOf(parts);
        parts.forEach((o) => o.destroy());
        zones.forEach((o) => o.destroy());
        this.reviveOpen = false;
      };
      const giveUp = () => {
        close();
        this.triggerGameOver();
      };
      const doRevive = () => {
        close();
        this.revivePlayer();
      };
      if (freeReviveAvailable()) {
        // 처음 쓰러졌을 때 한 번은 무료 (계정당 1회)
        btn(cx, cy - 62, 360, 48, "🎁 첫 부활은 무료예요!", 0x2fae6a, true, () => {
          useFreeRevive();
          doRevive();
        }, "처음 한 번만 · 부활권이 줄지 않아요");
        const glow = parts[parts.length - (2 + 1)];
        if (glow) this.tweens.add({ targets: glow, alpha: 0.75, duration: 600, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      } else {
        btn(cx, cy - 62, 360, 48, tickets > 0 ? "부활권 사용하기" : "부활권이 없어요", 0x9b3df5, tickets > 0, () => {
          setReviveTickets(getReviveTickets() - 1);
          doRevive();
        });
      }
      let rowY = cy - 4;
      if (rewardedAdAvailable() && !this.adReviveUsed) {
        btn(cx, rowY, 360, 46, "▶ 광고 보고 부활 (1회)", 0x2f9e5a, true, () => {
          busy = true;
          showRewardedAd(this, "revive", () => {
            this.adReviveUsed = true;
            busy = false;
            doRevive();
          });
          // 광고를 끝까지 안 보면 다시 누를 수 있게
          setTimeout(() => (busy = false), 4500);
        });
        rowY += 58;
      }
      if (purchaseAvailable()) {
        const num = (v) => parseInt(String(v).replace(/[^0-9]/g, ""), 10) || 0;
        const won = (n) => `${n.toLocaleString("ko-KR")}원`;
        let anyDeal = false;
        REVIVE_PRODUCTS.forEach((pr, i) => {
          const x = cx + (i === 0 ? -92 : 92);
          // 정가(취소선) → 할인가 · 할인율. 1장은 토스 첫 구매 할인이 있을 때만, 3장은 묶음 할인
          const disc = reviveDiscountPrice(pr);
          const list = disc ? pr.price : pr.listPrice || null;
          const sale = disc || (pr.listPrice ? reviveLivePrice(pr) || pr.price : null);
          if (list && sale && num(sale) < num(list)) {
            anyDeal = true;
            const rate = Math.round((1 - num(sale) / num(list)) * 100);
            const old = uiText(this, x, rowY + 42, won(num(list)), 12, { light: true, color: "#b9a9d6" }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 3);
            const ln = this.add.graphics().setScrollFactor(0).setDepth(D + 4);
            ln.lineStyle(1.5, 0xff8fb0, 0.9);
            ln.lineBetween(x - old.width / 2 - 3, rowY + 43, x + old.width / 2 + 3, rowY + 43);
            const dealText = disc ? `첫 구매 한정 ${won(num(sale))} · ${rate}%` : `${won(num(sale))} · ${rate}% 할인`;
            const deal = uiText(this, x, rowY + 60, dealText, 14, { color: "#ffe27a", stroke: "#2a0d1a", strokeThickness: 4 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 3);
            if (disc) this.tweens.add({ targets: deal, scale: 1.07, duration: 520, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
            parts.push(old, ln, deal);
            pr._deal = true;
          } else {
            // 할인 없을 때도 가격은 같은 자리(버튼 아래)에 보여줘서 두 버튼 줄을 맞춰요
            anyDeal = true;
            parts.push(uiText(this, x, rowY + 51, reviveProductLabel(pr), 14, { color: "#ffe27a", stroke: "#2a0d1a", strokeThickness: 4 }).setOrigin(0.5).setScrollFactor(0).setDepth(D + 3));
            pr._deal = true;
          }
          btn(x, rowY + 4, 172, 52, `부활권 ${pr.count}장`, i === 0 ? 0x7b4fd0 : 0xd8487a, true, () => {
            busy = true;
            buyProduct(this, pr, (ok) => {
              busy = false;
              if (!ok) return this.flashInfo("결제가 취소됐어요.");
              // 지급은 grantProduct가 이미 함 → 1장 바로 사용
              setReviveTickets(getReviveTickets() - 1);
              this.flashInfo(`부활권 ${pr.count}장 구매! 1장을 바로 사용했어요.`);
              doRevive();
            });
          }, pr._deal ? null : reviveProductLabel(pr));
        });
        rowY += anyDeal ? 96 : 66;
      }
      btn(cx, cy + 162, 200, 40, "포기하기", 0x4a3a5e, true, giveUp);
      this.assignCameraLayers?.();
      // 10초 안에 고르지 않으면 게임 오버 (결제·광고 중엔 멈춤)
      const timer = this.time.addEvent({
        delay: 1000,
        loop: true,
        callback: () => {
          if (busy) return;
          left--;
          timerT.setText(String(left));
          if (left <= 3) timerT.setColor("#ff6b81");
          if (left <= 0) giveUp();
        }
      });
    }

    /** 토스 게임센터 리더보드에 이번 판 도달 DAY 제출 (토스에서만) */
    submitLeaderboard(dayOverride) {
      try {
        const day = dayOverride || Math.floor((this.elapsed || 0) / CYCLE_TOTAL_SECONDS) + 1;
        window.LCToss?.submitScore?.(day);
      } catch {
        /* ignore */
      }
    }

    revivePlayer() {
      this.revivesUsed = (this.revivesUsed || 0) + 1;
      this.hp = Math.round(this.maxHp * 0.6);
      this.hunger = Math.max(this.hunger, 50);
      this.thirst = Math.max(this.thirst, 50);
      this._shieldHp = this.hp;
      this.reviveShieldUntil = this.time.now + 3000;
      this.isPaused = false;
      this.physics.world.isPaused = false;
      this.playerBody?.clearTint();
      this.updateGauges();
      const px = this.player.x;
      const py = this.player.y;
      // 주변 몬스터를 밀어내고 잠시 공격 못 하게
      this.monsters?.getChildren().forEach((m) => {
        if (!m.active) return;
        const d = Phaser.Math.Distance.Between(px, py, m.x, m.y);
        const meta = m.getData("meta");
        if (meta) meta.canHitAt = Math.max(meta.canHitAt || 0, this.time.now + 2500);
        if (d < 280 && !m.getData("raid")) {
          const a = Math.atan2(m.y - py, m.x - px);
          this.tweens.add({ targets: m, x: m.x + Math.cos(a) * (300 - d), y: m.y + Math.sin(a) * (300 - d) * 0.7, duration: 380, ease: "Quad.easeOut" });
        }
      });
      // 빛 기둥 + 고리
      const glow = this.add.image(px, py - 30, "fxWarmGlow").setBlendMode(Phaser.BlendModes.ADD).setDisplaySize(260, 260).setDepth(940);
      this.tweens.add({ targets: glow, alpha: 0, scale: glow.scale * 1.6, duration: 900, onComplete: () => glow.destroy() });
      const ring = this.add.circle(px, py, 30).setStrokeStyle(6, 0xffe27a, 1).setDepth(941);
      this.tweens.add({ targets: ring, radius: 260, alpha: 0, duration: 700, ease: "Quad.easeOut", onComplete: () => ring.destroy() });
      this.cameras.main.flash(260, 255, 240, 200);
      playSfx(this, "sfxCoin", 0.6);
      // 무적 동안 깜빡임
      if (this.playerBody) this.tweens.add({ targets: this.playerBody, alpha: { from: 0.45, to: 1 }, duration: 150, yoyo: true, repeat: 9, onComplete: () => this.playerBody?.setAlpha(1) });
      this.flashInfo(`다시 일어났어요! 3초간 무적 · 이번 판 남은 부활 ${REVIVE_MAX_PER_RUN - this.revivesUsed}번`);
      this.saveRunToStorage();
    }
  }

  const h = location.hostname || "";
  const forceCanvas =
    /\.itch\.io$/i.test(h) || /\.itch\.zone$/i.test(h) || /(^|\.)hwcdn\.net$/i.test(h) || /\.ssl\.hwcdn\.net$/i.test(h);
  // 모든 텍스트: 메이플스토리 서체 + 고해상도 렌더링(확대해도 흐려지지 않게)
  const origText = Phaser.GameObjects.GameObjectFactory.prototype.text;
  Phaser.GameObjects.GameObjectFactory.prototype.text = function (x, y, text, style) {
    const st = Object.assign({}, style || {});
    if (!st.fontFamily || !/Maplestory/.test(st.fontFamily)) st.fontFamily = UI_FONT;
    if (!st.resolution) st.resolution = TEXT_RESOLUTION;
    if (st.padding == null) st.padding = { x: 1, y: 3 };
    return origText.call(this, x, y, text, st);
  };

  const lcGame = new Phaser.Game({
    // itch·CDN 임베드에서 WebGL/경로 이슈 완화
    type: forceCanvas ? Phaser.CANVAS : Phaser.AUTO,
    width: RENDER_W,
    height: RENDER_H,
    parent: "game",
    render: { antialias: true, mipmapFilter: "LINEAR_MIPMAP_LINEAR", roundPixels: false },
    // itch HTML CDN에서 XHR 이미지 로드가 403으로 막히는 사례 → <img> 로딩 사용
    loader: { imageLoadType: "HTMLImageElement" },
    physics: { default: "arcade", arcade: { debug: false } },
    input: { activePointers: 4 },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [BootScene, StartScene, CharacterSelectScene, MaskSelectScene, PlayScene]
  });

  window.LCBack = () => {
    const scenes = lcGame.scene.getScenes(true);
    const top = scenes[scenes.length - 1];
    if (!top) return;
    const kb = top.input?.keyboard;
    if (top.scene.key === "Play" && (top.reviveOpen || top.cardPickOpen)) return;
    if (kb && kb.listenerCount("keydown-ESC") > 0) {
      kb.emit("keydown-ESC", { key: "Escape" });
      return;
    }
    if (top.scene.key === "Play") {
      if (top.isGameOver || top.tutorialBlocksPlay) return;
      if (top.isNoteOpen) top.closeNote();
      else if (top.isShopOpen) top.closeShop();
      else if (top.bagOpen) top.toggleBag(false);
      else top.togglePause();
      return;
    }
    if (false) {
      kb.emit("keydown-ESC", { key: "Escape" });
      return;
    }
    if (top.scene.key === "Start") showExitConfirm(top);
  };
  function showExitConfirm(scene) {
    if (scene._exitOpen) return;
    scene._exitOpen = true;
    const D = 900;
    const parts = [];
    const close = () => {
      parts.forEach((o) => o.destroy());
      scene._exitOpen = false;
    };
    parts.push(scene.add.rectangle(GAME_W / 2, GAME_H / 2, GAME_W + 40, GAME_H + 40, 0x07040d, 0.7).setDepth(D).setInteractive());
    parts.push(drawUiPanel(scene, 400, 200).setPosition(GAME_W / 2, GAME_H / 2).setDepth(D + 1));
    parts.push(uiText(scene, GAME_W / 2, GAME_H / 2 - 44, "게임을 종료할까요?", 22, { color: "#ffe9a8" }).setOrigin(0.5).setDepth(D + 2));
    parts.push(
      makePillButton(scene, GAME_W / 2 - 86, GAME_H / 2 + 40, 150, 44, "종료", {
        size: 17,
        onClick: () => {
          close();
          if (window.LCToss && window.LCToss.close) window.LCToss.close();
        }
      }).setDepth(D + 2)
    );
    parts.push(makePillButton(scene, GAME_W / 2 + 86, GAME_H / 2 + 40, 150, 44, "취소", { size: 17, variant: "secondary", onClick: close }).setDepth(D + 2));
  }

  // 아이폰 등: 화면 회전·주소창 변화·액자(iframe) 크기 변화 때 게임 영역을 실제 보이는 크기로 다시 맞춤
  // (100vh가 회전 전 크기로 남아 게임이 작게 보이던 문제)
  (function keepGameFilled() {
    const el = document.getElementById("game");
    if (!el) return;
    let lastW = 0;
    let lastH = 0;
    const fit = (force) => {
      const vv = window.visualViewport;
      const sa = window.LCSafeArea || { top: 0, left: 0, right: 0, bottom: 0 };
      const w = Math.round((vv ? vv.width : window.innerWidth) - sa.left - sa.right);
      const h = Math.round((vv ? vv.height : window.innerHeight) - sa.top - sa.bottom);
      if (!w || !h || (!force && w === lastW && h === lastH)) return;
      lastW = w;
      lastH = h;
      el.style.width = w + "px";
      el.style.height = h + "px";
      el.style.marginLeft = sa.left + "px";
      el.style.marginTop = sa.top + "px";
      try {
        lcGame.scale.refresh();
      } catch (e) {
        /* ignore */
      }
    };
    const soon = () => {
      fit(true);
      setTimeout(() => fit(true), 150);
      setTimeout(() => fit(true), 500);
      setTimeout(() => fit(true), 1200);
    };
    window.addEventListener("resize", soon);
    window.addEventListener("lc-safearea", soon);
    window.addEventListener("orientationchange", soon);
    window.visualViewport?.addEventListener("resize", soon);
    document.addEventListener("visibilitychange", () => !document.hidden && soon());
    setInterval(() => fit(false), 1000); // 이벤트가 안 오는 브라우저 대비
    soon();
  })();
})();


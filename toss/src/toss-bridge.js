/**
 * Last Children × 앱인토스 연결 파일
 * - 토스 저장소(Storage)와 브라우저 localStorage를 맞춰서, 앱을 지웠다 깔아도 기록이 남게 함
 * - 보상형 광고(Ads) → window.LCAds, 인앱 결제(IAP) → window.LCPay 로 게임에 연결
 * - Safe Area, 가로 화면, 뒤로가기, 리더보드, 사용자 식별키
 * 토스 앱 밖(일반 브라우저)에서는 아무것도 안 하고 게임만 띄움.
 */
import { Ads, IAP, Storage, SafeArea, Screen, Game, User, Share, contactsViral, graniteEvent, closeView, getOperationalEnvironment } from "@apps-in-toss/web-framework";
import { TOSS_CONFIG } from "./toss-config.js";

const IN_TOSS = typeof window !== "undefined" && !!window.__appsInTossConstants && !!window.ReactNativeWebView;
const STORE_KEY = "lc_store_v1"; // 토스 저장소에 게임 기록 전체를 JSON 하나로 보관
const LEDGER_KEY = "lc_iap_granted_v1"; // 지급을 마친 주문 번호 목록
const PREFIX = "lastChildren_";

function log(...a) {
  try {
    console.log("[toss]", ...a);
  } catch {
    /* ignore */
  }
}
function safe(fn, fallback) {
  try {
    return fn();
  } catch (e) {
    log("error", e && e.message);
    return fallback;
  }
}
function supported(fn) {
  return !!fn && (typeof fn.isSupported !== "function" || safe(() => fn.isSupported(), false));
}

// ───────── 저장소 동기화 ─────────
let syncTimer = null;
function collectGameKeys() {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith(PREFIX) || k === LEDGER_KEY || k === "lc_user_hash")) o[k] = localStorage.getItem(k);
  }
  return o;
}
const LOCAL_AT_KEY = "lc_store_at"; // 이 기기에서 마지막으로 게임 기록을 바꾼 시각
let gameStarted = false;
let origSet = null;
let origRemove = null;
async function flushStore() {
  syncTimer = null;
  try {
    const o = collectGameKeys();
    o.__at = Number(localStorage.getItem(LOCAL_AT_KEY)) || Date.now();
    await Storage.setItem(STORE_KEY, JSON.stringify(o));
  } catch (e) {
    log("store save failed", e && e.message);
  }
}
function scheduleFlush() {
  if (syncTimer) return;
  syncTimer = setTimeout(flushStore, 800); // 짧은 시간 과도한 호출 방지
}
/** 게임이 쓰는 값은 자동으로 토스 저장소에도 보관 (복원보다 먼저 설치해서 놓치는 쓰기가 없게) */
function installStorePatch() {
  const proto = window.Storage.prototype;
  origSet = proto.setItem;
  origRemove = proto.removeItem;
  const isGameKey = (st, k) => st === window.localStorage && typeof k === "string" && (k.startsWith(PREFIX) || k === LEDGER_KEY);
  proto.setItem = function (k, v) {
    origSet.call(this, k, v);
    if (isGameKey(this, k)) {
      origSet.call(window.localStorage, LOCAL_AT_KEY, String(Date.now()));
      scheduleFlush();
    }
  };
  proto.removeItem = function (k) {
    origRemove.call(this, k);
    if (isGameKey(this, k)) {
      origSet.call(window.localStorage, LOCAL_AT_KEY, String(Date.now()));
      scheduleFlush();
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushStore();
  });
}
/**
 * 토스 저장소 → 기기 복원. 기기 쪽이 더 최신이거나 게임이 이미 시작됐으면 덮어쓰지 않아요.
 * (예전엔 복원이 늦게 도착하면 방금 얻은 경험치·저장이 옛 값으로 되돌아가는 문제가 있었어요)
 */
async function hydrateStore() {
  try {
    const raw = await Storage.getItem(STORE_KEY);
    if (!raw) return;
    const o = JSON.parse(raw);
    const cloudAt = Number(o.__at) || 0;
    const localAt = Number(localStorage.getItem(LOCAL_AT_KEY)) || 0;
    if (gameStarted) {
      log("store restore skipped (game already running)");
      scheduleFlush();
      return;
    }
    if (localAt && cloudAt <= localAt) {
      log("store restore skipped (device is newer)");
      if (cloudAt < localAt) scheduleFlush();
      return;
    }
    Object.keys(o).forEach((k) => {
      if (k === "__at") return;
      if (o[k] == null) origRemove.call(localStorage, k);
      else origSet.call(localStorage, k, o[k]);
    });
    if (cloudAt) origSet.call(localStorage, LOCAL_AT_KEY, String(cloudAt));
    log("store restored", Object.keys(o).length);
  } catch (e) {
    log("store load failed", e && e.message);
  }
}

// ───────── 화면: Safe Area · 가로 고정 ─────────
function setupScreen() {
  const apply = (sa) => {
    if (!sa) return;
    window.LCSafeArea = { top: sa.top || 0, left: sa.left || 0, right: sa.right || 0, bottom: sa.bottom || 0 };
    window.dispatchEvent(new Event("lc-safearea"));
  };
  safe(() => apply(SafeArea.get()));
  safe(() => SafeArea.subscribe({ onEvent: apply }));
  if (supported(Screen.setOrientation)) Screen.setOrientation({ type: "landscape" }).catch(() => {});
}

// ───────── 사용자 식별키 ─────────
async function setupUser() {
  try {
    if (!supported(User.getAnonymousKey)) return;
    const r = await User.getAnonymousKey();
    if (r && r.hash) localStorage.setItem("lc_user_hash", r.hash);
  } catch (e) {
    log("user key failed", e && e.message);
  }
}

// ───────── 보상형 광고 ─────────
function setupAds() {
  const sandbox = safe(() => getOperationalEnvironment() === "sandbox", false);
  const adGroupId = sandbox ? "ait-ad-test-rewarded-id" : TOSS_CONFIG.rewardedAdGroupId;
  if (!adGroupId || !supported(Ads.loadFullScreenAd) || !supported(Ads.showFullScreenAd)) return;
  let ready = false;
  let loading = false;
  let hidden = false; // 1005: 광고 제한 지면이면 버튼 숨김
  let retryAt = 0;
  const load = () => {
    if (ready || loading || hidden || Date.now() < retryAt) return;
    loading = true;
    safe(() =>
      Ads.loadFullScreenAd({
        options: { adGroupId },
        onEvent: (e) => {
          if (e.type === "loaded") {
            ready = true;
            loading = false;
          }
        },
        onError: (err) => {
          loading = false;
          const code = String((err && (err.code || err.message)) || "");
          if (code.includes("1005")) hidden = true;
          retryAt = Date.now() + 60000; // 실패하면 1분 뒤에 다시 (짧은 반복 금지)
          log("ad load failed", code);
        }
      })
    );
  };
  window.LCAds = {
    available: () => {
      load();
      return ready && !hidden;
    },
    show: () =>
      new Promise((resolve) => {
        if (!ready) {
          load();
          resolve(false);
          return;
        }
        ready = false;
        let earned = false;
        let finished = false;
        const end = (ok) => {
          if (finished) return;
          finished = true;
          resolve(ok);
          setTimeout(load, 1500); // 다음 광고 미리 불러오기
        };
        safe(() =>
          Ads.showFullScreenAd({
            options: { adGroupId },
            onEvent: (e) => {
              if (e.type === "userEarnedReward") earned = true;
              else if (e.type === "dismissed") end(earned);
              else if (e.type === "failedToShow") end(false);
            },
            onError: () => end(false)
          })
        );
      })
  };
  load();
}

// ───────── 인앱 결제 ─────────
function ledger() {
  try {
    return JSON.parse(localStorage.getItem(LEDGER_KEY) || "[]");
  } catch {
    return [];
  }
}
function addLedger(orderId) {
  const l = ledger();
  if (!l.includes(orderId)) {
    l.push(orderId);
    localStorage.setItem(LEDGER_KEY, JSON.stringify(l.slice(-500)));
  }
}
function skuToProduct(sku) {
  const m = TOSS_CONFIG.skus;
  return Object.keys(m).find((pid) => m[pid] === sku) || null;
}
function loadIapPrices() {
  // 콘솔에 등록한 실제 판매가(할인 포함)를 게임 버튼에 보여주려고 읽어와요
  if (!supported(IAP.getProductItemList)) return;
  safe(async () => {
    try {
      const r = await IAP.getProductItemList();
      const prices = {};
      for (const it of (r && r.products) || []) {
        const pid = skuToProduct(it.sku);
        if (pid && it.displayAmount) prices[pid] = it.displayAmount;
      }
      if (window.LCPay) window.LCPay.prices = prices;
    } catch (e) {
      log("iap price list error", e && (e.code || e.message));
    }
  });
}
function setupIap() {
  if (!supported(IAP.createOneTimePurchaseOrder)) return;
  window.LCPay = {
    prices: {},
    buy: (productId, grant) =>
      new Promise((resolve) => {
        const sku = TOSS_CONFIG.skus[productId];
        if (!sku) return resolve(false);
        let cleanup = null;
        let finished = false;
        const end = (ok) => {
          if (finished) return;
          finished = true;
          safe(() => cleanup && cleanup());
          resolve(ok);
        };
        cleanup = safe(() =>
          IAP.createOneTimePurchaseOrder({
            options: {
              sku,
              // 결제 완료 직후 바로 지급 (30초 안에 true를 돌려줘야 함)
              processProductGrant: ({ orderId }) => {
                if (ledger().includes(orderId)) return true;
                const ok = !!grant();
                if (ok) {
                  addLedger(orderId);
                  flushStore();
                }
                return ok;
              }
            },
            onEvent: (e) => {
              if (e.type === "success") end(true);
            },
            onError: (err) => {
              log("iap error", err && (err.code || err.message));
              end(false);
            }
          })
        );
        if (!cleanup) end(false);
      })
  };
}
/** 결제는 됐는데 지급이 안 된 주문, 기기를 바꿔서 이 기기에 지급 기록이 없는 주문을 복구 */
async function recoverOrders() {
  const grant = (sku, orderId) => {
    if (ledger().includes(orderId)) return true;
    const pid = skuToProduct(sku);
    if (!pid || !window.LCGrantProduct) return false;
    const ok = !!window.LCGrantProduct(pid);
    if (ok) addLedger(orderId);
    return ok;
  };
  try {
    if (supported(IAP.getPendingOrders)) {
      const r = await IAP.getPendingOrders();
      for (const o of (r && r.orders) || []) {
        if (grant(o.sku, o.orderId) && supported(IAP.completeProductGrant)) await IAP.completeProductGrant({ params: { orderId: o.orderId } });
      }
    }
    if (supported(IAP.getCompletedOrRefundedOrders) && !localStorage.getItem("lc_iap_restored_v1")) {
      let key = null;
      for (let page = 0; page < 20; page++) {
        const r = await IAP.getCompletedOrRefundedOrders(key ? { key } : undefined);
        for (const o of (r && r.orders) || []) if (o.status === "COMPLETED") grant(o.sku, o.orderId);
        if (!r || !r.hasNext) break;
        key = r.nextKey;
      }
      localStorage.setItem("lc_iap_restored_v1", "1");
    }
    flushStore();
  } catch (e) {
    log("order recovery failed", e && e.message);
  }
}

// ───────── 리더보드 · 뒤로가기 · 종료 ─────────
function setupMisc() {
  let lastScoreAt = 0;
  window.LCToss = {
    submitScore: (day) => {
      if (!supported(Game.setLeaderboardScore) || Date.now() - lastScoreAt < 3000) return;
      lastScoreAt = Date.now();
      Game.setLeaderboardScore({ score: String(day) }).catch(() => {});
    },
    openLeaderboard: () => supported(Game.openLeaderboard) && Game.openLeaderboard().catch(() => {}),
    close: () => {
      flushStore().finally(() => closeView().catch(() => {}));
    },
    /** 친구 초대(공유 리워드): 콘솔 '공유 리워드'의 moduleId가 있을 때만 켜져요 */
    inviteAvailable: () => IN_TOSS && !!TOSS_CONFIG.inviteModuleId && typeof contactsViral === "function",
    /** onReward(수량, 단위)는 친구에게 보낼 때마다 불려요. onDone(보낸 친구 수)는 창이 닫힐 때 */
    invite: (onReward, onDone) => {
      if (!window.LCToss.inviteAvailable()) return false;
      let cleanup = null;
      const end = (n) => {
        safe(() => cleanup && cleanup());
        cleanup = null;
        safe(() => onDone && onDone(n || 0));
        flushStore();
      };
      cleanup = safe(() =>
        contactsViral({
          options: { moduleId: TOSS_CONFIG.inviteModuleId.trim() },
          onEvent: (e) => {
            if (e.type === "sendViral") safe(() => onReward && onReward(Number(e.data?.rewardAmount) || 0, e.data?.rewardUnit || ""));
            else if (e.type === "close") end(e.data?.sentRewardsCount);
          },
          onError: (err) => {
            log("invite error", err && (err.code || err.message));
            end(0);
          }
        })
      );
      return !!cleanup;
    },
    /** 결과 공유: 토스 공유 시트 + 이 게임으로 바로 들어오는 토스 링크 */
    share: async (text) => {
      if (!Share || !supported(Share.sendMessage)) return false;
      let link = "";
      try {
        if (supported(Share.createLink)) link = await Share.createLink({ path: "intoss://last-children" });
      } catch (e) {
        log("share link error", e && e.message);
      }
      try {
        await Share.sendMessage({ message: link ? `${text}\n${link}` : text });
        return true;
      } catch (e) {
        log("share error", e && e.message);
        return false;
      }
    }
  };
  safe(() => graniteEvent.addEventListener("backEvent", { onEvent: () => window.LCBack && window.LCBack() }));
}

// ───────── 시작 ─────────
function startGame() {
  gameStarted = true;
  const s = document.createElement("script");
  s.src = "./main.js?v=" + TOSS_CONFIG.version;
  document.body.appendChild(s);
  // 게임 코드가 올라오면 미지급 주문 복구
  const wait = setInterval(() => {
    if (window.LCGrantProduct) {
      clearInterval(wait);
      if (IN_TOSS) recoverOrders();
    }
  }, 300);
}

(async function boot() {
  if (!IN_TOSS) {
    startGame();
    return;
  }
  setupScreen();
  // 기록 복원은 최대 2초까지만 기다림 (첫 화면 10초 기준)
  installStorePatch();
  await Promise.race([hydrateStore(), new Promise((r) => setTimeout(r, 2000))]);
  setupAds();
  setupIap();
  loadIapPrices();
  setupMisc();
  setupUser();
  startGame();
})();

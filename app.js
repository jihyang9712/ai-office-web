(function () {
  const CFG = window.AI_OFFICE_CONFIG || {};
  const BASE_URL = (CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  const CLIENT_ID = CFG.GOOGLE_CLIENT_ID || "";

  const SESSION_KEY = "ai_office_session_token";
  const USER_KEY = "ai_office_user_email";
  const MODE_KEY = "ai_office_room_mode";
  const TURNS_KEY = "ai_office_room_turns";
  const PARTS_KEY = "ai_office_room_participants";

  let directiveTarget = "agent-room";
  let roomMode = localStorage.getItem(MODE_KEY) || "meeting"; // "single" | "meeting"
  let meetingTurns = Number(localStorage.getItem(TURNS_KEY) || "4");
  if (![4, 6, 8].includes(meetingTurns)) meetingTurns = 4;

  let hiddenFeedIds = new Set();
  let directiveTimer = null;
  let roomTimer = null;

  const loginGate = document.getElementById("loginGate");
  const appShell = document.getElementById("appShell");
  const loginStatus = document.getElementById("loginStatus");
  const userEmailEl = document.getElementById("userEmail");
  const logoutBtn = document.getElementById("logoutBtn");

  const tabDirective = document.getElementById("tabDirective");
  const tabRoom = document.getElementById("tabRoom");
  const panelDirective = document.getElementById("panelDirective");
  const panelRoom = document.getElementById("panelRoom");

  const directiveForm = document.getElementById("directiveForm");
  const directiveInput = document.getElementById("directiveInput");
  const directiveFileInput = document.getElementById("directiveFileInput");
  const directiveAttachBtn = document.getElementById("directiveAttachBtn");
  const directiveImgPreview = document.getElementById("directiveImgPreview");
  const directiveStatus = document.getElementById("directiveStatus");
  const directiveReplies = document.getElementById("directiveReplies");
  const directiveRefreshBtn = document.getElementById("directiveRefreshBtn");

  const roomStatusLine = document.getElementById("roomStatusLine");
  const chatFeed = document.getElementById("chatFeed");
  const roomRefreshBtn = document.getElementById("roomRefreshBtn");
  const roomClearViewBtn = document.getElementById("roomClearViewBtn");
  const roomRestoreViewBtn = document.getElementById("roomRestoreViewBtn");
  const modeSingleBtn = document.getElementById("modeSingleBtn");
  const modeMeetingBtn = document.getElementById("modeMeetingBtn");
  const turnPills = document.getElementById("turnPills");
  const modeHint = document.getElementById("modeHint");
  const roomForm = document.getElementById("roomForm");
  const roomInput = document.getElementById("roomInput");
  const roomFileInput = document.getElementById("roomFileInput");
  const roomAttachBtn = document.getElementById("roomAttachBtn");
  const roomImgPreview = document.getElementById("roomImgPreview");
  const imgLightbox = document.getElementById("imgLightbox");
  const imgLightboxTarget = document.getElementById("imgLightboxTarget");

  let directiveImages = [];
  let roomImages = [];
  const VALID_AGENTS = ["pickle", "hark", "agent-room", "gemini", "chatgpt"];
  let participants = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PARTS_KEY) || "null");
      if (Array.isArray(saved)) {
        const clean = saved.filter((p) => VALID_AGENTS.includes(p));
        if (clean.length >= 2) return clean;
      }
    } catch (_) {}
    return ["pickle", "hark", "agent-room", "gemini", "chatgpt"];
  })();
  const AGENT_LABEL = {
    "agent-room": "메타 뮤즈",
    pickle: "피클 AI",
    hark: "하크",
    gemini: "제미나이",
    chatgpt: "지피티",
  };

  function getToken() {
    return localStorage.getItem(SESSION_KEY) || "";
  }

  function clearSessionAndShowLogin(note) {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(USER_KEY);
    stopPolling();
    appShell.classList.add("hidden");
    loginGate.classList.remove("hidden");
    if (note) loginStatus.textContent = note;
  }

  async function apiFetch(path, options = {}) {
    const token = getToken();
    const headers = Object.assign({}, options.headers || {}, {
      "Content-Type": "application/json",
    });
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(`${BASE_URL}${path}`, Object.assign({}, options, { headers }));
    if (res.status === 401) {
      clearSessionAndShowLogin("세션이 만료되었어요. 다시 로그인해 주세요.");
      throw new Error("UNAUTHORIZED");
    }
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText || `HTTP ${res.status}`);
    }
    return res.json();
  }

  function enterApp(email) {
    userEmailEl.textContent = email || "";
    loginGate.classList.add("hidden");
    appShell.classList.remove("hidden");
    syncComposerUI();
    startPolling();
    fetchDirectiveReplies();
    fetchRoomFeed();
  }

  async function handleGoogleCredential(response) {
    try {
      loginStatus.textContent = "로그인 확인 중...";
      const res = await fetch(`${BASE_URL}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: response.credential }),
      });
      if (!res.ok) {
        let msg = res.status === 403 ? "허용되지 않은 계정이에요." : "로그인에 실패했어요.";
        try {
          const errJson = await res.json();
          if (errJson && errJson.detail) msg += ` (${errJson.detail})`;
        } catch (_) {}
        loginStatus.textContent = msg;
        return;
      }
      const data = await res.json();
      localStorage.setItem(SESSION_KEY, data.token);
      localStorage.setItem(USER_KEY, data.user?.email || "");
      loginStatus.textContent = "";
      enterApp(data.user?.email || "");
    } catch (e) {
      loginStatus.textContent = "릴레이 서버에 연결하지 못했어요.";
    }
  }

  function initGoogleSignIn() {
    if (window.google && window.google.accounts && CLIENT_ID && !CLIENT_ID.startsWith("YOUR_")) {
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: handleGoogleCredential,
        auto_select: true,
      });
      window.google.accounts.id.renderButton(document.getElementById("g_id_signin"), {
        theme: "outline",
        size: "large",
        width: 260,
      });
    } else {
      loginStatus.textContent = "config.js에 GOOGLE_CLIENT_ID와 RELAY_BASE_URL을 설정해 주세요.";
    }
  }

  function stopPolling() {
    if (directiveTimer) clearInterval(directiveTimer);
    if (roomTimer) clearInterval(roomTimer);
    directiveTimer = null;
    roomTimer = null;
  }

  function startPolling() {
    stopPolling();
    directiveTimer = setInterval(fetchDirectiveReplies, 6000);
    roomTimer = setInterval(fetchRoomFeed, 5000);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && getToken()) {
      fetchDirectiveReplies();
      fetchRoomFeed();
    }
  });
  window.addEventListener("focus", () => {
    if (getToken()) {
      fetchDirectiveReplies();
      fetchRoomFeed();
    }
  });

  // Tabs
  function switchTab(tab) {
    const isDir = tab === "directive";
    tabDirective.classList.toggle("active", isDir);
    tabRoom.classList.toggle("active", !isDir);
    panelDirective.classList.toggle("hidden", !isDir);
    panelRoom.classList.toggle("hidden", isDir);
  }

  tabDirective.addEventListener("click", () => switchTab("directive"));
  tabRoom.addEventListener("click", () => switchTab("room"));

  // Directive Tab
  document.querySelectorAll(".target-pills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".target-pills .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      directiveTarget = btn.dataset.target || "agent-room";
    });
  });

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1000;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.78));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function renderPreviewBar(barEl, list, onChange) {
    barEl.innerHTML = "";
    if (!list.length) {
      barEl.classList.add("hidden");
      return;
    }
    barEl.classList.remove("hidden");
    list.forEach((src, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "img-thumb-wrap";
      const im = document.createElement("img");
      im.src = src;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "img-thumb-rm";
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        list.splice(idx, 1);
        onChange();
      });
      wrap.appendChild(im);
      wrap.appendChild(rm);
      barEl.appendChild(wrap);
    });
  }

  function setupAttach(btn, fileInput, previewBar, getList, setList) {
    btn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const files = Array.from(fileInput.files || []).slice(0, 3);
      fileInput.value = "";
      if (!files.length) return;
      const cur = getList();
      for (const f of files) {
        if (cur.length >= 3) break;
        try {
          const dataUrl = await compressImageFile(f);
          cur.push(dataUrl);
        } catch (_) {}
      }
      setList(cur);
      renderPreviewBar(previewBar, cur, () => renderPreviewBar(previewBar, cur, () => {}));
    });
  }

  setupAttach(
    directiveAttachBtn,
    directiveFileInput,
    directiveImgPreview,
    () => directiveImages,
    (v) => { directiveImages = v; }
  );
  setupAttach(
    roomAttachBtn,
    roomFileInput,
    roomImgPreview,
    () => roomImages,
    (v) => { roomImages = v; }
  );

  imgLightbox.addEventListener("click", () => {
    imgLightbox.classList.add("hidden");
    imgLightboxTarget.src = "";
  });

  function openLightbox(src) {
    imgLightboxTarget.src = src;
    imgLightbox.classList.remove("hidden");
  }

  directiveForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = directiveInput.value.trim();
    if (!message && !directiveImages.length) return;
    try {
      directiveStatus.textContent = "전송 중...";
      await apiFetch("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({
          message,
          target: directiveTarget,
          meeting_turns: 1,
          images: directiveImages,
        }),
      });
      directiveInput.value = "";
      directiveImages = [];
      renderPreviewBar(directiveImgPreview, directiveImages, () => {});
      directiveStatus.textContent = "전송 완료 · 25초마다 답변 확인";
      fetchDirectiveReplies();
    } catch (err) {
      if (err.message !== "UNAUTHORIZED") directiveStatus.textContent = "전송 실패";
    }
  });

  directiveRefreshBtn.addEventListener("click", fetchDirectiveReplies);

  async function fetchDirectiveReplies() {
    if (!getToken()) return;
    try {
      const data = await apiFetch("/api/muse-chat/replies");
      const items = (data.items || []).filter((it) => (it.max_turns || 1) === 1);
      directiveReplies.innerHTML = "";
      if (!items.length) {
        directiveReplies.innerHTML = `<div class="status-note">아직 도착한 1회 지시 답변이 없어요.</div>`;
        return;
      }
      const unackedIds = [];
      items
        .slice()
        .reverse()
        .forEach((it) => {
          if (!it.acked) unackedIds.push(it.id);
          const card = document.createElement("div");
          card.className = "reply-card";
          const who = it.source === "pickle" ? "🟢 피클 AI" : it.source === "hark" ? "🟠 하크" : "🟣 메타 뮤즈";
          card.innerHTML = `
            <div class="reply-meta"><span>${who}</span><span>${it.acked ? "확인됨" : "새 답변"}</span></div>
            <div class="reply-q">Q. ${escapeHtml(it.message)}</div>
            <div class="reply-a">${escapeHtml(it.reply || "")}</div>
          `;
          directiveReplies.appendChild(card);
        });

      if (unackedIds.length) {
        await apiFetch("/api/muse-chat/ack", {
          method: "POST",
          body: JSON.stringify({ ids: unackedIds }),
        });
      }
    } catch (_) {}
  }

  // Agent Chat Room
  function syncParticipantChips() {
    document.querySelectorAll("#participantBar .part-chip").forEach((chip) => {
      const ag = chip.dataset.agent;
      chip.classList.toggle("active", participants.includes(ag));
    });
  }

  document.querySelectorAll("#participantBar .part-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const ag = chip.dataset.agent;
      if (!VALID_AGENTS.includes(ag)) return;
      if (participants.includes(ag)) {
        if (roomMode === "meeting" && participants.length <= 2) {
          roomStatusLine.textContent = "자동 회의는 최소 2명이 필요해요.";
          return;
        }
        if (participants.length <= 1) return;
        participants = participants.filter((p) => p !== ag);
      } else {
        participants = VALID_AGENTS.filter((p) => p === ag || participants.includes(p));
      }
      localStorage.setItem(PARTS_KEY, JSON.stringify(participants));
      syncComposerUI();
    });
  });

  function syncComposerUI() {
    syncParticipantChips();
    const isMeeting = roomMode === "meeting";
    modeSingleBtn.classList.toggle("active", !isMeeting);
    modeMeetingBtn.classList.toggle("active", isMeeting);
    turnPills.classList.toggle("hidden", !isMeeting);
    document.querySelectorAll(".turn-pill").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.turns) === meetingTurns);
    });
    const names = participants.map((p) => AGENT_LABEL[p] || p);
    if (isMeeting) {
      const joiner = names.length === 2 ? " ↔ " : " → ";
      modeHint.textContent = `${names.join(joiner)}가 총 ${meetingTurns}턴 자동 회의를 진행해요.`;
      roomInput.placeholder = `${meetingTurns}턴 자동 회의 주제를 입력하세요...`;
    } else {
      const firstTarget = AGENT_LABEL[participants[0]] || "피클 AI";
      modeHint.textContent = `1회 질문 모드로 ${firstTarget}에게 질문해요.`;
      roomInput.placeholder = `${firstTarget}에게 보낼 1회 질문을 입력하세요...`;
    }
  }

  modeSingleBtn.addEventListener("click", () => {
    roomMode = "single";
    localStorage.setItem(MODE_KEY, roomMode);
    syncComposerUI();
  });

  modeMeetingBtn.addEventListener("click", () => {
    roomMode = "meeting";
    localStorage.setItem(MODE_KEY, roomMode);
    syncComposerUI();
  });

  document.querySelectorAll(".turn-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      meetingTurns = Number(btn.dataset.turns || "4");
      localStorage.setItem(TURNS_KEY, String(meetingTurns));
      syncComposerUI();
    });
  });

  roomRefreshBtn.addEventListener("click", fetchRoomFeed);

  roomClearViewBtn.addEventListener("click", () => {
    chatFeed.querySelectorAll("[data-item-id]").forEach((el) => {
      hiddenFeedIds.add(el.dataset.itemId);
    });
    roomClearViewBtn.classList.add("hidden");
    roomRestoreViewBtn.classList.remove("hidden");
    fetchRoomFeed();
  });

  roomRestoreViewBtn.addEventListener("click", () => {
    hiddenFeedIds.clear();
    roomRestoreViewBtn.classList.add("hidden");
    roomClearViewBtn.classList.remove("hidden");
    fetchRoomFeed();
  });

  roomForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = roomInput.value.trim();
    if (!message && !roomImages.length) return;
    const turns = roomMode === "meeting" ? meetingTurns : 1;
    try {
      roomStatusLine.textContent = "전송 중...";
      await apiFetch("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({
          message,
          meeting_turns: turns,
          images: roomImages,
          target: roomMode === "single" ? (participants[0] || "pickle") : undefined,
          participants: roomMode === "meeting" ? participants : undefined,
        }),
      });
      roomInput.value = "";
      roomImages = [];
      renderPreviewBar(roomImgPreview, roomImages, () => {});
      await fetchRoomFeed();
    } catch (err) {
      if (err.message !== "UNAUTHORIZED") roomStatusLine.textContent = "전송 실패";
    }
  });

  function stripMeetingHeader(text) {
    return String(text || "").replace(/^\[자동 회의 \d+\/\d+\]\s*/i, "").trim();
  }

  function createBubbleRow({ role, name, badge, text, images, itemId }) {
    const row = document.createElement("div");
    row.className = `msg-row ${role === "me" ? "me" : "agent"}`;
    if (itemId) row.dataset.itemId = itemId;

    const avatarText = role === "me" ? "나" : role === "pickle" ? "피" : role === "hark" ? "하" : role === "gemini" ? "제" : role === "chatgpt" ? "지" : "뮤";
    const avatarClass = role === "me" ? "me" : role === "pickle" ? "pickle" : role === "hark" ? "hark" : role === "gemini" ? "gemini" : role === "chatgpt" ? "chatgpt" : "muse";
    const bubbleClass = avatarClass;

    row.innerHTML = `
      <div class="avatar ${avatarClass}">${avatarText}</div>
      <div class="msg-col">
        <div class="sender-row">
          <span>${escapeHtml(name)}</span>
          ${badge ? `<span class="turn-badge">${escapeHtml(badge)}</span>` : ""}
        </div>
        <div class="bubble ${bubbleClass}">${escapeHtml(text)}</div>
      </div>
    `;

    const imgs = Array.isArray(images) ? images : [];
    if (imgs.length) {
      const bubbleEl = row.querySelector(".bubble");
      const wrap = document.createElement("div");
      wrap.className = "bubble-imgs";
      imgs.forEach((src) => {
        const im = document.createElement("img");
        im.src = src;
        im.alt = "첨부 사진";
        im.addEventListener("click", () => openLightbox(src));
        wrap.appendChild(im);
      });
      bubbleEl.appendChild(wrap);
    }
    return row;
  }

  let lastFeedSignature = "";

  async function fetchRoomFeed() {
    if (!getToken()) return;
    try {
      const data = await apiFetch("/api/agent-chat/feed");
      const items = (data.items || []).filter((it) => !hiddenFeedIds.has(it.id));
      const sig = JSON.stringify(items.map((it) => [it.id, it.status, it.reply || "", it.turn_index]));
      const hasPending = items.some((it) => it.status === "pending");
      roomStatusLine.textContent = hasPending ? "다음 답변을 기다려요" : "실시간 연결됨 (5초 주기)";
      if (sig === lastFeedSignature) return;
      lastFeedSignature = sig;

      chatFeed.innerHTML = "";
      items.forEach((it) => {
        const maxT = Number(it.max_turns || 1);
        const turnIdx = Number(it.turn_index || 1);
        const turnBadge = maxT >= 2 ? `회의 ${turnIdx}/${maxT}` : "";

        if (maxT >= 2 && turnIdx >= 2) {
          const targetName = AGENT_LABEL[it.source] || "메타 뮤즈";
          const pill = document.createElement("div");
          pill.className = "relay-pill";
          pill.dataset.itemId = it.id;
          pill.textContent = `🤝 회의 ${turnIdx}/${maxT} · ${targetName}에게 전달 중`;
          chatFeed.appendChild(pill);
        } else {
          const promptText = maxT >= 2 ? (it.topic || stripMeetingHeader(it.message)) : it.message;
          chatFeed.appendChild(
            createBubbleRow({
              role: "me",
              name: "나",
              badge: turnBadge,
              text: promptText,
              images: it.images || [],
              itemId: it.id,
            })
          );
        }

        if (it.status === "done" && it.reply) {
          const responderRole = it.source === "pickle" ? "pickle" : it.source === "hark" ? "hark" : it.source === "gemini" ? "gemini" : it.source === "chatgpt" ? "chatgpt" : "muse";
          const responderName = AGENT_LABEL[it.source] || "메타 뮤즈";
          chatFeed.appendChild(
            createBubbleRow({
              role: responderRole,
              name: responderName,
              badge: turnBadge,
              text: it.reply,
              images: it.reply_images || [],
              itemId: it.id,
            })
          );
        } else if (it.status === "pending" && it.source === "hark") {
          const bridge = document.createElement("div");
          bridge.className = "hark-bridge-card";
          bridge.dataset.itemId = it.id;
          bridge.innerHTML = `
            <div class="hark-bridge-head">
              <span>🟠 하크 차례예요 (외부 서버 연동 제한으로 1탭 중계)</span>
              <button type="button" class="hark-copy-btn">📋 하크 질문 복사</button>
            </div>
            <textarea class="hark-reply-input" rows="3" placeholder="하크에게 받은 답변을 여기에 붙여넣으면 다음 턴(피클 AI)으로 바로 이어져요..."></textarea>
            <div class="hark-bridge-actions">
              <button type="button" class="hark-submit-btn">하크 답변 올리기</button>
            </div>
          `;
          const copyBtn = bridge.querySelector(".hark-copy-btn");
          const replyInput = bridge.querySelector(".hark-reply-input");
          const submitBtn = bridge.querySelector(".hark-submit-btn");

          copyBtn.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(it.message || "");
              copyBtn.textContent = "✅ 복사됨!";
              setTimeout(() => { copyBtn.textContent = "📋 하크 질문 복사"; }, 1800);
            } catch (_) {
              copyBtn.textContent = "복사 실패";
            }
          });

          submitBtn.addEventListener("click", async () => {
            const replyText = replyInput.value.trim();
            if (!replyText) return;
            submitBtn.disabled = true;
            submitBtn.textContent = "등록 중...";
            try {
              await apiFetch("/api/muse-chat/reply", {
                method: "POST",
                body: JSON.stringify({ id: it.id, reply: replyText }),
              });
              await fetchRoomFeed();
            } catch (err) {
              submitBtn.disabled = false;
              submitBtn.textContent = "하크 답변 올리기";
              if (err.message !== "UNAUTHORIZED") roomStatusLine.textContent = "하크 답변 등록 실패";
            }
          });

          chatFeed.appendChild(bridge);
        }
      });

      chatFeed.scrollTop = chatFeed.scrollHeight;
    } catch (_) {}
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  logoutBtn.addEventListener("click", () => clearSessionAndShowLogin("로그아웃되었어요."));

  window.addEventListener("load", () => {
    initGoogleSignIn();
    const existing = getToken();
    if (existing) {
      enterApp(localStorage.getItem(USER_KEY) || "");
    }
  });
})();

// Helper: Sanitize string for HTML embedding (Prevent XSS)
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Global variables mimicking Python's 'state' dictionary
const state = {
    paused: true,
    startTime: null,
    cycleNo: 1,
    sessionCycleCount: 0,
    savedHistory: [],
    recordedCycles: [],
    deletedCyclesHistory: [],   // สำหรับฟังก์ชัน Undo การลบ
    videoFile: null,
    videoUrl: null,
    uniqueSteps: [],           // รายการขั้นตอนงานที่ไม่ซ้ำกัน
    reviewSegment: null,
    importedCyclesFromExcel: null,
    importedUniqueSteps: null,
    swctPlotMode: 'min'         // 'min' (ค่าเริ่มต้น), 'avg', 'max', 'best_round', 'worst_round'
};

let employeeName = "Employee 1";
let workStepName = "";
let reportProcessName = "";
let reportModelName = "RG21";
let reportPartName = "";
let reportWorkerSequence = "";
const LOCAL_USER_STORAGE_KEY = 'cycleTime.localUserName';
let currentUserName = '';

function normalizeLocalUserName(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 80);
}

function readStoredLocalUserName() {
    try {
        return normalizeLocalUserName(window.localStorage.getItem(LOCAL_USER_STORAGE_KEY));
    } catch (_) {
        return '';
    }
}

function showLocalLogin(prefill = '') {
    const screen = document.getElementById('localLoginScreen');
    const input = document.getElementById('localUserNameInput');
    const error = document.getElementById('localUserError');
    if (!screen || !input) return;
    input.value = normalizeLocalUserName(prefill);
    if (error) error.textContent = '';
    screen.classList.add('is-visible');
    document.body.classList.add('login-open');
    window.setTimeout(() => {
        input.focus();
        if (input.value) input.select();
    }, 0);
}

function applyLocalUser(name) {
    currentUserName = normalizeLocalUserName(name);
    if (!currentUserName) return false;
    try {
        window.localStorage.setItem(LOCAL_USER_STORAGE_KEY, currentUserName);
    } catch (_) {}
    const nameText = document.getElementById('currentUserNameText');
    const screen = document.getElementById('localLoginScreen');
    if (nameText) nameText.textContent = currentUserName;
    if (screen) screen.classList.remove('is-visible');
    document.body.classList.remove('login-open');
    return true;
}

function saveLocalUser(event) {
    if (event) event.preventDefault();
    const input = document.getElementById('localUserNameInput');
    const error = document.getElementById('localUserError');
    const name = normalizeLocalUserName(input ? input.value : '');
    if (!name) {
        if (error) error.textContent = 'กรุณากรอกชื่อผู้ใช้งาน';
        if (input) input.focus();
        return false;
    }
    applyLocalUser(name);
    return false;
}

function switchLocalUser() {
    showLocalLogin(currentUserName || readStoredLocalUserName());
}

function getReportAuthorName() {
    return currentUserName || readStoredLocalUserName();
}

function initializeLocalUser() {
    const storedName = readStoredLocalUserName();
    if (storedName) applyLocalUser(storedName);
    else showLocalLogin();
}

// ฟังก์ชันช่วยแสดงชื่อขั้นตอนพร้อมลำดับ เช่น "1. หยิบชิ้นงานที่1"
function getStepDisplayLabel(stepName) {
    if (!stepName) return "-";
    const idx = state.uniqueSteps.indexOf(stepName);
    if (idx !== -1) {
        if (/^\d+[\.\s]/.test(stepName)) {
            return stepName;
        }
        return `${idx + 1}. ${stepName}`;
    }
    return stepName;
}

// DOM Element Cache
const timeVideo = document.getElementById('timeVideo');
const timelineProgress = document.getElementById('timelineProgress');
const hudTimeText = document.getElementById('hudTimeText');
const hudRecordedText = document.getElementById('hudRecordedText');
const hudEmployeeVal = document.getElementById('hudEmployeeVal');
const hudWorkStepVal = document.getElementById('hudWorkStepVal');
const hudStartVal = document.getElementById('hudStartVal');
const hudCurrentCycleVal = document.getElementById('hudCurrentCycleVal');
const cycleListContainer = document.getElementById('cycleListContainer');
const cycleBadgeCount = document.getElementById('cycleBadgeCount');
const btnPlayPause = document.getElementById('btnPlayPause');
const btnAction = document.getElementById('btnAction');

initializeLocalUser();

// ==========================================
// TEMPLATE-BASED MASTER CYCLE ENGINE STATE
// ==========================================
const cycleTemplate = {
    locked: false,
    elements: [],          // array of { step: "หยิบผ้า", duration: 3.2 }
    totalDuration: 0,
    activeRunner: false,
    currentElementIdx: 0,
    elementStartTime: null
};

// 1. ล็อคขั้นตอนที่บันทึกไว้ในรอบแรกเป็นแม่แบบ (Master Template)

// ==========================================
// PYTHON BACKEND INTEGRATION
// ==========================================
async function requestPythonAutoTrack() {
    if (state.recordedCycles.length === 0) {
        if (!confirm("ยังไม่ได้จับเวลาขั้นตอนในรอบที่ 1\nคุณต้องการให้ Python วิเคราะห์ขั้นตอนตามแม่แบบมาตรฐานโดยอัตโนมัติเลยใช่หรือไม่?")) {
            return;
        }
    }

    const btn = document.getElementById('btnPythonAutoTrack');
    const originalText = btn ? btn.innerHTML : "";
    if (btn) {
        btn.innerHTML = "⏳ กำลังวิเคราะห์วิดีโอด้วย Python...";
        btn.disabled = true;
    }

    try {
        const videoFileName = state.videoFile ? state.videoFile.name : "ขั้นตอน 9.mov";
        let videoToken = null;
        const localApiBase = window.location.protocol.startsWith('http') ? '' : 'http://localhost:8765';

        if (state.videoFile instanceof File) {
            const uploadResponse = await fetch(`${localApiBase}/api/upload_video`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/octet-stream',
                    'X-Video-Name': encodeURIComponent(state.videoFile.name)
                },
                body: state.videoFile
            });
            const uploadResult = await uploadResponse.json();
            if (!uploadResponse.ok || !uploadResult.video_token) {
                throw new Error(uploadResult.error || `อัปโหลดวิดีโอไม่สำเร็จ (${uploadResponse.status})`);
            }
            videoToken = uploadResult.video_token;
        } else if (state.videoFile && state.videoFile.fromUrl) {
            throw new Error("Auto Track รองรับไฟล์วิดีโอจากเครื่องเท่านั้น กรุณาดาวน์โหลดวิดีโอ URL แล้วเลือกไฟล์จากเครื่องก่อน");
        }
        
        // คัดกรองรอบที่ 1 ที่ผู้ใช้จับไว้ (ถ้ามี)
        const firstRoundCycles = state.recordedCycles.filter(c => (c.cycleRound || 1) === 1);

        const apiUrl = `${localApiBase}/api/analyze_cycles`;

        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                video_name: videoFileName,
                video_token: videoToken,
                first_round_cycles: firstRoundCycles
            })
        });

        if (!response.ok) {
            let serverMessage = '';
            try {
                const errorBody = await response.json();
                serverMessage = errorBody.error || '';
            } catch (_) {}
            throw new Error(serverMessage || `Server returned ${response.status}: ${response.statusText}`);
        }

        const result = await response.json();
        if (result.success && result.cycles && result.cycles.length > 0) {
            // แทนที่หรือต่อเติมรอบเวลาในตาราง
            state.recordedCycles = result.cycles;
            state.sessionCycleCount = state.recordedCycles.length;
            state.cycleNo = state.sessionCycleCount + 1;

            // สกัด Unique Steps
            const stepSet = new Set();
            state.recordedCycles.forEach(c => stepSet.add(c.step));
            state.uniqueSteps = Array.from(stepSet);

            updateStepSelectDropdown();
            renderCycleList();

            cycleBadgeCount.textContent = state.sessionCycleCount;
            hudRecordedText.textContent = `Recorded: ${state.sessionCycleCount} times`;

            alert(`🎉 Python วิเคราะห์สำเร็จเรียบร้อย!\nได้ข้อมูลทั้งหมด ${state.sessionCycleCount} ขั้นตอน\nคุณสามารถกดปุ่ม ▶️ บนการ์ดเพื่อตรวจดูแต่ละรอบ หรือกด Export Excel ได้เลยครับ`);
        } else {
            alert("ไม่สามารถวิเคราะห์รอบเวลาได้: " + (result.error || "ไม่พบข้อมูล"));
        }
    } catch (err) {
        console.error("Failed to connect to Python backend:", err);
        alert(`⚠️ Auto Track ไม่สำเร็จ\n\n${err.message || err}\n\nหาก Server ยังไม่ทำงาน กรุณารันคำสั่ง: python3 app_server.py`);
    } finally {
        if (btn) {
            btn.innerHTML = originalText;
            btn.disabled = false;
        }
    }
}

function lockCurrentCycleAsTemplate() {
    if (state.recordedCycles.length === 0) {
        alert("ยังไม่มีขั้นตอนที่ถูกบันทึก! กรุณาจับเวลาขั้นตอนรอบแรกด้วยมือ (Spacebar) อย่างน้อย 1 ขั้นตอนก่อนครับ");
        return;
    }

    // นำรายการขั้นตอนที่จับได้ในรอบแรกมาสร้างเป็น Master Sequence
    const elements = state.recordedCycles.map(c => ({
        step: c.step,
        duration: c.duration
    }));

    const totalDur = elements.reduce((acc, curr) => acc + curr.duration, 0);

    cycleTemplate.locked = true;
    cycleTemplate.elements = elements;
    cycleTemplate.totalDuration = totalDur;
    cycleTemplate.currentElementIdx = 0;
    cycleTemplate.elementStartTime = null;

    // อัปเดต UI
    const statusText = document.getElementById('templateStatusText');
    const btnLock = document.getElementById('btnLockTemplate');
    const btnStart = document.getElementById('btnStartAiFromTemplate');
    const btnReset = document.getElementById('btnResetTemplate');

    const stepsSummary = elements.map((el, i) => `${i+1}.${el.step} (${el.duration.toFixed(1)}s)`).join(' ➔ ');
    if (statusText) statusText.innerHTML = `✅ <strong>ล็อคแม่แบบแล้ว (${elements.length} ขั้นตอน, รวม ${totalDur.toFixed(1)}s):</strong> <span style="color:#38bdf8;">${stepsSummary}</span>`;

    if (btnLock) btnLock.style.display = 'none';
    if (btnStart) btnStart.style.display = 'flex';
    if (btnReset) btnReset.style.display = 'inline-block';

    alert(`📌 ล็อครอบแม่แบบสำเร็จ (${elements.length} ขั้นตอน)!\n\nขั้นตอนที่บันทึกไว้:\n${elements.map((el, i) => `${i+1}. ${el.step}: ${el.duration.toFixed(2)} วินาที`).join('\n')}\n\nเมื่อพร้อม ให้กดปุ่ม "🚀 เริ่มจับตามรอบแม่แบบ" เพื่อให้ระบบจับเวลาและเปลี่ยนขั้นตอนรอบต่อไปอัตโนมัติ`);
}

// 2. สลับเริ่ม/หยุดการจับตามแม่แบบอัตโนมัติ
function toggleTemplateAiRunner() {
    if (!cycleTemplate.locked || cycleTemplate.elements.length === 0) {
        alert("กรุณาล็อครอบแม่แบบก่อนครับ");
        return;
    }

    cycleTemplate.activeRunner = !cycleTemplate.activeRunner;
    const btnStart = document.getElementById('btnStartAiFromTemplate');

    if (cycleTemplate.activeRunner) {
        if (btnStart) {
            btnStart.textContent = "⏹️ หยุดจับตามแม่แบบ";
            btnStart.style.background = "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)";
        }
        cycleTemplate.currentElementIdx = 0;
        cycleTemplate.elementStartTime = timeVideo.currentTime;

        // กำหนดขั้นตอนแรกตามแม่แบบ
        workStepName = cycleTemplate.elements[0].step;
        hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
        const stepSelect = document.getElementById('stepSelect');
        if (stepSelect) stepSelect.value = workStepName;

        // เริ่มจับเวลา element ตัวแรก
        state.startTime = timeVideo.currentTime;
        btnAction.textContent = "SAVE CYCLE";
        btnAction.classList.add('active-capture');
        hudStartVal.style.display = 'block';
        hudStartVal.textContent = `START: ${timeVideo.currentTime.toFixed(2)} sec`;
        hudCurrentCycleVal.style.display = 'block';

        safePlayVideo();
    } else {
        if (btnStart) {
            btnStart.textContent = "🚀 เริ่มจับตามรอบแม่แบบ";
            btnStart.style.background = "linear-gradient(135deg, #8b5cf6 0%, #ec4899 100%)";
        }
    }
}

// 3. รีเซ็ตแม่แบบกลับสู่สภาวะเริ่มต้น
function resetCycleTemplate() {
    if (!confirm("คุณต้องการล้างรอบแม่แบบเพื่อตั้งค่าใหม่ใช่หรือไม่?")) return;

    cycleTemplate.locked = false;
    cycleTemplate.elements = [];
    cycleTemplate.totalDuration = 0;
    cycleTemplate.activeRunner = false;
    cycleTemplate.currentElementIdx = 0;
    cycleTemplate.elementStartTime = null;

    const statusText = document.getElementById('templateStatusText');
    if (statusText) statusText.textContent = "รอบที่ 1: ให้ผู้ใช้จับเวลาขั้นตอนต่างๆ ด้วยมือ (Spacebar) แล้วกดปุ่มล็อครอบแม่แบบ";
    const btnLock = document.getElementById('btnLockTemplate');
    if (btnLock) btnLock.style.display = 'flex';
    const btnStart = document.getElementById('btnStartAiFromTemplate');
    if (btnStart) {
        btnStart.style.display = 'none';
        btnStart.textContent = "🚀 เริ่มจับตามรอบแม่แบบ";
        btnStart.style.background = "linear-gradient(135deg, #8b5cf6 0%, #ec4899 100%)";
    }
    const btnReset = document.getElementById('btnResetTemplate');
    if (btnReset) btnReset.style.display = 'none';
}

// 4. ตรวจจับการเปลี่ยนผ่านขั้นตอนตามแม่แบบในแต่ละเฟรม
function processTemplateTransition(videoTime) {
    if (!cycleTemplate.activeRunner || cycleTemplate.elements.length === 0) return;

    const currentIdx = cycleTemplate.currentElementIdx;
    const targetEl = cycleTemplate.elements[currentIdx];
    if (!targetEl) return;

    if (state.startTime === null) {
        state.startTime = videoTime;
        return;
    }

    const elapsed = videoTime - state.startTime;

    // เมื่อเวลาเดินครบตาม Duration ของ Element ในแม่แบบ
    if (elapsed >= targetEl.duration) {
        // บันทึกขั้นตอนปัจจุบันลงตาราง
        const note = `รอบแม่แบบ #${currentIdx + 1} (${targetEl.step})`;
        recordNewCycle(state.startTime, videoTime, elapsed, note);

        // สลับไปยังขั้นตอนถัดไปในแม่แบบ (วนซ้ำแบบ Cyclic: 1 -> 2 -> ... -> กลับมา 1)
        const nextIdx = (currentIdx + 1) % cycleTemplate.elements.length;
        cycleTemplate.currentElementIdx = nextIdx;
        const nextEl = cycleTemplate.elements[nextIdx];

        workStepName = nextEl.step;
        hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
        const stepSelect = document.getElementById('stepSelect');
        if (stepSelect) stepSelect.value = workStepName;

        // เริ่มจับเวลาขั้นตอนใหม่ต่อเนื่องทันที
        state.startTime = videoTime;
        hudStartVal.textContent = `START: ${videoTime.toFixed(2)} sec`;
    }
}

// Helper: Safe video play with catch for browser autoplay restrictions
function safePlayVideo() {
    const playPromise = timeVideo.play();
    if (playPromise !== undefined) {
        playPromise.catch(err => {
            console.warn("Video playback was prevented or interrupted:", err);
        });
    }
}

// Video event listeners bound ONCE globally to prevent listener stacking
timeVideo.addEventListener('loadedmetadata', () => {
    updateProgressHUD();
});

timeVideo.addEventListener('play', () => {
    state.paused = false;
    btnPlayPause.textContent = "PAUSE";
    btnPlayPause.style.backgroundColor = "#ef4444"; // Red when playing
});

timeVideo.addEventListener('pause', () => {
    state.paused = true;
    btnPlayPause.textContent = "PLAY";
    btnPlayPause.style.backgroundColor = "var(--accent-orange)"; // Orange when paused
});

let hudLoopRunning = false;
function ensureHUDLoop() {
    if (!hudLoopRunning) {
        hudLoopRunning = true;
        requestAnimationFrame(tickHUDLoop);
    }
}

// Video Source Tab Switcher (Local File vs Cloud/OneDrive URL)
function switchVideoSourceTab(mode) {
    const tabLocal = document.getElementById('tabLocalVideo');
    const tabUrl = document.getElementById('tabUrlVideo');
    const panelLocal = document.getElementById('panelLocalVideo');
    const panelUrl = document.getElementById('panelUrlVideo');

    if (mode === 'url') {
        tabLocal.classList.remove('active');
        tabUrl.classList.add('active');
        panelLocal.style.display = 'none';
        panelUrl.style.display = 'block';
        const urlInput = document.getElementById('videoUrlInput');
        if (urlInput) urlInput.focus();
    } else {
        tabUrl.classList.remove('active');
        tabLocal.classList.add('active');
        panelUrl.style.display = 'none';
        panelLocal.style.display = 'block';
    }
}

// Smart Cloud / OneDrive / SharePoint Video URL Normalizer
function extractAndConvertVideoUrl(rawInput) {
    if (!rawInput) return "";
    let str = rawInput.trim();

    // Extract src if user pasted an embed <iframe> tag
    const iframeMatch = str.match(/src=["']([^"']+)["']/i);
    if (iframeMatch && iframeMatch[1]) {
        str = iframeMatch[1];
    }
    str = str.replace(/^["']|["']$/g, "").trim();

    try {
        const u = new URL(str);

        // 1. SharePoint / OneDrive for Business (*.sharepoint.com)
        if (u.hostname.includes("sharepoint.com")) {
            if ((u.pathname.includes("onedrive.aspx") || u.pathname.includes("Doc.aspx")) && u.searchParams.has("id")) {
                const sourceUrl = u.searchParams.get("id");
                return `${u.origin}/_layouts/15/download.aspx?SourceUrl=${encodeURIComponent(sourceUrl)}`;
            }
            if (!u.searchParams.has("download")) {
                u.searchParams.set("download", "1");
                return u.toString();
            }
            return u.toString();
        }

        // 2. OneDrive Personal Short Link (1drv.ms)
        if (u.hostname === "1drv.ms" || u.hostname.endsWith(".1drv.ms")) {
            if (!u.searchParams.has("download")) {
                u.searchParams.set("download", "1");
                return u.toString();
            }
            return u.toString();
        }

        // 3. OneDrive Personal (onedrive.live.com)
        if (u.hostname.includes("onedrive.live.com")) {
            if (u.pathname.includes("/view.aspx")) {
                u.pathname = u.pathname.replace("/view.aspx", "/download");
                return u.toString();
            }
            if (u.pathname.includes("/redir")) {
                u.pathname = u.pathname.replace("/redir", "/download");
                return u.toString();
            }
            if (u.pathname.includes("/embed")) {
                u.pathname = u.pathname.replace("/embed", "/download");
                return u.toString();
            }
            if (!u.pathname.includes("/download") && !u.searchParams.has("download")) {
                u.searchParams.set("download", "1");
                return u.toString();
            }
            return u.toString();
        }

        // 4. Dropbox
        if (u.hostname.includes("dropbox.com")) {
            if (u.searchParams.has("dl")) u.searchParams.delete("dl");
            u.searchParams.set("raw", "1");
            return u.toString();
        }

        // 5. Google Drive
        if (u.hostname.includes("drive.google.com") && u.pathname.includes("/file/d/")) {
            const m = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
            if (m && m[1]) {
                return `https://drive.google.com/uc?export=download&id=${m[1]}`;
            }
        }
    } catch (e) {
        if (str.includes("sharepoint.com") || str.includes("1drv.ms")) {
            if (!str.includes("download=1")) {
                str += (str.includes("?") ? "&" : "?") + "download=1";
            }
        }
    }
    return str;
}

// Handles loading video from URL in Setup Screen
async function handleLoadVideoUrl() {
    const urlInput = document.getElementById('videoUrlInput');
    const feedback = document.getElementById('urlFeedback');
    const btnLoad = document.getElementById('btnLoadUrl');
    const titleInput = document.getElementById('videoUrlTitleInput');

    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
        alert("กรุณากรอกหรือวางลิงก์วิดีโอ (URL/OneDrive) ก่อนกดดึงวิดีโอครับ");
        urlInput.focus();
        return false;
    }

    const convertedUrl = extractAndConvertVideoUrl(rawUrl);

    feedback.style.display = 'block';
    feedback.style.background = 'rgba(56, 189, 248, 0.15)';
    feedback.style.border = '1px solid var(--accent-blue)';
    feedback.style.color = 'var(--accent-blue)';
    feedback.innerHTML = '⏳ กำลังทดสอบเชื่อมต่อและดึงข้อมูลวิดีโอจาก URL...';
    btnLoad.disabled = true;
    btnLoad.textContent = '⏳ กำลังดึง...';

    // Guess or generate file name
    let guessedName = "OneDrive_Video.mp4";
    try {
        const u = new URL(convertedUrl);
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length > 0) {
            const last = decodeURIComponent(parts[parts.length - 1]);
            if (/\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(last)) {
                guessedName = last;
            } else if (last && !last.includes(':')) {
                guessedName = last + ".mp4";
            }
        }
    } catch (_) {}

    const customTitle = titleInput.value.trim();
    const finalVideoName = customTitle ? (customTitle.endsWith('.mp4') ? customTitle : customTitle + '.mp4') : guessedName;

    // Release old blob URL if any
    if (state.videoUrl && state.videoUrl.startsWith('blob:')) {
        URL.revokeObjectURL(state.videoUrl);
    }

    // Set state
    state.videoUrl = convertedUrl;
    state.videoFile = {
        name: finalVideoName,
        size: 0,
        fromUrl: true,
        rawUrl: rawUrl,
        streamUrl: convertedUrl
    };
    updateHeaderVideoName(finalVideoName);
    updateHeaderVideoName(finalVideoName);

    if (!titleInput.value) {
        titleInput.value = finalVideoName.replace(/\.[^/.]+$/, "");
    }

    return new Promise((resolve) => {
        let isDone = false;

        const cleanup = () => {
            isDone = true;
            btnLoad.disabled = false;
            btnLoad.textContent = '⚡ ดึงวิดีโอ';
            timeVideo.removeEventListener('loadedmetadata', onLoaded);
            timeVideo.removeEventListener('error', onError);
        };

        const timer = setTimeout(() => {
            if (!isDone) {
                cleanup();
                feedback.style.background = 'rgba(234, 179, 8, 0.15)';
                feedback.style.border = '1px solid #eab308';
                feedback.style.color = '#fef08a';
                feedback.innerHTML = '⚠️ ใช้เวลาโหลดค่อนข้างนาน แต่ได้ตั้งค่า URL ไว้แล้ว คุณสามารถกด "เริ่มเข้าสู่หน้าจับเวลา" ด้านล่างเพื่อลองเล่นดูได้ครับ';
                resolve(true);
            }
        }, 12000);

        const onLoaded = () => {
            if (isDone) return;
            clearTimeout(timer);
            cleanup();

            const dur = timeVideo.duration || 0;
            const m = Math.floor(dur / 60);
            const s = Math.floor(dur % 60);
            const durStr = `${m}:${s.toString().padStart(2, '0')}`;

            feedback.style.background = 'rgba(34, 197, 94, 0.15)';
            feedback.style.border = '1px solid var(--accent-green)';
            feedback.style.color = 'var(--accent-green)';
            feedback.innerHTML = `✅ เชื่อมต่อวิดีโอสำเร็จ! ความยาว: <strong>${durStr} นาที</strong> (${dur.toFixed(2)} วินาที)<br><span style="font-size: 11px; opacity: 0.85;">ลิงก์สตรีม: ${convertedUrl.length > 60 ? convertedUrl.substring(0, 57) + '...' : convertedUrl}</span>`;
            resolve(true);
        };

        const onError = (e) => {
            if (isDone) return;
            clearTimeout(timer);
            cleanup();

            console.warn("Video load error from URL:", e);
            feedback.style.background = 'rgba(239, 68, 68, 0.15)';
            feedback.style.border = '1px solid var(--accent-red)';
            feedback.style.color = '#fca5a5';
            feedback.innerHTML = `❌ ไม่สามารถเล่นวิดีโอจากลิงก์นี้ได้โดยตรง<br>
                <div style="margin-top: 4px; font-size: 11px; line-height: 1.5; color: #fecaca;">
                • <strong>สำหรับ OneDrive/SharePoint:</strong> ตรวจสอบว่าลิงก์ถูกแชร์แบบ <em>"ทุกคนที่มีลิงก์" (Anyone with the link)</em> หรือตั้งค่าให้อนุญาตการดาวน์โหลด<br>
                • หากเป็นบัญชีองค์กรที่มีระบบรักษาความปลอดภัยสูง แนะนำให้กดดาวน์โหลดไฟล์วิดีโอลงเครื่อง แล้วสลับไปที่แท็บ <strong>"📁 เลือกไฟล์จากเครื่อง"</strong> แทนครับ
                </div>`;
            resolve(false);
        };

        timeVideo.addEventListener('loadedmetadata', onLoaded, { once: true });
        timeVideo.addEventListener('error', onError, { once: true });

        timeVideo.src = convertedUrl;
        timeVideo.load();
    });
}

// Modal for swapping video in live Dashboard session
function openChangeVideoModal() {
    const modal = document.getElementById('changeVideoModal');
    const urlInput = document.getElementById('modalVideoUrlInput');
    const titleInput = document.getElementById('modalVideoTitleInput');
    const feedback = document.getElementById('modalUrlFeedback');

    if (urlInput) urlInput.value = (state.videoFile && state.videoFile.rawUrl) ? state.videoFile.rawUrl : '';
    if (titleInput) titleInput.value = (state.videoFile && state.videoFile.name) ? state.videoFile.name.replace(/\.[^/.]+$/, "") : '';
    if (feedback) feedback.style.display = 'none';

    timeVideo.pause();
    modal.style.display = 'flex';
    if (urlInput) urlInput.focus();
}

function closeChangeVideoModal() {
    document.getElementById('changeVideoModal').style.display = 'none';
}

async function handleConfirmSwapVideo() {
    const urlInput = document.getElementById('modalVideoUrlInput');
    const titleInput = document.getElementById('modalVideoTitleInput');
    const feedback = document.getElementById('modalUrlFeedback');
    const btn = document.getElementById('btnConfirmSwapVideo');

    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
        alert("กรุณากรอกลิงก์วิดีโอใหม่ครับ");
        urlInput.focus();
        return;
    }

    const convertedUrl = extractAndConvertVideoUrl(rawUrl);

    feedback.style.display = 'block';
    feedback.style.background = 'rgba(56, 189, 248, 0.15)';
    feedback.style.border = '1px solid var(--accent-blue)';
    feedback.style.color = 'var(--accent-blue)';
    feedback.innerHTML = '⏳ กำลังทดสอบเชื่อมต่อวิดีโอ...';
    btn.disabled = true;

    let guessedName = "OneDrive_Video.mp4";
    try {
        const u = new URL(convertedUrl);
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length > 0) {
            const last = decodeURIComponent(parts[parts.length - 1]);
            if (/\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(last)) {
                guessedName = last;
            } else if (last && !last.includes(':')) {
                guessedName = last + ".mp4";
            }
        }
    } catch (_) {}

    const customTitle = titleInput.value.trim();
    const finalVideoName = customTitle ? (customTitle.endsWith('.mp4') ? customTitle : customTitle + '.mp4') : guessedName;

    if (state.videoUrl && state.videoUrl.startsWith('blob:')) {
        URL.revokeObjectURL(state.videoUrl);
    }

    state.videoUrl = convertedUrl;
    state.videoFile = {
        name: finalVideoName,
        size: 0,
        fromUrl: true,
        rawUrl: rawUrl,
        streamUrl: convertedUrl
    };
    updateHeaderVideoName(finalVideoName);

    let isDone = false;
    const cleanup = () => {
        isDone = true;
        btn.disabled = false;
        timeVideo.removeEventListener('loadedmetadata', onLoaded);
        timeVideo.removeEventListener('error', onError);
    };

    const timer = setTimeout(() => {
        if (!isDone) {
            cleanup();
            closeChangeVideoModal();
            alert("เปลี่ยน URL เรียบร้อยแล้ว (กำลังโหลดข้อมูลสตรีม...)");
        }
    }, 10000);

    const onLoaded = () => {
        if (isDone) return;
        clearTimeout(timer);
        cleanup();
        closeChangeVideoModal();
        alert(`✅ สลับวิดีโอสำเร็จ!\nความยาว: ${(timeVideo.duration || 0).toFixed(2)} วินาที\nข้อมูลรอบเวลาที่จับไว้ยังคงอยู่ครบถ้วน`);
    };

    const onError = () => {
        if (isDone) return;
        clearTimeout(timer);
        cleanup();
        feedback.style.background = 'rgba(239, 68, 68, 0.15)';
        feedback.style.border = '1px solid var(--accent-red)';
        feedback.style.color = '#fca5a5';
        feedback.innerHTML = '❌ ไม่สามารถโหลดวิดีโอนี้ได้ กรุณาตรวจสอบสิทธิ์การแชร์ของลิงก์ OneDrive/SharePoint';
    };

    timeVideo.addEventListener('loadedmetadata', onLoaded, { once: true });
    timeVideo.addEventListener('error', onError, { once: true });

    timeVideo.src = convertedUrl;
    timeVideo.load();
}

// Update top header video badge
function updateHeaderVideoName(name) {
    const tag = document.getElementById('headerVideoTag');
    const text = document.getElementById('headerVideoNameText');
    if (!tag || !text) return;
    const cleanName = (name || '').trim();
    if (cleanName) {
        text.textContent = cleanName;
        text.title = cleanName;
        tag.title = `วิดีโอปัจจุบัน: ${cleanName}`;
        tag.style.display = 'inline-flex';
    } else {
        tag.style.display = 'none';
    }
}

// Handles Video selection and updates setup screen UI
function handleVideoSelect(input) {
    if (input.files && input.files[0]) {
        const file = input.files[0];
        state.videoFile = file;
        
        // Release old object URL if exists
        if (state.videoUrl && state.videoUrl.startsWith('blob:')) {
            URL.revokeObjectURL(state.videoUrl);
        }
        
        state.videoUrl = URL.createObjectURL(file);
        
        // Update text display
        const fileDummy = document.getElementById('fileDummy');
        const fileNameText = document.getElementById('fileNameText');
        fileNameText.textContent = file.name;
        fileDummy.classList.add('has-file');

        // Update header video badge
        updateHeaderVideoName(file.name);

        // Clear URL input & feedback
        const urlInput = document.getElementById('videoUrlInput');
        if (urlInput) urlInput.value = '';
        const urlFeedback = document.getElementById('urlFeedback');
        if (urlFeedback) urlFeedback.style.display = 'none';
        
        // Inject video source
        timeVideo.src = state.videoUrl;
        timeVideo.load();
    }
}

// เมื่อพิมพ์ชื่อพนักงานใหม่ในแดชบอร์ด
function handleEmployeeInput(input) {
    employeeName = input.value.trim() || "Employee 1";
    hudEmployeeVal.textContent = employeeName;
}

// เมื่อเลือกขั้นตอนเดิมที่มีอยู่จาก Dropdown
function handleStepSelectChange(select) {
    workStepName = select.value;
    hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
    
    const idx = state.uniqueSteps.indexOf(workStepName);
    if (idx !== -1) {
        autoSequence.currentIndex = idx;
    }
    renderSequenceChips();
    
    // ล้างช่องกรอกอันใหม่ เพื่อแสดงว่าเลือกอันเดิมอยู่
    document.getElementById('newStepInput').value = "";
}

// เมื่อพิมพ์ขั้นตอนใหม่ (ไม่สลับขั้นตอนทันทีจนกว่าจะกด + หรือกดเริ่มรอบ เพื่อป้องกันค่าที่พิมพ์ไม่เสร็จ)
function handleNewStepInput(input) {
    // ไม่ overwrite workStepName ทันทีขณะพิมพ์
}

// ฟังก์ชันสำหรับเพิ่มขั้นตอนใหม่โดยตรงและเลือกทันที
function addNewStepDirectly() {
    const input = document.getElementById('newStepInput');
    const val = input.value.trim();
    if (val) {
        if (!state.uniqueSteps.includes(val)) {
            state.uniqueSteps.push(val);
        }
        workStepName = val;
        hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
        
        autoSequence.currentIndex = state.uniqueSteps.indexOf(val);
        
        // อัปเดต dropdown
        updateStepSelectDropdown();
        
        // ล้างค่าในช่องกรอก
        input.value = "";
        
        // อัปเดต dropdown ในแถบประวัติด้านขวา
        renderCycleList();
    }
}

// ฟังก์ชันรับแป้นพิมพ์ Enter เพื่อแอดขั้นตอนทันที
function handleNewStepKeydown(event) {
    if (event.key === 'Enter') {
        event.preventDefault();
        addNewStepDirectly();
    }
}

// อัปเดตเมนูตัวเลือกใน Dropdown
function updateStepSelectDropdown() {
    const select = document.getElementById('stepSelect');
    select.innerHTML = "";
    if (state.uniqueSteps.length === 0) {
        const opt = document.createElement('option');
        opt.value = "";
        opt.textContent = "-- ยังไม่มีขั้นตอน (เพิ่มใหม่ด้านขวา) --";
        select.appendChild(opt);
    } else {
        state.uniqueSteps.forEach(step => {
            const opt = document.createElement('option');
            opt.value = step;
            opt.textContent = getStepDisplayLabel(step);
            select.appendChild(opt);
        });
    }
    select.value = workStepName;
    renderSequenceChips();
    updateBatchActionBar();
}

// Initialize variables and switch from Setup (Phase 1) to Dashboard (Phase 2)
async function startWorkstudySession() {
    if (!state.videoFile && !state.videoUrl) {
        const urlInput = document.getElementById('videoUrlInput');
        if (urlInput && urlInput.value.trim()) {
            const loaded = await handleLoadVideoUrl();
            if (!loaded) return;
        } else {
            alert("กรุณาเลือกไฟล์วิดีโอ หรือระบุลิงก์วิดีโอ (URL / OneDrive) ก่อนที่จะดำเนินการ!");
            return;
        }
    }

    if (!state.videoFile && state.videoUrl) {
        const titleVal = document.getElementById('videoUrlTitleInput')?.value?.trim();
        state.videoFile = {
            name: titleVal ? (titleVal.endsWith('.mp4') ? titleVal : titleVal + '.mp4') : "OneDrive_Video.mp4",
            size: 0,
            fromUrl: true
        };
    }
    if (state.videoFile && state.videoFile.name) {
        updateHeaderVideoName(state.videoFile.name);
    }

    employeeName = document.getElementById('employeeInput').value.trim() || "Employee 1";
    reportProcessName = document.getElementById('processNameInput').value.trim();
    reportModelName = document.getElementById('modelInput').value.trim() || "RG21";
    reportPartName = document.getElementById('partNameInput').value.trim();
    reportWorkerSequence = document.getElementById('workerSequenceInput').value.trim();
    const initialStep = document.getElementById('workStepInput').value.trim();
    workStepName = initialStep;

    // ตั้งค่าตั้งต้นในอินพุตของแดชบอร์ด
    document.getElementById('employeeSelectInput').value = employeeName;

    // Load imported cycles if any, otherwise reset state
    if (state.importedCyclesFromExcel && state.importedCyclesFromExcel.length > 0) {
        state.recordedCycles = state.importedCyclesFromExcel;
        state.sessionCycleCount = state.recordedCycles.length;
        state.cycleNo = state.sessionCycleCount + 1;
        state.uniqueSteps = state.importedUniqueSteps.filter(s => s && s.toLowerCase() !== 'assembly');
        if (!workStepName && state.uniqueSteps.length > 0) {
            workStepName = state.uniqueSteps[0];
        }

        // Clear staging
        state.importedCyclesFromExcel = null;
        state.importedUniqueSteps = null;
    } else {
        state.recordedCycles = [];
        state.sessionCycleCount = 0;
        state.cycleNo = 1;
        // ถ้ามีพิมพ์ขั้นตอนแรกไว้ ให้ใช้ขั้นตอนนี้ แต่ถ้าไม่มี ให้เริ่มเป็นว่างเปล่าเพื่อให้แตกขั้นตอนเอง
        state.uniqueSteps = initialStep ? [initialStep] : [];
        autoSequence.currentCycleRound = 1;
        autoSequence.currentIndex = 0;
    }

    state.deletedCyclesHistory = [];
    const btnUndo = document.getElementById('btnUndoDelete');
    if (btnUndo) btnUndo.style.display = 'none';

    updateStepSelectDropdown();

    // Bind HUD elements
    hudEmployeeVal.textContent = employeeName;
    hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
    
    // Switch View
    document.getElementById('setupScreen').style.display = 'none';
    document.getElementById('dashboardScreen').style.display = 'grid';

    // Render imported cycle list
    renderCycleList();

    // Update badge & recorded counts
    cycleBadgeCount.textContent = state.sessionCycleCount;
    hudRecordedText.textContent = `Recorded: ${state.sessionCycleCount} times`;

    // Update HUD progress if metadata is already available
    updateProgressHUD();

    // Start HUD loop safely without duplicating
    ensureHUDLoop();

    // Play the first frame and freeze it (Start in Paused State)
    timeVideo.currentTime = 0.01; // Tiny offset to draw first frame in some browsers
    timeVideo.pause();
}

// Play/Pause button toggle
function togglePlayPause() {
    if (timeVideo.paused) {
        safePlayVideo();
    } else {
        timeVideo.pause();
    }
}

// Action Trigger - mimicking standard spacebar (Start / End Cycle)
function triggerSessionCapture() {
    state.reviewSegment = null; // Clear review mode on capture trigger

    // ถ้าผู้ใช้พิมพ์ชื่อขั้นตอนใหม่ค้างไว้แต่ลืมกด + ให้เพิ่มและเลือกอัตโนมัติ
    const newStepInputEl = document.getElementById('newStepInput');
    if (newStepInputEl && newStepInputEl.value.trim()) {
        addNewStepDirectly();
    }

    // ถ้ายังไม่มีขั้นตอนเลย และยังไม่ได้พิมพ์ขั้นตอน ให้ถามหรือแจ้งเตือน
    if (!workStepName && state.uniqueSteps.length === 0) {
        const promptStep = prompt("กรุณาระบุชื่อขั้นตอนการทำงานแรก (เช่น หยิบชิ้นงาน, เย็บ):");
        if (promptStep && promptStep.trim()) {
            workStepName = promptStep.trim();
            state.uniqueSteps.push(workStepName);
            updateStepSelectDropdown();
        } else {
            return; // ยกเลิกการจับถ้าไม่มีชื่อขั้นตอน
        }
    } else if (!workStepName && state.uniqueSteps.length > 0) {
        workStepName = state.uniqueSteps[0];
        hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
    }

    const currentTimeSec = timeVideo.currentTime;

    if (state.startTime === null) {
        // START Capture
        state.startTime = currentTimeSec;
        safePlayVideo(); // Auto play video on start capturing!
        
        // Update Button
        btnAction.textContent = "SAVE CYCLE";
        btnAction.classList.add('active-capture');

        // HUD Visibility
        hudStartVal.style.display = 'block';
        hudStartVal.textContent = `START: ${currentTimeSec.toFixed(2)} sec`;
        hudCurrentCycleVal.style.display = 'block';
    } else {
        // SAVE / END Capture
        const endTime = currentTimeSec;

        // ตรวจสอบป้องกันเวลาติดลบ (กรณีเลื่อนย้อนวิดีโอกลับไปก่อนเวลาเริ่ม)
        if (endTime <= state.startTime) {
            alert(`เวลาจบรอบ (${endTime.toFixed(2)}s) ต้องมากกว่าเวลาเริ่ม (${state.startTime.toFixed(2)}s)!\nกรุณาเลื่อนวิดีโอไปข้างหน้าเพื่อบันทึก หรือเริ่มรอบใหม่`);
            return;
        }

        const cycleTime = endTime - state.startTime;
        timeVideo.pause(); // Standard mode pauses video on save!

        // Add record to memory
        let note = new Date().toLocaleString('th-TH');
        recordNewCycle(state.startTime, endTime, cycleTime, note);

        // Advance to next step in sequence automatically if enabled
        advanceAutoSequence();

        // Reset Action UI
        btnAction.textContent = "START CYCLE";
        btnAction.classList.remove('active-capture');
        hudStartVal.style.display = 'none';
        hudCurrentCycleVal.style.display = 'none';

        state.startTime = null;
    }
}

// Store new cycle in array and append item dynamically to Sidebar List
function recordNewCycle(start, end, duration, note) {
    const cycleRecord = {
        no: state.cycleNo,
        cycleRound: autoSequence.currentCycleRound,
        elementNo: autoSequence.currentIndex + 1,
        employee: employeeName,
        step: workStepName,
        start: parseFloat(start.toFixed(2)),
        end: parseFloat(end.toFixed(2)),
        duration: parseFloat(duration.toFixed(2)),
        note: note
    };

    state.recordedCycles.push(cycleRecord);
    state.sessionCycleCount++;
    updateAllCycleRounds();

    // เพิ่มขั้นตอนใหม่ลงใน Dropdown ตัวเลือก (หากเป็นค่าใหม่ที่ไม่เคยบันทึก)
    if (!state.uniqueSteps.includes(workStepName)) {
        state.uniqueSteps.push(workStepName);
        updateStepSelectDropdown();
    }

    // ล้างช่องป้อนชื่อขั้นตอนใหม่เพื่อเตรียมพร้อมสำหรับรอบต่อไป และล็อกให้ตรงกัน
    document.getElementById('newStepInput').value = "";
    document.getElementById('stepSelect').value = workStepName;

    // แทนที่การ Append ด้วยการ re-render รายการทั้งหมด เพื่อให้ dropdown ทุกตัวมีค่าอัปเดตและแสดงผลถูกต้อง
    renderCycleList();
    
    cycleBadgeCount.textContent = state.sessionCycleCount;
    hudRecordedText.textContent = `Recorded: ${state.sessionCycleCount} times`;

    state.cycleNo++;
}

// อัปเดตและเรนเดอร์รายการรอบเวลาที่ด้านข้าง

// ==========================================
// AUTO SEQUENCE & BATCH SELECTION STATE
// ==========================================
const autoSequence = {
    enabled: true,
    currentIndex: 0,
    currentCycleRound: 1  // นับรอบใหญ่ (Cycle Run/Loop): รอบที่ 1, รอบที่ 2, ...
};

const selectedCycleNos = new Set();
let activeQuickPopover = null;

// ปิด Quick Step Popover เมื่อคลิกภายนอก
window.addEventListener('click', (e) => {
    if (activeQuickPopover && !e.target.closest('.sidebar-step-badge') && !e.target.closest('.quick-step-popover')) {
        closeQuickStepPopover();
    }
});


// ฟังก์ชันลบขั้นตอนออกจากระบบ (และนำออกจาก Sequence)
function deleteStepFromSystem(stepToDelete) {
    if (!confirm(`คุณต้องการลบขั้นตอน "${stepToDelete}" ออกจากรายการขั้นตอนใช่หรือไม่?`)) return;

    state.uniqueSteps = state.uniqueSteps.filter(s => s !== stepToDelete);

    // ถ้าขั้นตอนที่ลบตรงกับขั้นตอนปัจจุบัน ให้สลับไปตัวแรกที่มีอยู่
    if (workStepName === stepToDelete) {
        workStepName = state.uniqueSteps.length > 0 ? state.uniqueSteps[0] : "";
        hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
    }

    autoSequence.currentIndex = Math.max(0, state.uniqueSteps.indexOf(workStepName));

    updateStepSelectDropdown();
    renderCycleList();
    renderSequenceChips();
}

function toggleAutoSequence(enabled) {
    autoSequence.enabled = enabled;
    renderSequenceChips();
}

function setSequenceStep(stepName) {
    workStepName = stepName;
    hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
    const stepSelect = document.getElementById('stepSelect');
    if (stepSelect) stepSelect.value = workStepName;

    const idx = state.uniqueSteps.indexOf(stepName);
    if (idx !== -1) {
        autoSequence.currentIndex = idx;
    }
    renderSequenceChips();
}

function advanceAutoSequence() {
    if (!autoSequence.enabled || state.uniqueSteps.length <= 1) return;

    // ตรวจสอบว่าขั้นตอนปัจจุบันอยู่ที่ตำแหน่งไหนใน uniqueSteps
    const currentIdx = state.uniqueSteps.indexOf(workStepName);
    let nextIndex = 0;
    if (currentIdx !== -1) {
        nextIndex = (currentIdx + 1) % state.uniqueSteps.length;
    }

    autoSequence.currentIndex = nextIndex;
    workStepName = state.uniqueSteps[nextIndex];
    hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);

    const stepSelect = document.getElementById('stepSelect');
    if (stepSelect) stepSelect.value = workStepName;

    renderSequenceChips();
}

// สลับลำดับขั้นตอนในระบบ (ลากเรียงลำดับใหม่)
function reorderUniqueSteps(fromIndex, toIndex) {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= state.uniqueSteps.length || toIndex >= state.uniqueSteps.length) {
        return;
    }
    const movedItem = state.uniqueSteps.splice(fromIndex, 1)[0];
    state.uniqueSteps.splice(toIndex, 0, movedItem);

    // ซิงค์ตำแหน่ง autoSequence.currentIndex ให้ตรงกับขั้นตอนปัจจุบัน
    const currentIdx = state.uniqueSteps.indexOf(workStepName);
    if (currentIdx !== -1) {
        autoSequence.currentIndex = currentIdx;
    } else if (state.uniqueSteps.length > 0) {
        autoSequence.currentIndex = 0;
    }

    // ซิงค์ Dropdown, เมทริกซ์ Excel, แถบชิป และรายการประวัติ
    updateStepSelectDropdown();
    updateAllCycleRounds();
    renderSequenceChips();
    renderCycleList();
    renderCycleMatrix();
    if (typeof updateBatchActionBar === 'function') {
        updateBatchActionBar();
    }
}

// เรนเดอร์ชิปขั้นตอนในแถบ Auto Sequence (พร้อมรองรับการลากสลับลำดับ Drag & Drop)
function renderSequenceChips() {
    const container = document.getElementById('sequenceChipsRow');
    if (!container) return;
    container.innerHTML = "";

    if (state.uniqueSteps.length === 0) {
        container.innerHTML = '<span style="font-size:12px; color:var(--text-muted);">ยังไม่มีขั้นตอน (พิมพ์เพิ่มขั้นตอนเพื่อเริ่มต้น)</span>';
        return;
    }

    // แสดง Badge รอบการผลิตปัจจุบัน (Cycle Round)
    const roundBadge = document.createElement('div');
    roundBadge.style.cssText = "background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: white; padding: 4px 10px; border-radius: 20px; font-size: 11.5px; font-weight: 700; display: flex; align-items: center; gap: 4px; box-shadow: 0 0 10px rgba(16,185,129,0.35);";
    roundBadge.innerHTML = `🏁 ชิ้นที่/รอบที่: ${autoSequence.currentCycleRound}`;
    roundBadge.title = "รอบการผลิตใหญ่ (จะเพิ่มเป็นรอบถัดไปอัตโนมัติเมื่อทำครบทุกขั้นตอน)";
    container.appendChild(roundBadge);

    state.uniqueSteps.forEach((step, idx) => {
        const isActive = (step === workStepName);
        const chip = document.createElement('div');
        chip.className = `seq-chip ${isActive ? 'active-seq' : ''}`;
        chip.setAttribute('draggable', 'true');
        chip.dataset.stepIndex = idx;
        chip.dataset.stepName = step;
        chip.title = `ลากเพื่อสลับลำดับ | คลิกเพื่อเลือก "${step}"`;

        // Drag handle (⠿)
        const dragHandle = document.createElement('span');
        dragHandle.className = 'seq-drag-handle';
        dragHandle.innerHTML = '⠿';
        dragHandle.title = 'คลิกลากเพื่อสลับลำดับขั้นตอน (Drag to reorder)';
        chip.appendChild(dragHandle);
        
        const titleSpan = document.createElement('span');
        titleSpan.textContent = `${idx + 1}. ${step}`;
        titleSpan.style.cursor = 'pointer';
        chip.appendChild(titleSpan);

        // ปุ่มแก้ไขชื่อขั้นตอน (✏️)
        const editNameBtn = document.createElement('span');
        editNameBtn.innerHTML = "✏️";
        editNameBtn.title = `แก้ไขชื่อขั้นตอน "${step}"`;
        editNameBtn.style.cssText = "margin-left: 5px; font-size: 11px; cursor: pointer; opacity: 0.7; padding: 0 2px;";
        editNameBtn.setAttribute('draggable', 'false');
        editNameBtn.onmouseover = () => editNameBtn.style.opacity = "1";
        editNameBtn.onmouseout = () => editNameBtn.style.opacity = "0.7";
        editNameBtn.onclick = (e) => {
            e.stopPropagation();
            openRenameStepModal(step);
        };
        chip.appendChild(editNameBtn);

        // ปุ่มลบขั้นตอนออกจาก Sequence (x)
        const delBtn = document.createElement('span');
        delBtn.innerHTML = "&times;";
        delBtn.title = `ลบขั้นตอน "${step}" ออกจากระบบ`;
        delBtn.style.cssText = "margin-left: 6px; font-weight: bold; cursor: pointer; opacity: 0.6; padding: 0 4px; border-radius: 4px;";
        delBtn.setAttribute('draggable', 'false');
        delBtn.onmouseover = () => delBtn.style.opacity = "1";
        delBtn.onmouseout = () => delBtn.style.opacity = "0.6";
        delBtn.onclick = (e) => {
            e.stopPropagation();
            deleteStepFromSystem(step);
        };
        chip.appendChild(delBtn);

        // คลิกเลือกขั้นตอน (ยกเว้นกดปุ่มลบหรือแก้ไข)
        chip.onclick = (e) => {
            if (e.target !== editNameBtn && e.target !== delBtn && !editNameBtn.contains(e.target) && !delBtn.contains(e.target)) {
                setSequenceStep(step);
            }
        };

        // HTML5 Drag & Drop
        chip.addEventListener('dragstart', (e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(idx));
            window._draggedStepIndex = idx;
            chip.classList.add('is-dragging');
        });

        chip.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const fromIdx = window._draggedStepIndex !== undefined ? window._draggedStepIndex : parseInt(e.dataTransfer.getData('text/plain'), 10);
            if (fromIdx !== idx) {
                chip.classList.add('drag-over');
            }
        });

        chip.addEventListener('dragleave', () => {
            chip.classList.remove('drag-over');
        });

        chip.addEventListener('drop', (e) => {
            e.preventDefault();
            chip.classList.remove('drag-over');
            const fromIdx = window._draggedStepIndex !== undefined ? window._draggedStepIndex : parseInt(e.dataTransfer.getData('text/plain'), 10);
            if (!isNaN(fromIdx) && fromIdx !== idx) {
                reorderUniqueSteps(fromIdx, idx);
            }
        });

        chip.addEventListener('dragend', () => {
            chip.classList.remove('is-dragging');
            delete window._draggedStepIndex;
            document.querySelectorAll('.seq-chip').forEach(c => c.classList.remove('drag-over'));
        });

        // Touch Drag & Drop (สำหรับหน้าจอสัมผัส / iPad / Tablet)
        let touchStartX = 0;
        let touchStartY = 0;
        let touchMoved = false;

        chip.addEventListener('touchstart', (e) => {
            const touch = e.touches[0];
            touchStartX = touch.clientX;
            touchStartY = touch.clientY;
            touchMoved = false;
            window._touchDraggedStepIndex = idx;
        }, { passive: true });

        chip.addEventListener('touchmove', (e) => {
            const touch = e.touches[0];
            const dx = Math.abs(touch.clientX - touchStartX);
            const dy = Math.abs(touch.clientY - touchStartY);
            if (dx > 8 || dy > 8) {
                touchMoved = true;
                chip.classList.add('is-dragging');
                const targetEl = document.elementFromPoint(touch.clientX, touch.clientY);
                const overChip = targetEl ? targetEl.closest('.seq-chip') : null;
                document.querySelectorAll('.seq-chip').forEach(c => {
                    if (c === overChip && c !== chip) {
                        c.classList.add('drag-over');
                    } else {
                        c.classList.remove('drag-over');
                    }
                });
            }
        }, { passive: true });

        chip.addEventListener('touchend', (e) => {
            chip.classList.remove('is-dragging');
            if (touchMoved && window._touchDraggedStepIndex !== undefined) {
                const touch = e.changedTouches[0];
                const targetEl = document.elementFromPoint(touch.clientX, touch.clientY);
                const overChip = targetEl ? targetEl.closest('.seq-chip') : null;
                if (overChip && overChip.dataset.stepIndex !== undefined) {
                    const toIdx = parseInt(overChip.dataset.stepIndex, 10);
                    if (!isNaN(toIdx) && toIdx !== window._touchDraggedStepIndex) {
                        reorderUniqueSteps(window._touchDraggedStepIndex, toIdx);
                    }
                }
            }
            delete window._touchDraggedStepIndex;
            document.querySelectorAll('.seq-chip').forEach(c => c.classList.remove('drag-over'));
        });

        container.appendChild(chip);

        // Add arrow indicator between chips except the last one
        if (idx < state.uniqueSteps.length - 1) {
            const arrow = document.createElement('span');
            arrow.style.color = 'var(--text-muted)';
            arrow.style.fontSize = '12px';
            arrow.textContent = '➔';
            container.appendChild(arrow);
        }
    });
}

// ==========================================
// QUICK STEP BADGE & POPOVER (แนวทางที่ 2)
// ==========================================
function openQuickStepPopover(cycleNo, event) {
    event.stopPropagation();
    closeQuickStepPopover();

    const badgeBtn = event.currentTarget;
    const rect = badgeBtn.getBoundingClientRect();

    const popover = document.createElement('div');
    popover.className = 'quick-step-popover';
    popover.id = 'activeQuickPopover';

    const cycle = state.recordedCycles.find(c => c.no === cycleNo);
    const currentStep = cycle ? cycle.step : "";

    state.uniqueSteps.forEach(step => {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = `quick-step-option ${step === currentStep ? 'active' : ''}`;
        opt.textContent = getStepDisplayLabel(step);
        opt.onclick = (e) => {
            e.stopPropagation();
            closeQuickStepPopover();
            changeCycleStepDirectly(cycleNo, step);
        };
        popover.appendChild(opt);
    });

    document.body.appendChild(popover);

    // คำนวณตำแหน่งแสดงผลให้พอดีหน้าจอ
    let top = rect.bottom + window.scrollY + 4;
    let left = rect.left + window.scrollX;
    if (left + 220 > window.innerWidth) {
        left = window.innerWidth - 230;
    }
    // ป้องกันป๊อปอัพล้นขอบจอด้านล่าง ให้แสดงขึ้นด้านบนแทน
    const popoverHeight = Math.min(260, state.uniqueSteps.length * 36 + 16);
    if (rect.bottom + popoverHeight > window.innerHeight && rect.top > popoverHeight) {
        top = rect.top + window.scrollY - popoverHeight - 4;
    }

    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;
    activeQuickPopover = popover;
}

function closeQuickStepPopover() {
    if (activeQuickPopover) {
        activeQuickPopover.remove();
        activeQuickPopover = null;
    }
}

function changeCycleStepDirectly(cycleNo, newStep) {
    const cycle = state.recordedCycles.find(c => c.no === cycleNo);
    if (cycle) {
        cycle.step = newStep;
        updateAllCycleRounds();
        if (currentSidebarView === 'matrix') {
            renderCycleMatrix();
        } else {
            updateCycleListLabelsInPlace(cycleNo);
        }
    }
}

// อัปเดตเฉพาะข้อความบนการ์ดเดิม เพื่อไม่ให้รายการทั้ง sidebar กระพริบ
function updateCycleListLabelsInPlace(changedCycleNo) {
    state.recordedCycles.forEach(cycle => {
        const card = cycleListContainer.querySelector(`.cycle-item[data-cycle-no="${cycle.no}"]`);
        if (!card) return;

        const roundBadge = card.querySelector('.cycle-round-badge');
        if (roundBadge) {
            roundBadge.textContent = `รอบที่ ${cycle.cycleRound || 1}`;
        }

        if (cycle.no === changedCycleNo) {
            const stepBadge = card.querySelector('.sidebar-step-badge');
            if (stepBadge) {
                stepBadge.innerHTML = `🏷️ ${escapeHtml(getStepDisplayLabel(cycle.step))} ▾`;
            }
        }
    });
}

// ==========================================
// BATCH SELECTION & EDIT (แนวทางที่ 1)
// ==========================================
function toggleCycleSelection(cycleNo, isChecked) {
    if (isChecked) {
        selectedCycleNos.add(cycleNo);
    } else {
        selectedCycleNos.delete(cycleNo);
    }
    updateBatchActionBar();
}

function toggleSelectAllCycles(isChecked) {
    selectedCycleNos.clear();
    if (isChecked) {
        state.recordedCycles.forEach(c => selectedCycleNos.add(c.no));
    }
    renderCycleList();
    updateBatchActionBar();
}

function updateBatchActionBar() {
    const bar = document.getElementById('batchActionBar');
    const countText = document.getElementById('batchCountText');
    const selectAllBox = document.getElementById('selectAllCheckbox');
    const batchSelect = document.getElementById('batchStepSelect');

    if (selectedCycleNos.size > 0) {
        bar.style.display = 'flex';
        countText.textContent = `เลือกไว้ ${selectedCycleNos.size} รายการ`;

        // Update batch options
        batchSelect.innerHTML = "";
        state.uniqueSteps.forEach(step => {
            const opt = document.createElement('option');
            opt.value = step;
            opt.textContent = getStepDisplayLabel(step);
            batchSelect.appendChild(opt);
        });

        if (selectAllBox) {
            selectAllBox.checked = (selectedCycleNos.size === state.recordedCycles.length && state.recordedCycles.length > 0);
        }
    } else {
        bar.style.display = 'none';
        if (selectAllBox) selectAllBox.checked = false;
    }
}

function applyBatchStepChange() {
    const newStep = document.getElementById('batchStepSelect').value;
    if (!newStep || selectedCycleNos.size === 0) return;

    let updatedCount = 0;
    state.recordedCycles.forEach(c => {
        if (selectedCycleNos.has(c.no)) {
            c.step = newStep;
            updatedCount++;
        }
    });

    selectedCycleNos.clear();
    updateAllCycleRounds();
    renderCycleList();
    updateBatchActionBar();
    if (currentSidebarView === 'matrix') {
        renderCycleMatrix();
    }
}

function deleteSelectedCycles() {
    if (selectedCycleNos.size === 0) return;
    if (!confirm(`คุณต้องการลบข้อมูลรอบที่เลือกทั้ง ${selectedCycleNos.size} รายการใช่หรือไม่?`)) return;

    // บันทึกลง Undo Stack
    const itemsToDelete = state.recordedCycles.filter(c => selectedCycleNos.has(c.no));
    itemsToDelete.forEach(item => {
        state.deletedCyclesHistory.push({
            item: Object.assign({}, item),
            index: state.recordedCycles.indexOf(item)
        });
    });

    const btnUndo = document.getElementById('btnUndoDelete');
    if (btnUndo) btnUndo.style.display = 'inline-block';

    state.recordedCycles = state.recordedCycles.filter(c => !selectedCycleNos.has(c.no));

    // Renumber remaining cycles
    state.recordedCycles.forEach((c, idx) => {
        c.no = idx + 1;
    });
    
    selectedCycleNos.clear();
    updateAllCycleRounds();

    state.sessionCycleCount = state.recordedCycles.length;
    state.cycleNo = state.sessionCycleCount + 1;

    renderCycleList();
    updateBatchActionBar();
    if (currentSidebarView === 'matrix') {
        renderCycleMatrix();
    }

    cycleBadgeCount.textContent = state.sessionCycleCount;
    hudRecordedText.textContent = `Recorded: ${state.sessionCycleCount} times`;
}


// ==========================================
// 1. MUTE / UNMUTE VIDEO
// ==========================================
function toggleMuteVideo() {
    timeVideo.muted = !timeVideo.muted;
    const btn = document.getElementById('btnMuteToggle');
    if (btn) {
        btn.textContent = timeVideo.muted ? "🔇" : "🔊";
        btn.style.background = timeVideo.muted ? "#ef4444" : "#334155";
    }
}

// ==========================================
// 4. CHANGE PLAYBACK SPEED (เพิ่ม - ลด ได้ถึง 5.0x)
// ==========================================
const SPEED_STEPS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0];

function changePlaybackSpeed(rate) {
    const num = parseFloat(rate) || 1.0;
    timeVideo.playbackRate = num;
    const sel = document.getElementById('speedSelect');
    if (sel) {
        let matched = false;
        for (let i = 0; i < sel.options.length; i++) {
            if (Math.abs(parseFloat(sel.options[i].value) - num) < 0.01) {
                sel.selectedIndex = i;
                matched = true;
                break;
            }
        }
        if (!matched) {
            const opt = document.createElement('option');
            opt.value = num.toFixed(2);
            opt.textContent = num.toFixed(2) + 'x';
            sel.appendChild(opt);
            sel.value = opt.value;
        }
    }
}

function stepPlaybackSpeed(direction) {
    const currentRate = timeVideo.playbackRate || 1.0;
    let closestIdx = 3; // 1.0x
    let minDiff = Infinity;
    for (let i = 0; i < SPEED_STEPS.length; i++) {
        const diff = Math.abs(SPEED_STEPS[i] - currentRate);
        if (diff < minDiff) {
            minDiff = diff;
            closestIdx = i;
        }
    }
    let targetIdx;
    if (direction > 0) {
        targetIdx = Math.min(SPEED_STEPS.length - 1, closestIdx + 1);
    } else {
        targetIdx = Math.max(0, closestIdx - 1);
    }
    changePlaybackSpeed(SPEED_STEPS[targetIdx]);
}

// ==========================================
// 2. SEEK & PREVIEW SEGMENT (จุดเริ่ม - จุดจบ)
// ==========================================
// เลื่อนวิดีโอไปยังจุดเริ่มต้นของรอบที่กำลังแก้ไข
function seekToEditStartTime() {
    const startVal = parseFloat(document.getElementById('editCycleStart').value) || 0;
    state.reviewSegment = null; // ยกเลิกลูปหยุดอัตโนมัติหากมี
    timeVideo.pause();
    timeVideo.currentTime = Math.max(0, Math.min(timeVideo.duration || 0, startVal));
    updateProgressHUD();
}

// เลื่อนวิดีโอไปยังจุดสิ้นสุดของรอบที่กำลังแก้ไข
function seekToEditEndTime() {
    const endVal = parseFloat(document.getElementById('editCycleEnd').value) || 0;
    state.reviewSegment = null; // ยกเลิกลูปหยุดอัตโนมัติหากมี
    timeVideo.pause();
    timeVideo.currentTime = Math.max(0, Math.min(timeVideo.duration || 0, endVal));
    updateProgressHUD();
}

function previewCurrentModalSegment() {
    const startVal = parseFloat(document.getElementById('editCycleStart').value) || 0;
    const endVal = parseFloat(document.getElementById('editCycleEnd').value) || 0;
    const cycleNo = parseInt(document.getElementById('editCycleNo').value) || 0;

    if (endVal <= startVal) {
        alert("เวลาสิ้นสุดต้องมากกว่าเวลาเริ่มต้นครับ");
        return;
    }

    state.reviewSegment = {
        start: startVal,
        end: endVal,
        no: cycleNo
    };

    timeVideo.currentTime = startVal;
    safePlayVideo();
    updateProgressHUD();
}

// ==========================================
// 5. RENAME WORK STEP (แก้ไขชื่อขั้นตอน)
// ==========================================
function openRenameStepModal(stepName) {
    document.getElementById('oldStepNameInput').value = stepName;
    document.getElementById('displayOldStepName').textContent = stepName;
    document.getElementById('newStepNameField').value = stepName;
    document.getElementById('renameStepModal').style.display = 'flex';
    setTimeout(() => document.getElementById('newStepNameField').focus(), 100);
}

function closeRenameStepModal() {
    document.getElementById('renameStepModal').style.display = 'none';
}

function confirmRenameStep() {
    const oldName = document.getElementById('oldStepNameInput').value;
    const newName = document.getElementById('newStepNameField').value.trim();

    if (!newName) {
        alert("กรุณากรอกชื่อขั้นตอนใหม่ครับ");
        return;
    }

    if (oldName === newName) {
        closeRenameStepModal();
        return;
    }

    // 1. เปลี่ยนใน uniqueSteps
    const idx = state.uniqueSteps.indexOf(oldName);
    if (idx !== -1) {
        state.uniqueSteps[idx] = newName;
    }

    // 2. เปลี่ยนใน recordedCycles ทั้งหมด
    state.recordedCycles.forEach(c => {
        if (c.step === oldName) {
            c.step = newName;
        }
    });

    // 3. เปลี่ยน current workStepName ถ้าตรงกัน
    if (workStepName === oldName) {
        workStepName = newName;
        hudWorkStepVal.textContent = getStepDisplayLabel(workStepName);
    }

    updateStepSelectDropdown();
    renderCycleList();
    renderSequenceChips();
    closeRenameStepModal();
}

// ฟังก์ชันคำนวณลำดับรอบ (Cycle Round) ของทุกรายการอย่างถูกต้องตามรอบการผลิตจริง
function updateAllCycleRounds() {
    state.recordedCycles.forEach(c => {
        const s = String(c.step || '').trim();
        if (s && !state.uniqueSteps.includes(s)) {
            state.uniqueSteps.push(s);
        }
    });

    let computedRound = 1;
    const seenStepsInRound = new Set();
    const firstStepName = state.uniqueSteps.length > 0 ? String(state.uniqueSteps[0]).trim() : null;

    state.recordedCycles.forEach((c, idx) => {
        if (c.manualRound) {
            c.cycleRound = c.manualRound;
            computedRound = Math.max(computedRound, c.manualRound);
            seenStepsInRound.clear();
            seenStepsInRound.add(String(c.step || '').trim());
            return;
        }

        const stepName = String(c.step || '').trim();
        let isNewRound = false;

        if (idx > 0) {
            // หากขั้นตอนนี้เคยทำไปแล้วในรอบปัจจุบัน -> แสดงว่าขึ้นชิ้นใหม่/รอบใหม่
            if (seenStepsInRound.has(stepName)) {
                isNewRound = true;
            } 
            // หรือหากวนกลับมาเจอขั้นตอนแรกของ Process Sequence (และรอบนี้มีขั้นตอนอื่นแล้ว) -> เริ่มรอบใหม่
            else if (firstStepName && stepName === firstStepName && seenStepsInRound.size > 0) {
                isNewRound = true;
            }
        }

        if (isNewRound) {
            computedRound++;
            seenStepsInRound.clear();
        }

        c.cycleRound = computedRound;
        seenStepsInRound.add(stepName);
    });

    // ซิงค์ตัวนับรอบของ autoSequence กับรายการล่าสุด
    if (state.recordedCycles.length > 0) {
        const lastCycle = state.recordedCycles[state.recordedCycles.length - 1];
        const lastStepName = String(lastCycle.step || '').trim();
        const lastUniqueStep = state.uniqueSteps.length > 0 ? String(state.uniqueSteps[state.uniqueSteps.length - 1]).trim() : null;
        if (lastUniqueStep && lastStepName === lastUniqueStep) {
            autoSequence.currentCycleRound = (lastCycle.cycleRound || 1) + 1;
        } else {
            autoSequence.currentCycleRound = lastCycle.cycleRound || 1;
        }
    } else {
        autoSequence.currentCycleRound = 1;
    }
}

// ฟังก์ชันสร้างเมทริกซ์ 2 มิติ (ขั้นตอน x ลำดับคอลัมน์การทดสอบ 1..10) เรียงต่อเนื่องกันเสมอไม่มีเว้นช่องว่าง
function buildCycleRoundMatrix() {
    updateAllCycleRounds();

    // ลำดับขั้นตอนยึดตาม state.uniqueSteps เป็นหลัก (Trim และกรองค่าว่าง)
    const orderedSteps = [...state.uniqueSteps.map(s => String(s || '').trim()).filter(Boolean)];
    state.recordedCycles.forEach(c => {
        const stepName = String(c.step || '').trim();
        if (stepName && !orderedSteps.includes(stepName)) {
            orderedSteps.push(stepName);
        }
    });

    // ป้องกันกรณี orderedSteps ว่างเปล่าแต่มีรอบเวลาที่จับได้
    if (orderedSteps.length === 0 && state.recordedCycles.length > 0) {
        orderedSteps.push(workStepName ? String(workStepName).trim() : "Step 1");
    }

    // ค้นหารอบที่มีข้อมูลจริงทั้งหมด เรียงลำดับจากน้อยไปมาก
    const distinctRounds = [...new Set(state.recordedCycles.map(c => c.cycleRound || 1))].sort((a, b) => a - b);

    // แมปแต่ละรอบให้เป็นลำดับคอลัมน์ 1, 2, 3... ติดกันเสมอ ป้องกันการเว้นช่องว่าง
    const roundToColMap = {};
    distinctRounds.forEach((r, idx) => {
        roundToColMap[r] = idx + 1;
    });

    const maxRound = Math.min(10, Math.max(1, distinctRounds.length));

    // สร้าง Matrix: stepMatrix[step][colNum] = duration (colNum 1 ถึง 10)
    const stepMatrix = {};
    orderedSteps.forEach(s => {
        stepMatrix[s] = {};
    });

    state.recordedCycles.forEach(c => {
        let stepName = String(c.step || '').trim();
        if (!stepName || !stepMatrix[stepName]) {
            stepName = orderedSteps[0] || "Step 1";
        }
        const r = c.cycleRound || 1;
        const colNum = roundToColMap[r] || r;
        if (colNum <= 10 && stepMatrix[stepName]) {
            // หากขั้นตอนเดียวกันถูกบันทึกซ้ำในรอบเดิม ให้บวกเวลารวมเข้าด้วยกัน
            stepMatrix[stepName][colNum] = (stepMatrix[stepName][colNum] || 0) + (c.duration || 0);
        }
    });

    return { orderedSteps, maxRound, stepMatrix, distinctRounds, roundToColMap };
}

function renderCycleList() {
    cycleListContainer.innerHTML = "";
    
    // คำนวณลำดับรอบ (cycleRound) ให้ทุกรายการตั้งแต่เริ่มตามรอบจริง
    updateAllCycleRounds();

    // แสดงรายการจากล่าสุดไปเก่าสุด
    for (let i = state.recordedCycles.length - 1; i >= 0; i--) {
        const c = state.recordedCycles[i];
        
        const isSelected = selectedCycleNos.has(c.no);
        const itemHtml = `
            <div class="cycle-item" data-cycle-no="${c.no}" style="${isSelected ? 'border-color: #38bdf8; background: rgba(14, 165, 233, 0.12);' : ''}">
                <label class="cycle-checkbox-wrap" title="เลือกเพื่อแก้ไขพร้อมกัน">
                    <input type="checkbox" class="cycle-checkbox" ${isSelected ? 'checked' : ''} onchange="toggleCycleSelection(${c.no}, this.checked)">
                </label>
                <div class="cycle-item-left" style="flex-grow: 1; margin-right: 10px;">
                    <div style="display: flex; gap: 6px; align-items: center; margin-bottom: 6px; flex-wrap: wrap;">
                        <span class="cycle-item-no">รายการที่ ${c.no}</span>
                        <span class="cycle-round-badge" style="background: rgba(16, 185, 129, 0.2); border: 1px solid rgba(16, 185, 129, 0.4); color: #34d399; font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 4px;" title="รอบการผลิตใหญ่">
                            รอบที่ ${c.cycleRound || 1}
                        </span>
                        <button type="button" class="sidebar-step-badge" onclick="openQuickStepPopover(${c.no}, event)" title="คลิกเพื่อเลือกหรือสลับขั้นตอน">
                            🏷️ ${escapeHtml(getStepDisplayLabel(c.step))} ▾
                        </button>
                    </div>
                    <span class="cycle-item-type">เริ่ม: ${c.start.toFixed(2)}s | จบ: ${c.end.toFixed(2)}s</span>
                    ${c.note ? `<span class="cycle-item-note" style="display:block; font-size:11px; color:var(--text-muted); margin-top:2px;">โน้ต: ${escapeHtml(c.note)}</span>` : ''}
                </div>
                <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 8px; flex-shrink: 0;">
                    <div class="cycle-item-duration">${c.duration.toFixed(2)}s</div>
                    <div style="display: flex; gap: 6px;">
                        <button class="cycle-action-btn play-item-btn" onclick="playCycleSegment(${c.no})" title="เล่นรอบนี้">▶️</button>
                        <button class="cycle-action-btn edit-btn" onclick="openEditCycleModal(${c.no})" title="แก้ไขรอบนี้">✏️</button>
                        <button class="cycle-action-btn delete-btn" onclick="deleteCycleItem(${c.no})" title="ลบรอบนี้">🗑️</button>
                    </div>
                </div>
            </div>
        `;
        cycleListContainer.insertAdjacentHTML('beforeend', itemHtml);
    }
    renderCycleMatrix();
}

let currentSidebarView = 'list';
function switchSidebarView(mode) {
    currentSidebarView = mode;
    const btnList = document.getElementById('tabBtnList');
    const btnMatrix = document.getElementById('tabBtnMatrix');
    const listContainer = document.getElementById('cycleListContainer');
    const matrixContainer = document.getElementById('cycleMatrixContainer');
    const selectAllWrap = document.getElementById('selectAllWrap');
    const batchBar = document.getElementById('batchActionBar');

    if (mode === 'matrix') {
        btnList.classList.remove('active');
        btnMatrix.classList.add('active');
        listContainer.style.display = 'none';
        matrixContainer.style.display = 'block';
        if (selectAllWrap) selectAllWrap.style.display = 'none';
        if (batchBar) batchBar.style.display = 'none';
        renderCycleMatrix();
    } else {
        btnMatrix.classList.remove('active');
        btnList.classList.add('active');
        matrixContainer.style.display = 'none';
        listContainer.style.display = 'flex';
        if (selectAllWrap) selectAllWrap.style.display = 'inline-flex';
        updateBatchActionBar();
    }
}

// ฟังก์ชันคำนวณหาค่าเวลาของแต่ละขั้นตอนสำหรับกราฟ SWCT ตามโหมดที่เลือก
function getSwctStepValues(orderedSteps, stepMatrix, maxRound, mode) {
    const result = {};
    let totalTime = 0;

    const stepStats = {};
    orderedSteps.forEach(s => {
        const validDurs = [];
        for (let r = 1; r <= maxRound; r++) {
            const v = stepMatrix[s][r];
            if (v !== undefined && v !== null) validDurs.push(v);
        }
        const minVal = validDurs.length > 0 ? Math.min(...validDurs) : 0;
        const maxVal = validDurs.length > 0 ? Math.max(...validDurs) : 0;
        const sumVal = validDurs.reduce((a, b) => a + b, 0);
        const avgVal = validDurs.length > 0 ? (sumVal / validDurs.length) : 0;
        stepStats[s] = { minVal, maxVal, avgVal, validDurs };
    });

    // คำนวณรอบที่ดีที่สุด (ผลรวมเวลาน้อยสุด) และรอบที่แย่ที่สุด
    let bestRound = 1;
    let worstRound = 1;
    let minRoundTotal = Infinity;
    let maxRoundTotal = -Infinity;

    for (let r = 1; r <= maxRound; r++) {
        let rTotal = 0;
        let count = 0;
        orderedSteps.forEach(s => {
            const v = stepMatrix[s][r];
            if (v !== undefined && v !== null) {
                rTotal += v;
                count++;
            }
        });
        const isCompleteRound = orderedSteps.length > 0 && count === orderedSteps.length;
        if (isCompleteRound && rTotal < minRoundTotal) {
            minRoundTotal = rTotal;
            bestRound = r;
        }
        if (isCompleteRound && rTotal > maxRoundTotal) {
            maxRoundTotal = rTotal;
            worstRound = r;
        }
    }

    const hasCompleteRound = Number.isFinite(minRoundTotal);

    orderedSteps.forEach(s => {
        const stats = stepStats[s];
        let val = stats.minVal;
        if (mode === 'avg') {
            val = stats.avgVal;
        } else if (mode === 'max') {
            val = stats.maxVal;
        } else if (mode === 'best_round') {
            val = hasCompleteRound ? stepMatrix[s][bestRound] : stats.minVal;
        } else if (mode === 'worst_round') {
            val = hasCompleteRound ? stepMatrix[s][worstRound] : stats.maxVal;
        } else if (mode && mode.startsWith('round_')) {
            const targetR = parseInt(mode.replace('round_', ''));
            val = (stepMatrix[s][targetR] !== undefined && stepMatrix[s][targetR] !== null) ? stepMatrix[s][targetR] : stats.minVal;
        } else {
            val = stats.minVal;
        }
        result[s] = val;
        totalTime += val;
    });

    return { stepValues: result, totalTime, bestRound, worstRound, stepStats };
}

// ฟังก์ชันคำนวณสเกลแกนเวลาสูงสุด (maxAxis) และระยะแบ่งช่อง (majorUnit) อัตโนมัติ
function calculateChartAxis(targetTime) {
    let buffer = Math.max(15, targetTime * 0.12);
    let rawMax = targetTime + buffer;
    let step = 10;
    if (rawMax > 200) step = 20;
    if (rawMax > 500) step = 50;
    if (rawMax > 1000) step = 100;

    let maxAxis = Math.ceil(rawMax / step) * step;
    maxAxis = Math.max(60, maxAxis);

    let majorUnit = 5;
    if (maxAxis > 180) majorUnit = 10;
    if (maxAxis > 400) majorUnit = 20;
    if (maxAxis > 1000) majorUnit = 50;

    return { maxAxis, majorUnit };
}

// Render Matrix Table (Excel Style: Steps x Rounds)
function renderCycleMatrix() {
    const container = document.getElementById('cycleMatrixContainer');
    if (!container) return;

    if (state.recordedCycles.length === 0) {
        container.innerHTML = `<div style="text-align:center; padding:30px 10px; color:var(--text-muted); font-size:12px;">ยังไม่มีข้อมูลรอบเวลา<br>จับเวลารอบแรกเพื่อแสดงตารางเปรียบเทียบ</div>`;
        return;
    }

    const { orderedSteps, maxRound, stepMatrix } = buildCycleRoundMatrix();
    const mode = state.swctPlotMode || 'min';
    const { stepValues, totalTime } = getSwctStepValues(orderedSteps, stepMatrix, maxRound, mode);

    let html = `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; background: rgba(15, 23, 42, 0.7); padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(56, 189, 248, 0.25);">
            <span style="font-size: 11px; font-weight: 700; color: #38bdf8;">📈 เกณฑ์ทำกราฟ SWCT:</span>
            <select id="sidebarSwctModeSelect" onchange="handleSwctPlotModeChange(this.value)" style="background: #0f172a; border: 1px solid #38bdf8; color: #38bdf8; border-radius: 6px; padding: 2px 6px; font-size: 11px; font-weight: 600; cursor: pointer;">
                <option value="min" ${mode === 'min' ? 'selected' : ''}>⚡ ต่ำสุด (Min Time)</option>
                <option value="avg" ${mode === 'avg' ? 'selected' : ''}>📊 เฉลี่ย (Average)</option>
                <option value="max" ${mode === 'max' ? 'selected' : ''}>🔴 สูงสุด (Max Time)</option>
                <option value="best_round" ${mode === 'best_round' ? 'selected' : ''}>🏆 รอบรวมน้อยสุด</option>
                <option value="worst_round" ${mode === 'worst_round' ? 'selected' : ''}>⏳ รอบรวมมากสุด</option>
            </select>
        </div>
        <table class="cycle-matrix-table">
    `;

    // Thead
    html += `<thead><tr><th style="width:24px;">#</th><th>ขั้นตอน</th>`;
    for (let r = 1; r <= maxRound; r++) {
        html += `<th style="width:38px;">${r}</th>`;
    }
    html += `<th style="width:44px; color:#94a3b8;">เฉลี่ย</th>`;
    html += `<th style="width:48px; color:#38bdf8; background:rgba(14,165,233,0.15);" title="ค่าเวลาที่จะนำไปพล็อตกราฟ SWCT ตามเกณฑ์ที่เลือก">กราฟ</th>`;
    html += `</tr></thead><tbody>`;

    const colTotals = new Array(maxRound + 1).fill(0);
    let grandAvgSum = 0;

    orderedSteps.forEach((s, idx) => {
        const validDurs = [];
        for (let r = 1; r <= maxRound; r++) {
            const val = stepMatrix[s][r];
            if (val !== undefined && val !== null) {
                validDurs.push(val);
            }
        }
        const sum = validDurs.reduce((a, b) => a + b, 0);
        const avg = validDurs.length > 0 ? (sum / validDurs.length) : null;
        if (avg !== null) grandAvgSum += avg;

        html += `<tr>`;
        html += `<td style="text-align:center; color:#94a3b8;">${idx + 1}</td>`;
        html += `<td class="col-step" title="${escapeHtml(s)}">${escapeHtml(s)}</td>`;

        for (let r = 1; r <= maxRound; r++) {
            const val = stepMatrix[s][r];
            if (val !== undefined && val !== null) {
                html += `<td>${val.toFixed(2)}</td>`;
                colTotals[r] += val;
            } else {
                html += `<td style="color:#475569;">-</td>`;
            }
        }
        html += `<td class="col-avg" style="color:#94a3b8;">${avg !== null ? avg.toFixed(2) : '-'}</td>`;
        html += `<td style="color:#38bdf8; font-weight:700; background:rgba(14,165,233,0.1); text-align:center;">${stepValues[s] !== undefined ? stepValues[s].toFixed(2) : '-'}</td>`;
        html += `</tr>`;
    });

    // Total row
    html += `<tr class="row-total">`;
    html += `<td colspan="2" style="text-align:center;">รวม (TOTAL)</td>`;
    for (let r = 1; r <= maxRound; r++) {
        html += `<td>${colTotals[r] > 0 ? colTotals[r].toFixed(2) : '-'}</td>`;
    }
    html += `<td style="color:#94a3b8;">${grandAvgSum.toFixed(2)}</td>`;
    html += `<td style="color:#34d399; font-weight:700; background:rgba(14,165,233,0.2);">${totalTime.toFixed(2)}</td>`;
    html += `</tr>`;

    html += `</tbody></table>`;
    container.innerHTML = html;
}

function openExportModal() {
    const modal = document.getElementById('exportModal');
    if (!modal) {
        exportSessionToExcel();
        return;
    }
    const select = document.getElementById('modalSwctModeSelect');
    if (select) {
        select.value = state.swctPlotMode || 'min';
    }
    updateExportModalPreview();
    modal.style.display = 'flex';
}

function closeExportModal() {
    const modal = document.getElementById('exportModal');
    if (modal) modal.style.display = 'none';
}

function handleModalSwctModeChange(mode) {
    state.swctPlotMode = mode;
    const sidebarSelect = document.getElementById('sidebarSwctModeSelect');
    if (sidebarSelect) sidebarSelect.value = mode;
    updateExportModalPreview();
    renderCycleMatrix();
}

function handleSwctPlotModeChange(mode) {
    state.swctPlotMode = mode;
    const modalSelect = document.getElementById('modalSwctModeSelect');
    if (modalSelect) modalSelect.value = mode;
    updateExportModalPreview();
    renderCycleMatrix();
}

function updateExportModalPreview() {
    const box = document.getElementById('exportPreviewBox');
    if (!box || state.recordedCycles.length === 0) return;

    const { orderedSteps, maxRound, stepMatrix } = buildCycleRoundMatrix();
    const mode = state.swctPlotMode || 'min';
    const { totalTime } = getSwctStepValues(orderedSteps, stepMatrix, maxRound, mode);
    const { maxAxis, majorUnit } = calculateChartAxis(totalTime);

    const modeLabels = {
        'min': '⚡ เวลาที่น้อยที่สุด (Min Time - ตามหลัก Lean/TPS)',
        'avg': '📊 เวลาเฉลี่ยของทุกรอบ (Average Time)',
        'max': '🔴 เวลาที่มากที่สุด (Max Time - Worst Case)',
        'best_round': '🏆 รอบที่เวลารวมน้อยที่สุด (Best Total Round)',
        'worst_round': '⏳ รอบที่เวลารวมมากที่สุด (Worst Total Round)'
    };
    const label = modeLabels[mode] || mode;

    box.innerHTML = `
        <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
            <span style="color:#475569;">เกณฑ์กราฟ:</span>
            <b style="color:#0369a1;">${label}</b>
        </div>
        <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
            <span style="color:#475569;">CYCLE TIME รวม:</span>
            <b style="color:#047857; font-size:13.5px;">${totalTime.toFixed(2)} วินาที</b>
        </div>
        <div style="display:flex; justify-content:space-between;">
            <span style="color:#475569;">สเกลแกนเวลากราฟ:</span>
            <b style="color:#b45309;">0 ถึง ${maxAxis} วินาที (ช่องละ ${majorUnit}s)</b>
        </div>
    `;
}

function confirmExportSessionToExcel() {
    closeExportModal();
    exportSessionToExcel();
}

// เมื่อเปลี่ยนขั้นตอนการทำงานของรอบที่บันทึกไปแล้วในแถบด้านข้าง
function handleSidebarStepChange(cycleNo, select) {
    const newStep = select.value;
    const cycle = state.recordedCycles.find(c => c.no === cycleNo);
    if (cycle) {
        cycle.step = newStep;
    }
}

// high-resolution ticker loop checking playback metrics & auto cycle timing
function tickHUDLoop() {
    if (document.getElementById('dashboardScreen').style.display === 'grid') {
        updateProgressHUD();

        // Live dynamic timer readout when capture is active (ป้องกันเวลาติดลบ)
        if (state.startTime !== null) {
            const elapsed = Math.max(0, timeVideo.currentTime - state.startTime);
            hudCurrentCycleVal.textContent = `CURRENT CYCLE: ${elapsed.toFixed(2)} sec`;
        }

        // ==========================================
        // TEMPLATE-BASED MASTER CYCLE RUNNER
        // ==========================================
        if (cycleTemplate.activeRunner && !timeVideo.paused) {
            processTemplateTransition(timeVideo.currentTime);
        }

        // ==========================================
        // SEGMENT REVIEW PAUSE CHECK
        // ==========================================
        const hudReviewVal = document.getElementById('hudReviewVal');
        if (state.reviewSegment) {
            hudReviewVal.style.display = 'block';
            hudReviewVal.textContent = `👁️ REVIEWING ROUND ${state.reviewSegment.no} (${state.reviewSegment.start.toFixed(2)}s - ${state.reviewSegment.end.toFixed(2)}s)`;
            
            if (!timeVideo.paused) {
                const current = timeVideo.currentTime;
                if (current >= state.reviewSegment.end) {
                    timeVideo.pause();
                    state.reviewSegment = null;
                    hudReviewVal.style.display = 'none';
                }
            }
        } else {
            hudReviewVal.style.display = 'none';
        }

        requestAnimationFrame(tickHUDLoop);
    } else {
        hudLoopRunning = false;
    }
}

// Sync progress bar and HUD time readouts
function updateProgressHUD() {
    const current = timeVideo.currentTime;
    const duration = timeVideo.duration || 0;
    
    // HUD text
    const curEl = document.getElementById('hudCurrentSec');
    const totEl = document.getElementById('hudTotalSec');
    if (curEl) curEl.textContent = current.toFixed(2);
    if (totEl) totEl.textContent = duration.toFixed(2);
    
    // Timeline progress bar
    if (duration > 0) {
        const percent = (current / duration) * 100;
        timelineProgress.style.width = `${percent}%`;
    }
}

// คัดลอกเวลาปัจจุบันของวิดีโอ (Copy Time)
function copyCurrentVideoTime(event) {
    if (event) event.stopPropagation();
    const curSec = (timeVideo.currentTime || 0).toFixed(2);
    navigator.clipboard.writeText(curSec).then(() => {
        alert(`📋 คัดลอกเวลา ${curSec} วินาที เรียบร้อย!\nนำไปกด Ctrl+V หรือ Cmd+V วางในช่องได้เลยครับ`);
    }).catch(err => {
        prompt("ก๊อปปี้ตัวเลขวินาทีนี้ได้เลยครับ:", curSec);
    });
}

// ดึงเวลาปัจจุบันของคลิปมาใส่ในช่องแก้ไขทันที (One-click Paste)
function pasteCurrentVideoTimeTo(inputId) {
    const curSec = parseFloat((timeVideo.currentTime || 0).toFixed(2));
    const input = document.getElementById(inputId);
    if (input) {
        input.value = curSec;
        calculateEditDuration();
    }
}

// Timeline Scrubbing Click event
function handleTimelineClick(event) {
    const container = document.getElementById('timelineContainer');
    const rect = container.getBoundingClientRect();
    const clickX = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const duration = timeVideo.duration;

    if (duration > 0 && rect.width > 0) {
        const scrubTime = (clickX / rect.width) * duration;
        timeVideo.currentTime = scrubTime;
        state.reviewSegment = null; // Clear review segment on scrub

        // ป้องกันปัญหาเวลาติดลบเมื่อเลื่อนย้อนหลัง
        if (state.startTime !== null && scrubTime < state.startTime) {
            state.startTime = scrubTime;
            if (hudStartVal) hudStartVal.textContent = `START: ${scrubTime.toFixed(2)} sec`;
        }

        // ปรับ Timeline UI ทันทีไม่ต้องรอเฟรมถัดไป
        const percent = (scrubTime / duration) * 100;
        document.getElementById('timelineProgress').style.width = `${percent}%`;
        const curEl = document.getElementById('hudCurrentSec');
        if (curEl) curEl.textContent = scrubTime.toFixed(2);
    }
}

// Close Session - triggers Export Settings Modal
function finishWorkstudySession() {
    timeVideo.pause();

    // หากกำลังกดจับเวลาค้างอยู่ (กด START CYCLE แต่ยังไม่ได้กด SAVE CYCLE) ให้บันทึกจบรอบให้อัตโนมัติ ป้องกันข้อมูลตกหล่น
    if (state.startTime !== null) {
        const endTime = timeVideo.currentTime;
        if (endTime > state.startTime) {
            const cycleTime = endTime - state.startTime;
            let note = new Date().toLocaleString('th-TH');
            recordNewCycle(state.startTime, endTime, cycleTime, note);
        }
        state.startTime = null;
        btnAction.textContent = "START CYCLE";
        btnAction.classList.remove('active-capture');
        hudStartVal.style.display = 'none';
        hudCurrentCycleVal.style.display = 'none';
    }

    if (state.recordedCycles.length === 0) {
        alert("ยังไม่มีข้อมูลรอบเวลาที่บันทึกไว้ในระบบ กรุณากด 'START CYCLE' (หรือเคาะ Spacebar) เพื่อจับเวลาอย่างน้อย 1 ขั้นตอนก่อนบันทึกครับ");
        return;
    }

    // Open Export Settings Modal with live preview
    openExportModal();
}

// Helper function escape XML entities
function escapeXmlForExcel(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

// Helper function to update cell in OpenXML worksheet
function updateOpenXmlCell(xml, cellRef, val, isText = false) {
    if (val === null || val === undefined || val === '') return xml;
    const escaped = escapeXmlForExcel(val);
    const regWithContent = new RegExp('(<c\\s+[^>]*?r="' + cellRef + '"[^>]*?>).*?(<\\/c>)');
    const regSelfClose = new RegExp('<c\\s+[^>]*?r="' + cellRef + '"([^>]*?)\\/>');
    
    if (regSelfClose.test(xml)) {
        return xml.replace(regSelfClose, (match, attrs) => {
            const cleanAttrs = attrs.replace(/\s*t="[^"]*"/g, '');
            if (isText) {
                return '<c r="' + cellRef + '"' + cleanAttrs + ' t="inlineStr"><is><t>' + escaped + '</t></is></c>';
            } else {
                return '<c r="' + cellRef + '"' + cleanAttrs + '><v>' + escaped + '</v></c>';
            }
        });
    } else if (regWithContent.test(xml)) {
        return xml.replace(regWithContent, (match, openTag, closeTag) => {
            let cleanOpen = openTag.replace(/\s*t="[^"]*"/g, '');
            if (isText) {
                cleanOpen = cleanOpen.replace(/>$/, ' t="inlineStr">');
                return cleanOpen + '<is><t>' + escaped + '</t></is>' + closeTag;
            } else {
                return cleanOpen + '<v>' + escaped + '</v>' + closeTag;
            }
        });
    }
    return xml;
}

// Exports all records in state.recordedCycles memory using Time.xlsx Template
async function exportSessionToExcel() {
    try {
        if (state.recordedCycles.length === 0) {
            alert("ไม่มีข้อมูลประวัติการจับเวลาที่จะบันทึก");
            return;
        }

        // 1. Build true 2D Round Matrix based on actual cycleRound
        const { orderedSteps, maxRound, stepMatrix } = buildCycleRoundMatrix();
        const MAX_EXPORT_STEPS = 17;
        if (orderedSteps.length > MAX_EXPORT_STEPS) {
            alert(`ไม่สามารถ Export ได้: แม่แบบ Excel รองรับสูงสุด ${MAX_EXPORT_STEPS} ขั้นตอน แต่ขณะนี้มี ${orderedSteps.length} ขั้นตอน\nกรุณารวม/ลบขั้นตอนให้เหลือไม่เกิน ${MAX_EXPORT_STEPS} ขั้นตอน`);
            return;
        }
        const mode = state.swctPlotMode || 'min';
        const { stepValues, totalTime, bestRound, worstRound } = getSwctStepValues(orderedSteps, stepMatrix, maxRound, mode);
        const { maxAxis, majorUnit } = calculateChartAxis(totalTime);

        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const parts = todayStr.split('-');
        const shortDateStr = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0].slice(2)}` : todayStr;
        const empName = state.recordedCycles.length > 0 ? state.recordedCycles[0].employee : (employeeName || "Employee 1");
        const reportAuthorName = getReportAuthorName();
        const vdoName = state.videoFile ? state.videoFile.name : "VDO Sewing";
        const procName = reportProcessName || vdoName.replace(/\.[^/.]+$/, "");
        const modelName = reportModelName || "RG21";
        const partName = reportPartName;
        const workerSequence = reportWorkerSequence;
        const safeName = (procName || "cycle_time").replace(/[^\wก-๙]/g, "_");
        const filename = `Time_Measurement_Sheet_${safeName}.xlsx`;

        const modeLabels = {
            'min': 'Min Time (ค่าน้อยสุด)',
            'avg': 'Average (ค่าเฉลี่ย)',
            'max': 'Max Time (ค่ามากสุด)',
            'best_round': 'Best Round (รอบรวมน้อยสุด)',
            'worst_round': 'Worst Round (รอบรวมมากสุด)'
        };
        const plotLabel = modeLabels[mode] || mode;

        // Try exporting via app_server.py backend first (uses full OpenXML engine with precomputed graph points)
        let templateLoaded = false;
        try {
            const pyPayload = {
                date: todayStr,
                process: procName,
                partName: partName,
                workerSequence: workerSequence,
                employee: empName,
                reportedBy: reportAuthorName,
                preparedBy: reportAuthorName,
                model: modelName,
                swctPlotMode: mode,
                steps: orderedSteps.map((step, sIdx) => {
                    const runs = [];
                    for (let r = 1; r <= 10; r++) {
                        const val = stepMatrix[step][r];
                        runs.push(val !== undefined && val !== null ? parseFloat(val.toFixed(2)) : null);
                    }
                    return {
                        name: step,
                        runs: runs
                    };
                }),
                rawCycles: state.recordedCycles.map((c, idx) => ({
                    no: idx + 1,
                    cycleRound: c.cycleRound || 1,
                    employee: c.employee || empName,
                    step: c.step,
                    start: c.start,
                    end: c.end,
                    duration: c.duration,
                    note: c.note || (c.cycleRound ? `รอบที่ ${c.cycleRound}` : '')
                }))
            };
            const pyResp = await fetch('/api/export_template_excel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(pyPayload)
            });
            if (pyResp.ok) {
                const blob = await pyResp.blob();
                const downloadUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = downloadUrl;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(downloadUrl);
                showModernExportSuccess(filename);
                templateLoaded = true;
                return;
            }
        } catch (srvErr) {
            console.warn("Server export attempt, fallback to in-browser JSZip:", srvErr);
        }

        // If offline or file:// protocol without server, use JSZip with Base64 Master Template or fetch
        if (!templateLoaded && typeof JSZip !== 'undefined') {
            try {
                let zip = null;
                if (typeof TIME_TEMPLATE_BASE64 !== 'undefined' && TIME_TEMPLATE_BASE64.length > 100) {
                    zip = await JSZip.loadAsync(TIME_TEMPLATE_BASE64, { base64: true });
                } else {
                    const resp = await fetch('Time.xlsx');
                    if (resp.ok) {
                        const templateArrayBuffer = await resp.arrayBuffer();
                        zip = await JSZip.loadAsync(templateArrayBuffer);
                    }
                }
                
                if (zip && zip.file('xl/worksheets/sheet1.xml') && zip.file('xl/worksheets/sheet2.xml')) {
                        const parser = new DOMParser();
                        const s1Str = await zip.file('xl/worksheets/sheet1.xml').async('string');
                        const s2Str = await zip.file('xl/worksheets/sheet2.xml').async('string');
                        const doc1 = parser.parseFromString(s1Str, 'application/xml');
                        const doc2 = parser.parseFromString(s2Str, 'application/xml');

                        function setDomCell(doc, cellRef, val, isStr, newFormula) {
                            const cList = doc.getElementsByTagName('c');
                            for (let i = 0; i < cList.length; i++) {
                                const c = cList[i];
                                if (c.getAttribute('r') === cellRef) {
                                    let fElem = c.getElementsByTagName('f')[0];
                                    if (newFormula !== undefined) {
                                        if (newFormula) {
                                            if (!fElem) {
                                                fElem = doc.createElementNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'f');
                                                c.insertBefore(fElem, c.firstChild);
                                            }
                                            fElem.removeAttribute('t');
                                            fElem.removeAttribute('ref');
                                            fElem.removeAttribute('si');
                                            fElem.textContent = newFormula;
                                        } else if (fElem) {
                                            c.removeChild(fElem);
                                            fElem = null;
                                        }
                                    }

                                    // Remove all children except fElem
                                    const children = Array.from(c.childNodes);
                                    for (let child of children) {
                                        if (child !== fElem) {
                                            c.removeChild(child);
                                        }
                                    }

                                    const valStr = (val !== null && val !== undefined) ? String(val) : '';

                                    if (fElem) {
                                        if (isStr || valStr === '') {
                                            c.setAttribute('t', 'str'); // OpenXML: formula returning string or blank MUST use t="str"
                                        } else {
                                            c.removeAttribute('t'); // Default numeric formula result is number
                                        }
                                        const vEl = doc.createElementNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'v');
                                        vEl.textContent = valStr;
                                        c.appendChild(vEl);
                                    } else {
                                        if (isStr) {
                                            c.setAttribute('t', 'inlineStr');
                                            const isEl = doc.createElementNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'is');
                                            const tEl = doc.createElementNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', 't');
                                            tEl.textContent = valStr;
                                            isEl.appendChild(tEl);
                                            c.appendChild(isEl);
                                        } else {
                                            if (valStr === '') {
                                                c.removeAttribute('t');
                                            } else {
                                                c.removeAttribute('t');
                                                const vEl = doc.createElementNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'v');
                                                vEl.textContent = valStr;
                                                c.appendChild(vEl);
                                            }
                                        }
                                    }
                                    return;
                                }
                            }
                        }

                        // Fill Headers on sheet1
                        setDomCell(doc1, 'B1', todayStr, true);
                        setDomCell(doc1, 'B2', procName, true);
                        setDomCell(doc1, 'M2', reportAuthorName, true);
                        setDomCell(doc1, 'B3', modelName, true);

                        // Fill Headers on sheet2
                        setDomCell(doc2, 'CB1', ':   ' + shortDateStr, true);
                        setDomCell(doc2, 'D2', procName, true);
                        setDomCell(doc2, 'E1', modelName, true);
                        setDomCell(doc2, 'D3', partName, true);
                        setDomCell(doc2, 'F2', workerSequence, true);
                        setDomCell(doc2, 'BU58', reportAuthorName, true);

                        // Remove the diagonal line that crosses values such as 1/6.
                        if (zip.file('xl/styles.xml')) {
                            const stylesStr = await zip.file('xl/styles.xml').async('string');
                            const stylesDoc = parser.parseFromString(stylesStr, 'application/xml');
                            const workerCell = Array.from(doc2.getElementsByTagName('c'))
                                .find(cell => cell.getAttribute('r') === 'F2');
                            const cellXfs = stylesDoc.getElementsByTagName('cellXfs')[0];
                            const styleIndex = workerCell ? Number(workerCell.getAttribute('s')) : -1;
                            if (cellXfs && Number.isInteger(styleIndex) && styleIndex >= 0) {
                                const styleNodes = cellXfs.getElementsByTagName('xf');
                                if (styleNodes[styleIndex]) {
                                    styleNodes[styleIndex].setAttribute('borderId', '12');
                                    zip.file('xl/styles.xml', new XMLSerializer().serializeToString(stylesDoc));
                                }
                            }
                        }

                        // Fill Steps
                        const colLetters = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
                        const ptsSer0 = [];
                        const ptsSer1 = [];
                        let cumTime = 0.0;
                        const colTotals = new Array(10).fill(0);
                        const colHasData = new Array(10).fill(false);
                        let totalMinSum = 0;
                        let totalMaxSum = 0;
                        let totalAvgSum = 0;

                        orderedSteps.forEach((step, sIdx) => {
                            const timeRow = 5 + sIdx;
                            const swctRow = 7 + sIdx * 2;
                            const chartIdx = sIdx * 2;

                            if (timeRow <= 33) {
                                setDomCell(doc1, 'A' + timeRow, sIdx + 1, false);
                                setDomCell(doc1, 'B' + timeRow, step, true);

                                const validDurs = [];
                                for (let r = 1; r <= 10; r++) {
                                    const dVal = stepMatrix[step][r];
                                    if (dVal !== undefined && dVal !== null) {
                                        validDurs.push(dVal);
                                        setDomCell(doc1, colLetters[r - 1] + timeRow, dVal.toFixed(2), false);
                                        colTotals[r - 1] += dVal;
                                        colHasData[r - 1] = true;
                                    } else {
                                        setDomCell(doc1, colLetters[r - 1] + timeRow, '', false);
                                    }
                                }

                                if (validDurs.length > 0) {
                                    const minVal = Math.min(...validDurs);
                                    const maxVal = Math.max(...validDurs);
                                    const flucVal = maxVal - minVal;
                                    const avgVal = validDurs.reduce((a, b) => a + b, 0) / validDurs.length;

                                    setDomCell(doc1, 'M' + timeRow, minVal.toFixed(2), false, `IF(COUNT(C${timeRow}:L${timeRow})=0,"",MIN(C${timeRow}:L${timeRow}))`);
                                    setDomCell(doc1, 'N' + timeRow, maxVal.toFixed(2), false, `IF(COUNT(C${timeRow}:L${timeRow})=0,"",MAX(C${timeRow}:L${timeRow}))`);
                                    setDomCell(doc1, 'O' + timeRow, flucVal.toFixed(2), false, `IF(OR(N${timeRow}="",M${timeRow}=""),"",N${timeRow}-M${timeRow})`);
                                    setDomCell(doc1, 'P' + timeRow, avgVal.toFixed(2), false, `IF(COUNT(C${timeRow}:L${timeRow})=0,"",AVERAGE(C${timeRow}:L${timeRow}))`);

                                    totalMinSum += minVal;
                                    totalMaxSum += maxVal;
                                    totalAvgSum += avgVal;

                                    const plotVal = stepValues[step] !== undefined ? stepValues[step] : minVal;

                                    let targetCol = 'M';
                                    if (mode === 'min') targetCol = 'M';
                                    else if (mode === 'max') targetCol = 'N';
                                    else if (mode === 'avg') targetCol = 'P';
                                    else if (mode === 'best_round') targetCol = colLetters[(bestRound || 1) - 1];
                                    else if (mode === 'worst_round') targetCol = colLetters[(worstRound || 1) - 1];
                                    else if (mode && mode.startsWith('round_')) {
                                        const rIdx = parseInt(mode.replace('round_', '')) - 1;
                                        targetCol = colLetters[rIdx] || 'C';
                                    }
                                    const swctFormula = `IF('TIME MEASUREMENT'!${targetCol}${timeRow}="","",'TIME MEASUREMENT'!${targetCol}${timeRow})`;

                                    // SWCT step name cell C{swctRow} keeps formula and stores text in <v> with t="str"
                                    setDomCell(doc2, 'C' + swctRow, step, true);
                                    setDomCell(doc2, 'G' + swctRow, plotVal.toFixed(2), false, swctFormula);

                                    ptsSer0.push({ idx: chartIdx, val: cumTime });
                                    ptsSer1.push({ idx: chartIdx, val: plotVal });

                                    setDomCell(doc2, 'EE' + swctRow, cumTime.toFixed(2), false);
                                    cumTime += plotVal;
                                } else {
                                    setDomCell(doc1, 'M' + timeRow, '', true, `IF(COUNT(C${timeRow}:L${timeRow})=0,"",MIN(C${timeRow}:L${timeRow}))`);
                                    setDomCell(doc1, 'N' + timeRow, '', true, `IF(COUNT(C${timeRow}:L${timeRow})=0,"",MAX(C${timeRow}:L${timeRow}))`);
                                    setDomCell(doc1, 'O' + timeRow, '', true, `IF(OR(N${timeRow}="",M${timeRow}=""),"",N${timeRow}-M${timeRow})`);
                                    setDomCell(doc1, 'P' + timeRow, '', true, `IF(COUNT(C${timeRow}:L${timeRow})=0,"",AVERAGE(C${timeRow}:L${timeRow}))`);

                                    setDomCell(doc2, 'C' + swctRow, step, true);
                                    setDomCell(doc2, 'G' + swctRow, '', true, `IF('TIME MEASUREMENT'!M${timeRow}="","",'TIME MEASUREMENT'!M${timeRow})`);
                                    setDomCell(doc2, 'EE' + swctRow, cumTime.toFixed(2), false);

                                    ptsSer0.push({ idx: chartIdx, val: cumTime });
                                    ptsSer1.push({ idx: chartIdx, val: 0.0 });
                                }
                            }
                        });

                        // Clear all unused step rows so they never display 0.00
                        for (let uRow = 5 + orderedSteps.length; uRow <= 33; uRow++) {
                            setDomCell(doc1, 'A' + uRow, '', true);
                            setDomCell(doc1, 'B' + uRow, '', true);
                            for (let cL of colLetters) {
                                setDomCell(doc1, cL + uRow, '', false);
                            }
                            setDomCell(doc1, 'M' + uRow, '', true, `IF(COUNT(C${uRow}:L${uRow})=0,"",MIN(C${uRow}:L${uRow}))`);
                            setDomCell(doc1, 'N' + uRow, '', true, `IF(COUNT(C${uRow}:L${uRow})=0,"",MAX(C${uRow}:L${uRow}))`);
                            setDomCell(doc1, 'O' + uRow, '', true, `IF(OR(N${uRow}="",M${uRow}=""),"",N${uRow}-M${uRow})`);
                            setDomCell(doc1, 'P' + uRow, '', true, `IF(COUNT(C${uRow}:L${uRow})=0,"",AVERAGE(C${uRow}:L${uRow}))`);
                        }

                        // Clear unused rows on Sheet 2 (SWCT)
                        for (let uSIdx = orderedSteps.length; uSIdx < 26; uSIdx++) {
                            const uSwctRow = 7 + uSIdx * 2;
                            setDomCell(doc2, 'A' + uSwctRow, '', true);
                            setDomCell(doc2, 'C' + uSwctRow, '', true);
                            setDomCell(doc2, 'G' + uSwctRow, '', true);
                            setDomCell(doc2, 'EE' + uSwctRow, '', true);
                        }

                        // Total row on Sheet 1
                        const activeColTotals = colTotals.filter((tot, idx) => colHasData[idx]);
                        for (let cIdx = 0; cIdx < 10; cIdx++) {
                            const colC = colLetters[cIdx];
                            if (colHasData[cIdx]) {
                                setDomCell(doc1, colC + '34', colTotals[cIdx].toFixed(2), false, `IF(COUNT(${colC}5:${colC}33)=0,"",SUM(${colC}5:${colC}33))`);
                            } else {
                                setDomCell(doc1, colC + '34', '', true, `IF(COUNT(${colC}5:${colC}33)=0,"",SUM(${colC}5:${colC}33))`);
                            }
                        }

                        if (activeColTotals.length > 0) {
                            const minTotal = Math.min(...activeColTotals);
                            const maxTotal = Math.max(...activeColTotals);
                            const flucTotal = maxTotal - minTotal;
                            const avgTotal = activeColTotals.reduce((a, b) => a + b, 0) / activeColTotals.length;
                            setDomCell(doc1, 'M34', minTotal.toFixed(2), false, 'IF(COUNT(C34:L34)=0,"",MIN(C34:L34))');
                            setDomCell(doc1, 'N34', maxTotal.toFixed(2), false, 'IF(COUNT(C34:L34)=0,"",MAX(C34:L34))');
                            setDomCell(doc1, 'O34', flucTotal.toFixed(2), false, 'IF(OR(N34="",M34=""),"",N34-M34)');
                            setDomCell(doc1, 'P34', avgTotal.toFixed(2), false, 'IF(COUNT(C34:L34)=0,"",AVERAGE(C34:L34))');
                        } else {
                            setDomCell(doc1, 'M34', '', true, 'IF(COUNT(C34:L34)=0,"",MIN(C34:L34))');
                            setDomCell(doc1, 'N34', '', true, 'IF(COUNT(C34:L34)=0,"",MAX(C34:L34))');
                            setDomCell(doc1, 'O34', '', true, 'IF(OR(N34="",M34=""),"",N34-M34)');
                            setDomCell(doc1, 'P34', '', true, 'IF(COUNT(C34:L34)=0,"",AVERAGE(C34:L34))');
                        }

                        // SWCT Totals
                        const totalSwct = cumTime;
                        setDomCell(doc2, 'BD2', totalSwct.toFixed(2), false);
                        setDomCell(doc2, 'G58', totalSwct.toFixed(2), false);
                        setDomCell(doc2, 'G60', totalSwct.toFixed(2), false);
                        setDomCell(doc2, 'AT2', 'CYCLE TIME (' + plotLabel + ')', true);

                        // Update chart1.xml precomputed cache & dynamic axis scale
                        if (zip.file('xl/charts/chart1.xml')) {
                            let chartXml = await zip.file('xl/charts/chart1.xml').async('string');
                            
                            function buildCacheXml(pts) {
                                const ptMap = {};
                                pts.forEach(p => { ptMap[p.idx] = p.val; });
                                let res = '<c:numCache><c:formatCode>0.00</c:formatCode><c:ptCount val="50"/>';
                                for (let i = 0; i < 50; i++) {
                                    if (ptMap[i] !== undefined) {
                                        res += `<c:pt idx="${i}"><c:v>${ptMap[i].toFixed(2)}</c:v></c:pt>`;
                                    } else if (i % 2 === 0) {
                                        res += `<c:pt idx="${i}"><c:v>0</c:v></c:pt>`;
                                    }
                                }
                                res += '</c:numCache>';
                                return res;
                            }

                            const c0 = buildCacheXml(ptsSer0);
                            const c1 = buildCacheXml(ptsSer1);

                            chartXml = chartXml.replace(/(<c:f>SWCT!\$EE\$7:\$EE\$56<\/c:f>)(?:<c:numCache>[\s\S]*?<\/c:numCache>)?/, '$1' + c0);
                            chartXml = chartXml.replace(/(<c:f>SWCT!\$G\$7:\$G\$56<\/c:f>)(?:<c:numCache>[\s\S]*?<\/c:numCache>)?/, '$1' + c1);

                            // Dynamic chart axis scaling
                            chartXml = chartXml.replace(
                                /(<(?:\w+:)?valAx>[\s\S]*?<(?:\w+:)?scaling>[\s\S]*?<(?:\w+:)?max val=\")\d+(\"\s*\/>)/,
                                (m, p1, p2) => p1 + maxAxis + p2
                            );
                            chartXml = chartXml.replace(
                                /(<(?:\w+:)?valAx>[\s\S]*?<(?:\w+:)?majorUnit val=\")\d+(\"\s*\/>)/,
                                (m, p1, p2) => p1 + majorUnit + p2
                            );

                            zip.file('xl/charts/chart1.xml', chartXml);
                        }

                        if (zip.file('xl/workbook.xml')) {
                            let wbXml = await zip.file('xl/workbook.xml').async('string');
                            if (!wbXml.includes('fullCalcOnLoad')) {
                                wbXml = wbXml.replace('<calcPr calcId="181029"/>', '<calcPr calcId="181029" fullCalcOnLoad="1"/>');
                                zip.file('xl/workbook.xml', wbXml);
                            }
                        }

                        // Populate Sheet 3: Raw Data Log
                        function escXml(str) {
                            if (str === null || str === undefined) return '';
                            return String(str)
                                .replace(/&/g, '&amp;')
                                .replace(/</g, '&lt;')
                                .replace(/>/g, '&gt;')
                                .replace(/"/g, '&quot;')
                                .replace(/'/g, '&apos;');
                        }

                        const rawRowsXml = [];
                        rawRowsXml.push('<row r="1"><c r="A1" t="inlineStr"><is><t>No.</t></is></c><c r="B1" t="inlineStr"><is><t>Employee</t></is></c><c r="C1" t="inlineStr"><is><t>Work Step</t></is></c><c r="D1" t="inlineStr"><is><t>Start Time (sec)</t></is></c><c r="E1" t="inlineStr"><is><t>End Time (sec)</t></is></c><c r="F1" t="inlineStr"><is><t>Cycle Time (sec)</t></is></c><c r="G1" t="inlineStr"><is><t>Note</t></is></c></row>');

                        state.recordedCycles.forEach((c, idx) => {
                            const r = idx + 2;
                            const cNo = idx + 1;
                            const cEmp = escXml(c.employee || empName);
                            const cStep = escXml(c.step || '');
                            const cStart = Number(c.start || 0).toFixed(2);
                            const cEnd = Number(c.end || 0).toFixed(2);
                            const cDur = Number(c.duration || 0).toFixed(2);
                            const cNote = escXml(c.note || (c.cycleRound ? `รอบที่ ${c.cycleRound}` : ''));

                            rawRowsXml.push(
                                `<row r="${r}">` +
                                `<c r="A${r}"><v>${cNo}</v></c>` +
                                `<c r="B${r}" t="inlineStr"><is><t>${cEmp}</t></is></c>` +
                                `<c r="C${r}" t="inlineStr"><is><t>${cStep}</t></is></c>` +
                                `<c r="D${r}"><v>${cStart}</v></c>` +
                                `<c r="E${r}"><v>${cEnd}</v></c>` +
                                `<c r="F${r}"><v>${cDur}</v></c>` +
                                `<c r="G${r}" t="inlineStr"><is><t>${cNote}</t></is></c>` +
                                `</row>`
                            );
                        });

                        const dimRef = `A1:G${Math.max(1, state.recordedCycles.length + 1)}`;
                        const sheet3Xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
                            '<sheetPr><outlinePr summaryBelow="1" summaryRight="1" /><pageSetUpPr /></sheetPr>' +
                            `<dimension ref="${dimRef}" />` +
                            '<sheetViews><sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1" /></sheetView></sheetViews>' +
                            '<sheetFormatPr baseColWidth="8" defaultRowHeight="15" />' +
                            '<cols>' +
                            '<col width="8" customWidth="1" min="1" max="1" />' +
                            '<col width="18" customWidth="1" min="2" max="2" />' +
                            '<col width="25" customWidth="1" min="3" max="3" />' +
                            '<col width="18" customWidth="1" min="4" max="4" />' +
                            '<col width="18" customWidth="1" min="5" max="5" />' +
                            '<col width="18" customWidth="1" min="6" max="6" />' +
                            '<col width="30" customWidth="1" min="7" max="7" />' +
                            '</cols>' +
                            `<sheetData>${rawRowsXml.join('')}</sheetData>` +
                            '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5" />' +
                            '</worksheet>';

                        zip.file('xl/worksheets/sheet3.xml', sheet3Xml);

                        // Populate Sheet 4: YAMA & chart2.xml (YAMAZUMI Chart)
                        if (zip.file('xl/worksheets/sheet4.xml')) {
                            const s4Str = await zip.file('xl/worksheets/sheet4.xml').async('string');
                            const doc4 = parser.parseFromString(s4Str, 'application/xml');

                            setDomCell(doc4, 'J2', procName, true);
                            setDomCell(doc4, 'P2', empName, true);
                            setDomCell(doc4, 'V2', shortDateStr, true);
                            setDomCell(doc4, 'H2', modelName, true);
                            setDomCell(doc4, 'Y2', reportAuthorName, true);

                            const stepPlotVals = [];
                            orderedSteps.forEach((step, sIdx) => {
                                const yRow = 5 + sIdx;
                                const swctRow = 7 + sIdx * 2;
                                const plotVal = stepValues[step] !== undefined ? stepValues[step] : 0;
                                stepPlotVals.push(plotVal);

                                if (yRow <= 21) {
                                    setDomCell(doc4, 'B' + yRow, sIdx + 1, false);
                                    setDomCell(doc4, 'C' + yRow, step, true, `IF(SWCT!C${swctRow}="","",SWCT!C${swctRow})`);
                                    setDomCell(doc4, 'H' + yRow, plotVal.toFixed(2), false, `IF(SWCT!G${swctRow}="","",SWCT!G${swctRow})`);
                                }
                            });

                            for (let uRow = 5 + orderedSteps.length; uRow <= 21; uRow++) {
                                setDomCell(doc4, 'B' + uRow, '', true);
                                setDomCell(doc4, 'C' + uRow, '', true);
                                setDomCell(doc4, 'H' + uRow, '', true);
                            }

                            if (activeColTotals.length > 0) {
                                const minTotal = Math.min(...activeColTotals);
                                const maxTotal = Math.max(...activeColTotals);
                                const flucTotal = maxTotal - minTotal;
                                const avgTotal = activeColTotals.reduce((a, b) => a + b, 0) / activeColTotals.length;
                                setDomCell(doc4, 'H22', minTotal.toFixed(2), false, "IF('TIME MEASUREMENT'!M34=\"\",\"\",'TIME MEASUREMENT'!M34)");
                                setDomCell(doc4, 'H23', maxTotal.toFixed(2), false, "IF('TIME MEASUREMENT'!N34=\"\",\"\",'TIME MEASUREMENT'!N34)");
                                setDomCell(doc4, 'H24', flucTotal.toFixed(2), false, "IF('TIME MEASUREMENT'!O34=\"\",\"\",'TIME MEASUREMENT'!O34)");
                                setDomCell(doc4, 'H25', avgTotal.toFixed(2), false, "IF('TIME MEASUREMENT'!P34=\"\",\"\",'TIME MEASUREMENT'!P34)");
                            } else {
                                setDomCell(doc4, 'H22', '', true, "IF('TIME MEASUREMENT'!M34=\"\",\"\",'TIME MEASUREMENT'!M34)");
                                setDomCell(doc4, 'H23', '', true, "IF('TIME MEASUREMENT'!N34=\"\",\"\",'TIME MEASUREMENT'!N34)");
                                setDomCell(doc4, 'H24', '', true, "IF('TIME MEASUREMENT'!O34=\"\",\"\",'TIME MEASUREMENT'!O34)");
                                setDomCell(doc4, 'H25', '', true, "IF('TIME MEASUREMENT'!P34=\"\",\"\",'TIME MEASUREMENT'!P34)");
                            }

                            function preserveWorksheetRoot(origXmlStr, doc) {
                                const origMatch = origXmlStr.match(/<worksheet[^>]*>/);
                                const origTag = origMatch ? origMatch[0] : '<worksheet>';
                                let newStr = new XMLSerializer().serializeToString(doc);
                                newStr = newStr.replace(/<\?xml[^>]*\?>\s*/, '');
                                newStr = newStr.replace(/<worksheet[^>]*>/, origTag);
                                return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + newStr;
                            }

                            zip.file('xl/worksheets/sheet4.xml', preserveWorksheetRoot(s4Str, doc4));

                            // Update chart2.xml (YAMAZUMI Stacked Column Chart)
                            if (zip.file('xl/charts/chart2.xml')) {
                                let chart2Raw = await zip.file('xl/charts/chart2.xml').async('string');
                                for (let sIdx = 0; sIdx < 16; sIdx++) {
                                    const rowNum = 5 + sIdx;
                                    const val = sIdx < stepPlotVals.length ? stepPlotVals[sIdx] : null;
                                    const pattern = new RegExp(`(<c:f>YAMA!\\$H\\$${rowNum}:\\$I\\$${rowNum}<\\/c:f>[\\s\\S]*?<c:formatCode>0\\.00<\\/c:formatCode><c:ptCount val="2"\\/>)(?:<c:pt idx="0"><c:v>[^<]*<\\/c:v><\\/c:pt>)?`);
                                    if (val !== null && val !== undefined) {
                                        chart2Raw = chart2Raw.replace(pattern, `$1<c:pt idx="0"><c:v>${val.toFixed(2)}</c:v></c:pt>`);
                                    } else {
                                        chart2Raw = chart2Raw.replace(pattern, '$1');
                                    }
                                }

                                const targetMax2 = Math.max(30.0, totalSwct * 1.15);
                                const unit2 = targetMax2 <= 60 ? 5 : (targetMax2 <= 180 ? 10 : 20);
                                const maxVal2 = Math.ceil(targetMax2 / unit2) * unit2;
                                chart2Raw = chart2Raw.replace(/(<(?:\w+:)?valAx>[\s\S]*?<(?:\w+:)?scaling>[\s\S]*?<(?:\w+:)?max val=")\d+("\s*\/>)/, `$1${maxVal2}$2`);
                                chart2Raw = chart2Raw.replace(/(<(?:\w+:)?valAx>[\s\S]*?<(?:\w+:)?majorUnit val=")\d+("\s*\/>)/, `$1${unit2}$2`);
                                zip.file('xl/charts/chart2.xml', chart2Raw);
                            }
                        }

                        function preserveSheetRoot(origXmlStr, doc) {
                            const origMatch = origXmlStr.match(/<worksheet[^>]*>/);
                            const origTag = origMatch ? origMatch[0] : '<worksheet>';
                            let newStr = new XMLSerializer().serializeToString(doc);
                            newStr = newStr.replace(/<\?xml[^>]*\?>\s*/, '');
                            newStr = newStr.replace(/<worksheet[^>]*>/, origTag);
                            return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + newStr;
                        }

                        if (zip.file('xl/workbook.xml')) {
                            let wbStr = await zip.file('xl/workbook.xml').async('string');
                            if (!wbStr.includes('fullCalcOnLoad')) {
                                wbStr = wbStr.replace(/<calcPr\b[^>]*?\/>/g, '<calcPr calcId="191029" fullCalcOnLoad="1"/>');
                                zip.file('xl/workbook.xml', wbStr);
                            }
                        }

                        zip.file('xl/worksheets/sheet1.xml', preserveSheetRoot(s1Str, doc1));
                        zip.file('xl/worksheets/sheet2.xml', preserveSheetRoot(s2Str, doc2));

                        const blob = await zip.generateAsync({
                            type: 'blob',
                            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                        });

                        const downloadUrl = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = downloadUrl;
                        a.download = filename;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(downloadUrl);

                        showModernExportSuccess(filename);
                        templateLoaded = true;
                        return;
                    }
            } catch (zipErr) {
                console.warn("In-browser JSZip export failed, falling back to SheetJS:", zipErr);
            }
        }

        // Fallback: Generate via SheetJS (Standard Form)
        let maxRunsCount = Math.min(10, Math.max(1, maxRound));

        const sheetRows = [];
        const r1 = new Array(15).fill("");
        r1[0] = "Date";
        r1[1] = todayStr;
        r1[2] = "Time Measurement Sheet\nตารางบันทึกการจับเวลา";
        r1[12] = "REPORTED BY";
        sheetRows.push(r1);

        const r2 = new Array(15).fill("");
        r2[0] = "Process";
        r2[1] = procName;
        r2[12] = reportAuthorName;
        sheetRows.push(r2);

        const r3 = new Array(15).fill("");
        r3[0] = "Model";
        r3[1] = modelName;
        sheetRows.push(r3);

        const r4 = ["Seq.", "Job Element"];
        for (let i = 1; i <= maxRunsCount; i++) {
            r4.push(String(i));
        }
        r4.push("Min", "Max", "Fluctuation", "Average");
        sheetRows.push(r4);

        const colTotals = new Array(maxRunsCount).fill(0);
        let totalMinSum = 0;
        let totalMaxSum = 0;
        let totalAvgSum = 0;

        orderedSteps.forEach((step, sIdx) => {
            const row = [sIdx + 1, step];

            const validDurs = [];
            for (let i = 0; i < maxRunsCount; i++) {
                const rNum = i + 1;
                const val = stepMatrix[step][rNum];
                if (val !== undefined && val !== null) {
                    validDurs.push(val);
                    row.push(val);
                    colTotals[i] += val;
                } else {
                    row.push("");
                }
            }

            let minVal = validDurs.length > 0 ? Math.min(...validDurs) : 0;
            let maxVal = validDurs.length > 0 ? Math.max(...validDurs) : 0;
            let sumVal = validDurs.reduce((a, b) => a + b, 0);
            let avgVal = validDurs.length > 0 ? parseFloat((sumVal / validDurs.length).toFixed(2)) : 0;
            let flucVal = parseFloat((maxVal - minVal).toFixed(2));

            row.push(minVal, maxVal, flucVal, avgVal);
            totalMinSum += minVal;
            totalMaxSum += maxVal;
            totalAvgSum += avgVal;
            sheetRows.push(row);
        });

        const totalRow = ["", "TOTAL"];
        for (let i = 0; i < maxRunsCount; i++) {
            totalRow.push(parseFloat(colTotals[i].toFixed(2)));
        }
        totalRow.push(
            parseFloat(totalMinSum.toFixed(2)),
            parseFloat(totalMaxSum.toFixed(2)),
            parseFloat((totalMaxSum - totalMinSum).toFixed(2)),
            parseFloat(totalAvgSum.toFixed(2))
        );
        sheetRows.push(totalRow);
        sheetRows.push([]);
        sheetRows.push(["SET UP TIME", "", "", "Sec.", "", "LOT SIZE SET UP", "", "", "", "", "", "", "Pcs."]);
        sheetRows.push(["PERIODIC WORK TIME", "", "", "Sec.", "", "LOT SIZE PERIODIC WORK", "", "", "", "", "", "", "Pcs."]);

        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet(sheetRows);
        ws['!cols'] = [{ wch: 6 }, { wch: 28 }, ...new Array(maxRunsCount).fill({ wch: 9 }), { wch: 10 }, { wch: 10 }, { wch: 13 }, { wch: 12 }];
        XLSX.utils.book_append_sheet(wb, ws, "TIME MEASUREMENT");

        // Add SWCT Sheet
        const swctRows = [
            ["LINE :", "", "", "", modelName, "ลำดับคนทำงาน", "", "Standardized Work Combination Table\nตารางงานมาตรฐานผสม", "", "", "TAKT TIME", ":", "", "Sec./Pc.", "DATE", `: ${shortDateStr}`],
            ["PROCESS NAME :", "", "", procName, "", workerSequence, "", "", "", "", `CYCLE TIME (${plotLabel})`, parseFloat(totalTime.toFixed(2)), "", "Sec./Pc.", "REQUIRE", ":"],
            ["PART NAME :", "", "", partName, "", "", "", "", "", "", "", "", "", "", "", ""],
            ["No.", "SYMBOL", "รายละเอียดขั้นตอนการทำงาน", "", "", "หมายเลข", "เวลางาน", "", "", "ภาพแสดงงานรวม (วินาที)"],
            ["", "", "", "", "", "เครื่องจักร", "คน", "เครื่อง", "เดิน"]
        ];
        orderedSteps.forEach((step, sIdx) => {
            const plotVal = stepValues[step] !== undefined ? stepValues[step] : 0;
            swctRows.push([sIdx + 1, "", step, "", "", "", parseFloat(plotVal.toFixed(2)), "", ""]);
            swctRows.push([]);
        });
        swctRows.push(["", "", "", "", "", "", parseFloat(totalTime.toFixed(2)), "", ""]);
        const wsSwct = XLSX.utils.aoa_to_sheet(swctRows);
        XLSX.utils.book_append_sheet(wb, wsSwct, "SWCT");

        // Add Raw Data Log Sheet to SheetJS export
        const rawLogRows = [
            ["No.", "Employee", "Work Step", "Start Time (sec)", "End Time (sec)", "Cycle Time (sec)", "Note"]
        ];
        state.recordedCycles.forEach((c, idx) => {
            rawLogRows.push([
                idx + 1,
                c.employee || empName,
                c.step || "",
                c.start !== undefined ? Number(c.start).toFixed(2) : "",
                c.end !== undefined ? Number(c.end).toFixed(2) : "",
                c.duration !== undefined ? Number(c.duration).toFixed(2) : "",
                c.note || (c.cycleRound ? `รอบที่ ${c.cycleRound}` : "")
            ]);
        });
        const wsRaw = XLSX.utils.aoa_to_sheet(rawLogRows);
        XLSX.utils.book_append_sheet(wb, wsRaw, "Raw Data Log");

        // Add YAMA Sheet to SheetJS export
        const yamaRows = [
            ["YAMAZUMI CHART", "", "", "", "", "", "", "LINE", "", "PROCESS", "", "", "", "", "", "MAN", "", "", "BEFORE KAIZEN", "", "", "DATE", "", "", "PREPARED"],
            ["", "", "", "", "", "", "", modelName, "", procName, "", "", "", "", "", empName, "", "", "AFTER", "", "", shortDateStr, "", "", reportAuthorName],
            [],
            ["NO", "", "ELEMENT", "", "", "", "", "TIME (sec.)", "", "", "", "", "", "", "", "", "", "", "", "", "FIND OUT PROBLEM"],
            ["CYCLE TIME"]
        ];
        orderedSteps.forEach((step, sIdx) => {
            const plotVal = stepValues[step] !== undefined ? stepValues[step] : 0;
            yamaRows.push(["", sIdx + 1, step, "", "", "", "", parseFloat(plotVal.toFixed(2))]);
        });
        const wsYama = XLSX.utils.aoa_to_sheet(yamaRows);
        XLSX.utils.book_append_sheet(wb, wsYama, "YAMA");

        XLSX.writeFile(wb, filename);
        showModernExportSuccess(filename);
    } catch (err) {
        console.error("Export Excel Error:", err);
        alert("เกิดข้อผิดพลาดในการส่งออกไฟล์ Excel: " + err.message);
    }
}

// Modern Export Success Modal Handlers
function showModernExportSuccess(filename) {
    const modal = document.getElementById('exportSuccessModal');
    const nameEl = document.getElementById('exportSuccessFileName');
    if (nameEl) {
        nameEl.textContent = filename || 'Time_Measurement_Sheet.xlsx';
        nameEl.title = filename || '';
    }
    if (modal) {
        modal.style.display = 'flex';
        const okBtn = document.getElementById('btnExportSuccessOk');
        if (okBtn) {
            setTimeout(() => okBtn.focus(), 50);
        }
    }
}

function closeExportSuccessModal() {
    const modal = document.getElementById('exportSuccessModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// Un-saved Confirmation Discard Modals
function openDiscardModal() {
    timeVideo.pause();
    document.getElementById('discardModal').style.display = 'flex';
}

function closeDiscardModal() {
    document.getElementById('discardModal').style.display = 'none';
}

function confirmDiscardSession() {
    if (state.videoUrl && state.videoUrl.startsWith('blob:')) {
        URL.revokeObjectURL(state.videoUrl);
    }
    state.videoUrl = null;
    location.reload(); // Reloads page back to Setup Screen without saving!
}

// ==========================================
// EDIT & DELETE CYCLE FUNCTIONS & HOME BUTTON
// ==========================================
function playCycleSegment(cycleNo) {
    const cycle = state.recordedCycles.find(c => c.no === cycleNo);
    if (!cycle) return;
    
    // Set review boundaries
    state.reviewSegment = {
        start: cycle.start,
        end: cycle.end,
        no: cycle.no
    };
    
    // Seek and play safely
    timeVideo.currentTime = cycle.start;
    safePlayVideo();
    
    updateProgressHUD();
}

function deleteCycleItem(cycleNo) {
    const cycleIndex = state.recordedCycles.findIndex(c => c.no === cycleNo);
    if (cycleIndex === -1) return;
    const cycleToDelete = state.recordedCycles[cycleIndex];

    if (!confirm(`คุณต้องการลบข้อมูลรอบที่ ${cycleNo} (${cycleToDelete.step}) ใช่หรือไม่?`)) {
        return;
    }
    
    // บันทึกลง Undo Stack เพื่อให้กู้คืนได้
    state.deletedCyclesHistory.push({
        item: Object.assign({}, cycleToDelete),
        index: cycleIndex
    });
    const btnUndo = document.getElementById('btnUndoDelete');
    if (btnUndo) btnUndo.style.display = 'inline-block';

    selectedCycleNos.delete(cycleNo);
    state.recordedCycles = state.recordedCycles.filter(c => c.no !== cycleNo);
    
    // Renumber remaining cycles
    state.recordedCycles.forEach((c, idx) => {
        c.no = idx + 1;
    });
    
    updateAllCycleRounds();
    
    state.sessionCycleCount = state.recordedCycles.length;
    state.cycleNo = state.sessionCycleCount + 1;
    
    renderCycleList();
    updateBatchActionBar();
    if (currentSidebarView === 'matrix') {
        renderCycleMatrix();
    }
    
    cycleBadgeCount.textContent = state.sessionCycleCount;
    hudRecordedText.textContent = `Recorded: ${state.sessionCycleCount} times`;
}

// ฟังก์ชันกู้คืนรอบเวลาที่เพิ่งลบไป (Undo)
function undoDeleteCycle() {
    if (!state.deletedCyclesHistory || state.deletedCyclesHistory.length === 0) return;
    const restored = state.deletedCyclesHistory.pop();
    if (!restored) return;

    const insertIdx = Math.min(restored.index, state.recordedCycles.length);
    state.recordedCycles.splice(insertIdx, 0, restored.item);

    // Renumber all cycles
    state.recordedCycles.forEach((c, idx) => {
        c.no = idx + 1;
    });
    
    updateAllCycleRounds();

    state.sessionCycleCount = state.recordedCycles.length;
    state.cycleNo = state.sessionCycleCount + 1;

    renderCycleList();
    updateBatchActionBar();
    if (currentSidebarView === 'matrix') {
        renderCycleMatrix();
    }

    cycleBadgeCount.textContent = state.sessionCycleCount;
    hudRecordedText.textContent = `Recorded: ${state.sessionCycleCount} times`;

    const btnUndo = document.getElementById('btnUndoDelete');
    if (btnUndo && state.deletedCyclesHistory.length === 0) {
        btnUndo.style.display = 'none';
    }
}

function openEditCycleModal(cycleNo) {
    timeVideo.pause();
    const cycle = state.recordedCycles.find(c => c.no === cycleNo);
    if (!cycle) return;
    
    document.getElementById('editCycleNo').value = cycleNo;
    
    const stepSelect = document.getElementById('editCycleStepSelect');
    stepSelect.innerHTML = "";
    state.uniqueSteps.forEach(step => {
        const opt = document.createElement('option');
        opt.value = step;
        opt.textContent = getStepDisplayLabel(step);
        if (step === cycle.step) opt.selected = true;
        stepSelect.appendChild(opt);
    });
    
    document.getElementById('editCycleStart').value = cycle.start;
    document.getElementById('editCycleEnd').value = cycle.end;
    document.getElementById('editCycleDuration').value = cycle.duration;
    document.getElementById('editCycleRound').value = cycle.cycleRound || 1;
    document.getElementById('editCycleNote').value = cycle.note || "";
    
    document.getElementById('editCycleModal').style.display = 'flex';
}

function calculateEditDuration() {
    const startVal = parseFloat(document.getElementById('editCycleStart').value) || 0;
    const endVal = parseFloat(document.getElementById('editCycleEnd').value) || 0;
    const duration = Math.max(0, endVal - startVal);
    document.getElementById('editCycleDuration').value = duration.toFixed(2);
}

function closeEditCycleModal() {
    document.getElementById('editCycleModal').style.display = 'none';
}

function saveCycleEdit() {
    const cycleNo = parseInt(document.getElementById('editCycleNo').value);
    const cycle = state.recordedCycles.find(c => c.no === cycleNo);
    if (!cycle) return;
    
    const startVal = parseFloat(document.getElementById('editCycleStart').value);
    const endVal = parseFloat(document.getElementById('editCycleEnd').value);
    const stepVal = document.getElementById('editCycleStepSelect').value;
    const roundVal = parseInt(document.getElementById('editCycleRound').value);
    const noteVal = document.getElementById('editCycleNote').value.trim();
    
    // ตรวจสอบความถูกต้องของค่าที่แก้ไข
    if (isNaN(startVal) || isNaN(endVal)) {
        alert("กรุณากรอกเวลาเริ่มต้นและสิ้นสุดเป็นตัวเลขที่ถูกต้อง");
        return;
    }
    if (startVal < 0) {
        alert("เวลาเริ่มต้นต้องไม่น้อยกว่า 0 วินาที");
        return;
    }
    if (endVal <= startVal) {
        alert(`เวลาสิ้นสุด (${endVal.toFixed(2)}s) ต้องมากกว่าเวลาเริ่มต้น (${startVal.toFixed(2)}s)!`);
        return;
    }
    if (timeVideo.duration && endVal > timeVideo.duration) {
        alert(`เวลาสิ้นสุดต้องไม่เกินความยาววิดีโอ (${timeVideo.duration.toFixed(2)} วินาที)`);
        return;
    }

    cycle.start = parseFloat(startVal.toFixed(2));
    cycle.end = parseFloat(endVal.toFixed(2));
    cycle.duration = parseFloat((endVal - startVal).toFixed(2));
    cycle.step = stepVal;
    if (!isNaN(roundVal) && roundVal >= 1 && roundVal <= 10) {
        cycle.manualRound = roundVal;
        cycle.cycleRound = roundVal;
    }
    cycle.note = noteVal;
    
    updateAllCycleRounds();
    closeEditCycleModal();
    renderCycleList();
    if (currentSidebarView === 'matrix') {
        renderCycleMatrix();
    }
}

function handleHomeButtonClick() {
    timeVideo.pause();
    if (state.recordedCycles.length > 0) {
        openDiscardModal();
    } else {
        if (state.videoUrl && state.videoUrl.startsWith('blob:')) {
            URL.revokeObjectURL(state.videoUrl);
        }
        state.videoUrl = null;
        location.reload();
    }
}

function seekToStart() {
    timeVideo.currentTime = 0.01; // Tiny offset to draw first frame cleanly
    updateProgressHUD();
}

function handleImportExcel(input) {
    if (!input.files || !input.files[0]) return;
    const file = input.files[0];
    
    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            
            let importedCycles = [];
            const uniqueStepsSet = new Set();

            if (workbook.SheetNames.includes("Raw Data Log")) {
                const worksheet = workbook.Sheets["Raw Data Log"];
                const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
                for (let i = 1; i < jsonData.length; i++) {
                    const row = jsonData[i];
                    if (!row || row.length < 6) continue;
                    
                    const cNo = parseInt(row[0]) || (importedCycles.length + 1);
                    const cEmployee = String(row[1] || "").trim();
                    const cStep = String(row[2] || "").trim();
                    const cStart = parseFloat(row[3]);
                    const cEnd = parseFloat(row[4]);
                    const cDuration = parseFloat(row[5]);
                    const cNote = String(row[6] || "").trim();
                    const roundMatch = cNote.match(/รอบที่\s*(\d+)/);
                    const cRound = roundMatch ? parseInt(roundMatch[1], 10) : null;
                    
                    if (isNaN(cStart) || isNaN(cEnd) || isNaN(cDuration)) continue;
                    if (cStart < 0 || cEnd < cStart) continue;
                    
                    importedCycles.push({
                        no: cNo,
                        employee: cEmployee || "Employee 1",
                        step: cStep || "Assembly",
                        start: cStart,
                        end: cEnd,
                        duration: cDuration,
                        note: cNote,
                        ...(cRound && cRound >= 1 && cRound <= 10 ? { cycleRound: cRound, manualRound: cRound } : {})
                    });
                    
                    if (cStep) {
                        uniqueStepsSet.add(cStep);
                    }
                }
            } else if (workbook.SheetNames.includes("TIME MEASUREMENT")) {
                // Fallback: ดึงข้อมูลจากชีท TIME MEASUREMENT
                const worksheet = workbook.Sheets["TIME MEASUREMENT"];
                const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
                const empFromHeader = (jsonData[1] && jsonData[1][12]) ? String(jsonData[1][12]).trim() : "Employee 1";
                let synthNo = 1;
                let simTime = 0.0;
                for (let i = 4; i < Math.min(jsonData.length, 33); i++) {
                    const row = jsonData[i];
                    if (!row || !row[1]) continue;
                    const stepName = String(row[1]).trim();
                    if (!stepName || stepName === "TOTAL") continue;
                    uniqueStepsSet.add(stepName);
                    for (let c = 2; c <= 11; c++) {
                        const dur = parseFloat(row[c]);
                        if (!isNaN(dur) && dur > 0) {
                            const rNum = c - 1;
                            importedCycles.push({
                                no: synthNo++,
                                cycleRound: rNum,
                                employee: empFromHeader,
                                step: stepName,
                                start: parseFloat(simTime.toFixed(2)),
                                end: parseFloat((simTime + dur).toFixed(2)),
                                duration: parseFloat(dur.toFixed(2)),
                                note: `รอบที่ ${rNum}`
                            });
                            simTime += dur;
                        }
                    }
                }
            } else {
                alert(`ไฟล์ที่อัปโหลดไม่รองรับ! ต้องมีแผ่นงาน "Raw Data Log" หรือ "TIME MEASUREMENT"`);
                input.value = "";
                return;
            }
            
            if (importedCycles.length === 0) {
                alert("ไม่พบข้อมูลบันทึกเวลาที่ถูกต้องในไฟล์!");
                input.value = "";
                return;
            }
            
            // Stage the imported data
            state.importedCyclesFromExcel = importedCycles;
            state.importedUniqueSteps = Array.from(uniqueStepsSet);
            
            // Update UI status
            const excelDummy = document.getElementById('excelDummy');
            const excelNameText = document.getElementById('excelNameText');
            excelNameText.textContent = file.name;
            excelDummy.classList.add('has-file');
            
            // Auto populate employee/workstep on setup screen from the first record
            document.getElementById('employeeInput').value = importedCycles[0].employee;
            document.getElementById('workStepInput').value = importedCycles[0].step;
            
            alert(`นำเข้าข้อมูลสำเร็จ! โหลดข้อมูลได้ ${importedCycles.length} รอบเวลา`);
        } catch (err) {
            alert(`เกิดข้อผิดพลาดในการอ่านไฟล์ Excel: ${err.message}`);
            input.value = "";
        }
    };
    reader.readAsArrayBuffer(file);
}

// ==========================================
// KEYBOARD SHORTCUT EVENT HANDLERS
// ==========================================
window.addEventListener('keydown', (e) => {
    // Dismiss Export Success Modal on Escape or Enter
    const exportSuccessModal = document.getElementById('exportSuccessModal');
    if (exportSuccessModal && exportSuccessModal.style.display === 'flex') {
        if (e.key === 'Escape' || e.key === 'Enter') {
            e.preventDefault();
            closeExportSuccessModal();
            return;
        }
    }

    // Only capture shortcuts when the dashboard is visible and inputs are not focused
    if (document.getElementById('dashboardScreen').style.display === 'grid') {
        // Ignore keys when typing in inputs/selects
        const activeTag = document.activeElement.tagName.toLowerCase();
        if (activeTag === 'input' || activeTag === 'select' || activeTag === 'textarea') {
            return;
        }

        const key = e.key.toLowerCase();
        
        // 1. Spacebar -> Start / Save Cycle (Prevent default page scrolling)
        if (e.key === ' ' || e.code === 'Space') {
            e.preventDefault();
            triggerSessionCapture();
        }
        
        // 2. แป้น P -> Pause / Play
        else if (key === 'p') {
            e.preventDefault();
            togglePlayPause();
        }
        
        // 3. แป้น Q -> Done / Save session
        else if (key === 'q') {
            e.preventDefault();
            finishWorkstudySession();
        }

        // 4. แป้น R -> Seek back to start (00:00)
        else if (key === 'r') {
            e.preventDefault();
            seekToStart();
        }

        // 5. ปรับความเร็วผ่านคีย์บอร์ด: [ หรือ - ลดความเร็ว, ] หรือ + เพิ่มความเร็ว (ได้ถึง 5.0x)
        else if (e.key === '[' || e.key === '-') {
            e.preventDefault();
            stepPlaybackSpeed(-1);
        }
        else if (e.key === ']' || e.key === '=' || e.key === '+') {
            e.preventDefault();
            stepPlaybackSpeed(1);
        }

        // 6. ลูกศร ซ้าย/ขวา -> เลื่อนวิดีโอทีละเฟรม (0.05s) หรือกด Shift ค้างเพื่อก้าวทีละ 1 วินาที
        else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            if (!timeVideo.paused) timeVideo.pause();
            const step = e.shiftKey ? 1.0 : 0.05;
            timeVideo.currentTime = Math.max(0, timeVideo.currentTime - step);
        }
        else if (e.key === 'ArrowRight') {
            e.preventDefault();
            if (!timeVideo.paused) timeVideo.pause();
            const step = e.shiftKey ? 1.0 : 0.05;
            timeVideo.currentTime = Math.min(timeVideo.duration || 0, timeVideo.currentTime + step);
        }
    }
});

import { auth, db, googleProvider, signInWithGoogle, logout, getUserId, getUserInfo, currentUser, setRenderAppCallback } from './auth.js';
import { collection, doc, setDoc, getDoc, onSnapshot, updateDoc, deleteDoc, query, where, getDocs, runTransaction } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

// ===== Global State =====
const state = {
    currentPage: 'home',  // 초기 페이지: 홈 (로그인 강제 안함)
    currentRoom: null,
    currentUser: null,
    gameSettings: null,
    roomData: null,
    unsubscribe: null,
    isRoomCreator: false,
    pendingTeamChanges: null,  // 팀 배치 임시 저장
    pendingStrategy: null      // 먹이사슬 임시 저장
};

const TEAM_COLORS = {
    red: { name: '빨강', hex: '#ef4444', kr: '빨강' },
    blue: { name: '파랑', hex: '#3b82f6', kr: '파랑' },
    yellow: { name: '노랑', hex: '#eab308', kr: '노랑' },
    green: { name: '초록', hex: '#22c55e', kr: '초록' },
    purple: { name: '보라', hex: '#a855f7', kr: '보라' }
};
const colorKeys = Object.keys(TEAM_COLORS);

let gameHints = [];

// ===== Local Storage Functions =====
function saveGameSession() {
    if (state.currentRoom && state.currentUser) {
        const sessionData = {
            roomId: state.currentRoom,
            userId: state.currentUser.userId,
            nickname: state.currentUser.nickname,
            timestamp: Date.now()
        };
        localStorage.setItem('gameSession', JSON.stringify(sessionData));
    }
}

// Ensure admin buttons with data-action get proper listeners even if overlays exist.
function ensureAdminButtonsWork() {
    try {
        const btns = Array.from(document.querySelectorAll('[data-action]'));
        console.debug('ensureAdminButtonsWork: found', btns.length, 'buttons');
        btns.forEach(btn => {
            if (btn.__adminBound) return;
            const act = btn.dataset.action;
            const exists = act && typeof window[act] === 'function';
            console.debug('binding admin button', act, 'handlerExists=', exists);

            const handler = (e) => {
                try {
                    e.stopPropagation();
                } catch (err) {}
                console.log('admin button clicked (handler):', act);
                if (act && typeof window[act] === 'function') {
                    window[act]();
                } else {
                    console.warn('No handler for action', act);
                }
            };

            // capture and bubble phase listeners + touchstart fallback
            btn.addEventListener('click', handler, { capture: true });
            btn.addEventListener('click', handler, { capture: false });
            btn.addEventListener('touchstart', (e) => { e.preventDefault(); handler(e); }, { passive: false });

            // Fallback: set onclick property (old-style) so inline limitations won't block
            try { btn.onclick = function(e) { handler(e); }; } catch (err) {}

            // ensure not disabled and visually show active
            try { btn.disabled = false; } catch (err) {}
            btn.addEventListener('mousedown', () => btn.classList.add('admin-pressed'));
            btn.addEventListener('mouseup', () => btn.classList.remove('admin-pressed'));

            btn.__adminBound = true;
        });
    } catch (e) {
        console.error('ensureAdminButtonsWork error', e);
    }
}

// MutationObserver: attach listeners to future admin buttons when they are added to DOM
const adminBtnObserver = new MutationObserver(() => ensureAdminButtonsWork());
adminBtnObserver.observe(document.body, { childList: true, subtree: true });

// initial pass
setTimeout(ensureAdminButtonsWork, 200);

function loadGameSession() {
    const sessionStr = localStorage.getItem('gameSession');
    if (sessionStr) {
        try {
            const session = JSON.parse(sessionStr);
            // 세션 유효성 체크 (1시간 이내면 유효)
            if (Date.now() - session.timestamp < 60 * 60 * 1000) {
                // 같은 room에서만 세션 복구 (다른 room이면 세션 무효화)
                if (session.roomId === state.currentRoom) {
                    return session;
                } else {
                    // 다른 room ID라면 세션 초기화
                    clearGameSession();
                    return null;
                }
            } else {
                clearGameSession();
            }
        } catch (e) {
            console.error('Error parsing session:', e);
            clearGameSession();
        }
    }
    return null;
}

function clearGameSession() {
    localStorage.removeItem('gameSession');
}

// ===== Pending strategy local persistence (for non-admin users) =====
function pendingStrategyStorageKey(roomId) {
    return `pendingStrategy:${roomId}`;
}

function savePendingStrategyToLocal() {
    if (!state.currentRoom || !state.pendingStrategy) return;
    try {
        localStorage.setItem(pendingStrategyStorageKey(state.currentRoom), JSON.stringify(state.pendingStrategy));
    } catch (e) {
        console.warn('Failed to save pendingStrategy to localStorage', e);
    }
}

function loadPendingStrategyFromLocal() {
    if (!state.currentRoom) return null;
    try {
        const raw = localStorage.getItem(pendingStrategyStorageKey(state.currentRoom));
        if (!raw) return null;
        return JSON.parse(raw);
    } catch (e) {
        console.warn('Failed to load pendingStrategy from localStorage', e);
        return null;
    }
}

function clearPendingStrategyLocal() {
    if (!state.currentRoom) return;
    try {
        localStorage.removeItem(pendingStrategyStorageKey(state.currentRoom));
    } catch (e) {
        console.warn('Failed to clear pendingStrategy from localStorage', e);
    }
}

// ===== Main Render =====
function renderApp() {
    const app = document.getElementById('app');
    
    // 게임 생성/관리 페이지만 로그인 필수
    const userInfo = getUserInfo();
    
    if (!userInfo && (state.currentPage === 'create' || state.currentPage === 'manage' || state.currentPage === 'myGames')) {
        // 로그인하지 않았고, 게임 생성/관리/내게임 페이지인 경우 로그인 페이지 표시
        renderLoginPage();
        return;
    }

    switch (state.currentPage) {
        case 'login':
            renderLoginPage();
            break;
        case 'home':
            renderHomePage();
            break;
        case 'create':
            renderCreatePage();
            break;
        case 'manage':
            renderManagePage();
            break;
        case 'myGames':
            renderMyGamesPage();
            break;
        case 'gateway':
            renderGatewayPage();
            break;
        case 'game':
            renderGamePage();
            break;
    }
}

// ===== Login Page =====
function renderLoginPage() {
    const app = document.getElementById('app');
    app.innerHTML = `
        <div class="login-container">
            <h1 class="login-title">🎮 꼬리잡기</h1>
            <p class="login-subtitle">THE COLOR</p>
            <p style="color: var(--text-sub); text-align: center; margin-bottom: 20px; font-size: 0.9rem;">
                게임을 생성하거나 관리하려면 로그인이 필요합니다.
            </p>
            <button class="google-login-btn" onclick="window.handleGoogleLogin()">
                🔐 Google로 로그인
            </button>
            <button onclick="window.goHome()" style="margin-top: 20px; width: 100%; padding: 12px; background: #64748b;">
                로그인 없이 계속
            </button>
        </div>
    `;
}

// ===== Home Page =====
function renderHomePage() {
    const app = document.getElementById('app');
    const userInfo = getUserInfo();
    
    let headerSection = '';
    let createGameButton = '';
    let myGamesMenu = '';
    
    if (userInfo) {
        // 로그인 상태
        headerSection = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px;">
                <h1 style="margin: 0;">🎮 꼬리잡기: THE COLOR</h1>
                <div class="user-profile" onclick="window.toggleUserMenu()">
                    <img src="${userInfo.photoURL}" alt="프로필" class="user-avatar">
                    <div class="user-info">
                        <div class="user-name">${userInfo.displayName}</div>
                        <div class="user-email">${userInfo.email?.substring(0, 15)}...</div>
                    </div>
                </div>
            </div>

            <div id="userMenu" style="display: none; position: absolute; top: 80px; right: 30px; background: #1c1f24; border: 1px solid var(--border-color); border-radius: 8px; padding: 10px; z-index: 100;">
                <button onclick="window.goToMyGames()" style="width: 100%; text-align: left; background: transparent; color: var(--text-main); padding: 10px; border: none; cursor: pointer;">📚 내 게임 목록</button>
                <button onclick="window.handleLogout()" style="width: 100%; text-align: left; background: transparent; color: #f87171; padding: 10px; border: none; cursor: pointer;">로그아웃</button>
            </div>
        `;
        createGameButton = `
            <button onclick="window.goToCreate()" class="success" style="width: 100%; padding: 16px; font-size: 1.1rem; margin-bottom: 15px;">
                ✨ 새 게임 만들기
            </button>
        `;
    } else {
        // 비로그인 상태
        headerSection = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px;">
                <h1 style="margin: 0;">🎮 꼬리잡기: THE COLOR</h1>
                <button onclick="window.goToLogin()" style="background: var(--accent-blue); color: white; border: none; padding: 10px 16px; border-radius: 6px; cursor: pointer; font-weight: bold;">
                    🔐 로그인
                </button>
            </div>
        `;
        createGameButton = `
            <button onclick="window.goToCreate()" class="success" style="width: 100%; padding: 16px; font-size: 1.1rem; margin-bottom: 15px;">
                ✨ 새 게임 만들기
            </button>
            <div style="text-align: center; color: var(--text-sub); font-size: 0.85rem; margin-bottom: 20px;">
                (로그인이 필요합니다)
            </div>
        `;
    }
    
    app.innerHTML = `
        ${headerSection}
        
        <div class="admin-section" style="max-width: 500px; margin: 0 auto;">
            <h2 style="text-align: center; margin-bottom: 30px;">어떻게 하시겠어요?</h2>
            
            ${createGameButton}
            
            <div style="text-align: center; margin: 15px 0; color: var(--text-sub);">또는</div>
            
            <div class="form-group">
                <label>방 번호 또는 링크 입력</label>
                <input type="text" id="joinRoomId" placeholder="room_xxxxx_xxxxx 또는 링크">
            </div>
            
            <button onclick="window.joinGameDirectly()" style="width: 100%; padding: 16px; font-size: 1.1rem;">
                📍 게임 참가
            </button>
        </div>
        
        ${userInfo ? `
            <div class="admin-section" style="max-width: 900px; margin: 40px auto 0;">
                <h2 style="margin-bottom: 20px;">📚 내 게임 목록</h2>
                <div id="myGamesContainer" style="text-align: center; color: var(--text-sub); padding: 20px;">로딩 중...</div>
            </div>
        ` : ''}
    `;
    
    // 로그인된 상태면 게임 목록 로드
    if (userInfo) {
        loadMyGamesList();
    }
}

// ===== Load My Games List =====
function loadMyGamesList() {
    const userId = getUserId();
    const container = document.getElementById('myGamesContainer');
    
    if (!container) return;
    
    // users/{userId}/games 컬렉션에서 game 목록 가져오기
    const userGamesRef = collection(db, 'users', userId, 'games');
    
    // 기존 리스너가 있다면 해제
    if (window.myGamesUnsubscribe) {
        window.myGamesUnsubscribe();
    }
    
    window.myGamesUnsubscribe = onSnapshot(userGamesRef, (querySnapshot) => {
        const gameIds = [];
        querySnapshot.forEach((doc) => {
            gameIds.push(doc.id);
        });

        if (gameIds.length === 0) {
            container.innerHTML = '<p style="color: var(--text-sub); padding: 20px;">아직 게임이 없습니다.</p>';
            return;
        }

        // 각 게임 ID에 대해 rooms 컬렉션에서 최신 정보 가져오기
        Promise.all(gameIds.map(gameId => getDoc(doc(db, 'rooms', gameId)))).then((roomDocs) => {
            const games = roomDocs
                .map((roomDoc, idx) => {
                    if (!roomDoc.exists()) return null;
                    return {
                        id: gameIds[idx],
                        ...roomDoc.data()
                    };
                })
                .filter(game => game !== null);

            if (games.length === 0) {
                container.innerHTML = '<p style="color: var(--text-sub); padding: 20px;">아직 게임이 없습니다.</p>';
                return;
            }

            const gamesHtml = games.map((game) => {
                const statusText = game.status === 'waiting' ? '⏳ 대기중' : game.status === 'active' ? '🎮 진행중' : '⏳ 대기중';
                const statusColor = game.status === 'waiting' ? '#fbbf24' : game.status === 'active' ? '#10b981' : '#f97316';
                const currentUsers = Object.keys(game.users || {}).length;
                const maxUsers = game.gameSettings?.maxUsers || 10;
                return `
                    <div class="game-card" onclick="window.loadMyGame('${game.id}')" style="cursor: pointer; background: linear-gradient(135deg, #161a20 0%, #1f2937 100%); border: 2px solid var(--border-color); border-radius: 12px; padding: 18px; margin-bottom: 15px; transition: all 0.3s;" onmouseover="this.style.borderColor='var(--accent-gold)'; this.style.boxShadow='0 0 15px rgba(251, 191, 36, 0.2)';" onmouseout="this.style.borderColor='var(--border-color)'; this.style.boxShadow='none';">
                        <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 12px;">
                            <div style="color: var(--accent-gold); font-weight: bold; font-size: 1.2rem;">
                                ${game.roomTitle || '제목 없음'}
                            </div>
                            <div style="background: ${statusColor}; color: white; padding: 4px 10px; border-radius: 12px; font-size: 0.8rem; font-weight: bold;">
                                ${statusText}
                            </div>
                        </div>
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; font-size: 0.85rem;">
                            <div style="background: #2a2d32; padding: 8px; border-radius: 6px;">
                                <div style="color: #9ca3af; font-size: 0.75rem; margin-bottom: 2px;">👥 참가자</div>
                                <div style="color: var(--accent-gold); font-weight: bold;">${currentUsers}/${maxUsers}명</div>
                            </div>
                            <div style="background: #2a2d32; padding: 8px; border-radius: 6px;">
                                <div style="color: #9ca3af; font-size: 0.75rem; margin-bottom: 2px;">🏀 팀 구성</div>
                                <div style="color: var(--accent-gold); font-weight: bold;">${game.teamCount || 3}팀</div>
                            </div>
                        </div>
                        <div style="color: #9ca3af; font-size: 0.8rem; margin-bottom: 12px;">
                            📅 ${new Date(game.createdAt).toLocaleDateString('ko-KR')} | 🔑 ${game.id.substring(0, 10)}...
                        </div>
                        <button onclick="window.deleteGame('${game.id}', event)" style="width: 100%; padding: 8px; background: #ef4444; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 0.85rem; font-weight: 500; transition: background 0.3s;" onmouseover="this.style.background='#dc2626';" onmouseout="this.style.background='#ef4444';">🗑️ 삭제</button>
                    </div>
                `;
            }).join('');

            container.innerHTML = gamesHtml;
        }).catch((error) => {
            console.error('Error loading room details:', error);
            container.innerHTML = '<p style="color: #f87171;">게임 목록을 불러올 수 없습니다.</p>';
        });
    }, (error) => {
        console.error('Error loading games:', error);
        container.innerHTML = '<p style="color: #f87171;">게임 목록을 불러올 수 없습니다.</p>';
    });
}

// ===== Delete Game =====
async function deleteGame(roomId, event) {
    event.stopPropagation();
    
    if (!confirm('정말 이 게임을 삭제하시겠습니까?')) {
        return;
    }
    
    try {
        const userId = getUserId();
        
        // rooms 컬렉션에서 게임 삭제
        await deleteDoc(doc(db, 'rooms', roomId));
        
        // users/{userId}/games에서 게임 삭제
        await deleteDoc(doc(db, 'users', userId, 'games', roomId));
        
        // 목록 새로고침
        const container = document.getElementById('myGamesContainer');
        if (container) {
            loadMyGamesList();
        } else {
            // myGamesPage에서 삭제한 경우
            const gamesListContainer = document.getElementById('gamesListContainer');
            if (gamesListContainer) {
                loadMyGamesList_MyGamesPage();
            }
        }
    } catch (error) {
        console.error('Error deleting game:', error);
        alert('게임 삭제에 실패했습니다.');
    }
}

// ===== My Games Page =====
function renderMyGamesPage() {
    const app = document.getElementById('app');
    const userId = getUserId();
    
    app.innerHTML = `
        <h1>📚 내 게임 목록</h1>
        
        <div class="admin-section">
            <button onclick="window.goHome()" style="margin-bottom: 20px;">← 홈으로</button>
            <div id="gamesListContainer" style="text-align: center; color: var(--text-sub);">로딩 중...</div>
        </div>
    `;

    // Firestore에서 사용자의 게임 목록 로드
    const userGamesRef = collection(db, 'users', userId, 'games');
    getDocs(userGamesRef).then((querySnapshot) => {
        const games = [];
        querySnapshot.forEach((doc) => {
            games.push({
                id: doc.id,
                ...doc.data()
            });
        });

        const container = document.getElementById('gamesListContainer');
        
        if (games.length === 0) {
            container.innerHTML = '<p>아직 생성한 게임이 없습니다.</p>';
            return;
        }

        let html = '<div class="games-list">';
        games.forEach((game) => {
            const createdDate = new Date(game.createdAt).toLocaleDateString('ko-KR');
            html += `
                <div class="game-card" onclick="window.loadMyGame('${game.roomId}')">
                    <div class="game-card-date">${createdDate}</div>
                    <div style="padding: 10px 0; border-bottom: 1px solid var(--border-color); margin-bottom: 10px;">
                        <div style="color: var(--text-sub); font-size: 0.8rem;">📌 방 제목</div>
                        <div style="color: var(--accent-gold); font-weight: bold; font-size: 1rem; margin-top: 3px;">
                            ${game.roomTitle || '제목 없음'}
                        </div>
                    </div>
                    <div class="game-card-info">
                        <div class="game-card-label">방 번호</div>
                        <div class="game-card-value">${game.roomId.substring(0, 12)}...</div>
                    </div>
                    <div class="game-card-stats">
                        <div class="game-stat">
                            <div class="game-stat-label">팀</div>
                            <div class="game-stat-value">${game.gameSettings.teamCount}</div>
                        </div>
                        <div class="game-stat">
                            <div class="game-stat-label">인원</div>
                            <div class="game-stat-value">${game.gameSettings.teamSize}</div>
                        </div>
                        <div class="game-stat">
                            <div class="game-stat-label">힌트</div>
                            <div class="game-stat-value">${(game.hints || []).length}</div>
                        </div>
                    </div>
                </div>
            `;
        });
        html += '</div>';
        container.innerHTML = html;
    }).catch((error) => {
        console.error('Error loading games:', error);
        document.getElementById('gamesListContainer').innerHTML = '<p>게임 목록을 불러올 수 없습니다.</p>';
    });
}

// ===== Create Game Page =====
function renderCreatePage() {
    const app = document.getElementById('app');
    app.innerHTML = `
        <h1>🎮 꼬리잡기: THE COLOR</h1>
        
        <div class="admin-section" style="max-width: 500px; margin: 0 auto;">
            <h2>게임 설정</h2>
            
            <div class="form-group">
                <label>방 제목</label>
                <input type="text" id="roomTitle" placeholder="예: 팀빌딩 게임, 동호회 대회" style="width: 100%;">
            </div>
            
            <div class="form-row">
                <div class="form-group">
                    <label>팀 개수</label>
                    <input type="number" id="teamCount" min="1" max="5" value="5" placeholder="팀 개수">
                </div>
                <div class="form-group">
                    <label>팀당 최대 인원</label>
                    <input type="number" id="teamSize" min="1" max="5" value="3" placeholder="인원 수">
                </div>
            </div>

            <div class="game-settings-display" id="previewSettings"></div>

            <div style="margin-top: 20px; display: flex; gap: 10px;">
                <button onclick="window.goHome()" style="flex: 1; padding: 12px;">← 돌아가기</button>
                <button onclick="window.createGame()" class="success" style="flex: 1; padding: 12px;">게임 생성</button>
            </div>
        </div>
    `;

    document.getElementById('teamCount').addEventListener('change', updateSettingsPreview);
    document.getElementById('teamSize').addEventListener('change', updateSettingsPreview);
    updateSettingsPreview();
}

function updateSettingsPreview() {
    const teamCount = parseInt(document.getElementById('teamCount').value) || 1;
    const teamSize = parseInt(document.getElementById('teamSize').value) || 1;
    const total = teamCount * teamSize;
    
    let html = `
        <div class="setting-item">
            <span class="setting-label">팀 개수</span>
            <span class="setting-value">${teamCount}개</span>
        </div>
        <div class="setting-item">
            <span class="setting-label">팀당 인원</span>
            <span class="setting-value">${teamSize}명</span>
        </div>
        <div class="setting-item">
            <span class="setting-label">최대 총 인원</span>
            <span class="setting-value">${total}명</span>
        </div>
    `;
    document.getElementById('previewSettings').innerHTML = html;
}

// ===== Create Game Function =====
async function createGame() {
    const roomTitle = document.getElementById('roomTitle').value.trim();
    const teamCount = parseInt(document.getElementById('teamCount').value);
    const teamSize = parseInt(document.getElementById('teamSize').value);
    const userId = getUserId();

    if (!roomTitle) {
        alert('방 제목을 입력해주세요.');
        return;
    }

    if (teamCount < 1 || teamSize < 1) {
        alert('유효한 값을 입력해주세요.');
        return;
    }

    const roomId = 'room_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    
    const gameSettings = {
        roomTitle,
        teamCount,
        teamSize,
        maxUsers: teamCount * teamSize,
        createdAt: new Date().toISOString(),
        status: 'waiting'
    };

    const roomData = {
        roomTitle,
        gameSettings,
        users: {},
        strategy: Array(teamCount).fill(null).map((_, i) => ({
            teamColor: colorKeys[i % colorKeys.length],
            slots: Array(teamSize).fill(null)
        })),
        hints: [],
        status: 'waiting',  // 대기 상태로 시작
        createdAt: new Date().toISOString(),
        creatorId: userId
    };

    try {
        // Firestore에 게임 저장
        await setDoc(doc(db, 'rooms', roomId), roomData);
        
        // 사용자의 games 컬렉션에도 저장
        await setDoc(doc(db, 'users', userId, 'games', roomId), {
            roomId,
            roomTitle,
            gameSettings,
            status: 'waiting',
            users: {},
            hints: [],
            createdAt: new Date().toISOString()
        });

        state.currentRoom = roomId;
        state.gameSettings = gameSettings;
        state.roomData = roomData;  // roomData 초기화
        state.isRoomCreator = true;
        state.currentPage = 'manage';
        state.pendingTeamChanges = null;  // 대기 중인 변경사항 초기화
        state.pendingStrategy = null;     // 대기 중인 전략 초기화
        gameHints = [];
        renderApp();

        setTimeout(() => {
            alert(`✅ 게임이 생성되었습니다!\n제목: ${roomTitle}\n방 번호: ${roomId}`);
        }, 100);
    } catch (error) {
        console.error('Error creating game:', error);
        alert('❌ 게임 생성에 실패했습니다.');
    }
}

// ===== Manage Game Page =====
function renderManagePage() {
    const app = document.getElementById('app');
    const baseUrl = 'https://colortailcatch.firebaseapp.com';
    const shareLink = `${baseUrl}?room=${state.currentRoom}`;
    const gameStatus = state.roomData?.status || 'waiting';
    const userCount = Object.keys(state.roomData?.users || {}).length;
    
    // 게임이 진행중이면 다른 페이지 표시
    if (gameStatus === 'active') {
        renderActiveGameManagePage();
        return;
    }
    
    app.innerHTML = `
        <h1>⚙️ 게임 관리</h1>
        
        <div style="background: linear-gradient(135deg, #10b981 0%, #059669 100%); padding: 3px; border-radius: 12px; margin: 20px auto; max-width: 900px;">
            <div style="background: #161a20; padding: 20px; border-radius: 10px; text-align: center;">
                <div style="color: #9ca3af; font-size: 0.9rem; margin-bottom: 8px;">👥 현재 참여자 수</div>
                <div style="color: #10b981; font-size: 2.5rem; font-weight: bold; margin-bottom: 8px;">${userCount}<span style="font-size: 1.5rem;">/${state.gameSettings.maxUsers}</span></div>
                <div style="color: #9ca3af; font-size: 0.85rem;">관리자 페이지 - 참가자가 도착할 때마다 자동 업데이트됩니다</div>
            </div>
        </div>
        
        <div class="admin-section" style="max-width: 600px; margin: 0 auto;">
            <div style="background: #0f4c75; padding: 15px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #3282b8;">
                <div style="color: var(--text-sub); font-size: 0.85rem; margin-bottom: 5px;">📌 방 제목</div>
                <div style="color: var(--accent-gold); font-weight: bold; font-size: 1.2rem; margin-bottom: 15px;">
                    ${state.gameSettings.roomTitle || '제목 없음'}
                </div>
            </div>

            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                <div>
                    <div style="color: var(--text-sub); font-size: 0.9rem;">방 번호</div>
                    <div style="color: var(--accent-gold); font-weight: bold; font-size: 1.1rem; margin-top: 5px;">
                        ${state.currentRoom.substring(0, 12)}...
                    </div>
                </div>
                <div style="text-align: right;">
                    <div style="color: var(--text-sub); font-size: 0.9rem;">팀 설정</div>
                    <div style="color: var(--accent-blue); font-weight: bold; font-size: 1.1rem; margin-top: 5px;">
                        ${state.gameSettings.teamCount}팀 × ${state.gameSettings.teamSize}명
                    </div>
                </div>
            </div>

            <div style="background: #0f4c75; padding: 15px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #3282b8;">
                <div style="color: #e8f4f8; font-size: 0.85rem; margin-bottom: 8px;">🔗 게임 공유</div>
                <div style="color: var(--text-sub); font-size: 0.75rem; margin-bottom: 8px;">방 번호로 공유:</div>
                <div class="form-row" style="gap: 8px; margin-bottom: 12px;">
                    <input type="text" value="${state.currentRoom}" readonly style="background: #0f1115; flex: 1; font-family: monospace;" id="roomCodeInput">
                    <button onclick="window.copyRoomCode()" class="btn-small success" style="flex: 0 1 auto;">📋 복사</button>
                </div>
                
                <div style="color: var(--text-sub); font-size: 0.75rem; margin-bottom: 8px;">전체 링크로 공유:</div>
                <div class="form-row" style="gap: 8px;">
                    <input type="text" value="${shareLink}" readonly style="background: #0f1115; flex: 1; font-family: monospace; font-size: 0.85rem;" id="shareLinkInput">
                    <button onclick="window.copyShareLink()" class="btn-small success" style="flex: 0 1 auto;">📋 복사</button>
                </div>
            </div>

            <h2>👥 팀 배치 및 먹이사슬</h2>
            
            <div style="background: #161a20; padding: 20px; border-radius: 8px; border: 1px solid var(--border-color); margin-bottom: 20px;">
                <div style="color: var(--text-sub); font-size: 0.9rem; margin-bottom: 15px;">🔄 팀원 배치</div>
                <div class="team-assignment-grid" id="teamAssignmentBoard" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 15px; margin-bottom: 20px;"></div>
            </div>

            <div style="background: #161a20; padding: 20px; border-radius: 8px; border: 1px solid var(--border-color); margin-bottom: 20px;">
                <div style="color: var(--text-sub); font-size: 0.9rem; margin-bottom: 15px;">🍔 먹이사슬 (노려야 할 팀 배정)</div>
                <div id="foodChainBoard"></div>
            </div>

            <h2>💡 힌트 설정</h2>
            
            <div class="form-group">
                <label>힌트 텍스트</label>
                <input type="text" id="hintText" placeholder="새로운 힌트 입력" style="width: 100%;">
            </div>
            <div class="form-row">
                <button onclick="window.generateRandomPassword()" class="btn-small">🔐 4자리 랜덤</button>
                <input type="text" id="hintPassword" placeholder="0000" maxlength="4" style="flex: 1;">
            </div>
            <button onclick="window.addHint()" class="success" style="width: 100%; margin-top: 10px; padding: 12px;">힌트 추가</button>

            <div id="hintListContainer" class="hint-list"></div>

            <div class="import-export-section">
                <h3 style="color: var(--accent-blue); margin-bottom: 10px;">📋 설정 공유</h3>
                <div class="btn-group">
                    <button onclick="window.exportHints()" class="btn-small success">복사하기</button>
                    <button onclick="window.importHints()" class="btn-small">붙여넣기</button>
                </div>
                <textarea id="jsonImport" placeholder="JSON 형식 설정..."></textarea>
            </div>

            <div class="admin-action-buttons" style="margin-top: 30px; display: flex; gap: 10px; flex-wrap: wrap;">
                <button data-action="exitManageGame" style="flex: 1; padding: 12px; min-width: 120px;">← 나가기</button>
                <button data-action="startGameSession" class="success" style="flex: 1; padding: 12px; font-size: 1.1rem; min-width: 120px;">게임 시작!</button>
            </div>
        </div>
    `;

    renderHintsList();
    // 초기 렌더링
    setTimeout(() => {
        renderTeamAssignmentBoard();
        renderFoodChainBoard();
    }, 100);
}

function renderActiveGameManagePage() {
    const app = document.getElementById('app');
    // Prefer persisted maxHints from the room (set at game start);
    // fall back to the room's hints array length, then to gameSettings.hints length
    const allHints = state.roomData?.maxHints ?? (state.roomData?.hints?.length ?? (state.gameSettings.hints || []).length);
    const userCount = Object.keys(state.roomData?.users || {}).length;
    
    app.innerHTML = `
        <h1>🎮 게임 진행중 모니터링</h1>
        
        <div style="background: linear-gradient(135deg, #10b981 0%, #059669 100%); padding: 3px; border-radius: 12px; margin: 20px auto; max-width: 900px;">
            <div style="background: #161a20; padding: 20px; border-radius: 10px; text-align: center;">
                <div style="color: #9ca3af; font-size: 0.9rem; margin-bottom: 8px;">👥 현재 참여자 수</div>
                <div style="color: #10b981; font-size: 2.5rem; font-weight: bold; margin-bottom: 8px;">${userCount}<span style="font-size: 1.5rem;">/${state.gameSettings.maxUsers}</span></div>
                <div style="color: #9ca3af; font-size: 0.85rem;">게임 진행중 - 실시간 업데이트</div>
            </div>
        </div>
        
        <div class="admin-section" style="max-width: 700px; margin: 0 auto;">
            <div style="background: #0f4c75; padding: 15px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #3282b8; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <div style="color: var(--text-sub); font-size: 0.85rem;">📌 방 제목</div>
                    <div style="color: var(--accent-gold); font-weight: bold; font-size: 1.2rem;">
                        ${state.gameSettings.roomTitle || '제목 없음'}
                    </div>
                </div>
                <div style="text-align: right;">
                    <div style="color: var(--text-sub); font-size: 0.85rem;">현재 상태</div>
                    <div style="color: #4ade80; font-weight: bold; font-size: 1.1rem;">🎮 진행중</div>
                </div>
            </div>

            <h2>👥 팀 현황 (해금 힌트 ${allHints}개 중)</h2>
            
            <div id="activeGameTeamMonitor" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 15px; margin-bottom: 20px;">
                <!-- 팀 정보가 여기에 표시됨 -->
            </div>

            <div class="admin-action-buttons" style="display: flex; gap: 10px;">
                <button data-action="exitManageGame" style="flex: 1; padding: 12px;">← 나가기</button>
                <button data-action="stopGame" class="danger" style="flex: 1; padding: 12px;">⏹️ 게임 중단</button>
            </div>
        </div>
    `;
    
    renderActiveGameTeamMonitor();
    subscribeToRoom();
}

function renderActiveGameTeamMonitor() {
    const container = document.getElementById('activeGameTeamMonitor');
    if (!container || !state.roomData) return;
    
    const strategy = state.roomData.strategy || [];
    const users = state.roomData.users || {};
    // Use persisted maxHints when available so the denominator remains stable during the game
    // otherwise prefer the room's own hints length (in case maxHints wasn't set previously)
    const allHints = state.roomData?.maxHints ?? (state.roomData?.hints?.length ?? (state.gameSettings.hints || []).length);
    const unlockedHints = state.roomData?.unlockedHints || {};
    
    let html = '';
    // If user has local-only edits, show a subtle note
    if (state.pendingStrategy && !state.isRoomCreator) {
        html += `<div style="margin-bottom:8px; color:var(--text-sub); font-size:0.9rem;">로컬 편집: 변경사항은 나만 보이며 서버에 저장되지 않습니다.</div>`;
    }
    
    strategy.forEach((team, index) => {
        const teamMembers = Object.entries(users)
            .filter(([_, user]) => user.color === team.teamColor)
            .map(([_, user]) => user.nickname || '알 수 없음');
        
        const teamUnlocked = unlockedHints[team.teamColor] || {};
        const unlockedCount = Array.isArray(teamUnlocked) ? teamUnlocked.length : Object.keys(teamUnlocked).length;
        
        html += `
            <div style="background: linear-gradient(135deg, ${team.teamColor}20, ${team.teamColor}40); border: 2px solid ${team.teamColor}; padding: 15px; border-radius: 8px;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 10px;">
                    <div style="font-weight: bold; color: ${team.teamColor}; font-size: 1.1rem;">
                        🎨 ${team.teamColor}팀
                    </div>
                    <div style="background: ${team.teamColor}40; padding: 4px 8px; border-radius: 4px; border: 1px solid ${team.teamColor};">
                        <div style="color: ${team.teamColor}; font-weight: bold; font-size: 0.9rem;">💡 ${unlockedCount}/${allHints}</div>
                    </div>
                </div>
                <div style="color: var(--text-sub); font-size: 0.9rem; margin-bottom: 8px;">팀원 (${teamMembers.length}명)</div>
                <div style="background: #0f1115; padding: 8px; border-radius: 4px; margin-bottom: 10px; color: #e8f4f8; font-size: 0.9rem;">
                    ${teamMembers.length > 0 ? teamMembers.join(', ') : '팀원 없음'}
                </div>
                <div style="color: var(--text-sub); font-size: 0.85rem;">
                    🎯 노려할 팀: <span style="color: var(--accent-gold); font-weight: bold;">${team.target || '미배정'}</span>
                </div>
            </div>
        `;
    });
    
    container.innerHTML = html;
}

// ===== Gateway Page =====
function renderGatewayPage() {
    const app = document.getElementById('app');
    const roomTitle = state.gameSettings?.roomTitle || '꼬리잡기';
    
    // 저장된 세션 확인
    const session = loadGameSession();
    const savedNickname = session && session.nickname ? session.nickname : '';
    
    app.innerHTML = `
        <div class="gateway-container">
            <div class="gateway-title">🎮 ${roomTitle}</div>
            <div class="gateway-subtitle">방: ${state.currentRoom.substring(0, 12)}...</div>
            
            <div class="gateway-form">
                <div style="margin-bottom: 10px;">
                    <label style="color: var(--accent-blue); font-size: 0.9rem; display: block; margin-bottom: 10px;">📍 닉네임</label>
                    <input type="text" id="nickname" placeholder="당신의 닉네임을 입력하세요" maxlength="15" value="${savedNickname}">
                </div>

                <button id="joinBtn" onclick="window.enterGame()" style="padding: 14px; font-size: 1rem;">입장하기</button>
                <button id="backBtn" onclick="window.backToHome()" style="background: #64748b; margin-top: 8px;">돌아가기</button>
                <div id="gatewayMessage"></div>
            </div>
        </div>
    `;
    
    // 저장된 세션이 있으면 자동 입장 시도
    if (savedNickname && session.userId) {
        setTimeout(() => {
            autoEnterGameWithSession(session.userId, session.nickname);
        }, 300);
    }
}

function renderTeamAssignmentBoard() {
    const container = document.getElementById('teamAssignmentBoard');
    if (!container) return;

    const { strategy } = state.roomData;
    const users = state.roomData.users || {};
    
    // 대기 중인 변경사항이 있으면 그것을 우선적으로 사용
    const displayUsers = state.pendingTeamChanges ? 
        { ...users, ...state.pendingTeamChanges } : 
        users;

    let html = '';
    
    strategy.forEach((team, teamIdx) => {
        const colorData = TEAM_COLORS[team.teamColor];
        const targetTeam = strategy.find(t => t.teamColor === team.target);
        const targetData = targetTeam ? TEAM_COLORS[targetTeam.teamColor] : colorData;
        const teamMembers = Object.entries(displayUsers).filter(([_, user]) => user.color === team.teamColor);
        
        html += `
            <div class="team-drop-zone" data-team-color="${team.teamColor}" style="
                background: rgba(${parseInt(colorData.hex.slice(1,3), 16)}, ${parseInt(colorData.hex.slice(3,5), 16)}, ${parseInt(colorData.hex.slice(5,7), 16)}, 0.15);
                border: 2px dashed ${colorData.hex};
                border-radius: 8px;
                padding: 12px;
                min-height: 100px;
                transition: all 0.3s ease;
            " ondragover="window.handleDragOver(event)" ondrop="window.handleDrop(event, '${team.teamColor}')">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <div style="color: ${colorData.hex}; font-weight: bold; font-size: 0.9rem;">
                        ${colorData.kr} (${teamMembers.length}/${strategy[teamIdx].slots.length})
                    </div>
                    <div style="color: ${targetData.hex}; font-weight: bold; font-size: 0.75rem; padding: 2px 8px; background: ${targetData.hex}22; border-radius: 4px; border: 1px solid ${targetData.hex};">
                        🎯 ${targetData.kr}
                    </div>
                </div>
                <div class="team-members" style="display: flex; flex-direction: column; gap: 6px;">
                    ${teamMembers.length > 0 ? teamMembers.map(([userId, user]) => `
                        <div class="team-member-badge" draggable="true" ondragstart="window.handleDragStart(event, '${userId}')" style="
                            background: ${colorData.hex}22;
                            border: 1px solid ${colorData.hex};
                            border-radius: 4px;
                            padding: 6px 8px;
                            font-size: 0.85rem;
                            cursor: move;
                            color: ${colorData.hex};
                            font-weight: 500;
                        ">
                            ${user.agentNumber ? `<span style="font-weight: bold; margin-right: 4px;">#${user.agentNumber}</span>` : ''} ${user.nickname}
                        </div>
                    `).join('') : `<div style="color: var(--text-sub); font-size: 0.8rem;">드래그하여 추가</div>`}
                </div>
            </div>
        `;
    });

    // 미배정 유저
    const unassignedUsers = Object.entries(displayUsers).filter(([_, user]) => user.color === 'unassigned');
    if (unassignedUsers.length > 0) {
        html += `
            <div style="grid-column: 1 / -1; background: #2a2d32; border: 2px dashed #64748b; border-radius: 8px; padding: 12px;">
                <div style="color: #64748b; font-weight: bold; margin-bottom: 10px; font-size: 0.9rem;">
                    ⭕ 미배정 (${unassignedUsers.length}명)
                </div>
                <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                    ${unassignedUsers.map(([userId, user]) => `
                        <div class="unassigned-member" draggable="true" ondragstart="window.handleDragStart(event, '${userId}')" style="
                            background: #3b3f46;
                            border: 1px solid #64748b;
                            border-radius: 4px;
                            padding: 6px 10px;
                            cursor: move;
                            color: #cbd5e1;
                            font-size: 0.85rem;
                            font-weight: 500;
                        ">
                            ${user.agentNumber ? `<span style="font-weight: bold; margin-right: 4px;">#${user.agentNumber}</span>` : ''} ${user.nickname}
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    container.innerHTML = html;
}

function renderFoodChainBoard() {
    const container = document.getElementById('foodChainBoard');
    if (!container) return;

    if (!state.roomData || !state.roomData.strategy) {
        container.innerHTML = '<p style="color: var(--text-sub); text-align: center;">먹이사슬 로딩 중...</p>';
        return;
    }

    const { strategy } = state.roomData;
    
    let html = `<div style="display: flex; align-items: center; justify-content: center; gap: 0; flex-wrap: wrap; padding: 20px;">`;
    
    // 맨 왼쪽 드롭 영역
    html += `<div ondrop="window.handleFoodChainDropBetween(event, -1)" ondragover="window.handleFoodChainDragOver(event)" style="width: 40px; height: 100px; display: flex; align-items: center; justify-content: center; cursor: pointer; border: 2px dashed #64748b; border-radius: 8px; margin: 0 5px; background: transparent; transition: all 0.3s;"><div style="color: #64748b; font-size: 1.2rem;">│</div></div>`;
    
    strategy.forEach((team, idx) => {
        const colorData = TEAM_COLORS[team.teamColor];
        const targetTeam = strategy.find(t => t.teamColor === team.target);
        const targetData = targetTeam ? TEAM_COLORS[targetTeam.teamColor] : colorData;
        
        html += `<div style="text-align: center; margin: 0 5px;"><div draggable="true" ondragstart="window.handleFoodChainDragStart(event, '${team.teamColor}')" ondragend="window.handleFoodChainDragEnd(event)" style="width: 80px; height: 80px; background: ${colorData.hex}; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: white; font-weight: bold; cursor: move; box-shadow: 0 0 15px ${colorData.hex}77; transition: all 0.3s; margin-bottom: 8px;">
            ${colorData.kr}
        </div><div style="display: flex; align-items: center; justify-content: center; gap: 5px;"><div style="width: 20px; height: 2px; background: ${targetData.hex};"></div><div style="width: 0; height: 0; border-left: 6px solid transparent; border-right: 0px solid transparent; border-top: 4px solid ${targetData.hex}; border-bottom: 4px solid ${targetData.hex};"></div></div><div style="color: ${targetData.hex}; font-weight: bold; font-size: 0.9rem; margin-top: 4px; padding: 4px 8px; background: ${targetData.hex}22; border-radius: 4px; border: 1px solid ${targetData.hex};">
            ${targetData.kr}
        </div></div>`;
        
        if (idx < strategy.length - 1) {
            html += `<div ondrop="window.handleFoodChainDropBetween(event, ${idx})" ondragover="window.handleFoodChainDragOver(event)" ondragleave="window.handleFoodChainDragLeave(event)" style="width: 40px; height: 100px; display: flex; align-items: center; justify-content: center; cursor: pointer; border: 2px dashed #64748b; border-radius: 8px; margin: 0 5px; background: transparent; transition: all 0.3s;"><div style="color: #64748b; font-size: 1.2rem;">│</div></div>`;
        }
    });
    
    // 맨 오른쪽 드롭 영역
    const rightDropIndex = strategy.length - 1;
    html += `<div ondrop="window.handleFoodChainDropBetween(event, ${rightDropIndex})" ondragover="window.handleFoodChainDragOver(event)" ondragleave="window.handleFoodChainDragLeave(event)" style="width: 40px; height: 100px; display: flex; align-items: center; justify-content: center; cursor: pointer; border: 2px dashed #64748b; border-radius: 8px; margin: 0 5px; background: transparent; transition: all 0.3s;"><div style="color: #64748b; font-size: 1.2rem;">│</div></div>`;
    
    html += `</div>`;
    html += `<div style="text-align: center; color: var(--text-sub); font-size: 0.85rem; margin-top: 15px;">
        💡 팀을 드래그해서 팀 사이의 선(│) 영역에 드롭하면 그 사이에 삽입됩니다.
    </div>`;
    
    container.innerHTML = html;
}

function handleDragStart(event, userId) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('userId', userId);
    event.target.style.opacity = '0.5';
}

function handleDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    event.target.closest('.team-drop-zone')?.style.backgroundColor !== undefined && 
        (event.target.closest('.team-drop-zone').style.boxShadow = '0 0 10px rgba(34, 197, 94, 0.5)');
}

function handleDrop(event, teamColor) {
    event.preventDefault();
    const userId = event.dataTransfer.getData('userId');
    if (userId) {
        assignPlayerToTeam(userId, teamColor);
    }
    event.target.closest('.team-drop-zone')?.style.boxShadow && 
        (event.target.closest('.team-drop-zone').style.boxShadow = 'none');
}

function assignPlayerToTeam(userId, teamColor) {
    const userData = state.roomData.users[userId];
    if (!userData) return;

    // 로컬 상태 즉시 업데이트
    userData.color = teamColor;
    
    // 게임 시작 시 저장을 위해 변경사항 기록
    if (!state.pendingTeamChanges) {
        state.pendingTeamChanges = {};
    }
    state.pendingTeamChanges[userId] = userData;
    
    // 화면만 업데이트
    renderTeamAssignmentBoard();
}

function handleFoodChainDragStart(event, teamColor) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('foodChainFrom', teamColor);
    event.target.style.opacity = '0.5';
    
    // 드래그 이미지 설정
    const dragImage = new Image();
    dragImage.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><circle cx="30" cy="30" r="25" fill="%23fbbf24" opacity="0.8"/></svg>';
    event.dataTransfer.setDragImage(dragImage, 30, 30);
}

function handleFoodChainDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    event.target.style.borderColor = '#fbbf24';
    event.target.style.background = '#fbbf2422';
}

function handleFoodChainDropBetween(event, insertPosition) {
    event.preventDefault();
    event.target.style.borderColor = '#64748b';
    event.target.style.background = 'transparent';
    
    const fromTeamColor = event.dataTransfer.getData('foodChainFrom');
    
    const newStrategy = JSON.parse(JSON.stringify(state.roomData.strategy));
    const fromTeamIndex = newStrategy.findIndex(t => t.teamColor === fromTeamColor);
    
    if (fromTeamIndex === -1) return;
    
    // 같은 위치면 무시
    if (insertPosition === fromTeamIndex || insertPosition === fromTeamIndex - 1) return;
    
    // 팀 이동
    const [movedTeam] = newStrategy.splice(fromTeamIndex, 1);
    
    // insertPosition 재계산: -1이면 맨 앞, 그 외는 해당 인덱스 앞
    let actualInsertPos = insertPosition === -1 ? 0 : insertPosition + 1;
    if (actualInsertPos > fromTeamIndex) actualInsertPos--;
    
    newStrategy.splice(actualInsertPos, 0, movedTeam);
    
    // 모든 target 재계산 (순환 구조로)
    newStrategy.forEach((team, i) => {
        team.target = newStrategy[(i + 1) % newStrategy.length].teamColor;
    });
    
    // 로컬 상태만 업데이트
    state.roomData.strategy = newStrategy;
    state.pendingStrategy = newStrategy;
    
    // 화면만 업데이트
    renderFoodChainBoard();
    // 먹이사슬 변경은 팀 순서/타깃에 영향을 주므로 팀 배치 보드도 갱신
    if (document.getElementById('teamAssignmentBoard')) {
        renderTeamAssignmentBoard();
    }
}

function handleFoodChainDragEnd(event) {
    event.target.style.opacity = '1';
}

function handleFoodChainDragLeave(event) {
    event.target.style.borderColor = '#64748b';
    event.target.style.background = 'transparent';
}

function randomizeTeamAssignment() {
    const users = state.roomData.users || {};
    const userIds = Object.keys(users);
    const { strategy } = state.roomData;
    const colors = strategy.map(team => team.teamColor);
    const maxUsers = state.roomData?.gameSettings?.maxUsers || userIds.length;

    // 1부터 maxUsers까지의 번호를 무작위로 뽑아 할당
    const pool = Array.from({ length: maxUsers }, (_, i) => i + 1);
    const updates = {};
    let colorIndex = 0;

    userIds.forEach((userId) => {
        // pool에서 랜덤으로 하나 뽑아 제거
        if (pool.length === 0) return;
        const pickIdx = Math.floor(Math.random() * pool.length);
        const assigned = pool.splice(pickIdx, 1)[0];

        const color = colors[colorIndex % colors.length];
        updates[userId] = {
            ...state.roomData.users[userId],
            color,
            agentNumber: assigned
        };
        colorIndex++;
    });

    // 로컬 상태 업데이트
    Object.keys(updates).forEach(userId => {
        state.roomData.users[userId] = updates[userId];
        if (!state.pendingTeamChanges) {
            state.pendingTeamChanges = {};
        }
        state.pendingTeamChanges[userId] = updates[userId];
    });
    
    // 화면 업데이트
    renderTeamAssignmentBoard();
}

function clearAllTeams() {
    if (!confirm('모든 팀 배치를 초기화하시겠습니까?')) return;

    const users = state.roomData.users || {};

    // 로컬 상태 업데이트
    Object.keys(users).forEach(userId => {
        state.roomData.users[userId] = { ...state.roomData.users[userId], color: 'unassigned' };
        if (!state.pendingTeamChanges) {
            state.pendingTeamChanges = {};
        }
        state.pendingTeamChanges[userId] = { ...state.roomData.users[userId], color: 'unassigned' };
    });
    
    // 화면 업데이트
    renderTeamAssignmentBoard();
}

function renderColorPicker() {
    const container = document.getElementById('colorPicker');
    let html = '';
    for (const [key, color] of Object.entries(TEAM_COLORS)) {
        html += `
            <div class="color-option color-${key}" data-color="${key}" onclick="window.selectColor('${key}')">
                ${color.kr}
            </div>
        `;
    }
    container.innerHTML = html;
    window.selectColor('red');
}

let selectedColor = 'red';

function selectColor(color) {
    selectedColor = color;
    document.querySelectorAll('.color-option').forEach(el => el.classList.remove('selected'));
    document.querySelector(`[data-color="${color}"]`).classList.add('selected');
}

// ===== Game Page =====
function renderGamePage() {
    if (!state.roomData) return;

    const app = document.getElementById('app');
    const { gameSettings, strategy, users, status } = state.roomData;
    const userCount = Object.keys(users || {}).length;
    const isCreator = state.isRoomCreator;

    // 게임 상태가 'waiting'이면 대기 화면 표시
    if (status === 'waiting') {
        const baseUrl = 'https://colortailcatch.firebaseapp.com';
        const shareLink = `${baseUrl}?room=${state.currentRoom}`;
        
        let html = `
            <h1>🎮 ${gameSettings.roomTitle || '꼬리잡기: THE COLOR'}</h1>
            
            <div style="background: linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%); padding: 3px; border-radius: 12px; margin: 20px auto; max-width: 900px;">
                <div style="background: #161a20; padding: 20px; border-radius: 10px; text-align: center;">
                    <div style="color: #9ca3af; font-size: 0.9rem; margin-bottom: 8px;">👥 현재 참여자</div>
                    <div style="color: #fbbf24; font-size: 2.5rem; font-weight: bold; margin-bottom: 8px;">${userCount}<span style="font-size: 1.5rem;">/${gameSettings.maxUsers}</span></div>
                    <div style="color: #9ca3af; font-size: 0.85rem;">방: <span style="color: #e8f4f8; font-family: monospace;">${state.currentRoom.substring(0, 12)}...</span></div>
                </div>
            </div>
            
            <div class="game-header">
                <button onclick="window.leaveGame()" class="danger" style="padding: 8px 12px; font-size: 0.9rem; margin-left: auto;">나가기</button>
            </div>

            <div class="admin-section" style="max-width: 900px; margin: 0 auto;">
                <h2 style="color: var(--accent-gold); margin-bottom: 20px;">⏳ 게임 대기 중</h2>
                
                ${isCreator ? `
                    <div style="background: #0a4a2e; padding: 20px; border-radius: 8px; margin-bottom: 20px; border: 2px solid #22c55e;">
                        <div style="color: #86efac; font-weight: bold; margin-bottom: 15px;">👨‍💼 팀 배치 (관리자 전용)</div>
                        <div style="display: flex; gap: 10px; margin-bottom: 15px; flex-wrap: wrap;">
                            <button onclick="window.randomizeTeamAssignment()" class="btn-small success" style="background: #16a34a;">🎲 랜덤 배치</button>
                            <button onclick="window.clearAllTeams()" class="btn-small" style="background: #64748b;">🔄 초기화</button>
                        </div>
                        <div id="teamAssignmentBoard" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px;"></div>
                    </div>
                ` : ''}

                <div style="background: #1c1f24; padding: 20px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #3b82f6;">
                    <div style="font-size: 1rem; margin-bottom: 15px; color: var(--text-main);">
                        현재 참가자: <span style="color: var(--accent-blue); font-weight: bold;">${userCount}/${gameSettings.maxUsers}명</span>
                    </div>
                    ${!isCreator ? `
                        <div style="color: var(--text-sub); font-size: 0.95rem;">
                            ⏳ 관리자가 팀을 배정하고 게임을 시작할 때까지 기다려주세요...
                        </div>
                    ` : ''}
                </div>

                ${isCreator ? `
                    <div style="background: #0f4c75; padding: 15px; border-radius: 8px; margin-bottom: 20px; border: 1px solid #3282b8;">
                        <div style="color: #e8f4f8; font-size: 0.85rem; margin-bottom: 8px;">🔗 더 많은 참가자 초대</div>
                        <div style="color: var(--text-sub); font-size: 0.75rem; margin-bottom: 8px;">이 링크를 참가자들에게 공유하세요:</div>
                        <div class="form-row" style="gap: 8px;">
                            <input type="text" value="${shareLink}" readonly style="background: #0f1115; flex: 1; font-family: monospace; font-size: 0.85rem;" id="gameShareLinkInput">
                            <button onclick="window.copyGameShareLink()" class="btn-small success" style="flex: 0 1 auto;">📋 복사</button>
                        </div>
                    </div>
                ` : ''}

                <div class="section-title">👥 참가자 목록</div>
                <div style="background: #161a20; padding: 20px; border-radius: 8px; border: 1px solid var(--border-color); margin-bottom: 30px;">
                    <div id="waitingPlayersList"></div>
                </div>

                ${isCreator ? `
                    <button onclick="window.startGame()" class="success" style="width: 100%; padding: 16px; font-size: 1.1rem;">
                        ▶️ 게임 시작!
                    </button>
                ` : ''}
            </div>
        `;

        app.innerHTML = html;
        renderWaitingPlayersList();
        if (isCreator) {
            renderTeamAssignmentBoard();
        }
        return;
    }



    // 게임 상태가 'active'면 일반 게임 화면 표시
    // 현재 사용자의 팀 정보 찾기
    const currentUserId = state.currentUser?.userId;
    const currentUserData = (users || {})[currentUserId] || {};
    const currentUserColor = currentUserData.color;
    const currentUserNickname = currentUserData.nickname || '알 수 없음';
    
    // 팀 멤버 및 현재 유저 정보 찾기
    let teamColor = null;
    let teamMembers = [];
    let currentUserAgentNumber = null;
    let currentUserTargetTeam = null;

    if (currentUserColor) {
        const strategy = state.roomData.strategy || [];
        const teamInfo = strategy.find(team => team.teamColor === currentUserColor);
        if (teamInfo) {
            teamColor = currentUserColor;
            // 팀 멤버 목록 (agentNumber 포함)
            teamMembers = Object.entries(users)
                .filter(([_, user]) => user.color === currentUserColor)
                .map(([userId, user]) => ({
                    userId,
                    nickname: user.nickname || '알 수 없음',
                    agentNumber: user.agentNumber
                }));

            // 현재 유저의 요원 번호
            currentUserAgentNumber = currentUserData.agentNumber;

            // 현재 팀이 노려야 할 팀(타깃)
            currentUserTargetTeam = teamInfo.target;
        }
    }

    const colorData = currentUserColor ? TEAM_COLORS[currentUserColor] : null;
    const targetData = currentUserTargetTeam ? TEAM_COLORS[currentUserTargetTeam] : null;
    const teamBannerHtml = colorData ? `
        <div style="background: linear-gradient(135deg, ${colorData.hex} 0%, ${colorData.hex}dd 100%); padding: 3px; border-radius: 12px; margin: 20px auto; max-width: 900px;">
            <div style="background: #161a20; padding: 20px; border-radius: 10px;">
                <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 15px; text-align: center;">
                    <div>
                        <div style="color: #9ca3af; font-size: 0.85rem; margin-bottom: 4px;">🎨 팀 색상</div>
                        <div style="color: ${colorData.hex}; font-size: 1.4rem; font-weight: bold;">${colorData.kr}팀</div>
                    </div>
                    <div>
                        <div style="color: #9ca3af; font-size: 0.85rem; margin-bottom: 4px;">🔢 나의 번호</div>
                        <div style="color: ${colorData.hex}; font-size: 1.4rem; font-weight: bold;">${currentUserAgentNumber ? `#${currentUserAgentNumber}` : '배정 대기'}</div>
                    </div>
                    <div>
                        <div style="color: #9ca3af; font-size: 0.85rem; margin-bottom: 4px;">👥 팀원 수</div>
                        <div style="color: ${colorData.hex}; font-size: 1.4rem; font-weight: bold;">${teamMembers.length}명</div>
                    </div>
                </div>
                ${targetData ? `
                    <div style="margin-top: 12px; display:flex; justify-content:center; gap:12px; align-items:center;">
                        <div style="color: #9ca3af; font-size: 0.85rem;">🎯 노려야 할 팀</div>
                        <div style="background:${targetData.hex}; color: white; padding:6px 12px; border-radius:8px; font-weight:700;">${targetData.kr}팀</div>
                    </div>
                ` : ''}
                ${teamMembers.length > 0 ? `
                    <div style="margin-top: 15px; padding-top: 15px; border-top: 1px solid ${colorData.hex}33;">
                        <div style="color: #9ca3af; font-size: 0.85rem; margin-bottom: 8px;">팀원 목록</div>
                        <div style="display: flex; flex-wrap: wrap; gap: 8px; justify-content: center;">
                            ${teamMembers.map((member) => `
                                <div style="background: ${colorData.hex}22; border: 1px solid ${colorData.hex}; padding: 6px 12px; border-radius: 6px; color: ${colorData.hex}; font-size: 0.9rem; font-weight: 500;">
                                    ${member.agentNumber ? `#${member.agentNumber} ` : ''}${member.nickname}
                                </div>
                            `).join('')}
                        </div>
                    </div>
                ` : ''}
            </div>
        </div>
    ` : '';
    
    let html = `
        <h1>🎮 ${gameSettings.roomTitle || '꼬리잡기: THE COLOR'}</h1>
        ${teamBannerHtml}
        <div class="game-header">
            <div class="game-info">
                방: <span>${state.currentRoom.substring(0, 12)}...</span>
            </div>
            <div class="game-info">
                참가자: <span>${userCount}/${gameSettings.maxUsers}</span>
            </div>
            <button onclick="window.leaveGame()" class="danger" style="padding: 8px 12px; font-size: 0.9rem;">나가기</button>
        </div>

        <div class="section-title">🕵️‍♂️ 추리 대시보드</div>
        <div class="strategy-board" id="strategyBoard"></div>

        
        <div class="section-title">🔐 힌트 디코더</div>
        <div class="hint-section" id="hintSection"></div>
    `;

    app.innerHTML = html;
    renderStrategyBoard();
    renderHintSection();
}

function renderWaitingPlayersList() {
    const container = document.getElementById('waitingPlayersList');
    const users = state.roomData.users || {};
    const playerList = Object.entries(users); // [userId, user]
    const isCreator = state.isRoomCreator;
    const gameStatus = state.roomData.status;
    const currentUserId = state.currentUser?.userId;

    if (playerList.length === 0) {
        container.innerHTML = '<p style="color: var(--text-sub);">아직 참가자가 없습니다.</p>';
        return;
    }

    let html = '';
    playerList.forEach(([userId, user], index) => {
        const assignedKey = user.color;
        const colorData = TEAM_COLORS[assignedKey] || { hex: '#64748b', kr: '미배정' };
        const showColor = isCreator || gameStatus === 'active';
        const isCurrentUser = userId === currentUserId;

        const borderColor = (showColor && assignedKey && assignedKey !== 'unassigned') ? colorData.hex : '#2a2d32';
        const dotColor = (showColor && assignedKey && assignedKey !== 'unassigned') ? colorData.hex : '#4b5563';
        const colorLabel = (showColor && assignedKey && assignedKey !== 'unassigned') ? colorData.kr : (gameStatus === 'active' ? '미정' : '');
        
        // 현재 사용자면 하이라이트 스타일 적용
        const highlightBgColor = isCurrentUser ? 'rgba(6, 182, 212, 0.15)' : '#1c1f24';
        const highlightTextColor = isCurrentUser ? '#06d6ff' : 'var(--text-main)';
        const highlightBorder = isCurrentUser ? '3px solid #06d6ff' : `4px solid ${borderColor}`;

        html += `
            <div style="display: flex; align-items: center; gap: 12px; padding: 12px; margin-bottom: 8px; background: ${highlightBgColor}; border-radius: 6px; border-left: ${highlightBorder}; ${isCurrentUser ? 'box-shadow: 0 0 16px rgba(6, 182, 212, 0.5);' : ''}">
                <div style="width: 12px; height: 12px; background: ${dotColor}; border-radius: 50%;"></div>
                <div style="flex: 1; text-align: left;">
                    <div style="color: ${highlightTextColor}; font-weight: bold; ${isCurrentUser ? 'text-shadow: 0 0 10px rgba(6, 182, 212, 0.7);' : ''}">${user.nickname}${isCurrentUser ? ' 👤' : ''}</div>
                    <div style="font-size: 0.8rem; color: ${isCurrentUser ? '#22d3ee' : 'var(--text-sub)'};">${colorLabel}</div>
                </div>
                <div style="font-size: 1.5rem;">✓</div>
            </div>
        `;
    });

    container.innerHTML = html;
}

function renderStrategyBoard() {
    const strategy = state.pendingStrategy || state.roomData?.strategy || [];
    const board = document.getElementById('strategyBoard');
    const usersMap = state.roomData?.users || {};

    function parseSlot(slot) {
        // supports formats: "USER:uid", "COLOR:colorKey", or combined "COLOR:key|USER:uid"
        if (!slot) return { userId: '', colorKey: '' };
        if (typeof slot === 'object' && slot !== null) {
            return { userId: slot.user || '', colorKey: slot.color || '' };
        }
        if (typeof slot !== 'string') return { userId: '', colorKey: '' };

        let userId = '';
        let colorKey = '';
        const parts = slot.split('|');
        parts.forEach(p => {
            if (p.startsWith('USER:')) userId = p.substring(5);
            else if (p.startsWith('COLOR:')) colorKey = p.substring(6);
            else {
                // try detect if it's a user nickname
                const found = Object.entries(usersMap).find(([uid, u]) => u.nickname === p);
                if (found) userId = found[0];
                else if (Object.keys(TEAM_COLORS).includes(p)) colorKey = p;
            }
        });
        return { userId, colorKey };
    }

    let html = '';
    for (let i = 0; i < strategy.length; i++) {
        const team = strategy[i];
        const colorData = TEAM_COLORS[team.teamColor] || { hex: '#64748b', kr: team.teamColor };

        html += `<div class="team-box">`;
        // color display + dropdown (combined)
        html += `<div style="display:flex; align-items:center; gap:8px; margin-bottom:8px; position:relative;">`;
        html += `<div id="team-color-display-${i}" onclick="window.toggleTeamColorMenu(${i})" style="display:flex; align-items:center; gap:8px; padding:6px 8px; border-radius:8px; cursor:pointer; border:1px solid #2a2d32; background:#0f1115;">`;
        html += `<span style="width:14px; height:14px; display:inline-block; border-radius:4px; background:${colorData.hex}; box-shadow:0 0 6px ${colorData.hex}66;"></span>`;
        html += `<span style="color:${colorData.hex}; font-weight:700;">${colorData.kr}</span>`;
        html += `</div>`;

        // dropdown menu (hidden by default)
        html += `<div id="team-color-menu-${i}" style="display:none; position:absolute; top:40px; left:0; background:#0b0d10; border:1px solid #222; padding:8px; border-radius:8px; box-shadow:0 6px 18px rgba(0,0,0,0.6); z-index:1200;">`;
        Object.keys(TEAM_COLORS).forEach(ck => {
            const cd = TEAM_COLORS[ck];
            html += `<div onclick="window.selectTeamColor(${i}, '${ck}')" style="display:flex; align-items:center; gap:8px; padding:6px 8px; cursor:pointer; border-radius:6px;">`;
            html += `<span style="width:14px; height:14px; display:inline-block; border-radius:4px; background:${cd.hex};"></span>`;
            html += `<span style="color:${cd.hex}; font-weight:600;">${cd.kr}</span>`;
            html += `</div>`;
        });
        html += `</div>`;
        html += `</div>`;
        html += `<div class="team-slots">`;

        for (let j = 0; j < team.slots.length; j++) {
            const raw = team.slots[j];
            const slot = parseSlot(raw);
            const userSelectId = `slot-user-${i}-${j}`;
            const colorSelectId = `slot-color-${i}-${j}`;

            html += `<div class="slot-editor" style="display:flex; gap:8px; align-items:center; margin-bottom:8px;">`;

            // User select (always visible)
            html += `<select id="${userSelectId}" class="slot-user-select" onchange="window.updateSlotUser(${i}, ${j}, this.value)">`;
            html += `<option value="">(사용자 선택)</option>`;
            Object.entries(usersMap).forEach(([uid, u]) => {
                const label = `${u.agentNumber ? '#'+u.agentNumber+' ' : ''}${u.nickname}`;
                html += `<option value="${uid}" ${slot.userId===uid ? 'selected':''}>${label}</option>`;
            });
            html += `</select>`;

            html += `</div>`;
        }

        html += `</div></div>`;
    }

    board.innerHTML = html;
}

function renderHintSection() {
    const section = document.getElementById('hintSection');
    const hints = state.gameSettings?.hints || state.roomData.hints || [];
    
    if (hints.length === 0) {
        section.innerHTML = `
            <div style="text-align: center; color: var(--text-sub); padding: 20px;">
                이 게임에는 아직 힌트가 없습니다.
            </div>
        `;
        return;
    }

    // Determine unlocked status for current user's team
    const currentUserId = state.currentUser?.userId;
    const myTeam = state.roomData?.users?.[currentUserId]?.color;
    const unlockedMap = state.roomData?.unlockedHints || {};
    const teamUnlocked = myTeam ? (unlockedMap[myTeam] || {}) : {};

    // Separate unlocked and locked indices so unlocked blocks render first
    const unlockedIndices = [];
    const lockedIndices = [];
    for (let i = 0; i < hints.length; i++) {
        if (teamUnlocked[i]) unlockedIndices.push(i);
        else lockedIndices.push(i);
    }

    let html = '';
    html += `<div class="hint-grid" id="hintGrid">`;

    const renderBlock = (idx, unlocked) => {
        const hint = hints[idx];
        if (unlocked) {
            return `
                <div class="hint-block unlocked" data-idx="${idx}" onclick="event.stopPropagation();">
                    <div class="hint-block-title">힌트 ${idx + 1}</div>
                    <div class="hint-block-body">${escapeHtml(hint.text)}</div>
                </div>
            `;
        } else {
            return `
                <div class="hint-block locked" data-idx="${idx}" onclick="window.attemptUnlockHint(${idx})">
                    <div class="hint-block-title">힌트 ${idx + 1}</div>
                    <div class="hint-block-body">🔒 잠김 - 클릭해 잠금해제</div>
                </div>
            `;
        }
    };

    // Render unlocked first
    unlockedIndices.forEach(i => { html += renderBlock(i, true); });
    lockedIndices.forEach(i => { html += renderBlock(i, false); });

    html += `</div>`;

    section.innerHTML = html;
}

// Helper to escape HTML when inserting hint text
function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Prompt user for password and attempt to unlock the hint
window.attemptUnlockHint = function(hintIndex) {
    // open modal input for password
    showUnlockModal(hintIndex);
};

async function unlockHintWithPassword(hintIndex, password) {
    const hints = state.gameSettings?.hints || state.roomData.hints || [];
    const hint = hints[hintIndex];
    const section = document.getElementById('hintSection');

    if (!hint) {
        alert('해당 힌트를 찾을 수 없습니다.');
        return;
    }

    if (password === hint.password) {
        const roomRef = doc(db, 'rooms', state.currentRoom);
        const currentUserId = state.currentUser?.userId;
        const myTeam = state.roomData?.users?.[currentUserId]?.color;

        if (!myTeam || myTeam === 'unassigned') {
            alert('팀에 배정되어야 힌트를 해금할 수 있습니다.');
            return;
        }

        try {
            // Ensure maxHints is set on the room if missing (prevents denominator showing 0)
            const updates = { [`unlockedHints.${myTeam}.${hintIndex}`]: true };
            if (!state.roomData?.maxHints) {
                updates.maxHints = Array.isArray(hints) ? hints.length : 0;
            }
            await updateDoc(roomRef, updates);
            // re-render immediately for snappier UI
            renderHintSection();
            // animate the newly unlocked block
            setTimeout(() => {
                const grid = document.getElementById('hintGrid');
                if (!grid) return;
                const el = grid.querySelector(`.hint-block[data-idx="${hintIndex}"]`);
                if (el) {
                    el.classList.add('just-unlocked');
                    setTimeout(() => el.classList.remove('just-unlocked'), 1200);
                }
            }, 80);
        } catch (e) {
            console.error('Error unlocking hint:', e);
            alert('힌트 해금 중 오류가 발생했습니다.');
        }
    } else {
        alert('비밀번호가 틀렸습니다.');
    }
}

// Modal UI for unlocking hint
function showUnlockModal(hintIndex) {
    // remove existing modal if any
    const existing = document.getElementById('hintUnlockModal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'hintUnlockModal';
    modal.className = 'modal-overlay';
    modal.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true">
            <div class="modal-header"><h3>힌트 ${hintIndex + 1} 잠금 해제</h3></div>
            <div class="modal-body">
                <p style="color:var(--text-sub); margin-bottom:8px;">비밀번호를 입력하세요.</p>
                <input id="modalHintPwd" type="password" maxlength="20" style="width:100%; padding:10px; background:#0f1115; border:1px solid var(--border-color); color:var(--text-main); border-radius:6px;">
            </div>
            <div class="modal-footer">
                <button class="btn-modal-cancel">취소</button>
                <button class="btn-modal-confirm">해금</button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    const pwdInput = modal.querySelector('#modalHintPwd');
    const btnCancel = modal.querySelector('.btn-modal-cancel');
    const btnConfirm = modal.querySelector('.btn-modal-confirm');

    pwdInput.focus();

    function close() { modal.remove(); }

    btnCancel.addEventListener('click', () => close());
    btnConfirm.addEventListener('click', async () => {
        const val = pwdInput.value.trim();
        if (!val) { alert('비밀번호를 입력하세요.'); return; }
        await unlockHintWithPassword(hintIndex, val);
        close();
    });

    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });
}

// ===== Hint Management =====
function generateRandomPassword() {
    let password = '';
    for (let i = 0; i < 4; i++) {
        password += Math.floor(Math.random() * 10);
    }
    document.getElementById('hintPassword').value = password;
}

function addHint() {
    const text = document.getElementById('hintText').value.trim();
    const password = document.getElementById('hintPassword').value.trim();

    if (!text) {
        alert('힌트 텍스트를 입력해주세요.');
        return;
    }

    if (!password) {
        alert('비밀번호를 입력해주세요.');
        return;
    }

    const hint = {
        id: Date.now(),
        text: text,
        password: password
    };

    gameHints.push(hint);
    document.getElementById('hintText').value = '';
    document.getElementById('hintPassword').value = '';
    renderHintsList();
}

function deleteHint(hintId) {
    if (confirm('이 힌트를 삭제하시겠습니까?')) {
        gameHints = gameHints.filter(h => h.id !== hintId);
        renderHintsList();
    }
}

function editHint(hintId) {
    const hint = gameHints.find(h => h.id === hintId);
    if (!hint) return;

    const text = prompt('힌트 텍스트를 수정하세요:', hint.text);
    if (text !== null && text.trim()) {
        hint.text = text.trim();
        renderHintsList();
    }
}

function editHintPassword(hintId) {
    const hint = gameHints.find(h => h.id === hintId);
    if (!hint) return;

    const password = prompt('비밀번호를 수정하세요:', hint.password);
    if (password !== null && password.trim()) {
        hint.password = password.trim();
        renderHintsList();
    }
}

function renderHintsList() {
    const container = document.getElementById('hintListContainer');
    
    if (gameHints.length === 0) {
        container.innerHTML = '<div style="color: var(--text-sub); text-align: center; padding: 20px;">아직 추가된 힌트가 없습니다.</div>';
        return;
    }

    let html = '';
    gameHints.forEach((hint, index) => {
        html += `
            <div class="hint-item">
                <div class="hint-item-header">
                    <strong style="color: var(--accent-gold);">힌트 ${index + 1}</strong>
                </div>
                <div class="hint-item-content">
                    <input type="text" value="${hint.text}" readonly style="background: #0f1115;">
                    <input type="text" value="${hint.password}" readonly style="background: #0f1115;">
                </div>
                <div class="hint-item-buttons">
                    <button onclick="window.editHint(${hint.id})" class="btn-small" style="background: #3b82f6;">📝 텍스트</button>
                    <button onclick="window.editHintPassword(${hint.id})" class="btn-small" style="background: #a855f7;">🔐 비번</button>
                    <button onclick="window.deleteHint(${hint.id})" class="btn-small danger">❌ 삭제</button>
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
}

function exportHints() {
    const data = {
        hints: gameHints,
        exportedAt: new Date().toISOString()
    };

    const jsonString = JSON.stringify(data, null, 2);
    document.getElementById('jsonImport').value = jsonString;

    navigator.clipboard.writeText(jsonString).then(() => {
        showCopyNotification('✅ 설정이 복사되었습니다!');
    }).catch(() => {
        alert('클립보드 복사에 실패했습니다. 직접 복사해주세요.');
    });
}

function importHints() {
    const jsonString = document.getElementById('jsonImport').value.trim();

    if (!jsonString) {
        alert('JSON 데이터를 입력해주세요.');
        return;
    }

    try {
        const data = JSON.parse(jsonString);
        
        if (!Array.isArray(data.hints)) {
            alert('유효한 형식이 아닙니다. hints 배열이 필요합니다.');
            return;
        }

        for (const hint of data.hints) {
            if (!hint.text || !hint.password) {
                alert('모든 힌트는 text와 password를 가져야 합니다.');
                return;
            }
        }

        gameHints = data.hints;
        document.getElementById('jsonImport').value = '';
        renderHintsList();
        alert('✅ 설정이 성공적으로 가져와졌습니다!');
    } catch (error) {
        alert('❌ JSON 형식이 올바르지 않습니다: ' + error.message);
    }
}

// ===== Game Functions =====
async function enterGame() {
    const nickname = document.getElementById('nickname').value.trim();
    const messageEl = document.getElementById('gatewayMessage');

    if (!nickname) {
        messageEl.innerHTML = '<div class="error-message">❌ 닉네임을 입력해주세요.</div>';
        return;
    }

    try {
        const roomRef = doc(db, 'rooms', state.currentRoom);

        // 트랜잭션으로 안전하게 번호 할당 및 사용자 등록
        const txResult = await runTransaction(db, async (transaction) => {
            const roomSnap = await transaction.get(roomRef);
            if (!roomSnap.exists()) {
                throw new Error('NO_ROOM');
            }

            const data = roomSnap.data();
            const currentUsers = Object.keys(data.users || {}).length;
            const maxUsers = data.gameSettings.maxUsers;

            if (currentUsers >= maxUsers) {
                throw new Error('FULL');
            }

            const usedNumbers = Object.values(data.users || {})
                .map(u => u.agentNumber)
                .filter(n => n !== undefined && n !== null);

            const availableNumbers = [];
            for (let i = 1; i <= maxUsers; i++) {
                if (!usedNumbers.includes(i)) availableNumbers.push(i);
            }

            if (availableNumbers.length === 0) {
                throw new Error('NO_NUMBER');
            }

            const assignedNumber = availableNumbers[Math.floor(Math.random() * availableNumbers.length)];
            const userId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            const userData = {
                nickname,
                color: 'unassigned',
                agentNumber: assignedNumber,
                joinedAt: new Date().toISOString()
            };

            // 방 문서에 사용자 추가
            transaction.update(roomRef, { [`users.${userId}`]: userData });

            // users/{userId}/games 문서도 트랜잭션으로 생성하여 재입장 시 상태를 보존
            const userGamesRef = doc(db, 'users', userId, 'games', state.currentRoom);
            transaction.set(userGamesRef, {
                roomId: state.currentRoom,
                roomTitle: data.roomTitle,
                gameSettings: data.gameSettings,
                status: 'waiting',
                users: { [userId]: userData },
                hints: [],
                createdAt: new Date().toISOString()
            });

            return { userId, userData, gameSettings: data.gameSettings };
        });

        // 트랜잭션 성공 시 로컬 상태 업데이트
        const updatedRoomSnap = await getDoc(roomRef);
        state.roomData = updatedRoomSnap.data();

        state.currentUser = { userId: txResult.userId, nickname, color: 'unassigned', agentNumber: txResult.userData.agentNumber };
        state.gameSettings = txResult.gameSettings;
        state.currentPage = 'game';
        saveGameSession();
        subscribeToRoom();
        renderApp();
    } catch (error) {
        console.error('Error entering game (transaction):', error);
        if (error.message === 'NO_ROOM') {
            document.getElementById('gatewayMessage').innerHTML = '<div class="error-message">❌ 존재하지 않는 방입니다.</div>';
        } else if (error.message === 'FULL') {
            document.getElementById('gatewayMessage').innerHTML = '<div class="error-message">❌ 방이 가득 찼습니다.</div>';
        } else if (error.message === 'NO_NUMBER') {
            document.getElementById('gatewayMessage').innerHTML = '<div class="error-message">❌ 사용할 수 있는 번호가 없습니다.</div>';
        } else {
            document.getElementById('gatewayMessage').innerHTML = '<div class="error-message">❌ 입장 중 오류가 발생했습니다.</div>';
        }
    }
}

function subscribeToRoom() {
    // prevent duplicate subscriptions to the same room
    if (state.subscribedRoom === state.currentRoom && state.unsubscribe) {
        console.debug('subscribeToRoom: already subscribed to', state.currentRoom);
        return;
    }

    // If an old unsubscribe exists, call it and clear state to avoid leaks
    if (state.unsubscribe) {
        try {
            if (typeof state.unsubscribe === 'function') {
                console.debug('subscribeToRoom: calling previous unsubscribe');
                state.unsubscribe();
            } else {
                console.warn('subscribeToRoom: previous unsubscribe is not a function', state.unsubscribe);
            }
        } catch (e) {
            console.error('subscribeToRoom: error calling previous unsubscribe', e);
        }
        state.unsubscribe = null;
        state.subscribedRoom = null;
    }

    const roomRef = doc(db, 'rooms', state.currentRoom);
    let previousUserCount = Object.keys(state.roomData?.users || {}).length;
    let previousStatus = state.roomData?.status;
    // serialize fields to detect changes that don't affect user count
    let previousUnlocked = JSON.stringify(state.roomData?.unlockedHints || {});
    let previousUsersJson = JSON.stringify(state.roomData?.users || {});
    let previousStrategyJson = JSON.stringify(state.roomData?.strategy || {});
    
    console.debug('subscribeToRoom: creating onSnapshot for', state.currentRoom);
    // Mark as subscribed immediately to prevent duplicate subscribe calls
    state.subscribedRoom = state.currentRoom;
    state.unsubscribe = onSnapshot(roomRef, (snapshot) => {
        if (snapshot.exists()) {
            const newData = snapshot.data();
            const currentUserCount = Object.keys(newData.users || {}).length;
            const currentStatus = newData.status;
            
            // 게임 상태가 변경되었을 때 처리
            if (previousStatus !== currentStatus) {
                previousStatus = currentStatus;
                state.roomData = newData;
                
                // 대기 상태에서 진행 중으로 변경되었을 때 게임 페이지로 이동
                if (currentStatus === 'active') {
                    state.currentPage = 'game';
                    renderApp();
                    return;
                }
            }
            
            // 관리 페이지에서는 새 스냅샷이 올 때마다 즉시 렌더링하여 참가자/팀 변동을 빠르게 반영
            if (state.currentPage === 'manage') {
                state.roomData = newData;
                renderManagePage();
                previousUserCount = currentUserCount;
                previousUnlocked = JSON.stringify(newData.unlockedHints || {});
                previousUsersJson = JSON.stringify(newData.users || {});
                previousStrategyJson = JSON.stringify(newData.strategy || {});
            } else if (state.currentPage === 'game') {
                // 게임 페이지은 항상 업데이트
                state.roomData = newData;
                // If this user has local pending edits, load them so they persist across reloads
                if (!state.isRoomCreator && !state.pendingStrategy) {
                    const loaded = loadPendingStrategyFromLocal();
                    if (loaded) {
                        state.pendingStrategy = loaded;
                        state.roomData = state.roomData || {};
                        state.roomData.strategy = loaded;
                    }
                }
                renderGamePage();
            }
        }
    });
    console.debug('subscribeToRoom: onSnapshot created for', state.currentRoom);
}

function editSlot(teamIdx, slotIdx) {
    const currentValue = state.roomData.strategy[teamIdx].slots[slotIdx] || '';
    const input = prompt('편집할 값을 입력하세요:', currentValue);
    
    if (input !== null) {
        const newStrategy = JSON.parse(JSON.stringify(state.roomData.strategy));
        newStrategy[teamIdx].slots[slotIdx] = input.trim();
        if (state.isRoomCreator) {
            updateDoc(doc(db, 'rooms', state.currentRoom), {
                strategy: newStrategy
            }).catch(err => console.error('Error updating slot:', err));
        } else {
            state.pendingStrategy = newStrategy;
            state.roomData = state.roomData || {};
            state.roomData.strategy = newStrategy;
            savePendingStrategyToLocal();
            renderStrategyBoard();
        }
    }
}

function displaySelectedHint() {
    const selector = document.getElementById('hintSelector');
    const index = selector.value;

    if (index === '') {
        document.getElementById('hintOutput').textContent = '힌트를 선택하세요...';
        document.getElementById('hintPassword').value = '';
        return;
    }

    const hints = state.gameSettings?.hints || state.roomData.hints || [];
    const hint = hints[index];

    if (hint) {
        // 이미 같은 팀에서 해금되어 있는지 확인
        const currentUserId = state.currentUser?.userId;
        const myTeam = state.roomData?.users?.[currentUserId]?.color;
        const unlockedMap = state.roomData?.unlockedHints || {};
        const isUnlocked = myTeam && unlockedMap[myTeam] && unlockedMap[myTeam][index];

        if (isUnlocked) {
            document.getElementById('hintOutput').textContent = `🔓 ${hint.text}`;
            document.getElementById('hintOutput').style.color = 'var(--success)';
        } else {
            document.getElementById('hintOutput').textContent = `힌트 ${parseInt(index) + 1} 잠금 해제됨`;
            document.getElementById('hintOutput').style.color = '';
        }

        document.getElementById('hintPassword').value = '';
        document.getElementById('hintPassword').focus();
    }
}

async function unlockHint() {
    const selector = document.getElementById('hintSelector');
    const hintIndex = selector.value;
    const passwordInput = document.getElementById('hintPassword');
    const output = document.getElementById('hintOutput');

    if (hintIndex === '') {
        output.textContent = '❌ 힌트를 먼저 선택해주세요.';
        return;
    }

    const hints = state.gameSettings?.hints || state.roomData.hints || [];
    const hint = hints[hintIndex];

    if (!hint) {
        output.textContent = '❌ 해당 힌트를 찾을 수 없습니다.';
        return;
    }

    if (passwordInput.value === hint.password) {
        // 올바른 비밀번호: 같은 팀 전체 해금 상태를 Firestore에 저장
        const roomRef = doc(db, 'rooms', state.currentRoom);
        const currentUserId = state.currentUser?.userId;
        const myTeam = state.roomData?.users?.[currentUserId]?.color;

        if (!myTeam || myTeam === 'unassigned') {
            output.textContent = '❌ 팀에 배정되어야 힌트를 해금할 수 있습니다.';
            output.style.color = 'var(--danger)';
            passwordInput.value = '';
            return;
        }

        try {
            // set unlockedHints.{team}.{hintIndex} = true
            await updateDoc(roomRef, { [`unlockedHints.${myTeam}.${hintIndex}`]: true });
            // 로컬 UI 업데이트는 onSnapshot이 반영해줄 것
            output.textContent = `🔓 ${hint.text}`;
            output.style.color = 'var(--success)';
            passwordInput.value = '';
        } catch (e) {
            console.error('Error unlocking hint:', e);
            output.textContent = '❌ 힌트 해금 중 오류가 발생했습니다.';
            output.style.color = 'var(--danger)';
            passwordInput.value = '';
        }
    } else {
        output.textContent = '❌ 비밀번호가 틀렸습니다.';
        output.style.color = 'var(--danger)';
        passwordInput.value = '';
    }
}

async function leaveGame() {
    if (state.unsubscribe) {
        try { state.unsubscribe(); } catch (e) { console.warn('unsubscribe failed', e); }
        state.unsubscribe = null;
        state.subscribedRoom = null;
    }
    clearGameSession();
    
    try {
        const roomRef = doc(db, 'rooms', state.currentRoom);
        const roomSnap = await getDoc(roomRef);
        const userId = state.currentUser?.userId;

        if (roomSnap.exists()) {
            const userData = roomSnap.data();
            const newUsers = { ...userData.users };
            delete newUsers[userId];

            await updateDoc(roomRef, { users: newUsers });

            // 사용자의 games 컬렉션에 저장된 게임 정보가 있으면 삭제하여
            // 재입장 시 번호가 회수되도록 합니다.
            if (userId) {
                try {
                    await deleteDoc(doc(db, 'users', userId, 'games', state.currentRoom));
                } catch (e) {
                    console.warn('users/{userId}/games deletion failed (may not exist):', e);
                }
            }
        }
    } catch (error) {
        console.error('Error leaving game:', error);
    }

    state.currentRoom = null;
    state.currentUser = null;
    state.isRoomCreator = false;
    state.currentPage = 'home';
    renderApp();
}

// ===== Navigation Functions =====
function goHome() {
    state.currentRoom = null;
    state.isRoomCreator = false;
    gameHints = [];
    state.currentPage = 'home';
    renderApp();
}

function goToCreate() {
    if (!getUserInfo()) {
        // 로그인하지 않았으면 로그인 페이지로 이동
        state.currentPage = 'login';
        renderApp();
        return;
    }
    state.currentPage = 'create';
    renderApp();
}

function goToLogin() {
    state.currentPage = 'login';
    renderApp();
}

function goToMyGames() {
    state.currentPage = 'myGames';
    renderApp();
    closeUserMenu();
}

function loadMyGame(roomId) {
    state.currentRoom = roomId;
    state.currentPage = 'manage';
    state.isRoomCreator = true;
    saveGameSession();

    getDoc(doc(db, 'rooms', roomId)).then((docSnap) => {
        if (docSnap.exists()) {
            const roomData = docSnap.data();
            state.gameSettings = roomData.gameSettings;
            state.roomData = roomData;  // 추가: state.roomData 설정
            gameHints = roomData.hints || [];
            renderApp();
            // subscribeToRoom 호출로 실시간 업데이트 시작
            subscribeToRoom();
        } else {
            alert('게임을 찾을 수 없습니다.');
            goHome();
        }
    }).catch((error) => {
        console.error('Error loading game:', error);
        alert('게임 로드에 실패했습니다.');
        goHome();
    });
}

function exitManageGame() {
    console.log('exitManageGame invoked');
    clearGameSession();
    state.currentRoom = null;
    state.currentPage = 'home';
    if (state.unsubscribe) {
        try { state.unsubscribe(); } catch (e) { console.warn('unsubscribe failed', e); }
        state.unsubscribe = null;
        state.subscribedRoom = null;
    }
    renderApp();
}

function backToHome() {
    state.currentRoom = null;
    state.currentPage = 'home';
    renderApp();
}

async function startGameSession() {
    try {
        const hints = gameHints || [];
        // Prepare payload: always persist the current users and strategy from state.roomData
        const updatePayload = {
            hints: hints,
            // Persist total number of hints when starting the game so admin UI can use a stable max value
            maxHints: Array.isArray(hints) ? hints.length : 0,
            status: 'active'
        };

        // Merge users: start from current state.roomData.users then apply any pending changes
        const currentUsers = state.roomData?.users ? { ...state.roomData.users } : {};
        if (state.pendingTeamChanges) {
            Object.keys(state.pendingTeamChanges).forEach(userId => {
                currentUsers[userId] = state.pendingTeamChanges[userId];
            });
            state.pendingTeamChanges = null;
        }
        updatePayload.users = currentUsers;

        // Strategy: prefer pendingStrategy (unstored edits), otherwise use state.roomData.strategy
        if (state.pendingStrategy) {
            updatePayload.strategy = state.pendingStrategy;
            state.pendingStrategy = null;
            // clear local copy because admin persisted it
            clearPendingStrategyLocal();
        } else if (state.roomData && state.roomData.strategy) {
            updatePayload.strategy = state.roomData.strategy;
        }

        await updateDoc(doc(db, 'rooms', state.currentRoom), updatePayload);

        // 관리자면 진행중 관리 페이지로, 일반 참가자면 게이트웨이로
        if (state.isRoomCreator) {
            state.currentPage = 'manage';
        } else {
            state.currentPage = 'gateway';
        }
        renderApp();
    } catch (error) {
        console.error('Error starting game:', error);
        alert('❌ 게임 시작에 실패했습니다.');
    }
}

async function stopGame() {
    console.log('stopGame invoked');
    try {
        await updateDoc(doc(db, 'rooms', state.currentRoom), {
            status: 'waiting'  // 게임 상태를 대기 상태로 변경
        });
        alert('⏹️ 게임이 중단되었습니다.');
        renderApp();
    } catch (error) {
        console.error('Error stopping game:', error);
        alert('❌ 게임 중단에 실패했습니다.');
    }
}

function startGame() {
    // 게임을 시작하는 버튼 - 대기 화면에서 상태를 'active'로 변경
    try {
        // 게임을 시작하기 전에 모든 플레이어가 팀을 배정받았는지 확인
        const users = state.roomData.users || {};
        const unassignedUsers = Object.values(users).filter(user => user.color === 'unassigned');
        
        if (unassignedUsers.length > 0) {
            alert(`❌ 모든 플레이어에게 팀을 배정해주세요.\n\n현재 미배정: ${unassignedUsers.length}명`);
            return;
        }

        startGameSession();
    } catch (error) {
        console.error('Error starting game:', error);
        alert('❌ 게임 시작에 실패했습니다.');
    }
}

function joinGameDirectly() {
    const roomId = document.getElementById('joinRoomId').value.trim();
    if (!roomId) {
        alert('방 번호를 입력해주세요.');
        return;
    }
    
    const extractedRoomId = roomId.includes('?room=') ? roomId.split('?room=')[1] : roomId;
    state.currentRoom = extractedRoomId;
    state.isRoomCreator = false;
    state.currentPage = 'gateway';
    saveGameSession();
    renderApp();
}

function copyRoomCode() {
    const roomCode = document.getElementById('roomCodeInput').value;
    navigator.clipboard.writeText(roomCode).then(() => {
        showCopyNotification('✅ 방 번호가 복사되었습니다!');
    }).catch(() => {
        alert('복사에 실패했습니다.');
    });
}

function copyShareLink() {
    const shareLink = document.getElementById('shareLinkInput').value;
    navigator.clipboard.writeText(shareLink).then(() => {
        showCopyNotification('✅ 공유 링크가 복사되었습니다!');
    }).catch(() => {
        alert('복사에 실패했습니다.');
    });
}

function copyGameShareLink() {
    const shareLink = document.getElementById('gameShareLinkInput').value;
    navigator.clipboard.writeText(shareLink).then(() => {
        showCopyNotification('✅ 공유 링크가 복사되었습니다!');
    }).catch(() => {
        alert('복사에 실패했습니다.');
    });
}

function showCopyNotification(message) {
    const notification = document.createElement('div');
    notification.className = 'copy-notification';
    notification.textContent = message;
    document.body.appendChild(notification);

    setTimeout(() => {
        notification.remove();
    }, 2000);
}

// ===== Auth Functions =====
async function handleGoogleLogin() {
    try {
        await signInWithGoogle();
        state.currentPage = 'home';
        renderApp();
    } catch (error) {
        console.error('Login error:', error);
        alert('로그인에 실패했습니다.');
    }
}

async function handleLogout() {
    try {
        await logout();
        if (state.unsubscribe) state.unsubscribe();
        state.currentPage = 'home';  // home 페이지로 이동
        state.currentRoom = null;
        renderApp();
    } catch (error) {
        console.error('Logout error:', error);
        alert('로그아웃에 실패했습니다.');
    }
}

function toggleUserMenu() {
    const menu = document.getElementById('userMenu');
    if (menu) {
        menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
    }
}

function closeUserMenu() {
    const menu = document.getElementById('userMenu');
    if (menu) {
        menu.style.display = 'none';
    }
}

// ===== Utility Functions =====
window.addEventListener('load', () => {
    // URL 파라미터에서 room, name, color 자동 추출
    const urlParams = new URLSearchParams(window.location.search);
    const roomParam = urlParams.get('room');
    const nameParam = urlParams.get('name');
    const colorParam = urlParams.get('color');
    
    if (roomParam && nameParam && colorParam) {
        // 방, 이름, 색상이 모두 있으면 자동 입장
        state.currentRoom = roomParam;
        state.isRoomCreator = false;
        state.currentPage = 'game';
        selectedColor = colorParam;
        
        // 자동으로 게임에 입장
        autoEnterGame(nameParam, colorParam);
    } else if (roomParam) {
        // 방만 있으면 gateway 페이지로 이동
        state.currentRoom = roomParam;
        state.isRoomCreator = false;
        state.currentPage = 'gateway';
        renderApp();
    } else {
        renderApp();
    }
});

async function autoEnterGame(nickname, color) {
    try {
        const roomRef = doc(db, 'rooms', state.currentRoom);
        const roomSnap = await getDoc(roomRef);

        if (!roomSnap.exists()) {
            alert('❌ 존재하지 않는 방입니다.');
            goHome();
            return;
        }

        const data = roomSnap.data();
        const currentUsers = Object.keys(data.users || {}).length;
        const maxUsers = data.gameSettings.maxUsers;

        if (currentUsers >= maxUsers) {
            alert(`❌ 방이 가득 찼습니다. (${currentUsers}/${maxUsers})`);
            goHome();
            return;
        }

        const userId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        const userData = {
            nickname,
            color: color,
            joinedAt: new Date().toISOString()
        };

        await updateDoc(roomRef, {
            [`users.${userId}`]: userData
        });

        const updatedRoom = (await getDoc(roomRef)).data();
        let slotFilled = false;

        for (let teamIdx = 0; teamIdx < updatedRoom.strategy.length; teamIdx++) {
            for (let slotIdx = 0; slotIdx < updatedRoom.strategy[teamIdx].slots.length; slotIdx++) {
                if (!updatedRoom.strategy[teamIdx].slots[slotIdx]) {
                    updatedRoom.strategy[teamIdx].slots[slotIdx] = nickname;
                    slotFilled = true;
                    break;
                }
            }
            if (slotFilled) break;
        }

        if (slotFilled) {
            await updateDoc(roomRef, { strategy: updatedRoom.strategy });
        }

        state.currentUser = { userId, nickname, color: color };
        state.gameSettings = data.gameSettings;
        subscribeToRoom();
        renderApp();
    } catch (error) {
        console.error('Error entering game:', error);
        alert('❌ 입장 중 오류가 발생했습니다.');
        goHome();
    }
}
// ===== Auth Callback Setup =====
setRenderAppCallback(() => renderApp());

// ===== Global Functions =====
window.renderApp = renderApp;
window.goHome = goHome;
window.goToLogin = goToLogin;
window.goToCreate = goToCreate;
window.goToMyGames = goToMyGames;
window.loadMyGame = loadMyGame;
window.deleteGame = deleteGame;
window.exitManageGame = exitManageGame;
window.backToHome = backToHome;
window.createGame = createGame;
window.startGameSession = startGameSession;
window.stopGame = stopGame;
window.startGame = startGame;
window.joinGameDirectly = joinGameDirectly;
window.selectColor = selectColor;
window.enterGame = enterGame;
window.leaveGame = leaveGame;
window.editSlot = editSlot;
window.displaySelectedHint = displaySelectedHint;
window.unlockHint = unlockHint;
window.generateRandomPassword = generateRandomPassword;
window.addHint = addHint;
window.deleteHint = deleteHint;
window.editHint = editHint;
window.editHintPassword = editHintPassword;
window.exportHints = exportHints;
window.importHints = importHints;
window.copyRoomCode = copyRoomCode;
window.copyShareLink = copyShareLink;
window.copyGameShareLink = copyGameShareLink;
window.handleGoogleLogin = handleGoogleLogin;
window.handleLogout = handleLogout;
window.toggleUserMenu = toggleUserMenu;
window.closeUserMenu = closeUserMenu;
window.renderTeamAssignmentBoard = renderTeamAssignmentBoard;
window.renderFoodChainBoard = renderFoodChainBoard;
window.handleDragStart = handleDragStart;
window.handleDragOver = handleDragOver;
window.handleDrop = handleDrop;
window.handleFoodChainDragStart = handleFoodChainDragStart;
window.handleFoodChainDragOver = handleFoodChainDragOver;
window.handleFoodChainDragEnd = handleFoodChainDragEnd;
window.handleFoodChainDragLeave = handleFoodChainDragLeave;
window.handleFoodChainDropBetween = handleFoodChainDropBetween;
window.assignPlayerToTeam = assignPlayerToTeam;
window.randomizeTeamAssignment = randomizeTeamAssignment;
window.clearAllTeams = clearAllTeams;
// Slot editing handlers for 추리 대시보드
window.handleSlotTypeChange = function(teamIdx, slotIdx, newType) {
    const strategy = JSON.parse(JSON.stringify(state.roomData.strategy));
    strategy[teamIdx].slots[slotIdx] = '';
    if (state.isRoomCreator) {
        updateDoc(doc(db, 'rooms', state.currentRoom), { strategy }).catch(e => console.error(e));
    } else {
        // non-admin: keep changes local only
        state.pendingStrategy = strategy;
        state.roomData = state.roomData || {};
        state.roomData.strategy = strategy;
        savePendingStrategyToLocal();
        renderStrategyBoard();
    }
};

window.updateSlotUser = function(teamIdx, slotIdx, userId) {
    const strategy = JSON.parse(JSON.stringify(state.roomData.strategy));
    const existing = strategy[teamIdx].slots[slotIdx] || '';
    // merge with existing color if any
    let colorPart = '';
    if (typeof existing === 'string') {
        const parts = existing.split('|');
        parts.forEach(p => { if (p.startsWith('COLOR:')) colorPart = p; });
    }
    strategy[teamIdx].slots[slotIdx] = (colorPart ? colorPart + '|' : '') + (userId ? `USER:${userId}` : '');
    if (state.isRoomCreator) {
        updateDoc(doc(db, 'rooms', state.currentRoom), { strategy }).catch(e => console.error(e));
    } else {
        // non-admin: apply locally only
        state.pendingStrategy = strategy;
        state.roomData = state.roomData || {};
        state.roomData.strategy = strategy;
        savePendingStrategyToLocal();
        renderStrategyBoard();
    }
};

window.updateSlotColor = function(teamIdx, slotIdx, colorKey) {
    // Deprecated: per-slot color is no longer used. Use team-level color selector.
    console.warn('updateSlotColor is deprecated; use updateTeamColor(teamIdx, colorKey) instead.');
};

window.updateTeamColor = function(teamIdx, colorKey) {
    const strategy = JSON.parse(JSON.stringify(state.roomData.strategy));
    if (!strategy[teamIdx]) return;
    strategy[teamIdx].teamColor = colorKey || strategy[teamIdx].teamColor;
    // recompute targets in circular fashion
    strategy.forEach((t, i) => {
        t.target = strategy[(i + 1) % strategy.length].teamColor;
    });
    if (state.isRoomCreator) {
        updateDoc(doc(db, 'rooms', state.currentRoom), { strategy }).catch(e => console.error(e));
    } else {
        // non-admin: local only
        state.pendingStrategy = strategy;
        state.roomData = state.roomData || {};
        state.roomData.strategy = strategy;
        savePendingStrategyToLocal();
        renderStrategyBoard();
    }
};

window.toggleTeamColorMenu = function(teamIdx) {
    const menu = document.getElementById(`team-color-menu-${teamIdx}`);
    if (!menu) return;
    menu.style.display = (menu.style.display === 'none' || menu.style.display === '') ? 'block' : 'none';
};

window.selectTeamColor = function(teamIdx, colorKey) {
    // hide menu
    const menu = document.getElementById(`team-color-menu-${teamIdx}`);
    if (menu) menu.style.display = 'none';
    // set color
    window.updateTeamColor(teamIdx, colorKey);
    // update display immediately
    const display = document.getElementById(`team-color-display-${teamIdx}`);
    if (display) {
        const cd = TEAM_COLORS[colorKey] || { hex: '#64748b', kr: colorKey };
        const span = display.querySelector('span');
        if (span) span.style.background = cd.hex;
        display.querySelector('span + span')?.replaceWith(document.createElement('span'));
        display.querySelectorAll('span')[1].textContent = cd.kr;
        display.querySelectorAll('span')[1].style.color = cd.hex;
    }
};

window.updateSlotText = function(teamIdx, slotIdx, text) {
    const strategy = JSON.parse(JSON.stringify(state.roomData.strategy));
    strategy[teamIdx].slots[slotIdx] = text && text.trim() ? `TEXT:${text.trim()}` : '';
    if (state.isRoomCreator) {
        updateDoc(doc(db, 'rooms', state.currentRoom), { strategy }).catch(e => console.error(e));
    } else {
        state.pendingStrategy = strategy;
        state.roomData = state.roomData || {};
        state.roomData.strategy = strategy;
        savePendingStrategyToLocal();
        renderStrategyBoard();
    }
};

// ===== Session Recovery on Page Load =====
function initializeSessionRecovery() {
    const urlParams = new URLSearchParams(window.location.search);
    const roomIdFromUrl = urlParams.get('room');
    const session = loadGameSession();
    
    let roomToJoin = null;
    let isCreator = false;
    let autoEnter = false;
    let savedUserId = null;
    let savedNickname = null;
    
    // URL에서 room 파라미터가 있으면 우선 (링크 공유)
    if (roomIdFromUrl) {
        roomToJoin = roomIdFromUrl;
        isCreator = false;
    } else if (session && session.userId && session.nickname) {
        // 로컬 스토리지 세션에 userId와 nickname이 있으면 자동 입장
        roomToJoin = session.roomId;
        isCreator = false;
        autoEnter = true;
        savedUserId = session.userId;
        savedNickname = session.nickname;
    }
    
    // 방에 입장해야 하면 게이트웨이로 이동
    if (roomToJoin) {
        state.currentRoom = roomToJoin;
        state.isRoomCreator = isCreator;
        state.currentPage = 'gateway';
        renderApp();
        
        // 저장된 정보가 있으면 자동 입장
        if (autoEnter && savedUserId && savedNickname) {
            setTimeout(() => {
                autoEnterGameWithSession(savedUserId, savedNickname);
            }, 500);
        }
    } else {
        // 기본 홈 페이지
        state.currentPage = 'home';
        renderApp();
    }
}

// 저장된 세션으로 자동 입장
async function autoEnterGameWithSession(userId, nickname) {
    const messageEl = document.getElementById('gatewayMessage');
    const nicknameInput = document.getElementById('nickname');
    const joinBtn = document.getElementById('joinBtn');
    
    if (!messageEl || !nicknameInput) return; // 게이트웨이 페이지가 아니면 무시
    
    try {
        const roomRef = doc(db, 'rooms', state.currentRoom);
        const roomSnap = await getDoc(roomRef);

        if (!roomSnap.exists()) {
            console.warn('Room not found, letting user enter manually');
            // 방이 없으면 수동 입장 허용
            joinBtn.disabled = false;
            return;
        }

        const data = roomSnap.data();
        const users = data.users || {};
        
        // 이전 userId가 아직 방에 있으면 그대로 사용, 없으면 새로 생성
        if (users[userId]) {
            // 이미 방에 있는 사용자
            state.currentUser = { userId, nickname, color: users[userId].color };
            state.gameSettings = data.gameSettings;
            state.currentPage = 'game';
            subscribeToRoom();
            renderApp();
            return;
        } else {
            // 방에 없으면 새로 추가
            const currentUsers = Object.keys(users).length;
            const maxUsers = data.gameSettings.maxUsers;

            if (currentUsers >= maxUsers) {
                console.warn('Room is full');
                joinBtn.disabled = false;
                return;
            }

            const userData = {
                nickname,
                color: 'unassigned',
                joinedAt: new Date().toISOString()
            };

            await updateDoc(roomRef, {
                [`users.${userId}`]: userData
            });

            state.currentUser = { userId, nickname, color: 'unassigned' };
            state.gameSettings = data.gameSettings;
            state.currentPage = 'game';
            subscribeToRoom();
            renderApp();
            return;
        }
    } catch (error) {
        console.warn('Auto-enter failed, allowing manual entry:', error);
        // 오류 발생 시 사용자가 수동으로 입장하도록 허용
        joinBtn.disabled = false;
        nicknameInput.disabled = false;
    }
}

// 문서 로드 후 세션 복구
document.addEventListener('DOMContentLoaded', () => {
    // auth.js가 초기화된 후에 호출되어야 함
    setTimeout(initializeSessionRecovery, 100);
});

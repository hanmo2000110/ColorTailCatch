import { auth, db, googleProvider, signInWithGoogle, logout, getUserId, getUserInfo, currentUser } from './auth.js';
import { collection, doc, setDoc, getDoc, onSnapshot, updateDoc, deleteDoc, query, where, getDocs } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

// ===== Global State =====
const state = {
    currentPage: 'home',  // 초기 페이지: 홈 (로그인 강제 안함)
    currentRoom: null,
    currentUser: null,
    gameSettings: null,
    roomData: null,
    unsubscribe: null,
    isRoomCreator: false
};

const AGENTS = Array.from({ length: 15 }, (_, i) => `요원 ${i + 1}`);
const TEAM_COLORS = {
    red: { name: '빨강', hex: '#ef4444', kr: '빨강' },
    blue: { name: '파랑', hex: '#3b82f6', kr: '파랑' },
    yellow: { name: '노랑', hex: '#eab308', kr: '노랑' },
    green: { name: '초록', hex: '#22c55e', kr: '초록' },
    purple: { name: '보라', hex: '#a855f7', kr: '보라' }
};
const colorKeys = Object.keys(TEAM_COLORS);

let gameHints = [];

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
    `;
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
        status: 'active'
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
            hints: [],
            createdAt: new Date().toISOString()
        });

        state.currentRoom = roomId;
        state.gameSettings = gameSettings;
        state.isRoomCreator = true;
        state.currentPage = 'manage';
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
    
    app.innerHTML = `
        <h1>⚙️ 게임 관리</h1>
        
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

            <div style="margin-top: 30px; display: flex; gap: 10px; flex-wrap: wrap;">
                <button onclick="window.exitManageGame()" style="flex: 1; padding: 12px; min-width: 120px;">← 나가기</button>
                <button onclick="window.startGameSession()" class="success" style="flex: 1; padding: 12px; font-size: 1.1rem; min-width: 120px;">게임 시작!</button>
            </div>
        </div>
    `;

    renderHintsList();
}

// ===== Gateway Page =====
function renderGatewayPage() {
    const app = document.getElementById('app');
    const roomTitle = state.gameSettings?.roomTitle || '꼬리잡기';
    
    app.innerHTML = `
        <div class="gateway-container">
            <div class="gateway-title">🎮 ${roomTitle}</div>
            <div class="gateway-subtitle">방: ${state.currentRoom.substring(0, 12)}...</div>
            
            <div class="gateway-form">
                <div style="margin-bottom: 10px;">
                    <label style="color: var(--accent-blue); font-size: 0.9rem; display: block; margin-bottom: 10px;">📍 닉네임</label>
                    <input type="text" id="nickname" placeholder="당신의 닉네임을 입력하세요" maxlength="15">
                </div>

                <button id="joinBtn" onclick="window.enterGame()" style="padding: 14px; font-size: 1rem;">입장하기</button>
                <button id="backBtn" onclick="window.backToHome()" style="background: #64748b; margin-top: 8px;">돌아가기</button>
                <div id="gatewayMessage"></div>
            </div>
        </div>
    `;
}

function renderTeamAssignmentBoard() {
    const container = document.getElementById('teamAssignmentBoard');
    if (!container) return;

    const { strategy } = state.roomData;
    const users = state.roomData.users || {};

    let html = '';
    
    strategy.forEach((team, teamIdx) => {
        const colorData = TEAM_COLORS[team.teamColor];
        const teamMembers = Object.entries(users).filter(([_, user]) => user.color === team.teamColor);
        
        html += `
            <div class="team-drop-zone" data-team-color="${team.teamColor}" style="
                background: rgba(${parseInt(colorData.hex.slice(1,3), 16)}, ${parseInt(colorData.hex.slice(3,5), 16)}, ${parseInt(colorData.hex.slice(5,7), 16)}, 0.15);
                border: 2px dashed ${colorData.hex};
                border-radius: 8px;
                padding: 12px;
                min-height: 80px;
                transition: all 0.3s ease;
            " ondragover="window.handleDragOver(event)" ondrop="window.handleDrop(event, '${team.teamColor}')">
                <div style="color: ${colorData.hex}; font-weight: bold; margin-bottom: 8px; font-size: 0.9rem;">
                    ${colorData.kr} (${teamMembers.length}/${strategy[teamIdx].slots.length})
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
                            ${user.nickname}
                        </div>
                    `).join('') : `<div style="color: var(--text-sub); font-size: 0.8rem;">드래그하여 추가</div>`}
                </div>
            </div>
        `;
    });

    // 미배정 유저
    const unassignedUsers = Object.entries(users).filter(([_, user]) => user.color === 'unassigned');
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
                            ${user.nickname}
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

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

    userData.color = teamColor;
    const roomRef = doc(db, 'rooms', state.currentRoom);
    updateDoc(roomRef, {
        [`users.${userId}`]: userData
    }).catch(err => console.error('Error assigning team:', err));
}

function randomizeTeamAssignment() {
    const users = state.roomData.users || {};
    const userIds = Object.keys(users);
    const { strategy } = state.roomData;
    const colors = strategy.map(team => team.teamColor);
    
    // 색상을 균등하게 분배
    let colorIndex = 0;
    const updates = {};
    
    userIds.forEach(userId => {
        const color = colors[colorIndex % colors.length];
        updates[userId] = { ...state.roomData.users[userId], color };
        colorIndex++;
    });

    const roomRef = doc(db, 'rooms', state.currentRoom);
    const updatePayload = {};
    Object.keys(updates).forEach(userId => {
        updatePayload[`users.${userId}`] = updates[userId];
    });

    updateDoc(roomRef, updatePayload).catch(err => console.error('Error randomizing teams:', err));
}

function clearAllTeams() {
    if (!confirm('모든 팀 배치를 초기화하시겠습니까?')) return;

    const users = state.roomData.users || {};
    const roomRef = doc(db, 'rooms', state.currentRoom);
    const updatePayload = {};

    Object.keys(users).forEach(userId => {
        updatePayload[`users.${userId}`] = { ...state.roomData.users[userId], color: 'unassigned' };
    });

    updateDoc(roomRef, updatePayload).catch(err => console.error('Error clearing teams:', err));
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
            <div class="game-header">
                <div class="game-info">
                    방: <span>${state.currentRoom.substring(0, 12)}...</span>
                </div>
                <div class="game-info">
                    참가자: <span>${userCount}/${gameSettings.maxUsers}</span>
                </div>
                <button onclick="window.leaveGame()" class="danger" style="padding: 8px 12px; font-size: 0.9rem;">나가기</button>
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
    let html = `
        <h1>🎮 ${gameSettings.roomTitle || '꼬리잡기: THE COLOR'}</h1>
        <div class="game-header">
            <div class="game-info">
                방: <span>${state.currentRoom.substring(0, 12)}...</span>
            </div>
            <div class="game-info">
                참가자: <span>${userCount}/${gameSettings.maxUsers}</span>
            </div>
            <button onclick="window.leaveGame()" class="danger" style="padding: 8px 12px; font-size: 0.9rem;">나가기</button>
        </div>

        <div class="section-title">📊 전략 대시보드</div>
        <div class="strategy-board" id="strategyBoard"></div>

        <div class="section-title">👥 요원 명부</div>
        <div class="agents-grid" id="agentsList"></div>

        <div class="section-title">🔐 힌트 디코더</div>
        <div class="hint-section" id="hintSection"></div>
    `;

    app.innerHTML = html;
    renderStrategyBoard();
    renderAgentsList();
    renderHintSection();
}

function renderWaitingPlayersList() {
    const container = document.getElementById('waitingPlayersList');
    const users = state.roomData.users || {};
    const playerList = Object.entries(users); // [userId, user]
    const isCreator = state.isRoomCreator;
    const gameStatus = state.roomData.status;

    if (playerList.length === 0) {
        container.innerHTML = '<p style="color: var(--text-sub);">아직 참가자가 없습니다.</p>';
        return;
    }

    let html = '';
    playerList.forEach(([userId, user], index) => {
        const assignedKey = user.color;
        const colorData = TEAM_COLORS[assignedKey] || { hex: '#64748b', kr: '미배정' };
        const showColor = isCreator || gameStatus === 'active';

        const borderColor = (showColor && assignedKey && assignedKey !== 'unassigned') ? colorData.hex : '#2a2d32';
        const dotColor = (showColor && assignedKey && assignedKey !== 'unassigned') ? colorData.hex : '#4b5563';
        const colorLabel = (showColor && assignedKey && assignedKey !== 'unassigned') ? colorData.kr : (gameStatus === 'active' ? '미정' : '비공개');

        html += `
            <div style="display: flex; align-items: center; gap: 12px; padding: 12px; margin-bottom: 8px; background: #1c1f24; border-radius: 6px; border-left: 4px solid ${borderColor};">
                <div style="width: 12px; height: 12px; background: ${dotColor}; border-radius: 50%;"></div>
                <div style="flex: 1; text-align: left;">
                    <div style="color: var(--text-main); font-weight: bold;">${user.nickname}</div>
                    <div style="font-size: 0.8rem; color: var(--text-sub);">${colorLabel}</div>
                </div>
                <div style="font-size: 1.5rem;">✓</div>
            </div>
        `;
    });

    container.innerHTML = html;
}

function renderStrategyBoard() {
    const { strategy } = state.roomData;
    const board = document.getElementById('strategyBoard');

    let html = '';
    for (let i = 0; i < strategy.length; i++) {
        const team = strategy[i];
        const colorData = TEAM_COLORS[team.teamColor];

        html += `
            <div class="team-box">
                <div class="team-color-label" style="background: ${colorData.hex}">
                    ${colorData.kr}
                </div>
                <div class="team-slots">
        `;

        for (let j = 0; j < team.slots.length; j++) {
            const slotValue = team.slots[j];
            const isFilled = slotValue && slotValue.trim() !== '';
            html += `
                <div class="slot ${isFilled ? 'filled' : ''}" 
                     onclick="window.editSlot(${i}, ${j})"
                     title="${isFilled ? slotValue : '클릭하여 편집'}">
                    ${isFilled ? slotValue : '(비어있음)'}
                </div>
            `;
        }

        html += `
                </div>
            </div>
        `;
    }

    board.innerHTML = html;
}

function renderAgentsList() {
    const list = document.getElementById('agentsList');
    let html = '';
    for (const agent of AGENTS) {
        html += `<div class="agent-card">${agent}</div>`;
    }
    list.innerHTML = html;
}

function renderHintSection() {
    const section = document.getElementById('hintSection');
    const hints = state.roomData.hints || [];

    if (hints.length === 0) {
        section.innerHTML = `
            <div style="text-align: center; color: var(--text-sub); padding: 20px;">
                이 게임에는 아직 힌트가 없습니다.
            </div>
        `;
        return;
    }

    let html = `
        <div class="hint-controls">
            <select id="hintSelector" onchange="window.displaySelectedHint()" style="width: 100%;">
                <option value="">힌트를 선택하세요...</option>
    `;

    hints.forEach((hint, index) => {
        html += `<option value="${index}">힌트 ${index + 1}</option>`;
    });

    html += `
            </select>
        </div>
        <div style="display: flex; gap: 8px; margin-bottom: 15px;">
            <input type="password" id="hintPassword" placeholder="비밀번호 입력" maxlength="4">
            <button onclick="window.unlockHint()" style="flex: 0 1 auto; padding: 10px 16px;">🔓 확인</button>
        </div>
        <div class="hint-display" id="hintOutput">힌트를 선택하고 비밀번호를 입력하세요</div>
    `;

    section.innerHTML = html;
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
        const roomSnap = await getDoc(roomRef);

        if (!roomSnap.exists()) {
            messageEl.innerHTML = '<div class="error-message">❌ 존재하지 않는 방입니다.</div>';
            return;
        }

        const data = roomSnap.data();
        const currentUsers = Object.keys(data.users || {}).length;
        const maxUsers = data.gameSettings.maxUsers;

        if (currentUsers >= maxUsers) {
            messageEl.innerHTML = `<div class="error-message">❌ 방이 가득 찼습니다. (${currentUsers}/${maxUsers})</div>`;
            return;
        }

        const userId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        const userData = {
            nickname,
            color: 'unassigned',  // 관리자가 나중에 배정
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
    } catch (error) {
        console.error('Error entering game:', error);
        messageEl.innerHTML = '<div class="error-message">❌ 입장 중 오류가 발생했습니다.</div>';
    }
}

function subscribeToRoom() {
    if (state.unsubscribe) state.unsubscribe();

    const roomRef = doc(db, 'rooms', state.currentRoom);
    state.unsubscribe = onSnapshot(roomRef, (snapshot) => {
        if (snapshot.exists()) {
            state.roomData = snapshot.data();
            if (state.currentPage === 'game') {
                renderGamePage();
            }
        }
    });
}

function editSlot(teamIdx, slotIdx) {
    const currentValue = state.roomData.strategy[teamIdx].slots[slotIdx] || '';
    const input = prompt('편집할 값을 입력하세요:', currentValue);
    
    if (input !== null) {
        const newStrategy = JSON.parse(JSON.stringify(state.roomData.strategy));
        newStrategy[teamIdx].slots[slotIdx] = input.trim();
        
        updateDoc(doc(db, 'rooms', state.currentRoom), {
            strategy: newStrategy
        }).catch(err => console.error('Error updating slot:', err));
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

    const hints = state.roomData.hints || [];
    const hint = hints[index];

    if (hint) {
        document.getElementById('hintOutput').textContent = `힌트 ${parseInt(index) + 1} 잠금 해제됨`;
        document.getElementById('hintPassword').value = '';
        document.getElementById('hintPassword').focus();
    }
}

function unlockHint() {
    const selector = document.getElementById('hintSelector');
    const hintIndex = selector.value;
    const passwordInput = document.getElementById('hintPassword');
    const output = document.getElementById('hintOutput');

    if (hintIndex === '') {
        output.textContent = '❌ 힌트를 먼저 선택해주세요.';
        return;
    }

    const hints = state.roomData.hints || [];
    const hint = hints[hintIndex];

    if (!hint) {
        output.textContent = '❌ 해당 힌트를 찾을 수 없습니다.';
        return;
    }

    if (passwordInput.value === hint.password) {
        output.textContent = `🔓 ${hint.text}`;
        output.style.color = 'var(--success)';
        passwordInput.value = '';
    } else {
        output.textContent = '❌ 비밀번호가 틀렸습니다.';
        output.style.color = 'var(--danger)';
        passwordInput.value = '';
    }
}

async function leaveGame() {
    if (state.unsubscribe) state.unsubscribe();
    
    try {
        const roomRef = doc(db, 'rooms', state.currentRoom);
        const userData = (await getDoc(roomRef)).data();
        
        const newUsers = { ...userData.users };
        delete newUsers[state.currentUser.userId];
        
        await updateDoc(roomRef, { users: newUsers });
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

    getDoc(doc(db, 'rooms', roomId)).then((docSnap) => {
        if (docSnap.exists()) {
            const roomData = docSnap.data();
            state.gameSettings = roomData.gameSettings;
            gameHints = roomData.hints || [];
            renderApp();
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
    state.currentPage = 'home';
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
        await updateDoc(doc(db, 'rooms', state.currentRoom), {
            hints: hints,
            status: 'active'  // 게임 상태를 활성으로 변경
        });

        state.currentPage = 'gateway';
        renderApp();
    } catch (error) {
        console.error('Error starting game:', error);
        alert('❌ 게임 시작에 실패했습니다.');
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

        await updateDoc(doc(db, 'rooms', state.currentRoom), {
            status: 'active'  // 게임 활성화
        });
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

// ===== Global Functions =====
window.renderApp = renderApp;
window.goHome = goHome;
window.goToLogin = goToLogin;
window.goToCreate = goToCreate;
window.goToMyGames = goToMyGames;
window.loadMyGame = loadMyGame;
window.exitManageGame = exitManageGame;
window.backToHome = backToHome;
window.createGame = createGame;
window.startGameSession = startGameSession;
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
window.handleDragStart = handleDragStart;
window.handleDragOver = handleDragOver;
window.handleDrop = handleDrop;
window.assignPlayerToTeam = assignPlayerToTeam;
window.randomizeTeamAssignment = randomizeTeamAssignment;
window.clearAllTeams = clearAllTeams;

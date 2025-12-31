// Firebase Authentication 설정
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";
import { getAuth, signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyB4wbgVvpDgYdojQ81jX1fzljKXoJzXOtU",
    authDomain: "colortailcatch.firebaseapp.com",
    projectId: "colortailcatch",
    storageBucket: "colortailcatch.firebasestorage.app",
    messagingSenderId: "237548820496",
    appId: "1:237548820496:web:09a31748751ee05d301295",
    measurementId: "G-RR674G6784"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
setPersistence(auth, browserLocalPersistence);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();

// 현재 사용자 상태
export let currentUser = null;

// renderApp 함수 참조 (app.js에서 설정)
let renderAppCallback = null;

export function setRenderAppCallback(callback) {
    renderAppCallback = callback;
}

// 인증 상태 감시
onAuthStateChanged(auth, (user) => {
    currentUser = user;
    if (user) {
        // 로그인 상태
        document.body.setAttribute('data-auth', 'true');
    } else {
        // 로그아웃 상태
        document.body.setAttribute('data-auth', 'false');
    }
    // UI 업데이트
    if (renderAppCallback) {
        renderAppCallback();
    }
});

// Google 로그인
export async function signInWithGoogle() {
    try {
        const result = await signInWithPopup(auth, googleProvider);
        return result.user;
    } catch (error) {
        console.error('Google sign-in error:', error);
        throw error;
    }
}

// 로그아웃
export async function logout() {
    try {
        await signOut(auth);
    } catch (error) {
        console.error('Logout error:', error);
        throw error;
    }
}

// 사용자 UID 가져오기
export function getUserId() {
    return currentUser?.uid || null;
}

// 사용자 정보 가져오기
export function getUserInfo() {
    if (!currentUser) return null;
    return {
        uid: currentUser.uid,
        displayName: currentUser.displayName,
        email: currentUser.email,
        photoURL: currentUser.photoURL
    };
}

// firebase.js — Conexión a Firebase Firestore (modular SDK v10)
// Reemplaza los valores de firebaseConfig con los de tu proyecto en Firebase Console.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "TU_API_KEY",
  authDomain: "TU_PROYECTO.firebaseapp.com",
  projectId: "TU_PROYECTO",
  storageBucket: "TU_PROYECTO.appspot.com",
  messagingSenderId: "TU_MESSAGING_SENDER_ID",
  appId: "TU_APP_ID"
};

// Detecta si ya pegaste tus credenciales reales de Firebase
export const isFirebaseConfigured = !firebaseConfig.apiKey.startsWith("TU_");

let db = null;
const COLLECTION_NAME = "couples";

if (isFirebaseConfigured) {
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
  } catch (err) {
    console.warn("No se pudo inicializar Firebase, usando modo local:", err);
  }
}

export async function fbGetAll() {
  if (!db) return null;
  const snap = await getDocs(collection(db, COLLECTION_NAME));
  return snap.docs.map(d => d.data());
}

export async function fbGet(code) {
  if (!db) return null;
  const snap = await getDoc(doc(db, COLLECTION_NAME, code));
  return snap.exists() ? snap.data() : null;
}

export async function fbPut(data) {
  if (!db) return false;
  await setDoc(doc(db, COLLECTION_NAME, data.code), data);
  return true;
}

export async function fbDelete(code) {
  if (!db) return false;
  await deleteDoc(doc(db, COLLECTION_NAME, code));
  return true;
}

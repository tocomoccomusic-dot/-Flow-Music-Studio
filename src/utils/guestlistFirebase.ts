import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export const EVENT_ID = "egipcio-3-enero";
export const ADMIN_EMAIL = "tocomoccomusic@gmail.com";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
void testConnection();

export interface EventMetaConfig {
  isOpen: boolean;
  cupo: number;
  count: number;
  appsScriptUrl: string;
  updatedAt?: Timestamp | null;
}

export interface GuestEntry {
  id: string;
  nombre: string;
  apellido: string;
  dni: string;
  acompanante: string;
  mayor18: boolean;
  entered: boolean;
  slot: number;
  createdAt: Timestamp | null;
  enteredAt: Timestamp | null;
}

const DEFAULT_EVENT_META: EventMetaConfig = {
  isOpen: true,
  cupo: 100,
  count: 0,
  appsScriptUrl: "",
  updatedAt: null,
};

export async function fetchEventMeta(): Promise<EventMetaConfig> {
  const docPath = `eventMeta/${EVENT_ID}`;
  try {
    const snap = await getDoc(doc(db, "eventMeta", EVENT_ID));
    if (!snap.exists()) {
      return DEFAULT_EVENT_META;
    }
    const data = snap.data();
    return {
      isOpen: typeof data.isOpen === "boolean" ? data.isOpen : true,
      cupo: typeof data.cupo === "number" ? data.cupo : 100,
      count: typeof data.count === "number" ? data.count : 0,
      appsScriptUrl: typeof data.appsScriptUrl === "string" ? data.appsScriptUrl : "",
      updatedAt: data.updatedAt instanceof Timestamp ? data.updatedAt : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export function subscribeEventMeta(
  onUpdate: (meta: EventMetaConfig) => void
): () => void {
  const docPath = `eventMeta/${EVENT_ID}`;
  return onSnapshot(
    doc(db, "eventMeta", EVENT_ID),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(DEFAULT_EVENT_META);
        return;
      }
      const data = snap.data();
      onUpdate({
        isOpen: typeof data.isOpen === "boolean" ? data.isOpen : true,
        cupo: typeof data.cupo === "number" ? data.cupo : 100,
        count: typeof data.count === "number" ? data.count : 0,
        appsScriptUrl: typeof data.appsScriptUrl === "string" ? data.appsScriptUrl : "",
        updatedAt: data.updatedAt instanceof Timestamp ? data.updatedAt : null,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, docPath);
    }
  );
}

export interface RegisterGuestInput {
  nombre: string;
  apellido: string;
  dni: string;
  acompanante: string;
  mayor18: boolean;
  honeypot?: string;
}

export type RegisterGuestResult =
  | { ok: true }
  | { ok: false; error: string };

export async function registerGuestFreeX2(
  input: RegisterGuestInput
): Promise<RegisterGuestResult> {
  // Honeypot silent drop against bots
  if (input.honeypot && input.honeypot.trim().length > 0) {
    return { ok: true };
  }

  const nombre = input.nombre.trim().slice(0, 50);
  const apellido = input.apellido.trim().slice(0, 50);
  const dni = input.dni.replace(/\D/g, "");
  const acompanante = input.acompanante.trim().slice(0, 100);

  if (!nombre || !apellido || !acompanante) {
    return { ok: false, error: "Completá todos los campos." };
  }
  if (!/^[0-9]{7,9}$/.test(dni)) {
    return { ok: false, error: "Ingresá un DNI válido de 7 a 9 dígitos, sin puntos." };
  }
  if (!input.mayor18) {
    return { ok: false, error: "Confirmá que los dos son mayores de 18." };
  }

  const metaRef = doc(db, "eventMeta", EVENT_ID);
  const guestRef = doc(db, "guestlist", dni);
  const docPath = `guestlist/${dni}`;
  let mirrorUrl = "";

  try {
    const txResult = await runTransaction(db, async (transaction) => {
      const metaSnap = await transaction.get(metaRef);
      const metaData = metaSnap.exists() ? metaSnap.data() : null;

      const isOpen = metaData && typeof metaData.isOpen === "boolean" ? metaData.isOpen : true;
      const cupo = metaData && typeof metaData.cupo === "number" ? metaData.cupo : 100;
      const count = metaData && typeof metaData.count === "number" ? metaData.count : 0;
      const appsScriptUrl =
        metaData && typeof metaData.appsScriptUrl === "string" ? metaData.appsScriptUrl : "";

      if (!isOpen) {
        return { ok: false as const, error: "La lista está cerrada." };
      }

      if (count >= cupo) {
        return { ok: false as const, error: "Se agotó el cupo Free x2." };
      }

      const nextSlot = count + 1;
      const slotRef = doc(db, "slots", String(nextSlot));
      const slotSnap = await transaction.get(slotRef);
      if (slotSnap.exists()) {
        return {
          ok: false as const,
          error: "No pudimos confirmar tu lugar. Probá de nuevo.",
        };
      }

      // All reads done above; perform atomic server-validated writes now
      transaction.set(guestRef, {
        nombre,
        apellido,
        dni,
        acompanante,
        mayor18: true,
        entered: false,
        slot: nextSlot,
        createdAt: serverTimestamp(),
      });

      transaction.set(slotRef, {
        active: true,
        createdAt: serverTimestamp(),
      });

      if (!metaSnap.exists()) {
        transaction.set(metaRef, {
          isOpen: true,
          cupo: 100,
          count: 1,
          appsScriptUrl: "",
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.update(metaRef, {
          count: nextSlot,
          updatedAt: serverTimestamp(),
        });
      }

      return { ok: true as const, appsScriptUrl };
    });

    if (!txResult.ok) {
      return { ok: false, error: txResult.error };
    }

    mirrorUrl = txResult.appsScriptUrl;
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    const message = error instanceof Error ? error.message : String(error);

    const errInfo = buildFirestoreErrorInfo(error, OperationType.CREATE, docPath);
    console.error("Firestore Error: ", JSON.stringify(errInfo));

    if (
      code.includes("already-exists") ||
      code.includes("permission-denied") ||
      message.includes("Missing or insufficient permissions")
    ) {
      try {
        const latestMeta = await fetchEventMeta();
        if (!latestMeta.isOpen) {
          return { ok: false, error: "La lista está cerrada." };
        }
        if (latestMeta.count >= latestMeta.cupo) {
          return { ok: false, error: "Se agotó el cupo Free x2." };
        }
      } catch {
        // Ignore follow-up check error and report duplicate DNI
      }
      return { ok: false, error: "Ese DNI ya está anotado." };
    }

    return { ok: false, error: "No pudimos confirmar tu lugar. Probá de nuevo." };
  }

  // Optional secondary Google Sheet mirror only if organizer explicitly saved an Apps Script /exec URL
  if (mirrorUrl && /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/.test(mirrorUrl)) {
    try {
      const body = new URLSearchParams({
        nombre,
        apellido,
        dni,
        acompanante,
        web: "",
      });
      void fetch(mirrorUrl, {
        method: "POST",
        mode: "no-cors",
        body,
      });
    } catch {
      // Non-blocking optional backup mirror
    }
  }

  return { ok: true };
}

export function subscribeOrganizerAuth(
  onUserChange: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, onUserChange);
}

export async function signInOrganizerWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutOrganizer(): Promise<void> {
  await signOut(auth);
}

export function isAuthorizedOrganizer(user: User | null): boolean {
  if (!user || !user.emailVerified) return false;
  return user.email?.toLowerCase() === ADMIN_EMAIL;
}

export async function listGuestEntries(): Promise<GuestEntry[]> {
  if (!auth.currentUser) return [];
  const colPath = "guestlist";
  try {
    const q = query(
      collection(db, "guestlist"),
      orderBy("createdAt", "desc"),
      limit(500)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        nombre: String(data.nombre ?? ""),
        apellido: String(data.apellido ?? ""),
        dni: String(data.dni ?? d.id),
        acompanante: String(data.acompanante ?? ""),
        mayor18: Boolean(data.mayor18),
        entered: Boolean(data.entered),
        slot: typeof data.slot === "number" ? data.slot : 0,
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt : null,
        enteredAt: data.enteredAt instanceof Timestamp ? data.enteredAt : null,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function toggleGuestEntered(dni: string, nextEntered: boolean): Promise<void> {
  if (!auth.currentUser) return;
  const docPath = `guestlist/${dni}`;
  try {
    await updateDoc(doc(db, "guestlist", dni), {
      entered: nextEntered,
      enteredAt: nextEntered ? serverTimestamp() : null,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteGuestEntry(
  dni: string,
  slot?: number,
  remainingMaxSlot?: number
): Promise<void> {
  if (!auth.currentUser) return;
  const docPath = `guestlist/${dni}`;
  try {
    const metaRef = doc(db, "eventMeta", EVENT_ID);
    const metaSnap = await getDoc(metaRef);
    const batch = writeBatch(db);
    batch.delete(doc(db, "guestlist", dni));

    if (typeof slot === "number" && slot >= 1) {
      batch.delete(doc(db, "slots", String(slot)));
    }

    if (metaSnap.exists() && typeof remainingMaxSlot === "number") {
      const currentCount =
        typeof metaSnap.data().count === "number" ? metaSnap.data().count : 0;
      if (slot && slot >= currentCount) {
        batch.update(metaRef, {
          count: Math.max(0, remainingMaxSlot),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function saveEventMeta(config: {
  isOpen: boolean;
  cupo: number;
  count: number;
  appsScriptUrl: string;
}): Promise<void> {
  if (!auth.currentUser) return;
  const docPath = `eventMeta/${EVENT_ID}`;
  const cleanCupo = Math.max(1, Math.min(5000, Math.round(config.cupo || 100)));
  const cleanCount = Math.max(0, Math.min(5000, Math.round(config.count || 0)));
  const cleanUrl = config.appsScriptUrl.trim().slice(0, 300);
  try {
    await setDoc(doc(db, "eventMeta", EVENT_ID), {
      isOpen: Boolean(config.isOpen),
      cupo: cleanCupo,
      count: cleanCount,
      appsScriptUrl: cleanUrl,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}
